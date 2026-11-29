import { BadRequestException, Body, ConflictException, Controller, Get, Injectable, Module, NotFoundException, Param, Patch, Post, Put, Query } from "@nestjs/common";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { payrollBalance, purchaseStatusAfterReceive, purchaseTotalTiyin, stockValueTiyin, WORK_STAGES, type PayrollKind } from "@ip/core";
import { PrismaService } from "../prisma/prisma.service";
import { AuthUser, CurrentUser, ZodPipe, tiyin } from "../common/http";
import { AuditService } from "../common/audit";
import { Perm, PermissionsService } from "../access/access.module";
import { InventoryService } from "./inventory.service";
import { ProductionService } from "./production.service";

const cuid = z.string().cuid();
const qty = z.number().int().min(1).max(2_000_000_000);
const money = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const note = z.string().trim().max(300).default("");
const UNITS = ["PCS", "M2", "M", "KG", "L", "SHEET", "SET"] as const;

// ======================= DTO =======================
const WarehouseDto = z.object({ name: z.string().trim().min(2).max(60), address: z.string().trim().max(200).optional(), isDefault: z.boolean().default(false) });
const ItemDto = z.object({
  sku: z.string().trim().regex(/^[A-Za-z0-9._-]{2,40}$/, "SKU: lotin harf, raqam, . _ -"),
  name: z.string().trim().min(2).max(120),
  unit: z.enum(UNITS).default("PCS"),
  kind: z.enum(["PRODUCT", "RAW", "CONSUMABLE"]).default("RAW"),
  productId: cuid.nullable().optional(),
  minQtyMilli: z.number().int().min(0).max(2_000_000_000).default(0),
});
const ItemPatch = ItemDto.partial().extend({ isActive: z.boolean().optional() });
const ItemsQuery = z.object({ q: z.string().trim().max(60).optional(), lowOnly: z.enum(["true", "false"]).default("false").transform((v) => v === "true"), warehouseId: cuid.optional() });
const ReceiptDto = z.object({ warehouseId: cuid, itemId: cuid, qtyMilli: qty, unitCostTiyin: money, note });
const IssueDto = z.object({ warehouseId: cuid, itemId: cuid, qtyMilli: qty, orderNumber: z.number().int().min(1).optional(), note: z.string().trim().min(3, "Sababini yozing").max(300) });
const TransferDto = z.object({ fromWarehouseId: cuid, toWarehouseId: cuid, itemId: cuid, qtyMilli: qty, note });
const AdjustDto = z.object({ warehouseId: cuid, itemId: cuid, countedMilli: z.number().int().min(0).max(2_000_000_000), note: z.string().trim().min(3, "Sababini yozing").max(300) });

const SupplierDto = z.object({ name: z.string().trim().min(2).max(120), phone: z.string().trim().max(32).optional(), inn: z.string().regex(/^\d{9}$/, "STIR 9 raqam").optional(), note: z.string().max(500).default("") });
const PoDto = z.object({
  supplierId: cuid,
  warehouseId: cuid,
  expectedAt: z.coerce.date().optional(),
  note,
  lines: z.array(z.object({ itemId: cuid, qtyMilli: qty, priceTiyin: money })).min(1).max(200),
});
const ReceiveDto = z.object({ lines: z.array(z.object({ lineId: cuid, qtyMilli: qty })).min(1).max(200) });

const BomDto = z.object({ lines: z.array(z.object({ itemId: cuid, qtyMilli: qty })).max(200) });
const WoDto = z.object({ productId: cuid, quantity: z.number().int().min(1).max(1000), orderNumber: z.number().int().min(1).nullable().optional(), dueAt: z.coerce.date().nullable().optional(), assigneeId: cuid.nullable().optional() });
const AssignDto = z.object({ assigneeId: cuid.nullable() });

const RatesDto = z.object({ rates: z.array(z.object({ stage: z.enum(WORK_STAGES), rateTiyin: money })).max(10) });
const PayrollEntryDto = z.object({ userId: cuid, kind: z.enum(["BONUS", "ADVANCE", "DEDUCTION", "PAYOUT"]), amountTiyin: z.number().int().min(100).max(Number.MAX_SAFE_INTEGER), note: z.string().trim().min(2).max(200) });

