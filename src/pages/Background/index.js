import debounce from 'lodash.debounce';
import { localStorage, syncStorage } from './storageManager';

const tabColors = ['grey', 'yellow', 'blue', 'purple', 'green', 'red', 'pink', 'cyan', 'orange'];

let collapsed = false;


// StorageManager has no removeAll (calling it threw at startup, see upstream
// issue #44, and left stale per-window group ids behind). removePattern
// removes every key starting with the prefix.
const clearAllWindowKeys = async () => {
    await syncStorage.removePattern('window:');
    await localStorage.removePattern('window:');
};

function matchRuleShort(rule) {
    var escapeRegex = (str) => str.replace(/([.*+?^=!:${}()|\[\]\/\\])/g, "\\$1");
    return new RegExp(rule.split("*").map(escapeRegex).join(".*"));
};

// A middle-clicked / ctrl-clicked link is born inside the opener's tab
// group, before its URL has settled: chrome.tabs.get() can still report
// about:blank / the new-tab page while pendingUrl already holds the real
// destination. Acting on that unsettled URL ungroups the tab from the
// opener's group and then regroups it a moment later -- the churn that
// precedes the freeze. Skip unsettled tabs; webNavigation.onCommitted
// fires again with the real URL.
const PENDING_URLS = new Set(['', 'about:blank', 'chrome://newtab/', 'chrome://new-tab-page/']);
const isPendingUrl = (tab, knownUrl) => {
    const url = knownUrl || tab.url;
    if (!url || PENDING_URLS.has(url)) return true;
    return false;
};

// handleTab is fired from three listeners for the same tab, concurrently
// (onCommitted + onUpdated(url) + onActivated). Without serialisation two
// runs read the same stale tab snapshot and both call chrome.tabs.group()
// for the same tab. Coalesce: one run at a time per tab, at most one
// queued re-run carrying the latest known URL.
const inFlightTabs = new Map();
const queuedHandleTab = new Map();

const getGroupRules = async () => {
    const groupRules = await syncStorage.get('groupRules');
    return groupRules ? groupRules.sort((a, b) => a.key - b.key) : [];
};

const getCurrentWindow = async () => {
    const window = await chrome.windows.getCurrent();
    return window;
};

const getRuleForTabGroup = async (tabGroupId) => {
    const windowGroupEntries = await localStorage.getAll(`window:.*:rule:.*:groupId`);
    const match = windowGroupEntries.find(([k, v]) => v === tabGroupId);
    if (match) {
        const [k, v] = match;
        const ruleId = k.replace(new RegExp('window:.*:rule:'), '').replace(':groupId', '')
        const groupRules = await getGroupRules()
        return groupRules.find(r => r.id.toString() === ruleId);
    }
    return null;
};

const getBaseTabGroups = async (windowId = null) => {
    const pattern = windowId ? `window:${windowId}:rule:.*:groupId` : `window:.*:rule:.*:groupId`
    const windowGroupEntries = await localStorage.getAll(pattern);
    return windowGroupEntries.map(([k, v]) => v) || [];
};

const getTabGroup = async (id) => new Promise(resolve => chrome.tabGroups.get(id, resolve));

const updateTabGroups = async (args = {}) => {
    if (chrome.tabGroups) {
        if (args.collapsed !== undefined) {
            collapsed = args.collapsed;
        }
        const tabGroups = await getBaseTabGroups();
        for (const tabGroupId of tabGroups) {
            try {
                const group = await getTabGroup(tabGroupId)
                if (!group) {
                    console.log('no group');
                    continue
                }
                if (args.collapsed === undefined || group.collapsed !== args.collapsed) {
                    await chrome.tabGroups.update(tabGroupId, args);
                }
                const rule = await getRuleForTabGroup(tabGroupId);
                if (rule) await updateTabGroupForRule(group.windowId, group.id, rule);
            } catch (e) {
                console.error(e.stack)
            }
        }
    }
};

