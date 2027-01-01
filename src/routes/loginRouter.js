import express from "express";
import loginUsuario from '../controllers/loginController.js'
import {resolverRestaurante} from '../middleware/restaurante.js';


const router = express.Router();

router.post('/usuario/login', resolverRestaurante, loginUsuario)

export default router; 