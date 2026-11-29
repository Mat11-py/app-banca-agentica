-- Límite de solicitudes compartido entre instancias (H10) y consultas de limpieza demo.

create table if not exists rate_events (
  id bigint generated always as identity primary key,
  key text not null,
  created_at timestamptz not null default now()
);
create index if not exists rate_events_key_time_idx on rate_events (key, created_at);
alter table rate_events enable row level security;

create index if not exists users_demo_created_idx on users (is_demo, created_at);
