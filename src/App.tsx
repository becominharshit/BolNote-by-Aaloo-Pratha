import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, LazyMotion, MotionConfig, domAnimation, m } from 'motion/react';
import {
  AlertTriangle,
  BookOpen,
  ChevronDown,
  ClipboardList,
  Clock,
  Globe,
  Mic,
  Plus,
  X,
} from 'lucide-react';
import { AajKiListScreen } from './components/AajKiListScreen';
import { PendingSyncScreen } from './components/PendingSyncScreen';
import { RecordConfirmScreen } from './components/RecordConfirmScreen';
import {
  applyFieldPatch,
  buildHindiReadback,
  evaluateWhoGuardrails,
} from './core/guardrails';
import { formatPoshanCsv } from './core/poshan';
import {
  getLanguageOption,
  resolveSpeechLocale,
  SUPPORTED_LANGUAGES,
  type ActiveScreen,
  type AiToolResult,
  type ChildVisit,
  type ChildVisitDraft,
  type GuardrailIssue,
  type QueuedVoiceNote,
  type ReadbackMode,
  type RosterChild,
  type SpeechLocale,
  type SupportedLanguageId,
} from './core/types';
import { formatFriendlySyncError, readApiResponse } from './utils/errorMessages';
import {
  compressImageFileToDataUrl,
  extractBase64FromDataUrl,
  loadCustomVocabulary,
  loadFormOutputLanguage,
  loadOfflineQueue,
  loadReadbackMode,
  loadRoster,
  loadVisits,
  saveCustomVocabulary,
  saveFormOutputLanguage,
  saveOfflineQueue,
  saveReadbackMode,
  saveVisits,
} from './utils/storage';
import { speakReadback, stopSpeaking } from './utils/tts';

/**
 * Client-side ceiling for /api/extract and /api/extract-image. The server's worst case is
 * about 17 s (Groq Whisper 3 s + 14 s Gemini media budget, then local fallback), so 20 s
 * leaves headroom for upload on slow mobile networks. Vercel maxDuration is 30 s.
 */
const EXTRACT_CLIENT_TIMEOUT_MS = 20_000;
const EXTRACT_CLIENT_TIMEOUT_SEC = EXTRACT_CLIENT_TIMEOUT_MS / 1000;

