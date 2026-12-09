import { notFound } from "next/navigation";
import { AdminClient } from "@/components/saas/admin-client";
import { superAdminActual } from "@/server/saas/admin-http";

export const dynamic = "force-dynamic";

/** saas-03 — Panel del super-administrador. Para cualquier otro, no existe. */
export default async function AdminPage() {
  if (!(await superAdminActual())) notFound();
  return (
    <div className="flex h-full flex-col">
      <header className="border-b px-4 py-3 sm:px-6 sm:py-4">
        <h2 className="text-[17px] font-bold tracking-tight">Super-administración</h2>
      </header>
      <div className="min-w-0 flex-1 overflow-y-auto p-4 sm:p-6">
        <AdminClient />
      </div>
    </div>
  );
}
