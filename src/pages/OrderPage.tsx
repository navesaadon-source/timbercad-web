import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { useEffect, useState } from "react";
import { Pause, Play, Pencil, ExternalLink, FileText, Trash2, LayoutGrid, AlertTriangle, Paperclip, Eye, Check } from "lucide-react";
import { AppShell, StatusBadge, StatusLine, fmtDate, fmtDateTime } from "@/components/ui";
import { SpecSummary } from "@/components/SpecForms";
import { OrderEditor, type Draft } from "@/components/OrderEditor";
import { api } from "@/lib/api";
import { useApp, useAsync } from "@/lib/store";
import { useViewAs, ViewAsBanner } from "@/lib/viewAs";
import { ADMIN_STATUSES, STATUS, clientCanCancel, clientCanEdit, clientCanFreeze, clientCanResume, clientCanApprove } from "@/lib/status";
import type { Order, OrderStatus } from "@/lib/types";

export default function OrderPage({ admin = false }: { admin?: boolean }) {
  const { id = "" } = useParams();
  const { me } = useApp();
  const nav = useNavigate();
  const { data: o, error, reload } = useAsync(() => api.order(id), [id]);
  const { data: events, reload: reloadEv } = useAsync(() => api.events(id), [id]);
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState<"" | "freeze" | "cancel" | "delete" | "approve">("");
  const [busy, setBusy] = useState(false);
  const location = useLocation();
  const [msg, setMsg] = useState<string>((location.state as { msg?: string } | null)?.msg ?? "");
  const va = useViewAs();                                         // admin seeing the client's own page: read-only
  const isAdmin = admin && me?.role === "admin" && !va;
  const base = va ? va.base : isAdmin ? "/admin" : "/portal";

  const act = async (fn: () => Promise<void>, done?: string) => {
    setBusy(true); setMsg("");
    try { await fn(); setConfirm(""); reload(); reloadEv(); if (done) setMsg(done); } catch (e) { setMsg((e as Error).message); } finally { setBusy(false); }
  };
  const setStatus = (status: OrderStatus, done?: string) => act(() => api.updateOrder(id, { status }), done);

  if (error) return <AppShell admin={admin} title="הזמנה"><p role="alert" className="text-red-700">{error}</p></AppShell>;
  if (!o) return <AppShell admin={admin} title="הזמנה"><p role="status" className="text-steel">טוען…</p></AppShell>;
  const operator = me?.role === "operator";                       // machine operator: read-only
  const editable = isAdmin || (!va && !operator && clientCanEdit(o.status));

  return (
    <AppShell admin={admin || !!va} title={`#${o.order_no} ${o.project_name}`}>
      <ViewAsBanner />
      <p className="mb-2 text-sm"><Link to={base} className="text-info underline">{isAdmin ? "כל ההזמנות" : "ההזמנות שלי"}</Link></p>
      <div className="mb-6 flex flex-wrap items-center gap-x-4 gap-y-2">
        <h1 className="text-3xl"><span className="num text-steel">#{o.order_no}</span> {o.project_name}</h1>
        {o.is_sample && <p className="mt-2 max-w-2xl border-r-4 border-cut bg-white p-3">זו תוכנית לדוגמה. פתחו את מרכז העבודה ונסו: לחיצה על חלק בפלטה מדפיסה מדבקה, וחיפוש לפי מספר חלק מראה אותו גם בשרטוט הבנייה.</p>}
        {o.is_sample && <p role="alert" className="mt-2 flex max-w-2xl items-start gap-2 border-r-4 border-red-700 bg-red-50 p-3 font-semibold text-red-800">
          <AlertTriangle className="mt-0.5 h-5 w-5 flex-none" aria-hidden />
          קבצי המכונה (NC) בתוכנית הזו הוכנו למכונה אחרת ואינם מתאימים למכונה שלכם. אין להריץ אותם: הרצה עלולה לגרום נזק למכונה, לכלים ולחומר.</p>}
        <StatusBadge status={o.status} admin={isAdmin} />
        {isAdmin && o.client && <Link to={`/admin/clients/${o.user_id}`} className="text-info underline">{o.client.company_name || o.client.full_name}</Link>}
        {isAdmin && <Link to={`/admin/as/${o.user_id}/order/${o.id}`} className="inline-flex items-center gap-1 text-info underline"><Eye className="h-4 w-4" aria-hidden />איך הלקוח רואה</Link>}
        <span className="mr-auto text-sm text-steel">נפתחה {fmtDate(o.created_at)}</span>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <div className="grid content-start gap-6">
          {!o.is_sample && <section className="panel p-5">
            <StatusLine status={o.status} />
            <p className="mt-4 text-steel">{statusHelp(o, isAdmin)}</p>
            {!isAdmin && !operator && !va && (
              <div className="mt-4 flex flex-wrap gap-2">
                {clientCanEdit(o.status) && !editing && <button className="btn-ghost" onClick={() => setEditing(true)}><Pencil className="h-4 w-4" aria-hidden />עריכת ההזמנה</button>}
                {clientCanFreeze(o.status) && <button className="btn-ghost border-warn/50 text-warn" onClick={() => setConfirm("freeze")}><Pause className="h-4 w-4" aria-hidden />הקפאת העבודה</button>}
                {clientCanApprove(o.status) && <button className="btn-cut" onClick={() => setConfirm("approve")}><Check className="h-4 w-4" aria-hidden />אישור התוכנית</button>}
                {clientCanResume(o.status) && <button className="btn-primary" disabled={busy} onClick={() => setStatus("production", "ביקשת להמשיך את העבודה. קיבלנו התראה.")}><Play className="h-4 w-4" aria-hidden />המשך העבודה</button>}
                {clientCanCancel(o.status) && !editing && <button className="btn-danger" onClick={() => setConfirm("cancel")}>ביטול ההזמנה</button>}
              </div>
            )}
            {confirm === "freeze" && (
              <Confirm busy={busy} onNo={() => setConfirm("")} yes="הקפאה" onYes={() => setStatus("frozen", "העבודה הוקפאה. קיבלנו התראה ונחזור אליך.")}>
                נעצור את העבודה על ההזמנה עד שתבקש להמשיך. נשלחת התראה מיידית.
              </Confirm>
            )}
            {confirm === "approve" && (
              <Confirm busy={busy} onNo={() => setConfirm("")} yes="מאשר את התוכנית" onYes={() => setStatus("production", "התוכנית אושרה. קיבלנו התראה וממשיכים לייצור.")}>
                לאשר את התוכנית כמו שהיא במרכז העבודה? אחרי האישור ממשיכים לייצור. אם יש תיקונים, צור איתנו קשר לפני האישור.
              </Confirm>
            )}
            {confirm === "cancel" && (
              <Confirm busy={busy} onNo={() => setConfirm("")} yes="ביטול ההזמנה" danger onYes={() => setStatus("cancelled", "ההזמנה בוטלה.")}>לבטל את ההזמנה? אי אפשר לבטל את הפעולה.</Confirm>
            )}
            {msg && <p role="status" className="mt-3 font-semibold">{msg}</p>}
          </section>}

          {o.hub_path && <HubCard order={o} />}

          {editing && editable ? (
            <OrderEditor
              initial={{ project_name: o.project_name, hardware: o.hardware, carcass: o.carcass, fronts: o.fronts, notes: o.notes } as Draft}
              saveLabel="שמירת השינויים" busy={busy} onCancel={() => setEditing(false)}
              onSave={(d) => act(async () => { await api.updateOrder(id, d); setEditing(false); }, "השינויים נשמרו.")} />
          ) : o.is_sample ? null : (
            <section className="panel p-5">
              <div className="mb-4 flex items-center justify-between"><h2 className="text-2xl">פרטי ההזמנה</h2>
                {isAdmin && <button className="btn-ghost" onClick={() => setEditing(true)}><Pencil className="h-4 w-4" aria-hidden />עריכה</button>}</div>
              <SpecSummary hardware={o.hardware} carcass={o.carcass} fronts={o.fronts} />
              {o.notes && <div className="mt-5 border-t border-line pt-4"><h3 className="mb-1 text-lg">הערות</h3><p className="whitespace-pre-line">{o.notes}</p></div>}
            </section>
          )}

          {(o.attachments.length > 0 || (editable && !o.is_sample)) && (
            <section className="panel p-5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h2 className="text-2xl">קבצים מצורפים</h2>
                {editable && !o.is_sample && (
                  <label className="btn-ghost cursor-pointer"><Paperclip className="h-4 w-4" aria-hidden />{busy ? "מעלה…" : "הוספת קבצים"}
                    <input type="file" multiple className="sr-only" disabled={busy} onChange={async (e) => {
                      const files = [...(e.target.files ?? [])]; e.target.value = "";
                      if (!files.length) return;
                      setBusy(true); setMsg("");
                      const att = [], failed: string[] = [];
                      for (const f of files) {
                        try { att.push(await api.uploadFile(o.user_id, o.id, f)); } catch { failed.push(f.name); }
                      }
                      try {
                        if (att.length) await api.updateOrder(id, { attachments: [...o.attachments, ...att] });
                        setMsg(failed.length ? `לא ${failed.length === 1 ? "עלה" : "עלו"}: ${failed.join(", ")}` : `${att.length === 1 ? "הקובץ נוסף" : `${att.length} קבצים נוספו`}.`);
                        reload(); reloadEv();
                      } catch (x) { setMsg((x as Error).message); } finally { setBusy(false); }
                    }} /></label>)}</div>
              {o.attachments.length === 0 && <p className="text-steel">עוד לא צורפו קבצים.</p>}
              <ul className="grid gap-2">
                {o.attachments.map((a) => (
                  <li key={a.path}><button className="inline-flex items-center gap-2 text-info underline"
                    onClick={async () => window.open(await api.fileUrl(a.path), "_blank", "noopener")}><FileText className="h-4 w-4" aria-hidden />{a.name}</button></li>
                ))}
              </ul>
            </section>
          )}
        </div>

        <aside className="grid content-start gap-6">
          {isAdmin && <AdminBox order={o} busy={busy} onStatus={(s) => setStatus(s, "הסטטוס עודכן.")}
            onSave={(p) => act(() => api.updateOrder(id, p), "נשמר.")} onDelete={() => setConfirm("delete")} />}
          {confirm === "delete" && (
            <div className="panel p-4"><Confirm busy={busy} danger yes="מחיקה לצמיתות" onNo={() => setConfirm("")}
              onYes={() => act(async () => { await api.deleteOrder(id); nav("/admin"); })}>למחוק את ההזמנה וכל ההיסטוריה שלה?</Confirm></div>
          )}
          <section className="panel p-5">
            <h2 className="mb-3 text-xl">היסטוריה</h2>
            <ol className="grid gap-3 border-r-2 border-line pr-4">
              {(events ?? []).map((e) => (
                <li key={e.id} className="text-sm"><div className="font-semibold">{eventText(e.kind, e.to_status, e.note)}</div><div className="num text-steel">{fmtDateTime(e.created_at)}</div></li>
              ))}
            </ol>
          </section>
        </aside>
      </div>
    </AppShell>
  );
}

