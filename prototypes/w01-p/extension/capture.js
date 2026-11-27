(() => {
  if (globalThis.w01CaptureInstalled) return;
  globalThis.w01CaptureInstalled = true;
  const captions = new W01Captions();
  let region;
  let address;
  let timer;
  let observer;

  function disconnect() {
    observer?.disconnect();
    observer = undefined;
    clearInterval(timer);
    timer = undefined;
    region = undefined;
  }

  function stop(code) {
    disconnect();
    captions.stop(code);
  }

  const knownIssues = new Set(['missing-region', 'ambiguous-region', 'unknown-layout', 'row-limit']);
  function handleError(error) {
    stop(knownIssues.has(error.message) ? error.message : 'capture-error');
  }

  function scan() {
    if (!captions.active) return;
    try {
      if (location.href !== address) {
        stop('page-changed');
        return;
      }
      if (W01MeetDOM.identify(document) !== region) {
        stop('region-replaced');
        return;
      }
      captions.observe(W01MeetDOM.read(region, captions.baseline));
      captions.tick();
      if (!captions.active) disconnect();
    } catch (error) {
      handleError(error);
    }
  }

  function start() {
    if (captions.active || captions.issue === 'capacity') return;
    if (location.origin !== 'https://meet.google.com' || !/^\/[a-z]{3}-[a-z]{4}-[a-z]{3}\/?$/.test(location.pathname)) {
      stop('not-meeting');
      return;
    }
    if (address && location.href !== address) {
      stop('page-changed');
      return;
    }
    try {
      region = W01MeetDOM.identify(document);
      address = location.href;
      captions.start(W01MeetDOM.keys(region));
      observer = new MutationObserver(records => {
        if (records.some(record => Array.from(record.removedNodes).some(node => node.contains(region)))) {
          stop('region-replaced');
          return;
        }
        if (records.some(record => region?.contains(record.target))) scan();
      });
      observer.observe(document, {
        subtree: true, childList: true, characterData: true, attributes: true,
        attributeFilter: ['class', 'jsname']
      });
      timer = setInterval(scan, 250);
    } catch (error) {
      handleError(error);
    }
  }

  function leave() {
    if (captions.active) stop('page-changed');
  }

  addEventListener('pagehide', leave);
  addEventListener('popstate', leave);
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL('popup.html')) return;
    switch (message.command) {
      case 'start':
        if (message.consent === true) start();
        break;
      case 'stop':
        if (captions.active) stop('stopped');
        break;
      case 'status':
        break;
      case 'export':
        respond(captions.active ? null : captions.snapshot(true));
        return;
      default:
        return;
    }
    respond(captions.snapshot());
  });
})();
