import {
  ApiError,
  type ActivityLog,
  type Api,
  type ApiErrorCode,
  type Board,
  type Donation,
  type DonationStatus,
  type DonorNotification,
  type MatchPickup,
  type AlternativeShelterOption,
  type DeliveryRouteInfo,
  type DeliveryTracking,
  type VolunteerNotification,
  type VolunteerShelterView,
  type MatchStatus,
  type NeedPriority,
  type SavedAddress,
  type ShelterNeed,
  type SignInEvent,
  type UserProfile,
} from "./types";

const TOKEN_KEY = "frostcourier.jwt";
const ROLE_KEY = "frostcourier.role";
const USER_KEY = "frostcourier.user";
const DEFAULT_API_BASE_URL = "http://localhost:5000/api";

export const API_BASE_URL = String(
  import.meta.env.VITE_API_BASE_URL || DEFAULT_API_BASE_URL,
).replace(/\/+$/, "");

export function getStoredToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string): void {
  try {
    localStorage.setItem(TOKEN_KEY, token);
  } catch {
    /* ignore */
  }
}

export function clearStoredToken(): void {
  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* ignore */
  }
}

function getStoredRole(): UserProfile["role"] | null {
  try {
    const role = localStorage.getItem(ROLE_KEY);
    if (
      role === "DONOR" ||
      role === "SHELTER" ||
      role === "VOLUNTEER" ||
      role === "ADMIN"
    ) return role;
    return null;
  } catch {
    return null;
  }
}

function clearSessionStorage(): void {
  clearStoredToken();
  try {
    localStorage.removeItem(ROLE_KEY);
    localStorage.removeItem(USER_KEY);
  } catch {
    /* ignore */
  }
}

function getStoredUserSnapshot(): UserProfile | null {
  try {
    const raw = localStorage.getItem(USER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as UserProfile;
    return parsed && parsed.userId && parsed.role ? parsed : null;
  } catch {
    return null;
  }
}

function setStoredUserSnapshot(user: UserProfile): void {
  try {
    localStorage.setItem(USER_KEY, JSON.stringify(user));
  } catch {
    /* ignore */
  }
}

function decodeJwtClaims(token: string): { sub?: string; email?: string; role?: UserProfile["role"]; exp?: number } | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const json = decodeURIComponent(
      atob(base64)
        .split("")
        .map((c) => `%${c.charCodeAt(0).toString(16).padStart(2, "0")}`)
        .join(""),
    );
    return JSON.parse(json) as { sub?: string; email?: string; role?: UserProfile["role"]; exp?: number };
  } catch {
    return null;
  }
}

function setStoredRole(role: UserProfile["role"]): void {
  try {
    localStorage.setItem(ROLE_KEY, role);
  } catch {
    /* ignore */
  }
}

export type HttpMethod = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

export interface ExpressRequestOptions {
  method?: HttpMethod;
  body?: unknown;
  query?: Record<string, string | number | boolean | null | undefined>;
  headers?: Record<string, string>;
  auth?: boolean;
  signal?: AbortSignal;
}

function mapStatusToErrorCode(
  status: number,
  message: string,
): ApiErrorCode {
  if (status === 401) return "UNAUTHENTICATED";

  if (status === 403) {
    const lower = message.toLowerCase();
    if (lower.includes("pending") || lower.includes("approval"))
      return "PENDING_APPROVAL";
    if (lower.includes("rejected")) return "REJECTED";
    if (lower.includes("deactivated")) return "DEACTIVATED";
    return "FORBIDDEN";
  }

  if (status === 404) return "NOT_FOUND";
  if (status === 409) return "CONFLICT";
  if (status === 501) return "NOT_CONFIGURED";

  return "UNKNOWN";
}

function buildUrl(
  path: string,
  query?: ExpressRequestOptions["query"],
): string {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const url = new URL(`${API_BASE_URL}${normalizedPath}`);

  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null && value !== "") {
        url.searchParams.set(key, String(value));
      }
    }
  }

  return url.toString();
}

export async function expressRequest<T = unknown>(
  path: string,
  options: ExpressRequestOptions = {},
): Promise<T> {
  const {
    method = "GET",
    body,
    query,
    headers = {},
    auth = true,
    signal,
  } = options;

  const requestHeaders: Record<string, string> = {
    Accept: "application/json",
    ...headers,
  };

  if (body !== undefined) {
    requestHeaders["Content-Type"] = "application/json";
  }

  if (auth) {
    const token = getStoredToken();
    if (token) {
      requestHeaders.Authorization = `Bearer ${token}`;
    }
  }

  let response: Response;

  try {
    response = await fetch(buildUrl(path, query), {
      method,
      headers: requestHeaders,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal,
    });
  } catch (err) {
    const message =
      err instanceof Error && err.name === "AbortError"
        ? "Request was cancelled."
        : `Unable to reach the FrostCourier API at ${API_BASE_URL}.`;

    throw new ApiError(0, "UNKNOWN", message);
  }

  const responseText = await response.text();

  let parsed: Record<string, unknown> | null = null;

  if (responseText) {
    try {
      parsed = JSON.parse(responseText) as Record<string, unknown>;
    } catch {
      parsed = null;
    }
  }

  if (!response.ok) {
    const fieldMessages =
      parsed && Array.isArray(parsed.errors)
        ? parsed.errors
            .map((e) =>
              e && typeof e === "object" && "message" in e && typeof e.message === "string"
                ? e.message
                : "",
            )
            .filter(Boolean)
        : [];
    const message =
      (fieldMessages.length > 0
        ? fieldMessages.join(" ")
        : parsed && typeof parsed.message === "string" && parsed.message) ||
      `Request failed with status ${response.status}.`;

    throw new ApiError(
      response.status,
      mapStatusToErrorCode(response.status, message),
      message,
    );
  }

  return (parsed?.data ?? {}) as T;
}

interface BackendUser {
  userId: string;
  fullName: string;
  email: string;
  role: UserProfile["role"];
  phone?: string | null;
  approvalStatus?: UserProfile["approvalStatus"];
  accountStatus?: UserProfile["activeStatus"];
  details?: string | null;
  organizationName?: string | null;
  isVerifiedNGO?: boolean | null;
  proofKey?: string | null;
  createdAt?: string;
}

function mapUser(user: BackendUser): UserProfile {
  return {
    userId: user.userId,
    name: user.fullName,
    email: user.email,
    phone: user.phone ?? null,
    role: user.role,
    approvalStatus:
      user.approvalStatus ??
      (user.role === "DONOR" || user.role === "ADMIN"
        ? "APPROVED"
        : "PENDING"),
    activeStatus: user.accountStatus ?? "ACTIVE",
    details: user.details ?? null,
    organizationName: user.organizationName ?? null,
    isVerifiedNGO: user.isVerifiedNGO ?? null,
    proofKey:
      user.proofKey ??
      (user as { verificationDocument?: { originalFileName?: string; documentId?: string } | null })
        .verificationDocument?.originalFileName ??
      (user as { verificationDocument?: { originalFileName?: string; documentId?: string } | null })
        .verificationDocument?.documentId ??
      null,
    createdAt: user.createdAt ?? "",
  };
}

interface LoginResponse {
  user: BackendUser;
  token: string;
}

interface ProfileResponse {
  profile: BackendUser;
}

function profileEndpoint(role: UserProfile["role"]): string {
  switch (role) {
    case "DONOR":
      return "/donor/profile";
    case "SHELTER":
      return "/shelter/profile";
    case "VOLUNTEER":
      return "/volunteer/profile";
    default:
      throw new ApiError(
        501,
        "NOT_CONFIGURED",
        "Admin profile restoration is not configured.",
      );
  }
}

