# Phase 2 — Backend Security Audit (Code-Based)

**Scope:** Backend authorization, module boundaries, Buyer data isolation, document actions, ownership metadata, and Recent Activity.

**Repository:** `rhtampubolon-creator/Eprocurement-Portal`  
**Branch:** `feature/phase-1-security`  
**Production:** No deployment or production spreadsheet changes were made.  
**Method:** Source-code review plus automated Node.js regression tests in GitHub Actions. No live Apps Script/Google Sheets/Drive penetration test was performed.

## Findings fixed

| ID | Severity | Module | Finding | Remediation |
|---|---|---|---|---|
| SEC-201 | High | Company | Company mutation routes accepted a client-selected sheet name. A Company-management permission could be redirected to another whitelisted sheet. | Pin ADD/EDIT/DELETE Company routes to the Company sheet. |
| SEC-202 | High | Contract | Contract replacement accepted any whitelisted sheet name. | Enforce the exact Contract sheet for Contract replacement. |
| SEC-203 | High | Agreement Tracker | Agreement replacement accepted any whitelisted sheet name. | Enforce the exact Agreement Tracker sheet for Agreement replacement. |
| SEC-204 | Medium | Vendor Company | Vendor own-profile edit could change the Company identity key. | Preserve Company identity fields for Vendor self-service edits. |
| SEC-205 | High | Procurement ownership | Ownership enrichment grouped records by No PR alone and treated Updated By as a possible owner source. Reused No PR values across years or legacy rows could produce incorrect ownership attribution. | Scope ownership enrichment by No PR + Assign PR year, exclude Updated By, and fail closed when owner evidence conflicts. |
| SEC-206 | Medium | Recent Activity | Client could submit a false actor name, role, ID, or timestamp and could log Procurement activity against another Buyer’s No PR. | Derive actor/role/ID/timestamp on the server and require access to the referenced Procurement context. |
| SEC-207 | Medium | PDF export | PDF conversion could be requested without a Procurement context. | Require No PR and write access to that Procurement record. |
| SEC-208 | Medium | Outlook draft | Draft generation without Drive attachments could bypass Procurement-context validation. | Require No PR and read access for every Outlook draft request. |
| SEC-209 | Medium | Document configuration | EML attachment validation read ordinary Script Properties directly, bypassing environment-aware folder IDs. | Use the configured folder constants so the environment routing is consistent. |

## Module review summary

| Module | Code-level result |
|---|---|
| Procurement | Buyer ownership checks, system metadata protection, Admin-sheet target restriction, and year-scoped owner enrichment are covered by regression tests. |
| Company / Vendor | Company mutation routes are pinned; Vendor self-edit cannot change its Company identity key. |
| Contract | Replacement is pinned to the Contract sheet; role permissions remain enforced. |
| Agreement Tracker | Replacement is pinned to Agreement Tracker; role permissions remain enforced. |
| Workspace / Rebid | Procurement context guards are present for reads and writes. |
| BidderList / RFQ / CQS | Procurement writes route through the Admin sheet and ownership guard; document reads/writes validate the Procurement context. |
| Vendor Requests | Server-side role validation and Buyer request scoping are present in the reviewed paths. |
| Documents / Drive | Procurement folder containment checks are used; PDF export and Outlook drafts now require an authorized Procurement context. Shared master folders remain shared resources for roles with document permission. |
| Recent Activity | Procurement context is checked; actor, role, ID, and timestamp are server-derived. |
| Authentication / Sessions | Existing login throttling, password hashing, session expiry, token-safe POST handling, and account checks remain covered by the existing regression suite. |

## Existing role policy that should be confirmed by the business owner

These permissions appear intentional in the current role matrix but grant broad read access:

- `USER` has read access across all configured modules, while write actions are blocked.
- `BUYER` has `contract.view` and `company.view`; the frontend exposes Contract Management and Vendor Requests as view-only experiences for Buyer.
- `CONTRACT` has read access to Company, Contract, and Agreement Tracker.
- `PROCUREMENT_ADMIN` has Company Management and Vendor Request Management, but does not have full Procurement read permission.

Do not narrow these permissions without confirming the intended enterprise operating model.

## Remaining risks / next audit items

1. **Optimistic concurrency:** several mutation helpers accept a missing or zero version/revision for compatibility. A caller that omits version metadata may bypass stale-write conflict detection. Review frontend payload coverage before making version mandatory.
2. **Audit-log assurance:** application audit logging is not yet tamper-evident or externally immutable. Confirm whether enterprise policy requires append-only retention, export, or independent audit storage.
3. **Live runtime verification:** API-level tests against the deployed Apps Script, Google Sheets, and Drive permissions have not been performed. This is an explicit limitation of the code-based approach selected for this phase.
4. **Role-policy confirmation:** approve the broad read scopes listed above before production release.

## Latest automated validation

- Apps Script syntax check: PASS.
- Project validation: 28 JavaScript files and 14 HTML files.
- Security audit: 37 checks.
- Backend hardening regression: PASS.
- Session stability audit: 13 checks.
- Mobile/role audit: 21 checks.
- Optional live staging test: skipped by design; no staging environment was configured.

## Release state

Pull Request #59 remains Draft and unmerged. The development branch is ahead of `main`; production `main`, Google Sheets, and Apps Script deployment remain unchanged.
