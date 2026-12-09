import Link from "next/link";
import { Gauge } from "lucide-react";

/**
 * saas-03 — La franja que dice que el plan llegó a su límite. Sin descartar,
 * como la de la IA: se va sola cuando el negocio cambia de plan o empieza el
 * mes.
 */
export function AvisoPlanBanner({ mensaje }: { mensaje: string | null }) {
  if (!mensaje) return null;
  return (
    <div
      role="status"
      data-aviso-plan
      className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-warning-soft bg-warning-tint px-4 py-2.5 text-[13px] text-warning-text"
    >
      <Gauge className="h-4 w-4 shrink-0" strokeWidth={1.7} />
      <span className="min-w-0 flex-1">{mensaje}</span>
      <Link href="/settings/plan" className="shrink-0 font-medium underline underline-offset-2">
        Ver o meu plano →
      </Link>
    </div>
  );
}
