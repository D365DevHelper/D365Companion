// The usual data entity of a table: what "Table data" opens at once. Kept in `ui.usualEntity` (local, not exported):
// { [table name, lower case]: entity name }. The pure core (pickUsual) is unit-tested; the two async helpers add storage and catalog.
import { getUi, setUi } from "./store.js";
import { entitiesOfTable } from "./catalog.js";

const lc = (s) => String(s ?? "").toLowerCase();

/** -> { name, why: "picked" | "main" } | null. `hits` = catalog.entitiesOfTable(table) ({ name, root }). */
export function pickUsual(table, map, hits = []) {
  const picked = map && typeof map === "object" ? map[lc(table)] : null;
  if (typeof picked === "string" && picked) return { name: picked, why: "picked" };
  const roots = (Array.isArray(hits) ? hits : []).filter((e) => e?.root && e.name);
  return roots.length === 1 ? { name: roots[0].name, why: "main" } : null;
}

// Public collections that hold the rows of common tables, newest first. Only a hint: used when the environment really has one of them.
const COMMON = Object.fromEntries(`
custtable CustomersV3 CustomersV2 Customers
custgroup CustomerGroups
custinvoicejour SalesInvoiceHeadersV4 SalesInvoiceHeadersV3 SalesInvoiceHeadersV2 SalesInvoiceHeaders
custinvoicetrans SalesInvoiceLinesV3 SalesInvoiceLinesV2 SalesInvoiceLines
salestable SalesOrderHeadersV4 SalesOrderHeadersV3 SalesOrderHeadersV2 SalesOrderHeaders
salesline SalesOrderLinesV3 SalesOrderLinesV2 SalesOrderLines
salesquotationtable SalesQuotationHeadersV2 SalesQuotationHeaders
salesquotationline SalesQuotationLinesV2 SalesQuotationLines
vendtable VendorsV3 VendorsV2 Vendors
vendgroup VendorGroups
vendinvoiceinfotable VendorInvoiceHeaders
vendinvoiceinfoline VendorInvoiceLines
purchtable PurchaseOrderHeadersV2 PurchaseOrderHeaders
purchline PurchaseOrderLinesV2 PurchaseOrderLines
purchreqtable PurchaseRequisitionHeadersV2 PurchaseRequisitionHeaders
purchreqline PurchaseRequisitionLinesV2 PurchaseRequisitionLines
inventtable ReleasedProductsV2 ReleasedProducts
ecoresproduct ProductsV2 Products
inventlocation WarehousesV2 Warehouses
inventsite SitesV2 OperationalSitesV2 OperationalSites
wmslocation WarehouseLocations
inventtransfertable TransferOrderHeaders
inventtransferline TransferOrderLines
prodtable ProductionOrderHeaders
projtable ProjectsV2 Projects
mainaccount MainAccounts
ledgerjournaltable LedgerJournalHeaders
ledgerjournaltrans LedgerJournalLines
assettable FixedAssetsV2 FixedAssets
bankaccounttable BankAccounts
hcmworker WorkersV2 Workers
hcmposition PositionsV2 Positions
paymterm PaymentTerms
currency Currencies
unitofmeasure UnitsOfMeasure
dataarea LegalEntities Companies
companyinfo LegalEntities
userinfo SystemUsers`.trim().split("\n").map((l) => { const [t, ...names] = l.split(" "); return [t, names]; }));

/** The well-known entity of a common table that `list` (the environment's entity list) has, or null. */
export function commonEntity(table, list) {
  for (const name of Object.hasOwn(COMMON, lc(table)) ? COMMON[lc(table)] : []) {
    const e = (Array.isArray(list) ? list : []).find((x) => lc(x?.publicCollectionName) === lc(name));
    if (e) return e;
  }
  return null;
}

/** The stored pick, else the only entity whose main table this is; null when neither (or no storage). */
export async function usualEntityFor(table) {
  if (!table) return null;
  let map = null, hits = [];
  try { map = (await getUi()).usualEntity; } catch { /* no storage */ }
  try { hits = await entitiesOfTable(table); } catch { /* no catalog */ }
  return pickUsual(table, map, hits);
}

/** Remember `entity` as the usual one of `table` (read-modify-write of the map). */
export async function setUsualEntity(table, entity) {
  if (!table || !entity) return;
  const map = (await getUi()).usualEntity;
  await setUi({ usualEntity: { ...(map && typeof map === "object" ? map : {}), [lc(table)]: String(entity) } });
}

/** Is `name` in an environment's cached entity list ({ name, publicEntityName }[])? True too when there is no list yet (nothing to say no with). */
export const knownEntity = (list, name) => !Array.isArray(list) || !list.length || list.some((e) => [e?.name, e?.publicEntityName].some((n) => lc(n) === lc(name)));
