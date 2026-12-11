export const MEETING_CAPTURE_MAX_SECONDS = 30 * 60;

const sampleRate = 16_000;
const maxFrames = sampleRate * MEETING_CAPTURE_MAX_SECONDS;
const flushTimeoutMs = 1500;

type Source = 'tab' | 'microphone';

type Callbacks = {
  onPcm: (part: ArrayBuffer) => void;
  onSourceEnded: (source: Source) => void;
  onLimitReached?: () => void;
  onRecordingError?: (message: string) => void;
};

type Input = {
  stream: MediaStream;
  source: MediaStreamAudioSourceNode;
  analyser: AnalyserNode;
  samples: Float32Array<ArrayBuffer>;
  ended: () => void;
};

type Recording = {
  node: AudioWorkletNode;
  output: GainNode;
  audioBytes: number;
  processorDone: boolean;
  timer?: number;
  finish?: (discard?: boolean) => void;
};

export function isMeetingCaptureSupported() {
  return typeof window !== 'undefined'
    && typeof window.AudioContext === 'function'
    && typeof window.AudioWorkletNode === 'function'
    && typeof navigator.mediaDevices?.getDisplayMedia === 'function'
    && typeof navigator.mediaDevices?.getUserMedia === 'function';
}

function readLevel(input: Input | undefined) {
  if (!input) return 0;
  const { analyser, samples } = input;
  analyser.getFloatTimeDomainData(samples);
  let squareSum = 0;
  for (const sample of samples) squareSum += sample * sample;
  return Math.min(1, Math.sqrt(squareSum / samples.length));
}

function stopTracks(stream: MediaStream) {
  for (const track of stream.getTracks()) track.stop();
}

