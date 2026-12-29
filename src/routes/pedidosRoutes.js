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
import { criarChamado, statusDoChamado, listarChamados, mudarChamado } from '../controllers/chamadosController.js';
import { listarContas, encerrarConta } from '../controllers/caixaController.js';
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

// Chamar garçom (cliente na mesa, sem login) e a fila dos garçons
router.post('/chamados', limiteMesaIp, limiteMesaAparelho, criarChamado);
router.get('/chamados/:id', limiteMesaIp, limiteStatusMesa, statusDoChamado);
router.get('/painel/chamados', autenticar, exigirPapel('garcom', 'admin'), limitePainel, listarChamados);
router.patch('/painel/chamados/:id', autenticar, exigirPapel('garcom', 'admin'), limitePainel, mudarChamado);

// Caixa: contas das mesas abertas
router.get('/painel/contas', autenticar, exigirPapel('caixa', 'admin'), limitePainel, listarContas);
router.post('/painel/contas/:id/encerrar', autenticar, exigirPapel('caixa', 'admin'), limitePainel, encerrarConta);

export default router;