import { Client, type Room, type SeatReservation } from '@colyseus/sdk';
import type { TableCommand, TableReply, TableSummary, TableVisit } from '@lake/shared/gomoku';
import { KICK_REPLACED, KICK_SIGNED_OUT, ONLINE_PATH } from '@lake/shared/online';
import { KICK_BANNED, KICK_BY_ADMIN } from '@lake/shared/town';
import type { ChatInput, ChatLine, EmoteSignal, PublicFund, PublicThanks, TownReply } from '@lake/shared/town';
import type { Account, Appearance, FishingView, ProgressCommand, ProgressReply, ProgressUpdate, RemotePlayer, Welcome, WorldFrame } from '@lake/shared/online';
import type { MoveInput } from '@lake/shared/world';

class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${ONLINE_PATH}/api/${path}`, {
      method, cache: 'no-store', credentials: 'same-origin', signal: AbortSignal.timeout(8000),
      ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    });
  } catch { throw new ApiError(503, '连不上湖畔服务器，请检查网络后再试'); }
  if (response.status === 204) return undefined as T;
  const json = await response.json().catch(() => null);
  if (!response.ok || !json) throw new ApiError(response.status, json?.error ?? '联机服务暂不可用，请稍后再试');
  return json as T;
}
export async function findAccount() {
  try { return (await api<{ account: Account }>('account/session')).account; }
  catch (error) {
    if (error instanceof ApiError && error.status === 401) return null;
    throw error;
  }
}
export async function authenticate(mode: 'login' | 'register', nickname: string, password: string, appearance: Appearance) {
  return (await api<{ account: Account }>(`account/${mode}`, 'POST', mode === 'register' ? { nickname, password, appearance } : { nickname, password })).account;
}
export const logout = () => api<void>('account/logout', 'POST');
export const readFund = () => api<PublicFund>('town/fund');
export const readThanks = () => api<{ entries: PublicThanks[] }>('town/thanks');
const terminalReasons = new Map([
  [KICK_REPLACED, '此账号已在其他窗口进入游戏'],
  [KICK_SIGNED_OUT, '登录已失效，请重新登录'],
  [KICK_BANNED, '此账号已被封禁'],
  [KICK_BY_ADMIN, '服主已断开你的联机连接'],
]);

interface Hooks {
  welcome(state: Welcome): void;
  frame(frame: WorldFrame, peers: readonly RemotePlayer[]): void;
  progress(update: ProgressUpdate): void;
  fishing(view: FishingView): void;
  chat(line: ChatLine): void;
  townEmote(signal: EmoteSignal): void;
  tableSummary(summary: TableSummary): void;
  tableVisit(visit: TableVisit): void;
  disconnected(): void;
  ended(reason: string): void;
}

export class OnlineGame {
  private sdk = new Client(`${location.origin}${ONLINE_PATH}`);
  private room?: Room;
  private active?: Room;
  private peers = new Map<string, RemotePlayer>();
  private readonly accountId: string;
  private hooks: Hooks;
  private closed = false;
  private connecting = false;
  private retry?: number;
  private retries = 0;
  private visible = !document.hidden;
  private lastFrame = performance.now();
  private clockOffset = 0;
  private commandInFlight = false;

  constructor(accountId: string, hooks: Hooks) {
    this.accountId = accountId;
    this.hooks = hooks;
  }
  get ready() { return !!this.active; }
  get busy() { return this.commandInFlight; }
  now() { return Date.now() + this.clockOffset; }

  async start() { await this.connect(); }

  private async connect() {
    this.connecting = true;
    let room: Room | undefined;
    try {
      const seat = await api<SeatReservation>('world/join', 'POST', { accountId: this.accountId });
      if (this.closed) return;
      room = await this.sdk.consumeSeatReservation(seat);
      room.reconnection.enabled = false; // Rejoin via the cookie, never replay buffered inputs.
      if (this.closed) { void room.leave(); return; }
      this.room = room;
      this.peers.clear();
      room.onLeave(code => {
        if (this.room !== room || this.closed) return;
        this.room = this.active = undefined;
        this.peers.clear();
        const reason = terminalReasons.get(code);
        if (reason) {
          this.closed = true;
          this.hooks.ended(reason);
        } else if (!this.connecting) {
          this.hooks.disconnected();
          this.schedule();
        }
      });
      room.onMessage<WorldFrame>('world:frame', frame => {
        if (this.room !== room) return;
        this.lastFrame = performance.now();
        for (const id of frame.left) this.peers.delete(id);
        for (const peer of frame.changed) this.peers.set(peer.id, peer);
        if (this.active === room) this.hooks.frame(frame, [...this.peers.values()]);
      });
      room.onMessage<ProgressUpdate>('progress:update', update => { if (this.active === room) this.hooks.progress(update); });
      room.onMessage<FishingView>('fish:view', view => { if (this.active === room) this.hooks.fishing(view); });
      room.onMessage<ChatLine>('chat:line', line => { if (this.active === room) this.hooks.chat(line); });
      room.onMessage<EmoteSignal>('town:emote', signal => { if (this.active === room) this.hooks.townEmote(signal); });
      room.onMessage<TableSummary>('table:summary', summary => { if (this.active === room) this.hooks.tableSummary(summary); });
      room.onMessage<TableVisit>('table:view', visit => { if (this.active === room) this.hooks.tableVisit(visit); });
      const state = await room.request<undefined, Welcome>('hello', undefined, { timeout: 8000 });
      if (this.room !== room || !state) throw new Error('联机存档暂未就绪');
      this.lastFrame = performance.now();
      this.retries = 0;
      this.clockOffset = state.serverTime - Date.now();
      this.active = room;
      this.hooks.welcome(state);
      room.send('presence', this.visible);
    } catch (error) {
      if (this.room === room) this.room = this.active = undefined;
      // A failed handshake is not a voluntary exit from a reserved chess seat.
      if (room) void room.leave(this.closed);
      throw error;
    } finally { this.connecting = false; }
  }

  private schedule() {
    if (this.closed || !this.visible || this.retry !== undefined) return;
    const delay = Math.min(8000, 1000 * 2 ** this.retries++);
    this.retry = window.setTimeout(() => {
      this.retry = undefined;
      if (this.closed || !this.visible || this.connecting || this.ready) return;
      void this.connect().catch(error => {
        if (this.closed) return;
        if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
          this.closed = true;
          this.hooks.ended(error.message);
        } else this.schedule();
      });
    }, delay);
  }

  presence(visible: boolean) {
    if (this.closed || this.visible === visible) return;
    this.visible = visible;
    this.lastFrame = performance.now();
    if (this.active) this.active.send('presence', visible);
    else if (visible) this.schedule();
  }

  private interrupt(room: Room) {
    if (this.active !== room) return;
    this.room = this.active = undefined;
    this.peers.clear();
    void room.leave(false);
    this.hooks.disconnected();
    this.schedule();
  }

  update(move: MoveInput) {
    const room = this.active;
    if (!room || !this.visible) return;
    if (performance.now() - this.lastFrame > 5000) {
      this.interrupt(room);
      return;
    }
    room.send('move', move);
  }
  emote(kind: 'idle' | 'sit' | 'wave') { this.active?.send('emote', kind); }
  fishPress(held: boolean) { this.active?.send('fish:press', held); }
  fishCancel() { this.active?.send('fish:cancel'); }
  postChat(input: ChatInput) { return this.social('chat:post', input); }
  sendTownEmote(id: string) { return this.social('town:emote', id); }

  private async social(type: 'chat:post' | 'town:emote', input: ChatInput | string): Promise<TownReply> {
    const room = this.active;
    if (!room || !this.visible) return { error: '联机尚未就绪' };
    try { return await room.request<ChatInput | string, TownReply>(type, input, { timeout: 8000 }); }
    catch { return { error: '未收到发送确认' }; }
  }

  async table(command: TableCommand): Promise<TableReply> {
    const room = this.active;
    if (!room || !this.visible) return { error: '联机尚未就绪' };
    try {
      const reply = await room.request<TableCommand, TableReply>('table:command', command, { timeout: 5000 });
      return this.active === room ? reply : { error: '已断线，请以重连后的棋桌为准' };
    } catch {
      // The move, seat, or exit may have been accepted. Rejoin rather than replaying it.
      this.interrupt(room);
      return { error: '未收到棋桌确认，请以重连后的棋桌为准' };
    }
  }

  async progress(command: ProgressCommand): Promise<ProgressReply> {
    const room = this.active;
    if (!room) return { error: '正在重新连接…' };
    if (this.commandInFlight) return { error: '正在确认上一项操作' };
    this.commandInFlight = true;
    try {
      const result = await room.request<ProgressCommand, ProgressReply>('progress', command, { timeout: 10_000 });
      if (this.active !== room) return { error: '已断线，重连后会读取最新存档' };
      if (result.update) this.hooks.progress(result.update);
      return result;
    } catch {
      // The write may have committed even if the response was not received.
      this.interrupt(room);
      return { error: '操作结果未收到，重连后将以服务器存档为准' };
    } finally { this.commandInFlight = false; }
  }

  dispose() {
    this.closed = true;
    if (this.retry !== undefined) clearTimeout(this.retry);
    const room = this.room;
    this.room = this.active = undefined;
    this.peers.clear();
    if (room) void room.leave();
  }
}