const kickoutNonMatchingTabs = async () => {
    const window = await getCurrentWindow();
    const tabGroups = await getBaseTabGroups();
    const rules = await getGroupRules();
    const allTabs = await chrome.tabs.query({ windowId: window.id });
    for (const tabGroupId of tabGroups) {
        const tabsInGroup = allTabs.filter(t => t.groupId === tabGroupId)
        for (const tab of tabsInGroup) {
            const rule = checkForRuleMatch(tab.url, rules) || null;
            if (!rule) await chrome.tabs.ungroup(tab.id)
        }
    }
};


const getColorForRule = (rule, rules) => {
    if (rule.color) return rule.color;
    const index = rules.findIndex(r => r.id === rule.id);
    const color = tabColors[index % tabColors.length];
    return color;
}

const getGroupIdForRule = async (windowId, rule) => {
    const key = `window:${windowId}:rule:${rule.id}:groupId`;
    const ruleId = await localStorage.get(key);
    return ruleId;
}

const setGroupIdForRule = async (rule, windowId, groupId) => {
    const key = `window:${windowId}:rule:${rule.id}:groupId`;
    await localStorage.set(key, groupId);
}

const getActiveGroupIds = async (windowId) => {
    const rules = await getGroupRules();
    const groupIds = await Promise.all(rules.map(r => getGroupIdForRule(windowId, r)));
    return groupIds.filter(gId => !!gId) || [];
}

const assignAllTabsInWindow = async () => {
    const tabs = await chrome.tabs.query({ status: 'complete' });
    const window = await getCurrentWindow()
    for (const tab of tabs) {
        await handleTab(tab.id)
    }
    await alignTabs(window.id)
}

const checkForRuleMatch = (url, rules) => {
    for (const rule of rules) {
        const lineSplit = rule.pattern.split('\n');
        const patterns = lineSplit
            .reduce((prev, cur) => prev.concat(cur.split(' ')), [])
            .filter(p => p.length)
            .map(p => matchRuleShort(p.trim()));
        for (const pattern of patterns) {
            if (url.match(pattern)) return rule;
        }
    }
    return null;
}

const clearOldWindowEntries = async () => {
    const allWindowEntries = await localStorage.getAll('window:.*:tabGroups');
    const windows = await chrome.windows.getAll();
    const oldWindowEntries = allWindowEntries.filter(([k, v]) => !windows.some(w => k.includes(`window:${w.id}:tabGroups`)))

    const oldKeys = oldWindowEntries.map(([k, _]) => k);
    await localStorage.remove(oldKeys);
}

const clearOldEntries = async () => {
    const allRuleGroupEntries = await localStorage.getAll('window:.*:rule:.*:groupId');
    const rules = await getGroupRules();
    const oldRuleGroupEntries = allRuleGroupEntries.filter(([k, v]) => !rules.some(r => k.includes(`rule:${r.id}:groupId`)))

    for (const [k, groupId] of oldRuleGroupEntries) {
        const tabs = await new Promise(resolve => chrome.tabs.query({}, resolve));
        const tabsStillInGroup = tabs.filter(t => t.groupId === groupId)
        for (const tab of tabsStillInGroup) {
            await new Promise(resolve => chrome.tabs.ungroup(tab.id, resolve));
        }
    }
    const oldKeys = oldRuleGroupEntries.map(([k, _]) => k);
    await localStorage.remove(oldKeys);
}

const updateTabGroupForRule = async (windowId, groupId, rule) => {
    if (chrome.tabGroups) {
        const rules = await getGroupRules();
        const color = getColorForRule(rule, rules);
        const group = await getTabGroup(groupId);
        if (!group) return;

        const tabs = await new Promise(resolve => chrome.tabs.query({ windowId }, resolve));
        const tabsInGroup = tabs.filter(t => t.groupId === groupId);
        const title = group.collapsed && tabsInGroup.length ? `${rule.name} (${tabsInGroup.length})` : rule.name;
        // Do not call update() when nothing changed: tabGroups.update()
        // fires tabGroups.onUpdated even for an identical title/color, and
        // that listener calls this again. The unconditional update was a
        // self-sustaining loop -- each echo re-ran alignTabs and re-issued
        // the update -- which is what pegs the browser when a tab moves
        // between groups and both groups' titles are refreshed.
        if (group.title === title && group.color === color) return;
        try {
            await chrome.tabGroups.update(groupId, { title, color });
        } catch (e) {
            console.error(e && e.stack ? e.stack : e);
        }
    }
}

