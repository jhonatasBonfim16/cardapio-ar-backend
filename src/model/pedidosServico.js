// src/model/pedidosServico.js
// Peças compartilhadas pelos pedidos de mesa, de delivery e pelo painel da equipe.
import pool from './db.js';

export const MAX_ITENS = 50;
export const MAX_QUANTIDADE = 20;

// O que o CLIENTE lê na tela de acompanhamento
export const TEXTO_STATUS = {
    aguardando_confirmacao: 'Aguardando confirmação da equipe',
    enviado: 'Pedido enviado para a cozinha',
    recebido: 'Pedido recebido',
    em_preparo: 'Em preparação',
    aguardando_pagamento: 'Pronto, aguardando pagamento',
    pago: 'Pago',
    cancelado: 'Cancelado',
};

// Aceita '28.90', '28,90' e 'R$ 28,90'. Devolve centavos (inteiro) ou null se inválido.
export function precoParaCentavos(valor) {
    if (valor === null || valor === undefined) return null;
    let texto = String(valor).replace(/R\$/gi, '').replace(/\s/g, '');
    if (texto.includes(',')) texto = texto.replace(/\./g, '').replace(',', '.');
    const numero = Number(texto);
    if (!Number.isFinite(numero) || numero <= 0) return null;
    return Math.round(numero * 100);
}

// Remove caracteres de controle e espaços repetidos. NÃO escapa HTML:
// quem exibir o texto deve usar textContent.
export function limparTexto(texto, max) {
    return String(texto ?? '')
        .replace(/[\u0000-\u001F\u007F]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, max);
}

// Confere a lista vinda do navegador: só id e quantidade. Devolve { erro } ou { quantidades }.
export function validarItens(itens) {
    if (!Array.isArray(itens) || itens.length === 0 || itens.length > MAX_ITENS) {
        return { erro: 'Sua sacola está vazia ou tem itens demais.' };
    }
    const quantidades = new Map();
    for (const item of itens) {
        const id = Number(item?.id);
        const quantidade = Number(item?.quantidade);
        if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(quantidade) || quantidade < 1) {
            return { erro: 'Item inválido na sacola.' };
        }
        quantidades.set(id, (quantidades.get(id) ?? 0) + quantidade);
    }
    for (const quantidade of quantidades.values()) {
        if (quantidade > MAX_QUANTIDADE) return { erro: `Quantidade máxima por item: ${MAX_QUANTIDADE}.` };
    }
    return { quantidades };
}

// Nome e preço vêm do BANCO, só dos pratos ativos DESTE restaurante. Nada vem do navegador.
export async function precificar(restauranteId, quantidades) {
    const ids = [...quantidades.keys()];
    const { rows } = await pool.query(
        `SELECT id, nome, preco FROM public.pratos
          WHERE restaurante_id = $1 AND id = ANY($2::int[]) AND ativo = true`,
        [restauranteId, ids]
    );
    if (rows.length !== ids.length) {
        return { erro: 'Um dos itens não está mais disponível. Atualize o cardápio.' };
    }
    const porId = new Map(rows.map(r => [r.id, r]));
    let totalCentavos = 0;
    const itens = [];
    for (const id of ids) {
        const prato = porId.get(id);
        const unitario = precoParaCentavos(prato.preco);
        if (unitario === null) {
            console.error(`Preço inválido no prato id=${prato.id}:`, prato.preco);
            return { erro: 'Não foi possível calcular o pedido.', interno: true };
        }
        const quantidade = quantidades.get(id);
        totalCentavos += unitario * quantidade;
        itens.push({ id, nome: prato.nome, quantidade, preco_centavos: unitario });
    }
    return { itens, totalCentavos };
}

function itensDaLinha(linha) {
    const bruto = linha.itens_json;
    return typeof bruto === 'string' ? JSON.parse(bruto) : (bruto ?? []);
}

// O cupom: o que o cliente, a cozinha, o caixa e o entregador veem. NÃO é nota fiscal.
export function montarCupom(linha, nomeRestaurante) {
    const itens = itensDaLinha(linha).map(i => {
        const centavos = i.preco_centavos ?? Math.round(Number(i.preco ?? 0) * 100); // pedidos antigos
        return { nome: i.nome, quantidade: i.quantidade, subtotal: (centavos * i.quantidade) / 100 };
    });
    return {
        numero: linha.id,
        tipo: linha.tipo_pedido,
        mesa: linha.numero_mesa ?? null,
        restaurante: nomeRestaurante,
        criadoEm: linha.criado_em,
        itens,
        total: Number(linha.total),
        observacao: linha.observacao ?? null,
        status: linha.status,
        statusTexto: TEXTO_STATUS[linha.status] ?? linha.status,
        motivoCancelamento: linha.motivo_cancelamento ?? null,
        ...(linha.tipo_pedido === 'delivery'
            ? { endereco: linha.localizacao, telefone: linha.telefone_contato, formaPagamento: linha.forma_pagamento }
            : {}),
        aviso: 'Este cupom não é nota fiscal.',
    };
}

// Pedidos de mesa que ninguém confirmou em 10 minutos são cancelados ("expirado").
// Roda sempre que alguém lê ou cria pedidos, então não precisa de tarefa agendada.
export async function expirarPendentes(restauranteId) {
    await pool.query(
        `UPDATE public.pedidos
            SET status = 'cancelado', motivo_cancelamento = 'expirado', atualizado_em = now()
          WHERE restaurante_id = $1 AND status = 'aguardando_confirmacao'
            AND criado_em < now() - interval '10 minutes'`,
        [restauranteId]
    );
}

// Devolve a conta aberta da mesa; se não houver, abre uma (vale para dois garçons ao mesmo tempo).
export async function abrirOuBuscarSessao(restauranteId, numeroMesa, abertaPor) {
    const nova = await pool.query(
        `INSERT INTO public.sessoes_mesa (restaurante_id, numero_mesa, aberta_por, expira_em)
         VALUES ($1, $2, $3, now() + interval '12 hours')
         ON CONFLICT (restaurante_id, numero_mesa) WHERE status = 'aberta' DO NOTHING
         RETURNING id`,
        [restauranteId, numeroMesa, abertaPor]
    );
    if (nova.rows[0]) return nova.rows[0].id;

    const existente = await pool.query(
        `SELECT id FROM public.sessoes_mesa
          WHERE restaurante_id = $1 AND numero_mesa = $2 AND status = 'aberta'`,
        [restauranteId, numeroMesa]
    );
    return existente.rows[0].id;
}