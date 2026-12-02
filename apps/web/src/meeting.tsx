import { publicAgenda } from './demo-scenario';
import { DemoDisplay } from './demo-display';
import type { Aspect, Density, PublicBoard } from './demo-display';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  Captions, ChevronRight, CircleAlert, CircleCheck, CircleDashed, Ellipsis,
  History, LayoutGrid, ListChecks, ListTodo, MessageCircle, MessagesSquare,
  ArrowRight, Lightbulb, LockKeyhole, Play, Presentation, Send, Settings, Sparkles, Users, Video, X,
} from 'lucide-react';
import { agendaStates, aiLabel, explicitShare, mockAi, priority, privateDeadline, supportFeatures } from './ai';
import type { AgendaItem, AiState, Answer, Evidence as Source, Feature, MeetingAi, Minutes, Request, SharedPost, Timeline } from './ai';
import { aiErrorState } from './ai-error';
import { downloadMinutes } from './download';
import { Confirmation, RoomControls, stateLabels } from './host';
import { ApiError, errorText } from './room';
import type { useRoom } from './use-room';

const tabs = ['会議', '支援', '個人', '共有'] as const;
type Tab = typeof tabs[number];
const supportIcons = [History, ListChecks, CircleAlert, MessagesSquare, Lightbulb, ArrowRight, CircleAlert, CircleCheck, ListTodo, ListChecks];
const tabIcons = { 会議: LayoutGrid, 支援: Sparkles, 個人: MessageCircle, 共有: Users };
type PrivateEntry = { id: string; question: string; answer: Answer };
type Preview = { kind: 'selected' | 'question'; text: string };
const coverageLabel = {
  current: '最新の確定字幕まで反映済み', updating: '更新中', pending: '確定字幕の一部が未反映',
  correction: '訂正内容を確認中', budget: '予算制限中', stopped: 'AI処理停止中', insufficient: '根拠不足'
};
const clock = (time: number) => new Date(time).toLocaleTimeString('ja-JP');
const shortClock = (time: number) => new Date(time).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
const requestFor = (signal: AbortSignal): Request => ({ requestId: crypto.randomUUID(), signal });

function Evidence({ answer, adapter, scope }: { answer: Answer; adapter: MeetingAi; scope: 'meeting' | 'private' | 'shared' }) {
  const [expanded, setExpanded] = useState(false);
  const [source, setSource] = useState<{ id: string; value?: Source }>();
  const evidenceId = answer.evidenceId;
  useEffect(() => {
    if (!evidenceId || !expanded) return;
    const controller = new AbortController();
    adapter.evidence({ ...requestFor(controller.signal), id: evidenceId, scope }).then(value => {
      if (!controller.signal.aborted) setSource({ id: evidenceId, value });
    }).catch(() => { if (!controller.signal.aborted) setSource({ id: evidenceId }); });
    return () => controller.abort();
  }, [adapter, evidenceId, expanded, scope]);
  return evidenceId && <details onToggle={event => {
    setSource(undefined);
    setExpanded(event.currentTarget.open);
  }}><summary>{adapter.mode === 'mock' ? '根拠となる発言（合成）' : '根拠となる発言'}</summary>
    {source?.id === evidenceId ? source.value
      ? <blockquote>{source.value.excerpt}<footer>{source.value.speaker} · 観測 {source.value.at}</footer></blockquote>
      : <p>この根拠は要再確認です。</p> : <p>根拠を確認中です。</p>}
  </details>;
}

function AnswerView({ answer, adapter, scope }: { answer: Answer; adapter: MeetingAi; scope: 'meeting' | 'private' | 'shared' }) {
  return <div className="answer">
    <small>{aiLabel[answer.state]} · {adapter.mode === 'mock' ? 'AI Mock' : 'AI'}</small>
    {answer.scopeNote && <p>{answer.scopeNote}</p>}
    {answer.conclusion && <p><strong>{answer.conclusion}</strong></p>}
    {answer.detail && <details open={scope !== 'meeting' || undefined}><summary>回答の詳細</summary><p className="answer-detail">{answer.detail}</p></details>}
    <Evidence answer={answer} adapter={adapter} scope={scope} />
  </div>;
}

const demoQuestions = ['会場費の見積もりが出た後、何を決めますか？', '会場の空き状況はいつ確認しますか？', '参加費の未解決事項は何ですか？'];
const demoAgenda = ['広報の担当を決める', '募集人数を確認する', '当日の運営を考える'];
const demoConclusions = ['白ホール案で進める', '見積もりを確認してから決める', '次回まで保留する'];

function Agenda({ items, update, disabled, adapter, readOnly = false }: { items: readonly AgendaItem[]; update: (item: AgendaItem) => void; disabled: boolean; adapter: MeetingAi; readOnly?: boolean }) {
  const [newTitle, setNewTitle] = useState('');
  return <section className="section" id="agenda">
    <h2>アジェンダ</h2>
    {items.length === 0 && <p>事前議題なしでも会議を進められます。</p>}
    {items.map(item => <AgendaEditor key={item.id + ":" + item.version} item={item} update={update} disabled={disabled} adapter={adapter} readOnly={readOnly} />)}
    {!disabled && <details className="agenda-add"><summary>議題を追加</summary><form className="flow" onSubmit={event => {
      event.preventDefault();
      if (disabled || !newTitle.trim()) return;
      update({ id: crypto.randomUUID(), title: newTitle.trim(), state: '未着手', confirmed: false });
      setNewTitle('');
    }}>
      {readOnly ? <label>合成議題の候補<select value={newTitle} onChange={event => setNewTitle(event.target.value)}><option value="">選択してください</option>{demoAgenda.map(value => <option key={value}>{value}</option>)}</select></label> : <label>新しい議題<input maxLength={100} value={newTitle} onChange={event => setNewTitle(event.target.value)} /></label>}
      <button disabled={disabled || !newTitle.trim()}>議題を追加</button>
    </form></details>}
  </section>;
}

