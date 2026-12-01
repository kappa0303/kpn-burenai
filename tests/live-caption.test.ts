import assert from 'node:assert/strict';
import { test } from 'node:test';
// @ts-expect-error The extension source runs directly in Chromium as JavaScript.
import { SyntheticCapture } from '../prototypes/w01-p/extension/synthetic-capture.js';

test('live caption delivery requires a paired lease and explicit consent, and stops on gaps', () => {
  let now = 1000;
  const capture = new SyntheticCapture({ now: () => now, request: async () => { throw new Error('no network'); } });
  assert.throws(() => capture.startLive(true));
  Object.assign(capture, { phase: 'ready', leaseUntil: 10000, expiresAt: 10000, lastTick: now,
    meetingId: 'meeting', sessionId: 'session', controller: new AbortController() });
  assert.throws(() => capture.startLive(false));
  capture.startLive(true);
  const event = { meetingId: 'local', sessionId: 'local', eventId: 'row-1', seq: 1, revision: 1,
    text: '合成字幕', speakerDisplayName: '合成話者' };
  capture.ingestLive(event);
  assert.equal(capture.pending.length, 1);
  assert.equal(capture.pending[0].event.meetingId, 'meeting');
  assert.equal(capture.pending[0].event.sessionId, 'session');
  assert.throws(() => capture.ingestLive({ ...event, seq: 3 }));
  assert.equal(capture.phase, 'stopped');
  assert.equal(capture.pending.length, 0);
  now += 100;
  assert.throws(() => capture.ingestLive({ ...event, seq: 2 }));
});
