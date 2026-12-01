import {useState} from 'preact/hooks';
import * as P from '@lake/shared/progress';
import {fishCatalog,qualityNames,rods,type Equipment} from '@lake/shared/fishing';
import {ItemIcon} from '../inventory';
import {gearDetail} from '../inventory/model';
import {offer} from '@lake/shared/clock';
import './shop.css';

const names={rod:'鱼竿',bait:'鱼饵',tackle:'配件',fish:'鱼获收购'};
type Category=keyof typeof names;
const categories=Object.keys(names) as Category[];
const ids=Object.keys(P.SHOP) as P.Item[];
const samples={rod:'bamboo',bait:'worm',tackle:'hunter',fish:'crucian'};
function Coin(){return <svg class="shop-coin" viewBox="0 0 24 24" role="img" aria-label="金币"><circle cx="12" cy="12" r="10" fill="#e6b85e" stroke="#795525" strokeWidth="2"/><path d="m12 5 5 7-5 7-5-7z" fill="#fff3b8" stroke="#976e35"/></svg>}
function Stock(){return <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2"><path d="m3 8 9-4 9 4v10l-9 4-9-4zM3 8l9 4 9-4m-9 4v10"/></svg>}
export function Shop({p,buy,sell,equip,busy,now}:{p:P.Progress;buy:(id:P.Item)=>void;sell:(id:number)=>void;equip:(id:P.Item)=>void;busy:boolean;now:number}){
  const [cat,setCat]=useState<Category>('rod'),[selection,select]=useState<string|number>('bamboo');
  const rows=cat==='fish'?p.bag.map(f=>({key:f.catchId,sourceId:f.fishId,kind:cat,name:fishCatalog.find(x=>x.id===f.fishId)!.name,price:P.quoteFish(p,f,offer(p,f.fishId,now)),detail:`${qualityNames[f.quality]} · ${f.kg} kg / ${f.cm} cm`})):
    ids.filter(id=>P.SHOP[id].slot===cat).map(id=>({key:id,sourceId:id,kind:cat,name:P.SHOP[id].name,price:P.SHOP[id].price,detail:gearDetail[id]}));
  const row=rows.find(r=>r.key===selection)??rows[0];
  const id=row&&typeof row.key==='string'?row.key:undefined, gear=id&&P.SHOP[id];
  const owned=id?p.items[id]??0:row?p.bag.filter(f=>f.fishId===row.sourceId).length:0;
  const blocked=gear&&(gear.slot!=='bait'&&owned?'已持有':P.fishingLevel(p)<gear.level?`钓鱼 Lv.${gear.level} 解锁`:p.coins<gear.price?'金币不足':'');
  const special=cat==='fish'&&fishCatalog.find(f=>f.id===offer(p,'crucian',now).specialId);
  return <section class="shop-ui"><div class="shop-strip"><span>湖畔交易所</span><span class="shop-wallet" aria-label={`余额 ${p.coins} 金币`}><Coin/>{p.coins}</span></div>
    <div class="shop-grid"><div class="shop-cats" role="group" aria-label="交易分类">{categories.map(kind=><button key={kind} aria-pressed={cat===kind} onClick={()=>setCat(kind)}><ItemIcon item={{kind,sourceId:samples[kind],name:names[kind]}} size={25}/>{names[kind]}</button>)}</div>
    <div class="shop-list" key={cat}>{special&&<p class="shop-special">今日特供 · {special.name} +50%</p>}{rows.map(r=><button key={r.key} class="shop-row" aria-pressed={row.key===r.key} onClick={()=>select(r.key)}><span class="shop-thumb"><ItemIcon item={r} size={40}/></span><span><strong>{r.name}</strong><small>{typeof r.key==='number'?r.detail:`每份 ×${P.SHOP[r.key].quantity}`}</small></span><span class="shop-price"><Coin/>{r.price}</span></button>)}{!row&&<p>鱼篓是空的，钓到鱼再来吧。</p>}</div>
    <div class="shop-card">{row?<><div class="shop-art"><ItemIcon item={row} size={88}/></div><div class="shop-info"><small>{names[cat]}{gear&&` · Lv.${Math.max(1,gear.level)}`}</small><h2>{row.name}</h2><p>{row.detail}</p><span class="shop-stock"><Stock/>持有 ×{owned}</span></div><div class="shop-actions">{id&&gear&&owned>0&&<button disabled={busy||p.equipped[gear.slot]===id||(gear.slot!=='rod'&&!rods[p.equipped.rod as Equipment['rod']]?.[gear.slot])} onClick={()=>equip(id)}>{p.equipped[gear.slot]===id?'已装备':'装备'}</button>}<button class="shop-trade" disabled={busy||!!blocked} onClick={()=>{if(typeof row.key==='number')sell(row.key);else buy(row.key)}}>{blocked||(gear?`购买 ×${gear.quantity}`:'出售')} <Coin/>{row.price}</button></div></>:<div class="shop-empty"><Stock/>暂无可出售的鱼获</div>}</div></div></section>;
}
