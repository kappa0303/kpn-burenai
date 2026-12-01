// Only the service worker imports this module. The source is a bundled fixture.
import './captions.js';

export const apiOrigin = 'http://127.0.0.1:8787';
const cloudOrigin = 'https://kpn-burenai.web.app';
const encoder = new TextEncoder();
const maxBatchBytes = 65_536;
const maxBatchEvents = 300;
const maxPending = 300;
const maxPendingBytes = 256 * 1024;
const id = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const token = value => typeof value === 'string' && /^[A-Za-z0-9_-]{32}$/.test(value);
const positive = value => Number.isSafeInteger(value) && value > 0;
const b64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const sha = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
  byte => byte.toString(16).padStart(2, '0')).join('');

class CaptureError extends Error {
  constructor(code) { super(code); this.code = code; }
}
const fail = code => { throw new CaptureError(code); };

export async function signedRequest(path, credential, raw, privateKey, timestamp) {
  if (!/^\/api\/capture\/[A-Za-z0-9_-]{1,128}\/(claim|lease|rotate|batch)$/.test(path)) fail('destination');
  const body = encoder.encode(raw);
  if (body.length > maxBatchBytes) fail('size');
  const nonce = b64(crypto.getRandomValues(new Uint8Array(24)));
  const proof = JSON.stringify(['POST', path, await sha(encoder.encode(credential)), await sha(body), timestamp, nonce]);
  const signature = b64(await crypto.subtle.sign('Ed25519', privateKey, encoder.encode(proof)));
  return { body, headers: {
    Authorization: 'Bearer ' + credential, 'Content-Type': 'application/json',
    'X-Capture-Time': String(timestamp), 'X-Capture-Nonce': nonce, 'X-Capture-Signature': signature
  } };
}

export function fixture(participants) {
  const present = '合成話者';
  const sameText = '合成会議で会場を確認します。';
  const reading = (key, name, text) => ({ key, name, text });
  const final = reading('long', present, '訂正します。合成会議の会場は第二会議室です。');
  return [
    ...Array.from({ length: 90 }, (_, index) => ({
      at: Math.floor(index * 52_000 / 89),
      readings: [reading('long', present, `合成会議の会場を確認中です（改訂 ${index + 1}）。`)]
    })),
    { at: 54_000, readings: null }, // Idle finalization after the last provisional revision.
    { at: 54_100, readings: [final, reading('same-1', present, sameText),
      reading('same-2', present, sameText), reading('unknown', null, '合成の次回日程を確認します。'),
      ...(participants === 4 ? [reading('fourth', '合成話者四', '合成の担当を確認します。')] : [])] },
    { at: 54_200, readings: [final, reading('change', '合成話者二', '合成の資料を確認します。')] },
    { at: 54_300, readings: [final, reading('change', '合成話者三', '合成の予算を確認します。')] },
    { at: 56_300, readings: null }
  ];
}

export function enduranceFixture(participants) {
  const samples = fixture(participants);
  for (let at = 60_000; at < 120 * 60_000; at += 15_000) {
    const readings = Array.from({ length: participants }, (_, speaker) => ({
      key: `endurance-${at}-${speaker}`,
      name: `合成話者 ${speaker + 1}`,
      text: '会場と参加費の候補を確認します。'.repeat(5) + ` 合成耐久 ${at / 1000}-${speaker + 1}`
    }));
    samples.push({ at, readings }, { at: at + 2000, readings: null });
  }
  return samples;
}

const newMetrics = () => ({ observed: 0, revisions: 0, batches: 0, acks: 0, retries: 0, missing: 0,
  unconfirmed: 0, discardedUnsent: 0, rejected: 0, lastAckAt: null, lastLatencyMs: null, maxLatencyMs: null,
  leaseRenewals: 0, rotations: 0 });

export class SyntheticCapture {
  constructor({ request = globalThis.fetch.bind(globalThis), now = Date.now } = {}) {
    this.request = request;
    this.now = now;
    this.phase = 'stopped';
    this.reason = 'new-worker';
    this.metrics = newMetrics();
    this.ackLatency = { initial: new Array(121).fill(0), final: new Array(121).fill(0) };
    this.pending = [];
  }

  get active() { return this.phase === 'capturing' || this.phase === 'ready'; }

  diagnostics() {
    return { mode: this.destination === 'cloud' ? 'paired-cloud' : 'synthetic-loopback',
      destination: this.destination ?? 'local', phase: this.phase, reason: this.reason,
      generation: this.generation ?? null, consentVersion: this.consentVersion ?? null,
      leaseUntil: this.leaseUntil ?? null, expiresAt: this.expiresAt ?? null,
      fixtureComplete: this.fixtureComplete ?? false, delivery: this.delivery ?? 'idle', unsent: this.pending.length, awaiting: this.inFlight?.events.length ?? 0,
      ...this.metrics, ackLatencyBuckets250ms: this.ackLatency };
  }

