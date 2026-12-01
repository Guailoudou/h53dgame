import { randomUUID } from 'node:crypto';
import { Room } from '@colyseus/core';
import { emptyTable, opposite, placeStone } from '@lake/shared/gomoku';
import type { GomokuVisit, MatchResult, Stone, TableView } from '@lake/shared/gomoku';
import type { Account } from '@lake/shared/online';
import { freeTable, SEAT_GRACE_MS, tableSpot } from '@lake/shared/tables';
import type { GomokuSpot, TableError, TableSummary } from '@lake/shared/tables';
import type { PostgresStore } from './store.ts';
import type { WorldTable } from './world-table.ts';

/** One server-side room per physical table. The authenticated world socket is the doorway. */
export class TableRoom extends Room implements WorldTable {
  autoDispose = false;
  spot!: GomokuSpot;
  changed?: () => void;
  private store!: PostgresStore;
  private view!: TableView;
  private moves: number[] = [];
  private startedAt = 0;
  private saving?: Promise<void>;
  private disposed = false;

  async onCreate({ tableId, store }: { tableId?: unknown; store: PostgresStore }) {
    const spot = tableSpot(tableId);
    if (!spot || spot.game !== 'gomoku') throw new Error('未知棋桌');
    this.spot = spot;
    this.store = store;
    this.view = emptyTable(spot.id);
    await this.setPrivate(true, false);
    this.setSimulationInterval(() => this.expire(), 1000);
  }

  onAuth() { return false; } // Seats belong to authenticated WorldRoom players, not table sockets.

  async onDispose() {
    this.disposed = true;
    this.changed = undefined;
    await this.saving;
  }

  summary(): TableSummary {
    const { tableId: id, phase, seats } = this.view;
    const seated = phase === 'finished' || phase === 'unconfirmed' ? 0 : seats.filter(Boolean).length;
    return { id, phase, seated };
  }

  private colorOf(id: string): Stone | null {
    if (this.view.phase === 'finished' || this.view.phase === 'unconfirmed') return null;
    const [black, white] = this.view.seats;
    return black?.id === id ? 1 : white?.id === id ? 2 : null;
  }

  private sideOf(id: string): Stone | null {
    const stone = this.colorOf(id);
    if (!stone || (this.view.seats[stone - 1]?.until ?? Infinity) <= Date.now()) return null;
    return stone;
  }

  seatOf(id: string): number | null {
    const stone = this.sideOf(id);
    return stone === null ? null : stone - 1;
  }

  visit(id: string): GomokuVisit { return { game: 'gomoku', view: this.view, mode: this.sideOf(id) ? 'sit' : 'watch' }; }

  act(id: string, input: Record<string, unknown>): TableError {
    if (input.kind === 'move') return this.move(id, input);
    if (input.kind === 'resign') return this.resign(id, input.matchId);
    return { error: '棋桌操作无效' };
  }

  sit({ id, nickname }: Account): TableError {
    if (!freeTable(this.view.phase)) return { error: '这一局尚未结束，请先围观' };
    if (this.sideOf(id)) return {};
    const view = this.view.phase === 'waiting' ? this.view : emptyTable(this.spot.id);
    const seats = [...view.seats] as TableView['seats'];
    const index = seats[0] === null ? 0 : seats[1] === null ? 1 : -1;
    if (index === -1) return { error: '棋桌已坐满' };
    seats[index] = { id, name: nickname };
    const playing = seats[0] !== null && seats[1] !== null;
    if (playing) { this.moves = []; this.startedAt = Date.now(); }
    this.publish({ ...view, seats, phase: playing ? 'playing' : 'waiting', matchId: playing ? randomUUID() : null });
    return {};
  }

  leave(id: string): TableError {
    const seat = this.sideOf(id);
    if (!seat) return {};
    if (this.view.phase === 'playing') return { error: '对局中请先认输，再离开棋桌' };
    if (this.view.phase === 'settling') return { error: '正在保存棋局，请稍候' };
    this.setSeat(seat, null);
    return {};
  }

