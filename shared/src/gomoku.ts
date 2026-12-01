import type { GomokuSpot, TableMode, TablePhase, TableSeat } from './tables.ts';

export const BOARD_SIZE = 15;
export const BOARD_CELLS = BOARD_SIZE ** 2;
export type GomokuTableId = GomokuSpot['id'];
export type Stone = 1 | 2;
export type Cell = 0 | Stone;
export type MatchReason = 'five' | 'draw' | 'resign' | 'disconnect' | 'abandoned';
export interface MatchResult { reason: MatchReason; winner: Stone | null; line: number[] }
export interface TableView {
  tableId: GomokuTableId; revision: number; phase: TablePhase; matchId: string | null;
  board: Cell[]; ply: number; turn: Stone; last: number | null;
  seats: [TableSeat | null, TableSeat | null]; result: MatchResult | null;
}
// Older world servers sent the same chess view without a game discriminator.
export interface GomokuVisit { game?: 'gomoku'; view: TableView; mode: TableMode }
export type GomokuAction =
  | { kind: 'move'; matchId: string; ply: number; index: number }
  | { kind: 'resign'; matchId: string };

export const emptyBoard = (): Cell[] => Array<Cell>(BOARD_CELLS).fill(0);
export const opposite = (stone: Stone): Stone => stone === 1 ? 2 : 1;
export const emptyTable = (tableId: GomokuTableId): TableView => ({
  tableId, revision: 0, phase: 'waiting', matchId: null, board: emptyBoard(), ply: 0,
  turn: 1, last: null, seats: [null, null], result: null,
});

/** 自由五子棋：黑先，五连或长连获胜；不设禁手。不修改输入棋盘。 */
export function placeStone(board: readonly Cell[], index: number, stone: Stone): { board: Cell[]; result: MatchResult | null } | null {
  if (board.length !== BOARD_CELLS || !Number.isInteger(index) || index < 0 || index >= BOARD_CELLS || board[index] !== 0) return null;
  const next = board.slice();
  next[index] = stone;
  const col = index % BOARD_SIZE, row = Math.floor(index / BOARD_SIZE);
  for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [1, -1]]) {
    const sides = [-1, 1].map(dir => {
      const run: number[] = [];
      for (let x = col + dx * dir, y = row + dy * dir;
        x >= 0 && x < BOARD_SIZE && y >= 0 && y < BOARD_SIZE; x += dx * dir, y += dy * dir) {
        const pos = y * BOARD_SIZE + x;
        if (next[pos] !== stone) break;
        run.push(pos);
      }
      return run;
    });
    if (sides[0].length + sides[1].length >= 4) {
      return { board: next, result: { reason: 'five', winner: stone, line: [...sides[0].reverse(), index, ...sides[1]] } };
    }
  }
  return { board: next, result: next.includes(0) ? null : { reason: 'draw', winner: null, line: [] } };
}
