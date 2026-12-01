import { randomInt } from 'node:crypto';
import * as F from '@lake/shared/fishing';
import * as P from '@lake/shared/progress';
import { environment } from '@lake/shared/clock';
import type { FishingPhase, FishingView } from '@lake/shared/online';

export interface FinishedTurn { cast: F.Cast; result: F.ChaseState | null }
const framesSince = (start: number, now: number) => Math.max(0, Math.floor((now - start) * F.FISHING_HZ / 1000));

/** 客户端只发按下/松开；计时、装备、随机数及输入时间线都由房间维护。 */
export class FishingTurn {
  phase: FishingPhase = 'idle';
  private hint = '';
  private started = 0;
  private cast?: F.Cast;
  private chase?: F.ChaseState;
  private card?: F.CatchCard;
  private held = false;
  private edges: F.InputEdge[] = [];

  press(on: boolean, p: P.Progress, canCast: boolean, now: number) {
    if (on && this.phase === 'idle') {
      if (!canCast || !p.equipped.rod) {
        this.hint = '请手持鱼竿，站在可钓鱼的水边';
        return;
      }
      this.phase = 'charge';
      this.started = now;
      this.hint = '松开抛竿';
    } else if (!on && this.phase === 'charge') {
      if (!canCast || !p.equipped.rod) { this.reset('这里不能抛竿'); return; }
      this.cast = F.cast({
        ...environment(), heldFrames: framesSince(this.started, now), seed: randomInt(0x1_0000_0000),
        equipment: {
          level: P.fishingLevel(p), rod: p.equipped.rod as F.Equipment['rod'],
          bait: (p.equipped.bait ?? undefined) as F.Equipment['bait'],
          tackle: (p.equipped.tackle ?? undefined) as F.Equipment['tackle'],
        },
      });
      this.started = now;
      this.phase = 'wait';
      this.hint = this.cast.perfectCast ? '完美抛竿！' : '等浮漂下沉…';
    } else if (on && this.phase === 'bite') {
      this.chase = F.hook(this.cast!, framesSince(this.started, now)) ?? undefined;
      if (!this.chase) return;
      this.started = now;
      this.phase = 'chase';
      this.hint = '按住上升 · 松开下落';
      this.edges = [{ frame: 0, held: true }];
      this.held = true;
    } else if (this.phase === 'chase' && this.held !== on) {
      const frame = this.chase!.frame;
      if (this.edges.at(-1)?.frame === frame) this.edges.pop();
      if ((this.edges.at(-1)?.held ?? false) !== on) this.edges.push({ frame, held: on });
      this.held = on;
    }
  }

  step(now: number): FinishedTurn | undefined {
    const elapsed = framesSince(this.started, now);
    if (this.phase === 'charge' && elapsed >= 15 * F.FISHING_HZ) {
      this.reset('长时间未抛竿，已收回');
    } else if (this.phase === 'wait' || this.phase === 'bite') {
      const phase = F.castPhase(this.cast!, elapsed);
      if (phase === 'missed') return this.finish(null);
      if (phase === 'bite') { this.phase = 'bite'; this.hint = '! 咬钩了，立即按下'; }
      else if (phase === 'false-tug') this.hint = '浮漂轻晃，继续等';
      else if (this.hint === '浮漂轻晃，继续等') this.hint = '等浮漂下沉…';
    } else if (this.phase === 'chase') {
      const c = this.cast!, s = this.chase!;
      while (s.outcome === 'playing' && s.frame < elapsed) F.stepChase(c.chase, s, this.held);
      if (s.outcome !== 'playing') return this.finish(F.replay(c.chase, this.edges));
    }
  }

  private finish(result: F.ChaseState | null): FinishedTurn {
    this.phase = 'settling';
    this.hint = '正在结算…';
    return { cast: this.cast!, result };
  }

  settled(card: F.CatchCard | null, hint: string) {
    if (this.phase !== 'settling') return;
    this.reset(hint);
    if (card) { this.phase = 'show'; this.card = card; }
  }

  reset(hint = '') {
    this.phase = 'idle';
    this.hint = hint;
    this.cast = this.chase = this.card = undefined;
    this.held = false;
    this.edges = [];
  }

  view(now: number): FishingView {
    const { phase, hint, cast, chase, card } = this;
    return {
      phase, hint, card, castPower: cast?.power,
      power: phase === 'charge' ? F.castPower(framesSince(this.started, now)) : undefined,
      tug: phase === 'wait' && hint === '浮漂轻晃，继续等',
      meter: phase === 'chase' && chase && cast ? {
        fish: chase.fish / 1000,
        center: (chase.bottom + cast.chase.box / 2) / 1000,
        height: cast.chase.box / 1000,
        progress: chase.progress / 10_000,
        treasure: chase.chest !== null && chase.frame >= chase.chestFrame && chase.chestTicks < 45
          ? chase.chest / 1000 : undefined,
      } : undefined,
    };
  }
}
