import { SyntheticCapture } from './synthetic-capture.js';

const capture = new SyntheticCapture();
const page = chrome.runtime.getURL('synthetic.html');
let owner;
let liveSource;

function trusted(sender) {
  return sender.id === chrome.runtime.id && sender.url === page && sender.frameId === 0 &&
    sender.documentLifecycle === 'active' && Number.isInteger(sender.tab?.id) && typeof sender.documentId === 'string';
}

function stop(reason) {
  const previous = liveSource;
  liveSource = undefined;
  if (previous) void chrome.tabs.sendMessage(previous.tab, { command: 'live-disable' }, { documentId: previous.document }).catch(() => {});
  capture.stop(reason);
  owner = undefined;
}

export function commandFor(message, sender) {
  if (!message || typeof message !== 'object' || sender?.id !== chrome.runtime.id) return;
  const liveSender = liveSource && sender.tab?.id === liveSource.tab && sender.documentId === liveSource.document &&
    sender.url === liveSource.address && sender.frameId === 0 && sender.documentLifecycle === 'active';
  if (liveSender && message.command === 'live-event' && Object.keys(message).length === 2) {
    try { capture.ingestLive(message.event); return { accepted: true }; }
    catch { stop('delivery-error'); return { accepted: false }; }
  }
  if (liveSender && message.command === 'live-stopped' && Object.keys(message).length === 1) {
    stop('manual-stop'); return { accepted: true };
  }
  if (sender.url === chrome.runtime.getURL('popup.html') && !sender.tab && message.command === 'live-bind' &&
      Object.keys(message).length === 5 && message.confirmed === true && Number.isInteger(message.tabId) &&
      typeof message.documentId === 'string' && typeof message.address === 'string' &&
      /^https:\/\/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}\/?(?:[?#].*)?$/.test(message.address) && !liveSource && owner) {
    return chrome.tabs.get(message.tabId).then(tab => {
      if (tab.url !== message.address) throw new Error('target-changed');
      capture.startLive(true);
      liveSource = { tab: message.tabId, document: message.documentId, address: message.address };
      return chrome.tabs.sendMessage(message.tabId, { command: 'live-enable' }, { documentId: message.documentId });
    }).then(result => {
      if (!result?.accepted) throw new Error('target-unavailable');
      return { accepted: true };
    }).catch(() => { stop('target-changed'); return { accepted: false }; });
  }
  if (!trusted(sender)) return;
  const sameDocument = owner?.tab === sender.tab.id && owner.document === sender.documentId;
  if (message.command === 'status' && Object.keys(message).length === 1) {
    return sameDocument || !owner ? capture.diagnostics() : { phase: 'occupied' };
  }
  if (message.command === 'prepare' && (Object.keys(message).length === 1 ||
      Object.keys(message).length === 2 && ['local', 'cloud'].includes(message.destination)) && (!owner || sameDocument)) {
    owner = { tab: sender.tab.id, document: sender.documentId };
    return capture.prepare(message.destination ?? 'local');
  }
  if (!sameDocument) return;
  switch (message.command) {
    case 'pair':
      if (Object.keys(message).length !== 5) return;
      return capture.pair(message).then(() => capture.diagnostics());
    case 'start':
      if (Object.keys(message).length !== 4 || message.confirmed !== true ||
          typeof message.endurance !== 'boolean') return;
      capture.start(message.participants, message.endurance);
      return capture.diagnostics();
    case 'stop':
      if (Object.keys(message).length !== 1) return;
      stop('manual-stop');
      return capture.diagnostics();
  }
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  Promise.resolve().then(() => commandFor(message, sender)).then(reply, () => reply({ error: 'invalid-operation' }));
  return true;
});
chrome.tabs.onRemoved.addListener(tabId => {
  if (owner?.tab === tabId || liveSource?.tab === tabId) stop('target-closed');
});
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (owner?.tab === tabId && (change.status === 'loading' || change.url && change.url !== page) ||
      liveSource?.tab === tabId && (change.status === 'loading' || change.url && change.url !== liveSource.address)) stop('target-changed');
});
chrome.tabs.onReplaced.addListener((_addedTabId, removedTabId) => {
  if (owner?.tab === removedTabId || liveSource?.tab === removedTabId) stop('target-changed');
});
setInterval(() => {
  void capture.tick().then(() => { if (liveSource && !capture.active) stop('lease-expired'); });
}, 250);
