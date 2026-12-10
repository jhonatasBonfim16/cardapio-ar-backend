// autenticar.js
// Middleware: exige um token JWT válido no cabeçalho Authorization: Bearer <token>
// e disponibiliza o cliente logado em req.usuario.
import jwt from 'jsonwebtoken';

export function autenticar(req, res, next) {
    const cabecalho = req.headers.authorization ?? '';
    const [tipo, token] = cabecalho.split(' ');

    if (tipo !== 'Bearer' || !token) {
        return res.status(401).json({ message: 'Faça login para continuar.' });
    }

    try {
        const dados = jwt.verify(token, process.env.JWT_SECRET);
        req.usuario = { id: dados.id };
        return next();
    } catch {
        return res.status(401).json({ message: 'Sessão expirada. Faça login novamente.' });
    }
}