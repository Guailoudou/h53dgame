import type { InventoryItem } from './model';

// 从左侧尾鳍到右侧吻部：体形、鳍缘和侧纹都可在小尺寸下辨认。
type FishArt = [color:string, body:string, marking:string];
const fishArt: Record<string,FishArt> = {
  crucian:['#bfab79','M8 15 2 10 3 21 9 18Q17 28 29 16Q23 4 13 11Z','M15 11 16 7 21 10M20 13Q17 16 20 19'],
  minnow:['#a6d5d7','M10 16 2 12 5 16 2 20 10 18Q20 22 30 14Q24 10 10 16Z','M12 17 24 14'],
  carp:['#d4a255','M9 14 2 9 4 16 2 22 10 18Q19 26 29 16L27 12 15 8 13 12Z','M16 14q2 4 4 0m-8 2q2 4 4 0M28 16q3 2 1 5'],
  bitterling:['#d799b2','M10 15 3 12 4 21 10 18Q19 31 28 16Q21 2 10 15Z','M11 17q5-4 11-2M17 21l3 3'],
  perch:['#90ad61','M9 15 2 10 4 21 10 18Q19 27 29 16L25 11 21 7 20 10 17 5 16 10 13 7 12 13Z','M13 13l2 5m2-6 2 6m2-5 2 4'],
  catfish:['#8991a0','M9 16 2 12 3 21 10 18Q23 24 29 18Q32 12 24 12L17 14 14 10 13 15Z','M26 17q4 2 5 5m-5-4q1 5-1 6'],
  loach:['#b69870','M2 11Q8 21 14 16Q21 9 28 13Q32 17 27 18Q22 15 16 20Q7 26 2 16Z','M9 20l2-1m4-1 2-2m3-1 2-1'],
  silver:['#b8d2da','M9 15 2 9 5 16 2 23 10 18Q20 28 29 15L29 12 24 13Q18 6 9 15Z','M21 12q-3 5 1 8M12 18l5 1'],
  grass:['#9cb676','M10 14 2 11 4 16 2 22 10 18Q20 23 30 15Q24 10 18 11L15 8 14 12Z','M11 16l9-2m-6 4 7-2'],
  bream:['#94bcba','M10 16 3 12 4 22 10 18 17 25Q24 23 29 15L18 7Z','M12 16l6-6m0 11 4-3'],
  pike:['#96a869','M9 14 2 9 4 16 2 21 9 18Q20 21 30 16L31 13 25 13 20 11 13 13 10 8Z','M12 16l2-1m3 1 2-1m3 1 2-1'],
  eel:['#858cb3','M2 18Q4 27 10 19Q17 3 28 12Q32 15 28 18Q21 13 16 21Q5 34 2 18Z','M6 23q4 0 8-7t8-5'],
  koi:['#ffe4c3','M10 15Q4 13 2 7L3 17 2 23 10 18Q20 27 29 15Q22 5 10 15Z','M12 15q2-4 4-2l1 5-4 1Zm8-3 3 1-2 3Z'],
  icefish:['#d0e9ea','M9 17 2 14 4 20 10 19Q23 20 30 13Q24 11 19 14Z','M12 17l8-1'],
  'lake-crown':['#88b8d6','M10 14 2 8 4 16 2 24 11 18Q19 28 29 16L25 11 24 5 21 9 18 3 16 9 13 6 13 12Z','M12 16l5 3 5-4m-7-3 3 2 3-2'],
};
export const fishColor = (id:string) => (Object.hasOwn(fishArt,id) ? fishArt[id] : fishArt.crucian)[0];
function fishDrawing(id:string) {
  const [color,body,marking] = Object.hasOwn(fishArt,id) ? fishArt[id] : fishArt.crucian;
  return <><path fill={color} d={body}/><path fill={id==='koi'?'#da7057':'none'} stroke={id==='koi'?'#be5642':'#506561'} strokeWidth="1.2" d={marking}/><circle cx="25.5" cy="14.8" r="1.15" fill="#263d40" stroke="none"/></>;
}
function gearDrawing(id:string) {
  switch (id) {
    case 'bamboo': return <><path fill="#d3ac63" d="M4 28 2 26Q14 7 28 4Q17 10 4 28Z"/><path d="m9 18 2 1m5-9 2 1M28 4v14q0 5-4 3"/></>;
    case 'fiberglass': case 'iridium': return <><path fill={id==='iridium'?'#b594d6':'#68b4af'} d="m3 25 5-8Q20 0 29 7Q20 5 10 19l-5 9Z"/><circle cx="12" cy="20" r={id==='iridium'?4:3} fill="#d6bf88"/><path d="m4 24 3 2M29 7v12q0 4-3 2"/>{id==='iridium'&&<path fill="#dcd2ee" d="m12 16 1 4-4 2-1-4Z"/>}</>;
    case 'worm': return <><path strokeWidth="6" d="M6 22q-4-13 4-12t6 10q-1 7 5 4t5-15"/><path stroke="#d48c85" strokeWidth="3.5" d="M6 22q-4-13 4-12t6 10q-1 7 5 4t5-15"/></>;
    case 'grub': return <><path fill="#e1cb8f" d="M5 19q-2-12 9-12 12 1 12 12-1 7-9 7l-2-5q5-1 3-5-3-6-8 4Z"/><path d="m9 9 3 5m5-6-1 5m7 0-5 3m7 5-6-2"/><circle cx="7" cy="19" r="3" fill="#9a6448"/></>;
    case 'fly': return <><path fill="#c7e7dd" d="M16 17Q0 14 6 6q7-4 10 11Zm1 0Q16 1 24 4q6 6-7 13Z"/><path strokeWidth="4" stroke="#916646" d="m9 23 13-11"/><path d="m12 20-4-2m8 0 2 5m2-10 6-3"/></>;
    case 'cork': return <g transform="rotate(27 16 16)"><path d="M16 2v28"/><ellipse cx="16" cy="17" rx="6" ry="8" fill="#d8ae74"/><path d="M11 15h10"/></g>;
    case 'barbed': return <><circle cx="21" cy="6" r="3"/><path strokeWidth="3" d="M21 9v12q-1 10-10 5-4-3-3-12l4 4"/></>;
    case 'trap': return <><path fill="#9abdbc" d="m13 4 6 0 1 6 6 11-5 7H11l-5-7 6-11Z"/><path d="M7 20h18M12 11h8m-5 1-3 8 2 7m4-15 3 8-2 7"/></>;
    case 'hunter': return <><circle cx="16" cy="5" r="3"/><circle cx="16" cy="18" r="10" fill="#d4b575"/><path fill="#cc7051" d="m21 11-3 9-7 5 3-9Z"/></>;
    case 'wood': return <><path fill="#bd8d5a" d="m4 17 16-12q8-1 9 9L13 26Z"/><ellipse cx="9" cy="21" rx="6" ry="7" transform="rotate(-32 9 21)" fill="#e6c68d"/><path d="m8 18 3 5m3-9 9-6m-6 10 8-6"/></>;
    case 'ruby': return <><path fill="#df7286" d="m3 13 6-7h14l6 7-13 15Z"/><path d="M4 13h24M12 7l-3 6 7 15 6-15-3-6"/></>;
    case 'shell-ornament': return <><path fill="#e9bfa6" d="M14 25Q-1 16 5 10q1-5 6-4 4-5 8-1 7-1 8 5 7 6-9 15Z"/><path d="m7 11 8 12m-2-16 3 16m3-16-2 16m7-13-6 13"/><circle cx="16" cy="27" r="2" fill="#d6ac63"/></>;
    case 'ironOre': case 'stone': return <><path fill={id==='stone'?'#a3b4af':'#aa9083'} d="m3 20 6-12 12-3 8 12-5 8-14 2Z"/><path d="m9 9 4 9 14-1m-14 1-3 8"/>{id==='ironOre'&&<path fill="#e5bd95" d="m13 9 5-2 3 4-5 3Zm5 12 5-2 1 3-5 2Z"/>}</>;
    default: return <><path fill="#ccb68c" d="M11 4h10l-3 6q16 17 3 18H11Q-2 27 14 10Z"/><path d="M12 11h8"/></>;
  }
}
export function ItemIcon({item,size=32}: {item: Pick<InventoryItem,'kind'|'sourceId'|'name'>; size?:number}) {
  return <svg width={size} height={size} viewBox="0 0 32 32" role="img" aria-label={item.name} fill="none" stroke="#374942" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">{item.kind==='fish'?fishDrawing(item.sourceId):gearDrawing(item.sourceId)}</svg>;
}
