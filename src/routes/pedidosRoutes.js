// src/routes/pedidosRoutes.js
import express from 'express';
import { autenticar } from '../middleware/autenticar.js';
import { exigirPapel } from '../middleware/exigirPapel.js';
import {
    limitePedidos, limiteStatus, limiteMesaIp, limiteMesaAparelho, limiteStatusMesa, limitePainel,
} from '../middleware/limites.js';
import {
    criarPedidoMesa, acompanharPedidoMesa, criarPedidoDelivery, statusDoPedido,
} from '../controllers/pedidosController.js';
import { listarPedidosPainel, mudarStatusPedido, anotarPedidoMesa } from '../controllers/painelController.js';

const router = express.Router();

// Cliente na mesa: sem login. O restaurante vem do cabeçalho (resolvido no server.js).
router.post('/pedidos/mesa', limiteMesaIp, limiteMesaAparelho, criarPedidoMesa);
router.get('/pedidos/mesa/:id', limiteMesaIp, limiteStatusMesa, acompanharPedidoMesa);

// Cliente de delivery: login obrigatório
router.post('/pedidos/delivery', autenticar, limitePedidos, criarPedidoDelivery);
router.get('/pedidos/:id/status', autenticar, limiteStatus, statusDoPedido);

// Equipe (o dono passa em tudo; o admin só onde está listado)
const EQUIPE = ['garcom', 'cozinha', 'caixa', 'admin'];
router.get('/painel/pedidos', autenticar, exigirPapel(...EQUIPE), limitePainel, listarPedidosPainel);
router.patch('/painel/pedidos/:id/status', autenticar, exigirPapel(...EQUIPE), limitePainel, mudarStatusPedido);
router.post('/painel/pedidos/mesa', autenticar, exigirPapel('garcom', 'admin'), limitePainel, anotarPedidoMesa);

export default router;