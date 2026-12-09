"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { ETIQUETAS } from "@/components/saas/uso";

type Recurso = keyof typeof ETIQUETAS;
const RECURSOS = Object.keys(ETIQUETAS) as Recurso[];
type Plan = {
  id: string;
  nombre: string;
  porDefecto: boolean;
  activo: boolean;
  precoMensalUsd: number | null;
  precoAnualUsd: number | null;
  dodoProdutoMensal: string | null;
  dodoProdutoAnual: string | null;
} & Record<Recurso, number | null>;
type Negocio = {
  id: string;
  nombre: string;
  creado: string;
  plan: Plan;
  uso: Record<Recurso, number>;
  agotados: Recurso[];
  suscripcion: { estado: string; ciclo: "mensal" | "anual" | null; periodoFin: string | null; vigente: boolean } | null;
};

const CORTO: Record<Recurso, string> = {
  mensajesMes: "Mensagens",
  usuarios: "Utilizadores",
  iaMes: "IA",
  laboratorioMes: "Laboratório",
};

const ESTADOS: Record<string, string> = {
  active: "Activa",
  on_hold: "Em espera",
  cancelled: "Cancelada",
  expired: "Expirada",
  failed: "Com falha",
  paused: "Pausada",
};

async function leerError(res: Response | null): Promise<string> {
  const d = (await res?.json().catch(() => null)) as { error?: { message?: string } } | null;
  return d?.error?.message ?? "Não foi possível guardar";
}

function fecha(iso: string): string {
  return new Date(iso).toLocaleDateString("pt-PT", { day: "numeric", month: "short", year: "numeric" });
}

/** "" → null; "29" o "29,90" → número con 2 decimales; otro → undefined (inválido). */
function leerPrecio(v: string): number | null | undefined {
  const t = v.trim().replace(",", ".");
  if (t === "") return null;
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return undefined;
  const n = Number(t);
  return n > 0 ? n : undefined;
}

