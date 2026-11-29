import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  UnauthorizedException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { randomBytes, randomUUID } from "node:crypto";
import { OTP_POLICY, generateOtp, hashOtp, normalizeUzPhone, sha256Hex, verifyOtpHash } from "@ip/core";
import type { User } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { ENV, type Env } from "../config/env";
import { SmsService } from "./sms.service";
import { hashPassword, verifyPassword } from "./password";
import { lockMinutes, validatePassword } from "@ip/core";
import { NotificationsService } from "../notifications/notifications.module";

/** Bu rollar uchun parol + Telegram kodi (ikkinchi bosqich) */
const TWO_FACTOR_ROLES = new Set(["OWNER", "ACCOUNTANT", "WAREHOUSE"]);
/** Foydalanuvchi topilmasa ham bir xil vaqt sarflanishi uchun (login borligini vaqt bo'yicha bilib bo'lmaydi) */
const DUMMY_HASH = "scrypt$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

export const ACCESS_TTL_SECONDS = 15 * 60;
export const REFRESH_TTL_SECONDS = 30 * 24 * 3600;

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
  accessExpiresIn: number;
  user: Pick<User, "id" | "name" | "phone" | "role" | "mustChangePassword">;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly sms: SmsService,
    private readonly notify: NotificationsService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /**
   * OTP yuborish. Javob har doim bir xil — raqam bazada bormi-yo'qmi oshkor qilinmaydi.
   * Cheklovlar: raqamga 60 soniyada 1 ta, soatiga 5 ta; IP dan soatiga 20 ta.
   */
  async requestOtp(rawPhone: string, ip: string): Promise<{ sent: true; resendAfterSeconds: number }> {
    if (this.env.SMS_PROVIDER === "disabled") throw new ServiceUnavailableException("Telefon orqali kirish hali yoqilmagan");
    const phone = normalizeUzPhone(rawPhone);
    if (!phone) throw new BadRequestException("Telefon raqam noto'g'ri");
    const hourAgo = new Date(Date.now() - 3600_000);

    const [byPhone, byIp, last] = await Promise.all([
      this.prisma.otpChallenge.count({ where: { phone, createdAt: { gte: hourAgo } } }),
      this.prisma.otpChallenge.count({ where: { ip, createdAt: { gte: hourAgo } } }),
      this.prisma.otpChallenge.findFirst({ where: { phone }, orderBy: { createdAt: "desc" }, select: { createdAt: true } }),
    ]);
    if (last && Date.now() - last.createdAt.getTime() < OTP_POLICY.resendCooldownSeconds * 1000) {
      throw new HttpException("Kodni qayta so'rashdan oldin biroz kuting", HttpStatus.TOO_MANY_REQUESTS);
    }
    if (byPhone >= OTP_POLICY.maxSendsPerPhonePerHour || byIp >= OTP_POLICY.maxSendsPerIpPerHour) {
      throw new HttpException("Juda ko'p urinish. Keyinroq qayta urinib ko'ring", HttpStatus.TOO_MANY_REQUESTS);
    }

    const code = generateOtp();
    await this.prisma.$transaction([
      // Oldingi kodlar bekor qilinadi — bir vaqtda faqat bitta kod amal qiladi
      this.prisma.otpChallenge.updateMany({ where: { phone, consumedAt: null }, data: { consumedAt: new Date() } }),
      this.prisma.otpChallenge.create({
        data: {
          phone,
          ip,
          codeHash: hashOtp(phone, code, this.env.OTP_PEPPER),
          expiresAt: new Date(Date.now() + OTP_POLICY.ttlSeconds * 1000),
        },
      }),
    ]);
    await this.sms.send(phone, `Tasdiqlash kodi: ${code}. Kodni hech kimga bermang.`);
    return { sent: true, resendAfterSeconds: OTP_POLICY.resendCooldownSeconds };
  }

  /**
   * Kodni tekshirish. To'g'ri kod = raqam egasi tasdiqlandi.
   * Yangi foydalanuvchi bo'lsa va ism berilmagan bo'lsa — kod sarflanmaydi, 422 needsName qaytadi.
   */
  async verifyOtp(rawPhone: string, code: string, name: string | undefined, meta: { ip: string; userAgent: string }): Promise<IssuedTokens> {
    const phone = normalizeUzPhone(rawPhone);
    if (!phone) throw new BadRequestException("Telefon raqam noto'g'ri");

    const challenge = await this.prisma.otpChallenge.findFirst({
      where: { phone, consumedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: "desc" },
    });
    if (!challenge) throw new UnauthorizedException("Kod noto'g'ri yoki muddati o'tgan");

    // Urinishlar sonini atomik oshiramiz (parallel so'rovlar bilan cheklovni aylanib o'tib bo'lmaydi)
    const updated = await this.prisma.otpChallenge.updateMany({
      where: { id: challenge.id, attempts: { lt: OTP_POLICY.maxVerifyAttempts }, consumedAt: null },
      data: { attempts: { increment: 1 } },
    });
    if (updated.count === 0) {
      await this.prisma.otpChallenge.update({ where: { id: challenge.id }, data: { consumedAt: new Date() } });
      throw new HttpException("Urinishlar soni tugadi. Yangi kod so'rang", HttpStatus.TOO_MANY_REQUESTS);
    }
    if (!verifyOtpHash(phone, code, challenge.codeHash, this.env.OTP_PEPPER)) {
      throw new UnauthorizedException("Kod noto'g'ri yoki muddati o'tgan");
    }

    let user = await this.prisma.user.findUnique({ where: { phone } });
    if (!user) {
      const cleanName = name?.trim();
      if (!cleanName) throw new UnprocessableEntityException({ message: "Ismingizni kiriting", needsName: true });
      user = await this.prisma.user.create({ data: { phone, name: cleanName, role: "CLIENT" } });
    }
    if (!user.isActive) throw new UnauthorizedException("Hisob bloklangan");
    if (user.role !== "CLIENT") throw new UnauthorizedException("CRM xodimlari username va parol bilan kiradi");

    const consumed = await this.prisma.otpChallenge.updateMany({ where: { id: challenge.id, consumedAt: null }, data: { consumedAt: new Date() } });
    if (consumed.count === 0) throw new UnauthorizedException("Kod allaqachon ishlatilgan");

    return this.issueTokens(user, randomUUID(), meta, true);
  }

  /**
   * CRM xodimlari: username + parol. Himoya:
   *  - 5 ta xato urinishdan keyin hisob bloklanadi (15 daqiqa, keyin ikki barobar), rahbarga xabar;
   *  - rahbar, buxgalter, ombor mudiri uchun Telegram'ga keladigan ikkinchi kod;
   *  - login mavjud-mavjud emasligini javob yoki vaqt bo'yicha bilib bo'lmaydi.
   */
  async loginStaff(username: string, password: string, meta: { ip: string; userAgent: string }): Promise<IssuedTokens | { twoFactorRequired: true; ticket: string }> {
    const normalized = username.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({ where: { username: normalized } });
    if (user?.lockedUntil && user.lockedUntil > new Date()) {
      const min = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60_000);
      throw new HttpException(`Hisob vaqtincha bloklangan. ${min} daqiqadan keyin urinib ko'ring`, 423);
    }
    const ok = await verifyPassword(password, user?.passwordHash ?? DUMMY_HASH);
    if (!user || user.role === "CLIENT" || !user.isActive || !ok) {
      if (user && user.role !== "CLIENT") {
        const fails = user.failedLogins + 1;
        const lock = lockMinutes(fails);
        await this.prisma.user.update({
          where: { id: user.id },
          data: { failedLogins: fails, ...(lock ? { lockedUntil: new Date(Date.now() + lock * 60_000) } : {}) },
        });
        if (lock) await this.notify.toRole("OWNER", "account_locked", { name: user.name, minutes: lock }).catch(() => undefined);
      }
      throw new UnauthorizedException("Username yoki parol noto'g'ri");
    }
    if (user.failedLogins || user.lockedUntil) await this.prisma.user.update({ where: { id: user.id }, data: { failedLogins: 0, lockedUntil: null } });

    if (TWO_FACTOR_ROLES.has(user.role) && user.telegramId) {
      const code = generateOtp();
      const key = `2fa:${user.id}`;
      await this.prisma.otpChallenge.updateMany({ where: { phone: key, consumedAt: null }, data: { consumedAt: new Date() } });
      const ch = await this.prisma.otpChallenge.create({
        data: { phone: key, purpose: "2fa", ip: meta.ip, codeHash: hashOtp(key, code, this.env.OTP_PEPPER), expiresAt: new Date(Date.now() + 180_000) },
      });
      await this.notify.toUser(user.id, "login_code", { code }, ["TELEGRAM"]);
      return { twoFactorRequired: true, ticket: ch.id };
    }
    return this.issueTokens(user, randomUUID(), meta, true);
  }

  /** Ikkinchi bosqich: Telegram'ga kelgan kod */
  async verifyStaff2fa(ticket: string, code: string, meta: { ip: string; userAgent: string }): Promise<IssuedTokens> {
    const ch = await this.prisma.otpChallenge.findUnique({ where: { id: ticket } });
    if (!ch || ch.purpose !== "2fa" || ch.consumedAt || ch.expiresAt < new Date()) throw new UnauthorizedException("Kod muddati o'tgan. Qayta kiring");
    const upd = await this.prisma.otpChallenge.updateMany({ where: { id: ch.id, attempts: { lt: OTP_POLICY.maxVerifyAttempts }, consumedAt: null }, data: { attempts: { increment: 1 } } });
    if (upd.count === 0) throw new HttpException("Urinishlar tugadi. Qayta kiring", HttpStatus.TOO_MANY_REQUESTS);
    if (!verifyOtpHash(ch.phone, code, ch.codeHash, this.env.OTP_PEPPER)) throw new UnauthorizedException("Kod noto'g'ri");
    const consumed = await this.prisma.otpChallenge.updateMany({ where: { id: ch.id, consumedAt: null }, data: { consumedAt: new Date() } });
    if (consumed.count === 0) throw new UnauthorizedException();
    const user = await this.prisma.user.findUnique({ where: { id: ch.phone.slice(4) } });
    if (!user || !user.isActive) throw new UnauthorizedException();
    return this.issueTokens(user, randomUUID(), meta, true);
  }

  /** Parolni almashtirish: joriy parol talab qilinadi; barcha sessiyalar yopiladi */
  async changePassword(userId: string, current: string, next: string): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || user.role === "CLIENT" || !user.passwordHash) throw new UnauthorizedException();
    if (!(await verifyPassword(current, user.passwordHash))) throw new UnauthorizedException("Joriy parol noto'g'ri");
    const errors = validatePassword(next, { username: user.username, name: user.name });
    if (await verifyPassword(next, user.passwordHash)) errors.push("Yangi parol eskisidan farq qilsin");
    if (errors.length) throw new BadRequestException({ message: "Parol talablarga mos emas", errors: errors.map((m) => ({ path: "newPassword", message: m })) });
    await this.prisma.user.update({ where: { id: userId }, data: { passwordHash: await hashPassword(next), mustChangePassword: false, passwordChangedAt: new Date() } });
    await this.logoutAll(userId);
  }

  /** Refresh token rotatsiyasi. Eski token qayta ishlatilsa — butun "oila" bekor qilinadi (o'g'irlik belgisi). */
  async refresh(refreshToken: string, meta: { ip: string; userAgent: string }): Promise<IssuedTokens> {
    if (typeof refreshToken !== "string" || refreshToken.length < 40 || refreshToken.length > 200) throw new UnauthorizedException();
    const hash = sha256Hex(refreshToken);
    const row = await this.prisma.refreshToken.findUnique({ where: { tokenHash: hash }, include: { user: true } });
    if (!row) throw new UnauthorizedException("Sessiya topilmadi");
    if (row.revokedAt) {
      await this.prisma.refreshToken.updateMany({ where: { familyId: row.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
      throw new UnauthorizedException("Sessiya bekor qilingan. Qayta kiring");
    }
    if (row.expiresAt < new Date() || !row.user.isActive) throw new UnauthorizedException("Sessiya muddati tugagan");

    const revoked = await this.prisma.refreshToken.updateMany({ where: { id: row.id, revokedAt: null }, data: { revokedAt: new Date() } });
    if (revoked.count === 0) throw new UnauthorizedException();
    const tokens = await this.issueTokens(row.user, row.familyId, meta);
    await this.prisma.refreshToken.update({ where: { id: row.id }, data: { replacedBy: sha256Hex(tokens.refreshToken) } });
    return tokens;
  }

  async logout(refreshToken: string | undefined): Promise<void> {
    if (!refreshToken) return;
    const row = await this.prisma.refreshToken.findUnique({ where: { tokenHash: sha256Hex(refreshToken) } });
    if (row) await this.prisma.refreshToken.updateMany({ where: { familyId: row.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  async logoutAll(userId: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  private async issueTokens(user: User, familyId: string, meta: { ip: string; userAgent: string }, isLogin = false): Promise<IssuedTokens> {
    if (isLogin) await this.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    const accessToken = await this.jwt.signAsync(
      { sub: user.id, role: user.role, phone: user.phone, typ: "access" },
      { secret: this.env.JWT_ACCESS_SECRET, expiresIn: ACCESS_TTL_SECONDS, algorithm: "HS256" },
    );
    const refreshToken = randomBytes(48).toString("base64url");
    await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: sha256Hex(refreshToken),
        familyId,
        expiresAt: new Date(Date.now() + REFRESH_TTL_SECONDS * 1000),
        ip: meta.ip,
        userAgent: meta.userAgent.slice(0, 200),
      },
    });
    return {
      accessToken,
      refreshToken,
      accessExpiresIn: ACCESS_TTL_SECONDS,
      user: { id: user.id, name: user.name, phone: user.phone, role: user.role, mustChangePassword: user.mustChangePassword },
    };
  }
}
