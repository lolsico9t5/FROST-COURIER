import { useMemo, useState } from "react";
import { api, ROLE_LABEL, type ActiveStatus, type ApprovalStatus, type Role, type UserProfile } from "../../api";
import { useSession } from "../../auth/session";
import { SelectField } from "../../components/Field";
import { Icon } from "../../components/Icon";
import { ProofButton, ProofViewer } from "../../components/ProofViewer";
import { ApprovalPill, RoleBadge, VerifiedBadge } from "../../components/status";
import { Sheet } from "../../components/Sheet";
import { useToast } from "../../components/Toast";
import { Button, Empty, Page, SkeletonRows, Switch } from "../../components/ui";
import { date } from "../../lib/format";
import { useLocation } from "../../lib/router";
import { useAction, useData } from "../../lib/useData";

type Confirm = { user: UserProfile; kind: "reject" | "deactivate" | "activate" } | null;

export function UsersApprovals() {
  const { params } = useLocation();
  const { user: me } = useSession();
  const toast = useToast();
  const users = useData(() => api.listUsers());
  const { busy, run } = useAction();
  const [status, setStatus] = useState<"ALL" | ApprovalStatus>((params.get("status") as ApprovalStatus) ?? "ALL");
  const [role, setRole] = useState<"ALL" | Role>((params.get("role") as Role) ?? "ALL");
  const [active, setActive] = useState<"ALL" | ActiveStatus>((params.get("active") as ActiveStatus) ?? "ALL");
  const [q, setQ] = useState("");
  const [details, setDetails] = useState<UserProfile | null>(null);
  const [proof, setProof] = useState<UserProfile | null>(null);
  const [confirm, setConfirm] = useState<Confirm>(null);

  const rows = useMemo(() => {
    const term = q.trim().toLowerCase();
    const order = { PENDING: 0, APPROVED: 1, REJECTED: 2 };
    return (users.data ?? [])
      .filter((u) => status === "ALL" || u.approvalStatus === status)
      .filter((u) => role === "ALL" || u.role === role)
      .filter((u) => active === "ALL" || u.activeStatus === active)
      .filter((u) => !term || [u.name, u.email, u.organizationName].some((s) => s?.toLowerCase().includes(term)))
      .sort((a, b) => order[a.approvalStatus] - order[b.approvalStatus] || b.createdAt.localeCompare(a.createdAt));
  }, [users.data, status, role, active, q]);

  const pending = (users.data ?? []).filter((u) => u.approvalStatus === "PENDING").length;
  const live = details ? users.data?.find((u) => u.userId === details.userId) ?? details : null;

  async function approve(u: UserProfile) {
    const ok = await run("ap" + u.userId, () => api.setApproval(u.userId, "APPROVED").then(() => true));
    if (ok) toast.show({ tone: "success", title: `${u.name} approved`, body: `They can now use Blanket Run as a ${ROLE_LABEL[u.role].toLowerCase()}.` });
  }

  async function doConfirm() {
    if (!confirm) return;
    const { user: u, kind } = confirm;
    const ok = await run(
      "confirm",
      () => (kind === "reject" ? api.setApproval(u.userId, "REJECTED") : api.setActive(u.userId, kind === "deactivate" ? "DEACTIVATED" : "ACTIVE")).then(() => true),
    );
    if (ok) {
      toast.show({
        tone: kind === "activate" ? "success" : "neutral",
        title: kind === "reject" ? `${u.name} rejected` : kind === "deactivate" ? `${u.name} deactivated` : `${u.name} reactivated`,
        body: kind === "deactivate" ? "They can't sign in until you reactivate the account." : undefined,
      });
      setConfirm(null);
    }
  }

  return (
    <Page title="Users & approvals" subtitle={pending ? `${pending} account${pending === 1 ? " is" : "s are"} waiting for a decision.` : "Every account is reviewed. Nothing is waiting."}>
      <div className="filter-bar users-filter">
        <label className="search">
          <Icon name="search" size={18} />
          <input type="search" placeholder="Search by name or email" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search by name or email" />
        </label>
        <SelectField label="Status" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
          <option value="ALL">All</option>
          <option value="PENDING">Pending</option>
          <option value="APPROVED">Approved</option>
          <option value="REJECTED">Rejected</option>
        </SelectField>
        <SelectField label="Role" value={role} onChange={(e) => setRole(e.target.value as typeof role)}>
          <option value="ALL">All</option>
          <option value="DONOR">Donor</option>
          <option value="VOLUNTEER">Volunteer</option>
          <option value="SHELTER">Shelter</option>
          <option value="ADMIN">Admin</option>
        </SelectField>
        <SelectField label="Active status" value={active} onChange={(e) => setActive(e.target.value as typeof active)}>
          <option value="ALL">All</option>
          <option value="ACTIVE">Active</option>
          <option value="DEACTIVATED">Deactivated</option>
        </SelectField>
      </div>

      {!users.data ? (
        <SkeletonRows n={6} />
      ) : rows.length === 0 ? (
        <Empty icon="users" title="No accounts match" body="Try another filter or search." />
      ) : (
        <div className="table-wrap">
          <table className="table users-table">
            <thead>
              <tr>
                <th>Account</th>
                <th>Role</th>
                <th>Details</th>
                <th>Registered</th>
                <th>Status</th>
                <th>Proof</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((u, i) => (
                <tr key={u.userId} style={{ ["--i" as string]: i }} className={u.approvalStatus === "PENDING" ? "row-pending" : ""}>
                  <td className="cell-first">
                    <span className="cell-main">
                      <span className="avatar small">{u.name.split(" ").map((w) => w[0]).slice(0, 2).join("")}</span>
                      <span>
                        <strong>{u.name}</strong>
                        <small>{u.email}</small>
                      </span>
                    </span>
                  </td>
                  <td data-label="Role">
                    <RoleBadge role={u.role} />
                  </td>
                  <td data-label="Details" className="cell-wrap">
                    <button className="link-button" onClick={() => setDetails(u)}>
                      <span className="clamp">
                        {u.organizationName ? `${u.organizationName} · ` : ""}
                        {u.phone ?? "No phone"}
                      </span>
                      <Icon name="chevron" size={14} />
                    </button>
                  </td>
                  <td data-label="Registered" className="cell-muted">{date(u.createdAt)}</td>
                  <td data-label="Status">
                    <span className="status-stack">
                      <ApprovalPill status={u.approvalStatus} small />
                      <span className={`pill small ${u.activeStatus === "ACTIVE" ? "tone-gray" : "tone-red"}`}>{u.activeStatus === "ACTIVE" ? "Active" : "Deactivated"}</span>
                    </span>
                  </td>
                  <td data-label="Proof">
                    <ProofButton proofKey={u.proofKey} onOpen={() => setProof(u)} />
                  </td>
                  <td data-label="Action" className="cell-actions">
                    <span className="action-row">
                      {u.approvalStatus === "PENDING" && (
                        <>
                          <Button variant="filled" className="btn-small" busy={busy === "ap" + u.userId} onClick={() => approve(u)}>
                            Approve
                          </Button>
                          <Button variant="gray" className="btn-small" onClick={() => setConfirm({ user: u, kind: "reject" })}>
                            Reject
                          </Button>
                        </>
                      )}
                      {u.approvalStatus === "REJECTED" && (
                        <Button variant="plain" className="btn-small" busy={busy === "ap" + u.userId} onClick={() => approve(u)}>
                          Approve instead
                        </Button>
                      )}
                      {u.userId !== me?.userId && (
                        <Switch label={u.activeStatus === "ACTIVE" ? `Deactivate ${u.name}` : `Reactivate ${u.name}`} checked={u.activeStatus === "ACTIVE"} onChange={(v) => setConfirm({ user: u, kind: v ? "activate" : "deactivate" })} />
                      )}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Sheet open={!!live} onClose={() => setDetails(null)} title={live?.name ?? ""} subtitle={live ? `${ROLE_LABEL[live.role]} · registered ${date(live.createdAt)}` : undefined}>
        {live && (
          <div className="details-sheet">
            <dl className="facts">
              <div>
                <dt>Email</dt>
                <dd>{live.email}</dd>
              </div>
              <div>
                <dt>Phone</dt>
                <dd>{live.phone ?? "—"}</dd>
              </div>
              {live.organizationName && (
                <div>
                  <dt>Organisation</dt>
                  <dd>
                    {live.organizationName} {live.isVerifiedNGO && <VerifiedBadge small />}
                  </dd>
                </div>
              )}
              <div>
                <dt>About</dt>
                <dd>{live.details ?? "Nothing added yet."}</dd>
              </div>
              <div>
                <dt>Status</dt>
                <dd>
                  <ApprovalPill status={live.approvalStatus} small /> {live.activeStatus === "DEACTIVATED" && <span className="pill small tone-red">Deactivated</span>}
                </dd>
              </div>
            </dl>
            {live.role === "SHELTER" && (
              <div className="setting-row">
                <span>
                  <strong>Verified NGO</strong>
                  <small>Shows a verified badge on this shelter's needs in Find NGO.</small>
                </span>
                <Switch
                  label="Verified NGO"
                  checked={!!live.isVerifiedNGO}
                  onChange={(v) => run("ver", () => api.setVerifiedNGO(live.userId, v)).then(() => toast.show({ tone: "success", title: v ? "Marked as verified NGO" : "Verification removed" }))}
                />
              </div>
            )}
            {live.proofKey && (
              <Button variant="gray" onClick={() => setProof(live)}>
                <Icon name="file" size={16} /> Open verification document
              </Button>
            )}
          </div>
        )}
      </Sheet>

      <Sheet
        open={!!confirm}
        onClose={() => setConfirm(null)}
        title={confirm?.kind === "reject" ? `Reject ${confirm.user.name}?` : confirm?.kind === "deactivate" ? `Deactivate ${confirm?.user.name}?` : `Reactivate ${confirm?.user.name}?`}
        footer={
          <>
            <Button variant="gray" onClick={() => setConfirm(null)}>
              Keep as is
            </Button>
            <Button variant={confirm?.kind === "activate" ? "filled" : "danger"} busy={busy === "confirm"} onClick={doConfirm}>
              {confirm?.kind === "reject" ? "Reject" : confirm?.kind === "deactivate" ? "Deactivate" : "Reactivate"}
            </Button>
          </>
        }
      >
        <p className="sheet-text">
          {confirm?.kind === "reject"
            ? "They won't be able to sign in. You can approve them later from this list if you change your mind."
            : confirm?.kind === "deactivate"
              ? "They'll be signed out and can't sign in until you reactivate the account. Their donations, needs and pickups stay as they are."
              : "They'll be able to sign in again straight away."}
        </p>
      </Sheet>

      <ProofViewer proofKey={proof?.proofKey ?? null} who={proof?.organizationName ?? proof?.name} onClose={() => setProof(null)} />
    </Page>
  );
}
