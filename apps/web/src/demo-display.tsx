import { CircleAlert, CircleCheck, History, ListChecks, ListTodo, MessagesSquare, Settings } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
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
export type Aspect = '16-9' | '4-3' | '1-1';
const aspects: Record<Aspect, string> = { '16-9': '16:9', '4-3': '4:3', '1-1': '1:1' };

export function DemoDisplay({ camera, publicBoard, density, aspect, onDensity, onAspect, syncSession, navigation, embedded = false, live = false }: {
  camera: boolean; publicBoard?: PublicBoard; density?: Density; aspect?: Aspect;
  onDensity?: (value: Density) => void; onAspect?: (value: Aspect) => void; syncSession?: string; navigation?: ReactNode;
  embedded?: boolean; live?: boolean;
}) {
  const query = new URLSearchParams(location.search);
  const queryDensity = query.get('density');
  const queryAspect = query.get('aspect');
  const [localDensity, setDensity] = useState<Density>(queryDensity === 'simple' || queryDensity === 'dense' ? queryDensity : 'standard');
  const [localAspect, setAspect] = useState<Aspect>(queryAspect === '4-3' || queryAspect === '1-1' ? queryAspect : '16-9');
  const level = density ?? localDensity;
  const ratio = aspect ?? localAspect;
  const session = query.get('session');
  const tabSession = syncSession ?? (session && validSession(session) ? session : undefined);
  const tabLink = `?view=${camera ? 'camera' : 'shared'}${camera ? `&aspect=${ratio}&density=${level}` : ''}${tabSession ? `&session=${tabSession}` : ''}`;
  const clean = camera && !embedded && query.get('clean') === '1';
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
  const notice = live ? '情報共有' : embedded ? '合成デモ'
    : session ? (linkStatus === 'connected' ? '同一ブラウザの合成会議と接続中' : '未接続 · 操作タブから開き直してください')
    : '合成デモ · 固定表示例';
  const sections = [
    { title: live ? '残論点の候補' : '残っている論点', items: currentBoard.issues, Icon: CircleAlert, kind: 'issues' },
    { title: '確認済みの決定', items: currentBoard.decisions, Icon: CircleCheck, kind: 'decisions' },
    { title: '議題の進捗', items: currentBoard.agenda, Icon: ListChecks, kind: 'agenda' },
    { title: live ? 'ToDo候補' : 'ToDo · 担当 · 期限', items: currentBoard.todos, Icon: ListTodo, kind: 'todos' },
    { title: '直近の議論', items: currentBoard.timeline, Icon: History, kind: 'recent' },
  ];
  function itemLimit(kind: string) {
    if (!camera) return 6;
    if (ratio === '16-9') return level !== 'simple' && kind === 'issues' ? 2 : 1;
    return level === 'dense' && ratio === '1-1' ? 3 : 2;
  }
  const visibleSections = sections.filter(section => section.items.length > 0 &&
    (!camera || (level === 'simple' ? section.kind === 'issues' : level === 'dense' || section.kind !== 'recent')));
  async function fullscreen() {
    try {
      if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
      else await document.exitFullscreen();
      setFullscreenError('');
    } catch { setFullscreenError('全画面を利用できません。通常表示のまま利用できます。'); }
  }
  return <div className={`display-page ${camera ? 'camera-page' : 'shared-page'}`}>
    {!clean && <div className="board-tools">
      {navigation}
      <span className="board-tools-title">{camera ? '仮想カメラ' : '共有表示'}</span>
      {camera ? <>
        <label>比率 <select aria-label="カメラの比率" value={ratio} onChange={event => (onAspect ?? setAspect)(event.target.value as Aspect)}>
          {Object.entries(aspects).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <label>密度 <select aria-label="カメラ表示密度" value={level} onChange={event => (onDensity ?? setDensity)(event.target.value as Density)}>
          {Object.entries(densityLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        {!live && <a href={`${tabLink}&clean=1`} target="_blank" rel="noreferrer">映像のみ</a>}
      </> : <>
        <button type="button" onClick={() => void fullscreen()}>全画面切替</button>
        {!live && <details className="board-options"><summary aria-label="共有表示の設定"><Settings aria-hidden="true" /></summary>
          <button type="button" aria-pressed={showChat} onClick={() => setShowChat(value => !value)}>{showChat ? '共有チャットを隠す' : '共有チャットを表示'}</button>
        </details>}
      </>}
      {!live && embedded && <a href={tabLink} target="_blank" rel="noreferrer">別タブで開く</a>}
      {!embedded && <a href="./">操作画面へ</a>}
      {fullscreenError && <span role="status">{fullscreenError}</span>}
    </div>}
    <div className="board-viewport" data-aspect={ratio}>
      <main className={`public-board ${camera ? 'camera-board' : 'shared-board'} ${level}`} aria-label={camera ? `仮想カメラ表示 ${densityLabels[level]}` : '共有表示'}>
        <header><span className="board-state">{currentBoard.state}</span><span>{notice}</span><time>{currentBoard.updated}</time></header>
        <section className="board-section board-topic">
          <h2><MessagesSquare aria-hidden="true" />{live ? '現在の話題（AI推定）' : '現在の話題'}</h2>
          <h1 title={currentBoard.topic}>{currentBoard.topic}</h1>
          <p title={currentBoard.summary}>{currentBoard.summary}</p>
        </section>
        {visibleSections.length > 0 && <div className="board-grid">
          {visibleSections.map(({ title, items, Icon, kind }) => <section key={kind} className={`board-section board-${kind}`}>
            <h2><Icon aria-hidden="true" />{title}</h2>
            <ul>{items.slice(0, itemLimit(kind)).map((item, index) => <li key={index} title={item}>{item}</li>)}</ul>
          </section>)}
        </div>}
        {!camera && showChat && <section className="board-chat"><h2>共有チャット（共有確定済み）</h2><p>{currentBoard.confirmedPosts[0] ?? '共有確定済みの投稿はありません。'}</p></section>}
      </main>
    </div>
  </div>;
}
