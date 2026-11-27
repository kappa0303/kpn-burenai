// Runs in Chrome's isolated world. The processor never reads the DOM.
(() => {
  const encoder = new TextEncoder();
  const maxRows = 6000;
  const maxRetainedBytes = 8 * 1024 * 1024;
  const maxFieldBytes = 4096;
  const idleMs = 2000;

  class Captions {
    constructor({ now = () => new Date().toISOString(), monotonic = () => performance.now(),
      id = () => crypto.randomUUID() } = {}) {
      this.now = now;
      this.monotonic = monotonic;
      this.id = id;
      this.meetingId = id();
      this.entries = [];
      this.retainedBytes = 0;
      this.logs = [];
      this.active = false;
      this.issue = null;
      this.diagnostics = { updates: 0, missingText: 0, oversized: 0, discardedLogs: 0 };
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
      this.seq = 0;
      this.rows = new Map();
      this.baseline = new Set(existing);
      this.active = true;
      this.issue = null;
      this.log('started');
    }

    stop(code = 'stopped') {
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
        if (!text || textBytes > maxFieldBytes || nameBytes > maxFieldBytes) {
          if (!row.unavailable) {
            const code = text ? 'oversized' : 'missingText';
            this.diagnostics[code]++;
            this.log(code);
          }
          row.unavailable = true;
          if (row.entry && row.lastKnownName && name && row.lastKnownName !== name) {
            this.update(row.entry, 'speaker-change', 'final', 'speaker-change');
            row.entry = null;
            row.lastKnownName = null;
            row.entryBytes = 0;
          }
          continue;
        }
        row.unavailable = false;
        let entry = row.entry;
        if (entry && row.lastKnownName && name && row.lastKnownName !== name) {
          this.update(entry, 'speaker-change', 'final', 'speaker-change');
          entry = null;
          row.lastKnownName = null;
          row.entryBytes = 0;
        }
        if (entry?.text === text && entry.speakerDisplayName === name) continue;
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

    snapshot(all = false) {
      return {
        version: 1, meetingId: this.meetingId, active: this.active, issue: this.issue,
        count: this.entries.length, entries: all ? this.entries : this.entries.slice(-20),
        logs: all ? this.logs : this.logs.slice(-12), diagnostics: this.diagnostics
      };
    }
  }

  globalThis.W01Captions = Captions;
})();
