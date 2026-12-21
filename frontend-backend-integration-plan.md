# FrostCourier — Frontend + Backend Integration Plan

- **Status:** `PREPARATION COMPLETE — AWAITING APPROVAL`
- **Scope:** Read-only compatibility analysis and implementation plan. No frontend or backend source files were modified.
- **Backend (source of truth):** `C:\Users\user\FrostCourier\backend\` (Node.js + Express 5 + ES Modules + JWT + DynamoDB Local on `http://127.0.0.1:8000`, frozen schema v1.5)
- **Frontend:** `C:\Users\user\FrostCourier\blanket-run-frontend\frontend\` (React 18 + TypeScript + Vite 5 + Leaflet; originally built for AWS Amplify Gen 2 / Cognito / AppSync)

---

## 1. Architecture Summary

The frontend isolates **all** backend communication behind a single `Api` interface in [types.ts](file:///C:/Users/user/FrostCourier/blanket-run-frontend/frontend/src/api/types.ts) (selected by [index.ts](file:///C:/Users/user/FrostCourier/blanket-run-frontend/frontend/src/api/index.ts)) and a single session context in [session.tsx](file:///C:/Users/user/FrostCourier/blanket-run-frontend/frontend/src/auth/session.tsx).

- **Current frontend modes:** `demo` (localStorage-backed [demo.ts](file:///C:/Users/user/FrostCourier/blanket-run-frontend/frontend/src/api/demo.ts)) and `live` (AWS Amplify Gen 2 [live.ts](file:///C:/Users/user/FrostCourier/blanket-run-frontend/frontend/src/api/live.ts), requires `amplify_outputs.json`).
- **Target integration approach:** Add a **new `src/api/express.ts` adapter** implementing the existing `Api` interface against the Express + JWT REST API (`VITE_API_BASE_URL`, e.g., `http://localhost:5000/api`) and select it via `VITE_DEFAULT_MODE=express` in [index.ts](file:///C:/Users/user/FrostCourier/blanket-run-frontend/frontend/src/api/index.ts). Keep all React pages, components, styling, Leaflet maps, and `demo` mode intact.

---

## 2. Complete API Compatibility Matrix (All 37 Frontend `Api` Methods)

