import dotenv from 'dotenv';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import pg from 'pg';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import {
  JWT_EXPIRES_IN,
  assertJwtSecret,
  createRequireAuth,
  hashPassword,
  signToken,
  verifyPassword,
} from './auth.js';

const { Pool } = pg;
const rootDir = join(dirname(fileURLToPath(import.meta.url)), '..');

// Carga primero el .env de la raíz del proyecto y luego el de la carpeta actual.
// Las variables ya definidas en el entorno tienen prioridad.
dotenv.config({ path: [join(rootDir, '.env'), join(process.cwd(), '.env')], quiet: true });

// El servidor no arranca sin un secreto JWT válido.
try {
  assertJwtSecret();
} catch (error) {
  console.error('Configuration error:', error.message);
  process.exit(1);
}

const app = express();
const PORT = Number(process.env.PORT || 3000);
const frontendDist = join(dirname(fileURLToPath(import.meta.url)), '..', 'frontend', 'dist');
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

// Express está detrás de un proxy (Azure, Render, Nginx...). Se confía en un
// solo salto para que el rate limit use la IP real del cliente.
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(helmet());

// CORS solo para los orígenes del frontend indicados en CORS_ORIGIN.
// Si la variable no existe, no se habilita CORS entre orígenes distintos.
const allowedOrigins = (process.env.CORS_ORIGIN || '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);
app.use(cors({ origin: allowedOrigins.length ? allowedOrigins : false }));
app.use(express.json({ limit: '1mb' }));

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const IDENT = /^[a-z_][a-z0-9_]*$/i;
function ident(value) {
  if (typeof value !== 'string' || !IDENT.test(value)) throw new HttpError(400, 'Consulta inválida');
  return `"${value}"`;
}

// Columnas legibles por tabla. "users" nunca incluye la contraseña ni su hash.
const USER_PUBLIC_COLUMNS = ['id', 'email', 'name', 'phone', 'role', 'created_at', 'updated_at'];
const PRODUCT_COLUMNS = ['id', 'product_code', 'name', 'price', 'stock', 'category_id', 'is_active', 'created_at', 'updated_at'];
const COLUMNS = {
  categories: ['id', 'name', 'created_at', 'updated_at'],
  products: PRODUCT_COLUMNS,
  sales: ['id', 'customer_id', 'total', 'status', 'notes', 'created_at', 'created_by'],
  sale_items: ['id', 'sale_id', 'product_id', 'product_name', 'product_code', 'quantity', 'unit_price', 'subtotal'],
  invoices: ['id', 'invoice_number', 'sale_id', 'customer_id', 'customer_email', 'customer_name', 'total', 'created_at'],
  debts: ['id', 'customer_id', 'concept', 'amount', 'remaining', 'sale_id', 'type', 'created_at', 'created_by'],
  payment_requests: ['id', 'customer_id', 'amount', 'status', 'notes', 'admin_notes', 'resolved_by', 'created_at', 'resolved_at'],
  settings: ['id', 'key', 'value', 'description', 'updated_at'],
  customer_debt_summary: ['customer_id', 'total_debt', 'debt_count'],
  low_stock_products: [...PRODUCT_COLUMNS, 'category_name', 'min_stock'],
  sales_with_customer: [
    'id', 'customer_id', 'total', 'status', 'notes', 'created_at', 'created_by',
    'customer_name', 'customer_email', 'customer_phone', 'invoice_number',
  ],
};
const READ_COLUMNS = { ...COLUMNS, users: USER_PUBLIC_COLUMNS };

// Columnas que se pueden escribir desde el API. Nunca se puede escribir "id",
// "created_at" ni "updated_at". La contraseña solo se acepta en users y se hashea.
const WRITABLE_COLUMNS = {
  users: ['email', 'password', 'name', 'phone', 'role'],
  categories: ['name'],
  products: ['product_code', 'name', 'price', 'stock', 'category_id', 'is_active'],
  sales: ['customer_id', 'total', 'status', 'notes', 'created_by'],
  sale_items: ['sale_id', 'product_id', 'product_name', 'product_code', 'quantity', 'unit_price', 'subtotal'],
  invoices: ['invoice_number', 'sale_id', 'customer_id', 'customer_email', 'customer_name', 'total'],
  debts: ['customer_id', 'concept', 'amount', 'remaining', 'sale_id', 'type', 'created_by'],
  payment_requests: ['customer_id', 'amount', 'status', 'notes', 'admin_notes', 'resolved_by', 'resolved_at'],
  settings: ['key', 'value', 'description'],
};

// Lista explícita de tablas y acciones permitidas para cada rol.
const PERMISSIONS = {
  admin: {
    users: ['select', 'insert', 'update', 'delete'],
    categories: ['select', 'insert', 'update', 'delete', 'upsert'],
    products: ['select', 'insert', 'update', 'delete', 'upsert'],
    sales: ['select', 'insert', 'update', 'delete', 'upsert'],
    sale_items: ['select', 'insert', 'update', 'delete', 'upsert'],
    invoices: ['select', 'insert', 'update', 'delete', 'upsert'],
    debts: ['select', 'insert', 'update', 'delete', 'upsert'],
    payment_requests: ['select', 'insert', 'update', 'delete', 'upsert'],
    settings: ['select', 'insert', 'update', 'delete', 'upsert'],
    customer_debt_summary: ['select'],
    low_stock_products: ['select'],
    sales_with_customer: ['select'],
  },
  customer: {
    users: ['select'],
    categories: ['select'],
    products: ['select'],
    sales: ['select'],
    sale_items: ['select'],
    invoices: ['select'],
    debts: ['select'],
    payment_requests: ['select', 'insert'],
    customer_debt_summary: ['select'],
  },
};

// Restricciones de filas que el servidor agrega siempre para un cliente.
// El cliente no puede quitar estas condiciones con sus propios filtros.
function scopesFor(table, user) {
  if (user.role === 'admin') return [];
  const own = (column) => ({ sql: (index) => `${ident(column)} = $${index}`, values: [user.id] });
  switch (table) {
    case 'users':
      return [own('id')];
    case 'products':
      return [{ sql: () => '"is_active" = TRUE', values: [] }];
    case 'sales':
    case 'invoices':
    case 'debts':
    case 'payment_requests':
    case 'customer_debt_summary':
      return [own('customer_id')];
    case 'sale_items':
      return [{
        sql: (index) => `"sale_id" IN (SELECT "id" FROM "sales" WHERE "customer_id" = $${index})`,
        values: [user.id],
      }];
    default:
      return [];
  }
}

function buildWhere(table, filters, orFilters, scope, offset = 0) {
  const allowed = new Set(READ_COLUMNS[table] || []);
  const values = [];
  const operators = { eq: '=', gt: '>', gte: '>=', lt: '<', lte: '<=', ilike: 'ILIKE', in: '= ANY' };

  const pushValue = (value) => {
    values.push(value);
    return `$${offset + values.length}`;
  };

  const build = (filter) => {
    if (!filter || typeof filter !== 'object') throw new HttpError(400, 'Consulta inválida');
    const operator = operators[filter.op];
    if (!operator) throw new HttpError(400, 'Consulta inválida');
    if (!allowed.has(filter.column)) throw new HttpError(400, 'Consulta inválida');
    return `${ident(filter.column)} ${operator} ${pushValue(filter.value)}`;
  };

  const clauses = [];
  if (Array.isArray(filters)) clauses.push(...filters.map(build));
  if (Array.isArray(orFilters) && orFilters.length) {
    clauses.push(`(${orFilters.map(build).join(' OR ')})`);
  }
  for (const item of scope) {
    const firstIndex = offset + values.length + 1;
    values.push(...item.values);
    clauses.push(item.sql(firstIndex));
  }
  return { sql: clauses.length ? ` WHERE ${clauses.join(' AND ')}` : '', values };
}

const selectList = (table) => READ_COLUMNS[table].map(ident).join(', ');

async function attachRelations(table, rows, select) {
  if (!rows.length || !select || select === '*') return rows;
  const add = async (key, foreignTable, foreignColumn, localColumn, many = false, fields = READ_COLUMNS[foreignTable]) => {
    if (!select.includes(`${key}:`) && !select.includes(`${key}(`)) return;
    const ids = [...new Set(rows.map((row) => row[localColumn]).filter(Boolean))];
    if (!ids.length) return;
    const { rows: related } = await pool.query(
      `SELECT ${fields.map(ident).join(', ')} FROM ${ident(foreignTable)} WHERE ${ident(foreignColumn)} = ANY($1)`,
      [ids],
    );
    for (const row of rows) {
      const matches = related.filter((item) => item[foreignColumn] === row[localColumn]);
      row[key] = many ? matches : (matches[0] || null);
    }
  };
  if (table === 'products') await add('category', 'categories', 'id', 'category_id');
  if (table === 'sales') {
    await add('customer', 'users', 'id', 'customer_id');
    await add('items', 'sale_items', 'sale_id', 'id', true);
    await add('invoice', 'invoices', 'sale_id', 'id', true, ['invoice_number', 'sale_id']);
  }
  if (['debts', 'payment_requests', 'customer_debt_summary'].includes(table)) {
    await add('customer', 'users', 'id', 'customer_id');
  }
  return rows;
}

async function prepareRecord(table, input, user, mode) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new HttpError(400, 'Datos inválidos');
  }
  const writable = new Set(WRITABLE_COLUMNS[table] || []);
  const record = {};
  for (const [column, value] of Object.entries(input)) {
    if (!writable.has(column)) throw new HttpError(400, 'Datos inválidos');
    record[column] = value;
  }
  if (!Object.keys(record).length) throw new HttpError(400, 'Datos inválidos');

  if (table === 'users') {
    if (record.role !== undefined && !['admin', 'customer'].includes(record.role)) {
      throw new HttpError(400, 'Datos inválidos');
    }
    if (record.password !== undefined) {
      if (typeof record.password !== 'string' || record.password.length < 6 || record.password.length > 72) {
        throw new HttpError(400, 'Datos inválidos');
      }
      record.password = await hashPassword(record.password);
    }
    if (mode === 'insert' && !record.password) {
      throw new HttpError(400, 'Datos inválidos');
    }
  }

  if (table === 'payment_requests' && user.role === 'customer') {
    // Un cliente solo puede crear solicitudes propias y en estado pendiente.
    record.customer_id = user.id;
    record.status = 'pending';
    delete record.admin_notes;
    delete record.resolved_by;
    delete record.resolved_at;
  }

  return record;
}

