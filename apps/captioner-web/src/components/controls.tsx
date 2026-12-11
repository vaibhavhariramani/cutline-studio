import type { ReactNode } from "react";

export function Section({ title, children, right }: { title: string; children: ReactNode; right?: ReactNode }) {
  return (
    <section className="border-b border-white/5 px-3 py-3">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-ink-400">{title}</h3>
        {right}
      </div>
      <div className="space-y-2">{children}</div>
    </section>
  );
}

export function Row({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="grid grid-cols-[88px_1fr] items-center gap-2" title={hint}>
      <span className="truncate text-xs text-ink-300">{label}</span>
      <div className="flex min-w-0 items-center gap-2">{children}</div>
    </label>
  );
}

export function Slider({ value, min, max, step, onChange, fmt }: { value: number; min: number; max: number; step: number; onChange: (v: number) => void; fmt?: (v: number) => string }) {
  return (
    <>
      <input type="range" className="min-w-0 flex-1" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <span className="w-10 text-right font-mono text-[11px] tabular-nums text-ink-300">{fmt ? fmt(value) : value}</span>
    </>
  );
}

export function Color({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="flex items-center gap-2">
      <input type="color" value={value.length === 7 ? value : "#ffffff"} onChange={(e) => onChange(e.target.value)} className="h-6 w-8 cursor-pointer rounded border border-white/10 bg-transparent" />
      <span className="font-mono text-[11px] text-ink-400">{value}</span>
    </div>
  );
}

export function Select<T extends string>({ value, options, onChange }: { value: T; options: Array<[T, string]>; onChange: (v: T) => void }) {
  return (
    <select className="min-w-0 flex-1 rounded border border-white/10 bg-ink-800 px-2 py-1 text-xs" value={value} onChange={(e) => onChange(e.target.value as T)}>
      {options.map(([v, l]) => (
        <option key={v} value={v}>
          {l}
        </option>
      ))}
    </select>
  );
}

export function Btn({ children, onClick, primary, disabled, title, small }: { children: ReactNode; onClick?: () => void; primary?: boolean; disabled?: boolean; title?: string; small?: boolean }) {
  return (
    <button
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={`rounded ${small ? "px-2 py-0.5 text-[11px]" : "px-3 py-1.5 text-xs"} font-medium transition disabled:cursor-not-allowed disabled:opacity-40 ${
        primary ? "bg-accent text-black hover:brightness-110" : "bg-white/8 text-ink-300 ring-1 ring-white/10 hover:bg-white/12 hover:text-white"
      }`}
    >
      {children}
    </button>
  );
}

export function Toggle({ label, hint, value, onChange }: { label: string; hint?: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={value}
      onClick={() => onChange(!value)}
      className="flex w-full items-center gap-3 rounded-md border border-white/5 bg-ink-850 px-3 py-2 text-left hover:border-white/10"
    >
      <span className="min-w-0 flex-1">
        <span className="block text-xs font-medium text-white">{label}</span>
        {hint && <span className="block text-[11px] leading-snug text-ink-400">{hint}</span>}
      </span>
      <span className={`relative h-5 w-9 shrink-0 rounded-full transition ${value ? "bg-accent" : "bg-white/15"}`}>
        <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${value ? "left-[18px] bg-black" : "left-0.5"}`} />
      </span>
    </button>
  );
}

export function ProgressBar({ value }: { value: number | null }) {
  return (
    <div className="h-1.5 w-full overflow-hidden rounded bg-white/10">
      {value == null ? (
        <div className="h-full w-1/3 animate-pulse rounded bg-accent/70" />
      ) : (
        <div className="h-full rounded bg-accent transition-[width]" style={{ width: `${Math.round(value * 100)}%` }} />
      )}
    </div>
  );
}