| Frontend `Api` Method | Current Source | Express Backend Endpoint | Method | Auth / Role | Status |
|---|---|---|---|---|---|
| `currentUser()` | Cognito / demo | `GET /api/auth/me` (DONOR only) or `GET /api/{role}/profile` | `GET` | Bearer JWT | **Partial** (`GET /api/auth/me` rejects non-DONOR with `403`; adapter can call role-specific `/profile` using decoded JWT role) |
| `signUp(input)` | Cognito / demo | `POST /api/auth/register` (DONOR), `/api/auth/register/shelter`, `/api/auth/register/volunteer` | `POST` | Public | **Partial** (Shelter/Volunteer require extra fields like `address`, `city`, `state`, `contactPerson`, and 20–50 KB `verificationDocument` base64; no email verification code) |
| `confirmSignUp(email, code)` | Cognito / demo | *None* | — | — | **Unsupported** (Express creates accounts immediately without Cognito OTP) |
| `resendCode(email)` | Cognito / demo | *None* | — | — | **Unsupported** (no OTP flow) |
| `signIn(email, password)` | Cognito / demo | `POST /api/auth/login` | `POST` | Public | **Fully Supported** (returns `{ data: { token, user } }`; blocks `PENDING`/`REJECTED` with `403` and `DEACTIVATED` with `403`) |
| `signOut()` | Cognito / demo | Client-side JWT clear | — | Client | **Fully Supported** (stateless JWT) |
| `forgotPassword(email)` | Cognito / demo | *None* | — | — | **Unsupported** |
| `confirmForgotPassword(...)` | Cognito / demo | *None* | — | — | **Unsupported** |
| `changePassword(...)` | Cognito / demo | *None* | — | — | **Unsupported** |
| `impact()` | AppSync / demo | `GET /api/public/homepage` | `GET` | Public | **Partial** (homepage returns overview/workflow/roles, not live numeric `delivered`/`verifiedShelters`/`activeVolunteers` counts) |
| `publicNeeds()` | AppSync / demo | *None* | — | Public | **Unsupported** (no unauthenticated public needs listing) |
| `board()` | AppSync / demo | Role-scoped endpoints (`GET /api/donor/donations`, `/api/shelter/requests`, `/api/shelter/donations`, `/api/volunteer/tasks`, `/api/volunteer/deliveries`, `/api/admin/users`) | `GET` | Bearer JWT (role-scoped) | **Partial** (backend has no cross-role `board()` endpoint; adapter must compose only the endpoints allowed for the logged-in role!) |
| `updateProfile(patch)` | AppSync / demo | `PATCH /api/donor/profile`, `/api/shelter/profile`, `/api/volunteer/profile` | `PATCH` | Bearer JWT | **Fully Supported** (no `PATCH /api/admin/profile`) |
| `uploadProof(file)` | S3 Amplify / demo | `POST /api/admin/users/:userId/document` (Admin) or embedded in `/register/shelter` & `/register/volunteer` | `POST` | Public (on register) / ADMIN | **Partial** (backend validates 20–50 KB PDF/PNG/JPEG magic bytes as base64 JSON) |
| `proofUrl(key)` | S3 Amplify / demo | `GET /api/admin/users/:userId/document` | `GET` | ADMIN | **Partial** (returns protected base64 metadata/content; cannot render as a plain public `<img src>` URL — must convert to `Blob` URL) |
| `listAddresses()` | AppSync / demo | `GET /api/donor/addresses` or `GET /api/shelter/locations` | `GET` | DONOR / SHELTER | **Fully Supported** |
| `saveAddress(input)` | AppSync / demo | `POST/PATCH /api/donor/addresses` or `/api/shelter/locations` | `POST` / `PATCH` | DONOR / SHELTER | **Fully Supported** (field mapping: `pincode` ↔ `postalCode`/`pinCode`, `lat`/`lng` ↔ `latitude`/`longitude`) |
| `deleteAddress(id)` | AppSync / demo | `DELETE /api/donor/addresses/:addressId` | `DELETE` | DONOR | **Partial** (no `DELETE /api/shelter/locations/:id`) |
| `setDefaultAddress(id)` | AppSync / demo | `PATCH /api/donor/addresses/:addressId` (`{ isDefault: true }`) or `PATCH /api/shelter/locations/:id/default` | `PATCH` | DONOR / SHELTER | **Fully Supported** |
| `createDonation(input)` | AppSync / demo | `POST /api/donor/donations` | `POST` | DONOR | **Partial** (backend uses `DROP_OFF` + `collectionPointId`, allows `BLANKETS`/`JACKETS` only, requires `title` & `unit`) |
| `cancelDonation(id)` | AppSync / demo | `PATCH /api/donor/donations/:id/cancel` | `PATCH` | DONOR | **Fully Supported** |
| `saveNeed(input)` | AppSync / demo | `POST /api/shelter/requests` / `PATCH /api/shelter/requests/:id` | `POST` / `PATCH` | SHELTER | **Fully Supported** (field mapping: `quantityNeeded` ↔ `quantityRequired`, `locationText` ↔ `receivingLocation.address`, `ACTIVE` ↔ `OPEN`, `MEDIUM` ↔ `NORMAL`) |
| `deleteNeed(id)` | AppSync / demo | `PATCH /api/shelter/requests/:id/cancel` | `PATCH` | SHELTER | **Fully Supported** (soft cancel rather than hard delete) |
| `matchDonation(dId, nId)` | AppSync / demo | `POST /api/shelter/donations/:donationId/claim` | `POST` | SHELTER | **Fully Supported** (shelter claims donation against `requestId` + `quantity`) |
| `acceptPickup(mId, time)` | AppSync / demo | `POST /api/volunteer/deliveries/:deliveryId/accept` | `POST` | VOLUNTEER | **Fully Supported** |
| `releasePickup(mId)` | AppSync / demo | *None* (only return request `POST /api/volunteer/deliveries/:id/return/request`) | — | VOLUNTEER | **Unsupported** |
| `markPickedUp(mId)` | AppSync / demo | `POST /api/volunteer/deliveries/:deliveryId/pickup/confirm` | `POST` | VOLUNTEER | **Fully Supported** (requires `{ collectedQuantity }`) |
| `markDelivered(mId)` | AppSync / demo | `PATCH /api/volunteer/deliveries/:deliveryId/status` (`DELIVERED`) | `PATCH` | VOLUNTEER | **Fully Supported** |
| `confirmHandover(mId)` | AppSync / demo | `POST /api/shelter/deliveries/:deliveryId/confirm-receipt` | `POST` | SHELTER | **Fully Supported** |
| `listUsers()` | AppSync / demo | `GET /api/admin/users` | `GET` | ADMIN | **Fully Supported** |
| `setApproval(uId, st)` | AppSync / demo | `PATCH /api/admin/users/:id/approve` or `/reject` | `PATCH` | ADMIN | **Fully Supported** (strict `PENDING`-only `409` transition guard) |
| `setActive(uId, st)` | AppSync / demo | `PATCH /api/admin/users/:id/deactivate` | `PATCH` | ADMIN | **Partial** (deactivate supported; no reactivate endpoint) |
| `setVerifiedNGO(uId, v)` | AppSync / demo | *None* | — | — | **Unsupported** (verification is tied to `approve`/`reject`) |
| `listSignIns()` | AppSync / demo | `GET /api/admin/sign-in-events` | `GET` | ADMIN | **Fully Supported** |
| `listActivity()` | AppSync / demo | `GET /api/admin/audit-logs?targetUserId=...` | `GET` | ADMIN | **Partial** (requires `targetUserId` in DynamoDB mode; unscoped returns `501`) |

---

## 3. Key Integration Gaps & Blockers

