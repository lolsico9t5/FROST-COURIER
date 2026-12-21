# FrostCourier DynamoDB Schema — Version 1.5 — VALIDATED AND FROZEN

- **Status:** `VALIDATED AND FROZEN` (Version 1.5 — Delivery & Custody Status Review Complete)
- **Previous Version:** Version 1.4
- **Target AWS Account:** `690008416201`
- **Target AWS Region:** `ap-southeast-2`
- **Billing Mode:** `PAY_PER_REQUEST` (On-Demand)
- **Table Prefix Env Var:** `DYNAMODB_TABLE_PREFIX` (default: `frostcourier_`)
- **Feature Flag:** `STORAGE_BACKEND=memory` (default) | `dynamodb`
- **Scope:** Schema validation and documentation only. No AWS tables created; no runtime code changed.

### Revision History

| Version | Date | Summary |
|---|---|---|
| `1.0` | 2026-12-19 | Initial finalized 7-table DynamoDB schema based on codebase inspection. |
| `1.1` | 2026-12-19 | Fixed invalid arithmetic in `ConditionExpression`s via atomic `availableQuantity` and `remainingToCommit` + `version`; changed `GSI_DonationId` SK to `PK`; added reserved-word aliasing, sparse GSI rules, and growth guidance. |
| `1.2` | 2026-12-19 | Defined complete `remainingToCommit` lifecycle across reserve/cancel/deliver/edit; clarified exact optimistic-locking (`#ver = :expectedVersion`) vs quantity/status conditional guards; documented duplicate idempotency-key retrieval flow; verified `GSI_DonationId` prefix queries and sparse exclusion of `CLAIM_IDEMPOTENCY`. |
| `1.3` | 2026-12-19 | Added `deliveredQuantity` (N, default `0`) on `DONATION` for exact inventory conservation (`availableQuantity + reservedQuantity + deliveredQuantity === quantity`); added complete donation inventory lifecycle table and duplicate-delivery transaction guards. |
| `1.4` | 2026-12-19 | Added optional `parentClaimId` on `CLAIM` and documented the atomic partial-delivery split (`30 -> 20 delivered + 10 remaining`), reassignment without incrementing `reservedQuantity`, single-shot return release, and duplicate-event guards. |
| `1.5` | 2026-12-19 | Aligned partial-delivery child `DELIVERY_TASK` status and `physicalCustodyStatus` with `deliveryManagement.service.js`: retained-custody child tasks use `status: REROUTE_PENDING` + `physicalCustodyStatus: HELD_BY_VOLUNTEER` + preserved `volunteerId` (never `WAITING_VOLUNTEER`/`PENDING_VOLUNTEER`), preventing accidental exposure on Discover Tasks. |

---

## 1. Concise Schema Overview

The finalized design uses **7 DynamoDB tables** matching the existing 4 asynchronous repositories plus dedicated isolation for reference data, notifications/events, and volunteer settings:

1. `frostcourier_users` — Users, email uniqueness locks, sign-in events, admin audit logs
2. `frostcourier_donations` — Donations, saved donor addresses, matching activities, legacy pickups
3. `frostcourier_reference` — Collection points, shelter registry metadata, shelter requirements
4. `frostcourier_shelter_requests` — Shelter requests, request idempotency locks, receiving locations, shelter preferences
5. `frostcourier_claims_deliveries` — Claims, claim idempotency locks, delivery tasks (including child splits, rerouting, return workflow, tracking state)
6. `frostcourier_notifications` — Shelter notifications, volunteer notifications, volunteer events
7. `frostcourier_volunteer_settings` — Volunteer availability, preferences, and profile image URL

### Deviations & Refinements vs. Initial 7-Table Proposal

| Area | Refinement Made After Code Verification | Reason |
|---|---|---|
| `frostcourier_donations` | Added atomic `reservedQuantity` (N, default `0`) attribute on `DONATION#<donationId>` / `META` | Enables atomic conditional stock checks inside `TransactWriteItems` without scanning claims |
| `frostcourier_notifications` | Added sparse GSI `GSI_NotificationId` (`notificationId` / `entityType`) | Existing `findNotificationById(notificationId)` and `findVolunteerNotificationById(notificationId)` accept only `notificationId` without owner ID |
| `frostcourier_claims_deliveries` | Documented capping `locationHistory` (max 50–100 points) on `DELIVERY#<deliveryId>` / `META` | Prevents single delivery item from hitting DynamoDB's 400 KB item-size limit during long live-tracked deliveries |
| `frostcourier_users` | Kept `verificationDocument` metadata only on `USER#<userId>` / `PROFILE`; binary bytes stay out of DynamoDB | Matches `src/utils/documentStorage.js` (`privateObjectStore`), future Amazon S3 integration |
| `frostcourier_donations` | Verified `GSI_DonorCreated` (`donorId` / `createdAt`) covers donations, matching activities, and pickups | Supports `findDonationsByDonorId`, `findMatchingActivitiesByDonorId`, and `findPickupsByDonorId` without extra GSIs |

---

## 2. Complete Table Specifications

All tables use `PK` (`S`) as Partition Key and `SK` (`S`) as Sort Key. Every item includes `entityType` (`S`) to distinguish item types sharing a table and support filtering. Internal `PK`, `SK`, and `entityType` attributes MUST be stripped before returning objects from repository adapters to preserve exact existing API/service return shapes.

### 2.1 `frostcourier_users`

