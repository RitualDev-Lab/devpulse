/**
 * Creates a uniform async storage bridge over react-native-mmkv, AsyncStorage, or in-memory Map.
 */
export function createStorageBridge(storage) {
  if (!storage) {
    const mem = new Map();
    return {
      backend: "memory",
      async getItem(k) {
        return mem.has(k) ? mem.get(k) : null;
      },
      async setItem(k, v) {
        mem.set(k, String(v));
      },
    };
  }

  // MMKV sync interface (getString / set)
  if (typeof storage.getString === "function" && typeof storage.set === "function") {
    return {
      backend: "mmkv",
      async getItem(k) {
        const val = storage.getString(k);
        return val === undefined ? null : val;
      },
      async setItem(k, v) {
        storage.set(k, String(v));
      },
    };
  }

  // AsyncStorage interface (getItem / setItem)
  if (typeof storage.getItem === "function" && typeof storage.setItem === "function") {
    return {
      backend: "async_storage",
      async getItem(k) {
        return storage.getItem(k);
      },
      async setItem(k, v) {
        await storage.setItem(k, String(v));
      },
    };
  }

  throw new Error("Unsupported React Native storage adapter: pass MMKV or AsyncStorage");
}

export class OfflineEnvelopeQueue {
  constructor(options = {}) {
    this.storage = createStorageBridge(options.storage);
    this.storageKey = options.storageKey || "@devpulse/offline_queue_v1";
    this.maxSize = Math.max(1, Math.min(200, options.maxSize || 50));
  }

  async load() {
    try {
      const raw = await this.storage.getItem(this.storageKey);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  async save(items) {
    const bounded = items.slice(-this.maxSize);
    await this.storage.setItem(this.storageKey, JSON.stringify(bounded));
    return bounded.length;
  }

  async enqueue(item) {
    const items = await this.load();
    items.push({ ...item, queuedAt: new Date().toISOString() });
    return this.save(items);
  }

  async flush(sender) {
    const items = await this.load();
    if (items.length === 0) return { flushed: 0, remaining: 0 };

    const remaining = [];
    let flushed = 0;
    for (let i = 0; i < items.length; i++) {
      try {
        const ok = await sender(items[i]);
        if (ok) {
          flushed++;
        } else {
          remaining.push(...items.slice(i));
          break;
        }
      } catch {
        remaining.push(...items.slice(i));
        break;
      }
    }
    await this.save(remaining);
    return { flushed, remaining: remaining.length };
  }
}
