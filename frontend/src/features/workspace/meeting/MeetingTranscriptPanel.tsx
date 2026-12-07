import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { AlertDialog } from '@astryxdesign/core/AlertDialog';
import { Button } from '@astryxdesign/core/Button';
import { IconButton } from '@astryxdesign/core/IconButton';
import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import { RadioList, RadioListItem } from '@astryxdesign/core/RadioList';
import { AudioLines, Mic, Monitor, Square, X } from 'lucide-react';
import { createMeetingCapture, isMeetingCaptureSupported, MEETING_CAPTURE_MAX_SECONDS } from './meetingCapture';
import { MeetingUpload, type Language } from './meetingApi';
import type { File as WorkspaceFile } from '../../../types';
import './MeetingTranscriptPanel.css';

type Props = {
  workspaceName?: string;
  workspaceId: string;
  onRecorded: (file: WorkspaceFile) => void;
  onUnfinishedChange: (unfinished: boolean) => void;
  onClose: () => void;
};

type AudioSource = 'tab' | 'microphone';
type Capture = ReturnType<typeof createMeetingCapture>;
type Phase =
  | { kind: 'setup' }
  | { kind: 'recording'; startedAt: number }
  | { kind: 'finishing' }
  | { kind: 'uploadFailed'; bytes: number };

const emptyLevels = { tab: 0, microphone: 0 };

