import { getCurrentLang, t } from './i18n.js';
import {
  getAllLegalDocumentIds,
  getLegalDocumentContent,
  getUserGuideContent,
} from './legalDocuments.js';

export const LEGAL_CONSENT_STORAGE_KEY = 'pairwire_legal_consent_version';
export const LEGAL_CONSENT_VERSION = '2026-12-12-v1';

export function hasAcceptedLegalConsent(storage = globalThis.localStorage) {
  try {
    return storage?.getItem(LEGAL_CONSENT_STORAGE_KEY) === LEGAL_CONSENT_VERSION;
  } catch {
    return false;
  }
}

export function recordLegalConsentAcceptance(storage = globalThis.localStorage) {
  try {
    storage?.setItem(LEGAL_CONSENT_STORAGE_KEY, LEGAL_CONSENT_VERSION);
    return true;
  } catch {
    return false;
  }
}

export function openLegalDocumentViewer(docId) {
  const modal = document.getElementById('legalDocViewerModal');
  const titleEl = document.getElementById('legalDocViewerTitle');
  const pathEl = document.getElementById('legalDocViewerPath');
  const bodyEl = document.getElementById('legalDocViewerBody');
  const closeBtn = document.getElementById('legalDocViewerCloseBtn');

  const content =
    docId === 'guide'
      ? getUserGuideContent(getCurrentLang())
      : getLegalDocumentContent(docId, getCurrentLang());
  if (!modal || !titleEl || !bodyEl || !content) return;

  titleEl.textContent = content.title;
  if (pathEl) {
    pathEl.textContent = content.docPath;
  }
  bodyEl.textContent = '';
  for (const paragraph of content.sections) {
    const p = document.createElement('p');
    p.className = 'legal-doc-paragraph';
    p.textContent = paragraph;
    bodyEl.appendChild(p);
  }
  if (closeBtn) {
    closeBtn.textContent = t('legalViewerClose');
  }

  modal.classList.remove('hidden');

  const closeModal = () => {
    modal.classList.add('hidden');
  };

  if (closeBtn) {
    closeBtn.onclick = closeModal;
  }
  modal.onclick = (event) => {
    if (event.target === modal) {
      closeModal();
    }
  };
}

export function renderLegalConsentCards(containerEl) {
  if (!containerEl) return;
  const lang = getCurrentLang();
  containerEl.textContent = '';

  for (const docId of getAllLegalDocumentIds()) {
    const doc = getLegalDocumentContent(docId, lang);
    if (!doc) continue;

    const card = document.createElement('article');
    card.className = 'legal-summary-card';

    const headRow = document.createElement('div');
    headRow.className = 'legal-summary-head';

    const title = document.createElement('h3');
    title.className = 'legal-summary-title';
    title.textContent = doc.title;

    const readBtn = document.createElement('button');
    readBtn.type = 'button';
    readBtn.className = 'btn btn-secondary legal-read-btn';
    readBtn.textContent = t('legalReadFull');
    readBtn.addEventListener('click', () => {
      openLegalDocumentViewer(doc.id);
    });

    headRow.appendChild(title);
    headRow.appendChild(readBtn);

    const summary = document.createElement('p');
    summary.className = 'legal-summary-text';
    summary.textContent = doc.summary;

    card.appendChild(headRow);
    card.appendChild(summary);
    containerEl.appendChild(card);
  }
}

export function ensureLegalConsent() {
  if (hasAcceptedLegalConsent()) {
    return Promise.resolve(true);
  }

  const modal = document.getElementById('legalConsentModal');
  const cardsContainer = document.getElementById('legalSummaryList');
  const checkbox = document.getElementById('legalConsentCheckbox');
  const acceptBtn = document.getElementById('legalAcceptBtn');
  const declineBtn = document.getElementById('legalDeclineBtn');
  const declinedScreen = document.getElementById('legalDeclinedScreen');
  const reconsiderBtn = document.getElementById('legalReconsiderBtn');

  if (!modal || !checkbox || !acceptBtn || !declineBtn) {
    return Promise.resolve(true);
  }

  renderLegalConsentCards(cardsContainer);
  checkbox.checked = false;
  acceptBtn.disabled = true;
  if (declinedScreen) {
    declinedScreen.classList.add('hidden');
  }
  modal.classList.remove('hidden');

  return new Promise((resolve) => {
    const syncAcceptState = () => {
      acceptBtn.disabled = !checkbox.checked;
    };

    const onAccept = () => {
      if (!checkbox.checked) return;
      recordLegalConsentAcceptance();
      modal.classList.add('hidden');
      if (declinedScreen) {
        declinedScreen.classList.add('hidden');
      }
      cleanup();
      resolve(true);
    };

    const onDecline = () => {
      modal.classList.add('hidden');
      if (declinedScreen) {
        declinedScreen.classList.remove('hidden');
      } else {
        cleanup();
        resolve(false);
      }
    };

    const onReconsider = () => {
      renderLegalConsentCards(cardsContainer);
      checkbox.checked = false;
      syncAcceptState();
      if (declinedScreen) {
        declinedScreen.classList.add('hidden');
      }
      modal.classList.remove('hidden');
    };

    const cleanup = () => {
      checkbox.removeEventListener('change', syncAcceptState);
      acceptBtn.removeEventListener('click', onAccept);
      declineBtn.removeEventListener('click', onDecline);
      if (reconsiderBtn) {
        reconsiderBtn.removeEventListener('click', onReconsider);
      }
    };

    checkbox.addEventListener('change', syncAcceptState);
    acceptBtn.addEventListener('click', onAccept);
    declineBtn.addEventListener('click', onDecline);
    if (reconsiderBtn) {
      reconsiderBtn.addEventListener('click', onReconsider);
    }
  });
}
