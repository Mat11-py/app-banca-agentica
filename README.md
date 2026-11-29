# App banca agéntica (HackRadar 30X)

Agente de tesorería para agencias digitales latinoamericanas, sobre **Belo**.

Nombre provisional: **Reparto** (`NEXT_PUBLIC_APP_NAME` / `BRAND.name`). Logo pendiente (`LogoSlot`).

**Demo:** https://app-banca-agentica.vercel.app  
**Guion:** [docs/DEMO.md](docs/DEMO.md) · **Bitácora:** [BITACORA.md](BITACORA.md)

## Qué es

Organiza la caja de una agencia dentro de Belo: separa cobros en sobres según reglas, arma la corrida de pagos 1→N, valida en código, pide aprobación humana y deja conciliación CSV.

## Para quién

Agencias de 2–24 personas que cobran en dólares y pagan a un equipo en varios países (persona de demo: Lucía, Estudio Nómada).

## Cómo funciona (pilares)

1. **Reglas claras** — texto → interpretación (Groq) → reglas activas validadas con zod; el motor `evaluatePayment` es determinístico.
2. **Control humano** — preview → aprobación en la app → confirm en Belo. El LLM nunca llama tools de Belo ni confirma.
3. **Transparencia** — recibos, audit_log, mensajes en 3 partes (si se movió dinero, causa, qué hacer).

## Perfil del proyecto y liquidación

- **Perfil del proyecto** (`/proyecto`, acceso desde Caja): cuánto se cobró, cuánto puedes gastar, margen, reserva fiscal y qué necesita tu decisión; equipo con su modalidad y política financiera en frases.
- **Conversador en Pagos**: pega el reporte del equipo («Sofía cerró su mes fijo, Ana entregó el diseño UX…») y arma un plan de liquidación auditado por código (Listo / Requiere aprobación / Bloqueado). Aceptarlo prepara pagos que siguen el flujo normal de autorización.
- **Project Ledger**: relaciona movimientos de Belo con el proyecto; propone, nunca asigna solo lo dudoso.
- Detalle y evidencia: [INFORME_PERFIL_FINANCIERO_PROYECTOS.md](INFORME_PERFIL_FINANCIERO_PROYECTOS.md).

## Qué es real

- OAuth Belo por usuario, saldos y movimientos reales.
- Preview/confirm de transferencias solo desde `lib/engine/executor.ts`.
- Montos como **strings decimales** + `decimal.js`.
- Demo operativa con **USD/USDT 1.00** (no simulación).

## Diseño (Impeccable)

Instalado en el repo con `npx impeccable install --providers=cursor --scope=project`. Contexto en `PRODUCT.md` y `DESIGN.md`. En el chat del agente: `/impeccable` (menú), `/impeccable polish`, `/impeccable live`, etc. Hook de diseño activo en `.cursor/hooks.json`.

## Cómo probarlo

```bash
pnpm install
cp .env.example .env.local   # completar secrets
pnpm test                    # batería Vitest
pnpm dev                     # http://localhost:3000
```

**Importante — OAuth Belo:** hoy Belo solo acepta `redirect_uri` en `http://localhost` / `127.0.0.1`. El login **no funciona** en el dominio Vercel hasta que Belo habilite ese host. La demo operativa y el pago real se hacen en local.

1. Entrar con Belo en localhost (marcar permiso **Operar**).
2. Configurar reglas o usar las default.
3. Alta de colaborador con belotag y monto `1.00`.
4. Preparar corrida → aprobar → confirmar en la app Belo.
5. Descargar CSV en Movimientos.

Seed opcional (belotags por env, nunca en código):

```bash
DEMO_USER_ID=... DEMO_TEAM='[{"name":"Ana","belotag":"@ana","amount":"1.00"}]' pnpm seed:demo
```

## Despliegue en Vercel

- Cada despliegue de **producción** aplica las migraciones pendientes de `supabase/migrations` antes de compilar (`scripts/migrate.mjs`, usa `POSTGRES_URL_NON_POOLING` de la integración de Supabase). Si una falla, el build se detiene y sigue en línea el despliegue anterior. Previews y builds locales no tocan la base.
- A mano: `pnpm db:migrate` (lee `.env.local` si existe).
- Variables mínimas en Vercel: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` o `SUPABASE_SECRET_KEY`, `POSTGRES_URL_NON_POOLING`, `SESSION_SECRET`, `TOKEN_ENCRYPTION_KEY`, `CRON_SECRET`. Opcionales: `GROQ_API_KEY`, `GROQ_MODEL`, `BELO_MCP_URL`, `NEXT_PUBLIC_APP_URL`.
- Las funciones corren en `gru1` (São Paulo), la misma región que la base.

## Batería de pruebas

`pnpm test` — reglas (10/10), máquina de estados de pagos, money, allocations.

## Stack

Next.js 16 (App Router) · TypeScript · Tailwind 4 · shadcn · MCP SDK · Groq · Supabase · Vitest · Vercel

## Limitaciones

- Cuentas Belo personales (sin tarjetas → “Próximamente”).
- Cron FX en Hobby: 1×/día (`/api/cron/fx` + `CRON_SECRET`); historial corto si se activa tarde.
- OAuth en dominio: Vercel Authentication debe estar off para el callback.
- `GROQ_API_KEY` requerida para interpretar reglas / chat.
