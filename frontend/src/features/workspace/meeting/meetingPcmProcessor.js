const chunkFrames = 4096;

class MeetingPcmProcessor extends AudioWorkletProcessor {
  constructor({ processorOptions }) {
    super();
    this.remaining = processorOptions.maxFrames;
    this.buffer = new DataView(new ArrayBuffer(chunkFrames * 2));
    this.frames = 0;
    this.finished = false;
    this.port.onmessage = ({ data }) => {
      if (data === 'stop') this.finish('stopped');
    };
  }

  flush() {
    if (!this.frames) return;
    const buffer = this.frames === chunkFrames
      ? this.buffer.buffer
      : this.buffer.buffer.slice(0, this.frames * 2);
    this.port.postMessage(buffer, [buffer]);
    this.buffer = new DataView(new ArrayBuffer(chunkFrames * 2));
    this.frames = 0;
  }

  finish(reason) {
    if (this.finished) return;
    this.finished = true;
    this.flush();
    this.port.postMessage(reason);
  }

  process([tabChannels = [], micChannels = []], outputs) {
    if (this.finished) return false;
    const tab = tabChannels[0];
    const mic = micChannels[0];
    const blockFrames = Math.min(outputs[0][0].length, this.remaining);
    for (let frame = 0; frame < blockFrames; frame += 1) {
      const sample = Math.max(-1, Math.min(1, ((tab?.[frame] ?? 0) + (mic?.[frame] ?? 0)) * 0.5));
      this.buffer.setInt16(this.frames * 2, sample * (sample < 0 ? 32768 : 32767), true);
      this.frames += 1;
      if (this.frames === chunkFrames) this.flush();
    }
    this.remaining -= blockFrames;
    if (!this.remaining) this.finish('limit');
    // The output is deliberately silent. The worklet sends only PCM to its port.
    return !this.finished;
  }
}

registerProcessor('meeting-pcm', MeetingPcmProcessor);
