import { notFound } from "next/navigation";
import { PlanClient } from "@/components/saas/plan-client";
import { saasEnabled } from "@/server/saas/flag";

export const dynamic = "force-dynamic";

export default function PlanSettingsPage() {
  if (!saasEnabled()) notFound();
  return <PlanClient />;
}
