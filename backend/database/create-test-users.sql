-- =============================================
-- CONVERTIR UN USUARIO EXISTENTE EN ADMIN
-- =============================================
-- Este archivo no crea usuarios ni contraseñas fijas.
-- Para crear el primer administrador usa: npm run create-admin (carpeta backend).
--
-- Si ya registraste una cuenta en la app y quieres darle rol de admin:
--   1. Reemplaza 'correo@ejemplo.com' por el correo real de esa cuenta.
--   2. Ejecuta este UPDATE en tu base de datos.

UPDATE public.users
SET role = 'admin'
WHERE email = 'correo@ejemplo.com';

-- Verificar el resultado
SELECT id, email, name, role FROM public.users;
