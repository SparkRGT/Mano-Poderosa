// Convierte las contraseñas en texto plano de public.users a hash bcrypt.
// Uso: node database/migrate-passwords.js  (desde la carpeta backend, con DATABASE_URL definida)
// Se puede ejecutar varias veces: los hashes bcrypt existentes se omiten.
import dotenv from 'dotenv';
import pg from 'pg';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { hashPassword, isBcryptHash } from '../auth.js';

const { Pool } = pg;
const rootDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

// Carga primero el .env de la raíz del proyecto y luego el de la carpeta actual.
dotenv.config({ path: [join(rootDir, '.env'), join(process.cwd(), '.env')], quiet: true });

if (!process.env.DATABASE_URL) {
  console.error('Falta DATABASE_URL. Define la variable de entorno antes de ejecutar la migración.');
  process.exit(1);
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

try {
  const { rows } = await pool.query('SELECT "id", "password" FROM public.users ORDER BY "created_at" ASC');
  let migrated = 0;
  let skipped = 0;
  let empty = 0;

  for (const row of rows) {
    if (isBcryptHash(row.password)) {
      skipped += 1;
      continue;
    }
    if (typeof row.password !== 'string' || row.password.length === 0) {
      empty += 1;
      console.warn(`Usuario ${row.id} sin contraseña legible. No se modificó.`);
      continue;
    }
    const hash = await hashPassword(row.password);
    await pool.query('UPDATE public.users SET "password" = $1 WHERE "id" = $2', [hash, row.id]);
    migrated += 1;
  }

  console.log(`Contraseñas migradas: ${migrated}`);
  console.log(`Ya estaban con hash: ${skipped}`);
  if (empty) console.log(`Sin contraseña: ${empty}`);
  if (migrated === 0 && skipped === 0 && empty === 0) {
    console.log('No hay usuarios en public.users.');
  }
} catch (error) {
  console.error('La migración falló:', error.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
