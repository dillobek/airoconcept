"use client";

import Link from "next/link";
import { createContext, Suspense, useCallback, useContext, useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { Permission } from "@ip/core/permissions";
import { api, ApiError } from "@/lib/api";
import { Icon, type IconName } from "@/components/Icon";

export interface Me {
  id: string;
  name: string;
  role: string;
  username?: string | null;
  mustChangePassword?: boolean;
  permissions: Permission[];
}

const MeContext = createContext<Me | null>(null);
export const useMe = () => useContext(MeContext);
/** Komponent ichida: tugma/ustunni huquqqa qarab ko'rsatish (server baribir o'zi tekshiradi) */
export function useCan() {
  const me = useMe();
  return (...perms: Permission[]) => !!me && perms.some((p) => me.permissions.includes(p));
}

export const ROLE_LABEL: Record<string, string> = {
  OWNER: "Rahbar", MANAGER: "Menejer", DESIGNER: "Dizayner", MEASURER: "O'lchovchi", SUPPLY: "Ta'minotchi", PRODUCTION: "Sex",
  WAREHOUSE: "Omborchi", DRIVER: "Haydovchi", INSTALLER: "Montajchi", FOREMAN: "Prorab", ACCOUNTANT: "Buxgalter", CLIENT: "Mijoz",
};

export const initials = (name: string) =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");

type Badge = "leads" | "coord" | "stock" | "tasks";
interface NavLink { href: string; label: string; icon: IconName; perms?: Permission[]; badge?: Badge; match?: string }

/** Menyu: bitta tizim — CRM, Koordinator, ERP, Moliya, Jamoa. Ko'rinishi huquqqa bog'liq. */
const NAV: { group: string; links: NavLink[] }[] = [
  {
    group: "Asosiy",
    links: [
      { href: "/", label: "Bosh panel", icon: "dash", perms: ["dashboard.view"] },
      { href: "/mening-kunim", label: "Mening kunim", icon: "sun" },
      { href: "/vazifalar", label: "Vazifalarim", icon: "tasks", badge: "tasks" },
    ],
  },
  {
    group: "Savdo · CRM",
    links: [
      { href: "/buyurtmalar?holat=PLACED", match: "/buyurtmalar?holat=PLACED", label: "Lidlar", icon: "leads", perms: ["orders.view_all", "orders.manage"], badge: "leads" },
      { href: "/buyurtmalar", label: "Buyurtmalar", icon: "orders" },
      { href: "/katalog", label: "Katalog", icon: "catalog", perms: ["catalog.manage"] },
    ],
  },
  {
    group: "Koordinator",
    links: [{ href: "/koordinator", label: "Kun rejasi", icon: "coord", perms: ["coordination.view"], badge: "coord" }],
  },
  {
    group: "Ishlab chiqarish · ERP",
    links: [
      { href: "/ishlab-chiqarish", label: "Sex", icon: "prod", perms: ["production.view", "production.manage"] },
      { href: "/ombor", label: "Ombor", icon: "stock", perms: ["inventory.view"], badge: "stock" },
      { href: "/taminot", label: "Ta'minot", icon: "supply", perms: ["purchasing.view"] },
    ],
  },
  {
    group: "Moliya",
    links: [
      { href: "/moliya", label: "Kassa va hisobot", icon: "cash", perms: ["finance.view"] },
      { href: "/ish-haqi", label: "Ish haqi", icon: "wallet", perms: ["payroll.view", "payroll.manage"] },
    ],
  },
  {
    group: "Jamoa",
    links: [
      { href: "/xodimlar", label: "Xodimlar", icon: "staff", perms: ["staff.manage", "payroll.view"] },
      { href: "/rollar", label: "Rollar va huquqlar", icon: "shield", perms: ["roles.manage"] },
      { href: "/qoidalar", label: "Avtomatik qoidalar", icon: "bolt", perms: ["automation.manage"] },
    ],
  },
];

const PUBLIC_PATHS = ["/kirish"];

/** Tizim faqat xodimlar uchun: kirmagan yoki mijoz bo'lsa — kirish sahifasiga */
export function Shell({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<div style={{ padding: 40 }} className="muted">Yuklanmoqda…</div>}>
      <ShellInner>{children}</ShellInner>
    </Suspense>
  );
}

