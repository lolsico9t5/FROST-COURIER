import type { Board, Donation, MatchPickup, ShelterNeed, UserProfile } from "../api";

export interface MatchView {
  match: MatchPickup;
  donation: Donation;
  need?: ShelterNeed;
  volunteer?: UserProfile;
  donor?: UserProfile;
  shelter?: UserProfile;
}

export function joinMatches(b: Board): MatchView[] {
  const d = new Map(b.donations.map((x) => [x.id, x]));
  const n = new Map(b.needs.map((x) => [x.id, x]));
  const p = new Map(b.people.map((x) => [x.userId, x]));
  return b.matches
    .filter((m) => d.has(m.donationId))
    .map((m) => ({
      match: m,
      donation: d.get(m.donationId)!,
      need: n.get(m.shelterNeedId),
      volunteer: m.volunteerId ? p.get(m.volunteerId) : undefined,
      donor: p.get(m.donorId),
      shelter: p.get(m.shelterId),
    }))
    .sort((a, b2) => (b2.match.createdAt ?? b2.donation.createdAt).localeCompare(a.match.createdAt ?? a.donation.createdAt));
}

export function byNewest<T extends { createdAt: string }>(rows: T[]) {
  return [...rows].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

const P = { HIGH: 0, MEDIUM: 1, LOW: 2 } as const;
export function byPriority(a: ShelterNeed, b: ShelterNeed) {
  return P[a.priority] - P[b.priority] || b.quantityNeeded - b.quantityFulfilled - (a.quantityNeeded - a.quantityFulfilled);
}

export function shelterName(m: MatchView) {
  return m.need?.shelterName ?? m.shelter?.organizationName ?? m.shelter?.name ?? "Shelter";
}
