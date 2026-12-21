import type { ActivityLog, Donation, MatchPickup, SavedAddress, ShelterNeed, SignInEvent, UserProfile } from "./types";

export const DEMO_PASSWORD = "blanket123";

export interface DemoAccount extends UserProfile {
  password: string;
  confirmed: boolean;
}

export interface DemoDB {
  version: number;
  profiles: DemoAccount[];
  addresses: SavedAddress[];
  donations: Donation[];
  needs: ShelterNeed[];
  matches: MatchPickup[];
  signIns: SignInEvent[];
  activity: ActivityLog[];
  codes: Record<string, string>;
  proofs: Record<string, string>;
}

const at = (hours: number) => new Date(Date.now() - hours * 3600_000).toISOString();
const ahead = (hours: number) => {
  const d = new Date(Date.now() + hours * 3600_000);
  d.setMinutes(d.getMinutes() < 30 ? 0 : 30, 0, 0);
  return d.toISOString();
};

const person = (p: Omit<DemoAccount, "password" | "confirmed" | "activeStatus" | "approvalStatus"> & Partial<DemoAccount>): DemoAccount => ({
  password: DEMO_PASSWORD,
  confirmed: true,
  approvalStatus: "APPROVED",
  activeStatus: "ACTIVE",
  ...p,
});

export const QUICK_ACCOUNTS = [
  { role: "DONOR", email: "priya@example.com", label: "Donor", who: "Priya Nair" },
  { role: "VOLUNTEER", email: "meera@example.com", label: "Volunteer", who: "Meera Krishnan" },
  { role: "SHELTER", email: "john@hopeshelter.org", label: "Shelter", who: "Hope Night Shelter" },
  { role: "ADMIN", email: "kavya@blanketrun.org", label: "Admin", who: "Kavya Raman" },
] as const;

