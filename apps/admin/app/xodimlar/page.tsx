"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { errMsg, som } from "@/lib/format";
import { initials, ROLE_LABEL, useCan, useMe } from "@/components/Shell";
import { F, Modal } from "@/components/Modal";
import { Icon } from "@/components/Icon";

interface Person {
  id: string; name: string; username: string | null; phone: string | null; role: string; region: string | null; isActive: boolean;
  department: string; status: "work" | "onsite" | "leave" | "blocked"; onLeaveUntil: string | null; activeItems: number; loadPct: number;
  monthEarnedTiyin?: number; balanceTiyin?: number;
  security: { needs2fa: boolean; telegramLinked: boolean; mustChangePassword: boolean; locked: boolean; lastLoginAt: string | null };
}
interface Overview {
  people: Person[];
  roles: { role: string; n: number }[];
  totals: { active: number; atWork: number; onSite: number; onLeave: number; departments: number; monthEarnedTiyin?: number; toPayTiyin?: number };
  security: { twoFactorRequired: number; twoFactorLinked: number; missing2fa: { id: string; name: string; role: string }[]; mustChangePassword: number; locked: number };
}

const DEPS = [
  { id: "all", label: "Hammasi" }, { id: "sales", label: "Savdo" }, { id: "prod", label: "Sex" }, { id: "mont", label: "Montaj" }, { id: "stock", label: "Ombor" }, { id: "office", label: "Ofis" },
];
const STATUS: Record<Person["status"], [string, string]> = { work: ["Ishda", "green"], onsite: ["Obyektda", "blue"], leave: ["Ta'tilda", "amber"], blocked: ["Bloklangan", "red"] };
const ASSIGNABLE = Object.entries(ROLE_LABEL).filter(([k]) => k !== "OWNER" && k !== "CLIENT");
const mln = (t?: number) => (t == null ? "—" : t >= 1e8 ? `${(t / 1e8).toLocaleString("ru-RU", { maximumFractionDigits: 1 })} mln` : som(t));

function security(p: Person): [string, string] {
  if (p.security.locked) return ["Bloklangan (parol)", "red"];
  if (p.security.mustChangePassword) return ["Parol almashtirsin", "amber"];
  if (p.security.needs2fa && !p.security.telegramLinked) return ["Telegram ulanmagan", "red"];
  if (p.security.needs2fa) return ["Parol + Telegram", ""];
  return ["Parol", "grey"];
}

