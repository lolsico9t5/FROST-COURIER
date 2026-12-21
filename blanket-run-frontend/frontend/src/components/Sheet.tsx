import { useEffect, useRef, useState, type ReactNode, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./Icon";

// A bottom sheet on phones, a centred panel on wider screens.
// Drag the grabber down to dismiss; Esc or the backdrop also close it.
export function Sheet({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  shake,
  ariaLabel,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: ReactNode;
  footer?: ReactNode;
  shake?: number; // change the number to play the "no" shake
  ariaLabel?: string; // when the sheet has no visible title
}) {
  const [mounted, setMounted] = useState(open);
  const [closing, setClosing] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; dy: number } | null>(null);
  const lastFocus = useRef<Element | null>(null);

  useEffect(() => {
    if (open) {
      lastFocus.current = document.activeElement;
      setMounted(true);
      setClosing(false);
    } else if (mounted) {
      setClosing(true);
      const t = setTimeout(() => {
        setMounted(false);
        setClosing(false);
        (lastFocus.current as HTMLElement | null)?.focus?.();
      }, 280);
      return () => clearTimeout(t);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!mounted || closing) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", onKey);
    requestAnimationFrame(() => panel.current?.querySelector<HTMLElement>("[data-autofocus], button, input, select")?.focus());
    return () => removeEventListener("keydown", onKey);
  }, [mounted, closing, onClose]);

  useEffect(() => {
    if (!shake || !panel.current) return;
    const el = panel.current;
    el.classList.remove("shake");
    void el.offsetWidth;
    el.classList.add("shake");
  }, [shake]);

  if (!mounted) return null;

  const onDown = (e: PointerEvent) => {
    drag.current = { y: e.clientY, dy: 0 };
    (e.target as Element).setPointerCapture(e.pointerId);
    panel.current?.classList.add("dragging");
  };
  const onMove = (e: PointerEvent) => {
    if (!drag.current || !panel.current) return;
    const dy = Math.max(0, e.clientY - drag.current.y);
    // rubber-band a little so it feels physical
    drag.current.dy = dy;
    panel.current.style.transform = `translateY(${dy < 200 ? dy : 200 + (dy - 200) * 0.3}px)`;
  };
  const onUp = () => {
    if (!drag.current || !panel.current) return;
    const { dy } = drag.current;
    drag.current = null;
    panel.current.classList.remove("dragging");
    panel.current.style.transform = "";
    if (dy > 110) onClose();
  };

  return createPortal(
    <div className={`sheet-root${closing ? " closing" : ""}`}>
      <div className="sheet-backdrop" onClick={onClose} />
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title || ariaLabel} ref={panel}>
        <div className="sheet-grab" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
          <span />
        </div>
        <header className="sheet-head">
          <div>
            {title && <h2>{title}</h2>}
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <Icon name="x" size={16} />
          </button>
        </header>
        <div className="sheet-body">{children}</div>
        {footer && <footer className="sheet-foot">{footer}</footer>}
      </div>
    </div>,
    document.body
  );
}
