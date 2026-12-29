// src/controllers/adminController.js
// Administração do restaurante: mesas e QR codes, bloqueios e pedidos suspeitos.
// A chave secreta de cada mesa só aparece dentro do QR gerado aqui, nunca em listas.
import QRCode from 'qrcode';
import pool from '../model/db.js';

const BASE_CARDAPIO = process.env.URL_CARDAPIO || 'https://cardapio-ar-frontend.vercel.app/paginas/cardapio.html';
const TIPOS = ['conta', 'telefone', 'ip', 'dispositivo'];
const NOVA_CHAVE = "replace(gen_random_uuid()::text, '-', '')";
const falha = (res, err, texto = 'Erro interno no servidor.') => { console.error(texto, err); return res.status(500).json({ message: 'Erro interno no servidor.' }); };

export const listarMesas = async (req, res) => {
    try {
        const { rows } = await pool.query('SELECT numero, ativa FROM public.mesas WHERE restaurante_id = $1 ORDER BY numero', [req.usuario.restaurante_id]);
        return res.json(rows);
    } catch (err) { return falha(res, err); }
};

// POST { quantidade }: garante as mesas de 1 até a quantidade, cada uma com a sua chave
export const criarMesas = async (req, res) => {
    const quantidade = Number(req.body?.quantidade);
    if (!Number.isInteger(quantidade) || quantidade < 1 || quantidade > 200) return res.status(400).json({ message: 'Informe de 1 a 200 mesas.' });
    try {
        await pool.query(
            `INSERT INTO public.mesas (restaurante_id, numero, chave)
             SELECT $1, n, ${NOVA_CHAVE} FROM generate_series(1, $2::int) AS n
             ON CONFLICT (restaurante_id, numero) DO NOTHING`, [req.usuario.restaurante_id, quantidade]);
        return res.status(201).json({ ok: true });
    } catch (err) { return falha(res, err); }
};

// POST: troca a chave da mesa. O QR antigo para de funcionar na hora.
export const novaChave = async (req, res) => {
    const numero = Number(req.params.numero);
    try {
        const r = await pool.query(`UPDATE public.mesas SET chave = ${NOVA_CHAVE} WHERE restaurante_id = $1 AND numero = $2 RETURNING numero`, [req.usuario.restaurante_id, numero]);
        if (r.rows.length === 0) return res.status(404).json({ message: 'Mesa não encontrada.' });
        return res.json({ ok: true });
    } catch (err) { return falha(res, err); }
};

// GET: o QR da mesa, em SVG (imagem que não executa nada)
export const qrDaMesa = async (req, res) => {
    try {
        const { rows } = await pool.query(
            `SELECT m.chave, r.slug FROM public.mesas m JOIN public.restaurantes r ON r.id = m.restaurante_id
              WHERE m.restaurante_id = $1 AND m.numero = $2`, [req.usuario.restaurante_id, Number(req.params.numero)]);
        if (!rows[0]) return res.status(404).json({ message: 'Mesa não encontrada.' });
        const endereco = `${BASE_CARDAPIO}?r=${rows[0].slug}&mesa=${Number(req.params.numero)}&k=${rows[0].chave}`;
        res.set('Cache-Control', 'no-store');
        return res.json({ svg: await QRCode.toString(endereco, { type: 'svg', margin: 1, width: 280 }) });
    } catch (err) { return falha(res, err); }
};

export const listarBloqueios = async (req, res) => {
    try {
        const { rows } = await pool.query(
            `SELECT id, tipo, valor, motivo, criado_em AS "criadoEm", expira_em AS "expiraEm" FROM public.bloqueios
              WHERE restaurante_id = $1 AND ativo AND (expira_em IS NULL OR expira_em > now()) ORDER BY id DESC`, [req.usuario.restaurante_id]);
        return res.json(rows);
    } catch (err) { return falha(res, err); }
};

// POST { tipo, valor, motivo?, horas? } — sem "horas", o bloqueio é permanente
export const criarBloqueio = async (req, res) => {
    const { tipo, valor, motivo, horas } = req.body ?? {};
    const texto = String(valor ?? '').trim();
    if (!TIPOS.includes(tipo) || texto.length < 1 || texto.length > 64) return res.status(400).json({ message: 'Informe o tipo e o valor do bloqueio.' });
    const valorFinal = tipo === 'telefone' ? texto.replace(/\D/g, '') : texto;
    if (!valorFinal) return res.status(400).json({ message: 'Valor inválido.' });
    const h = horas === undefined || horas === '' ? null : Number(horas);
    if (h !== null && (!Number.isFinite(h) || h <= 0 || h > 24 * 365)) return res.status(400).json({ message: 'Prazo inválido.' });
    try {
        await pool.query(
            `INSERT INTO public.bloqueios (restaurante_id, tipo, valor, motivo, criado_por, expira_em)
             VALUES ($1, $2, $3, $4, $5, CASE WHEN $6::numeric IS NULL THEN NULL ELSE now() + ($6::numeric * interval '1 hour') END)`,
            [req.usuario.restaurante_id, tipo, valorFinal, String(motivo ?? '').slice(0, 200) || null, req.usuario.id, h]);
        return res.status(201).json({ ok: true });
    } catch (err) { return falha(res, err); }
};

export const removerBloqueio = async (req, res) => {
    try {
        const r = await pool.query('UPDATE public.bloqueios SET ativo = false WHERE id = $1 AND restaurante_id = $2 RETURNING id', [Number(req.params.id), req.usuario.restaurante_id]);
        if (r.rows.length === 0) return res.status(404).json({ message: 'Bloqueio não encontrado.' });
        return res.json({ ok: true });
    } catch (err) { return falha(res, err); }
};

// Aparelhos e IPs com pedidos cancelados como "suspeito" nos últimos 7 dias. Quem decide é o admin.
export const listarSuspeitos = async (req, res) => {
    try {
        const { rows } = await pool.query(
            `SELECT dispositivo_id AS aparelho, ip_origem AS ip, count(*)::int AS cancelamentos, max(criado_em) AS "ultimo"
               FROM public.pedidos
              WHERE restaurante_id = $1 AND motivo_cancelamento = 'suspeito' AND criado_em > now() - interval '7 days'
              GROUP BY dispositivo_id, ip_origem ORDER BY cancelamentos DESC, "ultimo" DESC LIMIT 50`, [req.usuario.restaurante_id]);
        return res.json(rows);
    } catch (err) { return falha(res, err); }
};