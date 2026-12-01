import { TABLES, TABLE_REACH } from '../tables.ts';
import type { TableSpot } from '../tables.ts';
import type { Pose } from '../online.ts';

// 单位米，+z 向南；最终世界范围两轴都是 [-256,256)。第 1 版开放区约 168m × 168m。
export const MAP_VERSION = 2, CHUNK = 32, WATER = 0, SPAWN = { x: 2, z: 10.9 };
export const LIMIT = { x: 84, north: -60, south: 108 };
export const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi,n));
const smooth = (a: number, b: number, v: number) => { const t = clamp((v-a)/(b-a),0,1); return t*t*(3-2*t); };
type P2 = [number, number];
export function segDist(x: number, z: number, line: readonly P2[]) {
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const [ax,az] = line[i-1], [bx,bz] = line[i], dx = bx-ax, dz = bz-az, t = clamp(((x-ax)*dx+(z-az)*dz)/(dx*dx+dz*dz),0,1);
    best = Math.min(best, Math.hypot(x-ax-dx*t, z-az-dz*t));
  }
  return best;
}
/** 大湖东口流出的小河，向东南汇入南湖。 */
export const RIVER: P2[] = [[22,33],[38,37],[52,44],[60,58],[58,70],[50,80]];
export const PATHS: P2[][] = [
  [[0,12],[0,-6],[-2,-30],[-8,-46],[-12,-57]],                                    // 北坡小路
  [[0,-6],[-26,-5],[-44,-12],[-52,-28]],                                            // 西林、池塘
  [[0,-6],[28,-5],[44,4],[46,24],[46,52],[40,64],[30,72]],                          // 东路过桥到南湖
  [[-26,-5],[-38,16],[-40,44],[-30,64],[-8,74],[14,72],[30,72]],                    // 西岸环湖
  [[28,-5],[50,-16],[55,-24]],                                                      // 东北岩台脚下
];
export const pathDist = (x: number, z: number) => Math.min(...PATHS.map(p => segDist(x,z,p)));
/** 到最近水边的近似距离（米）：陆地为正，水里为负。南湖小岛算陆地。 */
export function shore(x: number, z: number) {
  const lake = (Math.hypot(x/27,(z-30)/18)-1)*18;
  const south = Math.max((Math.hypot((x-36)/24,(z-88)/13)-1)*13, 4.6-Math.hypot(x-44,z-90));
  const pond = (Math.hypot((x+62)/11,(z+36)/8)-1)*8;
  return Math.min(lake, south, pond, segDist(x,z,RIVER)-3.2);
}
function bump(x: number, z: number, cx: number, cz: number, r: number, a: number) { const d = Math.hypot(x-cx,z-cz)/r; return d >= 1 ? 0 : a*(1-d*d)*(1-d*d); }
/** 坡地起伏：北坡、西北林丘、东北岩台、西南缓丘、东南高地；小镇和岸边压平。 */
function relief(x: number, z: number) {
  return smooth(-26,-58,z)*(4.6+1.4*Math.sin(x*.09)) + bump(x,z,-44,-44,22,4.2) + bump(x,z,60,-30,20,4.8) + bump(x,z,-62,62,24,2.6)
    + bump(x,z,72,86,18,3.2) + bump(x,z,-62,10,18,1.4) + .7*Math.sin(x*.05+1)*Math.cos(z*.045) + .35*Math.sin(x*.13+z*.07);
}
export function heightByte(x: number, z: number) {
  const d = shore(x,z), hills = .45*Math.sin(x*.11)+.3*Math.cos(z*.16);
  const mask = smooth(.5,12,d)*smooth(18,36,Math.hypot(x,z+6));
  return clamp(Math.round(32+8*(clamp(d*.35,-3,1.6+hills)+Math.max(-.6,relief(x,z))*mask)),0,255);
}
// 行主序 Uint8 高度：(byte-32)/8 米；相邻区块的边界采样完全相同。
export function ground(x: number, z: number) {
  const i = Math.floor(x), j = Math.floor(z), u = x-i, v = z-j;
  const a = heightByte(i,j), b = heightByte(i+1,j), c = heightByte(i,j+1), d = heightByte(i+1,j+1);
  return ((u+v <= 1 ? a+(b-a)*u+(c-a)*v : d+(c-d)*(1-u)+(b-d)*(1-v))-32)/8;
}
export interface Box { x: number; z: number; w: number; d: number }
/** 第 0 栋是商店。全部是实心墙。 */
export const houses = [
  {x:-10,z:-6,w:6,d:5,color:0xe0775a,name:'shop'}, {x:11,z:-15,w:5,d:4,color:0x4f9fb0,name:'house'}, {x:-22,z:-17,w:5,d:4,color:0xa983b5,name:'house'},
  {x:25,z:0,w:5,d:4,color:0xe8a956,name:'house'}, {x:-42,z:-16,w:4,d:3.5,color:0x6d9f6a,name:'hut'}, {x:-2,z:90,w:4.4,d:4,color:0xd27f6c,name:'hut'},
];
export const board = {x:6,z:-4};
export const fountain = {x:0,z:-6,r:1.9};
export type PlatformKind = 'dock'|'bridge'|'stone'|'rock'|'branch';
export interface Platform extends Box { top: number; kind: PlatformKind }
const plat = (kind: PlatformKind, x: number, z: number, w: number, d: number, top: number): Platform => ({kind,x,z,w,d,top});
/** 一组以同一地面高度为基准的台阶，后一级要跳上去。 */
const climb = (kind: PlatformKind, steps: [number,number,number,number][]) => { let top = 0; return steps.map(([x,z,s,h],i) => plat(kind,x,z,s,s,top = i ? top+h-steps[i-1][3] : Math.max(ground(x,z),...steps.map(([a,b]) => ground(a,b)-1.1))+h)); };
export const platforms: Platform[] = [
  plat('dock',-19.4,44,6.4,1.8,.5), plat('dock',26,77.6,1.8,6.2,.5), plat('dock',-52.6,-36,6.2,1.8,.5),           // 码头
  plat('bridge',46,41,3.2,11.5,.78),                                                                           // 河上木桥
  ...[76.4,77.8,79.2,80.6,82,83.4,84.8].map((z,i) => plat('stone',44+(i%2?.35:-.35),z,1.6,1.6,.32)),            // 去小岛的踏石
  ...climb('rock',[[57.2,-31,1.6,1.05],[59,-32.6,1.6,2.05],[60.9,-33.9,1.8,3],[62.9,-35.2,2.6,3.1]]),     // 东北岩柱
  ...climb('branch',[[-43.4,-46.6,1.4,1],[-44.6,-49,1.4,2],[-46,-49.2,1.6,3],[-47.6,-47.4,2.4,3.9]]),  // 西北老树
  ...climb('rock',[[74.6,101,2,1.2],[77,102.6,2,2.4],[79.6,104.4,2.6,2.5]]),                           // 东南角岩阶
];
/** 不能踩上去的岩石和树干：r 半径，h 高。 */
export const rocks: [number,number,number,number][] = [
  [-15.4,-50,1.9,3.2], [-18.4,-47.2,1.8,2.8], [-18.2,-52.8,1.7,2.6],        // 北坡岩缝（只朝西开口）
  [-73,98,2.3,3.2], [-76.6,96.4,2,2.8], [-79.6,97.4,1.6,2.4],               // 西南角乱石
  [-46,-46,1.4,3.6],                                                         // 西北老树树干
  [72.4,100.4,1.8,2.6], [80.8,100.6,1.6,2.4],                                // 东南角
  [61,52,.9,.8],                                                             // 河湾倒木旁
];
/** 宝箱坐标；档位见 shared/progress/chests.ts。 */
const chestSpots: [string,number,number,number?][] = [
  ['v2-01',-55,8], ['v2-02',-18,-50], ['v2-03',65,52], ['v2-04',-77.4,100.6],
  ['v2-05',44,91.5], ['v2-06',63.2,-35.4], ['v2-07',-48.2,-46.8], ['v2-08',80,104.8],
];
export function inside(x: number, z: number, b: Box, pad = 0) { return Math.abs(x-b.x) <= b.w/2+pad && Math.abs(z-b.z) <= b.d/2+pad; }
export function floorAt(x: number, z: number) {
  let floor = ground(x,z);
  for (const p of platforms) if (inside(x,z,p,.12)) floor = Math.max(floor,p.top);
  return floor;
}
export function tableSeatPose(table: TableSpot, index: number): Pose {
  const [dx, dz] = table.seats[index];
  const x = table.x + dx, z = table.z + dz;
  return { x, z, y: floorAt(x, z), yaw: Math.atan2(-dx, -dz) };
}
function nearestTableSeat(table: TableSpot, x: number, z: number): Pose {
  const seats = table.seats.map((_, index) => tableSeatPose(table, index));
  return seats.reduce((best, seat) => Math.hypot(x - seat.x, z - seat.z) < Math.hypot(x - best.x, z - best.z) ? seat : best);
}
export const tableDistance = (table: TableSpot, { x, y, z }: Pick<Pose, 'x' | 'y' | 'z'>) =>
  Math.hypot(x - table.x, z - table.z, y - floorAt(table.x, table.z));
