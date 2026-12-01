import { randomUUID } from 'node:crypto';
import { ClientState, CloseCode, Room, type AuthContext, type Client } from '@colyseus/core';
import { day } from '@lake/shared/clock';
import { TABLE_REACH, tableSpot } from '@lake/shared/gomoku';
import type { TableId, TableReply, TableSummary } from '@lake/shared/gomoku';
import { CHAT_HISTORY_LIMIT, CHAT_LIMIT, CHAT_RADIUS, KICK_BANNED, KICK_BY_ADMIN, sponsorEmote } from '@lake/shared/town';
import type { ChatChannel, ChatLine, EmoteSignal, Restrictions, SponsorshipInput, TownReply } from '@lake/shared/town';
import * as F from '@lake/shared/fishing';
import * as P from '@lake/shared/progress';
import { AOI_RADIUS, AWAY_MS, FADE_MS, KICK_REPLACED, KICK_SIGNED_OUT, MAX_PEERS, MOVE_HZ } from '@lake/shared/online';
import type { Account, AvatarAction, FishingPhase, Pose, ProgressReply, RemotePlayer, Welcome, WorldFrame } from '@lake/shared/online';
import { CHUNK, advanceMotion, castTarget, createMotion, fishable, tableDistance, tableSeatPose, type Motion, type MoveInput } from '@lake/shared/world';
import { FishingTurn, type FinishedTurn } from './fishing-turn.ts';
import { applyProgress, cleanBar, finite, object, selectedItem } from './game-progress.ts';
import type { AccountSession, PostgresStore, ProgressChange } from './store.ts';
import type { TableRoom } from './table-room.ts';
import { restricted } from './town-store.ts';

const stepMs = 1000 / MOVE_HZ;
const inputTimeout = 300, fishingHeartbeatTimeout = 1200;
const stop: MoveInput = { x: 0, z: 0, run: false, jump: false };
const turnInFlight = (phase: FishingPhase) => phase !== 'idle' && phase !== 'show' && phase !== 'settling';
const maxConnections = 120;
const cell = (x: number, z: number) => `${x}:${z}`;
const poseOf = ({ x, y, z, yaw }: Pose): Pose => ({ x, y, z, yaw });
const rounded = (n: number) => Math.round(n * 100) / 100;
const samePose = (a: Pose, b: Pose) => a.x === b.x && a.y === b.y && a.z === b.z && a.yaw === b.yaw;
const samePeer = (a: RemotePlayer, b: RemotePlayer) => a.action === b.action && a.away === b.away &&
  a.moving === b.moving && a.fishCm === b.fishCm && samePose(a.pose, b.pose);

type WorldClient = Client<{ auth: { key: string } }>;
interface Player {
  account: Account;
  session?: AccountSession;
  client?: WorldClient;
  ready: boolean;
  visible: boolean;
  lastActive: number;
  departure?: number;
  lastInput: number;
  lastCommand: number;
  lastTableCommand: number;
  input: MoveInput;
  motion: Motion;
  progress: P.Progress;
  sponsorMonths: string[];
  lastChat: Record<ChatChannel, number>;
  lastGreeting: number;
  emote: 'idle' | 'sit' | 'wave';
  waveUntil: number;
  fishing: FishingTurn;
  lastFishView: string;
  table?: TableId;
  seen: Map<string, RemotePlayer>;
  lastSaved: Pose;
  positionWrite: Promise<void>;
  nextPositionSave: number;
}

export class WorldRoom extends Room {
  autoDispose = false;
  maxClients = maxConnections;
  maxMessagesPerSecond = 100;
  seatReservationTimeout = 8;
  private store!: PostgresStore;
  private players = new Map<string, Player>();
  private sessions = new Map<string, Player>();
  private loading = new Map<string, Promise<Player>>();
  private revoked = new Map<string, number>();
  private nextMovement = 0;
  private nextFishingView = 0;
  private nextCleanup = 0;
  private restrictions = new Map<string, Restrictions>();
  private blockedWords: string[] = [];
  private chatSettingsLoad = 0;
  private worldChat: ChatLine[] = [];
  private chatWrite: Promise<void> = Promise.resolve();
  private chatPending = 0;
  private mutations = new Map<string, Promise<void>>(); // One snapshot writer per account.
  private eventWrites = new Set<Promise<void>>();
  private tables!: ReadonlyMap<TableId, TableRoom>;
  private tableSummaries = new Map<TableId, TableSummary>();

