# Blanket Run

Blanket Run is a civic donation and relief logistics platform. It connects **Donors**, **Volunteers**, **Shelters and NGOs** and **Admins** to move blankets and winter essentials from a donor's door to a verified shelter, with every step visible to everyone involved.

It is a React 18 + Vite + TypeScript frontend with an **AWS Amplify Gen 2** backend (Cognito, AppSync and DynamoDB, S3) and a **demo mode** that runs the whole product on sample data in the browser.

## Folder tree

```
.
├── amplify/                         AWS Amplify Gen 2 backend (TypeScript)
│   ├── backend.ts                   wires auth, data and storage
│   ├── auth/
│   │   ├── resource.ts              Cognito: email + password, verification code, 4 groups
│   │   └── post-confirmation/       adds the user to their group and creates their UserProfile
│   ├── data/resource.ts             AppSync schema and authorization rules
│   ├── functions/impact-summary/    public impact numbers for the homepage
│   ├── storage/resource.ts          S3 bucket for proofs/{entity_id}/*
│   ├── package.json
│   └── tsconfig.json
├── amplify.yml                      Amplify Hosting build (backend deploy + Vite build)
├── src/
│   ├── api/
│   │   ├── types.ts                 domain types matching the schema, the Api contract
│   │   ├── index.ts                 picks live Amplify or demo mode
│   │   ├── live.ts                  aws-amplify/auth, aws-amplify/data, aws-amplify/storage
│   │   ├── demo.ts                  the same Api on sample data in localStorage
│   │   └── seed.ts                  sample accounts, donations, needs and pickups (Madurai)
│   ├── auth/session.tsx             signed-in profile, approval state, error handling
│   ├── components/                  UI kit: Map (Leaflet), Addresses, NeedEditor, ProofViewer,
│   │                                Field, status badges and steps, Sheet, Toast, DemoPanel
│   ├── lib/                         router, data hooks, formatting, theme, view helpers
│   ├── pages/
│   │   ├── public/Home.tsx          public homepage
│   │   ├── auth/Auth.tsx            sign in, sign up, verify email, forgot and reset password
│   │   ├── donor/                   Dashboard, My donations, Find NGO, Matches & pickup
│   │   ├── volunteer/               Stock, My pickups, Shelters
│   │   ├── shelter/                 Needs, Incoming
│   │   ├── admin/                   Dashboard, Users & approvals, Donations, Needs, Pickups
│   │   └── Profile.tsx              profile settings for every role
│   └── styles/                      app.css (base, matte look) and portal.css (portal, accent)
└── index.html
```

## Run it locally

```bash
npm install
npm run dev            # http://localhost:5173, demo mode until amplify_outputs.json exists
```

In demo mode every role is one click away on the sign-in screen and in the **Demo** button. All sample accounts use the password `blanket123`. Sign-up works too: the verification code is shown on screen, because there is no real email. **Reset sample data** in the Demo panel puts every role back to the start.

## Connect AWS Amplify (live mode)

You need an AWS account with credentials set up for the Amplify CLI (`npx ampx configure profile` or an AWS profile).

```bash
npx ampx sandbox       # deploys your personal cloud sandbox and writes amplify_outputs.json
npm run dev            # the app now opens in live mode
```

`src/api/index.ts` loads `amplify_outputs.json` if it exists, so the app never crashes when the file is missing. With the file present, live mode is the default. You can still switch to demo mode from **Profile → Data source** (or set `VITE_DEFAULT_MODE=demo`).

### Create the first admin

Admins can't sign themselves up. Sign up normally (as a donor is fine), verify the email, then in the AWS console open **Cognito → User pools → your pool → Groups → Admin** and add that user. Sign out and back in. The Admin group always wins over the profile's role.

### How accounts work