/** Jamoa paneli: kim qayerda, yuklamasi, ish haqi qoldig'i va kirish xavfsizligi */
export default function Xodimlar() {
  const me = useMe();
  const can = useCan();
  const manage = can("staff.manage");
  const [d, setD] = useState<Overview | null>(null);
  const [dep, setDep] = useState("all");
  const [q, setQ] = useState("");
  const [modal, setModal] = useState<"new" | Person | null>(null);
  const [msg, setMsg] = useState<{ ok?: string; err?: string }>({});

  const load = useCallback(() => {
    api<Overview>("/team/overview").then(setD).catch((e) => setMsg({ err: errMsg(e) }));
  }, []);
  useEffect(load, [load]);

  const shown = (d?.people ?? []).filter((p) => (dep === "all" || p.department === dep) && (!q || `${p.name} ${p.username ?? ""} ${p.phone ?? ""}`.toLowerCase().includes(q.toLowerCase())));
  const money = d?.totals.monthEarnedTiyin !== undefined;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <header style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "12px 16px" }}>
        <div style={{ flex: "1 1 240px" }}>
          <span className="muted" style={{ fontSize: 13, fontWeight: 600 }}>Jamoa</span>
          <h1 style={{ margin: "2px 0 0" }}>Xodimlar</h1>
        </div>
        {can("payroll.view", "payroll.manage") && <Link href="/ish-haqi" className="btn btn-ghost">Ish haqi hisoboti</Link>}
        {manage && <button className="btn btn-primary" onClick={() => setModal("new")}><Icon name="plus" size={16} stroke={2.5} />Xodim qo&apos;shish</button>}
      </header>
      {msg.err && <p className="error" role="alert">{msg.err}</p>}
      {msg.ok && <p className="okmsg" role="status">{msg.ok}</p>}

      {!d ? <p className="muted">Yuklanmoqda…</p> : (
        <>
          <section className="kpis" aria-label="Jamoa ko'rsatkichlari">
            <div className="kpi" style={{ background: "var(--brand-900)", borderColor: "var(--brand-900)" }}>
              <span className="l" style={{ color: "#a9d6cf" }}>Jami xodim</span><span className="v" style={{ color: "#fff" }}>{d.totals.active}</span>
              <span className="n" style={{ color: "#a9d6cf" }}>{d.totals.departments} bo&apos;lim</span>
            </div>
            <div className="kpi"><span className="l">Bugun ishda</span><span className="v">{d.totals.atWork}</span><span className="n">{d.totals.onSite} tasi obyektda{d.totals.onLeave ? ` · ${d.totals.onLeave} ta'tilda` : ""}</span></div>
            {money && <div className="kpi"><span className="l">Shu oy ishlab topilgan</span><span className="v">{mln(d.totals.monthEarnedTiyin)}</span><span className="n" style={{ color: "var(--muted)" }}>ishbay va bonus</span></div>}
            {money && <div className="kpi"><span className="l">To&apos;lanishi kerak</span><span className="v">{mln(d.totals.toPayTiyin)}</span><Link href="/ish-haqi" className="n warn" style={{ textDecoration: "none" }}>To&apos;lovni yozish →</Link></div>}
          </section>

          <div style={{ display: "flex", flexWrap: "wrap", gap: 16, alignItems: "flex-start" }}>
            <section className="panel" style={{ flex: "999 1 640px" }}>
              <div className="ph" style={{ alignItems: "center" }}>
                <div className="chips" role="group" aria-label="Bo'lim">
                  {DEPS.map((x) => {
                    const n = x.id === "all" ? d.people.length : d.people.filter((p) => p.department === x.id).length;
                    return <button key={x.id} className={dep === x.id ? "on" : ""} aria-pressed={dep === x.id} onClick={() => setDep(x.id)}>{x.label} <span style={{ opacity: 0.7 }}>{n}</span></button>;
                  })}
                </div>
                <label style={{ display: "flex", alignItems: "center", gap: 8, height: 38, padding: "0 12px", border: "1px solid var(--line)", borderRadius: 10 }}>
                  <Icon name="search" size={16} style={{ color: "var(--muted)" }} />
                  <input aria-label="Xodim qidirish" placeholder="Ism, login yoki telefon" value={q} onChange={(e) => setQ(e.target.value)} style={{ border: 0, outline: 0, font: "inherit", fontSize: 13, width: 160, background: "transparent" }} />
                </label>
              </div>
              <div className="table-wrap">
                <table style={{ minWidth: 820 }}>
                  <thead>
                    <tr><th>Xodim</th><th>Rol</th><th>Bugun</th><th>Yuklama</th>{money && <><th className="num">Oy ishbay</th><th className="num">Qoldiq</th></>}<th>Kirish</th>{manage && <th />}</tr>
                  </thead>
                  <tbody>
                    {shown.map((p) => {
                      const [sl, sc] = STATUS[p.status];
                      const [kl, kc] = security(p);
                      return (
                        <tr key={p.id} style={{ opacity: p.isActive ? 1 : 0.55 }}>
                          <td>
                            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                              <span className="avatar soft" style={{ width: 34, height: 34, fontSize: 12 }} aria-hidden="true">{initials(p.name)}</span>
                              <div style={{ display: "flex", flexDirection: "column" }}><b style={{ fontSize: 14 }}>{p.name}</b><span className="muted" style={{ fontSize: 12 }}>{p.username ? `@${p.username}` : p.phone ?? "—"}</span></div>
                            </div>
                          </td>
                          <td style={{ fontWeight: 600 }}>{ROLE_LABEL[p.role] ?? p.role}</td>
                          <td><span className={`pill ${sc}`}>{sl}</span>{p.status === "leave" && p.onLeaveUntil && <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>{new Date(p.onLeaveUntil).toLocaleDateString("uz-UZ")} gacha</div>}</td>
                          <td>
                            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                              <div className="bar" style={{ width: 80, height: 6, background: "#eef2f1" }}><i style={{ width: `${p.loadPct}%`, background: p.loadPct > 90 ? "#d68a1c" : "#119887" }} /></div>
                              <span style={{ fontWeight: 700, color: "#3d4d4a" }}>{p.activeItems ? `${p.activeItems} ta` : "—"}</span>
                            </div>
                          </td>
                          {money && <><td className="num">{p.monthEarnedTiyin ? som(p.monthEarnedTiyin) : "—"}</td><td className="num" style={{ fontWeight: 800, color: (p.balanceTiyin ?? 0) < 0 ? "var(--danger)" : "var(--brand-700)" }}>{som(p.balanceTiyin)}</td></>}
                          <td><span className={`pill ${kc}`}>{kl}</span></td>
                          {manage && <td>{p.id !== me?.id && <button className="btn btn-ghost btn-sm" onClick={() => setModal(p)}>Boshqarish</button>}</td>}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {shown.length === 0 && <p className="empty">Hech kim topilmadi.</p>}
            </section>

            <aside style={{ flex: "1 1 300px", minWidth: 0, display: "flex", flexDirection: "column", gap: 16 }}>
              <section className="panel">
                <div className="ph"><h2 style={{ fontSize: 16 }}>Rollar</h2>{can("roles.manage") && <Link href="/rollar">Huquqlar jadvali</Link>}</div>
                {d.roles.sort((a, b) => b.n - a.n).map((r) => (
                  <div key={r.role} style={{ display: "flex", justifyContent: "space-between", fontSize: 14, padding: "6px 0", borderBottom: "1px solid #eef2f1" }}><span style={{ fontWeight: 600 }}>{ROLE_LABEL[r.role] ?? r.role}</span><b style={{ color: "var(--brand-900)" }}>{r.n}</b></div>
                ))}
              </section>
              <section className="panel">
                <h2 style={{ margin: 0, fontSize: 16 }}>Kirish xavfsizligi</h2>
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13 }}><span style={{ fontWeight: 600 }}>Telegram kod ulangan</span><b>{d.security.twoFactorLinked} / {d.security.twoFactorRequired}</b></div>
                  <div className="bar" style={{ height: 6, background: "#eef2f1" }}><i style={{ width: `${d.security.twoFactorRequired ? (d.security.twoFactorLinked / d.security.twoFactorRequired) * 100 : 100}%` }} /></div>
                  <span className="muted" style={{ fontSize: 12 }}>Rahbar, buxgalter va omborchilar uchun majburiy</span>
                </div>
                {d.security.missing2fa.map((p) => (
                  <div key={p.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", borderRadius: 12, background: "var(--warn-soft)" }}>
                    <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#d68a1c", flex: "none" }} aria-hidden="true" />
                    <span style={{ fontSize: 13, color: "#4d3305", flex: 1 }}>{p.name} ({ROLE_LABEL[p.role]?.toLowerCase()}) Telegram botga ulanmagan</span>
                  </div>
                ))}
                {d.security.missing2fa.length > 0 && <p className="muted" style={{ fontSize: 12, margin: 0 }}>Ulash: xodim botga o&apos;z telefon kontaktini yuboradi (telefoni tizimda bo&apos;lishi kerak).</p>}
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13 }}><span style={{ color: "#3d4d4a" }}>Parolni almashtirishi kerak</span><b>{d.security.mustChangePassword}</b></div>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13 }}><span style={{ color: "#3d4d4a" }}>Bloklangan hisoblar</span><b style={{ color: d.security.locked ? "var(--danger)" : "var(--ok)" }}>{d.security.locked}</b></div>
              </section>
            </aside>
          </div>
        </>
      )}

      <Modal open={modal === "new"} title="Yangi xodim" onClose={() => setModal(null)}>
        <NewStaff onDone={(m) => { setModal(null); setMsg({ ok: m }); load(); }} />
      </Modal>
      <Modal open={typeof modal === "object" && modal !== null} title={typeof modal === "object" && modal ? modal.name : ""} onClose={() => setModal(null)}>
        {typeof modal === "object" && modal && <ManageStaff p={modal} onDone={(m) => { setModal(null); setMsg({ ok: m }); load(); }} />}
      </Modal>
    </div>
  );
}

