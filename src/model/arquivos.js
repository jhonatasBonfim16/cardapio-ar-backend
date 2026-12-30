// src/model/arquivos.js — confere se cada arquivo enviado é MESMO o que diz ser.
// O nome e o tipo informados pelo navegador não valem nada: só o conteúdo conta.
import sharp from 'sharp';

export const LIMITES = { foto: 3 * 1024 * 1024, glb: 10 * 1024 * 1024, usdz: 15 * 1024 * 1024 };
const MB = (n) => `${Math.round(n / 1024 / 1024)} MB`;

// Foto: precisa ser uma imagem JPEG, PNG ou WebP de verdade. É decodificada e gravada de novo em WebP
// (1200 px no máximo): isso derruba qualquer coisa escondida no arquivo e apaga os metadados (como o GPS).
export async function prepararFoto(buffer) {
    if (buffer.length > LIMITES.foto) return { erro: `A foto passa de ${MB(LIMITES.foto)}.` };
    try {
        const entrada = () => sharp(buffer, { limitInputPixels: 25_000_000 });
        const { format } = await entrada().metadata();
        if (!['jpeg', 'png', 'webp'].includes(format)) return { erro: 'A foto precisa ser JPEG, PNG ou WebP.' };
        const saida = await entrada().rotate().resize({ width: 1200, height: 1200, fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();
        return { buffer: saida, tipo: 'image/webp', extensao: 'webp' };
    } catch (e) {
        return { erro: 'Não foi possível ler esta foto: ela está corrompida ou não é uma imagem válida.' };
    }
}

// GLB: cabeçalho "glTF", versão 2, tamanho declarado igual ao do arquivo, bloco JSON legível,
// e nenhuma referência a arquivos de fora (um GLB legítimo carrega tudo dentro dele).
export function validarGlb(buf) {
    if (buf.length > LIMITES.glb) return { erro: `O modelo GLB passa de ${MB(LIMITES.glb)}.` };
    if (buf.length < 28 || buf.readUInt32LE(0) !== 0x46546c67) return { erro: 'Este arquivo não é um GLB (cabeçalho inválido).' };
    if (buf.readUInt32LE(4) !== 2) return { erro: 'Use o formato glTF 2.0 (GLB versão 2).' };
    if (buf.readUInt32LE(8) !== buf.length) return { erro: 'O arquivo GLB está corrompido (o tamanho não confere).' };
    const tamanhoJson = buf.readUInt32LE(12);
    if (buf.readUInt32LE(16) !== 0x4e4f534a || tamanhoJson > 2 * 1024 * 1024 || 20 + tamanhoJson > buf.length) return { erro: 'O arquivo GLB está corrompido (bloco de dados inválido).' };
    let json;
    try { json = JSON.parse(buf.toString('utf8', 20, 20 + tamanhoJson)); } catch (e) { return { erro: 'O arquivo GLB está corrompido (dados ilegíveis).' }; }
    if (!json || json.asset?.version !== '2.0') return { erro: 'Este GLB não é glTF 2.0.' };
    for (const lista of [json.buffers, json.images]) {
        for (const item of Array.isArray(lista) ? lista : []) {
            if (typeof item?.uri === 'string' && !item.uri.startsWith('data:')) return { erro: 'O modelo aponta para arquivos externos. Exporte o GLB com tudo dentro dele.' };
        }
    }
    return { buffer: buf, tipo: 'model/gltf-binary', extensao: 'glb' };
}

// USDZ: é um pacote ZIP. Confere a lista de arquivos de dentro SEM descompactar nada:
// só tipos de modelo e textura, sem compressão (como manda o formato), sem caminhos perigosos e com tamanho total limitado.
const DENTRO_DO_USDZ = new Set(['usd', 'usda', 'usdc', 'png', 'jpg', 'jpeg', 'webp', 'exr', 'mtlx']);
export function validarUsdz(buf) {
    if (buf.length > LIMITES.usdz) return { erro: `O modelo USDZ passa de ${MB(LIMITES.usdz)}.` };
    if (buf.length < 100 || buf.readUInt32LE(0) !== 0x04034b50) return { erro: 'Este arquivo não é um USDZ (não é um pacote válido).' };
    let fim = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { fim = i; break; }
    if (fim < 0) return { erro: 'O pacote USDZ está corrompido.' };
    const total = buf.readUInt16LE(fim + 10);
    let pos = buf.readUInt32LE(fim + 16);
    if (total < 1 || total > 200 || pos >= buf.length) return { erro: 'O pacote USDZ está corrompido.' };
    let soma = 0, primeiro = null;
    for (let i = 0; i < total; i++) {
        if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== 0x02014b50) return { erro: 'O pacote USDZ está corrompido.' };
        const metodo = buf.readUInt16LE(pos + 10), real = buf.readUInt32LE(pos + 24);
        const nomeLen = buf.readUInt16LE(pos + 28), extraLen = buf.readUInt16LE(pos + 30), comentLen = buf.readUInt16LE(pos + 32);
        const nome = buf.toString('utf8', pos + 46, pos + 46 + nomeLen);
        if (metodo !== 0) return { erro: 'O USDZ precisa ter os arquivos sem compressão.' };
        if (nome.includes('..') || nome.startsWith('/') || nome.includes('\\') || nome.includes('\0')) return { erro: 'O USDZ contém um caminho perigoso.' };
        if (!nome.endsWith('/')) {
            const ext = nome.split('.').pop().toLowerCase();
            if (!DENTRO_DO_USDZ.has(ext)) return { erro: `O USDZ contém um tipo de arquivo não permitido (.${ext}).` };
            if (primeiro === null) primeiro = ext;
        }
        soma += real;
        if (soma > 60 * 1024 * 1024) return { erro: 'O conteúdo do USDZ é grande demais.' };
        pos += 46 + nomeLen + extraLen + comentLen;
    }
    if (!['usd', 'usda', 'usdc'].includes(primeiro)) return { erro: 'O primeiro arquivo do USDZ precisa ser o modelo (.usdc, .usda ou .usd).' };
    return { buffer: buf, tipo: 'model/vnd.usdz+zip', extensao: 'usdz' };
}