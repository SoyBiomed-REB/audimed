-- ============================================================================
-- AUDIMED · Configuración de la tabla "sesiones" en Supabase
-- ----------------------------------------------------------------------------
-- Este script habilita el control de sesiones y dispositivos desde la app.
-- No contiene contraseñas ni claves: solo permisos sobre la tabla.
--
-- Cómo ejecutarlo:
--   1. Abra el proyecto en https://supabase.com
--   2. Vaya a "SQL Editor" -> "New query".
--   3. Pegue todo este archivo y pulse "Run".
--
-- Si su proyecto usa RLS en otras tablas, este script no las modifica.
-- ============================================================================

-- 1. Estructura de la tabla (se crea solo si no existe).
create table if not exists public.sesiones (
  id text primary key,
  datos jsonb not null default '{}'::jsonb,
  actualizado timestamptz not null default now()
);

-- 2. Permisos para la clave pública (rol anon) usada por AUDIMED.
grant select, insert, update, delete on table public.sesiones to anon;
grant select, insert, update, delete on table public.sesiones to authenticated;

-- 3. RLS deshabilitado, igual que el resto de tablas de AUDIMED.
alter table public.sesiones disable row level security;

-- 4. Publicación Realtime para que los cambios lleguen sin recargar.
do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'sesiones'
  ) then
    alter publication supabase_realtime add table public.sesiones;
  end if;
end $$;

-- 5. Verificación rápida (debe devolver una fila con permisos).
select grantee, privilege_type
from information_schema.table_privileges
where table_schema = 'public'
  and table_name = 'sesiones'
  and grantee in ('anon', 'authenticated')
order by grantee, privilege_type;
