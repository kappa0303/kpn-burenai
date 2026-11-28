import type { MeetingAiResult, MeetingCandidate, MeetingPrivateProvider, MeetingPrivateRequest,
  MeetingSharedProvider, MeetingSharedRequest } from '@kpn/contracts';

type Scenario = 'normal' | 'invalid-output' | 'ungrounded' | 'timeout' |
  'unknown-usage' | 'refused' | 'revoked' | 'rate-limited';
type Request = MeetingPrivateRequest | MeetingSharedRequest;
const suggestions = {
  gaps: '予定議題と根拠を照合し、検討を確認できない条件を参加者に確認してください。',
  perspective: 'この案を利用する側の制約や、運用を引き継ぐ側の負担を確認してください。',
  ideas: '条件が許せば、小規模な試行案と現状維持案を比較してください。',
  'next-topic': '未解決の条件を確認し、次の判断に必要な証拠を整理してください。',
  'wrap-up': '未確認の決定候補と、宿題の担当・期限を確認してください。'
} as const;
const signals = [
  ['deferred', /保留|見送|持ち越/],
  ['issue', /未決|未定|未解決|要確認|確認が必要/],
  ['task', /宿題|タスク|担当|までに|引き受け/],
  ['decision', /決定|合意|で進め|に決まり/],
  ['agenda', /議題|アジェンダ/],
  ['split', /分けて議論|別の議題/],
  ['merge', /まとめて議論|同じ議題/]
] as const;

function generate(input: Request, scenario: Scenario): unknown {
  const usageReceipt = input.rateVersion && {
    reservationId: input.reservationId, rateVersion: input.rateVersion, reference: input.reservationId, input: 0, output: 0
  };
  if (scenario === 'invalid-output') return { status: 'ok', unexpected: true };
  if (scenario === 'timeout' || scenario === 'revoked' || scenario === 'refused' || scenario === 'rate-limited') {
    return { status: scenario, usage: scenario === 'timeout' ? null : 0,
      ...(usageReceipt && scenario !== 'timeout' && { usageReceipt }) };
  }
  const context = input.context;
  const latest = context.at(-1);
  const selectedQuestion = 'question' in input ? input.question : '';
  const query = selectedQuestion.normalize('NFKC').replace(/何ですか|教えて|ください|について|ですか|[？?]/gu, '');
  const queryPairs = [...query].slice(0, -1).map((char, index) => char + [...query][index + 1]);
  const questionContext = queryPairs.length ? context.filter(line =>
    queryPairs.some(pair => line.text.normalize('NFKC').includes(pair))) : [];
  const structured = input.purpose === 'minutes';
  const periodic = input.purpose === 'summary' || input.purpose === 'timeline' || input.purpose === 'agenda';
  const items: MeetingCandidate[] = [];
  for (const line of periodic ? context : ('question' in input ? questionContext : context).slice(-8)) {
    const kind = signals.find(([, pattern]) => pattern.test(line.text))?.[0];
    if (!periodic && input.purpose === 'decisions' && kind !== 'decision' ||
        !periodic && input.purpose === 'tasks' && kind !== 'task' ||
        !periodic && input.purpose === 'unresolved' && kind !== 'issue' && kind !== 'deferred') continue;
    if ((periodic || structured) && !kind) continue;
    items.push({ kind: periodic || structured || ['decisions', 'tasks', 'unresolved'].includes(input.purpose)
      ? kind ?? 'observation' : 'observation', text: [...line.text].slice(0, 160).join(''),
    refs: [{ ...line.ref, span: { start: 0, end: [...line.text].slice(0, 160).join('').length } }],
    assigneeId: null, dueAt: null, suggestedAgendaStatus: periodic && kind === 'agenda' ?
      (/(?:確認|合意|決定).*?(?:済|しました)/.test(line.text) ? 'confirmed' :
        /未定|保留/.test(line.text) ? 'discussed' : /検討|議論/.test(line.text) ? 'discussing' : 'pending') : null });
  }
  if (input.purpose in suggestions) {
    items.push({ kind: 'proposal', text: suggestions[input.purpose as keyof typeof suggestions],
      refs: latest ? [latest.ref] : [], assigneeId: null, dueAt: null, suggestedAgendaStatus: null });
  }
  if (input.purpose === 'contradictions') {
    items.length = 0;
    if (context.length >= 2) items.push({ kind: 'proposal', text: '引用箇所の対象・期間・条件が一致するか確認してください。',
      refs: context.slice(-2).map(line => line.ref), assigneeId: null, dueAt: null, suggestedAgendaStatus: null });
  }
  const marker = [...context].reverse().map(line => ({ ref: line.ref, match: line.text.match(
    /^(?:(?:話題|議題)[:：]|次は)\s*([^。！？、\n]+?)(?:です[。！？]|[。！？、\n]|$)|^([^。！？、\n]+?)(?:に戻り|に戻ろう)/u
  ) })).find(line => line.match);
  const title = marker?.match?.[1] ?? marker?.match?.[2];
  const agendaTitle = input.scope === 'shared' && 'agendaTitles' in input
    ? input.agendaTitles.find(value => latest?.text.includes(value)) : undefined;
  const sharedTopic = input.scope === 'shared' && 'currentTopic' in input ? input.currentTopic : null;
  const result = {
    status: 'ok', scope: input.scope, requestId: input.requestId,
    certainty: latest && (items.length || periodic) ? 'limited' : 'insufficient',
    usage: scenario === 'unknown-usage' ? null : 0,
    ...(usageReceipt && scenario !== 'unknown-usage' && { usageReceipt }),
    topic: periodic && latest ? {
      title: [...(title || agendaTitle || sharedTopic || latest.text)].slice(0, 20).join(''),
      summary: [...latest.text].slice(0, 60).join(''), refs: marker && marker.ref !== latest.ref ? [latest.ref, marker.ref] : [latest.ref]
    } : null,
    items: periodic ? items.slice(-12) : structured ? items : items.slice(-3)
  } satisfies MeetingAiResult;
  if (scenario === 'ungrounded') {
    result.items.push({ kind: 'observation', text: '合成の架空根拠', assigneeId: null, dueAt: null, suggestedAgendaStatus: null,
      refs: [{ roomId: input.roomId, sessionId: 'missing', eventId: 'missing', revision: 1, seq: 1,
        span: { start: 0, end: 1 } }] });
  }
  return result;
}

export const meetingSharedMock = (scenario: Scenario = 'normal'): MeetingSharedProvider => ({
  async generateShared(input, signal) { return generate(input, signal.aborted ? 'revoked' : scenario); }
});
export const meetingPrivateMock = (scenario: Scenario = 'normal'): MeetingPrivateProvider => ({
  async generatePrivate(input, signal) { return generate(input, signal.aborted ? 'revoked' : scenario); }
});
