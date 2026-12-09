import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Attachment, BillingRate, CatalogItem, Order, OrderBilling, OrderEvent, OrderStatus, Profile, WorkHour } from "./types";
import type { LegacyClient, LegacyOrder } from "./legacy";
import { SEED } from "./catalog-seed";
import { ADMIN_EMAILS } from "@/config";

const URL_ = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const KEY_ = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
export const DEMO = !URL_ || !KEY_;

export type NewOrder = Pick<Order, "project_name" | "hardware" | "carcass" | "fronts" | "notes"> & { user_id?: string };
export type OrderPatch = Partial<Omit<Order, "id" | "order_no" | "created_at" | "updated_at" | "client">>;

export type NewClient = Pick<Profile, "email" | "full_name" | "company_name" | "phone" | "drive_folder">;
export interface ImportResult { clientsCreated: number; clientsMatched: number; ordersInserted: number; ordersSkipped: number; problems: string[] }
/** heartbeat written by the hub watcher on the iMOS PC */
export interface WatcherInfo { at: string; host: string; version: string; orders: number; error: string; new_client_folders: string[] }

export interface Api {
  demo: boolean;
  session(): Promise<{ userId: string } | null>;
  onAuthChange(cb: () => void): () => void;
  signInGoogle(): Promise<void>;
  signInEmail(email: string): Promise<void>;
  /** machine operators: e-mail + password (no Google, no e-mail link) */
  signInPassword(email: string, password: string): Promise<void>;
  /** a machine operator's first sign-in: sets the password for the e-mail the admin assigned, then signs in */
  operatorFirstPassword(email: string, password: string): Promise<void>;
  /** admin: the operator account for this e-mail, if it already exists */
  operatorAccount(email: string): Promise<{ id: string; created_at: string } | null>;
  /** admin: delete the operator's account so he sets a new password next time */
  resetOperator(email: string): Promise<void>;
  signOut(): Promise<void>;
  me(): Promise<Profile | null>;
  updateProfile(id: string, patch: Partial<Profile>): Promise<void>;
  clients(): Promise<Profile[]>;
  /** for an operator: the shop(s) whose orders it may see */
  myShops(): Promise<Pick<Profile, "id" | "company_name" | "full_name">[]>;
  catalog(): Promise<CatalogItem[]>;
  saveCatalogItem(item: Partial<CatalogItem>): Promise<void>;
  saveCatalogItems(items: Partial<CatalogItem>[]): Promise<void>;
  deleteCatalogItems(ids: string[]): Promise<void>;
  orders(opts?: { all?: boolean; userId?: string }): Promise<Order[]>;
  order(id: string): Promise<Order | null>;
  createOrder(o: NewOrder): Promise<Order>;
  updateOrder(id: string, patch: OrderPatch): Promise<void>;
  deleteOrder(id: string): Promise<void>;
  events(orderId: string): Promise<OrderEvent[]>;
  uploadFile(userId: string, orderId: string, file: File): Promise<Attachment>;
  fileUrl(path: string): Promise<string>;
  hubHtml(path: string): Promise<string>;
  createClient(c: NewClient): Promise<{ id: string; created: boolean }>;
  setEmail(id: string, email: string): Promise<void>;
  deleteClient(id: string): Promise<void>;
  // billing (admin only)
  rates(): Promise<BillingRate[]>;
  saveRate(r: BillingRate): Promise<void>;
  orderBilling(): Promise<OrderBilling[]>;
  saveOrderBilling(b: Partial<OrderBilling> & { order_id: string }): Promise<void>;
  hours(from: string, to: string): Promise<WorkHour[]>;
  saveHours(h: Partial<WorkHour> & { user_id: string; hours: number }): Promise<void>;
  deleteHours(id: string): Promise<void>;
  importLegacy(clients: LegacyClient[], orders: LegacyOrder[]): Promise<ImportResult>;
  watcher(): Promise<WatcherInfo | null>;
}

const ORDER_SELECT = "*, client:profiles!orders_user_id_fkey(id, full_name, company_name, email, phone, drive_folder, imos_db)";