/** BigInt JSON'ga to'g'ridan-to'g'ri o'tmaydi — tiyinga (number) aylantiramiz */
const woOut = <T extends { materialCostTiyin: bigint }>(w: T) => ({ ...w, materialCostTiyin: tiyin(w.materialCostTiyin) });

// ======================= OMBOR =======================
@Controller("erp")
export class InventoryController {
  constructor(private readonly prisma: PrismaService, private readonly inv: InventoryService, private readonly perms: PermissionsService, private readonly audit: AuditService) {}

  @Perm("inventory.view") @Get("warehouses")
  warehouses() {
    return this.prisma.warehouse.findMany({ orderBy: [{ isDefault: "desc" }, { name: "asc" }] });
  }

  @Perm("inventory.settings") @Post("warehouses")
  async createWarehouse(@CurrentUser() u: AuthUser, @Body(new ZodPipe(WarehouseDto)) dto: z.infer<typeof WarehouseDto>) {
    const w = await this.prisma.$transaction(async (tx) => {
      if (dto.isDefault) await tx.warehouse.updateMany({ data: { isDefault: false } });
      return tx.warehouse.create({ data: { name: dto.name, address: dto.address ?? null, isDefault: dto.isDefault } });
    });
    await this.audit.record(u.id, "warehouse.create", "warehouse", w.id);
    return w;
  }

  /** Mahsulot kartochkalari va qoldiqlar. Tannarx faqat "cost.view" huquqi bilan ko'rinadi. */
  @Perm("inventory.view") @Get("items")
  async items(@CurrentUser() u: AuthUser, @Query(new ZodPipe(ItemsQuery)) q: z.infer<typeof ItemsQuery>) {
    const showCost = await this.perms.has(u, "cost.view");
    const rows = await this.prisma.stockItem.findMany({
      where: { isActive: true, ...(q.q ? { OR: [{ name: { contains: q.q, mode: "insensitive" } }, { sku: { contains: q.q, mode: "insensitive" } }] } : {}) },
      include: { balances: q.warehouseId ? { where: { warehouseId: q.warehouseId } } : true, product: { select: { name: true } } },
      orderBy: { name: "asc" },
      take: 500,
    });
    const out = rows.map((i) => {
      const qtyM = i.balances.reduce((s, b) => s + b.qtyMilli, 0);
      const res = i.balances.reduce((s, b) => s + b.reservedMilli, 0);
      return {
        id: i.id, sku: i.sku, name: i.name, unit: i.unit, kind: i.kind, productId: i.productId, productName: i.product?.name ?? null,
        qtyMilli: qtyM, reservedMilli: res, availableMilli: qtyM - res, minQtyMilli: i.minQtyMilli, low: qtyM - res < i.minQtyMilli,
        ...(showCost ? { avgCostTiyin: tiyin(i.avgCostTiyin), valueTiyin: stockValueTiyin(qtyM, Number(i.avgCostTiyin)) } : {}),
      };
    });
    return q.lowOnly ? out.filter((x) => x.low) : out;
  }

  @Perm("inventory.settings") @Post("items")
  async createItem(@CurrentUser() u: AuthUser, @Body(new ZodPipe(ItemDto)) dto: z.infer<typeof ItemDto>) {
    const item = await this.prisma.stockItem.create({ data: { ...dto, productId: dto.productId ?? null } });
    await this.audit.record(u.id, "stockItem.create", "stockItem", item.id);
    return { ...item, avgCostTiyin: tiyin(item.avgCostTiyin) };
  }

  @Perm("inventory.settings") @Patch("items/:id")
  async patchItem(@Param("id", new ZodPipe(cuid)) id: string, @Body(new ZodPipe(ItemPatch)) dto: z.infer<typeof ItemPatch>) {
    const item = await this.prisma.stockItem.update({ where: { id }, data: dto });
    return { ...item, avgCostTiyin: tiyin(item.avgCostTiyin) };
  }

