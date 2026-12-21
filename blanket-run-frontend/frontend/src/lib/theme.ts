import { useCallback, useEffect, useState } from "react";

// Light or dark look. Follows the device until the person picks one, then remembers it.
export type Theme = "light" | "dark";
const KEY = "blanketrun.theme";
const media = window.matchMedia("(prefers-color-scheme: dark)");

function saved(): Theme | null {
  try {
    const v = localStorage.getItem(KEY);
    return v === "light" || v === "dark" ? v : null;
  } catch {
    return null;
  }
}

export const ACCENT: "teal" | "slate" = "teal";

export function applySavedTheme() {
  document.documentElement.dataset.accent = ACCENT;
  const t = saved();
  if (t) document.documentElement.dataset.theme = t;
}

export function useTheme() {
  const [theme, setTheme] = useState<Theme>(() => saved() ?? (media.matches ? "dark" : "light"));

  // Keep following the device while nothing has been picked.
  useEffect(() => {
    const on = () => {
      if (!saved()) setTheme(media.matches ? "dark" : "light");
    };
    media.addEventListener("change", on);
    return () => media.removeEventListener("change", on);
  }, []);

  const toggle = useCallback(() => {
    const next: Theme = theme === "dark" ? "light" : "dark";
    const apply = () => {
      document.documentElement.dataset.theme = next;
      setTheme(next);
    };
    try {
      localStorage.setItem(KEY, next);
    } catch {
      /* storage may be unavailable; the switch still works for this visit */
    }
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown };
    if (doc.startViewTransition && !reduce) doc.startViewTransition(apply);
    else apply();
  }, [theme]);

  return { theme, toggle };
}
