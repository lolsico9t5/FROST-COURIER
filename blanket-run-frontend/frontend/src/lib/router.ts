import { useEffect, useState } from "react";
import type { Role } from "../api";

export const PUBLIC_ROUTES = ["home", "signin", "signup", "verify", "forgot"] as const;
export const APP_ROUTES = [
  "donor",
  "donor-donations",
  "donor-find",
  "donor-matches",
  "vol-stock",
  "vol-pickups",
  "vol-shelters",
  "shelter-needs",
  "shelter-incoming",
  "admin",
  "admin-users",
  "admin-donations",
  "admin-needs",
  "admin-pickups",
  "profile",
] as const;

export type PublicRoute = (typeof PUBLIC_ROUTES)[number];
export type AppRoute = (typeof APP_ROUTES)[number];
export type Route = PublicRoute | AppRoute;

export const HOME: Record<Role, AppRoute> = {
  DONOR: "donor",
  VOLUNTEER: "vol-stock",
  SHELTER: "shelter-needs",
  ADMIN: "admin",
};

export interface Location {
  route: Route | null;
  params: URLSearchParams;
}

export function parse(hash = location.hash): Location {
  const [path, query = ""] = hash.replace(/^#/, "").split("?");
  const all: readonly string[] = [...PUBLIC_ROUTES, ...APP_ROUTES];
  return { route: all.includes(path) ? (path as Route) : null, params: new URLSearchParams(query) };
}

export function href(route: Route, params?: Record<string, string>) {
  const q = params ? new URLSearchParams(params).toString() : "";
  return `#${route}${q ? `?${q}` : ""}`;
}

export function navigate(route: Route, params?: Record<string, string>) {
  const next = href(route, params);
  if (location.hash !== next) location.hash = next;
}

export function useLocation(): Location {
  const [loc, setLoc] = useState<Location>(() => parse());
  useEffect(() => {
    const on = () => setLoc(parse());
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  return loc;
}
