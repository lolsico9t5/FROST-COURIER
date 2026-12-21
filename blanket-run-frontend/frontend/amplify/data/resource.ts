import { a, defineData, type ClientSchema } from "@aws-amplify/backend";
import { postConfirmation } from "../auth/post-confirmation/resource";
import { impactSummary } from "../functions/impact-summary/resource";

const schema = a
  .schema({
    Role: a.enum(["DONOR", "VOLUNTEER", "SHELTER", "ADMIN"]),
    ApprovalStatus: a.enum(["PENDING", "APPROVED", "REJECTED"]),
    ActiveStatus: a.enum(["ACTIVE", "DEACTIVATED"]),
    DonationStatus: a.enum(["PENDING", "MATCHED", "PICKUP_SCHEDULED", "IN_TRANSIT", "COMPLETED", "CANCELLED"]),
    NeedPriority: a.enum(["HIGH", "MEDIUM", "LOW"]),
    NeedStatus: a.enum(["ACTIVE", "FULFILLED"]),
    MatchStatus: a.enum(["PENDING", "CONFIRMED", "PICKED_UP", "DELIVERED", "COMPLETED"]),
    SignInStatus: a.enum(["SUCCESS", "FAILED"]),

    UserProfile: a
      .model({
        userId: a.id().required(),
        name: a.string().required(),
        email: a.email().required(),
        phone: a.string(),
        role: a.ref("Role").required(),
        approvalStatus: a
          .ref("ApprovalStatus")
          .required()
          .authorization((allow) => [allow.ownerDefinedIn("userId").identityClaim("sub").to(["read"]), allow.authenticated().to(["read"]), allow.group("Admin")]),
        activeStatus: a
          .ref("ActiveStatus")
          .required()
          .authorization((allow) => [allow.ownerDefinedIn("userId").identityClaim("sub").to(["read"]), allow.authenticated().to(["read"]), allow.group("Admin")]),
        isVerifiedNGO: a
          .boolean()
          .authorization((allow) => [allow.ownerDefinedIn("userId").identityClaim("sub").to(["read"]), allow.authenticated().to(["read"]), allow.group("Admin")]),
        details: a.string(),
        organizationName: a.string(),
        proofKey: a.string(),
        createdAt: a.datetime(),
      })
      .identifier(["userId"])
      .authorization((allow) => [
        allow.ownerDefinedIn("userId").identityClaim("sub").to(["read", "update"]),
        allow.authenticated().to(["read"]),
        allow.group("Admin"),
      ]),

    SavedAddress: a
      .model({
        userId: a.id().required(),
        label: a.string().required(),
        addressLine: a.string().required(),
        city: a.string(),
        pincode: a.string(),
        lat: a.float(),
        lng: a.float(),
        isDefault: a.boolean(),
      })
      .secondaryIndexes((index) => [index("userId")])
      .authorization((allow) => [allow.ownerDefinedIn("userId").identityClaim("sub"), allow.group("Admin").to(["read"])]),

    Donation: a
      .model({
        donorId: a.id().required(),
        donorName: a.string().required(),
        category: a.string().required(),
        quantity: a.integer().required(),
        condition: a.string(),
        notes: a.string(),
        addressText: a.string().required(),
        lat: a.float(),
        lng: a.float(),
        status: a.ref("DonationStatus").required(),
        createdAt: a.datetime(),
      })
      .secondaryIndexes((index) => [index("donorId")])
      .authorization((allow) => [
        allow.ownerDefinedIn("donorId").identityClaim("sub"),
        allow.groups(["Volunteer", "Shelter"]).to(["read", "update"]),
        allow.authenticated().to(["read"]),
        allow.group("Admin"),
      ]),

    ShelterNeed: a
      .model({
        shelterId: a.id().required(),
        shelterName: a.string().required(),
        isVerifiedNGO: a.boolean(),
        category: a.string().required(),
        quantityNeeded: a.integer().required(),
        quantityFulfilled: a.integer().required(),
        priority: a.ref("NeedPriority").required(),
        status: a.ref("NeedStatus").required(),
        locationText: a.string(),
        lat: a.float(),
        lng: a.float(),
        createdAt: a.datetime(),
      })
      .secondaryIndexes((index) => [index("shelterId")])
      .authorization((allow) => [
        allow.ownerDefinedIn("shelterId").identityClaim("sub"),
        allow.authenticated().to(["read"]),
        allow.publicApiKey().to(["read"]),
        allow.group("Admin"),
      ]),

    MatchPickup: a
      .model({
        donationId: a.id().required(),
        shelterNeedId: a.id().required(),
        donorId: a.id().required(),
        shelterId: a.id().required(),
        volunteerId: a.id(),
        status: a.ref("MatchStatus").required(),
        scheduledTime: a.datetime(),
        pickupAddress: a.string(),
        lat: a.float(),
        lng: a.float(),
        completedAt: a.datetime(),
      })
      .secondaryIndexes((index) => [index("donorId"), index("shelterId"), index("volunteerId")])
      .authorization((allow) => [
        allow.groups(["Donor", "Volunteer", "Shelter"]).to(["create", "read", "update"]),
        allow.authenticated().to(["read"]),
        allow.group("Admin"),
      ]),

    SignInEvent: a
      .model({
        email: a.string().required(),
        accountType: a.string(),
        status: a.ref("SignInStatus").required(),
        timestamp: a.datetime().required(),
      })
      .authorization((allow) => [allow.publicApiKey().to(["create"]), allow.authenticated().to(["create"]), allow.group("Admin").to(["read", "delete"])]),

    ActivityLog: a
      .model({
        actorName: a.string().required(),
        actorRole: a.string(),
        activity: a.string().required(),
        timestamp: a.datetime().required(),
      })
      .authorization((allow) => [allow.authenticated().to(["create"]), allow.group("Admin").to(["read", "delete"])]),

    ImpactSummary: a.customType({
      delivered: a.integer().required(),
      verifiedShelters: a.integer().required(),
      activeVolunteers: a.integer().required(),
    }),

    impactSummary: a
      .query()
      .returns(a.ref("ImpactSummary"))
      .authorization((allow) => [allow.publicApiKey(), allow.authenticated()])
      .handler(a.handler.function(impactSummary)),
  })
  .authorization((allow) => [allow.resource(postConfirmation), allow.resource(impactSummary)]);

export type Schema = ClientSchema<typeof schema>;

export const data = defineData({
  schema,
  authorizationModes: {
    defaultAuthorizationMode: "userPool",
    apiKeyAuthorizationMode: { expiresInDays: 30 },
  },
});
