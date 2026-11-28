export const supportFeatures = [
  ['recap', 'ここまでの整理', '会場は白ホール案で進めます。参加費は見積もり待ちです。'],
  ['gaps', '抜け漏れ確認', '会場の予約期限と、参加費に含める項目を確認してください。'],
  ['unresolved', '未解決事項', '参加費と広報担当が未確定です。'],
  ['perspective', '別の視点', '参加者の移動時間と会場へのアクセスも比較すると判断しやすくなります。'],
  ['ideas', 'アイデア・提案', '固定費と人数に応じた費用を分けて見積もる案があります。'],
  ['next-topic', '次に話すこと', '参加費の上限と、見積もりを確認する担当者を決めましょう。'],
  ['contradictions', '矛盾確認', '会場の席数と募集人数を照合してください。'],
  ['decisions', '決定事項の確認', '白ホール案で進めることが確認されています。'],
  ['tasks', '宿題・タスクの確認', '空き状況の確認が宿題です。担当と期限は未定です。'],
  ['wrap-up', '会議終了前チェック', '参加費の次の確認日と、広報の担当を確認してください。']
] as const;
export type Feature = typeof supportFeatures[number][0];
export const priority = [0, 1, 2, 5] as const;
export type AiState = 'queued' | 'running' | 'ready' | 'insufficient' | 'failed' | 'budget' | 'stopped' | 'expired';
export const aiLabel: Record<AiState, string> = {
  queued: '処理待ち', running: '処理中', ready: '回答済み', insufficient: '根拠不足',
  failed: 'AI処理失敗', budget: '予算による利用制限', stopped: '会議停止中', expired: '保存期限切れ'
};
export type Request = { requestId: string; signal: AbortSignal };
export type Evidence = { speaker: string; excerpt: string; at: string };
export type Answer = { state: AiState; conclusion?: string; detail?: string; scopeNote?: string; evidenceId?: string; refs?: import('@kpn/contracts').MeetingEvidence[] };
export const agendaStates = ['未着手', '議論中', '検討済み・結論未定', '結論確定'] as const;
export type AgendaItem = {
  id: string; title: string; state: typeof agendaStates[number]; confirmed: boolean; suggestion?: string; issue?: string;
  version?: number; conclusion?: string; topicIds?: string[]; evidenceId?: string;
};
export type Topic = { id: string; title: string; summary: string; version: number; confirmed: boolean;
  evidenceId?: string; corrected?: boolean; updatedAt: number };
export type AgendaSuggestion = { text: string; state: AgendaItem["state"]; evidenceId?: string };
export type Coverage = { reason: 'current' | 'updating' | 'pending' | 'correction' | 'budget' | 'stopped' | 'insufficient';
  pending: { count: number }; lastProcessed: string | null };
export type Timeline = { coverage?: Coverage; agendaSuggestions?: AgendaSuggestion[]; current: string; topics: Topic[]; decision: string; deferred: string; issue: string; task: string };
export type SharedPost = { id: string; author: string; text: string; state: AiState; answer?: Answer; needsReview?: boolean };
export type Minutes = { state: 'queued' | 'running' | 'draft' | 'confirmed'; version: number;
  text?: string; expiresAt?: number; failed?: boolean;
  aiStatus?: 'refused' | 'revoked' | 'budget' | 'failed' | 'manual'; refs?: import('@kpn/contracts').MeetingEvidence[] };

export interface MeetingAi {
  readonly mode: 'mock' | 'connected';
  timeline(request: Request): Promise<Timeline>;
  agenda(request: Request): Promise<readonly AgendaItem[]>;
  updateAgenda(input: Request & { item: AgendaItem }): Promise<readonly AgendaItem[]>;
  support(input: Request & { feature: Feature }): Promise<Answer>;
  askPrivate(input: Request & { question: string }): Promise<Answer>;
  askShared(input: Request & { question: string; author: string }): Promise<SharedPost>;
  shared?(request: Request): Promise<SharedPost[]>;
  limits?(request: Request): Promise<{ stopped: boolean }>;
  share(input: Request & { text: string; author: string }): Promise<SharedPost>;
  evidence(input: Request & { id: string; scope: 'meeting' | 'private' | 'shared' }): Promise<Evidence | undefined>;
  saveMinutes?(input: Request & { expectedVersion: number; text: string; confirmed: boolean }): Promise<Minutes>;
  regenerateMinutes?(input: Request & { expectedVersion: number }): Promise<Minutes>;
  minutes(input: Request & { endedAt: number }): Promise<Minutes>;
}

