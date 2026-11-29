-- Fase de endurecimiento (H1, H5, H6, H7, H9) y modo demo.
-- Aplicar con scripts/apply-migration.mjs. No se probó contra un Postgres real
-- en la auditoría local (la suite usa un almacén en memoria con la misma semántica).

-- Modo demo: usuarios sintéticos, jamás vinculados a una cuenta Belo.
alter table users add column if not exists is_demo boolean not null default false;

create table if not exists demo_state (
  user_id uuid primary key references users(id) on delete cascade,
  state jsonb not null,
  updated_at timestamptz default now()
);
alter table demo_state enable row level security;

-- Pagos: tipo (nómina o propuesto por el agente), concepto y vínculo aprobación-cotización.
alter table payments add column if not exists kind text not null default 'payroll';
alter table payments add column if not exists concept text;
alter table payments add column if not exists quote_hash text;
alter table payments add column if not exists approval_hash text;
alter table payments add column if not exists rules_version int;
alter table payments add column if not exists confirm_started_at timestamptz;
alter table payments add column if not exists created_at timestamptz default now();

-- Antes: un pago por colaborador y corrida. Ahora solo la nómina es única;
-- los pagos propuestos por el agente (adhoc) se identifican por su propia fila.
alter table payments drop constraint if exists payments_run_id_collaborator_id_key;
create unique index if not exists payments_one_payroll_per_run
  on payments (run_id, collaborator_id) where kind = 'payroll';

-- Distribución proactiva: el agente propone, el usuario decide.
create table if not exists distribution_proposals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references users(id) on delete cascade,
  source_transaction_id text not null,
  amount numeric(20, 8) not null,
  currency text not null,
  slices jsonb not null,
  rule_version int not null default 0,
  status text not null default 'proposed',
  created_at timestamptz default now(),
  decided_at timestamptz,
  unique (user_id, source_transaction_id)
);
alter table distribution_proposals enable row level security;

-- Auditoría de solo inserción desde el flujo ordinario (H7).
alter table audit_log add column if not exists entity_id text;
create index if not exists audit_log_entity_idx on audit_log (user_id, entity_id);

create or replace function audit_log_immutable() returns trigger as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'audit_log es de solo inserción';
  end if;
  -- DELETE solo cuando se elimina al usuario dueño (cascada).
  if exists (select 1 from users u where u.id = old.user_id) then
    raise exception 'audit_log es de solo inserción';
  end if;
  return old;
end;
$$ language plpgsql;

drop trigger if exists audit_log_no_update on audit_log;
create trigger audit_log_no_update before update on audit_log
  for each row execute function audit_log_immutable();

drop trigger if exists audit_log_no_delete on audit_log;
create trigger audit_log_no_delete before delete on audit_log
  for each row execute function audit_log_immutable();
