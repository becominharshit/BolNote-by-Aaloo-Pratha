import {
  getLanguageOption,
  isSupportedLanguageId,
  type ChildVisit,
  type ChildVisitDraft,
  type GuardrailIssue,
  type QueuedVoiceNote,
  type ReadbackMode,
  type RosterChild,
  type SupportedLangCode,
  type SupportedLanguageId,
} from '../core/types';
import { SEED_OFFLINE_QUEUE, SEED_ROSTER, SEED_VISITS } from '../core/seedData';

export const STORAGE_KEYS = {
  VISITS: 'bolnote_visits_v1',
  QUEUE: 'bolnote_offline_queue_v1',
  ROSTER: 'bolnote_roster_v1',
  OFFLINE_MODE: 'bolnote_offline_mode_v1',
  LANGUAGE: 'bolnote_lang_v1',
  FORM_OUTPUT_LANGUAGE: 'bolnote_form_output_lang_v1',
  READBACK_MODE: 'bolnote_readback_mode_v1',
  CUSTOM_VOCAB: 'bolnote_custom_vocab_v1',
} as const;

const KEYS = STORAGE_KEYS;

export type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

export type StorageWriteError = 'QUOTA_EXCEEDED' | 'STORAGE_ERROR';

export interface StorageWriteResult {
  ok: boolean;
  error?: StorageWriteError;
}

export type OfflineQueueStatus = QueuedVoiceNote['status'] | 'extracted';

export interface OfflineQueueItem extends Omit<QueuedVoiceNote, 'status'> {
  status: OfflineQueueStatus;
  /** True when the audio clip is stored in IndexedDB (even with inline base64 stripped). */
  hasAudio?: boolean;
}

function getDefaultStorage(): StorageLike | undefined {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis) {
      return (globalThis as unknown as { localStorage?: StorageLike }).localStorage;
    }
  } catch {
    // Restricted storage access
  }
  return undefined;
}

function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const record = err as { name?: unknown; code?: unknown };
  return (
    record.name === 'QuotaExceededError' ||
    record.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    record.code === 22 ||
    record.code === 1014
  );
}

