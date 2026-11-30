# Base Tabs

Auto-grouping magic for your Chrome tabs: tabs are automatically grouped
based on customizable URL-pattern rules, with customizable group colors,
rule-based group ordering, and a Collapse All button (Alt + Shift + C).

Base Tabs is a fork of [Acid Tabs](https://github.com/jdhayford/acid-tabs-extension)
by Jack Hayford, renamed and with a fix for the freeze that happened when
middle-clicking a link from one tab group into another. See
[FREEZE_FIX.md](FREEZE_FIX.md) for the root cause. The original MIT license
is retained in [LICENSE](LICENSE).

## Install (load unpacked)

**Disable or remove Acid Tabs first.** Base Tabs reads the same
`groupRules` key in `chrome.storage.sync` (so your existing rules carry
over automatically) and the same per-window group bookkeeping in local
storage. Running both extensions at once makes them fight over the same
groups.

1. Build (see below) so the `build/` folder exists, or use an existing
   `build/` folder.
2. Open `chrome://extensions/`, turn on Developer mode.
3. Click **Load unpacked** and select the `build/` folder.

## Build

The upstream toolchain is from the Node 10/13 era. On a modern Node
(24 was used here) the build needs the legacy OpenSSL provider, because
webpack 5 hashes with MD4:

```sh
npm install
NODE_OPTIONS=--openssl-legacy-provider npm run build
```

`package.json` pins an `object.assign` override to 4.1.7: the locked
4.1.0 tarball is refused (403) by the npm registry from this environment.

Then select the `build/` folder from the "Manage Extensions" page with
developer settings on, as "Load Unpacked Extension".

## Layout

- Popup (`src/pages/Popup`) — React interface for creating and modifying
  rules. Rules persist in Chrome sync storage.
- Background (`src/pages/Background`) — orchestrates the actual tab
  groups: grouping/ungrouping tabs, updating order, colors, and names
  of groups.

## Credits

Shoutout to @lxieyang for the chrome extension boilerplate this was built
on: https://github.com/lxieyang/chrome-extension-boilerplate-react
