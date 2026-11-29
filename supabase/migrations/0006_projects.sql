-- Perfil financiero por proyecto: un proyecto activo por usuario, su equipo con
-- modalidad de pago, su política (versionada y confirmada por el usuario), un
-- ledger de referencia cruzada con los movimientos de Belo y las liquidaciones
-- auditadas. Nada de esto modifica datos de Belo: solo se guardan referencias.

create table if not exists projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  name text not null,
  client_name text not null,
  budget_amount numeric(20, 8) not null check (budget_amount > 0),
  currency text not null default 'USDT',
  target_margin_pct numeric(6, 2) not null check (target_margin_pct >= 0 and target_margin_pct < 100),
  status text not null default 'active' check (status in ('active', 'closed')),
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create unique index if not exists projects_one_active_per_user on projects (user_id) where status = 'active';
alter table projects enable row level security;

-- Condiciones de cada persona en el proyecto. El destino de pago sigue en collaborators.
create table if not exists project_members (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  project_id uuid not null references projects(id) on delete cascade,
  collaborator_id uuid not null references collaborators(id) on delete cascade,
  pay_model text not null check (pay_model in ('fixed_monthly', 'per_deliverable', 'hourly', 'deliverables_extras')),
  rate_amount numeric(20, 8) not null check (rate_amount > 0),
  deliverables jsonb not null default '[]',
  created_at timestamptz default now(),
  unique (project_id, collaborator_id)
);
alter table project_members enable row level security;

-- Política del proyecto. Un borrador no tiene versión ni efecto; solo la
-- activa (una por proyecto) se aplica. Las versiones no se editan.
create table if not exists project_policies (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  project_id uuid not null references projects(id) on delete cascade,
  version int,
  raw_text text not null,
  policy jsonb not null,
  answers jsonb not null default '{}',
  assumptions jsonb not null default '[]',
  content_hash text not null,
  status text not null default 'draft' check (status in ('draft', 'active', 'superseded', 'discarded')),
  confirmed_at timestamptz,
  created_at timestamptz default now()
);
create unique index if not exists project_policies_one_active on project_policies (project_id) where status = 'active';
create unique index if not exists project_policies_version on project_policies (project_id, version) where version is not null;
alter table project_policies enable row level security;

-- Referencia cruzada movimiento de Belo ↔ proyecto. Una fila por movimiento.
create table if not exists project_ledger (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  belo_tx_id text not null,
  project_id uuid references projects(id) on delete cascade,
  category text check (category in ('INCOME', 'TEAM_PAYOUT', 'PASS_THROUGH', 'TAX_RESERVE')),
  collaborator_id uuid references collaborators(id) on delete cascade,
  payment_id uuid references payments(id) on delete cascade,
  direction text not null check (direction in ('in', 'out')),
  amount numeric(20, 8) not null,
  currency text not null,
  counterparty text,
  concept text,
  question text,
  assignment_source text not null check (assignment_source in ('reparto', 'client_match', 'suggestion', 'user', 'none')),
  assignment_status text not null check (assignment_status in ('proposed', 'confirmed', 'unassigned', 'dismissed')),
  tx_at timestamptz,
  created_at timestamptz default now(),
  decided_at timestamptz,
  unique (user_id, belo_tx_id)
);
alter table project_ledger enable row level security;

-- Una asignación confirmada no se modifica desde los flujos ordinarios.
create or replace function project_ledger_confirmed_immutable() returns trigger as $$
begin
  if old.assignment_status = 'confirmed' then
    raise exception 'project_ledger: una asignación confirmada no se modifica';
  end if;
  return new;
end;
$$ language plpgsql;

drop trigger if exists project_ledger_no_update_confirmed on project_ledger;
create trigger project_ledger_no_update_confirmed before update on project_ledger
  for each row execute function project_ledger_confirmed_immutable();

-- Plan de liquidación generado desde un reporte. Un solo borrador por proyecto.
create table if not exists settlements (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  project_id uuid not null references projects(id) on delete cascade,
  policy_id uuid references project_policies(id) on delete set null,
  policy_version int,
  status text not null default 'draft' check (status in ('draft', 'accepted', 'discarded')),
  report_excerpt text not null,
  items jsonb not null default '[]',
  answers jsonb not null default '{}',
  extraction_source text not null check (extraction_source in ('model', 'rules')),
  impact jsonb not null,
  pending jsonb not null default '[]',
  flags jsonb not null default '[]',
  content_hash text not null,
  created_at timestamptz default now(),
  decided_at timestamptz
);
create unique index if not exists settlements_one_draft_per_project on settlements (project_id) where status = 'draft';
alter table settlements enable row level security;

create table if not exists settlement_lines (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  settlement_id uuid not null references settlements(id) on delete cascade,
  project_id uuid not null references projects(id) on delete cascade,
  position int not null,
  kind text not null check (kind in ('fixed', 'deliverable', 'hours', 'extra', 'expense', 'unknown')),
  collaborator_id uuid references collaborators(id) on delete cascade,
  label text not null,
  concept text not null,
  amount numeric(20, 8),
  currency text not null,
  status text not null check (status in ('READY', 'NEEDS_APPROVAL', 'BLOCKED', 'EXPENSE')),
  evaluation text not null,
  reasons jsonb not null default '[]',
  calc jsonb not null default '{}',
  claim_key text,
  claim_status text not null default 'open' check (claim_status in ('open', 'claimed', 'released')),
  payment_id uuid references payments(id) on delete set null,
  matched_tx_id text,
  created_at timestamptz default now(),
  unique (settlement_id, position)
);
-- Un entregable (o el fijo de un mes) solo puede estar reclamado por una línea.
create unique index if not exists settlement_lines_one_claim on settlement_lines (project_id, claim_key) where claim_status = 'claimed';
alter table settlement_lines enable row level security;

-- Vínculo del pago con el proyecto y la línea de liquidación que lo originó.
alter table payments add column if not exists project_id uuid references projects(id) on delete set null;
alter table payments add column if not exists settlement_line_id uuid references settlement_lines(id) on delete set null;
alter table payments add column if not exists contract_amount numeric(20, 8);
create unique index if not exists payments_one_per_settlement_line on payments (settlement_line_id) where settlement_line_id is not null;
