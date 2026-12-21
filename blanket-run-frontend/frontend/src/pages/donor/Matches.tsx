import { useState } from "react";
import { plural } from "../../api";
import { useSession } from "../../auth/session";
import { CATEGORY_ICON, Icon } from "../../components/Icon";
import { MapView } from "../../components/Map";
import { MatchPill, Steps, VerifiedBadge } from "../../components/status";
import { Empty, Page, SkeletonRows, StatCard } from "../../components/ui";
import { ago, dateTime } from "../../lib/format";
import { href, useLocation } from "../../lib/router";
import { useBoard } from "../../lib/useData";
import { joinMatches, shelterName, type MatchView } from "../../lib/views";

export function Matches() {
  const { user } = useSession();
  const { params } = useLocation();
  const { data } = useBoard();
  const [open, setOpen] = useState<string | null>(params.get("open"));

  const rows = data ? joinMatches(data).filter((m) => m.match.donorId === user!.userId) : [];
  const completed = rows.filter((m) => m.match.status === "DELIVERED" || m.match.status === "COMPLETED").length;
  const openId = open ?? rows.find((m) => m.match.status !== "COMPLETED")?.match.id ?? null;

  return (
    <Page title="Matches & pickup" subtitle="Every shelter your donations are going to, and where each one is right now.">
      <div className="stats three">
        <StatCard i={0} title="Total matches" icon="route" value={data ? rows.length : "–"} caption="Donations paired with a shelter" />
        <StatCard i={1} title="Completed" icon="delivered" value={data ? completed : "–"} caption="Handed over at the shelter" />
        <StatCard i={2} title="Pending" icon="hourglass" value={data ? rows.length - completed : "–"} caption="Waiting for pickup or on the way" />
      </div>

      {!data ? (
        <SkeletonRows n={4} />
      ) : rows.length === 0 ? (
        <Empty icon="route" title="No matches yet" body="Choose a shelter in Find NGO, or list a donation and we'll match it for you." action={<a className="btn btn-filled" href={href("donor-find")}>Find NGO</a>} />
      ) : (
        <div className="match-list">
          {rows.map((m, i) => (
            <MatchCard key={m.match.id} m={m} i={i} open={openId === m.match.id} onToggle={() => setOpen(openId === m.match.id ? "" : m.match.id)} />
          ))}
        </div>
      )}
    </Page>
  );
}

function MatchCard({ m, i, open, onToggle }: { m: MatchView; i: number; open: boolean; onToggle: () => void }) {
  const points = [
    m.match.lat != null ? { id: "pickup", lat: m.match.lat, lng: m.match.lng!, title: "Pickup", sub: m.match.pickupAddress ?? "", tone: "accent" as const } : null,
    m.need?.lat != null ? { id: "shelter", lat: m.need.lat, lng: m.need.lng!, title: shelterName(m), sub: m.need.locationText ?? "", tone: "dark" as const } : null,
  ].filter(Boolean) as { id: string; lat: number; lng: number; title: string; sub: string; tone: "accent" | "dark" }[];

  return (
    <article className={`match-card${open ? " open" : ""}`} style={{ ["--i" as string]: i }}>
      <button className="match-head" onClick={onToggle} aria-expanded={open}>
        <span className="glyph tone-blue-bg">
          <Icon name={CATEGORY_ICON[m.donation.category] ?? "stock"} size={20} />
        </span>
        <span className="row-main">
          <span className="row-title">
            {plural(m.donation.quantity, m.donation.category)} to {shelterName(m)} {m.need?.isVerifiedNGO && <VerifiedBadge small />}
          </span>
          <span className="row-sub">Matched {ago(m.match.createdAt)}</span>
        </span>
        <MatchPill status={m.match.status} small />
        <Icon name="chevronDown" size={18} className="match-chev" />
      </button>
      <Steps status={m.match.status} />
      {open && (
        <div className="match-body">
          <dl className="facts">
            <div>
              <dt>
                <Icon name="person" size={15} /> Volunteer
              </dt>
              <dd>
                {m.volunteer ? (
                  <>
                    <strong>{m.volunteer.name}</strong>
                    {m.volunteer.phone && m.match.status !== "COMPLETED" && (
                      <a className="link small-link" href={`tel:${m.volunteer.phone.replace(/\s/g, "")}`}>
                        {m.volunteer.phone}
                      </a>
                    )}
                  </>
                ) : (
                  <span className="muted">Not assigned yet. Volunteers near you can see it now.</span>
                )}
              </dd>
            </div>
            <div>
              <dt>
                <Icon name="calendar" size={15} /> Pickup time
              </dt>
              <dd>{m.match.scheduledTime ? dateTime(m.match.scheduledTime) : <span className="muted">The volunteer picks a time with you</span>}</dd>
            </div>
            <div>
              <dt>
                <Icon name="pin" size={15} /> Pickup from
              </dt>
              <dd>{m.match.pickupAddress}</dd>
            </div>
            <div>
              <dt>
                <Icon name="shelter" size={15} /> Going to
              </dt>
              <dd>
                <strong>{shelterName(m)}</strong>
                <span className="muted">{m.need?.locationText}</span>
              </dd>
            </div>
          </dl>
          {m.match.status === "COMPLETED" && (
            <div className="callout tone-green">
              <Icon name="check-circle" size={20} />
              <div>
                <strong>{shelterName(m)} confirmed they received it.</strong>
                <p>Handed over {ago(m.match.completedAt)}. Thank you for keeping someone warm.</p>
              </div>
            </div>
          )}
          {points.length > 0 && <MapView points={points} height={220} />}
        </div>
      )}
    </article>
  );
}
