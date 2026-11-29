"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { UNITS } from "@ip/core/inventory";
import { api } from "@/lib/api";
import { dt, errMsg, qty, som, somInput, toMilli } from "@/lib/format";
import { useCan } from "@/components/Shell";
import { F, Modal } from "@/components/Modal";

interface Item {
  id: string; sku: string; name: string; unit: string; kind: string; productName: string | null;
  qtyMilli: number; reservedMilli: number; availableMilli: number; minQtyMilli: number; low: boolean;
  avgCostTiyin?: number; valueTiyin?: number;
}
interface Warehouse { id: string; name: string; isDefault: boolean }
interface Move { id: string; type: string; qtyMilli: number; unitCostTiyin?: number; note: string; createdAt: string; item: { name: string; unit: string } }

const MOVE_LABEL: Record<string, string> = { RECEIPT: "Kirim", ISSUE: "Chiqim", TRANSFER: "Ko'chirish", ADJUST: "Inventarizatsiya", PRODUCTION_CONSUME: "Sexga material", PRODUCTION_OUTPUT: "Sexdan mahsulot" };
const KIND_LABEL: Record<string, string> = { PRODUCT: "Tayyor mebel", RAW: "Xomashyo", CONSUMABLE: "Sarf materiali" };
type Action = "receipt" | "issue" | "transfer" | "adjust" | "item" | "warehouse" | null;

