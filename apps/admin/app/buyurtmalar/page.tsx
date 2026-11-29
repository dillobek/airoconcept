"use client";

import Link from "next/link";
import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ORDER_STATUSES, ORDER_STATUS_LABEL_UZ, type OrderStatus } from "@ip/core/order-state";
import { api, type Page } from "@/lib/api";
import { errMsg } from "@/lib/format";
import { Icon } from "@/components/Icon";

interface Row {
  id: string;
  number: number;
  status: OrderStatus;
  address: string;
  updatedAt: string;
  dueAt: string | null;
  client: { name: string; phone?: string };
  manager: { name: string } | null;
  measurer: { name: string } | null;
}

/** Buyurtmalar: kanban (holat bo'yicha ustunlar) yoki filtr/qidiruv natijasi ro'yxati */
function Orders() {
  const sp = useSearchParams();
  const router = useRouter();
  const holat = sp.get("holat");
  const status = holat && (ORDER_STATUSES as readonly string[]).includes(holat) ? (holat as OrderStatus) : null;
  const query = sp.get("q") ?? "";
  const [q, setQ] = useState(query);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setRows(null);
    const p = new URLSearchParams({ pageSize: "100" });
    if (status) p.set("status", status);
    if (query) p.set("q", query);
    api<Page<Row>>(`/orders?${p}`)
      .then((r) => setRows(r.items))
      .catch((e) => setError(errMsg(e)));
  }, [status, query]);

  const list = !!status || !!query;
  const cols = ORDER_STATUSES.filter((s) => s !== "LEAD");
  const title = status === "PLACED" ? "Lidlar" : status ? ORDER_STATUS_LABEL_UZ[status] : query ? `Qidiruv: “${query}”` : "Buyurtmalar";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div className="page-head" style={{ marginBottom: 0 }}>
        <h1>{title}</h1>
        <form role="search" onSubmit={(e) => { e.preventDefault(); router.push(q.trim() ? `/buyurtmalar?q=${encodeURIComponent(q.trim())}` : "/buyurtmalar"); }} style={{ display: "flex", gap: 8 }}>
          <label style={{ display: "flex", alignItems: "center", gap: 8, height: 44, padding: "0 12px", background: "#fff", border: "1px solid var(--line)", borderRadius: 12 }}>
            <Icon name="search" style={{ color: "var(--muted)" }} />
            <input aria-label="Qidirish" placeholder="№, mijoz, telefon, manzil" value={q} onChange={(e) => setQ(e.target.value)} style={{ border: 0, outline: 0, font: "inherit", fontSize: 14, width: 200, background: "transparent" }} />
          </label>
          {list && <Link href="/buyurtmalar" className="btn btn-ghost">Kanban</Link>}
        </form>
      </div>
      {error && <p className="error">{error}</p>}
      {!rows ? <p className="muted">Yuklanmoqda…</p> : list ? (
        rows.length === 0 ? <p className="empty">Hech narsa topilmadi.</p> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>№</th><th>Mijoz</th><th>Manzil</th><th>Holat</th><th>Menejer</th><th>Muddat</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td><Link href={`/buyurtmalar/${r.id}`}><b>#{r.number}</b></Link></td>
                    <td>{r.client.name}{r.client.phone && <div className="muted" style={{ fontSize: 12 }}>{r.client.phone}</div>}</td>
                    <td className="muted">{r.address}</td>
                    <td><span className="pill">{ORDER_STATUS_LABEL_UZ[r.status]}</span></td>
                    <td>{r.manager?.name ?? <span style={{ color: "var(--warn)" }}>tayinlanmagan</span>}</td>
                    <td className="muted">{r.dueAt ? new Date(r.dueAt).toLocaleDateString("uz-UZ") : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : (
        <div className="kanban">
          {cols.map((s) => {
            const items = rows.filter((r) => r.status === s);
            return (
              <section key={s} className="col" aria-label={ORDER_STATUS_LABEL_UZ[s]}>
                <strong>{ORDER_STATUS_LABEL_UZ[s]} <span className="muted">({items.length})</span></strong>
                {items.map((r) => (
                  <Link key={r.id} href={`/buyurtmalar/${r.id}`} className="card" style={{ textDecoration: "none", color: "var(--ink)", padding: 12, borderRadius: 14 }}>
                    <strong>#{r.number} · {r.client.name}</strong>
                    <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>{r.address}</div>
                    <div style={{ fontSize: 12, marginTop: 6 }}>
                      {r.manager ? `Menejer: ${r.manager.name}` : <span style={{ color: "var(--warn)" }}>Menejer tayinlanmagan</span>}
                    </div>
                  </Link>
                ))}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function Page() {
  return <Suspense fallback={null}><Orders /></Suspense>;
}