  async onCreate({ store, tables }: { store: PostgresStore; tables: ReadonlyMap<TableId, TableRoom> }) {
    this.store = store;
    this.tables = tables;
    for (const [id, table] of tables) {
      this.tableSummaries.set(id, table.summary());
      table.changed = () => this.tableChanged(table);
    }
    [this.restrictions, this.worldChat] = await Promise.all([
      store.town.activeRestrictions(), store.town.worldHistory(), this.refreshChatSettings(),
    ]);
    this.onMessage('hello', async (client): Promise<Welcome | undefined> => {
      const p = this.player(client);
      if (!p || p.ready) return;
      while (this.mutations.has(p.account.id)) await this.mutations.get(p.account.id);
      if (this.player(client) !== p || p.ready) return;
      const table = p.table ? this.tables.get(p.table) : undefined;
      table?.resume(p.account.id);
      const visit = table?.visit(p.account.id);
      // A player who disconnected during a match may return to its result if it is still on the table.
      const tableVisit = visit && (visit.mode === 'sit' || (visit.view.result &&
        visit.view.seats.some(seat => seat?.id === p.account.id))) ? visit : undefined;
      if (!tableVisit) p.table = undefined;
      p.ready = true;
      p.lastInput = performance.now();
      return {
        pose: poseOf(p.motion), progress: p.progress, serverTime: Date.now(),
        chatHistory: this.worldChat, sponsorMonths: p.sponsorMonths,
        tables: [...this.tableSummaries.values()], tableVisit,
      };
    });
    this.onMessage('move', (client, input: unknown) => {
      const p = this.player(client);
      if (!p?.ready || !p.visible || !object(input) || !finite(input.x) || !finite(input.z)) return;
      const x = Math.max(-1, Math.min(1, input.x)), z = Math.max(-1, Math.min(1, input.z));
      const scale = Math.max(1, Math.hypot(x, z)), now = performance.now();
      // A late frame can resume input, but cannot revive a turn interrupted by a gap.
      this.checkFishingHeartbeat(p, now);
      p.lastInput = now;
      if (p.table || p.fishing.phase !== 'idle') return;
      p.input = { x: x / scale, z: z / scale, run: input.run === true, jump: p.input.jump || input.jump === true };
      if (x || z || p.input.jump) p.lastActive = now;
    });
    this.onMessage('presence', (client, active: unknown) => {
      const p = this.player(client);
      if (!p?.ready || typeof active !== 'boolean' || p.visible === active) return;
      const now = performance.now();
      p.visible = active;
      if (active) p.lastActive = p.lastInput = now;
      else {
        this.pause(p);
        this.fishingView(p, now);
      }
    });
    this.onMessage('emote', (client, emote: unknown) => {
      const p = this.player(client);
      if (!p?.ready || !p.visible || p.table || p.fishing.phase !== 'idle' || (emote !== 'idle' && emote !== 'sit' && emote !== 'wave')) return;
      p.emote = emote;
      p.lastActive = performance.now();
      p.waveUntil = p.lastActive + 1400;
      if (emote === 'wave' && this.eventWrites.size < 64 && p.lastActive - p.lastGreeting >= 3000) {
        p.lastGreeting = p.lastActive;
        const writing = this.store.recordEvent(p.account.id, 'wave').catch(() => console.error('挥手事件写入失败'));
        this.eventWrites.add(writing);
        void writing.then(() => this.eventWrites.delete(writing));
      }
    });
    this.onMessage('chat:post', (client, input: unknown) => this.postChat(this.player(client), input));
    this.onMessage('town:emote', (client, id: unknown): TownReply => {
      const p = this.player(client);
      if (!p?.ready || !p.visible) return { error: '联机尚未就绪' };
      const emote = typeof id === 'string' && sponsorEmote(id);
      if (!emote || !p.sponsorMonths.includes(emote.month)) return { error: '尚未解锁这个表情' };
      if (restricted(this.restrictions.get(p.account.id)?.muteUntil ?? null)) return { error: '你已被禁言，暂不能发送表情' };
      const now = performance.now();
      if (now - p.lastChat.nearby < 1000) return { error: '请稍后再发送' };
      p.lastChat.nearby = p.lastActive = now;
      this.broadcastSocial(p, 'town:emote', { id: emote.id, senderId: p.account.id, at: Date.now() }, true);
      return {};
    });
    this.onMessage('table:command', (client, input: unknown) => this.tableCommand(this.player(client), input));
    this.onMessage('progress', (client, input: unknown) => this.progress(this.player(client), input));
    this.onMessage('fish:press', (client, held: unknown) => this.fishPress(this.player(client), held));
    this.onMessage('fish:cancel', client => {
      const p = this.player(client);
      if (!p?.ready || !p.visible || p.fishing.phase === 'idle' || p.fishing.phase === 'settling') return;
      p.fishing.reset(p.fishing.phase === 'show' ? '' : '这一竿已取消，鱼饵未消耗');
      this.fishingView(p, performance.now());
    });
    this.setSimulationInterval(() => this.tick(performance.now()), 1000 / F.FISHING_HZ);
  }

