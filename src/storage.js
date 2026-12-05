const KEY = 'block-breeze.v1';

export function createStorage(host = globalThis.window?.LanMind, local) {
  const browserStorage = () => local ?? globalThis.window?.localStorage;
  const readBrowser = () => JSON.parse(browserStorage()?.getItem(KEY) ?? 'null');
  const writeBrowser = value => {
    const storage = browserStorage();
    if (!storage) throw new Error('STORAGE_UNAVAILABLE');
    storage.setItem(KEY, JSON.stringify(value));
  };
  return {
    async read() {
      if (host?.storage) return host.storage.get(KEY);
      return readBrowser();
    },
    async write(value) {
      if (host?.storage) return host.storage.set(KEY, value);
      writeBrowser(value);
    },
    async compareAndSet(expected, value) {
      if (host?.storage?.compareAndSet) return host.storage.compareAndSet(KEY, expected, value);
      const locks = globalThis.navigator?.locks;
      const equal = current => JSON.stringify(current) === JSON.stringify(expected);
      if (host?.storage) {
        // Older hosts expose only separate reads and writes.
        if (!locks) throw new Error('STORAGE_UNAVAILABLE');
        return locks.request(KEY, async () => {
          if (!equal(await host.storage.get(KEY))) return false;
          await host.storage.set(KEY, value);
          return true;
        });
      }
      const update = () => {
        if (!equal(readBrowser())) return false;
        writeBrowser(value);
        return true;
      };
      return locks ? locks.request(KEY, update) : update();
    },
  };
}

export function gameVersion(snapshot) {
  return snapshot?.gameRevision ?? JSON.stringify(snapshot?.game ?? null);
}

export function saveProgress(storage, initial, onStatus = () => {}) {
  let base = gameVersion(initial);
  const write = async change => {
    for (let attempt = 0; attempt < 10; attempt++) {
      const latest = await storage.read();
      if (latest !== null && latest?.schemaVersion !== 1) throw new Error('STORAGE_UNAVAILABLE');
      const version = gameVersion(latest);
      const conflict = Boolean(change.game && version !== base);
      const next = {
        ...latest,
        schemaVersion: 1,
        settings: { ...latest?.settings, ...change.settings },
        best: Math.max(0, Number.isSafeInteger(latest?.best) ? latest.best : 0,
          Number.isSafeInteger(latest?.game?.score) ? latest.game.score : 0, change.best ?? 0),
      };
      if (change.game && !conflict) {
        next.game = change.game;
        next.previous = change.previous;
        next.startingBest = change.startingBest;
        next.gameRevision = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
      }
      if (!await storage.compareAndSet(latest, next)) continue;
      if (conflict) throw new Error('SAVE_CONFLICT');
      if (change.game) base = next.gameRevision;
      return next.best;
    }
    throw new Error('STORAGE_UNAVAILABLE');
  };
  return saveQueue({ write }, onStatus);
}

// Serialize host writes so a slow older save cannot overwrite the latest turn.
export function saveQueue(storage, onStatus = () => {}) {
  let pending = Promise.resolve();
  return value => {
    const snapshot = structuredClone(value);
    pending = pending.catch(() => {}).then(() => storage.write(snapshot));
    pending.then(() => onStatus(true), () => onStatus(false));
    return pending;
  };
}
