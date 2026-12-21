<p align="center">
  <img src="docs/assets/hero-courier.svg" alt="FrostCourier — Volunteer Scooty Dispatch from Donor Center to Winter Shelter" width="100%" />
</p>

<p align="center">
  <a href="https://lolsico9t5.github.io/FROST-COURIER/">
    <img src="docs/assets/snow-link-banner.svg" alt="Open Interactive Full-Page Snowfall World README" width="88%" />
  </a>
</p>

<p align="center">
  <p>
               <strong>Live AWS Amplify App:</strong> <a href="https://frostcourier.amplify.app/"><strong>https://frostcourier.amplify.app/</strong></a></p>
  <p>
              <strong>Demo Video (&lt; 3 min):</strong> <a href="https://youtu.be/BjpzUv8s5Sg?si=jN2mD51oxEKuIo-T"><strong>Watch Walkthrough</strong></a>
  </p>
  <p>
               <strong>Verification:</strong> <strong>86/86 Backend Tests Passing</strong>
  </p>
</p>

---

### Dispatch Manifest · What Lives in This Repo

| Stop | Section | What's Inside |
| :--- | :--- | :--- |
| **`01`** | [**Demo Video (< 3 min)**](#demo-video--3-min) | Clickable YouTube walkthrough + live AWS Amplify link (`frostcourier.amplify.app`) |
| **`02`** | [**The Winter Hacks Brief**](#the-winter-hacks-brief-blanket-run) | WeMakeDevs × AWS Builder Center problem statement & why informal blanket drives fail |
| **`03`** | [**Mechanical System Architecture**](#system-architecture) | Working animated schematic across `express.ts`, `live.ts` (Amplify Gen 2), and `demo.ts` |
| **`04`** | [**n8n-Style End-to-End Workflow**](#end-to-end-application-workflow) | 7-node dispatch graph from verification upload & admin gate to WS scooty tracking & handover |
| **`05`** | [**AWS & DynamoDB Schema (v1.5)**](#built-on-aws--dynamodb-schema-frozen-v15) | 7 `PAY_PER_REQUEST` DynamoDB tables, 11 GSIs, Cognito, AppSync, Lambda & S3 |
| **`06`** | [**Sprint Postmortem & Limits**](#key-development-challenges--resolutions) | 8 real bugs fixed, **86/86 backend tests passing**, and honest v1.5 DynamoDB limits |
| **`07`** | [**Windows Bring-Up & Amplify Deploy**](#bring-up-windows-local--aws-amplify) | Verified `env.js` keys, PowerShell Memory/Docker Local commands & Amplify monorepo setup |
| **`08`** | [**Repo Layout & 26 Test Suites**](#repository-layout--test-suite) | Full directory map across `backend/`, `blanket-run-frontend/frontend/`, and `docs/` |
| **`09`** | [**Team Cold Crew (`Q7TNVX`)**](#event--team--cold-crew) | Clickable teammate profiles, photos & project roles |

<p align="center">
  <img src="docs/assets/snow-divider.svg" alt="" width="100%" />
</p>

## Demo Video (< 3 min)

> **Live App:** [https://frostcourier.amplify.app/](https://frostcourier.amplify.app/) &nbsp;|&nbsp; **Interactive Snowfall Page:** [[Snowfall-README](https://lolsico9t5.github.io/FROST-COURIER/)]

<!--
  HOW TO LINK YOUR YOUTUBE VIDEO (2 SECONDS):
  1. Replace YOUR_YOUTUBE_VIDEO_ID below with your YouTube video ID (e.g., dQw4w9WgXcQ).
  2. Optional: to display your actual YouTube thumbnail directly instead of the custom card,
     change src="docs/assets/demo-video-card.svg" to src="https://img.youtube.com/vi/YOUR_YOUTUBE_VIDEO_ID/maxresdefault.jpg"
-->
<p align="center">
  <a href="https://www.youtube.com/watch?v=BjpzUv8s5Sg" target="_blank">
    <img src="https://img.youtube.com/vi/BjpzUv8s5Sg/maxresdefault.jpg" alt="Watch FrostCourier Demo Video on YouTube" width="88%" />
  </a>
</p>


<p align="center">
  <a href="https://www.youtube.com/watch?v=BjpzUv8s5Sg"><strong>▶ Watch Full Walkthrough on YouTube</strong></a> &nbsp;·&nbsp;
  <a href="https://frostcourier.amplify.app/"><strong>Launch Live App (AWS Amplify)</strong></a>
</p>

<p align="center">
  <img src="docs/assets/snow-divider.svg" alt="" width="100%" />
</p>

## The Winter Hacks Brief (Blanket Run)

Built in four days (**Dec 17–20, 2026**) for **Event 03 · Bharat Builds Tour — Winter Hacks** (hosted by **WeMakeDevs** in collaboration with **AWS Builder Center**) by **Team Cold Crew** (`Q7TNVX`).

> **Official WeMakeDevs Problem Statement — Blanket Run:**
> *"Help a volunteer group turn a pile of donated blankets and jackets into useful deliveries. Show what each collection point has, what nearby shelters have asked for, and which pickups volunteers have claimed. **The hard part: keeping stock accurate when two volunteers claim the same bundle or a shelter's needs change mid-route.**"*

Informal winter drives running on spreadsheets and WhatsApp groups fail on three operational faults:
1. **Unverified actors.** Shelters and volunteers upload verification PDFs/PNGs at signup (`documentStorage.js` / S3 `proofs/{identityId}/*`) and remain blocked from claiming or receiving blankets until an Admin inspects the proof in `ProofViewer.tsx` and approves the account.
2. **Double-claimed bundles & drifting stock.** Donation matching, pickup claims, volunteer inventory stock, and shelter receipts run through one server-side lifecycle (`deliveryManagement.service.js`) backed by DynamoDB, with cancellation and quantity edits locked once a delivery crosses the halfway stage.
3. **Blind mid-route deliveries.** `routeService.js` (OpenRouteService + timeout fallback) and `liveTrackingWs.js` push live courier coordinates to `DeliveryTrackingSheet.tsx` and Leaflet `Map.tsx` until the shelter confirms physical handover.

> **A note on names.** The product is **FrostCourier**. The frontend directory stays `blanket-run-frontend/frontend/` because the project grew directly from the Winter Hacks Blanket Run track — keeping the path exact ensures every local script and Amplify monorepo root matches what runs.

<p align="center">
  <img src="docs/assets/snow-divider.svg" alt="" width="100%" />
</p>

## System Architecture

One React 18 / Vite / TypeScript UI talks to a single typed contract (`src/api/types.ts`). The adapter coupler in `src/api/index.ts` routes traffic cleanly between **`demo.ts`** (zero-backend Madurai sample seed), **`express.ts`** (custom Express 5 + WebSocket + DynamoDB backend), and **`live.ts`** (AWS Amplify Gen 2 serverless stack).

<p align="center">
  <img src="docs/assets/architecture-mechanical.svg" alt="FrostCourier Animated Mechanical System Architecture" width="100%" />
</p>

### Architecture Notes & Trade-offs
- **Dual backend persistence (`STORAGE_BACKEND=memory | dynamodb`):** `backend/src/repositories/` wraps in-memory stores by default and switches cleanly to AWS SDK v3 DynamoDB adapters (`repositories/dynamodb/*.dynamodb.repository.js`) with zero changes to controllers or services.
- **Stateful WebSockets vs. Serverless Hosting:** AWS Amplify Hosting deploys the React SPA (`blanket-run-frontend/frontend/`) and provisions the serverless `amplify/` Gen 2 stack (`amplify.yml`). Running in `express` mode with live WebSocket tracking (`liveTrackingWs.js`) requires a long-running compute target (App Runner, ECS Fargate, or EC2) connected via `VITE_API_BASE_URL`.
- **Verification proof binaries:** Metadata is persisted in DynamoDB; locally, binaries live in `documentStorage.js` (`backend/.data/private-documents/verification-docs/`), while Amplify Gen 2 stores them privately in Amazon S3 under `proofs/{identityId}/*` with short-lived Admin signed URLs.

<p align="center">
  <img src="docs/assets/snow-divider.svg" alt="" width="100%" />
</p>

## End-to-End Application Workflow

<p align="center">
  <img src="docs/assets/workflow-n8n.svg" alt="FrostCourier n8n-Style End-to-End Application Workflow" width="100%" />
</p>

**Donation Lifecycle:** `Pending` (listed with Leaflet pin) → `Matched` (to an open shelter need) → `Pickup scheduled` (volunteer claims bundle atomically) → `On the way` (live WebSocket courier route) → `Handed over` (shelter confirms count, stock reconciles, donor notified).

### Role Portals Built in the UI
- **Public & Auth:** `Home.tsx`, `Auth.tsx`, `Profile.tsx`
- **Donor:** `DonorDashboard.tsx`, `MyDonations.tsx`, `FindNgo.tsx`, `Matches.tsx`
- **Volunteer:** `VolunteerPickups.tsx`, `VolunteerStock.tsx`, `VolunteerShelters.tsx`
- **Shelter:** `ShelterNeeds.tsx`, `Incoming.tsx`
- **Admin:** `AdminDashboard.tsx`, `UsersApprovals.tsx`, `AdminDonations.tsx`, `AdminNeeds.tsx`, `AdminPickups.tsx`

<p align="center">
  <img src="docs/assets/snow-divider.svg" alt="" width="100%" />
</p>

## Built on AWS & DynamoDB Schema (Frozen v1.5)

| AWS Service | Where It Lives in the Repo | Role in FrostCourier |
| :--- | :--- | :--- |
| **AWS Amplify Hosting** | `blanket-run-frontend/frontend/amplify.yml` | Live deployment at [frostcourier.amplify.app](https://frostcourier.amplify.app/) running `npx ampx pipeline-deploy` and Vite build into `dist/`. |
| **AWS Amplify Gen 2** | `blanket-run-frontend/frontend/amplify/backend.ts` | TypeScript IaC wiring Cognito Auth, AppSync Data, and S3 Storage. |
| **Amazon DynamoDB** | `backend/src/config/dynamodb.js`, `repositories/dynamodb/*.js` | 7-table `PAY_PER_REQUEST` store via AWS SDK v3 `DynamoDBDocumentClient`. |
| **Amazon Cognito + λ** | `amplify/auth/resource.ts`, `post-confirmation/handler.ts` | Email/password auth, 4 RBAC groups, post-confirmation Lambda creating `UserProfile`. |
| **AWS Lambda** | `amplify/functions/impact-summary/handler.ts` | Serverless function computing homepage impact metrics. |
| **Amazon S3** | `amplify/storage/resource.ts` | Private bucket for `proofs/{identityId}/*` opened by Admins via short-lived signed URLs. |
| **AWS AppSync** | `amplify/data/resource.ts` | 7 models + real-time subscriptions (`onCreate`, `onUpdate`, `observeQuery`) backing `live.ts`. |

### 7 DynamoDB Tables (`docs/dynamodb/final-schema.md` · Frozen v1.5)

All 7 tables use `PK` (`S`), `SK` (`S`), `PAY_PER_REQUEST`, and `Projection: ALL`:

| Table | Global Secondary Indexes (GSIs) |
| :--- | :--- |
| `frostcourier_users` | `GSI_RoleCreated`, `GSI_ApprovalCreated` |
| `frostcourier_donations` | `GSI_DonorCreated`, `GSI_StatusCategory` |
| `frostcourier_reference` | `GSI_CategoryStatus` |
| `frostcourier_shelter_requests` | `GSI_ShelterCreated`, `GSI_StatusPriority` |
| `frostcourier_claims_deliveries` | `GSI_ShelterCreated`, `GSI_VolunteerStatus` (sparse), `GSI_StatusCreated`, `GSI_DonationId` |
| `frostcourier_notifications` | `GSI_NotificationId` (sparse) |
| `frostcourier_volunteer_settings` | None |

<p align="center">
  <img src="docs/assets/snow-divider.svg" alt="" width="100%" />
</p>

## Key Development Challenges & Resolutions

Eight real issues Cold Crew hit and resolved during the 4-day sprint — verified by **86/86 passing backend tests** across 26 test files plus clean frontend TypeScript type-checking (`tsc -b`) and Vite production builds:

1. **Role-Based Authorization:** Resolved access-control gaps across Donor, Volunteer, Shelter, and Admin modules by tightening route guards in `auth.middleware.js` and `role.middleware.js`.
2. **Input Validation:** Strengthened registration validation in `auth.validator.js`, including strict phone-number checks and duplicate-account rejection.
3. **API Integration:** Fixed frontend–backend endpoint mismatches and response-envelope parsing errors between `src/api/express.ts` and Express controllers (`apiResponse.js`).
4. **Notification Management:** Implemented deduplicated notification generation, duplicate-event prevention, and persistent read-status tracking (`DonorNotificationsBell.tsx` + `frostcourier_notifications`).
5. **Order Management:** Fixed order cancellation and quantity-modification workflows in `deliveryManagement.service.js` and `donor.service.js` with halfway-stage restrictions to protect active volunteer stock.
6. **Runtime & Connectivity:** Resolved frontend runtime edge crashes and stabilized local dev server connectivity and CORS handling.
7. **Data Persistence:** Verified DynamoDB database state retention across full backend server restarts (`dynamodbLocalRuntime.test.js`).
8. **Testing & Build Stability:** Brought the entire gate to green — **86/86 backend tests passing**, clean TypeScript checks, and passing Vite production builds.

### Known Limitations (DynamoDB Mode, Frozen v1.5)
- `GET /api/admin/dashboard` returns `501` (`MATCHING_ACTIVITY_GLOBAL_QUERY_UNSUPPORTED`) because `frostcourier_donations` intentionally avoids unindexed global table scans.
- `GET /api/donor/shelters` requires `?category=` (queries `GSI_CategoryStatus` directly); `GET /api/admin/audit-logs` requires `targetUserId`.
- Verification document binaries stay in local `documentStorage.js` (metadata in DynamoDB) until S3 cutover, and WebSocket live-tracking rooms are per-process.

<p align="center">
  <img src="docs/assets/snow-divider.svg" alt="" width="100%" />
</p>

## Bring-Up (Windows Local & AWS Amplify)

Requires **Node.js 18+** (plus **Docker** if running DynamoDB Local).

### 1. Backend Environment (`backend/.env` — verified from `backend/src/config/env.js`)

```env
NODE_ENV=development
PORT=5000
CORS_ORIGIN=http://localhost:5173
JWT_SECRET=replace-with-a-strong-local-secret
JWT_EXPIRES_IN=1d
STORAGE_BACKEND=memory            # "memory" (default) or "dynamodb"
AWS_REGION=ap-southeast-2
DYNAMODB_TABLE_PREFIX=frostcourier_
DYNAMODB_ENDPOINT=                # http://127.0.0.1:8000 for DynamoDB Local
OPENROUTESERVICE_API_KEY=         # optional (fallback routing used if unset)
```

### 2. Run Backend & Test Suite (Windows PowerShell)

```powershell
# Memory Mode (Default)
cd backend
npm install
npm test          # 86/86 tests passing across 26 suites
npm run dev       # http://localhost:5000 (REST + WebSockets)
```

```powershell
# DynamoDB Local Mode (Docker)
docker run -d --name frostcourier-dynamodb-local -p 8000:8000 amazon/dynamodb-local
$env:STORAGE_BACKEND = "dynamodb"
$env:DYNAMODB_ENDPOINT = "http://127.0.0.1:8000"
$env:AWS_REGION = "ap-southeast-2"
$env:AWS_ACCESS_KEY_ID = "local"
$env:AWS_SECRET_ACCESS_KEY = "local"
node src/repositories/dynamodb/seedReference.js
npm run dev
```

### 3. Run Frontend (Windows PowerShell)

```powershell
cd blanket-run-frontend/frontend
npm install
Copy-Item .env.example .env.local   # VITE_DEFAULT_MODE=express · VITE_API_BASE_URL=http://localhost:5000/api
npm run dev                         # http://localhost:5173
npm run build                       # tsc -b + Vite production bundle
```

*(For personal AWS Amplify Gen 2 cloud sandbox mode: run `npx ampx sandbox` inside `blanket-run-frontend/frontend/` to generate `amplify_outputs.json` and open in `live` mode. Demo mode uses password `blanket123`.)*

### 4. Deploy with AWS Amplify Hosting (Monorepo Setup)

Live URL: **[https://frostcourier.amplify.app/](https://frostcourier.amplify.app/)**

1. Push the clean repository to GitHub (keep `.env` files and local `backend/.data/` test uploads git-ignored).
2. Open **AWS Amplify Console** → **Create new app** → connect your GitHub repo and branch.
3. Enable **My app is a monorepo** and set the app root directory to:
   ```text
   blanket-run-frontend/frontend
   ```
4. Amplify picks up `blanket-run-frontend/frontend/amplify.yml` automatically (`npx ampx pipeline-deploy` + `npm run build` → `dist/`).
5. Leave environment variables empty for full **AWS Amplify Gen 2 (`live`)** mode (or set `VITE_DEFAULT_MODE=express` and `VITE_API_BASE_URL` only if pointing to a separately hosted Express server), then click **Save and deploy**.

<p align="center">
  <img src="docs/assets/snow-divider.svg" alt="" width="100%" />
</p>

## Repository Layout & Test Suite

```text
.
├── backend/                               # Node.js + Express 5 (ESM) + WebSockets + AWS SDK v3
│   ├── src/
│   │   ├── app.js · server.js             # Express app wiring & HTTP/WS server entrypoint
│   │   ├── config/                        # env.js (Zod v4) · dynamodb.js (DynamoDBDocumentClient)
│   │   ├── routes/                        # public · auth · donor · volunteer · shelter · admin
│   │   ├── controllers/ · services/       # Role handlers + deliveryManagement.service.js
│   │   ├── validators/ · middleware/      # Zod v4 schemas · JWT · RBAC · error handler
│   │   ├── repositories/                  # Memory wrappers + dynamodb/*.dynamodb.repository.js
│   │   └── utils/                         # apiResponse · documentStorage · generateToken · liveTrackingWs · routeService
│   └── tests/                             # 26 test files (86/86 passing)
├── blanket-run-frontend/frontend/         # React 18.3 + Vite 5.4 + TypeScript 5.9 + Leaflet
│   ├── amplify/                           # Amplify Gen 2 (backend.ts, Cognito + λ, AppSync, S3, impact-summary λ)
│   ├── amplify.yml                        # Amplify Hosting CI/CD spec
│   └── src/
│       ├── api/                           # index.ts · types.ts · express.ts · live.ts · demo.ts · seed.ts
│       ├── components/                    # Map · DeliveryTrackingSheet · ProofViewer · NeedEditor · Addresses · UI
│       └── pages/                         # public · auth · donor · volunteer · shelter · admin · Profile
├── docs/
│   ├── index.html                         # GitHub Pages interactive 60 FPS snowfall README
│   ├── assets/
│   │   ├── team/                          # Clickable Cold Crew studio avatars (PNG)
│   │   └── *.svg                          # hero-courier · snow-link-banner · demo-video-card · architecture · n8n · dividers
│   └── dynamodb/                          # final-schema.md (Frozen v1.5) · stage-3-implementation-plan.md
└── frontend-backend-integration-plan.md   # 37-method Frontend ↔ Backend compatibility matrix
```

| Test Area (`backend/tests/`) | Suites (26 Files · 86/86 Passing) |
| :--- | :--- |
| **Auth, Roles & Profiles** | `auth.test.js`, `stage5Registration.test.js`, `profileSettings.test.js` |
| **Donor & Matching** | `donor.test.js`, `myDonations.test.js`, `matchesAndPickups.test.js`, `matchingPickup.test.js` |
| **Volunteer, Routing & WS** | `volunteer.test.js`, `volunteerTracking.test.js`, `volunteerE2E.test.js`, `liveTrackingWs.test.js`, `routeService.test.js` |
| **Shelter & Delivery Lifecycle** | `shelter.test.js`, `shelters.test.js`, `deliveryManagement.test.js` |
| **Admin, Dashboard & Public** | `admin.test.js`, `dashboard.test.js`, `public.test.js` |
| **DynamoDB Adapters & Local Runtime** | `userDynamoDbAdapter.test.js`, `shelterDynamoDbAdapter.test.js`, `donationDynamoDbAdapter.test.js`, `volunteerDynamoDbAdapter.test.js`, `dynamodbLocalIntegration.test.js`, `dynamodbLocalRuntime.test.js` |
| **System & Health** | `e2e.test.js`, `health.test.js` |

<p align="center">
  <img src="docs/assets/snow-divider.svg" alt="" width="100%" />
</p>

## Event & Team — Cold Crew

Built for **Event 03 · Bharat Builds Tour — Winter Hacks** (Dec 17–20, 2026), hosted by **WeMakeDevs** in collaboration with **AWS Builder Center**.

- **Track / Prompt:** Blanket Run (Winter & Festive Season on AWS)
- **Team Name:** Cold Crew · **Team Code:** `Q7TNVX`
- **Live Deployment:** [https://frostcourier.amplify.app/](https://frostcourier.amplify.app/)

<table>
  <tr>
    <td align="center" width="25%">
      <a href="https://github.com/SANTHIYA-0607">
        <img src="docs/assets/team/santhiya.png" width="145" alt="Santhiya E" /><br />
        <strong>Santhiya E</strong>
      </a><br />
      <sub><code>@SANTHIYA-0607</code></sub><br />
      <sub><strong>Team Leader</strong><br />DynamoDB Architecture</sub>
    </td>
    <td align="center" width="25%">
      <a href="https://github.com/lolsico9t5">
        <img src="docs/assets/team/benjamin.png" width="145" alt="Benjamin Franklin A" /><br />
        <strong>Benjamin Franklin A</strong>
      </a><br />
      <sub><code>@lolsico9t5</code></sub><br />
      <sub><strong>Contributor</strong><br />Frontend, AWS Amplify &amp; UI</sub>
    </td>
    <td align="center" width="25%">
      <a href="https://github.com/pragathy272007-tech">
        <img src="docs/assets/team/pragathy.png" width="145" alt="Pragathy Maheswaran" /><br />
        <strong>Pragathy Maheswaran</strong>
      </a><br />
      <sub><code>@pragathy272007-tech</code></sub><br />
      <sub><strong>Contributor</strong><br />Backend &amp; Testing</sub>
    </td>
    <td align="center" width="25%">
      <a href="https://github.com/Akilmithran">
        <img src="docs/assets/team/akil.png" width="145" alt="Akil Mithran" /><br />
        <strong>Akil Mithran</strong>
      </a><br />
      <sub><code>@Akilmithran</code></sub><br />
      <sub><strong>Contributor</strong><br />Testing, Docs &amp; Verification</sub>
    </td>
  </tr>
</table>

<p align="center">
  <img src="docs/assets/footer-snow.svg" alt="Team Cold Crew — Winter Hacks 2026" width="100%" />
</p>