interface BackendAddress {
  addressId: string;
  donorId: string;
  label: string;
  addressLine: string;
  city?: string | null;
  postalCode?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  isDefault?: boolean | null;
}

interface BackendDonation {
  donationId: string;
  donorId: string;
  title?: string;
  category: string;
  quantity: number;
  unit?: string;
  condition?: string | null;
  description?: string | null;
  pickupLocation?: {
    addressText?: string;
    latitude?: number | null;
    longitude?: number | null;
  } | null;
  shelterNeedId?: string | null;
  targetShelterId?: string | null;
  targetShelterName?: string | null;
  collectionPoint?: {
    name?: string;
    address?: string;
    latitude?: number | null;
    longitude?: number | null;
  } | null;
  savedAddress?: {
    addressLine?: string;
    latitude?: number | null;
    longitude?: number | null;
  } | null;
  status: string;
  createdAt: string;
}

interface BackendMatch {
  matchId?: string;
  activityId?: string;
  donationId: string;
  requirementId?: string | null;
  shelterId?: string | null;
  shelterAddress?: string | null;
  status?: string;
  deliveryStatus?: string;
  matchedAt?: string | null;
  createdAt?: string;
}

interface BackendShelterReq {
  requirementId: string;
  shelterId: string;
  shelterName?: string;
  category: string;
  requiredQuantity: number;
  fulfilledQuantity?: number;
  priority?: string;
  status?: string;
  shelterAddress?: string;
}

interface BackendShelter {
  shelterId: string;
  name: string;
  address?: string;
  latitude?: number | null;
  longitude?: number | null;
  isVerified?: boolean;
  isActive?: boolean;
  requirements?: BackendShelterReq[];
}

function mapAddress(addr: BackendAddress): SavedAddress {
  return {
    id: addr.addressId,
    userId: addr.donorId,
    label: addr.label,
    addressLine: addr.addressLine,
    city: addr.city ?? null,
    pincode: addr.postalCode ?? null,
    lat: addr.latitude ?? null,
    lng: addr.longitude ?? null,
    isDefault: addr.isDefault ?? false,
  };
}

function formatCategoryLabel(cat?: string | null): string {
  const upper = (cat || "").toUpperCase();
  if (upper === "BLANKETS") return "Blankets";
  if (upper === "JACKETS") return "Jackets";
  if (upper === "SLEEPING_BAGS") return "Sleeping Bags";
  if (upper === "WINTER_KITS") return "Winter Kits";
  return cat || "Blankets";
}

function toBackendCategory(cat: string): string {
  const trimmed = cat.trim();
  const upper = trimmed.toUpperCase().replace(/\s+/g, "_");
  return upper;
}

function mapDonationStatus(status: string): DonationStatus {
  const upper = status.toUpperCase();
  if (upper === "RECEIVED") return "PENDING";
  if (
    upper === "PENDING" ||
    upper === "MATCHED" ||
    upper === "PICKUP_SCHEDULED" ||
    upper === "IN_TRANSIT" ||
    upper === "COMPLETED" ||
    upper === "CANCELLED"
  ) {
    return upper;
  }
  return "PENDING";
}

function mapDonation(d: BackendDonation, donorName = "You"): Donation {
  const loc = d.pickupLocation ?? d.savedAddress ?? d.collectionPoint;
  return {
    id: d.donationId,
    donorId: d.donorId,
    donorName,
    category: formatCategoryLabel(d.category),
    quantity: d.quantity,
    condition: d.condition ?? null,
    notes: d.description || null,
    addressText:
      d.pickupLocation?.addressText ||
      d.savedAddress?.addressLine ||
      d.collectionPoint?.address ||
      d.collectionPoint?.name ||
      "Drop-off at collection point",
    lat: loc?.latitude ?? null,
    lng: loc?.longitude ?? null,
    status: mapDonationStatus(d.status),
    createdAt: d.createdAt,
  };
}

function mapNeedPriority(priority?: string): NeedPriority {
  const upper = (priority || "").toUpperCase();
  if (upper === "HIGH" || upper === "URGENT") return "HIGH";
  if (upper === "LOW") return "LOW";
  return "MEDIUM";
}

function mapMatchStatus(status?: string): MatchStatus {
  const upper = (status || "").toUpperCase();
  if (upper === "COMPLETED" || upper === "RECEIPT_CONFIRMED" || upper === "RETURNED_TO_COLLECTION_POINT") return "COMPLETED";
  if (upper === "DELIVERED") return "DELIVERED";
  if (
    upper === "PICKED_UP" ||
    upper === "IN_TRANSIT" ||
    upper === "REROUTE_PENDING" ||
    upper === "REROUTED" ||
    upper === "RETURN_PENDING" ||
    upper === "RETURNING_TO_COLLECTION_POINT"
  ) {
    return "PICKED_UP";
  }
  if (upper === "MATCHED" || upper === "CONFIRMED" || upper === "VOLUNTEER_ASSIGNED" || upper === "EN_ROUTE_TO_PICKUP") {
    return "CONFIRMED";
  }
  return "PENDING";
}

interface BackendShelterRequest {
  requestId: string;
  shelterId: string;
  itemCategory: string;
  itemName?: string;
  quantityRequired: number;
  receivedQuantity?: number;
  committedQuantity?: number;
  priority?: string;
  status: string;
  receivingLocation?: {
    address?: string;
    latitude?: number | null;
    longitude?: number | null;
  } | null;
  createdAt: string;
}

interface BackendDeliveryTask {
  deliveryId: string;
  claimId?: string;
  donationId: string;
  requestId: string;
  shelterId: string;
  volunteerId?: string | null;
  itemCategory?: string;
  quantity?: number;
  originalQuantity?: number | null;
  routeProgressPercent?: number;
  halfwayReached?: boolean;
  cancellationReason?: string | null;
  affectedQuantity?: number | null;
  replacementQuantity?: number | null;
  replacementStatus?: string | null;
  replacementCategory?: string | null;
  status: string;
  pickupLocation?: {
    address?: string;
    latitude?: number | null;
    longitude?: number | null;
  } | null;
  receivingLocation?: {
    address?: string;
    latitude?: number | null;
    longitude?: number | null;
  } | null;
  createdAt?: string;
}

interface BackendDiscoverDonation {
  donationId: string;
  donorId?: string;
  donorName?: string;
  category?: string;
  item?: {
    title?: string;
    category?: string;
    unit?: string;
  };
  originalQuantity?: number;
  availableQuantity?: number;
  quantity?: number;
  notes?: string | null;
  pickupLocation?: {
    address?: string;
    name?: string;
    latitude?: number | null;
    longitude?: number | null;
  } | null;
  availabilityStatus?: string;
  donationStatus?: string;
  status?: string;
  createdAt?: string;
  postedAt?: string;
  datePosted?: string;
}

function mapShelterRequestToNeed(
  req: BackendShelterRequest,
  shelterName = "Your Shelter",
): ShelterNeed {
  return {
    id: req.requestId,
    shelterId: req.shelterId,
    shelterName,
    isVerifiedNGO: true,
    category: formatCategoryLabel(req.itemCategory),
    quantityNeeded: req.quantityRequired,
    quantityFulfilled: req.receivedQuantity ?? 0,
    priority: mapNeedPriority(req.priority),
    status: req.status === "FULFILLED" ? "FULFILLED" : "ACTIVE",
    locationText: req.receivingLocation?.address ?? null,
    lat: req.receivingLocation?.latitude ?? null,
    lng: req.receivingLocation?.longitude ?? null,
    createdAt: req.createdAt,
  };
}

