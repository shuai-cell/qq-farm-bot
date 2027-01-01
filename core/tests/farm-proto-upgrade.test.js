const assert = require('node:assert/strict');
const test = require('node:test');

const { loadProto, types } = require('../dist/utils/proto');

test.before(async () => {
    await loadProto();
});

function roundTrip(type, value) {
    return type.decode(type.encode(value).finish());
}

test('LandInfo Buff round-trips all six official fields', () => {
    const values = {
        plant_mutant_bonus: 4,
        bp_exp_bonus: 5,
        plant_mutant_exp_bonus: 6,
    };
    const exactFieldBytes = types.AllLandsReply.encode({ lands: [{ buff: values }] }).finish();
    assert.equal(Buffer.from(exactFieldBytes).toString('hex'), '0a084a06200428053006');

    const decoded = roundTrip(types.AllLandsReply, {
        lands: [{
            id: 7,
            buff: {
                plant_yield_bonus: 1,
                planting_time_reduction: 2,
                plant_exp_bonus: 3,
                plant_mutant_bonus: 4,
                bp_exp_bonus: 5,
                plant_mutant_exp_bonus: 6,
            },
        }],
    });
    const buff = decoded.lands[0].buff;
    assert.deepEqual([
        Number(buff.plant_yield_bonus),
        Number(buff.planting_time_reduction),
        Number(buff.plant_exp_bonus),
        Number(buff.plant_mutant_bonus),
        Number(buff.bp_exp_bonus),
        Number(buff.plant_mutant_exp_bonus),
    ], [1, 2, 3, 4, 5, 6]);
});

test('AllLands field 3 and FarmSocialEventsNotify use FarmSocialEventInfo', () => {
    const event = {
        item_id: 6011,
        owner_id: 17,
        put_time: 1796494578,
        expire_at: 1796753778,
        phase: 2,
        state_at: 3,
        state_until: 4,
    };
    const landsReply = roundTrip(types.AllLandsReply, { farm_social_events: [event] });
    const notify = roundTrip(types.FarmSocialEventsNotify, {
        farm_social_events: [event],
        host_gid: 23,
        host_type: 1,
    });
    for (const decoded of [landsReply.farm_social_events[0], notify.farm_social_events[0]]) {
        assert.deepEqual([
            Number(decoded.item_id),
            Number(decoded.owner_id),
            Number(decoded.put_time),
            Number(decoded.expire_at),
            Number(decoded.phase),
            Number(decoded.state_at),
            Number(decoded.state_until),
        ], [6011, 17, 1796494578, 1796753778, 2, 3, 4]);
    }
    assert.equal(Number(notify.host_gid), 23);
    assert.equal(Number(notify.host_type), 1);
    const landsNotify = roundTrip(types.LandsNotify, { lands: [{ id: 7 }], host_gid: 23, host_type: 2 });
    assert.equal(Number(landsNotify.lands[0].id), 7);
    assert.equal(Number(landsNotify.host_gid), 23);
    assert.equal(Number(landsNotify.host_type), 2);
});

test('FarmingRequest uses official field names and packed farm social item IDs', () => {
    const body = types.FarmingRequest.encode({
        land_ids: [5],
        host_gid: 9,
        host_type: 1,
        reason: 2,
        clear_farm_social_item_ids: [5005],
    }).finish();
    assert.equal(Buffer.from(body).toString('hex'), '0a01051009180120022a028d27');
    const decoded = types.FarmingRequest.decode(body);
    assert.equal(Number(decoded.host_type), 1);
    assert.equal(Number(decoded.reason), 2);
    assert.deepEqual(Array.from(decoded.clear_farm_social_item_ids, Number), [5005]);
});