- **Keys:** `PK` (S), `SK` (S)
- **GSIs:**
  - `GSI_RoleCreated`: PK = `role` (S), SK = `createdAt` (S) — *Projection: ALL* (Admin list by role, newest first)
  - `GSI_ApprovalCreated`: PK = `approvalStatus` (S), SK = `createdAt` (S) — *Projection: ALL* (Admin approval queues & dashboard counts; sparse — only `USER_PROFILE` items carry `approvalStatus`)

| Item Type (`entityType`) | `PK` | `SK` | Required Attributes | Optional Attributes |
|---|---|---|---|---|
| `USER_PROFILE` | `USER#<userId>` | `PROFILE` | `userId` (S), `fullName` (S), `email` (S), `passwordHash` (S), `role` (S: `DONOR\|ADMIN\|SHELTER\|VOLUNTEER`), `accountStatus` (S: `ACTIVE\|DEACTIVATED`), `approvalStatus` (S: `PENDING\|APPROVED\|REJECTED`), `createdAt` (S ISO), `updatedAt` (S ISO) | `phone` (S\|null), `address` (S\|M\|null), `approvedBy` (S\|null), `approvedAt` (S\|null), `rejectionReason` (S\|null), `verificationDocument` (M\|null: metadata only — no binary content) |
| `EMAIL_LOCK` | `EMAIL#<normalizedEmail>` | `UNIQUE` | `email` (S), `userId` (S), `createdAt` (S ISO) | — |
| `SIGNIN_EVENT` | `SIGNIN#EVENTS` | `<timestamp>#<eventId>` | `eventId` (S), `email` (S), `loginStatus` (S: `SUCCESS\|FAILED`), `timestamp` (S ISO) | `accountType` (S\|null) — **never** stores passwords, hashes, or JWTs |
| `AUDIT_LOG` | `AUDIT#<targetUserId>` | `<timestamp>#<auditId>` | `auditId` (S), `adminId` (S), `targetUserId` (S), `action` (S), `previousStatus` (S), `newStatus` (S), `timestamp` (S ISO) | `details` (M\|null) |

### 2.2 `frostcourier_donations`

- **Keys:** `PK` (S), `SK` (S)
- **GSIs:**
  - `GSI_DonorCreated`: PK = `donorId` (S), SK = `createdAt` (S) — *Projection: ALL* (Donor donations, matching activities, pickups)
  - `GSI_StatusCategory`: PK = `status` (S), SK = `category` (S) — *Projection: ALL* (Sparse on donation items for shelter discovery & matching)

| Item Type (`entityType`) | `PK` | `SK` | Required Attributes | Optional Attributes |
|---|---|---|---|---|
| `DONATION` | `DONATION#<donationId>` | `META` | `donationId` (S), `donorId` (S), `title` (S), `category` (S), `quantity` (N), `reservedQuantity` (N, default `0`), `availableQuantity` (N, initialized to `quantity`), `deliveredQuantity` (N, default `0`), `unit` (S), `donationMethod` (S: `DROP_OFF`), `status` (S: `PENDING\|RECEIVED\|MATCHED\|IN_TRANSIT\|COMPLETED\|CANCELLED`), `isMatched` (BOOL), `collectionPoint` (M), `version` (N, default `1`), `createdAt` (S ISO), `updatedAt` (S ISO) | `description` (S), `savedAddressId` (S\|null), `savedAddress` (M\|null), `preferredDropOffDate` (S\|null), `receivedAt` (S\|null), `dropOffNotes` (S\|null), `matchedShelterId` (S\|null), `matchedShelterName` (S\|null), `matchedAt` (S\|null), `volunteerId` (S\|null), `volunteerName` (S\|null), `pickupWindow` (S\|null), `cancelledAt` (S\|null), `cancellationReason` (S\|null) |
| `SAVED_ADDRESS` | `DONOR#<donorId>` | `ADDR#<addressId>` | `addressId` (S), `donorId` (S), `label` (S), `addressLine` (S), `latitude` (N), `longitude` (N), `isDefault` (BOOL), `createdAt` (S ISO), `updatedAt` (S ISO) | `city` (S\|null), `postalCode` (S\|null) |
| `MATCHING_ACTIVITY` | `DONATION#<donationId>` | `MATCH#<createdAt>#<activityId>` | `activityId` (S), `donorId` (S), `donationId` (S), `donationTitle` (S), `category` (S), `quantity` (N), `unit` (S), `status` (S: `MATCHED\|UNMATCHED`), `reason` (S), `createdAt` (S ISO) | `requirementId` (S\|null), `shelterId` (S\|null), `shelterName` (S\|null), `shelterAddress` (S\|null), `matchedAt` (S\|null) |
| `PICKUP` | `DONATION#<donationId>` | `PICKUP#<pickupId>` | `pickupId` (S), `donorId` (S), `donationId` (S), `donationTitle` (S), `category` (S), `quantity` (N), `unit` (S), `transportType` (S), `collectionPoint` (M), `destinationShelter` (M), `status` (S: `SCHEDULED\|IN_TRANSIT\|COMPLETED\|CANCELLED`), `scheduledPickupAt` (S ISO), `createdAt` (S ISO), `updatedAt` (S ISO) | `volunteer` (M\|null), `pickupWindow` (S\|null) |

### 2.3 `frostcourier_reference`

- **Keys:** `PK` (S), `SK` (S)
- **GSIs:**
  - `GSI_CategoryStatus`: PK = `category` (S), SK = `status` (S) — *Projection: ALL* (Sparse — only `SHELTER_REQUIREMENT` items define `category` and `status`)

