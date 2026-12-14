export const HARDWARE_GATE_CUT_MESSAGE =
  '[BİLGİ] Donanım erişimi uygulama düzeyinde iptal edildi. Tam güvenlik için tarayıcı adres çubuğundan izni sıfırlayabilirsiniz.';

function stopStreamTracks(stream) {
  if (!stream || typeof stream.getTracks !== 'function') return;
  stream.getTracks().forEach((track) => {
    try {
      track.onended = null;
      track.enabled = false;
      track.stop();
    } catch {
      // İz durdurulurken oluşan tarayıcı istisnalarını yoksay
    }
  });
}

function quarantineStreamTracks(stream) {
  if (!stream || typeof stream.getTracks !== 'function') return 0;
  let count = 0;
  stream.getTracks().forEach((track) => {
    track.enabled = false;
    count += 1;
  });
  return count;
}

function restoreStreamTracks(stream) {
  if (!stream || typeof stream.getTracks !== 'function') return 0;
  let count = 0;
  stream.getTracks().forEach((track) => {
    track.enabled = true;
    count += 1;
  });
  return count;
}

/**
 * Çift Aşamalı Donanım Erişim Kilidi:
 * - Permissions API (camera / microphone) durum değişikliklerini gerçek zamanlı dinler.
 * - Permissions API desteklemeyen tarayıcılarda (örn. Safari) getUserMedia çözümlenmesiyle tetiklenir.
 * - Elde edilen tüm MediaStream izlerini onay verilene kadar track.enabled = false ile karantinada tutar.
 * - Her yeni P2P oturumunda "C:\SECURITY\HARDWARE_GATE.EXE" CMD onayını zorunlu kılar.
 */
export class HardwareAccessGate {
  /**
   * @param {{
   *   modalEl: HTMLElement | null,
   *   approveBtn: HTMLElement | null,
   *   denyBtn: HTMLElement | null,
   *   messageEl?: HTMLElement | null,
   *   statusEl?: HTMLElement | null,
   *   onHardwareCut?: (message: string) => void,
   *   onPermissionDetected?: (info: { kind: string, state: string, source: string }) => void,
   * }} options
   */
  constructor(options = {}) {
    this.el = {
      modal: options.modalEl || null,
      approveBtn: options.approveBtn || null,
      denyBtn: options.denyBtn || null,
      message: options.messageEl || null,
      status: options.statusEl || null,
    };

    this.callbacks = {
      onHardwareCut: options.onHardwareCut || (() => {}),
      onPermissionDetected: options.onPermissionDetected || (() => {}),
    };

    this.permissionStates = {
      camera: 'unknown',
      microphone: 'unknown',
    };
    this.permissionStatuses = new Map();
    this.quarantinedStreams = new Set();

    this.sessionConfirmed = false;
    this.preFlightConfirmed = false;
    this.externalPermissionPending = false;
    this.tunnelReady = false;
    this.isAcquiringMedia = false;
    this.lastPermissionEventSource = '';
    this.pendingDecision = null;
    this.watchersStarted = false;

    this._bindModalEvents();
  }

  _bindModalEvents() {
    if (this.el.approveBtn) {
      this.el.approveBtn.addEventListener('click', () => {
        this._resolveDecision(true);
      });
    }

    if (this.el.denyBtn) {
      this.el.denyBtn.addEventListener('click', () => {
        this._resolveDecision(false);
      });
    }
  }

  /**
   * Permissions API üzerinden kamera ve mikrofon izin değişikliklerini pasif olarak dinler.
   * Bu işlem tarayıcı izin penceresi açmaz; yalnızca mevcut durumu ve onchange olaylarını okur.
   */
  async startPermissionWatchers() {
    if (this.watchersStarted) return;
    this.watchersStarted = true;

    if (!navigator.permissions || typeof navigator.permissions.query !== 'function') {
      return;
    }

    const targets = ['camera', 'microphone'];
    await Promise.all(
      targets.map(async (name) => {
        try {
          const status = await navigator.permissions.query({ name });
          this.permissionStates[name] = status.state || 'unknown';
          this.permissionStatuses.set(name, status);

          status.onchange = () => {
            const previousState = this.permissionStates[name];
            const nextState = status.state || 'unknown';
            this.permissionStates[name] = nextState;

            if (nextState === 'granted' && previousState !== 'granted') {
              this.lastPermissionEventSource = `Permissions API (${name}: ${previousState} -> granted)`;
              const isExpectedLiveAcquisition =
                this.isAcquiringMedia && this.preFlightConfirmed && !this.externalPermissionPending;
              if (!isExpectedLiveAcquisition) {
                this.sessionConfirmed = false;
                if (!this.isAcquiringMedia) {
                  this.externalPermissionPending = true;
                  this.preFlightConfirmed = false;
                }
              }
              this.callbacks.onPermissionDetected({
                kind: name,
                state: nextState,
                source: this.isAcquiringMedia ? 'live-acquisition' : 'external-change',
              });
            } else if (nextState !== 'granted') {
              this.sessionConfirmed = false;
              this.preFlightConfirmed = false;
              this.externalPermissionPending = false;
            }
          };
        } catch {
          // Safari veya kısıtlı ortamlarda camera/microphone Permissions API desteklenmeyebilir
          this.permissionStates[name] = 'unsupported';
        }
      })
    );
  }

  /**
   * Yeni P2P oturumu başlarken veya oturum sıfırlandığında onay durumunu sıfırlar.
   * "Her zaman izin ver" seçili olsa bile yeni oturumda tekrar CMD onayı zorunlu olur.
   */
  resetSessionGate() {
    this.sessionConfirmed = false;
    this.preFlightConfirmed = false;
    this.externalPermissionPending = false;
    this.tunnelReady = false;
    this.lastPermissionEventSource = '';
    this.abortPending();
    this.clearAllQuarantinedStreams();
  }

