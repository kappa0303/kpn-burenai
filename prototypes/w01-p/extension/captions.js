// Shared by the isolated Meet content script and the service worker's bundled fixture.
(() => {
  const encoder = new TextEncoder();
  const maxRows = 6000;
  const maxRetainedBytes = 8 * 1024 * 1024;
  const maxFieldBytes = 4096;
  const idleMs = 2000;

  class Captions {
    constructor({ now = () => new Date().toISOString(), monotonic = () => performance.now(),
      id = () => crypto.randomUUID(), onEvent } = {}) {
      this.now = now;
      this.monotonic = monotonic;
      this.id = id;
      this.onEvent = onEvent;
      this.meetingId = id();
      this.entries = [];
      this.retainedBytes = 0;
      this.logs = [];
      this.active = false;
      this.issue = null;
      this.diagnostics = {
        updates: 0, revisions: 0, unchanged: 0, missingText: 0, oversized: 0,
        uncertainBoundary: 0, replayedNode: 0, discardedLogs: 0
      };
    }

    log(code) {
      if (this.logs.length === 200) {
        this.logs.shift();
        this.diagnostics.discardedLogs++;
      }
      this.logs.push({ code, at: this.now(), sessionId: this.sessionId ?? null, seq: this.seq ?? 0 });
    }

    start(existing) {
      if (this.active) return;
      this.sessionId = this.id();
      this.startedAt = this.now();
      this.startedClock = this.monotonic();
      this.elapsedMs = 0;
      this.seq = 0;
      this.rows = new Map();
      this.baseline = new Set(existing);
      this.active = true;
      this.issue = null;
      this.log('started');
    }

    stop(code = 'stopped') {
      if (this.active) this.elapsedMs = this.monotonic() - this.startedClock;
      this.active = false;
      this.rows?.clear();
      this.baseline?.clear();
      this.issue = code === 'stopped' ? null : code;
      this.log(code);
    }

    update(entry, code, state = 'provisional', finalReason = null) {
      Object.assign(entry, {
        state, finalReason, revision: entry.revision + 1, seq: ++this.seq, capturedAt: this.now()
      });
      this.diagnostics.updates++;
      this.onEvent?.({ ...entry });
      this.log(code);
    }

    observe(readings) {
      if (!this.active) return;
      const visible = new Set(readings.map(({ key }) => key));
      for (const key of this.baseline) {
        if (!visible.has(key)) this.baseline.delete(key);
      }
      for (const [key, row] of this.rows) {
        if (!visible.has(key)) {
          if (row.entry) this.update(row.entry, 'row-removed', 'final', 'row-removed');
          this.rows.delete(key);
        }
      }

      for (const { key, text, name } of readings) {
        if (this.baseline.has(key)) continue;
        let row = this.rows.get(key);
        if (!row) {
          row = { entry: null, unavailable: false };
          this.rows.set(key, row);
        }
        const textBytes = encoder.encode(text).length;
        const nameBytes = name ? encoder.encode(name).length : 0;
        const speakerChanged = row.entry && row.lastKnownName && name && row.lastKnownName !== name;
        if (speakerChanged) {
          row.previousBody = row.entry.text;
          this.update(row.entry, 'speaker-change', 'final', 'speaker-change');
          row.entry = null;
          row.lastKnownName = null;
          row.entryBytes = 0;
        }
        if (!text || textBytes > maxFieldBytes || nameBytes > maxFieldBytes) {
          const code = text ? 'oversized' : 'missingText';
          if (row.unavailable !== code) this.note(code);
          row.unavailable = code;
          continue;
        }
        if (text === row.previousBody) {
          if (row.unavailable !== 'uncertainBoundary') this.note('uncertainBoundary');
          row.unavailable = 'uncertainBoundary';
          continue;
        }
        row.previousBody = undefined;
        let entry = row.entry;
        if (row.unavailable && entry) this.note('uncertainBoundary');
        row.unavailable = false;
        if (entry?.text === text && entry.speakerDisplayName === name) {
          this.diagnostics.unchanged++;
          continue;
        }
        const entryBytes = textBytes + nameBytes;
        const retainedBytes = this.retainedBytes - (row.entryBytes ?? 0) + entryBytes;
        if (retainedBytes > maxRetainedBytes) {
          this.stop('capacity');
          return;
        }
        if (!entry) {
          if (this.entries.length >= maxRows) {
            this.stop('capacity');
            return;
          }
          entry = {
            meetingId: this.meetingId, sessionId: this.sessionId, eventId: this.id(),
            firstSeenAt: this.now(), revision: 0
          };
          row.entry = entry;
          this.entries.push(entry);
        }
        this.retainedBytes = retainedBytes;
        row.entryBytes = entryBytes;
        if (name) row.lastKnownName = name;
        if (entry.revision) this.diagnostics.revisions++;
        entry.text = text;
        entry.speakerDisplayName = name;
        entry.attribution = name ? 'displayed' : 'unknown';
        row.changedAt = this.monotonic();
        this.update(entry, 'caption', entry.state ?? 'provisional', entry.finalReason ?? null);
      }
    }

    tick() {
      if (!this.active) return;
      for (const { entry, changedAt, unavailable } of this.rows.values()) {
        if (!unavailable && entry?.state === 'provisional' && this.monotonic() - changedAt >= idleMs) {
          this.update(entry, 'idle', 'final', 'idle');
        }
      }
    }

    note(code) {
      this.diagnostics[code]++;
      this.log(code);
    }

    report() {
      return {
        version: 1, active: this.active, issue: this.issue, count: this.entries.length,
        startedAt: this.startedAt ?? null,
        elapsedMs: Math.round(this.active ? this.monotonic() - this.startedClock : this.elapsedMs ?? 0),
        retainedBytes: this.retainedBytes,
        unknown: this.entries.filter(({ attribution }) => attribution === 'unknown').length,
        diagnostics: { ...this.diagnostics },
        logs: this.logs.map(({ code, at, seq }) => ({ code, at, seq }))
      };
    }

    snapshot(all = false) {
      const { logs, ...report } = this.report();
      return {
        ...report, meetingId: this.meetingId,
        entries: all ? this.entries : this.entries.slice(-20), logs: all ? logs : logs.slice(-12)
      };
    }
  }

  globalThis.W01Captions = Captions;
})();
