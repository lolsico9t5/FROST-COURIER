import type { ApprovalStatus, DonationStatus, MatchStatus, NeedPriority, Role } from "../api";
import { DONATION_LABEL, MATCH_LABEL, PRIORITY_LABEL, ROLE_LABEL } from "../api";
import { Icon } from "./Icon";

const DONATION_TONE: Record<DonationStatus, string> = {
  PENDING: "gray",
  MATCHED: "blue",
  PICKUP_SCHEDULED: "blue",
  IN_TRANSIT: "blue",
  COMPLETED: "green",
  CANCELLED: "gray",
};

const MATCH_TONE: Record<MatchStatus, string> = {
  PENDING: "orange",
  CONFIRMED: "blue",
  PICKED_UP: "blue",
  DELIVERED: "green",
  COMPLETED: "green",
};

export function DonationPill({ status, small }: { status: DonationStatus; small?: boolean }) {
  return <span className={`pill tone-${DONATION_TONE[status]}${small ? " small" : ""}`}>{DONATION_LABEL[status]}</span>;
}

export function MatchPill({ status, small }: { status: MatchStatus; small?: boolean }) {
  return <span className={`pill tone-${MATCH_TONE[status]}${small ? " small" : ""}`}>{MATCH_LABEL[status]}</span>;
}

export function PriorityPill({ priority, small }: { priority: NeedPriority; small?: boolean }) {
  return <span className={`pill priority-${priority.toLowerCase()} ${priority === "HIGH" ? "tone-orange" : "tone-gray"}${small ? " small" : ""}`}>{PRIORITY_LABEL[priority]}</span>;
}

export function ApprovalPill({ status, small }: { status: ApprovalStatus; small?: boolean }) {
  const tone = status === "APPROVED" ? "green" : status === "PENDING" ? "orange" : "red";
  const label = status === "APPROVED" ? "Approved" : status === "PENDING" ? "Pending" : "Rejected";
  return <span className={`pill tone-${tone}${small ? " small" : ""}`}>{label}</span>;
}

export function RoleBadge({ role }: { role: Role }) {
  return <span className={`role-badge role-${role.toLowerCase()}`}>{ROLE_LABEL[role]}</span>;
}

export function VerifiedBadge({ small }: { small?: boolean }) {
  return (
    <span className={`verified${small ? " small" : ""}`} title="Verified NGO">
      <Icon name="verified" size={small ? 14 : 16} />
      Verified
    </span>
  );
}

export const MATCH_STEPS = ["Matched", "Pickup scheduled", "Picked up", "Handed over"] as const;

export function stepOf(status: MatchStatus) {
  return { PENDING: 0, CONFIRMED: 1, PICKED_UP: 2, DELIVERED: 3, COMPLETED: 3 }[status];
}

export function Steps({ status }: { status: MatchStatus }) {
  const at = stepOf(status);
  return (
    <ol className="steps" aria-label={`Progress: ${MATCH_STEPS[at]}`}>
      {MATCH_STEPS.map((s, i) => (
        <li key={s} className={i < at || status === "DELIVERED" || status === "COMPLETED" ? "done" : i === at ? "current" : ""} aria-current={i === at ? "step" : undefined}>
          <span className="step-dot">{(i < at || (i === at && at === 3)) && <Icon name="check" size={12} />}</span>
          <span className="step-label">{s}</span>
        </li>
      ))}
    </ol>
  );
}
