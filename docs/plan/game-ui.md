---

type: Plan
title: Game UI
description: Named slots, editable layouts, full page replacement and renderer lifecycle.
status: draft
sources:

- id: game-ui
  resource: "Installed Geoplanetical 1.2.2 renderer, Finance stocks tab and stock-market adapter experiment."

---

# Game UI

Gate A proves one named page per mod. The slots, editable pages, shared controls and shortcuts below are later proposals.

Use Solid 2 TSX to author UI within the existing Electron renderer. JSX is a compiler transform that resolves to the Solid runtime and DOM. Authors can use ordinary HTML elements, reusable components and game actions through the SDK. `geo.page` can still be a useful native path for limited game-rendered data blocks. Geo ModForge adds a path for fully authored game UI.

| Author intent | Proposed surface | Runtime behavior |
| --- | --- | --- |
| Add UI | Contribute a component at a named slot or a supported section boundary. | Mount inside the active native or replacement layout and dispose it with that layout. |
| Change a layout | Supply an editable replacement for a named page, or use a supported section operation for a targeted change. | Keep the existing game route and make the chosen owner responsible for its contents. |
| Add a screen or window | Register a named route with a component and a navigation or shortcut entry. | Use a game-owned mount surface and Geo ModForge lifecycle, including focus return and dismissal. |

Removing a page or native section requires an explicit supported target and predictable navigation fallback. Offer replacement and removal per named scope as verified adapters become available. Resolve whole-page claims explicitly in the mod manager when more than one enabled mod supplies a replacement. Multiple widgets can use the same compatible slot in deterministic order. An intentionally omitted slot produces an attributed diagnostic for affected mods.

## A complete editable screen

Geoplanetical 1.2.2 builds the Stock Market markup inside its renderer bundle. It has a native `stocks` route under Finance and a market-picker container. Give supported pages a working, inspectable TSX template that becomes the actual render source when selected. This is the Geo ModForge equivalent of editing a Paradox `.gui` layout. Publish base layouts, supported identifiers and editable sources for the game build supported by each framework release. Keep equivalent native controls working on templates that claim full behavior coverage. The experimental Stock Market replacement is intentionally read-only.

The hypothetical registry below shows the registrations separately within the same sketch. A badge-only mod would ship the slot contribution, and a page replacement could be shipped by a different mod.

```ts
import { defineUi } from "@geomodforge/sdk";
import StockMarketPage from "./stock-market-page";
import TreasuryBadge from "./treasury-badge";
import { routes } from "./routes";

export default defineUi({
  routes,
  slots: [
    {
      target: "finance.stock-market/market-picker.after",
      component: TreasuryBadge,
    },
  ],
  pages: [
    {
      target: "finance.stock-market",
      component: StockMarketPage,
    },
  ],
});
```

```tsx
import { Slot, useStockMarket } from "@geomodforge/sdk";
import { Select } from "@geomodforge/components";
import { Listings, CompanyDetails } from "./market-widgets";

export default function StockMarketPage() {
  const market = useStockMarket();
  return (
    <section aria-label="Stock market" class="stockMarket">
      <header>
        <h2>Stock market</h2>
        <Select
          options={market.exchanges()}
          value={market.countryKey()}
          onChange={market.selectCountry}
        />
        <Slot name="market-picker.after" />
      </header>
      <Listings rows={market.rows()} onSelect={market.selectCompany} />
      <CompanyDetails company={market.selectedCompany()} />
    </section>
  );
}
```

The registry associates the mounted screen with its ID. The native adapter exposes the slot beside the real picker, and a replacement retains the same extension point wherever it renders `Slot`. The widget uses the same SDK context on either layout. A new screen uses the same component convention and a typed route declaration. A custom popup can add a managed keyboard shortcut such as the scratch **Ctrl+Shift+L**. See [Routing](routing.md) for registration, dependencies and native destinations.

## Lifecycle and performance

Intercept the native page lifecycle before its renderer mounts when a replacement owns the page. In native mode, attach after the relevant region exists and reattach only when the game replaces that region. Keep the surrounding game chrome and navigation logic active. The adapter owns mount, update, close, focus, event subscriptions and cleanup on game redraw, navigation, session change and UI hot reload. Use session-scoped state for selected exchange or modal navigation that must survive a remount. Local search can reset when its view is disposed. See [Campaign storage](campaign-storage.md).

Use one shared Solid runtime per renderer where components share Solid context. Start effects when a page is visible, derive values from reactive reads, and release subscriptions on unmount. Use the game's real market query and typed wrappers for quotes or trades as those actions are supported. Keep private styling mount-scoped and offer game style tokens through [the components package](components.md). Measure real overlay, injected and replaced screens on the supported game build before drawing performance conclusions from web-framework benchmarks.

The first standalone window binds to the renderer's native campaign session and one runtime-owned Solid root. The same session and mount contracts must be reusable by named widgets and editable pages. The verified 1.2.2 extension anchor for slice 2 is `renderer/app.bundle.js`'s Finance `stocks` registration → `_bFinance` → `Rtt`. The native keyboard helper `l3` checks the direct event target. The adapter needs a composed-path editable check for Shadow DOM, with focus acquisition/return owned by the mount. Test speed shortcuts inside and outside authored fields with the first-run guide cleared. See [Author workflow](author-workflow/development.md#development-loop) for successful and rejected swaps.

Acceptance covers the shortcut-driven standalone window, the treasury badge beside the native picker and the same badge inside a full replacement. Verify navigating away and back, changing market, editing the replacement and cleanly restoring the native layout. These paths were exercised by the scratch work with the scope documented in [Prototype evidence](prototype-evidence.md).
