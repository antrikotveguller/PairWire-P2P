const CALCULATOR_FAVICON_DATA_URI =
  'data:image/svg+xml,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="12" fill="#1e293b"/><rect x="14" y="10" width="36" height="14" rx="3" fill="#94a3b8"/><rect x="14" y="30" width="10" height="8" rx="2" fill="#e2e8f0"/><rect x="27" y="30" width="10" height="8" rx="2" fill="#e2e8f0"/><rect x="40" y="30" width="10" height="8" rx="2" fill="#f59e0b"/><rect x="14" y="42" width="10" height="8" rx="2" fill="#e2e8f0"/><rect x="27" y="42" width="10" height="8" rx="2" fill="#e2e8f0"/><rect x="40" y="42" width="10" height="8" rx="2" fill="#3b82f6"/></svg>'
  );

function tokenizeExpression(expr) {
  const tokens = [];
  let i = 0;
  const s = expr.replace(/\s+/g, '');

  while (i < s.length) {
    const ch = s[i];
    if (/[0-9.]/.test(ch)) {
      let numStr = ch;
      i += 1;
      while (i < s.length && /[0-9.]/.test(s[i])) {
        numStr += s[i];
        i += 1;
      }
      const val = Number(numStr);
      if (!Number.isFinite(val)) throw new Error('Sayı hatası');
      tokens.push({ type: 'num', value: val });
      continue;
    }

    if (/[a-zA-Z]/.test(ch)) {
      let ident = ch;
      i += 1;
      while (i < s.length && /[a-zA-Z0-9]/.test(s[i])) {
        ident += s[i];
        i += 1;
      }
      if (ident === 'pi') {
        tokens.push({ type: 'num', value: Math.PI });
      } else if (ident === 'e') {
        tokens.push({ type: 'num', value: Math.E });
      } else {
        tokens.push({ type: 'fn', value: ident });
      }
      continue;
    }

    if ('+-*/^%()'.includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      i += 1;
      continue;
    }

    throw new Error('Geçersiz ifade');
  }
  return tokens;
}

