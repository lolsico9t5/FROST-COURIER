import { useMemo, useState } from "react";
import { api, onTheWay, plural, remaining, type Donation, type DonationStatus } from "../../api";
import { CATEGORY_ICON, Icon } from "../../components/Icon";
import { DonationPill, PriorityPill, VerifiedBadge } from "../../components/status";
import { Sheet } from "../../components/Sheet";
import { useToast } from "../../components/Toast";
import { Button, Empty, Page, Segmented, SkeletonRows, StatCard } from "../../components/ui";
import { ago, date } from "../../lib/format";
import { useAction, useBoard } from "../../lib/useData";
import { byNewest, byPriority } from "../../lib/views";

type F = "pending" | "matched" | "moving" | "done" | "all";
const GROUP: Record<F, DonationStatus[]> = {
  pending: ["PENDING"],
  matched: ["MATCHED"],
  moving: ["PICKUP_SCHEDULED", "IN_TRANSIT"],
  done: ["COMPLETED"],
  all: ["PENDING", "MATCHED", "PICKUP_SCHEDULED", "IN_TRANSIT", "COMPLETED", "CANCELLED"],
};

export function AdminDonations() {
  const { data } = useBoard();
  const toast = useToast();
  const { busy, run } = useAction();
  const [f, setF] = useState<F>("pending");
  const [matching, setMatching] = useState<Donation | null>(null);

  const all = data ? byNewest(data.donations) : [];
  const rows = all.filter((d) => GROUP[f].includes(d.status));
  const count = (k: F) => all.filter((d) => GROUP[k].includes(d.status)).length;
  const items = (k: F) => all.filter((d) => GROUP[k].includes(d.status)).reduce((s, d) => s + d.quantity, 0);

  const options = useMemo(() => {
    if (!data || !matching) return [];
    return data.needs
      .filter((n) => n.status === "ACTIVE" && remaining(n) > 0)
      .sort((a, b) => Number(b.category === matching.category) - Number(a.category === matching.category) || byPriority(a, b));
  }, [data, matching]);

  async function match(needId: string, shelter: string) {
    if (!matching) return;
    const ok = await run("m" + needId, () => api.matchDonation(matching.id, needId).then(() => true));
    if (ok) {
      toast.show({ tone: "success", title: `Matched to ${shelter}`, body: "Volunteers can take the pickup now." });
      setMatching(null);
    }
  }

  return (
    <Page title="Donations" subtitle="Everything donors have listed. Match waiting donations to the shelter that needs them most.">
      <div className="stats">
        <StatCard i={0} title="Waiting for a match" icon="hourglass" value={data ? count("pending") : "–"} caption={`${items("pending")} items`} onClick={() => setF("pending")} />
        <StatCard i={1} title="Need a volunteer" icon="route" value={data ? count("matched") : "–"} caption={`${items("matched")} items`} onClick={() => setF("matched")} />
        <StatCard i={2} title="Being delivered" icon="pickups" value={data ? count("moving") : "–"} caption={`${items("moving")} items`} onClick={() => setF("moving")} />
        <StatCard i={3} title="Handed over" icon="delivered" value={data ? count("done") : "–"} caption={`${items("done")} items`} onClick={() => setF("done")} />
      </div>

      <div className="section-head row-intro">
        <h2>{f === "pending" ? "Waiting for a match" : f === "matched" ? "Matched, waiting for a volunteer" : f === "moving" ? "Being delivered" : f === "done" ? "Handed over" : "All donations"}</h2>
        <Segmented<F>
          label="Filter"
          value={f}
          onChange={setF}
          options={[
            { value: "pending", label: "Unmatched" },
            { value: "matched", label: "Matched" },
            { value: "moving", label: "Moving" },
            { value: "done", label: "Done" },
            { value: "all", label: "All" },
          ]}
        />
      </div>

      {!data ? (
        <SkeletonRows n={5} />
      ) : rows.length === 0 ? (
        <Empty icon="check-circle" title={f === "pending" ? "Every donation is matched" : "Nothing here right now"} body={f === "pending" ? "New donations show up here as soon as donors list them." : undefined} />
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Item</th>
                <th>Donor</th>
                <th>Pickup from</th>
                <th>Listed</th>
                <th>Status</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {rows.map((d, i) => (
                <tr key={d.id} style={{ ["--i" as string]: i }}>
                  <td className="cell-first">
                    <span className="cell-main">
                      <span className="glyph tone-blue-bg small">
                        <Icon name={CATEGORY_ICON[d.category] ?? "stock"} size={16} />
                      </span>
                      <span>
                        <strong>{plural(d.quantity, d.category)}</strong>
                        <small>{d.condition}</small>
                      </span>
                    </span>
                  </td>
                  <td data-label="Donor">{d.donorName}</td>
                  <td data-label="Pickup from" className="cell-muted cell-wrap">{d.addressText}</td>
                  <td data-label="Listed" className="cell-muted">{ago(d.createdAt)}</td>
                  <td data-label="Status">
                    <DonationPill status={d.status} small />
                  </td>
                  <td className="cell-actions">
                    {d.status === "PENDING" && (
                      <Button variant="filled" className="btn-small" onClick={() => setMatching(d)}>
                        Match
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Sheet open={!!matching} onClose={() => setMatching(null)} title={matching ? `Match ${plural(matching.quantity, matching.category)}` : ""} subtitle={matching ? `From ${matching.donorName}, listed ${date(matching.createdAt)}` : undefined}>
        {data && matching && (
          <div className="group inset">
            {options.length === 0 && <p className="muted">No shelter has an open need right now.</p>}
            {options.map((n, i) => {
              const fit = n.category === matching.category;
              const coming = onTheWay(n, data.matches, data.donations);
              return (
                <div className="row" key={n.id}>
                  <span className="glyph tone-blue-bg">
                    <Icon name={CATEGORY_ICON[n.category] ?? "stock"} size={18} />
                  </span>
                  <span className="row-main">
                    <span className="row-title">
                      {n.shelterName} {n.isVerifiedNGO && <VerifiedBadge small />}
                      {i === 0 && fit && <span className="pill small tone-blue">Best match</span>}
                    </span>
                    <span className="row-sub">
                      Needs {plural(remaining(n), n.category)}
                      {coming ? `, ${coming} on the way` : ""} · <PriorityPill priority={n.priority} small />
                    </span>
                    {!fit && <span className="row-sub warn-text">Different item from this donation</span>}
                  </span>
                  <Button variant={fit ? "filled" : "gray"} className="btn-small" busy={busy === "m" + n.id} onClick={() => match(n.id, n.shelterName)}>
                    Match
                  </Button>
                </div>
              );
            })}
          </div>
        )}
      </Sheet>
    </Page>
  );
}
