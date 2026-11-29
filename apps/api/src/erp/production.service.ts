import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import type { OrderStatus, WorkStage } from "@prisma/client";
import { bomRequirement, nextStage, PAID_STAGES, pieceEarning, shortages, WORK_STAGE_LABEL_UZ, type EstimateLine } from "@ip/core";
import { PrismaService } from "../prisma/prisma.service";
import { AutomationService } from "../automation/automation.service";
import { NotificationsService } from "../notifications/notifications.module";
import { AuthUser } from "../common/http";
import { PermissionsService } from "../access/access.module";
import { InventoryService, Tx } from "./inventory.service";

const SYSTEM = "system";

/**
 * Ishlab chiqarish va buyurtma bilan bog'lanish (ERP ↔ CRM):
 *  - avans tushdi → buyurtma asosida yasaladigan mebel uchun sex topshiriqlari, tayyor mebel omborda band qilinadi;
 *  - birinchi topshiriq boshlandi → buyurtma "Ishlab chiqarishda";
 *  - hamma topshiriq tayyor va hamma narsa band → buyurtma "Omborda tayyor";
 *  - yetkazildi → bron ombordan chiqim; bekor → bron bo'shatiladi, topshiriqlar to'xtatiladi.
 */
@Injectable()
export class ProductionService {
  private readonly log = new Logger("ERP");
  constructor(
    private readonly prisma: PrismaService,
    private readonly inv: InventoryService,
    private readonly automation: AutomationService,
    private readonly notify: NotificationsService,
    private readonly perms: PermissionsService,
  ) {}

  // ---------------- Buyurtma hodisalari ----------------
  async onOrderStatus(orderId: string, to: OrderStatus, actorId: string | null) {
    try {
      if (to === "DEPOSIT_PAID") await this.prepareOrder(orderId, actorId);
      else if (to === "CANCELLED") await this.cancelOrder(orderId);
      else if (to === "DELIVERED") await this.inv.run((tx) => this.inv.issueOrder(tx, orderId, actorId ?? SYSTEM));
    } catch (e) {
      // Buyurtma holati allaqachon o'zgargan; ERP xatosi menejerga vazifa bo'lib tushadi
      this.log.error(e);
      await this.prisma.task.create({
        data: { role: "MANAGER", orderId, title: `ERP: avtomatik amal bajarilmadi (${to}) — tekshiring: ${(e as Error).message}`.slice(0, 200), dueAt: new Date(Date.now() + 4 * 3600_000) },
      });
    }
  }

  private async prepareOrder(orderId: string, actorId: string | null) {
    const already = await this.prisma.workOrder.count({ where: { orderId } }) + (await this.prisma.stockReservation.count({ where: { orderId } }));
    if (already) return; // takroriy hodisa — ikkinchi marta tayyorlanmaydi
    const est = await this.prisma.estimate.findFirst({ where: { orderId, status: "APPROVED" }, orderBy: { version: "desc" } });
    if (!est) return;
    const order = await this.prisma.order.findUniqueOrThrow({ where: { id: orderId }, select: { number: true } });
    const lines = (est.lines as unknown as EstimateLine[]).filter((l) => l.kind === "PRODUCT" && l.productId);
    const products = await this.prisma.product.findMany({ where: { id: { in: lines.map((l) => l.productId!) } }, include: { stockItem: true } });
    const pMap = new Map(products.map((p) => [p.id, p]));
    const wh = await this.inv.defaultWarehouseId();
    const supplyNotes: string[] = [];

    await this.inv.run(async (tx) => {
      for (const l of lines) {
        const p = pMap.get(l.productId!);
        if (!p) continue;
        const qty = Math.max(1, Math.round(l.quantityMilli / 1000));
        if (p.productionType === "CUSTOM") {
          await tx.workOrder.create({ data: { orderId, productId: p.id, quantity: qty, warehouseId: wh, dueAt: new Date(Date.now() + 14 * 24 * 3600_000) } });
        } else if (p.stockItem) {
          const need = qty * 1000;
          const got = await this.inv.reserve(tx, orderId, wh, p.stockItem.id, need);
          if (got < need) supplyNotes.push(`${p.name} — yetmaydi ${(need - got) / 1000} dona`);
        } else {
          supplyNotes.push(`${p.name} — ombor kartochkasi yo'q (${qty} dona)`);
        }
      }
    });
    for (const n of supplyNotes) {
      await this.prisma.task.create({ data: { role: "SUPPLY", orderId, title: `Xarid kerak: ${n}`.slice(0, 200), dueAt: new Date(Date.now() + 24 * 3600_000) } });
      await this.notify.toRole("SUPPLY", "purchase_needed", { orderNumber: order.number, title: n });
    }
    // Faqat tayyor mebel va hammasi omborda bo'lsa — buyurtma darhol yetkazishga tayyor
    const wos = await this.prisma.workOrder.count({ where: { orderId } });
    if (wos === 0 && supplyNotes.length === 0 && lines.length > 0) {
      await this.advanceOrder(orderId, "DEPOSIT_PAID", "IN_PRODUCTION", "Tayyor mebel omborda band qilindi (avtomatik)");
      await this.advanceOrder(orderId, "IN_PRODUCTION", "READY", "Barcha mahsulot omborda (avtomatik)");
    }
    this.log.log(`Buyurtma #${order.number}: ERP tayyorlandi`);
  }

