import { useId, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { UNO_COLORS, canPlayUno, type UnoAction, type UnoCard, type UnoColor, type UnoHandCard, type UnoView, type UnoVisit } from '@lake/shared/uno';
import './uno.css';

interface Props {
  visit: UnoVisit;
  accountId?: string;
  now: number;
  ready: boolean;
  busy: boolean;
  error?: string;
  onSit: () => void;
  onAction: (action: UnoAction) => void;
}

const COLOR: Record<UnoColor, string> = { red: '红色', yellow: '黄色', green: '绿色', blue: '蓝色' };
const FACE: Record<Exclude<UnoCard['face'], number>, readonly [glyph: string, name: string]> = {
  skip: ['⊘', '跳过'], reverse: ['⇄', '反转'], 'draw-two': ['+2', '摸两张'],
  wild: ['✦', '变色'], 'draw-four': ['+4', '变色摸四'],
};
const REASON: Record<NonNullable<UnoView['result']>['reason'], string> = {
  'empty-hand': '打完手牌', 'last-player': '仅剩一位玩家', abandoned: '对局中止', stalemate: '无牌可继续',
};

function cardName(card: UnoCard) {
  const name = typeof card.face === 'number' ? String(card.face) : FACE[card.face][1];
  return card.color === null ? name : `${COLOR[card.color]} ${name}`;
}

function CardFace({ card, drawn }: { card: UnoCard; drawn?: boolean }) {
  const [glyph, name] = typeof card.face === 'number' ? [card.face, ''] : FACE[card.face];
  return <span class="uno-card-face" aria-hidden="true">
    <span class="uno-card-suit">{card.color === null ? '任选色' : COLOR[card.color]}{drawn && <small>新</small>}</span>
    <strong class="uno-card-mark">{glyph}</strong>
    <span class="uno-card-caption">{name}</span>
  </span>;
}

function SeatStrip({ view, accountId, now }: { view: UnoView; accountId?: string; now: number }) {
  const settled = view.phase === 'finished' || view.phase === 'unconfirmed';
  return <ul class="uno-seats" role="list" aria-label={settled ? '上一局的玩家' : '桌上玩家'} tabIndex={0}>
    {view.seats.map((seat, i) => {
      if (!seat) return <li class="uno-seat uno-seat-empty" key={i}>空位 {i + 1}</li>;
      const turn = view.phase === 'playing' && !seat.out && view.turnId === seat.id;
      const seconds = view.phase === 'playing' && !seat.out && seat.until !== undefined
        ? Math.max(0, Math.ceil((seat.until - now) / 1000)) : null;
      const tag = seat.out ? '出局' : turn ? '回合' : view.phase === 'finished' && view.result?.winnerId === seat.id ? '获胜'
        : view.phase === 'waiting' && view.hostId === seat.id ? '桌主' : accountId === seat.id ? '你' : '';
      return <li class="uno-seat" key={i} data-turn={turn || undefined} data-out={seat.out || undefined}>
        <bdi class="uno-seat-name" title={seat.name}>{seat.name}</bdi>
        <span class="uno-seat-detail"><span>{seat.cards} 张</span>{tag && <small>{tag}</small>}</span>
        {seconds !== null && <small class="uno-seat-clock">{seconds > 0 ? `重连 ${seconds} 秒` : '重连到期'}</small>}
      </li>;
    })}
  </ul>;
}

interface TurnDraft {
  snapshot: string;
  wildId?: number;
  callUno?: boolean;
}

export function UnoPanel({ visit, accountId, now, ready, busy, error, onSit, onAction }: Props) {
  const { view } = visit;
  const { phase, matchId, revision, seats, stock, top, color, turnId, result } = view;
  const playing = phase === 'playing';
  const settled = phase === 'finished' || phase === 'unconfirmed';
  const accountSeat = accountId === undefined ? undefined : seats.find(seat => seat?.id === accountId) ?? undefined;
  const mySeat = visit.mode === 'sit' && !settled && !accountSeat?.out ? accountSeat : undefined;
  const hand = playing && mySeat ? visit.hand : undefined;
  const cards = hand?.cards ?? [];
  const drawnId = hand?.drawnId ?? null;
  const myTurn = playing && mySeat !== undefined && mySeat.id === turnId;
  // A deadline reaching zero is display-only; the server clears the pause marker.
  const paused = playing && seats.some(seat => seat && !seat.out && seat.until !== undefined);
  const available = ready && !busy;
  const seatCount = seats.length;
  const occupied = seats.filter(Boolean).length;
  // Settled snapshots show the last game's players, not reservations for the next game.
  const maySit = settled || (phase === 'waiting' && visit.mode === 'watch' && occupied < seatCount);
  const host = phase === 'waiting' && mySeat !== undefined && mySeat.id === view.hostId;
  const hasQuorum = seats.filter(seat => seat && !seat.out && seat.until === undefined).length >= 2;
  const canStart = available && host && mySeat?.until === undefined && hasQuorum;

  const matchKey = playing && mySeat && matchId !== null ? `${matchId}:${mySeat.id}` : null;
  const snapshot = `${matchKey}:${revision}`;
  const [quitMatch, setQuitMatch] = useState<string>();
  const [draft, setDraft] = useState<TurnDraft>();
  const confirming = matchKey !== null && quitMatch === matchKey;
  // A color choice and an UNO call only apply to the turn snapshot that opened them.
  const turnDraft = draft?.snapshot === snapshot ? draft : undefined;
  const callUno = cards.length === 2 && turnDraft?.callUno === true;
  const canForfeit = available && matchKey !== null && mySeat?.until === undefined;
  const canTakeTurn = canForfeit && myTurn && !paused && hand !== undefined && !confirming;
  const playable = new Set(myTurn && hand && top !== null && color !== null ? cards
    .filter(card => (drawnId === null || card.id === drawnId) && canPlayUno(card, cards, top, color))
    .map(card => card.id) : []);
  const pendingWildId = turnDraft?.wildId;
  const wild = !paused && !confirming && pendingWildId !== undefined
    ? cards.find(card => card.id === pendingWildId && card.color === null && playable.has(card.id)) : undefined;
  // The server may recycle discards or advance the turn when stock is zero.
  const canDraw = canTakeTurn && drawnId === null && !wild;
  const canPass = canTakeTurn && drawnId !== null && !wild;

  const colorId = useId();
  const quitId = useId();
  const unoHintId = useId();
  const colorFocus = useRef<HTMLButtonElement>(null);
  const quitToggle = useRef<HTMLButtonElement>(null);
  const handList = useRef<HTMLUListElement>(null);
  const wildId = wild?.id;
  useLayoutEffect(() => {
    if (wildId !== undefined) colorFocus.current?.focus();
  }, [wildId]);
  useLayoutEffect(() => {
    if (drawnId !== null) handList.current?.querySelector('[data-drawn]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [matchId, drawnId]);

  function play(card: UnoHandCard, selectedColor?: UnoColor) {
    if (!canTakeTurn || matchId === null || !playable.has(card.id) || (wild && wild.id !== card.id)) return;
    if (card.color === null && selectedColor === undefined) {
      setDraft({ ...turnDraft, snapshot, wildId: card.id });
      return;
    }
    setDraft(undefined);
    onAction({ kind: 'uno:play', matchId, revision, cardId: card.id, callUno,
      ...(card.color === null && selectedColor !== undefined ? { color: selectedColor } : {}) });
  }

  function cancelColor() {
    if (!wild) return;
    const source = handList.current?.querySelector<HTMLButtonElement>('[data-chosen]');
    setDraft({ snapshot, callUno });
    if (source && !source.disabled) source.focus();
    else handList.current?.focus();
  }

  function endQuitConfirmation() {
    setQuitMatch(undefined);
    quitToggle.current?.focus();
  }

  function takeTurnAction(kind: 'uno:draw' | 'uno:pass') {
    if (matchId === null || !(kind === 'uno:draw' ? canDraw : canPass)) return;
    setDraft(undefined);
    onAction({ kind, matchId, revision });
  }

  let headline: string;
  let hint: string;
  switch (phase) {
    case 'waiting':
      headline = `等待开局 · ${occupied}/${seatCount}`;
      hint = host ? (hasQuorum ? '可以开始发牌。' : '至少两人入座后才能开始。')
        : mySeat ? '等桌主开始发牌。' : maySit ? '有空位，入座后即可参与。'
        : occupied === seatCount ? '座位已满，可继续观战。' : '正在同步你的座位…';
      break;
    case 'playing': {
      const turnName = seats.find(seat => seat?.id === turnId)?.name;
      headline = paused ? '对局暂停' : myTurn ? '轮到你' : turnName ? `轮到 ${turnName}` : '对局进行中';
      if (paused) hint = '等待掉线玩家重连或超时处理。';
      else if (!mySeat) hint = accountSeat?.out ? '你已出局，正在观战。' : '本局结束后可入座。';
      else if (!myTurn) hint = '等待其他玩家行动。';
      else if (!hand) hint = '正在同步你的手牌…';
      else if (wild) hint = `选择颜色并打出${cardName(wild)}。`;
      else if (confirming) hint = '';
      else if (drawnId !== null) hint = '可出刚摸的牌，或结束回合。';
      else hint = playable.size ? '可出实线框的手牌，或摸一张。' : '没有可出的牌，请摸一张。';
      break;
    }
    case 'settling':
      headline = '正在结算';
      hint = '结算结束后可入座。';
      break;
    case 'finished':
    case 'unconfirmed': {
      const winner = result?.winnerId ? seats.find(seat => seat?.id === result.winnerId) : undefined;
      const outcome = result?.winnerId ? (result.winnerId === accountId ? '你获胜了' : `${winner?.name ?? '牌手'}获胜`) : '本局结束';
      headline = phase === 'finished' ? outcome : '结果未确认';
      hint = [phase === 'unconfirmed' && result ? `牌面：${outcome}` : '', result ? REASON[result.reason] : '', '可入座下一局。']
        .filter(Boolean).join(' · ');
      break;
    }
  }

  return <section class="uno-panel" aria-label="UNO 对局" onKeyDown={event => {
    if (event.isComposing) return;
    if (event.key === 'Escape' && (confirming || wild)) {
      event.preventDefault();
      event.stopPropagation();
      if (confirming) endQuitConfirmation();
      else cancelColor();
    } else if ((event.key === 'Enter' || event.key === ' ') && event.target instanceof HTMLButtonElement) {
      event.stopPropagation();
      if (event.repeat) event.preventDefault();
    }
  }}>
    <div class="uno-summary">
      <div class="uno-status" role="status" data-caution={(paused || phase === 'settling' || phase === 'unconfirmed') || undefined}>
        <h2>{headline}</h2>{hint && <p>{hint}</p>}
        {!ready ? <p class="uno-availability">连接未就绪，正在重连…</p> : busy && <p class="uno-availability">正在处理…</p>}
      </div>
      <div class="uno-meta"><b>{host ? '你是桌主' : mySeat ? '已入座' : '观战中'}</b><span>彩头 0 金币</span></div>
    </div>
    <SeatStrip view={view} accountId={accountId} now={now}/>
    <div class="uno-table">
      <div class="uno-piles" role="group" aria-label="桌面牌堆">
        <div class="uno-pile">
          {matchKey !== null ? <button type="button" class="uno-card uno-deck" disabled={!canDraw}
            aria-label={`摸牌，牌堆剩 ${stock} 张`} onClick={() => takeTurnAction('uno:draw')}>摸牌</button>
            : <span class="uno-card uno-deck" aria-hidden="true">▱</span>}
          <span>牌堆 · {stock} 张</span>
        </div>
        <div class="uno-pile">
          <div class="uno-card uno-discard" data-suit={top ? top.color ?? 'wild' : undefined} role="img"
            aria-label={top ? cardName(top) : '弃牌堆为空'}>{top ? <CardFace card={top}/> : '—'}</div>
          <span>弃牌顶</span>
        </div>
        <div class="uno-table-state">
          <span>当前颜色</span><b class="uno-color-chip" data-suit={color ?? undefined}>{color === null ? '未定' : COLOR[color]}</b>
          <span><span aria-hidden="true">{view.direction === 1 ? '↻ ' : '↺ '}</span>{view.direction === 1 ? '顺时针' : '逆时针'}</span>
        </div>
      </div>
      <div class="uno-controls">
        {maySit && <button type="button" class="uno-primary" disabled={!available}
          onClick={() => { if (available && maySit) onSit(); }}>{settled ? '入座下一局' : '入座打牌'}</button>}
        {host && <button type="button" class="uno-primary" disabled={!canStart}
          onClick={() => { if (canStart) onAction({ kind: 'uno:start', revision }); }}>开始发牌</button>}
        {matchKey !== null && <>
          {confirming && <p id={quitId}>退出后将转为观战，本局不能重新入座。</p>}
          {wild && <div class="uno-buttons" id={colorId} role="group" aria-label={`选择颜色并打出${cardName(wild)}`}>
            {UNO_COLORS.map((option, i) => <button type="button" key={option} class="uno-color-option" data-suit={option}
              ref={i === 0 ? colorFocus : undefined} disabled={!canTakeTurn} onClick={() => play(wild, option)}>{COLOR[option]}</button>)}
            <button type="button" onClick={cancelColor}>取消选色</button>
          </div>}
          <div class="uno-buttons">
            {!confirming && !wild && drawnId !== null && <button type="button" class="uno-primary" disabled={!canPass}
              onClick={() => takeTurnAction('uno:pass')}>结束回合</button>}
            {!confirming && cards.length === 2 && <button type="button" disabled={!canTakeTurn} aria-pressed={callUno}
              aria-describedby={unoHintId} class="uno-call" onClick={() => {
                if (canTakeTurn) setDraft({ ...turnDraft, snapshot, callUno: !callUno });
              }}>喊 UNO{callUno && <span aria-hidden="true"> ✓</span>}</button>}
            <button type="button" ref={quitToggle} disabled={!confirming && !canForfeit} aria-expanded={confirming}
              onClick={() => {
                if (confirming) endQuitConfirmation();
                else if (canForfeit) {
                  setDraft(undefined);
                  setQuitMatch(matchKey);
                }
              }}>{confirming ? '取消退出' : '退出本局'}</button>
            {confirming && <button type="button" class="uno-danger" disabled={!canForfeit} aria-describedby={quitId}
              onClick={() => {
                if (!canForfeit || !confirming || matchId === null) return;
                endQuitConfirmation();
                onAction({ kind: 'uno:forfeit', matchId, revision });
              }}>确认退出</button>}
            {!confirming && cards.length === 2 && <p id={unoHintId}>
              {callUno ? '会随出牌一起喊 UNO。' : '剩一张前喊 UNO，漏喊罚摸两张。'}
            </p>}
          </div>
        </>}
      </div>
    </div>
    {view.notice && <p role="status" class="uno-notice">{view.notice}</p>}
    {error && <p role="alert" class="game-notice uno-error">{error}</p>}
    {hand && <div class="uno-hand">
      <div class="uno-hand-heading"><b>你的手牌 · {cards.length} 张</b><span>横向滚动查看</span></div>
      <ul class="uno-hand-list" role="list" aria-label="你的手牌" tabIndex={0} ref={handList}>
        {cards.map(card => {
          const drawn = drawnId === card.id;
          const chosen = wildId === card.id;
          const enabled = canTakeTurn && playable.has(card.id) && (wildId === undefined || chosen);
          return <li key={card.id}><button type="button" class="uno-card uno-hand-card" data-suit={card.color ?? 'wild'}
            data-drawn={drawn || undefined} data-chosen={chosen || undefined} disabled={!enabled}
            aria-label={`${cardName(card)}${drawn ? '，刚摸' : ''}${enabled ? '，可出' : ''}`}
            aria-expanded={card.color === null ? chosen : undefined} aria-controls={chosen ? colorId : undefined}
            onClick={() => play(card)}><CardFace card={card} drawn={drawn}/></button></li>;
        })}
      </ul>
    </div>}
  </section>;
}
