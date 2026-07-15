import { bootstrapFailureCopy, type AppLocale } from '../i18n/catalog';

export function renderBootstrapFailure(root: HTMLElement, retry: () => void, locale: AppLocale = 'ko'): void {
  const copy = bootstrapFailureCopy(locale);
  document.documentElement.lang = locale;
  const screen = document.createElement('main');
  screen.className = 'boot-screen';
  screen.dataset.bootError = 'true';
  screen.setAttribute('role', 'alert');
  screen.setAttribute('aria-live', 'assertive');
  screen.setAttribute('aria-busy', 'false');
  screen.innerHTML = `
    <p class="boot-wordmark">Vocal Drill</p>
    <h1>${copy.title}</h1>
    <p>${copy.body}</p>
    <button class="button button-primary" type="button" data-action="retry-bootstrap">${copy.retry}</button>
  `;
  screen.querySelector<HTMLButtonElement>('[data-action="retry-bootstrap"]')?.addEventListener('click', retry, { once: true });
  root.replaceChildren(screen);
}
