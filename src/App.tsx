import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ClipboardList,
  Clock,
  Download,
  Mic,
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
import type {
  ActiveScreen,
  AiToolResult,
  ChildVisit,
  ChildVisitDraft,
  GuardrailIssue,
  QueuedVoiceNote,
  RosterChild,
} from './core/types';
import {
  extractBase64FromDataUrl,
  loadOfflineMode,
  loadOfflineQueue,
  loadRoster,
  loadVisits,
  saveOfflineMode,
  saveOfflineQueue,
  saveVisits,
} from './utils/storage';
import { speakHindi } from './utils/tts';

function createId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export default function App() {
  const [activeScreen, setActiveScreen] = useState<ActiveScreen>('record');
  const [isOffline, setIsOffline] = useState<boolean>(() => loadOfflineMode());
  const [apiKeyConfigured, setApiKeyConfigured] = useState<boolean | null>(null);
  const [visits, setVisits] = useState<ChildVisit[]>(() => loadVisits());
  const [queue, setQueue] = useState<QueuedVoiceNote[]>(() => loadOfflineQueue());
  const [roster] = useState<RosterChild[]>(() => loadRoster());

  const [activeDraft, setActiveDraft] = useState<ChildVisitDraft | null>(null);
  const [activeGuardrails, setActiveGuardrails] = useState<GuardrailIssue[]>([]);
  const [clarificationPrompt, setClarificationPrompt] = useState<{
    reason: string;
    prompt_hindi: string;
  } | null>(null);
  const [extractionError, setExtractionError] = useState<string | null>(null);
  const [isExtracting, setIsExtracting] = useState(false);
  const [syncingIds, setSyncingIds] = useState<string[]>([]);
  const [savedBanner, setSavedBanner] = useState<string | null>(null);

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
    saveOfflineMode(isOffline);
  }, [isOffline]);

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

      const res = await fetch('/api/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioBase64,
          mimeType,
          transcript: payload.transcript,
          roster,
          activeDraft: payload.draftContext ?? null,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        if (data?.code === 'GEMINI_API_KEY_NOT_SET') {
          setApiKeyConfigured(false);
        }
        throw new Error(data?.message || data?.error || 'Extraction request failed');
      }
      return data as AiToolResult;
    },
    [roster]
  );

  const applyAiResultToWorkspace = useCallback(
    (
      result: AiToolResult,
      meta?: { transcript?: string; sourceQueueId?: string }
    ) => {
      if (result.tool === 'log_child_visit') {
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
          transcript: meta?.transcript,
          sourceQueueId: meta?.sourceQueueId,
          recordedAt: new Date().toISOString(),
        };
        setActiveDraft(draft);
        setActiveGuardrails(result.guardrails);
        setClarificationPrompt(null);
        speakHindi(draft.readback_hindi);
        return;
      }

      if (result.tool === 'patch_visit_field') {
        setActiveDraft((prev) => {
          const next =
            result.patchedDraft ??
            (prev
              ? applyFieldPatch(
                  prev,
                  result.args.field,
                  result.args.new_value,
                  result.args.readback_hindi
                )
              : null);
          if (next) {
            setActiveGuardrails(evaluateWhoGuardrails(next, roster));
            speakHindi(next.readback_hindi);
          }
          return next;
        });
        setClarificationPrompt(null);
        return;
      }

      setClarificationPrompt(result.args);
      speakHindi(result.args.prompt_hindi);
    },
    [roster]
  );

  const handleProcessVoiceInput = async (payload: {
    audioDataUrl?: string;
    mimeType?: string;
    durationSec?: number;
    transcript?: string;
  }) => {
    setExtractionError(null);
    setClarificationPrompt(null);
    setIsExtracting(true);
    try {
      const result = await callExtractApi({
        audioDataUrl: payload.audioDataUrl,
        mimeType: payload.mimeType,
        transcript: payload.transcript,
        draftContext: activeDraft,
      });
      applyAiResultToWorkspace(result, { transcript: payload.transcript });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to reach BolNote extraction API.';
      setExtractionError(msg);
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
      const msg = err instanceof Error ? err.message : 'Sync failed';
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

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] text-slate-900">
      {/* Desktop Top Bar (Strict 3-zone Top Bar Contract) */}
      <header className="hidden md:block sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200">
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

          {/* Zone 3: Single primary action */}
          <div className="shrink-0">
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={visits.length === 0}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-45 transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              Export CSV
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Compact Sticky Top Bar (56px) */}
      <header className="md:hidden sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200 h-14 px-4 flex items-center justify-between gap-4">
        <button
          type="button"
          onClick={() => setActiveScreen('record')}
          className="text-lg font-extrabold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
        >
          BolNote
        </button>

        <button
          type="button"
          onClick={() => setActiveScreen('summary')}
          className="min-h-[40px] px-3 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-50 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
        >
          Aaj: {visits.length}
        </button>
      </header>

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
                onClick={() => setIsOffline(true)}
                className="min-h-[36px] px-3 py-1 rounded-lg bg-white border border-amber-300 text-amber-900 text-xs font-semibold hover:bg-amber-100/60 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Use Offline Mode
              </button>
            )}
          </div>
        )}

        {/* Confirmation feedback banner */}
        {savedBanner && (
          <div
            role="status"
            className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-teal-50 border border-teal-200 text-xs sm:text-sm font-medium text-teal-950"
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

        {activeScreen === 'record' && (
          <RecordConfirmScreen
            isOffline={isOffline}
            onToggleOffline={setIsOffline}
            apiKeyConfigured={apiKeyConfigured}
            roster={roster}
            activeDraft={activeDraft}
            activeGuardrails={activeGuardrails}
            clarificationPrompt={clarificationPrompt}
            extractionError={extractionError}
            isExtracting={isExtracting}
            onProcessVoiceInput={handleProcessVoiceInput}
            onQueueCurrentInput={handleQueueCurrentInput}
            onUpdateDraft={(updated) => {
              setActiveDraft(updated);
              setActiveGuardrails(evaluateWhoGuardrails(updated, roster));
            }}
            onConfirmDraft={handleConfirmDraft}
            onDiscardDraft={() => {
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
  );
}
