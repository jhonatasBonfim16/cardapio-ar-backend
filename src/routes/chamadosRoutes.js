// src/routes/chamadosRoutes.js
import express from 'express';
import {
    criarChamado,
    statusDoChamado,
    listarChamados,
    mudarChamado,
} from '../controllers/chamadosController.js';
import { autenticar } from '../middleware/autenticar.js';
import { exigirPapel } from '../middleware/exigirPapel.js';

const router = express.Router();

// Rotas públicas (cliente na mesa via QR Code — restaurante resolvido no server.js)
router.post('/chamados', criarChamado);
router.get('/chamados/:id', statusDoChamado);

// Rotas protegidas (equipe do painel)
const EQUIPE_CHAMADOS = ['garcom', 'gerente', 'admin'];

router.get('/painel/chamados', autenticar, exigirPapel(...EQUIPE_CHAMADOS), listarChamados);
router.patch('/painel/chamados/:id', autenticar, exigirPapel(...EQUIPE_CHAMADOS), mudarChamado);

export default router;
