const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

const worker = readFileSync(path.join(__dirname, '../src/pages/Background/index.js'), 'utf8').replace(/^import.*\n/, '');
const mappingPattern = /^window:(\d+):rule:([^:]+):groupId$/;
const rules = [
    { id: 0, key: 0, pattern: 'source.test', name: 'Source', color: 'blue' },
    { id: 1, key: 1, pattern: 'target.test /literal+a[1]*', name: 'Target', color: 'green' },
];

function event() {
    let listener;
    return {
        addListener(fn) { listener = fn; },
        dispatch(...args) { listener(...args); },
    };
}

function fixture(initialTabs, initialGroups, entries, storedRules = rules) {
    const tabs = new Map(initialTabs.map(tab => [tab.id, { windowId: 1, ...tab }]));
    const groups = new Map(initialGroups.map(group => [group.id, { windowId: 1, ...group }]));
    const storage = new Map(entries);
    const calls = { group: [], ungroup: [], update: [], move: [], syncReads: 0 };
    let nextGroup = 100;
    let failNextMove = false;
    const timers = new Map();
    let nextTimer = 0;
    const chrome = {
        tabs: {
            onCreated: event(),
            onUpdated: event(),
            onAttached: event(),
            onDetached: event(),
            onRemoved: event(),
            onReplaced: event(),
            async query({ windowId }) { return [...tabs.values()].filter(tab => tab.windowId === windowId).map(tab => ({ ...tab })); },
            async group({ tabIds, groupId, createProperties }) {
                if (groupId === undefined) {
                    // A new group starts at the end of the first tab's
                    // original group, or at the tab itself if it is ungrouped.
                    const firstTab = tabs.get(tabIds[0]);
                    const strip = [...tabs.values()].filter(tab => tab.windowId === firstTab.windowId)
                        .sort((a, b) => a.index - b.index);
                    const endOfSource = firstTab.groupId === -1
                        ? firstTab.index
                        : strip.findLastIndex(tab => tab.groupId === firstTab.groupId);
                    const selected = new Set(tabIds);
                    const destination = strip.slice(0, endOfSource + 1).filter(tab => !selected.has(tab.id)).length;
                    const remaining = strip.filter(tab => !selected.has(tab.id));
                    remaining.splice(destination, 0, ...tabIds.map(id => tabs.get(id)));
                    remaining.forEach((tab, index) => { tab.index = index; });
                    groupId = nextGroup++;
                    groups.set(groupId, { id: groupId, windowId: createProperties.windowId, collapsed: false });
                }
                calls.group.push({ tabIds: [...tabIds], groupId });
                for (const id of tabIds) tabs.get(id).groupId = groupId;
                return groupId;
            },
            async ungroup(ids) {
                calls.ungroup.push([...ids]);
                for (const id of ids) {
                    const tab = tabs.get(id);
                    const strip = [...tabs.values()].filter(other => other.windowId === tab.windowId)
                        .sort((a, b) => a.index - b.index);
                    const last = strip.findLastIndex(other => other.groupId === tab.groupId);
                    strip.splice(tab.index, 1);
                    strip.splice(last, 0, tab);
                    strip.forEach((other, index) => { other.index = index; });
                    tab.groupId = -1;
                    chrome.tabs.onUpdated.dispatch(id, { groupId: -1 }, { ...tab });
                }
            },
        },
        tabGroups: {
            TAB_GROUP_ID_NONE: -1,
            onUpdated: event(),
            onRemoved: event(),
            async query({ windowId }) {
                return [...groups.values()].filter(group => windowId === undefined || group.windowId === windowId);
            },
            async update(id, values) {
                calls.update.push(id);
                Object.assign(groups.get(id), values);
                chrome.tabGroups.onUpdated.dispatch({ ...groups.get(id) });
            },
            async move(id, { index }) {
                if (failNextMove) {
                    failNextMove = false;
                    throw new Error('Tabs cannot be edited right now (user may be dragging a tab).');
                }
                calls.move.push({ id, index });
                const strip = [...tabs.values()].sort((a, b) => a.index - b.index);
                const moved = strip.filter(tab => tab.groupId === id);
                const remaining = strip.filter(tab => tab.groupId !== id);
                remaining.splice(index, 0, ...moved);
                remaining.forEach((tab, position) => { tab.index = position; });
            },
        },
        windows: { onRemoved: event(), async getAll() { return [{ id: 1 }, { id: 2 }]; } },
        runtime: { onStartup: event(), onInstalled: event(), onMessage: event() },
        storage: { onChanged: event() },
        commands: { onCommand: event() },
    };
    const context = {
        chrome,
        console: { error(error) { throw error; } },
        groupMappingPattern: mappingPattern,
        localStorage: {
            async getAll() { return [...storage.entries()]; },
            async set(key, id) { storage.set(key, id); },
            async remove(keys) { for (const key of keys) storage.delete(key); },
        },
        syncStorage: { async get() { calls.syncReads++; return storedRules; } },
        setTimeout(fn, delay) { const id = nextTimer++; timers.set(id, { fn, delay }); return id + 1; },
        clearTimeout(id) { timers.delete(id - 1); },
    };
    runInNewContext(worker, context);
    return {
        calls, tabs, groups, storage, chrome,
        failMove() { failNextMove = true; },
        async flush() {
            for (let pass = 0; pass < 20; pass++) {
                await new Promise(resolve => setImmediate(resolve));
                if (!timers.size) return;
                const [id, { fn }] = [...timers].sort((a, b) => a[1].delay - b[1].delay)[0];
                timers.delete(id);
                fn();
            }
            assert.fail('Background updates did not settle');
        },
        changeTab(tabId, update) {
            const tab = tabs.get(tabId);
            Object.assign(tab, update);
            chrome.tabs.onUpdated.dispatch(tabId, update, { ...tab });
        },
    };
}

