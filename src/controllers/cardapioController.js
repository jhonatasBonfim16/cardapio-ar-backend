// src/controllers/cardapioController.js
// Lista os pratos ATIVOS do restaurante do cabeçalho X-Restaurante (opcionalmente de uma categoria).
// A lista de 10 em 10 com cache entra na etapa do cardápio.
import pool from '../model/db.js';

const COLUNAS = 'id, nome, preco, descricao, foto, modelo3d, modelo3d_ios, categoria';

export const listarPratos = async (req, res) => {
    try {
        // ?categoria=a&categoria=b chega como lista: só aceita texto
        const categoria = typeof req.query.categoria === 'string' ? req.query.categoria.trim() : '';

        const { rows } = categoria
            ? await pool.query(
                `SELECT ${COLUNAS} FROM public.pratos
                  WHERE restaurante_id = $1 AND ativo = true AND lower(trim(categoria)) = lower($2)
                  ORDER BY id ASC`,
                [req.restaurante?.id, categoria])
            : await pool.query(
                `SELECT ${COLUNAS} FROM public.pratos
                  WHERE restaurante_id = $1 AND ativo = true
                  ORDER BY id ASC`,
                [req.restaurante?.id]);

        // 30 segundos de cache: muitos clientes viram poucas consultas ao banco
        res.set('Cache-Control', 'public, max-age=30');
        res.set('Vary', 'X-Restaurante');
        return res.json(rows);
    } catch (error) {
        console.error('Erro ao ler os pratos:', error);
        return res.status(500).json({ error: 'Falha interna no servidor.' });
    }
};

export default listarPratos;