  @Perm("inventory.view") @Get("moves")
  async moves(@CurrentUser() u: AuthUser, @Query("itemId") itemId?: string) {
    const showCost = await this.perms.has(u, "cost.view");
    const rows = await this.prisma.stockMove.findMany({
      where: itemId && /^c[a-z0-9]{20,30}$/.test(itemId) ? { itemId } : {},
      orderBy: { createdAt: "desc" },
      take: 200,
      include: { item: { select: { name: true, unit: true } } },
    });
    return rows.map((m) => ({ ...m, unitCostTiyin: showCost ? tiyin(m.unitCostTiyin) : undefined }));
  }

  @Perm("inventory.move") @Post("moves/receipt")
  async receipt(@CurrentUser() u: AuthUser, @Body(new ZodPipe(ReceiptDto)) d: z.infer<typeof ReceiptDto>) {
    const m = await this.inv.run((tx) => this.inv.receipt(tx, d.warehouseId, d.itemId, d.qtyMilli, d.unitCostTiyin, { userId: u.id, note: d.note }));
    return { ok: true, moveId: m.id };
  }

  @Perm("inventory.move") @Post("moves/issue")
  async issue(@CurrentUser() u: AuthUser, @Body(new ZodPipe(IssueDto)) d: z.infer<typeof IssueDto>) {
    let orderId: string | null = null;
    if (d.orderNumber) {
      const o = await this.prisma.order.findUnique({ where: { number: d.orderNumber }, select: { id: true } });
      if (!o) throw new NotFoundException("Buyurtma topilmadi");
      orderId = o.id;
    }
    await this.inv.run((tx) => this.inv.issue(tx, d.warehouseId, d.itemId, d.qtyMilli, { userId: u.id, orderId, note: d.note }));
    return { ok: true };
  }

  @Perm("inventory.move") @Post("moves/transfer")
  async transfer(@CurrentUser() u: AuthUser, @Body(new ZodPipe(TransferDto)) d: z.infer<typeof TransferDto>) {
    const m = await this.inv.run((tx) => this.inv.transfer(tx, d.fromWarehouseId, d.toWarehouseId, d.itemId, d.qtyMilli, { userId: u.id, note: d.note }));
    return { ok: true, moveId: m.id };
  }

  @Perm("inventory.adjust") @Post("moves/adjust")
  async adjust(@CurrentUser() u: AuthUser, @Body(new ZodPipe(AdjustDto)) d: z.infer<typeof AdjustDto>) {
    const m = await this.inv.run((tx) => this.inv.adjust(tx, d.warehouseId, d.itemId, d.countedMilli, { userId: u.id, note: d.note }));
    await this.audit.record(u.id, "stock.adjust", "stockItem", d.itemId, { countedMilli: d.countedMilli, note: d.note });
    return { changed: !!m };
  }
}

// ======================= TA'MINOT =======================
@Injectable()
export class PurchasingService {
  constructor(private readonly prisma: PrismaService, private readonly inv: InventoryService) {}

  present(po: Prisma.PurchaseOrderGetPayload<{ include: { supplier: true; lines: { include: { item: { select: { name: true; unit: true } } } } } }>) {
    const lines = po.lines.map((l) => ({ id: l.id, itemId: l.itemId, item: l.item, qtyMilli: l.qtyMilli, receivedMilli: l.receivedMilli, priceTiyin: tiyin(l.priceTiyin) }));
    return { ...po, supplier: { id: po.supplier.id, name: po.supplier.name }, lines, totalTiyin: purchaseTotalTiyin(lines.map((l) => ({ qtyMilli: l.qtyMilli, priceTiyin: l.priceTiyin }))) };
  }