export function seed(): DemoDB {
  const profiles: DemoAccount[] = [
    person({ userId: "u_admin", name: "Kavya Raman", email: "kavya@blanketrun.org", phone: "+91 98400 11201", role: "ADMIN", details: "Coordinates the Madurai winter drive.", createdAt: at(24 * 60) }),

    person({ userId: "u_priya", name: "Priya Nair", email: "priya@example.com", phone: "+91 98400 22314", role: "DONOR", details: "Gives through her office winter drive every year.", createdAt: at(24 * 21) }),
    person({ userId: "u_rahul", name: "Rahul Menon", email: "rahul@example.com", phone: "+91 98945 77120", role: "DONOR", createdAt: at(24 * 12) }),
    person({ userId: "u_farhan", name: "Farhan Ali", email: "farhan@example.com", role: "DONOR", createdAt: at(24 * 6) }),
    person({ userId: "u_ananya", name: "Ananya Iyer", email: "ananya@example.com", role: "DONOR", approvalStatus: "PENDING", createdAt: at(5) }),

    person({ userId: "u_meera", name: "Meera Krishnan", email: "meera@example.com", phone: "+91 97890 31415", role: "VOLUNTEER", details: "Has a car, free most evenings and weekends.", proofKey: "proofs/u_meera/college-id.svg", createdAt: at(24 * 30) }),
    person({ userId: "u_arjun", name: "Arjun Das", email: "arjun@example.com", phone: "+91 99410 62080", role: "VOLUNTEER", details: "Two-wheeler, mornings only.", proofKey: "proofs/u_arjun/driving-licence.svg", createdAt: at(24 * 18) }),
    person({ userId: "u_sneha", name: "Sneha Pillai", email: "sneha@example.com", phone: "+91 90031 44567", role: "VOLUNTEER", approvalStatus: "PENDING", details: "Student volunteer, Thiagarajar College.", proofKey: "proofs/u_sneha/student-id.svg", createdAt: at(3) }),
    person({ userId: "u_vikram", name: "Vikram Rao", email: "vikram@example.com", role: "VOLUNTEER", approvalStatus: "REJECTED", details: "No ID provided.", createdAt: at(24 * 4) }),

    person({ userId: "u_john", name: "John Mathew", email: "john@hopeshelter.org", phone: "+91 452 253 1100", role: "SHELTER", organizationName: "Hope Night Shelter", isVerifiedNGO: true, details: "Night shelter for 60 adults near the railway station.", proofKey: "proofs/u_john/ngo-registration.svg", createdAt: at(24 * 40) }),
    person({ userId: "u_lakshmi", name: "Lakshmi Sundaram", email: "lakshmi@riverside.org", phone: "+91 452 234 7788", role: "SHELTER", organizationName: "Riverside Family Shelter", isVerifiedNGO: true, details: "Families and children, 25 rooms.", proofKey: "proofs/u_lakshmi/ngo-registration.svg", createdAt: at(24 * 35) }),
    person({ userId: "u_thomas", name: "Fr. Thomas Joseph", email: "thomas@stjosephs.org", role: "SHELTER", organizationName: "St. Joseph's Home", isVerifiedNGO: false, details: "Home for elderly residents.", createdAt: at(24 * 9) }),
    person({ userId: "u_ravi", name: "Ravi Kumar", email: "ravi@northside.org", role: "SHELTER", organizationName: "Northside Youth Hostel", approvalStatus: "PENDING", details: "Hostel for 40 young men in vocational training.", proofKey: "proofs/u_ravi/trust-deed.svg", createdAt: at(8) }),
    person({ userId: "u_deepa", name: "Deepa Varghese", email: "deepa@sunrise.org", role: "SHELTER", organizationName: "Sunrise Women's Shelter", isVerifiedNGO: true, activeStatus: "DEACTIVATED", details: "Moved to a new organisation account.", createdAt: at(24 * 50) }),
  ];

  const addresses: SavedAddress[] = [
    { id: "a1", userId: "u_priya", label: "Home", addressLine: "14, 3rd Cross Street, Anna Nagar", city: "Madurai", pincode: "625020", lat: 9.9195, lng: 78.143, isDefault: true },
    { id: "a2", userId: "u_priya", label: "Office", addressLine: "Tidel Park, Vadapalanji", city: "Madurai", pincode: "625021", lat: 9.9418, lng: 78.0385, isDefault: false },
    { id: "a3", userId: "u_rahul", label: "Home", addressLine: "22, Bharathi Street, KK Nagar", city: "Madurai", pincode: "625020", lat: 9.9347, lng: 78.1452, isDefault: true },
  ];

  const needs: ShelterNeed[] = [
    { id: "n1", shelterId: "u_john", shelterName: "Hope Night Shelter", isVerifiedNGO: true, category: "Blankets", quantityNeeded: 40, quantityFulfilled: 18, priority: "HIGH", status: "ACTIVE", locationText: "Near Periyar Bus Stand, Madurai", lat: 9.916, lng: 78.111, createdAt: at(30) },
    { id: "n2", shelterId: "u_john", shelterName: "Hope Night Shelter", isVerifiedNGO: true, category: "Jackets", quantityNeeded: 15, quantityFulfilled: 4, priority: "MEDIUM", status: "ACTIVE", locationText: "Near Periyar Bus Stand, Madurai", lat: 9.916, lng: 78.111, createdAt: at(52) },
    { id: "n3", shelterId: "u_lakshmi", shelterName: "Riverside Family Shelter", isVerifiedNGO: true, category: "Blankets", quantityNeeded: 25, quantityFulfilled: 10, priority: "HIGH", status: "ACTIVE", locationText: "Goripalayam, by the Vaigai", lat: 9.9295, lng: 78.1278, createdAt: at(20) },
    { id: "n4", shelterId: "u_lakshmi", shelterName: "Riverside Family Shelter", isVerifiedNGO: true, category: "Winter Kits", quantityNeeded: 20, quantityFulfilled: 6, priority: "MEDIUM", status: "ACTIVE", locationText: "Goripalayam, by the Vaigai", lat: 9.9295, lng: 78.1278, createdAt: at(44) },
    { id: "n5", shelterId: "u_thomas", shelterName: "St. Joseph's Home", isVerifiedNGO: false, category: "Sleeping Bags", quantityNeeded: 12, quantityFulfilled: 2, priority: "LOW", status: "ACTIVE", locationText: "Simmakkal, Madurai", lat: 9.923, lng: 78.1205, createdAt: at(70) },
    { id: "n6", shelterId: "u_thomas", shelterName: "St. Joseph's Home", isVerifiedNGO: false, category: "Blankets", quantityNeeded: 10, quantityFulfilled: 10, priority: "MEDIUM", status: "FULFILLED", locationText: "Simmakkal, Madurai", lat: 9.923, lng: 78.1205, createdAt: at(24 * 8) },
    { id: "n7", shelterId: "u_john", shelterName: "Hope Night Shelter", isVerifiedNGO: true, category: "Sleeping Bags", quantityNeeded: 20, quantityFulfilled: 0, priority: "HIGH", status: "ACTIVE", locationText: "Near Periyar Bus Stand, Madurai", lat: 9.916, lng: 78.111, createdAt: at(6) },
  ];

  const donations: Donation[] = [
    { id: "d1", donorId: "u_priya", donorName: "Priya Nair", category: "Blankets", quantity: 10, condition: "New", notes: "Fleece, single size.", addressText: "14, 3rd Cross Street, Anna Nagar, Madurai", lat: 9.9195, lng: 78.143, status: "COMPLETED", createdAt: at(24 * 9) },
    { id: "d2", donorId: "u_priya", donorName: "Priya Nair", category: "Jackets", quantity: 4, condition: "Gently used", addressText: "14, 3rd Cross Street, Anna Nagar, Madurai", lat: 9.9195, lng: 78.143, status: "COMPLETED", createdAt: at(24 * 5) },
    { id: "d3", donorId: "u_priya", donorName: "Priya Nair", category: "Blankets", quantity: 8, condition: "Like new", notes: "Ring the bell twice.", addressText: "14, 3rd Cross Street, Anna Nagar, Madurai", lat: 9.9195, lng: 78.143, status: "IN_TRANSIT", createdAt: at(26) },
    { id: "d4", donorId: "u_priya", donorName: "Priya Nair", category: "Winter Kits", quantity: 6, condition: "New", addressText: "Tidel Park, Vadapalanji, Madurai", lat: 9.9418, lng: 78.0385, status: "PICKUP_SCHEDULED", createdAt: at(9) },
    { id: "d5", donorId: "u_priya", donorName: "Priya Nair", category: "Blankets", quantity: 5, condition: "Gently used", addressText: "14, 3rd Cross Street, Anna Nagar, Madurai", lat: 9.9195, lng: 78.143, status: "MATCHED", createdAt: at(4) },
    { id: "d6", donorId: "u_priya", donorName: "Priya Nair", category: "Sleeping Bags", quantity: 3, condition: "Like new", addressText: "14, 3rd Cross Street, Anna Nagar, Madurai", lat: 9.9195, lng: 78.143, status: "PENDING", createdAt: at(1.5) },
    { id: "d7", donorId: "u_rahul", donorName: "Rahul Menon", category: "Blankets", quantity: 12, condition: "New", addressText: "22, Bharathi Street, KK Nagar, Madurai", lat: 9.9347, lng: 78.1452, status: "MATCHED", createdAt: at(7) },
    { id: "d8", donorId: "u_rahul", donorName: "Rahul Menon", category: "Jackets", quantity: 6, condition: "Gently used", addressText: "22, Bharathi Street, KK Nagar, Madurai", lat: 9.9347, lng: 78.1452, status: "PENDING", createdAt: at(3) },
    { id: "d9", donorId: "u_farhan", donorName: "Farhan Ali", category: "Winter Kits", quantity: 6, condition: "New", addressText: "8, Bypass Road, SS Colony, Madurai", lat: 9.9262, lng: 78.101, status: "COMPLETED", createdAt: at(24 * 3) },
    { id: "d10", donorId: "u_farhan", donorName: "Farhan Ali", category: "Blankets", quantity: 10, condition: "Like new", addressText: "8, Bypass Road, SS Colony, Madurai", lat: 9.9262, lng: 78.101, status: "IN_TRANSIT", createdAt: at(20) },
    { id: "d11", donorId: "u_rahul", donorName: "Rahul Menon", category: "Sleeping Bags", quantity: 2, condition: "New", addressText: "22, Bharathi Street, KK Nagar, Madurai", lat: 9.9347, lng: 78.1452, status: "COMPLETED", createdAt: at(24 * 7) },
  ];

  const matches: MatchPickup[] = [
    { id: "m1", donationId: "d1", shelterNeedId: "n1", donorId: "u_priya", shelterId: "u_john", volunteerId: "u_meera", status: "COMPLETED", scheduledTime: at(24 * 8.5), pickupAddress: donations[0].addressText, lat: 9.9195, lng: 78.143, completedAt: at(24 * 8.3), createdAt: at(24 * 8.9) },
    { id: "m2", donationId: "d2", shelterNeedId: "n2", donorId: "u_priya", shelterId: "u_john", volunteerId: "u_arjun", status: "COMPLETED", scheduledTime: at(24 * 4.6), pickupAddress: donations[1].addressText, lat: 9.9195, lng: 78.143, completedAt: at(24 * 4.4), createdAt: at(24 * 4.9) },
    { id: "m3", donationId: "d3", shelterNeedId: "n3", donorId: "u_priya", shelterId: "u_lakshmi", volunteerId: "u_meera", status: "PICKED_UP", scheduledTime: at(2), pickupAddress: donations[2].addressText, lat: 9.9195, lng: 78.143, createdAt: at(24) },
    { id: "m4", donationId: "d4", shelterNeedId: "n4", donorId: "u_priya", shelterId: "u_lakshmi", volunteerId: "u_meera", status: "CONFIRMED", scheduledTime: ahead(20), pickupAddress: donations[3].addressText, lat: 9.9418, lng: 78.0385, createdAt: at(8) },
    { id: "m5", donationId: "d5", shelterNeedId: "n1", donorId: "u_priya", shelterId: "u_john", volunteerId: null, status: "PENDING", pickupAddress: donations[4].addressText, lat: 9.9195, lng: 78.143, createdAt: at(3.8) },
    { id: "m6", donationId: "d7", shelterNeedId: "n3", donorId: "u_rahul", shelterId: "u_lakshmi", volunteerId: null, status: "PENDING", pickupAddress: donations[6].addressText, lat: 9.9347, lng: 78.1452, createdAt: at(6) },
    { id: "m7", donationId: "d9", shelterNeedId: "n4", donorId: "u_farhan", shelterId: "u_lakshmi", volunteerId: "u_arjun", status: "COMPLETED", scheduledTime: at(24 * 2.6), pickupAddress: donations[8].addressText, lat: 9.9262, lng: 78.101, completedAt: at(24 * 2.4), createdAt: at(24 * 2.9) },
    { id: "m8", donationId: "d10", shelterNeedId: "n1", donorId: "u_farhan", shelterId: "u_john", volunteerId: "u_arjun", status: "DELIVERED", scheduledTime: at(5), pickupAddress: donations[9].addressText, lat: 9.9262, lng: 78.101, createdAt: at(18) },
    { id: "m9", donationId: "d11", shelterNeedId: "n5", donorId: "u_rahul", shelterId: "u_thomas", volunteerId: "u_meera", status: "COMPLETED", scheduledTime: at(24 * 6.6), pickupAddress: donations[10].addressText, lat: 9.9347, lng: 78.1452, completedAt: at(24 * 6.4), createdAt: at(24 * 6.9) },
  ];

  const signIns: SignInEvent[] = [
    { id: "s1", email: "kavya@blanketrun.org", accountType: "Admin", status: "SUCCESS", timestamp: at(0.4) },
    { id: "s2", email: "meera@example.com", accountType: "Volunteer", status: "SUCCESS", timestamp: at(1.1) },
    { id: "s3", email: "vikram@example.com", accountType: "Volunteer", status: "FAILED", timestamp: at(2.3) },
    { id: "s4", email: "priya@example.com", accountType: "Donor", status: "SUCCESS", timestamp: at(4.2) },
    { id: "s5", email: "john@hopeshelter.org", accountType: "Shelter", status: "SUCCESS", timestamp: at(6.5) },
    { id: "s6", email: "deepa@sunrise.org", accountType: "Shelter", status: "FAILED", timestamp: at(9) },
    { id: "s7", email: "arjun@example.com", accountType: "Volunteer", status: "SUCCESS", timestamp: at(19) },
    { id: "s8", email: "rahul@example.com", accountType: "Donor", status: "SUCCESS", timestamp: at(22) },
  ];

  const activity: ActivityLog[] = [
    { id: "l1", actorName: "Priya Nair", actorRole: "DONOR", activity: "Listed 3 sleeping bags for pickup", timestamp: at(1.5) },
    { id: "l2", actorName: "Sneha Pillai", actorRole: "VOLUNTEER", activity: "Registered as Volunteer", timestamp: at(3) },
    { id: "l3", actorName: "Rahul Menon", actorRole: "DONOR", activity: "Listed 6 jackets for pickup", timestamp: at(3) },
    { id: "l4", actorName: "Priya Nair", actorRole: "DONOR", activity: "Donated 5 blankets to Hope Night Shelter", timestamp: at(3.8) },
    { id: "l5", actorName: "Ananya Iyer", actorRole: "DONOR", activity: "Registered as Donor", timestamp: at(5) },
    { id: "l6", actorName: "Arjun Das", actorRole: "VOLUNTEER", activity: "Delivered 10 blankets to Hope Night Shelter", timestamp: at(5) },
    { id: "l7", actorName: "John Mathew", actorRole: "SHELTER", activity: "Posted a need for 20 sleeping bags", timestamp: at(6) },
    { id: "l8", actorName: "Ravi Kumar", actorRole: "SHELTER", activity: "Registered as Shelter", timestamp: at(8) },
    { id: "l9", actorName: "Meera Krishnan", actorRole: "VOLUNTEER", activity: "Scheduled a pickup of 6 winter kits", timestamp: at(8) },
    { id: "l10", actorName: "Kavya Raman", actorRole: "ADMIN", activity: "Matched 12 blankets to Riverside Family Shelter", timestamp: at(6) },
  ];

  return { version: 5, profiles, addresses, donations, needs, matches, signIns, activity, codes: {}, proofs: {} };
}
