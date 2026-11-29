# INFORME DE IMPLEMENTACIÓN — PESTAÑA «LIQUIDEZ»

**REPARTO · Hackathon 30X — BELO: Banca Agéntica**

Todo lo marcado como verificado se ejecutó en esta sesión. Nada se probó contra la cuenta real de Belo ni contra el Supabase real.

## 1. Qué se implementó

Una cuarta pestaña, **Liquidez**, con el mismo marco, tipografía, colores, botones, paneles deslizables y animaciones que Caja, Pagos y Actividad. No se crearon estilos nuevos: se reutilizaron `surface-raise`, `status-pill`, `notice`, `bar`, `legend`, `link-quiet`, `btn-primary` y `Sheet`.

La pantalla tiene solo dos bloques. Facturas, reglas, propuestas, rendimientos, comisiones y diagramas viven en paneles.

| Bloque | Muestra | Paneles |
|---|---|---|
| Cobertura FX | Exposición pendiente, próximo vencimiento, importe por convertir, cotización actual, estado de cobertura. Si hay propuesta: «La cotización cumple tus condiciones» y **Revisar y aprobar conversión**. | Conversión propuesta, Facturas, Reglas FX, Cómo funciona |
| Rendimiento de caja | Excedente potencial a 7 días, barra comprometido/reservas/protegido/excedente, fondos generando rendimiento, próxima necesidad. Botón **Excedente potencialmente disponible**. | Propuesta de liquidez, Reglas de liquidez, Cómo funciona |

## 2. Qué es real en Belo y qué no (verificado en `docs/belo-tools.json`)

| Capacidad | Herramienta real | Uso en Reparto |
|---|---|---|
| Cotizar conversión | `belo_preview_swap` (`pairCode`, `quoteAmount`, `quoteCurrency`, `type`) | **Implementado.** Se cotiza el importe exacto de la factura en moneda local, vendiendo USDT/USDC. |
| Ejecutar conversión | `belo_confirm_swap` (`transactionId`) → `awaiting_approval` → `belo_get_transaction` | **Implementado** solo desde `lib/engine/executor.ts`, tras aprobación humana. Belo pide además su propia aprobación. |
| Referencia y spread | API pública `https://api.belo.app/public/price` (pares `USDT/PERt`, `USDT/ARGt`, `USDT/BRAt`…) | **Implementado.** Decide qué monedas son operables y el spread de referencia. |
| Tasa de rendimiento | `belo_get_balances`: campo `yield.rate` por moneda | **Solo lectura.** Si USDT trae `yield`, el saldo ya rinde y sigue disponible. |
| Bóvedas | `belo_list_vaults` / `belo_get_vault` | **Solo lectura.** El catálogo dice: «Read-only: this server cannot move money into or out of a vault». |
| Asignar o rescatar fondos | No existe ninguna herramienta | **No implementado en producción.** Solo en la demo, simulado. La pantalla lo dice explícitamente. |

La documentación de staging (`b2b.stgbelo.app/docs`) respondió **403**. `belo.app/agentic` confirma `account.yields` («Recibir rendimientos») y `exchange.fx`, pero no documenta parámetros. No se inventó nada fuera del catálogo.

**Decisión de diseño que conviene saber:** el pedido dice «conversiones a USDT/USDC», pero para pagar una factura en soles hacen falta soles. La conversión es de USDT/USDC a moneda local. «Moneda de destino USDT o USDC» se implementó como «Pagar la conversión con USDT o USDC», que es la preferencia del usuario.

## 3. Cómo decide el motor (sin predicciones)

**Cobertura FX** (`lib/liquidity/fx.ts`, funciones puras):
1. Lo que falta cubrir = importe de la factura − saldo en moneda local asignado por fecha de vencimiento.
2. La factura se vigila desde N días antes del vencimiento (regla «vigilar desde»).
3. Sin regla, sin par publicado por Belo o sin referencia legible: no se prepara nada.
4. Si el spread de referencia supera el máximo configurado, no se convierte.
5. Si la referencia alcanza el tipo de cambio objetivo, se prepara la conversión. Desde la **fecha límite** se prioriza cubrir la factura aunque no llegue al objetivo, y se avisa.
6. Al cotizar, se verifica la respuesta de Belo: id, vencimiento y ambas patas, que deben ser inequívocas. El importe recibido debe ser exactamente el de la factura. Si falta algo, la cotización se descarta (falla cerrada).
7. Se vuelve a aplicar la regla con el **tipo de cambio efectivo** de la cotización real, comisión incluida, no con la referencia. También se comprueba el tope por factura y que haya **saldo libre en Caja** (no comprometido).

