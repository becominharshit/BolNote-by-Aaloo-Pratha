import type { ChildVisit, QueuedVoiceNote, RosterChild, SupportedLangCode } from '../core/types';
import { SEED_OFFLINE_QUEUE, SEED_ROSTER, SEED_VISITS } from '../core/seedData';

const KEYS = {
  VISITS: 'bolnote_visits_v1',
  QUEUE: 'bolnote_offline_queue_v1',
  ROSTER: 'bolnote_roster_v1',
  OFFLINE_MODE: 'bolnote_offline_mode_v1',
  LANGUAGE: 'bolnote_lang_v1',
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

const VALID_LANGS: SupportedLangCode[] = ['hi-IN', 'mr-IN', 'ta-IN', 'or-IN'];

export function loadLanguage(): SupportedLangCode {
  const saved = safeReadJson<string>(KEYS.LANGUAGE, 'hi-IN');
  return VALID_LANGS.includes(saved as SupportedLangCode) ? (saved as SupportedLangCode) : 'hi-IN';
}

export function saveLanguage(lang: SupportedLangCode): void {
  safeWriteJson(KEYS.LANGUAGE, lang);
}

export function extractBase64FromDataUrl(dataUrl: string): {
  base64: string;
  mimeType: string;
} {
  // Data URLs may carry MIME parameters, e.g. "data:audio/webm;codecs=opus;base64,...."
  // (Chrome/Edge/Android MediaRecorder). Split on the first comma instead of assuming
  // the header is exactly "<type>;base64".
  const commaIdx = dataUrl.indexOf(',');
  if (dataUrl.startsWith('data:') && commaIdx !== -1) {
    const header = dataUrl.slice('data:'.length, commaIdx);
    const mimeType = header.split(';')[0].trim() || 'audio/webm';
    return { mimeType, base64: dataUrl.slice(commaIdx + 1) };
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
