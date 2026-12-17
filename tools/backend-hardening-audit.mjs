import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const companyFrontend = fs.readFileSync(path.join(root, 'vendor-company', 'script.js'), 'utf8');
const vendorFrontend = fs.readFileSync(path.join(root, 'vendor-requests', 'script.js'), 'utf8');
const backendSource = fs.readFileSync(path.join(root, 'backend', 'Code.gs'), 'utf8');
const backendContext = {
  PropertiesService: {
    getScriptProperties() {
      return { getProperty() { return null; }, setProperty() {} };
    }
  },
  ContentService: {
    MimeType: { JSON: 'JSON' },
    createTextOutput(text) {
      return { text, setMimeType() { return this; } };
    }
  },
  Session: { getActiveUser() { return { getEmail() { return ''; } }; } },
  console
};
vm.createContext(backendContext);
vm.runInContext(backendSource, backendContext);

const assert = (condition, message) => {
  if (!condition) throw new Error(message);
};
const expectDenied = (fn, message) => {
  let denied = false;
  try { fn(); } catch (_) { denied = true; }
  assert(denied, message);
};

function makeEnvironmentContext(properties) {
  const context = {
    PropertiesService: {
      getScriptProperties() {
        return {
          getProperty(name) { return Object.prototype.hasOwnProperty.call(properties, name) ? properties[name] : null; },
          setProperty(name, value) { properties[name] = value; }
        };
      }
    },
    ContentService: {
      MimeType: { JSON: 'JSON' },
      createTextOutput(text) { return { text, setMimeType() { return this; } }; }
    },
    Session: { getActiveUser() { return { getEmail() { return ''; } }; } },
    console
  };
  vm.createContext(context);
  return context;
}

const stageProperties = {
  APP_ENV: 'STAGING',
  ROLE_ENFORCEMENT_ENABLED: 'false',
  STAGING_DATASET_MARKER: 'MSW_EPROCUREMENT_STAGING_ONLY',
  AUTH_PEPPER: 'staging-only-test-pepper',
  STAGING_CORE_SPREADSHEET_ID: 'stg-core',
  STAGING_OPERATION_SPREADSHEET_ID: 'stg-operation',
  STAGING_ACTIVITY_SPREADSHEET_ID: 'stg-activity',
  STAGING_SECURITY_SPREADSHEET_ID: 'stg-security',
  STAGING_AGREEMENT_TRACKER_SPREADSHEET_ID: 'stg-agreement',
  STAGING_PROCUREMENT_ROOT_FOLDER_ID: 'stg-procurement-root',
  STAGING_MULTIPLE_EMAIL_TC_FOLDER_ID: 'stg-tc-folder',
  STAGING_MASTER_TEMPLATE_FOLDER_ID: 'stg-master-template',
  STAGING_ITEM_REFERENCE_SPREADSHEET_ID: 'stg-item-reference'
};
const missingStageContext = makeEnvironmentContext({ APP_ENV: 'STAGING' });
let missingStageRejected = false;
try { vm.runInContext(backendSource, missingStageContext); }
catch (error) { missingStageRejected = /STAGING_CORE_SPREADSHEET_ID/.test(String(error)); }
assert(missingStageRejected,
  'STAGING must fail closed when isolated spreadsheet IDs are not configured.');

const validStageContext = makeEnvironmentContext({ ...stageProperties });
vm.runInContext(backendSource, validStageContext);
assert(
  vm.runInContext('ROLE_ENFORCEMENT_ENABLED', validStageContext) === true,
  'STAGING must force backend role enforcement even if its property is false.'
);
assert(
  validStageContext.spreadsheetIdForGroup_('CORE') === 'stg-core' &&
  validStageContext.spreadsheetIdForGroup_('SECURITY') === 'stg-security',
  'STAGING database routing did not use the dedicated STAGING spreadsheet IDs.'
);
assert(
  validStageContext.validateStagingEnvironment_().success === true,
  'Valid isolated STAGING configuration was rejected.'
);
expectDenied(
  () => validStageContext.setupProductionSecurity_(),
  'Production security setup must not be allowed to switch a STAGING project to production.'
);

const productionIdStageContext = makeEnvironmentContext({
  ...stageProperties,
  STAGING_CORE_SPREADSHEET_ID: '1vZPcwjbkw0SORY7jAb5exmErIs5rp-uatYugxMXwt3A'
});
let productionIdRejected = false;
try { vm.runInContext(backendSource, productionIdStageContext); }
catch (error) { productionIdRejected = /default produksi/.test(String(error)); }
assert(productionIdRejected,
  'STAGING must reject known production default spreadsheet IDs.');

const sanitizationCases = [
  ['=IMPORTXML("https://example.invalid")', "'=IMPORTXML(\"https://example.invalid\")"],
  ['+SUM(1,1)', "'+SUM(1,1)"],
  ['-25', '-25'],
  ['normal text', 'normal text']
];
for (const [input, expected] of sanitizationCases) {
  const actual = backendContext.sanitizeSpreadsheetCell_(input);
  assert(actual === expected, `Formula guard failed: ${input} -> ${actual}`);
}

expectDenied(
  () => backendContext.authorizeAction_('UNKNOWN_ACTION', {}),
  'Unknown backend action was not denied.'
);

const getWithToken = JSON.parse(backendContext.doGet({ parameter: { authToken: 'secret' } }).text);
assert(
  getWithToken.success === false && /Token login tidak boleh/.test(getWithToken.message),
  'GET query token was not rejected.'
);

const health = JSON.parse(backendContext.doPost({
  postData: { contents: JSON.stringify({ action: 'HEALTH_CHECK' }) }
}).text);
assert(health.success && health.status === 'ONLINE', 'POST health check failed.');

const adminPermissions = backendContext.permissionsForRole_('PROCUREMENT_ADMIN');
const buyerPermissions = backendContext.permissionsForRole_('BUYER');
assert(!adminPermissions.includes('procurement.view_all'),
  'Procurement Admin must not receive full Procurement read permission.');
assert(adminPermissions.includes('procurement.overdue.view_all'),
  'Procurement Admin must retain the dedicated Overdue permission.');
assert(buyerPermissions.includes('procurement.view_own') &&
       !buyerPermissions.includes('procurement.view_all'),
  'Buyer permission must remain own-data only.');

const buyerA = {
  email: 'buyer.a@example.com', name: 'Buyer A', role: 'BUYER',
  active: true, found: true, permissions: buyerPermissions
};
const buyerB = {
  email: 'buyer.b@example.com', name: 'Buyer B', role: 'BUYER',
  active: true, found: true, permissions: buyerPermissions
};
const procurementAdmin = {
  email: 'proc.admin@example.com', name: 'Procurement Admin', role: 'PROCUREMENT_ADMIN',
  active: true, found: true, permissions: adminPermissions
};

