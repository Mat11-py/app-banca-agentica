# INFORME FINAL DE PERFECCIONAMIENTO DEL MVP

**Hackathon 30X — Desafío BELO: Banca Agéntica · REPARTO**

Estimación independiente, no oficial. Todo lo marcado "verificado" se ejecutó en esta sesión. Nada se probó contra Belo real, Groq real ni un Postgres real.

## 1. Qué se hizo

| Área | Cambio | Archivos principales |
|---|---|---|
| Producto | Tres funciones: **Caja**, **Pagos**, **Actividad**. Se retiraron `inicio`, `agente`, `cambio`, `movimientos`, `configuracion/*`. Reglas, compromisos, equipo, CSV y conexión pasaron a paneles deslizables. | `app/caja`, `app/pagos`, `app/actividad`, `components/caja`, `components/pagos`, `components/actividad`, `components/ui/Sheet.tsx` |
| Agente | `propose_payment` (la IA solo extrae nombre, importe, concepto), distribución proactiva (propone, el usuario acepta), preparación de corrida. Funciona con modelo y sin él (intérprete por reglas). | `lib/agent/*`, `lib/engine/propose.ts`, `lib/engine/distribution.ts` |
| Demo | «Explorar demo», escenario sintético persistente, «Reiniciar demo», banner permanente, adaptador simulado independiente. | `lib/demo/*`, `app/api/demo/*`, `lib/belo/gateway.ts` |
| Diagramas | Flujo del dinero, distribución, decisión del agente, estado de operaciones. | `components/charts.tsx` |

## 2. Hallazgos de la auditoría

| ID | Resolución | Prueba |
|---|---|---|
| H1 re-preparación | `savePayrollDraft` actualiza solo con `state IN (rescribibles)`; pagos aprobados, enviados, pendientes, exitosos o desconocidos quedan intactos. | `safety-flow` (H1), `api-routes` (H1 por API) |
| H2 presupuesto | `context.ts` calcula lo comprometido (reservado, aprobado, enviado, pendiente, exitoso). Un exceso **bloquea** (antes pedía permiso). El esquema de Groq admite el tope. Tope de 10.000 probado. | `safety-flow` (H2), `engine-units` |
| H3 agente | `propose_payment` con herramientas solo de lectura y preparación; el motor decide. | `agent.test.ts` |
| H5 excepciones | La ruta no acepta importes (`strict`); `pay_agreed` toma el pactado de la ficha y reevalúa; aprobar una excepción no salta el presupuesto. | `safety-flow` (H5), `api-routes` |
| H6 concurrencia | Reclamo atómico `USER_APPROVED → CONFIRMING` con UPDATE condicional; duplicados se revisan después de reclamar. | 3 confirmaciones simultáneas → 1 llamada a Belo |
| H7 auditoría | Eventos de propuesta, evaluación, cotización, aprobación, envío, éxito, fallo, rechazo, error. `audit_log` es solo inserción (trigger en migración 0002 y mismo comportamiento en el almacén de pruebas). | `safety-flow` (H7) |
| H8 textos | Plantillas deterministas en español neutro, sin códigos internos ni voseo. | `engine-units`, `agent.test.ts` |
| H9 cotizaciones | `verifyPreview` contrasta importe, moneda, destino, red, débitos y vencimiento. Sin saldo, redes o límites legibles: bloqueo. Hash de cotización vinculado a la aprobación. | `executor-real.test.ts` (13 casos) |
| H10 plataforma | Origen (CSRF) y sesión en toda ruta que muta estado, límite de solicitudes, validación con zod, CSV sin fórmulas, baja de colaboradores, `service_role` solo en servidor. | `api-routes` |

La respuesta de Belo a `belo_preview_transfer` no devuelve el destino según `docs/belo-tools.json`, por lo que el destino solo se contrasta si Belo lo envía. La UI lo indica ("El destinatario cotizado coincide") solo en ese caso. Según esa misma documentación, repetir `belo_confirm_transfer` es seguro (clave de idempotencia derivada del id). Esto corrige lo que sugería el informe anterior.

