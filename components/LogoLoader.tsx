import Image from "next/image";
import { BRAND } from "@/lib/brand";

/**
 * Indicador de carga con el logo: acercamiento y alejamiento sutil en bucle.
 * Con movimiento reducido solo cambia la opacidad.
 */
export function LogoLoader({
  size = "md",
  label = "Cargando",
  src = BRAND.logoSrc,
}: {
  size?: "sm" | "md";
  label?: string;
  src?: string;
}) {
  return (
    <div role="status" aria-live="polite" className="logo-loader" data-size={size}>
      <Image
        src={src}
        alt=""
        width={1024}
        height={341}
        priority
        className="logo-loader-img"
      />
      <span className="sr-only">{label}</span>
    </div>
  );
}