export const chests = chestSpots.map(([id,x,z]) => ({id,x,z,y:floorAt(x,z)}));
const hash = (i: number) => { const s = Math.sin(i*127.1+311.7)*43758.5453; return s-Math.floor(s); };
const forests: [number,number,number,number][] = [[-52,6,24,.9],[-44,-42,22,1],[-58,72,24,.8],[66,14,18,.7],[70,-48,16,.6],[-22,-46,14,.5],[20,-44,16,.6],[74,72,14,.7],[-72,-12,12,.8],[-10,96,14,.5]];
const keepClear: [number,number,number][] = [...chestSpots.map(([,x,z]) => [x,z,4] as [number,number,number]), ...rocks.map(([x,z,r]) => [x,z,r+1.6] as [number,number,number]), [SPAWN.x,SPAWN.z,8]];
/** [x, z, 大小, 0 阔叶 / 1 针叶]；程序生成，结果固定。 */
export const trees: [number,number,number,number][] = [];
for (let x = -82, n = 0; x <= 82; x += 4) for (let z = -58; z <= 106; z += 4, n++) {
  const tx = x+(hash(n)-.5)*3.2, tz = z+(hash(n+7e3)-.5)*3.2;
  const dens = Math.max(.05, ...forests.map(([cx,cz,r,a]) => (1-Math.hypot(tx-cx,tz-cz)/r)*a));
  if (hash(n+3e3) > dens || shore(tx,tz) < 2.6 || pathDist(tx,tz) < 3.4 || Math.hypot(tx,tz+6) < 27 || Math.abs(tx) > 81 || tz < -57 || tz > 105) continue;
  if ([...houses,...platforms].some(b => inside(tx,tz,b,2.5)) || keepClear.some(([cx,cz,r]) => Math.hypot(tx-cx,tz-cz) < r)) continue;
  trees.push([tx, tz, .8+hash(n+5e3)*.5, tz < -30 || hash(n+9e3) < .25 ? 1 : 0]);
}
// 西林宝箱四周一圈树，只在西侧留缝；小镇和湖边点缀几棵。
for (let k = 0; k < 7; k++) { const a = Math.PI*(-.62+k*.21)+Math.PI/2; trees.push([-55+Math.sin(a)*2.9, 8+Math.cos(a)*2.9, .85+hash(k)*.2, 0]); }
trees.push([-20,4,1.1,0],[18,7,1,0],[26,-14,1.2,0],[-13,-22,1,0],[-31,-8,1.15,1],[0,-23,1,0],[-30,24,1.1,0],[30,20,1,0]);
export function passable(x: number, z: number, feet: number) {
  if (Math.abs(x) > LIMIT.x || z < LIMIT.north || z > LIMIT.south) return false;
  const floor = floorAt(x,z);
  if (shore(x,z) < .3 && !platforms.some(p => inside(x,z,p,.12) && p.top >= feet-.5)) return false;
  if (houses.some(h => inside(x,z,h,.35)) || inside(x,z,{...board,w:2.1,d:.4},.25) || Math.hypot(x-fountain.x,z-fountain.z) < fountain.r) return false;
  if (TABLES.some(table => inside(x, z, table, .3))) return false;
  for (const [tx,tz] of trees) if (Math.abs(x-tx) < .6 && Math.abs(z-tz) < .6 && Math.hypot(x-tx,z-tz) < .55 && feet < ground(tx,tz)+3) return false;
  for (const [rx,rz,r,h] of rocks) if (Math.hypot(x-rx,z-rz) < r*.85 && feet < ground(rx,rz)+h-.1) return false;
  return floor <= feet+.32;
}

