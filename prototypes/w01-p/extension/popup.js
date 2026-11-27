const get = id => document.getElementById(id);
const consent = get('consent');
const start = get('start');
const stop = get('stop');
const save = get('export');
const diagnosticSave = get('diagnostics');
let tabId;
let tabAddress;
let documentId;
let connectionLost = false;
let state;
let busy = false;
let supported = false;
let refreshTimer;
let refreshing = false;
let actionVersion = 0;

const issues = {
  'missing-region': '字幕領域が見つかりません。標準字幕をオンにして確認してください。',
  'ambiguous-region': '字幕領域が複数見つかりました。',
  'region-replaced': '字幕領域が置き換わりました。',
  'unknown-layout': '字幕領域の構造を判定できません。',
  'row-limit': '画面上の字幕行数が上限に達しました。',
  'capacity': '保持上限に達しました。保存してからタブを再読み込みしてください。',
  'not-meeting': 'Meet 会議のタブで開いてください。',
  'page-changed': 'ページが変わりました。次の会議ではタブを再読み込みしてください。',
  'extension-changed': '拡張が無効化または更新されました。Meet タブを再読み込みしてください。',
  'capture-error': '字幕取得中にエラーが発生しました。'
};

function controls() {
  start.disabled = busy || connectionLost || !supported || state?.active || !consent.checked ||
    ['page-changed', 'capacity', 'extension-changed'].includes(state?.issue);
  stop.disabled = busy || (!state?.active && !connectionLost);
  save.disabled = busy || connectionLost || state?.active || !state?.count;
  diagnosticSave.disabled = busy || connectionLost || !state;
}

function renderList(list, values) {
  list.replaceChildren(...values.map(value => {
    const item = document.createElement('li');
    item.textContent = value;
    return item;
  }));
}

function render(next) {
  if ((state?.active && !next?.active) || next?.issue) consent.checked = false;
  connectionLost = false;
  state = next;
  get('status').textContent = !supported ? 'Meet 会議のタブで開いてください。' :
    next?.active ? '取得中' : next?.issue ? '異常を検出して停止' : '待機・停止中';
  get('recent').textContent = `直近20件（全 ${next?.count ?? 0} 件）`;
  const details = next?.diagnostics;
  get('metrics').textContent = details ?
    `話者不明 ${next.unknown ?? 0}件 ・ 改訂 ${details.revisions ?? 0}件 ・ 同一観測 ${details.unchanged ?? 0}回` +
    (next.startedAt ? ` ｜ 最新の開始 ${new Date(next.startedAt).toLocaleTimeString('ja-JP')} ・ 経過 ${Math.floor(next.elapsedMs / 1000)}秒` : '') : '';
  get('notice').textContent = [
    issues[next?.issue],
    details?.missingText ? `本文の欠損を検出 ${details.missingText} 回` : '',
    details?.uncertainBoundary ? `発話境界が不明 ${details.uncertainBoundary}回` : '',
    details?.replayedNode ? `再表示した行を除外 ${details.replayedNode}件` : '',
    details?.oversized ? `サイズ超過 ${details.oversized} 回` : ''
  ].filter(Boolean).join(' ');
  renderList(get('entries'), (next?.entries ?? []).toReversed().map(entry =>
    `${entry.capturedAt}  ${entry.speakerDisplayName ?? '話者不明'}  ${entry.state === 'final' ? '推定確定' : '暫定'} r${entry.revision} — ${entry.text}`));
  renderList(get('logs'), (next?.logs ?? []).toReversed().map(log =>
    `${log.at}  #${log.seq}  ${log.code}`));
  controls();
}

const send = (command, fields = {}) =>
  chrome.tabs.sendMessage(tabId, { command, ...fields }, documentId ? { documentId } : { frameId: 0 });

function renderResponse(next) {
  if (!next || typeof next.active !== 'boolean') throw new Error('missing state');
  render(next);
}

function reportConnectionLoss() {
  if (!state && !documentId) return;
  connectionLost = true;
  consent.checked = false;
  get('status').textContent = '取得状態を確認できません';
  get('notice').textContent = '停止を確認できない場合は、取得元の Meet タブを閉じてください。';
  controls();
}

async function refresh() {
  if (busy || refreshing || !supported) return;
  refreshing = true;
  const version = actionVersion;
  try {
    const next = await send('status');
    if (version === actionVersion) renderResponse(next);
  } catch {
    if (version === actionVersion) reportConnectionLoss();
  } finally {
    refreshing = false;
  }
}

async function run(command) {
  if (busy || !supported) return;
  busy = true;
  actionVersion++;
  controls();
  try {
    if (command === 'start') {
      const [target] = await chrome.scripting.executeScript({
        target: { tabId }, files: ['captions.js', 'meet-dom.js', 'capture.js']
      });
      if (!target?.documentId || !consent.checked) throw new Error('start unavailable');
      documentId = target.documentId;
      renderResponse(await send(command, { consent: true, expectedAddress: tabAddress }));
    } else if (command === 'stop') {
      consent.checked = false;
      renderResponse(await send(command));
    } else {
      const data = await send(command);
      if (!data) throw new Error('export unavailable');
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = command === 'diagnostics' ? 'w01-p-diagnostics.json' : 'w01-p-captions.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  } catch {
    if (command === 'stop' || (command === 'start' && documentId)) reportConnectionLoss();
    if (!connectionLost) get('notice').textContent = '操作を確認できませんでした。対象タブと拡張の状態を確認してください。';
  } finally {
    busy = false;
    controls();
  }
}

consent.addEventListener('change', controls);
start.addEventListener('click', () => run('start'));
stop.addEventListener('click', () => run('stop'));
save.addEventListener('click', () => run('export'));
diagnosticSave.addEventListener('click', () => run('diagnostics'));

(async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  tabId = tab?.id;
  tabAddress = tab?.url;
  supported = /^https:\/\/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}\/?(?:[?#]|$)/.test(tab?.url ?? '');
  render(undefined);
  await refresh();
  refreshTimer = setInterval(refresh, 750);
})().catch(() => {
  get('status').textContent = '対象タブを確認できませんでした。';
});
addEventListener('pagehide', () => clearInterval(refreshTimer));
