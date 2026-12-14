export const VOICE_PROFILES = {
  NORMAL: 'NORMAL',
  DEEP_ANON: 'DEEP_ANON',
  HIGH_PITCH: 'HIGH_PITCH',
  ROBOTIC_MOD: 'ROBOTIC_MOD',
};

const PROFILE_PARAMS = {
  NORMAL: {
    pitchRatio: 1.0,
    robotModFreq: 0,
    filterType: 'allpass',
    filterFreq: 1000,
    filterQ: 0.7,
    dryGain: 1.0,
    wetGain: 0.0,
  },
  DEEP_ANON: {
    pitchRatio: 0.72,
    robotModFreq: 0,
    filterType: 'lowpass',
    filterFreq: 1350,
    filterQ: 1.25,
    dryGain: 0.0,
    wetGain: 1.2,
  },
  HIGH_PITCH: {
    pitchRatio: 1.42,
    robotModFreq: 0,
    filterType: 'bandpass',
    filterFreq: 1550,
    filterQ: 0.9,
    dryGain: 0.0,
    wetGain: 1.35,
  },
  ROBOTIC_MOD: {
    pitchRatio: 0.88,
    robotModFreq: 58,
    filterType: 'bandpass',
    filterFreq: 1150,
    filterQ: 1.8,
    dryGain: 0.0,
    wetGain: 1.35,
  },
};

const FALLBACK_BUFFER_SIZE = 2048;
const FALLBACK_OVERLAP = 1024;

/**
 * Gerçek zamanlı Web Audio API ses maskeleme / ses değiştirici motoru.
 * MediaStreamAudioSourceNode -> Granular Ring-Buffer Pitch Shifter -> BiquadFilterNode -> MediaStreamAudioDestinationNode
 */
export class VoiceScramblerController {
  constructor() {
    this.audioContext = null;
    this.rawAudioTrack = null;
    this.rawStream = null;
    this.sourceNode = null;
    this.shifterNode = null;
    this.filterNode = null;
    this.dryGainNode = null;
    this.wetGainNode = null;
    this.destinationNode = null;
    this.processedTrack = null;
    this.activeProfile = VOICE_PROFILES.NORMAL;
    this.isMuted = false;
    this.usingFallbackProcessor = false;
    this.fallbackRing = null;
  }

  getProfile() {
    return this.activeProfile;
  }

  getProcessedTrack() {
    return this.processedTrack || this.rawAudioTrack || null;
  }

  async _ensureAudioPipeline(rawAudioTrack) {
    this._teardownAudioGraph({ stopRawTrack: false });
    this.rawAudioTrack = rawAudioTrack;
    this.rawStream = new MediaStream([rawAudioTrack]);

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) {
      this.processedTrack = rawAudioTrack;
      return rawAudioTrack;
    }

    try {
      const ctx = new AudioCtx({ latencyHint: 'interactive' });
      this.audioContext = ctx;
      if (ctx.state === 'suspended') {
        try {
          await ctx.resume();
        } catch {
          // Kullanıcı etkileşimi sonrası devam eder
        }
      }

      if (ctx.state === 'suspended') {
        this._teardownAudioGraph({ stopRawTrack: false });
        this.processedTrack = rawAudioTrack;
        return rawAudioTrack;
      }

      this.sourceNode = ctx.createMediaStreamSource(this.rawStream);
      this.filterNode = ctx.createBiquadFilter();
      this.dryGainNode = ctx.createGain();
      this.wetGainNode = ctx.createGain();
      this.destinationNode = ctx.createMediaStreamDestination();

      let workletReady = false;
      if (ctx.audioWorklet && typeof ctx.audioWorklet.addModule === 'function') {
        try {
          await ctx.audioWorklet.addModule('./js/features/pitchShifterWorklet.js');
          const workletNode = new AudioWorkletNode(ctx, 'granular-pitch-shifter', {
            numberOfInputs: 1,
            numberOfOutputs: 1,
            outputChannelCount: [1],
          });
          this.shifterNode = workletNode;
          this.usingFallbackProcessor = false;
          workletReady = true;
        } catch {
          workletReady = false;
        }
      }

      if (!workletReady) {
        this.shifterNode = this._createFallbackScriptProcessor(ctx);
        this.usingFallbackProcessor = true;
      }

      // Kuru (NORMAL) yol
      this.sourceNode.connect(this.dryGainNode);
      this.dryGainNode.connect(this.destinationNode);

      // Islak (Maskelenmiş) yol: Source -> Pitch Shifter -> BiquadFilter -> WetGain -> Destination
      this.sourceNode.connect(this.shifterNode);
      this.shifterNode.connect(this.filterNode);
      this.filterNode.connect(this.wetGainNode);
      this.wetGainNode.connect(this.destinationNode);

      this._applyProfileToGraph(this.activeProfile);

      const outTrack = this.destinationNode.stream.getAudioTracks()[0] || null;
      if (outTrack) {
        outTrack.enabled = !this.isMuted;
        this.processedTrack = outTrack;
        return outTrack;
      }
    } catch {
      this._teardownAudioGraph({ stopRawTrack: false });
    }

