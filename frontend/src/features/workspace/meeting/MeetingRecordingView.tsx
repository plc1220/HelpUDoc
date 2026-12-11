import { useEffect, useRef, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { TextArea } from '@astryxdesign/core/TextArea';
import { apiFetch } from '../../../services/apiClient';
import { getFileDownloadUrl, getFileContent } from '../../../services/fileApi';
import { jsonPost, recordingRequest, type RecordingStatus } from './meetingApi';
import type { File as WorkspaceFile } from '../../../types';
import './MeetingTranscriptPanel.css';

type Props = {
  workspace: string;
  file: WorkspaceFile;
  editable: boolean;
  onSaved: (file: WorkspaceFile) => void;
};

function timestamp(seconds: number) {
  return [Math.floor(seconds / 60), Math.floor(seconds % 60)]
    .map((value) => String(value).padStart(2, '0'))
    .join(':');
}

export function MeetingRecordingView({ workspace, file, editable, onSaved }: Props) {
  const player = useRef<HTMLAudioElement>(null);
  const recording = file.sourceExternalId!;
  const [src, setSrc] = useState('');
  const [audioError, setAudioError] = useState(false);
  const [status, setStatus] = useState<RecordingStatus>();
  const [rows, setRows] = useState<NonNullable<RecordingStatus['draft']>>([]);
  const [savedText, setSavedText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [attempt, refresh] = useState(0);
  const [audioAttempt, reloadAudio] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let url = '';
    setAudioError(false);
    setSrc('');
    async function loadAudio() {
      const response = await apiFetch(getFileDownloadUrl(workspace, file.id, 1), { signal: controller.signal });
      if (!response.ok) throw new Error();
      const blob = await response.blob();
      if (!controller.signal.aborted) {
        url = URL.createObjectURL(blob);
        setSrc(url);
      }
    }
    void loadAudio().catch(() => {
      if (!controller.signal.aborted) setAudioError(true);
    });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [workspace, file.id, audioAttempt]);

  useEffect(() => {
    const controller = new AbortController();
    let timer: number;
    async function poll() {
      try {
        const response = await recordingRequest(workspace, recording, '', { signal: controller.signal });
        const current: RecordingStatus = await response.json();
        if (controller.signal.aborted) return;
        setStatus(current);
        setError('');
        if (current.transcriptId) {
          try {
            const saved = await getFileContent(workspace, String(current.transcriptId));
            if (!controller.signal.aborted) setSavedText(saved.content);
          } catch {
            if (!controller.signal.aborted) setError('The saved transcript could not be opened.');
          }
        } else if (current.draft) {
          setRows(current.draft);
        } else if (current.state === 'queued' || current.state === 'running') {
          timer = window.setTimeout(poll, 3000);
        }
      } catch {
        if (!controller.signal.aborted) setError('Could not load the transcript status.');
      }
    }
    void poll();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [workspace, recording, attempt]);

  async function save() {
    setBusy(true);
    setError('');
    const paragraphs = rows
      .filter((row) => row.text.trim())
      .map((row) => `[${timestamp(row.start)}] ${row.text.trim()}`);
    const markdown = ['# ' + file.name.replace(/\.wav$/i, ''), ...paragraphs].join('\n\n');
    try {
      const response = await recordingRequest(workspace, recording, '/transcript', jsonPost({ text: markdown }));
      const saved: WorkspaceFile = await response.json();
      setSavedText(markdown);
      setStatus((current) => current && { ...current, transcriptId: Number(saved.id) });
      onSaved(saved);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Save failed.');
    } finally {
      setBusy(false);
    }
  }

  async function retry() {
    setBusy(true);
    try {
      await recordingRequest(workspace, recording, '/retry', jsonPost({}));
      refresh((value) => value + 1);
    } catch {
      setError('Could not retry transcription.');
    } finally {
      setBusy(false);
    }
  }

  function seekButton(start: number) {
    const label = timestamp(start);
    return (
      <Button
        label={label}
        aria-label={'Play from ' + label}
        variant="ghost"
        size="sm"
        isDisabled={!src}
        onClick={() => {
          if (!player.current) return;
          player.current.currentTime = start;
          void player.current.play().catch(() => {});
        }}
      />
    );
  }

  return (
    <section className="cozy-owl-surface meeting-transcript-panel" aria-label="Meeting recording and transcript">
      <div className="meeting-transcript-panel__layout">
        <header className="meeting-transcript-panel__header">
          <h1>{file.name}</h1>
        </header>
        <audio
          aria-label="Meeting recording"
          controls
          preload="metadata"
          src={src || undefined}
          ref={player}
          onError={() => {
            if (src) setAudioError(true);
          }}
        />
        {audioError && <Button label="Reload audio" onClick={() => reloadAudio((value) => value + 1)} />}
        {error && (
          <div role="alert">
            {error} <Button label="Refresh status" onClick={() => refresh((value) => value + 1)} />
          </div>
        )}
        {(status?.state === 'queued' || status?.state === 'running') && (
          <p role="status">Audio saved. HelpUDoc is transcribing it. You can close this tab and return later.</p>
        )}
        {status?.state === 'failed' && (
          <div className="meeting-transcript-panel__form">
            <p role="status">Transcription failed. You can still play the recording.</p>
            {editable && <Button label="Retry transcription" isDisabled={busy} onClick={() => void retry()} />}
          </div>
        )}
        {status?.state === 'ready' &&
          (status.transcriptId ? (
            <>
              <h2>Saved transcript</h2>
              {savedText.split(/\n\s*\n/).map((paragraph, index) => {
                if (!index && paragraph.startsWith('# ')) return null;
                const match = /^\[(\d+):(\d{2})\]\s+([\s\S]*)$/.exec(paragraph);
                return (
                  <div key={index} className="meeting-transcript-panel__segment">
                    {match && seekButton(Number(match[1]) * 60 + Number(match[2]))}
                    <p>{match ? match[3] : paragraph}</p>
                  </div>
                );
              })}
            </>
          ) : (
            <>
              <h2>Review transcript</h2>
              {!rows.length && <p>No speech was detected.</p>}
              {rows.map((row, index) => (
                <div key={index} className="meeting-transcript-panel__segment">
                  {seekButton(row.start)}
                  <TextArea
                    label={'Transcript at ' + timestamp(row.start)}
                    isLabelHidden
                    width="100%"
                    value={row.text}
                    isDisabled={!editable || busy}
                    onChange={(text) =>
                      setRows((current) => current.map((item, i) => (i === index ? { ...item, text } : item)))
                    }
                  />
                </div>
              ))}
              {editable && (
                <div className="meeting-transcript-panel__actions">
                  <Button
                    label={busy ? 'Saving…' : 'Save transcript'}
                    isDisabled={busy || !rows.some((row) => row.text.trim())}
                    onClick={() => void save()}
                  />
                </div>
              )}
            </>
          ))}
      </div>
    </section>
  );
}
