import type { TableMode, TablePhase, TableSeat, UNO_TABLE } from './tables.ts';

export const UNO_COLORS = ['red', 'yellow', 'green', 'blue'] as const;
export type UnoColor = typeof UNO_COLORS[number];
export const isUnoColor = (value: unknown): value is UnoColor => UNO_COLORS.some(color => color === value);
export type UnoCard =
  | { color: UnoColor; face: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 'skip' | 'reverse' | 'draw-two' }
  | { color: null; face: 'wild' | 'draw-four' };
export type UnoHandCard = UnoCard & { id: number };
export type UnoTableId = typeof UNO_TABLE.id;
export interface UnoSeat extends TableSeat { cards: number; out?: boolean }
export interface UnoResult { winnerId: string | null; reason: 'empty-hand' | 'last-player' | 'abandoned' | 'stalemate' }
export interface UnoView {
  tableId: UnoTableId; revision: number; phase: TablePhase; matchId: string | null;
  seats: (UnoSeat | null)[]; hostId: string | null; top: UnoCard | null; color: UnoColor | null;
  turnId: string | null; direction: 1 | -1; stock: number; result: UnoResult | null; notice: string;
}
export interface UnoVisit {
  game: 'uno'; mode: TableMode; view: UnoView;
  /** Only sent to the authenticated seat, never to other players or spectators. */
  hand?: { cards: readonly UnoHandCard[]; drawnId: number | null };
}
export type UnoAction = { kind: 'uno:start'; revision: number } | ({ matchId: string; revision: number } & (
  | { kind: 'uno:play'; cardId: number; color?: UnoColor; callUno: boolean }
  | { kind: 'uno:draw' | 'uno:pass' | 'uno:forfeit' }
));

export function canPlayUno(card: UnoCard, hand: readonly UnoCard[], top: UnoCard, color: UnoColor): boolean {
  if (card.face === 'wild') return true;
  if (card.face === 'draw-four') return !hand.some(other => other.color === color);
  return card.color === color || card.face === top.face;
}
