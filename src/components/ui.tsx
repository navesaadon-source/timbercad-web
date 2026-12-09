import { Navigate, useNavigate } from "react-router-dom";
import { useEffect, type ReactNode } from "react";
import { LogOut } from "lucide-react";
import { Link } from "react-router-dom";
import { NavItem } from "./Site";
import { useApp } from "@/lib/store";
import { api } from "@/lib/api";
import Registration from "./Registration";
import InstallPrompt from "./InstallPrompt";
import { STATUS, FLOW, flowIndex } from "@/lib/status";
import type { OrderStatus } from "@/lib/types";

export function AppShell({ admin = false, children, title }: { admin?: boolean; children: ReactNode; title: string }) {
  const { me, loading } = useApp();
  const nav = useNavigate();
  useEffect(() => { document.title = `${title} – TimberCad`; }, [title]);
  if (loading) return <div className="grid min-h-screen place-items-center text-steel" role="status">טוען…</div>;
  if (!me) return <Navigate to="/login" replace />;
  if (admin && me.role !== "admin") return <Navigate to="/portal" replace />;
  const pending = me.role !== "admin" && (me.status ?? "approved") !== "approved";
  if (me.role === "operator" && /^\/portal\/(new|settings)/.test(location.hash.replace(/^#/, ""))) return <Navigate to="/portal" replace />;
  return (
    <div className="min-h-screen">
      <header>
        <div className="logo-banner relative h-[84px] border-b-[5px] border-cut md:h-[110px]">
          <Link to="/" className="absolute inset-y-0 left-1/2 w-[46%] max-w-[300px] -translate-x-1/2" aria-label="TimberCad – דף הבית" />
          <div className="mx-auto flex h-full max-w-7xl items-center justify-end px-4 md:px-8">
            <div className="flex items-center gap-2 text-sm">
              <span className="hidden border-2 border-slate bg-white px-3 py-2 font-bold sm:inline">{me.company_name || me.full_name || me.email}</span>
              <button onClick={async () => { await api.signOut(); nav("/"); }} className="inline-flex h-11 items-center gap-1.5 border-2 border-slate bg-slate px-3 font-bold text-white hover:bg-slate-2" aria-label="יציאה">
                <LogOut className="h-4 w-4" aria-hidden /><span className="hidden sm:inline">יציאה</span>
              </button>
            </div>
          </div>
        </div>
        <nav className="bg-slate" aria-label="ניווט באזור האישי">
          <div className="mx-auto flex max-w-7xl gap-1 overflow-x-auto px-3 md:px-6">
            {pending ? <span className="px-3 py-3 font-bold text-white/80">הרשמה</span> : admin ? (<>
              <NavItem to="/admin" end>הזמנות</NavItem>
              <NavItem to="/admin/clients">לקוחות</NavItem>
              <NavItem to="/admin/billing">חיוב</NavItem>
              <NavItem to="/admin/catalog">קטלוג</NavItem>
              <NavItem to="/portal" end>תצוגת לקוח</NavItem>
            </>) : (<>
              <NavItem to="/portal" end>{me.role === "operator" ? "הזמנות" : "ההזמנות שלי"}</NavItem>
              {me.role !== "operator" && <NavItem to="/portal/new">הזמנה חדשה</NavItem>}
              {me.role !== "operator" && <NavItem to="/portal/settings">הסטנדרט שלי</NavItem>}
              {me.role === "admin" && <NavItem to="/admin">ניהול</NavItem>}
            </>)}
          </div>
        </nav>
      </header>
      {api.demo && <div className="bg-warn/15 px-5 py-1.5 text-center text-sm">מצב הדגמה: הנתונים נשמרים רק בדפדפן הזה.</div>}
      <main id="main" className="mx-auto max-w-7xl px-5 py-8">{pending ? <Registration /> : children}</main>
      {!pending && <InstallPrompt />}
    </div>
  );
}

const TONE: Record<string, string> = {
  info: "bg-info/10 text-info", work: "bg-cut/10 text-cut-ink", warn: "bg-warn/15 text-warn",
  ok: "bg-ok/10 text-ok", muted: "bg-steel/10 text-steel",
};
export function StatusBadge({ status, admin }: { status: OrderStatus; admin?: boolean }) {
  const s = STATUS[status];
  const label = !admin && status === "billing" ? STATUS.done.label : s.label;
  return <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-sm font-semibold ${TONE[s.tone]}`}>{label}</span>;
}

export function StatusLine({ status }: { status: OrderStatus }) {
  const idx = flowIndex(status);
  if (status === "cancelled") return <p className="text-steel">ההזמנה בוטלה.</p>;
  return (
    <ol className="flex items-center gap-0" aria-label="התקדמות ההזמנה">
      {FLOW.map((s, i) => {
        const done = i < idx, cur = i === idx;
        const frozenHere = cur && status === "frozen";
        const waitHere = cur && status === "approval";     // plan sent to the client: the first step shows "waiting for approval"
        return (
          <li key={s} className="flex flex-1 items-center gap-2 last:flex-none" aria-current={cur ? "step" : undefined}>
            <span className={`grid h-8 w-8 flex-none place-items-center rounded-full border-2 text-sm font-bold
              ${frozenHere || waitHere ? "border-warn bg-warn text-white" : cur ? "border-cut bg-cut text-white" : done ? "border-slate bg-slate text-white" : "border-line bg-white text-steel"}`}>
              {done ? "✓" : frozenHere ? "❚❚" : i + 1}
            </span>
            <span className={`whitespace-nowrap text-sm ${cur ? "font-bold" : "text-steel"}`}>{frozenHere || waitHere ? STATUS[status].label : STATUS[s].label}</span>
            {i < FLOW.length - 1 && <span className={`mx-2 h-0.5 flex-1 ${done ? "bg-slate" : "bg-line"}`} />}
          </li>
        );
      })}
    </ol>
  );
}

export function Field({ label, children, hint, id }: { label: string; children: ReactNode; hint?: string; id?: string }) {
  return (
    <div>
      <label className="label" htmlFor={id}>{label}</label>
      {children}
      {hint && <p className="mt-1 text-sm text-steel">{hint}</p>}
    </div>
  );
}

export function Choice({ options, value, onChange, name, disabled }:
  { options: { key: string; label: string }[]; value?: string; onChange: (v: string) => void; name: string; disabled?: boolean }) {
  return (
    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={name}>
      {options.map((o) => (
        <button key={o.key} type="button" role="radio" aria-checked={value === o.key} disabled={disabled}
          onClick={() => onChange(o.key)}
          className={`rounded-lg border px-3.5 py-2 text-[0.95rem] transition-colors disabled:cursor-default
            ${value === o.key ? "border-slate bg-slate text-white" : "border-line bg-white hover:border-steel disabled:hover:border-line"}`}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="rounded-xl border border-dashed border-line bg-white p-10 text-center"><h2 className="text-2xl">{title}</h2><div className="mt-3 text-steel">{children}</div></div>;
}

const p2 = (n: number) => String(n).padStart(2, "0");
/** DD/MM/YYYY */
export const fmtDate = (s: string | null | undefined) => { if (!s) return ""; const d = new Date(s); return `${p2(d.getDate())}/${p2(d.getMonth() + 1)}/${d.getFullYear()}`; };
/** DD/MM/YYYY HH:MM */
export const fmtDateTime = (s: string) => { const d = new Date(s); return `${fmtDate(s)} ${p2(d.getHours())}:${p2(d.getMinutes())}`; };
