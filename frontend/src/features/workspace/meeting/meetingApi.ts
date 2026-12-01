import { apiFetch, API_URL } from '../../../services/apiClient';
import type { File as WorkspaceFile } from '../../../types';

export type Language = 'auto' | 'en' | 'ms';
export type RecordingStatus = {
  state: 'queued' | 'running' | 'failed' | 'ready';
  draft: { start: number; text: string }[] | null;
  transcriptId: number | null;
};

export async function recordingRequest(workspace: string, id: string, path = '', options: RequestInit = {}) {
  const res = await apiFetch(`${API_URL}/workspaces/${workspace}/recordings/${id}${path}`, options);
  if (!res.ok) {
    const payload = await res.json().catch(() => null);
    throw new Error(payload?.error || `Recording request failed (${res.status}).`);
  }
  return res;
}

export const jsonPost = (body: object): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

const chunkBytes = 256 * 1024;
export class MeetingUpload {
  private readonly id = crypto.randomUUID();
  private readonly controller = new AbortController();
  private parts: BlobPart[] = [];
  private pendingBytes = 0;
  private queue: Blob[] = [];
  private sequence = 0;
  private total = 0;
  private started = false;
  private draining?: Promise<void>;
  private retryTimer?: number;
  private stopped = false;

  private readonly workspace: string;
  private readonly language: Language;
  private readonly report: (message: string) => void;

  constructor(workspace: string, language: Language, report: (message: string) => void) {
    this.workspace = workspace;
    this.language = language;
    this.report = report;
  }

  append(part: ArrayBuffer) {
    this.parts.push(part);
    this.pendingBytes += part.byteLength;
    this.total += part.byteLength;
    if (this.pendingBytes >= chunkBytes) {
      const all = new Blob(this.parts);
      let offset = 0;
      while (all.size - offset >= chunkBytes) {
        this.queue.push(all.slice(offset, offset + chunkBytes));
        offset += chunkBytes;
      }
      this.pendingBytes = all.size - offset;
      this.parts = this.pendingBytes ? [all.slice(offset)] : [];
      this.pump();
    }
  }

  private request(path: string, options: RequestInit) {
    return recordingRequest(this.workspace, this.id, path, {
      ...options,
      signal: AbortSignal.any([this.controller.signal, AbortSignal.timeout(60000)]),
    });
  }

  private pump() {
    if (this.draining) return this.draining;
    this.draining = this.send().finally(() => {
      this.draining = undefined;
    });
    // During capture a failed chunk stays at the head of the queue for retry.
    void this.draining.catch(() => {
      if (!this.controller.signal.aborted) {
        this.report('Upload interrupted. Audio is buffered in this tab.');
        if (!this.stopped) {
          window.clearTimeout(this.retryTimer);
          this.retryTimer = window.setTimeout(() => this.pump(), 3000);
        }
      }
    });
    return this.draining;
  }

  private async send() {
    if (!this.started) {
      await this.request('/start', jsonPost({ language: this.language }));
      this.started = true;
    }
    while (this.queue.length) {
      let body = this.queue[0];
      const headers: Record<string, string> = { 'Content-Type': 'application/octet-stream' };
      if (typeof CompressionStream !== 'undefined') {
        body = await new Response(body.stream().pipeThrough(new CompressionStream('gzip'))).blob();
        headers['Content-Encoding'] = 'gzip';
      }
      await this.request('/chunks/' + this.sequence, { method: 'PUT', headers, body });
      this.sequence++;
      this.queue.shift();
      this.report('Uploading to workspace');
    }
  }

  async finish(expected: number): Promise<WorkspaceFile> {
    this.stopped = true;
    window.clearTimeout(this.retryTimer);
    if (!expected || expected !== this.total) throw new Error('Audio capture was incomplete.');
    if (this.parts.length) {
      this.queue.push(new Blob(this.parts));
      this.parts = [];
    }
    await this.pump();
    const response = await this.request('/finish', jsonPost({ bytes: expected }));
    return response.json();
  }

  discard() {
    this.stopped = true;
    window.clearTimeout(this.retryTimer);
    this.controller.abort();
    this.parts = [];
    this.queue = [];
    void recordingRequest(this.workspace, this.id, '', { method: 'DELETE' }).catch(() => {});
  }
}
