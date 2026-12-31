import express from 'express';
import loginUsuario, { NOME_COOKIE_SESSAO, opcoesCookieSessao } from '../controllers/loginController.js';
import { resolverRestaurante } from '../middleware/restaurante.js';

const router = express.Router();

router.post('/usuario/login', resolverRestaurante, loginUsuario);

router.post('/usuario/logout', (req, res) => {
    res.clearCookie(NOME_COOKIE_SESSAO, opcoesCookieSessao());
    res.set('Cache-Control', 'no-store');
    return res.status(200).json({ ok: true });
});

export default router;