const getOrCreateTabGroup = async (windowId, tabId, existingGroupId) => {
    const createProperties = existingGroupId ? undefined : { windowId };
    let groupId;
    try {
        groupId = await chrome.tabs.group({ tabIds: tabId, groupId: existingGroupId, createProperties })
    } catch (e) {
        const isNoGroupError = e && e.message && e.message.startsWith('No group with id');
        if (isNoGroupError) {
            const createProperties = { windowId };
            groupId = await chrome.tabs.group({ tabIds: tabId, createProperties });
            return groupId
        }

        throw e
    }

    return groupId;
}

const aligningWindows = new Set();
const alignQueued = new Set();

const alignTabs = async (windowId) => {
    if (!chrome.tabGroups) return;
    // One align at a time per window. The old code fired every group's
    // move in parallel from one stale snapshot, so each move's index was
    // interpreted against a layout the previous move had already changed
    // -- groups fought each other across the strip on every update.
    if (aligningWindows.has(windowId)) {
        alignQueued.add(windowId);
        return;
    }
    aligningWindows.add(windowId);
    try {
        const rules = await getGroupRules();
        const orderedRules = rules.sort((a, b) => a.key - b.key);
        const currentTabGroups = await new Promise(resolve => chrome.tabGroups.query({ windowId }, resolve));
        const initialTabs = await new Promise(resolve => chrome.tabs.query({ windowId }, resolve));
        let offset = initialTabs.filter(t => t.pinned).length;
        for (const r of orderedRules) {
            const groupId = await getGroupIdForRule(windowId, r);
            if (!groupId || !currentTabGroups.some(g => g.id === groupId)) continue;
            // Re-read the strip before each move: earlier moves in this
            // pass have already changed it.
            const tabs = await new Promise(resolve => chrome.tabs.query({ windowId }, resolve));
            const tabsInGroup = tabs.filter(t => t.groupId === groupId);
            if (!tabsInGroup.length) continue;
            const firstIndex = tabs.findIndex(t => t.groupId === groupId);
            // Skip groups already where they belong: tabGroups.move() to
            // the current index is not free -- it still re-lays out the
            // strip and re-fires move events for every tab in the group.
            if (firstIndex !== offset) {
                try {
                    await chrome.tabGroups.move(groupId, { index: offset });
                } catch (e) {
                    console.log(e && e.message ? e.message : e);
                }
            }
            offset = offset + tabsInGroup.length;
        }
    } finally {
        aligningWindows.delete(windowId);
        if (alignQueued.delete(windowId)) {
            alignTabs(windowId);
        }
    }
}

const handleTabOnce = async (tabId, retryCount = 3, knownUrl) => {
    try {
        const tab = await chrome.tabs.get(tabId);
        // Unsettled tabs (middle-clicked, still about:blank) are skipped
        // here; the committed navigation re-fires handleTab with the real
        // URL. Acting now would ungroup them from the opener's group on a
        // URL that matches no rule, then regroup them moments later.
        if (isPendingUrl(tab, knownUrl)) return;
        const url = knownUrl || tab.url;
        const windowId = tab.windowId;
        const rules = await getGroupRules();
        const rule = checkForRuleMatch(url, rules) || null;
        if (rule && !tab.pinned) {
            const existingGroupId = await getGroupIdForRule(windowId, rule);
            // Already in the right group: never call chrome.tabs.group()
            // again for it. Re-grouping an already-grouped tab is not a
            // no-op in Chrome -- it reorders the tab and re-fires the
            // update events that brought us here.
            if (existingGroupId && tab.groupId === existingGroupId) {
                await updateTabGroupForRule(windowId, existingGroupId, rule);
                return;
            }
            const groupId = await getOrCreateTabGroup(windowId, tabId, existingGroupId);

            await updateTabGroupForRule(windowId, groupId, rule)
            if (existingGroupId !== groupId) {
                await setGroupIdForRule(rule, windowId, groupId)
            }
        } else {
            const tabGroups = await getBaseTabGroups();
            const inBaseTabGroup = tabGroups.includes(tab.groupId);
            if (inBaseTabGroup) await chrome.tabs.ungroup(tab.id);
        }
    } catch (e) {
        // Extra retry logic for dealing with cases where a tab is still being dragged by user
        const isTabMoveError = e && e.message == 'Tabs cannot be edited right now (user may be dragging a tab).';
        if (isTabMoveError && retryCount > 0) {
            const delay = 250 * retryCount;
            await new Promise(res => setTimeout(res, delay))
            return handleTabOnce(tabId, retryCount - 1, knownUrl)
        }

        console.error(e && e.stack ? e.stack : e)
    }
}

