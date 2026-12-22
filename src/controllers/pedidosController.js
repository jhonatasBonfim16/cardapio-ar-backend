// src/controllers/pedidosController.js
// Pedidos feitos pelo CLIENTE: mesa (sem login, pelo QR da mesa) e delivery (com login).
// O preço sempre é recalculado a partir do banco. O que acontece depois (confirmar,
// cozinha, caixa) está no painelController.js.
import crypto from 'node:crypto';
import pool from '../model/db.js';
import { bloqueioAtivo } from '../model/regras.js';
import {
    validarItens, precificar, montarCupom, limparTexto, expirarPendentes,
} from '../model/pedidosServico.js';

const FORMATO_APARELHO = /^[A-Za-z0-9-]{16,64}$/;
const FORMATO_CHAVE = /^[A-Za-z0-9-]{8,80}$/;
const FORMAS_DELIVERY = ['dinheiro', 'cartao']; // só descrição para o entregador
const MAX_PENDENTES_MESA = 3;
const MAX_PENDENTES_APARELHO = 2;

const iguais = (a, b) => {
    const x = Buffer.from(String(a));
    const y = Buffer.from(String(b));
    return x.length === y.length && crypto.timingSafeEqual(x, y);
};

const semRestaurante = (res) => {
    console.error('Rota pública sem restaurante: o resolverRestaurante não foi aplicado a esta rota.');
    return res.status(500).json({ message: 'Erro interno no servidor.' });
};

// Pedido já criado com esta chave (clique duplo, rede instável): devolve o mesmo, não cria outro.
async function pedidoDaChave(restauranteId, chave, coluna, valor) {
    if (!chave) return null;
    const { rows } = await pool.query(
        `SELECT * FROM public.pedidos
          WHERE restaurante_id = $1 AND chave_idempotencia = $2 AND ${coluna} = $3`,
        [restauranteId, chave, valor]
    );
    return rows[0] ?? null;
}

function lerChave(req, res) {
    const bruta = req.get('Idempotency-Key');
    if (bruta && !FORMATO_CHAVE.test(bruta)) {
        res.status(400).json({ message: 'Chave de idempotência inválida.' });
        return { erro: true };
    }
    return { chave: bruta || null };
}