function statusHelp(o: Order, admin: boolean) {
  if (admin) return o.status === "frozen" && o.frozen_at ? `הלקוח הקפיא את העבודה ב-${fmtDateTime(o.frozen_at)}.` : STATUS[o.status].client;
  switch (o.status) {
    case "submitted": return "קיבלנו את ההזמנה. עד שהיא עוברת לייצור אפשר לערוך אותה או לבטל.";
    case "approval": return "הכנו את התוכנית. עבור עליה במרכז העבודה, ואם הכל נכון לחץ על \"אישור התוכנית\". אם צריך תיקון, צור איתנו קשר.";
    case "production": return "ההזמנה בייצור ואי אפשר לשנות אותה. אם משהו השתנה אצלך, הקפא את העבודה ונתאם.";
    case "frozen": return "העבודה מוקפאת. כשהכל מוכן, לחץ על \"המשך העבודה\".";
    case "done": case "billing": return "העבודה הושלמה. כל הקבצים מחכים לך במרכז העבודה.";
    default: return STATUS[o.status].client;
  }
}

function eventText(kind: string, to: OrderStatus | null, note?: string | null) {
  if (kind === "created") return note ? `ההזמנה נפתחה (${note})` : "ההזמנה נפתחה";
  if (kind === "hub_ready") return note ? `מרכז העבודה מוכן · ${note} לוחות` : "מרכז העבודה מוכן";
  if (kind === "edited") return "ההזמנה עודכנה";
  if (kind === "frozen") return "העבודה הוקפאה";
  if (kind === "unfrozen") return "העבודה חודשה";
  return to ? `סטטוס: ${STATUS[to].label}` : "עדכון";
}

