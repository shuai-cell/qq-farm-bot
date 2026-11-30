const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { isInClaimWindow, minutesUntilNextWindow, createDailyClaimLedger } = require('../dist/services/activity-center/sweet-potato-daily');

test('daily claim window is local 00:01 through 00:05 and schedules next window', () => {
    assert.equal(isInClaimWindow(0), false);
    for (const minute of [1, 2, 3, 4, 5]) assert.equal(isInClaimWindow(minute), true);
    assert.equal(isInClaimWindow(6), false);
    assert.equal(minutesUntilNextWindow(0), 60_000);
    assert.equal(minutesUntilNextWindow(1), 1440 * 60_000);
    assert.equal(minutesUntilNextWindow(1439), 2 * 60_000);
});

test('daily claim ledger persists one attempt per account and local date', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sweet-potato-daily-'));
    const file = path.join(dir, 'claims.json');
    try {
        const first = createDailyClaimLedger(file);
        assert.equal(first.attempted('acct-a', '2026-11-27'), false);
        first.markAttempt('acct-a', '2026-11-27', 'started');
        const reloaded = createDailyClaimLedger(file);
        assert.equal(reloaded.attempted('acct-a', '2026-11-27'), true);
        assert.equal(reloaded.attempted('acct-a', '2026-11-28'), false);
        assert.equal(reloaded.attempted('acct-b', '2026-11-27'), false);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
