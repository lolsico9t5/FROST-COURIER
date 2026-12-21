import { useState } from "react";
import { api, type VolunteerShelterView } from "../../api";
import { CATEGORY_ICON, Icon } from "../../components/Icon";
import { MapView } from "../../components/Map";
import { Sheet } from "../../components/Sheet";
import { PriorityPill, VerifiedBadge } from "../../components/status";
import { Button, Empty, Page, Panel, SkeletonRows } from "../../components/ui";
import { href, navigate } from "../../lib/router";
import { useBoard, useData } from "../../lib/useData";
import { byPriority } from "../../lib/views";

function formatCat(cat: string): string {
  const u = (cat || "").toUpperCase();
  if (u === "BLANKETS") return "Blankets";
  if (u === "JACKETS") return "Jackets";
  if (u === "SLEEPING_BAGS") return "Sleeping Bags";
  if (u === "WINTER_KITS") return "Winter Kits";
  return cat;
}

export function VolunteerShelters() {
  const board = useBoard();
  const sheltersRes = useData(
    () =>
      api.listVolunteerShelters
        ? api.listVolunteerShelters()
        : Promise.resolve({ shelters: [] as VolunteerShelterView[], total: 0 }),
    [],
  );
  const [selected, setSelected] = useState<VolunteerShelterView | null>(null);

  // Use live /volunteer/shelters data when available, or fall back to board.needs in demo mode
  const liveShelters = sheltersRes.data?.shelters;
  const shelters: VolunteerShelterView[] =
    liveShelters && liveShelters.length > 0
      ? liveShelters
      : (() => {
          const open = (board.data?.needs ?? []).filter((n) => n.status === "ACTIVE").sort(byPriority);
          const grouped = new Map<string, VolunteerShelterView>();
          for (const n of open) {
            if (!grouped.has(n.shelterId)) {
              grouped.set(n.shelterId, {
                shelterId: n.shelterId,
                shelterName: n.shelterName,
                isVerifiedNGO: Boolean(n.isVerifiedNGO),
                address: n.locationText || "",
                latitude: n.lat ?? null,
                longitude: n.lng ?? null,
                activeNeedsCount: 0,
                totalRemainingNeed: 0,
                requirements: [],
              });
            }
            const entry = grouped.get(n.shelterId)!;
            const rem = Math.max(0, n.quantityNeeded - n.quantityFulfilled);
            entry.activeNeedsCount += 1;
            entry.totalRemainingNeed += rem;
            entry.requirements.push({
              requestId: n.id,
              itemCategory: n.category,
              quantityRequired: n.quantityNeeded,
              receivedQuantity: n.quantityFulfilled,
              committedQuantity: 0,
              remainingQuantity: rem,
              priority: n.priority,
              status: n.status,
              receivingLocation: { address: n.locationText || "", latitude: n.lat ?? null, longitude: n.lng ?? null },
            });
          }
          return [...grouped.values()];
        })();

  const loading = sheltersRes.loading && board.loading;
  const error = sheltersRes.error || board.error;

  return (
    <Page
      title="Shelters"
      subtitle="Eligible verified shelters with active winter-aid requirements."
      actions={
        <div className="pickup-actions">
          <Button variant="gray" onClick={() => navigate("vol-stock")}>
            <Icon name="stock" size={16} /> Available Pickups
          </Button>
          <Button variant="filled" onClick={() => navigate("vol-pickups")}>
            <Icon name="pickups" size={16} /> My Deliveries
          </Button>
        </div>
      }
    >
      {error ? (
        <Panel title="Could not load eligible shelters">
          <div className="row">
            <span className="row-main">
              <span className="row-title">{error.message}</span>
            </span>
            <Button
              variant="filled"
              onClick={() => {
                sheltersRes.reload();
                board.reload();
              }}
            >
              Retry
            </Button>
          </div>
        </Panel>
      ) : loading ? (
        <SkeletonRows n={4} />
      ) : shelters.length === 0 ? (
        <Empty
          icon="shelter"
          title="No open shelter requests"
          body="All verified shelters' active needs are currently covered. Check Available Pickups or My Deliveries."
          action={
            <a className="btn btn-filled" href={href("vol-stock")}>
              Open Available Pickups
            </a>
          }
        />
      ) : (
        <div className="cards">
          {shelters.map((s, i) => (
            <section
              className="card request-card"
              key={s.shelterId}
              style={{ ["--i" as string]: i, cursor: "pointer" }}
              onClick={() => setSelected(s)}
            >
              <div className="card-head">
                <div>
                  <h3>
                    {s.shelterName} {s.isVerifiedNGO && <VerifiedBadge small />}
                  </h3>
                  <p className="muted">
                    <Icon name="pin" size={13} /> {s.address || [s.city, s.state].filter(Boolean).join(", ") || "Receiving address on file"}
                    {s.distanceKm != null ? ` · ${s.distanceKm} km away` : ""}
                  </p>
                </div>
                <Button
                  variant="plain"
                  className="btn-small"
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelected(s);
                  }}
                >
                  Details
                </Button>
              </div>
              <div className="need-list">
                {s.requirements.map((r) => {
                  const catLabel = formatCat(r.itemCategory);
                  const pctReceived = r.quantityRequired > 0 ? Math.min(100, (r.receivedQuantity / r.quantityRequired) * 100) : 0;
                  const pctCommitted = r.quantityRequired > 0 ? Math.min(100 - pctReceived, (r.committedQuantity / r.quantityRequired) * 100) : 0;
                  const prio = r.priority === "HIGH" ? "HIGH" : r.priority === "LOW" ? "LOW" : "MEDIUM";
                  return (
                    <div className="need-row" key={r.requestId}>
                      <span className="glyph tone-blue-bg small">
                        <Icon name={CATEGORY_ICON[catLabel] ?? "stock"} size={16} />
                      </span>
                      <span className="need-main">
                        <span className="progress-top">
                          <strong>{r.itemName ? `${catLabel} (${r.itemName})` : catLabel}</strong>
                          <PriorityPill priority={prio} small />
                        </span>
                        <span className="progress stacked">
                          <span style={{ width: `${pctReceived}%` }} />
                          <span className="coming" style={{ width: `${pctCommitted}%` }} />
                        </span>
                        <span className="need-meta">
                          {r.receivedQuantity} of {r.quantityRequired} received · {r.committedQuantity} committed · {r.remainingQuantity} still needed
                        </span>
                      </span>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      <Sheet
        open={!!selected}
        onClose={() => setSelected(null)}
        title={selected?.shelterName ?? "Shelter details"}
        subtitle={selected ? `${selected.address || [selected.city, selected.state].filter(Boolean).join(", ")}` : undefined}
        footer={
          <>
            <Button variant="gray" onClick={() => setSelected(null)}>
              Close
            </Button>
            <Button
              variant="filled"
              onClick={() => {
                setSelected(null);
                navigate("vol-stock");
              }}
            >
              View Available Pickups
            </Button>
          </>
        }
      >
        {selected && (
          <div className="form">
            <p className="sheet-text">
              {selected.isVerifiedNGO ? "Verified NGO Shelter · " : ""}
              {selected.activeNeedsCount} active requirement(s) · {selected.totalRemainingNeed} items still needed.
            </p>
            {selected.latitude != null && selected.longitude != null && (
              <MapView
                points={[
                  {
                    id: selected.shelterId,
                    lat: selected.latitude,
                    lng: selected.longitude,
                    title: selected.shelterName,
                    sub: selected.address,
                    tone: "dark",
                  },
                ]}
                height={200}
              />
            )}
            <div className="group">
              {selected.requirements.map((r) => (
                <div className="row" key={r.requestId}>
                  <span className="row-main">
                    <span className="row-title">
                      {formatCat(r.itemCategory)} {r.itemName ? `— ${r.itemName}` : ""}
                    </span>
                    <span className="row-sub">
                      Needs {r.remainingQuantity} more ({r.receivedQuantity} received / {r.quantityRequired} total)
                      {r.receivingLocation?.address ? ` · Drop-off: ${r.receivingLocation.address}` : ""}
                    </span>
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </Sheet>
    </Page>
  );
}
