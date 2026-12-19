// src/controllers/equipeController.js
// O dono e o admin criam e listam as contas da equipe do PRÓPRIO restaurante
// (o restaurante vem do login, nunca do que o navegador envia).
import bcrypt from 'bcrypt';
import pool from '../model/db.js';
import { validarConta } from '../model/regras.js';

const PAPEIS_DA_EQUIPE = ['garcom', 'cozinha', 'caixa', 'admin'];

export const criarMembro = async (req, res) => {
    const papel = req.body?.papel;
    if (!PAPEIS_DA_EQUIPE.includes(papel)) {
        return res.status(400).json({ message: 'Papel inválido. Use garcom, cozinha, caixa ou admin.' });
    }
    // só o dono cria administradores
    if (papel === 'admin' && req.usuario.papel !== 'dono') {
        return res.status(403).json({ message: 'Só o dono pode criar administradores.' });
    }

    const dados = validarConta(req.body ?? {}, { telefoneObrigatorio: false });
    if (dados.erro) return res.status(400).json({ message: dados.erro });

    try {
        const senhaCriptografada = await bcrypt.hash(dados.password, 10);
        const { rows } = await pool.query(
            `INSERT INTO public.clientes (restaurante_id, nome, email, senha, telefone, papel)
             VALUES ($1, $2, $3, $4, $5, $6)
             RETURNING id, nome, email, papel`,
            [req.usuario.restaurante_id, dados.nome, dados.email, senhaCriptografada, dados.telefone, papel]
        );
        return res.status(201).json({ message: 'Conta criada com sucesso!', usuario: rows[0] });
    } catch (error) {
        if (error.code === '23505') {
            return res.status(409).json({ message: 'Este e-mail já está cadastrado neste restaurante!' });
        }
        console.error('Erro ao criar membro da equipe:', error);
        return res.status(500).json({ message: 'Erro interno no servidor.' });
    }
};

export const listarEquipe = async (req, res) => {
    try {
        const { rows } = await pool.query(
            `SELECT id, nome, email, papel, criado_em
               FROM public.clientes
              WHERE restaurante_id = $1 AND papel <> 'cliente'
              ORDER BY nome`,
            [req.usuario.restaurante_id]
        );
        return res.json(rows);
    } catch (error) {
        console.error('Erro ao listar a equipe:', error);
        return res.status(500).json({ message: 'Erro interno no servidor.' });
    }
};