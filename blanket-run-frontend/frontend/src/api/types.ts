export type Role = "DONOR" | "VOLUNTEER" | "SHELTER" | "ADMIN";
export type ApprovalStatus = "PENDING" | "APPROVED" | "REJECTED";
export type ActiveStatus = "ACTIVE" | "DEACTIVATED";
export type DonationStatus = "PENDING" | "MATCHED" | "PICKUP_SCHEDULED" | "IN_TRANSIT" | "COMPLETED" | "CANCELLED";
export type NeedPriority = "HIGH" | "MEDIUM" | "LOW";
export type NeedStatus = "ACTIVE" | "FULFILLED";
export type MatchStatus = "PENDING" | "CONFIRMED" | "PICKED_UP" | "DELIVERED" | "COMPLETED";
export type SignInStatus = "SUCCESS" | "FAILED";

export interface UserProfile {
  userId: string;
  name: string;
  email: string;
  phone?: string | null;
  role: Role;
  approvalStatus: ApprovalStatus;
  activeStatus: ActiveStatus;
  details?: string | null;
  organizationName?: string | null;
  isVerifiedNGO?: boolean | null;
  proofKey?: string | null;
  createdAt: string;
}

export interface SavedAddress {
  id: string;
  userId: string;
  label: string;
  addressLine: string;
  city?: string | null;
  pincode?: string | null;
  lat?: number | null;
  lng?: number | null;
  isDefault?: boolean | null;
}

export interface Donation {
  id: string;
  donorId: string;
  donorName: string;
  category: string;
  quantity: number;
  condition?: string | null;
  notes?: string | null;
  addressText: string;
  lat?: number | null;
  lng?: number | null;
  status: DonationStatus;
  createdAt: string;
}

export interface ShelterNeed {
  id: string;
  shelterId: string;
  shelterName: string;
  isVerifiedNGO?: boolean | null;
  category: string;
  quantityNeeded: number;
  quantityFulfilled: number;
  priority: NeedPriority;
  status: NeedStatus;
  locationText?: string | null;
  lat?: number | null;
  lng?: number | null;
  createdAt: string;
}

export interface MatchPickup {
  id: string;
  donationId: string;
  shelterNeedId: string;
  donorId: string;
  shelterId: string;
  volunteerId?: string | null;
  status: MatchStatus;
  scheduledTime?: string | null;
  pickupAddress?: string | null;
  lat?: number | null;
  lng?: number | null;
  completedAt?: string | null;
  createdAt?: string;
  routeProgressPercent?: number;
  halfwayReached?: boolean;
  quantity?: number;
  originalQuantity?: number | null;
  isCancelled?: boolean;
  cancellationReason?: string | null;
  affectedQuantity?: number | null;
  replacementQuantity?: number | null;
  replacementStatus?: string | null;
  replacementCategory?: string | null;
  donorName?: string | null;
  rawStatus?: string | null;
  routeDistanceKm?: number | null;
  estimatedDurationMinutes?: number | null;
  routeProvider?: string | null;
  isLiveRoute?: boolean;
  requiresVolunteerResolution?: boolean;
  volunteerAcknowledgedChange?: boolean;
  shelterCancelledAfterPickup?: boolean;
  alternativeProposals?: Array<{
    proposalId: string;
    targetShelterId: string;
    targetShelterName: string;
    targetRequestId: string;
    quantity: number;
    status: string;
    reason?: string;
    createdAt?: string;
  }> | null;
  returnWorkflow?: {
    status: string;
    returnQuantity: number;
    reason?: string;
    requestedAt?: string;
    approvedAt?: string | null;
    confirmedAt?: string | null;
    returnedQuantity?: number | null;
  } | null;
  liveLocation?: { latitude: number; longitude: number; updatedAt?: string } | null;
  lastLocationUpdatedAt?: string | null;
  estimatedArrival?: string | null;
  remainingMinutes?: number | null;
}