function Confirm({ children, onYes, onNo, yes, busy, danger }: { children: React.ReactNode; onYes: () => void; onNo: () => void; yes: string; busy?: boolean; danger?: boolean }) {
  return (
    <div role="alertdialog" aria-label={yes} className="mt-4 rounded-lg border border-warn/40 bg-warn/5 p-4">
      <p>{children}</p>
      <div className="mt-3 flex gap-2">
        <button className={danger ? "btn-danger" : "btn-primary"} disabled={busy} onClick={onYes} autoFocus>{yes}</button>
        <button className="btn-ghost" onClick={onNo}>חזרה</button>
      </div>
    </div>
  );
}

function HubCard({ order }: { order: Order }) {
  const { me } = useApp();
  const va = useViewAs();
  const [busy, setBusy] = useState(false);
  const [html, setHtml] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const open = async () => {
    setBusy(true); setErr("");
    try { setHtml(await api.hubHtml(order.hub_path!)); }
    catch (e) {
      const m = (e as Error).message ?? "";
      setErr(/not found|404|does not exist/i.test(m) ? "מרכז העבודה עוד בהכנה. הוא יופיע כאן כמה דקות אחרי שייצוא התוכניות מסתיים." : m);
    } finally { setBusy(false); }
  };
  // the work center runs from its own (blob) address: in a srcdoc frame its #links resolved against the site's
  // address, so "back" loaded the site inside the frame ("page not found")
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!html) { setUrl(""); return; }
    // the order's name from the site names the machine lists (COSMEC .LTS) the work center writes
    const ls = me?.label_size && me.label_size.w >= 20 && me.label_size.h >= 15 ? `;window.TC_LABEL_SIZE=${JSON.stringify({ w: +me.label_size.w, h: +me.label_size.h })}` : "";
    const tag = `<script>window.TC_ORDER_NAME=${JSON.stringify(order.project_name).replace(/</g, "\\u003c")}${ls}</script>`;
    const page = /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (m) => m + tag) : tag + html;
    const u = URL.createObjectURL(new Blob([page], { type: "text/html" })); setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [html, order.project_name]); // eslint-disable-line react-hooks/exhaustive-deps -- the saved size is read once, when the work center opens
  // the work center reports the label size the user picked; it is kept on the user's own profile (not when an admin is viewing as a client)
  useEffect(() => {
    if (!html || !me || va) return;
    const onMsg = (e: MessageEvent) => {
      const v = (e.data as { tcLabelSize?: { w: number; h: number } } | null)?.tcLabelSize;
      if (e.origin !== location.origin || !v || !(v.w >= 20 && v.w <= 300 && v.h >= 15 && v.h <= 300)) return;
      api.updateProfile(me.id, { label_size: { w: Math.round(v.w), h: Math.round(v.h) } }).catch(() => { /* column not added yet: the browser copy still works */ });
    };
    addEventListener("message", onMsg);
    return () => removeEventListener("message", onMsg);
  }, [html, me, va]);
  const newTab = () => { if (url) window.open(url, "_blank", "noopener"); };
  useEffect(() => {
    if (!html) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setHtml(null);
    document.body.style.overflow = "hidden"; addEventListener("keydown", esc);
    return () => { document.body.style.overflow = ""; removeEventListener("keydown", esc); };
  }, [html]);
  return (
    <section className="flex flex-wrap items-center gap-4 rounded-xl bg-slate p-5 text-white">
      <LayoutGrid className="h-9 w-9 text-ply" aria-hidden />
      <div className="flex-1"><h2 className="text-2xl">מרכז העבודה</h2><p className="text-white/75">פריסת פלטות ומדבקות, דוחות בנייה, פרזול, תוכניות וקבצי מכונה.</p></div>
      <button className="btn-cut" onClick={open} disabled={busy}><ExternalLink className="h-4 w-4" aria-hidden />{busy ? "טוען…" : "פתיחת מרכז העבודה"}</button>
      {err && <p role="status" className="w-full text-sm text-white/85">{err}</p>}
      {html && (
        <div role="dialog" aria-label={`מרכז העבודה – ${order.project_name}`} className="fixed inset-0 z-[60] flex flex-col bg-slate">
          <div className="flex items-center gap-3 px-4 py-2 text-white">
            <span className="flex-1 font-semibold">מרכז העבודה: {order.project_name}</span>
            <button className="btn-ghost py-1.5 text-sm" onClick={newTab}><ExternalLink className="h-4 w-4" aria-hidden />בחלון נפרד</button>
            <button className="btn-primary border border-white/30 py-1.5 text-sm" onClick={() => setHtml(null)} autoFocus>סגירה</button>
          </div>
          {/* no sandbox: the frame is our own same-origin page (a sandbox with scripts + same-origin isolates nothing),
              and a sandboxed frame may not open the folder picker used to save machine files straight into C:\PGM */}
          {url && <iframe title="מרכז העבודה" src={url} className="w-full flex-1 border-0 bg-white" />}
        </div>
      )}
    </section>
  );
}

