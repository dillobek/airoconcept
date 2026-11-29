import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Injectable, Module, NotFoundException, Param, Patch, Post, Query } from "@nestjs/common";
import { z } from "zod";
import type { EventKind, OrderStatus, Prisma } from "@prisma/client";
import {
  EVENT_KINDS, EVENT_KIND_LABEL_UZ, dayRange, findConflicts, handoffFor, orderRisk, todayIso, validateSlot, waitedLabelUz, daysLeftLabelUz,
  type EventKind as CoreEventKind,
} from "@ip/core";
import { PrismaService } from "../prisma/prisma.service";
import { AuditService } from "../common/audit";
import { AuthUser, CurrentUser, ZodPipe } from "../common/http";
import { Perm, PermissionsService } from "../access/access.module";
import { NotificationsService } from "../notifications/notifications.module";

const cuid = z.string().cuid();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Sana YYYY-MM-DD");

const EventDto = z.object({
  kind: z.enum(EVENT_KINDS),
  title: z.string().trim().min(2).max(140),
  startsAt: z.coerce.date(),
  endsAt: z.coerce.date(),
  orderNumber: z.number().int().min(1).nullable().optional(),
  assigneeId: cuid.nullable().optional(),
  vehicleId: cuid.nullable().optional(),
  address: z.string().trim().max(200).default(""),
  note: z.string().trim().max(500).default(""),
  /** To'qnashuvni bila turib saqlash */
  force: z.boolean().default(false),
});
const EventPatch = z.object({
  title: z.string().trim().min(2).max(140).optional(),
  startsAt: z.coerce.date().optional(),
  endsAt: z.coerce.date().optional(),
  assigneeId: cuid.nullable().optional(),
  vehicleId: cuid.nullable().optional(),
  address: z.string().trim().max(200).optional(),
  note: z.string().trim().max(500).optional(),
  status: z.enum(["PLANNED", "DONE", "CANCELLED"]).optional(),
  force: z.boolean().default(false),
});
const VehicleDto = z.object({ plate: z.string().trim().toUpperCase().regex(/^[0-9A-Z ]{5,12}$/, "Davlat raqami noto'g'ri"), name: z.string().trim().min(2).max(60) });
const DueDto = z.object({ dueAt: z.coerce.date().nullable() });

/** Jadvalda ko'rinadigan rollar (dalaga chiqadiganlar) */
const FIELD_ROLES = ["MEASURER", "DESIGNER", "INSTALLER", "FOREMAN", "DRIVER"] as const;
const ACTIVE_STATUSES: OrderStatus[] = ["PLACED", "MEASUREMENT_SCHEDULED", "MEASURED", "CONTRACT_SIGNED", "DEPOSIT_PAID", "IN_PRODUCTION", "READY", "DELIVERY_SCHEDULED", "DELIVERED", "INSTALLED"];