// ---------- POST /api/pedidos/mesa (sem login) ----------
// Corpo: { mesa, k, dispositivoId, itens: [{ id, quantidade }], observacao?, separado? }
export const criarPedidoMesa = async (req, res) => {
    if (!req.restaurante) return semRestaurante(res);
    const { mesa, k, dispositivoId, itens, observacao, separado } = req.body ?? {};

    const numeroMesa = Number(mesa);
    if (!Number.isInteger(numeroMesa) || numeroMesa < 1 || numeroMesa > 999 || typeof k !== 'string') {
        return res.status(400).json({ message: 'QR code inválido. Escaneie o QR da sua mesa.' });
    }
    if (typeof dispositivoId !== 'string' || !FORMATO_APARELHO.test(dispositivoId)) {
        return res.status(400).json({ message: 'Aparelho não identificado. Recarregue a página.' });
    }
    const { chave, erro } = lerChave(req, res);
    if (erro) return;
    const dadosItens = validarItens(itens);
    if (dadosItens.erro) return res.status(400).json({ message: dadosItens.erro });

    const restauranteId = req.restaurante.id;
    try {
        // 1. O QR precisa ser o da mesa. A resposta é a mesma para mesa inexistente e chave errada.
        const { rows: mesas } = await pool.query(
            'SELECT chave, ativa FROM public.mesas WHERE restaurante_id = $1 AND numero = $2',
            [restauranteId, numeroMesa]
        );
        if (!mesas[0] || !mesas[0].ativa || !iguais(mesas[0].chave, k)) {
            return res.status(403).json({ message: 'QR code inválido. Escaneie o QR da sua mesa.' });
        }

        // 2. Bloqueios decididos pelo admin
        if (await bloqueioAtivo(restauranteId, 'dispositivo', dispositivoId)
            || await bloqueioAtivo(restauranteId, 'ip', req.ip)) {
            return res.status(403).json({ message: 'Não foi possível enviar o pedido. Chame o garçom.' });
        }

        // 3. Repetição do mesmo envio
        const repetido = await pedidoDaChave(restauranteId, chave, 'dispositivo_id', dispositivoId);
        if (repetido) {
            return res.status(200).json({ pedido: montarCupom(repetido, req.restaurante.nome), repetido: true });
        }

        // 4. Preço do banco
        const preco = await precificar(restauranteId, dadosItens.quantidades);
        if (preco.erro) return res.status(preco.interno ? 500 : 400).json({ message: preco.erro });

        // 5. Estado da mesa e deste aparelho
        await expirarPendentes(restauranteId);
        const { rows: sessoes } = await pool.query(
            `SELECT id FROM public.sessoes_mesa
              WHERE restaurante_id = $1 AND numero_mesa = $2 AND status = 'aberta'`,
            [restauranteId, numeroMesa]
        );
        const sessao = sessoes[0] ?? null;

        // aparelho autorizado = já teve um pedido confirmado pelo garçom nesta conta
        let autorizado = false;
        if (sessao) {
            const { rows } = await pool.query(
                `SELECT 1 FROM public.pedidos
                  WHERE restaurante_id = $1 AND sessao_id = $2 AND dispositivo_id = $3
                    AND confirmado_por IS NOT NULL AND status <> 'cancelado' LIMIT 1`,
                [restauranteId, sessao.id, dispositivoId]
            );
            autorizado = rows.length > 0;
        }

        const { rows: pendentes } = await pool.query(
            `SELECT dispositivo_id FROM public.pedidos
              WHERE restaurante_id = $1 AND numero_mesa = $2 AND tipo_pedido = 'mesa'
                AND status = 'aguardando_confirmacao'`,
            [restauranteId, numeroMesa]
        );
        const outroPedindo = pendentes.some(p => p.dispositivo_id !== dispositivoId);

        let status;
        if (sessao && autorizado) {
            status = 'enviado'; // mesa já confirmada pelo garçom e este aparelho já foi aprovado
        } else {
            if ((sessao || outroPedindo) && separado !== true) {
                return res.status(409).json({
                    codigo: 'MESA_EM_USO',
                    message: 'Já tem alguém pedindo para esta mesa. Quer pedir separado?',
                });
            }
            const doAparelho = pendentes.filter(p => p.dispositivo_id === dispositivoId).length;
            if (pendentes.length >= MAX_PENDENTES_MESA || doAparelho >= MAX_PENDENTES_APARELHO) {
                return res.status(429).json({ message: 'Já há pedidos desta mesa esperando o garçom. Aguarde a confirmação.' });
            }
            status = 'aguardando_confirmacao';
        }

        // 6. Grava
        const { rows } = await pool.query(
            `INSERT INTO public.pedidos
                (restaurante_id, tipo_pedido, numero_mesa, sessao_id, total, status, itens_json,
                 observacao, ip_origem, dispositivo_id, chave_idempotencia)
             VALUES ($1, 'mesa', $2, $3, $4, $5, $6, $7, $8, $9, $10)
             ON CONFLICT (chave_idempotencia) DO NOTHING
             RETURNING *`,
            [restauranteId, numeroMesa, status === 'enviado' ? sessao.id : null,
             (preco.totalCentavos / 100).toFixed(2), status, JSON.stringify(preco.itens),
             limparTexto(observacao, 300) || null, req.ip, dispositivoId, chave]
        );
        if (rows.length === 0) { // dois envios iguais chegaram juntos
            const outro = await pedidoDaChave(restauranteId, chave, 'dispositivo_id', dispositivoId);
            if (outro) return res.status(200).json({ pedido: montarCupom(outro, req.restaurante.nome), repetido: true });
            return res.status(409).json({ message: 'Não foi possível registrar o pedido. Tente novamente.' });
        }

        return res.status(201).json({
            pedido: montarCupom(rows[0], req.restaurante.nome),
            exigeConfirmacao: status === 'aguardando_confirmacao',
        });
    } catch (err) {
        console.error('Erro ao criar pedido de mesa:', err);
        return res.status(500).json({ message: 'Erro ao registrar o pedido.' });
    }
};

// ---------- GET /api/pedidos/mesa/:id?d=<aparelho> (sem login) ----------
// Só quem fez o pedido (mesmo aparelho) consegue ver o status e o cupom.
export const acompanharPedidoMesa = async (req, res) => {
    if (!req.restaurante) return semRestaurante(res);
    const id = Number(req.params.id);
    const aparelho = String(req.query.d ?? '');
    if (!Number.isInteger(id) || id <= 0 || !FORMATO_APARELHO.test(aparelho)) {
        return res.status(400).json({ message: 'Pedido inválido.' });
    }
    try {
        await expirarPendentes(req.restaurante.id);
        const { rows } = await pool.query(
            `SELECT * FROM public.pedidos
              WHERE id = $1 AND restaurante_id = $2 AND tipo_pedido = 'mesa' AND dispositivo_id = $3`,
            [id, req.restaurante.id, aparelho]
        );
        if (rows.length === 0) return res.status(404).json({ message: 'Pedido não encontrado.' });
        res.set('Cache-Control', 'no-store');
        return res.json({ pedido: montarCupom(rows[0], req.restaurante.nome) });
    } catch (err) {
        console.error('Erro ao acompanhar pedido de mesa:', err);
        return res.status(500).json({ message: 'Erro interno no servidor.' });
    }
};

