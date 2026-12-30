// src/model/armazenamento.js — envia e apaga arquivos no Supabase Storage (bucket cardapio-midia).
// Os nomes são aleatórios e ficam numa pasta por restaurante (r<id>/). O cache de 1 ano é seguro porque
// um arquivo novo nunca reaproveita o nome de outro.
import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const BUCKET = 'cardapio-midia';
let cliente = null;
export const usarCliente = (c) => { cliente = c; }; // para testes
const obter = () => {
    cliente = cliente || createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY, { auth: { persistSession: false } });
    return cliente;
};

export async function enviar(restauranteId, arquivo) {
    const caminho = `r${restauranteId}/${crypto.randomUUID()}.${arquivo.extensao}`;
    const { error } = await obter().storage.from(BUCKET).upload(caminho, arquivo.buffer, { contentType: arquivo.tipo, cacheControl: '31536000', upsert: false });
    if (error) throw new Error(`Falha no envio ao Storage: ${error.message}`);
    return `${process.env.SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${caminho}`;
}

// Só apaga arquivos da pasta do próprio restaurante
export async function apagar(restauranteId, urls) {
    const caminhos = urls.filter(Boolean).map(u => String(u).split(`/object/public/${BUCKET}/`)[1]).filter(c => c && c.startsWith(`r${restauranteId}/`));
    if (caminhos.length === 0) return;
    const { error } = await obter().storage.from(BUCKET).remove(caminhos);
    if (error) console.error('Não foi possível apagar arquivos antigos:', error.message);
}