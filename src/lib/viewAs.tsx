import { createContext, useContext, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { Eye } from "lucide-react";
import { api } from "@/lib/api";
import { useAsync } from "@/lib/store";
import { AppShell } from "@/components/ui";
import type { Profile } from "@/lib/types";

// Admin "view as client": the client's own screens (order list, order page, work center) with the client's data,
// read-only. Lives under /admin/as/<clientId>/… so the admin guard still applies.
type ViewAs = { client: Profile; base: string };
const Ctx = createContext<ViewAs | null>(null);
export const useViewAs = () => useContext(Ctx);

export function ViewAsRoute({ children }: { children: ReactNode }) {
  const { clientId = "" } = useParams();
  const { data: clients, error } = useAsync(() => api.clients(), [clientId]);
  const client = clients?.find((c) => c.id === clientId);
  if (error) return <AppShell admin title="צפייה כלקוח"><p role="alert" className="text-red-700">{error}</p></AppShell>;
  if (!clients) return <AppShell admin title="צפייה כלקוח"><p role="status" className="text-steel">טוען…</p></AppShell>;
  if (!client) return <AppShell admin title="צפייה כלקוח"><p role="alert">הלקוח לא נמצא. <Link to="/admin/clients" className="text-info underline">לרשימת הלקוחות</Link></p></AppShell>;
  return <Ctx.Provider value={{ client, base: `/admin/as/${client.id}` }}>{children}</Ctx.Provider>;
}

export function ViewAsBanner() {
  const va = useViewAs();
  if (!va) return null;
  const name = va.client.company_name || va.client.full_name || va.client.email;
  return (
    <div role="note" className="mb-6 flex flex-wrap items-center gap-3 border-2 border-info bg-info/5 p-3">
      <Eye className="h-5 w-5 flex-none text-info" aria-hidden />
      <p className="flex-1">מצב צפייה: כך <b>{name}</b> רואה את המערכת. תצוגה בלבד, בלי פעולות בשם הלקוח.</p>
      <Link to={`/admin/clients/${va.client.id}`} className="btn-ghost py-1.5 text-sm">חזרה לכרטיס הלקוח</Link>
    </div>
  );
}
