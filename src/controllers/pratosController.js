// src/controllers/pratosController.js — o dono cadastra, edita, esconde e apaga pratos, com fotos e modelos 3D.
// Tudo que vem do navegador é conferido aqui: textos (sem < >, sem caracteres de controle), preço, limites do plano
// e o CONTEÚDO de cada arquivo. Os endereços dos arquivos são sempre gerados pelo servidor, nunca digitados.
import pool from '../model/db.js';
import { PLANOS, chaveDoPlano } from '../model/planos.js';
import { prepararFoto, validarGlb, validarUsdz } from '../model/arquivos.js';
import { enviar, apagar } from '../model/armazenamento.js';

const COLUNAS = 'id, nome, preco, descricao, foto, modelo3d, modelo3d_ios, categoria, ativo';
const PROIBIDO = /[<>\u0000-\u001F\u007F]/; // marcas de HTML e caracteres de controle

function texto(valor, rotulo, min, max) {
  const t = String(valor ?? '').replace(/\s+/g, ' ').trim();
  if (t.length < min || t.length > max) return { erro: `${rotulo}: use de ${min} a ${max} caracteres.` };
  if (PROIBIDO.test(t)) return { erro: `${rotulo}: não use os símbolos < e > nem caracteres de controle.` };
  return { valor: t };
}

function lerCampos(corpo) {
  const nome = texto(corpo.nome, 'Nome', 2, 80);
  const descricao = texto(corpo.descricao, 'Descrição', 0, 400);
  const categoria = texto(corpo.categoria, 'Categoria', 2, 30);
  for (const campo of [nome, descricao, categoria]) if (campo.erro) return campo;
  if (!/^[a-zà-ÿ0-9][a-zà-ÿ0-9 -]*$/i.test(categoria.valor)) return { erro: 'Categoria: use só letras, números, espaço e hífen.' };
  const bruto = String(corpo.preco ?? '').trim();
  if (!/^\d{1,4}([.,]\d{1,2})?$/.test(bruto) || Number(bruto.replace(',', '.')) <= 0) return { erro: 'Preço inválido. Exemplo: 49,90.' };
  return { nome: nome.valor, descricao: descricao.valor || null, categoria: categoria.valor.toLowerCase(), preco: Number(bruto.replace(',', '.')).toFixed(2) };
}

