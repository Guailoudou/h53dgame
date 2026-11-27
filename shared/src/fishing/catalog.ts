export type TimeOfDay = 'morning' | 'noon' | 'evening' | 'night';
export type Weather = 'sunny' | 'rain';
export type Behavior = 'smooth' | 'mixed' | 'dart' | 'sinker' | 'floater';
export type Quality = 0 | 1 | 2 | 3;
export const qualityNames = ['普通', '银星', '金星', '铱星'] as const;
export const qualityMultipliers = [1, 1.25, 1.5, 2] as const;
const all: TimeOfDay[] = ['morning','noon','evening','night'];
const both: Weather[] = ['sunny','rain'];
function fish(id: string, name: string, behavior: Behavior, difficulty: number, baseWeightG: number, baseLengthCm: number, basePrice: number, lore: string, times = all, weather = both, minPower = 0, legendary = false) {
  return {id, name, water:'lake' as const, behavior, difficulty, baseWeightG, baseLengthCm, basePrice, lore, times, weather, minPower, legendary};
}
export type FishDefinition = ReturnType<typeof fish>;
export const fishCatalog = [
  fish('crucian','鲫鱼','smooth',15,260,19,18,'芦苇荡边最耐心的邻居。'),
  fish('minnow','白条','floater',22,55,12,14,'翻身时像水面漏出的一缕光。',['morning','noon']),
  fish('carp','鲤鱼','mixed',35,1800,43,42,'常把泥底拱出一串气泡。'),
  fish('bitterling','鳑鲏','smooth',18,18,6,16,'小小的鳞片能藏住整道彩虹。',['morning','evening']),
  fish('perch','湖鲈','dart',62,1100,36,70,'石缝里的伏击高手。',['morning','evening']),
  fish('catfish','鲶鱼','sinker',48,2400,54,59,'雨声把它从湖底唤醒。',['evening','night'],['rain']),
  fish('loach','泥鳅','sinker',27,78,14,21,'淤泥上只留下一笔波浪。',all,['rain']),
  fish('silver','鲢鱼','floater',45,2100,46,47,'晴日爱成群追着浮游生物。',all,['sunny']),
  fish('grass','草鱼','smooth',38,2700,51,43,'嫩水草是它的午餐。',['noon','evening']),
  fish('bream','鳊鱼','mixed',31,880,30,33,'薄薄的身影穿过睡莲。',['morning','noon']),
  fish('pike','狗鱼','dart',80,3200,65,93,'掠过浮漂如同水下飞箭。',['night','evening']),
  fish('eel','湖鳗','sinker',72,760,56,86,'弯月下游出岩穴的夜行客。',['night']),
  fish('koi','锦鲤','mixed',66,1900,44,78,'岸边有人对着它许过愿。',['noon'],['sunny']),
  fish('icefish','银鱼','floater',25,23,8,24,'雨线间近乎透明的小精灵。',['morning','night'],['rain']),
  fish('lake-crown','湖心冠鱼','dart',110,9500,105,320,'只有深水的雨夜才映出它的银冠。',['night'],['rain'],0.92,true),
];
export const rods = {
  bamboo:{name:'竹竿', price:100, level:0, box:235, bait:false, tackle:false},
  fiberglass:{name:'玻璃纤维竿', price:450, level:2, box:270, bait:true, tackle:false},
  iridium:{name:'铱金竿', price:1400, level:5, box:300, bait:true, tackle:true},
} as const;
export const baits = {
  worm:{name:'蚯蚓',price:5,waitFactor:.78, favors:null},
  grub:{name:'沉底虫饵',price:9,waitFactor:.7, favors:'sinker'},
  fly:{name:'浮水虫饵',price:9,waitFactor:.7, favors:'floater'},
} as const;
export const tackles = {
  cork:{name:'软木浮漂',price:100}, barbed:{name:'倒刺钩',price:160},
  trap:{name:'陷阱浮标',price:180}, hunter:{name:'宝藏猎人',price:240},
} as const;
export interface Equipment {level:number; rod:keyof typeof rods; bait?:keyof typeof baits; tackle?:keyof typeof tackles}
export const treasureTable = [
  {item:'gold', quantity:35, weight:65}, {item:'worm', quantity:5, weight:32}, {item:'shell-ornament', quantity:1, weight:3},
] as const;
export function gearEffects({level,rod,bait,tackle}:Equipment) {
  if (!Number.isSafeInteger(level) || level<0 || !Object.hasOwn(rods,rod)) throw new RangeError('Invalid rod or level');
  const r=rods[rod];
  if (level<r.level || (bait!==undefined && (!r.bait || !Object.hasOwn(baits,bait))) || (tackle!==undefined && (!r.tackle || !Object.hasOwn(tackles,tackle)))) throw new RangeError('Equipment is locked or incompatible');
  return {box:Math.min(600,r.box+level*7+(tackle==='cork'?75:0)), waitFactor:bait?baits[bait].waitFactor:1, favors:bait?baits[bait].favors:null, magnet:tackle==='barbed', loss:tackle==='trap'?17:30, chestChance:tackle==='hunter'?.38:.14};
}
