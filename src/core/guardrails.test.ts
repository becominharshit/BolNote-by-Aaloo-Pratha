import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyFieldPatch,
  evaluateWhoGuardrails,
  WHO_HEIGHT_MAX_CM,
  WHO_HEIGHT_MIN_CM,
  WHO_WEIGHT_MAX_KG,
  WHO_WEIGHT_MIN_KG,
} from './guardrails';
import { SEED_ROSTER } from './seedData';
import type { ChildVisitDraft } from './types';

function makeDraft(overrides: Partial<ChildVisitDraft> = {}): ChildVisitDraft {
  return {
    id: 'draft-1',
    child_name: 'Rohan',
    mother_name: 'Geeta Devi',
    age_group: '3y-6y',
    weight_kg: 12.5,
    height_cm: 92,
    ration_given: 'HCM',
    confidence: 0.92,
    readback_hindi: 'रोहन, वजन 12.5 किलो। सही है?',
    recordedAt: '2026-11-29T10:00:00.000Z',
    ...overrides,
  };
}

test('WHO guardrails pass for normal 0-60m measurements and exact boundaries', () => {
  const normal = evaluateWhoGuardrails(makeDraft(), SEED_ROSTER);
  assert.equal(normal.length, 0);

  const minBounds = evaluateWhoGuardrails(
    makeDraft({ weight_kg: WHO_WEIGHT_MIN_KG, height_cm: WHO_HEIGHT_MIN_CM }),
    SEED_ROSTER
  );
  assert.equal(minBounds.length, 0);

  const maxBounds = evaluateWhoGuardrails(
    makeDraft({ weight_kg: WHO_WEIGHT_MAX_KG, height_cm: WHO_HEIGHT_MAX_CM }),
    SEED_ROSTER
  );
  assert.equal(maxBounds.length, 0);

  const nulls = evaluateWhoGuardrails(
    makeDraft({ weight_kg: null, height_cm: null }),
    SEED_ROSTER
  );
  assert.equal(nulls.length, 0);
});

test('WHO guardrails flag out-of-range weight (< 1.5 kg or > 30.0 kg)', () => {
  const lowWeight = evaluateWhoGuardrails(makeDraft({ weight_kg: 1.2 }), SEED_ROSTER);
  assert.equal(lowWeight.length, 1);
  assert.equal(lowWeight[0].code, 'WHO_WEIGHT_LOW');
  assert.equal(lowWeight[0].severity, 'error');

  const highWeight = evaluateWhoGuardrails(makeDraft({ weight_kg: 32.5 }), SEED_ROSTER);
  assert.equal(highWeight.length, 1);
  assert.equal(highWeight[0].code, 'WHO_WEIGHT_HIGH');
  assert.equal(highWeight[0].severity, 'error');
});

test('WHO guardrails flag out-of-range height (< 45.0 cm or > 125.0 cm)', () => {
  const lowHeight = evaluateWhoGuardrails(makeDraft({ height_cm: 42 }), SEED_ROSTER);
  assert.equal(lowHeight.length, 1);
  assert.equal(lowHeight[0].code, 'WHO_HEIGHT_LOW');

  const highHeight = evaluateWhoGuardrails(makeDraft({ height_cm: 130 }), SEED_ROSTER);
  assert.equal(highHeight.length, 1);
  assert.equal(highHeight[0].code, 'WHO_HEIGHT_HIGH');
});

test('duplicate child name guardrail triggers when mother_name is missing and clears once mother is set', () => {
  const missingMother = evaluateWhoGuardrails(
    makeDraft({ child_name: 'Aarav', mother_name: null }),
    SEED_ROSTER
  );
  assert.equal(missingMother.length, 1);
  assert.equal(missingMother[0].code, 'DUPLICATE_CHILD_NAME');
  assert.deepEqual(missingMother[0].candidate_mothers, ['Sunita Devi', 'Kavita Yadav']);

  const withMother = evaluateWhoGuardrails(
    makeDraft({ child_name: 'Aarav', mother_name: 'Sunita Devi' }),
    SEED_ROSTER
  );
  assert.equal(withMother.length, 0);

  const uniqueChildNoMother = evaluateWhoGuardrails(
    makeDraft({ child_name: 'Rohan', mother_name: null }),
    SEED_ROSTER
  );
  assert.equal(uniqueChildNoMother.length, 0);
});

test('applyFieldPatch updates numeric, enum, and string fields cleanly', () => {
  const draft = makeDraft({ weight_kg: 8.5, ration_given: 'THR' });
  const patchedWeight = applyFieldPatch(draft, 'weight_kg', '8.2', 'वजन 8.2 किलो किया। सही है?');
  assert.equal(patchedWeight.weight_kg, 8.2);
  assert.equal(patchedWeight.readback_hindi, 'वजन 8.2 किलो किया। सही है?');

  const patchedRation = applyFieldPatch(patchedWeight, 'ration_given', 'hcm');
  assert.equal(patchedRation.ration_given, 'HCM');

  const clearedHeight = applyFieldPatch(patchedRation, 'height_cm', '');
  assert.equal(clearedHeight.height_cm, null);
});