## 3. Pruebas

| Comando | Resultado |
|---|---|
| `vitest run` | **18 archivos, 172 pruebas aprobadas, 0 fallidas** (40 originales intactas + 132 nuevas) |
| `eslint` | Sin errores |
| `tsc --noEmit` | Sin errores |
| `next build` | Correcto, 30 rutas |
| Recorrido por HTTP con servidor real (`next start`) | Demo → caja → agente → bloqueos → autorizar 3 pagos (total 1.800,75) → aprobación simulada → rechazo simulado → comprobante → actividad → reinicio → CSRF 403 |
| Navegador headless (Chrome) | Sin errores de consola; capturas revisadas de landing, Caja, Pagos, Comprobante |

Cobertura de los escenarios exigidos:

| Escenario | Estado |
|---|---|
| Re-preparación de pago exitoso | Aprobado |
| Confirmaciones simultáneas | Aprobado (1 ejecución) |
| Exceso del presupuesto | Aprobado (bloqueo) |
| Destinatario desconocido / dirección diferente | Aprobado |
| Cotización vencida | Aprobado |
| Usuario rechaza | Aprobado |
| Solicitud ambigua | Aprobado (una aclaración con opciones) |
| Error de Belo | Aprobado (UNKNOWN, consulta posterior, sin reintento) |
| Cotización modificada | Aprobado (nueva aprobación) |
| Demo nunca llega a Belo | Aprobado (sesión real sin abrir, guardia `DemoBlockedError`, análisis estático) |
| Reiniciar demo | Aprobado |

## 4. Limitaciones que persisten

1. **Nada se ejecutó contra Belo real.** Los validadores de cotización toleran nombres habituales de campos; si Belo usa otros, el sistema falla cerrado (no paga).
2. **La migración `0002_hardening.sql` no se aplicó a un Postgres real.** La suite usa un almacén en memoria con la misma semántica (únicos, UPDATE condicional, auditoría de solo inserción). Hay que ejecutarla y revisar el trigger de `audit_log`.
3. **El modelo de lenguaje solo se probó con un cliente simulado.** Interpretar reglas por texto exige `GROQ_API_KEY`; el ajuste por formulario no.
4. Límite de solicitudes en memoria por instancia (no distribuido). Las sesiones demo antiguas quedan sin limpiar. El login real sigue limitado a `localhost` por Belo.
5. El tipo de usuario (demo/real) se cachea por proceso. FX (`/api/fx`, cron) sigue como infraestructura sin pantalla.
6. La aprobación y el envío se hacen en una sola solicitud al pulsar "Autorizar"; la segunda aprobación depende de Belo.

## 5. Estimación según la rúbrica (conservadora)

| Criterio | Peso | Puntos | Evidencia | Falta para 5/5 |
|---|---:|---:|---|---|
| Impacto | 30 | **24** | Ciclo completo reglas → propuesta → aprobación vinculada → resultado, con presupuesto efectivo y bloqueos verificados | Pago real grabado con Belo |
| Innovación | 20 | **14** | Agente que propone distribución y pagos; IA interpreta, motor decide | Proactividad más amplia (alertas, ajustes de reglas bajo aprobación) |
| Viabilidad técnica | 20 | **16** | 172 pruebas, concurrencia, fallo cerrado, auditoría | Probar migración y integración reales |
| Viabilidad de implementación | 20 | **12** | MCP/OAuth reales por diseño, demo sin dependencias | Dominio autorizado, sandbox de Belo, piloto |
| Presentación | 10 | **8** | Tres pantallas, demo de menos de 2 minutos, diagramas con datos reales | Video con pago real |
| **Total** | 100 | **74** | | |

## 6. Cómo reproducir

```powershell
npx --yes pnpm@9.15.9 install --frozen-lockfile
npx vitest run; npx eslint; npx tsc --noEmit; npx next build
$env:SESSION_SECRET="cualquier-valor-largo"; $env:NEXT_PUBLIC_APP_URL="http://localhost:3000"
npx next dev        # sin Supabase usa el almacén en memoria; abrir y pulsar "Explorar demo"
```
Guion en `docs/DEMO.md`.

