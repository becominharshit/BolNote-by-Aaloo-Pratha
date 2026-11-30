import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import {
  AlertTriangle,
  BookOpen,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  Mic,
  MicOff,
  Pause,
  PenLine,
  Play,
  Send,
  Sparkles,
  Square,
  Trash2,
  UserCheck,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  buildHindiReadback,
  evaluateWhoGuardrails,
  parseNullableNumber,
} from '../core/guardrails';
import { CENTRE_NAME, SAMPLE_UTTERANCES } from '../core/seedData';
import type {
  AgeGroup,
  ChildVisitDraft,
  GuardrailIssue,
  RationType,
  RosterChild,
  SpeechLocale,
  SupportedLangCode,
} from '../core/types';
import { blobToDataUrl } from '../utils/storage';

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript?: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

interface RecordConfirmScreenProps {
  isOffline: boolean;
  onToggleOffline: (offline: boolean) => void;
  selectedLang: SupportedLangCode;
  customVocabCount: number;
  onOpenVocabulary: () => void;
  isSpeaking: boolean;
  onToggleSpeak: (text: string, langOverride?: SpeechLocale) => void;
  onStopSpeaking: () => void;
  apiKeyConfigured: boolean | null;
  roster: RosterChild[];
  activeDraft: ChildVisitDraft | null;
  activeGuardrails: GuardrailIssue[];
  clarificationPrompt: {
    reason: string;
    prompt_hindi: string;
    readbackText?: string;
    readbackLangCode?: SpeechLocale;
  } | null;
  extractionError: string | null;
  isExtracting: boolean;
  onProcessVoiceInput: (payload: {
    audioDataUrl?: string;
    mimeType?: string;
    durationSec?: number;
    transcript?: string;
    forceNewVisit?: boolean;
  }) => Promise<void>;
  onProcessPhotoInput: (file: File) => Promise<void>;
  onQueueCurrentInput: (payload: {
    audioDataUrl?: string;
    mimeType?: string;
    durationSec?: number;
    transcript?: string;
  }) => void;
  onUpdateDraft: (updated: ChildVisitDraft) => void;
  onConfirmDraft: (draft: ChildVisitDraft, guardrails: GuardrailIssue[]) => void;
  onDiscardDraft: () => void;
  onStartManualDraft: (prefill?: Partial<ChildVisitDraft>) => void;
  onDismissClarification: () => void;
}

const AGE_GROUPS: { value: AgeGroup; label: string }[] = [
  { value: '0-6m', label: '0–6m' },
  { value: '6m-3y', label: '6m–3y' },
  { value: '3y-6y', label: '3y–6y' },
  { value: 'unknown', label: 'Unknown' },
];

const RATIONS: { value: RationType; label: string }[] = [
  { value: 'THR', label: 'THR' },
  { value: 'HCM', label: 'HCM' },
  { value: 'NONE', label: 'None' },
  { value: 'UNKNOWN', label: 'Unknown' },
];

