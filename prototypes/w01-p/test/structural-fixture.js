// The structure follows the sanitized sample. All visible strings are synthetic.
(async () => {
  const assert = (value, message) => { if (!value) throw new Error(message); };
  const settle = () => new Promise(resolve => setTimeout(resolve, 0));
  const root = document.querySelector('[jsname="dsyhDe"]');
  function call(command) {
    let response;
    const target = { expectedAddress: location.href };
    const fields = command === 'start' ? { ...target, consent: true } : command === 'structure' ? target : {};
    fixtureReceive({ command, ...fields }, fixtureSender, result => { response = structuredClone(result); });
    return response;
  }

  function row(name, text) {
    const key = document.createElement('div');
    key.innerHTML = '<div><img><div><span class="NWpY1d"></span></div></div><div></div>';
    const speaker = key.querySelector('.NWpY1d');
    const body = key.lastElementChild;
    speaker.textContent = name;
    body.textContent = text;
    return { key, speaker, body };
  }

  try {
    root.innerHTML = '<div role="region"><div><div hidden>内部の操作案内</div></div>' +
      '<div hidden><div><button>非表示の操作</button></div></div><button>表示中の操作</button></div>';
    const inner = root.firstElementChild;
    const baseline = row('あなた', '開始前');
    inner.prepend(baseline.key);
    const other = document.createElement('div');
    other.textContent = '字幕外の会議チャット';
    root.after(other);
    const shape = call('structure');
    assert(shape.validation.mode === 'role-region-siblings' && shape.validation.matchedRows === 1, 'structural mode');
    assert(shape.validation.layoutCandidates.legacyRows === 0, 'no legacy markers');
    assert(shape.candidates[0].elements.some(node => node.hasNonWhitespaceDirectText), 'text signal without content');
    assert(!JSON.stringify(shape).includes('開始前'), 'sanitized diagnostic');
    assert(call('start').active, 'start new mode');

    const first = row('あなた', '明日の');
    const second = row('架空話者B', '青い資料です');
    inner.prepend(first.key, second.key);
    await settle();
    let entries = call('status').entries;
    assert(entries.length === 2 && entries[0].speakerDisplayName === 'あなた' &&
      entries[0].text === '明日の' && entries[1].speakerDisplayName === '架空話者B' &&
      entries[1].text === '青い資料です', 'multiple rows have matching speakers and text');

    first.body.firstChild.data = '明日の午前です';
    await settle();
    let revised = call('status').entries[0];
    assert(revised.eventId === entries[0].eventId && revised.revision === 2, 'same node revised');
    first.body.textContent = '明日の午前です';
    await settle();
    assert(call('status').entries[0].revision === 2, 'identical redraw ignored');

    first.speaker.textContent = '架空話者C';
    await settle();
    assert(call('status').count === 2, 'label change alone cannot reassign old text');
    first.body.textContent = '緑の資料です';
    await settle();
    entries = call('status').entries;
    assert(entries.length === 3 && entries[2].speakerDisplayName === '架空話者C' &&
      entries[2].eventId !== revised.eventId && entries[0].finalReason === 'speaker-change', 'new utterance on reuse');
    second.key.remove();
    await settle();
    assert(call('status').entries[1].finalReason === 'row-removed', 'row removal finalizes');
    inner.prepend(second.key);
    await settle();
    assert(call('status').count === 3, 'reattached node excluded');

    const hiddenRow = row('非表示の人', '非表示の発言');
    hiddenRow.key.style.display = 'none';
    inner.append(hiddenRow.key);
    await settle();
    assert(call('status').count === 3, 'CSS-hidden row excluded');

    assert(!call('stop').active, 'pause');
    const paused = row('あなた', '停止中');
    inner.prepend(paused.key);
    await settle();
    assert(call('export').count === 3, 'no capture paused');
    assert(call('start').active, 'resume');
    paused.body.textContent = '停止中の行を更新';
    inner.prepend(row('あなた', '再開後').key);
    await settle();
    assert(call('status').count === 4, 'only new row collected after resume');

    const extra = document.createElement('div');
    extra.textContent = '不明な本文候補';
    first.key.append(extra);
    await settle();
    const stopped = call('status');
    assert(!stopped.active && stopped.layoutDetail === 'structural-body-ambiguous', 'ambiguous body stops');
    const exported = JSON.stringify(call('export'));
    for (const secret of ['操作案内', '表示中の操作', '字幕外の会議チャット', '非表示の発言', '停止中', '不明な本文候補']) {
      assert(!exported.includes(secret), 'out-of-scope text excluded from exports');
    }
    const failed = call('structure');
    assert(failed.validation.mode === 'role-region-siblings' &&
      failed.validation.detail === 'structural-body-ambiguous', 'failed mode and reason reported');
    extra.remove();
    assert(call('start').active, 'manual restart');
    inner.innerHTML = '<div jsname="tgaKEf"><span class="NWpY1d">あなた</span>' +
      '<div jsname="YSxPC">切替で見えた履歴</div></div>';
    await settle();
    assert(call('status').layoutDetail === 'layout-changed' && call('status').count === 4,
      'layout switch stops before collecting history');
    assert(fixtureNetworkCalls.length === 0, 'no external communication');
    document.body.dataset.result = 'PASS';
  } catch (error) {
    document.body.dataset.result = 'FAIL';
    document.body.dataset.reason = error.message;
  }
})();