// Crea un hash falso para que el login tarde lo mismo con un correo inexistente.
const dummyHash = await hashPassword('dummy-password-for-timing');

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  handler: (_req, res) => res.status(429).json({
    error: 'Demasiados intentos de inicio de sesión. Intenta de nuevo más tarde.',
  }),
});

const normalizeEmail = (value) => (typeof value === 'string' ? value.trim().toLowerCase() : '');
const publicUser = (user) => ({
  id: user.id,
  email: user.email,
  name: user.name,
  phone: user.phone,
  role: user.role,
});

app.post('/api/auth/login', loginLimiter, async (req, res) => {
  try {
    const email = normalizeEmail(req.body?.email);
    const password = req.body?.password;
    if (!email || typeof password !== 'string' || !password) {
      return res.status(400).json({ error: 'Correo y contraseña son requeridos' });
    }

    const { rows } = await pool.query(
      'SELECT "id", "email", "name", "phone", "role", "password" FROM "users" WHERE LOWER("email") = $1 LIMIT 1',
      [email],
    );
    const user = rows[0];
    const valid = await verifyPassword(password, user ? user.password : dummyHash);
    if (!user || !valid) {
      return res.status(401).json({ error: 'Correo o contraseña incorrectos' });
    }

    return res.json({
      token: signToken(user),
      expires_in: JWT_EXPIRES_IN,
      user: publicUser(user),
    });
  } catch (error) {
    console.error('Login failed:', error);
    return res.status(500).json({ error: 'Error interno del servidor' });
  }
});