    this.processedTrack = rawAudioTrack;
    return rawAudioTrack;
  }

  _createFallbackScriptProcessor(ctx) {
    const processor = ctx.createScriptProcessor(1024, 1, 1);
    const ring = new Float32Array(FALLBACK_BUFFER_SIZE);
    this.fallbackRing = ring;

    let writeIdx = 0;
    let phaseA = 0;
    let phaseB = 0.5;
    let modPhase = 0;

    const readInterp = (delaySamples) => {
      let pos = writeIdx - delaySamples;
      while (pos < 0) pos += FALLBACK_BUFFER_SIZE;
      while (pos >= FALLBACK_BUFFER_SIZE) pos -= FALLBACK_BUFFER_SIZE;
      const i0 = Math.floor(pos);
      const i1 = (i0 + 1) % FALLBACK_BUFFER_SIZE;
      const frac = pos - i0;
      return ring[i0] * (1 - frac) + ring[i1] * frac;
    };

    processor.onaudioprocess = (event) => {
      const input = event.inputBuffer.getChannelData(0);
      const output = event.outputBuffer.getChannelData(0);
      const cfg = PROFILE_PARAMS[this.activeProfile] || PROFILE_PARAMS.NORMAL;
      const pitchRatio = cfg.pitchRatio;
      const modFreq = cfg.robotModFreq;

      const phaseStep = (1.0 - pitchRatio) / FALLBACK_OVERLAP;
      const modStep = modFreq > 0 ? (2 * Math.PI * modFreq) / ctx.sampleRate : 0;

      for (let i = 0; i < input.length; i += 1) {
        ring[writeIdx] = input[i];

        let out;
        if (Math.abs(pitchRatio - 1.0) < 0.005) {
          out = input[i];
        } else {
          const dA = 8 + phaseA * FALLBACK_OVERLAP;
          const dB = 8 + phaseB * FALLBACK_OVERLAP;
          const wA = 0.5 * (1 - Math.cos(2 * Math.PI * phaseA));
          const wB = 0.5 * (1 - Math.cos(2 * Math.PI * phaseB));
          out = readInterp(dA) * wA + readInterp(dB) * wB;
        }

        if (modStep > 0) {
          out *= Math.sin(modPhase) * 0.8 + Math.sin(modPhase * 2) * 0.35;
          modPhase += modStep;
          if (modPhase >= Math.PI * 2) modPhase -= Math.PI * 2;
        }

        output[i] = out;
        writeIdx = (writeIdx + 1) % FALLBACK_BUFFER_SIZE;

        phaseA += phaseStep;
        if (phaseA >= 1) phaseA -= 1;
        if (phaseA < 0) phaseA += 1;

        phaseB += phaseStep;
        if (phaseB >= 1) phaseB -= 1;
        if (phaseB < 0) phaseB += 1;
      }
    };

    return processor;
  }

  _applyProfileToGraph(profile) {
    const key = VOICE_PROFILES[profile] ? profile : VOICE_PROFILES.NORMAL;
    const cfg = PROFILE_PARAMS[key];
    this.activeProfile = key;

    if (!this.audioContext) return;
    const now = this.audioContext.currentTime;

    if (this.filterNode) {
      this.filterNode.type = cfg.filterType;
      this.filterNode.frequency.setTargetAtTime(cfg.filterFreq, now, 0.02);
      this.filterNode.Q.setTargetAtTime(cfg.filterQ, now, 0.02);
    }

    if (this.dryGainNode) {
      this.dryGainNode.gain.setTargetAtTime(cfg.dryGain, now, 0.02);
    }
    if (this.wetGainNode) {
      this.wetGainNode.gain.setTargetAtTime(cfg.wetGain, now, 0.02);
    }

    if (this.shifterNode && !this.usingFallbackProcessor && this.shifterNode.parameters) {
      const pitchParam = this.shifterNode.parameters.get('pitchRatio');
      const modParam = this.shifterNode.parameters.get('robotModFreq');
      if (pitchParam) pitchParam.setTargetAtTime(cfg.pitchRatio, now, 0.02);
      if (modParam) modParam.setTargetAtTime(cfg.robotModFreq, now, 0.02);
    }
  }

  async attachAudioTrack(rawAudioTrack, audioSender = null) {
    if (!rawAudioTrack) return null;
    this._teardownAudioGraph({ stopRawTrack: false });
    this.rawAudioTrack = rawAudioTrack;
    this.rawStream = new MediaStream([rawAudioTrack]);

    let outTrack = rawAudioTrack;
    if (this.activeProfile !== VOICE_PROFILES.NORMAL) {
      outTrack = await this._ensureAudioPipeline(rawAudioTrack);
    } else {
      rawAudioTrack.enabled = !this.isMuted;
      this.processedTrack = rawAudioTrack;
    }

    if (audioSender && outTrack) {
      await audioSender.replaceTrack(outTrack);
    }
    return outTrack;
  }

  async setProfile(profile, audioSender = null) {
    const key = VOICE_PROFILES[profile] ? profile : VOICE_PROFILES.NORMAL;
    this.activeProfile = key;

    if (key === VOICE_PROFILES.NORMAL) {
      this._teardownAudioGraph({ stopRawTrack: false });
      if (this.rawAudioTrack) {
        this.rawAudioTrack.enabled = !this.isMuted;
        this.processedTrack = this.rawAudioTrack;
        if (audioSender && audioSender.track !== this.rawAudioTrack) {
          try {
            await audioSender.replaceTrack(this.rawAudioTrack);
          } catch {
            // Gönderici kapalıysa sessizce yoksay
          }
        }
      }
      return key;
    }

    if (!this.audioContext && this.rawAudioTrack) {
      await this._ensureAudioPipeline(this.rawAudioTrack);
    } else if (this.audioContext && this.audioContext.state === 'suspended') {
      try {
        await this.audioContext.resume();
      } catch {
        // ignore resume error
      }
    }

    this._applyProfileToGraph(key);

    if (audioSender && this.processedTrack) {
      try {
        if (audioSender.track !== this.processedTrack) {
          await audioSender.replaceTrack(this.processedTrack);
        }
      } catch {
        // Gönderici kapalıysa sessizce yoksay
      }
    }

    return key;
  }

  setMuted(muted) {
    this.isMuted = Boolean(muted);
    if (this.rawAudioTrack) {
      this.rawAudioTrack.enabled = !this.isMuted;
    }
    if (this.processedTrack) {
      this.processedTrack.enabled = !this.isMuted;
    }
  }

  _teardownAudioGraph({ stopRawTrack = false } = {}) {
    if (this.shifterNode) {
      try {
        if (this.shifterNode.port) {
          this.shifterNode.port.postMessage({ type: 'destroy' });
        }
        if (this.usingFallbackProcessor) {
          this.shifterNode.onaudioprocess = null;
        }
        this.shifterNode.disconnect();
      } catch {
        // ignore node disconnect error
      }
      this.shifterNode = null;
    }

    if (this.fallbackRing) {
      this.fallbackRing.fill(0);
      this.fallbackRing = null;
    }

    [this.sourceNode, this.filterNode, this.dryGainNode, this.wetGainNode, this.destinationNode].forEach(
      (node) => {
        if (!node) return;
        try {
          node.disconnect();
        } catch {
          // ignore
        }
      }
    );

    this.sourceNode = null;
    this.filterNode = null;
    this.dryGainNode = null;
    this.wetGainNode = null;
    this.destinationNode = null;

    if (this.processedTrack && this.processedTrack !== this.rawAudioTrack) {
      try {
        this.processedTrack.stop();
      } catch {
        // ignore
      }
    }
    this.processedTrack = stopRawTrack ? null : this.rawAudioTrack;
    if (stopRawTrack) {
      this.rawAudioTrack = null;
      this.rawStream = null;
    }
    this.usingFallbackProcessor = false;

    if (this.audioContext) {
      const ctx = this.audioContext;
      this.audioContext = null;
      try {
        if (ctx.state !== 'closed') {
          void ctx.close().catch(() => {});
        }
      } catch {
        // ignore close error
      }
    }
  }

  destroy({ keepProfile = false } = {}) {
    this._teardownAudioGraph({ stopRawTrack: true });

    if (!keepProfile) {
      this.activeProfile = VOICE_PROFILES.NORMAL;
      this.isMuted = false;
    }
  }
}