function FilaPlan({ plan, onGuardado }: { plan: Plan; onGuardado: () => void }) {
  const [nombre, setNombre] = useState(plan.nombre);
  const [activo, setActivo] = useState(plan.activo);
  const [valores, setValores] = useState<Record<Recurso, string>>(
    () => Object.fromEntries(RECURSOS.map((r) => [r, plan[r] === null ? "" : String(plan[r])])) as Record<Recurso, string>
  );
  const [precos, setPrecos] = useState({
    mensal: plan.precoMensalUsd === null ? "" : plan.precoMensalUsd.toFixed(2),
    anual: plan.precoAnualUsd === null ? "" : plan.precoAnualUsd.toFixed(2),
  });
  const [produtos, setProdutos] = useState({
    mensal: plan.dodoProdutoMensal ?? "",
    anual: plan.dodoProdutoAnual ?? "",
  });
  const [estado, setEstado] = useState<string | null>(null);

  async function guardar() {
    const cuerpo: Record<string, unknown> = { nombre, activo };
    for (const r of RECURSOS) {
      const v = valores[r].trim();
      if (v === "") cuerpo[r] = null;
      else if (/^\d+$/.test(v)) cuerpo[r] = Number(v);
      else return setEstado("Os limites são números inteiros (vazio = sem limite)");
    }
    const mensal = leerPrecio(precos.mensal);
    const anual = leerPrecio(precos.anual);
    if (mensal === undefined || anual === undefined) {
      return setEstado("Os preços são valores em USD maiores que zero, até 2 casas decimais (vazio = por definir)");
    }
    cuerpo.precoMensalUsd = mensal;
    cuerpo.precoAnualUsd = anual;
    cuerpo.dodoProdutoMensal = produtos.mensal.trim() || null;
    cuerpo.dodoProdutoAnual = produtos.anual.trim() || null;
    const res = await fetch(`/api/admin/planes/${plan.id}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(cuerpo),
    }).catch(() => null);
    setEstado(res?.ok ? "Guardado ✓" : await leerError(res));
    if (res?.ok) onGuardado();
  }

  return (
    <div className="space-y-3 rounded-lg border p-4" data-plan={plan.id}>
      <div className="flex flex-wrap items-center gap-2">
        <Input value={nombre} onChange={(e) => setNombre(e.target.value)} className="max-w-xs" aria-label="Nome do plano" />
        {plan.porDefecto && <Badge variant="secondary">Por defeito</Badge>}
        <div className="ml-auto flex items-center gap-2 text-[13px] text-muted-foreground">
          <span>{activo ? "Activo" : "Inactivo"}</span>
          <Switch checked={activo} onCheckedChange={setActivo} label="Plano activo" size="sm" />
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {RECURSOS.map((r) => (
          <label key={r} className="space-y-1 text-[13px]">
            <span className="text-muted-foreground">{ETIQUETAS[r]}</span>
            <Input
              inputMode="numeric"
              placeholder="sem limite"
              value={valores[r]}
              onChange={(e) => setValores((v) => ({ ...v, [r]: e.target.value }))}
              data-limite={r}
            />
          </label>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {(["mensal", "anual"] as const).map((c) => (
          <div key={c} className="space-y-2">
            <label className="block space-y-1 text-[13px]">
              <span className="text-muted-foreground">Preço {c} (USD)</span>
              <Input
                inputMode="decimal"
                placeholder="por definir"
                value={precos[c]}
                onChange={(e) => setPrecos((v) => ({ ...v, [c]: e.target.value }))}
                data-preco={c}
              />
            </label>
            <label className="block space-y-1 text-[13px]">
              <span className="text-muted-foreground">Produto Dodo ({c})</span>
              <Input
                placeholder="pdt_…"
                value={produtos[c]}
                onChange={(e) => setProdutos((v) => ({ ...v, [c]: e.target.value }))}
                data-produto={c}
              />
            </label>
          </div>
        ))}
      </div>
      <div className="flex items-center gap-3">
        <Button size="sm" onClick={() => void guardar()}>Guardar</Button>
        {estado && <span className="text-[13px] text-muted-foreground">{estado}</span>}
      </div>
    </div>
  );
}

/** saas-03 — Panel del super-administrador: planes y negocios. saas-05 — precios y Dodo. */
export function AdminClient() {
  const [planes, setPlanes] = useState<Plan[]>([]);
  const [negocios, setNegocios] = useState<Negocio[]>([]);
  const [aviso, setAviso] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    const [p, n] = await Promise.all([
      fetch("/api/admin/planes").then((r) => r.json()).catch(() => null),
      fetch("/api/admin/negocios").then((r) => r.json()).catch(() => null),
    ]);
    if (p?.planes) setPlanes(p.planes);
    if (n?.negocios) setNegocios(n.negocios);
  }, []);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  async function cambiarPlan(negocioId: string, planId: string) {
    const res = await fetch(`/api/admin/negocios/${negocioId}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ planId }),
    }).catch(() => null);
    setAviso(res?.ok ? "Plano alterado ✓" : await leerError(res));
    void cargar();
  }

  return (
    <div className="max-w-4xl space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Planos</CardTitle>
          <CardDescription>
            Limites por mês (UTC); vazio = sem limite. Preços em USD; vazio = por definir (o plano não se
            pode assinar nesse ciclo sem preço e produto Dodo). As alterações aplicam-se de imediato.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {planes.map((p) => (
            <FilaPlan
              key={JSON.stringify(p)}
              plan={p}
              onGuardado={() => void cargar()}
            />
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Negócios ({negocios.length})</CardTitle>
          <CardDescription>O plano de cada negócio, o estado da assinatura e o uso deste mês.</CardDescription>
          {aviso && <p className="text-[13px] text-muted-foreground">{aviso}</p>}
        </CardHeader>
        <CardContent className="space-y-2">
          {negocios.map((n) => (
            <div key={n.id} className="flex flex-wrap items-center gap-3 rounded-lg border px-4 py-3" data-negocio={n.id}>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{n.nombre}</p>
                <p className="text-xs text-muted-foreground">
                  {RECURSOS.map((r) => `${CORTO[r]} ${n.uso[r]}/${n.plan[r] ?? "∞"}`).join(" · ")}
                </p>
                <p className="text-xs text-muted-foreground" data-assinatura={n.suscripcion?.estado ?? "nenhuma"}>
                  {n.suscripcion
                    ? `Assinatura ${(ESTADOS[n.suscripcion.estado] ?? n.suscripcion.estado).toLowerCase()}${
                        n.suscripcion.ciclo ? ` (${n.suscripcion.ciclo})` : ""
                      }${n.suscripcion.periodoFin ? ` · até ${fecha(n.suscripcion.periodoFin)}` : ""}${
                        n.suscripcion.vigente ? "" : " · não sustenta o plano actual"
                      }`
                    : "Sem assinatura"}
                </p>
              </div>
              {n.agotados.length > 0 && <Badge variant="destructive">Limite</Badge>}
              <select
                aria-label={`Plano de ${n.nombre}`}
                className="rounded-md border bg-background px-2 py-1.5 text-sm"
                value={n.plan.id}
                onChange={(e) => void cambiarPlan(n.id, e.target.value)}
              >
                {planes.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nombre}
                    {p.activo ? "" : " (inactivo)"}
                  </option>
                ))}
              </select>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
