/**
 * Roles and access rules, checked on the server for every API request (see http.ts → api()).
 *  owner    — full control (incl. restore from backup, permissions, administrators)
 *  admin    — main functions: users (managers/employees), documents, companies, templates, backups
 *  manager  — clients, documents, payments, registry
 *  employee — limited: documents (create/edit), view everything else
 * The owner can change which role a capability needs (stored in app_settings.role_permissions).
 */
import { q1 } from "./db";

export const ROLES = [
  { id: "owner", label: "Владелец" },
  { id: "admin", label: "Администратор" },
  { id: "manager", label: "Менеджер" },
  { id: "employee", label: "Сотрудник" },
] as const;
export type Role = (typeof ROLES)[number]["id"];
export const ROLE_IDS = ROLES.map((r) => r.id) as unknown as [Role, ...Role[]];
export const RANK: Record<string, number> = { owner: 4, admin: 3, manager: 2, employee: 1 };

export const roleLabel = (r: string) => ROLES.find((x) => x.id === r)?.label ?? r;
export const atLeast = (role: string | undefined, min: Role) => (RANK[role || ""] || 0) >= RANK[min];
export const isAdmin = (role: string | undefined) => atLeast(role, "admin");

/** Capabilities the owner may re-assign. `fixed` ones cannot be changed. */
export const CAPABILITIES = [
  { id: "documents.edit", label: "Создание и редактирование документов", min: "employee" },
  { id: "documents.payments", label: "Отметка оплаты документов", min: "manager" },
  { id: "documents.cancel", label: "Отмена документов и удаление черновиков", min: "manager" },
  { id: "clients.edit", label: "Клиенты: добавление, изменение, импорт реквизитов", min: "manager" },
  { id: "registry", label: "Реестр документов", min: "manager" },
  { id: "drive", label: "Google Drive: синхронизация и импорт", min: "admin" },
  { id: "companies.edit", label: "Компании и реквизиты", min: "admin" },
  { id: "templates.edit", label: "Шаблоны", min: "admin" },
  { id: "backup", label: "Резервные копии и журнал", min: "admin" },
  { id: "users", label: "Пользователи (менеджеры и сотрудники)", min: "admin" },
  { id: "restore", label: "Восстановление из копии", min: "owner", fixed: true },
  { id: "permissions", label: "Изменение прав ролей", min: "owner", fixed: true },
] as const satisfies readonly { id: string; label: string; min: Role; fixed?: boolean }[];
export type Capability = (typeof CAPABILITIES)[number]["id"];
export type PermissionMap = Record<Capability, Role>;

export const DEFAULT_PERMISSIONS = Object.fromEntries(CAPABILITIES.map((c) => [c.id, c.min])) as PermissionMap;

/** Effective permission map: defaults + owner's overrides. Overrides can never grant anything to nobody (owner always passes). */
export async function loadPermissions(): Promise<PermissionMap> {
  const row = await q1<{ value: Partial<Record<string, string>> }>("SELECT value FROM app_settings WHERE key='role_permissions'").catch(() => null);
  const out = { ...DEFAULT_PERMISSIONS };
  for (const c of CAPABILITIES) {
    const v = row?.value?.[c.id];
    if (!("fixed" in c) && v && v in RANK) out[c.id] = v as Role;
  }
  return out;
}

export function can(role: string | undefined, cap: Capability, perms: PermissionMap = DEFAULT_PERMISSIONS) {
  if (role === "owner") return true;
  return atLeast(role, perms[cap]);
}

type Rule = { re: RegExp; methods?: string[]; cap?: Capability; min?: Role };
const WRITE = ["POST", "PUT", "PATCH", "DELETE"];
// First matching rule wins. Methods omitted = all methods. Without cap/min = any signed-in user.
const RULES: Rule[] = [
  { re: /^\/api\/settings\/(password|profile)/ },
  { re: /^\/api\/settings\/restore/, cap: "restore" },
  { re: /^\/api\/settings\/permissions/, methods: WRITE, cap: "permissions" },
  { re: /^\/api\/settings\/permissions/, min: "admin" },
  { re: /^\/api\/settings\/users/, cap: "users" },
  { re: /^\/api\/settings\/(backup|integrity|audit)/, cap: "backup" },
  { re: /^\/api\/settings\//, min: "admin" },
  { re: /^\/api\/payments/, methods: WRITE, cap: "documents.payments" },
  { re: /^\/api\/documents\/[^/]+\/payments/, methods: WRITE, cap: "documents.payments" },
  { re: /^\/api\/documents\/[^/]+$/, methods: ["DELETE"], cap: "documents.cancel" },
  { re: /^\/api\/documents/, methods: WRITE, cap: "documents.edit" },
  { re: /^\/api\/clients/, methods: WRITE, cap: "clients.edit" },
  { re: /^\/api\/requisites/, cap: "clients.edit" },
  { re: /^\/api\/companies/, methods: WRITE, cap: "companies.edit" },
  { re: /^\/api\/templates/, methods: WRITE, cap: "templates.edit" },
  { re: /^\/api\/registry/, cap: "registry" },
  { re: /^\/api\/drive\/upload/, cap: "documents.edit" },
  { re: /^\/api\/drive\//, methods: WRITE, cap: "drive" },
  { re: /^\/api\/google\//, min: "admin" },
  { re: /^\/api\//, methods: ["DELETE"], min: "manager" },
];

function rule(method: string, pathname: string): Rule | undefined {
  return RULES.find((r) => r.re.test(pathname) && (!r.methods || r.methods.includes(method)));
}

export function requiredRole(method: string, pathname: string, perms: PermissionMap = DEFAULT_PERMISSIONS): Role {
  const r = rule(method, pathname);
  if (!r) return "employee";
  if (r.cap) return perms[r.cap];
  return r.min ?? "employee";
}

export function canAccess(role: string | undefined, method: string, pathname: string, perms: PermissionMap = DEFAULT_PERMISSIONS): boolean {
  if (!role || !(role in RANK)) return false;
  const r = rule(method, pathname);
  if (!r) return true;
  if (r.cap) return can(role, r.cap, perms);
  return r.min ? atLeast(role, r.min) : true;
}
