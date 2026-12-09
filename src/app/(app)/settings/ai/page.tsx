import { notFound } from "next/navigation";
import { AiClient } from "@/components/settings/ai-client";
import { saasEnabled } from "@/server/saas/flag";

export const dynamic = "force-dynamic";

export default function AiSettingsPage() {
  // saas-04 — En el SaaS la IA la pone la plataforma: no hay nada que
  // configurar aquí.
  if (saasEnabled()) notFound();
  return <AiClient />;
}
