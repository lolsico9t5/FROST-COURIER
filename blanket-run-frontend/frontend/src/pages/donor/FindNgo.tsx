import { useMemo, useState } from "react";
import { onTheWay, plural, remaining } from "../../api";
import { CATEGORY_ICON, Icon } from "../../components/Icon";
import { MapView } from "../../components/Map";
import { PriorityPill, VerifiedBadge } from "../../components/status";
import { Empty, Page } from "../../components/ui";
import { href } from "../../lib/router";
import { useBoard } from "../../lib/useData";
import { byPriority } from "../../lib/views";

type Chip = "active" | "verified" | "high";

export function FindNgo() {
  const { data } = useBoard();
  const [q, setQ] = useState("");
  const [on, setOn] = useState<Record<Chip, boolean>>({ active: true, verified: false, high: false });
  const [showMap, setShowMap] = useState(true);

  const needs = useMemo(() => {
    if (!data) return [];
    const term = q.trim().toLowerCase();
    return data.needs
      .filter((n) => (on.active ? n.status === "ACTIVE" && remaining(n) > 0 : true))
      .filter((n) => (on.verified ? n.isVerifiedNGO : true))
      .filter((n) => (on.high ? n.priority === "HIGH" : true))
      .filter((n) => !term || [n.shelterName, n.category, n.locationText].some((s) => s?.toLowerCase().includes(term)))
      .sort(byPriority);
  }, [data, q, on]);

  const toggle = (c: Chip) => setOn((x) => ({ ...x, [c]: !x[c] }));
  const points = needs.filter((n) => n.lat != null).reduce<{ id: string; lat: number; lng: number; title: string; sub: string; tone: "accent" | "dark" }[]>((acc, n) => {
    if (!acc.some((p) => p.id === n.shelterId)) acc.push({ id: n.shelterId, lat: n.lat!, lng: n.lng!, title: n.shelterName, sub: n.locationText ?? "", tone: n.priority === "HIGH" ? "dark" : "accent" });
    return acc;
  }, []);

  return (
    <Page title="Find NGO" subtitle="Shelters and NGOs asking for winter essentials. Pick one and your donation goes straight to them.">
      <div className="filter-bar">
        <label className="search">
          <Icon name="search" size={18} />
          <input type="search" placeholder="Search by shelter, item or area" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search shelters" />
        </label>
        <div className="chip-row" role="group" aria-label="Filters">
          <button className={`chip${on.active ? " on" : ""}`} aria-pressed={on.active} onClick={() => toggle("active")}>
            <Icon name="needs" size={14} /> Active needs
          </button>
          <button className={`chip${on.verified ? " on" : ""}`} aria-pressed={on.verified} onClick={() => toggle("verified")}>
            <Icon name="verified" size={14} /> Verified NGOs
          </button>
          <button className={`chip${on.high ? " on" : ""}`} aria-pressed={on.high} onClick={() => toggle("high")}>
            <Icon name="alert" size={14} /> High priority
          </button>
          <button className={`chip${showMap ? " on" : ""}`} aria-pressed={showMap} onClick={() => setShowMap((s) => !s)}>
            <Icon name="pin" size={14} /> Map
          </button>
        </div>
      </div>

      {showMap && points.length > 0 && (
        <div className="panel map-panel">
          <MapView points={points} height={260} />
        </div>
      )}

      {!data ? (
        <div className="ngo-grid">
          {[0, 1, 2, 3].map((i) => (
            <div className="ngo-card skeleton" key={i} style={{ height: 230 }} />
          ))}
        </div>
      ) : needs.length === 0 ? (
        <Empty icon="search" title="No shelters match" body="Try clearing a filter or searching for another area." />
      ) : (
        <div className="ngo-grid">
          {needs.map((n, i) => {
            const coming = onTheWay(n, data.matches, data.donations);
            const pct = Math.round((n.quantityFulfilled / n.quantityNeeded) * 100);
            const pctComing = Math.min(100 - pct, Math.round((coming / n.quantityNeeded) * 100));
            return (
              <article className={`ngo-card${n.priority === "HIGH" ? " urgent" : ""}`} key={n.id} style={{ ["--i" as string]: i }}>
                <div className="ngo-top">
                  <span className="glyph tone-blue-bg">
                    <Icon name={CATEGORY_ICON[n.category] ?? "stock"} size={20} />
                  </span>
                  <PriorityPill priority={n.priority} small />
                </div>
                <h3>
                  {n.shelterName} {n.isVerifiedNGO && <VerifiedBadge small />}
                </h3>
                <p className="muted">
                  <Icon name="pin" size={14} /> {n.locationText}
                </p>
                <div className="progress-top">
                  <span>{n.category}</span>
                  <span>
                    {n.quantityFulfilled} of {n.quantityNeeded} received
                  </span>
                </div>
                <span className="progress stacked" role="img" aria-label={`${n.quantityFulfilled} received and ${coming} on the way, of ${n.quantityNeeded}`}>
                  <span style={{ width: `${pct}%` }} />
                  <span className="coming" style={{ width: `${pctComing}%` }} />
                </span>
                <p className="ngo-note">
                  {n.status === "FULFILLED" || remaining(n) === 0 ? "Fully covered. Thank you." : `Still needs ${plural(remaining(n), n.category)}${coming ? `, ${coming} on the way` : ""}`}
                </p>
                {n.status === "ACTIVE" && remaining(n) > 0 && (
                  <a className="btn btn-filled btn-small" href={href("donor-donations", { need: n.id })}>
                    Donate to this need
                  </a>
                )}
              </article>
            );
          })}
        </div>
      )}
    </Page>
  );
}
