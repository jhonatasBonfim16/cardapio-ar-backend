import express from "express";
import cadastroUsuario from '../controllers/cadastroController.js';
import {resolverRestaurante} from '../middleware/restaurante.js';

const router = express.Router();

router.post('/usuario',resolverRestaurante, cadastroUsuario)

export default router; 