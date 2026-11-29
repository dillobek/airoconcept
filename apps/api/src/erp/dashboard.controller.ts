import { Controller, Get, Query } from "@nestjs/common";
import { z } from "zod";
import type { OrderStatus } from "@prisma/client";
import { EVENT_KIND_LABEL_UZ, eventGroup, todayIso, dayRange, type EventKind } from "@ip/core";
import { PrismaService } from "../prisma/prisma.service";
import { AuthUser, CurrentUser, ZodPipe, tiyin } from "../common/http";
import { Perm, PermissionsService } from "../access/access.module";
import type { Permission } from "@ip/core";

const Period = z.enum(["today", "week", "month"]).default("month");
const ACTIVE: OrderStatus[] = ["PLACED", "MEASUREMENT_SCHEDULED", "MEASURED", "CONTRACT_SIGNED", "DEPOSIT_PAID", "IN_PRODUCTION", "READY", "DELIVERY_SCHEDULED", "DELIVERED", "INSTALLED"];
const DAY = 86_400_000;
const TZ = 5 * 3600_000;

/** Toshkent vaqtida davr boshi va oldingi davr boshi */
function periodRange(p: "today" | "week" | "month", now = new Date()) {
  const local = new Date(now.getTime() + TZ);
  const startOfDay = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - TZ;
  if (p === "today") return { from: new Date(startOfDay), prevFrom: new Date(startOfDay - DAY), len: DAY };
  if (p === "week") {
    const dow = (local.getUTCDay() + 6) % 7; // dushanba = 0
    const from = startOfDay - dow * DAY;
    return { from: new Date(from), prevFrom: new Date(from - 7 * DAY), len: 7 * DAY };
  }
  const from = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1) - TZ;
  const prevFrom = Date.UTC(local.getUTCFullYear(), local.getUTCMonth() - 1, 1) - TZ;
  return { from: new Date(from), prevFrom: new Date(prevFrom), len: from - prevFrom };
}

const MONTH_UZ = ["Yan", "Fev", "Mar", "Apr", "May", "Iyn", "Iyl", "Avg", "Sen", "Okt", "Noy", "Dek"];

/**
 * Bosh panel: CRM (voronka, konversiya), Koordinator (bugungi jadval), ERP (sex, ombor), Moliya, Jamoa.
 * Har bir blok faqat tegishli huquq bilan qaytadi — menejer pul ko'rsatkichlarini, omborchi savdoni ko'rmaydi.
 */
@Controller("erp")
export class DashboardController {
  constructor(private readonly prisma: PrismaService, private readonly perms: PermissionsService) {}

  private async can(u: AuthUser, ...p: Permission[]) {
    for (const x of p) if (await this.perms.has(u, x)) return true;
    return false;
  }