  async receive(id: string, userId: string, dto: z.infer<typeof ReceiveDto>) {
    return this.inv.run(async (tx) => {
      const po = await tx.purchaseOrder.findUnique({ where: { id }, include: { lines: true } });
      if (!po) throw new NotFoundException();
      if (!["ORDERED", "PARTIAL"].includes(po.status)) throw new ConflictException("Bu buyurtmani qabul qilib bo'lmaydi");
      for (const r of dto.lines) {
        const line = po.lines.find((l) => l.id === r.lineId);
        if (!line) throw new BadRequestException("Qator topilmadi");
        // Buyurtma qilinganidan 10% gacha ortiq qabul qilishga ruxsat
        if (line.receivedMilli + r.qtyMilli > Math.ceil(line.qtyMilli * 1.1)) throw new BadRequestException("Buyurtma qilinganidan ancha ko'p");
        const upd = await tx.purchaseLine.updateMany({ where: { id: line.id, receivedMilli: line.receivedMilli }, data: { receivedMilli: { increment: r.qtyMilli } } });
        if (!upd.count) throw new ConflictException("Qator o'zgargan, qayta urinib ko'ring");
        line.receivedMilli += r.qtyMilli;
        await this.inv.receipt(tx, po.warehouseId, line.itemId, r.qtyMilli, Number(line.priceTiyin), { purchaseOrderId: po.id, userId, note: `Xarid #${po.number}` });
      }
      const status = purchaseStatusAfterReceive(po.lines);
      await tx.purchaseOrder.update({ where: { id }, data: { status } });
      return { status };
    });
  }
}

@Controller("erp")
export class PurchasingController {
  constructor(private readonly prisma: PrismaService, private readonly svc: PurchasingService, private readonly audit: AuditService) {}

  @Perm("purchasing.view") @Get("suppliers")
  suppliers() {
    return this.prisma.supplier.findMany({ where: { isActive: true }, orderBy: { name: "asc" } });
  }

  @Perm("purchasing.manage") @Post("suppliers")
  createSupplier(@Body(new ZodPipe(SupplierDto)) d: z.infer<typeof SupplierDto>) {
    return this.prisma.supplier.create({ data: { ...d, phone: d.phone ?? null, inn: d.inn ?? null } });
  }

  @Perm("purchasing.view") @Get("purchase-orders")
  async list(@Query("status") status?: string) {
    const st = ["DRAFT", "ORDERED", "PARTIAL", "RECEIVED", "CANCELLED"].includes(status ?? "") ? (status as "DRAFT") : undefined;
    const rows = await this.prisma.purchaseOrder.findMany({
      where: st ? { status: st } : {},
      orderBy: { createdAt: "desc" },
      take: 200,
      include: { supplier: true, lines: { include: { item: { select: { name: true, unit: true } } } } },
    });
    return rows.map((r) => this.svc.present(r));
  }

  @Perm("purchasing.manage") @Post("purchase-orders")
  async create(@CurrentUser() u: AuthUser, @Body(new ZodPipe(PoDto)) d: z.infer<typeof PoDto>) {
    const po = await this.prisma.purchaseOrder.create({
      data: {
        supplierId: d.supplierId, warehouseId: d.warehouseId, expectedAt: d.expectedAt ?? null, note: d.note, createdById: u.id,
        lines: { create: d.lines.map((l) => ({ itemId: l.itemId, qtyMilli: l.qtyMilli, priceTiyin: BigInt(l.priceTiyin) })) },
      },
      include: { supplier: true, lines: { include: { item: { select: { name: true, unit: true } } } } },
    });
    await this.audit.record(u.id, "po.create", "purchaseOrder", po.id);
    return this.svc.present(po);
  }

  @Perm("purchasing.manage") @Post("purchase-orders/:id/order")
  async order(@Param("id", new ZodPipe(cuid)) id: string) {
    const r = await this.prisma.purchaseOrder.updateMany({ where: { id, status: "DRAFT" }, data: { status: "ORDERED" } });
    if (!r.count) throw new ConflictException("Faqat qoralamani buyurtma qilish mumkin");
    return { status: "ORDERED" };
  }

  @Perm("purchasing.receive") @Post("purchase-orders/:id/receive")
  receive(@CurrentUser() u: AuthUser, @Param("id", new ZodPipe(cuid)) id: string, @Body(new ZodPipe(ReceiveDto)) d: z.infer<typeof ReceiveDto>) {
    return this.svc.receive(id, u.id, d);
  }

