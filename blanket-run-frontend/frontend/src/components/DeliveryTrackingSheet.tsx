import { useEffect } from "react";
import { api, type DeliveryTracking } from "../api";
import { ago, dateTime } from "../lib/format";
import { useData } from "../lib/useData";
import { Icon } from "./Icon";
import { MapView } from "./Map";
import { Sheet } from "./Sheet";
import { Button, Empty, SkeletonRows } from "./ui";

export function DeliveryTrackingSheet({
  deliveryId,
  onClose,
}: {
  deliveryId: string | null;
  onClose: () => void;
}) {
  const { data, error, loading, reload } = useData<DeliveryTracking | null>(
    () => (deliveryId && api.getDeliveryTracking ? api.getDeliveryTracking(deliveryId) : Promise.resolve(null)),
    [deliveryId],
    false,
  );

  useEffect(() => {
    if (!deliveryId || !api.getDeliveryTracking) return;
    const timer = setInterval(() => {
      reload();
    }, 8000);
    return () => clearInterval(timer);
  }, [deliveryId, reload]);

  const points = [
    data?.pickupLocation?.latitude != null && data?.pickupLocation?.longitude != null
      ? {
          id: "pickup",
          lat: data.pickupLocation.latitude,
          lng: data.pickupLocation.longitude,
          title: "Collection Point",
          sub: data.pickupLocation.address ?? "",
          tone: "dark" as const,
        }
      : null,
    data?.liveLocation?.latitude != null && data?.liveLocation?.longitude != null
      ? {
          id: "volunteer",
          lat: data.liveLocation.latitude,
          lng: data.liveLocation.longitude,
          title: data.volunteerName || "Volunteer",
          sub: data.liveLocation.updatedAt ? `Updated ${ago(data.liveLocation.updatedAt)}` : "Live location",
          tone: "accent" as const,
        }
      : null,
    data?.receivingLocation?.latitude != null && data?.receivingLocation?.longitude != null
      ? {
          id: "shelter",
          lat: data.receivingLocation.latitude,
          lng: data.receivingLocation.longitude,
          title: "Shelter Destination",
          sub: data.receivingLocation.address ?? "",
          tone: "dark" as const,
        }
      : null,
  ].filter(Boolean) as { id: string; lat: number; lng: number; title: string; sub: string; tone: "accent" | "dark" }[];

  const isFallbackRoute = data?.route?.source && data.route.source !== "OPENROUTESERVICE";

  return (
    <Sheet
      open={!!deliveryId}
      onClose={onClose}
      title="Live delivery tracking"
      subtitle={data ? `Status: ${data.deliveryStatus} · Progress: ${data.routeProgressPercent ?? 0}%` : "Fetching latest route and location"}
      footer={
        <Button variant="tinted" onClick={reload}>
          Refresh now
        </Button>
      }
    >
      {loading && !data ? (
        <SkeletonRows n={3} />
      ) : error && !data ? (
        <Empty
          icon="alert"
          title="Couldn't load tracking"
          body={error.message}
          action={
            <Button variant="tinted" onClick={reload}>
              Retry
            </Button>
          }
        />
      ) : !data ? (
        <Empty icon="route" title="Tracking unavailable" body="No tracking data found for this delivery." />
      ) : (
        <div className="form">
          <dl className="facts">
            <div>
              <dt>
                <Icon name="person" size={15} /> Volunteer
              </dt>
              <dd>{data.volunteerName || "Not assigned yet"}</dd>
            </div>
            <div>
              <dt>
                <Icon name="route" size={15} /> Progress
              </dt>
              <dd>
                {data.routeProgressPercent ?? 0}%
                {data.remainingMinutes != null ? ` · ~${data.remainingMinutes} min remaining` : ""}
              </dd>
            </div>
            <div>
              <dt>
                <Icon name="clock" size={15} /> Last update
              </dt>
              <dd>
                {data.liveLocation?.updatedAt
                  ? `${dateTime(data.liveLocation.updatedAt)} (${ago(data.liveLocation.updatedAt)})`
                  : "No volunteer GPS update yet"}
              </dd>
            </div>
            {data.liveLocation && (
              <div>
                <dt>
                  <Icon name="pin" size={15} /> Coordinates
                </dt>
                <dd>
                  {data.liveLocation.latitude.toFixed(5)}, {data.liveLocation.longitude.toFixed(5)}
                  {data.isLocationStale && <span className="pill small tone-orange" style={{ marginLeft: 8 }}>Stale</span>}
                </dd>
              </div>
            )}
          </dl>

          {!data.liveLocation && (
            <div className="callout tone-orange" role="status">
              <Icon name="alert" size={18} />
              <div>
                <strong>Volunteer location unavailable</strong>
                <p>The volunteer has not published a live GPS coordinate yet.</p>
              </div>
            </div>
          )}

          {data.liveLocation && data.isLocationStale && (
            <div className="callout tone-orange" role="status">
              <Icon name="alert" size={18} />
              <div>
                <strong>Location update is stale</strong>
                <p>No recent GPS update in the last 5 minutes.</p>
              </div>
            </div>
          )}

          {isFallbackRoute && (
            <p className="muted small-text">
              Note: Road-routing API key is not configured; progress uses fallback straight-line geometry.
            </p>
          )}

          {points.length > 0 && <MapView points={points} height={260} />}
        </div>
      )}
    </Sheet>
  );
}
