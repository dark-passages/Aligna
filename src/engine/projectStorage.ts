import { WorkspaceProject } from '../types/model';

const DB_NAME = 'aligna_workspace_db';
const DB_VERSION = 1;
const STORE_NAME = 'projects';
const LEGACY_LOCAL_STORAGE_KEY = 'typeflow_studio_projects_v1';

function sortByUpdatedDesc(list: WorkspaceProject[]): WorkspaceProject[] {
  return [...list].sort((a, b) => {
    const ta = Date.parse(a.updatedAt || '') || 0;
    const tb = Date.parse(b.updatedAt || '') || 0;
    return tb - ta;
  });
}

function loadLegacyLocalStorage(): WorkspaceProject[] {
  try {
    const raw = localStorage.getItem(LEGACY_LOCAL_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this browser context.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB.'));
  });
}

function putProjectRecord(db: IDBDatabase, project: WorkspaceProject): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(project);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to write project to IndexedDB.'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB write transaction aborted.'));
  });
}

export async function loadSavedProjectsFromDb(): Promise<WorkspaceProject[]> {
  try {
    // Request best-effort -> persistent storage where supported to guard against auto-eviction
    if (navigator.storage?.persist) {
      navigator.storage.persist().catch(() => undefined);
    }

    const db = await openDatabase();
    const existing = await new Promise<WorkspaceProject[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
      req.onerror = () => reject(req.error || new Error('Failed to read IndexedDB projects.'));
    });

    // Automatically migrate legacy localStorage workspaces once into IndexedDB
    const legacy = loadLegacyLocalStorage();
    if (legacy.length > 0) {
      const existingIds = new Set(existing.map((p) => p.id));
      const toMigrate = legacy.filter((p) => p && typeof p.id === 'string' && !existingIds.has(p.id));
      for (const proj of toMigrate) {
        await putProjectRecord(db, proj);
        existing.push(proj);
      }
      try {
        localStorage.removeItem(LEGACY_LOCAL_STORAGE_KEY);
      } catch {
        // Ignore cleanup failure
      }
    }

    db.close();
    return sortByUpdatedDesc(existing);
  } catch {
    // Graceful fallback if IndexedDB is blocked (e.g. restricted sandbox)
    return sortByUpdatedDesc(loadLegacyLocalStorage());
  }
}

export async function saveProjectToDb(project: WorkspaceProject): Promise<void> {
  try {
    const db = await openDatabase();
    await putProjectRecord(db, project);
    db.close();
  } catch (err) {
    // Attempt legacy fallback only if small enough; rethrow if quota fails
    try {
      const legacy = loadLegacyLocalStorage();
      const idx = legacy.findIndex((p) => p.id === project.id);
      const next = idx >= 0 ? legacy.map((p, i) => (i === idx ? project : p)) : [project, ...legacy];
      localStorage.setItem(LEGACY_LOCAL_STORAGE_KEY, JSON.stringify(next));
    } catch {
      throw err instanceof Error ? err : new Error('Failed to persist workspace to browser storage.');
    }
  }
}

export async function deleteProjectFromDb(projectId: string): Promise<void> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(projectId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to delete project from IndexedDB.'));
    });
    db.close();
  } catch {
    try {
      const legacy = loadLegacyLocalStorage().filter((p) => p.id !== projectId);
      localStorage.setItem(LEGACY_LOCAL_STORAGE_KEY, JSON.stringify(legacy));
    } catch {
      // Ignore
    }
  }
}

export interface BrowserStorageEstimate {
  usedBytes: number;
  quotaBytes: number;
}

export async function getBrowserStorageEstimate(): Promise<BrowserStorageEstimate | null> {
  try {
    if (!navigator.storage?.estimate) return null;
    const est = await navigator.storage.estimate();
    if (typeof est.usage === 'number' && typeof est.quota === 'number' && est.quota > 0) {
      return { usedBytes: est.usage, quotaBytes: est.quota };
    }
    return null;
  } catch {
    return null;
  }
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}