function parseId(param) {
  const bruto = String(param ?? '').trim();
  if (!/^[1-9]\d*$/.test(bruto)) return null;
  const id = Number(bruto);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

async function situacaoDoPlano(restauranteId) {
  const { rows } = await pool.query('SELECT plano FROM public.restaurantes WHERE id = $1', [restauranteId]);
  const chave = chaveDoPlano(rows[0]?.plano);
  const planoBase = PLANOS[chave] ?? {};
  const { rows: c } = await pool.query('SELECT count(*)::int AS n FROM public.pratos WHERE restaurante_id = $1', [restauranteId]);
  const usados = Number(c[0]?.n ?? 0);
  const maxPratos = Number.isFinite(Number(planoBase.maxPratos)) ? Number(planoBase.maxPratos) : null;
  return {
    chave,
    nome: planoBase.nome ?? chave,
    maxPratos,
    permite3d: Boolean(planoBase.permite3d),
    usados,
  };
}

// Confere os arquivos recebidos. Modelos 3D só no plano completo.
async function conferirArquivos(files, plano) {
  const saida = {};

  if (files?.foto?.[0]) {
    try {
      saida.foto = await prepararFoto(files.foto[0].buffer);
    } catch {
      return { erro: 'Foto: arquivo inválido ou corrompido.', status: 400 };
    }
  }

  if (files?.modelo3d?.[0] || files?.modelo3d_ios?.[0]) {
    if (!plano.permite3d) return { erro: 'Modelos 3D fazem parte do plano completo.', status: 403 };
    if (files.modelo3d?.[0]) {
      try {
        saida.modelo3d = validarGlb(files.modelo3d[0].buffer);
      } catch {
        return { erro: 'Modelo GLB: arquivo inválido ou corrompido.', status: 400 };
      }
    }
    if (files.modelo3d_ios?.[0]) {
      try {
        saida.modelo3d_ios = validarUsdz(files.modelo3d_ios[0].buffer);
      } catch {
        return { erro: 'Modelo USDZ: arquivo inválido ou corrompido.', status: 400 };
      }
    }
  }

  for (const [campo, r] of Object.entries(saida)) {
    if (r?.erro) {
      const rotulo = campo === 'foto' ? 'Foto' : campo === 'modelo3d' ? 'Modelo GLB' : 'Modelo USDZ';
      return { erro: `${rotulo}: ${r.erro}`, status: 400 };
    }
  }

  return { arquivos: saida };
}

async function enviarTodos(restauranteId, arquivos) {
  const urls = {};
  try {
    for (const [campo, arquivo] of Object.entries(arquivos)) {
      urls[campo] = await enviar(restauranteId, arquivo);
    }
    return { urls };
  } catch (e) {
    console.error(e.message);
    await apagar(restauranteId, Object.values(urls));
    return { erro: 'Não foi possível guardar os arquivos. Tente de novo.' };
  }
}

export const listarPratos = async (req, res) => {
  try {
    const plano = await situacaoDoPlano(req.usuario.restaurante_id);
    const { rows } = await pool.query(
      `SELECT ${COLUNAS} FROM public.pratos WHERE restaurante_id = $1 ORDER BY id`,
      [req.usuario.restaurante_id]
    );
    return res.json({
      plano: {
        chave: plano.chave,
        nome: plano.nome,
        maxPratos: plano.maxPratos,
        usados: plano.usados,
        permite3d: plano.permite3d,
      },
      pratos: rows,
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ message: 'Erro interno no servidor.' });
  }
};

export const criarPrato = async (req, res) => {
  const restauranteId = req.usuario.restaurante_id;
  const campos = lerCampos(req.body ?? {});
  if (campos.erro) return res.status(400).json({ message: campos.erro });

  let urls = {};
  try {
    const plano = await situacaoDoPlano(restauranteId);
    if (plano.maxPratos !== null && plano.usados >= plano.maxPratos) {
      return res.status(403).json({
        message: `O plano ${plano.nome} permite até ${plano.maxPratos} pratos. Apague um prato ou passe para o plano completo.`,
      });
    }
    const conf = await conferirArquivos(req.files, plano);
    if (conf.erro) return res.status(conf.status).json({ message: conf.erro });

    const env = await enviarTodos(restauranteId, conf.arquivos);
    if (env.erro) return res.status(502).json({ message: env.erro });
    urls = env.urls;

    const { rows } = await pool.query(
      `INSERT INTO public.pratos (restaurante_id, nome, preco, descricao, categoria, foto, modelo3d, modelo3d_ios, ativo)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, true) RETURNING ${COLUNAS}`,
      [
        restauranteId,
        campos.nome,
        campos.preco,
        campos.descricao,
        campos.categoria,
        urls.foto ?? null,
        urls.modelo3d ?? null,
        urls.modelo3d_ios ?? null,
      ]
    );
    return res.status(201).json({ prato: rows[0] });
  } catch (err) {
    console.error('Erro ao criar prato:', err);
    await apagar(restauranteId, Object.values(urls));
    return res.status(500).json({ message: 'Erro interno no servidor.' });
  }
};

export const editarPrato = async (req, res) => {
  const restauranteId = req.usuario.restaurante_id;
  const id = req.pratoId ?? parseId(req.params.id);
  if (!id) return res.status(400).json({ message: 'ID de prato inválido.' });

  const campos = lerCampos(req.body ?? {});
  if (campos.erro) return res.status(400).json({ message: campos.erro });

  let urls = {};
  try {
    const { rows: atuais } = await pool.query(
      `SELECT ${COLUNAS} FROM public.pratos WHERE id = $1 AND restaurante_id = $2`,
      [id, restauranteId]
    );
    if (!atuais[0]) return res.status(404).json({ message: 'Prato não encontrado.' });

    const plano = await situacaoDoPlano(restauranteId);
    const conf = await conferirArquivos(req.files, plano);
    if (conf.erro) return res.status(conf.status).json({ message: conf.erro });

    const env = await enviarTodos(restauranteId, conf.arquivos);
    if (env.erro) return res.status(502).json({ message: env.erro });
    urls = env.urls;

    const { rows } = await pool.query(
      `UPDATE public.pratos SET nome = $3, preco = $4, descricao = $5, categoria = $6,
                    foto = COALESCE($7, foto), modelo3d = COALESCE($8, modelo3d), modelo3d_ios = COALESCE($9, modelo3d_ios)
              WHERE id = $1 AND restaurante_id = $2 RETURNING ${COLUNAS}`,
      [
        id,
        restauranteId,
        campos.nome,
        campos.preco,
        campos.descricao,
        campos.categoria,
        urls.foto ?? null,
        urls.modelo3d ?? null,
        urls.modelo3d_ios ?? null,
      ]
    );

    await apagar(restauranteId, [
      urls.foto && atuais[0].foto,
      urls.modelo3d && atuais[0].modelo3d,
      urls.modelo3d_ios && atuais[0].modelo3d_ios,
    ]);
    return res.json({ prato: rows[0] });
  } catch (err) {
    console.error('Erro ao editar prato:', err);
    await apagar(restauranteId, Object.values(urls));
    return res.status(500).json({ message: 'Erro interno no servidor.' });
  }
};

export const alternarAtivo = async (req, res) => {
  const id = req.pratoId ?? parseId(req.params.id);
  if (!id) return res.status(400).json({ message: 'ID de prato inválido.' });

  try {
    const { rows } = await pool.query(
      'UPDATE public.pratos SET ativo = NOT ativo WHERE id = $1 AND restaurante_id = $2 RETURNING id, ativo',
      [id, req.usuario.restaurante_id]
    );
    if (!rows[0]) return res.status(404).json({ message: 'Prato não encontrado.' });
    return res.json(rows[0]);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ message: 'Erro interno no servidor.' });
  }
};

export const apagarPrato = async (req, res) => {
  const restauranteId = req.usuario.restaurante_id;
  const id = req.pratoId ?? parseId(req.params.id);
  if (!id) return res.status(400).json({ message: 'ID de prato inválido.' });

  try {
    const { rows } = await pool.query(
      'DELETE FROM public.pratos WHERE id = $1 AND restaurante_id = $2 RETURNING foto, modelo3d, modelo3d_ios',
      [id, restauranteId]
    );
    if (!rows[0]) return res.status(404).json({ message: 'Prato não encontrado.' });
    await apagar(restauranteId, [rows[0].foto, rows[0].modelo3d, rows[0].modelo3d_ios]);
    return res.json({ ok: true });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ message: 'Erro interno no servidor.' });
  }
};