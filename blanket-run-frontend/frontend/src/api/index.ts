import { demoApi, demoControls } from "./demo";
import { API_BASE_URL, expressApi } from "./express";
import type { Api } from "./types";

const found = import.meta.glob("../../amplify_outputs.json", { eager: true, import: "default" }) as Record<string, Record<string, unknown>>;
const outputs = Object.values(found)[0] ?? null;

export const LIVE_AVAILABLE = !!outputs && typeof outputs === "object" && "auth" in outputs && "data" in outputs;
export { API_BASE_URL };

const MODE_KEY = "blanketrun.mode";
export type Mode = "demo" | "live" | "express";

function chooseMode(): Mode {
  try {
    const saved = localStorage.getItem(MODE_KEY);
    if (saved === "express") return "express";
    if (saved === "demo") return "demo";
    if (saved === "live" && LIVE_AVAILABLE) return "live";
  } catch {
    /* ignore */
  }
  const envMode = import.meta.env.VITE_DEFAULT_MODE;
  if (envMode === "express") return "express";
  if (envMode === "demo") return "demo";
  return LIVE_AVAILABLE ? "live" : "demo";
}

export const MODE: Mode = chooseMode();

export function switchMode(next: Mode) {
  try {
    localStorage.setItem(MODE_KEY, next);
  } catch {
    /* ignore */
  }
  location.hash = "";
  location.reload();
}

function lazyLive(): Api {
  let ready: Promise<Api> | null = null;
  const load = () => (ready ??= import("./live").then((m) => m.startLive(outputs!)));
  const target = {} as Record<string, unknown>;
  return new Proxy(target, {
    get(_t, prop: string) {
      if (prop === "mode") return "live";
      if (prop === "subscribe") {
        return (fn: () => void) => {
          let off: (() => void) | null = null;
          let cancelled = false;
          load().then((a) => {
            if (!cancelled) off = a.subscribe(fn);
          });
          return () => {
            cancelled = true;
            off?.();
          };
        };
      }
      return async (...args: unknown[]) => {
        const a = (await load()) as unknown as Record<string, (...x: unknown[]) => Promise<unknown>>;
        return a[prop](...args);
      };
    },
  }) as unknown as Api;
}

export const api: Api = MODE === "express" ? expressApi : MODE === "live" ? lazyLive() : demoApi;
export const demo = demoControls;
export * from "./types";