export type Motion = Pose & { verticalSpeed: number; air: boolean };
/** x/z 是世界坐标下长度不超过 1 的方向；jump 只在按下的那一帧为 true。 */
export type MoveInput = { x: number; z: number; run: boolean; jump: boolean };
export const WALK_SPEED = 3.7, RUN_SPEED = 6.2;
const GRAVITY = 18, JUMP_SPEED = 7.9, MAX_STEP = 1 / 60;

export function createMotion(pose?: Pose): Motion {
  // Old saves can stand where a table was placed by a later update.
  if (pose) {
    const { x, z } = pose;
    const table = TABLES.find(spot => inside(x, z, spot, .3));
    if (table) pose = nearestTableSeat(table, x, z);
  }
  const x = pose?.x ?? SPAWN.x, z = pose?.z ?? SPAWN.z, floor = floorAt(x,z);
  const y = Math.max(floor,pose?.y ?? floor);
  return {x,y,z,yaw:pose?.yaw ?? 0,verticalSpeed:0,air:y>floor};
}

/** 客户端预测和服务端模拟共用；dt 单位是秒，由调用方提供。 */
export function advanceMotion(state: Motion, input: MoveInput, dt: number): void {
  if (!Number.isFinite(dt) || dt <= 0) return;
  const x = Number.isFinite(input.x) ? input.x : 0, z = Number.isFinite(input.z) ? input.z : 0;
  const speed = (input.run ? RUN_SPEED : WALK_SPEED) / Math.max(1,Math.hypot(x,z));
  if (x || z) state.yaw = Math.atan2(x,z);
  if (input.jump && !state.air) { state.verticalSpeed = JUMP_SPEED; state.air = true; }
  if (!x && !z && !state.air) return;
  // 10 Hz 的服务端步长也要检查窄障碍物，逐轴碰撞保留沿墙滑动和踏上低台阶。
  const steps = Math.ceil(dt/MAX_STEP), step = dt/steps, dx = x*speed*step, dz = z*speed*step;
  for (let i = 0; i < steps; i++) {
    if (state.air) {
      state.y += (state.verticalSpeed - GRAVITY*step/2)*step;
      state.verticalSpeed -= GRAVITY*step;
    }
    if (dx && passable(state.x+dx,state.z,state.y)) state.x += dx;
    if (dz && passable(state.x,state.z+dz,state.y)) state.z += dz;
    const floor = floorAt(state.x,state.z);
    if (state.y <= floor) { state.y = floor; state.verticalSpeed = 0; state.air = false; }
    else if (!state.air) { state.verticalSpeed = 0; state.air = true; }
  }
}

