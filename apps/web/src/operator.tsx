import { useEffect, useState } from 'react';
import { api, errorText, unavailable } from './room';

import type { BudgetSummary } from '@kpn/contracts';

const costLabels: Record<string, string> = {
  summary: '定期要約', support: '支援', 'private-chat': '個人チャット', 'shared-chat': '共有チャット', minutes: '議事録',
  legacy: '分類未設定', firestore: 'Firestore', 'cloud-run': 'Cloud Run', network: '通信', scheduled: '定期処理',
  auth: '認証', storage: '保存', deletion: '削除'
};
type Reservation = { status: string; rateVersion: string; maximum: number; actual: number | null;
  month: string; usageMonth: string | null; billingMonth: string | null; review: boolean; evidence: string | null };
type RealAi = { month: string; limit: number; held: number; estimatedSpent: number; remaining: number };
type OperatorBudget = BudgetSummary & { realAi?: RealAi; realAiMinutes?: RealAi };
type Deletion = { complete: number; queued: number; failed: number; leased: number; retry: number; credentialsDue: number; credentialsReaped: number; overdue: number; indexing: boolean; worker: string };
const yen = (micro: number) => new Intl.NumberFormat('ja-JP', {
  style: 'currency', currency: 'JPY', maximumFractionDigits: 6
}).format(micro / 1_000_000);

