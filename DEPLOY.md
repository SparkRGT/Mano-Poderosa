# 🚀 Despliegue en Render - Sistema de Ventas

## Requisitos Previos

1. Cuenta en [Render](https://render.com)
2. Cuenta en [Supabase](https://supabase.com) con la base de datos configurada
3. Repositorio en GitHub/GitLab con el código

---

## 📋 Paso 1: Configurar Supabase

### 1.1 Crear proyecto en Supabase
1. Ve a [Supabase Dashboard](https://app.supabase.com)
2. Crea un nuevo proyecto
3. Guarda la cadena de conexión de PostgreSQL (la usarás como `DATABASE_URL`)

### 1.2 Ejecutar el esquema de base de datos
1. Ve a **SQL Editor** en Supabase
2. Ejecuta primero `backend/database/drop-all.sql` (si existe data previa)
3. Ejecuta `backend/database/schema-simple.sql`

### 1.3 Obtener credenciales
- **DATABASE_URL**: Settings → Database → Connection string (usa la cadena de conexión de PostgreSQL)
- **JWT_SECRET**: genera un secreto aleatorio de al menos 32 caracteres, por ejemplo con `openssl rand -hex 32`

---

## 📋 Paso 2: Preparar el Repositorio

### 2.1 Variables de entorno
Crea un archivo `.env` en la raíz (no subir a Git). Usa `.env.example` como guía y reemplaza los valores de ejemplo:

```env
POSTGRES_DB=mano_poderosa
POSTGRES_USER=mano_poderosa
POSTGRES_PASSWORD=tu-contrasena-larga-y-unica
DATABASE_URL=postgresql://usuario:contrasena@host:5432/mano_poderosa
JWT_SECRET=tu-secreto-aleatorio-de-al-menos-32-caracteres
CORS_ORIGIN=https://tu-app.onrender.com
```

- `DATABASE_URL`: cadena de conexión de PostgreSQL.
- `JWT_SECRET`: obligatorio, mínimo 32 caracteres. El servidor no arranca si falta.
- `CORS_ORIGIN`: origen permitido del frontend (tu dominio de Render).
- `POSTGRES_PASSWORD`: la usa `docker-compose.yml` para el PostgreSQL local.

### 2.2 Asegurar que `.gitignore` incluya:
```
.env
.env.local
node_modules
dist
```

### 2.3 Subir a GitHub
```bash
git add .
git commit -m "Preparar para deploy en Render"
git push origin main
```

---

## 📋 Paso 3: Desplegar en Render

### Opción A: Web Service (Recomendado) 🌟

1. Ve a [Render Dashboard](https://dashboard.render.com)
2. Click en **New +** → **Web Service**
3. Conecta tu repositorio de GitHub
4. Configura:

| Campo | Valor |
|-------|-------|
| **Name** | sistema-ventas |
| **Environment** | Node |
| **Region** | Oregon (US West) o el más cercano |
| **Branch** | main |
| **Build Command** | `npm install && npm run build` |
| **Start Command** | `npm start` |

5. En **Environment Variables**, añade:
   - `DATABASE_URL` = tu cadena de conexión de PostgreSQL
   - `JWT_SECRET` = tu secreto aleatorio (mínimo 32 caracteres)
   - `CORS_ORIGIN` = tu dominio de Render (por ejemplo `https://tu-app.onrender.com`)
   - `NODE_ENV` = production

6. Click en **Create Web Service**

El frontend se sirve desde el mismo Web Service (`backend/server.js` sirve `frontend/dist`), así que no hace falta un Static Site aparte.

---

## 📋 Paso 4: Configurar Health Check (Anti-Sleep)

### En Render:
1. Ve a tu servicio
2. Settings → Health & Alerts
3. Configura:
   - **Health Check Path**: `/health`
   - **Health Check Interval**: 5 minutes

### Usar UptimeRobot (Gratuito):
1. Crea cuenta en [UptimeRobot](https://uptimerobot.com)
2. **Add New Monitor**:
   - Monitor Type: HTTP(s)
   - Friendly Name: Sistema Ventas
   - URL: `https://tu-app.onrender.com/health`
   - Monitoring Interval: 5 minutes

Esto hará ping cada 5 minutos y evitará que el servicio se duerma.

---

## 🔧 Endpoints Disponibles

| Endpoint | Descripción |
|----------|-------------|
| `/` | Aplicación principal |
| `/health` | Health check (para monitoreo) |
| `/api/info` | Información de la API |

---

## 📊 Verificar el Despliegue

### Health Check:
```bash
curl https://tu-app.onrender.com/health
```

Respuesta esperada:
```json
{
  "status": "ok",
  "timestamp": "2026-02-14T12:00:00.000Z",
  "uptime": 3600,
  "environment": "production"
}
```

---

## 🔐 Primer administrador y migración

El esquema no crea usuarios ni contraseñas fijas. Después de desplegar:

Desde tu máquina, en `backend/`, con `npm install` hecho y `DATABASE_URL` apuntando a la base de producción:

1. Si la base ya tenía usuarios con contraseñas en texto plano, haz un respaldo y ejecuta la migración una sola vez:
   ```bash
   npm run migrate:passwords
   ```
2. Crea el primer administrador (pide correo y contraseña por consola y guarda la contraseña con hash bcrypt):
   ```bash
   npm run create-admin
   ```

Los clientes pueden registrarse desde la pantalla de registro de la app.

---

## 🐛 Troubleshooting

### Error: "Cannot find module express"
```bash
cd backend
npm install
```

### Error de CORS
Verifica que `CORS_ORIGIN` tenga tu dominio de Render (por ejemplo `https://tu-app.onrender.com`).

### El servicio se duerme
- Configura UptimeRobot o similar
- Verifica que el health check esté en `/health`
- En plan gratuito de Render, los servicios se duermen después de 15 min de inactividad

### Variables de entorno no funcionan
- Revisa que `DATABASE_URL`, `JWT_SECRET` y `CORS_ORIGIN` estén definidas en el servicio de Render
- Redespliega después de cambiar variables

---

## 📁 Estructura del Proyecto

```
├── frontend/             # Aplicación React/Vite
│   ├── dist/             # Build de producción (generado)
│   └── vite.config.ts    # Configuración de Vite
├── backend/              # API Express
│   ├── auth.js           # Hash de contraseñas y tokens JWT
│   ├── database/         # Esquema y scripts (create-admin, migrate-passwords)
│   └── server.js         # Servidor Express
├── docker-compose.yml    # Servicios locales
└── .env                  # Variables de entorno (no commitear)
```

---

## 🎉 ¡Listo!

Tu aplicación debería estar disponible en:
`https://tu-app.onrender.com`

Para cualquier problema, revisa los logs en el dashboard de Render.
