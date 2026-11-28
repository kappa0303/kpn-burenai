import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { agendaStates, aiLabel, explicitShare, mockAi, priority, privateDeadline, supportFeatures } from './ai';
import type { AgendaItem, AiState, Answer, Evidence as Source, Feature, MeetingAi, Minutes, Request, SharedPost, Timeline } from './ai';
import { downloadMinutes } from './download';
import { Confirmation, RoomControls, stateLabels } from './host';
import type { useRoom } from './use-room';

const tabs = ['会議', '支援', '個人', '共有'] as const;
type Tab = typeof tabs[number];
type PrivateEntry = { id: string; question: string; answer: Answer };
type Preview = { kind: 'selected' | 'question'; text: string };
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
  }}><summary>根拠となる発言（合成）</summary>
    {source?.id === evidenceId ? source.value
      ? <blockquote>{source.value.excerpt}<footer>{source.value.speaker} · {source.value.at}</footer></blockquote>
      : <p>この根拠は利用できません。</p> : <p>根拠を確認中です。</p>}
  </details>;
}

function AnswerView({ answer, adapter, scope }: { answer: Answer; adapter: MeetingAi; scope: 'meeting' | 'private' | 'shared' }) {
  return <div className="answer">
    <small>{aiLabel[answer.state]} · AI Mock</small>
    {answer.conclusion && <p><strong>{answer.conclusion}</strong></p>}
    {answer.detail && <details><summary>回答の詳細</summary><p>{answer.detail}</p></details>}
    <Evidence answer={answer} adapter={adapter} scope={scope} />
  </div>;
}

function Agenda({ items, update, disabled }: { items: readonly AgendaItem[]; update: (item: AgendaItem) => void; disabled: boolean }) {
  const [newTitle, setNewTitle] = useState('');
  return <section className="section" id="agenda">
    <h2>アジェンダ <small>Mock</small></h2>
    <p>この画面で試す議題です。会議の参加者間では同期しません。</p>
    {items.length === 0 && <p>事前議題なしでも会議を進められます。</p>}
    {items.map(item => <AgendaEditor key={item.id} item={item} update={update} disabled={disabled} />)}
    <form className="flow" onSubmit={event => {
      event.preventDefault();
      if (disabled || !newTitle.trim()) return;
      update({ id: crypto.randomUUID(), title: newTitle.trim(), state: '未着手', confirmed: false });
      setNewTitle('');
    }}>
      <label>新しい議題<input maxLength={100} value={newTitle} onChange={event => setNewTitle(event.target.value)} /></label>
      <button disabled={disabled || !newTitle.trim()}>議題を追加</button>
    </form>
  </section>;
}

function AgendaEditor({ item, update, disabled }: { item: AgendaItem; update: (item: AgendaItem) => void; disabled: boolean }) {
  const [title, setTitle] = useState(item.title);
  const [state, setState] = useState(item.state);
  return <details className="row">
    <summary>{item.title} · {item.state}</summary>
    <small>{item.confirmed ? '人が確認済み' : '確認待ち'}</small>
    {item.suggestion && <p>AIによる変更候補（合成）{"　"}{item.suggestion}</p>}
    {item.issue && <p>関連する未解決事項{"　"}{item.issue}</p>}
    <form className="flow" onSubmit={event => {
      event.preventDefault();
      if (!disabled && title.trim()) update({ ...item, title: title.trim(), state, confirmed: true, suggestion: undefined });
    }}>
      <label>議題名<input required value={title} onChange={event => setTitle(event.target.value)} maxLength={100} /></label>
      <label>確認した状態<select value={state} onChange={event => setState(event.target.value as AgendaItem['state'])}>
        {agendaStates.map(value => <option key={value}>{value}</option>)}
      </select></label>
      <button disabled={disabled}>議題を確認・更新</button>
      {item.state !== '未着手' && item.state !== '議論中' && <button type="button" disabled={disabled}
        onClick={() => { setState('議論中'); update({ ...item, state: '議論中', confirmed: true }); }}>この議題に戻る</button>}
    </form>
  </details>;
}

