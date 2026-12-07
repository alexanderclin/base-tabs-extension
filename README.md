# Base Tabs

Auto-grouping magic for your Chrome tabs: tabs are automatically grouped
based on customizable URL-pattern rules, with customizable group colors,
rule-based group ordering, and a Collapse All button (Alt + Shift + C).

Base Tabs is a fork of [Acid Tabs](https://github.com/jdhayford/acid-tabs-extension)
by Jack Hayford. The original MIT license is retained in [LICENSE](LICENSE).

## Install (load unpacked)

**Disable Acid Tabs first** if it is installed. Both extensions can try
to move the same tabs. To retain existing Base Tabs rules when upgrading
an unpacked install, replace the files in the existing extension folder
and click **Reload** in Chrome.

1. Build (see below) so the `build/` folder exists, or use an existing
   `build/` folder.
2. Open `chrome://extensions/`, turn on Developer mode.
3. Click **Load unpacked** and select the `build/` folder.

## Build

Use Node.js 24.

```sh
npm ci
npm test
npm run build
```

You can also run `node utils/build.js` directly.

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
