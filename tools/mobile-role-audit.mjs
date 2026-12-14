import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
const core = read('core/core.js');
const backend = read('backend/Code.gs');
const checks = [
  ['consolidated core contains shared module registry', core.includes('window.MSW_SHARED.allowedModuleIds')],
  ['Buyer module includes Procurement', /id:\s*"procurementAdmin"[\s\S]{0,250}roles:\s*\["SUPER_ADMIN",\s*"BUYER"\]/.test(core)],
  ['Procurement Admin module includes Vendor Management', /id:\s*"vendorCompany"[\s\S]{0,250}roles:\s*\["PROCUREMENT_ADMIN"\]/.test(core)],
  ['Contract module includes Agreement Dashboard', /id:\s*"agreementDashboard"[\s\S]{0,250}roles:\s*\["CONTRACT"\]/.test(core)],
  ['core contains touch gesture bridge', core.includes('dispatchRowGesture("dblclick"')],
  ['core supports touchstart', core.includes('addEventListener("touchstart"')],
  ['core supports pen pointer input', core.includes("pointerType || '').toLowerCase() !== 'pen'")],
  ['backend Buyer has own procurement permission', /BUYER:\s*\[[\s\S]*?"procurement\.view_own"/.test(backend) && !/BUYER:\s*\[[\s\S]*?"procurement\.view_all"/.test(backend)],
  ['backend Buyer has vendor/company read permission', /BUYER:\s*\[[\s\S]*?"company\.view"/.test(backend)],
  ['backend Procurement Admin has overdue-only Procurement permission', /PROCUREMENT_ADMIN:\s*\[[\s\S]*?"procurement\.overdue\.view_all"/.test(backend) && !/PROCUREMENT_ADMIN:\s*\[[\s\S]*?"procurement\.view_all"/.test(backend)],
  ['Procurement Admin overdue permission cannot grant global workspace context', !/roleHasPermission_\(profile, "procurement\.overdue\.view_all"\);/.test(backend.slice(backend.indexOf('function assertProcurementContextAccess_'), backend.indexOf('function ', backend.indexOf('function assertProcurementContextAccess_') + 10)))],
  ['EDIT protects Buyer ownership and creator metadata', /\["Owner Name", "Owner NIP", "Owner Email", "Created At", "Created By"\]/.test(backend)],
  ['backend Contract has contract management permission', /CONTRACT:\s*\[[\s\S]*?"contract\.manage"/.test(backend)],
  ['backend role enforcement is forced in production', /APP_ENV\s*===\s*"PRODUCTION"[\s\S]{0,80}\?\s*true/.test(backend)],
  ['vendor request update requires server-side role validation', /function updateVendorRequest_\(body\)[\s\S]{0,180}requireVendorRequestUser_/.test(backend)],
  ['vendor activation requires APPROVED status', /status==="ACTIVE" && currentStatus!=="APPROVED"/.test(backend)],
  ['Vendor Requests module loads consolidated core', /(?:src|href)=["'][^"']*core\/core\.js/i.test(read('vendor-requests/index.html'))],
];
let failed = 0;
for (const [label, ok] of checks) { console.log(`${ok ? 'PASS' : 'FAIL'} - ${label}`); if (!ok) failed++; }
if (failed) { console.error(`Mobile/role audit failed: ${failed} check(s)`); process.exit(1); }
console.log(`Mobile/role audit OK: ${checks.length} checks.`);
