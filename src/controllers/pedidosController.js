// pedidosController.js
// Criação de pedidos com preço calculado no SERVIDOR e consulta de status protegida.
// Pagamento online (PIX) e aviso à cozinha entram nas próximas etapas.
import pool from '../model/db.js';

// 'pix' entra aqui quando a etapa de pagamento estiver pronta
const FORMAS_PERMITIDAS = ['dinheiro', 'cartao'];
const TIPOS_PERMITIDOS = ['mesa', 'delivery'];
const MAX_ITENS = 50;
const MAX_QUANTIDADE = 20;
const FORMATO_CHAVE = /^[A-Za-z0-9-]{8,80}$/;
const COLUNAS_RESPOSTA = 'id, status, status_pagamento, forma_pagamento, total';

// ---------- utilitários ----------

// Aceita '28.90', '28,90' e 'R$ 28,90'. Devolve centavos (inteiro) ou null se inválido.
function precoParaCentavos(valor) {
    if (valor === null || valor === undefined) return null;
    let texto = String(valor).replace(/R\$/gi, '').replace(/\s/g, '');
    if (texto.includes(',')) texto = texto.replace(/\./g, '').replace(',', '.');
    const numero = Number(texto);
    if (!Number.isFinite(numero) || numero <= 0) return null;
    return Math.round(numero * 100);
}

// Remove caracteres de controle e espaços repetidos. NÃO escapa HTML:
// quem exibir esse texto deve usar textContent (ou escapar na hora de mostrar).
function limparTexto(texto, max) {
    return String(texto ?? '')
        .replace(/[\u0000-\u001F\u007F]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, max);
}

function validarCorpo(body) {
    const { tipoPedido, identificador, formaPagamento, itens, observacao } = body ?? {};

    if (!TIPOS_PERMITIDOS.includes(tipoPedido)) return { erro: 'Tipo de pedido inválido.' };
    if (!FORMAS_PERMITIDAS.includes(formaPagamento)) return { erro: 'Forma de pagamento indisponível.' };

    if (!Array.isArray(itens) || itens.length === 0 || itens.length > MAX_ITENS) {
        return { erro: 'Sua sacola está vazia ou tem itens demais.' };
    }

    // Junta itens repetidos somando as quantidades
    const quantidades = new Map();
    for (const item of itens) {
        const id = Number(item?.id);
        const quantidade = Number(item?.quantidade);
        if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(quantidade) || quantidade < 1) {
            return { erro: 'Item inválido na sacola.' };
        }
        quantidades.set(id, (quantidades.get(id) ?? 0) + quantidade);
    }
    for (const quantidade of quantidades.values()) {
        if (quantidade > MAX_QUANTIDADE) return { erro: `Quantidade máxima por item: ${MAX_QUANTIDADE}.` };
    }

    const local = limparTexto(identificador, 200);
    if (tipoPedido === 'mesa') {
        if (!/^\d{1,3}$/.test(local)) return { erro: 'Informe o número da mesa.' };
    } else if (local.length < 8) {
        return { erro: 'Informe um endereço de entrega completo.' };
    }

    return {
        tipoPedido,
        formaPagamento,
        identificador: local,
        observacao: limparTexto(observacao, 300) || null,
        quantidades,
    };
}

function respostaDoPedido(linha) {
    return {
        pedidoId: linha.id,
        status: linha.status,
        statusPagamento: linha.status_pagamento,
        formaPagamento: linha.forma_pagamento,
        total: Number(linha.total),
    };
}

