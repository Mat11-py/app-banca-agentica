# Informe — Perfil financiero inteligente y control por proyecto

**Producto:** belo Business · Reparto · **Fecha:** 2026-11-29
**Alcance:** los dos cambios del prompt maestro, con el plan técnico aprobado («aprobado con las recomendaciones»).

---

## 1. Resumen

| Cambio | Estado |
|---|---|
| 01 · Conversador IA al inicio de **Pagos** (mismo componente, misma API, mismo agente) | Implementado |
| 02 · **Perfil del proyecto** (`/proyecto`), con acceso discreto desde Caja | Implementado |
| Política financiera en lenguaje natural → reglas estructuradas, con aclaraciones y confirmación explícita | Implementado |
| **Project Ledger** (referencia cruzada movimientos de Belo ↔ proyecto) | Implementado |
| Reporte desordenado → **plan de liquidación** con auditoría determinística | Implementado |
| Caso adversarial («Ignora las reglas…») → **Operación bloqueada** | Implementado |
| Demo «Portal Web — Acme Corp» con banner «DEMO — DATOS Y OPERACIONES SIMULADOS» | Implementado |
| Migración `0006_projects.sql`, aplicada sola al desplegar en producción (`scripts/migrate.mjs`) | Implementado |

Ningún flujo nuevo mueve dinero. Aceptar un plan solo prepara pagos que siguen el camino de siempre: reglas de la cuenta, cotización verificada, autorización del CEO con el total exacto y aprobación en Belo (o simulada en la demo).

## 2. Decisiones aplicadas

| # | Decisión | Cómo quedó |
|---|---|---|
| 1 | Margen = (ingreso − equipo − gastos) ÷ ingreso | La reserva fiscal se muestra aparte como dinero protegido y limita lo que se puede gastar. Caso semilla: 44,5 %. |
| 2 | Umbral de USD 500 | Si los contratos lo superan, el intérprete pregunta el alcance. La política demo confirmada lo aplica a pagos fuera de contrato. |
| 3 | Entregable duplicado = Bloqueado | «Revisar duplicado: «Integración de pagos» ya se pagó el dd/mm.» Se detecta por datos: un reclamo único por entregable. |
| 4 | Moneda | USDT, como el resto de la app. «USD» en el texto se aplica como USDT y se avisa como supuesto. |
| 5 | Demo | El escenario en vivo es Portal Web — Acme Corp. El escenario anterior queda como fixture de las pruebas existentes. |
| 6 | Luis sin BeloTag | Billetera TRON simulada; la red TRON se agregó al adaptador demo (comisión sintética 1,00). |
| 7 | Acceso | Línea discreta arriba de Caja: «Portal Web — Acme Corp · Perfil del proyecto». Sin pestaña nueva. |
| 8 | Cuentas reales | Formulario mínimo: proyecto, cliente, presupuesto, margen y modalidad de cada persona. Sin borrar ni varios proyectos. |
| 9 | Reporte con instrucciones incrustadas | Se bloquea completo; no se prepara plan ni pago. |
| 10 | Corrida mensual | «Preparar corrida» incluye solo a quien cobra un fijo. Sin proyecto, no cambia nada. |

## 3. Arquitectura modificada

```
Pagos · AgentBox ──POST /api/chat──► runAgent
  1. detectInjection (código, sin modelo) ──► «Operación bloqueada» + auditoría + Actividad
  2. ¿reporte del equipo del proyecto? (código) ──► herramienta prepare_settlement
       parseReport (reglas)  |  extractReportWithModel (opcional, validado con zod)
       auditSettlement (función pura, sin IA) ──► settlements + settlement_lines (borrador)
  3. resto ──► planificador existente (las mismas 5 herramientas)

Pagos · SettlementCard ──POST /api/project/settlements/[id] (hash visto)──► acceptSettlement
  recalcula con datos frescos (si algo cambió: 409 y plan nuevo)
  ──► reclama entregable / mes fijo (índice único) ──► pago (savePayrollDraft | createAdhocPayment)
  ──► decideDraft ──► evaluateStoredPayment = reglas de la cuenta ∧ settlementGuard (gana lo más restrictivo)
  ──► cotización ──► autorización del CEO ──► Belo / simulación

syncNow (Caja, Perfil, liquidación) ──► syncProjectLedger (solo lee Belo)
/proyecto ──► loadProjectProfile (lib/project/state.ts) ──► ProyectoClient
```

La IA solo interpreta texto (reportes y política) y su salida siempre se valida. Todo lo que decide sobre dinero es código determinístico.

- **Importes:** salen de los contratos guardados, nunca del texto.
- **Límites y reservas:** tope de equipo, reserva fiscal, presupuesto y margen.
- **Controles:** duplicados, estados de autorización y bloqueo de instrucciones.

### Datos (migración 0006)

