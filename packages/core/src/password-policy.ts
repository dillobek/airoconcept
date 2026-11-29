/**
 * Xodim paroli siyosati. Uzunlik — eng muhim omil; murakkab qoidalar o'rniga keng tarqalgan parollar ro'yxati.
 */
const COMMON = [
  "123456789012", "qwertyuiop12", "password1234", "parol1234567", "admin1234567", "111111111111", "000000000000",
  "qwerty123456", "123123123123", "abcdefghijkl", "airoconcept1", "airoconcept123", "toshkent2025", "toshkent2026",
  "uzbekistan12", "iloveyou1234", "1q2w3e4r5t6y", "asdfghjkl123",
];

export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;
export const LOGIN_MAX_FAILS = 5;
export const LOGIN_LOCK_MINUTES = 15;

export function validatePassword(pw: string, ctx: { username?: string | null; name?: string | null } = {}): string[] {
  const errors: string[] = [];
  if (typeof pw !== "string") return ["Parol kerak"];
  if (pw.length < PASSWORD_MIN) errors.push(`Kamida ${PASSWORD_MIN} belgi`);
  if (pw.length > PASSWORD_MAX) errors.push(`Ko'pi bilan ${PASSWORD_MAX} belgi`);
  const lower = pw.toLowerCase();
  if (COMMON.some((c) => lower.includes(c))) errors.push("Juda oddiy parol");
  if (/^(.)\1+$/.test(pw)) errors.push("Bir xil belgilardan iborat");
  if (new Set(pw).size < 6) errors.push("Kamida 6 xil belgi bo'lsin");
  const u = ctx.username?.toLowerCase();
  if (u && u.length >= 3 && lower.includes(u)) errors.push("Parolda login bo'lmasin");
  const n = ctx.name?.toLowerCase().split(/\s+/).find((x) => x.length >= 4);
  if (n && lower.includes(n)) errors.push("Parolda ism bo'lmasin");
  return errors;
}

/** Xato urinishlardan keyin bloklash vaqti (daqiqa): 5 tadan keyin 15, keyin har safar ikki barobar, 24 soatgacha */
export function lockMinutes(failedAttempts: number): number {
  if (failedAttempts < LOGIN_MAX_FAILS) return 0;
  const extra = failedAttempts - LOGIN_MAX_FAILS;
  return Math.min(24 * 60, LOGIN_LOCK_MINUTES * 2 ** Math.min(extra, 10));
}
