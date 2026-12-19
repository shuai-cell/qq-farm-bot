import catalog from '../../activity-data/travel-2026122501.json';

export {};

/**
 * 川蜀纪行 · 宠物旅行（活动 2026122501 / 组 2026122500，type 23）。
 *
 * 协议来自 2026-12-11 的 WebSocket 抓包，字段号见 docs/travel-protocols.md 与
 * core/src/proto/travelpb.proto。这里只做三件事：读状态、DTO 化、发动作。
 *
 * 已实测的动作：
 *   PlaceItem   出发（28B 请求，回包全量状态）
 *   SendInvite  邀请好友（uid 用 varint 字节塞进 bytes 字段）
 *   ClaimInitialItem 领初始道具（幂等）
 *
 * 12-12/13 增补：同游通过 PlaceItem 回填实时邀请记录；红点与结算分开处理。
 */



const crypto = require('node:crypto');

const ACTIVITY_ID = '2026122501';
const ACTIVITY_GROUP_ID = '2026122500';
const TRAVEL_SERVICE = 'gamepb.travelpb.TravelService';
const DOG_SERVICE = 'gamepb.dogpb.DogService';
/** 明信片卡册（赠送/索要额度、好友持卡、碎片解锁），见 cardbookpb.proto */
const CARD_BOOK_SERVICE = 'gamepb.cardbookpb.CardBookService';

/** 活动窗口：抓包实测 begin=1796954400 / end=1799510399，与界面文案 2026-12-11 ~ 2027-01-09 一致。 */
const { TRAVEL_ACTIVITY_BEGIN_SEC: ACTIVITY_BEGIN, TRAVEL_ACTIVITY_END_SEC: ACTIVITY_END, isTravelActivityActive, isTravelUid } = require('../../config/travel-activity-window');

/** 狗与食物的默认选择：配置表里 speed 最高的狗、level 1 的第一种食物。 */
const DEFAULT_DOG_ID = '90031';
const DEFAULT_FOOD_ID = '8010011';
const DEFAULT_TOY_ID = '70110003';

/**
 * 好友状态位（ListSentInvites 的 entry.field 5）。
 *
 * 2026-12-11 实测：1=可邀请 / 3=好友旅行中 / 4=疲劳中。
 * 其中 4 是 16:10 那份「疲劳中.har」里抓到的：同一个好友（风筝有风 1006806548）
 * 在前一次调用里还是 1，收回宠物后变成 4，界面按钮同步变成灰色「疲劳中」，
 * 其余字段（f14/f19/f25/f26）完全没变，所以 4 就是疲劳状态而不是别的语义。
 *
 * 注意：state=6 会长期出现在未开启同游活动的低等级好友上，在空闲账号的好友列表里也会出现
 * （见 20261213_002 抓包分析），不能表示“当前已同行”；当前同行者只认 TravelData.companions（field 11）。
 *
 * 客户端没有「状态码 → 文案」的静态配置表（TravelBase 只有 invite_minutes=60 与
 * explore_reduce_cap=2000，TravelCity/TravelDog 等表里也没有 friend state 枚举），
 * 文案是客户端硬编码的，这里按实测值同样硬编码。
 */
const FRIEND_STATE = {
    INVITABLE: 1,   // 可邀请
    TRAVELING: 3,   // 好友自己在旅行中，按钮置灰并显示已旅行时长
    FATIGUED: 4,    // 好友的宠物疲劳中，暂不可邀请
};

/** 出发后 60 分钟内可邀请同游：配置 TravelBase.invite_minutes=60，界面从 59:48 开始倒数。 */
const INVITE_WINDOW_SEC = 3600;

const cardById: Map<string, any> = new Map((catalog.cards || []).map((card: any) => [String(card.id), card]));
const cityById: Map<string, any> = new Map((catalog.cities || []).map((city: any) => [String(city.city_id), city]));
const foodById: Map<string, any> = new Map((catalog.foods || []).map((food: any) => [String(food.food_id), food]));
const toyById: Map<string, any> = new Map((catalog.toys || []).map((toy: any) => [String(toy.toy_id), toy]));
const dogById: Map<string, any> = new Map((catalog.dogs || []).map((dog: any) => [String(dog.dog_id), dog]));
const skillById: Map<string, any> = new Map((catalog.skills || []).map((skill: any) => [String(skill.skill_id), skill]));
const levelRows: any[] = (catalog.levels || []).slice().sort((a: any, b: any) => Number(a.level) - Number(b.level));
/** 解锁一张明信片要的碎片数集合：界面上显示「每张 10~60 个」用 */
const fragmentCosts: number[] = (catalog.cards || [])
    .map((card: any) => Number(card.cost) || 0)
    .filter((cost: number) => cost > 0);

/** 一张明信片可由多个城市共用，保留完整的多对多归属。 */
const cardCityNames: Map<string, string[]> = new Map();
for (const city of catalog.cities || []) {
    for (const cardId of city.card_list || []) {
        const key = String(cardId);
        const names = cardCityNames.get(key) || [];
        const name = String(city.name || '');
        if (name && !names.includes(name)) names.push(name);
        cardCityNames.set(key, names);
    }
}
const allCardIds: string[] = [];
for (const city of catalog.cities || []) {
    for (const cardId of city.card_list || []) allCardIds.push(String(cardId));
}
const uniqueCardIds: string[] = [...new Set(allCardIds)];

