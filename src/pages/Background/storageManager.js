class StorageManager {
    constructor(storageArea) {
        this.storageArea = storageArea;
    }

    request(method, value) {
        return new Promise((resolve, reject) => {
            this.storageArea[method](value, result => {
                const error = chrome.runtime.lastError;
                if (error) reject(new Error(error.message));
                else resolve(result);
            });
        });
    }

    async getAll(pattern) {
        const data = await this.request('get', null);
        return Object.entries(data).filter(([key]) => pattern.test(key));
    }

    async get(key) {
        return (await this.request('get', key))[key];
    }

    set(key, value) {
        return this.request('set', { [key]: value });
    }

    remove(keys) {
        return this.request('remove', keys);
    }
}

export const groupMappingPattern = /^window:(\d+):rule:([^:]+):groupId$/;
export const localStorage = new StorageManager(chrome.storage.local);
export const syncStorage = new StorageManager(chrome.storage.sync);
