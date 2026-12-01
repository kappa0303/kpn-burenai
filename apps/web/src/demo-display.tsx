import { useEffect, useRef, useState } from 'react';
import { channelName, parseSnapshot, snapshotBoard, validControl, validSession } from './demo-sync';

// The display accepts only an explicitly constructed public projection.
// It never receives room, chat, invitation or AI state.
export type PublicBoard = {
  topic: string; summary: string; updated: string; state: string;
  agenda: string[]; timeline: string[]; decisions: string[]; issues: string[]; todos: string[];
  confirmedPosts: string[];
};
const board: PublicBoard = {
  topic: '会場の選定', summary: '青・白ホールの収容人数を比較。空き状況を確認して候補を絞る。', updated: '12:08', state: '会議中',
  agenda: ['議論中　会場の選定', '検討済み　開催目的', '未着手　参加費'],
  timeline: ['12:08 更新　白ホールの空きを確認', '12:05 新規　会場候補を比較', '12:02 決定　交流会を開催'],
  decisions: ['交流会を開催する', '会場候補は青・白ホール'], issues: ['白ホールの空き状況', '参加費の設定'],
  todos: ['空き確認　合成担当A · 金曜', '会場費確認　合成担当B · 来週'],
  confirmedPosts: ['共有済み：次回までに会場費を確認']
};

export type Density = 'simple' | 'standard' | 'dense';
const densityLabels: Record<Density, string> = { simple: '簡潔', standard: '標準', dense: '高密度' };
export function DemoDisplay({ camera, publicBoard, density, embedded = false, live = false }: {
  camera: boolean; publicBoard?: PublicBoard; density?: Density; embedded?: boolean; live?: boolean;
}) {
  const queryDensity = new URLSearchParams(location.search).get('density');
  const level: Density = density ?? (queryDensity === 'simple' || queryDensity === 'dense' ? queryDensity : 'standard');
  const session = new URLSearchParams(location.search).get('session');
  const [remoteBoard, setRemoteBoard] = useState<PublicBoard>();
  const [linkStatus, setLinkStatus] = useState<'waiting' | 'connected' | 'disconnected'>(session ? 'waiting' : 'disconnected');
  const lastSequence = useRef(-1);
  useEffect(() => {
    if (embedded || !session || !validSession(session) || typeof BroadcastChannel === 'undefined') return;
    let bus: BroadcastChannel;
    try { bus = new BroadcastChannel(channelName(session)); }
    catch { return; }
    let lastSeen = 0;
    bus.onmessage = event => {
      if (validControl(event.data, session, 'bye')) { setRemoteBoard(undefined); setLinkStatus('disconnected'); lastSeen = 0; return; }
      const snapshot = parseSnapshot(event.data, session);
      if (!snapshot || snapshot.sequence <= lastSequence.current) return;
      lastSequence.current = snapshot.sequence;
      lastSeen = Date.now();
      setRemoteBoard(snapshotBoard(snapshot)); setLinkStatus('connected');
    };
    bus.postMessage({ kind: 'request', session });
    const timer = window.setInterval(() => {
      if (lastSeen && Date.now() - lastSeen > 15000) { setRemoteBoard(undefined); setLinkStatus('disconnected'); lastSeen = 0; }
      if (!lastSeen) bus.postMessage({ kind: 'request', session });
    }, 2000);
    return () => { window.clearInterval(timer); bus.close(); };
  }, [embedded, session]);
  const disconnectedBoard: PublicBoard = { topic: '未接続', summary: '操作タブの接続を待っています。', updated: '—', state: '未接続', agenda: [], timeline: [], decisions: [], issues: [], todos: [], confirmedPosts: [] };
  const currentBoard = publicBoard ?? (session ? remoteBoard ?? disconnectedBoard : board);
  const [showChat, setShowChat] = useState(false);
  const [fullscreenError, setFullscreenError] = useState('');
  const count = camera ? (level === 'simple' ? 1 : level === 'dense' ? 3 : 2) : 3;
  const list = (title: string, items: string[], extraClass = '') => <section className={`board-section ${extraClass}`}><h2>{title}</h2><ul>{items.slice(0, count).map(item => <li key={item}>{item}</li>)}</ul></section>;
  async function fullscreen() {
    try {
      if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
      else await document.exitFullscreen();
      setFullscreenError('');
    } catch { setFullscreenError('全画面を利用できません。通常表示のまま利用できます。'); }
  }
  return <div className={`display-page ${camera ? 'camera-page' : 'shared-page'}`}>
    {!camera && <details className="display-controls"><summary>共有表示の操作</summary><nav aria-label="共有表示の操作">
      <button type="button" onClick={() => void fullscreen()}>全画面切替</button>
      {!live && <button type="button" aria-pressed={showChat} onClick={() => setShowChat(value => !value)}>{showChat ? '共有チャットを隠す' : '共有チャットを表示'}</button>}
      {!live && <a href={session && validSession(session) ? `?view=shared&session=${session}` : "?view=shared"} target="_blank" rel="noreferrer">別タブで開く</a>}
      {!embedded && <a href="./">操作画面へ</a>}<span role="status">{fullscreenError}</span>
    </nav></details>}
    <main className={`public-board ${camera ? 'camera-board' : 'shared-board'} ${level}`} aria-label={camera ? `仮想カメラ表示 ${densityLabels[level]}` : '共有表示'}>
      <header><strong>{live ? '会議支援' : '会議支援 / 架空の交流会'}</strong><span>{currentBoard.state} · 更新 {currentBoard.updated}</span></header>
      <p className="board-notice">{live ? '会議の共有情報 · 同一タブ表示' : embedded ? '同一タブの合成会議 · 別端末とは同期しません' : session ? (linkStatus === 'connected' ? '同一ブラウザの合成会議と接続中' : '未接続 · 操作タブから開き直してください') : '固定合成データの表示例 · 他タブ・端末とは同期しません'}{camera && ` · ${densityLabels[level]}`}</p>
      <div className="board-grid">
        <section className="board-section board-topic"><h2>{live ? '現在の話題（AI推定）' : '現在の話題'}</h2><h1>{currentBoard.topic}</h1><p>{currentBoard.summary}</p></section>
        {list('アジェンダ', currentBoard.agenda)}{list('直近のタイムライン', currentBoard.timeline)}
        {list('決定事項', currentBoard.decisions)}{list('未解決事項', currentBoard.issues)}{list('ToDo · 担当 · 期限', currentBoard.todos)}
      </div>
      {!camera && showChat && <section className="board-chat"><h2>共有チャット（共有確定済み）</h2><p>{currentBoard.confirmedPosts[0] ?? '共有確定済みの投稿はありません。'}</p></section>}
    </main>
  </div>;
}
