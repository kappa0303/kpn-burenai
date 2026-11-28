import { SyntheticCapture } from './synthetic-capture.js';

const capture = new SyntheticCapture();
const page = chrome.runtime.getURL('synthetic.html');
let owner;

function trusted(sender) {
  return sender.id === chrome.runtime.id && sender.url === page && sender.frameId === 0 &&
    sender.documentLifecycle === 'active' && Number.isInteger(sender.tab?.id) && typeof sender.documentId === 'string';
}

function stop(reason) {
  capture.stop(reason);
  owner = undefined;
}

export function commandFor(message, sender) {
  if (!trusted(sender) || !message || typeof message !== 'object') return;
  const sameDocument = owner?.tab === sender.tab.id && owner.document === sender.documentId;
  if (message.command === 'status' && Object.keys(message).length === 1) {
    return sameDocument || !owner ? capture.diagnostics() : { phase: 'occupied' };
  }
  if (message.command === 'prepare' && Object.keys(message).length === 1 && (!owner || sameDocument)) {
    owner = { tab: sender.tab.id, document: sender.documentId };
    return capture.prepare();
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
  if (owner?.tab === tabId) stop('target-closed');
});
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (owner?.tab === tabId && (change.status === 'loading' || change.url && change.url !== page)) stop('target-changed');
});
chrome.tabs.onReplaced.addListener((_addedTabId, removedTabId) => {
  if (owner?.tab === removedTabId) stop('target-changed');
});
setInterval(() => void capture.tick(), 250);
