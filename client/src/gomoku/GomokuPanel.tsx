import type { JSX } from 'preact';
import { useId, useMemo, useRef, useState } from 'preact/hooks';
import { BOARD_CELLS, BOARD_SIZE, type Cell, type MatchResult, type Stone, type TableView } from '@lake/shared/gomoku';
import type { TableMode } from '@lake/shared/tables';
import './gomoku.css';

interface GomokuPanelProps {
  view: TableView;
  mode: TableMode;
  accountId?: string;
  now: number;
  ready: boolean;
  busy: boolean;
  error?: string;
  local?: boolean;
  onMove: (index: number) => void;
  onSit?: () => void;
  onResign?: () => void;
  onReset?: () => void;
}

const SIDES = [1, 2] as const;
const SIDE = { 1: '黑棋', 2: '白棋' };
const ROWS = Array.from({ length: BOARD_SIZE }, (_, i) => i);
const COLS = ROWS.map(i => String.fromCharCode(65 + i));
const CENTER = Math.floor(BOARD_CELLS / 2);
const STAR_POINTS = [[3, 3], [11, 3], [7, 7], [3, 11], [11, 11]];
const GRID_PATH = ROWS.map(i => `M${i + .5} .5v${BOARD_SIZE - 1}M.5 ${i + .5}h${BOARD_SIZE - 1}`).join(' ');
const column = (index: number) => index % BOARD_SIZE;
const row = (index: number) => Math.floor(index / BOARD_SIZE);
const coordinate = (index: number) => `${COLS[column(index)]}${row(index) + 1}`;

function cellIndex(target: EventTarget | null) {
  const index = Number(target instanceof Element ? target.closest<HTMLButtonElement>('button[data-index]')?.dataset.index : undefined);
  return Number.isInteger(index) && index >= 0 && index < BOARD_CELLS ? index : -1;
}

interface BoardProps {
  board: readonly Cell[];
  last: number | null;
  line?: readonly number[];
  canMove: boolean;
  onMove: (index: number) => void;
  guideId: string;
}

