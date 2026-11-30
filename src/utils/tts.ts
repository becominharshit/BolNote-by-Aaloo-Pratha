import { resolveSpeechLocale, type SpeechLocale, type SupportedLanguageId } from '../core/types';

export function isSpeechSynthesisSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

export function speakReadback(
  text: string,
  options?: {
    lang?: SpeechLocale | SupportedLanguageId | string;
    onStart?: () => void;
    onEnd?: () => void;
  }
): boolean {
  if (!isSpeechSynthesisSupported() || !text.trim()) {
    return false;
  }

  const lang: SpeechLocale = resolveSpeechLocale(options?.lang ?? 'hi-IN');
  const langPrefix = lang.split('-')[0].toLowerCase();

  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = lang;
    utterance.rate = 0.94;
    utterance.pitch = 1.0;

    const voices = window.speechSynthesis.getVoices();
    const matchedVoice =
      voices.find((v) => v.lang.toLowerCase() === lang.toLowerCase()) ??
      voices.find((v) => v.lang.toLowerCase().startsWith(langPrefix)) ??
      voices.find((v) => v.lang.toLowerCase().includes('-in'));
    if (matchedVoice) {
      utterance.voice = matchedVoice;
    }

    utterance.onstart = () => options?.onStart?.();
    utterance.onend = () => options?.onEnd?.();
    utterance.onerror = () => options?.onEnd?.();

    window.speechSynthesis.speak(utterance);
    return true;
  } catch {
    options?.onEnd?.();
    return false;
  }
}

export function speakHindi(
  text: string,
  callbacks?: { onStart?: () => void; onEnd?: () => void }
): boolean {
  return speakReadback(text, { lang: 'hi-IN', ...callbacks });
}

export function stopSpeaking(): void {
  if (isSpeechSynthesisSupported()) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore synthesis cancel errors
    }
  }
}
