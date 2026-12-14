# D365 Companion

A browser extension for Dynamics 365 Finance and Operations (F&O) developers and consultants. It works in Chrome and Edge, and a Firefox build is available.

- **Go**: keep your F&O links in one list and open any of them in DEV, UAT or PROD with one click. Type a menu item or table name to open its form or table data, or type `PurchTable PO-00123` to find that record.
- **Viewer**: see live data entity rows with every column, filter them and export them to CSV. It reads through OData using the F&O tab you are already signed in to.
- **This page**: see the form and control names of the page you are on, highlight controls, follow process guides and open the same page in another environment.

PROD is always clearly marked, so you can tell which environment you are working in.

| Go | Viewer |
| --- | --- |
| ![Go panel](docs/screens/go-panel.png) | ![Entity viewer](docs/screens/viewer-entity.png) |

## Install

1. Get the code: clone this repository or download it as a ZIP.
2. Build the extension folder:
   ```
   node tools/pack.mjs chrome
   ```
   This needs Node.js 20 or later. It installs nothing; it only copies files into `dist/chrome`.
3. Open `chrome://extensions` or `edge://extensions`, turn on **Developer mode**, click **Load unpacked** and pick `dist/chrome`.

For Firefox, run `node tools/pack.mjs firefox` and load `dist/firefox/manifest.json` from `about:debugging` > **This Firefox** > **Load Temporary Add-on**.

## Get started

1. Click the toolbar icon, then the gear, to open Options.
2. Paste the address of an F&O environment and press **Add**. The browser asks for access to that host. If the environment's kind shows "Other", set it to DEV, UAT, PROD and so on.
3. In the panel, pick the environment once under "Open links in". Every link then opens there.
4. To save a link, press **+** to save the page in the current tab, or right-click a search result and choose **Save link...**. A link's **...** button lets you rename it, move it or delete it.

Settings files can be exported and imported from Options, so a team can share one set of environments and links.

## Keyboard

| Key | Action |
| --- | --- |
| Alt+Shift+D | Open the search box (or the side panel, if Options says so) |
| Alt+Shift+S | Open or close the side panel |
| Alt+1 ... Alt+9 | Pick the environment that links open in |
| Enter | Open the form for the name you typed |
| Shift+Enter | Open the table data in the viewer |
| Alt+Enter | Open the F&O table browser |

Right-click a link to open it once in a different environment. You can change the shortcuts in your browser's extension shortcuts page. Options links to it.

## Safety

- F&O is only read, never written: the extension sends GET requests only.
- It never reads or stores F&O credentials, cookies or tokens. Your browser's own signed-in session is the only credential.
- It sends no telemetry. No data leaves your machine, except to the optional paired desktop app on `127.0.0.1` (see [docs/BRIDGE.md](docs/BRIDGE.md)).
- The browser asks before it gives the extension access to each environment's host.

## Status

The project is at version 0.1. It has been built and tested against a mock F&O server; behaviour on real environments is still being confirmed. Issues and pull requests are welcome.

## Development

No build step and no runtime dependencies: the source is plain JavaScript ES modules, Manifest V3.

```
npm test                                 # unit tests (node:test, no browser)
npm install                              # only for the end-to-end tests (playwright-core)
node tools/pack.mjs test                 # test build in dist/test
node --test test/e2e/<name>.spec.mjs     # end-to-end specs, run one at a time
npm run mock                             # mock F&O server for manual testing
```

| Folder | Contents |
| --- | --- |
| `src/bg` | Background service worker |
| `src/panel` | Toolbar popup and side panel (Go, This page) |
| `src/viewer` | Data entity and table viewer |
| `src/options` | Options page |
| `src/content` | Script that runs on F&O pages |
| `src/shared` | Pure modules: URLs, search, OData, storage |
| `src/ui` | Shared styles and icons |
| `src/data` | Bundled process guides |
| `test/unit`, `test/e2e`, `test/mock` | Unit tests, browser tests, mock F&O server |
| `tools` | Packing, icon and guide generation |

## License

[MIT](LICENSE)
