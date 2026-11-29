"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ORDER_STATUS_LABEL_UZ, type OrderStatus } from "@ip/core/order-state";
import { WORK_STAGES, WORK_STAGE_LABEL_UZ, type WorkStage } from "@ip/core/production";
import { api } from "@/lib/api";
import { errMsg, qty, som } from "@/lib/format";
import { initials, ROLE_LABEL, useCan, useMe } from "@/components/Shell";
import { Icon } from "@/components/Icon";

type Period = "today" | "week" | "month";
interface Ev { id: string; kind: string; kindLabel: string; group: "visit" | "delivery" | "install"; title: string; startsAt: string; address: string; order: { id: string; number: number } | null; assignee: { name: string } | null; vehicle: { plate: string } | null }
interface Dash {
  sales?: { ordersByStatus: Partial<Record<OrderStatus, number>>; activeOrders: number; newOrders: number; conversionPct: number | null; avgCheckTiyin: number | null; cycleDays: number | null };
  today?: { count: number; unassigned: number; events: Ev[] };
  production?: { workOrdersByStage: Partial<Record<WorkStage, number>>; active: number; late: number; utilizationPct: number | null };
  stock?: { lowCount: number; low: { id: string; name: string; unit: string; availableMilli: number; minQtyMilli: number; pct: number }[]; openPurchaseOrders: number };
  finance?: { incomeTiyin: number; changePct: number | null; cashTiyin: number; pendingApprovals: number; pendingTiyin: number; receivableTiyin: number; months: { key: string; label: string; incomeTiyin: number; expenseTiyin: number }[] };
  team?: { atWork: number; onLeave: number; onSite: number; top: { id: string; name: string; role: string; loadPct: number }[] };
  alerts: { level: "warn" | "bad"; title: string; sub: string; action: string; href: string }[];
}

