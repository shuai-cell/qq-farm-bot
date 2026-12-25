const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

const root = new protobuf.Root().loadSync(path.join(__dirname, '../src/proto/game.proto'), { keepCase: true });
const gate = root.lookupType('gatepb.Message');
const service = 'gamepb.solartermspb.SolarTermsV2Service';
const decoder = 'decode-latest-protocols.js';
const auditor = 'audit-capture-compatibility.js';

test('capture tools scope solar RPCs, preserve 64-bit sequences and keep summaries body-free', (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'farm solar-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const cli = (tool, ...args) => spawnSync(process.execPath, [
        '--require', require.resolve('tsx/cjs'), path.resolve(__dirname, '../../tools', tool), dir, ...args,
    ], { encoding: 'utf8' });
    function frame(name, meta, body = []) {
        const message = gate.fromObject({ meta, body: Buffer.from(body) });
        fs.writeFileSync(path.join(dir, name), gate.encode(message).finish());
    }
    const meta = { service_name: service, method_name: 'GetSolarTermsV2', client_seq: '9007199254740993' };
    frame('000001-send.bin', { ...meta, message_type: 1 });
    frame('000002-recv.bin', { message_type: 2, service_name: 'unrelated.Service', method_name: 'Login' }, [255]);
    const event = root.lookupType('gatepb.EventMessage');
    frame('000004-recv.bin', { message_type: 3 }, event.encode({ message_type: 'otherpb.OtherNotify', body: Buffer.from([8, 1]) }).finish());
    frame('000005-recv.bin', { message_type: 3 }, event.encode({ message_type: 'gamepb.solartermspb.SolarTermsV2StatusNotify', body: Buffer.alloc(0) }).finish());
    // server_time = 100, default_event_id = 406.
    frame('000003-recv.bin', { ...meta, message_type: 2 }, [16, 100, 24, 150, 3]);
    const filter = `--service=${service}`;
    const summary = cli(decoder, '--all', '--summary');
    assert.equal(summary.status, 0, summary.stderr);
    const frames = summary.stdout.trim().split(/\r?\n/).map(line => JSON.parse(line));
    assert.equal(frames.length, 5);
    assert.ok(frames.every(v => !('bodyHex' in v) && !('raw' in v) && !('known' in v)));
    assert.equal(frames[0].clientSeq, meta.client_seq);
    assert.equal(frames[3].event, 'otherpb.OtherNotify');
    const result = cli(decoder, filter, 'GetSolarTermsV2');
    assert.equal(result.status, 0, result.stderr);
    const pair = result.stdout.trim().split(/\r?\n/).map(line => JSON.parse(line));
    assert.deepEqual(pair.map(v => v.direction), ['SEND', 'RECV']);
    assert.equal(pair[1].known.default_event_id, '406');
    assert.equal(pair.length, 2);
    const audit = cli(auditor, filter);
    assert.notEqual(audit.status, 0);
    assert.match(audit.stderr, /missing notify type/);
    const auditRpc = cli(auditor, '--service=gamepb.solartermspb.SolarTermsV2Service');
    assert.notEqual(auditRpc.status, 0);

    assert.notEqual(cli(auditor, '--service=Missing').status, 0);
    assert.notEqual(cli(decoder, '--summmary').status, 0);
    frame('000006-recv.bin', { ...meta, message_type: 2, error_code: 5 });
    const failure = cli(auditor, filter);
    assert.notEqual(failure.status, 0);
    assert.match(failure.stderr, /gateway error 5/);
});
