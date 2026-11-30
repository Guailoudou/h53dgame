import {useEffect,useRef,useState} from 'preact/hooks';
import {qualityNames,rods,type Equipment} from '@lake/shared/fishing';
import type {Progress,Item} from '@lake/shared/progress';
import {ItemIcon,type InventoryItem} from './index';
const groups={all:'全部',rod:'鱼竿',bait:'鱼饵',tackle:'配件',fish:'鱼获',material:'材料'} as const;
/** 正在搬的东西：背包里的一行，或物品栏的一格。 */
type Source={from:'bag';id:string}|{from:'slot';index:number};
interface Moves {assign:(id:string,index:number)=>void;swap:(a:number,b:number)=>void;clear:(index:number)=>void}
type Drag={src:Source;row:InventoryItem;x:number;y:number;id:number;active:boolean;timer?:number};

/** MC 式搬运：点一下拿起、再点目标放下；或直接拖到目标。鼠标与触屏共用 Pointer 事件。 */
function useMover(m:Moves){
  const [held,hold]=useState<Source|null>(null),[ghost,setGhost]=useState<{row:InventoryItem;x:number;y:number}|null>(null);
  const drag=useRef<Drag|null>(null),swallow=useRef(false);
  function place(src:Source,el:Element|null){
    const slot=el?.closest<HTMLElement>('[data-slot]');hold(null);
    if(slot){const i=Number(slot.dataset.slot);if(src.from==='bag')m.assign(src.id,i);else if(src.index!==i)m.swap(src.index,i);}
    else if(src.from==='slot'&&el?.closest('[data-bag]'))m.clear(src.index);
  }
  useEffect(()=>{
    const stop=()=>{const d=drag.current;if(d?.timer)clearTimeout(d.timer);drag.current=null;setGhost(null)};
    const move=(e:PointerEvent)=>{const d=drag.current;if(!d||e.pointerId!==d.id)return;
      if(!d.active){if(Math.hypot(e.clientX-d.x,e.clientY-d.y)<8)return;
        // 触屏在物品区要长按才拖，否则手指滑动是滚动列表。
        if(e.pointerType!=='mouse'&&d.src.from==='bag'){stop();return}d.active=true;}
      setGhost({row:d.row,x:e.clientX,y:e.clientY})};
    const up=(e:PointerEvent)=>{const d=drag.current;if(!d||e.pointerId!==d.id)return;stop();if(!d.active||e.type==='pointercancel')return;
      swallow.current=true;setTimeout(()=>swallow.current=false,0);place(d.src,document.elementFromPoint(e.clientX,e.clientY))};
    const touch=(e:TouchEvent)=>{if(drag.current?.active)e.preventDefault()};
    const o={capture:true};
    window.addEventListener('pointermove',move,o);window.addEventListener('pointerup',up,o);window.addEventListener('pointercancel',up,o);
    window.addEventListener('touchmove',touch,{passive:false});
    return ()=>{stop();window.removeEventListener('pointermove',move,o);window.removeEventListener('pointerup',up,o);window.removeEventListener('pointercancel',up,o);window.removeEventListener('touchmove',touch)};
  },[]);
  function start(e:PointerEvent,src:Source,row:InventoryItem|undefined){if(!row||e.button>0)return;
    const d:Drag={src,row,x:e.clientX,y:e.clientY,id:e.pointerId,active:false};drag.current=d;
    if(e.pointerType!=='mouse'&&src.from==='bag')d.timer=window.setTimeout(()=>{if(drag.current===d){d.active=true;navigator.vibrate?.(15);setGhost({row,x:d.x,y:d.y})}},260);}
  /** 点击：拿着东西就放到这里，否则拿起这里的东西。 */
  function tap(src:Source,el:Element,has:boolean){if(swallow.current)return;
    const same=held&&held.from===src.from&&(held.from==='bag'?held.id===(src as {id:string}).id:held.index===(src as {index:number}).index);
    if(same){hold(null);return}
    if(held&&!(held.from===src.from&&(held.from==='bag'?held.id===(src as {id:string}).id:held.index===(src as {index:number}).index))&&(src.from==='slot'||held.from==='slot'))place(held,el);
    else hold(has?src:null);}
  return {held,hold,ghost,start,tap};
}