app.post('/api/auth/register', async (req, res) => {
  try {
    const email = normalizeEmail(req.body?.email);
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';
    const password = req.body?.password;

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !name) {
      return res.status(400).json({ error: 'Datos inválidos' });
    }
    if (typeof password !== 'string' || password.length < 6 || password.length > 72) {
      return res.status(400).json({ error: 'La contraseña debe tener entre 6 y 72 caracteres' });
    }

    const { rows: existing } = await pool.query(
      'SELECT 1 FROM "users" WHERE LOWER("email") = $1 LIMIT 1',
      [email],
    );
    if (existing.length) return res.status(409).json({ error: 'El correo ya está registrado' });

    // El registro público siempre crea un cliente. Nunca acepta el rol desde el cliente.
    const passwordHash = await hashPassword(password);
    const { rows } = await pool.query(
      `INSERT INTO "users" ("email", "password", "name", "phone", "role")
       VALUES ($1, $2, $3, $4, 'customer')
       RETURNING ${selectList('users')}`,
      [email, passwordHash, name, phone],
    );
    const user = rows[0];
    return res.status(201).json({
      token: signToken(user),
      expires_in: JWT_EXPIRES_IN,
      user,
    });
  } catch (error) {
    if (error?.code === '23505') return res.status(409).json({ error: 'El correo ya está registrado' });
    console.error('Register failed:', error);
    return res.status(500).json({ error: 'Error interno del servidor' });
  }
});