| Item Type (`entityType`) | `PK` | `SK` | Required Attributes | Optional Attributes |
|---|---|---|---|---|
| `COLLECTION_POINT` | `CP#<id>` | `META` | `id` (S), `name` (S), `address` (S), `latitude` (N), `longitude` (N), `operatingHours` (S), `acceptedCategories` (L of S), `isActive` (BOOL) | — |
| `SHELTER_META` | `SHELTER#<shelterId>` | `META` | `shelterId` (S), `name` (S), `address` (S), `latitude` (N), `longitude` (N), `isActive` (BOOL), `isVerified` (BOOL), `baseCompletedDonations` (N) | — |
| `SHELTER_REQUIREMENT` | `REQ#<requirementId>` | `META` | `requirementId` (S), `shelterId` (S), `shelterName` (S), `shelterAddress` (S), `category` (S), `itemSummary` (S), `requiredQuantity` (N), `fulfilledQuantity` (N), `priority` (S), `status` (S: `OPEN\|CLOSED\|FULFILLED`) | — |

### 2.4 `frostcourier_shelter_requests`

- **Keys:** `PK` (S), `SK` (S)
- **GSIs:**
  - `GSI_ShelterCreated`: PK = `shelterId` (S), SK = `createdAt` (S) — *Projection: ALL* (Shelter "My Requests" & dashboard)
  - `GSI_StatusPriority`: PK = `status` (S), SK = `priority` (S) — *Projection: ALL* (Sparse — only `SHELTER_REQUEST` items)

| Item Type (`entityType`) | `PK` | `SK` | Required Attributes | Optional Attributes |
|---|---|---|---|---|
| `SHELTER_REQUEST` | `REQ#<requestId>` | `META` | `requestId` (S), `shelterId` (S), `itemCategory` (S), `itemName` (S), `quantityRequired` (N), `committedQuantity` (N, default `0`), `receivedQuantity` (N, default `0`), `remainingToCommit` (N, initialized to `quantityRequired`), `unit` (S), `priority` (S: `LOW\|NORMAL\|HIGH\|URGENT`), `requiredByDate` (S), `receivingLocation` (M), `contactPerson` (S), `contactNumber` (S), `status` (S: `DRAFT\|OPEN\|PARTIALLY_FULFILLED\|FULFILLED\|CANCELLED`), `closedEarly` (BOOL), `version` (N, default `1`), `timeline` (L of M), `claims` (L of M — lightweight summaries; see §4.2), `deliveries` (L of M — lightweight summaries; see §4.2), `createdAt` (S ISO), `updatedAt` (S ISO) | `additionalInstructions` (S), `idempotencyKey` (S\|null) |
| `REQUEST_IDEMPOTENCY` | `IDEM#<shelterId>#<idempotencyKey>` | `REQ` | `shelterId` (S), `idempotencyKey` (S), `requestId` (S), `createdAt` (S ISO) | — |
| `RECEIVING_LOCATION` | `SHELTER#<shelterId>` | `LOC#<locationId>` | `locationId` (S), `shelterId` (S), `label` (S), `address` (S), `isDefault` (BOOL), `createdAt` (S ISO), `updatedAt` (S ISO) | `city` (S\|null), `district` (S\|null), `state` (S\|null), `pinCode` (S\|null), `latitude` (N\|null), `longitude` (N\|null) |
| `SHELTER_PREFERENCES` | `SHELTER#<shelterId>` | `PREFS` | `shelterId` (S), `notificationPreferences` (M), `language` (S) | `updatedAt` (S ISO) |

### 2.5 `frostcourier_claims_deliveries`

- **Keys:** `PK` (S), `SK` (S)
- **GSIs:**
  - `GSI_ShelterCreated`: PK = `shelterId` (S), SK = `createdAt` (S) — *Projection: ALL* (Shelter claims & deliveries)
  - `GSI_VolunteerStatus`: PK = `volunteerId` (S), SK = `status` (S) — *Projection: ALL* (Sparse — unassigned tasks omit `volunteerId`)
  - `GSI_StatusCreated`: PK = `status` (S), SK = `createdAt` (S) — *Projection: ALL* (Volunteer Discover Tasks: `WAITING_VOLUNTEER` / `PENDING_VOLUNTEER`)
  - `GSI_DonationId`: PK = `donationId` (S), SK = `PK` (S) — *Projection: ALL* (Sparse: both `CLAIM` and `DELIVERY_TASK` carry `donationId` (S) and base `PK` (S); `CLAIM_IDEMPOTENCY` omits `donationId` so it is excluded. Supports `donationId = :did AND begins_with(PK, 'CLAIM#')` and `begins_with(PK, 'DELIVERY#')`.)

| Item Type (`entityType`) | `PK` | `SK` | Required Attributes | Optional Attributes |
|---|---|---|---|---|
| `CLAIM` | `CLAIM#<claimId>` | `META` | `claimId` (S), `shelterId` (S), `requestId` (S), `donationId` (S), `deliveryId` (S), `itemCategory` (S), `itemName` (S), `quantity` (N), `unit` (S), `status` (S: `CONFIRMED\|CANCELLED\|COMPLETED`), `createdAt` (S ISO), `updatedAt` (S ISO) | `idempotencyKey` (S\|null), `cancellationReason` (S\|null), `custodyStatus` (S\|null), `parentClaimId` (S\|null) |
| `CLAIM_IDEMPOTENCY` | `IDEM#<shelterId>#<idempotencyKey>` | `CLAIM` | `shelterId` (S), `idempotencyKey` (S), `claimId` (S), `createdAt` (S ISO) | — |
| `DELIVERY_TASK` | `DELIVERY#<deliveryId>` | `META` | `deliveryId` (S), `claimId` (S), `donationId` (S), `requestId` (S), `shelterId` (S), `itemCategory` (S), `itemName` (S), `quantity` (N), `unit` (S), `status` (S), `routeProgressPercent` (N), `timeline` (L of M), `createdAt` (S ISO), `updatedAt` (S ISO) | `pickupLocation` (M\|null), `receivingLocation` (M\|null), `volunteerId` (S, omitted when unassigned for sparse GSI), `volunteerName` (S\|null), `acceptedAt` (S\|null), `pickedUpAt` (S\|null), `collectedQuantity` (N\|null), `returnedQuantity` (N\|null), `physicalCustodyStatus` (S\|null), `route` (M\|null), `originalRoute` (M\|null), `liveLocation` (M\|null), `lastLocationUpdatedAt` (S\|null), `estimatedArrival` (S\|null), `remainingMinutes` (N\|null), `locationHistory` (L of M — **capped at last 100 entries**), `parentDeliveryId` (S\|null), `returnWorkflow` (M\|null), `remappingProposal` (M\|null) |

