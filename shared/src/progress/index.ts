import { rods, baits, tackles, qualityMultipliers, type Equipment } from '../fishing/catalog.ts'
function shelf<K extends string,S extends 'rod'|'bait'|'tackle'>(stock:Record<K,{name:string;price:number;level?:number}>,slot:S,quantity:number,unlock:number){
  return Object.fromEntries((Object.keys(stock) as K[]).map(id=>[id,{...stock[id],level:stock[id].level??unlock,price:stock[id].price*quantity,slot,quantity}])) as Record<K,{name:string;price:number;level:number;slot:S;quantity:number}>
}
export const SHOP = {...shelf(rods,'rod',1,0),...shelf(baits,'bait',5,1),...shelf(tackles,'tackle',1,2)}
export type Item = keyof typeof SHOP
export type Slot = (typeof SHOP)[Item]['slot']
export type Quality = 0 | 1 | 2 | 3
export const PRICES = { quality: qualityMultipliers, special: 1.5, dropPerSale: 0.025, minDemand: 0.5 } as const
export interface FishCatch { fishId: string; kg: number; cm: number; quality: Quality }
export interface FishRecord { count: number; maxKg: number; maxCm: number; bestQuality: Quality; firstDay: number }
export interface Progress {
  hotbar?: {selected:number; slots:(string|null)[]}
  version: 1; coins: number; totalCaught: number; xp?: number
  items: Partial<Record<Item, number>>; equipped: Record<Slot, Item | null>
  bag: (FishCatch & { catchId: number })[]; journal: Record<string, FishRecord>
  market: { day: number; sold: Record<string, number> }
  opened: string[]; materials: Record<string, number>
  /** 扔在地上的物品，每个一份；随存档保留，捡回前不在背包里。旧存档没有此字段。 */
  drops?: Drop[]
}
export const MAX_DROPS = 64
export type Drop = { id: number; x: number; y: number; z: number } & (
  { kind: 'item'; sourceId: Item } | { kind: 'material'; sourceId: string } | { kind: 'catch'; fish: FishCatch & { catchId: number } })
