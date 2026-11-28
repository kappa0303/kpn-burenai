// Planning quantities. Update rates and billing definitions from approved regional SKUs.
const baseline = {
  3: { reads: 20_506, writes: 4_861, deletes: 2_976, bytes: 2_382_456 },
  4: { reads: 24_254, writes: 5_836, deletes: 3_936, bytes: 3_121_451 }
} as const;
const assumedDaily = { reads: 50_000, writes: 20_000, deletes: 20_000 };
console.log('participants,minutes,meetings,pattern,baseReads,visibleStatusReads,hiddenStatusReads,currentVisibleLimitReads,priorVisibleLimitReads,totalVisibleReads,writes,deletes,dailyExcessReads,dailyExcessWrites,dailyExcessDeletes,meanStoredJsonMiB');
for (const participants of [3, 4] as const) {
  for (const minutes of [30, 60, 90, 120]) {
    const seconds = minutes * 60;
    const factor = minutes / 120;
    const base = baseline[participants];
    const visibleStatusReads = Math.ceil(seconds / 2.5) * (participants * 3 + 2);
    const hiddenStatusReads = Math.ceil(seconds / 15) * (participants * 3 + 2);
    const currentVisibleLimitReads = Math.ceil(seconds / 5) * participants * 4;
    const priorVisibleLimitReads = Math.ceil(seconds / 5) * participants * 5;
    const reads = Math.ceil(base.reads * factor) + visibleStatusReads + currentVisibleLimitReads;
    const writes = Math.ceil(base.writes * factor);
    const deletes = Math.ceil(base.deletes * factor);
    for (const meetings of [4, 8, 16, 20, 30]) {
      for (const pattern of ['same-day', 'one-per-day']) {
        const daily = pattern === 'same-day' ? meetings : 1;
        const days = meetings / daily;
        const excess = (perMeeting: number, quota: number) => days * Math.max(0, perMeeting * daily - quota);
        const meanMiB = base.bytes * factor * meetings * 7 / 30 / 1024 ** 2;
        console.log([participants, minutes, meetings, pattern, Math.ceil(base.reads * factor) * meetings,
          visibleStatusReads * meetings, hiddenStatusReads * meetings, currentVisibleLimitReads * meetings,
          priorVisibleLimitReads * meetings, reads * meetings, writes * meetings, deletes * meetings,
          excess(reads, assumedDaily.reads), excess(writes, assumedDaily.writes), excess(deletes, assumedDaily.deletes),
          meanMiB.toFixed(2)].join(','));
      }
    }
  }
}