function formatTime(seconds: number) {
  const total = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(total / 60);
  const remainder = String(total % 60).padStart(2, '0');
  if (minutes < 60) return `${String(minutes).padStart(2, '0')}:${remainder}`;
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}:${remainder}`;
}

function displayError(error: unknown, fallback: string) {
  return error instanceof Error && error.message.trim() ? error.message : fallback;
}

function AudioInput({
  label,
  icon,
  connected,
  level,
  children,
}: {
  label: string;
  icon: ReactNode;
  connected: boolean;
  level: number;
  children?: ReactNode;
}) {
  return (
    <div className="meeting-transcript-panel__source">
      <div className="meeting-transcript-panel__source-details">
        <div className="meeting-transcript-panel__label">
          {icon}
          {label}
        </div>
        <p>{connected ? 'Connected' : 'Connect to record'}</p>
        {connected && (
          <div className="meeting-transcript-panel__meter">
            <meter aria-label={`${label} level`} min={0} max={1} value={level} />
          </div>
        )}
      </div>
      {children}
    </div>
  );
}

export function MeetingTranscriptPanel({ workspaceId, workspaceName, onRecorded, onUnfinishedChange, onClose }: Props) {
  const headingId = useId();
  const captureRef = useRef<Capture | null>(null);
  const upload = useRef<MeetingUpload | null>(null);
  const pendingActionRef = useRef(false);
  const mountedRef = useRef(false);
  const finishRef = useRef<(() => void) | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: 'setup' });
  const [connected, setConnected] = useState({ tab: false, microphone: false });
  const [connecting, setConnecting] = useState<AudioSource | null>(null);
  const [levels, setLevels] = useState(emptyLevels);
  const [elapsed, setElapsed] = useState(0);
  const [language, setLanguage] = useState<Language>('auto');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [uploadStatus, setUploadStatus] = useState('Buffering audio');
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const hasUnfinishedRecording = phase.kind !== 'setup';
  const recordSupported = isMeetingCaptureSupported();

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      upload.current?.discard();
      upload.current = null;
      captureRef.current?.dispose();
      captureRef.current = null;
    };
  }, []);

  useEffect(() => {
    onUnfinishedChange(hasUnfinishedRecording);
  }, [hasUnfinishedRecording, onUnfinishedChange]);

  useEffect(() => {
    if (!hasUnfinishedRecording) return;
    const warnBeforeLeaving = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', warnBeforeLeaving);
    return () => window.removeEventListener('beforeunload', warnBeforeLeaving);
  }, [hasUnfinishedRecording]);

  useEffect(() => {
    if (phase.kind !== 'setup' && phase.kind !== 'recording') return;
    if (!connected.tab && !connected.microphone) return;

    const update = () => {
      const capture = captureRef.current;
      if (capture) setLevels(capture.readLevels());
      if (phase.kind === 'recording') setElapsed((performance.now() - phase.startedAt) / 1000);
    };
    update();
    const timer = window.setInterval(update, 150);
    return () => window.clearInterval(timer);
  }, [connected.microphone, connected.tab, phase]);

  const finishUpload = async (bytes: number) => {
    const session = upload.current;
    if (!session) return;
    setPhase({ kind: 'finishing' });
    setError('');
    try {
      const file = await session.finish(bytes);
      if (!mountedRef.current || upload.current !== session) return;
      upload.current = null;
      onRecorded(file);
    } catch (e) {
      if (!mountedRef.current) return;
      setError(displayError(e, 'Upload interrupted. Keep this tab open and retry.'));
      setPhase({ kind: 'uploadFailed', bytes });
    }
  };

  const connectSource = async (source: AudioSource) => {
    if (pendingActionRef.current) return;
    pendingActionRef.current = true;
    setError('');
    setNotice('');
    setConnecting(source);
    try {
      const capture =
        captureRef.current ??
        createMeetingCapture({
          onPcm: (part) => upload.current?.append(part),
          onSourceEnded: (endedSource) => {
            if (!mountedRef.current) return;
            setConnected((current) => ({ ...current, [endedSource]: false }));
            const reason = endedSource === 'tab' ? 'Tab sharing stopped.' : 'The microphone disconnected.';
            setNotice(finishRef.current ? `${reason} The recording ended there.` : reason);
            finishRef.current?.();
          },
          onLimitReached: () => {
            if (!mountedRef.current || !finishRef.current) return;
            setNotice(`Recording reached the ${formatTime(MEETING_CAPTURE_MAX_SECONDS)} limit.`);
            finishRef.current?.();
          },
          onRecordingError: (message) => {
            if (!mountedRef.current) return;
            setNotice(message);
            finishRef.current?.();
          },
        });
      captureRef.current = capture;
      if (source === 'tab') await capture.connectTab();
      else await capture.connectMicrophone();
      if (mountedRef.current) setConnected((current) => ({ ...current, [source]: true }));
    } catch (caught) {
      if (mountedRef.current) setError(displayError(caught, 'Could not connect the audio source.'));
    } finally {
      pendingActionRef.current = false;
      if (mountedRef.current) setConnecting(null);
    }
  };

  const stopRecording = async () => {
    const capture = captureRef.current;
    if (!capture || !finishRef.current) return;
    finishRef.current = null;
    setPhase({ kind: 'finishing' });
    let bytes = 0;
    try {
      bytes = await capture.stop();
    } catch (caught) {
      if (mountedRef.current) {
        setError(displayError(caught, 'The recording could not be recovered. Select both inputs to try again.'));
        setPhase({ kind: 'setup' });
      }
    } finally {
      capture.dispose();
      if (captureRef.current === capture) {
        captureRef.current = null;
        if (mountedRef.current) setConnected({ tab: false, microphone: false });
      }
    }
    if (bytes && mountedRef.current) await finishUpload(bytes);
  };

  const startRecording = async () => {
    const capture = captureRef.current;
    if (!capture || pendingActionRef.current) return;
    pendingActionRef.current = true;
    setError('');
    setNotice('');
    try {
      upload.current = new MeetingUpload(workspaceId, language, setUploadStatus);
      await capture.start();
      if (!mountedRef.current) return;
      setElapsed(0);
      finishRef.current = () => void stopRecording();
      setPhase({ kind: 'recording', startedAt: performance.now() });
    } catch (caught) {
      upload.current?.discard();
      upload.current = null;
      capture.dispose();
      if (captureRef.current === capture) captureRef.current = null;
      if (mountedRef.current) {
        setConnected({ tab: false, microphone: false });
        setError(displayError(caught, 'Could not start recording. Connect both audio sources again.'));
      }
    } finally {
      pendingActionRef.current = false;
    }
  };

  const close = () => {
    mountedRef.current = false;
    upload.current?.discard();
    upload.current = null;
    captureRef.current?.dispose();
    captureRef.current = null;
    finishRef.current = null;
    onClose();
  };

  const requestClose = () => {
    if (phase.kind === 'finishing') return;
    if (phase.kind === 'setup') close();
    else setConfirmDiscard(true);
  };

  const isRecording = phase.kind === 'recording';
  const isSetup = phase.kind === 'setup';
  const languageChoice = (
    <RadioList
      label="Spoken language"
      orientation="horizontal"
      size="sm"
      value={language}
      onChange={(value) => {
        if (value === 'auto' || value === 'en' || value === 'ms') setLanguage(value);
      }}
    >
      <RadioListItem label="Auto-detect" value="auto" />
      <RadioListItem label="English" value="en" />
      <RadioListItem label="Bahasa Melayu" value="ms" />
    </RadioList>
  );

  return (
    <section className="cozy-owl-surface meeting-transcript-panel" aria-labelledby={headingId}>
      <div className="meeting-transcript-panel__layout">
        <header className="meeting-transcript-panel__header">
          <div>
            <h1 id={headingId}>Transcribe meeting</h1>
            <p>
              Record a browser tab and your microphone. Audio will be saved to {workspaceName || 'this workspace'}.
            </p>
          </div>
          <IconButton
            label="Close meeting transcription"
            icon={<X size={18} />}
            variant="ghost"
            isDisabled={phase.kind === 'finishing'}
            onClick={requestClose}
          />
        </header>

        {error && (
          <p className="meeting-transcript-panel__notice" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p className="meeting-transcript-panel__notice" role="status">
            {notice}
          </p>
        )}

        {(isSetup || isRecording) && (
          <div
            className={`meeting-transcript-panel__box${isRecording ? ' meeting-transcript-panel__recording' : ''}`}
          >
            {isRecording ? (
              <div className="meeting-transcript-panel__recording-header">
                <div className="meeting-transcript-panel__source">
                  <div role="status">
                    <h2>Recording</h2>
                  </div>
                  <p>{uploadStatus}</p>
                </div>
                <time className="meeting-transcript-panel__timer" dateTime={`PT${Math.floor(elapsed)}S`}>
                  {formatTime(elapsed)}
                </time>
              </div>
            ) : (
              <>
                <h2>Audio sources</h2>
                <p>
                  Select the meeting tab in the browser picker and enable tab audio. Get permission from
                  participants before you record.
                </p>
                <p>
                  You can record up to {Math.floor(MEETING_CAPTURE_MAX_SECONDS / 60)} minutes. The server
                  transcribes the recording after you stop.
                </p>
                {!recordSupported && (
                  <p role="status">
                    Tab recording is unavailable here. Open HelpUDoc in desktop Chrome or Edge over HTTPS.
                  </p>
                )}
              </>
            )}
            <AudioInput
              label="Meeting tab audio"
              icon={<Monitor size={16} aria-hidden />}
              connected={connected.tab}
              level={levels.tab}
            >
              {isSetup && (
                <Button
                  label={connecting === 'tab' ? 'Selecting tab…' : 'Select meeting tab'}
                  variant="secondary"
                  size="sm"
                  isDisabled={!recordSupported || connected.tab || Boolean(connecting)}
                  onClick={() => void connectSource('tab')}
                />
              )}
            </AudioInput>
            <AudioInput
              label="Microphone"
              icon={<Mic size={16} aria-hidden />}
              connected={connected.microphone}
              level={levels.microphone}
            >
              {isSetup && (
                <Button
                  label={connecting === 'microphone' ? 'Connecting…' : 'Allow microphone'}
                  variant="secondary"
                  size="sm"
                  isDisabled={!recordSupported || !connected.tab || connected.microphone || Boolean(connecting)}
                  onClick={() => void connectSource('microphone')}
                />
              )}
            </AudioInput>
            {isSetup && languageChoice}
            <div className="meeting-transcript-panel__actions">
              {isRecording ? (
                <Button label="Stop recording" icon={<Square size={16} />} onClick={() => void stopRecording()} />
              ) : (
                <Button
                  label="Start recording"
                  icon={<AudioLines size={17} />}
                  isDisabled={!connected.tab || !connected.microphone || Boolean(connecting)}
                  onClick={() => void startRecording()}
                />
              )}
            </div>
          </div>
        )}

        {phase.kind === 'finishing' && (
          <ProgressBar label="Finishing upload. Keep this tab open…" isIndeterminate />
        )}
        {phase.kind === 'uploadFailed' && (
          <Button label="Retry upload" onClick={() => void finishUpload(phase.bytes)} />
        )}
      </div>

      <AlertDialog
        className="cozy-owl-surface"
        isOpen={confirmDiscard}
        onOpenChange={setConfirmDiscard}
        title="Discard this recording?"
        description="The unfinished recording and its uploaded chunks will be discarded."
        cancelLabel="Keep working"
        actionLabel="Discard"
        actionVariant="destructive"
        onAction={close}
      />
    </section>
  );
}
