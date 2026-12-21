import { defineAuth } from "@aws-amplify/backend";
import { postConfirmation } from "./post-confirmation/resource";

export const auth = defineAuth({
  loginWith: {
    email: {
      verificationEmailStyle: "CODE",
      verificationEmailSubject: "Your Blanket Run verification code",
      verificationEmailBody: (createCode) =>
        `Welcome to Blanket Run. Your verification code is ${createCode()}. It expires in 24 hours.`,
    },
  },
  userAttributes: {
    fullname: { required: false, mutable: true },
    phoneNumber: { required: false, mutable: true },
    "custom:role": { dataType: "String", mutable: true, maxLen: 16 },
    "custom:organization": { dataType: "String", mutable: true, maxLen: 120 },
  },
  groups: ["Admin", "Donor", "Volunteer", "Shelter"],
  triggers: { postConfirmation },
  access: (allow) => [allow.resource(postConfirmation).to(["addUserToGroup"])],
});
