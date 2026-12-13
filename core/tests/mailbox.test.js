const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');
const protobuf = require('protobufjs');

// 离线使用项目协议定义，网关和账号均为独立夹具。使用内存 TypeScript 转译，
// 让测试不依赖 tsx/esbuild 启动子进程。
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => {
    const source = require('node:fs').readFileSync(filename, 'utf8');
    const output = ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText;
    module._compile(output, filename);
};
const root = new protobuf.Root().loadSync(path.join(__dirname, '../src/proto/emailpb.proto'), { keepCase: true });
const types = {};
for (const name of ['GetEmailListRequest', 'GetEmailListReply', 'ReadEmailRequest', 'ReadEmailReply', 'ClaimEmailRequest', 'ClaimEmailReply']) {
    types[name] = root.lookupType(`gamepb.emailpb.${name}`);
}
const encode = (type, value) => types[type].encode(types[type].fromObject(value)).finish();
const calls = [];
const mail = { id: 'A', title: '每日任务奖励补发', subtitle: '邮件补发', mail_type: 2, has_reward: true, sent_at: 1797004802 };
let failNext = false;
async function sendMsgAsync(_service, method, body) {
    calls.push([method, Buffer.from(body).toString('hex')]);
    if (failNext) {
        failNext = false;
        throw new Error('fixture error');
    }
    if (method === 'GetEmailList') {
        const { scene_id, box_type } = types.GetEmailListRequest.decode(body);
        if (scene_id !== 2 || box_type !== 2) return { body: Buffer.alloc(0) };
        return { body: encode('GetEmailListReply', { emails: [mail, { ...mail, id: 'B', claimed: true }, { id: 'C' }] }) };
    }
    if (method === 'ReadEmail') {
        const { email_id } = types.ReadEmailRequest.decode(body);
        if (email_id === 'C') return { body: Buffer.alloc(0) };
        // 按 v2.0 §6.2 独立构造详情，防止误复用列表项的 f4 / f7 / f8。
        const detail = protobuf.Writer.create().uint32(10).string('A').uint32(16).int32(2)
            .uint32(26).string('密友通知').uint32(34).string('好友已同意申请')
            .uint32(48).int64(1797091076).uint32(56).int64(1797255476)
            .uint32(64).bool(true).uint32(74).string('closefriend.acceptApply').finish();
        return { body: protobuf.Writer.create().uint32(10).bytes(detail).finish() };
    }
    assert.equal(method, 'ClaimEmail');
    return { body: encode('ClaimEmailReply', { items: [{ id: 1001, count: 10 }] }) };
}
require.cache[require.resolve('../src/utils/network')] = { exports: { sendMsgAsync } };
require.cache[require.resolve('../src/utils/proto')] = { exports: { types } };
require.cache[require.resolve('../src/utils/utils')] = {
    exports: {
        toNum: Number, getSystemDateKey: () => 'test', log: () => {},
        getSystemClockMinutes: () => 600, getServerTimeSec: () => 1797004802,
    },
};
const email = require('../src/services/email');

test('农场通知邮件的 28 字节编号编码为 34 字节读信请求', () => {
    const emailId = 'A'.repeat(28);
    const wire = encode('ReadEmailRequest', { box_type: 2, email_id: emailId, scene_id: 1 });
    assert.equal(wire.length, 34);
    assert.equal(wire.toString('hex'), `0802121c${'41'.repeat(28)}1801`);
});

test('两个场景各两种箱型，空业务体与未领取标记缺省', async () => {
    calls.length = 0;
    for (const [box, scene] of [[1, 1], [2, 1], [1, 2]]) assert.deepEqual(await email.getMailbox(box, scene), []);
    const list = await email.getMailbox(2, 2);
    assert.deepEqual(calls.map(call => call[1]), ['08011001', '08021001', '08011002', '08021002']);
    assert.deepEqual(list[0], { id: 'A', title: mail.title, subtitle: mail.subtitle, hasReward: true, claimed: false, sentAt: mail.sent_at });
    assert.equal(list[1].claimed, true);
    assert.equal(list[2].hasReward, false);
});

test('手动读信独立传递箱型、邮件编号、场景，仅读取一次详情', async () => {
    calls.length = 0;
    const read = email.readMailbox(2, 2, 'A');
    await assert.rejects(email.claimMailbox(2, 2, 'A'), /其他请求/);
    assert.deepEqual(await read, {
        id: 'A', mailType: 2, title: '密友通知', content: '好友已同意申请',
        sentAt: 1797091076, expireAt: 1797255476, read: true, templateKey: 'closefriend.acceptApply',
    });
    assert.deepEqual(calls, [['GetEmailList', '08021002'], ['ReadEmail', '08021201411802']]);
});

