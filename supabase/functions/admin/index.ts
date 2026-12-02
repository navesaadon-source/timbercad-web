// Supabase Edge Function "admin": admin-only actions that need the service key.
//   create_client – open a client account by e-mail (the client later signs in with Google / e-mail link, same address)
//   delete_client – delete a client with all their orders and files
//   set_email     – change a client's login e-mail (account and profile together)
//   import        – bring clients and orders over from the previous system (safe to run again: skips what was imported)
//   operator_reset – (admin) delete a machine operator's account, so he sets a new password on his next sign-in
//   operator_first_password – (no sign-in needed) a machine operator sets his password the first time: only for an
//                   e-mail the admin assigned to a client as its operator, and only while no account exists for it
// Deploy: Edge Functions → Deploy a new function → name "admin" → paste → Deploy, then turn OFF "Verify JWT"
// (the function checks the signed-in user and the admin role itself).

import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ||
  (() => { try { return JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}").default ?? ""; } catch { return ""; } })();
const sb = createClient(Deno.env.get("SUPABASE_URL")!, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

type ClientIn = { legacy_id?: string; email: string; full_name?: string; company_name?: string; phone?: string; notes?: string; drive_folder?: string; defaults?: unknown; auto_folders?: boolean };
type OrderIn = { legacy_id: string; legacy_user_id: string; project_name: string; status: string; hardware?: unknown; carcass?: unknown; fronts?: unknown;
  notes?: string; admin_notes?: string; created_at?: string; updated_at?: string };

const FIELDS = ["full_name", "company_name", "phone", "notes", "drive_folder"] as const;

async function ensureClient(c: ClientIn) {
  const email = (c.email ?? "").trim().toLowerCase();
  if (!email.includes("@")) throw new Error(`כתובת מייל לא תקינה: ${c.email}`);
  let { data: p } = await sb.from("profiles").select("*").ilike("email", email).maybeSingle();
  let created = false;
  if (!p) {
    const { data, error } = await sb.auth.admin.createUser({ email, email_confirm: true, user_metadata: { full_name: c.full_name ?? "" } });
    let id = data?.user?.id;
    if (error) {
      // already registered in auth (no profile row yet) – find it
      const { data: list } = await sb.auth.admin.listUsers({ page: 1, perPage: 1000 });
      id = list?.users.find((u) => (u.email ?? "").toLowerCase() === email)?.id;
      if (!id) throw error;
      await sb.from("profiles").upsert({ id, email }, { onConflict: "id", ignoreDuplicates: true });
    } else created = true;
    ({ data: p } = await sb.from("profiles").select("*").eq("id", id!).single());
  }
  // fill in only what is still empty, so nothing the client or admin already typed is overwritten
  const patch: Record<string, unknown> = {};
  for (const k of FIELDS) if (c[k] && !p[k]) patch[k] = c[k];
  if (!p.company_name && !patch.company_name && (c.full_name || p.full_name)) patch.company_name = c.full_name || p.full_name;
  const d = p.defaults ?? {};
  const emptyDefaults = !d.connection_method && !Object.keys(d.hinge ?? {}).length && !Object.keys(d.drawer ?? {}).length;
  if (c.defaults && emptyDefaults) patch.defaults = c.defaults;
  if (c.auto_folders === false && p.auto_folders !== false) patch.auto_folders = false;
  if (p.status && p.status !== "approved") patch.status = "approved";   // clients the admin adds are approved
  if (Object.keys(patch).length) {
    const { error } = await sb.from("profiles").update(patch).eq("id", p.id);
    if (error) throw error;
  }
  return { id: p.id as string, created };
}

async function importAll(clients: ClientIn[], orders: OrderIn[]) {
  const problems: string[] = [];
  const idOf = new Map<string, string>();
  let clientsCreated = 0, clientsMatched = 0;
  for (const c of clients) {
    try {
      const r = await ensureClient(c);
      if (c.legacy_id) idOf.set(c.legacy_id, r.id);
      r.created ? clientsCreated++ : clientsMatched++;
    } catch (e) { problems.push(`לקוח ${c.email || c.full_name}: ${(e as Error).message}`); }
  }
  const done = new Set<string>();
  const ids = orders.map((o) => o.legacy_id).filter(Boolean);
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await sb.from("orders").select("legacy_id").in("legacy_id", ids.slice(i, i + 200));
    if (error) throw error;
    data?.forEach((r) => done.add(r.legacy_id));
  }
  const rows = [];
  let skipped = 0;
  for (const o of [...orders].sort((a, b) => (a.created_at ?? "").localeCompare(b.created_at ?? ""))) {
    if (done.has(o.legacy_id)) { skipped++; continue; }
    const user_id = idOf.get(o.legacy_user_id);
    if (!user_id) { problems.push(`הזמנה "${o.project_name}": הלקוח שלה לא נמצא בקובץ הלקוחות`); continue; }
    rows.push({
      user_id, legacy_id: o.legacy_id, project_name: o.project_name || "ללא שם", status: o.status,
      hardware: o.hardware ?? { hinge: {}, drawer: {} }, carcass: o.carcass ?? {}, fronts: o.fronts ?? {},
      notes: o.notes ?? "", admin_notes: o.admin_notes ?? "",
      ...(o.created_at ? { created_at: o.created_at } : {}), ...(o.updated_at ? { updated_at: o.updated_at } : {}),
    });
  }
  let inserted = 0;
  for (const r of rows) {           // one by one, in date order, so order numbers follow the original dates
    const { error } = await sb.from("orders").insert(r);
    if (error) problems.push(`הזמנה "${r.project_name}": ${error.message}`); else inserted++;
  }
  return { clientsCreated, clientsMatched, ordersInserted: inserted, ordersSkipped: skipped, problems };
}

async function removeFolder(bucket: string, prefix: string) {
  for (;;) {
    const { data } = await sb.storage.from(bucket).list(prefix, { limit: 100 });
    if (!data?.length) return;
    const files = data.filter((f) => f.id).map((f) => `${prefix}/${f.name}`);
    for (const d of data.filter((f) => !f.id)) await removeFolder(bucket, `${prefix}/${d.name}`);
    if (!files.length) return;
    await sb.storage.from(bucket).remove(files);
  }
}

async function deleteClient(id: string, me: string) {
  if (id === me) throw new Error("אי אפשר למחוק את החשבון שלך");
  const { data: p } = await sb.from("profiles").select("role").eq("id", id).maybeSingle();
  if (p?.role === "admin") throw new Error("אי אפשר למחוק מנהל. קודם משנים את ההרשאה ללקוח");
  for (const b of ["hubs", "project-files"]) { try { await removeFolder(b, id); } catch { /* files are best effort */ } }
  const { error } = await sb.auth.admin.deleteUser(id);      // profile, orders and history go with it (on delete cascade)
  if (error) throw error;
  await sb.from("profiles").delete().eq("id", id);
  return { id, deleted: true };
}

async function setEmail(id: string, email: string) {
  email = (email ?? "").trim().toLowerCase();
  if (!email.includes("@")) throw new Error(`כתובת מייל לא תקינה: ${email}`);
  const { data: other } = await sb.from("profiles").select("id").ilike("email", email).neq("id", id).maybeSingle();
  if (other) throw new Error("כבר יש לקוח עם המייל הזה");
  const { error } = await sb.auth.admin.updateUserById(id, { email, email_confirm: true });
  if (error) throw error;
  const { error: e2 } = await sb.from("profiles").update({ email }).eq("id", id);
  if (e2) throw e2;
  return { id, email };
}

/** first sign-in of a machine operator: the admin assigned the e-mail, the operator picks the password */
async function operatorFirstPassword(emailIn: string, password: string) {
  const email = (emailIn ?? "").trim().toLowerCase();
  if (!email.includes("@")) throw new Error("כתובת מייל לא תקינה");
  if ((password ?? "").length < 8) throw new Error("הסיסמה צריכה להיות באורך 8 תווים לפחות");
  const { data: shop } = await sb.from("profiles").select("id").eq("role", "client").eq("status", "approved")
    .ilike("operator_email", email).limit(1).maybeSingle();
  if (!shop) throw new Error("המייל הזה לא הוגדר כמפעיל מכונה. פנו לטימבר קאד.");
  const { data: exists } = await sb.from("profiles").select("id").ilike("email", email).limit(1).maybeSingle();
  if (exists) throw new Error("כבר נקבעה סיסמה למייל הזה. שכחתם אותה? פנו לטימבר קאד לאיפוס.");
  // the profile is created by the sign-up trigger as an approved operator (the e-mail is a client's operator_email)
  const { error } = await sb.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw new Error(/already/i.test(error.message) ? "כבר נקבעה סיסמה למייל הזה. פנו לטימבר קאד לאיפוס." : error.message);
  return { ok: true };
}

async function operatorReset(emailIn: string) {
  const email = (emailIn ?? "").trim().toLowerCase();
  const { data: p } = await sb.from("profiles").select("id, role").ilike("email", email).maybeSingle();
  if (!p) return { ok: true, existed: false };                          // nothing to reset yet
  if (p.role !== "operator") throw new Error("המייל הזה שייך לחשבון שאינו מפעיל מכונה");
  const { error } = await sb.auth.admin.deleteUser(p.id);
  if (error) throw error;
  await sb.from("profiles").delete().eq("id", p.id);
  return { ok: true, existed: true };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const peek = await req.clone().json().catch(() => ({}));
    if (peek?.action === "operator_first_password") return json(await operatorFirstPassword(peek.email, peek.password));
    const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: u } = await sb.auth.getUser(jwt);
    if (!u?.user) return json({ error: "צריך להתחבר מחדש" }, 401);
    const { data: me } = await sb.from("profiles").select("role").eq("id", u.user.id).single();
    if (me?.role !== "admin") return json({ error: "פעולה למנהל בלבד" }, 403);
    const body = await req.json();
    if (body.action === "create_client") return json(await ensureClient(body.client));
    if (body.action === "delete_client") return json(await deleteClient(body.id, u.user.id));
    if (body.action === "set_email") return json(await setEmail(body.id, body.email));
    if (body.action === "import") return json(await importAll(body.clients ?? [], body.orders ?? []));
    if (body.action === "operator_reset") return json(await operatorReset(body.email));
    return json({ error: "פעולה לא מוכרת" }, 400);
  } catch (e) {
    return json({ error: (e as Error).message ?? String(e) }, 500);
  }
});
