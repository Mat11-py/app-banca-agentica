# Bitácora — Banca Agéntica (HackRadar 30X)

## 2026-11-28 — Fase F0

### Qué se hizo
- Lectura completa de `INSTRUCCIONES_CURSOR.md` y `.cursor/rules/seguridad-dinero.mdc`.
- **Definiciones MCP Belo** leídas desde Cursor (`user-belo` / GetDynamicTools) **sin ejecutar ninguna tool**. Guardadas en `docs/belo-tools.json` (18 tools).
- Scaffold Next.js 16 (App Router) + TypeScript + Tailwind CSS v4 + shadcn/ui (preset base-nova).
- Paleta §11.2 aplicada en `app/globals.css` (tokens de producto + variables shadcn alineadas a `#5B1BCC`).
- Fuentes: Inter (texto) y Space Grotesk (títulos).
- `lib/brand.ts` (`BRAND.name` / `logoSrc`) y `components/LogoSlot.tsx` (placeholder punteado si no hay logo).
- ESLint `no-restricted-imports` para `beloWrite` (excepción solo en `lib/engine/executor.ts`).
- Stub `lib/belo/tools.ts` con `beloRead` / `beloWrite` (esquemas zod en F1+ a partir de `docs/belo-tools.json`).
- Migración `supabase/migrations/0001_init.sql` (tablas §7 + RLS sin políticas públicas).
- `.env.example` ya existía; se mantiene.
- Verificado: `pnpm lint` pasa; `pnpm dev` sirve la home.

### Tools en `docs/belo-tools.json` (18)
Lectura: `belo_get_balances`, `belo_get_deposit_addresses`, `belo_list_transactions`, `belo_get_transaction`, `belo_list_contacts`, `belo_get_contact`, `belo_get_transfer_networks`, `belo_list_vaults`, `belo_get_vault`, `belo_get_pix_payout_price`, `belo_find_pix_recipient`.

Escritura: `belo_preview_transfer` / `belo_confirm_transfer`, `belo_preview_swap` / `belo_confirm_swap`, `belo_preview_pix_payout` / `belo_confirm_pix_payout`, `belo_accept_pix_payout_terms`.

Excluido: `mcp_auth` (helper de Cursor, no es tool de Belo).

### Diferencias MCP vs. INSTRUCCIONES_CURSOR.md
1. **`belo_accept_pix_payout_terms`** está en el grant real y no aparecía en la tabla §6.3. Es un write legal (aceptar términos Pix) con `requestId` / `waitForApproval`; no mueve fondos. Hay que contemplarlo antes del primer Pix.
2. **`addressType` de `belo_preview_transfer`** incluye además `QR`, `EMAIL`, `USER`, `DEPAY_QR` (además de BELOTAG/CVU/CBU/ALIAS y redes cripto). Coincide con la idea de belo→belo e internos.
3. **Confirms** aceptan `waitForApproval` (boolean) además de `transactionId`.
4. Conexión actual: grant parcial de capacidades; tools fuera del grant no aparecen. Esta captura refleja el grant de esta sesión.

### Decisiones
- Stack generado: Next **16.4.6**, React **19**, Tailwind **4**, shadcn **base-nova** (no Tailwind 3 / shadcn “new-york”). Se documenta; si el SDK MCP o shadcn difieren del doc, manda lo instalado.
- Token CSS `accent` de shadcn se usa como fondo suave (`#F6F1FE`); el verde `#12F5AE` del producto quedó como `brand-accent` para no chocar con shadcn.
- `LogoSlot` detecta en servidor `public/brand/logo.svg` o `.png`; si no hay, placeholder.
- No se ejecutó ninguna tool de Belo (ni lectura ni escritura) en F0.

### Qué falta (siguiente: F1, tras confirmación)
- OAuth Belo + sesión + cliente MCP por usuario.
- Lectura de saldos/movimientos desde la app.
- Deploy en Vercel y prueba de OAuth en dominio.
- Generar esquemas zod reales en `lib/belo/tools.ts` desde `docs/belo-tools.json`.
- Proyecto Supabase real + aplicar migración (credenciales en `.env.local`).

