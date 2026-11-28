import { useEffect, useRef, useState } from 'react';
import { api, errorText, pollMs, roomPath, synchronize, unavailable } from './room';
import type { Connection, Projection, Status } from './room';

export type Session = { roomId: string; csrf: string; invite?: string; displayName?: string };
type View = { status?: Status; projection?: Projection; connection: Connection; busy: boolean; notice: string };
const initial: View = { connection: 'checking', busy: false, notice: '' };
type Commands = {
  act: (action: string, data?: object) => Promise<boolean>;
  reconnect: () => void;
};

export function useRoom(session: Session, close: () => void) {
  const [view, setView] = useState<View>(initial);
  const [invite, setInvite] = useState(session.invite);
  const commands = useRef<Commands | undefined>(undefined);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const path = roomPath(session.roomId);
    let csrf = session.csrf;
    let current: View = initial;
    let identity = '';
    let running = false;
    let pending = false;
    let refreshCsrf = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    function publish(update: Partial<View>) {
      if (signal.aborted) return;
      current = { ...current, ...update };
      setView(current);
    }

    async function refresh() {
      try {
        if (!navigator.onLine) throw new Error('offline');
        if (refreshCsrf) {
          refreshCsrf = false;
          csrf = (await api<{ csrf: string }>(path + '/reconnect', { body: {}, signal })).csrf;
        }
        const status = await api<Status>(path + '/status', { signal });
        const nextIdentity = status.participation === 'approved' ? status.memberId : status.participation;
        if (identity && identity !== 'waiting' && identity !== nextIdentity) {
          publish({ status: undefined, projection: undefined, connection: 'denied',
            notice: '参加資格が変わりました。入口から接続してください。' });
          return;
        }
        identity = nextIdentity;
        const projection = await synchronize(session.roomId, current.projection, status, signal);
        publish({ status, projection, connection: navigator.onLine ? 'online' : 'offline' });
      } catch (error) {
        if (unavailable(error)) {
          setInvite(undefined);
          publish({ status: undefined, projection: undefined, connection: 'denied', notice: errorText(error) });
        } else {
          publish({ connection: 'offline' });
        }
      }
    }

    function schedule() {
      clearTimeout(timer);
      if (signal.aborted || current.connection === 'denied') return;
      const ms = pending ? 0 : current.connection === 'offline' ? pollMs.offline :
        document.hidden ? pollMs.hidden : current.projection?.summary.state === 'ended' ? pollMs.ended : pollMs.active;
      timer = setTimeout(tick, ms);
    }

    async function tick() {
      if (running || current.busy || signal.aborted) return;
      pending = false;
      running = true;
      try { await refresh(); }
      finally { running = false; schedule(); }
    }

    function wake() {
      pending = true;
      if (!running) schedule();
    }

    function offline() { publish({ connection: 'offline' }); }
    function online() {
      refreshCsrf = true;
      wake();
    }
    function resume() {
      if (current.connection === 'online') publish({ connection: 'checking' });
      wake();
    }
    function visibility() { if (!document.hidden) resume(); else if (!running) schedule(); }
    commands.current = {
      reconnect() {
        if (running && current.busy) return;
        refreshCsrf = true;
        if (current.connection === 'denied') publish({ connection: 'checking', notice: '' });
        wake();
      },
      async act(action, data = {}) {
        if (signal.aborted || current.busy || current.connection !== 'online') return false;
        const version = current.projection?.summary.version;
        publish({ busy: true, notice: '' });
        // Wait for any in-flight read before issuing a versioned mutation.
        while (running && !signal.aborted) await new Promise(resolve => setTimeout(resolve, 20));
        if (signal.aborted) return false;
        clearTimeout(timer);
        running = true;
        try {
          if (current.connection !== 'online' || !navigator.onLine) return false;
          if (action === 'logout') {
            await api('/auth/logout', { body: {}, csrf, signal });
          } else {
            if (version === undefined) return false;
            const result = await api<{ code?: string }>(path + '/' + action, {
              body: { data, opId: crypto.randomUUID(), expectedVersion: version }, csrf, signal
            });
            if (action === 'invite' && !signal.aborted) setInvite(result.code);
          }
          if (action === 'logout' || action === 'leave') {
            if (!signal.aborted) close();
          } else {
            await refresh();
            if (action === 'delete') publish({ notice: 'データの削除を要求しました。会議は隔離されています。' });
          }
          return true;
        } catch (error) {
          await refresh();
          publish({ notice: errorText(error) });
          return false;
        } finally {
          running = false;
          publish({ busy: false });
          schedule();
        }
      }
    };
    window.addEventListener('offline', offline);
    window.addEventListener('online', online);
    window.addEventListener('pageshow', resume);
    document.addEventListener('visibilitychange', visibility);
    void tick();
    return () => {
      controller.abort();
      clearTimeout(timer);
      window.removeEventListener('offline', offline);
      window.removeEventListener('online', online);
      window.removeEventListener('pageshow', resume);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [session, close]);

  return { ...view, invite, act: (action: string, data?: object) => commands.current?.act(action, data),
    reconnect: () => commands.current?.reconnect() };
}