export function Backpack({rows,p,slots,index,equip,...moves}:{rows:InventoryItem[];p:Progress;slots:(InventoryItem|undefined)[];index:number;equip:(id:Item)=>void}&Moves){
 const [group,filter]=useState<keyof typeof groups>('all'),[id,select]=useState('');
 const mv=useMover(moves);
 const picked=mv.held?.from==='slot'?slots[mv.held.index]:mv.held?rows.find(r=>r.id===(mv.held as {id:string}).id):undefined;
 const list=rows.filter(r=>group==='all'||r.kind===group),row=picked??list.find(r=>r.id===id)??list[0];
 const rod=rods[p.equipped.rod as Equipment['rod']];
 return <section class="pack"><div class="filters">{(Object.keys(groups) as (keyof typeof groups)[]).map(k=><button key={k} aria-pressed={group===k} onClick={()=>filter(k)}>{groups[k]}</button>)}</div>
  <div class="packbody"><div class="items" data-bag onClick={e=>{if(e.target===e.currentTarget&&mv.held?.from==='slot')mv.tap({from:'bag',id:''},e.currentTarget,false)}}>{list.map(r=><button key={r.id} aria-pressed={r===row} class={mv.held?.from==='bag'&&mv.held.id===r.id?'lifted':''}
    onPointerDown={e=>mv.start(e,{from:'bag',id:r.id},r)} onClick={e=>{select(r.id);mv.tap({from:'bag',id:r.id},e.currentTarget,true)}}><ItemIcon item={r} size={38}/><strong>{r.name}</strong><small>{r.quality!==undefined?qualityNames[r.quality]+' · ':''}×{r.quantity}{slots.some(s=>s?.id===r.id)?' · 栏':''}</small></button>)}{!list.length&&<p>还没有{group==='all'?'物品':groups[group]}。</p>}</div>
  {row&&<section class="detail"><ItemIcon item={row} size={54}/><h2>{row.name}</h2><small>{groups[row.kind]} · 持有 {row.quantity}{row.equipped?' · 已装备':''}</small><p>{row.detail}</p>{(row.kind==='rod'||row.kind==='bait'||row.kind==='tackle')&&<button disabled={row.equipped||(row.kind!=='rod'&&!rod?.[row.kind])} onClick={()=>equip(row.sourceId as Item)}>{row.equipped?'已装备':row.kind!=='rod'&&!rod?.[row.kind]?'需兼容鱼竿':'装备'}</button>}
   <p class="tip">{mv.held?mv.held.from==='bag'?'点物品栏任一格放入':'点另一格交换，点物品区空白处移出':'点物品再点下方格子，或直接拖过去'}</p></section>}</div>
  <Hotbar slots={slots} index={index} mark={mv.held?.from==='slot'?mv.held.index:undefined} pick={()=>{}} slotProps={i=>({'data-slot':i,onPointerDown:(e:PointerEvent)=>mv.start(e,{from:'slot',index:i},slots[i]),onClick:(e:MouseEvent)=>mv.tap({from:'slot',index:i},e.currentTarget as Element,!!slots[i])})}/>
  {mv.ghost&&<div class="ghost" style={{left:mv.ghost.x,top:mv.ghost.y}}><ItemIcon item={mv.ghost.row} size={40}/></div>}</section>
}
export function Hotbar({slots,index,pick,mark,slotProps}:{slots:(InventoryItem|undefined)[];index:number;pick:(i:number)=>void;mark?:number;slotProps?:(i:number)=>Record<string,unknown>}){return <section class="hotbar" aria-label="快捷栏"><small>手持 · {slots[index]?.name??'空手'}</small>{slots.map((r,i)=><button key={i} class={mark===i?'lifted':''} aria-label={`槽 ${i+1}：${r?.name??'空'}`} aria-pressed={i===index} onClick={()=>pick(i)} {...slotProps?.(i)}><b>{i+1}</b>{r&&<><ItemIcon item={r} size={32}/><em>{r.quantity}</em></>}</button>)}</section>}