backendContext.getCurrentUserProfile_ = () => buyerA;
const mixedRows = [
  { 'No PR': 'PR-A', 'Owner Email': 'buyer.a@example.com' },
  { 'No PR': 'PR-B', 'Owner Email': 'buyer.b@example.com' },
  { 'No PR': 'PR-A-LEGACY', 'Created By': 'buyer.a@example.com' },
  { 'No PR': 'PR-UNKNOWN', 'Owner Email': '' }
];
const visibleRows = backendContext.filterRowsForProfile_(
  'Admin', mixedRows, buyerA
);
assert(visibleRows.length === 2 &&
       visibleRows.every(row => backendContext.procurementObjectOwnershipEmail_(row) === buyerA.email),
  'Buyer read filter exposed another Buyer or unowned Procurement rows.');

const sheetHeaders = ['Procurement ID', 'No PR', 'Owner Email', 'Created By'];
const sheetRows = [
  sheetHeaders,
  ['ID-A', 'PR-A', 'buyer.a@example.com', ''],
  ['ID-B', 'PR-B', 'buyer.b@example.com', '']
];
const originalEnrichProcurementBuyerByPR = backendContext.enrichProcurementBuyerByPR_;
backendContext.enrichProcurementBuyerByPR_ = rows => rows;
backendContext.getSpreadsheet_ = () => ({
  getSheetByName() {
    return {
      getLastRow() { return 3; },
      getDataRange() { return { getDisplayValues() { return sheetRows; } }; }
    };
  }
});
backendContext.assertProcurementContextAccess_({ noPR: 'PR-A' }, 'read');
backendContext.assertProcurementContextAccess_({ procurementId: 'ID-A', noPR: 'PR-A' }, 'write');
expectDenied(
  () => backendContext.assertProcurementContextAccess_({ noPR: 'PR-B' }, 'read'),
  'Buyer A accessed Buyer B workspace/document context.'
);
expectDenied(
  () => backendContext.assertProcurementContextAccess_({ noPR: 'PR-B' }, 'write'),
  'Buyer A modified Buyer B workspace/document context.'
);
expectDenied(
  () => backendContext.assertProcurementContextAccess_({ procurementId: 'ID-A', noPR: 'PR-B' }, 'read'),
  'Mismatched Procurement ID and No PR were accepted.'
);
backendContext.getCurrentUserProfile_ = () => procurementAdmin;
expectDenied(
  () => backendContext.assertProcurementContextAccess_({ noPR: 'PR-A' }, 'read'),
  'Overdue-only Procurement Admin gained full workspace/document context.'
);
backendContext.authorizeProcurementOverdueRead_();
expectDenied(
  () => backendContext.authorizeRead_('sheet', 'Admin'),
  'Procurement Admin read full Procurement sheet through READ_SHEET.'
);

backendContext.getCurrentUserProfile_ = () => buyerA;
backendContext.procurementUserNamesByEmail_ = () => ({});
backendContext.enrichProcurementBuyerByPR_ = originalEnrichProcurementBuyerByPR;
const yearSeparatedRows = backendContext.enrichProcurementBuyerByPR_([
  { 'No PR': 'PR-REUSE', 'Assign PR Date': '2025-01-15', 'Owner Email': buyerA.email, 'Owner Name': 'Buyer A' },
  { 'No PR': 'PR-REUSE', 'Assign PR Date': '2026-01-15', 'Owner Email': buyerB.email, 'Owner Name': 'Buyer B' },
  { 'No PR': 'PR-REUSE', 'Assign PR Date': '2025-02-15', 'Updated By': buyerB.email },
  { 'No PR': 'PR-REUSE', 'Assign PR Date': '2026-02-15', 'Updated By': buyerA.email }
]);
assert(yearSeparatedRows[2]['Owner Email'] === buyerA.email &&
       yearSeparatedRows[3]['Owner Email'] === buyerB.email,
  'Procurement owner enrichment crossed PR years or treated Updated By as owner.');
const conflictingOwners = backendContext.enrichProcurementBuyerByPR_([
  { 'No PR': 'PR-CONFLICT', 'Assign PR Date': '2026-03-01', 'Owner Email': buyerA.email },
  { 'No PR': 'PR-CONFLICT', 'Assign PR Date': '2026-03-02', 'Owner Email': buyerB.email },
  { 'No PR': 'PR-CONFLICT', 'Assign PR Date': '2026-03-03', 'Updated By': buyerA.email }
]);
assert(conflictingOwners[2]['Owner Email'] === '',
  'Ambiguous ownership was guessed instead of failing closed.');
backendContext.authorizeAction_('EDIT', {});
backendContext.authorizeAction_('BATCH_IMPORT_PROCUREMENT_BY_BUYER', {});
expectDenied(
  () => backendContext.authorizeAction_('BATCH_REPLACE_PROCUREMENT', {}),
  'Buyer was granted global batch replacement permission.'
);
backendContext.getSheetOrThrow_ = name => ({ name });
assert(
  backendContext.getProcurementSheetOrThrow_('Admin').name === 'Admin',
  'Procurement action did not resolve the Admin sheet.'
);
expectDenied(
  () => backendContext.getProcurementSheetOrThrow_('Company'),
  'Buyer could redirect a Procurement action to the Company sheet.'
);

const procurementAdminProfile = {
  email: 'proc.admin@example.com', name: 'Procurement Admin',
  role: 'PROCUREMENT_ADMIN', active: true, found: true,
  permissions: backendContext.permissionsForRole_('PROCUREMENT_ADMIN')
};
const contractProfile = {
  email: 'contract@example.com', name: 'Contract User',
  role: 'CONTRACT', active: true, found: true,
  permissions: backendContext.permissionsForRole_('CONTRACT')
};
assert(
  procurementAdminProfile.permissions.includes('company.manage'),
  'Procurement Admin should retain its Company Management permission.'
);
assert(
  contractProfile.permissions.includes('contract.manage') &&
  contractProfile.permissions.includes('agreement.tracker.manage'),
  'Contract role should retain its Contract and Agreement permissions.'
);
assert(
  backendContext.getCompanySheetOrThrow_('Company').name === 'Company',
  'Company action did not resolve the Company sheet.'
);
expectDenied(
  () => backendContext.getCompanySheetOrThrow_('Admin'),
  'Company permission could be redirected to the Procurement Admin sheet.'
);
expectDenied(
  () => backendContext.getCompanySheetOrThrow_('Contract'),
  'Company permission could be redirected to the Contract sheet.'
);
expectDenied(
  () => backendContext.replaceRowsWithRevision_('Admin', [], null, 'Contract'),
  'Contract replacement could be redirected to the Procurement Admin sheet.'
);
expectDenied(
  () => backendContext.replaceRowsWithRevision_('Company', [], null, 'Contract'),
  'Contract replacement could be redirected to the Company sheet.'
);
expectDenied(
  () => backendContext.replaceRowsWithRevision_('Admin', [], null, 'Agreement Tracker'),
  'Agreement replacement could be redirected to the Procurement Admin sheet.'
);
expectDenied(
  () => backendContext.replaceRowsWithRevision_('Contract', [], null, 'Agreement Tracker'),
  'Agreement replacement could be redirected to the Contract sheet.'
);