test('FarmingReply field 3 decodes LandOpDrop repeated rewards and field 4 FarmReward', () => {
    // Captured 001034 contains repeated field-3 LandOpDrop messages with only land_id populated.
    // Use synthetic IDs while preserving that exact message shape.
    const capturedShape = types.FarmingReply.decode(Buffer.from('1a0208071a020808', 'hex'));
    assert.equal(capturedShape.land_op_drops.length, 2);
    assert.deepEqual(capturedShape.land_op_drops.map(drop => Number(drop.land_id)), [7, 8]);

    // Synthetic identifiers also cover newer optional nested reward fields without account data.
    const body = Buffer.from('1a0808071204080510022209080b1205088d271002', 'hex');
    const decoded = types.FarmingReply.decode(body);
    assert.equal(decoded.land_op_drops.length, 1);
    assert.equal(Number(decoded.land_op_drops[0].land_id), 7);
    assert.equal(decoded.land_op_drops[0].rewards.length, 1);
    assert.equal(Number(decoded.land_op_drops[0].rewards[0].id), 5);
    assert.equal(Number(decoded.land_op_drops[0].rewards[0].count), 2);
    assert.equal(decoded.farm_rewards.length, 1);
    assert.equal(Number(decoded.farm_rewards[0].source_item_id), 11);
    assert.equal(Number(decoded.farm_rewards[0].rewards[0].id), 5005);
    assert.equal(Number(decoded.farm_rewards[0].rewards[0].count), 2);
});

test('RefreshLands request and reply round-trip', () => {
    const request = roundTrip(types.RefreshLandsRequest, {
        host_gid: 9,
        land_ids: [2, 4],
        host_type: 1,
        reason: 2,
    });
    assert.equal(Number(request.host_gid), 9);
    assert.deepEqual(Array.from(request.land_ids, Number), [2, 4]);
    assert.equal(Number(request.host_type), 1);
    assert.equal(Number(request.reason), 2);
    const reply = roundTrip(types.RefreshLandsReply, { lands: [{ id: 4 }] });
    assert.equal(Number(reply.lands[0].id), 4);
});

test('CleanSocialItems request and reply round-trip with item info', () => {
    const request = roundTrip(types.PlantCleanSocialItemsRequest, { land_ids: [4], item_ids: [301101] });
    assert.deepEqual(Array.from(request.land_ids, Number), [4]);
    assert.deepEqual(Array.from(request.item_ids, Number), [301101]);
    const reply = roundTrip(types.PlantCleanSocialItemsReply, {
        land: [{ id: 4 }],
        operation_limits: [{ id: 10015 }],
        land_op_drops: [{ land_id: 4, costs: [{ id: 301101, count: 1 }] }],
        land_social_item_info: [{ land_id: 4, items: [{ id: 301101, count: 1 }] }],
    });
    assert.equal(Number(reply.land[0].id), 4);
    assert.equal(Number(reply.operation_limits[0].id), 10015);
    assert.equal(Number(reply.land_op_drops[0].costs[0].id), 301101);
    assert.equal(Number(reply.land_social_item_info[0].land_id), 4);
    assert.equal(Number(reply.land_social_item_info[0].items[0].id), 301101);
});

test('CleanFarmSocialEvent request and reply round-trip', () => {
    const request = types.PlantCleanFarmSocialEventRequest.encode({}).finish();
    assert.equal(request.length, 0);
    const reply = roundTrip(types.PlantCleanFarmSocialEventReply, {
        cleared_events: [{ item_id: 6011, owner_id: 12 }],
        farm_rewards: [{ source_item_id: 6011, rewards: [{ id: 1001, count: 3 }] }],
    });
    assert.equal(Number(reply.cleared_events[0].item_id), 6011);
    assert.equal(Number(reply.cleared_events[0].owner_id), 12);
    assert.equal(Number(reply.farm_rewards[0].source_item_id), 6011);
    assert.equal(Number(reply.farm_rewards[0].rewards[0].id), 1001);
});

test('CheckCanOperate and CheckCanHelp request/reply pairs round-trip', () => {
    const canOperateRequest = roundTrip(types.CheckCanOperateRequest, { host_gid: 9, operation_id: 10003, host_type: 1 });
    assert.equal(Number(canOperateRequest.host_gid), 9);
    assert.equal(Number(canOperateRequest.operation_id), 10003);
    assert.equal(Number(canOperateRequest.host_type), 1);
    const canOperateReply = roundTrip(types.CheckCanOperateReply, { can_operate: true, can_steal_num: 2 });
    assert.equal(canOperateReply.can_operate, true);
    assert.equal(Number(canOperateReply.can_steal_num), 2);

    const canHelpRequest = roundTrip(types.CheckCanHelpRequest, { host_gid: 9 });
    assert.equal(Number(canHelpRequest.host_gid), 9);
    const canHelpReply = roundTrip(types.CheckCanHelpReply, { can_help_plant: true, can_help_harvest: false });
    assert.equal(canHelpReply.can_help_plant, true);
    assert.equal(canHelpReply.can_help_harvest, false);
});
