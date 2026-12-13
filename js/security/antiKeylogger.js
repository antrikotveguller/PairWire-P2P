const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function secureWipeBytes(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) return;
  if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
    const chunkLimit = 65536;
    for (let offset = 0; offset < bytes.length; offset += chunkLimit) {
      const end = Math.min(bytes.length, offset + chunkLimit);
      window.crypto.getRandomValues(bytes.subarray(offset, end));
    }
  }
  bytes.fill(0);
}

/**
 * Karakterleri JS DOM (input.value) yerine doğrudan RAM içindeki Uint8Array tamponunda tutar.
 * Metin yalnızca şifreleme/doğrulama anında decode edilir ve hemen ardından sıfırlanır.
 */
export class SecureTextBuffer {
  constructor(initialCapacity = 256) {
    this.bytes = new Uint8Array(initialCapacity);
    this.byteLength = 0;
    this.charByteLengths = [];
  }

  _ensureCapacity(neededBytes) {
    if (neededBytes <= this.bytes.length) return;
    let nextCap = this.bytes.length || 256;
    while (nextCap < neededBytes) {
      nextCap *= 2;
    }
    const nextBuf = new Uint8Array(nextCap);
    nextBuf.set(this.bytes.subarray(0, this.byteLength), 0);
    secureWipeBytes(this.bytes);
    this.bytes = nextBuf;
  }

  append(str) {
    if (typeof str !== 'string' || str.length === 0) return;
    for (const ch of str) {
      const encoded = textEncoder.encode(ch);
      this._ensureCapacity(this.byteLength + encoded.length);
      this.bytes.set(encoded, this.byteLength);
      this.byteLength += encoded.length;
      this.charByteLengths.push(encoded.length);
      secureWipeBytes(encoded);
    }
  }

  backspace() {
    if (this.charByteLengths.length === 0) return false;
    const lastCharLen = this.charByteLengths.pop() || 0;
    const nextEnd = Math.max(0, this.byteLength - lastCharLen);
    secureWipeBytes(this.bytes.subarray(nextEnd, this.byteLength));
    this.byteLength = nextEnd;
    return true;
  }

  getCharCount() {
    return this.charByteLengths.length;
  }

  getByteLength() {
    return this.byteLength;
  }

  getMaskedText() {
    const count = this.charByteLengths.length;
    return count > 0 ? '•'.repeat(count) : '';
  }

  /**
   * Ekranda açık metin yerine bellekteki şifreli/karma tampon izini gösterir.
   */
  getObfuscatedPreview() {
    if (this.byteLength === 0) return 'BOŞ [0B]';
    let accA = 0x5a;
    let accB = 0xa5;
    for (let i = 0; i < this.byteLength; i += 1) {
      const b = this.bytes[i];
      accA = (accA ^ ((b + i * 17) & 0xff)) & 0xff;
      accB = ((accB + b * 31) ^ (accA >> 1)) & 0xff;
    }
    const hexTag =
      accA.toString(16).toUpperCase().padStart(2, '0') +
      '·' +
      accB.toString(16).toUpperCase().padStart(2, '0');
    const visibleBullets = Math.min(this.charByteLengths.length, 10);
    const suffix = this.charByteLengths.length > 10 ? `+${this.charByteLengths.length - 10}` : '';
    return `${'●'.repeat(visibleBullets)}${suffix} [RAM:${this.byteLength}B·0x${hexTag}]`;
  }

  readPlaintext() {
    if (this.byteLength === 0) return '';
    return textDecoder.decode(this.bytes.subarray(0, this.byteLength));
  }

  clear() {
    secureWipeBytes(this.bytes.subarray(0, this.byteLength));
    this.byteLength = 0;
    this.charByteLengths.length = 0;
  }

  destroy() {
    secureWipeBytes(this.bytes);
    this.byteLength = 0;
    this.charByteLengths.length = 0;
  }
}

