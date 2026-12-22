# Staging Security Test — Cross-Buyer Isolation

This procedure is for a **separate staging deployment only**. Never point the staging project at production spreadsheets or Drive folders.

## 1. Create isolated staging resources

Create copies of the five application spreadsheets and separate staging Drive folders. Use dedicated staging-only Buyer accounts. The staging Apps Script project must be separate from the production Apps Script project.

Seed the staging `Admin` sheet with at least:
- One Procurement row owned by Buyer A.
- One different Procurement row owned by Buyer B.
- Distinct `Procurement ID` and `No PR` values.
- `Owner Email` populated with the exact Buyer account email.
- `Assign PR Date` populated on Buyer B's row to enable the Smart Import ownership probe.

For the workspace-write probe, create a workspace record for Buyer B's Procurement. An optional DELETE probe requires a dedicated disposable Buyer B sentinel row that may safely be deleted in staging.

## 2. Apps Script staging Script Properties

Set these properties in the **staging Apps Script project only**:

| Property | Required value |
|---|---|
| `APP_ENV` | `STAGING` |
| `STAGING_DATASET_MARKER` | `MSW_EPROCUREMENT_STAGING_ONLY` |
| `AUTH_PEPPER` | A unique staging-only random secret |
| `STAGING_CORE_SPREADSHEET_ID` | Staging copy of Core database |
| `STAGING_OPERATION_SPREADSHEET_ID` | Staging copy of Operation database |
| `STAGING_ACTIVITY_SPREADSHEET_ID` | Staging copy of Activity database |
| `STAGING_SECURITY_SPREADSHEET_ID` | Staging copy containing Users |
| `STAGING_AGREEMENT_TRACKER_SPREADSHEET_ID` | Staging copy of Agreement Tracker |
| `STAGING_PROCUREMENT_ROOT_FOLDER_ID` | Staging Procurement root folder |
| `STAGING_MULTIPLE_EMAIL_TC_FOLDER_ID` | Staging Terms & Conditions folder |
| `STAGING_MASTER_TEMPLATE_FOLDER_ID` | Staging master-template folder |
| `STAGING_ITEM_REFERENCE_SPREADSHEET_ID` | Staging item-reference spreadsheet |

The backend forces role enforcement on in STAGING. Missing staging IDs, duplicate database IDs, the production default spreadsheet IDs, a missing marker, or a missing AUTH_PEPPER cause initialization to fail closed.

Do not configure the ordinary production ID properties in this staging project. Do not run `setupProductionSecurity()` in staging.

## 3. Deploy the staging Web App

1. Copy the branch's `backend/Code.gs` into a separate Apps Script project.
2. Set the Script Properties above.
3. Deploy as a Web App using the organization's approved access policy.
4. Use a dedicated staging deployment URL ending in `/exec`.
5. Confirm the deployment is connected only to staging spreadsheets and staging Drive folders.
6. Create/approve two active test users with role `BUYER` in the staging Users sheet.

The staging frontend is not required for this API-level test. The test runner sends authenticated POST requests directly to the staging Web App.

## 4. GitHub Actions environment

In GitHub, open **Settings → Environments → staging** and add these Environment secrets:

- `STAGING_WEB_APP_URL`
- `STAGING_BUYER_A_EMAIL`
- `STAGING_BUYER_A_PASSWORD`
- `STAGING_BUYER_B_EMAIL`
- `STAGING_BUYER_B_PASSWORD`
- `STAGING_BUYER_A_NO_PR`
- `STAGING_BUYER_B_NO_PR`

Optional secrets:
- `STAGING_BUYER_B_OVERDUE_NO_PR` — a Buyer B row that is currently overdue.
- `STAGING_BUYER_B_DELETE_SENTINEL_NO_PR` — a disposable Buyer B row reserved only for the delete-denial test.
- `STAGING_DELETE_SENTINEL_CONFIRMED` — must equal `YES_DELETE_TEST_SENTINEL` to enable that destructive staging-only probe.

Use environment protection/reviewer approval if the organization requires it. Never put passwords, tokens, spreadsheet IDs, or Drive IDs into source code or commit messages.

## 5. Run the test

From a trusted environment with the secrets available:

```bash
npm ci
npm run audit:staging
```

The test logs in as Buyer A and Buyer B, verifies each sees only its own Procurement rows, then attempts cross-Buyer workspace, rebid, document, folder, file-list, upload, edit, note-update, and Smart Import access. It also checks the Buyer-specific Overdue result.

EDIT and Note probes send a deliberately stale version. This means that if an ownership check were missing, the backend would return a version conflict before writing. The Smart Import probe uses the unchanged Buyer B fixture row, so a missing ownership guard is detected without changing business data.

The DELETE probe is disabled unless a dedicated disposable sentinel and explicit confirmation are both supplied.

## 6. Acceptance criteria

- Both test accounts authenticate and resolve to role BUYER.
- Buyer A sees the Buyer A fixture but not Buyer B's fixture, and vice versa.
- All cross-Buyer reads and writes are rejected by backend authorization.
- No cross-Buyer document/file metadata is returned.
- The staging test finishes without changing either Buyer's business data.
- The test output reports `STAGING CROSS-BUYER SECURITY E2E PASSED`.

A successful automated test is evidence for the tested staging fixtures and routes only. It is not a guarantee that every production configuration, user record, legacy row, or Drive permission is correct.
