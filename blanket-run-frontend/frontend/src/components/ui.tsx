import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "./Icon";

// ---------- Page: a dashboard heading with optional actions on the right ----------
export function Page({
  title,
  subtitle,
  actions,
  children,
  crumbs,
}: {
  title: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  crumbs?: string[];
}) {
  return (
    <div className="page">
      <header className="page-head">
        <div>
          {crumbs && (
            <nav className="crumbs" aria-label="Breadcrumb">
              <ol>
                {crumbs.map((c, i) => (
                  <li key={c + i} aria-current={i === crumbs.length - 1 ? "page" : undefined}>
                    {c}
                  </li>
                ))}
              </ol>
            </nav>
          )}
          <h1>{title}</h1>
          {subtitle && <p className="page-sub">{subtitle}</p>}
        </div>
        {actions && <div className="page-actions">{actions}</div>}
      </header>
      <div className="page-body">{children}</div>
    </div>
  );
}

// ---------- Stat card: title, icon chip, big number, caption ----------
export function StatCard({
  title,
  icon,
  value,
  unit,
  caption,
  accent,
  onClick,
  i = 0,
}: {
  title: string;
  icon: string;
  value: ReactNode;
  unit?: string;
  caption?: ReactNode;
  accent?: boolean;
  onClick?: () => void;
  i?: number;
}) {
  const body = (
    <>
      <span className="stat-top">
        <span className="stat-title">{title}</span>
        <span className="stat-chip">
          <Icon name={icon} size={18} />
        </span>
      </span>
      <span className="stat-value">
        {value}
        {unit && <small>{unit}</small>}
      </span>
      {caption && <span className="stat-caption">{caption}</span>}
    </>
  );
  const cls = `stat${accent ? " accent" : ""}`;
  const style = { ["--i" as string]: i };
  return onClick ? (
    <button className={cls} style={style} onClick={onClick}>
      {body}
    </button>
  ) : (
    <div className={cls} style={style}>
      {body}
    </div>
  );
}

// ---------- Panel: a card with a heading row ----------
export function Panel({ title, sub, tools, children, className }: { title: string; sub?: ReactNode; tools?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`panel ${className ?? ""}`}>
      <div className="panel-head">
        <div>
          <h2>{title}</h2>
          {sub && <p>{sub}</p>}
        </div>
        {tools}
      </div>
      {children}
    </section>
  );
}

