// 人手で用意した評価用のスナップショット。発言からの自動推論ではない。
window.SCENARIOS = [
 {name:'1 定例会議・アジェンダあり', agenda:'予算・日程', steps:[
 {caption:'会議開始。字幕を待っています。',focus:'未把握',summary:'まだ会議内容を把握できていません。',overall:'未把握',issues:[],decisions:'未把握',actions:'未把握',quality:'字幕待ち',kind:'準備'},
 {caption:'A「今日は予算と日程の順で」 B「予算案は10万円です」',focus:'予算',summary:'10万円が予算案として挙がりました。',overall:'予算を検討中。日程は未着手。',issues:['予算：10万円を検討中','日程：未着手'],decisions:'確認済みの決定はまだありません',actions:'未把握',quality:'通常',kind:'検討'},
 {caption:'C「10万円で進めましょう」 A「はい、それで決定」 （進行役が確認済み）',focus:'予算',summary:'予算10万円を決定しました。',overall:'予算は決定。日程は未着手。',issues:['予算：解決済み','日程：未着手'],decisions:'予算10万円（確認済み）',actions:'未把握',quality:'通常',kind:'決定'},
 {caption:'B「日程は見積後に」 A「来週に回します」',focus:'日程',summary:'日程は見積を待ち、来週に持ち越す予定。',overall:'予算決定、日程は保留候補。',issues:['予算：解決済み','日程：見積待ち・保留候補'],decisions:'予算10万円（確認済み）',actions:'見積の担当・期限は未把握',quality:'通常',kind:'保留'}]},
 {name:'2 アジェンダなしの企画相談',agenda:'事前アジェンダなし',steps:[
 {caption:'A「何から話せばいいかな」',focus:'未把握',summary:'会議の目的や話題を確認中。',overall:'会議全体の状況は未把握。',issues:[],decisions:'未把握',actions:'未把握',quality:'通常',kind:'情報共有'},
 {caption:'B「参加者をどう集める？」',focus:'参加者の集め方',summary:'集客方法について相談しています。',overall:'集客方法は未解決。',issues:['集客方法：検討中'],decisions:'確認済みの決定はまだありません',actions:'未把握',quality:'通常',kind:'相談'},
 {caption:'C「SNSかな」 D「既存会員への案内も」 A「口コミやポスターもありそう」',focus:'集客のアイデア',summary:'SNS・会員案内・口コミ・ポスターが候補です。',overall:'複数案を整理中。採用案は未定。',issues:['集客方法：複数案を比較中'],decisions:'確認済みの決定はまだありません',actions:'未把握',quality:'通常',kind:'アイデア出し'},
 {caption:'B「費用は誰が調べる？」 C「私、時期はまだ」',focus:'集客費用の確認',summary:'Cが費用を調べる予定。期限は未定。',overall:'集客方法は未解決。費用確認が必要。',issues:['集客方法：複数案を比較中','費用確認：担当C・期限未定'],decisions:'確認済みの決定はまだありません',actions:'費用調査：C・期限未定（要確認）',quality:'通常',kind:'作業調整'}]},
 {name:'3 論点を行き来する会議',agenda:'事前アジェンダなし',steps:[
 {caption:'A「会場は青か白」 B「白は広い」',focus:'会場の選択',summary:'青と白の会場を比較中。',overall:'会場は未解決。',issues:['会場：青・白を比較中'],decisions:'確認済みの決定はまだありません',actions:'未把握',quality:'通常',kind:'検討'},
 {caption:'C「その前に参加費は？」 A「会場費次第」',focus:'参加費',summary:'参加費は会場費に左右される見込み。',overall:'会場・参加費はいずれも未解決。',issues:['会場：青・白を比較中','参加費：会場費次第'],decisions:'確認済みの決定はまだありません',actions:'未把握',quality:'通常',kind:'検討'},
 {caption:'B「さっきの会場だけど白は金曜空いてない」',focus:'会場の選択（再び）',summary:'白は金曜に空きがありません。',overall:'会場に戻って検討。参加費も未解決。',issues:['会場：白は金曜に空きなし','参加費：会場費次第'],decisions:'確認済みの決定はまだありません',actions:'未把握',quality:'通常',kind:'再移行'}]},
 {name:'4 保留が多い会議',agenda:'日時・予算の相談',steps:[
 {caption:'A「日時、予算もまだ決まらないね」 B「両方確認が必要」',focus:'日時と予算',summary:'日時と予算について確認が必要。',overall:'日時・予算は別々に未解決。',issues:['日時：未解決','予算：未解決'],decisions:'確認済みの決定はまだありません',actions:'未把握',quality:'通常',kind:'相談'},
 {caption:'C「日時は会場の返事待ち」 D「予算は見積後にしよう」',focus:'保留条件',summary:'日時は会場回答待ち、予算は見積待ち。',overall:'2件の保留候補。条件は別々。',issues:['日時：会場回答待ち・保留候補','予算：見積待ち・保留候補'],decisions:'確認済みの決定はまだありません',actions:'確認作業：担当・期限未定',quality:'通常',kind:'保留'},
 {caption:'A「ではまた。担当は決めてない」',focus:'持ち越し',summary:'日時と予算の両方が残っています。',overall:'2件が保留候補。担当・期限は未定。',issues:['日時：会場回答待ち','予算：見積待ち'],decisions:'確認済みの決定はまだありません',actions:'確認作業：担当・期限未定',quality:'通常',kind:'終了前'}]},
 {name:'5 決定の再検討と誤認識',agenda:'会場の相談',steps:[
 {caption:'A「会場は白で」 B・C「了解」 （進行役が確認済み）',focus:'会場の選択',summary:'白の会場を決定しました。',overall:'会場は白と確認済み。',issues:['会場：解決済み'],decisions:'白の会場（確認済み・旧決定）',actions:'未把握',quality:'通常',kind:'決定'},
 {caption:'C「白、使えなくなった。決め直しません？」',focus:'会場の再検討',summary:'白が使えず、決め直しを提案。',overall:'旧決定を保持し、変更を検討中。',issues:['会場：再開候補'],decisions:'白の会場（旧決定・変更要確認）',actions:'未把握',quality:'通常',kind:'再検討'},
 {caption:'B「青ならどう」 A「まだ空きを調べてない」',focus:'会場の再検討',summary:'青は候補。空きは未確認。',overall:'会場の再決定は未確認。',issues:['会場：青は候補・空き未確認'],decisions:'白の会場（旧決定・変更要確認）',actions:'青の空き確認：担当・期限未定',quality:'誤認識を注入：青を決定と誤推定。確認前のため公開上は候補',kind:'誤認識'},
 {caption:'A「青はまだ決定じゃないです」',focus:'会場の再検討',summary:'青は提案であり、決定ではありません。',overall:'会場は引き続き未解決。',issues:['会場：青は候補・空き未確認'],decisions:'白の会場（旧決定・変更要確認）',actions:'青の空き確認：担当・期限未定',quality:'誤認識を訂正済み（評価用の想定）',kind:'訂正'}]},
 {name:'6 雑談・字幕欠損・遅延',agenda:'事前アジェンダなし',steps:[
 {caption:'A「会場費を確認しよう」 B「そういえば昨日の試合見た？」',focus:'会場費',summary:'会場費を確認中。雑談は論点に追加しません。',overall:'会場費は未解決。',issues:['会場費：未解決'],decisions:'確認済みの決定はまだありません',actions:'未把握',quality:'通常',kind:'情報共有'},
 {caption:'C「えっと、[字幕欠損]、じゃあそれで」 D「何の金額？」',focus:'確認待ち',summary:'字幕が欠けているため、結論を判断できません。',overall:'会場費は未解決のまま。',issues:['会場費：未解決・字幕欠損あり'],decisions:'欠損のため未把握',actions:'未把握',quality:'字幕欠損・AI処理遅延：新しい発言は未反映',kind:'欠損'},
 {caption:'A「すみません、費用は次回。資料を持ってきます」',focus:'会場費の持ち越し',summary:'費用は次回へ。Aが資料を持参する予定。',overall:'会場費は保留候補。期限は未定。',issues:['会場費：次回へ持ち越し候補'],decisions:'欠損範囲は未把握',actions:'資料持参：A・期限未定（要確認）',quality:'遅延解消。欠損部分は未把握のまま',kind:'保留'}]}
];