## 7. Segunda ronda: mejoras al alcance del equipo de desarrollo

Se implementaron las mejoras 5 y 6 del plan. Las 1 a 4 dependen de una cuenta Belo real, de Belo o de un piloto y siguen pendientes.

| Mejora | Qué hace | Evidencia |
|---|---|---|
| Señales proactivas | Avisos calculados con datos reales: presupuesto al 80 % o agotado, nómina que no cabe en el disponible, día de pago a 5 días o menos con pagos sin enviar (hora de Lima), ingreso de 2× o más la mediana de los anteriores. Se muestran en Caja y el resumen del chat incluye la más grave. | `lib/agent/insights.ts`; `tests/insights.test.ts` |
| Sugerencias de regla con aprobación | Si un pago queda bloqueado solo por el presupuesto y el dinero disponible sí lo cubre, el agente propone subir el tope lo justo. El motor comprueba que con ese cambio el pago pasaría. No cambia nada hasta que lo apruebas; el servidor recalcula la sugerencia y rechaza ids viejos o valores enviados por el cliente. Aceptar crea una versión de reglas auditada; descartar no la vuelve a mostrar. | `computeSuggestions`, `decideSuggestion`, `app/api/rules/suggestion`; recorrido en navegador verificado |
| Postgres real | Las tres migraciones se ejecutan en PGlite (motor Postgres en WASM): índice único parcial de nómina, UPDATE condicional (H1, H6), auditoría de solo inserción, cascada al borrar un usuario con el trigger activo, unicidad de propuestas. | `tests/migrations.pg.test.ts` (8 pruebas) |
| Límite de solicitudes compartido | Eventos en `rate_events` (migración 0003) contados por ventana; si la base falla, cae a memoria. No es atómico en el borde; protege contra abuso, no dinero. | `lib/security/guard.ts`; `tests/platform.test.ts` |
| Limpieza de demos | Cron diario (`/api/cron/cleanup-demo`, con `CRON_SECRET`) borra escenarios demo de más de 24 h y todo lo suyo; nunca cuentas reales. | `lib/demo/cleanup.ts`, `vercel.json`; `tests/platform.test.ts` |
| Envío en dos pasos | Un pago autorizado que no llegó a enviarse (corte de conexión) se puede enviar después con «Enviar a Belo». Repite todas las comprobaciones y nunca envía dos veces. | `app/api/payments/[id]/confirm`; `tests/platform.test.ts` |

Cambio en la demo: el presupuesto mensual pasó de 2.500 a 2.000 USDT para que el bloqueo y la sugerencia aparezcan en el recorrido natural. Una prueba ajustó su aritmética por eso (2.000 − 1.800 = 200).

**Resultado:** 21 archivos, **204 pruebas aprobadas**, 0 fallidas. `eslint`, `tsc` y `next build` sin errores. Recorrido en Chrome headless del flujo bloqueo → sugerencia → aprobación → pago preparado, sin errores de consola.

### Estimación actualizada

| Criterio | Antes | Ahora | Motivo |
|---|---:|---:|---|
| Impacto | 24 | 24 | Sigue faltando el pago real |
| Innovación | 14 | 17 | Agente proactivo con avisos y cambios de regla bajo aprobación |
| Viabilidad técnica | 16 | 18 | Migraciones probadas en Postgres, límite compartido, recuperación de envíos |
| Viabilidad de implementación | 12 | 13 | Limpieza automática de demos; lo demás depende de Belo |
| Presentación | 8 | 8 | Falta video con pago real |
| **Total** | **74** | **80** | |

Lo que falta para 100 ya no depende del código: pago real grabado (+8), dominio y entorno de pruebas de Belo (+5), piloto con una agencia (+3), migraciones aplicadas en el Supabase real (+2), video (+2).
