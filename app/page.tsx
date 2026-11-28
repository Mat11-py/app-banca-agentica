import Link from "next/link";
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
  const logoSrc = resolveLogoSrc();
  const hasLogo = Boolean(logoSrc);

  const errorCopy =
    error === "belo_redirect_host"
      ? {
          title: "Belo aún no habilita este dominio",
          body: "El login OAuth en Vercel sigue bloqueado hasta que Belo acepte el redirect de este host. Mientras tanto usá http://localhost:3000 (pnpm dev). No se movió dinero.",
        }
      : error
        ? {
            title: "No pudimos conectar tu cuenta",
            body: "Probá de nuevo. Si estás en el dominio público y falla, usá localhost. No se movió dinero.",
          }
        : null;

  return (
    <main className="relative mx-auto flex min-h-full w-full max-w-3xl flex-col px-6 py-8 sm:px-8 sm:py-12">
      <div className="flex items-start justify-end gap-4">
        {!hasLogo ? (
          <div className="mr-auto w-36 sm:w-44">
            <LogoSlot logoSrc={logoSrc} />
          </div>
        ) : null}
        <BeloConnectHelp />
      </div>

      <div className="flex max-w-xl flex-col gap-5 pt-14 sm:pt-20">
        {hasLogo ? (
          <>
            <LogoSlot logoSrc={logoSrc} size="hero" className="max-w-sm" />
            <h1 className="sr-only">{BRAND.name}</h1>
          </>
        ) : (
          <h1 className="font-display text-[clamp(2.75rem,7vw,4rem)] font-semibold leading-[0.92] tracking-[-0.04em] text-ink">
            {BRAND.name}
          </h1>
        )}

        <p className="page-lede text-base sm:text-[1.0625rem]">
          Organiza la caja de tu agencia dentro de Belo: reglas claras,
          aprobación humana y recibos explicados.
        </p>

        {errorCopy ? (
          <div
            role="alert"
            className="rounded-[12px] border border-warn/35 bg-warn-soft px-4 py-3 text-sm text-warn-ink"
          >
            <p className="font-medium">{errorCopy.title}</p>
            <p className="mt-1.5 leading-relaxed">{errorCopy.body}</p>
          </div>
        ) : (
          <div className="rounded-[12px] border border-primary-line bg-primary-tint px-4 py-3 text-sm text-primary-ink">
            Login con Belo en el dominio público: si falla el redirect, usá{" "}
            <strong>localhost</strong> (
            <code className="text-xs">pnpm dev</code>).
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <Link href="/api/belo/login" className="btn-primary min-w-44">
            Entrar con Belo
          </Link>
          <p className="text-sm text-muted-foreground">
            Funciona con Belo · tu cuenta, tus permisos
          </p>
        </div>
      </div>

      <p className="mt-auto pt-20 text-xs text-muted-foreground">
        Marcar permisos no mueve dinero. Cada pago se cotiza y lo confirmás vos.
      </p>
    </main>
  );
}
