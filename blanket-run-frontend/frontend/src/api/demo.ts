import { seed, type DemoAccount, type DemoDB } from "./seed";
import {
  ApiError,
  ROLE_LABEL,
  plural,
  type ActiveStatus,
  type Api,
  type ApprovalStatus,
  type Donation,
  type MatchPickup,
  type Role,
  type ShelterNeed,
  type UserProfile,
} from "./types";

const DB_KEY = "blanketrun.demo.v5";
const SESSION_KEY = "blanketrun.demo.session";

let db: DemoDB = load();
let sessionId: string | null = readSession();
const listeners = new Set<() => void>();

function load(): DemoDB {
  try {
    const raw = localStorage.getItem(DB_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as DemoDB;
      if (parsed.version === 5) return parsed;
    }
  } catch {
    /* fall through */
  }
  return seed();
}

function readSession() {
  try {
    return localStorage.getItem(SESSION_KEY);
  } catch {
    return null;
  }
}

function persist() {
  try {
    localStorage.setItem(DB_KEY, JSON.stringify(db));
    if (sessionId) localStorage.setItem(SESSION_KEY, sessionId);
    else localStorage.removeItem(SESSION_KEY);
  } catch {
    /* storage may be full or blocked: the demo keeps working in memory */
  }
}

function commit() {
  persist();
  listeners.forEach((fn) => fn());
}

const wait = (ms = 220) => new Promise((r) => setTimeout(r, ms + Math.random() * 120));
const uid = (p: string) => `${p}_${Math.random().toString(36).slice(2, 9)}`;
const now = () => new Date().toISOString();
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
const publicProfile = ({ password: _p, confirmed: _c, ...rest }: DemoAccount): UserProfile => rest;
const normal = (email: string) => email.trim().toLowerCase();

function me(): DemoAccount {
  const u = db.profiles.find((p) => p.userId === sessionId);
  if (!u) throw new ApiError(401, "UNAUTHENTICATED", "Please sign in again.");
  return u;
}

function need(...roles: Role[]) {
  const u = me();
  if (!roles.includes(u.role)) throw new ApiError(403, "FORBIDDEN", "Your account can't do that.");
  if (u.activeStatus === "DEACTIVATED") throw new ApiError(403, "DEACTIVATED", "This account has been deactivated.");
  if (u.role !== "ADMIN" && u.approvalStatus !== "APPROVED")
    throw new ApiError(403, "PENDING_APPROVAL", "An admin needs to approve your account before you can do this.");
  return u;
}

function log(actor: DemoAccount, activity: string) {
  db.activity.unshift({ id: uid("l"), actorName: actor.name, actorRole: actor.role, activity, timestamp: now() });
  db.activity = db.activity.slice(0, 200);
}

function code(email: string) {
  const c = String(Math.floor(100000 + Math.random() * 900000));
  db.codes[normal(email)] = c;
  return c;
}

function findMatch(id: string) {
  const m = db.matches.find((x) => x.id === id);
  if (!m) throw new ApiError(404, "NOT_FOUND", "That pickup no longer exists.");
  return m;
}

function donationOf(m: MatchPickup) {
  const d = db.donations.find((x) => x.id === m.donationId);
  if (!d) throw new ApiError(404, "NOT_FOUND", "That donation no longer exists.");
  return d;
}

function needOf(m: MatchPickup) {
  return db.needs.find((x) => x.id === m.shelterNeedId);
}

function createMatch(d: Donation, n: ShelterNeed): MatchPickup {
  const m: MatchPickup = {
    id: uid("m"),
    donationId: d.id,
    shelterNeedId: n.id,
    donorId: d.donorId,
    shelterId: n.shelterId,
    volunteerId: null,
    status: "PENDING",
    pickupAddress: d.addressText,
    lat: d.lat,
    lng: d.lng,
    createdAt: now(),
  };
  db.matches.unshift(m);
  d.status = "MATCHED";
  return m;
}

