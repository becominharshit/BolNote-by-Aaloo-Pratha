import {
  getLanguageOption,
  isSupportedLanguageId,
  type ChildVisit,
  type QueuedVoiceNote,
  type ReadbackMode,
  type RosterChild,
  type SupportedLangCode,
  type SupportedLanguageId,
} from '../core/types';
import { SEED_OFFLINE_QUEUE, SEED_ROSTER, SEED_VISITS } from '../core/seedData';

const KEYS = {
  VISITS: 'bolnote_visits_v1',
  QUEUE: 'bolnote_offline_queue_v1',
  ROSTER: 'bolnote_roster_v1',
  OFFLINE_MODE: 'bolnote_offline_mode_v1',
  LANGUAGE: 'bolnote_lang_v1',
  FORM_OUTPUT_LANGUAGE: 'bolnote_form_output_lang_v1',
  READBACK_MODE: 'bolnote_readback_mode_v1',
  CUSTOM_VOCAB: 'bolnote_custom_vocab_v1',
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
