import { Body, Controller, Get, Module, NotFoundException, Param, Patch } from "@nestjs/common";
import { z } from "zod";
import { payrollBalance, type PayrollKind } from "@ip/core";
import { PrismaService } from "../prisma/prisma.service";
import { AuditService } from "../common/audit";
import { AuthUser, CurrentUser, ZodPipe, tiyin } from "../common/http";
import { Perm, PermissionsService } from "../access/access.module";

/** Ikkinchi bosqich (Telegram kod) majburiy rollar — auth.service bilan bir xil */
const TWO_FACTOR_ROLES = new Set(["OWNER", "ACCOUNTANT", "WAREHOUSE"]);
const DEPARTMENT: Record<string, string> = {
  OWNER: "office", ACCOUNTANT: "office", MANAGER: "sales", DESIGNER: "sales", MEASURER: "sales",
  PRODUCTION: "prod", INSTALLER: "mont", FOREMAN: "mont", DRIVER: "mont", WAREHOUSE: "stock", SUPPLY: "stock",
};

const LeaveDto = z.object({ until: z.coerce.date().nullable() });

/**
 * Jamoa paneli: kim bugun qayerda, yuklamasi, oy ishbayi, ish haqi qoldig'i va kirish xavfsizligi.
 * Pul ustunlari faqat ish haqi huquqi bilan qaytadi.
 */
@Controller("team")
export class TeamController {
  constructor(private readonly prisma: PrismaService, private readonly perms: PermissionsService, private readonly audit: AuditService) {}

  @Perm("staff.manage", "payroll.view", "payroll.manage") @Get("overview")
  async overview(@CurrentUser() u: AuthUser) {
    const now = new Date();
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1) - 5 * 3600_000);
    const showMoney = (await this.perms.has(u, "payroll.view")) || (await this.perms.has(u, "payroll.manage"));
    const [staff, wo, tasks, eventsNow, eventsToday, pay, payMonth] = await Promise.all([
      this.prisma.user.findMany({
        where: { role: { not: "CLIENT" } },
        orderBy: [{ isActive: "desc" }, { name: "asc" }],
        select: { id: true, name: true, username: true, phone: true, role: true, region: true, isActive: true, telegramId: true, mustChangePassword: true, lockedUntil: true, lastLoginAt: true, onLeaveUntil: true },
      }),
      this.prisma.workOrder.groupBy({ by: ["assigneeId"], where: { status: "ACTIVE", assigneeId: { not: null } }, _count: { _all: true } }),
      this.prisma.task.groupBy({ by: ["assigneeId"], where: { status: "OPEN", assigneeId: { not: null } }, _count: { _all: true } }),
      this.prisma.scheduleEvent.findMany({ where: { status: "PLANNED", startsAt: { lte: now }, endsAt: { gte: now }, assigneeId: { not: null } }, select: { assigneeId: true } }),
      this.prisma.scheduleEvent.groupBy({ by: ["assigneeId"], where: { status: "PLANNED", startsAt: { gte: new Date(now.getTime() - 12 * 3600_000), lte: new Date(now.getTime() + 12 * 3600_000) }, assigneeId: { not: null } }, _count: { _all: true } }),
      showMoney ? this.prisma.payrollEntry.groupBy({ by: ["userId", "kind"], where: { isVoid: false }, _sum: { amountTiyin: true } }) : Promise.resolve([]),
      showMoney ? this.prisma.payrollEntry.groupBy({ by: ["userId"], where: { isVoid: false, kind: { in: ["EARNING", "BONUS"] }, createdAt: { gte: monthStart } }, _sum: { amountTiyin: true } }) : Promise.resolve([]),
    ]);
    const count = (rows: { assigneeId: string | null; _count: { _all: number } }[], id: string) => rows.find((r) => r.assigneeId === id)?._count._all ?? 0;
    const onSite = new Set(eventsNow.map((e) => e.assigneeId));

    const people = staff.map((s) => {
      const active = count(wo, s.id) + count(tasks, s.id) + count(eventsToday, s.id);
      const status = !s.isActive ? "blocked" : s.onLeaveUntil && s.onLeaveUntil > now ? "leave" : onSite.has(s.id) ? "onsite" : "work";
      const entries = pay.filter((p) => p.userId === s.id).map((p) => ({ kind: p.kind as PayrollKind, amountTiyin: tiyin(p._sum.amountTiyin ?? 0n) }));
      const needs2fa = TWO_FACTOR_ROLES.has(s.role);
      return {
        id: s.id, name: s.name, username: s.username, phone: s.phone, role: s.role, region: s.region, isActive: s.isActive,
        department: DEPARTMENT[s.role] ?? "office",
        status, onLeaveUntil: s.onLeaveUntil,
        activeItems: active,
        // 5 ta faol ish — 100% yuklama (taxminiy ko'rsatkich)
        loadPct: Math.min(100, active * 20),
        ...(showMoney
          ? { monthEarnedTiyin: tiyin(payMonth.find((p) => p.userId === s.id)?._sum.amountTiyin ?? 0n), balanceTiyin: payrollBalance(entries) }
          : {}),
        security: {
          needs2fa,
          telegramLinked: s.telegramId !== null,
          mustChangePassword: s.mustChangePassword,
          locked: !!s.lockedUntil && s.lockedUntil > now,
          lastLoginAt: s.lastLoginAt,
        },
      };
    });
    const act = people.filter((p) => p.isActive);
    const roles = Object.entries(act.reduce<Record<string, number>>((m, p) => ((m[p.role] = (m[p.role] ?? 0) + 1), m), {})).map(([role, n]) => ({ role, n }));
    return {
      people,
      roles,
      totals: {
        active: act.length,
        atWork: act.filter((p) => p.status === "work" || p.status === "onsite").length,
        onSite: act.filter((p) => p.status === "onsite").length,
        onLeave: act.filter((p) => p.status === "leave").length,
        departments: new Set(act.map((p) => p.department)).size,
        ...(showMoney
          ? {
              monthEarnedTiyin: people.reduce((s, p) => s + (p.monthEarnedTiyin ?? 0), 0),
              toPayTiyin: people.reduce((s, p) => s + Math.max(0, p.balanceTiyin ?? 0), 0),
            }
          : {}),
      },
      security: {
        twoFactorRequired: act.filter((p) => p.security.needs2fa).length,
        twoFactorLinked: act.filter((p) => p.security.needs2fa && p.security.telegramLinked).length,
        missing2fa: act.filter((p) => p.security.needs2fa && !p.security.telegramLinked).map((p) => ({ id: p.id, name: p.name, role: p.role })),
        mustChangePassword: act.filter((p) => p.security.mustChangePassword).length,
        locked: act.filter((p) => p.security.locked).length,
      },
    };
  }

  /** Ta'til / kasallik: shu sanagacha jadvalga tayinlab bo'lmaydi */
  @Perm("staff.manage") @Patch(":id/leave")
  async leave(@CurrentUser() u: AuthUser, @Param("id", new ZodPipe(z.string().cuid())) id: string, @Body(new ZodPipe(LeaveDto)) d: z.infer<typeof LeaveDto>) {
    const r = await this.prisma.user.updateMany({ where: { id, role: { not: "CLIENT" } }, data: { onLeaveUntil: d.until } });
    if (!r.count) throw new NotFoundException();
    await this.audit.record(u.id, "staff.leave", "user", id, { until: d.until });
    return { id, onLeaveUntil: d.until };
  }
}

@Module({ controllers: [TeamController] })
export class TeamModule {}
