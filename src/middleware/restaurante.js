// src/middleware/restaurante.js
// Descobre de qual restaurante é a requisição. O front envia o endereço curto (slug)
// no cabeçalho X-Restaurante. Só serve para rotas PÚBLICAS (cardápio, cadastro, login):
// nas rotas com login, o restaurante vem do token, nunca do cabeçalho.
import pool from '../model/db.js';

const FORMATO_SLUG = /^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?$/;
const TTL_MS = 60_000;
const MAX_ENTRADAS = 500;
const cache = new Map(); // slug -> { dados, expira }

export function limparCacheRestaurantes() {
    cache.clear();
}

async function buscarRestaurante(slug) {
    const guardado = cache.get(slug);
    if (guardado && guardado.expira > Date.now()) return guardado.dados;

    const { rows } = await pool.query(
        'SELECT id, slug, nome FROM public.restaurantes WHERE slug = $1 AND ativo = true',
        [slug]
    );
    const dados = rows[0] ?? null;

    if (cache.size >= MAX_ENTRADAS) cache.clear(); // evita crescer sem limite com endereços inventados
    cache.set(slug, { dados, expira: Date.now() + TTL_MS });
    return dados;
}

export async function resolverRestaurante(req, res, next) {
    // RESTAURANTE_PADRAO: transição, para o front antigo (que não envia o cabeçalho) continuar
    // funcionando. Remova esta variável quando o front novo estiver no ar.
   // const slug = String(req.get('X-Restaurante') ?? process.env.RESTAURANTE_PADRAO ?? '').toLowerCase();

    if (!FORMATO_SLUG.test(slug)) {
        return res.status(400).json({ message: 'Restaurante não informado.' });
    }

    try {
        const restaurante = await buscarRestaurante(slug);
        if (!restaurante) return res.status(404).json({ message: 'Restaurante não encontrado.' });
        req.restaurante = restaurante;
        return next();
    } catch (err) {
        console.error('Erro ao buscar o restaurante:', err);
        return res.status(500).json({ message: 'Erro interno no servidor.' });
    }
}