  async onAuth(client: WorldClient, _options: unknown, ctx: AuthContext) {
    const session = await this.store.session(ctx.headers.get('cookie') ?? undefined);
    // Seat reservations are tied to the credential that requested them.
    return session && client.auth?.key === session.key && !this.revoked.has(session.key) && !this.isBanned(session.account.id) ? session : false;
  }

  async onJoin(client: WorldClient, _options: unknown, session: AccountSession) {
    const id = session.account.id;
    while (this.mutations.has(id)) await this.mutations.get(id);
    let p = this.players.get(id);
    if (!p) {
      let loading = this.loading.get(id);
      if (!loading) {
        loading = this.load(session.account).finally(() => this.loading.delete(id));
        this.loading.set(id, loading);
      }
      p = await loading;
    }
    if (client.state === ClientState.LEAVING) throw new Error('连接已断开');
    if (this.revoked.has(session.key) || session.expiresAt <= Date.now()) throw new Error('登录已失效');
    if (this.isBanned(id)) throw new Error('此账号已被封禁');
    if (p.client) {
      const replaced = p.client;
      this.detach(p);
      replaced.leave(KICK_REPLACED, 'another connection');
    }
    this.pause(p);
    Object.assign(p, {
      session, client, ready: false, visible: true, lastActive: performance.now(), departure: undefined,
      lastFishView: '', seen: new Map<string, RemotePlayer>(),
    });
    this.sessions.set(client.sessionId, p);
  }

  onLeave(client: WorldClient, code?: number) {
    const p = this.sessions.get(client.sessionId);
    if (p?.client === client) this.detach(p, code === CloseCode.CONSENTED);
  }

  async onDispose() {
    for (const table of this.tables.values()) table.changed = undefined;
    await Promise.allSettled([
      this.chatWrite, ...this.mutations.values(), ...this.eventWrites,
      ...[...this.players.values()].map(p => {
        this.persistPosition(p);
        return p.positionWrite;
      }),
    ]);
  }

  revoke(key: string) {
    this.revoked.set(key, performance.now() + 30_000);
    for (const p of this.players.values()) if (p.session?.key === key) this.kick(p);
  }

  isBanned(id: string): boolean { return restricted(this.restrictions.get(id)?.banUntil ?? null); }
  isOnline(id: string): boolean { return !!this.players.get(id)?.ready; }