function AdminBox({ order, onStatus, onSave, onDelete, busy }:
  { order: Order; onStatus: (s: OrderStatus) => void; onSave: (p: Partial<Order>) => void; onDelete: () => void; busy: boolean }) {
  const [f, setF] = useState({ job_name: order.job_name, sheets_count: order.sheets_count ?? "", admin_notes: order.admin_notes });
  return (
    <section className="panel grid gap-4 p-5">
      <h2 className="text-xl">ניהול</h2>
      <div>
        <label className="label" htmlFor="a-status">סטטוס</label>
        <select id="a-status" className="field" value={order.status} disabled={busy} onChange={(e) => onStatus(e.target.value as OrderStatus)}>
          {ADMIN_STATUSES.map((s) => <option key={s} value={s}>{STATUS[s].label}</option>)}
        </select>
        <p className="mt-1 text-sm text-steel">הלקוח רואה את הסטטוס מיד.</p>
      </div>
      <div><label className="label" htmlFor="a-job">שם העבודה ב-iMOS</label><input id="a-job" dir="auto" className="field" value={f.job_name} onChange={(e) => setF({ ...f, job_name: e.target.value })} />
        <p className="mt-1 text-sm text-steel">שומרים את העבודה באימוס בשם הזה בדיוק (בלי # ובלי עברית){order.client?.imos_db ? <> · מאגר: <bdi dir="ltr">{order.client.imos_db}</bdi></> : null}.
          {" "}<button type="button" className="text-info underline" onClick={() => navigator.clipboard?.writeText(f.job_name)}>העתקה</button></p></div>
      <div><label className="label" htmlFor="a-sheets">מספר לוחות</label><input id="a-sheets" type="number" min={0} className="field num" value={f.sheets_count} onChange={(e) => setF({ ...f, sheets_count: e.target.value })} /></div>
      <div><label className="label" htmlFor="a-notes">הערות פנימיות</label><textarea id="a-notes" rows={3} className="field" value={f.admin_notes} onChange={(e) => setF({ ...f, admin_notes: e.target.value })} />
        <p className="mt-1 text-sm text-steel">הלקוח לא רואה את ההערות האלה</p></div>
      <button className="btn-primary" disabled={busy} onClick={() => onSave({ job_name: f.job_name.trim(), admin_notes: f.admin_notes, sheets_count: f.sheets_count === "" ? null : Number(f.sheets_count) })}>שמירה</button>
      <button className="btn-danger" onClick={onDelete}><Trash2 className="h-4 w-4" aria-hidden />מחיקת ההזמנה</button>
    </section>
  );
}
