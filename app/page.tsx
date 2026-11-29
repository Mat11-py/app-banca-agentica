import Link from "next/link";
import { headers } from "next/headers";
import { LogoSlot } from "@/components/LogoSlot";
import { BeloConnectHelp } from "@/components/BeloConnectHelp";
import { BRAND } from "@/lib/brand";
import { resolveLogoSrc } from "@/lib/brand-logo";
import { getSession } from "@/lib/session";

const ERRORS: Record<string, { title: string; body: string }> = {
  belo_redirect_host: {
    title: "Belo aún no habilita este dominio",
    body: "El inicio de sesión con Belo solo funciona en localhost por ahora. Puedes explorar la demo ahora mismo. No se movió dinero.",
  },
  belo_callback: {
    title: "No pudimos terminar de vincular tu cuenta",
    body: "No se movió dinero. Vuelve a conectar con Belo.",
  },
  belo_denied: {
    title: "No diste permiso en Belo",
    body: "No se movió dinero. Puedes volver a intentarlo o explorar la demo.",
  },
};

export default async function WelcomePage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const params = await searchParams;
  const host = (await headers()).get("host") ?? "";
  const isLocal = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
  const logoSrc = resolveLogoSrc();
  const hasSession = Boolean(await getSession());
  const error = params.error
    ? (ERRORS[params.error] ?? {
        title: "No pudimos conectar tu cuenta",
        body: "No se movió dinero. Prueba de nuevo o explora la demo.",
      })
    : null;

  return (
    <main className="relative mx-auto flex min-h-full w-full max-w-3xl flex-col px-6 py-8 sm:px-8 sm:py-12">
      <div className="flex items-start justify-end">
        <BeloConnectHelp />
      </div>

      <div className="flex flex-1 flex-col justify-center gap-10 py-12">
        <div className="rise-in flex flex-col gap-5">
          {logoSrc ? (
            <>
              <LogoSlot logoSrc={logoSrc} size="hero" className="max-w-xs" />
              <h1 className="sr-only">{BRAND.name}</h1>
            </>
          ) : (
            <h1 className="font-display text-[clamp(3rem,9vw,4.75rem)] font-semibold leading-[0.92] tracking-[-0.045em] text-ink">
              {BRAND.name}
            </h1>
          )}
          <p className="max-w-xl text-lg leading-snug text-muted-foreground sm:text-xl">
            Organiza los ingresos de tu agencia, prepara tus pagos y protege tu
            dinero con reglas y aprobación humana.
          </p>
        </div>

        {error ? (
          <div role="alert" className="notice max-w-xl" data-tone="warn">
            <div>
              <p className="font-medium">{error.title}</p>
              <p className="mt-1">{error.body}</p>
            </div>
          </div>
        ) : null}

        <div className="rise-in flex max-w-xl flex-col gap-3 sm:flex-row" style={{ animationDelay: "80ms" }}>
          <form action="/api/demo/start" method="post" className="flex-1">
            <button type="submit" className="btn-primary h-12 w-full text-[0.9375rem]">
              Explorar demo
            </button>
          </form>
          <a href="/api/belo/login" className="btn-secondary h-12 flex-1 text-[0.9375rem]">
            Conectar con Belo
          </a>
        </div>
        <p className="-mt-6 max-w-xl text-sm text-muted-foreground">
          La demo no necesita cuenta ni credenciales: usa un escenario sintético
          y todos los movimientos son simulados.
          {!isLocal ? " Conectar con Belo hoy solo funciona desde localhost." : ""}
        </p>
        {hasSession ? (
          <Link href="/caja" className="link-quiet -mt-4 w-fit">
            Continuar con tu sesión →
          </Link>
        ) : null}
      </div>

      <p className="text-xs text-muted-foreground">
        Ingresos → Distribución → Reglas → Pagos → Aprobación → Resultado. Nada
        se envía sin tu autorización.
      </p>
    </main>
  );
}
