import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let storageFilePath =
  process.env.KAIZOKU_STORAGE_FILE ||
  path.join(os.homedir(), '.kaizoku-desktop', 'storage.json');

let cache: Record<string, string> | null = null;
let writeQueue: Promise<void> = Promise.resolve();

function ensureLoaded(): Record<string, string> {
  if (cache) return cache;
  try {
    if (fs.existsSync(storageFilePath)) {
      const raw = fs.readFileSync(storageFilePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const cleaned: Record<string, string> = {};
        for (const [k, v] of Object.entries(parsed)) {
          if (typeof v === 'string') cleaned[k] = v;
        }
        cache = cleaned;
        return cache;
      }
    }
  } catch {
    // Corrupted or unreadable storage falls back cleanly to empty object
  }
  cache = {};
  return cache;
}

function enqueueFlush(): Promise<void> {
  const snapshot = JSON.stringify(ensureLoaded(), null, 2);
  const targetPath = storageFilePath;
  writeQueue = writeQueue
    .catch(() => {})
    .then(async () => {
      const dir = path.dirname(targetPath);
      await fs.promises.mkdir(dir, { recursive: true });
      const tmpPath = `${targetPath}.${process.pid}.tmp`;
      await fs.promises.writeFile(tmpPath, snapshot, 'utf8');
      await fs.promises.rename(tmpPath, targetPath);
    });
  return writeQueue;
}

/**
 * Configure storage location during Electron startup before Auth/Bridge reads occur.
 */
export function setStorageFilePath(nextPath: string): void {
  if (!nextPath || nextPath === storageFilePath) return;
  storageFilePath = nextPath;
  cache = null;
}

export function getStorageFilePath(): string {
  return storageFilePath;
}

export async function flushStorage(): Promise<void> {
  await writeQueue.catch(() => {});
}

export const AsyncStorage = {
  async getItem(key: string): Promise<string | null> {
    const store = ensureLoaded();
    return Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null;
  },

  async setItem(key: string, value: string): Promise<void> {
    const store = ensureLoaded();
    store[String(key)] = String(value);
    await enqueueFlush();
  },

  async removeItem(key: string): Promise<void> {
    const store = ensureLoaded();
    if (Object.prototype.hasOwnProperty.call(store, key)) {
      delete store[key];
      await enqueueFlush();
    }
  },

  async clear(): Promise<void> {
    cache = {};
    await enqueueFlush();
  },

  async getAllKeys(): Promise<string[]> {
    return Object.keys(ensureLoaded());
  },
};

export default AsyncStorage;
