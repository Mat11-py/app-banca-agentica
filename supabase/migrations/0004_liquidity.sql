-- Liquidez: cobertura FX de obligaciones en moneda local y caja ociosa.

-- Reglas FX y de liquidez del usuario (validadas con zod en la app).
create table if not exists liquidity_settings (
  user_id uuid primary key references users(id) on delete cascade,
  fx_rules jsonb not null default '{"rules": []}',
  liquidity_rules jsonb,
  version int not null default 1,
  updated_at timestamptz default now()
);
alter table liquidity_settings enable row level security;

-- Facturas u obligaciones en moneda local (ISO: PEN, ARS, BRL…).
create table if not exists fx_obligations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  description text not null,
  counterparty text,
  currency text not null,
  amount numeric(20, 8) not null check (amount > 0),
  due_date date not null,
  status text not null default 'open',
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
alter table fx_obligations enable row level security;

-- Conversiones preparadas por el agente. Misma máquina de estados que los pagos.
create table if not exists fx_conversions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  obligation_id uuid not null references fx_obligations(id) on delete cascade,
  state text not null,
  pair_code text not null,
  from_currency text not null,
  from_amount numeric(20, 8),
  to_currency text not null,
  to_amount numeric(20, 8) not null,
  effective_rate numeric(30, 12),
  fee_amount numeric(20, 8),
  fee_currency text,
  priority boolean not null default false,
  rule_reasons jsonb default '[]',
  preview jsonb,
  quote_expires_at timestamptz,
  quote_hash text,
  approval_hash text,
  user_approved_at timestamptz,
  confirm_started_at timestamptz,
  belo_transaction_id text,
  belo_status text,
  belo_approval text,
  receipt jsonb,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
alter table fx_conversions enable row level security;

-- Una sola conversión activa por obligación: sin duplicados ni concurrencia.
create unique index if not exists fx_conversions_one_active_per_obligation
  on fx_conversions (obligation_id)
  where state in ('READY', 'QUOTED', 'USER_APPROVED', 'CONFIRMING', 'SUBMITTED',
                  'AWAITING_BELO_APPROVAL', 'PENDING', 'UNKNOWN');

-- Movimientos hacia/desde productos de rendimiento. Belo no expone herramientas
-- para mover fondos a bóvedas (belo_list_vaults es de solo lectura), así que la
-- app solo crea filas para usuarios demo; la columna lo deja explícito.
create table if not exists yield_moves (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  direction text not null check (direction in ('allocate', 'redeem')),
  product_id text not null,
  amount numeric(20, 8) not null check (amount > 0),
  currency text not null,
  state text not null,
  simulated boolean not null,
  terms jsonb not null,
  terms_hash text not null,
  available_at timestamptz,
  decided_at timestamptz,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
alter table yield_moves enable row level security;

create unique index if not exists yield_moves_one_active_per_direction
  on yield_moves (user_id, direction)
  where state in ('PROPOSED', 'APPROVED', 'PROCESSING');
