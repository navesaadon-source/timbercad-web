import { useEffect, useRef, useState } from "react";
import { Download, Share, X } from "lucide-react";
import { useApp } from "@/lib/store";
import { api } from "@/lib/api";
import { canPrompt, isIos, isStandalone, onInstallChange, promptInstall } from "@/lib/install";

// One-time invitation to install the app, for a client (or machine operator) who has just been approved.
// Whatever they answer – install, "לא, תודה", or closing it – it is never shown to them again (saved on the profile,
// so it holds on every device). Existing clients were marked as done when this was added.
export default function InstallPrompt() {
  const { me, refresh } = useApp();
  const [ready, setReady] = useState(canPrompt());
  const [closed, setClosed] = useState(false);
  const dlg = useRef<HTMLDivElement>(null);

  const eligible = !!me && me.role !== "admin" && (me.status ?? "approved") === "approved" && !me.app_prompt_done && !api.demo;
  const ios = isIos();

  useEffect(() => onInstallChange(() => setReady(canPrompt())), []);

  const done = async () => {
    setClosed(true);
    if (!me) return;
    try { await api.updateProfile(me.id, { app_prompt_done: true }); await refresh(); } catch { /* shown once in this session anyway */ }
  };

  // already running as an installed app: nothing to offer, don't ask later either
  useEffect(() => { if (eligible && isStandalone()) done(); }, [eligible]); // eslint-disable-line react-hooks/exhaustive-deps

  const show = eligible && !closed && !isStandalone() && (ready || ios);
  useEffect(() => { if (show) dlg.current?.focus(); }, [show]);
  useEffect(() => {
    if (!show) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") done(); };
    window.addEventListener("keydown", esc); return () => window.removeEventListener("keydown", esc);
  }, [show]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!show) return null;

  const install = async () => { await promptInstall(); await done(); };

  return (
    <div className="fixed inset-0 z-50 grid place-items-end bg-black/40 p-3 sm:place-items-center" role="presentation">
      <div ref={dlg} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="inst-t"
        className="relative w-full max-w-md border-2 border-slate bg-white p-6 shadow-xl outline-none">
        <button onClick={done} className="absolute left-3 top-3 rounded p-1.5 hover:bg-sheet" aria-label="סגירה"><X className="h-5 w-5" /></button>
        <img src="./icon-192.png" alt="" className="mb-4 h-16 w-16 border border-line" />
        <h2 id="inst-t" className="mb-2 text-2xl">להתקין את האפליקציה של TimberCad?</h2>
        <p className="mb-5 text-steel">ההזמנות ומרכזי העבודה יהיו במרחק לחיצה, ישר ממסך הבית, בלי לחפש את האתר ובלי להתחבר מחדש.</p>
        {ready ? (
          <div className="flex flex-wrap gap-3">
            <button onClick={install} className="btn-cut px-6 py-2.5"><Download className="h-4 w-4" aria-hidden />התקנה</button>
            <button onClick={done} className="btn-ghost">לא, תודה</button>
          </div>
        ) : (
          <>
            <ol className="mb-5 grid list-decimal gap-2 pr-5">
              <li>לוחצים על כפתור השיתוף <Share className="inline h-4 w-4 align-[-2px]" aria-label="שיתוף" /> בתחתית המסך.</li>
              <li>בוחרים <b>"הוספה למסך הבית"</b>.</li>
              <li>לוחצים <b>"הוסף"</b>.</li>
            </ol>
            <div className="flex flex-wrap gap-3">
              <button onClick={done} className="btn-cut px-6 py-2.5">הבנתי</button>
              <button onClick={done} className="btn-ghost">לא, תודה</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
