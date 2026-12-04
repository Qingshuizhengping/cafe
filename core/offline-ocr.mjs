export async function offlineOcrReady(prepare = false) {
  const worker = navigator.serviceWorker?.controller;
  if (!worker) return false;
  return new Promise(resolve => {
    const channel = new MessageChannel();
    const finish = ready => {
      clearTimeout(timeout);
      channel.port1.close();
      resolve(ready);
    };
    const timeout = setTimeout(() => finish(false), prepare ? 120000 : 1500);
    channel.port1.onmessage = event => finish(event.data?.ready === true);
    worker.postMessage(prepare ? 'ocr-prepare' : 'ocr-status', [channel.port2]);
  });
}

export function onOfflineOcrReady() {
  window.dispatchEvent(new Event('doudang-ocr-ready'));
}
