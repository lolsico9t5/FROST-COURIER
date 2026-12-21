import { useState } from "react";
import { api, onTheWay, plural, remaining, type ShelterNeed } from "../../api";
import { CATEGORY_ICON, Icon } from "../../components/Icon";
import { NeedEditor } from "../../components/NeedEditor";
import { PriorityPill, VerifiedBadge } from "../../components/status";
import { useToast } from "../../components/Toast";
import { Button, Empty, Page, Segmented, SkeletonRows } from "../../components/ui";
import { ago } from "../../lib/format";
import { useAction, useBoard } from "../../lib/useData";
import { byPriority } from "../../lib/views";

type F = "open" | "high" | "done" | "all";

export function AdminNeeds() {
  const { data, error, reload } = useBoard();
  const { busy, run } = useAction();
  const toast = useToast();
  const [f, setF] = useState<F>("open");
  const [editing, setEditing] = useState<ShelterNeed | null>(null);

  const rows = (data?.needs ?? [])
    .filter((n) => (f === "open" ? n.status === "ACTIVE" : f === "high" ? n.status === "ACTIVE" && n.priority === "HIGH" : f === "done" ? n.status === "FULFILLED" : true))
    .sort(byPriority);
  const shelters = Array.from(new Set(rows.map((n) => n.shelterId)));

  return (
    <Page title="Needs" subtitle="What every shelter has asked for, how much has arrived and what's on the way.">
      <div className="section-head row-intro">
        <h2>
          {rows.length} need{rows.length === 1 ? "" : "s"} across {shelters.length} shelter{shelters.length === 1 ? "" : "s"}
        </h2>
        <Segmented<F>
          label="Filter needs"
          value={f}
          onChange={setF}
          options={[
            { value: "open", label: "Open" },
            { value: "high", label: "High priority" },
            { value: "done", label: "Fulfilled" },
            { value: "all", label: "All" },
          ]}
        />
      </div>
      {error && !data ? (
        <Empty
          icon="alert"
          title="Couldn't load shelter needs"
          body={error.message}
          action={
            <Button variant="tinted" onClick={reload}>
              Retry
            </Button>
          }
        />
      ) : !data ? (
        <SkeletonRows n={5} />
      ) : rows.length === 0 ? (
        <Empty icon="needs" title="No needs here" body="Shelters post needs from their own accounts." />
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Shelter</th>
                <th>Item</th>
                <th>Progress</th>
                <th>Priority</th>
                <th>Posted</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {rows.map((n, i) => {
                const coming = onTheWay(n, data.matches, data.donations);
                return (
                  <tr key={n.id} style={{ ["--i" as string]: i }}>
                    <td className="cell-first">
                      <strong>
                        {n.shelterName} {n.isVerifiedNGO && <VerifiedBadge small />}
                      </strong>
                      <small>{n.locationText}</small>
                    </td>
                    <td data-label="Item">
                      <span className="cell-main">
                        <Icon name={CATEGORY_ICON[n.category] ?? "stock"} size={16} /> {n.category}
                      </span>
                    </td>
                    <td data-label="Progress" className="cell-progress">
                      <span className="progress-top">
                        <span>
                          {n.quantityFulfilled} of {n.quantityNeeded}
                        </span>
                        <span className="muted">{coming ? `${coming} on the way` : remaining(n) ? `${remaining(n)} to go` : "Covered"}</span>
                      </span>
                      <span className="progress stacked">
                        <span style={{ width: `${(n.quantityFulfilled / n.quantityNeeded) * 100}%` }} />
                        <span className="coming" style={{ width: `${Math.min(100 - (n.quantityFulfilled / n.quantityNeeded) * 100, (coming / n.quantityNeeded) * 100)}%` }} />
                      </span>
                    </td>
                    <td data-label="Priority">{n.status === "FULFILLED" ? <span className="pill small tone-green">Fulfilled</span> : <PriorityPill priority={n.priority} small />}</td>
                    <td data-label="Posted" className="cell-muted">{ago(n.createdAt)}</td>
                    <td className="cell-actions">
                      <span className="action-row">
                        <button className="icon-btn" aria-label={`Edit ${n.shelterName} ${n.category}`} onClick={() => setEditing(n)}>
                          <Icon name="pencil" size={16} />
                        </button>
                        <button
                          className="icon-btn danger"
                          aria-label={`Remove ${n.shelterName} ${n.category}`}
                          disabled={busy === "d" + n.id}
                          onClick={() => run("d" + n.id, () => api.deleteNeed(n.id).then(() => toast.show({ tone: "neutral", title: `Removed ${plural(n.quantityNeeded, n.category)} need` })))}
                        >
                          <Icon name="trash" size={16} />
                        </button>
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <NeedEditor open={!!editing} need={editing} onClose={() => setEditing(null)} />
      {busy && <span className="sr-only">Working…</span>}
    </Page>
  );
}
