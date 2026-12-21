import { useState } from "react";
import { demo, LIVE_AVAILABLE, switchMode } from "../api";
import { DEMO_PASSWORD, QUICK_ACCOUNTS } from "../api/seed";
import { useSession } from "../auth/session";
import { HOME, navigate } from "../lib/router";
import { Icon } from "./Icon";
import { Sheet } from "./Sheet";
import { useToast } from "./Toast";

const ROLE_ICON = { DONOR: "gift", VOLUNTEER: "pickups", SHELTER: "shelter", ADMIN: "shield" } as const;

export function DemoPanel() {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const toast = useToast();
  const { user, signIn, signOut } = useSession();

  async function become(email: string) {
    setBusy(email);
    try {
      await signOut();
      const u = await signIn(email, DEMO_PASSWORD);
      setOpen(false);
      navigate(HOME[u.role]);
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <button className="demo-fab" onClick={() => setOpen(true)} aria-label="Open demo controls">
        <Icon name="sliders" size={16} />
        <span>Demo</span>
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title="Demo mode" subtitle="Sample data saved in this browser. Nothing is sent anywhere.">
        <p className="sheet-label">Switch role</p>
        <div className="group inset">
          {QUICK_ACCOUNTS.map((a) => (
            <button key={a.email} className="row row-button" onClick={() => become(a.email)} disabled={!!busy} aria-current={user?.email === a.email ? "true" : undefined}>
              <span className="glyph tone-blue-bg">
                <Icon name={ROLE_ICON[a.role]} size={18} />
              </span>
              <span className="row-main">
                <span className="row-title">{a.label}</span>
                <span className="row-sub">{a.who}</span>
              </span>
              {user?.email === a.email ? <span className="pill small tone-blue">Signed in</span> : <Icon name="chevron" size={16} className="chev" />}
            </button>
          ))}
        </div>

        <p className="sheet-label">Data</p>
        <div className="group inset">
          <button
            className="row row-button"
            onClick={() => {
              demo.reset();
              toast.show({ tone: "success", title: "Sample data reset", body: "Every role is back to the starting point." });
              setOpen(false);
            }}
          >
            <span className="glyph tone-gray-bg">
              <Icon name="refresh" size={18} />
            </span>
            <span className="row-main">
              <span className="row-title">Reset sample data</span>
              <span className="row-sub">Undo every change made in this browser</span>
            </span>
          </button>
          <button className="row row-button" disabled={!LIVE_AVAILABLE} onClick={() => switchMode("live")}>
            <span className="glyph tone-gray-bg">
              <Icon name="bolt" size={18} />
            </span>
            <span className="row-main">
              <span className="row-title">Switch to live AWS mode</span>
              <span className="row-sub">{LIVE_AVAILABLE ? "Uses your Amplify backend and real accounts" : "Run npx ampx sandbox first to create amplify_outputs.json"}</span>
            </span>
          </button>
        </div>
        <p className="footnote">Every sample account uses the password {DEMO_PASSWORD}.</p>
      </Sheet>
    </>
  );
}