  /** Ta'minot tovarni qabul qilgach: buyurtmaning yetishmagan tayyor mebellarini qayta band qilish */
  async reserveMissing(orderId: string) {
    const est = await this.prisma.estimate.findFirst({ where: { orderId, status: "APPROVED" }, orderBy: { version: "desc" } });
    if (!est) throw new NotFoundException("Tasdiqlangan smeta yo'q");
    const lines = (est.lines as unknown as EstimateLine[]).filter((l) => l.kind === "PRODUCT" && l.productId);
    const products = await this.prisma.product.findMany({ where: { id: { in: lines.map((l) => l.productId!) }, productionType: "READY_MADE" }, include: { stockItem: true } });
    const wh = await this.inv.defaultWarehouseId();
    const missing: string[] = [];
    await this.inv.run(async (tx) => {
      for (const p of products) {
        if (!p.stockItem) { missing.push(p.name); continue; }
        const need = lines.filter((l) => l.productId === p.id).reduce((s, l) => s + Math.max(1, Math.round(l.quantityMilli / 1000)) * 1000, 0);
        const have = await tx.stockReservation.aggregate({ where: { orderId, itemId: p.stockItem.id, status: { in: ["ACTIVE", "ISSUED"] } }, _sum: { qtyMilli: true } });
        const gap = need - (have._sum.qtyMilli ?? 0);
        if (gap > 0) {
          const got = await this.inv.reserve(tx, orderId, wh, p.stockItem.id, gap);
          if (got < gap) missing.push(`${p.name}: ${(gap - got) / 1000}`);
        }
      }
    });
    if (missing.length === 0) {
      await this.prisma.task.updateMany({ where: { orderId, role: "SUPPLY", status: "OPEN" }, data: { status: "DONE", completedAt: new Date() } });
      const active = await this.prisma.workOrder.count({ where: { orderId, status: "ACTIVE" } });
      if (active === 0) {
        await this.advanceOrder(orderId, "DEPOSIT_PAID", "IN_PRODUCTION", "Mahsulotlar band qilindi (avtomatik)");
        await this.advanceOrder(orderId, "IN_PRODUCTION", "READY", "Barcha mahsulot omborda (avtomatik)");
      }
    }
    return { complete: missing.length === 0, missing };
  }

  private async cancelOrder(orderId: string) {
    await this.inv.run(async (tx) => {
      await this.inv.releaseOrder(tx, orderId);
      await tx.workOrder.updateMany({ where: { orderId, status: "ACTIVE" }, data: { status: "CANCELLED" } });
    });
  }

  /** Tizim nomidan buyurtma holatini o'zgartirish (faqat kutilgan holatdan) */
  private async advanceOrder(orderId: string, from: OrderStatus, to: OrderStatus, note: string) {
    const r = await this.prisma.order.updateMany({ where: { id: orderId, status: from }, data: { status: to } });
    if (!r.count) return;
    const o = await this.prisma.order.findUniqueOrThrow({ where: { id: orderId }, select: { clientId: true } });
    await this.prisma.orderStatusHistory.create({ data: { orderId, from, to, note } });
    await this.automation.emit({ type: "ORDER_STATUS_CHANGED", data: { orderId, clientId: o.clientId, from, to }, occurredAt: new Date() });
  }

