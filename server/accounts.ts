import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Appearance } from '@lake/shared/online';
import { SESSION_COOKIE, SESSION_MAX_AGE_SECONDS, type PostgresStore } from './store.ts';

const SCRYPT = { N: 1 << 16, r: 8, p: 2, maxmem: 80 * 1024 * 1024 };
const DUMMY_SALT = randomBytes(16);
const DUMMY_KEY = randomBytes(32);

function deriveKey(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 32, SCRYPT, (error, key) => error ? reject(error) : resolve(key));
  });
}

async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await deriveKey(password, salt);
  return `scrypt-v1$${salt.toString('hex')}$${key.toString('hex')}`;
}

async function matchesPassword(password: string, hash: string | undefined): Promise<boolean> {
  const match = hash?.match(/^scrypt-v1\$([a-f0-9]{32})\$([a-f0-9]{64})$/);
  // Take the same expensive path for a missing account.
  const salt = match ? Buffer.from(match[1], 'hex') : DUMMY_SALT;
  const expected = match ? Buffer.from(match[2], 'hex') : DUMMY_KEY;
  return timingSafeEqual(await deriveKey(password, salt), expected) && match != null;
}

const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function nicknameOf(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const name = value.trim().normalize('NFC');
  const length = [...name].length;
  return length >= 2 && length <= 20 && !/[\p{C}\p{Zl}\p{Zp}]/u.test(name) ? name : null;
}

function passwordOf(value: unknown): string | null {
  if (typeof value !== 'string' || Buffer.byteLength(value, 'utf8') > 512 || /\p{Cs}/u.test(value)) return null;
  const length = [...value].length;
  return length >= 8 && length <= 128 ? value : null;
}

function appearanceOf(value: unknown): Appearance | null {
  if (!object(value)) return null;
  const { species, fur } = value;
  if (species !== 'cat' && species !== 'rabbit' && species !== 'bear') return null;
  return typeof fur === 'string' && fur.length === 7 && /^#[a-f0-9]{6}$/i.test(fur)
    ? { species, fur } : null;
}

