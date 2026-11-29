import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma, type StockMoveType } from "@prisma/client";
import { adjustmentDelta, avgCostAfterReceipt, canIssue, type Balance } from "@ip/core";
import { PrismaService } from "../prisma/prisma.service";

export type Tx = Prisma.TransactionClient;

export interface MoveRefs {
  orderId?: string | null;
  purchaseOrderId?: string | null;
  workOrderId?: string | null;
  note?: string;
  userId: string;
}

/**
 * Ombor harakatlarining yagona joyi. Har bir amal tranzaksiya ichida, qoldiq qatori
 * SELECT ... FOR UPDATE bilan qulflanadi — bir vaqtdagi ikki chiqim qoldiqni manfiy qila olmaydi.
 */
@Injectable()
export class InventoryService {
  constructor(private readonly prisma: PrismaService) {}

  async defaultWarehouseId(tx: Tx | PrismaService = this.prisma): Promise<string> {
    const w = (await tx.warehouse.findFirst({ where: { isActive: true, isDefault: true } })) ?? (await tx.warehouse.findFirst({ where: { isActive: true }, orderBy: { createdAt: "asc" } }));
    if (w) return w.id;
    const created = await tx.warehouse.create({ data: { name: "Asosiy ombor", isDefault: true } });
    return created.id;
  }

  private async lock(tx: Tx, warehouseId: string, itemId: string): Promise<Balance & { itemAvg: bigint }> {
    await tx.stockBalance.upsert({ where: { warehouseId_itemId: { warehouseId, itemId } }, create: { warehouseId, itemId }, update: {} });
    const rows = await tx.$queryRaw<{ qtyMilli: number; reservedMilli: number }[]>`
      SELECT "qtyMilli", "reservedMilli" FROM "StockBalance" WHERE "warehouseId" = ${warehouseId} AND "itemId" = ${itemId} FOR UPDATE`;
    const items = await tx.$queryRaw<{ avgCostTiyin: bigint }[]>`SELECT "avgCostTiyin" FROM "StockItem" WHERE "id" = ${itemId} FOR UPDATE`;
    if (!rows[0] || !items[0]) throw new NotFoundException("Ombor yoki mahsulot topilmadi");
    return { qtyMilli: Number(rows[0].qtyMilli), reservedMilli: Number(rows[0].reservedMilli), avgCostTiyin: Number(items[0].avgCostTiyin), itemAvg: items[0].avgCostTiyin };
  }

  private async log(tx: Tx, type: StockMoveType, itemId: string, qtyMilli: number, unitCost: bigint, r: MoveRefs, from?: string | null, to?: string | null) {
    return tx.stockMove.create({
      data: {
        type, itemId, qtyMilli, unitCostTiyin: unitCost, fromWarehouseId: from ?? null, toWarehouseId: to ?? null,
        orderId: r.orderId ?? null, purchaseOrderId: r.purchaseOrderId ?? null, workOrderId: r.workOrderId ?? null,
        note: (r.note ?? "").slice(0, 300), createdById: r.userId,
      },
    });
  }

  /** Kirim: qoldiq oshadi, o'rtacha tannarx qayta hisoblanadi */
  async receipt(tx: Tx, warehouseId: string, itemId: string, qtyMilli: number, unitCostTiyin: number, r: MoveRefs, type: StockMoveType = "RECEIPT") {
    const b = await this.lock(tx, warehouseId, itemId);
    const avg = avgCostAfterReceipt(b, qtyMilli, unitCostTiyin);
    await tx.stockBalance.update({ where: { warehouseId_itemId: { warehouseId, itemId } }, data: { qtyMilli: { increment: qtyMilli } } });
    await tx.stockItem.update({ where: { id: itemId }, data: { avgCostTiyin: BigInt(avg) } });
    return this.log(tx, type, itemId, qtyMilli, BigInt(unitCostTiyin), r, null, warehouseId);
  }

  /** Chiqim: tannarx — joriy o'rtacha. fromReserved=true bo'lsa bron ham kamayadi. Qaytaradi: chiqim qiymati (tiyin) */
  async issue(tx: Tx, warehouseId: string, itemId: string, qtyMilli: number, r: MoveRefs, opts: { fromReserved?: boolean; type?: StockMoveType } = {}): Promise<bigint> {
    const b = await this.lock(tx, warehouseId, itemId);
    const chk = canIssue(b, qtyMilli, !!opts.fromReserved);
    if (!chk.ok) throw new ConflictException(chk.reason);
    await tx.stockBalance.update({
      where: { warehouseId_itemId: { warehouseId, itemId } },
      data: { qtyMilli: { decrement: qtyMilli }, ...(opts.fromReserved ? { reservedMilli: { decrement: qtyMilli } } : {}) },
    });
    await this.log(tx, opts.type ?? "ISSUE", itemId, qtyMilli, b.itemAvg, r, warehouseId, null);
    return (BigInt(qtyMilli) * b.itemAvg + 500n) / 1000n;
  }

