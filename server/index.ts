import Fastify from 'fastify';
import { LocalDriver, LocalPresence, matchMaker } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
import { GOMOKU_TABLES, UNO_TABLE } from '@lake/shared/tables';
import type { TableId } from '@lake/shared/tables';
import { accountRoutes, sameOrigin } from './accounts.ts';
import { adminRoutes } from './admin.ts';
import { PostgresStore } from './store.ts';
import { TableRoom } from './table-room.ts';
import { UnoRoom } from './uno-room.ts';
import { WorldRoom } from './world-room.ts';
import type { WorldTable } from './world-table.ts';

const port = Number(process.env.PORT ?? 2567);
const host = process.env.HOST ?? '127.0.0.1';
const secureCookies = process.env.COOKIE_SECURE === 'true';
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT 无效');

const app = Fastify({ logger: true, disableRequestLogging: true, bodyLimit: 2048, requestTimeout: 15_000,
  trustProxy: process.env.TRUST_PROXY === 'true' ? (_address: string, hop: number) => hop === 0 : false });
const store = new PostgresStore(process.env.DATABASE_URL);
const presence = new LocalPresence(), driver = new LocalDriver();
let matchmakerReady = false, stopping = false;

async function shutdown() {
  if (stopping) return;
  stopping = true;
  try {
    if (matchmakerReady) await matchMaker.gracefullyShutdown();
  } finally {
    presence.shutdown();
    driver.shutdown();
    try { await app.close(); } finally { await store.close(); }
  }
}

try {
  await store.init();
  // Only expose our authenticated world seat route. The private tables receive
  // requests through that world connection and never accept direct joins.
  await matchMaker.setup(presence, driver);
  await matchMaker.accept();
  matchmakerReady = true;
  matchMaker.defineRoomType('gomoku', TableRoom, { store });
  matchMaker.defineRoomType('uno', UnoRoom, { store });
  const tables = new Map<TableId, WorldTable>();
  for (const { id } of GOMOKU_TABLES) {
    const listing = await matchMaker.createRoom('gomoku', { tableId: id });
    const table = matchMaker.getLocalRoomById(listing.roomId);
    if (!(table instanceof TableRoom)) throw new Error(`无法初始化棋桌 ${id}`);
    tables.set(id, table);
  }
  const unoListing = await matchMaker.createRoom('uno', {});
  const uno = matchMaker.getLocalRoomById(unoListing.roomId);
  if (!(uno instanceof UnoRoom)) throw new Error('无法初始化 UNO 牌桌');
  tables.set(UNO_TABLE.id, uno);
  matchMaker.defineRoomType('world', WorldRoom, { store, tables });
  const listing = await matchMaker.createRoom('world', {});
  const room = matchMaker.getLocalRoomById(listing.roomId) as WorldRoom;
  const lastJoin = new Map<string, number>();

  accountRoutes(app, store, { secureCookies, onLogout: key => room.revoke(key), isBanned: id => room.isBanned(id) });
  adminRoutes(app, store.town, room, { secureCookies, password: process.env.ADMIN_PASSWORD, stopping: () => stopping });
  app.get('/health', async () => ({ status: 'ok' }));
  app.get('/api/town/fund', async (_request, reply) => {
    reply.header('cache-control', 'no-store');
    return store.town.publicFund();
  });
  app.get('/api/town/thanks', async (_request, reply) => {
    reply.header('cache-control', 'no-store');
    return { entries: await store.town.publicThanks() };
  });
  app.post<{ Body: { accountId?: unknown } }>('/api/world/join', async (request, reply) => {
    reply.header('cache-control', 'no-store');
    if (stopping) return reply.code(503).send({ error: '服务器正在重启' });
    if (!sameOrigin(request, secureCookies)) return reply.code(403).send({ error: '请从游戏页面进入联机' });
    const session = await store.session(request.headers.cookie);
    if (!session) return reply.code(401).send({ error: '请先登录' });
    if (room.isBanned(session.account.id)) return reply.code(403).send({ error: '此账号已被封禁' });
    // The cookie authorizes entry; the expected account prevents a retry from silently switching saves.
    if (request.body?.accountId !== session.account.id) return reply.code(401).send({ error: '当前登录已变更，请重新进入小镇' });
    const now = performance.now();
    for (const [key, expiry] of lastJoin) if (expiry <= now) lastJoin.delete(key);
    if (lastJoin.has(session.key)) return reply.code(429).send({ error: '请稍后再尝试联机' });
    lastJoin.set(session.key, now + 750);
    try { return await matchMaker.reserveSeatFor(listing, {}, { key: session.key }); }
    catch { return reply.code(503).send({ error: '联机房间暂时无法进入，请稍后再试' }); }
  });

  const socketPath = `/${listing.processId}/${listing.roomId}`;
  const transport = new WebSocketTransport({ noServer: true, maxPayload: 4096, pingInterval: 20_000, pingMaxRetries: 2,
    beforeUpgrade(request, { headers }) {
      const origin = headers.get('origin'), hostname = headers.get('host');
      const url = new URL(request.url);
      if (stopping || url.pathname !== socketPath || !url.searchParams.has('sessionId')) return new Response(null, { status: 404 });
      if (origin !== null && (!hostname || origin !== new URL(`${secureCookies ? 'https' : 'http'}://${hostname}`).origin))
        return new Response(null, { status: 403 });
    },
  });
  transport.attachToServer(app.server);
  app.addHook('onClose', async () => transport.shutdown());
  await app.listen({ host, port });
  const stop = () => { void shutdown().catch(error => { app.log.error(error); process.exitCode = 1; }); };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
} catch (error) {
  app.log.error(error);
  await shutdown();
  process.exitCode = 1;
}
