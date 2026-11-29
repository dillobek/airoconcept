"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { WORK_STAGES, WORK_STAGE_LABEL_UZ, nextStage, type WorkStage } from "@ip/core/production";
import { UNITS, type Unit } from "@ip/core/inventory";
import { api } from "@/lib/api";
import { errMsg, toMilli } from "@/lib/format";
import { useCan, useMe } from "@/components/Shell";
import { F, Modal } from "@/components/Modal";

interface Wo {
  id: string; number: number; quantity: number; stage: WorkStage; status: string; dueAt: string | null; materialsIssuedAt: string | null;
  product: { name: string }; order: { id: string; number: number } | null; assignee: { id: string; name: string } | null;
}
interface Product { id: string; name: string; productionType: "CUSTOM" | "READY_MADE"; stockItem: { id: string; sku: string } | null; bomLines: number }
interface Worker { id: string; name: string; role: string }
interface StockItem { id: string; sku: string; name: string; unit: string; kind: string }
interface BomRow { itemId: string; qtyMilli: number; item: { name: string; unit: string } }

export default function IshlabChiqarish() {
  const can = useCan();
  const me = useMe();
  const [tab, setTab] = useState<"board" | "bom">("board");
  const [wos, setWos] = useState<Wo[] | null>(null);
  const [workers, setWorkers] = useState<Worker[]>([]);
  const [mine, setMine] = useState(false);
  const [modal, setModal] = useState<"new" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const manage = can("production.manage");

  const load = useCallback(() => {
    api<Wo[]>("/erp/work-orders").then(setWos).catch((e) => setError(errMsg(e)));
  }, []);
  useEffect(() => {
    load();
    if (manage) api<Worker[]>("/erp/workers").then(setWorkers).catch(() => {});
  }, [load, manage]);

  async function advance(w: Wo) {
    setError(null);
    setBusy(w.id);
    try {
      await api(`/erp/work-orders/${w.id}/advance`, { method: "POST", body: {} });
      load();
    } catch (e) {
      setError(`#${w.number}: ${errMsg(e)}`);
    } finally {
      setBusy(null);
    }
  }
  async function assign(w: Wo, assigneeId: string) {
    try {
      await api(`/erp/work-orders/${w.id}/assign`, { method: "PATCH", body: { assigneeId: assigneeId || null } });
      load();
    } catch (e) {
      setError(errMsg(e));
    }
  }

  const list = (wos ?? []).filter((w) => !mine || w.assignee?.id === me?.id);
  const overdue = (w: Wo) => w.dueAt && new Date(w.dueAt) < new Date();

  return (
    <>
      <div className="page-head">
        <h1>Ishlab chiqarish</h1>
        <div className="row">
          <label className="row" style={{ gap: 6, fontWeight: 700, fontSize: 14 }}><input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> Faqat menga biriktirilgan</label>
          {manage && <button className="btn btn-primary btn-sm" onClick={() => setModal("new")}>+ Topshiriq</button>}
        </div>
      </div>
      {can("production.bom") && (
        <div className="tabs" role="tablist">
          <button role="tab" aria-selected={tab === "board"} className={tab === "board" ? "on" : ""} onClick={() => setTab("board")}>Sex taxtasi</button>
          <button role="tab" aria-selected={tab === "bom"} className={tab === "bom" ? "on" : ""} onClick={() => setTab("bom")}>Spetsifikatsiyalar (material sarfi)</button>
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}

      {tab === "board" && (!wos ? <p className="muted">Yuklanmoqda…</p> : (
        <div className="kanban">
          {WORK_STAGES.filter((s) => s !== "DONE").map((s) => {
            const items = list.filter((w) => w.stage === s);
            const next = nextStage(s);
            return (
              <section key={s} className="col" aria-label={WORK_STAGE_LABEL_UZ[s]}>
                <strong>{WORK_STAGE_LABEL_UZ[s]} <span className="muted">({items.length})</span></strong>
                {items.map((w) => (
                  <article key={w.id} className="card" style={{ padding: 12, borderColor: overdue(w) ? "#f0c9bd" : undefined }}>
                    <div className="row" style={{ justifyContent: "space-between", gap: 6 }}>
                      <b>#{w.number}</b>
                      {w.order ? <Link href={`/buyurtmalar/${w.order.id}`} className="badge">Buyurtma #{w.order.number}</Link> : <span className="badge">Omborga</span>}
                    </div>
                    <div style={{ margin: "6px 0 4px", fontWeight: 700 }}>{w.product.name} × {w.quantity}</div>
                    <div className="muted" style={{ fontSize: 12 }}>
                      {w.dueAt ? <span style={{ color: overdue(w) ? "var(--danger)" : undefined }}>Muddat: {new Date(w.dueAt).toLocaleDateString("uz-UZ")}</span> : "Muddatsiz"}
                    </div>
                    {manage ? (
                      <select className="input" style={{ height: 34, fontSize: 13, marginTop: 8, width: "100%" }} value={w.assignee?.id ?? ""} onChange={(e) => assign(w, e.target.value)} aria-label="Usta">
                        <option value="">— usta tanlanmagan —</option>
                        {workers.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                      </select>
                    ) : (
                      <div style={{ fontSize: 12, marginTop: 6 }}>Usta: {w.assignee?.name ?? "—"}</div>
                    )}
                    {next && (manage || w.assignee?.id === me?.id) && (
                      <button className="btn btn-primary btn-sm" style={{ width: "100%", marginTop: 8 }} disabled={busy === w.id} onClick={() => advance(w)}>
                        {s === "PLANNED" ? "Boshlash (material yechiladi)" : `→ ${WORK_STAGE_LABEL_UZ[next]}`}
                      </button>
                    )}
                  </article>
                ))}
              </section>
            );
          })}
        </div>
      ))}

      {tab === "bom" && <BomEditor />}

      <Modal open={modal === "new"} title="Yangi sex topshirig'i" onClose={() => setModal(null)}>
        <NewWo workers={workers} onDone={() => { setModal(null); load(); }} />
      </Modal>
    </>
  );
}

function NewWo({ workers, onDone }: { workers: Worker[]; onDone: () => void }) {
  const [products, setProducts] = useState<Product[]>([]);
  const [f, setF] = useState({ productId: "", quantity: "1", orderNumber: "", dueAt: "", assigneeId: "" });
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api<Product[]>("/erp/products").then((p) => setProducts(p)).catch(() => {}); }, []);
  const p = products.find((x) => x.id === f.productId);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api("/erp/work-orders", {
        method: "POST",
        body: { productId: f.productId, quantity: Number(f.quantity), orderNumber: f.orderNumber ? Number(f.orderNumber) : null, dueAt: f.dueAt || null, assigneeId: f.assigneeId || null },
      });
      onDone();
    } catch (err) {
      setError(errMsg(err));
    }
  }
  return (
    <form onSubmit={submit}>
      {error && <p className="error" role="alert">{error}</p>}
      <F label="Mahsulot">
        <select className="input" value={f.productId} onChange={(e) => setF({ ...f, productId: e.target.value })} required>
          <option value="">—</option>
          {products.map((x) => <option key={x.id} value={x.id}>{x.name}{x.bomLines ? "" : " (spetsifikatsiyasiz)"}</option>)}
        </select>
      </F>
      {p && !p.bomLines && <p className="badge badge-warn" style={{ marginTop: -4 }}>Spetsifikatsiya yo&apos;q — material ombordan yechilmaydi, tannarx 0 bo&apos;ladi</p>}
      {p && !p.stockItem && <p className="badge badge-warn">Ombor kartochkasi yo&apos;q — tayyor mahsulot omborga kirim qilinmaydi</p>}
      <div className="row">
        <F label="Soni"><input className="input" style={{ width: 100 }} inputMode="numeric" value={f.quantity} onChange={(e) => setF({ ...f, quantity: e.target.value.replace(/\D/g, "") })} required /></F>
        <F label="Buyurtma № (ixtiyoriy)"><input className="input" style={{ width: 140 }} inputMode="numeric" value={f.orderNumber} onChange={(e) => setF({ ...f, orderNumber: e.target.value.replace(/\D/g, "") })} /></F>
        <F label="Muddat"><input className="input" type="date" value={f.dueAt} onChange={(e) => setF({ ...f, dueAt: e.target.value })} /></F>
      </div>
      <F label="Usta">
        <select className="input" value={f.assigneeId} onChange={(e) => setF({ ...f, assigneeId: e.target.value })}>
          <option value="">—</option>
          {workers.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </select>
      </F>
      <button className="btn btn-primary">Yaratish</button>
    </form>
  );
}

