import { defineStorage } from "@aws-amplify/backend";

export const storage = defineStorage({
  name: "blanketRunProofs",
  access: (allow) => ({
    "proofs/{entity_id}/*": [
      allow.entity("identity").to(["read", "write", "delete"]),
      allow.groups(["Admin"]).to(["read"]),
    ],
  }),
});
