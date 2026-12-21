import { Amplify } from "aws-amplify";
import {
  confirmResetPassword,
  confirmSignUp,
  fetchAuthSession,
  getCurrentUser,
  resendSignUpCode,
  resetPassword,
  signIn,
  signOut,
  signUp,
  updatePassword,
} from "aws-amplify/auth";
import { generateClient } from "aws-amplify/data";
import { getUrl, uploadData } from "aws-amplify/storage";
import type { Schema } from "../../amplify/data/resource";
import { ApiError, ROLE_LABEL, plural, type Api, type Donation, type MatchPickup, type Role, type ShelterNeed, type UserProfile } from "./types";

export function startLive(outputs: Record<string, unknown>): Api {
  Amplify.configure(outputs);
  const client = generateClient<Schema>();

  let profile: UserProfile | null = null;
  let pendingProof: File | null = null;

  const fail = (e: unknown): never => {
    if (e instanceof ApiError) throw e;
    const name = (e as { name?: string })?.name ?? "";
    const message = (e as { message?: string })?.message ?? "Something went wrong. Please try again.";
    if (name === "NotAuthorizedException") throw new ApiError(401, "BAD_CREDENTIALS", "That email and password don't match.");
    if (name === "UserNotConfirmedException") throw new ApiError(403, "USER_NOT_CONFIRMED", "Please verify your email first.");
    if (name === "UsernameExistsException") throw new ApiError(409, "USER_EXISTS", "An account with this email already exists. Try signing in.");
    if (name === "CodeMismatchException" || name === "ExpiredCodeException") throw new ApiError(400, "BAD_CODE", "That code doesn't match or has expired. Ask for a new one.");
    if (name === "InvalidPasswordException") throw new ApiError(400, "WEAK_PASSWORD", "Use at least 8 characters with upper and lower case letters, a number and a symbol.");
    if (name === "UserNotFoundException") throw new ApiError(404, "NOT_FOUND", "We couldn't find an account with that email.");
    if (name === "UserUnAuthenticatedException") throw new ApiError(401, "UNAUTHENTICATED", "Please sign in again.");
    throw new ApiError(500, "UNKNOWN", message);
  };

  const check = <T,>(res: { data: T; errors?: { message: string; errorType?: string }[] }) => {
    if (res.errors?.length) {
      const e = res.errors[0];
      if (e.errorType?.includes("Unauthorized")) throw new ApiError(403, "FORBIDDEN", "Your account can't do that.");
      throw new ApiError(500, "UNKNOWN", e.message);
    }
    return res.data;
  };

  async function all<T>(page: (nextToken?: string | null) => Promise<{ data: T[]; nextToken?: string | null; errors?: { message: string }[] }>) {
    const out: T[] = [];
    let token: string | null | undefined;
    do {
      const res = await page(token);
      out.push(...check(res));
      token = res.nextToken;
    } while (token);
    return out;
  }

  async function groups() {
    const session = await fetchAuthSession();
    return ((session.tokens?.accessToken.payload["cognito:groups"] as string[] | undefined) ?? []).map((g) => g.toUpperCase());
  }

  async function loadProfile(): Promise<UserProfile> {
    const { userId, signInDetails } = await getCurrentUser();
    const isAdmin = (await groups()).includes("ADMIN");
    for (let i = 0; i < 5; i++) {
      const res = await client.models.UserProfile.get({ userId });
      if (res.data) {
        const p = res.data as unknown as UserProfile;
        return { ...p, role: isAdmin ? "ADMIN" : p.role };
      }
      await new Promise((r) => setTimeout(r, 600));
    }
    if (isAdmin) {
      return { userId, name: signInDetails?.loginId ?? "Admin", email: signInDetails?.loginId ?? "", role: "ADMIN", approvalStatus: "APPROVED", activeStatus: "ACTIVE", createdAt: new Date().toISOString() };
    }
    throw new ApiError(404, "NOT_FOUND", "Your profile is still being set up. Please try again in a moment.");
  }

  function me() {
    if (!profile) throw new ApiError(401, "UNAUTHENTICATED", "Please sign in again.");
    return profile;
  }

  function need(...roles: Role[]) {
    const u = me();
    if (!roles.includes(u.role)) throw new ApiError(403, "FORBIDDEN", "Your account can't do that.");
    if (u.activeStatus === "DEACTIVATED") throw new ApiError(403, "DEACTIVATED", "This account has been deactivated.");
    if (u.role !== "ADMIN" && u.approvalStatus !== "APPROVED") throw new ApiError(403, "PENDING_APPROVAL", "An admin needs to approve your account before you can do this.");
    return u;
  }

  async function log(activity: string) {
    const u = profile;
    if (!u) return;
    await client.models.ActivityLog.create({ actorName: u.name, actorRole: u.role, activity, timestamp: new Date().toISOString() });
  }

  async function recordSignIn(email: string, status: "SUCCESS" | "FAILED", accountType?: string) {
    try {
      await client.models.SignInEvent.create(
        { email: email.toLowerCase(), accountType: accountType ?? "Unknown", status, timestamp: new Date().toISOString() },
        { authMode: status === "SUCCESS" ? "userPool" : "apiKey" },
      );
    } catch {
      /* the audit trail must never block a sign-in */
    }
  }

  async function getMatch(id: string) {
    const m = check(await client.models.MatchPickup.get({ id }));
    if (!m) throw new ApiError(404, "NOT_FOUND", "That pickup no longer exists.");
    return m as unknown as MatchPickup;
  }

  async function getDonation(id: string) {
    const d = check(await client.models.Donation.get({ id }));
    if (!d) throw new ApiError(404, "NOT_FOUND", "That donation no longer exists.");
    return d as unknown as Donation;
  }

  async function getNeed(id: string) {
    const n = check(await client.models.ShelterNeed.get({ id }));
    return (n as unknown as ShelterNeed) ?? null;
  }

  async function uploadFile(file: File) {
    const result = await uploadData({ path: ({ identityId }) => `proofs/${identityId}/${Date.now()}-${file.name.replace(/[^\w.-]/g, "_")}`, data: file, options: { contentType: file.type } }).result;
    return result.path;
  }

  const api: Api = {
    mode: "live",

    subscribe(fn) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const ping = () => {
        clearTimeout(timer);
        timer = setTimeout(fn, 250);
      };
      const subs = [
        client.models.Donation.onCreate().subscribe({ next: ping, error: () => {} }),
        client.models.Donation.onUpdate().subscribe({ next: ping, error: () => {} }),
        client.models.ShelterNeed.onCreate().subscribe({ next: ping, error: () => {} }),
        client.models.ShelterNeed.onUpdate().subscribe({ next: ping, error: () => {} }),
        client.models.ShelterNeed.onDelete().subscribe({ next: ping, error: () => {} }),
        client.models.MatchPickup.onCreate().subscribe({ next: ping, error: () => {} }),
        client.models.MatchPickup.onUpdate().subscribe({ next: ping, error: () => {} }),
        client.models.MatchPickup.onDelete().subscribe({ next: ping, error: () => {} }),
      ];
      if (profile?.role === "ADMIN") {
        subs.push(client.models.UserProfile.observeQuery().subscribe({ next: ping, error: () => {} }));
        subs.push(client.models.SignInEvent.onCreate().subscribe({ next: ping, error: () => {} }));
        subs.push(client.models.ActivityLog.onCreate().subscribe({ next: ping, error: () => {} }));
      }
      return () => {
        clearTimeout(timer);
        subs.forEach((s) => s.unsubscribe());
      };
    },

    async currentUser() {
      try {
        profile = await loadProfile();
        if (profile.activeStatus === "DEACTIVATED" || profile.approvalStatus === "REJECTED") {
          await signOut();
          profile = null;
        }
        return profile;
      } catch {
        profile = null;
        return null;
      }
    },

    async signUp(input) {
      try {
        const attrs: Record<string, string> = { email: input.email.trim().toLowerCase(), name: input.name.trim(), "custom:role": input.role };
        if (input.phone?.startsWith("+")) attrs.phone_number = input.phone.replace(/\s/g, "");
        if (input.organizationName) attrs["custom:organization"] = input.organizationName;
        await signUp({ username: attrs.email, password: input.password, options: { userAttributes: attrs } });
        pendingProof = input.proof ?? null;
        return {};
      } catch (e) {
        return fail(e);
      }
    },

    async confirmSignUp(email, code) {
      try {
        await confirmSignUp({ username: email.trim().toLowerCase(), confirmationCode: code.trim() });
      } catch (e) {
        fail(e);
      }
    },

    async resendCode(email) {
      try {
        await resendSignUpCode({ username: email.trim().toLowerCase() });
        return {};
      } catch (e) {
        return fail(e);
      }
    },

    async signIn(email, password) {
      const username = email.trim().toLowerCase();
      try {
        await signOut().catch(() => {});
        const res = await signIn({ username, password });
        if (res.nextStep.signInStep === "CONFIRM_SIGN_UP") throw new ApiError(403, "USER_NOT_CONFIRMED", "Please verify your email first.");
        if (!res.isSignedIn) throw new ApiError(400, "UNKNOWN", "This account needs an extra sign-in step that Blanket Run doesn't support yet.");
        const p = await loadProfile();
        if (p.activeStatus === "DEACTIVATED") {
          await recordSignIn(username, "FAILED", ROLE_LABEL[p.role]);
          await signOut();
          throw new ApiError(403, "DEACTIVATED", "This account has been deactivated. Contact the Blanket Run team to restore it.");
        }
        if (p.approvalStatus === "REJECTED") {
          await recordSignIn(username, "FAILED", ROLE_LABEL[p.role]);
          await signOut();
          throw new ApiError(403, "REJECTED", "This registration wasn't approved. Contact the Blanket Run team if you think this is a mistake.");
        }
        profile = p;
        await recordSignIn(username, "SUCCESS", ROLE_LABEL[p.role]);
        if (pendingProof) {
          const key = await uploadFile(pendingProof);
          pendingProof = null;
          await client.models.UserProfile.update({ userId: p.userId, proofKey: key });
          profile = { ...p, proofKey: key };
        }
        return profile;
      } catch (e) {
        if (!(e instanceof ApiError) || e.code === "BAD_CREDENTIALS" || e.code === "USER_NOT_CONFIRMED") await recordSignIn(username, "FAILED");
        return fail(e);
      }
    },

    async signOut() {
      profile = null;
      await signOut();
    },

    async forgotPassword(email) {
      try {
        await resetPassword({ username: email.trim().toLowerCase() });
        return {};
      } catch (e) {
        return fail(e);
      }
    },

    async confirmForgotPassword(email, code, newPassword) {
      try {
        await confirmResetPassword({ username: email.trim().toLowerCase(), confirmationCode: code.trim(), newPassword });
      } catch (e) {
        fail(e);
      }
    },

    async changePassword(oldPassword, newPassword) {
      try {
        await updatePassword({ oldPassword, newPassword });
      } catch (e) {
        fail(e);
      }
    },

    async impact() {
      const res = await client.queries.impactSummary({ authMode: profile ? "userPool" : "apiKey" });
      return check(res) ?? { delivered: 0, verifiedShelters: 0, activeVolunteers: 0 };
    },

    async publicNeeds() {
      const rows = await all((nextToken) => client.models.ShelterNeed.list({ nextToken, limit: 500, filter: { status: { eq: "ACTIVE" } }, authMode: profile ? "userPool" : "apiKey" }));
      return rows as unknown as ShelterNeed[];
    },

    async board() {
      me();
      const [donations, needs, matches, people] = await Promise.all([
        all((nextToken) => client.models.Donation.list({ nextToken, limit: 500 })),
        all((nextToken) => client.models.ShelterNeed.list({ nextToken, limit: 500 })),
        all((nextToken) => client.models.MatchPickup.list({ nextToken, limit: 500 })),
        all((nextToken) => client.models.UserProfile.list({ nextToken, limit: 500 })),
      ]);
      return {
        donations: donations as unknown as Donation[],
        needs: needs as unknown as ShelterNeed[],
        matches: matches as unknown as MatchPickup[],
        people: people as unknown as UserProfile[],
      };
    },

    async updateProfile(patch) {
      const u = me();
      const res = check(await client.models.UserProfile.update({ userId: u.userId, ...patch }));
      profile = { ...u, ...(res as unknown as UserProfile), role: u.role };
      await log("Updated profile details");
      return profile;
    },

    async uploadProof(file) {
      const u = me();
      const key = await uploadFile(file);
      check(await client.models.UserProfile.update({ userId: u.userId, proofKey: key }));
      profile = { ...u, proofKey: key };
      await log("Uploaded a verification document");
      return key;
    },

    async proofUrl(key) {
      const { url } = await getUrl({ path: key, options: { expiresIn: 300 } });
      return url.toString();
    },

    async listAddresses() {
      const u = me();
      const rows = await all((nextToken) => client.models.SavedAddress.listSavedAddressByUserId({ userId: u.userId }, { nextToken }));
      return rows as unknown as Awaited<ReturnType<Api["listAddresses"]>>;
    },

    async saveAddress(input) {
      const u = me();
      const mine = await api.listAddresses();
      const isDefault = input.isDefault ?? mine.length === 0;
      if (isDefault) await Promise.all(mine.filter((a) => a.isDefault && a.id !== input.id).map((a) => client.models.SavedAddress.update({ id: a.id, isDefault: false })));
      const body = { label: input.label, addressLine: input.addressLine, city: input.city ?? null, pincode: input.pincode ?? null, lat: input.lat ?? null, lng: input.lng ?? null, isDefault };
      const res = input.id ? await client.models.SavedAddress.update({ id: input.id, ...body }) : await client.models.SavedAddress.create({ userId: u.userId, ...body });
      return check(res) as unknown as Awaited<ReturnType<Api["saveAddress"]>>;
    },

    async deleteAddress(id) {
      check(await client.models.SavedAddress.delete({ id }));
    },

    async setDefaultAddress(id) {
      const mine = await api.listAddresses();
      await Promise.all(mine.map((a) => client.models.SavedAddress.update({ id: a.id, isDefault: a.id === id })));
    },

    async createDonation(input) {
      const u = need("DONOR");
      const d = check(
        await client.models.Donation.create({
          donorId: u.userId,
          donorName: u.name,
          category: input.category,
          quantity: input.quantity,
          condition: input.condition ?? null,
          notes: input.notes ?? null,
          addressText: input.addressText,
          lat: input.lat ?? null,
          lng: input.lng ?? null,
          status: "PENDING",
          createdAt: new Date().toISOString(),
        }),
      ) as unknown as Donation;
      const n = input.shelterNeedId ? await getNeed(input.shelterNeedId) : null;
      if (n && n.status === "ACTIVE") {
        await api.matchDonation(d.id, n.id);
        await log(`Donated ${plural(d.quantity, d.category)} to ${n.shelterName}`);
        return { ...d, status: "MATCHED" };
      }
      await log(`Listed ${plural(d.quantity, d.category)} for pickup`);
      return d;
    },

    async updateDonation() {
      throw new ApiError(501, "NOT_CONFIGURED", "Editing donations is not supported in live mode.");
    },

    async cancelDonation(id) {
      need("DONOR", "ADMIN");
      const d = await getDonation(id);
      const matches = check(await client.models.MatchPickup.list({ filter: { donationId: { eq: id } } }));
      if (matches.some((m) => m.volunteerId)) throw new ApiError(409, "CONFLICT", "A volunteer is already on this pickup. Message the coordinator to cancel it.");
      await Promise.all(matches.map((m) => client.models.MatchPickup.delete({ id: m.id })));
      check(await client.models.Donation.update({ id, status: "CANCELLED" }));
      await log(`Cancelled ${plural(d.quantity, d.category)}`);
    },

    async saveNeed(input) {
      const u = need("SHELTER", "ADMIN");
      if (input.id) {
        const n = await getNeed(input.id);
        if (!n) throw new ApiError(404, "NOT_FOUND", "That need no longer exists.");
        const res = check(
          await client.models.ShelterNeed.update({
            id: input.id,
            category: input.category,
            quantityNeeded: input.quantityNeeded,
            priority: input.priority,
            locationText: input.locationText ?? n.locationText,
            lat: input.lat ?? n.lat,
            lng: input.lng ?? n.lng,
            status: n.quantityFulfilled >= input.quantityNeeded ? "FULFILLED" : "ACTIVE",
          }),
        );
        await log(`Updated the ${input.category.toLowerCase()} need for ${n.shelterName}`);
        return res as unknown as ShelterNeed;
      }
      if (u.role !== "SHELTER") throw new ApiError(403, "FORBIDDEN", "Needs are posted from a shelter account.");
      const res = check(
        await client.models.ShelterNeed.create({
          shelterId: u.userId,
          shelterName: u.organizationName ?? u.name,
          isVerifiedNGO: !!u.isVerifiedNGO,
          category: input.category,
          quantityNeeded: input.quantityNeeded,
          quantityFulfilled: 0,
          priority: input.priority,
          status: "ACTIVE",
          locationText: input.locationText ?? null,
          lat: input.lat ?? null,
          lng: input.lng ?? null,
          createdAt: new Date().toISOString(),
        }),
      );
      await log(`Posted a need for ${plural(input.quantityNeeded, input.category)}`);
      return res as unknown as ShelterNeed;
    },

    async deleteNeed(id) {
      need("SHELTER", "ADMIN");
      const open = check(await client.models.MatchPickup.list({ filter: { shelterNeedId: { eq: id }, status: { ne: "COMPLETED" } } }));
      if (open.length) throw new ApiError(409, "CONFLICT", "Items are already on their way for this need. Wait for them to arrive first.");
      check(await client.models.ShelterNeed.delete({ id }));
      await log("Removed a shelter need");
    },

    async matchDonation(donationId, needId) {
      need("ADMIN", "DONOR");
      const d = await getDonation(donationId);
      const n = await getNeed(needId);
      if (!n) throw new ApiError(404, "NOT_FOUND", "That need no longer exists.");
      if (d.status !== "PENDING") throw new ApiError(409, "CONFLICT", "This donation is already matched.");
      const m = check(
        await client.models.MatchPickup.create({
          donationId: d.id,
          shelterNeedId: n.id,
          donorId: d.donorId,
          shelterId: n.shelterId,
          status: "PENDING",
          pickupAddress: d.addressText,
          lat: d.lat ?? null,
          lng: d.lng ?? null,
        }),
      );
      check(await client.models.Donation.update({ id: d.id, status: "MATCHED" }));
      if (me().role === "ADMIN") await log(`Matched ${plural(d.quantity, d.category)} to ${n.shelterName}`);
      return m as unknown as MatchPickup;
    },

    async acceptPickup(matchId, scheduledTime) {
      const u = need("VOLUNTEER", "ADMIN");
      const m = await getMatch(matchId);
      if (m.volunteerId && m.volunteerId !== u.userId && u.role !== "ADMIN") throw new ApiError(409, "CONFLICT", "Another volunteer took this pickup a moment ago.");
      check(await client.models.MatchPickup.update({ id: matchId, volunteerId: m.volunteerId ?? u.userId, status: "CONFIRMED", scheduledTime }));
      const d = await getDonation(m.donationId);
      check(await client.models.Donation.update({ id: d.id, status: "PICKUP_SCHEDULED" }));
      await log(`Scheduled a pickup of ${plural(d.quantity, d.category)}`);
    },

    async releasePickup(matchId) {
      need("VOLUNTEER", "ADMIN");
      const m = await getMatch(matchId);
      if (m.status !== "CONFIRMED") throw new ApiError(409, "CONFLICT", "This pickup has already been collected.");
      check(await client.models.MatchPickup.update({ id: matchId, volunteerId: null, status: "PENDING", scheduledTime: null }));
      const d = await getDonation(m.donationId);
      check(await client.models.Donation.update({ id: d.id, status: "MATCHED" }));
      await log(`Released a pickup of ${plural(d.quantity, d.category)}`);
    },

    async markPickedUp(matchId) {
      need("VOLUNTEER", "ADMIN");
      const m = await getMatch(matchId);
      check(await client.models.MatchPickup.update({ id: matchId, status: "PICKED_UP" }));
      const d = await getDonation(m.donationId);
      check(await client.models.Donation.update({ id: d.id, status: "IN_TRANSIT" }));
      await log(`Picked up ${plural(d.quantity, d.category)} from ${d.donorName}`);
    },

    async markDelivered(matchId) {
      need("VOLUNTEER", "ADMIN");
      const m = await getMatch(matchId);
      check(await client.models.MatchPickup.update({ id: matchId, status: "DELIVERED" }));
      const d = await getDonation(m.donationId);
      const n = await getNeed(m.shelterNeedId);
      await log(`Delivered ${plural(d.quantity, d.category)} to ${n?.shelterName ?? "the shelter"}`);
    },

    async confirmHandover(matchId) {
      need("SHELTER", "ADMIN");
      const m = await getMatch(matchId);
      const d = await getDonation(m.donationId);
      check(await client.models.MatchPickup.update({ id: matchId, status: "COMPLETED", completedAt: new Date().toISOString() }));
      check(await client.models.Donation.update({ id: d.id, status: "COMPLETED" }));
      const n = await getNeed(m.shelterNeedId);
      if (n) {
        const fulfilled = Math.min(n.quantityNeeded, n.quantityFulfilled + d.quantity);
        check(await client.models.ShelterNeed.update({ id: n.id, quantityFulfilled: fulfilled, status: fulfilled >= n.quantityNeeded ? "FULFILLED" : "ACTIVE" }));
      }
      await log(`Confirmed receiving ${plural(d.quantity, d.category)}`);
    },

    async listUsers() {
      need("ADMIN");
      return (await all((nextToken) => client.models.UserProfile.list({ nextToken, limit: 500 }))) as unknown as UserProfile[];
    },

    async setApproval(userId, status) {
      need("ADMIN");
      const res = check(await client.models.UserProfile.update({ userId, approvalStatus: status }));
      await log(`${status === "APPROVED" ? "Approved" : status === "REJECTED" ? "Rejected" : "Reopened"} ${res?.name ?? "an account"}`);
    },

    async setActive(userId, status) {
      const u = need("ADMIN");
      if (userId === u.userId) throw new ApiError(409, "CONFLICT", "You can't deactivate your own account.");
      const res = check(await client.models.UserProfile.update({ userId, activeStatus: status }));
      await log(`${status === "ACTIVE" ? "Reactivated" : "Deactivated"} ${res?.name ?? "an account"}`);
    },

    async setVerifiedNGO(userId, verified) {
      need("ADMIN");
      const res = check(await client.models.UserProfile.update({ userId, isVerifiedNGO: verified }));
      const needs = await all((nextToken) => client.models.ShelterNeed.listShelterNeedByShelterId({ shelterId: userId }, { nextToken }));
      await Promise.all(needs.map((n) => client.models.ShelterNeed.update({ id: n.id, isVerifiedNGO: verified })));
      await log(`${verified ? "Verified" : "Removed verification for"} ${res?.organizationName ?? res?.name ?? "a shelter"}`);
    },

    async listSignIns() {
      need("ADMIN");
      const rows = await all((nextToken) => client.models.SignInEvent.list({ nextToken, limit: 500 }));
      return (rows as unknown as Awaited<ReturnType<Api["listSignIns"]>>).sort((a, b) => b.timestamp.localeCompare(a.timestamp));
    },

    async listActivity() {
      need("ADMIN");
      const rows = await all((nextToken) => client.models.ActivityLog.list({ nextToken, limit: 500 }));
      return (rows as unknown as Awaited<ReturnType<Api["listActivity"]>>).sort((a, b) => b.timestamp.localeCompare(a.timestamp));
    },
  };

  return api;
}