export interface AlternativeShelterOption {
  shelterId: string;
  shelterName: string;
  requestId: string;
  address: string;
  distanceKm: number | null;
  estimatedMinutes?: number | null;
  remainingRequiredQuantity: number;
  canFullyAbsorb: boolean;
  maxAssignableQuantity: number;
  recommended?: boolean;
  route?: {
    distanceKm: number;
    estimatedMinutes: number;
    eta: string;
    isLiveRoute: boolean;
    provider: string;
    fallbackReason?: string | null;
  } | null;
}

export interface VolunteerShelterRequirement {
  requestId: string;
  itemCategory: string;
  itemName?: string;
  quantityRequired: number;
  receivedQuantity: number;
  committedQuantity: number;
  remainingQuantity: number;
  priority: string;
  status: string;
  requiredByDate?: string | null;
  receivingLocation?: { address?: string; latitude?: number | null; longitude?: number | null } | null;
}

export interface VolunteerShelterView {
  shelterId: string;
  shelterName: string;
  isVerifiedNGO: boolean;
  address: string;
  city?: string;
  state?: string;
  latitude?: number | null;
  longitude?: number | null;
  distanceKm?: number | null;
  activeNeedsCount: number;
  totalRemainingNeed: number;
  requirements: VolunteerShelterRequirement[];
}

export interface DeliveryRouteInfo {
  deliveryId: string;
  stage: "TO_PICKUP" | "TO_SHELTER" | "RETURN";
  route: {
    distanceKm: number;
    estimatedMinutes: number;
    eta: string;
    provider: string;
    isLiveRoute: boolean;
    fallbackReason?: string | null;
    geometry: [number, number][];
  } | null;
  routeProgressPercent: number;
  provider?: string | null;
  isLiveRoute: boolean;
  fallbackReason?: string | null;
}

export interface DeliveryTracking {
  deliveryId: string;
  deliveryStatus: string;
  volunteerId?: string | null;
  volunteerName?: string | null;
  liveLocation?: {
    latitude: number;
    longitude: number;
    updatedAt?: string;
  } | null;
  isLocationStale?: boolean;
  lastLocationUpdatedAt?: string | null;
  routeProgressPercent?: number;
  remainingMinutes?: number | null;
  eta?: string | null;
  pickupLocation?: { address?: string; latitude?: number | null; longitude?: number | null } | null;
  receivingLocation?: { address?: string; latitude?: number | null; longitude?: number | null } | null;
  route?: {
    distanceKm?: number;
    estimatedMinutes?: number;
    source?: string;
    geometry?: [number, number][];
  } | null;
}

export interface VolunteerNotification {
  notificationId: string;
  category: string;
  message: string;
  isRead: boolean;
  createdAt: string;
  relatedDeliveryId?: string | null;
}

export interface SignInEvent {
  id: string;
  email: string;
  accountType?: string | null;
  status: SignInStatus;
  timestamp: string;
}

export interface ActivityLog {
  id: string;
  actorName: string;
  actorRole?: string | null;
  activity: string;
  timestamp: string;
}

export interface Impact {
  delivered: number;
  verifiedShelters: number;
  activeVolunteers: number;
}

export interface SignUpInput {
  name: string;
  email: string;
  password: string;
  role: Exclude<Role, "ADMIN">;
  phone?: string;
  organizationName?: string;
  address?: string;
  city?: string;
  state?: string;
  proof?: File | null;
}

export interface DonationInput {
  category: string;
  quantity: number;
  condition?: string;
  notes?: string;
  addressText: string;
  lat?: number | null;
  lng?: number | null;
  shelterNeedId?: string | null;
  shelterId?: string | null;
}

export interface NeedInput {
  id?: string;
  category: string;
  quantityNeeded: number;
  priority: NeedPriority;
  locationText?: string;
  lat?: number | null;
  lng?: number | null;
}

export interface AddressInput {
  id?: string;
  label: string;
  addressLine: string;
  city?: string;
  pincode?: string;
  lat?: number | null;
  lng?: number | null;
  isDefault?: boolean;
}

export type ProfilePatch = Partial<Pick<UserProfile, "name" | "phone" | "details" | "organizationName">>;

