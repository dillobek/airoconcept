"use client";

import Link from "next/link";
import { createContext, useContext, useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import type { Permission } from "@ip/core/permissions";
import { api, ApiError } from "@/lib/api";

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

/** Menyu: bitta tizim — CRM (savdo) va ERP (ombor, ta'minot, sex, moliya) bo'limlari. Ko'rinishi huquqqa bog'liq. */
const NAV: { group: string; links: { href: string; label: string; perms?: Permission[] }[] }[] = [
  {
    group: "Umumiy",
    links: [
      { href: "/", label: "Bosh panel", perms: ["dashboard.view"] },
      { href: "/vazifalar", label: "Vazifalarim" },
    ],
  },
  {
    group: "Savdo · CRM",
    links: [
      { href: "/buyurtmalar", label: "Buyurtmalar" },
      { href: "/katalog", label: "Katalog", perms: ["catalog.manage"] },
    ],
  },
  {
    group: "Ishlab chiqarish · ERP",
    links: [
      { href: "/ishlab-chiqarish", label: "Sex topshiriqlari", perms: ["production.view", "production.manage"] },
      { href: "/ombor", label: "Ombor", perms: ["inventory.view"] },
      { href: "/taminot", label: "Ta'minot", perms: ["purchasing.view"] },
    ],
  },
  {
    group: "Moliya",
    links: [
      { href: "/moliya", label: "Kassa va hisobot", perms: ["finance.view"] },
      { href: "/ish-haqi", label: "Ish haqi", perms: ["payroll.view", "payroll.manage"] },
    ],
  },
  {
    group: "Boshqaruv",
    links: [
      { href: "/xodimlar", label: "Xodimlar", perms: ["staff.manage"] },
      { href: "/rollar", label: "Rollar va huquqlar", perms: ["roles.manage"] },
      { href: "/qoidalar", label: "Avtomatik qoidalar", perms: ["automation.manage"] },
    ],
  },
];

const PUBLIC_PATHS = ["/kirish"];

/** Tizim faqat xodimlar uchun: kirmagan yoki mijoz bo'lsa — kirish sahifasiga */
export function Shell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const [me, setMe] = useState<Me | null>(null);
  const [checked, setChecked] = useState(false);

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

  if (PUBLIC_PATHS.includes(path)) return <>{children}</>;
  if (!checked || !me) return <div style={{ padding: 40 }} className="muted">Yuklanmoqda…</div>;

  const can = (perms?: Permission[]) => !perms || perms.some((p) => me.permissions.includes(p));
  const active = (href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(`${href}/`));

  return (
    <MeContext.Provider value={me}>
      <div className="shell">
        <nav className="side" aria-label="Asosiy menyu">
          <Link href="/" className="logo">
            <img src="/logo.png" alt="" width={44} height={44} />
            <span>AIRO concept<small>ERP · CRM</small></span>
          </Link>
          {me.mustChangePassword ? (
            <Link href="/parol" className="nav active">Parolni almashtiring</Link>
          ) : (
            NAV.map((g) => {
              const links = g.links.filter((l) => can(l.perms));
              if (!links.length) return null;
              return (
                <div key={g.group} style={{ display: "contents" }}>
                  <div className="group">{g.group}</div>
                  {links.map((l) => (
                    <Link key={l.href} href={l.href} className={`nav${active(l.href) ? " active" : ""}`} aria-current={active(l.href) ? "page" : undefined}>{l.label}</Link>
                  ))}
                </div>
              );
            })
          )}
          <span style={{ flex: 1 }} />
          <div className="me">
            <strong style={{ color: "#fff", display: "block" }}>{me.name}</strong>
            {ROLE_LABEL[me.role] ?? me.role}
            {me.username ? <> · @{me.username}</> : null}
          </div>
          <Link href="/parol" className="nav">Parolni o'zgartirish</Link>
          <button
            className="btn btn-ghost btn-sm"
            style={{ margin: "6px 12px 0" }}
            onClick={async () => {
              await api("/auth/logout", { method: "POST", body: {} }).catch(() => {});
              router.replace("/kirish");
            }}
          >
            Chiqish
          </button>
        </nav>
        <main className="content">{children}</main>
      </div>
    </MeContext.Provider>
  );
}
