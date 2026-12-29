// src/controllers/caixaController.js
// O caixa vê a conta de cada mesa aberta (todos os pedidos e o total) e a encerra.
import pool from '../model/db.js';

const MOTIVOS = ['paga', 'nao_pagou', 'cortesia', 'cancelada'];

// ---------- GET /api/painel/contas ----------
export const listarContas = async (req, res) => {
    const restauranteId = req.usuario.restaurante_id;
    try {
        const { rows: contas } = await pool.query(
            `SELECT id, numero_mesa AS mesa, aberta_em AS "abertaEm" FROM public.sessoes_mesa
              WHERE restaurante_id = $1 AND status = 'aberta' ORDER BY aberta_em`, [restauranteId]);
        const { rows: pedidos } = await pool.query(
            `SELECT sessao_id, id AS numero, status, total FROM public.pedidos
              WHERE restaurante_id = $1 AND sessao_id = ANY($2::int[]) AND status <> 'cancelado' ORDER BY id`,
            [restauranteId, contas.map(c => c.id)]);
        res.set('Cache-Control', 'no-store');
        return res.json(contas.map(c => {
            const meus = pedidos.filter(p => p.sessao_id === c.id);
            return {
                ...c,
                pedidos: meus.map(p => ({ numero: p.numero, status: p.status, total: Number(p.total) })),
                total: meus.reduce((soma, p) => soma + Number(p.total), 0),
                emPreparo: meus.filter(p => !['aguardando_pagamento', 'pago'].includes(p.status)).length,
            };
        }));
    } catch (err) {
        console.error('Erro ao listar contas:', err);
        return res.status(500).json({ message: 'Erro interno no servidor.' });
    }
};

// ---------- POST /api/painel/contas/:id/encerrar { motivo } ----------
// "paga" marca todos os pedidos prontos como pagos. As outras só encerram a conta (e ficam registradas).
export const encerrarConta = async (req, res) => {
    const id = Number(req.params.id);
    const motivo = req.body?.motivo;
    if (!Number.isInteger(id) || !MOTIVOS.includes(motivo)) return res.status(400).json({ message: 'Conta ou motivo inválido.' });
    const { id: eu, restaurante_id: restauranteId } = req.usuario;
    try {
        if (motivo === 'paga') {
            const { rows } = await pool.query(
                `SELECT count(*)::int AS n FROM public.pedidos
                  WHERE restaurante_id = $1 AND sessao_id = $2
                    AND status IN ('aguardando_confirmacao', 'enviado', 'recebido', 'em_preparo')`, [restauranteId, id]);
            if (rows[0].n > 0) return res.status(409).json({ message: 'Ainda há pedidos em preparo nesta conta.' });
            await pool.query(
                `UPDATE public.pedidos SET status = 'pago', pago_por = $3, pago_em = now(), atualizado_por = $3, atualizado_em = now()
                  WHERE restaurante_id = $1 AND sessao_id = $2 AND status = 'aguardando_pagamento'`, [restauranteId, id, eu]);
        }
        const r = await pool.query(
            `UPDATE public.sessoes_mesa SET status = 'encerrada', motivo_encerramento = $3, encerrada_por = $4, encerrada_em = now()
              WHERE id = $1 AND restaurante_id = $2 AND status = 'aberta' RETURNING id`, [id, restauranteId, motivo, eu]);
        if (r.rows.length === 0) return res.status(409).json({ message: 'Conta não encontrada ou já encerrada.' });
        return res.json({ ok: true });
    } catch (err) {
        console.error('Erro ao encerrar conta:', err);
        return res.status(500).json({ message: 'Erro interno no servidor.' });
    }
};