**Excedente a 7 días** (`lib/liquidity/surplus.ts`):

> excedente = saldo − compromisos del horizonte − reservas − saldo protegido

- **Compromisos:** fijos de Caja, pagos y conversiones preparados o en curso, nómina con día de pago dentro del horizonte, y facturas en moneda local del horizonte (a la cotización obtenida o a la referencia).
- **Reservas:** sobres de impuestos y operación, más lo que tus reglas reservarían de ingresos aún sin distribuir.
- **Protegido:** saldo mínimo más reserva de emergencia.
- **Elegible:** el excedente limitado por el tope de la regla, descontando lo que ya está invertido.
- Si falta un dato (saldo, o el costo de una factura), no se calcula nada.

**Rescate** (`planRescue`): informa «disponible no antes de» según el plazo **máximo confirmado** del proveedor. Si ese plazo más el margen no llega antes de la próxima necesidad, dice que no puede prometer disponibilidad. Si el plazo no está confirmado (bóvedas reales), lo dice y no promete nada.

## 4. Seguridad y control humano

| Garantía | Cómo | Prueba |
|---|---|---|
| La IA no convierte ni mueve fondos | El agente no tiene herramientas de Liquidez de escritura. Solo `executor.ts` importa `beloWrite`. | `demo-isolation`, ESLint |
| Aprobación ligada a la cotización exacta | Hash SHA-256 de id, importes, comisión y vencimiento. Si cambia algo, hay que aprobar de nuevo. | `liquidity.test.ts` |
| Sin cotizaciones vencidas | Se rechaza y se marca `QUOTE_EXPIRED`. Se pide una nueva. | `liquidity.test.ts` |
| Sin duplicados | Índice único parcial: una conversión activa por factura. Vigilar dos veces no duplica. | PGlite y memoria |
| Sin dos conversiones sobre los mismos fondos | Se reclama la aprobación y luego se revisan fondos. Si no alcanzan para ambas, no pasan las dos. | `liquidity.test.ts` |
| Una sola ejecución | Reclamo atómico `USER_APPROVED → CONFIRMING`. | 3 confirmaciones simultáneas → 1 llamada |
| Sin reintentos a ciegas | Error al confirmar → `UNKNOWN`, se consulta `belo_get_transaction`. | `liquidity-real.test.ts` |
| Fondos comprometidos para todos | Una conversión aprobada resta del disponible de Caja: Pagos no puede usar ese dinero. | `liquidity.test.ts` |
| Reglas solo por la persona | Formularios validados con zod. La IA no tiene herramienta para cambiarlas. | `liquidity-routes.test.ts` |
| El cliente no envía importes | Las rutas solo aceptan ids, acción y hash (`strict`). | `liquidity-routes.test.ts` |
| Demo separada | Adaptador simulado propio. El cliente real rechaza a usuarios demo. | `demo-isolation.test.ts` |
| Auditoría | Cada paso: `fx.proposed`, `fx.quoted`, `fx.approved`, `fx.submitted`, `fx.succeeded`/`failed`, `yield.*`. Solo inserción. | Varias |

## 5. Modo demo

Etiqueta permanente **«DEMO — DATOS SIMULADOS»** en Liquidez. Cotizaciones, tasas, comisión y plazos están marcados como sintéticos en cada lugar donde aparecen.

- **Caso A (FX):** factura de 2.000 PEN que vence en 5 días, regla «1 USDT ≥ 3,70 PEN, spread ≤ 3 %». Referencia sintética 3,72/3,80. El agente prepara la cotización por su cuenta: 538,72 USDT con comisión sintética de 1,08 y tipo efectivo 3,7125. Se puede aprobar o rechazar, y simular la aprobación o el rechazo de Belo.
- **Caso B (caja ociosa):** con el escenario existente (5.000 de saldo, nómina de 1.800 mañana, factura, reservas de 1.500, protegido 1.000) el excedente es **0**. Ese es el resultado honesto, y se muestra. Las cifras del pedido (compromisos 2.000, reserva 1.000) no coinciden con el escenario de Caja que ya existía. Forzarlas exigiría ignorar obligaciones. Por eso se agregó «Simular cobro de 6.000 USDT»: el excedente sube a 3.361,28 y lo **elegible es 2.000** por el tope de la regla. La asignación, el rescate (24 h sintéticas, no instantáneo) y «Simular fin del plazo» son simulados.
- **Reiniciar demo** está disponible también en Liquidez.

