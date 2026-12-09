import { groupMappingPattern, localStorage, syncStorage } from './storageManager';

const tabColors = ['grey', 'yellow', 'blue', 'purple', 'green', 'red', 'pink', 'cyan', 'orange'];
const uncommittedUrls = new Set(['', 'about:blank', 'chrome://newtab/', 'chrome://new-tab-page/']);
const editDelay = 40;
const windows = new Map();
const mappings = new Map();
const expectedVisuals = new Map();
let initialized;
let rules;
let refreshTimer;

function compileRules(storedRules) {
    if (!Array.isArray(storedRules)) return [];
    return storedRules
        .filter(rule => rule?.id != null && typeof rule.pattern === 'string')
        .sort((a, b) => a.key - b.key)
        .map((rule, index) => ({
            id: String(rule.id),
            name: rule.name,
            color: tabColors.includes(rule.color) ? rule.color : tabColors[index % tabColors.length],
            patterns: rule.pattern.split(/\s+/).filter(Boolean).map(pattern => pattern.split('*').filter(Boolean)),
        }));
}

function initialize() {
    if (!initialized) {
        initialized = Promise.all([syncStorage.get('groupRules'), localStorage.getAll(groupMappingPattern)])
            .then(([storedRules, entries]) => {
                if (!rules) rules = compileRules(storedRules);
                for (const [key, groupId] of entries) {
                    const [, windowId, ruleId] = key.match(groupMappingPattern);
                    const id = Number(windowId);
                    if (!mappings.has(id)) mappings.set(id, new Map());
                    mappings.get(id).set(ruleId, groupId);
                }
            })
            .catch(error => {
                initialized = undefined;
                throw error;
            });
    }
    return initialized;
}

const mappingKey = (windowId, ruleId) => `window:${windowId}:rule:${ruleId}:groupId`;
const sameVisuals = (a, b) => a.title === b.title && a.color === b.color && a.collapsed === b.collapsed;
const isSettled = tab => tab.url && !uncommittedUrls.has(tab.url) && (!tab.pendingUrl || tab.pendingUrl === tab.url);
const matchTab = (tab, currentRules) => !tab.pinned &&
    currentRules.find(rule => rule.patterns.some(parts => matchesPattern(tab.url, parts)));

function matchesPattern(url, parts) {
    // Patterns match substrings. Find each literal part in order to match
    // wildcards without backtracking over the URL.
    let offset = 0;
    for (const part of parts) {
        const position = url.indexOf(part, offset);
        if (position === -1) return false;
        offset = position + part.length;
    }
    return true;
}

function ownsGroup({ windowId, id }) {
    const assignments = mappings.get(windowId);
    if (!assignments) return false;
    for (const groupId of assignments.values()) {
        if (groupId === id) return true;
    }
    return false;
}

function needsAssignment(tab) {
    if (!isSettled(tab)) return false;
    if (!rules) return true;
    const rule = matchTab(tab, rules);
    return rule
        ? mappings.get(tab.windowId)?.get(rule.id) !== tab.groupId
        : ownsGroup({ windowId: tab.windowId, id: tab.groupId });
}

async function removeMappings(windowId, assignments, ruleIds) {
    await localStorage.remove(ruleIds.map(ruleId => mappingKey(windowId, ruleId)));
    for (const ruleId of ruleIds) {
        expectedVisuals.delete(assignments.get(ruleId));
        assignments.delete(ruleId);
    }
}

async function placeNewGroup(strip, sizes, orderedGroups, pinnedCount, groupId) {
    if (!sizes.has(groupId)) return false;
    const remaining = strip.filter(id => id !== groupId);
    let offset = pinnedCount;
    let destination;
    for (const id of orderedGroups) {
        if (id === groupId) {
            destination = offset;
            continue;
        }
        if (remaining[offset] !== id) return false;
        offset += sizes.get(id);
    }

    if (destination === undefined) return false;
    if (strip.indexOf(groupId) !== destination) {
        await chrome.tabGroups.move(groupId, { index: destination });
    }
    return true;
}

async function alignGroups(tabs, assignments, currentRules, newGroupId) {
    const strip = tabs.map(tab => tab.groupId);
    const sizes = new Map();
    let offset = 0;
    for (const tab of tabs) {
        sizes.set(tab.groupId, (sizes.get(tab.groupId) || 0) + 1);
        if (tab.pinned) offset++;
    }

    const orderedGroups = currentRules.map(rule => assignments.get(rule.id)).filter(id => sizes.has(id));
    // Chrome can create a group beside the opener. If the rest of the strip
    // already follows the rules, move the new group once, past any intervening groups.
    if (await placeNewGroup(strip, sizes, orderedGroups, offset, newGroupId)) return;

    for (const groupId of orderedGroups) {
        const size = sizes.get(groupId);
        const index = strip.indexOf(groupId);
        if (index !== offset) {
            // The prefix is already in order. Mirror each move locally so the next
            // group uses Chrome's new indices without another tab-strip query.
            await chrome.tabGroups.move(groupId, { index: offset });
            const moved = strip.splice(index, size);
            strip.splice(offset, 0, ...moved);
        }
        offset += size;
    }
}

