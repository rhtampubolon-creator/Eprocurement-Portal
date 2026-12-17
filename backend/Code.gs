/**
 * PROCUREMENT ADMIN - GOOGLE APPS SCRIPT BACKEND (LENGKAP) — v3.5.19
 *
 * Fitur:
 * 1. Load sheet Admin / Company dan sheet lain melalui doGet.
 * 2. Save seluruh data Admin melalui payload { sheet, rows }.
 * 3. ADD / EDIT / DELETE Procurement.
 * 4. ADD_COMPANY / EDIT_COMPANY / DELETE_COMPANY.
 * 5. Create / refresh struktur folder procurement.
 * 6. Membaca link setiap folder dokumen tanpa subfolder round.
 * 7. Upload file atau isi folder ke lokasi yang dipilih.
 * 8. Workspace terintegrasi BidderList / RFQ / CQS per No PR dan round.
 * 9. Backup extended rebid mulai R3.
 *
 * Setelah mengganti kode:
 * Deploy > Manage deployments > Edit > New version > Deploy.
 */

const APP_VERSION = "3.5.19";

/* =========================================================
   ENVIRONMENT & SECRET CONFIGURATION

   Nilai sensitif tidak lagi ditulis di source code. Isi melalui:
   Apps Script > Project Settings > Script Properties.

   Properti database (default sudah diarahkan ke empat file pengguna,
   tetapi dapat dioverride melalui Script Properties):
   - CORE_SPREADSHEET_ID
   - OPERATION_SPREADSHEET_ID
   - ACTIVITY_SPREADSHEET_ID
   - SECURITY_SPREADSHEET_ID
   - AGREEMENT_TRACKER_SPREADSHEET_ID

   Properti wajib untuk fitur Drive/dokumen:
   - PROCUREMENT_ROOT_FOLDER_ID
   - MULTIPLE_EMAIL_TC_FOLDER_ID
   - MASTER_TEMPLATE_FOLDER_ID
   - ITEM_REFERENCE_SPREADSHEET_ID

   Properti opsional:
   - APP_ENV = DEVELOPMENT | STAGING | PRODUCTION
   - ROLE_ENFORCEMENT_ENABLED = true | false
   - DEVELOPMENT_ADMIN_EMAILS = email1@domain.com,email2@domain.com
========================================================= */

function scriptProperty_(name, fallbackValue) {
  const value = PropertiesService.getScriptProperties().getProperty(name);
  return value == null || String(value).trim() === ""
    ? String(fallbackValue == null ? "" : fallbackValue)
    : String(value).trim();
}

function scriptBooleanProperty_(name, fallbackValue) {
  const value = scriptProperty_(name, fallbackValue ? "true" : "false").toLowerCase();
  return value === "true" || value === "1" || value === "yes";
}

function requiredScriptProperty_(name) {
  const value = scriptProperty_(name, "");
  if (!value) {
    throw new Error(
      "Konfigurasi Script Property '" + name + "' belum diisi. " +
      "Buka Apps Script > Project Settings > Script Properties."
    );
  }
  return value;
}

const APP_ENV = scriptProperty_("APP_ENV", "PRODUCTION").toUpperCase();

function environmentScriptProperty_(name, fallbackValue) {
  if (APP_ENV === "STAGING") {
    return requiredScriptProperty_("STAGING_" + name);
  }
  return scriptProperty_(name, fallbackValue);
}


// Production hardening. Jalankan setupProductionSecurity_() satu kali dari
// Apps Script editor sebelum deployment production. Secret tidak dikembalikan
// ke frontend dan hanya disimpan pada Script Properties.
function setupProductionSecurity_() {
  if (APP_ENV === "STAGING") {
    throw new Error("Jangan jalankan setupProductionSecurity_ pada project STAGING.");
  }
  const props = PropertiesService.getScriptProperties();
  props.setProperty("APP_ENV", "PRODUCTION");
  props.setProperty("ROLE_ENFORCEMENT_ENABLED", "true");
  if (!String(props.getProperty("AUTH_PEPPER") || "").trim()) {
    props.setProperty("AUTH_PEPPER", authRandomToken_() + authRandomToken_());
  }
  if (!String(props.getProperty("LOGIN_MAX_ATTEMPTS") || "").trim()) props.setProperty("LOGIN_MAX_ATTEMPTS", "5");
  if (!String(props.getProperty("LOGIN_LOCK_SECONDS") || "").trim()) props.setProperty("LOGIN_LOCK_SECONDS", "900");
  if (!String(props.getProperty("SESSION_HOURS") || "").trim()) props.setProperty("SESSION_HOURS", "8");
  if (!String(props.getProperty("REMEMBER_SESSION_HOURS") || "").trim()) props.setProperty("REMEMBER_SESSION_HOURS", "72");
  if (!String(props.getProperty("PASSWORD_HASH_ITERATIONS") || "").trim()) props.setProperty("PASSWORD_HASH_ITERATIONS", "6000");
  return {
    success: true,
    appEnv: "PRODUCTION",
    roleEnforcement: true,
    authPepperConfigured: true,
    message: "Production security properties configured. Deploy a New Version after running this function."
  };
}

// Public wrappers supaya fungsi security muncul pada dropdown Run di Apps Script editor.
// Helper dengan akhiran underscore tetap dipertahankan agar tidak dapat dipanggil
// langsung dari client-side google.script.run.
function setupProductionSecurity() {
  return setupProductionSecurity_();
}

function productionSecurityStatus() {
  return productionSecurityStatus_();
}

function productionSecurityStatus_() {
  const props = PropertiesService.getScriptProperties();
  return {
    success: true,
    environment: APP_ENV,
    roleEnforcement: ROLE_ENFORCEMENT_ENABLED,
    authPepperConfigured: Boolean(String(props.getProperty("AUTH_PEPPER") || "").trim()),
    loginMaxAttempts: Number(scriptProperty_("LOGIN_MAX_ATTEMPTS", "5")),
    loginLockSeconds: Number(scriptProperty_("LOGIN_LOCK_SECONDS", "900")),
    sessionHours: Number(scriptProperty_("SESSION_HOURS", "8")),
    rememberSessionHours: Number(scriptProperty_("REMEMBER_SESSION_HOURS", "72"))
  };
}

// Database EProcurement. Agreement Tracker memiliki spreadsheet terpisah dari Core Master.
// Nilai di bawah adalah default dari file yang diberikan pengguna dan tetap dapat dioverride melalui Script Properties.
// SPREADSHEET_ID lama dipertahankan sebagai fallback kompatibilitas.
const LEGACY_SPREADSHEET_ID = APP_ENV === "STAGING"
  ? ""
  : scriptProperty_("SPREADSHEET_ID", "");
const CORE_SPREADSHEET_ID = environmentScriptProperty_(
  "CORE_SPREADSHEET_ID",
  LEGACY_SPREADSHEET_ID || "1vZPcwjbkw0SORY7jAb5exmErIs5rp-uatYugxMXwt3A"
);
const OPERATION_SPREADSHEET_ID = environmentScriptProperty_(
  "OPERATION_SPREADSHEET_ID",
  "12nzZY-xDRsmUHfsT6ksrS_X-v4AnU4bkXuQxoVWsQeU"
);
const ACTIVITY_SPREADSHEET_ID = environmentScriptProperty_(
  "ACTIVITY_SPREADSHEET_ID",
  "1vnmkotagO3gtCj1IqoZz5GbPB_BEKZ1Y3RZQ37IuL9Q"
);
const SECURITY_SPREADSHEET_ID = environmentScriptProperty_(
  "SECURITY_SPREADSHEET_ID",
  "1xvDtGoluXyKJu3k9VFhw-7vPva7HeXq6KF5avwYeCvM"
);
const AGREEMENT_TRACKER_SPREADSHEET_ID = environmentScriptProperty_(
  "AGREEMENT_TRACKER_SPREADSHEET_ID",
  "1mt8IVTkDlrRB9Z6AaB3BfO1yTzVZEkOe3alqsn14QHI"
);

// Alias lama untuk status/diagnostik yang masih membaca SPREADSHEET_ID.
const SPREADSHEET_ID = CORE_SPREADSHEET_ID;
const PROCUREMENT_ROOT_FOLDER_ID = environmentScriptProperty_("PROCUREMENT_ROOT_FOLDER_ID", "");
const MULTIPLE_EMAIL_TC_FOLDER_ID = environmentScriptProperty_("MULTIPLE_EMAIL_TC_FOLDER_ID", "");

// Folder master permanen untuk template dokumen Procurement.
// Template di folder ini hanya dibaca. File aslinya tidak diubah atau ditimpa.
const MASTER_TEMPLATE_FOLDER_ID = environmentScriptProperty_("MASTER_TEMPLATE_FOLDER_ID", "");
const MASTER_TEMPLATE_DEFINITIONS = {
  BIDDERLIST: {
    aliases: ["Bidderlist.xlsx", "BidderList.xlsx"],
    keyword: "bidderlist"
  },
  RFQ: {
    aliases: ["RFQ.xlsx"],
    keyword: "rfq"
  },
  CQS: {
    aliases: ["CQS.xlsx"],
    keyword: "cqs"
  }
};

const DEFAULT_SHEET_NAME = "Admin";
const DEFAULT_COMPANY_SHEET_NAME = "Company";
const MAX_ROUND = 5;
const NORMAL_MAX_ROUND = 2;
const DOCUMENT_WORKSPACE_SHEET_NAME = "Procurement Workspace";
// Google Sheets membatasi isi satu sel sekitar 50.000 karakter. Workspace CQS
// dengan 4-10 vendor dapat melewati batas tersebut, sehingga JSON disimpan
// bertahap: bagian pertama di kolom Data JSON (D), sisanya mulai kolom H.
const WORKSPACE_JSON_CHUNK_SIZE = 45000;
const REBID_REQUEST_SHEET_NAME = "Rebid Requests";
const RECENT_ACTIVITY_SHEET_NAME = "Recent Activity";
const AUDIT_LOG_SHEET_NAME = "Audit Log";
const MAX_POST_BODY_CHARS = 15000000;
const MAX_UPLOAD_BYTES = 10000000;
const USERS_SHEET_NAME = "Users";
let CURRENT_REQUEST_AUTH_TOKEN = "";

/**
 * Cari profil (nama, no HP) dari akun Google yang sedang login, dicocokkan
 * lewat sheet "Users" (kolom: Email, Name, Phone). Kalau sheet atau baris
 * yang cocok tidak ada, name/phone dikembalikan kosong -- frontend akan
 * fallback ke 'Signature Buyer'/PIC seperti sebelumnya.
 *
 * PRASYARAT supaya Session.getActiveUser().getEmail() terisi:
 * Web App harus di-deploy dengan "Execute as: User accessing the web app"
 * dan "Who has access" dibatasi ke domain/organisasi Anda (bukan "Anyone").
 */
function normalizeRole_(value) {
  const role = String(value || "").trim().toUpperCase().replace(/[\s-]+/g, "_");
  const aliases = {
    ADMIN: "PROCUREMENT_ADMIN",
    SUPERADMIN: "SUPER_ADMIN",
    PROCUREMENT: "PROCUREMENT_ADMIN",
    PROCUREMENTADMIN: "PROCUREMENT_ADMIN",
    COMPANY: "VENDOR",
    SUPPLIER: "VENDOR",
    CONTRACTADMIN: "CONTRACT",
    CONTRACT_ADMIN: "CONTRACT",
    CONTRACTMANAGEMENT: "CONTRACT",
    CONTRACT_MANAGEMENT: "CONTRACT"
  };
  return aliases[role] || role;
}

function parseActiveFlag_(value, fallbackValue) {
  const text = String(value == null ? "" : value).trim().toLowerCase();
  if (!text) return Boolean(fallbackValue);
  return ["true", "1", "yes", "y", "active", "aktif"].indexOf(text) >= 0;
}

function permissionsForRole_(role) {
  return (ROLE_PERMISSIONS[normalizeRole_(role)] || []).slice();
}

function roleHasPermission_(profile, permission) {
  if (!permission) return false;
  const permissions = Array.isArray(profile && profile.permissions)
    ? profile.permissions
    : permissionsForRole_(profile && profile.role);
  if (permissions.indexOf("*") >= 0) return true;

  const alternatives = String(permission).split("|").map(function (item) {
    return String(item || "").trim();
  }).filter(Boolean);
  return alternatives.some(function (item) {
    return permissions.indexOf(item) >= 0;
  });
}



const USER_HEADERS = [
  "User ID", "Email", "Name", "Phone", "Password Salt", "Password Hash",
  "Role", "Company ID", "Status", "Active", "Created At", "Approved At",
  "Approved By", "Last Login", "Session Token Hash", "Session Expires"
];

const VENDOR_REQUESTS_SHEET_NAME = "Vendor Requests";
const VENDOR_REQUEST_HEADERS = [
  "Request ID", "Company Name", "PIC Name", "Vendor Email", "Vendor Contact",
  "Category", "Reason", "Priority", "Status", "Buyer Email", "Buyer Name",
  "Created At", "Updated At", "Assigned Admin", "Admin Note", "Buyer Note",
  "Processed By", "Notification Read At", "Version"
];

function ensureVendorRequestsSheet_() {
  const ss = getSpreadsheet_(VENDOR_REQUESTS_SHEET_NAME);
  let sheet = ss.getSheetByName(VENDOR_REQUESTS_SHEET_NAME);
  if (!sheet) sheet = ss.insertSheet(VENDOR_REQUESTS_SHEET_NAME);
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, VENDOR_REQUEST_HEADERS.length).setValues([VENDOR_REQUEST_HEADERS]);
    sheet.setFrozenRows(1);
    return sheet;
  }
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getDisplayValues()[0]
    .map(function (value) { return String(value || "").trim(); });
  const map = userHeaderMap_(headers);
  let changed = false;
  if (map.version == null || map.version < 0) {
    headers.push("Version");
    sheet.getRange(1, headers.length).setValue("Version");
    changed = true;
  }
  const refreshed = userHeaderMap_(headers), lastRow = sheet.getLastRow();
  if (lastRow >= 2 && refreshed.requestid >= 0 && refreshed.version >= 0) {
    const count = lastRow - 1;
    const ids = sheet.getRange(2, refreshed.requestid + 1, count, 1).getDisplayValues();
    const range = sheet.getRange(2, refreshed.version + 1, count, 1);
    const versions = range.getValues();
    let updated = false;
    for (let i = 0; i < count; i++) {
      const exists = String(ids[i][0] || "").trim() !== "";
      const current = Number(versions[i][0]);
      if (exists && (!Number.isSafeInteger(current) || current < 1)) {
        versions[i][0] = 1;
        updated = true;
      } else if (!exists) versions[i][0] = "";
    }
    if (updated) {
      range.setValues(versions);
      try { range.setNumberFormat("0"); } catch (ignore) {}
      changed = true;
    }
  }
  if (changed) bumpSheetRevision_(VENDOR_REQUESTS_SHEET_NAME);
  return sheet;
}

function requireVendorRequestUser_(allowedRoles) {
  const profile = getCurrentUserProfile_();
  const role = normalizeRole_(profile.role);
  if (!profile.found || !profile.active || allowedRoles.indexOf(role) < 0) {
    throw new Error("Anda tidak memiliki akses ke Vendor Requests.");
  }
  return profile;
}

function vendorRequestObject_(headers, row) {
  const m = userHeaderMap_(headers);
  const value = function(key) { return m[key] >= 0 ? String(row[m[key]] || "").trim() : ""; };
  return {
    requestId:value("requestid"), companyName:value("companyname"), picName:value("picname"),
    vendorEmail:value("vendoremail"), vendorContact:value("vendorcontact"), category:value("category"),
    reason:value("reason"), priority:value("priority"), status:value("status"), buyerEmail:value("buyeremail"),
    buyerName:value("buyername"), createdAt:value("createdat"), updatedAt:value("updatedat"),
    assignedAdmin:value("assignedadmin"), adminNote:value("adminnote"), buyerNote:value("buyernote"),
    processedBy:value("processedby"), notificationReadAt:value("notificationreadat"),
    version:Number(value("version")) || 0
  };
}

function createVendorRequest_(body) {
  const buyer = requireVendorRequestUser_(["BUYER"]);
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const companyName=String(body.companyName||"").trim(), picName=String(body.picName||"").trim();
    const vendorEmail=String(body.vendorEmail||"").trim().toLowerCase(), vendorContact=String(body.vendorContact||"").trim();
    if(companyName.length<3) throw new Error("Nama perusahaan minimal 3 karakter.");
    if(picName.length<3) throw new Error("Nama PIC minimal 3 karakter.");
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(vendorEmail)) throw new Error("Email vendor tidak valid.");
    if(vendorContact.length<8) throw new Error("Nomor kontak vendor tidak valid.");
    const sheet=ensureVendorRequestsSheet_(), headers=sheet.getRange(1,1,1,sheet.getLastColumn()).getDisplayValues()[0];
    const map=userHeaderMap_(headers), row=new Array(headers.length).fill("");
    const set=function(key,val){ if(map[key]>=0) row[map[key]]=val; };
    set("requestid","VR-"+Utilities.getUuid()); set("companyname",companyName); set("picname",picName);
    set("vendoremail",vendorEmail); set("vendorcontact",vendorContact); set("category",String(body.category||"").trim());
    set("reason",String(body.reason||"").trim()); set("priority",String(body.priority||"NORMAL").trim().toUpperCase());
    set("status","PENDING REVIEW"); set("buyeremail",buyer.email); set("buyername",buyer.name); set("createdat",new Date()); set("updatedat",new Date()); set("version",1);
    sheet.appendRow(sanitizeSpreadsheetRow_(row));
    const revision = bumpSheetRevision_(VENDOR_REQUESTS_SHEET_NAME);
    return {success:true,message:"Permintaan penambahan vendor berhasil dikirim.",requestId:row[map.requestid],version:1,revision:revision};
  } finally {
    try { lock.releaseLock(); } catch (ignore) {}
  }
}

function listVendorRequests_() {
  const profile=requireVendorRequestUser_(["BUYER","PROCUREMENT_ADMIN","SUPER_ADMIN","USER"]), role=normalizeRole_(profile.role);
  const sheet=ensureVendorRequestsSheet_(), values=sheet.getDataRange().getDisplayValues();
  if(values.length<2) return {success:true,requests:[],unreadCount:0,revision:getSheetRevision_(VENDOR_REQUESTS_SHEET_NAME)};
  const requests=[];
  for(let r=1;r<values.length;r++) {
    const item=vendorRequestObject_(values[0],values[r]);
    if(role==="BUYER" && item.buyerEmail.toLowerCase()!==String(profile.email||"").toLowerCase()) continue;
    requests.push(item);
  }
  const unreadCount=role==="BUYER" ? requests.filter(function(item){return item.updatedAt && !item.notificationReadAt && item.status!=="PENDING REVIEW";}).length : requests.filter(function(item){return item.status==="PENDING REVIEW";}).length;
  return {success:true,requests:requests.reverse(),unreadCount:unreadCount,revision:getSheetRevision_(VENDOR_REQUESTS_SHEET_NAME)};
}

function updateVendorRequest_(body) {
  const admin=requireVendorRequestUser_(["PROCUREMENT_ADMIN","SUPER_ADMIN"]);
  const lock=LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const allowed=["IN REVIEW","NEED BUYER INFO","INVITATION SENT","WAITING VENDOR DATA","UNDER VERIFICATION","APPROVED","REJECTED","ACTIVE"];
    const status=String(body.status||"").trim().toUpperCase(), requestId=String(body.requestId||"").trim();
    if(!requestId) throw new Error("Request ID wajib diisi.");
    if(allowed.indexOf(status)<0) throw new Error("Status permintaan tidak valid.");
    const sheet=ensureVendorRequestsSheet_();
    const values=sheet.getDataRange().getDisplayValues(), map=userHeaderMap_(values[0]);
    if(map.requestid<0 || map.status<0 || map.version<0) throw new Error("Struktur kolom Vendor Requests tidak lengkap.");
    const matches=[];
    for(let i=1;i<values.length;i++) if(String(values[i][map.requestid]||"").trim()===requestId) matches.push(i+1);
    if(matches.length>1) throw new Error("Request ID duplikat ditemukan. Update dibatalkan.");
    if(!matches.length) throw new Error("Permintaan vendor tidak ditemukan.");
    const rowNumber=matches[0], displayRow=values[rowNumber-1], currentVersion=Number(displayRow[map.version]||0);
    const conflict=expectedVersionConflict_(body.expectedVersion,currentVersion,"Vendor Request",displayRow[map.processedby]||"",displayRow[map.updatedat]||"");
    if(conflict) return conflict;
    const currentStatus=String(displayRow[map.status]||"").trim().toUpperCase();
    if(currentStatus==="ACTIVE" && status!=="ACTIVE") throw new Error("Vendor yang sudah ACTIVE tidak dapat dikembalikan ke tahap permintaan. Kelola statusnya melalui Vendor Management.");
    if(status==="ACTIVE" && currentStatus!=="APPROVED" && currentStatus!=="ACTIVE") throw new Error("Vendor hanya dapat diaktifkan setelah permintaan berstatus APPROVED.");
    if(status==="ACTIVE" && currentStatus==="APPROVED") activateVendorFromRequest_(values[0],displayRow);

    const row=sheet.getRange(rowNumber,1,1,values[0].length).getValues()[0];
    row[map.status]=sanitizeSpreadsheetCell_(status);
    row[map.adminnote]=sanitizeSpreadsheetCell_(String(body.adminNote||"").trim());
    row[map.assignedadmin]=sanitizeSpreadsheetCell_(String(body.assignedAdmin||admin.email||admin.name).trim());
    row[map.processedby]=sanitizeSpreadsheetCell_(admin.email||admin.name);
    row[map.updatedat]=new Date();
    row[map.notificationreadat]="";
    row[map.version]=currentVersion+1;
    sheet.getRange(rowNumber,1,1,row.length).setValues([sanitizeSpreadsheetRow_(row)]);
    const revision=bumpSheetRevision_(VENDOR_REQUESTS_SHEET_NAME);
    return {success:true,message:"Status permintaan vendor berhasil diperbarui.",version:currentVersion+1,revision:revision};
  } finally {
    try { lock.releaseLock(); } catch (ignore) {}
  }
}

function activateVendorFromRequest_(requestHeaders, requestRow) {
  const request=vendorRequestObject_(requestHeaders,requestRow);
  const sheet=getSpreadsheet_(DEFAULT_COMPANY_SHEET_NAME).getSheetByName(DEFAULT_COMPANY_SHEET_NAME);
  if(!sheet) throw new Error("Sheet Company belum tersedia.");
  ensureCompanyVersionColumn_(sheet);
  const headers=sheet.getRange(1,1,1,sheet.getLastColumn()).getDisplayValues()[0], map=userHeaderMap_(headers);
  const values=sheet.getLastRow()>1?sheet.getRange(2,1,sheet.getLastRow()-1,sheet.getLastColumn()).getDisplayValues():[];
  const companyKey=String(request.companyName||"").trim().toLowerCase(), emailKey=String(request.vendorEmail||"").trim().toLowerCase();
  for(let i=0;i<values.length;i++) {
    const existingCompany=map.companyname>=0?String(values[i][map.companyname]||"").trim().toLowerCase():"";
    const existingEmail=map.email>=0?String(values[i][map.email]||"").trim().toLowerCase():"";
    const sameCompany=Boolean(companyKey && existingCompany===companyKey);
    const sameEmail=Boolean(emailKey && existingEmail===emailKey);
    if(sameCompany && sameEmail) return {success:true,alreadyExists:true,message:"Vendor sudah terdaftar; aktivasi tidak membuat duplikat."};
    if(sameCompany || sameEmail) throw new Error("Nama perusahaan atau email vendor sudah digunakan oleh vendor lain.");
  }
  const row=new Array(headers.length).fill(""); const set=function(key,val){if(map[key]>=0)row[map[key]]=val;};
  set("companyname",request.companyName); set("email",request.vendorEmail); set("customercontact",request.picName);
  set("companyphone",request.vendorContact); set("corebusiness",request.category); set("statusregister","REGISTERED"); set("companystatus","ACTIVE"); set("version",1);
  sheet.appendRow(sanitizeSpreadsheetRow_(row));
  const revision=bumpSheetRevision_(DEFAULT_COMPANY_SHEET_NAME);
  return {success:true,created:true,version:1,revision:revision};
}

function markVendorNotificationsRead_() {
  const buyer = requireVendorRequestUser_(["BUYER"]);
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const sheet = ensureVendorRequestsSheet_(), range = sheet.getDataRange();
    const values = range.getValues(), headers = range.getDisplayValues()[0] || [];
    if (values.length < 2) return { success: true };
    const map = userHeaderMap_(headers);
    if (map.version < 0 || map.notificationreadat < 0) throw new Error("Struktur Version atau Notification Read At Vendor Requests tidak lengkap.");
    const now = new Date();
    let changed = false;
    for (let i = 1; i < values.length; i++) {
      const row = values[i];
      const owner = String(row[map.buyeremail] || "").trim().toLowerCase();
      const status = String(row[map.status] || "").trim().toUpperCase();
      if (owner === buyer.email.toLowerCase() && status !== "PENDING REVIEW" && !row[map.notificationreadat]) {
        row[map.notificationreadat] = now;
        row[map.version] = (Number(row[map.version]) || 1) + 1;
        sheet.getRange(i + 1, 1, 1, row.length).setValues([sanitizeSpreadsheetRow_(row)]);
        changed = true;
      }
    }
    const revision = changed ? bumpSheetRevision_(VENDOR_REQUESTS_SHEET_NAME) : getSheetRevision_(VENDOR_REQUESTS_SHEET_NAME);
    return { success: true, revision: revision };
  } finally {
    try { lock.releaseLock(); } catch (ignore) {}
  }
}

function ensureUsersSheet_() {
  const ss = getSpreadsheet_(USERS_SHEET_NAME);
  let sheet = ss.getSheetByName(USERS_SHEET_NAME);
  if (!sheet) sheet = ss.insertSheet(USERS_SHEET_NAME);
  if (sheet.getLastRow() === 0) sheet.getRange(1, 1, 1, USER_HEADERS.length).setValues([USER_HEADERS]);
  const existing = sheet.getRange(1, 1, 1, Math.max(sheet.getLastColumn(), 1)).getDisplayValues()[0];
  const normalized = existing.map(function(h){ return String(h||"").trim().toLowerCase().replace(/[\s_-]+/g, ""); });
  USER_HEADERS.forEach(function(header){
    const key = header.toLowerCase().replace(/[\s_-]+/g, "");
    if (normalized.indexOf(key) < 0) { existing.push(header); normalized.push(key); }
  });
  sheet.getRange(1, 1, 1, existing.length).setValues([existing]);
  return sheet;
}

function authHex_(bytes) {
  return bytes.map(function(b){ const n=(b+256)%256; return (n<16?'0':'')+n.toString(16); }).join('');
}
function authHash_(value) { return authHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(value||""), Utilities.Charset.UTF_8)); }
function authRandomToken_() { return Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, ''); }
function authPepper_() {
  const configured = String(PropertiesService.getScriptProperties().getProperty("AUTH_PEPPER") || "").trim();
  if (configured) return configured;
  if (APP_ENV === "PRODUCTION") {
    throw new Error("Security configuration incomplete. Run setupProductionSecurity_() in Apps Script, then deploy a New Version.");
  }
  return "MSW-EPROC-CHANGE-ME";
}
function authPasswordHashV1_(password, salt, pepper) {
  let value = String(salt||"") + ":" + String(password||"") + ":" + String(pepper||"");
  for (let i=0;i<1200;i++) value = authHash_(value);
  return value;
}
function authPasswordHashLegacy_(password, salt) {
  // Hanya untuk migrasi akun lama yang memakai fallback bawaan.
  return authPasswordHashV1_(password, salt, "MSW-EPROC-CHANGE-ME");
}
function authPasswordHash_(password, salt) {
  const secret = authPepper_();
  const iterations = Math.max(3000, Math.min(20000, Number(scriptProperty_("PASSWORD_HASH_ITERATIONS", "6000")) || 6000));
  let value = String(salt||"") + ":" + String(password||"") + ":" + secret;
  for (let i=0;i<iterations;i++) value = authHash_(secret + ":" + value + ":" + salt);
  return "v2$" + value;
}
function authVerifyPassword_(password, salt, storedHash) {
  const stored = String(storedHash || "");
  if (stored.indexOf("v2$") === 0) {
    return { valid: authPasswordHash_(password, salt) === stored, migrate: false };
  }
  // Kompatibilitas V1: dahulu hash tidak memiliki prefix. Coba pepper
  // yang sekarang dikonfigurasi, lalu fallback bawaan lama untuk migrasi.
  const currentPepperValid = authPasswordHashV1_(password, salt, authPepper_()) === stored;
  const legacyValid = currentPepperValid || authPasswordHashLegacy_(password, salt) === stored;
  return { valid: legacyValid, migrate: legacyValid };
}
function loginRateKey_(email) {
  return "LOGIN_GUARD_" + authHash_(String(email || "").trim().toLowerCase()).slice(0, 32);
}
function readLoginGuard_(email) {
  const raw = CacheService.getScriptCache().get(loginRateKey_(email));
  if (!raw) return { attempts: 0, lockedUntil: 0 };
  try { return JSON.parse(raw); } catch (_) { return { attempts: 0, lockedUntil: 0 }; }
}
function writeLoginGuard_(email, guard) {
  const ttl = Math.max(60, Math.min(21600, Number(scriptProperty_("LOGIN_LOCK_SECONDS", "900")) || 900));
  CacheService.getScriptCache().put(loginRateKey_(email), JSON.stringify(guard || {}), ttl);
}
function assertLoginAllowed_(email) {
  const guard = readLoginGuard_(email);
  const now = Date.now();
  if (Number(guard.lockedUntil || 0) > now) {
    const seconds = Math.max(1, Math.ceil((Number(guard.lockedUntil) - now) / 1000));
    throw new Error("Terlalu banyak percobaan login. Coba lagi dalam " + Math.ceil(seconds / 60) + " menit.");
  }
}
function recordLoginFailure_(email) {
  const maxAttempts = Math.max(3, Math.min(10, Number(scriptProperty_("LOGIN_MAX_ATTEMPTS", "5")) || 5));
  const lockSeconds = Math.max(60, Math.min(21600, Number(scriptProperty_("LOGIN_LOCK_SECONDS", "900")) || 900));
  const guard = readLoginGuard_(email);
  const attempts = Number(guard.attempts || 0) + 1;
  const lockedUntil = attempts >= maxAttempts ? Date.now() + lockSeconds * 1000 : 0;
  writeLoginGuard_(email, { attempts: attempts, lockedUntil: lockedUntil });
}
function clearLoginFailures_(email) {
  CacheService.getScriptCache().remove(loginRateKey_(email));
}
function userHeaderMap_(headers) {
  const map={}; headers.forEach(function(h,i){ map[String(h||"").trim().toLowerCase().replace(/[\s_-]+/g,"")]=i; }); return map;
}
function userRecordByEmail_(email) {
  const sheet=ensureUsersSheet_(); const values=sheet.getDataRange().getDisplayValues(); const map=userHeaderMap_(values[0]);
  const target=String(email||"").trim().toLowerCase();
  for(let r=1;r<values.length;r++) if(String(values[r][map.email]||"").trim().toLowerCase()===target) return {sheet:sheet,row:r+1,values:values[r],map:map,headers:values[0]};
  return null;
}
function userRecordByToken_(token) {
  if (!token) return null;

  const tokenHash = authHash_(token);
  const sheet = ensureUsersSheet_();
  const range = sheet.getDataRange();

  // Display values untuk data teks.
  const displayValues = range.getDisplayValues();

  // Raw values penting untuk membaca Date secara benar.
  const rawValues = range.getValues();

  const map = userHeaderMap_(displayValues[0]);

  for (let r = 1; r < displayValues.length; r++) {

    const storedHash = String(
      displayValues[r][map.sessiontokenhash] || ""
    ).trim();

    if (storedHash !== tokenHash) continue;

    // Baca Session Expires dari RAW VALUE, bukan display text.
    const rawExpiry = rawValues[r][map.sessionexpires];

    const expiry = rawExpiry instanceof Date
      ? rawExpiry
      : new Date(rawExpiry);

    if (
      !expiry ||
      isNaN(expiry.getTime()) ||
      expiry.getTime() < Date.now()
    ) {
      return null;
    }

    return {
      sheet: sheet,
      row: r + 1,
      values: displayValues[r],
      map: map,
      headers: displayValues[0]
    };
  }

  return null;
}
function profileFromUserRecord_(record) {
  if(!record) return {success:true,email:"",name:"",phone:"",role:"",companyId:"",status:"",active:false,found:false,permissions:[]};
  const v=record.values,m=record.map; const role=normalizeRole_(v[m.role]||"");
  return {success:true,email:String(v[m.email]||"").trim().toLowerCase(),name:String(v[m.name]||"").trim(),phone:String(v[m.phone]||"").trim(),role:role,companyId:String(v[m.companyid]||"").trim(),status:String(v[m.status]||"").trim().toUpperCase(),active:parseActiveFlag_(v[m.active],false),found:true,permissions:permissionsForRole_(role)};
}
function registerUser_(body) {
  const name=String(body.name||"").trim(), phone=String(body.phone||"").trim(), email=String(body.email||"").trim().toLowerCase(), password=String(body.password||"");
  if(name.length<3) throw new Error("Full Name must contain at least 3 characters.");
  if(!/^\+?[0-9][0-9\s-]{8,18}$/.test(phone)) throw new Error("Mobile Number is not valid.");
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Email is not valid.");
  if(password.length<10) throw new Error("Password must contain at least 10 characters.");
  if(!/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/[0-9]/.test(password)) throw new Error("Password must contain uppercase, lowercase, and a number.");
  const salt=authRandomToken_().slice(0,32), passwordHash=authPasswordHash_(password,salt);
  const lock=LockService.getScriptLock(); lock.waitLock(30000);
  try {
    if(userRecordByEmail_(email)) throw new Error("This email is already registered.");
    const sheet=ensureUsersSheet_(); const headers=sheet.getRange(1,1,1,sheet.getLastColumn()).getDisplayValues()[0]; const map=userHeaderMap_(headers); const row=new Array(headers.length).fill("");
    const set=function(k,val){ if(map[k]>=0) row[map[k]]=val; };
    set('userid','USR-'+Utilities.getUuid()); set('email',email); set('name',name); set('phone',phone); set('passwordsalt',salt); set('passwordhash',passwordHash); set('status','PENDING'); set('active',false); set('createdat',new Date());
    sheet.appendRow(sanitizeSpreadsheetRow_(row));
  } finally {
    try { lock.releaseLock(); } catch (ignore) {}
  }
  return {success:true,status:'PENDING',message:'Registration submitted. Your account is waiting for Super Admin approval.'};
}
function loginUser_(body) {
  const email=String(body.email||"").trim().toLowerCase(), password=String(body.password||"");
  if(!email || !password) throw new Error("Email or password is incorrect.");
  assertLoginAllowed_(email);
  const record=userRecordByEmail_(email);
  if(!record) { recordLoginFailure_(email); throw new Error("Email or password is incorrect."); }
  const v=record.values,m=record.map;
  const verification=authVerifyPassword_(password,v[m.passwordsalt],String(v[m.passwordhash]||""));
  if(!verification.valid) { recordLoginFailure_(email); throw new Error("Email or password is incorrect."); }
  const status=String(v[m.status]||"").trim().toUpperCase(); const active=parseActiveFlag_(v[m.active],false);
  if(status==='PENDING' || !active) throw new Error("Your account is awaiting Super Admin approval.");
  clearLoginFailures_(email);
  if(verification.migrate) {
    record.sheet.getRange(record.row,m.passwordhash+1).setValue(authPasswordHash_(password,v[m.passwordsalt]));
  }
  const token=authRandomToken_();
  const normalHours=Math.max(1,Math.min(24,Number(scriptProperty_("SESSION_HOURS","8"))||8));
  const rememberHours=Math.max(normalHours,Math.min(168,Number(scriptProperty_("REMEMBER_SESSION_HOURS","72"))||72));
  const expiry=new Date(Date.now()+(body.rememberMe?rememberHours:normalHours)*60*60*1000);
  record.sheet.getRange(record.row,m.sessiontokenhash+1).setValue(authHash_(token));
  record.sheet.getRange(record.row,m.sessionexpires+1).setValue(expiry);
  record.sheet.getRange(record.row,m.lastlogin+1).setValue(new Date());
  return {success:true,token:token,expires:expiry.toISOString(),profile:profileFromUserRecord_(record)};
}
function logoutUser_(body) {
  const record=userRecordByToken_(String(body.authToken||CURRENT_REQUEST_AUTH_TOKEN||"")); if(record){ record.sheet.getRange(record.row,record.map.sessiontokenhash+1).clearContent(); record.sheet.getRange(record.row,record.map.sessionexpires+1).clearContent(); }
  return {success:true};
}

function requireSuperAdmin_() {
  const profile = getCurrentUserProfile_();
  if (!profile.found || !profile.active || normalizeRole_(profile.role) !== "SUPER_ADMIN") throw new Error("Akses hanya tersedia untuk Super Admin.");
  return profile;
}
function listPendingUsers_() {
  requireSuperAdmin_();
  const sheet=ensureUsersSheet_(), values=sheet.getDataRange().getDisplayValues();
  if(values.length<2) return {success:true,users:[]};
  const map=userHeaderMap_(values[0]), users=[];
  for(let r=1;r<values.length;r++) {
    const row=values[r]; if(String(row[map.status]||"").trim().toUpperCase()!=="PENDING") continue;
    users.push({userId:String(row[map.userid]||"").trim(),email:String(row[map.email]||"").trim(),name:String(row[map.name]||"").trim(),phone:String(row[map.phone]||"").trim(),createdAt:String(row[map.createdat]||"").trim()});
  }
  return {success:true,users:users};
}
function reviewPendingUser_(body) {
  const admin=requireSuperAdmin_();
  const lock=LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const email=String(body.email||"").trim().toLowerCase();
    const decision=String(body.decision||"").trim().toUpperCase();
    const role=normalizeRole_(body.role||"BUYER");
    if(!email) throw new Error("Email pengguna wajib diisi.");
    if(["APPROVE","REJECT"].indexOf(decision)<0) throw new Error("Keputusan approval tidak valid.");
    if(decision==="APPROVE" && ["SUPER_ADMIN","PROCUREMENT_ADMIN","BUYER","CONTRACT","USER","VENDOR"].indexOf(role)<0) throw new Error("Role pengguna tidak valid.");
    const record=userRecordByEmail_(email);
    if(!record) throw new Error("Pengguna tidak ditemukan.");
    if(String(record.values[record.map.status]||"").trim().toUpperCase()!=="PENDING") throw new Error("Pendaftaran ini sudah diproses.");
    const set=function(key,value){if(record.map[key]>=0) record.sheet.getRange(record.row,record.map[key]+1).setValue(sanitizeSpreadsheetCell_(value));};
    if(decision==="APPROVE") {
      set("role",role);
      set("companyid",String(body.companyId||((role==="BUYER"||role==="USER")?"INTERNAL":"")).trim());
      set("status","APPROVED");
      set("active",true);
    } else {
      set("role","");
      set("companyid","");
      set("status","REJECTED");
      set("active",false);
    }
    set("approvedat",new Date());
    set("approvedby",admin.email||admin.name||"SUPER_ADMIN");
    return {success:true,message:decision==="APPROVE"?"Akun berhasil disetujui.":"Pendaftaran berhasil ditolak."};
  } finally {
    try { lock.releaseLock(); } catch (ignore) {}
  }
}

function getCurrentUserProfile_() {
  const tokenRecord = userRecordByToken_(CURRENT_REQUEST_AUTH_TOKEN);
  if (tokenRecord) return profileFromUserRecord_(tokenRecord);
  const email = String(Session.getActiveUser().getEmail() || "").trim().toLowerCase();
  const result = {
    success: true,
    email: email,
    name: "",
    phone: "",
    role: "",
    companyId: "",
    active: false,
    found: false,
    permissions: []
  };

  const sheet = getSpreadsheet_(USERS_SHEET_NAME).getSheetByName(USERS_SHEET_NAME);
  if (sheet && sheet.getLastRow() >= 2) {
    const values = sheet.getDataRange().getDisplayValues();
    const headers = values[0].map(function (h) {
      return String(h || "").trim().toLowerCase().replace(/[\s_-]+/g, "");
    });
    const emailCol = headers.indexOf("email");
    const nameCol = headers.indexOf("name");
    const phoneCol = headers.indexOf("phone");
    const roleCol = headers.indexOf("role");
    const companyCol = headers.indexOf("companyid") >= 0
      ? headers.indexOf("companyid")
      : headers.indexOf("nocompany");
    const activeCol = headers.indexOf("active");

    if (email && emailCol >= 0) {
      for (let i = 1; i < values.length; i++) {
        if (String(values[i][emailCol] || "").trim().toLowerCase() !== email) continue;

        result.found = true;
        result.name = nameCol >= 0 ? String(values[i][nameCol] || "").trim() : "";
        result.phone = phoneCol >= 0 ? String(values[i][phoneCol] || "").trim() : "";
        result.role = normalizeRole_(roleCol >= 0 ? values[i][roleCol] : "BUYER") || "BUYER";
        result.companyId = companyCol >= 0 ? String(values[i][companyCol] || "").trim() : "";
        result.active = activeCol >= 0 ? parseActiveFlag_(values[i][activeCol], true) : true;
        break;
      }
    }
  }

  if (
    APP_ENV === "DEVELOPMENT" &&
    email &&
    DEVELOPMENT_ADMIN_EMAILS.indexOf(email) >= 0
  ) {
    result.found = true;
    result.role = "SUPER_ADMIN";
    result.active = true;
  }

  result.permissions = permissionsForRole_(result.role);
  return result;
}

function authorizeAction_(action, payload) {
  const normalizedAction = String(action || "").trim();
  if (!normalizedAction || !Object.prototype.hasOwnProperty.call(ACTION_PERMISSIONS, normalizedAction)) {
    throw new Error("Action tidak dikenali atau tidak diizinkan.");
  }

  if (!ROLE_ENFORCEMENT_ENABLED) {
    return getCurrentUserProfile_();
  }

  const profile = getCurrentUserProfile_();
  if (!profile.email) {
    throw new Error("Login diperlukan. Gunakan akun perusahaan yang terdaftar.");
  }
  if (!profile.found || !profile.active) {
    throw new Error("Akun belum terdaftar atau sudah dinonaktifkan.");
  }

  const permission = ACTION_PERMISSIONS[normalizedAction];
  if (permission && !roleHasPermission_(profile, permission)) {
    throw new Error(
      "Akses ditolak untuk role " + (profile.role || "UNKNOWN") +
      ". Permission yang diperlukan: " + permission + "."
    );
  }
  return profile;
}

/**
 * Defense in depth untuk role USER.
 * USER boleh membaca seluruh data seperti Super Admin, tetapi tidak boleh
 * menjalankan action yang mengubah data.
 */
function assertUserReadOnlyAction_(profile, action) {
  if (normalizeRole_(profile && profile.role) !== "USER") return;

  const allowedReadOnlyPostActions = [
    "getFolderStructure",
    "GET_PROCUREMENT_DOCUMENTS",
    "LIST_PROCUREMENT_FILES",
    "LOOKUP_ITEM_NUMBER"
  ];

  if (allowedReadOnlyPostActions.indexOf(String(action || "").trim()) >= 0) return;
  throw new Error("Akun USER bersifat view-only. Perubahan data tidak diizinkan.");
}

function authorizeRead_(resource, sheetName) {
  if (!ROLE_ENFORCEMENT_ENABLED) return getCurrentUserProfile_();

  const profile = getCurrentUserProfile_();
  if (!profile.email) throw new Error("Login diperlukan.");
  if (!profile.found || !profile.active) throw new Error("Akun tidak aktif atau belum terdaftar.");

  if (resource === "sheet") {
    const name = String(sheetName || "").trim();
    if (name === DEFAULT_SHEET_NAME) {
      if (
        !roleHasPermission_(profile, "procurement.view_all") &&
        !roleHasPermission_(profile, "procurement.view_own")
      ) throw new Error("Anda tidak memiliki akses ke data Procurement.");
    } else if (name === DEFAULT_COMPANY_SHEET_NAME) {
      if (
        !roleHasPermission_(profile, "company.view") &&
        !roleHasPermission_(profile, "company.view_own")
      ) throw new Error("Anda tidak memiliki akses ke data Company.");
    } else if (name === "Contract") {
      if (!roleHasPermission_(profile, "contract.view")) {
        throw new Error("Anda tidak memiliki akses ke data Contract.");
      }
    } else if (name === "Agreement Tracker") {
      if (!roleHasPermission_(profile, "agreement.tracker.view")) {
        throw new Error("Anda tidak memiliki akses ke Agreement Tracker.");
      }
    }
  }

  if (resource === "workspace" && !roleHasPermission_(profile, "workspace.manage|workspace.view")) {
    throw new Error("Anda tidak memiliki akses ke workspace Procurement.");
  }
  if (resource === "activity" && !roleHasPermission_(profile, "activity.view")) {
    throw new Error("Anda tidak memiliki akses ke Recent Activity.");
  }
  if (resource === "agreementTracker" && !roleHasPermission_(profile, "agreement.tracker.view")) {
    throw new Error("Anda tidak memiliki akses ke Agreement Tracker.");
  }
  return profile;
}

function isAllowedClientSheet_(sheetName) {
  return CLIENT_SHEET_WHITELIST.indexOf(String(sheetName || "").trim()) >= 0;
}

function assertAllowedClientSheet_(sheetName) {
  const name = String(sheetName || "").trim();
  if (!isAllowedClientSheet_(name)) {
    throw new Error("Akses langsung ke sheet '" + name + "' tidak diizinkan.");
  }
  return name;
}

function actionNeedsScriptLock_(action, body) {
  const readOnlyActions = [
    "LOOKUP_ITEM_NUMBER"
  ];
  if (readOnlyActions.indexOf(String(action || "").trim()) >= 0) return false;
  return Boolean(action || (body && body.sheet && Array.isArray(body.rows)));
}

// Referensi historis Item Number untuk RFQ (read-only lookup).
// Spreadsheet sumber tidak diubah oleh E-Procurement.
const ITEM_REFERENCE_SPREADSHEET_ID = environmentScriptProperty_("ITEM_REFERENCE_SPREADSHEET_ID", "");
const ITEM_REFERENCE_PREFERRED_SHEETS = ["Report", "List of WS"];
const ITEM_REFERENCE_REPORT_GID = 1701097814;
const ITEM_REFERENCE_LIST_WS_GID = 0;

// DEVELOPMENT tetap dapat dipakai oleh admin untuk stabilisasi.
// STAGING/PRODUCTION sebaiknya mengaktifkan ROLE_ENFORCEMENT_ENABLED.
const MULTI_USER_FOUNDATION_ENABLED = true;
const ROLE_ENFORCEMENT_ENABLED = APP_ENV === "PRODUCTION" || APP_ENV === "STAGING"
  ? true
  : scriptBooleanProperty_("ROLE_ENFORCEMENT_ENABLED", true);

// Konfigurasi STAGING harus fail-closed dan tidak boleh fallback ke database produksi.
const STAGING_ENVIRONMENT_VALIDATION = validateStagingEnvironment_();

const DEVELOPMENT_ADMIN_EMAILS = scriptProperty_(
  "DEVELOPMENT_ADMIN_EMAILS",
  ""
).split(",").map(function (email) {
  return String(email || "").trim().toLowerCase();
}).filter(Boolean);

function validateStagingEnvironment_() {
  if (APP_ENV !== "STAGING") return { success: true, skipped: true };

  if (!ROLE_ENFORCEMENT_ENABLED) {
    throw new Error("ROLE_ENFORCEMENT_ENABLED wajib true pada STAGING.");
  }
  const marker = requiredScriptProperty_("STAGING_DATASET_MARKER");
  if (marker !== "MSW_EPROCUREMENT_STAGING_ONLY") {
    throw new Error("STAGING_DATASET_MARKER harus bernilai MSW_EPROCUREMENT_STAGING_ONLY.");
  }
  requiredScriptProperty_("AUTH_PEPPER");

  const databaseIds = [
    CORE_SPREADSHEET_ID,
    OPERATION_SPREADSHEET_ID,
    ACTIVITY_SPREADSHEET_ID,
    SECURITY_SPREADSHEET_ID,
    AGREEMENT_TRACKER_SPREADSHEET_ID
  ].map(function (value) { return String(value || "").trim(); });
  if (databaseIds.some(function (value) { return !value; })) {
    throw new Error("Semua STAGING spreadsheet ID wajib dikonfigurasi.");
  }
  if (new Set(databaseIds).size !== databaseIds.length) {
    throw new Error("STAGING spreadsheet ID harus menunjuk ke lima database terpisah.");
  }

  const productionDefaults = [
    "1vZPcwjbkw0SORY7jAb5exmErIs5rp-uatYugxMXwt3A",
    "12nzZY-xDRsmUHfsT6ksrS_X-v4AnU4bkXuQxoVWsQeU",
    "1vnmkotagO3gtCj1IqoZz5GbPB_BEKZ1Y3RZQ37IuL9Q",
    "1xvDtGoluXyKJu3k9VFhw-7vPva7HeXq6KF5avwYeCvM",
    "1mt8IVTkDlrRB9Z6AaB3BfO1yTzVZEkOe3alqsn14QHI"
  ];
  if (databaseIds.some(function (id) { return productionDefaults.indexOf(id) >= 0; })) {
    throw new Error("STAGING tidak boleh menggunakan spreadsheet ID default produksi.");
  }

  [
    PROCUREMENT_ROOT_FOLDER_ID,
    MULTIPLE_EMAIL_TC_FOLDER_ID,
    MASTER_TEMPLATE_FOLDER_ID
  ].forEach(function (id) {
    if (!String(id || "").trim()) {
      throw new Error("Semua STAGING folder ID wajib dikonfigurasi.");
    }
  });

  if (ITEM_REFERENCE_SPREADSHEET_ID && databaseIds.indexOf(ITEM_REFERENCE_SPREADSHEET_ID) >= 0) {
    throw new Error("STAGING item reference harus terpisah dari database aplikasi.");
  }
  return { success: true, environment: "STAGING", roleEnforcement: true };
}

const ROLE_PERMISSIONS = {
  SUPER_ADMIN: ["*"],
  // USER = tampilan/data setara Super Admin, tetapi tanpa permission mutasi.
  USER: [
    "procurement.view_all", "procurement.overdue.view_all",
    "company.view", "vendor.view", "contract.view",
    "agreement.tracker.view",
    "workspace.view", "document.view",
    "activity.view", "ai.admin_reminder",
    "vendor.request.view_all"
  ],
  PROCUREMENT_ADMIN: [
    "company.view", "company.edit_own", "company.manage",
    "workspace.manage", "document.manage",
    "activity.view", "activity.write",
    "ai.admin_reminder", "vendor.request.manage",
    "procurement.overdue.view_all"
  ],
  BUYER: [
    "procurement.view_own", "procurement.create", "procurement.edit_own",
    "procurement.import_own", "procurement.delete_own",
    "company.view", "vendor.view", "vendor.request.create",
    "workspace.manage", "document.manage", "activity.view", "activity.write", "contract.view"
  ],
  CONTRACT: [
    "company.view", "contract.view", "contract.manage",
    "agreement.tracker.view", "agreement.tracker.manage",
    "activity.view", "activity.write"
  ],
  VENDOR: [
    "company.view_own", "company.edit_own"
  ]
};

const ACTION_PERMISSIONS = {
  ADD: "procurement.create",
  EDIT: "procurement.edit_all|procurement.edit_own",
  UPDATE_PROCUREMENT_NOTE: "procurement.edit_all|procurement.edit_own",
  DELETE: "procurement.delete|procurement.delete_own",
  DELETE_ROW: "procurement.delete|procurement.delete_own",
  CLEAR_OWN_PROCUREMENT: "procurement.delete_own",
  BATCH_REPLACE_PROCUREMENT: "procurement.import",
  BATCH_IMPORT_PROCUREMENT_BY_BUYER: "procurement.import|procurement.import_own",
  NORMALIZE_PROCUREMENT_DATES: "procurement.import",
  MIGRATE_PROCUREMENT_IDENTIFIERS: "procurement.import",

  ADD_COMPANY: "company.manage",
  EDIT_COMPANY: "company.manage|company.edit_own",
  DELETE_COMPANY: "company.manage",

  REPLACE_CONTRACTS: "contract.manage",
  REPLACE_AGREEMENT_TRACKER: "agreement.tracker.manage",
  ADD_AGREEMENT_TRACKER: "agreement.tracker.manage",
  EDIT_AGREEMENT_TRACKER: "agreement.tracker.manage",
  DELETE_AGREEMENT_TRACKER: "agreement.tracker.manage",

  SAVE_WORKSPACE: "workspace.manage",
  SAVE_BIDDERLIST_TO_PROCUREMENT: "procurement.edit_all|procurement.edit_own",
  SAVE_REBID_REQUEST: "procurement.edit_all|procurement.edit_own",

  createFolder: "document.manage",
  ensureFolderStructure: "document.manage",
  uploadFile: "document.manage",
  exportPdf: "document.manage",
  CREATE_OUTLOOK_DRAFT_EML: "document.manage",
  getFolderStructure: "document.manage|document.view",
  GET_PROCUREMENT_DOCUMENTS: "document.manage|document.view",
  LIST_PROCUREMENT_FILES: "document.manage|document.view",
  LOOKUP_ITEM_NUMBER: "workspace.manage|workspace.view",

  LOG_ACTIVITY: "activity.write"
};

const CLIENT_SHEET_WHITELIST = [
  DEFAULT_SHEET_NAME,
  DEFAULT_COMPANY_SHEET_NAME,
  "Contract",
  "Agreement Tracker"
];

const PROCUREMENT_METADATA_HEADERS = [
  "Procurement ID",
  "Owner Name",
  "Owner NIP",
  "Owner Email",
  "Version",
  "Created At",
  "Created By",
  "Updated At",
  "Updated By",
  "Last Import Mutation ID"
];

const PROCUREMENT_IMPORT_LEDGER_SHEET_NAME = "Procurement Import Ledger";
const PROCUREMENT_IMPORT_LEDGER_HEADERS = [
  "Mutation Key", "Actor Email", "Client Mutation ID", "Payload Fingerprint",
  "Status", "Base Revision", "Target Revision", "Prepared Key Count",
  "Prepared Keys Fingerprint", "Result JSON", "Created At", "Updated At", "Error Message"
];

const PROCUREMENT_SYSTEM_HEADERS = [
  "PR Year",
  "USD/IDR Rate",
  "USD/IDR Rate Date",
  "USD/IDR Source",
  "USD/IDR Locked",
  "BidderList Saved Date",
  "BidderList Saved By"
];

// Format tanggal bisnis Procurement di Google Sheet.
// Nilai disimpan sebagai Date asli agar Add, Edit, dan Import konsisten.
const PROCUREMENT_DATE_NUMBER_FORMAT = "dd mmm yyyy";
const PROCUREMENT_DATE_HEADER_KEYS = {
  assigndate: true,
  assignpr: true,
  assignprdate: true,
  usdidrratedate: true,
  cqscreatedate: true,
  cqscreateddate: true,
  cqsapprovaldate: true,
  pocreatedate: true,
  podeldate: true,
  podeliverydate: true,
  actualporeleasedate: true,
  actualpodeldate: true,
  actualpodeliverydate: true,
  actualreceivedpo: true,
  actualreceivedpogrndate: true,
  grndate: true
};

const PROCUREMENT_MAIN_FOLDERS = [
  "01. PR Approval",
  "02. Bidderlist",
  "03. CQS",
  "04. PO",
  "05. Contract"
];

// Semua round berada dalam folder dokumen yang sama. R0/R1/R2 dan round
// lanjutan dibedakan melalui nama file, bukan subfolder Drive.
const PROCUREMENT_ROUND_FOLDERS = {};


/* =========================================================
   AGREEMENT TRACKER
========================================================= */
const AGREEMENT_TRACKER_HEADERS = ["Work Order","Description","Vendor","Buyer","User","Assigned To","Start Date","Due Date","% Complete","Status","Remarks","To Do"];
function ensureAgreementTrackerSheet_(){
  const ss=getSpreadsheet_("Agreement Tracker");
  let sheet=ss.getSheetByName("Agreement Tracker");

  // Spreadsheet Agreement Tracker pengguna menunjuk ke gid=0. Jika tab pertama
  // masih bernama Sheet1/nama lain, gunakan tab gid=0 tersebut dan ubah namanya
  // menjadi Agreement Tracker agar load/import/edit/delete selalu menuju tab yang sama.
  if(!sheet){
    const sheets=ss.getSheets();
    for(let i=0;i<sheets.length;i++){
      if(Number(sheets[i].getSheetId())===0){ sheet=sheets[i]; break; }
    }
    if(!sheet && sheets.length) sheet=sheets[0];
    if(sheet) sheet.setName("Agreement Tracker");
    else sheet=ss.insertSheet("Agreement Tracker");
  }

  if(sheet.getLastRow()===0) sheet.getRange(1,1,1,AGREEMENT_TRACKER_HEADERS.length).setValues([AGREEMENT_TRACKER_HEADERS]);
  else {
    const headers=sheet.getRange(1,1,1,Math.max(sheet.getLastColumn(),1)).getDisplayValues()[0];
    if(!headers.some(h=>String(h||"").trim())) sheet.getRange(1,1,1,AGREEMENT_TRACKER_HEADERS.length).setValues([AGREEMENT_TRACKER_HEADERS]);
  }
  sheet.setFrozenRows(1);
  return sheet;
}
function listAgreementUsers_(){
  const sheet=ensureUsersSheet_(); const values=sheet.getDataRange().getDisplayValues();
  if(values.length<2)return {success:true,users:[]};
  const map=userHeaderMap_(values[0]), users=[];
  for(let i=1;i<values.length;i++){
    const r=values[i], name=String(r[map.name]||"").trim(), email=String(r[map.email]||"").trim(), role=normalizeRole_(r[map.role]||"");
    const active=parseActiveFlag_(r[map.active],true), status=String(r[map.status]||"").trim().toUpperCase();
    if(!name || !active || (status && status!=="APPROVED")) continue;
    users.push({name,email,role});
  }
  return {success:true,users:users};
}
function agreementRowValues_(data){
  return AGREEMENT_TRACKER_HEADERS.map(h=>h==="% Complete"?Math.max(0,Math.min(100,Number(data[h])||0)):sanitizeSpreadsheetCell_(String(data[h]??"")));
}
function assertUniqueAgreementWorkOrder_(values, workOrder, excludedRowNumber) {
  const key = String(workOrder == null ? "" : workOrder).trim().toLowerCase();
  if (!key) return [];
  const source = Array.isArray(values) ? values : [];
  const matches = [];
  for (let index = 1; index < source.length; index++) {
    if (index + 1 === Number(excludedRowNumber || 0)) continue;
    if (String(source[index][0] || "").trim().toLowerCase() === key) matches.push(index + 1);
  }
  if (matches.length > 1) {
    throw new Error("Work Order '" + String(workOrder).trim() + "' memiliki lebih dari satu record (" +
      matches.slice(0, 5).join(", ") + "). Operasi dibatalkan sampai duplikasi diperbaiki.");
  }
  return matches;
}

function addAgreementTracker_(data){



  const sheet=ensureAgreementTrackerSheet_(); const work=String(data["Work Order"]||"").trim();
  if(!work) throw new Error("Work Order wajib diisi.");
  const values=sheet.getDataRange().getDisplayValues();
  // Idempotent upsert, tetapi jangan menebak record jika sheet sudah memiliki duplikasi.
  const matches = assertUniqueAgreementWorkOrder_(values, work, 0);
  if (matches.length === 1) {
    sheet.getRange(matches[0],1,1,AGREEMENT_TRACKER_HEADERS.length).setValues([agreementRowValues_(data)]);
    return {success:true,message:"Agreement Tracker sudah ada dan telah disinkronkan.",rowCount:sheet.getLastRow()-1,revision:bumpSheetRevision_(sheet.getName())};
  }
  sheet.appendRow(agreementRowValues_(data));
  return {success:true,message:"Agreement Tracker berhasil ditambahkan.",rowCount:sheet.getLastRow()-1,revision:bumpSheetRevision_(sheet.getName())};
}
function findAgreementRow_(values, workOrder, description){
  const targetWork=String(workOrder||"").trim().toLowerCase();
  const targetDesc=String(description||"").trim().toLowerCase();
  for(let i=1;i<values.length;i++){
    const rowWork=String(values[i][0]||"").trim().toLowerCase();
    const rowDesc=String(values[i][1]||"").trim().toLowerCase();
    if(targetWork && rowWork===targetWork)return i+1;
    if(!targetWork && targetDesc && !rowWork && rowDesc===targetDesc)return i+1;
  }
  return -1;
}
function editAgreementTracker_(data, originalWorkOrder, originalDescription){
  const sheet=ensureAgreementTrackerSheet_(); const old=String(originalWorkOrder||"").trim(); const work=String(data["Work Order"]||"").trim();
  const values=sheet.getDataRange().getDisplayValues();
  const oldMatches = assertUniqueAgreementWorkOrder_(values, old, 0);
  let rowNumber = oldMatches.length === 1 ? oldMatches[0] : findAgreementRow_(values,old,originalDescription);
  // Kompatibilitas Pending Sync versi lama: bila identitas lama tidak ditemukan,
  // cari Work Order terbaru. Jika tetap tidak ada, perlakukan sebagai Add (upsert).
  if(rowNumber<0 && work) {
    const newMatches = assertUniqueAgreementWorkOrder_(values, work, 0);
    rowNumber = newMatches.length === 1 ? newMatches[0] : findAgreementRow_(values,work,data["Description"]||"");
  }
  if(rowNumber<0){
    if(!work) throw new Error("Work Order wajib diisi.");
    sheet.appendRow(agreementRowValues_(data));
    return {success:true,message:"Agreement Tracker berhasil disinkronkan sebagai data baru.",revision:bumpSheetRevision_(sheet.getName())};
  }
  if(work){for(let i=1;i<values.length;i++) if(i+1!==rowNumber && String(values[i][0]||"").trim().toLowerCase()===work.toLowerCase()) throw new Error("Work Order baru sudah digunakan.");}
  sheet.getRange(rowNumber,1,1,AGREEMENT_TRACKER_HEADERS.length).setValues([agreementRowValues_(data)]);
  return {success:true,message:"Agreement Tracker berhasil diperbarui.",revision:bumpSheetRevision_(sheet.getName())};
}
function deleteAgreementTracker_(workOrder, description){
  const sheet=ensureAgreementTrackerSheet_(); const values=sheet.getDataRange().getDisplayValues();
  const matches = assertUniqueAgreementWorkOrder_(values, workOrder, 0);
  const rowNumber = matches.length === 1 ? matches[0] : findAgreementRow_(values,workOrder,description);
  if(rowNumber>0){sheet.deleteRow(rowNumber);return {success:true,message:"Agreement Tracker berhasil dihapus.",revision:bumpSheetRevision_(sheet.getName())};}
  // Delete dibuat idempotent agar replay queue lama tidak gagal terus-menerus.
  return {success:true,message:"Agreement Tracker sudah tidak ada; tidak ada perubahan tambahan.",revision:getSheetRevision_(sheet.getName())};
}

/* =========================================================
   WEB APP ENTRY POINT
========================================================= */

function doGet(e) {
  try {
    e = e || {};
    e.parameter = e.parameter || {};

    // Token sesi tidak boleh berada pada query string karena URL dapat tercatat
    // pada browser history, proxy, dan access log. Frontend v3.5.18 mengubah
    // seluruh GET terautentikasi menjadi POST JSON secara otomatis.
    if (String(e.parameter.authToken || "").trim()) {
      throw new Error("Token login tidak boleh dikirim melalui URL. Gunakan POST terautentikasi.");
    }
    CURRENT_REQUEST_AUTH_TOKEN = "";

    const action = String(e.parameter.action || "").trim();

    if (action === "loadAll") {
      authorizeRead_("sheet", DEFAULT_SHEET_NAME);
      return jsonOutput_(readWithScriptLock_(function () { return loadAllData_(); }));
    }

    if (action === "GET_OVERDUE") {
      const profile = authorizeProcurementOverdueRead_();
      return jsonOutput_(readWithScriptLock_(function () { return loadProcurementOverdueData_(profile); }));
    }

    if (action === "loadWorkspace") {
      authorizeRead_("workspace");
      return jsonOutput_(readWithScriptLock_(function () {
        return loadWorkspaceData_(
          e.parameter.noPR || "",
          e.parameter.round || "R0",
          e.parameter.procurementId || ""
        );
      }));
    }

    if (action === "loadRebidRequest") {
      authorizeRead_("workspace");
      return jsonOutput_(readWithScriptLock_(function () {
        return loadRebidRequest_(e.parameter.noPR || "", e.parameter.requestedRound || "R3");
      }));
    }

    if (action === "loadRecentActivity") {
      authorizeRead_("activity");
      return jsonOutput_(readWithScriptLock_(function () { return loadRecentActivity_(e.parameter.limit || 50); }));
    }

    if (action === "multiUserStatus") {
      return jsonOutput_({ success: true, status: "ONLINE", loginRequired: true });
    }

    if (action === "securityStatus") {
      requireSuperAdmin_();
      return jsonOutput_(productionSecurityStatus_());
    }

    if (action === "buildFileName") {
      return jsonOutput_({
        success: true,
        fileName: buildProcurementDocumentFileName_(
          e.parameter.documentType || "BIDDERLIST",
          e.parameter
        )
      });
    }

    if (action === "getUsdIdrRate") {
      return jsonOutput_(getUsdIdrRate_());
    }

    if (action === "getCurrentUserProfile") {
      return jsonOutput_(readWithScriptLock_(function () { return getCurrentUserProfile_(); }));
    }

    if (action === "listAgreementUsers") {
      authorizeRead_("agreementTracker");
      return jsonOutput_(readWithScriptLock_(function () { return listAgreementUsers_(); }));
    }

    if (action === "listPendingUsers") {
      return jsonOutput_(readWithScriptLock_(function () { return listPendingUsers_(); }));
    }

    if (action === "LIST_VENDOR_REQUESTS") {
      return jsonOutput_(readWithScriptLock_(function () { return listVendorRequests_(); }));
    }

    if (action === "getMasterTemplate") {
      authorizeRead_("workspace");
      return jsonOutput_(getMasterTemplate_(
        e.parameter.templateType ||
        e.parameter.type ||
        e.parameter.fileName ||
        ""
      ));
    }

    if (action === "listMasterTemplates") {
      authorizeRead_("workspace");
      return jsonOutput_(listMasterTemplates_());
    }

    // Dipakai untuk mengecek apakah Web App online.
    if (!e.parameter.sheet) {
      return jsonOutput_({
        success: true,
        status: "ONLINE",
        loginRequired: true,
        timestamp: new Date().toISOString()
      });
    }

    const sheetName = assertAllowedClientSheet_(
      String(e.parameter.sheet || DEFAULT_SHEET_NAME).trim()
    );
    const profile = authorizeRead_("sheet", sheetName);
    return jsonOutput_(readWithScriptLock_(function () { return loadSheetData_(sheetName, profile); }));

  } catch (error) {
    return jsonOutput_({
      success: false,
      message: errorMessage_(error),
      rows: []
    });
  }
}

function doPost(e) {
  let lock = null;
  let body = {};
  let effectiveAction = "";
  let profile = null;

  try {
    const bodyText = e && e.postData ? e.postData.contents : "{}";
    if (String(bodyText || "").length > MAX_POST_BODY_CHARS) {
      throw new Error("Payload terlalu besar. Batas request adalah sekitar 15 MB.");
    }
    body = JSON.parse(bodyText || "{}");

    const action = String(body.action || "").trim();
    CURRENT_REQUEST_AUTH_TOKEN = String(body.authToken || "").trim();

    // Read actions menggunakan POST agar token tidak pernah masuk ke URL.
    if (action === "HEALTH_CHECK" || action === "multiUserStatus") {
      return jsonOutput_({ success: true, status: "ONLINE", loginRequired: true, timestamp: new Date().toISOString() });
    }
    if (action === "READ_SHEET") {
      const sheetName = assertAllowedClientSheet_(String(body.sheet || DEFAULT_SHEET_NAME).trim());
      const readProfile = authorizeRead_("sheet", sheetName);
      return jsonOutput_(readWithScriptLock_(function () { return loadSheetData_(sheetName, readProfile); }));
    }
    if (action === "loadAll") {
      authorizeRead_("sheet", DEFAULT_SHEET_NAME);
      return jsonOutput_(readWithScriptLock_(function () { return loadAllData_(); }));
    }
    if (action === "GET_OVERDUE") {
      const overdueProfile = authorizeProcurementOverdueRead_();
      return jsonOutput_(readWithScriptLock_(function () { return loadProcurementOverdueData_(overdueProfile); }));
    }
    if (action === "loadWorkspace") {
      authorizeRead_("workspace");
      return jsonOutput_(readWithScriptLock_(function () {
        return loadWorkspaceData_(body.noPR || "", body.round || "R0", body.procurementId || "");
      }));
    }
    if (action === "loadRebidRequest") {
      authorizeRead_("workspace");
      return jsonOutput_(readWithScriptLock_(function () {
        return loadRebidRequest_(body.noPR || "", body.requestedRound || "R3");
      }));
    }
    if (action === "loadRecentActivity") {
      authorizeRead_("activity");
      return jsonOutput_(readWithScriptLock_(function () { return loadRecentActivity_(body.limit || 50); }));
    }
    if (action === "securityStatus") {
      requireSuperAdmin_();
      return jsonOutput_(productionSecurityStatus_());
    }
    if (action === "buildFileName") {
      return jsonOutput_({ success: true, fileName: buildProcurementDocumentFileName_(body.documentType || "BIDDERLIST", body) });
    }
    if (action === "getUsdIdrRate") return jsonOutput_(getUsdIdrRate_());
    if (action === "getCurrentUserProfile") {
      return jsonOutput_(readWithScriptLock_(function () { return getCurrentUserProfile_(); }));
    }
    if (action === "listAgreementUsers") {
      authorizeRead_("agreementTracker");
      return jsonOutput_(readWithScriptLock_(function () { return listAgreementUsers_(); }));
    }
    if (action === "listPendingUsers") {
      return jsonOutput_(readWithScriptLock_(function () { return listPendingUsers_(); }));
    }
    if (action === "LIST_VENDOR_REQUESTS") {
      return jsonOutput_(readWithScriptLock_(function () { return listVendorRequests_(); }));
    }
    if (action === "getMasterTemplate") {
      authorizeRead_("workspace");
      return jsonOutput_(getMasterTemplate_(body.templateType || body.type || body.fileName || ""));
    }
    if (action === "listMasterTemplates") {
      authorizeRead_("workspace");
      return jsonOutput_(listMasterTemplates_());
    }

    // Account recovery actions do not require an existing login session.
    if (action === "REQUEST_PASSWORD_RESET") return jsonOutput_(requestPasswordReset_(body));
    if (action === "CONFIRM_PASSWORD_RESET") return jsonOutput_(confirmPasswordReset_(body));

    if (action === "REGISTER_USER") {
      const registerResult = registerUser_(body);
      return auditedJsonOutput_(action, body, null, registerResult);
    }
    if (action === "LOGIN_USER") return jsonOutput_(loginUser_(body));
    if (action === "LOGOUT_USER") return jsonOutput_(logoutUser_(body));
    if (action === "REVIEW_PENDING_USER") {
      const reviewResult = reviewPendingUser_(body);
      return auditedJsonOutput_(action, body, getCurrentUserProfile_(), reviewResult);
    }
    if (action === "CREATE_VENDOR_REQUEST") {
      const vendorCreateResult = createVendorRequest_(body);
      return auditedJsonOutput_(action, body, getCurrentUserProfile_(), vendorCreateResult);
    }
    if (action === "UPDATE_VENDOR_REQUEST") {
      const vendorUpdateResult = updateVendorRequest_(body);
      return auditedJsonOutput_(action, body, getCurrentUserProfile_(), vendorUpdateResult);
    }
    if (action === "MARK_VENDOR_NOTIFICATIONS_READ") return jsonOutput_(markVendorNotificationsRead_());

    if (body.sheet) assertAllowedClientSheet_(body.sheet);

    // Payload sinkronisasi lama tanpa action tetap diperlakukan sebagai import.
    effectiveAction = action || (
      body.sheet && Array.isArray(body.rows)
        ? (String(body.sheet).trim() === DEFAULT_SHEET_NAME
          ? "BATCH_REPLACE_PROCUREMENT"
          : (String(body.sheet).trim() === "Contract"
            ? "REPLACE_CONTRACTS"
            : (String(body.sheet).trim() === "Agreement Tracker"
              ? "REPLACE_AGREEMENT_TRACKER"
              : "ADD_COMPANY")))
        : ""
    );
    if (!effectiveAction || !Object.prototype.hasOwnProperty.call(ACTION_PERMISSIONS, effectiveAction)) {
      throw new Error("Action tidak dikenali atau tidak diizinkan.");
    }
    profile = authorizeAction_(effectiveAction, body);
    assertUserReadOnlyAction_(profile, effectiveAction);

    // Lock hanya dipakai untuk operasi yang benar-benar mengubah data.
    // Lookup/list tidak lagi menahan seluruh request pengguna lain.
    if (actionNeedsScriptLock_(effectiveAction, body)) {
      lock = LockService.getScriptLock();
      lock.waitLock(30000);
    }

    // --------------------------
    // Folder Manager
    // --------------------------
    if (action === "createFolder" || action === "ensureFolderStructure") {
      return auditedJsonOutput_(effectiveAction, body, profile, ensureProcurementFolderStructure_(body));
    }

    if (action === "getFolderStructure") {
      return auditedJsonOutput_(effectiveAction, body, profile, getProcurementFolderStructure_(body));
    }

    if (action === "uploadFile") {
      return auditedJsonOutput_(effectiveAction, body, profile, uploadProcurementFile_(body));
    }

    if (action === "exportPdf") {
      return auditedJsonOutput_(effectiveAction, body, profile, exportXlsxAsPdf_(body));
    }

    if (action === "CREATE_OUTLOOK_DRAFT_EML") {
      return auditedJsonOutput_(effectiveAction, body, profile, createOutlookDraftEml_(body));
    }

    if (action === "GET_PROCUREMENT_DOCUMENTS") {
      return auditedJsonOutput_(effectiveAction, body, profile, getProcurementDocuments_(body));
    }

    if (action === "LIST_PROCUREMENT_FILES") {
      return auditedJsonOutput_(effectiveAction, body, profile, listProcurementFiles_(body));
    }

    if (action === "LOOKUP_ITEM_NUMBER") {
      return auditedJsonOutput_(effectiveAction, body, profile, lookupItemNumberReference_(body.itemNumber || ""));
    }

    if (action === "SAVE_WORKSPACE") {
      return auditedJsonOutput_(effectiveAction, body, profile, saveWorkspaceData_(body));
    }

    if (action === "SAVE_BIDDERLIST_TO_PROCUREMENT") {
      return auditedJsonOutput_(effectiveAction, body, profile, saveBidderListToProcurement_(body));
    }

    if (action === "SAVE_REBID_REQUEST") {
      return auditedJsonOutput_(effectiveAction, body, profile, saveRebidRequest_(body));
    }

    if (action === "LOG_ACTIVITY") {
      return auditedJsonOutput_(effectiveAction, body, profile, logRecentActivity_(body.activity || body));
    }

    // --------------------------
    // Company
    // --------------------------
    if (action === "ADD_COMPANY") {
      return auditedJsonOutput_(effectiveAction, body, profile, addCompanyRow_(
        getCompanySheetOrThrow_(body.sheet),
        body.row || {}
      ));
    }

    if (action === "EDIT_COMPANY") {
      return auditedJsonOutput_(effectiveAction, body, profile, editCompanyRow_(
        getCompanySheetOrThrow_(body.sheet),
        body.row || {},
        body.originalNoCompany,
        body.expectedVersion
      ));
    }

    if (action === "DELETE_COMPANY") {
      return auditedJsonOutput_(effectiveAction, body, profile, deleteCompanyRow_(
        getCompanySheetOrThrow_(body.sheet),
        body.originalNoCompany || body.noCompany,
        body.expectedVersion
      ));
    }

    // --------------------------
    // Procurement
    // --------------------------
    if (action === "ADD") {
      return auditedJsonOutput_(effectiveAction, body, profile, addProcurement_(
        getProcurementSheetOrThrow_(body.sheet),
        body.data || {}
      ));
    }

    if (action === "EDIT") {
      return auditedJsonOutput_(effectiveAction, body, profile, editProcurement_(
        getProcurementSheetOrThrow_(body.sheet),
        body.data || {},
        body.originalPR
      ));
    }

    if (action === "UPDATE_PROCUREMENT_NOTE") {
      return auditedJsonOutput_(effectiveAction, body, profile, updateProcurementNote_(
        getProcurementSheetOrThrow_(body.sheet),
        body.procurementId || body["Procurement ID"] || "",
        body.note,
        body.expectedVersion
      ));
    }

    if (action === "CLEAR_OWN_PROCUREMENT") {
      return auditedJsonOutput_(effectiveAction, body, profile, clearOwnProcurement_(
        getProcurementSheetOrThrow_(body.sheet),
        profile,
        body.expectedRevision
      ));
    }

    if (action === "DELETE" || action === "DELETE_ROW") {
      return auditedJsonOutput_(effectiveAction, body, profile, deleteProcurement_(
        getProcurementSheetOrThrow_(body.sheet),
        body.originalPR || body.noPR,
        body.procurementId || body["Procurement ID"] || "",
        body.assignPRDate || body.assignprdate || "",
        body.expectedVersion
      ));
    }

    if (action === "BATCH_REPLACE_PROCUREMENT") {
      return auditedJsonOutput_(effectiveAction, body, profile, replaceProcurementRowsSafely_(
        getProcurementSheetOrThrow_(body.sheet),
        Array.isArray(body.rows) ? body.rows : [],
        body.expectedRevision
      ));
    }

    if (action === "BATCH_IMPORT_PROCUREMENT_BY_BUYER") {
      return auditedJsonOutput_(effectiveAction, body, profile, importProcurementRowsByBuyer_(
        getProcurementSheetOrThrow_(body.sheet),
        Array.isArray(body.rows) ? body.rows : [],
        body.expectedRevision,
        body.clientMutationId
      ));
    }

    if (action === "NORMALIZE_PROCUREMENT_DATES") {
      const targetSheet = getProcurementSheetOrThrow_(body.sheet);
      const result = normalizeExistingProcurementDates_(targetSheet);
      PropertiesService.getScriptProperties().setProperty(
        procurementDateMigrationKey_(targetSheet),
        "1"
      );
      return auditedJsonOutput_(effectiveAction, body, profile, result);
    }

    if (action === "MIGRATE_PROCUREMENT_IDENTIFIERS") {
      const targetSheet = getProcurementSheetOrThrow_(body.sheet);
      const headers = ensureProcurementMetadataColumns_(targetSheet);
      return auditedJsonOutput_(effectiveAction, body, profile, Object.assign(
        { success: true, message: "Migrasi Procurement ID dan PR Year selesai." },
        ensureProcurementIdentifierMigration_(targetSheet, headers, true)
      ));
    }

    // --------------------------
    // Agreement Tracker
    // --------------------------
    if (action === "ADD_AGREEMENT_TRACKER") {
      return auditedJsonOutput_(effectiveAction, body, profile, addAgreementTracker_(body.data || {}));
    }
    if (action === "EDIT_AGREEMENT_TRACKER") {
      return auditedJsonOutput_(effectiveAction, body, profile, editAgreementTracker_(body.data || {}, body.originalWorkOrder || "", body.originalDescription || ""));
    }
    if (action === "DELETE_AGREEMENT_TRACKER") {
      return auditedJsonOutput_(effectiveAction, body, profile, deleteAgreementTracker_(body.originalWorkOrder || "", body.originalDescription || ""));
    }
    if (action === "REPLACE_AGREEMENT_TRACKER") {
      return auditedJsonOutput_(effectiveAction, body, profile, replaceRowsWithRevision_(
        body.sheet || "Agreement Tracker",
        Array.isArray(body.rows) ? body.rows : [],
        body.expectedRevision,
        "Agreement Tracker"
      ));
    }

    // --------------------------
    // Contract Management
    // --------------------------
    if (action === "REPLACE_CONTRACTS") {
      return auditedJsonOutput_(effectiveAction, body, profile, replaceRowsWithRevision_(
        body.sheet || "Contract",
        Array.isArray(body.rows) ? body.rows : [],
        body.expectedRevision,
        "Contract"
      ));
    }

    // --------------------------
    // Sinkronisasi seluruh data.
    // Digunakan oleh Procurement Admin versi terbaru.
    // --------------------------
    if (!action && body.sheet && Array.isArray(body.rows)) {
      if (String(body.sheet).trim() === DEFAULT_SHEET_NAME) {
        return auditedJsonOutput_(effectiveAction, body, profile, replaceProcurementRowsSafely_(
          getSheetOrThrow_(body.sheet),
          body.rows,
          body.expectedRevision
        ));
      }
      if (effectiveAction === "REPLACE_CONTRACTS" || effectiveAction === "REPLACE_AGREEMENT_TRACKER") {
        return auditedJsonOutput_(effectiveAction, body, profile, replaceRowsWithRevision_(
          body.sheet,
          body.rows,
          body.expectedRevision,
          effectiveAction === "REPLACE_CONTRACTS" ? "Contract" : "Agreement Tracker"
        ));
      }
      if (effectiveAction === "ADD_COMPANY" && String(body.sheet).trim() === DEFAULT_COMPANY_SHEET_NAME) {
        return auditedJsonOutput_(effectiveAction, body, profile, replaceRowsWithRevision_(
          body.sheet, body.rows, body.expectedRevision, "Company"
        ));
      }
      return auditedJsonOutput_(effectiveAction, body, profile, {
        success: false,
        message: "Sinkronisasi penuh hanya tersedia melalui action replacement yang memiliki revision."
      });
    }

    return auditedJsonOutput_(effectiveAction, body, profile, {
      success: false,
      message: "Action atau payload tidak dikenali."
    });

  } catch (error) {
    const failure = {
      success: false,
      message: errorMessage_(error)
    };
    try {
      writeAuditLog_(effectiveAction || String(body.action || ""), body, profile, failure);
    } catch (ignoreAuditFailure) {}
    return jsonOutput_(failure);

  } finally {
    try { SpreadsheetApp.flush(); } catch (ignoreFlush) {}
    if (lock) {
      try { lock.releaseLock(); } catch (ignore) {}
    }
  }
}

/* =========================================================
   RFQ ITEM NUMBER REFERENCE (READ-ONLY)
========================================================= */

function lookupItemNumberReference_(itemNumber) {
  const requested = String(itemNumber == null ? "" : itemNumber).trim();
  if (!requested) {
    return { success: false, found: false, message: "Item Number wajib diisi." };
  }

  const referenceBook = SpreadsheetApp.openById(ITEM_REFERENCE_SPREADSHEET_ID);
  const reportSheet = getReferenceSheetByIdOrName_(
    referenceBook,
    ITEM_REFERENCE_REPORT_GID,
    ["Report"]
  );
  const listOfWSSheet = getReferenceSheetByIdOrName_(
    referenceBook,
    ITEM_REFERENCE_LIST_WS_GID,
    ["List of WS"]
  );

  const reportResult = lookupClosedReportItem_(reportSheet, requested);
  const commodityResult = lookupCommodityWHS_(listOfWSSheet, requested);
  const companyName = reportResult ? reportResult.vendorName : "";
  const noCompany = companyName
    ? (findVendorNoCompanyByName_(companyName) || "New Vendor")
    : "";

  const found = Boolean(reportResult || commodityResult.found);
  const messageParts = [];
  if (!reportResult) messageParts.push("Riwayat berstatus CLOSE tidak ditemukan pada Report.");
  if (!commodityResult.found) messageParts.push("Item Number tidak ditemukan pada List of WS.");

  return {
    success: true,
    found: found,
    itemNumber: requested,
    previousPrice: reportResult ? reportResult.unitCost : "",
    previousUnitPrice: reportResult ? reportResult.unitCost : "",
    previousDate: reportResult ? reportResult.exchangeDate : "",
    companyName: companyName,
    previousWinner: companyName,
    noCompany: noCompany,
    commodityWHS: commodityResult.value,
    previousCompany: reportResult ? buildPreviousCompanyDetail_(reportResult) : "",
    reportSource: reportResult
      ? reportSheet.getName() + "!" + reportResult.sourceRow
      : "",
    listOfWSSource: commodityResult.found
      ? listOfWSSheet.getName() + "!" + commodityResult.sourceRows.join(",")
      : "",
    checkedAt: new Date().toISOString(),
    message: messageParts.join(" ") || "Referensi Item Number ditemukan."
  };
}

function getReferenceSheetByIdOrName_(spreadsheet, gid, fallbackNames) {
  let sheet = null;
  try {
    sheet = spreadsheet.getSheetById(Number(gid));
  } catch (ignoreGetById) {}

  if (sheet) return sheet;

  const names = Array.isArray(fallbackNames) ? fallbackNames : [];
  for (let index = 0; index < names.length; index++) {
    sheet = spreadsheet.getSheetByName(names[index]);
    if (sheet) return sheet;
  }

  throw new Error(
    "Sheet referensi tidak ditemukan. GID: " + gid +
    (names.length ? ", nama: " + names.join("/") : "")
  );
}

function lookupClosedReportItem_(sheet, itemNumber) {
  if (!sheet) return null;

  const lastRow = sheet.getLastRow();
  if (lastRow < 1) return null;
  const values = sheet.getRange(1, 1, lastRow, 18).getDisplayValues();
  const target = normalizeItemReferenceKey_(itemNumber);
  const matches = [];

  // Mapping Report berdasarkan kolom tetap:
  // A prnum, B ponum, D itemnum, I unitcost, L status,
  // P Buyer Name, Q exchangedate, R vendorname.
  for (let rowIndex = 0; rowIndex < values.length; rowIndex++) {
    const row = values[rowIndex] || [];
    const candidate = normalizeItemReferenceKey_(row[3]);
    if (!candidate || candidate !== target) continue;

    const status = String(row[11] == null ? "" : row[11]).trim().toUpperCase();
    if (status !== "CLOSE" && status !== "CLOSED") continue;

    matches.push({
      prNum: valueAtReferenceColumn_(row, 0),
      poNum: valueAtReferenceColumn_(row, 1),
      itemNum: valueAtReferenceColumn_(row, 3),
      unitCost: valueAtReferenceColumn_(row, 8),
      buyerName: valueAtReferenceColumn_(row, 15),
      exchangeDate: valueAtReferenceColumn_(row, 16),
      vendorName: valueAtReferenceColumn_(row, 17),
      sourceRow: rowIndex + 1
    });
  }

  if (!matches.length) return null;

  matches.sort(function (a, b) {
    const dateA = parseReferenceDate_(a.exchangeDate);
    const dateB = parseReferenceDate_(b.exchangeDate);
    if (dateA !== dateB) return dateB - dateA;
    return Number(b.sourceRow || 0) - Number(a.sourceRow || 0);
  });

  return matches[0];
}

function lookupCommodityWHS_(sheet, itemNumber) {
  if (!sheet) return { found: false, value: "", sourceRows: [] };

  const lastRow = sheet.getLastRow();
  if (lastRow < 1) return { found: false, value: "", sourceRows: [] };
  const values = sheet.getRange(1, 1, lastRow, 8).getDisplayValues();
  const target = normalizeItemReferenceKey_(itemNumber);
  const output = [];
  const sourceRows = [];

  // Mapping List of WS berdasarkan kolom tetap:
  // A Item Number, hasil gabungan E dan H dengan line break.
  for (let rowIndex = 0; rowIndex < values.length; rowIndex++) {
    const row = values[rowIndex] || [];
    const candidate = normalizeItemReferenceKey_(row[0]);
    if (!candidate || candidate !== target) continue;

    [valueAtReferenceColumn_(row, 4), valueAtReferenceColumn_(row, 7)]
      .forEach(function (value) {
        const clean = String(value || "").trim();
        if (clean && output.indexOf(clean) < 0) output.push(clean);
      });

    sourceRows.push(rowIndex + 1);
  }

  return {
    found: sourceRows.length > 0,
    value: output.join("\n"),
    sourceRows: sourceRows
  };
}

function buildPreviousCompanyDetail_(record) {
  if (!record) return "";

  const firstLine = [record.prNum, record.buyerName]
    .filter(function (value) { return String(value || "").trim() !== ""; })
    .join(" - ");

  const detailLines = [
    record.poNum,
    record.itemNum,
    record.vendorName,
    record.unitCost,
    record.exchangeDate
  ].filter(function (value) {
    return String(value || "").trim() !== "";
  });

  const lines = [];
  if (firstLine) lines.push(firstLine);
  if (firstLine && detailLines.length) lines.push("");
  Array.prototype.push.apply(lines, detailLines);
  return lines.join("\n");
}

function findVendorNoCompanyByName_(companyName) {
  const key = normalizeCompanyLookupKey_(companyName);
  if (!key) return "";

  const sheet = getSpreadsheet_(DEFAULT_COMPANY_SHEET_NAME).getSheetByName(DEFAULT_COMPANY_SHEET_NAME);
  if (!sheet) return "";

  const values = sheet.getDataRange().getDisplayValues();
  if (!values.length) return "";

  const maxHeaderRows = Math.min(values.length, 20);
  let headerRow = -1;
  let companyColumn = -1;
  let noCompanyColumn = -1;

  for (let rowIndex = 0; rowIndex < maxHeaderRows; rowIndex++) {
    const headers = values[rowIndex].map(normalizeReferenceHeader_);
    companyColumn = findReferenceAliasColumn_(headers, [
      "company name", "name of invited supplier", "vendor name", "supplier name", "company"
    ]);
    noCompanyColumn = findReferenceAliasColumn_(headers, [
      "no company", "company no", "vendor no", "no vendor", "nocompany"
    ]);
    if (companyColumn >= 0 && noCompanyColumn >= 0) {
      headerRow = rowIndex;
      break;
    }
  }

  if (headerRow < 0) return "";

  for (let rowIndex = headerRow + 1; rowIndex < values.length; rowIndex++) {
    const candidate = normalizeCompanyLookupKey_(values[rowIndex][companyColumn]);
    if (candidate && candidate === key) {
      return String(values[rowIndex][noCompanyColumn] || "").trim();
    }
  }

  return "";
}

function normalizeCompanyLookupKey_(value) {
  return String(value == null ? "" : value)
    .toUpperCase()
    .replace(/\b(PT|CV|TBK|PERSERO)\b/g, "")
    .replace(/[^A-Z0-9]/g, "")
    .trim();
}

function normalizeReferenceHeader_(value) {
  return String(value == null ? "" : value)
    .toLowerCase()
    .replace(/[\r\n_\-]+/g, " ")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function findReferenceAliasColumn_(headers, aliases) {
  const normalizedAliases = aliases.map(normalizeReferenceHeader_);
  for (let index = 0; index < headers.length; index++) {
    const header = headers[index];
    if (!header) continue;
    if (normalizedAliases.indexOf(header) >= 0) return index;
  }
  for (let index = 0; index < headers.length; index++) {
    const header = headers[index];
    if (!header) continue;
    for (let aliasIndex = 0; aliasIndex < normalizedAliases.length; aliasIndex++) {
      const alias = normalizedAliases[aliasIndex];
      if (alias && (header.indexOf(alias) >= 0 || alias.indexOf(header) >= 0)) return index;
    }
  }
  return -1;
}

function normalizeItemReferenceKey_(value) {
  return String(value == null ? "" : value)
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

function valueAtReferenceColumn_(row, columnIndex) {
  return columnIndex >= 0
    ? String(row[columnIndex] == null ? "" : row[columnIndex]).trim()
    : "";
}

function parseReferenceDate_(value) {
  const text = String(value == null ? "" : value).trim();
  if (!text) return 0;

  const direct = new Date(text).getTime();
  if (!isNaN(direct)) return direct;

  const match = text.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})$/);
  if (!match) return 0;

  const year = Number(match[3]) < 100
    ? 2000 + Number(match[3])
    : Number(match[3]);

  return new Date(year, Number(match[2]) - 1, Number(match[1])).getTime() || 0;
}

/* =========================================================
   LOAD DATA
========================================================= */

function rowValueByAliases_(row, aliases) {
  const source = row || {};
  const keys = Object.keys(source);
  let fallback = "";
  for (let i = 0; i < aliases.length; i++) {
    const target = String(aliases[i] || "").trim().toLowerCase().replace(/[\s_-]+/g, "");
    for (let k = 0; k < keys.length; k++) {
      const normalized = String(keys[k] || "").trim().toLowerCase().replace(/[\s_-]+/g, "");
      if (normalized !== target) continue;
      const value = source[keys[k]];
      if (String(value == null ? "" : value).trim() !== "") return value;
      fallback = value;
    }
  }
  return fallback;
}

function assertCanEditProcurementRow_(headers, row) {
  if (!ROLE_ENFORCEMENT_ENABLED) return true;
  const profile = getCurrentUserProfile_();
  if (
    roleHasPermission_(profile, "procurement.edit_all") ||
    roleHasPermission_(profile, "*")
  ) return true;

  if (!roleHasPermission_(profile, "procurement.edit_own")) {
    throw new Error("Anda tidak memiliki akses edit Procurement.");
  }

  const object = {};
  headers.forEach(function (header, index) {
    if (header) object[header] = row[index];
  });
  const ownerEmail = procurementObjectOwnershipEmail_(object);
  const currentEmail = String(profile.email || "").trim().toLowerCase();

  if (currentEmail && ownerEmail === currentEmail) return true;

  throw new Error("Anda hanya dapat mengubah Procurement milik sendiri.");
}

function assertCanEditCompanyRow_(headers, row) {
  if (!ROLE_ENFORCEMENT_ENABLED) return true;
  const profile = getCurrentUserProfile_();
  if (roleHasPermission_(profile, "company.manage") || roleHasPermission_(profile, "*")) {
    return true;
  }
  if (!roleHasPermission_(profile, "company.edit_own")) {
    throw new Error("Anda tidak memiliki akses edit Company.");
  }

  const object = {};
  headers.forEach(function (header, index) {
    if (header) object[header] = row[index];
  });
  const companyId = String(rowValueByAliases_(object, [
    "No Company", "Company ID", "Vendor Code", "No_365"
  ]) || "").trim().toLowerCase();
  if (companyId && companyId === String(profile.companyId || "").trim().toLowerCase()) {
    return true;
  }
  throw new Error("Vendor hanya dapat mengubah profil perusahaannya sendiri.");
}

function filterRowsForProfile_(sheetName, rows, profile) {
  const sourceRows = Array.isArray(rows) ? rows : [];
  if (!ROLE_ENFORCEMENT_ENABLED) return sourceRows;

  const current = profile || getCurrentUserProfile_();
  if (roleHasPermission_(current, "*")) return sourceRows;

  if (sheetName === DEFAULT_SHEET_NAME) {
    if (roleHasPermission_(current, "procurement.view_all")) return sourceRows;
    if (!roleHasPermission_(current, "procurement.view_own")) return [];

    const email = String(current.email || "").trim().toLowerCase();
    return sourceRows.filter(function (row) {
      return Boolean(email && procurementObjectOwnershipEmail_(row) === email);
    });
  }

  if (sheetName === DEFAULT_COMPANY_SHEET_NAME) {
    if (roleHasPermission_(current, "company.view")) return sourceRows;
    if (!roleHasPermission_(current, "company.view_own")) return [];

    const companyId = String(current.companyId || "").trim().toLowerCase();
    if (!companyId) return [];
    return sourceRows.filter(function (row) {
      const id = String(rowValueByAliases_(row, [
        "No Company", "Company ID", "Vendor Code", "No_365"
      ]) || "").trim().toLowerCase();
      return id === companyId;
    });
  }

  return sourceRows;
}

/**
 * Memastikan akses workspace dan dokumen selalu terikat pada Procurement yang
 * boleh dilihat pengguna. Action permission saja tidak cukup karena No PR,
 * Procurement ID, dan Folder ID berasal dari request client.
 */
function assertProcurementContextAccess_(payload, mode) {
  if (!ROLE_ENFORCEMENT_ENABLED) return getCurrentUserProfile_();

  payload = payload || {};
  const profile = getCurrentUserProfile_();
  if (!profile.email || !profile.found || !profile.active) {
    throw new Error("Login diperlukan untuk mengakses konteks Procurement.");
  }

  const hasGlobalContextAccess =
    roleHasPermission_(profile, "*") ||
    roleHasPermission_(profile, "procurement.view_all") ||
    roleHasPermission_(profile, "procurement.edit_all");
  if (hasGlobalContextAccess) return profile;

  const requiredOwnPermission = String(mode || "read").toLowerCase() === "write"
    ? "procurement.edit_own"
    : "procurement.view_own|procurement.edit_own";
  if (!roleHasPermission_(profile, requiredOwnPermission)) {
    throw new Error("Anda tidak memiliki akses ke konteks Procurement ini.");
  }

  const procurementId = String(payload.procurementId || payload["Procurement ID"] || "").trim();
  const noPR = String(payload.noPR || payload["No PR"] || "").trim();
  if (!procurementId && !noPR) {
    throw new Error("Procurement ID atau No PR wajib diisi.");
  }

  const sheet = getSpreadsheet_(DEFAULT_SHEET_NAME).getSheetByName(DEFAULT_SHEET_NAME);
  if (!sheet || sheet.getLastRow() < 2) throw new Error("Data Procurement tidak ditemukan.");
  const values = sheet.getDataRange().getDisplayValues();
  const headers = values[0].map(function (value) { return String(value || "").trim(); });
  const idColumn = findHeaderIndex_(headers, ["Procurement ID"]);
  const prColumn = findHeaderIndex_(headers, ["No PR", "PR No", "PR Number"]);
  const objects = [];

  for (let index = 1; index < values.length; index++) {
    const rowId = idColumn >= 0 ? String(values[index][idColumn] || "").trim() : "";
    const rowPR = prColumn >= 0 ? String(values[index][prColumn] || "").trim() : "";
    if (procurementId ? rowId !== procurementId : rowPR !== noPR) continue;
    if (procurementId && noPR && rowPR !== noPR) {
      throw new Error("Procurement ID tidak sesuai dengan No PR yang dikirim.");
    }
    const object = {};
    headers.forEach(function (header, columnIndex) {
      if (header) object[header] = values[index][columnIndex];
    });
    objects.push(object);
  }

  if (!objects.length) throw new Error("Data Procurement untuk konteks tersebut tidak ditemukan.");
  const enriched = enrichProcurementBuyerByPR_(objects);
  const currentEmail = String(profile.email || "").trim().toLowerCase();
  const allOwned = enriched.every(function (object) {
    return procurementObjectOwnershipEmail_(object) === currentEmail;
  });
  if (!currentEmail || !allOwned) {
    throw new Error("Anda hanya dapat mengakses workspace dan dokumen Procurement milik sendiri.");
  }
  return profile;
}

function procurementOwnerKey_(value, assignDate) {
  const rawPR = String(value == null ? "" : value)
    .trim()
    .replace(/\s*\(?LINE\b.*$/i, "");
  const normalizedPR = normalizeProcurementPR_(rawPR);
  if (!normalizedPR) return "";

  const rawAssignDate = String(assignDate == null ? "" : assignDate).trim();
  if (!rawAssignDate) return "NO_DATE|" + normalizedPR;

  try {
    return procurementYearFromAssignDate_(assignDate) + "|" + normalizedPR;
  } catch (ignoreInvalidAssignDate) {
    // Invalid/missing year must not inherit another record's owner.
    return "";
  }
}

function procurementUserNamesByEmail_() {
  const result = {};
  const usersSheet = getSpreadsheet_(USERS_SHEET_NAME).getSheetByName(USERS_SHEET_NAME);
  if (!usersSheet || usersSheet.getLastRow() < 2) return result;

  const values = usersSheet.getDataRange().getDisplayValues();
  const map = userHeaderMap_(values[0] || []);
  if (map.email == null || map.name == null) return result;

  values.slice(1).forEach(function (row) {
    const email = String(row[map.email] || "").trim().toLowerCase();
    const name = String(row[map.name] || "").trim();
    if (email && name) result[email] = name;
  });
  return result;
}

/**
 * Melengkapi Buyer pada seluruh line dengan No PR yang sama.
 * Prioritas sumber: Owner Name, lalu email kepemilikan yang dicocokkan ke Users.
 * PIC sengaja tidak digunakan karena PIC adalah Requestor.
 */
function enrichProcurementBuyerByPR_(rows) {
  const source = Array.isArray(rows) ? rows : [];
  const userNames = procurementUserNamesByEmail_();
  const ownerByPR = {};

  source.forEach(function (row) {
    const noPR = rowValueByAliases_(row, ["No PR", "PR No", "PR Number"]);
    const assignDate = procurementAssignDateFromObject_(row);
    const key = procurementOwnerKey_(noPR, assignDate);
    if (!key) return;

    // Updated By is an editor, not the owner. Only explicit ownership or
    // creation metadata may be used to enrich legacy line items.
    const email = String(rowValueByAliases_(row, [
      "Owner Email", "Created By"
    ]) || "").trim().toLowerCase();
    const name = String(rowValueByAliases_(row, [
      "Owner Name", "Buyer (Ditambahkan)", "Buyer", "Buyer Name", "Signature Buyer"
    ]) || "").trim() || userNames[email] || "";

    if (!ownerByPR[key]) ownerByPR[key] = { name: name, email: email, conflicted: false };
    const owner = ownerByPR[key];
    if (email && owner.email && email !== owner.email) {
      owner.conflicted = true;
      owner.email = "";
      owner.name = "";
      return;
    }
    if (!owner.conflicted) {
      if (!owner.email && email) owner.email = email;
      if (!owner.name && name) owner.name = name;
    }
  });

  return source.map(function (row) {
    const noPR = rowValueByAliases_(row, ["No PR", "PR No", "PR Number"]);
    const assignDate = procurementAssignDateFromObject_(row);
    const key = procurementOwnerKey_(noPR, assignDate);
    const candidateOwner = ownerByPR[key] || {};
    const owner = candidateOwner.conflicted ? {} : candidateOwner;
    const copy = Object.assign({}, row);
    const currentEmail = String(rowValueByAliases_(copy, [
      "Owner Email", "Created By"
    ]) || owner.email || "").trim().toLowerCase();
    const currentName = String(rowValueByAliases_(copy, [
      "Owner Name", "Buyer (Ditambahkan)", "Buyer", "Buyer Name", "Signature Buyer"
    ]) || "").trim();

    copy["Owner Email"] = String(copy["Owner Email"] || currentEmail || "").trim();
    copy["Owner Name"] = currentName || userNames[currentEmail] || owner.name || "";
    return copy;
  });
}

function authorizeProcurementOverdueRead_() {
  if (!ROLE_ENFORCEMENT_ENABLED) return getCurrentUserProfile_();

  const profile = getCurrentUserProfile_();
  if (!profile.email) throw new Error("Login diperlukan.");
  if (!profile.found || !profile.active) throw new Error("Akun tidak aktif atau belum terdaftar.");

  const allowed =
    roleHasPermission_(profile, "*") ||
    roleHasPermission_(profile, "procurement.overdue.view_all") ||
    roleHasPermission_(profile, "procurement.view_all") ||
    roleHasPermission_(profile, "procurement.view_own");

  if (!allowed) throw new Error("Anda tidak memiliki akses ke data Overdue.");
  return profile;
}

function procurementOverdueDate_(row) {
  return rowValueByAliases_(row, [
    "Actual PO Del. Date", "Actual PO Delivery Date", "actualpodeldate"
  ]);
}

function isProcurementOverdueRow_(row) {
  const status = String(rowValueByAliases_(row, ["Status PR", "Status", "statuspr"]) || "").toLowerCase();
  const flow = String(rowValueByAliases_(row, ["Flow Process", "flowprocess"]) || "").toLowerCase();
  const grn = String(rowValueByAliases_(row, ["Actual Received PO (GRN Date)", "GRN Date", "actualreceivedpo"]) || "").trim();

  if (/cancel(?:led)?/.test(status + " " + flow)) return false;
  if (/completed/.test(flow)) return false;
  if (grn) return false;

  const rawDate = procurementOverdueDate_(row);
  if (rawDate == null || String(rawDate).trim() === "") return false;

  let parsed = parseProcurementDateValue_(rawDate);
  if (!(parsed instanceof Date) || isNaN(parsed.getTime())) {
    const fallback = new Date(String(rawDate));
    if (isNaN(fallback.getTime())) return false;
    parsed = fallback;
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  parsed = new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
  return parsed.getTime() < today.getTime();
}

function procurementOverduePublicRow_(row) {
  return {
    "No PR": String(rowValueByAliases_(row, ["No PR", "PR Number", "noPR"]) || "").trim(),
    "Description": String(rowValueByAliases_(row, ["Description"]) || "").trim(),
    "No PO": String(rowValueByAliases_(row, ["No PO", "PO Number", "nopo"]) || "").trim(),
    "Winner PO": String(rowValueByAliases_(row, ["Winner PO", "winnerpo", "Company"]) || "").trim(),
    "Actual PO Del. Date": String(procurementOverdueDate_(row) || "").trim(),
    "Assign Date": String(rowValueByAliases_(row, ["Assign Date", "Assign PR", "Assign PR Date", "assignprdate"]) || "").trim(),
    "Owner Name": String(rowValueByAliases_(row, ["Owner Name", "Buyer (Ditambahkan)", "Buyer", "Buyer Name", "Signature Buyer"]) || "").trim(),
    "Owner Email": String(rowValueByAliases_(row, ["Owner Email", "Created By", "Updated By"]) || "").trim()
  };
}

function loadProcurementOverdueData_(profile) {
  const sheet = getSpreadsheet_(DEFAULT_SHEET_NAME).getSheetByName(DEFAULT_SHEET_NAME);
  if (!sheet) return { success: false, message: "Sheet '" + DEFAULT_SHEET_NAME + "' tidak ditemukan.", rows: [] };

  if (MULTI_USER_FOUNDATION_ENABLED) {
    ensureProcurementMetadataColumns_(sheet);
    ensureProcurementDateMigration_(sheet);
  }

  const values = sheet.getDataRange().getDisplayValues();
  if (!values.length) return { success: true, mtimeMs: Date.now(), rows: [] };

  const headers = values[0].map(function(header) { return String(header || "").trim(); });
  let rows = values.slice(1).filter(function(row) {
    return row.some(function(value) { return String(value || "").trim() !== ""; });
  }).map(function(row) {
    const object = {};
    headers.forEach(function(header, index) { if (header) object[header] = row[index] == null ? "" : row[index]; });
    return object;
  });

  rows = enrichProcurementBuyerByPR_(rows);

  if (!roleHasPermission_(profile, "*") &&
      !roleHasPermission_(profile, "procurement.overdue.view_all") &&
      !roleHasPermission_(profile, "procurement.view_all")) {
    rows = filterRowsForProfile_(DEFAULT_SHEET_NAME, rows, profile);
  }

  return {
    success: true,
    mtimeMs: Date.now(),
    revision: getSheetRevision_(DEFAULT_SHEET_NAME),
    rows: rows.filter(isProcurementOverdueRow_).map(procurementOverduePublicRow_)
  };
}

function loadSheetData_(sheetName, profile) {
  sheetName = assertAllowedClientSheet_(sheetName);
  const sheet = String(sheetName).trim().toLowerCase() === "agreement tracker"
    ? ensureAgreementTrackerSheet_()
    : getSpreadsheet_(sheetName).getSheetByName(sheetName);

  if (!sheet) {
    return {
      success: false,
      message: "Sheet '" + sheetName + "' tidak ditemukan.",
      rows: []
    };
  }

  if (sheetName === DEFAULT_COMPANY_SHEET_NAME) ensureCompanyVersionColumn_(sheet);

  if (sheetName === DEFAULT_SHEET_NAME && MULTI_USER_FOUNDATION_ENABLED) {
    ensureProcurementMetadataColumns_(sheet);
    ensureProcurementDateMigration_(sheet);
  }

  const values = sheet.getDataRange().getDisplayValues();

  if (!values.length || !values[0].some(function (value) {
    return String(value || "").trim() !== "";
  })) {
    return {
      success: true,
      mtimeMs: Date.now(),
      revision: getSheetRevision_(sheetName),
      rows: []
    };
  }

  const headers = values[0].map(function (header) {
    return String(header || "").trim();
  });

  const rows = values.slice(1)
    .filter(function (row) {
      return row.some(function (value) {
        return String(value || "").trim() !== "";
      });
    })
    .map(function (row) {
      const object = {};

      headers.forEach(function (header, index) {
        if (header) {
          object[header] = row[index] == null ? "" : row[index];
        }
      });

      return object;
    });

  const enrichedRows = sheetName === DEFAULT_SHEET_NAME
    ? enrichProcurementBuyerByPR_(rows)
    : rows;
  const visibleRows = filterRowsForProfile_(sheetName, enrichedRows, profile);
  return {
    success: true,
    mtimeMs: Date.now(),
    revision: getSheetRevision_(sheetName),
    rows: visibleRows
  };
}

function loadAllData_() {
  const result = {};
  const profile = getCurrentUserProfile_();

  CLIENT_SHEET_WHITELIST.forEach(function (sheetName) {
    try {
      authorizeRead_("sheet", sheetName);
      result[sheetName] = loadSheetData_(sheetName, profile).rows;
    } catch (ignoreUnauthorizedSheet) {
      result[sheetName] = [];
    }
  });

  return {
    success: true,
    mtimeMs: Date.now(),
    sheets: result
  };
}

/* =========================================================
   RECENT ACTIVITY
   Riwayat bersama untuk dashboard Quick Access.
========================================================= */

function getOrCreateRecentActivitySheet_() {
  const spreadsheet = getSpreadsheet_(RECENT_ACTIVITY_SHEET_NAME);
  let sheet = spreadsheet.getSheetByName(RECENT_ACTIVITY_SHEET_NAME);
  const headers = [
    "ID", "Timestamp", "Type", "No PR", "Document No",
    "Status", "Detail", "Round", "User", "File Name",
    "User Email", "User Role"
  ];

  if (!sheet) sheet = spreadsheet.insertSheet(RECENT_ACTIVITY_SHEET_NAME);

  // Selalu selaraskan header agar sheet lama 10 kolom otomatis mendapat
  // User Email dan User Role tanpa mengubah baris aktivitas yang sudah ada.
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  sheet.setFrozenRows(1);
  sheet.getRange(1, 1, 1, headers.length).setFontWeight("bold");
  return sheet;
}

function cleanActivityText_(value, maxLength) {
  return String(value == null ? "" : value)
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, Number(maxLength || 500));
}

function normalizeActivityType_(value) {
  const normalized = cleanActivityText_(value, 30).toUpperCase();
  const allowed = ["BIDDERLIST", "RFQ", "CQS", "PROCUREMENT", "CONTRACT", "AGREEMENT"];
  return allowed.indexOf(normalized) >= 0 ? normalized : "PROCUREMENT";
}

function logRecentActivity_(activity) {
  activity = activity || {};
  const profile = getCurrentUserProfile_();
  if (!profile || !profile.found || !profile.active || !profile.email) {
    throw new Error("Login aktif diperlukan untuk mencatat Recent Activity.");
  }

  const type = normalizeActivityType_(activity.type);
  const noPR = cleanActivityText_(activity.noPR, 120);
  if (["PROCUREMENT", "BIDDERLIST", "RFQ", "CQS"].indexOf(type) >= 0) {
    if (!noPR) throw new Error("No PR wajib diisi untuk aktivitas Procurement.");
    assertProcurementContextAccess_({
      noPR: noPR,
      procurementId: activity.procurementId || activity["Procurement ID"] || ""
    }, "read");
  } else if (type === "CONTRACT") {
    if (!roleHasPermission_(profile, "contract.view|contract.manage")) {
      throw new Error("Anda tidak memiliki akses untuk mencatat aktivitas Contract.");
    }
  } else if (type === "AGREEMENT") {
    if (!roleHasPermission_(profile, "agreement.tracker.view|agreement.tracker.manage")) {
      throw new Error("Anda tidak memiliki akses untuk mencatat aktivitas Agreement.");
    }
  }

  const sheet = getOrCreateRecentActivitySheet_();
  const now = new Date();
  const activeEmail = cleanActivityText_(profile.email, 160).toLowerCase();
  const activeRole = normalizeRole_(profile.role);
  const item = {
    id: Utilities.getUuid(),
    timestamp: now.toISOString(),
    type: type,
    noPR: noPR,
    documentNo: cleanActivityText_(activity.documentNo, 180),
    status: cleanActivityText_(activity.status, 180) || "Updated",
    detail: cleanActivityText_(activity.detail, 500),
    round: cleanActivityText_(activity.round, 20).toUpperCase(),
    user: cleanActivityText_(profile.name, 160) || activeEmail,
    fileName: cleanActivityText_(activity.fileName, 240),
    userEmail: activeEmail,
    userRole: activeRole
  };

  sheet.appendRow(sanitizeSpreadsheetRow_([
    item.id, item.timestamp, item.type, item.noPR, item.documentNo,
    item.status, item.detail, item.round, item.user, item.fileName,
    item.userEmail, item.userRole
  ]));
  sheet.getRange(sheet.getLastRow(), 1, 1, 12).setNumberFormat("@");

  return {
    success: true,
    message: "Recent Activity berhasil dicatat.",
    activity: item
  };
}

function loadRecentActivity_(requestedLimit) {
  const spreadsheet = getSpreadsheet_(RECENT_ACTIVITY_SHEET_NAME);
  const sheet = spreadsheet.getSheetByName(RECENT_ACTIVITY_SHEET_NAME);
  const limit = Math.max(1, Math.min(100, Number(requestedLimit || 50)));
  const profile = getCurrentUserProfile_();
  const currentRole = normalizeRole_(profile.role || "");
  const currentEmail = String(profile.email || "").trim().toLowerCase();
  const currentName = String(profile.name || "").trim().toLowerCase();

  if (!sheet || sheet.getLastRow() < 2) {
    return { success: true, activities: [] };
  }

  // Ambil lebih banyak baris sebelum filter agar pengguna tetap memperoleh
  // aktivitas miliknya walaupun ada banyak aktivitas pengguna lain.
  const scanCount = Math.min(500, sheet.getLastRow() - 1);
  const startRow = sheet.getLastRow() - scanCount + 1;
  const values = sheet.getRange(startRow, 1, scanCount, 12).getDisplayValues();
  const activities = values.reverse().map(function (row) {
    return {
      id: row[0] || "",
      timestamp: row[1] || "",
      type: row[2] || "PROCUREMENT",
      noPR: row[3] || "",
      documentNo: row[4] || "",
      status: row[5] || "Updated",
      detail: row[6] || "",
      round: row[7] || "",
      user: row[8] || "",
      fileName: row[9] || "",
      userEmail: String(row[10] || "").trim().toLowerCase(),
      userRole: normalizeRole_(row[11] || "")
    };
  }).filter(function (item) {
    if (currentRole === "SUPER_ADMIN" || currentRole === "USER") return true;

    let belongsToCurrentUser = false;
    if (item.userEmail) {
      belongsToCurrentUser = Boolean(currentEmail) && item.userEmail === currentEmail;
    } else {
      // Kompatibilitas aktivitas lama: cocokkan kolom User dengan email/nama akun.
      const legacyUser = String(item.user || "").trim().toLowerCase();
      belongsToCurrentUser = Boolean(legacyUser) && (legacyUser === currentEmail || legacyUser === currentName);
    }
    if (!belongsToCurrentUser) return false;

    // Untuk role Contract, Recent Activity benar-benar khusus pekerjaan Contract:
    // Contract Management + Agreement Tracker. Aktivitas Procurement/Bidder lama
    // tidak ikut tampil walaupun pernah dibuat oleh akun/email yang sama.
    if (currentRole === "CONTRACT") {
      return item.type === "CONTRACT" || item.type === "AGREEMENT";
    }
    return true;
  }).slice(0, limit);

  return { success: true, activities: activities };
}


/* =========================================================
   SAVE SEMUA ROW
========================================================= */

function prepareCompanyReplacementRows_(sheet, rows) {
  ensureCompanyVersionColumn_(sheet);
  const existing = sheet.getDataRange().getDisplayValues();
  const headers = existing[0].map(function (value) { return String(value || "").trim(); });
  const keyIndex = findHeaderIndex_(headers, ["No Company", "Company No", "Vendor No"]);
  const versionIndex = findHeaderIndex_(headers, ["Version"]);
  if (keyIndex < 0 || versionIndex < 0) throw new Error("Kolom No Company atau Version tidak tersedia.");
  const versions = Object.create(null);
  for (let i = 1; i < existing.length; i++) {
    const key = String(existing[i][keyIndex] || "").trim().toLowerCase();
    if (!key) continue;
    if (Object.prototype.hasOwnProperty.call(versions, key)) throw new Error("Company replacement dibatalkan karena No Company duplikat: " + key);
    versions[key] = Number(existing[i][versionIndex] || 1);
  }
  const seen = Object.create(null);
  return (Array.isArray(rows) ? rows : []).map(function (source) {
    const row = Object.assign({}, source || {});
    const key = String(row["No Company"] || row.noCompany || "").trim().toLowerCase();
    if (!key) throw new Error("No Company wajib diisi pada seluruh baris Company replacement.");
    if (seen[key]) throw new Error("Company replacement mengandung No Company duplikat: " + key);
    seen[key] = true;
    row.Version = Object.prototype.hasOwnProperty.call(versions, key) ? versions[key] + 1 : 1;
    return row;
  });
}

function replaceRowsWithRevision_(sheetName, rows, expectedRevision, entityLabel) {
  const expectedSheetName = ["Contract", "Agreement Tracker", "Company"].indexOf(String(entityLabel || "").trim()) >= 0
    ? String(entityLabel || "").trim() : "";
  if (!expectedSheetName) throw new Error("Target modul replacement tidak valid.");
  const requestedSheetName = String(sheetName || expectedSheetName).trim();
  if (requestedSheetName !== expectedSheetName) throw new Error("Aksi " + entityLabel + " hanya boleh memproses sheet '" + expectedSheetName + "'.");
  sheetName = expectedSheetName;
  const conflict = expectedRevisionConflict_(sheetName, expectedRevision, entityLabel);
  if (conflict) return conflict;

  const companySheet = entityLabel === "Company" ? getCompanySheetOrThrow_(sheetName) : null;
  if (companySheet) {
    ensureCompanyVersionColumn_(companySheet);
    // A legacy schema migration advances Revision. Re-check after migration
    // so a request based on the pre-migration snapshot cannot proceed.
    const migrationConflict = expectedRevisionConflict_(sheetName, expectedRevision, entityLabel);
    if (migrationConflict) return migrationConflict;
  }
  const safeRows = companySheet ? prepareCompanyReplacementRows_(companySheet, rows) : rows;
  return saveRowsToSheet_(sheetName, safeRows);
}

function replaceSheetContentsSafely_(sheet, headers, values) {
  const safeHeaders = Array.isArray(headers) ? headers.slice() : [];
  if (!safeHeaders.length) throw new Error("Header sheet tidak boleh kosong.");
  const safeValues = Array.isArray(values) ? values : [];
  const matrix = [safeHeaders].concat(safeValues);
  const oldLastRow = Math.max(Number(sheet.getLastRow() || 1), 1);
  const oldLastColumn = Math.max(Number(sheet.getLastColumn() || 1), 1);
  const targetRows = matrix.length;
  const targetColumns = safeHeaders.length;
  const requiredRows = Math.max(oldLastRow, targetRows);
  const requiredColumns = Math.max(oldLastColumn, targetColumns);

  if (typeof sheet.getMaxRows === "function" && requiredRows > sheet.getMaxRows()) {
    sheet.insertRowsAfter(sheet.getMaxRows(), requiredRows - sheet.getMaxRows());
  }
  if (typeof sheet.getMaxColumns === "function" && requiredColumns > sheet.getMaxColumns()) {
    sheet.insertColumnsAfter(sheet.getMaxColumns(), requiredColumns - sheet.getMaxColumns());
  }

  const snapshot = sheet.getRange(1, 1, oldLastRow, oldLastColumn).getValues();
  try {
    // Satu setValues untuk header dan seluruh baris baru. Data lama tidak
    // dihapus sebelum payload pengganti berhasil ditulis.
    sheet.getRange(1, 1, targetRows, targetColumns).setValues(matrix);

    if (oldLastRow > targetRows) {
      sheet.getRange(targetRows + 1, 1, oldLastRow - targetRows, requiredColumns).clearContent();
    }
    if (oldLastColumn > targetColumns) {
      sheet.getRange(1, targetColumns + 1, requiredRows, oldLastColumn - targetColumns).clearContent();
    }
    sheet.setFrozenRows(1);
    SpreadsheetApp.flush();
    return { rowCount: safeValues.length };
  } catch (writeError) {
    try {
      sheet.getRange(1, 1, oldLastRow, oldLastColumn).setValues(snapshot);
      if (targetRows > oldLastRow) {
        sheet.getRange(oldLastRow + 1, 1, targetRows - oldLastRow, requiredColumns).clearContent();
      }
      if (targetColumns > oldLastColumn) {
        sheet.getRange(1, oldLastColumn + 1, requiredRows, targetColumns - oldLastColumn).clearContent();
      }
      SpreadsheetApp.flush();
    } catch (rollbackError) {
      throw new Error(
        "Penyimpanan gagal dan pemulihan data lama juga gagal. " +
        "Kesalahan tulis: " + errorMessage_(writeError) +
        ". Kesalahan rollback: " + errorMessage_(rollbackError)
      );
    }
    throw writeError;
  }
}

function saveRowsToSheet_(sheetName, rows) {
  sheetName = assertAllowedClientSheet_(sheetName);
  const spreadsheet = getSpreadsheet_(sheetName);
  let sheet = String(sheetName).trim().toLowerCase() === "agreement tracker"
    ? ensureAgreementTrackerSheet_()
    : spreadsheet.getSheetByName(sheetName);

  if (!sheet) sheet = spreadsheet.insertSheet(sheetName);
  rows = Array.isArray(rows) ? rows : [];

  const headers = rows.length
    ? buildIncomingHeaders_(sheet, rows)
    : getHeadersOrThrow_(sheet);
  const values = rows.map(function (row) {
    return headers.map(function (header) {
      const value = row && Object.prototype.hasOwnProperty.call(row, header)
        ? row[header]
        : "";
      if (value == null) return "";
      if (typeof value === "object") return sanitizeSpreadsheetCell_(JSON.stringify(value));
      return sanitizeSpreadsheetCell_(value);
    });
  });

  replaceSheetContentsSafely_(sheet, headers, values);
  const revision = bumpSheetRevision_(sheetName);
  let formattingWarning = "";
  if (values.length) {
    try { forceTextColumns_(sheet, headers, 2, values.length); }
    catch (formatError) { formattingWarning = errorMessage_(formatError); }
  }

  return {
    success: true,
    message: rows.length
      ? "Google Sheet berhasil diperbarui."
      : "Data berhasil dihapus; header tetap dipertahankan.",
    rowCount: rows.length,
    revision: revision,
    formattingWarning: formattingWarning
  };
}

function buildIncomingHeaders_(sheet, rows) {
  const incoming = [];

  rows.forEach(function (row) {
    Object.keys(row || {}).forEach(function (key) {
      if (String(key).indexOf("__") === 0) return;
      if (incoming.indexOf(key) < 0) incoming.push(key);
    });
  });

  if (!incoming.length) return [];

  const existing = sheet.getLastColumn() > 0
    ? sheet.getRange(1, 1, 1, sheet.getLastColumn()).getDisplayValues()[0]
        .map(function (value) { return String(value || "").trim(); })
        .filter(Boolean)
    : [];

  const ordered = [];

  existing.forEach(function (header) {
    if (incoming.indexOf(header) >= 0 && ordered.indexOf(header) < 0) {
      ordered.push(header);
    }
  });

  incoming.forEach(function (header) {
    if (ordered.indexOf(header) < 0) ordered.push(header);
  });

  return ordered;
}

/* =========================================================
   COMPANY
========================================================= */

function ensureCompanyVersionColumn_(sheet) {
  const lastColumn = sheet.getLastColumn();
  if (lastColumn < 1) throw new Error("Sheet Company belum mempunyai header.");
  let headers = sheet.getRange(1, 1, 1, lastColumn).getDisplayValues()[0]
    .map(function (value) { return String(value || "").trim(); });
  const keyColumn = findHeaderIndex_(headers, ["No Company", "Company No", "Vendor No"]);
  if (keyColumn < 0) throw new Error("Kolom 'No Company' tidak ditemukan.");
  let versionIndex = findHeaderIndex_(headers, ["Version"]);
  let changed = false;
  if (versionIndex < 0) {
    versionIndex = headers.length;
    sheet.getRange(1, versionIndex + 1).setValue("Version");
    headers.push("Version");
    changed = true;
  }
  const lastRow = sheet.getLastRow();
  if (lastRow >= 2) {
    const count = lastRow - 1;
    const keys = sheet.getRange(2, keyColumn + 1, count, 1).getDisplayValues();
    const range = sheet.getRange(2, versionIndex + 1, count, 1);
    const versions = range.getValues();
    let versionChanged = false;
    for (let i = 0; i < count; i++) {
      const hasRecord = String(keys[i][0] || "").trim() !== "";
      const current = Number(versions[i][0]);
      if (hasRecord && (!Number.isSafeInteger(current) || current < 1)) {
        versions[i][0] = 1;
        versionChanged = true;
      } else if (!hasRecord) versions[i][0] = "";
    }
    if (versionChanged) {
      range.setValues(versions);
      try { range.setNumberFormat("0"); } catch (ignore) {}
      changed = true;
    }
  }
  if (changed) bumpSheetRevision_(sheet.getName());
  return headers;
}

function assertUniqueCompanyNo_(sheet, noCompany, excludedRowNumber) {
  const key = String(noCompany == null ? "" : noCompany).trim().toLowerCase();
  if (!key) throw new Error("No Company wajib diisi.");
  const values = sheet.getDataRange().getDisplayValues();
  if (!values.length) throw new Error("Sheet Company belum mempunyai header.");
  const headers = values[0].map(function (value) { return String(value || "").trim(); });
  const keyColumn = findHeaderIndex_(headers, ["No Company", "Company No", "Vendor No"]);
  if (keyColumn < 0) throw new Error("Kolom 'No Company' tidak ditemukan.");
  const duplicates = [];
  for (let index = 1; index < values.length; index++) {
    const rowNumber = index + 1;
    if (rowNumber === Number(excludedRowNumber || 0)) continue;
    const existing = String(values[index][keyColumn] || "").trim().toLowerCase();
    if (existing && existing === key) duplicates.push(rowNumber);
  }
  if (duplicates.length) throw new Error("No Company '" + String(noCompany).trim() + "' sudah digunakan pada baris " + duplicates.slice(0, 5).join(", ") + ".");
  return true;
}

function addCompanyRow_(sheet, rowData) {
  const headers = ensureCompanyVersionColumn_(sheet);
  const noCompany = getObjectValue_(rowData || {}, "No Company");
  assertUniqueCompanyNo_(sheet, noCompany, 0);
  const rowNumber = sheet.getLastRow() + 1;
  const row = headers.map(function (header) {
    return header === "Version" ? 1 : getObjectValue_(rowData, header);
  });
  forceTextColumns_(sheet, headers, rowNumber, 1);
  sheet.getRange(rowNumber, 1, 1, row.length).setValues([sanitizeSpreadsheetRow_(row)]);
  const revision = bumpSheetRevision_(sheet.getName());
  return { success: true, message: "Baris Company berhasil ditambahkan.", rowNumber: rowNumber, version: 1, revision: revision };
}

function editCompanyRow_(sheet, rowData, originalNoCompany, expectedVersion) {
  const headers = ensureCompanyVersionColumn_(sheet);
  const values = sheet.getDataRange().getDisplayValues();
  if (!values.length) throw new Error("Sheet Company belum mempunyai header.");
  const keyColumn = findHeaderIndex_(headers, ["No Company", "Company No", "Vendor No"]);
  const versionColumn = findHeaderIndex_(headers, ["Version"]);
  const key = String(originalNoCompany == null ? "" : originalNoCompany).trim();
  const matches = [];
  for (let i = 1; i < values.length; i++) {
    if (key && String(values[i][keyColumn] || "").trim() === key) matches.push(i + 1);
  }
  if (matches.length > 1) throw new Error("No Company '" + key + "' tidak unik. Edit dibatalkan agar baris yang salah tidak tertimpa.");
  if (!matches.length) throw new Error("No Company '" + key + "' tidak ditemukan. Muat ulang data sebelum menyimpan.");
  const rowNumber = matches[0], existingRow = values[rowNumber - 1];
  assertCanEditCompanyRow_(headers, existingRow);
  const currentVersion = Number(existingRow[versionColumn] || 0);
  const conflict = expectedVersionConflict_(expectedVersion, currentVersion, "Company", "", "");
  if (conflict) return conflict;

  const profile = getCurrentUserProfile_();
  const vendorOwnEdit = ROLE_ENFORCEMENT_ENABLED &&
    !roleHasPermission_(profile, "company.manage") &&
    roleHasPermission_(profile, "company.edit_own");
  const companyIdentityFields = ["nocompany", "companyno", "vendorno", "companyid", "vendorcode", "no365"];
  const newRow = headers.map(function (header, columnIndex) {
    const normalized = String(header || "").trim().toLowerCase().replace(/[\s_-]+/g, "");
    if (header === "Version") return currentVersion + 1;
    if (vendorOwnEdit && companyIdentityFields.indexOf(normalized) >= 0) return existingRow[columnIndex];
    return Object.prototype.hasOwnProperty.call(rowData || {}, header)
      ? normalizeCellValue_(rowData[header]) : existingRow[columnIndex];
  });
  assertUniqueCompanyNo_(sheet, newRow[keyColumn], rowNumber);
  forceTextColumns_(sheet, headers, rowNumber, 1);
  sheet.getRange(rowNumber, 1, 1, newRow.length).setValues([sanitizeSpreadsheetRow_(newRow)]);
  const revision = bumpSheetRevision_(sheet.getName());
  return { success: true, message: "Baris Company berhasil diperbarui.", rowNumber: rowNumber, version: currentVersion + 1, revision: revision };
}

function deleteCompanyRow_(sheet, originalNoCompany, expectedVersion) {
  ensureCompanyVersionColumn_(sheet);
  const values = sheet.getDataRange().getDisplayValues();
  const headers = values[0].map(function (value) { return String(value || "").trim(); });
  const keyColumn = findHeaderIndex_(headers, ["No Company", "Company No", "Vendor No"]);
  const versionColumn = findHeaderIndex_(headers, ["Version"]);
  const key = String(originalNoCompany == null ? "" : originalNoCompany).trim();
  const matches = [];
  for (let i = 1; i < values.length; i++) if (String(values[i][keyColumn] || "").trim() === key) matches.push(i + 1);
  if (matches.length > 1) throw new Error("No Company '" + key + "' tidak unik. Delete dibatalkan.");
  if (!matches.length) return { success: false, message: "No Company '" + key + "' tidak ditemukan." };

  const rowNumber = matches[0];
  assertUniqueCompanyNo_(sheet, originalNoCompany, rowNumber);
  const currentVersion = Number(values[rowNumber - 1][versionColumn] || 0);
  const conflict = expectedVersionConflict_(expectedVersion, currentVersion, "Company", "", "");
  if (conflict) return conflict;
  sheet.deleteRow(rowNumber);
  const revision = bumpSheetRevision_(sheet.getName());
  return { success: true, message: "Data Company berhasil dihapus.", deletedKey: key, deletedVersion: currentVersion, revision: revision };
}

/* =========================================================
   PROCUREMENT ADD / EDIT / DELETE
========================================================= */

function addProcurement_(sheet, formData) {
  const headers = ensureProcurementMetadataColumns_(sheet);
  const mapped = mapFormData_(formData || {});
  applyProcurementDerivedRoundState_(mapped);
  const noPR = String(mapped["No PR"] || "").trim();
  if (!noPR) throw new Error("No PR wajib diisi.");
  const assignDate = procurementAssignDateFromObject_(mapped);
  const statusPR = String(mapped["Status PR"] || "").trim();
  const hasAssignDate = String(assignDate == null ? "" : assignDate).trim() !== "";
  if (!hasAssignDate && !procurementStatusAllowsBlankAssign_(statusPR)) {
    throw new Error("Assign PR Date wajib diisi untuk Status PR ini.");
  }
  const prYear = hasAssignDate ? procurementYearFromAssignDate_(assignDate) : "";
  ensureUniqueProcurementPR_(sheet, noPR, assignDate, 0, statusPR);

  const rowIndex = sheet.getLastRow() + 1;
  const now = new Date().toISOString();
  const actor = currentActorEmail_(formData);
  const procurementId = "PROC-" + Utilities.getUuid();
  ensureUniqueProcurementId_(sheet, procurementId, 0);

  const activeProfile = getCurrentUserProfile_();
  const metadata = {
    "Procurement ID": procurementId,
    "PR Year": prYear,
    "Owner Name": activeProfile.name ||
      readFirstPresent_(formData, ["ownerName", "Owner Name"]),
    "Owner NIP": readFirstPresent_(formData, ["ownerNIP", "Owner NIP", "NIP"]),
    "Owner Email": activeProfile.email ||
      readFirstPresent_(formData, ["ownerEmail", "Owner Email", "Email Perusahaan"]),
    "Version": 1,
    "Created At": now,
    "Created By": actor,
    "Updated At": now,
    "Updated By": actor
  };

  const row = headers.map(function (header) {
    if (Object.prototype.hasOwnProperty.call(metadata, header)) {
      return normalizeProcurementValueForSheet_(header, metadata[header]);
    }
    return Object.prototype.hasOwnProperty.call(mapped, header)
      ? normalizeProcurementValueForSheet_(header, mapped[header])
      : "";
  });

  copyProcurementRowFormat_(sheet, rowIndex, row.length);
  forceTextColumns_(sheet, headers, rowIndex, 1);
  sheet.getRange(rowIndex, 1, 1, row.length).setValues([sanitizeSpreadsheetRow_(row)]);
  const revision = bumpSheetRevision_(sheet.getName());
  let formattingWarning = "";
  try { applyProcurementDateFormats_(sheet, headers, rowIndex, 1); }
  catch (formatError) { formattingWarning = errorMessage_(formatError); }

  return {
    success: true,
    message: "Data Procurement berhasil ditambahkan.",
    rowNumber: rowIndex,
    procurementId: procurementId,
    version: 1,
    revision: revision,
    formattingWarning: formattingWarning
  };
}

function editProcurement_(sheet, formData, originalPR) {
  const headers = ensureProcurementMetadataColumns_(sheet);
  const rawValues = sheet.getDataRange().getValues();
  const displayValues = sheet.getDataRange().getDisplayValues();

  if (!rawValues.length) throw new Error("Sheet Procurement belum mempunyai header.");

  const prColumn = findHeaderIndex_(headers, ["No PR", "PR No", "PR Number"]);
  const idColumn = findHeaderIndex_(headers, ["Procurement ID"]);
  const versionColumn = findHeaderIndex_(headers, ["Version"]);
  if (prColumn < 0) throw new Error("Kolom 'No PR' tidak ditemukan.");

  const key = String(originalPR == null ? "" : originalPR).trim();
  const incomingId = String(formData.procurementId || formData["Procurement ID"] || "").trim();
  const expectedVersionRaw = readFirstPresent_(formData, ["__version", "version", "Version"]);
  const mapped = mapFormData_(formData || {});
  const matchingIndices = [];
  for (let scan = 1; scan < displayValues.length; scan++) {
    const sameId = incomingId && idColumn >= 0 &&
      String(displayValues[scan][idColumn] || "").trim() === incomingId;
    const samePR = key && String(displayValues[scan][prColumn] || "").trim() === key;
    if (incomingId ? sameId : samePR) matchingIndices.push(scan);
  }
  if (matchingIndices.length > 1) {
    return {
      success: false,
      conflict: true,
      ambiguous: true,
      message: "Identitas Procurement tidak unik. Muat ulang dan gunakan Procurement ID yang benar."
    };
  }
  if (!matchingIndices.length) {
    return { success: false, message: "No PR '" + key + "' tidak ditemukan." };
  }

  for (let index = matchingIndices[0]; index <= matchingIndices[0]; index++) {
    const sameId = incomingId && idColumn >= 0 &&
      String(displayValues[index][idColumn] || "").trim() === incomingId;
    const samePR = key && String(displayValues[index][prColumn] || "").trim() === key;
    // Procurement ID selalu menjadi identitas utama. Fallback No PR hanya
    // dipakai untuk record lama yang belum memiliki ID.
    if (incomingId ? !sameId : !samePR) continue;

    assertCanEditProcurementRow_(headers, displayValues[index]);
    const rowNumber = index + 1;
    const newPR = String(mapped["No PR"] || displayValues[index][prColumn] || "").trim();
    const assignDate = procurementAssignDateFromObject_(mapped) || valueByHeader_(displayValues[index], headers, "Assign PR Date") || valueByHeader_(displayValues[index], headers, "Assign PR") || valueByHeader_(displayValues[index], headers, "Assign Date");
    const statusPR = String(
      Object.prototype.hasOwnProperty.call(mapped, "Status PR")
        ? mapped["Status PR"]
        : valueByHeader_(displayValues[index], headers, "Status PR")
    ).trim();
    const hasAssignDate = String(assignDate == null ? "" : assignDate).trim() !== "";
    if (!hasAssignDate && !procurementStatusAllowsBlankAssign_(statusPR)) {
      throw new Error("Assign PR Date wajib diisi untuk Status PR ini.");
    }
    const prYear = hasAssignDate ? procurementYearFromAssignDate_(assignDate) : "";
    ensureUniqueProcurementPR_(sheet, newPR, assignDate, rowNumber, statusPR);

    const currentVersion = versionColumn >= 0 ? Number(displayValues[index][versionColumn] || 1) : 1;
    const versionConflict = expectedVersionConflict_(
      expectedVersionRaw,
      currentVersion,
      "Procurement",
      valueByHeader_(displayValues[index], headers, "Updated By"),
      valueByHeader_(displayValues[index], headers, "Updated At")
    );
    if (versionConflict) return versionConflict;

    const nextVersion = currentVersion + 1;
    const now = new Date().toISOString();
    const actor = currentActorEmail_(formData);
    const newRow = headers.map(function (header, columnIndex) {
      if (header === "Version") return nextVersion;
      if (header === "PR Year") return prYear;
      if (header === "Updated At") return now;
      if (header === "Updated By") return actor;
      // Ownership dan metadata penciptaan adalah field sistem. Request EDIT
      // tidak boleh memindahkan kepemilikan record ke Buyer lain atau menulis
      // ulang jejak penciptaan melalui payload yang dimanipulasi.
      if (["Owner Name", "Owner NIP", "Owner Email", "Created At", "Created By"].indexOf(header) >= 0) {
        return normalizeProcurementValueForSheet_(header, rawValues[index][columnIndex]);
      }
      if (header === "Procurement ID") {
        return incomingId || rawValues[index][columnIndex] || ("PROC-" + Utilities.getUuid());
      }
      return Object.prototype.hasOwnProperty.call(mapped, header)
        ? normalizeProcurementValueForSheet_(header, mapped[header])
        : normalizeProcurementValueForSheet_(header, rawValues[index][columnIndex]);
    });

    // Status Rebid adalah field turunan. Selalu hitung dari Round PR aktif,
    // Company / Submit Company round tersebut, dan Finish Date terbaru.
    const derivedRowObject = {};
    headers.forEach(function (header, columnIndex) {
      if (header) derivedRowObject[header] = newRow[columnIndex];
    });
    applyProcurementDerivedRoundState_(derivedRowObject);
    const statusRebidIndex = findHeaderIndex_(headers, ["Status Rebid"]);
    if (statusRebidIndex >= 0) {
      newRow[statusRebidIndex] = normalizeCellValue_(derivedRowObject["Status Rebid"]);
    }

    forceTextColumns_(sheet, headers, rowNumber, 1);
    sheet.getRange(rowNumber, 1, 1, newRow.length).setValues([sanitizeSpreadsheetRow_(newRow)]);
    const revision = bumpSheetRevision_(sheet.getName());
    let formattingWarning = "";
    try { applyProcurementDateFormats_(sheet, headers, rowNumber, 1); }
    catch (formatError) { formattingWarning = errorMessage_(formatError); }

    return {
      success: true,
      message: "Data Procurement berhasil diperbarui.",
      rowNumber: rowNumber,
      procurementId: newRow[idColumn],
      version: nextVersion,
      revision: revision,
      formattingWarning: formattingWarning
    };
  }

  return { success: false, message: "No PR '" + key + "' tidak ditemukan." };
}

function updateProcurementNote_(sheet, procurementId, note, expectedVersion) {
  const headers = ensureProcurementMetadataColumns_(sheet);
  const targetId = String(procurementId == null ? "" : procurementId).trim();
  if (!targetId) throw new Error("Procurement ID wajib diisi untuk update Note.");

  const idColumn = findHeaderIndex_(headers, ["Procurement ID"]);
  const noteColumn = findHeaderIndex_(headers, ["Note"]);
  const versionColumn = findHeaderIndex_(headers, ["Version"]);
  const updatedAtColumn = findHeaderIndex_(headers, ["Updated At"]);
  const updatedByColumn = findHeaderIndex_(headers, ["Updated By"]);

  if (idColumn < 0) throw new Error("Kolom Procurement ID tidak ditemukan.");
  if (noteColumn < 0) throw new Error("Kolom Note tidak ditemukan.");

  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return { success: false, message: "Data Procurement tidak ditemukan." };

  const ids = sheet.getRange(2, idColumn + 1, lastRow - 1, 1).getDisplayValues();
  let rowNumber = -1;
  for (let index = 0; index < ids.length; index++) {
    if (String(ids[index][0] || "").trim() === targetId) {
      rowNumber = index + 2;
      break;
    }
  }

  if (rowNumber < 0) {
    return { success: false, message: "Data Procurement tidak ditemukan." };
  }

  const currentRow = sheet.getRange(rowNumber, 1, 1, headers.length).getDisplayValues()[0];
  assertCanEditProcurementRow_(headers, currentRow);

  const currentVersion = versionColumn >= 0 ? Number(currentRow[versionColumn] || 1) : 1;
  const versionConflict = expectedVersionConflict_(
    expectedVersion,
    currentVersion,
    "Note Procurement",
    updatedByColumn >= 0 ? currentRow[updatedByColumn] : "",
    updatedAtColumn >= 0 ? currentRow[updatedAtColumn] : ""
  );
  if (versionConflict) return versionConflict;

  const nextVersion = currentVersion + 1;
  const now = new Date().toISOString();
  const actor = currentActorEmail_({});
  const noteValue = note == null ? "" : String(note);
  const rawRow = sheet.getRange(rowNumber, 1, 1, headers.length).getValues()[0].slice();
  rawRow[noteColumn] = sanitizeSpreadsheetCell_(noteValue);
  if (versionColumn >= 0) rawRow[versionColumn] = nextVersion;
  if (updatedAtColumn >= 0) rawRow[updatedAtColumn] = now;
  if (updatedByColumn >= 0) rawRow[updatedByColumn] = actor;
  // Satu setValues mengganti seluruh record agar Note, Version, dan metadata
  // tidak tertinggal dalam kondisi parsial bila salah satu write gagal.
  sheet.getRange(rowNumber, 1, 1, headers.length).setValues([sanitizeSpreadsheetRow_(rawRow)]);

  const revision = bumpSheetRevision_(sheet.getName());
  return {
    success: true,
    message: "Note Procurement berhasil diperbarui.",
    rowNumber: rowNumber,
    procurementId: targetId,
    version: nextVersion,
    revision: revision
  };
}

function procurementObjectOwnershipEmail_(object) {
  // Owner Email adalah sumber utama untuk data baru. Created By hanya dipakai
  // sebagai fallback data lama yang dibuat sebelum kolom Owner Email tersedia.
  const ownerEmail = String(rowValueByAliases_(object, ["Owner Email"]) || "")
    .trim().toLowerCase();
  if (ownerEmail) return ownerEmail;
  return String(rowValueByAliases_(object, ["Created By"]) || "")
    .trim().toLowerCase();
}

function procurementRowOwnershipEmail_(headers, row) {
  const object = {};
  headers.forEach(function (header, index) {
    if (header) object[header] = row[index];
  });
  return procurementObjectOwnershipEmail_(object);
}

function assertCanDeleteProcurementRow_(headers, row) {
  if (!ROLE_ENFORCEMENT_ENABLED) return true;

  const profile = getCurrentUserProfile_();
  if (
    roleHasPermission_(profile, "procurement.delete") ||
    roleHasPermission_(profile, "*")
  ) return true;

  if (!roleHasPermission_(profile, "procurement.delete_own")) {
    throw new Error("Anda tidak memiliki akses delete Procurement.");
  }

  // Delete own memakai exact email. Updated By tidak pernah dipakai karena
  // pengedit data belum tentu pemilik record.
  const ownerEmail = procurementRowOwnershipEmail_(headers, row);
  const currentEmail = String(profile.email || "").trim().toLowerCase();

  if (currentEmail && ownerEmail && ownerEmail === currentEmail) return true;

  throw new Error("Anda hanya dapat menghapus Procurement milik sendiri.");
}

function deleteProcurement_(sheet, noPR, procurementId, assignDate, expectedVersion) {
  const headers = ensureProcurementMetadataColumns_(sheet);
  const values = sheet.getDataRange().getDisplayValues();
  const prColumn = findHeaderIndex_(headers, ["No PR", "PR No", "PR Number"]);
  const idColumn = findHeaderIndex_(headers, ["Procurement ID"]);
  const assignColumn = findHeaderIndex_(headers, ["Assign PR Date", "Assign PR", "Assign Date"]);
  const versionColumn = findHeaderIndex_(headers, ["Version"]);
  const updatedByColumn = findHeaderIndex_(headers, ["Updated By"]);
  const updatedAtColumn = findHeaderIndex_(headers, ["Updated At"]);
  const targetId = String(procurementId || "").trim();
  const targetPR = String(noPR || "").trim();
  const targetYear = assignDate ? procurementYearFromAssignDate_(assignDate) : 0;
  const matches = [];

  for (let index = 1; index < values.length; index++) {
    const rowId = idColumn >= 0 ? String(values[index][idColumn] || "").trim() : "";
    const rowPR = prColumn >= 0 ? String(values[index][prColumn] || "").trim() : "";

    if (targetId) {
      if (rowId === targetId) matches.push(index + 1);
      continue;
    }

    if (!targetPR || rowPR !== targetPR) continue;
    if (targetYear && assignColumn >= 0) {
      try {
        if (procurementYearFromAssignDate_(values[index][assignColumn]) !== targetYear) continue;
      } catch (ignoreInvalidDate) {
        continue;
      }
    }
    matches.push(index + 1);
  }

  if (!matches.length) {
    return { success: false, message: "Data Procurement tidak ditemukan." };
  }
  if (matches.length > 1) {
    return {
      success: false,
      ambiguous: true,
      message: "No PR ditemukan pada lebih dari satu record. Hapus menggunakan Procurement ID."
    };
  }

  // Defense in depth: permission action saja tidak cukup. Ownership row
  // diverifikasi lagi di server tepat sebelum delete.
  const targetRow = values[matches[0] - 1];
  assertCanDeleteProcurementRow_(headers, targetRow);

  const currentVersion = versionColumn >= 0 ? Number(targetRow[versionColumn] || 1) : 1;
  const versionConflict = expectedVersionConflict_(
    expectedVersion,
    currentVersion,
    "Procurement delete",
    updatedByColumn >= 0 ? targetRow[updatedByColumn] : "",
    updatedAtColumn >= 0 ? targetRow[updatedAtColumn] : ""
  );
  if (versionConflict) return versionConflict;

  sheet.deleteRow(matches[0]);
  return {
    success: true,
    message: "Data Procurement berhasil dihapus.",
    rowNumber: matches[0],
    procurementId: targetId,
    revision: bumpSheetRevision_(sheet.getName())
  };
}

/**
 * All Clear BUYER yang aman:
 * - hanya Owner Email exact match dengan akun login;
 * - Created By menjadi fallback khusus data lama tanpa Owner Email;
 * - delete dari bawah ke atas supaya nomor row tidak bergeser;
 * - revision dicek sebelum mutasi;
 * - revision hanya dinaikkan satu kali setelah batch selesai.
 */
function clearOwnProcurement_(sheet, profile, expectedRevision) {
  const activeProfile = profile || getCurrentUserProfile_();
  if (normalizeRole_(activeProfile && activeProfile.role) !== "BUYER") {
    throw new Error("CLEAR_OWN_PROCUREMENT hanya tersedia untuk role BUYER.");
  }
  if (!activeProfile.found || !activeProfile.active) {
    throw new Error("Sesi Buyer tidak valid atau akun tidak aktif.");
  }

  const buyerEmail = String(activeProfile.email || "").trim().toLowerCase();
  if (!buyerEmail) throw new Error("Email akun BUYER tidak ditemukan.");

  const currentRevision = getSheetRevision_(sheet.getName());
  const revisionConflict = expectedRevisionConflict_(sheet.getName(), expectedRevision, "Procurement All Clear");
  if (revisionConflict) return revisionConflict;

  const headers = ensureProcurementMetadataColumns_(sheet);
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return {
    success: true, deletedCount: 0, ownerEmail: buyerEmail,
    revision: getSheetRevision_(sheet.getName()),
    message: "Tidak ada data Procurement milik akun BUYER yang perlu dihapus."
  };
  if (findHeaderIndex_(headers, ["Owner Email"]) < 0 &&
      findHeaderIndex_(headers, ["Created By"]) < 0) {
    throw new Error("Kolom kepemilikan Procurement tidak ditemukan.");
  }

  const width = Math.max(sheet.getLastColumn(), headers.length);
  const values = sheet.getRange(2, 1, lastRow - 1, width).getDisplayValues();
  const targets = [];
  for (let index = 0; index < values.length; index++) {
    if (procurementRowOwnershipEmail_(headers, values[index]) === buyerEmail) {
      targets.push(index + 2);
    }
  }
  if (!targets.length) return {
    success: true, deletedCount: 0, ownerEmail: buyerEmail,
    revision: currentRevision,
    message: "Tidak ada data Procurement milik akun BUYER yang perlu dihapus."
  };

  // Pastikan seluruh target masih milik Buyer sebelum mutasi pertama.
  // ScriptLock sudah diambil di doPost sehingga request lain tidak dapat
  // menyisipkan atau memindahkan record melalui backend saat proses berlangsung.
  const verified = sheet.getRange(2, 1, lastRow - 1, width).getDisplayValues();
  const snapshots = targets.map(function (rowNumber) {
    const range = sheet.getRange(rowNumber, 1, 1, width);
    return {
      rowNumber: rowNumber,
      values: range.getValues()[0],
      formulas: range.getFormulas()[0]
    };
  });
  targets.forEach(function (rowNumber) {
    if (procurementRowOwnershipEmail_(headers, verified[rowNumber - 2]) !== buyerEmail) {
      throw new Error("Ownership berubah saat All Clear. Proses dibatalkan.");
    }
  });

  // Revision dinaikkan sebelum mutasi. Jika write/rollback gagal, seluruh tab
  // lama tetap dipaksa refresh dan tidak dapat menyimpan snapshot yang stale.
  const revision = bumpSheetRevision_(sheet.getName());
  try {
    // Hapus hanya baris yang telah diverifikasi. Pengelompokan baris berurutan
    // mengurangi pemanggilan Spreadsheet API dan mempertahankan posisi Buyer lain.
    let start = targets[0];
    let previous = start;
    for (let index = 1; index <= targets.length; index++) {
      const next = index < targets.length ? targets[index] : -1;
      if (next === previous + 1) {
        previous = next;
        continue;
      }
      sheet.getRange(start, 1, previous - start + 1, width).clearContent();
      if (next > 0) { start = next; previous = next; }
    }
    SpreadsheetApp.flush();
  } catch (clearError) {
    try {
      snapshots.forEach(function (snapshot) {
        const restoredRow = snapshot.values.map(function (value, columnIndex) {
          return snapshot.formulas[columnIndex] || value;
        });
        sheet.getRange(snapshot.rowNumber, 1, 1, width).setValues([restoredRow]);
      });
      SpreadsheetApp.flush();
    } catch (rollbackError) {
      throw new Error(
        "All Clear gagal dan pemulihan record Buyer juga gagal. " +
        "Kesalahan tulis: " + errorMessage_(clearError) +
        ". Kesalahan rollback: " + errorMessage_(rollbackError)
      );
    }
    throw clearError;
  }
  return {
    success: true,
    message: targets.length + " data Procurement milik " + buyerEmail + " berhasil dihapus.",
    deletedCount: targets.length,
    ownerEmail: buyerEmail,
    revision: revision
  };
}

function mapFormData_(data) {
  data = data || {};
  const mapped = {};

  copyField_(mapped, data, ["noPR", "No PR"], ["No PR"]);
  copyField_(mapped, data, ["Description", "description"], ["Description"]);
  copyField_(mapped, data, ["previoussubmitpo", "Previous Submit PO"], ["Previous Submit PO"]);
  copyField_(mapped, data, ["finalvendorlist", "Final Vendor List"], ["Final Vendor List"]);
  copyField_(mapped, data, ["finalsubmitvendor", "Final Submit Vendor"], ["Final Submit Vendor"]);

  // Status Rebid dan Round PR adalah dua kolom berbeda.
  copyField_(mapped, data, ["statusrebid", "Status Rebid"], ["Status Rebid"]);
  copyField_(mapped, data, ["roundpr", "Round PR", "roundpo", "Round PO"], ["Round PR"]);

  copyField_(mapped, data, ["pic", "PIC"], ["PIC"]);
  copyField_(mapped, data,
    ["assignprdate", "Assign Date", "Assign PR", "Assign PR Date"],
    ["Assign Date", "Assign PR", "Assign PR Date"]
  );
  copyField_(mapped, data, ["departement", "Departement", "Department"], ["Departement", "Department"]);
  copyField_(mapped, data, ["pengadaan", "Pengadaan"], ["Pengadaan"]);
  copyField_(mapped, data, ["statuspr", "Status PR"], ["Status PR"]);
  copyField_(mapped, data, ["rfq", "RFQ"], ["RFQ"]);
  copyField_(mapped, data,
    ["estpricerp", "Est. Price PR", "Est. Price PR (USD)"],
    ["Est. Price PR", "Est. Price PR (USD)"]
  );
  copyField_(mapped, data,
    ["estpriceus", "Est. Price US - Rp", "Est. Price US-Rp"],
    ["Est. Price US - Rp", "Est. Price US-Rp"]
  );
  copyField_(mapped, data,
    ["usdidrrate", "USD/IDR Rate", "USD IDR Rate"],
    ["USD/IDR Rate", "USD IDR Rate"]
  );
  copyField_(mapped, data,
    ["usdidrratedate", "USD/IDR Rate Date", "USD IDR Rate Date"],
    ["USD/IDR Rate Date", "USD IDR Rate Date"]
  );
  copyField_(mapped, data,
    ["usdidrsource", "USD/IDR Source", "USD IDR Source"],
    ["USD/IDR Source", "USD IDR Source"]
  );
  copyField_(mapped, data,
    ["usdidrlocked", "USD/IDR Locked", "USD IDR Locked"],
    ["USD/IDR Locked", "USD IDR Locked"]
  );
  copyField_(mapped, data, ["flowprocess", "Flow Process"], ["Flow Process"]);

  for (let roundNumber = 0; roundNumber <= MAX_ROUND; roundNumber++) {
    const lower = "r" + roundNumber;
    const upper = "R" + roundNumber;

    copyField_(mapped, data,
      [lower + "company", upper + " Company"],
      [upper + " Company"]
    );
    copyField_(mapped, data,
      [lower + "submitcompany", upper + " Submit Company"],
      [upper + " Submit Company"]
    );
    copyField_(mapped, data,
      [lower + "startdate", upper + " Start Date"],
      [upper + " Start Date"]
    );
    copyField_(mapped, data,
      [lower + "finishdate", upper + " Finish Date"],
      [upper + " Finish Date"]
    );
  }

  // Kompatibilitas form lama yang hanya mengirim vendor untuk round aktif.
  const activeRound = normalizeRound_(readFirstPresent_(data, ["roundpr", "Round PR", "roundpo", "Round PO"]));
  if (activeRound) {
    copyField_(mapped, data, ["roundcompany"], [activeRound + " Company"]);
    copyField_(mapped, data, ["roundsubmitcompany"], [activeRound + " Submit Company"]);
    copyField_(mapped, data, ["roundstartdate"], [activeRound + " Start Date"]);
    copyField_(mapped, data, ["roundfinishdate"], [activeRound + " Finish Date"]);
  }

  copyField_(mapped, data, ["winnerpo", "Winner PO"], ["Winner PO"]);
  copyField_(mapped, data,
    ["emailwinnerpo", "Email Winner PO", "Winner PO Email"],
    ["Email Winner PO", "Winner PO Email"]
  );
  copyField_(mapped, data, ["nopo", "No PO"], ["No PO"]);
  copyField_(mapped, data,
    ["pricerp", "Price (Rp) Excl. PPn", "Price (Rp) Excl. PPN"],
    ["Price (Rp) Excl. PPn", "Price (Rp) Excl. PPN"]
  );
  copyField_(mapped, data,
    ["cqscreatedate", "CQS Create Date", "CQS Created Date"],
    ["CQS Create Date", "CQS Created Date"]
  );
  copyField_(mapped, data, ["cqsapprovaldate", "CQS Approval Date"], ["CQS Approval Date"]);
  copyField_(mapped, data, ["pocreatedate", "PO Create Date"], ["PO Create Date"]);
  copyField_(mapped, data, ["podeldate", "PO Del. Date", "PO Delivery Date"], ["PO Del. Date", "PO Delivery Date"]);
  copyField_(mapped, data,
    ["actualporeldate", "Actual PO Rel. Date", "actualporeleasedate", "Actual PO Release Date"],
    ["Actual PO Rel. Date", "Actual PO Release Date"]
  );
  copyField_(mapped, data,
    ["actualpodeldate", "Actual PO Del. Date", "Actual PO Delivery Date"],
    ["Actual PO Del. Date", "Actual PO Delivery Date"]
  );
  copyField_(mapped, data,
    ["days", "Days Calender (Days)", "Days Calendar (Days)"],
    ["Days Calender (Days)", "Days Calendar (Days)"]
  );
  copyField_(mapped, data,
    ["actualreceivedpo", "Actual Received PO (GRN Date)", "GRN Date"],
    ["Actual Received PO (GRN Date)", "GRN Date"]
  );
  copyField_(mapped, data, ["note", "Note"], ["Note"]);
  copyField_(mapped, data, ["folderid", "Folder ID"], ["Folder ID"]);
  copyField_(mapped, data,
    ["folderlink", "Folder LINK", "Folder Link"],
    ["Folder LINK", "Folder Link"]
  );

  // Field yang sudah memakai nama header asli tetap diterima.
  Object.keys(data).forEach(function (key) {
    if (key.indexOf("__") === 0) return;
    if (key === "folderstructure") return;
    if (key.indexOf(" ") < 0) return;

    const value = data[key];
    if (value == null || typeof value !== "object") {
      mapped[key] = normalizeCellValue_(value);
    }
  });

  return mapped;
}

/* =========================================================
   MASTER TEMPLATE PERMANEN
   BidderList / RFQ / CQS dibaca dari Google Drive sebagai Base64.
   Frontend membuat salinan di memori sehingga file master tidak berubah.
========================================================= */

function normalizeMasterTemplateType_(value) {
  const normalized = String(value == null ? "" : value)
    .trim()
    .toUpperCase()
    .replace(/\.XLSX$/i, "")
    .replace(/[^A-Z0-9]/g, "");

  if (normalized === "BIDDERLIST" || normalized === "BIDDER") return "BIDDERLIST";
  if (normalized === "RFQ") return "RFQ";
  if (normalized === "CQS") return "CQS";
  return "";
}

function normalizedMasterTemplateFileName_(value) {
  return String(value == null ? "" : value)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function findMasterTemplateFile_(templateType) {
  const type = normalizeMasterTemplateType_(templateType);
  const definition = MASTER_TEMPLATE_DEFINITIONS[type];

  if (!type || !definition) {
    throw new Error(
      "Jenis master template tidak dikenali. Gunakan BIDDERLIST, RFQ, atau CQS."
    );
  }

  const folder = DriveApp.getFolderById(MASTER_TEMPLATE_FOLDER_ID);
  let newestExact = null;
  let newestExactTime = -1;

  // Prioritaskan nama standar agar isi folder master tetap terkontrol.
  definition.aliases.forEach(function (fileName) {
    const exactFiles = folder.getFilesByName(fileName);
    while (exactFiles.hasNext()) {
      const file = exactFiles.next();
      const updated = file.getLastUpdated();
      const timestamp = updated ? updated.getTime() : 0;
      if (!newestExact || timestamp >= newestExactTime) {
        newestExact = file;
        newestExactTime = timestamp;
      }
    }
  });

  if (newestExact) return newestExact;

  // Fallback case-insensitive untuk menghindari gagal hanya karena spasi/case.
  const keyword = normalizedMasterTemplateFileName_(definition.keyword);
  const files = folder.getFiles();
  let newestFallback = null;
  let newestFallbackTime = -1;

  while (files.hasNext()) {
    const file = files.next();
    const fileName = String(file.getName() || "");
    if (!/\.xlsx$/i.test(fileName)) continue;

    const normalizedName = normalizedMasterTemplateFileName_(fileName);
    if (!normalizedName || normalizedName.indexOf(keyword) < 0) continue;

    const updated = file.getLastUpdated();
    const timestamp = updated ? updated.getTime() : 0;
    if (!newestFallback || timestamp >= newestFallbackTime) {
      newestFallback = file;
      newestFallbackTime = timestamp;
    }
  }

  if (newestFallback) return newestFallback;

  throw new Error(
    "Master " + type + " tidak ditemukan di folder master. " +
    "Gunakan nama: " + definition.aliases.join(" atau ") + "."
  );
}

function getMasterTemplate_(templateType) {
  const type = normalizeMasterTemplateType_(templateType);
  const file = findMasterTemplateFile_(type);
  const mimeType = String(file.getMimeType() || "");

  if (mimeType === "application/vnd.google-apps.spreadsheet") {
    throw new Error(
      "Master " + type + " masih berupa Google Sheets. " +
      "Simpan atau upload sebagai file XLSX tanpa konversi."
    );
  }

  const blob = file.getBlob();
  const bytes = blob.getBytes();
  const updatedAt = file.getLastUpdated();

  return {
    success: true,
    templateType: type,
    fileId: file.getId(),
    fileName: file.getName(),
    mimeType: mimeType,
    size: bytes.length,
    updatedAt: updatedAt ? updatedAt.toISOString() : "",
    source: "GOOGLE_DRIVE_MASTER_FOLDER",
    base64: Utilities.base64Encode(bytes)
  };
}

function listMasterTemplates_() {
  const templates = {};
  const errors = {};

  Object.keys(MASTER_TEMPLATE_DEFINITIONS).forEach(function (type) {
    try {
      const file = findMasterTemplateFile_(type);
      const updatedAt = file.getLastUpdated();
      templates[type] = {
        fileId: file.getId(),
        fileName: file.getName(),
        mimeType: file.getMimeType(),
        size: Number(file.getSize() || 0),
        updatedAt: updatedAt ? updatedAt.toISOString() : ""
      };
    } catch (error) {
      errors[type] = errorMessage_(error);
    }
  });

  return {
    success: Object.keys(errors).length === 0,
    folderId: MASTER_TEMPLATE_FOLDER_ID,
    templates: templates,
    errors: errors,
    message: Object.keys(errors).length
      ? "Sebagian master template belum tersedia."
      : "Semua master template tersedia."
  };
}

/* =========================================================
   FOLDER MANAGER
========================================================= */

function ensureProcurementFolderStructure_(payload) {
  assertProcurementContextAccess_(payload, "write");
  const noPR = cleanFolderName_(payload.noPR);
  const description = cleanFolderName_(payload.description || payload.Description || payload.descriptionText || "");
  const rootFolder = resolveProcurementRootFolder_(payload, noPR, description, true);
  const rounds = collectRoundsFromPayload_(payload);
  const folderMap = readOrEnsureStandardSubfolders_(rootFolder, rounds, true);

  return {
    success: true,
    message: "Susunan folder Procurement berhasil dibuat atau diperbarui.",
    folderId: rootFolder.getId(),
    folderUrl: rootFolder.getUrl(),
    rootFolderId: rootFolder.getId(),
    rootFolderUrl: rootFolder.getUrl(),
    folderMap: folderMap
  };
}

function getProcurementFolderStructure_(payload) {
  assertProcurementContextAccess_(payload, "read");
  const noPR = cleanFolderName_(payload.noPR);
  const description = cleanFolderName_(payload.description || payload.Description || payload.descriptionText || "");
  const rootFolder = resolveProcurementRootFolder_(payload, noPR, description, false);

  if (!rootFolder) {
    return {
      success: false,
      message: "Folder Procurement belum ditemukan."
    };
  }

  const rounds = collectRoundsFromPayload_(payload);
  const folderMap = readOrEnsureStandardSubfolders_(rootFolder, rounds, false);

  return {
    success: true,
    folderId: rootFolder.getId(),
    folderUrl: rootFolder.getUrl(),
    rootFolderId: rootFolder.getId(),
    rootFolderUrl: rootFolder.getUrl(),
    folderMap: folderMap
  };
}

function uploadProcurementFile_(payload) {
  assertProcurementContextAccess_(payload, "write");
  let fileName = cleanFileName_(payload.fileName);

  if (payload.autoFileName || !fileName) {
    fileName = buildProcurementDocumentFileName_(
      payload.documentType || "BIDDERLIST",
      payload
    );
  }

  if (!fileName) {
    throw new Error("Nama file kosong.");
  }

  if (!payload.fileData) {
    throw new Error("Isi file kosong.");
  }

  const noPR = cleanFolderName_(payload.noPR);
  const description = cleanFolderName_(payload.description || payload.Description || payload.descriptionText || "");
  const rootFolder = resolveProcurementRootFolder_(payload, noPR, description, true);
  const rounds = collectRoundsFromPayload_(payload);
  const folderMap = readOrEnsureStandardSubfolders_(rootFolder, rounds, true);

  const documentFolderMap = {
    BIDDERLIST: "02. Bidderlist",
    RFQ: "01. PR Approval",
    CQS: "03. CQS",
    PO: "04. PO",
    CONTRACT: "05. Contract",
    PR: "01. PR Approval"
  };
  const requestedDocumentType = String(payload.documentType || "").trim().toUpperCase();
  const lockedDocumentFolder = documentFolderMap[requestedDocumentType] || "";
  const folderType = lockedDocumentFolder || (
    PROCUREMENT_MAIN_FOLDERS.indexOf(payload.folderType) >= 0
      ? payload.folderType
      : "01. PR Approval"
  );

  let targetInfo = folderMap[folderType];

  if (!targetInfo) {
    throw new Error("Folder tujuan tidak ditemukan: " + folderType);
  }

  let targetFolder = DriveApp.getFolderById(targetInfo.id);

  // Saat pengguna memilih Upload Folder, struktur subfolder dipertahankan.
  const relativeParts = String(payload.relativePath || "")
    .split("/")
    .filter(function (part) { return String(part || "").trim() !== ""; });

  if (relativeParts.length > 2) {
    relativeParts.slice(1, -1).forEach(function (part) {
      const folderName = cleanFolderName_(part);
      if (folderName) {
        targetFolder = getOrCreateChildFolder_(targetFolder, folderName);
      }
    });
  }

  let base64Data = String(payload.fileData || "");
  if (base64Data.indexOf(",") >= 0) {
    base64Data = base64Data.split(",").pop();
  }

  const bytes = Utilities.base64Decode(base64Data);
  if (bytes.length > MAX_UPLOAD_BYTES) {
    throw new Error("Ukuran file melebihi batas 10 MB.");
  }
  const blob = Utilities.newBlob(
    bytes,
    payload.mimeType || "application/octet-stream",
    fileName
  );

  const file = targetFolder.createFile(blob);

  // Dokumen hasil generate web menggantikan versi lama dengan nama yang sama.
  // File baru dibuat lebih dahulu; versi lama baru dipindahkan ke Trash setelah
  // pembuatan berhasil sehingga dokumen terakhir tidak hilang bila upload gagal.
  if (payload.replaceExisting === true) {
    trashOtherFilesByExactName_(targetFolder, fileName, file.getId());
  }

  const updatedAt = file.getLastUpdated();

  return {
    success: true,
    message: "File berhasil disimpan.",
    documentType: requestedDocumentType,
    fileId: file.getId(),
    fileUrl: file.getUrl(),
    previewUrl: "https://drive.google.com/file/d/" + encodeURIComponent(file.getId()) + "/preview",
    fileName: file.getName(),
    mimeType: file.getMimeType(),
    updatedAt: updatedAt ? updatedAt.toISOString() : "",
    folderName: targetFolder.getName(),
    folderPath: rootFolder.getName() + " / " + targetFolder.getName(),
    folderId: rootFolder.getId(),
    folderUrl: rootFolder.getUrl(),
    rootFolderId: rootFolder.getId(),
    rootFolderUrl: rootFolder.getUrl(),
    targetFolderId: targetFolder.getId(),
    targetFolderUrl: targetFolder.getUrl(),
    folderMap: folderMap
  };
}

function trashOtherFilesByExactName_(folder, fileName, keepFileId) {
  const files = folder.getFilesByName(String(fileName || ""));
  while (files.hasNext()) {
    const file = files.next();
    if (String(file.getId()) === String(keepFileId || "")) continue;
    try {
      file.setTrashed(true);
    } catch (ignore) {}
  }
}

function fileInfoForWeb_(file, documentType, folderName) {
  if (!file) return null;
  const updatedAt = file.getLastUpdated();
  const parents = file.getParents();
  const parentId = parents.hasNext() ? parents.next().getId() : "";
  return {
    documentType: documentType,
    fileId: file.getId(),
    fileName: file.getName(),
    fileUrl: file.getUrl(),
    previewUrl: "https://drive.google.com/file/d/" + encodeURIComponent(file.getId()) + "/preview",
    mimeType: file.getMimeType(),
    updatedAt: updatedAt ? updatedAt.toISOString() : "",
    folderName: folderName || "",
    targetFolderId: parentId
  };
}

function findNewestFileByExactName_(folder, fileName) {
  const files = folder.getFilesByName(String(fileName || ""));
  let newest = null;
  let newestTime = 0;

  while (files.hasNext()) {
    const file = files.next();
    const time = file.getLastUpdated() ? file.getLastUpdated().getTime() : 0;
    if (!newest || time >= newestTime) {
      newest = file;
      newestTime = time;
    }
  }
  return newest;
}

function getProcurementDocuments_(payload) {
  payload = payload || {};
  assertProcurementContextAccess_(payload, "read");
  const noPR = cleanFolderName_(payload.noPR);
  const description = cleanFolderName_(payload.description || payload.Description || payload.descriptionText || "");
  const rootFolder = resolveProcurementRootFolder_(payload, noPR, description, false);

  if (!rootFolder) {
    return {
      success: true,
      message: "Folder Procurement belum tersedia.",
      documents: {}
    };
  }

  const folderMap = readOrEnsureStandardSubfolders_(
    rootFolder,
    collectRoundsFromPayload_(payload),
    false
  );

  const definitions = [
    { type: "BIDDERLIST", folderName: "02. Bidderlist" },
    { type: "RFQ", folderName: "01. PR Approval" },
    { type: "CQS", folderName: "03. CQS" }
  ];
  const documents = {};

  definitions.forEach(function (definition) {
    const folderInfo = folderMap[definition.folderName];
    if (!folderInfo || !folderInfo.id) return;

    const folder = DriveApp.getFolderById(folderInfo.id);
    const expectedFileName = buildProcurementDocumentFileName_(
      definition.type,
      payload
    );
    const file = findNewestFileByExactName_(folder, expectedFileName);
    if (!file) return;

    documents[definition.type] = fileInfoForWeb_(
      file,
      definition.type,
      definition.folderName
    );
  });

  return {
    success: true,
    message: "Dokumen Procurement berhasil diperiksa.",
    folderId: rootFolder.getId(),
    folderUrl: rootFolder.getUrl(),
    documents: documents
  };
}


function listProcurementFiles_(payload) {
  payload = payload || {};
  const requestedType = String(payload.folderType || "01. PR Approval").trim();
  let sourceFolder = null;
  let sourceLabel = "";

  if (requestedType === "TC_MASTER") {
    sourceFolder = DriveApp.getFolderById(MULTIPLE_EMAIL_TC_FOLDER_ID);
    sourceLabel = "Terms & Conditions";
  } else if (requestedType === "PROCUREMENT_MASTER") {
    sourceFolder = DriveApp.getFolderById(MASTER_TEMPLATE_FOLDER_ID);
    sourceLabel = "Dokumen Master Procurement";
  } else {
    assertProcurementContextAccess_(payload, "read");
    const noPR = cleanFolderName_(payload.noPR);
    const description = cleanFolderName_(payload.description || payload.Description || payload.descriptionText || "");
    if (!noPR) throw new Error("No PR wajib diisi untuk mengambil attachment PR/RFQ.");

    const rootFolder = resolveProcurementRootFolder_(payload, noPR, description, false);
    if (!rootFolder) {
      return {
        success: true,
        message: "Folder Procurement untuk No PR belum ditemukan.",
        files: []
      };
    }

    const folderMap = readOrEnsureStandardSubfolders_(
      rootFolder,
      collectRoundsFromPayload_(payload),
      false
    );
    // Hormati lokasi yang dipilih di Procurement Document Folder. Versi lama
    // selalu membaca 01. PR Approval sehingga file pada Bidderlist, CQS, PO,
    // dan Contract tidak pernah masuk daftar walaupun foldernya benar.
    const resolvedType = PROCUREMENT_MAIN_FOLDERS.indexOf(requestedType) >= 0
      ? requestedType
      : "01. PR Approval";
    const folderInfo = folderMap[resolvedType];
    if (!folderInfo || !folderInfo.id) {
      return {
        success: true,
        message: "Folder " + resolvedType + " belum tersedia.",
        files: []
      };
    }
    sourceFolder = DriveApp.getFolderById(folderInfo.id);
    sourceLabel = resolvedType;
  }

  const files = [];
  collectDriveFilesForEmail_(sourceFolder, sourceLabel, "", files, 0);
  files.sort(function (a, b) {
    return String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""));
  });

  return {
    success: true,
    message: files.length
      ? files.length + " file tersedia."
      : "Folder belum memiliki file.",
    folderType: requestedType,
    sourceFolderId: sourceFolder.getId(),
    sourceFolderUrl: sourceFolder.getUrl(),
    files: files
  };
}

function collectDriveFilesForEmail_(folder, sourceLabel, relativePath, output, depth) {
  if (!folder || depth > 5 || output.length >= 500) return;

  const files = folder.getFiles();
  while (files.hasNext() && output.length < 500) {
    const file = files.next();
    const updatedAt = file.getLastUpdated();
    const fileName = file.getName();
    const extensionParts = String(fileName || "").split(".");
    output.push({
      fileId: file.getId(),
      fileName: fileName,
      fileUrl: file.getUrl(),
      previewUrl: "https://drive.google.com/file/d/" + encodeURIComponent(file.getId()) + "/preview",
      downloadUrl: "https://drive.google.com/uc?export=download&id=" + encodeURIComponent(file.getId()),
      mimeType: file.getMimeType(),
      size: Number(file.getSize() || 0),
      updatedAt: updatedAt ? updatedAt.toISOString() : "",
      extension: extensionParts.length > 1 ? extensionParts.pop().toLowerCase() : "",
      folderType: sourceLabel,
      relativePath: relativePath ? relativePath + "/" + fileName : fileName
    });
  }

  const folders = folder.getFolders();
  while (folders.hasNext() && output.length < 500) {
    const child = folders.next();
    const childPath = relativePath
      ? relativePath + "/" + child.getName()
      : child.getName();
    collectDriveFilesForEmail_(child, sourceLabel, childPath, output, depth + 1);
  }
}


function procurementRootNameMatchesNoPR_(folder, noPR) {
  const normalizedPR = cleanFolderName_(noPR).toLowerCase();
  if (!folder || !normalizedPR) return false;

  const folderName = cleanFolderName_(folder.getName()).toLowerCase();
  return folderName === normalizedPR || folderName.indexOf(normalizedPR + " - ") === 0;
}

function findProcurementRootFromCandidate_(candidateFolder, noPR) {
  if (!candidateFolder || !noPR) return null;

  let currentLevel = [candidateFolder];
  const visited = {};

  // Folder ID lama kadang berisi ID subfolder dokumen. Naik sampai empat
  // tingkat untuk menemukan folder akar yang namanya sesuai No PR aktif.
  for (let depth = 0; depth <= 4 && currentLevel.length; depth++) {
    const nextLevel = [];

    for (let index = 0; index < currentLevel.length; index++) {
      const folder = currentLevel[index];
      const folderId = String(folder.getId() || "");
      if (!folderId || visited[folderId]) continue;
      visited[folderId] = true;

      if (procurementRootNameMatchesNoPR_(folder, noPR)) return folder;

      const parents = folder.getParents();
      while (parents.hasNext()) nextLevel.push(parents.next());
    }

    currentLevel = nextLevel;
  }

  return null;
}

function driveFolderIsWithinRoot_(folder, allowedRootId, maxDepth) {
  const targetId = String(allowedRootId || "").trim();
  if (!folder || !targetId) return false;
  let currentLevel = [folder];
  const visited = {};
  const depthLimit = Math.max(1, Math.min(12, Number(maxDepth || 8)));

  for (let depth = 0; depth <= depthLimit && currentLevel.length; depth++) {
    const nextLevel = [];
    for (let index = 0; index < currentLevel.length; index++) {
      const current = currentLevel[index];
      const currentId = String(current.getId() || "");
      if (!currentId || visited[currentId]) continue;
      if (currentId === targetId) return true;
      visited[currentId] = true;
      const parents = current.getParents();
      while (parents.hasNext()) nextLevel.push(parents.next());
    }
    currentLevel = nextLevel;
  }
  return false;
}

function extractDriveFolderId_(value) {
  const text = String(value || "").trim();
  if (!text) return "";
  const match = text.match(/\/folders\/([A-Za-z0-9_-]+)/);
  return match ? match[1] : "";
}

function resolveProcurementRootFolder_(payload, noPR, description, createIfMissing) {
  payload = payload || {};
  const configuredRootId = PROCUREMENT_ROOT_FOLDER_ID;
  const normalizedPR = String(noPR || "").trim().toLowerCase();
  const normalizedDescription = String(description || "").trim();

  // Pertahankan folder dan seluruh isinya. Setiap root folder yang sudah
  // tervalidasi cocok dengan No PR akan diselaraskan ke nama No PR - Description.
  // Ini juga memperbaiki folder lama yang pernah dibuat hanya dengan No PR
  // atau memiliki Description lama.
  function normalizeProcurementRootName_(folder) {
    if (!folder || !noPR || !normalizedDescription) return folder;

    const currentName = String(folder.getName() || "").trim();
    const completeName = String(noPR).trim() + " - " + normalizedDescription;
    const safeName = completeName.substring(0, 180);

    if (currentName !== safeName) {
      folder.setName(safeName);
    }
    return folder;
  }

  const suppliedFolderIds = [
    String(payload.folderId || "").trim(),
    extractDriveFolderId_(payload.folderUrl || payload.folderLink || "")
  ].filter(function (id, index, values) {
    return id && values.indexOf(id) === index;
  });

  for (let index = 0; index < suppliedFolderIds.length; index++) {
    try {
      const candidate = DriveApp.getFolderById(suppliedFolderIds[index]);
      const matchingRoot = findProcurementRootFromCandidate_(candidate, noPR);
      if (matchingRoot && driveFolderIsWithinRoot_(matchingRoot, configuredRootId, 8)) {
        return normalizeProcurementRootName_(matchingRoot);
      }
    } catch (ignore) {}
  }

  const parent = DriveApp.getFolderById(configuredRootId);

  if (normalizedPR) {
    const folders = parent.getFolders();

    while (folders.hasNext()) {
      const candidate = folders.next();
      const candidateName = String(candidate.getName() || "").trim().toLowerCase();

      if (
        candidateName === normalizedPR ||
        candidateName.indexOf(normalizedPR + " - ") === 0
      ) {
        return normalizeProcurementRootName_(candidate);
      }
    }
  }

  if (!createIfMissing) return null;

  if (!noPR) {
    throw new Error("No PR wajib diisi sebelum membuat folder.");
  }

  const folderName = String(noPR).trim() + (normalizedDescription ? " - " + normalizedDescription : "");
  return parent.createFolder(folderName.substring(0, 180));
}

function readOrEnsureStandardSubfolders_(rootFolder, rounds, createMissing) {
  const map = {};

  PROCUREMENT_MAIN_FOLDERS.forEach(function (folderName) {
    let mainFolder = getChildFolder_(rootFolder, folderName);

    if (!mainFolder && createMissing) {
      mainFolder = rootFolder.createFolder(folderName);
    }

    if (!mainFolder) return;

    const info = folderInfo_(mainFolder);

    if (PROCUREMENT_ROUND_FOLDERS[folderName]) {
      info.rounds = {};

      rounds.forEach(function (round) {
        let roundFolder = getChildFolder_(mainFolder, round);

        if (!roundFolder && createMissing) {
          roundFolder = mainFolder.createFolder(round);
        }

        if (roundFolder) {
          info.rounds[round] = folderInfo_(roundFolder);
        }
      });
    }

    map[folderName] = info;
  });

  return map;
}

function collectRoundsFromPayload_(payload) {
  let source = [];

  if (Array.isArray(payload.rounds)) {
    source = source.concat(payload.rounds);
  }

  if (payload.round) source.push(payload.round);
  if (payload.roundpo) source.push(payload.roundpo);
  if (payload.roundPO) source.push(payload.roundPO);

  let maxRoundNumber = 0;

  source.forEach(function (value) {
    const round = normalizeRound_(value);
    if (!round) return;

    const number = Number(round.substring(1));
    if (number > maxRoundNumber) maxRoundNumber = number;
  });

  maxRoundNumber = Math.min(Math.max(maxRoundNumber, 0), MAX_ROUND);

  const result = [];
  for (let number = 0; number <= maxRoundNumber; number++) {
    result.push("R" + number);
  }

  return result;
}



/* =========================================================
   USD/IDR SNAPSHOT
========================================================= */

function getUsdIdrRate_() {
  const cache = CacheService.getScriptCache();
  const cachedText = cache.get("USD_IDR_RATE_LATEST");

  if (cachedText) {
    try {
      const cached = JSON.parse(cachedText);
      if (cached && Number(cached.rate) > 0) return cached;
    } catch (ignore) {}
  }

  const providers = [
    {
      name: "open.er-api.com",
      url: "https://open.er-api.com/v6/latest/USD",
      read: function (json) {
        return {
          rate: Number(json && json.rates && json.rates.IDR || 0),
          rateDate: String(json && (json.time_last_update_utc || json.time_last_update_unix) || "")
        };
      }
    },
    {
      name: "frankfurter.app",
      url: "https://api.frankfurter.app/latest?from=USD&to=IDR",
      read: function (json) {
        return {
          rate: Number(json && json.rates && json.rates.IDR || 0),
          rateDate: String(json && json.date || "")
        };
      }
    }
  ];

  const errors = [];
  for (let index = 0; index < providers.length; index++) {
    const provider = providers[index];

    try {
      const response = UrlFetchApp.fetch(provider.url, {
        muteHttpExceptions: true,
        followRedirects: true,
        headers: { "Accept": "application/json" }
      });
      const status = Number(response.getResponseCode() || 0);
      if (status < 200 || status >= 300) {
        throw new Error("HTTP " + status);
      }

      const json = JSON.parse(response.getContentText() || "{}");
      const parsed = provider.read(json);
      const rate = Math.round(Number(parsed.rate || 0));

      if (!Number.isFinite(rate) || rate <= 0) {
        throw new Error("Rate IDR tidak tersedia.");
      }

      const result = {
        success: true,
        rate: rate,
        rateDate: parsed.rateDate || new Date().toISOString(),
        source: provider.name,
        checkedAt: new Date().toISOString()
      };

      cache.put("USD_IDR_RATE_LATEST", JSON.stringify(result), 21600);
      return result;
    } catch (error) {
      errors.push(provider.name + ": " + errorMessage_(error));
    }
  }

  return {
    success: false,
    rate: 0,
    rateDate: "",
    source: "",
    checkedAt: new Date().toISOString(),
    message: "Kurs USD/IDR gagal disinkronkan. " + errors.join(" | ")
  };
}

/* =========================================================
   BIDDERLIST -> PROCUREMENT ADMIN
========================================================= */

function saveBidderListToProcurement_(payload) {
  payload = payload || {};

  const sheet = getProcurementSheetOrThrow_(payload.sheet);
  const noPR = String(payload.noPR || "").trim();
  const round = normalizeRound_(payload.round) || "R0";
  if (!noPR) throw new Error("No PR wajib diisi.");

  const invited = uniqueNonBlankStrings_(payload.invitedVendors);
  if (!invited.length) {
    throw new Error("List Invitation Vendor masih kosong.");
  }

  const vendorText = invited.join("\n");
  const lowerRound = round.toLowerCase();
  const actor = currentActorEmail_(payload);
  const savedAt = new Date().toISOString();
  const openDate = String(payload.openDate || "").trim();
  const closeDate = String(payload.closeDate || "").trim();

  // BidderList hanya mengisi Company Name, tanggal pada round aktif, dan
  // Final Vendor List. Submit Company, Final Submit Vendor, Previous Submit
  // PO, Winner PO, dan field Procurement lain tidak disentuh.
  const partial = {
    noPR: noPR,
    __version: Number(payload.procurementVersion || payload.version || 0),
    "BidderList Saved Date": savedAt,
    "BidderList Saved By": actor
  };

  partial[lowerRound + "company"] = vendorText;
  partial["Final Vendor List"] = vendorText;
  if (openDate) {
    partial[lowerRound + "startdate"] = openDate;
  }
  if (closeDate) {
    partial[lowerRound + "finishdate"] = closeDate;
  }

  const result = editProcurement_(sheet, partial, noPR);
  if (!result.success) return result;

  result.message = "Company Name, Start Date, Finish Date, dan Final Vendor List BidderList berhasil disimpan sesuai Round PR.";
  result.noPR = noPR;
  result.round = round;
  result.invitedVendors = invited;
  result.openDate = openDate;
  result.closeDate = closeDate;
  result.savedAt = savedAt;
  result.savedBy = actor;
  result.data = {
    "No PR": noPR,
    "Round PR": round,
    "Round Company": vendorText,
    "Company Name": vendorText,
    "Final Vendor List": vendorText,
    "Start Date": openDate,
    "Finish Date": closeDate,
    roundcompany: vendorText,
    finalvendorlist: vendorText,
    roundstartdate: openDate,
    roundfinishdate: closeDate
  };
  result.data[round + " Company"] = vendorText;
  result.data[round + " Start Date"] = openDate;
  result.data[round + " Finish Date"] = closeDate;
  result.data[lowerRound + "company"] = vendorText;
  result.data[lowerRound + "startdate"] = openDate;
  result.data[lowerRound + "finishdate"] = closeDate;
  return result;
}

function uniqueNonBlankStrings_(values) {
  const source = Array.isArray(values)
    ? values
    : String(values == null ? "" : values).split(/\r?\n|;|\||\u2022/);

  const output = [];
  const seen = {};

  source.forEach(function (value) {
    const text = String(value == null ? "" : value).trim();
    if (!text) return;
    const key = text.toLowerCase().replace(/\s+/g, " ");
    if (seen[key]) return;
    seen[key] = true;
    output.push(text);
  });

  return output;
}

/* =========================================================
   WORKSPACE BIDDERLIST / RFQ / CQS
   Satu record per No PR + Round, aman dari overwrite record lain.
========================================================= */

function getOrCreateWorkspaceSheet_() {
  const spreadsheet = getSpreadsheet_(DOCUMENT_WORKSPACE_SHEET_NAME);
  let sheet = spreadsheet.getSheetByName(DOCUMENT_WORKSPACE_SHEET_NAME);

  if (!sheet) {
    sheet = spreadsheet.insertSheet(DOCUMENT_WORKSPACE_SHEET_NAME);
  }

  const headers = [
    "Key", "No PR", "Round", "Data JSON", "Version",
    "Updated By", "Updated At"
  ];

  if (sheet.getLastRow() < 1 || !sheet.getRange(1, 1, 1, Math.max(sheet.getLastColumn(), 1)).getDisplayValues()[0].some(Boolean)) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
  }

  forceTextColumns_(sheet, headers, 2, Math.max(sheet.getMaxRows() - 1, 1));
  return sheet;
}

function workspaceKey_(identifier, round, isProcurementId) {
  const value = String(identifier || "").trim().toUpperCase();
  const normalizedRound = normalizeRound_(round) || "R0";
  if (!value) return "|" + normalizedRound;
  return (isProcurementId ? "ID:" : "") + value + "|" + normalizedRound;
}

function splitWorkspaceJson_(jsonText) {
  const text = String(jsonText == null ? "" : jsonText);
  if (!text) return [""];

  const chunks = [];
  for (let offset = 0; offset < text.length; offset += WORKSPACE_JSON_CHUNK_SIZE) {
    chunks.push(text.substring(offset, offset + WORKSPACE_JSON_CHUNK_SIZE));
  }
  return chunks.length ? chunks : [""];
}

function ensureWorkspaceChunkColumns_(sheet, chunkCount) {
  // Kolom A:G tetap seperti struktur lama. Bagian JSON kedua dan seterusnya
  // ditempatkan mulai kolom H agar Version/Updated By/Updated At tidak bergeser.
  const continuationCount = Math.max(0, Number(chunkCount || 1) - 1);
  const requiredColumns = 7 + continuationCount;
  const currentMaxColumns = sheet.getMaxColumns();
  if (currentMaxColumns < requiredColumns) {
    sheet.insertColumnsAfter(currentMaxColumns, requiredColumns - currentMaxColumns);
  }

  if (continuationCount > 0) {
    const headers = [];
    for (let index = 0; index < continuationCount; index++) {
      headers.push("Data JSON Part " + (index + 2));
    }
    sheet.getRange(1, 8, 1, continuationCount).setValues([headers]);
  }
}

function readWorkspaceJsonFromValues_(rowValues) {
  const values = Array.isArray(rowValues) ? rowValues : [];
  const chunks = [String(values[3] == null ? "" : values[3])];

  // Kolom H dan seterusnya hanya dipakai untuk lanjutan Data JSON.
  for (let columnIndex = 7; columnIndex < values.length; columnIndex++) {
    const part = String(values[columnIndex] == null ? "" : values[columnIndex]);
    if (part) chunks.push(part);
  }
  return chunks.join("");
}

function writeWorkspaceRecord_(sheet, rowNumber, record) {
  const jsonText = String(record.dataJson || "{}");
  const chunks = splitWorkspaceJson_(jsonText);
  ensureWorkspaceChunkColumns_(sheet, chunks.length);

  const maxColumns = Math.max(sheet.getLastColumn(), 7);
  const previousValues = sheet.getRange(rowNumber, 1, 1, maxColumns).getValues()[0];
  try {
    // Clear continuation lama hanya setelah snapshot tersedia. Jika salah satu
    // penulisan/verifikasi gagal, snapshot akan dipulihkan sebelum error dikirim.
    if (maxColumns >= 8) {
      sheet.getRange(rowNumber, 8, 1, maxColumns - 7).clearContent();
    }

    sheet.getRange(rowNumber, 1, 1, 7).setValues([[
      record.key,
      record.noPR,
      record.round,
      chunks[0] || "",
      record.version,
      record.updatedBy,
      record.updatedAt
    ]]);
    sheet.getRange(rowNumber, 1, 1, 4).setNumberFormat("@");

    if (chunks.length > 1) {
      const continuations = chunks.slice(1);
      sheet.getRange(rowNumber, 8, 1, continuations.length).setValues([continuations]);
      sheet.getRange(rowNumber, 8, 1, continuations.length).setNumberFormat("@");
    }

    SpreadsheetApp.flush();

    const verifyWidth = Math.max(sheet.getLastColumn(), 7);
    const storedValues = sheet.getRange(rowNumber, 1, 1, verifyWidth).getValues()[0];
    const storedJson = readWorkspaceJsonFromValues_(storedValues);
    if (storedJson !== jsonText) {
      throw new Error(
        "Verifikasi penyimpanan workspace gagal. Data quotation belum tersimpan utuh " +
        "(" + storedJson.length + " dari " + jsonText.length + " karakter)."
      );
    }

    try {
      JSON.parse(storedJson || "{}");
    } catch (error) {
      throw new Error("Verifikasi JSON workspace gagal: " + errorMessage_(error));
    }
  } catch (writeError) {
    try {
      sheet.getRange(rowNumber, 1, 1, maxColumns).setValues([previousValues]);
      SpreadsheetApp.flush();
      const restored = sheet.getRange(rowNumber, 1, 1, maxColumns).getValues()[0];
      if (JSON.stringify(restored) !== JSON.stringify(previousValues)) {
        throw new Error("Snapshot workspace tidak kembali identik setelah rollback.");
      }
    } catch (rollbackError) {
      throw new Error(
        "Penyimpanan workspace gagal dan rollback juga gagal. " +
        "Kesalahan tulis: " + errorMessage_(writeError) +
        ". Kesalahan rollback: " + errorMessage_(rollbackError)
      );
    }
    throw writeError;
  }

  return {
    jsonLength: jsonText.length,
    chunkCount: chunks.length
  };
}

function loadWorkspaceData_(noPR, round, procurementId) {
  assertProcurementContextAccess_({ noPR: noPR, procurementId: procurementId }, "read");
  const sheet = getOrCreateWorkspaceSheet_();
  const values = sheet.getDataRange().getValues();
  const primaryKey = procurementId
    ? workspaceKey_(procurementId, round, true)
    : workspaceKey_(noPR, round, false);
  const legacyKey = workspaceKey_(noPR, round, false);
  const acceptedKeys = procurementId
    ? [primaryKey, legacyKey]
    : [legacyKey];
  const matchingIndexes = [];
  for (let scan = 1; scan < values.length; scan++) {
    if (acceptedKeys.indexOf(String(values[scan][0] || "").trim()) >= 0) {
      matchingIndexes.push(scan);
    }
  }
  if (matchingIndexes.length > 1) {
    return {
      success: false,
      conflict: true,
      ambiguous: true,
      message: "Ditemukan lebih dari satu record Workspace untuk Procurement/Round ini. Hubungi administrator untuk rekonsiliasi."
    };
  }

  for (let index = 1; index < values.length; index++) {
    const storedKey = String(values[index][0] || "").trim();
    if (acceptedKeys.indexOf(storedKey) < 0) continue;

    const dataJson = readWorkspaceJsonFromValues_(values[index]);
    let data = {};
    try { data = JSON.parse(dataJson || "{}"); }
    catch (error) {
      return {
        success: false,
        message: "Data workspace rusak atau tidak lengkap: " + errorMessage_(error),
        jsonLength: dataJson.length
      };
    }

    return {
      success: true,
      found: true,
      key: storedKey,
      canonicalKey: primaryKey,
      legacyKey: storedKey !== primaryKey,
      procurementId: String(procurementId || "").trim(),
      noPR: values[index][1],
      round: values[index][2] || "R0",
      data: data,
      version: Number(values[index][4] || 1),
      updatedBy: values[index][5] || "",
      updatedAt: values[index][6] || "",
      jsonLength: dataJson.length,
      chunkCount: splitWorkspaceJson_(dataJson).length
    };
  }

  return {
    success: true,
    found: false,
    key: primaryKey,
    canonicalKey: primaryKey,
    procurementId: String(procurementId || "").trim(),
    noPR: String(noPR || "").trim(),
    round: normalizeRound_(round) || "R0",
    data: {},
    version: 0,
    jsonLength: 0,
    chunkCount: 0
  };
}

function saveWorkspaceData_(payload) {
  assertProcurementContextAccess_(payload, "write");
  const noPR = String(payload.noPR || "").trim();
  const procurementId = String(payload.procurementId || payload["Procurement ID"] || "").trim();
  const round = normalizeRound_(payload.round) || "R0";
  if (!noPR) throw new Error("No PR wajib diisi sebelum menyimpan workspace.");

  const sheet = getOrCreateWorkspaceSheet_();
  const values = sheet.getDataRange().getValues();
  const key = procurementId
    ? workspaceKey_(procurementId, round, true)
    : workspaceKey_(noPR, round, false);
  const legacyKey = workspaceKey_(noPR, round, false);
  const incomingVersion = Number(payload.version || 0);
  const activeProfile = getCurrentUserProfile_() || {};
  const userEmail = String(
    activeProfile.email ||
    Session.getActiveUser().getEmail() ||
    (!ROLE_ENFORCEMENT_ENABLED ? payload.updatedBy : "") ||
    ""
  ).trim().toLowerCase();
  const updatedAt = new Date().toISOString();
  const dataJson = JSON.stringify(payload.data || {});
  const matchingIndexes = [];
  for (let scan = 1; scan < values.length; scan++) {
    const storedKey = String(values[scan][0] || "").trim();
    if (storedKey === key || (procurementId && storedKey === legacyKey)) {
      matchingIndexes.push(scan);
    }
  }
  if (matchingIndexes.length > 1) {
    return {
      success: false,
      conflict: true,
      ambiguous: true,
      message: "Ditemukan lebih dari satu record Workspace untuk Procurement/Round ini. Simpan dibatalkan agar data tidak tertimpa."
    };
  }

  for (let index = 1; index < values.length; index++) {
    const storedKey = String(values[index][0] || "").trim();
    if (storedKey !== key && !(procurementId && storedKey === legacyKey)) continue;

    const currentVersion = Number(values[index][4] || 1);
    const versionConflict = expectedVersionConflict_(
      payload.version,
      currentVersion,
      "Workspace",
      values[index][5] || "",
      values[index][6] || ""
    );
    if (versionConflict) return versionConflict;

    const nextVersion = currentVersion + 1;
    const rowNumber = index + 1;
    const storage = writeWorkspaceRecord_(sheet, rowNumber, {
      key: key,
      noPR: noPR,
      round: round,
      dataJson: dataJson,
      version: nextVersion,
      updatedBy: userEmail,
      updatedAt: updatedAt
    });

    return {
      success: true,
      message: "Workspace berhasil diperbarui dan diverifikasi.",
      key: key,
      version: nextVersion,
      updatedBy: userEmail,
      updatedAt: updatedAt,
      jsonLength: storage.jsonLength,
      chunkCount: storage.chunkCount
    };
  }

  const newRecordVersionConflict = expectedVersionConflict_(
    payload.version,
    0,
    "Workspace baru"
  );
  if (newRecordVersionConflict) return newRecordVersionConflict;

  const rowNumber = sheet.getLastRow() + 1;
  const version = 1;
  const storage = writeWorkspaceRecord_(sheet, rowNumber, {
    key: key,
    noPR: noPR,
    round: round,
    dataJson: dataJson,
    version: version,
    updatedBy: userEmail,
    updatedAt: updatedAt
  });

  return {
    success: true,
    message: "Workspace berhasil dibuat dan diverifikasi.",
    key: key,
    version: version,
    updatedBy: userEmail,
    updatedAt: updatedAt,
    jsonLength: storage.jsonLength,
    chunkCount: storage.chunkCount
  };
}


/* =========================================================
   EXTENDED REBID R3 DAN SETERUSNYA
========================================================= */

function getOrCreateRebidRequestSheet_() {
  const spreadsheet = getSpreadsheet_(REBID_REQUEST_SHEET_NAME);
  let sheet = spreadsheet.getSheetByName(REBID_REQUEST_SHEET_NAME);
  if (!sheet) sheet = spreadsheet.insertSheet(REBID_REQUEST_SHEET_NAME);

  const headers = [
    "Key", "No PR", "Source Round", "Requested Round", "Reason",
    "File ID", "File URL", "File Name", "Requested By", "Requested At", "Status", "Version"
  ];
  const lastColumn = Math.max(sheet.getLastColumn(), 1);
  const existingHeaders = sheet.getRange(1, 1, 1, lastColumn).getDisplayValues()[0]
    .map(function (value) { return String(value || "").trim(); });
  if (!existingHeaders.some(Boolean)) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
  } else if (existingHeaders.indexOf("Version") < 0) {
    sheet.getRange(1, lastColumn + 1).setValue("Version");
  }
  return sheet;
}

function rebidRequestKey_(noPR, requestedRound) {
  return String(noPR || "").trim().toUpperCase() + "|" + (normalizeRound_(requestedRound) || "R3");
}

function loadRebidRequest_(noPR, requestedRound) {
  assertProcurementContextAccess_({ noPR: noPR }, "read");
  const sheet = getOrCreateRebidRequestSheet_();
  const values = sheet.getDataRange().getDisplayValues();
  const headers = values.length ? values[0].map(function (value) { return String(value || "").trim(); }) : [];
  const versionIndex = headers.indexOf("Version");
  const key = rebidRequestKey_(noPR, requestedRound);
  const matchingIndexes = [];
  for (let scan = 1; scan < values.length; scan++) {
    if (String(values[scan][0] || "").trim() === key) matchingIndexes.push(scan);
  }
  if (matchingIndexes.length > 1) {
    return {
      success: false,
      conflict: true,
      ambiguous: true,
      message: "Ditemukan lebih dari satu permintaan Extended Rebid dengan kunci yang sama."
    };
  }
  for (let index = 1; index < values.length; index++) {
    if (String(values[index][0] || "").trim() !== key) continue;
    return {
      success: true,
      found: true,
      key: key,
      noPR: values[index][1],
      sourceRound: values[index][2],
      requestedRound: values[index][3],
      reason: values[index][4],
      fileId: values[index][5],
      fileUrl: values[index][6],
      fileName: values[index][7],
      requestedBy: values[index][8],
      requestedAt: values[index][9],
      status: values[index][10],
      version: versionIndex >= 0 ? Number(values[index][versionIndex] || 1) : 1
    };
  }
  return { success: true, found: false, key: key, version: 0 };
}

function saveRebidRequest_(payload) {
  assertProcurementContextAccess_(payload, "write");
  const noPR = String(payload.noPR || "").trim();
  const requestedRound = normalizeRound_(payload.requestedRound);
  if (!noPR) throw new Error("No PR wajib diisi.");
  if (!requestedRound || Number(requestedRound.substring(1)) < 3) {
    throw new Error("Extended rebid hanya berlaku mulai R3.");
  }
  if (!String(payload.reason || "").trim()) throw new Error("Alasan rebid wajib diisi.");
  if (!String(payload.fileUrl || "").trim()) throw new Error("Backup permintaan rebid wajib diunggah.");

  const sourceRound = "R" + (Number(requestedRound.substring(1)) - 1);
  const sheet = getOrCreateRebidRequestSheet_();
  const values = sheet.getDataRange().getDisplayValues();
  const headers = values.length ? values[0].map(function (value) { return String(value || "").trim(); }) : [];
  const versionIndex = headers.indexOf("Version");
  if (versionIndex < 0) throw new Error("Kolom Version Rebid Request tidak ditemukan.");
  const key = rebidRequestKey_(noPR, requestedRound);
  const activeProfile = getCurrentUserProfile_() || {};
  const requestedBy = String(
    activeProfile.email ||
    Session.getActiveUser().getEmail() ||
    (!ROLE_ENFORCEMENT_ENABLED ? payload.requestedBy : "") ||
    ""
  ).trim().toLowerCase();
  const requestedAt = new Date().toISOString();
  const matchingIndexes = [];
  for (let scan = 1; scan < values.length; scan++) {
    if (String(values[scan][0] || "").trim() === key) matchingIndexes.push(scan);
  }
  if (matchingIndexes.length > 1) {
    return {
      success: false,
      conflict: true,
      ambiguous: true,
      message: "Ditemukan lebih dari satu permintaan Extended Rebid dengan kunci yang sama. Perbaiki data sebelum menyimpan."
    };
  }

  const baseRow = {
    "Key": key,
    "No PR": noPR,
    "Source Round": sourceRound,
    "Requested Round": requestedRound,
    "Reason": String(payload.reason || "").trim(),
    "File ID": payload.fileId || "",
    "File URL": payload.fileUrl || "",
    "File Name": payload.fileName || "",
    "Requested By": requestedBy,
    "Requested At": requestedAt,
    "Status": "BACKUP_UPLOADED"
  };

  for (let index = 1; index < values.length; index++) {
    if (String(values[index][0] || "").trim() !== key) continue;
    const currentVersion = Number(values[index][versionIndex] || 1);
    const conflict = expectedVersionConflict_(
      payload.expectedVersion,
      currentVersion,
      "Extended rebid request",
      values[index][headers.indexOf("Requested By")] || "",
      values[index][headers.indexOf("Requested At")] || ""
    );
    if (conflict) return conflict;
    baseRow["Version"] = currentVersion + 1;
    const row = headers.map(function (header) {
      return Object.prototype.hasOwnProperty.call(baseRow, header) ? baseRow[header] : values[index][headers.indexOf(header)] || "";
    });
    sheet.getRange(index + 1, 1, 1, headers.length).setValues([sanitizeSpreadsheetRow_(row)]);
    sheet.getRange(index + 1, 1, 1, Math.min(8, headers.length)).setNumberFormat("@");
    return {
      success: true, message: "Permintaan extended rebid diperbarui.",
      key: key, sourceRound: sourceRound, requestedRound: requestedRound,
      requestedBy: requestedBy, requestedAt: requestedAt, status: "BACKUP_UPLOADED",
      version: currentVersion + 1
    };
  }

  const newVersionConflict = expectedVersionConflict_(payload.expectedVersion, 0, "Extended rebid request baru");
  if (newVersionConflict) return newVersionConflict;
  baseRow["Version"] = 1;
  const row = headers.map(function (header) {
    return Object.prototype.hasOwnProperty.call(baseRow, header) ? baseRow[header] : "";
  });
  const rowNumber = sheet.getLastRow() + 1;
  sheet.getRange(rowNumber, 1, 1, headers.length).setValues([sanitizeSpreadsheetRow_(row)]);
  sheet.getRange(rowNumber, 1, 1, Math.min(8, headers.length)).setNumberFormat("@");
  return {
    success: true, message: "Permintaan extended rebid disimpan.",
    key: key, sourceRound: sourceRound, requestedRound: requestedRound,
    requestedBy: requestedBy, requestedAt: requestedAt, status: "BACKUP_UPLOADED",
    version: 1
  };
}

/* =========================================================
   FORMAT NAMA FILE PROCUREMENT
========================================================= */

function formatRfqNumber_(value, statusPR) {
  const raw = String(value == null ? "" : value).trim();
  if (!raw) return "";

  const digits = raw.replace(/\D/g, "");
  if (!digits) return raw;

  const number = digits.slice(-4).padStart(4, "0");
  const status = String(statusPR || "").trim().toUpperCase();
  let prefix = "";

  if (status === "BID") prefix = "S";
  else if (status === "TDR") prefix = "T";
  else if (status === "IOM" || status === "CTR") prefix = "D";
  else {
    const existing = raw.toUpperCase().match(/^([A-Z])\s*-/);
    prefix = existing ? existing[1] : "";
  }

  return prefix ? prefix + "-" + number : number;
}

function documentRoundSuffix_(round) {
  const normalized = normalizeRound_(round) || "R0";
  return normalized === "R0" ? "" : " " + normalized;
}

function buildProcurementDocumentFileName_(type, payload) {
  payload = payload || {};
  const noPR = cleanFileName_(payload.noPR || "");
  const description = cleanFileName_(payload.description || "");
  const roundSuffix = documentRoundSuffix_(payload.round || payload.roundpo);
  const documentType = String(type || "").trim().toUpperCase();

  let baseName = "";
  let extension = "";

  if (documentType === "CQS") {
    baseName = "CQS " + noPR + roundSuffix + " - " + description;
    extension = "xlsx";
  } else {
    // BidderList dan RFQ memakai nama yang sama; lokasinya berbeda.
    const rfq = formatRfqNumber_(
      payload.rfq || payload.noRFQ,
      payload.statusPR || payload.statuspr
    );
    baseName = rfq + " " + noPR + roundSuffix + " - " + description;
    extension = "xlsx";
  }

  return cleanFileName_(baseName) + "." + extension;
}

/* =========================================================
   MULTI-USER FOUNDATION (LOGIN/ROLE BELUM DIAKTIFKAN)
========================================================= */

function revisionPropertyKey_(sheetName) {
  return "MSW_SHEET_REVISION__" + String(sheetName || "").trim();
}

function expectedRevisionConflict_(sheetName, expectedRevision, entityLabel) {
  // Full replacements are compare-and-swap operations; an omitted token is never a wildcard.
  const currentRevision = getSheetRevision_(sheetName);
  if (expectedRevision === "" || expectedRevision == null) {
    return {
      success: false,
      conflict: true,
      missingRevision: true,
      currentRevision: currentRevision,
      message: "Request " + String(entityLabel || sheetName) +
        " tidak menyertakan revision. Muat ulang data sebelum menyimpan."
    };
  }

  const suppliedRevision = Number(expectedRevision);
  if (!Number.isSafeInteger(suppliedRevision) ||
      suppliedRevision < 0 ||
      suppliedRevision !== currentRevision) {
    return {
      success: false,
      conflict: true,
      currentRevision: currentRevision,
      message: "Data " + String(entityLabel || sheetName) +
        " berubah sejak halaman dibuka. Muat ulang sebelum menyimpan."
    };
  }
  return null;
}

function expectedVersionConflict_(expectedVersion, currentVersion, entityLabel, updatedBy, updatedAt) {
  // Version 0 is reserved for create-only requests; persisted records begin at 1.
  const current = Number(currentVersion);
  if (expectedVersion === "" || expectedVersion == null) {
    return {
      success: false,
      conflict: true,
      missingVersion: true,
      currentVersion: current,
      updatedBy: updatedBy || "",
      updatedAt: updatedAt || "",
      message: "Request " + String(entityLabel || "data") +
        " tidak menyertakan Version. Muat ulang data sebelum menyimpan."
    };
  }

  const supplied = Number(expectedVersion);
  if (!Number.isSafeInteger(supplied) || supplied < 0 || supplied !== current) {
    return {
      success: false,
      conflict: true,
      currentVersion: current,
      updatedBy: updatedBy || "",
      updatedAt: updatedAt || "",
      message: "Data " + String(entityLabel || "Procurement") +
        " telah berubah sejak dibuka. Muat ulang sebelum menyimpan."
    };
  }
  return null;
}

function readWithScriptLock_(callback) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    return callback();
  } finally {
    lock.releaseLock();
  }
}

function getSheetRevision_(sheetName) {
  const value = PropertiesService.getScriptProperties().getProperty(revisionPropertyKey_(sheetName));
  const revision = Number(value || 0);
  if (!Number.isSafeInteger(revision) || revision < 0) {
    throw new Error("Revision sheet '" + String(sheetName || "") + "' tidak valid. Hubungi administrator.");
  }
  return revision;
}

function bumpSheetRevision_(sheetName) {
  const next = getSheetRevision_(sheetName) + 1;
  PropertiesService.getScriptProperties().setProperty(revisionPropertyKey_(sheetName), String(next));
  return next;
}

function ensureProcurementVersionBackfill_(sheet, headers) {
  const versionIndex = findHeaderIndex_(headers, ["Version"]);
  const prIndex = findHeaderIndex_(headers, ["No PR", "PR No", "PR Number"]);
  const idIndex = findHeaderIndex_(headers, ["Procurement ID"]);
  const lastRow = sheet.getLastRow();
  if (versionIndex < 0 || lastRow < 2) return 0;

  const values = sheet.getRange(2, 1, lastRow - 1, headers.length).getValues();
  const versions = [];
  let updatedCount = 0;
  values.forEach(function (row) {
    const hasRecord = (prIndex >= 0 && String(row[prIndex] || "").trim()) ||
      (idIndex >= 0 && String(row[idIndex] || "").trim());
    let version = Number(row[versionIndex] || 0);
    if (hasRecord && (!Number.isSafeInteger(version) || version < 1)) {
      version = 1;
      updatedCount++;
    }
    versions.push([hasRecord ? version : (row[versionIndex] || "")]);
  });

  if (updatedCount) {
    sheet.getRange(2, versionIndex + 1, versions.length, 1).setValues(versions);
    try { sheet.getRange(2, versionIndex + 1, versions.length, 1).setNumberFormat("0"); } catch (ignore) {}
    // Backfill is a real data migration; invalidate stale full-sheet snapshots.
    bumpSheetRevision_(sheet.getName());
  }
  return updatedCount;
}

function ensureProcurementMetadataColumns_(sheet) {
  let headers = getHeadersOrThrow_(sheet);

  // Migrasi nama kolom tampilan tanpa memindahkan atau mengubah isi data.
  const legacyRoundIndex = findHeaderIndex_(headers, ["Round PO"]);
  const roundPrIndex = findHeaderIndex_(headers, ["Round PR"]);
  if (legacyRoundIndex >= 0 && roundPrIndex < 0) {
    sheet.getRange(1, legacyRoundIndex + 1).setValue("Round PR");
    headers[legacyRoundIndex] = "Round PR";
  }

  const systemAliases = {
    "USD/IDR Rate": ["USD/IDR Rate", "USD IDR Rate"],
    "USD/IDR Rate Date": ["USD/IDR Rate Date", "USD IDR Rate Date"],
    "USD/IDR Source": ["USD/IDR Source", "USD IDR Source"],
    "USD/IDR Locked": ["USD/IDR Locked", "USD IDR Locked"],
    "BidderList Saved Date": ["BidderList Saved Date"],
    "BidderList Saved By": ["BidderList Saved By"]
  };

  const missingMetadata = PROCUREMENT_METADATA_HEADERS.filter(function (header) {
    return findHeaderIndex_(headers, [header]) < 0;
  });
  const missingSystem = PROCUREMENT_SYSTEM_HEADERS.filter(function (header) {
    return findHeaderIndex_(headers, systemAliases[header] || [header]) < 0;
  });
  const missing = missingMetadata.concat(missingSystem);

  if (missing.length) {
    const startColumn = headers.length + 1;
    sheet.getRange(1, startColumn, 1, missing.length).setValues([missing]);
    headers = headers.concat(missing);
    sheet.getRange(2, startColumn, Math.max(sheet.getMaxRows() - 1, 1), missing.length).setNumberFormat("@");
    if (missing.indexOf("Last Import Mutation ID") >= 0) bumpSheetRevision_(sheet.getName());
  }

  // Kolom teknis diletakkan di kanan dan disembunyikan agar tampilan sheet
  // yang sudah familiar tidak berubah.
  const visibleOwnerHeaders = {
    "Owner Name": true,
    "Owner Email": true
  };
  PROCUREMENT_METADATA_HEADERS.forEach(function (header) {
    const index = findHeaderIndex_(headers, [header]);
    if (index >= 0) {
      try {
        // Identitas Buyer harus terlihat langsung di Google Sheet agar setiap
        // hasil Add/Import dapat ditelusuri. Metadata teknis lainnya tetap
        // disembunyikan supaya tampilan sheet tidak terlalu lebar.
        if (visibleOwnerHeaders[header]) {
          sheet.showColumns(index + 1);
        } else {
          sheet.hideColumns(index + 1);
        }
      } catch (ignore) {}
    }
  });
  PROCUREMENT_SYSTEM_HEADERS.forEach(function (header) {
    const index = findHeaderIndex_(headers, systemAliases[header] || [header]);
    if (index >= 0) {
      try { sheet.hideColumns(index + 1); } catch (ignore) {}
    }
  });

  ensureProcurementVersionBackfill_(sheet, headers);
  ensureProcurementIdentifierMigration_(sheet, headers);
  return headers;
}

function procurementIdentifierMigrationKey_(sheet) {
  return "MSW_PROCUREMENT_IDENTIFIER_MIGRATION__" + String(sheet.getSheetId());
}

function ensureProcurementIdentifierMigration_(sheet, headers, force) {
  const properties = PropertiesService.getScriptProperties();
  const key = procurementIdentifierMigrationKey_(sheet);
  if (!force && properties.getProperty(key) === "1") return {
    skipped: true,
    updatedIds: 0,
    updatedYears: 0
  };

  // Semua jalur web read/write sudah memegang ScriptLock sebelum memanggil
  // metadata migration. Jangan mengambil ScriptLock kedua di sini.
  try {
    const result = backfillProcurementIdentifiers_(sheet, headers);
    if (result.updatedIds || result.updatedYears) {
      bumpSheetRevision_(sheet.getName());
    }
    properties.setProperty(key, "1");
    return result;
  } catch (migrationError) {
    // Invalidate snapshots even if a multi-column migration only partly wrote.
    bumpSheetRevision_(sheet.getName());
    throw migrationError;
  }
}

function backfillProcurementIdentifiers_(sheet, headers) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return { updatedIds: 0, updatedYears: 0 };

  const idIndex = findHeaderIndex_(headers, ["Procurement ID"]);
  const yearIndex = findHeaderIndex_(headers, ["PR Year"]);
  const prIndex = findHeaderIndex_(headers, ["No PR", "PR No", "PR Number"]);
  const assignIndex = findHeaderIndex_(headers, ["Assign PR Date", "Assign PR", "Assign Date"]);
  if (idIndex < 0 || yearIndex < 0) return { updatedIds: 0, updatedYears: 0 };

  const values = sheet.getRange(2, 1, lastRow - 1, headers.length).getValues();
  const ids = [];
  const years = [];
  let updatedIds = 0;
  let updatedYears = 0;

  values.forEach(function (row) {
    const hasBusinessData = (prIndex >= 0 && String(row[prIndex] || "").trim()) ||
      (assignIndex >= 0 && String(row[assignIndex] || "").trim());
    let id = String(row[idIndex] || "").trim();
    let year = row[yearIndex];

    if (hasBusinessData && !id) {
      id = "PROC-" + Utilities.getUuid();
      updatedIds++;
    }

    if (hasBusinessData && !String(year || "").trim() && assignIndex >= 0) {
      try {
        year = procurementYearFromAssignDate_(row[assignIndex]);
        updatedYears++;
      } catch (ignoreInvalidAssignDate) {
        year = "";
      }
    }

    ids.push([id]);
    years.push([year]);
  });

  if (updatedIds) {
    sheet.getRange(2, idIndex + 1, ids.length, 1).setNumberFormat("@").setValues(ids);
  }
  if (updatedYears) {
    sheet.getRange(2, yearIndex + 1, years.length, 1).setNumberFormat("0").setValues(years);
  }

  return { updatedIds: updatedIds, updatedYears: updatedYears };
}

function procurementAssignDateFromObject_(row) {
  return readFirstPresent_(row || {}, [
    "Assign PR Date", "Assign PR", "Assign Date", "assignprdate"
  ]);
}

function procurementYearFromAssignDate_(value) {
  const parsed = parseProcurementDateValue_(value);
  if (!(parsed instanceof Date) || isNaN(parsed.getTime())) {
    throw new Error("Assign PR Date wajib diisi dengan format tanggal yang valid.");
  }
  return parsed.getFullYear();
}

function normalizeProcurementPR_(value) {
  return String(value == null ? "" : value)
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "");
}

function procurementStatusAllowsBlankAssign_(statusPR) {
  const status = String(statusPR == null ? "" : statusPR)
    .trim()
    .toUpperCase()
    .replace(/[._-]+/g, " ")
    .replace(/\s+/g, " ");

  return ["CANCEL", "CANCELLED", "CANCELED", "PRB"].indexOf(status) >= 0;
}

function procurementBusinessKey_(noPR, assignDate, statusPR) {
  const normalizedPR = normalizeProcurementPR_(noPR);
  if (!normalizedPR) throw new Error("No PR wajib diisi.");

  const rawAssignDate = String(assignDate == null ? "" : assignDate).trim();
  if (!rawAssignDate && procurementStatusAllowsBlankAssign_(statusPR)) {
    return "NO_ASSIGN|" + normalizedPR;
  }

  return procurementYearFromAssignDate_(assignDate) + "|" + normalizedPR;
}

function procurementRoundFieldValue_(row, round, label) {
  const normalizedRound = normalizeRound_(round);
  if (!normalizedRound) return "";
  const suffixKey = String(label || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
  const aliases = [normalizedRound + " " + label];
  if (suffixKey === "company") aliases.push(normalizedRound.toLowerCase() + "company");
  if (suffixKey === "submitcompany") aliases.push(normalizedRound.toLowerCase() + "submitcompany");
  if (suffixKey === "startdate") aliases.push(normalizedRound.toLowerCase() + "startdate");
  if (suffixKey === "finishdate") aliases.push(normalizedRound.toLowerCase() + "finishdate");
  return rowValueByAliases_(row || {}, aliases);
}

function procurementActiveRoundFromRow_(row) {
  const declared = normalizeRound_(rowValueByAliases_(row || {}, [
    "Round PR", "Round PO", "roundpr", "roundpo"
  ]));
  if (declared) return declared;

  let latest = "";
  for (let roundNumber = 0; roundNumber <= MAX_ROUND; roundNumber++) {
    const round = "R" + roundNumber;
    const hasRoundData = [
      procurementRoundFieldValue_(row, round, "Company"),
      procurementRoundFieldValue_(row, round, "Submit Company"),
      procurementRoundFieldValue_(row, round, "Start Date"),
      procurementRoundFieldValue_(row, round, "Finish Date")
    ].some(function (value) {
      return String(value == null ? "" : value).trim() !== "";
    });
    if (hasRoundData) latest = round;
  }
  return latest;
}

function procurementStatusDateText_(value) {
  const raw = String(value == null ? "" : value).trim();
  if (!raw) return "";
  const parsed = parseProcurementDateValue_(value);
  if (parsed instanceof Date && !isNaN(parsed.getTime())) {
    return Utilities.formatDate(parsed, Session.getScriptTimeZone(), "dd MMM yyyy");
  }
  return raw;
}

function procurementStatusRebidForRound_(row, round) {
  const normalizedRound = normalizeRound_(round);
  if (!normalizedRound) return "";
  const invited = uniqueNonBlankStrings_(
    procurementRoundFieldValue_(row, normalizedRound, "Company")
  );
  const submitted = uniqueNonBlankStrings_(
    procurementRoundFieldValue_(row, normalizedRound, "Submit Company")
  );
  const finishDate = procurementStatusDateText_(
    procurementRoundFieldValue_(row, normalizedRound, "Finish Date")
  );

  return [
    normalizedRound,
    submitted.length + " of " + invited.length,
    finishDate
  ].filter(function (value) {
    return String(value == null ? "" : value).trim() !== "";
  }).join("\n");
}

function applyProcurementDerivedRoundState_(row) {
  row = row || {};
  const activeRound = procurementActiveRoundFromRow_(row);
  if (!activeRound) return row;

  // Status Rebid tidak dipercaya dari import/cache lama. Nilainya selalu
  // diturunkan ulang dari data round aktif.
  row["Status Rebid"] = procurementStatusRebidForRound_(row, activeRound);
  return row;
}

function procurementImportBlankMayClear_(header) {
  const key = normalizeHeader_(header);
  // Submit Company adalah input aktual per round. Bila Excel terbaru kosong,
  // nilai lama HARUS bisa dibersihkan. Final Submit Vendor tetap independen.
  return /^r[0-5]submitcompany$/.test(key);
}

function mergeImportProcurementRow_(oldRow, incomingRow) {
  const result = Object.assign({}, oldRow || {});
  Object.keys(incomingRow || {}).forEach(function (header) {
    const value = incomingRow[header];
    const isSystemField = PROCUREMENT_METADATA_HEADERS.indexOf(header) >= 0 ||
      ["PR Year", "Created At", "Created By", "Updated At", "Updated By"].indexOf(header) >= 0;
    if (isSystemField) return;

    const isBlank = value == null || String(value).trim() === "";
    if (isBlank) {
      if (procurementImportBlankMayClear_(header)) result[header] = "";
      return;
    }
    result[header] = value;
  });
  return applyProcurementDerivedRoundState_(result);
}

function ensureUniqueProcurementPR_(sheet, noPR, assignDate, excludedRowNumber, statusPR) {
  const values = sheet.getDataRange().getDisplayValues();
  if (!values.length) return;
  const headers = values[0].map(function (v) { return String(v || "").trim(); });
  const prColumn = findHeaderIndex_(headers, ["No PR", "PR No", "PR Number"]);
  const assignColumn = findHeaderIndex_(headers, ["Assign PR Date", "Assign PR", "Assign Date"]);
  const statusColumn = findHeaderIndex_(headers, ["Status PR"]);
  if (prColumn < 0 || assignColumn < 0) return;
  const key = procurementBusinessKey_(noPR, assignDate, statusPR);
  for (let index = 1; index < values.length; index++) {
    if (index + 1 === Number(excludedRowNumber || 0)) continue;
    const rowPR = String(values[index][prColumn] || "").trim();
    if (!rowPR) continue;
    const rowDate = values[index][assignColumn];
    const rowStatus = statusColumn >= 0 ? values[index][statusColumn] : "";
    try {
      if (procurementBusinessKey_(rowPR, rowDate, rowStatus) === key) {
        const yearLabel = String(assignDate == null ? "" : assignDate).trim()
          ? procurementYearFromAssignDate_(assignDate)
          : "tanpa Assign Date";
        throw new Error("No PR '" + noPR + "' untuk " + yearLabel + " sudah digunakan.");
      }
    } catch (error) {
      if (String(error && error.message || "").indexOf("sudah digunakan") >= 0) throw error;
      if (normalizeProcurementPR_(rowPR) === normalizeProcurementPR_(noPR)) {
        throw new Error(
          "No PR '" + noPR + "' sudah ada pada data lama dengan Assign PR Date yang tidak valid. " +
          "Perbaiki record lama sebelum menambah atau mengubah No PR ini."
        );
      }
    }
  }
}

function ensureUniqueProcurementId_(sheet, procurementId, excludedRowNumber) {
  const targetId = String(procurementId || "").trim();
  if (!targetId) throw new Error("Procurement ID wajib dibuat oleh server.");
  const values = sheet.getDataRange().getDisplayValues();
  if (!values.length) return;
  const headers = values[0].map(function (value) { return String(value || "").trim(); });
  const idColumn = findHeaderIndex_(headers, ["Procurement ID"]);
  if (idColumn < 0) throw new Error("Kolom Procurement ID tidak ditemukan.");
  for (let index = 1; index < values.length; index++) {
    if (index + 1 === Number(excludedRowNumber || 0)) continue;
    if (String(values[index][idColumn] || "").trim() === targetId) {
      throw new Error("Procurement ID sudah digunakan. Silakan ulangi proses.");
    }
  }
}

function currentActorEmail_(payload) {
  const profile = getCurrentUserProfile_() || {};
  const sessionEmail = Session.getActiveUser().getEmail() || "";
  // Dalam production identitas audit hanya boleh berasal dari sesi terverifikasi,
  // bukan dari field updatedBy/ownerEmail yang dikirim browser.
  const developmentFallback = ROLE_ENFORCEMENT_ENABLED
    ? ""
    : readFirstPresent_(payload || {}, ["updatedBy", "ownerEmail", "Owner Email", "Email Perusahaan"]);
  return String(profile.email || sessionEmail || developmentFallback || "")
    .trim().toLowerCase();
}

function valueByHeader_(row, headers, header) {
  const index = headers.indexOf(header);
  return index >= 0 ? (row[index] || "") : "";
}


function normalizeBuyerIdentity_(value) {
  return String(value == null ? "" : value)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

function buyerIdentityMatches_(left, right) {
  const a = normalizeBuyerIdentity_(left);
  const b = normalizeBuyerIdentity_(right);
  if (!a || !b) return false;
  return a === b || a.indexOf(b) === 0 || b.indexOf(a) === 0;
}

function getRequiredImportActorProfile_() {
  const profile = getCurrentUserProfile_() || {};
  const email = String(profile.email || "").trim().toLowerCase();
  const name = String(profile.name || "").trim();
  const role = normalizeRole_(profile.role || "");

  if (!email) {
    throw new Error(
      "Akun pengguna tidak terbaca. Pastikan login masih aktif dan Web App menggunakan deployment /exec yang benar."
    );
  }

  if (!name) {
    throw new Error(
      "Email '" + email + "' belum memiliki Name pada sheet Users."
    );
  }

  return {
    email: email,
    name: name,
    role: role,
    phone: String(profile.phone || "").trim()
  };
}

function importMatchKey_(noPR, assignDate) {
  const normalizedPR = normalizeProcurementPR_(noPR);
  if (!normalizedPR) return "";
  const rawAssign = String(assignDate == null ? "" : assignDate).trim();
  // Assign Date memang opsional saat Smart Import.
  // Kunci khusus membedakan record tanpa tanggal dari record bertahun tertentu.
  if (!rawAssign) return "NO_DATE|" + normalizedPR;
  try {
    return procurementYearFromAssignDate_(assignDate) + "|" + normalizedPR;
  } catch (ignoreInvalidDate) {
    return "";
  }
}

function procurementImportComparableValue_(header, value) {
  if (value == null) return "";
  if (isProcurementDateHeader_(header)) {
    const parsed = parseProcurementDateValue_(value);
    if (parsed instanceof Date && !isNaN(parsed.getTime())) {
      return Utilities.formatDate(parsed, Session.getScriptTimeZone(), "yyyy-MM-dd");
    }
  }
  return String(value)
    .replace(/[\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function procurementImportRowHasChanges_(oldRow, incomingRow) {
  return Object.keys(incomingRow || {}).some(function (header) {
    const isSystemField = PROCUREMENT_METADATA_HEADERS.indexOf(header) >= 0 ||
      ["PR Year", "Created At", "Created By", "Updated At", "Updated By", "Import Action"].indexOf(header) >= 0;
    if (isSystemField) return false;

    const incomingValue = incomingRow[header];
    const isBlank = incomingValue == null || String(incomingValue).trim() === "";
    if (isBlank && !procurementImportBlankMayClear_(header)) return false;

    return procurementImportComparableValue_(header, oldRow && oldRow[header]) !==
      procurementImportComparableValue_(header, incomingValue);
  });
}

function procurementImportMutationCacheKey_(actorEmail, mutationId) {
  const normalizedId = String(mutationId || "").trim();
  if (!normalizedId) return "";
  const digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    String(actorEmail || "").trim().toLowerCase() + "|" + normalizedId,
    Utilities.Charset.UTF_8
  );
  return "PROC_IMPORT_" + Utilities.base64EncodeWebSafe(digest).replace(/=+$/g, "").slice(0, 40);
}

function procurementImportPayloadFingerprint_(rows) {
  const canonicalRows = (Array.isArray(rows) ? rows : []).map(function (row) {
    const source = row && typeof row === "object" ? row : {};
    const canonical = {};
    Object.keys(source).sort().forEach(function (key) {
      canonical[key] = source[key];
    });
    return canonical;
  });
  const digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    JSON.stringify(canonicalRows),
    Utilities.Charset.UTF_8
  );
  return Utilities.base64EncodeWebSafe(digest).replace(/=+$/g, "");
}

function ensureProcurementImportLedgerSheet_() {
  const spreadsheet = getSpreadsheet_(DEFAULT_SHEET_NAME);
  let sheet = spreadsheet.getSheetByName(PROCUREMENT_IMPORT_LEDGER_SHEET_NAME);
  if (!sheet) sheet = spreadsheet.insertSheet(PROCUREMENT_IMPORT_LEDGER_SHEET_NAME);
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, PROCUREMENT_IMPORT_LEDGER_HEADERS.length).setValues([PROCUREMENT_IMPORT_LEDGER_HEADERS]);
    try { sheet.setFrozenRows(1); } catch (ignore) {}
    try { sheet.hideSheet(); } catch (ignore) {}
    return sheet;
  }
  const lastColumn = Math.max(sheet.getLastColumn(), 1);
  const headers = sheet.getRange(1, 1, 1, lastColumn).getDisplayValues()[0]
    .map(function (value) { return String(value || "").trim(); });
  const missing = PROCUREMENT_IMPORT_LEDGER_HEADERS.filter(function (header) {
    return findHeaderIndex_(headers, [header]) < 0;
  });
  if (missing.length) sheet.getRange(1, headers.length + 1, 1, missing.length).setValues([missing]);
  return sheet;
}

function findProcurementImportLedgerRecord_(actorEmail, mutationId) {
  const sheet = ensureProcurementImportLedgerSheet_();
  const range = sheet.getDataRange();
  const values = range.getValues();
  const headers = range.getDisplayValues()[0] || [];
  if (values.length < 2) return { sheet: sheet, headers: headers, rowNumber: 0, row: null };
  const keyIndex = findHeaderIndex_(headers, ["Mutation Key"]);
  if (keyIndex < 0) throw new Error("Kolom Mutation Key pada Smart Import Ledger tidak ditemukan.");
  const key = procurementImportMutationCacheKey_(actorEmail, mutationId);
  const matches = [];
  for (let i = 1; i < values.length; i++) {
    if (String(values[i][keyIndex] || "").trim() === key) matches.push(i + 1);
  }
  if (matches.length > 1) throw new Error("Smart Import Ledger memiliki ClientMutationId duplikat. Rekonsiliasi manual diperlukan.");
  if (!matches.length) return { sheet: sheet, headers: headers, rowNumber: 0, row: null };
  return { sheet: sheet, headers: headers, rowNumber: matches[0], row: values[matches[0] - 1] };
}

function procurementImportLedgerField_(record, header) {
  if (!record || !record.row) return "";
  const index = findHeaderIndex_(record.headers, [header]);
  return index >= 0 ? record.row[index] : "";
}

function upsertProcurementImportLedgerRecord_(actorEmail, mutationId, payloadFingerprint, patch) {
  const record = findProcurementImportLedgerRecord_(actorEmail, mutationId);
  const headers = record.headers;
  const row = record.row ? record.row.slice() : new Array(headers.length).fill("");
  const values = Object.assign({
    "Mutation Key": procurementImportMutationCacheKey_(actorEmail, mutationId),
    "Actor Email": String(actorEmail || "").trim().toLowerCase(),
    "Client Mutation ID": String(mutationId || "").trim(),
    "Payload Fingerprint": String(payloadFingerprint || ""),
    "Updated At": new Date()
  }, patch || {});
  if (!record.row) values["Created At"] = values["Created At"] || new Date();
  Object.keys(values).forEach(function (header) {
    const index = findHeaderIndex_(headers, [header]);
    if (index >= 0) row[index] = values[header];
  });
  if (record.rowNumber) {
    record.sheet.getRange(record.rowNumber, 1, 1, headers.length).setValues([sanitizeSpreadsheetRow_(row)]);
    return record.rowNumber;
  }
  record.sheet.appendRow(sanitizeSpreadsheetRow_(row));
  return record.sheet.getLastRow();
}

function beginProcurementImportMutation_(actorEmail, mutationId, payloadFingerprint, baseRevision) {
  const record = findProcurementImportLedgerRecord_(actorEmail, mutationId);
  if (record.row) {
    const stored = {
      payloadFingerprint: String(procurementImportLedgerField_(record, "Payload Fingerprint") || ""),
      status: String(procurementImportLedgerField_(record, "Status") || "").trim().toUpperCase()
    };
    if (stored.payloadFingerprint !== payloadFingerprint) {
      throw new Error("ClientMutationId sudah digunakan untuk payload Smart Import yang berbeda.");
    }
    if (stored.status === "COMMITTED") {
      return { replayed: true, result: JSON.parse(String(procurementImportLedgerField_(record, "Result JSON") || "{}")) };
    }
  }
  upsertProcurementImportLedgerRecord_(actorEmail, mutationId, payloadFingerprint, {
    "Status": "PROCESSING", "Base Revision": Number(baseRevision),
    "Target Revision": "", "Prepared Keys JSON": "", "Result JSON": "", "Error Message": ""
  });
  return { replayed: false };
}

function procurementImportPreparedKeysFingerprint_(keys) {
  const canonicalKeys = (Array.isArray(keys) ? keys : []).map(function (key) {
    return String(key || "").trim();
  }).sort();
  const digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    JSON.stringify(canonicalKeys),
    Utilities.Charset.UTF_8
  );
  return Utilities.base64EncodeWebSafe(digest).replace(/=+$/g, "");
}

function markPreparedProcurementImport_(actorEmail, mutationId, payloadFingerprint, baseRevision, targetRevision, preparedKeys, plannedResult) {
  const keys = Array.isArray(preparedKeys) ? preparedKeys : [];
  upsertProcurementImportLedgerRecord_(actorEmail, mutationId, payloadFingerprint, {
    "Status": "PREPARED",
    "Base Revision": Number(baseRevision),
    "Target Revision": Number(targetRevision),
    "Prepared Key Count": keys.length,
    "Prepared Keys Fingerprint": procurementImportPreparedKeysFingerprint_(keys),
    "Result JSON": JSON.stringify(plannedResult || {}),
    "Error Message": ""
  });
}

function rememberProcurementImportReceipt_(actorEmail, mutationId, result, payloadFingerprint) {
  upsertProcurementImportLedgerRecord_(actorEmail, mutationId, payloadFingerprint, {
    "Status": "COMMITTED",
    "Target Revision": Number(result && result.revision || 0),
    "Result JSON": JSON.stringify(result || {}),
    "Error Message": ""
  });
}

function reconcilePreparedProcurementImport_(record, actorEmail, mutationId, payloadFingerprint, procurementSheet) {
  if (!procurementSheet) throw new Error("Smart Import terhenti pada tahap penulisan. Rekonsiliasi diperlukan sebelum retry.");
  const baseRevision = Number(procurementImportLedgerField_(record, "Base Revision"));
  const targetRevision = Number(procurementImportLedgerField_(record, "Target Revision"));
  const expectedKeyCount = Number(procurementImportLedgerField_(record, "Prepared Key Count"));
  const expectedKeysFingerprint = String(procurementImportLedgerField_(record, "Prepared Keys Fingerprint") || "");
  const plannedResult = JSON.parse(String(procurementImportLedgerField_(record, "Result JSON") || "{}"));
  if (!Number.isSafeInteger(expectedKeyCount) || expectedKeyCount < 1 || !expectedKeysFingerprint ||
      !Number.isSafeInteger(baseRevision) || !Number.isSafeInteger(targetRevision)) {
    throw new Error("Smart Import Ledger tidak memiliki metadata rekonsiliasi yang lengkap.");
  }

  const values = procurementSheet.getDataRange().getDisplayValues();
  const headers = values[0].map(function (value) { return String(value || "").trim(); });
  const prIndex = findHeaderIndex_(headers, ["No PR", "PR No", "PR Number"]);
  const assignIndex = findHeaderIndex_(headers, ["Assign PR Date", "Assign PR", "Assign Date"]);
  const idIndex = findHeaderIndex_(headers, ["Procurement ID"]);
  const mutationIndex = findHeaderIndex_(headers, ["Last Import Mutation ID"]);
  if (prIndex < 0 || assignIndex < 0 || mutationIndex < 0) {
    throw new Error("Kolom rekonsiliasi Smart Import tidak tersedia pada Procurement.");
  }

  const markedKeys = [];
  for (let i = 1; i < values.length; i++) {
    if (String(values[i][mutationIndex] || "").trim() !== mutationId) continue;
    const businessKey = importMatchKey_(values[i][prIndex], values[i][assignIndex]) ||
      (idIndex >= 0 && String(values[i][idIndex] || "").trim()
        ? "ID|" + String(values[i][idIndex]).trim()
        : "");
    if (businessKey) markedKeys.push(businessKey);
  }
  const markedCount = markedKeys.length;
  const allMarkersMatch = markedCount === expectedKeyCount &&
    procurementImportPreparedKeysFingerprint_(markedKeys) === expectedKeysFingerprint;

  const currentRevision = getSheetRevision_(procurementSheet.getName());
  if (allMarkersMatch) {
    if (currentRevision === baseRevision) bumpSheetRevision_(procurementSheet.getName());
    else if (currentRevision < targetRevision) {
      throw new Error("Revision Procurement tidak konsisten dengan marker Smart Import. Rekonsiliasi manual diperlukan.");
    }
    plannedResult.revision = targetRevision;
    rememberProcurementImportReceipt_(actorEmail, mutationId, plannedResult, payloadFingerprint);
    return plannedResult;
  }
  if (markedCount === 0 && currentRevision === baseRevision) return null;
  throw new Error("Smart Import terhenti dengan hasil penulisan yang belum dapat dipastikan. Operasi diblokir agar tidak menggandakan data; diperlukan rekonsiliasi manual.");
}

function readProcurementImportReceipt_(actorEmail, mutationId, payloadFingerprint, procurementSheet) {
  const record = findProcurementImportLedgerRecord_(actorEmail, mutationId);
  if (!record.row) return null;
  const stored = {
    payloadFingerprint: String(procurementImportLedgerField_(record, "Payload Fingerprint") || ""),
    status: String(procurementImportLedgerField_(record, "Status") || "").trim().toUpperCase(),
    resultJson: String(procurementImportLedgerField_(record, "Result JSON") || "")
  };
  if (stored.payloadFingerprint !== payloadFingerprint) {
    throw new Error("ClientMutationId sudah digunakan untuk payload Smart Import yang berbeda.");
  }
  if (stored.status === "COMMITTED") return stored.resultJson ? JSON.parse(stored.resultJson) : null;
  if (stored.status === "FAILED") return null;

  const baseRevision = Number(procurementImportLedgerField_(record, "Base Revision"));
  const currentRevision = procurementSheet ? getSheetRevision_(procurementSheet.getName()) : baseRevision;
  if (stored.status === "PREPARED") {
    return reconcilePreparedProcurementImport_(record, actorEmail, mutationId, payloadFingerprint, procurementSheet);
  }
  if (stored.status === "PROCESSING" && currentRevision === baseRevision) return null;
  if (stored.status === "PROCESSING") {
    throw new Error("Smart Import dengan ClientMutationId ini terhenti setelah Revision berubah. Rekonsiliasi diperlukan sebelum retry.");
  }
  throw new Error("Status Smart Import Ledger tidak dikenali. Rekonsiliasi manual diperlukan.");
}

/**
 * Smart Import untuk Super Admin, Procurement Admin, dan Buyer.
 * - No PR + tahun Assign Date adalah kunci wajib;
 * - kunci yang sudah ada selalu UPDATE, kunci yang belum ada selalu NEW;
 * - data identik serta duplikat di dalam batch dilewati;
 * - Buyer hanya dapat memperbarui record miliknya;
 * - Admin/Super Admin dapat mempertahankan Owner dari file/data lama.
 */
function importProcurementRowsByBuyer_(sheet, rows, expectedRevision, clientMutationId) {
  const actor = getRequiredImportActorProfile_();
  const incomingRows = Array.isArray(rows) ? rows : [];
  const mutationId = String(clientMutationId || "").trim();
  if (!mutationId) throw new Error("ClientMutationId wajib diisi untuk Smart Import.");
  const payloadFingerprint = procurementImportPayloadFingerprint_(incomingRows);
  const headers = ensureProcurementMetadataColumns_(sheet);
  const currentRevision = getSheetRevision_(sheet.getName());
  const previousReceipt = readProcurementImportReceipt_(actor.email, mutationId, payloadFingerprint, sheet);
  if (previousReceipt) {
    previousReceipt.replayed = true;
    return previousReceipt;
  }

  const revisionConflict = expectedRevisionConflict_(sheet.getName(), expectedRevision, "Smart Import Procurement");
  if (revisionConflict) return revisionConflict;
  const ledgerStart = beginProcurementImportMutation_(actor.email, mutationId, payloadFingerprint, currentRevision);
  if (ledgerStart.replayed) {
    ledgerStart.result.replayed = true;
    return ledgerStart.result;
  }

  const isBuyer = actor.role === "BUYER";
  if (!incomingRows.length) throw new Error("Tidak ada baris Procurement untuk diimpor.");

  const lastRow = Math.max(sheet.getLastRow(), 1);
  const lastColumn = headers.length;
  const existingRawRows = lastRow > 1
    ? sheet.getRange(2, 1, lastRow - 1, lastColumn).getValues()
    : [];
  const existingDisplayRows = lastRow > 1
    ? sheet.getRange(2, 1, lastRow - 1, lastColumn).getDisplayValues()
    : [];
  const prIndex = findHeaderIndex_(headers, ["No PR", "PR No", "PR Number"]);
  const assignIndex = findHeaderIndex_(headers, ["Assign PR Date", "Assign PR", "Assign Date"]);

  const existingByKey = Object.create(null);
  const existingDuplicateKeys = [];
  const existingIds = Object.create(null);
  const idIndex = findHeaderIndex_(headers, ["Procurement ID"]);
  existingDisplayRows.forEach(function (displayRow, index) {
    const object = {};
    headers.forEach(function (header, columnIndex) {
      if (header) object[header] = displayRow[columnIndex];
    });
    const noPR = prIndex >= 0 ? String(displayRow[prIndex] || "").trim() : "";
    const assignDate = assignIndex >= 0 ? displayRow[assignIndex] : "";
    const key = importMatchKey_(noPR, assignDate);
    if (!key) return;
    if (existingByKey[key]) {
      existingDuplicateKeys.push(noPR || key);
      return;
    }
    const existingId = idIndex >= 0 ? String(displayRow[idIndex] || "").trim() : "";
    if (existingId) {
      if (existingIds[existingId]) {
        throw new Error("Smart Import dibatalkan karena Procurement ID duplikat ditemukan: " + existingId);
      }
      existingIds[existingId] = true;
    }
    existingByKey[key] = { index: index, rowNumber: index + 2, object: object };
  });
  if (existingDuplicateKeys.length) {
    throw new Error(
      "Smart Import dibatalkan karena sheet sudah memiliki No PR/tahun duplikat: " +
      existingDuplicateKeys.slice(0, 10).join(", ") +
      (existingDuplicateKeys.length > 10 ? " dan lainnya." : ".") +
      " Perbaiki duplikasi terlebih dahulu."
    );
  }

  const ownershipConflicts = [];
  const prepared = [];
  const generatedImportIds = Object.create(null);
  const seenBatchKeys = {};
  const invalidRows = [];
  const duplicateRows = [];
  let unchangedCount = 0;
  const now = new Date().toISOString();

  incomingRows.forEach(function (source) {
    const incoming = Object.assign({}, source || {});
    const action = String(
      incoming["Import Action"] || incoming.__importAction || "NEW"
    ).trim().toUpperCase();
    delete incoming["Import Action"];
    delete incoming.__importAction;
    if (action === "SKIP") return;

    const noPR = String(incoming["No PR"] || incoming.noPR || "").trim();
    const assignDate = procurementAssignDateFromObject_(incoming);
    const key = importMatchKey_(noPR, assignDate);

    if (!key) {
      invalidRows.push(noPR || "Baris tanpa No PR");
      return;
    }
    if (seenBatchKeys[key]) {
      duplicateRows.push(noPR);
      return;
    }
    seenBatchKeys[key] = true;

    // Business key menjadi satu-satunya identitas Smart Import. Procurement ID
    // dari file tidak boleh memaksa update ke nomor/tahun yang berbeda.
    const existingEntry = existingByKey[key] || null;

    const old = existingEntry ? existingEntry.object : {};
    const oldOwnerEmail = String(old["Owner Email"] || "").trim().toLowerCase();
    const oldCreatedBy = String(old["Created By"] || "").trim().toLowerCase();
    const oldOwnershipEmail = oldOwnerEmail || oldCreatedBy;

    if (isBuyer && existingEntry) {
      if (!oldOwnershipEmail || oldOwnershipEmail !== actor.email) {
        ownershipConflicts.push(
          (noPR || "Baris tanpa No PR") +
          (oldOwnershipEmail ? " (milik " + oldOwnershipEmail + ")" : " (pemilik tidak dapat diverifikasi)")
        );
        return;
      }
    }

    if (existingEntry && !procurementImportRowHasChanges_(old, incoming)) {
      unchangedCount++;
      return;
    }

    const merged = mergeImportProcurementRow_(old, incoming);
    merged["No PR"] = noPR;

    let prYear = "";
    if (String(assignDate == null ? "" : assignDate).trim()) {
      try { prYear = procurementYearFromAssignDate_(assignDate); } catch (ignoreInvalidAssignDate) { prYear = ""; }
    }
    merged["PR Year"] = prYear;

    const generatedId = "PROC-" + Utilities.getUuid();
    const retainedId = String(old["Procurement ID"] || "").trim();
    if (!retainedId && (existingIds[generatedId] || generatedImportIds[generatedId])) {
      throw new Error("Smart Import menghasilkan Procurement ID duplikat. Ulangi proses.");
    }
    if (!retainedId) generatedImportIds[generatedId] = true;
    merged["Procurement ID"] = existingEntry ? (retainedId || generatedId) : generatedId;

    // Identitas Buyer tidak dipercaya dari file Excel. Buyer selalu memakai
    // akun aktif. Admin mempertahankan Buyer lama pada UPDATE; untuk baris NEW,
    // akun admin yang melakukan import menjadi owner awal dan tetap tercatat
    // secara terpisah pada Created By / Updated By.
    merged["Owner Name"] = isBuyer
      ? actor.name
      : (old["Owner Name"] || actor.name);
    merged["Owner Email"] = isBuyer
      ? actor.email
      : (old["Owner Email"] || actor.email);
    merged["Owner NIP"] = old["Owner NIP"] || "";

    merged["Version"] = existingEntry
      ? Number(old["Version"] || 0) + 1
      : 1;
    merged["Created At"] = old["Created At"] || now;
    merged["Created By"] = old["Created By"] || actor.email;
    merged["Updated At"] = now;
    merged["Updated By"] = actor.email;
    merged["Last Import Mutation ID"] = mutationId;
    applyProcurementDerivedRoundState_(merged);

    prepared.push({
      noPR: noPR,
      businessKey: key || ("ID|" + merged["Procurement ID"]),
      existingEntry: existingEntry,
      row: merged
    });
  });

  if (ownershipConflicts.length) {
    throw new Error(
      "Import dibatalkan agar data Buyer lain tidak tertimpa. Konflik: " +
      ownershipConflicts.slice(0, 10).join(", ") +
      (ownershipConflicts.length > 10 ? " dan lainnya." : ".")
    );
  }

  if (!prepared.length) {
    const noChangeResult = {
      success: true,
      message: "Smart Import selesai tanpa perubahan data.",
      importedCount: 0,
      addedCount: 0,
      updatedCount: 0,
      unchangedCount: unchangedCount,
      duplicateFileCount: duplicateRows.length,
      invalidCount: invalidRows.length,
      totalRowCount: existingRawRows.length,
      ownerName: actor.name,
      ownerEmail: actor.email,
      revision: currentRevision
    };
    rememberProcurementImportReceipt_(actor.email, mutationId, noChangeResult, payloadFingerprint);
    return noChangeResult;
  }

  const finalRows = existingRawRows.map(function (row) { return row.slice(); });
  let addedCount = 0;
  let updatedCount = 0;

  prepared.forEach(function (item) {
    const values = headers.map(function (header) {
      const value = Object.prototype.hasOwnProperty.call(item.row, header)
        ? item.row[header]
        : "";
      return normalizeProcurementValueForSheet_(header, value);
    });

    if (item.existingEntry) {
      finalRows[item.existingEntry.index] = values;
      updatedCount++;
    } else {
      finalRows.push(values);
      addedCount++;
    }
  });

  const plannedResult = {
    success: true,
    message: "Smart Import berhasil. Kunci sama diperbarui dan data ganda dilewati.",
    importedCount: prepared.length,
    addedCount: addedCount,
    updatedCount: updatedCount,
    unchangedCount: unchangedCount,
    duplicateFileCount: duplicateRows.length,
    invalidCount: invalidRows.length,
    totalRowCount: finalRows.length,
    ownerName: actor.name,
    ownerEmail: actor.email,
    revision: currentRevision + 1,
    formattingWarning: ""
  };
  markPreparedProcurementImport_(
    actor.email, mutationId, payloadFingerprint, currentRevision, currentRevision + 1,
    prepared.map(function (item) { return item.businessKey; }), plannedResult
  );

  replaceSheetContentsSafely_(sheet, headers, finalRows);
  const revision = bumpSheetRevision_(sheet.getName());
  let formattingWarning = "";
  if (finalRows.length) {
    try {
      forceTextColumns_(sheet, headers, 2, finalRows.length);
      applyProcurementDateFormats_(sheet, headers, 2, finalRows.length);
    } catch (formatError) {
      formattingWarning = errorMessage_(formatError);
    }
  }
  const result = {
    success: true,
    message: "Smart Import berhasil. Kunci sama diperbarui dan data ganda dilewati.",
    importedCount: prepared.length,
    addedCount: addedCount,
    updatedCount: updatedCount,
    unchangedCount: unchangedCount,
    duplicateFileCount: duplicateRows.length,
    invalidCount: invalidRows.length,
    totalRowCount: finalRows.length,
    ownerName: actor.name,
    ownerEmail: actor.email,
    revision: revision,
    formattingWarning: formattingWarning
  };
  rememberProcurementImportReceipt_(actor.email, mutationId, result, payloadFingerprint);
  return result;
}

function replaceProcurementRowsSafely_(sheet, rows, expectedRevision) {
  const revisionConflict = expectedRevisionConflict_(sheet.getName(), expectedRevision, "Procurement replacement");
  if (revisionConflict) return revisionConflict;

  const headers = ensureProcurementMetadataColumns_(sheet);
  const existingValues = sheet.getDataRange().getDisplayValues();
  const currentHeaders = existingValues.length
    ? existingValues[0].map(function (value) { return String(value || "").trim(); })
    : headers.slice();
  const prIndex = findHeaderIndex_(currentHeaders, ["No PR", "PR No", "PR Number"]);
  const assignIndex = findHeaderIndex_(currentHeaders, ["Assign PR Date", "Assign PR", "Assign Date"]);
  const statusIndex = findHeaderIndex_(currentHeaders, ["Status PR"]);
  const idIndex = findHeaderIndex_(currentHeaders, ["Procurement ID"]);
  const existingByPR = Object.create(null);
  const existingIds = Object.create(null);

  existingValues.slice(1).forEach(function (displayRow, rowIndex) {
    const noPR = prIndex >= 0 ? String(displayRow[prIndex] || "").trim() : "";
    if (!noPR) return;
    const assignDate = assignIndex >= 0 ? displayRow[assignIndex] : "";
    const statusPR = statusIndex >= 0 ? displayRow[statusIndex] : "";
    const key = procurementBusinessKey_(noPR, assignDate, statusPR);
    if (existingByPR[key]) {
      throw new Error("Sheet Procurement sudah memiliki duplikasi No PR/tahun: " + noPR + ". Perbaiki data duplikat sebelum replacement.");
    }
    const object = {};
    currentHeaders.forEach(function (header, columnIndex) {
      if (header) object[header] = displayRow[columnIndex];
    });
    existingByPR[key] = object;

    const existingId = idIndex >= 0 ? String(displayRow[idIndex] || "").trim() : "";
    if (existingId) {
      if (existingIds[existingId]) throw new Error("Procurement ID duplikat ditemukan: " + existingId);
      existingIds[existingId] = true;
    }
  });

  const profile = getCurrentUserProfile_() || {};
  const actor = currentActorEmail_({});
  const isSuperAdmin = normalizeRole_(profile.role) === "SUPER_ADMIN";
  const now = new Date().toISOString();
  const seenKeys = Object.create(null);
  const seenIds = Object.create(null);
  const normalized = (Array.isArray(rows) ? rows : []).map(function (incoming) {
    const row = Object.assign({}, incoming || {});
    const noPR = String(row["No PR"] || row.noPR || "").trim();
    if (!noPR) throw new Error("Replacement dibatalkan: setiap baris wajib memiliki No PR.");

    const assignDate = procurementAssignDateFromObject_(row);
    const statusPR = String(row["Status PR"] || row.statuspr || "").trim();
    const key = procurementBusinessKey_(noPR, assignDate, statusPR);
    if (seenKeys[key]) {
      throw new Error("Replacement dibatalkan: No PR/tahun duplikat dalam payload (" + noPR + ").");
    }
    seenKeys[key] = true;

    const old = existingByPR[key] || {};
    const oldId = String(old["Procurement ID"] || "").trim();
    const procurementId = oldId || ("PROC-" + Utilities.getUuid());
    if ((!oldId && existingIds[procurementId]) || seenIds[procurementId]) {
      throw new Error("Procurement ID duplikat ditemukan dalam replacement.");
    }
    seenIds[procurementId] = true;

    row["No PR"] = noPR;
    row["PR Year"] = String(assignDate == null ? "" : assignDate).trim()
      ? procurementYearFromAssignDate_(assignDate)
      : "";
    row["Procurement ID"] = procurementId;
    row["Owner Name"] = old["Owner Name"] ||
      (isSuperAdmin ? String(row["Owner Name"] || "").trim() : String(profile.name || "").trim());
    row["Owner NIP"] = old["Owner NIP"] ||
      (isSuperAdmin ? String(row["Owner NIP"] || "").trim() : "");
    row["Owner Email"] = old["Owner Email"] ||
      (isSuperAdmin ? String(row["Owner Email"] || "").trim().toLowerCase() : actor);
    row["Version"] = oldId ? Number(old["Version"] || 1) + 1 : 1;
    row["Created At"] = old["Created At"] || now;
    row["Created By"] = old["Created By"] || actor;
    row["Updated At"] = now;
    row["Updated By"] = actor;
    applyProcurementDerivedRoundState_(row);
    return row;
  });

  const values = normalized.map(function (row) {
    return headers.map(function (header) {
      const value = Object.prototype.hasOwnProperty.call(row, header) ? row[header] : "";
      return normalizeProcurementValueForSheet_(header, value);
    });
  });

  replaceSheetContentsSafely_(sheet, headers, values);
  const revision = bumpSheetRevision_(sheet.getName());
  let formattingWarning = "";
  if (values.length) {
    try {
      forceTextColumns_(sheet, headers, 2, values.length);
      applyProcurementDateFormats_(sheet, headers, 2, values.length);
    } catch (formatError) {
      formattingWarning = errorMessage_(formatError);
    }
  }
  return {
    success: true,
    message: values.length ? "Import Procurement berhasil disimpan dengan perlindungan revisi." : "Semua data Procurement berhasil dihapus.",
    rowCount: values.length,
    revision: revision,
    formattingWarning: formattingWarning
  };
}

/* =========================================================
   GENERIC HELPERS
========================================================= */

function normalizeSpreadsheetGroup_(value) {
  const group = String(value || "").trim().toUpperCase();
  return ["CORE", "OPERATION", "ACTIVITY", "SECURITY", "AGREEMENT"].indexOf(group) >= 0
    ? group
    : "";
}

function spreadsheetGroupForSheet_(sheetName) {
  const explicitGroup = normalizeSpreadsheetGroup_(sheetName);
  if (explicitGroup) return explicitGroup;

  const name = String(sheetName || "").trim().toLowerCase();
  if (name === String(USERS_SHEET_NAME).toLowerCase()) return "SECURITY";
  if (name === "agreement tracker") return "AGREEMENT";
  if (name === String(RECENT_ACTIVITY_SHEET_NAME).toLowerCase() ||
      name === String(AUDIT_LOG_SHEET_NAME).toLowerCase()) return "ACTIVITY";
  if (name === String(DOCUMENT_WORKSPACE_SHEET_NAME).toLowerCase() ||
      name === String(VENDOR_REQUESTS_SHEET_NAME).toLowerCase() ||
      name === String(REBID_REQUEST_SHEET_NAME).toLowerCase()) return "OPERATION";

  // Admin dan Company tetap berada di Core Master.
// Agreement Tracker menjadi canonical storage untuk Agreement/Contract.
// Alias API lama "Contract" belum dipindahkan sampai compatibility migration selesai.
  return "CORE";
}

function spreadsheetIdForGroup_(group) {
  const normalized = normalizeSpreadsheetGroup_(group) || "CORE";
  const ids = {
    CORE: CORE_SPREADSHEET_ID,
    OPERATION: OPERATION_SPREADSHEET_ID,
    ACTIVITY: ACTIVITY_SPREADSHEET_ID,
    SECURITY: SECURITY_SPREADSHEET_ID,
    AGREEMENT: AGREEMENT_TRACKER_SPREADSHEET_ID
  };
  const id = String(ids[normalized] || "").trim();
  if (!id) {
    throw new Error(
      "Spreadsheet ID untuk grup '" + normalized + "' belum dikonfigurasi. " +
      "Periksa Apps Script > Project Settings > Script Properties."
    );
  }
  return id;
}

/**
 * Membuka database berdasarkan nama sheet atau nama grup.
 * - CORE: Admin, Company, Contract
 * - OPERATION: Procurement Workspace, Vendor Requests, Rebid Requests
 * - ACTIVITY: Audit Log, Recent Activity
 * - SECURITY: Users
 * - AGREEMENT: Agreement Tracker
 */
function getSpreadsheet_(sheetNameOrGroup) {
  const group = spreadsheetGroupForSheet_(sheetNameOrGroup);
  return SpreadsheetApp.openById(spreadsheetIdForGroup_(group));
}

function testFourSpreadsheetRouting() {
  const expectedSheets = {
    CORE: [DEFAULT_SHEET_NAME, DEFAULT_COMPANY_SHEET_NAME],
    OPERATION: [DOCUMENT_WORKSPACE_SHEET_NAME, VENDOR_REQUESTS_SHEET_NAME, REBID_REQUEST_SHEET_NAME],
    ACTIVITY: [AUDIT_LOG_SHEET_NAME, RECENT_ACTIVITY_SHEET_NAME],
    SECURITY: [USERS_SHEET_NAME],
    AGREEMENT: ["Agreement Tracker"]
  };
  const result = { success: true, databases: {} };

  Object.keys(expectedSheets).forEach(function (group) {
    const spreadsheet = getSpreadsheet_(group);
    const sheetStatus = {};
    expectedSheets[group].forEach(function (sheetName) {
      sheetStatus[sheetName] = Boolean(spreadsheet.getSheetByName(sheetName));
    });
    result.databases[group] = {
      id: spreadsheet.getId(),
      name: spreadsheet.getName(),
      sheets: sheetStatus
    };
  });

  Logger.log(JSON.stringify(result, null, 2));
  return result;
}

function getSheetOrThrow_(sheetName) {
  sheetName = assertAllowedClientSheet_(sheetName);
  const sheet = String(sheetName).trim().toLowerCase() === "agreement tracker"
    ? ensureAgreementTrackerSheet_()
    : getSpreadsheet_(sheetName).getSheetByName(sheetName);

  if (!sheet) {
    throw new Error("Sheet '" + sheetName + "' tidak ditemukan.");
  }

  return sheet;
}

function getProcurementSheetOrThrow_(sheetName) {
  const requested = String(sheetName || DEFAULT_SHEET_NAME).trim();
  if (requested !== DEFAULT_SHEET_NAME) {
    throw new Error("Aksi Procurement hanya boleh memproses sheet '" + DEFAULT_SHEET_NAME + "'.");
  }
  return getSheetOrThrow_(DEFAULT_SHEET_NAME);
}

function getCompanySheetOrThrow_(sheetName) {
  const requested = String(sheetName || DEFAULT_COMPANY_SHEET_NAME).trim();
  if (requested !== DEFAULT_COMPANY_SHEET_NAME) {
    throw new Error(
      "Aksi Company hanya boleh memproses sheet '" + DEFAULT_COMPANY_SHEET_NAME + "'."
    );
  }
  return getSheetOrThrow_(DEFAULT_COMPANY_SHEET_NAME);
}

function getHeadersOrThrow_(sheet) {
  const lastColumn = sheet.getLastColumn();

  if (lastColumn < 1) {
    throw new Error("Sheet '" + sheet.getName() + "' belum mempunyai header.");
  }

  const headers = sheet.getRange(1, 1, 1, lastColumn)
    .getDisplayValues()[0]
    .map(function (value) { return String(value || "").trim(); });

  if (!headers.some(Boolean)) {
    throw new Error("Header pada sheet '" + sheet.getName() + "' masih kosong.");
  }

  return headers;
}

function deleteRowByKey_(sheet, headerAliases, keyValue, entityName) {
  const values = sheet.getDataRange().getDisplayValues();

  if (!values.length) {
    return {
      success: false,
      message: "Sheet masih kosong."
    };
  }

  const headers = values[0].map(function (value) {
    return String(value || "").trim();
  });

  const keyColumn = findHeaderIndex_(headers, headerAliases);

  if (keyColumn < 0) {
    return {
      success: false,
      message: "Kolom kunci tidak ditemukan: " + headerAliases.join(" / ")
    };
  }

  const key = String(keyValue == null ? "" : keyValue).trim();

  if (!key) {
    return {
      success: false,
      message: "Nilai kunci untuk delete masih kosong."
    };
  }

  for (let index = 1; index < values.length; index++) {
    if (String(values[index][keyColumn] || "").trim() === key) {
      sheet.deleteRow(index + 1);

      return {
        success: true,
        message: "Data " + entityName + " berhasil dihapus.",
        deletedKey: key
      };
    }
  }

  return {
    success: false,
    message: entityName + " dengan kunci '" + key + "' tidak ditemukan."
  };
}

function procurementDateHeaderKey_(header) {
  return String(header == null ? "" : header)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "")
    .trim();
}

function isProcurementDateHeader_(header) {
  const key = procurementDateHeaderKey_(header);
  if (!key) return false;
  if (PROCUREMENT_DATE_HEADER_KEYS[key]) return true;
  return /^r[0-5](startdate|finishdate)$/.test(key);
}

function parseProcurementDateValue_(value) {
  if (value == null || value === "") return "";

  if (value instanceof Date) {
    return isNaN(value.getTime()) ? value : new Date(
      value.getFullYear(), value.getMonth(), value.getDate(), 12, 0, 0
    );
  }

  if (typeof value === "number" && isFinite(value)) {
    // Excel serial date, umum pada hasil import XLSX.
    if (value >= 1 && value <= 100000) {
      const epoch = new Date(1899, 11, 30, 12, 0, 0);
      epoch.setDate(epoch.getDate() + Math.floor(value));
      return epoch;
    }
    return value;
  }

  const original = String(value).trim();
  if (!original) return "";

  // yyyy-mm-dd atau ISO timestamp. Bagian waktu sengaja diabaikan untuk
  // kolom tanggal bisnis agar tidak bergeser karena timezone.
  let match = original.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/);
  if (match) {
    return buildSafeProcurementDate_(Number(match[1]), Number(match[2]), Number(match[3]), original);
  }

  // dd/mm/yyyy, dd-mm-yyyy, atau dd.mm.yyyy.
  match = original.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})$/);
  if (match) {
    let year = Number(match[3]);
    if (year < 100) year += 2000;
    return buildSafeProcurementDate_(year, Number(match[2]), Number(match[1]), original);
  }

  const monthMap = {
    jan: 1, january: 1, januari: 1,
    feb: 2, february: 2, februari: 2,
    mar: 3, march: 3, maret: 3,
    apr: 4, april: 4,
    may: 5, mei: 5,
    jun: 6, june: 6, juni: 6,
    jul: 7, july: 7, juli: 7,
    aug: 8, august: 8, agu: 8, agustus: 8,
    sep: 9, sept: 9, september: 9,
    oct: 10, october: 10, okt: 10, oktober: 10,
    nov: 11, november: 11,
    dec: 12, december: 12, des: 12, desember: 12
  };

  // dd MMM yyyy, menerima singkatan Inggris maupun Indonesia.
  match = original.match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{2,4})$/);
  if (match) {
    const month = monthMap[String(match[2]).toLowerCase()];
    let year = Number(match[3]);
    if (year < 100) year += 2000;
    if (month) return buildSafeProcurementDate_(year, month, Number(match[1]), original);
  }

  return value;
}

function buildSafeProcurementDate_(year, month, day, fallback) {
  year = Number(year);
  month = Number(month);
  day = Number(day);
  if (!year || month < 1 || month > 12 || day < 1 || day > 31) return fallback;

  const date = new Date(year, month - 1, day, 12, 0, 0);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) return fallback;

  return date;
}

function normalizeProcurementValueForSheet_(header, value) {
  if (isProcurementDateHeader_(header)) {
    return parseProcurementDateValue_(value);
  }
  return normalizeCellValue_(value);
}

function applyProcurementDateFormats_(sheet, headers, startRow, rowCount) {
  if (!rowCount || rowCount < 1) return;

  headers.forEach(function (header, index) {
    if (!isProcurementDateHeader_(header)) return;
    sheet
      .getRange(startRow, index + 1, rowCount, 1)
      .setNumberFormat(PROCUREMENT_DATE_NUMBER_FORMAT);
  });
}

function copyProcurementRowFormat_(sheet, targetRow, columnCount) {
  if (targetRow <= 2 || columnCount < 1 || sheet.getMaxRows() < 2) return;

  const sourceRow = 2;
  try {
    sheet.getRange(sourceRow, 1, 1, columnCount).copyTo(
      sheet.getRange(targetRow, 1, 1, columnCount),
      SpreadsheetApp.CopyPasteType.PASTE_FORMAT,
      false
    );
  } catch (ignoreFormatCopy) {}

  try {
    sheet.getRange(sourceRow, 1, 1, columnCount).copyTo(
      sheet.getRange(targetRow, 1, 1, columnCount),
      SpreadsheetApp.CopyPasteType.PASTE_DATA_VALIDATION,
      false
    );
  } catch (ignoreValidationCopy) {}

  try { sheet.setRowHeight(targetRow, sheet.getRowHeight(sourceRow)); }
  catch (ignoreRowHeight) {}
}

function procurementDateMigrationKey_(sheet) {
  return "PROCUREMENT_DATE_MIGRATION_R27_" + String(sheet.getSheetId());
}

function ensureProcurementDateMigration_(sheet) {
  const properties = PropertiesService.getScriptProperties();
  const key = procurementDateMigrationKey_(sheet);
  if (properties.getProperty(key) === "1") return;

  try {
    const result = normalizeExistingProcurementDates_(sheet);
    if (result && result.updatedCells) bumpSheetRevision_(sheet.getName());
    properties.setProperty(key, "1");
    return result;
  } catch (migrationError) {
    // A partially completed column migration must invalidate old snapshots.
    bumpSheetRevision_(sheet.getName());
    throw migrationError;
  }
}

function normalizeExistingProcurementDates_(sheet) {
  const lastRow = sheet.getLastRow();
  const lastColumn = sheet.getLastColumn();
  if (lastRow < 2 || lastColumn < 1) {
    return { success: true, message: "Tidak ada data tanggal yang perlu dinormalisasi.", updatedCells: 0 };
  }

  const headers = sheet.getRange(1, 1, 1, lastColumn).getDisplayValues()[0]
    .map(function (value) { return String(value || "").trim(); });
  const rawValues = sheet.getRange(2, 1, lastRow - 1, lastColumn).getValues();
  let updatedCells = 0;

  headers.forEach(function (header, columnIndex) {
    if (!isProcurementDateHeader_(header)) return;

    const columnValues = rawValues.map(function (row) {
      const current = row[columnIndex];
      const normalized = parseProcurementDateValue_(current);
      if (
        normalized instanceof Date &&
        !(current instanceof Date && current.getTime() === normalized.getTime())
      ) updatedCells++;
      return [normalized];
    });

    sheet.getRange(2, columnIndex + 1, columnValues.length, 1)
      .setValues(columnValues)
      .setNumberFormat(PROCUREMENT_DATE_NUMBER_FORMAT);
  });

  return {
    success: true,
    message: "Format tanggal Procurement berhasil diseragamkan menjadi dd MMM yyyy.",
    updatedCells: updatedCells,
    rowCount: lastRow - 1
  };
}

function forceTextColumns_(sheet, headers, startRow, rowCount) {
  if (!rowCount || rowCount < 1) return;

  const textColumns = [
    "No PR",
    "PR No",
    "PR Number",
    "RFQ",
    "No PO",
    "No Company",
    "Company No",
    "Vendor No",
    "Company Phone",
    "Phone",
    "Folder ID"
  ];

  textColumns.forEach(function (columnName) {
    const columnIndex = headers.indexOf(columnName);

    if (columnIndex >= 0) {
      sheet
        .getRange(startRow, columnIndex + 1, rowCount, 1)
        .setNumberFormat("@");
    }
  });
}

function findHeaderIndex_(headers, aliases) {
  const normalizedHeaders = headers.map(normalizeHeader_);

  for (let index = 0; index < aliases.length; index++) {
    const found = normalizedHeaders.indexOf(normalizeHeader_(aliases[index]));
    if (found >= 0) return found;
  }

  return -1;
}

function copyField_(target, source, sourceKeys, targetHeaders) {
  const result = readFirstPresentWithFlag_(source, sourceKeys);
  if (!result.found) return;

  targetHeaders.forEach(function (header) {
    target[header] = normalizeCellValue_(result.value);
  });
}

function readFirstPresent_(object, keys) {
  return readFirstPresentWithFlag_(object, keys).value;
}

function readFirstPresentWithFlag_(object, keys) {
  object = object || {};

  for (let index = 0; index < keys.length; index++) {
    const key = keys[index];

    if (Object.prototype.hasOwnProperty.call(object, key)) {
      return {
        found: true,
        value: object[key]
      };
    }
  }

  return {
    found: false,
    value: undefined
  };
}

function getObjectValue_(object, header) {
  if (object && Object.prototype.hasOwnProperty.call(object, header)) {
    return normalizeCellValue_(object[header]);
  }

  return "";
}

function normalizeCellValue_(value) {
  if (value == null) return "";

  if (typeof value === "object" && !(value instanceof Date)) {
    return JSON.stringify(value);
  }

  return value;
}

/**
 * Mencegah formula injection ketika teks dari browser ditulis ke Google Sheet.
 * Angka negatif murni tetap dipertahankan sebagai angka/teks numerik.
 */
function sanitizeSpreadsheetCell_(value) {
  const normalized = normalizeCellValue_(value);
  if (typeof normalized !== "string" || !normalized) return normalized;
  if (/^[\u0000-\u0020]*-\d+(?:[.,]\d+)?(?:[eE][+-]?\d+)?[\u0000-\u0020]*$/.test(normalized)) {
    return normalized;
  }
  if (/^[\u0000-\u0020]*[=+@-]/.test(normalized)) return "'" + normalized;
  return normalized;
}

function sanitizeSpreadsheetRow_(values) {
  return (Array.isArray(values) ? values : []).map(sanitizeSpreadsheetCell_);
}

function normalizeHeader_(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "")
    .trim();
}

function normalizeRound_(value) {
  const match = String(value || "")
    .toUpperCase()
    .match(/R\s*([0-5])/);

  return match ? "R" + match[1] : "";
}

function getChildFolder_(parentFolder, name) {
  const folders = parentFolder.getFoldersByName(name);
  return folders.hasNext() ? folders.next() : null;
}

function getOrCreateChildFolder_(parentFolder, name) {
  return getChildFolder_(parentFolder, name) || parentFolder.createFolder(name);
}

function folderInfo_(folder) {
  return {
    id: folder.getId(),
    url: folder.getUrl(),
    name: folder.getName()
  };
}

function cleanFolderName_(value) {
  return String(value || "")
    .replace(/[\\/:*?"<>|#%{}]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function cleanFileName_(value) {
  return String(value || "")
    .replace(/[\\/:*?"<>|#%{}]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isAuditMutationAction_(action, body) {
  const normalized = String(action || "").trim();
  const excluded = [
    "", "getFolderStructure", "GET_PROCUREMENT_DOCUMENTS",
    "LIST_PROCUREMENT_FILES", "LOOKUP_ITEM_NUMBER", "LOG_ACTIVITY"
  ];
  if (excluded.indexOf(normalized) >= 0) {
    return Boolean(!normalized && body && body.sheet && Array.isArray(body.rows));
  }
  return true;
}

function auditEntityFromAction_(action) {
  const text = String(action || "").toUpperCase();
  if (text.indexOf("VENDOR_REQUEST") >= 0) return "Vendor Request";
  if (text.indexOf("USER") >= 0) return "User Access";
  if (text.indexOf("AGREEMENT") >= 0) return "Agreement Tracker";
  if (text.indexOf("CONTRACT") >= 0) return "Contract";
  if (text.indexOf("COMPANY") >= 0) return "Company";
  if (text.indexOf("WORKSPACE") >= 0 || text.indexOf("BIDDER") >= 0 || text.indexOf("REBID") >= 0) return "Workspace";
  if (text.indexOf("FOLDER") >= 0 || text.indexOf("FILE") >= 0 || text.indexOf("PDF") >= 0 || text.indexOf("OUTLOOK") >= 0) return "Document";
  if (text.indexOf("PROCUREMENT") >= 0 || ["ADD", "EDIT", "DELETE", "DELETE_ROW"].indexOf(text) >= 0) return "Procurement";
  return "System";
}

function auditRecordKey_(body) {
  const source = body && (body.data || body.row || body) || {};
  return String(
    source.procurementId || source["Procurement ID"] ||
    source.originalNoCompany || source.noCompany || source["No Company"] ||
    source.originalPR || source.noPR || source["No PR"] ||
    source.requestId || source["Request ID"] ||
    source.originalWorkOrder || source.workOrder || source["Work Order"] ||
    source.email || source.vendorEmail ||
    source.workspaceKey || source.key || ""
  ).trim().substring(0, 240);
}

function auditSummary_(result) {
  const safe = result && typeof result === "object" ? result : {};
  const summary = {
    message: String(safe.message || "").substring(0, 500),
    created: Number(safe.created || safe.added || 0),
    updated: Number(safe.updated || 0),
    deleted: Number(safe.deleted || 0),
    skipped: Number(safe.skipped || safe.unchanged || 0),
    invalid: Number(safe.invalid || 0)
  };
  return JSON.stringify(summary);
}

function ensureAuditLogSheet_() {
  const spreadsheet = getSpreadsheet_(AUDIT_LOG_SHEET_NAME);
  let sheet = spreadsheet.getSheetByName(AUDIT_LOG_SHEET_NAME);
  if (!sheet) sheet = spreadsheet.insertSheet(AUDIT_LOG_SHEET_NAME);

  const headers = [
    "Timestamp", "Actor Email", "Actor Name", "Role", "Action",
    "Entity", "Record Key", "Success", "Summary"
  ];
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function writeAuditLog_(action, body, profile, result) {
  if (!isAuditMutationAction_(action, body)) return;

  const activeProfile = profile || getCurrentUserProfile_() || {};
  const actorEmail = String(activeProfile.email || Session.getActiveUser().getEmail() || "").trim();
  const sheet = ensureAuditLogSheet_();
  sheet.appendRow(sanitizeSpreadsheetRow_([
    new Date(),
    actorEmail,
    String(activeProfile.name || "").trim(),
    String(activeProfile.role || "").trim(),
    String(action || "UNKNOWN").trim(),
    auditEntityFromAction_(action),
    auditRecordKey_(body),
    !(result && result.success === false),
    auditSummary_(result)
  ]));
}

function auditedJsonOutput_(action, body, profile, result) {
  try {
    writeAuditLog_(action, body, profile, result);
  } catch (ignoreAudit) {}
  return jsonOutput_(result);
}

function errorMessage_(error) {
  if (!error) return "Unknown error";
  return error.message || error.toString();
}

function jsonOutput_(object) {
  return ContentService
    .createTextOutput(JSON.stringify(object))
    .setMimeType(ContentService.MimeType.JSON);
}


/* =========================================================
   SUPER ADMIN DIRECT SHEET ACCESS — READ-ONLY PREFLIGHT
   This stage inventories the five database files and current sharing.
   It deliberately performs no permission, protection, or trigger changes.
========================================================= */
function directEditDatabaseGroups_() {
  return {
    CORE: ["Admin", "Company"],
    OPERATION: [DOCUMENT_WORKSPACE_SHEET_NAME, VENDOR_REQUESTS_SHEET_NAME, REBID_REQUEST_SHEET_NAME],
    ACTIVITY: [AUDIT_LOG_SHEET_NAME, RECENT_ACTIVITY_SHEET_NAME],
    SECURITY: [USERS_SHEET_NAME],
    AGREEMENT: ["Agreement Tracker"]
  };
}

function directEditSuperAdminEmail_() {
  // Deployment menggunakan Execute as: Me. EffectiveUser mengidentifikasi
  // akun yang menjalankan otoritas script; ActiveUser dapat kosong pada mode ini.
  const effectiveEmail = String(Session.getEffectiveUser().getEmail() || "")
    .trim()
    .toLowerCase();
  if (!effectiveEmail) {
    throw new Error("Email akun pelaksana Apps Script tidak tersedia. Pastikan dijalankan oleh pemilik project.");
  }

  // Pastikan akun pelaksana benar-benar pemilik file project Apps Script,
  // bukan sekadar editor yang memiliki akses ke editor script.
  let ownerEmail = "";
  try {
    const scriptFile = DriveApp.getFileById(ScriptApp.getScriptId());
    const owner = scriptFile.getOwner();
    ownerEmail = owner ? String(owner.getEmail() || "").trim().toLowerCase() : "";
  } catch (error) {
    throw new Error("Tidak dapat memverifikasi pemilik project Apps Script: " + errorMessage_(error));
  }

  if (!ownerEmail) {
    throw new Error("Pemilik project Apps Script tidak dapat diverifikasi. Untuk project di Shared Drive, konfigurasi Super Admin khusus diperlukan sebelum preflight.");
  }
  if (effectiveEmail !== ownerEmail) {
    throw new Error("Preflight hanya dapat dijalankan oleh pemilik project Apps Script. Akun pelaksana tidak cocok dengan pemilik project.");
  }

  return ownerEmail;
}

function previewSuperAdminDirectEditAccess() {
  // Direct spreadsheet administration is reserved for the Apps Script project owner.
  // Application user roles in the Users sheet remain unchanged and continue to
  // govern Buyer, Section Head, Department Head, and Vendor website access.
  const requesterEmail = directEditSuperAdminEmail_();
  const superAdminEmails = [requesterEmail];

  const groups = directEditDatabaseGroups_();
  const databases = [];
  Object.keys(groups).forEach(function (group) {
    const spreadsheet = getSpreadsheet_(group);
    const file = DriveApp.getFileById(spreadsheet.getId());
    let ownerEmail = "";
    let editorEmails = [];
    let viewerEmails = [];
    let sharingAccess = "UNKNOWN";
    let sharingPermission = "UNKNOWN";
    const accessErrors = [];

    try {
      const owner = file.getOwner();
      ownerEmail = owner ? String(owner.getEmail() || "").trim().toLowerCase() : "";
    } catch (error) {
      accessErrors.push("Owner: " + errorMessage_(error));
    }
    try {
      editorEmails = file.getEditors().map(function (user) {
        return String(user.getEmail() || "").trim().toLowerCase();
      }).filter(Boolean).sort();
    } catch (error) {
      accessErrors.push("Editors: " + errorMessage_(error));
    }
    try {
      viewerEmails = file.getViewers().map(function (user) {
        return String(user.getEmail() || "").trim().toLowerCase();
      }).filter(Boolean).sort();
    } catch (error) {
      accessErrors.push("Viewers: " + errorMessage_(error));
    }
    try { sharingAccess = String(file.getSharingAccess()); }
    catch (error) { accessErrors.push("Sharing access: " + errorMessage_(error)); }
    try { sharingPermission = String(file.getSharingPermission()); }
    catch (error) { accessErrors.push("Sharing permission: " + errorMessage_(error)); }

    const effectiveEditors = Array.from(new Set(editorEmails.concat(ownerEmail ? [ownerEmail] : [])));
    const nonSuperAdminEditors = effectiveEditors.filter(function (email) {
      return superAdminEmails.indexOf(email) < 0;
    });
    const missingSuperAdminEditors = superAdminEmails.filter(function (email) {
      return effectiveEditors.indexOf(email) < 0;
    });
    const broadSharing = /DOMAIN|ANYONE/i.test(sharingAccess);
    const broadEditSharing = broadSharing && /EDIT/i.test(sharingPermission);

    const actualSheets = spreadsheet.getSheets().map(function (sheet) {
      const sheetProtections = sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET) || [];
      const rangeProtections = sheet.getProtections(SpreadsheetApp.ProtectionType.RANGE) || [];
      return {
        name: sheet.getName(),
        sheetId: sheet.getSheetId(),
        hidden: sheet.isSheetHidden(),
        sheetProtectionCount: sheetProtections.length,
        rangeProtectionCount: rangeProtections.length,
        sheetProtectionEditors: sheetProtections.map(function (protection) {
          return protection.getEditors().map(function (user) {
            return String(user.getEmail() || "").trim().toLowerCase();
          }).filter(Boolean).sort();
        })
      };
    });
    const expectedSheets = groups[group];
    const missingSheets = expectedSheets.filter(function (name) {
      return !actualSheets.some(function (item) { return item.name === name; });
    });

    databases.push({
      group: group,
      spreadsheetName: spreadsheet.getName(),
      spreadsheetId: spreadsheet.getId(),
      ownerEmail: ownerEmail,
      ownerIsSuperAdmin: Boolean(ownerEmail && superAdminEmails.indexOf(ownerEmail) >= 0),
      fileEditors: editorEmails,
      nonSuperAdminEditors: nonSuperAdminEditors,
      missingSuperAdminFileEditors: missingSuperAdminEditors,
      fileViewers: viewerEmails,
      sharingAccess: sharingAccess,
      sharingPermission: sharingPermission,
      broadSharing: broadSharing,
      broadEditSharing: broadEditSharing,
      missingExpectedSheets: missingSheets,
      sheets: actualSheets,
      accessErrors: accessErrors
    });
  });

  return {
    success: true,
    readOnly: true,
    changesApplied: false,
    environment: APP_ENV,
    requesterEmail: requesterEmail,
    superAdminEmails: superAdminEmails,
    databaseCount: databases.length,
    databases: databases,
    warning: "Preflight only. No Drive sharing, sheet protection, cell data, Script Properties, or triggers were changed."
  };
}

/**
 * Read-only audit of permissions granted on ancestor folders for all
 * E-Procurement databases. Folder grants may propagate to contained files.
 * This reports visible principals but does not expand Google Group membership.
 */
function previewSuperAdminInheritedAccess() {
  const requesterEmail = directEditSuperAdminEmail_();
  const groups = directEditDatabaseGroups_();
  const databases = [];
  const maxFoldersPerDatabase = 25;
  const maxDepth = 10;

  Object.keys(groups).forEach(function (group) {
    const spreadsheet = getSpreadsheet_(group);
    const file = DriveApp.getFileById(spreadsheet.getId());
    const queue = [];
    const visited = {};
    const parentFolders = [];
    const accessErrors = [];
    let traversalTruncated = false;

    try {
      const parents = file.getParents();
      while (parents.hasNext()) queue.push({ folder: parents.next(), depth: 1 });
    } catch (error) {
      accessErrors.push("File parents: " + errorMessage_(error));
    }

    while (queue.length) {
      if (parentFolders.length >= maxFoldersPerDatabase) {
        traversalTruncated = true;
        break;
      }

      const item = queue.shift();
      const folder = item.folder;
      const depth = item.depth;
      if (depth > maxDepth) {
        traversalTruncated = true;
        continue;
      }

      let folderId = "";
      try {
        folderId = String(folder.getId() || "");
      } catch (error) {
        accessErrors.push("Folder ID: " + errorMessage_(error));
        continue;
      }
      if (!folderId || visited[folderId]) continue;
      visited[folderId] = true;

      let folderName = "";
      let ownerEmail = "";
      let editorEmails = [];
      let viewerEmails = [];
      let sharingAccess = "UNKNOWN";
      let sharingPermission = "UNKNOWN";
      const folderErrors = [];

      try { folderName = String(folder.getName() || ""); }
      catch (error) { folderErrors.push("Name: " + errorMessage_(error)); }
      try {
        const owner = folder.getOwner();
        ownerEmail = owner ? String(owner.getEmail() || "").trim().toLowerCase() : "";
      } catch (error) {
        folderErrors.push("Owner: " + errorMessage_(error));
      }
      try {
        editorEmails = folder.getEditors().map(function (user) {
          return String(user.getEmail() || "").trim().toLowerCase();
        }).filter(Boolean).sort();
      } catch (error) {
        folderErrors.push("Editors: " + errorMessage_(error));
      }
      try {
        viewerEmails = folder.getViewers().map(function (user) {
          return String(user.getEmail() || "").trim().toLowerCase();
        }).filter(Boolean).sort();
      } catch (error) {
        folderErrors.push("Viewers: " + errorMessage_(error));
      }
      try { sharingAccess = String(folder.getSharingAccess()); }
      catch (error) { folderErrors.push("Sharing access: " + errorMessage_(error)); }
      try { sharingPermission = String(folder.getSharingPermission()); }
      catch (error) { folderErrors.push("Sharing permission: " + errorMessage_(error)); }

      const effectiveEditors = Array.from(new Set(editorEmails.concat(ownerEmail ? [ownerEmail] : [])));
      const nonSuperAdminEditors = effectiveEditors.filter(function (email) {
        return email !== requesterEmail;
      });
      const broadSharing = /DOMAIN|ANYONE/i.test(sharingAccess);
      const broadEditSharing = broadSharing && /EDIT/i.test(sharingPermission);

      parentFolders.push({
        folderName: folderName,
        folderId: folderId,
        depth: depth,
        ownerEmail: ownerEmail,
        folderEditors: editorEmails,
        nonSuperAdminEditors: nonSuperAdminEditors,
        folderViewers: viewerEmails,
        sharingAccess: sharingAccess,
        sharingPermission: sharingPermission,
        broadSharing: broadSharing,
        broadEditSharing: broadEditSharing,
        accessErrors: folderErrors
      });

      try {
        const ancestors = folder.getParents();
        while (ancestors.hasNext()) queue.push({ folder: ancestors.next(), depth: depth + 1 });
      } catch (error) {
        accessErrors.push("Ancestors of " + (folderName || folderId) + ": " + errorMessage_(error));
      }
    }

    databases.push({
      group: group,
      spreadsheetName: spreadsheet.getName(),
      spreadsheetId: spreadsheet.getId(),
      parentFolderCount: parentFolders.length,
      parentFolders: parentFolders,
      traversalTruncated: traversalTruncated,
      accessErrors: accessErrors
    });
  });

  return {
    success: true,
    readOnly: true,
    changesApplied: false,
    requesterEmail: requesterEmail,
    databaseCount: databases.length,
    databases: databases,
    limitations: [
      "This audit lists permissions visible on ancestor folders; it does not expand membership of Google Groups.",
      "Shared Drive membership and organization-level policies may require a separate Drive administrator review.",
      "No Drive sharing, folder permission, spreadsheet permission, sheet protection, cell data, Script Properties, or triggers were changed."
    ]
  };
}

function previewSuperAdminInheritedAccessJson() {
  const result = previewSuperAdminInheritedAccess();
  Logger.log(JSON.stringify(result, null, 2));
  return result;
}

/**
 * Read-only plan for owner-only sheet protections across every actual tab.
 * Includes legacy tabs such as CORE/Contract; no sheet or range is modified.
 */
function previewSuperAdminSheetProtectionPlan() {
  const ownerEmail = directEditSuperAdminEmail_();
  const groups = directEditDatabaseGroups_();
  const databases = [];

  Object.keys(groups).forEach(function (group) {
    const spreadsheet = getSpreadsheet_(group);
    const sheets = spreadsheet.getSheets().map(function (sheet) {
      const sheetProtections = sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET);
      const rangeProtections = sheet.getProtections(SpreadsheetApp.ProtectionType.RANGE);

      const describeProtection = function (protection) {
        let editors = [];
        let domainCanEdit = false;
        let warningOnly = false;
        let description = "";
        try {
          editors = protection.getEditors().map(function (user) {
            return String(user.getEmail() || "").trim().toLowerCase();
          }).filter(Boolean).sort();
        } catch (error) {
          editors = ["<unable to read: " + errorMessage_(error) + ">"];
        }
        try { domainCanEdit = Boolean(protection.canDomainEdit()); }
        catch (error) { domainCanEdit = null; }
        try { warningOnly = Boolean(protection.isWarningOnly()); }
        catch (error) { warningOnly = null; }
        try { description = String(protection.getDescription() || ""); }
        catch (error) { description = ""; }
        return {
          description: description,
          warningOnly: warningOnly,
          domainCanEdit: domainCanEdit,
          editors: editors
        };
      };

      return {
        name: sheet.getName(),
        sheetId: sheet.getSheetId(),
        hidden: sheet.isSheetHidden(),
        existingSheetProtectionCount: sheetProtections.length,
        existingRangeProtectionCount: rangeProtections.length,
        existingSheetProtections: sheetProtections.map(describeProtection),
        existingRangeProtections: rangeProtections.map(describeProtection),
        proposedProtection: {
          enabled: true,
          type: "SHEET",
          warningOnly: false,
          allowedEditorEmails: [ownerEmail],
          domainEdit: false,
          unprotectedRanges: []
        }
      };
    });

    databases.push({
      group: group,
      spreadsheetName: spreadsheet.getName(),
      spreadsheetId: spreadsheet.getId(),
      sheetCount: sheets.length,
      sheets: sheets
    });
  });

  return {
    success: true,
    readOnly: true,
    changesApplied: false,
    requesterEmail: ownerEmail,
    databaseCount: databases.length,
    totalSheetCount: databases.reduce(function (total, database) {
      return total + database.sheetCount;
    }, 0),
    databases: databases,
    warning: "This is a proposed protection plan only. No protection, permission, cell data, Script Properties, or trigger was changed."
  };
}

function previewSuperAdminSheetProtectionPlanJson() {
  const result = previewSuperAdminSheetProtectionPlan();
  Logger.log(JSON.stringify(result, null, 2));
  return result;
}

/* =========================================================
   SUPER ADMIN SHEET PROTECTION — CONTROLLED APPLY / ROLLBACK
   - Owner-only direct editing for every approved tab.
   - Website writes continue through the Apps Script owner execution identity.
   - Uses a ScriptLock, strict preflight, idempotent marker, verification,
     and rollback of protections created by this invocation only.
========================================================= */
const SUPER_ADMIN_SHEET_PROTECTION_MARKER_ = "EProcurement: Super Admin Only";

function superAdminProtectionExpectedSheets_() {
  return {
    CORE: ["Admin", "Contract", "Company"],
    OPERATION: ["Procurement Workspace", "Vendor Requests", "Rebid Requests"],
    ACTIVITY: ["Audit Log", "Recent Activity"],
    SECURITY: ["Users"],
    AGREEMENT: ["Agreement Tracker"]
  };
}

function superAdminProtectionAssertOwnerInvocation_() {
  const ownerEmail = directEditSuperAdminEmail_();
  const activeEmail = String(Session.getActiveUser().getEmail() || "")
    .trim()
    .toLowerCase();
  if (!activeEmail || activeEmail !== ownerEmail) {
    throw new Error("Proteksi hanya boleh dijalankan langsung oleh pemilik project melalui Apps Script Editor. Identitas ActiveUser tidak cocok atau tidak tersedia.");
  }
  return ownerEmail;
}

function superAdminProtectionAssertPreflight_(ownerEmail) {
  const expected = superAdminProtectionExpectedSheets_();
  const expectedGroups = Object.keys(expected).sort();
  const direct = previewSuperAdminDirectEditAccess();
  if (!direct.success || direct.databaseCount !== expectedGroups.length) {
    throw new Error("Direct-access preflight gagal atau jumlah database tidak sesuai.");
  }

  direct.databases.forEach(function (database) {
    if (database.ownerEmail !== ownerEmail ||
        database.nonSuperAdminEditors.length ||
        database.fileViewers.length ||
        database.broadSharing ||
        database.broadEditSharing ||
        database.missingExpectedSheets.length ||
        database.accessErrors.length ||
        database.sharingAccess !== "PRIVATE") {
      throw new Error("Direct-access preflight tidak memenuhi syarat pada database " + database.group + ". Tidak ada proteksi yang diterapkan.");
    }
  });

  const inherited = previewSuperAdminInheritedAccess();
  if (!inherited.success || inherited.databaseCount !== expectedGroups.length) {
    throw new Error("Inherited-access preflight gagal atau jumlah database tidak sesuai.");
  }
  inherited.databases.forEach(function (database) {
    if (database.traversalTruncated || database.accessErrors.length) {
      throw new Error("Pemeriksaan folder tidak lengkap pada database " + database.group + ".");
    }
    database.parentFolders.forEach(function (folder) {
      if (folder.ownerEmail !== ownerEmail ||
          folder.nonSuperAdminEditors.length ||
          folder.folderViewers.length ||
          folder.broadSharing ||
          folder.broadEditSharing ||
          folder.accessErrors.length ||
          folder.sharingAccess !== "PRIVATE") {
        throw new Error("Akses folder belum memenuhi syarat pada database " + database.group + ", folder " + folder.folderName + ".");
      }
    });
  });

  const plan = previewSuperAdminSheetProtectionPlan();
  if (!plan.success || plan.databaseCount !== expectedGroups.length) {
    throw new Error("Sheet-protection preview gagal atau jumlah database tidak sesuai.");
  }

  const seenGroups = [];
  let actualSheetCount = 0;
  plan.databases.forEach(function (database) {
    seenGroups.push(database.group);
    const expectedNames = expected[database.group];
    if (!expectedNames) throw new Error("Database tidak dikenal dalam protection allowlist: " + database.group);
    const actualNames = database.sheets.map(function (sheet) { return sheet.name; }).sort();
    if (actualNames.join("|") !== expectedNames.slice().sort().join("|")) {
      throw new Error("Struktur sheet berubah pada database " + database.group + ". Expected: " + expectedNames.join(", ") + "; actual: " + actualNames.join(", "));
    }
    database.sheets.forEach(function (sheet) {
      if (sheet.existingRangeProtectionCount !== 0) {
        throw new Error("Range protection ditemukan pada " + database.group + "/" + sheet.name + ". Perlu audit manual sebelum melanjutkan.");
      }
      if (sheet.existingSheetProtectionCount > 1) {
        throw new Error("Lebih dari satu sheet protection ditemukan pada " + database.group + "/" + sheet.name + ".");
      }
      if (sheet.existingSheetProtectionCount === 1) {
        const existing = sheet.existingSheetProtections[0];
        if (existing.description !== SUPER_ADMIN_SHEET_PROTECTION_MARKER_ ||
            existing.warningOnly !== false ||
            existing.domainCanEdit !== false ||
            existing.editors.some(function (email) { return email !== ownerEmail; })) {
          throw new Error("Sheet protection yang sudah ada bukan proteksi terkelola yang sesuai pada " + database.group + "/" + sheet.name + ".");
        }
      }
      actualSheetCount++;
    });
  });
  if (seenGroups.sort().join("|") !== expectedGroups.join("|") || actualSheetCount !== 10) {
    throw new Error("Jumlah atau identitas database/sheet tidak sesuai allowlist. Expected 10 sheet, actual " + actualSheetCount + ".");
  }

  return {
    databaseCount: plan.databaseCount,
    totalSheetCount: actualSheetCount,
    environment: APP_ENV,
    directAccessChecked: true,
    inheritedAccessChecked: true,
    protectionPlanChecked: true
  };
}

function superAdminProtectionVerify_(sheet, ownerEmail) {
  const protections = sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET) || [];
  const managed = protections.filter(function (protection) {
    return protection.getDescription() === SUPER_ADMIN_SHEET_PROTECTION_MARKER_;
  });
  if (managed.length !== 1 || protections.length !== 1) {
    throw new Error("Proteksi terkelola tidak ditemukan secara unik pada sheet " + sheet.getName() + ".");
  }
  const protection = managed[0];
  const unexpectedEditors = protection.getEditors().map(function (user) {
    return String(user.getEmail() || "").trim().toLowerCase();
  }).filter(function (email) {
    return email && email !== ownerEmail;
  });
  if (protection.isWarningOnly() ||
      protection.canDomainEdit() ||
      protection.getUnprotectedRanges().length ||
      unexpectedEditors.length) {
    throw new Error("Verifikasi owner-only gagal pada sheet " + sheet.getName() + ".");
  }
  return true;
}

/**
 * Apply owner-only protection to the approved 10 production tabs.
 * Call from Apps Script Editor while signed in as the project owner.
 * This function does not edit cell values, spreadsheet sharing, Script
 * Properties, or triggers. Only protections created in this invocation
 * are removed if any later step fails.
 */
function applySuperAdminSheetProtections_() {
  const ownerEmail = superAdminProtectionAssertOwnerInvocation_();
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  const created = [];
  let readiness;
  try {
    readiness = superAdminProtectionAssertPreflight_(ownerEmail);
    const expected = superAdminProtectionExpectedSheets_();
    Object.keys(expected).forEach(function (group) {
      const spreadsheet = getSpreadsheet_(group);
      expected[group].forEach(function (sheetName) {
        const sheet = spreadsheet.getSheetByName(sheetName);
        if (!sheet) throw new Error("Sheet tidak ditemukan saat apply: " + group + "/" + sheetName);
        const protections = sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET) || [];
        const managed = protections.filter(function (protection) {
          return protection.getDescription() === SUPER_ADMIN_SHEET_PROTECTION_MARKER_;
        });
        if (managed.length === 1 && protections.length === 1) {
          superAdminProtectionVerify_(sheet, ownerEmail);
          return;
        }
        if (protections.length) {
          throw new Error("Proteksi non-terkelola ditemukan pada " + group + "/" + sheetName + ". Operasi dihentikan tanpa mengubah proteksi tersebut.");
        }

        const protection = sheet.protect();
        created.push({ group: group, sheetName: sheetName, protection: protection });
        protection.setDescription(SUPER_ADMIN_SHEET_PROTECTION_MARKER_);
        protection.setWarningOnly(false);
        if (protection.canDomainEdit()) protection.setDomainEdit(false);
        protection.setUnprotectedRanges([]);
        const removableEditors = protection.getEditors().filter(function (user) {
          return String(user.getEmail() || "").trim().toLowerCase() !== ownerEmail;
        });
        if (removableEditors.length) protection.removeEditors(removableEditors);
        superAdminProtectionVerify_(sheet, ownerEmail);
      });
    });
    SpreadsheetApp.flush();

    let verifiedSheetCount = 0;
    Object.keys(expected).forEach(function (group) {
      const spreadsheet = getSpreadsheet_(group);
      expected[group].forEach(function (sheetName) {
        const sheet = spreadsheet.getSheetByName(sheetName);
        superAdminProtectionVerify_(sheet, ownerEmail);
        verifiedSheetCount++;
      });
    });
    if (verifiedSheetCount !== 10) throw new Error("Verifikasi akhir tidak mencakup tepat 10 sheet.");

    return {
      success: true,
      changesApplied: created.length > 0,
      environment: APP_ENV,
      requesterEmail: ownerEmail,
      databaseCount: readiness.databaseCount,
      totalSheetCount: verifiedSheetCount,
      protectionsCreated: created.length,
      protectionsAlreadyPresent: verifiedSheetCount - created.length,
      verified: true,
      message: "Proteksi Super Admin berhasil diterapkan dan diverifikasi."
    };
  } catch (error) {
    const rollbackErrors = [];
    for (let index = created.length - 1; index >= 0; index--) {
      try { created[index].protection.remove(); }
      catch (rollbackError) {
        rollbackErrors.push(created[index].group + "/" + created[index].sheetName + ": " + errorMessage_(rollbackError));
      }
    }
    SpreadsheetApp.flush();
    throw new Error(
      "Penerapan proteksi gagal: " + errorMessage_(error) +
      ". Proteksi baru yang berhasil dibuat telah di-rollback. " +
      (rollbackErrors.length ? "Rollback errors: " + rollbackErrors.join(" | ") : "Rollback proteksi baru selesai.")
    );
  } finally {
    try { lock.releaseLock(); } catch (ignore) {}
  }
}

/**
 * Public editor wrapper. ActiveUser must be the Apps Script project owner,
 * so other signed-in website users cannot invoke the mutating helper.
 */
function applySuperAdminSheetProtections() {
  superAdminProtectionAssertOwnerInvocation_();
  return applySuperAdminSheetProtections_();
}

/**
 * Roll back only sheet protections carrying this module's exact marker.
 * Existing/manual protections with any other description are never removed.
 */
function rollbackSuperAdminSheetProtections_() {
  const ownerEmail = superAdminProtectionAssertOwnerInvocation_();
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  const removed = [];
  const errors = [];
  try {
    const expected = superAdminProtectionExpectedSheets_();
    Object.keys(expected).forEach(function (group) {
      const spreadsheet = getSpreadsheet_(group);
      expected[group].forEach(function (sheetName) {
        const sheet = spreadsheet.getSheetByName(sheetName);
        if (!sheet) throw new Error("Sheet tidak ditemukan saat rollback: " + group + "/" + sheetName);
        const protections = sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET) || [];
        protections.forEach(function (protection) {
          if (protection.getDescription() === SUPER_ADMIN_SHEET_PROTECTION_MARKER_) {
            try {
              protection.remove();
              removed.push(group + "/" + sheetName);
            } catch (error) {
              errors.push(group + "/" + sheetName + ": " + errorMessage_(error));
            }
          }
        });
      });
    });
    SpreadsheetApp.flush();
    if (errors.length) throw new Error("Sebagian rollback gagal: " + errors.join(" | "));
    return {
      success: true,
      changesApplied: removed.length > 0,
      environment: APP_ENV,
      requesterEmail: ownerEmail,
      protectionsRemoved: removed.length,
      removedSheets: removed,
      message: "Hanya proteksi dengan marker Super Admin yang dihapus."
    };
  } finally {
    try { lock.releaseLock(); } catch (ignore) {}
  }
}

function rollbackSuperAdminSheetProtections() {
  superAdminProtectionAssertOwnerInvocation_();
  return rollbackSuperAdminSheetProtections_();
}

function previewSuperAdminDirectEditAccessJson() {
  const result = previewSuperAdminDirectEditAccess();
  Logger.log(JSON.stringify(result, null, 2));
  return result;
}

/* =========================================================
   OPTIONAL TEST FUNCTIONS
   Jalankan manual satu kali untuk meminta izin Spreadsheet/Drive.
========================================================= */

function testConnection() {
  Logger.log(loadSheetData_(DEFAULT_SHEET_NAME));
}

function testCreateFolder() {
  Logger.log(ensureProcurementFolderStructure_({
    noPR: "PRTEST002",
    description: "Testing Folder",
    rounds: ["R0", "R1", "R2"]
  }));
}

function testMasterTemplates() {
  Logger.log(JSON.stringify(listMasterTemplates_(), null, 2));
}

/* =========================================================
   PDF EXPORT (Bidderlist / RFQ / CQS)
   Prasyarat: aktifkan "Drive API" (Advanced Google Service, v3)
   di menu Services pada editor Apps Script. Tanpa ini, fungsi
   di bawah akan gagal dengan error "Drive is not defined".
========================================================= */
function exportXlsxAsPdf_(payload) {
  if (!payload || !payload.fileData) {
    throw new Error("Isi file (fileData) kosong, tidak ada yang bisa dikonversi ke PDF.");
  }
  if (!String(payload.noPR || "").trim()) {
    throw new Error("No PR wajib diisi untuk export PDF Procurement.");
  }
  assertProcurementContextAccess_(payload, "write");

  const fileName = cleanFileName_(payload.fileName || "Document") + ".xlsx";
  const pdfName = cleanFileName_(payload.fileName || "Document") + ".pdf";

  let base64Data = String(payload.fileData || "");
  if (base64Data.indexOf(",") >= 0) base64Data = base64Data.split(",").pop();
  const bytes = Utilities.base64Decode(base64Data);
  const xlsxBlob = Utilities.newBlob(
    bytes,
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    fileName
  );

  if (bytes.length > MAX_UPLOAD_BYTES) {
    throw new Error("Ukuran XLSX melebihi batas 10 MB.");
  }

  // Drive API v3 melakukan konversi berdasarkan mimeType tujuan; opsi
  // konversi khusus milik Drive API v2 tidak digunakan lagi.
  // supaya Drive bisa export ke PDF dengan layout yang benar.
  const tempFile = Drive.Files.create(
    { name: fileName, mimeType: MimeType.GOOGLE_SHEETS },
    xlsxBlob
  );

  let pdfBlob;
  try {
    // Langkah 2: export hasil convert sebagai PDF.
    pdfBlob = Drive.Files.export(tempFile.id, "application/pdf");
    pdfBlob.setName(pdfName);
  } finally {
    // Langkah 3: hapus file sementara supaya tidak menumpuk di Drive.
    Drive.Files.remove(tempFile.id);
  }

  // Simpan PDF ke folder yang sama dengan xlsx, kalau info folder disertakan.
  if (payload.noPR) {
    const noPR = cleanFolderName_(payload.noPR);
    const description = cleanFolderName_(payload.description || payload.Description || payload.descriptionText || "");
    const rootFolder = resolveProcurementRootFolder_(payload, noPR, description, true);
    const rounds = collectRoundsFromPayload_(payload);
    const folderMap = readOrEnsureStandardSubfolders_(rootFolder, rounds, true);
    const documentFolderMap = {
      BIDDERLIST: "02. Bidderlist",
      RFQ: "01. PR Approval",
      CQS: "03. CQS"
    };
    const folderType = documentFolderMap[String(payload.documentType || "").toUpperCase()] || "01. PR Approval";
    const targetInfo = folderMap[folderType];
    if (targetInfo) {
      const targetFolder = DriveApp.getFolderById(targetInfo.id);
      trashOtherFilesByExactName_(targetFolder, pdfName, null);
      const savedPdf = targetFolder.createFile(pdfBlob);
      return {
        success: true,
        message: "PDF berhasil dibuat dan disimpan.",
        fileId: savedPdf.getId(),
        fileUrl: savedPdf.getUrl(),
        base64: Utilities.base64Encode(pdfBlob.getBytes())
      };
    }
  }

  // Kalau tidak ada info folder, kembalikan saja base64 PDF-nya untuk didownload di browser.
  return {
    success: true,
    message: "PDF berhasil dibuat.",
    base64: Utilities.base64Encode(pdfBlob.getBytes())
  };
}

/* =========================================================
   OUTLOOK DRAFT + ATTACHMENT TANPA POWER AUTOMATE PREMIUM
   ---------------------------------------------------------
   Backend membuat file MIME .eml dengan header X-Unsent: 1.
   Browser mengunduh file tersebut, lalu Buyer membukanya di
   Outlook Classic untuk memeriksa dan mengirim email.
========================================================= */

function createOutlookDraftEml_(payload) {
  payload = payload || {};
  if (!String(payload.noPR || "").trim()) {
    throw new Error("No PR wajib diisi untuk membuat Outlook Draft Procurement.");
  }
  assertProcurementContextAccess_(payload, "read");

  const to = normalizeEmlRecipients_(payload.to);
  if (!to) throw new Error("Alamat penerima (To) belum tersedia.");

  const cc = normalizeEmlRecipients_(payload.cc);
  const subject = sanitizeEmlHeader_(payload.subject || "(Tanpa subjek)");
  const bodyHtml = String(payload.bodyHtml || "").trim();
  const bodyText = String(payload.body || "").trim() || stripHtmlForEml_(bodyHtml);
  const html = bodyHtml || plainTextToHtmlForEml_(bodyText);

  const attachments = collectEmlAttachments_(payload);
  const maxRawBytes = 12 * 1024 * 1024;
  const totalRawBytes = attachments.reduce(function (sum, item) {
    return sum + item.bytes.length;
  }, 0);

  if (totalRawBytes > maxRawBytes) {
    throw new Error(
      "Total attachment terlalu besar untuk pembuatan draft melalui web (maksimal 12 MB pada build ini). " +
      "Kurangi attachment atau kompres file terlebih dahulu."
    );
  }

  const token = Utilities.getUuid().replace(/-/g, "");
  const mixedBoundary = "----=_EProcurement_Mixed_" + token;
  const alternativeBoundary = "----=_EProcurement_Alt_" + token;
  const lines = [];

  // X-Unsent membuat Outlook Classic membuka .eml sebagai pesan yang
  // dapat diedit/dikirim, bukan sebagai email masuk biasa.
  lines.push("X-Unsent: 1");
  if (String(payload.importance || "").toLowerCase() === "high") {
    lines.push("Importance: high");
    lines.push("X-Priority: 1");
    lines.push("X-MSMail-Priority: High");
  }
  lines.push("To: " + to.replace(/;/g, ", "));
  if (cc) lines.push("Cc: " + cc.replace(/;/g, ", "));
  lines.push("Subject: " + encodeEmlHeaderWord_(subject));
  lines.push("Date: " + Utilities.formatDate(new Date(), "GMT", "EEE, dd MMM yyyy HH:mm:ss 'GMT'"));
  lines.push("MIME-Version: 1.0");
  lines.push('Content-Type: multipart/mixed; boundary="' + mixedBoundary + '"');
  lines.push("");

  lines.push("--" + mixedBoundary);
  lines.push('Content-Type: multipart/alternative; boundary="' + alternativeBoundary + '"');
  lines.push("");

  lines.push("--" + alternativeBoundary);
  lines.push('Content-Type: text/plain; charset="UTF-8"');
  lines.push("Content-Transfer-Encoding: base64");
  lines.push("");
  lines.push(wrapEmlBase64_(utf8Base64ForEml_(bodyText)));
  lines.push("");

  lines.push("--" + alternativeBoundary);
  lines.push('Content-Type: text/html; charset="UTF-8"');
  lines.push("Content-Transfer-Encoding: base64");
  lines.push("");
  lines.push(wrapEmlBase64_(utf8Base64ForEml_(html)));
  lines.push("");
  lines.push("--" + alternativeBoundary + "--");

  attachments.forEach(function (attachment) {
    const asciiName = asciiEmlFileName_(attachment.fileName);
    const headerFileName = /^[\x20-\x7E]*$/.test(attachment.fileName)
      ? asciiName
      : encodeEmlHeaderWord_(attachment.fileName);
    const encodedName = encodeURIComponent(attachment.fileName).replace(/'/g, "%27");
    lines.push("");
    lines.push("--" + mixedBoundary);
    lines.push("Content-Type: " + attachment.mimeType + '; name="' + headerFileName + '";');
    lines.push(" name*=UTF-8''" + encodedName);
    lines.push("Content-Transfer-Encoding: base64");
    lines.push('Content-Disposition: attachment; filename="' + headerFileName + '";');
    lines.push(" filename*=UTF-8''" + encodedName);
    lines.push("");
    lines.push(wrapEmlBase64_(Utilities.base64Encode(attachment.bytes)));
  });

  lines.push("");
  lines.push("--" + mixedBoundary + "--");
  lines.push("");

  const requestedName = String(payload.draftFileName || "").trim();
  const fileName = cleanEmlDraftFileName_(requestedName || ("Outlook Draft - " + subject + ".eml"));
  const emlText = lines.join("\r\n");
  const emlBlob = Utilities.newBlob(emlText, "message/rfc822", fileName);

  return {
    success: true,
    message: "Outlook Draft berhasil dibuat.",
    fileName: fileName,
    mimeType: "message/rfc822",
    base64: Utilities.base64Encode(emlBlob.getBytes()),
    attachmentCount: attachments.length,
    attachmentBytes: totalRawBytes
  };
}

function collectEmlAttachments_(payload) {
  const attachments = [];
  const seenFileIds = {};
  const fileIds = Array.isArray(payload.attachmentFileIds) ? payload.attachmentFileIds : [];

  fileIds.forEach(function (rawId) {
    const fileId = String(rawId || "").trim();
    if (!fileId || seenFileIds[fileId]) return;
    seenFileIds[fileId] = true;

    const file = DriveApp.getFileById(fileId);
    assertAllowedEmlAttachmentFile_(file, payload);
    const blob = file.getBlob();
    attachments.push({
      fileName: sanitizeEmlAttachmentName_(file.getName() || blob.getName() || "attachment"),
      mimeType: blob.getContentType() || "application/octet-stream",
      bytes: blob.getBytes()
    });
  });

  const inlineAttachments = Array.isArray(payload.attachments) ? payload.attachments : [];
  inlineAttachments.forEach(function (item) {
    if (!item || !item.base64) return;
    let base64 = String(item.base64 || "");
    if (base64.indexOf(",") >= 0) base64 = base64.split(",").pop();
    attachments.push({
      fileName: sanitizeEmlAttachmentName_(item.fileName || "attachment"),
      mimeType: String(item.mimeType || "application/octet-stream"),
      bytes: Utilities.base64Decode(base64)
    });
  });

  return attachments;
}

function assertAllowedEmlAttachmentFile_(file, payload) {
  const allowedRootIds = [
    MULTIPLE_EMAIL_TC_FOLDER_ID,
    MASTER_TEMPLATE_FOLDER_ID
  ].filter(Boolean);

  const noPR = cleanFolderName_(payload && payload.noPR);
  if (noPR) {
    const procurementRoot = resolveProcurementRootFolder_(
      payload || {},
      noPR,
      cleanFolderName_(payload.description || payload.Description || payload.descriptionText || ""),
      false
    );
    if (procurementRoot) allowedRootIds.push(procurementRoot.getId());
  }

  let currentLevel = [];
  const initialParents = file.getParents();
  while (initialParents.hasNext()) currentLevel.push(initialParents.next());
  const visited = {};
  for (let depth = 0; depth <= 8 && currentLevel.length; depth++) {
    const nextLevel = [];
    for (let index = 0; index < currentLevel.length; index++) {
      const folder = currentLevel[index];
      const folderId = String(folder.getId() || "");
      if (!folderId || visited[folderId]) continue;
      if (allowedRootIds.indexOf(folderId) >= 0) return true;
      visited[folderId] = true;
      const parents = folder.getParents();
      while (parents.hasNext()) nextLevel.push(parents.next());
    }
    currentLevel = nextLevel;
  }
  throw new Error("Attachment berada di luar folder Procurement atau folder master yang diizinkan.");
}

function normalizeEmlRecipients_(value) {
  const source = Array.isArray(value) ? value.join(";") : String(value || "");
  return source
    .split(/[;,\n]+/)
    .map(function (item) { return sanitizeEmlHeader_(item); })
    .filter(Boolean)
    .join(";");
}

function sanitizeEmlHeader_(value) {
  return String(value || "").replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim();
}

function sanitizeEmlAttachmentName_(value) {
  const cleaned = String(value || "attachment")
    .replace(/[\r\n]/g, " ")
    .replace(/[\\/:*?"<>|]/g, "_")
    .replace(/\s+/g, " ")
    .trim();
  return (cleaned || "attachment").substring(0, 180);
}

function asciiEmlFileName_(value) {
  const cleaned = sanitizeEmlAttachmentName_(value)
    .replace(/[^\x20-\x7E]/g, "_")
    .replace(/[";]/g, "_");
  return cleaned || "attachment";
}

function cleanEmlDraftFileName_(value) {
  let fileName = String(value || "Outlook Draft.eml")
    .replace(/[\r\n]/g, " ")
    .replace(/[\\/:*?"<>|]/g, "_")
    .replace(/\s+/g, " ")
    .trim();
  if (!/\.eml$/i.test(fileName)) fileName += ".eml";
  if (fileName.length > 160) fileName = fileName.substring(0, 156) + ".eml";
  return fileName || "Outlook Draft.eml";
}

function encodeEmlHeaderWord_(value) {
  const text = sanitizeEmlHeader_(value);
  if (/^[\x20-\x7E]*$/.test(text)) return text;
  return "=?UTF-8?B?" + utf8Base64ForEml_(text) + "?=";
}

function utf8Base64ForEml_(value) {
  return Utilities.base64Encode(Utilities.newBlob(String(value || ""), "text/plain").getBytes());
}

function wrapEmlBase64_(value) {
  const text = String(value || "");
  const chunks = text.match(/.{1,76}/g);
  return chunks ? chunks.join("\r\n") : "";
}

function stripHtmlForEml_(html) {
  return String(html || "")
    .replace(/<\s*br\s*\/?\s*>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function plainTextToHtmlForEml_(text) {
  return "<html><body style=\"font-family:Arial,sans-serif;font-size:11pt\">" +
    String(text || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/\r\n|\r|\n/g, "<br>") +
    "</body></html>";
}


/* ===== ACCOUNT RECOVERY: PASSWORD RESET (15 MINUTES) ===== */
function resetEmailKey_(email) {
  return "PWD_RESET_" + authHash_(String(email || "").trim().toLowerCase());
}
function requestPasswordReset_(body) {
  const email = String(body.email || "").trim().toLowerCase();
  const generic = { success: true, message: "Jika email terdaftar dan aktif, tautan reset password akan dikirim. Periksa Inbox atau Spam." };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return generic;

  const cache = CacheService.getScriptCache();
  const key = resetEmailKey_(email);
  // Throttle repeat requests per address, avoiding easy email flooding.
  const throttleKey = "PWD_RESET_THROTTLE_" + authHash_(email);
  if (cache.get(throttleKey)) return generic;
  cache.put(throttleKey, "1", 120);
  const record = userRecordByEmail_(email);
  if (!record) return generic;
  const profile = profileFromUserRecord_(record);
  if (!profile.active || profile.status !== "APPROVED") return generic;

  const portal = scriptProperty_("PUBLIC_PORTAL_URL", "");
  if (!portal || !/^https:\/\//i.test(portal)) {
    throw new Error("PUBLIC_PORTAL_URL belum dikonfigurasi sebagai URL HTTPS portal yang dapat diakses pengguna.");
  }
  const token = authRandomToken_();
  cache.put(key, authHash_(token), 900);
  const join = portal.indexOf("#") >= 0 ? portal.split("#")[0] : portal;
  const link = join + "#password-reset=" + encodeURIComponent(email) + ":" + token;
  MailApp.sendEmail({
    to: email,
    subject: "Reset Password MSW E-Procurement",
    body: "Ada permintaan reset password untuk akun MSW E-Procurement.\n\n" +
          "Buka tautan berikut untuk membuat password baru (berlaku 15 menit, satu kali pakai):\n" +
          link + "\n\nJika Anda tidak meminta reset, abaikan email ini."
  });
  return generic;
}
function confirmPasswordReset_(body) {
  const email = String(body.email || "").trim().toLowerCase();
  const token = String(body.resetToken || "").trim();
  const password = String(body.newPassword || "");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^[a-f0-9]{64}$/i.test(token)) {
    throw new Error("Tautan reset tidak valid atau sudah kedaluwarsa.");
  }
  if (password.length < 10 || !/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/[0-9]/.test(password)) {
    throw new Error("Password minimal 10 karakter dan harus memiliki huruf besar, huruf kecil, serta angka.");
  }
  const lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    const key = resetEmailKey_(email);
    const cache = CacheService.getScriptCache();
    const storedHash = cache.get(key);
    if (!storedHash || storedHash !== authHash_(token)) throw new Error("Tautan reset tidak valid, kedaluwarsa, atau sudah digunakan.");
    const record = userRecordByEmail_(email);
    if (!record || !profileFromUserRecord_(record).active) throw new Error("Akun tidak tersedia untuk reset.");
    // Consume token while holding the lock, invalidate all prior sessions.
    cache.remove(key);
    const salt = authRandomToken_().slice(0, 32);
    record.sheet.getRange(record.row, record.map.passwordsalt + 1).setValue(salt);
    record.sheet.getRange(record.row, record.map.passwordhash + 1).setValue(authPasswordHash_(password, salt));
    record.sheet.getRange(record.row, record.map.sessiontokenhash + 1).clearContent();
    record.sheet.getRange(record.row, record.map.sessionexpires + 1).clearContent();
    return { success: true, message: "Password berhasil diperbarui. Silakan sign in kembali." };
  } finally {
    lock.releaseLock();
  }
}