const requireAuth = createRequireAuth(pool);

app.get('/api/auth/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

app.post('/api/data/:table', requireAuth, async (req, res) => {
  try {
    const { table } = req.params;
    if (!Object.prototype.hasOwnProperty.call(READ_COLUMNS, table)) {
      throw new HttpError(404, 'Recurso no permitido');
    }

    const body = req.body || {};
    const { action = 'select', filters = [], orFilters = [], order, limit, data, select = '*', countOnly = false } = body;

    const allowedActions = PERMISSIONS[req.user.role]?.[table] || [];
    if (!allowedActions.includes(action)) {
      throw new HttpError(403, 'No tienes permiso para esta acción');
    }

    const scope = scopesFor(table, req.user);
    let result;

    if (action === 'select') {
      const where = buildWhere(table, filters, orFilters, scope);

      if (countOnly) {
        const countResult = await pool.query(
          `SELECT COUNT(*)::int AS count FROM ${ident(table)}${where.sql}`,
          where.values,
        );
        return res.json({ data: null, count: countResult.rows[0].count });
      }

      let orderSql = '';
      if (order) {
        if (!READ_COLUMNS[table].includes(order.column)) throw new HttpError(400, 'Consulta inválida');
        orderSql = ` ORDER BY ${ident(order.column)} ${order.ascending === false ? 'DESC' : 'ASC'}`;
      }
      const limitSql = Number.isInteger(limit) ? ` LIMIT ${Math.max(0, limit)}` : '';

      result = await pool.query(
        `SELECT ${selectList(table)} FROM ${ident(table)}${where.sql}${orderSql}${limitSql}`,
        where.values,
      );
      result.rows = await attachRelations(table, result.rows, select);
      return res.json({ data: result.rows, count: null });
    }

    if (action === 'insert') {
      const records = Array.isArray(data) ? data : [data];
      if (!records.length) return res.json({ data: [] });
      const prepared = [];
      for (const record of records) {
        prepared.push(await prepareRecord(table, record, req.user, 'insert'));
      }
      const columns = Object.keys(prepared[0]);
      for (const record of prepared) {
        if (Object.keys(record).length !== columns.length || !columns.every((column) => column in record)) {
          throw new HttpError(400, 'Datos inválidos');
        }
      }
      const params = [];
      const tuples = prepared.map((record) => `(${columns.map((column) => {
        params.push(record[column]);
        return `$${params.length}`;
      }).join(', ')})`);
      result = await pool.query(
        `INSERT INTO ${ident(table)} (${columns.map(ident).join(', ')}) VALUES ${tuples.join(', ')} RETURNING ${selectList(table)}`,
        params,
      );
      return res.json({ data: result.rows, count: null });
    }

    if (action === 'update') {
      const record = await prepareRecord(table, data, req.user, 'update');
      const columns = Object.keys(record);
      const params = columns.map((column) => record[column]);
      const where = buildWhere(table, filters, orFilters, scope, params.length);

      if (table === 'users' && record.role !== undefined) {
        // Consulta aparte para revisar a quién apunta el UPDATE antes de ejecutarlo.
        const targetWhere = buildWhere(table, filters, orFilters, scope);
        const { rows: targets } = await pool.query(
          `SELECT "id" FROM ${ident(table)}${targetWhere.sql}`,
          targetWhere.values,
        );
        if (targets.some((target) => target.id === req.user.id)) {
          throw new HttpError(403, 'No puedes cambiar tu propio rol');
        }
      }

      result = await pool.query(
        `UPDATE ${ident(table)} SET ${columns.map((column, i) => `${ident(column)} = $${i + 1}`).join(', ')}${where.sql} RETURNING ${selectList(table)}`,
        [...params, ...where.values],
      );
      return res.json({ data: result.rows, count: null });
    }

    if (action === 'upsert') {
      const conflict = data?.onConflict;
      if (typeof conflict !== 'string' || !(WRITABLE_COLUMNS[table] || []).includes(conflict)) {
        throw new HttpError(400, 'Datos inválidos');
      }
      const record = await prepareRecord(table, data?.data, req.user, 'upsert');
      const columns = Object.keys(record);
      if (!columns.includes(conflict)) throw new HttpError(400, 'Datos inválidos');
      const updates = columns.filter((column) => column !== conflict);
      if (!updates.length) throw new HttpError(400, 'Datos inválidos');
      result = await pool.query(
        `INSERT INTO ${ident(table)} (${columns.map(ident).join(', ')}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})
         ON CONFLICT (${ident(conflict)}) DO UPDATE SET ${updates.map((column) => `${ident(column)} = EXCLUDED.${ident(column)}`).join(', ')}
         RETURNING ${selectList(table)}`,
        columns.map((column) => record[column]),
      );
      return res.json({ data: result.rows, count: null });
    }

    if (action === 'delete') {
      const where = buildWhere(table, filters, orFilters, scope);
      if (table === 'users') {
        const { rows: targets } = await pool.query(
          `SELECT "id" FROM ${ident(table)}${where.sql}`,
          where.values,
        );
        if (targets.some((target) => target.id === req.user.id)) {
          throw new HttpError(403, 'No puedes eliminar tu propia cuenta');
        }
      }
      result = await pool.query(
        `DELETE FROM ${ident(table)}${where.sql} RETURNING ${selectList(table)}`,
        where.values,
      );
      return res.json({ data: result.rows, count: null });
    }

    throw new HttpError(400, 'Acción no permitida');
  } catch (error) {
    if (error instanceof HttpError) {
      return res.status(error.status).json({ error: error.message });
    }
    // El detalle de PostgreSQL solo va al log. El cliente recibe un mensaje genérico.
    console.error('Database request failed:', error);
    const code = typeof error?.code === 'string' ? error.code : '';
    if (code === '23505') return res.status(409).json({ error: 'El registro ya existe' });
    if (code === '23503') return res.status(409).json({ error: 'La operación entra en conflicto con datos relacionados' });
    if (code.startsWith('22') || code.startsWith('23')) {
      return res.status(400).json({ error: 'Datos inválidos' });
    }
    return res.status(500).json({ error: 'Error interno del servidor' });
  }
});

app.get('/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok' });
  } catch (error) {
    console.error('Health check failed:', error);
    res.status(503).json({ status: 'database_unavailable' });
  }
});

app.use('/api', (_req, res) => res.status(404).json({ error: 'Recurso no encontrado' }));

app.use(express.static(frontendDist));
app.get('*', (_req, res) => {
  res.sendFile(join(frontendDist, 'index.html'));
});

// Errores no controlados: el detalle va al log y el cliente recibe un mensaje genérico.
app.use((error, _req, res, next) => {
  if (error?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'JSON inválido' });
  }
  console.error('Unhandled request error:', error);
  if (res.headersSent) return next(error);
  return res.status(500).json({ error: 'Error interno del servidor' });
});

app.listen(PORT, () => console.log(`API running on port ${PORT}`));
