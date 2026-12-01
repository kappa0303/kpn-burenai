import { useEffect, useState } from 'react';
import type { Summary, Status } from './room';
import type { useRoom } from './use-room';

export const stateLabels = {
  prepared: '準備中', active: '会議中', paused: '一時停止中', ended: '終了', quarantined: '隔離・利用不可'
};

export function Confirmation({ title, children, confirm, cancel, disabled }: {
  title: string; children?: React.ReactNode; confirm: () => void; cancel: () => void; disabled?: boolean;
}) {
  return <fieldset className="confirmation">
    <legend>{title}</legend>
    {children}
    <div className="actions"><button type="button" onClick={cancel}>戻る</button>
      <button type="button" className="primary" disabled={disabled} onClick={confirm}>確認して実行</button></div>
  </fieldset>;
}

function CaptureControls({ room, status, summary }: {
  room: ReturnType<typeof useRoom>; status: Exclude<Status, { participation: 'waiting' }>; summary: Summary;
}) {
  const [key, setKey] = useState('');
  const [pair, setPair] = useState<{ code: string; generation: number; consentVersion: number }>();
  const [issuing, setIssuing] = useState(false);
  const host = status.participation === 'host';
  const capture = status.captureStatus;
  useEffect(() => {
    if (!pair) return;
    const timer = setTimeout(() => setPair(undefined), 55_000);
    return () => clearTimeout(timer);
  }, [pair]);
  return <section className="flow">
    <h3>字幕取得の接続</h3>
    <p>会議 ID <code>{summary.roomId}</code> ・ 取得世代 {summary.generation} ・ 同意版 {summary.consentVersion}</p>
    <p role="status">{room.connection !== 'online' ? '接続状態を確認できません' : summary.capturing ? '取得リース有効' :
      summary.state !== 'active' || capture?.claimed ? '停止中・再ペアリングには会議を再開して新世代を発行' : '接続待ち'}</p>
    {capture?.leaseUntil && <p>リース期限 {new Date(capture.leaseUntil).toLocaleTimeString('ja-JP')}</p>}
    <p>サーバー保存済みの最大連番 {capture?.lastReceiptSeq ?? '未受理'}。ACK受領時刻は拡張画面で確認できます。</p>
    {host && summary.state === 'active' && !capture?.claimed && <form className="flow" onSubmit={async event => {
      event.preventDefault();
      setIssuing(true);
      setPair(undefined);
      try { setPair(await room.pair(key.trim())); }
      finally { setIssuing(false); }
    }}>
      <label>指定担当者の公開鍵<input value={key} maxLength={59} onChange={event => setKey(event.target.value)} /></label>
      <button disabled={issuing || room.busy || room.connection !== 'online' || !status.capturerId ||
        !/^[A-Za-z0-9_-]{59}$/.test(key)}>ペアコードを発行</button>
      {pair?.generation === summary.generation && pair.consentVersion === summary.consentVersion &&
        room.connection === 'online' && <label>指定担当者に渡すペアコード<input readOnly value={pair.code} /></label>}
    </form>}
    {!host && <p>取得停止は拡張画面で操作し、主催者に会議の一時停止を依頼してください。</p>}
  </section>;
}