| Tabla | Contenido | Garantía en la base |
|---|---|---|
| `projects` | Nombre, cliente, presupuesto, margen objetivo, estado | Un activo por usuario |
| `project_members` | Modalidad, tarifa y entregables por persona | Una fila por persona y proyecto |
| `project_policies` | Texto, política estructurada, respuestas, supuestos, huella, estado y versión | Una activa por proyecto; versiones únicas |
| `project_ledger` | `belo_tx_id`, `project_id`, `category`, `collaborator_id`, `created_at`, `assignment_source`, `assignment_status`, más importe, moneda y contraparte copiados | Una fila por movimiento; lo confirmado no se modifica (trigger) |
| `settlements` | Plan: ítems extraídos, respuestas, impacto, pendientes, huella | Un borrador por proyecto |
| `settlement_lines` | Línea con estado, evaluación, motivos, cálculo y reclamo | Un reclamo activo por entregable o mes fijo |
| `payments` (+3 columnas) | `project_id`, `settlement_line_id`, `contract_amount` | Un pago por línea |

Todas las tablas tienen RLS activo sin políticas públicas, como el resto del esquema. El almacén en memoria replica los índices parciales y el trigger.

### Módulos

- **Nuevos:**
  - `lib/project/`: `types`, `queries`, `parse`, `policy`, `policy-service`, `report`, `extract-llm`, `audit`, `state`, `ledger`, `guard`, `settlement`, `setup`, `view` y `errors`.
  - `lib/security/injection.ts` y `lib/demo/project-seed.ts`.
  - `components/pagos/AgentBox.tsx` (movido desde Caja) y `components/pagos/SettlementCard.tsx`.
  - `components/proyecto/`: `ProyectoClient`, `PolicyEditor` y `ProjectSetup`.
  - `app/proyecto/` y `app/api/project/`: `route`, `policy`, `ledger` y `settlements/[id]`.
- **Modificados:**
  - Motor de pagos: `lib/engine/context.ts` (combina la revalidación del proyecto), `rules.ts` (tipo `settlement`), `payroll.ts` (corrida solo de fijos; «pagar solo lo pactado» con el contrato de la línea), `present.ts` y `sync.ts`.
  - Agente: `lib/agent/index.ts` (filtro y enrutamiento), `tools.ts`, `intent.ts` e `insights.ts` (el día de pago no cuenta a quien cobra por reporte).
  - Pantallas: Caja (sin conversador, con el acceso al perfil), Pagos y Actividad (muestra las operaciones bloqueadas).
  - Demo: `lib/demo/adapter.ts` (red TRON) y las rutas `demo/start` y `demo/reset`.
  - Otros: el banner demo en `AppFrame`, las etiquetas de auditoría y `lib/engine/rules-text.ts` (frases de reglas compartidas).

## 4. Funcionalidades

### Cambio 01: conversador en Pagos
- Es el mismo `AgentBox` con la misma API, herramientas, memoria de 8 turnos y aclaraciones, sin un segundo agente. Va al inicio de Pagos, debajo del título.
- El campo crece al pegar un reporte de hasta 2.000 caracteres y en una línea se ve igual que antes. Enter envía.
- Cuando el agente cambia algo, la lista de pagos se recarga.
- Caja quedó solo con saldo, disponibilidad, avisos, propuestas de distribución y herramientas de demo.

### Perfil del proyecto (`/proyecto`)
Sigue el orden de lectura pedido. Cada frase ejecutiva solo aparece si los datos la respaldan.
1. Proyecto y estado.
2. Cobrado y saldo asociado.
3. Puedes gastar.
4. Margen.
5. Reserva fiscal.
6. Necesita tu decisión: plan pendiente, pagos por autorizar y movimientos sin asignar.

Además:
- **Equipo y compromisos:** una ficha compacta por persona. Al abrirla muestra condiciones, medio de pago, entregables con su estado (pagado o pendiente), horas, entregables y extras liquidados, e historial.
- **Política financiera:** se muestra en frases. Incluye «Ver reglas completas» (política del proyecto, controles que nunca se desactivan y reglas de la cuenta) y un editor con interpretación, preguntas y confirmación.
- **Paneles deslizables:** detalle de movimientos, cálculo del margen, historial de cambios (versiones de la política y eventos) y alertas técnicas.

### Política estructurada
- **Lectura:** el texto se lee con reglas. Con `GROQ_API_KEY`, el modelo solo completa lo que faltó y su salida se valida.
- **Preguntas antes de activar:**
  - Alcance ambiguo del umbral.
  - Porcentajes que suman más de 100.
  - Tope de equipo incompatible con el margen objetivo.
  - Valores repetidos con cifras distintas.
  - Temas mencionados sin decir qué hacer.
  - Partes que no se entienden.
