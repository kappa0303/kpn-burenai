import { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createPortal } from 'react-dom';
import type { CaptionEvent } from '@kpn/contracts';
import { createScenarioAdapter } from './demo-adapter';
import { publicScenario, scenario } from './demo-scenario';
import { channelName, encodeAgenda, parseSnapshot, validControl } from './demo-sync';
import type { WireSnapshot } from './demo-sync';
import { Meeting } from './meeting';
import { DemoDisplay } from './demo-display';
import type { Density, PublicBoard } from './demo-display';
import type { Summary, Status } from './room';
import './style.css';

const roomId = 'demo-synthetic-meeting';
const at = (minute: number, second: number) => new Date(Date.UTC(2026, 10, 30, 12, minute, second)).toISOString();
function captionsFor(stage: number, state: Summary['state']): CaptionEvent[] {
  if (state === 'prepared') return [];
  return scenario.slice(0, stage + 1).flatMap(item => item.captions).map(({ speaker, text }, index) => ({
    meetingId: roomId, sessionId: 'demo-caption-session', eventId: `utterance-${index + 1}`, seq: index + 1, revision: 1,
    speakerDisplayName: speaker, attribution: 'displayed', firstSeenAt: at(0, (index + 1) * 35), capturedAt: at(0, (index + 1) * 35),
    state: 'final', finalReason: 'idle', text
  }));
}

const memberList: Extract<Status, { participation: 'host' }>['members'] = ['A', 'B', 'C', 'D'].map(label => ({
  id: `speaker-${label.toLowerCase()}`, name: `合成話者${label}`, status: 'approved', consentConfirmed: true
}));

type DemoState = { summary: Summary; notice: string; stage: number };
const initialSummary: Summary = {
  roomId, title: '架空の交流会', state: 'prepared', version: 1, endedAt: null, expiresAt: Date.UTC(2026, 11, 7, 12),
  generation: 1, consentVersion: 1, explained: true, allConsented: true, myConsent: true, capturing: false,
  cursor: `${roomId}:0`, aiViewCursor: 0
};