  setRestrictions(id: string, value: Restrictions) {
    if (value.banUntil === null && value.muteUntil === null) this.restrictions.delete(id);
    else this.restrictions.set(id, value);
    const p = this.players.get(id);
    if (p && this.isBanned(id)) {
      if (p.client) this.kick(p, KICK_BANNED, 'account banned');
      else this.departTable(p, true);
    }
  }

  kickPlayer(id: string): boolean {
    const p = this.players.get(id);
    if (!p?.client) return false;
    this.kick(p, KICK_BY_ADMIN, 'removed by server owner');
    return true;
  }

  async refreshChatSettings() {
    const stamp = ++this.chatSettingsLoad;
    const { blockedWords } = await this.store.town.settings();
    if (stamp === this.chatSettingsLoad) this.blockedWords = blockedWords.map(word => this.normalizeChat(word));
  }

  private mutate<T>(id: string, work: () => Promise<T>): Promise<T> {
    // Acquire the queue slot synchronously; take snapshots only when the writer runs.
    const result = (this.mutations.get(id) ?? Promise.resolve()).then(work);
    const barrier = result.then(() => {}, () => {});
    this.mutations.set(id, barrier);
    void barrier.then(() => { if (this.mutations.get(id) === barrier) this.mutations.delete(id); });
    return result;
  }

  async recordSponsorship(input: SponsorshipInput) {
    const id = input.accountId;
    return this.mutate(id, async () => {
      await this.loading.get(id)?.catch(() => {});
      const { receipt, balance } = await this.store.town.recordSponsorship(input);
      const p = this.players.get(id);
      if (p && balance !== undefined) {
        p.progress = { ...p.progress, coins: balance };
        p.sponsorMonths = [...new Set([...p.sponsorMonths, receipt.month])].sort().reverse();
        if (p.ready) p.client?.send('progress:update', {
          progress: p.progress, sponsorMonths: p.sponsorMonths, notice: `小镇基金：收到 ${receipt.grantedGold} 金币与当月表情`,
        });
      }
      return receipt;
    });
  }

  private async load(account: Account): Promise<Player> {
    const [{ progress, pose }, sponsorMonths] = await Promise.all([
      this.store.loadPlayer(account.id), this.store.town.sponsorMonths(account.id),
    ]);
    cleanBar(progress);
    const now = performance.now();
    const p: Player = {
      account, ready: false, visible: false, lastActive: now, departure: now - FADE_MS,
      input: stop, lastInput: -Infinity, lastCommand: -Infinity, lastTableCommand: -Infinity, motion: createMotion(pose),
      progress, sponsorMonths, lastChat: { nearby: -Infinity, world: -Infinity }, lastGreeting: -Infinity,
      emote: 'idle', waveUntil: 0, fishing: new FishingTurn(), lastFishView: '', seen: new Map(),
      lastSaved: pose, positionWrite: Promise.resolve(), nextPositionSave: 0,
    };
    this.players.set(account.id, p);
    return p;
  }

  private player(client: WorldClient): Player | undefined {
    const p = this.sessions.get(client.sessionId);
    if (p?.client !== client) return;
    if (!p.session || p.session.expiresAt <= Date.now()) { this.kick(p); return; }
    return p;
  }

  private pause(p: Player) {
    p.input = stop;
    p.lastInput = -Infinity;
    p.emote = 'idle';
    if (p.fishing.phase !== 'settling') {
      p.fishing.reset(turnInFlight(p.fishing.phase) ? '这一竿已取消，鱼饵未消耗' : '');
    }
  }

  private checkFishingHeartbeat(p: Player, now: number) {
    if (!turnInFlight(p.fishing.phase) || now - p.lastInput < fishingHeartbeatTimeout) return;
    this.pause(p);
    this.fishingView(p, now);
  }

