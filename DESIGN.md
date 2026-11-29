---
name: Reparto
description: Tesorería para agencias sobre Belo — clara, humana, violeta institucional
colors:
  primary: "#5b1bcc"
  primary-ink: "#4a13a8"
  primary-tint: "#f6f1fe"
  primary-line: "#dcccf7"
  accent-mint: "#12f5ae"
  ink: "#14161a"
  muted-ink: "#5b616b"
  background: "#f4f5f7"
  card: "#ffffff"
  line: "#e3e6ea"
  warn: "#b45309"
  danger: "#b42318"
  ok: "#0f7a55"
  ok-soft: "#ecfdf3"
  ok-ink: "#0b5c40"
  danger-soft: "#fef3f2"
  danger-ink: "#912018"
  neutral-soft: "#eef0f3"
  neutral-ink: "#3d434c"
  skeleton: "#e9ecf0"
typography:
  body:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: normal
  display:
    fontFamily: "Space Grotesk, Inter, sans-serif"
    fontSize: "clamp(2.75rem, 7vw, 4rem)"
    fontWeight: 600
    lineHeight: 0.92
    letterSpacing: "-0.04em"
  lede:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 400
    lineHeight: 1.55
    letterSpacing: normal
rounded:
  skeleton: "6px"
  control-sm: "10px"
  control: "12px"
  bubble: "14px"
  card: "16px"
  chip: "999px"
spacing:
  section: "1.5rem"
  stack: "2rem"
  page-x: "1.5rem"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "#ffffff"
    rounded: "{rounded.control}"
    padding: "0 1.125rem"
    height: "2.75rem"
  button-primary-hover:
    backgroundColor: "{colors.primary-ink}"
    textColor: "#ffffff"
    rounded: "{rounded.control}"
---

## Overview

Interfaz **Operate**: prioriza lectura rápida, jerarquía clara y confianza bancaria sin parecer el producto Belo. Fondo gris frío (`#F4F5F7`), superficies blancas elevadas y acento violeta `#5B1BCC`. Mint `#12F5AE` solo como detalle gráfico (logo), no como texto sobre blanco. Sin degradados decorativos ni sombras pesadas.

## Colors

- **Primary violet** para acciones y foco.
- **Ink / muted** para texto y secundarios.
- **primary-tint / primary-line** para avisos informativos (no error).
- **warn / danger / ok** para estados de pago y permisos. Cada tono tiene par `*-soft` (fondo) + `*-ink` (texto) para `.notice` y `.status-pill`; neutral para estados sin juicio.
- Mapeo de estados en `lib/engine/payment-labels.ts` (`paymentStateTone`, `txStatusTone`): nunca colorear a mano en componentes.

## Typography

- **Inter** cuerpo y UI.
- **Space Grotesk** títulos de marca cuando no hay logo visible.
- Dinero con `tabular-nums` (clase `.money`).
- `.page-lede` para párrafos introductorios (max ~42rem, muted).

## Layout

- App shell: sidebar + contenido; en móvil el menú se apila.
- Espaciado con tokens `--space-*`; páginas usan `.page-stack`, `.page-header`.
- Bienvenida: grid 2 columnas en desktop (marca + panel de acción), 1 columna en &lt; md.
- Contenedores principales `max-w-3xl`–`max-w-5xl` según pantalla.

## Elevation & Depth

- Tarjetas: borde `line` + sombra suave (`--elevate`, `--elevate-sm`).
- Paneles de acción (login): `rounded-2xl`, sombra ligera en dos capas, sin glass.

## Shapes

- Controles: 12px radius.
- Tarjetas/surfaces: 16px.
- Chips: pill.

## Components

- `btn-primary` / `btn-secondary`, `chip`, `field` + `field-input`.
- `btn-sm` (36px) y `btn-quiet-warn` / `btn-quiet-danger` para acciones secundarias dentro de filas (excepciones de pago).
- `field-textarea`, `field-hint` (ayuda bajo el campo, ligada con `aria-describedby`).
- `.notice` + `data-tone` (info por defecto, warn, danger, ok) con ícono lucide a 16px; errores en 3 partes: si se movió dinero, causa, qué hacer.
- `.status-pill` + `data-tone`: punto + texto, siempre en español (nunca códigos crudos).
- `.stat-grid` para métricas compactas (celdas separadas por 1px), no tarjetas hero.
- `.section-title` (Inter 16/600) para h2 dentro de páginas; Space Grotesk solo en h1.
- `.skeleton` para cargas; respeta `prefers-reduced-motion`.
- Botones en carga: texto en gerundio ("Guardando…") + `aria-busy`.
- `LogoSlot`: logo PNG/SVG; placeholder punteado violeta si falta asset.
- `Surface` patterns: `.surface`, `.surface-quiet`, `.surface-raise`.

## Do's and Don'ts

- **Do** mantener fondo `#F4F5F7` en toda la app.
- **Do** usar Belo solo en copy de integración, no como logo del producto.
- **Don't** usar mint como color de texto sobre blanco.
- **Don't** gradient text, eyebrows sobre títulos, o bordes laterales gruesos en alertas.
- **Don't** inventar nombre de producto en UI si hay logo (usar `sr-only` para accesibilidad).