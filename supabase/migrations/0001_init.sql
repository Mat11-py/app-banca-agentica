-- Fase F0: esquema inicial. RLS activo; solo el servidor (service role) accede.

create table users (
  id uuid primary key default gen_random_uuid(),
  account_fingerprint text unique not null,
  display_name text,
  created_at timestamptz default now()
);

create table belo_connections (
  user_id uuid primary key references users(id) on delete cascade,
  tokens_encrypted text not null,
  scopes_ok boolean default false,
  status text not null default 'connected',
  updated_at timestamptz default now()
);

create table oauth_clients (
  id text primary key,
  client_information jsonb not null
);

create table oauth_pending (
  state text primary key,
  code_verifier text not null,
  created_at timestamptz default now()
);

create table agency_profile (
  user_id uuid primary key references users(id) on delete cascade,
  agency_name text,
  finance_owner text,
  base_country text,
  team_size text,
  main_service text,
  monthly_billing text,
  team_countries text[],
  pay_frequency text,
  clients jsonb default '[]',
  fixed_obligations jsonb default '[]',
  updated_at timestamptz default now()
);

create table treasury_rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references users(id) on delete cascade,
  version int not null,
  raw_text text not null,
  rules jsonb not null,
  ambiguities jsonb default '[]',
  status text not null default 'draft',
  confirmed_at timestamptz,
  created_at timestamptz default now()
);

create table collaborators (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references users(id) on delete cascade,
  name text not null,
  role text,
  country text,
  agreed_amount numeric(20, 8) not null,
  currency text not null,
  address_type text not null,
  address text not null,
  contact_id text,
  client_tag text,
  active boolean default true,
  created_at timestamptz default now()
);

create table income_tags (
  user_id uuid references users(id) on delete cascade,
  transaction_id text not null,
  client_name text,
  amount numeric(20, 8),
  currency text,
  created_at timestamptz default now(),
  primary key (user_id, transaction_id)
);

create table allocations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references users(id) on delete cascade,
  source_transaction_id text not null,
  envelope text not null,
  amount numeric(20, 8) not null,
  currency text not null,
  rule_version int not null,
  created_at timestamptz default now(),
  unique (user_id, source_transaction_id, envelope)
);

create table payroll_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references users(id) on delete cascade,
  period text not null,
  status text not null default 'draft',
  created_at timestamptz default now(),
  unique (user_id, period)
);

create table payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references users(id) on delete cascade,
  run_id uuid references payroll_runs(id) on delete cascade,
  collaborator_id uuid references collaborators(id),
  amount numeric(20, 8) not null,
  currency text not null,
  address_type text not null,
  address text not null,
  state text not null,
  rule_decision text,
  rule_reasons jsonb default '[]',
  exception_approved_at timestamptz,
  preview jsonb,
  quote_expires_at timestamptz,
  user_approved_at timestamptz,
  belo_transaction_id text,
  belo_status text,
  belo_approval text,
  receipt jsonb,
  explanation text,
  client_tag text,
  updated_at timestamptz default now(),
  unique (run_id, collaborator_id)
);

create table audit_log (
  id bigint generated always as identity primary key,
  user_id uuid references users(id) on delete cascade,
  actor text not null,
  action text not null,
  payload jsonb,
  created_at timestamptz default now()
);

create table fx_snapshots (
  id bigint generated always as identity primary key,
  pair text not null,
  bid numeric,
  ask numeric,
  mid numeric,
  fetched_at timestamptz default now()
);

create table fx_alerts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references users(id) on delete cascade,
  pair text not null,
  condition text not null,
  threshold numeric not null,
  action text not null,
  action_payload jsonb,
  status text default 'waiting',
  created_at timestamptz default now()
);

create table chat_messages (
  id bigint generated always as identity primary key,
  user_id uuid references users(id) on delete cascade,
  role text not null,
  content text not null,
  created_at timestamptz default now()
);

-- RLS: sin políticas públicas; el servidor usa service role.
alter table users enable row level security;
alter table belo_connections enable row level security;
alter table oauth_clients enable row level security;
alter table oauth_pending enable row level security;
alter table agency_profile enable row level security;
alter table treasury_rules enable row level security;
alter table collaborators enable row level security;
alter table income_tags enable row level security;
alter table allocations enable row level security;
alter table payroll_runs enable row level security;
alter table payments enable row level security;
alter table audit_log enable row level security;
alter table fx_snapshots enable row level security;
alter table fx_alerts enable row level security;
alter table chat_messages enable row level security;