  private detach(p: Player, voluntary = false) {
    if (p.client) this.sessions.delete(p.client.sessionId);
    // Another drop before hello must not evict the player while a chess seat is reserved.
    const fade = !voluntary && (p.ready || p.table !== undefined);
    p.departure = performance.now() - (fade ? 0 : FADE_MS);
    p.client = p.session = undefined;
    p.ready = p.visible = false;
    p.seen.clear();
    this.pause(p);
    this.departTable(p, voluntary);
    this.persistPosition(p);
  }

  private departTable(p: Player, forfeits: boolean) {
    if (!p.table) return;
    const table = this.tables.get(p.table);
    if (!table?.depart(p.account.id, forfeits)) p.table = undefined;
  }

  private kick(p: Player, code = KICK_SIGNED_OUT, reason = 'session ended') {
    const client = p.client;
    this.detach(p, true);
    client?.leave(code, reason);
  }

  private normalizeChat(text: string) { return text.normalize('NFKC').toLowerCase().replace(/\p{Cf}/gu, ''); }

  private broadcastSocial(sender: Player, type: 'chat:line' | 'town:emote', value: ChatLine | EmoteSignal, nearby: boolean) {
    for (const p of this.players.values()) {
      if (!p.ready || !p.client || (nearby && (!p.visible ||
        (p.motion.x - sender.motion.x) ** 2 + (p.motion.z - sender.motion.z) ** 2 > CHAT_RADIUS ** 2))) continue;
      p.client.send(type, value);
    }
  }

  private async postChat(p: Player | undefined, input: unknown): Promise<TownReply> {
    if (!p?.ready || !p.visible) return { error: '联机尚未就绪' };
    if (!object(input) || (input.channel !== 'nearby' && input.channel !== 'world') || typeof input.text !== 'string')
      return { error: '聊天内容无效' };
    const { channel } = input, text = input.text.trim().normalize('NFC');
    if (!text || [...text].length > CHAT_LIMIT || /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(text))
      return { error: '请输入 1～100 字的单行消息' };
    const id = p.account.id, now = performance.now();
    if (restricted(this.restrictions.get(id)?.muteUntil ?? null)) return { error: '你已被禁言，暂不能发言' };
    if (now - p.lastChat[channel] < (channel === 'world' ? 3000 : 1000)) return { error: '发言太快，请稍后再试' };
    const normalized = this.normalizeChat(text);
    if (!normalized.trim() || this.blockedWords.some(word => word && normalized.includes(word))) return { error: '这条消息含有屏蔽词或不可见内容' };
    p.lastChat[channel] = p.lastActive = now;
    if (channel === 'nearby') {
      this.broadcastSocial(p, 'chat:line', { channel, text, senderId: id, nickname: p.account.nickname, id: randomUUID(), at: Date.now() }, true);
      return {};
    }
    if (this.chatPending >= 32) return { error: '全服消息较多，请稍后重试' };
    this.chatPending++;
    const write = this.chatWrite.then(async (): Promise<TownReply> => {
      if (restricted(this.restrictions.get(id)?.muteUntil ?? null) || this.isBanned(id)) return { error: '账号当前不能发言' };
      const line = await this.store.town.saveWorldChat(p.account, text);
      this.worldChat = [...this.worldChat, line].slice(-CHAT_HISTORY_LIMIT);
      this.broadcastSocial(p, 'chat:line', line, false);
      return {};
    });
    this.chatWrite = write.then(() => {}, () => {});
    try { return await write; }
    catch { return { error: '全服消息未收到确认' }; }
    finally { this.chatPending--; }
  }

  private persistPosition(p: Player) {
    const pose = poseOf(p.motion);
    if (samePose(pose, p.lastSaved)) return;
    p.lastSaved = pose;
    p.positionWrite = p.positionWrite.then(() => this.store.savePosition(p.account.id, pose)).catch((error: unknown) => {
      if (p.lastSaved === pose) p.lastSaved = { ...pose, yaw: Infinity }; // retry the latest pose
      console.error('玩家位置保存失败', error);
    });
  }