### 2.6 `frostcourier_notifications`

- **Keys:** `PK` (S), `SK` (S)
- **GSIs:**
  - `GSI_NotificationId`: PK = `notificationId` (S), SK = `entityType` (S) — *Projection: ALL* (Sparse — only notification items, supports single-ID mark-read lookup without owner ID)

| Item Type (`entityType`) | `PK` | `SK` | Required Attributes | Optional Attributes |
|---|---|---|---|---|
| `SHELTER_NOTIFICATION` | `SHELTER#<shelterId>` | `NOTIF#<createdAt>#<notificationId>` | `notificationId` (S), `shelterId` (S), `category` (S), `message` (S), `isRead` (BOOL), `createdAt` (S ISO) | `relatedRequestId` (S\|null), `relatedDonationId` (S\|null), `relatedDeliveryId` (S\|null), `readAt` (S\|null) |
| `VOLUNTEER_NOTIFICATION` | `VOLUNTEER#<volunteerId>` | `NOTIF#<createdAt>#<notificationId>` | `notificationId` (S), `volunteerId` (S), `category` (S), `message` (S), `isRead` (BOOL), `createdAt` (S ISO) | `relatedDeliveryId` (S\|null), `readAt` (S\|null) |
| `VOLUNTEER_EVENT` | `VOLUNTEER#<volunteerId>` | `EVENT#<timestamp>#<eventId>` | `eventId` (S), `volunteerId` (S), `eventType` (S), `message` (S), `timestamp` (S ISO) | `deliveryId` (S\|null), `metadata` (M\|null) |

### 2.7 `frostcourier_volunteer_settings`

- **Keys:** `PK` (S), `SK` (S)
- **GSIs:** None required (direct key lookup only).

| Item Type (`entityType`) | `PK` | `SK` | Required Attributes | Optional Attributes |
|---|---|---|---|---|
| `VOLUNTEER_SETTINGS` | `VOLUNTEER#<volunteerId>` | `SETTINGS` | `volunteerId` (S), `availability` (S: `AVAILABLE\|UNAVAILABLE`), `preferredServiceAreas` (L of S), `maxTravelDistanceKm` (N), `preferredDeliveryTimes` (L of S), `pickupPreferences` (S), `destinationPreferences` (S), `transportNotes` (S), `notificationPreferences` (M), `locationSharingEnabled` (BOOL) | `profileImageUrl` (S\|null), `updatedAt` (S ISO) |

---

## 3. Repository Access-Pattern Matrix

