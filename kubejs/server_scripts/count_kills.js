// kubejs/server_scripts/count_kills.js

const DATA_KEY = 'kubejs_killcount'
const DEBUG = false                    // 调试开关

/* ==========================================================
   配置区：只写 mobId、nKill、bonusItem 即可
   其他字段都有默认值：
     oneTime = false
     notify  = true
     draws   = 1
     bonusItem 可以是：
       1) 字符串 / Item.of        → 自动变成 [{item:?,weight:1}]
       2) 数组 [{item:?,weight:?}] → 保持原样
=========================================================== */
const MOB_RULES_RAW = [
    // 最简写法
    { mobId: 'minecraft:zombie', nKill: 3, bonusItem: 'minecraft:stick' },
    {
        mobId: 'minecraft:skeleton', nKill: 2, bonusItem: [
            { item: 'minecraft:enchanted_golden_apple' }
        ], draws: 3, oneTime: true
    },
    {
        mobId: 'minecraft:creeper', nKill: 4, bonusItem: [
            { item: 'minecraft:tnt', weight: 70 },
            { item: 'minecraft:diamond', weight: 30 }
        ], draws: 2
    },
    { mobId: 'minecraft:spider', nKill: 1, bonusItem: 'minecraft:string', notify: false }
]

/* ---------- 启动期一次性归一化 ---------- */
const MOB_RULES = MOB_RULES_RAW.map(rule => {
    // 1. 补默认值
    const oneTime = null_to_default(rule.oneTime, false)
    const notify = null_to_default(rule.notify, true)
    const draws = null_to_default(rule.draws, 1)

    // 2. bonusItem 统一转成数组
    let pool
    if (Array.isArray(rule.bonusItem)) {
        pool = rule.bonusItem.map(e => ({
            item: (typeof e.item === 'string') ? Item.of(e.item, null_to_default(e.count, 1)) : e.item,
            weight: null_to_default(e.weight, 1)
        }))
    } else {
        // 老格式：字符串 或 Item.of
        let it = (typeof rule.bonusItem === 'string')
            ? Item.of(rule.bonusItem, 1)
            : rule.bonusItem
        pool = [{ item: it, weight: 1 }]
    }

    return {
        mobId: rule.mobId,
        nKill: rule.nKill,
        bonusItem: pool,
        oneTime: oneTime,
        notify: notify,
        draws: draws
    }
})

// Item.of('minecraft:stick', 2)
// Item.of('minecraft:diamond_sword', "{Enchantments:[{id:'minecraft:sharpness',lvl:5},{id:'minecraft:looting',lvl:3},{id:'minecraft:unbreaking',lvl:3},{id:'minecraft:sweeping',lvl:3}],Damage:0}")

/* ========== 工具函数 ========== */

function null_to_default(value, defaultValue) {
    return (value === undefined || value === null) ? defaultValue : value
}

function getDataRoot(player) {
    let nbt = player.persistentData
    if (!nbt[DATA_KEY]) nbt[DATA_KEY] = {}
    return nbt[DATA_KEY]
}

function makeKey(mobId) {          // 不再需要 uuid
    return mobId
}

function getKill(player, mobId) {
    const root = getDataRoot(player)
    return root[makeKey(mobId)] || 0
}

function addKill(player, mobId) {
    const root = getDataRoot(player)
    root[makeKey(mobId)] = (root[makeKey(mobId)] || 0) + 1
}

function resetKill(player, mobId) {
    const root = getDataRoot(player)
    root[makeKey(mobId)] = 0
}

function markOneTimeRewarded(player, mobId) {
    const root = getDataRoot(player)
    root[`${makeKey(mobId)}:rewarded`] = true
}

function hasOneTimeRewarded(player, mobId) {
    const root = getDataRoot(player)
    return !!root[`${makeKey(mobId)}:rewarded`]
}

function clearKillInfo(player) {
    if (!player) return 0;                       // 失败
    var data = player.persistentData;
    if (data && data[DATA_KEY]) {
        delete data[DATA_KEY];
    }
    return 1;                                    // 成功
}

/* ========== 权重抽奖 ========== */
/* 提前归一化后，pool 元素结构：
   { item: ItemInstance, weight: number }
   其中 item 已是 Item.of() 实例，可直接当 Map 键使用
*/
function drawItems(pool, draws) {
    const total = pool.reduce((s, e) => s + e.weight, 0)
    const loot = [] // 按抽奖顺序依次 push

    for (let i = 0; i < draws; i++) {
        let r = Math.random() * total
        for (const e of pool) {
            r -= e.weight
            if (r <= 0) {
                loot.push(e.item) // 已经是 Item 实例，直接收
                break
            }
        }
    }
    return loot // Item[]
}


