import React from 'react';
import {
  AlertCircle,
  CloudUpload,
  Inbox,
  PenLine,
  RefreshCw,
  Trash2,
  WifiOff,
} from 'lucide-react';
import { formatTimeShort } from '../core/poshan';
import type { QueuedVoiceNote } from '../core/types';
import { formatFriendlySyncError } from '../utils/errorMessages';

interface PendingSyncScreenProps {
  queue: QueuedVoiceNote[];
  isOffline: boolean;
  apiKeyConfigured: boolean | null;
  syncingIds: string[];
  onSyncItem: (item: QueuedVoiceNote) => Promise<void>;
  onSyncAll: () => Promise<void>;
  onFillManually: (item: QueuedVoiceNote) => void;
  onDeleteItem: (id: string) => void;
  onGoToRecord: () => void;
}

export const PendingSyncScreen: React.FC<PendingSyncScreenProps> = ({
  queue,
  isOffline,
  apiKeyConfigured,
  syncingIds,
  onSyncItem,
  onSyncAll,
  onFillManually,
  onDeleteItem,
  onGoToRecord,
}) => {
  const canAiSync = !isOffline && apiKeyConfigured !== false && queue.length > 0;
  const isAnySyncing = syncingIds.length > 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
            Offline Pending Sync
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            {queue.length} {queue.length === 1 ? 'voice note' : 'voice notes'} saved locally on
            device · {isOffline ? 'Currently Offline' : 'Online Ready'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => void onSyncAll()}
          disabled={!canAiSync || isAnySyncing}
          className="min-h-[44px] px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer"
        >
          <RefreshCw
            className={`w-4 h-4 ${isAnySyncing ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          {isAnySyncing ? 'Syncing Queue...' : 'Sync All with AI'}
        </button>
      </div>

      {isOffline && queue.length > 0 && (
        <div className="flex items-start gap-2.5 p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs sm:text-sm text-amber-950">
          <WifiOff className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" aria-hidden="true" />
          <span>
            You are in Offline Queue mode. Switch back to <strong>Online AI</strong> on the Record
            screen when network returns to extract these clips automatically, or tap{' '}
            <strong>Fill Manually</strong> on any note now.
          </span>
        </div>
      )}

      {queue.length === 0 ? (
        <div className="bg-white border border-black/[0.06] squircle-card p-10 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-[#F5F5F7] text-slate-500 flex items-center justify-center mx-auto">
            <Inbox className="w-6 h-6" aria-hidden="true" />
          </div>
          <h2 className="text-base font-semibold text-slate-900">No Pending Offline Notes</h2>
          <p className="text-sm text-slate-500 max-w-md mx-auto">
            All recorded voice notes have been extracted or cleared. Recordings made in Offline
            Queue mode appear here safely until synced.
          </p>
          <div className="pt-2">
            <button
              type="button"
              onClick={onGoToRecord}
              className="min-h-[44px] px-5 py-2 squircle-control bg-slate-900 hover:bg-slate-800 text-white text-sm font-medium transition-colors cursor-pointer"
            >
              Back to Record
            </button>
          </div>
        </div>
      ) : (
        <div
          className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start"
          data-testid="pending-queue-list"
        >
          {queue.map((item) => {
            const isSyncing = syncingIds.includes(item.id);
            const friendlyError = item.errorMessage
              ? formatFriendlySyncError(item.errorMessage)
              : null;
            return (
              <article
                key={item.id}
                className="bg-white border border-black/[0.06] squircle-card p-5 flex flex-col gap-4"
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                    <span className="font-mono tabular-nums">
                      {formatTimeShort(item.createdAt)} · {item.durationSec}s
                    </span>
                    <span
                      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                        isSyncing
                          ? 'bg-teal-50 text-teal-800'
                          : item.status === 'error'
                            ? 'bg-amber-50 text-amber-800'
                            : 'bg-[#F5F5F7] text-slate-700'
                      }`}
                    >
                      {isSyncing
                        ? 'Syncing...'
                        : item.status === 'error'
                          ? 'Needs Retry'
                          : item.audioDataUrl
                            ? 'Audio Clip · Offline'
                            : 'Voice Note · Offline'}
                    </span>
                  </div>

                  {item.transcript && (
                    <p className="text-sm font-medium text-slate-900 leading-relaxed bg-[#F5F5F7] border border-black/[0.05] rounded-xl p-3">
                      &ldquo;{item.transcript}&rdquo;
                    </p>
                  )}

                  {item.audioDataUrl && (
                    <audio
                      controls
                      src={item.audioDataUrl}
                      className="w-full h-10"
                      aria-label={`Recorded offline clip from ${formatTimeShort(item.createdAt)}`}
                    />
                  )}

                  {friendlyError && (
                    <div
                      role="alert"
                      className="flex items-start gap-2 text-xs text-amber-950 bg-amber-50/90 border border-amber-200/90 rounded-xl p-3 leading-relaxed"
                    >
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" aria-hidden="true" />
                      <span>{friendlyError}</span>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-black/[0.05]">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={isOffline || apiKeyConfigured === false || isSyncing}
                      onClick={() => void onSyncItem(item)}
                      aria-label={`Extract voice note from ${formatTimeShort(item.createdAt)} with AI`}
                      className="min-h-[40px] px-4 py-1.5 rounded-full bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold shadow-xs inline-flex items-center gap-1.5 whitespace-nowrap active:scale-[0.98] disabled:bg-teal-100 disabled:text-teal-700/60 disabled:shadow-none disabled:cursor-not-allowed transition-all cursor-pointer"
                    >
                      <CloudUpload className="w-3.5 h-3.5" aria-hidden="true" />
                      {isSyncing
                        ? 'Extracting...'
                        : item.status === 'error'
                          ? 'Retry AI'
                          : 'Extract with AI'}
                    </button>

                    <button
                      type="button"
                      onClick={() => onFillManually(item)}
                      aria-label={`Fill draft manually for note from ${formatTimeShort(item.createdAt)}`}
                      className="min-h-[40px] px-3.5 py-1.5 rounded-full bg-white hover:bg-slate-50 border border-black/[0.1] text-slate-700 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap active:scale-[0.98] transition-all cursor-pointer"
                    >
                      <PenLine className="w-3.5 h-3.5" aria-hidden="true" />
                      Fill Manually
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => onDeleteItem(item.id)}
                    aria-label={`Delete queued note from ${formatTimeShort(item.createdAt)}`}
                    className="min-h-[40px] min-w-[40px] rounded-full text-slate-400 hover:text-red-700 hover:bg-red-50 flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
