// src/routes/adminRoutes.js — só administrador (e dono)
import express from 'express';
import { autenticar } from '../middleware/autenticar.js';
import { exigirPapel } from '../middleware/exigirPapel.js';
import { limitePainel } from '../middleware/limites.js';
import { listarMesas, criarMesas, novaChave, qrDaMesa, listarBloqueios, criarBloqueio, removerBloqueio, listarSuspeitos } from '../controllers/adminController.js';

const router = express.Router();
const so = [autenticar, exigirPapel('admin'), limitePainel];

router.get('/admin/mesas', ...so, listarMesas);
router.post('/admin/mesas', ...so, criarMesas);
router.post('/admin/mesas/:numero/nova-chave', ...so, novaChave);
router.get('/admin/mesas/:numero/qr', ...so, qrDaMesa);
router.get('/admin/bloqueios', ...so, listarBloqueios);
router.post('/admin/bloqueios', ...so, criarBloqueio);
router.delete('/admin/bloqueios/:id', ...so, removerBloqueio);
router.get('/admin/suspeitos', ...so, listarSuspeitos);

export default router;