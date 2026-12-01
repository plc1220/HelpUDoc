import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { types } from 'node:util';
import { runInNewContext } from 'node:vm';

type Processor = {
  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean;
  port: { onmessage: (event: { data: string }) => void };
};

function loadProcessor(maxFrames: number) {
  const messages: unknown[] = [];
  class TestWorkletProcessor {
    port = { onmessage: () => {}, postMessage: (data: unknown) => messages.push(data) };
  }
  let ProcessorClass: (new (options: { processorOptions: { maxFrames: number } }) => Processor) | undefined;
  const source = readFileSync(new URL('../src/features/workspace/meeting/meetingPcmProcessor.js', import.meta.url), 'utf8');
  runInNewContext(source, {
    AudioWorkletProcessor: TestWorkletProcessor,
    registerProcessor(_name: string, ctor: typeof ProcessorClass) {
      ProcessorClass = ctor;
    },
  });
  assert.ok(ProcessorClass);
  const processor = new ProcessorClass({ processorOptions: { maxFrames } });
  return { messages, processor };
}

test('the worklet mixes both sources, emits little-endian PCM, and leaves playback silent', () => {
  const { messages, processor } = loadProcessor(10);
  const output = new Float32Array(2);
  assert.equal(processor.process([
    [Float32Array.of(1, -1)],
    [Float32Array.of(0, -1)],
  ], [[output]]), true);
  processor.port.onmessage({ data: 'stop' });

  assert.deepEqual([...output], [0, 0]);
  const [pcm, status] = messages;
  assert.equal(status, 'stopped');
  assert.ok(types.isArrayBuffer(pcm));
  assert.deepEqual([...new Uint8Array(pcm)], [255, 63, 0, 128]);
});

test('the worklet enforces its exact frame limit and flushes the last partial chunk', () => {
  const { messages, processor } = loadProcessor(3);
  const block = Float32Array.of(0.5, 0.5);
  assert.equal(processor.process([[block]], [[new Float32Array(2)]]), true);
  assert.equal(processor.process([[block]], [[new Float32Array(2)]]), false);
  const [pcm, status] = messages;
  assert.equal(status, 'limit');
  assert.ok(types.isArrayBuffer(pcm));
  assert.equal(pcm.byteLength, 6);
  processor.port.onmessage({ data: 'stop' });
  assert.deepEqual(messages.slice(1), ['limit']);
});
