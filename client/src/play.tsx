import { render, type ComponentChildren } from 'preact';
import * as F from '@lake/shared/fishing';
import * as P from '@lake/shared/progress';
import { environment, offer, periods } from '@lake/shared/clock';
import { emptyTable, opposite, placeStone } from '@lake/shared/gomoku';
import type { TableView } from '@lake/shared/gomoku';
import { tableSpot, tableStatus } from '@lake/shared/tables';
import type { TableCommand, TableId, TableSpot, TableSummary, TableVisit } from '@lake/shared/tables';
import { tableSeatPose } from '@lake/shared/world';
import { MOVE_HZ } from '@lake/shared/online';
import type { Account, Appearance, AvatarAction, FishingView, ProgressCommand } from '@lake/shared/online';
import { CHAT_HISTORY_LIMIT, sponsorEmote } from '@lake/shared/town';
import type { ChatLine } from '@lake/shared/town';
import { GomokuPanel } from './gomoku/GomokuPanel';
import { Help, paintHUD } from './hud';
import { bindInput, type Action } from './input';
import { inventoryItems } from './inventory';
import { Backpack, Hotbar } from './inventory/Backpack';
import { bindSlot, restoreBar, swapSlots } from './inventory/hotbar';
import { dropView } from './inventory/model';
import { OnlineGame, logout, readFund, readThanks } from './online';
import { journal } from './panels';
import { Fishing } from './session';
import { Shop } from './shop/Shop';
import { ChatPanel, EmotePicker, FundBoard, ThanksWall } from './town';
import { UnoPanel } from './uno/UnoPanel';
import type { PublicFund, PublicThanks } from '@lake/shared/town';
import { createWorld, zoneAt } from './world';

const portrait = matchMedia('(orientation:portrait) and (any-pointer:coarse)');
const titles = { bag: '背包', shop: '湖畔商店', journal: '鱼图鉴', map: '区域地图', help: '操作说明',
  board: '小镇公告板', show: '本次鱼获', menu: '游戏菜单', chat: '小镇聊天', emotes: '表情', thanks: '小镇感谢墙', table: '小游戏桌' };
type Panel = keyof typeof titles;
const emptyFish = (): FishingView => ({ phase: 'idle', hint: '' });

