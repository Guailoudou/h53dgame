import * as P from '@lake/shared/progress';
import { offer } from '@lake/shared/clock';
import { dropSpotAt, nearbyAt } from '@lake/shared/world';
import type { Pose, ProgressUpdate } from '@lake/shared/online';
import type { ProgressChange } from './store.ts';

export const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
export const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const index = (n: unknown): n is number => finite(n) && Number.isSafeInteger(n) && n >= 0;
const itemId = (id: unknown): id is P.Item => typeof id === 'string' && Object.hasOwn(P.SHOP, id);
const barSize = 9;
type Bar = NonNullable<P.Progress['hotbar']>;

function inventoryRefs(p: P.Progress): Set<string> {
  return new Set([
    ...Object.keys(p.items).filter(id => itemId(id) && p.items[id]!).map(id => `item:${id}`),
    ...Object.keys(p.materials).filter(id => p.materials[id] > 0).map(id => `material:${id}`),
    ...p.bag.map(f => `catch:${f.catchId}`),
  ]);
}
export function cleanBar(p: P.Progress): Bar {
  const bar = p.hotbar, available = inventoryRefs(p);
  const slots = Array.from({ length: barSize }, (_, i) => {
    const id = bar?.slots?.[i] ?? (!bar && i === 0 ? `item:${p.equipped.rod}` : null);
    return id && available.delete(id) ? id : null;
  });
  return p.hotbar = { slots, selected: index(bar?.selected) && bar.selected < barSize ? bar.selected : 0 };
}
export function selectedItem(p: P.Progress) {
  const bar = p.hotbar;
  return bar?.slots[bar.selected] ?? null;
}
function putInBar(bar: Bar, ref: string, select: boolean) {
  const old = bar.slots.indexOf(ref), free = bar.slots.indexOf(null);
  if (old >= 0) { if (select) bar.selected = old; }
  else if (select) bar.slots[bar.selected] = ref;
  else if (free >= 0) bar.slots[free] = ref;
}

export function applyProgress(progress: P.Progress, pose: Pose, input: unknown):
  | { error: string }
  | { update: ProgressUpdate; change: ProgressChange } {
  if (!object(input)) return { error: '无效操作' };
  const p = structuredClone(progress), bar = cleanBar(p);
  const target = (id: string) => nearbyAt(pose.x, pose.y, pose.z, new Set(p.opened)).targets.find(t => t.id === id);
  const result = (reason: string, ref?: string, notice?: string, thrown?: number, event?: string) => {
    cleanBar(p);
    return { update: { progress: p, notice, thrown }, change: { reason, ref, event } };
  };
  switch (input.kind) {
    case 'buy': {
      if (!target('shop')) return { error: '请走近商店再购买' };
      if (!itemId(input.item) || !P.buyItem(p, input.item)) return { error: '无法购买这件商品' };
      if (P.SHOP[input.item].slot === 'rod') {
        P.equipItem(p, input.item);
        putInBar(bar, `item:${input.item}`, true);
      }
      return result('shop', input.item, `已购买${P.SHOP[input.item].name}`);
    }
    case 'sell': {
      if (!target('shop')) return { error: '请走近商店再出售' };
      const f = p.bag.find(f => f.catchId === input.catchId);
      if (!f) return { error: '背包中没有这条鱼' };
      const price = P.sellFish(p, f.catchId, offer(p, f.fishId));
      return result('sell_fish', String(f.catchId), `出售鱼获：+${price} 金币`);
    }
    case 'equip': {
      if (!itemId(input.item) || !P.equipItem(p, input.item)) return { error: '没有这件物品或鱼竿不兼容' };
      if (P.SHOP[input.item].slot === 'rod') putInBar(bar, `item:${input.item}`, true);
      return result('equipment', input.item);
    }
    case 'hotbar': {
      if (!index(input.selected) || input.selected >= barSize || !Array.isArray(input.slots) || input.slots.length !== barSize)
        return { error: '物品栏格式无效' };
      const available = inventoryRefs(p), slots: Bar['slots'] = [];
      for (const id of input.slots) {
        if (id === null) slots.push(null);
        else if (typeof id === 'string' && available.delete(id)) slots.push(id);
        else return { error: '有物品不在背包里或重复放入' };
      }
      p.hotbar = { selected: input.selected, slots };
      const held = slots[input.selected];
      const item = held?.startsWith('item:') ? held.slice(5) : null;
      const incompatible = itemId(item) && !P.equipItem(p, item);
      return result('hotbar', undefined, incompatible ? '当前鱼竿不能安装这件物品' : undefined);
    }
    case 'open': {
      const t = typeof input.chestId === 'string' ? target(input.chestId) : undefined;
      const reward = t && P.openChest(p, t.id, t.distance);
      if (!t || !reward) return { error: '宝箱太远或已经打开' };
      return result('treasure', t.id, `开箱：${reward.coins} 金币，材料已入包`, undefined, 'chest_opened');
    }
    case 'drop': {
      const active = selectedItem(p);
      const drop = active === null ? null : P.dropOne(p, active, dropSpotAt(pose));
      if (!drop) return { error: active ? '无法扔出，请检查手持物品和地上空间' : '手上没有东西' };
      return result('drop', active ?? undefined, '已扔出一件物品', drop.id);
    }
    case 'pickup': {
      const d = p.drops?.find(d => d.id === input.dropId);
      if (!d) return { error: '找不到这件物品' };
      const item = P.pickUp(p, d.id, Math.hypot(d.x - pose.x, d.y - pose.y, d.z - pose.z));
      if (!item) return { error: '离物品太远了' };
      putInBar(bar, P.dropRef(item), false);
      return result('pickup', String(d.id), '已捡回物品');
    }
    default: return { error: '未知操作' };
  }
}