function MinutesView({ adapter, endedAt }: { adapter: MeetingAi; endedAt: number }) {
  const [minutes, setMinutes] = useState<Minutes>();
  const [copied, setCopied] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function refresh() {
      try {
        const value = await adapter.minutes({ ...requestFor(controller.signal), endedAt });
        if (controller.signal.aborted) return;
        setMinutes(value);
        if (value.state === 'queued') timer = setTimeout(refresh, 3100);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    }
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [adapter, endedAt]);
  if (!minutes || minutes.state === 'queued') return <section className="section">
    <h2 tabIndex={-1}>会議終了・議事録 <small>Mock</small></h2>
    <p role="status">{failed ? '議事録を取得できませんでした。' : '議事録の生成待ち（合成）'}</p>
  </section>;
  const rows = [
    ['決定事項', minutes.decision], ['宿題', minutes.task], ['担当者', minutes.assignee],
    ['期限', minutes.deadline], ['未解決事項', minutes.issue]
  ] as const;
  const text = rows.map(([label, value]) => label + '　' + value).join('\n');
  const markdown = '# 議事録下書き（Mock）\n\n' + rows.map(([label, value]) => '- ' + label + '　' + value).join('\n');
  return <section className="section">
    <h2 tabIndex={-1}>会議終了・議事録 <small>Mock</small></h2>
    <p>共有データの保存期限{"　"}{new Date(endedAt + 7 * 86_400_000).toLocaleString('ja-JP')}</p>
    <p>{minutes.state === 'confirmed' ? '人が確認済み（この画面のみ）' : 'AI議事録下書き・人による確認待ち'}</p>
      <dl>{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      <div className="actions">
        <button onClick={() => setMinutes({ ...minutes, state: 'confirmed' })}>確認済みにする</button>
        <button onClick={async () => {
          try { await navigator.clipboard.writeText(text); setCopied('コピーしました。'); }
          catch { setCopied('コピーできませんでした。'); }
        }}>コピー</button>
        <button onClick={() => downloadMinutes(text, 'txt')}>テキスト出力</button>
        <button onClick={() => downloadMinutes(markdown, 'md')}>Markdown出力</button>
      </div>
      <p role="status">{copied}</p>
  </section>;
}

export function Meeting({ room, agendaSeed, displayName, createAdapter = mockAi }: {
  room: ReturnType<typeof useRoom>; agendaSeed: string[]; displayName?: string;
  createAdapter?: (agenda: string[]) => MeetingAi;
}) {
  const { status, projection } = room;
  const [adapter] = useState(() => createAdapter(agendaSeed));
  const [tab, setTab] = useState<Tab>('会議');
  const [desktopTab, setDesktopTab] = useState<Exclude<Tab, '会議'>>('支援');
  const [agenda, setAgenda] = useState<readonly AgendaItem[]>([]);
  const [timeline, setTimeline] = useState<Timeline>();
  const hasTimeline = timeline !== undefined;
  const [agendaError, setAgendaError] = useState('');
  const [timelineError, setTimelineError] = useState('');
  const agendaUpdate = useRef<AbortController | undefined>(undefined);
  const [support, setSupport] = useState<{ feature: Feature; answer: Answer }>();
  const [privateInput, setPrivateInput] = useState('');
  const [privateEntries, setPrivateEntries] = useState<PrivateEntry[]>([]);
  const [privateState, setPrivateState] = useState<AiState>();
  const [sharedInput, setSharedInput] = useState('');
  const [posts, setPosts] = useState<SharedPost[]>([]);
  const [sharedState, setSharedState] = useState<AiState>();
  const [preview, setPreview] = useState<Preview>();
  const [saved, setSaved] = useState('');
  const [expired, setExpired] = useState(false);
  const [scenario, setScenario] = useState<'ready' | 'insufficient' | 'failed' | 'budget'>('ready');
  const operations = useRef(new Map<string, AbortController>());
  const panels = useRef<HTMLElement>(null);
  const summary = projection?.summary;
  const connected = room.connection === 'online';
  const endedAt = summary?.endedAt;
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
    setSupport(value => value && ['queued', 'running'].includes(value.answer.state)
      ? { ...value, answer: { state: stopped } } : value);
    setPrivateState(value => value && ['queued', 'running'].includes(value) ? stopped : value);
    setSharedState(value => value && ['queued', 'running'].includes(value) ? stopped : value);
  }, [enabled, stopped, summary?.generation]);

  useEffect(() => {
    if (!connected) return;
    const controller = new AbortController();
    adapter.agenda(requestFor(controller.signal)).then(items => {
      if (!controller.signal.aborted) { setAgenda(items); setAgendaError(''); }
    }).catch(() => { if (!controller.signal.aborted) setAgendaError('議題を取得できませんでした。'); });
    return () => { controller.abort(); agendaUpdate.current?.abort(); agendaUpdate.current = undefined; };
  }, [adapter, connected]);

  useEffect(() => {
    if (!connected || (!enabled && hasTimeline)) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function refresh() {
      try {
        const value = await adapter.timeline(requestFor(controller.signal));
        if (!controller.signal.aborted) { setTimeline(value); setTimelineError(''); }
      } catch {
        if (!controller.signal.aborted) setTimelineError('タイムラインを取得できませんでした。');
      } finally {
        if (!controller.signal.aborted && enabled) timer = setTimeout(refresh, 1500);
      }
    }
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [adapter, connected, enabled, hasTimeline]);

  function updateAgenda(item: AgendaItem) {
    if (!connected || agendaUpdate.current) return;
    const controller = new AbortController();
    agendaUpdate.current = controller;
    adapter.updateAgenda({ ...requestFor(controller.signal), item }).then(items => {
      if (!controller.signal.aborted) { setAgenda(items); setAgendaError(''); }
    }).catch(() => { if (!controller.signal.aborted) setAgendaError('議題を更新できませんでした。'); })
      .finally(() => { if (agendaUpdate.current === controller) agendaUpdate.current = undefined; });
  }

  function clearPrivate() {
    setPrivateEntries([]);
    setPrivateInput('');
    setPrivateState(undefined);
    setSupport(undefined);
    setPreview(undefined);
  }

  useEffect(() => {
    if (endedAt == null) return;
    const expire = () => {
      if (Date.now() < privateDeadline(endedAt)) return;
      clearPrivate();
      setExpired(true);
    };
    const timer = setTimeout(expire, Math.max(0, privateDeadline(endedAt) - Date.now()));
    document.addEventListener('visibilitychange', expire);
    window.addEventListener('pageshow', expire);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', expire);
      window.removeEventListener('pageshow', expire);
    };
  }, [endedAt]);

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
    execute: (request: Request) => Promise<T>, commit: (result: T) => void, simulate = true) {
    if (!enabled) { state(stopped); return; }
    if (operations.current.has(scope)) return;
    const controller = new AbortController();
    operations.current.set(scope, controller);
    state('queued');
    try {
      await new Promise(resolve => setTimeout(resolve, 80));
      if (controller.signal.aborted) return;
      state('running');
      if (simulate && scenario !== 'ready') { state(scenario); return; }
      const result = await execute({ requestId: crypto.randomUUID(), signal: controller.signal });
      if (!controller.signal.aborted) commit(result);
    } catch {
      if (!controller.signal.aborted) state('failed');
    } finally {
      if (operations.current.get(scope) === controller) operations.current.delete(scope);
    }
  }

  function requestSupport(feature: Feature) {
    select('支援', true);
    void run('support', state => setSupport({ feature, answer: { state } }),
      request => adapter.support({ ...request, feature }), answer => setSupport({ feature, answer }));
  }

  function askPrivate() {
    const question = privateInput.trim();
    if (!question) return;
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
    if (!preview?.text.trim()) return;
    const { kind, text } = preview;
    const author = status?.participation === 'host' ? '主催者（自分）' : displayName || '参加者（自分）';
    setPreview(undefined);
    void run('shared', setSharedState, request => kind === 'selected'
      ? adapter.share(explicitShare(text, author, request))
      : adapter.askShared({ ...request, question: text.trim(), author }), post => {
      setPosts(previous => previous.some(item => item.id === post.id) ? previous : [...previous, post]);
      if (kind === 'question') setSharedInput('');
      setSharedState(post.state);
    }, kind === 'question');
  }

  async function savePrivate() {
    if (endedAt == null || Date.now() >= privateDeadline(endedAt) || room.connection !== 'online') return;
    try {
      await navigator.clipboard.writeText(privateEntries.map(entry =>
        entry.question + '\n' + (entry.answer.conclusion ?? aiLabel[entry.answer.state])).join('\n\n'));
      clearPrivate();
      setSaved('本人の履歴をコピーし、画面から削除しました。');
    } catch { setSaved('コピーできませんでした。'); }
  }

  if (!summary || !status || status.participation === 'waiting') return null;
  const topic = timeline?.topics.find(item => item.id === timeline.current);
  const liveText = room.connection === 'online' ? '接続済み' : '接続確認中・操作停止';
  const working = (state: AiState | undefined) => state === 'queued' || state === 'running';
  const features = (indices: readonly number[]) => <div className="feature-grid">{indices.map(index => {
    const feature = supportFeatures[index]!;
    return <button key={feature[0]} disabled={!enabled || working(support?.answer.state)}
      onClick={() => requestSupport(feature[0])}>{feature[1]}</button>;
  })}</div>;

  return <main className="meeting" ref={panels}>
    <header className="meeting-header">
      <p className="eyebrow">会議支援 / 開発版</p>
      <h1>{summary.title}</h1>
      <div className="statuses">
        <span><b>会議</b> {stateLabels[summary.state]}</span>
        <span><b>字幕</b> {summary.capturing && room.connection === 'online' ? '取得中・同意確認済み' :
          summary.state === 'active' ? '取得未確認・担当端末を確認' : '取得停止'}</span>
        <span role="status"><b>接続</b> {liveText}</span>
      </div>
      {summary.state === 'paused' && <p className="callout">
        字幕取得と会議中のAI処理を停止しています。途中参加・退出、同意撤回、担当者変更があった場合は全員の同意を取り直してください。
      </p>}
    </header>
    <nav className="mobile-nav" aria-label="会議の画面">{tabs.map(name => <button key={name} type="button"
      aria-current={tab === name ? 'page' : undefined} onClick={() => select(name, true)}>{name}</button>)}</nav>
    <div className="workspace">
      <div className={tab === '会議' ? 'meeting-pane mobile-active' : 'meeting-pane'} data-panel="会議">
        {endedAt != null ? <MinutesView adapter={adapter} endedAt={endedAt} /> : <>
          <section className="section overview">
            <p className="eyebrow">現在の話題 <small>Mock</small></p>
            <h2 tabIndex={-1}>{topic?.title ?? '話題を準備中'}</h2>
            <p>{topic?.summary}</p>
            {topic && <small>AI要約（合成） · 更新 {clock(topic.updatedAt)}</small>}
            <div className="meeting-links"><a href="#agenda">アジェンダ</a><a href="#timeline">タイムライン</a></div>
            <div className="counts"><span>決定事項 <strong>{timeline?.decision ? 1 : 0}</strong> 件</span><span>未解決事項 <strong>{timeline?.issue ? 1 : 0}</strong> 件</span></div>
          </section>
          <section className="section"><h2>よく使う支援</h2>{features(priority)}
            <button className="plain-button" onClick={() => select('支援', true)}>すべての支援を見る</button>
          </section>
        </>}
        <RoomControls key={summary.consentVersion} room={room} status={status} summary={summary} />
        <Agenda items={agenda} update={updateAgenda} disabled={!connected || room.busy || endedAt != null} />
        {agendaError && <p role="status">{agendaError}</p>}
        <section className="section" id="timeline">
          <h2>タイムライン <small>Mock</small></h2>
          <p>現在の話題は会議画面の先頭で更新します。</p>
          {timelineError && <p role="status">{timelineError}</p>}
          {timeline && <dl className="facts"><div><dt>決定事項（合成・人が確認）</dt><dd>{timeline.decision}</dd></div>
            <div><dt>保留事項</dt><dd>{timeline.deferred}</dd></div>
            <div><dt>未解決事項</dt><dd>{timeline.issue}</dd></div>
            <div><dt>タスク</dt><dd>{timeline.task}</dd></div></dl>}
          {working(support?.answer.state) && <p role="status">AI処理中（支援・Mock）</p>}
          {timeline?.topics.map(item => <article className="row" key={item.id}>
            <small>{item.id === timeline.current ? '現在議論中' : '過去の話題'} · {clock(item.updatedAt)} · 第{item.version}版</small>
            <h3>{item.title}</h3>
            <p>{item.summary}</p>
            <p>{item.confirmed ? '合成データ上で人が確認済み' : 'AI生成・確認待ち'}{item.corrected && ' · 訂正あり・差分を再確認'}</p>
            <Evidence answer={{ state: 'ready', evidenceId: item.evidenceId }} adapter={adapter} scope="meeting" />
          </article>)}
          <details className="row">
            <summary>Phase 1 の字幕を確認（{projection.captions.length} 件）</summary>
            {projection.captions.length === 0 && <p>受信した字幕はありません。</p>}
            <ol className="list">{[...projection.captions].sort((a, b) => a.firstSeenAt.localeCompare(b.firstSeenAt) || a.seq - b.seq)
              .map(caption => <li key={caption.sessionId + ':' + caption.eventId}>
                <small>{caption.speakerDisplayName ?? '話者不明'} · {clock(Date.parse(caption.capturedAt))} · 第{caption.revision}版
                  · {caption.state === 'final' ? '確定' : '暫定'}</small><p>{caption.text}</p>
              </li>)}</ol>
          </details>
        </section>
      </div>
      <div className={tab === '会議' ? 'assist-pane' : 'assist-pane mobile-active'}>
        <nav className="desktop-nav" aria-label="支援とチャット">{(['支援', '個人', '共有'] as const).map(name =>
          <button key={name} type="button" aria-current={desktopTab === name ? 'page' : undefined}
            onClick={() => select(name, true)}>{name}</button>)}</nav>
        {!enabled && <p className="callout" role="status">AI利用停止中。会議状態・同意・接続をご確認ください。</p>}
        <section className="section panel" data-mobile={tab === '支援'} data-desktop={desktopTab === '支援'}
          data-panel="支援">
          <h2 tabIndex={-1}>会議支援 <small>Mock</small></h2>
          <p>回答は押した本人に表示します。</p>
          {features(priority)}
          <details><summary>その他の支援（6）</summary>
            {features([3, 4, 6, 7, 8, 9])}
          </details>
          {support && <div className="row">
            <h3>{supportFeatures.find(item => item[0] === support.feature)?.[1]}</h3>
            <p role="status" className="sr-only">{aiLabel[support.answer.state]}</p>
            <AnswerView answer={support.answer} adapter={adapter} scope="meeting" />
            {support.answer.conclusion && <div className="actions">
              <button disabled={!enabled} onClick={() => select('個人', true)}>個人画面で追加質問</button>
              <button disabled={!enabled} onClick={() => selected(support.answer.conclusion!)}>結論の共有を確認</button>
            </div>}
          </div>}
          <details className="row"><summary>Mockの回答状態を試す</summary>
            <label>次の質問の結果<select value={scenario} onChange={event => setScenario(event.target.value as typeof scenario)}>
              {(['ready', 'insufficient', 'failed', 'budget'] as const).map(value =>
                <option key={value} value={value}>{aiLabel[value]}</option>)}
            </select></label>
          </details>
        </section>
        <section className="section panel" data-mobile={tab === '個人'} data-desktop={desktopTab === '個人'}
          data-panel="個人">
          <h2 tabIndex={-1}>個人チャット <small>Mock</small></h2>
          <p className="scope private">本人のみ · 主催者にも非公開</p>
          <p>履歴はこの画面のメモリにだけ残ります。再読み込みや端末変更で消えます。</p>
          {privateEntries.map(entry => <article key={entry.id} className="row">
            <h3>自分の質問</h3><p>{entry.question}</p>
            <AnswerView answer={entry.answer} adapter={adapter} scope="private" />
            {entry.answer.conclusion && <button disabled={!enabled} onClick={() => selected(entry.answer.conclusion!)}>
              この結論だけを共有する</button>}
          </article>)}
          <p role="status">{expired ? aiLabel.expired : privateState && aiLabel[privateState]} {saved}</p>
          {endedAt != null && !expired && privateEntries.length > 0 && <div className="row">
            <p>終了から5分間だけ本人が保存方法を選べます（Mock・暫定）。</p>
            <div className="actions">
              <button disabled={room.connection !== 'online'} onClick={() => void savePrivate()}>本人用にコピーして破棄</button>
              <button onClick={() => { clearPrivate(); setSaved('本人の履歴を破棄しました。'); }}>保存せず破棄</button>
            </div>
          </div>}
          {endedAt == null && <form className="flow" onSubmit={event => { event.preventDefault(); askPrivate(); }}>
            <label>{privateEntries.length ? '本人だけの追加質問' : '本人だけの質問'}
              <textarea autoComplete="off" maxLength={2000} value={privateInput}
                disabled={!enabled || working(privateState)} onChange={event => setPrivateInput(event.target.value)} /></label>
            <button className="primary" disabled={!enabled || working(privateState) || !privateInput.trim()}>個人の質問を送る</button>
          </form>}
        </section>
        <section className="section panel" data-mobile={tab === '共有'} data-desktop={desktopTab === '共有'}
          data-panel="共有">
          <h2 tabIndex={-1}>共有チャット <small>Mock</small></h2>
          <p className="scope public">公開範囲{"　"}会議参加者全員</p>
          <p>現在は合成画面です。投稿はこの画面に表示されます。</p>
          {posts.map(post => <article className="row" key={post.id}>
            <small>{post.author} · {aiLabel[post.state]}</small><p>{post.text}</p>
            {post.answer && <AnswerView answer={post.answer} adapter={adapter} scope="shared" />}
          </article>)}
          <p role="status">{sharedState && aiLabel[sharedState]}</p>
          <form className="flow" onSubmit={event => { event.preventDefault(); setPreview({ kind: 'question', text: sharedInput.trim() }); }}>
            <label>全員に公開する質問<textarea autoComplete="off" maxLength={2000} value={sharedInput}
              disabled={!enabled || working(sharedState)} onChange={event => setSharedInput(event.target.value)} /></label>
            <button className="primary" disabled={!enabled || working(sharedState) || !sharedInput.trim()}>公開前に確認する</button>
          </form>
          {preview && <Confirmation title="会議の参加者全員に公開しますか？" cancel={() => setPreview(undefined)}
            disabled={!enabled || working(sharedState) || !preview.text.trim()} confirm={publish}>
            <label>公開される本文<textarea autoComplete="off" maxLength={2000} value={preview.text}
              onChange={event => setPreview({ ...preview, text: event.target.value })} /></label>
            <p>ここに表示された本文を新しい投稿として扱います。</p>
          </Confirmation>}
        </section>
      </div>
    </div>
  </main>;
}
