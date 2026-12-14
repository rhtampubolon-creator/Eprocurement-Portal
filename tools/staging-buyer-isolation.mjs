import assert from 'node:assert/strict';

const required = [
  'STAGING_WEB_APP_URL',
  'STAGING_BUYER_A_EMAIL',
  'STAGING_BUYER_A_PASSWORD',
  'STAGING_BUYER_B_EMAIL',
  'STAGING_BUYER_B_PASSWORD',
  'STAGING_BUYER_A_NO_PR',
  'STAGING_BUYER_B_NO_PR'
];
const missing = required.filter(name => !String(process.env[name] || '').trim());
if (missing.length) {
  console.error('Missing staging test configuration:', missing.join(', '));
  process.exit(2);
}

const endpoint = new URL(process.env.STAGING_WEB_APP_URL);
assert.equal(endpoint.protocol, 'https:', 'Staging Web App URL must use HTTPS.');
assert.equal(endpoint.hostname, 'script.google.com', 'Use the dedicated Google Apps Script staging Web App URL.');
assert.match(endpoint.pathname, /^\/macros\/s\/[^/]+\/exec$/, 'Use the /exec deployment URL, not /dev.');

const emailA = process.env.STAGING_BUYER_A_EMAIL.trim().toLowerCase();
const emailB = process.env.STAGING_BUYER_B_EMAIL.trim().toLowerCase();
const noPRA = process.env.STAGING_BUYER_A_NO_PR.trim();
const noPRB = process.env.STAGING_BUYER_B_NO_PR.trim();
assert.notEqual(emailA, emailB, 'Buyer A and Buyer B must be separate accounts.');
assert.notEqual(noPRA, noPRB, 'Buyer A and Buyer B fixtures must use different No PR values.');

async function api(action, payload = {}, token = '') {
  const response = await fetch(endpoint, {
    method: 'POST',
    redirect: 'follow',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ ...payload, action, ...(token ? { authToken: token } : {}) }),
    signal: AbortSignal.timeout(45000)
  });
  const raw = await response.text();
  let result;
  try { result = JSON.parse(raw); }
  catch (_) {
    throw new Error(`${action}: backend returned non-JSON response (HTTP ${response.status}).`);
  }
  if (!response.ok) throw new Error(`${action}: HTTP ${response.status}.`);
  return result;
}

function rowValue(row, names) {
  for (const name of names) {
    if (row && row[name] != null && String(row[name]).trim() !== '') return row[name];
  }
  return '';
}
function ownerEmail(row) {
  return String(rowValue(row, ['Owner Email', 'ownerEmail']) ||
    rowValue(row, ['Created By', 'createdBy']) || '').trim().toLowerCase();
}
function rowByPR(rows, noPR) {
  return (Array.isArray(rows) ? rows : []).find(row =>
    String(rowValue(row, ['No PR', 'PR No', 'PR Number', 'noPR'])).trim() === noPR
  );
}
function denied(result, label, pattern = /akses|milik sendiri|konteks procurement|import dibatalkan/i) {
  assert.equal(result && result.success, false, `${label}: backend did not deny the cross-Buyer request.`);
  assert.match(String(result.message || ''), pattern, `${label}: denial reason was unexpected: ${result.message || '(empty)'}`);
  console.log(`PASS - ${label}`);
}
function present(result, label) {
  assert.equal(result && result.success, true, `${label}: expected a successful response.`);
  console.log(`PASS - ${label}`);
}

