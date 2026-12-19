// src/controllers/cadastroController.js
// Cadastro do CLIENTE (delivery) no restaurante informado no cabeçalho X-Restaurante.
// O papel é sempre "cliente": quem escolhe o papel de alguém é o dono, em /api/equipe.
import bcrypt from 'bcrypt';
import pool from '../model/db.js';
import { validarConta, bloqueioAtivo } from '../model/regras.js';

const cadastroUsuario = async (req, res) => {
    const dados = validarConta(req.body ?? {}, { telefoneObrigatorio: true });
    if (dados.erro) return res.status(400).json({ message: dados.erro });

    try {
        if (await bloqueioAtivo(req.restaurante.id, 'telefone', dados.telefone)) {
            return res.status(403).json({ message: 'Não foi possível criar a conta.' });
        }

        const senhaCriptografada = await bcrypt.hash(dados.password, 10);
        const { rows } = await pool.query(
            `INSERT INTO public.clientes (restaurante_id, nome, email, senha, telefone, papel)
             VALUES ($1, $2, $3, $4, $5, 'cliente')
             RETURNING id, nome, email`,
            [req.restaurante.id, dados.nome, dados.email, senhaCriptografada, dados.telefone]
        );

        return res.status(201).json({ message: 'Usuário cadastrado com sucesso!', usuario: rows[0] });
    } catch (error) {
        if (error.code === '23505') { // índice único: restaurante + e-mail
            return res.status(409).json({ message: 'Este e-mail já está cadastrado!' });
        }
        console.error('Erro no cadastro:', error);
        return res.status(500).json({ message: 'Erro interno no servidor ao realizar cadastro!' });
    }
};

export default cadastroUsuario;