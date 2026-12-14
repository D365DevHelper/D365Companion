# Bridge contract (source of truth)

This file is the single source of truth for every message between the extension and the D365 Dev Suite app.
Copied from plan section 5 by WP0; edit here, not in the plan.


**Transport.** The app listens on `127.0.0.1:<port>` (default 43650, set in the app) only while "Companion bridge" is enabled in
its settings (off by default). HTTP/1.1, JSON, UTF-8, camelCase, snake_case enum values (as `docs/CONTRACT.md`). Bridge version 1;
every path starts `/v1`.

**Pairing.** The app shows a pairing code `<port>-<token>` (token = 26 base32 characters from 128 random bits). The user pastes
it in Options. Every request carries `Authorization: Bearer <token>`. The app accepts a request only if: the token matches
(constant-time compare); the `Host` header is `127.0.0.1:<port>` (DNS rebinding); the `Origin` header is an extension origin
(`chrome-extension://` or `moz-extension://`) and equals the origin pinned by the first successful request after the code was
issued. Chromium sends no `Origin` on a GET from an extension page, so the extension names itself in every request with the header
`X-Companion-Origin: <its origin>`; the app uses `Origin` when present, else that header (same checks, same pin; if both are present they must be equal).
The header is as safe as `Origin` here: a web page that sets it needs a preflight, which the app never answers. "Revoke" in the app issues a new code and clears the pin. The app sends no `Access-Control-Allow-*` headers, so a web
page can neither read a response nor pass the preflight that the `Authorization` header forces.

**Errors.** `{ "error": { "code": "...", "message": "..." } }` with codes `unauthorized` (401), `not_found` (404), `invalid`
(400), `no_workspace`, `not_indexed`, `ai_unavailable` (409), `internal` (500). Connection refused = the app is closed.

| Call | Request | Response |
|---|---|---|
| `GET /v1/status` | - | `{ app: "d365-suite", appVersion, bridge: 1, workspace: bool, aotIndexed: bool, ai: bool, catalogStamp, guidesStamp, connections: [{ name, profile }] }` |
| `GET /v1/catalog` | - | `Catalog` (below). `not_indexed` without an AOT index |
| `GET /v1/entity-map?name=<AOT entity name>` | - | the app's `EntityMap` DTO unchanged (`aot_entity_map`): fields with `table`, `field`, `kind` |
| `GET /v1/guides` | - | `Guides` (below), from the workspace's `processes/`, else the starters |
| `POST /v1/open` | `{ target: { kind: "table" \| "entity" \| "process" \| "form" \| "class", name, step? }, env?: { name, origin, company } }` | `{ ok: true }`; the app raises its window and navigates (AOT Explorer for objects, Data Explorer for `table` when `env.name` matches a connection, Processes for `process`) |
| `POST /v1/explain` (D4) | `{ form, menuItem, control?: { name, role, label, table?, field? }, processStep?: { processId, stepId }, question? }` | `{ text }` (Markdown, plain response, no streaming). No field values, no company, no host |
| `POST /v1/rows` (D1) | reserved | - |

```ts
interface Catalog { stamp: string;               // changes when the AOT index is rebuilt
  tables:    { name: string; label: string | null; fields: number }[];
  entities:  { name: string; publicEntityName: string | null; publicCollectionName: string | null; label: string | null;
               rootTable: string | null; tables: { name: string; mapped: number }[] }[];   // mapped = entity fields that end at that table
  menuItems: { name: string; type: "display" | "action" | "output"; label: string | null; object: string | null }[]; }
interface Guides { stamp: string; processes: { id: string; title: string; area: string | null; steps: GuideStep[] }[] }
interface GuideStep { id: string; title: string; path: string | null; form: string | null; menuItem: string | null;
  what: string; ours: string;                    // Markdown from "## Step <id>" and its "How we use it"
  actions: { label: string; does: string; menuItem: string | null }[]; }
```
Worked example: `GET /v1/catalog` -> `{"stamp":"2026-12-06T09:14:00Z#11842","tables":[{"name":"PurchReqTable","label":"Purchase
requisitions","fields":63}],"entities":[{"name":"PurchReqTableEntity","publicEntityName":"PurchaseRequisitionHeader",
"publicCollectionName":"PurchaseRequisitionHeaders","label":"Purchase requisition headers","rootTable":"PurchReqTable",
"tables":[{"name":"PurchReqTable","mapped":41},{"name":"HcmWorker","mapped":2}]}],"menuItems":[{"name":"PurchReqTableListPage",
"type":"display","label":"All purchase requisitions","object":"PurchReqTableListPage"}]}` (names illustrative).

**Catalog file (no-app path).** The same `Catalog` JSON saved by the app as `companion-catalog.json` ("Export companion catalog"
in the app's AOT Explorer menu) and loaded in Options > "Catalog file". Expected size 2-4 MB for 12,000 tables, 4,000 entities,
20,000 menu items.

**Degradation.** The extension calls the bridge only from Options (pair, refresh) and on an explicit "Open in Dev Suite" /
"Explain". Catalog and guides are cached in IndexedDB with their stamps; `status` is checked at most once per panel open, and only
when paired, to decide whether "Open in Dev Suite" and "Explain" are shown. App closed: those two items are absent; everything
else works from the cache, the bundled guide snapshot, and live OData.

**What the app must add (specified here, built later in the suite repo; no cargo build in this task):**
1. `src-tauri/src/companion.rs`: a listener thread (`tiny_http`, one small crate, no tokio; alternative: 120 lines on
   `std::net`), the checks above, routing to core calls. Handlers stay about 5 lines each.
2. Settings: `companion { enabled, port, token, pinnedOrigin }` in app settings (never in the workspace); a "Companion" block in
   Settings with enable, pairing code + copy, revoke. A screen spec delta for that block is owed by the app-side plan.
3. `aot-core`: `catalog()` (three queries over `objects`/`nodes`, reusing `entity_map` for `tables[].mapped`), cached by index stamp.
4. `proc-core`: `guides()` (a projection of `Process` already parsed).
5. A Tauri event `companion://open` handled by the frontend router; `POST /v1/explain` maps to `ai_run` with a new task
   `companion_explain` (system prompt: explain the control for an X++ developer, cite the process step given).
6. "Export companion catalog" writes the file above.