  stop(reason = 'manual-stop') {
    this.metrics.discardedUnsent += this.pending.length;
    this.metrics.unconfirmed += this.inFlight?.events.length ?? 0;
    this.pending = [];
    this.inFlight = undefined;
    this.tracker = this.source = undefined;
    this.liveInput = false;
    this.controller?.abort();
    this.phase = 'stopped';
    this.reason = reason;
    this.delivery = 'idle';
    this.key = this.publicKey = this.credential = this.sessionId = this.leaseUntil = this.expiresAt = undefined;
  }

  async prepare(destination = 'local') {
    if (!['local', 'cloud'].includes(destination)) fail('destination');
    if (this.active || this.phase === 'pairing' || this.phase === 'generating') fail('state');
    this.metrics = newMetrics();
    for (const buckets of Object.values(this.ackLatency)) buckets.fill(0);
    this.generation = this.consentVersion = this.lastTick = undefined;
    this.fixtureComplete = false;
    this.destination = destination;
    this.origin = destination === 'cloud' ? cloudOrigin : apiOrigin;
    this.phase = 'generating';
    const controller = this.controller = new AbortController();
    try {
      const keys = await crypto.subtle.generateKey('Ed25519', false, ['sign', 'verify']);
      const publicKey = b64(await crypto.subtle.exportKey('spki', keys.publicKey));
      if (controller.signal.aborted) return;
      this.key = keys.privateKey;
      this.publicKey = publicKey;
      this.reason = null;
      this.phase = 'pair-key';
      return { publicKey };
    } catch {
      if (!controller.signal.aborted) this.stop('key-failed');
    }
  }

