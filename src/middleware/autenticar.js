// src/middleware/autenticar.js
// Exige login. Lê primeiro o cookie HttpOnly (painel_token) e faz fallback para Bearer.
// O papel e o bloqueio são lidos do banco a cada requisição: rebaixar ou bloquear vale na hora.
import jwt from 'jsonwebtoken';
import pool from '../model/db.js';

const NOME_COOKIE = process.env.COOKIE_SESSAO || 'painel_token';

function extrairToken(req) {
    const cookieToken = req.cookies?.[NOME_COOKIE];
    if (typeof cookieToken === 'string' && cookieToken.trim()) {
        return cookieToken.trim();
    }

    const auth = String(req.headers.authorization ?? '').trim();
    if (!auth) return null;

    const [tipo, token] = auth.split(/\s+/);
    if (tipo?.toLowerCase() === 'bearer' && token) {
        return token.trim();
    }

    return null;
}

export async function autenticar(req, res, next) {
    const token = extrairToken(req);
    if (!token) {
        return res.status(401).json({ message: 'Faça login para continuar.' });
    }

    let dados;
    try {
        dados = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
    } catch {
        return res.status(401).json({ message: 'Sessão expirada. Faça login novamente.' });
    }

    const userId = Number(dados.id ?? dados.sub);
    const restauranteId = Number(dados.restaurante_id);

    if (!Number.isInteger(userId) || userId <= 0 || !Number.isInteger(restauranteId) || restauranteId <= 0) {
        return res.status(401).json({ message: 'Sessão expirada. Faça login novamente.' });
    }

    try {
        const { rows } = await pool.query(
            `SELECT c.id, c.nome, c.papel, c.restaurante_id,
                    EXISTS (SELECT 1 FROM public.bloqueios b
                             WHERE b.restaurante_id = c.restaurante_id AND b.ativo
                               AND b.tipo = 'conta' AND b.valor = c.id::text
                               AND (b.expira_em IS NULL OR b.expira_em > now())) AS bloqueado
               FROM public.clientes c
               JOIN public.restaurantes r ON r.id = c.restaurante_id AND r.ativo
              WHERE c.id = $1 AND c.restaurante_id = $2`,
            [userId, restauranteId]
        );

        if (rows.length === 0) {
            return res.status(401).json({ message: 'Sessão expirada. Faça login novamente.' });
        }
        if (rows[0].bloqueado) {
            return res.status(403).json({ message: 'Esta conta está bloqueada.' });
        }

        const { id, nome, papel, restaurante_id } = rows[0];
        req.usuario = { id, nome, papel, restaurante_id };
        return next();
    } catch (err) {
        console.error('Erro ao conferir a sessão:', err);
        return res.status(500).json({ message: 'Erro interno no servidor.' });
    }
}