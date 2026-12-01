import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { townDate, townMonth } from '@lake/shared/town';
import type { Restrictions } from '@lake/shared/town';
import { sameOrigin } from './accounts.ts';
import { object } from './game-progress.ts';
import { TownStoreError, type TownStore } from './town-store.ts';
import type { WorldRoom } from './world-room.ts';

const name = 'lake_admin_session';
const cookiePath = '/online/api/admin';
const sessionSeconds = 8 * 3600;
const digest = (text: string) => createHash('sha256').update(text).digest();
const uuid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const monthPattern = /^(20\d\d)-(0[1-9]|1[0-2])$/;
const text = (value: unknown, max: number) => typeof value === 'string' && [...value].length <= max && !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(value)
  ? value.trim().normalize('NFC') : undefined;
const integer = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
const cents = (value: unknown, min = 0): value is number => integer(value, min, 100_000_000);
const args = (request: FastifyRequest) => object(request.body) ? request.body : {};
const query = (request: FastifyRequest) => object(request.query) ? request.query : {};
const bad = (message: string): never => { throw new TownStoreError(400, message); };
function idOf(value: unknown): string {
  if (typeof value !== 'string' || !uuid.test(value)) return bad('玩家或记账编号无效');
  return value.toLowerCase();
}
function monthOf(value: unknown): string {
  if (typeof value !== 'string' || !monthPattern.test(value)) return bad('请选择有效月份');
  return value;
}
function dateOf(value: unknown): string {
  if (typeof value !== 'string' || !/^20\d\d-\d\d-\d\d$/.test(value) || value > townDate()) return bad('请选择有效的到账日期，不得晚于今天');
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) return bad('请选择有效的到账日期');
  return value;
}
function reasonOf(value: unknown): string {
  if (value === undefined) return '';
  return text(value, 160) ?? bad('原因或备注不能超过 160 字，也不能包含换行或控制字符');
}
function sessionKey(header: string | undefined): string | undefined {
  const entries = (header ?? '').split(';').map(part => part.trim()).filter(part => part.startsWith(`${name}=`));
  if (entries.length !== 1) return;
  const token = entries[0].slice(name.length + 1);
  if (token.length === 43 && /^[\w-]+$/.test(token)) return digest(token).toString('hex');
}
const respond = (reply: FastifyReply, status: number, error: string) => reply.code(status).send({ error });

