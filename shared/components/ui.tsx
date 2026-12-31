'use client';

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { FLOORS, stageOf } from '@/shared/stages';

/** The building blocks every page shares. Styles live in shared/styles/elevatr.css. */

export function Alert({ kind = 'error', children }: { kind?: 'error' | 'success' | 'warning' | 'info'; children: React.ReactNode }) {
  return <div className={`alert alert-${kind}`} role={kind === 'error' ? 'alert' : 'status'}>{children}</div>;
}

export function Loading({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="loading" role="status">
      <span aria-hidden="true"><i /><i /><i /></span>
      <span>{label}</span>
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: React.ReactNode }) {
  return <div className="empty"><h3>{title}</h3>{children}</div>;
}

/** A single-message page: not found, load failures, finished steps. */
export function Notice({ title, children, action }: { title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="narrow stack">
      <h1>{title}</h1>
      {children}
      {action && <div className="row">{action}</div>}
    </div>
  );
}

/** Rising bars showing which floor a candidate has reached. */
export function Lift({ status }: { status: string }) {
  const { floor, label } = stageOf(status);
  return (
    <span className="lift" data-stopped={status === 'rejected' ? '' : undefined}>
      <span className="lift-bars" aria-hidden="true">
        {FLOORS.map((name, index) => (
          <i key={name} data-on={index + 1 <= floor ? '' : undefined} data-here={index + 1 === floor ? '' : undefined} />
        ))}
      </span>
      <span className="lift-label">{label}</span>
    </span>
  );
}

export function Dialog({ title, subtitle, onClose, side, children }: {
  title: string;
  subtitle?: React.ReactNode;
  onClose: () => void;
  /** Opens as a full-height sheet on the right, for longer content. */
  side?: boolean;
  children: React.ReactNode;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);

  // Closes on Escape, keeps focus inside the dialog, and returns focus when it closes.
  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      // With dialogs stacked, only the one on top responds.
      const open = document.querySelectorAll('[role="dialog"]');
      if (open[open.length - 1] !== dialogRef.current) return;
      if (event.key === 'Escape') closeRef.current();
      if (event.key !== 'Tab' || !dialogRef.current) return;
      const focusable = dialogRef.current.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), select, textarea, iframe');
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      previouslyFocused?.focus?.();
    };
  }, []);

  return (
    <div className="scrim" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div ref={dialogRef} className={`dialog ${side ? 'dialog-side' : ''}`} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}>
        <div className="dialog-head">
          <div>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><X size={20} aria-hidden="true" /></button>
        </div>
        <div className="dialog-body">{children}</div>
      </div>
    </div>
  );
}

export function Confirm({ title, children, action, danger, busy, onConfirm, onCancel }: {
  title: string;
  children: React.ReactNode;
  action: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Dialog title={title} onClose={onCancel}>
      {children}
      <div className="dialog-foot">
        <button type="button" className="btn btn-2" onClick={onCancel} disabled={busy}>Keep as is</button>
        <button type="button" className={`btn ${danger ? 'btn-bad' : ''}`} onClick={onConfirm} disabled={busy}>{action}</button>
      </div>
    </Dialog>
  );
}

type Toast = { id: number; kind: 'success' | 'error'; message: string };
type ShowToast = (kind: Toast['kind'], message: string) => void;

const ToastContext = createContext<ShowToast | null>(null);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);

  const show = useCallback<ShowToast>((kind, message) => {
    const id = nextId.current++;
    setToasts((current) => [...current, { id, kind, message }]);
    window.setTimeout(() => setToasts((current) => current.filter((toast) => toast.id !== id)), 6000);
  }, []);

  return (
    <ToastContext.Provider value={show}>
      {children}
      <div className="toasts" aria-live="polite">
        {toasts.map((toast) => <div key={toast.id} className={`toast toast-${toast.kind}`}>{toast.message}</div>)}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const context = useContext(ToastContext);
  if (!context) throw new Error('useToast must be used within ToastProvider');
  return context;
}

export class RequestError extends Error {
  constructor(message: string, public status: number, public details?: Record<string, unknown>) {
    super(message);
  }
}

/** Fetches JSON and throws the server's message on failure, so callers handle one error path. */
export async function fetchJson<T = unknown>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch {
    throw new RequestError("We couldn't reach the server. Check your connection and try again.", 0);
  }
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new RequestError(payload?.message || 'Something went wrong. Please try again.', response.status, payload?.details);
  return payload?.data as T;
}

export function sendJson<T = unknown>(url: string, method: string, body?: unknown): Promise<T> {
  return fetchJson<T>(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) });
}

export function errorText(error: unknown, fallback = 'Something went wrong. Please try again.') {
  return error instanceof Error ? error.message : fallback;
}
