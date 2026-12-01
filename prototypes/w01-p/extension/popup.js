const get = id => document.getElementById(id);
const consent = get('consent');
const start = get('start');
const stop = get('stop');
const live = get('live');
const save = get('export');
const structureSave = get('structure');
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
  'capture-error': '字幕取得中にエラーが発生しました。',
  'delivery-error': '会議への配送を確認できないため停止しました。'
};

const blockedIssues = new Set(['page-changed', 'capacity', 'extension-changed']);
const layoutDetails = {
  'layout-changed': '取得中に字幕の検出方式が変わりました。',
  'competing-layouts': '旧方式と新方式の字幕候補が混在しています。',
  'structural-inner-region': '字幕内の表示領域を一意に判定できません。',
  'structural-speaker-path': '話者候補の周囲が想定した発言行の構造ではありません。',
  'structural-body-ambiguous': '話者情報の隣に本文候補を一つだけ特定できません。',
  'structural-unsafe-candidate': '話者または本文候補に対象外の構造があります。',
  'structural-unclassified-content': '発言行として判定できない表示内容があります。',
  'no-region': '領域候補が0件です。',
  'multiple-regions': '領域候補が複数あります。',
  'hidden-region': '領域候補が非表示です。',
  'too-many-rows': '行候補が100件を超えました。',
  'nested-rows': '行候補が別の行候補の中にあります。',
  'body-outside-row': '行の外に本文候補があります。',
  'region-content-without-rows': '領域に表示内容がありますが、行候補がありません。',
  'multiple-speakers-in-row': '同じ行に話者候補が複数あります。',
  'multiple-bodies-in-row': '同じ行に本文候補が複数あります。',
  'speaker-body-overlap': '話者候補と本文候補が入れ子になっています。',
  'row-content-without-body': '行に表示内容がありますが、本文候補がありません。',
  'blocked-candidate-descendant': '話者または本文候補内に取得対象外の要素があります。'
};

function controls() {
  start.disabled = busy || connectionLost || !supported || state?.active || !consent.checked ||
    blockedIssues.has(state?.issue);
  consent.disabled = busy || connectionLost || !supported || Boolean(state?.active) || blockedIssues.has(state?.issue);
  structureSave.disabled = busy || connectionLost || !supported || Boolean(state?.active) || ['page-changed', 'extension-changed'].includes(state?.issue);
  stop.disabled = busy || (!state?.active && !connectionLost);
  live.disabled = busy || connectionLost || !state?.active || !documentId;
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
  const newFailure = next?.issue && (next.issue !== state?.issue || next.failureSerial !== state?.failureSerial);
  if (next?.active) consent.checked = true;
  else if (state?.active || newFailure) consent.checked = false;
  connectionLost = false;
  state = next;
  get('status').textContent = !supported ? 'Meet 会議のタブで開いてください。' :
    next?.active ? '取得中・同意確認済み' : next?.issue ? '異常を検出して停止' : '待機・停止中';
  get('recent').textContent = `直近20件（全 ${next?.count ?? 0} 件）`;
  const details = next?.diagnostics;
  get('metrics').textContent = details ?
    `話者不明 ${next.unknown ?? 0}件 ・ 改訂 ${details.revisions ?? 0}件 ・ 同一観測 ${details.unchanged ?? 0}回` +
    (next.startedAt ? ` ｜ 最新の開始 ${new Date(next.startedAt).toLocaleTimeString('ja-JP')} ・ 経過 ${Math.floor(next.elapsedMs / 1000)}秒` : '') : '';
  get('notice').textContent = [
    issues[next?.issue],
    layoutDetails[next?.layoutDetail],
    next?.issue && !next.active && !next.count ? '字幕は取得できていません。' : '',
    next?.issue && !blockedIssues.has(next.issue) ?
      '字幕が画面に表示された状態で構造診断を保存できます。同意を確認してから再試行できます。' : '',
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

async function bindDocument() {
  const [target] = await chrome.scripting.executeScript({
    target: { tabId }, files: ['captions.js', 'meet-dom.js', 'capture.js']
  });
  if (!target?.documentId) throw new Error('target unavailable');
  documentId = target.documentId;
}

async function run(command) {
  if (busy || !supported || (command === 'start' && start.disabled)) return;
  busy = true;
  actionVersion++;
  controls();
  try {
    if (command === 'live') {
      const result = await chrome.runtime.sendMessage({ command: 'live-bind', tabId, documentId, address: tabAddress, confirmed: true });
      if (!result?.accepted) throw new Error('live unavailable');
      get('notice').textContent = 'ペアリング済みのローカル会議へ送信中。接続後の新しい字幕から送ります。';
    } else if (command === 'start') {
      await bindDocument();
      renderResponse(await send(command, { consent: true, expectedAddress: tabAddress }));
    } else if (command === 'stop') {
      consent.checked = false;
      renderResponse(await send(command));
    } else {
      if (command === 'structure' && !documentId) await bindDocument();
      const data = command === 'structure' ?
        await send(command, { expectedAddress: tabAddress }) : await send(command);
      if (!data) throw new Error('export unavailable');
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      const filenames = {
        structure: 'w01-p-dom-structure.json', diagnostics: 'w01-p-diagnostics.json', export: 'w01-p-captions.json'
      };
      link.download = filenames[command];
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
live.addEventListener('click', () => run('live'));
save.addEventListener('click', () => run('export'));
structureSave.addEventListener('click', () => run('structure'));
diagnosticSave.addEventListener('click', () => run('diagnostics'));

(async () => {
  get('version').textContent = `v${chrome.runtime.getManifest().version}`;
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
