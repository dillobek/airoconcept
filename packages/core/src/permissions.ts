/**
 * Huquqlar (RBAC). Huquq = "bo'lim.amal". Rol = huquqlar to'plami.
 * Standart to'plamlar shu yerda; rahbar CRM'dagi "Rollar" sahifasida har bir rol uchun o'zgartiradi
 * (bazadagi RolePermission yozuvi standartning o'rnini bosadi). Rahbar (OWNER) har doim hamma huquqqa ega.
 */
import type { Role } from "./order-state.js";

export const PERMISSIONS = {
  "dashboard.view": "Bosh panel (ko'rsatkichlar)",
  "orders.view_all": "Barcha buyurtmalarni ko'rish",
  "orders.manage": "Buyurtmani boshqarish (tayinlash, bosqich)",
  "estimates.manage": "Smeta tuzish",
  "estimates.discount_high": "5% dan katta chegirma",
  "catalog.manage": "Katalogni boshqarish",
  "inventory.view": "Ombor qoldiqlarini ko'rish",
  "inventory.move": "Ombor: kirim, chiqim, ko'chirish",
  "inventory.adjust": "Ombor: inventarizatsiya (tuzatish)",
  "inventory.settings": "Omborlar va mahsulot kartochkalari",
  "purchasing.view": "Ta'minot: ko'rish",
  "purchasing.manage": "Ta'minot: yetkazib beruvchi va xarid buyurtmasi",
  "purchasing.receive": "Ta'minot: tovar qabul qilish",
  "production.view": "Ishlab chiqarish: ko'rish",
  "production.manage": "Ishlab chiqarish: topshiriq va bosqichlar",
  "production.bom": "Ishlab chiqarish: material ro'yxati (spetsifikatsiya)",
  "cost.view": "Tannarx va marjani ko'rish",
  "finance.view": "Moliya hisobotlari",
  "finance.entry": "Kirim-chiqim kiritish",
  "finance.approve": "Xarajatni tasdiqlash",
  "payroll.view": "Ish haqi: hammaniki",
  "payroll.manage": "Ish haqi: avans, to'lov, stavkalar",
  "coordination.view": "Koordinator: kun rejasi va nazorat",
  "coordination.manage": "Koordinator: tadbir rejalash, odam va mashina tayinlash",
  "staff.manage": "Xodimlarni boshqarish",
  "roles.manage": "Rollar va huquqlarni o'zgartirish",
  "automation.manage": "Avtomatik qoidalar",
} as const;

export type Permission = keyof typeof PERMISSIONS;
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];

export const PERMISSION_GROUPS: { title: string; items: Permission[] }[] = [
  { title: "Umumiy", items: ["dashboard.view"] },
  { title: "Savdo (CRM)", items: ["orders.view_all", "orders.manage", "estimates.manage", "estimates.discount_high", "catalog.manage"] },
  { title: "Koordinator", items: ["coordination.view", "coordination.manage"] },
  { title: "Ombor", items: ["inventory.view", "inventory.move", "inventory.adjust", "inventory.settings"] },
  { title: "Ta'minot", items: ["purchasing.view", "purchasing.manage", "purchasing.receive"] },
  { title: "Ishlab chiqarish", items: ["production.view", "production.manage", "production.bom"] },
  { title: "Moliya", items: ["cost.view", "finance.view", "finance.entry", "finance.approve"] },
  { title: "Xodimlar", items: ["payroll.view", "payroll.manage", "staff.manage", "roles.manage", "automation.manage"] },
];

export const DEFAULT_ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  OWNER: ALL_PERMISSIONS,
  MANAGER: ["dashboard.view", "orders.view_all", "orders.manage", "estimates.manage", "catalog.manage", "coordination.view", "coordination.manage", "inventory.view", "purchasing.view", "production.view", "finance.entry"],
  DESIGNER: ["estimates.manage", "inventory.view"],
  MEASURER: [],
  SUPPLY: ["inventory.view", "inventory.move", "purchasing.view", "purchasing.manage", "purchasing.receive", "catalog.manage", "finance.entry"],
  PRODUCTION: ["production.view", "production.manage", "production.bom", "inventory.view", "coordination.view"],
  WAREHOUSE: ["inventory.view", "inventory.move", "inventory.adjust", "purchasing.view", "purchasing.receive"],
  DRIVER: [],
  INSTALLER: [],
  FOREMAN: ["inventory.view", "finance.entry", "coordination.view"],
  ACCOUNTANT: ["dashboard.view", "orders.view_all", "cost.view", "finance.view", "finance.entry", "payroll.view", "payroll.manage", "inventory.view", "purchasing.view"],
  CLIENT: [],
};

export function isPermission(v: unknown): v is Permission {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(PERMISSIONS, v);
}

/** Rolning amaldagi huquqlari: bazadagi o'zgartirish bo'lsa — u, bo'lmasa standart. OWNER — doim hammasi; CLIENT — doim hech narsa. */
export function resolvePermissions(role: Role, override?: readonly string[] | null): Permission[] {
  if (role === "OWNER") return [...ALL_PERMISSIONS];
  if (role === "CLIENT") return [];
  const src = override ?? DEFAULT_ROLE_PERMISSIONS[role];
  // Faqat ma'lum huquqlar; xavfli huquqlarni (rollar) rahbardan boshqa hech kim ololmaydi
  return [...new Set(src.filter(isPermission))].filter((p) => p !== "roles.manage");
}

/** Bir nechta huquqdan biri yetarli */
export function hasAny(perms: readonly string[], needed: readonly Permission[]): boolean {
  return needed.some((p) => perms.includes(p));
}
