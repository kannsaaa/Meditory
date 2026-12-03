/**
 * Zero-Dependency Native IndexedDB Client for Meditory Offline Storage
 */

const DB_NAME = 'Meditory_Offline_v1';
const DB_VERSION = 2;

export const STORES = {
  INVENTORY: 'inventory_cache',
  OFFLINE_QUEUE: 'offline_queue',
  METADATA: 'metadata',
} as const;

let dbPromise: Promise<IDBDatabase> | null = null;

export function getDB(): Promise<IDBDatabase> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('IndexedDB is only available in browser environments.'));
  }

  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const request = window.indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;

      // 1. Shelf inventory cache scoped by [facilityId, drugId]
      if (db.objectStoreNames.contains(STORES.INVENTORY)) {
        db.deleteObjectStore(STORES.INVENTORY);
      }
      const invStore = db.createObjectStore(STORES.INVENTORY, { keyPath: ['facilityId', 'drugId'] });
      invStore.createIndex('facilityId', 'facilityId', { unique: false });

      // 2. Offline queued actions (keyPath: clientActionId)
      if (!db.objectStoreNames.contains(STORES.OFFLINE_QUEUE)) {
        const queueStore = db.createObjectStore(STORES.OFFLINE_QUEUE, { keyPath: 'clientActionId' });
        queueStore.createIndex('timestamp', 'timestamp', { unique: false });
      }

      // 3. Metadata store (keyPath: key)
      if (!db.objectStoreNames.contains(STORES.METADATA)) {
        db.createObjectStore(STORES.METADATA, { keyPath: 'key' });
      }
    };

    request.onsuccess = () => {
      resolve(request.result);
    };

    request.onerror = () => {
      reject(request.error);
    };
  });

  return dbPromise;
}

export async function putRecord<T>(storeName: string, value: T): Promise<void> {
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const req = store.put(value);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

export async function getRecord<T>(storeName: string, key: IDBValidKey): Promise<T | null> {
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const req = store.get(key);
    req.onsuccess = () => resolve((req.result as T) || null);
    req.onerror = () => reject(req.error);
  });
}

export async function getAllRecords<T>(storeName: string): Promise<T[]> {
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const req = store.getAll();
    req.onsuccess = () => resolve((req.result as T[]) || []);
    req.onerror = () => reject(req.error);
  });
}

export async function deleteRecord(storeName: string, key: IDBValidKey): Promise<void> {
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const req = store.delete(key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

export async function getRecordsByIndex<T>(
  storeName: string,
  indexName: string,
  query: IDBValidKey
): Promise<T[]> {
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const index = store.index(indexName);
    const req = index.getAll(query);
    req.onsuccess = () => resolve((req.result as T[]) || []);
    req.onerror = () => reject(req.error);
  });
}

export async function clearRecords(storeName: string): Promise<void> {
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const req = store.clear();
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

/**
 * Clears cached clinic inventory, offline action queue, and directory cache on logout or clinic switch.
 */
export async function clearAllOfflineStores(): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    await clearRecords(STORES.INVENTORY);
    await clearRecords(STORES.OFFLINE_QUEUE);
    await deleteRecord(STORES.METADATA, 'nearby_clinics_cache');
  } catch {
    // ignore cleanup failures
  }
}