const FUNNEL: OrderStatus[] = ["PLACED", "MEASUREMENT_SCHEDULED", "MEASURED", "CONTRACT_SIGNED", "DEPOSIT_PAID", "IN_PRODUCTION", "READY", "DELIVERY_SCHEDULED", "DELIVERED", "INSTALLED"];
const PERIOD_LABEL: Record<Period, string> = { today: "bugun", week: "shu hafta", month: "shu oy" };
const GROUP_PILL: Record<Ev["group"], string> = { visit: "", delivery: "blue", install: "amber" };
const GROUP_BAR: Record<Ev["group"], string> = { visit: "#119887", delivery: "#3a6fb5", install: "#c9861f" };
const time = (s: string) => new Date(s).toLocaleTimeString("uz-UZ", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Tashkent" });
/** Katta summalar uchun qisqa ko'rinish: 412,6 mln */
const mln = (t: number | null | undefined) => (t == null ? "—" : Math.abs(t) >= 1e8 ? `${(t / 1e8).toLocaleString("ru-RU", { maximumFractionDigits: 1 })} mln` : som(t));

function greeting() {
  const h = Number(new Date().toLocaleString("en-US", { hour: "numeric", hour12: false, timeZone: "Asia/Tashkent" }));
  return h < 11 ? "Xayrli tong" : h < 18 ? "Xayrli kun" : "Xayrli kech";
}

/** Bosh panel: CRM, Koordinator, ERP, Moliya va Jamoa bir qarashda */
export default function Dashboard() {
  const me = useMe();
  const can = useCan();
  const router = useRouter();
  const [period, setPeriod] = useState<Period>("month");
  const [d, setD] = useState<Dash | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const allowed = can("dashboard.view");

  useEffect(() => {
    if (!allowed) {
      router.replace("/mening-kunim");
      return;
    }
    setError(null);
    api<Dash>(`/erp/dashboard?period=${period}`).then(setD).catch((e) => setError(errMsg(e)));
  }, [period, allowed, router]);

  if (!allowed) return null;
  const first = me?.name.split(" ")[0] ?? "";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <header style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "12px 14px" }}>
        <div style={{ flex: "1 1 260px" }}>
          <span className="muted" style={{ fontSize: 13, fontWeight: 600 }}>{new Date().toLocaleDateString("uz-UZ", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Tashkent" })}</span>
          <h1 style={{ margin: "2px 0 0" }}>{greeting()}, {first}</h1>
        </div>
        <form
          role="search"
          onSubmit={(e) => { e.preventDefault(); if (q.trim()) router.push(`/buyurtmalar?q=${encodeURIComponent(q.trim())}`); }}
          style={{ display: "flex", alignItems: "center", gap: 8, height: 44, padding: "0 14px", background: "#fff", border: "1px solid var(--line)", borderRadius: 12, flex: "0 1 320px" }}
        >
          <Icon name="search" style={{ color: "var(--muted)" }} />
          <input aria-label="Qidirish" placeholder="Buyurtma №, mijoz, manzil…" value={q} onChange={(e) => setQ(e.target.value)} style={{ border: 0, outline: 0, font: "inherit", fontSize: 14, flex: 1, minWidth: 0, background: "transparent" }} />
        </form>
        <div className="seg" role="group" aria-label="Davr">
          {(["today", "week", "month"] as Period[]).map((p) => (
            <button key={p} className={p === period ? "on" : ""} aria-pressed={p === period} onClick={() => setPeriod(p)}>{{ today: "Bugun", week: "Hafta", month: "Oy" }[p]}</button>
          ))}
        </div>
        {can("orders.manage") && <Link href="/buyurtmalar" className="btn btn-primary"><Icon name="plus" size={16} stroke={2.5} />Yangi buyurtma</Link>}
      </header>

      {error && <p className="error" role="alert">{error}</p>}
      {!d ? <p className="muted">Yuklanmoqda…</p> : (
        <>
          <section className="kpis" aria-label="Asosiy ko'rsatkichlar">
            {d.finance && (
              <Link href="/moliya" className="kpi hero">
                <span className="l">Tushum ({PERIOD_LABEL[period]})</span>
                <span className="v">{mln(d.finance.incomeTiyin)} so&apos;m</span>
                {d.finance.changePct !== null && <span className="n">{d.finance.changePct >= 0 ? "▲" : "▼"} {Math.abs(d.finance.changePct)}% o&apos;tgan davrga</span>}
              </Link>
            )}
            {d.sales && (
              <Link href="/buyurtmalar" className="kpi">
                <span className="l">Faol buyurtmalar</span><span className="v">{d.sales.activeOrders}</span>
                <span className="n">+{d.sales.newOrders} yangi ({PERIOD_LABEL[period]})</span>
              </Link>
            )}
            {d.production && (
              <Link href="/ishlab-chiqarish" className="kpi">
                <span className="l">Sexdagi topshiriqlar</span><span className="v">{d.production.active}</span>
                <span className={`n${d.production.late ? " bad" : ""}`}>{d.production.late ? `${d.production.late} tasi kechikmoqda` : "Kechikish yo'q"}</span>
              </Link>
            )}
            {d.today && (
              <Link href="/koordinator" className="kpi">
                <span className="l">Bugungi tadbirlar</span><span className="v">{d.today.count}</span>
                <span className={`n${d.today.unassigned ? " warn" : ""}`}>{d.today.unassigned ? `${d.today.unassigned} tasiga odam yo'q` : "Hammasiga odam bor"}</span>
              </Link>
            )}
            {d.finance && (
              <Link href="/moliya" className="kpi">
                <span className="l">Kassa qoldig&apos;i</span><span className="v">{mln(d.finance.cashTiyin)}</span>
                <span className={`n${d.finance.pendingApprovals ? " warn" : ""}`}>{d.finance.pendingApprovals ? `Tasdiq kutmoqda: ${d.finance.pendingApprovals}` : "Tasdiq kutayotgani yo'q"}</span>
              </Link>
            )}
          </section>

          {(d.sales || d.today) && (
            <div className="cols">
              {d.sales && <Funnel s={d.sales} />}
              {d.today && <Today t={d.today} canPlan={can("coordination.manage")} />}
            </div>
          )}

          {(d.production || d.stock || d.finance) && (
            <div className="cols-3">
              {d.production && <Production p={d.production} />}
              {d.stock && <Stock s={d.stock} canBuy={can("purchasing.manage")} />}
              {d.finance && <Finance f={d.finance} />}
            </div>
          )}

          <div className="cols">
            <section className="panel">
              <div className="ph"><h2>Diqqat talab qiladi</h2></div>
              {d.alerts.length === 0 ? <p className="empty">Hammasi joyida — shoshilinch ish yo&apos;q.</p> : d.alerts.map((a, i) => (
                <div key={i} style={{ display: "flex", alignItems: "center", gap: 12, padding: "10px 12px", borderRadius: 12, background: "#f7faf9" }}>
                  <span style={{ width: 10, height: 10, borderRadius: "50%", flex: "none", background: a.level === "bad" ? "#d4522f" : "#d68a1c" }} aria-hidden="true" />
                  <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
                    <span style={{ fontWeight: 700, fontSize: 14 }}>{a.title}</span>
                    <span className="muted" style={{ fontSize: 12 }}>{a.sub}</span>
                  </div>
                  <Link href={a.href} style={{ fontSize: 13, fontWeight: 800, textDecoration: "none", whiteSpace: "nowrap" }}>{a.action}</Link>
                </div>
              ))}
            </section>
            {d.team && <Team t={d.team} />}
          </div>
        </>
      )}
    </div>
  );
}

