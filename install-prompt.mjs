import {offlineOcrReady} from './core/offline-ocr.mjs';

const dismissKey = 'doudang-install-dismissed';
const banner = document.getElementById('pwa-banner');
const guide = document.getElementById('pwa-guide');
const install = document.getElementById('pwa-install');
const standalone = matchMedia('(display-mode: standalone)');
const appleMobile = /iphone|ipad|ipod/i.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const nativeInstall = typeof navigator.install === 'function';
let browserPrompt;
let dismissed = false;
let bannerTimer;
try { dismissed = localStorage.getItem(dismissKey) === '1'; } catch {}

function showBanner(visible) {
  banner.hidden = !visible;
  document.body.classList.toggle('has-install-banner', visible);
}

function scheduleBanner() {
  clearTimeout(bannerTimer);
  if (dismissed || standalone.matches || navigator.standalone) return;
  if (browserPrompt || nativeInstall || appleMobile) {
    bannerTimer = setTimeout(() => showBanner(true), 1800);
  }
}

function dismiss() {
  dismissed = true;
  clearTimeout(bannerTimer);
  showBanner(false);
  try { localStorage.setItem(dismissKey, '1'); } catch {}
}

addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  browserPrompt = event;
  scheduleBanner();
});
addEventListener('appinstalled', dismiss);
standalone.addEventListener('change', () => {
  if (standalone.matches) dismiss();
});

install.addEventListener('click', async () => {
  if (install.getAttribute('aria-disabled') === 'true') return;
  const prompt = browserPrompt;
  browserPrompt = undefined;
  if (!prompt && !nativeInstall) {
    if (appleMobile) guide.showModal();
    return;
  }
  install.setAttribute('aria-disabled', 'true');
  try {
    if (prompt) {
      await prompt.prompt();
      if ((await prompt.userChoice).outcome === 'accepted') dismiss();
    } else {
      await navigator.install();
      dismiss();
    }
  } catch {
    // Browser prompts can be cancelled. Keep other installation paths available.
  } finally {
    install.removeAttribute('aria-disabled');
    if (!browserPrompt && !nativeInstall && !appleMobile) showBanner(false);
  }
});
document.getElementById('pwa-dismiss').onclick = dismiss;
document.getElementById('pwa-guide-close').onclick = () => guide.close();
guide.addEventListener('click', event => {
  if (event.target === guide) guide.close();
});
scheduleBanner();

const prepare = document.getElementById('offline-ocr-prepare');
const status = document.getElementById('offline-ocr-status');
const unavailable = '浏览器未能启用离线缓存。可联网使用识别。';

function showOcrState(ready) {
  prepare.disabled = ready || !navigator.serviceWorker?.controller;
  status.textContent = ready ? '离线识别已就绪' : '';
}

async function refreshOcr() {
  showOcrState(await offlineOcrReady());
}

prepare.onclick = async () => {
  prepare.disabled = true;
  status.textContent = '正在下载…';
  const ready = await offlineOcrReady(true);
  showOcrState(ready);
  if (!ready) status.textContent = '下载未完成，请联网重试。';
};
addEventListener('doudang-ocr-ready', () => showOcrState(true));

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('controllerchange', refreshOcr);
  navigator.serviceWorker.register(new URL('./sw.js', import.meta.url), {updateViaCache: 'none'})
    .then(refreshOcr)
    .catch(() => { status.textContent = unavailable; });
} else {
  status.textContent = unavailable;
}
