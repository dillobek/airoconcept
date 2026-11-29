"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { WORK_STAGES, WORK_STAGE_LABEL_UZ, nextStage, type WorkStage } from "@ip/core/production";
import { EVENT_KIND_LABEL_UZ, eventGroup, todayIso, type EventKind } from "@ip/core/coordination";
import { api } from "@/lib/api";
import { errMsg, som } from "@/lib/format";
import { useMe } from "@/components/Shell";
import { Icon } from "@/components/Icon";

interface Wo { id: string; number: number; quantity: number; stage: WorkStage; status: string; dueAt: string | null; product: { name: string }; order: { id: string; number: number } | null }
interface Ev { id: string; kind: EventKind; status: string; title: string; address: string; note: string; startsAt: string; endsAt: string; order: { id: string; number: number; client: { name: string } } | null; vehicle: { plate: string } | null }
interface Pay { balanceTiyin: number; entries: { id: string; kind: string; amountTiyin: number; note: string; createdAt: string }[] }

const hm = (s: string) => new Date(s).toLocaleTimeString("uz-UZ", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Tashkent" });
const PILL: Record<string, string> = { visit: "", delivery: "blue", install: "amber" };
const STEPS = WORK_STAGES.filter((s) => s !== "PLANNED");

/** Xodimning bir kuni: telefon uchun qulay — bugungi tadbirlar, sex topshiriqlari va hisobidagi pul */
export default function MeningKunim() {
  const me = useMe();
  const [events, setEvents] = useState<Ev[] | null>(null);
  const [wos, setWos] = useState<Wo[] | null>(null);
  const [pay, setPay] = useState<Pay | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api<Ev[]>(`/coord/mine?date=${todayIso()}`).then(setEvents).catch(() => setEvents([]));
    api<Wo[]>("/erp/work-orders/mine").then(setWos).catch(() => setWos([]));
    api<Pay>("/erp/payroll/me").then(setPay).catch(() => setPay(null));
  }, []);
  useEffect(load, [load]);

  async function act(id: string, fn: () => Promise<unknown>) {
    setBusy(id);
    setError(null);
    try {
      await fn();
      load();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  const today = todayIso();
  const month = today.slice(0, 7);
  const local = (s: string) => new Date(new Date(s).getTime() + 5 * 3600_000).toISOString();
  const e = pay?.entries ?? [];
  const sumWhere = (kinds: string[], prefix: string) => e.filter((x) => kinds.includes(x.kind) && local(x.createdAt).startsWith(prefix)).reduce((s, x) => s + x.amountTiyin, 0);
  const active = (wos ?? []).filter((w) => w.status === "ACTIVE");

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16, maxWidth: 640 }}>
      <header>
        <span className="muted" style={{ fontSize: 13, fontWeight: 600 }}>{new Date().toLocaleDateString("uz-UZ", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Tashkent" })}</span>
        <h1 style={{ margin: "2px 0 0", fontSize: 24 }}>Salom, {me?.name.split(" ")[0]}</h1>
      </header>
      {error && <p className="error" role="alert">{error}</p>}

      {pay && (
        <section id="hisob" style={{ background: "var(--brand)", color: "#fff", borderRadius: 20, padding: "16px 18px", display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
            <span style={{ fontSize: 13, fontWeight: 700, opacity: 0.9 }}>Hisobimda</span>
            {sumWhere(["EARNING", "BONUS"], today) > 0 && <span style={{ fontSize: 12, fontWeight: 800, background: "rgba(255,255,255,.18)", padding: "3px 8px", borderRadius: 8 }}>+{som(sumWhere(["EARNING", "BONUS"], today))} bugun</span>}
          </div>
          <span style={{ fontSize: 30, fontWeight: 800, letterSpacing: -0.8 }}>{som(pay.balanceTiyin)}</span>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 8, fontSize: 12 }}>
            <div><div style={{ opacity: 0.8 }}>Shu oy ishlab</div><b>{som(sumWhere(["EARNING", "BONUS"], month))}</b></div>
            <div><div style={{ opacity: 0.8 }}>Avans</div><b>{som(sumWhere(["ADVANCE"], month))}</b></div>
            <div><div style={{ opacity: 0.8 }}>To&apos;langan</div><b>{som(sumWhere(["PAYOUT"], month))}</b></div>
          </div>
        </section>
      )}

      {events && events.length > 0 && (
        <section style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <h2 style={{ margin: 0, fontSize: 16 }}>Bugungi tashriflar</h2>
          {events.map((ev) => (
            <article key={ev.id} className="card" style={{ borderRadius: 16, padding: "12px 14px", display: "flex", flexDirection: "column", gap: 6, opacity: ev.status === "DONE" ? 0.6 : 1 }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center" }}>
                <b style={{ fontSize: 15 }}>{hm(ev.startsAt)}–{hm(ev.endsAt)}</b>
                <span className={`pill ${PILL[eventGroup(ev.kind)]}`}>{EVENT_KIND_LABEL_UZ[ev.kind]}</span>
              </div>
              <span style={{ fontWeight: 700 }}>{ev.title}</span>
              {ev.order && <span className="muted" style={{ fontSize: 13 }}>#{ev.order.number} · {ev.order.client.name}{ev.vehicle ? ` · ${ev.vehicle.plate}` : ""}</span>}
              {ev.note && <span style={{ fontSize: 13 }}>{ev.note}</span>}
              <div className="row" style={{ gap: 8 }}>
                {ev.address && (
                  <a className="btn btn-ghost btn-sm" href={`https://yandex.uz/maps/?text=${encodeURIComponent(ev.address)}`} target="_blank" rel="noopener noreferrer">Xaritada</a>
                )}
                {ev.status === "PLANNED" ? (
                  <button className="btn btn-dark btn-sm" disabled={busy === ev.id} onClick={() => act(ev.id, () => api(`/coord/events/${ev.id}`, { method: "PATCH", body: { status: "DONE" } }))}><Icon name="check" size={16} />Bajarildi</button>
                ) : <span className="pill green">Bajarildi</span>}
              </div>
            </article>
          ))}
        </section>
      )}

      {wos && wos.length > 0 && (
        <section style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
            <h2 style={{ margin: 0, fontSize: 16 }}>Mening topshiriqlarim</h2>
            <span className="muted" style={{ fontSize: 13, fontWeight: 700 }}>{active.length} ta faol</span>
          </div>
          {wos.map((w) => {
            const next = nextStage(w.stage);
            const done = w.status === "DONE";
            const idx = WORK_STAGES.indexOf(w.stage);
            return (
              <article key={w.id} className="card" style={{ borderRadius: 16, padding: "12px 14px", display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center" }}>
                  <b style={{ fontSize: 14 }}>#{w.number} · {w.product.name} ×{w.quantity}</b>
                  <span className={`pill ${done ? "green" : ""}`}>{done ? "Tayyor" : WORK_STAGE_LABEL_UZ[w.stage]}</span>
                </div>
                <div style={{ display: "flex", gap: 4 }} aria-hidden="true">
                  {STEPS.map((s) => <span key={s} style={{ flex: 1, height: 5, borderRadius: 3, background: WORK_STAGES.indexOf(s) <= idx ? "#119887" : "#e3ebe9" }} />)}
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                  <span className="muted" style={{ fontSize: 12 }}>
                    {w.order ? `Buyurtma #${w.order.number}` : "Omborga"}{w.dueAt ? ` · muddat ${new Date(w.dueAt).toLocaleDateString("uz-UZ", { day: "numeric", month: "short" })}` : ""}
                  </span>
                  {!done && next && (
                    <button className="btn btn-dark btn-sm" disabled={busy === w.id} onClick={() => act(w.id, () => api(`/erp/work-orders/${w.id}/advance`, { method: "POST", body: {} }))}>
                      {w.stage === "PLANNED" ? "Boshlash" : `→ ${WORK_STAGE_LABEL_UZ[next]}`}
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </section>
      )}

      {events?.length === 0 && wos?.length === 0 && (
        <div className="card" style={{ borderRadius: 16, textAlign: "center", padding: 24 }}>
          <p style={{ margin: "0 0 8px", fontWeight: 700 }}>Bugunga biriktirilgan ish yo&apos;q</p>
          <Link href="/vazifalar">Vazifalarimni ko&apos;rish</Link>
        </div>
      )}
    </div>
  );
}