// ---------- Bar chart: one highlighted bar with its value ----------
export function BarChart({ data, hot, unit }: { data: { label: string; value: number }[]; hot?: number; unit?: string }) {
  const max = Math.max(4, ...data.map((d) => d.value));
  const top = Math.ceil(max / 4) * 4;
  const ticks = [top, (top * 3) / 4, top / 2, top / 4, 0];
  const hi = hot ?? data.reduce((m, d, i) => (d.value > data[m].value ? i : m), 0);
  return (
    <div className="chart" role="img" aria-label={data.map((d) => `${d.label}: ${d.value}${unit ? " " + unit : ""}`).join(", ")}>
      <div className="chart-axis" aria-hidden="true">
        {ticks.map((t) => (
          <span key={t}>{t}</span>
        ))}
      </div>
      <div className="chart-plot" aria-hidden="true">
        <div className="chart-grid">
          {ticks.map((t) => (
            <span key={t} />
          ))}
        </div>
        <div className="chart-bars">
          {data.map((d, i) => (
            <div key={d.label + i} className={`chart-col${i === hi ? " hot" : ""}`}>
              <div className="chart-bar-wrap">
                <div className="chart-bar" style={{ height: `${(d.value / top) * 100}%`, ["--i" as string]: i }}>
                  <span className="chart-tip">
                    {d.value}
                    {unit ? ` ${unit}` : ""}
                  </span>
                </div>
              </div>
              <span className="chart-label">{d.label}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ---------- Tick sparkline ----------
export function Ticks({ values }: { values: number[] }) {
  const max = Math.max(1, ...values);
  return (
    <span className="ticks" aria-hidden="true">
      {values.map((v, i) => (
        <span key={i} className={i === values.length - 1 ? "on" : ""} style={{ height: `${Math.max(12, (v / max) * 100)}%`, animationDelay: `${i * 25}ms` }} />
      ))}
    </span>
  );
}

// ---------- Tick meter: a row of thin lines, the first share filled ----------
export function TickMeter({ ratio, count = 34 }: { ratio: number; count?: number }) {
  const on = Math.round(Math.max(0, Math.min(1, ratio)) * count);
  return (
    <span className="tickmeter" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <span key={i} className={i < on ? "on" : ""} style={{ animationDelay: `${i * 12}ms` }} />
      ))}
    </span>
  );
}

// ---------- Mini stat: small card under a chart ----------
export function MiniStat({ title, value, note, figure, ratio, onClick }: { title: string; value: ReactNode; note: ReactNode; figure?: ReactNode; ratio: number; onClick?: () => void }) {
  return (
    <div className="mini">
      <span className="mini-top">
        <span>{title}</span>
        {onClick ? (
          <button className="mini-chip" onClick={onClick} aria-label={`Open ${title}`}>
            <Icon name="arrow-up-right" size={13} />
          </button>
        ) : (
          <span className="mini-chip" aria-hidden="true">
            <Icon name="arrow-up-right" size={13} />
          </span>
        )}
      </span>
      <strong className="mini-value">{value}</strong>
      <span className="mini-note">
        <span>{note}</span>
        {figure !== undefined && <span>{figure}</span>}
      </span>
      <TickMeter ratio={ratio} />
    </div>
  );
}

// ---------- Segmented control with a sliding thumb ----------
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { value: T; label: ReactNode }[];
  onChange: (v: T) => void;
  label: string;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const [thumb, setThumb] = useState<{ x: number; w: number } | null>(null);

  useLayoutEffect(() => {
    const measure = () => {
      const el = wrap.current?.querySelector<HTMLElement>('[aria-checked="true"]');
      if (el) setThumb({ x: el.offsetLeft, w: el.offsetWidth });
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (wrap.current) ro.observe(wrap.current);
    return () => ro.disconnect();
  }, [value, options.length]);

  return (
    <div className="segmented" role="radiogroup" aria-label={label} ref={wrap}>
      {thumb && <span className="segmented-thumb" style={{ transform: `translateX(${thumb.x}px)`, width: thumb.w }} />}
      {options.map((o) => (
        <button
          key={o.value}
          role="radio"
          aria-checked={o.value === value}
          onClick={() => onChange(o.value)}
          onKeyDown={(e) => {
            const i = options.findIndex((x) => x.value === value);
            if (e.key === "ArrowRight") onChange(options[(i + 1) % options.length].value);
            if (e.key === "ArrowLeft") onChange(options[(i - 1 + options.length) % options.length].value);
          }}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ---------- Small pieces ----------
export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button role="switch" aria-checked={checked} aria-label={label} className="switch" onClick={() => onChange(!checked)}>
      <span />
    </button>
  );
}

export function Stepper({ value, onChange, min = 0, max = 999, label }: { value: number; onChange: (v: number) => void; min?: number; max?: number; label: string }) {
  return (
    <div className="stepper" aria-label={label}>
      <button onClick={() => onChange(Math.max(min, value - 1))} disabled={value <= min} aria-label={`Fewer ${label}`}>
        <svg width="14" height="14" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M5 12h14" /></svg>
      </button>
      <input
        inputMode="numeric"
        value={value}
        aria-label={label}
        onChange={(e) => {
          const n = parseInt(e.target.value.replace(/\D/g, "") || "0", 10);
          onChange(Math.min(max, Math.max(min, n)));
        }}
      />
      <button onClick={() => onChange(Math.min(max, value + 1))} disabled={value >= max} aria-label={`More ${label}`}>
        <Icon name="plus" size={14} />
      </button>
    </div>
  );
}

export function Empty({ icon, title, body, action }: { icon: string; title: string; body?: string; action?: ReactNode }) {
  return (
    <div className="empty">
      <span className="empty-icon">
        <Icon name={icon} size={26} />
      </span>
      <h3>{title}</h3>
      {body && <p>{body}</p>}
      {action}
    </div>
  );
}

export function SkeletonRows({ n = 4 }: { n?: number }) {
  return (
    <div className="group">
      {Array.from({ length: n }, (_, i) => (
        <div className="row skeleton" key={i}>
          <span className="sk sk-glyph" />
          <span className="row-main">
            <span className="sk sk-line" style={{ width: `${46 + ((i * 17) % 30)}%` }} />
            <span className="sk sk-line short" />
          </span>
        </div>
      ))}
    </div>
  );
}

export function Spinner() {
  return <span className="spinner" aria-hidden="true" />;
}

export function Button({
  children,
  variant = "tinted",
  busy,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "filled" | "tinted" | "plain" | "danger" | "gray" | "outline"; busy?: boolean }) {
  return (
    <button {...rest} className={`btn btn-${variant} ${rest.className ?? ""}`} disabled={rest.disabled || busy} aria-busy={busy}>
      {busy ? <Spinner /> : children}
    </button>
  );
}