| Operation | Table | Key / GSI Used | Op Type | Consistency |
|---|---|---|---|---|
| `createUser` | `users` | `USER#<id>` + `EMAIL#<email>` | `TransactWriteItems` | Atomic unique email |
| `findUserByEmail` | `users` | `EMAIL#<email>` → `USER#<id>` | `GetItem` (×2) | Strong |
| `findUserById` | `users` | `USER#<id>` / `PROFILE` | `GetItem` | Strong |
| `findAllUsers` | `users` | `GSI_RoleCreated` or `GSI_ApprovalCreated` | `Query` (+ merge sort) | Eventual |
| `updateUserById` / `updateUserAdminFields` | `users` | `USER#<id>` / `PROFILE` | `UpdateItem` | Conditional (`approvalStatus = 'PENDING'` for approve/reject) |
| `recordSignInEvent` / `findRecentSignInEvents` | `users` | `SIGNIN#EVENTS` / `<ts>#<id>` | `PutItem` / `Query` (`ScanIndexForward: false`) | Eventual |
| `createAuditLog` / `findAuditLogs` | `users` | `AUDIT#<targetUserId>` / `<ts>#<id>` | `PutItem` / `Query` | Strong/Eventual |
| `createDonation` / `findDonationById` / `updateDonationById` | `donations` | `DONATION#<id>` / `META` | `PutItem` / `GetItem` / `UpdateItem` | Conditional on edit/cancel |
| `findDonationsByDonorId` | `donations` | `GSI_DonorCreated` (`entityType = DONATION`) | `Query` | Eventual |
| `findAllDonations` | `donations` | `GSI_StatusCategory` (per status when filtered) | `Query` | Eventual |
| `create/find/update/deleteSavedAddress` | `donations` | `DONOR#<donorId>` / `ADDR#<id>` | `PutItem` / `Query` / `TransactWriteItems` (default switch) | Strong |
| `create/findMatchingActivity` | `donations` | `DONATION#<id>` / `MATCH#...` or `GSI_DonorCreated` | `PutItem` / `Query` | Eventual |
| `create/find/updatePickup` | `donations` | `DONATION#<id>` / `PICKUP#...` or `GSI_DonorCreated` | `PutItem` / `Query` / `UpdateItem` | Eventual |
| `findAllCollectionPoints` / `findAllShelters` / `findOpenShelterRequirements` | `reference` | Base PK or `GSI_CategoryStatus` | `Query` | Eventual |
| `createShelterRequestRecord` | `shelter_requests` | `REQ#<id>` + `IDEM#<shelterId>#<key>` | `TransactWriteItems` | Atomic idempotency |
| `findShelterRequestsByShelterId` | `shelter_requests` | `GSI_ShelterCreated` | `Query` | Eventual |
| `create/find/updateReceivingLocation` | `shelter_requests` | `SHELTER#<id>` / `LOC#<locId>` | `PutItem` / `Query` / `TransactWriteItems` | Strong |
| `find/upsertShelterPreferences` | `shelter_requests` | `SHELTER#<id>` / `PREFS` | `GetItem` / `PutItem` | Strong |
| `reserveDonationStockAtomically` | `donations` + `shelter_requests` + `claims_deliveries` | Donation `META` + Request `META` + Claim `META` + Delivery `META` + `IDEM#` | `TransactWriteItems` (5 items) | Strong / Atomic |
| `cancelClaimAtomically` | `donations` + `shelter_requests` + `claims_deliveries` | Claim `META` + Delivery `META` + Request `META` + Donation `META` | `TransactWriteItems` (4 items) | Strong / Atomic |
| `acceptDeliveryTaskAtomically` | `claims_deliveries` | `DELIVERY#<id>` / `META` | `UpdateItem` | Conditional (`attribute_not_exists(volunteerId)`) |
| `findDeliveryTasksByShelterId` / `findClaimsByShelterId` | `claims_deliveries` | `GSI_ShelterCreated` | `Query` | Eventual |
| `findAllDeliveryTasks` (Discover) | `claims_deliveries` | `GSI_StatusCreated` (`WAITING_VOLUNTEER` / `PENDING_VOLUNTEER`) | `Query` | Eventual |
| `findMyDeliveries` (Volunteer) | `claims_deliveries` | `GSI_VolunteerStatus` | `Query` | Eventual |
| `getReservedQuantityByDonationId` | `donations` | `DONATION#<id>` / `META` (`reservedQuantity`) | `GetItem` | Strong |
| `create/findNotifications` (Shelter & Volunteer) | `notifications` | `<OWNER>#<id>` / `NOTIF#...` | `PutItem` / `Query` | Eventual |
| `findNotificationById` / `markNotificationRead` | `notifications` | `GSI_NotificationId` → base `UpdateItem` | `Query` + `UpdateItem` | Strong |
| `find/upsertVolunteerSettings` | `volunteer_settings` | `VOLUNTEER#<id>` / `SETTINGS` | `GetItem` / `PutItem` | Strong |

---

## 4. Transaction & Consistency Specification (Validated DynamoDB Expressions)

> **Important DynamoDB Rule:** Arithmetic operators (`+`, `-`) are **NOT** allowed inside `ConditionExpression`. Arithmetic is allowed only in `UpdateExpression` `SET` clauses. Reserved keywords (`status`, `name`, `role`, `action`, `timestamp`, `unit`, `location`, `data`) MUST be aliased via `ExpressionAttributeNames`.

### 4.1 Validated Conditional Writes & `TransactWriteItems`

1. **User/Email Uniqueness (`createUser`)** — 2 distinct items in `TransactWriteItems`:
   - `Put` `USER#<userId>` / `PROFILE`:
     - `ConditionExpression`: `attribute_not_exists(PK)`
   - `Put` `EMAIL#<normalizedEmail>` / `UNIQUE`:
     - `ConditionExpression`: `attribute_not_exists(PK)`

2. **Admin Approval State Transitions (`approveUserAccount` / `rejectUserAccount`)** — single `UpdateItem`:
   - `UpdateExpression`: `SET approvalStatus = :nextStatus, updatedAt = :now` (plus `approvedBy`/`approvedAt` or `rejectionReason`)
   - `ConditionExpression`: `attribute_exists(PK) AND approvalStatus = :pending`
   - Conflict maps to `409 Conflict`.

3. **Request Idempotency (`createShelterRequestRecord`)** — 2 distinct items in `TransactWriteItems` (when `idempotencyKey` provided):
   - `Put` `IDEM#<shelterId>#<idempotencyKey>` / `REQ`:
     - `ConditionExpression`: `attribute_not_exists(PK)`
   - `Put` `REQ#<requestId>` / `META`:
     - `ConditionExpression`: `attribute_not_exists(PK)`