function mapDeliveryToMatch(t: BackendDeliveryTask): MatchPickup {
  return {
    id: t.deliveryId,
    donationId: t.donationId,
    shelterNeedId: t.requestId,
    donorId: "",
    shelterId: t.shelterId,
    volunteerId: t.volunteerId ?? null,
    status: mapMatchStatus(t.status),
    pickupAddress: t.pickupLocation?.address ?? null,
    lat: t.pickupLocation?.latitude ?? t.receivingLocation?.latitude ?? null,
    lng: t.pickupLocation?.longitude ?? t.receivingLocation?.longitude ?? null,
    createdAt: t.createdAt,
    routeProgressPercent: t.routeProgressPercent ?? 0,
    halfwayReached: Boolean(t.halfwayReached) || (t.routeProgressPercent ?? 0) >= 50,
    quantity: t.quantity,
    originalQuantity: t.originalQuantity ?? null,
    isCancelled: (t.status || "").toUpperCase() === "CANCELLED",
    cancellationReason: t.cancellationReason ?? null,
    affectedQuantity: t.affectedQuantity ?? null,
    replacementQuantity: t.replacementQuantity ?? null,
    replacementStatus: t.replacementStatus ?? null,
    replacementCategory: t.replacementCategory ?? null,
  };
}

interface BackendVolunteerTask {
  deliveryId: string;
  donationId: string;
  requestId?: string | null;
  donorId?: string | null;
  donorName?: string | null;
  itemName?: string;
  itemCategory?: string;
  allocatedQuantity?: number;
  quantity?: number;
  originalQuantity?: number | null;
  affectedQuantity?: number | null;
  routeProgressPercent?: number;
  halfwayReached?: boolean;
  cancellationReason?: string | null;
  requiresVolunteerResolution?: boolean;
  volunteerAcknowledgedChange?: boolean;
  shelterCancelledAfterPickup?: boolean;
  routeDistanceKm?: number | null;
  estimatedDurationMinutes?: number | null;
  routeProvider?: string | null;
  isLiveRoute?: boolean;
  scheduledPickupAt?: string | null;
  alternativeProposals?: MatchPickup["alternativeProposals"];
  returnWorkflow?: MatchPickup["returnWorkflow"];
  liveLocation?: MatchPickup["liveLocation"];
  lastLocationUpdatedAt?: string | null;
  estimatedArrival?: string | null;
  remainingMinutes?: number | null;
  collectionPoint?: {
    name?: string;
    address?: string;
    latitude?: number | null;
    longitude?: number | null;
  } | null;
  destinationShelter?: {
    shelterId?: string;
    name?: string;
    address?: string;
    latitude?: number | null;
    longitude?: number | null;
  } | null;
  volunteerId?: string | null;
  deliveryStatus?: string;
  rawStatus?: string;
  createdAt?: string;
  deliveredAt?: string | null;
  acceptedAt?: string | null;
}

function mapVolunteerTask(
  t: BackendVolunteerTask,
  donationsMap: Map<string, Donation>,
  needsMap: Map<string, ShelterNeed>,
): MatchPickup {
  const qty = t.allocatedQuantity ?? t.quantity ?? 0;
  const cat = formatCategoryLabel(t.itemCategory || "BLANKETS");
  const shelterId = t.destinationShelter?.shelterId || "";
  const needId = t.requestId || shelterId || t.deliveryId;

  if (!donationsMap.has(t.donationId)) {
    donationsMap.set(t.donationId, {
      id: t.donationId,
      donorId: t.donorId || "",
      donorName: t.donorName || t.collectionPoint?.name || "Donor",
      category: cat,
      quantity: qty,
      condition: null,
      notes: t.itemName || null,
      addressText:
        t.collectionPoint?.address ||
        t.collectionPoint?.name ||
        "Collection point",
      lat: t.collectionPoint?.latitude ?? null,
      lng: t.collectionPoint?.longitude ?? null,
      status: t.volunteerId ? "MATCHED" : "PENDING",
      createdAt: t.createdAt || "",
    });
  }

  if (needId && !needsMap.has(needId)) {
    needsMap.set(needId, {
      id: needId,
      shelterId,
      shelterName: t.destinationShelter?.name || "Shelter",
      isVerifiedNGO: true,
      category: cat,
      quantityNeeded: qty,
      quantityFulfilled: t.deliveryStatus === "DELIVERED" ? qty : 0,
      priority: "MEDIUM",
      status: t.deliveryStatus === "DELIVERED" ? "FULFILLED" : "ACTIVE",
      locationText: t.destinationShelter?.address ?? null,
      lat: t.destinationShelter?.latitude ?? null,
      lng: t.destinationShelter?.longitude ?? null,
      createdAt: t.createdAt || "",
    });
  }

  return {
    id: t.deliveryId,
    donationId: t.donationId,
    shelterNeedId: needId,
    donorId: t.donorId || "",
    donorName: t.donorName || t.collectionPoint?.name || "Donor",
    shelterId,
    volunteerId: t.volunteerId ?? null,
    status: mapMatchStatus(t.deliveryStatus || t.rawStatus),
    rawStatus: t.rawStatus || t.deliveryStatus || null,
    scheduledTime: t.scheduledPickupAt ?? t.acceptedAt ?? null,
    pickupAddress:
      t.collectionPoint?.address || t.collectionPoint?.name || null,
    lat: t.collectionPoint?.latitude ?? null,
    lng: t.collectionPoint?.longitude ?? null,
    completedAt: t.deliveredAt ?? null,
    createdAt: t.createdAt,
    routeProgressPercent: t.routeProgressPercent ?? 0,
    halfwayReached: Boolean(t.halfwayReached) || (t.routeProgressPercent ?? 0) >= 50,
    quantity: qty,
    originalQuantity: t.originalQuantity ?? null,
    affectedQuantity: t.affectedQuantity ?? null,
    isCancelled: ((t.deliveryStatus || t.rawStatus || "")).toUpperCase() === "CANCELLED",
    cancellationReason: t.cancellationReason ?? null,
    routeDistanceKm: t.routeDistanceKm ?? null,
    estimatedDurationMinutes: t.estimatedDurationMinutes ?? null,
    routeProvider: t.routeProvider ?? null,
    isLiveRoute: Boolean(t.isLiveRoute),
    requiresVolunteerResolution: Boolean(t.requiresVolunteerResolution),
    volunteerAcknowledgedChange: Boolean(t.volunteerAcknowledgedChange),
    shelterCancelledAfterPickup: Boolean(t.shelterCancelledAfterPickup),
    alternativeProposals: t.alternativeProposals ?? null,
    returnWorkflow: t.returnWorkflow ?? null,
    liveLocation: t.liveLocation ?? null,
    lastLocationUpdatedAt: t.lastLocationUpdatedAt ?? null,
    estimatedArrival: t.estimatedArrival ?? null,
    remainingMinutes: t.remainingMinutes ?? null,
  };
}

interface BackendAdminUser {
  userId: string;
  name?: string;
  fullName?: string;
  email: string;
  accountType?: UserProfile["role"];
  role?: UserProfile["role"];
  phone?: string | null;
  approvalStatus?: UserProfile["approvalStatus"];
  accountStatus?: UserProfile["activeStatus"];
  hasVerificationDocument?: boolean;
  verificationDocument?: { originalFileName?: string } | null;
  registrationDate?: string;
  createdAt?: string;
}

interface BackendSignInEvent {
  eventId: string;
  email: string;
  accountType?: string | null;
  loginStatus: "SUCCESS" | "FAILED";
  timestamp: string;
}

interface BackendAuditLog {
  auditId: string;
  adminId: string;
  targetUserId: string;
  action: string;
  previousStatus: string;
  newStatus: string;
  timestamp: string;
}