export const dropRef = (d: Drop) => d.kind === 'catch' ? `catch:${d.fish.catchId}` : `${d.kind}:${d.sourceId}`
export function newProgress(): Progress {
  return { version: 1, coins: 500, totalCaught: 0, items: {}, equipped: { rod: null, bait: null, tackle: null }, bag: [], journal: {}, market: { day: -1, sold: {} }, opened: [], materials: {} }
}
const nat = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
const positive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0
const validId = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0 && !(v in Object.prototype)
const quality = (v: unknown): v is Quality => nat(v) && v < 4
export function fishingLevel(p: Progress) { return Math.min(10, 1 + Math.floor((p.xp ?? p.totalCaught*30) / 150)) }
export function buyItem(p: Progress, id: Item): boolean {
  if (!Object.hasOwn(SHOP, id)) return false
  const item = SHOP[id], count = p.items[id] ?? 0
  if (p.coins < item.price || fishingLevel(p) < item.level || (item.slot !== 'bait' && count > 0)) return false
  p.coins -= item.price
  p.items[id] = count + item.quantity
  return true
}
export function equipItem(p: Progress, id: Item): boolean {
  if (!Object.hasOwn(SHOP, id) || !p.items[id]) return false
  const slot = SHOP[id].slot
  if (slot !== 'rod' && !p.equipped.rod) return false
  const rod = rods[(slot === 'rod' ? id : p.equipped.rod) as Equipment['rod']]
  if (slot !== 'rod' && !rod[slot]) return false
  p.equipped[slot] = id
  if (!rod.tackle) p.equipped.tackle = null
  if (!rod.bait) p.equipped.bait = null
  return true
}
/** 从背包取出一份放到地上。扔与捡只经过这两个函数，一减一加，数量守恒。ref 与背包行 id 相同。 */
export function dropOne(p: Progress, ref: string, at: { x: number; y: number; z: number }): Drop | null {
  if (![at.x, at.y, at.z].every(Number.isFinite) || (p.drops?.length ?? 0) >= MAX_DROPS) return null
  const cut = ref.indexOf(':'), kind = ref.slice(0, cut), key = ref.slice(cut + 1)
  const pos = { id: Math.max(0, ...(p.drops ?? []).map(d => d.id)) + 1, x: at.x, y: at.y, z: at.z }
  let drop: Drop
  if (kind === 'item' && Object.hasOwn(SHOP, key) && p.items[key as Item]) {
    const item = key as Item, left = p.items[item]! - 1, slot = SHOP[item].slot
    if (left > 0) p.items[item] = left
    else {
      delete p.items[item]
      if (p.equipped[slot] === item) { p.equipped[slot] = null; if (slot === 'rod') p.equipped.bait = p.equipped.tackle = null }
    }
    drop = { ...pos, kind: 'item', sourceId: item }
  } else if (kind === 'material' && validId(key) && Object.hasOwn(p.materials, key) && p.materials[key] > 0) {
    if (--p.materials[key] === 0) delete p.materials[key]
    drop = { ...pos, kind: 'material', sourceId: key }
  } else if (kind === 'catch') {
    const i = p.bag.findIndex(f => f.catchId === Number(key))
    if (i < 0) return null
    drop = { ...pos, kind: 'catch', fish: p.bag.splice(i, 1)[0] }
  } else return null;
  (p.drops ??= []).push(drop)
  return drop
}
/** 只能捡 3 米内的；捡起的鱼竿在没有装备鱼竿时自动装备。 */
export function pickUp(p: Progress, id: number, distanceM: number): Drop | null {
  const i = p.drops?.findIndex(d => d.id === id) ?? -1
  if (i < 0 || !Number.isFinite(distanceM) || distanceM < 0 || distanceM > 3) return null
  const d = p.drops!.splice(i, 1)[0]
  if (!p.drops!.length) delete p.drops
  if (d.kind === 'item') { p.items[d.sourceId] = (p.items[d.sourceId] ?? 0) + 1; if (SHOP[d.sourceId].slot === 'rod' && !p.equipped.rod) equipItem(p, d.sourceId) }
  else if (d.kind === 'material') p.materials[d.sourceId] = (p.materials[d.sourceId] ?? 0) + 1
  else { p.bag.push(d.fish); p.bag.sort((a, b) => a.catchId - b.catchId) }
  return d
}
/** 调用方在有效抛竿时扣一份，返回的 ID 用于这一竿（最后一份也有效）。 */
export function consumeBait(p: Progress): Item | null {
  const id = p.equipped.bait
  if (!id) return null
  const left = (p.items[id] ?? 0) - 1
  if (left <= 0) { delete p.items[id]; p.equipped.bait = null } else p.items[id] = left
  return id
}
/** day 是从 Unix epoch 起的整天数，由集成层统一提供。品质已含完美升档。 */
export function recordCatch(p: Progress, fish: FishCatch, day: number, xp = 30) {
  if (!nat(xp)) throw new RangeError('经验无效')
  if (!validId(fish.fishId) || !positive(fish.kg) || !positive(fish.cm) || !quality(fish.quality) || !nat(day)) throw new RangeError('鱼获或日期无效')
  const old = p.journal[fish.fishId], newRecord = !old || fish.kg > old.maxKg
  p.xp = (p.xp ?? p.totalCaught*30) + xp
  const catchId = ++p.totalCaught
  p.bag.push({ ...fish, catchId })
  p.journal[fish.fishId] = { count: (old?.count ?? 0) + 1, maxKg: Math.max(old?.maxKg ?? 0, fish.kg), maxCm: Math.max(old?.maxCm ?? 0, fish.cm), bestQuality: Math.max(old?.bestQuality ?? 0, fish.quality) as Quality, firstDay: old?.firstDay ?? day }
  return { catchId, newRecord }
}
export function dailySpecial(fishIds: readonly string[], day: number): string | undefined {
  if (!nat(day)) throw new RangeError('日期无效')
  return fishIds[day % fishIds.length]
}
export interface MarketOffer { day: number; specialId: string | undefined; basePrice: number; baseKg: number }
export function quoteFish(p: Progress, fish: FishCatch, offer: MarketOffer): number {
  if (!nat(offer.day) || offer.day < p.market.day || !positive(offer.basePrice) || !positive(offer.baseKg)) throw new RangeError('收购参数无效')
  const sold = p.market.day === offer.day ? (p.market.sold[fish.fishId] ?? 0) : 0
  const demand = Math.max(PRICES.minDemand, 1 - PRICES.dropPerSale * sold)
  const value = Math.max(1, Math.round(offer.basePrice * PRICES.quality[fish.quality] * (fish.kg / offer.baseKg) * demand * (offer.specialId === fish.fishId ? PRICES.special : 1)))
  if (!nat(value) || !nat(p.coins + value)) throw new RangeError('价格超出范围')
  return value
}
export function sellFish(p: Progress, catchId: number, offer: MarketOffer): number | null {
  const i = p.bag.findIndex(f => f.catchId === catchId), fish = p.bag[i]
  if (!fish) return null
  const price = quoteFish(p, fish, offer)
  if (p.market.day !== offer.day) p.market = { day: offer.day, sold: {} }
  p.market.sold[fish.fishId] = (p.market.sold[fish.fishId] ?? 0) + 1
  p.coins += price
  p.bag.splice(i, 1)
  return price
}
export * from './chests.ts'
import { CHESTS, LEGACY_CHEST } from './chests.ts'