/** Mahsulot spetsifikatsiyasi: 1 dona mebel uchun qaysi materialdan qancha */
function BomEditor() {
  const [products, setProducts] = useState<Product[]>([]);
  const [items, setItems] = useState<StockItem[]>([]);
  const [pid, setPid] = useState("");
  const [rows, setRows] = useState<{ itemId: string; q: string }[]>([]);
  const [msg, setMsg] = useState<{ ok?: string; err?: string }>({});

  useEffect(() => {
    api<Product[]>("/erp/products").then(setProducts).catch(() => {});
    api<StockItem[]>("/erp/items").then((i) => setItems(i.filter((x) => x.kind !== "PRODUCT"))).catch(() => {});
  }, []);
  useEffect(() => {
    if (!pid) return setRows([]);
    api<BomRow[]>(`/erp/bom/${pid}`).then((b) => setRows(b.map((r) => ({ itemId: r.itemId, q: String(r.qtyMilli / 1000) })))).catch((e) => setMsg({ err: errMsg(e) }));
  }, [pid]);

  async function save() {
    setMsg({});
    const lines = rows.filter((r) => r.itemId).map((r) => ({ itemId: r.itemId, qtyMilli: toMilli(r.q) }));
    if (lines.some((l) => l.qtyMilli === null)) return setMsg({ err: "Miqdorlarni tekshiring" });
    try {
      await api(`/erp/bom/${pid}`, { method: "PUT", body: { lines } });
      setMsg({ ok: "Spetsifikatsiya saqlandi" });
      api<Product[]>("/erp/products").then(setProducts).catch(() => {});
    } catch (e) {
      setMsg({ err: errMsg(e) });
    }
  }
  const set = (i: number, patch: Partial<{ itemId: string; q: string }>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  return (
    <div className="grid" style={{ gridTemplateColumns: "minmax(260px, 340px) 1fr", alignItems: "start" }}>
      <section className="card" style={{ padding: 8, maxHeight: "70vh", overflowY: "auto" }}>
        {products.filter((p) => p.productionType === "CUSTOM").concat(products.filter((p) => p.productionType !== "CUSTOM")).map((p) => (
          <button key={p.id} onClick={() => setPid(p.id)} className="btn btn-sm" style={{ width: "100%", justifyContent: "space-between", background: pid === p.id ? "var(--brand-50)" : "transparent", color: "var(--ink)", fontWeight: 700 }}>
            <span style={{ textAlign: "left" }}>{p.name}</span>
            <span className={`badge${p.bomLines ? "" : " badge-warn"}`}>{p.bomLines || "yo'q"}</span>
          </button>
        ))}
      </section>
      <section className="card">
        {!pid ? <p className="muted">Chapdan mahsulotni tanlang.</p> : (
          <>
            <h2>{products.find((p) => p.id === pid)?.name} — 1 dona uchun</h2>
            {msg.err && <p className="error">{msg.err}</p>}
            {msg.ok && <p className="okmsg">{msg.ok}</p>}
            {rows.map((r, i) => {
              const it = items.find((x) => x.id === r.itemId);
              return (
                <div key={i} className="row" style={{ marginBottom: 8 }}>
                  <select className="input" style={{ flex: 1, minWidth: 200 }} value={r.itemId} onChange={(e) => set(i, { itemId: e.target.value })} aria-label="Material">
                    <option value="">—</option>
                    {items.map((x) => <option key={x.id} value={x.id}>{x.name} ({x.sku})</option>)}
                  </select>
                  <input className="input" style={{ width: 100 }} inputMode="decimal" value={r.q} onChange={(e) => set(i, { q: e.target.value })} aria-label="Miqdor" />
                  <span className="muted" style={{ width: 50 }}>{it ? UNITS[it.unit as Unit] : ""}</span>
                  <button className="btn btn-ghost btn-sm" onClick={() => setRows(rows.filter((_, j) => j !== i))} aria-label="O'chirish">✕</button>
                </div>
              );
            })}
            <div className="row">
              <button className="btn btn-ghost btn-sm" onClick={() => setRows([...rows, { itemId: "", q: "" }])}>+ Material</button>
              <button className="btn btn-primary btn-sm" style={{ marginLeft: "auto" }} onClick={save}>Saqlash</button>
            </div>
            <p className="muted" style={{ fontSize: 13 }}>Topshiriq &quot;Boshlash&quot; bosilganda shu ro&apos;yxat × soni ombordan avtomatik yechiladi; yetmasa — qaysi material qancha kamligi ko&apos;rsatiladi.</p>
          </>
        )}
      </section>
    </div>
  );
}
