import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatPoshanCopyAll,
  formatPoshanCsv,
  parseSpokenIndianNumber,
  POSHAN_CSV_HEADERS,
} from './poshan';
import { SEED_VISITS } from './seedData';

test('parseSpokenIndianNumber normalizes Indian fractions and numbers accurately', () => {
  assert.equal(parseSpokenIndianNumber('saadhe aath'), 8.5);
  assert.equal(parseSpokenIndianNumber('paune saat'), 6.75);
  assert.equal(parseSpokenIndianNumber('sawa nau'), 9.25);
  assert.equal(parseSpokenIndianNumber('bahattar'), 72);
  assert.equal(parseSpokenIndianNumber('dedh'), 1.5);
  assert.equal(parseSpokenIndianNumber('8.2'), 8.2);
  assert.equal(parseSpokenIndianNumber('invalid text'), null);
});

test('formatPoshanCsv outputs exact Poshan Tracker column headers and rows', () => {
  const csv = formatPoshanCsv(SEED_VISITS);
  const lines = csv.split('\n');
  assert.equal(lines[0], POSHAN_CSV_HEADERS.join(','));
  assert.equal(lines.length, SEED_VISITS.length + 1);
  assert.ok(lines[1].startsWith('Rohan,Geeta Devi,3y-6y,14.5,99,HCM,'));
});

test('formatPoshanCopyAll formats readable Poshan Tracker summary text', () => {
  const summary = formatPoshanCopyAll(SEED_VISITS, 'AWC #14');
  assert.ok(summary.includes('Aaj ki List (AWC #14'));
  assert.ok(summary.includes('1. Rohan | Geeta Devi | 3y-6y | 14.5 | 99 | HCM'));
  assert.ok(summary.includes('2. Chutki | Savitri Devi | 0-6m | 5.25 | 58.5 | THR'));
});