  async post(action, credential, raw, signal, onDispatch = () => {}) {
    const path = `/api/capture/${this.meetingId}/${action}`;
    let init;
    try { init = await signedRequest(path, credential, raw, this.key, this.now()); }
    catch (error) {
      if (error instanceof CaptureError) throw error;
      fail('signing');
    }
    if (signal.aborted) fail('stopped');
    if (action !== 'claim') this.assertLive();
    onDispatch();
    const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(3000)]);
    let response;
    try {
      response = await this.request(this.origin + path, {
        ...init, method: 'POST', credentials: 'omit', redirect: 'error', cache: 'no-store',
        signal: requestSignal
      });
    } catch { fail('connection'); }
    if (signal.aborted) fail('stopped');
    if (response.status === 503) fail('connection');
    if (!response.ok) fail(({ 400: 'invalid-input', 401: 'credential', 403: 'forbidden', 404: 'scope',
      409: 'conflict', 410: 'expired', 413: 'size', 429: 'capacity' })[response.status] ?? 'invalid-response');
    try { return await response.json(); }
    catch (error) {
      if (signal.aborted) fail('stopped');
      if (requestSignal.aborted || error instanceof TypeError || error?.name === 'AbortError') fail('connection');
      fail('invalid-response');
    }
  }

  checkDeadlines(result, sentAt, rotated) {
    const now = this.now();
    if (!positive(result?.leaseUntil) || !positive(result.expiresAt) || result.leaseUntil <= now ||
        result.leaseUntil > result.expiresAt || result.leaseUntil > now + 20_000 ||
        result.expiresAt > now + 120_000 || now < sentAt || now - sentAt > 8000 ||
        (rotated ? !token(result.credential) : result.expiresAt !== this.expiresAt)) fail('invalid-response');
    this.lastTick = now;
    this.leaseUntil = result.leaseUntil;
    this.expiresAt = result.expiresAt;
    this.renewAt = Math.min(sentAt + 10_000, result.expiresAt - 30_000);
    if (rotated) this.credential = result.credential;
  }

  async pair({ meetingId, generation, consentVersion, code }) {
    if (this.phase !== 'pair-key' || !id(meetingId) || !positive(generation) ||
        !positive(consentVersion) || !token(code)) fail('invalid-input');
    Object.assign(this, { meetingId, generation, consentVersion, phase: 'pairing' });
    const { signal } = this.controller;
    try {
      const health = await this.request(this.origin + '/api/health', {
        credentials: 'omit', redirect: 'error', cache: 'no-store',
        signal: AbortSignal.any([signal, AbortSignal.timeout(3000)])
      });
      const marker = health.ok && await health.json();
      const verified = this.destination === 'cloud' ? marker?.mode === 'cloud' && marker.ai === 'configured' && marker.extension === 'paired' :
        marker?.mode === 'local' && marker.ai === 'mock' && marker.extension === 'synthetic-p5a';
      if (!verified) fail('destination');
      const sentAt = this.now();
      const result = await this.post('claim', code, JSON.stringify({ generation }), signal);
      if (signal.aborted) return;
      if (result?.generation !== generation || result.consentVersion !== consentVersion || !id(result.sessionId)) fail('invalid-response');
      this.checkDeadlines(result, sentAt, true);
      this.sessionId = result.sessionId;
      this.readyUntil = this.now() + 60_000;
      this.phase = 'ready';
    } catch (error) {
      if (!signal.aborted) this.stop(error instanceof CaptureError ? error.code : 'connection');
    }
  }

  assertLive() {
    const now = this.now();
    if (!this.active || now >= this.leaseUntil || now >= this.expiresAt || now < this.lastTick) fail('lease-expired');
  }

  start(participants, endurance = false) {
    if (this.destination === 'cloud' || this.phase !== 'ready' || ![3, 4].includes(participants) || typeof endurance !== 'boolean') fail('state');
    this.assertLive();
    this.liveInput = false;
    this.phase = 'capturing';
    this.startedAt = this.now();
    this.flushAt = this.startedAt + 10_000;
    this.tracker = new globalThis.W01Captions({
      now: () => new Date(this.observedAt).toISOString(), monotonic: () => this.fixtureTime,
      onEvent: event => this.observe(event, this.observedAt)
    });
    this.observedAt = this.startedAt;
    this.fixtureTime = 0;
    this.tracker.start([]);
    this.source = endurance ? enduranceFixture(participants) : fixture(participants);
    this.index = 0;
    this.seq = 0;
    this.pendingBytes = 0;
  }

  // A live source may only attach after explicit consent and a paired lease.
  // The caller is responsible for authenticating and pinning the Meet tab.
  startLive(confirmed) {
    if (confirmed !== true || this.phase !== 'ready') fail('state');
    this.assertLive();
    this.liveInput = true;
    this.phase = 'capturing';
    this.startedAt = this.now();
    this.flushAt = this.startedAt + 10_000;
    this.source = [];
    this.index = 0;
    this.seq = 0;
    this.pendingBytes = 0;
    this.fixtureComplete = false;
  }

  ingestLive(event) {
    if (!this.liveInput || this.phase !== 'capturing') fail('state');
    try {
      this.assertLive();
      if (!event || typeof event !== 'object' || typeof event.text !== 'string' ||
          typeof event.eventId !== 'string' || !Number.isSafeInteger(event.seq) ||
          !Number.isSafeInteger(event.revision)) fail('invalid-input');
      this.observe(event, this.now());
    } catch (error) {
      this.stop(error instanceof CaptureError ? error.code : 'internal');
      throw error;
    }
  }

  observe(localEvent, observedAt) {
    // Preserve the tracker row UUID and revision sequence, replacing its local scopes.
    const event = { ...localEvent, meetingId: this.meetingId, sessionId: this.sessionId };
    if (encoder.encode(event.text).length > 4096 ||
        (event.speakerDisplayName !== null && encoder.encode(event.speakerDisplayName).length > 4096)) fail('size');
    if (event.seq !== this.seq + 1) fail('missing');
    if (this.pending.length + (this.inFlight?.events.length ?? 0) >= maxPending) fail('buffer-limit');
    const raw = JSON.stringify(event);
    const bytes = encoder.encode(raw).length + 1;
    if (this.pendingBytes + bytes + (this.inFlight?.bytes ?? 0) > maxPendingBytes) fail('buffer-limit');
    this.pending.push({ raw, bytes, event, observedAt });
    this.pendingBytes += bytes;
    this.seq = event.seq;
    this.metrics.observed++;
    if (event.revision > 1) this.metrics.revisions++;
    this.delivery = 'unsent';
  }

  freezeBatch(context) {
    const prefix = JSON.stringify(context).slice(0, -1) + ',"events":[';
    let bytes = encoder.encode(prefix).length + 2;
    const events = [];
    for (const entry of this.pending) {
      if (events.length >= maxBatchEvents || bytes + entry.bytes > maxBatchBytes) break;
      bytes += entry.bytes;
      events.push(entry);
    }
    if (!events.length) fail('size');
    this.pending.splice(0, events.length);
    for (const entry of events) this.pendingBytes -= entry.bytes;
    this.inFlight = { events, bytes, raw: prefix + events.map(item => item.raw).join(',') + ']}', retries: 0 };
  }

  acknowledge(result, events) {
    const { acks, accepted, missing } = result ?? {};
    if (!Array.isArray(acks) || acks.length !== events.length || !Array.isArray(missing) ||
        accepted !== acks.filter(ack => ack?.status !== 'duplicate').length) fail('invalid-response');
    for (const [index, { event }] of events.entries()) {
      const ack = acks[index];
      if (!ack || !['accepted', 'duplicate', 'stale'].includes(ack.status) || ack.generation !== this.generation ||
          ['eventId', 'meetingId', 'sessionId', 'seq', 'revision'].some(field => ack[field] !== event[field])) fail('invalid-response');
    }
    let last = 0;
    for (const range of missing) {
      if (!positive(range?.from) || !positive(range.to) || range.from <= last ||
          range.to < range.from || range.to >= this.seq) fail('invalid-response');
      last = range.to;
    }
    this.metrics.missing = missing.reduce((total, range) => total + range.to - range.from + 1, 0);
    this.metrics.acks += events.length;
    this.metrics.lastAckAt = this.now();
    for (const { event, observedAt } of events) {
      const bucket = Math.min(120, Math.ceil(Math.max(0, this.metrics.lastAckAt - observedAt) / 250));
      if (event.revision === 1) this.ackLatency.initial[bucket]++;
      if (event.state === 'final') this.ackLatency.final[bucket]++;
    }
    this.metrics.lastLatencyMs = Math.max(0, this.metrics.lastAckAt - events.at(-1).observedAt);
    this.metrics.maxLatencyMs = Math.max(this.metrics.maxLatencyMs ?? 0, this.metrics.lastAckAt - events[0].observedAt);
  }

  async tick() {
    if (!this.active || this.busy) return;
    this.busy = true;
    const { signal } = this.controller;
    try {
      this.assertLive();
      const now = this.lastTick = this.now();
      if (this.phase === 'ready' && now >= this.readyUntil) fail('start-timeout');
      const context = { generation: this.generation, sessionId: this.sessionId };
      if (now >= this.renewAt) {
        const rotate = now >= this.expiresAt - 30_000;
        try {
          const result = await this.post(rotate ? 'rotate' : 'lease', this.credential, JSON.stringify(context), signal);
          if (signal.aborted) return;
          this.assertLive();
          this.checkDeadlines(result, now, rotate);
          if (rotate) this.metrics.rotations++;
          else this.metrics.leaseRenewals++;
        } catch (error) {
          if (rotate && (error.code === 'connection' || error.code === 'invalid-response')) fail('rotation-uncertain');
          throw error;
        }
      }
      if (this.phase !== 'capturing') return;
      this.assertLive();
      while (this.source[this.index]?.at <= now - this.startedAt) {
        const sample = this.source[this.index++];
        this.fixtureTime = sample.at;
        this.observedAt = this.now();
        if (sample.readings) this.tracker.observe(sample.readings);
        else this.tracker.tick();
        if (!this.tracker.active) fail('buffer-limit');
      }
      this.fixtureComplete = !this.liveInput && this.index === this.source.length;
      if (!this.inFlight && this.pending.length && (now >= this.flushAt ||
          this.pendingBytes >= 48 * 1024 || this.pending.length >= maxBatchEvents || (!this.liveInput && this.index === this.source.length))) {
        this.freezeBatch(context);
      }
      const batch = this.inFlight;
      if (!batch || now < (batch.retryAt ?? 0)) return;
      this.delivery = 'sending';
      if (batch.retries) this.metrics.retries++;
      this.metrics.batches++;
      try {
        const result = await this.post('batch', this.credential, batch.raw, signal, () => { this.delivery = 'awaiting-ack'; });
        if (signal.aborted) return;
        this.acknowledge(result, batch.events);
        this.inFlight = undefined;
        this.delivery = this.pending.length ? 'unsent' : 'acknowledged';
        this.flushAt = this.now() + 10_000;
        if (this.metrics.missing) fail('missing');
      } catch (error) {
        if (!signal.aborted && error.code === 'connection' && batch.retries < 2) {
          this.delivery = 'retry-wait';
          batch.retries++;
          batch.retryAt = this.now() + 1000 * batch.retries;
          return;
        }
        if (!signal.aborted && batch.retries === 0 && ['invalid-input', 'credential', 'forbidden', 'scope', 'conflict', 'expired', 'size', 'capacity'].includes(error.code)) {
          this.metrics.rejected += batch.events.length;
          this.inFlight = undefined;
        }
        throw error;
      }
    } catch (error) {
      if (!signal.aborted) this.stop(error instanceof CaptureError ? error.code : 'internal');
    } finally {
      this.busy = false;
    }
  }
}