1. **Auth / Cognito mismatch (Blocker for Sign-Up & Password UX):** Express uses stateless JWT and immediate registration (no Cognito email verification code, no forgot-password, no change-password). Shelter/Volunteer sign-up requires `address`, `city`, `state`, and a 20–50 KB verification document.
2. **Role-scoped APIs vs. `board()`:** The frontend expects `api.board()` to return `{ donations, needs, matches, people }`. The Express backend enforces strict RBAC per role, so `src/api/express.ts` must populate only the slices the signed-in role can read (returning `[]` for unauthorized slices).
3. **Donation workflow differences:** Backend enforces `DROP_OFF` at a `collectionPointId` and `BLANKETS`/`JACKETS` categories for Donor My Donations; frontend offers `Sleeping Bags` and `Winter Kits` plus free-text pickup addresses.
4. **Known DynamoDB v1.5 `501` endpoints:**
   - `GET /api/admin/dashboard` → `501` (global `MATCHING_ACTIVITY`/`PICKUP` not indexed)
   - `GET /api/donor/shelters` (without `?category=`) → `501` (with `?category=` returns `200`)
   - `GET /api/admin/audit-logs` (without `targetUserId`) → `501`
5. **Status & field naming differences:** Map cleanly inside `src/api/express.ts`:
   - `fullName` ↔ `name`, `accountStatus` ↔ `activeStatus`, `postalCode`/`pinCode` ↔ `pincode`, `latitude`/`longitude` ↔ `lat`/`lng`
   - `quantityRequired` ↔ `quantityNeeded`, `fulfilledQuantity`/`receivedQuantity` ↔ `quantityFulfilled`, `OPEN` ↔ `ACTIVE`, `NORMAL` ↔ `MEDIUM`
   - `WAITING_VOLUNTEER`/`PENDING_VOLUNTEER` ↔ `PENDING`, `VOLUNTEER_ASSIGNED` ↔ `CONFIRMED`, `RECEIPT_CONFIRMED` ↔ `COMPLETED`

---

## 4. Phased Implementation Plan

### Phase 1 — Environment & HTTP Client Config
- **Files:** `frontend/.env.example`, `frontend/vite.config.ts` (optional `/api` dev proxy), `frontend/src/api/express.ts` (new HTTP helper with `VITE_API_BASE_URL`, `Authorization: Bearer <token>`, `localStorage` token storage, error mapping to frontend `ApiError`).

### Phase 2 — JWT Authentication & Role Handling
- **Files:** `frontend/src/api/express.ts`, `frontend/src/api/index.ts`, minimal mode-label update in `frontend/src/pages/auth/Auth.tsx` (skip Cognito OTP step when `api.mode === "express"`).
- Implement `signIn`, `signOut`, `currentUser` (using JWT payload role → `/api/auth/me` or role `/profile`), and `signUp` for `DONOR` / `SHELTER` / `VOLUNTEER`.

### Phase 3 — Core Data Adapter (`src/api/express.ts`)
- Implement field/status mappers between backend shapes and `src/api/types.ts`.
- Wire `updateProfile`, `listAddresses`, `saveAddress`, `deleteAddress`, `setDefaultAddress`, `uploadProof`, `proofUrl` (via authenticated `Blob` URL).

### Phase 4 — Dashboards & Role-Scoped `board()` Loading
- Wire role-aware `board()` (`DONOR`, `SHELTER`, `VOLUNTEER`, `ADMIN`) using only each role's permitted Express endpoints.
- Gracefully handle known DynamoDB v1.5 `501` responses with clear UI messaging (never crash).

### Phase 5 — Main User Workflows
- **Donor:** `createDonation` (defaulting `collectionPointId` + `unit` + `title`), `cancelDonation`.
- **Shelter:** `saveNeed`, `deleteNeed`, `matchDonation` (`claim`), `confirmHandover` (`confirm-receipt`).
- **Volunteer:** `acceptPickup`, `markPickedUp`, `markDelivered`.
- **Admin:** `listUsers`, `setApproval`, `setActive` (deactivate), `listSignIns`, `listActivity`.

### Phase 6 — Error Handling & End-to-End Verification
- Verify against running Express backend (`STORAGE_BACKEND=dynamodb`, `DYNAMODB_ENDPOINT=http://127.0.0.1:8000`) and DynamoDB Local.
- Run `npm run typecheck` and `npm run build` in `frontend/`.
- Smoke-test Donor, Shelter, Volunteer, and Admin flows end-to-end; preserve `demo` mode untouched.

---

## 5. Expected Files to Change (Minimal Footprint)
- **New:** `blanket-run-frontend/frontend/src/api/express.ts`
- **Modified (minimal):**
  - `blanket-run-frontend/frontend/src/api/index.ts` (add `"express"` mode selection)
  - `blanket-run-frontend/frontend/.env.example` (add `VITE_API_BASE_URL`)
  - `blanket-run-frontend/frontend/src/pages/auth/Auth.tsx` (skip Cognito OTP confirmation & show required Shelter/Volunteer fields in `express` mode)
  - `blanket-run-frontend/frontend/src/api/types.ts` (only if extending `Mode` union with `"express"`)
- **Backend changes needed:** **None** (zero changes to frozen DynamoDB schema v1.5 or backend code).
