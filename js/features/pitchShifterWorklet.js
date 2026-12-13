const BUFFER_SIZE = 2048;
const OVERLAP_SAMPLES = 1024;

class GranularPitchShifterProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      {
        name: 'pitchRatio',
        defaultValue: 1.0,
        minValue: 0.5,
        maxValue: 2.0,
        automationRate: 'k-rate',
      },
      {
        name: 'robotModFreq',
        defaultValue: 0,
        minValue: 0,
        maxValue: 240,
        automationRate: 'k-rate',
      },
    ];
  }

  constructor() {
    super();
    this.ringBuffer = new Float32Array(BUFFER_SIZE);
    this.writeIndex = 0;
    this.phaseA = 0;
    this.phaseB = 0.5;
    this.modPhase = 0;
    this.destroyed = false;

    this.port.onmessage = (event) => {
      if (event.data && event.data.type === 'destroy') {
        this.destroyed = true;
        this.ringBuffer.fill(0);
      }
    };
  }

  _readInterpolated(delaySamples) {
    let readPos = this.writeIndex - delaySamples;
    while (readPos < 0) readPos += BUFFER_SIZE;
    while (readPos >= BUFFER_SIZE) readPos -= BUFFER_SIZE;

    const idx0 = Math.floor(readPos);
    const idx1 = (idx0 + 1) % BUFFER_SIZE;
    const frac = readPos - idx0;
    return this.ringBuffer[idx0] * (1 - frac) + this.ringBuffer[idx1] * frac;
  }

  process(inputs, outputs, parameters) {
    if (this.destroyed) {
      return false;
    }

    const inputChannel = inputs[0] && inputs[0][0];
    const outputChannels = outputs[0];
    if (!outputChannels || outputChannels.length === 0) {
      return true;
    }

    const out0 = outputChannels[0];
    const frames = out0.length;

    if (!inputChannel || inputChannel.length === 0) {
      for (let ch = 0; ch < outputChannels.length; ch += 1) {
        outputChannels[ch].fill(0);
      }
      return true;
    }

    const pitchRatio = parameters.pitchRatio ? parameters.pitchRatio[0] : 1.0;
    const robotModFreq = parameters.robotModFreq ? parameters.robotModFreq[0] : 0;

    // İleri okuma hızı farkı: (1 - pitchRatio) / windowSize
    const phaseStep = (1.0 - pitchRatio) / OVERLAP_SAMPLES;
    const modStep = robotModFreq > 0 ? (2 * Math.PI * robotModFreq) / sampleRate : 0;

    for (let i = 0; i < frames; i += 1) {
      this.ringBuffer[this.writeIndex] = inputChannel[i];

      let sampleOut;
      if (Math.abs(pitchRatio - 1.0) < 0.005) {
        sampleOut = inputChannel[i];
      } else {
        const delayA = 8 + this.phaseA * OVERLAP_SAMPLES;
        const delayB = 8 + this.phaseB * OVERLAP_SAMPLES;

        const winA = 0.5 * (1.0 - Math.cos(2.0 * Math.PI * this.phaseA));
        const winB = 0.5 * (1.0 - Math.cos(2.0 * Math.PI * this.phaseB));

        sampleOut = this._readInterpolated(delayA) * winA + this._readInterpolated(delayB) * winB;
      }

      if (modStep > 0) {
        const carrier = Math.sin(this.modPhase);
        const harmonic = Math.sin(this.modPhase * 2.0) * 0.35;
        sampleOut = sampleOut * (carrier * 0.8 + harmonic);
        this.modPhase += modStep;
        if (this.modPhase >= Math.PI * 2) {
          this.modPhase -= Math.PI * 2;
        }
      }

      this.writeIndex = (this.writeIndex + 1) % BUFFER_SIZE;

      this.phaseA += phaseStep;
      if (this.phaseA >= 1.0) this.phaseA -= 1.0;
      if (this.phaseA < 0.0) this.phaseA += 1.0;

      this.phaseB += phaseStep;
      if (this.phaseB >= 1.0) this.phaseB -= 1.0;
      if (this.phaseB < 0.0) this.phaseB += 1.0;

      for (let ch = 0; ch < outputChannels.length; ch += 1) {
        outputChannels[ch][i] = sampleOut;
      }
    }

    return true;
  }
}

registerProcessor('granular-pitch-shifter', GranularPitchShifterProcessor);