// ---------- POST /api/pedidos ----------
// Corpo esperado: { tipoPedido, identificador, formaPagamento, observacao?, itens: [{ id, quantidade }] }
// Cabeçalho opcional (recomendado): Idempotency-Key com um UUID gerado a cada tentativa de envio.
export const criarPedido = async (req, res) => {
    const dados = validarCorpo(req.body);
    if (dados.erro) return res.status(400).json({ message: dados.erro });

    const chaveBruta = req.get('Idempotency-Key');
    if (chaveBruta && !FORMATO_CHAVE.test(chaveBruta)) {
        return res.status(400).json({ message: 'Chave de idempotência inválida.' });
    }
    const chave = chaveBruta || null;
    const clienteId = req.usuario.id;

    try {
        // 1. Repetição do mesmo envio (clique duplo, rede instável): devolve o pedido já criado
        if (chave) {
            const existente = await pool.query(
                `SELECT ${COLUNAS_RESPOSTA} FROM public.pedidos WHERE chave_idempotencia = $1 AND cliente_id = $2`,
                [chave, clienteId]
            );
            if (existente.rows.length > 0) {
                return res.status(200).json({ ...respostaDoPedido(existente.rows[0]), repetido: true });
            }
        }

        // 2. Nome e preço vêm do BANCO, nunca do navegador
        const ids = [...dados.quantidades.keys()];
        const { rows: pratos } = await pool.query(
            'SELECT id, nome, preco FROM public.pratos WHERE id = ANY($1::int[]) AND ativo = true',
            [ids]
        );
        if (pratos.length !== ids.length) {
            return res.status(400).json({ message: 'Um dos itens não está mais disponível. Atualize o cardápio.' });
        }

        let totalCentavos = 0;
        const itensPedido = [];
        for (const prato of pratos) {
            const unitario = precoParaCentavos(prato.preco);
            if (unitario === null) {
                console.error(`Preço inválido no prato id=${prato.id}:`, prato.preco);
                return res.status(500).json({ message: 'Não foi possível calcular o pedido.' });
            }
            const quantidade = dados.quantidades.get(prato.id);
            totalCentavos += unitario * quantidade;
            itensPedido.push({ id: prato.id, nome: prato.nome, quantidade, preco_centavos: unitario });
        }

        // 3. Grava. Dinheiro e cartão (pagos no local) entram direto como 'novo' para a cozinha.
        const resultado = await pool.query(
            `INSERT INTO public.pedidos
                (cliente_id, tipo_pedido, localizacao, forma_pagamento, total,
                 status, status_pagamento, itens_json, observacao, chave_idempotencia)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
             ON CONFLICT (chave_idempotencia) DO NOTHING
             RETURNING ${COLUNAS_RESPOSTA}`,
            [
                clienteId,
                dados.tipoPedido,
                dados.identificador,
                dados.formaPagamento,
                (totalCentavos / 100).toFixed(2),
                'novo',
                'pendente',
                JSON.stringify(itensPedido),
                dados.observacao,
                chave,
            ]
        );

        // Duas requisições com a mesma chave chegaram juntas: a outra venceu, devolve o pedido dela
        if (resultado.rows.length === 0) {
            const venceu = await pool.query(
                `SELECT ${COLUNAS_RESPOSTA} FROM public.pedidos WHERE chave_idempotencia = $1 AND cliente_id = $2`,
                [chave, clienteId]
            );
            if (venceu.rows.length > 0) {
                return res.status(200).json({ ...respostaDoPedido(venceu.rows[0]), repetido: true });
            }
            return res.status(409).json({ message: 'Não foi possível registrar o pedido. Tente novamente.' });
        }

        return res.status(201).json({
            ...respostaDoPedido(resultado.rows[0]),
            itens: itensPedido.map(i => ({
                nome: i.nome,
                quantidade: i.quantidade,
                subtotal: (i.preco_centavos * i.quantidade) / 100,
            })),
        });
    } catch (err) {
        console.error('Erro ao criar pedido:', err);
        return res.status(500).json({ message: 'Erro ao registrar o pedido.' });
    }
};

// ---------- GET /api/pedidos/:id/status ----------
// Só devolve o pedido se ele pertencer ao cliente logado.
export const statusDoPedido = async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ message: 'Pedido inválido.' });
    }

    try {
        const { rows } = await pool.query(
            'SELECT status, status_pagamento FROM public.pedidos WHERE id = $1 AND cliente_id = $2',
            [id, req.usuario.id]
        );
        // Mesmo 404 para "não existe" e "é de outra pessoa": não revela quais ids existem
        if (rows.length === 0) return res.status(404).json({ message: 'Pedido não encontrado.' });

        return res.json({ status: rows[0].status, statusPagamento: rows[0].status_pagamento });
    } catch (err) {
        console.error('Erro ao consultar status do pedido:', err);
        return res.status(500).json({ message: 'Erro interno no servidor.' });
    }
};