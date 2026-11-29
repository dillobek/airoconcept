import { formatSom } from "@ip/core/money";
import { UNITS, type Unit } from "@ip/core/inventory";

export const som = (tiyin: number | null | undefined) => (tiyin == null ? "—" : formatSom(tiyin as never));

/** Miqdor milli-birlikda saqlanadi (1 dona = 1000) */
export function qty(milli: number, unit?: string) {
  const v = milli / 1000;
  const s = Number.isInteger(v) ? v.toLocaleString("ru-RU") : v.toLocaleString("ru-RU", { maximumFractionDigits: 3 });
  return unit ? `${s} ${UNITS[unit as Unit] ?? unit}` : s;
}

/** Foydalanuvchi kiritgan "12,5" kabi qiymatni milli-birlikka */
export function toMilli(input: string): number | null {
  const n = Number(input.replace(/\s/g, "").replace(",", "."));
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * 1000);
}

/** So'mni tiyinga ("150 000" → 15000000) */
export function somInput(input: string): number | null {
  const n = Number(input.replace(/\s/g, "").replace(",", "."));
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100);
}

export const dt = (s: string | null | undefined) => (s ? new Date(s).toLocaleString("uz-UZ", { dateStyle: "short", timeStyle: "short" }) : "—");

export const errMsg = (e: unknown) => (e instanceof Error ? e.message : "Xatolik yuz berdi");