function NewStaff({ onDone }: { onDone: (m: string) => void }) {
  const [f, setF] = useState({ name: "", username: "", password: "", role: "MANAGER", phone: "", region: "" });
  const [error, setError] = useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api("/staff", { method: "POST", body: { name: f.name, username: f.username, password: f.password, role: f.role, ...(f.phone ? { phone: f.phone } : {}), ...(f.region ? { region: f.region } : {}) } });
      onDone(`${f.name} qo'shildi. Birinchi kirishda o'z parolini o'rnatadi.`);
    } catch (err) {
      setError(errMsg(err));
    }
  }
  return (
    <form onSubmit={submit}>
      {error && <p className="error" role="alert">{error}</p>}
      <F label="Ism familiya"><input className="input" required maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></F>
      <div className="row" style={{ gap: 10 }}>
        <F label="Login"><input className="input" required minLength={3} maxLength={40} autoCapitalize="none" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value.toLowerCase() })} /></F>
        <F label="Rol"><select className="input" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>{ASSIGNABLE.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></F>
      </div>
      <F label="Vaqtinchalik parol (kamida 12 belgi)"><input className="input" type="password" autoComplete="new-password" required minLength={12} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></F>
      <div className="row" style={{ gap: 10 }}>
        <F label="Telefon (Telegram ulash uchun)"><input className="input" inputMode="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} placeholder="+998 90 123 45 67" /></F>
        <F label="Hudud"><input className="input" maxLength={60} value={f.region} onChange={(e) => setF({ ...f, region: e.target.value })} /></F>
      </div>
      <button className="btn btn-primary">Qo&apos;shish</button>
    </form>
  );
}