export const RecordConfirmScreen: React.FC<RecordConfirmScreenProps> = ({
  isOffline,
  onToggleOffline,
  selectedLang,
  customVocabCount,
  onOpenVocabulary,
  isSpeaking,
  onToggleSpeak,
  onStopSpeaking,
  apiKeyConfigured,
  roster,
  activeDraft,
  activeGuardrails,
  clarificationPrompt,
  extractionError,
  isExtracting,
  onProcessVoiceInput,
  onProcessPhotoInput,
  onQueueCurrentInput,
  onUpdateDraft,
  onConfirmDraft,
  onDiscardDraft,
  onStartManualDraft,
  onDismissClarification,
}) => {
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const [micError, setMicError] = useState<string | null>(null);
  const [transcriptInput, setTranscriptInput] = useState('');
  const [samplesOpen, setSamplesOpen] = useState(false);
  const [isPlayingRefAudio, setIsPlayingRefAudio] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [lastFailedInput, setLastFailedInput] = useState<{
    audioDataUrl?: string;
    mimeType?: string;
    durationSec?: number;
    transcript?: string;
  } | null>(null);
  const [queueToast, setQueueToast] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const speechRecRef = useRef<SpeechRecognitionLike | null>(null);
  const recognizedTranscriptRef = useRef<string>('');
  // Resolves when the browser speech recognizer has delivered its final results.
  const speechEndedRef = useRef<Promise<void> | null>(null);
  const refAudioRef = useRef<HTMLAudioElement | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const startTimeRef = useRef<number>(0);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
      try {
        speechRecRef.current?.stop();
      } catch {
        // Ignore stop errors on unmount
      }
      onStopSpeaking();
    };
  }, [onStopSpeaking]);

  useEffect(() => {
    if (isOffline) {
      setLastFailedInput(null);
    }
  }, [isOffline]);

  useEffect(() => {
    setIsPlayingRefAudio(false);
    if (refAudioRef.current) {
      refAudioRef.current.pause();
      refAudioRef.current.currentTime = 0;
    }
  }, [activeDraft?.id]);

  useEffect(() => {
    if (!queueToast) return;
    const t = window.setTimeout(() => setQueueToast(null), 3500);
    return () => window.clearTimeout(t);
  }, [queueToast]);

  const liveGuardrails = activeDraft
    ? evaluateWhoGuardrails(activeDraft, roster)
    : activeGuardrails;

  const hasWhoRangeError = liveGuardrails.some((g) => g.severity === 'error');
  const duplicateIssue = liveGuardrails.find((g) => g.code === 'DUPLICATE_CHILD_NAME');
  const currentStep: 'ready' | 'listening' | 'confirm' =
    isRecording || isExtracting ? 'listening' : activeDraft ? 'confirm' : 'ready';

  const handleSpeakReadback = (text: string, langOverride?: SpeechLocale) => {
    onToggleSpeak(text, langOverride);
  };

  const handlePhotoSelected = (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    if (isOffline) {
      onToggleOffline(false);
    }
    void onProcessPhotoInput(file);
  };

  const handleToggleRefAudio = () => {
    const audioEl = refAudioRef.current;
    if (!audioEl) return;
    if (isPlayingRefAudio) {
      audioEl.pause();
      setIsPlayingRefAudio(false);
      return;
    }
    void audioEl
      .play()
      .then(() => setIsPlayingRefAudio(true))
      .catch(() => setIsPlayingRefAudio(false));
  };

  const stopRecording = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    try {
      speechRecRef.current?.stop();
    } catch {
      // Ignore speech recognition stop errors
    }
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      recorder.stop();
    }
    setIsRecording(false);
  };

  const startRecording = async () => {
    setMicError(null);
    recognizedTranscriptRef.current = '';
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setMicError(
        'Microphone API is unavailable in this browser. Use the voice transcript box below.'
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const preferredMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : '';

      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);

      chunksRef.current = [];
      mediaRecorderRef.current = recorder;
      startTimeRef.current = Date.now();
      setRecordingSec(0);

      const SpeechRecognitionCtor =
        (
          window as unknown as {
            SpeechRecognition?: new () => SpeechRecognitionLike;
            webkitSpeechRecognition?: new () => SpeechRecognitionLike;
          }
        ).SpeechRecognition ??
        (
          window as unknown as {
            webkitSpeechRecognition?: new () => SpeechRecognitionLike;
          }
        ).webkitSpeechRecognition;

      speechEndedRef.current = null;
      if (SpeechRecognitionCtor) {
        try {
          const recognition = new SpeechRecognitionCtor();
          speechEndedRef.current = new Promise<void>((resolve) => {
            recognition.onend = () => resolve();
          });
          recognition.lang = selectedLang;
          recognition.continuous = true;
          recognition.interimResults = false;
          recognition.onresult = (ev) => {
            const parts: string[] = [];
            for (let i = 0; i < ev.results.length; i++) {
              const phrase = ev.results[i]?.[0]?.transcript?.trim();
              if (phrase) parts.push(phrase);
            }
            recognizedTranscriptRef.current = parts.join(' ').trim();
          };
          recognition.onerror = () => {
            // Audio blob remains primary source if SpeechRecognition errors
          };
          speechRecRef.current = recognition;
          recognition.start();
        } catch {
          speechRecRef.current = null;
          speechEndedRef.current = null;
        }
      }

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        const durationSec = Math.max(1, Math.round((Date.now() - startTimeRef.current) / 1000));
        const mimeType = recorder.mimeType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: mimeType });
        if (blob.size === 0) return;

        try {
          const audioDataUrl = await blobToDataUrl(blob);
          // SpeechRecognition delivers its final result *after* stop() is called. Wait
          // briefly for it, otherwise the transcript is always empty and the server's
          // offline text fallback has nothing to parse when Gemini is slow.
          if (speechEndedRef.current) {
            await Promise.race([
              speechEndedRef.current,
              new Promise<void>((resolve) => window.setTimeout(resolve, 1500)),
            ]);
          }
          const speechTranscript = recognizedTranscriptRef.current.trim();
          const payload = {
            audioDataUrl,
            mimeType,
            durationSec,
            ...(speechTranscript ? { transcript: speechTranscript } : {}),
          };
          if (isOffline) {
            onQueueCurrentInput(payload);
            setQueueToast('Offline clip saved to Pending Sync queue.');
          } else {
            setLastFailedInput(payload);
            await onProcessVoiceInput(payload);
          }
        } catch {
          setMicError('Could not read recorded audio clip. Please try again.');
        }
      };

      recorder.start();
      setIsRecording(true);
      timerRef.current = window.setInterval(() => {
        setRecordingSec((s) => s + 1);
      }, 1000);
    } catch {
      setMicError(
        'Microphone access was denied or no microphone was detected. You can type or tap a Hindi sample below.'
      );
    }
  };

  const handleToggleMic = () => {
    if (isExtracting) return;
    if (isRecording) {
      stopRecording();
    } else {
      void startRecording();
    }
  };

  const handleSubmitTranscript = async (
    e?: React.FormEvent,
    overrideText?: string,
    opts?: { forceNewVisit?: boolean }
  ) => {
    if (e) e.preventDefault();
    const text = (overrideText ?? transcriptInput).trim();
    if (!text) return;

    const payload = {
      transcript: text,
      durationSec: Math.max(2, Math.round(text.split(' ').length * 0.6)),
      ...(opts?.forceNewVisit ? { forceNewVisit: true } : {}),
    };
    if (isOffline) {
      onQueueCurrentInput(payload);
      setTranscriptInput('');
      setQueueToast('Voice note saved to Offline Pending Sync queue.');
      return;
    }

    setLastFailedInput(payload);
    setTranscriptInput('');
    await onProcessVoiceInput(payload);
  };

  const handleFieldChange = (patch: Partial<ChildVisitDraft>) => {
    if (!activeDraft) return;
    setValidationError(null);
    const next: ChildVisitDraft = {
      ...activeDraft,
      ...patch,
    };
    const rebuilt = buildHindiReadback(next);
    next.readback_hindi = rebuilt;
    next.readbackText = rebuilt;
    onUpdateDraft(next);
  };

  const handleConfirm = () => {
    if (!activeDraft) return;
    if (!activeDraft.child_name.trim()) {
      setValidationError('Child name is required before saving to Aaj ki List.');
      return;
    }
    setValidationError(null);
    onStopSpeaking();
    onConfirmDraft(activeDraft, liveGuardrails);
  };

  const formatTimer = (sec: number) => {
    const mins = Math.floor(sec / 60);
    const rem = sec % 60;
    return `${mins}:${rem.toString().padStart(2, '0')}`;
  };

  return (
    <div className="space-y-6">
      {/* Workspace context bar with Online/Offline toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
            Record &amp; Confirm
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            {CENTRE_NAME} · Poshan Tracker Voice Log
          </p>
        </div>

        <div
          className="inline-flex items-center p-1 bg-slate-100 border border-slate-200 rounded-xl"
          role="group"
          aria-label="Network sync mode"
        >
          <button
            type="button"
            onClick={() => onToggleOffline(false)}
            aria-pressed={!isOffline}
            className={`min-h-[40px] px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              !isOffline
                ? 'bg-white text-teal-800 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Wifi className="w-4 h-4" aria-hidden="true" />
            Online AI
          </button>
          <button
            type="button"
            onClick={() => onToggleOffline(true)}
            aria-pressed={isOffline}
            className={`min-h-[40px] px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              isOffline
                ? 'bg-amber-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <WifiOff className="w-4 h-4" aria-hidden="true" />
            Offline Queue
          </button>
        </div>
      </div>

      {/* Main 2-column responsive layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
        {/* Left column: Voice Capture Studio + Collapsible Demo Quick Samples */}
        <div className="lg:col-span-5 space-y-4">
          <section
            aria-label="Voice recorder"
            data-speech-lang={selectedLang}
            className="bg-white border border-black/[0.06] squircle-card p-5 sm:p-6 space-y-5"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  {activeDraft && !isOffline
                    ? 'Voice Correction (बोलकर सुधारें)'
                    : 'Voice Capture (बोलकर लिखें)'}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {isOffline
                    ? 'Offline mode active · Clips queue locally until online'
                    : activeDraft
                      ? 'Correction mode · Speak only the field to change'
                      : 'All 12 Indian languages · Auto-detect active'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onStartManualDraft()}
                className="min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-medium text-teal-700 hover:bg-teal-50 hover:text-teal-900 inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
              >
                <PenLine className="w-3.5 h-3.5" aria-hidden="true" />
                Manual Entry
              </button>
            </div>

            {/* 3-step Flow Indicator: Ready -> Listening -> Confirm */}
            <div
              data-testid="voice-step-indicator"
              className="grid grid-cols-3 gap-1.5 p-1 bg-[#F5F5F7] border border-black/[0.05] rounded-xl text-[11px] font-medium"
            >
              {(
                [
                  { id: 'ready', label: '1. Ready' },
                  { id: 'listening', label: '2. Listening' },
                  { id: 'confirm', label: '3. Confirm' },
                ] as const
              ).map((step) => {
                const isActive = currentStep === step.id;
                const activeClasses =
                  step.id === 'listening' && isRecording
                    ? 'bg-red-600 text-white shadow-xs font-semibold'
                    : 'bg-teal-700 text-white shadow-xs font-semibold';
                return (
                  <div
                    key={step.id}
                    data-active={isActive ? 'true' : 'false'}
                    className={`py-1.5 px-2 rounded-lg text-center whitespace-nowrap transition-colors ${
                      isActive ? activeClasses : 'text-slate-500'
                    }`}
                  >
                    {step.label}
                  </div>
                );
              })}
            </div>

            {/* Big Tactile Mic Button with Listening Pulse Ring */}
            <div className="flex flex-col items-center justify-center py-6 px-4 bg-[#F5F5F7] border border-black/[0.05] rounded-2xl">
              <div className="relative flex items-center justify-center w-32 h-32">
                {isRecording && (
                  <>
                    <span
                      aria-hidden="true"
                      className="absolute inset-2 rounded-full bg-red-500/25 animate-mic-pulse pointer-events-none"
                    />
                    <span
                      aria-hidden="true"
                      className="absolute inset-2 rounded-full bg-red-500/20 animate-mic-pulse pointer-events-none"
                      style={{ animationDelay: '550ms' }}
                    />
                  </>
                )}
                {!isRecording && isExtracting && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-2 rounded-full bg-teal-600/20 animate-mic-breathe pointer-events-none"
                  />
                )}
                <m.button
                  type="button"
                  onClick={handleToggleMic}
                  disabled={isExtracting}
                  data-speech-lang={selectedLang}
                  whileHover={isExtracting ? undefined : { scale: 1.03 }}
                  whileTap={isExtracting ? undefined : { scale: 0.96 }}
                  transition={{ type: 'spring', stiffness: 380, damping: 30 }}
                  aria-label={
                    isRecording
                      ? 'Stop voice recording'
                      : isOffline
                        ? 'Record offline voice note'
                        : activeDraft
                          ? 'Record voice correction for active draft'
                          : 'Start voice recording'
                  }
                  className={`relative z-10 w-24 h-24 sm:w-28 sm:h-28 rounded-full flex items-center justify-center focus-visible:ring-4 focus-visible:ring-teal-500/30 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed transition-colors duration-200 ${
                    isRecording
                      ? 'bg-red-600 text-white shadow-lg shadow-red-600/25'
                      : isOffline
                        ? 'bg-amber-600 hover:bg-amber-700 text-white shadow-lg shadow-amber-600/20'
                        : 'bg-teal-700 hover:bg-teal-800 text-white shadow-lg shadow-teal-700/20'
                  }`}
                >
                  {isRecording ? (
                    <Square className="w-9 h-9 fill-current" aria-hidden="true" />
                  ) : (
                    <Mic className="w-10 h-10" aria-hidden="true" />
                  )}
                </m.button>
              </div>

              <div className="mt-3 text-center space-y-1.5">
                {isRecording ? (
                  <>
                    <div className="flex items-center justify-center gap-1 h-5" aria-hidden="true">
                      {[0, 120, 240, 160, 80].map((delay, i) => (
                        <span
                          key={i}
                          className="w-1 h-4 bg-red-600 rounded-full animate-voice-wave"
                          style={{ animationDelay: `${delay}ms` }}
                        />
                      ))}
                    </div>
                    <p className="text-sm font-semibold text-red-700 font-mono tabular-nums">
                      Listening · {formatTimer(recordingSec)}
                    </p>
                    <p className="text-xs text-slate-500">Tap button to stop &amp; process</p>
                  </>
                ) : isExtracting ? (
                  <>
                    <p className="text-sm font-semibold text-teal-800">
                      Extracting visit details...
                    </p>
                    <p className="text-xs text-slate-500">Normalizing numbers &amp; running WHO checks</p>
                  </>
                ) : (
                  <>
                    <p className="text-sm font-semibold text-slate-900">
                      {isOffline
                        ? 'Tap to Record Offline'
                        : activeDraft
                          ? 'Tap to Speak Correction'
                          : 'Tap to Speak Child Visit'}
                    </p>
                    <p className="text-xs text-slate-500" data-testid="mic-helper-text">
                      {activeDraft && !isOffline
                        ? 'e.g. "Nahi, wajan 8.2 kilo hai"'
                        : 'e.g. "Aarav, maa Sunita, wajan saadhe aath kilo, THR diya"'}
                    </p>
                  </>
                )}
              </div>
            </div>

            {/* 1-Tap Photo Scan + Village Words Toolbar */}
            <div className="flex flex-wrap gap-2">
              <input
                ref={photoInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                onChange={handlePhotoSelected}
                data-testid="photo-scan-input"
                className="sr-only"
              />
              <button
                type="button"
                data-testid="scan-photo-btn"
                disabled={isExtracting}
                onClick={() => photoInputRef.current?.click()}
                className="flex-1 min-w-[148px] min-h-[42px] px-3 py-2 rounded-xl border border-black/[0.08] bg-white hover:bg-[#F5F5F7] hover:border-teal-600/35 text-xs font-semibold text-slate-800 inline-flex items-center justify-center gap-1.5 whitespace-nowrap active:scale-[0.98] transition-all disabled:opacity-45 cursor-pointer"
              >
                <Camera className="w-4 h-4 text-teal-700 shrink-0" aria-hidden="true" />
                <span>Scan Photo / फोटो स्कैन</span>
              </button>

              <button
                type="button"
                data-testid="village-words-btn"
                onClick={onOpenVocabulary}
                className="flex-1 min-w-[148px] min-h-[42px] px-3 py-2 rounded-xl border border-black/[0.08] bg-white hover:bg-[#F5F5F7] hover:border-teal-600/35 text-xs font-semibold text-slate-800 inline-flex items-center justify-center gap-1.5 whitespace-nowrap active:scale-[0.98] transition-all cursor-pointer"
              >
                <BookOpen className="w-4 h-4 text-teal-700 shrink-0" aria-hidden="true" />
                <span>Village Words</span>
                {customVocabCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded-full bg-teal-50 text-teal-800 text-[10px] font-mono">
                    {customVocabCount}
                  </span>
                )}
              </button>
            </div>

            {micError && (
              <div
                role="alert"
                className="flex items-start gap-2.5 p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900"
              >
                <MicOff className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" aria-hidden="true" />
                <span>{micError}</span>
              </div>
            )}

            {extractionError && (
              <div
                role="alert"
                className="p-3.5 rounded-xl bg-red-50 border border-red-200 space-y-2.5 text-xs text-red-900"
              >
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-700" aria-hidden="true" />
                  <span>{extractionError}</span>
                </div>
                {lastFailedInput && (
                  <button
                    type="button"
                    onClick={() => {
                      onQueueCurrentInput(lastFailedInput);
                      setLastFailedInput(null);
                      setQueueToast('Saved to Offline Pending Sync queue.');
                    }}
                    className="min-h-[40px] px-3 py-1.5 rounded-lg bg-white border border-red-300 text-red-800 font-medium hover:bg-red-100/60 transition-colors cursor-pointer"
                  >
                    Save to Offline Queue Instead
                  </button>
                )}
              </div>
            )}

            {/* Voice Transcript Input */}
            <form onSubmit={handleSubmitTranscript} className="space-y-2 pt-2 border-t border-black/[0.06]">
              <label
                htmlFor="voice-transcript-input"
                className="block text-xs font-medium text-slate-700"
              >
                Spoken Note (without mic or quick test)
              </label>
              <div className="flex gap-2">
                <input
                  id="voice-transcript-input"
                  type="text"
                  value={transcriptInput}
                  onChange={(e) => setTranscriptInput(e.target.value)}
                  placeholder={
                    activeDraft && !isOffline
                      ? 'Nahi, wajan 8.2 kilo hai...'
                      : 'Aarav, maa Sunita, wajan saadhe aath kilo, THR...'
                  }
                  className="flex-1 min-w-0 min-h-[44px] px-3.5 py-2 text-sm bg-[#F5F5F7] border border-black/[0.08] squircle-control text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-teal-600 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={isExtracting || !transcriptInput.trim()}
                  aria-label={isOffline ? 'Queue voice note offline' : 'Extract visit from transcript'}
                  className="min-h-[44px] px-4 py-2 squircle-control bg-slate-900 hover:bg-slate-800 text-white text-sm font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-40 active:scale-[0.98] transition-all cursor-pointer"
                >
                  <Send className="w-4 h-4" aria-hidden="true" />
                  {isOffline ? 'Queue' : 'Extract'}
                </button>
              </div>
            </form>

            {apiKeyConfigured === false && !isOffline && (
              <p className="text-[11px] text-slate-500">
                Tip: Switch to <strong className="font-semibold text-slate-700">Offline Queue</strong> to queue audio/notes, or use <strong className="font-semibold text-slate-700">Manual Entry</strong> to test WHO guardrails without an API key.
              </p>
            )}
          </section>

          {/* Collapsible Demo Quick Samples Drawer/Bar */}
          <div
            data-testid="demo-samples-drawer"
            className="bg-white border border-black/[0.06] squircle-card overflow-hidden"
          >
            <button
              type="button"
              data-testid="demo-samples-toggle"
              aria-expanded={samplesOpen}
              onClick={() => setSamplesOpen((open) => !open)}
              className="w-full min-h-[48px] px-5 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50/80 transition-colors cursor-pointer"
            >
              <span className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700">
                <Sparkles className="w-4 h-4 text-teal-700" aria-hidden="true" />
                Demo Quick Samples
                <span className="px-2 py-0.5 rounded-full bg-[#F5F5F7] text-[11px] font-mono text-slate-600">
                  {SAMPLE_UTTERANCES.length}
                </span>
              </span>
              <ChevronDown
                className={`w-4 h-4 text-slate-500 transition-transform duration-200 ${
                  samplesOpen ? 'rotate-180' : ''
                }`}
                aria-hidden="true"
              />
            </button>

            <AnimatePresence initial={false}>
              {samplesOpen && (
                <m.div
                  initial={{ opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ type: 'spring', stiffness: 380, damping: 30 }}
                  className="px-5 pb-4 pt-1 border-t border-black/[0.05]"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2">
                    {SAMPLE_UTTERANCES.map((sample) => {
                      const disabled =
                        isExtracting || (sample.requiresActiveDraft && (!activeDraft || isOffline));
                      return (
                        <button
                          key={sample.id}
                          type="button"
                          disabled={disabled}
                          onClick={() =>
                            void handleSubmitTranscript(undefined, sample.transcript, {
                              forceNewVisit: !sample.requiresActiveDraft,
                            })
                          }
                          className="min-h-[44px] text-left px-3 py-2 rounded-xl border border-black/[0.08] bg-white hover:bg-[#F5F5F7] hover:border-teal-600/30 active:scale-[0.98] transition-all disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                        >
                          <div className="text-xs font-semibold text-slate-800 truncate">
                            {sample.label}
                          </div>
                          <div className="text-[11px] text-slate-500 truncate mt-0.5">
                            {sample.hint}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </m.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        {/* Right column: Active Draft Confirmation OR Centre Roster Reference */}
        <section aria-label="Visit confirmation and roster" className="lg:col-span-7 space-y-5">
          {/* Clarification Prompt from ask_clarification tool */}
          {clarificationPrompt && (
            <div
              role="status"
              className="bg-amber-50 border border-amber-200 rounded-2xl p-5 space-y-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <p className="text-xs font-semibold text-amber-800">
                    Clarification Needed · दोबारा बोलें
                  </p>
                  <p className="text-base font-semibold text-slate-900">
                    {clarificationPrompt.readbackText ?? clarificationPrompt.prompt_hindi}
                  </p>
                  <p className="text-xs text-slate-600">{clarificationPrompt.reason}</p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    handleSpeakReadback(
                      clarificationPrompt.readbackText ?? clarificationPrompt.prompt_hindi,
                      clarificationPrompt.readbackLangCode
                    )
                  }
                  aria-label={isSpeaking ? 'Stop clarification prompt' : 'Play clarification prompt in selected language'}
                  aria-pressed={isSpeaking}
                  className={`min-h-[44px] min-w-[44px] px-3 rounded-xl border inline-flex items-center justify-center gap-1.5 text-xs font-medium shrink-0 cursor-pointer transition-colors ${
                    isSpeaking
                      ? 'bg-amber-800 border-amber-900 text-white ring-2 ring-amber-400/60'
                      : 'bg-white border-amber-300 text-amber-900 hover:bg-amber-100/60'
                  }`}
                >
                  {isSpeaking ? (
                    <>
                      <VolumeX className="w-4 h-4" aria-hidden="true" />
                      Speaking... (बोल रहा है)
                    </>
                  ) : (
                    <>
                      <Volume2 className="w-4 h-4" aria-hidden="true" />
                      सुनें
                    </>
                  )}
                </button>
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={onDismissClarification}
                  className="min-h-[40px] px-3.5 py-1.5 rounded-lg text-xs font-medium text-amber-900 bg-amber-100 hover:bg-amber-200/80 transition-colors cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          {activeDraft ? (
            <div className="bg-white border border-black/[0.06] squircle-card p-5 sm:p-6 space-y-5">
              {/* Draft Header */}
              <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-100">
                <div>
                  <h2 className="text-lg font-bold text-slate-900">
                    {activeDraft.child_name || 'New Child Visit Draft'}
                  </h2>
                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500 mt-1" data-testid="draft-source-badge">
                    {activeDraft.entryMode === 'manual' ? (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-semibold">
                        Manual Entry
                      </span>
                    ) : activeDraft.entryMode === 'photo' ? (
                      <>
                        <span>Draft Record · Confidence{' '}
                          <span className="font-mono tabular-nums font-medium text-slate-700">
                            {Math.round(activeDraft.confidence * 100)}%
                          </span>{' '}
                          · Photo Scanned
                        </span>
                      </>
                    ) : (
                      <>
                        <span>Draft Record · Confidence{' '}
                          <span className="font-mono tabular-nums font-medium text-slate-700">
                            {Math.round(activeDraft.confidence * 100)}%
                          </span>
                          {activeDraft.transcript ? ' · Voice Extracted' : ' · Audio Extracted'}
                        </span>
                      </>
                    )}
                    {activeDraft.detectedLanguage && (
                      <span
                        data-testid="detected-language-badge"
                        className="inline-flex items-center px-2 py-0.5 rounded-full bg-teal-50 border border-teal-200 text-teal-800 font-semibold text-[11px]"
                      >
                        Detected: {activeDraft.detectedLanguage}
                      </span>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={onDiscardDraft}
                  aria-label="Discard current draft"
                  className="min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:text-red-700 hover:bg-red-50 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" aria-hidden="true" />
                  Discard
                </button>
              </div>

              {/* Queued Note Reference Banner for Fill Manually */}
              {activeDraft.entryMode === 'manual' &&
                (activeDraft.transcript || activeDraft.sourceAudioDataUrl) && (
                  <div
                    data-testid="manual-source-reference"
                    className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-700">
                        Queued Note Reference
                      </span>
                      {activeDraft.sourceAudioDataUrl && (
                        <button
                          type="button"
                          onClick={handleToggleRefAudio}
                          className="min-h-[36px] px-3 py-1 rounded-lg bg-white border border-slate-300 text-slate-800 hover:bg-slate-100 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          {isPlayingRefAudio ? (
                            <>
                              <Pause className="w-3.5 h-3.5" aria-hidden="true" />
                              Pause Queued Audio
                            </>
                          ) : (
                            <>
                              <Play className="w-3.5 h-3.5" aria-hidden="true" />
                              Play Queued Audio
                            </>
                          )}
                        </button>
                      )}
                    </div>
                    {activeDraft.transcript && (
                      <p className="text-sm font-medium text-slate-800 leading-relaxed">
                        &ldquo;{activeDraft.transcript}&rdquo;
                      </p>
                    )}
                    {activeDraft.sourceAudioDataUrl && (
                      <audio
                        ref={refAudioRef}
                        src={activeDraft.sourceAudioDataUrl}
                        onEnded={() => setIsPlayingRefAudio(false)}
                        onPause={() => setIsPlayingRefAudio(false)}
                        className="sr-only"
                      />
                    )}
                  </div>
                )}

              {/* Localized Voice Readback Box */}
              <div className="p-4 rounded-xl bg-teal-50/70 border border-teal-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <p className="text-xs font-medium text-teal-800">
                    Voice Readback · बोलकर जांच
                  </p>
                  <p className="text-sm sm:text-base font-semibold text-slate-900 leading-snug">
                    {activeDraft.readbackText ?? activeDraft.readback_hindi}
                  </p>
                </div>
                <button
                  type="button"
                  data-testid="listen-readback-btn"
                  data-speaking={isSpeaking ? 'true' : 'false'}
                  aria-pressed={isSpeaking}
                  onClick={() =>
                    handleSpeakReadback(
                      activeDraft.readbackText ?? activeDraft.readback_hindi,
                      activeDraft.readbackLangCode
                    )
                  }
                  aria-label={isSpeaking ? 'Stop audio readback' : 'Play audio readback'}
                  className={`min-h-[44px] px-4 py-2 rounded-xl text-white text-xs sm:text-sm font-medium inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 transition-all cursor-pointer ${
                    isSpeaking
                      ? 'bg-teal-900 ring-2 ring-teal-400/70 shadow-sm'
                      : 'bg-teal-700 hover:bg-teal-800'
                  }`}
                >
                  {isSpeaking ? (
                    <>
                      <span className="flex items-center gap-0.5 h-3.5" aria-hidden="true">
                        <span className="w-0.5 h-3 bg-teal-200 rounded-full animate-voice-wave" />
                        <span
                          className="w-0.5 h-3.5 bg-white rounded-full animate-voice-wave"
                          style={{ animationDelay: '120ms' }}
                        />
                        <span
                          className="w-0.5 h-2.5 bg-teal-200 rounded-full animate-voice-wave"
                          style={{ animationDelay: '220ms' }}
                        />
                      </span>
                      <VolumeX className="w-4 h-4" aria-hidden="true" />
                      Speaking... (बोल रहा है)
                    </>
                  ) : (
                    <>
                      <Volume2 className="w-4 h-4" aria-hidden="true" />
                      Listen (सुनें)
                    </>
                  )}
                </button>
              </div>

              {/* WHO Child Growth Guardrail Alerts */}
              {liveGuardrails.length > 0 && (
                <div className="space-y-2.5" role="region" aria-label="WHO Growth Guardrail Alerts">
                  {liveGuardrails.map((issue) => (
                    <div
                      key={issue.code}
                      role="alert"
                      className={`p-3.5 rounded-xl border space-y-2 ${
                        issue.severity === 'error'
                          ? 'bg-red-50 border-red-200 text-red-950'
                          : 'bg-amber-50 border-amber-200 text-amber-950'
                      }`}
                    >
                      <div className="flex items-start gap-2.5">
                        <AlertTriangle
                          className={`w-4 h-4 shrink-0 mt-0.5 ${
                            issue.severity === 'error' ? 'text-red-700' : 'text-amber-700'
                          }`}
                          aria-hidden="true"
                        />
                        <div className="space-y-0.5 text-xs sm:text-sm">
                          <p className="font-semibold">{issue.message_hi}</p>
                          <p className="text-xs opacity-85">{issue.message_en}</p>
                        </div>
                      </div>

                      {issue.code === 'DUPLICATE_CHILD_NAME' &&
                        issue.candidate_mothers &&
                        issue.candidate_mothers.length > 0 && (
                          <div className="flex flex-wrap items-center gap-2 pt-1 pl-6">
                            <span className="text-xs font-medium text-amber-900">
                              Select Mother:
                            </span>
                            {issue.candidate_mothers.map((mother) => (
                              <button
                                key={mother}
                                type="button"
                                onClick={() => {
                                  const match = roster.find(
                                    (r) =>
                                      r.child_name.toLowerCase() ===
                                        activeDraft.child_name.toLowerCase() &&
                                      r.mother_name === mother
                                  );
                                  handleFieldChange({
                                    mother_name: mother,
                                    age_group:
                                      activeDraft.age_group === 'unknown' && match
                                        ? match.age_group
                                        : activeDraft.age_group,
                                  });
                                }}
                                className="min-h-[40px] px-3 py-1.5 rounded-lg bg-white border border-amber-300 hover:bg-amber-100 text-xs font-semibold text-amber-950 inline-flex items-center gap-1.5 cursor-pointer"
                              >
                                <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />
                                {mother}
                              </button>
                            ))}
                          </div>
                        )}
                    </div>
                  ))}
                </div>
              )}

              {/* Editable Poshan Tracker Fields */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="draft-child-name"
                    className="block text-xs font-medium text-slate-600 mb-1.5"
                  >
                    Child Name (बच्चे का नाम) *
                  </label>
                  <input
                    id="draft-child-name"
                    type="text"
                    value={activeDraft.child_name}
                    onChange={(e) => handleFieldChange({ child_name: e.target.value })}
                    placeholder="e.g. Aarav"
                    className="w-full min-h-[44px] px-3.5 py-2 text-sm font-medium bg-slate-50 border border-slate-200 rounded-xl text-slate-900 focus:bg-white focus:border-teal-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="draft-mother-name"
                    className="block text-xs font-medium text-slate-600 mb-1.5"
                  >
                    Mother Name (माँ का नाम)
                  </label>
                  <input
                    id="draft-mother-name"
                    type="text"
                    value={activeDraft.mother_name ?? ''}
                    onChange={(e) =>
                      handleFieldChange({
                        mother_name: e.target.value.trim() ? e.target.value : null,
                      })
                    }
                    placeholder="e.g. Sunita Devi"
                    className={`w-full min-h-[44px] px-3.5 py-2 text-sm font-medium rounded-xl text-slate-900 focus:bg-white focus:outline-none ${
                      duplicateIssue
                        ? 'bg-amber-50/70 border border-amber-400 focus:border-amber-600'
                        : 'bg-slate-50 border border-slate-200 focus:border-teal-600'
                    }`}
                  />
                </div>

                <div>
                  <label
                    htmlFor="draft-weight-kg"
                    className="block text-xs font-medium text-slate-600 mb-1.5"
                  >
                    Weight in kg (वजन · WHO 1.5–30.0)
                  </label>
                  <input
                    id="draft-weight-kg"
                    type="number"
                    step="0.05"
                    value={activeDraft.weight_kg ?? ''}
                    onChange={(e) =>
                      handleFieldChange({ weight_kg: parseNullableNumber(e.target.value) })
                    }
                    placeholder="Not spoken"
                    className={`w-full min-h-[44px] px-3.5 py-2 text-sm font-mono tabular-nums font-medium rounded-xl text-slate-900 focus:bg-white focus:outline-none ${
                      liveGuardrails.some((g) => g.field === 'weight_kg')
                        ? 'bg-red-50/70 border border-red-400 focus:border-red-600'
                        : 'bg-slate-50 border border-slate-200 focus:border-teal-600'
                    }`}
                  />
                </div>

                <div>
                  <label
                    htmlFor="draft-height-cm"
                    className="block text-xs font-medium text-slate-600 mb-1.5"
                  >
                    Height in cm (कद · WHO 45–125)
                  </label>
                  <input
                    id="draft-height-cm"
                    type="number"
                    step="0.5"
                    value={activeDraft.height_cm ?? ''}
                    onChange={(e) =>
                      handleFieldChange({ height_cm: parseNullableNumber(e.target.value) })
                    }
                    placeholder="Not spoken"
                    className={`w-full min-h-[44px] px-3.5 py-2 text-sm font-mono tabular-nums font-medium rounded-xl text-slate-900 focus:bg-white focus:outline-none ${
                      liveGuardrails.some((g) => g.field === 'height_cm')
                        ? 'bg-red-50/70 border border-red-400 focus:border-red-600'
                        : 'bg-slate-50 border border-slate-200 focus:border-teal-600'
                    }`}
                  />
                </div>

                {/* Age Group Selector */}
                <div>
                  <span className="block text-xs font-medium text-slate-600 mb-1.5">
                    Age Group (उम्र वर्ग)
                  </span>
                  <div className="flex flex-wrap gap-1.5 p-1 bg-[#F5F5F7] rounded-xl">
                    {AGE_GROUPS.map((ag) => (
                      <button
                        key={ag.value}
                        type="button"
                        onClick={() => handleFieldChange({ age_group: ag.value })}
                        aria-pressed={activeDraft.age_group === ag.value}
                        className={`flex-1 min-w-[68px] min-h-[40px] px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                          activeDraft.age_group === ag.value
                            ? 'bg-teal-700 text-white shadow-xs font-semibold'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {ag.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Ration Selector */}
                <div>
                  <span className="block text-xs font-medium text-slate-600 mb-1.5">
                    Ration Given (राशन)
                  </span>
                  <div className="flex flex-wrap gap-1.5 p-1 bg-[#F5F5F7] rounded-xl">
                    {RATIONS.map((r) => (
                      <button
                        key={r.value}
                        type="button"
                        onClick={() => handleFieldChange({ ration_given: r.value })}
                        aria-pressed={activeDraft.ration_given === r.value}
                        className={`flex-1 min-w-[68px] min-h-[40px] px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                          activeDraft.ration_given === r.value
                            ? 'bg-teal-700 text-white shadow-xs font-semibold'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {r.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {validationError && (
                <p role="alert" className="text-xs font-medium text-red-700">
                  {validationError}
                </p>
              )}

              {/* Primary Confirmation CTA */}
              <div className="pt-3 border-t border-slate-100 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
                <p className="text-xs text-slate-500">
                  {hasWhoRangeError
                    ? 'WHO range warning active — verify reading or save with flag.'
                    : 'Ready for Poshan Tracker list.'}
                </p>
                <button
                  type="button"
                  onClick={handleConfirm}
                  className={`min-h-[48px] px-6 py-2.5 rounded-xl text-sm font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap transition-colors cursor-pointer ${
                    hasWhoRangeError
                      ? 'bg-amber-600 hover:bg-amber-700 text-white'
                      : 'bg-teal-700 hover:bg-teal-800 text-white'
                  }`}
                >
                  <Check className="w-4 h-4" aria-hidden="true" />
                  {hasWhoRangeError ? 'Save Anyway (Flagged)' : 'Confirm & Save (सही है)'}
                </button>
              </div>
            </div>
          ) : (
            /* Idle State: Centre Child Roster Reference */
            <div className="bg-white border border-black/[0.06] squircle-card p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    Centre Child Roster ({roster.length})
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Used for duplicate name checks · Tap any child to log a visit manually
                  </p>
                </div>
              </div>

              <div className="divide-y divide-slate-100">
                {roster.map((child) => (
                  <button
                    key={child.id}
                    type="button"
                    onClick={() =>
                      onStartManualDraft({
                        child_name: child.child_name,
                        mother_name: child.mother_name,
                        age_group: child.age_group,
                        weight_kg: child.last_weight_kg ?? null,
                        height_cm: child.last_height_cm ?? null,
                        ration_given: 'THR',
                      })
                    }
                    className="w-full min-h-[56px] py-3 px-2 -mx-2 rounded-xl hover:bg-slate-50 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 truncate">
                        {child.child_name}
                      </p>
                      <p className="text-xs text-slate-500 truncate">
                        Maa: {child.mother_name} · {child.age_group}
                      </p>
                    </div>
                    <div className="text-right shrink-0 font-mono tabular-nums text-xs text-slate-600">
                      <span>{child.last_weight_kg != null ? `${child.last_weight_kg} kg` : '--'}</span>
                      <span className="mx-1.5 text-slate-300">/</span>
                      <span>{child.last_height_cm != null ? `${child.last_height_cm} cm` : '--'}</span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Floating Offline Queue Toast (prevents layout shift) */}
      {queueToast && (
        <div
          role="status"
          data-testid="queue-toast"
          className="fixed bottom-20 md:bottom-6 right-4 left-4 md:left-auto md:max-w-md z-50 flex items-center gap-2 px-4 py-3 rounded-xl bg-teal-50 border border-teal-200 text-xs sm:text-sm font-medium text-teal-900 shadow-lg shadow-slate-900/10"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0 text-teal-700" aria-hidden="true" />
          <span>{queueToast}</span>
        </div>
      )}
    </div>
  );
};