## 6. Pruebas

| Comando | Resultado |
|---|---|
| `vitest run` | **24 archivos, 257 pruebas aprobadas, 0 fallidas** (204 previas intactas + 53 nuevas) |
| `tsc --noEmit` | Sin errores |
| `eslint` | Sin errores |
| `next build` | Correcto: `/liquidez` y 6 rutas API nuevas |
| Migraciones en Postgres (PGlite) | 0001–0004 aplican. Índices parciales de conversiones y rendimiento, y restricciones CHECK verificados. |
| Chrome headless | Recorrido completo sin errores de consola: propuesta → aprobación → conversión → cobro → propuesta de liquidez → asignación → rescate. Capturas en escritorio y móvil revisadas. |

Escenarios obligatorios:

| Escenario | Resultado | Archivo |
|---|---|---|
| Cotización cumple la regla | Propuesta preparada automáticamente | `liquidity.test.ts` |
| No cumple (referencia o efectiva) | No convierte; si la cotización real queda por debajo, se bloquea | `liquidity.test.ts` |
| Cotización vencida | Se rechaza; se pide nueva | `liquidity.test.ts` |
| Factura próxima a vencer | Se prioriza y se avisa | `liquidity.test.ts` |
| Moneda no soportada | «Belo no ofrece esta conversión» | demo y real |
| Saldo insuficiente | Bloqueo | `liquidity.test.ts` |
| Dinero comprometido | Excluido; excedente 0 en el escenario inicial | `liquidity.test.ts` |
| Pago programado próximo | Nómina del horizonte protegida, sin contarla dos veces | `liquidity.test.ts` |
| Rescate con plazo insuficiente | No promete disponibilidad | `planRescue` |
| API de rendimientos no disponible | Indisponibilidad informada | `liquidity-real.test.ts` |
| Operación rechazada (usuario o Belo) | No ejecuta, la factura sigue pendiente | demo y real |
| Error desconocido | `UNKNOWN`, consulta, sin reintento | `liquidity-real.test.ts` |
| Demo | Nunca abre sesión real ni llama a `confirmSwap` | `demo-isolation.test.ts` |

El spread real publicado hoy para USDT/PERt es 4,8 %. Con un máximo de 3 %, la cuenta real no convertiría, y así está probado.

## 7. Cambios en lo existente

Son aditivos y necesarios:

- **Navegación:** cuarta pestaña. En móvil, las pestañas pasan a una segunda fila; el escritorio no cambia.
- **Etiqueta demo:** `AppFrame` acepta una etiqueta propia para Liquidez. Las demás pantallas no cambian.
- **Caja:** el disponible ahora resta las conversiones aprobadas o en curso. Sin conversiones, las cifras son idénticas (verificado).
- **Sincronización:** `/api/sync` y la carga de Caja también vigilan las facturas FX. Solo cotizan, que no mueve dinero, como máximo una vez cada 10 minutos por factura.
- **Pruebas:** las existentes no se modificaron, salvo que se agregó un caso a `demo-isolation` y dos a `migrations.pg`.

## 8. Limitaciones pendientes

1. **No probado contra Belo real.** Los nombres de campos de la respuesta de `belo_preview_swap` no están documentados. El verificador acepta variantes habituales y, si no reconoce ambas patas, descarta la cotización: no convierte.
2. **Sentido de `type: "SELL"` y `quoteCurrency` en moneda local:** es la lectura más directa del contrato publicado, pero no se confirmó contra la API.
3. **Rendimientos:** Belo no permite que Reparto mueva fondos. En producción solo se consultan tasas y bóvedas. Asignación y rescate existen únicamente en la demo.
4. **Plazos de retiro de bóvedas:** Belo no los informa. Por eso nunca se promete disponibilidad.
5. **Migraciones 0003 y 0004** probadas en PGlite, pendientes de aplicar en el Supabase real.
6. **El chat de Caja** no tiene una herramienta de Liquidez. Las reglas FX se configuran por formulario, no por texto libre.
