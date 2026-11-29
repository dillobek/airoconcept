"use client";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { api, ApiError } from "@/lib/api";

/** Faqat sayt ichidagi yo'lga qaytarish (open redirect himoyasi) */
function safeNext(v: string | null): string {
  return v && /^\/[a-zA-Z0-9/_?=&%-]*$/.test(v) && !v.startsWith("//") ? v : "/";
}

function KirishForm() {
  const router = useRouter();
  const sp = useSearchParams();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ticket, setTicket] = useState<string | null>(null);
  const [code, setCode] = useState("");

  async function finish(user?: { mustChangePassword?: boolean }) {
    setPassword("");
    router.replace(user?.mustChangePassword ? "/parol" : safeNext(sp.get("next")));
  }

  async function login(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ twoFactorRequired?: boolean; ticket?: string; user?: { mustChangePassword?: boolean } }>("/auth/staff/login", { method: "POST", body: { username, password } });
      if (r?.twoFactorRequired && r.ticket) setTicket(r.ticket);
      else await finish(r?.user);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Xatolik");
    } finally {
      setBusy(false);
    }
  }

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ user?: { mustChangePassword?: boolean } }>("/auth/staff/2fa", { method: "POST", body: { ticket, code } });
      await finish(r?.user);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Xatolik");
      setCode("");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ minHeight: "100vh", display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(360px, 520px)", background: "var(--surface)" }} className="login">
      <aside style={{ background: "var(--brand)", color: "#fff", display: "flex", flexDirection: "column", justifyContent: "space-between", padding: 40 }}>
        <img src="/logo.png" alt="AIRO concept" width={120} height={120} style={{ borderRadius: 24 }} />
        <div>
          <h2 style={{ fontSize: 34, letterSpacing: -1, margin: "0 0 10px" }}>Buyurtmadan o&apos;rnatishgacha — bitta tizimda</h2>
          <p style={{ opacity: 0.85, maxWidth: 460, lineHeight: 1.5 }}>Savdo, smeta, sex, ombor, ta&apos;minot, kassa va ish haqi. Har bir xodim faqat o&apos;z bo&apos;limini ko&apos;radi.</p>
        </div>
        <small style={{ opacity: 0.7 }}>AIRO concept · ERP · CRM</small>
      </aside>
      <main style={{ display: "flex", flexDirection: "column", justifyContent: "center", padding: "48px 40px" }}>
        <h1 style={{ fontSize: 28 }}>{ticket ? "Tasdiqlash kodi" : "Xodimlar uchun kirish"}</h1>
        {error && <p className="error" role="alert">{error}</p>}
        {!ticket ? (
          <form onSubmit={login} style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            <div className="field">
              <label htmlFor="username">Login</label>
              <input id="username" className="input" autoComplete="username" autoCapitalize="none" value={username} onChange={(e) => setUsername(e.target.value.toLowerCase())} required />
            </div>
            <div className="field">
              <label htmlFor="password">Parol</label>
              <input id="password" className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
            </div>
            <button className="btn btn-primary" style={{ minHeight: 50 }} disabled={busy || username.length < 3 || password.length < 12}>Kirish</button>
            <p className="muted" style={{ fontSize: 13, margin: 0 }}>Parolni unutdingizmi? Rahbarga murojaat qiling — u yangi vaqtinchalik parol beradi. 5 marta noto&apos;g&apos;ri kiritilsa, hisob vaqtincha bloklanadi.</p>
          </form>
        ) : (
          <form onSubmit={verify} style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            <p className="muted" style={{ margin: 0 }}>Telegram botga 6 xonali kod yuborildi. Kod 3 daqiqa amal qiladi.</p>
            <input className="input" style={{ fontSize: 26, letterSpacing: 10, textAlign: "center", height: 60 }} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} aria-label="Kod" autoFocus />
            <button className="btn btn-primary" style={{ minHeight: 50 }} disabled={busy || code.length !== 6}>Tasdiqlash</button>
            <button type="button" className="btn btn-ghost" onClick={() => { setTicket(null); setCode(""); setPassword(""); }}>Orqaga</button>
          </form>
        )}
      </main>
    </div>
  );
}

export default function Kirish() {
  return (
    <Suspense fallback={null}>
      <KirishForm />
    </Suspense>
  );
}