  private tableChanged(table: TableRoom) {
    const summary = table.summary();
    const previous = this.tableSummaries.get(summary.id);
    const changed = !previous || previous.phase !== summary.phase || previous.seated !== summary.seated;
    if (changed) this.tableSummaries.set(summary.id, summary);
    for (const p of this.players.values()) {
      if (!p.ready || !p.client) continue;
      if (changed) p.client.send('table:summary', summary);
      if (p.table === summary.id) p.client.send('table:view', table.visit(p.account.id));
    }
  }

  private tableCommand(p: Player | undefined, input: unknown): TableReply {
    if (!p?.ready || !p.visible) return { error: '联机尚未就绪' };
    if (!object(input)) return { error: '棋桌操作无效' };
    const now = performance.now(), account = p.account;
    if (now - p.lastTableCommand < 75) return { error: '请稍等再操作' };
    p.lastTableCommand = now;
    const current = p.table ? this.tables.get(p.table) : undefined;
    if (input.kind === 'visit') {
      const spot = tableSpot(input.id);
      const table = spot && this.tables.get(spot.id);
      if (!table || (input.mode !== 'watch' && input.mode !== 'sit')) return { error: '棋桌操作无效' };
      if (current && current !== table) return { error: '请先离开当前棋桌' };
      if (tableDistance(table.spot, p.motion) > TABLE_REACH) return { error: '请走近棋桌再操作' };
      if (p.motion.air) return { error: '请站稳后再打开棋桌' };
      if (p.fishing.phase !== 'idle' || this.mutations.has(account.id)) return { error: '请先结束当前操作' };
      if (input.mode === 'sit' && !table.seatOf(account.id)) {
        const reply = table.sit(account);
        if (reply.error) return reply;
      }
      p.table = table.spot.id;
      p.input = stop;
      p.emote = 'idle';
      p.lastActive = now;
      const seat = table.seatOf(account.id);
      if (seat) p.motion = createMotion(tableSeatPose(table.spot, seat));
      return { visit: table.visit(account.id) };
    }
    if (!current) return { error: '请先打开棋桌' };
    let reply: TableReply;
    switch (input.kind) {
      case 'leave':
        if (input.id !== current.spot.id) return { error: '已切换棋桌，请重试' };
        reply = current.leave(account.id);
        if (reply.error) return reply;
        p.table = undefined;
        p.lastActive = now;
        return {};
      case 'move': reply = current.move(account.id, input); break;
      case 'resign': reply = current.resign(account.id, input.matchId); break;
      default: return { error: '棋桌操作无效' };
    }
    if (!reply.error) p.lastActive = now;
    return { ...reply, visit: current.visit(account.id) };
  }

  private async progress(p: Player | undefined, input: unknown): Promise<ProgressReply> {
    if (!p?.ready || !p.visible) return { error: '联机尚未就绪' };
    if (p.table) return { error: '请先离开棋桌' };
    if (p.fishing.phase !== 'idle') return { error: '请先结束这一竿' };
    const now = performance.now();
    if (this.mutations.has(p.account.id) || now - p.lastCommand < 75) return { error: '请稍等再操作' };
    p.lastCommand = p.lastActive = now;
    return this.mutate(p.account.id, async () => {
      try {
        const result = applyProgress(p.progress, p.motion, input);
        if ('error' in result) return result;
        await this.commit(p, result.update.progress, result.change);
        return { update: result.update };
      } catch (error) {
        console.error('玩家进度保存失败', error);
        return { error: '存档写入失败，操作未确认' };
      }
    });
  }

  private async commit(p: Player, progress: P.Progress, change: ProgressChange) {
    await this.store.saveProgress(p.account.id, progress, change);
    p.progress = progress;
  }

