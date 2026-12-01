import { useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { connectedAi } from './connected-ai';
import { Meeting } from './meeting';
import { Operator } from './operator';
import { api, errorText, roomPath, validRoom } from './room';
import { useRoom } from './use-room';
import type { Session } from './use-room';
import './style.css';

const locator = () => new URLSearchParams(window.location.search).get('room') ?? '';

function Entrance({ open }: { open: (session: Session, agenda?: string[]) => void }) {
  const [mode, setMode] = useState<'guest' | 'host'>(locator() ? 'guest' : 'host');
  const [roomId, setRoomId] = useState(locator);
  const [operatorCsrf, setOperatorCsrf] = useState('');
  const closeOperator = useCallback(() => setOperatorCsrf(''), []);
  const [csrf, setCsrf] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const locked = useRef(false);
  const operation = useRef<{ title: string; id: string; agendaIds: Map<string, string> }>(undefined);
  const reconnectRoom = roomId.trim();

  async function submit(work: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setNotice('');
    try { await work(); }
    catch (error) { setNotice(errorText(error)); }
    finally { locked.current = false; setBusy(false); }
  }

  function reconnect() {
    if (!validRoom(reconnectRoom)) { setNotice('会議IDを確認してください。'); return; }
    void submit(async () => {
      const result = await api<{ csrf: string }>(roomPath(reconnectRoom) + '/reconnect', { body: {} });
      open({ roomId: reconnectRoom, csrf: result.csrf });
    });
  }

  if (operatorCsrf) return <Operator csrf={operatorCsrf} close={closeOperator} />;
  const roomInput = <label>会議ID<input required value={roomId} autoComplete="off" maxLength={128}
    onChange={event => setRoomId(event.target.value)} /></label>;
  return <main className="entrance">
    <header><p className="eyebrow">会議支援 / 開発版</p>
      <h1>会議の入口</h1>
      <p>Google Meetと並べて使う会議支援画面です。開発環境では合成データを使います。</p>
    </header>
    <nav className="entry-nav" aria-label="入口の選択">
      <button aria-current={mode === 'host' ? 'page' : undefined} disabled={busy} onClick={() => {
        setMode('host'); setNotice('');
      }}>主催者</button>
      <button aria-current={mode === 'guest' ? 'page' : undefined} disabled={busy} onClick={() => {
        setMode('guest'); setNotice('');
      }}>参加者</button>
    </nav>
    <p role="status" className={notice ? 'callout' : 'sr-only'}>{notice || (busy ? '処理中' : '')}</p>
    {mode === 'host' ? <>
      <section className="section">
        {!csrf ? <>
          <h2>主催者・運用管理者ログイン</h2>
          <form className="flow" onSubmit={event => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            const password = String(form.get('password'));
            event.currentTarget.reset();
            void submit(async () => {
              const result = await api<{ csrf: string; role?: string }>('/auth/login', {
                body: { email: String(form.get('email')).trim(), password }
              });
              if (result.role === 'operator') setOperatorCsrf(result.csrf);
              else setCsrf(result.csrf);
            });
          }}>
            <label>アカウント<input type="email" name="email" required autoComplete="off" placeholder="name@example.com" /></label>
            <label>パスワード<input type="password" name="password" required autoComplete="off" /></label>
            <button disabled={busy} className="primary">ログイン</button>
          </form>
        </> : <>
          <h2>会議を作成</h2>
          <form className="flow" onSubmit={event => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            const title = String(form.get('title')).trim();
            if (!title) return;
            const agenda = String(form.get('agenda')).split('\n').map(line => line.trim()).filter(Boolean);
            void submit(async () => {
              if (operation.current?.title !== title) operation.current = { title, id: crypto.randomUUID(), agendaIds: new Map() };
              const result = await api<{ roomId: string; invite: string }>('/rooms', {
                csrf, body: { title, opId: operation.current.id }
              });
              for (const [index, agendaTitle] of agenda.entries()) {
                const key = JSON.stringify([index, agendaTitle]);
                const opId = operation.current.agendaIds.get(key) ?? crypto.randomUUID();
                operation.current.agendaIds.set(key, opId);
                await api(roomPath(result.roomId) + '/agenda', { csrf, body: {
                  opId, expectedVersion: 0, title: agendaTitle, status: 'pending', topicIds: [], conclusion: null, refs: []
                } });
              }
              open({ roomId: result.roomId, csrf, invite: result.invite });
            });
          }}>
            <label>会議名<input name="title" required maxLength={170} /></label>
            <label>事前議題（任意、1行に1件）<textarea name="agenda" maxLength={1000} /></label>
            <button disabled={busy} className="primary">会議を作成</button>
          </form>
          <button disabled={busy} onClick={() => void submit(async () => {
            await api('/auth/logout', { body: {}, csrf }); setCsrf('');
          })}>ログアウト</button>
        </>}
      </section>
      <section className="section">
        <h2>作成済みの会議に戻る</h2>
        {roomInput}
        <button disabled={busy || !validRoom(reconnectRoom)} onClick={reconnect}>同じ端末で再接続</button>
      </section>
    </> : <section className="section">
      <h2>招待された会議に参加</h2>
      <p>アカウントや拡張機能は不要です。招待リンクと別に届いた参加コードを用意してください。</p>
      <form className="flow" onSubmit={event => {
        event.preventDefault();
        const elements = event.currentTarget;
        const form = new FormData(elements);
        const code = String(form.get('code')).trim();
        const displayName = String(form.get('name')).trim();
        if (!validRoom(reconnectRoom) || !code || !displayName || !form.has('consent')) {
          setNotice('会議ID、参加コード、表示名、同意を確認してください。');
          return;
        }
        void submit(async () => {
          const result = await api<{ csrf: string }>('/join', { body: { roomId: reconnectRoom, code, displayName } });
          open({ roomId: reconnectRoom, csrf: result.csrf, displayName });
        });
      }}>
        {roomInput}
        <label>参加コード<input required name="code" autoComplete="off" maxLength={128} /></label>
        <label>表示名<input required name="name" maxLength={85} /></label>
        <p>指定担当者が字幕を取得し、会議支援や議事録に使います。本システムが管理する共有データと派生データは会議終了から最大7日で削除します。AI利用時は字幕や質問をGoogleの有料Gemini APIへ送信します。Googleは安全対策や法的対応のため入力・回答を一定期間記録し、国外で処理・保存する場合があります。事業者内部の記録はGoogleの規約に従います。利用者は18歳以上である必要があります。個人チャットは他の参加者に共有されません。</p>
        <label className="check"><input type="checkbox" required name="consent" />説明を確認し、参加に同意します</label>
        <button className="primary" disabled={busy}>参加を申請</button>
      </form>
      <p>この端末で承認を受けた方はCookieで再接続できます。</p>
      <button disabled={busy || !validRoom(reconnectRoom)} onClick={reconnect}>同じ端末で再接続</button>
    </section>}
  </main>;
}