/**
 * İsteğe bağlı anti-keylogger sanal klavye koruma katmanı:
 * - Varsayılan olarak sanal klavye otomatik açılmaz; fiziksel ve mobil klavyeler
 *   + sağ tık yapıştırma doğal şekilde çalışırken metin RAM tamponuyla senkronize edilir.
 * - Sanal klavye kullanıcı tarafından açıldığında veya "Sadece Sanal Klavye"
 *   kilidi etkinleştirildiğinde alanlar `readonly` + `inputmode="none"` kilidine geçer.
 */
export class AntiKeyloggerGuard {
  constructor(options = {}) {
    this.isBypassed = options.isBypassed || (() => false);
    this.onFieldActivate = options.onFieldActivate || (() => {});
    this.onBufferChange = options.onBufferChange || (() => {});
    this.onLockStateChange = options.onLockStateChange || (() => {});
    this.onPhysicalKeyBlocked = options.onPhysicalKeyBlocked || (() => {});
    this.onEscapeKey = options.onEscapeKey || (() => {});

    this.fields = new Map();
    this.activeInput = null;
    this.virtualOnlyLock = false;
    this.virtualKeyboardOpen = false;
    this.lastBlockNoticeAt = 0;

    this._onGlobalKeyDown = this._handleGlobalKeyDown.bind(this);
    this._onGlobalPaste = this._handleGlobalPaste.bind(this);
    window.addEventListener('keydown', this._onGlobalKeyDown, true);
    window.addEventListener('paste', this._onGlobalPaste, true);
  }

  isStrictVirtualMode() {
    return Boolean(this.virtualOnlyLock || this.virtualKeyboardOpen);
  }

  setVirtualKeyboardOpen(open) {
    const next = Boolean(open);
    if (this.virtualKeyboardOpen === next) return;
    this.virtualKeyboardOpen = next;
    this._applyAllFieldModes();
  }

  _applyFieldMode(entry) {
    const { inputEl } = entry;
    const strict = this.isStrictVirtualMode();
    if (strict) {
      inputEl.readOnly = true;
      inputEl.setAttribute('readonly', '');
      inputEl.setAttribute('inputmode', 'none');
      inputEl.classList?.add('is-virtual-locked');
    } else {
      inputEl.readOnly = false;
      if (typeof inputEl.removeAttribute === 'function') {
        inputEl.removeAttribute('readonly');
      }
      inputEl.setAttribute('inputmode', 'text');
      inputEl.classList?.remove('is-virtual-locked');
    }
    this._syncInputDom(entry);
  }

  _applyAllFieldModes() {
    this.fields.forEach((entry) => {
      this._applyFieldMode(entry);
    });
  }

  _sanitizePlaintext(entry, rawText) {
    if (typeof rawText !== 'string' || rawText.length === 0) return '';
    const singleLine = rawText.replace(/[\r\n]+/g, ' ');
    const chars = [];
    for (const rawCh of singleLine) {
      if (chars.length >= entry.maxLength) break;
      let ch = rawCh;
      if (entry.displayMode === 'room-code') {
        ch = ch.toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (!ch) continue;
      }
      if (!entry.allowSpace && ch === ' ') continue;
      chars.push(ch);
    }
    return chars.join('');
  }

  _writePlaintextToBuffer(entry, cleanText) {
    entry.buffer.clear();
    if (cleanText) {
      entry.buffer.append(cleanText);
    }
  }