// Vendor can edit its own Company profile, but cannot transfer the company identity key.
const vendorProfile = {
  email: 'vendor.a@example.com', name: 'Vendor A', role: 'VENDOR',
  companyId: 'C-001', active: true, found: true,
  permissions: backendContext.permissionsForRole_('VENDOR')
};
const companyHeaders = ['No Company', 'Company Name', 'Email', 'Version'];
const companyExisting = ['C-001', 'Vendor A Ltd', 'vendor.a@example.com', '1'];
let companyWritten = null;
let companyDeletedRow = null;
const companySheetMock = {
  getName() { return 'Company'; },
  getLastColumn() { return companyHeaders.length; },
  getLastRow() { return 2; },
  getDataRange() { return { getDisplayValues() { return [companyHeaders, companyExisting]; } }; },
  deleteRow(rowNumber) { companyDeletedRow = rowNumber; },
  getRange(row, column, rowCount, columnCount) {
    if (row === 1) return { getDisplayValues() { return [companyHeaders]; } };
    if (row === 2 && column === 1 && columnCount === 1) {
      return { getDisplayValues() { return [['C-001']]; } };
    }
    if (row === 2 && column === 4 && columnCount === 1) {
      return { getValues() { return [[1]]; }, setValues() {}, setNumberFormat() {} };
    }
    return { setValues(rows) { companyWritten = rows[0]; } };
  }
};
backendContext.getCurrentUserProfile_ = () => vendorProfile;
backendContext.forceTextColumns_ = () => {};
backendContext.editCompanyRow_(companySheetMock, {
  'No Company': 'C-999',
  'Company Name': 'Vendor A Updated',
  Email: 'changed@example.com'
}, 'C-001', 1);
assert(companyWritten && companyWritten[0] === 'C-001',
  'Vendor changed its Company ownership identifier through EDIT_COMPANY.');
assert(companyWritten[1] === 'Vendor A Updated',
  'Vendor could not edit a permitted non-identity Company field.');

companyWritten = null;
const staleCompanyEdit = backendContext.editCompanyRow_(companySheetMock, {
  'Company Name': 'Must not overwrite newer Company data'
}, 'C-001', 0);
assert(staleCompanyEdit.conflict && companyWritten === null,
  'Company EDIT accepted a stale Version or wrote after a Version conflict.');

const staleCompanyDelete = backendContext.deleteCompanyRow_(companySheetMock, 'C-001', 0);
assert(staleCompanyDelete.conflict && companyDeletedRow === null,
  'Company DELETE accepted a stale Version or deleted after a Version conflict.');

backendContext.getCurrentUserProfile_ = () => buyerA;

const companyIntegritySheet = {
  getDataRange() { return { getDisplayValues() { return [
    ['No Company', 'Company Name'],
    ['C-001', 'Vendor A'],
    ['C-002', 'Vendor B']
  ]; } }; }
};
assert(backendContext.assertUniqueCompanyNo_(companyIntegritySheet, 'C-003', 0) === true,
  'Company integrity guard rejected a unique company number.');
expectDenied(
  () => backendContext.assertUniqueCompanyNo_(companyIntegritySheet, 'c-001', 0),
  'Company ADD accepted a duplicate No Company (case-insensitive).'
);
expectDenied(
  () => backendContext.assertUniqueCompanyNo_(companyIntegritySheet, '', 0),
  'Company ADD accepted an empty No Company business key.'
);
expectDenied(
  () => backendContext.assertUniqueCompanyNo_(companyIntegritySheet, 'C-002', 1),
  'Company EDIT allowed a duplicate No Company on another row.'
);
assert(
  backendContext.assertUniqueCompanyNo_(companyIntegritySheet, 'C-001', 2) === true,
  'Company EDIT could not retain its existing unique identity.'
);

const companyVersionChecks = [
  /function ensureCompanyVersionColumn_\(sheet\)[\s\S]{0,2200}bumpSheetRevision_\(sheet\.getName\(\)\)/.test(backendSource),
  /function addCompanyRow_\(sheet, rowData\)[\s\S]{0,1500}header === "Version" \? 1/.test(backendSource),
  /function editCompanyRow_\(sheet, rowData, originalNoCompany, expectedVersion\)[\s\S]{0,2800}expectedVersionConflict_[\s\S]{0,1400}currentVersion \+ 1/.test(backendSource),
  /function deleteCompanyRow_\(sheet, originalNoCompany, expectedVersion\)[\s\S]{0,1800}expectedVersionConflict_[\s\S]{0,500}deleteRow/.test(backendSource),
  /expectedVersion: action === "EDIT_COMPANY" \? Number\(row\.version\)/.test(companyFrontend) && /expectedVersion: Number\(row\.version\)/.test(companyFrontend)
];
assert(companyVersionChecks.every(Boolean), 'Company row-level Version control is incomplete.');
const vendorVersionChecks = [
  /function ensureVendorRequestsSheet_\(\)[\s\S]{0,2600}versions\[i\]\[0\] = 1/.test(backendSource),
  /set\("version",1\)/.test(backendSource),
  /function updateVendorRequest_\(body\)[\s\S]{0,3200}expectedVersionConflict_[\s\S]{0,2200}setValues\(\[sanitizeSpreadsheetRow_\(row\)\]\)/.test(backendSource),
  /expectedVersion\}\);/.test(vendorFrontend)
];
assert(vendorVersionChecks.every(Boolean), 'Vendor Requests row-level Version control is incomplete.');

const agreementRows = [
  ['Work Order', 'Description'],
  ['WO-001', 'Project A'],
  ['WO-002', 'Project B']
];
assert(
  JSON.stringify(backendContext.assertUniqueAgreementWorkOrder_(agreementRows, 'wo-001', 3)) === '[2]',
  'Agreement Tracker failed to resolve one unique Work Order.'
);
assert(
  JSON.stringify(backendContext.assertUniqueAgreementWorkOrder_(agreementRows, 'WO-003', 0)) === '[]',
  'Agreement Tracker incorrectly found a missing Work Order.'
);
expectDenied(
  () => backendContext.assertUniqueAgreementWorkOrder_([
    ['Work Order', 'Description'],
    ['WO-DUP', 'Project A'],
    ['wo-dup', 'Project B']
  ], 'WO-DUP', 0),
  'Agreement Tracker did not fail closed when a Work Order was duplicated.'
);
assert(backendContext.actionNeedsScriptLock_('EDIT', {}) === true &&
       backendContext.actionNeedsScriptLock_('BATCH_IMPORT_PROCUREMENT_BY_BUYER', {}) === true &&
       backendContext.actionNeedsScriptLock_('SAVE_WORKSPACE', {}) === true &&
       backendContext.actionNeedsScriptLock_('LOOKUP_ITEM_NUMBER', {}) === false,
  'Mutation lock policy does not serialize writes while allowing the read-only item lookup.');
