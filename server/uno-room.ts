import { randomUUID } from 'node:crypto';
import { Room } from '@colyseus/core';
import { freeTable, SEAT_GRACE_MS, UNO_TABLE } from '@lake/shared/tables';
import type { TableError, TablePhase, TableSeat, TableSummary } from '@lake/shared/tables';
import type { Account } from '@lake/shared/online';
import type { UnoResult, UnoVisit } from '@lake/shared/uno';
import type { PostgresStore } from './store.ts';
import { UnoRound } from './uno-round.ts';
import type { WorldTable } from './world-table.ts';

type Occupant = TableSeat & { out?: true };
const emptySeats = (): (Occupant | null)[] => Array(UNO_TABLE.seats.length).fill(null);
const waitingNotice = '至少两人入座后，由桌主开局。';

export class UnoRoom extends Room implements WorldTable {
  autoDispose = false;
  readonly spot = UNO_TABLE;
  changed?: () => void;
  private store!: PostgresStore;
  private phase: TablePhase = 'waiting';
  private seats = emptySeats();
  private hostId: string | null = null;
  private revision = 0;
  private matchId: string | null = null;
  private round?: UnoRound;
  private result: UnoResult | null = null;
  private notice = waitingNotice;
  private startedAt = 0;
  private saving?: Promise<void>;
  private disposed = false;

  async onCreate({ store }: { store: PostgresStore }) {
    this.store = store;
    await this.setPrivate(true, false);
    this.setSimulationInterval(() => this.expire(), 1000);
  }
  onAuth() { return false; }
  async onDispose() {
    this.disposed = true;
    this.changed = undefined;
    await this.saving;
  }

  summary(): TableSummary {
    return { id: this.spot.id, phase: this.phase,
      seated: this.result && freeTable(this.phase) ? 0 : this.seats.filter(seat => seat && !seat.out).length };
  }

  seatOf(id: string): number | null {
    if (this.phase === 'finished' || this.phase === 'unconfirmed') return null;
    const index = this.seats.findIndex(seat => seat?.id === id && !seat.out && (seat.until ?? Infinity) > Date.now());
    return index < 0 ? null : index;
  }

  visit(id: string): UnoVisit {
    const { phase, matchId, hostId, revision, round, result, notice } = this;
    const index = this.seatOf(id);
    const visit: UnoVisit = { game: 'uno', mode: index === null ? 'watch' : 'sit', view: {
      tableId: this.spot.id, revision, phase, matchId, hostId: phase === 'waiting' ? hostId : null,
      seats: this.seats.map(seat => seat && { ...seat, cards: round?.count(seat.id) ?? 0 }),
      top: round?.publicTop() ?? null, color: round?.color ?? null,
      turnId: phase === 'playing' ? round!.turnId : null, direction: round?.direction ?? 1,
      stock: round?.stock ?? 0, result, notice,
    } };
    if (phase === 'playing' && index !== null && this.seats[index]?.until === undefined) visit.hand = round!.hand(id);
    return visit;
  }

  sit({ id, nickname }: Account): TableError {
    if (!freeTable(this.phase)) return { error: '这局还没结束，请先围观' };
    if (this.seatOf(id) !== null) return {};
    if (this.phase !== 'waiting') {
      this.phase = 'waiting';
      this.seats = emptySeats();
      this.hostId = this.matchId = null;
      this.round = undefined;
      this.result = null;
      this.notice = waitingNotice;
    }
    const index = this.seats.indexOf(null);
    if (index < 0) return { error: '牌桌已坐满' };
    this.seats[index] = { id, name: nickname };
    this.hostId ??= id;
    this.publish();
    return {};
  }

  leave(id: string): TableError {
    const index = this.seatOf(id);
    if (index === null) return {};
    if (this.phase === 'playing') return { error: '请先退出本局，再离开牌桌' };
    if (this.phase === 'settling') return { error: '正在保存结果，请稍候' };
    this.release(index);
    return {};
  }

  depart(id: string, forfeits: boolean): boolean {
    if (this.disposed) return false;
    this.expire();
    const index = this.seatOf(id);
    if (index === null) return false;
    const seat = this.seats[index]!;
    if (this.phase === 'waiting') { this.release(index); return false; }
    if (this.phase === 'playing') {
      if (forfeits) this.eliminate([seat], `${seat.name}退出了本局`);
      else if (seat.until === undefined) {
        this.seats[index] = { ...seat, until: Date.now() + SEAT_GRACE_MS };
        this.publish();
      }
    }
    return !forfeits;
  }

