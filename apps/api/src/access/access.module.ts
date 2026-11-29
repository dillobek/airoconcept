import {
  BadRequestException,
  Body,
  CanActivate,
  Controller,
  ExecutionContext,
  ForbiddenException,
  Get,
  Global,
  Injectable,
  Module,
  Param,
  Put,
  SetMetadata,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { z } from "zod";
import type { Role } from "@prisma/client";
import { PERMISSIONS, PERMISSION_GROUPS, ROLES, isPermission, resolvePermissions, type Permission } from "@ip/core";
import { PrismaService } from "../prisma/prisma.service";
import { AuditService } from "../common/audit";
import { AuthUser, AuthedRequest, CurrentUser, ZodPipe } from "../common/http";

export const PERMS_KEY = "perms";
/** Endpointga kirish uchun shu huquqlardan BIRI kerak */
export const Perm = (...perms: Permission[]) => SetMetadata(PERMS_KEY, perms);

@Injectable()
export class PermissionsService {
  private cache: { map: Map<Role, Permission[]>; at: number } | null = null;
  constructor(private readonly prisma: PrismaService) {}

  private async load(): Promise<Map<Role, Permission[]>> {
    if (this.cache && Date.now() - this.cache.at < 30_000) return this.cache.map;
    const rows = await this.prisma.rolePermission.findMany();
    const overrides = new Map(rows.map((r) => [r.role, r.permissions]));
    const map = new Map<Role, Permission[]>();
    for (const role of ROLES) map.set(role, resolvePermissions(role, overrides.get(role) ?? null));
    this.cache = { map, at: Date.now() };
    return map;
  }

  async forRole(role: Role): Promise<Permission[]> {
    return (await this.load()).get(role) ?? [];
  }

  async has(user: Pick<AuthUser, "role">, perm: Permission): Promise<boolean> {
    return (await this.forRole(user.role)).includes(perm);
  }

  async assert(user: Pick<AuthUser, "role">, perm: Permission) {
    if (!(await this.has(user, perm))) throw new ForbiddenException("Bu amal uchun huquqingiz yo'q");
  }

  invalidate() {
    this.cache = null;
  }
}

/** Global guard: @Perm(...) qo'yilgan endpointlarda huquqni tekshiradi */
@Injectable()
export class PermGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly perms: PermissionsService) {}
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const needed = this.reflector.getAllAndOverride<Permission[] | undefined>(PERMS_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (!needed || needed.length === 0) return true;
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    if (!req.user) throw new ForbiddenException();
    const mine = await this.perms.forRole(req.user.role);
    if (!needed.some((p) => mine.includes(p))) throw new ForbiddenException("Bu amal uchun huquqingiz yo'q");
    return true;
  }
}

const RolePermsDto = z.object({ permissions: z.array(z.string().max(64)).max(100) });

@Controller("access")
export class AccessController {
  constructor(private readonly prisma: PrismaService, private readonly perms: PermissionsService, private readonly audit: AuditService) {}

  /** Joriy foydalanuvchining huquqlari (CRM menyusi shundan quriladi) */
  @Get("me")
  async me(@CurrentUser() u: AuthUser) {
    return { role: u.role, permissions: await this.perms.forRole(u.role) };
  }

  /** Huquqlar jadvali: barcha rollar × huquqlar */
  @Get("matrix")
  async matrix(@CurrentUser() u: AuthUser) {
    await this.perms.assert(u, "roles.manage");
    const roles = ROLES.filter((r) => r !== "CLIENT");
    const rows = await this.prisma.rolePermission.findMany();
    const changed = new Set(rows.map((r) => r.role));
    return {
      groups: PERMISSION_GROUPS.map((g) => ({ title: g.title, items: g.items.map((p) => ({ key: p, label: PERMISSIONS[p] })) })),
      roles: await Promise.all(roles.map(async (r) => ({ role: r, permissions: await this.perms.forRole(r), customized: changed.has(r), locked: r === "OWNER" }))),
    };
  }

  @Put("roles/:role")
  async update(
    @CurrentUser() u: AuthUser,
    @Param("role", new ZodPipe(z.enum(ROLES))) role: Role,
    @Body(new ZodPipe(RolePermsDto)) dto: z.infer<typeof RolePermsDto>,
  ) {
    await this.perms.assert(u, "roles.manage");
    if (role === "OWNER" || role === "CLIENT") throw new BadRequestException("Bu rolning huquqlari o'zgarmaydi");
    const clean = [...new Set(dto.permissions.filter(isPermission))].filter((p) => p !== "roles.manage");
    await this.prisma.rolePermission.upsert({ where: { role }, create: { role, permissions: clean, updatedById: u.id }, update: { permissions: clean, updatedById: u.id } });
    this.perms.invalidate();
    await this.audit.record(u.id, "roles.update", "role", role, { permissions: clean });
    return { role, permissions: await this.perms.forRole(role) };
  }

  /** Standart huquqlarga qaytarish */
  @Put("roles/:role/reset")
  async reset(@CurrentUser() u: AuthUser, @Param("role", new ZodPipe(z.enum(ROLES))) role: Role) {
    await this.perms.assert(u, "roles.manage");
    await this.prisma.rolePermission.deleteMany({ where: { role } });
    this.perms.invalidate();
    await this.audit.record(u.id, "roles.reset", "role", role);
    return { role, permissions: await this.perms.forRole(role) };
  }
}

@Global()
@Module({ controllers: [AccessController], providers: [PermissionsService, PermGuard], exports: [PermissionsService, PermGuard] })
export class AccessModule {}