export async function playGame({ root, view, appearance, sound, account, exit }: {
  root: HTMLElement; view: HTMLElement; appearance: Appearance; sound: boolean; account?: Account;
  exit: (reason?: string, online?: boolean) => void;
}) {
  let p = account ? P.newProgress() : P.loadProgress(localStorage);
  if (!account) localStorage.setItem('lake.avatar', JSON.stringify([appearance.species, appearance.fur]));
  let rows = inventoryItems(p), bar = restoreBar(p, rows);
  let panel: Panel | '' = '', frame = 0, stopped = false, started = false;
  let selected: string | undefined, manual: string | undefined;
  let notice = '', noticeUntil = 0, leaving = false;
  let emote: 'idle' | 'sit' | 'wave' = 'idle', emoteUntil = 0, jumpPending = false;
  let controls: ReturnType<typeof bindInput> | undefined;
  let online: OnlineGame | undefined, remoteFish = emptyFish();
  const tableSummaries = new Map<TableId, TableSummary>();
  let tableId: TableId | undefined, tableVisit: TableVisit | undefined, localTable: TableView | undefined;
  let tableBusy = false, tableError = '', tableRequest = 0;
  let worldChat: ChatLine[] = [], nearChat: ChatLine[] = [], sponsorMonths: string[] = [];
  let fund: PublicFund | undefined, thanks: PublicThanks[] | undefined, townError = '';
  let townLoad = 0;
  const events = new AbortController();
  const canvas = document.createElement('canvas');
  view.replaceChildren(canvas);
  let world: ReturnType<typeof createWorld>, audio: AudioContext | null = null;
  try {
    world = createWorld(canvas, { localId: account?.id, onError: fatal, onBoundary: () => notify('前方区域尚未开放') });
    world.setAppearance(appearance.species, appearance.fur);
  } catch (e) { view.replaceChildren(); throw e; }
  if (sound) {
    try { audio = new AudioContext(); void audio.resume().catch(() => {}); }
    catch { /* 缺少音频支持不影响进入游戏。 */ }
  }

  function dispose() {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(frame);
    events.abort();
    online?.dispose();
    controls?.dispose();
    world.dispose();
    if (audio) void audio.close().catch(() => {});
    view.replaceChildren();
  }
  function fatal(e: unknown) {
    dispose();
    render(<div class="shade"><article><h1>暂时无法继续</h1><p>{String(e)}</p>
      <p>请检查浏览器是否支持 WebGL 2。本地与联机存档均未清除。</p>
      <button onClick={() => exit()}>返回标题</button></article></div>, root);
  }
  function notify(text: string) { notice = text; noticeUntil = performance.now() + 3500; }
  function beep() {
    navigator.vibrate?.(60);
    if (audio?.state === 'running') {
      const tone = audio.createOscillator(), gain = audio.createGain();
      gain.gain.value = .075; tone.frequency.value = 760;
      tone.connect(gain).connect(audio.destination); tone.start(); tone.stop(audio.currentTime + .13);
    }
  }
  function refresh(thrown?: number) {
    rows = inventoryItems(p);
    bar = restoreBar(p, rows);
    world.setOpened(p.opened);
    world.setDrops((p.drops ?? []).map(d => ({ id: d.id, x: d.x, y: d.y, z: d.z, ...dropView(d) })), thrown);
  }
  function saveOffline(thrown?: number) {
    try { refresh(thrown); P.saveProgress(localStorage, p); }
    catch (error) { fatal(error); }
  }
  const offline = account ? undefined : new Fishing(p, saveOffline, beep);

  if (account) {
    online = new OnlineGame(account.id, {
      welcome(state) {
        p = state.progress;
        sponsorMonths = state.sponsorMonths;
        worldChat = state.chatHistory;
        nearChat = [];
        refresh();
        world.reconcile(state.pose, true);
        remoteFish = emptyFish();
        jumpPending = false;
        emote = 'idle';
        tableSummaries.clear();
        for (const summary of state.tables ?? []) updateTableSummary(summary);
        const wasAtTable = panel === 'table';
        clearTable();
        if (state.tableVisit) {
          panel = 'table';
          tableId = state.tableVisit.view.tableId;
          showTableVisit(state.tableVisit);
          controls?.reset();
        }
        if (started) notify(wasAtTable && !state.tableVisit ? '已重新连接，已离开原桌' : '已重新连接');
      },
      frame(frame, peers) { world.reconcile(frame.self); world.setPeers(peers); },
      progress(update) {
        p = update.progress;
        if (update.sponsorMonths) sponsorMonths = update.sponsorMonths;
        refresh(update.thrown);
        if (update.notice) notify(update.notice);
      },
      fishing(state) { if (remoteFish.phase !== 'bite' && state.phase === 'bite') beep(); remoteFish = state; },
      chat(line) {
        if (line.channel === 'world') worldChat = [...worldChat, line].slice(-CHAT_HISTORY_LIMIT);
        else nearChat = [...nearChat, line].slice(-80);
        world.bubble(line.senderId, `${line.channel === 'world' ? '◎ ' : ''}${line.text}`, Math.min(10_000, 5000 + [...line.text].length * 100));
      },
      townEmote(signal) {
        const icon = sponsorEmote(signal.id);
        if (icon) world.bubble(signal.senderId, `${icon.symbol} ${icon.label}`, 5000);
      },
      tableSummary: updateTableSummary,
      tableVisit: showTableVisit,
      disconnected() {
        remoteFish = emptyFish();
        emote = 'idle';
        jumpPending = false;
        if (panel === 'show') panel = '';
        world.setPeers([]);
        world.clearBubbles();
        world.setMove(0, 0);
        controls?.reset();
      },
      ended(reason) { dispose(); if (started) exit(leaving ? undefined : reason, !leaving); },
    });
  } else refresh();

  const held = () => rows.find(row => row.id === bar.slots[bar.selected]);
  const phase = () => offline?.phase ?? remoteFish.phase;
  async function command(c: ProgressCommand) {
    const reply = await online!.progress(c);
    if (!stopped && reply.error) notify(reply.error);
  }
  function changeBar(i: number, change?: (bar: NonNullable<P.Progress['hotbar']>) => void) {
    if (stopped || tableId || phase() !== 'idle') return;
    if (online) {
      if (online.busy) return;
      const next = { slots: [...bar.slots], selected: i };
      change?.(next);
      void command({ kind: 'hotbar', ...next });
      return;
    }
    change?.(bar); bar.selected = i;
    const item = held();
    if (item && (item.kind === 'rod' || item.kind === 'bait' || item.kind === 'tackle') && !P.equipItem(p, item.sourceId as P.Item))
      notify('当前鱼竿不能安装这件物品');
    saveOffline(); draw();
  }
  function equip(item: P.Item) {
    if (online) { void command({ kind: 'equip', item }); return; }
    if (!P.equipItem(p, item)) return;
    if (P.SHOP[item].slot === 'rod') {
      const ref = `item:${item}`, present = bar.slots.indexOf(ref);
      if (present >= 0) bar.selected = present; else bindSlot(bar, ref, bar.selected);
    }
    saveOffline(); draw();
  }
  function buy(item: P.Item) {
    if (online) { void command({ kind: 'buy', item }); return; }
    if (!P.buyItem(p, item)) return;
    if (P.SHOP[item].slot === 'rod') equip(item); else { saveOffline(); draw(); }
  }
  function sell(catchId: number) {
    if (online) { void command({ kind: 'sell', catchId }); return; }
    const f = p.bag.find(f => f.catchId === catchId);
    if (f) { P.sellFish(p, catchId, offer(p, f.fishId)); saveOffline(); draw(); }
  }
  function drop() {
    if (online) { void command({ kind: 'drop' }); return; }
    const row = held();
    if (!row) { notify('手上没有东西'); return; }
    const result = P.dropOne(p, row.id, world.dropSpot());
    if (!result) { notify('地上东西太多了，先捡一些'); return; }
    saveOffline(result.id);
    const left = rows.find(r => r.id === row.id);
    notify(`扔出${row.name}${left ? `，还剩 ${left.quantity}` : ''}`);
  }
  function updateTableSummary(summary: TableSummary) {
    tableSummaries.set(summary.id, summary);
    world.setTableSummary(summary);
  }
  function showTableVisit(visit: TableVisit) {
    if (panel !== 'table' || visit.view.tableId !== tableId ||
      (tableVisit && visit.view.revision <= tableVisit.view.revision)) return;
    const arrived = tableVisit?.mode !== 'sit' && visit.mode === 'sit';
    tableVisit = visit;
    tableError = '';
    stopAtTable();
    const spot = tableSpot(tableId);
    if (arrived && spot && account) {
      const seat = visit.view.seats.findIndex(seat => seat?.id === account.id);
      if (seat >= 0) world.reconcile(tableSeatPose(spot, seat), true);
    }
  }
  function stopAtTable() {
    world.setMove(0, 0);
    emote = 'idle';
    jumpPending = false;
  }
  function clearTable() {
    if (panel === 'table') panel = '';
    tableId = tableVisit = localTable = undefined;
    tableBusy = false;
    tableError = '';
    tableRequest++;
  }
  async function tableCommand(command: TableCommand) {
    if (!online || tableBusy || !tableId || panel !== 'table') return;
    const request = ++tableRequest;
    tableError = '';
    tableBusy = true;
    draw();
    const reply = await online.table(command);
    if (stopped || request !== tableRequest) return;
    tableBusy = false;
    if (reply.visit) showTableVisit(reply.visit);
    if (reply.error) tableError = reply.error;
    else if (command.kind === 'leave') clearTable();
    draw();
  }
  function openTable(spot: TableSpot) {
    if (spot.game === 'uno' && !online) { notify('请从标题页进入联机，和朋友打 UNO'); return; }
    if (spot.game === 'uno' && !tableSummaries.has(spot.id)) { notify('当前服务器还没有开放 UNO'); return; }
    clearTable();
    panel = 'table';
    tableId = spot.id;
    stopAtTable();
    if (online) void tableCommand({ kind: 'visit', id: spot.id, mode: 'watch' });
    else {
      world.reconcile(tableSeatPose(spot, world.position().z < spot.z ? 0 : 1), true);
      resetLocalTable();
    }
  }
  function resetLocalTable() {
    const spot = tableSpot(tableId);
    if (!online && spot?.game === 'gomoku' && panel === 'table') localTable = { ...emptyTable(spot.id), phase: 'playing' };
  }
  function moveAtTable(index: number) {
    if (online) {
      const v = tableVisit?.game !== 'uno' ? tableVisit?.view : undefined;
      if (tableVisit?.mode === 'sit' && v?.phase === 'playing' && v.matchId)
        void tableCommand({ kind: 'move', matchId: v.matchId, ply: v.ply, index });
      return;
    }
    if (localTable?.phase !== 'playing') return;
    const { board, turn, ply, revision } = localTable, next = placeStone(board, index, turn);
    if (!next) return;
    localTable = { ...localTable, ...next, last: index, revision: revision + 1, ply: ply + 1,
      phase: next.result ? 'finished' : 'playing', turn: next.result ? turn : opposite(turn) };
  }
  function sitAtTable() {
    if (tableId) void tableCommand({ kind: 'visit', id: tableId, mode: 'sit' });
  }
  function resignAtTable() {
    const matchId = tableVisit?.game !== 'uno' && tableVisit?.view.matchId;
    if (matchId) void tableCommand({ kind: 'resign', matchId });
  }
  function interact(id: string | undefined) {
    const target = world.nearby().targets.find(t => t.id === id);
    if (!target) return;
    const spot = tableSpot(target.id);
    if (spot) { openTable(spot); return; }
    if (target.id === 'shop' || target.id === 'board') {
      panel = target.id;
      if (online && target.id === 'board') void loadTown('board');
      return;
    }
    if (target.id.startsWith('drop:')) {
      const dropId = Number(target.id.slice(5));
      if (online) { void command({ kind: 'pickup', dropId }); return; }
      const item = P.pickUp(p, dropId, target.distance);
      if (!item) return;
      const free = bar.slots.indexOf(null), ref = P.dropRef(item);
      if (free >= 0 && !bar.slots.includes(ref)) bar.slots[free] = ref;
      saveOffline(); notify(`捡起${dropView(item).label}`);
    } else if (online) void command({ kind: 'open', chestId: target.id });
    else {
      const reward = P.openChest(p, target.id, target.distance);
      if (reward) { saveOffline(); notify(`开箱：${reward.coins} 金币，材料已入包`); }
    }
  }
  async function loadTown(tab: 'board' | 'thanks') {
    townError = '';
    if (tab === 'board') fund = undefined; else thanks = undefined;
    const stamp = ++townLoad;
    try {
      if (tab === 'board') {
        const data = await readFund();
        if (stamp === townLoad) fund = data;
      } else {
        const data = await readThanks();
        if (stamp === townLoad) thanks = data.entries;
      }
    } catch (error) {
      if (stamp === townLoad) townError = error instanceof Error ? error.message : '无法读取小镇基金';
    }
  }
  function cancelFish() {
    if (offline) offline.cancel(); else online?.fishCancel();
  }
  function close() {
    if (panel === 'table') {
      if (tableBusy) return;
      if (online && !online.ready && tableVisit?.mode === 'sit') {
        tableError = '请在重连后离开当前桌';
        draw();
        return;
      }
      if (online?.ready && tableVisit && tableId) { void tableCommand({ kind: 'leave', id: tableId }); return; }
      clearTable();
      draw();
      return;
    }
    if (panel === 'thanks') {
      panel = 'board';
      void loadTown('board');
      draw();
      return;
    }
    panel = '';
    if (phase() === 'show') {
      if (offline) offline.phase = 'idle';
      else { remoteFish = emptyFish(); online?.fishCancel(); }
    }
    draw();
  }
  function action(a: Action, id = selected) {
    if (stopped) return;
    if (a === 'back') {
      if (panel) close();
      else if (phase() !== 'idle') cancelFish();
      else action('menu');
      return;
    }
    if (panel || phase() !== 'idle') return;
    if (!online && (a === 'chat' || a === 'emotes')) return;
    if (online && !online.ready && a !== 'menu' && a !== 'help' && a !== 'chat') return;
    switch (a) {
      case 'interact': interact(id); break;
      case 'previous':
      case 'next': {
        const list = world.nearby().targets;
        if (list.length < 2) break;
        const i = list.findIndex(t => t.id === selected);
        manual = list[(i + (a === 'next' ? 1 : -1) + list.length) % list.length].id;
        break;
      }
      case 'drop': drop(); break;
      case 'jump': world.jump(); emote = 'idle'; jumpPending = !!online; break;
      case 'sit':
      case 'wave':
        emote = emote === a ? 'idle' : a;
        emoteUntil = a === 'wave' ? performance.now() + 1400 : Infinity;
        online?.emote(emote);
        break;
      default: panel = a;
    }
    if (panel) controls?.reset();
    draw();
  }
  async function leave(signOut: boolean) {
    if (leaving) return;
    leaving = true; draw();
    try {
      if (signOut) await logout();
      if (!stopped) { dispose(); exit(); }
    } catch (error) {
      notify(error instanceof Error ? error.message : '无法退出登录');
      leaving = false; draw();
    }
  }
  function fishingView(): FishingView {
    if (!offline) return remoteFish;
    const { phase, frame, hint, cast, chase, card } = offline;
    return { phase, hint, card, castPower: cast?.power,
      power: phase === 'charge' ? F.castPower(frame) : undefined,
      tug: phase === 'wait' && !!cast && F.castPhase(cast, frame) === 'false-tug',
      meter: phase === 'chase' && chase && cast ? {
        fish: chase.fish / 1000, center: (chase.bottom + cast.chase.box / 2) / 1000,
        height: cast.chase.box / 1000, progress: chase.progress / 10000,
        treasure: chase.chest !== null && chase.frame >= chase.chestFrame && chase.chestTicks < 45 ? chase.chest / 1000 : undefined,
      } : undefined,
    };
  }
  function townLoading(tab: 'board' | 'thanks') {
    return townError ? <><p role="status" class="game-notice">{townError}</p>
      <button onClick={() => void loadTown(tab)}>重新读取</button></> : <p role="status">正在读取…</p>;
  }
  function draw() {
    if (stopped) return;
    const n = world.nearby(), pos = world.position(), now = online?.now() ?? Date.now();
    const env = environment(now), fish = fishingView(), inHand = held();
    const slots = bar.slots.map(id => rows.find(r => r.id === id));
    let body: ComponentChildren = null;
    switch (panel) {
      case 'bag': body = <Backpack rows={rows} p={p} slots={slots} index={bar.selected}
        assign={(id, i) => changeBar(i, b => bindSlot(b, id, i))}
        swap={(a, b) => changeBar(bar.selected, slots => swapSlots(slots, a, b))}
        clear={i => changeBar(bar.selected, b => { b.slots[i] = null; })} equip={equip}/>; break;
      case 'shop': body = <Shop p={p} buy={buy} sell={sell} equip={equip} busy={!!online && (!online.ready || online.busy)} now={now}/>; break;
      case 'journal': body = journal(p); break;
      case 'chat': body = <ChatPanel lines={[...nearChat, ...worldChat]} ready={!!online?.ready} send={input => online!.postChat(input)}/>; break;
      case 'emotes': body = <EmotePicker months={sponsorMonths} ready={!!online?.ready} send={id => online!.sendTownEmote(id)}/>; break;
      case 'thanks': body = thanks ? <ThanksWall entries={thanks}/> : townLoading('thanks'); break;
      case 'board':
        if (online) {
          body = fund ? <FundBoard fund={fund} openThanks={() => { panel = 'thanks'; void loadTown('thanks'); draw(); }}/>
            : townLoading('board');
          break;
        }
        // The offline board still displays the map guide.
      case 'map': body = <><p>小镇广场在中央，商店在广场西侧（−10, −3）。广场东侧有五子棋桌（10, −1.5 附近）和联机 UNO 牌桌（16, 4）。南面大湖，东口小河经木桥流向东南的南湖；西林里有池塘，北坡和东北岩台地势较高。</p>
        <p>岸边、码头、木桥和踏石上都能钓鱼。地图边缘的倒树之外暂未开放。</p>
        <p>当前位置 {pos.x.toFixed(1)}, {pos.z.toFixed(1)} 米　已开 {p.opened.length} / {P.CHESTS.length}</p></>; break;
      case 'help': body = <Help/>; break;
      case 'table': {
        if (tableVisit?.game === 'uno') {
          body = <UnoPanel visit={tableVisit} accountId={account?.id} now={now}
            ready={!!online?.ready} busy={tableBusy} error={tableError} onSit={sitAtTable} onAction={tableCommand}/>;
          break;
        }
        const v = tableVisit?.view ?? localTable;
        body = v ? <GomokuPanel view={v} mode={tableVisit?.mode ?? 'sit'} accountId={account?.id}
          local={!online} now={now} ready={!online || online.ready} busy={tableBusy} error={tableError}
          onMove={moveAtTable} onSit={sitAtTable} onResign={resignAtTable} onReset={resetLocalTable}/>
          : <><p role="status">{tableError || (online?.ready ? '正在打开桌面…' : '正在重新连接…')}</p>
            {tableError && tableId && <button disabled={!online?.ready || tableBusy}
              onClick={() => tableId && void tableCommand({ kind: 'visit', id: tableId, mode: 'watch' })}>重新查看</button>}</>;
        break;
      }
      case 'menu': body = <><p>{account ? `联机 · ${account.nickname} · ${online?.ready ? '已连接' : '重连中'}` : '单机试玩 · 进度保存在此浏览器'}</p>
        <details><summary>操作说明</summary><Help/></details>
        <div class="start-actions"><button disabled={leaving} onClick={() => void leave(false)}>返回标题</button>
        {account && <><button onClick={() => { panel = 'emotes'; draw(); }}>赞助表情</button>
          <button disabled={leaving} onClick={() => void leave(true)}>退出登录</button></>}</div></>; break;
      case 'show': {
        const card = fish.card;
        if (card) body = <p>🐟 {card.name} · {card.weightG / 1000} kg · {card.lengthCm} cm · {F.qualityNames[card.quality]}
          {' '}{card.newRecord && '新纪录！'} {card.perfect && 'PERFECT!'} 经验 +{card.xp}
          {' '}{card.treasure && `宝箱：${({ gold: '金币', worm: '蚯蚓', 'shell-ornament': '贝壳挂饰' })[card.treasure.item]} ×${card.treasure.quantity}`}</p>;
        break;
      }
    }
    const targets = fish.phase === 'idle' ? n.targets.map(target => {
      const spot = tableSpot(target.id);
      if (!spot) return target;
      const summary = tableSummaries.get(spot.id);
      const status = summary ? tableStatus(spot, summary)
        : spot.game === 'uno' ? online ? '未开放' : '联机玩法' : '';
      return status ? { ...target, label: `${spot.name} · ${status}` } : target;
    }) : [];
    if (!targets.some(t => t.id === manual)) manual = undefined;
    selected = manual ?? targets.reduce<(typeof targets)[number] | undefined>((best, t) => !best || t.distance < best.distance ? t : best, undefined)?.id;
    const rodHint = inHand?.kind === 'rod' ? '' : p.equipped.rod ? '选择鱼竿快捷槽才能抛竿' :
      Object.keys(F.rods).some(id => p.items[id as P.Item]) ? '打开背包装备鱼竿' : '先到广场西侧商店购买竹竿';
    const castLabel = { idle: n.fish && inHand?.kind === 'rod' ? '按住钓鱼' : '', charge: '松开抛竿', wait: '等待咬钩',
      bite: '立即提竿', chase: '按住上升', settling: '正在结算', show: '' }[fish.phase];
    const status = online ? online.ready ? `联机 · ${account!.nickname}` : '联机 · 正在重连' : '单机试玩';
    const note = performance.now() < noticeUntil ? notice : '';
    world.setHeld(inHand && !tableId ? { kind: inHand.kind, sourceId: inHand.sourceId } : null);
    paintHUD(root, {
      hotbar: <Hotbar slots={slots} index={bar.selected} pick={changeBar}/>,
      place: zoneAt(pos.x, pos.z) + (n.fish ? ' · 水边' : ''), sky: `${periods[env.time]} · ${env.weather === 'rain' ? '雨' : '晴'}`,
      coins: p.coins, level: P.fishingLevel(p), targets, selected, castLabel,
      hint: online && !online.ready ? '连接已中断，正在尝试重新连接…' : note || fish.hint || rodHint,
      modal: !!panel, power: fish.power, meter: fish.meter, session: status, online: !!online,
    }, action, panel ? {
      title: (panel === 'table' && tableSpot(tableId)?.name) || titles[panel],
      body: <>{body}{panel !== 'table' && note && <p role="status" class="game-notice">{note}</p>}</>,
      close, blur: panel === 'table', closeLabel: panel === 'table' ? tableId === 'uno-01' ? '离开牌桌' : '离开棋桌' : undefined,
      closeDisabled: panel === 'table' && tableBusy,
    } : undefined);
  }
  try {
    await online?.start();
    if (stopped) throw new Error('无法进入小镇，请重试');
    draw();
    controls = bindInput(view, root.querySelector('#stick')!, root.querySelector('#cast')!, {
      enabled: () => !panel && !stopped && !document.hidden && !portrait.matches && (!online || online.ready),
      fishing: () => phase() !== 'idle',
      action, selectSlot: changeBar, cycleSlot: step => changeBar((bar.selected + step + 9) % 9),
      hold(on) {
        if (on && phase() === 'idle' && held()?.kind !== 'rod') { notify('选择鱼竿快捷槽才能抛竿'); return; }
        if (offline) offline.press(on, world.nearby().fish); else online?.fishPress(on);
      },
      cancel: () => { if (phase() !== 'idle' && phase() !== 'show') cancelFish(); },
      look: (dx, dy) => world.look(dx, dy), zoom: d => world.zoomBy(d),
    });
    started = true;
  } catch (error) { dispose(); throw error; }

  let last = performance.now(), acc = 0, lastUI = 0, lastMove = 0;
  function reset() {
    controls?.reset(); world.setMove(0, 0); jumpPending = false;
    if (phase() !== 'show' && phase() !== 'idle') cancelFish();
    acc = 0; last = performance.now();
  }
  function visibility() { online?.presence(!document.hidden); reset(); }
  const { signal } = events;
  document.addEventListener('visibilitychange', visibility, { signal });
  window.addEventListener('blur', reset, { signal });
  portrait.addEventListener('change', reset, { signal });
  function tick(t: number) {
    if (stopped) return;
    frame = requestAnimationFrame(tick);
    const dt = Math.max(0, Math.min(150, t - last)); last = t;
    const active = !document.hidden && !portrait.matches && !panel && (!online || online.ready);
    const m = controls!.sample();
    const moving = active && phase() === 'idle';
    if ((moving && (m.x || m.y || jumpPending)) || t > emoteUntil) emote = 'idle';
    world.setMove(moving ? m.x : 0, moving ? m.y : 0, m.run);
    if (online && t - lastMove >= 1000 / MOVE_HZ - 1) {
      online.update(world.motionInput(moving ? m.x : 0, moving ? m.y : 0, m.run, moving && jumpPending));
      jumpPending = false; lastMove = t;
    }
    if (offline && active) {
      acc += dt;
      while (acc >= 1000 / F.FISHING_HZ) { offline.step(); acc -= 1000 / F.FISHING_HZ; }
    }
    const fish = fishingView();
    if (fish.phase === 'show' && panel !== 'show') { panel = 'show'; controls!.reset(); }
    else if (fish.phase !== 'show' && panel === 'show') panel = '';
    const avatar: Record<FishingView['phase'], AvatarAction> = {
      idle: emote, charge: 'cast', wait: 'wait', bite: 'wait', chase: 'reel', settling: 'reel', show: 'show',
    };
    world.setFishingCue(fish.castPower ?? 0, fish.phase === 'bite', !!fish.tug, fish.card?.lengthCm ?? 30);
    world.setAction(localTable || tableVisit?.mode === 'sit' ? 'sit' : avatar[fish.phase]);
    if (t - lastUI >= 32) { draw(); lastUI = t; }
  }
  frame = requestAnimationFrame(tick);
}