4. **Stock Reservation (`reserveDonationStockAtomically`)** — up to 5 distinct items in `TransactWriteItems` (no duplicate targets; well under 100-item / 4 MB limit):
   - `Update` `DONATION#<donationId>` / `META`:
     - `UpdateExpression`: `SET availableQuantity = availableQuantity - :qty, reservedQuantity = reservedQuantity + :qty, #ver = #ver + :one, updatedAt = :now`
     - `ConditionExpression`: `attribute_exists(PK) AND availableQuantity >= :qty`
   - `Put` `IDEM#<shelterId>#<idempotencyKey>` / `CLAIM` (when `idempotencyKey` provided):
     - `ConditionExpression`: `attribute_not_exists(PK)`
   - `Put` `CLAIM#<claimId>` / `META`:
     - `ConditionExpression`: `attribute_not_exists(PK)`
   - `Put` `DELIVERY#<deliveryId>` / `META`:
     - `ConditionExpression`: `attribute_not_exists(PK)`
   - `Update` `REQ#<requestId>` / `META`:
     - `UpdateExpression`: `SET remainingToCommit = remainingToCommit - :qty, committedQuantity = committedQuantity + :qty, claims = list_append(if_not_exists(claims, :empty), :claimSummary), deliveries = list_append(if_not_exists(deliveries, :empty), :deliverySummary), timeline = list_append(if_not_exists(timeline, :empty), :timelineEntry), #ver = #ver + :one, updatedAt = :now`
     - `ConditionExpression`: `attribute_exists(PK) AND remainingToCommit >= :qty`

   *Invariants & Counter Maintenance:*
   - `DONATION`: `availableQuantity + reservedQuantity + deliveredQuantity === quantity` (all `>= 0`). Initialized to `availableQuantity = quantity`, `reservedQuantity = 0`, `deliveredQuantity = 0`.
   - **Donation Inventory Lifecycle Table:**

     | Transition | `quantity` | `availableQuantity` | `reservedQuantity` | `deliveredQuantity` | Guard / Atomicity |
     |---|---|---|---|---|---|
     | Donation creation | `Q` | `Q` | `0` | `0` | `PutItem` with `attribute_not_exists(PK)` |
     | Stock reservation (`qty`) | — | `-qty` | `+qty` | — | `TransactWriteItems`; `availableQuantity >= :qty` |
     | Cancellation before pickup (`qty`) | — | `+qty` | `-qty` | — | `TransactWriteItems`; `CLAIM.#status = CONFIRMED`, `DELIVERY.#status = WAITING_VOLUNTEER`, `reservedQuantity >= :qty` |
     | Pickup | — | — | — | — | No inventory change (stock stays reserved in volunteer custody) |
     | Full delivery confirmation (`qty`) | — | — | `-qty` | `+qty` | `TransactWriteItems`; `CLAIM.#status = CONFIRMED` → `COMPLETED`, `DELIVERY.#status` guarded against duplicate completion, `reservedQuantity >= :qty` |
     | Partial delivery (`d` delivered of `qty`, `u = qty - d` undelivered) | — | — | `-d` (remains `u` while in custody/reassigned) | `+d` | Same as full delivery for `d`; `u` stays reserved until reassigned or physically returned |
     | Delivery failure / Return confirmed (`r` returned) | — | `+r` | `-r` | — | `TransactWriteItems`; only **after** Collection Point confirms return (`RETURNING_TO_COLLECTION_POINT` → `RETURNED_TO_COLLECTION_POINT`), `reservedQuantity >= :r` |
     | Donation quantity edit (`newQ`, unmatched & unreserved) | `newQ` | `newQ` | `0` | `0` | `UpdateItem`; `#ver = :expectedVersion AND #status = PENDING AND reservedQuantity = :zero AND deliveredQuantity = :zero` |

   - `SHELTER_REQUEST`: `receivedQuantity + committedQuantity + remainingToCommit === quantityRequired`. Initialized to `remainingToCommit = quantityRequired - receivedQuantity - committedQuantity` (equals `quantityRequired` on create when both start at `0`).
     - **Reserve (`reserveDonationStockAtomically`):** `committedQuantity += qty`, `remainingToCommit -= qty` (guarded by `remainingToCommit >= :qty`).
     - **Cancel before pickup (`cancelClaimAtomically`):** `committedQuantity -= qty`, `remainingToCommit += qty` (guarded by `committedQuantity >= :qty`).
     - **Deliver / Confirm receipt:** `committedQuantity -= deliveredQty`, `receivedQuantity += deliveredQty`, `remainingToCommit` unchanged (guarded by `committedQuantity >= :deliveredQty`). If a claim is only partially delivered and the remainder is released, `committedQuantity -= releasedQty`, `remainingToCommit += releasedQty`.
     - **Edit `quantityRequired` / `quantity`:** Compute `newRemainingToCommit = newQuantityRequired - receivedQuantity - committedQuantity` (or `newAvailable = newQuantity - reservedQuantity`) after a strongly consistent read, then update with `#ver = :expectedVersion AND :newRemaining >= :zero`.
   - **Optimistic Locking Scope:** `#ver = :expectedVersion` is required ONLY on **quantity-edit** updates (`DONATION.quantity`, `SHELTER_REQUEST.quantityRequired`). `reserveDonationStockAtomically` and `cancelClaimAtomically` rely on their own conditional quantity/status checks for concurrency safety and *increment* `#ver` solely to invalidate stale concurrent quantity edits.
   - **Idempotency Conflict Retrieval:** If `TransactWriteItems` fails with `TransactionCanceledException` (`ConditionalCheckFailed` on the `IDEM#` lock item), perform a strongly consistent `GetItem` on `IDEM#<shelterId>#<idempotencyKey>` to read `claimId` (or `requestId`), then `GetItem` on `CLAIM#<claimId>`/`META` (or `REQ#<requestId>`/`META`) and return `{ errorCode: 'DUPLICATE_CLAIM', claim }` (or existing request). No duplicate claim or delivery is ever created.