function Demo({ reset }: { reset: () => void }) {
  const [state, setState] = useState<DemoState>({ summary: initialSummary, notice: '', stage: 0 });
  const [auto, setAuto] = useState(true);
  const [session] = useState(() => crypto.randomUUID());
  const channel = useRef<BroadcastChannel | undefined>(undefined);
  const sequence = useRef(0);
  const payload = useRef<{ stage: number; state: WireSnapshot['state']; agenda: number[]; updatedAt: number } | undefined>(undefined);
  const [mode, setMode] = useState<'operation' | 'shared' | 'camera'>('operation');
  const [density, setDensity] = useState<Density>('standard');
  const [agendaProjection, setAgendaProjection] = useState<string[]>([]);
  const [operationNode] = useState(() => document.createElement('div'));
  const [updatedAt, setUpdatedAt] = useState(() => Date.now());
  const stageRef = useRef(0);
  stageRef.current = state.stage;
  const { summary } = state;
  useEffect(() => { setUpdatedAt(Date.now()); }, [state.stage, summary.state, summary.allConsented, summary.explained, agendaProjection]);
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (summary.state !== 'active') return;
    const timer = window.setInterval(() => setElapsed(value => value + 1), 1000);
    return () => { window.clearInterval(timer); };
  }, [summary.state]);
  useEffect(() => {
    if (!auto || summary.state !== 'active' || !summary.allConsented || !summary.explained) return;
    const timer = window.setInterval(() => setState(current => {
      if (current.summary.state !== 'active' || !current.summary.allConsented || current.stage >= scenario.length - 1) return current;
      const stage = current.stage + 1;
      return { ...current, stage, summary: { ...current.summary, aiViewCursor: stage, cursor: `${roomId}:${stage}` } };
    }), 12000);
    return () => window.clearInterval(timer);
  }, [auto, summary.state, summary.allConsented, summary.explained]);
  const captions = captionsFor(state.stage, summary.state);
  const status: Extract<Status, { participation: 'host' }> = {
    ...summary, participation: 'host', capturerId: 'speaker-a', members: memberList
  };
  const room = {
    status,
    projection: { summary, captions },
    connection: 'online' as const,
    busy: false,
    notice: state.notice,
    invite: 'SYNTHETIC-ONLY',
    async act(action: string, data: object = {}) {
      const values = data as { action?: string; accept?: boolean; title?: string };
      setState(current => {
        const previous = current.summary;
        let next = previous;
        if (action === 'state') {
          const meetingAction = values.action;
          const nextState = meetingAction === 'start' ? 'active' : meetingAction === 'pause' ? 'paused' :
            meetingAction === 'resume' ? 'active' : meetingAction === 'end' ? 'ended' : previous.state;
          next = { ...previous, state: nextState, version: previous.version + 1,
            capturing: nextState === 'active', endedAt: nextState === 'ended' ? Date.now() : null };
        } else if (action === 'consent') {
          const accepted = Boolean(values.accept);
          next = { ...previous, myConsent: accepted, allConsented: accepted, capturing: accepted && previous.state === 'active', version: previous.version + 1 };
        } else if (action === 'settings' && values.title?.trim()) {
          next = { ...previous, title: values.title.trim(), version: previous.version + 1 };
        } else if (action === 'delete') {
          next = { ...previous, state: 'quarantined', capturing: false, version: previous.version + 1 };
        }
        return { ...current, summary: next, notice: `${action}：このブラウザ内で模擬しました。外部には送信していません。` };
      });
      return true;
    },
    async pair() { return { code: 'LOCAL-DEMO', generation: summary.generation, consentVersion: summary.consentVersion }; },
    reconnect() { setState(current => ({ ...current, notice: 'デモはこのブラウザ内で動作しています。再接続先はありません。' })); },
    refresh() {},
    csrf() { return 'local-only'; }
  } as unknown as ReturnType<typeof import('./use-room').useRoom>;
  const createAdapter = useCallback(() => createScenarioAdapter(() => stageRef.current), []);
  const canAdvance = summary.state === 'active' && summary.allConsented && summary.explained;
  function nextStage() {
    setState(current => {
      if (current.summary.state !== 'active' || !current.summary.allConsented || !current.summary.explained || current.stage >= scenario.length - 1) return current;
      const stage = current.stage + 1;
      return { ...current, stage, summary: { ...current.summary, aiViewCursor: stage, cursor: `${roomId}:${stage}` } };
    });
  }
  function startInProgress() {
    setState(current => {
      if (current.summary.state !== 'prepared' || !current.summary.allConsented || !current.summary.explained || !current.summary.myConsent) return current;
      return { ...current, stage: 3, summary: { ...current.summary, state: 'active', capturing: true, aiViewCursor: 3, cursor: `${roomId}:3`, version: current.summary.version + 1 } };
    });
  }

  const publicState = summary.state === 'quarantined' ? 'ended' : summary.state;
  const syncState = publicState === 'active' && (!summary.allConsented || !summary.explained) ? 'paused' : publicState;
  payload.current = summary.state === 'quarantined' ? undefined : { stage: state.stage, state: syncState, agenda: encodeAgenda(agendaProjection), updatedAt };
  const sendSnapshot = useCallback(() => {
    if (!payload.current || !channel.current) return;
    const candidate = { kind: 'snapshot', session, sequence: ++sequence.current, ...payload.current };
    const safe = parseSnapshot(candidate, session);
    if (safe) channel.current.postMessage(safe);
  }, [session]);
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    let bus: BroadcastChannel;
    try { bus = new BroadcastChannel(channelName(session)); }
    catch { return; }
    channel.current = bus;
    bus.onmessage = event => { if (validControl(event.data, session, 'request')) sendSnapshot(); };
    const timer = window.setInterval(sendSnapshot, 2000);
    const bye = () => bus.postMessage({ kind: 'bye', session });
    window.addEventListener('pagehide', bye);
    window.addEventListener('pageshow', sendSnapshot);
    sendSnapshot();
    return () => { window.clearInterval(timer); window.removeEventListener('pagehide', bye); window.removeEventListener('pageshow', sendSnapshot); bye(); bus.close(); channel.current = undefined; };
  }, [session, sendSnapshot]);
  useEffect(() => {
    if (summary.state === 'quarantined') channel.current?.postMessage({ kind: 'bye', session });
    else sendSnapshot();
  }, [state.stage, summary.state, summary.allConsented, summary.explained, agendaProjection, updatedAt, session, sendSnapshot]);
  const projection = publicScenario(state.stage, publicState);
  const stateLabel = { prepared: '準備中', active: '会議中', paused: '一時停止中', ended: '終了', quarantined: '利用停止' };
  const publicBoard: PublicBoard = {
    topic: projection.topic, summary: projection.summary, state: stateLabel[summary.state],
    updated: new Date(updatedAt).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
    agenda: agendaProjection, timeline: projection.timeline.slice(-3).reverse().map(item => `${item.stage + 1} · ${item.title}（第${item.version}版）`),
    decisions: projection.decisions, issues: projection.issues, todos: projection.todos, confirmedPosts: []
  };
  const operation = <>
    <aside className="demo-banner" aria-label="デモの制約">
      <strong>固定合成データ · Mock AI</strong>
    </aside>
    <Meeting room={room} agendaSeed={['会場を決める', '参加費を決める']} displayName="合成話者A" createAdapter={createAdapter} demoMode elapsedSeconds={elapsed} onDemoModeChange={setMode} onPublicAgendaChange={setAgendaProjection} demoSession={session} demoControls={<>
    <details className="demo-progress" aria-label="合成デモの進行">
      <summary>デモ進行操作 · 展開 {state.stage + 1} / {scenario.length}</summary>
      <p>自動進行は12秒ごと。会議の一時停止中・終了後は進みません。</p>
      <div className="demo-progress-actions">
        {summary.state === 'prepared' && <button type="button" disabled={!summary.allConsented || !summary.explained || !summary.myConsent} onClick={startInProgress}>進行中の合成会議を体験</button>}
        <button type="button" disabled={!canAdvance || state.stage >= scenario.length - 1} onClick={nextStage}>次の展開へ</button>
        <button type="button" aria-pressed={auto} onClick={() => setAuto(value => !value)}>{auto ? '自動進行を停止' : '自動進行を再開'}</button>
        <button type="button" onClick={() => { if (window.confirm('合成デモをリセットしますか？このタブのチャットや操作内容は消えます。')) reset(); }}>デモをリセット</button>
      </div>
    </details>
    <details><summary>デモの制約と安全上の案内</summary>
      <p>固定合成データの模擬です。同じブラウザの別タブへ公開用情報だけを送ります。認証・保存・Meet接続はありません。実際の会議情報を入力しないでください。</p>
      <p>複数端末同期、実会議・字幕入力、認証、同意証跡、永続保存、資料アップロード、AIサービス、本番DB、実際の権限・削除保証は未対応です。</p>
    </details></>} />
  </>;
  return <>
    {mode === 'operation' ? <div key="operation" ref={host => { if (host && operationNode.parentNode !== host) host.appendChild(operationNode); }} /> :
      <div key="display" className={`demo-display-shell ${mode === 'camera' ? 'embedded-camera' : ''}`}>
        <nav className="demo-display-toolbar" aria-label="表示モードの切替">
          <button type="button" onClick={() => setMode('operation')}>操作画面に戻る</button>
          <button type="button" onClick={() => setMode(mode === 'camera' ? 'shared' : 'camera')}>{mode === 'camera' ? '共有表示' : 'カメラ表示'}</button>
          {mode === 'camera' && <label>密度 <select aria-label="カメラ表示密度" value={density} onChange={event => setDensity(event.target.value as Density)}>
            <option value="simple">簡潔</option><option value="standard">標準</option><option value="dense">高密度</option></select></label>}
        </nav>
        <DemoDisplay camera={mode === 'camera'} publicBoard={publicBoard} density={density} embedded />
      </div>}
    {createPortal(operation, operationNode)}
  </>;
}

function DemoRoot() {
  const [generation, setGeneration] = useState(0);
  return <Demo key={generation} reset={() => setGeneration(value => value + 1)} />;
}
const view = new URLSearchParams(location.search).get('view');
createRoot(document.getElementById('root')!).render(view === 'camera' || view === 'shared' ? <DemoDisplay camera={view === 'camera'} /> : <DemoRoot />);
