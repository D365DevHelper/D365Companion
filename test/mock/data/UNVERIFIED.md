# UNVERIFIED seed names

Every value in this folder is fictional. The object and field names below follow the public F&O
ApplicationSuite and OData naming as best the author recalls it. None was confirmed against a live
environment or the AOT. Check each against a real F&O metadata document before relying on it.

## Public entity and collection names
- PurchaseRequisitionHeaderV2Entity / PurchaseRequisitionHeadersV2
- PurchReqApprovalSummaryEntity / PurchReqApprovalSummaries (name invented for this seed)
- PurchaseRequisitionLineV2Entity / PurchaseRequisitionLinesV2
- PurchaseOrderHeaderV2Entity / PurchaseOrderHeadersV2
- PurchaseOrderLineV2Entity / PurchaseOrderLinesV2
- VendorsV2Entity / VendorsV2
- CustomersV3Entity / CustomersV3
- ReleasedProductsV2Entity / ReleasedProductsV2
- WarehousesV2Entity / WarehousesV2
- SitesV2Entity / SitesV2
- UnitsOfMeasureEntity / UnitsOfMeasure (treated as having no dataAreaId)
- WorkersV2Entity / WorkersV2 (the 403 case is a seed convention, not a real permission state)

## Field names and enum members
- All non-key fields of PurchaseRequisitionHeaderV2Entity (65 fields in total) and the other entities.
- Enum type names and members: PurchReqStatus, PurchReqApprovalStatus, PurchReqType, PurchReqPriority,
  PurchReqLineType, BudgetCheckStatus, PurchOrderStatus, PurchLineStatus, VendorHoldStatus,
  CustomerBlockStatus, ProductType, WarehouseType, UnitType, WorkerType.
- Key sets for every entity (taken from memory of public keys, not checked).
- Mapping counts in catalog.json (tables[].mapped) are invented.

## Tables and catalog
- Table names and field counts in catalog.json (all 60 are invented except the mapping they are used for).
- Table field counts such as PurchReqTable = 63 are placeholders.
- Menu item names and labels in catalog.json (40 entries).

## Forms
- Control names, labels and tab names in forms.json.
- The "Vendor account" label on PurchTable is seed data, chosen to match the plan.

## Routes and bookmarks
- Environment origins (*.fno.localhost:4300) are the mock hosts, not real tenants.
- Bookmark URL query shapes (cmp=, mi=, tableName=) follow section 4.2; the real query for SysTableBrowser may differ.
