// src/controllers/painelController.js
// O que a EQUIPE faz com os pedidos: ver a fila, mudar o status e anotar pedido pela mesa.
// Cada papel só faz as mudanças da própria função, e o restaurante vem sempre do login.
import pool from '../model/db.js';
import {
    validarItens, precificar, montarCupom, limparTexto, expirarPendentes, abrirOuBuscarSessao,
} from '../model/pedidosServico.js';

const STATUS_ATIVOS = ['aguardando_confirmacao', 'enviado', 'recebido', 'em_preparo', 'aguardando_pagamento'];

// O que cada tela enxerga
const STATUS_VISIVEIS = {
    garcom: ['aguardando_confirmacao'], // a cozinha é só da cozinha
    cozinha: ['enviado', 'recebido', 'em_preparo'],
    caixa: ['aguardando_pagamento'],
    admin: STATUS_ATIVOS,
    dono: STATUS_ATIVOS,
};

// status atual -> novo status -> quem pode fazer. Dono e admin podem tudo o que está na tabela.
const TRANSICOES = {
    aguardando_confirmacao: { enviado: ['garcom'], cancelado: ['garcom'] },
    enviado:                { recebido: ['cozinha'], cancelado: ['cozinha'] },
    recebido:               { em_preparo: ['cozinha'], cancelado: ['cozinha'] },
    em_preparo:             { aguardando_pagamento: ['cozinha'], cancelado: ['cozinha'] },
    aguardando_pagamento:   { pago: ['caixa'], cancelado: ['caixa'] },
};
const SUPER = ['dono', 'admin'];

// "expirado" só o sistema usa
const MOTIVOS = ['suspeito', 'cliente_desistiu', 'sem_ingrediente', 'erro_no_pedido', 'outro'];

// ---------- GET /api/painel/pedidos?status=a,b ----------
export const listarPedidosPainel = async (req, res) => {
    const { restaurante_id: restauranteId, papel } = req.usuario;
    const permitidos = STATUS_VISIVEIS[papel] ?? [];
    const pedidos = typeof req.query.status === 'string'
        ? req.query.status.split(',').filter(s => permitidos.includes(s))
        : permitidos;
    if (pedidos.length === 0) return res.json([]);

    try {
        await expirarPendentes(restauranteId);
        const { rows } = await pool.query(
            `SELECT p.*, r.nome AS nome_restaurante
               FROM public.pedidos p JOIN public.restaurantes r ON r.id = p.restaurante_id
              WHERE p.restaurante_id = $1 AND p.status = ANY($2::text[])
              ORDER BY p.criado_em ASC
              LIMIT 100`,
            [restauranteId, pedidos]
        );
        const veOrigem = SUPER.includes(papel); // IP e aparelho só para quem pode bloquear
        res.set('Cache-Control', 'no-store');
        return res.json(rows.map(linha => ({
            ...montarCupom(linha, linha.nome_restaurante),
            ...(veOrigem ? { ip: linha.ip_origem, aparelho: linha.dispositivo_id } : {}),
        })));
    } catch (err) {
        console.error('Erro ao listar pedidos do painel:', err);
        return res.status(500).json({ message: 'Erro interno no servidor.' });
    }
};

