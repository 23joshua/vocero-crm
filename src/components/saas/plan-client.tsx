"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { BarraUso, ETIQUETAS } from "@/components/saas/uso";
import { cn } from "@/lib/utils";

type Recurso = keyof typeof ETIQUETAS;
type Ciclo = "mensal" | "anual";
type PlanPublico = {
  id: string;
  nombre: string;
  porDefecto: boolean;
  activo: boolean;
  precoMensalUsd: number | null;
  precoAnualUsd: number | null;
} & Record<Recurso, number | null>;
type Estado = {
  plan: PlanPublico;
  uso: Record<Recurso, number>;
  agotados: Recurso[];
  planes: (PlanPublico & { comprable: Record<Ciclo, boolean> })[];
  suscripcion: {
    planId: string | null;
    ciclo: Ciclo | null;
    estado: string;
    periodoFin: string | null;
    vigente: boolean;
  } | null;
  pagos: boolean;
  puedeAssinar: boolean;
};

const CLAVE_CHECKOUT = "lorho:checkout-plan";
const ESPERA_MAX_MS = 3 * 60_000;

const ESTADOS: Record<string, string> = {
  active: "activa",
  on_hold: "em espera",
  cancelled: "cancelada",
  expired: "expirada",
  failed: "com falha",
  paused: "pausada",
};

const usd = new Intl.NumberFormat("pt-PT", { style: "currency", currency: "USD" });

function fecha(iso: string): string {
  return new Date(iso).toLocaleDateString("pt-PT", { day: "numeric", month: "long", year: "numeric" });
}

function precio(p: PlanPublico, ciclo: Ciclo): string {
  const v = ciclo === "anual" ? p.precoAnualUsd : p.precoMensalUsd;
  if (v === null) return "Preço por definir";
  return `${usd.format(v)} / ${ciclo === "anual" ? "ano" : "mês"}`;
}

async function leer(): Promise<Estado> {
  const r = await fetch("/api/saas/plan", { cache: "no-store" });
  if (!r.ok) throw new Error(String(r.status));
  return (await r.json()) as Estado;
}

/**
 * saas-03 — Ajustes → Plano: el plan del negocio y su uso del mes.
 * saas-05 — Los planes con su precio en USD, «Assinar» / «Mudar de plano»
 * (solo el owner, solo con Dodo activo) y la espera del webhook al volver del
 * checkout (`?checkout=ok`).
 */