function proofSvg(key: string) {
  const owner = db.profiles.find((p) => key.includes(p.userId));
  const file = key.split("/").pop() ?? "document";
  const title = file.replace(/^\d+-/, "").replace(/\.[a-z]+$/i, "").replace(/[-_]/g, " ");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="420" viewBox="0 0 640 420"><rect width="640" height="420" rx="24" fill="#f4f4f5"/><rect x="24" y="24" width="592" height="372" rx="16" fill="#fff" stroke="#e4e4e7"/><rect x="56" y="64" width="120" height="150" rx="10" fill="#e8edf5"/><circle cx="116" cy="118" r="28" fill="#4a6fa5" opacity=".35"/><rect x="80" y="160" width="72" height="34" rx="17" fill="#4a6fa5" opacity=".25"/><text x="208" y="96" font-family="sans-serif" font-size="26" fill="#18181b" text-transform="capitalize">${title}</text><text x="208" y="136" font-family="sans-serif" font-size="18" fill="#52525b">${owner?.organizationName ?? owner?.name ?? "Applicant"}</text><text x="208" y="168" font-family="sans-serif" font-size="15" fill="#71717a">${owner?.email ?? ""}</text><rect x="208" y="196" width="300" height="10" rx="5" fill="#e4e4e7"/><rect x="208" y="218" width="240" height="10" rx="5" fill="#e4e4e7"/><text x="56" y="350" font-family="sans-serif" font-size="14" fill="#a1a1aa">Sample document for the Blanket Run demo</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export const demoApi: Api = {
  mode: "demo",

  subscribe(fn) {
    listeners.add(fn);
    const onStorage = (e: StorageEvent) => {
      if (e.key === DB_KEY) {
        db = load();
        fn();
      }
    };
    addEventListener("storage", onStorage);
    return () => {
      listeners.delete(fn);
      removeEventListener("storage", onStorage);
    };
  },

  async currentUser() {
    const u = db.profiles.find((p) => p.userId === sessionId);
    if (!u || u.activeStatus === "DEACTIVATED" || u.approvalStatus === "REJECTED") return null;
    return publicProfile(u);
  },

  async signUp(input) {
    await wait();
    const email = normal(input.email);
    if (db.profiles.some((p) => p.email === email)) throw new ApiError(409, "USER_EXISTS", "An account with this email already exists. Try signing in.");
    if (input.password.length < 8) throw new ApiError(400, "WEAK_PASSWORD", "Use at least 8 characters for your password.");
    const userId = uid("u");
    let proofKey: string | null = null;
    if (input.proof) {
      proofKey = `proofs/${userId}/${Date.now()}-${input.proof.name}`;
      db.proofs[proofKey] = await fileToDataUrl(input.proof);
    }
    const acct: DemoAccount = {
      userId,
      name: input.name.trim(),
      email,
      phone: input.phone || null,
      role: input.role,
      approvalStatus: "PENDING",
      activeStatus: "ACTIVE",
      organizationName: input.organizationName || null,
      isVerifiedNGO: false,
      proofKey,
      details: null,
      createdAt: now(),
      password: input.password,
      confirmed: false,
    };
    db.profiles.push(acct);
    log(acct, `Registered as ${ROLE_LABEL[acct.role]}`);
    const c = code(email);
    commit();
    return { demoCode: c };
  },

  async confirmSignUp(email, c) {
    await wait();
    const acct = db.profiles.find((p) => p.email === normal(email));
    if (!acct) throw new ApiError(404, "NOT_FOUND", "We couldn't find an account with that email.");
    if (db.codes[acct.email] !== c.trim()) throw new ApiError(400, "BAD_CODE", "That code doesn't match. Check the latest code and try again.");
    acct.confirmed = true;
    delete db.codes[acct.email];
    commit();
  },

  async resendCode(email) {
    await wait();
    const c = code(email);
    commit();
    return { demoCode: c };
  },

  async signIn(email, password) {
    await wait(320);
    const acct = db.profiles.find((p) => p.email === normal(email));
    const fail = (status: number, codeName: ConstructorParameters<typeof ApiError>[1], msg: string) => {
      db.signIns.unshift({ id: uid("s"), email: normal(email), accountType: acct ? ROLE_LABEL[acct.role] : "Unknown", status: "FAILED", timestamp: now() });
      commit();
      return new ApiError(status, codeName, msg);
    };
    if (!acct || acct.password !== password) throw fail(401, "BAD_CREDENTIALS", "That email and password don't match.");
    if (!acct.confirmed) throw fail(403, "USER_NOT_CONFIRMED", "Please verify your email first.");
    if (acct.activeStatus === "DEACTIVATED") throw fail(403, "DEACTIVATED", "This account has been deactivated. Contact the Blanket Run team to restore it.");
    if (acct.approvalStatus === "REJECTED") throw fail(403, "REJECTED", "This registration wasn't approved. Contact the Blanket Run team if you think this is a mistake.");
    sessionId = acct.userId;
    db.signIns.unshift({ id: uid("s"), email: acct.email, accountType: ROLE_LABEL[acct.role], status: "SUCCESS", timestamp: now() });
    db.signIns = db.signIns.slice(0, 200);
    commit();
    return publicProfile(acct);
  },

  async signOut() {
    sessionId = null;
    commit();
  },

  async forgotPassword(email) {
    await wait();
    const acct = db.profiles.find((p) => p.email === normal(email));
    if (!acct) throw new ApiError(404, "NOT_FOUND", "We couldn't find an account with that email.");
    const c = code(email);
    commit();
    return { demoCode: c };
  },

  async confirmForgotPassword(email, c, newPassword) {
    await wait();
    const acct = db.profiles.find((p) => p.email === normal(email));
    if (!acct) throw new ApiError(404, "NOT_FOUND", "We couldn't find an account with that email.");
    if (db.codes[acct.email] !== c.trim()) throw new ApiError(400, "BAD_CODE", "That code doesn't match. Check the latest code and try again.");
    if (newPassword.length < 8) throw new ApiError(400, "WEAK_PASSWORD", "Use at least 8 characters for your password.");
    acct.password = newPassword;
    acct.confirmed = true;
    delete db.codes[acct.email];
    commit();
  },

  async changePassword(oldPassword, newPassword) {
    await wait();
    const acct = me();
    if (acct.password !== oldPassword) throw new ApiError(400, "BAD_CREDENTIALS", "Your current password isn't right.");
    if (newPassword.length < 8) throw new ApiError(400, "WEAK_PASSWORD", "Use at least 8 characters for your password.");
    acct.password = newPassword;
    commit();
  },

  async impact() {
    await wait(120);
    return {
      delivered: db.matches.filter((m) => m.status === "DELIVERED" || m.status === "COMPLETED").length,
      verifiedShelters: db.profiles.filter((p) => p.role === "SHELTER" && p.approvalStatus === "APPROVED" && p.isVerifiedNGO && p.activeStatus === "ACTIVE").length,
      activeVolunteers: db.profiles.filter((p) => p.role === "VOLUNTEER" && p.approvalStatus === "APPROVED" && p.activeStatus === "ACTIVE").length,
    };
  },

  async publicNeeds() {
    await wait(120);
    return clone(db.needs.filter((n) => n.status === "ACTIVE"));
  },

  async board() {
    await wait(160);
    me();
    return clone({ donations: db.donations, needs: db.needs, matches: db.matches, people: db.profiles.map(publicProfile) });
  },

  async updateProfile(patch) {
    await wait();
    const acct = me();
    Object.assign(acct, patch);
    if (patch.name) {
      db.donations.filter((d) => d.donorId === acct.userId).forEach((d) => (d.donorName = acct.name));
      if (acct.role === "SHELTER" && patch.organizationName) db.needs.filter((n) => n.shelterId === acct.userId).forEach((n) => (n.shelterName = patch.organizationName!));
    }
    log(acct, "Updated profile details");
    commit();
    return publicProfile(acct);
  },

  async uploadProof(file) {
    await wait(400);
    const acct = me();
    if (file.size > 2_000_000) throw new ApiError(400, "UNKNOWN", "Please choose a file under 2 MB for the demo.");
    const key = `proofs/${acct.userId}/${Date.now()}-${file.name}`;
    db.proofs[key] = await fileToDataUrl(file);
    acct.proofKey = key;
    log(acct, "Uploaded a verification document");
    commit();
    return key;
  },

  async proofUrl(key) {
    await wait(120);
    return db.proofs[key] ?? proofSvg(key);
  },

  async listAddresses() {
    await wait(100);
    const acct = me();
    return clone(db.addresses.filter((a) => a.userId === acct.userId));
  },

  async saveAddress(input) {
    await wait();
    const acct = me();
    const mine = db.addresses.filter((a) => a.userId === acct.userId);
    const isDefault = input.isDefault ?? mine.length === 0;
    if (isDefault) mine.forEach((a) => (a.isDefault = false));
    let a = input.id ? db.addresses.find((x) => x.id === input.id && x.userId === acct.userId) : undefined;
    if (a) Object.assign(a, { ...input, isDefault: isDefault || a.isDefault });
    else {
      a = { id: uid("a"), userId: acct.userId, label: input.label, addressLine: input.addressLine, city: input.city ?? null, pincode: input.pincode ?? null, lat: input.lat ?? null, lng: input.lng ?? null, isDefault };
      db.addresses.push(a);
    }
    commit();
    return clone(a);
  },

  async deleteAddress(id) {
    await wait();
    const acct = me();
    const was = db.addresses.find((a) => a.id === id && a.userId === acct.userId);
    db.addresses = db.addresses.filter((a) => !(a.id === id && a.userId === acct.userId));
    if (was?.isDefault) {
      const next = db.addresses.find((a) => a.userId === acct.userId);
      if (next) next.isDefault = true;
    }
    commit();
  },

  async setDefaultAddress(id) {
    await wait(120);
    const acct = me();
    db.addresses.filter((a) => a.userId === acct.userId).forEach((a) => (a.isDefault = a.id === id));
    commit();
  },

  async createDonation(input) {
    await wait(360);
    const acct = need("DONOR");
    if (input.quantity < 1) throw new ApiError(400, "UNKNOWN", "Add at least one item.");
    const d: Donation = {
      id: uid("d"),
      donorId: acct.userId,
      donorName: acct.name,
      category: input.category,
      quantity: input.quantity,
      condition: input.condition ?? null,
      notes: input.notes ?? null,
      addressText: input.addressText,
      lat: input.lat ?? null,
      lng: input.lng ?? null,
      status: "PENDING",
      createdAt: now(),
    };
    db.donations.unshift(d);
    const n = input.shelterNeedId ? db.needs.find((x) => x.id === input.shelterNeedId && x.status === "ACTIVE") : undefined;
    if (n) {
      createMatch(d, n);
      log(acct, `Donated ${plural(d.quantity, d.category)} to ${n.shelterName}`);
    } else log(acct, `Listed ${plural(d.quantity, d.category)} for pickup`);
    commit();
    return clone(d);
  },

  async updateDonation(id, input) {
    await wait();
    const acct = need("DONOR");
    const d = db.donations.find((x) => x.id === id);
    if (!d) throw new ApiError(404, "NOT_FOUND", "That donation no longer exists.");
    if (d.donorId !== acct.userId) throw new ApiError(403, "FORBIDDEN", "You can only edit your own donations.");
    if (d.status !== "PENDING") throw new ApiError(400, "CONFLICT", "Only pending donations can be edited.");
    if (input.category !== undefined) d.category = input.category;
    if (input.quantity !== undefined) d.quantity = input.quantity;
    if (input.condition !== undefined) d.condition = input.condition ?? null;
    if (input.notes !== undefined) d.notes = input.notes ?? null;
    if (input.addressText !== undefined) d.addressText = input.addressText;
    if (input.lat !== undefined) d.lat = input.lat ?? null;
    if (input.lng !== undefined) d.lng = input.lng ?? null;
    commit();
    return clone(d);
  },

  async cancelDonation(id) {
    await wait();
    const acct = need("DONOR", "ADMIN");
    const d = db.donations.find((x) => x.id === id);
    if (!d) throw new ApiError(404, "NOT_FOUND", "That donation no longer exists.");
    if (acct.role !== "ADMIN" && d.donorId !== acct.userId) throw new ApiError(403, "FORBIDDEN", "You can only cancel your own donations.");
    const m = db.matches.find((x) => x.donationId === id);
    if (m && m.volunteerId) throw new ApiError(409, "CONFLICT", "A volunteer is already on this pickup. Message the coordinator to cancel it.");
    db.matches = db.matches.filter((x) => x.donationId !== id);
    d.status = "CANCELLED";
    log(acct, `Cancelled ${plural(d.quantity, d.category)}`);
    commit();
  },

  async saveNeed(input) {
    await wait();
    const acct = need("SHELTER", "ADMIN");
    let n = input.id ? db.needs.find((x) => x.id === input.id) : undefined;
    if (n) {
      if (acct.role !== "ADMIN" && n.shelterId !== acct.userId) throw new ApiError(403, "FORBIDDEN", "You can only change your own shelter's needs.");
      Object.assign(n, { category: input.category, quantityNeeded: input.quantityNeeded, priority: input.priority, locationText: input.locationText ?? n.locationText, lat: input.lat ?? n.lat, lng: input.lng ?? n.lng });
      n.status = n.quantityFulfilled >= n.quantityNeeded ? "FULFILLED" : "ACTIVE";
      log(acct, `Updated the ${n.category.toLowerCase()} need for ${n.shelterName}`);
    } else {
      if (acct.role !== "SHELTER") throw new ApiError(403, "FORBIDDEN", "Needs are posted from a shelter account.");
      const last = db.needs.find((x) => x.shelterId === acct.userId);
      n = {
        id: uid("n"),
        shelterId: acct.userId,
        shelterName: acct.organizationName ?? acct.name,
        isVerifiedNGO: !!acct.isVerifiedNGO,
        category: input.category,
        quantityNeeded: input.quantityNeeded,
        quantityFulfilled: 0,
        priority: input.priority,
        status: "ACTIVE",
        locationText: input.locationText ?? last?.locationText ?? null,
        lat: input.lat ?? last?.lat ?? null,
        lng: input.lng ?? last?.lng ?? null,
        createdAt: now(),
      };
      db.needs.unshift(n);
      log(acct, `Posted a need for ${plural(n.quantityNeeded, n.category)}`);
    }
    commit();
    return clone(n);
  },

  async deleteNeed(id) {
    await wait();
    const acct = need("SHELTER", "ADMIN");
    const n = db.needs.find((x) => x.id === id);
    if (!n) return;
    if (acct.role !== "ADMIN" && n.shelterId !== acct.userId) throw new ApiError(403, "FORBIDDEN", "You can only remove your own shelter's needs.");
    if (db.matches.some((m) => m.shelterNeedId === id && m.status !== "COMPLETED")) throw new ApiError(409, "CONFLICT", "Items are already on their way for this need. Wait for them to arrive first.");
    db.needs = db.needs.filter((x) => x.id !== id);
    log(acct, `Removed the ${n.category.toLowerCase()} need`);
    commit();
  },

  async matchDonation(donationId, needId) {
    await wait();
    const acct = need("ADMIN", "DONOR");
    const d = db.donations.find((x) => x.id === donationId);
    const n = db.needs.find((x) => x.id === needId);
    if (!d || !n) throw new ApiError(404, "NOT_FOUND", "That donation or need no longer exists.");
    if (d.status !== "PENDING") throw new ApiError(409, "CONFLICT", "This donation is already matched.");
    const m = createMatch(d, n);
    log(acct, `Matched ${plural(d.quantity, d.category)} to ${n.shelterName}`);
    commit();
    return clone(m);
  },

  async acceptPickup(matchId, scheduledTime) {
    await wait();
    const acct = need("VOLUNTEER", "ADMIN");
    const m = findMatch(matchId);
    if (m.volunteerId && m.volunteerId !== acct.userId) throw new ApiError(409, "CONFLICT", "Another volunteer took this pickup a moment ago.");
    m.volunteerId = acct.role === "ADMIN" ? m.volunteerId ?? acct.userId : acct.userId;
    m.status = "CONFIRMED";
    m.scheduledTime = scheduledTime;
    const d = donationOf(m);
    d.status = "PICKUP_SCHEDULED";
    log(acct, `Scheduled a pickup of ${plural(d.quantity, d.category)}`);
    commit();
  },

  async releasePickup(matchId) {
    await wait();
    const acct = need("VOLUNTEER", "ADMIN");
    const m = findMatch(matchId);
    if (acct.role !== "ADMIN" && m.volunteerId !== acct.userId) throw new ApiError(403, "FORBIDDEN", "This pickup isn't yours.");
    if (m.status !== "CONFIRMED") throw new ApiError(409, "CONFLICT", "This pickup has already been collected.");
    m.volunteerId = null;
    m.status = "PENDING";
    m.scheduledTime = null;
    const d = donationOf(m);
    d.status = "MATCHED";
    log(acct, `Released a pickup of ${plural(d.quantity, d.category)}`);
    commit();
  },

  async markPickedUp(matchId) {
    await wait();
    const acct = need("VOLUNTEER", "ADMIN");
    const m = findMatch(matchId);
    if (acct.role !== "ADMIN" && m.volunteerId !== acct.userId) throw new ApiError(403, "FORBIDDEN", "This pickup isn't yours.");
    m.status = "PICKED_UP";
    const d = donationOf(m);
    d.status = "IN_TRANSIT";
    log(acct, `Picked up ${plural(d.quantity, d.category)} from ${d.donorName}`);
    commit();
  },

  async markDelivered(matchId) {
    await wait();
    const acct = need("VOLUNTEER", "ADMIN");
    const m = findMatch(matchId);
    if (acct.role !== "ADMIN" && m.volunteerId !== acct.userId) throw new ApiError(403, "FORBIDDEN", "This pickup isn't yours.");
    m.status = "DELIVERED";
    const d = donationOf(m);
    log(acct, `Delivered ${plural(d.quantity, d.category)} to ${needOf(m)?.shelterName ?? "the shelter"}`);
    commit();
  },

  async confirmHandover(matchId) {
    await wait();
    const acct = need("SHELTER", "ADMIN");
    const m = findMatch(matchId);
    if (acct.role !== "ADMIN" && m.shelterId !== acct.userId) throw new ApiError(403, "FORBIDDEN", "This delivery isn't for your shelter.");
    m.status = "COMPLETED";
    m.completedAt = now();
    const d = donationOf(m);
    d.status = "COMPLETED";
    const n = needOf(m);
    if (n) {
      n.quantityFulfilled = Math.min(n.quantityNeeded, n.quantityFulfilled + d.quantity);
      if (n.quantityFulfilled >= n.quantityNeeded) n.status = "FULFILLED";
    }
    log(acct, `Confirmed receiving ${plural(d.quantity, d.category)}`);
    commit();
  },

  async listUsers() {
    await wait(140);
    need("ADMIN");
    return db.profiles.map(publicProfile);
  },

  async setApproval(userId, status: ApprovalStatus) {
    await wait();
    const acct = need("ADMIN");
    const u = db.profiles.find((p) => p.userId === userId);
    if (!u) throw new ApiError(404, "NOT_FOUND", "That account no longer exists.");
    u.approvalStatus = status;
    log(acct, `${status === "APPROVED" ? "Approved" : status === "REJECTED" ? "Rejected" : "Reopened"} ${u.name} (${ROLE_LABEL[u.role]})`);
    commit();
  },

  async setActive(userId, status: ActiveStatus) {
    await wait();
    const acct = need("ADMIN");
    const u = db.profiles.find((p) => p.userId === userId);
    if (!u) throw new ApiError(404, "NOT_FOUND", "That account no longer exists.");
    if (u.userId === acct.userId) throw new ApiError(409, "CONFLICT", "You can't deactivate your own account.");
    u.activeStatus = status;
    log(acct, `${status === "ACTIVE" ? "Reactivated" : "Deactivated"} ${u.name}`);
    commit();
  },

  async setVerifiedNGO(userId, verified) {
    await wait();
    const acct = need("ADMIN");
    const u = db.profiles.find((p) => p.userId === userId);
    if (!u) throw new ApiError(404, "NOT_FOUND", "That account no longer exists.");
    u.isVerifiedNGO = verified;
    db.needs.filter((n) => n.shelterId === userId).forEach((n) => (n.isVerifiedNGO = verified));
    log(acct, `${verified ? "Verified" : "Removed verification for"} ${u.organizationName ?? u.name}`);
    commit();
  },

  async listSignIns() {
    await wait(120);
    need("ADMIN");
    return clone(db.signIns);
  },

  async listActivity() {
    await wait(120);
    need("ADMIN");
    return clone(db.activity);
  },
};

function fileToDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new ApiError(400, "UNKNOWN", "We couldn't read that file."));
    r.readAsDataURL(file);
  });
}

export const demoControls = {
  reset() {
    db = seed();
    commit();
  },
  snapshot: () => clone(db),
  restore(saved?: DemoDB | null) {
    if (saved && saved.version === 5) db = saved;
  },
  sessionId: () => sessionId,
  setSession(id: string | null) {
    sessionId = id;
    persist();
  },
};
