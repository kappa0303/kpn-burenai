// Runs against a synthetic Meet page with a simulated extension messaging boundary.
(async () => {
  const assert = (value, message) => {
    if (!value) throw new Error(message);
  };
  const nextTask = () => new Promise(resolve => setTimeout(resolve, 10));
  const root = document.querySelector('[jsname="dsyhDe"]');
  const addRow = (text, name = '話者A') => {
    const row = document.createElement('div');
    row.setAttribute('jsname', 'tgaKEf');
    const label = document.createElement('span');
    label.className = 'NWpY1d';
    label.textContent = name;
    const body = document.createElement('div');
    body.setAttribute('jsname', 'YSxPC');
    body.textContent = text;
    row.append(label, body);
    root.append(row);
    return body;
  };
  const call = (command, fields = {}, sender = fixtureSender) => {
    let result;
    fixtureReceive({ command, ...fields }, sender, data => { result = structuredClone(data); });
    return result;
  };

  try {
    const old = addRow('開始前');
    assert(call('start').active === false, 'consent required');
    assert(call('start', { consent: true }, { id: 'other' }) === undefined, 'sender gate');
    assert(call('start', { consent: true }).active, 'explicit start');
    old.textContent = '開始前の更新';
    const live = addRow('明日の');
    await nextTask();
    assert(call('status').count === 1, 'baseline ignored');
    live.firstChild.data = '明日の午前';
    await nextTask();
    assert(call('status').entries[0].revision === 2, 'characterData update');
    live.textContent = '明日の午前';
    await nextTask();
    assert(call('status').entries[0].revision === 2, 'same text redraw');
    live.parentElement.querySelector('.NWpY1d').remove();
    await nextTask();
    assert(call('status').entries[0].attribution === 'unknown', 'missing speaker');
    assert(call('export') === null, 'export while active rejected');
    assert(!call('stop').active, 'explicit stop');
    const stopped = call('export');
    const during = addRow('停止中');
    await nextTask();
    assert(JSON.stringify(call('export')) === JSON.stringify(stopped), 'no post-stop updates');
    assert(call('start', { consent: true }).active, 'explicit resume');
    during.textContent = '停止中の更新';
    addRow('再開後', '話者B');
    await nextTask();
    assert(call('status').count === 2, 'resume ignores existing rows');
    assert(call('status').entries[1].speakerDisplayName === '話者B', 'correct speaker');
    const unrelated = document.createElement('p');
    unrelated.textContent = '合成チャットの秘密';
    document.body.append(unrelated);
    await nextTask();
    assert(call('status').count === 2, 'unrelated DOM ignored');
    const duplicate = root.cloneNode();
    document.body.append(duplicate);
    await new Promise(resolve => setTimeout(resolve, 300));
    assert(call('status').issue === 'ambiguous-region', 'ambiguous region stops');
    duplicate.remove();
    call('start', { consent: true });
    root.replaceWith(root.cloneNode(true));
    await nextTask();
    assert(call('status').issue === 'region-replaced', 'replaced region stops');
    call('start', { consent: true });
    const body = document.querySelector('[jsname="YSxPC"]');
    body.setAttribute('jsname', 'changed');
    await nextTask();
    assert(call('status').issue === 'unknown-layout', 'unrecognized markup stops');
    const exported = call('export');
    assert(!JSON.stringify(exported).includes('合成チャットの秘密'), 'unrelated data outside export');
    assert(exported.logs.every(log => !('text' in log) && !('speakerDisplayName' in log)), 'metadata logs');
    document.querySelector('[jsname="dsyhDe"]').remove();
    assert(call('start', { consent: true }).issue === 'missing-region', 'missing region cannot start');
    const freshRegion = root.cloneNode();
    document.body.append(freshRegion);
    assert(call('start', { consent: true }).active, 'recovery requires explicit start');
    history.pushState(null, '', '/xyz-abcd-efg');
    await new Promise(resolve => setTimeout(resolve, 300));
    assert(call('status').issue === 'page-changed', 'meeting URL change stops');
    assert(!call('start', { consent: true }).active, 'cannot reuse capture in a different meeting');
    document.body.dataset.result = 'PASS';
  } catch (error) {
    document.body.dataset.result = 'FAIL';
    document.body.dataset.reason = error.message;
  }
})();
