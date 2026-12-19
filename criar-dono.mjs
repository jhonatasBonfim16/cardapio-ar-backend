// criar-dono.mjs — cria a conta do DONO de um restaurante (rode no seu computador, uma vez).
//
// PowerShell, na pasta do back:
//   $env:DATABASE_URL = "cole_a_url_do_banco"
//   $env:DONO_SENHA   = "uma_senha_forte_com_8_ou_mais_caracteres"
//   node criar-dono.mjs meu-restaurante "Seu Nome" seu@email.com
//
// Nada fica salvo em arquivo: URL e senha só existem naquela janela do PowerShell.
import 'dotenv/config';
import pg from 'pg';
import bcrypt from 'bcrypt';

const [slug, nome, email] = process.argv.slice(2);
const senha = process.env.DONO_SENHA;

if (!slug || !nome || !email || !senha || !process.env.DATABASE_URL) {
    console.error('Uso: defina DATABASE_URL e DONO_SENHA e rode: node criar-dono.mjs <slug> "<nome>" <email>');
    process.exit(1);
}
if (senha.length < 8 || Buffer.byteLength(senha, 'utf8') > 72) {
    console.error('A senha precisa ter pelo menos 8 caracteres e no máximo 72 bytes.');
    process.exit(1);
}

const cliente = new pg.Client({ connectionString: process.env.DATABASE_URL });
try {
    await cliente.connect();

    const restaurante = await cliente.query('SELECT id, nome FROM public.restaurantes WHERE slug = $1', [slug.toLowerCase()]);
    if (restaurante.rows.length === 0) {
        console.error(`Restaurante "${slug}" não encontrado. Confira o slug na tabela restaurantes.`);
        process.exit(1);
    }

    const hash = await bcrypt.hash(senha, 10);
    const { rows } = await cliente.query(
        `INSERT INTO public.clientes (restaurante_id, nome, email, senha, papel)
         VALUES ($1, $2, $3, $4, 'dono') RETURNING id, email`,
        [restaurante.rows[0].id, nome.trim(), email.trim().toLowerCase(), hash]
    );
    console.log(`Dono criado (id ${rows[0].id}, ${rows[0].email}) em "${restaurante.rows[0].nome}".`);
} catch (erro) {
    if (erro.code === '23505') {
        console.error('Já existe uma conta com esse e-mail neste restaurante. Para promovê-la a dono, rode no DBeaver:\n' +
            `UPDATE public.clientes SET papel = 'dono' WHERE restaurante_id = (SELECT id FROM public.restaurantes WHERE slug = '${slug}') AND lower(email) = lower('${email}');`);
    } else {
        console.error('Erro:', erro.message);
    }
    process.exit(1);
} finally {
    await cliente.end();
}