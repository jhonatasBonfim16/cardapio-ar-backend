// src/controllers/chamadosController.js
// "Chamar garçom": o cliente da mesa (QR) chama, e os garçons veem uma fila. Quem assume um chamado
// o trava para os outros: o UPDATE só funciona se o chamado ainda estiver "aberto".
import crypto from 'node:crypto';
import pool from '../model/db.js';
import { bloqueioAtivo } from '../model/regras.js';

const FORMATO_APARELHO = /^[A-Za-z0-9-]{16,64}$/;
const SUPER = ['dono', 'admin'];
const iguais = (a, b) => { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

async function mesaValida(restauranteId, numero, chave) {
    if (!Number.isInteger(numero) || numero < 1 || numero > 999 || typeof chave !== 'string') return false;
    const { rows } = await pool.query('SELECT chave, ativa FROM public.mesas WHERE restaurante_id = $1 AND numero = $2', [restauranteId, numero]);
    return Boolean(rows[0] && rows[0].ativa && iguais(rows[0].chave, chave));
}

// ---------- POST /api/chamados (cliente na mesa, sem login) { mesa, k, dispositivoId } ----------
export const criarChamado = async (req, res) => {
    if (!req.restaurante) return res.status(500).json({ message: 'Erro interno no servidor.' });
    const { mesa, k, dispositivoId } = req.body ?? {};
    const numero = Number(mesa);
    if (typeof dispositivoId !== 'string' || !FORMATO_APARELHO.test(dispositivoId)) {
        return res.status(400).json({ message: 'Aparelho não identificado. Recarregue a página.' });
    }
    const restauranteId = req.restaurante.id;
    try {
        if (!(await mesaValida(restauranteId, numero, k))) return res.status(403).json({ message: 'QR code inválido. Escaneie o QR da sua mesa.' });
        if (await bloqueioAtivo(restauranteId, 'dispositivo', dispositivoId) || await bloqueioAtivo(restauranteId, 'ip', req.ip)) {
            return res.status(403).json({ message: 'Não foi possível chamar o garçom por aqui.' });
        }
        const novo = await pool.query(
            `INSERT INTO public.chamados_garcom (restaurante_id, numero_mesa, motivo, ip_origem, dispositivo_id)
             VALUES ($1, $2, 'ajuda', $3, $4)
             ON CONFLICT (restaurante_id, numero_mesa) WHERE status IN ('aberto', 'em_atendimento') DO NOTHING
             RETURNING id, status`,
            [restauranteId, numero, req.ip, dispositivoId]);
        if (novo.rows[0]) return res.status(201).json({ chamado: novo.rows[0] });
        const atual = await pool.query(
            `SELECT id, status FROM public.chamados_garcom
              WHERE restaurante_id = $1 AND numero_mesa = $2 AND status IN ('aberto', 'em_atendimento')`, [restauranteId, numero]);
        return res.status(200).json({ chamado: atual.rows[0], repetido: true });
    } catch (err) {
        console.error('Erro ao criar chamado:', err);
        return res.status(500).json({ message: 'Erro interno no servidor.' });
    }
};

// ---------- GET /api/chamados/:id?mesa=7&k=chave (cliente acompanha o chamado) ----------
export const statusDoChamado = async (req, res) => {
    if (!req.restaurante) return res.status(500).json({ message: 'Erro interno no servidor.' });
    const id = Number(req.params.id);
    const numero = Number(req.query.mesa);
    try {
        if (!Number.isInteger(id) || !(await mesaValida(req.restaurante.id, numero, req.query.k))) {
            return res.status(404).json({ message: 'Chamado não encontrado.' });
        }
        const { rows } = await pool.query(
            'SELECT status FROM public.chamados_garcom WHERE id = $1 AND restaurante_id = $2 AND numero_mesa = $3',
            [id, req.restaurante.id, numero]);
        if (!rows[0]) return res.status(404).json({ message: 'Chamado não encontrado.' });
        res.set('Cache-Control', 'no-store');
        return res.json({ chamado: { id, status: rows[0].status } });
    } catch (err) {
        console.error('Erro ao consultar chamado:', err);
        return res.status(500).json({ message: 'Erro interno no servidor.' });
    }
};

// ---------- GET /api/painel/chamados (garçom) ----------
export const listarChamados = async (req, res) => {
    try {
        const { rows } = await pool.query(
            `SELECT c.id, c.numero_mesa AS mesa, c.status, c.criado_em AS "criadoEm", u.nome AS "assumidoPorNome",
                    (c.assumido_por = $2) AS meu
               FROM public.chamados_garcom c LEFT JOIN public.clientes u ON u.id = c.assumido_por
              WHERE c.restaurante_id = $1 AND c.status IN ('aberto', 'em_atendimento')
              ORDER BY c.criado_em ASC`,
            [req.usuario.restaurante_id, req.usuario.id]);
        res.set('Cache-Control', 'no-store');
        return res.json(rows);
    } catch (err) {
        console.error('Erro ao listar chamados:', err);
        return res.status(500).json({ message: 'Erro interno no servidor.' });
    }
};

// ---------- PATCH /api/painel/chamados/:id { acao: 'assumir' | 'concluir' | 'descartar' } ----------
export const mudarChamado = async (req, res) => {
    const id = Number(req.params.id);
    const acao = req.body?.acao;
    if (!Number.isInteger(id) || !['assumir', 'concluir', 'descartar'].includes(acao)) {
        return res.status(400).json({ message: 'Chamado ou ação inválida.' });
    }
    const { id: eu, restaurante_id: restauranteId, papel } = req.usuario;
    const admin = SUPER.includes(papel);
    try {
        let r;
        if (acao === 'assumir') {
            r = await pool.query(
                `UPDATE public.chamados_garcom SET status = 'em_atendimento', assumido_por = $3, assumido_em = now()
                  WHERE id = $1 AND restaurante_id = $2 AND status = 'aberto' RETURNING id`, [id, restauranteId, eu]);
            if (r.rows.length === 0) return res.status(409).json({ message: 'Outro garçom já assumiu este chamado.' });
        } else {
            const novo = acao === 'concluir' ? 'atendido' : 'descartado';
            r = await pool.query(
                `UPDATE public.chamados_garcom SET status = $3, atendido_por = $4, atendido_em = now()
                  WHERE id = $1 AND restaurante_id = $2 AND status IN ('aberto', 'em_atendimento')
                    AND ($5 OR status = 'aberto' OR assumido_por = $4)
                    AND ($3 = 'descartado' OR status = 'em_atendimento') RETURNING id`, [id, restauranteId, novo, eu, admin]);
            if (r.rows.length === 0) return res.status(409).json({ message: 'Só quem assumiu o chamado pode encerrá-lo.' });
        }
        return res.json({ ok: true });
    } catch (err) {
        console.error('Erro ao mudar chamado:', err);
        return res.status(500).json({ message: 'Erro interno no servidor.' });
    }
};