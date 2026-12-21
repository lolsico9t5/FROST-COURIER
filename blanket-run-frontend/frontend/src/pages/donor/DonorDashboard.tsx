import { plural } from "../../api";
import { useSession } from "../../auth/session";
import { CATEGORY_ICON, Icon } from "../../components/Icon";
import { DonationPill, MatchPill } from "../../components/status";
import { BarChart, Button, Empty, Page, Panel, SkeletonRows, StatCard } from "../../components/ui";
import { ago, date, dateTime, firstName } from "../../lib/format";
import { href, navigate } from "../../lib/router";
import { useBoard } from "../../lib/useData";
import { byNewest, joinMatches, shelterName } from "../../lib/views";

const DONOR_CATEGORIES = ["Blankets", "Jackets"] as const;

export function DonorDashboard() {
  const { user } = useSession();
  const { data, error, reload } = useBoard();

  const mine = data ? byNewest(data.donations.filter((d) => d.donorId === user!.userId)) : [];
  const matches = data ? joinMatches(data).filter((m) => m.match.donorId === user!.userId) : [];
  const pending = mine.filter((d) => d.status === "PENDING" || d.status === "MATCHED").length;
  const active = mine.filter((d) => d.status === "PICKUP_SCHEDULED" || d.status === "IN_TRANSIT").length;
  const done = mine.filter((d) => d.status === "COMPLETED");
  const items = mine.filter((d) => d.status !== "CANCELLED").reduce((s, d) => s + d.quantity, 0);
  const upcoming = matches
    .filter((m) => m.match.status === "CONFIRMED" || m.match.status === "PENDING")
    .sort((a, b) => (a.match.scheduledTime ?? "9").localeCompare(b.match.scheduledTime ?? "9"))
    .slice(0, 4);
  const byCat = DONOR_CATEGORIES.map((c) => ({ label: c, value: mine.filter((d) => d.category === c && d.status !== "CANCELLED").reduce((s, d) => s + d.quantity, 0) }));

  return (
    <Page
      title={`Hello, ${firstName(user?.name)}`}
      subtitle="Here's where your donations are, and what's coming up."
      actions={
        <a className="btn btn-filled" href={href("donor-donations", { new: "1" })}>
          <Icon name="plus" size={18} /> New donation
        </a>
      }
    >
      {error && !data ? (
        <Panel title="Dashboard unavailable">
          <Empty
            icon="alert"
            title="Couldn't load your dashboard"
            body={error.message}
            action={
              <Button variant="tinted" onClick={reload}>
                Retry
              </Button>
            }
          />
        </Panel>
      ) : (
        <>
          {error && (
            <div className="callout tone-orange" role="alert">
              <Icon name="alert" size={20} />
              <div>
                <strong>Couldn't refresh dashboard</strong>
                <p>{error.message}</p>
              </div>
              <Button variant="plain" className="btn-small" onClick={reload}>
                Retry
              </Button>
            </div>
          )}
          <div className="stats">
        <StatCard i={0} title="All donations" icon="gift" value={data ? mine.length : "–"} caption={`${items} items in total`} onClick={() => navigate("donor-donations")} />
        <StatCard i={1} title="Pending requests" icon="hourglass" value={data ? pending : "–"} caption="Waiting for a match or a volunteer" onClick={() => navigate("donor-donations")} />
        <StatCard i={2} title="Active pickups" icon="pickups" value={data ? active : "–"} caption="Scheduled or on the way" onClick={() => navigate("donor-matches")} />
        <StatCard i={3} title="Completed handovers" icon="delivered" value={data ? done.length : "–"} caption={`${done.reduce((s, d) => s + d.quantity, 0)} items handed over`} onClick={() => navigate("donor-matches")} />
      </div>

      <div className="dash">
        <Panel title="What you've given" sub="Items by category, all time">
          {data ? <BarChart data={byCat} unit="items" /> : <SkeletonRows n={3} />}
        </Panel>
        <Panel
          title="Upcoming pickups"
          sub="Volunteers coming to collect"
          tools={
            <a className="link small-link" href={href("donor-matches")}>
              See all
            </a>
          }
        >
          {!data ? (
            <SkeletonRows n={3} />
          ) : upcoming.length === 0 ? (
            <Empty icon="calendar" title="No pickups scheduled" body="When a volunteer takes one of your donations, the time shows here." />
          ) : (
            <div className="group">
              {upcoming.map((m) => (
                <a className="row row-button" key={m.match.id} href={href("donor-matches", { open: m.match.id })}>
                  <span className="date-tile">
                    {m.match.scheduledTime ? (
                      <>
                        <strong>{new Date(m.match.scheduledTime).getDate()}</strong>
                        <span>{new Date(m.match.scheduledTime).toLocaleString(undefined, { month: "short" })}</span>
                      </>
                    ) : (
                      <Icon name="hourglass" size={18} />
                    )}
                  </span>
                  <span className="row-main">
                    <span className="row-title">{plural(m.donation.quantity, m.donation.category)}</span>
                    <span className="row-sub">{m.match.scheduledTime ? `${dateTime(m.match.scheduledTime)} · ${m.volunteer?.name ?? "Volunteer"}` : "Waiting for a volunteer to take it"}</span>
                    <span className="row-sub">
                      <Icon name="pin" size={12} /> {m.match.pickupAddress}
                    </span>
                    <MatchPill status={m.match.status} small />
                  </span>
                </a>
              ))}
            </div>
          )}
        </Panel>
      </div>

      <div className="dash equal">
        <Panel
          title="Recent donations"
          tools={
            <a className="link small-link" href={href("donor-donations")}>
              See all
            </a>
          }
        >
          {!data ? (
            <SkeletonRows n={4} />
          ) : mine.length === 0 ? (
            <Empty icon="gift" title="No donations yet" body="List your first blankets and we'll find a shelter that needs them." action={<a className="btn btn-filled" href={href("donor-donations", { new: "1" })}>New donation</a>} />
          ) : (
            <div className="group">
              {mine.slice(0, 5).map((d) => (
                <div className="row" key={d.id}>
                  <span className="glyph tone-blue-bg">
                    <Icon name={CATEGORY_ICON[d.category] ?? "stock"} size={18} />
                  </span>
                  <span className="row-main">
                    <span className="row-title">{plural(d.quantity, d.category)}</span>
                    <span className="row-sub">{date(d.createdAt)}</span>
                  </span>
                  <DonationPill status={d.status} small />
                </div>
              ))}
            </div>
          )}
        </Panel>
        <Panel
          title="Recent matching activity"
          tools={
            <a className="link small-link" href={href("donor-find")}>
              Find NGO
            </a>
          }
        >
          {!data ? (
            <SkeletonRows n={4} />
          ) : matches.length === 0 ? (
            <Empty icon="route" title="No matches yet" body="Pick a shelter in Find NGO, or we'll match your donation for you." />
          ) : (
            <div className="group">
              {matches.slice(0, 5).map((m) => (
                <a className="row row-button" key={m.match.id} href={href("donor-matches", { open: m.match.id })}>
                  <span className="glyph tone-gray-bg">
                    <Icon name="shelter" size={18} />
                  </span>
                  <span className="row-main">
                    <span className="row-title">{shelterName(m)}</span>
                    <span className="row-sub">
                      {plural(m.donation.quantity, m.donation.category)} · matched {ago(m.match.createdAt)}
                    </span>
                  </span>
                  <MatchPill status={m.match.status} small />
                </a>
              ))}
            </div>
          )}
        </Panel>
      </div>
        </>
      )}
    </Page>
  );
}
