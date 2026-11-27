import * as F from '@lake/shared/fishing';
import * as P from '@lake/shared/progress';
export const periods={morning:'早',noon:'午',evening:'晚',night:'夜'};
export function environment(now=Date.now()){const n=Math.floor(now/120000);return {time:(Object.keys(periods) as F.TimeOfDay[])[n%4],weather:(Math.floor(n/4)%2?'rain':'sunny') as F.Weather}}
export const day=()=>Math.floor(Date.now()/86400000);
export function offer(p:P.Progress,id:string){const f=F.fishCatalog.find(f=>f.id===id)!;const today=Math.max(day(),p.market.day);return {day:today,specialId:P.dailySpecial(F.fishCatalog.map(f=>f.id),today),basePrice:f.basePrice,baseKg:f.baseWeightG/1000}}
export class Fishing {
 phase:'idle'|'charge'|'wait'|'bite'|'chase'|'show'='idle';frame=0;held=false;cast?:F.Cast;chase?:F.ChaseState;card?:F.CatchCard;hint='';spent?:F.Equipment['bait'];
 constructor(readonly p:P.Progress,readonly save:()=>void,readonly beep:()=>void){}
 press(on:boolean,near:boolean){this.held=on;
 if(on&&this.phase==='idle'){if(!near||!this.p.equipped.rod){this.hint=!near?'请走到大湖水边':'';return}this.phase='charge';this.frame=0;this.hint='松开抛竿';return}
 if(!on&&this.phase==='charge'){const e=this.p.equipped;this.cast=F.cast({...environment(),heldFrames:this.frame,seed:crypto.getRandomValues(new Uint32Array(1))[0],equipment:{level:P.fishingLevel(this.p),rod:e.rod as F.Equipment['rod'],bait:(e.bait??undefined) as F.Equipment['bait'],tackle:(e.tackle??undefined) as F.Equipment['tackle']}});this.spent=P.consumeBait(this.p) as F.Equipment['bait'];this.phase='wait';this.hint=this.cast.perfectCast?'完美抛竿！':'等浮漂下沉…';this.frame=0;this.save();return}
 if(on&&this.phase==='bite'){const s=F.hook(this.cast!,this.frame);if(s){this.phase='chase';this.chase=s;this.hint='按住上升 · 松开下落'}}}
 cancel(){if(this.spent){this.p.items[this.spent]=(this.p.items[this.spent]??0)+1;this.p.equipped.bait=this.spent;this.spent=undefined;this.save()}this.phase='idle';this.held=false;this.hint='这一竿已收回'}
 step(){if(this.phase==='idle'||this.phase==='show')return;++this.frame;
 if(this.phase==='wait'||this.phase==='bite'){const mode=F.castPhase(this.cast!,this.frame);if(mode==='bite'&&this.phase!=='bite'){this.phase='bite';this.hint='! 咬钩了，立即按下';this.beep()}else if(mode==='missed'){this.phase='idle';this.spent=undefined;this.hint='鱼跑了'}else if(mode==='false-tug')this.hint='浮漂轻晃，继续等';else if(mode==='waiting'&&this.hint==='浮漂轻晃，继续等')this.hint='等浮漂下沉…';return}
 if(this.phase!=='chase')return;const c=this.cast!,s=this.chase!;F.stepChase(c.chase,s,this.held);if(s.outcome==='playing')return;
 this.spent=undefined;const card=F.settle(c,s,Object.fromEntries(Object.entries(this.p.journal).map(([id,r])=>[id,Math.round(r.maxKg*1000)])));
 if(!card){this.phase='idle';this.hint='鱼挣脱了';return}this.phase='show';this.card=card;P.recordCatch(this.p,{fishId:card.fishId,kg:card.weightG/1000,cm:card.lengthCm,quality:card.quality},day(),card.xp);if(card.treasure)P.grantFishingTreasure(this.p,card.treasure);this.save();this.hint='收获入包';}
}
