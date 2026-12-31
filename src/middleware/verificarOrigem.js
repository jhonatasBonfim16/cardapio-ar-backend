// src/middleware/verificarOrigem.js
// Mitigação de CSRF para rotas de escrita (POST, PUT, PATCH, DELETE) com cookie HttpOnly.
const METODOS_ESCRITA = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function normalizarOrigem(valor) {
    if (typeof valor !== 'string' || !valor.trim()) return null;
    try {
        const url = new URL(valor.trim());
        return `${url.protocol}//${url.host}`.toLowerCase();
    } catch {
        return null;
    }
}

function carregarOrigensPermitidas() {
    const lista = (process.env.CORS_ORIGENS ?? '')
        .split(',')
        .map((item) => normalizarOrigem(item))
        .filter(Boolean);

    if (process.env.FRONTEND_URL) {
        const principal = normalizarOrigem(process.env.FRONTEND_URL);
        if (principal) lista.push(principal);
    }

    if (process.env.NODE_ENV !== 'production' && !process.env.RENDER) {
        lista.push('http://localhost:3000', 'http://localhost:5173', 'http://127.0.0.1:5500');
    }

    return new Set(lista);
}

export function verificarOrigem(req, res, next) {
    if (!METODOS_ESCRITA.has(req.method.toUpperCase())) {
        return next();
    }

    // Se a requisição não usa cookie de sessão (ex.: integração server-to-server só com Bearer),
    // não precisa bloquear por Origin de browser.
    const temCookieSessao = Boolean(req.cookies?.[process.env.COOKIE_SESSAO || 'painel_token']);
    if (!temCookieSessao) {
        return next();
    }

    const permitidas = carregarOrigensPermitidas();
    if (permitidas.size === 0) {
        console.error('CORS_ORIGENS não configurado para validar CSRF.');
        return res.status(503).json({ message: 'Validação de origem indisponível.' });
    }

    const origemHeader = normalizarOrigem(req.get('Origin'));
    const refererHeader = normalizarOrigem(req.get('Referer'));
    const origemEfetiva = origemHeader ?? refererHeader;

    // Requisições cross-site de browser com cookie sempre enviam Origin (ou Referer).
    if (!origemEfetiva || !permitidas.has(origemEfetiva)) {
        return res.status(403).json({ message: 'Origem da requisição não autorizada.' });
    }

    return next();
}