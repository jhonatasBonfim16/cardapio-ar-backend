// src/routes/pedidosRoutes.js
// Rotas dos pedidos novos. Só ligue no server.js junto com o front novo.
import express from 'express';
import { autenticar } from '../middleware/autenticar.js';
import { limitePedidos, limiteStatus } from '../middleware/limites.js';
import { criarPedido, statusDoPedido } from '../controllers/pedidosController.js';

const router = express.Router();

// Ordem importa: primeiro confere o login, depois aplica o limite POR CLIENTE
router.post('/pedidos', autenticar, limitePedidos, criarPedido);
router.get('/pedidos/:id/status', autenticar, limiteStatus, statusDoPedido);

export default router;