function Funnel({ s }: { s: NonNullable<Dash["sales"]> }) {
  const max = Math.max(1, ...FUNNEL.map((k) => s.ordersByStatus[k] ?? 0));
  return (
    <section className="panel">
      <div className="ph"><h2>Savdo voronkasi<small>CRM</small></h2><Link href="/buyurtmalar">Barcha buyurtmalar</Link></div>
      {FUNNEL.map((k) => {
        const n = s.ordersByStatus[k] ?? 0;
        return (
          <Link key={k} href={`/buyurtmalar?holat=${k}`} style={{ display: "grid", gridTemplateColumns: "minmax(120px, 170px) 1fr 52px", gap: 12, alignItems: "center", fontSize: 13, color: "var(--ink)", textDecoration: "none" }}>
            <span style={{ fontWeight: 600 }}>{ORDER_STATUS_LABEL_UZ[k]}</span>
            <div className="bar" style={{ height: 10 }}><i style={{ width: `${(n / max) * 100}%` }} /></div>
            <b style={{ textAlign: "right" }}>{n} <span className="muted" style={{ fontWeight: 600 }}>ta</span></b>
          </Link>
        );
      })}
      <div className="stat-row">
        <span>Lid → shartnoma: <b>{s.conversionPct === null ? "—" : `${s.conversionPct}%`}</b></span>·
        <span>O&apos;rtacha chek: <b>{mln(s.avgCheckTiyin)}</b></span>·
        <span>Tsikl: <b>{s.cycleDays === null ? "—" : `${s.cycleDays} kun`}</b></span>
        <span className="muted" style={{ marginLeft: "auto" }}>so&apos;nggi 90 kun</span>
      </div>
    </section>
  );
}