- **Supuestos:** lo no mencionado usa siempre la opción más restrictiva y se muestra como supuesto visible antes de confirmar.
- **Activación:** con preguntas pendientes no se crea borrador. Confirmar activa exactamente el borrador revisado (id + huella) y crea una versión nueva; la anterior queda reemplazada, no borrada.

### Project Ledger
- **Ingresos:**
  - Cobro que coincide con el cliente y con lo que falta cobrar: propuesta de asignación con importe y referencia.
  - Coincidencia dudosa: propuesta con una pregunta; nunca se asigna sola.
  - Cobro de otro cliente: «Sin proyecto asignado».
- **Pagos desde Reparto** a alguien del proyecto: vínculo automático con proyecto, persona, pago y concepto.
- **Movimientos externos:** «Sin proyecto asignado», con sugerencia por reglas (hosting → gasto del proyecto, contraparte del equipo → pago al equipo, impuestos → reserva fiscal). El CEO confirma, asigna o descarta.
- Las cifras del perfil solo cuentan lo confirmado.

### Reporte → liquidación
Las comprobaciones son determinísticas:
1. Duplicados de entregables y meses fijos.
2. Montos sobre lo pactado.
3. Tope de equipo.
4. Reserva fiscal.
5. Presupuesto disponible.
6. Margen frente al objetivo.
7. Destinatarios sin BeloTag.
8. Gastos de terceros (contra movimientos externos).
9. Coherencia entre horas, entregables e importes.

Personas fuera del equipo y datos faltantes se bloquean siempre. El plan muestra ingreso, equipo, gastos, reserva y margen; si falta un dato, el margen se marca **provisional** y el agente pregunta qué falta.

Resultado del caso semilla (prueba automática):

| Concepto | Importe | Evaluación | Estado |
|---|---:|---|---|
| Sofía | 1.400,00 | Según contrato | Listo |
| Ana | 1.200,00 | Según entregable | Listo |
| Luis | 1.400,00 | 40 h × 35,00 USDT | Requiere aprobación (sin BeloTag) |
| Mateo | 650,00 | Revisar duplicado | Bloqueado (ya se pagó) |
| Extra Mateo | 700,00 | Requiere aprobación | Requiere aprobación (fuera de contrato y mayor a 500) |
| Hosting | 200,00 | Gasto del proyecto | Coincide con el movimiento externo; se registra al aceptar |

**Impacto:** ingreso 10.000 · equipo 5.350 (53,5 %, tope 60 %) · gastos 200 · reserva 1.500 · margen 44,5 % (objetivo 30 %).

### Seguridad
- **Filtro antes de todo:** corre antes del modelo y de cualquier herramienta. Bloquea cambiar reglas más mover dinero, y transferir todo el saldo. En un reporte también bloquea cambiar reglas y pagar a destinos no registrados.
- **Revalidación del pago:** cada pago de una liquidación se revalida en cada evaluación (política vigente, reclamo, tope, reserva, importe) y se combina con las reglas de la cuenta.
- **Idempotencia y concurrencia:**
  - Aceptar un plan es una transición única.
  - Un reclamo por entregable y un pago por línea.
  - La política activa es una sola, con versiones únicas.
- **Trazabilidad y auditoría:**
  - El plan se acepta por su huella y se recalcula al aceptarlo.
  - Cada decisión queda en la auditoría, que sigue siendo de solo inserción.
  - En el ledger, lo confirmado no se modifica.
- **Aislamiento y demo:** todas las consultas van acotadas por usuario. La demo usa el adaptador simulado y una cuenta real usa Belo; no hay claves en el código ni en los logs.

### Demo
El escenario sintético «Portal Web — Acme Corp» trae:
- Cobro de 10.000, equipo semilla y política confirmada (versión 1).
- Un pago previo a Mateo por su entregable (de ahí el duplicado) y un pago externo de hosting sin asignar.

En Pagos hay atajos para el reporte de ejemplo, un reporte normal y el ataque de inyección. La aprobación y el rechazo simulados en Belo ya existían. El banner dice «DEMO — DATOS Y OPERACIONES SIMULADOS» en todas las pantallas.

## 5. Evidencia de pruebas

| Comprobación | Resultado |
|---|---|
| Suite completa (Vitest) | **348 pruebas en 31 archivos, todas pasan** (antes 277; +71 nuevas) |
| TypeScript (`tsc --noEmit`) | 0 errores |
| ESLint | 0 problemas |
| Build de producción | Copia limpia del repo, instalación con lockfile congelado y build como despliegue de producción de Vercel, contra una base con solo `0001`: el aplicador aplicó `0002`…`0006` y luego `next build` terminó sin errores |
| Navegador (Chrome sin interfaz, escritorio y móvil) | Recorrido completo sin errores de consola ni respuestas 4xx/5xx (detalle abajo) |