  @Perm("purchasing.manage") @Post("purchase-orders/:id/cancel")
  async cancel(@Param("id", new ZodPipe(cuid)) id: string) {
    const r = await this.prisma.purchaseOrder.updateMany({ where: { id, status: { in: ["DRAFT", "ORDERED"] } }, data: { status: "CANCELLED" } });
    if (!r.count) throw new ConflictException("Qisman qabul qilingan buyurtmani bekor qilib bo'lmaydi");
    return { status: "CANCELLED" };
  }

  /** Xarid tavsiyasi: minimal qoldiqdan kam mahsulotlar */
  @Perm("purchasing.view") @Get("purchase-suggestions")
  async suggestions() {
    const items = await this.prisma.stockItem.findMany({ where: { isActive: true, minQtyMilli: { gt: 0 } }, include: { balances: true } });
    return items
      .map((i) => {
        const avail = i.balances.reduce((s, b) => s + b.qtyMilli - b.reservedMilli, 0);
        return { itemId: i.id, sku: i.sku, name: i.name, unit: i.unit, availableMilli: avail, minQtyMilli: i.minQtyMilli, suggestMilli: Math.max(0, i.minQtyMilli * 2 - avail) };
      })
      .filter((x) => x.availableMilli < x.minQtyMilli);
  }
}

// ======================= ISHLAB CHIQARISH =======================
@Controller("erp")
export class ProductionController {
  constructor(private readonly svc: ProductionService, private readonly prisma: PrismaService) {}

  /** ERP uchun katalog mahsulotlari: ishlab chiqarish turi, spetsifikatsiya va ombor kartochkasi bormi */
  @Perm("production.view", "production.bom", "inventory.settings") @Get("products")
  async products() {
    const rows = await this.prisma.product.findMany({
      orderBy: { name: "asc" },
      take: 1000,
      select: { id: true, name: true, productionType: true, isPublished: true, stockItem: { select: { id: true, sku: true } }, _count: { select: { bom: true } } },
    });
    return rows.map((p) => ({ id: p.id, name: p.name, productionType: p.productionType, isPublished: p.isPublished, stockItem: p.stockItem, bomLines: p._count.bom }));
  }

  /** Topshiriq biriktirish uchun ustalar ro'yxati (faqat ism va rol) */
  @Perm("production.manage", "payroll.manage") @Get("workers")
  workers() {
    return this.prisma.user.findMany({ where: { isActive: true, role: { in: ["PRODUCTION", "FOREMAN", "INSTALLER"] } }, select: { id: true, name: true, role: true }, orderBy: { name: "asc" } });
  }

  @Perm("production.view", "production.bom") @Get("bom/:productId")
  bom(@Param("productId", new ZodPipe(cuid)) productId: string) {
    return this.svc.bom(productId);
  }

  @Perm("production.bom") @Put("bom/:productId")
  setBom(@Param("productId", new ZodPipe(cuid)) productId: string, @Body(new ZodPipe(BomDto)) d: z.infer<typeof BomDto>) {
    return this.svc.setBom(productId, d.lines);
  }

  /** Ustalar o'z topshiriqlarini ko'radi (huquqsiz ham) — filtr servisda emas, UI'da; ro'yxat sex uchun */
  @Perm("production.view") @Get("work-orders")
  async list(@Query("status") status?: string) {
    const st = status === "DONE" || status === "CANCELLED" ? status : "ACTIVE";
    return (await this.svc.list(st)).map(woOut);
  }

  @Perm("production.manage") @Post("work-orders")
  async create(@CurrentUser() u: AuthUser, @Body(new ZodPipe(WoDto)) d: z.infer<typeof WoDto>) {
    return woOut(await this.svc.create(u, d));
  }

  /** Bosqichni o'tkazish: sex boshlig'i yoki topshiriq biriktirilgan usta */
  @Post("work-orders/:id/advance")
  async advance(@CurrentUser() u: AuthUser, @Param("id", new ZodPipe(cuid)) id: string) {
    return woOut(await this.svc.advance(id, u));
  }

  @Perm("production.manage") @Patch("work-orders/:id/assign")
  async assign(@Param("id", new ZodPipe(cuid)) id: string, @Body(new ZodPipe(AssignDto)) d: z.infer<typeof AssignDto>) {
    return woOut(await this.svc.assign(id, d.assigneeId));
  }

