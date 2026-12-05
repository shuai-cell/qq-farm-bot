const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

function loadRanchActions() {
    const imports = {
        './transport': { rpc: async () => ({}), inScene: async run => run(null) },
        './state': {
            loadBag() {}, loadRaw() {}, snapshot() {}, balance() {}, taskList() {}, catalog() {}, market() {},
            canCatalog() {}, ranchMallCatalog() {}, canLockRanchItem() {}, resourceBalance() {}, salePrices() {}, shedAwaitingActivation() {},
        },
        './model': {
            animalMap: new Map(), cubMap: new Map(), canMap: new Map(), facilityMap: new Map(), itemMap: new Map(), taskMap: new Map(),
            error: (code, message) => Object.assign(new Error(message), { code }),
            positiveId: value => String(value), positiveCount: value => Number(value), quantity: value => String(value ?? 0),
            itemDto: item => item, sumItems: items => items, signature: () => '',
        },
        './operation-state': { forCurrentAccount: () => ({}) },
        '../stats': { recordOperation() {} },
        '../../config/ranch-automation': { RANCH_NEAR_HARVEST_MS: 600_000 },
        '../../utils/utils': { getServerTimeSec: () => 1_000 },
        './contract': { ACTIONS: ['harvest'] },
    };
    const source = fs.readFileSync(path.join(__dirname, '../dist/services/ranch/actions.js'), 'utf8');
    const module = { exports: {} };
    vm.runInNewContext(source, {
        exports: module.exports,
        module,
        require: name => {
            assert.ok(name in imports, `unexpected dependency: ${name}`);
            return imports[name];
        },
    });
    return module.exports;
}

test('ranch harvest accepts an animal ready to deliver and sends a direct harvest target', async () => {
    const { planAction } = loadRanchActions();
    const raw = { cells: { facilities: [{ instance_id: 10, ranch: { animals: [
        { ranch_inst_id: 10, animal_inst_id: 3, can_harvest: false, can_deliver: true },
    ], shelves: [] } }] }, bag: { physical_items: [], virtual_items: [] } };

    const plan = await planAction('harvest', { ranchId: 10, animalId: 3 }, raw);

    assert.deepEqual(JSON.parse(JSON.stringify(plan.payload)), {
        op: 4,
        animals: [{ ranch_inst_id: '10', animal_inst_id: 3 }],
    });
    assert.equal(plan.count, 1);
});

test('removed ranch production and share settings are not emitted, and old feed stage migrates', () => {
    const config = require('../dist/config/ranch-automation');
    const defaults = config.RANCH_AUTOMATION_DEFAULTS;
    const actions = require('../dist/services/ranch/contract').ACTIONS;

    assert.equal('ranch_produce' in defaults, false);
    assert.equal('ranch_friend_produce' in defaults, false);
    assert.equal('ranch_share' in defaults, false);
    assert.equal(actions.includes('produce'), false);
    assert.equal(actions.includes('produceFriend'), false);
    assert.equal(actions.includes('claimDailyShare'), false);
    assert.equal(config.normalizeRanchSetting('ranch_feed_normal_stage', 'to_production'), 'any');
});