function Ombor() {
  const can = useCan();
  const sp = useSearchParams();
  const [tab, setTab] = useState<"stock" | "moves">("stock");
  const [items, setItems] = useState<Item[] | null>(null);
  const [whs, setWhs] = useState<Warehouse[]>([]);
  const [moves, setMoves] = useState<Move[] | null>(null);
  const [q, setQ] = useState("");
  const [lowOnly, setLowOnly] = useState(sp.get("low") === "1");
  const [action, setAction] = useState<Action>(null);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  const load = useCallback(() => {
    const p = new URLSearchParams();
    if (q) p.set("q", q);
    if (lowOnly) p.set("lowOnly", "true");
    api<Item[]>(`/erp/items?${p}`).then(setItems).catch((e) => setError(errMsg(e)));
    api<Warehouse[]>("/erp/warehouses").then(setWhs).catch(() => {});
  }, [q, lowOnly]);

  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);
  useEffect(() => { if (tab === "moves") api<Move[]>("/erp/moves").then(setMoves).catch((e) => setError(errMsg(e))); }, [tab]);

  const showCost = items?.some((i) => i.avgCostTiyin !== undefined);
  const total = items?.reduce((s, i) => s + (i.valueTiyin ?? 0), 0) ?? 0;
  const done = (msg: string) => { setAction(null); setOk(msg); load(); if (tab === "moves") api<Move[]>("/erp/moves").then(setMoves).catch(() => {}); };

  return (
    <>
      <div className="page-head">
        <h1>Ombor</h1>
        <div className="row">
          {can("inventory.move") && <>
            <button className="btn btn-primary btn-sm" onClick={() => setAction("receipt")}>+ Kirim</button>
            <button className="btn btn-ghost btn-sm" onClick={() => setAction("issue")}>Chiqim</button>
            <button className="btn btn-ghost btn-sm" onClick={() => setAction("transfer")} disabled={whs.length < 2}>Ko&apos;chirish</button>
          </>}
          {can("inventory.adjust") && <button className="btn btn-ghost btn-sm" onClick={() => setAction("adjust")}>Inventarizatsiya</button>}
          {can("inventory.settings") && <>
            <button className="btn btn-ghost btn-sm" onClick={() => setAction("item")}>Yangi kartochka</button>
            <button className="btn btn-ghost btn-sm" onClick={() => setAction("warehouse")}>+ Ombor</button>
          </>}
        </div>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {ok && <p className="okmsg" role="status">{ok}</p>}

      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === "stock"} className={tab === "stock" ? "on" : ""} onClick={() => setTab("stock")}>Qoldiqlar</button>
        <button role="tab" aria-selected={tab === "moves"} className={tab === "moves" ? "on" : ""} onClick={() => setTab("moves")}>Harakatlar tarixi</button>
      </div>

      {tab === "stock" && (
        <>
          <div className="row" style={{ marginBottom: 12 }}>
            <input className="input" style={{ maxWidth: 320 }} placeholder="Nomi yoki SKU bo'yicha qidirish" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Qidirish" />
            <label className="row" style={{ gap: 6, fontWeight: 700, fontSize: 14 }}>
              <input type="checkbox" checked={lowOnly} onChange={(e) => setLowOnly(e.target.checked)} /> Faqat kam qolganlar
            </label>
            {showCost && <span className="muted" style={{ marginLeft: "auto" }}>Ombor qiymati: <b className="price">{som(total)}</b></span>}
          </div>
          {!items ? <p className="muted">Yuklanmoqda…</p> : items.length === 0 ? <p className="muted">Hech narsa topilmadi.</p> : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>SKU</th><th>Nomi</th><th>Turi</th><th className="num">Qoldiq</th><th className="num">Band</th><th className="num">Bo&apos;sh</th><th className="num">Min.</th>{showCost && <><th className="num">O&apos;rt. tannarx</th><th className="num">Qiymati</th></>}</tr></thead>
                <tbody>
                  {items.map((i) => (
                    <tr key={i.id}>
                      <td><code>{i.sku}</code></td>
                      <td><b>{i.name}</b>{i.productName && <div className="muted" style={{ fontSize: 12 }}>Katalog: {i.productName}</div>}</td>
                      <td><span className="badge">{KIND_LABEL[i.kind] ?? i.kind}</span></td>
                      <td className="num">{qty(i.qtyMilli, i.unit)}</td>
                      <td className="num muted">{i.reservedMilli ? qty(i.reservedMilli) : "—"}</td>
                      <td className="num"><b style={{ color: i.low ? "var(--warn)" : undefined }}>{qty(i.availableMilli)}</b> {i.low && <span className="badge badge-warn">kam</span>}</td>
                      <td className="num muted">{i.minQtyMilli ? qty(i.minQtyMilli) : "—"}</td>
                      {showCost && <><td className="num">{som(i.avgCostTiyin)}</td><td className="num">{som(i.valueTiyin)}</td></>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {tab === "moves" && (!moves ? <p className="muted">Yuklanmoqda…</p> : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Sana</th><th>Turi</th><th>Mahsulot</th><th className="num">Miqdor</th>{moves.some((m) => m.unitCostTiyin !== undefined) && <th className="num">Narx</th>}<th>Izoh</th></tr></thead>
            <tbody>
              {moves.map((m) => (
                <tr key={m.id}>
                  <td className="muted">{dt(m.createdAt)}</td>
                  <td><span className={`badge${m.type === "ISSUE" || m.type === "PRODUCTION_CONSUME" ? " badge-warn" : ""}`}>{MOVE_LABEL[m.type] ?? m.type}</span></td>
                  <td>{m.item.name}</td>
                  <td className="num">{qty(m.qtyMilli, m.item.unit)}</td>
                  {m.unitCostTiyin !== undefined && <td className="num">{som(m.unitCostTiyin)}</td>}
                  <td className="muted">{m.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}

      <Modal open={!!action && action !== "item" && action !== "warehouse"} title={{ receipt: "Omborga kirim", issue: "Ombordan chiqim", transfer: "Omborlar orasida ko'chirish", adjust: "Inventarizatsiya (sanoq)" }[action as "receipt"] ?? ""} onClose={() => setAction(null)}>
        <MoveForm kind={action as "receipt"} items={items ?? []} whs={whs} onDone={done} />
      </Modal>
      <Modal open={action === "item"} title="Yangi ombor kartochkasi" onClose={() => setAction(null)}>
        <ItemForm onDone={done} />
      </Modal>
      <Modal open={action === "warehouse"} title="Yangi ombor" onClose={() => setAction(null)}>
        <WarehouseForm onDone={done} />
      </Modal>
    </>
  );
}

function MoveForm({ kind, items, whs, onDone }: { kind: "receipt" | "issue" | "transfer" | "adjust"; items: Item[]; whs: Warehouse[]; onDone: (m: string) => void }) {
  const def = whs.find((w) => w.isDefault)?.id ?? whs[0]?.id ?? "";
  const [itemId, setItemId] = useState(items[0]?.id ?? "");
  const [wh, setWh] = useState(def);
  const [to, setTo] = useState(whs.find((w) => w.id !== def)?.id ?? "");
  const [amount, setAmount] = useState("");
  const [price, setPrice] = useState("");
  const [orderNumber, setOrderNumber] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const item = items.find((i) => i.id === itemId);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const m = kind === "adjust" ? (amount.trim() === "0" ? 0 : toMilli(amount)) : toMilli(amount);
    if (m === null) return setError("Miqdorni to'g'ri kiriting");
    setBusy(true);
    try {
      if (kind === "receipt") {
        const p = somInput(price);
        if (p === null) throw new Error("Narxni kiriting");
        await api("/erp/moves/receipt", { method: "POST", body: { warehouseId: wh, itemId, qtyMilli: m, unitCostTiyin: p, note } });
      } else if (kind === "issue") {
        await api("/erp/moves/issue", { method: "POST", body: { warehouseId: wh, itemId, qtyMilli: m, note, ...(orderNumber ? { orderNumber: Number(orderNumber) } : {}) } });
      } else if (kind === "transfer") {
        await api("/erp/moves/transfer", { method: "POST", body: { fromWarehouseId: wh, toWarehouseId: to, itemId, qtyMilli: m, note } });
      } else {
        await api("/erp/moves/adjust", { method: "POST", body: { warehouseId: wh, itemId, countedMilli: m, note } });
      }
      onDone("Saqlandi");
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit}>
      {error && <p className="error" role="alert">{error}</p>}
      <F label="Mahsulot">
        <select className="input" value={itemId} onChange={(e) => setItemId(e.target.value)} required>
          {items.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.sku}) — bo&apos;sh {qty(i.availableMilli, i.unit)}</option>)}
        </select>
      </F>
      <F label={kind === "transfer" ? "Qaysi ombordan" : "Ombor"}>
        <select className="input" value={wh} onChange={(e) => setWh(e.target.value)}>{whs.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
      </F>
      {kind === "transfer" && (
        <F label="Qaysi omborga">
          <select className="input" value={to} onChange={(e) => setTo(e.target.value)}>{whs.filter((w) => w.id !== wh).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
        </F>
      )}
      <F label={kind === "adjust" ? `Sanalgan miqdor (${item ? UNITS[item.unit as keyof typeof UNITS] : ""})` : `Miqdor (${item ? UNITS[item.unit as keyof typeof UNITS] : ""})`}>
        <input className="input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required />
      </F>
      {kind === "receipt" && <F label="Bir birlik narxi, so'm"><input className="input" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} required /></F>}
      {kind === "issue" && <F label="Buyurtma raqami (ixtiyoriy)"><input className="input" inputMode="numeric" value={orderNumber} onChange={(e) => setOrderNumber(e.target.value.replace(/\D/g, ""))} /></F>}
      <F label={kind === "issue" || kind === "adjust" ? "Sababi (majburiy)" : "Izoh"}>
        <input className="input" value={note} onChange={(e) => setNote(e.target.value)} required={kind === "issue" || kind === "adjust"} minLength={kind === "issue" || kind === "adjust" ? 3 : 0} maxLength={300} />
      </F>
      <button className="btn btn-primary" disabled={busy || !itemId || !wh}>Saqlash</button>
    </form>
  );
}

function ItemForm({ onDone }: { onDone: (m: string) => void }) {
  const [f, setF] = useState({ sku: "", name: "", unit: "PCS", kind: "RAW", min: "" });
  const [error, setError] = useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api("/erp/items", { method: "POST", body: { sku: f.sku, name: f.name, unit: f.unit, kind: f.kind, minQtyMilli: f.min ? toMilli(f.min) ?? 0 : 0 } });
      onDone("Kartochka yaratildi");
    } catch (err) {
      setError(errMsg(err));
    }
  }
  return (
    <form onSubmit={submit}>
      {error && <p className="error" role="alert">{error}</p>}
      <F label="SKU (artikul)"><input className="input" value={f.sku} onChange={(e) => setF({ ...f, sku: e.target.value })} required pattern="[A-Za-z0-9._\-]{2,40}" /></F>
      <F label="Nomi"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required minLength={2} /></F>
      <div className="row">
        <F label="Birlik"><select className="input" value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })}>{Object.entries(UNITS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></F>
        <F label="Turi"><select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{Object.entries(KIND_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></F>
      </div>
      <F label="Minimal qoldiq (shundan kam bo'lsa ogohlantiradi)"><input className="input" inputMode="decimal" value={f.min} onChange={(e) => setF({ ...f, min: e.target.value })} /></F>
      <button className="btn btn-primary">Yaratish</button>
    </form>
  );
}

function WarehouseForm({ onDone }: { onDone: (m: string) => void }) {
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [isDefault, setDefault] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api("/erp/warehouses", { method: "POST", body: { name, isDefault, ...(address ? { address } : {}) } });
      onDone("Ombor qo'shildi");
    } catch (err) {
      setError(errMsg(err));
    }
  }
  return (
    <form onSubmit={submit}>
      {error && <p className="error" role="alert">{error}</p>}
      <F label="Nomi"><input className="input" value={name} onChange={(e) => setName(e.target.value)} required minLength={2} /></F>
      <F label="Manzil"><input className="input" value={address} onChange={(e) => setAddress(e.target.value)} /></F>
      <label className="row" style={{ gap: 6, marginBottom: 12, fontWeight: 700 }}><input type="checkbox" checked={isDefault} onChange={(e) => setDefault(e.target.checked)} /> Asosiy ombor</label>
      <button className="btn btn-primary">Qo&apos;shish</button>
    </form>
  );
}

export default function Page() {
  return <Suspense fallback={null}><Ombor /></Suspense>;
}