function ShellInner({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const sp = useSearchParams();
  const search = sp.toString() ? `?${sp.toString()}` : "";
  const router = useRouter();
  const [me, setMe] = useState<Me | null>(null);
  const [checked, setChecked] = useState(false);
  const [badges, setBadges] = useState<Partial<Record<Badge, number>>>({});
  const [drawer, setDrawer] = useState(false);

  useEffect(() => {
    if (PUBLIC_PATHS.includes(path)) return setChecked(true);
    Promise.all([api<Omit<Me, "permissions">>("/auth/me"), api<{ permissions: Permission[] }>("/access/me")])
      .then(([u, a]) => {
        if (u.role === "CLIENT") throw new ApiError(403, "Xodim emas");
        setMe({ ...u, permissions: a.permissions });
        if (u.mustChangePassword && path !== "/parol") router.replace("/parol");
      })
      .catch(() => router.replace(`/kirish?next=${encodeURIComponent(path)}`))
      .finally(() => setChecked(true));
  }, [path, router]);

  const loadBadges = useCallback(() => {
    api<Partial<Record<Badge, number>>>("/erp/badges").then(setBadges).catch(() => {});
  }, []);
  useEffect(() => {
    if (!me) return;
    loadBadges();
    const t = setInterval(loadBadges, 60_000);
    return () => clearInterval(t);
  }, [me, loadBadges]);
  useEffect(() => setDrawer(false), [path, search]);

  if (PUBLIC_PATHS.includes(path)) return <>{children}</>;
  if (!checked || !me) return <div style={{ padding: 40 }} className="muted">Yuklanmoqda…</div>;

  const can = (perms?: Permission[]) => !perms || perms.some((p) => me.permissions.includes(p));
  const active = (l: NavLink) => {
    if (l.match) return `${path}${search}` === l.match;
    if (l.href === "/") return path === "/";
    if (l.href === "/buyurtmalar" && search.includes("holat=")) return false;
    return path === l.href || path.startsWith(`${l.href}/`);
  };
  const home = can(["dashboard.view"]) ? "/" : "/mening-kunim";

  const menu = (
    <>
      {me.mustChangePassword ? (
        <Link href="/parol" className="nav active"><span className="nav-l"><Icon name="key" />Parolni almashtiring</span></Link>
      ) : (
        NAV.map((g) => {
          const links = g.links.filter((l) => can(l.perms));
          if (!links.length) return null;
          return (
            <div key={g.group} style={{ display: "contents" }}>
              <div className="group">{g.group}</div>
              {links.map((l) => {
                const n = l.badge ? badges[l.badge] : undefined;
                return (
                  <Link key={l.href} href={l.href} className={`nav${active(l) ? " active" : ""}`} aria-current={active(l) ? "page" : undefined}>
                    <span className="nav-l"><Icon name={l.icon} />{l.label}</span>
                    {n ? <span className="nav-badge" aria-label={`${n} ta`}>{n > 99 ? "99+" : n}</span> : null}
                  </Link>
                );
              })}
            </div>
          );
        })
      )}
      <span style={{ flex: 1, minHeight: 12 }} />
      <div className="me">
        <span className="avatar" aria-hidden="true">{initials(me.name)}</span>
        <span style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
          <strong style={{ color: "#fff", fontSize: 14 }}>{me.name}</strong>
          <span>{ROLE_LABEL[me.role] ?? me.role}{me.username ? ` · @${me.username}` : ""}</span>
        </span>
      </div>
      <Link href="/parol" className="nav"><span className="nav-l"><Icon name="key" />Parolni o&apos;zgartirish</span></Link>
      <button
        className="nav nav-btn"
        onClick={async () => {
          await api("/auth/logout", { method: "POST", body: {} }).catch(() => {});
          router.replace("/kirish");
        }}
      >
        <span className="nav-l"><Icon name="logout" />Chiqish</span>
      </button>
    </>
  );

  return (
    <MeContext.Provider value={me}>
      <div className="shell">
        <nav className="side" aria-label="Asosiy menyu">
          <Link href={home} className="logo">
            <img src="/logo.png" alt="" width={44} height={44} />
            <span>AIRO concept<small>ERP · CRM</small></span>
          </Link>
          {menu}
        </nav>

        <header className="mtop">
          <Link href={home} className="logo"><img src="/logo.png" alt="" width={34} height={34} /><span>AIRO concept</span></Link>
          <button className="icon-btn" aria-label="Menyu" aria-expanded={drawer} onClick={() => setDrawer(true)}><Icon name="menu" size={22} /></button>
        </header>
        {drawer && (
          <div className="drawer-bg" onClick={() => setDrawer(false)}>
            <nav className="side drawer" aria-label="Menyu" onClick={(e) => e.stopPropagation()}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "0 4px 8px" }}>
                <span style={{ fontWeight: 800 }}>Menyu</span>
                <button className="icon-btn dark" aria-label="Yopish" onClick={() => setDrawer(false)}><Icon name="close" size={20} /></button>
              </div>
              {menu}
            </nav>
          </div>
        )}

        <main className="content">{children}</main>

        <nav className="mbottom" aria-label="Pastki menyu">
          <Link href="/mening-kunim" className={path === "/mening-kunim" ? "on" : ""}><Icon name="sun" size={22} />Bugun</Link>
          <Link href="/vazifalar" className={path === "/vazifalar" ? "on" : ""}>
            <Icon name="tasks" size={22} />Vazifalar{badges.tasks ? <i className="dot" aria-label={`${badges.tasks} ta`} /> : null}
          </Link>
          {can(["dashboard.view"]) ? (
            <Link href="/" className={path === "/" ? "on" : ""}><Icon name="dash" size={22} />Panel</Link>
          ) : (
            <Link href="/mening-kunim#hisob" className=""><Icon name="wallet" size={22} />Hisobim</Link>
          )}
          <button onClick={() => setDrawer(true)} aria-label="Barcha bo'limlar"><Icon name="menu" size={22} />Menyu</button>
        </nav>
      </div>
    </MeContext.Provider>
  );
}
