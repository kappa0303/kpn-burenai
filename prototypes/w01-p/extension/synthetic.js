const get = id => document.getElementById(id);
const version = chrome.runtime.getManifest().version;
const labels = {
  'pair-key': '公開鍵登録・ペアコード待ち', generating: '鍵生成中', pairing: 'ペアリング中',
  ready: '接続済み・開始待ち', capturing: '合成字幕取得中', stopped: '停止中・再接続には新世代が必要',
  occupied: '他の拡張画面が使用中'
};
const deliveries = {
  idle: '待機', unsent: '未送信', sending: '署名・送信中', 'awaiting-ack': 'サーバー応答待ち',
  'retry-wait': '再送待ち', acknowledged: '永続ACK受領済み'
};
const reasons = {
  'new-worker': '新規起動。以前の接続は引き継ぎません', 'manual-stop': '手動停止',
  'target-closed': '取得画面を閉じました', 'target-changed': '取得文書が変わりました',
  'lease-expired': 'リースを確認できません', 'rotation-uncertain': '資格交換結果が不明です',
  'start-timeout': '開始待ちの期限に達しました', connection: '通信を確認できません',
  forbidden: 'サーバーが取得を拒否しました', credential: '資格を確認できません',
  expired: '資格の期限切れ', capacity: 'サーバー側の上限', 'buffer-limit': '保留バッファの上限',
  size: 'サイズ上限', missing: '欠損を検出しました', destination: '合成接続先を確認できません',
  scope: '接続する会議を確認できません', conflict: '連番・改訂・署名の競合',
  'invalid-response': 'サーバー応答を検証できません', 'invalid-input': '入力を検証できません',
  'key-failed': '公開鍵を生成できません', signing: '署名を作成できません', internal: '処理を確認できません'
};
let diagnostics;
let busy = false;
let requestVersion = 0;
let localStop = false;

function render(result) {
  if (!result?.phase) return;
  const expired = ['ready', 'capturing'].includes(result.phase) && result.leaseUntil <= Date.now();
  if (expired) result = { ...result, phase: 'stopped', reason: 'lease-expired' };
  diagnostics = { ...result, extensionVersion: version };
  const live = ['ready', 'capturing'].includes(result.phase);
  const label = result.phase === 'capturing' && result.fixtureComplete ? '合成シナリオ完了・リース更新中' : labels[result.phase];
  get('status').textContent = label + (live && get('confirmed').checked ? ' ・ 同意版確認済み' : '') +
    (result.reason ? ' ・ ' + (reasons[result.reason] ?? '状態を確認できません') : '');
  if (result.phase === 'stopped') {
    get('confirmed').checked = false;
    get('publicKey').value = '';
  }
  get('prepare').disabled = busy || !['stopped', 'pair-key'].includes(result.phase);
  get('pair').disabled = busy || result.phase !== 'pair-key';
  get('start').disabled = busy || result.destination === 'cloud' || result.phase !== 'ready' || !get('confirmed').checked;
  get('destination').disabled = busy || !['stopped', 'pair-key'].includes(result.phase);
  get('metrics').textContent = result.phase === 'occupied' ? '' : [
    '送信状態 ' + (deliveries[result.delivery] ?? '状態不明'),
    '取得世代 ' + (result.generation ?? '未接続') + ' ／ 同意版 ' + (result.consentVersion ?? '未確認'),
    'リース ' + (result.leaseUntil ? new Date(result.leaseUntil).toLocaleTimeString('ja-JP') : 'なし'),
    '書込期限 ' + (result.expiresAt ? new Date(result.expiresAt).toLocaleTimeString('ja-JP') : 'なし'),
    `観測 ${result.observed} ／ 改訂 ${result.revisions} ／ 未送信 ${result.unsent} ／ 応答待ち ${result.awaiting}`,
    `送信試行 ${result.batches} ／ 永続ACK ${result.acks} ／ 再送 ${result.retries}`,
    `未受理 ${result.rejected} ／ 要確認 ${result.unconfirmed} ／ 未送信破棄 ${result.discardedUnsent} ／ 欠損 ${result.missing}`,
    '最終ACK ' + (result.lastAckAt ? new Date(result.lastAckAt).toLocaleTimeString('ja-JP') : '未受領'),
    '観測からACKまで（最終／最大 ms） ' + (result.lastLatencyMs ?? '—') + ' ／ ' + (result.maxLatencyMs ?? '—')
  ].join('\n');
}

async function send(command, fields = {}) {
  return chrome.runtime.sendMessage({ command, ...fields });
}

async function refresh() {
  const current = requestVersion;
  try {
    const result = await send('status');
    if (current === requestVersion && !localStop) render(result);
  } catch {
    if (current === requestVersion && !localStop) {
      get('status').textContent = '接続状態を確認できません。';
      for (const id of ['prepare', 'pair', 'start']) get(id).disabled = true;
    }
  }
}

async function run(command, fields) {
  if (busy && command !== 'stop') return;
  const current = ++requestVersion;
  busy = true;
  if (command === 'stop') {
    localStop = true;
    get('confirmed').checked = false;
    get('status').textContent = '停止を要求済み。主催者画面で一時停止を確認してください。';
    for (const id of ['prepare', 'pair', 'start']) get(id).disabled = true;
  } else {
    render(diagnostics);
  }
  try {
    const result = await send(command, fields);
    if (current !== requestVersion) return;
    if (result?.publicKey) get('publicKey').value = result.publicKey;
    if (result?.error) get('status').textContent = '操作条件を確認してください。';
    if (command === 'stop' && result?.phase === 'stopped') localStop = false;
  } catch {
    if (current === requestVersion && !localStop) get('status').textContent = '拡張の接続を確認できません。';
  } finally {
    if (current === requestVersion) {
      busy = false;
      await refresh();
      if (localStop) get('prepare').disabled = false;
    }
  }
}

get('version').textContent = 'v' + version;
get('prepare').addEventListener('click', () => { localStop = false; void run('prepare', { destination: get('destination').value }); });
get('pair').addEventListener('click', () => {
  const code = get('code').value.trim();
  get('code').value = '';
  void run('pair', { code, meetingId: get('meetingId').value.trim(), generation: get('generation').valueAsNumber,
    consentVersion: get('consentVersion').valueAsNumber });
});
get('confirmed').addEventListener('change', () => render(diagnostics));
get('start').addEventListener('click', () => void run('start', {
  confirmed: get('confirmed').checked, participants: Number(get('participants').value),
  endurance: get('endurance').checked
}));
get('stop').addEventListener('click', () => void run('stop'));
get('save').addEventListener('click', () => {
  const url = URL.createObjectURL(new Blob([JSON.stringify(diagnostics ?? { extensionVersion: version }, null, 2)],
    { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'p5a-synthetic-diagnostics.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
void refresh();
setInterval(refresh, 1000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) void refresh(); });