5. **Claim Cancellation Before Pickup (`cancelClaimAtomically`)** — 4 distinct items in `TransactWriteItems`:
   - `Update` `CLAIM#<claimId>` / `META`:
     - `UpdateExpression`: `SET #status = :cancelled, cancellationReason = :reason, updatedAt = :now`
     - `ConditionExpression`: `attribute_exists(PK) AND #status = :confirmed`
   - `Update` `DELIVERY#<deliveryId>` / `META`:
     - `UpdateExpression`: `SET #status = :cancelled, timeline = list_append(if_not_exists(timeline, :empty), :timelineEntry), updatedAt = :now`
     - `ConditionExpression`: `attribute_exists(PK) AND #status = :waiting`
   - `Update` `REQ#<requestId>` / `META`:
     - `UpdateExpression`: `SET committedQuantity = committedQuantity - :qty, remainingToCommit = remainingToCommit + :qty, #ver = #ver + :one, updatedAt = :now`
     - `ConditionExpression`: `attribute_exists(PK) AND committedQuantity >= :qty`
   - `Update` `DONATION#<donationId>` / `META`:
     - `UpdateExpression`: `SET reservedQuantity = reservedQuantity - :qty, availableQuantity = availableQuantity + :qty, #ver = #ver + :one, updatedAt = :now`
     - `ConditionExpression`: `attribute_exists(PK) AND reservedQuantity >= :qty`

   *Prevents:* negative `reservedQuantity`/`committedQuantity`, repeated cancellation, and cancellation after volunteer acceptance/pickup. Post-pickup shelter cancellation does **not** decrement `reservedQuantity`; physical custody stays held until reassigned or returned to Collection Point.

6. **Volunteer Task Acceptance (`acceptDeliveryTaskAtomically`)** — single conditional `UpdateItem`:
   - `UpdateExpression`: `SET volunteerId = :volId, volunteerName = :volName, #status = :nextStatus, acceptedAt = :now, #route = :route, originalRoute = if_not_exists(originalRoute, :route), timeline = list_append(if_not_exists(timeline, :empty), :timelineEntry), updatedAt = :now`
   - `ConditionExpression`: `attribute_exists(PK) AND attribute_not_exists(volunteerId) AND #status IN (:waiting, :pendingVolunteer)`
   - Conflict (`ConditionalCheckFailedException`) maps cleanly to `"Sorry, this task has already been accepted. Refresh to see other available deliveries."`

7. **Partial-Delivery Split & Reassignment Protocol (e.g., Claim 30 → Deliver 20 + Remain 10):**
   - **Step A — Atomic Partial Delivery (`TransactWriteItems`, 6 distinct items):**
     - `Update` original `CLAIM#<C1>`/`META`: `SET quantity = :deliveredQty (20), #status = :completed, updatedAt = :now` | Condition: `attribute_exists(PK) AND #status = :confirmed AND quantity = :origQty (30)`
     - `Update` original `DELIVERY#<D1>`/`META`: `SET quantity = :deliveredQty (20), #status = :delivered, updatedAt = :now` | Condition: `attribute_exists(PK) AND #status = :inTransit AND quantity = :origQty (30)`
     - `Put` child `CLAIM#<C2>`/`META`: `parentClaimId: C1`, `quantity: 10`, `status: CONFIRMED`, `deliveryId: D2`, `custodyStatus: HELD_BY_VOLUNTEER` (when picked up) | Condition: `attribute_not_exists(PK)`
     - `Put` child `DELIVERY#<D2>`/`META`: `parentDeliveryId: D1`, `claimId: C2`, `quantity: 10`. **Matches `deliveryManagement.service.js`:**
       - *Volunteer retains custody (`hasPickedUp = true`):* `volunteerId` & `volunteerName` preserved from `D1`, `status: REROUTE_PENDING`, `physicalCustodyStatus: HELD_BY_VOLUNTEER`. **Never** uses `WAITING_VOLUNTEER` or `PENDING_VOLUNTEER`, so `D2` is excluded from Discover Tasks (`GSI_StatusCreated`) and blocked by `attribute_not_exists(volunteerId)` in `acceptDeliveryTaskAtomically`.
       - *Not yet picked up (`hasPickedUp = false`):* `volunteerId` omitted (sparse GSI), `status: PENDING_VOLUNTEER`, `physicalCustodyStatus: AT_COLLECTION_POINT`. | Condition: `attribute_not_exists(PK)`
     - `Update` `DONATION#<donationId>`/`META`: `SET reservedQuantity = reservedQuantity - :deliveredQty (20), deliveredQuantity = deliveredQuantity + :deliveredQty (20), #ver = #ver + :one, updatedAt = :now` | Condition: `attribute_exists(PK) AND reservedQuantity >= :deliveredQty (20)` (`reservedQuantity` becomes `10`, `deliveredQuantity` becomes `20`, `availableQuantity` unchanged).
     - `Update` `REQ#<requestId>`/`META`: `SET committedQuantity = committedQuantity - :deliveredQty (20), receivedQuantity = receivedQuantity + :deliveredQty (20), #ver = #ver + :one, updatedAt = :now` | Condition: `attribute_exists(PK) AND committedQuantity >= :deliveredQty (20)`
     - *Optional idempotency lock:* `Put` `IDEM#<owner>#<key>`/`PARTIAL` with `attribute_not_exists(PK)` prevents duplicate split requests even across retries.
   - **Step B — Reassign Remaining 10 Units Without Increasing `reservedQuantity` (`TransactWriteItems`, 4 items):**
     - `Update` `CLAIM#<C2>`/`META`: update `shelterId`, `requestId` | Condition: `attribute_exists(PK) AND #status = :confirmed AND quantity = :remQty (10)`
     - `Update` `DELIVERY#<D2>`/`META`: update `shelterId`, `requestId`, `receivingLocation`, `route`, `#status`
     - `Update` old `REQ#<R1>`/`META`: `SET committedQuantity = committedQuantity - :remQty (10), remainingToCommit = remainingToCommit + :remQty (10)` | Condition: `committedQuantity >= :remQty (10)`
     - `Update` new `REQ#<R2>`/`META`: `SET committedQuantity = committedQuantity + :remQty (10), remainingToCommit = remainingToCommit - :remQty (10)` | Condition: `remainingToCommit >= :remQty (10)`
     - *Note:* `DONATION.reservedQuantity` is **NOT** modified (stays `10`).
   - **Step C — Cancel or Return Remaining 10 Units (Exactly-Once Inventory Release):**
     - Pre-pickup cancellation (`hasPickedUp = false`) uses `cancelClaimAtomically` on `C2`/`D2`.
     - Post-pickup return leaves `reservedQuantity = 10` until Collection Point confirms receipt, then runs a 4-item `TransactWriteItems`: `C2` (`CONFIRMED` → `CANCELLED`), `D2` (`RETURNING_TO_COLLECTION_POINT` → `RETURNED_TO_COLLECTION_POINT`, `physicalCustodyStatus: RETURNED_TO_COLLECTION_POINT`), linked `REQ` (`committedQuantity -= 10`, `remainingToCommit += 10`), and `DONATION` (`reservedQuantity -= 10`, `availableQuantity += 10`). Duplicate return confirmations fail on the `CLAIM`/`DELIVERY_TASK` status conditions.
   - **Step D — Verified Delivery Status & Custody Transitions (Matches `deliveryManagement.service.js` & `volunteer.service.js`):**
     - *Retained by original volunteer (alternative shelter):* `REROUTE_PENDING` (`HELD_BY_VOLUNTEER`, `volunteerId` set) → `REROUTED` → `IN_TRANSIT` → `DELIVERED`
     - *Reassigned to another volunteer:* Only after custody is back at Collection Point (`physicalCustodyStatus: AT_COLLECTION_POINT`, `volunteerId` omitted) → `PENDING_VOLUNTEER` → accepted via `acceptDeliveryTaskAtomically` → `VOLUNTEER_ASSIGNED` → `PICKED_UP` → `IN_TRANSIT` → `DELIVERED`
     - *Returned to Collection Point:* `REROUTE_PENDING` (`HELD_BY_VOLUNTEER`) → `RETURN_PENDING` → `RETURNING_TO_COLLECTION_POINT` → `RETURNED_TO_COLLECTION_POINT` (`physicalCustodyStatus: RETURNED_TO_COLLECTION_POINT`)