  _handleNativeInput(entry) {
    if (this.isBypassed() || entry.inputEl.disabled) return;
    if (this.isStrictVirtualMode()) {
      this._syncInputDom(entry);
      return;
    }

    const inputEl = entry.inputEl;
    const domVal = typeof inputEl.value === 'string' ? inputEl.value : '';
    const caretPos =
      typeof inputEl.selectionStart === 'number' ? inputEl.selectionStart : Array.from(domVal).length;

    if (entry.displayMode === 'room-code' || entry.revealInNativeMode) {
      const cleaned = this._sanitizePlaintext(entry, domVal);
      this._writePlaintextToBuffer(entry, cleaned);
      if (inputEl.value !== cleaned) {
        inputEl.value = cleaned;
        if (typeof inputEl.setSelectionRange === 'function') {
          const nextPos = Math.min(cleaned.length, Math.max(0, caretPos));
          try {
            inputEl.setSelectionRange(nextPos, nextPos);
          } catch {
            // ignore selection errors
          }
        }
      }
      const meta = this.getFieldMeta(inputEl);
      entry.onChange(meta);
      this.onBufferChange(inputEl, meta);
      return;
    }

    // Maskeli alanlarda (•) doğal yazma, silme ve mobil klavye IME değişimlerini RAM tamponuna eşle
    const oldPlain = entry.buffer.readPlaintext();
    const oldChars = Array.from(oldPlain);
    const newChars = Array.from(domVal);

    let prefixBullets = 0;
    while (prefixBullets < newChars.length && newChars[prefixBullets] === '•') {
      prefixBullets += 1;
    }

    let nextRaw = '';
    let nextCaret = 0;

    if (prefixBullets === newChars.length) {
      if (newChars.length < oldChars.length) {
        const delCount = oldChars.length - newChars.length;
        const safeCaret = Math.min(newChars.length, Math.max(0, caretPos));
        nextRaw = [...oldChars.slice(0, safeCaret), ...oldChars.slice(safeCaret + delCount)].join('');
        nextCaret = safeCaret;
      } else {
        nextRaw = oldPlain;
        nextCaret = oldChars.length;
      }
    } else {
      let suffixBullets = 0;
      while (
        suffixBullets < newChars.length - prefixBullets &&
        newChars[newChars.length - 1 - suffixBullets] === '•'
      ) {
        suffixBullets += 1;
      }
      const insertedChars = newChars
        .slice(prefixBullets, newChars.length - suffixBullets)
        .filter((ch) => ch !== '•');
      const tailStart = Math.max(prefixBullets, oldChars.length - suffixBullets);
      const head = oldChars.slice(0, prefixBullets);
      const tail = suffixBullets > 0 ? oldChars.slice(tailStart) : [];
      const sanitizedInsert = this._sanitizePlaintext(entry, insertedChars.join(''));
      nextRaw = `${head.join('')}${sanitizedInsert}${tail.join('')}`;
      nextCaret = head.length + Array.from(sanitizedInsert).length;
    }

    const cleanedFinal = this._sanitizePlaintext(entry, nextRaw);
    this._writePlaintextToBuffer(entry, cleanedFinal);
    this._syncInputDom(entry);

    const finalCharCount = entry.buffer.getCharCount();
    const clampedCaret = Math.min(finalCharCount, Math.max(0, nextCaret));
    if (document.activeElement === inputEl && typeof inputEl.setSelectionRange === 'function') {
      try {
        inputEl.setSelectionRange(clampedCaret, clampedCaret);
      } catch {
        // ignore selection errors
      }
    }
  }

