/**
 * Koordinatsiya: kun jadvali (o'lchov, dizayn, yetkazish, montaj), to'qnashuvlar,
 * bo'limlar orasida topshirish va muddat xavfi. Kutubxonasiz, sof funksiyalar.
 */
import type { OrderStatus } from "./order-state.js";

export const EVENT_KINDS = ["MEASURE", "DESIGN", "MEETING", "DELIVERY", "INSTALL", "SUPPLY"] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

export const EVENT_KIND_LABEL_UZ: Record<EventKind, string> = {
  MEASURE: "O'lchov",
  DESIGN: "Dizayn",
  MEETING: "Uchrashuv",
  DELIVERY: "Yetkazish",
  INSTALL: "Montaj",
  SUPPLY: "Ta'minot",
};

/** Jadvaldagi filtr guruhlari (rang ham shu bo'yicha) */
export type EventGroup = "visit" | "delivery" | "install";
export function eventGroup(k: EventKind): EventGroup {
  if (k === "DELIVERY" || k === "SUPPLY") return "delivery";
  if (k === "INSTALL") return "install";
  return "visit";
}

export interface Slot {
  id?: string;
  startsAt: Date;
  endsAt: Date;
  assigneeId?: string | null;
  vehicleId?: string | null;
  status?: string;
}

export const MAX_EVENT_MINUTES = 12 * 60;

export function validateSlot(s: Pick<Slot, "startsAt" | "endsAt">): string | null {
  const a = s.startsAt.getTime();
  const b = s.endsAt.getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b)) return "Vaqt noto'g'ri";
  if (b <= a) return "Tugash vaqti boshlanishdan keyin bo'lishi kerak";
  if (b - a < 15 * 60_000) return "Kamida 15 daqiqa";
  if (b - a > MAX_EVENT_MINUTES * 60_000) return "Bitta tadbir 12 soatdan oshmasin";
  return null;
}

/** Ikki oraliq kesishadimi (chegaralar tegib tursa — kesishmaydi) */
export function overlaps(a: Pick<Slot, "startsAt" | "endsAt">, b: Pick<Slot, "startsAt" | "endsAt">): boolean {
  return a.startsAt.getTime() < b.endsAt.getTime() && b.startsAt.getTime() < a.endsAt.getTime();
}

export interface Conflict {
  eventId: string | undefined;
  resource: "assignee" | "vehicle";
}

/** Bir odam yoki bir mashina bir vaqtda ikki joyda bo'la olmaydi */
export function findConflicts(existing: Slot[], candidate: Slot): Conflict[] {
  const out: Conflict[] = [];
  for (const e of existing) {
    if (e.status === "CANCELLED" || (candidate.id && e.id === candidate.id)) continue;
    if (!overlaps(e, candidate)) continue;
    if (candidate.assigneeId && e.assigneeId === candidate.assigneeId) out.push({ eventId: e.id, resource: "assignee" });
    if (candidate.vehicleId && e.vehicleId === candidate.vehicleId) out.push({ eventId: e.id, resource: "vehicle" });
  }
  return out;
}

/** Jadval chizig'idagi joy: kun boshidan (soat) foizda */
export function dayPosition(s: Pick<Slot, "startsAt" | "endsAt">, dayStart: Date, fromHour = 8, toHour = 19) {
  const base = dayStart.getTime() + fromHour * 3600_000;
  const span = (toHour - fromHour) * 3600_000;
  const l = Math.max(0, Math.min(1, (s.startsAt.getTime() - base) / span));
  const r = Math.max(0, Math.min(1, (s.endsAt.getTime() - base) / span));
  return { leftPct: Math.round(l * 1000) / 10, widthPct: Math.round(Math.max(0, r - l) * 1000) / 10 };
}

// ------------------------------------------------------------------
// Bo'limlar orasida topshirish
// ------------------------------------------------------------------

export interface HandoffRule {
  from: string;
  to: string;
  action: string;
  /** Shu holatda shuncha soatdan ko'p tursa — kechikkan */
  slaHours: number;
  /** Rejalashtirilgan tadbir bo'lsa, topshirish "ishlanmoqda" hisoblanadi */
  needsEvent?: EventKind;
}

