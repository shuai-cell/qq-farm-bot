const test = require('node:test');
const assert = require('node:assert/strict');
const { createQingMeiActivityService } = require('../dist/services/activity-center/qingmei');

const NOW = 1000;

function buildService(windows, overrides = {}) {
    const calls = [];
    const types = {
        QueryActivityRequest: {
            create: payload => payload,
            encode: payload => ({ finish: () => Buffer.from(JSON.stringify(payload)) }),
        },
        ActivityOperateReply: { decode: () => ({ data: { activity: null, qingmei_brew: {} } }) },
    };
    const activityWindowIsActive = (activity) => {
        const begin = Number(activity?.beginTime ?? activity?.begin_time ?? 0);
        const end = Number(activity?.endTime ?? activity?.end_time ?? 0);
        return (begin <= 0 || NOW >= begin) && (end <= 0 || NOW <= end);
    };
    const service = createQingMeiActivityService({
        types,
        sendMsgAsync: async (serviceName, method, body) => {
            calls.push({ serviceName, method, payload: JSON.parse(body.toString('utf8')) });
            return { body: Buffer.from('reply') };
        },
        GatewayError: class GatewayError extends Error {},
        getBag: async () => ({}),
        getBagItems: () => [],
        getUserState: () => ({ gid: 10001 }),
        getMutantEffectsByIds: () => [],
        getActivityWindows: async () => windows.map(window => ({ ...window })),
        getSystemDateKey: () => '2026-12-19',
        reportActivityShare: async () => undefined,
        int64String: value => (value == null ? '0' : String(value)),
        int64Number: value => Number(value) || 0,
        bytesToText: () => '',
        itemDto: value => value || {},
        textContent: () => ({ title: '', paragraphs: [] }),
        businessError: (code, message) => Object.assign(new Error(message), { code }),
        positiveDecimal: value => String(value),
        activityWindowIsActive,
        serializeMutation: operation => operation(),
        getActivityCenterSnapshot: async () => ({}),
        getMallCatalog: async () => ({ goods: [] }),
        getAutomation: () => ({}),
        dailyActionLedger: () => ({ attempted: () => false, markAttempt: () => undefined, read: () => ({}) }),
        ...overrides,
    });
    return { service, calls };
}

test('Qing Mei hides expired 2026 and legacy instances without querying the game', async () => {
    const { service, calls } = buildService([
        { id: '2026121700', beginTime: 100, endTime: 200 },
        { id: '2026121701', beginTime: 100, endTime: 200 },
        { id: '2026121702', beginTime: 100, endTime: 200 },
        { id: '2026081200', beginTime: 100, endTime: 200 },
        { id: '2026081201', beginTime: 100, endTime: 200 },
        { id: '2026081202', beginTime: 100, endTime: 200 },
    ]);
    assert.equal(await service.getCurrentQingMeiActivity(), null);
    assert.equal(calls.length, 0);
});

test('Qing Mei selects the active 2026 instance instead of the expired legacy instance', async () => {
    const { service, calls } = buildService([
        { id: '2026121700', beginTime: 100, endTime: 2000 },
        { id: '2026081200', beginTime: 100, endTime: 200 },
        { id: '2026081201', beginTime: 100, endTime: 200 },
        { id: '2026081202', beginTime: 100, endTime: 200 },
    ]);
    const activity = await service.getCurrentQingMeiActivity();
    assert.ok(activity);
    assert.equal(activity.activityId, '2026121702');
    assert.equal(activity.dailyActivityId, '2026121701');
    assert.equal(activity.title, '琼酿换万金');
    assert.equal(activity.ingredientName, '黑布林');
    assert.equal(activity.currencyName, '金豆');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].payload.activity_id, '2026121702');
    assert.equal(calls[0].payload.operate_type, 7);
});

test('Qing Mei returns the activity while only its brew sub-window remains active', async () => {
    const { service, calls } = buildService([
        { id: '2026121700', beginTime: 100, endTime: 200 },
        { id: '2026121701', beginTime: 100, endTime: 200 },
        { id: '2026121702', beginTime: 100, endTime: 2000 },
    ]);
    const activity = await service.getCurrentQingMeiActivity();
    assert.ok(activity);
    assert.equal(activity.activityId, '2026121702');
    assert.equal(calls.length, 1);
});
