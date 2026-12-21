import { useEffect, useState } from "react";
import { api, ApiError, plural, type AlternativeShelterOption, type DeliveryRouteInfo } from "../../api";
import { useSession } from "../../auth/session";
import { TextField } from "../../components/Field";
import { CATEGORY_ICON, Icon } from "../../components/Icon";
import { MapView, type MapPoint } from "../../components/Map";
import { Sheet } from "../../components/Sheet";
import { MatchPill, Steps } from "../../components/status";
import { useToast } from "../../components/Toast";
import { Button, Empty, Page, Panel, Segmented, SkeletonRows } from "../../components/ui";
import { ago, dateTime } from "../../lib/format";
import { href } from "../../lib/router";
import { useAction, useBoard, useData } from "../../lib/useData";
import { joinMatches, shelterName, type MatchView } from "../../lib/views";

function rawStatusLabel(raw?: string | null, isCancelled?: boolean): string {
  if (isCancelled) return "Cancelled by shelter";
  switch ((raw || "").toUpperCase()) {
    case "VOLUNTEER_ASSIGNED":
    case "ACCEPTED":
      return "Newly accepted";
    case "EN_ROUTE_TO_PICKUP":
    case "TRAVELLING_TO_PICKUP":
      return "En route to pickup";
    case "PICKED_UP":
    case "PICKUP_CONFIRMED":
      return "Collected from donor";
    case "IN_TRANSIT":
      return "In transit to shelter";
    case "REROUTE_PENDING":
      return "Requirement changed — resolution needed";
    case "REROUTED":
      return "Rerouted to new shelter";
    case "RETURN_PENDING":
      return "Return requested — awaiting confirmation";
    case "RETURNING_TO_COLLECTION_POINT":
      return "Returning to collection point";
    case "RETURNED_TO_COLLECTION_POINT":
      return "Returned to collection point";
    case "DELIVERED":
      return "Delivered — awaiting shelter handover";
    case "COMPLETED":
    case "RECEIPT_CONFIRMED":
      return "Completed";
    default:
      return raw || "Active";
  }
}

