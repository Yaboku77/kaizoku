export * from 'firebase/auth';

const STORAGE_AVAILABLE_KEY = '__sak';

export interface MinimalAsyncStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

/**
 * Provides Firebase Auth persistence backed by disk AsyncStorage in Node/Electron,
 * matching @firebase/auth's React Native persistence contract.
 */
export function getReactNativePersistence(storage: MinimalAsyncStorage) {
  const PersistenceImpl = class {
    static type = 'LOCAL' as const;
    type = 'LOCAL' as const;

    async _isAvailable(): Promise<boolean> {
      try {
        if (!storage) return false;
        await storage.setItem(STORAGE_AVAILABLE_KEY, '1');
        await storage.removeItem(STORAGE_AVAILABLE_KEY);
        return true;
      } catch {
        return false;
      }
    }

    _set(key: string, value: unknown): Promise<void> {
      return storage.setItem(key, JSON.stringify(value));
    }

    async _get<T = unknown>(key: string): Promise<T | null> {
      const json = await storage.getItem(key);
      return json ? (JSON.parse(json) as T) : null;
    }

    _remove(key: string): Promise<void> {
      return storage.removeItem(key);
    }

    _addListener(): void {}

    _removeListener(): void {}
  };

  return PersistenceImpl;
}
