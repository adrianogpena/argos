const DB_NAME = 'argos';
const STORE = 'kv';

let opened: Promise<IDBDatabase> | null = null;

const open = (): Promise<IDBDatabase> => {
  opened ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      opened = null;
      reject(req.error);
    };
  });
  return opened;
};

const run = async <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
  const db = await open();
  return new Promise((resolve, reject) => {
    const req = fn(db.transaction(STORE, mode).objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
};

export const kvGet = async <T>(key: string): Promise<T | undefined> =>
  (await run('readonly', (s) => s.get(key))) as T | undefined;
export const kvSet = async (key: string, value: unknown): Promise<void> => {
  await run('readwrite', (s) => s.put(value, key));
};
export const kvDel = async (key: string): Promise<void> => {
  await run('readwrite', (s) => s.delete(key));
};
export const kvKeys = async (prefix: string): Promise<string[]> =>
  ((await run('readonly', (s) => s.getAllKeys())) as IDBValidKey[]).filter(
    (k): k is string => typeof k === 'string' && k.startsWith(prefix),
  );