function Today({ t, canPlan }: { t: NonNullable<Dash["today"]>; canPlan: boolean }) {
  return (
    <section className="panel">
      <div className="ph"><h2>Bugun<small>Koordinator</small></h2><Link href="/koordinator">Kun rejasi →</Link></div>
      {t.events.length === 0 ? (
        <p className="empty">Bugunga tadbir rejalashtirilmagan.{canPlan && <> <Link href="/koordinator">Rejalash</Link></>}</p>
      ) : t.events.map((e) => (
        <div key={e.id} style={{ display: "grid", gridTemplateColumns: "48px 4px 1fr auto", gap: 12, alignItems: "center" }}>
          <span style={{ fontWeight: 800, fontSize: 14, fontVariantNumeric: "tabular-nums" }}>{time(e.startsAt)}</span>
          <span style={{ width: 4, height: 36, borderRadius: 2, background: e.assignee || e.kind === "SUPPLY" ? GROUP_BAR[e.group] : "#d4522f" }} aria-hidden="true" />
          <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
            <span style={{ fontWeight: 700, fontSize: 14, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{e.title}</span>
            <span className="muted" style={{ fontSize: 12, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {e.order ? `#${e.order.number} · ` : ""}{e.assignee?.name ?? "Odam tayinlanmagan"}{e.vehicle ? ` · ${e.vehicle.plate}` : ""}
            </span>
          </div>
          <span className={`pill ${e.assignee || e.kind === "SUPPLY" ? GROUP_PILL[e.group] : "red"}`}>{e.assignee || e.kind === "SUPPLY" ? e.kindLabel : "Kerak: odam"}</span>
        </div>
      ))}
      {t.count > t.events.length && <Link href="/koordinator" style={{ fontSize: 13, fontWeight: 700 }}>Yana {t.count - t.events.length} ta →</Link>}
    </section>
  );
}

function Production({ p }: { p: NonNullable<Dash["production"]> }) {
  const stages = WORK_STAGES.filter((s) => s !== "DONE");
  const max = Math.max(1, ...stages.map((s) => p.workOrdersByStage[s] ?? 0));
  const top = stages.reduce((a, s) => ((p.workOrdersByStage[s] ?? 0) > (p.workOrdersByStage[a] ?? 0) ? s : a), stages[0]!);
  return (
    <section className="panel">
      <div className="ph"><h2>Sex yuklamasi<small>ERP</small></h2><Link href="/ishlab-chiqarish">Sex →</Link></div>
      <div style={{ display: "flex", alignItems: "flex-end", gap: 10, height: 150, paddingTop: 8 }} role="img" aria-label={stages.map((s) => `${WORK_STAGE_LABEL_UZ[s]}: ${p.workOrdersByStage[s] ?? 0}`).join(", ")}>
        {stages.map((s) => {
          const n = p.workOrdersByStage[s] ?? 0;
          return (
            <div key={s} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: 6, height: "100%", justifyContent: "flex-end" }}>
              <span style={{ fontSize: 13, fontWeight: 800 }}>{n}</span>
              <div style={{ width: "100%", maxWidth: 44, borderRadius: "8px 8px 4px 4px", background: s === top && n ? "#119887" : "#7cc7bc", height: Math.max(4, (n / max) * 90) }} />
              <span className="muted" style={{ fontSize: 11, fontWeight: 600, textAlign: "center" }}>{WORK_STAGE_LABEL_UZ[s]}</span>
            </div>
          );
        })}
      </div>
      <div className="stat-row" style={{ justifyContent: "space-between" }}>
        <span>Muddati o&apos;tgan: <b style={{ color: p.late ? "var(--danger)" : undefined }}>{p.late} topshiriq</b></span>
        {p.utilizationPct !== null && <span>Bandlik: <b>{p.utilizationPct}%</b></span>}
      </div>
    </section>
  );
}

function Stock({ s, canBuy }: { s: NonNullable<Dash["stock"]>; canBuy: boolean }) {
  return (
    <section className="panel">
      <div className="ph"><h2>Ombor</h2>{s.lowCount ? <span className="pill amber">{s.lowCount} ta kam</span> : <span className="pill green">Yetarli</span>}</div>
      {s.low.length === 0 ? <p className="empty">Minimal qoldiqdan kam mahsulot yo&apos;q.</p> : s.low.map((i) => (
        <div key={i.id} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 13 }}><b>{i.name}</b><span className="muted">{qty(i.availableMilli)} / min {qty(i.minQtyMilli, i.unit)}</span></div>
          <div className="bar" style={{ height: 6, background: "#eef2f1" }}><i style={{ width: `${Math.max(0, Math.min(100, i.pct))}%`, background: i.pct < 30 ? "#d68a1c" : "#119887" }} /></div>
        </div>
      ))}
      <span className="muted" style={{ fontSize: 13 }}>Yo&apos;ldagi xaridlar: <b style={{ color: "var(--ink)" }}>{s.openPurchaseOrders}</b></span>
      {canBuy && s.lowCount > 0 && <Link href="/taminot" className="btn btn-ghost btn-sm" style={{ marginTop: "auto" }}>Xarid buyurtmasi tuzish</Link>}
      {!canBuy && <Link href="/ombor?low=1" className="btn btn-ghost btn-sm" style={{ marginTop: "auto" }}>Omborga o&apos;tish</Link>}
    </section>
  );
}

