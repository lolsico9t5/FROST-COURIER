import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { demo } from "./api";
import { SessionProvider } from "./auth/session";
import { ToastProvider } from "./components/Toast";
import { applySavedTheme } from "./lib/theme";
import "@fontsource-variable/figtree";
import "./styles/app.css";
import "./styles/portal.css";

applySavedTheme();

type Saved = { db?: ReturnType<typeof demo.snapshot>; session?: string | null };
type Hot = { ready?: (fn: (d: Saved) => void) => void; snapshot?: (fn: () => Saved) => void; data?: Saved };
const hot = (window as unknown as { claude?: { hot?: Hot } }).claude?.hot;

function start(saved: Saved = {}) {
  demo.restore(saved.db);
  if (saved.session !== undefined) demo.setSession(saved.session);
  hot?.snapshot?.(() => ({ db: demo.snapshot(), session: demo.sessionId() }));
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <ToastProvider>
        <SessionProvider>
          <App />
        </SessionProvider>
      </ToastProvider>
    </StrictMode>,
  );
}

if (hot?.ready) hot.ready(start);
else start(hot?.data ?? {});