/* ========== 主监听 ========== */
EntityEvents.death(event => {
    const { entity, source } = event
    const player = source.player
    if (!player) return        // 必须玩家亲手（或召唤物）击杀

    // 遍历每条规则，看死的是不是我们关心的怪
    MOB_RULES.forEach(rule => {
        if (entity.type !== rule.mobId) return
        if (rule.oneTime && hasOneTimeRewarded(player, rule.mobId)) return

        addKill(player, rule.mobId)
        const count = getKill(player, rule.mobId)
        if (count < rule.nKill) return

        // 发奖
        const items = drawItems(rule.bonusItem, rule.draws)
        items.forEach(it => player.give(it))

        resetKill(player, rule.mobId)
        if (rule.oneTime) markOneTimeRewarded(player, rule.mobId)

        if (rule.notify) {
            let mobName = entity.displayName.getString()
            let itemNames = items.map(it =>
                it.displayName.getString() + (it.count > 1 ? ` * ${it.count}` : '')
            ).join('、')
            let msg = rule.oneTime
                ? `杀满 ${rule.nKill} 只 ${mobName}，一次性奖励已领取：${itemNames}`
                : `杀满 ${rule.nKill} 只 ${mobName}，获得 ${itemNames}`
            player.tell(msg)
        }
    })

    if (DEBUG) {
        MOB_RULES.forEach(r => {
            if (entity.type === r.mobId) {
                player.tell(Text.translate('DEBUG: 已杀 %s 只 %s', getKill(player, r.mobId), r.mobId))
            }
        })
    }

    // console.info(MOB_RULES)
    console.info(getDataRoot(player))
})

// 注册指令
// clearKills {target:player}
ServerEvents.commandRegistry((event) => {
    const { commands: Commands, arguments: Arguments } = event;

    event.register(
        Commands.literal("clearKills") // The name of the command
            .executes(function (ctx) { return clearKillInfo(ctx.source.player) }) // Toggle flight for the player that ran the command if the `target` argument isn't included
            .then(
                Commands.argument("target", Arguments.PLAYER.create(event)).executes(
                    function (ctx) { clearKillInfo(Arguments.PLAYER.getResult(ctx, "target")) }),
            ), // Toggle flight for the player included in the `target` argument
    )
});



// 以下是测试用例

// const MOB_RULES = [
//     // 1) 快速循环奖，带调试信息
//     {
//         mobId: 'minecraft:zombie', nKill: 3, bonusItem: 'minecraft:stick', oneTime: false, notify: true
//     },
//     // 2) 一次性奖，数量小
//     { mobId: 'minecraft:skeleton', nKill: 2, bonusItem: 'minecraft:apple', oneTime: true, notify: true },
//     // 3) 循环奖，但 notify 关闭
//     { mobId: 'minecraft:creeper', nKill: 4, bonusItem: 'minecraft:tnt', oneTime: false, notify: false },
//     // 4) 一次性奖，notify 关闭
//     { mobId: 'minecraft:spider', nKill: 1, bonusItem: 'minecraft:string', oneTime: true, notify: false }
// ];

// - 手动击杀 3 只僵尸 → 第 3 只掉落 1 stick 并弹出提示 ✅
// - 继续击杀到第 6 只僵尸 → 再次获得 stick，验证循环奖重置 ✅
// - 击杀 2 只骷髅 → 第 2 只掉落 1 apple 并提示「一次性奖励已领取」✅
// - 再杀多只骷髅 → 不再给 apple，也不提示 ✅
// - 退出重进，再杀骷髅 → 依旧不给第二次，验证持久化 ✅
// - 击杀 4 只苦力怕 → 第 4 只给 TNT，无聊天（notify=false）✅
// - 击杀 8 只苦力怕 → 再次给 TNT，依旧无提示 ✅
// - 击杀 1 只蜘蛛 → 立即给 string，无提示 ✅
// - 换玩家重复僵尸/骷髅测试 → 计数与奖励各自独立 ✅
// - 用弓箭/三叉戟击杀 → 正常计数并给奖 ✅
// - 让怪物被环境杀死 → 无计数、无奖励 ✅
// - 批量 `/kill` 僵尸 → 无奖励、无报错 ✅
// - DEBUG 改 false 后击杀 → 不再出现调试信息，其余功能正常 ✅
// - 背包满了就掉地上 ✅

// 性能 & 边界
// - 设 nKill=1 循环奖，连续击杀 200 只 → 200 次奖励正常，TPS 无可见下降 ✅
// - bonusItem 改为附魔钻石剑 NBT → 正确获得附魔剑，验证 Item 对象支持 ✅