function mapAdminUser(u: BackendAdminUser): UserProfile {
  const role = u.accountType || u.role || "DONOR";
  const hasDoc = Boolean(u.hasVerificationDocument || u.verificationDocument);
  return {
    userId: u.userId,
    name: u.name || u.fullName || "",
    email: u.email,
    phone: u.phone ?? null,
    role,
    approvalStatus: u.approvalStatus ?? "PENDING",
    activeStatus: u.accountStatus ?? "ACTIVE",
    details: null,
    organizationName: role === "SHELTER" ? u.name || u.fullName || null : null,
    isVerifiedNGO: role === "SHELTER" ? u.approvalStatus === "APPROVED" : null,
    proofKey: hasDoc ? u.userId : null,
    createdAt: u.registrationDate || u.createdAt || "",
  };
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = typeof reader.result === "string" ? reader.result : "";
      const commaIdx = res.indexOf(",");
      resolve(commaIdx >= 0 ? res.slice(commaIdx + 1) : res);
    };
    reader.onerror = () => reject(new Error("Could not read verification document."));
    reader.readAsDataURL(file);
  });
}

function notConfigured(method: string): never {
  throw new ApiError(
    501,
    "NOT_CONFIGURED",
    `Express API method "${method}" is not implemented yet.`,
  );
}

const listeners = new Set<() => void>();

function emitChange(): void {
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      /* ignore listener errors */
    }
  }
}