export function PlanClient() {
  const [estado, setEstado] = useState<Estado | null>(null);
  const [error, setError] = useState(false);
  const [ciclo, setCiclo] = useState<Ciclo>("mensal");
  const [enviando, setEnviando] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [confirmacion, setConfirmacion] = useState<"esperando" | "confirmado" | "demorado" | null>(null);
  const sondeo = useRef<ReturnType<typeof setInterval> | null>(null);

  const cargar = useCallback(async () => {
    try {
      const d = await leer();
      setEstado(d);
      return d;
    } catch {
      setError(true);
      return null;
    }
  }, []);

  useEffect(() => {
    void cargar();
    const url = new URL(window.location.href);
    if (url.searchParams.get("checkout") !== "ok") return;
    url.searchParams.delete("checkout");
    window.history.replaceState(null, "", url.pathname + url.search);
    const esperado = window.sessionStorage.getItem(CLAVE_CHECKOUT);
    setConfirmacion("esperando");
    const inicio = Date.now();
    sondeo.current = setInterval(async () => {
      const d = await leer().catch(() => null);
      if (d) setEstado(d);
      const listo = d
        ? esperado
          ? d.plan.id === esperado
          : Boolean(d.suscripcion?.vigente && d.suscripcion.estado === "active")
        : false;
      if (listo || Date.now() - inicio > ESPERA_MAX_MS) {
        if (sondeo.current) clearInterval(sondeo.current);
        window.sessionStorage.removeItem(CLAVE_CHECKOUT);
        setConfirmacion(listo ? "confirmado" : "demorado");
      }
    }, 3000);
    return () => {
      if (sondeo.current) clearInterval(sondeo.current);
    };
  }, [cargar]);

  async function assinar(planId: string) {
    setEnviando(planId);
    setAviso(null);
    const res = await fetch("/api/saas/checkout", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ planId, ciclo }),
    }).catch(() => null);
    const d = (await res?.json().catch(() => null)) as { url?: string; error?: { message?: string } } | null;
    if (res?.ok && d?.url) {
      window.sessionStorage.setItem(CLAVE_CHECKOUT, planId);
      window.location.href = d.url;
      return;
    }
    setEnviando(null);
    setAviso(d?.error?.message ?? "Não foi possível iniciar o pagamento. Tente novamente.");
  }

  if (error) return <p className="text-sm text-destructive">Não foi possível carregar o seu plano.</p>;
  if (!estado) return <p className="text-sm text-muted-foreground">A carregar…</p>;

  const sus = estado.suscripcion;
  const pagoVigente = Boolean(sus?.vigente && sus.estado === "active");

  return (
    <div className="max-w-3xl space-y-6">
      {confirmacion && (
        <div
          role="status"
          data-pagamento={confirmacion}
          className={cn(
            "rounded-lg border px-4 py-3 text-[13px]",
            confirmacion === "confirmado"
              ? "border-success-soft bg-success-tint text-success-text"
              : "border-warning-soft bg-warning-tint text-warning-text"
          )}
        >
          {confirmacion === "esperando" &&
            "Pagamento em confirmação. Assim que a Dodo Payments o confirmar, o seu plano muda sozinho."}
          {confirmacion === "confirmado" && `Pagamento confirmado. Está no plano ${estado.plan.nombre}.`}
          {confirmacion === "demorado" &&
            "Ainda não recebemos a confirmação do pagamento. Actualize esta página dentro de alguns minutos."}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>
            Plano <span data-plan-nombre>{estado.plan.nombre}</span>
          </CardTitle>
          {sus && (sus.vigente || sus.estado !== "active") && (
            <p className="text-[13px] text-muted-foreground" data-suscripcion={sus.estado}>
              {pagoVigente && sus.periodoFin
                ? `Plano ${estado.plan.nombre} · renova em ${fecha(sus.periodoFin)}`
                : `Assinatura ${ESTADOS[sus.estado] ?? sus.estado}${
                    sus.periodoFin ? ` · período até ${fecha(sus.periodoFin)}` : ""
                  }`}
            </p>
          )}
          <CardDescription>
            O uso reinicia no primeiro dia de cada mês. Se chegar a um limite, o agente deixa de
            responder e as conversas ficam para a sua equipa; as mensagens que chegam nunca se perdem.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {(Object.keys(ETIQUETAS) as Recurso[]).map((r) => (
            <BarraUso key={r} etiqueta={ETIQUETAS[r]} usado={estado.uso[r]} tope={estado.plan[r]} />
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle>Planos</CardTitle>
              <CardDescription>Preços em dólares americanos (USD).</CardDescription>
            </div>
            <div className="inline-flex rounded-full border p-0.5" role="group" aria-label="Ciclo de pagamento">
              {(["mensal", "anual"] as const).map((c) => (
                <Button
                  key={c}
                  size="sm"
                  variant={ciclo === c ? "default" : "ghost"}
                  onClick={() => setCiclo(c)}
                  aria-pressed={ciclo === c}
                  data-ciclo={c}
                >
                  {c === "mensal" ? "Mensal" : "Anual"}
                </Button>
              ))}
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {estado.planes.map((p) => {
            const actual = p.id === estado.plan.id;
            const comprable = estado.puedeAssinar && p.comprable[ciclo] && !actual;
            return (
              <div
                key={p.id}
                data-oferta={p.id}
                className={cn(
                  "flex flex-wrap items-center gap-3 rounded-lg border px-4 py-3",
                  actual && "border-primary"
                )}
              >
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold">{p.nombre}</p>
                  <p className="text-xs text-muted-foreground">
                    {(Object.keys(ETIQUETAS) as Recurso[])
                      .map((r) => `${ETIQUETAS[r]}: ${p[r] ?? "sem limite"}`)
                      .join(" · ")}
                  </p>
                </div>
                <span className="text-sm font-medium tabular-nums" data-preco={ciclo}>
                  {p.porDefecto ? "Gratuito" : precio(p, ciclo)}
                </span>
                {actual ? (
                  <Badge variant="secondary">Plano actual</Badge>
                ) : comprable ? (
                  <Button
                    size="sm"
                    disabled={enviando !== null}
                    onClick={() => void assinar(p.id)}
                    data-assinar={p.id}
                  >
                    {enviando === p.id ? "A abrir…" : pagoVigente ? "Mudar de plano" : "Assinar"}
                  </Button>
                ) : null}
              </div>
            );
          })}
          {aviso && <p className="text-[13px] text-destructive">{aviso}</p>}
          <p className="text-[13px] text-muted-foreground">
            {!estado.pagos
              ? "Para mudar de plano, contacte a equipa de suporte."
              : !estado.puedeAssinar
                ? "Só o dono do negócio pode assinar ou mudar de plano."
                : "O pagamento é processado pela Dodo Payments. O plano muda assim que o pagamento for confirmado."}
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
