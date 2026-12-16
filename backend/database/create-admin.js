// Crea el primer usuario administrador con la contraseña hasheada (bcrypt).
// Uso: npm run create-admin  (desde la carpeta backend, con DATABASE_URL definida)
import dotenv from 'dotenv';
import pg from 'pg';
import readline from 'node:readline';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashPassword } from '../auth.js';

const { Pool } = pg;
const rootDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

// Carga primero el .env de la raíz del proyecto y luego el de la carpeta actual.
dotenv.config({ path: [join(rootDir, '.env'), join(process.cwd(), '.env')], quiet: true });

if (!process.env.DATABASE_URL) {
  console.error('Falta DATABASE_URL. Define la variable de entorno antes de crear el administrador.');
  process.exit(1);
}

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const originalWrite = rl._writeToOutput.bind(rl);
let muted = false;
rl._writeToOutput = (text) => {
  if (!muted) originalWrite(text);
  else if (/[\r\n]/.test(text)) originalWrite('\n');
  else process.stdout.write('*');
};

// Cola de líneas: permite pegar o canalizar las respuestas sin perder ninguna.
const lines = [];
const waiters = [];
rl.on('line', (line) => (waiters.length ? waiters.shift()(line) : lines.push(line)));

async function ask(question, hidden = false) {
  process.stdout.write(question);
  muted = hidden;
  const answer = lines.length ? lines.shift() : await new Promise((resolve) => waiters.push(resolve));
  muted = false;
  return answer;
}

const email = (await ask('Correo del administrador: ')).trim().toLowerCase();
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error('Correo inválido. No se creó ningún usuario.');
  rl.close();
  process.exit(1);
}

const password = await ask('Contraseña (no se muestra): ', true);
if (password.length < 8 || password.length > 72) {
  console.error('La contraseña debe tener entre 8 y 72 caracteres. No se creó ningún usuario.');
  rl.close();
  process.exit(1);
}

const confirm = await ask('Repite la contraseña: ', true);
rl.close();
if (confirm !== password) {
  console.error('Las contraseñas no coinciden. No se creó ningún usuario.');
  process.exit(1);
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

try {
  const existing = await pool.query('SELECT "id" FROM public.users WHERE LOWER("email") = $1 LIMIT 1', [email]);
  if (existing.rows[0]) {
    console.error('Ya existe un usuario con ese correo. No se modificó nada.');
    process.exitCode = 1;
  } else {
    const passwordHash = await hashPassword(password);
    await pool.query(
      `INSERT INTO public.users ("email", "password", "name", "phone", "role")
       VALUES ($1, $2, $3, $4, 'admin')`,
      [email, passwordHash, 'Administrador', ''],
    );
    console.log(`Administrador creado: ${email}`);
  }
} catch (error) {
  console.error('No se pudo crear el administrador:', error.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
