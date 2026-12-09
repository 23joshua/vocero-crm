import { cn } from "@/lib/utils";

/** Una barra de uso: «120 / 500». Sin límite, solo el número. */
export function BarraUso({ etiqueta, usado, tope }: { etiqueta: string; usado: number; tope: number | null }) {
  const pct = tope === null ? 0 : tope === 0 ? 100 : Math.min(100, Math.round((usado / tope) * 100));
  const lleno = tope !== null && usado >= tope;
  return (
    <div className="space-y-1" data-recurso={etiqueta}>
      <div className="flex items-baseline justify-between text-[13px]">
        <span className="font-medium">{etiqueta}</span>
        <span className={cn("tabular-nums", lleno ? "font-semibold text-destructive" : "text-muted-foreground")}>
          {usado} / {tope === null ? "sem limite" : tope}
        </span>
      </div>
      {tope !== null && (
        <div className="h-1.5 overflow-hidden rounded-full bg-muted">
          <div
            className={cn("h-full rounded-full", lleno ? "bg-destructive" : "bg-primary")}
            style={{ width: `${pct}%` }}
          />
        </div>
      )}
    </div>
  );
}

/** saas-05 — Textos del plan en portugués (pedido del dueño). */
export const ETIQUETAS = {
  mensajesMes: "Mensagens enviadas este mês",
  usuarios: "Utilizadores",
  iaMes: "Pedidos de IA este mês",
  laboratorioMes: "Execuções do Laboratório este mês",
} as const;
