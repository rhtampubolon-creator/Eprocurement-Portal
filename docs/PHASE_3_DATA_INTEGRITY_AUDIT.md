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


## 11. Agreement Tracker replaces legacy Contract — audit and migration plan

### Architecture decision

The physical `Contract` sheet is no longer expected in the CORE database. The existing `Agreement Tracker` sheet in the AGREEMENT database is the canonical future storage and module for Agreement/Contract management.

The read-only database preflight and the manual spreadsheet-routing inventory have been updated accordingly:

- CORE expected tabs: `Admin`, `Company`.
- AGREEMENT expected tab: `Agreement Tracker`.
- A missing `Contract` tab in CORE is no longer an audit defect.
- This inventory-only adjustment does not yet redirect legacy Contract API calls or change frontend navigation.

### Current source-code findings

The migration is not a simple rename. Two independent data models and UI flows exist:

1. Legacy Contract Management (`detail-contract/script.js`) reads/writes the physical sheet `Contract`, uses `REPLACE_CONTRACTS`, optimistic sheet Revision, Contract ID/Version metadata, and exposes contract-specific fields.
2. Agreement Tracker (`agreement-tracker/script.js`) reads/writes `Agreement Tracker`, uses `REPLACE_AGREEMENT_TRACKER`, sheet Revision, Work Order uniqueness, and tracker-specific fields.
3. Smart Contract Reminder in the main `script.js` still reads `Contract` and consumes legacy fields such as Contract Name, No Contract, PR No, Company Name, and Due Date.
4. Navigation, recent activity, role module lists, and update-history labels still contain `detailContract` / `Contract Management` references.
5. Backend still has a physical-sheet route for `Contract`, a `REPLACE_CONTRACTS` action, `contract.view` / `contract.manage` permissions, and a Contract activity type. These are compatibility surfaces that must be deliberately migrated, not deleted indiscriminately.

### Non-destructive canonical schema strategy

Use the existing AGREEMENT spreadsheet and existing `Agreement Tracker` tab as the canonical store. Preserve its current columns and records. Extend the schema additively with nullable legacy-contract fields; do not rename or repurpose semantically different tracker fields.

Existing Agreement Tracker fields retained unchanged:

- `Work Order`, `Description`, `Vendor`, `Buyer`, `User`, `Assigned To`
- `Start Date`, `Due Date`, `% Complete`, `Status`, `Remarks`, `To Do`

Legacy Contract fields to preserve as distinct fields:

- `Contract ID`, `Contract Name`, `Company Name`
- `Date Sign/Efektif Date` (contract effective/sign date)
- `Contract Due Date` (separate from tracker task `Due Date`)
- `Cost Contract/Est.Cost Contract`, `Est Cost`
- `Contact Person Vendor`, `Phone`, `Address Sent Contract`
- `PR No`, `PIC User`, `Email PIC User`, `Letter No`, `No Contract`
- `Date Del via Kurir`
- `Contract Version`, `Contract Created At`, `Contract Created By`, `Contract Updated At`, `Contract Updated By`

Do not merge `Work Order` with `No Contract`, `Description` with `Contract Name`, `Vendor` with `Company Name`, or tracker `Due Date` with `Contract Due Date` without an approved business rule. Keep both values where meanings may differ. Preserve Contract ID and Work Order as separate identifiers; establish explicit uniqueness rules for each.

### Compatibility and migration sequence

**Phase A — Audit-only (current change):**
- Stop treating CORE/Contract as an expected physical tab.
- Keep all existing legacy code paths intact while migration is designed.
- Document all consumers and data fields.
- Do not change production data or app routing.

**Phase B — Data source and backup verification:**
- Inspect the canonical Agreement Tracker headers and data before any schema change.
- Check whether any legacy Contract records remain in browser cache, exported files, backups, or other sources; the CORE preflight found no physical Contract tab, so there is no confirmed sheet source to migrate from.
- Export/backup the current Agreement Tracker dataset and any recoverable legacy Contract cache/source.
- Produce a row-count, key-uniqueness, and field-completeness baseline.

**Phase C — Additive schema migration:**
- Add only missing legacy-contract columns at the end of the Agreement Tracker header, preserving existing columns, order, rows, formatting, and values.
- Make the migration idempotent and lock-protected.
- Snapshot the full existing sheet before changes; rollback if header extension or data write fails.
- Advance the Agreement Tracker Revision once after a successful schema migration.
- Never create a new CORE/Contract sheet automatically.

