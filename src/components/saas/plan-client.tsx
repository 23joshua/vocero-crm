"use client";

import { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { BarraUso, ETIQUETAS } from "@/components/saas/uso";

type Recurso = keyof typeof ETIQUETAS;
type Estado = {
  plan: { nombre: string } & Record<Recurso, number | null>;
  uso: Record<Recurso, number>;
  agotados: Recurso[];
};

/** saas-03 — Ajustes → Plan: el plan del negocio y su uso del mes. */
export function PlanClient() {
  const [estado, setEstado] = useState<Estado | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    fetch("/api/saas/plan")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d: Estado) => setEstado(d))
      .catch(() => setError(true));
  }, []);

  if (error) return <p className="text-sm text-destructive">No se pudo cargar tu plan.</p>;
  if (!estado) return <p className="text-sm text-muted-foreground">Cargando…</p>;

  return (
    <div className="max-w-2xl space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>
            Plan <span data-plan-nombre>{estado.plan.nombre}</span>
          </CardTitle>
          <CardDescription>
            El uso se reinicia el primer día de cada mes. Si llegas a un límite, el agente deja de
            contestar y las conversaciones quedan para tu equipo; los mensajes que llegan nunca se
            pierden.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {(Object.keys(ETIQUETAS) as Recurso[]).map((r) => (
            <BarraUso key={r} etiqueta={ETIQUETAS[r]} usado={estado.uso[r]} tope={estado.plan[r]} />
          ))}
          <p className="text-[13px] text-muted-foreground">
            Para cambiar de plan, contacta con el equipo de soporte.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
