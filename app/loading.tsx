import { LogoLoader } from "@/components/LogoLoader";

/** Pantalla de carga entre navegaciones: solo el logo, centrado. */
export default function Loading() {
  return (
    <div className="grid min-h-dvh w-full place-items-center bg-bg">
      <LogoLoader size="md" />
    </div>
  );
}