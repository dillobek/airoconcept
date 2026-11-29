"use client";

import { useEffect, useRef } from "react";

/** Oddiy modal oyna (dialog elementi) — Esc va fon bosilganda yopiladi */
export function Modal({ open, title, onClose, children }: { open: boolean; title: string; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} onClose={onClose} onClick={(e) => e.target === ref.current && onClose()} aria-label={title}>
      <div className="page-head" style={{ marginBottom: 12 }}>
        <h2 style={{ margin: 0 }}>{title}</h2>
        <button className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Yopish">✕</button>
      </div>
      {open && children}
    </dialog>
  );
}

/** Forma qatori */
export function F({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="field" style={{ marginBottom: 12 }}>
      <span className="flabel">{label}</span>
      {children}
    </label>
  );
}
