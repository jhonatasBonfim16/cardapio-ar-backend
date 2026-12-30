import pg from 'pg';
import 'dotenv/config';

const { Pool } = pg;

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  console.error("❌ Erro crítico: A variável DATABASE_URL não pôde ser lida. O arquivo .env está no lugar correto?");
}

const pool = new Pool({
  connectionString: connectionString,
  max: 3, // Limita a 3 conexões simultâneas para economizar RAM no Supabase
  idleTimeoutMillis: 10000, // Fecha conexões inativas após 10 segundos
  connectionTimeoutMillis: 5000, // Evita que requisições fiquem travadas esperando conexão
  ssl: {
    rejectUnauthorized: false // Necessário para conexões externas seguras no Supabase
  }
});

// Evita que o Node.js quebre caso uma conexão ociosa caia no Supabase
pool.on('error', (err) => {
  console.error('⚠️ Erro inesperado em cliente ocioso do PostgreSQL:', err.message);
});

// Teste inicial silencioso para garantir que a conexão com o Postgres está funcionando
pool.query('SELECT NOW()', (err, res) => {
  if (err) {
    console.error('❌ Erro crítico ao conectar no PostgreSQL:', err.message);
  } else {
    console.log('✅ Ponte estável estabelecida com o PostgreSQL!');
  }
});

export default pool;