export const expressApi: Api = {
  mode: "express",

  subscribe(fn) {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  },

  async signIn(email, password) {
    const result = await expressRequest<LoginResponse>("/auth/login", {
      method: "POST",
      auth: false,
      body: {
        email: email.trim().toLowerCase(),
        password,
      },
    });

    if (!result.token || !result.user) {
      throw new ApiError(
        500,
        "UNKNOWN",
        "The backend returned an invalid login response.",
      );
    }

    const user = mapUser(result.user);

    setStoredToken(result.token);
    setStoredRole(user.role);
    setStoredUserSnapshot(user);
    emitChange();

    return user;
  },

  async currentUser() {
    const token = getStoredToken();

    if (!token) return null;

    const claims = decodeJwtClaims(token);
    if (claims?.exp && claims.exp * 1000 <= Date.now()) {
      clearSessionStorage();
      return null;
    }

    const role = getStoredRole() ?? claims?.role ?? null;

    if (!role) {
      clearSessionStorage();
      return null;
    }

    try {
      if (role === "ADMIN") {
        // Backend has no /api/admin/profile endpoint; verify the Admin JWT against /api/admin/users
        await expressRequest("/admin/users", { query: { limit: 1 } });
        const cached = getStoredUserSnapshot();
        if (cached && cached.role === "ADMIN") {
          return cached;
        }
        if (claims?.sub && claims?.email) {
          return {
            userId: claims.sub,
            name: "Admin",
            email: claims.email,
            phone: null,
            role: "ADMIN",
            approvalStatus: "APPROVED",
            activeStatus: "ACTIVE",
            details: null,
            organizationName: null,
            isVerifiedNGO: null,
            proofKey: null,
            createdAt: "",
          };
        }
        clearSessionStorage();
        return null;
      }

      const endpoint = profileEndpoint(role);
      const result = await expressRequest<ProfileResponse>(endpoint);

      if (!result.profile) {
        throw new ApiError(
          500,
          "UNKNOWN",
          "The backend returned an invalid profile response.",
        );
      }

      const mapped = mapUser(result.profile);
      setStoredRole(mapped.role);
      setStoredUserSnapshot(mapped);
      return mapped;
    } catch (error) {
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
        clearSessionStorage();
        return null;
      }

      throw error;
    }
  },

  async signOut() {
    clearSessionStorage();
    emitChange();
  },

  async signUp(input) {
    if (input.role === "SHELTER") {
      if (!input.proof) {
        throw new ApiError(
          400,
          "FORBIDDEN",
          "Please attach a verification document (PDF, PNG or JPEG, 20–50 KB).",
        );
      }

      const contentBase64 = await fileToBase64(input.proof);
      await expressRequest("/auth/register/shelter", {
        method: "POST",
        auth: false,
        body: {
          shelterName: (input.organizationName || input.name).trim(),
          contactPerson: input.name.trim(),
          email: input.email.trim().toLowerCase(),
          phone: (input.phone || "").trim(),
          password: input.password,
          address: (input.address || "").trim(),
          city: (input.city || "").trim(),
          state: (input.state || "").trim(),
          verificationDocument: {
            fileName: input.proof.name,
            contentBase64,
          },
        },
      });

      // Unapproved shelters do not receive a JWT session; they stay pending admin approval.
      clearSessionStorage();
      return { pendingApproval: true };
    }

    if (input.role === "VOLUNTEER") {
      const verificationDocument = input.proof
        ? {
            fileName: input.proof.name,
            contentBase64: await fileToBase64(input.proof),
          }
        : undefined;

      await expressRequest("/auth/register/volunteer", {
        method: "POST",
        auth: false,
        body: {
          fullName: input.name.trim(),
          email: input.email.trim().toLowerCase(),
          phone: (input.phone || "").trim(),
          password: input.password,
          address: (input.address || "").trim(),
          ...(input.organizationName?.trim()
            ? { transportNotes: `Group/Org: ${input.organizationName.trim()}` }
            : {}),
          ...(verificationDocument ? { verificationDocument } : {}),
        },
      });

      // Unapproved volunteers do not receive a JWT session; they stay pending admin approval.
      clearSessionStorage();
      return { pendingApproval: true };
    }

    if (input.role !== "DONOR") {
      throw new ApiError(
        400,
        "FORBIDDEN",
        "Self-registration in this form is currently supported for Donor, Shelter, and Volunteer accounts.",
      );
    }

    const result = await expressRequest<LoginResponse>("/auth/register", {
      method: "POST",
      auth: false,
      body: {
        fullName: input.name.trim(),
        email: input.email.trim().toLowerCase(),
        password: input.password,
        ...(input.phone ? { phone: input.phone.trim() } : {}),
      },
    });

    if (!result.token || !result.user) {
      throw new ApiError(
        500,
        "UNKNOWN",
        "The backend returned an invalid registration response.",
      );
    }

    const user = mapUser(result.user);
    setStoredToken(result.token);
    setStoredRole(user.role);
    setStoredUserSnapshot(user);
    emitChange();

    return {};
  },

  async confirmSignUp() {
    return notConfigured("confirmSignUp");
  },

  async resendCode() {
    return notConfigured("resendCode");
  },

  async forgotPassword() {
    return notConfigured("forgotPassword");
  },

  async confirmForgotPassword() {
    return notConfigured("confirmForgotPassword");
  },

  async changePassword(oldPassword, newPassword) {
    await expressRequest("/auth/change-password", {
      method: "POST",
      body: {
        currentPassword: oldPassword,
        newPassword,
      },
    });
  },

  async impact() {
    // Call real public homepage endpoint to verify live backend connectivity.
    await expressRequest("/public/homepage", { auth: false });
    return {
      delivered: 0,
      verifiedShelters: 0,
      activeVolunteers: 0,
    };
  },

  async publicNeeds() {
    return notConfigured("publicNeeds");
  },

  async board(): Promise<Board> {
    const token = getStoredToken();
    const role = getStoredRole() ?? (token ? decodeJwtClaims(token)?.role ?? null : null);
    if (!token || !role) {
      return { donations: [], needs: [], matches: [], people: [] };
    }

    if (role === "DONOR") {
      const current = getStoredUserSnapshot();
      const donorName = current?.name || "You";

      const [donationsRes, matchesRes, blanketsRes, jacketsRes] = await Promise.all([
        expressRequest<{ donations: BackendDonation[] }>("/donor/donations"),
        expressRequest<{ matches: BackendMatch[] }>("/donor/matches").catch(() => ({ matches: [] })),
        expressRequest<{ shelters: BackendShelter[] }>("/donor/shelters", {
          query: { category: "BLANKETS", activeOnly: true, verifiedOnly: true },
        }).catch(() => ({ shelters: [] })),
        expressRequest<{ shelters: BackendShelter[] }>("/donor/shelters", {
          query: { category: "JACKETS", activeOnly: true, verifiedOnly: true },
        }).catch(() => ({ shelters: [] })),
      ]);

      const donations = (donationsRes.donations || []).map((d) =>
        mapDonation(d, donorName),
      );
      const donationsById = new Map(donations.map((d) => [d.id, d]));

      const matches: MatchPickup[] = (matchesRes.matches || []).map((m) => {
        const linked = donationsById.get(m.donationId);
        return {
          id: m.matchId || m.activityId || m.donationId,
          donationId: m.donationId,
          shelterNeedId: m.requirementId || m.shelterId || "",
          donorId: current?.userId || linked?.donorId || "",
          shelterId: m.shelterId || "",
          volunteerId: null,
          status: mapMatchStatus(m.deliveryStatus || m.status),
          pickupAddress: linked?.addressText || m.shelterAddress || null,
          lat: linked?.lat ?? null,
          lng: linked?.lng ?? null,
          createdAt: m.matchedAt || m.createdAt,
        };
      });

      const needsMap = new Map<string, ShelterNeed>();
      const peopleMap = new Map<string, UserProfile>();
      for (const s of [...(blanketsRes.shelters || []), ...(jacketsRes.shelters || [])]) {
        if (!peopleMap.has(s.shelterId)) {
          peopleMap.set(s.shelterId, {
            userId: s.shelterId,
            name: s.name,
            email: "",
            role: "SHELTER",
            approvalStatus: s.isVerified ? "APPROVED" : "PENDING",
            activeStatus: s.isActive === false ? "DEACTIVATED" : "ACTIVE",
            organizationName: s.name,
            isVerifiedNGO: !!s.isVerified,
            createdAt: "",
          });
        }
        for (const r of s.requirements || []) {
          if (!needsMap.has(r.requirementId)) {
            needsMap.set(r.requirementId, {
              id: r.requirementId,
              shelterId: s.shelterId,
              shelterName: s.name,
              isVerifiedNGO: !!s.isVerified,
              category: formatCategoryLabel(r.category),
              quantityNeeded: r.requiredQuantity,
              quantityFulfilled: r.fulfilledQuantity ?? 0,
              priority: mapNeedPriority(r.priority),
              status: r.status === "FULFILLED" ? "FULFILLED" : "ACTIVE",
              locationText: s.address ?? null,
              lat: s.latitude ?? null,
              lng: s.longitude ?? null,
              createdAt: "",
            });
          }
        }
      }

      return {
        donations,
        needs: [...needsMap.values()],
        matches,
        people: [...peopleMap.values()],
      };
    }

    if (role === "SHELTER") {
      const current = getStoredUserSnapshot();
      const shelterName = current?.organizationName || current?.name || "Your Shelter";

      const [requestsRes, donationsRes, deliveriesRes] = await Promise.all([
        expressRequest<{ requests: BackendShelterRequest[] }>("/shelter/requests", {
          query: { limit: 100 },
        }),
        expressRequest<{ donations: BackendDiscoverDonation[] }>("/shelter/donations").catch(() => ({ donations: [] })),
        expressRequest<{ deliveries: BackendDeliveryTask[] }>("/shelter/deliveries"),
      ]);

      const needs = (requestsRes.requests || [])
        .filter((r) => r.status !== "CANCELLED")
        .map((r) => mapShelterRequestToNeed(r, shelterName));

      const donationsMap = new Map<string, Donation>();
      for (const d of donationsRes.donations || []) {
        donationsMap.set(d.donationId, {
          id: d.donationId,
          donorId: d.donorId || "",
          donorName: d.donorName || "Donor",
          category: formatCategoryLabel(d.item?.category ?? d.category),
          quantity: d.availableQuantity ?? d.originalQuantity ?? d.quantity ?? 0,
          condition: null,
          notes: d.notes ?? null,
          addressText:
            d.pickupLocation?.address ||
            d.pickupLocation?.name ||
            "Collection point",
          lat: d.pickupLocation?.latitude ?? null,
          lng: d.pickupLocation?.longitude ?? null,
          status: mapDonationStatus(d.donationStatus || d.status || "PENDING"),
          createdAt: d.datePosted || d.postedAt || d.createdAt || "",
        });
      }

      const matches: MatchPickup[] = (deliveriesRes.deliveries || []).map((t) => {
        if (!donationsMap.has(t.donationId)) {
          donationsMap.set(t.donationId, {
            id: t.donationId,
            donorId: "",
            donorName: "Donor",
            category: formatCategoryLabel(t.itemCategory || "BLANKETS"),
            quantity: t.quantity ?? 0,
            condition: null,
            notes: null,
            addressText: t.pickupLocation?.address || "Collection point",
            lat: t.pickupLocation?.latitude ?? null,
            lng: t.pickupLocation?.longitude ?? null,
            status: "MATCHED",
            createdAt: t.createdAt || "",
          });
        }
        return mapDeliveryToMatch(t);
      });

      return {
        donations: [...donationsMap.values()],
        needs,
        matches,
        people: current ? [current] : [],
      };
    }

    if (role === "VOLUNTEER") {
      const current = getStoredUserSnapshot();
      const [tasksRes, myDeliveriesRes, sheltersRes] = await Promise.all([
        expressRequest<{ tasks: BackendVolunteerTask[] }>("/volunteer/tasks"),
        expressRequest<{ deliveries: BackendVolunteerTask[] }>("/volunteer/deliveries"),
        expressRequest<{ shelters: VolunteerShelterView[] }>("/volunteer/shelters").catch(() => ({ shelters: [] })),
      ]);

      const donationsMap = new Map<string, Donation>();
      const needsMap = new Map<string, ShelterNeed>();
      const matchesMap = new Map<string, MatchPickup>();

      for (const s of sheltersRes.shelters || []) {
        for (const r of s.requirements || []) {
          if (!needsMap.has(r.requestId)) {
            needsMap.set(r.requestId, {
              id: r.requestId,
              shelterId: s.shelterId,
              shelterName: s.shelterName,
              isVerifiedNGO: s.isVerifiedNGO,
              category: formatCategoryLabel(r.itemCategory),
              quantityNeeded: r.quantityRequired,
              quantityFulfilled: r.receivedQuantity ?? 0,
              priority:
                (r.priority || "").toUpperCase() === "HIGH" || (r.priority || "").toUpperCase() === "URGENT"
                  ? "HIGH"
                  : (r.priority || "").toUpperCase() === "LOW"
                    ? "LOW"
                    : "MEDIUM",
              status: "ACTIVE",
              locationText: r.receivingLocation?.address || s.address || null,
              lat: r.receivingLocation?.latitude ?? s.latitude ?? null,
              lng: r.receivingLocation?.longitude ?? s.longitude ?? null,
              createdAt: "",
            });
          }
        }
      }

      for (const task of [
        ...(myDeliveriesRes.deliveries || []),
        ...(tasksRes.tasks || []),
      ]) {
        if (!matchesMap.has(task.deliveryId)) {
          matchesMap.set(
            task.deliveryId,
            mapVolunteerTask(task, donationsMap, needsMap),
          );
        }
      }

      return {
        donations: [...donationsMap.values()],
        needs: [...needsMap.values()],
        matches: [...matchesMap.values()],
        people: current ? [current] : [],
      };
    }

    if (role === "ADMIN") {
      const [usersRes, needsRes] = await Promise.all([
        expressRequest<{ users: BackendAdminUser[] }>(
          "/admin/users",
          { query: { limit: 100 } },
        ),
        expressRequest<{ needs: Array<BackendShelterRequest & { shelterName?: string; isVerifiedNGO?: boolean }> }>(
          "/admin/needs",
        ).catch(() => ({ needs: [] })),
      ]);
      const people = (usersRes.users || []).map(mapAdminUser);
      const needs = (needsRes.needs || []).map((r) => ({
        ...mapShelterRequestToNeed(r, r.shelterName || "Shelter"),
        isVerifiedNGO: !!r.isVerifiedNGO,
      }));
      return {
        donations: [],
        needs,
        matches: [],
        people,
      };
    }

    return { donations: [], needs: [], matches: [], people: [] };
  },

  async updateProfile(patch) {
    const role = getStoredRole();
    const endpoint = role ? profileEndpoint(role) : "/donor/profile";
    const isDonor = !role || role === "DONOR";
    const result = await expressRequest<ProfileResponse>(endpoint, {
      method: "PATCH",
      body: {
        ...(patch.name !== undefined ? { fullName: patch.name.trim() } : {}),
        ...(patch.phone !== undefined
          ? {
              phone:
                patch.phone === null
                  ? isDonor
                    ? null
                    : undefined
                  : patch.phone.trim(),
            }
          : {}),
        ...(isDonor && patch.details !== undefined
          ? { details: patch.details === null ? null : patch.details.trim() || null }
          : {}),
      },
    });
    if (!result.profile) {
      throw new ApiError(500, "UNKNOWN", "Invalid profile update response.");
    }
    const mapped = mapUser(result.profile);
    setStoredUserSnapshot(mapped);
    emitChange();
    return mapped;
  },

  async uploadProof(file) {
    const role = getStoredRole();
    if (role !== "DONOR") {
      return notConfigured("uploadProof");
    }

    const contentBase64 = await fileToBase64(file);
    const result = await expressRequest<{
      document?: { originalFileName?: string; documentId?: string };
    }>("/donor/profile/document", {
      method: "POST",
      body: {
        fileName: file.name,
        contentBase64,
      },
    });

    const proofKey =
      result.document?.originalFileName ||
      result.document?.documentId ||
      file.name;

    const current = getStoredUserSnapshot();
    if (current) {
      setStoredUserSnapshot({ ...current, proofKey });
    }
    emitChange();
    return proofKey;
  },

  async proofUrl(key) {
    const role = getStoredRole();
    const endpoint =
      role === "DONOR"
        ? "/donor/profile/document"
        : `/admin/users/${encodeURIComponent(key)}/document`;

    const result = await expressRequest<{
      document?: { mimeType?: string };
      contentBase64?: string;
    }>(endpoint);

    if (!result.contentBase64) {
      throw new ApiError(404, "NOT_FOUND", "Verification document is unavailable.");
    }

    const mimeType = result.document?.mimeType || "application/octet-stream";
    return `data:${mimeType};base64,${result.contentBase64}`;
  },

  async listAddresses() {
    const result = await expressRequest<{ addresses: BackendAddress[] }>(
      "/donor/addresses",
    );
    return (result.addresses || []).map(mapAddress);
  },

  async saveAddress(input) {
    const payload = {
      label: input.label.trim(),
      addressLine: input.addressLine.trim(),
      ...(input.city ? { city: input.city.trim() } : {}),
      ...(input.pincode ? { postalCode: input.pincode.trim() } : {}),
      latitude: input.lat ?? 0,
      longitude: input.lng ?? 0,
      ...(input.isDefault !== undefined ? { isDefault: input.isDefault } : {}),
    };

    if (input.id) {
      const result = await expressRequest<{ address: BackendAddress }>(
        `/donor/addresses/${encodeURIComponent(input.id)}`,
        { method: "PATCH", body: payload },
      );
      if (!result.address) {
        throw new ApiError(500, "UNKNOWN", "Invalid address update response.");
      }
      emitChange();
      return mapAddress(result.address);
    }

    const result = await expressRequest<{ address: BackendAddress }>(
      "/donor/addresses",
      { method: "POST", body: payload },
    );
    if (!result.address) {
      throw new ApiError(500, "UNKNOWN", "Invalid address creation response.");
    }
    emitChange();
    return mapAddress(result.address);
  },

  async deleteAddress(id) {
    await expressRequest(`/donor/addresses/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    emitChange();
  },

  async setDefaultAddress(id) {
    await expressRequest(`/donor/addresses/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: { isDefault: true },
    });
    emitChange();
  },

  async createDonation(input) {
    const category = toBackendCategory(input.category);
    const hasCoords = input.lat != null && input.lng != null;
    const pickupLocation = input.addressText?.trim()
      ? {
          addressText: input.addressText.trim(),
          ...(hasCoords ? { latitude: input.lat, longitude: input.lng } : {}),
        }
      : undefined;

    const result = await expressRequest<{ donation: BackendDonation }>(
      "/donor/donations",
      {
        method: "POST",
        body: {
          title: `${formatCategoryLabel(category)} Donation (${input.quantity})`,
          category,
          quantity: input.quantity,
          unit: category === "BLANKETS" ? "blankets" : category === "JACKETS" ? "jackets" : "items",
          ...(input.condition ? { condition: input.condition } : {}),
          description: input.notes?.trim() || "",
          ...(pickupLocation ? { pickupLocation } : {}),
          ...(input.shelterNeedId
            ? {
                shelterNeedId: input.shelterNeedId,
                ...(input.shelterId ? { shelterId: input.shelterId } : {}),
              }
            : { collectionPointId: "cp-central-01" }),
          donationMethod: "DROP_OFF",
        },
      },
    );

    if (!result.donation) {
      throw new ApiError(500, "UNKNOWN", "Invalid donation creation response.");
    }

    const current = getStoredUserSnapshot();
    emitChange();
    return mapDonation(result.donation, current?.name || "You");
  },

  async updateDonation(id, input) {
    const body: Record<string, unknown> = {};
    if (input.category !== undefined) {
      const category = toBackendCategory(input.category);
      body.category = category;
      body.unit = category === "BLANKETS" ? "blankets" : category === "JACKETS" ? "jackets" : "items";
      if (input.quantity !== undefined) {
        body.title = `${formatCategoryLabel(category)} Donation (${input.quantity})`;
      }
    }
    if (input.quantity !== undefined) body.quantity = input.quantity;
    if (input.condition !== undefined) body.condition = input.condition;
    if (input.notes !== undefined) body.description = input.notes?.trim() || "";
    if (input.addressText !== undefined) {
      const hasCoords = input.lat != null && input.lng != null;
      body.pickupLocation = {
        addressText: input.addressText.trim(),
        ...(hasCoords ? { latitude: input.lat, longitude: input.lng } : {}),
      };
    }

    const result = await expressRequest<{ donation: BackendDonation }>(
      `/donor/donations/${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        body,
      },
    );

    if (!result.donation) {
      throw new ApiError(500, "UNKNOWN", "Invalid donation update response.");
    }

    const current = getStoredUserSnapshot();
    emitChange();
    return mapDonation(result.donation, current?.name || "You");
  },

  async cancelDonation(id) {
    await expressRequest(`/donor/donations/${encodeURIComponent(id)}/cancel`, {
      method: "PATCH",
      body: { reason: "Cancelled by donor" },
    });
    emitChange();
  },

  async listNotifications() {
    const result = await expressRequest<{
      notifications: DonorNotification[];
      unreadCount: number;
    }>("/donor/notifications");
    return {
      notifications: result.notifications || [],
      unreadCount: result.unreadCount ?? 0,
    };
  },

  async markNotificationRead(id) {
    await expressRequest(`/donor/notifications/${encodeURIComponent(id)}/read`, {
      method: "PATCH",
    });
    emitChange();
  },

  async markAllNotificationsRead() {
    await expressRequest("/donor/notifications/read-all", {
      method: "PATCH",
    });
    emitChange();
  },

  async cancelDeliveryOrder(deliveryId, reason) {
    await expressRequest(`/shelter/deliveries/${encodeURIComponent(deliveryId)}/cancel`, {
      method: "POST",
      body: { ...(reason ? { reason } : {}) },
    });
    emitChange();
  },

  async reduceDeliveryQuantity(deliveryId, newQuantity, reason) {
    await expressRequest(`/shelter/deliveries/${encodeURIComponent(deliveryId)}/quantity`, {
      method: "PATCH",
      body: { newQuantity, ...(reason ? { reason } : {}) },
    });
    emitChange();
  },

  async requestPartialReplacement(deliveryId, affectedQuantity, replacementCategory, reason) {
    await expressRequest(`/shelter/deliveries/${encodeURIComponent(deliveryId)}/replace`, {
      method: "POST",
      body: {
        affectedQuantity,
        ...(replacementCategory ? { replacementCategory: toBackendCategory(replacementCategory) } : {}),
        ...(reason ? { reason } : {}),
      },
    });
    emitChange();
  },

  async getDeliveryTracking(deliveryId) {
    return expressRequest<DeliveryTracking>(
      `/volunteer/deliveries/${encodeURIComponent(deliveryId)}/tracking`,
    );
  },

  async listVolunteerNotifications() {
    const result = await expressRequest<{
      notifications: VolunteerNotification[];
      unreadCount: number;
    }>("/volunteer/notifications");
    return {
      notifications: result.notifications || [],
      unreadCount: result.unreadCount ?? 0,
    };
  },

  async markVolunteerNotificationRead(id) {
    await expressRequest(`/volunteer/notifications/${encodeURIComponent(id)}/read`, {
      method: "PATCH",
    });
    emitChange();
  },

  async markAllVolunteerNotificationsRead() {
    await expressRequest("/volunteer/notifications/read-all", {
      method: "PATCH",
    });
    emitChange();
  },

  async getVolunteerSettings() {
    const res = await expressRequest<{
      profile?: {
        availability?: "AVAILABLE" | "UNAVAILABLE";
        locationSharingEnabled?: boolean;
      };
      availability?: "AVAILABLE" | "UNAVAILABLE";
      locationSharingEnabled?: boolean;
    }>("/volunteer/profile");
    const p = res.profile ?? res;
    return {
      availability: p.availability === "UNAVAILABLE" ? "UNAVAILABLE" : "AVAILABLE",
      locationSharingEnabled: p.locationSharingEnabled ?? true,
    };
  },

  async updateVolunteerAvailability(availability) {
    const res = await expressRequest<{
      profile?: { availability?: "AVAILABLE" | "UNAVAILABLE" };
      availability?: "AVAILABLE" | "UNAVAILABLE";
    }>("/volunteer/availability", {
      method: "PATCH",
      body: { availability },
    });
    const nextAvailability = res.profile?.availability ?? res.availability ?? availability;
    emitChange();
    return { availability: nextAvailability };
  },

  async startPickupNavigation(deliveryId) {
    await expressRequest(
      `/volunteer/deliveries/${encodeURIComponent(deliveryId)}/status`,
      {
        method: "PATCH",
        body: { status: "EN_ROUTE_TO_PICKUP" },
      },
    );
    emitChange();
  },

  async startDeliveryTransit(deliveryId) {
    await expressRequest(
      `/volunteer/deliveries/${encodeURIComponent(deliveryId)}/status`,
      {
        method: "PATCH",
        body: { status: "IN_TRANSIT" },
      },
    );
    emitChange();
  },

  async postVolunteerLocation(deliveryId, coords) {
    const res = await expressRequest<{
      routeProgressPercent: number;
      remainingMinutes: number | null;
      eta: string | null;
      liveLocation: { latitude: number; longitude: number; updatedAt: string };
    }>(`/volunteer/deliveries/${encodeURIComponent(deliveryId)}/location`, {
      method: "POST",
      body: coords,
    });
    emitChange();
    return res;
  },

  async getDeliveryRoute(deliveryId, coords) {
    const query: Record<string, string | number> = {};
    if (coords) {
      query.lat = coords.latitude;
      query.lng = coords.longitude;
    }
    return expressRequest<DeliveryRouteInfo>(
      `/volunteer/deliveries/${encodeURIComponent(deliveryId)}/route`,
      { query },
    );
  },

  async acknowledgeDeliveryChange(deliveryId, note) {
    await expressRequest(
      `/volunteer/deliveries/${encodeURIComponent(deliveryId)}/acknowledge-change`,
      {
        method: "POST",
        body: note ? { note } : {},
      },
    );
    emitChange();
  },

  async listAlternativeShelters(deliveryId) {
    return expressRequest<{ alternatives: AlternativeShelterOption[] }>(
      `/volunteer/deliveries/${encodeURIComponent(deliveryId)}/alternatives`,
    );
  },

  async proposeAlternativeShelter(deliveryId, input) {
    await expressRequest(
      `/volunteer/deliveries/${encodeURIComponent(deliveryId)}/alternatives/propose`,
      {
        method: "POST",
        body: input,
      },
    );
    emitChange();
  },

  async approveAlternativeProposal(deliveryId, proposalId) {
    await expressRequest(
      `/volunteer/deliveries/${encodeURIComponent(deliveryId)}/alternatives/${encodeURIComponent(proposalId)}/approve`,
      { method: "POST" },
    );
    emitChange();
  },

  async rejectAlternativeProposal(deliveryId, proposalId, reason) {
    await expressRequest(
      `/volunteer/deliveries/${encodeURIComponent(deliveryId)}/alternatives/${encodeURIComponent(proposalId)}/reject`,
      { method: "POST", body: reason ? { reason } : {} },
    );
    emitChange();
  },

  async requestDeliveryReturn(deliveryId, input) {
    await expressRequest(
      `/volunteer/deliveries/${encodeURIComponent(deliveryId)}/return/request`,
      { method: "POST", body: input },
    );
    emitChange();
  },

  async approveDeliveryReturn(deliveryId) {
    await expressRequest(
      `/volunteer/deliveries/${encodeURIComponent(deliveryId)}/return/approve`,
      { method: "POST" },
    );
    emitChange();
  },

  async confirmDeliveryReturn(deliveryId, input) {
    await expressRequest(
      `/volunteer/deliveries/${encodeURIComponent(deliveryId)}/return/confirm`,
      { method: "POST", body: input },
    );
    emitChange();
  },

  async listVolunteerShelters(coords) {
    const query: Record<string, string | number> = {};
    if (coords) {
      query.lat = coords.latitude;
      query.lng = coords.longitude;
    }
    return expressRequest<{ shelters: VolunteerShelterView[]; total: number }>(
      "/volunteer/shelters",
      { query },
    );
  },

  async saveNeed(input) {
    const current = getStoredUserSnapshot();
    const category = toBackendCategory(input.category);
    const priority = input.priority === "MEDIUM" ? "NORMAL" : input.priority;
    const hasCoords = input.lat !== undefined && input.lat !== null && input.lng !== undefined && input.lng !== null;
    const rawAddr = input.locationText?.trim() || current?.organizationName?.trim() || "";
    const receivingLocation = {
      address: rawAddr.length >= 5 ? rawAddr : "Shelter Receiving Location",
      ...(hasCoords ? { latitude: input.lat, longitude: input.lng } : {}),
    };

    if (input.id) {
      const isAdmin = getStoredRole() === "ADMIN";
      const endpoint = isAdmin
        ? `/admin/needs/${encodeURIComponent(input.id)}`
        : `/shelter/requests/${encodeURIComponent(input.id)}`;
      const result = await expressRequest<{ request?: BackendShelterRequest; need?: BackendShelterRequest }>(
        endpoint,
        {
          method: "PATCH",
          body: {
            itemCategory: category,
            itemName: `${formatCategoryLabel(category)} Needed`,
            quantityRequired: input.quantityNeeded,
            priority,
            receivingLocation,
          },
        },
      );
      const saved = result.request ?? result.need;
      if (!saved) {
        throw new ApiError(500, "UNKNOWN", "Invalid shelter request update response.");
      }
      emitChange();
      return mapShelterRequestToNeed(
        saved,
        current?.organizationName || current?.name || "Your Shelter",
      );
    }

    const requiredByDate = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    const result = await expressRequest<{ request: BackendShelterRequest }>(
      "/shelter/requests",
      {
        method: "POST",
        body: {
          itemCategory: category,
          itemName: `${formatCategoryLabel(category)} Needed`,
          quantityRequired: input.quantityNeeded,
          unit: category === "BLANKETS" ? "blankets" : category === "JACKETS" ? "jackets" : "items",
          priority,
          requiredByDate,
          receivingLocation,
          contactPerson: current?.name || "Shelter Coordinator",
          contactNumber: (current?.phone && current.phone.length >= 7) ? current.phone : "0000000000",
          status: "OPEN",
        },
      },
    );

    if (!result.request) {
      throw new ApiError(500, "UNKNOWN", "Invalid shelter request creation response.");
    }
    emitChange();
    return mapShelterRequestToNeed(
      result.request,
      current?.organizationName || current?.name || "Your Shelter",
    );
  },

  async deleteNeed(id) {
    const isAdmin = getStoredRole() === "ADMIN";
    const endpoint = isAdmin
      ? `/admin/needs/${encodeURIComponent(id)}/cancel`
      : `/shelter/requests/${encodeURIComponent(id)}/cancel`;
    await expressRequest(endpoint, {
      method: "PATCH",
      body: { reason: isAdmin ? "Cancelled by administrator" : "Cancelled by shelter" },
    });
    emitChange();
  },

  async matchDonation(donationId, needId) {
    const [donationRes, reqRes] = await Promise.all([
      expressRequest<{ donation: BackendDiscoverDonation }>(
        `/shelter/donations/${encodeURIComponent(donationId)}`,
      ),
      expressRequest<{ request: BackendShelterRequest }>(
        `/shelter/requests/${encodeURIComponent(needId)}`,
      ),
    ]);

    const available =
      donationRes.donation?.availableQuantity ??
      donationRes.donation?.originalQuantity ??
      0;
    const req = reqRes.request;
    const remainingToCommit = req
      ? Math.max(
          0,
          req.quantityRequired - (req.receivedQuantity ?? 0) - (req.committedQuantity ?? 0),
        )
      : available;

    const quantity = Math.min(available, remainingToCommit);
    if (quantity <= 0) {
      throw new ApiError(
        409,
        "CONFLICT",
        "No available donation stock or remaining request quantity to claim.",
      );
    }

    const result = await expressRequest<{ deliveryTask: BackendDeliveryTask }>(
      `/shelter/donations/${encodeURIComponent(donationId)}/claim`,
      {
        method: "POST",
        body: { requestId: needId, quantity },
      },
    );

    if (!result.deliveryTask) {
      throw new ApiError(500, "UNKNOWN", "Invalid claim response.");
    }
    emitChange();
    return mapDeliveryToMatch(result.deliveryTask);
  },

  async acceptPickup(matchId, scheduledTime) {
    await expressRequest(
      `/volunteer/deliveries/${encodeURIComponent(matchId)}/accept`,
      {
        method: "POST",
        body: { scheduledPickupAt: scheduledTime },
      },
    );
    emitChange();
  },

  async releasePickup() {
    // Backend has no unassign/release-to-stock endpoint (only return-to-collection-point).
    return notConfigured("releasePickup");
  },

  async markPickedUp(matchId) {
    const details = await expressRequest<{ delivery: BackendVolunteerTask }>(
      `/volunteer/deliveries/${encodeURIComponent(matchId)}`,
    );
    const qty =
      details.delivery?.allocatedQuantity ??
      details.delivery?.quantity ??
      1;
    await expressRequest(
      `/volunteer/deliveries/${encodeURIComponent(matchId)}/pickup/confirm`,
      {
        method: "POST",
        body: { collectedQuantity: qty },
      },
    );
    emitChange();
  },

  async markDelivered(matchId) {
    const details = await expressRequest<{ delivery: BackendVolunteerTask }>(
      `/volunteer/deliveries/${encodeURIComponent(matchId)}`,
    );
    const current = (
      details.delivery?.rawStatus ||
      details.delivery?.deliveryStatus ||
      ""
    ).toUpperCase();

    if (
      current === "PICKED_UP" ||
      current === "PICKUP_CONFIRMED" ||
      current === "REROUTE_PENDING"
    ) {
      await expressRequest(
        `/volunteer/deliveries/${encodeURIComponent(matchId)}/status`,
        {
          method: "PATCH",
          body: { status: "IN_TRANSIT" },
        },
      );
    }

    await expressRequest(
      `/volunteer/deliveries/${encodeURIComponent(matchId)}/status`,
      {
        method: "PATCH",
        body: { status: "DELIVERED" },
      },
    );
    emitChange();
  },

  async confirmHandover(matchId) {
    await expressRequest(
      `/shelter/deliveries/${encodeURIComponent(matchId)}/confirm-receipt`,
      {
        method: "POST",
        body: { note: "Receipt confirmed by shelter" },
      },
    );
    emitChange();
  },

  async listUsers() {
    const result = await expressRequest<{ users: BackendAdminUser[] }>(
      "/admin/users",
      { query: { limit: 100 } },
    );
    return (result.users || []).map(mapAdminUser);
  },

  async setApproval(userId, status) {
    if (status === "APPROVED") {
      await expressRequest(
        `/admin/users/${encodeURIComponent(userId)}/approve`,
        { method: "PATCH" },
      );
      emitChange();
      return;
    }
    if (status === "REJECTED") {
      await expressRequest(
        `/admin/users/${encodeURIComponent(userId)}/reject`,
        {
          method: "PATCH",
          body: { reason: "Rejected by administrator" },
        },
      );
      emitChange();
      return;
    }
    throw new ApiError(
      400,
      "CONFLICT",
      `Unsupported approval transition to ${status}.`,
    );
  },

  async setActive(userId, status) {
    if (status === "DEACTIVATED") {
      await expressRequest(
        `/admin/users/${encodeURIComponent(userId)}/deactivate`,
        {
          method: "PATCH",
          body: { reason: "Deactivated by administrator" },
        },
      );
      emitChange();
      return;
    }
    throw new ApiError(
      501,
      "NOT_CONFIGURED",
      "Account reactivation is not supported by the backend.",
    );
  },

  async setVerifiedNGO() {
    return notConfigured("setVerifiedNGO");
  },

  async listSignIns() {
    const result = await expressRequest<{ events: BackendSignInEvent[] }>(
      "/admin/sign-in-events",
      { query: { limit: 25 } },
    );
    return (result.events || []).map(
      (ev): SignInEvent => ({
        id: ev.eventId,
        email: ev.email,
        accountType: ev.accountType ?? null,
        status: ev.loginStatus,
        timestamp: ev.timestamp,
      }),
    );
  },

  async listActivity() {
    const result = await expressRequest<{ logs: BackendAuditLog[] }>(
      "/admin/audit-logs",
      { query: { limit: 25 } },
    );
    return (result.logs || []).map(
      (log): ActivityLog => ({
        id: log.auditId,
        actorName: log.adminId,
        actorRole: "ADMIN",
        activity: `${log.action}: ${log.targetUserId} (${log.previousStatus} -> ${log.newStatus})`,
        timestamp: log.timestamp,
      }),
    );
  },
};