  /** True means the world may retain the visit across a network interruption. */
  depart(id: string, forfeits: boolean): boolean {
    if (this.disposed) return false;
    this.expire();
    const seat = this.sideOf(id);
    if (!seat) return false;
    if (this.view.phase === 'waiting') {
      this.setSeat(seat, null);
      return false;
    }
    if (this.view.phase === 'playing') {
      const occupant = this.view.seats[seat - 1]!;
      this.setSeat(seat, { ...occupant, until: forfeits ? Date.now() : occupant.until ?? Date.now() + SEAT_GRACE_MS });
      this.expire();
    }
    return !forfeits;
  }

  resume(id: string) {
    this.expire();
    const seat = this.sideOf(id);
    if (!seat || this.view.phase !== 'playing') return;
    const occupant = this.view.seats[seat - 1]!;
    // A timed-out seat cannot return, even if the other seat's grace is still running.
    if (occupant.until !== undefined && occupant.until > Date.now()) {
      this.setSeat(seat, { id, name: occupant.name });
      this.expire();
    }
  }

  private move(id: string, input: Record<string, unknown>): TableError {
    this.expire();
    const { phase, matchId, ply, turn, seats, board } = this.view;
    if (phase !== 'playing') return { error: '当前没有进行中的棋局' };
    if (this.sideOf(id) !== turn) return { error: '还没轮到你落子' };
    if (seats.some(seat => seat?.until !== undefined)) return { error: '等待断线玩家重连' };
    if (input.matchId !== matchId || input.ply !== ply || typeof input.index !== 'number')
      return { error: '棋局已更新，请查看棋盘后再落子' };
    const next = placeStone(board, input.index, turn);
    if (!next) return { error: '这个位置不能落子' };
    this.moves.push(input.index);
    const update = { board: next.board, ply: ply + 1, last: input.index };
    if (next.result) this.finish(next.result, update);
    else this.publish({ ...update, turn: opposite(turn) });
    return {};
  }

  private resign(id: string, matchId: unknown): TableError {
    this.expire();
    const seat = this.sideOf(id);
    if (!seat || this.view.phase !== 'playing' || this.view.matchId !== matchId || this.view.seats[seat - 1]?.until !== undefined)
      return { error: '当前棋局不能认输' };
    this.finish({ reason: 'resign', winner: opposite(seat), line: [] });
    return {};
  }

  private expire() {
    if (this.view.phase !== 'playing') return;
    const [black, white] = this.view.seats;
    const a = black?.until, b = white?.until, now = Date.now();
    if (a !== undefined && b !== undefined) {
      if (a <= now && b <= now) this.finish({ reason: 'abandoned', winner: null, line: [] });
    } else if (a !== undefined && a <= now) this.finish({ reason: 'disconnect', winner: 2, line: [] });
    else if (b !== undefined && b <= now) this.finish({ reason: 'disconnect', winner: 1, line: [] });
  }

  private setSeat(stone: Stone, seat: TableView['seats'][number]) {
    const seats = [...this.view.seats] as TableView['seats'];
    seats[stone - 1] = seat;
    this.publish({ seats });
  }

  private publish(patch: Partial<TableView>) {
    this.view = { ...this.view, ...patch, revision: this.view.revision + 1 };
    this.changed?.();
  }

  private finish(result: MatchResult, update: Partial<TableView> = {}) {
    const { matchId, tableId, seats: [black, white] } = this.view;
    if (!matchId || !black || !white) return;
    const winnerId = result.winner === 1 ? black.id : result.winner === 2 ? white.id : null;
    const match = { id: matchId, tableId, blackId: black.id, whiteId: white.id, winnerId,
      reason: result.reason, moves: this.moves, startedAt: this.startedAt, finishedAt: Date.now() };
    this.publish({ ...update, phase: 'settling', result, seats: [{ id: black.id, name: black.name }, { id: white.id, name: white.name }] });
    this.saving = this.save(match);
  }

  private async save(match: Parameters<PostgresStore['recordGomoku']>[0]) {
    // The match UUID also makes a retry safe if COMMIT succeeded but its reply was lost.
    for (let attempt = 0; attempt < 2; attempt++) {
      try { await this.store.recordGomoku(match); }
      catch (error) {
        if (attempt === 0) continue;
        console.error('五子棋结算写入失败', error);
        this.publish({ phase: 'unconfirmed' });
        return;
      }
      this.publish({ phase: 'finished' });
      return;
    }
  }
}