  /**
   * @param {HTMLInputElement} inputEl
   * @param {{
   *   label?: string,
   *   displayMode?: 'mask' | 'room-code',
   *   revealInNativeMode?: boolean,
   *   maxLength?: number,
   *   allowSpace?: boolean,
   *   allowPaste?: boolean,
   *   replaceOnPaste?: boolean,
   *   onPaste?: (text: string, inputEl: HTMLInputElement) => boolean,
   *   onChange?: (meta: object) => void,
   *   onSubmit?: () => void,
   * }} config
   */
  registerField(inputEl, config = {}) {
    if (!inputEl) return;

    inputEl.setAttribute('autocomplete', 'off');
    inputEl.setAttribute('autocorrect', 'off');
    inputEl.setAttribute('spellcheck', 'false');
    inputEl.dataset.antiKeylogger = 'true';

    const entry = {
      inputEl,
      buffer: new SecureTextBuffer(),
      label: config.label || 'GÜVENLİ GİRİŞ',
      displayMode: config.displayMode === 'room-code' ? 'room-code' : 'mask',
      revealInNativeMode: Boolean(config.revealInNativeMode),
      maxLength: typeof config.maxLength === 'number' ? config.maxLength : 2048,
      allowSpace: config.allowSpace !== false,
      allowPaste: Boolean(config.allowPaste),
      replaceOnPaste: Boolean(config.replaceOnPaste),
      onPaste: typeof config.onPaste === 'function' ? config.onPaste : null,
      onChange: config.onChange || (() => {}),
      onSubmit: config.onSubmit || (() => {}),
    };

    const blockDirectWhenStrict = (event) => {
      if (!this.isStrictVirtualMode()) return;
      if (event.cancelable) event.preventDefault();
      event.stopPropagation();
    };

    const handlePaste = (event) => {
      if (entry.inputEl.disabled || this.isBypassed()) return;
      if (!entry.allowPaste) {
        if (event.cancelable) event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (event.cancelable) event.preventDefault();
      event.stopPropagation();
      const pasted = event.clipboardData ? event.clipboardData.getData('text') : '';
      if (pasted) {
        this.pasteIntoField(entry.inputEl, pasted);
      }
    };

    inputEl.addEventListener('pointerdown', (event) => {
      if (inputEl.disabled || this.isBypassed()) return;
      this.activeInput = inputEl;
      if (this.isStrictVirtualMode()) {
        this.onFieldActivate(inputEl, this.getFieldMeta(inputEl), {
          userTriggered: false,
          fromPointer: true,
        });
        if (document.activeElement !== inputEl) {
          try {
            inputEl.focus({ preventScroll: true });
          } catch {
            inputEl.focus();
          }
        }
        if (event.cancelable) event.preventDefault();
      } else {
        this.onFieldActivate(inputEl, this.getFieldMeta(inputEl), {
          userTriggered: false,
          fromPointer: true,
        });
      }
    });

    inputEl.addEventListener('focus', () => {
      if (inputEl.disabled || this.isBypassed()) return;
      this.activeInput = inputEl;
      this.onFieldActivate(inputEl, this.getFieldMeta(inputEl), {
        userTriggered: false,
        fromFocus: true,
      });
    });

    inputEl.addEventListener('input', () => {
      this._handleNativeInput(entry);
    });
    inputEl.addEventListener('beforeinput', blockDirectWhenStrict);
    inputEl.addEventListener('paste', handlePaste);
    inputEl.addEventListener('drop', blockDirectWhenStrict);

    this.fields.set(inputEl, entry);
    this._applyFieldMode(entry);
  }

  pasteIntoField(inputEl, pastedText) {
    const entry = this.fields.get(inputEl);
    if (
      !entry ||
      !entry.allowPaste ||
      entry.inputEl.disabled ||
      typeof pastedText !== 'string' ||
      !pastedText
    ) {
      return false;
    }
    if (entry.onPaste) {
      const handled = entry.onPaste(pastedText, inputEl);
      if (handled === true) return true;
    }
    if (entry.replaceOnPaste) {
      return this.setFieldValue(inputEl, pastedText.trim());
    }
    return this._appendPastedText(inputEl, pastedText);
  }

  _appendPastedText(inputEl, pastedText) {
    const entry = this.fields.get(inputEl);
    if (!entry || typeof pastedText !== 'string' || !pastedText) return false;
    const sanitized = pastedText.replace(/[\r\n]+/g, ' ');
    let added = false;
    for (const rawCh of sanitized) {
      if (entry.buffer.getCharCount() >= entry.maxLength) break;
      let ch = rawCh;
      if (entry.displayMode === 'room-code') {
        ch = ch.toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (!ch) continue;
      }
      if (!entry.allowSpace && ch === ' ') continue;
      entry.buffer.append(ch);
      added = true;
    }
    if (added) {
      this._syncInputDom(entry);
    }
    return added;
  }

  isVirtualOnlyLocked() {
    return this.virtualOnlyLock;
  }

  setVirtualOnlyLock(locked) {
    const next = Boolean(locked);
    if (this.virtualOnlyLock === next) return;
    this.virtualOnlyLock = next;
    this._applyAllFieldModes();
    this.onLockStateChange(this.virtualOnlyLock);
  }

  getActiveField() {
    return this.activeInput;
  }

  clearActiveField() {
    const current = this.activeInput;
    this.activeInput = null;
    if (current && typeof current.blur === 'function') {
      try {
        current.blur();
      } catch {
        // ignore blur failure
      }
    }
  }

  setActiveField(inputEl, { openKeyboard = true } = {}) {
    if (!inputEl || !this.fields.has(inputEl) || inputEl.disabled) return;
    this.activeInput = inputEl;
    this.onFieldActivate(inputEl, this.getFieldMeta(inputEl), {
      userTriggered: Boolean(openKeyboard),
    });
  }

  getFieldMeta(inputEl) {
    const entry = this.fields.get(inputEl);
    if (!entry) return null;
    return {
      label: entry.label,
      displayMode: entry.displayMode,
      allowSpace: entry.allowSpace,
      allowPaste: entry.allowPaste,
      charCount: entry.buffer.getCharCount(),
      byteLength: entry.buffer.getByteLength(),
      preview:
        entry.displayMode === 'room-code'
          ? entry.buffer.readPlaintext() || '----'
          : entry.buffer.getObfuscatedPreview(),
    };
  }

  _syncInputDom(entry) {
    if (entry.displayMode === 'room-code') {
      entry.inputEl.value = entry.buffer.readPlaintext();
    } else if (entry.revealInNativeMode && !this.isStrictVirtualMode()) {
      entry.inputEl.value = entry.buffer.readPlaintext();
    } else {
      // Sıfır DOM İzi: Gizli alanlarda HTML input.value içine açık karakter yazılmaz, maske basılır
      entry.inputEl.value = entry.buffer.getMaskedText();
    }

    const meta = this.getFieldMeta(entry.inputEl);
    entry.onChange(meta);
    this.onBufferChange(entry.inputEl, meta);
  }

  appendChar(inputEl, rawChar) {
    const entry = this.fields.get(inputEl);
    if (!entry || entry.inputEl.disabled) return false;
    if (typeof rawChar !== 'string' || rawChar.length === 0) return false;

    let ch = rawChar;
    if (entry.displayMode === 'room-code') {
      ch = ch.toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (!ch) return false;
    }

    if (!entry.allowSpace && ch === ' ') {
      return false;
    }

    if (entry.buffer.getCharCount() >= entry.maxLength) {
      return false;
    }

    entry.buffer.append(ch);
    this._syncInputDom(entry);
    return true;
  }

  backspace(inputEl) {
    const entry = this.fields.get(inputEl);
    if (!entry || entry.inputEl.disabled) return false;
    const removed = entry.buffer.backspace();
    if (removed) {
      this._syncInputDom(entry);
    }
    return removed;
  }

  clearField(inputEl) {
    const entry = this.fields.get(inputEl);
    if (!entry) return;
    entry.buffer.clear();
    this._syncInputDom(entry);
  }

  setFieldValue(inputEl, plainText) {
    const entry = this.fields.get(inputEl);
    if (!entry || entry.inputEl.disabled) return false;
    entry.buffer.clear();
    if (typeof plainText === 'string' && plainText.length > 0) {
      const sanitized = plainText.replace(/[\r\n]+/g, ' ');
      for (const rawCh of sanitized) {
        if (entry.buffer.getCharCount() >= entry.maxLength) break;
        let ch = rawCh;
        if (entry.displayMode === 'room-code') {
          ch = ch.toUpperCase().replace(/[^A-Z0-9]/g, '');
          if (!ch) continue;
        }
        if (!entry.allowSpace && ch === ' ') continue;
        entry.buffer.append(ch);
      }
    }
    this._syncInputDom(entry);
    return true;
  }

  submitField(inputEl) {
    const entry = this.fields.get(inputEl);
    if (!entry || entry.inputEl.disabled) return;
    entry.onSubmit();
  }

  readValue(inputEl) {
    const entry = this.fields.get(inputEl);
    if (!entry) return inputEl ? inputEl.value : '';
    return entry.buffer.readPlaintext();
  }

  clearAll() {
    this.fields.forEach((entry) => {
      entry.buffer.clear();
      this._syncInputDom(entry);
    });
    this.activeInput = null;
  }

  _handleGlobalPaste(event) {
    if (this.isBypassed()) return;
    const eventTarget = event.target instanceof Element ? event.target : null;
    if (eventTarget && !this.fields.has(eventTarget)) {
      return;
    }
    const target =
      eventTarget && this.fields.has(eventTarget)
        ? eventTarget
        : this.activeInput && this.fields.has(this.activeInput)
          ? this.activeInput
          : null;
    if (!target) return;
    const entry = this.fields.get(target);
    if (!entry || !entry.allowPaste || entry.inputEl.disabled) return;
    if (event.cancelable) event.preventDefault();
    event.stopPropagation();
    const pasted = event.clipboardData ? event.clipboardData.getData('text') : '';
    if (pasted) {
      this.pasteIntoField(target, pasted);
    }
  }

  _handleGlobalKeyDown(event) {
    if (this.isBypassed()) return;

    if (event.key === 'Escape') {
      this.onEscapeKey(event);
      return;
    }

    const target =
      this.activeInput && document.activeElement === this.activeInput
        ? this.activeInput
        : this.fields.has(event.target)
          ? event.target
          : this.activeInput && this.fields.has(this.activeInput)
            ? this.activeInput
            : null;

    // Maksimum Güvenlik (Sadece Sanal Klavye) modu aktifken fiziksel klavye keydown olaylarını engelle
    if (this.virtualOnlyLock) {
      const isNativePasteFallback =
        event.target &&
        event.target.dataset &&
        event.target.dataset.allowNativePaste === 'true' &&
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        (event.key || '').toLowerCase() === 'v';
      if (isNativePasteFallback) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const now = Date.now();
      if (now - this.lastBlockNoticeAt > 2500) {
        this.lastBlockNoticeAt = now;
        this.onPhysicalKeyBlocked();
      }
      return;
    }

    // Sanal klavye kapalıyken normal fiziksel/mobil klavye & sağ tık yapıştırma doğal işler
    if (!this.isStrictVirtualMode()) {
      return;
    }

    if (
      target &&
      (event.ctrlKey || event.metaKey) &&
      !event.altKey &&
      (event.key || '').toLowerCase() === 'v'
    ) {
      const entry = this.fields.get(target);
      if (entry && entry.allowPaste && !entry.inputEl.disabled) {
        if (navigator.clipboard && typeof navigator.clipboard.readText === 'function') {
          event.preventDefault();
          event.stopPropagation();
          navigator.clipboard
            .readText()
            .then((clipText) => {
              if (clipText) {
                this.pasteIntoField(target, clipText);
              }
            })
            .catch(() => {});
          return;
        }
      }
    }

    if (!target) return;
    const entry = this.fields.get(target);
    if (!entry || entry.inputEl.disabled) return;

    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }

    if (event.key === 'Backspace') {
      event.preventDefault();
      this.backspace(target);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      this.submitField(target);
    } else if (event.key && event.key.length === 1) {
      event.preventDefault();
      this.appendChar(target, event.key);
    }
  }

  destroy() {
    window.removeEventListener('keydown', this._onGlobalKeyDown, true);
    window.removeEventListener('paste', this._onGlobalPaste, true);
    this.fields.forEach((entry) => {
      entry.buffer.destroy();
      entry.inputEl.value = '';
    });
    this.fields.clear();
    this.activeInput = null;
  }
}