export interface ProgressStorage { getItem(key: string): string | null; setItem(key: string, value: string): void }
export const SAVE_KEY = 'moyu.progress.v1'
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const counts = (v: unknown) => object(v) && Object.entries(v).every(([k,n]) => validId(k) && nat(n))
function validProgress(v: unknown): v is Progress {
  if (!object(v) || v.version !== 1 || !nat(v.coins) || !nat(v.totalCaught) || (v.xp !== undefined && !nat(v.xp))) return false
  const { items, equipped, bag, journal, market, opened, materials, totalCaught } = v
  if (!object(items) || !counts(items) || !Object.keys(items).every(k => Object.hasOwn(SHOP,k)) || !object(equipped)) return false
  for (const slot of ['rod','bait','tackle'] as const) {
    const id = equipped[slot]
    if (id !== null && !(typeof id === 'string' && Object.hasOwn(SHOP,id) && SHOP[id as Item].slot === slot && items[id])) return false
  }
  if ((!equipped.rod && equipped.bait) || (equipped.tackle && (!equipped.rod || equipped.rod === 'bamboo'))) return false
  if (!object(market) || !(market.day === -1 || nat(market.day)) || !counts(market.sold) || !counts(materials)) return false
  if (!Array.isArray(opened) || new Set(opened).size !== opened.length || !opened.every(id => CHESTS.some(c => c.id === id))) return false
  if (!object(journal) || !Array.isArray(bag)) return false
  let caught = 0
  for (const [id,r] of Object.entries(journal)) {
    if (!validId(id) || !object(r) || !nat(r.count) || !r.count || !positive(r.maxKg) || !positive(r.maxCm) || !quality(r.bestQuality) || !nat(r.firstDay)) return false
    caught += r.count
  }
  const drops = v.drops, finite = (n: unknown) => typeof n === 'number' && Number.isFinite(n)
  if (drops !== undefined && !(Array.isArray(drops) && drops.length <= MAX_DROPS && drops.every(d => object(d) && nat(d.id) && finite(d.x) && finite(d.y) && finite(d.z)
    && (d.kind === 'item' ? typeof d.sourceId === 'string' && Object.hasOwn(SHOP, d.sourceId) : d.kind === 'material' ? validId(d.sourceId) : d.kind === 'catch'))
    && new Set(drops.map(d => d.id)).size === drops.length)) return false
  const fish: unknown[] = [...bag, ...(drops ?? []).filter(d => d.kind === 'catch').map(d => d.fish)]
  return caught === totalCaught && fish.every(f => object(f) && validId(f.fishId) && Object.hasOwn(journal,f.fishId) && positive(f.kg) && positive(f.cm) && quality(f.quality) && nat(f.catchId) && f.catchId > 0 && f.catchId <= totalCaught) && new Set(fish.map(f => (f as FishCatch & {catchId:number}).catchId)).size === fish.length
}
/** 仅空槽建新档。坏档、未知版本、存储配额错误均交调用方提示，不清档。 */
export function loadProgress(storage: ProgressStorage, key = SAVE_KEY): Progress {
  const raw = storage.getItem(key)
  if (raw === null) return newProgress()
  const data: unknown = JSON.parse(raw)
  if (object(data) && Array.isArray(data.opened)) data.opened = data.opened.filter(id => !(typeof id === 'string' && LEGACY_CHEST.test(id)))
  if (!validProgress(data)) throw new Error('存档损坏或版本不支持')
  return data
}
export function saveProgress(storage: ProgressStorage, progress: Progress, key = SAVE_KEY) {
  if (!validProgress(progress)) throw new Error('拒绝写入无效进度')
  storage.setItem(key, JSON.stringify(progress))
}
