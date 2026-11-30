const DB_NAME = 'bolnote_offline_audio_v1';
const DB_VERSION = 1;
const STORE_NAME = 'audio_clips';

interface AudioClipRecord {
  id: string;
  audioDataUrl: string;
  updatedAt: string;
}

function getIndexedDbFactory(): IDBFactory | null {
  try {
    if (typeof globalThis !== 'undefined' && 'indexedDB' in globalThis && globalThis.indexedDB) {
      return globalThis.indexedDB;
    }
  } catch {
    // Access to indexedDB can throw in restricted browser contexts.
  }
  return null;
}

function openAudioDb(): Promise<IDBDatabase | null> {
  const factory = getIndexedDbFactory();
  if (!factory) return Promise.resolve(null);

  return new Promise((resolve) => {
    try {
      const request = factory.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveQueueAudio(id: string, audioDataUrl: string): Promise<boolean> {
  if (!id || !audioDataUrl) return false;
  const db = await openAudioDb();
  if (!db) return false;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const record: AudioClipRecord = {
        id,
        audioDataUrl,
        updatedAt: new Date().toISOString(),
      };
      store.put(record);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
      tx.onabort = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

export async function loadQueueAudio(id: string): Promise<string | undefined> {
  if (!id) return undefined;
  const db = await openAudioDb();
  if (!db) return undefined;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const request = store.get(id);
      request.onsuccess = () => {
        const record = request.result as AudioClipRecord | undefined;
        resolve(typeof record?.audioDataUrl === 'string' ? record.audioDataUrl : undefined);
      };
      request.onerror = () => resolve(undefined);
      tx.oncomplete = () => db.close();
      tx.onerror = () => db.close();
      tx.onabort = () => db.close();
    } catch {
      db.close();
      resolve(undefined);
    }
  });
}

export async function loadQueueAudioMap(ids: string[]): Promise<Record<string, string>> {
  const uniqueIds = Array.from(new Set(ids.filter(Boolean)));
  if (uniqueIds.length === 0) return {};

  const db = await openAudioDb();
  if (!db) return {};

  return new Promise((resolve) => {
    const result: Record<string, string> = {};
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);

      for (const id of uniqueIds) {
        const req = store.get(id);
        req.onsuccess = () => {
          const record = req.result as AudioClipRecord | undefined;
          if (typeof record?.audioDataUrl === 'string') {
            result[id] = record.audioDataUrl;
          }
        };
      }

      tx.oncomplete = () => {
        db.close();
        resolve(result);
      };
      tx.onerror = () => {
        db.close();
        resolve(result);
      };
      tx.onabort = () => {
        db.close();
        resolve(result);
      };
    } catch {
      db.close();
      resolve(result);
    }
  });
}

export async function deleteQueueAudio(id: string): Promise<void> {
  if (!id) return;
  const db = await openAudioDb();
  if (!db) return;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.delete(id);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
      tx.onabort = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}