// ───────────────────────── Supabase ─────────────────────────
function supabaseApi(sb: SupabaseClient): Api {
  const ok = <T>(r: { data: T; error: unknown }) => { if (r.error) throw r.error; return r.data; };
  return {
    demo: false,
    async session() { const { data } = await sb.auth.getSession(); return data.session ? { userId: data.session.user.id } : null; },
    onAuthChange(cb) { const { data } = sb.auth.onAuthStateChange(() => cb()); return () => data.subscription.unsubscribe(); },
    // Redirect back to the site root (no #hash – the router owns the hash); PKCE returns ?code=… which supabase-js exchanges.
    async signInGoogle() {
      markLogin();
      const { error } = await sb.auth.signInWithOAuth({ provider: "google", options: { redirectTo: location.origin + location.pathname, queryParams: { prompt: "select_account" } } });
      if (error) throw error;
    },
    async signInPassword(email, password) {
      const { error } = await sb.auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
      if (error) throw new Error(/invalid/i.test(error.message) ? "המייל או הסיסמה לא נכונים" : error.message);
    },
    async operatorFirstPassword(email, password) {
      await adminFn(sb, { action: "operator_first_password", email, password });
      await this.signInPassword(email, password);
    },
    async operatorAccount(email) {
      if (!email?.trim()) return null;
      return ok(await sb.from("profiles").select("id, created_at").eq("role", "operator").ilike("email", email.trim()).limit(1).maybeSingle()) as { id: string; created_at: string } | null;
    },
    async resetOperator(email) { await adminFn(sb, { action: "operator_reset", email }); },
    async signInEmail(email) {
      markLogin();
      const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: location.origin + location.pathname } });
      if (error) throw error;
    },
    async signOut() { await sb.auth.signOut(); },
    async me() {
      const { data } = await sb.auth.getUser(); if (!data.user) return null;
      return ok(await sb.from("profiles").select("*").eq("id", data.user.id).maybeSingle()) as Profile | null;
    },
    async updateProfile(id, patch) { ok(await sb.from("profiles").update(patch).eq("id", id)); },
    async clients() { return ok(await sb.from("profiles").select("*").neq("role", "operator").order("company_name")) as Profile[]; },
    async myShops() {
      const ids = (ok(await sb.rpc("operator_clients")) as string[] | null) ?? [];
      if (!ids.length) return [];
      return ok(await sb.from("profiles").select("id, company_name, full_name").in("id", ids)) as Pick<Profile, "id" | "company_name" | "full_name">[];
    },
    async catalog() { return ok(await sb.from("catalog").select("*").order("category").order("sort")) as CatalogItem[]; },
    async saveCatalogItem(item) { ok(await sb.from("catalog").upsert(item)); },
    async saveCatalogItems(items) { if (items.length) ok(await sb.from("catalog").upsert(items)); },
    async deleteCatalogItems(ids) { if (ids.length) ok(await sb.from("catalog").delete().in("id", ids)); },
    async orders(opts) {
      let q = sb.from("orders").select(ORDER_SELECT).order("created_at", { ascending: false });
      if (opts?.userId) q = q.eq("user_id", opts.userId);   // admin viewing one client's screens (sample included)
      else if (!opts?.all) {
        const s = await this.session();
        // a client sees its own orders; a machine operator sees its shop's orders (row security enforces both)
        const shops = (ok(await sb.rpc("operator_clients")) as string[] | null) ?? [];
        if (s) q = q.in("user_id", [s.userId, ...shops]);
      }
      else q = q.eq("is_sample", false);           // admin lists never show the clients' sample programs
      return ok(await q) as Order[];
    },
    async order(id) { return ok(await sb.from("orders").select(ORDER_SELECT).eq("id", id).maybeSingle()) as Order | null; },
    async createOrder(o) {
      const s = await this.session();
      return ok(await sb.from("orders").insert({ ...o, user_id: o.user_id ?? s!.userId }).select(ORDER_SELECT).single()) as Order;
    },
    async updateOrder(id, patch) { ok(await sb.from("orders").update(patch).eq("id", id)); },
    async deleteOrder(id) { ok(await sb.from("orders").delete().eq("id", id)); },
    async events(orderId) { return ok(await sb.from("order_events").select("*").eq("order_id", orderId).order("created_at")) as OrderEvent[]; },
    async uploadFile(userId, orderId, file) {
      // storage paths must be plain ASCII: keep only the extension; the real name (Hebrew too) stays in "name"
      const ext = (file.name.match(/\.[A-Za-z0-9]{1,8}$/)?.[0] ?? "").toLowerCase();
      const path = `${userId}/${orderId}/${Date.now()}_${Math.random().toString(36).slice(2, 8)}${ext}`;
      ok(await sb.storage.from("project-files").upload(path, file, { upsert: false }));
      return { name: file.name, path, size: file.size, type: file.type };
    },
    async fileUrl(path) {
      const { data, error } = await sb.storage.from("project-files").createSignedUrl(path, 3600); if (error) throw error; return data.signedUrl;
    },
    async hubHtml(path) {
      const { data, error } = await sb.storage.from("hubs").download(path); if (error) throw error; return await data.text();
    },
    async createClient(c) { return adminFn(sb, { action: "create_client", client: c }); },
    async setEmail(id, email) { await adminFn(sb, { action: "set_email", id, email }); },
    async deleteClient(id) { await adminFn(sb, { action: "delete_client", id }); },
    async rates() { return ok(await sb.from("billing_rates").select("*")) as BillingRate[]; },
    async saveRate(r) { ok(await sb.from("billing_rates").upsert({ ...r, updated_at: new Date().toISOString() })); },
    async orderBilling() { return ok(await sb.from("order_billing").select("*")) as OrderBilling[]; },
    async saveOrderBilling(b) { ok(await sb.from("order_billing").upsert(b)); },
    async hours(from, to) { return ok(await sb.from("work_hours").select("*").gte("work_date", from).lt("work_date", to).order("work_date")) as WorkHour[]; },
    async saveHours(h) { ok(await sb.from("work_hours").upsert(h)); },
    async deleteHours(id) { ok(await sb.from("work_hours").delete().eq("id", id)); },
    async importLegacy(clients, orders) { return adminFn(sb, { action: "import", clients, orders }); },
    async watcher() {
      const r = ok(await sb.from("settings").select("value").eq("key", "watcher").maybeSingle()) as { value: string } | null;
      try { return r ? JSON.parse(r.value) : null; } catch { return null; }
    },
  };
}