function safeReadJson<T>(key: string, fallback: T, storage?: StorageLike): T {
  try {
    const target = storage ?? getDefaultStorage();
    if (!target) return fallback;
    const raw = target.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function safeWriteJson<T>(
  key: string,
  value: T,
  storage?: StorageLike
): StorageWriteResult {
  try {
    const target = storage ?? getDefaultStorage();
    if (!target) {
      return { ok: false, error: 'STORAGE_ERROR' };
    }
    target.setItem(key, JSON.stringify(value));
    return { ok: true };
  } catch (err: unknown) {
    return {
      ok: false,
      error: isQuotaExceededError(err) ? 'QUOTA_EXCEEDED' : 'STORAGE_ERROR',
    };
  }
}

export function stripAudioFromVisit(visit: ChildVisit): ChildVisit {
  if (!('sourceAudioDataUrl' in visit) || visit.sourceAudioDataUrl === undefined) {
    return visit;
  }
  const { sourceAudioDataUrl: _omitted, ...cleanVisit } = visit;
  return cleanVisit;
}

export function createConfirmedVisit(
  draft: ChildVisitDraft,
  guardrails: GuardrailIssue[],
  confirmedAt = new Date().toISOString()
): ChildVisit {
  const { sourceAudioDataUrl: _omitted, ...cleanDraft } = draft;
  return {
    ...cleanDraft,
    confirmedAt,
    guardrailNotes: guardrails.map((g) => g.message_en),
  };
}

export function stripAudioFromQueueItem(item: OfflineQueueItem): OfflineQueueItem {
  const hasAudio = Boolean(item.hasAudio || item.audioDataUrl);
  const { audioDataUrl: _omitted, ...rest } = item;
  return hasAudio ? { ...rest, hasAudio: true } : rest;
}

export function markQueueItemExtracted(
  queue: OfflineQueueItem[],
  id: string
): OfflineQueueItem[] {
  return queue.map((q) =>
    q.id === id ? { ...q, status: 'extracted', errorMessage: undefined } : q
  );
}

export function restoreQueueItemFromDiscardedDraft(
  queue: OfflineQueueItem[],
  sourceQueueId?: string
): OfflineQueueItem[] {
  if (!sourceQueueId) return queue;
  return queue.map((q) =>
    q.id === sourceQueueId ? { ...q, status: 'queued', errorMessage: undefined } : q
  );
}

export function removeQueueItemById(
  queue: OfflineQueueItem[],
  id: string
): OfflineQueueItem[] {
  return queue.filter((q) => q.id !== id);
}

export function loadVisits(storage?: StorageLike): ChildVisit[] {
  return safeReadJson<ChildVisit[]>(KEYS.VISITS, SEED_VISITS, storage);
}

export function saveVisits(visits: ChildVisit[], storage?: StorageLike): StorageWriteResult {
  return safeWriteJson(KEYS.VISITS, visits.map(stripAudioFromVisit), storage);
}

export function loadOfflineQueue(storage?: StorageLike): OfflineQueueItem[] {
  const items = safeReadJson<OfflineQueueItem[]>(KEYS.QUEUE, SEED_OFFLINE_QUEUE, storage);
  return items.map((item) => ({
    ...item,
    status: item.status === 'syncing' ? 'queued' : item.status,
    hasAudio: Boolean(item.hasAudio || item.audioDataUrl),
  }));
}

export function saveOfflineQueue(
  queue: OfflineQueueItem[],
  storage?: StorageLike
): StorageWriteResult {
  return safeWriteJson(KEYS.QUEUE, queue.map(stripAudioFromQueueItem), storage);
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

export function loadLanguage(): SupportedLangCode {
  const saved = safeReadJson<string>(KEYS.LANGUAGE, 'hi-IN');
  return getLanguageOption(saved).speechLocale;
}

export function saveLanguage(lang: SupportedLangCode | SupportedLanguageId): void {
  safeWriteJson(KEYS.LANGUAGE, getLanguageOption(lang).speechLocale);
}

export function loadFormOutputLanguage(): SupportedLanguageId {
  const saved = safeReadJson<string>(KEYS.FORM_OUTPUT_LANGUAGE, 'en');
  return isSupportedLanguageId(saved) ? saved : 'en';
}

export function saveFormOutputLanguage(lang: SupportedLanguageId): void {
  safeWriteJson(KEYS.FORM_OUTPUT_LANGUAGE, lang);
}

export function loadReadbackMode(): ReadbackMode {
  const saved = safeReadJson<string>(KEYS.READBACK_MODE, 'match_spoken');
  if (saved === 'match_spoken') return 'match_spoken';
  return isSupportedLanguageId(saved) ? saved : 'match_spoken';
}

export function saveReadbackMode(mode: ReadbackMode): void {
  safeWriteJson(KEYS.READBACK_MODE, mode);
}

export function loadCustomVocabulary(): string[] {
  const saved = safeReadJson<unknown>(KEYS.CUSTOM_VOCAB, []);
  if (!Array.isArray(saved)) return [];
  return saved.map((item) => String(item ?? '').trim()).filter(Boolean);
}

export function saveCustomVocabulary(words: string[]): void {
  safeWriteJson(
    KEYS.CUSTOM_VOCAB,
    words.map((w) => w.trim()).filter(Boolean)
  );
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

export function compressImageFileToDataUrl(file: File, maxDim = 1280): Promise<{
  base64: string;
  mimeType: string;
}> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read photo file'));
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl) {
        reject(new Error('Empty image file'));
        return;
      }
      const img = new Image();
      img.onerror = () => {
        const extracted = extractBase64FromDataUrl(dataUrl);
        resolve(extracted);
      };
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(extractBase64FromDataUrl(dataUrl));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const compressedUrl = canvas.toDataURL('image/jpeg', 0.82);
        resolve(extractBase64FromDataUrl(compressedUrl));
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
}
