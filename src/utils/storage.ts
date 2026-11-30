import type { ChildVisit, QueuedVoiceNote, RosterChild } from '../core/types';
import { SEED_OFFLINE_QUEUE, SEED_ROSTER, SEED_VISITS } from '../core/seedData';

const KEYS = {
  VISITS: 'bolnote_visits_v1',
  QUEUE: 'bolnote_offline_queue_v1',
  ROSTER: 'bolnote_roster_v1',
  OFFLINE_MODE: 'bolnote_offline_mode_v1',
};

function safeReadJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeWriteJson<T>(key: string, value: T): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function loadVisits(): ChildVisit[] {
  return safeReadJson<ChildVisit[]>(KEYS.VISITS, SEED_VISITS);
}

export function saveVisits(visits: ChildVisit[]): void {
  safeWriteJson(KEYS.VISITS, visits);
}

export function loadOfflineQueue(): QueuedVoiceNote[] {
  return safeReadJson<QueuedVoiceNote[]>(KEYS.QUEUE, SEED_OFFLINE_QUEUE);
}

export function saveOfflineQueue(queue: QueuedVoiceNote[]): void {
  safeWriteJson(KEYS.QUEUE, queue);
}

export function loadRoster(): RosterChild[] {
  return safeReadJson<RosterChild[]>(KEYS.ROSTER, SEED_ROSTER);
}

export function loadOfflineMode(): boolean {
  return safeReadJson<boolean>(KEYS.OFFLINE_MODE, false);
}

export function saveOfflineMode(isOffline: boolean): void {
  safeWriteJson(KEYS.OFFLINE_MODE, isOffline);
}

export function extractBase64FromDataUrl(dataUrl: string): {
  base64: string;
  mimeType: string;
} {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (match) {
    return { mimeType: match[1], base64: match[2] };
  }
  return { mimeType: 'audio/webm', base64: dataUrl };
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to encode audio clip'));
      }
    };
    reader.onerror = () => reject(new Error('Audio file read failed'));
    reader.readAsDataURL(blob);
  });
}
