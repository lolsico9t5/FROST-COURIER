# FrostCourier Backend

Node.js / Express 5 backend (ES Modules) for the Volunteer, Donor, Shelter & Admin donation management platform.

## Architecture

Layered modular design under `src/`:
- `config/` — `env.js` (Zod-validated env config), `dynamodb.js` (lazy AWS SDK v3 `DynamoDBDocumentClient`)
- `routes/` — `public`, `auth`, `donor`, `shelter`, `volunteer`, `admin`
- `controllers/` — HTTP request/response handling
- `services/` — business rules, RBAC, workflows (`deliveryManagement.service.js` shared across roles)
- `repositories/` — thin dispatch wrappers (`user`, `donation`, `shelter`, `volunteer`) defaulting to in-memory; delegates to `repositories/dynamodb/*.dynamodb.repository.js` when `STORAGE_BACKEND=dynamodb`
- `middleware/` — JWT auth, role authorization, centralized error handler
- `validators/` — Zod request schemas
- `utils/` — `generateToken.js`, `apiResponse.js`, `documentStorage.js`, `routeService.js`, `liveTrackingWs.js`

## DynamoDB Schema (Frozen Version 1.5)

Full spec: [docs/dynamodb/final-schema.md](../docs/dynamodb/final-schema.md).  
All 7 tables use `PK` (`S`), `SK` (`S`), and `PAY_PER_REQUEST`:

| Table | GSIs (`Projection: ALL`) |
|---|---|
| `frostcourier_users` | `GSI_RoleCreated`, `GSI_ApprovalCreated` |
| `frostcourier_donations` | `GSI_DonorCreated`, `GSI_StatusCategory` |
| `frostcourier_reference` | `GSI_CategoryStatus` |
| `frostcourier_shelter_requests` | `GSI_ShelterCreated`, `GSI_StatusPriority` |
| `frostcourier_claims_deliveries` | `GSI_ShelterCreated`, `GSI_VolunteerStatus` (sparse), `GSI_StatusCreated`, `GSI_DonationId` |
| `frostcourier_notifications` | `GSI_NotificationId` (sparse) |
| `frostcourier_volunteer_settings` | None |

## Environment Variables

| Variable | Default | Purpose |
|---|---|---|
| `NODE_ENV` | `development` | `development`, `test`, or `production` |
| `PORT` | `5000` | HTTP & WebSocket port |
| `CORS_ORIGIN` | `*` | Allowed CORS origin |
| `JWT_SECRET` | *(required)* | JWT signing secret |
| `JWT_EXPIRES_IN` | `1d` | JWT expiry |
| `STORAGE_BACKEND` | `memory` | `memory` (default) or `dynamodb` |
| `AWS_REGION` | `ap-southeast-2` | AWS region |
| `DYNAMODB_TABLE_PREFIX` | `frostcourier_` | Table name prefix |
| `DYNAMODB_ENDPOINT` | `""` | Set `http://127.0.0.1:8000` for DynamoDB Local |
| `OPENROUTESERVICE_API_KEY` | `""` | Optional live routing key (fallback used if unset) |
| `OPENROUTESERVICE_TIMEOUT_MS` | `5000` | Routing request timeout |
| `DEV_ADMIN_EMAIL` / `DEV_ADMIN_PASSWORD` / `DEV_ADMIN_NAME` | `""` | Optional development-only admin seed |

## Startup Commands

### Start DynamoDB Local (Docker)
```powershell
docker run -d --name frostcourier-dynamodb-local -p 8000:8000 amazon/dynamodb-local
```

### Start Backend (Memory Mode — Default)
```powershell
npm run dev
```

### Start Backend (DynamoDB Local Mode)
```powershell
$env:STORAGE_BACKEND = "dynamodb"
$env:DYNAMODB_ENDPOINT = "http://127.0.0.1:8000"
$env:AWS_REGION = "ap-southeast-2"
$env:AWS_ACCESS_KEY_ID = "local"
$env:AWS_SECRET_ACCESS_KEY = "local"
npm run dev
```

### Seed Canonical Reference Data (Explicit, Idempotent)
```powershell
node src/repositories/dynamodb/seedReference.js
```

## Test Commands

- **Regular suite (memory mode + mock DynamoDB adapters):**
  ```powershell
  npm test
  ```
- **Real DynamoDB Local integration & HTTP runtime E2E:**
  ```powershell
  $env:STORAGE_BACKEND = "dynamodb"
  $env:DYNAMODB_ENDPOINT = "http://127.0.0.1:8000"
  $env:AWS_REGION = "ap-southeast-2"
  $env:AWS_ACCESS_KEY_ID = "local"
  $env:AWS_SECRET_ACCESS_KEY = "local"
  $env:RUN_DYNAMODB_LOCAL_TESTS = "1"
  node --test tests/dynamodbLocalIntegration.test.js tests/dynamodbLocalRuntime.test.js
  ```

## Known Limitations (DynamoDB Mode, Frozen v1.5)

- `GET /api/admin/dashboard` returns `501` (`MATCHING_ACTIVITY_GLOBAL_QUERY_UNSUPPORTED`) because `frostcourier_donations` has no global GSI across `MATCHING_ACTIVITY` / `PICKUP` items (no silent table scan).
- `GET /api/donor/shelters` without `?category=` and `GET /api/donor/shelters/:shelterId` return `501` (`SHELTER_REQUIREMENTS_CATEGORY_REQUIRED`); with `?category=` it queries `GSI_CategoryStatus` directly.
- `GET /api/admin/audit-logs` without `targetUserId` returns `501` (`AUDIT_LOG_GLOBAL_QUERY_UNSUPPORTED`).
- Verification document binaries stay in local `documentStorage.js` (future S3); only metadata is stored in DynamoDB.
- WebSocket live-tracking rooms remain ephemeral per process.
