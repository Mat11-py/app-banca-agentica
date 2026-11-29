-- Bienvenida visual: se muestra una sola vez por contexto.
-- Cuenta real: onboarding_completed_at (persiste entre sesiones y dispositivos).
-- Demo: demo_onboarding_completed, independiente del estado de una cuenta real.

alter table users add column if not exists onboarding_completed_at timestamptz;
alter table users add column if not exists demo_onboarding_completed boolean not null default false;

-- Las cuentas que ya existían no son "recién creadas": no ven la bienvenida.
update users
  set onboarding_completed_at = coalesce(created_at, now())
  where is_demo = false and onboarding_completed_at is null;
