import { getCurrentLang, normalizeLangCode, t } from '../i18n.js';

const TOTAL_DURATION_MS = 10000;
const INSTALL_PHASE_MS = 7000;
const BRAND_START_MS = 8100;
const FADEOUT_START_MS = 9550;

const BOOT_STEPS = [
  { at: 180, code: 'C:\\PAIRWIRE> fetch manifest.json', status: 'OK' },
  { at: 950, code: 'C:\\PAIRWIRE> verify WebCrypto --curve P-384', status: 'OK' },
  { at: 1850, code: 'C:\\PAIRWIRE> init DoubleRatchet --hkdf sha256', status: 'OK' },
  { at: 2800, code: 'C:\\PAIRWIRE> mount SessionCipher --aes-256-gcm --pad 512', status: 'OK' },
  { at: 3800, code: 'C:\\PAIRWIRE> bind PinBridge --relays dual-mqtt', status: 'OK' },
  { at: 4800, code: 'C:\\PAIRWIRE> attach WebRTC.DataChannel --stun', status: 'OK' },
  { at: 5800, code: 'C:\\PAIRWIRE> arm ZeroizeGuards AntiKeylogger SASGate', status: 'OK' },
  { at: 6600, code: 'C:\\PAIRWIRE> commit runtime --ready', status: '100%' },
];

export function resolveBootLang(explicitLang) {
  if (explicitLang) {
    const normalized = normalizeLangCode(explicitLang);
    if (normalized) return normalized;
  }
  return getCurrentLang();
}

export function runBootSplash(options = {}) {
  const reducedMotion =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  if (typeof document === 'undefined' || !document.body) {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'pw-boot-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', options.ariaLabel || t('bootAria'));

    const skipBtn = document.createElement('button');
    skipBtn.type = 'button';
    skipBtn.className = 'pw-boot-skip';
    skipBtn.textContent = options.skipLabel || t('bootSkip');

    const terminal = document.createElement('div');
    terminal.className = 'pw-boot-terminal';

    const termHead = document.createElement('div');
    termHead.className = 'pw-boot-term-head';
    termHead.textContent = 'C:\\PAIRWIRE\\boot_session.exe';

    const termBody = document.createElement('div');
    termBody.className = 'pw-boot-term-body';

    const progressWrap = document.createElement('div');
    progressWrap.className = 'pw-boot-progress-wrap';

    const progressTrack = document.createElement('div');
    progressTrack.className = 'pw-boot-progress-track';

    const progressFill = document.createElement('div');
    progressFill.className = 'pw-boot-progress-fill';

    const progressPct = document.createElement('span');
    progressPct.className = 'pw-boot-progress-pct';
    progressPct.textContent = '0%';

    progressTrack.appendChild(progressFill);
    progressWrap.appendChild(progressTrack);
    progressWrap.appendChild(progressPct);
    terminal.appendChild(termHead);
    terminal.appendChild(termBody);
    terminal.appendChild(progressWrap);

    const installedBanner = document.createElement('div');
    installedBanner.className = 'pw-boot-installed pw-boot-hidden';
    installedBanner.textContent = options.installedTitle || t('bootInstalled');

    const brandStage = document.createElement('div');
    brandStage.className = 'pw-boot-brand pw-boot-hidden';

    const brandTitle = document.createElement('div');
    brandTitle.className = 'pw-boot-brand-title';
    brandTitle.textContent = 'PAIRWIRE';

    const brandSub = document.createElement('div');
    brandSub.className = 'pw-boot-brand-sub';
    brandSub.textContent = `P2P · ECDH P-384 · DOUBLE RATCHET · ${t('bootReady')}`;

    const cursor = document.createElement('span');
    cursor.className = 'pw-boot-cursor';
    brandSub.appendChild(cursor);

    const brandDev = document.createElement('div');
    brandDev.className = 'pw-boot-brand-dev';
    brandDev.textContent = options.developerText || t('bootDeveloper');

    brandStage.appendChild(brandTitle);
    brandStage.appendChild(brandSub);
    brandStage.appendChild(brandDev);

    overlay.appendChild(skipBtn);
    overlay.appendChild(terminal);
    overlay.appendChild(installedBanner);
    overlay.appendChild(brandStage);
    document.body.appendChild(overlay);

    const timers = [];
    let rafId = null;
    let finished = false;
    const startTime = performance.now();

    const cleanupAndResolve = () => {
      if (finished) return;
      finished = true;
      for (const id of timers) clearTimeout(id);
      if (rafId !== null) cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', onKeyDown, true);
      overlay.remove();
      resolve();
    };

    const triggerSkip = () => {
      if (finished) return;
      overlay.classList.add('is-closing');
      timers.push(setTimeout(cleanupAndResolve, 200));
    };

    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        triggerSkip();
      }
    };

    skipBtn.addEventListener('click', triggerSkip);
    window.addEventListener('keydown', onKeyDown, true);

    if (reducedMotion) {
      terminal.classList.add('pw-boot-hidden');
      brandStage.classList.remove('pw-boot-hidden');
      timers.push(setTimeout(triggerSkip, 1200));
      return;
    }

    const tickProgress = (now) => {
      if (finished) return;
      const ratio = Math.min(1, (now - startTime) / INSTALL_PHASE_MS);
      const pct = Math.floor(ratio * 100);
      progressFill.style.width = `${pct}%`;
      progressPct.textContent = `${pct}%`;
      if (ratio < 1) {
        rafId = requestAnimationFrame(tickProgress);
      }
    };
    rafId = requestAnimationFrame(tickProgress);

    for (const step of BOOT_STEPS) {
      timers.push(
        setTimeout(() => {
          if (finished) return;
          const row = document.createElement('div');
          row.className = 'pw-boot-line';

          const codeSpan = document.createElement('span');
          codeSpan.textContent = step.code;

          const statusSpan = document.createElement('span');
          statusSpan.className = 'pw-boot-status';
          statusSpan.textContent = `[${step.status}]`;

          row.appendChild(codeSpan);
          row.appendChild(statusSpan);
          termBody.appendChild(row);
          termBody.scrollTop = termBody.scrollHeight;
        }, step.at)
      );
    }

    timers.push(
      setTimeout(() => {
        if (finished) return;
        terminal.classList.add('pw-boot-hidden');
        installedBanner.classList.remove('pw-boot-hidden');
      }, INSTALL_PHASE_MS)
    );

    timers.push(
      setTimeout(() => {
        if (finished) return;
        installedBanner.classList.add('pw-boot-hidden');
        brandStage.classList.remove('pw-boot-hidden');
      }, BRAND_START_MS)
    );

    timers.push(
      setTimeout(() => {
        if (finished) return;
        overlay.classList.add('is-closing');
      }, FADEOUT_START_MS)
    );

    timers.push(setTimeout(cleanupAndResolve, TOTAL_DURATION_MS));
  });
}
