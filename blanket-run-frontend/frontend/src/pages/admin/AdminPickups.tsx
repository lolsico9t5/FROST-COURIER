import { useState } from "react";
import { api, plural } from "../../api";
import { CATEGORY_ICON, Icon } from "../../components/Icon";
import { MatchPill, Steps } from "../../components/status";
import { useToast } from "../../components/Toast";
import { Button, Empty, Page, Segmented, SkeletonRows } from "../../components/ui";
import { ago, dateTime } from "../../lib/format";
import { useAction, useBoard } from "../../lib/useData";
import { joinMatches, shelterName } from "../../lib/views";

type F = "all" | "unassigned" | "moving" | "delivered";

export function AdminPickups() {
  const { data } = useBoard();
  const { busy, run } = useAction();
  const toast = useToast();
  const [f, setF] = useState<F>("all");
  const all = data ? joinMatches(data) : [];
  const rows = all.filter((m) => (f === "unassigned" ? m.match.status === "PENDING" : f === "moving" ? m.match.status === "CONFIRMED" || m.match.status === "PICKED_UP" : f === "delivered" ? m.match.status === "DELIVERED" || m.match.status === "COMPLETED" : true));
  const n = (k: F) => all.filter((m) => (k === "unassigned" ? m.match.status === "PENDING" : k === "moving" ? m.match.status === "CONFIRMED" || m.match.status === "PICKED_UP" : k === "delivered" ? m.match.status === "DELIVERED" || m.match.status === "COMPLETED" : true)).length;

  return (
    <Page title="Pickups" subtitle="Every match from donor to shelter, who is carrying it and where it is now.">
      <div className="section-head row-intro">
        <h2>{rows.length} pickups</h2>
        <Segmented<F>
          label="Filter pickups"
          value={f}
          onChange={setF}
          options={[
            { value: "all", label: `All (${n("all")})` },
            { value: "unassigned", label: `Needs volunteer (${n("unassigned")})` },
            { value: "moving", label: `In progress (${n("moving")})` },
            { value: "delivered", label: `Delivered (${n("delivered")})` },
          ]}
        />
      </div>
      {!data ? (
        <SkeletonRows n={5} />
      ) : rows.length === 0 ? (
        <Empty icon="pickups" title="No pickups here" />
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Items</th>
                <th>From</th>
                <th>To</th>
                <th>Volunteer</th>
                <th>Progress</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {rows.map((m, i) => (
                <tr key={m.match.id} style={{ ["--i" as string]: i }}>
                  <td className="cell-first">
                    <span className="cell-main">
                      <span className="glyph tone-blue-bg small">
                        <Icon name={CATEGORY_ICON[m.donation.category] ?? "stock"} size={16} />
                      </span>
                      <span>
                        <strong>{plural(m.donation.quantity, m.donation.category)}</strong>
                        <small>Matched {ago(m.match.createdAt)}</small>
                      </span>
                    </span>
                  </td>
                  <td data-label="From">
                    {m.donation.donorName}
                    <small className="cell-sub">{m.match.pickupAddress}</small>
                  </td>
                  <td data-label="To">{shelterName(m)}</td>
                  <td data-label="Volunteer">
                    {m.volunteer ? (
                      <>
                        {m.volunteer.name}
                        {m.match.scheduledTime && <small className="cell-sub">{dateTime(m.match.scheduledTime)}</small>}
                      </>
                    ) : (
                      <span className="muted">Not assigned</span>
                    )}
                  </td>
                  <td data-label="Progress" className="cell-steps">
                    <MatchPill status={m.match.status} small />
                    <Steps status={m.match.status} />
                  </td>
                  <td className="cell-actions">
                    {m.match.status === "DELIVERED" && (
                      <Button variant="tinted" className="btn-small" busy={busy === m.match.id} onClick={() => run(m.match.id, () => api.confirmHandover(m.match.id)).then(() => toast.show({ tone: "success", title: "Handover confirmed" }))}>
                        Confirm handover
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Page>
  );
}