export interface DonorNotification {
  notificationId: string;
  donorId: string;
  category: string;
  title: string;
  message: string;
  isRead: boolean;
  readAt?: string | null;
  createdAt: string;
  relatedDonationId?: string | null;
  relatedMatchId?: string | null;
}

export interface Board {
  donations: Donation[];
  needs: ShelterNeed[];
  matches: MatchPickup[];
  people: UserProfile[];
}

export interface Api {
  mode: "demo" | "live" | "express";
  subscribe(fn: () => void): () => void;

  currentUser(): Promise<UserProfile | null>;
  signUp(input: SignUpInput): Promise<{ demoCode?: string; pendingApproval?: boolean }>;
  confirmSignUp(email: string, code: string): Promise<void>;
  resendCode(email: string): Promise<{ demoCode?: string }>;
  signIn(email: string, password: string): Promise<UserProfile>;
  signOut(): Promise<void>;
  forgotPassword(email: string): Promise<{ demoCode?: string }>;
  confirmForgotPassword(email: string, code: string, newPassword: string): Promise<void>;
  changePassword(oldPassword: string, newPassword: string): Promise<void>;

  impact(): Promise<Impact>;
  publicNeeds(): Promise<ShelterNeed[]>;
  board(): Promise<Board>;

  updateProfile(patch: ProfilePatch): Promise<UserProfile>;
  uploadProof(file: File): Promise<string>;
  proofUrl(key: string): Promise<string>;

  listAddresses(): Promise<SavedAddress[]>;
  saveAddress(input: AddressInput): Promise<SavedAddress>;
  deleteAddress(id: string): Promise<void>;
  setDefaultAddress(id: string): Promise<void>;

  createDonation(input: DonationInput): Promise<Donation>;
  updateDonation(id: string, input: Partial<DonationInput>): Promise<Donation>;
  cancelDonation(id: string): Promise<void>;

  listNotifications?(): Promise<{ notifications: DonorNotification[]; unreadCount: number }>;
  markNotificationRead?(id: string): Promise<void>;
  markAllNotificationsRead?(): Promise<void>;

  cancelDeliveryOrder?(deliveryId: string, reason?: string): Promise<void>;
  reduceDeliveryQuantity?(deliveryId: string, newQuantity: number, reason?: string): Promise<void>;
  requestPartialReplacement?(
    deliveryId: string,
    affectedQuantity: number,
    replacementCategory?: string,
    reason?: string,
  ): Promise<void>;
  getDeliveryTracking?(deliveryId: string): Promise<DeliveryTracking>;
  listVolunteerNotifications?(): Promise<{ notifications: VolunteerNotification[]; unreadCount: number }>;
  markVolunteerNotificationRead?(id: string): Promise<void>;
  markAllVolunteerNotificationsRead?(): Promise<void>;
  getVolunteerSettings?(): Promise<{ availability: "AVAILABLE" | "UNAVAILABLE"; locationSharingEnabled: boolean }>;
  updateVolunteerAvailability?(availability: "AVAILABLE" | "UNAVAILABLE"): Promise<{ availability: "AVAILABLE" | "UNAVAILABLE" }>;
  startPickupNavigation?(deliveryId: string): Promise<void>;
  startDeliveryTransit?(deliveryId: string): Promise<void>;
  postVolunteerLocation?(
    deliveryId: string,
    coords: { latitude: number; longitude: number },
  ): Promise<{
    routeProgressPercent: number;
    remainingMinutes: number | null;
    eta: string | null;
    liveLocation: { latitude: number; longitude: number; updatedAt: string };
  }>;
  getDeliveryRoute?(deliveryId: string, coords?: { latitude: number; longitude: number }): Promise<DeliveryRouteInfo>;
  acknowledgeDeliveryChange?(deliveryId: string, note?: string): Promise<void>;
  listAlternativeShelters?(deliveryId: string): Promise<{ alternatives: AlternativeShelterOption[] }>;
  proposeAlternativeShelter?(
    deliveryId: string,
    input: { targetShelterId: string; targetRequestId: string; quantity: number; reason?: string },
  ): Promise<void>;
  approveAlternativeProposal?(deliveryId: string, proposalId: string): Promise<void>;
  rejectAlternativeProposal?(deliveryId: string, proposalId: string, reason?: string): Promise<void>;
  requestDeliveryReturn?(deliveryId: string, input: { reason: string; returnQuantity: number }): Promise<void>;
  approveDeliveryReturn?(deliveryId: string): Promise<void>;
  confirmDeliveryReturn?(deliveryId: string, input: { returnedQuantity: number; note?: string }): Promise<void>;
  listVolunteerShelters?(coords?: { latitude: number; longitude: number }): Promise<{ shelters: VolunteerShelterView[]; total: number }>;

