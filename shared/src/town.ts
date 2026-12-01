import type { Account } from './online.ts';

export const CHAT_RADIUS = 20;
export const CHAT_LIMIT = 100;
export const CHAT_HISTORY_LIMIT = 200;
export const KICK_BANNED = 4403;
export const KICK_BY_ADMIN = 4410;

export type ChatChannel = 'nearby' | 'world';
export interface ChatInput { channel: ChatChannel; text: string }
export interface ChatLine extends ChatInput {
  id: string; senderId: string; nickname: string; at: number;
}
export interface TownReply { error?: string }
export interface EmoteSignal { senderId: string; id: string; at: number }

export type RestrictionKind = 'mute' | 'ban';
export type RestrictionEnd = number | 'permanent' | null;
export interface Restrictions { muteUntil: RestrictionEnd; banUntil: RestrictionEnd }
export interface RestrictionInput { kind: RestrictionKind; minutes: number | 'permanent' | null; reason?: string }
export interface TownSettings { sponsorGold: number; blockedWords: string[] }
export const DEFAULT_SPONSOR_GOLD = 2000;
export interface AdminPlayer extends Restrictions {
  account: Account; coins: number; totalCaught: number; openedCount: number; createdAt: number; online: boolean;
}
export interface AdminPlayers { players: AdminPlayer[]; next?: string }
export interface GameEvent { kind: string; ref: string | null; at: number }
export interface GoldEntry { delta: number; balance: number; reason: string; ref: string | null; at: number }
export interface PlayerHistory { events: GameEvent[]; ledger: GoldEntry[] }
export interface AuditEntry { action: string; player: string | null; detail: string; at: number }

export interface FundCosts { month: string; serverCents: number; npcCents: number }
export interface PublicFund extends FundCosts { raisedCents: number }
export interface PublicThanks { name: string; paidOn: string }
export interface SponsorshipInput {
  id: string; accountId: string; amountCents: number; paidOn: string; anonymous: boolean; note?: string;
}
export interface AdminDonation extends SponsorshipInput { nickname: string; grantedGold: number }
export interface AdminFund extends FundCosts { raisedCents: number; donations: AdminDonation[] }
export interface SponsorReceipt { month: string; grantedGold: number; duplicate: boolean }

/** 基金记账按中国标准时间；日期和月份不随浏览器时区变化。 */
export const townDate = (now = Date.now()) => new Date(now + 8 * 3_600_000).toISOString().slice(0, 10);
export const townMonth = (now = Date.now()) => townDate(now).slice(0, 7);
const sets = [
  [['❀', '春花'], ['✦', '种下星星'], ['☘', '幸运叶']],
  [['☀', '晴空'], ['≈', '湖边清风'], ['✷', '夏夜微光']],
  [['❧', '林间落叶'], ['◒', '秋月'], ['✿', '秋日问候']],
  [['❄', '初雪'], ['✧', '暖灯'], ['☾', '冬夜']],
] as const;
export function sponsorEmotes(month: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return [];
  const season = Math.floor((Number(month.slice(5)) % 12) / 3);
  return sets[season].map(([symbol, label], i) => ({ id: `${month}:${i}`, symbol, label, month }));
}
export function sponsorEmote(id: string) {
  return sponsorEmotes(id.slice(0, 7)).find(emote => emote.id === id);
}
