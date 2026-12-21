import { useEffect, useState } from "react";
import { api, ApiError, plural } from "../../api";
import { useSession } from "../../auth/session";
import { TextField } from "../../components/Field";
import { CATEGORY_ICON, Icon } from "../../components/Icon";
import { MapView } from "../../components/Map";
import { PriorityPill, VerifiedBadge } from "../../components/status";
import { Sheet } from "../../components/Sheet";
import { useToast } from "../../components/Toast";
import { Button, Empty, Page, Panel, SkeletonRows, StatCard } from "../../components/ui";
import { ago, dateTime, toLocalInput } from "../../lib/format";
import { navigate } from "../../lib/router";
import { useAction, useBoard } from "../../lib/useData";
import { joinMatches, shelterName, type MatchView } from "../../lib/views";

function slot(dayOffset: number, hour: number) {
  const d = new Date();
  d.setDate(d.getDate() + dayOffset);
  d.setHours(hour, 0, 0, 0);
  return d;
}

export function VolunteerStock() {
  const { user, handleError } = useSession();
  const { data, error, reload } = useBoard();
  const toast = useToast();
  const { busy, run } = useAction();
  const [taking, setTaking] = useState<MatchView | null>(null);
  const [takingBusy, setTakingBusy] = useState(false);
  const [when, setWhen] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [availability, setAvailability] = useState<"AVAILABLE" | "UNAVAILABLE" | null>(null);

  useEffect(() => {
    if (!api.getVolunteerSettings) return;
    api
      .getVolunteerSettings()
      .then((s) => setAvailability(s.availability))
      .catch(() => {});
  }, []);

  async function toggleAvailability() {
    if (!api.updateVolunteerAvailability || !availability) return;
    const next = availability === "AVAILABLE" ? "UNAVAILABLE" : "AVAILABLE";
    const res = await run("avail", () => api.updateVolunteerAvailability!(next));
    if (res) {
      setAvailability(res.availability);
      toast.show({
        tone: res.availability === "AVAILABLE" ? "success" : "neutral",
        title: `You are now ${res.availability === "AVAILABLE" ? "Available" : "Unavailable"}`,
        body:
          res.availability === "AVAILABLE"
            ? "You can accept available pickups."
            : "You won't accept new pickups while unavailable.",
      });
    }
  }

  const all = data ? joinMatches(data) : [];
  const open = all.filter((m) => m.match.status === "PENDING" && !m.match.volunteerId).sort((a, b) => (a.need?.priority === "HIGH" ? -1 : 0) - (b.need?.priority === "HIGH" ? -1 : 0));
  const mine = all.filter((m) => m.match.volunteerId === user!.userId && !m.match.isCancelled && (m.match.status === "CONFIRMED" || m.match.status === "PICKED_UP"));
  const delivered = all.filter((m) => m.match.volunteerId === user!.userId && (m.match.status === "DELIVERED" || m.match.status === "COMPLETED"));

  const quick = [
    { label: "This evening", at: slot(0, 18) },
    { label: "Tomorrow morning", at: slot(1, 9) },
    { label: "Tomorrow evening", at: slot(1, 18) },
  ].filter((q) => q.at.getTime() > Date.now() + 30 * 60_000);

  function start(m: MatchView) {
    setTaking(m);
    setErr(null);
    setWhen(toLocalInput((quick[0]?.at ?? slot(1, 9)).toISOString()));
  }

  async function take() {
    if (!taking || takingBusy) return;
    const at = new Date(when);
    if (isNaN(at.getTime()) || at.getTime() < Date.now()) {
      setErr("Pick a time later than now.");
      return;
    }
    setErr(null);
    setTakingBusy(true);
    try {
      await api.acceptPickup(taking.match.id, at.toISOString());
      await reload();
      toast.show({
        tone: "success",
        title: "Pickup is yours",
        body: `${taking.donation.donorName} can see you're coming ${dateTime(at.toISOString())}.`,
      });
      setTaking(null);
      navigate("vol-pickups");
    } catch (e) {
      const msg =
        e instanceof ApiError && e.status === 409 && e.message.toLowerCase().includes("already been accepted")
          ? "This scheduled pickup has already been assigned to another Volunteer."
          : e instanceof ApiError
            ? e.message
            : "Could not accept this pickup.";
      setErr(msg);
      handleError(e, msg);
      await reload();
    } finally {
      setTakingBusy(false);
    }
  }

  const points = open.filter((m) => m.match.lat != null).map((m) => ({ id: m.match.id, lat: m.match.lat!, lng: m.match.lng!, title: plural(m.donation.quantity, m.donation.category), sub: `To ${shelterName(m)}`, tone: (m.need?.priority === "HIGH" ? "dark" : "accent") as "dark" | "accent" }));

  return (
    <Page
      title="Available Pickups"
      subtitle="Donations matched to a shelter and waiting for someone to collect them."
      actions={
        availability && api.updateVolunteerAvailability ? (
          <Button
            variant={availability === "AVAILABLE" ? "filled" : "gray"}
            busy={busy === "avail"}
            onClick={toggleAvailability}
          >
            <Icon name={availability === "AVAILABLE" ? "check-circle" : "clock"} size={16} />
            {availability === "AVAILABLE" ? "Available for pickups" : "Unavailable (click to go online)"}
          </Button>
        ) : undefined
      }
    >
      {availability === "UNAVAILABLE" && (
        <Panel title="You are currently marked Unavailable">
          <div className="row">
            <span className="row-main">
              <span className="row-title">Switch to Available before taking a new pickup.</span>
              <span className="row-sub">Your existing active deliveries remain unaffected.</span>
            </span>
            <Button variant="filled" busy={busy === "avail"} onClick={toggleAvailability}>
              Go Available
            </Button>
          </div>
        </Panel>
      )}

      <div className="stats three">
        <StatCard i={0} title="Waiting for a volunteer" icon="stock" value={data ? open.length : "–"} caption={`${open.reduce((s, m) => s + m.donation.quantity, 0)} items`} />
        <StatCard i={1} title="Your active pickups" icon="pickups" value={data ? mine.length : "–"} caption="Scheduled or in your hands" onClick={() => navigate("vol-pickups")} />
        <StatCard i={2} title="You've delivered" icon="delivered" value={data ? delivered.reduce((s, m) => s + m.donation.quantity, 0) : "–"} unit="items" caption={`${delivered.length} trips`} />
      </div>

      {points.length > 0 && (
        <div className="panel map-panel">
          <MapView points={points} height={260} />
        </div>
      )}

      {error ? (
        <Panel title="Could not load available pickups">
          <div className="row">
            <span className="row-main">
              <span className="row-title">{error.message}</span>
            </span>
            <Button variant="filled" onClick={() => reload()}>
              Retry
            </Button>
          </div>
        </Panel>
      ) : !data ? (
        <SkeletonRows n={4} />
      ) : open.length === 0 ? (
        <Empty icon="check-circle" title="Every pickup is taken" body="New ones appear here as soon as a donation is matched. Thank you for checking." />
      ) : (
        <div className="pickup-grid">
          {open.map((m, i) => (
            <article className="card pickup-card" key={m.match.id} style={{ ["--i" as string]: i }}>
              <div className="pickup-card-top">
                <span className="glyph tone-blue-bg">
                  <Icon name={CATEGORY_ICON[m.donation.category] ?? "stock"} size={20} />
                </span>
                <span className="row-main">
                  <span className="row-title">{plural(m.donation.quantity, m.donation.category)}</span>
                  <span className="row-sub">
                    {m.donation.condition ? `${m.donation.condition} · ` : ""}listed {ago(m.donation.createdAt)}
                    {m.match.routeDistanceKm != null && ` · ~${m.match.routeDistanceKm} km`}
                    {m.match.estimatedDurationMinutes != null && ` (~${m.match.estimatedDurationMinutes} min${m.match.isLiveRoute ? "" : " est."})`}
                  </span>
                </span>
                {m.need && <PriorityPill priority={m.need.priority} small />}
              </div>
              <ol className="route-list">
                <li>
                  <span className="route-dot" />
                  <span>
                    <small>Pick up from {m.donation.donorName}</small>
                    {m.match.pickupAddress}
                  </span>
                </li>
                <li>
                  <span className="route-dot end" />
                  <span>
                    <small>Deliver to</small>
                    {shelterName(m)} {m.need?.isVerifiedNGO && <VerifiedBadge small />}
                    <em>{m.need?.locationText}</em>
                  </span>
                </li>
              </ol>
              {m.donation.notes && <p className="note-text">“{m.donation.notes}”</p>}
              <Button variant="filled" onClick={() => start(m)}>
                Take this pickup
              </Button>
            </article>
          ))}
        </div>
      )}

      <Sheet
        open={!!taking}
        onClose={() => !takingBusy && setTaking(null)}
        title="When can you collect it?"
        subtitle={taking ? `${plural(taking.donation.quantity, taking.donation.category)} from ${taking.donation.donorName}` : undefined}
        footer={
          <>
            <Button variant="gray" disabled={takingBusy} onClick={() => setTaking(null)}>
              Cancel
            </Button>
            <Button variant="filled" busy={takingBusy} onClick={take}>
              Confirm pickup
            </Button>
          </>
        }
      >
        <div className="form">
          <div className="chip-row" role="group" aria-label="Quick times">
            {quick.map((q) => (
              <button key={q.label} type="button" className={`chip${when === toLocalInput(q.at.toISOString()) ? " on" : ""}`} onClick={() => setWhen(toLocalInput(q.at.toISOString()))}>
                {q.label}
              </button>
            ))}
          </div>
          <TextField label="Pickup time" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} error={err} hint="The donor sees this time in their dashboard." />
          <p className="sheet-text">You'll see the donor's phone number once you confirm. If plans change, you can release the pickup from My pickups.</p>
        </div>
      </Sheet>
    </Page>
  );
}
