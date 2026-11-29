/**
 * Ishlab chiqarish (sex): bosqichlar, material ehtiyoji, ishbay haq; ta'minot va ish haqi hisoblari.
 */
export const WORK_STAGES = ["PLANNED", "CUTTING", "EDGING", "ASSEMBLY", "FINISHING", "QC", "DONE"] as const;
export type WorkStage = (typeof WORK_STAGES)[number];

export const WORK_STAGE_LABEL_UZ: Record<WorkStage, string> = {
  PLANNED: "Rejada",
  CUTTING: "Bichish",
  EDGING: "Kromka",
  ASSEMBLY: "Yig'ish",
  FINISHING: "Qoplama",
  QC: "Sifat nazorati",
  DONE: "Tayyor",
};

/** Haq to'lanadigan ish bosqichlari */
export const PAID_STAGES: WorkStage[] = ["CUTTING", "EDGING", "ASSEMBLY", "FINISHING"];

export function nextStage(s: WorkStage): WorkStage | null {
  const i = WORK_STAGES.indexOf(s);
  return i >= 0 && i < WORK_STAGES.length - 1 ? WORK_STAGES[i + 1]! : null;
}

export interface BomLine {
  itemId: string;
  /** Bitta mahsulot uchun, milli-birlik */
  qtyMilli: number;
}

/** N dona mahsulot uchun material ehtiyoji */
export function bomRequirement(bom: BomLine[], quantity: number): BomLine[] {
  if (!Number.isInteger(quantity) || quantity <= 0 || quantity > 10_000) throw new RangeError("Miqdor noto'g'ri");
  const map = new Map<string, number>();
  for (const l of bom) {
    if (!Number.isSafeInteger(l.qtyMilli) || l.qtyMilli <= 0) throw new RangeError("Spetsifikatsiya qatori noto'g'ri");
    map.set(l.itemId, (map.get(l.itemId) ?? 0) + l.qtyMilli * quantity);
  }
  return [...map].map(([itemId, qtyMilli]) => ({ itemId, qtyMilli }));
}

/** Yetishmovchilik: ehtiyoj − bo'sh qoldiq */
export function shortages(req: BomLine[], availableByItem: Map<string, number>): BomLine[] {
  return req
    .map((r) => ({ itemId: r.itemId, qtyMilli: r.qtyMilli - Math.max(0, availableByItem.get(r.itemId) ?? 0) }))
    .filter((s) => s.qtyMilli > 0);
}

// ---------- Ta'minot ----------
export type PurchaseStatus = "DRAFT" | "ORDERED" | "PARTIAL" | "RECEIVED" | "CANCELLED";

export function purchaseStatusAfterReceive(lines: { qtyMilli: number; receivedMilli: number }[]): PurchaseStatus {
  const all = lines.every((l) => l.receivedMilli >= l.qtyMilli);
  const any = lines.some((l) => l.receivedMilli > 0);
  return all ? "RECEIVED" : any ? "PARTIAL" : "ORDERED";
}

export function purchaseTotalTiyin(lines: { qtyMilli: number; priceTiyin: number }[]): number {
  return Number(lines.reduce((s, l) => s + (BigInt(l.qtyMilli) * BigInt(l.priceTiyin) + 500n) / 1000n, 0n));
}

// ---------- Ish haqi ----------
export type PayrollKind = "EARNING" | "BONUS" | "ADVANCE" | "DEDUCTION" | "PAYOUT";

/** Xodimga qarzdorlik: hisoblangan − (avans + ushlab qolish + to'langan). Musbat = kompaniya xodimga qarz. */
export function payrollBalance(entries: { kind: PayrollKind; amountTiyin: number }[]): number {
  let b = 0;
  for (const e of entries) {
    if (!Number.isSafeInteger(e.amountTiyin) || e.amountTiyin < 0) throw new RangeError("Summa noto'g'ri");
    b += e.kind === "EARNING" || e.kind === "BONUS" ? e.amountTiyin : -e.amountTiyin;
  }
  return b;
}

/** Bosqich yakunlanganda ishbay haq: stavka × dona */
export function pieceEarning(rateTiyin: number, quantity: number): number {
  if (!Number.isSafeInteger(rateTiyin) || rateTiyin < 0) throw new RangeError("Stavka noto'g'ri");
  if (!Number.isInteger(quantity) || quantity <= 0) throw new RangeError("Miqdor noto'g'ri");
  return rateTiyin * quantity;
}
