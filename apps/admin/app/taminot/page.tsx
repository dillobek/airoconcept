"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { dt, errMsg, qty, som, somInput, toMilli } from "@/lib/format";
import { useCan } from "@/components/Shell";
import { F, Modal } from "@/components/Modal";

interface Supplier { id: string; name: string; phone: string | null; inn: string | null }
interface Warehouse { id: string; name: string; isDefault: boolean }
interface Item { id: string; sku: string; name: string; unit: string }
interface PoLine { id: string; itemId: string; item: { name: string; unit: string }; qtyMilli: number; receivedMilli: number; priceTiyin: number }
interface Po { id: string; number: number; status: string; createdAt: string; expectedAt: string | null; note: string; supplier: { id: string; name: string }; lines: PoLine[]; totalTiyin: number }
interface Suggestion { itemId: string; sku: string; name: string; unit: string; availableMilli: number; minQtyMilli: number; suggestMilli: number }

const STATUS: Record<string, { l: string; c?: string }> = {
  DRAFT: { l: "Qoralama" }, ORDERED: { l: "Buyurtma berildi", c: "badge-warn" }, PARTIAL: { l: "Qisman keldi", c: "badge-warn" }, RECEIVED: { l: "Qabul qilindi" }, CANCELLED: { l: "Bekor", c: "badge-danger" },
};

