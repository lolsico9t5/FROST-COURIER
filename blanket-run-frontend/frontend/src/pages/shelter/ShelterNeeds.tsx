import { useState } from "react";
import { api, onTheWay, plural, remaining, type ShelterNeed } from "../../api";
import { useSession } from "../../auth/session";
import { CATEGORY_ICON, Icon } from "../../components/Icon";
import { NeedEditor } from "../../components/NeedEditor";
import { PriorityPill, VerifiedBadge } from "../../components/status";
import { useToast } from "../../components/Toast";
import { Button, Empty, Page, SkeletonRows, StatCard } from "../../components/ui";
import { ago } from "../../lib/format";
import { navigate } from "../../lib/router";
import { useAction, useBoard } from "../../lib/useData";
import { byPriority } from "../../lib/views";

export function ShelterNeeds() {
  const { user } = useSession();
  const { data, error, reload } = useBoard();
  const toast = useToast();
  const { busy, run } = useAction();
  const [editing, setEditing] = useState<ShelterNeed | null>(null);
  const [creating, setCreating] = useState(false);

  const mine = (data?.needs ?? []).filter((n) => n.shelterId === user!.userId).sort((a, b) => (a.status === b.status ? byPriority(a, b) : a.status === "ACTIVE" ? -1 : 1));
  const open = mine.filter((n) => n.status === "ACTIVE");
  const coming = data ? open.reduce((s, n) => s + onTheWay(n, data.matches, data.donations), 0) : 0;
  const arrived = data ? data.matches.filter((m) => m.shelterId === user!.userId && m.status === "DELIVERED").length : 0;

  return (
    <Page
      title="Needs"
      subtitle={
        <>
          What {user?.organizationName ?? "your shelter"} is asking for. {user?.isVerifiedNGO && <VerifiedBadge small />}
        </>
      }
      actions={
        <Button variant="filled" onClick={() => setCreating(true)}>
          <Icon name="plus" size={18} /> Post a need
        </Button>
      }
    >
      <div className="stats">
        <StatCard i={0} title="Open needs" icon="needs" value={data ? open.length : "–"} caption={`${open.reduce((s, n) => s + remaining(n), 0)} items still needed`} />
        <StatCard i={1} title="On the way" icon="pickups" value={data ? coming : "–"} unit="items" caption="Matched with donors" onClick={() => navigate("shelter-incoming")} />
        <StatCard i={2} title="Arrived, to confirm" icon="inbox" value={data ? arrived : "–"} caption="Confirm the handover" onClick={() => navigate("shelter-incoming")} />
        <StatCard i={3} title="Received so far" icon="delivered" value={data ? mine.reduce((s, n) => s + n.quantityFulfilled, 0) : "–"} unit="items" />
      </div>

      {error && !data ? (
        <Empty
          icon="alert"
          title="Couldn't load your needs"
          body={error.message}
          action={
            <Button variant="tinted" onClick={reload}>
              Retry
            </Button>
          }
        />
      ) : !data ? (
        <SkeletonRows n={4} />
      ) : mine.length === 0 ? (
        <Empty icon="needs" title="No needs posted yet" body="Post what your residents need and donors will see it in Find NGO." action={<Button variant="filled" onClick={() => setCreating(true)}>Post a need</Button>} />
      ) : (
        <div className="cards">
          {mine.map((n, i) => {
            const c = onTheWay(n, data.matches, data.donations);
            const pct = (n.quantityFulfilled / n.quantityNeeded) * 100;
            return (
              <section className={`card request-card${n.priority === "HIGH" && n.status === "ACTIVE" ? " urgent" : ""}`} key={n.id} style={{ ["--i" as string]: i }}>
                <div className="card-head">
                  <span className="glyph tone-blue-bg">
                    <Icon name={CATEGORY_ICON[n.category] ?? "stock"} size={20} />
                  </span>
                  <div className="row-main">
                    <h3>{n.category}</h3>
                    <p className="muted">Posted {ago(n.createdAt)}</p>
                  </div>
                  {n.status === "FULFILLED" ? <span className="pill small tone-green">Fulfilled</span> : <PriorityPill priority={n.priority} small />}
                </div>
                <div className="progress-top">
                  <span>
                    {n.quantityFulfilled} of {n.quantityNeeded} received
                  </span>
                  <span className="muted">{c ? `${c} on the way` : ""}</span>
                </div>
                <span className="progress stacked">
                  <span style={{ width: `${pct}%` }} />
                  <span className="coming" style={{ width: `${Math.min(100 - pct, (c / n.quantityNeeded) * 100)}%` }} />
                </span>
                <p className="need-meta">{n.status === "FULFILLED" ? "Fully covered." : `Still needed: ${plural(Math.max(0, remaining(n) - c), n.category)}`}</p>
                <div className="card-actions">
                  <Button variant="gray" className="btn-small" onClick={() => setEditing(n)}>
                    <Icon name="pencil" size={15} /> Edit
                  </Button>
                  <Button
                    variant="plain"
                    className="btn-small danger-text"
                    busy={busy === n.id}
                    onClick={() => {
                      if (!window.confirm(`Remove ${n.category} need?`)) return;
                      run(n.id, () => api.deleteNeed(n.id)).then((ok) => {
                        if (ok !== undefined) toast.show({ tone: "neutral", title: "Need removed" });
                      });
                    }}
                  >
                    Remove
                  </Button>
                </div>
              </section>
            );
          })}
        </div>
      )}
      <NeedEditor open={creating || !!editing} need={editing} withLocation onClose={() => { setCreating(false); setEditing(null); }} />
    </Page>
  );
}
