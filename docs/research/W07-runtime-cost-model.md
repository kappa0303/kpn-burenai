# W07 実装測定値による費用モデル

2026-11-28 JST。固定実装 [9fa7245](https://github.com/kappa0303/kpn-burenai/tree/9fa7245320d63a8bd3f698e3da56d2e229a005ce)、[PR #16](https://github.com/kappa0303/kpn-burenai/pull/16)、[Phase 5B計測](../testing/mvp-p5b-cost.md)。請求・実AI・実端末の観測値は未取得。金額は160円/USD、従量に15%と低側15円／高側30円の予備。税・決済差は予備内の想定。単価は[料金表](W07-official-rates.md)。商用条件、料金、添付や追加機能が変われば再計算。

## 結果

[全80条件CSV](W07-cost-matrix.csv)。3/4人 × 30/60/90/120分 × 月4/8/16/20/30回 × 同日集中/一日一回。各行に、設計改善前後の低・高側ごとにAI、DB、実行環境、通信、認証、予備、合計、読取・リクエスト・CPUを収録。合計は丸め前で計算。

| 4人120分の月回数 | 日程 | 改善後の円/月 | 現行走査を常時稼働させた円/月 |
| ---: | --- | ---: | ---: |
| 4 | 同日集中 | 78–214 | 8805–16177 |
| 4 | 日次分散 | 67–204 | 8804–16176 |
| 8 | 同日集中 | 144–346 | 9419–17698 |
| 8 | 日次分散 | 114–320 | 9413–17691 |
| 16 | 同日集中 | 277–660 | 10647–20741 |
| 16 | 日次分散 | 211–602 | 10629–20722 |
| 20 | 同日集中 | 344–884 | 11261–22263 |
| 20 | 日次分散 | 259–809 | 11237–22237 |
| 30 | 同日集中 | 511–1445 | 12796–26066 |
| 30 | 日次分散 | 383–1334 | 12758–26025 |

改善後の低側で79/80、高側で59/80が500円以内。**高側まで満たす表内最大回数**は以下のとおり。実測まで4人120分はまず月4回、上限候補は月8回。月30回は分散・低側で成立するがマージンが設定と負荷に依存する。料金例は欧州リージョン候補のNon-global単価。**国内のAI処理を採る場合にこの金額を流用できない。**

| 人数 | 30分 集中／分散 | 60分 集中／分散 | 90分 集中／分散 | 120分 集中／分散 |
| --- | --- | --- | --- | --- |
| 3 | 30／30 | 20／30 | 16／20 | 8／16 |
| 4 | 30／30 | 20／20 | 16／16 | 8／8 |

4人120分×30の改善後分散では、AI 269–486円、DB 37–226円、実行 3–366円、通信 11–56円、認証0円、予備63–200円。認証は利用者120人以下、SMSなしの公式枠内。AI高側はトークン上振れ・再試行、DBは差分・閲覧・空クエリと日次枠、実行はCPU秒と無料枠残余が主因。4人120分×月8回分散の高側は約320円、集中約346円。200円/USDを使うとそれぞれ約392円、425円（固定予備30円のまま）。

### 東京AIの感応度

3.8 Flashを全処理に使う場合の価格比較。東京の標準従量の利用可否は[AI調査](W07-ai-and-data.md)の承認事項。4人120分、改善後の低側トークン量（109,200入力／15,250出力/会議）に2027年想定Non-global $1.65/$8.25（100万トークン）を一律適用するとAIだけで約49円/回（予備前）。基盤と予備を含む月額は、月4回の分散251–537円・集中262–548円、月8回の分散482–986円・集中511–1,013円、月30回の分散1,762–3,834円・集中1,890–3,946円。高側にはW02標準量＋20%の課金試行を使う。国内AIで500円を採用基準にする場合は、まず30〜60分・月4回の合成測定で実トークンと課金方式を確かめる。前払いのProvisioned Throughputは別条件のためこの試算に使わない。AIが契約・地域条件を満たさない環境はMockを維持する。

## 読取・請求の前提

- 120分の容量試験は3人=20,506論理読/4,861書/2,976削除/2,382,456 B、4人=24,254/5,836/3,936/3,121,451 B。短時間は比例して切上げ。状態2.5秒×(3P+2)、予算5秒×4P。4人120分×30では (24,254+40,320+23,040)×30 = 2,628,420。主催者と別の取得担当の連番照会込み。基準は論理計測で、SKU係数の実証は後工程。
- [http.ts 固定#L88](https://github.com/kappa0303/kpn-burenai/blob/9fa7245320d63a8bd3f698e3da56d2e229a005ce/apps/api/src/core/http.ts#L88) の1秒走査は各ページ50件、前回カーソルを再利用し、処理中は次のtickをスキップする。台帳一覧と会議・台帳の2点読取。active時はさらに定期AIの条件確認（高側4点）、ended時は議事録処理に渡る。[minutes.ts 固定#L26](https://github.com/kappa0303/kpn-burenai/blob/9fa7245320d63a8bd3f698e3da56d2e229a005ce/apps/api/src/core/minutes.ts#L26) は完成済みでも会議・台帳・AI・議事録・予算の5キーを先に照会。1室の理想的な上側は一覧1＋2＋5=8論理読×86,400秒/保持日。低側は3読/秒相当。削除後も墓標は残り一覧から除外されない。[lifecycle.ts 固定#L135](https://github.com/kappa0303/kpn-burenai/blob/9fa7245320d63a8bd3f698e3da56d2e229a005ce/apps/api/src/core/lifecycle.ts#L135)。
- 現行シナリオは1常時稼働インスタンス、1ページに収まる近似で、空/通常の最低読取を1/秒、保持中は室ごとに低3/高8読/秒、活動中別途低3/高7読/秒を見込む。低側は既存墓標なしの下側近似、高側は既存墓標10件を別計上。重複ページや処理速度もありこの範囲は保証上限でない。墓標のみでも追加1件×3読/秒×30日×$0.038/10万は約473円/月（無料枠を消費済み、予備前）。CPUだけでも1 vCPU、30日、Tier 1無料枠満額で約6,774円（RAM含む実行費は約7,048円）。リクエスト課金のバックグラウンドタイマーを期限処理の根拠にできない。
- 同日集中は**同じ太平洋請求日**に全会議を置くストレス条件。120分30回の完全直列は当日に収まらない。並行時の負荷分散・冷起動・処理遅延は実測課題。定常30日を円環化し、開催日前後7日の保管と終了+7日削除の繰越を近似。無料枠は読取・書込・削除別に日ごとに超過を計算。アクティブ日の即時削除や保守バッチは別。
- 改善後は認可の共通読取をまとめる5秒の状態照会、予算差分を15秒ごとに1点/人、分単位の索引付きスイープとイベント駆動。字幕・ビュー・再接続・再試行を両側に費用化。終了後閲覧は低20/高120回/人。索引・空・失敗試行は追加負荷の代理値で、Query ExplainとSKUを使い独立計測する。HTTPは回線と再送、起動を含む見積。延べ請求秒は会議長と区別する。
- 単位は GiB、転送はHTTP要求あたり低1.5/高6 KiBの下り＋端末の初回資材、$0.12/GiB。Firestore保存は計測JSONの2–5倍（文書情報・索引・派生物）を検証幅。PITR/バックアップ/資料添付/外部検索は承認前につき無効の構成条件。Loggingは本文なしで低0.1/高2 GiB/月を想定しプロジェクト無料枠内。認証、ログと同様に使用量ゼロという仮定ではない。Secrets・Scheduler・Tasks・ビルドの予算枠は低$0.02/高$0.30を実行費に内包。高側のCloud Runは無料枠50%、現行常時稼働は0%。改善後も全枠消費済みなら別試算し、会議開始日程を縮小する。
- テキストのみ。添付10 MB/会議×30、4人が各1回取得なら下り約1.12 GiB、約22円（予備前）、50 MB/会議なら約5.59 GiB、約107円（同）。操作、保管、取り込み・抽出・OCR、追加トークン、復元は別。SMS、固定インフラ、最低インスタンス、TCO、既存Meet/PC/回線、有料プランも別。

## 再計算（JavaScript、実行するとCSVを標準出力）

```javascript
const p5b = {3:[20506,4861,2976,2382456],4:[24254,5836,3936,3121451]};
const over = (usage, allowance) => Math.max(0, usage - allowance);
const readRate = 0.038 / 1e5, writeRate = 0.115 / 1e5, deleteRate = 0.013 / 1e5;
function scenario(p, minutes, n, spread, improved, high) {
  const sec = minutes * 60, scale = minutes / 120;
  const [r,w,d,bytes] = p5b[p];
  const base = Math.ceil(r * scale);
  const poll = sec / 2.5 * (3*p+2) + sec/5*p*4;
  const combined = sec/5 * (3*p+2) + sec/15 * p;
  const summaryCount = Math.ceil(minutes/2), support = Math.ceil(3*minutes/60);
  const shared = Math.ceil(2*minutes/60), privateCount = p*shared;
  const aiCalls = summaryCount + support + shared + privateCount + 1;
  const tokensIn = improved && !high ? [900,2200,1900,1900,4000] : [1400,3200,2800,2800,4500];
  const tokensOut = improved && !high ? [120,300,280,280,650] : [180,450,450,450,750];
  const calls = [summaryCount,support,shared,privateCount,1];
  const ai = n * (high ? 1.2 : 1) * calls.reduce((sum,c,i) =>
    sum + c * (tokensIn[i] * (i===4 && improved ? .33 : .275) +
      tokensOut[i] * (i===4 && improved ? 2.75 : 1.65)) / 1e6, 0);
  // Peaked extras include changing captions, view cursors, reconnections, and writes from AI.
  const extra = sec * p * (high ? 2.5 : .4) + aiCalls * (high ? 45 : 15) + p*(high ? 700 : 100);
  const helpReads = improved ? (high ? 5 : 2) * sec/60 : 0;
  const workerLive = improved ? 0 : sec*(high ? 7 : 3);
  const retries = high ? 1.2 : 1.03;
  const readMeeting = Math.ceil((base+(improved ? combined : poll)+extra+helpReads+workerLive)*retries);
  const writeMeeting = Math.ceil(w*scale + aiCalls*(high?8:4)+ (high?180:40));
  const deleteMeeting = Math.ceil(d*scale +(high?500:80));
  const deleteReads = Math.ceil(deleteMeeting*(high?1.3:1.05));
  const endRead = improved ? (high?1600:350) : 86400*(high?8:3);
  const freeRead = 50000, days = 30;
  const selected = new Set(Array.from({length:n}, (_,i)=>i));
  let billsR=0,billsW=0,billsD=0, rawR=0;
  for(let day=0;day<days;day++) {
    const today = spread ? +selected.has(day) : (day===0?n:0);
    const due = spread ? +selected.has((day+23)%30) : (day===7?n:0);
    let retained=0;
    for(let since=0;since<7;since++) {
      const source = (day-since+30)%30;
      retained += spread ? +selected.has(source) : (source===0?n:0);
    }
    const idle = improved ? 1440*(high?3:1) : 86400 + (high?86400*3*10:0);
    const actorEnd = p * (high ? 120 : 20) * 4;
    const reads = idle + today*(readMeeting+actorEnd) + due*deleteReads + retained*endRead;
    rawR += reads;
    billsR += over(reads,freeRead);
    billsW += over(today*writeMeeting+due*Math.ceil(deleteMeeting/100+5),20000);
    billsD += over(due*deleteMeeting,20000);
  }
  const meanGiB = bytes*scale*n*7/days/2**30*(high?5:2);
  const db = billsR*readRate + billsW*writeRate + billsD*deleteRate + over(meanGiB,1)*.20;
  const req = n*(p*sec/(improved?5:2.5) + (improved?0:p*sec/5) + sec/10*2 + sec*p*(high?.18:.04) + aiCalls*2+p*30) + (improved?43200:0);
  const cpu = improved ? req*(high?.35:.10)+ n*aiCalls*(high?8:2) + (high?3600:600) : 30*86400;
  const mem = cpu*.5;
  const runtime = improved ?
    over(cpu,high?90000:180000)*.000024 + over(mem,high?180000:360000)*.0000025 +
      over(req,high?1e6:2e6)*.4/1e6 + (high?.30:.02) :
    over(cpu,high?0:240000)*.000018 + over(mem,high?0:450000)*.000002 + (high?.30:.02);
  const out = req*(high?6:1.5)*1024/2**30 + n*p*(high?4:1)/1024;
  const network = out*.12;
  const auth = 0;
  const subtotal=160*(ai+db+runtime+network+auth);
  const reserve=subtotal*.15+(high?30:15);
  return {ai:ai*160,db:db*160,runtime:runtime*160,network:network*160,auth,reserve,total:subtotal+reserve,rawR,req,cpu,billsR};
}
const keys=['ai','db','runtime','network','auth','reserve','total','rawR','req','cpu','billsR'];
const rows=[];
for(const p of [3,4]) for(const m of [30,60,90,120]) for(const n of [4,8,16,20,30]) for(const spread of [false,true]) {
  const scenarios = [scenario(p,m,n,spread,true,false),scenario(p,m,n,spread,true,true),
  scenario(p,m,n,spread,false,false),scenario(p,m,n,spread,false,true)];
  rows.push({p,m,n,spread,scenarios});
}
const header=['participants','minutes','meetings_per_month','pattern',...['optimized_low','optimized_high','current_low','current_high'].flatMap(t=>keys.map(k=>t+'_'+k+(['rawR','req','cpu','billsR'].includes(k)?'':'_jpy')))];
const csv=[header.join(','),...rows.map(({p,m,n,spread,scenarios})=>[p,m,n,spread?'daily_spread':'same_day',...scenarios.flatMap(x=>keys.map(k=>['rawR','req','cpu','billsR'].includes(k)?Math.round(x[k]):x[k].toFixed(2)))].join(','))].join('\n')+'\n';
if (rows.length!==80 || new Set(rows.map(r=>[r.p,r.m,r.n,r.spread].join())).size!==80) throw Error('Invalid dimensions');
for(const r of rows) {
  const [lo,hi,curLo,curHi]=r.scenarios;
  if (!(lo.total<=hi.total && curLo.total<=curHi.total && lo.total<=curLo.total)) throw Error('Inconsistent bounds');
  for(const x of r.scenarios) {
    const total=x.ai+x.db+x.runtime+x.network+x.auth+x.reserve;
    if (Math.abs(total-x.total)>1e-8 || x.billsR>x.rawR) throw Error('Invalid totals');
  }
}
if ((24254+7200/2.5*14+7200/5*16)*30!==2628420) throw Error('P5B input mismatch');

console.log(csv.trimEnd());
```