const evidence: Record<string, Evidence> = {
  venue: { speaker: '進行役（合成）', excerpt: '白ホール案を先に確認しましょう。', at: '00:02:10' },
  fee: { speaker: '会計担当（合成）', excerpt: '会場費の見積もりを待って参加費を決めましょう。', at: '00:04:25' },
  personal: { speaker: '会計担当（合成）', excerpt: '見積もりの返事を待っています。', at: '00:04:31' }
};

export function mockAi(initialAgenda: string[], startedAt = Date.now(), now = Date.now): MeetingAi {
  let agenda = initialAgenda.map((title, index): AgendaItem => ({
    id: String(index), title, state: '未着手', confirmed: false,
    ...(index === 0 && { suggestion: '議論中の候補。発言を確認してください。', issue: '参加費を確定する' })
  }));

  function answer(conclusion: string, evidenceId: string): Answer {
    return { state: 'ready', conclusion, detail: '交流会を題材とする合成回答です。', evidenceId };
  }

  function delay(signal: AbortSignal) {
    return new Promise<void>((resolve, reject) => {
      signal.throwIfAborted();
      const abort = () => {
        clearTimeout(timer);
        reject(signal.reason);
      };
      const timer = setTimeout(() => {
        signal.removeEventListener('abort', abort);
        resolve();
      }, 420);
      signal.addEventListener('abort', abort, { once: true });
    });
  }

  return {
    mode: 'mock',
    async timeline({ signal }) {
      signal.throwIfAborted();
      const elapsed = now() - startedAt;
      const revised = elapsed >= 12_000;
      const newTopic = elapsed >= 24_000;
      const returned = elapsed >= 36_000;
      const venue: Topic = { id: 'venue', title: '会場の候補', evidenceId: 'venue', confirmed: true,
        summary: revised ? '白ホール案で進め、空き状況を確認します。' : '白ホールを候補にします。',
        corrected: revised, version: revised ? 2 : 1, updatedAt: startedAt + (revised ? 12_000 : 0) };
      const fee: Topic = { id: 'fee', title: '参加費の条件', evidenceId: 'fee', confirmed: false,
        summary: '会場費の見積もりが出るまで保留です。', version: 1, updatedAt: startedAt + 24_000 };
      return { current: newTopic && !returned ? 'fee' : 'venue', topics: newTopic ? [venue, fee] : [venue],
        decision: '白ホール案で進める', deferred: '募集人数の上限', issue: '参加費を確定する', task: '会場の空き状況を確認する' };
    },
    async agenda({ signal }) { signal.throwIfAborted(); return agenda; },
    async updateAgenda({ item, signal }) {
      signal.throwIfAborted();
      agenda = agenda.some(existing => existing.id === item.id)
        ? agenda.map(existing => existing.id === item.id ? item : existing) : [...agenda, item];
      return agenda;
    },
    async support({ feature, signal }) {
      await delay(signal);
      return answer(supportFeatures.find(item => item[0] === feature)![2], 'venue');
    },
    async askPrivate({ question, signal }) {
      await delay(signal);
      if (!question.trim()) return { state: 'insufficient' };
      return answer('見積もりの確認時期を尋ねると、次の判断ができます。', 'personal');
    },
    async askShared({ question, author, requestId, signal }) {
      await delay(signal);
      return { id: requestId, author, text: question, state: 'ready',
        answer: answer('参加費は会場費の見積もりが出た後に確認します。', 'fee') };
    },
    async share({ text, author, requestId, signal }) {
      signal.throwIfAborted();
      return { id: requestId, author, text, state: 'ready' };
    },
    async evidence({ id, scope, signal }) {
      signal.throwIfAborted();
      if (id === 'personal' && scope !== 'private' || !Object.hasOwn(evidence, id)) return undefined;
      return evidence[id];
    },
    async minutes({ endedAt, signal }) {
      signal.throwIfAborted();
      return { state: now() < endedAt + 3000 ? 'queued' : 'draft', version: 1,
        text: '# 合成議事録\n\n白ホール案で進める' };
    }
  };
}

export const privateChoiceMs = 300_000;
export const privateDeadline = (endedAt: number) => endedAt + privateChoiceMs;
export function explicitShare(text: string, author: string, request: Request) {
  return { requestId: request.requestId, signal: request.signal, author, text: text.trim() };
}
