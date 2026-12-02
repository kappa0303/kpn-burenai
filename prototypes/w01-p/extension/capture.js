(() => {
  if (globalThis.w01CaptureInstalled) return;
  globalThis.w01CaptureInstalled = true;
  let liveBound = false;
  const captions = new W01Captions({ onEvent: event => {
    if (!liveBound) return;
    chrome.runtime.sendMessage({ command: 'live-event', event }).then(result => {
      if (!result?.accepted && liveBound) stop('delivery-error');
    }, () => { if (liveBound) stop('delivery-error'); });
  } });
  const runtimeId = chrome.runtime.id;
  const popupURL = chrome.runtime.getURL('popup.html');
  const retired = new WeakSet();
  const reported = new WeakSet();
  const knownIssues = new Set(['missing-region', 'ambiguous-region', 'unknown-layout', 'row-limit']);
  let address;
  let layoutDetail = null;
  let failureSerial = 0;
  let capture;

  function disconnect() {
    const previous = capture;
    capture = undefined;
    if (!previous) return;
    previous.observer.disconnect();
    clearInterval(previous.timer);
  }

  function stop(code, detail = null) {
    layoutDetail = detail;
    if (liveBound) {
      liveBound = false;
      void chrome.runtime.sendMessage({ command: 'live-stopped' }).catch(() => {});
    }
    if (code !== 'stopped') failureSerial++;
    disconnect();
    captions.stop(code);
  }

  function handleError(error) {
    const known = error instanceof W01MeetDOM.LayoutError && knownIssues.has(error.message);
    stop(known ? error.message : 'capture-error', known ? error.detail : null);
  }

  function validCapture(current) {
    if (capture !== current || !captions.active) return false;
    try {
      if (chrome.runtime?.id !== runtimeId || !chrome.runtime.getManifest()) {
        stop('extension-changed');
        return false;
      }
    } catch {
      stop('extension-changed');
      return false;
    }
    if (location.href !== address) {
      stop('page-changed');
      return false;
    }
    return true;
  }

  function inspect(current, records) {
    if (capture !== current) return;
    const { region } = current;
    if (records && !records.some(record => region.contains(record.target) ||
        Array.from(record.removedNodes).some(node => node.contains(region)))) return;
    if (!validCapture(current)) return;
    try {
      if (W01MeetDOM.identify(document) !== region) {
        stop('region-replaced');
        return;
      }
      if (records) {
        const removed = records.flatMap(record => Array.from(record.removedNodes));
        if (removed.some(node => node.contains(region))) {
          stop('region-replaced');
          return;
        }
        for (const key of current.visible) {
          if (removed.some(node => node.contains(key))) retired.add(key);
        }
        const readings = W01MeetDOM.read(region, key => captions.baseline.has(key) || retired.has(key), current.mode);
        const visible = new Set(readings.map(({ key }) => key));
        for (const key of current.visible) {
          if (!visible.has(key)) retired.add(key);
        }
        current.visible = visible;
        captions.observe(readings.filter(({ key }) => {
          if (!retired.has(key)) return true;
          if (!reported.has(key)) {
            reported.add(key);
            captions.note('replayedNode');
          }
          return false;
        }));
      }
      captions.tick();
      if (!captions.active) disconnect();
    } catch (error) {
      handleError(error);
    }
  }

  function start() {
    if (captions.active || ['capacity', 'page-changed', 'extension-changed'].includes(captions.issue)) return;
    if (location.origin !== 'https://meet.google.com' || !/^\/[a-z]{3}-[a-z]{4}-[a-z]{3}\/?$/.test(location.pathname)) {
      stop('not-meeting');
      return;
    }
    if (address && location.href !== address) {
      stop('page-changed');
      return;
    }
    try {
      const region = W01MeetDOM.identify(document);
      address = location.href;
      const { keys, mode } = W01MeetDOM.layout(region);
      const visible = new Set(keys);
      captions.start(visible);
      layoutDetail = null;
      const current = { region, visible, mode };
      current.observer = new MutationObserver(records => inspect(current, records));
      current.observer.observe(document, {
        subtree: true, childList: true, characterData: true, attributes: true,
        attributeFilter: ['class', 'jsname', 'hidden', 'aria-hidden', 'inert', 'style', 'role', 'tabindex', 'contenteditable']
      });
      current.timer = setInterval(() => inspect(current), 500);
      capture = current;
    } catch (error) {
      handleError(error);
    }
  }

  function leave() {
    if (address && captions.issue !== 'page-changed') stop('page-changed');
  }

  addEventListener('pagehide', leave);
  addEventListener('popstate', leave);
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender?.id !== runtimeId || sender.tab) return;
    if (sender.url === chrome.runtime.getURL('background.js') && ['live-enable', 'live-disable'].includes(message?.command)) {
      if (Object.keys(message).length !== 1) return;
      if (message.command === 'live-disable') { liveBound = false; respond({ accepted: true }); return; }
      if (!captions.active) return;
      // Restart from a fresh baseline so old partial captions and sequence
      // numbers cannot be mistaken for newly consented, paired input.
      disconnect();
      captions.stop();
      start();
      if (!captions.active || captions.seq !== 0) return;
      liveBound = true;
      respond({ accepted: true });
      return;
    }
    if (sender.url !== popupURL) return;
    if (!message || typeof message !== 'object' || Array.isArray(message)) return;
    if (message.command === 'start') {
      if (message.consent !== true || message.expectedAddress !== location.href ||
          Object.keys(message).length !== 3) return;
      start();
    } else if (message.command === 'structure') {
      if (captions.active || Object.keys(message).length !== 2 || message.expectedAddress !== location.href ||
          (address && address !== location.href) || location.origin !== 'https://meet.google.com' ||
          !/^\/[a-z]{3}-[a-z]{4}-[a-z]{3}\/?$/.test(location.pathname)) return;
      respond({
        version: 1, extensionVersion: chrome.runtime.getManifest().version,
        lastFailure: { issue: captions.issue, detail: layoutDetail },
        ...W01MeetDOM.diagnose(document)
      });
      return;
    } else {
      if (Object.keys(message).length !== 1) return;
      switch (message.command) {
        case 'stop':
          if (captions.active) stop('stopped');
          break;
        case 'status':
          break;
        case 'export':
          respond(captions.active ? null : captions.snapshot(true));
          return;
        case 'diagnostics':
          respond(captions.report());
          return;
        default:
          return;
      }
    }
    respond({ ...captions.snapshot(), layoutDetail, failureSerial });
  });
})();
