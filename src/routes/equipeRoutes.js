// src/routes/equipeRoutes.js
import express from 'express';
import { autenticar } from '../middleware/autenticar.js';
import { exigirPapel } from '../middleware/exigirPapel.js';
import { criarMembro, listarEquipe } from '../controllers/equipeController.js';

const router = express.Router();

// dono e admin (o dono passa em tudo; o admin só em quem está na lista)
router.get('/equipe', autenticar, exigirPapel('admin'), listarEquipe);
router.post('/equipe', autenticar, exigirPapel('admin'), criarMembro);

// Quem sou eu: as telas usam para conferir se a sessão ainda vale e qual é a função hoje
router.get('/eu', autenticar, (req, res) => res.json({ usuario: req.usuario }));

export default router;