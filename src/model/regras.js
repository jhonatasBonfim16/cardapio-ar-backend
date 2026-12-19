// src/model/regras.js
// Validações de conta e consultas de bloqueio usadas por mais de um controller.
import pool from './db.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export const soDigitos = (texto) => String(texto ?? '').replace(/\D/g, '');

// Confere os campos de uma conta. Devolve { erro } ou os valores já limpos.
export function validarConta({ nome, email, password, telefone }, { telefoneObrigatorio }) {
    const nomeLimpo = String(nome ?? '').trim().replace(/\s+/g, ' ');
    if (nomeLimpo.length < 2 || nomeLimpo.length > 100) return { erro: 'Informe o nome (de 2 a 100 letras).' };

    const emailLimpo = String(email ?? '').trim().toLowerCase();
    if (emailLimpo.length > 150 || !EMAIL.test(emailLimpo)) return { erro: 'Informe um e-mail válido.' };

    // o bcrypt só lê os primeiros 72 bytes da senha
    if (typeof password !== 'string' || password.length < 8 || Buffer.byteLength(password, 'utf8') > 72) {
        return { erro: 'A senha precisa ter pelo menos 8 caracteres (e no máximo 72 bytes).' };
    }

    const tel = soDigitos(telefone);
    const telefoneValido = tel.length >= 10 && tel.length <= 13;
    if ((telefoneObrigatorio || tel) && !telefoneValido) return { erro: 'Informe um telefone válido, com DDD.' };

    return { nome: nomeLimpo, email: emailLimpo, password, telefone: tel || null };
}

// Há um bloqueio ativo (e não vencido) deste tipo e valor neste restaurante?
export async function bloqueioAtivo(restauranteId, tipo, valor) {
    const { rows } = await pool.query(
        `SELECT 1 FROM public.bloqueios
          WHERE restaurante_id = $1 AND ativo AND tipo = $2 AND valor = $3
            AND (expira_em IS NULL OR expira_em > now())
          LIMIT 1`,
        [restauranteId, tipo, String(valor)]
    );
    return rows.length > 0;
}