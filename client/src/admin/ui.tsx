import type { ComponentChildren } from 'preact';
import { useEffect, useId, useRef, useState } from 'preact/hooks';

export function messageOf(error: unknown) {
  return error instanceof Error && error.message ? error.message : '操作未完成，请重试。';
}

export function integer(text: string, min: number, max: number): number | null {
  const digits = text.trim();
  const value = Number(digits);
  return /^\d+$/.test(digits) && Number.isSafeInteger(value) && value >= min && value <= max ? value : null;
}

export function singleLine(text: string, max: number): string | null {
  const value = text.trim().normalize('NFC');
  return [...value].length <= max && !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(text) ? value : null;
}

export const numberText = new Intl.NumberFormat('zh-CN').format;
const dateTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

export function When({ at }: { at: number }) {
  const date = new Date(at);
  return Number.isFinite(date.getTime()) ? <time dateTime={date.toISOString()}>{dateTime.format(date)}</time> : <>—</>;
}

export function labelFor(value: string, labels: Record<string, string>) {
  return Object.hasOwn(labels, value) ? labels[value] : value || '—';
}

export function Notice({ tone = 'info', children }: { tone?: 'info' | 'success' | 'error'; children: ComponentChildren }) {
  return <p class={`notice notice--${tone}`} role={tone === 'error' ? 'alert' : 'status'}>{children}</p>;
}

export function Table({ title, compact = false, columns, children }: {
  title: string; compact?: boolean; columns: string[]; children: ComponentChildren;
}) {
  return <div class={`table-wrap${compact ? ' table-wrap--compact' : ''}`} tabIndex={0} role="region" aria-label={title}>
    <table>
      <caption class="sr-only">{title}</caption>
      <thead><tr>{columns.map(column => <th key={column} scope="col">{column}</th>)}</tr></thead>
      <tbody>{children}</tbody>
    </table>
  </div>;
}

export function PageHeading({ title, children }: { title: string; children: ComponentChildren }) {
  return <header class="page-heading"><h1>{title}</h1><p>{children}</p></header>;
}

export function Confirm({ title, children, busy, confirmText, onConfirm, backText, onBack, danger = false }: {
  title: string; children: ComponentChildren; busy: boolean; confirmText: string; onConfirm: () => void;
  backText: string; onBack: () => void; danger?: boolean;
}) {
  const id = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  return <section class="review" aria-labelledby={id}>
    <h3 id={id} ref={heading} tabIndex={-1}>{title}</h3>
    {children}
    <div class="actions">
      <button type="button" class={danger ? 'danger' : 'primary'} disabled={busy} onClick={onConfirm}>
        {busy ? '正在提交…' : confirmText}
      </button>
      <button type="button" disabled={busy} onClick={onBack}>{backText}</button>
    </div>
  </section>;
}

export type Mutation = { busy: boolean; run: (operation: () => Promise<void>) => Promise<void> };

// The ref also guards two events arriving before the disabled controls are rendered.
export function useMutation(): Mutation {
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  return {
    busy,
    async run(operation) {
      if (inFlight.current) return;
      inFlight.current = true;
      setBusy(true);
      try { await operation(); }
      finally { inFlight.current = false; setBusy(false); }
    },
  };
}

export function useRead<T>(query: (signal: AbortSignal) => Promise<T>) {
  const [version, setVersion] = useState(0);
  const [settled, setSettled] = useState<{ query: typeof query; version: number; data?: T; error?: string }>();
  const current = settled?.query === query ? settled : undefined;
  const loading = current?.version !== version;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void query(signal).then(
      data => { if (!signal.aborted) setSettled({ query, version, data }); },
      error => {
        if (!signal.aborted) setSettled(previous => ({ query, version, error: messageOf(error),
          data: previous?.query === query ? previous.data : undefined }));
      },
    );
    return () => controller.abort();
  }, [query, version]);

  return {
    data: current?.data, loading, error: loading ? undefined : current?.error,
    reload: () => setVersion(previous => previous + 1),
    update: (update: (data: T) => T) => setSettled(previous => previous?.query === query && previous.data !== undefined
      ? { ...previous, data: update(previous.data) } : previous),
  };
}