/** Match the browser's origin; Fastify resolves forwarded host/proto only for trusted proxies. */
export function sameOrigin(request: FastifyRequest, secureCookies: boolean): boolean {
  const site = request.headers['sec-fetch-site'];
  if (site !== undefined && site !== 'same-origin' && site !== 'none') return false;
  const { origin, referer } = request.headers;
  if (origin === undefined && referer === undefined) return true; // CLI clients may omit both.
  const protocol = secureCookies ? 'https' : request.protocol;
  const host = request.host;
  if ((protocol !== 'http' && protocol !== 'https') || !host || /[\s/\\?#@,%]/u.test(host)) return false;
  try {
    const expected = new URL(`${protocol}://${host}`).origin;
    return (origin ?? (referer && new URL(referer).origin)) === expected;
  } catch { return false; }
}

function cookie(token: string, secure: boolean, maxAge: number): string {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}

function fail(reply: FastifyReply, status: number, message: string): void {
  reply.code(status).send({ error: message });
}

export function accountRoutes(app: FastifyInstance, store: PostgresStore, {
  secureCookies, onLogout, isBanned,
}: { secureCookies: boolean; onLogout?: (key: string) => void; isBanned?: (id: string) => boolean }): void {
  const windowMs = 60_000;
  const attempts = new Map<string, { count: number; until: number }>();
  let nextSweep = 0;
  let inFlight = 0;

  async function credentialAttempt(request: FastifyRequest, reply: FastifyReply, run: () => Promise<void>): Promise<void> {
    const now = performance.now();
    if (now >= nextSweep) {
      for (const [ip, attempt] of attempts) if (attempt.until <= now) attempts.delete(ip);
      nextSweep = now + windowMs;
    }
    if (inFlight >= 4) {
      reply.header('retry-after', '1');
      return fail(reply, 429, '尝试过于频繁，请稍后再试');
    }
    const ip = request.ip;
    const attempt = attempts.get(ip) ?? { count: 0, until: now + windowMs };
    if (attempt.until <= now) { attempt.count = 0; attempt.until = now + windowMs; }
    if (attempt.count >= 15 || (!attempts.has(ip) && attempts.size >= 4096)) {
      reply.header('retry-after', String(Math.ceil((attempt.until - now) / 1000)));
      return fail(reply, 429, '尝试过于频繁，请稍后再试');
    }
    attempt.count++;
    attempts.set(ip, attempt);
    inFlight++;
    try { await run(); } finally { inFlight--; }
  }

  const base = {
    bodyLimit: 2048,
    // Do not log headers, bodies, query strings, or parser/database error details.
    logSerializers: {
      req: (request: FastifyRequest) => ({ method: request.method, route: request.routeOptions?.url }),
      res: (reply: FastifyReply) => ({ statusCode: reply.statusCode }),
    },
    async onRequest(request: FastifyRequest, reply: FastifyReply) {
      reply.header('cache-control', 'no-store');
      if (!sameOrigin(request, secureCookies)) fail(reply, 403, '请从游戏页面发起账号请求');
    },
    errorHandler(error: FastifyError, request: FastifyRequest, reply: FastifyReply) {
      switch (error.statusCode) {
        case 400: return fail(reply, 400, '请求格式无效');
        case 413: return fail(reply, 413, '请求内容过长');
        case 415: return fail(reply, 415, '请使用 JSON 发送账号信息');
        default:
          request.log.error('账号请求处理失败');
          return fail(reply, 500, '暂时无法处理账号请求，请稍后再试');
      }
    },
  };

  const credentials = {
    ...base,
    async onRequest(request: FastifyRequest, reply: FastifyReply) {
      await base.onRequest(request, reply);
      if (reply.sent) return;
      const contentType = request.headers['content-type'];
      if (contentType?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
        fail(reply, 415, '请使用 JSON 发送账号信息');
      }
    },
  };

  app.post('/api/account/register', credentials, async (request, reply) => {
    if (!object(request.body)) return fail(reply, 400, '注册信息格式无效');
    const nickname = nicknameOf(request.body.nickname);
    const password = passwordOf(request.body.password);
    const appearance = appearanceOf(request.body.appearance);
    if (!nickname) return fail(reply, 400, '昵称须为 2～20 个字符，且不能含控制字符');
    if (!password) return fail(reply, 400, '密码须为 8～128 个字符');
    if (!appearance) return fail(reply, 400, '动物种类或毛色无效');
    await credentialAttempt(request, reply, async () => {
      const session = await store.register(nickname, await hashPassword(password), appearance, request.headers.cookie);
      if (!session) return fail(reply, 409, '该昵称已被使用');
      if (session.revokedKey) onLogout?.(session.revokedKey);
      reply.header('set-cookie', cookie(session.token, secureCookies, SESSION_MAX_AGE_SECONDS));
      reply.code(201).send({ account: session.account });
    });
  });

  app.post('/api/account/login', credentials, async (request, reply) => {
    if (!object(request.body)) return fail(reply, 400, '登录信息格式无效');
    const nickname = nicknameOf(request.body.nickname);
    const password = passwordOf(request.body.password);
    if (!nickname || !password) return fail(reply, 400, '昵称或密码格式无效');
    await credentialAttempt(request, reply, async () => {
      const row = await store.credentials(nickname);
      if (!(await matchesPassword(password, row?.passwordHash)) || !row) return fail(reply, 401, '昵称或密码错误');
      const { id, nickname: savedName, appearance } = row;
      if (isBanned?.(id)) return fail(reply, 403, '此账号已被封禁');
      const session = await store.issueSession(id, request.headers.cookie);
      if (session.revokedKey) onLogout?.(session.revokedKey);
      reply.header('set-cookie', cookie(session.token, secureCookies, SESSION_MAX_AGE_SECONDS));
      reply.send({ account: { id, nickname: savedName, appearance } });
    });
  });

  app.get('/api/account/session', base, async (request, reply) => {
    const session = await store.session(request.headers.cookie);
    if (!session) return fail(reply, 401, '请先登录');
    if (isBanned?.(session.account.id)) return fail(reply, 403, '此账号已被封禁');
    reply.send({ account: session.account });
  });

  app.post('/api/account/logout', base, async (request, reply) => {
    const key = await store.revokeSession(request.headers.cookie);
    if (key !== null) onLogout?.(key);
    reply.header('set-cookie', cookie('', secureCookies, 0));
    reply.code(204).send();
  });
}
