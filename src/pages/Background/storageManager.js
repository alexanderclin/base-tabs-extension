
export class StorageManager {
    constructor(strategy) {
        const acceptedStrategies = [chrome.storage.sync, chrome.storage.local];
        if (!acceptedStrategies.find(s => s === strategy)) {
            throw Error('StorageManager received invalid strategy');
        }

        this.storageArea = strategy;
    }

    // Storage failures (sync quota, etc.) used to fail silently: every
    // callback ignored chrome.runtime.lastError, so a set that hit the
    // sync quota looked like it worked and the data was simply gone on
    // the next read. Log failures instead of swallowing them.
    reportError = (where) => {
        const err = chrome.runtime && chrome.runtime.lastError;
        if (err) console.error(`StorageManager ${where}: ${err.message}`);
    };

    getAll = (pattern) => {
        return new Promise((resolve) => {
            this.storageArea.get(null, (data) => {
                this.reportError('getAll');
                if (!data) {
                    resolve(undefined);
                } else {
                    if (pattern) {
                        resolve(Object.entries(data).filter(([k, v]) => k.match(pattern)));
                    } else {
                        resolve(Object.entries(data));
                    }
                }

            });
        })
    };

    get = (key) => {
        return new Promise((resolve) => {
            this.storageArea.get(key, (data) => {
                this.reportError('get');
                if (!data) {
                    resolve(undefined);
                } else {
                    resolve(data[key]);
                }
            });
        })
    };

    set = (key, value) => {
        return new Promise((resolve) => {
            this.storageArea.set({ [key]: value }, () => {
                this.reportError('set');
                resolve();
            });
        });
    };

    remove = (keys) => {
        return new Promise((resolve) => {
            this.storageArea.remove(keys, () => {
                this.reportError('remove');
                resolve();
            });
        });
    };

    removePattern = (pattern) => {
        return new Promise((resolve) => {
            this.storageArea.get(null, async (data) => {
                this.reportError('removePattern:get');
                // The old version called remove() without waiting for
                // it and resolved immediately, so callers could read
                // keys that were still about to be deleted.
                const keys = Object.keys(data || {}).filter((x) => x.startsWith(pattern));
                await this.remove(keys);
                resolve();
            });
        });
    };
}

export const localStorage = new StorageManager(chrome.storage.local);
export const syncStorage = new StorageManager(chrome.storage.sync);
