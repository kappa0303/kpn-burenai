import { useEffect, useState } from 'react';
import { api, errorText, unavailable } from './room';

type Budget = {
  month: string; actual: number; reserved: number; pending: number; remaining: number; earmarked: number;
  warning: boolean; stopped: boolean; counts: Record<string, number>; target: number
};
type Deletion = { complete: number; queued: number; failed: number; leased: number; worker: string };
const yen = (micro: number) => new Intl.NumberFormat('ja-JP', {
  style: 'currency', currency: 'JPY', maximumFractionDigits: 2
}).format(micro / 1_000_000);

export function Operator({ csrf, close }: { csrf: string; close: () => void }) {
  const [report, setReport] = useState<{ budget: Budget; deletion: Deletion }>();
  const [notice, setNotice] = useState('');
  const [roomId, setRoomId] = useState('');
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function load() {
      const options = { signal: controller.signal };
      try {
        const [budget, deletion] = await Promise.all([
          api<Budget>('/admin/budget', options), api<Deletion>('/admin/deletion', options)
        ]);
        if (!controller.signal.aborted) setReport({ budget, deletion });
      } catch (error) {
        if (controller.signal.aborted) return;
        setReport(undefined);
        setNotice(errorText(error));
        if (unavailable(error)) { close(); return; }
      }
      if (!controller.signal.aborted) timer = setTimeout(load, 10000);
    }
    void load();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [refresh, close]);

  async function act(action: 'retry' | 'logout') {
    if (busy) return;
    setBusy(true);
    try {
      await api(action === 'logout' ? '/auth/logout' : '/admin/deletion/' + encodeURIComponent(roomId), { csrf, body: {} });
      if (action === 'logout') return close();
      setNotice('削除結果を確認しました。');
    } catch (error) { setNotice(errorText(error)); }
    finally { setBusy(false); setRefresh(value => value + 1); }
  }

  const budget = report?.budget;
  const deletion = report?.deletion;
  return <main className="entrance">
    <h1>運用管理</h1>
    <p>合成利用量による試算です。実際のクラウド請求額は含みません。</p>
    {budget && <section className="section">
      <h2>予算とAI利用状況 {budget.month}</h2>
      <dl>
        {Object.entries({ 月額目標: budget.target, 予約済み: budget.reserved, 精算済み: budget.actual,
          未確定利用額: budget.pending, 推定残額: budget.remaining, 議事録予約枠: budget.earmarked }).map(([label, value]) =>
          <div key={label}><dt>{label}</dt><dd>{yen(value)}</dd></div>)}
      </dl>
      <p>{budget.warning ? '予算警告（400円以上）' : '予算警告なし'}</p>
      <p>{budget.stopped ? '新規の通常AI処理を停止中' : '新規の通常AI処理を受付中'}</p>
      <p>AI処理予約 {Object.values(budget.counts).reduce((sum, count) => sum + count, 0)} 件</p>
      <dl>{Object.entries(budget.counts).map(([feature, count]) =>
        <div key={feature}><dt>{feature}</dt><dd>{count} 件</dd></div>)}</dl>
    </section>}
    {deletion && <section className="section">
      <h2>削除と稼働状況</h2>
      <p>API応答あり · 削除ワーカー {deletion.worker === 'enabled' ? '有効' : '利用不可'}</p>
      <dl>
        {Object.entries({ 完了: deletion.complete, 待機中: deletion.queued,
          '失敗・再試行待ち': deletion.failed, '処理リース保有': deletion.leased }).map(([label, value]) =>
          <div key={label}><dt>{label}</dt><dd>{value} 件</dd></div>)}
      </dl>
      <form className="flow" onSubmit={event => { event.preventDefault(); void act('retry'); }}>
        <label>期限到達または削除要求済みの会議ID<input required pattern="[A-Za-z0-9_\\-]{1,128}"
          value={roomId} onChange={event => setRoomId(event.target.value)} /></label>
        <button disabled={busy}>削除を再試行</button>
      </form>
    </section>}
    <p role="status">{notice}</p>
    <button disabled={busy} onClick={() => void act('logout')}>ログアウト</button>
  </main>;
}
