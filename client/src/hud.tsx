import {render, type ComponentChildren} from 'preact';
import type {Action} from './input';
export interface HUDState {place:string; sky:string; coins:number; level:number; targets:ReadonlyArray<{id:string;label:string}>; selected?:string; castLabel:string; hint:string; modal:boolean; meter?:{fish:number;center:number;height:number;progress:number;treasure?:number};power?:number}
const tools:[Action,string][]=[['bag','背包'],['journal','鱼图鉴'],['map','地图'],['help','操作']];
const moves:[Action,string][]=[['jump','跳跃'],['sit','坐下'],['wave','挥手']];
export const Help=()=> <><p>WASD 移动，Shift 跑步；点击场景进入视角模式，直接移动鼠标转镜头，滚轮缩放；Esc、切出或打开面板会释放鼠标，再点场景恢复（这一下不抛竿）。若不能锁定鼠标，可用右键拖动。手机用左下摇杆移动，推到底奔跑；右侧拖动转镜头，双指缩放。</p><p>靠近水岸，按住空格、鼠标左键或「钓鱼」蓄力，松开抛竿。看到「!」立即按下。追鱼时按住让绿框上升，松开下落；把鱼留在框里，进度满时收鱼。</p><p>靠近时出现附近动作，↑ ↓ 切换，E 确认；也可直接点选。J 跳跃，C 坐下，V 挥手。B 背包，F 图鉴，M 地图，Esc 返回。</p></>;
const percent=(value:number)=>`${Math.min(1,Math.max(0,value))*100}%`;
export function paintHUD(root:HTMLElement,s:HUDState,act:(a:Action,id?:string)=>void,panel?:{title:string;body:ComponentChildren;close?:()=>void}){
 const button=([id,name]:[Action,string])=><button key={id} onClick={()=>act(id)}>{name}</button>;
 render(<><header hidden={s.modal}><strong>{s.place}</strong><span>{s.sky}</span><span>金币 {s.coins}</span><span>钓鱼 Lv.{s.level}</span></header>
 <nav hidden={s.modal} aria-label="随身菜单">{tools.map(button)}</nav><div hidden={s.modal} class="message" role="status">{s.hint}</div>
 <div hidden={s.modal} class="joystick" id="stick" aria-label="移动摇杆"><i/></div>
 <section class="controls" hidden={s.modal}>{s.targets.length>0&&<aside aria-label="附近互动">{s.targets.length>1&&<small>↑ ↓ 切换 · E 确认</small>}{s.targets.map(t=><button key={t.id} aria-current={s.selected===t.id?'true':undefined} onClick={()=>act('interact',t.id)}>{s.selected===t.id?'▸ ':''}{t.label}</button>)}</aside>}<div>{moves.map(button)}</div><div hidden={!s.castLabel}><button id="cast">{s.castLabel}</button></div></section>
 {s.power!==undefined&&<label class="power">抛竿力度 <progress max="1" value={s.power}/></label>}
 {s.meter&&<div class="reel" aria-label="追鱼"><div class="track"><i class="zone" style={{bottom:percent(s.meter.center-s.meter.height/2),height:percent(s.meter.height)}}/><b style={{bottom:percent(s.meter.fish)}}>🐟</b>{s.meter.treasure!==undefined&&<b style={{bottom:percent(s.meter.treasure)}}>📦</b>}</div><div class="progress"><i style={{height:percent(s.meter.progress)}}/></div></div>}
 {panel&&<div class="shade"><article role="dialog" aria-modal="true" aria-label={panel.title}><div class="heading"><h1>{panel.title}</h1>{panel.close&&<button onClick={panel.close}>返回</button>}</div>{panel.body}</article></div>}</>,root);
}