test('an inherited group stays in place until commit and new tabs move together directly to their destination', async () => {
    const state = fixture([
        { id: 1, index: 0, url: 'https://source.test', groupId: 10 },
        { id: 2, index: 1, url: 'about:blank', groupId: 10 },
        { id: 3, index: 2, url: 'about:blank', groupId: 10 },
        { id: 4, index: 3, url: 'https://target.test', groupId: 11 },
    ], [
        { id: 10, title: 'Source (3)', color: 'blue', collapsed: true },
        { id: 11, title: 'Target (1)', color: 'green', collapsed: true },
    ], [['window:1:rule:0:groupId', 10], ['window:1:rule:1:groupId', 11]]);
    state.changeTab(2, { pendingUrl: 'https://target.test/slow', status: 'complete' });
    await state.flush();
    assert.deepEqual(state.calls.group, []);
    assert.deepEqual(state.calls.ungroup, []);

    state.changeTab(2, { url: 'https://target.test/new', pendingUrl: undefined });
    state.changeTab(3, { url: 'https://source.test/literal+a[1]extra' });
    // The first matching rule wins for tab 3, even though the target literal also matches.
    state.changeTab(3, { url: 'https://other.test/literal+a[1]extra' });
    await state.flush();
    assert.deepEqual(state.calls.group, [{ tabIds: [2, 3], groupId: 11 }]);
    assert.deepEqual(state.calls.ungroup, []);
    assert.equal(state.groups.get(10).title, 'Source (1)');
    assert.equal(state.groups.get(11).title, 'Target (3)');
    assert.deepEqual(state.calls.update, [10, 11]);
    assert.deepEqual(state.calls.move, []);
    assert.equal(state.calls.syncReads, 1);
});