let tokenA = '';
let tokenB = '';
let passed = 0;
try {
  const loginA = await api('LOGIN_USER', {
    email: emailA,
    password: process.env.STAGING_BUYER_A_PASSWORD,
    rememberMe: false
  });
  present(loginA, 'Buyer A login');
  tokenA = String(loginA.token || '');
  assert.ok(tokenA, 'Buyer A login did not return a session token.');
  assert.equal(String(loginA.profile?.email || '').toLowerCase(), emailA);
  assert.equal(String(loginA.profile?.role || '').toUpperCase(), 'BUYER');
  passed++;

  const loginB = await api('LOGIN_USER', {
    email: emailB,
    password: process.env.STAGING_BUYER_B_PASSWORD,
    rememberMe: false
  });
  present(loginB, 'Buyer B login');
  tokenB = String(loginB.token || '');
  assert.ok(tokenB, 'Buyer B login did not return a session token.');
  assert.equal(String(loginB.profile?.email || '').toLowerCase(), emailB);
  assert.equal(String(loginB.profile?.role || '').toUpperCase(), 'BUYER');
  passed++;

  const [dataA, dataB] = await Promise.all([
    api('READ_SHEET', { sheet: 'Admin' }, tokenA),
    api('READ_SHEET', { sheet: 'Admin' }, tokenB)
  ]);
  present(dataA, 'Buyer A reads Procurement sheet');
  present(dataB, 'Buyer B reads Procurement sheet');
  const rowA = rowByPR(dataA.rows, noPRA);
  const rowB = rowByPR(dataB.rows, noPRB);
  assert.ok(rowA, 'Buyer A fixture is not visible to Buyer A.');
  assert.ok(rowB, 'Buyer B fixture is not visible to Buyer B.');
  assert.equal(ownerEmail(rowA), emailA, 'Buyer A fixture owner does not match Buyer A.');
  assert.equal(ownerEmail(rowB), emailB, 'Buyer B fixture owner does not match Buyer B.');
  assert.equal(rowByPR(dataA.rows, noPRB), undefined, 'Buyer A can read Buyer B Procurement data.');
  assert.equal(rowByPR(dataB.rows, noPRA), undefined, 'Buyer B can read Buyer A Procurement data.');
  const idA = String(rowValue(rowA, ['Procurement ID', 'procurementId']));
  const idB = String(rowValue(rowB, ['Procurement ID', 'procurementId']));
  assert.ok(idA && idB && idA !== idB, 'Staging fixtures must have distinct Procurement IDs.');
  console.log('PASS - Buyer sheet reads are isolated by Owner Email');
  passed++;

  const descriptionB = String(rowValue(rowB, ['Description']));
  const assignDateB = rowValue(rowB, ['Assign PR Date', 'Assign PR', 'Assign Date']);
  const versionB = Number(rowValue(rowB, ['Version', 'version']) || 1);
  const baseContext = { noPR: noPRB, procurementId: idB, description: descriptionB, round: 'R0' };

  const workspaceRead = await api('loadWorkspace', baseContext, tokenA);
  denied(workspaceRead, 'Buyer A cannot read Buyer B workspace');
  passed++;

  const rebidRead = await api('loadRebidRequest', {
    noPR: noPRB,
    requestedRound: 'R3'
  }, tokenA);
  denied(rebidRead, 'Buyer A cannot read Buyer B rebid request');
  passed++;

  const documentsRead = await api('GET_PROCUREMENT_DOCUMENTS', baseContext, tokenA);
  denied(documentsRead, 'Buyer A cannot read Buyer B procurement documents');
  passed++;

  const foldersRead = await api('getFolderStructure', baseContext, tokenA);
  denied(foldersRead, 'Buyer A cannot inspect Buyer B Drive folder structure');
  passed++;

  const filesRead = await api('LIST_PROCUREMENT_FILES', {
    ...baseContext,
    folderType: '01. PR Approval'
  }, tokenA);
  denied(filesRead, 'Buyer A cannot list Buyer B procurement files');
  passed++;

  const uploadAttempt = await api('uploadFile', {
    ...baseContext,
    fileName: 'staging-security-probe.txt',
    fileData: ''
  }, tokenA);
  denied(uploadAttempt, 'Buyer A upload is blocked before any Drive write', /milik sendiri|konteks procurement|akses/i);
  passed++;

  const editAttempt = await api('EDIT', {
    sheet: 'Admin',
    originalPR: noPRB,
    data: {
      procurementId: idB,
      '__version': versionB + 999999,
      'No PR': noPRB
    }
  }, tokenA);
  denied(editAttempt, 'Buyer A cannot edit Buyer B row', /milik sendiri|akses edit|akses/i);
  passed++;

  const noteAttempt = await api('UPDATE_PROCUREMENT_NOTE', {
    sheet: 'Admin',
    noPR: noPRB,
    procurementId: idB,
    note: String(rowValue(rowB, ['Note']) || ''),
    expectedVersion: versionB + 999999
  }, tokenA);
  denied(noteAttempt, 'Buyer A cannot update Buyer B note', /milik sendiri|akses edit|akses/i);
  passed++;

  if (assignDateB) {
    const importAttempt = await api('BATCH_IMPORT_PROCUREMENT_BY_BUYER', {
      sheet: 'Admin',
      expectedRevision: Number(dataB.revision || 0),
      clientMutationId: 'STAGING-SECURITY-' + Date.now(),
      rows: [{ ...rowB, 'No PR': noPRB, 'Assign PR Date': assignDateB }]
    }, tokenA);
    denied(importAttempt, 'Buyer A Smart Import cannot claim Buyer B row', /import dibatalkan|milik|konflik/i);
    passed++;
  } else {
    console.log('SKIP - Smart Import ownership probe requires Assign PR Date on Buyer B fixture');
  }

  const workspaceB = await api('loadWorkspace', baseContext, tokenB);
  present(workspaceB, 'Buyer B can read own workspace context');
  if (workspaceB.found) {
    const workspaceWrite = await api('SAVE_WORKSPACE', {
      ...baseContext,
      version: Number(workspaceB.version || 0) + 999999,
      data: workspaceB.data || {}
    }, tokenA);
    denied(workspaceWrite, 'Buyer A cannot write Buyer B workspace');
    passed++;
  } else {
    console.log('SKIP - Workspace write probe requires an existing Buyer B workspace fixture');
  }

  const overdueA = await api('GET_OVERDUE', {}, tokenA);
  const overdueB = await api('GET_OVERDUE', {}, tokenB);
  present(overdueA, 'Buyer A overdue query');
  present(overdueB, 'Buyer B overdue query');
  assert.equal(rowByPR(overdueA.rows, noPRB), undefined, 'Buyer A overdue query exposed Buyer B data.');
  assert.equal(rowByPR(overdueB.rows, noPRA), undefined, 'Buyer B overdue query exposed Buyer A data.');
  const expectedBOverdue = String(process.env.STAGING_BUYER_B_OVERDUE_NO_PR || '').trim();
  if (expectedBOverdue) {
    assert.ok(rowByPR(overdueB.rows, expectedBOverdue), 'Buyer B overdue fixture is not visible to Buyer B.');
    assert.equal(rowByPR(overdueA.rows, expectedBOverdue), undefined, 'Buyer A can see Buyer B overdue fixture.');
  }
  console.log('PASS - Overdue query does not cross Buyer boundaries');
  passed++;

  const deleteSentinel = String(process.env.STAGING_BUYER_B_DELETE_SENTINEL_NO_PR || '').trim();
  const deleteConfirmed = String(process.env.STAGING_DELETE_SENTINEL_CONFIRMED || '').trim();
  if (deleteSentinel && deleteConfirmed === 'YES_DELETE_TEST_SENTINEL') {
    const sentinel = rowByPR(dataB.rows, deleteSentinel);
    assert.ok(sentinel, 'Delete sentinel must be visible to Buyer B.');
    assert.equal(ownerEmail(sentinel), emailB, 'Delete sentinel must be owned by Buyer B.');
    const sentinelId = String(rowValue(sentinel, ['Procurement ID', 'procurementId']));
    const deleteAttempt = await api('DELETE', {
      sheet: 'Admin',
      originalPR: deleteSentinel,
      procurementId: sentinelId
    }, tokenA);
    denied(deleteAttempt, 'Buyer A cannot delete the dedicated Buyer B staging sentinel', /milik sendiri|akses delete|akses/i);
    const verifyB = await api('READ_SHEET', { sheet: 'Admin' }, tokenB);
    assert.ok(rowByPR(verifyB.rows, deleteSentinel), 'Delete sentinel disappeared after cross-Buyer delete attempt.');
    console.log('PASS - Buyer B delete sentinel remains intact');
    passed++;
  } else {
    console.log('SKIP - Destructive DELETE probe not enabled; set a dedicated disposable sentinel and explicit confirmation to run it');
  }

  console.log(`STAGING CROSS-BUYER SECURITY E2E PASSED: ${passed} assertions.`);
} finally {
  if (tokenA) {
    try { await api('LOGOUT_USER', {}, tokenA); } catch (_) {}
  }
  if (tokenB) {
    try { await api('LOGOUT_USER', {}, tokenB); } catch (_) {}
  }
}