assert(backendContext.expectedVersionConflict_(null, 3, 'test').missingVersion === true,
  'Missing record Version was not rejected.');
assert(backendContext.expectedVersionConflict_(2, 3, 'test').conflict === true,
  'Stale record Version was not rejected.');
assert(backendContext.expectedVersionConflict_(3, 3, 'test') === null,
  'Matching record Version was incorrectly rejected.');
assert(backendContext.expectedRevisionConflict_('Admin', null, 'test').missingRevision === true,
  'Missing sheet Revision was not rejected.');
assert(
  /if \(isBuyer && existingEntry\) \{[\s\S]{0,700}oldOwnershipEmail !== actor\.email/.test(backendSource),
  'Buyer Smart Import does not reject updates to another owner.'
);
assert(
  /merged\["Owner Email"\]\s*=\s*isBuyer\s*\?\s*actor\.email/.test(backendSource),
  'Buyer Smart Import does not force the authenticated owner email.'
);
assert(
  /function logRecentActivity_\(activity\)[\s\S]{0,900}assertProcurementContextAccess_/.test(backendSource),
  'Recent Activity is not bound to the authenticated Buyer Procurement context.'
);
assert(
  /function logRecentActivity_\(activity\)[\s\S]{0,1700}id: Utilities\.getUuid\(\)[\s\S]{0,100}timestamp: now\.toISOString\(\)/.test(backendSource),
  'Recent Activity identity or timestamp is not generated by the backend.'
);
assert(
  /function assertAllowedEmlAttachmentFile_\(file, payload\)[\s\S]{0,180}MULTIPLE_EMAIL_TC_FOLDER_ID,[\s\S]{0,80}MASTER_TEMPLATE_FOLDER_ID/.test(backendSource),
  'EML attachment roots do not use environment-aware folder configuration.'
);
backendContext.assertCanEditProcurementRow_(sheetHeaders, sheetRows[1]);
expectDenied(
  () => backendContext.assertCanEditProcurementRow_(sheetHeaders, sheetRows[2]),
  'Buyer A edited Buyer B Procurement row.'
);
backendContext.assertCanDeleteProcurementRow_(sheetHeaders, sheetRows[1]);
expectDenied(
  () => backendContext.assertCanDeleteProcurementRow_(sheetHeaders, sheetRows[2]),
  'Buyer A deleted Buyer B Procurement row.'
);
assert(
  backendContext.currentActorEmail_({ updatedBy: 'buyer.b@example.com' }) === buyerA.email,
  'Client-supplied updatedBy spoofed the verified actor identity.'
);

// Exercise the real EDIT path with a hostile payload attempting to transfer ownership.
const editHeaders = [
  'No PR', 'Procurement ID', 'Owner Name', 'Owner NIP', 'Owner Email',
  'Version', 'Created At', 'Created By', 'Updated At', 'Updated By',
  'PR Year', 'Description'
];
const existingRow = [
  'PR-A', 'ID-A', 'Buyer A', 'NIP-A', 'buyer.a@example.com',
  '1', '2026-01-01', 'buyer.a@example.com', '2026-01-01',
  'buyer.a@example.com', '2026', 'Original description'
];
let writtenRow = null;
const editSheet = {
  getName() { return 'Admin'; },
  getDataRange() {
    return {
      getValues() { return [editHeaders, existingRow]; },
      getDisplayValues() { return [editHeaders, existingRow]; }
    };
  },
  getRange() {
    return { setValues(rows) { writtenRow = rows[0]; } };
  }
};
backendContext.ensureProcurementMetadataColumns_ = () => editHeaders;
backendContext.procurementAssignDateFromObject_ = () => '2026-01-01';
backendContext.procurementYearFromAssignDate_ = () => '2026';
const originalEnsureUniqueProcurementPR = backendContext.ensureUniqueProcurementPR_;
backendContext.ensureUniqueProcurementPR_ = () => {};
backendContext.currentActorEmail_ = () => buyerA.email;
backendContext.forceTextColumns_ = () => {};
backendContext.applyProcurementDateFormats_ = () => {};
backendContext.bumpSheetRevision_ = () => 2;
backendContext.applyProcurementDerivedRoundState_ = () => {};
backendContext.editProcurement_(editSheet, {
  procurementId: 'ID-A',
  'Owner Name': 'Buyer B',
  'Owner NIP': 'NIP-B',
  'Owner Email': 'buyer.b@example.com',
  'Created At': '2099-01-01',
  'Created By': 'buyer.b@example.com',
  __version: 1,
  Description: 'Edited by Buyer A'
}, 'PR-A');
assert(Boolean(writtenRow), 'EDIT regression test did not write a row.');
for (const [header, expected] of [
  ['Owner Name', 'Buyer A'],
  ['Owner NIP', 'NIP-A'],
  ['Owner Email', 'buyer.a@example.com'],
  ['Created At', '2026-01-01'],
  ['Created By', 'buyer.a@example.com']
]) {
  assert(writtenRow[editHeaders.indexOf(header)] === expected,
    `EDIT accepted tampered system metadata: ${header}`);
}
assert(
  writtenRow[editHeaders.indexOf('Description')] === 'Edited by Buyer A',
  'EDIT regression test unexpectedly blocked the legitimate business field.'
);

const missingVersionEdit = backendContext.editProcurement_(editSheet, {
  procurementId: 'ID-A',
  Description: 'Must not overwrite without version'
}, 'PR-A');
assert(missingVersionEdit.conflict && missingVersionEdit.missingVersion && !writtenRow.includes('Must not overwrite without version'),
  'EDIT accepted a missing optimistic-concurrency version.');

const revisionMissing = backendContext.expectedRevisionConflict_('Admin', null, 'Procurement');
assert(revisionMissing && revisionMissing.conflict && revisionMissing.missingRevision,
  'A full-sheet mutation accepted a missing expected revision.');
assert(backendContext.expectedRevisionConflict_('Admin', 0, 'Procurement') === null,
  'A matching initial revision was rejected.');

const companyMissingRevision = backendContext.replaceRowsWithRevision_(
  'Company', [], null, 'Company'
);
assert(companyMissingRevision.conflict && companyMissingRevision.missingRevision,
  'Legacy Company full replacement bypassed mandatory revision validation.');
const versionMissing = backendContext.expectedVersionConflict_(null, 1, 'Procurement');
assert(versionMissing && versionMissing.conflict && versionMissing.missingVersion,
  'A record mutation accepted a missing expected version.');
assert(backendContext.expectedVersionConflict_(1, 1, 'Procurement') === null,
  'A matching record version was rejected.');

let lockWaited = false;
let lockReleased = false;
backendContext.LockService = {
  getScriptLock() {
    return {
      waitLock(ms) { lockWaited = ms === 30000; },
      releaseLock() { lockReleased = true; }
    };
  }
};
const lockedReadValue = backendContext.readWithScriptLock_(() => 42);
assert(lockedReadValue === 42 && lockWaited && lockReleased,
  'Consistent read helper did not acquire and release the ScriptLock.');
assert(backendContext.actionNeedsScriptLock_('GET_PROCUREMENT_DOCUMENTS', {}),
  'Document reads should serialize with concurrent Drive mutations.');
assert(!backendContext.actionNeedsScriptLock_('LOOKUP_ITEM_NUMBER', {}),
  'Read-only Item Number lookup should not acquire the mutation lock.');

const originalSheetData = [
  ['No PR', 'Description'],
  ['PR-OLD-1', 'Old row 1'],
  ['PR-OLD-2', 'Old row 2']
];
let mockSheetData = originalSheetData.map(row => row.slice());
let failClearOnce = true;
const mockSheet = {
  getLastRow() { return mockSheetData.length; },
  getLastColumn() { return mockSheetData[0].length; },
  getMaxRows() { return 20; },
  getMaxColumns() { return 10; },
  getRange(row, column, rowCount, columnCount) {
    return {
      getValues() {
        return Array.from({length: rowCount}, (_, r) =>
          Array.from({length: columnCount}, (_, c) =>
            mockSheetData[row - 1 + r]?.[column - 1 + c] ?? ''
          )
        );
      },
      setValues(values) {
        values.forEach((line, r) => {
          while (mockSheetData.length < row + r) mockSheetData.push([]);
          line.forEach((value, c) => {
            while (mockSheetData[row - 1 + r].length < column + c) mockSheetData[row - 1 + r].push('');
            mockSheetData[row - 1 + r][column - 1 + c] = value;
          });
        });
      },
      clearContent() {
        if (failClearOnce) { failClearOnce = false; throw new Error('simulated clear failure'); }
        for (let r = 0; r < rowCount; r++) {
          for (let c = 0; c < columnCount; c++) {
            if (mockSheetData[row - 1 + r]) mockSheetData[row - 1 + r][column - 1 + c] = '';
          }
        }
      }
    };
  },
  setFrozenRows() {}
};
backendContext.SpreadsheetApp = { flush() {} };
let atomicWriteFailed = false;
try {
  backendContext.replaceSheetContentsSafely_(mockSheet, ['No PR', 'Description'], [['PR-NEW', 'New row']]);
} catch (_) { atomicWriteFailed = true; }
assert(atomicWriteFailed &&
       JSON.stringify(mockSheetData.slice(0, 3)) === JSON.stringify(originalSheetData),
  'Failed full-sheet replacement did not restore the previous sheet contents.');

// Runtime rollback: a failed continuation-chunk write must restore the prior Workspace row.
const originalEnsureWorkspaceChunkColumns = backendContext.ensureWorkspaceChunkColumns_;
backendContext.ensureWorkspaceChunkColumns_ = () => {};
const workspaceOriginalRow = [
  'KEY-OLD', 'PR-OLD', 'R0', '{"old":true}', 1,
  'buyer.a@example.com', '2026-01-01T00:00:00.000Z', 'old-continuation'
];
let workspaceGrid = [
  ['Key', 'No PR', 'Round', 'Data JSON', 'Version', 'Updated By', 'Updated At', 'Data JSON Part 2'],
  workspaceOriginalRow.slice()
];
let failWorkspaceContinuationOnce = true;
const workspaceRollbackSheet = {
  getLastColumn() { return 8; },
  getRange(row, column, rowCount, columnCount) {
    return {
      getValues() {
        return Array.from({ length: rowCount }, (_, rowOffset) =>
          Array.from({ length: columnCount }, (_, columnOffset) =>
            workspaceGrid[row - 1 + rowOffset]?.[column - 1 + columnOffset] ?? ''
          )
        );
      },
      setValues(values) {
        if (row === 2 && column === 8 && failWorkspaceContinuationOnce) {
          failWorkspaceContinuationOnce = false;
          throw new Error('simulated workspace continuation write failure');
        }
        values.forEach((line, rowOffset) => {
          while (workspaceGrid.length < row + rowOffset) workspaceGrid.push([]);
          line.forEach((value, columnOffset) => {
            const targetRow = workspaceGrid[row - 1 + rowOffset];
            while (targetRow.length < column + columnOffset) targetRow.push('');
            targetRow[column - 1 + columnOffset] = value;
          });
        });
      },
      clearContent() {
        for (let rowOffset = 0; rowOffset < rowCount; rowOffset++) {
          for (let columnOffset = 0; columnOffset < columnCount; columnOffset++) {
            if (workspaceGrid[row - 1 + rowOffset]) {
              workspaceGrid[row - 1 + rowOffset][column - 1 + columnOffset] = '';
            }
          }
        }
      },
      setNumberFormat() {}
    };
  }
};
let workspaceWriteFailed = false;
try {
  backendContext.writeWorkspaceRecord_(workspaceRollbackSheet, 2, {
    key: 'KEY-NEW',
    noPR: 'PR-NEW',
    round: 'R0',
    dataJson: JSON.stringify({ payload: 'x'.repeat(45001) }),
    version: 2,
    updatedBy: buyerA.email,
    updatedAt: '2026-12-17T00:00:00.000Z'
  });
} catch (error) {
  workspaceWriteFailed = /simulated workspace continuation write failure/.test(String(error.message || error));
}
assert(
  workspaceWriteFailed &&
    JSON.stringify(workspaceGrid[1]) === JSON.stringify(workspaceOriginalRow),
  'Failed Workspace continuation write did not restore the exact previous row snapshot.'
);
backendContext.ensureWorkspaceChunkColumns_ = originalEnsureWorkspaceChunkColumns;
console.log('PASS - Workspace continuation write failure restores the previous row snapshot.');

// Runtime rollback: Buyer All Clear must restore earlier rows if a later target-row clear fails.
const clearHeaders = ['No PR', 'Owner Email', 'Description'];
const clearOriginalGrid = [
  clearHeaders,
  ['PR-A', buyerA.email, 'Buyer A row 1'],
  ['PR-B', buyerB.email, 'Buyer B row'],
  ['PR-A2', buyerA.email, 'Buyer A row 2']
];
let clearGrid = clearOriginalGrid.map(row => row.slice());
let failBuyerClearOnce = true;
const clearRollbackSheet = {
  getName() { return 'Admin'; },
  getLastRow() { return clearGrid.length; },
  getLastColumn() { return clearHeaders.length; },
  getRange(row, column, rowCount, columnCount) {
    const read = function () {
      return Array.from({ length: rowCount }, (_, rowOffset) =>
        Array.from({ length: columnCount }, (_, columnOffset) =>
          clearGrid[row - 1 + rowOffset]?.[column - 1 + columnOffset] ?? ''
        )
      );
    };
    const write = function (values) {
      values.forEach((line, rowOffset) => {
        while (clearGrid.length < row + rowOffset) clearGrid.push([]);
        line.forEach((value, columnOffset) => {
          const targetRow = clearGrid[row - 1 + rowOffset];
          while (targetRow.length < column + columnOffset) targetRow.push('');
          targetRow[column - 1 + columnOffset] = value;
        });
      });
    };
    return {
      getDisplayValues() { return read(); },
      getValues() { return read(); },
      getFormulas() {
        return Array.from({ length: rowCount }, () =>
          Array.from({ length: columnCount }, () => '')
        );
      },
      setValues(values) { write(values); },
      clearContent() {
        if (row === 4 && failBuyerClearOnce) {
          failBuyerClearOnce = false;
          throw new Error('simulated Buyer All Clear failure');
        }
        for (let rowOffset = 0; rowOffset < rowCount; rowOffset++) {
          for (let columnOffset = 0; columnOffset < columnCount; columnOffset++) {
            if (clearGrid[row - 1 + rowOffset]) {
              clearGrid[row - 1 + rowOffset][column - 1 + columnOffset] = '';
            }
          }
        }
      }
    };
  }
};
const originalClearDependencies = {
  getSheetRevision_: backendContext.getSheetRevision_,
  expectedRevisionConflict_: backendContext.expectedRevisionConflict_,
  ensureProcurementMetadataColumns_: backendContext.ensureProcurementMetadataColumns_,
  bumpSheetRevision_: backendContext.bumpSheetRevision_
};
let clearRevisionBumps = 0;
backendContext.getSheetRevision_ = () => 7;
backendContext.expectedRevisionConflict_ = () => null;
backendContext.ensureProcurementMetadataColumns_ = () => clearHeaders;
backendContext.bumpSheetRevision_ = () => {
  clearRevisionBumps++;
  return 8;
};
let buyerClearFailed = false;
try {
  backendContext.clearOwnProcurement_(clearRollbackSheet, buyerA, 7);
} catch (error) {
  buyerClearFailed = /simulated Buyer All Clear failure/.test(String(error.message || error));
}
backendContext.getSheetRevision_ = originalClearDependencies.getSheetRevision_;
backendContext.expectedRevisionConflict_ = originalClearDependencies.expectedRevisionConflict_;
backendContext.ensureProcurementMetadataColumns_ = originalClearDependencies.ensureProcurementMetadataColumns_;
backendContext.bumpSheetRevision_ = originalClearDependencies.bumpSheetRevision_;
assert(
  buyerClearFailed &&
    JSON.stringify(clearGrid) === JSON.stringify(clearOriginalGrid) &&
    clearRevisionBumps === 1,
  'Buyer All Clear did not restore all targeted rows after a later clear failure, or did not retain the refresh revision bump.'
);
console.log('PASS - Buyer All Clear restores targeted Buyer rows after a partial clear failure.');

let deletedRowNumber = 0;
const deleteSheet = {
  getName() { return 'Admin'; },
  getDataRange() { return { getDisplayValues() { return [editHeaders, existingRow]; } }; },
  deleteRow(rowNumber) { deletedRowNumber = rowNumber; }
};
const deleteWithoutVersion = backendContext.deleteProcurement_(
  deleteSheet, 'PR-A', 'ID-A', '2026-01-01', null
);
assert(deleteWithoutVersion.conflict && deleteWithoutVersion.missingVersion && deletedRowNumber === 0,
  'DELETE accepted a missing version or deleted a stale record.');
const deleteWithVersion = backendContext.deleteProcurement_(
  deleteSheet, 'PR-A', 'ID-A', '2026-01-01', 1
);
assert(deleteWithVersion.success && deletedRowNumber === 2,
  'DELETE rejected a valid current version.');

assert(backendContext.expectedVersionConflict_(0, 0, 'Workspace baru') === null,
  'A new Workspace must accept its initial version zero.');

let backfilledVersionValues = null;
const versionBackfillSheet = {
  getLastRow() { return 4; },
  getName() { return 'Admin'; },
  getRange(row, column, rowCount, columnCount) {
    if (row === 2 && column === 1) {
      return {
        getValues() {
          return [
            ['PR-OLD', 'ID-OLD', ''],
            ['PR-CURRENT', 'ID-CURRENT', 2],
            ['', '', '']
          ];
        }
      };
    }
    return {
      setValues(values) { backfilledVersionValues = values; },
      setNumberFormat() {}
    };
  }
};
const versionBackfillCount = backendContext.ensureProcurementVersionBackfill_(
  versionBackfillSheet, ['No PR', 'Procurement ID', 'Version']
);
assert(versionBackfillCount === 1 &&
       backfilledVersionValues[0][0] === 1 &&
       backfilledVersionValues[1][0] === 2 &&
       backfilledVersionValues[2][0] === '',
  'Legacy Procurement rows were not assigned a stable initial Version.');

backendContext.Utilities = {
  getUuid() { return 'SERVER-ACTIVITY-ID'; },
  DigestAlgorithm: { SHA_256: 'SHA_256' },
  Charset: { UTF_8: 'UTF-8' },
  computeDigest(algorithm, value) {
    let hash = 2166136261;
    for (const character of String(value)) {
      hash ^= character.charCodeAt(0);
      hash = Math.imul(hash, 16777619);
    }
    return Array.from({ length: 32 }, (_, index) => (hash >>> ((index % 4) * 8)) & 255);
  },
  base64EncodeWebSafe(bytes) { return Array.from(bytes).join('-'); }
};
const fingerprintOne = backendContext.procurementImportPayloadFingerprint_([{ A: 1, B: 2 }]);
const fingerprintSame = backendContext.procurementImportPayloadFingerprint_([{ B: 2, A: 1 }]);
const fingerprintDifferent = backendContext.procurementImportPayloadFingerprint_([{ A: 1, B: 3 }]);
assert(fingerprintOne === fingerprintSame && fingerprintOne !== fingerprintDifferent,
  'Smart Import payload fingerprint is not deterministic or does not detect changed payloads.');
const ledgerRows = [];
const ledgerSheetMock = {
  getLastRow() { return ledgerRows.length; },
  getLastColumn() { return ledgerRows[0] ? ledgerRows[0].length : 0; },
  setFrozenRows() {},
  hideSheet() {},
  getDataRange() {
    return {
      getValues() { return ledgerRows.map(row => row.slice()); },
      getDisplayValues() { return ledgerRows.map(row => row.map(value => String(value ?? ''))); }
    };
  },
  getRange(row, column, rowCount = 1, columnCount = 1) {
    return {
      getValues() { return Array.from({length:rowCount},(_,r)=>(ledgerRows[row-1+r]||[]).slice(column-1,column-1+columnCount)); },
      getDisplayValues() { return Array.from({length:rowCount},(_,r)=>(ledgerRows[row-1+r]||[]).slice(column-1,column-1+columnCount).map(value=>String(value??''))); },
      setValue(value) { if(!ledgerRows[row-1]) ledgerRows[row-1]=[]; ledgerRows[row-1][column-1]=value; },
      setValues(rows) {
        rows.forEach((values,r)=>{
          if(!ledgerRows[row-1+r]) ledgerRows[row-1+r]=[];
          values.forEach((value,c)=>{ledgerRows[row-1+r][column-1+c]=value;});
        });
      }
    };
  },
  appendRow(row) { ledgerRows.push(row.slice()); }
};
const ledgerSpreadsheetMock = {
  getSheetByName(name) { return name === 'Procurement Import Ledger' && ledgerRows.length ? ledgerSheetMock : null; },
  insertSheet() { return ledgerSheetMock; }
};
const originalGetSpreadsheetForLedger = backendContext.getSpreadsheet_;
backendContext.getSpreadsheet_ = () => ledgerSpreadsheetMock;
backendContext.rememberProcurementImportReceipt_(
  buyerA.email, 'mutation-001', { success: true, importedCount: 1, revision: 7 }, fingerprintOne
);
const replayReceipt = backendContext.readProcurementImportReceipt_(
  buyerA.email, 'mutation-001', fingerprintOne
);
assert(replayReceipt && replayReceipt.importedCount === 1 && ledgerRows.length === 2 &&
       ledgerRows[1][ledgerRows[0].indexOf('Status')] === 'COMMITTED',
  'Smart Import did not persist and replay its receipt from the durable ledger.');
expectDenied(
  () => backendContext.readProcurementImportReceipt_(
    buyerA.email, 'mutation-001', fingerprintDifferent
  ),
  'Smart Import accepted reuse of a ClientMutationId with a different payload.'
);
const originalRevisionForLedger = backendContext.getSheetRevision_;
backendContext.getSheetRevision_ = () => 0;
backendContext.beginProcurementImportMutation_(buyerA.email, 'mutation-pending', fingerprintOne, 0);
const pendingIdIndex = ledgerRows[0].indexOf('Client Mutation ID');
const pendingStatusIndex = ledgerRows[0].indexOf('Status');
const pendingRow = ledgerRows.find(row => row[pendingIdIndex] === 'mutation-pending');
assert(pendingRow && pendingRow[pendingStatusIndex] === 'PROCESSING',
  'Smart Import did not persist its in-flight PROCESSING ledger state.');
const pendingReceipt = backendContext.readProcurementImportReceipt_(
  buyerA.email, 'mutation-pending', fingerprintOne,
  { getName() { return 'Admin'; } }
);
assert(pendingReceipt == null,
  'Smart Import did not allow a safe retry when a PROCESSING ledger entry has no committed Revision.');
const preparedFingerprintA = backendContext.procurementImportPreparedKeysFingerprint_(['KEY-B', 'KEY-A']);
const preparedFingerprintB = backendContext.procurementImportPreparedKeysFingerprint_(['KEY-A', 'KEY-B']);
assert(preparedFingerprintA === preparedFingerprintB,
  'Prepared Smart Import key fingerprint is not order-independent.');

const originalRevisionForReconcile = backendContext.getSheetRevision_;
backendContext.getSheetRevision_ = () => 6;
const reconcileMutationId = 'mutation-reconcile';
const reconcileKey = backendContext.importMatchKey_('PR-REC-001', '2026-01-15');
backendContext.beginProcurementImportMutation_(buyerA.email, reconcileMutationId, fingerprintOne, 5);
backendContext.markPreparedProcurementImport_(
  buyerA.email, reconcileMutationId, fingerprintOne, 5, 6, [reconcileKey],
  { success: true, importedCount: 1, addedCount: 1, updatedCount: 0, revision: 6 }
);
const reconcileSheetMock = {
  getName() { return 'Admin'; },
  getDataRange() {
    return { getDisplayValues() {
      return [
        ['No PR', 'Assign PR Date', 'Procurement ID', 'Last Import Mutation ID'],
        ['PR-REC-001', '2026-01-15', 'PROC-REC-001', reconcileMutationId]
      ];
    } };
  }
};
const reconciledReceipt = backendContext.readProcurementImportReceipt_(
  buyerA.email, reconcileMutationId, fingerprintOne, reconcileSheetMock
);
const reconcileRow = ledgerRows.find(row => row[ledgerRows[0].indexOf('Client Mutation ID')] === reconcileMutationId);
assert(reconciledReceipt && reconciledReceipt.revision === 6 && reconcileRow &&
       reconcileRow[ledgerRows[0].indexOf('Status')] === 'COMMITTED',
  'Smart Import did not reconcile a prepared write from its durable row markers.');

backendContext.getSheetRevision_ = originalRevisionForReconcile;
backendContext.getSheetRevision_ = originalRevisionForLedger;
backendContext.getSpreadsheet_ = originalGetSpreadsheetForLedger;

backendContext.ensureUniqueProcurementPR_ = originalEnsureUniqueProcurementPR;
const uniqueCheckSheet = {
  getDataRange() {
    return { getDisplayValues() { return [
      ['No PR', 'Assign PR Date', 'Status PR', 'Procurement ID'],
      ['PR-DUP', '2026-01-15', 'ACTIVE', 'ID-ONE']
    ]; } };
  }
};
expectDenied(
  () => backendContext.ensureUniqueProcurementPR_(
    uniqueCheckSheet, 'PR-DUP', '2026-02-15', 0, 'ACTIVE'
  ),
  'ADD/EDIT allowed a duplicate No PR within the same Assign Date year.'
);
expectDenied(
  () => backendContext.ensureUniqueProcurementId_({
    getDataRange() {
      return { getDisplayValues() { return [
        ['Procurement ID'], ['ID-ONE']
      ]; } };
    }
  }, 'ID-ONE', 0),
  'ADD allowed a duplicate Procurement ID.'
);

const originalGetSheetRevision = backendContext.getSheetRevision_;
const originalEnsureMetadata = backendContext.ensureProcurementMetadataColumns_;
const originalProfile = backendContext.getCurrentUserProfile_;
const originalActor = backendContext.currentActorEmail_;
backendContext.getSheetRevision_ = () => 1;
const replacementHeaders = ['Procurement ID', 'No PR', 'Assign PR Date', 'Status PR', 'Owner Email'];
backendContext.ensureProcurementMetadataColumns_ = () => replacementHeaders;
backendContext.getCurrentUserProfile_ = () => buyerA;
backendContext.currentActorEmail_ = () => buyerA.email;
const duplicateExistingSheet = {
  getName() { return 'Admin'; },
  getDataRange() {
    return { getDisplayValues() { return [
      replacementHeaders,
      ['ID-1', 'PR-DUP', '2026-01-15', 'ACTIVE', buyerA.email],
      ['ID-2', 'PR-DUP', '2026-02-15', 'ACTIVE', buyerA.email]
    ]; } };
  }
};
expectDenied(
  () => backendContext.replaceProcurementRowsSafely_(duplicateExistingSheet, [], 1),
  'Full Procurement replacement did not detect duplicate business keys already in the sheet.'
);
const duplicateIncomingSheet = {
  getName() { return 'Admin'; },
  getLastRow() { return 1; },
  getLastColumn() { return replacementHeaders.length; },
  getDataRange() { return { getDisplayValues() { return [replacementHeaders]; } }; }
};
expectDenied(
  () => backendContext.replaceProcurementRowsSafely_(duplicateIncomingSheet, [
    { 'No PR': 'PR-NEW', 'Assign PR Date': '2026-03-01', 'Status PR': 'ACTIVE' },
    { 'No PR': 'PR-NEW', 'Assign PR Date': '2026-03-10', 'Status PR': 'ACTIVE' }
  ], 1),
  'Full Procurement replacement accepted duplicate business keys in the incoming payload.'
);
backendContext.getSheetRevision_ = originalGetSheetRevision;
backendContext.ensureProcurementMetadataColumns_ = originalEnsureMetadata;
backendContext.getCurrentUserProfile_ = originalProfile;
backendContext.currentActorEmail_ = originalActor;

backendContext.Utilities = {
  getUuid() { return 'SERVER-ACTIVITY-ID'; },
  DigestAlgorithm: { SHA_256: 'SHA_256' },
  Charset: { UTF_8: 'UTF-8' },
  computeDigest(algorithm, value) {
    return Array.from(String(value)).map(character => character.charCodeAt(0) & 255);
  },
  base64EncodeWebSafe(bytes) { return Array.from(bytes).join('-'); }
};
let activityRow = null;
backendContext.getOrCreateRecentActivitySheet_ = () => ({
  appendRow(row) { activityRow = row; },
  getLastRow() { return 2; },
  getRange() { return { setNumberFormat() {} }; }
});
const recentActivity = backendContext.logRecentActivity_({
  id: 'SPOOFED-ID',
  timestamp: '2000-01-01T00:00:00.000Z',
  type: 'PROCUREMENT',
  noPR: 'PR-A',
  user: 'Buyer B',
  userEmail: 'buyer.b@example.com',
  userRole: 'SUPER_ADMIN',
  status: 'Updated'
});
assert(activityRow && activityRow[0] === 'SERVER-ACTIVITY-ID',
  'Recent Activity accepted a client-supplied activity ID.');
assert(activityRow[1] !== '2000-01-01T00:00:00.000Z',
  'Recent Activity accepted a client-supplied timestamp.');
assert(activityRow[8] === 'Buyer A' &&
       activityRow[10] === buyerA.email &&
       activityRow[11] === 'BUYER',
  'Recent Activity accepted a spoofed user identity or role.');
expectDenied(
  () => backendContext.logRecentActivity_({
    type: 'PROCUREMENT', noPR: 'PR-B', status: 'Spoofed cross-Buyer event'
  }),
  'Buyer A logged Recent Activity against Buyer B Procurement.'
);
expectDenied(
  () => backendContext.logRecentActivity_({
    type: 'PROCUREMENT', status: 'Activity without Procurement context'
  }),
  'Buyer logged Procurement activity without a No PR context.'
);

expectDenied(
  () => backendContext.exportXlsxAsPdf_({ fileData: 'dGVzdA==' }),
  'PDF export accepted a request without Procurement context.'
);
expectDenied(
  () => backendContext.createOutlookDraftEml_({
    to: 'vendor@example.com', subject: 'Test', body: 'Test'
  }),
  'Outlook draft creation accepted a request without Procurement context.'
);

const commonSource = fs.readFileSync(path.join(root, 'core', 'core.js'), 'utf8');
const commonStart = commonSource.indexOf('(function installAuthenticatedFetch');
const commonEnd = commonSource.indexOf('})();', commonStart) + 5;
let capturedRequest = null;
const storage = values => ({ getItem(key) { return values[key] || ''; } });
const fakeResponse = { clone() { return this; }, json() { return Promise.resolve({ success: true }); } };
const browserWindow = {
  APP_CONFIG: { GAS_URL: 'https://script.google.com/macros/s/test/exec' },
  location: { href: 'https://app.example.test/' },
  fetch(input, init) {
    capturedRequest = { input, init };
    return Promise.resolve(fakeResponse);
  },
  dispatchEvent() {},
  parent: null
};
browserWindow.parent = browserWindow;
const browserContext = {
  window: browserWindow,
  sessionStorage: storage({ MSW_AUTH_TOKEN: 'token-123', MSW_ACTIVE_PROFILE: '{}' }),
  localStorage: storage({}),
  URL,
  Promise,
  JSON,
  String,
  CustomEvent: function CustomEvent() {}
};
vm.createContext(browserContext);
vm.runInContext(commonSource.slice(commonStart, commonEnd), browserContext);
await browserWindow.fetch(
  'https://script.google.com/macros/s/test/exec?sheet=Admin&_=123',
  { cache: 'no-store' }
);
const postPayload = JSON.parse(capturedRequest?.init?.body || '{}');
assert(
  capturedRequest?.input === browserWindow.APP_CONFIG.GAS_URL &&
  capturedRequest?.init?.method === 'POST' &&
  postPayload.action === 'READ_SHEET' &&
  postPayload.sheet === 'Admin' &&
  postPayload.authToken === 'token-123',
  'Authenticated GET was not converted to a token-safe POST request.'
);

console.log('Backend hardening audit OK: authentication, role boundaries, Buyer isolation, ownership immutability, and request integrity.');
