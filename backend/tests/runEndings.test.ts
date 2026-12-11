import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildTerminalConversationSummary,
  plainRunError,
  shouldFailResumedRunForIdle,
  textAfterCompletionFailure,
} from '../src/services/agent-runs/lifecycle';

test('an empty run says so, unless it produced something the user can see', () => {
  assert.match(buildTerminalConversationSummary('completed'), /without writing a reply/);
  const file = { toolEvents: [{ id: '1', name: 'write_file', status: 'completed', startedAt: '', outputFiles: [{ path: '/a.md' }] }] };
  for (const visible of [file, { workflowActions: [{}] }, { pendingInterrupt: {} }]) {
    assert.equal(buildTerminalConversationSummary('completed', undefined, visible as never), 'Completed successfully.');
  }
  assert.equal(buildTerminalConversationSummary('cancelled'), 'The run was stopped.');
  assert.equal(buildTerminalConversationSummary('failed', 'x'), 'The run failed: x');
});

test('a finished answer is kept when the run fails after it, with the reason added', () => {
  const kept = textAfterCompletionFailure('The full assessment.\n', 'Failed to commit generated workspace files: path changed');
  assert.match(kept, /^The full assessment\.\n\n---\n\*The run did not complete: Lumo could not save the files/);
  assert.doesNotMatch(kept, /commit|path changed/);
  assert.equal(textAfterCompletionFailure('  ', 'x'), 'The run did not complete: x');
});

test('common failures are explained in plain words, others are kept as they are', () => {
  const cases: Array<[string, RegExp]> = [
    ["Error calling model 'gemini-3.5-flash' (Too Many Requests): 429 Too Many Requests.", /Gemini.*busy or unavailable/],
    ["Error calling model 'gemini-3.5-flash' (Service Unavailable): 503", /Gemini.*busy or unavailable/],
    ['Failed to commit generated workspace files: Artifact path changed concurrently: a.docx', /could not save the files/],
    ['Agent run stalled without a terminal event. Please retry the run.', /stopped responding/],
    ['Agent stalled after human clarification. No tool call, token, interrupt, or completion was emitted', /did not continue after your answer/],
    ['Clarification response was not consumed. The same clarification was emitted again.', /same question again/],
    ['Unable to reach the agent service (ECONNRESET).', /lost its connection/],
    ['write EPIPE', /lost its connection/],
    ['Agent stream aborted before completion', /lost its connection/],
  ];
  for (const [error, plain] of cases) {
    assert.match(plainRunError(error), plain, error);
    assert.doesNotMatch(plainRunError(error), /ECONNRESET|EPIPE|terminal event|clarification response|commit/i, error);
  }
  for (const error of ['Lumo could not process an attached file.', "Error calling model 'gemini-3.5-flash' (Forbidden): 403", 'Something else']) {
    assert.equal(plainRunError(error), error);
  }
});

test('a resumed run gets ten minutes of silence before it counts as stalled', () => {
  const resumePayload = { response: { message: 'ok' } } as never;
  const idle = (minutes: number) => shouldFailResumedRunForIdle({
    resumePayload, activeToolCalls: 0, lastRealActivityAt: 0, now: minutes * 60_000,
  });
  assert.equal(idle(3), false);
  assert.equal(idle(11), true);
});

test('a technical limit error is explained in plain words, other errors are kept', () => {
  const text = buildTerminalConversationSummary('failed', 'Agent stopped after reaching the LangGraph recursion limit of 2000 steps. Original error: x');
  assert.match(text, /^The run failed: Lumo reached its work limit/);
  assert.doesNotMatch(text, /LangGraph|recursion/i);
  assert.equal(plainRunError('Agent run paused.'), 'Agent run paused.');
  assert.equal(buildTerminalConversationSummary('failed'), 'The run failed.');
});
