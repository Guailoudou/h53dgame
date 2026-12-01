import type { CatchCard } from './fishing/index.ts';
import type { TableSummary, TableVisit } from './gomoku.ts';
import type { Item, Progress } from './progress/index.ts';
import type { ChatLine } from './town.ts';

export const ONLINE_PATH = '/online';
export const MOVE_HZ = 10;
export const AOI_RADIUS = 40;
export const MAX_PEERS = 40;
export const AWAY_MS = 30_000;
export const FADE_MS = 5 * 60_000;
export const KICK_REPLACED = 4409;
export const KICK_SIGNED_OUT = 4401;

export interface Appearance { species: 'cat' | 'rabbit' | 'bear'; fur: string }
export interface Account { id: string; nickname: string; appearance: Appearance }
export interface Pose { x: number; y: number; z: number; yaw: number }
export type AvatarAction = 'idle' | 'sit' | 'wave' | 'cast' | 'wait' | 'reel' | 'show';
export interface RemotePlayer {
  id: string; nickname: string; appearance: Appearance; pose: Pose;
  action: AvatarAction; moving: boolean; away: boolean; fishCm?: number;
}
export interface WorldFrame { self: Pose; changed: RemotePlayer[]; left: string[] }
export interface Welcome {
  pose: Pose; progress: Progress; serverTime: number; chatHistory: ChatLine[]; sponsorMonths: string[];
  tables: TableSummary[]; tableVisit?: TableVisit;
}
export interface ProgressUpdate { progress: Progress; notice?: string; thrown?: number; sponsorMonths?: string[] }
export type ProgressCommand =
  | { kind: 'buy' | 'equip'; item: Item }
  | { kind: 'sell'; catchId: number }
  | { kind: 'hotbar'; slots: (string | null)[]; selected: number }
  | { kind: 'open'; chestId: string }
  | { kind: 'drop' }
  | { kind: 'pickup'; dropId: number };
export interface ProgressReply { update?: ProgressUpdate; error?: string }

export type FishingPhase = 'idle' | 'charge' | 'wait' | 'bite' | 'chase' | 'settling' | 'show';
export interface FishingMeter { fish: number; center: number; height: number; progress: number; treasure?: number }
export interface FishingView {
  phase: FishingPhase; hint: string;
  /** 抛竿力度 / 已抛出的浮漂力度分别给 HUD 和场景使用。 */
  power?: number; castPower?: number; tug?: boolean; meter?: FishingMeter; card?: CatchCard;
}