// ---------- PATCH /api/painel/pedidos/:id/status  { status, motivo? } ----------
export const mudarStatusPedido = async (req, res) => {
    const id = Number(req.params.id);
    const novoStatus = req.body?.status;
    const motivo = req.body?.motivo;
    if (!Number.isInteger(id) || id <= 0 || typeof novoStatus !== 'string') {
        return res.status(400).json({ message: 'Pedido ou status inválido.' });
    }

    const { id: usuarioId, papel, restaurante_id: restauranteId } = req.usuario;
    try {
        const { rows: atuais } = await pool.query(
            'SELECT id, status, tipo_pedido, numero_mesa FROM public.pedidos WHERE id = $1 AND restaurante_id = $2',
            [id, restauranteId]
        );
        const atual = atuais[0];
        if (!atual) return res.status(404).json({ message: 'Pedido não encontrado.' });

        const regra = TRANSICOES[atual.status]?.[novoStatus];
        if (!regra) {
            return res.status(409).json({ message: 'Não é possível mudar este pedido para esse status agora.' });
        }
        if (!SUPER.includes(papel) && !regra.includes(papel)) {
            return res.status(403).json({ message: 'Você não tem permissão para esta mudança.' });
        }
        if (novoStatus === 'cancelado' && !MOTIVOS.includes(motivo)) {
            return res.status(400).json({ message: 'Informe o motivo do cancelamento.' });
        }

        // Só muda se o status ainda for o que lemos: duas pessoas não passam por cima uma da outra
        let extra = '';
        const params = [id, restauranteId, atual.status, novoStatus, usuarioId];
        if (novoStatus === 'enviado') extra = ', confirmado_por = $5, confirmado_em = now()';
        if (novoStatus === 'pago') extra = ', pago_por = $5, pago_em = now()';
        if (novoStatus === 'cancelado') { extra = ', motivo_cancelamento = $6'; params.push(motivo); }

        const { rows } = await pool.query(
            `UPDATE public.pedidos
                SET status = $4, atualizado_por = $5, atualizado_em = now()${extra}
              WHERE id = $1 AND restaurante_id = $2 AND status = $3
              RETURNING *`,
            params
        );
        if (rows.length === 0) {
            return res.status(409).json({ message: 'O pedido já foi atualizado por outra pessoa. Atualize a tela.' });
        }

        // Confirmar um pedido de mesa abre (ou reaproveita) a conta da mesa
        let pedido = rows[0];
        if (novoStatus === 'enviado' && atual.tipo_pedido === 'mesa') {
            const sessaoId = await abrirOuBuscarSessao(restauranteId, atual.numero_mesa, usuarioId);
            const ligado = await pool.query(
                'UPDATE public.pedidos SET sessao_id = $1 WHERE id = $2 AND restaurante_id = $3 RETURNING *',
                [sessaoId, id, restauranteId]
            );
            pedido = ligado.rows[0];
        }

        const nome = (await pool.query('SELECT nome FROM public.restaurantes WHERE id = $1', [restauranteId])).rows[0]?.nome;
        return res.json({ pedido: montarCupom(pedido, nome) });
    } catch (err) {
        console.error('Erro ao mudar o status do pedido:', err);
        return res.status(500).json({ message: 'Erro interno no servidor.' });
    }
};

// ---------- POST /api/painel/pedidos/mesa  { mesa, itens, observacao? } ----------
// O garçom anota o pedido da mesa: nasce confirmado e já vai para a cozinha.
export const anotarPedidoMesa = async (req, res) => {
    const { id: usuarioId, restaurante_id: restauranteId } = req.usuario;
    const numeroMesa = Number(req.body?.mesa);
    if (!Number.isInteger(numeroMesa) || numeroMesa < 1 || numeroMesa > 999) {
        return res.status(400).json({ message: 'Informe o número da mesa.' });
    }
    const dadosItens = validarItens(req.body?.itens);
    if (dadosItens.erro) return res.status(400).json({ message: dadosItens.erro });

    try {
        const { rows: mesas } = await pool.query(
            'SELECT ativa FROM public.mesas WHERE restaurante_id = $1 AND numero = $2',
            [restauranteId, numeroMesa]
        );
        if (!mesas[0] || !mesas[0].ativa) return res.status(400).json({ message: 'Essa mesa não existe neste restaurante.' });

        const preco = await precificar(restauranteId, dadosItens.quantidades);
        if (preco.erro) return res.status(preco.interno ? 500 : 400).json({ message: preco.erro });

        const sessaoId = await abrirOuBuscarSessao(restauranteId, numeroMesa, usuarioId);
        const { rows } = await pool.query(
            `INSERT INTO public.pedidos
                (restaurante_id, tipo_pedido, numero_mesa, sessao_id, total, status, itens_json, observacao,
                 criado_por, confirmado_por, confirmado_em, ip_origem)
             VALUES ($1, 'mesa', $2, $3, $4, 'enviado', $5, $6, $7, $7, now(), $8)
             RETURNING *`,
            [restauranteId, numeroMesa, sessaoId, (preco.totalCentavos / 100).toFixed(2),
             JSON.stringify(preco.itens), limparTexto(req.body?.observacao, 300) || null, usuarioId, req.ip]
        );
        const nome = (await pool.query('SELECT nome FROM public.restaurantes WHERE id = $1', [restauranteId])).rows[0]?.nome;
        return res.status(201).json({ pedido: montarCupom(rows[0], nome) });
    } catch (err) {
        console.error('Erro ao anotar pedido de mesa:', err);
        return res.status(500).json({ message: 'Erro ao registrar o pedido.' });
    }
};