  async transfer(tx: Tx, from: string, to: string, itemId: string, qtyMilli: number, r: MoveRefs) {
    if (from === to) throw new ConflictException("Bir xil ombor");
    const b = await this.lock(tx, from, itemId);
    const chk = canIssue(b, qtyMilli);
    if (!chk.ok) throw new ConflictException(chk.reason);
    await this.lock(tx, to, itemId);
    await tx.stockBalance.update({ where: { warehouseId_itemId: { warehouseId: from, itemId } }, data: { qtyMilli: { decrement: qtyMilli } } });
    await tx.stockBalance.update({ where: { warehouseId_itemId: { warehouseId: to, itemId } }, data: { qtyMilli: { increment: qtyMilli } } });
    return this.log(tx, "TRANSFER", itemId, qtyMilli, b.itemAvg, r, from, to);
  }

  /** Inventarizatsiya: sanalgan miqdorga tenglash (farq harakat sifatida yoziladi) */
  async adjust(tx: Tx, warehouseId: string, itemId: string, countedMilli: number, r: MoveRefs) {
    const b = await this.lock(tx, warehouseId, itemId);
    let delta: number;
    try {
      delta = adjustmentDelta(b, countedMilli);
    } catch (e) {
      throw new ConflictException((e as Error).message);
    }
    if (delta === 0) return null;
    await tx.stockBalance.update({ where: { warehouseId_itemId: { warehouseId, itemId } }, data: { qtyMilli: countedMilli } });
    return this.log(tx, "ADJUST", itemId, Math.abs(delta), b.itemAvg, { ...r, note: `${delta > 0 ? "Ortiqcha" : "Kamomad"}: ${r.note ?? ""}` }, delta < 0 ? warehouseId : null, delta > 0 ? warehouseId : null);
  }

  /** Buyurtma uchun band qilish (faqat bo'sh qoldiqdan). Qaytaradi: band qilingan miqdor (yetmasa — borini) */
  async reserve(tx: Tx, orderId: string, warehouseId: string, itemId: string, qtyMilli: number, partial = true, workOrderId: string | null = null): Promise<number> {
    const b = await this.lock(tx, warehouseId, itemId);
    const free = Math.max(0, b.qtyMilli - b.reservedMilli);
    const take = partial ? Math.min(free, qtyMilli) : qtyMilli;
    if (take <= 0) return 0;
    if (!partial && take > free) throw new ConflictException("Band qilish uchun yetarli emas");
    await tx.stockBalance.update({ where: { warehouseId_itemId: { warehouseId, itemId } }, data: { reservedMilli: { increment: take } } });
    await tx.stockReservation.create({ data: { orderId, warehouseId, itemId, qtyMilli: take, workOrderId } });
    return take;
  }

  async releaseOrder(tx: Tx, orderId: string) {
    const rs = await tx.stockReservation.findMany({ where: { orderId, status: "ACTIVE" } });
    for (const r of rs) {
      await this.lock(tx, r.warehouseId, r.itemId);
      await tx.stockBalance.update({ where: { warehouseId_itemId: { warehouseId: r.warehouseId, itemId: r.itemId } }, data: { reservedMilli: { decrement: r.qtyMilli } } });
      await tx.stockReservation.update({ where: { id: r.id }, data: { status: "RELEASED" } });
    }
    return rs.length;
  }

  /** Yetkazilganda: bron qilingan hamma narsa ombordan chiqim qilinadi (tannarx buyurtmaga yoziladi) */
  async issueOrder(tx: Tx, orderId: string, userId: string) {
    const rs = await tx.stockReservation.findMany({ where: { orderId, status: "ACTIVE" } });
    for (const r of rs) {
      await this.issue(tx, r.warehouseId, r.itemId, r.qtyMilli, { orderId, workOrderId: r.workOrderId, userId, note: "Buyurtma yetkazildi" }, { fromReserved: true });
      await tx.stockReservation.update({ where: { id: r.id }, data: { status: "ISSUED" } });
    }
    return rs.length;
  }

  run<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(fn, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeout: 20_000 });
  }
}
