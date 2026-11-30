import assert from 'node:assert/strict';
import test from 'node:test';
import { extractBase64FromDataUrl } from './storage';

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
