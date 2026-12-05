const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { loadProto, types } = require('../dist/utils/proto');

function notifyHarness() {
    const filename = path.resolve(__dirname, '../dist/utils/network.js');
    const realRequire = createRequire(filename);
    const module = { exports: {} };
    vm.runInNewContext(`${fs.readFileSync(filename, 'utf8')}\nmodule.exports.handleFixtureNotify = handleNotify;`, {
        require: realRequire, module, exports: module.exports, Buffer, console, process, URL, URLSearchParams,
    }, { filename });
    return module.exports;
}

test('both direct and hosted handleNotify path emits a decoded new-email event', async () => {
    await loadProto();
    const network = notifyHarness();
    const emails = [];
    network.networkEvents.on('newEmail', mail => emails.push(mail));
    const email = { id: 'giftcode_fixture_0', mail_type: 1, title: '礼包码奖励', has_reward: true, sent_at: '1796314945' };
    const eventBody = types.NewEmailNotify.encode({ email }).finish();
    network.handleFixtureNotify({ body: types.EventMessage.encode({
        message_type: 'gamepb.emailpb.NewEmailNotify', body: eventBody,
    }).finish() });
    assert.equal(emails.length, 1);
    assert.equal(emails[0].id, email.id);
    assert.equal(emails[0].title, email.title);
    assert.equal(emails[0].sent_at.toString(), email.sent_at);

    // An empty/malformed notification or a similarly named event must not confirm.
    for (const body of [Buffer.alloc(0), Buffer.from([255]), types.NewEmailNotify.encode({}).finish()]) {
        network.handleFixtureNotify({ body: types.EventMessage.encode({ message_type: 'gamepb.emailpb.NewEmailNotify', body }).finish() });
    }
    network.handleFixtureNotify({ body: types.EventMessage.encode({ message_type: 'other.NewEmailNotify', body: eventBody }).finish() });
    assert.equal(emails.length, 1);
    network.networkEvents.removeAllListeners();
});
