import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizePersonaName } from '../src/features/workspace/utils/personas.ts';

test('normalizePersonaName keeps the Zenova personas', () => {
  assert.equal(normalizePersonaName('qwen-4'), 'qwen-4');
  assert.equal(normalizePersonaName('qwen-image-2.1'), 'qwen-image-2.1');
  assert.equal(normalizePersonaName('something-else'), 'fast');
});
