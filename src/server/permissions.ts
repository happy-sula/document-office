/**
 * Roles and access rules, checked centrally for every API request (see http.ts → api()).
 *  owner    — everything, incl. restore from backup and managing administrators
 *  admin    — everything except restore and changing the owner
 *  manager  — documents, counterparties, orders, payments, expenses, reports; no system settings
 *  employee — works with documents/orders/expenses; no payments, cancellations, reports or settings
 */
export const ROLES = [
  { id: "owner", label: "Владелец" },
  { id: "admin", label: "Администратор" },
  { id: "manager", label: "Менеджер" },
  { id: "employee", label: "Сотрудник" },
] as const;
export type Role = (typeof ROLES)[number]["id"];
export const ROLE_IDS = ROLES.map((r) => r.id) as unknown as [Role, ...Role[]];
const RANK: Record<string, number> = { owner: 4, admin: 3, manager: 2, employee: 1 };

export const roleLabel = (r: string) => ROLES.find((x) => x.id === r)?.label ?? r;
export const atLeast = (role: string | undefined, min: Role) => (RANK[role || ""] || 0) >= RANK[min];
export const isAdmin = (role: string | undefined) => atLeast(role, "admin");

type Rule = { re: RegExp; methods?: string[]; min: Role };
// First matching rule wins. Methods omitted = all methods.
const RULES: Rule[] = [
  { re: /^\/api\/settings\/password/, min: "employee" },
  { re: /^\/api\/settings\/restore/, min: "owner" },
  { re: /^\/api\/settings\//, min: "admin" },
  { re: /^\/api\/reports/, min: "manager" },
  { re: /^\/api\/payments/, methods: ["POST", "PUT", "PATCH", "DELETE"], min: "manager" },
  { re: /^\/api\/documents\/[^/]+\/(status|payments|esf)/, methods: ["POST", "PUT", "PATCH", "DELETE"], min: "manager" },
  { re: /^\/api\/orders\/[^/]+\/(adjustments|payments)/, methods: ["POST", "PUT", "PATCH", "DELETE"], min: "manager" },
  { re: /^\/api\/orders\/[^/]+\/expenses\/[^/]+\/pay/, min: "manager" },
  { re: /^\/api\/businesses/, methods: ["POST", "PUT", "PATCH", "DELETE"], min: "admin" },
  { re: /^\/api\/(companies|templates|registry)/, methods: ["POST", "PUT", "PATCH", "DELETE"], min: "admin" },
  { re: /^\/api\/drive\/upload/, min: "manager" },
  { re: /^\/api\/drive\//, methods: ["POST", "PUT", "PATCH", "DELETE"], min: "admin" },
  { re: /^\/api\/google\//, min: "admin" },
  // any deletion / cancellation elsewhere needs at least a manager
  { re: /^\/api\//, methods: ["DELETE"], min: "manager" },
  { re: /^\/api\//, min: "employee" },
];

export function requiredRole(method: string, pathname: string): Role {
  for (const r of RULES) if (r.re.test(pathname) && (!r.methods || r.methods.includes(method))) return r.min;
  return "employee";
}

export function canAccess(role: string | undefined, method: string, pathname: string): boolean {
  return atLeast(role, requiredRole(method, pathname));
}