  hasUnexpectedPermissionGrant() {
    return Boolean(this.externalPermissionPending);
  }

  confirmSessionFromPreFlight() {
    if (this.externalPermissionPending) {
      return false;
    }
    this.preFlightConfirmed = true;
    this.sessionConfirmed = true;
    return true;
  }

  setTunnelReady(ready) {
    this.tunnelReady = Boolean(ready);
  }

  isTunnelReady() {
    return this.tunnelReady;
  }

  isSessionConfirmed() {
    return this.sessionConfirmed && !this.externalPermissionPending;
  }

  setAcquiringMedia(active) {
    this.isAcquiringMedia = Boolean(active);
  }

  clearAllQuarantinedStreams() {
    this.quarantinedStreams.forEach((stream) => {
      stopStreamTracks(stream);
    });
    this.quarantinedStreams.clear();
  }

  abortPending() {
    if (this.el.modal) {
      this.el.modal.classList.add('hidden');
    }

    if (this.pendingDecision) {
      const { resolve, stream } = this.pendingDecision;
      this.pendingDecision = null;
      this.quarantinedStreams.delete(stream);
      stopStreamTracks(stream);
      resolve({ approved: false, aborted: true, stream: null });
    }
  }

  _resolveDecision(approved) {
    if (this.el.modal) {
      this.el.modal.classList.add('hidden');
    }

    if (!this.pendingDecision) return;

    const { resolve, stream } = this.pendingDecision;
    this.pendingDecision = null;
    this.quarantinedStreams.delete(stream);

    if (approved) {
      restoreStreamTracks(stream);
      this.sessionConfirmed = true;
      this.preFlightConfirmed = true;
      this.externalPermissionPending = false;
      resolve({ approved: true, aborted: false, stream });
      return;
    }

    stopStreamTracks(stream);
    this.sessionConfirmed = false;
    this.preFlightConfirmed = false;
    this.callbacks.onHardwareCut(HARDWARE_GATE_CUT_MESSAGE);
    resolve({ approved: false, aborted: false, stream: null });
  }

  _buildStatusSummary(stream, fallbackLabel) {
    const trackCount = stream && typeof stream.getTracks === 'function' ? stream.getTracks().length : 0;
    const camState = this.permissionStates.camera;
    const micState = this.permissionStates.microphone;
    const sensorSource =
      this.lastPermissionEventSource ||
      (camState === 'unsupported' || micState === 'unsupported'
        ? `Fallback Tetikleyici (${fallbackLabel} akışı çözümlendi)`
        : `Permissions API (Kamera: ${camState}, Mikrofon: ${micState})`);

    const tunnelLabel = this.tunnelReady ? 'P2P TÜNEL: AÇIK' : 'P2P TÜNEL: BEKLEMEDE';
    return `${tunnelLabel} · KARANTİNA: ${trackCount} İZ PASİF (enabled=false) · sender.replaceTrack: ONAY BEKLİYOR · KAYNAK: ${sensorSource}`;
  }

  /**
   * Elde edilen MediaStream izlerini anında karantinaya alır (track.enabled = false)
   * ve kullanıcı CMD penceresinden onay verene kadar P2P hattına bağlanmasını engeller.
   *
   * @param {MediaStream} stream
   * @param {{ scopeLabel?: string, forcePrompt?: boolean }} options
   * @returns {Promise<{ approved: boolean, aborted: boolean, stream: MediaStream | null }>}
   */
  async quarantineAndConfirm(stream, { scopeLabel = 'KAMERA / MİKROFON', forcePrompt = true } = {}) {
    if (!stream) {
      return { approved: false, aborted: false, stream: null };
    }

    // Adım 1: Akışı derhal karantinaya al (görüntü ve ses donanım izleri pasif)
    quarantineStreamTracks(stream);
    this.quarantinedStreams.add(stream);

    if (!forcePrompt && this.sessionConfirmed && !this.externalPermissionPending) {
      this.quarantinedStreams.delete(stream);
      restoreStreamTracks(stream);
      return { approved: true, aborted: false, stream };
    }

    if (!this.el.modal) {
      this.quarantinedStreams.delete(stream);
      stopStreamTracks(stream);
      return { approved: false, aborted: false, stream: null };
    }

    // Önceki bekleyen karar varsa güvenle iptal et
    if (this.pendingDecision) {
      this.abortPending();
    }

    if (this.el.message) {
      this.el.message.textContent =
        `[UYARI] Tarayıcı üzerinden ${scopeLabel} erişim izni tespit edildi. ` +
        'Veri akışı şu an karantinada tutuluyor. Görüntü ve sesinizi P2P hattına aktarmak istediğinize emin misiniz?';
    }

    if (this.el.status) {
      this.el.status.textContent = this._buildStatusSummary(stream, scopeLabel);
    }

    this.el.modal.classList.remove('hidden');

    return new Promise((resolve) => {
      this.pendingDecision = { resolve, stream };
      window.requestAnimationFrame(() => {
        // Yanlışlıkla tek tıkla aktarım başlatmamak için odak güvenli düğme veya onay kutusu üzerinde başlasın
        this.el.denyBtn?.focus();
      });
    });
  }

  destroy() {
    this.resetSessionGate();
    this.permissionStatuses.forEach((status) => {
      try {
        status.onchange = null;
      } catch {
        // ignore cleanup error
      }
    });
    this.permissionStatuses.clear();
  }
}