function AgendaEditor({ item, update, disabled, adapter, readOnly = false }: { item: AgendaItem; update: (item: AgendaItem) => void; disabled: boolean; adapter: MeetingAi; readOnly?: boolean }) {
  const [title, setTitle] = useState(item.title);
  const [state, setState] = useState(item.state);
  const [conclusion, setConclusion] = useState(item.conclusion ?? "");
  return <details className="row">
    <summary>{item.title} · {item.state}</summary>
    <small>{item.confirmed ? '人が確認済み' : '確認待ち'}</small>
    {item.suggestion && <p>AIによる変更候補（合成）{"　"}{item.suggestion}</p>}
    {item.issue && <p>関連する未解決事項{"　"}{item.issue}</p>}
    {item.conclusion && <p>{item.conclusion}</p>}
    <Evidence answer={{ state: "ready", evidenceId: item.evidenceId }} adapter={adapter} scope="meeting" />
    {!disabled && <form className="flow" onSubmit={event => {
      event.preventDefault();
      if (title.trim()) update({ ...item, title: title.trim(), state, conclusion, confirmed: true, suggestion: undefined });
    }}>
      <label>議題名<input required value={title} readOnly={readOnly} onChange={event => setTitle(event.target.value)} maxLength={100} /></label>
      <label>確認した状態<select value={state} onChange={event => setState(event.target.value as AgendaItem['state'])}>
        {agendaStates.map(value => <option key={value}>{value}</option>)}
      </select></label>
      {state === "結論確定" && (readOnly ? <label>合成の結論<select required value={conclusion} onChange={event => setConclusion(event.target.value)}><option value="">選択してください</option>{demoConclusions.map(value => <option key={value}>{value}</option>)}</select></label> : <label>確認した結論<input required value={conclusion} maxLength={240} onChange={event => setConclusion(event.target.value)} /></label>)}
      <button disabled={disabled}>議題を確認・更新</button>
      {item.state !== '未着手' && item.state !== '議論中' && <button type="button" disabled={disabled}
        onClick={() => { setState('議論中'); update({ ...item, state: '議論中', confirmed: true }); }}>この議題に戻る</button>}
    </form>}
  </details>;
}