  saveNeed(input: NeedInput): Promise<ShelterNeed>;
  deleteNeed(id: string): Promise<void>;

  matchDonation(donationId: string, needId: string): Promise<MatchPickup>;
  acceptPickup(matchId: string, scheduledTime: string): Promise<void>;
  releasePickup(matchId: string): Promise<void>;
  markPickedUp(matchId: string): Promise<void>;
  markDelivered(matchId: string): Promise<void>;
  confirmHandover(matchId: string): Promise<void>;

  listUsers(): Promise<UserProfile[]>;
  setApproval(userId: string, status: ApprovalStatus): Promise<void>;
  setActive(userId: string, status: ActiveStatus): Promise<void>;
  setVerifiedNGO(userId: string, verified: boolean): Promise<void>;
  listSignIns(): Promise<SignInEvent[]>;
  listActivity(): Promise<ActivityLog[]>;
}

export type ApiErrorCode =
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "BAD_CREDENTIALS"
  | "USER_NOT_CONFIRMED"
  | "USER_EXISTS"
  | "BAD_CODE"
  | "WEAK_PASSWORD"
  | "PENDING_APPROVAL"
  | "REJECTED"
  | "DEACTIVATED"
  | "CONFLICT"
  | "NOT_CONFIGURED"
  | "UNKNOWN";

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: ApiErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export const CATEGORIES = ["Blankets", "Jackets", "Sleeping Bags", "Winter Kits"] as const;
export const CONDITIONS = ["New", "Like new", "Gently used"] as const;

export const ROLE_LABEL: Record<Role, string> = { DONOR: "Donor", VOLUNTEER: "Volunteer", SHELTER: "Shelter", ADMIN: "Admin" };

export const DONATION_LABEL: Record<DonationStatus, string> = {
  PENDING: "Waiting for a match",
  MATCHED: "Matched",
  PICKUP_SCHEDULED: "Pickup scheduled",
  IN_TRANSIT: "On the way",
  COMPLETED: "Handed over",
  CANCELLED: "Cancelled",
};

export const MATCH_LABEL: Record<MatchStatus, string> = {
  PENDING: "Needs a volunteer",
  CONFIRMED: "Pickup scheduled",
  PICKED_UP: "Picked up",
  DELIVERED: "Delivered",
  COMPLETED: "Handover confirmed",
};

export const PRIORITY_LABEL: Record<NeedPriority, string> = { HIGH: "High priority", MEDIUM: "Medium", LOW: "Low" };

export const isOpen = (m: MatchPickup) => m.status !== "DELIVERED" && m.status !== "COMPLETED";
export const remaining = (n: ShelterNeed) => Math.max(0, n.quantityNeeded - n.quantityFulfilled);

export function onTheWay(need: ShelterNeed, matches: MatchPickup[], donations: Donation[]) {
  const byId = new Map(donations.map((d) => [d.id, d]));
  return matches.filter((m) => m.shelterNeedId === need.id && m.status !== "COMPLETED").reduce((s, m) => s + (byId.get(m.donationId)?.quantity ?? 0), 0);
}

export function plural(n: number, category: string) {
  const c = category.toLowerCase();
  if (n === 1) {
    if (c.endsWith("bags")) return `1 ${c.slice(0, -1)}`;
    if (c.endsWith("kits")) return `1 ${c.slice(0, -1)}`;
    if (c.endsWith("s")) return `1 ${c.slice(0, -1)}`;
  }
  return `${n} ${c}`;
}
