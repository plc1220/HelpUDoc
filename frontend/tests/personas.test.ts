import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizePersonaName } from '../src/features/workspace/utils/personas.ts';

test('normalizePersonaName keeps the Zenova personas', () => {
  assert.equal(normalizePersonaName('qwen-3.8'), 'qwen-3.8');
  assert.equal(normalizePersonaName('qwen-image'), 'qwen-image');
  assert.equal(normalizePersonaName('something-else'), 'fast');
});
