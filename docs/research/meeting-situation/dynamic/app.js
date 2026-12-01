'use strict';
const $ = id => document.getElementById(id);
const titles = ['Meet仮想カメラ','共有Web','個人アシスタント','主催者・進行役','終了前の確認','終了後レポート'];
let scenarioIndex = 0, stepIndex = 0, activeView = 0, playing = false, timer = null, comparison = false;
const scenario = () => window.SCENARIOS[scenarioIndex];
const state = () => scenario().steps[stepIndex];
const node = (tag, text, className) => { const n = document.createElement(tag); if (text != null) n.textContent = text; if (className) n.className = className; return n; };
function add(parent,tag,text,className){const n=node(tag,text,className);parent.append(n);return n;}
function list(parent, label, values) { add(parent,'h4',label); const ul=add(parent,'ul'); (values.length ? values : ['未把握']).forEach(v=>add(ul,'li',v)); }
function field(parent,label,value){add(parent,'h4',label);add(parent,'p',value);}
function screen(i,s) {
 const box=node('article',null,'screen');box.dataset.view=titles[i];add(box,'h3',titles[i]);
 if(i===0){
   const shell=add(box,'div',null,'camera-shell'); const size=$('tile').value; shell.style.setProperty('--width',size==='full'?'720px':`${size}px`);
   const board=add(shell,'div',null,'camera-board');board.style.setProperty('--ratio',$('ratio').value==='4:3'?'4 / 3':'16 / 9');
   add(board,'div','いま話していること','camera-label');add(board,'div',s.focus,'camera-title');add(board,'div',s.summary,'camera-summary');add(board,'div',`会議全体　${s.overall}`,'camera-bottom');
   add(box,'p','タイルは会議状況の入口。詳細・根拠は共有Webで確認する想定。','subtle');
 } else if(i===1){
   add(box,'span',s.kind,'tag');field(box,'現在の話題',`${s.focus}：${s.summary}`);field(box,'会議全体',s.overall);list(box,'論点・議題',s.issues);field(box,'決定',s.decisions);field(box,'対応',s.actions);field(box,'入力状況',s.quality);
 } else if(i===2){
   add(box,'p','あなた向けの確認・質問の入口','screenlead');field(box,'現在の話題',s.focus);field(box,'会議全体',s.overall);field(box,'根拠となる模擬字幕',s.caption);add(box,'p','個人の質問・回答は他画面に共有しない設計。ここではチャットの送信は行いません。','subtle');
 } else if(i===3){
   add(box,'span','必要なときだけ確認・修正','tag');field(box,'会議の状況',s.overall);field(box,'推定・入力状況',s.quality);list(box,'確認できる論点',s.issues);field(box,'決定の状態',s.decisions);add(box,'p','誤認識や根拠を確認し、必要時に訂正する想定。操作は評価用の表示例です。','subtle');
 } else if(i===4){
   add(box,'span','この時点で終了する仮定','tag warn');list(box,'残っている内容・確認候補',s.issues.filter(x=>!x.includes('解決済み')));field(box,'決定・決定候補',s.decisions);field(box,'対応と担当・期限',s.actions);field(box,'情報の不足',s.quality);add(box,'p','未把握と該当なしを分けます。確認は会議中に繰り返し要求しません。','subtle');
 } else {
   add(box,'span','この時点で終了した場合の例','tag');field(box,'会議状況',s.overall);field(box,'アジェンダ',scenario().agenda);list(box,'論点の経過',s.issues);field(box,'決定と変更履歴',s.decisions);field(box,'対応事項',s.actions);field(box,'根拠・欠損',s.quality+' / '+s.caption);add(box,'p','経過と不確実性を残す案。確定議事録の自動生成を示すものではありません。','subtle');
 }
 return box;
}
function render(){
 const s=state();$('step').textContent=`${stepIndex+1} / ${scenario().steps.length}`;$('prev').disabled=stepIndex===0;$('next').disabled=stepIndex===scenario().steps.length-1;$('play').textContent=playing?'❚❚ 一時停止':'▶ 自動再生';$('captionStatus').textContent=s.quality;
 $('captions').replaceChildren(...scenario().steps.slice(0,stepIndex+1).map(x=>node('li',x.caption)));
 const dl=$('aiState');dl.replaceChildren();for(const [k,v] of [['性質',s.kind],['現在の話題',s.focus],['会議全体',s.overall],['アジェンダ',scenario().agenda],['入力の状態',s.quality]]){add(dl,'dt',k);add(dl,'dd',v);}
 const tabs=$('tabs');tabs.replaceChildren();titles.forEach((title,i)=>{const b=add(tabs,'button',title);b.type='button';b.setAttribute('aria-pressed',String(!comparison&&i===activeView));b.addEventListener('click',()=>{activeView=i;comparison=false;render();});});
 $('compare').setAttribute('aria-pressed',String(comparison));$('compare').textContent=comparison?'比較を閉じる':'6画面を比較';$('cameraOptions').hidden=!(comparison||activeView===0);
 const screens=$('screens');screens.className=comparison?'screens compare':'screens';screens.replaceChildren(...(comparison?titles.map((_,i)=>screen(i,s)):[screen(activeView,s)]));
}
function stop(){playing=false;if(timer!==null)clearInterval(timer);timer=null;}
function start(){stop();if(stepIndex===scenario().steps.length-1)stepIndex=0;playing=true;timer=setInterval(()=>{if(stepIndex<scenario().steps.length-1)stepIndex++;if(stepIndex===scenario().steps.length-1)stop();render();},8000/Number($('speed').value));}
window.SCENARIOS.forEach((s,i)=>{const o=node('option',s.name);o.value=i;$('scenario').append(o);});
$('scenario').addEventListener('change',e=>{stop();scenarioIndex=Number(e.target.value);stepIndex=0;render();});
$('play').addEventListener('click',()=>{if(playing)stop();else start();render();});
$('prev').addEventListener('click',()=>{stop();stepIndex=Math.max(0,stepIndex-1);render();});
$('next').addEventListener('click',()=>{stop();stepIndex=Math.min(scenario().steps.length-1,stepIndex+1);render();});
$('reset').addEventListener('click',()=>{stop();stepIndex=0;render();});
$('speed').addEventListener('change',()=>{if(playing)start();render();});
$('compare').addEventListener('click',()=>{comparison=!comparison;render();});
$('ratio').addEventListener('change',render);$('tile').addEventListener('change',render);render();