/** 角色前方可站立的落点；水、墙或高台挡路时逐步拉近，最后落在脚下。 */
export function dropSpotAt({x,y,z,yaw}: Pose) {
  const fix = (n: number) => Math.round(n*100)/100;
  for (const distance of [1.7,1.2,.8,.4]) {
    const fx = x+Math.sin(yaw)*distance, fz = z+Math.cos(yaw)*distance;
    if (shore(fx,fz) < .3 || !passable(fx,fz,y+.4)) continue;
    const floor = floorAt(fx,fz);
    if (floor <= y+.4) return {x:fix(fx),y:fix(floor),z:fix(fz)};
  }
  return {x:fix(x),y:fix(floorAt(x,z)),z:fix(z)};
}

/** 能钓鱼的位置：岸边 3 米内，或站在码头、桥、踏石上。 */
export function fishable(x: number, z: number) {
  const d = shore(x,z);
  return (d >= 0 && d < 3) || (d < 0 && platforms.some(p => p.kind !== 'rock' && p.kind !== 'branch' && inside(x,z,p,.12)));
}
/** 浮漂落点：朝最近的深水方向，力度越大越远，保证落在水里。 */
export function castTarget(x: number, z: number, power: number) {
  let gx = shore(x+1,z)-shore(x-1,z), gz = shore(x,z+1)-shore(x,z-1), len = Math.hypot(gx,gz);
  if (len < 1e-4) { gx = 0; gz = -1; len = 1; }
  const dx = -gx/len, dz = -gz/len;
  let n = 2+power*7;
  while (n < 18 && shore(x+dx*n,z+dz*n) > -.8) n += .5;
  return {x:x+dx*n, z:z+dz*n};
}
export const zones = [
  {name:'大湖',test:(x:number,z:number)=>Math.hypot(x/27,(z-30)/18)<1.25},
  {name:'小镇广场',test:(x:number,z:number)=>Math.hypot(x,z+6)<26},
  {name:'南湖',test:(x:number,z:number)=>Math.hypot((x-36)/24,(z-88)/13)<1.3},
  {name:'林间小河',test:(x:number,z:number)=>segDist(x,z,RIVER)<9},
  {name:'西林池塘',test:(x:number,z:number)=>Math.hypot((x+62)/11,(z+36)/8)<1.6},
  {name:'北坡',test:(_x:number,z:number)=>z<-30},
  {name:'西林',test:(x:number)=>x<-30},
  {name:'东岸',test:(x:number)=>x>30},
];
export const zoneAt = (x: number, z: number) => zones.find(zn => zn.test(x,z))?.name ?? '湖畔野地';
export function nearbyAt(x: number, y: number, z: number, opened: ReadonlySet<string>) {
  const targets: {id:string;label:string;distance:number}[] = [];
  const shopDistance = Math.hypot(x+10,z+2.9), boardDistance = Math.hypot(x-board.x,z-board.z);
  if (shopDistance < 3) targets.push({id:'shop',label:'进入商店',distance:shopDistance});
  if (boardDistance < 3) targets.push({id:'board',label:'读公告',distance:boardDistance});
  for (const table of TABLES) {
    const distance = tableDistance(table, {x,y,z});
    if (distance <= TABLE_REACH) targets.push({id:table.id,label:table.name,distance});
  }
  for (const c of chests) { const distance = Math.hypot(c.x-x,c.y-y,c.z-z); if (!opened.has(c.id) && distance <= 3) targets.push({id:c.id,label:`开启宝箱 ${c.id.slice(-2)}`,distance}); }
  return {fish:fishable(x,z),targets};
}
