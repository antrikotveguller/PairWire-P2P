export const VOICE_ENHANCED_AUDIO_CONSTRAINTS = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
};

export const LOW_DATA_VIDEO_PARAMS = {
  maxBitrate: 150000,
  scaleResolutionDownBy: 2.0,
  maxFramerate: 15,
};

export const NORMAL_VIDEO_PARAMS = {
  maxBitrate: 1500000,
  scaleResolutionDownBy: 1.0,
  maxFramerate: 30,
};

/**
 * Zayıf ağ bağlantılarında veya cihaz ısındığında yalnızca Video RTCRtpSender
 * parametrelerini dinamik olarak düşüren; ses ve DataChannel trafiğini kesintisiz
 * korumak için onlara dokunmayan bant genişliği ve termal kontrol modülü.
 */
export class BandwidthManager {
  constructor() {
    this.lowDataMode = false;
  }

  isLowDataMode() {
    return this.lowDataMode;
  }

  getAudioConstraints() {
    return { ...VOICE_ENHANCED_AUDIO_CONSTRAINTS };
  }

  async _applyParametersToVideoSender(sender, target) {
    if (!sender || typeof sender.getParameters !== 'function' || typeof sender.setParameters !== 'function') {
      return false;
    }

    const attempts = [
      {
        maxBitrate: target.maxBitrate,
        scaleResolutionDownBy: target.scaleResolutionDownBy,
        maxFramerate: target.maxFramerate,
      },
      {
        maxBitrate: target.maxBitrate,
        scaleResolutionDownBy: target.scaleResolutionDownBy,
      },
      {
        maxBitrate: target.maxBitrate,
      },
    ];

    for (const candidate of attempts) {
      try {
        const params = sender.getParameters() || {};
        if (!Array.isArray(params.encodings) || params.encodings.length === 0) {
          params.encodings = [{}];
        }

        params.encodings.forEach((encoding) => {
          if (encoding.active === false) {
            encoding.active = true;
          }
          encoding.maxBitrate = candidate.maxBitrate;
          if (typeof candidate.scaleResolutionDownBy === 'number') {
            encoding.scaleResolutionDownBy = candidate.scaleResolutionDownBy;
          }
          if (typeof candidate.maxFramerate === 'number') {
            encoding.maxFramerate = candidate.maxFramerate;
          }
        });

        await sender.setParameters(params);
        return true;
      } catch {
        // Tarayıcı bazı encoding alanlarını reddederse daha uyumlu alt küme ile tekrar dene
      }
    }

    return false;
  }

  async syncPeerSenders(peerConnection = null, videoSenderFallback = null) {
    const target = this.lowDataMode ? LOW_DATA_VIDEO_PARAMS : NORMAL_VIDEO_PARAMS;
    const videoSenders = new Set();

    if (peerConnection && typeof peerConnection.getSenders === 'function') {
      const senders = peerConnection.getSenders();
      for (const sender of senders) {
        if (!sender) continue;
        if (sender.track && sender.track.kind === 'video') {
          videoSenders.add(sender);
          continue;
        }
        if (typeof peerConnection.getTransceivers === 'function') {
          const match = peerConnection.getTransceivers().find((t) => t.sender === sender);
          if (match && match.receiver && match.receiver.track && match.receiver.track.kind === 'video') {
            videoSenders.add(sender);
          }
        }
      }
    }

    if (videoSenderFallback && videoSenders.size === 0) {
      videoSenders.add(videoSenderFallback);
    }

    let appliedAny = false;
    for (const sender of videoSenders) {
      const ok = await this._applyParametersToVideoSender(sender, target);
      if (ok) appliedAny = true;
    }

    return {
      lowDataMode: this.lowDataMode,
      appliedAny,
      params: { ...target },
    };
  }

  async setLowDataMode(enabled, peerConnection = null, videoSenderFallback = null) {
    this.lowDataMode = Boolean(enabled);
    return this.syncPeerSenders(peerConnection, videoSenderFallback);
  }

  reset() {
    this.lowDataMode = false;
  }
}
