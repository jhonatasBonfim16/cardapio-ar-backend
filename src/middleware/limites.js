// src/middleware/limites.js
// Limites de requisição por rota.
// Atenção: num restaurante todos os clientes saem pelo MESMO IP (o Wi-Fi do local),
// então limites por IP precisam ser folgados. Onde dá, o limite é por e-mail ou por usuário.
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';

const base = { standardHeaders: true, legacyHeaders: false };
const aviso = (texto) => ({ message: texto }); // o front lê response.message

const normalizarEmail = (req) =>
    String(req.body?.email ?? '').toLowerCase().trim() || 'sem-email';

const idDoUsuario = (req) => String(req.usuario?.id ?? 'anonimo');

// Rede de segurança contra inundação, por IP (folgado por causa do Wi-Fi compartilhado)
export const limiteGeral = rateLimit({
    ...base,
    windowMs: 10 * 60 * 1000,
    max: 2000,
    message: aviso('Muitas requisições. Tente novamente em alguns minutos.'),
});

// Login: teto por IP...
export const limiteLoginIp = rateLimit({
    ...base,
    windowMs: 15 * 60 * 1000,
    max: 100,
    message: aviso('Muitas tentativas de login. Tente novamente mais tarde.'),
});

// ...e poucas FALHAS por e-mail (tentativas que deram certo não contam)
export const limiteLoginEmail = rateLimit({
    ...base,
    windowMs: 15 * 60 * 1000,
    max: 8,
    skipSuccessfulRequests: true,
    keyGenerator: normalizarEmail,
    message: aviso('Muitas tentativas para este e-mail. Tente novamente em 15 minutos.'),
});

// Cadastro de conta
export const limiteCadastro = rateLimit({
    ...base,
    windowMs: 60 * 60 * 1000,
    max: 30,
    message: aviso('Muitos cadastros a partir desta rede. Tente novamente mais tarde.'),
});

// Criar pedido: por cliente logado (use depois do middleware autenticar)
export const limitePedidos = rateLimit({
    ...base,
    windowMs: 10 * 60 * 1000,
    max: 20,
    keyGenerator: idDoUsuario,
    message: aviso('Você fez pedidos demais em pouco tempo. Aguarde um pouco.'),
});

// Cliente na mesa (sem login): teto por IP folgado (o Wi-Fi do restaurante é um IP só)...
export const limiteMesaIp = rateLimit({
    ...base,
    windowMs: 10 * 60 * 1000,
    max: 300,
    message: aviso('Muitos pedidos vindos desta rede. Aguarde um pouco.'),
});

// ...e um limite por aparelho (o código que o navegador envia)
export const limiteMesaAparelho = rateLimit({
    ...base,
    windowMs: 10 * 60 * 1000,
    max: 30,
    keyGenerator: (req) => String(req.body?.dispositivoId ?? 'sem-aparelho').slice(0, 64),
    message: aviso('Muitos pedidos deste aparelho. Aguarde um pouco.'),
});

// Acompanhar o pedido da mesa (consulta a cada poucos segundos), por aparelho
export const limiteStatusMesa = rateLimit({
    ...base,
    windowMs: 60 * 1000,
    max: 60,
    keyGenerator: (req) => String(req.query?.d ?? 'sem-aparelho').slice(0, 64),
    message: aviso('Muitas consultas. Aguarde um instante.'),
});

// Envio de fotos e modelos (pesado): poucos por vez, por pessoa logada
export const limiteUpload = rateLimit({
    ...base,
    windowMs: 10 * 60 * 1000,
    max: 30,
    keyGenerator: idDoUsuario,
    message: aviso('Muitos envios seguidos. Aguarde alguns minutos.'),
});

// Telas da equipe (atualizam sozinhas a cada poucos segundos), por pessoa logada
export const limitePainel = rateLimit({
    ...base,
    windowMs: 60 * 1000,
    max: 240,
    keyGenerator: idDoUsuario,
    message: aviso('Muitas atualizações. Aguarde um instante.'),
});

// Consulta de status (o front consulta a cada poucos segundos): por cliente logado
export const limiteStatus = rateLimit({
    ...base,
    windowMs: 60 * 1000,
    max: 30,
    keyGenerator: idDoUsuario,
    message: aviso('Muitas consultas. Aguarde um instante.'),
});

// Chamados de mesa: limite por IP normalizado (IPv4/IPv6) + número da mesa
export const limiteChamados = rateLimit({
    ...base,
    windowMs: 10 * 60 * 1000, // janela de 10 minutos
    max: 6, // máximo de 6 tentativas de chamado a cada 10 min por IP/mesa
    keyGenerator: (req) => {
        const mesa = Number(req.body?.mesa) || 'sem-mesa';
        const ip = ipKeyGenerator(req.ip ?? '');
        return `${ip}:${mesa}`;
    },
    message: aviso('Muitos chamados seguidos desta mesa. Aguarde alguns minutos.'),
});