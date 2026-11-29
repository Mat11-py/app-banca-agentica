"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { LogoSlot } from "@/components/LogoSlot";
import { ArtControl, ArtFx, ArtLiquidity, ArtPayments } from "@/components/onboarding/illustrations";

const SLIDES = [
  { Art: ArtControl, text: "Organiza tus ingresos y mantén el control de tu dinero" },
  { Art: ArtPayments, text: "Prepara tus pagos con reglas claras y aprobación segura" },
  {
    Art: ArtFx,
    text: "Anticipa tus obligaciones y prepara tus conversiones al mejor tipo de cambio disponible según tus reglas",
  },
  { Art: ArtLiquidity, text: "Identifica tus excedentes sin comprometer el dinero que necesitas" },
] as const;

const SWIPE_PX = 48;

/**
 * Bienvenida visual. El servidor decide si se muestra (sin parpadeo al cargar);
 * completar u omitir la marca como vista en la base.
 */
export function Onboarding({
  context,
  logoSrc,
}: {
  context: "account" | "demo";
  logoSrc: string | null;
}) {
  const [open, setOpen] = useState(true);
  const [index, setIndex] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const startX = useRef<number | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const last = SLIDES.length - 1;

  const go = useCallback((next: number) => setIndex(Math.max(0, Math.min(last, next))), [last]);

  const finish = useCallback(async () => {
    if (leaving) return;
    setLeaving(true);
    try {
      await fetch("/api/onboarding", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
        keepalive: true,
      });
    } catch {
      // Si falla la red, igual se cierra; el servidor lo volverá a ofrecer una vez.
    }
    setOpen(false);
  }, [leaving]);

  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    rootRef.current?.focus();
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  // En móvil las flechas se anclan a la mitad de la ilustración (no tapan el texto).
  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage || !open) return;
    const place = () => {
      const art = stage.querySelector<HTMLElement>('.onb-slide[data-active="true"] .onb-art-wrap');
      if (!art) return;
      const s = stage.getBoundingClientRect();
      const a = art.getBoundingClientRect();
      stage.style.setProperty("--onb-arrow-top", `${a.top - s.top + a.height / 2}px`);
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(stage);
    window.addEventListener("resize", place);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [open, index]);

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "ArrowRight") {
      e.preventDefault();
      go(index + 1);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      go(index - 1);
    } else if (e.key === "Tab" && rootRef.current) {
      const focusable = rootRef.current.querySelectorAll<HTMLElement>("button:not([disabled])");
      if (focusable.length === 0) return;
      const first = focusable[0];
      const end = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        end.focus();
      } else if (!e.shiftKey && document.activeElement === end) {
        e.preventDefault();
        first.focus();
      }
    }
  }

  if (!open) return null;

  return (
    <div
      ref={rootRef}
      className="onb-root"
      data-leaving={leaving}
      role="dialog"
      aria-modal="true"
      aria-roledescription="carrusel"
      aria-label={context === "demo" ? "Bienvenida a la demo de belo Business" : "Bienvenida a belo Business"}
      tabIndex={-1}
      onKeyDown={onKeyDown}
    >
      <header className="onb-top">
        <div className="onb-logo">
          <LogoSlot logoSrc={logoSrc} size="nav" />
        </div>
        <button type="button" className="onb-skip" onClick={() => void finish()} disabled={leaving}>
          Omitir
        </button>
      </header>

      <div
        ref={stageRef}
        className="onb-stage"
        onPointerDown={(e) => {
          startX.current = e.clientX;
        }}
        onPointerUp={(e) => {
          if (startX.current === null) return;
          const dx = e.clientX - startX.current;
          startX.current = null;
          if (dx <= -SWIPE_PX) go(index + 1);
          else if (dx >= SWIPE_PX) go(index - 1);
        }}
        onPointerCancel={() => {
          startX.current = null;
        }}
      >
        <button
          type="button"
          className="onb-arrow"
          data-side="left"
          aria-label="Anterior"
          disabled={index === 0}
          onClick={() => go(index - 1)}
        >
          {"<"}
        </button>

        <div className="onb-viewport">
          <div className="onb-track" style={{ transform: `translateX(-${index * 100}%)` }}>
            {SLIDES.map(({ Art, text }, i) => (
              <section
                key={text}
                className="onb-slide"
                data-active={i === index}
                aria-roledescription="diapositiva"
                aria-label={`${i + 1} de ${SLIDES.length}`}
                aria-hidden={i !== index}
              >
                <div className="onb-art-wrap">
                  <Art />
                </div>
                <p className="onb-text" data-long={text.length > 80}>
                  {text}
                </p>
              </section>
            ))}
          </div>
        </div>

        <button
          type="button"
          className="onb-arrow"
          data-side="right"
          aria-label="Siguiente"
          disabled={index === last}
          onClick={() => go(index + 1)}
        >
          {">"}
        </button>
      </div>

      <footer className="onb-bottom">
        <div className="onb-dots" aria-hidden>
          {SLIDES.map((s, i) => (
            <span key={s.text} data-active={i === index} />
          ))}
        </div>
        <p className="sr-only" aria-live="polite">
          {`Paso ${index + 1} de ${SLIDES.length}`}
        </p>
        <div className="onb-cta">
          {index === last ? (
            <button type="button" className="btn-primary onb-start" onClick={() => void finish()} disabled={leaving}>
              Comenzar
            </button>
          ) : null}
        </div>
        {context === "demo" ? <p className="onb-note">Demo · datos simulados</p> : null}
      </footer>
    </div>
  );
}
