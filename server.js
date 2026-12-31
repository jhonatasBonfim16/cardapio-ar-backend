// server.js
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';

import {
    limiteGeral,
    limiteLoginIp,
    limiteLoginEmail,
    limiteCadastro,
    limiteChamados,
} from './src/middleware/limites.js';

import listRouter from './src/routes/api.js';
import postCadastro from './src/routes/cadastroRouter.js';
import postLogin from './src/routes/loginRouter.js';
import donoRoutes from './src/routes/donoRoutes.js';

// --- Pedidos (preço calculado no servidor, exige login) ---
import pedidosRoutes from './src/routes/pedidosRoutes.js';
import equipeRoutes from './src/routes/equipeRoutes.js';
import adminRoutes from './src/routes/adminRoutes.js';
import chamadosRoutes from './src/routes/chamadosRoutes.js';
import { resolverRestaurante } from './src/middleware/restaurante.js';
import { verificarOrigem } from './src/middleware/verificarOrigem.js';

// --- DESLIGADAS de propósito ---
// postCriarPrato: a rota não exige login. Volta na etapa do painel de pratos, protegida.
// import postCriarPrato from './src/routes/postCriarPrato.js';
// EnviarPedidoRouter: repetia POST /api/usuario (o cadastro responde antes), nunca era alcançada.
// postInputApi e checarStatusPedidoRouter (pedidoController antigo): aceitavam o preço vindo do
// navegador e mostravam pedidos sem login. Substituídos por pedidosRoutes (pedidosController).

// Sem esta chave os tokens não podem ser verificados: melhor não subir do que subir quebrado
if (!process.env.JWT_SECRET) {
    console.error('Variável JWT_SECRET não definida. Encerrando.');
    process.exit(1);
}

const PORT = process.env.PORT ?? 3000;
const app = express();

// No Render há um proxy na frente: sem isto o limitador enxerga o IP do proxy, e não o do cliente
app.set('trust proxy', 1);

app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));

// Só o seu front pode chamar a API pelo navegador.
// Para liberar outros endereços (ex.: previews da Vercel), defina CORS_ORIGENS separando por vírgula.
const origensPermitidas = (process.env.CORS_ORIGENS ?? 'https://cardapio-ar-frontend.vercel.app')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, '').toLowerCase())
    .filter(Boolean);

app.use(cors({
    origin(origem, callback) {
        // Sem "origem" = chamadas de servidor ou ferramentas (curl, Postman): permitidas
        if (!origem) return callback(null, true);
        const normalizada = origem.trim().replace(/\/+$/, '').toLowerCase();
        if (origensPermitidas.includes(normalizada)) return callback(null, true);
        return callback(null, false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Restaurante'],
    maxAge: 600,
}));

// Rota de saúde (usada pelo Render e por você) fica antes dos limites
app.get('/saude', (req, res) => res.json({ ok: true }));

app.use(limiteGeral);
app.use(express.json({ limit: '20kb' }));
app.use(cookieParser());
app.use(verificarOrigem);

// Limites específicos (precisam vir depois do express.json, porque leem dados do corpo)
app.use('/api/usuario/login', limiteLoginIp, limiteLoginEmail);
app.post('/api/usuario', limiteCadastro);
app.post('/api/chamados', limiteChamados);

// Rotas públicas: o restaurante vem do cabeçalho X-Restaurante. Resolvido aqui, uma vez só,
// para nenhuma rota depender de lembrar de chamar o resolverRestaurante.
app.use('/api/cardapio', resolverRestaurante);
app.use('/api/usuario', resolverRestaurante);
app.use('/api/pedidos/mesa', resolverRestaurante); // cliente na mesa (sem login)
app.use('/api/chamados', resolverRestaurante);

app.use('/api', listRouter);
app.use('/api', postCadastro);
app.use('/api', postLogin);
app.use('/api', donoRoutes);
app.use('/api', pedidosRoutes);
app.use('/api', equipeRoutes);
app.use('/api', adminRoutes);
app.use('/api', chamadosRoutes);

app.use((req, res) => {
    res.status(404).json({ message: 'Rota não encontrada.' });
});

// Último recurso: nunca devolve detalhes internos ao cliente
app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err.type === 'entity.parse.failed') {
        return res.status(400).json({ message: 'JSON inválido.' });
    }
    if (err.type === 'entity.too.large') {
        return res.status(413).json({ message: 'Requisição grande demais.' });
    }
    console.error('Erro não tratado:', err);
    return res.status(500).json({ message: 'Erro interno no servidor.' });
});

app.listen(PORT, () => {
    console.log(`Servidor ativo na porta ${PORT}`);
});