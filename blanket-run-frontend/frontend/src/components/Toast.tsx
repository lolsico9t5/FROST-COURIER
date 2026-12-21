import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { Icon } from "./Icon";

type Tone = "success" | "warning" | "danger" | "neutral";
interface ToastInput {
  title: string;
  body?: string;
  tone?: Tone;
}
interface ToastItem extends ToastInput {
  id: number;
  leaving?: boolean;
}

const Ctx = createContext<{ show: (t: ToastInput) => void } | null>(null);
const ICON: Record<Tone, string> = { success: "check", warning: "warn", danger: "x", neutral: "bolt" };

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const seq = useRef(0);

  const dismiss = useCallback((id: number) => {
    setItems((xs) => xs.map((x) => (x.id === id ? { ...x, leaving: true } : x)));
    setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), 320);
  }, []);

  const show = useCallback(
    (t: ToastInput) => {
      const id = ++seq.current;
      setItems((xs) => [...xs.slice(-2), { ...t, id }]);
      setTimeout(() => dismiss(id), t.body ? 4200 : 2800);
    },
    [dismiss],
  );

  const value = useMemo(() => ({ show }), [show]);

  return (
    <Ctx.Provider value={value}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((t) => (
          <button
            key={t.id}
            className={`toast tone-${t.tone ?? "neutral"}${t.leaving ? " leaving" : ""}`}
            onClick={() => dismiss(t.id)}
          >
            <span className="toast-icon">
              <Icon name={ICON[t.tone ?? "neutral"]} size={16} />
            </span>
            <span className="toast-text">
              <strong>{t.title}</strong>
              {t.body && <span>{t.body}</span>}
            </span>
          </button>
        ))}
      </div>
    </Ctx.Provider>
  );
}

export function useToast() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useToast outside ToastProvider");
  return c;
}