  @Perm("production.manage") @Post("work-orders/:id/cancel")
  cancel(@Param("id", new ZodPipe(cuid)) id: string) {
    return this.svc.cancel(id);
  }

  /** Buyurtma kartasidagi ERP bloki: sex topshiriqlari va ombor broni */
  @Perm("orders.view_all", "orders.manage", "production.view", "inventory.view") @Get("orders/:id")
  async orderErp(@Param("id", new ZodPipe(cuid)) id: string) {
    const [wos, res] = await Promise.all([
      this.prisma.workOrder.findMany({ where: { orderId: id }, orderBy: { number: "asc" }, select: { id: true, number: true, stage: true, status: true, quantity: true, product: { select: { name: true } }, assignee: { select: { name: true } } } }),
      this.prisma.stockReservation.findMany({ where: { orderId: id }, orderBy: { createdAt: "asc" }, select: { id: true, qtyMilli: true, status: true, workOrderId: true, item: { select: { name: true, unit: true } } } }),
    ]);
    return { workOrders: wos, reservations: res };
  }

  @Perm("orders.manage", "purchasing.manage") @Post("orders/:id/reserve")
  reserve(@Param("id", new ZodPipe(cuid)) id: string) {
    return this.svc.reserveMissing(id);
  }
}

// ======================= ISH HAQI =======================
@Controller("erp/payroll")
export class PayrollController {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  @Perm("payroll.view", "payroll.manage") @Get("rates")
  async rates() {
    const rows = await this.prisma.pieceRate.findMany();
    return rows.map((r) => ({ stage: r.stage, rateTiyin: tiyin(r.rateTiyin) }));
  }

  @Perm("payroll.manage") @Put("rates")
  async setRates(@CurrentUser() u: AuthUser, @Body(new ZodPipe(RatesDto)) d: z.infer<typeof RatesDto>) {
    for (const r of d.rates) await this.prisma.pieceRate.upsert({ where: { stage: r.stage }, create: { stage: r.stage, rateTiyin: BigInt(r.rateTiyin) }, update: { rateTiyin: BigInt(r.rateTiyin) } });
    await this.audit.record(u.id, "payroll.rates", "pieceRate", null, { rates: d.rates });
    return this.rates();
  }

  private async balances(userIds?: string[]) {
    const groups = await this.prisma.payrollEntry.groupBy({ by: ["userId", "kind"], where: { isVoid: false, ...(userIds ? { userId: { in: userIds } } : {}) }, _sum: { amountTiyin: true } });
    const byUser = new Map<string, { kind: PayrollKind; amountTiyin: number }[]>();
    for (const g of groups) {
      const arr = byUser.get(g.userId) ?? [];
      arr.push({ kind: g.kind as PayrollKind, amountTiyin: tiyin(g._sum.amountTiyin ?? 0n) });
      byUser.set(g.userId, arr);
    }
    return byUser;
  }

  @Perm("payroll.view", "payroll.manage") @Get("balances")
  async all() {
    const staff = await this.prisma.user.findMany({ where: { role: { notIn: ["CLIENT"] }, isActive: true }, select: { id: true, name: true, role: true }, orderBy: { name: "asc" } });
    const b = await this.balances();
    return staff.map((s) => {
      const e = b.get(s.id) ?? [];
      const sum = (k: PayrollKind) => e.filter((x) => x.kind === k).reduce((t, x) => t + x.amountTiyin, 0);
      return { ...s, earnedTiyin: sum("EARNING") + sum("BONUS"), advancesTiyin: sum("ADVANCE"), deductionsTiyin: sum("DEDUCTION"), paidTiyin: sum("PAYOUT"), balanceTiyin: payrollBalance(e) };
    });
  }

  /** Har bir xodim o'z hisobini ko'radi */
  @Get("me")
  async me(@CurrentUser() u: AuthUser) {
    const b = await this.balances([u.id]);
    const entries = await this.prisma.payrollEntry.findMany({ where: { userId: u.id, isVoid: false }, orderBy: { createdAt: "desc" }, take: 100 });
    return { balanceTiyin: payrollBalance(b.get(u.id) ?? []), entries: entries.map((e) => ({ ...e, amountTiyin: tiyin(e.amountTiyin) })) };
  }

