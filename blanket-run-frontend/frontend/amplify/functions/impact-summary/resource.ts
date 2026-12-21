import { defineFunction } from "@aws-amplify/backend";

export const impactSummary = defineFunction({
  name: "impact-summary",
  resourceGroupName: "data",
});
