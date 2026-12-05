-- Prueba con IA: borradores (muebles que propone la IA) y sugerencias (datos para fichas incompletas).
-- Nada de esto cuenta en el inventario hasta que una persona lo aprueba.
create table public.borradores (
  id uuid primary key default gen_random_uuid(),
  caja text not null references public.cajas (codigo) on update cascade,
  foto text not null,
  mini text,
  parecido text not null default '',
  lote text not null default '',
  estado text not null default 'analizando' check (estado in ('analizando', 'pendiente', 'error')),
  propuesta jsonb not null default '{}'::jsonb,
  error text not null default '',
  codigo_error text not null default '',
  creado timestamptz not null default now(),
  creado_por text not null default '',
  correo text not null default ''
);
create table public.sugerencias (
  id bigserial primary key,
  codigo text not null references public.muebles (codigo) on update cascade on delete cascade,
  campos jsonb not null default '{}'::jsonb,
  dudas jsonb not null default '[]'::jsonb,
  nota text not null default '',
  estado text not null default 'pendiente' check (estado in ('pendiente', 'aplicada', 'descartada', 'sin_cambios')),
  creado timestamptz not null default now(),
  revisado_por text not null default '',
  revisado timestamptz
);
create unique index sugerencias_una_pendiente on public.sugerencias (codigo) where estado = 'pendiente';
alter table public.borradores enable row level security;
alter table public.sugerencias enable row level security;
revoke all on public.borradores, public.sugerencias from anon, authenticated;

-- Caja nueva (la crea una persona desde la app): código CJ-XXXX siguiente.
create or replace function public.acv_caja_crear(p jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare v_cod text; v_nom text := btrim(p ->> 'nombre'); v_lug text;
begin
  perform pg_advisory_xact_lock(4243);
  if exists (select 1 from public.cajas where lower(nombre) = lower(v_nom)) then
    raise exception 'Ya hay una caja llamada «%». Elige otro nombre o agrega las fotos a esa caja.', v_nom;
  end if;
  select 'CJ-' || lpad((coalesce(max((substring(codigo from '^CJ-(\d+)$'))::int), 0) + 1)::text, 4, '0') into v_cod
    from public.cajas where codigo ~* '^CJ-\d+$';
  insert into public.cajas (codigo, nombre, almacen, deposito, qr)
  values (v_cod, v_nom, p ->> 'almacen', coalesce(p ->> 'deposito', ''),
          case when coalesce(p ->> 'qrBase', '') <> '' then (p ->> 'qrBase') || '?caja=' || v_cod else '' end);
  v_lug := (p ->> 'almacen') || case when coalesce(p ->> 'deposito', '') <> '' then ' · ' || (p ->> 'deposito') else '' end;
  perform public.acv_hist(p, '', 'Caja ' || v_cod || ' (' || v_nom || ')', 'Caja creada', '', '', v_lug);
  return jsonb_build_object('codigo', v_cod, 'nombre', v_nom, 'almacen', p ->> 'almacen', 'deposito', coalesce(p ->> 'deposito', ''));
end $$;

-- Aprobar un borrador: entra al inventario como un mueble normal (mismas reglas que Agregar) y el borrador desaparece.
create or replace function public.acv_aprobar_borrador(p jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare v_id uuid := (p ->> 'id')::uuid; r jsonb;
begin
  perform 1 from public.borradores where id = v_id for update;
  if not found then raise exception 'Ese borrador ya no está (quizá otra persona lo revisó).'; end if;
  r := public.acv_agregar(p);
  update public.historial set detalle = detalle || ' · propuesto por IA, revisado por ' || coalesce(p ->> 'usuario', '')
   where id = (select max(id) from public.historial where codigo = r ->> 'codigo' and accion = 'Agregado');
  delete from public.borradores where id = v_id;
  return r;
end $$;

-- Aplicar una sugerencia: solo los datos que la persona dejó marcados.
create or replace function public.acv_completar(p jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare s record; m record; c jsonb := p -> 'campos'; v_nom text; v_det text;
begin
  select * into s from public.sugerencias where id = (p ->> 'id')::bigint and estado = 'pendiente' for update;
  if not found then raise exception 'Esa sugerencia ya fue revisada.'; end if;
  select * into m from public.muebles where codigo = s.codigo for update;
  if not found then raise exception 'Ese mueble ya no está en el inventario.'; end if;
  v_nom := nullif(btrim(coalesce(c ->> 'nombre', '')), '');
  if v_nom is not null and exists (select 1 from public.muebles where lower(nombre) = lower(v_nom) and codigo <> m.codigo) then
    raise exception 'Ya existe otro mueble llamado «%». Cambia el nombre antes de aplicar.', v_nom;
  end if;
  update public.muebles set
    nombre = coalesce(v_nom, nombre),
    tipo = coalesce(nullif(btrim(coalesce(c ->> 'tipo', '')), ''), tipo),
    categoria = coalesce(nullif(btrim(coalesce(c ->> 'categoria', '')), ''), categoria),
    material = coalesce(nullif(btrim(coalesce(c ->> 'material', '')), ''), material),
    medidas = coalesce(nullif(btrim(coalesce(c ->> 'medidas', '')), ''), medidas),
    color = coalesce(nullif(btrim(coalesce(c ->> 'color', '')), ''), color),
    descripcion = coalesce(nullif(btrim(coalesce(c ->> 'descripcion', '')), ''), descripcion)
  where codigo = m.codigo;
  select string_agg(k || ': ' || (c ->> k), ' · ' order by k) into v_det from jsonb_object_keys(c) as k where coalesce(c ->> k, '') <> '';
  perform public.acv_hist(p, m.codigo, coalesce(v_nom, m.nombre), 'Datos completados', '', '',
    'Propuesto por IA, revisado por ' || coalesce(p ->> 'usuario', '') || ' · ' || coalesce(v_det, ''));
  update public.sugerencias set estado = 'aplicada', campos = c, revisado_por = coalesce(p ->> 'usuario', ''), revisado = now() where id = s.id;
  return jsonb_build_object('codigo', m.codigo, 'mensaje', 'Ficha de ' || m.codigo || ' completada (' ||
    (select string_agg(k, ', ') from jsonb_object_keys(c) as k where coalesce(c ->> k, '') <> '') || ').');
end $$;

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on all functions in schema public to service_role;