function Connected({ session, agenda, close }: { session: Session; agenda: string[]; close: () => void }) {
  const room = useRoom(session, close);
  const [adapter] = useState(() => connectedAi(session.roomId, room.csrf));
  useEffect(() => {
    const hide = (event: PageTransitionEvent) => { if (event.persisted) flushSync(close); };
    window.addEventListener('pagehide', hide);
    return () => window.removeEventListener('pagehide', hide);
  }, [close]);
  const waiting = room.status?.participation === 'waiting';
  return <>
    {room.connection === 'denied' || waiting || !room.projection ? <main className="entrance">
      <p className="eyebrow">会議支援 / 開発版</p>
      <h1>{room.connection === 'denied' ? '会議は利用できません' : waiting ? '主催者の承認待ち' : '会議に接続しています'}</h1>
      {waiting && <p>承認されると会議画面に移ります。その後、取得への本人同意を登録してください。</p>}
      <p role="status">{room.notice || (room.connection === 'offline' ? '接続できません。自動で再試行します。' : '')}</p>
      <div className="actions"><button onClick={room.reconnect}>再接続する</button>
        <button onClick={close}>入口に戻る</button></div>
    </main> : <>
      <Meeting room={room} agendaSeed={agenda} displayName={session.displayName} createAdapter={() => adapter} />
      <footer className="session-bar">
        <p role="status">{room.notice || (room.connection === 'offline' ? '接続が切れました。操作を停止し、自動で復旧を試みています。' : '')}</p>
        <div className="actions"><button disabled={room.busy} onClick={room.reconnect}>接続を確認</button>
          <button disabled={room.busy} onClick={close}>入口に戻る・会議切替</button></div>
      </footer>
    </>}
  </>;
}

function App() {
  const [current, setCurrent] = useState<{ session: Session; agenda: string[] }>();
  const close = useCallback(() => setCurrent(undefined), []);
  return current ? <Connected key={current.session.roomId} {...current} close={close} />
    : <Entrance open={(session, agenda = []) => setCurrent({ session, agenda })} />;
}

createRoot(document.getElementById('root')!).render(<App />);
