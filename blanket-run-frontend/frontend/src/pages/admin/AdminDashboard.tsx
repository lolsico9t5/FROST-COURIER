import { api, ROLE_LABEL } from "../../api";
import { ApprovalPill, RoleBadge } from "../../components/status";
import { BarChart, Page, Panel, SkeletonRows, StatCard } from "../../components/ui";
import { date, time } from "../../lib/format";
import { href, navigate } from "../../lib/router";
import { useBoard, useData } from "../../lib/useData";

export function AdminDashboard() {
  const board = useBoard();
  const signIns = useData(() => api.listSignIns());
  const activity = useData(() => api.listActivity());
  const b = board.data;
  const people = b?.people ?? [];

  const count = (fn: (p: (typeof people)[number]) => boolean) => (b ? people.filter(fn).length : "–");
  const pendingOf = (role: string) => count((p) => p.role === role && p.approvalStatus === "PENDING");
  const deliveries = b ? b.matches.filter((m) => m.status === "DELIVERED" || m.status === "COMPLETED").length : "–";
  const activeMatches = b ? b.matches.filter((m) => m.status !== "DELIVERED" && m.status !== "COMPLETED").length : "–";

  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - (6 - i));
    return d;
  });
  const week = days.map((d, i) => {
    const end = new Date(d);
    end.setDate(end.getDate() + 1);
    const value = (b?.matches ?? [])
      .filter((m) => m.status === "DELIVERED" || m.status === "COMPLETED")
      .map((m) => ({ m, when: new Date(m.completedAt ?? m.scheduledTime ?? m.createdAt ?? 0) }))
      .filter(({ when }) => when >= d && when < end)
      .reduce((s, { m }) => s + (b?.donations.find((x) => x.id === m.donationId)?.quantity ?? 0), 0);
    return { label: i === 6 ? "Today" : d.toLocaleDateString(undefined, { weekday: "short" }), value };
  });

  const registrations = [...people].sort((x, y) => y.createdAt.localeCompare(x.createdAt)).slice(0, 6);
  const go = (role: string) => () => navigate("admin-users", { status: "PENDING", role });

  return (
    <Page title="Admin dashboard" subtitle="Platform health, accounts waiting for you, and what's happening right now.">
      <div className="kpi-group">
        <h2 className="kpi-title">Platform scale</h2>
        <div className="stats five">
          <StatCard i={0} title="Donors" icon="gift" value={count((p) => p.role === "DONOR")} onClick={() => navigate("admin-users", { role: "DONOR" })} />
          <StatCard i={1} title="Total donations" icon="stock" value={b ? b.donations.length : "–"} onClick={() => navigate("admin-donations")} />
          <StatCard i={2} title="Shelters" icon="shelter" value={count((p) => p.role === "SHELTER")} onClick={() => navigate("admin-users", { role: "SHELTER" })} />
          <StatCard i={3} title="Deliveries" icon="delivered" value={deliveries} onClick={() => navigate("admin-pickups")} />
          <StatCard i={4} title="Volunteers" icon="pickups" value={count((p) => p.role === "VOLUNTEER")} onClick={() => navigate("admin-users", { role: "VOLUNTEER" })} />
        </div>
      </div>
      <div className="kpi-group">
        <h2 className="kpi-title">Pending governance</h2>
        <div className="stats five">
          <StatCard i={5} title="Pending donor approvals" icon="hourglass" value={pendingOf("DONOR")} onClick={go("DONOR")} />
          <StatCard i={6} title="Pending shelter approvals" icon="hourglass" value={pendingOf("SHELTER")} onClick={go("SHELTER")} />
          <StatCard i={7} title="Pending volunteer approvals" icon="hourglass" value={pendingOf("VOLUNTEER")} onClick={go("VOLUNTEER")} />
          <StatCard i={8} title="Active matches" icon="route" value={activeMatches} onClick={() => navigate("admin-pickups")} />
          <StatCard i={9} title="Deactivated accounts" icon="ban" value={count((p) => p.activeStatus === "DEACTIVATED")} onClick={() => navigate("admin-users", { active: "DEACTIVATED" })} />
        </div>
      </div>

      <div className="dash">
        <Panel title="Items delivered this week" sub="Counted when a volunteer hands them over">
          {b ? <BarChart data={week} unit="items" /> : <SkeletonRows n={3} />}
        </Panel>
        <Panel title="Recent sign-in events" tools={<span className="muted small-text">Last {Math.min(8, signIns.data?.length ?? 0)}</span>}>
          {!signIns.data ? (
            <SkeletonRows n={4} />
          ) : (
            <div className="table-wrap flat">
              <table className="table compact">
                <thead>
                  <tr>
                    <th>Email</th>
                    <th>Account type</th>
                    <th>Status</th>
                    <th>Time</th>
                  </tr>
                </thead>
                <tbody>
                  {signIns.data.slice(0, 8).map((s) => (
                    <tr key={s.id}>
                      <td className="cell-first cell-wrap">{s.email}</td>
                      <td data-label="Account type" className="cell-muted">{s.accountType}</td>
                      <td data-label="Status">
                        <span className={`pill small tone-${s.status === "SUCCESS" ? "green" : "red"}`}>{s.status === "SUCCESS" ? "Success" : "Failed"}</span>
                      </td>
                      <td data-label="Time" className="cell-muted">
                        {date(s.timestamp)}, {time(s.timestamp)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      </div>

      <div className="dash equal">
        <Panel title="Recent registrations" tools={<a className="link small-link" href={href("admin-users")}>Users & approvals</a>}>
          {!b ? (
            <SkeletonRows n={5} />
          ) : (
            <div className="table-wrap flat">
              <table className="table compact">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Email</th>
                    <th>Role</th>
                    <th>Status</th>
                    <th>Date</th>
                  </tr>
                </thead>
                <tbody>
                  {registrations.map((p) => (
                    <tr key={p.userId}>
                      <td className="cell-first">
                        <strong>{p.role === "SHELTER" ? p.organizationName ?? p.name : p.name}</strong>
                      </td>
                      <td data-label="Email" className="cell-muted cell-wrap">{p.email}</td>
                      <td data-label="Role">
                        <RoleBadge role={p.role} />
                      </td>
                      <td data-label="Status">{p.activeStatus === "DEACTIVATED" ? <span className="pill small tone-gray">Deactivated</span> : <ApprovalPill status={p.approvalStatus} small />}</td>
                      <td data-label="Date" className="cell-muted">{date(p.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
        <Panel title="Recent platform activity">
          {!activity.data ? (
            <SkeletonRows n={5} />
          ) : (
            <div className="table-wrap flat">
              <table className="table compact">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Activity</th>
                    <th>Date</th>
                    <th>Time</th>
                  </tr>
                </thead>
                <tbody>
                  {activity.data.slice(0, 8).map((a) => (
                    <tr key={a.id}>
                      <td className="cell-first">
                        <strong>{a.actorName}</strong>
                        {a.actorRole && <small>{ROLE_LABEL[a.actorRole as keyof typeof ROLE_LABEL] ?? a.actorRole}</small>}
                      </td>
                      <td data-label="Activity" className="cell-wrap">{a.activity}</td>
                      <td data-label="Date" className="cell-muted">{date(a.timestamp)}</td>
                      <td data-label="Time" className="cell-muted">{time(a.timestamp)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      </div>
    </Page>
  );
}