  @Perm("payroll.view", "payroll.manage") @Get("entries/:userId")
  async entries(@Param("userId", new ZodPipe(cuid)) userId: string) {
    const rows = await this.prisma.payrollEntry.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 300 });
    return rows.map((e) => ({ ...e, amountTiyin: tiyin(e.amountTiyin) }));
  }

  @Perm("payroll.manage") @Post("entries")
  async add(@CurrentUser() u: AuthUser, @Body(new ZodPipe(PayrollEntryDto)) d: z.infer<typeof PayrollEntryDto>) {
    const worker = await this.prisma.user.findUnique({ where: { id: d.userId }, select: { role: true } });
    if (!worker || worker.role === "CLIENT") throw new BadRequestException("Xodim topilmadi");
    const e = await this.prisma.payrollEntry.create({ data: { userId: d.userId, kind: d.kind, amountTiyin: BigInt(d.amountTiyin), note: d.note, createdById: u.id } });
    await this.audit.record(u.id, "payroll.entry", "payrollEntry", e.id, { kind: d.kind, amountTiyin: d.amountTiyin });
    return { ...e, amountTiyin: tiyin(e.amountTiyin) };
  }

  /** Yozuv o'chirilmaydi — bekor qilinadi */
  @Perm("payroll.manage") @Post("entries/:id/void")
  async void(@CurrentUser() u: AuthUser, @Param("id", new ZodPipe(cuid)) id: string) {
    const r = await this.prisma.payrollEntry.updateMany({ where: { id, isVoid: false }, data: { isVoid: true } });
    if (!r.count) throw new NotFoundException();
    await this.audit.record(u.id, "payroll.void", "payrollEntry", id);
    return { id, isVoid: true };
  }
}

// ======================= BOSH PANEL =======================
@Controller("erp")
export class DashboardController {
  constructor(private readonly prisma: PrismaService, private readonly perms: PermissionsService) {}

  @Perm("dashboard.view") @Get("dashboard")
  async dashboard(@CurrentUser() u: AuthUser) {
    const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    const [byStatus, wo, items, poOpen, overdueTasks, fin] = await Promise.all([
      this.prisma.order.groupBy({ by: ["status"], _count: { _all: true } }),
      this.prisma.workOrder.groupBy({ by: ["stage"], where: { status: "ACTIVE" }, _count: { _all: true } }),
      this.prisma.stockItem.findMany({ where: { isActive: true, minQtyMilli: { gt: 0 } }, include: { balances: true } }),
      this.prisma.purchaseOrder.count({ where: { status: { in: ["ORDERED", "PARTIAL"] } } }),
      this.prisma.task.count({ where: { status: "OPEN", dueAt: { lt: new Date() } } }),
      this.prisma.financeEntry.groupBy({ by: ["kind"], where: { status: "CONFIRMED", occurredAt: { gte: monthStart } }, _sum: { amountTiyin: true } }),
    ]);
    const showMoney = await this.perms.has(u, "finance.view");
    const low = items.filter((i) => i.balances.reduce((s, b) => s + b.qtyMilli - b.reservedMilli, 0) < i.minQtyMilli).length;
    return {
      ordersByStatus: Object.fromEntries(byStatus.map((s) => [s.status, s._count._all])),
      workOrdersByStage: Object.fromEntries(wo.map((s) => [s.stage, s._count._all])),
      lowStockItems: low,
      openPurchaseOrders: poOpen,
      overdueTasks,
      ...(showMoney
        ? { monthIncomeTiyin: tiyin(fin.find((f) => f.kind === "INCOME")?._sum.amountTiyin ?? 0n), monthExpenseTiyin: tiyin(fin.find((f) => f.kind === "EXPENSE")?._sum.amountTiyin ?? 0n) }
        : {}),
    };
  }
}

@Module({
  controllers: [InventoryController, PurchasingController, ProductionController, PayrollController, DashboardController],
  providers: [InventoryService, ProductionService, PurchasingService],
  exports: [InventoryService, ProductionService],
})
export class ErpModule {}
