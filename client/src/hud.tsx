import {render, type ComponentChildren} from 'preact';
import type {Action} from './input';
export interface HUDState {hotbar:ComponentChildren;place:string; sky:string; coins:number; level:number; targets:ReadonlyArray<{id:string;label:string}>; selected?:string; castLabel:string; hint:string; modal:boolean; meter?:{fish:number;center:number;height:number;progress:number;treasure?:number};power?:number;session?:string;online?:boolean}
const tools:[Action,string][]=[['bag','背包'],['journal','鱼图鉴'],['map','地图'],['menu','菜单']];
const moves:[Action,string][]=[['drop','扔出'],['jump','跳跃'],['sit','坐下'],['wave','挥手']];
export const Help=()=> <><p>WASD 移动，Shift 跑步，空格跳跃。点击场景锁定视角，这一下不抛竿；鼠标转镜头，Ctrl＋滚轮缩放。Esc、切出或打开面板释放鼠标。无法锁定时可用右键拖动。手机用左下摇杆移动，场景拖动转镜头，双指缩放。</p><p>B 打开背包，底部是同一排九格：点物品再点格子放入（也可直接拖动），格子之间可交换，拖回物品区即移出。按 1–9、滚轮或轻点九格切换手持物，手里显示该物品。Q 或「扔出」把手上物品扔到前方一个，靠近后按 F 捡回。手持鱼竿靠近水岸，按住左键或「钓鱼」蓄力，松开抛竿。看到「!」立即按下；追鱼时按住上升、松开下落。</p><p>↑ ↓ 选择附近目标，F 互动，也可点选。C 坐下，V 挥手，L 图鉴，M 地图，H 帮助，T 打开联机聊天，Esc 返回。广场东侧可走近五子棋桌互动：单机由两人轮流落子；联机可围观或入座。</p></>;
const percent=(value:number)=>`${Math.min(1,Math.max(0,value))*100}%`;
export function paintHUD(root:HTMLElement,s:HUDState,act:(a:Action,id?:string)=>void,panel?:{title:string;body:ComponentChildren;close?:()=>void;blur?:boolean;closeLabel?:string;closeDisabled?:boolean}){
 const button=([id,name]:[Action,string])=><button key={id} onClick={()=>act(id)}>{name}</button>;
 render(<><header hidden={s.modal}><strong>{s.place}</strong><span>{s.sky}</span><span>金币 {s.coins}</span><span>钓鱼 Lv.{s.level}</span></header>
 <nav hidden={s.modal} aria-label="随身菜单">{tools.map(button)}{s.online&&button(['chat','聊天'])}</nav>{s.session&&<div hidden={s.modal} class="session-status">{s.session}</div>}<div hidden={s.modal} class="message" role="status">{s.hint}</div>
 <div hidden={s.modal} class="joystick" id="stick" aria-label="移动摇杆"><i/></div>
 {!s.modal&&s.hotbar}<section class="controls" hidden={s.modal}>{s.targets.length>0&&<aside aria-label="附近互动">{s.targets.length>1&&<small>↑ ↓ 切换 · F 确认</small>}{s.targets.map(t=><button key={t.id} aria-current={s.selected===t.id?'true':undefined} onClick={()=>act('interact',t.id)}>{s.selected===t.id?'▸ ':''}{t.label}</button>)}</aside>}<div>{moves.map(button)}</div><div hidden={!s.castLabel}><button id="cast">{s.castLabel}</button></div></section>
 {s.power!==undefined&&<label class="power">抛竿力度 <progress max="1" value={s.power}/></label>}
 {s.meter&&<div class="reel" aria-label="追鱼"><div class="track"><i class="zone" style={{bottom:percent(s.meter.center-s.meter.height/2),height:percent(s.meter.height)}}/><b style={{bottom:percent(s.meter.fish)}}>🐟</b>{s.meter.treasure!==undefined&&<b style={{bottom:percent(s.meter.treasure)}}>📦</b>}</div><div class="progress"><i style={{height:percent(s.meter.progress)}}/></div></div>}
 {panel&&<div class={panel.blur?'shade shade-blur':'shade'}><article role="dialog" aria-modal="true" aria-label={panel.title}><div class="heading"><h1>{panel.title}</h1>{panel.close&&<button onClick={panel.close} disabled={panel.closeDisabled}>{panel.closeLabel??'返回'}</button>}</div>{panel.body}</article></div>}</>,root);
}
