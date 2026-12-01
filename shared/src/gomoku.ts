export const BOARD_SIZE = 15;
export const BOARD_CELLS = BOARD_SIZE ** 2;
export const SEAT_GRACE_MS = 60_000;
export const TABLE_REACH = 3;
export const TABLE_WIDTH = 1.75;
export const TABLE_DEPTH = 1.55;
export const TABLE_SEAT_OFFSET = 1.46;
export const GOMOKU_TABLES = [
  { id: 'gomoku-01', name: '五子棋桌 01', x: 10, z: -1.5 },
  { id: 'gomoku-02', name: '五子棋桌 02', x: 16, z: -3 },
  { id: 'gomoku-03', name: '五子棋桌 03', x: 18, z: -8 },
] as const;
export type TableSpot = typeof GOMOKU_TABLES[number];
export type TableId = TableSpot['id'];
export type TableMode = 'sit' | 'watch';
export type Stone = 1 | 2;
export type Cell = 0 | Stone;
export type MatchReason = 'five' | 'draw' | 'resign' | 'disconnect' | 'abandoned';
export type TablePhase = 'waiting' | 'playing' | 'settling' | 'finished' | 'unconfirmed';
export interface MatchResult { reason: MatchReason; winner: Stone | null; line: number[] }
export interface TableSeat { id: string; name: string; until?: number }
export interface TableView {
  tableId: TableId; revision: number; phase: TablePhase; matchId: string | null;
  board: Cell[]; ply: number; turn: Stone; last: number | null;
  seats: [TableSeat | null, TableSeat | null]; result: MatchResult | null;
}
export interface TableSummary { id: TableId; phase: TablePhase; seated: number }
export interface TableVisit { view: TableView; mode: TableMode }
export type TableCommand =
  | { kind: 'visit'; id: TableId; mode: TableMode }
  | { kind: 'move'; matchId: string; ply: number; index: number }
  | { kind: 'resign'; matchId: string }
  | { kind: 'leave'; id: TableId };
export interface TableReply { error?: string; visit?: TableVisit }

export const freeTable = (phase: TablePhase) => phase === 'waiting' || phase === 'finished' || phase === 'unconfirmed';

export const emptyBoard = (): Cell[] => Array<Cell>(BOARD_CELLS).fill(0);
export const opposite = (stone: Stone): Stone => stone === 1 ? 2 : 1;
export const tableSpot = (id: unknown) => GOMOKU_TABLES.find(spot => spot.id === id);
export const emptyTable = (tableId: TableId): TableView => ({
  tableId, revision: 0, phase: 'waiting', matchId: null, board: emptyBoard(), ply: 0,
  turn: 1, last: null, seats: [null, null], result: null,
});
export function tableStatus(summary?: TableSummary) {
  if (!summary) return '五子棋';
  const phase = { waiting: '等人中', playing: '对局中', settling: '结算中', finished: '已结束', unconfirmed: '结果待确认' };
  return `${summary.seated}/2 · ${phase[summary.phase]}`;
}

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
