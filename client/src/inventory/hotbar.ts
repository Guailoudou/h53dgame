import type {Progress} from '@lake/shared/progress';
import type {InventoryItem} from './model';

// v1 存档的快捷栏是可选附加信息；损坏的槽位不能让整份进度失效。
export function restoreBar(p:Progress, rows:InventoryItem[]) {
  const raw=p.hotbar, ids=new Set(rows.map(row=>row.id));
  const selected=Number.isInteger(raw?.selected)&&raw!.selected>=0&&raw!.selected<9?raw!.selected:0;
  const slots=Array.from({length:9},(_,i)=>{
    const id=Array.isArray(raw?.slots)?raw.slots[i]:i===0?`item:${p.equipped.rod}`:null;
    return typeof id==='string'&&ids.has(id)?id:null;
  });
  return p.hotbar={selected,slots};
}
export function bindSlot(bar:NonNullable<Progress['hotbar']>,id:string,index:number){
  bar.slots=bar.slots.map((old,i)=>i===index?id:old===id?null:old);
}
export function swapSlots(bar:NonNullable<Progress['hotbar']>,a:number,b:number){
  const slots=[...bar.slots];[slots[a],slots[b]]=[slots[b],slots[a]];bar.slots=slots;
}