function ManageStaff({ p, onDone }: { p: Person; onDone: (m: string) => void }) {
  const [role, setRole] = useState(p.role);
  const [password, setPassword] = useState("");
  const [leave, setLeave] = useState(p.onLeaveUntil ? new Date(p.onLeaveUntil).toISOString().slice(0, 10) : "");
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>, m: string) => {
    setError(null);
    try { await fn(); onDone(m); } catch (e) { setError(errMsg(e)); }
  };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      {error && <p className="error" role="alert">{error}</p>}
      <form className="row" style={{ alignItems: "flex-end", gap: 10 }} onSubmit={(e) => { e.preventDefault(); void run(() => api(`/staff/${p.id}`, { method: "PATCH", body: { role } }), "Rol o'zgardi — xodim qaytadan kiradi"); }}>
        <F label="Rol"><select className="input" value={role} onChange={(e) => setRole(e.target.value)}>{ASSIGNABLE.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></F>
        <button className="btn btn-ghost btn-sm" style={{ marginBottom: 12 }} disabled={role === p.role}>Saqlash</button>
      </form>
      <form className="row" style={{ alignItems: "flex-end", gap: 10 }} onSubmit={(e) => { e.preventDefault(); void run(() => api(`/team/${p.id}/leave`, { method: "PATCH", body: { until: leave ? new Date(`${leave}T23:59:00+05:00`).toISOString() : null } }), leave ? "Ta'til belgilandi" : "Ta'til bekor qilindi"); }}>
        <F label="Ta'tilda (shu sanagacha)"><input className="input" type="date" value={leave} onChange={(e) => setLeave(e.target.value)} /></F>
        <button className="btn btn-ghost btn-sm" style={{ marginBottom: 12 }}>Saqlash</button>
      </form>
      <form className="row" style={{ alignItems: "flex-end", gap: 10 }} onSubmit={(e) => { e.preventDefault(); void run(() => api(`/staff/${p.id}`, { method: "PATCH", body: { password } }), "Yangi vaqtinchalik parol berildi, eski seanslar yopildi"); }}>
        <F label="Yangi vaqtinchalik parol"><input className="input" type="password" autoComplete="new-password" minLength={12} value={password} onChange={(e) => setPassword(e.target.value)} /></F>
        <button className="btn btn-ghost btn-sm" style={{ marginBottom: 12 }} disabled={password.length < 12}>Berish</button>
      </form>
      <button
        className="btn btn-ghost"
        style={{ color: p.isActive ? "var(--danger)" : "var(--brand-700)" }}
        onClick={() => { if (confirm(p.isActive ? `${p.name} bloklansinmi? Barcha seanslari yopiladi.` : `${p.name} faollashtirilsinmi?`)) void run(() => api(`/staff/${p.id}`, { method: "PATCH", body: { isActive: !p.isActive } }), p.isActive ? "Bloklandi" : "Faollashtirildi"); }}
      >
        {p.isActive ? "Hisobni bloklash" : "Hisobni faollashtirish"}
      </button>
    </div>
  );
}
