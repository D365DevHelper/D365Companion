export const DEV = { id: "e-dev", name: "Development", short: "DEV", kind: "dev", origin: "https://contoso-dev.cloudax.dynamics.com", defaultCompany: "DEMF", order: 1 };
export const UAT = { id: "e-uat", name: "UAT", short: "UAT", kind: "uat", origin: "https://contoso-uat.sandbox.operations.dynamics.com", defaultCompany: "USMF", order: 2 };
export const PROD = { id: "e-prod", name: "Production", short: "PROD", kind: "prod", origin: "https://contoso.operations.dynamics.com", defaultCompany: "USMF", order: 3 };
export const ENVS = [DEV, UAT, PROD];

export function sampleDoc() {
  return {
    companion: 1,
    environments: structuredClone(ENVS),
    routes: { id: "root", type: "folder", name: "", children: [
      { id: "f1", type: "folder", name: "Procurement", children: [
        { id: "f2", type: "folder", name: "Purchase requisitions", children: [
          { id: "r1", type: "route", name: "All purchase requisitions", target: { kind: "mi", name: "PurchReqTableListPage" },
            company: null, params: {}, q: null, tags: ["pr"], onlyEnvs: null,
            overrides: { "e-prod": { target: { kind: "mi", name: "PurchReqTableListPageV2" } }, "e-dev": { hidden: true } } },
          { id: "r2", type: "route", name: "PurchReqTable", target: { kind: "table", name: "PurchReqTable" } },
        ] },
        { id: "r3", type: "route", name: "DevOps board", target: { kind: "url", path: "https://dev.azure.com/x" }, overrides: {} },
      ] },
    ] },
    settings: { pageSize: 200, pinnedEnvs: 4 },
    futureKey: { keep: "me" },
  };
}