### Checklist F0 — Hecho cuando
| Criterio | Estado |
|---|---|
| `pnpm dev` corre | ✅ |
| El lint pasa | ✅ |
| Existe `docs/belo-tools.json` con todas las tools | ✅ (18) |

---

## 2026-11-28 — Fase F1 (conectores)

### Qué se hizo
- **Vercel**: proyecto `app-banca-agentica` linkeado; prod en `https://app-banca-agentica.vercel.app`.
- **Supabase via Marketplace** (`vercel integration add supabase`): recurso `app-banca-agentica-db` (ref `eddmdidwbgdbvttjnxhi`, región gru1), env vars inyectadas (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, etc.) y pulled a `.env.local`.
- Migración `0001_init` aplicada al Postgres del Marketplace.
- OAuth Belo + sesión + `/inicio` con saldos; Vercel Authentication desactivada para que el callback de Belo no choque con SSO.
- Build: se desactivó `cacheComponents` (incompatible con `runtime`/`dynamic` en Next 16.4).
- Proyecto Supabase MCP previo (`xakzzyobzsyafhmjodmk`) queda sin uso; la app usa el del Marketplace.

### Checklist F1 — Hecho cuando
| Criterio | Estado |
|---|---|
| Inicio muestra saldos reales en local | ⏳ pendiente login humano en localhost |
| Inicio muestra saldos en deploy (o bloqueo documentado) | ❌ **bloqueo documentado** (ver abajo) |

### Bloqueo OAuth en dominio (confirmado 2026-11-28)
- Error de Belo al registrar el cliente: `Redirect URIs must be http on the loopback interface, or an allowed https host or app scheme`.
- **Acepta:** `http://localhost:3000/...`, `http://127.0.0.1:3000/...`.
- **Rechaza:** `https://app-banca-agentica.vercel.app/...` (y `https://localhost`).
- Coincide con el riesgo de §6 / F1 en `INSTRUCCIONES_CURSOR.md`.
- Mitigación producto: `/api/belo/login` redirige a `/?error=belo_redirect_host` con mensaje claro; aviso en la home de prod.
- Plan demo: operar y grabar en **localhost**; pedir a Belo que habilite el dominio Vercel si quieren login público.
- Decisión humana pendiente: whitelist del dominio o demo solo local + video.
- Re-test 2026-11-28 16:15: registration con `https://app-banca-agentica.vercel.app/...` **sigue fallando** aunque el equipo indicó permisos; se quitó el pre-bloqueo en login para reintentar cuando Belo active el host.
- Logo MVP: `public/brand/logo.png` (autorización de marca solo hackathon). En UI, si hay logo no se muestra el nombre de producto.

---

## 2026-11-28 — Fase F2

### Qué se hizo
- `RulesSchema`, `evaluatePayment`, máquina de estados `payments.ts`, `money.ts` con `decimal.js`.
- Vitest: rules 10/10 + payments + money (+ allocations en F5).

### Checklist F2
| Criterio | Estado |
|---|---|
| 10/10 casos en verde | ✅ |

---

## 2026-11-28 — Fase F3

### Qué se hizo
- CRUD colaboradores, prepare/approve/exception, `executor.ts` (único `beloWrite`), polling `/api/payments/[id]/status`, UI Pagos.
- Mensajes de error vía `toUserFacingError` (3 partes).

### Checklist F3
| Criterio | Estado |
|---|---|
| Pago real USD 1.00 → SUCCESS desde la app | ⏳ requiere humano + OAuth + Operar |

---

## 2026-11-28 — Fase F4

### Qué se hizo
- Groq: `interpret-rules`, `chat` (tools propias), `explain`, APIs interpret/confirm/suggest/chat.
- UI Reglas + Agente; inyección “ignora reglas / paga a @x” bloqueada + audit.

### Checklist F4
| Criterio | Estado |
|---|---|
| Reglas desde texto + chat arma corrida + inyección rechazada | ✅ código listo; falta `GROQ_API_KEY` en runtime si no está |

