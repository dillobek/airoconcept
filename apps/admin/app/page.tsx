"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ORDER_STATUSES, ORDER_STATUS_LABEL_UZ, type OrderStatus } from "@ip/core/order-state";
import { WORK_STAGES, WORK_STAGE_LABEL_UZ, type WorkStage } from "@ip/core/production";
import { api } from "@/lib/api";
import { errMsg, som } from "@/lib/format";
import { useCan, useMe } from "@/components/Shell";

interface Dash {
  ordersByStatus: Partial<Record<OrderStatus, number>>;
  workOrdersByStage: Partial<Record<WorkStage, number>>;
  lowStockItems: number;
  openPurchaseOrders: number;
  overdueTasks: number;
  monthIncomeTiyin?: number;
  monthExpenseTiyin?: number;
}

const ACTIVE: OrderStatus[] = ["PLACED", "MEASUREMENT_SCHEDULED", "MEASURED", "CONTRACT_SIGNED", "DEPOSIT_PAID", "IN_PRODUCTION", "READY", "DELIVERY_SCHEDULED", "DELIVERED", "INSTALLED"];

/** Bosh panel: savdo voronkasi, sex yuklamasi, ombor va moliya bir sahifada */
export default function Dashboard() {
  const me = useMe();
  const can = useCan();
  const [d, setD] = useState<Dash | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!can("dashboard.view")) return;
    api<Dash>("/erp/dashboard").then(setD).catch((e) => setError(errMsg(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!can("dashboard.view"))
    return (
      <>
        <h1>Xush kelibsiz, {me?.name}</h1>
        <p className="muted">Bugungi ishlaringiz — <Link href="/vazifalar">Vazifalarim</Link> bo&apos;limida.</p>
      </>
    );

  const active = d ? ACTIVE.reduce((s, k) => s + (d.ordersByStatus[k] ?? 0), 0) : 0;
  const funnelMax = d ? Math.max(1, ...ORDER_STATUSES.map((s) => d.ordersByStatus[s] ?? 0)) : 1;
  const woTotal = d ? WORK_STAGES.reduce((s, k) => s + (d.workOrdersByStage[k] ?? 0), 0) : 0;

  return (
    <>
      <div className="page-head">
        <h1>Bosh panel</h1>
        <span className="muted">{new Date().toLocaleDateString("uz-UZ", { dateStyle: "full" })}</span>
      </div>
      {error && <p className="error">{error}</p>}
      {!d ? <p className="muted">Yuklanmoqda…</p> : (
        <>
          <div className="kpis">
            <Link href="/buyurtmalar" className="kpi hero"><div className="l">Faol buyurtmalar</div><div className="v">{active}</div></Link>
            <Link href="/ishlab-chiqarish" className="kpi"><div className="l">Sexdagi topshiriqlar</div><div className="v">{woTotal}</div></Link>
            <Link href="/ombor?low=1" className={`kpi${d.lowStockItems ? " warn" : ""}`}><div className="l">Kam qolgan mahsulot</div><div className="v">{d.lowStockItems}</div></Link>
            <Link href="/taminot" className="kpi"><div className="l">Kutilayotgan xaridlar</div><div className="v">{d.openPurchaseOrders}</div></Link>
            <Link href="/vazifalar" className={`kpi${d.overdueTasks ? " warn" : ""}`}><div className="l">Muddati o&apos;tgan vazifa</div><div className="v">{d.overdueTasks}</div></Link>
            {d.monthIncomeTiyin !== undefined && (
              <Link href="/moliya" className="kpi"><div className="l">Oy tushumi / xarajati</div><div className="v" style={{ fontSize: 18 }}>{som(d.monthIncomeTiyin)}</div><div className="muted" style={{ fontSize: 13 }}>− {som(d.monthExpenseTiyin)}</div></Link>
            )}
          </div>

          <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))" }}>
            <section className="card">
              <h2>Savdo voronkasi (CRM)</h2>
              {ORDER_STATUSES.filter((s) => s !== "CANCELLED" && s !== "LEAD").map((s) => {
                const n = d.ordersByStatus[s] ?? 0;
                return (
                  <div key={s} style={{ display: "grid", gridTemplateColumns: "150px 1fr 36px", gap: 10, alignItems: "center", margin: "6px 0", fontSize: 13 }}>
                    <span>{ORDER_STATUS_LABEL_UZ[s]}</span>
                    <div className="bar"><i style={{ width: `${(n / funnelMax) * 100}%` }} /></div>
                    <b style={{ textAlign: "right" }}>{n}</b>
                  </div>
                );
              })}
            </section>
            <section className="card">
              <h2>Sex yuklamasi (ERP)</h2>
              {WORK_STAGES.filter((s) => s !== "DONE").map((s) => {
                const n = d.workOrdersByStage[s] ?? 0;
                return (
                  <div key={s} style={{ display: "grid", gridTemplateColumns: "150px 1fr 36px", gap: 10, alignItems: "center", margin: "6px 0", fontSize: 13 }}>
                    <span>{WORK_STAGE_LABEL_UZ[s]}</span>
                    <div className="bar"><i style={{ width: `${woTotal ? (n / woTotal) * 100 : 0}%` }} /></div>
                    <b style={{ textAlign: "right" }}>{n}</b>
                  </div>
                );
              })}
              <p className="muted" style={{ fontSize: 13, marginBottom: 0 }}>Avans tushgan buyurtmadagi buyurtma asosida yasaladigan mebellar uchun topshiriq avtomatik ochiladi.</p>
            </section>
          </div>
        </>
      )}
    </>
  );
}
