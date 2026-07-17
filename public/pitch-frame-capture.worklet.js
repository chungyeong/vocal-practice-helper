class PitchFrameCaptureProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const processorOptions = options.processorOptions ?? {};
    this.frameSize = processorOptions.frameSize;
    this.hopSize = processorOptions.hopSize;
    this.buffer = new Float32Array(this.frameSize);
    this.writeIndex = 0;
    this.samplesWritten = 0;
    this.samplesSinceFrame = 0;
    this.nextFrameId = 0;
    this.outstandingFrameId = null;
    this.pendingFrame = null;
    this.port.onmessage = (event) => {
      const message = event.data;
      if (
        message?.type !== 'ack'
        || message.frameId !== this.outstandingFrameId
      ) {
        return;
      }
      this.outstandingFrameId = null;
      if (this.pendingFrame) {
        const pending = this.pendingFrame;
        this.pendingFrame = null;
        this.publishFrame(pending);
      }
    };
  }

  process(inputs) {
    const channel = inputs[0]?.[0];
    if (!channel) {
      return true;
    }
    for (let index = 0; index < channel.length; index += 1) {
      this.buffer[this.writeIndex] = channel[index];
      this.writeIndex = (this.writeIndex + 1) % this.frameSize;
      this.samplesWritten += 1;
      this.samplesSinceFrame += 1;
      if (
        this.samplesWritten >= this.frameSize
        && this.samplesSinceFrame >= this.hopSize
      ) {
        this.samplesSinceFrame = 0;
        const captured = this.outstandingFrameId !== null && this.pendingFrame
          ? this.pendingFrame
          : {
              frameId: 0,
              timestampMs: 0,
              samples: new Float32Array(this.frameSize)
            };
        const frame = captured.samples;
        const tailLength = this.frameSize - this.writeIndex;
        frame.set(this.buffer.subarray(this.writeIndex), 0);
        frame.set(this.buffer.subarray(0, this.writeIndex), tailLength);
        captured.frameId = ++this.nextFrameId;
        captured.timestampMs = currentTime * 1_000;
        if (this.outstandingFrameId === null) {
          this.publishFrame(captured);
        } else {
          this.pendingFrame = captured;
        }
      }
    }
    return true;
  }

  publishFrame(captured) {
    this.outstandingFrameId = captured.frameId;
    this.port.postMessage(captured, [captured.samples.buffer]);
  }
}

registerProcessor('pitch-frame-capture', PitchFrameCaptureProcessor);
