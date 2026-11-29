import Image from "next/image";

type LogoSlotProps = {
  className?: string;
  /** Resuelto en servidor; si falta, placeholder. */
  logoSrc?: string | null;
  /** Variante de tamaño: cabecera de la app, nav o hero de bienvenida. */
  size?: "header" | "nav" | "hero";
};

/**
 * Slot de logo de marca. Sin el nombre del producto al lado.
 */
export function LogoSlot({
  className = "",
  logoSrc = null,
  size = "nav",
}: LogoSlotProps) {
  if (logoSrc) {
    const box =
      size === "hero"
        ? "relative h-16 w-full max-w-md sm:h-20"
        : size === "header"
          ? "relative h-8 w-full"
          : "relative h-12 w-full";
    return (
      <div
        className={`${box} overflow-hidden ${className}`}
      >
        <Image
          src={logoSrc}
          alt=""
          fill
          className={size === "header" ? "object-contain object-left" : "object-contain object-left p-2 sm:p-2.5"}
          priority
          sizes={size === "hero" ? "28rem" : "12rem"}
        />
      </div>
    );
  }

  return (
    <div
      className={`flex h-12 w-full items-center justify-center rounded-[10px] border-[1.5px] border-dashed border-[#B9A6F0] bg-[#F6F1FE] text-[11px] font-semibold text-[#5B1BCC] ${className}`}
      aria-label="Espacio para logo"
    >
      LOGO
    </div>
  );
}