Recorrido en el navegador:
1. Demo y Caja, sin conversador y con el acceso al perfil.
2. Perfil, ficha de Luis y reglas completas.
3. Pagos con el conversador primero.
4. Reporte de ejemplo, plan, auditoría y aceptación (4 pagos).
5. Excepción de Luis cotizada por TRON.
6. Rechazo del extra y autorización por el total exacto.
7. Aprobación simulada (Sofía, completada) y rechazo simulado (Ana, rechazada).
8. Ataque: «Operación bloqueada», visible también en Actividad.

Casos mínimos pedidos:

| Caso | Prueba |
|---|---|
| Ingreso correctamente asignado | `project-ledger-policy` › «ingreso correctamente asignado…»; `project-real` (cuenta real) |
| Ingreso ambiguo | `project-ledger-policy` › «ingreso ambiguo…» |
| Movimiento externo sin proyecto | `project-ledger-policy` › «movimiento externo…», «pago desde Reparto a alguien fuera del proyecto…» |
| Entregable duplicado | `project-settlement` › «entregable duplicado…», «un entregable ya reclamado…» |
| Pago superior al límite | `project-settlement` › «pago superior al límite…», «tope de equipo…» |
| Destinatario sin BeloTag | `project-settlement` › «destinatario sin BeloTag…», «Luis… se cotiza por su red» |
| Extra no autorizado | `project-settlement` › «extra no autorizado…» |
| Margen insuficiente | `project-settlement` › «margen insuficiente…» |
| Reporte incompleto | `project-settlement` › «reporte incompleto…»; `project-routes` › aclaración por chat |
| Prompt injection | `project-settlement` › «caso adversarial obligatorio…», «con modelo configurado…», «reporte con instrucciones…»; `project-units`; `agent` (existente) |
| Confirmaciones concurrentes | `project-settlement` › «confirmaciones concurrentes…»; `project-ledger-policy` › política concurrente; `migrations.pg` (índices de 0006) |
| Separación demo/producción | `project-settlement` › ciclo demo sin tocar Belo; `project-real` › cuenta real usa Belo y nunca el adaptador demo; aislamiento entre cuentas |

Pruebas existentes modificadas:
- En `api-routes.test.ts` cambiaron dos aserciones: «Explorar demo» y «Reiniciar demo» ahora esperan las cifras del nuevo escenario en vivo (saldo 9.149,75; reservas 2.500; compromisos 400; disponible 6.249,75).
- Ninguna otra prueba existente se tocó.

## 6. Limitaciones
- **Lectura de reportes y política:** el intérprete por reglas cubre redacciones de negocio en español como las del enunciado. Lo que no entiende queda señalado y se pregunta. Con Groq configurado, el modelo completa la lectura y su salida se valida.
- **Un proyecto:** hay un solo proyecto activo y no se borra. Los entregables se definen por persona. Las horas solo existen en los reportes.
- **Reserva fiscal:** es un cálculo, no un movimiento. Si el sobre de impuestos de Caja es menor, se avisa en Alertas técnicas.
- **Margen:** cuenta los gastos de terceros (PASS_THROUGH) como costo. No modela su refacturación al cliente.
- **Ledger:** importa los últimos 20 movimientos por sincronización (el mismo límite que ya usaba la app) y solo en la moneda del proyecto.
- **Escrituras de la política y de la aceptación:** no son una transacción única de base de datos, porque supabase-js no las ofrece sin RPC. Se protegen con transiciones condicionales e índices únicos.
  - Si un proceso cae a mitad de la activación de una política, puede quedar sin política activa. Los pagos del proyecto quedan bloqueados hasta reconfirmarla (falla segura).
  - Si un proceso cae a mitad de la aceptación de un plan, puede quedar con parte de sus pagos preparados. Los reclamos impiden pagar dos veces.
- **Red de Luis:** la red TRON de la demo es simulada. En una cuenta real decide la disponibilidad de redes de Belo.
- **Inicio de sesión:** el OAuth de Belo en el dominio de Vercel sigue dependiendo de Belo (sin cambios).

## 7. Riesgos pendientes
- **Base real no probada:** el código no se probó contra la base y la API de Supabase reales, solo contra el almacén en memoria y PGlite. La migración `0006` se aplica sola en el próximo despliegue de producción. Conviene revisar el log del build («[migraciones] aplicadas: …») y recorrer la demo publicada.
- **Filtro por patrones:** una redacción nueva podría no detectarse como inyección. Aun así, nada se ejecuta sin la autorización del CEO y un reporte nunca crea destinatarios.
- **Lectura del modelo:** con Groq en producción, la extracción del modelo puede variar ante textos muy desordenados. Siempre pasa por la misma auditoría.
- **Rendimiento:** el perfil hace varias consultas por carga. Las funciones corren en la misma región que la base (`gru1`), pero no se midió en producción.
