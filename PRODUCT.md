# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Next.js 16 (App Router), React 19, Tailwind CSS 4, shadcn/ui, Supabase (Postgres + sesión), Groq (interpretación de reglas y explicaciones), Belo MCP (lectura y ejecución de dinero solo vía `lib/engine/executor.ts`). Deploy: Vercel. Gestor: pnpm.

## Users

Agencias digitales latinoamericanas de 2–24 personas que cobran en USD (u otras monedas en Belo) y pagan a colaboradores en varios países. Persona de referencia: dueña o tesorera (ej. Lucía, Estudio Nómada). Necesitan claridad de caja, reglas repetibles y aprobación humana antes de mover dinero.

## Product Purpose

Organizar la caja de la agencia **dentro de Belo**: detectar cobros, repartir según reglas, armar corridas de pago 1→N, validar en código, cotizar con preview, exigir aprobación humana y dejar trazabilidad (recibos, audit, CSV). El éxito es operar un pago real end-to-end con reglas entendibles y sin sorpresas.

## Positioning

Un **motor de reglas determinístico** más **intérprete LLM acotado** que nunca ejecuta Belo, sobre la cuenta real del usuario vía OAuth — no un chat genérico ni un “bot que paga solo”.

## Operating Context

- Login Belo en **localhost** hasta que Belo habilite redirect en dominio público (Vercel).
- Permiso **Operar** en OAuth para preview/confirm; sin él, modo lectura.
- Demo hackathon: pago real USD/USDT 1.00 y video/documentación en `docs/DEMO.md`.
- Marca Belo Business en logo solo con autorización de hackathon; el producto usa `BRAND.name` y `LogoSlot`, no Belo como marca propia.

## Capabilities and Constraints

- OAuth Belo, saldos, movimientos, contactos, preview/confirm transferencias (executor único).
- Reglas en texto → Groq → zod → `evaluatePayment`.
- Chat agente con tools propias (nunca Belo write).
- Montos: strings + `decimal.js`. Sin Idempotency-Key a Belo.
- Tarjetas, Pix, alcancías y cobros belopay fuera de alcance MVP.
- Secretos solo en entorno; mensajes al usuario en español, 3 partes (dinero / causa / qué hacer).

## Brand Commitments

- Nombre: **Reparto** (`NEXT_PUBLIC_APP_NAME` / `BRAND.name`).
- Logo: `public/brand/logo.png` vía `LogoSlot`; si hay logo, no mostrar nombre junto al logo en navegación.
- Belo solo en copy de conexión (“Entrar con Belo”, “Conectado a Belo”, “funciona con Belo”).
- Fondo de app fijo **#F4F5F7** salvo decisión explícita del usuario.

## Evidence on Hand

- `README.md`, `INSTRUCCIONES_CURSOR.md`, `BITACORA.md`, `docs/DEMO.md`.
- Deploy: https://app-banca-agentica.vercel.app (UI; OAuth operativo en local).
- No inventar testimonios, clientes ni métricas.

## Product Principles

1. **El humano confirma cada movimiento de dinero** después de ver la cotización concreta.
2. **Las reglas viven en código verificable**, no solo en el modelo.
3. **Transparencia por defecto**: recibos, estados Belo, audit.
4. **Fallar claro**: sin códigos técnicos al usuario; decir si se movió dinero.
5. **Mínimo alcance, máxima confianza** para hackathon y producción temprana.

## Accessibility & Inclusion

Contraste AA en UI; labels en inputs; botones nativos; español como idioma principal. Sin requisito WCAG formal documentado aún.