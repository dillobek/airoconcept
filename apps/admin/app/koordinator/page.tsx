"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { EVENT_KINDS, EVENT_KIND_LABEL_UZ, dayPosition, eventGroup, todayIso, type EventKind, type EventGroup } from "@ip/core/coordination";
import type { OrderStatus } from "@ip/core/order-state";
import { api, ApiError } from "@/lib/api";
import { errMsg } from "@/lib/format";
import { initials, ROLE_LABEL, useCan } from "@/components/Shell";
import { F, Modal } from "@/components/Modal";
import { Icon } from "@/components/Icon";

interface Resource { type: "user" | "vehicle"; id: string; name: string; role: string; onLeave: boolean }
interface Ev {
  id: string; kind: EventKind; status: string; title: string; address: string; note: string; startsAt: string; endsAt: string;
  order: { id: string; number: number; address: string; client: { name: string } } | null;
  assignee: { id: string; name: string; role: string } | null; vehicle: { id: string; plate: string; name: string } | null;
}
interface Day { date: string; dayStart: string; resources: Resource[]; events: Ev[]; unassigned: number }
interface Handoff { orderId: string; number: number; client: string; address: string; status: OrderStatus; from: string; to: string; action: string; overdue: boolean; waitedLabel: string; needsEvent?: EventKind }
interface RiskRow { orderId: string; number: number; client: string; address: string; level: "warn" | "bad"; daysLeftLabel: string; elapsedPct: number; why: string }

