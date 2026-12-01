import { publicAgenda } from './demo-scenario';
import { DemoDisplay } from './demo-display';
import type { Density, PublicBoard } from './demo-display';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { agendaStates, aiLabel, explicitShare, mockAi, priority, privateDeadline, supportFeatures } from './ai';
import type { AgendaItem, AiState, Answer, Evidence as Source, Feature, MeetingAi, Minutes, Request, SharedPost, Timeline } from './ai';
import { aiErrorState } from './ai-error';
import { downloadMinutes } from './download';
import { Confirmation, RoomControls, stateLabels } from './host';
import { ApiError, errorText } from './room';
import type { useRoom } from './use-room';

const tabs = ['会議', '支援', '個人', '共有'] as const;
type Tab = typeof tabs[number];
type PrivateEntry = { id: string; question: string; answer: Answer };
type Preview = { kind: 'selected' | 'question'; text: string };
const coverageLabel = {
  current: '最新の確定字幕まで反映済み', updating: '更新中', pending: '確定字幕の一部が未反映',
  correction: '訂正内容を確認中', budget: '予算制限中', stopped: 'AI処理停止中', insufficient: '根拠不足'
};
const clock = (time: number) => new Date(time).toLocaleTimeString('ja-JP');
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
    {answer.detail && <details><summary>回答の詳細</summary><p>{answer.detail}</p></details>}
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
    <form className="flow" onSubmit={event => {
      event.preventDefault();
      if (disabled || !newTitle.trim()) return;
      update({ id: crypto.randomUUID(), title: newTitle.trim(), state: '未着手', confirmed: false });
      setNewTitle('');
    }}>
      {readOnly ? <label>合成議題の候補<select value={newTitle} onChange={event => setNewTitle(event.target.value)}><option value="">選択してください</option>{demoAgenda.map(value => <option key={value}>{value}</option>)}</select></label> : <label>新しい議題<input maxLength={100} value={newTitle} onChange={event => setNewTitle(event.target.value)} /></label>}
      <button disabled={disabled || !newTitle.trim()}>議題を追加</button>
    </form>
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

