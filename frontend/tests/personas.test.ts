import assert from 'node:assert/strict';
import test from 'node:test';
import { deploymentPersonas, normalizePersonaName } from '../src/features/workspace/utils/personas.ts';

test('normalizePersonaName keeps the Zenova personas', () => {
  assert.equal(normalizePersonaName('qwen-4'), 'qwen-4');
  assert.equal(normalizePersonaName('qwen-image-2.1'), 'qwen-image-2.1');
  assert.equal(normalizePersonaName('something-else'), 'fast');
});

test('Zenova options require an explicit deployment opt-in', () => {
  assert.deepEqual(deploymentPersonas(null).map((persona) => persona.name), ['fast', 'lite', 'pro']);
  assert.deepEqual(deploymentPersonas({ zenovaEnabled: 'true' }).map((persona) => persona.name), ['fast', 'lite', 'pro']);
  assert.deepEqual(deploymentPersonas({ zenovaEnabled: true }).map((persona) => persona.name),
    ['fast', 'lite', 'pro', 'qwen-4', 'qwen-image-2.1']);
});
