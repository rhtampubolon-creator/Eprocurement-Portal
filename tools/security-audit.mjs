import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const read = p => fs.readFileSync(path.join(root,p),'utf8');
const config = read('core/core.js');
const backend = read('backend/Code.gs');
const index = read('index.html');
const packageJson = JSON.parse(read('package.json'));
const procurementAdmin = read('procurement-admin/script.js');
const formSource = read('procurement-admin/Form/script.js');
const backendSource = read('backend/Code.gs');
const addProcurementSource = backendSource.slice(backendSource.indexOf('function addProcurement_(sheet, formData)'), backendSource.indexOf('function editProcurement_(sheet, formData, originalPR)'));
const editProcurementSource = backendSource.slice(backendSource.indexOf('function editProcurement_(sheet, formData, originalPR)'), backendSource.indexOf('function updateProcurementNote_(sheet, procurementId, note, expectedVersion)'));
const deleteProcurementSource = backendSource.slice(backendSource.indexOf('function deleteProcurement_(sheet, noPR, procurementId, assignDate, expectedVersion)'), backendSource.indexOf('function clearOwnProcurement_(sheet, profile, expectedRevision)'));
const handleDeleteSource = procurementAdmin.slice(procurementAdmin.indexOf('async function handleDelete(i)'), procurementAdmin.indexOf('let contextMenuRowIndex', procurementAdmin.indexOf('async function handleDelete(i)')));
const saveProcurementSource = formSource.slice(formSource.indexOf('async function saveProcurement(options = {})'), formSource.indexOf('function cancelForm()', formSource.indexOf('async function saveProcurement(options = {})')));
const buyerRoleStart = backend.indexOf('  BUYER: [');
const buyerRole = backend.slice(buyerRoleStart, backend.indexOf('  CONTRACT:', buyerRoleStart));
const adminRoleStart = backend.indexOf('  PROCUREMENT_ADMIN: [');
const adminRole = backend.slice(adminRoleStart, backend.indexOf('  BUYER:', adminRoleStart));
const contextGuardStart = backend.indexOf('function assertProcurementContextAccess_');
const contextGuard = backend.slice(contextGuardStart, backend.indexOf('function ', contextGuardStart + 10));
const ownerKeyStart = backend.indexOf('function procurementOwnerKey_');
const ownerKeyEnd = backend.indexOf('function procurementUserNamesByEmail_', ownerKeyStart);
const ownerKeySource = backend.slice(ownerKeyStart, ownerKeyEnd);
const ownerEnrichmentStart = backend.indexOf('function enrichProcurementBuyerByPR_');
const ownerEnrichmentEnd = backend.indexOf('function authorizeProcurementOverdueRead_', ownerEnrichmentStart);
const ownerEnrichmentSource = backend.slice(ownerEnrichmentStart, ownerEnrichmentEnd);
const versionBackfillStart = backend.indexOf('function ensureProcurementVersionBackfill_');
const versionBackfillEnd = backend.indexOf('function ensureProcurementMetadataColumns_', versionBackfillStart);
const versionBackfillSource = backend.slice(versionBackfillStart, versionBackfillEnd);
const checks = [
  ['Save & Create Folder requires confirmed backend save before folder creation', (() => {
    const start = procurementAdmin.indexOf('if (event.data.action !== "PROCUREMENT_SAVED") return;');
    const saveCheck = procurementAdmin.indexOf('if (!saveResult || saveResult.success !== true)', start);
    const successFlag = procurementAdmin.indexOf('procurementCloudSaveSucceeded = true', start);
    const folderGate = procurementAdmin.indexOf('if (createFolderAfterSave && savedRowIndex >= 0 && procurementCloudSaveSucceeded)', start);
    return start >= 0 && saveCheck > start && successFlag > saveCheck && folderGate > successFlag;
  })()],
  ['Procurement ADD requires No PR, uniqueness, server-generated ID, owner metadata, Version 1, and revision bump', (() => {
    return addProcurementSource.includes('if (!noPR) throw new Error("No PR wajib diisi.")') &&
      addProcurementSource.includes('ensureUniqueProcurementPR_(sheet, noPR, assignDate, 0, statusPR)') &&
      addProcurementSource.includes('"Procurement ID": procurementId') &&
      addProcurementSource.includes('"Owner Email": activeProfile.email') &&
      addProcurementSource.includes('"Version": 1') &&
      addProcurementSource.includes('bumpSheetRevision_(sheet.getName())');
  })()],
  ['Procurement EDIT enforces row ownership and expected Version while preserving owner/creator metadata', (() => {
    return editProcurementSource.includes('assertCanEditProcurementRow_(headers, displayValues[index])') &&
      editProcurementSource.includes('expectedVersionConflict_(') &&
      editProcurementSource.includes('const nextVersion = currentVersion + 1') &&
      editProcurementSource.includes('"Owner Name", "Owner NIP", "Owner Email", "Created At", "Created By"') &&
      editProcurementSource.includes('bumpSheetRevision_(sheet.getName())');
  })()],
  ['Procurement DELETE uses exact Procurement ID, checks ownership and expected Version before deletion', (() => {
    return deleteProcurementSource.includes('if (targetId)') &&
      deleteProcurementSource.includes('assertCanDeleteProcurementRow_(headers, targetRow)') &&
      deleteProcurementSource.includes('expectedVersionConflict_(') &&
      deleteProcurementSource.indexOf('if (versionConflict) return versionConflict;') < deleteProcurementSource.indexOf('sheet.deleteRow(matches[0])') &&
      deleteProcurementSource.includes('bumpSheetRevision_(sheet.getName())');
  })()],
  ['Procurement UI removes deleted row from cache only after backend confirms success', (() => {
    const confirmed = handleDeleteSource.indexOf('if (!result?.success) throw new Error');
    const remove = handleDeleteSource.indexOf('procurementAdmin.splice(i, 1)');
    const errorHandler = handleDeleteSource.indexOf('} catch (error)');
    return confirmed >= 0 && remove > confirmed && errorHandler > remove;
  })()],
  ['Procurement form sends ADD/EDIT request to parent and keeps Save & Create Folder intent explicit', (() => {
    return saveProcurementSource.includes('const createFolderAfterSave = Boolean(options.createFolderAfterSave)') &&
      saveProcurementSource.includes('notifyParentAndClose(data, { createFolderAfterSave })') &&
      formSource.includes('saveProcurement({ createFolderAfterSave: true })');
  })()],  ['frontend production mode', /ENVIRONMENT:\s*"production"/.test(config)],
  ['frontend has no spreadsheet URLs', !/docs\.google\.com\/spreadsheets\/d\//.test(config)],
  ['frontend has no Apps Script project URL', !/script\.google\.com\/u\/0\/home\/projects\//.test(config)],
  ['backend defaults production', /APP_ENV\s*=\s*scriptProperty_\("APP_ENV",\s*"PRODUCTION"\)/.test(backend)],
  ['production forces role enforcement', /APP_ENV\s*===\s*"PRODUCTION"[\s\S]{0,80}\?\s*true/.test(backend)],
  ['AUTH_PEPPER production guard', /Security configuration incomplete\. Run setupProductionSecurity_/.test(backend)],
  ['brute-force guard', /LOGIN_MAX_ATTEMPTS/.test(backend) && /recordLoginFailure_/.test(backend)],
  ['password hash v2', /return "v2\$" \+ value/.test(backend)],
  ['session lifetime configured', /SESSION_HOURS/.test(backend) && /REMEMBER_SESSION_HOURS/.test(backend)],
  ['direct admin database links removed', !/id="adminGoogleSheetLink"/.test(index) && !/id="adminAppsScriptLink"/.test(index)],
  ['CSP present', /Content-Security-Policy/.test(index)],
  ['unused WA handlers removed', !/waHandle(?:WebhookVerification|ApiGet|WebhookPayload|ApiPost)_/.test(backend)],
  ['GET query token rejected', /Token login tidak boleh dikirim melalui URL/.test(backend)],
  ['unknown actions fail closed', /Action tidak dikenali atau tidak diizinkan/.test(backend)],
  ['procurement context ownership guard', /function assertProcurementContextAccess_/.test(backend)],
  ['Procurement mutation routes are pinned to Admin sheet', /function getProcurementSheetOrThrow_/.test(backend) && backend.includes('getProcurementSheetOrThrow_(body.sheet)') && !backend.includes('getSheetOrThrow_(body.sheet || DEFAULT_SHEET_NAME)')],
  ['Company mutation routes are pinned to Company sheet', /function getCompanySheetOrThrow_/.test(backend) && (backend.match(/getCompanySheetOrThrow_\(body\.sheet\)/g) || []).length === 3],
  ['Contract and Agreement replacement enforce exact module sheet', /function replaceRowsWithRevision_\(sheetName, rows, expectedRevision, entityLabel\)[\s\S]{0,650}requestedSheetName !== expectedSheetName/.test(backend)],
  ['Vendor own-profile edit preserves Company identity key', /companyIdentityFields[\s\S]{0,450}existingRow\[columnIndex\]/.test(backend)],
  ['Recent Activity is bound to the caller Procurement context', /function logRecentActivity_\(activity\)[\s\S]{0,900}assertProcurementContextAccess_/.test(backend)],
  ['Recent Activity actor, role, ID, and timestamp are server-derived', /function logRecentActivity_\(activity\)[\s\S]{0,1700}id: Utilities\.getUuid\(\)[\s\S]{0,100}timestamp: now\.toISOString\(\)[\s\S]{0,500}user: cleanActivityText_\(profile\.name/.test(backend)],
  ['Procurement ownership enrichment is year-scoped and ignores Updated By', ownerKeySource.includes('procurementYearFromAssignDate_(assignDate)') && ownerEnrichmentSource.includes('"Owner Email", "Created By"') && !ownerEnrichmentSource.includes('"Updated By"') && ownerEnrichmentSource.includes('owner.conflicted = true')],
  ['EML attachment roots use environment-isolated folder IDs', /function assertAllowedEmlAttachmentFile_\(file, payload\)[\s\S]{0,180}MULTIPLE_EMAIL_TC_FOLDER_ID,[\s\S]{0,80}MASTER_TEMPLATE_FOLDER_ID/.test(backend)],
  ['PDF export always requires authorized Procurement context', /function exportXlsxAsPdf_\(payload\)[\s\S]{0,450}No PR wajib diisi untuk export PDF Procurement[\s\S]{0,120}assertProcurementContextAccess_\(payload, "write"\)/.test(backend)],
  ['Outlook draft always requires authorized Procurement context', /function createOutlookDraftEml_\(payload\)[\s\S]{0,350}No PR wajib diisi untuk membuat Outlook Draft Procurement[\s\S]{0,100}assertProcurementContextAccess_\(payload, "read"\)/.test(backend)],
  ['STAGING requires explicit isolated resources', /requiredScriptProperty_\("STAGING_" \+ name\)/.test(backend) && /STAGING_DATASET_MARKER/.test(backend)],
  ['STAGING forces role enforcement', /APP_ENV === "PRODUCTION" \|\| APP_ENV === "STAGING"/.test(backend)],
  ['STAGING blocks production defaults and production setup', /STAGING tidak boleh menggunakan spreadsheet ID default produksi/.test(backend) && /Jangan jalankan setupProductionSecurity_ pada project STAGING/.test(backend)],
  ['Buyer is own-data only', buyerRole.includes('"procurement.view_own"') && !buyerRole.includes('"procurement.view_all"')],
  ['Procurement Admin has no full Procurement read permission', adminRole.includes('"procurement.overdue.view_all"') && !adminRole.includes('"procurement.view_all"')],
  ['Overdue permission is not global workspace access', !contextGuard.includes('roleHasPermission_(profile, "procurement.overdue.view_all")')],
  ['EDIT preserves ownership and creator metadata', /\["Owner Name", "Owner NIP", "Owner Email", "Created At", "Created By"\]/.test(backend)],
  ['audit actor identity comes from verified profile', /function currentActorEmail_\(payload\)[\s\S]*?profile\.email/.test(backend)],
  ['spreadsheet formula injection guard', /function sanitizeSpreadsheetCell_/.test(backend)],
  ['registration protected by lock', /function registerUser_[\s\S]{0,1500}LockService\.getScriptLock/.test(backend)],
  ['Drive API v3 conversion', /Drive\.Files\.create\([\s\S]{0,180}xlsxBlob\s*\)/.test(backend) && !/convert\s*:\s*true/.test(backend)],
  ['release version aligned', packageJson.version === '3.5.18' && /v3\.5\.18/.test(backend)],
  ['record Version is mandatory for optimistic concurrency', /function expectedVersionConflict_\(expectedVersion, currentVersion, entityLabel/.test(backend) && /missingVersion: true/.test(backend)],
  ['sheet Revision is mandatory for full replacements', /function expectedRevisionConflict_\(sheetName, expectedRevision, entityLabel/.test(backend) && /missingRevision: true/.test(backend)],
  ['Procurement EDIT requires expected Version', /function editProcurement_\(sheet, formData, originalPR\)/.test(backend) && backend.includes('const versionConflict = expectedVersionConflict_(')],
  ['Procurement DELETE requires expected Version', /function deleteProcurement_\(sheet, noPR, procurementId, assignDate, expectedVersion\)[\s\S]{0,2600}expectedVersionConflict_/.test(backend)],
  ['Workspace and Rebid updates require expected Version', /function saveWorkspaceData_\(payload\)[\s\S]{0,2200}expectedVersionConflict_/.test(backend) && /function saveRebidRequest_\(payload\)[\s\S]{0,2800}expectedVersionConflict_/.test(backend)],
  ['Sheet replacements write before clearing and rollback on failure', /function replaceSheetContentsSafely_\(sheet, headers, values\)[\s\S]{0,2300}rollbackError/.test(backend)],
  ['Workspace chunk writes restore previous snapshot on failure', /function writeWorkspaceRecord_\(sheet, rowNumber, record\)[\s\S]{0,2400}previousValues[\s\S]{0,1800}rollbackError/.test(backend)],
  ['Smart Import binds ClientMutationId to payload fingerprint', /function procurementImportPayloadFingerprint_\(rows\)/.test(backend) && backend.includes('stored.payloadFingerprint !== payloadFingerprint')],
  ['Smart Import receipts are stored in a durable ledger, not ScriptCache', /function ensureProcurementImportLedgerSheet_\(\)/.test(backend) && /function rememberProcurementImportReceipt_\([\s\S]{0,900}Status[\s\S]{0,250}COMMITTED/.test(backend)],
  ['Smart Import writes mutation markers for crash reconciliation', /Last Import Mutation ID/.test(backend) && /merged\["Last Import Mutation ID"\] = mutationId/.test(backend) && /function reconcilePreparedProcurementImport_/.test(backend)],
  ['Smart Import rejects duplicate existing business keys', /existingDuplicateKeys/.test(backend) && /Smart Import dibatalkan karena sheet sudah memiliki No PR\/tahun duplikat/.test(backend)],
  ['Full Procurement replacement rejects duplicate business keys', /function replaceProcurementRowsSafely_\(sheet, rows, expectedRevision\)[\s\S]{0,3800}seenKeys\[key\]/.test(backend) && /existingByPR\[key\]/.test(backend)],
  ['Procurement IDs are generated by backend and checked for uniqueness', /const procurementId = "PROC-" \+ Utilities\.getUuid\(\);/.test(backend) && /function ensureUniqueProcurementId_/.test(backend)],
  ['Consistent reads serialize with ScriptLock', /function readWithScriptLock_\(callback\)/.test(backend) && /readWithScriptLock_\(function \(\) \{ return loadSheetData_/.test(backend)],
  ['Drive document reads serialize with mutations', /function actionNeedsScriptLock_\(action, body\)[\s\S]{0,200}LOOKUP_ITEM_NUMBER/.test(backend) && !/const readOnlyActions = \[[\s\S]{0,180}GET_PROCUREMENT_DOCUMENTS/.test(backend)],
  ['Legacy Procurement rows are backfilled to Version 1', versionBackfillSource.includes('version = 1;') && versionBackfillSource.includes('bumpSheetRevision_(sheet.getName())')],
  ['Identifier migration reuses the request-level ScriptLock', /function ensureProcurementIdentifierMigration_\(sheet, headers, force\)[\s\S]{0,900}backfillProcurementIdentifiers_/.test(backend) && !/function ensureProcurementIdentifierMigration_\(sheet, headers, force\)[\s\S]{0,900}LockService/.test(backend)],
  ['Workspace duplicate keys fail closed', /function saveWorkspaceData_\(payload\)[\s\S]{0,1800}matchingIndexes\.length > 1/.test(backend)],
  ['Extended Rebid duplicate keys fail closed', /function saveRebidRequest_\(payload\)[\s\S]{0,2000}matchingIndexes\.length > 1/.test(backend)],
  ['Company full-sheet replacement requires expected Revision', /replaceRowsWithRevision_\(\s*body\.sheet,\s*body\.rows,\s*body\.expectedRevision,\s*"Company"/.test(backend)],
  ['Company CRUD mutations advance the sheet Revision', /function addCompanyRow_\(sheet, rowData\)[\s\S]{0,1800}bumpSheetRevision_/.test(backend) && /function editCompanyRow_\(sheet, rowData, originalNoCompany, expectedVersion\)[\s\S]{0,4200}bumpSheetRevision_/.test(backend) && /function deleteCompanyRow_\(sheet, originalNoCompany, expectedVersion\)[\s\S]{0,1800}bumpSheetRevision_/.test(backend)],
  ['Company ADD, EDIT, and DELETE enforce unique non-empty No Company keys', /function assertUniqueCompanyNo_\(sheet, noCompany, excludedRowNumber\)/.test(backend) && /function addCompanyRow_\(sheet, rowData\)[\s\S]{0,2200}assertUniqueCompanyNo_\(sheet, noCompany, 0\)/.test(backend) && /assertUniqueCompanyNo_\(sheet, newRow\[keyColumn\], rowNumber\)/.test(backend) && /function deleteCompanyRow_\(sheet, originalNoCompany, expectedVersion\)[\s\S]{0,1500}assertUniqueCompanyNo_\(sheet, originalNoCompany, rowNumber\)/.test(backend)],
  ['Agreement Tracker CRUD fails closed on ambiguous Work Order keys', /function assertUniqueAgreementWorkOrder_\(values, workOrder, excludedRowNumber\)/.test(backend) && /function addAgreementTracker_\(data\)[\s\S]{0,1200}assertUniqueAgreementWorkOrder_/.test(backend) && /function editAgreementTracker_\(data, originalWorkOrder, originalDescription\)[\s\S]{0,1200}assertUniqueAgreementWorkOrder_/.test(backend) && /function deleteAgreementTracker_\(workOrder, description\)[\s\S]{0,500}assertUniqueAgreementWorkOrder_/.test(backend)],

  ['CORE no longer expects a physical Contract tab; Agreement Tracker is canonical audit target', /function directEditDatabaseGroups_\(\)[\s\S]{0,260}CORE: \["Admin", "Company"\]/.test(backend) && /function testFourSpreadsheetRouting\(\)[\s\S]{0,300}CORE: \[DEFAULT_SHEET_NAME, DEFAULT_COMPANY_SHEET_NAME\]/.test(backend) && /AGREEMENT: \["Agreement Tracker"\]/.test(backend)],
  ['Super Admin direct-edit preflight covers all five database groups', backend.includes('function directEditDatabaseGroups_()') && ['CORE:', 'OPERATION:', 'ACTIVITY:', 'SECURITY:', 'AGREEMENT:'].every(name => backend.includes(name))],
  ['Super Admin email validation accepts standard email addresses', backend.includes('/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/') && !backend.includes('/^[^\\\\s@]+@[^\\\\s@]+\\\\.[^\\\\s@]+$/')],
  ['Direct-edit Super Admin identity is derived from the Apps Script effective user and verified against project owner', backend.includes('function directEditSuperAdminEmail_()') && backend.includes('Session.getEffectiveUser().getEmail()') && backend.includes('DriveApp.getFileById(ScriptApp.getScriptId())') && backend.includes('effectiveEmail !== ownerEmail')],
  ['Direct-edit access preflight is read-only and reports Drive sharing', backend.includes('function previewSuperAdminDirectEditAccess()') && backend.includes('file.getEditors()') && backend.includes('file.getSharingAccess()') && backend.includes('changesApplied: false') && !/function previewSuperAdminDirectEditAccess\([\s\S]{0,7000}removeEditor/.test(backend) && !/function previewSuperAdminDirectEditAccess\([\s\S]{0,7000}addEditor/.test(backend) && !/function previewSuperAdminDirectEditAccess\([\s\S]{0,7000}setSharingAccess/.test(backend)],
  ['Super Admin protection apply is owner-invoked and serialized by ScriptLock', backend.includes('function applySuperAdminSheetProtections_()') && backend.includes('function applySuperAdminSheetProtections()') && backend.includes('superAdminProtectionAssertOwnerInvocation_();') && /function applySuperAdminSheetProtections_\(\)[\s\S]{0,500}LockService\.getScriptLock\(\)/.test(backend)],
  ['Super Admin protection apply validates all five databases and exact ten-tab allowlist before changes', /function superAdminProtectionExpectedSheets_\(\)[\s\S]{0,550}CORE: \["Admin", "Contract", "Company"\]/.test(backend) && /function superAdminProtectionAssertPreflight_\(ownerEmail\)[\s\S]{0,9000}actualSheetCount !== 10/.test(backend)],
  ['Super Admin protection apply is idempotent and only manages its own marker', /function applySuperAdminSheetProtections_\(\)[\s\S]{0,6500}SUPER_ADMIN_SHEET_PROTECTION_MARKER_/.test(backend) && /protectionsAlreadyPresent/.test(backend)],
  ['Super Admin protection apply verifies no domain edit, warning-only, unprotected ranges, or non-owner editors', /function superAdminProtectionVerify_\(sheet, ownerEmail\)[\s\S]{0,1500}protection\.canDomainEdit\(\)[\s\S]{0,300}getUnprotectedRanges\(\)/.test(backend)],
  ['Super Admin protection apply rolls back only protections created by the failed invocation', /function applySuperAdminSheetProtections_\(\)[\s\S]{0,9000}created\[index\]\.protection\.remove\(\)/.test(backend)],
  ['Super Admin protection rollback removes only exact managed marker protections', /function rollbackSuperAdminSheetProtections_\(\)[\s\S]{0,2500}getDescription\(\) === SUPER_ADMIN_SHEET_PROTECTION_MARKER_[\s\S]{0,250}protection\.remove\(\)/.test(backend)],
  ['Super Admin protection mutations do not change Drive sharing, sheet values, Script Properties, or triggers', (() => { const start = backend.indexOf('function applySuperAdminSheetProtections_()'); const end = backend.indexOf('function previewSuperAdminDirectEditAccessJson()', start); const apply = backend.slice(start, end); return !/\.addEditor\s*\(|\.removeEditor\s*\(|\.setSharingAccess\s*\(|PropertiesService|ScriptApp\.newTrigger|\.setValue\s*\(|\.setValues\s*\(/.test(apply); })()],
  ['Sheet protection plan inventories every actual tab read-only, including legacy tabs', (() => { const start = backend.indexOf('function previewSuperAdminSheetProtectionPlan()'); const end = backend.indexOf('\nfunction ', start + 1); const plan = backend.slice(start, end > start ? end : backend.length); return plan.includes('spreadsheet.getSheets()') && plan.includes('getProtections(SpreadsheetApp.ProtectionType.SHEET)') && plan.includes('getProtections(SpreadsheetApp.ProtectionType.RANGE)') && plan.includes('changesApplied: false') && !/\.protect\s*\(|\.setWarningOnly\s*\(|\.setDomainEdit\s*\(|\.addEditor\s*\(|\.removeEditor\s*\(/.test(plan); })()],
  ['Inherited-access preflight traverses ancestor folders read-only and reports visible folder grants', (() => { const start = backend.indexOf('function previewSuperAdminInheritedAccess()'); const end = backend.indexOf('\nfunction ', start + 1); const audit = backend.slice(start, end > start ? end : backend.length); return audit.includes('file.getParents()') && audit.includes('folder.getParents()') && audit.includes('folder.getEditors()') && audit.includes('folder.getViewers()') && audit.includes('changesApplied: false') && !/\.(addEditor|removeEditor|addViewer|removeViewer|setSharingAccess)\s*\(/.test(audit); })()],
  ['Direct-edit preflight uses the verified Apps Script project owner and does not depend on Users sheet roster', (() => { const start = backend.indexOf('function previewSuperAdminDirectEditAccess()'); const end = backend.indexOf('\nfunction ', start + 1); const preflight = backend.slice(start, end > start ? end : backend.length); return preflight.includes('const requesterEmail = directEditSuperAdminEmail_();') && !preflight.includes('activeSuperAdminEmailsForDirectEdit_()') && !preflight.includes('Session.getActiveUser().getEmail()'); })()],
  ['Buyer All Clear snapshots and restores targeted rows on failure', /function clearOwnProcurement_\(sheet, profile, expectedRevision\)[\s\S]{0,3600}const snapshots = targets\.map[\s\S]{0,2600}rollbackError/.test(backend)],
];
let failed=0;
for (const [name, ok] of checks) {
  console.log(`${ok?'PASS':'FAIL'} - ${name}`);
  if(!ok) failed++;
}
if(failed) process.exit(1);
console.log(`Security audit OK: ${checks.length} checks.`);
