"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { ETIQUETAS } from "@/components/saas/uso";

type Recurso = keyof typeof ETIQUETAS;
const RECURSOS = Object.keys(ETIQUETAS) as Recurso[];
type Plan = { id: string; nombre: string; porDefecto: boolean } & Record<Recurso, number | null>;
type Negocio = {
  id: string;
  nombre: string;
  creado: string;
  plan: Plan;
  uso: Record<Recurso, number>;
  agotados: Recurso[];
};

async function leerError(res: Response | null): Promise<string> {
  const d = (await res?.json().catch(() => null)) as { error?: { message?: string } } | null;
  return d?.error?.message ?? "No se pudo guardar";
}

function FilaPlan({ plan, onGuardado }: { plan: Plan; onGuardado: () => void }) {
  const [nombre, setNombre] = useState(plan.nombre);
  const [valores, setValores] = useState<Record<Recurso, string>>(
    () => Object.fromEntries(RECURSOS.map((r) => [r, plan[r] === null ? "" : String(plan[r])])) as Record<Recurso, string>
  );
  const [estado, setEstado] = useState<string | null>(null);

  async function guardar() {
    const cuerpo: Record<string, unknown> = { nombre };
    for (const r of RECURSOS) {
      const v = valores[r].trim();
      if (v === "") cuerpo[r] = null;
      else if (/^\d+$/.test(v)) cuerpo[r] = Number(v);
      else return setEstado("Los límites son números enteros (vacío = sin límite)");
    }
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
      <div className="flex items-center gap-2">
        <Input value={nombre} onChange={(e) => setNombre(e.target.value)} className="max-w-xs" aria-label="Nombre del plan" />
        {plan.porDefecto && <Badge variant="secondary">Por defecto</Badge>}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {RECURSOS.map((r) => (
          <label key={r} className="space-y-1 text-[13px]">
            <span className="text-muted-foreground">{ETIQUETAS[r]}</span>
            <Input
              inputMode="numeric"
              placeholder="sin límite"
              value={valores[r]}
              onChange={(e) => setValores((v) => ({ ...v, [r]: e.target.value }))}
              data-limite={r}
            />
          </label>
        ))}
      </div>
      <div className="flex items-center gap-3">
        <Button size="sm" onClick={() => void guardar()}>Guardar</Button>
        {estado && <span className="text-[13px] text-muted-foreground">{estado}</span>}
      </div>
    </div>
  );
}

/** saas-03 — Panel del super-administrador: planes y negocios. */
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
    setAviso(res?.ok ? "Plan cambiado ✓" : await leerError(res));
    void cargar();
  }

  return (
    <div className="max-w-4xl space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Planes</CardTitle>
          <CardDescription>Límites por mes (UTC). Vacío = sin límite. Los cambios rigen de inmediato.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {planes.map((p) => (
            <FilaPlan key={`${p.id}-${p.nombre}-${RECURSOS.map((r) => p[r]).join("-")}`} plan={p} onGuardado={() => void cargar()} />
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Negocios ({negocios.length})</CardTitle>
          <CardDescription>El plan de cada negocio y su uso de este mes.</CardDescription>
          {aviso && <p className="text-[13px] text-muted-foreground">{aviso}</p>}
        </CardHeader>
        <CardContent className="space-y-2">
          {negocios.map((n) => (
            <div key={n.id} className="flex flex-wrap items-center gap-3 rounded-lg border px-4 py-3" data-negocio={n.id}>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{n.nombre}</p>
                <p className="text-xs text-muted-foreground">
                  {RECURSOS.map((r) => `${ETIQUETAS[r].split(" ")[0]} ${n.uso[r]}/${n.plan[r] ?? "∞"}`).join(" · ")}
                </p>
              </div>
              {n.agotados.length > 0 && <Badge variant="destructive">Límite</Badge>}
              <select
                aria-label={`Plan de ${n.nombre}`}
                className="rounded-md border bg-background px-2 py-1.5 text-sm"
                value={n.plan.id}
                onChange={(e) => void cambiarPlan(n.id, e.target.value)}
              >
                {planes.map((p) => (
                  <option key={p.id} value={p.id}>{p.nombre}</option>
                ))}
              </select>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