  @Perm("dashboard.view") @Get("dashboard")
  async dashboard(@CurrentUser() u: AuthUser, @Query("period", new ZodPipe(Period)) period: "today" | "week" | "month") {
    const now = new Date();
    const { from, prevFrom } = periodRange(period, now);
    const [seeSales, seeCoord, seeProd, seeStock, seeMoney, seeTeam] = await Promise.all([
      this.can(u, "orders.view_all", "orders.manage"),
      this.can(u, "coordination.view"),
      this.can(u, "production.view", "production.manage"),
      this.can(u, "inventory.view"),
      this.can(u, "finance.view"),
      this.can(u, "staff.manage", "payroll.view"),
    ]);
    const out: Record<string, unknown> = { period, generatedAt: now };
    const alerts: { level: "warn" | "bad"; title: string; sub: string; action: string; href: string }[] = [];

    // ---------------- CRM ----------------
    if (seeSales) {
      const since90 = new Date(now.getTime() - 90 * DAY);
      const [byStatus, newOrders, created90, signed90, avgEst, completed] = await Promise.all([
        this.prisma.order.groupBy({ by: ["status"], _count: { _all: true } }),
        this.prisma.order.count({ where: { createdAt: { gte: from } } }),
        this.prisma.order.count({ where: { createdAt: { gte: since90 } } }),
        this.prisma.orderStatusHistory.count({ where: { to: "CONTRACT_SIGNED", createdAt: { gte: since90 } } }),
        this.prisma.estimate.aggregate({ where: { status: "APPROVED", createdAt: { gte: since90 } }, _avg: { totalTiyin: true } }),
        this.prisma.orderStatusHistory.findMany({ where: { to: "COMPLETED", createdAt: { gte: since90 } }, select: { createdAt: true, order: { select: { createdAt: true } } }, take: 500 }),
      ]);
      const funnel = Object.fromEntries(byStatus.map((s) => [s.status, s._count._all]));
      out.sales = {
        ordersByStatus: funnel,
        activeOrders: ACTIVE.reduce((s, k) => s + (funnel[k] ?? 0), 0),
        newOrders,
        conversionPct: created90 ? Math.round((signed90 / created90) * 100) : null,
        avgCheckTiyin: avgEst._avg.totalTiyin ? Math.round(Number(avgEst._avg.totalTiyin)) : null,
        cycleDays: completed.length ? Math.round(completed.reduce((s, c) => s + (c.createdAt.getTime() - c.order.createdAt.getTime()), 0) / completed.length / DAY) : null,
      };
    }

    // ---------------- Koordinator ----------------
    if (seeCoord) {
      const { start, end } = dayRange(todayIso(now));
      const events = await this.prisma.scheduleEvent.findMany({
        where: { status: { not: "CANCELLED" }, startsAt: { lt: end }, endsAt: { gt: start } },
        orderBy: { startsAt: "asc" },
        take: 50,
        select: { id: true, kind: true, title: true, startsAt: true, endsAt: true, address: true, status: true, order: { select: { id: true, number: true } }, assignee: { select: { name: true } }, vehicle: { select: { plate: true } } },
      });
      const unassigned = events.filter((e) => !e.assignee && e.kind !== "SUPPLY" && e.status === "PLANNED");
      out.today = {
        count: events.length,
        unassigned: unassigned.length,
        events: events.slice(0, 6).map((e) => ({ ...e, kindLabel: EVENT_KIND_LABEL_UZ[e.kind as EventKind], group: eventGroup(e.kind as EventKind) })),
      };
      for (const e of unassigned.slice(0, 2))
        alerts.push({ level: "bad", title: `${e.order ? `#${e.order.number} ` : ""}${EVENT_KIND_LABEL_UZ[e.kind as EventKind].toLowerCase()}iga odam yo'q`, sub: `Bugun ${new Intl.DateTimeFormat("uz-UZ", { timeZone: "Asia/Tashkent", hour: "2-digit", minute: "2-digit" }).format(e.startsAt)}${e.address ? ` · ${e.address}` : ""}`, action: "Tayinlash", href: "/koordinator" });
    }

    // ---------------- Sex ----------------
    if (seeProd) {
      const [byStage, late] = await Promise.all([
        this.prisma.workOrder.groupBy({ by: ["stage"], where: { status: "ACTIVE" }, _count: { _all: true } }),
        this.prisma.workOrder.count({ where: { status: "ACTIVE", dueAt: { lt: now } } }),
      ]);
      const total = byStage.reduce((s, x) => s + x._count._all, 0);
      const workers = await this.prisma.user.count({ where: { isActive: true, role: "PRODUCTION" } });
      out.production = {
        workOrdersByStage: Object.fromEntries(byStage.map((s) => [s.stage, s._count._all])),
        active: total,
        late,
        // Ustaga 2 ta faol topshiriq — 100% bandlik (taxminiy)
        utilizationPct: workers ? Math.min(100, Math.round((total / (workers * 2)) * 100)) : null,
      };
      if (late) alerts.push({ level: "warn", title: `Sexda ${late} ta topshiriq muddatdan o'tdi`, sub: "Ustalarni qayta taqsimlang yoki mijozga xabar bering", action: "Sex", href: "/ishlab-chiqarish" });
    }

    // ---------------- Ombor ----------------
    if (seeStock) {
      const items = await this.prisma.stockItem.findMany({ where: { isActive: true, minQtyMilli: { gt: 0 } }, include: { balances: true }, take: 2000 });
      const low = items
        .map((i) => {
          const avail = i.balances.reduce((s, b) => s + b.qtyMilli - b.reservedMilli, 0);
          return { id: i.id, name: i.name, unit: i.unit, availableMilli: avail, minQtyMilli: i.minQtyMilli, pct: Math.round((avail / i.minQtyMilli) * 100) };
        })
        .filter((x) => x.availableMilli < x.minQtyMilli)
        .sort((a, b) => a.pct - b.pct);
      const openPo = await this.prisma.purchaseOrder.count({ where: { status: { in: ["ORDERED", "PARTIAL"] } } });
      out.stock = { lowCount: low.length, low: low.slice(0, 4), openPurchaseOrders: openPo };
      if (low[0]) alerts.push({ level: "warn", title: `${low[0].name} — minimal qoldiqdan kam`, sub: low.length > 1 ? `Yana ${low.length - 1} ta mahsulot kam qolgan` : "Xarid buyurtmasini tuzing", action: "Xarid", href: "/taminot" });
    }

    // ---------------- Moliya ----------------
    if (seeMoney) {
      const sixFrom = periodRange("month", new Date(now.getTime() - 150 * DAY)).from;
      const [cur, prev, cash, pending, rows, orders] = await Promise.all([
        this.prisma.financeEntry.aggregate({ where: { status: "CONFIRMED", kind: "INCOME", occurredAt: { gte: from } }, _sum: { amountTiyin: true } }),
        this.prisma.financeEntry.aggregate({ where: { status: "CONFIRMED", kind: "INCOME", occurredAt: { gte: prevFrom, lt: from } }, _sum: { amountTiyin: true } }),
        this.prisma.financeEntry.groupBy({ by: ["kind"], where: { status: "CONFIRMED" }, _sum: { amountTiyin: true } }),
        this.prisma.financeEntry.aggregate({ where: { status: "PENDING_APPROVAL" }, _count: { _all: true }, _sum: { amountTiyin: true } }),
        this.prisma.financeEntry.findMany({ where: { status: "CONFIRMED", occurredAt: { gte: sixFrom } }, select: { kind: true, amountTiyin: true, occurredAt: true }, take: 50_000 }),
        this.prisma.order.findMany({
          where: { status: { notIn: ["CANCELLED"] }, estimates: { some: { status: "APPROVED" } } },
          select: { estimates: { where: { status: "APPROVED" }, select: { totalTiyin: true }, take: 1 }, payments: { where: { status: "PAID" }, select: { amountTiyin: true } } },
          take: 2000,
        }),
      ]);
      const inc = tiyin(cur._sum.amountTiyin ?? 0n);
      const prevInc = tiyin(prev._sum.amountTiyin ?? 0n);
      const sum = (k: string) => tiyin(cash.find((c) => c.kind === k)?._sum.amountTiyin ?? 0n);
      const months: { key: string; label: string; incomeTiyin: number; expenseTiyin: number }[] = [];
      for (let i = 5; i >= 0; i--) {
        const local = new Date(now.getTime() + TZ);
        const d = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() - i, 1));
        months.push({ key: d.toISOString().slice(0, 7), label: MONTH_UZ[d.getUTCMonth()]!, incomeTiyin: 0, expenseTiyin: 0 });
      }
      for (const r of rows) {
        const key = new Date(r.occurredAt.getTime() + TZ).toISOString().slice(0, 7);
        const m = months.find((x) => x.key === key);
        if (m) m[r.kind === "INCOME" ? "incomeTiyin" : "expenseTiyin"] += tiyin(r.amountTiyin);
      }
      const debt = orders.reduce((s, o) => {
        const total = o.estimates[0]?.totalTiyin ?? 0n;
        const paid = o.payments.reduce((x, p) => x + p.amountTiyin, 0n);
        return s + (total > paid ? total - paid : 0n);
      }, 0n);
      out.finance = {
        incomeTiyin: inc,
        changePct: prevInc ? Math.round(((inc - prevInc) / prevInc) * 100) : null,
        cashTiyin: sum("INCOME") - sum("EXPENSE"),
        pendingApprovals: pending._count._all,
        pendingTiyin: tiyin(pending._sum.amountTiyin ?? 0n),
        receivableTiyin: tiyin(debt),
        months,
      };
      if (pending._count._all) alerts.unshift({ level: "warn", title: `${pending._count._all} ta xarajat tasdiq kutmoqda`, sub: `Jami ${Math.round(tiyin(pending._sum.amountTiyin ?? 0n) / 100).toLocaleString("ru-RU")} so'm`, action: "Ko'rish", href: "/moliya" });
    }

    // ---------------- Jamoa ----------------
    if (seeTeam) {
      const [staff, wo, ev] = await Promise.all([
        this.prisma.user.findMany({ where: { isActive: true, role: { notIn: ["CLIENT"] } }, select: { id: true, name: true, role: true, onLeaveUntil: true } }),
        this.prisma.workOrder.groupBy({ by: ["assigneeId"], where: { status: "ACTIVE", assigneeId: { not: null } }, _count: { _all: true } }),
        this.prisma.scheduleEvent.findMany({ where: { status: "PLANNED", startsAt: { lte: now }, endsAt: { gte: now } }, select: { assigneeId: true } }),
      ]);
      const onSite = new Set(ev.map((e) => e.assigneeId));
      const leave = staff.filter((s) => s.onLeaveUntil && s.onLeaveUntil > now);
      const load = staff
        .map((s) => ({ id: s.id, name: s.name, role: s.role, loadPct: Math.min(100, (wo.find((w) => w.assigneeId === s.id)?._count._all ?? 0) * 35 + (onSite.has(s.id) ? 30 : 0)) }))
        .sort((a, b) => b.loadPct - a.loadPct)
        .slice(0, 4);
      out.team = { atWork: staff.length - leave.length, onLeave: leave.length, onSite: staff.filter((s) => onSite.has(s.id)).length, top: load };
    }

    out.alerts = alerts.slice(0, 5);
    return out;
  }

