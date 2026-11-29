"use client";

import { useCallback, useEffect, useState } from "react";
import { WORK_STAGE_LABEL_UZ, type WorkStage } from "@ip/core/production";
import { api } from "@/lib/api";
import { errMsg, qty } from "@/lib/format";
import { useCan } from "@/components/Shell";

interface Data {
  workOrders: { id: string; number: number; stage: WorkStage; status: string; quantity: number; product: { name: string }; assignee: { name: string } | null }[];
  reservations: { id: string; qtyMilli: number; status: string; workOrderId: string | null; item: { name: string; unit: string } }[];
}
const RES: Record<string, string> = { ACTIVE: "Band", ISSUED: "Yetkazildi", RELEASED: "Bo'shatildi" };

/** Buyurtma kartasida ERP holati: sex va ombor (CRM va ERP bitta joyda) */
export function OrderErp({ orderId }: { orderId: string }) {
  const can = useCan();
  const [d, setD] = useState<Data | null>(null);
  const [msg, setMsg] = useState<{ ok?: string; err?: string }>({});
  const load = useCallback(() => {
    api<Data>(`/erp/orders/${orderId}`).then(setD).catch(() => setD(null));
  }, [orderId]);
  useEffect(load, [load]);

  async function reserve() {
    setMsg({});
    try {
      const r = await api<{ complete: boolean; missing: string[] }>(`/erp/orders/${orderId}/reserve`, { method: "POST", body: {} });
      setMsg(r.complete ? { ok: "Hamma tayyor mebel band qilindi" } : { err: `Hali yetmaydi: ${r.missing.join(", ")}` });
      load();
    } catch (e) {
      setMsg({ err: errMsg(e) });
    }
  }

  if (!d || (!d.workOrders.length && !d.reservations.length && !can("orders.manage", "purchasing.manage"))) return null;
  return (
    <div className="card">
      <div className="page-head" style={{ marginBottom: 8 }}>
        <strong>Ishlab chiqarish va ombor</strong>
        {can("orders.manage", "purchasing.manage") && <button className="btn btn-ghost btn-sm" onClick={reserve}>Ombordan qayta band qilish</button>}
      </div>
      {msg.err && <p className="error">{msg.err}</p>}
      {msg.ok && <p className="okmsg">{msg.ok}</p>}
      {!d.workOrders.length && !d.reservations.length && <p className="muted" style={{ margin: 0 }}>Avans to&apos;langandan keyin bu yerda sex topshiriqlari va band qilingan mebellar paydo bo&apos;ladi.</p>}
      {d.workOrders.map((w) => (
        <div key={w.id} className="row" style={{ justifyContent: "space-between", padding: "6px 0", borderBottom: "1px solid var(--line)" }}>
          <span>Sex #{w.number}: <b>{w.product.name}</b> × {w.quantity}{w.assignee ? <span className="muted"> · {w.assignee.name}</span> : null}</span>
          <span className={`badge${w.status === "CANCELLED" ? " badge-danger" : ""}`}>{w.status === "CANCELLED" ? "Bekor" : WORK_STAGE_LABEL_UZ[w.stage]}</span>
        </div>
      ))}
      {d.reservations.map((r) => (
        <div key={r.id} className="row" style={{ justifyContent: "space-between", padding: "6px 0", borderBottom: "1px solid var(--line)" }}>
          <span>Ombor: {r.item.name} — {qty(r.qtyMilli, r.item.unit)}{r.workOrderId ? <span className="muted"> (sexdan)</span> : null}</span>
          <span className="badge">{RES[r.status] ?? r.status}</span>
        </div>
      ))}
    </div>
  );
}
