// src/routes/chamadosRoutes.js
import express from 'express';
import {
    criarChamado,
    statusDoChamado,
    listarChamados,
    mudarChamado
} from '../controllers/chamadosController.js';
import { autenticar, exigirPapel } from '../middlewares/authMiddleware.js';

const router = express.Router();

// Rotas públicas (cliente na mesa com QR Code)
router.post('/chamados', criarChamado);
router.get('/chamados/:id', statusDoChamado);

// Rotas protegidas (equipe no painel)
const EQUIPE_SALAO = ['garcom', 'gerente', 'dono', 'admin'];

router.get('/painel/chamados', autenticar, exigirPapel(...EQUIPE_SALAO), listarChamados);
router.patch('/painel/chamados/:id', autenticar, exigirPapel(...EQUIPE_SALAO), mudarChamado);

export default router;