  resume(id: string) {
    this.expire();
    const index = this.seatOf(id);
    if (index === null || this.phase !== 'playing') return;
    const { name, until } = this.seats[index]!;
    if (until === undefined) return;
    this.seats[index] = { id, name };
    this.afterDeparture(`${name}已重连`);
  }

  act(id: string, input: Record<string, unknown>): TableError {
    this.expire();
    if (input.revision !== this.revision) return { error: '牌桌已更新，请查看后再操作' };
    if (input.kind === 'uno:start') return this.start(id);
    const index = this.seatOf(id);
    const round = this.round;
    if (index === null || this.phase !== 'playing' || !round || input.matchId !== this.matchId)
      return { error: '当前没有你参与的对局' };
    const seat = this.seats[index]!;
    if (seat.until !== undefined) return { error: '请先恢复连接' };
    if (input.kind === 'uno:forfeit') { this.eliminate([seat], `${seat.name}退出了本局`); return {}; }
    if (this.seats.some(other => other?.until !== undefined)) return { error: '请等待掉线玩家重连' };

    let reply: ReturnType<UnoRound['play']>;
    switch (input.kind) {
      case 'uno:play':
        if (typeof input.cardId !== 'number' || !Number.isInteger(input.cardId) || typeof input.callUno !== 'boolean')
          return { error: '出牌操作无效' };
        reply = round.play(id, input.cardId, input.color, input.callUno);
        break;
      case 'uno:draw': reply = round.draw(id); break;
      case 'uno:pass': reply = round.pass(id); break;
      default: return { error: '牌桌操作无效' };
    }
    if ('error' in reply) return reply;
    this.notice = `${seat.name}${reply.notice}`;
    if (reply.result) this.finish(reply.result);
    else this.publish();
    return {};
  }

  private start(id: string): TableError {
    if (this.phase !== 'waiting' || this.hostId !== id) return { error: '只有桌主可以开局' };
    const players = this.seats.flatMap(seat => seat ? [seat.id] : []);
    if (players.length < 2) return { error: '至少需要两人才能开局' };
    const first = players.indexOf(id);
    this.round = new UnoRound([...players.slice(first), ...players.slice(0, first)]);
    this.phase = 'playing';
    this.matchId = randomUUID();
    this.startedAt = Date.now();
    this.notice = '每人发 7 张牌，由桌主先出。';
    this.publish();
    return {};
  }

  private release(index: number) {
    const id = this.seats[index]?.id;
    this.seats[index] = null;
    if (this.hostId === id) this.hostId = this.seats.find(Boolean)?.id ?? null;
    this.publish();
  }

  private expire() {
    if (this.phase !== 'playing') return;
    const now = Date.now();
    const expired = this.seats.filter((seat): seat is Occupant => !!seat && seat.until !== undefined && seat.until <= now);
    if (expired.length) this.eliminate(expired, `${expired.map(seat => seat.name).join('、')}重连超时`);
  }

  private eliminate(seats: readonly Occupant[], notice: string) {
    const ids = new Set(seats.map(seat => seat.id));
    this.round!.remove([...ids]);
    this.seats = this.seats.map(seat => seat && ids.has(seat.id) ? { id: seat.id, name: seat.name, out: true } : seat);
    this.afterDeparture(notice);
  }

  private afterDeparture(notice: string) {
    this.notice = notice;
    const active = this.seats.filter(seat => seat && !seat.out);
    if (!active.length) this.finish({ winnerId: null, reason: 'abandoned' });
    else if (active.length === 1 && active[0]?.until === undefined) this.finish({ winnerId: active[0]!.id, reason: 'last-player' });
    else this.publish();
  }

  private publish() {
    this.revision++;
    this.changed?.();
  }

  private finish(result: UnoResult) {
    if (!this.matchId || !this.round) return;
    const match = { id: this.matchId, tableId: this.spot.id, playerIds: this.round.players,
      ...result, startedAt: this.startedAt, finishedAt: Date.now() };
    this.phase = 'settling';
    this.result = result;
    this.publish();
    this.saving = this.save(match);
  }

  private async save(match: Parameters<PostgresStore['recordUno']>[0]) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try { await this.store.recordUno(match); }
      catch (error) {
        if (attempt === 0) continue;
        console.error('UNO 结算写入失败', error);
        this.phase = 'unconfirmed';
        this.publish();
        return;
      }
      this.phase = 'finished';
      this.publish();
      return;
    }
  }
}