const fmtWhen = (d: Date) =>
  new Intl.DateTimeFormat("uz-UZ", { timeZone: "Asia/Tashkent", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(d);

@Injectable()
export class CoordinationService {
  constructor(private readonly prisma: PrismaService, private readonly notify: NotificationsService, private readonly audit: AuditService) {}

  private readonly include = {
    order: { select: { id: true, number: true, address: true, client: { select: { name: true } } } },
    assignee: { select: { id: true, name: true, role: true } },
    vehicle: { select: { id: true, plate: true, name: true } },
  } satisfies Prisma.ScheduleEventInclude;

  async day(date: string) {
    const { start, end } = range(date);
    const [users, vehicles, events] = await Promise.all([
      this.prisma.user.findMany({
        where: { isActive: true, role: { in: [...FIELD_ROLES] } },
        select: { id: true, name: true, role: true, onLeaveUntil: true },
        orderBy: [{ role: "asc" }, { name: "asc" }],
      }),
      this.prisma.vehicle.findMany({ where: { isActive: true }, orderBy: { plate: "asc" } }),
      this.prisma.scheduleEvent.findMany({ where: { startsAt: { lt: end }, endsAt: { gt: start }, status: { not: "CANCELLED" } }, include: this.include, orderBy: { startsAt: "asc" } }),
    ]);
    // Jadvalda yo'q rol (masalan, menejer) tayinlangan bo'lsa ham qator chiqsin
    const extra = events.filter((e) => e.assignee && !users.some((u) => u.id === e.assignee!.id)).map((e) => ({ id: e.assignee!.id, name: e.assignee!.name, role: e.assignee!.role, onLeaveUntil: null }));
    const people = [...users, ...extra.filter((x, i, a) => a.findIndex((y) => y.id === x.id) === i)];
    return {
      date,
      dayStart: start,
      resources: [
        ...people.map((u) => ({ type: "user" as const, id: u.id, name: u.name, role: u.role, onLeave: !!u.onLeaveUntil && u.onLeaveUntil > start })),
        ...vehicles.map((v) => ({ type: "vehicle" as const, id: v.id, name: v.plate, role: v.name, onLeave: false })),
      ],
      events,
      unassigned: events.filter((e) => !e.assigneeId && e.kind !== "SUPPLY").length,
    };
  }

  mine(userId: string, date: string) {
    const { start, end } = range(date);
    return this.prisma.scheduleEvent.findMany({
      where: { assigneeId: userId, startsAt: { lt: end }, endsAt: { gt: start }, status: { not: "CANCELLED" } },
      include: this.include,
      orderBy: { startsAt: "asc" },
    });
  }

  private async conflicts(c: { id?: string; startsAt: Date; endsAt: Date; assigneeId?: string | null; vehicleId?: string | null }) {
    if (!c.assigneeId && !c.vehicleId) return [];
    const around = await this.prisma.scheduleEvent.findMany({
      where: {
        status: { not: "CANCELLED" },
        startsAt: { lt: c.endsAt },
        endsAt: { gt: c.startsAt },
        OR: [...(c.assigneeId ? [{ assigneeId: c.assigneeId }] : []), ...(c.vehicleId ? [{ vehicleId: c.vehicleId }] : [])],
      },
      select: { id: true, startsAt: true, endsAt: true, assigneeId: true, vehicleId: true, status: true, title: true },
    });
    return findConflicts(around, c).map((x) => ({ ...x, title: around.find((a) => a.id === x.eventId)?.title ?? "" }));
  }

  private async assertAssignee(id: string | null | undefined, at: Date) {
    if (!id) return;
    const u = await this.prisma.user.findUnique({ where: { id }, select: { role: true, isActive: true, onLeaveUntil: true } });
    if (!u || !u.isActive || u.role === "CLIENT") throw new BadRequestException("Xodim topilmadi");
    if (u.onLeaveUntil && u.onLeaveUntil > at) throw new ConflictException("Xodim shu kuni ta'tilda");
  }

  async create(user: AuthUser, d: z.infer<typeof EventDto>) {
    const bad = validateSlot(d);
    if (bad) throw new BadRequestException(bad);
    let orderId: string | null = null;
    let order: { id: string; address: string } | null = null;
    if (d.orderNumber) {
      order = await this.prisma.order.findUnique({ where: { number: d.orderNumber }, select: { id: true, address: true, status: true } });
      if (!order) throw new NotFoundException("Buyurtma topilmadi");
      orderId = order.id;
    }
    await this.assertAssignee(d.assigneeId, d.startsAt);
    if (d.vehicleId && !(await this.prisma.vehicle.count({ where: { id: d.vehicleId, isActive: true } }))) throw new BadRequestException("Mashina topilmadi");
    const clash = await this.conflicts(d);
    if (clash.length && !d.force) throw new ConflictException({ message: "Shu vaqtda band", conflicts: clash });

    const ev = await this.prisma.$transaction(async (tx) => {
      const e = await tx.scheduleEvent.create({
        data: {
          kind: d.kind, title: d.title, startsAt: d.startsAt, endsAt: d.endsAt, orderId, assigneeId: d.assigneeId ?? null, vehicleId: d.vehicleId ?? null,
          address: d.address || order?.address || "", note: d.note, createdById: user.id,
        },
        include: this.include,
      });
      // O'lchov tadbiri buyurtma kartasidagi o'lchov vaqti va o'lchovchini ham yangilaydi
      if (d.kind === "MEASURE" && orderId) {
        await tx.order.update({ where: { id: orderId }, data: { measurementAt: d.startsAt, ...(d.assigneeId ? { measurerId: d.assigneeId } : {}) } });
        const moved = await tx.order.updateMany({ where: { id: orderId, status: "PLACED" }, data: { status: "MEASUREMENT_SCHEDULED" } });
        if (moved.count) await tx.orderStatusHistory.create({ data: { orderId, from: "PLACED", to: "MEASUREMENT_SCHEDULED", actorId: user.id, note: "Koordinator jadvalidan" } });
      }
      return e;
    });
    await this.audit.record(user.id, "event.create", "scheduleEvent", ev.id, { kind: d.kind, forced: clash.length > 0 });
    if (ev.assigneeId) await this.tell(ev.assigneeId, "event_assigned", ev);
    return ev;
  }

  async update(user: AuthUser, id: string, d: z.infer<typeof EventPatch>) {
    const cur = await this.prisma.scheduleEvent.findUnique({ where: { id } });
    if (!cur) throw new NotFoundException();
    if (cur.status !== "PLANNED" && d.status !== "PLANNED") throw new ConflictException("Yakunlangan yoki bekor qilingan tadbirni o'zgartirib bo'lmaydi");
    const next = {
      id, startsAt: d.startsAt ?? cur.startsAt, endsAt: d.endsAt ?? cur.endsAt,
      assigneeId: d.assigneeId === undefined ? cur.assigneeId : d.assigneeId,
      vehicleId: d.vehicleId === undefined ? cur.vehicleId : d.vehicleId,
    };
    const bad = validateSlot(next);
    if (bad) throw new BadRequestException(bad);
    const moved = d.startsAt || d.endsAt || d.assigneeId !== undefined || d.vehicleId !== undefined;
    if (moved && (d.status ?? "PLANNED") === "PLANNED") {
      if (d.assigneeId) await this.assertAssignee(d.assigneeId, next.startsAt);
      const clash = await this.conflicts(next);
      if (clash.length && !d.force) throw new ConflictException({ message: "Shu vaqtda band", conflicts: clash });
    }
    const { force: _f, ...data } = d;
    const ev = await this.prisma.scheduleEvent.update({
      where: { id },
      data: { ...data, ...(d.status === "DONE" ? { doneAt: new Date() } : {}) },
      include: this.include,
    });
    if (cur.kind === "MEASURE" && cur.orderId && (d.startsAt || d.assigneeId)) {
      await this.prisma.order.update({ where: { id: cur.orderId }, data: { measurementAt: ev.startsAt, ...(ev.assigneeId ? { measurerId: ev.assigneeId } : {}) } });
    }
    await this.audit.record(user.id, "event.update", "scheduleEvent", id, data);
    if (ev.assigneeId && moved && ev.status === "PLANNED") await this.tell(ev.assigneeId, ev.assigneeId === cur.assigneeId ? "event_changed" : "event_assigned", ev);
    return ev;
  }

  private async tell(userId: string, template: string, e: { kind: EventKind; startsAt: Date; title: string; address: string }) {
    await this.notify
      .toUser(userId, template, { kind: EVENT_KIND_LABEL_UZ[e.kind as CoreEventKind], when: fmtWhen(e.startsAt), title: e.title, address: e.address || "—" }, ["TELEGRAM"])
      .catch(() => undefined);
  }

  /** Bir bo'limdan keyingisiga o'tishi kerak bo'lgan buyurtmalar */
  async handoffs() {
    const now = new Date();
    const orders = await this.prisma.order.findMany({
      where: { status: { in: ACTIVE_STATUSES } },
      select: {
        id: true, number: true, status: true, address: true, createdAt: true,
        client: { select: { name: true } },
        history: { orderBy: { createdAt: "desc" }, take: 1, select: { createdAt: true } },
        events: { where: { status: "PLANNED", startsAt: { gte: new Date(now.getTime() - 12 * 3600_000) } }, select: { kind: true, startsAt: true } },
      },
      take: 500,
    });
    return orders
      .map((o) => {
        const h = handoffFor(o.status, o.history[0]?.createdAt ?? o.createdAt, now, o.events.map((e) => e.kind as CoreEventKind));
        return h && !h.planned ? { orderId: o.id, number: o.number, client: o.client.name, address: o.address, status: o.status, ...h, waitedLabel: waitedLabelUz(h.waitedHours) } : null;
      })
      .filter((x): x is NonNullable<typeof x> => !!x)
      .sort((a, b) => Number(b.overdue) - Number(a.overdue) || b.waitedHours - a.waitedHours)
      .slice(0, 30);
  }

  /** Muddat xavfi: va'da qilingan sana yaqin, sex kechikmoqda yoki montajga odam yo'q */
  async risks() {
    const now = new Date();
    const orders = await this.prisma.order.findMany({
      where: { status: { in: ACTIVE_STATUSES }, dueAt: { not: null, lt: new Date(now.getTime() + 21 * 86_400_000) } },
      select: {
        id: true, number: true, status: true, address: true, createdAt: true, dueAt: true,
        client: { select: { name: true } },
        workOrders: { where: { status: "ACTIVE" }, select: { dueAt: true, stage: true } },
        events: { where: { status: "PLANNED", assigneeId: null, kind: { in: ["INSTALL", "MEASURE"] } }, select: { id: true } },
        tasks: { where: { status: "OPEN", role: "SUPPLY" }, select: { id: true } },
      },
      take: 300,
    });
    const out = orders.map((o) => {
      const late = o.workOrders.filter((w) => w.dueAt && w.dueAt < now).length;
      const blocked = o.events.length > 0 || o.tasks.length > 0;
      const r = orderRisk(o.createdAt, o.dueAt!, now, { lateWorkOrders: late, blocked });
      const why = o.events.length ? "Tadbirga odam tayinlanmagan" : o.tasks.length ? "Material yoki mebel xaridi kutilmoqda" : late ? `Sexda ${late} ta topshiriq kechikmoqda` : r.daysLeft < 0 ? "Va'da qilingan muddat o'tdi" : "Muddat yaqin";
      return { orderId: o.id, number: o.number, client: o.client.name, address: o.address, status: o.status, dueAt: o.dueAt, ...r, daysLeftLabel: daysLeftLabelUz(r.daysLeft), why };
    });
    const w = { bad: 0, warn: 1, ok: 2 } as const;
    return out.filter((x) => x.level !== "ok").sort((a, b) => w[a.level] - w[b.level] || a.daysLeft - b.daysLeft).slice(0, 20);
  }
}

function range(date: string) {
  try {
    return dayRange(date);
  } catch (e) {
    throw new BadRequestException((e as Error).message);
  }
}

@Controller("coord")
export class CoordinationController {
  constructor(private readonly svc: CoordinationService, private readonly prisma: PrismaService, private readonly perms: PermissionsService) {}

  @Perm("coordination.view") @Get("day")
  day(@Query("date", new ZodPipe(isoDate.optional())) date?: string) {
    return this.svc.day(date ?? todayIso());
  }

  /** Har bir xodim o'z kunini ko'radi (huquqsiz) */
  @Get("mine")
  async mine(@CurrentUser() u: AuthUser, @Query("date", new ZodPipe(isoDate.optional())) date?: string) {
    if (u.role === "CLIENT") throw new ForbiddenException();
    return this.svc.mine(u.id, date ?? todayIso());
  }

  @Perm("coordination.manage") @Post("events")
  create(@CurrentUser() u: AuthUser, @Body(new ZodPipe(EventDto)) d: z.infer<typeof EventDto>) {
    return this.svc.create(u, d);
  }

  /** Rejalovchi hammasini o'zgartiradi; tayinlangan xodim faqat "bajarildi" deb belgilaydi */
  @Patch("events/:id")
  async update(@CurrentUser() u: AuthUser, @Param("id", new ZodPipe(cuid)) id: string, @Body(new ZodPipe(EventPatch)) d: z.infer<typeof EventPatch>) {
    if (!(await this.perms.has(u, "coordination.manage"))) {
      const ev = await this.prisma.scheduleEvent.findUnique({ where: { id }, select: { assigneeId: true } });
      const onlyDone = Object.keys(d).every((k) => k === "status" || k === "force") && d.status === "DONE";
      if (!ev || ev.assigneeId !== u.id || !onlyDone) throw new ForbiddenException("Bu amal uchun huquqingiz yo'q");
    }
    return this.svc.update(u, id, d);
  }

  @Perm("coordination.view") @Get("handoffs")
  handoffs() {
    return this.svc.handoffs();
  }

  @Perm("coordination.view") @Get("risks")
  risks() {
    return this.svc.risks();
  }

  @Perm("coordination.view") @Get("vehicles")
  vehicles() {
    return this.prisma.vehicle.findMany({ where: { isActive: true }, orderBy: { plate: "asc" } });
  }

  @Perm("coordination.manage") @Post("vehicles")
  addVehicle(@Body(new ZodPipe(VehicleDto)) d: z.infer<typeof VehicleDto>) {
    return this.prisma.vehicle.create({ data: d });
  }

  @Perm("coordination.manage", "orders.manage") @Patch("orders/:id/due")
  due(@Param("id", new ZodPipe(cuid)) id: string, @Body(new ZodPipe(DueDto)) d: z.infer<typeof DueDto>) {
    return this.prisma.order.update({ where: { id }, data: { dueAt: d.dueAt }, select: { id: true, dueAt: true } });
  }
}

@Module({ controllers: [CoordinationController], providers: [CoordinationService], exports: [CoordinationService] })
export class CoordinationModule {}