function Board({ board, last, line, canMove, onMove, guideId }: BoardProps) {
  const [focusIndex, setFocusIndex] = useState(CENTER);
  const run = new Set(line);
  const first = line?.[0], end = line?.at(-1);
  const winPath = first !== undefined && end !== undefined && first !== end
    ? `M${column(first) + .5} ${row(first) + .5}L${column(end) + .5} ${row(end) + .5}` : null;

  function navigate(event: JSX.TargetedKeyboardEvent<HTMLDivElement>) {
    const { key, ctrlKey } = event;
    if (event.isComposing || event.altKey || event.metaKey || (ctrlKey && key !== 'Home' && key !== 'End')) return;
    const index = cellIndex(event.target);
    if (index < 0) return;
    if (key === 'Enter' || key === ' ') {
      // Let the native button activate without sending the key to the game.
      event.stopPropagation();
      if (event.repeat) event.preventDefault();
      return;
    }
    const x = column(index), y = row(index);
    let next = index;
    if (key === 'Home') next = ctrlKey ? 0 : index - x;
    else if (key === 'End') next = ctrlKey ? BOARD_CELLS - 1 : index - x + BOARD_SIZE - 1;
    else if (key.startsWith('Arrow')) {
      switch (key.slice('Arrow'.length)) {
        case 'Left': if (x > 0) next--; break;
        case 'Right': if (x < BOARD_SIZE - 1) next++; break;
        case 'Up': if (y > 0) next -= BOARD_SIZE; break;
        case 'Down': if (y < BOARD_SIZE - 1) next += BOARD_SIZE; break;
        default: return;
      }
    } else return;
    event.preventDefault();
    event.stopPropagation();
    if (next !== index) event.currentTarget.querySelector<HTMLButtonElement>(`button[data-index="${next}"]`)?.focus();
  }

  return <div class="gomoku-board"><div class="gomoku-field">
    <div class="gomoku-axis gomoku-columns" aria-hidden="true">{COLS.map(c => <span key={c}>{c}</span>)}</div>
    <div class="gomoku-axis gomoku-rows" aria-hidden="true">{ROWS.map(r => <span key={r}>{r + 1}</span>)}</div>
    <svg class="gomoku-drawing" viewBox={`0 0 ${BOARD_SIZE} ${BOARD_SIZE}`} aria-hidden="true">
      <path class="gomoku-grid-ink" d={GRID_PATH}/>
      {STAR_POINTS.map(([x, y]) => <circle key={y * BOARD_SIZE + x} class="gomoku-star" cx={x + .5} cy={y + .5} r=".11"/>)}
    </svg>
    <div class="gomoku-grid" role="grid" aria-label="五子棋棋盘" aria-describedby={guideId}
      onKeyDown={navigate} onFocusIn={event => {
        const index = cellIndex(event.target);
        if (index >= 0) setFocusIndex(index);
      }} onClick={event => {
        const index = cellIndex(event.target);
        if (index < 0) return;
        setFocusIndex(index);
        if (canMove && board[index] === 0) onMove(index);
      }}>
      {ROWS.map(y => <div class="gomoku-row" role="row" key={y}>{ROWS.map(x => {
        const index = y * BOARD_SIZE + x;
        const cell = board[index];
        const isLast = index === last, inLine = run.has(index);
        return <div role="gridcell" key={x}><button type="button" class="gomoku-point" data-index={index}
          tabIndex={index === focusIndex ? 0 : -1} aria-disabled={!canMove || cell !== 0} data-last={isLast || undefined}
          aria-label={`${coordinate(index)}，${cell ? SIDE[cell] : '空位'}${isLast ? '，上一手' : ''}${inLine ? '，连线' : ''}`}>
          {cell ? <span class="gomoku-stone" data-stone={cell} aria-hidden="true"/> : null}
        </button></div>;
      })}</div>)}
    </div>
    {winPath && <svg class="gomoku-drawing gomoku-win-line" viewBox={`0 0 ${BOARD_SIZE} ${BOARD_SIZE}`} aria-hidden="true">
      <path class="gomoku-win-edge" d={winPath}/><path d={winPath}/>
    </svg>}
  </div></div>;
}

const REASON: Record<MatchResult['reason'], string> = {
  five: '五子连珠', draw: '棋盘已满', resign: '一方认输', disconnect: '重连超时', abandoned: '对局中止',
};

function phaseText(view: TableView, paused: boolean, local: boolean): [string, string] {
  const result = view.result;
  const outcome = result?.winner ? `${SIDE[result.winner]}获胜` : result?.reason === 'draw' ? '平局' : '对局结束';
  switch (view.phase) {
    case 'waiting': return ['等待开局', '两人入座后，黑棋先行。'];
    case 'playing': return [`轮到${SIDE[view.turn]}`, paused ? '暂停落子，等待重连或超时处理。' : ''];
    case 'settling': return ['正在结算', '请等待确认对局结果。'];
    case 'unconfirmed': return ['结果未确认', result ? `棋局显示：${outcome} · ${REASON[result.reason]}` : '棋局仅供参考。'];
    case 'finished': return [outcome, [local ? '' : '结果已确认', result ? REASON[result.reason] : ''].filter(Boolean).join(' · ')];
  }
}

