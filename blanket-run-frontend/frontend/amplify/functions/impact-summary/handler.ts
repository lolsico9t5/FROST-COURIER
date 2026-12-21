import { Amplify } from "aws-amplify";
import { generateClient } from "aws-amplify/data";
import { getAmplifyDataClientConfig } from "@aws-amplify/backend/function/runtime";
import { env } from "$amplify/env/impact-summary";
import type { Schema } from "../../data/resource";

const { resourceConfig, libraryOptions } = await getAmplifyDataClientConfig(env);
Amplify.configure(resourceConfig, libraryOptions);

const data = generateClient<Schema>();

async function count<T>(page: (token?: string | null) => Promise<{ data: T[]; nextToken?: string | null }>, keep: (row: T) => boolean) {
  let token: string | null | undefined;
  let total = 0;
  do {
    const res = await page(token);
    total += res.data.filter(keep).length;
    token = res.nextToken;
  } while (token);
  return total;
}

export const handler: Schema["impactSummary"]["functionHandler"] = async () => {
  const [delivered, verifiedShelters, activeVolunteers] = await Promise.all([
    count((nextToken) => data.models.MatchPickup.list({ nextToken, limit: 500 }), (m) => m.status === "DELIVERED" || m.status === "COMPLETED"),
    count((nextToken) => data.models.UserProfile.list({ nextToken, limit: 500 }), (u) => u.role === "SHELTER" && u.approvalStatus === "APPROVED" && !!u.isVerifiedNGO),
    count((nextToken) => data.models.UserProfile.list({ nextToken, limit: 500 }), (u) => u.role === "VOLUNTEER" && u.approvalStatus === "APPROVED" && u.activeStatus === "ACTIVE"),
  ]);
  return { delivered, verifiedShelters, activeVolunteers };
};
