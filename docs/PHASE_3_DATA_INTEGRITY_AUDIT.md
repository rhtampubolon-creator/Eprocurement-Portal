# Phase 3 — Data Integrity & Transaction Reliability

**Repository:** `rhtampubolon-creator/Eprocurement-Portal`  
**Branch:** `feature/phase-1-security`  
**Pull Request:** #59 — Draft / not merged  
**Production:** No production deployment or production spreadsheet mutation was performed.  
**Approach:** Source-code hardening plus automated regression tests in GitHub Actions.

## 1. Objectives

Make concurrent updates safe, prevent stale writes, avoid duplicate business records, and reduce the risk of partially written Google Sheets data while preserving existing application workflows.

## 2. Changes implemented

| Area | Change | Expected effect |
|---|---|---|
| Procurement EDIT | Require the current row `Version`; reject missing, invalid, or stale tokens. | Prevent stale forms from overwriting newer edits. |
| Procurement DELETE | Require the current row `Version` and verify ownership before deleting. | Prevent stale delete requests. |
| Procurement Note | Require the current row `Version`; write Note, Version, Updated At, and Updated By in one row write. | Avoid partial multi-cell Note updates. |
| Legacy Procurement data | Backfill missing/invalid row versions to Version 1 during metadata migration. | Existing records can participate in optimistic concurrency. |
| Workspace | Require Version 0 for create and the current Version for update; reject ambiguous duplicate workspace keys. | Prevent stale saves and ambiguous record updates. |
| Extended Rebid | Add/migrate a Version column, return it on read, require it on save, and reject duplicate request keys. | Protect repeated and concurrent rebid updates. |
| Full-sheet replacement | Require an explicit expected Revision for Procurement, Contract, Agreement Tracker, and Company replacement. | A missing revision is no longer treated as a wildcard. |
| Company CRUD | Increment the Company sheet revision on ADD, EDIT, and DELETE; require a non-empty unique No Company key and reject ambiguous edit/delete targets. | Prevent duplicate identities and wrong-row changes. |
| Agreement Tracker CRUD | Resolve Work Order keys uniquely for ADD/upsert, EDIT, and DELETE; reject ambiguous duplicates. | Prevent an operation from silently updating or deleting the first matching duplicate record. |
| Smart Import | Require ClientMutationId, bind its cache receipt to a deterministic payload fingerprint, reject ID reuse with a different payload, and reject duplicate existing No PR/year keys. | Safer retries and clearer duplicate detection. |
| Procurement identity | Generate Procurement IDs on the server and check No PR/year and ID uniqueness. | Reduce duplicate or client-supplied identifiers. |
| Full-sheet writes | Write the replacement matrix before clearing trailing data; retain a snapshot and restore it if a write/clear fails. | Reduce destructive partial replacement. |
| Workspace chunk writes | Snapshot the prior record and restore it if a chunk write or verification fails. | Avoid leaving a partially written workspace. |
| Buyer All Clear | Snapshot targeted rows and restore them if clearing fails; advance revision before mutation. | Reduce risk of partial deletion and stale-client writes. |
| Consistent reads | Serialize sheet/workspace/document reads with the same ScriptLock used by mutations. | Prevent reads from observing intermediate multi-step writes. |
| Metadata migrations | Advance sheet revision when identifier, date, or row-version migrations change data. | Invalidate stale snapshots after backend migrations. |

## 3. Concurrency model

- `LockService.getScriptLock()` serializes backend mutation requests.
- Row-level updates use optimistic concurrency through `Version`.
- Full-sheet replacements use compare-and-swap through `expectedRevision`.
- New Workspace and Extended Rebid records use Version 0; persisted records begin at Version 1.
- Reads of the protected sheets and workspaces acquire the same script lock before returning a snapshot.
- A conflict is returned rather than silently overwriting a newer record.

## 4. Automated validation

Latest completed validation: **GitHub Actions — Phase 1 Security Regression**, push run #171 / PR run #172.

