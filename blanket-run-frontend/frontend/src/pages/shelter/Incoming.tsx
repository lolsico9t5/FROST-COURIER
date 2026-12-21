import { useState } from "react";
import { api, plural } from "../../api";
import { useSession } from "../../auth/session";
import { DeliveryTrackingSheet } from "../../components/DeliveryTrackingSheet";
import { CATEGORY_ICON, Icon } from "../../components/Icon";
import { MatchPill, Steps } from "../../components/status";
import { useToast } from "../../components/Toast";
import { Button, Empty, Page, Segmented, SkeletonRows } from "../../components/ui";
import { ago, dateTime } from "../../lib/format";
import { useAction, useBoard } from "../../lib/useData";
import { joinMatches } from "../../lib/views";

type Tab = "arrived" | "coming" | "available" | "history";

export function Incoming() {
  const { user } = useSession();
  const { data, error, reload } = useBoard();
  const toast = useToast();
  const { busy, run } = useAction();
  const all = data ? joinMatches(data).filter((m) => m.match.shelterId === user!.userId) : [];
  const arrived = all.filter((m) => !m.match.isCancelled && m.match.status === "DELIVERED");
  const coming = all.filter((m) => !m.match.isCancelled && (m.match.status === "PENDING" || m.match.status === "CONFIRMED" || m.match.status === "PICKED_UP"));
  const history = all.filter((m) => m.match.status === "COMPLETED" || m.match.isCancelled);
  const available = (data?.donations ?? []).filter((d) => d.status === "PENDING" && d.quantity > 0);
  const activeNeeds = (data?.needs ?? []).filter((n) => n.shelterId === user!.userId && n.status === "ACTIVE");
  const [tab, setTab] = useState<Tab>(arrived.length ? "arrived" : "coming");
  const [reduceQty, setReduceQty] = useState<Record<string, string>>({});
  const [replaceQty, setReplaceQty] = useState<Record<string, string>>({});
  const [trackingId, setTrackingId] = useState<string | null>(null);
  const rows = tab === "arrived" ? arrived : tab === "coming" ? coming : history;

  async function handlePartialReplace(deliveryId: string, currentQty: number) {
    const raw = Number(replaceQty[deliveryId] ?? "");
    if (!Number.isInteger(raw) || raw <= 0 || raw > currentQty) {
      toast.show({ tone: "warning", title: "Invalid replacement quantity", body: `Enter a whole number between 1 and ${currentQty}.` });
      return;
    }
    const res = await run("replace-" + deliveryId, () =>
      api.requestPartialReplacement ? api.requestPartialReplacement(deliveryId, raw) : Promise.resolve(),
    );
    if (res !== undefined) {
      setReplaceQty((prev) => ({ ...prev, [deliveryId]: "" }));
      toast.show({ tone: "success", title: "Partial replacement requested", body: `Affected: ${raw}. Volunteer and donor notified.` });
    }
  }

  async function handleCancelOrder(deliveryId: string) {
    if (!window.confirm("Are you sure you want to cancel this order? This cannot be undone.")) return;
    const res = await run("cancel-" + deliveryId, () =>
      api.cancelDeliveryOrder ? api.cancelDeliveryOrder(deliveryId, "Cancelled by shelter") : Promise.resolve(),
    );
    if (res !== undefined) {
      toast.show({ tone: "neutral", title: "Order cancelled", body: "Moved to History. Stock is available in Claimable donations." });
    }
  }

  async function handleReduceQuantity(deliveryId: string, currentQty: number) {
    const raw = Number(reduceQty[deliveryId] ?? "");
    if (!Number.isInteger(raw) || raw <= 0 || raw >= currentQty) {
      toast.show({ tone: "warning", title: "Invalid quantity", body: `Enter a whole number between 1 and ${currentQty - 1}.` });
      return;
    }
    const res = await run("reduce-" + deliveryId, () =>
      api.reduceDeliveryQuantity ? api.reduceDeliveryQuantity(deliveryId, raw) : Promise.resolve(),
    );
    if (res !== undefined) {
      setReduceQty((prev) => ({ ...prev, [deliveryId]: "" }));
      toast.show({ tone: "success", title: "Quantity updated", body: `Reduced to ${raw}. The volunteer has been notified.` });
    }
  }

  return (
    <Page title="Incoming" subtitle="Donations heading your way. Confirm each handover when it arrives so donors know it reached you.">
      <Segmented<Tab>
        label="Deliveries"
        value={tab}
        onChange={setTab}
        options={[
          { value: "arrived", label: `To confirm (${arrived.length})` },
          { value: "coming", label: `On the way (${coming.length})` },
          { value: "available", label: `Claimable (${available.length})` },
          { value: "history", label: `History (${history.length})` },
        ]}
      />
      {error && !data ? (
        <Empty
          icon="alert"
          title="Couldn't load incoming donations"
          body={error.message}
          action={
            <Button variant="tinted" onClick={reload}>
              Retry
            </Button>
          }
        />
      ) : !data ? (
        <SkeletonRows n={3} />
      ) : tab === "available" ? (
        available.length === 0 ? (
          <Empty icon="gift" title="No claimable donations right now" body="New donor listings will appear here for your open needs." />
        ) : (
          <div className="match-list">
            {available.map((d, i) => {
              const matchingNeed = activeNeeds.find((n) => n.category.toUpperCase() === d.category.toUpperCase()) ?? activeNeeds[0];
              return (
                <article className="match-card open" key={d.id} style={{ ["--i" as string]: i }}>
                  <div className="match-head static">
                    <span className="glyph tone-blue-bg">
                      <Icon name={CATEGORY_ICON[d.category] ?? "stock"} size={20} />
                    </span>
                    <span className="row-main">
                      <span className="row-title">{plural(d.quantity, d.category)}</span>
                      <span className="row-sub">
                        From {d.donorName} · {d.addressText}
                      </span>
                    </span>
                    {matchingNeed ? (
                      <Button
                        variant="filled"
                        className="btn-small"
                        busy={busy === "claim-" + d.id}
                        onClick={() =>
                          run("claim-" + d.id, () => api.matchDonation(d.id, matchingNeed.id)).then((res) => {
                            if (res) toast.show({ tone: "success", title: "Donation claimed", body: "Added to your incoming deliveries." });
                          })
                        }
                      >
                        Claim for {matchingNeed.category}
                      </Button>
                    ) : (
                      <span className="muted small-text">Post an active need first</span>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )
      ) : rows.length === 0 ? (
        <Empty icon="inbox" title={tab === "arrived" ? "Nothing to confirm" : tab === "coming" ? "Nothing on the way yet" : "No deliveries yet"} body={tab === "coming" ? "When a donor gives to one of your needs, it shows here." : undefined} />
      ) : (
        <div className="match-list">
          {rows.map((m, i) => {
            const currentQty = m.match.quantity ?? m.donation.quantity;
            const progress = m.match.routeProgressPercent ?? 0;
            const halfwayLocked = Boolean(m.match.halfwayReached) || progress >= 50;
            const canModify = tab === "coming" && !m.match.isCancelled;
            return (
              <article className="match-card open" key={m.match.id} style={{ ["--i" as string]: i }}>
                <div className="match-head static">
                  <span className="glyph tone-blue-bg">
                    <Icon name={CATEGORY_ICON[m.donation.category] ?? "stock"} size={20} />
                  </span>
                  <span className="row-main">
                    <span className="row-title">
                      {plural(currentQty, m.donation.category)}
                      {m.match.originalQuantity && m.match.originalQuantity > currentQty && (
                        <span className="muted small-text"> (reduced from {m.match.originalQuantity})</span>
                      )}
                      {m.match.replacementStatus === "REQUESTED" && (
                        <span className="pill small tone-orange" style={{ marginLeft: 8 }}>
                          Replacement: {m.match.replacementQuantity} of {m.match.originalQuantity ?? currentQty}
                        </span>
                      )}
                    </span>
                    <span className="row-sub">
                      From {m.donation.donorName} · {m.donation.condition ?? "Good"} · Progress {progress}%
                    </span>
                  </span>
                  {m.match.isCancelled ? (
                    <span className="pill small tone-red">Cancelled</span>
                  ) : (
                    <MatchPill status={m.match.status} small />
                  )}
                </div>
                {!m.match.isCancelled && <Steps status={m.match.status} />}
                {canModify && api.cancelDeliveryOrder && api.reduceDeliveryQuantity && (
                  <div className="match-foot" style={{ flexWrap: "wrap", gap: 8 }}>
                    {halfwayLocked ? (
                      <span className="muted small-text">
                        Modification window closed — volunteer has reached or passed the 50% halfway point ({progress}%).
                      </span>
                    ) : (
                      <>
                        {currentQty > 1 && (
                          <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                            <input
                              type="number"
                              min={1}
                              max={currentQty - 1}
                              placeholder={`< ${currentQty}`}
                              value={reduceQty[m.match.id] ?? ""}
                              onChange={(e) => setReduceQty((prev) => ({ ...prev, [m.match.id]: e.target.value }))}
                              style={{ width: 84, padding: "4px 8px" }}
                              aria-label="New reduced quantity"
                            />
                            <Button
                              variant="tinted"
                              className="btn-small"
                              busy={busy === "reduce-" + m.match.id}
                              onClick={() => handleReduceQuantity(m.match.id, currentQty)}
                            >
                              Reduce qty
                            </Button>
                          </div>
                        )}
                        {m.match.replacementStatus !== "REQUESTED" && api.requestPartialReplacement && (
                          <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                            <input
                              type="number"
                              min={1}
                              max={currentQty}
                              placeholder="Affected"
                              value={replaceQty[m.match.id] ?? ""}
                              onChange={(e) => setReplaceQty((prev) => ({ ...prev, [m.match.id]: e.target.value }))}
                              style={{ width: 84, padding: "4px 8px" }}
                              aria-label="Affected quantity for replacement"
                            />
                            <Button
                              variant="tinted"
                              className="btn-small"
                              busy={busy === "replace-" + m.match.id}
                              onClick={() => handlePartialReplace(m.match.id, currentQty)}
                            >
                              Partial replace
                            </Button>
                          </div>
                        )}
                        <Button
                          variant="plain"
                          className="btn-small danger-text"
                          busy={busy === "cancel-" + m.match.id}
                          onClick={() => handleCancelOrder(m.match.id)}
                        >
                          Cancel order
                        </Button>
                      </>
                    )}
                    {api.getDeliveryTracking && (
                      <Button variant="gray" className="btn-small" onClick={() => setTrackingId(m.match.id)}>
                        <Icon name="route" size={14} /> Track live
                      </Button>
                    )}
                  </div>
                )}
                <div className="match-foot">
                  <span className="muted small-text">
                    {m.volunteer ? `${m.volunteer.name}${m.match.scheduledTime ? ` · pickup ${dateTime(m.match.scheduledTime)}` : ""}` : "Waiting for a volunteer"}
                    {m.match.status === "COMPLETED" && ` · confirmed ${ago(m.match.completedAt)}`}
                    {m.match.isCancelled && m.match.cancellationReason ? ` · ${m.match.cancellationReason}` : ""}
                  </span>
                  {m.match.status === "DELIVERED" && !m.match.isCancelled && (
                    <Button variant="filled" busy={busy === m.match.id} onClick={() => run(m.match.id, () => api.confirmHandover(m.match.id)).then(() => toast.show({ tone: "success", title: "Handover confirmed", body: `${m.donation.donorName} will see that it reached you.` }))}>
                      <Icon name="check" size={16} /> Confirm we received it
                    </Button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
      <DeliveryTrackingSheet deliveryId={trackingId} onClose={() => setTrackingId(null)} />
    </Page>
  );
}