export function adminRoutes(app: FastifyInstance, town: TownStore, world: WorldRoom, options: {
  password?: string; secureCookies: boolean; stopping: () => boolean;
}): void {
  const { password, secureCookies, stopping } = options;
  if (password && ([...password].length < 16 || Buffer.byteLength(password, 'utf8') > 512))
    throw new Error('ADMIN_PASSWORD 须至少 16 字符且不超过 512 字节；留空则关闭管理后台');
  const expected = password ? digest(password) : null;
  const sessions = new Map<string, number>();
  const attempts = new Map<string, { count: number; until: number }>();
  const moderation = new Map<string, Promise<Restrictions>>();
  const cookie = (token: string, maxAge: number) =>
    `${name}=${token}; Path=${cookiePath}; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secureCookies ? '; Secure' : ''}`;

  app.register(async api => {
    api.addHook('onRequest', async (request, reply) => {
      reply.header('cache-control', 'no-store');
      if (!sameOrigin(request, secureCookies)) return respond(reply, 403, '请从本站管理页面发起请求');
      if (stopping()) return respond(reply, 503, '服务器正在重启');
      if (!expected) return respond(reply, 503, '后台未启用，请在服务器设置 ADMIN_PASSWORD 后重启');
    });
    api.setErrorHandler((error, request, reply) => {
      if (error instanceof TownStoreError) return respond(reply, error.status, error.message);
      const status = object(error) ? error.statusCode : undefined;
      if (status === 400 || status === 413 || status === 415)
        return respond(reply, status, '请求格式不正确或内容过长');
      request.log.error('管理后台请求失败');
      return respond(reply, 500, '未收到操作确认，请刷新核对后再试');
    });
    const authenticate = {
      async onRequest(request: FastifyRequest, reply: FastifyReply) {
        const key = sessionKey(request.headers.cookie);
        if (!key || (sessions.get(key) ?? 0) <= Date.now()) {
          if (key) sessions.delete(key);
          return respond(reply, 401, '请先登录管理后台');
        }
      },
    };
    api.get('/session', authenticate, async () => ({ authenticated: true }));
    api.post('/login', async (request, reply) => {
      const { password: supplied } = args(request);
      if (typeof supplied !== 'string' || !supplied || Buffer.byteLength(supplied, 'utf8') > 512)
        return respond(reply, 400, '请输入后台口令');
      const now = Date.now();
      for (const [ip, limit] of attempts) if (limit.until <= now) attempts.delete(ip);
      const ip = request.ip, limit = attempts.get(ip) ?? { count: 0, until: now + 60_000 };
      if (limit.count >= 6 || (!attempts.has(ip) && attempts.size >= 512)) {
        return respond(reply.header('retry-after', String(Math.ceil((limit.until - now) / 1000))), 429, '尝试次数过多，请稍后重试');
      }
      if (!expected || !timingSafeEqual(digest(supplied), expected)) {
        limit.count++;
        attempts.set(ip, limit);
        return respond(reply, 401, '后台口令错误');
      }
      attempts.delete(ip);
      for (const [key, expiry] of sessions) if (expiry <= now) sessions.delete(key);
      const old = sessionKey(request.headers.cookie), token = randomBytes(32).toString('base64url');
      if (old) sessions.delete(old);
      if (sessions.size >= 32) sessions.delete(sessions.keys().next().value!);
      sessions.set(digest(token).toString('hex'), now + sessionSeconds * 1000);
      reply.header('set-cookie', cookie(token, sessionSeconds));
      return { authenticated: true };
    });
    api.post('/logout', async (request, reply) => {
      const key = sessionKey(request.headers.cookie);
      if (key) sessions.delete(key);
      return reply.header('set-cookie', cookie('', 0)).code(204).send();
    });

    api.get('/players', authenticate, async request => {
      const { q = '', after } = query(request);
      const result = await town.players(text(q, 20) ?? bad('昵称搜索不能超过 20 字'), after === undefined ? null : idOf(after));
      return { ...result, players: result.players.map(p => ({ ...p, online: world.isOnline(p.account.id) })) };
    });
    api.get<{ Params: { id: string } }>('/players/:id/history', authenticate, async request => town.history(idOf(request.params.id)));
    api.post<{ Params: { id: string } }>('/players/:id/restriction', authenticate, async request => {
      const id = idOf(request.params.id), { kind, minutes, reason } = args(request);
      if ((kind !== 'mute' && kind !== 'ban') || (minutes !== null && minutes !== 'permanent' && !integer(minutes, 1, 525_600)))
        return bad('请选择禁言或封号，限制时长为 1～525600 分钟、永久或解除');
      const note = reasonOf(reason);
      const update = async () => {
        const result = await town.modPlayer(id, { kind, minutes, reason: note });
        world.setRestrictions(id, result);
        return result;
      };
      const run = (moderation.get(id) ?? Promise.resolve()).then(update, update);
      moderation.set(id, run);
      try { return await run; }
      finally { if (moderation.get(id) === run) moderation.delete(id); }
    });
    api.post<{ Params: { id: string } }>('/players/:id/kick', authenticate, async request => {
      const id = idOf(request.params.id);
      await town.recordKick(id, reasonOf(args(request).reason));
      return { kicked: world.kickPlayer(id) };
    });
    api.get('/settings', authenticate, async () => town.settings());
    api.post('/settings', { ...authenticate, bodyLimit: 8192 }, async request => {
      const { sponsorGold, blockedWords } = args(request);
      if (!integer(sponsorGold, 1, 100_000) || !Array.isArray(blockedWords) || blockedWords.length > 40)
        return bad('赞助金币须为 1～100000 的整数；屏蔽词最多 40 条');
      const words = blockedWords.map(value => {
        const word = text(value, 24);
        return word || bad('每条屏蔽词须为 1～24 字且不能包含控制字符');
      });
      const result = await town.saveSettings({ sponsorGold, blockedWords: [...new Set(words)] });
      // Read after commit so concurrent saves converge on the latest DB setting.
      await world.refreshChatSettings();
      return result;
    });
    api.get('/fund', authenticate, async request => town.fund(monthOf(query(request).month ?? townMonth())));
    api.post('/fund/costs', authenticate, async request => {
      const { month, serverCents, npcCents } = args(request);
      if (!cents(serverCents) || !cents(npcCents)) return bad('费用须以分为单位，且每项不超过 100 万元');
      return town.saveCosts({ month: monthOf(month), serverCents, npcCents });
    });
    api.post('/fund/donations', authenticate, async request => {
      const { id, accountId, amountCents, paidOn, anonymous, note } = args(request);
      if (!cents(amountCents, 1) || typeof anonymous !== 'boolean') return bad('赞助金额须大于零且不超过 100 万元，请确认是否匿名');
      return world.recordSponsorship({ id: idOf(id), accountId: idOf(accountId), amountCents, paidOn: dateOf(paidOn), anonymous, note: reasonOf(note) });
    });
    api.get('/audit', authenticate, async () => ({ entries: await town.audit() }));
  }, { prefix: '/api/admin' });
}