### 4.2 Embedded Summaries & Sparse Index Rules

- **Authoritative Source for Claims & Deliveries:** `frostcourier_claims_deliveries` is the **single source of truth**. Embedded `claims[]` and `deliveries[]` on `SHELTER_REQUEST` hold lightweight reference summaries (`claimId`/`deliveryId`, `quantity`, `status`, `createdAt`) appended atomically during `reserveDonationStockAtomically`. When returning full request details, status fields should be hydrated from `frostcourier_claims_deliveries` if mutated after creation.
- **Notification ID Uniqueness:** `notificationId` uses `crypto.randomUUID()` (UUID v4), which is globally unique across both `SHELTER_NOTIFICATION` and `VOLUNTEER_NOTIFICATION`.
- **Sparse Index Hygiene:** Attributes serving as sparse GSI keys (e.g., `volunteerId` on unassigned `DELIVERY_TASK`, `approvalStatus` on non-user items, `status`/`category` on non-donation items in `frostcourier_donations`) MUST be **omitted** (never set to `null`) so DynamoDB excludes irrelevant items cleanly.
- **Pagination:** All list queries should support DynamoDB `ExclusiveStartKey` / `LastEvaluatedKey` mapped cleanly to existing page/limit parameters where needed.

---

## 5. Seed/Reference Data & Migration Strategy

- **Seed Strategy:** `COLLECTION_POINTS`, `INITIAL_SHELTERS`, and `INITIAL_SHELTER_REQUIREMENTS` will be loaded idempotently into `frostcourier_reference` using `PutItem` with `attribute_not_exists(PK)`.
- **Schema Versioning:** Every item may carry an optional `schemaVersion` (N, default `1`). Breaking attribute changes require additive dual-read adapters and a new versioned schema document (`docs/dynamodb/schema-v2.md`).
- **Safety Guard on Test Reset Helpers:** `clearUsers()`, `clearDonations()`, `clearShelterData()`, and `clearVolunteerData()` MUST check `env.storageBackend === 'memory'` and refuse to run against non-local DynamoDB tables.
- **Preservation Guarantee:** `STORAGE_BACKEND=memory` remains the default. Existing in-memory repositories, controllers, routes, validators, and all 74 backend tests remain unchanged.

---

## 6. Known Risks & Limitations

1. **`locationHistory` and `timeline` growth:** Cap embedded `locationHistory` to the most recent 100 entries (and monitor `timeline` arrays on long-lived requests/deliveries) so items stay well below DynamoDB's 400 KB limit.
2. **`SIGNIN#EVENTS` hot partition:** Acceptable at hackathon scale; shard as `SIGNIN#<YYYY-MM-DD>` if write volume exceeds ~1,000 events/sec.
3. **Substring search (`findAllUsers({ search })`):** DynamoDB does not support native case-insensitive `LIKE '%term%'`; filter in-memory after querying `GSI_RoleCreated` (or add OpenSearch only if scale requires it).
4. **`findPickupsByDonorId` sorting:** `GSI_DonorCreated` sorts by `createdAt`, while `findPickupsByDonorId` returns pickups sorted by `scheduledPickupAt` (sort in app memory on the small per-donor result set).
5. **Verification document binaries:** Stay in `documentStorage.js` locally; Amazon S3 is the intended future store for binaries.
6. **WebSocket rooms:** `liveTrackingWs.js` keeps connection state in memory for single-instance deployment; multi-instance production requires API Gateway WebSockets or pub/sub.