export default function Taminot() {
  const can = useCan();
  const [pos, setPos] = useState<Po[] | null>(null);
  const [sugg, setSugg] = useState<Suggestion[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [modal, setModal] = useState<"po" | "supplier" | { receive: Po } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [prefill, setPrefill] = useState<Suggestion[]>([]);

  const load = useCallback(() => {
    api<Po[]>("/erp/purchase-orders").then(setPos).catch((e) => setError(errMsg(e)));
    api<Suggestion[]>("/erp/purchase-suggestions").then(setSugg).catch(() => {});
    api<Supplier[]>("/erp/suppliers").then(setSuppliers).catch(() => {});
  }, []);
  useEffect(load, [load]);

  async function act(po: Po, a: "order" | "cancel") {
    setError(null);
    try {
      await api(`/erp/purchase-orders/${po.id}/${a}`, { method: "POST", body: {} });
      load();
    } catch (e) {
      setError(errMsg(e));
    }
  }
  const done = () => { setModal(null); setPrefill([]); load(); };

  return (
    <>
      <div className="page-head">
        <h1>Ta&apos;minot</h1>
        {can("purchasing.manage") && (
          <div className="row">
            <button className="btn btn-primary btn-sm" onClick={() => setModal("po")} disabled={!suppliers.length}>+ Xarid buyurtmasi</button>
            <button className="btn btn-ghost btn-sm" onClick={() => setModal("supplier")}>+ Yetkazib beruvchi</button>
          </div>
        )}
      </div>
      {error && <p className="error" role="alert">{error}</p>}

      {sugg.length > 0 && (
        <section className="card" style={{ marginBottom: 16, borderColor: "#f0d9ac", background: "#fffaf0" }}>
          <div className="page-head" style={{ marginBottom: 8 }}>
            <h2 style={{ margin: 0 }}>Xarid tavsiyasi — {sugg.length} ta mahsulot minimal qoldiqdan kam</h2>
            {can("purchasing.manage") && suppliers.length > 0 && <button className="btn btn-dark btn-sm" onClick={() => { setPrefill(sugg); setModal("po"); }}>Hammasiga buyurtma tuzish</button>}
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {sugg.map((s) => <span key={s.itemId} className="badge badge-warn">{s.name}: {qty(s.availableMilli, s.unit)} / min {qty(s.minQtyMilli)}</span>)}
          </div>
        </section>
      )}

      {!pos ? <p className="muted">Yuklanmoqda…</p> : pos.length === 0 ? <p className="muted">Hali xarid buyurtmasi yo&apos;q.</p> : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>№</th><th>Yetkazib beruvchi</th><th>Tarkibi</th><th className="num">Summa</th><th>Holat</th><th>Kutilmoqda</th><th /></tr></thead>
            <tbody>
              {pos.map((p) => (
                <tr key={p.id}>
                  <td><b>#{p.number}</b><div className="muted" style={{ fontSize: 12 }}>{dt(p.createdAt)}</div></td>
                  <td>{p.supplier.name}</td>
                  <td style={{ fontSize: 13 }}>{p.lines.map((l) => <div key={l.id}>{l.item.name}: {qty(l.receivedMilli)} / {qty(l.qtyMilli, l.item.unit)}</div>)}</td>
                  <td className="num">{som(p.totalTiyin)}</td>
                  <td><span className={`badge ${STATUS[p.status]?.c ?? ""}`}>{STATUS[p.status]?.l ?? p.status}</span></td>
                  <td className="muted">{p.expectedAt ? new Date(p.expectedAt).toLocaleDateString("uz-UZ") : "—"}</td>
                  <td>
                    <div className="row" style={{ gap: 6 }}>
                      {p.status === "DRAFT" && can("purchasing.manage") && <button className="btn btn-primary btn-sm" onClick={() => act(p, "order")}>Buyurtma berish</button>}
                      {(p.status === "ORDERED" || p.status === "PARTIAL") && can("purchasing.receive") && <button className="btn btn-primary btn-sm" onClick={() => setModal({ receive: p })}>Qabul qilish</button>}
                      {(p.status === "DRAFT" || p.status === "ORDERED") && can("purchasing.manage") && <button className="btn btn-ghost btn-sm" onClick={() => act(p, "cancel")}>Bekor</button>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={modal === "po"} title="Yangi xarid buyurtmasi" onClose={() => setModal(null)}>
        <PoForm suppliers={suppliers} prefill={prefill} onDone={done} />
      </Modal>
      <Modal open={modal === "supplier"} title="Yetkazib beruvchi" onClose={() => setModal(null)}>
        <SupplierForm onDone={done} />
      </Modal>
      <Modal open={typeof modal === "object" && modal !== null} title="Tovarni qabul qilish" onClose={() => setModal(null)}>
        {typeof modal === "object" && modal !== null && <ReceiveForm po={modal.receive} onDone={done} />}
      </Modal>
    </>
  );
}

function PoForm({ suppliers, prefill, onDone }: { suppliers: Supplier[]; prefill: Suggestion[]; onDone: () => void }) {
  const [items, setItems] = useState<Item[]>([]);
  const [whs, setWhs] = useState<Warehouse[]>([]);
  const [supplierId, setSupplier] = useState(suppliers[0]?.id ?? "");
  const [wh, setWh] = useState("");
  const [expectedAt, setExpected] = useState("");
  const [lines, setLines] = useState<{ itemId: string; q: string; p: string }[]>(
    prefill.length ? prefill.map((s) => ({ itemId: s.itemId, q: String(s.suggestMilli / 1000), p: "" })) : [{ itemId: "", q: "", p: "" }],
  );
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<Item[]>("/erp/items").then(setItems).catch(() => {});
    api<Warehouse[]>("/erp/warehouses").then((w) => { setWhs(w); setWh(w.find((x) => x.isDefault)?.id ?? w[0]?.id ?? ""); }).catch(() => {});
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const body = lines.map((l) => ({ itemId: l.itemId, qtyMilli: toMilli(l.q), priceTiyin: somInput(l.p) }));
    if (body.some((l) => !l.itemId || l.qtyMilli === null || l.priceTiyin === null)) return setError("Har bir qatorda mahsulot, miqdor va narxni kiriting");
    try {
      await api("/erp/purchase-orders", { method: "POST", body: { supplierId, warehouseId: wh, lines: body, ...(expectedAt ? { expectedAt } : {}) } });
      onDone();
    } catch (err) {
      setError(errMsg(err));
    }
  }
  const set = (i: number, patch: Partial<(typeof lines)[number]>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  return (
    <form onSubmit={submit}>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row">
        <F label="Yetkazib beruvchi"><select className="input" value={supplierId} onChange={(e) => setSupplier(e.target.value)}>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></F>
        <F label="Ombor"><select className="input" value={wh} onChange={(e) => setWh(e.target.value)}>{whs.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></F>
        <F label="Kutilgan sana"><input className="input" type="date" value={expectedAt} onChange={(e) => setExpected(e.target.value)} /></F>
      </div>
      {lines.map((l, i) => (
        <div key={i} className="row" style={{ alignItems: "flex-end", gap: 8 }}>
          <F label="Mahsulot"><select className="input" style={{ minWidth: 200 }} value={l.itemId} onChange={(e) => set(i, { itemId: e.target.value })}><option value="">—</option>{items.map((it) => <option key={it.id} value={it.id}>{it.name}</option>)}</select></F>
          <F label="Miqdor"><input className="input" style={{ width: 90 }} inputMode="decimal" value={l.q} onChange={(e) => set(i, { q: e.target.value })} /></F>
          <F label="Narx, so'm"><input className="input" style={{ width: 120 }} inputMode="decimal" value={l.p} onChange={(e) => set(i, { p: e.target.value })} /></F>
          {lines.length > 1 && <button type="button" className="btn btn-ghost btn-sm" style={{ marginBottom: 12 }} onClick={() => setLines(lines.filter((_, j) => j !== i))} aria-label="Qatorni o'chirish">✕</button>}
        </div>
      ))}
      <div className="row">
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setLines([...lines, { itemId: "", q: "", p: "" }])}>+ Qator</button>
        <button className="btn btn-primary" style={{ marginLeft: "auto" }}>Qoralama saqlash</button>
      </div>
    </form>
  );
}

function SupplierForm({ onDone }: { onDone: () => void }) {
  const [f, setF] = useState({ name: "", phone: "", inn: "" });
  const [error, setError] = useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api("/erp/suppliers", { method: "POST", body: { name: f.name, ...(f.phone ? { phone: f.phone } : {}), ...(f.inn ? { inn: f.inn } : {}) } });
      onDone();
    } catch (err) {
      setError(errMsg(err));
    }
  }
  return (
    <form onSubmit={submit}>
      {error && <p className="error" role="alert">{error}</p>}
      <F label="Nomi"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required minLength={2} /></F>
      <F label="Telefon"><input className="input" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></F>
      <F label="STIR (9 raqam)"><input className="input" inputMode="numeric" value={f.inn} onChange={(e) => setF({ ...f, inn: e.target.value.replace(/\D/g, "").slice(0, 9) })} /></F>
      <button className="btn btn-primary">Saqlash</button>
    </form>
  );
}

function ReceiveForm({ po, onDone }: { po: Po; onDone: () => void }) {
  const [vals, setVals] = useState<Record<string, string>>(() => Object.fromEntries(po.lines.map((l) => [l.id, String(Math.max(0, l.qtyMilli - l.receivedMilli) / 1000)])));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const lines = po.lines.map((l) => ({ lineId: l.id, qtyMilli: toMilli(vals[l.id] ?? "") })).filter((l): l is { lineId: string; qtyMilli: number } => l.qtyMilli !== null);
    if (!lines.length) return setError("Kamida bitta qatorga miqdor kiriting");
    setBusy(true);
    try {
      await api(`/erp/purchase-orders/${po.id}/receive`, { method: "POST", body: { lines } });
      onDone();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit}>
      <p className="muted" style={{ marginTop: 0 }}>#{po.number} · {po.supplier.name}. Haqiqatda kelgan miqdorni kiriting — ombor qoldig&apos;i va o&apos;rtacha tannarx avtomatik yangilanadi.</p>
      {error && <p className="error" role="alert">{error}</p>}
      {po.lines.map((l) => (
        <F key={l.id} label={`${l.item.name} — qoldi ${qty(l.qtyMilli - l.receivedMilli, l.item.unit)}`}>
          <input className="input" inputMode="decimal" value={vals[l.id] ?? ""} onChange={(e) => setVals({ ...vals, [l.id]: e.target.value })} />
        </F>
      ))}
      <button className="btn btn-primary" disabled={busy}>Qabul qilish</button>
    </form>
  );
}
