# Freeze when middle-clicking a link into another tab group

## Symptom

Sitting in a tab that belongs to one tab group, middle-click a link whose
URL matches a *different* group's rule. The new tab should move from the
opener's group into its own group's group. Instead the whole browser
freezes / pegs.

## Root cause: a self-echoing update loop in the background script

All in `src/pages/Background/index.js` (upstream Acid Tabs logic):

1. **Unconditional `tabGroups.update()` echoed forever.**
   `updateTabGroupForRule()` called `chrome.tabGroups.update(groupId,
   { title, color })` on every pass, even when the title and color were
   already exactly that. Chromium's `TabStripModel::ChangeTabGroupVisuals`
   sets the visual data and notifies observers unconditionally — there
   is no equality check — so every `update()` fires
   `tabGroups.onUpdated`, even for identical values. That listener,
   `handleTabGroupUpdate`, called `alignTabs()` and then
   `updateTabGroupForRule()` again. Each echo re-ran the align and
   re-issued the update, so the loop sustained itself once the handler's
   async storage reads pushed the echo past the 100 ms debounce window
   (the debounce was `leading: true, trailing: false`, so an echo
   arriving after the window looked like a brand-new event).
   A cross-group move is what starts it: it touches two groups, so both
   get their titles refreshed, and the echoes keep each other going.

2. **No idempotency in `handleTab()`.** Every `onCommitted` /
   `onUpdated(url)` / `onActivated` for a tab called
   `chrome.tabs.group()` again even when the tab was already in the
   correct group, and the three listeners fired concurrently for the
   same tab with no serialisation, so two runs read the same stale
   snapshot and both grouped the same tab.

3. **Parallel `alignTabs()` from a stale snapshot.** `alignTabs()` fired
   a `tabGroups.move()` for every group without awaiting any of them,
   using indices computed from one pre-move snapshot. Each move's index
   was then interpreted against a strip the previous move had already
   changed, so groups fought each other across the strip on every pass
   of the loop above.

4. **Unsettled new tabs.** A middle-clicked tab is born inside the
   opener's group while its URL is still `about:blank` / unsettled.
   Acting on that URL (no rule matches) ungrouped it, only for the
   committed navigation to regroup it a moment later — extra
   group/ungroup churn feeding the same loop. (`clearAllWindowKeys()`
   also called a nonexistent `StorageManager.removeAll`, throwing at
   startup and leaving stale per-window group ids behind — upstream
   issue #44; fixed to `removePattern` in the same pass.)

## Fix

- `updateTabGroupForRule()`: read the group first and skip
  `tabGroups.update()` when title and color already match. This is the
  change that breaks the echo loop.
- `handleTab()`: serialised per tab (one run at a time, at most one
  coalesced re-run with the latest URL); skip tabs whose URL has not
  settled yet (`about:blank`, new-tab page, empty), using the committed
  URL passed in by `webNavigation.onCommitted` / `tabs.onUpdated`;
  skip `chrome.tabs.group()` entirely when the tab is already in the
  correct group.
- `alignTabs()`: one align at a time per window, moves awaited
  serially, strip re-read before each move, and a group already at its
  target index is not moved.
- `handleTabGroupUpdate()`: trailing debounce (coalesce the burst into
  one pass after the strip settles) and only managed groups participate
  — a manual group's rename/collapse no longer reorders everything.
- `clearAllWindowKeys()`: use the existing `removePattern('window:')`.

## Verification (mock Chrome, not a live browser)

The background script was run against a stub `chrome.*` implementing
the documented event semantics (membership changes do not fire
`tabGroups.onUpdated`; `tabGroups.update()` always fires it, per the
Chromium source above; `tabGroups.move()` fires `onMoved` only), with
25 ms storage latency and async event delivery to model a real browser.
Scenario: group A (`example.com`, tabs 1–2), group B (`other.com`,
tab 3), then a middle-clicked `other.com` tab born in group A.

| | Original | Base Tabs (fixed) |
|---|---|---|
| `tabs.group` calls for the new tab | 2 (concurrent duplicates) | 1 |
| `tabGroups.update` after the click | still climbing: 6 → 11 → 16 over ~1.5 s | 0 (already correct) |
| `tabGroups.move` after the click | still climbing: 7 → 16 → 26 | 0 |
| New tab's final group | B | B |

The original code's startup scan was also thrashy in the same harness
(7 updates / 10 moves before the click vs 2 / 0 fixed). This was not
reproduced in a live Chrome with the user's own rules/profile, so if
the freeze persists on a particular ruleset, the service-worker's
console (chrome://extensions → Base Tabs → Service worker) and the
exact rules/groups involved are the next things to capture.
