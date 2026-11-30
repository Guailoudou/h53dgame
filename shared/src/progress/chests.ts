import type { Progress } from './index.ts'

const tiers = {
  wood: { materials: { wood: 4 }, min: 75, max: 100 },
  iron: { materials: { stone: 4, ironOre: 2 }, min: 320, max: 400 },
  gold: { materials: { ironOre: 4, ruby: 1 }, min: 1300, max: 1500 },
} as const
export type ChestTier = keyof typeof tiers
/** 第 1 版开放区共 8 个（地图 v2）：4 木 / 3 铁 / 1 金。坐标只在客户端地图层。 */
export const CHESTS = ([
  ['v2-01','wood'], ['v2-02','wood'], ['v2-03','wood'], ['v2-04','wood'],
  ['v2-05','iron'], ['v2-06','iron'], ['v2-07','gold'], ['v2-08','iron'],
] as const).map(([id, tier]) => ({ id, tier: tier as ChestTier }))
/** 地图 v1 的 25 个宝箱（chest-01…chest-25）已撤掉；读档时从已开列表里移除，奖励不收回。 */
export const LEGACY_CHEST = /^chest-\d{2}$/
/** 地图层提供真实距离；本模块不持有坐标。失败不消耗随机数也不改进度。 */
export function openChest(p: Progress, id: string, distanceM: number, random = Math.random) {
  const chest = CHESTS.find(c => c.id === id)
  if (!chest || !Number.isFinite(distanceM) || distanceM < 0 || distanceM > 3 || p.opened.includes(id)) return null
  const {min, max, materials} = tiers[chest.tier], roll = random()
  if (!(roll >= 0 && roll < 1)) throw new RangeError('随机数不在 [0,1)')
  const coins = min + Math.floor(roll * (max-min+1))
  p.coins += coins
  for (const [key, count] of Object.entries(materials)) p.materials[key] = (p.materials[key] ?? 0) + count
  p.opened.push(id)
  return { tier: chest.tier, coins, materials: {...materials} }
}
/** 钓鱼层只在结算成功且罩住宝箱时调用一次；不占用地图宝箱。 */
export function grantFishingTreasure(p: Progress, loot: NonNullable<import('../fishing/index.ts').CatchCard['treasure']>) {
  if (loot.item === 'gold') p.coins += loot.quantity
  else if (loot.item === 'worm') p.items.worm = (p.items.worm ?? 0) + loot.quantity
  else p.materials[loot.item] = (p.materials[loot.item] ?? 0) + loot.quantity
}
