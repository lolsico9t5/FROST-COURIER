import { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import { MapContainer, Marker, Polyline, Popup, TileLayer, useMap, useMapEvents } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import { Icon } from "./Icon";

export const MADURAI: [number, number] = [9.9252, 78.1198];

const pinIcon = (tone = "accent") =>
  L.divIcon({
    className: "map-pin-wrap",
    html: `<span class="map-pin map-pin-${tone}"><span></span></span>`,
    iconSize: [30, 40],
    iconAnchor: [15, 38],
    popupAnchor: [0, -34],
  });

function Tiles() {
  return <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" maxZoom={19} />;
}

function Recenter({ at, zoom }: { at: [number, number]; zoom?: number }) {
  const map = useMap();
  useEffect(() => {
    map.setView(at, zoom ?? Math.max(map.getZoom(), 14), { animate: true });
  }, [at[0], at[1]]);
  return null;
}

function ClickToPlace({ onPick }: { onPick: (lat: number, lng: number) => void }) {
  useMapEvents({
    click(e) {
      onPick(e.latlng.lat, e.latlng.lng);
    },
  });
  return null;
}

export async function reverseGeocode(lat: number, lng: number): Promise<{ line: string; city?: string; pincode?: string } | null> {
  try {
    const res = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat.toFixed(6)}&lon=${lng.toFixed(6)}&zoom=18&addressdetails=1`, {
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return null;
    const j = (await res.json()) as { display_name?: string; address?: Record<string, string> };
    const a = j.address ?? {};
    const line = [a.house_number, a.road, a.neighbourhood ?? a.suburb].filter(Boolean).join(", ") || j.display_name?.split(",").slice(0, 3).join(",") || "";
    return { line, city: a.city ?? a.town ?? a.village ?? a.county, pincode: a.postcode };
  } catch {
    return null;
  }
}

export function MapPicker({
  lat,
  lng,
  onChange,
  height = 300,
}: {
  lat?: number | null;
  lng?: number | null;
  onChange: (lat: number, lng: number, source: "map" | "gps") => void;
  height?: number;
}) {
  const has = lat != null && lng != null;
  const at: [number, number] = has ? [lat!, lng!] : MADURAI;
  const markerRef = useRef<L.Marker | null>(null);
  const [locating, setLocating] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const icon = useMemo(() => pinIcon(), []);

  const locate = () => {
    if (!navigator.geolocation) {
      setGpsError("Your browser can't share its location. Drop the pin on the map instead.");
      return;
    }
    setLocating(true);
    setGpsError(null);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setLocating(false);
        onChange(p.coords.latitude, p.coords.longitude, "gps");
      },
      () => {
        setLocating(false);
        setGpsError("We couldn't get your location. Check the browser permission, or drop the pin on the map.");
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };

  return (
    <div className="map-picker">
      <div className="map-frame" style={{ height }}>
        <MapContainer center={at} zoom={has ? 15 : 13} scrollWheelZoom={false} style={{ height: "100%", width: "100%" }}>
          <Tiles />
          <ClickToPlace onPick={(a, b) => onChange(a, b, "map")} />
          {has && (
            <>
              <Recenter at={at} />
              <Marker
                position={at}
                draggable
                icon={icon}
                ref={markerRef}
                eventHandlers={{
                  dragend: () => {
                    const p = markerRef.current?.getLatLng();
                    if (p) onChange(p.lat, p.lng, "map");
                  },
                }}
              />
            </>
          )}
        </MapContainer>
        {!has && <span className="map-hint">Click the map to drop a pin</span>}
      </div>
      <div className="map-tools">
        <button type="button" className="btn btn-gray btn-small" onClick={locate} disabled={locating}>
          <Icon name="locate" size={16} />
          {locating ? "Finding you…" : "Use my current location"}
        </button>
        <span className="map-coords">{has ? `${lat!.toFixed(5)}, ${lng!.toFixed(5)}` : "No pin yet"}</span>
      </div>
      {gpsError && <p className="input-error">{gpsError}</p>}
    </div>
  );
}

export interface MapPoint {
  id: string;
  lat: number;
  lng: number;
  title: string;
  sub?: string;
  tone?: "accent" | "dark" | "live";
}

function FitAll({ points }: { points: MapPoint[] }) {
  const map = useMap();
  useEffect(() => {
    if (points.length === 1) map.setView([points[0].lat, points[0].lng], 14);
    else if (points.length > 1) map.fitBounds(L.latLngBounds(points.map((p) => [p.lat, p.lng] as [number, number])), { padding: [36, 36] });
  }, [points.map((p) => p.id + p.lat + p.lng).join("|")]);
  return null;
}

export function MapView({
  points,
  height = 260,
  routeGeometry,
  isLiveRoute = true,
}: {
  points: MapPoint[];
  height?: number;
  routeGeometry?: [number, number][] | null;
  isLiveRoute?: boolean;
}) {
  const icons = useMemo(
    () => ({
      accent: pinIcon("accent"),
      dark: pinIcon("dark"),
      live: pinIcon("accent"),
    }),
    [],
  );
  const polyPositions = useMemo(
    () =>
      Array.isArray(routeGeometry) && routeGeometry.length >= 2
        ? routeGeometry.map(([lng, lat]) => [lat, lng] as [number, number])
        : null,
    [routeGeometry],
  );
  return (
    <div className="map-frame" style={{ height }}>
      <MapContainer center={points[0] ? [points[0].lat, points[0].lng] : MADURAI} zoom={13} scrollWheelZoom={false} style={{ height: "100%", width: "100%" }}>
        <Tiles />
        <FitAll points={points} />
        {polyPositions && (
          <Polyline
            positions={polyPositions}
            pathOptions={{
              color: isLiveRoute ? "#2563eb" : "#64748b",
              weight: isLiveRoute ? 4 : 3,
              dashArray: isLiveRoute ? undefined : "6 6",
              opacity: 0.85,
            }}
          />
        )}
        {points.map((p) => (
          <Marker key={p.id} position={[p.lat, p.lng]} icon={icons[p.tone ?? "accent"]}>
            <Popup>
              <strong>{p.title}</strong>
              {p.sub && <div>{p.sub}</div>}
            </Popup>
          </Marker>
        ))}
      </MapContainer>
    </div>
  );
}