1. Sign-up sends Cognito the name, email, password and `custom:role` (Donor, Volunteer or Shelter).
2. Cognito emails a 6-digit code. Confirming it runs the **post-confirmation** Lambda, which adds the user to their Cognito group and creates their `UserProfile` with `approvalStatus: PENDING` and `activeStatus: ACTIVE`.
3. Pending users can sign in and see a banner. They can't list donations, take pickups or post needs until an admin approves them in **Users & approvals**.
4. Rejected and deactivated users are signed out with a clear message.
5. Every sign-in attempt, successful or not, is written to `SignInEvent`, and important actions are written to `ActivityLog`. Admins see both on the dashboard.
6. Proof documents chosen at sign-up are uploaded to `proofs/{identityId}/…` right after the first sign-in, and can be replaced from Profile. Admins open them with a short-lived signed URL.

### Data model and rules

| Model | Who can do what |
| --- | --- |
| `UserProfile` (id = Cognito `sub`) | Owner reads and edits their own details. Every signed-in user can read profiles (for names on pickups). Only Admins change `approvalStatus`, `activeStatus` and `isVerifiedNGO` (field-level rules). |
| `SavedAddress` | Owner only; Admins can read. |
| `Donation` | Donor owns it. Volunteers and Shelters can read and update status. Admins have full access. |
| `ShelterNeed` | Shelter owns it. Anyone signed in can read; the public API key can read (homepage). |
| `MatchPickup` | Donors, Volunteers and Shelters can create, read and update. Admins have full access. |
| `SignInEvent` | Created by the app (API key for failed sign-ins); only Admins read. |
| `ActivityLog` | Created by signed-in users; only Admins read. |

Dashboards update in real time through AppSync subscriptions (`onCreate`, `onUpdate`, `onDelete`, and `observeQuery` for admin lists).

The donation lifecycle is: **Pending** (listed) → **Matched** (to a shelter need, by the donor choosing a shelter or by an admin) → **Pickup scheduled** (a volunteer takes it and picks a time) → **On the way** (picked up) → **Handed over** (the shelter confirms receipt, which also adds to the need's fulfilled count).

## Deploy with Amplify Hosting

1. Push the repository to GitHub, GitLab, Bitbucket or CodeCommit.
2. In the AWS console, open **Amplify → Create new app → Host your web app**, and connect the repository and branch.
3. Amplify picks up `amplify.yml`. It deploys the backend with `npx ampx pipeline-deploy` and builds the frontend into `dist`.
4. If this project sits in a sub-folder of your repository, set that folder as the app root (monorepo setting) when you connect the branch.
5. The app uses hash routes (`#donor-donations`), so no rewrite rule is needed. If you add path-based routes later, add the SPA rewrite `</^[^.]+$|\.(?!(css|gif|ico|jpg|js|png|txt|svg|woff|woff2|ttf|map|json|webp)$)([^.]+$)/>` → `/index.html` (200).

## Useful scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Start the dev server |
| `npm run build` | Type-check and build to `dist` |
| `npm run typecheck:backend` | Type-check the `amplify/` folder (run `npx ampx sandbox` once first so the generated function env types exist) |
| `npm run sandbox` | Same as `npx ampx sandbox` |
| `npm run sandbox:delete` | Remove your sandbox stack |

## Look and feel

Matte off-white cards on a soft grey page, Figtree type, hatched "shaded" fills for the accent and shaded black for items that need attention. The accent is teal for now. To go back to the slate blue, change `ACCENT` in `src/lib/theme.ts` from `"teal"` to `"slate"`. Light and dark mode follow the device until someone flips the switch.

Maps use OpenStreetMap tiles through Leaflet, and the pin's address is filled from OpenStreetMap's Nominatim service. Both need internet access; the pin and coordinates still work without them.

## Notes and limits

- The public API key can create `SignInEvent` rows so failed sign-ins are logged. Rotate the key regularly (it expires after 30 days) or move this to a Lambda if spam becomes a problem.
- Volunteers can update any `MatchPickup` they can see; the app checks that the pickup is theirs before every change. For stricter rules, move pickup changes into custom mutations.
- Pickup scheduling uses the volunteer's browser time zone.