// ---------- POST /api/pedidos/delivery (login de cliente) ----------
// Corpo: { endereco, formaPagamento: 'dinheiro'|'cartao', itens, observacao?, dispositivoId? }
export const criarPedidoDelivery = async (req, res) => {
    if (req.usuario.papel !== 'cliente') {
        return res.status(403).json({ message: 'Entregas são pedidas por contas de cliente.' });
    }
    const { endereco, formaPagamento, itens, observacao, dispositivoId } = req.body ?? {};

    const enderecoLimpo = limparTexto(endereco, 200);
    if (enderecoLimpo.length < 8) return res.status(400).json({ message: 'Informe um endereço de entrega completo.' });
    if (!FORMAS_DELIVERY.includes(formaPagamento)) {
        return res.status(400).json({ message: 'Escolha dinheiro ou cartão (na entrega).' });
    }
    if (dispositivoId !== undefined && !FORMATO_APARELHO.test(String(dispositivoId))) {
        return res.status(400).json({ message: 'Aparelho inválido.' });
    }
    const { chave, erro } = lerChave(req, res);
    if (erro) return;
    const dadosItens = validarItens(itens);
    if (dadosItens.erro) return res.status(400).json({ message: dadosItens.erro });

    const restauranteId = req.usuario.restaurante_id;
    try {
        const { rows: contas } = await pool.query(
            'SELECT telefone FROM public.clientes WHERE id = $1 AND restaurante_id = $2',
            [req.usuario.id, restauranteId]
        );
        const telefone = contas[0]?.telefone;
        if (!telefone) return res.status(400).json({ message: 'Cadastre um telefone na sua conta para pedir entrega.' });

        if (await bloqueioAtivo(restauranteId, 'telefone', telefone)
            || await bloqueioAtivo(restauranteId, 'ip', req.ip)
            || (dispositivoId && await bloqueioAtivo(restauranteId, 'dispositivo', dispositivoId))) {
            return res.status(403).json({ message: 'Não foi possível enviar o pedido.' });
        }

        const nomeRestaurante = (await pool.query('SELECT nome FROM public.restaurantes WHERE id = $1', [restauranteId])).rows[0]?.nome;

        const repetido = await pedidoDaChave(restauranteId, chave, 'cliente_id', req.usuario.id);
        if (repetido) return res.status(200).json({ pedido: montarCupom(repetido, nomeRestaurante), repetido: true });

        const preco = await precificar(restauranteId, dadosItens.quantidades);
        if (preco.erro) return res.status(preco.interno ? 500 : 400).json({ message: preco.erro });

        const { rows } = await pool.query(
            `INSERT INTO public.pedidos
                (restaurante_id, tipo_pedido, cliente_id, localizacao, telefone_contato, forma_pagamento,
                 total, status, itens_json, observacao, ip_origem, dispositivo_id, chave_idempotencia)
             VALUES ($1, 'delivery', $2, $3, $4, $5, $6, 'enviado', $7, $8, $9, $10, $11)
             ON CONFLICT (chave_idempotencia) DO NOTHING
             RETURNING *`,
            [restauranteId, req.usuario.id, enderecoLimpo, telefone, formaPagamento,
             (preco.totalCentavos / 100).toFixed(2), JSON.stringify(preco.itens),
             limparTexto(observacao, 300) || null, req.ip, dispositivoId ?? null, chave]
        );
        if (rows.length === 0) {
            const outro = await pedidoDaChave(restauranteId, chave, 'cliente_id', req.usuario.id);
            if (outro) return res.status(200).json({ pedido: montarCupom(outro, nomeRestaurante), repetido: true });
            return res.status(409).json({ message: 'Não foi possível registrar o pedido. Tente novamente.' });
        }
        return res.status(201).json({ pedido: montarCupom(rows[0], nomeRestaurante) });
    } catch (err) {
        console.error('Erro ao criar pedido de delivery:', err);
        return res.status(500).json({ message: 'Erro ao registrar o pedido.' });
    }
};

// ---------- GET /api/pedidos/:id/status (login) ----------
// O cliente de delivery vê só os próprios pedidos. Os de outras pessoas dão 404.
export const statusDoPedido = async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ message: 'Pedido inválido.' });
    try {
        const { rows } = await pool.query(
            `SELECT p.*, r.nome AS nome_restaurante
               FROM public.pedidos p JOIN public.restaurantes r ON r.id = p.restaurante_id
              WHERE p.id = $1 AND p.restaurante_id = $2 AND p.cliente_id = $3`,
            [id, req.usuario.restaurante_id, req.usuario.id]
        );
        if (rows.length === 0) return res.status(404).json({ message: 'Pedido não encontrado.' });
        res.set('Cache-Control', 'no-store');
        return res.json({ pedido: montarCupom(rows[0], rows[0].nome_restaurante) });
    } catch (err) {
        console.error('Erro ao consultar status do pedido:', err);
        return res.status(500).json({ message: 'Erro interno no servidor.' });
    }
};