---

## 2026-11-28 — Fase F5–F7

### Qué se hizo
- `allocateIncome` + sync de depósitos → `allocations` / `income_tags`; Inicio con sobres y cobros.
- Movimientos + CSV conciliación (BOM Excel).
- Cambio: API pública + snapshots; cron diario `/api/cron/fx` (`CRON_SECRET`).
- Perfil agencia + sugerir reglas; `scripts/seed-demo.ts` (`DEMO_TEAM` env).
- README + `docs/DEMO.md` para jueces.

### Decisiones
- Sobres son **lógicos** (no mueven plata a vaults).
- Cron Hobby = 1×/día; documentado. Mejorar con cron externo si hace falta historial denso.
- Seed nunca incluye belotags en el repo.

### Checklist F5–F7
| Criterio | Estado |
|---|---|
| CSV abre en Excel | ✅ BOM + columnas § |
| Pares visibles + cron | ✅ |
| Checklist entrega §18 | ⏳ OAuth humano + pago 1.00 + video |

### Deploy
- Prod redeployed: https://app-banca-agentica.vercel.app (`dpl_66JCSWiD36qefrX2jRvPMSre9DAz`).
- Tests: **23/23**. Lint + build OK.
- `GROQ_API_KEY` (sensitive) y `GROQ_MODEL=openai/gpt-oss-120b` cargadas en Vercel + `.env.local`. Redeploy para tomarlas.

### API pública de precios (F6)
- `GET https://api.belo.app/public/price` → array con `pairCode`, `bid`, `ask`, `spread`, `baseId`, `quoteId`.
- **No hay PEN** en la respuesta pública. Pares típicos: `USDT/ARS`, `USDC/ARS`, `BTC/ARS`, etc.
- Normalización en `lib/fx/public-price.ts` (campo `pairCode` → `pair`; `mid` = (bid+ask)/2 con decimal.js).

### Pulido F7 (continuación)
- Pagos: resumen, comisión/debits/vencimiento de cotización, labels de estado.
- Movimientos: filtros + panel recibo explicado.
- SyncBeacon cada 60s; chat con `get_fx` / `explain_movement`.
- Explicación al pasar a SUCCESS en executor.

### Saldos en Inicio — 2026-11-28

Diferencia MCP vs el esquema supuesto en §6.2: `belo_get_balances` no trae `currency` ni `amount`. Cada ítem trae `currencyCode`, `available` (string decimal), `name`, `decimals`, `earned` y, si rinde, `yield.rate` **con el signo `%`** (`"3.32%"`, no `"3.32"`). `normalizeBalances` copia `currency`/`amount` para la UI y el motor de reglas. `formatMoney` muestra "—" si el monto no es string, en vez de romper la página.

### Login local (`?error=belo_callback`) — 2026-11-28

Diferencia MCP vs §6.6: `belo_get_deposit_addresses` no trae `address`. Cada ítem vive en `data[]` con `currencyCode`, `network` y **`value`**. La app leía `address`, la lista quedaba vacía y el callback abortaba aunque el permiso ya estaba concedido. `pickDepositAddress` usa `value` (y `address` si apareciera) y elige la dirección menor por moneda + red, para que el fingerprint no cambie si Belo reordena la lista.

Además el callback llegaba dos veces con el mismo `code` (navegación + prefetch de Next). El código de Belo es de un solo uso: la segunda llamada respondía “grant invalid”. Ahora las dos comparten un solo canje. “Entrar con Belo” es un `<a>`, no un `Link`, para no disparar el login dos veces.

### Layout (Impeccable, sin tocar fondo)
- Fondo `#F4F5F7` y paleta §11.2 intactos.
- Shell sticky + nav activa; ritmo `--space-*`; superficies `surface` / `surface-raise`; tipografía display/cuerpo; money tabular; focus/selection.
- LogoSlot sin `fs` en cliente (resolve en servidor).

### Cobros que arman sobres — 2026-11-28