test('读信拦截无效参数，详情缺失或编号不符时释放邮箱锁', async () => {
    calls.length = 0;
    for (const args of [[3, 1, 'A'], [2, 0, 'A'], [2, 1, ' '], [2, 1, 'A'.repeat(257)]]) {
        await assert.rejects(email.readMailbox(...args), /无效/);
    }
    assert.equal(calls.length, 0);
    await assert.rejects(email.readMailbox(2, 1, 'A'), /不存在/);
    await assert.rejects(email.readMailbox(1, 2, 'A'), /不存在/);
    assert.deepEqual(calls, [['GetEmailList', '08021001'], ['GetEmailList', '08011002']]);
    await assert.rejects(email.readMailbox(2, 2, 'C'), /详情/);
    await assert.rejects(email.readMailbox(2, 2, 'B'), /详情/);
    assert.deepEqual(await email.getMailbox(1, 1), []);
});

test('手动领取先重新查箱；错场景、错箱、已领取、无附件和无效编号都不写入', async () => {
    calls.length = 0;
    for (const args of [[2, 1, 'A'], [1, 2, 'A'], [2, 2, 'B'], [2, 2, 'C'], [2, 2, 'D'], [2, 2, ' '], [3, 2, 'A']]) {
        await assert.rejects(email.claimMailbox(...args));
    }
    assert.ok(calls.every(([method]) => method === 'GetEmailList'));
    assert.deepEqual(await email.claimMailbox(2, 2, 'A'), { summary: '金币10' });
    assert.deepEqual(calls.slice(-2), [['GetEmailList', '08021002'], ['ClaimEmail', '0802120141']]);
});

test('隔离手动和自动检查，释放失败锁，重复请求只发送一笔领取', async () => {
    failNext = true;
    await assert.rejects(email.getMailbox(1, 1), /fixture error/);
    calls.length = 0;
    const claim = email.claimMailbox(2, 2, 'A');
    const duplicate = email.claimMailbox(2, 2, 'A');
    const auto = email.checkAndClaimEmails(true);
    await assert.rejects(duplicate, /其他请求/);
    assert.equal((await auto).skipped, 'running');
    await claim;
    assert.equal(calls.length, 2);
    assert.deepEqual(await email.getMailbox(1, 1), []);
});

test('列表、读信与领取限制当前用户的账号并严格校验参数', async () => {
    require.cache[require.resolve('../src/models/store')] = { exports: {} };
    require.cache[require.resolve('../src/models/user-store')] = { exports: {} };
    const { mountMailboxRoutes } = require('../src/controllers/admin/mailbox-routes');
    const routes = {};
    const provider = {
        getAccounts: () => ({ accounts: [{ id: 'a', ownerId: 'test' }, { id: 'b', ownerId: 'other' }] }),
        getMailbox: (...args) => args,
        readMailbox: (...args) => args,
        claimMailbox: (...args) => args,
    };
    mountMailboxRoutes({ get: (key, fn) => { routes[key] = fn; }, post: (key, fn) => { routes[key] = fn; } }, { provider });
    assert.deepEqual(Object.keys(routes).sort(), ['/api/mailbox', '/api/mailbox/claim', '/api/mailbox/read']);
    async function request(account, args, action = '') {
        const result = { status: 200 };
        await routes[`/api/mailbox${action}`]({
            user: { id: 'test' }, headers: { 'x-account-id': account }, query: args, body: args,
        }, {
            setHeader: (name, value) => { result[name] = value; },
            status(code) { result.status = code; return this; },
            json(data) { result.body = data; },
        });
        assert.equal(result['Cache-Control'], 'no-store');
        return result;
    }
    const params = { sceneId: '2', boxType: '1' };
    assert.equal((await request('b', params)).status, 400);
    assert.equal((await request('a', { ...params, boxType: ['1'] })).status, 400);
    assert.deepEqual((await request('a', params)).body.data, ['a', 1, 2]);
    for (const action of ['/read', '/claim']) {
        assert.equal((await request('a', params, action)).status, 400);
        assert.equal((await request('b', { ...params, emailId: 'A' }, action)).status, 400);
        assert.deepEqual((await request('a', { ...params, emailId: 'A' }, action)).body.data, ['a', 1, 2, 'A']);
    }
});