export function createMeetingCapture({ onPcm, onSourceEnded, onLimitReached, onRecordingError }: Callbacks) {
  const inputs: Partial<Record<Source, Input>> = {};
  let context: AudioContext | undefined;
  let recording: Recording | undefined;
  let result: Promise<number> | undefined;
  let connecting = false;
  let starting = false;
  let disposed = false;

  function releaseInput(kind: Source) {
    const input = inputs[kind];
    if (!input) return;
    delete inputs[kind];
    for (const track of input.stream.getTracks()) track.removeEventListener('ended', input.ended);
    input.source.disconnect();
    input.analyser.disconnect();
    stopTracks(input.stream);
  }

  function releaseInputs() {
    releaseInput('tab');
    releaseInput('microphone');
  }

  function closeContext() {
    const audio = context;
    context = undefined;
    if (audio && audio.state !== 'closed') void audio.close().catch(() => {});
  }

  async function connect(kind: Source) {
    if (disposed || recording || result || connecting || starting) {
      throw new Error('The audio inputs cannot be changed right now.');
    }
    if (!isMeetingCaptureSupported()) {
      throw new Error('Audio capture is unavailable. Use a recent desktop version of Chrome or Edge.');
    }
    connecting = true;
    let stream: MediaStream | undefined;
    let source: MediaStreamAudioSourceNode | undefined;
    let analyser: AnalyserNode | undefined;
    try {
      const audio = context ?? new AudioContext({ sampleRate });
      context = audio;
      if (audio.sampleRate !== sampleRate) throw new Error('This browser cannot record at the required sample rate.');
      if (audio.state === 'suspended') void audio.resume().catch(() => {});
      const media = navigator.mediaDevices;
      if (kind === 'tab') {
        const tabAudio: MediaTrackConstraints & { suppressLocalAudioPlayback: boolean } = {
          suppressLocalAudioPlayback: false,
        };
        const options = {
          video: { displaySurface: 'browser' },
          audio: tabAudio,
          selfBrowserSurface: 'exclude',
          surfaceSwitching: 'exclude',
          monitorTypeSurfaces: 'exclude',
          systemAudio: 'exclude',
          windowAudio: 'exclude',
        };
        stream = await media.getDisplayMedia(options);
        const sharedSurface = stream.getVideoTracks()[0];
        if (sharedSurface?.getSettings().displaySurface !== 'browser') {
          throw new Error('Choose the meeting tab in the desktop Chrome or Edge sharing picker.');
        }
        if (sharedSurface.readyState !== 'live') {
          throw new Error('Tab sharing ended. Select the meeting tab again.');
        }
      } else {
        stream = await media.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true },
          video: false,
        });
      }

      if (disposed) throw new Error('The recording panel was closed.');
      const track = stream.getAudioTracks()[0];
      if (!track || track.readyState !== 'live') {
        throw new Error(kind === 'tab'
          ? 'Select the meeting tab again and turn on Share tab audio.'
          : 'Allow microphone access and verify the microphone is connected.');
      }
      const ended = () => {
        releaseInput(kind);
        if (recording) void stop().catch(() => {});
        onSourceEnded(kind);
      };
      source = audio.createMediaStreamSource(new MediaStream([track]));
      analyser = audio.createAnalyser();
      analyser.fftSize = 1024;
      source.connect(analyser);
      releaseInput(kind);
      inputs[kind] = { stream, source, analyser, samples: new Float32Array(analyser.fftSize), ended };
      for (const streamTrack of stream.getTracks()) streamTrack.addEventListener('ended', ended, { once: true });
    } catch (error) {
      source?.disconnect();
      analyser?.disconnect();
      if (stream) stopTracks(stream);
      if (!inputs.tab && !inputs.microphone) closeContext();
      if (error instanceof DOMException && error.name === 'NotAllowedError') {
        throw new Error(kind === 'tab'
          ? 'Tab sharing was cancelled or blocked. Select the meeting tab and allow sharing.'
          : 'Microphone access was blocked. Allow it in your browser settings and try again.');
      }
      throw error;
    } finally {
      connecting = false;
    }
  }

  function closeRecording(session: Recording) {
    if (session.timer !== undefined) window.clearTimeout(session.timer);
    session.node.port.close();
    session.node.disconnect();
    session.output.disconnect();
    recording = undefined;
    releaseInputs();
    closeContext();
  }

  async function start() {
    const audio = context;
    if (disposed || !audio || !inputs.tab || !inputs.microphone) {
      throw new Error('Connect the meeting tab and microphone before recording.');
    }
    if (starting || connecting || recording || result) {
      throw new Error('A recording is already in progress.');
    }
    starting = true;
    try {
      await audio.resume();
      await audio.audioWorklet.addModule(new URL('./meetingPcmProcessor.js?no-inline', import.meta.url).href);
      const tab = inputs.tab;
      const microphone = inputs.microphone;
      if (disposed || !tab || !microphone) {
        throw new Error('An audio input disconnected before recording could start.');
      }
      const node = new AudioWorkletNode(audio, 'meeting-pcm', {
        numberOfInputs: 2,
        numberOfOutputs: 1,
        outputChannelCount: [1],
        channelCount: 1,
        channelCountMode: 'explicit',
        processorOptions: { maxFrames },
      });
      const output = audio.createGain();
      output.gain.value = 0;
      const session: Recording = { node, output, audioBytes: 0, processorDone: false };
      recording = session;
      node.port.onmessage = ({ data }: MessageEvent<unknown>) => {
        if (data instanceof ArrayBuffer) {
          if (data.byteLength > 0 && data.byteLength % 2 === 0 && session.audioBytes + data.byteLength <= maxFrames * 2) {
            onPcm(data);
            session.audioBytes += data.byteLength;
          }
          return;
        }
        if (data !== 'stopped' && data !== 'limit') return;
        session.processorDone = true;
        if (data === 'limit' && !result) {
          void stop().catch(() => {});
          onLimitReached?.();
        } else {
          session.finish?.();
        }
      };
      node.onprocessorerror = () => {
        session.processorDone = true;
        session.finish?.();
        if (!result) {
          void stop().catch(() => {});
          onRecordingError?.('Audio recording was interrupted. Any captured audio can still be transcribed.');
        }
      };
      tab.analyser.connect(node, 0, 0);
      microphone.analyser.connect(node, 0, 1);
      node.connect(output).connect(audio.destination);
    } catch (error) {
      if (recording) closeRecording(recording);
      else {
        releaseInputs();
        closeContext();
      }
      throw error;
    } finally {
      starting = false;
    }
  }

  function stop(): Promise<number> {
    if (result) return result;
    const session = recording;
    if (!session) return Promise.reject(new Error('There is no active recording.'));

    result = new Promise((resolve, reject) => {
      session.finish = (discard = false) => {
        closeRecording(session);
        if (discard || !session.audioBytes) {
          reject(new Error(discard ? 'The recording was discarded.' : 'No audio was recorded.'));
        } else {
          resolve(session.audioBytes);
        }
      };
      if (session.processorDone) {
        session.finish();
      } else {
        session.node.port.postMessage('stop');
        releaseInputs();
        session.timer = window.setTimeout(() => session.finish?.(), flushTimeoutMs);
      }
    });
    return result;
  }

  function dispose() {
    disposed = true;
    if (recording?.finish) recording.finish(true);
    else if (recording) closeRecording(recording);
    else {
      releaseInputs();
      closeContext();
    }
    result = undefined;
  }

  return {
    connectTab: () => connect('tab'),
    connectMicrophone: () => connect('microphone'),
    readLevels: () => ({ tab: readLevel(inputs.tab), microphone: readLevel(inputs.microphone) }),
    start,
    stop,
    dispose,
  };
}