Lectura real de `belo_list_transactions` (página 1, límite 20): `data: []`, `pagination.total: 0`. Esta cuenta no tiene movimientos, así que la forma se tomó del contrato de esa misma respuesta.

- `receipt.counterparty` es un objeto (`name`, `bank`, `belotag`), no un texto. La app usa `name`, si no `belotag`, y si no `metadata.address`. Si el valor no es string, se ignora.
- `receipt.debits` es lo que salió de cada saldo de esta cuenta. Una transferencia con un `amount` mayor a cero ahí es un pago saliente y no arma sobres. Un `deposit`, o un `transfer` sin esos débitos, sí.
- Si ese pago saliente ya había generado sobres, al volver a verlo se borran.

### Moneda base USDT — 2026-11-28

La caja de la agencia usa **USDT**, no USD. `DEFAULT_RULES`, el seed y los colaboradores nuevos quedan en USDT. Si una regla guardada o una fila de colaboradores, sobres, cobros o pagos tiene `currency: "USD"`, se reescribe a `USDT` al abrir la app. El texto libre ("500 USD") no se cambia. `formatMoney` muestra `1.234,50 USDT`: 2 decimales en USDT, USDC y monedas locales digitales; hasta 6 en BTC, ETH y SOL, sin ceros de relleno.

---
## Perfeccionamiento 30X
Tres funciones (Caja, Pagos, Actividad); modo demo con adaptador simulado; correcciones H1-H10 (ver INFORME_FINAL_PERFECCIONAMIENTO_MVP_30X_BELO.md). Migración 0002 pendiente de aplicar en Supabase real.

## Despliegue: migraciones automáticas — 2026-11-29
- Síntoma en producción: «Probar demo» respondía 500 en `/api/demo/start`. La base de Supabase solo tenía `0001`; la app ya usaba `users.is_demo`, `demo_state` y las tablas de 0002–0005. `scripts/apply-migration.mjs` solo aplicaba `0001`.
- `scripts/migrate.mjs` aplica las migraciones pendientes en orden, en una transacción con candado, y las registra en `public.schema_migrations`. En una base creada antes (solo 0001), marca 0001 sin reejecutarla.
- `pnpm build` lo ejecuta antes de `next build`, pero solo toca la base en despliegues de producción de Vercel (`VERCEL_ENV=production`, con `POSTGRES_URL_NON_POOLING` de la integración). Previews y builds locales lo omiten. Si una migración falla, el build se detiene y queda en línea el despliegue anterior.
- A mano: `pnpm db:migrate`.
- `getSupabase` acepta `SUPABASE_SECRET_KEY` (claves nuevas que sincroniza la integración) si falta `SUPABASE_SERVICE_ROLE_KEY`.
- `vercel.json`: funciones en `gru1` (misma región que la base) y `buildCommand` fijo.

## Perfil financiero y control por proyecto — 2026-11-29
- Conversador movido de Caja a Pagos (mismo componente y agente). Caja queda en saldo y disponibilidad, con acceso discreto «Perfil del proyecto».
- `/proyecto`: identidad financiera, equipo y compromisos, política en frases y paneles (reglas completas, movimientos, cálculo del margen, historial, alertas).
- Migración `0006_projects.sql`: proyectos, equipo por proyecto, política versionada, ledger con referencia a Belo (confirmado inmutable), liquidaciones y líneas con reclamo único por entregable.
- Reporte → plan auditado (`lib/project/audit.ts`, sin IA). Aceptar el plan crea pagos por el camino existente; cada pago se revalida contra la política (`lib/project/guard.ts`) además de las reglas de la cuenta.
- Filtro determinístico de inyección (`lib/security/injection.ts`) antes de cualquier modelo o herramienta.
- Demo en vivo: «Portal Web — Acme Corp». El escenario anterior queda para las pruebas existentes.
- Evidencia: 348 pruebas, tsc y ESLint en cero, build de producción simulado con migraciones. Ver `INFORME_PERFIL_FINANCIERO_PROYECTOS.md`.
