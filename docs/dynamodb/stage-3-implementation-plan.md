# FrostCourier — Stage 3A: DynamoDB Repository Adapter Implementation Plan

- **Status:** `PLAN READY — AWAITING APPROVAL`
- **Authoritative Schema:** [final-schema.md](file:///C:/Users/user/FrostCourier/docs/dynamodb/final-schema.md) (Version 1.5 — VALIDATED AND FROZEN)
- **AWS Account / Region:** `690008416201` / `ap-southeast-2`
- **Existing Tables:** All 7 tables & 12 GSIs verified `ACTIVE`, `PAY_PER_REQUEST`, `ITEM_COUNT=0`
- **Default Mode:** `STORAGE_BACKEND=memory` (all 74 existing tests remain untouched)
- **Scope:** Planning only. Zero code files, dependencies, or AWS resources modified in Stage 3A.

---

## 1. Architecture & Selection Strategy (`STORAGE_BACKEND`)

Preserve all 4 existing repository entry files as **thin dispatch modules** that keep every existing export name, constant (`DONATION_STATUSES`, `COLLECTION_POINTS`, `SHELTER_REQUEST_STATUSES`, etc.), parameter signature, and return shape identical:

```text
backend/src/repositories/
  user.repository.js              -> dispatches to memory or dynamodb/user.dynamodb.repository.js
  donation.repository.js          -> dispatches to memory or dynamodb/donation.dynamodb.repository.js
  shelter.repository.js           -> dispatches to memory or dynamodb/shelter.dynamodb.repository.js
  volunteer.repository.js         -> dispatches to memory or dynamodb/volunteer.dynamodb.repository.js
  dynamodb/
    itemHelpers.js                -> stripKeys(), isConditionalCheckFailed(), mapTxnCancelReasons()
    user.dynamodb.repository.js
    donation.dynamodb.repository.js
    shelter.dynamodb.repository.js
    volunteer.dynamodb.repository.js
    seedReference.js              -> idempotent reference-data seeder (explicit opt-in only)
```

- **Dispatch rule:** When `env.isDynamoDbEnabled` is `true` (`STORAGE_BACKEND=dynamodb`), route calls to the corresponding `dynamodb/*.dynamodb.repository.js` adapter. Otherwise, run the existing in-memory code unchanged.
- **Configuration (already present in [env.js](file:///C:/Users/user/FrostCourier/backend/src/config/env.js)):** `STORAGE_BACKEND` (`'memory'`), `AWS_REGION` (`'ap-southeast-2'`), `DYNAMODB_TABLE_PREFIX` (`'frostcourier_'`), `DYNAMODB_ENDPOINT` (`''`).
- **Shared Client (already present in [dynamodb.js](file:///C:/Users/user/FrostCourier/backend/src/config/dynamodb.js)):** `getDynamoDbDocumentClient()`, `getTableName(suffix)`. Lazily instantiated; zero credentials required when `STORAGE_BACKEND=memory`.
- **Test Reset Safety:** `clearUsers()`, `clearDonations()`, `clearShelterData()`, and `clearVolunteerData()` MUST throw an explicit error if invoked while `STORAGE_BACKEND=dynamodb` unless targeting a local `DYNAMODB_ENDPOINT`. All 17 test suites calling `clear*` continue to run in `memory` mode untouched.

---

## 2. Complete Repository Function → DynamoDB Mapping

### 2.1 `user.repository.js` → `frostcourier_users`

| Exported Function | Async | PK / SK or GSI | DynamoDB Op | Notes / Atomicity |
|---|---|---|---|---|
| `createUser(data)` | Yes | `USER#<userId>/PROFILE` + `EMAIL#<email>/UNIQUE` | `TransactWriteCommand` (2 Puts) | `attribute_not_exists(PK)` on both items; duplicate email → conflict |
| `findUserByEmail(email)` | Yes | `EMAIL#<email>/UNIQUE` → `USER#<userId>/PROFILE` | `GetCommand` (×2, `ConsistentRead: true`) | Returns `null` if missing |
| `findUserById(userId)` | Yes | `USER#<userId>/PROFILE` | `GetCommand` (`ConsistentRead: true`) | Used by auth/role middleware & all modules |
| `findAllUsers(filters)` | Yes | `GSI_RoleCreated` (per role) or `GSI_ApprovalCreated` | `QueryCommand` (+ pagination) | Merge-sort newest first; `search` substring filtered in memory |
| `updateUserById(userId, updates)` | Yes | `USER#<userId>/PROFILE` | `UpdateCommand` | Preserves immutable `userId`, `role`; updates `updatedAt` |
| `updateUserAdminFields(userId, updates, opts)` | Yes | `USER#<userId>/PROFILE` | `UpdateCommand` | Whitelist keys; optional conditional `approvalStatus = 'PENDING'` for approve/reject (`409` on conflict) |
| `recordSignInEvent(event)` | Yes | `SIGNIN#EVENTS / <ts>#<eventId>` | `PutCommand` | Never stores passwords, hashes, or JWTs |
| `findRecentSignInEvents({ limit })` | Yes | `SIGNIN#EVENTS` | `QueryCommand` (`ScanIndexForward: false`, `Limit`) | Newest first |
| `createAuditLog(entry)` | Yes | `AUDIT#<targetUserId> / <ts>#<auditId>` | `PutCommand` | Immutable append-only |
| `findAuditLogs({ targetUserId, limit })` | Yes | `AUDIT#<targetUserId>` | `QueryCommand` (`ScanIndexForward: false`, `Limit`) | **See §6 mismatch note** when `targetUserId` is omitted |
| `clearUsers()` | Yes | — | Guarded | **Memory-only** (throws on live AWS) |

### 2.2 `donation.repository.js` → `frostcourier_donations` & `frostcourier_reference`

*(All exported constants `DONATION_STATUSES`, `MATCH_STATUSES`, `PICKUP_STATUSES`, `DONATION_METHOD`, `COLLECTION_POINTS`, `DEFAULT_COLLECTION_POINT`, `MOCK_VOLUNTEERS` remain re-exported identically.)*

| Exported Function | Table | PK / SK or GSI | DynamoDB Op | Notes |
|---|---|---|---|---|
| `findAllCollectionPoints()` | `reference` | `CP#*` | **See §6** (small static catalog) | Query via `seedReference` constants or `Scan` of tiny catalog (4 items) |
| `findCollectionPointById(id)` | `reference` | `CP#<id>/META` | `GetCommand` | Direct lookup |
| `findAllShelters()` | `reference` | `SHELTER#*` | **See §6** (10 seeded items) | Direct constant or tiny `reference` lookup |
| `findShelterById(shelterId)` | `reference` | `SHELTER#<shelterId>/META` | `GetCommand` | Direct lookup |
| `findAllShelterRequirements(filters)` | `reference` | `GSI_CategoryStatus` (when `category` set) | `QueryCommand` | **See §6** when neither `category` nor `shelterId` is given |
| `findOpenShelterRequirements({ category })` | `reference` | `GSI_CategoryStatus` (`category`, `status = 'OPEN'`) | `QueryCommand` | Matches frozen schema directly |
| `updateShelterRequirementById(id, updates)` | `reference` | `REQ#<id>/META` | `UpdateCommand` | Updates `fulfilledQuantity` / `status` |
| `createSavedAddress(data)` | `donations` | `DONOR#<donorId>/ADDR#<addressId>` | `PutCommand` / `TransactWriteCommand` | Unset previous `isDefault` atomically when `isDefault: true` |
| `findSavedAddressesByDonorId(donorId)` | `donations` | `DONOR#<donorId>` + `begins_with(SK, 'ADDR#')` | `QueryCommand` | Sort `isDefault` first, then `createdAt` desc |
| `findSavedAddressById(addressId)` | `donations` | — | **See §6 mismatch note** | Needs `donorId` or GSI; currently accepts `addressId` only |
| `updateSavedAddressById(addressId, updates)` | `donations` | `DONOR#<donorId>/ADDR#<addressId>` | `UpdateCommand` / `TransactWriteCommand` | Depends on resolving `donorId` |
| `deleteSavedAddressById(addressId)` | `donations` | `DONOR#<donorId>/ADDR#<addressId>` | `DeleteCommand` | Depends on resolving `donorId` |
| `createDonation(data)` | `donations` | `DONATION#<id>/META` | `PutCommand` | Initializes `reservedQuantity: 0`, `availableQuantity: quantity`, `deliveredQuantity: 0`, `version: 1` |
| `findAllDonations({ status, category })` | `donations` | `GSI_StatusCategory` | `QueryCommand` (per status when unfiltered) | Parallel queries across the 6 statuses → merge-sort desc |
| `findDonationsByDonorId(donorId, { status })` | `donations` | `GSI_DonorCreated` (`entityType = 'DONATION'`) | `QueryCommand` | Optional status filter |
| `findDonationById(donationId)` | `donations` | `DONATION#<id>/META` | `GetCommand` (`ConsistentRead: true`) | Direct lookup |
| `updateDonationById(donationId, updates)` | `donations` | `DONATION#<id>/META` | `UpdateCommand` | Quantity edits require `#ver = :expectedVersion AND reservedQuantity = 0 AND deliveredQuantity = 0` |
| `findCompletedDonationsCountByShelter()` | `donations` | `GSI_StatusCategory` (`status = 'COMPLETED'`) | `QueryCommand` | Aggregate counts by `matchedShelterId` |
| `createMatchingActivity(data)` | `donations` | `DONATION#<id>/MATCH#<ts>#<actId>` | `PutCommand` | Includes `donorId`, `createdAt` for `GSI_DonorCreated` |
| `findAllMatchingActivities(filters)` | `donations` | `DONATION#` | **See §6** (Admin dashboard aggregate) | Prefer scoping by `donorId` / `status` where possible |
| `findMatchingActivitiesByDonorId(donorId, f)` | `donations` | `GSI_DonorCreated` (`entityType = 'MATCHING_ACTIVITY'`) | `QueryCommand` | Direct GSI match |
| `findMatchingActivityById(activityId)` | `donations` | — | **See §6** | Accepts `activityId` only |
| `createPickupRecord(data)` | `donations` | `DONATION#<id>/PICKUP#<pickupId>` | `PutCommand` | Includes `donorId`, `createdAt` for `GSI_DonorCreated` |
| `findAllPickups({ status })` | `donations` | — | **See §6** | Admin aggregate across donors |
| `findPickupsByDonorId(donorId, opts)` | `donations` | `GSI_DonorCreated` (`entityType = 'PICKUP'`) | `QueryCommand` | Sort by `scheduledPickupAt` asc in memory |
| `findPickupById(pickupId)` | `donations` | — | **See §6** | Accepts `pickupId` only |
| `updatePickupById(pickupId, updates)` | `donations` | `DONATION#<id>/PICKUP#<pickupId>` | `UpdateCommand` | Needs `donationId` from prior lookup |
| `clearDonations()` | — | — | Guarded | **Memory-only** |

### 2.3 `shelter.repository.js` → `frostcourier_shelter_requests`, `frostcourier_claims_deliveries`, `frostcourier_notifications`

| Exported Function | Table | PK / SK or GSI | DynamoDB Op | Notes / Atomicity |
|---|---|---|---|---|
| `createShelterRequestRecord(data)` | `shelter_requests` | `REQ#<id>/META` (+ `IDEM#<shelterId>#<key>/REQ`) | `TransactWriteCommand` | Initializes `remainingToCommit = quantityRequired`, `version: 1` |
| `findShelterRequestById(requestId)` | `shelter_requests` | `REQ#<id>/META` | `GetCommand` (`ConsistentRead: true`) | Direct lookup |
| `findShelterRequestByIdempotencyKey(sId, key)` | `shelter_requests` | `IDEM#<sId>#<key>/REQ` → `REQ#<id>/META` | `GetCommand` (×2, strong) | Matches v1.5 idempotency retrieval |
| `findShelterRequestsByShelterId(shelterId)` | `shelter_requests` | `GSI_ShelterCreated` | `QueryCommand` | Direct GSI match |
| `findAllShelterRequests()` | `shelter_requests` | `GSI_StatusPriority` (per status) | `QueryCommand` | Parallel queries across 5 statuses |
| `updateShelterRequestRecord(requestId, updates)` | `shelter_requests` | `REQ#<id>/META` | `UpdateCommand` | Quantity edits require `#ver = :expectedVersion` |
| `getReservedQuantityByDonationId(donationId)` | `donations` | `DONATION#<id>/META` | `GetCommand` (`ConsistentRead: true`) | Reads atomic `reservedQuantity` directly (no claim scan!) |
| `getReservedQuantitiesMap()` | `donations` | `GSI_StatusCategory` | `QueryCommand` | Builds `Map<donationId, reservedQuantity>` |
| `reserveDonationStockAtomically(params)` | `donations` + `shelter_requests` + `claims_deliveries` | 5 distinct items | `TransactWriteCommand` | Exact v1.5 §4.1.4 expressions |
| `cancelClaimAtomically(params)` | `donations` + `shelter_requests` + `claims_deliveries` | 4 distinct items | `TransactWriteCommand` | Exact v1.5 §4.1.5 expressions |
| `findClaimsByShelterId(shelterId, { status })` | `claims_deliveries` | `GSI_ShelterCreated` (`entityType = 'CLAIM'`) | `QueryCommand` | Direct GSI match |
| `findClaimById(claimId)` | `claims_deliveries` | `CLAIM#<id>/META` | `GetCommand` (`ConsistentRead: true`) | Direct lookup |
| `updateClaimRecord(claimId, updates)` | `claims_deliveries` | `CLAIM#<id>/META` | `UpdateCommand` | Used by `deliveryManagement.service.js` |
| `findDeliveryTaskById(deliveryId)` | `claims_deliveries` | `DELIVERY#<id>/META` | `GetCommand` (`ConsistentRead: true`) | Direct lookup |
| `findDeliveryTasksByShelterId(shelterId)` | `claims_deliveries` | `GSI_ShelterCreated` (`entityType = 'DELIVERY_TASK'`) | `QueryCommand` | Direct GSI match |
| `findAllDeliveryTasks()` | `claims_deliveries` | `GSI_StatusCreated` (per active/open status) | `QueryCommand` | Volunteer Discover Tasks queries `WAITING_VOLUNTEER` / `PENDING_VOLUNTEER` |
| `acceptDeliveryTaskAtomically(params)` | `claims_deliveries` | `DELIVERY#<id>/META` | `UpdateCommand` | Conditional `attribute_not_exists(volunteerId) AND #status IN (...)` |
| `createDeliveryTaskRecord(taskData)` | `claims_deliveries` | `DELIVERY#<id>/META` | `PutCommand` | Used for partial-delivery child tasks (v1.5 §4.1.7) |
| `updateDeliveryTaskRecord(deliveryId, updates)` | `claims_deliveries` | `DELIVERY#<id>/META` | `UpdateCommand` | Cap `locationHistory` to last 100 entries |
| `createShelterNotification(data)` | `notifications` | `SHELTER#<sId>/NOTIF#<ts>#<nId>` | `PutCommand` | Sets `notificationId` + `entityType` for sparse GSI |
| `findNotificationsByShelterId(sId, filters)` | `notifications` | `SHELTER#<sId>` + `begins_with(SK, 'NOTIF#')` | `QueryCommand` (`ScanIndexForward: false`) | Direct base-table query |
| `findNotificationById(notificationId)` | `notifications` | `GSI_NotificationId` | `QueryCommand` | Direct sparse-GSI lookup |
| `markNotificationRead(notificationId)` | `notifications` | `GSI_NotificationId` → base `UpdateCommand` | `QueryCommand` + `UpdateCommand` | Strong |
| `markAllNotificationsReadForShelter(sId)` | `notifications` | `SHELTER#<sId>/NOTIF#` | `QueryCommand` + batch `UpdateCommand` | Updates unread items only |
| `createReceivingLocation(data)` | `shelter_requests` | `SHELTER#<sId>/LOC#<locId>` | `PutCommand` / `TransactWriteCommand` | Unset previous `isDefault` atomically |
| `findReceivingLocationsByShelterId(sId)` | `shelter_requests` | `SHELTER#<sId>` + `begins_with(SK, 'LOC#')` | `QueryCommand` | Sort `isDefault` first |
| `findReceivingLocationById(locationId)` | `shelter_requests` | — | **See §6** | Accepts `locationId` only |
| `updateReceivingLocationById(locId, updates)` | `shelter_requests` | `SHELTER#<sId>/LOC#<locId>` | `UpdateCommand` | Needs `shelterId` |
| `findShelterPreferences(sId)` | `shelter_requests` | `SHELTER#<sId>/PREFS` | `GetCommand` | Returns defaults if missing |
| `upsertShelterPreferences(sId, updates)` | `shelter_requests` | `SHELTER#<sId>/PREFS` | `PutCommand` | Merges with existing defaults |
| `clearShelterData()` | — | — | Guarded | **Memory-only** |

### 2.4 `volunteer.repository.js` → `frostcourier_volunteer_settings` & `frostcourier_notifications`

| Exported Function | Table | PK / SK or GSI | DynamoDB Op | Notes |
|---|---|---|---|---|
| `findVolunteerSettings(volunteerId)` | `volunteer_settings` | `VOLUNTEER#<id>/SETTINGS` | `GetCommand` | Returns cloned `DEFAULT_SETTINGS` if absent |
| `upsertVolunteerSettings(volunteerId, updates)` | `volunteer_settings` | `VOLUNTEER#<id>/SETTINGS` | `PutCommand` | Merges existing + defaults |
| `createVolunteerEvent(data)` | `notifications` | `VOLUNTEER#<id>/EVENT#<ts>#<eId>` | `PutCommand` | Append-only |
| `findVolunteerEventsByVolunteerId(vId, { limit })` | `notifications` | `VOLUNTEER#<id>` + `begins_with(SK, 'EVENT#')` | `QueryCommand` (`ScanIndexForward: false`, `Limit`) | Direct base-table query |
| `createVolunteerNotification(data)` | `notifications` | `VOLUNTEER#<id>/NOTIF#<ts>#<nId>` | `PutCommand` | Populates sparse `GSI_NotificationId` |
| `findVolunteerNotificationsById(vId, filters)` | `notifications` | `VOLUNTEER#<id>` + `begins_with(SK, 'NOTIF#')` | `QueryCommand` (`ScanIndexForward: false`) | Direct base-table query |
| `findVolunteerNotificationById(nId)` | `notifications` | `GSI_NotificationId` | `QueryCommand` | Direct sparse-GSI lookup |
| `markVolunteerNotificationReadById(nId)` | `notifications` | `GSI_NotificationId` → base `UpdateCommand` | `QueryCommand` + `UpdateCommand` | Strong |
| `markAllVolunteerNotificationsReadById(vId)` | `notifications` | `VOLUNTEER#<id>/NOTIF#` | `QueryCommand` + batch `UpdateCommand` | Unread items only |
| `clearVolunteerData()` | — | — | Guarded | **Memory-only** |

---

## 3. Shared-Record & Cross-Module Dependencies

- **`user.repository.js`** is shared by `auth`, `admin`, `donor`, `shelter`, `volunteer`, and `deliveryManagement`.
- **`donation.repository.js`** is shared by `donor`, `admin`, and `shelter` (discovery + stock reservation).
- **`shelter.repository.js`** (`deliveryTasks`) is shared by `shelter`, `volunteer`, `deliveryManagement`, and `admin`.
- **No module should ever access another module's DynamoDB table directly** — all cross-module reads/writes stay behind the existing 4 repository interfaces.

---

## 4. Seed / Reference Data Strategy

- Provide `src/repositories/dynamodb/seedReference.js` with an explicit CLI/script entry point (never auto-run on server boot in production).
- Seeds `COLLECTION_POINTS`, `INITIAL_SHELTERS`, and `INITIAL_SHELTER_REQUIREMENTS` into `frostcourier_reference` using idempotent `PutCommand` with `ConditionExpression: attribute_not_exists(PK)`.
- Never overwrites existing reference items.

---

## 5. Implementation Sequence (Stage 3B+)

1. **Stage 3B — Shared helpers + `user.dynamodb.repository.js`** (Auth + Admin; test `createUser` uniqueness, approval `409`, sign-in events, audit logs).
2. **Stage 3C — `donation.dynamodb.repository.js` + `seedReference.js`** (Donor + Public + Matching/Pickup; test atomic `availableQuantity`/`reservedQuantity`/`deliveredQuantity`).
3. **Stage 3D — `shelter.dynamodb.repository.js`** (Requests, idempotency, 5-item `reserveDonationStockAtomically`, 4-item `cancelClaimAtomically`, notifications, locations, prefs).
4. **Stage 3E — `volunteer.dynamodb.repository.js`** (Settings, events, notifications, `acceptDeliveryTaskAtomically`, partial-delivery split `30 -> 20 + 10` per v1.5 §4.1.7).
5. **Stage 3F — End-to-end integration verification** with `STORAGE_BACKEND=dynamodb` against real AWS tables (using isolated test IDs / cleanup) + full `npm test` regression in `STORAGE_BACKEND=memory`.

---

## 6. Unresolved Schema Mismatches & Risks (No Extra Tables/GSIs Added Yet)

The following existing helper signatures take only a child `id` without its parent partition key (`donorId`, `shelterId`, `donationId`, or `targetUserId`). **Do not create extra GSIs until decided:**

| Existing Function | Missing Parent Key | Options Before Stage 3C/3D |
|---|---|---|
| `findSavedAddressById` / `updateSavedAddressById` / `deleteSavedAddressById` | `donorId` | (a) Pass optional `donorId` from `donor.service.js` (caller already has `req.user.userId`!), **preferred**, zero new GSIs; or (b) add `GSI_AddressId`. |
| `findReceivingLocationById` / `updateReceivingLocationById` | `shelterId` | (a) Pass optional `shelterId` from `shelter.service.js` (caller already has `req.user.userId`!), **preferred**; or (b) add `GSI_LocationId`. |
| `findMatchingActivityById` / `findPickupById` / `updatePickupById` | `donationId` / `donorId` | (a) Pass optional `donorId` from `donor.service.js` and query `GSI_DonorCreated`, **preferred**; or (b) add lookup GSI. |
| `findAuditLogs()` (when `targetUserId` omitted) | `targetUserId` | Currently Admin UI always passes `targetUserId` or queries recent logs; if global audit listing is needed later, add a small `AUDIT#ALL` projection or GSI. |
| `findAllCollectionPoints()` / `findAllShelters()` | Static reference catalog | Serve from `frostcourier_reference` via bounded `Scan` (4–10 items total) or cache with TTL in memory. |
| `findAllMatchingActivities()` / `findAllPickups()` | Admin overview | Bounded `Scan` with `FilterExpression` on `entityType` for hackathon scale, or dedicated `GSI_EntityCreated` if volume grows. |

---

## 7. Testing & Rollback Strategy

- **Regression guarantee:** All 74 existing tests run in `STORAGE_BACKEND=memory` and must continue passing 74/74 after every Stage 3 sub-stage.
- **DynamoDB verification:** Add opt-in integration tests (e.g., `tests/dynamodb/*.test.js` skipped unless `RUN_DYNAMODB_TESTS=1`) that clean up only the UUID-prefixed items they create — never calling `clear*` on AWS tables.
- **Instant rollback:** Setting `STORAGE_BACKEND=memory` (or unsetting the env var) immediately reverts the entire backend to the untouched in-memory repositories with zero code rollback required.
