// Mock SysTableBrowser pieces for the "Diagnose this page" spec (plan 3.6). Every row VALUE below is a distinctive sentinel:
// the e2e spec greps the whole report for them and fails if one appears. Column names, header labels and key names are metadata.
export const SENTINELS = ['SENTINEL-ACCT-7781', 'Zebra Quokka Sentinel Ltd', 'zq.sentinel@sentinel-mail.test', 'b3f1c2d4-1111-4222-8333-944455556666',
  '98765.4321', 'SENTINEL-ITEM-42', '31337', 'SENTINEL-DICTVAL', 'SENTINEL-LONG-NOTE'];
const rows = (n) => Array.from({ length: n }, (_, i) => ({
  AccountNum: 'SENTINEL-ACCT-7781', Name: 'Zebra Quokka Sentinel Ltd', Email: 'zq.sentinel@sentinel-mail.test', RecId: 'b3f1c2d4-1111-4222-8333-944455556666',
  Amount: 98765.4321, Active: true, Note: 'SENTINEL-LONG-NOTE ' + 'x'.repeat(200), Lines: [{ ItemId: 'SENTINEL-ITEM-42', Qty: 31337 }],
  Dict: { 'sentinel.key@sentinel-mail.test': 'SENTINEL-DICTVAL' }, Seq: i,
}));
export const GRID = { name: 'SysTableBrowserGrid', columns: [
  { name: 'AccountNum', label: 'Account' }, { name: 'Name', label: 'Name' }, { name: 'Amount', label: 'Amount' }, { name: 'Active', label: 'Active' },
  { name: 'Secret', label: 'Hidden column', hidden: true }], rows: rows(3).map((r) => [r.AccountNum, r.Name, r.Amount, r.Active, r.Name]) };
export const BUTTONS = [{ name: 'PersonalizeButton', label: 'Personalize' }, { name: 'OptionsMenu', label: 'Options' }, { name: 'AddColumnButton', label: 'Add column' }];
export const FILTER = { name: 'QuickFilter', label: 'Filter', role: 'Input' };

/** Script of the page: one XHR on load (before any recording), and two hooks the spec calls while recording. */
export const SCRIPT = `<script>
var xhr = function (url) { var x = new XMLHttpRequest(); x.open('GET', url); x.setRequestHeader('Accept', 'application/json'); x.send(); };
window.__gridLoad = function () { xhr("/data/GridRows?$top=3&$filter=AccountNum eq 'SENTINEL-ACCT-7781'"); };
window.__gridMore = function () { return fetch('/data/GridRows?$skip=3&$top=3&$select=AccountNum,Name').then(function (r) { return r.json(); }); };
window.addEventListener('load', function () { setTimeout(window.__gridLoad, 50); });
</script>`;

/** Extra routes: /data/Companies (cookie OData works), /data/GridRows (grid data), /api/services (401 without a bearer, cookie ignored). */
export function route(path, authed, send, err, host) {
  if (/^\/api\/services\/?$/i.test(path)) return err(401, 'Unauthorized', 'Bearer token required'), true;
  if (!authed) return false;
  if (/^\/data\/Companies$/i.test(path)) return send(200, { value: [{ DataArea: 'usmf' }] }), true;
  if (/^\/data\/GridRows$/i.test(path)) return send(200, { '@odata.context': `http://${host}/data/$metadata#GridRows`, value: rows(3) }), true;
  return false;
}