export const HANDOFF_RULES: Partial<Record<OrderStatus, HandoffRule>> = {
  PLACED: { from: "Sotuv", to: "O'lchov", action: "O'lchov belgilash", slaHours: 24, needsEvent: "MEASURE" },
  MEASURED: { from: "O'lchov", to: "Dizayn va smeta", action: "Smeta tayyorlash", slaHours: 72 },
  CONTRACT_SIGNED: { from: "Shartnoma", to: "Kassa", action: "Avansni nazorat qilish", slaHours: 72 },
  READY: { from: "Sex", to: "Yetkazish", action: "Yetkazishni rejalash", slaHours: 24, needsEvent: "DELIVERY" },
  DELIVERY_SCHEDULED: { from: "Ombor", to: "Yetkazish", action: "Yetkazishni tasdiqlash", slaHours: 72 },
  DELIVERED: { from: "Yetkazish", to: "Montaj", action: "Montajni rejalash", slaHours: 24, needsEvent: "INSTALL" },
  INSTALLED: { from: "Montaj", to: "Yakunlash", action: "Topshirish akti", slaHours: 48 },
};

export interface Handoff extends HandoffRule {
  waitedHours: number;
  overdue: boolean;
  /** Kerakli tadbir allaqachon rejalashtirilgan */
  planned: boolean;
}

export function handoffFor(status: OrderStatus, enteredAt: Date, now: Date, plannedKinds: readonly EventKind[] = []): Handoff | null {
  const rule = HANDOFF_RULES[status];
  if (!rule) return null;
  const planned = !!rule.needsEvent && plannedKinds.includes(rule.needsEvent);
  const waitedHours = Math.max(0, Math.floor((now.getTime() - enteredAt.getTime()) / 3600_000));
  return { ...rule, waitedHours, planned, overdue: !planned && waitedHours > rule.slaHours };
}

export function waitedLabelUz(hours: number): string {
  if (hours < 1) return "hozirgina";
  if (hours < 24) return `${hours} soatdan beri`;
  return `${Math.floor(hours / 24)} kundan beri`;
}

// ------------------------------------------------------------------
// Muddat xavfi
// ------------------------------------------------------------------

export type RiskLevel = "ok" | "warn" | "bad";

export interface Risk {
  level: RiskLevel;
  daysLeft: number;
  /** Buyurtma muddatining qancha qismi o'tdi (0–100) */
  elapsedPct: number;
}

/**
 * Xavf: muddat o'tgan yoki 2 kundan kam qolgan — "bad"; 7 kundan kam va vaqtning 70% dan ko'pi o'tgan
 * yoki sexda kechikkan topshiriq bor — "warn".
 */
export function orderRisk(createdAt: Date, dueAt: Date, now: Date, opts: { lateWorkOrders?: number; blocked?: boolean } = {}): Risk {
  const total = Math.max(1, dueAt.getTime() - createdAt.getTime());
  const elapsedPct = Math.max(0, Math.min(100, Math.round(((now.getTime() - createdAt.getTime()) / total) * 100)));
  const daysLeft = Math.ceil((dueAt.getTime() - now.getTime()) / 86_400_000);
  let level: RiskLevel = "ok";
  if (daysLeft <= 2 || (opts.blocked && daysLeft <= 5)) level = "bad";
  else if ((daysLeft <= 7 && elapsedPct >= 70) || (opts.lateWorkOrders ?? 0) > 0 || opts.blocked) level = "warn";
  return { level, daysLeft, elapsedPct };
}

export function daysLeftLabelUz(d: number): string {
  if (d < 0) return `${-d} kun kechikdi`;
  if (d === 0) return "bugun";
  if (d === 1) return "ertaga";
  return `${d} kun qoldi`;
}

/** Toshkent vaqti bo'yicha kun chegaralari (UTC+5, yozgi vaqt yo'q) */
export const TZ_OFFSET_MIN = 300;
export function dayRange(isoDate: string, offsetMin = TZ_OFFSET_MIN): { start: Date; end: Date } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) throw new RangeError("Sana YYYY-MM-DD bo'lishi kerak");
  const start = new Date(`${isoDate}T00:00:00.000Z`);
  if (Number.isNaN(start.getTime())) throw new RangeError("Sana noto'g'ri");
  start.setUTCMinutes(start.getUTCMinutes() - offsetMin);
  return { start, end: new Date(start.getTime() + 86_400_000) };
}
export function todayIso(now = new Date(), offsetMin = TZ_OFFSET_MIN): string {
  return new Date(now.getTime() + offsetMin * 60_000).toISOString().slice(0, 10);
}