async function updateGroups(windowId, tabs, assignments, currentRules, collapsed) {
    const counts = new Map();
    for (const tab of tabs) counts.set(tab.groupId, (counts.get(tab.groupId) || 0) + 1);
    const groups = new Map((await chrome.tabGroups.query({ windowId })).map(group => [group.id, group]));
    const rulesById = new Map(currentRules.map(rule => [rule.id, rule]));
    const staleKeys = [];
    for (const [ruleId, groupId] of assignments) {
        const group = groups.get(groupId);
        if (!group) {
            staleKeys.push(ruleId);
            continue;
        }
        const rule = rulesById.get(ruleId);
        if (!rule) continue;
        const next = {
            collapsed: collapsed ?? group.collapsed,
            color: rule.color,
            title: rule.name,
        };
        const count = counts.get(groupId);
        if (next.collapsed && count) next.title += ` (${count})`;
        expectedVisuals.set(groupId, next);
        if (!sameVisuals(group, next)) {
            try {
                await chrome.tabGroups.update(groupId, next);
            } catch (error) {
                expectedVisuals.delete(groupId);
                throw error;
            }
        }
    }
    if (staleKeys.length) await removeMappings(windowId, assignments, staleKeys);
}

async function reconcileWindow(windowId, changes) {
    await initialize();
    const currentRules = rules;
    if (changes.closed) {
        const assignments = mappings.get(windowId);
        if (assignments?.size) await removeMappings(windowId, assignments, [...assignments.keys()]);
        mappings.delete(windowId);
        return;
    }
    if (!mappings.has(windowId)) mappings.set(windowId, new Map());
    const assignments = mappings.get(windowId);
    if (!assignments.size && (!currentRules.length || (!changes.all && !changes.tabs.size))) {
        mappings.delete(windowId);
        return;
    }

    let tabs = (await chrome.tabs.query({ windowId, windowType: 'normal' })).sort((a, b) => a.index - b.index);
    const owned = new Set(assignments.values());
    const openGroups = new Set(tabs.map(tab => tab.groupId));
    const detachBeforeCreation = [];
    const batches = new Map();
    const ungroup = [];

    for (const tab of tabs) {
        if (!changes.all && !changes.tabs.has(tab.id)) continue;
        if (!isSettled(tab)) continue;
        const rule = matchTab(tab, currentRules);
        if (rule) {
            const destination = assignments.get(rule.id);
            if (destination === tab.groupId) continue;
            if (tab.groupId !== chrome.tabGroups.TAB_GROUP_ID_NONE && !openGroups.has(destination)) {
                detachBeforeCreation.push(tab.id);
                continue;
            }
            if (!batches.has(rule.id)) batches.set(rule.id, []);
            batches.get(rule.id).push(tab.id);
        } else if (owned.has(tab.groupId)) {
            ungroup.push(tab.id);
        }
    }

    if (detachBeforeCreation.length) {
        // Detach first so Chrome never has to split the opener's group while
        // constructing a new one. Recheck membership and navigation next turn.
        await chrome.tabs.ungroup(detachBeforeCreation);
        const pending = windows.get(windowId).changes;
        for (const id of changes.tabs) pending.tabs.add(id);
        pending.all ||= changes.all;
        pending.align ||= changes.align;
        pending.visuals ||= changes.visuals;
        pending.collapsed ??= changes.collapsed;
        return;
    }

    // Existing destinations still receive their whole batch in one edit.
    const membershipChanged = batches.size > 0 || ungroup.length > 0;
    if (membershipChanged) changes.align = true;
    for (const [ruleId, tabIds] of batches) {
        const existing = assignments.get(ruleId);
        let groupId;
        if (existing !== undefined) {
            try {
                groupId = await chrome.tabs.group({ tabIds, groupId: existing });
            } catch (error) {
                if (!error.message.startsWith('No group with id')) throw error;
            }
        }
        if (groupId === undefined) {
            groupId = await chrome.tabs.group({ tabIds, createProperties: { windowId } });
            changes.newGroupId = groupId;
        }
        if (existing !== groupId) {
            // Keep the new ownership in memory immediately, including during a
            // retry, and persist it before handling more work for this window.
            assignments.set(ruleId, groupId);
            await localStorage.set(mappingKey(windowId, ruleId), groupId);
        }
    }
    if (ungroup.length) await chrome.tabs.ungroup(ungroup);

    if (membershipChanged) {
        tabs = (await chrome.tabs.query({ windowId, windowType: 'normal' })).sort((a, b) => a.index - b.index);
    }
    if (assignments.size && (changes.align || changes.all || changes.visuals)) {
        await updateGroups(windowId, tabs, assignments, currentRules, changes.collapsed);
        if (changes.align || changes.all) await alignGroups(tabs, assignments, currentRules, changes.newGroupId);
    }
    if (!assignments.size) mappings.delete(windowId);
}

const newChanges = () => ({
    tabs: new Set(), all: false, visuals: false, align: false, closed: false, collapsed: undefined, newGroupId: undefined,
});

