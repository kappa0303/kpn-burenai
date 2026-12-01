import { useCallback, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { CaptionEvent } from '@kpn/contracts';
import { mockAi } from './ai';
import { Meeting } from './meeting';
import { DemoDisplay } from './demo-display';
import type { Summary, Status } from './room';
import './style.css';

const roomId = 'demo-synthetic-meeting';
const at = (minute: number, second: number) => new Date(Date.UTC(2026, 10, 30, 12, minute, second)).toISOString();
const captions: CaptionEvent[] = [
  ['合成話者A', '会場は青ホールか白ホールが候補です。'],
  ['合成話者B', '青は30席、白は50席です。'],
  ['合成話者C', '参加費は会場費の見積もりを見てから決めたいです。'],
  ['合成話者D', '白ホールの空き状況を金曜日までに確認します。']
].map(([speakerName, text], index) => ({
  meetingId: roomId, sessionId: 'demo-caption-session', eventId: `utterance-${index + 1}`, seq: index + 1, revision: 1,
  speakerDisplayName: speakerName!, attribution: 'displayed',
  firstSeenAt: at(0, (index + 1) * 35), capturedAt: at(0, (index + 1) * 35), state: 'final',
  finalReason: 'idle', text: text!
}));

const memberList: Extract<Status, { participation: 'host' }>['members'] = ['A', 'B', 'C', 'D'].map(label => ({
  id: `speaker-${label.toLowerCase()}`, name: `合成話者${label}`, status: 'approved', consentConfirmed: true
}));

type DemoState = { summary: Summary; notice: string };
const initialSummary: Summary = {
  roomId, title: '架空の交流会', state: 'prepared', version: 1, endedAt: null, expiresAt: Date.UTC(2026, 11, 7, 12),
  generation: 1, consentVersion: 1, explained: true, allConsented: true, myConsent: true, capturing: false,
  cursor: `${roomId}:${captions.length}`, aiViewCursor: captions.length
};

function Demo() {
  const [state, setState] = useState<DemoState>({ summary: initialSummary, notice: '' });
  const { summary } = state;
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
        return { summary: next, notice: `${action}：このブラウザ内だけで模擬しました。データは送信していません。` };
      });
      return true;
    },
    async pair() { return { code: 'LOCAL-DEMO', generation: summary.generation, consentVersion: summary.consentVersion }; },
    reconnect() { setState(current => ({ ...current, notice: 'デモはこのブラウザ内で動作しています。再接続先はありません。' })); },
    refresh() {},
    csrf() { return 'local-only'; }
  } as unknown as ReturnType<typeof import('./use-room').useRoom>;
  const createAdapter = useCallback((agenda: string[]) => mockAi(agenda), []);

  return <>
    <nav aria-label="表示例"><a href="?view=shared" target="_blank" rel="noreferrer">共有表示例を別タブで開く</a>{' · '}
      仮想カメラ表示例： <a href="?view=camera&amp;density=simple" target="_blank" rel="noreferrer">簡潔</a>{' / '}
      <a href="?view=camera" target="_blank" rel="noreferrer">標準</a>{' / '}
      <a href="?view=camera&amp;density=dense" target="_blank" rel="noreferrer">高密度</a>（別タブ）</nav>
    <aside className="demo-banner" aria-label="デモの制約">
      <strong>ブラウザデモ · 固定合成データ · Mock AI</strong>
      <p>状態・議題・チャットはこのタブ内だけで模擬します。通信・認証・保存・Meet接続はありません。このデモは統合試験やセキュリティ検証の代わりにはなりません。</p>
      <details><summary>模擬機能と未対応機能</summary>
        <p>操作可能: 会議開始/一時停止/再開/終了、字幕閲覧、タイムライン、議題、支援ボタン、個人/共有チャット、決定事項・ToDo、議事録表示。</p>
        <p>未対応: 複数端末同期、実会議・字幕入力、認証、同意証跡、永続保存、資料アップロード、AIサービス、本番DB、実際の権限・削除保証。</p>
      </details>
    </aside>
    <Meeting room={room} agendaSeed={['会場を決める', '参加費を決める']} displayName="合成話者A" createAdapter={createAdapter} demoMode />
  </>;
}

const view = new URLSearchParams(location.search).get('view');
createRoot(document.getElementById('root')!).render(view === 'camera' || view === 'shared' ? <DemoDisplay camera={view === 'camera'} /> : <Demo />);
