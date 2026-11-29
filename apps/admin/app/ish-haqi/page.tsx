"use client";

import { useCallback, useEffect, useState } from "react";
import { PAID_STAGES, WORK_STAGE_LABEL_UZ, type WorkStage } from "@ip/core/production";
import { api } from "@/lib/api";
import { dt, errMsg, som, somInput } from "@/lib/format";
import { ROLE_LABEL, useCan } from "@/components/Shell";
import { F, Modal } from "@/components/Modal";

interface Bal { id: string; name: string; role: string; earnedTiyin: number; advancesTiyin: number; deductionsTiyin: number; paidTiyin: number; balanceTiyin: number }
interface Entry { id: string; kind: string; amountTiyin: number; note: string; createdAt: string; isVoid: boolean }

const KIND: Record<string, string> = { EARNING: "Ishbay", BONUS: "Bonus", ADVANCE: "Avans", DEDUCTION: "Ushlab qolish", PAYOUT: "To'landi" };

/** Ish haqi: ishbay (sex bosqichlari tugaganda avtomatik), bonus, avans, ushlab qolish, to'lov */
export default function IshHaqi() {
  const can = useCan();
  const manage = can("payroll.manage");
  const [rows, setRows] = useState<Bal[] | null>(null);
  const [rates, setRates] = useState<Record<string, string>>({});
  const [sel, setSel] = useState<Bal | null>(null);
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [add, setAdd] = useState<Bal | null>(null);
  const [msg, setMsg] = useState<{ ok?: string; err?: string }>({});

  const load = useCallback(() => {
    api<Bal[]>("/erp/payroll/balances").then(setRows).catch((e) => setMsg({ err: errMsg(e) }));
    api<{ stage: string; rateTiyin: number }[]>("/erp/payroll/rates")
      .then((r) => setRates(Object.fromEntries(PAID_STAGES.map((s) => [s, String((r.find((x) => x.stage === s)?.rateTiyin ?? 0) / 100)]))))
      .catch(() => {});
  }, []);
  useEffect(load, [load]);
  useEffect(() => {
    if (!sel) return;
    setEntries(null);
    api<Entry[]>(`/erp/payroll/entries/${sel.id}`).then(setEntries).catch((e) => setMsg({ err: errMsg(e) }));
  }, [sel]);

  async function saveRates() {
    setMsg({});
    const list = PAID_STAGES.map((s) => ({ stage: s, rateTiyin: somInput(rates[s] ?? "0") }));
    if (list.some((r) => r.rateTiyin === null)) return setMsg({ err: "Stavkalarni tekshiring" });
    try {
      await api("/erp/payroll/rates", { method: "PUT", body: { rates: list } });
      setMsg({ ok: "Stavkalar saqlandi. Keyingi bosqichlardan boshlab qo'llanadi." });
    } catch (e) {
      setMsg({ err: errMsg(e) });
    }
  }
  async function voidEntry(e: Entry) {
    if (!confirm("Bu yozuvni bekor qilasizmi? (o'chirilmaydi, bekor deb belgilanadi)")) return;
    try {
      await api(`/erp/payroll/entries/${e.id}/void`, { method: "POST", body: {} });
      load();
      if (sel) setSel({ ...sel });
    } catch (err) {
      setMsg({ err: errMsg(err) });
    }
  }

  const total = rows?.reduce((s, r) => s + Math.max(0, r.balanceTiyin), 0) ?? 0;

  return (
    <>
      <div className="page-head">
        <h1>Ish haqi</h1>
        {rows && <span className="muted">Jami to&apos;lanishi kerak: <b className="price">{som(total)}</b></span>}
      </div>
      {msg.err && <p className="error" role="alert">{msg.err}</p>}
      {msg.ok && <p className="okmsg" role="status">{msg.ok}</p>}

      <section className="card" style={{ marginBottom: 16 }}>
        <h2>Ishbay stavkalar (1 dona mebel uchun, so&apos;m)</h2>
        <div className="row" style={{ alignItems: "flex-end" }}>
          {PAID_STAGES.map((s) => (
            <F key={s} label={WORK_STAGE_LABEL_UZ[s as WorkStage]}>
              <input className="input" style={{ width: 140 }} inputMode="decimal" value={rates[s] ?? ""} onChange={(e) => setRates({ ...rates, [s]: e.target.value })} disabled={!manage} />
            </F>
          ))}
          {manage && <button className="btn btn-primary btn-sm" style={{ marginBottom: 12 }} onClick={saveRates}>Saqlash</button>}
        </div>
        <p className="muted" style={{ fontSize: 13, margin: 0 }}>Bosqich tugab, topshiriq keyingisiga o&apos;tganda biriktirilgan ustaga avtomatik yoziladi (bir bosqich uchun bir marta).</p>
      </section>

      {!rows ? <p className="muted">Yuklanmoqda…</p> : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Xodim</th><th className="num">Ishlagan</th><th className="num">Avans</th><th className="num">Ushlangan</th><th className="num">To&apos;langan</th><th className="num">Qoldiq</th><th /></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} style={{ background: sel?.id === r.id ? "var(--brand-50)" : undefined }}>
                  <td><b>{r.name}</b><div className="muted" style={{ fontSize: 12 }}>{ROLE_LABEL[r.role] ?? r.role}</div></td>
                  <td className="num">{som(r.earnedTiyin)}</td>
                  <td className="num">{som(r.advancesTiyin)}</td>
                  <td className="num">{som(r.deductionsTiyin)}</td>
                  <td className="num">{som(r.paidTiyin)}</td>
                  <td className="num"><b style={{ color: r.balanceTiyin < 0 ? "var(--danger)" : "var(--brand-700)" }}>{som(r.balanceTiyin)}</b></td>
                  <td>
                    <div className="row" style={{ gap: 6 }}>
                      <button className="btn btn-ghost btn-sm" onClick={() => setSel(r)}>Tarix</button>
                      {manage && <button className="btn btn-primary btn-sm" onClick={() => setAdd(r)}>+ Yozuv</button>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {sel && (
        <section className="card" style={{ marginTop: 16 }}>
          <div className="page-head"><h2 style={{ margin: 0 }}>{sel.name} — hisob tarixi</h2><button className="btn btn-ghost btn-sm" onClick={() => setSel(null)}>Yopish</button></div>
          {!entries ? <p className="muted">Yuklanmoqda…</p> : entries.length === 0 ? <p className="muted">Yozuv yo&apos;q.</p> : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Sana</th><th>Turi</th><th>Izoh</th><th className="num">Summa</th><th /></tr></thead>
                <tbody>
                  {entries.map((e) => (
                    <tr key={e.id} style={{ opacity: e.isVoid ? 0.45 : 1, textDecoration: e.isVoid ? "line-through" : undefined }}>
                      <td className="muted">{dt(e.createdAt)}</td>
                      <td><span className={`badge${["ADVANCE", "DEDUCTION", "PAYOUT"].includes(e.kind) ? " badge-warn" : ""}`}>{KIND[e.kind] ?? e.kind}</span></td>
                      <td>{e.note}</td>
                      <td className="num">{["ADVANCE", "DEDUCTION", "PAYOUT"].includes(e.kind) ? "−" : "+"}{som(e.amountTiyin)}</td>
                      <td>{manage && !e.isVoid && <button className="btn btn-ghost btn-sm" onClick={() => voidEntry(e)}>Bekor</button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      <Modal open={!!add} title={`Yozuv: ${add?.name ?? ""}`} onClose={() => setAdd(null)}>
        {add && <EntryForm worker={add} onDone={() => { setAdd(null); load(); setMsg({ ok: "Yozildi" }); if (sel?.id === add.id) setSel({ ...sel }); }} />}
      </Modal>
    </>
  );
}

function EntryForm({ worker, onDone }: { worker: Bal; onDone: () => void }) {
  const [kind, setKind] = useState("PAYOUT");
  const [amount, setAmount] = useState(worker.balanceTiyin > 0 ? String(worker.balanceTiyin / 100) : "");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const a = somInput(amount);
    if (!a || a < 100) return setError("Summani kiriting");
    setBusy(true);
    try {
      await api("/erp/payroll/entries", { method: "POST", body: { userId: worker.id, kind, amountTiyin: a, note } });
      onDone();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit}>
      {error && <p className="error" role="alert">{error}</p>}
      <F label="Turi">
        <select className="input" value={kind} onChange={(e) => setKind(e.target.value)}>
          {["PAYOUT", "ADVANCE", "BONUS", "DEDUCTION"].map((k) => <option key={k} value={k}>{KIND[k]}</option>)}
        </select>
      </F>
      <F label="Summa, so'm"><input className="input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required /></F>
      <F label="Izoh"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} required minLength={2} maxLength={200} placeholder="Masalan: noyabr oyi uchun" /></F>
      <button className="btn btn-primary" disabled={busy}>Saqlash</button>
    </form>
  );
}
