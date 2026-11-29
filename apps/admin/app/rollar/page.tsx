"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { errMsg } from "@/lib/format";
import { ROLE_LABEL } from "@/components/Shell";

interface Matrix {
  groups: { title: string; items: { key: string; label: string }[] }[];
  roles: { role: string; permissions: string[]; customized: boolean; locked: boolean }[];
}

/** Rollar × huquqlar jadvali. Faqat rahbar o'zgartiradi; har bir o'zgarish audit jurnaliga yoziladi. */
export default function Rollar() {
  const [m, setM] = useState<Matrix | null>(null);
  const [draft, setDraft] = useState<Record<string, Set<string>>>({});
  const [dirty, setDirty] = useState<Set<string>>(new Set());
  const [msg, setMsg] = useState<{ ok?: string; err?: string }>({});

  const load = useCallback(() => {
    api<Matrix>("/access/matrix")
      .then((x) => {
        setM(x);
        setDraft(Object.fromEntries(x.roles.map((r) => [r.role, new Set(r.permissions)])));
        setDirty(new Set());
      })
      .catch((e) => setMsg({ err: errMsg(e) }));
  }, []);
  useEffect(load, [load]);

  function toggle(role: string, key: string) {
    const s = new Set(draft[role]);
    if (s.has(key)) s.delete(key);
    else s.add(key);
    setDraft({ ...draft, [role]: s });
    setDirty(new Set(dirty).add(role));
  }
  async function save() {
    setMsg({});
    try {
      for (const role of dirty) await api(`/access/roles/${role}`, { method: "PUT", body: { permissions: [...(draft[role] ?? [])] } });
      setMsg({ ok: "Saqlandi. Xodimlar keyingi sahifa yangilanishida yangi huquqlar bilan ishlaydi." });
      load();
    } catch (e) {
      setMsg({ err: errMsg(e) });
    }
  }
  async function reset(role: string) {
    if (!confirm(`${ROLE_LABEL[role] ?? role}: standart huquqlarga qaytarilsinmi?`)) return;
    try {
      await api(`/access/roles/${role}/reset`, { method: "PUT", body: {} });
      load();
    } catch (e) {
      setMsg({ err: errMsg(e) });
    }
  }

  if (!m) return <>{msg.err ? <p className="error">{msg.err}</p> : <p className="muted">Yuklanmoqda…</p>}</>;
  const roles = m.roles;

  return (
    <>
      <div className="page-head">
        <h1>Rollar va huquqlar</h1>
        <div className="row">
          {dirty.size > 0 && <span className="badge badge-warn">{dirty.size} ta rol o&apos;zgardi</span>}
          <button className="btn btn-primary btn-sm" disabled={!dirty.size} onClick={save}>Saqlash</button>
          <button className="btn btn-ghost btn-sm" disabled={!dirty.size} onClick={load}>Bekor qilish</button>
        </div>
      </div>
      <p className="muted" style={{ marginTop: -6 }}>Har bir xodimga rol beriladi, rol esa quyidagi huquqlar to&apos;plami. Rahbar huquqlari o&apos;zgarmaydi; &quot;Rollarni boshqarish&quot; faqat rahbarda bo&apos;ladi. Tannarxni ko&apos;rish huquqi bo&apos;lmasa, omborda tannarx va qiymat ustunlari yashiriladi.</p>
      {msg.err && <p className="error" role="alert">{msg.err}</p>}
      {msg.ok && <p className="okmsg" role="status">{msg.ok}</p>}
      <div className="table-wrap">
        <table style={{ minWidth: 980 }}>
          <thead>
            <tr>
              <th style={{ position: "sticky", left: 0, background: "#f4f9f8", minWidth: 260 }}>Huquq</th>
              {roles.map((r) => (
                <th key={r.role} style={{ textAlign: "center", whiteSpace: "nowrap" }}>
                  {ROLE_LABEL[r.role] ?? r.role}
                  {r.customized && !r.locked && (
                    <div><button className="btn btn-sm" style={{ minHeight: 22, padding: "0 6px", fontSize: 11, background: "transparent", color: "var(--brand-700)" }} onClick={() => reset(r.role)}>standart</button></div>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {m.groups.map((g) => (
              <Group key={g.title} g={g} roles={roles} draft={draft} toggle={toggle} />
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function Group({ g, roles, draft, toggle }: { g: Matrix["groups"][number]; roles: Matrix["roles"]; draft: Record<string, Set<string>>; toggle: (r: string, k: string) => void }) {
  return (
    <>
      <tr><td colSpan={roles.length + 1} style={{ background: "var(--brand-50)", fontWeight: 800, color: "var(--brand-900)" }}>{g.title}</td></tr>
      {g.items.map((p) => (
        <tr key={p.key}>
          <td style={{ position: "sticky", left: 0, background: "#fff" }}>{p.label}<div className="muted" style={{ fontSize: 11 }}><code>{p.key}</code></div></td>
          {roles.map((r) => {
            const fixed = r.locked || p.key === "roles.manage";
            const on = r.locked || (draft[r.role]?.has(p.key) ?? false);
            return (
              <td key={r.role} style={{ textAlign: "center" }}>
                <input type="checkbox" checked={on && (r.locked || p.key !== "roles.manage")} disabled={fixed} onChange={() => toggle(r.role, p.key)} aria-label={`${r.role}: ${p.label}`} style={{ width: 18, height: 18, accentColor: "var(--brand)" }} />
              </td>
            );
          })}
        </tr>
      ))}
    </>
  );
}