  private fishPress(p: Player | undefined, held: unknown) {
    if (!p?.ready || !p.visible || p.table || typeof held !== 'boolean') return;
    if (p.fishing.phase === 'idle' && this.mutations.has(p.account.id)) return;
    const now = performance.now();
    if (now - p.lastInput >= fishingHeartbeatTimeout) {
      this.checkFishingHeartbeat(p, now);
      return;
    }
    p.lastActive = now;
    this.stepFishing(p, now);
    const { x, z, air } = p.motion;
    const canCast = !air && fishable(x, z) && selectedItem(p.progress) === `item:${p.progress.equipped.rod}`;
    const before = p.fishing.phase;
    p.fishing.press(held, p.progress, canCast, now);
    const phase = p.fishing.phase;
    if (phase === 'charge' && phase !== before) {
      const aim = castTarget(x, z, 0); // Cast power changes distance, not facing.
      p.motion.yaw = Math.atan2(aim.x - x, aim.z - z);
      p.input = stop;
      p.emote = 'idle';
    }
    if (phase !== before || phase === 'idle') this.fishingView(p, now);
  }

  private stepFishing(p: Player, now: number) {
    const finished = p.fishing.step(now);
    if (finished) {
      const client = p.client;
      void this.mutate(p.account.id, () => this.finishFishing(p, finished, client)).catch(error => {
        console.error('鱼获结算异常', error);
        p.fishing.settled(null, '鱼获未确认，请重试');
        this.fishingView(p, performance.now());
      });
    }
  }

  private async finishFishing(p: Player, { cast, result }: FinishedTurn, client: WorldClient | undefined) {
    const progress = structuredClone(p.progress);
    const records = Object.fromEntries(Object.entries(progress.journal).map(([id, r]) => [id, Math.round(r.maxKg * 1000)]));
    const card = result && F.settle(cast, result, records);
    // Consume only at a terminal outcome. An interrupted turn never touches the DB or the bait.
    const bait = P.consumeBait(progress);
    if (card) {
      P.recordCatch(progress, { fishId: card.fishId, kg: card.weightG / 1000, cm: card.lengthCm, quality: card.quality }, day(), card.xp);
      if (card.treasure) P.grantFishingTreasure(progress, card.treasure);
    }
    try {
      if (bait || card) {
        cleanBar(progress);
        await this.commit(p, progress, { reason: card?.treasure ? 'treasure' : 'fishing', ref: card?.fishId, event: card ? 'fish_caught' : undefined });
      }
      // A reconnect reads the saved result in hello, not as a new catch to display.
      const stillHere = p.ready && p.client === client;
      if ((bait || card) && stillHere) client?.send('progress:update', { progress });
      p.fishing.settled(stillHere && p.visible ? card : null, stillHere ? (card ? '收获入包' : '鱼跑了') : '');
    } catch (error) {
      console.error('鱼获结算写入失败', error);
      p.fishing.settled(null, p.client === client ? '鱼获存档失败，未确认收获' : '');
    }
    this.fishingView(p, performance.now());
  }

  private fishingView(p: Player, now: number) {
    if (!p.ready || !p.client) return;
    const view = p.fishing.view(now), key = JSON.stringify(view);
    if (key !== p.lastFishView) { p.lastFishView = key; p.client.send('fish:view', view); }
  }

  private tick(now: number) {
    const movement = now >= this.nextMovement, fishingView = now >= this.nextFishingView;
    if (movement) {
      // Never catch up with a burst of movement after the event loop stalls.
      this.nextMovement = now - this.nextMovement > stepMs * 2 ? now + stepMs : this.nextMovement + stepMs;
    }
    if (fishingView) this.nextFishingView = now + 50;
    for (const p of this.players.values()) {
      if (!p.client) continue;
      if (p.session && p.session.expiresAt <= Date.now()) { this.kick(p); continue; }
      if (!p.ready) continue;
      const phase = p.fishing.phase;
      this.checkFishingHeartbeat(p, now);
      if (p.visible && turnInFlight(p.fishing.phase)) this.stepFishing(p, now);
      if (fishingView || phase !== p.fishing.phase) this.fishingView(p, now);
      if (!movement) continue;
      const input = !p.table && p.visible && now - p.lastInput < inputTimeout && p.fishing.phase === 'idle' ? p.input : stop;
      if (input.x || input.z || input.jump || (p.emote === 'wave' && p.waveUntil < now)) p.emote = 'idle';
      advanceMotion(p.motion, input, stepMs / 1000);
      if (p.input.jump) p.input = { ...p.input, jump: false };
      if (p.nextPositionSave < now) { p.nextPositionSave = now + 5000; this.persistPosition(p); }
    }
    if (movement) this.sync(now);
    if (this.nextCleanup < now) {
      this.nextCleanup = now + 1000;
      for (const [id, p] of this.players) {
        if (!p.client && p.departure !== undefined && now - p.departure >= FADE_MS && !this.mutations.has(id)) {
          // Retain the player until its last position write completes; any rejoin reuses it.
          const pending = p.positionWrite;
          void pending.then(() => {
            if (!p.client && !this.mutations.has(id) && p.positionWrite === pending) this.players.delete(id);
          });
        }
      }
      for (const [id, value] of this.restrictions) if (!restricted(value.muteUntil) && !restricted(value.banUntil)) this.restrictions.delete(id);
      for (const [key, until] of this.revoked) if (until < now) this.revoked.delete(key);
    }
  }

