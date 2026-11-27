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
    const target = ['start', 'structure'].includes(command) ? { expectedAddress: location.href } : {};
    fixtureReceive({ command, ...target, ...fields }, sender, data => { result = structuredClone(data); });
    return result;
  };

  try {
    const old = addRow('開始前');
    const invalid = document.createElement('a');
    invalid.textContent = 'DO_NOT_EXPORT_PRIVATE';
    old.append(invalid);
    assert(call('start', { consent: true }).layoutDetail === 'blocked-candidate-descendant', 'failed start detail');
    const failedReport = call('structure');
    assert(failedReport.extensionVersion === '0.3.0', 'report version');
    assert(failedReport.lastFailure.detail === 'blocked-candidate-descendant', 'failed start report');
    assert(!JSON.stringify(failedReport).includes('DO_NOT_EXPORT_PRIVATE'), 'failed start report is sanitized');
    assert(call('structure', { expectedAddress: 'https://meet.google.com/old-meet-ing' }) === undefined,
      'structure command pinned to original address');
    invalid.remove();
    assert(call('structure').validation.issue === null, 'diagnosis does not need a running session');
    assert(call('status').count === 0, 'diagnosis does not collect captions');
    assert(call('start') === undefined, 'consent required');
    assert(call('start', { consent: true }, { id: 'other' }) === undefined, 'sender gate');
    assert(call('start', { consent: true }, { ...fixtureSender, tab: { id: 1 } }) === undefined, 'content sender rejected');
    assert(call('start', { consent: true, extra: 'value' }) === undefined, 'extra fields rejected');
    assert(call('start', { consent: 'true' }) === undefined, 'nonboolean consent rejected');
    assert(call('start', { consent: true, expectedAddress: 'https://meet.google.com/old-meet-ing' }) === undefined,
      'navigation race rejected');
    for (const input of [null, [], 'stop', {}, { command: 'stop', extra: 1 }]) {
      let replied = false;
      fixtureReceive(input, fixtureSender, () => { replied = true; });
      assert(!replied, 'malformed command rejected');
    }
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
    live.textContent = '停止と競合';
    assert(!call('stop').active, 'explicit stop');
    assert(call('export').entries[0].text !== '停止と競合', 'queued observer dropped at stop');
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
    assert(!call('stop').active, 'second stop');
    during.textContent = '同じタスクで再開';
    assert(call('start', { consent: true }).active, 'same-task restart');
    during.textContent = '再開前の行の追加更新';
    await nextTask();
    assert(call('status').count === 2, 'prior generation and pre-resume nodes excluded');
    const newLine = addRow('合成台本の秘密', '架空名Z');
    await nextTask();
    const diagnostic = call('diagnostics');
    const diagnosticText = JSON.stringify(diagnostic);
    for (const sensitive of ['合成台本の秘密', '架空名Z', location.href, 'meetingId', 'sessionId', 'entries']) {
      assert(!diagnosticText.includes(sensitive), 'diagnostic excludes content and identifiers');
    }
    newLine.parentElement.remove();
    root.append(newLine.parentElement);
    await nextTask();
    assert(call('status').count === 3 && call('status').diagnostics.replayedNode === 1,
      'remove/reinsert in one batch does not replay');
    const unrelated = document.createElement('p');
    unrelated.textContent = '合成チャットの秘密';
    document.body.append(unrelated);
    await nextTask();
    assert(call('status').count === 3, 'unrelated DOM ignored');
    const duplicate = root.cloneNode();
    document.body.append(duplicate);
    await new Promise(resolve => setTimeout(resolve, 550));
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
    await new Promise(resolve => setTimeout(resolve, 550));
    assert(call('status').issue === 'page-changed', 'meeting URL change stops');
    assert(!call('start', { consent: true }).active, 'cannot reuse capture in a different meeting');
    assert(fixtureNetworkCalls.length === 0, 'capture did not attempt external requests');
    document.body.dataset.result = 'PASS';
  } catch (error) {
    document.body.dataset.result = 'FAIL';
    document.body.dataset.reason = error.message;
  }
})();
