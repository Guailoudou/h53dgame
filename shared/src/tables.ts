import type { GomokuAction, GomokuVisit } from './gomoku.ts';
import type { UnoAction, UnoVisit } from './uno.ts';

export const SEAT_GRACE_MS = 60_000;
export const TABLE_REACH = 3;
const chessSeats = [[0, -1.46], [0, 1.46]] as const;
const chess = { game: 'gomoku', w: 1.75, d: 1.55, seats: chessSeats } as const;
export const GOMOKU_TABLES = [
  { ...chess, id: 'gomoku-01', name: '五子棋桌 01', x: 10, z: -1.5 },
  { ...chess, id: 'gomoku-02', name: '五子棋桌 02', x: 16, z: -3 },
  { ...chess, id: 'gomoku-03', name: '五子棋桌 03', x: 18, z: -8 },
] as const;
export const UNO_TABLE = {
  game: 'uno', id: 'uno-01', name: 'UNO 牌桌', x: 16, z: 4, w: 2.8, d: 2.25,
  seats: [[-.68, -1.78], [.68, -1.78], [1.98, -.58], [1.98, .58],
    [.68, 1.78], [-.68, 1.78], [-1.98, .58], [-1.98, -.58]],
} as const;
export const TABLES = [...GOMOKU_TABLES, UNO_TABLE] as const;
export type GomokuSpot = typeof GOMOKU_TABLES[number];
export type TableSpot = typeof TABLES[number];
export type TableId = TableSpot['id'];
export type TableMode = 'sit' | 'watch';
export type TablePhase = 'waiting' | 'playing' | 'settling' | 'finished' | 'unconfirmed';
export interface TableSeat { id: string; name: string; until?: number }
export interface TableSummary { id: TableId; phase: TablePhase; seated: number }
export type TableVisit = GomokuVisit | UnoVisit;
export type TableCommand =
  | { kind: 'visit'; id: TableId; mode: TableMode }
  | { kind: 'leave'; id: TableId }
  | GomokuAction | UnoAction;
export interface TableError { error?: string }
export interface TableReply extends TableError { visit?: TableVisit }

export const freeTable = (phase: TablePhase) => phase === 'waiting' || phase === 'finished' || phase === 'unconfirmed';
export const tableSpot = (id: unknown) => TABLES.find(spot => spot.id === id);
export function tableStatus(spot: TableSpot, summary?: TableSummary) {
  if (!summary) return '同步中…';
  const phase = { waiting: '等人中', playing: '对局中', settling: '结算中', finished: '已结束', unconfirmed: '结果待确认' };
  return `${summary.seated}/${spot.seats.length} · ${phase[summary.phase]}`;
}