  // ---------------- Spetsifikatsiya ----------------
  bom(productId: string) {
    return this.prisma.bomLine.findMany({ where: { productId }, include: { item: { select: { id: true, sku: true, name: true, unit: true } } } });
  }

  async setBom(productId: string, lines: { itemId: string; qtyMilli: number }[]) {
    const p = await this.prisma.product.findUnique({ where: { id: productId } });
    if (!p) throw new NotFoundException("Mahsulot topilmadi");
    const ids = [...new Set(lines.map((l) => l.itemId))];
    if (ids.length !== lines.length) throw new BadRequestException("Material takrorlangan");
    const n = await this.prisma.stockItem.count({ where: { id: { in: ids } } });
    if (n !== ids.length) throw new BadRequestException("Material topilmadi");
    await this.prisma.$transaction([
      this.prisma.bomLine.deleteMany({ where: { productId } }),
      this.prisma.bomLine.createMany({ data: lines.map((l) => ({ productId, itemId: l.itemId, qtyMilli: l.qtyMilli })) }),
    ]);
    return this.bom(productId);
  }

  // ---------------- Sex topshiriqlari ----------------
  async list(status: "ACTIVE" | "DONE" | "CANCELLED") {
    return this.prisma.workOrder.findMany({
      where: { status },
      orderBy: [{ dueAt: "asc" }, { createdAt: "asc" }],
      take: 300,
      include: { product: { select: { name: true } }, order: { select: { id: true, number: true } }, assignee: { select: { id: true, name: true } } },
    });
  }

  async create(user: AuthUser, dto: { productId: string; quantity: number; orderNumber?: number | null; dueAt?: Date | null; assigneeId?: string | null }) {
    const p = await this.prisma.product.findUnique({ where: { id: dto.productId } });
    if (!p) throw new NotFoundException("Mahsulot topilmadi");
    let orderId: string | null = null;
    if (dto.orderNumber) {
      const o = await this.prisma.order.findUnique({ where: { number: dto.orderNumber }, select: { id: true, status: true } });
      if (!o || o.status === "CANCELLED") throw new NotFoundException("Buyurtma topilmadi");
      orderId = o.id;
    }
    if (dto.assigneeId) await this.assertWorker(dto.assigneeId);
    return this.prisma.workOrder.create({
      data: { productId: p.id, quantity: dto.quantity, orderId, dueAt: dto.dueAt ?? null, assigneeId: dto.assigneeId ?? null, warehouseId: await this.inv.defaultWarehouseId() },
    });
  }

  async assign(id: string, assigneeId: string | null) {
    if (assigneeId) await this.assertWorker(assigneeId);
    return this.prisma.workOrder.update({ where: { id }, data: { assigneeId } });
  }

  private async assertWorker(userId: string) {
    const u = await this.prisma.user.findUnique({ where: { id: userId }, select: { role: true, isActive: true } });
    if (!u || !u.isActive || !["PRODUCTION", "FOREMAN", "INSTALLER"].includes(u.role)) throw new BadRequestException("Usta noto'g'ri");
  }