function evaluateSafeMath(expr, useDegrees) {
  const tokens = tokenizeExpression(expr);
  if (tokens.length === 0) return 0;

  let pos = 0;
  const peek = () => tokens[pos] || null;
  const consume = () => tokens[pos++];

  const toRad = (v) => (useDegrees ? (v * Math.PI) / 180 : v);

  function parseExpression() {
    let left = parseTerm();
    while (peek() && peek().type === 'op' && (peek().value === '+' || peek().value === '-')) {
      const op = consume().value;
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  function parseTerm() {
    let left = parsePower();
    while (
      peek() &&
      peek().type === 'op' &&
      (peek().value === '*' || peek().value === '/' || peek().value === '%')
    ) {
      const op = consume().value;
      const right = parsePower();
      if (op === '*') left *= right;
      else if (op === '/') {
        if (right === 0) throw new Error('Sıfıra bölünemez');
        left /= right;
      } else {
        left %= right;
      }
    }
    return left;
  }

  function parsePower() {
    const base = parseUnary();
    if (peek() && peek().type === 'op' && peek().value === '^') {
      consume();
      const exp = parsePower();
      return Math.pow(base, exp);
    }
    return base;
  }

  function parseUnary() {
    if (peek() && peek().type === 'op' && (peek().value === '+' || peek().value === '-')) {
      const op = consume().value;
      const val = parseUnary();
      return op === '-' ? -val : val;
    }
    return parsePrimary();
  }

  function parsePrimary() {
    const tok = peek();
    if (!tok) throw new Error('Eksik ifade');

    if (tok.type === 'num') {
      consume();
      return tok.value;
    }

    if (tok.type === 'fn') {
      const fnName = consume().value;
      if (!peek() || peek().type !== 'op' || peek().value !== '(') {
        throw new Error('Parantez gerekli');
      }
      consume();
      const arg = parseExpression();
      if (!peek() || peek().type !== 'op' || peek().value !== ')') {
        throw new Error('Parantez kapatılmadı');
      }
      consume();

      switch (fnName) {
        case 'sin':
          return Math.sin(toRad(arg));
        case 'cos':
          return Math.cos(toRad(arg));
        case 'tan':
          return Math.tan(toRad(arg));
        case 'sqrt':
          if (arg < 0) throw new Error('Negatif kök');
          return Math.sqrt(arg);
        case 'log':
          if (arg <= 0) throw new Error('Geçersiz logaritma');
          return Math.log10(arg);
        case 'ln':
          if (arg <= 0) throw new Error('Geçersiz ln');
          return Math.log(arg);
        case 'abs':
          return Math.abs(arg);
        default:
          throw new Error('Bilinmeyen fonksiyon');
      }
    }

    if (tok.type === 'op' && tok.value === '(') {
      consume();
      const inner = parseExpression();
      if (!peek() || peek().type !== 'op' || peek().value !== ')') {
        throw new Error('Parantez kapatılmadı');
      }
      consume();
      return inner;
    }

    throw new Error('Sözdizimi hatası');
  }

  const result = parseExpression();
  if (pos < tokens.length) {
    throw new Error('Sözdizimi hatası');
  }
  if (!Number.isFinite(result)) {
    throw new Error('Tanımsız sonuç');
  }
  return Math.round(result * 1e12) / 1e12;
}

/**
 * Tek tıkla, çift ESC ile veya mobilde üst bara 3 hızlı dokunuşla tetiklenen
 * Sahte Ekran / Panik Kamuflaj Modu (Tam çalışan Bilimsel Hesap Makinesi).
 */
export class DecoyModeController {
  /**
   * @param {{
   *   triggerBtn: HTMLElement,
   *   topbarEl: HTMLElement,
   *   appShellEl: HTMLElement,
   *   privacyCurtainEl: HTMLElement,
   *   autoLockEl: HTMLElement,
   *   iosModalEl: HTMLElement,
   *   decoyViewEl: HTMLElement,
   *   exprEl: HTMLElement,
   *   resultEl: HTMLElement,
   *   degModeBtn: HTMLElement,
   *   memBadgeEl: HTMLElement,
   *   onTriggerDecoy: () => void,
   * }} options
   */
  constructor(options) {
    this.el = options;
    this.onTriggerDecoy = options.onTriggerDecoy || (() => {});
    this.active = false;
    this.lastEscTime = 0;
    this.topbarTapTimes = [];

    this.calc = {
      expr: '',
      result: '0',
      memory: 0,
      useDegrees: true,
    };

    this._bindTriggers();
    this._bindCalculatorButtons();
    this._bindCalculatorKeyboard();
    this._renderCalc();
  }

  isActive() {
    return this.active;
  }

  _bindTriggers() {
    if (this.el.triggerBtn) {
      this.el.triggerBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        this.activate();
      });
    }

    window.addEventListener('keydown', (event) => {
      if (this.active) return;
      if (event.key === 'Escape') {
        const now = Date.now();
        if (now - this.lastEscTime <= 500) {
          this.lastEscTime = 0;
          this.activate();
        } else {
          this.lastEscTime = now;
        }
      }
    });

    if (this.el.topbarEl) {
      this.el.topbarEl.addEventListener('click', (event) => {
        if (this.active) return;
        const target = event.target;
        if (
          target instanceof HTMLElement &&
          target.closest('button, a, input, select')
        ) {
          return;
        }
        const now = Date.now();
        this.topbarTapTimes.push(now);
        this.topbarTapTimes = this.topbarTapTimes.filter((t) => now - t <= 900);
        if (this.topbarTapTimes.length >= 3) {
          this.topbarTapTimes = [];
          this.activate();
        }
      });
    }
  }

  activate() {
    if (this.active) return;
    this.active = true;

    try {
      this.onTriggerDecoy();
    } catch {
      // Oturum imhası sırasında olası hatalar kamuflajı geciktirmemeli
    }

    if (this.el.appShellEl) this.el.appShellEl.classList.add('hidden');
    if (this.el.privacyCurtainEl) this.el.privacyCurtainEl.classList.add('hidden');
    if (this.el.autoLockEl) this.el.autoLockEl.classList.add('hidden');
    if (this.el.iosModalEl) this.el.iosModalEl.classList.add('hidden');
    if (this.el.decoyViewEl) this.el.decoyViewEl.classList.remove('hidden');

    document.title = 'Hesap Makinesi';
    const metaDesc = document.querySelector('meta[name="description"]');
    if (metaDesc) {
      metaDesc.setAttribute('content', 'Standart ve bilimsel hesap makinesi.');
    }

    let iconLink = document.querySelector('link[rel="icon"]');
    if (!iconLink) {
      iconLink = document.createElement('link');
      iconLink.setAttribute('rel', 'icon');
      document.head.appendChild(iconLink);
    }
    iconLink.setAttribute('href', CALCULATOR_FAVICON_DATA_URI);

    const appleIcon = document.querySelector('link[rel="apple-touch-icon"]');
    if (appleIcon) {
      appleIcon.setAttribute('href', CALCULATOR_FAVICON_DATA_URI);
    }
  }

  _bindCalculatorButtons() {
    if (!this.el.decoyViewEl) return;
    const buttons = this.el.decoyViewEl.querySelectorAll('[data-calc-action]');
    buttons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const action = btn.getAttribute('data-calc-action');
        const value = btn.getAttribute('data-calc-val') || '';
        this._handleCalcInput(action, value);
      });
    });
  }

  _bindCalculatorKeyboard() {
    window.addEventListener('keydown', (event) => {
      if (!this.active) return;
      const k = event.key;
      if (/^[0-9.]$/.test(k) || '+-*/^()%'.includes(k)) {
        event.preventDefault();
        this._handleCalcInput('append', k);
      } else if (k === 'Enter' || k === '=') {
        event.preventDefault();
        this._handleCalcInput('eval', '');
      } else if (k === 'Backspace') {
        event.preventDefault();
        this._handleCalcInput('back', '');
      } else if (k === 'Escape' || k === 'Delete') {
        event.preventDefault();
        this._handleCalcInput('clear', '');
      }
    });
  }

  _handleCalcInput(action, value) {
    switch (action) {
      case 'append':
        this.calc.expr += value;
        break;
      case 'fn':
        this.calc.expr += `${value}(`;
        break;
      case 'sq':
        if (this.calc.expr) {
          this.calc.expr = `(${this.calc.expr})^2`;
        } else {
          this.calc.expr = `(${this.calc.result})^2`;
        }
        break;
      case 'inv':
        if (this.calc.expr) {
          this.calc.expr = `1/(${this.calc.expr})`;
        } else {
          this.calc.expr = `1/(${this.calc.result})`;
        }
        break;
      case 'neg':
        if (this.calc.expr.startsWith('-')) {
          this.calc.expr = this.calc.expr.slice(1);
        } else if (this.calc.expr) {
          this.calc.expr = `-(${this.calc.expr})`;
        } else if (this.calc.result !== '0') {
          this.calc.expr = String(-Number(this.calc.result));
        }
        break;
      case 'back':
        this.calc.expr = this.calc.expr.slice(0, -1);
        break;
      case 'clear':
        this.calc.expr = '';
        this.calc.result = '0';
        break;
      case 'toggle-deg':
        this.calc.useDegrees = !this.calc.useDegrees;
        break;
      case 'mc':
        this.calc.memory = 0;
        break;
      case 'mr':
        this.calc.expr += String(this.calc.memory);
        break;
      case 'mplus': {
        const current = Number(this.calc.result);
        if (Number.isFinite(current)) this.calc.memory += current;
        break;
      }
      case 'mminus': {
        const current = Number(this.calc.result);
        if (Number.isFinite(current)) this.calc.memory -= current;
        break;
      }
      case 'eval':
        try {
          const targetExpr = this.calc.expr || this.calc.result;
          const evaluated = evaluateSafeMath(targetExpr, this.calc.useDegrees);
          this.calc.result = String(evaluated);
          this.calc.expr = String(evaluated);
        } catch {
          this.calc.result = 'Hata';
        }
        break;
      default:
        break;
    }

    this._renderCalc();
  }

  _renderCalc() {
    if (this.el.exprEl) {
      this.el.exprEl.textContent = this.calc.expr || ' ';
    }
    if (this.el.resultEl) {
      this.el.resultEl.textContent = this.calc.result;
    }
    if (this.el.degModeBtn) {
      this.el.degModeBtn.textContent = this.calc.useDegrees ? 'DEG' : 'RAD';
    }
    if (this.el.memBadgeEl) {
      this.el.memBadgeEl.textContent =
        this.calc.memory !== 0 ? `M: ${this.calc.memory}` : 'M: 0';
    }
  }
}