**Phase D — Backend compatibility adapter:**
- Route legacy `Contract` reads to the canonical Agreement Tracker source through an explicit adapter.
- Keep `REPLACE_CONTRACTS` temporarily as a compatibility action, but translate legacy Contract payloads to the canonical extended schema.
- Preserve Agreement Tracker fields during legacy Contract writes; never replace the canonical dataset with a partial legacy payload.
- Keep exact expected-sheet validation, Version/Revision checks, ScriptLock, audit actor derivation, duplicate-key rejection, and rollback behavior.
- Retain `contract.view` / `contract.manage` as temporary permission aliases to Agreement Tracker permissions until role records and frontend consumers are migrated.
- Keep historical `CONTRACT` activity readable; write new canonical events as `AGREEMENT` only after consumer compatibility is verified.

**Phase E — Frontend consolidation:**
- Make Agreement Tracker the sole user-facing module and navigation destination.
- Integrate the still-required legacy Contract fields and actions into the canonical Agreement Tracker experience.
- Redirect old `detailContract` deep links, reminders, and recent-activity links to Agreement Tracker during a compatibility window.
- Update Smart Contract Reminder to consume canonical Agreement Tracker rows and legacy-contract extension fields.
- Preserve import/export, filters, row editing, vendor/company autofill, activity history, reminder behavior, and role-specific view/edit controls.
- Remove duplicate Contract navigation only after all callers and deep links are verified.

**Phase F — Regression and cutover:**
- Test legacy payload translation, full-sheet replacement, stale Revision conflicts, duplicate Work Order and Contract ID, empty rows, and partial-write rollback.
- Test Buyer, Contract role, Super Admin, Section Head, Department Head, and Vendor permissions.
- Verify reminders and recent activity from both legacy and canonical records.
- Compare pre/post row counts and field checksums; reconcile before declaring cutover.
- Keep the legacy `REPLACE_CONTRACTS` adapter for at least one compatibility/release window; remove only after telemetry and repository search show no remaining caller.

### Current status and safety boundary

Only the audit inventory and routing-test expectation are being adjusted in this step. No data schema migration, API alias, frontend navigation, permission change, spreadsheet protection, trigger, production deployment, or production data mutation is included. The actual backend consolidation must be a separate, regression-tested change after the source-data backup and field mapping are approved.


## 11. Read-only inherited-folder access audit

A separate diagnostic, `previewSuperAdminInheritedAccessJson()`, has been added to enumerate ancestor folders for each of the five database spreadsheets. It reports folder owners, visible editor/viewer principals, sharing scope, broad-sharing flags, traversal limits, and access errors. The function is read-only and does not change file or folder permissions.

The diagnostic does not expand Google Group membership and does not fully resolve Shared Drive membership or organization-level policies. Any group principal or inherited folder grant must be reviewed before enforcing a Super Admin-only direct-edit policy. This step does not apply sheet protections or change production permissions.


## 12. Read-only Super Admin sheet-protection plan

Added `previewSuperAdminSheetProtectionPlanJson()` to inventory every actual tab in each of the five databases and describe a proposed owner-only sheet protection. The preview includes existing sheet/range protection details and does not mutate any protection. It enumerates actual tabs rather than only the expected-sheet list, so legacy tabs such as CORE/`Contract` are visible in the plan.

The proposal is not an enforcement step. Do not apply protections until the owner has reviewed the output, the web app execution identity is confirmed, and protected-sheet write behavior has been validated in a separate staging copy. No production sheet protection or permission was changed by adding this diagnostic.


## 13. Controlled Super Admin sheet-protection apply and rollback

Added an owner-invoked apply operation for the reviewed ten-tab allowlist:
- CORE: Admin, Contract, Company
- OPERATION: Procurement Workspace, Vendor Requests, Rebid Requests
- ACTIVITY: Audit Log, Recent Activity
- SECURITY: Users
- AGREEMENT: Agreement Tracker

Before making any protection change, the apply operation re-runs direct-file access, inherited-folder access, and sheet inventory checks; requires the exact five-database/ten-sheet allowlist; rejects unexpected viewers/editors, broad sharing, access errors, unreviewed existing protections, or range protections; and serializes the operation with ScriptLock. It creates non-warning sheet protections with no unprotected ranges and no domain edit, removes any non-owner protection editors, and verifies the result. The operation is idempotent for protections bearing its exact marker. If a later step fails, it removes only protections created during that invocation.

A separate rollback removes only protections bearing the exact managed marker; unrelated/manual protections are not removed. Both public wrappers require ActiveUser to match the verified Apps Script project owner, preventing other website users from invoking the mutating operations when the web app runs as the owner.

Important: this code has only been committed to the feature branch. Neither apply nor rollback has been executed. No production spreadsheet protection, data, sharing permission, Script Property, trigger, or deployment was changed. Google Group membership is not expanded by the existing DriveApp preflight and remains a separate manual access-review limitation.
