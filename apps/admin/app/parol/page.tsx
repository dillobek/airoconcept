"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { validatePassword } from "@ip/core/password-policy";
import { api } from "@/lib/api";
import { errMsg } from "@/lib/format";
import { useMe } from "@/components/Shell";

/** Parolni almashtirish. Birinchi kirishda (rahbar bergan vaqtinchalik parol) majburiy. */
export default function Parol() {
  const me = useMe();
  const router = useRouter();
  const [cur, setCur] = useState("");
  const [next, setNext] = useState("");
  const [rep, setRep] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const policyErr = next ? validatePassword(next, { username: me?.username, name: me?.name }).join("; ") || null : null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (next !== rep) return setError("Yangi parollar mos emas");
    if (policyErr) return setError(policyErr);
    setBusy(true);
    try {
      await api("/auth/staff/change-password", { method: "POST", body: { currentPassword: cur, newPassword: next } });
      router.replace("/kirish?next=/");
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ maxWidth: 480 }}>
      <h1>Parolni o&apos;zgartirish</h1>
      {me?.mustChangePassword && <p className="badge badge-warn" style={{ fontSize: 13, padding: "8px 12px" }}>Rahbar bergan vaqtinchalik parol bilan kirdingiz — davom etishdan oldin o&apos;zingizning parolingizni o&apos;rnating.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <form onSubmit={submit} className="card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <div className="field">
          <label htmlFor="cur">Joriy parol</label>
          <input id="cur" className="input" type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} required />
        </div>
        <div className="field">
          <label htmlFor="new">Yangi parol</label>
          <input id="new" className="input" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} required minLength={12} aria-describedby="pw-hint" />
          <small id="pw-hint" className={policyErr ? "" : "muted"} style={{ color: policyErr ? "var(--danger)" : undefined }}>
            {policyErr ?? "Kamida 12 belgi. Ism yoki loginni ishlatmang. Yaxshisi — 3–4 so'zli ibora."}
          </small>
        </div>
        <div className="field">
          <label htmlFor="rep">Yangi parolni takrorlang</label>
          <input id="rep" className="input" type="password" autoComplete="new-password" value={rep} onChange={(e) => setRep(e.target.value)} required />
        </div>
        <button className="btn btn-primary" disabled={busy || !cur || !next || next !== rep || !!policyErr}>Saqlash</button>
        <p className="muted" style={{ fontSize: 13, margin: 0 }}>Saqlangandan keyin barcha qurilmalardagi seanslar yopiladi va qaytadan kirasiz.</p>
      </form>
    </div>
  );
}