export function Operator({ csrf, close }: { csrf: string; close: () => void }) {
  const [report, setReport] = useState<{ budget: OperatorBudget; deletion: Deletion }>();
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
          api<OperatorBudget>('/admin/budget', options), api<Deletion>('/admin/deletion', options)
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

  const [reservationId, setReservationId] = useState('');
  const [reservation, setReservation] = useState<Reservation>();
  const [operationId, setOperationId] = useState('');
  const [evidenceRef, setEvidenceRef] = useState('');
  const [outcome, setOutcome] = useState('known');
  const [actual, setActual] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  async function reconcile(action: 'lookup' | 'settle' | 'migrate') {
    if (busy) return;
    setBusy(true);
    try {
      if (action === 'migrate') {
        const result = await api<{ complete: boolean; migrated?: number }>('/admin/budget/migrate', { csrf, body: {} });
        setNotice(result.complete ? '予算台帳の移管が完了しました。' : `現在 ${result.migrated} 件を移管しました。完了まで続けてください。`);
      } else if (action === 'lookup') {
        setReservation(undefined);
        setReservation(await api<Reservation>('/admin/budget/reservations/' + encodeURIComponent(reservationId)));
        setConfirmed(false);
      } else {
        setReservation(await api<Reservation>('/admin/budget/settle', { csrf, body: {
          id: reservationId, operationId, evidenceRef, evidenceKind: 'synthetic', outcome,
          actual: outcome === 'not-dispatched' ? null : Number(actual), confirm: confirmed
        } }));
        setNotice('照合を記録しました。');
        setConfirmed(false);
      }
    } catch (error) { setNotice(errorText(error)); }
    finally { setBusy(false); if (action !== 'lookup') setRefresh(value => value + 1); }
  }

  const budget = report?.budget;
  const deletion = report?.deletion;
  return <main className="entrance">
    <h1>運用管理</h1>
    <p>表示額は試算です。Cloud Run・Firestoreなどを含む請求額はCloud Billingで確認してください。</p>
    {budget?.realAi && <section className="section">
      <h2>通常AIの利用枠 {budget.realAi.month}</h2>
      <dl>{Object.entries({ 上限: budget.realAi.limit, 使用額の保守的な見積: budget.realAi.estimatedSpent,
        予約・未確定: budget.realAi.held, 残り: budget.realAi.remaining }).map(([label, value]) =>
        <div key={label}><dt>{label}</dt><dd>{yen(value)}</dd></div>)}</dl>
      <p>実請求とは一致しない場合があります。未確定分は確認されるまで枠に残ります。</p>
    </section>}
    {budget?.realAiMinutes && <section className="section">
      <h2>議事録AIの予約枠 {budget.realAiMinutes.month}</h2>
      <dl>{Object.entries({ 上限: budget.realAiMinutes.limit, 使用額の保守的な見積: budget.realAiMinutes.estimatedSpent,
        予約・未確定: budget.realAiMinutes.held, 残り: budget.realAiMinutes.remaining }).map(([label, value]) =>
        <div key={label}><dt>{label}</dt><dd>{yen(value)}</dd></div>)}</dl>
    </section>}
    {budget && !budget.realAi && <section className="section">
      <h2>既存台帳の利用状況 {budget.month}</h2>
      {budget.migrating ? <>
        <p>旧台帳の移管が必要です。新規AI処理を停止しています。</p>
        <button disabled={busy} onClick={() => void reconcile('migrate')}>旧台帳を100件ずつ移管</button>
      </> : <>
        <dl>
          {Object.entries({ 月額目標: budget.target, '請求月の確定消費（合成・移管）': budget.actual,
            '旧台帳からの移管分（上記の内数）': budget.historicalActual, '利用月の確定消費（合成・移管）': budget.usageActual,
            予約済み: budget.reserved, 未確定債務: budget.pending, '月跨ぎ債務（予約・未確定の内数）': budget.carryover,
            'インフラ費用見積': budget.infrastructureEstimate, 議事録留保: budget.earmarked,
            未計測費用の予備: budget.contingency, '削除・安全停止の原資': budget.safetyFund,
            '通常AIの利用可能残額': budget.remaining, '議事録を含む利用可能残額': budget.minutesRemaining }).map(([label, value]) =>
            <div key={label}><dt>{label}</dt><dd>{yen(value)}</dd></div>)}
        </dl>
        <p>警告ライン {yen(budget.warningAt)} ／ 受付上限 {yen(budget.ceiling)}</p>
        <p>{budget.warning ? '予算警告あり' : '予算警告なし'}</p>
        <p>通常AI {budget.stopped ? '停止中' : '受付中'} ／ 議事録AI {budget.minutesStopped ? '停止中' : '受付可能'}</p>
        <p>要照合 {budget.reconciliationCount} 件（未確認の超過 {budget.overrunCount} 件）</p>
        <p>単価版 {budget.settings.rateVersion} ／ 見積条件 {budget.settings.estimateVersion} ／ 設定版 {budget.settings.version}</p>
        <h3>機能別の確定費用（合成・移管）</h3>
        <dl>{Object.entries(costLabels).filter(([key]) => key in budget.counts || key in budget.featureCosts)
          .map(([key, label]) => <div key={key}><dt>{label}</dt>
            <dd>{yen(budget.featureCosts[key as keyof BudgetSummary['featureCosts']] ?? 0)}</dd></div>)}
          <div><dt>AI入力</dt><dd>{yen(budget.aiInput)}</dd></div>
          <div><dt>AI出力</dt><dd>{yen(budget.aiOutput)}</dd></div>
          <div><dt>入出力の配分が不明なAI費用</dt><dd>{yen(budget.aiUnallocated)}</dd></div>
        </dl>
        <h3>インフラ費用の見積内訳</h3>
        <dl>{Object.entries(budget.settings.infrastructure).map(([key, value]) =>
          <div key={key}><dt>{costLabels[key]}</dt><dd>{yen(value)}</dd></div>)}</dl>
        <h3>予約の照合</h3>
        <form className="flow" onSubmit={event => { event.preventDefault(); void reconcile('lookup'); }}>
          <label>対象予約ID<input required pattern="[A-Za-z0-9_\-]{1,128}" value={reservationId}
            onChange={event => { setReservationId(event.target.value); setReservation(undefined); }} /></label>
          <button disabled={busy}>予約を確認</button>
        </form>
        {reservation && <>
          <p>{reservation.status} ／ 予約 {yen(reservation.maximum)} ／ 実績 {reservation.actual === null ? '未確定' : yen(reservation.actual)}</p>
          <p>予約月 {reservation.month} ／ 利用月 {reservation.usageMonth ?? '不明'} ／ 請求月 {reservation.billingMonth ?? '不明'}</p>
          <p>単価版 {reservation.rateVersion} ／ 証跡 {reservation.evidence ?? '未登録'}{reservation.review && ' ／ 超過の要照合'}</p>
          <form className="flow" onSubmit={event => { event.preventDefault(); void reconcile('settle'); }}>
            <label>操作<select value={outcome} onChange={event => setOutcome(event.target.value)}>
              <option value="known">実績・請求月を精算</option>
              <option value="not-dispatched">未送信の証跡で解放</option>
              <option value="acknowledge">超過を確認</option>
            </select></label>
            <label>操作ID<input required pattern="[A-Za-z0-9_\-]{1,128}" value={operationId}
              onChange={event => setOperationId(event.target.value)} /></label>
            <label>登録済みの合成証跡ID<input required pattern="[A-Za-z0-9_\-]{1,128}" value={evidenceRef}
              onChange={event => setEvidenceRef(event.target.value)} /></label>
            {outcome !== 'not-dispatched' && <label>精算額（マイクロ円）<input required type="number" min="0"
              step="1" value={actual} onChange={event => setActual(event.target.value)} /></label>}
            <label><input type="checkbox" required checked={confirmed}
              onChange={event => setConfirmed(event.target.checked)} /> 対象・金額・合成証跡を確認しました</label>
            <button disabled={busy}>照合を記録</button>
          </form>
        </>}
      </>}
    </section>}
    {deletion && <section className="section">
      <h2>削除と稼働状況</h2>
      <p>合成環境 · 通常稼働 · 削除ワーカー {deletion.worker === 'enabled' ? '有効' : '利用不可'}</p>
      <dl>
        {Object.entries({ '削除完了・墓標残存': deletion.complete, '削除期限到達・要求済み': deletion.queued,
          '失敗履歴あり': deletion.failed, '再試行待ち': deletion.retry, '処理リース保有': deletion.leased,
          '回収待ちの主催者・運用者資格': deletion.credentialsDue, '資格回収済み（現プロセス）': deletion.credentialsReaped }).map(([label, value]) =>
          <div key={label}><dt>{label}</dt><dd>{value} 件</dd></div>)}
      </dl>
      {deletion.indexing && <p>旧レコードの索引作成中です。集計に未反映のデータがあります。</p>}
      {deletion.queued > 0 && <p role="alert">削除期限到達または削除要求済みで未完了の対象が {deletion.queued} 件あります。処理状況を確認してください。</p>}
      {deletion.overdue > 0 && <p role="alert">削除期限を1日以上過ぎた対象が {deletion.overdue} 件あります。</p>}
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