test('a new destination group moves into rule order without moving intervening groups', async () => {
    const state = fixture([
        { id: 1, index: 0, url: 'https://pinned.test', groupId: -1, pinned: true },
        { id: 2, index: 1, url: 'https://source.test', groupId: 10 },
        { id: 3, index: 2, url: 'about:blank', groupId: 10 },
        { id: 4, index: 3, url: 'https://source.test/another', groupId: 10 },
        { id: 5, index: 4, url: 'https://chat.test', groupId: 11 },
        { id: 6, index: 5, url: 'https://docs.test', groupId: 12 },
        { id: 7, index: 6, url: 'https://unmatched.test', groupId: -1 },
    ], [
        { id: 10, title: 'Source', color: 'blue', collapsed: false },
        { id: 11, title: 'Chat', color: 'cyan', collapsed: false },
        { id: 12, title: 'Docs', color: 'red', collapsed: false },
    ], [['window:1:rule:0:groupId', 10], ['window:1:rule:2:groupId', 11], ['window:1:rule:3:groupId', 12]], [
        rules[0],
        { id: 2, key: 1, pattern: 'chat.test', name: 'Chat', color: 'cyan' },
        { id: 3, key: 2, pattern: 'docs.test', name: 'Docs', color: 'red' },
        { ...rules[1], key: 3 },
    ]);

    state.failMove();
    state.changeTab(3, { url: 'https://target.test/new' });
    await state.flush();

    assert.deepEqual(state.calls.group, [{ tabIds: [3], groupId: 100 }]);
    assert.deepEqual(state.calls.ungroup, [[3]]);
    assert.deepEqual(state.calls.move, [{ id: 100, index: 5 }]);
    assert.equal(state.storage.get('window:1:rule:1:groupId'), 100);
    assert.equal(state.groups.get(100).title, 'Target');
    assert.deepEqual([...state.tabs.values()].sort((a, b) => a.index - b.index).map(tab => tab.id), [1, 2, 4, 5, 6, 3, 7]);
});

test('a link that redirects after leaving the opener never creates the old destination', async () => {
    const state = fixture([
        { id: 1, index: 0, url: 'https://source.test', groupId: 10 },
        { id: 2, index: 1, url: 'about:blank', groupId: 10 },
    ], [{ id: 10, title: 'Source', color: 'blue', collapsed: false }], [
        ['window:1:rule:0:groupId', 10],
    ]);
    const ungroup = state.chrome.tabs.ungroup;
    state.chrome.tabs.ungroup = async ids => {
        await ungroup(ids);
        state.changeTab(2, { url: 'https://source.test/redirected' });
    };
    state.changeTab(2, { url: 'https://target.test/link' });
    await state.flush();
    assert.deepEqual(state.calls.ungroup, [[2]]);
    assert.deepEqual(state.calls.group, [{ tabIds: [2], groupId: 10 }]);
    assert.equal(state.groups.size, 1);
});

test('edits reconcile every window and group placement retries from a fresh snapshot', async () => {
    const state = fixture([
        { id: 1, index: 0, url: 'https://source.test', groupId: 10 },
        { id: 2, index: 1, url: 'https://target.test', groupId: 11 },
        { id: 3, windowId: 2, index: 0, url: 'https://source.test', groupId: 12 },
    ], [
        { id: 10, title: 'Source', color: 'blue', collapsed: false },
        { id: 11, title: 'Target', color: 'green', collapsed: false },
        { id: 12, windowId: 2, title: 'Source', color: 'blue', collapsed: false },
    ], [['window:1:rule:0:groupId', 10], ['window:1:rule:1:groupId', 11], ['window:2:rule:0:groupId', 12]]);
    state.failMove();
    state.chrome.storage.onChanged.dispatch({ groupRules: { newValue: [
        { ...rules[1], key: 0 },
        { ...rules[0], key: 1, name: 'Renamed' },
    ] } }, 'sync');
    await state.flush();
    assert.deepEqual(state.calls.move, [{ id: 11, index: 0 }]);
    assert.equal(state.groups.get(10).title, 'Renamed');
    assert.equal(state.groups.get(12).title, 'Renamed');
    assert.deepEqual(state.calls.group, []);

    state.chrome.storage.onChanged.dispatch({ groupRules: { newValue: [rules[1]] } }, 'sync');
    await state.flush();
    assert.equal(state.tabs.get(1).groupId, -1);
    assert.equal(state.tabs.get(3).groupId, -1);
    assert.equal(state.tabs.get(2).groupId, 11);
});

test('closing a window clears its mappings without disturbing another window', async () => {
    const state = fixture([], [], [['window:1:rule:0:groupId', 10], ['window:2:rule:0:groupId', 11]]);
    state.chrome.windows.onRemoved.dispatch(1);
    await state.flush();
    assert.deepEqual([...state.storage.entries()], [['window:2:rule:0:groupId', 11]]);
});
