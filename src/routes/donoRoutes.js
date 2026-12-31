// src/routes/donoRoutes.js — só o DONO (exigirPapel() sem lista: só o dono passa)
import express from 'express';
import multer from 'multer';
import { autenticar } from '../middleware/autenticar.js';
import { exigirPapel } from '../middleware/exigirPapel.js';
import { limitePainel, limiteUpload } from '../middleware/limites.js';
import { LIMITES } from '../model/arquivos.js';
import { listarPratos, criarPrato, editarPrato, alternarAtivo, apagarPrato } from '../controllers/pratosController.js';

const router = express.Router();
const so = [autenticar, exigirPapel(), limitePainel];

// Os arquivos ficam na memória só durante a conferência. Limites duros: 3 arquivos, o maior com 15 MB.
const enviarArquivos = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: Math.max(LIMITES.foto, LIMITES.glb, LIMITES.usdz), files: 3, fields: 8, fieldSize: 2048, parts: 12 },
}).fields([{ name: 'foto', maxCount: 1 }, { name: 'modelo3d', maxCount: 1 }, { name: 'modelo3d_ios', maxCount: 1 }]);

const receber = (req, res, next) => enviarArquivos(req, res, (erro) => {
    if (!erro) return next();
    const grande = erro.code === 'LIMIT_FILE_SIZE';
    return res.status(grande ? 413 : 400).json({ message: grande ? 'Arquivo grande demais.' : 'Envio inválido.' });
});

function exigirIdPositivo(req, res, next) {
    const bruto = String(req.params.id ?? '').trim();
    if (!/^[1-9]\d*$/.test(bruto)) {
        return res.status(400).json({ message: 'ID de prato inválido.' });
    }
    req.pratoId = Number(bruto);
    return next();
}

router.get('/dono/pratos', ...so, listarPratos);
router.post('/dono/pratos', ...so, limiteUpload, receber, criarPrato);
router.put('/dono/pratos/:id', ...so, exigirIdPositivo, limiteUpload, receber, editarPrato);
router.patch('/dono/pratos/:id/ativo', ...so, exigirIdPositivo, alternarAtivo);
router.delete('/dono/pratos/:id', ...so, exigirIdPositivo, apagarPrato);

export default router;