  /** Yon menyudagi raqamlar: faqat foydalanuvchi ko'ra oladigan bo'limlar */
  @Get("badges")
  async badges(@CurrentUser() u: AuthUser) {
    if (u.role === "CLIENT") return {};
    const out: Record<string, number> = {};
    if (await this.can(u, "orders.view_all", "orders.manage")) out.leads = await this.prisma.order.count({ where: { status: "PLACED" } });
    if (await this.can(u, "coordination.view")) {
      const { start, end } = dayRange(todayIso());
      out.coord = await this.prisma.scheduleEvent.count({ where: { status: "PLANNED", assigneeId: null, kind: { not: "SUPPLY" }, startsAt: { lt: end }, endsAt: { gt: start } } });
    }
    if (await this.can(u, "inventory.view")) {
      const items = await this.prisma.stockItem.findMany({ where: { isActive: true, minQtyMilli: { gt: 0 } }, select: { minQtyMilli: true, balances: { select: { qtyMilli: true, reservedMilli: true } } }, take: 2000 });
      out.stock = items.filter((i) => i.balances.reduce((s, b) => s + b.qtyMilli - b.reservedMilli, 0) < i.minQtyMilli).length;
    }
    out.tasks = await this.prisma.task.count({ where: { status: "OPEN", OR: [{ assigneeId: u.id }, { assigneeId: null, role: u.role }] } });
    return Object.fromEntries(Object.entries(out).filter(([, v]) => v > 0));
  }
}