export function VolunteerPickups() {
  const { user, handleError } = useSession();
  const { data, error, reload } = useBoard();
  const notifs = useData(
    () => (api.listVolunteerNotifications ? api.listVolunteerNotifications() : Promise.resolve({ notifications: [], unreadCount: 0 })),
    [],
  );
  const toast = useToast();
  const { busy, run } = useAction();
  const [tab, setTab] = useState<"active" | "done">("active");

  // Live GPS & route state per delivery
  const [navDeliveryId, setNavDeliveryId] = useState<string | null>(null);
  const [gpsCoords, setGpsCoords] = useState<{ latitude: number; longitude: number; updatedAt: string } | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [routeByDelivery, setRouteByDelivery] = useState<Record<string, DeliveryRouteInfo>>({});

  // Resolution sheets: Return to Collection Point & Alternative Shelters
  const [returnTarget, setReturnTarget] = useState<MatchView | null>(null);
  const [returnQty, setReturnQty] = useState("1");
  const [returnReason, setReturnReason] = useState("Shelter cancelled or reduced quantity");
  const [altTarget, setAltTarget] = useState<MatchView | null>(null);
  const [altOptions, setAltOptions] = useState<AlternativeShelterOption[]>([]);
  const [altLoading, setAltLoading] = useState(false);
  const [altError, setAltError] = useState<string | null>(null);

  const mine = data ? joinMatches(data).filter((m) => m.match.volunteerId === user!.userId) : [];
  const active = mine
    .filter((m) => {
      const raw = (m.match.rawStatus || "").toUpperCase();
      if (raw === "RETURNED_TO_COLLECTION_POINT" || m.match.status === "COMPLETED") return false;
      if (m.match.isCancelled && m.match.volunteerAcknowledgedChange) return false;
      return true;
    })
    .sort((a, b) => (a.match.scheduledTime ?? "").localeCompare(b.match.scheduledTime ?? ""));
  const done = mine.filter((m) => {
    const raw = (m.match.rawStatus || "").toUpperCase();
    return (
      m.match.status === "COMPLETED" ||
      raw === "RETURNED_TO_COLLECTION_POINT" ||
      (m.match.isCancelled && m.match.volunteerAcknowledgedChange)
    );
  });
  const rows = tab === "active" ? active : done;
  const unreadNotifs = (notifs.data?.notifications ?? []).filter((n) => !n.isRead);

  async function refreshGpsAndRoute(deliveryId: string) {
    setGpsError(null);
    if (!navigator.geolocation) {
      setGpsError("Browser geolocation is not supported on this device.");
      if (api.getDeliveryRoute) {
        const info = await api.getDeliveryRoute(deliveryId).catch(() => null);
        if (info) setRouteByDelivery((prev) => ({ ...prev, [deliveryId]: info }));
      }
      return;
    }

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const coords = {
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
        };
        setGpsCoords({ ...coords, updatedAt: new Date().toISOString() });
        try {
          if (api.postVolunteerLocation) {
            await api.postVolunteerLocation(deliveryId, coords);
          }
          if (api.getDeliveryRoute) {
            const info = await api.getDeliveryRoute(deliveryId, coords);
            setRouteByDelivery((prev) => ({ ...prev, [deliveryId]: info }));
          }
        } catch (e) {
          setGpsError(e instanceof ApiError ? e.message : "Failed to send GPS update.");
        }
      },
      async (err) => {
        const reason =
          err.code === 1
            ? "Location permission denied. Allow browser location access to share live GPS."
            : "Current GPS position is unavailable. Check location services and try again.";
        setGpsError(reason);
        if (api.getDeliveryRoute) {
          const info = await api.getDeliveryRoute(deliveryId).catch(() => null);
          if (info) setRouteByDelivery((prev) => ({ ...prev, [deliveryId]: info }));
        }
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 5000 },
    );
  }

  useEffect(() => {
    if (!navDeliveryId) return;
    refreshGpsAndRoute(navDeliveryId);
    const timer = window.setInterval(() => refreshGpsAndRoute(navDeliveryId), 15000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [navDeliveryId]);

  async function openAlternatives(m: MatchView) {
    setAltTarget(m);
    setAltOptions([]);
    setAltError(null);
    if (!api.listAlternativeShelters) return;
    setAltLoading(true);
    try {
      const res = await api.listAlternativeShelters(m.match.id);
      setAltOptions(res.alternatives || []);
    } catch (e) {
      setAltError(e instanceof ApiError ? e.message : "Could not load alternative shelters.");
    } finally {
      setAltLoading(false);
    }
  }

  async function selectAlternative(opt: AlternativeShelterOption) {
    if (!altTarget || !api.proposeAlternativeShelter) return;
    const held = altTarget.match.affectedQuantity || altTarget.match.quantity || altTarget.donation.quantity;
    const qty = Math.min(held, opt.maxAssignableQuantity || opt.remainingRequiredQuantity);
    const ok = await run("alt-" + opt.shelterId, () =>
      api
        .proposeAlternativeShelter!(altTarget.match.id, {
          targetShelterId: opt.shelterId,
          targetRequestId: opt.requestId,
          quantity: qty,
          reason: "Volunteer proposed alternative shelter after requirement change",
        })
        .then(() => true),
    );
    if (ok) {
      toast.show({
        tone: "success",
        title: "Reroute request sent",
        body: `Waiting for ${opt.shelterName} to accept ${qty} items. Destination updates only after acceptance.`,
      });
      setAltTarget(null);
      await reload();
    }
  }

  function openReturnSheet(m: MatchView) {
    const qty = m.match.affectedQuantity || m.match.quantity || m.donation.quantity;
    setReturnTarget(m);
    setReturnQty(String(qty));
    setReturnReason(m.match.cancellationReason || "Shelter cancelled or reduced quantity");
  }

  async function submitReturnRequest() {
    if (!returnTarget || !api.requestDeliveryReturn) return;
    const qty = Number(returnQty);
    if (!Number.isInteger(qty) || qty <= 0) {
      handleError(new Error("Enter a valid return quantity."));
      return;
    }
    const ok = await run("ret-req", () =>
      api
        .requestDeliveryReturn!(returnTarget.match.id, {
          reason: returnReason.trim() || "Returning items to collection point",
          returnQuantity: qty,
        })
        .then(() => true),
    );
    if (ok) {
      toast.show({
        tone: "success",
        title: "Return requested",
        body: "Collection point has been notified. Confirm once items are handed back.",
      });
      setReturnTarget(null);
      await reload();
    }
  }

  return (
    <Page title="My deliveries" subtitle="Collect, navigate live, deliver, and resolve any shelter requirement changes.">
      {unreadNotifs.length > 0 && (
        <Panel
          title={`Order updates (${unreadNotifs.length} unread)`}
          tools={
            api.markAllVolunteerNotificationsRead ? (
              <Button variant="plain" className="btn-small" onClick={() => run("vread-all", () => api.markAllVolunteerNotificationsRead!())}>
                Mark all read
              </Button>
            ) : undefined
          }
        >
          <div className="group">
            {unreadNotifs.map((n) => (
              <div className="row" key={n.notificationId}>
                <span className="glyph tone-blue-bg">
                  <Icon name="bell" size={16} />
                </span>
                <span className="row-main">
                  <span className="row-title">{n.message}</span>
                  <span className="row-sub">{ago(n.createdAt)}</span>
                </span>
                {api.markVolunteerNotificationRead && (
                  <Button variant="plain" className="btn-small" onClick={() => run("vread-" + n.notificationId, () => api.markVolunteerNotificationRead!(n.notificationId))}>
                    Dismiss
                  </Button>
                )}
              </div>
            ))}
          </div>
        </Panel>
      )}
      <Segmented
        label="Deliveries"
        value={tab}
        onChange={setTab}
        options={[
          { value: "active", label: `Active (${active.length})` },
          { value: "done", label: `Completed & Cancelled (${done.length})` },
        ]}
      />
      {error ? (
        <Panel title="Could not load your deliveries">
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
        <SkeletonRows n={3} />
      ) : rows.length === 0 ? (
        <Empty
          icon="pickups"
          title={tab === "active" ? "No active deliveries right now" : "No completed deliveries yet"}
          body={tab === "active" ? "Take one from Available Pickups and it shows here with live navigation." : "Completed and acknowledged cancelled deliveries move here."}
          action={tab === "active" ? <a className="btn btn-filled" href={href("vol-stock")}>Open Available Pickups</a> : undefined}
        />
      ) : (
        <div className="match-list">
          {rows.map((m, i) => {
            const raw = (m.match.rawStatus || "").toUpperCase();
            const isNavOpen = navDeliveryId === m.match.id;
            const liveRouteInfo = routeByDelivery[m.match.id];
            const volPoint =
              isNavOpen && gpsCoords
                ? gpsCoords
                : m.match.liveLocation
                  ? { latitude: m.match.liveLocation.latitude, longitude: m.match.liveLocation.longitude }
                  : null;

            const pts: MapPoint[] = [
              volPoint ? { id: "v", lat: volPoint.latitude, lng: volPoint.longitude, title: "Your live location", sub: m.match.lastLocationUpdatedAt ? `Updated ${ago(m.match.lastLocationUpdatedAt)}` : "GPS active", tone: "live" } : null,
              m.match.lat != null ? { id: "p", lat: m.match.lat, lng: m.match.lng!, title: `Pick up: ${m.donation.donorName}`, sub: m.match.pickupAddress ?? "", tone: "accent" } : null,
              m.need?.lat != null ? { id: "s", lat: m.need.lat, lng: m.need.lng!, title: shelterName(m), sub: m.need.locationText ?? "", tone: "dark" } : null,
            ].filter(Boolean) as MapPoint[];

            const target = raw === "VOLUNTEER_ASSIGNED" || raw === "EN_ROUTE_TO_PICKUP" || raw === "RETURN_PENDING" || raw === "RETURNING_TO_COLLECTION_POINT" ? pts.find((p) => p.id === "p") : pts.find((p) => p.id === "s");
            const qty = m.match.quantity ?? m.donation.quantity;
            const hasQtyReduction = Boolean(m.match.originalQuantity && m.match.originalQuantity > qty);
            const needsResolution =
              raw === "REROUTE_PENDING" ||
              m.match.shelterCancelledAfterPickup ||
              (m.match.requiresVolunteerResolution && !m.match.volunteerAcknowledgedChange);
            const pendingProposal = (m.match.alternativeProposals || []).find((p) => p.status === "PENDING_APPROVAL");

            return (
              <article className="match-card open" key={m.match.id} style={{ ["--i" as string]: i }}>
                <div className="match-head static">
                  <span className="glyph tone-blue-bg">
                    <Icon name={CATEGORY_ICON[m.donation.category] ?? "stock"} size={20} />
                  </span>
                  <span className="row-main">
                    <span className="row-title">
                      {plural(qty, m.donation.category)} to {shelterName(m)}
                      {hasQtyReduction && (
                        <span className="muted small-text"> (reduced from {m.match.originalQuantity})</span>
                      )}
                    </span>
                    <span className="row-sub">
                      {rawStatusLabel(m.match.rawStatus, m.match.isCancelled)}
                      {m.match.scheduledTime ? ` · Pickup ${dateTime(m.match.scheduledTime)}` : ""}
                      {m.match.routeProgressPercent ? ` · ${Math.round(m.match.routeProgressPercent)}% progress` : ""}
                      {m.match.halfwayReached ? " · Halfway passed (locked)" : ""}
                    </span>
                  </span>
                  {m.match.isCancelled ? (
                    <span className="pill small tone-red">Cancelled</span>
                  ) : needsResolution ? (
                    <span className="pill small tone-amber">Action needed</span>
                  ) : (
                    <MatchPill status={m.match.status} small />
                  )}
                </div>

                {!m.match.isCancelled && <Steps status={m.match.status} />}

                {(m.match.isCancelled || hasQtyReduction || needsResolution) && !m.match.volunteerAcknowledgedChange && (
                  <div className="panel" style={{ margin: "10px 0", borderColor: "var(--amber, #d97706)" }}>
                    <div className="row">
                      <span className="glyph tone-amber-bg">
                        <Icon name="info" size={16} />
                      </span>
                      <span className="row-main">
                        <span className="row-title">
                          {m.match.isCancelled || m.match.shelterCancelledAfterPickup
                            ? "Shelter cancelled this delivery"
                            : "Shelter reduced required quantity"}
                        </span>
                        <span className="row-sub">
                          {m.match.originalQuantity != null && `Original: ${m.match.originalQuantity} · Revised: ${qty}`}
                          {m.match.affectedQuantity != null && ` · Affected: ${m.match.affectedQuantity}`}
                          {m.match.cancellationReason && ` · Reason: ${m.match.cancellationReason}`}
                        </span>
                      </span>
                      <div className="pickup-actions">
                        {(raw === "REROUTE_PENDING" || m.match.shelterCancelledAfterPickup || m.match.requiresVolunteerResolution) ? (
                          <>
                            <Button variant="filled" className="btn-small" onClick={() => openAlternatives(m)}>
                              Reroute to another shelter
                            </Button>
                            <Button variant="gray" className="btn-small" onClick={() => openReturnSheet(m)}>
                              Return to collection point
                            </Button>
                          </>
                        ) : (
                          api.acknowledgeDeliveryChange && (
                            <Button
                              variant="filled"
                              className="btn-small"
                              busy={busy === "ack-" + m.match.id}
                              onClick={() =>
                                run("ack-" + m.match.id, () => api.acknowledgeDeliveryChange!(m.match.id)).then(() =>
                                  toast.show({ tone: "success", title: "Change acknowledged" }),
                                )
                              }
                            >
                              Acknowledge
                            </Button>
                          )
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {pendingProposal && (
                  <p className="note-text">
                    Reroute proposal sent to <strong>{pendingProposal.targetShelterName}</strong> ({pendingProposal.quantity} items) — awaiting shelter acceptance.
                  </p>
                )}

                <div className="match-body two">
                  <div>
                    <dl className="facts">
                      <div>
                        <dt>
                          <Icon name="person" size={15} /> Donor
                        </dt>
                        <dd>
                          <strong>{m.donation.donorName}</strong>
                          {m.donor?.phone && tab === "active" && (
                            <a className="link small-link" href={`tel:${m.donor.phone.replace(/\s/g, "")}`}>
                              {m.donor.phone}
                            </a>
                          )}
                        </dd>
                      </div>
                      <div>
                        <dt>
                          <Icon name="pin" size={15} /> Pick up from
                        </dt>
                        <dd>{m.match.pickupAddress}</dd>
                      </div>
                      <div>
                        <dt>
                          <Icon name="shelter" size={15} /> Deliver to
                        </dt>
                        <dd>
                          <strong>{shelterName(m)}</strong>
                          <span className="muted">{m.need?.locationText}</span>
                        </dd>
                      </div>
                      {(liveRouteInfo?.route || m.match.routeDistanceKm != null) && (
                        <div>
                          <dt>
                            <Icon name="navigate" size={15} /> Route &amp; ETA
                          </dt>
                          <dd>
                            {liveRouteInfo?.route
                              ? `${liveRouteInfo.stage === "TO_PICKUP" ? "Stage A (To Donor)" : liveRouteInfo.stage === "RETURN" ? "Return Route" : "Stage B (To Shelter)"}: ${liveRouteInfo.route.distanceKm} km · ~${liveRouteInfo.route.estimatedMinutes} min`
                              : `${m.match.routeDistanceKm} km · ~${m.match.estimatedDurationMinutes ?? "–"} min`}
                            {!(liveRouteInfo?.isLiveRoute ?? m.match.isLiveRoute) && (
                              <span className="muted small-text"> (Estimate — configure OPENROUTESERVICE_API_KEY for live road routing)</span>
                            )}
                          </dd>
                        </div>
                      )}
                      {m.match.lastLocationUpdatedAt && (
                        <div>
                          <dt>
                            <Icon name="locate" size={15} /> Last GPS
                          </dt>
                          <dd>{ago(m.match.lastLocationUpdatedAt)}</dd>
                        </div>
                      )}
                    </dl>

                    {gpsError && isNavOpen && <p className="input-error">{gpsError}</p>}

                    {!m.match.isCancelled && (
                      <div className="pickup-actions">
                        {(raw === "VOLUNTEER_ASSIGNED" || raw === "ACCEPTED") && (
                          <>
                            {api.startPickupNavigation && (
                              <Button
                                variant="gray"
                                busy={busy === "nav-" + m.match.id}
                                onClick={() =>
                                  run("nav-" + m.match.id, () => api.startPickupNavigation!(m.match.id)).then(() => {
                                    setNavDeliveryId(m.match.id);
                                    toast.show({ tone: "success", title: "Pickup navigation started" });
                                  })
                                }
                              >
                                <Icon name="navigate" size={16} /> Start pickup navigation
                              </Button>
                            )}
                            <Button
                              variant="filled"
                              busy={busy === "up" + m.match.id}
                              onClick={() =>
                                run("up" + m.match.id, () => api.markPickedUp(m.match.id)).then(() =>
                                  toast.show({ tone: "success", title: "Collection confirmed", body: `${m.donation.donorName} and ${shelterName(m)} can see it's collected.` }),
                                )
                              }
                            >
                              <Icon name="check" size={16} /> Confirm collection
                            </Button>
                          </>
                        )}

                        {(raw === "EN_ROUTE_TO_PICKUP" || raw === "TRAVELLING_TO_PICKUP") && (
                          <Button
                            variant="filled"
                            busy={busy === "up" + m.match.id}
                            onClick={() =>
                              run("up" + m.match.id, () => api.markPickedUp(m.match.id)).then(() =>
                                toast.show({ tone: "success", title: "Collection confirmed", body: "Proceed to the destination shelter." }),
                              )
                            }
                          >
                            <Icon name="check" size={16} /> Confirm collection
                          </Button>
                        )}

                        {(raw === "PICKED_UP" || raw === "PICKUP_CONFIRMED") && (
                          <>
                            {api.startDeliveryTransit && (
                              <Button
                                variant="gray"
                                busy={busy === "tr-" + m.match.id}
                                onClick={() =>
                                  run("tr-" + m.match.id, () => api.startDeliveryTransit!(m.match.id)).then(() => {
                                    setNavDeliveryId(m.match.id);
                                    toast.show({ tone: "success", title: "Shelter navigation started" });
                                  })
                                }
                              >
                                <Icon name="navigate" size={16} /> Start shelter navigation
                              </Button>
                            )}
                            <Button
                              variant="filled"
                              busy={busy === "dl" + m.match.id}
                              onClick={() =>
                                run("dl" + m.match.id, () => api.markDelivered(m.match.id)).then(() =>
                                  toast.show({ tone: "success", title: "Marked as delivered", body: `${shelterName(m)} will confirm handover.` }),
                                )
                              }
                            >
                              <Icon name="delivered" size={16} /> Mark delivered
                            </Button>
                          </>
                        )}

                        {(raw === "IN_TRANSIT" || raw === "REROUTED") && (
                          <Button
                            variant="filled"
                            busy={busy === "dl" + m.match.id}
                            onClick={() =>
                              run("dl" + m.match.id, () => api.markDelivered(m.match.id)).then(() =>
                                toast.show({ tone: "success", title: "Marked as delivered", body: `${shelterName(m)} will confirm the handover.` }),
                              )
                            }
                          >
                            <Icon name="delivered" size={16} /> Mark delivered
                          </Button>
                        )}

                        {raw === "RETURNING_TO_COLLECTION_POINT" && api.confirmDeliveryReturn && (
                          <Button
                            variant="filled"
                            busy={busy === "ret-conf-" + m.match.id}
                            onClick={() =>
                              run("ret-conf-" + m.match.id, () =>
                                api.confirmDeliveryReturn!(m.match.id, {
                                  returnedQuantity: m.match.returnWorkflow?.returnQuantity || qty,
                                  note: "Returned items to collection point",
                                }),
                              ).then(() => toast.show({ tone: "success", title: "Return confirmed" }))
                            }
                          >
                            <Icon name="check" size={16} /> Confirm return at collection point
                          </Button>
                        )}

                        {raw === "DELIVERED" && (
                          <span className="muted small-text">Waiting for {shelterName(m)} to confirm they received it.</span>
                        )}

                        {tab === "active" && raw !== "DELIVERED" && (
                          <Button
                            variant={isNavOpen ? "filled" : "gray"}
                            className="btn-small"
                            onClick={() => setNavDeliveryId(isNavOpen ? null : m.match.id)}
                          >
                            <Icon name="locate" size={15} /> {isNavOpen ? "Stop live GPS" : "Live GPS & Route"}
                          </Button>
                        )}

                        {target && raw !== "DELIVERED" && (
                          <a className="btn btn-plain" href={`https://www.openstreetmap.org/directions?route=%3B${target.lat}%2C${target.lng}`} target="_blank" rel="noreferrer">
                            <Icon name="navigate" size={16} /> External map
                          </a>
                        )}
                      </div>
                    )}
                  </div>
                  {pts.length > 0 && (
                    <MapView
                      points={pts}
                      height={260}
                      routeGeometry={liveRouteInfo?.route?.geometry ?? null}
                      isLiveRoute={Boolean(liveRouteInfo?.isLiveRoute)}
                    />
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      <Sheet
        open={!!returnTarget}
        onClose={() => setReturnTarget(null)}
        title="Return items to collection point"
        subtitle={returnTarget ? `Original donor: ${returnTarget.donation.donorName} (${returnTarget.match.pickupAddress})` : undefined}
        footer={
          <>
            <Button variant="gray" onClick={() => setReturnTarget(null)}>
              Cancel
            </Button>
            <Button variant="filled" busy={busy === "ret-req"} onClick={submitReturnRequest}>
              Request return
            </Button>
          </>
        }
      >
        <div className="form">
          <TextField label="Quantity to return" type="number" value={returnQty} onChange={(e) => setReturnQty(e.target.value)} />
          <TextField label="Reason" value={returnReason} onChange={(e) => setReturnReason(e.target.value)} />
          <p className="sheet-text">Delivery will remain open until return at the collection point is confirmed.</p>
        </div>
      </Sheet>

      <Sheet
        open={!!altTarget}
        onClose={() => setAltTarget(null)}
        title="Reroute to another eligible shelter"
        subtitle={altTarget ? `${plural(altTarget.match.affectedQuantity || altTarget.match.quantity || altTarget.donation.quantity, altTarget.donation.category)}` : undefined}
      >
        {altLoading ? (
          <SkeletonRows n={3} />
        ) : altError ? (
          <p className="input-error">{altError}</p>
        ) : altOptions.length === 0 ? (
          <Empty
            icon="shelter"
            title="Resolution pending — no eligible shelters found"
            body="No other active shelters currently need this category. You can return the items to the original collection point instead."
            action={
              altTarget && (
                <Button
                  variant="filled"
                  onClick={() => {
                    const target = altTarget;
                    setAltTarget(null);
                    openReturnSheet(target);
                  }}
                >
                  Return to collection point
                </Button>
              )
            }
          />
        ) : (
          <div className="group">
            {altOptions.map((opt) => (
              <div className="row" key={opt.requestId}>
                <span className="row-main">
                  <span className="row-title">
                    {opt.shelterName}
                    {opt.recommended && <span className="pill small tone-blue" style={{ marginLeft: 8 }}>Recommended</span>}
                  </span>
                  <span className="row-sub">
                    {opt.address}
                    {opt.distanceKm != null ? ` · ${opt.distanceKm} km away` : ""}
                    {opt.estimatedMinutes != null ? ` (~${opt.estimatedMinutes} min)` : ""}
                    {` · Needs ${opt.remainingRequiredQuantity}`}
                  </span>
                </span>
                <Button
                  variant="filled"
                  className="btn-small"
                  busy={busy === "alt-" + opt.shelterId}
                  onClick={() => selectAlternative(opt)}
                >
                  Request acceptance
                </Button>
              </div>
            ))}
          </div>
        )}
      </Sheet>
    </Page>
  );
}
