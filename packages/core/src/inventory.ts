/**
 * Ombor hisobi. Miqdor — milli-birlikda butun son (1 dona = 1000, 2,5 m² = 2500).
 * Tannarx — tortilgan o'rtacha (moving average), tiyinda, butun son.
 */
export const UNITS = { PCS: "dona", M2: "m²", M: "m", KG: "kg", L: "litr", SHEET: "list", SET: "to'plam" } as const;
export type Unit = keyof typeof UNITS;

export const STOCK_MOVE_TYPES = ["RECEIPT", "ISSUE", "TRANSFER", "ADJUST", "PRODUCTION_CONSUME", "PRODUCTION_OUTPUT"] as const;
export type StockMoveType = (typeof STOCK_MOVE_TYPES)[number];

export interface Balance {
  qtyMilli: number;
  reservedMilli: number;
  avgCostTiyin: number;
}

export const MAX_QTY_MILLI = 2_000_000_000;

function checkQty(q: number, label = "Miqdor") {
  if (!Number.isSafeInteger(q) || q <= 0 || q > MAX_QTY_MILLI) throw new RangeError(`${label} noto'g'ri`);
}

/** Kirimdan keyingi yangi o'rtacha tannarx (bir birlik uchun) */
export function avgCostAfterReceipt(current: Balance, qtyMilli: number, unitCostTiyin: number): number {
  checkQty(qtyMilli);
  if (!Number.isSafeInteger(unitCostTiyin) || unitCostTiyin < 0) throw new RangeError("Narx noto'g'ri");
  const oldQty = Math.max(0, current.qtyMilli);
  const total = BigInt(oldQty) * BigInt(current.avgCostTiyin) + BigInt(qtyMilli) * BigInt(unitCostTiyin);
  const newQty = BigInt(oldQty + qtyMilli);
  return Number((total + newQty / 2n) / newQty);
}

export function available(b: Balance): number {
  return b.qtyMilli - b.reservedMilli;
}

/** Chiqim: band qilinmagan qoldiqdan (yoki band qilingandan, agar shu bron bo'yicha bo'lsa) */
export function canIssue(b: Balance, qtyMilli: number, fromReserved = false): { ok: true } | { ok: false; reason: string } {
  checkQty(qtyMilli);
  if (fromReserved) {
    if (qtyMilli > b.reservedMilli) return { ok: false, reason: "Band qilingan miqdor yetarli emas" };
    if (qtyMilli > b.qtyMilli) return { ok: false, reason: "Omborda yetarli emas" };
    return { ok: true };
  }
  if (qtyMilli > available(b)) return { ok: false, reason: `Omborda yetarli emas (bo'sh qoldiq: ${available(b) / 1000})` };
  return { ok: true };
}

export function canReserve(b: Balance, qtyMilli: number) {
  return canIssue(b, qtyMilli, false);
}

/** Inventarizatsiya: sanalgan miqdor bilan farq (+ ortiqcha, − kamomad). Band qilingandan kam bo'lishi mumkin emas. */
export function adjustmentDelta(b: Balance, countedMilli: number): number {
  if (!Number.isSafeInteger(countedMilli) || countedMilli < 0 || countedMilli > MAX_QTY_MILLI) throw new RangeError("Sanalgan miqdor noto'g'ri");
  if (countedMilli < b.reservedMilli) throw new RangeError("Sanalgan miqdor band qilingan miqdordan kam — avval bronni bekor qiling");
  return countedMilli - b.qtyMilli;
}

/** Qiymat (tiyin) = miqdor × tannarx */
export function stockValueTiyin(qtyMilli: number, unitCostTiyin: number): number {
  const v = (BigInt(qtyMilli) * BigInt(unitCostTiyin) + 500n) / 1000n;
  return Number(v);
}
