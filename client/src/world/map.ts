// Metres, +z south; final world bounds [-256,256) on both axes.
export const MAP_VERSION = 1, CHUNK = 32, WATER = 0, SPAWN = { x: 2, z: 10.9 };
export const LIMIT = { x: 44, north: -28, south: 60 };
export const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi,n));
export const shore = (x: number,z: number) => (Math.hypot(x/27,(z-30)/18)-1)*18;
export function heightByte(x: number,z: number) {
  const d=shore(x,z), hills=.45*Math.sin(x*.11)+.3*Math.cos(z*.16);
  return clamp(Math.round(32+8*clamp(d*.35,-3,1.6+hills)),0,255);
}
// Row-major Uint8 height: (byte-32)/8 metres; shared border samples are identical.
export function ground(x: number,z: number) {
  const i=Math.floor(x), j=Math.floor(z), u=x-i, v=z-j;
  const a=heightByte(i,j), b=heightByte(i+1,j), c=heightByte(i,j+1), d=heightByte(i+1,j+1);
  return ((u+v<=1 ? a+(b-a)*u+(c-a)*v : d+(c-d)*(1-u)+(b-d)*(1-v))-32)/8;
}
export const houses = [ {x:-10,z:-6,w:6,d:5,color:0xcc7055}, {x:11,z:-15,w:5,d:4,color:0x4e8f97}, {x:-22,z:-17,w:5,d:4,color:0x9d7790}, {x:25,z:0,w:5,d:4,color:0xd89e57} ];
export const board = {x:6,z:-4};
export const trees = [[-22,3],[-30,9],[-32,20],[-34,34],[-27,48],[-18,54],[-5,53],[10,56],[22,51],[31,44],[34,34],[34,23],[32,15],[18,6],[26,-14],[0,-22],[-13,-21],[-31,-9]];
// Special hiding places are reached by jumping the crates beside the shop and the old tree.
export const platforms = [ {x:-16,z:-6,w:1.8,d:1.8,h:1.0}, {x:-14,z:-6,w:1.8,d:1.8,h:2.1}, {x:-10,z:-6,w:6,d:5,h:3.3}, {x:-24.6,z:4,w:1.5,d:1.5,h:1}, {x:-23.5,z:2.5,w:1.6,d:1.6,h:2}, {x:-22,z:3,w:2.2,d:2.2,h:3.1} ];
export const chests = [[-7,-10,0],[-18,-16,0],[15,-16,0],[24,3,0],[7,-7,0],[-31,-10,0],[-12,-23,0],[19,5,0],[32,14,0],[34,24,0],[33,36,0],[29,46,0],[20,51,0],[10,54,0],[-6,54,0],[-20,52,0],[-28,46,0],[-33,34,0],[-32,21,0],[-30,10,0],[2,7,0],[40,-2,0],[-10,-6,3.3],[-22,3,3.1],[-39,1,0]].map(([x,z,h],i)=>({id:`chest-${String(i+1).padStart(2,'0')}`,x,z,y:ground(x,z)+h}));
export function inside(x:number,z:number,b:{x:number,z:number,w:number,d:number},pad=0){return Math.abs(x-b.x)<=b.w/2+pad && Math.abs(z-b.z)<=b.d/2+pad;}
export function floorAt(x:number,z:number){
  let floor=ground(x,z);
  for(const p of platforms) if(inside(x,z,p,.12)) floor=Math.max(floor,ground(p.x,p.z)+p.h);
  return floor;
}
export function passable(x:number,z:number,feet:number){
  if(Math.abs(x)>LIMIT.x || z<LIMIT.north || z>LIMIT.south || shore(x,z)<.3) return false;
  if(houses.slice(1).some(h=>inside(x,z,h,.35)) || inside(x,z,{...board,w:2.1,d:.4},.25)) return false;
  if(trees.some(([tx,tz])=> Math.hypot(x-tx,z-tz)<.5 && feet<ground(tx,tz)+3)) return false;
  return floorAt(x,z)<=feet+.32;
}
export function nearbyAt(x:number,y:number,z:number,opened:ReadonlySet<string>){
  const targets:{id:string;label:string;distance:number}[]=[];
  const shopDistance=Math.hypot(x+10,z+2.9),boardDistance=Math.hypot(x-board.x,z-board.z);
  if(shopDistance<3)targets.push({id:'shop',label:'进入商店',distance:shopDistance});
  if(boardDistance<3)targets.push({id:'board',label:'读公告',distance:boardDistance});
  for(const c of chests){const distance=Math.hypot(c.x-x,c.y-y,c.z-z);if(!opened.has(c.id)&&distance<=3)targets.push({id:c.id,label:`开启宝箱 ${c.id.slice(-2)}`,distance});}
  return {fish:shore(x,z)>=0&&shore(x,z)<3,targets};
}