function createId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export default function App() {
  const [activeScreen, setActiveScreen] = useState<ActiveScreen>('record');
  // Always default to Online AI mode on initial load unless the browser explicitly reports offline.
  const [isOffline, setIsOffline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' && navigator.onLine === false
  );
  const [spokenLangHint, setSpokenLangHint] = useState<'auto' | SupportedLanguageId>('auto');
  const [formOutputLang, setFormOutputLang] = useState<SupportedLanguageId>(() =>
    loadFormOutputLanguage()
  );
  const [readbackMode, setReadbackMode] = useState<ReadbackMode>(() => loadReadbackMode());
  const [customVocabulary, setCustomVocabulary] = useState<string[]>(() => loadCustomVocabulary());
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const [vocabModalOpen, setVocabModalOpen] = useState(false);
  const [newVocabInput, setNewVocabInput] = useState('');
  const langMenuContainerRef = useRef<HTMLDivElement | null>(null);
  const mobileLangTriggerRef = useRef<HTMLButtonElement | null>(null);
  const mobileLangSheetRef = useRef<HTMLDivElement | null>(null);
  const [apiKeyConfigured, setApiKeyConfigured] = useState<boolean | null>(null);
  const [visits, setVisits] = useState<ChildVisit[]>(() => loadVisits());
  const [queue, setQueue] = useState<QueuedVoiceNote[]>(() => loadOfflineQueue());
  const [roster] = useState<RosterChild[]>(() => loadRoster());

  const [activeDraft, setActiveDraft] = useState<ChildVisitDraft | null>(null);
  const [activeGuardrails, setActiveGuardrails] = useState<GuardrailIssue[]>([]);
  const [clarificationPrompt, setClarificationPrompt] = useState<{
    reason: string;
    prompt_hindi: string;
    readbackText?: string;
    readbackLangCode?: SpeechLocale;
  } | null>(null);
  const [extractionError, setExtractionError] = useState<string | null>(null);
  const [isExtracting, setIsExtracting] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [syncingIds, setSyncingIds] = useState<string[]>([]);
  const [savedBanner, setSavedBanner] = useState<string | null>(null);

  const selectedSpeechLocale: SpeechLocale =
    spokenLangHint === 'auto' ? 'hi-IN' : resolveSpeechLocale(spokenLangHint);

  useEffect(() => {
    let active = true;
    fetch('/api/health')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { apiKeyConfigured?: boolean } | null) => {
        if (!active) return;
        setApiKeyConfigured(Boolean(data?.apiKeyConfigured));
      })
      .catch(() => {
        if (!active) return;
        setApiKeyConfigured(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    saveVisits(visits);
  }, [visits]);

  useEffect(() => {
    saveOfflineQueue(queue);
  }, [queue]);

  useEffect(() => {
    saveFormOutputLanguage(formOutputLang);
  }, [formOutputLang]);

  useEffect(() => {
    saveReadbackMode(readbackMode);
  }, [readbackMode]);

  useEffect(() => {
    saveCustomVocabulary(customVocabulary);
  }, [customVocabulary]);

  useEffect(() => {
    const onOffline = () => {
      setIsOffline(true);
      setExtractionError(null);
    };
    const onOnline = () => setIsOffline(false);
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };
  }, []);

  useEffect(() => {
    if (!langMenuOpen) return;
    const handleClickOutside = (ev: MouseEvent) => {
      const target = ev.target as Node;
      const inDesktopMenu = langMenuContainerRef.current?.contains(target) ?? false;
      const inMobileTrigger = mobileLangTriggerRef.current?.contains(target) ?? false;
      const inMobileSheet = mobileLangSheetRef.current?.contains(target) ?? false;
      if (!inDesktopMenu && !inMobileTrigger && !inMobileSheet) {
        setLangMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [langMenuOpen]);

  const handleToggleOffline = useCallback((offline: boolean) => {
    setIsOffline(offline);
    if (offline) {
      setExtractionError(null);
    }
  }, []);

  const handleStopSpeaking = useCallback(() => {
    stopSpeaking();
    setIsSpeaking(false);
  }, []);

  const resolveDefaultReadbackLocale = useCallback(
    (explicitLocale?: SpeechLocale): SpeechLocale => {
      if (readbackMode !== 'match_spoken') {
        return resolveSpeechLocale(readbackMode);
      }
      return explicitLocale ?? selectedSpeechLocale;
    },
    [readbackMode, selectedSpeechLocale]
  );

  const triggerAutoReadback = useCallback(
    (text: string, explicitLocale?: SpeechLocale) => {
      speakReadback(text, {
        lang: resolveDefaultReadbackLocale(explicitLocale),
        onStart: () => setIsSpeaking(true),
        onEnd: () => setIsSpeaking(false),
      });
    },
    [resolveDefaultReadbackLocale]
  );

  const handleToggleSpeak = useCallback(
    (text: string, explicitLocale?: SpeechLocale) => {
      if (isSpeaking) {
        stopSpeaking();
        setIsSpeaking(false);
        return;
      }
      const started = speakReadback(text, {
        lang: resolveDefaultReadbackLocale(explicitLocale),
        onStart: () => setIsSpeaking(true),
        onEnd: () => setIsSpeaking(false),
      });
      if (started) {
        setIsSpeaking(true);
      } else {
        setIsSpeaking(false);
      }
    },
    [isSpeaking, resolveDefaultReadbackLocale]
  );

  useEffect(() => {
    if (!savedBanner) return;
    const t = window.setTimeout(() => setSavedBanner(null), 3500);
    return () => window.clearTimeout(t);
  }, [savedBanner]);

  const callExtractApi = useCallback(
    async (payload: {
      audioDataUrl?: string;
      mimeType?: string;
      transcript?: string;
      draftContext?: ChildVisitDraft | null;
    }): Promise<AiToolResult> => {
      let audioBase64: string | undefined;
      let mimeType = payload.mimeType;

      if (payload.audioDataUrl) {
        const extracted = extractBase64FromDataUrl(payload.audioDataUrl);
        audioBase64 = extracted.base64;
        mimeType = extracted.mimeType;
      }

      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), EXTRACT_CLIENT_TIMEOUT_MS);
      try {
        const res = await fetch('/api/extract', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            audioBase64,
            mimeType,
            transcript: payload.transcript,
            language: spokenLangHint === 'auto' ? undefined : spokenLangHint,
            formOutputLanguage: formOutputLang,
            readbackMode,
            customVocabulary,
            roster,
            activeDraft: payload.draftContext ?? null,
          }),
        });

        const parsed = await readApiResponse(res);
        if (!parsed.ok || !parsed.body) {
          if (parsed.code === 'GEMINI_API_KEY_NOT_SET') {
            setApiKeyConfigured(false);
          }
          console.error('[BolNote /api/extract] request failed', {
            status: parsed.status,
            code: parsed.code,
            snippet: parsed.snippet,
          });
          throw parsed.error ?? new Error('Extraction request failed');
        }
        return parsed.body as unknown as AiToolResult;
      } catch (err: unknown) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          throw new Error(
            `Extraction timed out after ${EXTRACT_CLIENT_TIMEOUT_SEC} seconds. Tap "Save to Offline Queue Instead" to keep this note safely.`
          );
        }
        throw err;
      } finally {
        window.clearTimeout(timeoutId);
      }
    },
    [customVocabulary, formOutputLang, readbackMode, roster, spokenLangHint]
  );

  const callExtractImageApi = useCallback(
    async (file: File): Promise<AiToolResult> => {
      const { base64, mimeType } = await compressImageFileToDataUrl(file);
      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), EXTRACT_CLIENT_TIMEOUT_MS);
      try {
        const res = await fetch('/api/extract-image', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            imageBase64: base64,
            mimeType,
            formOutputLanguage: formOutputLang,
            readbackMode,
            customVocabulary,
            roster,
          }),
        });

        const parsed = await readApiResponse(res);
        if (!parsed.ok || !parsed.body) {
          if (parsed.code === 'GEMINI_API_KEY_NOT_SET') {
            setApiKeyConfigured(false);
          }
          console.error('[BolNote /api/extract-image] request failed', {
            status: parsed.status,
            code: parsed.code,
            snippet: parsed.snippet,
          });
          throw parsed.error ?? new Error('Photo extraction failed');
        }
        return parsed.body as unknown as AiToolResult;
      } catch (err: unknown) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          throw new Error(
            `Photo scan timed out after ${EXTRACT_CLIENT_TIMEOUT_SEC} seconds. Please try a clearer photo.`
          );
        }
        throw err;
      } finally {
        window.clearTimeout(timeoutId);
      }
    },
    [customVocabulary, formOutputLang, readbackMode, roster]
  );

  const applyAiResultToWorkspace = useCallback(
    (
      result: AiToolResult,
      meta?: { transcript?: string; sourceQueueId?: string; entryMode?: 'voice' | 'photo' }
    ) => {
      if (result.tool === 'log_child_visit') {
        const readbackText = result.readbackText ?? result.args.readback_hindi;
        const draft: ChildVisitDraft = {
          id: createId('draft'),
          child_name: result.args.child_name,
          mother_name: result.args.mother_name ?? null,
          age_group: result.args.age_group,
          weight_kg: result.args.weight_kg ?? null,
          height_cm: result.args.height_cm ?? null,
          ration_given: result.args.ration_given,
          confidence: result.args.confidence,
          readback_hindi: result.args.readback_hindi,
          readbackText,
          readbackLangCode: result.readbackLangCode,
          detectedLanguage: result.detectedLanguage,
          detectedLanguageCode: result.detectedLanguageCode,
          transcript: meta?.transcript,
          sourceQueueId: meta?.sourceQueueId,
          entryMode: meta?.entryMode ?? 'voice',
          recordedAt: new Date().toISOString(),
        };
        setActiveDraft(draft);
        setActiveGuardrails(result.guardrails);
        setClarificationPrompt(null);
        triggerAutoReadback(readbackText, result.readbackLangCode);
        return;
      }

      if (result.tool === 'patch_visit_field') {
        const readbackText = result.readbackText ?? result.args.readback_hindi;
        setActiveDraft((prev) => {
          const base =
            result.patchedDraft ??
            (prev
              ? applyFieldPatch(
                  prev,
                  result.args.field,
                  result.args.new_value,
                  readbackText
                )
              : null);
          if (!base) return null;
          const next: ChildVisitDraft = {
            ...base,
            readbackText,
            readbackLangCode: result.readbackLangCode ?? base.readbackLangCode,
            detectedLanguage: result.detectedLanguage ?? base.detectedLanguage,
            detectedLanguageCode: result.detectedLanguageCode ?? base.detectedLanguageCode,
          };
          setActiveGuardrails(evaluateWhoGuardrails(next, roster));
          triggerAutoReadback(readbackText, next.readbackLangCode);
          return next;
        });
        setClarificationPrompt(null);
        return;
      }

      const clarifyText = result.readbackText ?? result.args.prompt_hindi;
      setClarificationPrompt({
        ...result.args,
        readbackText: clarifyText,
        readbackLangCode: result.readbackLangCode,
      });
      triggerAutoReadback(clarifyText, result.readbackLangCode);
    },
    [roster, triggerAutoReadback]
  );

  const handleProcessVoiceInput = async (payload: {
    audioDataUrl?: string;
    mimeType?: string;
    durationSec?: number;
    transcript?: string;
    forceNewVisit?: boolean;
  }) => {
    setExtractionError(null);
    setClarificationPrompt(null);
    if (payload.forceNewVisit) {
      setActiveDraft(null);
      setActiveGuardrails([]);
    }
    setIsExtracting(true);
    try {
      const result = await callExtractApi({
        audioDataUrl: payload.audioDataUrl,
        mimeType: payload.mimeType,
        transcript: payload.transcript,
        draftContext: payload.forceNewVisit ? null : activeDraft,
      });
      applyAiResultToWorkspace(result, { transcript: payload.transcript, entryMode: 'voice' });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to reach BolNote extraction API.';
      setExtractionError(formatFriendlySyncError(msg));
    } finally {
      setIsExtracting(false);
    }
  };

  const handleProcessPhotoInput = async (file: File) => {
    setExtractionError(null);
    setClarificationPrompt(null);
    setActiveDraft(null);
    setActiveGuardrails([]);
    setIsExtracting(true);
    try {
      const result = await callExtractImageApi(file);
      applyAiResultToWorkspace(result, { entryMode: 'photo' });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to extract photo visit details.';
      setExtractionError(formatFriendlySyncError(msg));
    } finally {
      setIsExtracting(false);
    }
  };

  const handleQueueCurrentInput = (payload: {
    audioDataUrl?: string;
    mimeType?: string;
    durationSec?: number;
    transcript?: string;
  }) => {
    const item: QueuedVoiceNote = {
      id: createId('queue'),
      createdAt: new Date().toISOString(),
      durationSec: payload.durationSec ?? 4,
      audioDataUrl: payload.audioDataUrl,
      mimeType: payload.mimeType,
      transcript: payload.transcript,
      status: 'queued',
    };
    setQueue((prev) => [item, ...prev]);
    setExtractionError(null);
  };

  const handleConfirmDraft = (draft: ChildVisitDraft, guardrails: GuardrailIssue[]) => {
    const newVisit: ChildVisit = {
      ...draft,
      confirmedAt: new Date().toISOString(),
      guardrailNotes: guardrails.map((g) => g.message_en),
    };

    setVisits((prev) => [newVisit, ...prev]);
    if (draft.sourceQueueId) {
      setQueue((prev) => prev.filter((q) => q.id !== draft.sourceQueueId));
    }
    setActiveDraft(null);
    setActiveGuardrails([]);
    setClarificationPrompt(null);
    setSavedBanner(`Saved ${newVisit.child_name} to Aaj ki List.`);
  };

  const handleStartManualDraft = (prefill?: Partial<ChildVisitDraft>) => {
    const base: ChildVisitDraft = {
      id: createId('draft'),
      child_name: prefill?.child_name ?? '',
      mother_name: prefill?.mother_name ?? null,
      age_group: prefill?.age_group ?? '6m-3y',
      weight_kg: prefill?.weight_kg ?? null,
      height_cm: prefill?.height_cm ?? null,
      ration_given: prefill?.ration_given ?? 'THR',
      confidence: 1.0,
      readback_hindi: '',
      transcript: prefill?.transcript,
      sourceQueueId: prefill?.sourceQueueId,
      entryMode: 'manual',
      sourceAudioDataUrl: prefill?.sourceAudioDataUrl,
      recordedAt: new Date().toISOString(),
    };
    base.readback_hindi = buildHindiReadback(base);
    setActiveDraft(base);
    setActiveGuardrails(evaluateWhoGuardrails(base, roster));
    setClarificationPrompt(null);
    setExtractionError(null);
    setActiveScreen('record');
  };

  const handleSyncQueueItem = async (item: QueuedVoiceNote) => {
    setSyncingIds((prev) => [...prev, item.id]);
    setQueue((prev) =>
      prev.map((q) => (q.id === item.id ? { ...q, status: 'syncing', errorMessage: undefined } : q))
    );
    try {
      const result = await callExtractApi({
        audioDataUrl: item.audioDataUrl,
        mimeType: item.mimeType,
        transcript: item.transcript,
        draftContext: null,
      });
      setQueue((prev) => prev.filter((q) => q.id !== item.id));
      applyAiResultToWorkspace(result, {
        transcript: item.transcript,
        sourceQueueId: item.id,
      });
      setActiveScreen('record');
    } catch (err: unknown) {
      const rawMsg = err instanceof Error ? err.message : 'Sync failed';
      const msg = formatFriendlySyncError(rawMsg);
      setQueue((prev) =>
        prev.map((q) => (q.id === item.id ? { ...q, status: 'error', errorMessage: msg } : q))
      );
    } finally {
      setSyncingIds((prev) => prev.filter((id) => id !== item.id));
    }
  };

  const handleSyncAll = async () => {
    for (const item of queue) {
      await handleSyncQueueItem(item);
      // Stop after opening first extracted item into confirmation screen so worker reviews cleanly
      break;
    }
  };

  const handleFillManuallyFromQueue = (item: QueuedVoiceNote) => {
    handleStartManualDraft({
      transcript: item.transcript,
      sourceAudioDataUrl: item.audioDataUrl,
      sourceQueueId: item.id,
      ration_given: 'UNKNOWN',
    });
  };

  const handleExportCsv = () => {
    const csv = formatPoshanCsv(visits);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const dateSlug = new Date().toISOString().slice(0, 10);
    link.href = url;
    link.download = `bolnote-aaj-ki-list-${dateSlug}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleAddVocabWords = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const parts = newVocabInput
      .split(/[,;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length === 0) return;
    setCustomVocabulary((prev) => {
      const existing = new Set(prev.map((w) => w.toLowerCase()));
      const additions = parts.filter((w) => !existing.has(w.toLowerCase()));
      return [...prev, ...additions];
    });
    setNewVocabInput('');
  };

  const formLangLabel = getLanguageOption(formOutputLang).id.toUpperCase();
  const spokenSummaryLabel =
    spokenLangHint === 'auto' ? 'Auto' : getLanguageOption(spokenLangHint).id.toUpperCase();

  return (
    <MotionConfig reducedMotion="user">
      <LazyMotion features={domAnimation}>
        <div className="min-h-screen flex flex-col bg-[#FAFAFA] text-slate-900">
          {/* Desktop Top Bar */}
          <header className="hidden md:block sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-black/[0.06]">
            <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
              {/* Zone 1: Single-line Brand Wordmark */}
              <button
                type="button"
                onClick={() => setActiveScreen('record')}
                className="text-xl font-extrabold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
              >
                BolNote
              </button>

              {/* Zone 2: Clean single-line text nav links */}
              <nav className="flex items-center gap-8 text-sm font-medium" aria-label="Primary navigation">
                <button
                  type="button"
                  onClick={() => setActiveScreen('record')}
                  aria-current={activeScreen === 'record' ? 'page' : undefined}
                  className={`py-2 border-b-2 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    activeScreen === 'record'
                      ? 'border-teal-700 text-teal-800 font-semibold'
                      : 'border-transparent text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Record &amp; Confirm
                </button>
                <button
                  type="button"
                  onClick={() => setActiveScreen('pending')}
                  aria-current={activeScreen === 'pending' ? 'page' : undefined}
                  className={`py-2 border-b-2 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    activeScreen === 'pending'
                      ? 'border-teal-700 text-teal-800 font-semibold'
                      : 'border-transparent text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Pending Sync ({queue.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveScreen('summary')}
                  aria-current={activeScreen === 'summary' ? 'page' : undefined}
                  className={`py-2 border-b-2 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    activeScreen === 'summary'
                      ? 'border-teal-700 text-teal-800 font-semibold'
                      : 'border-transparent text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Aaj ki List ({visits.length})
                </button>
              </nav>

              {/* Zone 3: Compact 12-Language Settings Trigger */}
              <div className="relative flex items-center gap-2 shrink-0" ref={langMenuContainerRef}>
                <button
                  type="button"
                  data-testid="language-settings-trigger"
                  aria-expanded={langMenuOpen}
                  onClick={() => setLangMenuOpen((open) => !open)}
                  className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#F5F5F7] hover:bg-slate-200/70 border border-black/[0.06] inline-flex items-center gap-2 text-xs font-semibold text-slate-800 whitespace-nowrap transition-colors cursor-pointer"
                >
                  <Globe className="w-3.5 h-3.5 text-teal-700" aria-hidden="true" />
                  <span>
                    {spokenSummaryLabel} → {formLangLabel}
                  </span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 text-slate-500 transition-transform duration-150 ${
                      langMenuOpen ? 'rotate-180' : ''
                    }`}
                    aria-hidden="true"
                  />
                </button>

                <AnimatePresence>
                  {langMenuOpen && (
                    <m.div
                      data-testid="language-settings-popover"
                      initial={{ opacity: 0, y: 6, scale: 0.98 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: 4, scale: 0.98 }}
                      transition={{ type: 'spring', stiffness: 380, damping: 30 }}
                      className="absolute right-0 top-full mt-2 w-80 bg-white border border-black/[0.08] rounded-2xl shadow-xl shadow-slate-900/10 p-4 space-y-3.5 z-50"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                          12-Language Settings
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-teal-50 text-teal-800 text-[11px] font-semibold">
                          Auto-Detect Active
                        </span>
                      </div>

                      <label className="block space-y-1">
                        <span className="block text-xs font-medium text-slate-600">
                          Spoken Speech Input
                        </span>
                        <select
                          aria-label="Spoken speech input language"
                          data-testid="spoken-language-select"
                          value={spokenLangHint}
                          onChange={(e) =>
                            setSpokenLangHint(e.target.value as 'auto' | SupportedLanguageId)
                          }
                          className="w-full min-h-[38px] px-2.5 py-1.5 rounded-xl bg-[#F5F5F7] border border-black/[0.08] text-xs font-medium text-slate-900 focus:bg-white focus:border-teal-600 focus:outline-none"
                        >
                          <option value="auto">Auto-Detect (12 Indian Languages)</option>
                          {SUPPORTED_LANGUAGES.map((lang) => (
                            <option key={lang.id} value={lang.id}>
                              {lang.englishLabel} · {lang.nativeLabel}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="block space-y-1">
                        <span className="block text-xs font-medium text-slate-600">
                          Form Fill Language (Poshan Output)
                        </span>
                        <select
                          aria-label="Form fill output language"
                          data-testid="form-output-language-select"
                          value={formOutputLang}
                          onChange={(e) =>
                            setFormOutputLang(e.target.value as SupportedLanguageId)
                          }
                          className="w-full min-h-[38px] px-2.5 py-1.5 rounded-xl bg-[#F5F5F7] border border-black/[0.08] text-xs font-medium text-slate-900 focus:bg-white focus:border-teal-600 focus:outline-none"
                        >
                          {SUPPORTED_LANGUAGES.map((lang) => (
                            <option key={lang.id} value={lang.id}>
                              {lang.id === 'en'
                                ? 'English (Poshan Tracker)'
                                : `${lang.englishLabel} (${lang.id.toUpperCase()})`}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="block space-y-1">
                        <span className="block text-xs font-medium text-slate-600">
                          Voice Read-Back
                        </span>
                        <select
                          aria-label="Voice read-back language"
                          data-testid="readback-mode-select"
                          value={readbackMode}
                          onChange={(e) => setReadbackMode(e.target.value as ReadbackMode)}
                          className="w-full min-h-[38px] px-2.5 py-1.5 rounded-xl bg-[#F5F5F7] border border-black/[0.08] text-xs font-medium text-slate-900 focus:bg-white focus:border-teal-600 focus:outline-none"
                        >
                          <option value="match_spoken">Match Spoken Language (Auto)</option>
                          {SUPPORTED_LANGUAGES.map((lang) => (
                            <option key={lang.id} value={lang.id}>
                              {lang.englishLabel} ({lang.speechLocale})
                            </option>
                          ))}
                        </select>
                      </label>

                      <button
                        type="button"
                        onClick={() => {
                          setLangMenuOpen(false);
                          setVocabModalOpen(true);
                        }}
                        className="w-full min-h-[38px] px-3 py-1.5 rounded-xl border border-black/[0.08] bg-white hover:bg-[#F5F5F7] text-xs font-semibold text-slate-800 inline-flex items-center justify-between cursor-pointer"
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <BookOpen className="w-3.5 h-3.5 text-teal-700" aria-hidden="true" />
                          Village Words Vocabulary
                        </span>
                        <span className="font-mono text-[11px] text-teal-700">
                          {customVocabulary.length}
                        </span>
                      </button>
                    </m.div>
                  )}
                </AnimatePresence>
              </div>
            </div>
          </header>

          {/* Mobile Compact Sticky Top Bar (56px) */}
          <header className="md:hidden sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-black/[0.06] h-14 px-3 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setActiveScreen('record')}
              className="text-base font-extrabold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
            >
              BolNote
            </button>

            <button
              type="button"
              ref={mobileLangTriggerRef}
              data-testid="mobile-language-settings-trigger"
              onClick={() => setLangMenuOpen((open) => !open)}
              className="min-h-[34px] px-2.5 py-1 rounded-lg bg-[#F5F5F7] border border-black/[0.06] inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-800 whitespace-nowrap cursor-pointer"
            >
              <Globe className="w-3.5 h-3.5 text-teal-700" aria-hidden="true" />
              <span>
                {spokenSummaryLabel} → {formLangLabel}
              </span>
              <ChevronDown className="w-3 h-3 text-slate-500" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => setActiveScreen('summary')}
              className="min-h-[36px] px-2.5 py-1 text-xs font-semibold text-teal-800 hover:bg-teal-50 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
            >
              Aaj: {visits.length}
            </button>
          </header>

          {/* Mobile Language Settings Sheet */}
          <AnimatePresence>
            {langMenuOpen && (
              <m.div
                ref={mobileLangSheetRef}
                data-testid="mobile-language-settings-sheet"
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ type: 'spring', stiffness: 380, damping: 30 }}
                className="md:hidden fixed top-14 left-3 right-3 z-50 bg-white border border-black/[0.08] rounded-2xl shadow-xl p-4 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-900">12-Language Settings</span>
                  <button
                    type="button"
                    onClick={() => setLangMenuOpen(false)}
                    className="p-1 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
                    aria-label="Close language settings"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <select
                  aria-label="Spoken speech input language mobile"
                  value={spokenLangHint}
                  onChange={(e) =>
                    setSpokenLangHint(e.target.value as 'auto' | SupportedLanguageId)
                  }
                  className="w-full min-h-[40px] px-2.5 py-1.5 rounded-xl bg-[#F5F5F7] border border-black/[0.08] text-xs font-medium text-slate-900"
                >
                  <option value="auto">Spoken: Auto-Detect (12 Languages)</option>
                  {SUPPORTED_LANGUAGES.map((lang) => (
                    <option key={lang.id} value={lang.id}>
                      Spoken: {lang.englishLabel}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Form fill output language mobile"
                  value={formOutputLang}
                  onChange={(e) => setFormOutputLang(e.target.value as SupportedLanguageId)}
                  className="w-full min-h-[40px] px-2.5 py-1.5 rounded-xl bg-[#F5F5F7] border border-black/[0.08] text-xs font-medium text-slate-900"
                >
                  {SUPPORTED_LANGUAGES.map((lang) => (
                    <option key={lang.id} value={lang.id}>
                      {lang.id === 'en'
                        ? 'Form: English (Poshan Tracker)'
                        : `Form: ${lang.englishLabel}`}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Voice read-back language mobile"
                  value={readbackMode}
                  onChange={(e) => setReadbackMode(e.target.value as ReadbackMode)}
                  className="w-full min-h-[40px] px-2.5 py-1.5 rounded-xl bg-[#F5F5F7] border border-black/[0.08] text-xs font-medium text-slate-900"
                >
                  <option value="match_spoken">Read-back: Match Spoken Language</option>
                  {SUPPORTED_LANGUAGES.map((lang) => (
                    <option key={lang.id} value={lang.id}>
                      Read-back: {lang.englishLabel}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => {
                    setLangMenuOpen(false);
                    setVocabModalOpen(true);
                  }}
                  className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-black/[0.08] bg-white hover:bg-[#F5F5F7] text-xs font-semibold text-slate-800 inline-flex items-center justify-between cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <BookOpen className="w-3.5 h-3.5 text-teal-700" aria-hidden="true" />
                    Village Words Vocabulary
                  </span>
                  <span className="font-mono text-[11px] text-teal-700">
                    {customVocabulary.length}
                  </span>
                </button>
              </m.div>
            )}
          </AnimatePresence>

      {/* Main Content Workspace */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 pt-5 pb-24 md:pb-12 space-y-5">
        {/* Zero-Key Startup Compliance Banner (scrolls naturally to respect 15% mobile sticky cap) */}
        {apiKeyConfigured === false && (
          <div
            role="status"
            data-testid="zero-key-banner"
            className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl bg-amber-50 border border-amber-200 text-xs sm:text-sm text-amber-950"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle
                className="w-4 h-4 shrink-0 mt-0.5 text-amber-700"
                aria-hidden="true"
              />
              <span>
                <strong>GEMINI_API_KEY not set</strong> — Offline voice recording, local sync
                queueing, manual WHO guardrail checks, and Poshan Tracker CSV export remain fully
                usable.
              </span>
            </div>
            {!isOffline && (
              <button
                type="button"
                onClick={() => handleToggleOffline(true)}
                className="min-h-[36px] px-3 py-1 rounded-lg bg-white border border-amber-300 text-amber-900 text-xs font-semibold hover:bg-amber-100/60 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Use Offline Mode
              </button>
            )}
          </div>
        )}

        {activeScreen === 'record' && (
          <RecordConfirmScreen
            isOffline={isOffline}
            onToggleOffline={handleToggleOffline}
            selectedLang={selectedSpeechLocale}
            customVocabCount={customVocabulary.length}
            onOpenVocabulary={() => setVocabModalOpen(true)}
            isSpeaking={isSpeaking}
            onToggleSpeak={handleToggleSpeak}
            onStopSpeaking={handleStopSpeaking}
            apiKeyConfigured={apiKeyConfigured}
            roster={roster}
            activeDraft={activeDraft}
            activeGuardrails={activeGuardrails}
            clarificationPrompt={clarificationPrompt}
            extractionError={extractionError}
            isExtracting={isExtracting}
            onProcessVoiceInput={handleProcessVoiceInput}
            onProcessPhotoInput={handleProcessPhotoInput}
            onQueueCurrentInput={handleQueueCurrentInput}
            onUpdateDraft={(updated) => {
              setActiveDraft(updated);
              setActiveGuardrails(evaluateWhoGuardrails(updated, roster));
            }}
            onConfirmDraft={handleConfirmDraft}
            onDiscardDraft={() => {
              handleStopSpeaking();
              setActiveDraft(null);
              setActiveGuardrails([]);
              setClarificationPrompt(null);
            }}
            onStartManualDraft={handleStartManualDraft}
            onDismissClarification={() => setClarificationPrompt(null)}
          />
        )}

        {activeScreen === 'pending' && (
          <PendingSyncScreen
            queue={queue}
            isOffline={isOffline}
            apiKeyConfigured={apiKeyConfigured}
            syncingIds={syncingIds}
            onSyncItem={handleSyncQueueItem}
            onSyncAll={handleSyncAll}
            onFillManually={handleFillManuallyFromQueue}
            onDeleteItem={(id) => setQueue((prev) => prev.filter((q) => q.id !== id))}
            onGoToRecord={() => setActiveScreen('record')}
          />
        )}

        {activeScreen === 'summary' && (
          <AajKiListScreen
            visits={visits}
            onExportCsv={handleExportCsv}
            onDeleteVisit={(id) => setVisits((prev) => prev.filter((v) => v.id !== id))}
            onGoToRecord={() => setActiveScreen('record')}
          />
        )}
      </main>

      {/* Floating Save Confirmation Toast (prevents layout shift) */}
      {savedBanner && (
        <div
          role="status"
          data-testid="saved-toast"
          className="fixed bottom-20 md:bottom-6 right-4 left-4 md:left-auto md:max-w-md z-50 flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-teal-50 border border-teal-200 text-xs sm:text-sm font-medium text-teal-950 shadow-lg shadow-slate-900/10"
        >
          <span>{savedBanner}</span>
          <button
            type="button"
            onClick={() => setActiveScreen('summary')}
            className="text-xs font-semibold text-teal-800 underline underline-offset-2 whitespace-nowrap cursor-pointer"
          >
            View Aaj ki List
          </button>
        </div>
      )}

      {/* Village Words Custom Vocabulary Modal */}
      <AnimatePresence>
        {vocabModalOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="village-words-title"
            data-testid="village-words-modal"
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/35 backdrop-blur-xs"
          >
            <m.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              transition={{ type: 'spring', stiffness: 380, damping: 30 }}
              className="w-full max-w-md bg-white border border-black/[0.08] squircle-card p-5 space-y-4 shadow-xl"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 id="village-words-title" className="text-base font-bold text-slate-900">
                    Village Words (गाँव के नाम)
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Add local child names, hamlet names, or dialect food words for higher AI accuracy.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setVocabModalOpen(false)}
                  aria-label="Close Village Words modal"
                  className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleAddVocabWords} className="flex gap-2">
                <input
                  type="text"
                  value={newVocabInput}
                  onChange={(e) => setNewVocabInput(e.target.value)}
                  placeholder="e.g. Bhimpur, Shantibai, Dalia"
                  aria-label="Add village words"
                  className="flex-1 min-w-0 min-h-[40px] px-3 py-1.5 text-sm bg-[#F5F5F7] border border-black/[0.08] rounded-xl text-slate-900 focus:bg-white focus:border-teal-600 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={!newVocabInput.trim()}
                  className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-45 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  Add
                </button>
              </form>

              <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto">
                {customVocabulary.length === 0 ? (
                  <p className="text-xs text-slate-400">No village words saved yet.</p>
                ) : (
                  customVocabulary.map((word) => (
                    <span
                      key={word}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-teal-50 border border-teal-200 text-xs font-medium text-teal-900"
                    >
                      {word}
                      <button
                        type="button"
                        onClick={() =>
                          setCustomVocabulary((prev) => prev.filter((item) => item !== word))
                        }
                        aria-label={`Remove ${word}`}
                        className="text-teal-700 hover:text-red-700 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))
                )}
              </div>

              <div className="flex justify-end pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setVocabModalOpen(false)}
                  className="min-h-[38px] px-4 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 cursor-pointer"
                >
                  Done
                </button>
              </div>
            </m.div>
          </div>
        )}
      </AnimatePresence>

      {/* Mobile Fixed Bottom Tab Bar (64px height; 56px + 64px = 120px <= 15% of 844px) */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 h-16 grid grid-cols-3 items-center"
      >
        <button
          type="button"
          onClick={() => setActiveScreen('record')}
          aria-current={activeScreen === 'record' ? 'page' : undefined}
          className={`h-full flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
            activeScreen === 'record' ? 'text-teal-700 font-semibold' : 'text-slate-500'
          }`}
        >
          <Mic className="w-5 h-5" aria-hidden="true" />
          <span className="text-[11px] leading-none">Record</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveScreen('pending')}
          aria-current={activeScreen === 'pending' ? 'page' : undefined}
          className={`h-full flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
            activeScreen === 'pending' ? 'text-teal-700 font-semibold' : 'text-slate-500'
          }`}
        >
          <Clock className="w-5 h-5" aria-hidden="true" />
          <span className="text-[11px] leading-none">
            Pending ({queue.length})
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveScreen('summary')}
          aria-current={activeScreen === 'summary' ? 'page' : undefined}
          className={`h-full flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
            activeScreen === 'summary' ? 'text-teal-700 font-semibold' : 'text-slate-500'
          }`}
        >
          <ClipboardList className="w-5 h-5" aria-hidden="true" />
          <span className="text-[11px] leading-none">Aaj ki List</span>
        </button>
      </nav>
        </div>
      </LazyMotion>
    </MotionConfig>
  );
}
