// src/controllers/loginController.js
// Login de qualquer pessoa (cliente, equipe, dono) no restaurante do cabeçalho X-Restaurante.
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import pool from '../model/db.js';
import { bloqueioAtivo } from '../model/regras.js';

const HASH_FALSO = bcrypt.hashSync('senha-falsa-para-igualar-o-tempo', 10);
export const NOME_COOKIE_SESSAO = process.env.COOKIE_SESSAO || 'painel_token';
export const IS_PROD = process.env.NODE_ENV === 'production' || Boolean(process.env.RENDER);

export function opcoesCookieSessao(maxAge) {
    return {
        httpOnly: true,
        secure: IS_PROD,
        sameSite: IS_PROD ? 'none' : 'lax',
        path: '/',
        ...(typeof maxAge === 'number' ? { maxAge } : {}),
    };
}

const loginUsuario = async (req, res) => {
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const senha = req.body?.password;

    if (!email || typeof senha !== 'string' || senha.length === 0 || senha.length > 200) {
        return res.status(400).json({ message: 'E-mail e senha são obrigatórios!' });
    }

    try {
        const { rows } = await pool.query(
            `SELECT id, nome, email, senha, papel
               FROM public.clientes
              WHERE restaurante_id = $1 AND lower(email) = $2`,
            [req.restaurante.id, email]
        );
        const usuario = rows[0];

        const senhaCorreta = await bcrypt.compare(senha, usuario ? usuario.senha : HASH_FALSO);
        if (!usuario || !senhaCorreta) {
            return res.status(401).json({ message: 'E-mail ou senha inválidos!' });
        }

        if (await bloqueioAtivo(req.restaurante.id, 'conta', usuario.id)) {
            return res.status(403).json({ message: 'Esta conta está bloqueada.' });
        }

        // Cliente fica conectado por mais tempo; equipe e dono, só por um turno.
        const ehCliente = usuario.papel === 'cliente';
        const validade = ehCliente ? '7d' : '12h';
        const maxAge = (ehCliente ? 7 * 24 : 12) * 60 * 60 * 1000;

        const token = jwt.sign(
            { id: usuario.id, restaurante_id: req.restaurante.id },
            process.env.JWT_SECRET,
            { expiresIn: validade, algorithm: 'HS256' }
        );

        res.cookie(NOME_COOKIE_SESSAO, token, opcoesCookieSessao(maxAge));
        res.set('Cache-Control', 'no-store');

        return res.status(200).json({
            message: 'Login realizado com sucesso!',
            usuario: { id: usuario.id, nome: usuario.nome, email: usuario.email, papel: usuario.papel },
            restaurante: { slug: req.restaurante.slug, nome: req.restaurante.nome },
        });
    } catch (error) {
        console.error('Erro no login:', error);
        return res.status(500).json({ message: 'Erro interno no servidor!' });
    }
};

export default loginUsuario;