| Validation | Result |
|---|---|
| Apps Script syntax | PASS |
| Project validation | PASS — 28 JavaScript files, 14 HTML files, 79 total files |
| Security audit | PASS — 59 checks |
| Backend hardening regression | PASS |
| Session stability audit | PASS — 13 checks |
| Mobile/role audit | PASS — 21 checks |
| Optional live staging cross-Buyer test | SKIPPED — staging secrets/environment are not configured |

The backend hardening regression covers expected Version/Revision behavior, stale deletes, read-lock acquisition/release, safe replacement rollback, Smart Import fingerprinting, unique Procurement identifiers, duplicate business keys, Company and Agreement key integrity, and legacy Version backfill.

## 5. Remaining risks and follow-up work

1. **Google Sheets is not a transactional database.** Single-range writes and rollback snapshots reduce partial-write risk, but a failed rollback or a multi-sheet operation can still require manual recovery.
2. **Manual spreadsheet edits do not automatically advance ScriptProperties revisions.** A read-only Super Admin direct-edit access preflight has now been added to inventory the five database files, active Super Admin roster, file owners, editors/viewers, domain/link sharing, and existing sheet/range protections. This is diagnostic only: direct-edit protection and edit-trigger installation are not yet enabled, and must not be inferred from the preflight.
3. **Some non-Procurement row-level modules still rely on ScriptLock without per-row optimistic Version checks.** Company and Vendor Requests now have row-level Version checks. Remaining modules should be prioritized according to write frequency and business impact.
4. **Legacy offline queues can carry stale revisions.** They now fail with a conflict rather than overwrite newer server data; users may need to reload and reconcile pending changes.
5. **Smart Import uses a durable idempotency ledger.** Committed receipts survive ScriptCache expiry and can be replayed by actor plus ClientMutationId. Prepared writes are reconciled using row mutation markers; partial or ambiguous outcomes fail closed and require manual reconciliation. Ledger retention and archival policy should be defined before high-volume production rollout.
6. **Live staging validation remains outstanding.** Configure isolated staging resources and credentials before release sign-off.

## 6. Release status

- Branch `feature/phase-1-security` is ahead of `main`; it has not been merged.
- Pull Request #59 remains Draft.
- Production `main`, production Google Sheets, and the deployed Apps Script Web App were not changed.
- Do not treat code-based CI as a substitute for staging acceptance testing.


## 7. Phase 3B.1 — Company & Vendor Requests Version Control

Implemented on `feature/phase-1-security`:

- Company records receive a server-managed `Version` column. Legacy populated rows are initialized to Version 1, and the Company sheet Revision advances when this migration changes the sheet.
- Company EDIT and DELETE require the caller's expected row Version. Missing or stale versions return a conflict without changing the target row.
- Company ADD initializes Version 1. Successful EDIT increments Version and writes the complete row in one `setValues` operation.
- Company full-sheet replacement retains existing row identity versions, increments versions for retained records, initializes new records to Version 1, and rejects ambiguous or duplicate No Company keys.
- Vendor Requests receives the same Version migration. CREATE initializes Version 1; administrative UPDATE requires expectedVersion, rejects duplicate Request IDs, writes the updated row in one range operation, and increments Version and sheet Revision.
- Buyer notification-read updates increment the affected Vendor Request Version and the Vendor Requests sheet Revision.
- Vendor activation creates Company records with Version 1 and advances Company Revision.
- Company and Vendor Requests frontends now send expectedVersion and refresh after concurrency conflicts.

Automated regression coverage was extended for migration, ADD/EDIT/DELETE version rules, row writes, and frontend expectedVersion payloads.

**Validation note:** GitHub Actions must complete against the new commit before this sub-phase can be marked PASS. Live Apps Script / Google Sheets validation remains deferred until an isolated staging environment is available.


## 8. Phase 3B.2 — Durable Smart Import Idempotency Ledger

Implemented on `feature/phase-1-security`:

