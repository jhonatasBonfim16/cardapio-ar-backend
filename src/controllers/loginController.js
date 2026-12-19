// src/controllers/loginController.js
// Login de qualquer pessoa (cliente, equipe, dono) no restaurante do cabeçalho X-Restaurante.
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import pool from '../model/db.js';
import { bloqueioAtivo } from '../model/regras.js';

// Usado quando o e-mail não existe, para a resposta demorar o mesmo tempo
// e não revelar quais e-mails têm conta.
const HASH_FALSO = bcrypt.hashSync('senha-falsa-para-igualar-o-tempo', 10);

const loginUsuario = async (req, res) => {
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const senha = req.body?.password;

    if (!email || typeof senha !== 'string' || senha.length === 0 || senha.length > 200) {
        return res.status(400).json({ message: 'E-mail e senha são obrigatórios!' });
    }

    try {
        const { rows } = await pool.query(
            `SELECT id, nome, email, senha, papel
               FROM public.clientes
              WHERE restaurante_id = $1 AND lower(email) = $2`,
            [req.restaurante.id, email]
        );
        const usuario = rows[0];

        const senhaCorreta = await bcrypt.compare(senha, usuario ? usuario.senha : HASH_FALSO);
        if (!usuario || !senhaCorreta) {
            return res.status(401).json({ message: 'E-mail ou senha inválidos!' });
        }

        if (await bloqueioAtivo(req.restaurante.id, 'conta', usuario.id)) {
            return res.status(403).json({ message: 'Esta conta está bloqueada.' });
        }

        // Cliente fica conectado por mais tempo; equipe e dono, só por um turno.
        const validade = usuario.papel === 'cliente' ? '7d' : '12h';
        const token = jwt.sign(
            { id: usuario.id, restaurante_id: req.restaurante.id },
            process.env.JWT_SECRET,
            { expiresIn: validade, algorithm: 'HS256' }
        );

        return res.status(200).json({
            message: 'Login realizado com sucesso!',
            token,
            usuario: { id: usuario.id, nome: usuario.nome, email: usuario.email, papel: usuario.papel },
            restaurante: { slug: req.restaurante.slug, nome: req.restaurante.nome },
        });
    } catch (error) {
        console.error('Erro no login:', error);
        return res.status(500).json({ message: 'Erro interno no servidor!' });
    }
};

export default loginUsuario;