export function RoomControls({ room, status, summary, readOnly = false }: {
  room: ReturnType<typeof useRoom>; status: Exclude<Status, { participation: 'waiting' }>; summary: Summary; readOnly?: boolean;
}) {
  const [explain, setExplain] = useState(false);
  const [confirm, setConfirm] = useState<'end' | 'delete'>();
  const [sharing, setSharing] = useState('');
  const [title, setTitle] = useState(summary.title);
  const [designation, setDesignation] = useState('');
  const host = status.participation === 'host';
  const afterMeeting = summary.state === 'ended';
  const disabled = room.busy || room.connection !== 'online';
  const inviteUrl = new URL('/', window.location.origin);
  inviteUrl.searchParams.set('room', summary.roomId);
  const showExplain = !summary.explained && status.captureStatus?.designated === true;
  async function copy(text: string) {
    try { await navigator.clipboard.writeText(text); setSharing('コピーしました。'); }
    catch { setSharing('コピーできません。表示された情報を選択してください。'); }
  }
  async function share() {
    try { await navigator.share({ url: inviteUrl.href }); }
    catch { setSharing('共有を完了できませんでした。リンクをコピーできます。'); }
  }
  return <details className="section controls" open={summary.state === 'prepared' || summary.state === 'paused' ? true : undefined}>
    <summary>{host ? '主催者操作・同意' : '本人の同意・退出'}</summary>
    {!afterMeeting && <>
      <p>Meet参加者全員に字幕取得、Googleの有料Gemini APIへの字幕・質問の送信、終了後の議事録作成を説明し同意を確認してください。本システムが管理する共有データと派生データは終了後最大7日で削除します。Googleは安全対策や法的対応のため入力・回答を一定期間記録し、国外で処理・保存する場合があります。事業者内部の記録はGoogleの規約に従います。利用者は18歳以上である必要があります。個人チャットは他の参加者に共有されません。Meetへの入退室は自動検知されません。</p>
      <ul className="plain">
        <li>本人の同意{"　"}{summary.myConsent ? '同意済み' : '同意が必要'}</li>
        <li>全員の同意{"　"}{summary.allConsented ? '確認済み' : '確認待ち'}</li>
        <li>担当者による説明確認{"　"}{summary.explained ? '確認済み' : '確認待ち'}</li>
        <li>開始・再開の条件{"　"}{summary.allConsented && summary.explained ? '同意・説明の条件を確認済み' : '同意・説明の確認が必要'}</li>
      </ul>
      <button type="button" disabled={disabled} onClick={() => void room.act('consent', {
        version: summary.consentVersion, accept: !summary.myConsent
      })}>{summary.myConsent ? '同意を撤回する' : '本人として同意する'}</button>
      {showExplain && <div className="flow">
        <label className="check"><input type="checkbox" checked={explain} onChange={event => setExplain(event.target.checked)} />
          字幕取得担当者として、全員に説明し同意を確認しました</label>
        <button type="button" disabled={disabled || !explain} onClick={() => {
          setExplain(false);
          void room.act('explain', { version: summary.consentVersion, confirmed: true });
        }}>担当者の確認を登録</button>
      </div>}
    </>}
    {afterMeeting && summary.myConsent && <button type="button" disabled={disabled} onClick={() =>
      void room.act('consent', { version: summary.consentVersion, accept: false })}>議事録AIへの同意を撤回する</button>}
    {status.captureStatus && !afterMeeting && <CaptureControls
      key={`${summary.roomId}:${summary.generation}:${summary.consentVersion}:${summary.state}:${status.captureStatus.claimed}`}
      room={room} status={status} summary={summary} />}
    {host ? <>
      {!afterMeeting && <>
        <h3>招待</h3>
        <label>招待リンク<input readOnly value={inviteUrl.href} /></label>
        <div className="actions">
          <button type="button" onClick={() => void copy(inviteUrl.href)}>リンクをコピー</button>
          {typeof navigator.share === 'function' && <button type="button" onClick={() => void share()}>リンクを共有</button>}
        </div>
        <p>参加コードは別のメッセージで送ってください。</p>
        {room.invite ? <><label>参加コード<input readOnly value={room.invite} /></label>
          <button type="button" onClick={() => void copy(room.invite ?? '')}>コードをコピー</button></> :
          <p>コードを表示するには再発行してください。</p>}
        <button type="button" disabled={disabled} onClick={() => void room.act('invite')}>参加コードを再発行</button>
        <small className="block">再発行すると以前のコードは失効します。</small>
        <span role="status">{sharing}</span>
        <h3>参加者管理</h3>
        <p>表示名だけで判断せず、別の手段で本人を確認してください。</p>
        <ul className="list">
          {status.members.filter(member => member.status !== 'revoked').map((member, index) => <li key={member.id}>
            <strong>{member.name} <small>（受付 {index + 1}）</small></strong>
            <p>{member.status === 'waiting' ? '承認待ち' : member.consentConfirmed ? '承認済み・同意済み' : '承認済み・同意待ち'}</p>
            <div className="actions">
              {member.status === 'waiting' && <button type="button" disabled={disabled}
                onClick={() => void room.act('approve', { memberId: member.id })}>承認</button>}
              <button type="button" disabled={disabled} onClick={() => void room.act('revoke', { memberId: member.id })}>
                {member.status === 'waiting' ? '拒否' : '参加資格を取り消す'}</button>
            </div>
          </li>)}
        </ul>
        {status.members.every(member => member.status === 'revoked') && <p>待機者・参加者はいません。</p>}
        <h3>字幕取得担当者</h3>
        <p>現在の担当者{"　"}{status.members.find(member => member.id === status.capturerId)?.name ??
          (status.capturerId ? '主催者本人' : '未指定')}</p>
        <label>担当者を選ぶ<select value={designation} onChange={event => setDesignation(event.target.value)}>
          <option value="">主催者本人</option>
          {status.members.filter(member => member.status === 'approved').map(member =>
            <option key={member.id} value={member.id}>{member.name}</option>)}
        </select></label>
        <button type="button" disabled={disabled} onClick={() => void room.act('designate', { memberId: designation || null })}>担当者を指定</button>
        <form className="flow" onSubmit={event => { event.preventDefault(); void room.act('settings', { title: title.trim() }); }}>
          <label>会議名<input value={title} required maxLength={170} readOnly={readOnly} onChange={event => setTitle(event.target.value)} /></label>
          <button disabled={disabled || !title.trim()}>会議名を更新</button>
        </form>
        <div className="actions">
          {summary.state !== 'active' && <button type="button" className="primary"
            disabled={disabled || !summary.allConsented || !summary.explained || !status.capturerId}
            onClick={() => void room.act('state', { action: summary.state === 'prepared' ? 'start' : 'resume' })}>
            {summary.state === 'prepared' ? '会議を開始' : '会議を再開'}</button>}
          {summary.state === 'active' && <button type="button" disabled={disabled}
            onClick={() => void room.act('state', { action: 'pause' })}>一時停止</button>}
          <button type="button" disabled={disabled} onClick={() => setConfirm('end')}>会議を終了</button>
        </div>
      </>}
      {afterMeeting && <button type="button" disabled={disabled} onClick={() => setConfirm('delete')}>データの削除を要求</button>}
      {confirm && <Confirmation title={confirm === 'end' ? '会議を終了しますか？' : 'データの削除を要求しますか？'}
        disabled={disabled} cancel={() => setConfirm(undefined)} confirm={() => {
          const action = confirm;
          setConfirm(undefined);
          void (action === 'end' ? room.act('state', { action }) : room.act('delete'));
        }}>
        <p>{confirm === 'end' ? '字幕取得と会議中のAI処理を停止します。' : '会議の共有データへのアクセスを停止します。'}</p>
      </Confirmation>}
      <button type="button" disabled={disabled} onClick={() => void room.act('logout')}>ログアウト</button>
    </> : <button type="button" disabled={disabled} onClick={() => void room.act('leave')}>この会議から退出</button>}
  </details>;
}
