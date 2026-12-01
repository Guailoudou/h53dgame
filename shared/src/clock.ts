import { fishCatalog, type TimeOfDay, type Weather } from './fishing/index.ts';
import { dailySpecial, type Progress } from './progress/index.ts';

export const periods = { morning: '早', noon: '午', evening: '晚', night: '夜' };
const times = Object.keys(periods) as TimeOfDay[];
export function environment(now = Date.now()) {
  const n = Math.floor(now / 120_000);
  return { time: times[n % 4], weather: (Math.floor(n / 4) % 2 ? 'rain' : 'sunny') as Weather };
}
export const day = (now = Date.now()) => Math.floor(now / 86_400_000);
const fishIds = fishCatalog.map(f => f.id);
export function offer(p: Progress, id: string, now = Date.now()) {
  const f = fishCatalog.find(f => f.id === id);
  if (!f) throw new RangeError('未知鱼种');
  const today = Math.max(day(now), p.market.day);
  return { day: today, specialId: dailySpecial(fishIds, today), basePrice: f.basePrice, baseKg: f.baseWeightG / 1000 };
}
