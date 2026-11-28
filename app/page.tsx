import { headers } from "next/headers";
import { LogoSlot } from "@/components/LogoSlot";
import { BeloConnectHelp } from "@/components/BeloConnectHelp";
import { BRAND } from "@/lib/brand";
import { resolveLogoSrc } from "@/lib/brand-logo";

export default async function WelcomePage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const params = await searchParams;
  const error = params.error;
  const host = (await headers()).get("host") ?? "";
  const isLocal = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
  const logoSrc = resolveLogoSrc();
  const hasLogo = Boolean(logoSrc);

  const errorCopy =
    error === "belo_redirect_host"
      ? {
          title: "Belo aún no habilita este dominio",
          body: "El login OAuth en Vercel sigue bloqueado hasta que Belo acepte el redirect de este host. Mientras tanto usa http://localhost:3000 (pnpm dev). No se movió dinero.",
        }
      : error === "belo_callback"
        ? {
            title: "No pudimos terminar de vincular tu cuenta",
            body: "No se movió dinero. Belo respondió, pero la sesión no llegó a cerrarse. Vuelve a entrar con Belo.",
          }
        : error
          ? {
              title: "No pudimos conectar tu cuenta",
              body: isLocal
                ? "No se movió dinero. Prueba de nuevo en un momento."
                : "No se movió dinero. Si estás en el dominio público y falla, usa localhost.",
            }
          : null;

  const brandMark = () =>
    hasLogo ? (
      <>
        <LogoSlot logoSrc={logoSrc} size="hero" className="max-w-sm" />
        <h1 className="sr-only">{BRAND.name}</h1>
      </>
    ) : (
      <h1 className="font-display text-[clamp(2.75rem,7vw,4rem)] font-semibold leading-[0.92] tracking-[-0.04em] text-ink">
        {BRAND.name}
      </h1>
    );

  const alert = () =>
    errorCopy ? (
      <div
        role="alert"
        className="rounded-[12px] border border-warn/35 bg-warn-soft px-4 py-3 text-sm text-warn-ink"
      >
        <p className="font-medium">{errorCopy.title}</p>
        <p className="mt-1.5 leading-relaxed">{errorCopy.body}</p>
      </div>
    ) : null;

  return (
    <main className="relative mx-auto flex min-h-full w-full max-w-5xl flex-col px-6 py-8 sm:px-8 sm:py-12">
      <div className="flex items-start justify-end">
        <BeloConnectHelp />
      </div>
      <div className="grid grid-cols-1 items-end gap-7 pt-14 md:grid-cols-2">
        <div className="flex flex-col gap-5">
          {brandMark()}
          <p className="page-lede text-base sm:text-[1.0625rem]">
            Organiza la caja de tu agencia dentro de Belo: reglas claras,
            aprobación humana y recibos explicados.
          </p>
        </div>
        <div className="flex flex-col gap-4 rounded-2xl bg-card p-5 text-foreground shadow-[0_1px_2px_#14161a0d,0_10px_28px_#14161a12]">
          {alert() ??
            (isLocal ? (
              <p className="text-sm leading-relaxed text-muted-foreground">
                Te vamos a llevar a Belo para que elijas qué permisos darle a
                la app. Vuelves aquí al terminar.
              </p>
            ) : (
              <p className="text-sm leading-relaxed text-muted-foreground">
                Login con Belo en el dominio público: si falla el redirect, usa{" "}
                <strong className="font-medium text-ink">localhost</strong> (
                <code className="text-xs">pnpm dev</code>).
              </p>
            ))}
          <a
            href="/api/belo/login"
            className="btn-primary w-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-primary"
          >
            Entrar con Belo
          </a>
          <p className="text-sm text-muted-foreground">
            Funciona con Belo · tu cuenta, tus permisos
          </p>
        </div>
      </div>
      <p className="mt-auto pt-16 text-xs text-muted-foreground">
        Marcar permisos no mueve dinero. Cada pago se cotiza y lo confirmas tú.
      </p>
    </main>
  );
}
