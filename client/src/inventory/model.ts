import { fishCatalog, qualityNames } from '@lake/shared/fishing';
import { SHOP, type Progress, type Item, type Slot, type Quality, type Drop } from '@lake/shared/progress';

export type InventoryKind = Slot | 'fish' | 'material';
export interface InventoryItem {
  id: string; kind: InventoryKind; sourceId: string; name: string; quantity: number;
  detail: string; equipped?: boolean; catchId?: number; quality?: Quality;
}
export const gearDetail: Record<Item,string> = {
  bamboo:'轻便的入门鱼竿，不能安装鱼饵或配件。', fiberglass:'可安装鱼饵，不能安装配件。', iridium:'可同时安装鱼饵和配件。',
  worm:'缩短咬钩等待。', grub:'缩短咬钩等待，偏向底栖鱼。', fly:'缩短咬钩等待，偏向浮游鱼。',
  cork:'扩大遛鱼时的捕获区。', barbed:'帮助捕获区跟随鱼的位置。', trap:'减缓脱离捕获区时的进度流失。', hunter:'提高遇见水下宝箱的机会。',
};
const materials = new Map<string,[string,string]>([
  ['wood',['木材','木箱里收集到的木料。']], ['stone',['石材','从铁箱收集到的石块。']],
  ['ironOre',['铁矿','可以在铁箱和金箱中找到。']], ['ruby',['红宝石','来自金箱的红色晶石。']], ['shell-ornament',['贝壳挂饰','来自水下宝箱的装饰。']],
]);

/** 读取当前快照；不写存档，也不以图鉴中的历史捕获量代替鱼篓。 */
export function inventoryItems(p: Progress): InventoryItem[] {
  const rows: InventoryItem[] = [];
  for (const sourceId of Object.keys(SHOP) as Item[]) {
    const quantity = p.items[sourceId] ?? 0;
    if (!quantity) continue;
    const {slot:kind,name} = SHOP[sourceId];
    rows.push({id:`item:${sourceId}`, sourceId, kind, name, quantity, detail:gearDetail[sourceId], equipped:p.equipped[kind]===sourceId});
  }
  for (const {fishId:sourceId, catchId, quality, kg, cm} of p.bag) {
    const fish = fishCatalog.find(f=>f.id===sourceId);
    rows.push({id:`catch:${catchId}`, sourceId, catchId, kind:'fish', name:fish?.name ?? sourceId, quantity:1, quality,
      detail:`${qualityNames[quality]} · ${kg} kg / ${cm} cm${fish ? `。${fish.lore}` : ''}`});
  }
  for (const [sourceId,quantity] of Object.entries(p.materials)) {
    if (!quantity) continue;
    const [name,detail] = materials.get(sourceId) ?? [sourceId,'已收集的材料。'];
    rows.push({id:`material:${sourceId}`, sourceId, kind:'material', name, quantity, detail});
  }
  return rows;
}

/** 地上物品的显示信息：与背包行同一套类别、图标和名称。 */
export function dropView(d: Drop): { kind: InventoryKind; sourceId: string; label: string } {
  if (d.kind === 'item') return { kind: SHOP[d.sourceId].slot, sourceId: d.sourceId, label: SHOP[d.sourceId].name };
  if (d.kind === 'material') return { kind: 'material', sourceId: d.sourceId, label: materials.get(d.sourceId)?.[0] ?? d.sourceId };
  return { kind: 'fish', sourceId: d.fish.fishId, label: fishCatalog.find(f=>f.id===d.fish.fishId)?.name ?? d.fish.fishId };
}