  /**
   * Keyingi bosqichga o'tkazish.
   *  - Rejadan bichishga: spetsifikatsiya bo'yicha materiallar ombordan yechiladi (yetmasa — ro'yxat bilan rad);
   *  - haq to'lanadigan bosqich tugaganda: ustaga ishbay haq yoziladi (bir bosqichga bir marta);
   *  - Tayyor: mahsulot omborga kirim qilinadi va buyurtmaga band qilinadi; hamma tayyor bo'lsa buyurtma "Omborda tayyor".
   */
  async advance(id: string, user: AuthUser) {
    const wo = await this.prisma.workOrder.findUnique({ where: { id }, include: { product: { include: { bom: true, stockItem: true } } } });
    if (!wo || wo.status !== "ACTIVE") throw new NotFoundException("Faol topshiriq topilmadi");
    const canManage = await this.perms.has(user, "production.manage");
    if (!canManage && wo.assigneeId !== user.id) throw new ForbiddenException("Bu topshiriq sizga biriktirilmagan");
    const to = nextStage(wo.stage as WorkStage) as WorkStage | null;
    if (!to) throw new ConflictException("Topshiriq yakunlangan");

    await this.inv.run(async (tx) => {
      // Optimistik qulf: bosqich shu orada o'zgargan bo'lsa — rad
      const moved = await tx.workOrder.updateMany({ where: { id, stage: wo.stage, status: "ACTIVE" }, data: { stage: to, ...(to === "DONE" ? { status: "DONE" } : {}) } });
      if (!moved.count) throw new ConflictException("Topshiriq holati o'zgargan, sahifani yangilang");
      await tx.workOrderEvent.create({ data: { workOrderId: id, fromStage: wo.stage, toStage: to, actorId: user.id } });

      if (wo.stage === "PLANNED") await this.issueMaterials(tx, wo.id, wo.warehouseId, wo.orderId, wo.quantity, wo.product.bom, user.id);

      if (PAID_STAGES.includes(wo.stage as WorkStage) && wo.assigneeId) {
        const rate = await tx.pieceRate.findUnique({ where: { stage: wo.stage } });
        if (rate && rate.rateTiyin > 0n) {
          await tx.payrollEntry.create({
            data: {
              userId: wo.assigneeId, kind: "EARNING", stage: wo.stage, workOrderId: wo.id, createdById: user.id,
              amountTiyin: BigInt(pieceEarning(Number(rate.rateTiyin), wo.quantity)),
              note: `#${wo.number} ${wo.product.name}: ${WORK_STAGE_LABEL_UZ[wo.stage as WorkStage]} × ${wo.quantity}`,
            },
          });
        }
      }

      if (to === "DONE" && wo.product.stockItem) {
        const fresh = await tx.workOrder.findUniqueOrThrow({ where: { id } });
        const unitCost = Number(fresh.materialCostTiyin / BigInt(wo.quantity));
        await this.inv.receipt(tx, wo.warehouseId, wo.product.stockItem.id, wo.quantity * 1000, unitCost, { workOrderId: id, orderId: wo.orderId, userId: user.id, note: `Sex: #${wo.number}` }, "PRODUCTION_OUTPUT");
        if (wo.orderId) await this.inv.reserve(tx, wo.orderId, wo.warehouseId, wo.product.stockItem.id, wo.quantity * 1000, false, id);
      }
    });

    if (wo.orderId) {
      if (wo.stage === "PLANNED") await this.advanceOrder(wo.orderId, "DEPOSIT_PAID", "IN_PRODUCTION", "Sex ishni boshladi (avtomatik)");
      if (to === "DONE") {
        const left = await this.prisma.workOrder.count({ where: { orderId: wo.orderId, status: "ACTIVE" } });
        const openSupply = await this.prisma.task.count({ where: { orderId: wo.orderId, role: "SUPPLY", status: "OPEN" } });
        if (left === 0 && openSupply === 0) await this.advanceOrder(wo.orderId, "IN_PRODUCTION", "READY", "Barcha mahsulot tayyor (avtomatik)");
      }
    }
    return this.prisma.workOrder.findUniqueOrThrow({ where: { id } });
  }

  private async issueMaterials(tx: Tx, woId: string, wh: string, orderId: string | null, qty: number, bom: { itemId: string; qtyMilli: number }[], userId: string) {
    if (bom.length === 0) return;
    const req = bomRequirement(bom, qty);
    const bal = await tx.stockBalance.findMany({ where: { warehouseId: wh, itemId: { in: req.map((r) => r.itemId) } } });
    const avail = new Map(bal.map((b) => [b.itemId, b.qtyMilli - b.reservedMilli]));
    const lack = shortages(req, avail);
    if (lack.length) {
      const items = await tx.stockItem.findMany({ where: { id: { in: lack.map((l) => l.itemId) } }, select: { id: true, name: true } });
      const names = lack.map((l) => `${items.find((i) => i.id === l.itemId)?.name ?? l.itemId}: ${l.qtyMilli / 1000}`).join(", ");
      throw new ConflictException(`Materiallar yetmaydi — ${names}`);
    }
    let cost = 0n;
    for (const r of req) cost += await this.inv.issue(tx, wh, r.itemId, r.qtyMilli, { workOrderId: woId, orderId, userId, note: "Sex uchun material" }, { type: "PRODUCTION_CONSUME" });
    await tx.workOrder.update({ where: { id: woId }, data: { materialCostTiyin: cost, materialsIssuedAt: new Date() } });
  }

  async cancel(id: string) {
    const r = await this.prisma.workOrder.updateMany({ where: { id, status: "ACTIVE" }, data: { status: "CANCELLED" } });
    if (!r.count) throw new NotFoundException();
    return { id, status: "CANCELLED" };
  }
}
