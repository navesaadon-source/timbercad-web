/** operator: the machine operator of a client shop – sees its orders and work centers, read-only */
export type Role = "admin" | "client" | "operator";

export type OrderStatus = "submitted" | "approval" | "production" | "frozen" | "done" | "billing" | "billed" | "cancelled";

export interface HingeSpec { brand?: string; plate?: string; fixation?: string; dowel_size?: string }
export interface DrawerSpec { system_type?: string; brand?: string; model?: string; model_custom?: string }
export interface HardwareSpec { connection_method?: string; hinge: HingeSpec; drawer: DrawerSpec }
export interface MaterialSpec {
  material_type?: string; importer?: string; importer_other?: string; color_code?: string; board_dim?: string;
}
export interface FrontsSpec extends MaterialSpec { same_as_carcass?: boolean }

export interface Profile {
  id: string;
  email: string;
  full_name: string;
  company_name: string;
  phone: string;
  role: Role;
  defaults: HardwareSpec;      // one-time standard, loaded into each new order
  notes: string;               // admin-only notes
  drive_folder: string;
  /** name of the client's iMOS database (several clients may share one); new orders get job_name "<imos_db>_<order_no>" */
  imos_db?: string;
  /** second e-mail: the shop's machine operator (read-only access to its orders and work centers) */
  operator_email?: string;
  /** label size chosen in the work center (mm); kept here so it follows the user to any device until changed */
  label_size?: { w: number; h: number } | null;
  app_prompt_done?: boolean;   // the "install the app" invitation was shown once (accepted or declined)
  /** false = service client: the PC does not open job folders for its orders */
  auto_folders?: boolean;        // customer folder name under the Drive root (e.g. COSMEC)
  /** new sign-ups wait for the admin's approval */
  status?: "pending" | "approved" | "rejected";
  /** set when the client sent the sign-up form */
  requested_at?: string | null;
  created_at: string;
}

export interface Attachment { name: string; path: string; size: number; type: string }

export interface Order {
  id: string;
  order_no: number;
  user_id: string;
  project_name: string;
  job_name: string;            // iMOS order name = folder name in CNC_FILES / Imorder
  status: OrderStatus;
  hardware: HardwareSpec;
  carcass: MaterialSpec;
  fronts: FrontsSpec;
  notes: string;
  admin_notes: string;
  attachments: Attachment[];
  sheets_count: number | null;
  hub_path: string | null;     // storage path of the job hub HTML (filled by the PC watcher)
  frozen_at: string | null;
  /** hidden from the admin lists (e.g. old test orders) */
  hidden?: boolean;
  /** the shared sample program every client gets (never billed, not in admin lists) */
  is_sample?: boolean;
  created_at: string;
  updated_at: string;
  client?: Pick<Profile, "id" | "full_name" | "company_name" | "email" | "phone" | "drive_folder" | "imos_db">;
}

export interface OrderEvent {
  id: string;
  order_id: string;
  actor_id: string | null;
  kind: "created" | "status" | "edited" | "frozen" | "unfrozen" | "hub_ready";
  from_status: OrderStatus | null;
  to_status: OrderStatus | null;
  note: string | null;
  created_at: string;
}

export interface CatalogItem {
  id: string;
  category: string;
  key: string;
  label: string;
  parent: string | null;       // e.g. drawer model -> "complete:blum"
  sort: number;
  active: boolean;
}

/** admin-only billing data */
export interface BillingRate {
  user_id: string;
  min_price: number | null; min_sheets: number | null;
  /** sheets per price step above min_sheets (null = every sheet); per_sheet is the price of one step */
  step_sheets?: number | null; per_sheet: number | null;
  hourly_rate: number | null; retainer_price: number | null; retainer_hours: number | null;
  notes: string;
}
export interface OrderBilling { order_id: string; amount: number | null; note: string; invoice_no: string; billed_at: string | null }
export interface WorkHour {
  id: string; user_id: string; order_id: string | null; work_date: string; hours: number;
  description: string; billed_at: string | null; created_at: string;
}