function schedule(windowId, { tabId, all, visuals, closed, collapsed } = {}) {
    if (!windows.has(windowId)) windows.set(windowId, { changes: newChanges(), running: false, timer: undefined });
    const work = windows.get(windowId);
    if (tabId !== undefined) work.changes.tabs.add(tabId);
    if (all) work.changes.all = true;
    if (closed) work.changes.closed = true;
    if (visuals || collapsed !== undefined) work.changes.visuals = true;
    if (collapsed !== undefined) work.changes.collapsed = collapsed;
    if (!work.running && !work.timer) work.timer = setTimeout(() => runWindow(windowId, work), editDelay);
}

async function runWindow(windowId, work) {
    work.timer = undefined;
    work.running = true;
    const changes = work.changes;
    work.changes = newChanges();
    try {
        for (let attempt = 0; ; attempt++) {
            try {
                await reconcileWindow(windowId, changes);
                break;
            } catch (error) {
                if (/No window with id/.test(error.message)) {
                    await reconcileWindow(windowId, { closed: true });
                    break;
                }
                if (attempt >= 3 || !/Tabs cannot be edited right now|No (tab|group) with id|Tabs must be in the same window/.test(error.message)) {
                    throw error;
                }
                // Chrome rejects edits during drags and when a tab disappears
                // between the snapshot and the edit. Retry with fresh state.
                await new Promise(resolve => setTimeout(resolve, 100 * (attempt + 1)));
            }
        }
    } catch (error) {
        console.error(error);
    } finally {
        work.running = false;
        const pending = work.changes;
        if (pending.tabs.size || pending.all || pending.visuals || pending.closed) {
            schedule(windowId);
        } else {
            windows.delete(windowId);
        }
    }
}

function scheduleRefresh() {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(async () => {
        try {
            await initialize();
            const openWindows = await chrome.windows.getAll({ windowTypes: ['normal'] });
            const windowIds = new Set([...mappings.keys(), ...openWindows.map(window => window.id)]);
            for (const windowId of windowIds) schedule(windowId, { all: true });
        } catch (error) {
            console.error(error);
        }
    }, 200);
}

async function setCollapsed(collapsed) {
    await initialize();
    const groups = (await chrome.tabGroups.query({})).filter(ownsGroup);
    const next = collapsed ?? groups.some(group => !group.collapsed);
    for (const windowId of new Set(groups.map(group => group.windowId))) {
        schedule(windowId, { collapsed: next });
    }
}

chrome.tabs.onCreated.addListener(tab => {
    if (needsAssignment(tab)) schedule(tab.windowId, { tabId: tab.id });
});
chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
    const membershipChanged = change.groupId !== undefined;
    const navigationChanged = change.url !== undefined || change.pinned !== undefined || change.status === 'complete';
    if ((navigationChanged || membershipChanged) && needsAssignment(tab)) {
        schedule(tab.windowId, { tabId, visuals: membershipChanged });
    } else if (membershipChanged) {
        schedule(tab.windowId, { visuals: true });
    }
});
chrome.tabs.onAttached.addListener((tabId, { newWindowId }) => schedule(newWindowId, { tabId, visuals: true }));
chrome.tabs.onDetached.addListener((tabId, { oldWindowId }) => schedule(oldWindowId, { visuals: true }));
chrome.tabs.onRemoved.addListener((tabId, { windowId, isWindowClosing }) => {
    if (!isWindowClosing) schedule(windowId, { visuals: true });
});
chrome.tabs.onReplaced.addListener(tabId => {
    chrome.tabs.get(tabId).then(tab => schedule(tab.windowId, { tabId, visuals: true })).catch(error => {
        if (!error.message.startsWith('No tab with id')) console.error(error);
    });
});
chrome.windows.onRemoved.addListener(windowId => schedule(windowId, { closed: true }));

chrome.tabGroups.onUpdated.addListener(group => {
    const expected = expectedVisuals.get(group.id);
    if (expected && sameVisuals(group, expected)) return;
    // This can be the first event after a service-worker wake.
    initialize().then(() => {
        if (ownsGroup(group)) schedule(group.windowId, { visuals: true });
    }).catch(console.error);
});
chrome.tabGroups.onRemoved.addListener(group => {
    expectedVisuals.delete(group.id);
    schedule(group.windowId, { visuals: true });
});

// A service-worker wake is not a browser startup. Only actual startup,
// installs/upgrades, and rule changes request a full scan.
chrome.runtime.onStartup.addListener(scheduleRefresh);
chrome.runtime.onInstalled.addListener(scheduleRefresh);
chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'sync' && changes.groupRules) {
        rules = compileRules(changes.groupRules.newValue);
        scheduleRefresh();
    }
});
chrome.commands.onCommand.addListener(command => {
    if (command === 'toggle-collapse') setCollapsed().catch(console.error);
});
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.updated) scheduleRefresh();
    if (!request.collapse && !request.expand) return;
    setCollapsed(Boolean(request.collapse)).then(() => sendResponse({ ok: true }), error => {
        console.error(error);
        sendResponse({ error: error.message });
    });
    return true;
});
