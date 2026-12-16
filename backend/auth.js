import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

const BCRYPT_ROUNDS = 12;

// Duración del token. Se configura con la variable de entorno JWT_EXPIRES_IN
// (por ejemplo "8h", "30m", "7d"). Si no existe, se usan 8 horas.
export const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '8h';

export function assertJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (typeof secret !== 'string' || secret.length < 32) {
    throw new Error('JWT_SECRET is missing or shorter than 32 characters');
  }
  return secret;
}

export function isBcryptHash(value) {
  return typeof value === 'string' && /^\$2[aby]\$\d{2}\$/.test(value);
}

export function hashPassword(plain) {
  return bcrypt.hash(plain, BCRYPT_ROUNDS);
}

export function verifyPassword(plain, stored) {
  if (typeof plain !== 'string' || !isBcryptHash(stored)) return Promise.resolve(false);
  return bcrypt.compare(plain, stored);
}

export function signToken(user) {
  return jwt.sign({ sub: user.id }, assertJwtSecret(), { expiresIn: JWT_EXPIRES_IN });
}

// Exige un JWT válido y carga el usuario actual desde la base de datos.
// El rol se lee de la tabla users en cada petición, no se confía en datos del cliente.
export function createRequireAuth(pool) {
  return async function requireAuth(req, res, next) {
    const header = req.headers.authorization || '';
    const [scheme, token] = header.split(' ');
    if (scheme !== 'Bearer' || !token) {
      return res.status(401).json({ error: 'Autenticación requerida' });
    }

    let payload;
    try {
      payload = jwt.verify(token, assertJwtSecret());
    } catch {
      return res.status(401).json({ error: 'Sesión inválida o expirada' });
    }

    try {
      const { rows } = await pool.query(
        'SELECT "id", "email", "name", "phone", "role" FROM "users" WHERE "id" = $1 LIMIT 1',
        [payload.sub],
      );
      if (!rows[0]) {
        return res.status(401).json({ error: 'Sesión inválida o expirada' });
      }
      req.user = rows[0];
      return next();
    } catch (error) {
      console.error('Auth user lookup failed:', error);
      return res.status(500).json({ error: 'Error interno del servidor' });
    }
  };
}