// Serialised wrapper: at most one handleTabOnce per tab at a time, with
// one coalesced re-run if more events arrived while it was running.
const handleTab = (tabId, retryCount = 3, knownUrl) => {
    if (inFlightTabs.has(tabId)) {
        queuedHandleTab.set(tabId, { retryCount, knownUrl });
        return inFlightTabs.get(tabId);
    }
    const run = (async () => {
        try {
            await handleTabOnce(tabId, retryCount, knownUrl);
        } finally {
            inFlightTabs.delete(tabId);
            const queued = queuedHandleTab.get(tabId);
            if (queued) {
                queuedHandleTab.delete(tabId);
                await handleTab(tabId, queued.retryCount, queued.knownUrl);
            }
        }
    })();
    inFlightTabs.set(tabId, run);
    return run;
}


chrome.webNavigation.onCommitted.addListener(async ({ tabId, url }) => {
    handleTab(tabId, 3, url)
})

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo) => {
    if (changeInfo.url || changeInfo.groupId == -1) {
        handleTab(tabId, 3, changeInfo.url)
    }
})

chrome.tabs.onActivated.addListener(async ({ tabId, windowId }) => {
    // Use larger retry count due to higher probability of user still dragging tab
    handleTab(tabId, 5)
})

chrome.runtime.onStartup.addListener(() => {
    clearAllWindowKeys().catch(e => console.error(e && e.stack ? e.stack : e));
});

// Scan all existing tabs and assign them
try {
    assignAllTabsInWindow();
    kickoutNonMatchingTabs();
} catch (e) {
    console.error(e.stack);
}

chrome.action.onClicked.addListener(tab => {
    assignAllTabsInWindow();
    kickoutNonMatchingTabs();
});

chrome.commands.onCommand.addListener(command => {
    if (command === 'toggle-collapse') {
        updateTabGroups({ collapsed: !collapsed });
    }
});

chrome.runtime.onMessage.addListener(async (request, sender, sendResponse) => {
    try {
        if (request.updated) {
            await kickoutNonMatchingTabs();
            await clearOldEntries();
            await clearOldWindowEntries();
            assignAllTabsInWindow();
        } else if (request.collapse) {
            updateTabGroups({ collapsed: true })
        } else if (request.expand) {
            updateTabGroups({ collapsed: false })
        }
    } catch (e) {
        console.error(e.stack);
    }
});

const handleTabGroupUpdate = async (tabGroup) => {
    // Only managed groups participate: a manual group's rename/collapse
    // must not reorder every Base Tabs group. Find the rule first, then
    // align and refresh only that group.
    const rules = await getGroupRules();
    for (const r of rules) {
        const gId = await getGroupIdForRule(tabGroup.windowId, r);
        if (gId === tabGroup.id) {
            await alignTabs(tabGroup.windowId);
            await updateTabGroupForRule(tabGroup.windowId, tabGroup.id, r);
            return;
        }
    }
};

if (chrome.tabGroups) {
    // Trailing debounce, not leading: a middle-click burst (group move +
    // title refresh + align) coalesces into one align after the strip
    // settles, instead of aligning on the first echo and then again on
    // every echo the align itself produced. The no-op guard in
    // updateTabGroupForRule is what actually breaks the echo loop; the
    // debounce keeps the burst to a single pass.
    chrome.tabGroups.onUpdated.addListener(debounce(handleTabGroupUpdate, 100, { leading: false, trailing: true }));
}