function Finance({ f }: { f: NonNullable<Dash["finance"]> }) {
  const max = Math.max(1, ...f.months.flatMap((m) => [m.incomeTiyin, m.expenseTiyin]));
  return (
    <section className="panel">
      <div className="ph"><h2>Moliya<small>6 oy</small></h2><Link href="/moliya">Kassa →</Link></div>
      <div style={{ display: "flex", alignItems: "flex-end", gap: 12, height: 140 }} role="img" aria-label={f.months.map((m) => `${m.label}: tushum ${som(m.incomeTiyin)}, xarajat ${som(m.expenseTiyin)}`).join("; ")}>
        {f.months.map((m) => (
          <div key={m.key} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: 6, height: "100%", justifyContent: "flex-end" }} title={`${m.label}: +${som(m.incomeTiyin)} / −${som(m.expenseTiyin)}`}>
            <div style={{ display: "flex", alignItems: "flex-end", gap: 3, height: "100%", justifyContent: "center" }}>
              <div style={{ width: 14, borderRadius: "4px 4px 2px 2px", background: "#119887", height: Math.max(2, (m.incomeTiyin / max) * 110) }} />
              <div style={{ width: 14, borderRadius: "4px 4px 2px 2px", background: "#9fc9c2", height: Math.max(2, (m.expenseTiyin / max) * 110) }} />
            </div>
            <span className="muted" style={{ fontSize: 11, fontWeight: 700 }}>{m.label}</span>
          </div>
        ))}
      </div>
      <div style={{ display: "flex", gap: 14, flexWrap: "wrap", fontSize: 12, color: "#3d4d4a", fontWeight: 600 }}>
        <span style={{ display: "flex", alignItems: "center", gap: 6 }}><i style={{ width: 10, height: 10, borderRadius: 3, background: "#119887" }} />Tushum</span>
        <span style={{ display: "flex", alignItems: "center", gap: 6 }}><i style={{ width: 10, height: 10, borderRadius: 3, background: "#9fc9c2" }} />Xarajat</span>
        <span style={{ marginLeft: "auto" }}>Debitor qarz: <b style={{ color: f.receivableTiyin ? "var(--danger)" : undefined }}>{mln(f.receivableTiyin)}</b></span>
      </div>
    </section>
  );
}

function Team({ t }: { t: NonNullable<Dash["team"]> }) {
  return (
    <section className="panel">
      <div className="ph"><h2>Jamoa bugun</h2><Link href="/xodimlar">Xodimlar paneli →</Link></div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 10 }}>
        <div style={{ background: "var(--brand-50)", borderRadius: 12, padding: 12 }}><div style={{ fontSize: 22, fontWeight: 800, color: "var(--brand-900)" }}>{t.atWork}</div><div style={{ fontSize: 12, fontWeight: 600, color: "#3d4d4a" }}>ishda</div></div>
        <div style={{ background: "var(--warn-soft)", borderRadius: 12, padding: 12 }}><div style={{ fontSize: 22, fontWeight: 800, color: "#6b4708" }}>{t.onLeave}</div><div style={{ fontSize: 12, fontWeight: 600, color: "#3d4d4a" }}>ta&apos;tilda</div></div>
        <div style={{ background: "#f1f4f3", borderRadius: 12, padding: 12 }}><div style={{ fontSize: 22, fontWeight: 800 }}>{t.onSite}</div><div style={{ fontSize: 12, fontWeight: 600, color: "#3d4d4a" }}>obyektda</div></div>
      </div>
      {t.top.map((p) => (
        <div key={p.id} style={{ display: "grid", gridTemplateColumns: "34px 1fr 90px 40px", gap: 10, alignItems: "center" }}>
          <span className="avatar soft" style={{ width: 34, height: 34, fontSize: 12 }} aria-hidden="true">{initials(p.name)}</span>
          <div style={{ display: "flex", flexDirection: "column", minWidth: 0 }}><b style={{ fontSize: 14 }}>{p.name}</b><span className="muted" style={{ fontSize: 12 }}>{ROLE_LABEL[p.role] ?? p.role}</span></div>
          <div className="bar" style={{ height: 6, background: "#eef2f1" }}><i style={{ width: `${p.loadPct}%`, background: p.loadPct > 90 ? "#d68a1c" : "#119887" }} /></div>
          <b style={{ fontSize: 12, textAlign: "right" }}>{p.loadPct}%</b>
        </div>
      ))}
    </section>
  );
}