export function Meeting({ room, agendaSeed, displayName, createAdapter = mockAi, demoMode = false, elapsedSeconds = 0, onDemoModeChange, onPublicAgendaChange, demoSession }: {
  room: ReturnType<typeof useRoom>; agendaSeed: string[]; displayName?: string;
  createAdapter?: (agenda: string[]) => MeetingAi; demoMode?: boolean; elapsedSeconds?: number; onDemoModeChange?: (mode: 'shared' | 'camera') => void; onPublicAgendaChange?: (items: string[]) => void; demoSession?: string;
}) {
  const { status, projection } = room;
  const [adapter] = useState(() => createAdapter(agendaSeed));
  const [tab, setTab] = useState<Tab>('会議');
  const [connectedView, setConnectedView] = useState<'operation' | 'shared' | 'camera'>('operation');
  const [connectedDensity, setConnectedDensity] = useState<Density>('standard');
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [dashboardView, setDashboardView] = useState<'detail' | 'compact' | 'collapsed'>('compact');
  const [timelineOrder, setTimelineOrder] = useState<'newest' | 'oldest'>('newest');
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
        if (demoMode && panels.current?.isConnected && window.scrollY > 0) {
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

  function select(next: Tab, focus = false) {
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
  const liveText = room.connection === 'online' ? '接続済み' : '接続確認中・操作停止';
  const working = (state: AiState | undefined) => state === 'queued' || state === 'running';
  const features = (indices: readonly number[]) => <div className="feature-grid">{indices.map(index => {
    const feature = supportFeatures[index]!;
    return <button key={feature[0]} disabled={!enabled || aiStopped || working(support?.answer.state)}
      onClick={() => requestSupport(feature[0])}>{feature[1]}</button>;
  })}</div>;

  if (!demoMode && connectedView !== 'operation') {
    const safeTopic = connected && !timelineError && !topic?.corrected ? topic : undefined;
    const board: PublicBoard = {
      topic: safeTopic?.title ?? '状況を確認中', summary: safeTopic?.summary ?? '共有可能な話題を確認できません。',
      updated: safeTopic ? clock(safeTopic.updatedAt) : '—', state: connected ? stateLabels[summary.state] : '接続確認中',
      agenda: connected ? agenda.filter(item => !item.issue).map(item => `${item.state} / ${item.title}`) : [],
      timeline: connected && !timelineError ? (timeline?.topics ?? []).filter(item => !item.corrected)
        .map(item => `${item.title} / ${item.summary}`) : [],
      decisions: connected ? agenda.filter(item => item.confirmed && !item.issue && item.conclusion)
        .map(item => item.conclusion!) : [],
      issues: [], todos: [], confirmedPosts: []
    };
    return <div className={`demo-display-shell ${connectedView === 'camera' ? 'embedded-camera' : ''}`}>
      <nav className="demo-display-toolbar" aria-label="表示モードの切替">
        <button type="button" onClick={() => setConnectedView('operation')}>操作画面に戻る</button>
        <button type="button" onClick={() => setConnectedView(connectedView === 'camera' ? 'shared' : 'camera')}>
          {connectedView === 'camera' ? '共有表示' : '仮想カメラ'}
        </button>
        {connectedView === 'camera' && <label>表示密度 <select value={connectedDensity}
          onChange={event => setConnectedDensity(event.target.value as Density)}>
          <option value="simple">簡潔</option><option value="standard">標準</option><option value="dense">高密度</option>
        </select></label>}
      </nav>
      <DemoDisplay camera={connectedView === 'camera'} publicBoard={board} density={connectedDensity} embedded live />
    </div>;
  }

  return <main className="meeting" ref={panels}>
    {!demoMode && <nav aria-label="表示モード" className="demo-header-actions">
      <button type="button" onClick={() => setConnectedView('shared')}>共有表示</button>
      <button type="button" onClick={() => setConnectedView('camera')}>仮想カメラ</button>
    </nav>}
    {demoMode ? <header className="meeting-header demo-meeting-header">
      <div className="demo-title-line"><h1>{summary.title}</h1><span>{stateLabels[summary.state]} · {Math.floor(elapsedSeconds / 60).toString().padStart(2, '0')}:{(elapsedSeconds % 60).toString().padStart(2, '0')}</span></div>
      <p className="demo-current-topic">現在の話題 · {topic?.title ?? '準備中'}</p>
      <div className="demo-header-actions">
        {status.participation === 'host' && summary.state !== 'ended' && summary.state !== 'quarantined' && <>
          {summary.state === 'active' ? <button type="button" disabled={room.busy || !connected} onClick={() => void room.act('state', { action: 'pause' })}>一時停止</button> :
            <button type="button" className="primary" disabled={room.busy || !connected || !summary.allConsented || !summary.explained || !status.capturerId}
              onClick={() => void room.act('state', { action: summary.state === 'prepared' ? 'start' : 'resume' })}>{summary.state === 'prepared' ? '会議を開始' : '会議を再開'}</button>}
          <button type="button" disabled={room.busy || !connected} onClick={() => setConfirmEnd(true)}>終了</button>
        </>}
        <details className="demo-menu"><summary>表示モード</summary><div className="demo-menu-content">
          <p>操作モードを表示中。同一タブの表示は会議の合成データを反映します。別タブは同一ブラウザ内で合成情報を同期します。</p>
          <button type="button" onClick={() => onDemoModeChange?.('shared')}>このタブで共有表示</button>
          <button type="button" onClick={() => onDemoModeChange?.('camera')}>このタブでカメラ表示</button>
          <a href={`?view=shared&session=${demoSession ?? ""}`} target="_blank" rel="noreferrer">共有表示（別タブ）</a>
          <a href={`?view=camera&density=simple&session=${demoSession ?? ""}`} target="_blank" rel="noreferrer">カメラ · 簡潔</a>
          <a href={`?view=camera&session=${demoSession ?? ""}`} target="_blank" rel="noreferrer">カメラ · 標準</a>
          <a href={`?view=camera&density=dense&session=${demoSession ?? ""}`} target="_blank" rel="noreferrer">カメラ · 高密度</a>
        </div></details>
        <details className="demo-menu demo-admin"><summary>{status.participation === 'host' ? '管理・同意' : '同意・退出'}</summary>
          <RoomControls key={summary.consentVersion} room={room} status={status} summary={summary} readOnly />
        </details>
      </div>
      {confirmEnd && <Confirmation title="会議を終了しますか？" disabled={room.busy || !connected} cancel={() => setConfirmEnd(false)} confirm={() => { setConfirmEnd(false); void room.act('state', { action: 'end' }); }}><p>字幕取得と会議中のAI処理を停止します。</p></Confirmation>}
      {summary.state === 'paused' && <p className="demo-paused">字幕取得・会議中のAI処理は停止中。途中参加・退出、同意撤回、担当者変更時は全員の同意を取り直してください。</p>}
    </header> : <header className="meeting-header">
      <p className="eyebrow">会議支援 / 開発版</p>
      <h1>{summary.title}</h1>
      <p>{adapter.mode === "connected" ? "サーバーのAI機能を使用します。回答を確認してください。" : "画面内Mockデモ"}</p>
      {aiStopped && <p className="callout" role="status">予算によるAI利用制限</p>}
      <div className="statuses">
        <span><b>会議</b> {stateLabels[summary.state]}</span>
        <span><b>字幕</b> {summary.capturing && room.connection === 'online' ? '取得中・同意確認済み' :
          summary.state === 'active' ? '取得未確認・担当端末を確認' : '取得停止'}</span>
        <span role="status"><b>接続</b> {liveText}</span>
      </div>
      {summary.state === 'paused' && <p className="callout">
        字幕取得と会議中のAI処理を停止しています。途中参加・退出、同意撤回、担当者変更があった場合は全員の同意を取り直してください。
      </p>}
    </header>}
    <nav className="mobile-nav" aria-label="会議の画面">{tabs.map(name => <button key={name} type="button"
      aria-current={tab === name ? 'page' : undefined} onClick={() => select(name, true)}>{name}</button>)}</nav>
    <div className="workspace">
      <div className={tab === '会議' ? 'meeting-pane mobile-active' : 'meeting-pane'} data-panel="会議">
        {endedAt != null ? <MinutesView adapter={adapter} endedAt={endedAt} canEdit={!demoMode && status.participation === "host"} connected={connected} cursor={summary.cursor} readOnly={demoMode} /> : <>
          {!demoMode && <section className="section overview">
            <p className="eyebrow">現在の話題 {demoMode && <small>Mock</small>}</p>
            <h2 tabIndex={-1}>{topic?.title ?? '話題を準備中'}</h2>
            <p>{topic?.summary}</p>
            {coverage && <p role="status">{coverageLabel[coverageReason ?? coverage.reason]}
              {coverage.pending.count > 0 && ` · 未反映 ${coverage.pending.count} 件`}
              {coverage.lastProcessed && ` · 反映済みの最終発言 ${clock(Date.parse(coverage.lastProcessed))}`}
            </p>}
            {topic && <small>AI要約{demoMode ? '（合成）' : ''} · 更新 {clock(topic.updatedAt)}</small>}
            <div className="meeting-links"><a href="#agenda">アジェンダ</a><a href="#timeline">タイムライン</a></div>
            <div className="counts"><span>決定事項 <strong>{timeline?.decision ? 1 : 0}</strong> 件</span><span>未解決事項 <strong>{timeline?.issue ? 1 : 0}</strong> 件</span></div>
          </section>}
          {!demoMode && <section className="section"><h2>よく使う支援</h2>{features(priority)}
            <button className="plain-button" onClick={() => select('支援', true)}>すべての支援を見る</button>
          </section>}
        </>}
        {demoMode && endedAt == null && <section className="demo-dashboard" aria-label="ダッシュボード">
          <div className="demo-dashboard-heading"><h2>ダッシュボード</h2><div className="dashboard-switch" role="group" aria-label="ダッシュボード表示">
            {([['detail', '詳細'], ['compact', 'コンパクト'], ['collapsed', '折りたたみ']] as const).map(([value, label]) => <button key={value} type="button" aria-pressed={dashboardView === value} onClick={() => setDashboardView(value)}>{label}</button>)}
          </div></div>
          {dashboardView !== 'collapsed' && <>
            {dashboardView === 'detail' && <p className="dashboard-summary">{topic?.summary ?? '話題を準備中'}</p>}
            <p className="dashboard-progress">議題 {agenda.length}件 · 決定 {timeline?.decision ? 1 : 0}件 · 未解決 {timeline?.issue ? 1 : 0}件 · ToDo {timeline?.task ? 1 : 0}件</p>
          </>}
          {dashboardView === 'detail' && <div className="dashboard-details">
            <p><strong>現在の話題:</strong> {topic?.title ?? '準備中'}</p>
            <p><strong>議題進捗:</strong> {agenda.length ? agenda.map(item => `${item.title}（${item.state}）`).join(' / ') : '議題なし'}</p>
            <p><strong>決定事項（人が確認）:</strong> {timeline?.decision || 'なし'}</p>
            <p><strong>未解決候補:</strong> {timeline?.issue || 'なし'}</p><p><strong>タスク候補:</strong> {timeline?.task || 'なし'}</p>
            <a href="#agenda">アジェンダを操作</a>
          </div>}
        </section>}
        {demoMode && <section className="demo-timeline" id="timeline" aria-label="タイムライン">
          <div className="timeline-heading"><h2>タイムライン {demoMode && <small>Mock</small>}</h2><label>順序 <select aria-label="タイムラインの順序" value={timelineOrder} onChange={event => setTimelineOrder(event.target.value as 'newest' | 'oldest')}><option value="newest">最新順</option><option value="oldest">時系列順</option></select></label></div>
          {timelineError && <p role="status">{timelineError}</p>}
          {!timeline?.topics.length && <p>表示できる話題はありません。</p>}
          {[...(timeline?.topics ?? [])].sort((a, b) => timelineOrder === 'newest' ? b.updatedAt - a.updatedAt : a.updatedAt - b.updatedAt).map(item => <article className="timeline-entry" data-topic-id={item.id} key={item.id}>
            <div className="timeline-entry-heading"><time dateTime={new Date(item.updatedAt).toISOString()}>{clock(item.updatedAt)}</time><h3>{item.title}</h3><span>{item.id === timeline?.current ? '現在の話題' : '過去の話題'}</span></div>
            <p>{item.summary}</p>
            <details><summary>詳細・根拠</summary><p>{item.confirmed ? (demoMode ? '合成データ上で人が確認済み' : '人が確認済み') : 'AI生成・確認待ち'} · 第{item.version}版{item.corrected && ' · 訂正あり・差分を再確認'}</p><Evidence answer={{ state: 'ready', evidenceId: item.evidenceId }} adapter={adapter} scope="meeting" /></details>
          </article>)}
          {timeline && <div className="timeline-facts" aria-label="会議全体の事項">
            {timeline.decision && <p><strong>決定事項（人が確認）</strong> {timeline.decision}</p>}
            {timeline.deferred && <p><strong>保留候補</strong> {timeline.deferred}</p>}
            {timeline.issue && <p><strong>未解決候補</strong> {timeline.issue}</p>}
            {timeline.task && <p><strong>タスク候補</strong> {timeline.task}</p>}
          </div>}
          <details className="timeline-captions"><summary>字幕を確認（{projection.captions.length} 件）</summary>
            <ol className="list">{[...projection.captions].sort((a, b) => a.firstSeenAt.localeCompare(b.firstSeenAt) || a.seq - b.seq).map(caption => <li key={caption.sessionId + ':' + caption.eventId}><small>{caption.speakerDisplayName ?? '話者不明'} · <time dateTime={caption.capturedAt}>{clock(Date.parse(caption.capturedAt))}</time> · 第{caption.revision}版 · {caption.state === 'final' ? '確定' : '暫定'}</small><p>{caption.text}</p></li>)}</ol>
          </details>
        </section>}
        {!demoMode && <RoomControls key={summary.consentVersion} room={room} status={status} summary={summary} />}
        <Agenda items={agenda} update={updateAgenda} adapter={adapter} readOnly={demoMode} disabled={!connected || room.busy || endedAt != null || status.participation !== "host"} />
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
        {!demoMode && <section className="section" id="timeline">
          <h2>タイムライン {demoMode && <small>Mock</small>}</h2>
          <p>現在の話題は会議画面の先頭で更新します。</p>
          {timelineError && <p role="status">{timelineError}</p>}
          {timeline && <dl className="facts"><div><dt>決定事項（人が確認）</dt><dd>{timeline.decision}</dd></div>
            <div><dt>保留候補</dt><dd>{timeline.deferred}</dd></div>
            <div><dt>未解決候補</dt><dd>{timeline.issue}</dd></div>
            <div><dt>タスク候補</dt><dd>{timeline.task}</dd></div></dl>}
          {working(support?.answer.state) && <p role="status">AI処理中（支援）</p>}
          {timeline?.topics.map(item => <article className="row" key={item.id}>
            <small>{item.id === timeline.current ? '現在議論中' : '過去の話題'} · {clock(item.updatedAt)} · 第{item.version}版</small>
            <h3>{item.title}</h3>
            <p>{item.summary}</p>
            <p>{item.confirmed ? (demoMode ? '合成データ上で人が確認済み' : '人が確認済み') : 'AI生成・確認待ち'}{item.corrected && ' · 訂正あり・差分を再確認'}</p>
            <Evidence answer={{ state: 'ready', evidenceId: item.evidenceId }} adapter={adapter} scope="meeting" />
          </article>)}
          <details className="row">
            <summary>Phase 1 の字幕を確認（{projection.captions.length} 件）</summary>
            {projection.captions.length === 0 && <p>受信した字幕はありません。</p>}
            <ol className="list">{[...projection.captions].sort((a, b) => a.firstSeenAt.localeCompare(b.firstSeenAt) || a.seq - b.seq)
              .map(caption => <li key={caption.sessionId + ':' + caption.eventId}>
                <small>{caption.speakerDisplayName ?? '話者不明'} · <time dateTime={caption.capturedAt}>{clock(Date.parse(caption.capturedAt))}</time> · 第{caption.revision}版
                  · {caption.state === 'final' ? '確定' : '暫定'}</small><p>{caption.text}</p>
              </li>)}</ol>
          </details>
        </section>}
      </div>
      <div className={tab === '会議' ? 'assist-pane' : 'assist-pane mobile-active'}>
        <nav className="desktop-nav" aria-label="支援とチャット">{(['支援', '個人', '共有'] as const).map(name =>
          <button key={name} type="button" aria-current={desktopTab === name ? 'page' : undefined}
            onClick={() => select(name, true)}>{name}</button>)}</nav>
        {!enabled && <p className="callout" role="status">AI利用停止中。会議状態・同意・接続をご確認ください。</p>}
        <section className="section panel" data-mobile={tab === '支援'} data-desktop={desktopTab === '支援'}
          data-panel="支援">
          <h2 tabIndex={-1}>会議支援 {demoMode && <small>Mock</small>}</h2>
          <p>回答は押した本人に表示します。</p>
          {features(priority)}
          <details><summary>その他の支援（6）</summary>
            {features([3, 4, 6, 7, 8, 9])}
          </details>
          {support && <div className="row">
            <h3>{supportFeatures.find(item => item[0] === support.feature)?.[1]}</h3>
            <p role="status" className="sr-only">{aiLabel[support.answer.state]}</p>
            <AnswerView answer={present(support.answer)} adapter={adapter} scope="meeting" />
            {present(support.answer).conclusion && <div className="actions">
              <button disabled={!enabled} onClick={() => select('個人', true)}>個人画面で追加質問</button>
              <button disabled={!enabled} onClick={() => selected(support.answer.conclusion!)}>結論の共有を確認</button>
            </div>}
          </div>}
          {adapter.mode === "mock" && <details className="row"><summary>Mockの回答状態を試す</summary>
            <label>次の質問の結果<select value={scenario} onChange={event => setScenario(event.target.value as typeof scenario)}>
              {(['ready', 'insufficient', 'failed', 'budget'] as const).map(value =>
                <option key={value} value={value}>{aiLabel[value]}</option>)}
            </select></label>
          </details>}
        </section>
        <section className="section panel" data-mobile={tab === '個人'} data-desktop={desktopTab === '個人'}
          data-panel="個人">
          <h2 tabIndex={-1}>個人チャット {demoMode && <small>Mock</small>}</h2>
          <p className="scope private">本人のみ · 主催者にも非公開</p>
          <p>履歴はこの画面のメモリにだけ残ります。再読み込みや端末変更で消えます。</p>
          {privateEntries.map(entry => <article key={entry.id} className="row">
            <h3>自分の質問</h3><p>{entry.question}</p>
            <AnswerView answer={present(entry.answer)} adapter={adapter} scope="private" />
            {present(entry.answer).conclusion && <button disabled={!enabled} onClick={() => selected(entry.answer.conclusion!)}>
              この結論だけを共有する</button>}
            <button disabled={!enabled} onClick={() => selected(entry.question)}>この質問の共有を確認</button>
          </article>)}
          <p role="status">{expired ? aiLabel.expired : privateState && aiLabel[privateState]} {saved}</p>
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
          {endedAt == null && <form className="flow" onSubmit={event => { event.preventDefault(); askPrivate(); }}>
            <label>{privateEntries.length ? '本人だけの追加質問' : '本人だけの質問'}
              {demoMode ? <select value={privateInput} disabled={!enabled || aiStopped || working(privateState)} onChange={event => setPrivateInput(event.target.value)}><option value="">合成質問を選択</option>{demoQuestions.map(value => <option key={value}>{value}</option>)}</select> : <textarea autoComplete="off" maxLength={2000} value={privateInput}
                disabled={!enabled || aiStopped || working(privateState)} onChange={event => setPrivateInput(event.target.value)} />}</label>
            <button className="primary" disabled={!enabled || aiStopped || working(privateState) || !privateInput.trim()}>個人の質問を送る</button>
          </form>}
        </section>
        <section className="section panel" data-mobile={tab === '共有'} data-desktop={desktopTab === '共有'}
          data-panel="共有">
          <h2 tabIndex={-1}>共有チャット {demoMode && <small>Mock</small>}</h2>
          <p className="scope public">公開範囲{"　"}会議参加者全員</p>
          {posts.map(post => <article className="row" key={post.id}>
            <small>{post.author} · {post.needsReview ? "根拠を再確認" : aiLabel[post.state]}</small><p>{post.text}</p>
            {post.answer && <AnswerView answer={present(post.answer)} adapter={adapter} scope="shared" />}
          </article>)}
          <p role="status">{sharedState && aiLabel[sharedState]}</p>
          <form className="flow" onSubmit={event => { event.preventDefault(); setPreview({ kind: 'question', text: sharedInput.trim() }); }}>
            <label>全員に公開する質問{demoMode ? <select value={sharedInput} disabled={!enabled || working(sharedState)} onChange={event => setSharedInput(event.target.value)}><option value="">合成質問を選択</option>{demoQuestions.map(value => <option key={value}>{value}</option>)}</select> : <textarea autoComplete="off" maxLength={2000} value={sharedInput}
              disabled={!enabled || working(sharedState)} onChange={event => setSharedInput(event.target.value)} />}</label>
            <button className="primary" disabled={!enabled || aiStopped || working(sharedState) || !sharedInput.trim()}>公開前に確認する</button>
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