function MinutesView({ adapter, endedAt, canEdit, connected, cursor, readOnly = false }: {
  adapter: MeetingAi; endedAt: number; canEdit: boolean; connected: boolean; cursor: string; readOnly?: boolean
}) {
  const [minutes, setMinutes] = useState<Minutes>();
  const [edit, setEdit] = useState<{ version: number; text: string }>();
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [refreshId, setRefreshId] = useState(0);
  const lifecycle = useRef<AbortController>(undefined);
  useLayoutEffect(() => {
    const controller = new AbortController();
    lifecycle.current = controller;
    return () => controller.abort();
  }, [connected, adapter]);

  useEffect(() => {
    if (!connected) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function refresh() {
      try {
        const value = await adapter.minutes({ ...requestFor(controller.signal), endedAt });
        if (controller.signal.aborted) return;
        setMinutes(previous => previous && previous.version > value.version ? previous : value);
        if (value.state === 'queued' || value.state === 'running') timer = setTimeout(refresh, 1500);
      } catch {
        if (!controller.signal.aborted) {
          setNotice('議事録を取得できませんでした。');
          timer = setTimeout(refresh, 3000);
        }
      }
    }
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [adapter, endedAt, connected, cursor, refreshId]);

  async function save(action: 'draft' | 'confirmed' | 'regenerate') {
    const controller = lifecycle.current;
    if (!controller || controller.signal.aborted || !canEdit || !connected || !minutes || busy) return;
    const request = requestFor(controller.signal);
    setBusy(true);
    setNotice('');
    try {
      const updated = action === 'regenerate' ? await adapter.regenerateMinutes?.({ ...request, expectedVersion: minutes.version }) :
        edit && await adapter.saveMinutes?.({ ...request, expectedVersion: edit.version, text: edit.text, confirmed: action === 'confirmed' });
      if (!controller.signal.aborted && updated) { setMinutes(updated); setEdit(undefined); }
    } catch (error) {
      if (!controller.signal.aborted) {
        setNotice(action === 'regenerate' && error instanceof ApiError && error.code === 'budget' ?
          '予算不足のため議事録AIを実行できません。' : errorText(error));
      }
    } finally {
      setBusy(false);
      if (!controller.signal.aborted) setRefreshId(value => value + 1);
    }
  }

  const markdown = minutes?.text ?? '';
  const text = markdown.replace(/^#{1,6} /gm, '');
  const sharedFile = new File([markdown], 'meeting-minutes.md', { type: 'text/markdown' });
  const ready = minutes?.state === 'draft' || minutes?.state === 'confirmed';
  return <section className="section">
    <h2 tabIndex={-1}>会議終了・議事録</h2>
    {minutes?.expiresAt && <p>共有データの保存期限{"　"}{new Date(minutes.expiresAt).toLocaleString('ja-JP')}</p>}
    <p>{ready ? minutes.state === 'confirmed' ? '人が確認済み' : '下書き・確認待ち' : '議事録を生成中'}</p>
    {minutes?.aiStatus && <p>{{
      refused: '同意または取得条件を確認できないため、議事録AIの生成を拒否しました。',
      revoked: '実行中に議事録AIの資格が失効しました。',
      budget: '予算不足のため議事録AIを実行できません。',
      failed: '議事録AIが失敗しました。共有情報から構成した下書きを表示しています。',
      manual: '手動で作成した議事録'
    }[minutes.aiStatus]}</p>}
    {ready && markdown && <>
      <p style={{ whiteSpace: 'pre-wrap' }}>{markdown}</p>
      {minutes.refs?.map((ref, index) => <Evidence key={index}
        answer={{ state: 'ready', evidenceId: JSON.stringify(ref) }} adapter={adapter} scope="meeting" />)}
    </>}
    {canEdit && minutes && (edit ? <div className="flow">
      {edit.version !== minutes.version && <p>他の更新があります。編集を閉じて最新の版を確認してください。</p>}
      <label>議事録本文<textarea rows={14} maxLength={18000} readOnly={readOnly} value={edit.text}
        onChange={event => setEdit({ ...edit, text: event.target.value })} /></label>
      <div className="actions">
        <button disabled={!connected || busy || edit.version !== minutes.version || !edit.text.trim()} onClick={() => void save('draft')}>下書き保存</button>
        <button disabled={!connected || busy || edit.version !== minutes.version || !edit.text.trim()} onClick={() => void save('confirmed')}>確認して保存</button>
        <button onClick={() => setEdit(undefined)}>編集を閉じる</button>
      </div>
    </div> : <div className="actions">
      <button disabled={!connected || busy} onClick={() => setEdit({ version: minutes.version, text: markdown })}>{markdown ? '議事録を編集' : '議事録を手動作成'}</button>
      {minutes.state === 'draft' && minutes.aiStatus !== 'refused' &&
        <button disabled={!connected || busy} onClick={() => void save('regenerate')}>下書きを再生成</button>}
    </div>)}
    {ready && <>
      <p>端末に保存したファイルはサーバーから削除できません。</p>
      <div className="actions">
        <button disabled={!connected || !markdown} onClick={async () => {
          try { await navigator.clipboard.writeText(text); setNotice('コピーしました。'); }
          catch { setNotice('コピーできませんでした。'); }
        }}>コピー</button>
        <button disabled={!connected || !markdown} onClick={() => downloadMinutes(text, 'txt')}>テキスト出力</button>
        <button disabled={!connected || !markdown} onClick={() => downloadMinutes(markdown, 'md')}>Markdown出力</button>
        {markdown && navigator.canShare?.({ files: [sharedFile] }) && <button disabled={!connected}
          onClick={() => void navigator.share({ files: [sharedFile] }).catch(() => undefined)}>端末の共有メニュー</button>}
      </div>
    </>}
    <p role="status">{notice}</p>
  </section>;
}

export function Meeting({ room, agendaSeed, displayName, createAdapter = mockAi, demoMode = false, elapsedSeconds = 0, onDemoModeChange, onPublicAgendaChange, demoSession, demoControls }: {
  room: ReturnType<typeof useRoom>; agendaSeed: string[]; displayName?: string;
  createAdapter?: (agenda: string[]) => MeetingAi; demoMode?: boolean; elapsedSeconds?: number; onDemoModeChange?: (mode: 'shared' | 'camera') => void; onPublicAgendaChange?: (items: string[]) => void; demoSession?: string; demoControls?: ReactNode;
}) {
  const { status, projection } = room;
  const [adapter] = useState(() => createAdapter(agendaSeed));
  const [tab, setTab] = useState<Tab>('会議');
  const [connectedView, setConnectedView] = useState<'operation' | 'shared' | 'camera'>('operation');
  const [connectedAspect, setConnectedAspect] = useState<Aspect>('16-9');
  const [connectedDensity, setConnectedDensity] = useState<Density>('standard');
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [dashboardView, setDashboardView] = useState<'detail' | 'compact' | 'collapsed'>('compact');
  const [timelineOrder, setTimelineOrder] = useState<'newest' | 'oldest'>('newest');
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer); }, []);
  const [desktopTab, setDesktopTab] = useState<Exclude<Tab, '会議'>>('支援');
  const [agenda, setAgenda] = useState<readonly AgendaItem[]>([]);
  const [timeline, setTimeline] = useState<Timeline>();
  useEffect(() => { if (demoMode && onPublicAgendaChange) onPublicAgendaChange(publicAgenda(agenda)); }, [agenda, demoMode, onPublicAgendaChange]);
  const [agendaError, setAgendaError] = useState('');
  const [timelineError, setTimelineError] = useState('');
  const agendaUpdate = useRef<AbortController | undefined>(undefined);
  const [support, setSupport] = useState<{ feature: Feature; answer: Answer }>();
  const [privateInput, setPrivateInput] = useState(demoMode ? '会場費の見積もりが出た後、何を決めますか？' : '');
  const [privateEntries, setPrivateEntries] = useState<PrivateEntry[]>([]);
  const [privateState, setPrivateState] = useState<AiState>();
  const [sharedInput, setSharedInput] = useState(demoMode ? demoQuestions[0]! : '');
  const [posts, setPosts] = useState<SharedPost[]>([]);
  const [sharedState, setSharedState] = useState<AiState>();
  const [preview, setPreview] = useState<Preview>();
  const [privatePreview, setPrivatePreview] = useState(false);
  const [saved, setSaved] = useState('');
  const [expired, setExpired] = useState(false);
  const [scenario, setScenario] = useState<'ready' | 'insufficient' | 'failed' | 'budget'>('ready');
  const shareAttempt = useRef<{ kind: Preview["kind"]; text: string; id: string }>(undefined);
  const operations = useRef(new Map<string, AbortController>());
  const panels = useRef<HTMLElement>(null);
  const timelineAnchor = useRef<{ id: string; top: number; scrollY: number } | undefined>(undefined);
  const summary = projection?.summary;
  const connected = room.connection === 'online';
  const endedAt = summary?.endedAt;
  const saveDeadline = summary?.privateSaveDeadline ?? (endedAt == null ? undefined : privateDeadline(endedAt));
  const [aiStopped, setAiStopped] = useState(false);
  const [viewRefresh, setViewRefresh] = useState(0);
  const viewCursor = summary?.aiViewCursor ?? summary?.cursor;
  const enabled = room.connection === 'online' && !room.busy && summary?.state === 'active' && summary.allConsented && summary.explained;
  const stopped: AiState = expired ? 'expired' : 'stopped';

  useLayoutEffect(() => {
    const activeOperations = operations.current;
    return () => {
      for (const controller of activeOperations.values()) controller.abort();
      activeOperations.clear();
    };
  }, [enabled, summary?.generation]);

  useEffect(() => {
    if (enabled) return;
    setPreview(undefined);
    shareAttempt.current = undefined;
    setSupport(value => value && ['queued', 'running'].includes(value.answer.state)
      ? { ...value, answer: { state: stopped } } : value);
    setPrivateState(value => value && ['queued', 'running'].includes(value) ? stopped : value);
    setSharedState(value => value && ['queued', 'running'].includes(value) ? stopped : value);
  }, [enabled, stopped, summary?.generation]);

  useEffect(() => {
    if (!connected || viewCursor === undefined) return;
    const controller = new AbortController();
    const request = requestFor(controller.signal);
    void adapter.agenda(request).then(items => {
      if (!controller.signal.aborted && !agendaUpdate.current) { setAgenda(items); setAgendaError(''); }
    }).catch(() => { if (!controller.signal.aborted) setAgendaError('議題を取得できませんでした。'); });
    void adapter.timeline(request).then(value => {
      if (!controller.signal.aborted) {
        if (panels.current?.isConnected && window.scrollY > 0) {
          const visible = [...(panels.current?.querySelectorAll<HTMLElement>('.timeline-entry[data-topic-id]') ?? [])]
            .filter(element => { const box = element.getBoundingClientRect(); return box.bottom > 0 && box.top < window.innerHeight; });
          const anchor = visible.find(element => element.getBoundingClientRect().top >= 0) ?? visible[0];
          if (anchor?.dataset.topicId) timelineAnchor.current = { id: anchor.dataset.topicId, top: anchor.getBoundingClientRect().top, scrollY: window.scrollY };
        }
        setTimeline(value); setTimelineError('');
      }
    }).catch(() => { if (!controller.signal.aborted) setTimelineError('タイムラインを取得できませんでした。'); });
    void adapter.shared?.(request).then(value => {
      if (!controller.signal.aborted) setPosts(value);
    }).catch(() => { if (!controller.signal.aborted) setSharedState('failed'); });
    return () => controller.abort();
  }, [adapter, connected, viewCursor, viewRefresh, demoMode]);

  useLayoutEffect(() => {
    const anchor = timelineAnchor.current;
    timelineAnchor.current = undefined;
    if (!anchor || Math.abs(window.scrollY - anchor.scrollY) > 1) return;
    const target = [...(panels.current?.querySelectorAll<HTMLElement>('.timeline-entry[data-topic-id]') ?? [])]
      .find(element => element.dataset.topicId === anchor.id);
    if (target) window.scrollBy(0, target.getBoundingClientRect().top - anchor.top);
  }, [timeline]);

  useEffect(() => {
    if (!connected || summary?.state !== 'active' || !adapter.limits) return;
    const controller = new AbortController();
    async function refreshLimits() {
      if (document.hidden) return;
      try {
        const result = await adapter.limits?.(requestFor(controller.signal));
        if (!controller.signal.aborted) setAiStopped(Boolean(result?.stopped));
      } catch { /* Operations remain subject to the server budget gate. */ }
    }
    void refreshLimits();
    const timer = setInterval(refreshLimits, 5000);
    document.addEventListener('visibilitychange', refreshLimits);
    return () => {
      controller.abort();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshLimits);
    };
  }, [adapter, connected, summary?.state]);

  useEffect(() => () => agendaUpdate.current?.abort(), []);

  function updateAgenda(item: AgendaItem) {
    if (!connected || agendaUpdate.current) return;
    const controller = new AbortController();
    agendaUpdate.current = controller;
    adapter.updateAgenda({ ...requestFor(controller.signal), item }).then(items => {
      if (!controller.signal.aborted) { setAgenda(items); setAgendaError(''); }
    }).catch(() => { if (!controller.signal.aborted) setAgendaError('議題を更新できませんでした。'); })
      .finally(() => {
      if (agendaUpdate.current === controller) agendaUpdate.current = undefined;
      if (!controller.signal.aborted) setViewRefresh(value => value + 1);
    });
  }

  function clearPrivate() {
    setPrivatePreview(false);
    setPrivateEntries([]);
    setPrivateInput('');
    setPrivateState(undefined);
    setSupport(undefined);
    setPreview(undefined);
  }

  useEffect(() => {
    if (saveDeadline == null) return;
    const expire = () => {
      if (Date.now() < saveDeadline) return;
      clearPrivate();
      setExpired(true);
    };
    const timer = setTimeout(expire, Math.max(0, saveDeadline - Date.now()));
    document.addEventListener('visibilitychange', expire);
    window.addEventListener('pageshow', expire);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', expire);
      window.removeEventListener('pageshow', expire);
    };
  }, [saveDeadline]);

  function closeMenu() {
    const menu = panels.current?.querySelector<HTMLDetailsElement>('.meeting-menu');
    if (menu) menu.open = false;
  }

  function select(next: Tab, focus = false) {
    closeMenu();
    setTab(next);
    if (next !== '会議') setDesktopTab(next);
    setPreview(undefined);
    if (focus) requestAnimationFrame(() => {
      const heading = panels.current?.querySelector<HTMLElement>('[data-panel="' + next + '"] h2');
      heading?.focus({ preventScroll: true });
      if (heading && !window.matchMedia('(min-width: 900px)').matches) {
        window.scrollTo(0, 0);
      }
    });
  }

  useEffect(() => {
    if (summary?.state === 'ended') closeMenu();
  }, [summary?.state]);

  function showDisplay(view: 'shared' | 'camera') {
    closeMenu();
    if (demoMode) onDemoModeChange?.(view);
    else setConnectedView(view);
  }

  async function run<T>(scope: string, state: (state: AiState) => void,
    execute: (request: Request) => Promise<T>, commit: (result: T) => void, simulate = true, requestId: string = crypto.randomUUID()) {
    if (!enabled) { state(stopped); return; }
    if (operations.current.has(scope)) return;
    const controller = new AbortController();
    operations.current.set(scope, controller);
    state('queued');
    try {
      await new Promise(resolve => setTimeout(resolve, 80));
      if (controller.signal.aborted) return;
      state('running');
      if (adapter.mode === 'mock' && simulate && scenario !== 'ready') { state(scenario); return; }
      const result = await execute({ requestId, signal: controller.signal });
      if (!controller.signal.aborted) commit(result);
    } catch (error) {
      if (!controller.signal.aborted) { state(aiErrorState(error)); room.refresh(); }
    } finally {
      if (operations.current.get(scope) === controller) operations.current.delete(scope);
    }
  }

  function requestSupport(feature: Feature) {
    if (aiStopped) return;
    select('支援', true);
    void run('support', state => setSupport({ feature, answer: { state } }),
      request => adapter.support({ ...request, feature }), answer => setSupport({ feature, answer }));
  }

  function askPrivate() {
    const question = privateInput.trim();
    if (!question || aiStopped) return;
    void run('private', setPrivateState, request => adapter.askPrivate({ ...request, question }), answer => {
      setPrivateEntries(entries => [...entries, { id: crypto.randomUUID(), question, answer }]);
      setPrivateInput('');
      setPrivateState(answer.state);
    });
  }

  function selected(text: string) {
    select('共有', true);
    setPreview({ kind: 'selected', text });
  }

  function publish() {
    if (!preview?.text.trim() || preview.kind === 'question' && aiStopped) return;
    const { kind } = preview;
    const text = preview.text.trim();
    if (shareAttempt.current?.text !== text || shareAttempt.current.kind !== kind) {
      shareAttempt.current = { kind, text, id: crypto.randomUUID() };
    }
    const opId = shareAttempt.current.id;
    const author = status?.participation === 'host' ? '主催者（自分）' : displayName || '参加者（自分）';
    void run('shared', setSharedState, request => kind === 'selected'
      ? adapter.share(explicitShare(text, author, request))
      : adapter.askShared({ ...request, question: text.trim(), author }), post => {
      setPreview(undefined);
      shareAttempt.current = undefined;
      if (adapter.shared) { setViewRefresh(value => value + 1); room.refresh(); }
      else setPosts(previous => previous.some(item => item.id === post.id) ? previous : [...previous, post]);
      if (kind === 'question') setSharedInput('');
      setSharedState(post.state);
    }, kind === 'question', opId);
  }

  const present = (answer: Answer): Answer => answer.refs?.some(ref => !projection?.captions.some(caption =>
    caption.sessionId === ref.sessionId && caption.eventId === ref.eventId &&
    caption.seq === ref.seq && caption.revision === ref.revision && caption.state === 'final'))
    ? { state: 'stopped', detail: '字幕の根拠を再確認してください。' } : answer;

  const privateText = privateEntries.map(entry => {
    const answer = present(entry.answer);
    return '質問　' + entry.question + '\n回答　' + (answer.conclusion ?? aiLabel[answer.state]) +
      (answer.detail ? '\n' + answer.detail : '');
  }).join('\n\n');

  function savePrivate(format: 'txt' | 'md') {
    if (saveDeadline == null || Date.now() >= saveDeadline || room.connection !== 'online') return;
    downloadMinutes(format === 'md' ? '# 個人チャット\n\n' + privateText : privateText, format, 'private-chat');
    clearPrivate();
    setSaved('本人の履歴のダウンロードを開始し、画面から破棄しました。');
  }

  if (!summary || !status || status.participation === 'waiting') return null;
  const coverage = connected && !timelineError ? timeline?.coverage : undefined;
  const coverageReason = summary.state !== 'active' || !summary.allConsented || !summary.capturing ? 'stopped' : aiStopped ? 'budget' : coverage?.reason;
  const topic = timeline?.topics.find(item => item.id === timeline.current);
  const currentTopic = !timelineError && !topic?.corrected ? topic : undefined;
  const showTopic = endedAt == null && dashboardView !== 'collapsed';
  const issues = !timelineError ? (timeline?.issue ?? '').split('\n').map(value => value.trim()).filter(Boolean) : [];
  const pendingAgenda = !agendaError ? agenda.filter(item => item.state === '未着手').map(item => item.title) : [];
  const remaining = new Map<string, { text: string; kind: 'issue' | 'agenda' }>();
  for (const [kind, values] of [['issue', issues], ['agenda', pendingAgenda]] as const) {
    for (const text of values) {
      const key = text.normalize('NFKC').trim();
      if (!remaining.has(key)) remaining.set(key, { kind, text });
    }
  }
  const elapsed = demoMode ? elapsedSeconds : summary.startedAt
    ? Math.floor(Math.max(0, (summary.endedAt ?? now) - summary.startedAt) / 1000) : undefined;
  const elapsedLabel = elapsed == null ? '開始前' : `${String(Math.floor(elapsed / 60)).padStart(2, '0')}:${String(elapsed % 60).padStart(2, '0')}`;
  const captureLabel = summary.state === 'active'
    ? summary.capturing && connected ? '字幕取得中・同意確認済み' : '取得未確認・担当端末を確認'
    : '字幕取得停止';
  const liveText = connected ? '接続済み' : '接続確認中・操作停止';
  const budgetLimited = summary.state === 'active' && (aiStopped || coverageReason === 'budget');
  const aiNotice = !connected ? '接続を確認できないため、AIを利用できません。'
    : summary.state === 'prepared' ? '同意を確認して会議を開始すると、AIを利用できます。'
    : summary.state === 'paused' ? 'AI利用停止中。会議を再開すると、AIを利用できます。'
    : summary.state === 'ended' ? '会議終了後の新しい質問は受け付けません。'
    : summary.state === 'quarantined' ? 'この会議ではAIを利用できません。'
    : !summary.allConsented || !summary.explained ? '参加者への説明と全員の同意を確認してください。'
    : budgetLimited ? '予算の残額が足りないため、AIを利用できません。' : '';
  const working = (state: AiState | undefined) => state === 'queued' || state === 'running';
  const features = (indices: readonly number[]) => <div className="feature-grid">{indices.map(index => {
    const feature = supportFeatures[index]!;
    const Icon = supportIcons[index]!;
    return <button key={feature[0]} disabled={!enabled || aiStopped || working(support?.answer.state)}
      onClick={() => requestSupport(feature[0])}><Icon aria-hidden="true" />{feature[1]}</button>;
  })}</div>;

  if (!demoMode && connectedView !== 'operation') {
    const safeTopic = connected && !timelineError && !topic?.corrected ? topic : undefined;
    const board: PublicBoard = {
      topic: safeTopic?.title ?? '状況を確認中', summary: safeTopic?.summary ?? '共有可能な話題を確認できません。',
      updated: safeTopic ? clock(safeTopic.updatedAt) : '—', state: connected ? stateLabels[summary.state] : '接続確認中',
      agenda: connected ? agenda.filter(item => !item.issue).map(item => `${item.state} / ${item.title}`) : [],
      timeline: connected && !timelineError ? [...(timeline?.topics ?? [])].filter(item => !item.corrected && item.id !== safeTopic?.id)
        .sort((a, b) => b.updatedAt - a.updatedAt).map(item => `${item.title} / ${item.summary}`) : [],
      decisions: connected ? agenda.filter(item => item.confirmed && !item.issue && item.conclusion)
        .map(item => item.conclusion!) : [],
      issues: connected && !timelineError ? [...issues, ...(timeline?.deferred ?? '').split('\n').filter(Boolean)] : [],
      todos: connected && !timelineError ? (timeline?.task ?? '').split('\n').filter(Boolean) : [],
      confirmedPosts: []
    };
    return <div className={`demo-display-shell ${connectedView === 'camera' ? 'embedded-camera' : ''}`}>
      <DemoDisplay camera={connectedView === 'camera'} publicBoard={board} density={connectedDensity} aspect={connectedAspect} onDensity={setConnectedDensity} onAspect={setConnectedAspect} navigation={
          <nav className="board-navigation" aria-label="表示モードの切替">
        <button type="button" onClick={() => setConnectedView('operation')}>操作画面に戻る</button>
        <button type="button" onClick={() => setConnectedView(connectedView === 'camera' ? 'shared' : 'camera')}>
          {connectedView === 'camera' ? '共有表示' : '仮想カメラ'}
        </button>
      </nav>
        } embedded live />
    </div>;
  }

  return <main className="meeting" ref={panels}>
    <header className="meeting-header demo-meeting-header">
      <div className="demo-title-line">
        <h1>{summary.title}</h1>
        <div className="statuses"><span className="meeting-state" data-state={summary.state}>{stateLabels[summary.state]}</span>
          <span>{!demoMode && elapsed != null && '開始から '}{elapsedLabel}</span></div>
      </div>
      <details className="meeting-menu" onKeyDown={event => {
        if (event.key !== 'Escape' || !event.currentTarget.open) return;
        event.currentTarget.open = false;
        event.currentTarget.querySelector('summary')?.focus();
      }}>
        <summary><Ellipsis aria-hidden="true" />メニュー</summary>
        <button type="button" className="menu-backdrop" tabIndex={-1} aria-hidden="true" onClick={closeMenu} />
        <div className="demo-header-actions">
          <div className="menu-heading"><strong>操作画面</strong><button type="button" aria-label="メニューを閉じる" onClick={event => {
            event.currentTarget.closest('details')?.querySelector('summary')?.focus();
            closeMenu();
          }}><X aria-hidden="true" /></button></div>
          {status.participation === 'host' && summary.state !== 'ended' && summary.state !== 'quarantined' &&
            <details className="menu-group meeting-operations" name="meeting-menu-group">
              <summary><Play aria-hidden="true" />会議操作<ChevronRight aria-hidden="true" /></summary>
              <div className="menu-buttons">
                {summary.state === 'active' ? <button type="button" disabled={room.busy || !connected} onClick={() => void room.act('state', { action: 'pause' })}>一時停止</button> :
                  <button type="button" className="primary" disabled={room.busy || !connected || !summary.allConsented || !summary.explained || !status.capturerId}
                    onClick={() => void room.act('state', { action: summary.state === 'prepared' ? 'start' : 'resume' })}>{summary.state === 'prepared' ? '会議を開始' : '会議を再開'}</button>}
                <button type="button" disabled={room.busy || !connected} onClick={() => {
                  closeMenu();
                  setConfirmEnd(true);
                }}>終了</button>
              </div>
            </details>}
          <section className="menu-screens" aria-label="画面切替">
            <h2>画面切替</h2>
            <button type="button" onClick={() => showDisplay('shared')}><Presentation aria-hidden="true" />共有表示<ChevronRight aria-hidden="true" /></button>
            <button type="button" onClick={() => showDisplay('camera')}><Video aria-hidden="true" />仮想カメラ表示<ChevronRight aria-hidden="true" /></button>
            {demoMode && <a href={`?view=shared&session=${demoSession ?? ''}`} target="_blank" rel="noreferrer">共有表示（別タブ）</a>}
          </section>
          <details className="menu-group admin-settings" name="meeting-menu-group">
            <summary><Settings aria-hidden="true" />管理・設定<ChevronRight aria-hidden="true" /></summary>
            <details className="demo-admin"><summary>{status.participation === 'host' ? '参加者・同意' : '同意・退出'}</summary>
              <RoomControls key={summary.consentVersion} room={room} status={status} summary={summary} readOnly={demoMode} />
            </details>
            <label className="meeting-view-setting">表示内容 <select aria-label="表示内容" value={dashboardView} onChange={event => setDashboardView(event.target.value as typeof dashboardView)}>
              <option value="compact">標準</option><option value="detail">詳細</option><option value="collapsed">折りたたみ</option>
            </select></label>
            <label className="meeting-view-setting">議論の順序 <select aria-label="タイムラインの順序" value={timelineOrder} onChange={event => setTimelineOrder(event.target.value as 'newest' | 'oldest')}><option value="newest">最新順</option><option value="oldest">時系列順</option></select></label>
          </details>
          {adapter.mode === "mock" && <details className="menu-group demo-operations" name="meeting-menu-group">
            <summary><Play aria-hidden="true" />デモ操作<ChevronRight aria-hidden="true" /></summary>
            {demoControls}
          <details><summary>Mockの回答状態を試す</summary>
            <label>次の質問の結果<select value={scenario} onChange={event => setScenario(event.target.value as typeof scenario)}>
              {(['ready', 'insufficient', 'failed', 'budget'] as const).map(value =>
                <option key={value} value={value}>{aiLabel[value]}</option>)}
            </select></label>
          </details>
          </details>}
        </div>
      </details>
      {confirmEnd && <Confirmation title="会議を終了しますか？" disabled={room.busy || !connected} cancel={() => setConfirmEnd(false)} confirm={() => { setConfirmEnd(false); void room.act('state', { action: 'end' }); }}><p>字幕取得と会議中のAI処理を停止します。</p></Confirmation>}
      {summary.state === 'paused' && <p className="demo-paused">字幕取得・会議中のAI処理は停止中。途中参加・退出、同意撤回、担当者変更時は全員の同意を取り直してください。</p>}
      {!demoMode && <div className="connection-details"><span>{captureLabel}</span><span role="status">{liveText}</span></div>}
      {aiNotice && <p className="meeting-notice" data-notice={!connected || budgetLimited ? 'attention' : 'neutral'} role="status">{aiNotice}</p>}
    </header>
    <nav className="mobile-nav" aria-label="会議の画面">{tabs.map(name => {
      const Icon = tabIcons[name];
      return <button key={name} type="button" aria-current={tab === name ? 'page' : undefined}
        onClick={() => select(name, true)}><Icon aria-hidden="true" />{name}</button>;
    })}</nav>
    <div className="workspace">
      <div className={tab === '会議' ? 'meeting-pane mobile-active' : 'meeting-pane'} data-panel="会議">
        {endedAt != null && <MinutesView adapter={adapter} endedAt={endedAt} canEdit={!demoMode && status.participation === "host"} connected={connected} cursor={summary.cursor} readOnly={demoMode} />}
        {showTopic && <>
          <section className="meeting-current meeting-card" aria-label="現在の話題">
            <h2 className="icon-label"><MessagesSquare aria-hidden="true" />現在の話題</h2>
            <h3>{currentTopic?.title ?? (summary.state === 'prepared' ? '会議開始を待っています' : '確認中')}</h3>
            {currentTopic ? <p>{currentTopic.summary}</p>
              : summary.state !== 'prepared' && <p>話題を確認しています。</p>}
            {currentTopic && <time dateTime={new Date(currentTopic.updatedAt).toISOString()}>最終更新 {shortClock(currentTopic.updatedAt)}</time>}
            {coverage && summary.state !== 'prepared' && <p className="dashboard-coverage" role="status">{coverageLabel[coverageReason ?? coverage.reason]}{coverage.pending.count > 0 && ` · 未反映 ${coverage.pending.count} 件`}</p>}
          </section>
          <section className="meeting-remaining meeting-card" aria-label="残っている論点">
            <h2 className="icon-label"><ListTodo aria-hidden="true" />残っている論点</h2>
            {remaining.size ? <ul>{[...remaining].map(([key, item]) => <li key={key} data-kind={item.kind}>
              {item.kind === 'issue' ? <CircleAlert aria-hidden="true" /> : <CircleDashed aria-hidden="true" />}
              <div><strong>{item.text}</strong><small>{item.kind === 'issue' ? '未解決候補' : '未着手の議題'}</small></div>
            </li>)}</ul> : <p>表示できる事項を確認しています。</p>}
            {dashboardView === 'detail' && <div className="dashboard-details">
              {timeline?.decision && <p><strong>決定事項（人が確認）:</strong> {timeline.decision}</p>}
              {timeline?.task && <p><strong>タスク候補:</strong> {timeline.task}</p>}
            </div>}
          </section>
        </>}
        <section className="demo-timeline meeting-card" id="timeline" aria-label="タイムライン">
          <div className="timeline-heading"><h2 className="icon-label"><History aria-hidden="true" />議論の流れ</h2>
            <small>{timelineOrder === 'newest' ? '最新順' : '時系列順'}</small></div>
          {timelineError && <p role="status">{timelineError}</p>}
          {!timeline?.topics.length && <p>表示できる話題はありません。</p>}
          <ol className="timeline-list">
            {[...(timeline?.topics ?? [])].sort((a, b) => timelineOrder === 'newest' ? b.updatedAt - a.updatedAt : a.updatedAt - b.updatedAt).map(item => {
              const current = endedAt == null && item.id === timeline?.current && !item.corrected;
              return <li key={item.id} data-current={current}><article className="timeline-entry" data-topic-id={item.id}>
                <div className="timeline-entry-heading"><time dateTime={new Date(item.updatedAt).toISOString()}>{shortClock(item.updatedAt)}</time>
                  {current && <span>現在の話題</span>}</div>
                <h3>{item.title}</h3>
                {!(showTopic && item.id === currentTopic?.id) && <p>{item.summary}</p>}
                <details><summary>詳細・根拠</summary><p>{item.confirmed ? (demoMode ? '合成データ上で人が確認済み' : '人が確認済み') : 'AI生成・確認待ち'} · 第{item.version}版{item.corrected && ' · 訂正あり・差分を再確認'}</p><Evidence answer={{ state: 'ready', evidenceId: item.evidenceId }} adapter={adapter} scope="meeting" /></details>
              </article></li>;
            })}
          </ol>
        </section>
        <div className="meeting-card meeting-resources">
          {timeline && <details className="timeline-facts" aria-label="会議全体の事項">
            <summary><CircleCheck aria-hidden="true" />決定事項・ToDo<ChevronRight aria-hidden="true" /></summary>
            {timeline.decision && <p><strong>決定事項（人が確認）</strong> {timeline.decision}</p>}
            {timeline.deferred && <p><strong>保留候補</strong> {timeline.deferred}</p>}
            {issues.length > 0 && <p><strong>未解決候補</strong> {issues.join(' / ')}</p>}
            {timeline.task && <p><strong>タスク候補</strong> {timeline.task}</p>}
            {!timeline.decision && !timeline.deferred && !timeline.issue && !timeline.task && <p>表示できる事項はありません。</p>}
          </details>}
          <details className="agenda-panel">
            <summary><ListChecks aria-hidden="true" />議題の確認・編集<ChevronRight aria-hidden="true" /></summary>
            <Agenda items={agenda} update={updateAgenda} adapter={adapter} readOnly={demoMode} disabled={!connected || room.busy || endedAt != null || status.participation !== 'host'} />
          </details>
          <details className="timeline-captions">
            <summary><Captions aria-hidden="true" />字幕を確認<ChevronRight aria-hidden="true" /></summary>
            <ol className="list">{[...projection.captions].sort((a, b) => a.firstSeenAt.localeCompare(b.firstSeenAt) || a.seq - b.seq).map(caption => <li key={caption.sessionId + ':' + caption.eventId}><small>{caption.speakerDisplayName ?? '話者不明'} · <time dateTime={caption.capturedAt}>{clock(Date.parse(caption.capturedAt))}</time> · 第{caption.revision}版 · {caption.state === 'final' ? '確定' : '暫定'}</small><p>{caption.text}</p></li>)}</ol>
          </details>
        </div>
        {timeline?.agendaSuggestions?.length ? <section className="section">
          <h2>AIによる議題の候補</h2>
          {timeline.agendaSuggestions.map((suggestion, index) => <div className="row" key={index}>
            <p>{suggestion.text} · 状態候補 {suggestion.state}</p>
            <Evidence answer={{ state: 'ready', evidenceId: suggestion.evidenceId }} adapter={adapter} scope="meeting" />
            {status.participation === 'host' && endedAt == null && <button disabled={!connected || room.busy}
              onClick={() => updateAgenda({ id: crypto.randomUUID(), title: suggestion.text.slice(0, 80),
                state: '未着手', confirmed: false, evidenceId: suggestion.evidenceId })}>未着手の議題として登録</button>}
          </div>)}
        </section> : null}
        {agendaError && <p role="status">{agendaError}</p>}
      </div>
      <div className={tab === '会議' ? 'assist-pane' : 'assist-pane mobile-active'}>
        <nav className="desktop-nav" aria-label="支援とチャット">{(['支援', '個人', '共有'] as const).map(name =>
          <button key={name} type="button" aria-current={desktopTab === name ? 'page' : undefined}
            onClick={() => select(name, true)}>{name}</button>)}</nav>
        <section className="section panel" data-mobile={tab === '支援'} data-desktop={desktopTab === '支援'}
          data-panel="支援">
          <h2 tabIndex={-1} className="icon-label"><Sparkles aria-hidden="true" />会議支援</h2>
          <p>回答は押した本人に表示します。</p>
          {support && <div className="support-response">
            <h3>{supportFeatures.find(item => item[0] === support.feature)?.[1]}</h3>
            <p role="status" className="sr-only">{aiLabel[support.answer.state]}</p>
            <AnswerView answer={present(support.answer)} adapter={adapter} scope="meeting" />
            {present(support.answer).conclusion && <div className="actions">
              <button disabled={!enabled} onClick={() => select('個人', true)}>個人画面で追加質問</button>
              <button disabled={!enabled} onClick={() => selected(support.answer.conclusion!)}>結論の共有を確認</button>
            </div>}
          </div>}
          {features(priority)}
          <details><summary>その他の支援（6）</summary>
            {features([3, 4, 6, 7, 8, 9])}
          </details>
        </section>
        <section className="section panel chat-panel" data-mobile={tab === '個人'} data-desktop={desktopTab === '個人'}
          data-panel="個人">
          <h2 tabIndex={-1} className="icon-label"><MessageCircle aria-hidden="true" />個人チャット</h2>
          <p className="scope private"><LockKeyhole aria-hidden="true" />本人のみ · 主催者にも非公開</p>
          <details className="chat-retention"><summary>履歴の取り扱い</summary><p>履歴はこの画面のメモリにだけ残ります。再読み込みや端末変更で消えます。</p></details>
          {privateEntries.map(entry => <article key={entry.id} className="row">
            <div className="chat-question"><small>自分の質問</small><p>{entry.question}</p></div>
            <AnswerView answer={present(entry.answer)} adapter={adapter} scope="private" />
            {present(entry.answer).conclusion && <button disabled={!enabled} onClick={() => selected(entry.answer.conclusion!)}>
              この結論だけを共有する</button>}
            <button disabled={!enabled} onClick={() => selected(entry.question)}>この質問の共有を確認</button>
          </article>)}
          <p className="chat-status" role="status">{expired ? aiLabel.expired : privateState && aiLabel[privateState]} {saved}{privateState === 'failed' && '。質問を確認して再送できます。'}</p>
          {endedAt != null && !expired && privateEntries.length > 0 && <div className="row">
            <p>終了後の暫定保存期限まで、本人が保存方法を選べます。</p>
            <div className="actions">
              <button disabled={!connected} onClick={() => setPrivatePreview(true)}>個人チャットを端末へ保存</button>
              <button onClick={() => { clearPrivate(); setSaved('本人の履歴を破棄しました。'); }}>保存せず破棄</button>
            </div>
            {privatePreview && <div>
              <p>保存内容を確認してください。</p><p style={{ whiteSpace: 'pre-wrap' }}>{privateText}</p>
              <div className="actions">
                <button disabled={!connected} onClick={() => savePrivate('txt')}>TXTで保存</button>
                <button disabled={!connected} onClick={() => savePrivate('md')}>Markdownで保存</button>
                <button onClick={() => setPrivatePreview(false)}>閉じる</button>
              </div>
            </div>}
          </div>}
          {endedAt == null && <form className="flow chat-composer" onSubmit={event => { event.preventDefault(); askPrivate(); }}>
            <label>{privateEntries.length ? '本人だけの追加質問' : '本人だけの質問'}
              {demoMode ? <select value={privateInput} disabled={!enabled || aiStopped || working(privateState)} onChange={event => setPrivateInput(event.target.value)}><option value="">合成質問を選択</option>{demoQuestions.map(value => <option key={value}>{value}</option>)}</select> : <textarea autoComplete="off" maxLength={2000} value={privateInput}
                disabled={!enabled || aiStopped || working(privateState)} onChange={event => setPrivateInput(event.target.value)} />}</label>
            <button className="primary" disabled={!enabled || aiStopped || working(privateState) || !privateInput.trim()} aria-label="個人の質問を送る"><Send aria-hidden="true" />送信</button>
          </form>}
        </section>
        <section className="section panel chat-panel" data-mobile={tab === '共有'} data-desktop={desktopTab === '共有'}
          data-panel="共有">
          <h2 tabIndex={-1} className="icon-label"><Users aria-hidden="true" />共有チャット</h2>
          <p className="scope public"><Users aria-hidden="true" />公開範囲 · 会議参加者全員</p>
          {posts.map(post => <article className="row" key={post.id}>
            <div className="chat-question"><small>{post.author} · {post.needsReview ? "根拠を再確認" : aiLabel[post.state]}</small><p>{post.text}</p></div>
            {post.answer && <AnswerView answer={present(post.answer)} adapter={adapter} scope="shared" />}
          </article>)}
          <p className="chat-status" role="status">{sharedState && aiLabel[sharedState]}{sharedState === 'failed' && '。公開する本文を確認して再試行できます。'}</p>
          <form className="flow chat-composer" onSubmit={event => { event.preventDefault(); setPreview({ kind: 'question', text: sharedInput.trim() }); }}>
            <label>全員に公開する質問{demoMode ? <select value={sharedInput} disabled={!enabled || working(sharedState)} onChange={event => setSharedInput(event.target.value)}><option value="">合成質問を選択</option>{demoQuestions.map(value => <option key={value}>{value}</option>)}</select> : <textarea autoComplete="off" maxLength={2000} value={sharedInput}
              disabled={!enabled || working(sharedState)} onChange={event => setSharedInput(event.target.value)} />}</label>
            <button className="primary" disabled={!enabled || aiStopped || working(sharedState) || !sharedInput.trim()} aria-label="公開前に確認する"><ArrowRight aria-hidden="true" />確認へ</button>
          </form>
          {preview && <Confirmation title="会議の参加者全員に公開しますか？" cancel={() => setPreview(undefined)}
            disabled={!enabled || working(sharedState) || !preview.text.trim()} confirm={publish}>
            <label>公開される本文<textarea autoComplete="off" maxLength={2000} readOnly={demoMode} value={preview.text}
              onChange={event => setPreview({ ...preview, text: event.target.value })} /></label>
            <p>ここに表示された本文を新しい投稿として扱います。</p>
          </Confirmation>}
        </section>
      </div>
    </div>
  </main>;
}