function ResignAction({ enabled, onResign }: { enabled: boolean; onResign: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  return <div class="gomoku-actions">
    <button type="button" ref={toggle} disabled={!enabled && !confirming} aria-expanded={confirming}
      onClick={() => setConfirming(!confirming)}>{confirming ? '取消认输' : '认输'}</button>
    {confirming && <button type="button" class="gomoku-resign" disabled={!enabled} onClick={() => {
      if (!enabled) return;
      toggle.current?.focus();
      setConfirming(false);
      onResign();
    }}>确认认输</button>}
  </div>;
}

export function GomokuPanel({ view, mode, accountId, now, ready, busy, error, local = false, onMove, onSit, onResign, onReset }: GomokuPanelProps) {
  const guideId = useId();
  const playing = view.phase === 'playing';
  const settled = view.phase === 'finished' || view.phase === 'unconfirmed';
  const mySide: Stone | undefined = !local && mode === 'sit' && accountId !== undefined
    ? SIDES.find(side => view.seats[side - 1]?.id === accountId) : undefined;
  // The clock is only a display. Wait for the server to clear the seat's grace marker.
  const locked = !local && view.seats.some(seat => seat?.until !== undefined);
  const available = ready && !busy;
  const activeOnlineSeat = playing && view.matchId !== null && mySide !== undefined && view.seats[mySide - 1]?.until === undefined;
  const canMove = available && playing && (local || (activeOnlineSeat && !locked && mySide === view.turn));
  const maySit = !local && mode === 'watch' && (settled || (view.phase === 'waiting' && view.seats.includes(null)));
  const [headline, detail] = phaseText(view, locked, local);
  const availability = !ready ? (local ? '棋盘尚未就绪。' : '连接已中断，正在重连…') : busy ? '正在处理…' : '';
  const { tableId, board, last } = view;
  const line = view.result?.line;
  // Keep the grid out of the HUD and countdown updates when its inputs are unchanged.
  const boardNode = useMemo(() => <Board key={tableId} board={board} last={last} line={line} canMove={canMove} onMove={onMove} guideId={guideId}/>,
    [tableId, board, last, line, canMove, onMove, guideId]);

  return <section class="gomoku-panel">
    {boardNode}
    <aside class="gomoku-sidebar" aria-label="对局信息">
      <div class="gomoku-meta"><span class="gomoku-mode">{local ? '本地双人' : mode === 'watch' ? '观战中' : '已入座'}</span>
        <span>{local ? '不涉及金币' : '彩头 0 金币'}</span></div>
      <div class="gomoku-status" role="status" data-phase={view.phase} data-paused={(playing && locked) || undefined}>
        <div class="gomoku-status-head"><h2>{headline}</h2>
          {view.last !== null && <small>第 {view.ply} 手 · {coordinate(view.last)}</small>}</div>
        {detail && <p>{detail}</p>}
        {availability && <p>{availability}</p>}
      </div>
      <ul class="gomoku-seats" aria-label="棋手">
        {SIDES.map(side => {
          const seat = view.seats[side - 1];
          const name = seat?.name ?? (local ? (side === 1 ? '玩家一' : '玩家二') : '空位');
          const until = local ? undefined : seat?.until;
          const seconds = until === undefined ? null : Math.max(0, Math.ceil((until - now) / 1000));
          const winner = view.phase === 'finished' && view.result?.winner === side;
          return <li class="gomoku-seat" key={side} data-active={(playing && view.turn === side) || winner || undefined}>
            <span class="gomoku-stone" data-stone={side} aria-hidden="true"/>
            <div class="gomoku-seat-name"><b>{SIDE[side]}</b><span title={name}>{name}</span></div>
            {(winner || side === mySide) && <small class="gomoku-tag">{winner ? '获胜' : '你'}</small>}
            {seconds !== null && <small class="gomoku-countdown">{seconds > 0 ? `掉线 · ${seconds} 秒内可重连` : '重连时限已到 · 等待处理'}</small>}
          </li>;
        })}
      </ul>
      {maySit && onSit && <div class="gomoku-actions"><button type="button" class="gomoku-join" disabled={!available || locked}
        onClick={() => { if (available && !locked) onSit(); }}>入座对弈</button></div>}
      {playing && mySide !== undefined && onResign && <ResignAction key={`${view.tableId}:${view.matchId}:${mySide}`}
        enabled={available && activeOnlineSeat} onResign={onResign}/>}
      {local && onReset && <div class="gomoku-actions"><button type="button" disabled={!available} onClick={onReset}>重开一局</button></div>}
      {error && <p role="alert" class="game-notice gomoku-error">{error}</p>}
      <p class="gomoku-guide" id={guideId}>方向键移格 · 回车或空格落子</p>
    </aside>
  </section>;
}