  private sync(now: number) {
    const cells = new Map<string, RemotePlayer[]>();
    for (const p of this.players.values()) {
      if ((!p.ready && p.departure === undefined) || now - (p.departure ?? p.lastActive) >= FADE_MS) continue;
      const { x, y, z, yaw } = p.motion, key = cell(Math.floor(x / CHUNK), Math.floor(z / CHUNK));
      const { phase, card } = p.fishing.view(now);
      const seated = p.table && this.tables.get(p.table)?.seatOf(p.account.id);
      const action: AvatarAction = seated ? 'sit' : phase === 'charge' ? 'cast' : phase === 'wait' || phase === 'bite' ? 'wait' :
        phase === 'chase' || phase === 'settling' ? 'reel' : phase === 'show' ? 'show' : p.emote;
      const entry: RemotePlayer = {
        id: p.account.id, nickname: p.account.nickname, appearance: p.account.appearance,
        pose: { x: rounded(x), y: rounded(y), z: rounded(z), yaw: rounded(yaw) }, action,
        moving: p.ready && p.visible && now - p.lastInput < inputTimeout && phase === 'idle' && !!(p.input.x || p.input.z),
        away: now - p.lastActive >= AWAY_MS || (p.departure !== undefined && now - p.departure >= AWAY_MS),
        fishCm: card?.lengthCm,
      };
      const bucket = cells.get(key);
      if (bucket) bucket.push(entry); else cells.set(key, [entry]);
    }
    for (const p of this.players.values()) {
      if (!p.ready || !p.client || !p.visible) continue;
      const { x, z } = p.motion, candidates: { d2: number; peer: RemotePlayer }[] = [];
      for (let i = Math.floor((x - AOI_RADIUS) / CHUNK); i <= Math.floor((x + AOI_RADIUS) / CHUNK); i++) {
        for (let j = Math.floor((z - AOI_RADIUS) / CHUNK); j <= Math.floor((z + AOI_RADIUS) / CHUNK); j++) {
          for (const peer of cells.get(cell(i, j)) ?? []) {
            if (peer.id === p.account.id) continue;
            const d2 = (peer.pose.x - x) ** 2 + (peer.pose.z - z) ** 2;
            if (d2 <= AOI_RADIUS ** 2) candidates.push({ d2, peer });
          }
        }
      }
      const changed: RemotePlayer[] = [], seen = new Map<string, RemotePlayer>();
      for (const { peer } of candidates.sort((a, b) => a.d2 - b.d2).slice(0, MAX_PEERS)) {
        seen.set(peer.id, peer);
        const prev = p.seen.get(peer.id);
        if (!prev || !samePeer(prev, peer)) changed.push(peer);
      }
      const left = [...p.seen.keys()].filter(id => !seen.has(id));
      p.seen = seen;
      const frame: WorldFrame = { self: poseOf(p.motion), changed, left };
      p.client.send('world:frame', frame);
    }
  }
}