- Smart Import receipts are persisted in a dedicated `Procurement Import Ledger` sheet inside the Core spreadsheet; ScriptCache is no longer the source of truth.
- Each ledger record is scoped to the authenticated actor and ClientMutationId and binds the key to a deterministic payload fingerprint.
- The ledger records PROCESSING, PREPARED, and COMMITTED states, including base/target Revision, prepared-key count and fingerprint, and result JSON. This avoids storing an unbounded key list in one Google Sheets cell.
- Each Procurement row changed by Smart Import records the server-generated Last Import Mutation ID marker.
- If the client retries after a completed write but before the receipt is finalized, the backend verifies all prepared business keys against mutation markers and safely reconstructs the committed receipt.
- If no rows were committed and the Revision is unchanged, the same mutation can be retried. Partial or ambiguous writes fail closed and require reconciliation instead of risking duplicate updates.
- Successful retries return the original durable result with `replayed: true`.

Regression coverage now checks durable receipt persistence, replay, payload-fingerprint mismatch rejection, safe PROCESSING retries, and recovery of a PREPARED transaction from row mutation markers. CI results are required before this sub-phase is considered complete. Live staging remains deferred.


## 9. Phase 3B.3 — Super Admin Direct-Edit Access Preflight

Implemented on `feature/phase-1-security`:

- Added `previewSuperAdminDirectEditAccess()` and `previewSuperAdminDirectEditAccessJson()` as Apps Script editor entry points.
- Direct Google Sheets administration identifies the Apps Script project owner using `Session.getEffectiveUser()` and verifies that identity against the Drive owner of the Apps Script project file. This avoids relying on `Session.getActiveUser()`, which may be blank for an `Execute as: Me` deployment.
- This owner-only preflight is separate from website application roles. Buyer, Section Head, Department Head, and Vendor authentication/authorization continues to use the existing `Users` records and backend role checks; those flows are not changed by this preflight adjustment.
- The preflight inventories all five configured database groups: CORE, OPERATION, ACTIVITY, SECURITY, and AGREEMENT.
- For each spreadsheet it reports owner identity, direct editors/viewers, broad domain/link sharing, expected/missing tabs, and existing sheet/range protections.
- The preflight requires the executing Google account to match the verified owner of the Apps Script project file. Projects where Drive does not expose a file owner (for example, some Shared Drive configurations) fail closed and need a separately configured owner identity.
- The function is intentionally read-only. It does not alter Drive sharing, protected sheets/ranges, spreadsheet cell contents, Script Properties, or install triggers.

**Important limitations and next steps:**

- This is an inventory/preflight, not an enforcement control. Non-Super Admin direct edit access has not yet been revoked.
- The next change must be planned from the actual preflight output. File-level permissions, shared-drive inherited access, group permissions, and spreadsheet owners must be reviewed before applying protections.
- Installable edit/change triggers can update row Version and sheet Revision after manual edits, but triggers are asynchronous. They must not be treated as an atomic transaction or the only stale-write defense.
- A maintenance/reconciliation protocol is required for manual edits so application writes cannot race with a pending direct-edit reconciliation.
- No live Google Sheets permission, trigger, protection, production Apps Script deployment, or production data was changed during this commit.

**Current status:** preflight code and static regression checks added; live preflight execution and protection enforcement remain pending.


## 10. Super Admin identity clarification

The application owner/designer is the sole direct Google Sheets administrator for the current rollout. The preflight now resolves this identity from the Apps Script effective user and verifies it against the Apps Script project's Drive file owner. It no longer requires the owner's email to be present as an active `SUPER_ADMIN` row in the application's `Users` sheet.

This is intentionally scoped to the Apps Script editor preflight and direct spreadsheet administration. It does **not** change the website's existing login or role authorization model for Buyer, Section Head, Department Head, or Vendor. Those users continue to authenticate and receive permissions through the existing application user records and backend checks.

The implementation fails closed if the effective user is unavailable, the project owner cannot be read, or the effective user does not match the project owner. No spreadsheet permissions, sheet protections, triggers, production data, or deployment are changed by this code update.
