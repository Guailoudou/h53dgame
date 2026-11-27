import {fishCatalog, gearEffects, qualityMultipliers, treasureTable} from './catalog.ts';
import type {Behavior, Equipment, Quality, TimeOfDay, Weather} from './catalog.ts';

export const FISHING_HZ = 60;
export const HOOK_FRAMES = 60;
export const MAX_CHASE_FRAMES = 3600;
const clamp = (v:number, lo:number, hi:number) => Math.min(hi,Math.max(lo,v));
function frames(n:number) { if (!Number.isSafeInteger(n) || n<0) throw new RangeError('Expected a nonnegative frame'); }
function next(seed:number) { return (Math.imul(seed,1664525)+1013904223)>>>0; }
export function castPower(heldFrames:number) {
  frames(heldFrames);
  return 1-Math.abs(heldFrames%120-60)/60;
}
export interface CastInput {seed:number; heldFrames:number; time:TimeOfDay; weather:Weather; equipment:Equipment}
export interface CatchRoll {fishId:string; weightG:number; lengthCm:number; quality:Quality}
export interface ChaseParams {seed:number; behavior:Behavior; difficulty:number; box:number; magnet:boolean; loss:number; chestChance:number}
// Keep roll and loot server-side; the chase only needs ChaseParams, never the cast seed.
export function cast(input:CastInput) {
  const {equipment, time, weather}=input;
  const power=castPower(input.heldFrames), gear=gearEffects(equipment);
  if (!Number.isInteger(input.seed) || input.seed<0 || input.seed>0xffffffff || !['morning','noon','evening','night'].includes(time) || !['sunny','rain'].includes(weather)) throw new RangeError('Invalid cast context');
  let seed=input.seed;
  const random=()=> (seed=next(seed))/0x100000000;
  const waitFrames=Math.round((120+600*random())*gear.waitFactor);
  const falseTugs=[Math.floor(waitFrames*(.2+.15*random())),Math.floor(waitFrames*(.58+.2*random()))];
  const pool=fishCatalog.filter(f=>power>=f.minPower && f.times.includes(time) && f.weather.includes(weather));
  const weights=pool.map(f=>(f.legendary?.15:1)*(1+power*f.difficulty/25)*(gear.favors===f.behavior?3:1)/(1+f.difficulty/20));
  let choice=random()*weights.reduce((a,b)=>a+b,0);
  const fish=pool[weights.findIndex(w=>(choice-=w)<0)]!;
  const normal=Math.sqrt(-2*Math.log(1-random()))*Math.cos(2*Math.PI*random());
  const scale=Math.exp(.27*normal)*(0.75+power*.55+Math.min(equipment.level,50)*.018);
  const q=random()+.12*power;
  const roll:CatchRoll={fishId:fish.id,weightG:Math.max(1,Math.round(fish.baseWeightG*scale)),lengthCm:Math.max(1,Math.round(fish.baseLengthCm*Math.cbrt(scale))),quality:q>.99?3:q>.79?2:q>.5?1:0};
  let lootDraw=random()*treasureTable.reduce((n,l)=>n+l.weight,0);
  const loot=treasureTable.find(l=>(lootDraw-=l.weight)<0)!;
  const chase:ChaseParams={seed:next(seed),behavior:fish.behavior,difficulty:fish.difficulty,box:gear.box,magnet:gear.magnet,loss:gear.loss,chestChance:gear.chestChance};
  return {power,perfectCast:power===1,waitFrames,falseTugs,roll,chase,loot};
}
export type Cast = ReturnType<typeof cast>;
// Frame zero is release. False tugs are display cues, never an opportunity to hook.
export function castPhase(c:Cast, elapsed:number):'waiting'|'false-tug'|'bite'|'missed' {
  frames(elapsed);
  if (elapsed<c.waitFrames) return c.falseTugs.some(t=>elapsed>=t && elapsed<t+6)?'false-tug':'waiting';
  return elapsed<c.waitFrames+HOOK_FRAMES?'bite':'missed';
}
export type Outcome='playing'|'caught'|'escaped';
export interface ChaseState {
  frame:number; rng:number; fish:number; target:number; nextTurn:number; bottom:number; velocity:number;
  progress:number; perfect:boolean; outcome:Outcome; chest:number|null; chestFrame:number; chestTicks:number;
}
// Positions use 0 (bottom) .. 1000, progress uses 0 .. 10000. All chase math is integer.
export function startChase(p:ChaseParams):ChaseState {
  let s=next(p.seed); const appears=s/0x100000000<p.chestChance;
  s=next(s); const chest=appears?80+s%841:null;
  s=next(s); return {frame:0,rng:s,fish:500,target:500,nextTurn:0,bottom:500-Math.floor(p.box/2),velocity:0,progress:3000,perfect:true,outcome:'playing',chest,chestFrame:45+s%50,chestTicks:0};
}
export function hook(c:Cast, elapsed:number) {return castPhase(c,elapsed)==='bite'?startChase(c.chase):null;}
// Mutates only the caller-owned state. Call once per simulated frame, not per render.
export function stepChase(p:ChaseParams,s:ChaseState,held:boolean):void {
  if(s.outcome!=='playing') return;
  if(s.frame>=s.nextTurn) {
    s.rng=next(s.rng); const roll=s.rng%1001;
    s.target=p.behavior==='sinker'?Math.floor(roll*roll/1000):p.behavior==='floater'?1000-Math.floor(roll*roll/1000):roll;
    s.rng=next(s.rng);
    s.nextTurn=s.frame+Math.max(8,Math.floor((90-p.difficulty/2+(s.rng%30))/(p.behavior==='dart'?2:1)));
  }
  const speed=2+Math.floor(p.difficulty/10)+(p.behavior==='dart'?8:p.behavior==='mixed' && (s.rng>>>31)?5:0);
  s.fish+=clamp(s.target-s.fish,-speed,speed);
  const center=s.bottom+p.box/2;
  s.velocity=clamp(s.velocity+(held?2:-2),-17,17);
  s.bottom+=s.velocity+(p.magnet && Math.abs(center-s.fish)<p.box?Math.sign(s.fish-center)*3:0);
  if(s.bottom<0) {s.bottom=0;s.velocity=Math.floor(Math.abs(s.velocity)*.45);}
  if(s.bottom>1000-p.box) {s.bottom=1000-p.box;s.velocity=0;}
  const inside=(y:number)=>y>=s.bottom && y<=s.bottom+p.box;
  const covered=inside(s.fish);
  s.progress=clamp(s.progress+(covered?45:-p.loss),0,10000);
  s.perfect &&= covered;
  if(s.chest!==null && s.frame>=s.chestFrame && s.chestTicks<45) s.chestTicks=inside(s.chest)?s.chestTicks+1:0;
  ++s.frame;
  if(s.progress===10000) s.outcome='caught';
  else if(s.progress===0 || s.frame>=MAX_CHASE_FRAMES) s.outcome='escaped';
}
export interface InputEdge {frame:number; held:boolean}
export function replay(p:ChaseParams,edges:readonly InputEdge[]):ChaseState {
  if(edges.length>MAX_CHASE_FRAMES) throw new RangeError('Too many input edges');
  let last=-1,held=false;
  for(const e of edges) {
    frames(e.frame);
    if(e.frame<=last || e.frame>=MAX_CHASE_FRAMES || typeof e.held!=='boolean' || e.held===held) throw new RangeError('Invalid input timeline');
    last=e.frame; held=e.held;
  }
  const s=startChase(p); held=false;
  for(let i=0;s.outcome==='playing';) {
    if(edges[i]?.frame===s.frame) held=edges[i++]!.held;
    stepChase(p,s,held);
  }
  if(last>=s.frame) throw new RangeError('Input after terminal frame');
  return s;
}
export type FishRecords=Readonly<Record<string,number>>;
// Only settle a locally simulated or authoritative replay result, not a client-supplied state.
export function settle(c:Cast,s:ChaseState,records:FishRecords={}) {
  if(s.outcome!=='caught') return null;
  const r=c.roll, fish=fishCatalog.find(f=>f.id===r.fishId)!;
  const quality=Math.min(3,r.quality+(s.perfect?1:0)) as Quality;
  const newRecord=r.weightG>(records[fish.id]??0);
  const value=Math.max(1,Math.round(fish.basePrice*qualityMultipliers[quality]*r.weightG/fish.baseWeightG));
  return {...r,name:fish.name,quality,perfect:s.perfect,newRecord,baseValue:value,xp:Math.round((10+fish.difficulty)*(s.perfect?1.5:1)),treasure:s.chestTicks>=45?c.loot:null,records:newRecord?{...records,[fish.id]:r.weightG}:records};
}
export type CatchCard=NonNullable<ReturnType<typeof settle>>;
