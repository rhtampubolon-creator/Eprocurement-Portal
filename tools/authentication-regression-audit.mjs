import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { createHash } from 'node:crypto';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const backendSource = fs.readFileSync(path.join(root, 'backend', 'Code.gs'), 'utf8');

const properties = {};
const context = {
  PropertiesService: {
    getScriptProperties() {
      return {
        getProperty(name) {
          return Object.prototype.hasOwnProperty.call(properties, name) ? properties[name] : null;
        },
        setProperty(name, value) {
          properties[name] = value;
        }
      };
    }
  },
  ContentService: {
    MimeType: { JSON: 'JSON' },
    createTextOutput(text) {
      return { text: text, setMimeType() { return this; } };
    }
  },
  Session: {
    getActiveUser() {
      return { getEmail() { return ''; } };
    }
  },
  console
};

vm.createContext(context);
vm.runInContext(backendSource, context);

context.Utilities = {
  DigestAlgorithm: { SHA_256: 'SHA_256' },
  Charset: { UTF_8: 'UTF_8' },
  computeDigest(algorithm, value) {
    if (algorithm !== 'SHA_256') throw new Error('Unexpected digest algorithm.');
    return Array.from(createHash('sha256').update(String(value), 'utf8').digest())
      .map(function (byte) { return byte > 127 ? byte - 256 : byte; });
  }
};

const assert = function (condition, message) {
  if (!condition) throw new Error(message);
};

const headers = [
  'User ID',
  'Email',
  'Name',
  'Phone',
  'Password Salt',
  'Password Hash',
  'Role',
  'Company ID',
  'Status',
  'Active',
  'Created At',
  'Session Token Hash',
  'Session Expires',
  'Last Login'
];

const now = Date.now();
const records = [
  {
    token: 'regression-valid-token',
    email: 'buyer.auth@example.com',
    name: 'Regression Buyer',
    role: 'BUYER',
    status: 'ACTIVE',
    active: 'TRUE',
    expires: new Date(now + 60 * 60 * 1000).toISOString()
  },
  {
    token: 'regression-expired-token',
    email: 'buyer.expired@example.com',
    name: 'Expired Buyer',
    role: 'BUYER',
    status: 'ACTIVE',
    active: 'TRUE',
    expires: new Date(now - 60 * 1000).toISOString()
  },
  {
    token: 'regression-inactive-token',
    email: 'buyer.inactive@example.com',
    name: 'Inactive Buyer',
    role: 'BUYER',
    status: 'DISABLED',
    active: 'FALSE',
    expires: new Date(now + 60 * 60 * 1000).toISOString()
  }
];

const displayRows = [headers];
records.forEach(function (record, index) {
  const row = new Array(headers.length).fill('');
  row[0] = 'USR-REG-' + String(index + 1);
  row[1] = record.email;
  row[2] = record.name;
  row[3] = '';
  row[4] = 'test-salt';
  row[5] = 'test-password-hash';
  row[6] = record.role;
  row[7] = '';
  row[8] = record.status;
  row[9] = record.active;
  row[10] = new Date(now - 24 * 60 * 60 * 1000).toISOString();
  row[11] = context.authHash_(record.token);
  row[12] = record.expires;
  row[13] = '';
  displayRows.push(row);
});

const rawRows = displayRows.map(function (row) { return row.slice(); });
const usersSheet = {
  getDataRange() {
    return {
      getDisplayValues() { return displayRows; },
      getValues() { return rawRows; }
    };
  },
  getLastRow() { return displayRows.length; }
};

context.ensureUsersSheet_ = function () { return usersSheet; };
context.getSpreadsheet_ = function () {
  return {
    getSheetByName(name) {
      return name === 'Users' ? usersSheet : null;
    }
  };
};
context.readWithScriptLock_ = function (callback) { return callback(); };
context.loadSheetData_ = function (sheetName, profile) {
  return {
    success: true,
    rows: [],
    regressionReachedReadHandler: true,
    authenticatedEmail: profile.email,
    requestedSheet: sheetName
  };
};
context.writeAuditLog_ = function () {};
context.Session = {
  getActiveUser() {
    return { getEmail() { return ''; } };
  }
};

const postReadSheet = function (authToken) {
  const body = { action: 'READ_SHEET', sheet: 'Admin' };
  if (authToken !== undefined) body.authToken = authToken;
  const output = context.doPost({
    postData: { contents: JSON.stringify(body) }
  });
  return JSON.parse(output.text);
};

const results = [];
const record = function (name, passed, detail) {
  results.push({ name: name, passed: Boolean(passed), detail: detail || '' });
  assert(passed, name + ' failed: ' + (detail || 'unexpected response'));
};

const anonymousNoToken = postReadSheet();
record(
  'Anonymous POST without authToken is rejected',
  anonymousNoToken.success === false && /Login diperlukan/i.test(anonymousNoToken.message || ''),
  anonymousNoToken.message
);

const invalidToken = postReadSheet('not-a-real-session-token');
record(
  'POST with invalid authToken is rejected',
  invalidToken.success === false && /Login diperlukan/i.test(invalidToken.message || ''),
  invalidToken.message
);

const expiredToken = postReadSheet('regression-expired-token');
record(
  'POST with expired authToken is rejected',
  expiredToken.success === false && /Login diperlukan/i.test(expiredToken.message || ''),
  expiredToken.message
);

const inactiveToken = postReadSheet('regression-inactive-token');
record(
  'POST with token belonging to inactive account is rejected',
  inactiveToken.success === false && /Akun tidak aktif|belum terdaftar/i.test(inactiveToken.message || ''),
  inactiveToken.message
);

const validToken = postReadSheet('regression-valid-token');
record(
  'POST with valid active authToken reaches authorized READ_SHEET handler',
  validToken.success === true &&
    validToken.regressionReachedReadHandler === true &&
    validToken.authenticatedEmail === 'buyer.auth@example.com',
  validToken.message || validToken.authenticatedEmail
);

// Apps Script may provide an authenticated ActiveUser identity in some
// deployment contexts. Verify this documented fallback separately so the
// test does not incorrectly claim that every tokenless request is anonymous.
context.Session = {
  getActiveUser() {
    return { getEmail() { return 'buyer.auth@example.com'; } };
  }
};
const activeUserFallback = postReadSheet();
record(
  'Tokenless request is accepted only when Apps Script supplies a registered active-user identity',
  activeUserFallback.success === true &&
    activeUserFallback.regressionReachedReadHandler === true &&
    activeUserFallback.authenticatedEmail === 'buyer.auth@example.com',
  activeUserFallback.message || activeUserFallback.authenticatedEmail
);

const failed = results.filter(function (item) { return !item.passed; });
console.log('Authentication regression audit: ' + results.length + ' checks passed.');
results.forEach(function (item) {
  console.log((item.passed ? 'PASS - ' : 'FAIL - ') + item.name);
});
if (failed.length) process.exitCode = 1;
