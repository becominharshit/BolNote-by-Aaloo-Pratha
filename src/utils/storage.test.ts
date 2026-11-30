import assert from 'node:assert/strict';
import test from 'node:test';
import type { ChildVisit, ChildVisitDraft } from '../core/types';
import {
  createConfirmedVisit,
  extractBase64FromDataUrl,
  loadOfflineQueue,
  loadVisits,
  markQueueItemExtracted,
  removeQueueItemById,
  restoreQueueItemFromDiscardedDraft,
  safeWriteJson,
  saveOfflineQueue,
  saveVisits,
  STORAGE_KEYS,
  type OfflineQueueItem,
  type StorageLike,
} from './storage';

function createMemoryStorage(initial: Record<string, string> = {}): StorageLike & {
  store: Map<string, string>;
} {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    store,
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

test('extractBase64FromDataUrl handles MIME parameters (Chrome/Android webm;codecs=opus)', () => {
  const out = extractBase64FromDataUrl('data:audio/webm;codecs=opus;base64,GkXfo59C');
  assert.equal(out.base64, 'GkXfo59C');
  assert.equal(out.mimeType, 'audio/webm');
});

test('extractBase64FromDataUrl handles plain data URLs (Safari audio/mp4)', () => {
  const out = extractBase64FromDataUrl('data:audio/mp4;base64,AAAAIGZ0eXA=');
  assert.equal(out.base64, 'AAAAIGZ0eXA=');
  assert.equal(out.mimeType, 'audio/mp4');
});

test('extractBase64FromDataUrl passes raw base64 through unchanged', () => {
  const out = extractBase64FromDataUrl('GkXfo59C');
  assert.equal(out.base64, 'GkXfo59C');
  assert.equal(out.mimeType, 'audio/webm');
});

test('safeWriteJson returns QUOTA_EXCEEDED without wiping existing visits', () => {
  const existingVisit: ChildVisit = {
    id: 'v-existing-1',
    child_name: 'Aarav',
    mother_name: 'Sunita Devi',
    age_group: '6m-3y',
    weight_kg: 8.5,
    height_cm: 72,
    ration_given: 'THR',
    confidence: 0.95,
    readback_hindi: 'आरव, सही है?',
    recordedAt: '2026-11-30T09:00:00.000Z',
    confirmedAt: '2026-11-30T09:01:00.000Z',
    guardrailNotes: [],
  };
  const mem = createMemoryStorage({
    [STORAGE_KEYS.VISITS]: JSON.stringify([existingVisit]),
  });

  const quotaStorage: StorageLike = {
    getItem: (key) => mem.getItem(key),
    setItem: () => {
      throw new DOMException('Storage quota exceeded', 'QuotaExceededError');
    },
  };

  const newVisit: ChildVisit = { ...existingVisit, id: 'v-new-2', child_name: 'Pihu' };
  const result = saveVisits([newVisit, existingVisit], quotaStorage);

  assert.deepEqual(result, { ok: false, error: 'QUOTA_EXCEEDED' });
  const persisted = loadVisits(quotaStorage);
  assert.equal(persisted.length, 1);
  assert.equal(persisted[0].id, 'v-existing-1');
  assert.equal(persisted[0].child_name, 'Aarav');
});

test('safeWriteJson distinguishes generic storage errors from quota errors', () => {
  const brokenStorage: StorageLike = {
    getItem: () => null,
    setItem: () => {
      throw new Error('SecurityError: storage disabled');
    },
  };
  const res = safeWriteJson('k', { hello: 1 }, brokenStorage);
  assert.deepEqual(res, { ok: false, error: 'STORAGE_ERROR' });
});

test('sourceAudioDataUrl is stripped on visit confirmation and saveVisits', () => {
  const draftWithAudio: ChildVisitDraft = {
    id: 'draft-1',
    child_name: 'Meera',
    mother_name: 'Kamla',
    age_group: '6m-3y',
    weight_kg: 9.2,
    height_cm: 75,
    ration_given: 'HCM',
    confidence: 1,
    readback_hindi: 'मीरा, सही है?',
    sourceQueueId: 'q-1',
    entryMode: 'manual',
    sourceAudioDataUrl: 'data:audio/webm;codecs=opus;base64,GkXfo59CAAAA',
    recordedAt: '2026-11-30T10:00:00.000Z',
  };

  const confirmed = createConfirmedVisit(draftWithAudio, [], '2026-11-30T10:02:00.000Z');
  assert.equal('sourceAudioDataUrl' in confirmed, false);
  assert.equal(confirmed.confirmedAt, '2026-11-30T10:02:00.000Z');

  const mem = createMemoryStorage();
  const dirtyVisit = {
    ...confirmed,
    sourceAudioDataUrl: 'data:audio/webm;base64,SHOULD_BE_STRIPPED',
  } as ChildVisit;
  const saveRes = saveVisits([dirtyVisit], mem);
  assert.deepEqual(saveRes, { ok: true });

  const reloaded = loadVisits(mem);
  assert.equal('sourceAudioDataUrl' in reloaded[0], false);
});

test('saveOfflineQueue strips inline audioDataUrl while keeping legacy read compatibility', () => {
  const mem = createMemoryStorage();
  const items: OfflineQueueItem[] = [
    {
      id: 'q-audio-1',
      createdAt: '2026-11-30T10:00:00.000Z',
      durationSec: 5,
      audioDataUrl: 'data:audio/webm;codecs=opus;base64,GkXfo59C',
      mimeType: 'audio/webm;codecs=opus',
      status: 'queued',
    },
  ];

  const writeRes = saveOfflineQueue(items, mem);
  assert.deepEqual(writeRes, { ok: true });

  const rawSaved = mem.getItem(STORAGE_KEYS.QUEUE) ?? '';
  assert.equal(rawSaved.includes('GkXfo59C'), false);
  const parsed = loadOfflineQueue(mem);
  assert.equal(parsed[0].hasAudio, true);
  assert.equal(parsed[0].audioDataUrl, undefined);

  // Legacy localStorage payload still carries inline audioDataUrl
  const legacyMem = createMemoryStorage({
    [STORAGE_KEYS.QUEUE]: JSON.stringify(items),
  });
  const legacyLoaded = loadOfflineQueue(legacyMem);
  assert.equal(legacyLoaded[0].audioDataUrl, 'data:audio/webm;codecs=opus;base64,GkXfo59C');
  assert.equal(legacyLoaded[0].hasAudio, true);
});

test('queue item lifecycle: queued -> extracted -> queued on discard -> removed on confirm', () => {
  const initial: OfflineQueueItem[] = [
    {
      id: 'q-1',
      createdAt: '2026-11-30T10:00:00.000Z',
      durationSec: 4,
      transcript: 'Aarav weight 8.5 kg',
      status: 'queued',
    },
    {
      id: 'q-2',
      createdAt: '2026-11-30T10:01:00.000Z',
      durationSec: 6,
      transcript: 'Pihu weight 9 kg',
      status: 'queued',
    },
  ];

  const afterExtract = markQueueItemExtracted(initial, 'q-1');
  assert.equal(afterExtract.length, 2);
  assert.equal(afterExtract[0].status, 'extracted');
  assert.equal(afterExtract[1].status, 'queued');

  const afterDiscard = restoreQueueItemFromDiscardedDraft(afterExtract, 'q-1');
  assert.equal(afterDiscard.length, 2);
  assert.equal(afterDiscard[0].status, 'queued');

  const afterSecondExtract = markQueueItemExtracted(afterDiscard, 'q-1');
  const afterConfirm = removeQueueItemById(afterSecondExtract, 'q-1');
  assert.equal(afterConfirm.length, 1);
  assert.equal(afterConfirm[0].id, 'q-2');
});