function createTravelService(deps: any) {
    const {
        types, sendMsgAsync, getBag, getBagItems, getServerTimeSec,
        int64String: str, int64Number: num, itemDto, businessError,
        serializeMutation,
    } = deps;

    const fail = (message: string, code = 'TRAVEL_UNAVAILABLE') => {
        throw businessError(code, message);
    };

    const requireActive = () => {
        if (!isTravelActivityActive(getServerTimeSec())) fail('川蜀纪行活动尚未开放或已经结束', 'TRAVEL_INACTIVE');
    };

    // 每个账号 Worker 只记最近一程；清红点、犬列表重排均不影响去重。
    let lastClaimedKey = '';
    // 通知与已提交但仍待入册确认的赠卡，与服务器收件箱合并展示。
    const pendingCardGifts = new Map<string, any>();
    const claimedGiftIds = new Set<string>();
    const giftIdValid = (value: unknown): value is string => typeof value === 'string'
        && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
    function rememberTravelCardGift(row: any) {
        const giftId = row?.uuid;
        const cardId = str(row?.card_id);
        if (!giftIdValid(giftId) || !cardById.has(cardId) || (num(row.field_2) && num(row.field_2) !== 1)) return;
        if (pendingCardGifts.has(giftId) || claimedGiftIds.has(giftId)) return;
        if (pendingCardGifts.size >= 100) pendingCardGifts.delete(pendingCardGifts.keys().next().value!);
        pendingCardGifts.set(giftId, {
            giftId, cardId, senderUid: str(row.sender_uid), senderName: String(row.sender_name || ''),
            createdAt: num(row.created_at), senderDogId: str(row.sender_dog_id),
            companionDogId: str(row.companion_dog_id), claimSubmitted: false,
        });
    }

    function cardRecordDto(row: any) {
        return row ? {
            id: str(row.card_id), count: num(row.count), isNew: num(row.is_new) === 1,
            obtainedAt: num(row.field_4), ownDogId: str(row.own_dog_id),
            companionDogId: str(row.companion_dog_id),
        } : null;
    }
    function settleKey(data: any): string {
        const rests = (data?.trip?.owned_dogs || []).filter((dog: any) => num(dog.state) > 0)
            .map((dog: any) => `${str(dog.dog_id)}:${str(dog.state)}`).sort();
        return `${str(data.status)}:${str(data.trip?.end_time)}:${rests.join('|')}`;
    }
    function rewardGroups(rows: any[] = []) {
        return rows.map(row => ({
            category: num(row.category),
            items: (row.entries || []).filter((entry: any) => num(entry.item?.id) > 0)
                .map((entry: any) => ({ ...itemDto(entry.item), isNew: entry.is_new === true })),
        }));
    }
    function settlementDto(detail: any) {
        if (!detail) return null;
        return {
            groups: rewardGroups(detail.groups),
            eventIds: (detail.event_ids || []).map(str),
            // 两组地点分别保留原始顺序与重复项，不推断路线。
            locations: [detail.field_6, detail.field_7].map(ids => (ids || []).map(str)),
        };
    }

    /** uid 在协议里是「bytes 里塞 varint」，不是 int64 字段，见 SendInviteRequest 注释。 */
    function encodeUidVarint(value: any): Buffer {
        let rest = BigInt(String(value));
        if (rest <= 0n) fail('好友 uid 无效', 'TRAVEL_INPUT_INVALID');
        const bytes: number[] = [];
        while (rest >= 128n) {
            bytes.push(Number(rest & 0x7fn) | 0x80);
            rest >>= 7n;
        }
        bytes.push(Number(rest));
        return Buffer.from(bytes);
    }

    async function rpc(method: string, typeName: string, replyName: string, input: any = {}): Promise<any> {
        if (['PlaceItem', 'SendInvite', 'ClaimInitialItem', 'ClaimLetter', 'ClaimSettle', 'BuyGoods', 'MarkRedDot'].includes(method)) requireActive();
        const type = types[typeName];
        if (!type) fail(`协议类型缺失: ${typeName}`, 'TRAVEL_PROTO_MISSING');
        const request = type.encode(type.fromObject(input)).finish();
        const { body, meta } = await sendMsgAsync(TRAVEL_SERVICE, method, Buffer.from(request));
        const errorCode = Number(meta?.error_code ?? 0);
        if (errorCode !== 0) {
            const detail = String(meta?.error_message || '');
            fail(`${method} 被服务端拒绝（code=${errorCode}${detail ? ` ${detail}` : ''}）`, 'TRAVEL_REJECTED');
        }
        const replyType = types[replyName];
        if (!replyType) fail(`协议类型缺失: ${replyName}`, 'TRAVEL_PROTO_MISSING');
        return replyType.decode(body);
    }

    function plainReply(reply: any): any {
        return reply && reply.data ? reply.data : reply;
    }

    /** 读一次背包：明信片、文创藏品、卡牌碎片都要用，避免同一个接口打三次。 */
    async function readBagItems(): Promise<any[] | null> {
        try {
            const bag = await getBag();
            const items = bag && getBagItems(bag);
            return Array.isArray(items) ? items : null;
        } catch {
            return null;
        }
    }

    /** 背包里的卡片集合：明信片没有单独的已收录接口，用背包数量判定。 */
    function ownedCardIds(items: any[]): Set<string> {
        return new Set(items
            .filter((item: any) => cardById.has(str(item?.id)) && num(item.count) > 0)
            .map((item: any) => str(item.id)));
    }

    /** 背包里每个道具的持有数量（id → count）。 */
    function countById(items: any[]): Map<string, number> {
        const map = new Map<string, number>();
        for (const item of items) {
            const id = str(item?.id);
            if (!id || id === '0') continue;
            map.set(id, (map.get(id) || 0) + (num(item?.count) || 0));
        }
        return map;
    }

    /**
     * 当前在农场守护的宠物犬 id。
     *
     * 旅行协议本身不带守护位，只有 DogService.GetDogInfo 的 current_dog_id 有。
     * 守护中的狗不能出游（游戏里点它会弹「守护中」），所以额外读一次 DogInfo；
     * 读取失败与空看护位分开，策略不能根据未知状态换岗。
     */
    async function readGuardDogId(): Promise<string | null> {
        try {
            const type = types.GetDogInfoRequest;
            if (!type) return null;
            const request = type.encode(type.fromObject({})).finish();
            const { body, meta } = await sendMsgAsync(DOG_SERVICE, 'GetDogInfo', Buffer.from(request));
            if (Number(meta?.error_code ?? 0) !== 0) return null;
            const reply = types.GetDogInfoReply.decode(body);
            const raw = reply?.current_dog_id;
            const id = raw == null ? '' : String(str(raw));
            return id === '0' ? '' : id;
        } catch {
            return null;
        }
    }

    /**
     * 玩家卡册里已收录的明信片（CardBookService.GetCardBook）。
     *
     * 明信片是独立卡册系统，不一定出现在 ItemService.Bag 里；只读背包会把已拥有的
     * 卡全判成未收录、界面一片灰。
     *
     * 2026-12-11「图标解锁.har」实测（卡册已有 1 张「茶馆」）：
     * 请求 4B = 08011000 = {1:book_id=1, 2:0}；
     * 回包 24B = {1:[{1:1700001, 2:1, 4:1796984502, 5:1, 6:90003, 8:90031}]}。
     * 卡册 0 张时回包是 0 字节，说明只下发已拥有的卡。
     */
    async function readCardBook() {
        try {
            const type = types.CardBookGetCardBookReply;
            if (!type) return null;
            // proto3 会省略默认值 0，这里按抓包原样发送 4B 请求
            const { body, meta } = await sendMsgAsync(CARD_BOOK_SERVICE, 'GetCardBook', Buffer.from('08011000', 'hex'));
            if (Number(meta?.error_code ?? 0) !== 0)
                return null;
            const reply = type.decode(body || new Uint8Array());
            const cards: any[] = reply.cards || [];
            const claimed = new Set<number>();
            for (const row of reply.progress || []) {
                if (num(row.book_id) !== 1) continue;
                for (const id of row.claimed_reward_ids || []) claimed.add(num(id));
            }
            const owned = new Set<string>(cards.filter(row => num(row.count) > 0 && cardById.has(str(row.card_id)))
                .map(row => str(row.card_id)));
            return { cards, owned, claimed };
        } catch {
            return null;
        }
    }

    type CardBook = Awaited<ReturnType<typeof readCardBook>>;
    async function readCardBookCards() {
        return (await readCardBook())?.cards ?? null;
    }

    /**
     * 明信片每日赠送 / 索要次数（CardBookService.GetDailyQuota，空请求）。
     *
     * 2026-12-11「明信片索要和解锁2.har」实测回包 `{1:3, 2:1}`，与卡册界面
     * 「今日还可赠送 3 · 索要 1」完全一致 → 1=赠送剩余、2=索要剩余。
     * 卡册服务不可用时返回 null，不阻塞旅行主流程。
     */
    async function readCardQuota() {
        try {
            const type = types.CardBookGetDailyQuotaRequest;
            if (!type) return null;
            const request = type.encode(type.fromObject({})).finish();
            const { body, meta } = await sendMsgAsync(CARD_BOOK_SERVICE, 'GetDailyQuota', Buffer.from(request));
            if (Number(meta?.error_code ?? 0) !== 0) return null;
            const reply = types.CardBookGetDailyQuotaReply.decode(body ?? new Uint8Array());
            return {
                giveLeft: num(reply?.give_left) || 0,
                askLeft: num(reply?.ask_left) || 0,
            };
        } catch {
            return null;
        }
    }

    /**
     * 游历日记（TravelService.GetDiaries）。
     *
     * 回包 field 1 是 repeated TravelDiary，2026-12-11「xin1.har」317B 实测一条：
      *   diary_id（递增序号）、end_time、content 富文本、city/dog_name、
     *   rewards 是本次全部奖励、date_text/weather、companion_name。
     * 没日记时服务端回 0 字节，这里按空列表处理。
     *
     * content 里只有 <b> 和 <color=#rrggbb> 两种标签，服务端拆成段落给前端，
     * 避免把服务端字符串直接当 HTML 塞进 v-html。
     */
    function parseDiaryRichText(raw: string) {
        const segments: Array<{ text: string, color: string, bold: boolean }> = [];
        let bold = false;
        let color = '';
        const re = /<(\/?)(b|color)(?:=#([0-9a-fA-F]{6}))?>/g;
        let last = 0;
        let match: RegExpExecArray | null;
        while ((match = re.exec(raw))) {
            const text = raw.slice(last, match.index);
            if (text) segments.push({ text, color, bold });
            last = re.lastIndex;
            const closing = match[1] === '/';
            if (match[2] === 'b') bold = !closing;
            else color = closing ? '' : `#${match[3] || ''}`;
        }
        const tail = raw.slice(last);
        if (tail) segments.push({ text: tail, color, bold });
        return segments;
    }

    async function readDiaries() {
        try {
            const reply = await rpc('GetDiaries', 'TravelGetDiariesRequest', 'TravelGetDiariesReply', { field_1: 0 });
            const rows: any[] = Array.isArray(reply?.diaries) ? reply.diaries : [];
            return rows
                .map((row: any) => {
                    const raw = String(row.content || '');
                    const segments = parseDiaryRichText(raw);
                    const groups = rewardGroups(row.groups);
                    return {
                        diaryId: num(row.diary_id) || 0,
                        createdAt: Number(str(row.end_time) || 0),
                        segments,
                        /** 去掉标签的纯文本：列表标题用（界面显示「我和【非仙】的比熊犬…」） */
                        text: segments.map(segment => segment.text).join('').trim(),
                        city: String(row.city_name || row.city || ''),
                        cityId: str(num(row.field_16) ? row.field_16 : row.field_8),
                        secondCity: String(row.second_city || ''),
                        secondCityId: str(row.field_9),
                        dogName: String(row.dog_name || ''),
                        dogId: str(row.dog_id),
                        groups,
                        rewards: groups.flatMap(group => group.items),
                        eventIds: (row.event_ids || []).map(str),
                        dateText: String(row.date_text || ''),
                        weather: String(row.weather || ''),
                        companionName: String(row.companion_name || ''),
                        /** 有同游好友时界面打「同游」标签 */
                        together: !!String(row.companion_name || '').trim(),
                    };
                })
                .filter((row: any) => row.diaryId > 0)
                .sort((a: any, b: any) => b.createdAt - a.createdAt);
        } catch {
            return null;
        }
    }

    function cardDto(cardId: string, owned: Set<string>, records: Map<string, any> = new Map()) {
        const id = String(cardId);
        const card = cardById.get(id);
        return {
            id,
            name: String(card?.name || id),
            /** 游戏内那句文案（Card.desc，如「戏台变脸，我忍不住轻汪一声」） */
            desc: String(card?.desc || ''),
            rarity: Number(card?.rarity) || 0,
            rarityColor: String(card?.rarity_color || ''),
            /** 界面显示的星数（Card.star_level），与 ItemInfo.rarity 不是一回事 */
            star: Number(card?.star) || Number(card?.rarity) || 1,
            /** 解锁消耗的卡牌碎片数（Card.unlock_fragment_cost：10 / 20 / 60） */
            cost: Number(card?.cost) || 0,
            canExchange: card?.canExchange !== false,
            city: (cardCityNames.get(id) || []).join('、'),
            owned: owned.has(id),
            count: records.get(id)?.count ?? (owned.has(id) ? 1 : 0),
            isNew: records.get(id)?.isNew === true,
            // 卡图来自 extraRes 的 petTravelCards/img_petTravelCard_<n>（n = ItemInfo type37 下标），
            // 前端按 /activity/travel/petTravelCards/<image>.png 取图。
            image: String(card?.image || ''),
        };
    }

    // 12-13 #69 → #113：领取后行程序号和结算明细消失，地点红点仍可存在。
    function settleIsPending(data: any): boolean {
        return num(data?.status) > 0 && !!data?.settlement?.groups?.length
            && !(data.trip?.dog_states || []).some((slot: any) => [1, 2].includes(num(slot.state)))
            && lastClaimedKey !== settleKey(data);
    }

    function tripDto(data: any) {
        const trip = data?.trip || {};
        const placement = data?.placement || {};
        // field 2 = 每只狗的状态（0 空闲 / 2 旅行中），field 1 = 已解锁的狗
        const states = trip.dog_states || [];
        const traveling = states.find((slot: any) => [1, 2].includes(num(slot.state)))
            || (data?.settlement && states.find((slot: any) => num(slot.state) === 3));
        const owned = (trip.owned_dogs || []).map((slot: any) => str(slot.dog_id)).filter(Boolean);
        // str(undefined) 是 '0'（真值），不能直接 ||，这里统一过滤掉占位 0
        const pickDog = (value: any) => {
            const text = str(value);
            return text === '0' ? '' : text;
        };
        const dogId = pickDog(traveling?.dog_id) || pickDog(owned[owned.length - 1]) || DEFAULT_DOG_ID;
        const status = num(data?.status) || 0;
        // PlaceItem 回包只给 field 3/4（出发时刻），权威的 5/6（begin/end）要等下一条 GetTravelInfo。
        // 注意 int64String(缺失) 是字符串 '0'，不能用 || 做回退。
        const timeOf = (primary: any, fallback: any): number => {
            const main = Number(str(primary) || 0);
            return main > 0 ? main : Number(str(fallback) || 0);
        };
        const beginTime = timeOf(trip.begin_time, trip.field_3);
        const endTime = num(trip.end_time) || 0;
        const now = getServerTimeSec();
        const remainingSec = endTime > 0 ? Math.max(0, endTime - now) : 0;
        return {
            status,
            /** 归家后「游历结算」待领（ClaimSettle），前端与自动化都用这个判据 */
            settlePending: settleIsPending(data),
            dogId,
            dogName: dogName(dogId),
            beginTime,
            endTime,
            remainingSec,
            travelMinutes: beginTime > 0 && endTime > beginTime ? Math.round((endTime - beginTime) / 60) : 0,
            tripUuid: String(data?.trip_uuid || ''),
            food: placement.food ? itemDto(placement.food) : null,
            toy: placement.toy ? itemDto(placement.toy) : null,
            remaining: (data?.remaining || []).map(itemDto),
        };
    }

    /**
     * 宠物犬显示名。
     *
     * 以前给的是「宠物犬 90002（速度 100）」，界面上一眼看不出是哪只狗在旅行；
     * 配置表 TravelPetDog 里有 name（田园犬/牧羊犬/斑点狗/柯基/护主犬/比熊犬），
     * 直接用真实名字，速度换算成百分比后由前端在卡片上显示「旅行加快 +X%」。
     */
    function dogName(dogId: string) {
        const dog = dogById.get(String(dogId));
        const name = String(dog?.name || '').trim();
        if (name)
            return name;
        return dog ? `宠物犬 ${dogId}` : `宠物犬 ${dogId}`;
    }

    function foodDto(food: any, data: any) {
        const id = str(food.food_id);
        const entry = (data?.foods || []).find((row: any) => str(row.food_id) === id);
        const remaining = (data?.remaining || []).find((row: any) => str(row.id) === id);
        const owned = remaining ? num(remaining.count) : 0;
        const rawShop = food.shop || null;
        // TravelFoodEntry.field 8 = {field_1:4, field_2:旅行等级档位}，实测 1/6/11/16/21；
        // field 14 = {title:"最低等级", value:"30"}（value 是字符串），field 3 = 10000/20 交替，即标价。
        const tier = entry?.tier || {};
        const condition = entry?.condition || {};
        // 标价 / 货币 / goods_id 以 Goods.json（MCGoods.shop_id=3）为准；
        // 协议里的 entry_id 恰好等于 Goods.id，抓包买 30001 用的就是它。
        const shop = rawShop ? {
            goodsId: str(rawShop.goods_id || entry?.entry_id || ''),
            price: Number(rawShop.price) || 0,
            currencyId: String(rawShop.currency_id || ''),
            currency: String(rawShop.currency || ''),
            cond: String(rawShop.cond || ''),
            itemCount: Number(rawShop.item_count) || 1,
            oneBuyCount: Number(rawShop.one_buy_count) || 99,
        } : null;
        const price = Number(shop?.price) || Number(str(entry?.field_3) || 0);
        return {
            ...itemDto({ id: food.food_id, count: owned }),
            name: String(food.name || ''),
            image: String(food.icon || ''),
            rarity: Number(food.rarity) || 0,
            rarityColor: String(food.rarity_color || ''),
            desc: String(food.desc || ''),
            level: Number(food.level) || 1,
            placeMax: Number(food.place_max) || 1,
            // 单份基础时长；出发时按份数线性叠加（实测 2 份宠物香肠 = 8 小时）
            travelMinutes: Number(food.food_traveltime_min) || 0,
            tag: String(food.food_tag || ''),
            effects: String(food.effects || ''),
            unlocked: entry ? num(entry.unlocked) === 1 : false,
            owned,
            /** 解锁所需旅行等级（服务端档位字段，取不到时用配置里的段位值） */
            unlockLevel: Number(str(tier.field_2) || 0) || Number(food.level) || 1,
            unlockTitle: String(condition.title || ''),
            unlockValue: String(condition.value || ''),
            /** 单份售价：0 表示不需购买（服务端标价 10000 金币 / 20 钻石） */
            price,
            currency: String(shop?.currency || ''),
            shop,
        };
    }

    /** 领奖档位从 1 开始，进度缺省表示尚未领取，查询失败则保留未知状态。 */
    function collectionRewards(book: CardBook) {
        return catalog.collection_rewards.map((row, index) => ({
            id: index + 1,
            target: row.target,
            item: itemDto({ id: row.item_id, count: row.count }),
            state: !book ? 'unknown' : book.claimed.has(index + 1) ? 'claimed'
                : book.owned.size >= row.target ? 'claimable' : 'locked',
        }));
    }

    function collectionDto(book: CardBook, owned: Set<string>, records: Map<string, any>) {
        const cards = uniqueCardIds.map(id => cardDto(id, owned, records));
        return { total: cards.length, owned: cards.filter(card => card.owned).length, cards, rewards: collectionRewards(book) };
    }

    function cityDto(city: any, owned: Set<string>, records: Map<string, any>) {
        const cards = (city.card_list || []).map((id: any) => cardDto(String(id), owned, records));
        const name = String(city.name || '');
        return {
            id: str(city.city_id),
            name,
            desc: String(city.desc || ''),
            hidden: !!city.is_lock_hide,
            // 地点是否发现由 GetMap / 日记判定；持有跨城共享卡不点亮地图。
            discovered: false,
            cards,
            image: String(city.icon || ''),
            position: city.city_pos || { x: 0, y: 0 },
        };
    }

    function inviteDto(row: any) {
        const friend = row?.friend || {};
        const uid = str(friend.uid);
        const state = num(row?.state) || 0;
        const beginTime = Number(str(row?.begin_time) || 0);
        const endTime = Number(str(row?.end_time) || 0);
        const now = getServerTimeSec();
        return {
            uid,
            nickname: String(friend.nickname || ''),
            avatar: String(friend.avatar || ''),
            level: num(friend.level) || 0,
            state,
            beginTime,
            endTime,
            // 界面「旅行中 2时44分」显示的是已经过去的时长，不是剩余时间：
            // 实测两条好友分别为 now-begin 的 164/155 分钟，与截图 2时44分 / 2时35分完全一致。
            elapsedSec: state === FRIEND_STATE.TRAVELING && beginTime > 0 ? Math.max(0, now - beginTime) : 0,
            remainingSec: state === FRIEND_STATE.TRAVELING && endTime > 0 ? Math.max(0, endTime - now) : 0,
            invitedAt: Number(str(friend.invited_at) || 0),
            sent: num(row.sent_flag) === 1,
            gifts: (friend.gifts || []).map(itemDto),
        };
    }

    /** 收到的邀请是扁平结构：没有 friend 子消息，也没有等级字段。 */
    function receivedDto(row: any): any {
        const now = getServerTimeSec();
        const elapsedSec = num(row.elapsed_sec);
        const durationSec = num(row.duration_sec);
        const remainingSec = Math.max(0, durationSec - elapsedSec);
        return {
            tripSeq: str(row.trip_seq),
            uid: str(row?.uid),
            nickname: String(row?.nickname || ''),
            avatar: String(row?.avatar || ''),
            level: 0,
            state: num(row?.state) || 0,
            durationSec,
            durationMin: num(row?.duration_min) || 0,
            inviteUuid: String(row?.invite_uuid || ''),
            inviteCode: String(row?.invite_uuid || ''), // Web/worker 旧 DTO 名称兼容，仅指收方定向 UUID
            inviteId: str(row?.trip_seq), // Web 旧 DTO 名称兼容，仅指邀请方 trip_seq
            beginTime: now - elapsedSec,
            endTime: now + remainingSec,
            elapsedSec,
            remainingSec,
            invitedAt: 0,
            gifts: [],
        };
    }

    async function readInfo() {
        const reply = await rpc('GetTravelInfo', 'TravelGetTravelInfoReply', 'TravelGetTravelInfoReply');
        const data = reply?.data;
        if (!data) fail('服务端未返回旅行状态');
        return data;
    }

    async function readInvites() {
        const [sent, received] = await Promise.allSettled([
            rpc('ListSentInvites', 'TravelListSentInvitesReply', 'TravelListSentInvitesReply'),
            rpc('ListReceivedInvites', 'TravelListReceivedInvitesReply', 'TravelListReceivedInvitesReply'),
        ]);
        // 注意两份回包结构不同：sent 是 {friend, state, begin, end}，received 是扁平字段。
        const sentList = sent.status === 'fulfilled' ? (sent.value?.invites || []).map(inviteDto) : [];
        const receivedList = received.status === 'fulfilled' ? (received.value?.invites || []).map(receivedDto) : [];
        // 可邀请的排前面，好友旅行中次之；state=6 等其它不可邀请状态（含未开启活动的低等级好友）垫底。
        const rank: Record<number, number> = {
            [FRIEND_STATE.INVITABLE]: 0,
            [FRIEND_STATE.TRAVELING]: 1,
            [FRIEND_STATE.FATIGUED]: 2,
        };
        sentList.sort((a: any, b: any) => (rank[a.state] ?? 9) - (rank[b.state] ?? 9));
        return {
            sent: sentList,
            received: receivedList,
            sentAvailable: sent.status === 'fulfilled',
            receivedAvailable: received.status === 'fulfilled',
        };
    }

    async function getTravelActivity() {
        const [data, bag, guard, cardQuota, diaryResult, book, map, inbox] = await Promise.all([
            readInfo(), readBagItems(), readGuardDogId(), readCardQuota(), readDiaries(), readCardBook(), readTravelMapData(),
            getTravelCardInbox().catch(() => null),
        ]);
        const bagItems = bag ?? [];
        const guardDogId = guard ?? '';
        const owned = book?.owned ?? ownedCardIds(bagItems);
        const records = new Map<string, any>((book?.cards || []).map((row: any) => [str(row.card_id), cardRecordDto(row)]));
        const counts = countById(bagItems);
        const invites = await readInvites();
        const now = getServerTimeSec();
        const trip = tripDto(data);
        /** 日记里出现过的城市 = 地图上要点亮的城 */
        const diaries = diaryResult ?? [];
        const visitedCities = new Set(diaries.flatMap(row => [row.city, row.secondCity]).filter(Boolean));
        // 已解锁的宠物犬与各自状态：协议只在 trip 里下发这两份列表
        const ownedDogIds = new Set((data?.trip?.owned_dogs || []).map((slot: any) => str(slot.dog_id)));
        const dogStateMap = new Map((data?.trip?.dog_states || []).map((slot: any) => [str(slot.dog_id), num(slot.state)]));
        /**
         * trip.owned_dogs 的 field 2 是**休息结束时间戳**（不是 state）。
         * 2026-12-11 xin2.har：{90031, 1796998839} 配 state=3，正好对应界面「剩余 3时55分29秒」。
         */
        const restEndMap = new Map<string, number>(
            (data?.trip?.owned_dogs || []).map((slot: any) => [str(slot.dog_id), Number(str(slot.state) || 0)] as [string, number]),
        );
        /**
         * 同行好友：TravelData.field 11 是 repeated {uid,nickname,avatar,flag}
         * 只统计有 uid 的记录，单人出发也可能有一条仅含 flag 的占位项。
         * ListSentInvites 的 state=6 在空闲账号也可能出现，不用于当前同行者判断。
         */
        const wireCompanions = (data?.companions || [])
            .map((row: any) => ({
                uid: str(row.uid),
                nickname: String(row.nickname || ''),
                avatar: String(row.avatar || ''),
            }))
            .filter((row: any) => row.uid && row.uid !== '0');
        const companions = wireCompanions;
        const companionCount = companions.length;
        // 宠物游历等级：basic.field 1 = 等级、field 2 = 当前等级内的经验（结算 259 经验后 1→2、余 59）。
        const level = Math.max(1, num(data?.basic?.level) || 1);
        const exp = Math.max(0, num(data?.basic?.exp) || 0);
        const nextLevel = levelRows.find((row: any) => Number(row.level) === level);
        const nextLevelExp = nextLevel ? Number(nextLevel.exp) || 0 : 0;
        const inviteDeadline = trip.beginTime > 0 ? trip.beginTime + INVITE_WINDOW_SEC : 0;
        return {
            activityId: ACTIVITY_ID,
            groupId: ACTIVITY_GROUP_ID,
            title: '川蜀纪行',
            serverTime: now,
            beginTime: ACTIVITY_BEGIN,
            startTime: ACTIVITY_BEGIN,
            endTime: ACTIVITY_END,
            active: isTravelActivityActive(now),
            bagAvailable: bag !== null,
            cardBookAvailable: book !== null,
            cardCapabilities: { askCard: true, claimGift: true },
            cardInbox: inbox ?? { available: false, gifts: [...pendingCardGifts.values()], requests: [], protocolSupported: false },
            guardAvailable: guard !== null,
            warnings: [
                bag === null && '背包暂不可用',
                diaryResult === null && '游历日记读取失败',
                map === null && '游历地图读取失败，暂按日记和卡册显示',
                book === null && '卡册读取失败，未确认持卡状态',
                !inbox?.available && '卡片收件箱可能不完整',
                guard === null && '看护状态读取失败',
                !invites.sentAvailable && '同游好友读取失败',
                !invites.receivedAvailable && '收到的邀请读取失败',
            ].filter(Boolean),
            trip,
            settlePending: trip.settlePending,
            settlement: trip.settlePending ? settlementDto(data.settlement) : null,
            redDots: redDotDto(data.red_dots),
            /** 宠物游历等级与经验（basic.field 1/2）；等级决定食物解锁段位 */
            level,
            exp,
            nextLevelExp,
            /** 等级解锁的宠物特长（levels[].unlock_skill_ids） */
            levelSkills: (nextLevel?.unlock_skill_ids == null
                ? []
                : String(nextLevel.unlock_skill_ids).split(';').filter(Boolean))
                .map((id: string) => ({
                    id,
                    name: String(skillById.get(id)?.name || id),
                    desc: String(skillById.get(id)?.desc || ''),
                })),
            /** 当前守护中的宠物犬 id；非空时对应狗卡片要显示「守护中」并提供收回 */
            guardDogId,
            dogs: (catalog.dogs || []).map((dog: any) => ({
                id: str(dog.dog_id),
                name: String(dog.name || ''),
                rarity: Number(itemDto({ id: dog.dog_id, count: 1 })?.rarity) || 0,
                speed: Number(dog.speed) || 0,
                skills: String(dog.skill_ids || '').split(';').filter(Boolean),
                /** 技能 id → 名称/说明（900 长见识 / 901 导航仪 / 9002101 不白来 / 9003101 伴手礼） */
                skillList: String(dog.skill_ids || '').split(';').filter(Boolean).map((id: string) => ({
                    id,
                    name: String(skillById.get(id)?.name || id),
                    desc: String(skillById.get(id)?.desc || ''),
                })),
                skillDesc: String(dog.skill_desc || ''),
                /** 界面「旅行加快 +1% / +2% / +5%」= speed / 100 */
                speedBonus: Math.round((Number(dog.speed) || 0) / 100 * 10) / 10,
                image: String(dog.icon || ''),
                // 协议只在 trip.field 1 下发「已拥有的宠物犬」，不在列表里的就是没解锁
                unlocked: ownedDogIds.has(str(dog.dog_id)),
                /**
                 * trip.field 2 的每只狗状态（2026-12-11 多份抓包实测）：
                 * 0 空闲 / 2 旅行中 / 3 休息中（旅行回来要歇，界面有倒计时，期间不能出游）。
                 * 4 未在自家宠物上出现过，按好友侧枚举（4=疲劳中）同义处理，仅作展示。
                 */
                state: dogStateMap.get(str(dog.dog_id)) ?? 0,
                busy: [1, 2].includes(Number(dogStateMap.get(str(dog.dog_id)))),
                resting: (dogStateMap.get(str(dog.dog_id)) ?? 0) === 3,
                /** 休息结束时间戳（trip.owned_dogs.field 2），0 表示不在休息 */
                restEndTime: restEndMap.get(str(dog.dog_id)) || 0,
                restRemainingSec: Math.max(0, (restEndMap.get(str(dog.dog_id)) || 0) - now),
                pendingClaim: false,
                fatigued: (dogStateMap.get(str(dog.dog_id)) ?? 0) === 4,
                /** 正在农场守护：必须先收回才能出游（DogService.WithdrawDog） */
                guarding: guardDogId === str(dog.dog_id),
                shop: dog.shop || null,
            })),
            foods: (catalog.foods || []).map((food: any) => foodDto(food, data)),
            // 玩具库存和食物同源于 data.remaining（实测 70110003×2），
            // 之前写死 count:1 导致界面既不显示库存、也判不出没货。
            toys: (catalog.toys || []).map((toy: any) => ({
                ...itemDto({ id: toy.toy_id, count: (() => {
                    const row = (data?.remaining || []).find((item: any) => str(item?.id) === str(toy.toy_id));
                    return row ? num(row.count) : 0;
                })() }),
                name: String(toy.name || ''),
                image: String(toy.icon || ''),
                rarity: Number(toy.rarity) || 0,
                type: String(toy.toy_type || ''),
                desc: String(toy.desc || ''),
            })),
            cities: (catalog.cities || []).map((city: any) => {
                const dto = cityDto(city, owned, records);
                const mapCity = map?.find((row: any) => row.id === dto.id);
                return {
                    ...dto,
                    discovered: !!mapCity || visitedCities.has(dto.name),
                    visitCount: mapCity?.visitCount || 0,
                    isNew: mapCity?.isNew || false,
                    firstDiscoveredAt: mapCity?.firstDiscoveredAt || 0,
                    eventCardIds: mapCity?.cardIds || [],
                };
            }),
            initialItems: (data?.field_10?.items || []).map(itemDto),
            initialItemsPending: (data?.field_10?.items || []).length > 0,
            /** 游历日记：界面上是「日记」本子，条目按时间倒序 */
            diaries,
            collection: collectionDto(book, owned, records),
            /**
             * 宠物寄回来的信（TravelData.field 9）。抓包一例：
             * {state:1, letter_id:5, created_at, rewards:[1005×20], dog_id:90003, begin_time}
             */
            letters: (data?.letters || []).map((letter: any) => {
                const dogId = str(letter.dog_id);
                return {
                    state: num(letter.state) || 0,
                    letterId: str(letter.letter_id),
                    createdAt: Number(str(letter.created_at) || 0),
                    beginTime: Number(str(letter.begin_time) || 0),
                    dogId,
                    dogName: dogName(dogId),
                    rewards: (letter.rewards || []).map((item: any) => ({
                        id: str(item.id),
                        count: num(item.count),
                        name: String(catalog.item_names?.[str(item.id)] || ''),
                    })),
                };
            }),
            /** 文创藏品（旅行纪念第二个 tab「蜀不胜数」，ItemInfo type35 组 6） */
            collections: (catalog.collections || []).map((row: any) => {
                const id = str(row.id);
                const held = counts.get(id) || 0;
                const city = String(row.city || '');
                return {
                    id,
                    name: String(row.name || ''),
                    desc: String(row.desc || ''),
                    effectDesc: String(row.effect_desc || ''),
                    rarity: Number(row.rarity) || 0,
                    rarityColor: String(row.rarity_color || ''),
                    series: String(row.series || ''),
                    // 素材在 extraRes 的 collectIcon/ 下，前端按前缀找目录
                    image: String(row.icon || ''),
                    /** 出自哪个城市：TravelCity.collect_list 里挂着这件的城（实测熊猫基地） */
                    city,
                    /** 获取途径文案：详情弹层直接用，避免前端再拼一遍 */
                    wayDesc: city ? `在川蜀·${city}旅行中有机会带回` : '川蜀旅途中随机获得',
                    owned: held > 0,
                    count: held,
                };
            }),
            /** 卡牌碎片·川蜀（ItemInfo 1010）：明信片册顶部的持有数 */
            cardChip: {
                id: str(catalog.card_chip?.id || '1010'),
                name: String(catalog.card_chip?.name || '卡牌碎片·川蜀'),
                desc: String(catalog.card_chip?.desc || ''),
                image: String(catalog.card_chip?.icon || ''),
                count: counts.get(str(catalog.card_chip?.id || '1010')) || 0,
                /** 解锁一张明信片需要的碎片区间（Card.unlock_fragment_cost：10/20/60） */
                minCost: fragmentCosts.length ? Math.min(...fragmentCosts) : 0,
                maxCost: fragmentCosts.length ? Math.max(...fragmentCosts) : 0,
            },
            /** 每日赠送 / 索要次数（CardBookService.GetDailyQuota）；读不到时为 null */
            cardQuota,
            /** 行囊购买弹层的钱包余额：1001 金币 / 1004 钻石 / 1005 金豆豆 */
            wallet: {
                gold: counts.get('1001') || 0,
                diamond: counts.get('1004') || 0,
                goldBean: counts.get('1005') || 0,
            },
            /**
             * 宠物寄信的信纸模板（catalog.letters），与「游历日记」不是一回事：
             * 日记是每次旅行结束生成的记录（GetDiaries），这里只是信纸样式表。
             */
            letterTemplates: (catalog.letters || []).map((letter: any) => ({
                id: str(letter.letter_id),
                content: String(letter.content || ''),
                rewards: String(letter.rewards || ''),
            })),
            invites: {
                ...invites,
                /** 正在同游的好友（TravelData.field 11，兜底用 ListSentInvites state=6） */
                companions,
                inviteCode: String(data?.trip_uuid || ''),
                tripUuid: String(data?.trip_uuid || ''),
                companionCount,
                alreadyCompanion: companionCount > 0,
                inviteWindowSec: INVITE_WINDOW_SEC,
                inviteDeadline,
                // TravelData.status 是行程序号（第 2 次出发=2），不能拿来判「旅行中」；
                // 用出发/结束时刻判：正在旅行且出发未超 1 小时窗口才可邀请。
                inviteOpen: trip.beginTime > 0 && trip.beginTime <= now
                    && now < trip.endTime
                    && inviteDeadline > now,
            },
            capabilities: {
                place: true,
                claimInitial: (data?.field_10?.items || []).length > 0,
                invite: true,
            },
        };
    }

    /**
     * 出发：食物 + 玩具（可不带）+ 狗。数量固定按 1 投入，服务端回包给出实际剩余。
     *
     * 玩具是可选行囊位：自动化在「玩具库存全为 0」时不带玩具出发，
     * 所以这里允许 toyId 为空串 / 0 / null，空值时请求里直接省略 toy 子消息。
     */
    function normalizePlaceInput(input: any) {
        const foodId = str(input?.foodId) || DEFAULT_FOOD_ID;
        const rawToy = input?.toyId == null ? '' : str(input.toyId);
        const toyId = rawToy === '0' ? '' : rawToy;
        const dogId = str(input?.dogId) || DEFAULT_DOG_ID;
        if (!foodById.has(foodId)) fail('食物不存在', 'TRAVEL_INPUT_INVALID');
        if (toyId && !toyById.has(toyId)) fail('玩具不存在', 'TRAVEL_INPUT_INVALID');
        if (!dogById.has(dogId)) fail('宠物犬不存在', 'TRAVEL_INPUT_INVALID');
        return {
            foodId,
            toyId,
            dogId,
            foodCount: Math.max(1, num(input?.foodCount) || 1),
            toyCount: toyId ? Math.max(1, num(input?.toyCount) || 1) : 0,
        };
    }

    async function placeItem(input: any) {
        const picking = normalizePlaceInput(input);
        // 守护中的狗不能出游：界面会先调 WithdrawDog 收回（DogService），
        // 这里不再额外读一次 DogInfo，避免每次出发多一发 RPC。
        // 同游出发时重新读取邀请，标识来自收到的记录，不信任客户端传入的槽位。
        // 注意 str(undefined) 会给出 '0'，这里必须显式判空，否则单人出发会被当成 uid 非法。
        const rawCompanion = input?.companionUid == null ? '' : String(input.companionUid).trim();
        const companionUid = rawCompanion === '0' ? '' : rawCompanion;
        const inviteUuid = companionUid ? String(input?.inviteUuid || input?.inviteCode || '') : '';
        if (companionUid && !isTravelUid(companionUid))
            fail('同游好友 uid 无效', 'TRAVEL_INPUT_INVALID');
        if (companionUid && !inviteUuid)
            fail('同游出发缺少定向邀请码', 'TRAVEL_INPUT_INVALID');
        return serializeMutation(async () => {
            requireActive();
            let tripSeq = '0';
            if (companionUid) {
                const received = await rpc('ListReceivedInvites', 'TravelListReceivedInvitesReply', 'TravelListReceivedInvitesReply');
                const matches = (received.invites || []).map(receivedDto).filter((row: any) =>
                    row.uid === companionUid && row.inviteUuid === inviteUuid && row.state === 1
                    && row.remainingSec > 0 && /^[1-9]\d*$/.test(row.tripSeq));
                if (matches.length !== 1) fail('同游邀请已处理、已过期或信息不完整，请刷新', 'TRAVEL_INVITE_CLOSED');
                tripSeq = matches[0].tripSeq;
            }
            const reply = await rpc('PlaceItem', 'TravelPlaceItemRequest', 'TravelPlaceItemReply', {
                food: { id: picking.foodId, count: picking.foodCount },
                // 没玩具就不发这个子消息：proto3 会省略 undefined，服务端按空行囊位处理。
                toy: picking.toyId ? { id: picking.toyId, count: picking.toyCount } : undefined,
                dog_id: picking.dogId,
                companion_uid: companionUid || 0,
                trip_seq: tripSeq,
                invite_uuid: companionUid ? inviteUuid : '',
            });
            const data = plainReply(reply);
            // TravelData.status（field 3）是行程序号不是状态枚举：第 1 次旅行中=1、
            // 领完结算=0、第 2 次出发=2。拿它判成败会把一天内的第 2 次出发
            // 误报成「出发未被服务端接受」（2026-12-12 实测，服务端已受理）。
            // 出发是否被受理看 trip 的出发/结束时刻（PlaceItem 回包写 trip field_3/4）
            // 或狗已进入旅行态；真正被拒绝时 rpc 层会抛网关错误码，走不到这里。
            const trip = data?.trip || {};
            const departed = [trip.field_3, trip.field_4, trip.begin_time, trip.end_time]
                .some((value: any) => Number(str(value) || 0) > 0)
                || (Array.isArray(trip.dog_states)
                    && trip.dog_states.some((slot: any) => num(slot?.state) === 2));
            if (!departed) fail('出发未被服务端接受，请刷新后重试', 'TRAVEL_REJECTED');
            lastClaimedKey = '';
            return tripDto(data);
        });
    }

    async function sendInvite(uid: any) {
        const target = str(uid);
        requireActive();
        if (!isTravelUid(target)) fail('好友 uid 无效', 'TRAVEL_INPUT_INVALID');
        return serializeMutation(async () => {
            // 服务端再次核对本人行程窗口与好友实时状态；前端名单仅作选择器，不能代替写入门禁。
            const current = await readInfo();
            const currentTrip = tripDto(current);
            const now = getServerTimeSec();
            const deadline = currentTrip.beginTime > 0 ? currentTrip.beginTime + INVITE_WINDOW_SEC : 0;
            if (currentTrip.beginTime <= 0 || now < currentTrip.beginTime || now >= deadline || now >= currentTrip.endTime) {
                fail('当前不在宠物旅行同游邀请窗口内', 'TRAVEL_INVITE_CLOSED');
            }
            const inviteLists = await readInvites();
            if (inviteLists.sentAvailable !== true) {
                fail('好友邀请状态读取失败，暂不发送同游邀请', 'TRAVEL_INVITE_STATE_UNAVAILABLE');
            }
            const friend = inviteLists.sent.find((row: any) => String(row.uid) === target);
            if (!friend) fail('目标好友不在当前川蜀同游名单中', 'TRAVEL_INVITE_TARGET_UNKNOWN');
            if (friend.sent) fail('已发送同游邀请，请等待好友响应', 'TRAVEL_INVITE_SENT');
            if (Number(friend.state) !== FRIEND_STATE.INVITABLE) {
                fail(`目标好友当前不可邀请（状态 ${Number(friend.state) || 0}）`, 'TRAVEL_INVITE_TARGET_UNAVAILABLE');
            }
            const companions = (current?.companions || []).map((row: any) => str(row?.uid)).filter((id: string) => id && id !== '0');
            if (companions.includes(target)) fail('该好友已在本次旅程中', 'TRAVEL_INVITE_ALREADY_JOINED');

            if (getServerTimeSec() >= Math.min(deadline, currentTrip.endTime)) fail('同游邀请窗口已关闭', 'TRAVEL_INVITE_CLOSED');
            const reply = await rpc('SendInvite', 'TravelSendInviteRequest', 'TravelSendInviteReply', {
                uid: encodeUidVarint(target),
            });
            const tripSeq = num(reply?.trip_seq);
            if (tripSeq <= 0 || tripSeq !== currentTrip.status)
                fail(`邀请回执行程序号与当前行程不一致（${tripSeq} / ${currentTrip.status}）`, 'TRAVEL_REJECTED');
            return {
                tripSeq,
                expireMinutes: num(reply?.expire_minutes) || 0,
                tripUuid: String(reply?.trip_uuid || ''),
            };
        });
    }


    /**
     * 收回守护中的宠物犬。
     *
     * 抓包（2026-12-11 三份 HAR 一致）：DogService.WithdrawDog 请求体为空，
     * 回包 4 字节 `08 ...` = {dog_id: 90031}，即刚收回的那只。
     * 收回后 current_dog_id 消失，宠物才能进入旅行。
     */
    async function withdrawGuardDog() {
        requireActive();
        return serializeMutation(async () => {
            const type = types.WithdrawDogRequest;
            if (!type) fail('协议类型缺失: WithdrawDogRequest', 'TRAVEL_PROTO_MISSING');
            const request = type.encode(type.fromObject({})).finish();
            const { body, meta } = await sendMsgAsync(DOG_SERVICE, 'WithdrawDog', Buffer.from(request));
            const errorCode = Number(meta?.error_code ?? 0);
            if (errorCode !== 0) {
                const detail = String(meta?.error_message || '');
                fail(`收回宠物被拒绝（code=${errorCode}${detail ? ` ${detail}` : ''}）`, 'TRAVEL_REJECTED');
            }
            const reply = types.WithdrawDogReply ? types.WithdrawDogReply.decode(body) : {};
            const raw = reply?.dog_id;
            const withdrawn = raw == null ? '' : String(str(raw));
            return { ok: true, dogId: withdrawn === '0' ? '' : withdrawn, guardDogId: '' };
        });
    }

    /**
     * 启用守护（看护）。
     *
     * 抓包「看护和收回.har」2026-12-11：DogService.DeployDog
     *   请求 `08 af bf 05` = {dog_id: 90031}（bodyLen 4）
     *   回包 `08 af bf 05` = {dog_id: 90031}，与请求同值。
     * 守护与旅行只对「同一只狗」互斥：另一只狗在旅行时仍然可以启用这只狗看护，
     * 所以这里不检查 trip 状态，只校验狗存在。
     */
    async function deployGuardDog(dogIdInput: unknown) {
        requireActive();
        const dogId = str(dogIdInput);
        if (!dogId || dogId === '0')
            fail('宠物犬 id 无效', 'TRAVEL_INPUT_INVALID');
        // dogById 是配置目录的本地缓存，只在已加载时做校验。
        // 目录为空时不能拦：否则目录未初始化会把合法请求挡成「宠物犬不存在」，
        // 用户只看到一句和真实原因无关的报错。是否可上场交给服务端判定。
        if (dogById.size && !dogById.has(dogId))
            fail('宠物犬不存在', 'TRAVEL_INPUT_INVALID');
        return serializeMutation(async () => {
            const type = types.DeployDogRequest;
            if (!type)
                fail('协议类型缺失: DeployDogRequest', 'TRAVEL_PROTO_MISSING');
            const request = type.encode(type.fromObject({ dog_id: Number(dogId) })).finish();
            const { body, meta } = await sendMsgAsync(DOG_SERVICE, 'DeployDog', Buffer.from(request));
            const errorCode = Number(meta?.error_code ?? 0);
            if (errorCode !== 0) {
                const detail = String(meta?.error_message || '');
                fail(`启用看护被拒绝（code=${errorCode}${detail ? ` ${detail}` : ''}）`, 'TRAVEL_REJECTED');
            }
            const reply = types.DeployDogReply ? types.DeployDogReply.decode(body) : {};
            const raw = reply?.dog_id;
            const deployed = raw == null ? '' : String(str(raw));
            const guardId = deployed === '0' ? dogId : deployed;
            return { ok: true, dogId: guardId, guardDogId: guardId, name: dogName(guardId) };
        });
    }

    /**
     * 好友持有某张明信片的数量（CardBookService.GetFriendCardCounts，请求 {1:card_id}）。
     *
     * 抓包回包是 repeated {2:[{1:uid, 3:count}]}，实测 4 个好友各 1 张。
     * 索要面板用它列出「谁有这张卡」；只做只读查询，不消耗次数。
     */
    async function readFriendCardCounts(cardIdInput: unknown) {
        const cardId = str(cardIdInput);
        if (!cardId || cardId === '0')
            fail('明信片 id 无效', 'TRAVEL_INPUT_INVALID');
        if (!cardById.has(cardId))
            fail('明信片不存在', 'TRAVEL_INPUT_INVALID');
        const requestType = types.CardBookGetFriendCardCountsRequest;
        const replyType = types.CardBookGetFriendCardCountsReply;
        if (!requestType || !replyType)
            fail('协议类型缺失: GetFriendCardCounts', 'TRAVEL_PROTO_MISSING');
        const request = requestType.encode(requestType.fromObject({ card_id: Number(cardId) })).finish();
        const { body, meta } = await sendMsgAsync(CARD_BOOK_SERVICE, 'GetFriendCardCounts', Buffer.from(request));
        const errorCode = Number(meta?.error_code ?? 0);
        if (errorCode !== 0) {
            const detail = String(meta?.error_message || '');
            fail(`查询好友持卡失败（code=${errorCode}${detail ? ` ${detail}` : ''}）`, 'TRAVEL_REJECTED');
        }
        const reply = replyType.decode(body);
        const recipients = (reply.counts || [])
            .map((row: any) => ({
                uid: str(row.uid),
                count: num(row.count) || 0,
                owned: num(row.owned) === 1,
            }))
            .filter((row: any) => row.uid && row.uid !== '0');
        const holders = recipients.filter((row: any) => row.count > 0 && row.owned);
        return { selfCount: num(reply.self_count) || 0, holders, recipients };
    }

    async function clearNewCards(cardIdsInput: unknown) {
        const cardIds = Array.isArray(cardIdsInput) ? cardIdsInput.map(str).filter(id => id && id !== '0') : [];
        if (!cardIds.length) fail('至少指定一张新卡', 'TRAVEL_INPUT_INVALID');
        const type = types.CardBookClearNewCardsRequest;
        const replyType = types.CardBookClearNewCardsReply;
        if (!type || !replyType) fail('协议类型缺失: ClearNewCards', 'TRAVEL_PROTO_MISSING');
        return serializeMutation(async () => {
            requireActive();
            const request = type.encode(type.fromObject({ card_ids: cardIds.map(Number) })).finish();
            const { body, meta } = await sendMsgAsync(CARD_BOOK_SERVICE, 'ClearNewCards', Buffer.from(request));
            if (Number(meta?.error_code ?? 0) !== 0) fail(String(meta?.error_message || '清除新卡标记失败'), 'TRAVEL_REJECTED');
            const reply = replyType.decode(body || new Uint8Array());
            return { cardIds: (reply.card_ids || []).map(str) };
        });
    }

    // 所有送出操作均重读持有量，保留最后一张。
    async function requireSpareCard(cardId: string) {
        const [quota, cards] = await Promise.all([readCardQuota(), readCardBookCards()]);
        if (!quota || !cards) return fail('卡册或配额读取失败', 'TRAVEL_UNAVAILABLE');
        if (quota.giveLeft <= 0) fail('今日赠卡次数已用完', 'TRAVEL_CARD_QUOTA_EMPTY');
        if (!cards.some(row => str(row.card_id) === cardId && num(row.count) > 1))
            fail('至少保留一张明信片，当前没有多余卡片', 'TRAVEL_CARD_NOT_OWNED');
    }

    async function giftCard(targetUidInput: unknown, cardIdInput: unknown) {
        const targetUid = str(targetUidInput);
        const cardId = str(cardIdInput);
        if (!isTravelUid(targetUid) || !cardById.has(cardId)) fail('赠卡参数无效', 'TRAVEL_INPUT_INVALID');
        const type = types.CardBookGiftCardRequest;
        const replyType = types.CardBookGiftCardReply;
        if (!type || !replyType) fail('协议类型缺失: GiftCard', 'TRAVEL_PROTO_MISSING');
        return serializeMutation(async () => {
            requireActive();
            await requireSpareCard(cardId);
            requireActive();
            const request = type.encode(type.fromObject({
                uuid: crypto.randomUUID(), target_uid: targetUid, card_id: cardId,
            })).finish();
            const { body, meta } = await sendMsgAsync(CARD_BOOK_SERVICE, 'GiftCard', Buffer.from(request));
            if (Number(meta?.error_code ?? 0) !== 0) fail(String(meta?.error_message || '赠卡失败'), 'TRAVEL_REJECTED');
            const reply = replyType.decode(body || new Uint8Array());
            return {
                card: reply.updated_card ? {
                    id: str(reply.updated_card.card_id),
                    count: str(reply.updated_card.count),
                    isNew: num(reply.updated_card.is_new) === 1,
                    obtainedAt: num(reply.updated_card.field_4) || 0,
                    ownDogId: str(reply.updated_card.own_dog_id),
                    companionDogId: str(reply.updated_card.companion_dog_id),
                } : null,
                giveLeft: num(reply.give_left) || 0,
            };
        });
    }

    async function cardWrite(method: string, input: object) {
        requireActive();
        const requestType = types[`CardBook${method}Request`];
        const replyType = types[`CardBook${method}Reply`];
        if (!requestType || !replyType) return fail(`协议类型缺失: ${method}`, 'TRAVEL_PROTO_MISSING');
        const bytes = requestType.encode(requestType.fromObject(input)).finish();
        const { body, meta } = await sendMsgAsync(CARD_BOOK_SERVICE, method, Buffer.from(bytes));
        const code = Number(meta?.error_code ?? 0);
        if (code) fail(`${meta?.error_message || '卡册操作失败'}（${code}）`, 'TRAVEL_REJECTED');
        return replyType.decode(body || new Uint8Array());
    }

    async function requestTravelCard(_accountId: unknown, target: unknown, id: unknown) {
        const targetUid = str(target);
        const cardId = str(id);
        if (!isTravelUid(targetUid) || !cardById.has(cardId)) fail('索卡参数无效', 'TRAVEL_INPUT_INVALID');
        return serializeMutation(async () => {
            requireActive();
            const [quota, counts] = await Promise.all([readCardQuota(), readFriendCardCounts(cardId)]);
            if (!quota) return fail('索卡配额读取失败');
            if (quota.askLeft <= 0) fail('今日索卡次数已用完', 'TRAVEL_CARD_QUOTA_EMPTY');
            if (!counts.holders.some((row: any) => row.uid === targetUid)) fail('好友未持有该卡', 'TRAVEL_CARD_NOT_OWNED');
            await cardWrite('RequestCard', { uuid: crypto.randomUUID(), target_uid: targetUid, card_id: cardId });
            return { ok: true, cardId, targetUid };
        });
    }

    // #127 同意失败后 #128 仍通知扣卡。一个 Worker 内禁止对同一 UUID 二次同意。
    const attemptedAgreements = new Set<string>();
    const handledRequests = new Set<string>();
    async function respondTravelCard(_accountId: unknown, giftId: unknown, accept: unknown) {
        if (!giftIdValid(giftId) || typeof accept !== 'boolean') return fail('索卡记录或处理方式无效', 'TRAVEL_INPUT_INVALID');
        return serializeMutation(async () => {
            requireActive();
            const row = (await getTravelCardInbox()).requests.find(entry => entry.giftId === giftId);
            if (!row) return fail('索卡记录已失效，请刷新', 'TRAVEL_CARD_REQUEST_UNKNOWN');
            if (accept) {
                if (row.acceptBlocked) fail('该索要已提交过同意，请核对持卡状态', 'TRAVEL_CARD_REQUEST_SUBMITTED');
                await requireSpareCard(row.cardId);
                attemptedAgreements.add(giftId);
            }
            try {
                await cardWrite(accept ? 'AgreeCardRequest' : 'RejectCardRequest', { uuid: giftId });
                handledRequests.add(giftId);
                return { ok: true, giftId, accepted: accept };
            } catch (error) {
                if (accept) await Promise.allSettled([readCardBook(), readCardQuota(), getTravelCardInbox()]);
                throw error;
            }
        });
    }

    async function claimTravelCardRewards(_accountId?: unknown) {
        return serializeMutation(async () => {
            requireActive();
            const book = await readCardBook();
            if (!book) return fail('卡册进度读取失败，未领取');
            const pending = collectionRewards(book).filter(row => row.state === 'claimable');
            if (!pending.length) return { ok: true, skipped: true, rewards: [] };
            const reply = await cardWrite('ClaimBookProgressReward', { field_1: 0, book_id: 1 });
            const claimedIds = (reply.progress?.claimed_reward_ids || []).map(num);
            if (num(reply.progress?.book_id) !== 1 || !pending.some(row => claimedIds.includes(row.id)))
                fail('已提交领奖，未确认最新进度，请刷新卡册', 'TRAVEL_CLAIM_UNCONFIRMED');
            return { ok: true, skipped: false, claimedIds, rewards: (reply.rewards || []).map(itemDto) };
        });
    }

    async function getTravelCardInbox() {
        const type = types.CardBookGetCardInboxRequest;
        if (!type || !types.CardBookGetCardInboxReply) fail('协议类型缺失: GetCardInbox', 'TRAVEL_PROTO_MISSING');
        const { body, meta } = await sendMsgAsync(CARD_BOOK_SERVICE, 'GetCardInbox', Buffer.from(type.encode(type.fromObject({})).finish()));
        if (Number(meta?.error_code ?? 0) !== 0) fail('卡片收件箱读取失败', 'TRAVEL_REJECTED');
        const entries = types.CardBookGetCardInboxReply.decode(body || new Uint8Array()).entries || [];
        const requests: Array<{ giftId: string; senderUid: string; senderName: string; cardId: string; createdAt: number; acceptBlocked: boolean }> = [];
        const gifts = new Map(pendingCardGifts);
        let available = !body?.length || entries.length > 0;
        const occurrences = new Map<string, number>();
        for (const entry of entries) occurrences.set(entry.uuid, (occurrences.get(entry.uuid) || 0) + 1);
        for (const entry of entries) {
            const giftId = entry.uuid;
            if (claimedGiftIds.has(giftId) || handledRequests.has(giftId)) continue;
            const cardId = str(entry.card_id);
            const senderUid = str(entry.sender_uid);
            // 同一 UUID 只能有一种用途，冲突时不提供任何操作。
            const notified = gifts.get(giftId);
            if (occurrences.get(giftId) !== 1 || !giftIdValid(giftId) || !cardById.has(cardId) || !isTravelUid(senderUid)
                || (notified && (num(entry.field_2) !== 1 || notified.cardId !== cardId || notified.senderUid !== senderUid))) {
                gifts.delete(giftId);
                available = false;
                continue;
            }
            const row = { giftId, cardId, senderUid, senderName: String(entry.sender_name || ''), createdAt: num(entry.created_at) };
            if (num(entry.field_2) === 2) {
                requests.push({ ...row, acceptBlocked: attemptedAgreements.has(giftId) });
            } else if (num(entry.field_2) === 1) {
                gifts.set(giftId, pendingCardGifts.get(giftId) ?? { ...row, claimSubmitted: false });
            } else {
                available = false;
            }
        }
        // 新通知有可能早于列表同步，保留未确认的礼物。
        if (gifts.size + requests.length > entries.length) available = false;
        return { available, protocolSupported: true, gifts: [...gifts.values()], requests };
    }

    async function claimTravelCardGift(giftId: unknown) {
        if (!giftIdValid(giftId)) fail('赠卡礼物 id 无效', 'TRAVEL_INPUT_INVALID');
        const normalizedGiftId = giftId as string;
        return serializeMutation(async () => {
            requireActive();
            const gift = (await getTravelCardInbox()).gifts.find(row => row.giftId === normalizedGiftId);
            if (!gift || gift.claimSubmitted) fail('礼物未在当前通知中确认或已提交领取，请刷新', 'TRAVEL_CARD_GIFT_UNKNOWN');
            const before = await readCardBookCards();
            if (!before) fail('卡册读取失败，暂未领取', 'TRAVEL_UNAVAILABLE');
            const type = types.CardBookClaimCardGiftRequest;
            if (!type) fail('协议类型缺失: ClaimCardGift', 'TRAVEL_PROTO_MISSING');
            requireActive();
            const { meta } = await sendMsgAsync(CARD_BOOK_SERVICE, 'ClaimCardGift', Buffer.from(type.encode(type.fromObject({ uuid: normalizedGiftId })).finish()));
            if (Number(meta?.error_code ?? 0) !== 0) fail(String(meta?.error_message || '收取赠卡失败'), 'TRAVEL_REJECTED');
            gift.claimSubmitted = true;
            pendingCardGifts.set(normalizedGiftId, gift);
            const after = await readCardBookCards();
            const card = after?.find((row: any) => str(row.card_id) === gift.cardId);
            const beforeCount = num(before.find((row: any) => str(row.card_id) === gift.cardId)?.count);
            const confirmed = !!card && num(card.count) > beforeCount;
            if (confirmed) {
                claimedGiftIds.add(normalizedGiftId);
                pendingCardGifts.delete(normalizedGiftId);
            }
            return { ok: true, giftId: normalizedGiftId, cardId: gift.cardId, confirmed, card: cardRecordDto(card) };
        });
    }

    /**
     * 用卡牌碎片解锁明信片（CardBookService.UnlockCardByFragment，请求 {1:card_id}）。
     *
     * 抓包实测：碎片不足时服务端回 error_code=1000019、error_message="卡牌碎片·川蜀不足"，
     * 这里把服务端原文直接抛出去，界面就能显示「还差 N 个碎片」这类可操作提示，
     * 成功时从更新卡片核实入册。
     */
    async function unlockCardByFragment(cardIdInput: unknown) {
        requireActive();
        const cardId = str(cardIdInput);
        if (!cardId || cardId === '0')
            fail('明信片 id 无效', 'TRAVEL_INPUT_INVALID');
        const card = cardById.get(cardId);
        if (!card)
            fail('明信片不存在', 'TRAVEL_INPUT_INVALID');
        return serializeMutation(async () => {
            const [bag, book] = await Promise.all([readBagItems(), readCardBook()]);
            if (!bag || !book) return fail('背包或卡册读取失败，未消耗碎片', 'TRAVEL_UNAVAILABLE');
            if (book.owned.has(cardId) || ownedCardIds(bag).has(cardId)) return fail('该明信片已经收录', 'TRAVEL_ALREADY_OWNED');
            const cost = Number(card.cost);
            const chips = countById(bag).get(str(catalog.card_chip?.id || '1010')) || 0;
            if (card.canExchange === false || !Number.isSafeInteger(cost) || cost <= 0 || chips < cost)
                return fail('该明信片暂不可兑换或碎片不足', 'TRAVEL_BALANCE_UNAVAILABLE');
            const reply = await cardWrite('UnlockCardByFragment', { card_id: Number(cardId) });
            const updated = cardRecordDto(reply.updated_card);
            if (!updated || updated.id !== cardId || updated.count < 1)
                fail('兑换已提交，未确认卡片入册，请刷新', 'TRAVEL_UNLOCK_UNCONFIRMED');
            return {
                ok: true,
                card: updated,
                cardId,
                name: String(card.name || ''),
                cost: Number(card.cost) || 0,
            };
        });
    }

    async function claimInitialItem() {
        return serializeMutation(async () => {
            requireActive();
            const current = await readInfo();
            if (!current.field_10?.items?.length) fail('当前没有待领初始行囊', 'TRAVEL_INITIAL_EMPTY');
            const reply = await rpc('ClaimInitialItem', 'TravelClaimInitialItemReply', 'TravelClaimInitialItemReply');
            if (!reply?.data || reply.data.field_10?.items?.length) fail('初始行囊领取未确认，请刷新');
            return tripDto(plainReply(reply));
        });
    }

    /**
     * 领取宠物寄回的信件奖励。
     *
     * 2026-12-11「信.har」：请求 `08 01` = {letter_state:1}（bodyLen 2），
     * 回包 `0a05 08 ed 07 10 14` = repeated Item：[{id:1005, count:20}]（20 金豆豆）。
     * 请求里的 1 与 TravelLetter.letter_id(5) 无关，按「领取待领信件」的标记位发。
     */
    async function claimTravelLetter() {
        return serializeMutation(async () => {
            const reply = await rpc('ClaimLetter', 'TravelClaimLetterRequest', 'TravelClaimLetterReply', { letter_state: 1 });
            const rewards = (reply?.rewards || []).map((item: any) => ({
                id: str(item.id),
                count: num(item.count),
            }));
            return { ok: true, rewards };
        });
    }

    /**
     * 领取游历结算（截图的「游历结算 → 领取」，也就是游历日记那一次旅行的奖励）。
     *
     * 2026-12-11 15:21 抓包实测：TravelService.ClaimSettle 请求 0 字节，
     * 回包 798B = {1: TravelData}，与 GetTravelInfo 同构；领取后 status 1→0、
     * basic 由 {1:1} 变 {1:2, 2:59}（结算给探险经验）、休息中的狗状态归 0。
     * 只在结算待领时调用，避免对空闲账号发无效写请求。
     *
     * 服务端返回 1049013「没有可领取的结算」时不算失败：这份结算单已经领过，
     * 记下标识并返回 alreadyClaimed，让页面与自动化刷新状态后继续出发，
     * 否则每 10 分钟会重复领一次并永久卡在「先结算再出发」。
     */
    async function claimTravelSettle() {
        return serializeMutation(async () => {
            requireActive();
            const before = await readInfo();
            if (!settleIsPending(before)) return { ok: true, alreadyClaimed: true, trip: tripDto(before) };
            let reply: any;
            try {
                reply = await rpc('ClaimSettle', 'TravelClaimSettleRequest', 'TravelClaimSettleReply', {});
            } catch (error: any) {
                const text = String(error?.message || error || '');
                if (!/1049013|没有可领取的结算/.test(text)) throw error;
                lastClaimedKey = settleKey(before);
                return { ok: true, alreadyClaimed: true, trip: tripDto(before) };
            }
            if (!reply?.data || num(reply.data.status) > 0 || reply.data.settlement?.groups?.length)
                fail('结算结果未确认，请刷新旅行状态');
            lastClaimedKey = settleKey(before);
            return { ok: true, trip: tripDto(reply.data), settlement: settlementDto(reply.settlement || before.settlement) };
        });
    }

    /**
     * 行囊食物购买（TravelService.BuyGoods）。
     *
     * 2026-12-11「购买行囊食物2.har」：请求解密后 `08 b1 ea 01 10 01`
     * = {goods_id: 30001, num: 1}；回包 goods 里仍是同一商品，get_items /
     * cost_items 分别给出获得的食物与消耗的货币。goods_id 取 Goods.id，
     * 与 TravelFoodEntry.entry_id 一致；单次上限来自 Goods.one_buy_count。
     */
    async function buyTravelFood(goodsIdInput: unknown, countInput: unknown) {
        const goodsId = str(goodsIdInput);
        const food = (catalog.foods || []).find((row: any) => str(row.shop?.goods_id) === goodsId);
        if (!food)
            fail('商品不存在或已下架', 'TRAVEL_INPUT_INVALID');
        const maxCount = Number(food.shop?.one_buy_count) || 99;
        const count = Math.floor(num(countInput));
        if (String(food.shop?.currency_id || '') !== '1001')
            fail('仅支持使用金币购买旅行食物', 'TRAVEL_CURRENCY_UNAVAILABLE');
        if (!Number.isFinite(count) || count < 1 || count > maxCount)
            fail(`购买数量需在 1 ~ ${maxCount} 之间`, 'TRAVEL_INPUT_INVALID');
        return serializeMutation(async () => {
            const currentItems = await readBagItems();
            if (!currentItems) return fail('背包读取失败，未购买食物', 'TRAVEL_BALANCE_UNAVAILABLE');
            const balance = countById(currentItems).get('1001') || 0;
            const price = Number(food.shop?.price) || 0;
            if (price <= 0 || balance < price * count) fail('金币余额不足或商品报价无效', 'TRAVEL_BALANCE_UNAVAILABLE');
            const reply = await rpc('BuyGoods', 'BuyGoodsRequest', 'BuyGoodsReply', {
                goods_id: Number(goodsId),
                num: count,
            });
            return {
                ok: true,
                goodsId,
                count,
                gained: (reply?.get_items || []).map((item: any) => itemDto(item)),
                cost: (reply?.cost_items || []).map((item: any) => itemDto(item)),
            };
        });
    }

    function redDotDto(dots: any) {
        return {
            ids: (dots?.ids || []).map(str),
            cities: (dots?.cities || []).map((row: any) => str(row.city_id)),
            diaries: (dots?.diary_ids || []).map(str),
            invitation: num(dots?.field_5) === 1,
        };
    }

    // 只清用户选择的类别，编号从服务端实时快照取得，绝不把红点当奖励。
    function markTravelRedDots(section: unknown) {
        if (typeof section !== 'string' || !['map', 'diary', 'coop', 'trip'].includes(section))
            return fail('未知的旅行提醒类别', 'TRAVEL_INPUT_INVALID');
        return serializeMutation(async () => {
            requireActive();
            const current = await rpc('GetTravelRedDot', 'TravelGetTravelRedDotRequest', 'TravelGetTravelRedDotReply');
            const dots = redDotDto(current.red_dots);
            const marks = section === 'map' ? dots.cities.map((id: string) => ({ kind: 2, id }))
                : section === 'diary' ? dots.diaries.map((id: string) => ({ kind: 3, id }))
                : section === 'coop' ? (dots.invitation ? [{ kind: 5, id: 0 }] : [])
                : (dots.ids.includes('101') ? [{ kind: 1, id: 101 }] : []);
            if (!marks.length) return dots;
            const reply = await rpc('MarkRedDot', 'TravelMarkRedDotRequest', 'TravelMarkRedDotReply', { marks });
            if (!reply.red_dots) fail('未收到旅行提醒回执，请刷新');
            return redDotDto(reply.red_dots);
        });
    }

    async function readTravelMapData() {
        try {
            const reply = await rpc('GetMap', 'TravelGetMapRequest', 'TravelGetMapReply');
            return (reply?.cities || []).map((row: any) => ({
                id: str(row.city_id),
                firstDiscoveredAt: Number(str(row.first_discovered_at) || 0),
                visitCount: num(row.visit_count) || 0,
                isNew: num(row.is_new) === 1,
                cardIds: (row.card_ids || []).map(str),
            }));
        } catch {
            return null;
        }
    }

    async function getTravelMap() {
        const cities = await readTravelMapData();
        if (!cities) fail('游历地图读取失败');
        return { raw: cities.length, cities };
    }

    async function getTravelDiaries() {
        const diaries = await readDiaries();
        if (!diaries) fail('游历日记读取失败');
        return diaries;
    }

    /** 活动列表里递归找川蜀纪行的节点（活动组下一层才是主活动）。 */
    function findEntry(activities: any[], activityId: string): any {
        const queue = [...(activities || [])];
        while (queue.length) {
            const entry = queue.shift();
            if (!entry) continue;
            if (str(entry.activity?.activity_id) === activityId) return entry;
            queue.push(...(entry.children || []));
        }
        return null;
    }

    async function readActivityEntry() {
        const request = types.ActivityListRequest.encode(types.ActivityListRequest.fromObject({ game_scene_id: 1 })).finish();
        const { body, meta } = await sendMsgAsync('gamepb.activitypb.ActivityService', 'List', Buffer.from(request));
        const errorCode = Number(meta?.error_code ?? 0);
        if (errorCode !== 0) fail(`活动列表读取失败（code=${errorCode}）`, 'TRAVEL_REJECTED');
        const reply = types.ActivityListReply.decode(body);
        const entry = findEntry(reply.activities || [], ACTIVITY_ID);
        if (!entry) fail('服务端未返回川蜀纪行活动');
        return entry;
    }

    /** 战令：40 档「免费 / 进阶」奖励，state 1=未达成 2=可领 3=已领。 */
    async function getTravelPass() {
        const entry = await readActivityEntry();
        const fund = entry.growth_fund;
        if (!fund) fail('服务端未返回川蜀纪行战令数据');
        const tiers = (fund.tiers || []).map((tier: any) => {
            const conditions = (tier.conditions || []).map((condition: any) => ({
                type: String(condition.type || ''),
                current: num(condition.current_value) || 0,
                target: num(condition.target_value) || 0,
                reached: !!condition.reached,
            }));
            return {
                id: num(tier.tier_id) || 0,
                state: num(tier.state) || 0,
                freeRewards: (tier.free_reward || []).map(itemDto),
                freeClaimed: num(tier.free_claimed) === 1,
                rewards: (tier.reward || []).map(itemDto),
                conditions,
            };
        });
        // protobufjs 会在原型上提供缺省值；只有线上缺失 f4 才回退到各档共享进度。
        const progress = Object.prototype.hasOwnProperty.call(fund, 'progress')
            ? num(fund.progress)
            : tiers.flatMap((tier: any) => tier.conditions)
                .reduce((best: number, condition: any) => Math.max(best, condition.current), 0);
        const serverTime = getServerTimeSec();
        const startTime = Math.max(ACTIVITY_BEGIN, num(entry.activity.begin_time) || ACTIVITY_BEGIN);
        const endTime = Math.min(ACTIVITY_END, num(entry.activity.end_time) || ACTIVITY_END);
        const active = serverTime >= startTime && serverTime < endTime + 1;
        const claimable = tiers.filter((tier: any) => tier.id > 0 && tier.state === 2
            && ((!tier.freeClaimed && tier.freeRewards.length) || (fund.unlocked && tier.rewards.length)));
        return {
            activityId: ACTIVITY_ID,
            title: String(entry?.activity?.name || '川蜀纪行'),
            serverTime,
            startTime,
            beginTime: startTime,
            endTime,
            active,
            unlocked: !!fund.unlocked,
            // 第一阶段不开放成长基金付费解锁，也不向客户端提供付费解锁入口。
            costs: [],
            progress,
            achievedTier: num(fund.achieved_tier) || 0,
            tiers,
            claimable: active ? claimable.map((tier: any) => tier.id) : [],
        };
    }

    /** 领取成长基金档位（operate_type 76，实测一次领掉所有可领档）。 */
    async function claimTravelPass() {
        requireActive();
        return serializeMutation(async () => {
            requireActive();
            const pass = await getTravelPass();
            if (!pass.active) fail('川蜀纪行战令当前未开放', 'TRAVEL_INACTIVE');
            if (!pass.claimable.length) fail('当前没有可领取的战令档位', 'TRAVEL_PASS_NOT_READY');
            const request = types.TravelGrowthFundOperateRequest.encode(types.TravelGrowthFundOperateRequest.fromObject({
                activity_id: ACTIVITY_ID,
                operate_type: 76,
            })).finish();
            const { body, meta } = await sendMsgAsync('gamepb.activitypb.ActivityService', 'Operate', Buffer.from(request));
            const errorCode = Number(meta?.error_code ?? 0);
            if (errorCode !== 0) {
                const detail = String(meta?.error_message || '');
                fail(`领取被拒绝（code=${errorCode}${detail ? ` ${detail}` : ''}）`, 'TRAVEL_REJECTED');
            }
            const reply = types.ActivityOperateReply.decode(body);
            // f176 是本次回执；data 包含历史已领取档位，不参与本次计数。
            const result = reply.growth_fund_claim;
            const claimed = (result?.claimed_tier_ids || []).map((id: any) => num(id)).filter((id: number) => id > 0);
            const rewards = (result?.awards || []).map(itemDto);
            if (!claimed.length && !rewards.length) fail('未收到战令领取明细，请刷新核对', 'TRAVEL_PASS_UNCONFIRMED');
            return { claimed, rewards };
        });
    }

    /** Operate(101)：明确写入服务端的当前战令档位游标，不执行奖励领取。 */
    async function markTravelPassViewed() {
        requireActive();
        return serializeMutation(async () => {
            const pass = await getTravelPass();
            if (!pass.active) fail('川蜀纪行战令当前未开放', 'TRAVEL_INACTIVE');
            const cursorTier = Math.max(1, Number(pass.achievedTier) || 1);
            const request = types.TravelGrowthFundOperateRequest.encode(types.TravelGrowthFundOperateRequest.fromObject({
                activity_id: ACTIVITY_ID,
                operate_type: 101,
                field_202: { field_1: { field_1: 1, field_2: cursorTier } },
            })).finish();
            const { body, meta } = await sendMsgAsync('gamepb.activitypb.ActivityService', 'Operate', Buffer.from(request));
            const errorCode = Number(meta?.error_code ?? 0);
            if (errorCode !== 0) {
                const detail = String(meta?.error_message || '');
                fail(`更新战令游标失败（code=${errorCode}${detail ? ` ${detail}` : ''}）`, 'TRAVEL_REJECTED');
            }
            const reply = types.ActivityOperateReply.decode(body);
            return { achievedTier: cursorTier, progress: num(reply?.data?.growth_fund?.progress) || pass.progress };
        });
    }

    // 对外签名统一成 (accountId, input)：accountId 由路由层带进来，连接上下文
    // 已经在 sendMsgAsync 内部持有，这里只做参数摆位。
    return {
        getTravelActivity: () => getTravelActivity(),
        placeTravelItem: (_accountId: any, input: any) => placeItem(input),
        sendTravelInvite: (_accountId: any, uid: any) => sendInvite(uid),
        claimTravelInitialItem: () => claimInitialItem(),
        claimTravelLetter: (_accountId: any) => claimTravelLetter(),
        /** 领取游历结算 / 游历日记奖励（TravelService.ClaimSettle，空请求） */
        claimTravelSettle: (_accountId: any) => claimTravelSettle(),
        /** 购买行囊食物（TravelService.BuyGoods，请求 {goods_id, num}） */
        buyTravelFood: (_accountId: any, goodsId: unknown, count: unknown) => buyTravelFood(goodsId, count),
        /** 用卡牌碎片解锁明信片（CardBookService.UnlockCardByFragment） */
        unlockTravelCard: (_accountId: any, cardId: unknown) => unlockCardByFragment(cardId),
        /** 好友持有该明信片的数量（索要面板用） */
        getTravelCardHolders: (cardId: unknown) => readFriendCardCounts(cardId),
        clearTravelNewCards: (_accountId: any, cardIds: unknown) => clearNewCards(cardIds),
        giftTravelCard: (_accountId: any, targetUid: unknown, cardId: unknown) => giftCard(targetUid, cardId),
        getTravelCardInbox,
        requestTravelCard,
        respondTravelCard,
        claimTravelCardRewards,
        claimTravelCardGift: (_accountId: any, giftId: unknown) => claimTravelCardGift(giftId),
        rememberTravelCardGift,
        withdrawTravelDog: (_accountId: any) => withdrawGuardDog(),
        deployTravelDog: (_accountId: any, dogId: unknown) => deployGuardDog(dogId),
        getTravelMap: () => getTravelMap(),
        markTravelRedDots,
        getTravelDiaries: () => getTravelDiaries(),
        getTravelPass: () => getTravelPass(),
        claimTravelPass: (_accountId: any) => claimTravelPass(),
        markTravelPassViewed: (_accountId: any) => markTravelPassViewed(),
    };
}

module.exports = { createTravelService, ACTIVITY_ID, ACTIVITY_GROUP_ID };
