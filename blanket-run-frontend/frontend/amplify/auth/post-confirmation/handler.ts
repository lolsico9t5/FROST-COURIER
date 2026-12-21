import type { PostConfirmationTriggerHandler } from "aws-lambda";
import { AdminAddUserToGroupCommand, CognitoIdentityProviderClient } from "@aws-sdk/client-cognito-identity-provider";
import { Amplify } from "aws-amplify";
import { generateClient } from "aws-amplify/data";
import { getAmplifyDataClientConfig } from "@aws-amplify/backend/function/runtime";
import { env } from "$amplify/env/post-confirmation";
import type { Schema } from "../../data/resource";

const { resourceConfig, libraryOptions } = await getAmplifyDataClientConfig(env);
Amplify.configure(resourceConfig, libraryOptions);

const data = generateClient<Schema>();
const cognito = new CognitoIdentityProviderClient();

const GROUP = { DONOR: "Donor", VOLUNTEER: "Volunteer", SHELTER: "Shelter" } as const;
type SelfServeRole = keyof typeof GROUP;

export const handler: PostConfirmationTriggerHandler = async (event) => {
  const attrs = event.request.userAttributes;
  const asked = (attrs["custom:role"] ?? "DONOR").toUpperCase();
  const role: SelfServeRole = asked in GROUP ? (asked as SelfServeRole) : "DONOR";

  await cognito.send(
    new AdminAddUserToGroupCommand({
      GroupName: GROUP[role],
      Username: event.userName,
      UserPoolId: event.userPoolId,
    }),
  );

  const now = new Date().toISOString();
  await data.models.UserProfile.create({
    userId: attrs.sub,
    name: attrs.name ?? attrs.email,
    email: attrs.email,
    phone: attrs.phone_number ?? null,
    role,
    approvalStatus: "PENDING",
    activeStatus: "ACTIVE",
    organizationName: attrs["custom:organization"] ?? null,
    isVerifiedNGO: false,
    createdAt: now,
  });

  await data.models.ActivityLog.create({
    actorName: attrs.name ?? attrs.email,
    actorRole: role,
    activity: `Registered as ${GROUP[role]}`,
    timestamp: now,
  });

  return event;
};
