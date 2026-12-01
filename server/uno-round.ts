import { randomInt } from 'node:crypto';
import { canPlayUno, isUnoColor, UNO_COLORS } from '@lake/shared/uno';
import type { UnoCard, UnoColor, UnoHandCard, UnoResult, UnoVisit } from '@lake/shared/uno';

const FACES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 'skip', 'reverse', 'draw-two'] as const;
function makeDeck(): UnoHandCard[] {
  const cards: UnoHandCard[] = [];
  for (const color of UNO_COLORS) {
    cards.push({ id: cards.length, color, face: 0 });
    for (const face of FACES) for (let n = 0; n < 2; n++) cards.push({ id: cards.length, color, face });
  }
  for (const face of ['wild', 'draw-four'] as const) {
    for (let n = 0; n < 4; n++) cards.push({ id: cards.length, color: null, face });
  }
  return cards;
}

function shuffle(cards: UnoHandCard[]) {
  for (let i = cards.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
}

type RoundReply = { error: string } | { notice: string; result?: UnoResult };

/** Private card state. The table room sends only publicTop() and the receiving seat's hand. */
export class UnoRound {
  readonly players: readonly string[];
  private readonly mix: typeof shuffle;
  private readonly hands = new Map<string, UnoHandCard[]>();
  private readonly pile: UnoHandCard[];
  private readonly discard: UnoHandCard[];
  private drawnId: number | null = null;
  private dryTurns = 0;
  turnId: string;
  direction: 1 | -1 = 1;
  color: UnoColor;

  constructor(players: readonly string[], mix = shuffle) {
    this.players = [...players];
    this.mix = mix;
    this.pile = makeDeck();
    this.mix(this.pile);
    for (const id of players) this.hands.set(id, []);
    for (let i = 0; i < 7; i++) for (const hand of this.hands.values()) hand.push(this.pile.pop()!);
    // Use a number to open, so no one has to resolve an action before their first turn.
    const first = this.pile.splice(this.pile.findIndex(card => typeof card.face === 'number'), 1)[0];
    this.discard = [first];
    this.color = first.color!;
    this.turnId = players[0];
  }

  get stock() { return this.pile.length; }
  get activeCount() { return this.hands.size; }
  active(id: string) { return this.hands.has(id); }
  count(id: string) { return this.hands.get(id)?.length ?? 0; }
  publicTop(): UnoCard {
    const { id: _id, ...face } = this.discard.at(-1)!;
    return face;
  }
  hand(id: string): UnoVisit['hand'] {
    const cards = this.hands.get(id);
    return cards && { cards: cards.slice(), drawnId: this.turnId === id ? this.drawnId : null };
  }

  play(id: string, cardId: number, color: unknown, callUno: boolean): RoundReply {
    const hand = this.turnHand(id);
    if (!hand) return { error: '还没轮到你出牌' };
    if (this.drawnId !== null && cardId !== this.drawnId) return { error: '摸牌后只能打出刚摸到的牌，或结束回合' };
    const index = hand.findIndex(card => card.id === cardId);
    if (index < 0) return { error: '你的手牌里没有这张牌' };
    const card = hand[index];
    if (!canPlayUno(card, hand, this.discard.at(-1)!, this.color))
      return { error: card.face === 'draw-four' ? '手里还有当前颜色的牌，不能出 +4' : '请出同色、同点数或同功能的牌' };
    if (card.color === null && !isUnoColor(color)) return { error: '请先选择下一种颜色' };

    hand.splice(index, 1);
    this.discard.push(card);
    this.color = card.color ?? color as UnoColor;
    this.dryTurns = 0;
    let next = this.next(id);
    let notice = '出了一张牌';
    switch (card.face) {
      case 'reverse':
        this.direction = this.direction === 1 ? -1 : 1;
        next = this.activeCount === 2 ? id : this.next(id);
        notice = '打出反转牌';
        break;
      case 'skip':
        next = this.next(next);
        notice = '跳过了下一位玩家';
        break;
      case 'draw-two': case 'draw-four': {
        const added = this.take(this.hands.get(next)!, card.face === 'draw-two' ? 2 : 4);
        next = this.next(next);
        notice = `让下一位摸 ${added} 张并跳过回合`;
        break;
      }
      case 'wild': notice = '更换了颜色'; break;
    }
    if (hand.length === 0) return { notice: '出完手牌', result: { winnerId: id, reason: 'empty-hand' } };
    if (hand.length === 1) {
      if (callUno) notice += '，UNO！';
      else notice += `，忘喊 UNO，罚摸 ${this.take(hand, 2)} 张`;
    }
    this.advance(next);
    return { notice };
  }

  draw(id: string): RoundReply {
    const hand = this.turnHand(id);
    if (!hand) return { error: '还没轮到你摸牌' };
    if (this.drawnId !== null) return { error: '已经摸过牌，请出牌或结束回合' };
    if (!this.take(hand, 1)) {
      if (++this.dryTurns >= this.activeCount) return { notice: '牌堆已空', result: { winnerId: null, reason: 'stalemate' } };
      this.advance(this.next(id));
      return { notice: '无牌可摸，结束了回合' };
    }
    this.dryTurns = 0;
    const newest = hand.at(-1)!;
    if (canPlayUno(newest, hand, this.discard.at(-1)!, this.color)) this.drawnId = newest.id;
    else this.advance(this.next(id));
    return { notice: '摸了一张牌' };
  }

  pass(id: string): RoundReply {
    if (!this.turnHand(id) || this.drawnId === null) return { error: '请先摸一张牌' };
    this.advance(this.next(id));
    return { notice: '结束了回合' };
  }

  remove(ids: readonly string[]) {
    const returned: UnoHandCard[] = [];
    for (const id of ids) {
      const hand = this.hands.get(id);
      if (hand) { this.hands.delete(id); returned.push(...hand); }
    }
    if (returned.length) {
      this.pile.push(...returned);
      this.mix(this.pile);
      this.dryTurns = 0;
    }
    if (!this.active(this.turnId) && this.activeCount) this.advance(this.next(this.turnId));
  }

  private turnHand(id: string) { return this.turnId === id ? this.hands.get(id) : undefined; }
  private advance(id: string) { this.turnId = id; this.drawnId = null; }
  private next(id: string) {
    const n = this.players.length, start = this.players.indexOf(id);
    for (let step = 1; step <= n; step++) {
      const candidate = this.players[(start + n + step * this.direction) % n];
      if (this.hands.has(candidate)) return candidate;
    }
    return id;
  }

  private take(hand: UnoHandCard[], count: number) {
    let added = 0;
    for (; added < count; added++) {
      if (!this.pile.length && this.discard.length > 1) {
        this.pile.push(...this.discard.splice(0, this.discard.length - 1));
        this.mix(this.pile);
      }
      const card = this.pile.pop();
      if (!card) break;
      hand.push(card);
    }
    return added;
  }
}
