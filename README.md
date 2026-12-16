# Mano Poderosa

Aplicación de ventas organizada como monorepo, sin dependencia de Supabase.

```text
mano-poderosa/
├── frontend/             # React + Vite
├── backend/              # API Express + PostgreSQL
│   └── database/         # Esquema y scripts SQL
├── docker-compose.yml    # Frontend, API y PostgreSQL
└── .env.example          # Configuración local de la base de datos
```

## Inicio rápido

1. Copia `.env.example` a `.env` y define `POSTGRES_PASSWORD` y `JWT_SECRET` (mínimo 32 caracteres).
2. Ejecuta `docker compose up --build`.
3. Abre `http://localhost:5173`.
4. Crea el primer administrador con `npm run create-admin` (ver abajo).

Servicios locales:

- Frontend: `http://localhost:5173`
- Backend: `http://localhost:3000` (`/health` comprueba la API y PostgreSQL)
- PostgreSQL: accesible solamente dentro de Docker como `db:5432`

Los datos se guardan en el volumen `postgres_data`. Para reinicializar la base de desarrollo, ejecuta `docker compose down -v` antes de levantarla otra vez.

## Crear el primer administrador

El esquema no incluye usuarios ni contraseñas fijas. Para crear el primer administrador:

```bash
cd backend
npm install
npm run create-admin
```

El script pide correo y contraseña por consola (la contraseña no se muestra), guarda la contraseña con hash bcrypt y crea el usuario con rol `admin`. Usa la `DATABASE_URL` del entorno o del archivo `.env` de la raíz o de `backend/`. Si el correo ya existe, no modifica nada.

Si ya tienes usuarios con contraseñas en texto plano, ejecuta primero la migración: `npm run migrate:passwords`.

## Desarrollo sin Docker

En dos terminales distintas:

```bash
cd backend
npm install
npm run dev
```

```bash
cd frontend
npm install
npm run dev
```

El frontend redirige automáticamente las solicitudes `/api` al backend local.