/** calls the "admin" edge function (needs the service key, so it can't run in the browser) */
async function adminFn<T>(sb: SupabaseClient, body: object): Promise<T> {
  const { data, error } = await sb.functions.invoke("admin", { body });
  if (error) {
    let msg = error.message;
    try { const j = await (error as { context?: Response }).context?.json(); if (j?.error) msg = j.error; } catch { /* keep message */ }
    if (/Failed to send|404/i.test(msg)) msg = "פונקציית הניהול (admin) עוד לא הותקנה ב-Supabase";
    throw new Error(msg);
  }
  return data as T;
}

// ───────────────────────── Demo (browser only) ─────────────────────────
function demoApi(): Api {
  const KEY = "tc-demo-v2";
  type DB = { user: string | null; profiles: Profile[]; orders: Order[]; events: OrderEvent[]; catalog: CatalogItem[]; files: Record<string, string>;
    rates?: BillingRate[]; billing?: OrderBilling[]; hours?: WorkHour[] };
  const uid = () => crypto.randomUUID();
  const now = () => new Date().toISOString();
  const ago = (d: number) => new Date(Date.now() - d * 864e5).toISOString();
  const listeners = new Set<() => void>();
  const blankHw = () => ({ hinge: {}, drawer: {} });

  function seed(): DB {
    const admin: Profile = { id: "admin", email: ADMIN_EMAILS[0], full_name: "נווה סעדון", company_name: "TimberCad", phone: "", role: "admin",
      defaults: blankHw(), notes: "", drive_folder: "", created_at: ago(400) };
    const c1: Profile = { id: "c1", email: "office@cosmec.co.il", full_name: "יוסי כהן", company_name: "COSMEC", phone: "050-1234567", role: "client",
      defaults: { connection_method: "rail_between", hinge: { brand: "blum", plate: "cruciform", fixation: "screw" }, drawer: { system_type: "complete", brand: "hettich", model: "avantech" } },
      notes: "משלם בהעברה בסוף חודש", drive_folder: "COSMEC", created_at: ago(200) };
    const c2: Profile = { id: "c2", email: "noa@nagarut-galil.co.il", full_name: "נועה לוי", company_name: "נגרות הגליל", phone: "052-7654321", role: "client",
      defaults: { connection_method: "walls_on_rail", hinge: { brand: "hettich", plate: "inline", fixation: "dowel", dowel_size: "10mm" }, drawer: { system_type: "runners_only", brand: "blum", model: "movento" } },
      notes: "", drive_folder: "נגרות הגליל", created_at: ago(90) };
    const mk = (n: number, u: Profile, name: string, status: OrderStatus, d: number, sheets: number | null): Order => ({
      id: "o" + n, order_no: 1000 + n, user_id: u.id, project_name: name, job_name: name, status,
      hardware: u.defaults, carcass: { material_type: "plywood", importer: "birman", color_code: "Plywood_2s_White", board_dim: "2440 × 1220" },
      fronts: { same_as_carcass: false, material_type: "formica", importer: "mekor", color_code: "AF36_280_122", board_dim: "2800 × 1220" },
      notes: n === 3 ? "ידיות אינטגרליות בכל המגירות" : "", admin_notes: "", attachments: [], sheets_count: sheets,
      hub_path: name === "app buliding" ? "c1/o3.html" : null, frozen_at: null, created_at: ago(d), updated_at: ago(d / 2),
    });
    const orders = [
      mk(1, c1, "מטבח משפחת כהן", "billed", 60, 18),
      mk(2, c1, "ארון הורים", "production", 4, null),
      mk(3, c1, "app buliding", "done", 6, 8),
      mk(4, c2, "ספריה סלון", "submitted", 1, null),
      mk(5, c2, "חדר כביסה", "frozen", 9, null),
    ];
    orders[4].frozen_at = ago(2);
    const PATH: OrderStatus[] = ["submitted", "production", "done", "billing", "billed"];
    const events: OrderEvent[] = orders.flatMap((o) => {
      const t0 = new Date(o.created_at).getTime();
      const ev: OrderEvent[] = [{ id: uid(), order_id: o.id, actor_id: o.user_id, kind: "created", from_status: null, to_status: "submitted", note: null, created_at: o.created_at }];
      const target = o.status === "frozen" ? "production" : o.status;
      for (let i = 1; i <= PATH.indexOf(target); i++)
        ev.push({ id: uid(), order_id: o.id, actor_id: "admin", kind: "status", from_status: PATH[i - 1], to_status: PATH[i], note: null, created_at: new Date(t0 + i * 864e5).toISOString() });
      if (o.status === "frozen") ev.push({ id: uid(), order_id: o.id, actor_id: o.user_id, kind: "frozen", from_status: "production", to_status: "frozen", note: null, created_at: o.frozen_at! });
      return ev;
    });
    const catalog: CatalogItem[] = SEED.map(([category, key, label, parent], i) => ({ id: uid(), category, key, label, parent: parent ?? null, sort: i, active: true }));
    const rates: BillingRate[] = [
      { user_id: c1.id, min_price: 450, min_sheets: 10, per_sheet: 35, hourly_rate: 220, retainer_price: null, retainer_hours: null, notes: "" },
      { user_id: c2.id, min_price: 380, min_sheets: 8, per_sheet: 30, hourly_rate: 200, retainer_price: 2400, retainer_hours: 12, notes: "ריטיינר חודשי" },
    ];
    const d = (n: number) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
    const hours: WorkHour[] = [[c2.id, 9, 3.5, "הקמת ספריית פרזול"], [c2.id, 6, 4, "יחידות מטבח חדשות"], [c2.id, 2, 2.5, "תמיכה בפוסט-פרוססור"], [c1.id, 4, 1.5, "הדרכת עובד חדש"]]
      .map(([u, ago, h, t]) => ({ id: uid(), user_id: u as string, order_id: null, work_date: d(ago as number), hours: h as number, description: t as string, billed_at: null, created_at: now() }));
    return { user: null, profiles: [admin, c1, c2], orders, events, catalog, files: {}, rates, hours, billing: [] };
  }
  const load = (): DB => { try { const s = localStorage.getItem(KEY); if (s) return JSON.parse(s); } catch { /* storage unavailable */ } return seed(); };
  let db = load();
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch { /* ignore */ } };
  const me = () => db.profiles.find((p) => p.id === db.user) ?? null;
  const withClient = (o: Order): Order => {
    const c = db.profiles.find((p) => p.id === o.user_id);
    return { ...o, client: c && { id: c.id, full_name: c.full_name, company_name: c.company_name, email: c.email, phone: c.phone, drive_folder: c.drive_folder } };
  };
  const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
  const delay = <T>(x: T) => new Promise<T>((r) => setTimeout(() => r(clone(x)), 60));
  const fire = () => listeners.forEach((l) => l());

  return {
    demo: true,
    async session() { return db.user ? { userId: db.user } : null; },
    onAuthChange(cb) { listeners.add(cb); return () => listeners.delete(cb); },
    async signInGoogle() { db.user = "c1"; save(); fire(); },
    async signInPassword(email) { await this.signInEmail(email); },
    async operatorFirstPassword(email) { await this.signInEmail(email); },
    async operatorAccount() { return null; },
    async resetOperator() { /* demo */ },
    async signInEmail(email) {
      const p = db.profiles.find((x) => x.email.toLowerCase() === email.toLowerCase());
      if (p) db.user = p.id;
      else {
        const id = uid();
        const isAdmin = ADMIN_EMAILS.includes(email);
        db.profiles.push({ id, email, full_name: "", company_name: "", phone: "", role: isAdmin ? "admin" : "client",
          status: isAdmin ? "approved" : "pending", requested_at: null, defaults: blankHw(), notes: "", drive_folder: "", created_at: now() });
        db.user = id;
      }
      save(); fire();
    },
    async signOut() { db.user = null; save(); fire(); },
    async me() { return delay(me()); },
    async updateProfile(id, patch) { db.profiles = db.profiles.map((p) => (p.id === id ? { ...p, ...patch } : p)); save(); },
    async clients() { return delay(db.profiles.filter((p) => p.role !== "operator")); },
    async myShops() { return []; },
    async catalog() { return delay(db.catalog); },
    async saveCatalogItem(item) {
      if (item.id && db.catalog.some((c) => c.id === item.id)) db.catalog = db.catalog.map((c) => (c.id === item.id ? { ...c, ...item } : c));
      else db.catalog.push({ id: uid(), category: "", key: "", label: "", parent: null, sort: 999, active: true, ...item } as CatalogItem);
      save();
    },
    async saveCatalogItems(items) { for (const i of items) await this.saveCatalogItem(i); },
    async deleteCatalogItems(ids) { db.catalog = db.catalog.filter((c) => !ids.includes(c.id)); save(); },
    async orders(opts) {
      const u = me(); if (!u) return [];
      const list = db.orders.filter((o) => opts?.userId ? o.user_id === opts.userId : (opts?.all && u.role === "admin") || o.user_id === u.id);
      return delay(list.map(withClient).sort((a, b) => b.created_at.localeCompare(a.created_at)));
    },
    async order(id) { const o = db.orders.find((x) => x.id === id); return delay(o ? withClient(o) : null); },
    async createOrder(o) {
      const u = me()!;
      const order: Order = { id: uid(), order_no: Math.max(1000, ...db.orders.map((x) => x.order_no)) + 1, user_id: o.user_id ?? u.id,
        job_name: o.project_name, status: "submitted", admin_notes: "", attachments: [], sheets_count: null, hub_path: null, frozen_at: null,
        created_at: now(), updated_at: now(), ...o } as Order;
      db.orders.push(order);
      db.events.push({ id: uid(), order_id: order.id, actor_id: u.id, kind: "created", from_status: null, to_status: "submitted", note: null, created_at: now() });
      save(); return delay(withClient(order));
    },
    async updateOrder(id, patch) {
      const u = me()!; const old = db.orders.find((o) => o.id === id)!;
      if (u.role !== "admin") {
        const s = old.status, n = patch.status;
        const okMove = !n || n === s || (s === "submitted" && n === "cancelled") || (s === "production" && n === "frozen") || (s === "frozen" && n === "production") || (s === "approval" && n === "production");
        const contentKeys = Object.keys(patch).filter((k) => k !== "status");
        if (!okMove || (s !== "submitted" && contentKeys.length)) throw new Error("ההזמנה כבר בייצור ואי אפשר לשנות אותה");
      }
      const next = { ...old, ...patch, updated_at: now() } as Order;
      if (patch.status && patch.status !== old.status) {
        if (patch.status === "frozen") next.frozen_at = now();
        const kind = patch.status === "frozen" ? "frozen" : old.status === "frozen" ? "unfrozen" : "status";
        db.events.push({ id: uid(), order_id: id, actor_id: u.id, kind, from_status: old.status, to_status: patch.status, note: null, created_at: now() });
      } else db.events.push({ id: uid(), order_id: id, actor_id: u.id, kind: "edited", from_status: null, to_status: null, note: null, created_at: now() });
      db.orders = db.orders.map((o) => (o.id === id ? next : o)); save();
    },
    async deleteOrder(id) { db.orders = db.orders.filter((o) => o.id !== id); save(); },
    async events(orderId) { return delay(db.events.filter((e) => e.order_id === orderId)); },
    async uploadFile(userId, orderId, file) {
      const path = `${userId}/${orderId}/${Date.now()}_${file.name}`;
      return { name: file.name, path, size: file.size, type: file.type };
    },
    async fileUrl() { return "#"; },
    async createClient(c) {
      const ex = db.profiles.find((p) => p.email.toLowerCase() === c.email.toLowerCase());
      if (ex) return { id: ex.id, created: false };
      const id = uid();
      db.profiles.push({ id, role: "client", defaults: blankHw(), notes: "", created_at: now(), ...c, email: c.email.toLowerCase() });
      save(); return { id, created: true };
    },
    async rates() { return delay(db.rates ?? []); },
    async saveRate(r) { db.rates = [...(db.rates ?? []).filter((x) => x.user_id !== r.user_id), r]; save(); },
    async orderBilling() { return delay(db.billing ?? []); },
    async saveOrderBilling(b) {
      const cur = (db.billing ?? []).find((x) => x.order_id === b.order_id) ?? { order_id: b.order_id, amount: null, note: "", invoice_no: "", billed_at: null };
      db.billing = [...(db.billing ?? []).filter((x) => x.order_id !== b.order_id), { ...cur, ...b }]; save();
    },
    async hours(from, to) { return delay((db.hours ?? []).filter((h) => h.work_date >= from && h.work_date < to).sort((a, b) => a.work_date.localeCompare(b.work_date))); },
    async saveHours(h) {
      const row = { id: h.id ?? uid(), order_id: null, work_date: now().slice(0, 10), description: "", billed_at: null, created_at: now(), ...h } as WorkHour;
      db.hours = [...(db.hours ?? []).filter((x) => x.id !== row.id), row]; save();
    },
    async deleteHours(id) { db.hours = (db.hours ?? []).filter((x) => x.id !== id); save(); },
    async deleteClient(id) {
      const gone = new Set(db.orders.filter((o) => o.user_id === id).map((o) => o.id));
      db.profiles = db.profiles.filter((p) => p.id !== id); db.orders = db.orders.filter((o) => !gone.has(o.id));
      db.events = db.events.filter((e) => !gone.has(e.order_id)); save();
    },
    async setEmail(id, email) { db.profiles = db.profiles.map((p) => (p.id === id ? { ...p, email: email.trim().toLowerCase() } : p)); save(); },
    async importLegacy(clients, orders) {
      const res: ImportResult = { clientsCreated: 0, clientsMatched: 0, ordersInserted: 0, ordersSkipped: 0, problems: [] };
      const idOf = new Map<string, string>();
      for (const c of clients) {
        const r = await this.createClient(c); idOf.set(c.legacy_id, r.id);
        if (r.created) { res.clientsCreated++; db.profiles = db.profiles.map((p) => (p.id === r.id ? { ...p, notes: c.notes, defaults: c.defaults } : p)); }
        else res.clientsMatched++;
      }
      const done = new Set(db.orders.map((o) => (o as Order & { legacy_id?: string }).legacy_id).filter(Boolean));
      for (const o of [...orders].sort((a, b) => (a.created_at ?? "").localeCompare(b.created_at ?? ""))) {
        if (done.has(o.legacy_id)) { res.ordersSkipped++; continue; }
        const t = o.created_at ?? now();
        const order = { id: uid(), order_no: Math.max(1000, ...db.orders.map((x) => x.order_no)) + 1, user_id: idOf.get(o.legacy_user_id)!, job_name: o.project_name,
          attachments: [], sheets_count: null, hub_path: null, frozen_at: null, created_at: t, updated_at: o.updated_at ?? t, ...o } as Order;
        db.orders.push(order);
        db.events.push({ id: uid(), order_id: order.id, actor_id: null, kind: "created", from_status: null, to_status: order.status, note: "יובא מהמערכת הקודמת", created_at: t });
        res.ordersInserted++;
      }
      save(); return res;
    },
    async watcher() {
      return { at: new Date(Date.now() - 40e3).toISOString(), host: "IMOS-PC", version: "3.0", orders: db.orders.length, error: "", new_client_folders: [] };
    },
    async hubHtml() {
      // demo build: a real job hub is bundled from src/demo/hub-demo.html (kept out of git – it holds client data)
      if (import.meta.env.MODE === "demo") {
        const mods = import.meta.glob("/src/demo/hub-demo.html", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
        const html = Object.values(mods)[0];
        if (html) return html;
      }
      return `<!doctype html><html dir="rtl"><body style="font-family:Arial;padding:40px;color:#334"><h2>מרכז העבודה</h2>
        <p>כאן נפתח מרכז העבודה של ההזמנה: פריסת פלטות, מדבקות, דוחות בנייה, פרזול וקבצי מכונה.</p></body></html>`;
    },
  };
}

const LOGIN_FLAG = "tc-login-pending";
function markLogin() { try { localStorage.setItem(LOGIN_FLAG, String(Date.now())); } catch { /* ignore */ } }

function makeSupabase() {
  const sb = createClient(URL_!, KEY_!, { auth: { flowType: "pkce", detectSessionInUrl: true, persistSession: true } });
  // after returning from Google / the e-mail link: go to the personal area
  sb.auth.onAuthStateChange((event) => {
    if (event !== "SIGNED_IN") return;
    let pending = false;
    try { pending = !!localStorage.getItem(LOGIN_FLAG); localStorage.removeItem(LOGIN_FLAG); } catch { /* ignore */ }
    const onPublic = !location.hash || location.hash === "#/" || location.hash.startsWith("#/login");
    if (pending || (onPublic && location.search.includes("code="))) {
      if (location.search) history.replaceState(null, "", location.pathname + "#/portal");
      else location.hash = "#/portal";
    }
  });
  return sb;
}

export const api: Api = DEMO ? demoApi() : supabaseApi(makeSupabase());