const FROM_H = 8;
const TO_H = 19;
const HOURS = Array.from({ length: TO_H - FROM_H }, (_, i) => String(FROM_H + i).padStart(2, "0"));
const COLOR: Record<EventGroup, string> = { visit: "#119887", delivery: "#3a6fb5", install: "#c9861f" };
const FILTERS: { id: "all" | EventGroup; label: string }[] = [
  { id: "all", label: "Hammasi" }, { id: "visit", label: "O'lchov va dizayn" }, { id: "delivery", label: "Yetkazish" }, { id: "install", label: "Montaj" },
];
const hm = (s: string) => new Date(s).toLocaleTimeString("uz-UZ", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Tashkent" });
const shift = (iso: string, days: number) => new Date(new Date(`${iso}T12:00:00+05:00`).getTime() + days * 86_400_000).toISOString().slice(0, 10);
const at = (date: string, time: string) => new Date(`${date}T${time}:00+05:00`).toISOString();

type Draft = { id?: string; kind: EventKind; title: string; start: string; end: string; orderNumber: string; assigneeId: string; vehicleId: string; address: string; note: string };

export default function Koordinator() {
  const can = useCan();
  const manage = can("coordination.manage");
  const [date, setDate] = useState(todayIso());
  const [day, setDay] = useState<Day | null>(null);
  const [handoffs, setHandoffs] = useState<Handoff[]>([]);
  const [risks, setRisks] = useState<RiskRow[]>([]);
  const [filter, setFilter] = useState<"all" | EventGroup>("all");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [vehicleModal, setVehicleModal] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());

  const load = useCallback(() => {
    api<Day>(`/coord/day?date=${date}`).then(setDay).catch((e) => setError(errMsg(e)));
  }, [date]);
  const loadSide = useCallback(() => {
    api<Handoff[]>("/coord/handoffs").then(setHandoffs).catch(() => {});
    api<RiskRow[]>("/coord/risks").then(setRisks).catch(() => {});
  }, []);
  useEffect(load, [load]);
  useEffect(loadSide, [loadSide]);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(t); }, []);

  const dayStart = day ? new Date(day.dayStart) : null;
  const nowPos = dayStart && date === todayIso() ? dayPosition({ startsAt: new Date(now), endsAt: new Date(now + 60_000) }, dayStart, FROM_H, TO_H).leftPct : null;
  const events = day?.events ?? [];
  const busyNow = new Set(events.filter((e) => new Date(e.startsAt).getTime() <= now && new Date(e.endsAt).getTime() > now).map((e) => e.assignee?.id));
  const freePeople = day ? day.resources.filter((r) => r.type === "user" && !r.onLeave && !events.some((e) => e.assignee?.id === r.id && new Date(e.endsAt).getTime() > now)).length : 0;

  const rows = useMemo(() => {
    if (!day) return [];
    const unassigned = events.filter((e) => !e.assignee && !e.vehicle);
    const r = day.resources.map((res) => ({ res, evs: events.filter((e) => (res.type === "user" ? e.assignee?.id === res.id : e.vehicle?.id === res.id && !e.assignee)) }));
    // Mashinali tadbir odamda ham ko'rinadi; faqat mashinasi bor tadbir — mashina qatorida
    for (const row of r) if (row.res.type === "vehicle") row.evs = events.filter((e) => e.vehicle?.id === row.res.id);
    return unassigned.length ? [{ res: { type: "user" as const, id: "_none", name: "Tayinlanmagan", role: "", onLeave: false }, evs: unassigned }, ...r] : r;
  }, [day, events]);

  function newDraft(p: Partial<Draft> = {}): Draft {
    return { kind: "MEASURE", title: "", start: "10:00", end: "11:00", orderNumber: "", assigneeId: "", vehicleId: "", address: "", note: "", ...p };
  }
  function openEvent(e: Ev) {
    setDraft({
      id: e.id, kind: e.kind, title: e.title, start: hm(e.startsAt), end: hm(e.endsAt), orderNumber: e.order ? String(e.order.number) : "",
      assigneeId: e.assignee?.id ?? "", vehicleId: e.vehicle?.id ?? "", address: e.address, note: e.note,
    });
  }
  function clickRow(res: Resource, ev: React.MouseEvent<HTMLDivElement>) {
    if (!manage || ev.target !== ev.currentTarget || res.onLeave) return;
    const rect = ev.currentTarget.getBoundingClientRect();
    const h = FROM_H + Math.floor(((ev.clientX - rect.left) / rect.width) * (TO_H - FROM_H) * 2) / 2;
    const t = (x: number) => `${String(Math.floor(x)).padStart(2, "0")}:${x % 1 ? "30" : "00"}`;
    setDraft(newDraft({
      start: t(h), end: t(Math.min(TO_H, h + 1)),
      ...(res.type === "user" && res.id !== "_none" ? { assigneeId: res.id, kind: res.role === "INSTALLER" || res.role === "FOREMAN" ? "INSTALL" : res.role === "DESIGNER" ? "DESIGN" : res.role === "DRIVER" ? "DELIVERY" : "MEASURE" } : {}),
      ...(res.type === "vehicle" ? { vehicleId: res.id, kind: "DELIVERY" as EventKind } : {}),
    }));
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <header style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "12px 16px" }}>
        <div style={{ flex: "1 1 240px" }}>
          <span className="muted" style={{ fontSize: 13, fontWeight: 600 }}>Koordinator</span>
          <h1 style={{ margin: "2px 0 0" }}>Kun rejasi</h1>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 4, background: "#fff", border: "1px solid var(--line)", borderRadius: 12, padding: 4 }}>
          <button className="btn btn-sm" style={{ background: "transparent", color: "var(--ink)", padding: "0 8px" }} aria-label="Oldingi kun" onClick={() => setDate(shift(date, -1))}><Icon name="left" /></button>
          <label style={{ fontWeight: 800, fontSize: 14, display: "flex", alignItems: "center", gap: 6 }}>
            <span style={{ padding: "0 4px" }}>{new Date(`${date}T12:00:00+05:00`).toLocaleDateString("uz-UZ", { weekday: "long", day: "numeric", month: "long" })}</span>
            <input type="date" aria-label="Sana" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} style={{ width: 28, border: 0, background: "transparent", color: "transparent", cursor: "pointer" }} />
          </label>
          <button className="btn btn-sm" style={{ background: "transparent", color: "var(--ink)", padding: "0 8px" }} aria-label="Keyingi kun" onClick={() => setDate(shift(date, 1))}><Icon name="right" /></button>
          {date !== todayIso() && <button className="btn btn-sm btn-ghost" onClick={() => setDate(todayIso())}>Bugun</button>}
        </div>
        {manage && <button className="btn btn-primary" onClick={() => setDraft(newDraft())}><Icon name="plus" size={16} stroke={2.5} />Tadbir qo&apos;shish</button>}
      </header>
      {error && <p className="error" role="alert">{error}</p>}

      <section className="kpis" aria-label="Kun holati">
        <Kpi icon="coord" tone="brand" value={events.length} label="Tadbirlar" />
        <Kpi icon="alert" tone="red" value={day?.unassigned ?? 0} label="Odam tayinlanmagan" />
        <Kpi icon="phone" tone="amber" value={handoffs.filter((h) => h.overdue).length} label="Kechikkan topshirish" />
        <Kpi icon="staff" tone="blue" value={freePeople} label={date === todayIso() ? "Hozir bo'sh xodim" : "Bo'sh xodim"} />
      </section>

      <section className="panel">
        <div className="ph" style={{ alignItems: "center" }}>
          <h2>Odamlar va transport bo&apos;yicha jadval</h2>
          <div className="chips" role="group" aria-label="Turi bo'yicha filtr">
            {FILTERS.map((f) => <button key={f.id} className={filter === f.id ? "on" : ""} aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>{f.label}</button>)}
          </div>
        </div>
        {!day ? <p className="muted">Yuklanmoqda…</p> : rows.length === 0 ? (
          <p className="empty">Jadvalda xodim yo&apos;q. Xodimlar bo&apos;limida o&apos;lchovchi, dizayner, montajchi yoki haydovchi qo&apos;shing{manage && <>, yoki <button className="btn btn-sm btn-ghost" onClick={() => setVehicleModal(true)}>mashina qo&apos;shing</button></>}.</p>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <div style={{ minWidth: 860, display: "flex", flexDirection: "column", gap: 8 }}>
              <div style={{ display: "grid", gridTemplateColumns: "200px 1fr", gap: 12 }}>
                <span />
                <div style={{ display: "grid", gridTemplateColumns: `repeat(${HOURS.length}, minmax(0, 1fr))`, fontSize: 11, fontWeight: 700, color: "var(--muted)" }}>
                  {HOURS.map((h) => <span key={h}>{h}:00</span>)}
                </div>
              </div>
              {rows.map(({ res, evs }) => (
                <div key={res.type + res.id} style={{ display: "grid", gridTemplateColumns: "200px 1fr", gap: 12, alignItems: "center" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                    <span aria-hidden="true" style={{ width: 32, height: 32, flex: "none", borderRadius: 10, background: res.id === "_none" ? "var(--danger-soft)" : "var(--brand-50)", color: res.id === "_none" ? "#9a3420" : "var(--brand-900)", fontWeight: 800, fontSize: 12, display: "flex", alignItems: "center", justifyContent: "center" }}>
                      {res.type === "vehicle" ? <Icon name="truck" size={16} /> : res.id === "_none" ? "?" : initials(res.name)}
                    </span>
                    <div style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
                      <span style={{ fontWeight: 700, fontSize: 13, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{res.name}</span>
                      <span className="muted" style={{ fontSize: 11 }}>
                        {res.onLeave ? "Ta'tilda" : res.type === "vehicle" ? res.role : ROLE_LABEL[res.role] ?? res.role}
                        {res.type === "user" && busyNow.has(res.id) && date === todayIso() ? " · obyektda" : ""}
                      </span>
                    </div>
                  </div>
                  <div
                    onClick={(ev) => clickRow(res, ev)}
                    title={manage && !res.onLeave ? "Bo'sh joyni bosing — yangi tadbir" : undefined}
                    style={{ position: "relative", height: 48, borderRadius: 10, background: res.onLeave ? "repeating-linear-gradient(45deg, #f1f4f3, #f1f4f3 8px, #e8eeec 8px, #e8eeec 16px)" : "#f4f8f7", cursor: manage && !res.onLeave ? "copy" : "default" }}
                  >
                    {nowPos !== null && nowPos > 0 && nowPos < 100 && <span aria-hidden="true" style={{ position: "absolute", top: 0, bottom: 0, left: `${nowPos}%`, width: 2, background: "#d4522f", pointerEvents: "none" }} />}
                    {dayStart && evs.map((e) => {
                      const p = dayPosition({ startsAt: new Date(e.startsAt), endsAt: new Date(e.endsAt) }, dayStart, FROM_H, TO_H);
                      const g = eventGroup(e.kind);
                      const dim = filter !== "all" && filter !== g;
                      const done = e.status === "DONE";
                      const noPerson = !e.assignee && e.kind !== "SUPPLY";
                      return (
                        <button
                          key={e.id}
                          onClick={() => openEvent(e)}
                          aria-label={`${EVENT_KIND_LABEL_UZ[e.kind]} ${hm(e.startsAt)}–${hm(e.endsAt)}: ${e.title}`}
                          style={{
                            position: "absolute", top: 4, bottom: 4, left: `${p.leftPct}%`, width: `calc(${Math.max(p.widthPct, 3)}% - 4px)`,
                            borderRadius: 8, padding: "3px 8px", boxSizing: "border-box", display: "flex", flexDirection: "column", justifyContent: "center", overflow: "hidden",
                            border: noPerson ? "1.5px dashed #d4522f" : 0, background: noPerson ? "#fbe7e2" : COLOR[g], color: noPerson ? "#9a3420" : "#fff",
                            opacity: dim ? 0.18 : done ? 0.55 : 1, cursor: "pointer", font: "inherit", textAlign: "left",
                          }}
                        >
                          <span style={{ fontWeight: 800, fontSize: 12, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{done ? "✓ " : ""}{e.order ? `#${e.order.number} ` : ""}{e.title}</span>
                          <span style={{ fontSize: 11, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", opacity: 0.85 }}>{hm(e.startsAt)}–{hm(e.endsAt)}{e.address ? ` · ${e.address}` : ""}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
        <div style={{ display: "flex", flexWrap: "wrap", gap: 14, fontSize: 12, fontWeight: 600, color: "#3d4d4a", alignItems: "center" }}>
          <span style={{ display: "flex", alignItems: "center", gap: 6 }}><i style={{ width: 10, height: 10, borderRadius: 3, background: COLOR.visit }} />O&apos;lchov / dizayn</span>
          <span style={{ display: "flex", alignItems: "center", gap: 6 }}><i style={{ width: 10, height: 10, borderRadius: 3, background: COLOR.delivery }} />Yetkazish</span>
          <span style={{ display: "flex", alignItems: "center", gap: 6 }}><i style={{ width: 10, height: 10, borderRadius: 3, background: COLOR.install }} />Montaj</span>
          {nowPos !== null && <span style={{ display: "flex", alignItems: "center", gap: 6 }}><i style={{ width: 2, height: 12, background: "#d4522f" }} />Hozir {new Date(now).toLocaleTimeString("uz-UZ", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Tashkent" })}</span>}
          {manage && <button className="btn btn-sm btn-ghost" style={{ marginLeft: "auto" }} onClick={() => setVehicleModal(true)}><Icon name="truck" size={16} />Mashina qo&apos;shish</button>}
        </div>
      </section>

      <div className="cols">
        <section className="panel">
          <div className="ph"><h2>Bosqichlar orasida topshirish</h2></div>
          <p className="muted" style={{ margin: "-6px 0 0", fontSize: 13 }}>Bir bo&apos;limdan keyingisiga o&apos;tishi kerak bo&apos;lgan buyurtmalar</p>
          {handoffs.length === 0 ? <p className="empty">Kutayotgan topshirish yo&apos;q.</p> : handoffs.slice(0, 8).map((h) => (
            <div key={h.orderId} style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: 10, alignItems: "center", padding: 12, border: `1px solid ${h.overdue ? "#f0c9bd" : "#e6eeec"}`, borderRadius: 12 }}>
              <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
                <Link href={`/buyurtmalar/${h.orderId}`} style={{ fontWeight: 800, fontSize: 14, color: "var(--ink)", textDecoration: "none" }}>#{h.number} · {h.client}</Link>
                <span style={{ fontSize: 12, color: "#3d4d4a", display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  <span className="pill grey">{h.from}</span>→<span className="pill">{h.to}</span>
                  <span style={{ color: h.overdue ? "var(--danger)" : undefined, fontWeight: h.overdue ? 700 : 400 }}>{h.waitedLabel}</span>
                </span>
              </div>
              {h.needsEvent && manage ? (
                <button className="btn btn-ghost btn-sm" onClick={() => setDraft(newDraft({ kind: h.needsEvent!, orderNumber: String(h.number), title: `${EVENT_KIND_LABEL_UZ[h.needsEvent!]} — ${h.client}`, address: h.address }))}>{h.action}</button>
              ) : (
                <Link href={`/buyurtmalar/${h.orderId}`} className="btn btn-ghost btn-sm">{h.action}</Link>
              )}
            </div>
          ))}
        </section>

        <section className="panel">
          <div className="ph"><h2>Muddat xavfi</h2>{risks.length > 0 && <span className="pill red">{risks.length} ta buyurtma</span>}</div>
          {risks.length === 0 ? <p className="empty">Muddati xavf ostidagi buyurtma yo&apos;q. Buyurtma kartasida &quot;Topshirish muddati&quot;ni belgilang — shunda bu yerda nazorat qilinadi.</p> : risks.slice(0, 6).map((r) => (
            <Link key={r.orderId} href={`/buyurtmalar/${r.orderId}`} style={{ display: "flex", flexDirection: "column", gap: 8, padding: 12, borderRadius: 12, background: "#f7faf9", textDecoration: "none", color: "var(--ink)" }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}><b style={{ fontSize: 14 }}>#{r.number} · {r.client}</b><span style={{ fontSize: 12, fontWeight: 800, color: r.level === "bad" ? "#9a3420" : "#6b4708" }}>{r.daysLeftLabel}</span></div>
              <div className="bar" style={{ height: 6, background: "#e3ebe9" }}><i style={{ width: `${r.elapsedPct}%`, background: r.level === "bad" ? "#d4522f" : "#d68a1c" }} /></div>
              <span style={{ fontSize: 12, color: "#3d4d4a" }}>{r.why}</span>
            </Link>
          ))}
        </section>
      </div>

      <Modal open={!!draft} title={draft?.id ? "Tadbir" : "Yangi tadbir"} onClose={() => setDraft(null)}>
        {draft && day && <EventForm draft={draft} date={date} resources={day.resources} manage={manage} onDone={() => { setDraft(null); load(); loadSide(); }} />}
      </Modal>
      <Modal open={vehicleModal} title="Mashina qo'shish" onClose={() => setVehicleModal(false)}>
        <VehicleForm onDone={() => { setVehicleModal(false); load(); }} />
      </Modal>
    </div>
  );
}

function Kpi({ icon, tone, value, label }: { icon: "coord" | "alert" | "phone" | "staff"; tone: "brand" | "red" | "amber" | "blue"; value: number; label: string }) {
  const c = { brand: ["#e7f5f3", "#0b6a5e"], red: ["#fbe7e2", "#9a3420"], amber: ["#fdf1dc", "#6b4708"], blue: ["#e8f0fb", "#1f4f8f"] }[tone];
  return (
    <div className="kpi" style={{ flexDirection: "row", alignItems: "center", gap: 14, padding: "14px 16px" }}>
      <span style={{ width: 42, height: 42, flex: "none", borderRadius: 12, display: "flex", alignItems: "center", justifyContent: "center", background: c[0], color: c[1] }}><Icon name={icon} size={20} /></span>
      <span style={{ display: "flex", flexDirection: "column" }}><span className="v" style={{ fontSize: 24 }}>{value}</span><span className="l">{label}</span></span>
    </div>
  );
}

function EventForm({ draft, date, resources, manage, onDone }: { draft: Draft; date: string; resources: Resource[]; manage: boolean; onDone: () => void }) {
  const [f, setF] = useState(draft);
  const [error, setError] = useState<string | null>(null);
  const [conflicts, setConflicts] = useState<{ title: string; resource: string }[] | null>(null);
  const [busy, setBusy] = useState(false);
  const people = resources.filter((r) => r.type === "user");
  const vehicles = resources.filter((r) => r.type === "vehicle");
  const set = (p: Partial<Draft>) => { setF({ ...f, ...p }); setConflicts(null); };

  async function save(force = false) {
    setError(null);
    setBusy(true);
    try {
      const body = {
        title: f.title || `${EVENT_KIND_LABEL_UZ[f.kind]}${f.orderNumber ? ` — #${f.orderNumber}` : ""}`,
        startsAt: at(date, f.start), endsAt: at(date, f.end),
        assigneeId: f.assigneeId || null, vehicleId: f.vehicleId || null, address: f.address, note: f.note, force,
      };
      if (f.id) await api(`/coord/events/${f.id}`, { method: "PATCH", body });
      else await api("/coord/events", { method: "POST", body: { ...body, kind: f.kind, orderNumber: f.orderNumber ? Number(f.orderNumber) : null } });
      onDone();
    } catch (e) {
      const c = e instanceof ApiError ? (e.body as { conflicts?: { title: string; resource: string }[] } | undefined)?.conflicts : undefined;
      if (c?.length) setConflicts(c);
      else setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }
  async function setStatus(status: "DONE" | "CANCELLED") {
    if (status === "CANCELLED" && !confirm("Tadbir bekor qilinsinmi?")) return;
    try {
      await api(`/coord/events/${f.id}`, { method: "PATCH", body: { status } });
      onDone();
    } catch (e) {
      setError(errMsg(e));
    }
  }

  const ro = !manage;
  return (
    <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
      {error && <p className="error" role="alert">{error}</p>}
      {conflicts && (
        <div className="error" role="alert" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <span>Shu vaqtda band: {conflicts.map((c) => `${c.title} (${c.resource === "vehicle" ? "mashina" : "xodim"})`).join(", ")}</span>
          <button type="button" className="btn btn-sm btn-dark" style={{ alignSelf: "flex-start" }} onClick={() => save(true)}>Baribir saqlash</button>
        </div>
      )}
      <div className="row" style={{ gap: 10 }}>
        <F label="Turi">
          <select className="input" value={f.kind} disabled={!!f.id || ro} onChange={(e) => set({ kind: e.target.value as EventKind })}>
            {EVENT_KINDS.map((k) => <option key={k} value={k}>{EVENT_KIND_LABEL_UZ[k]}</option>)}
          </select>
        </F>
        <F label="Buyurtma №"><input className="input" style={{ width: 120 }} inputMode="numeric" disabled={!!f.id || ro} value={f.orderNumber} onChange={(e) => set({ orderNumber: e.target.value.replace(/\D/g, "") })} /></F>
      </div>
      <F label="Nomi"><input className="input" value={f.title} disabled={ro} onChange={(e) => set({ title: e.target.value })} placeholder="Masalan: O'lchov — Yunusobod" maxLength={140} /></F>
      <div className="row" style={{ gap: 10 }}>
        <F label="Boshlanishi"><input className="input" type="time" step={900} value={f.start} disabled={ro} onChange={(e) => set({ start: e.target.value })} required /></F>
        <F label="Tugashi"><input className="input" type="time" step={900} value={f.end} disabled={ro} onChange={(e) => set({ end: e.target.value })} required /></F>
      </div>
      <div className="row" style={{ gap: 10 }}>
        <F label="Xodim">
          <select className="input" value={f.assigneeId} disabled={ro} onChange={(e) => set({ assigneeId: e.target.value })}>
            <option value="">— tayinlanmagan —</option>
            {people.map((p) => <option key={p.id} value={p.id} disabled={p.onLeave}>{p.name} · {ROLE_LABEL[p.role] ?? p.role}{p.onLeave ? " (ta'tilda)" : ""}</option>)}
          </select>
        </F>
        <F label="Mashina">
          <select className="input" value={f.vehicleId} disabled={ro} onChange={(e) => set({ vehicleId: e.target.value })}>
            <option value="">—</option>
            {vehicles.map((v) => <option key={v.id} value={v.id}>{v.name} · {v.role}</option>)}
          </select>
        </F>
      </div>
      <F label="Manzil (buyurtmadan avtomatik)"><input className="input" value={f.address} disabled={ro} onChange={(e) => set({ address: e.target.value })} maxLength={200} /></F>
      <F label="Izoh"><input className="input" value={f.note} disabled={ro} onChange={(e) => set({ note: e.target.value })} maxLength={500} /></F>
      <div className="row">
        {manage && <button className="btn btn-primary" disabled={busy}>{f.id ? "Saqlash" : "Rejalash"}</button>}
        {f.id && <button type="button" className="btn btn-ghost" onClick={() => setStatus("DONE")}><Icon name="check" size={16} />Bajarildi</button>}
        {f.id && manage && <button type="button" className="btn btn-ghost" style={{ marginLeft: "auto", color: "var(--danger)" }} onClick={() => setStatus("CANCELLED")}>Bekor qilish</button>}
      </div>
      {!f.id && <p className="muted" style={{ fontSize: 12, marginBottom: 0 }}>Xodimga Telegram orqali xabar boradi. O&apos;lchov tadbiri buyurtma kartasidagi o&apos;lchov vaqtini ham yangilaydi.</p>}
    </form>
  );
}

function VehicleForm({ onDone }: { onDone: () => void }) {
  const [plate, setPlate] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <form onSubmit={async (e) => { e.preventDefault(); try { await api("/coord/vehicles", { method: "POST", body: { plate, name } }); onDone(); } catch (err) { setError(errMsg(err)); } }}>
      {error && <p className="error" role="alert">{error}</p>}
      <F label="Davlat raqami"><input className="input" value={plate} onChange={(e) => setPlate(e.target.value.toUpperCase())} placeholder="01 A 777 AA" required /></F>
      <F label="Turi"><input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Yuk mashinasi (Isuzu)" required minLength={2} /></F>
      <button className="btn btn-primary">Qo&apos;shish</button>
    </form>
  );
}

