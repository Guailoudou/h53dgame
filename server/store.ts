import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Pool, type PoolClient } from 'pg';
import type { GomokuTableId, MatchReason } from '@lake/shared/gomoku';
import type { UnoResult, UnoTableId } from '@lake/shared/uno';
import type { Account, Appearance, Pose } from '@lake/shared/online';
import { newProgress, type Progress } from '@lake/shared/progress';
import { floorAt, SPAWN } from '@lake/shared/world';
import { recordEvent, recordGold, TownStore } from './town-store.ts';

export const SESSION_COOKIE = 'lake_session';
export const SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

export interface AccountSession {
  account: Account;
  /** Internal credential identifier; never sent to the browser as a credential. */
  key: string;
  /** Unix epoch milliseconds. */
  expiresAt: number;
}

interface IssuedSession { token: string; revokedKey?: string }
interface Credentials extends Account { passwordHash: string }
interface PlayerState { progress: Progress; pose: Pose }
export interface ProgressChange { reason: string; ref?: string; event?: string }

const tokenKey = (token: string) => createHash('sha256').update(token).digest('hex');

function cookieKey(header: string | undefined): string | null {
  let key: string | null = null;
  for (const part of header?.split(';') ?? []) {
    const eq = part.indexOf('=');
    if (eq < 0 || part.slice(0, eq).trim() !== SESSION_COOKIE) continue;
    const token = part.slice(eq + 1).trim();
    if (key !== null || token.length !== 43 || !/^[A-Za-z0-9_-]+$/.test(token)) return null;
    key = tokenKey(token);
  }
  return key;
}

const coinBalance = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const finitePose = (pose: Pose) => [pose.x, pose.y, pose.z, pose.yaw].every(Number.isFinite);

export class PostgresStore {
  private readonly pool: Pool;
  readonly town: TownStore;

  constructor(connectionString?: string) {
    this.pool = new Pool({ connectionString, connectionTimeoutMillis: 5_000,
      statement_timeout: 5_000, idle_in_transaction_session_timeout: 10_000 });
    // Idle client failures must not become unhandled EventEmitter errors.
    this.pool.on('error', () => console.error('PostgreSQL 空闲连接异常'));
    this.town = new TownStore(this.pool, work => this.transaction(work));
  }

  async recordEvent(id: string, kind: string, ref?: string): Promise<void> {
    await recordEvent(this.pool, id, kind, ref);
  }

  async recordGomoku(match: {
    id: string; tableId: GomokuTableId; blackId: string; whiteId: string; winnerId: string | null;
    reason: MatchReason; moves: readonly number[]; startedAt: number; finishedAt: number;
  }): Promise<void> {
    await this.transaction(async db => {
      const { id, tableId, blackId, whiteId, winnerId, reason, moves, startedAt, finishedAt } = match;
      const stored = await db.query(`INSERT INTO gomoku_matches
        (id, table_id, black_id, white_id, winner_id, reason, moves, started_at, finished_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT (id) DO NOTHING`,
        [id, tableId, blackId, whiteId, winnerId, reason, moves, new Date(startedAt), new Date(finishedAt)]);
      if (!stored.rowCount || reason === 'abandoned') return;
      for (const playerId of [blackId, whiteId]) {
        const event = winnerId === null ? 'gomoku_draw' : winnerId === playerId ? 'gomoku_win' : 'gomoku_loss';
        await recordEvent(db, playerId, event, id);
      }
    });
  }

  async recordUno(match: UnoResult & {
    id: string; tableId: UnoTableId; playerIds: readonly string[]; startedAt: number; finishedAt: number;
  }): Promise<void> {
    await this.transaction(async db => {
      const { id, tableId, playerIds, winnerId, reason, startedAt, finishedAt } = match;
      const stored = await db.query(`INSERT INTO uno_matches
        (id, table_id, player_ids, winner_id, reason, started_at, finished_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (id) DO NOTHING`,
        [id, tableId, playerIds, winnerId, reason, new Date(startedAt), new Date(finishedAt)]);
      if (!stored.rowCount || reason === 'abandoned') return;
      for (const playerId of playerIds) {
        const kind = winnerId === null ? 'uno_draw' : winnerId === playerId ? 'uno_win' : 'uno_loss';
        await recordEvent(db, playerId, kind, id);
      }
    });
  }

  async init(): Promise<void> {
    const schema = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');
    await this.transaction(async client => {
      await client.query(schema);
      await client.query('DELETE FROM account_sessions WHERE expires_at <= statement_timestamp()');
    });
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  private async transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    let discard = false;
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try { await client.query('ROLLBACK'); }
      catch { discard = true; }
      throw error;
    } finally {
      client.release(discard);
    }
  }

  async loadPlayer(id: string): Promise<PlayerState> {
    const { rows: [state] } = await this.pool.query<PlayerState>(
      'SELECT progress, pose FROM player_state WHERE account_id = $1', [id],
    );
    if (!state) throw new Error('玩家存档不存在');
    if (state.progress.version !== 1 || !coinBalance(state.progress.coins) || !finitePose(state.pose)) {
      throw new Error('玩家存档损坏或版本不支持');
    }
    return state;
  }

  async savePosition(id: string, pose: Pose): Promise<void> {
    if (!finitePose(pose)) throw new Error('玩家位置无效');
    const result = await this.pool.query('UPDATE player_state SET pose = $2::jsonb WHERE account_id = $1',
      [id, JSON.stringify(pose)]);
    if (result.rowCount !== 1) throw new Error('玩家存档不存在');
  }

  /** Called only with a server-produced snapshot, never a client-uploaded save. */
  async saveProgress(id: string, progress: Progress, change?: ProgressChange): Promise<void> {
    const balance = progress.coins;
    if (progress.version !== 1 || !coinBalance(balance)) throw new Error('玩家进度或金币余额无效');
    const snapshot = JSON.stringify(progress);
    const { reason = 'progress_update', ref, event } = change ?? {};
    await this.transaction(async client => {
      const { rows: [old] } = await client.query<{ coins: unknown }>(
        `SELECT progress->'coins' AS coins FROM player_state WHERE account_id = $1 FOR UPDATE`, [id],
      );
      if (!old) throw new Error('玩家存档不存在');
      if (!coinBalance(old.coins)) throw new Error('存档金币余额无效');
      const delta = balance - old.coins;
      await client.query('UPDATE player_state SET progress = $2::jsonb WHERE account_id = $1', [id, snapshot]);
      if (delta !== 0) await recordGold(client, id, delta, balance, reason, ref);
      if (event) await recordEvent(client, id, event, ref);
    });
  }

  async register(nickname: string, passwordHash: string, appearance: Appearance, cookieHeader?: string): Promise<
    (IssuedSession & { account: Account }) | null
  > {
    const account: Account = { id: randomUUID(), nickname, appearance };
    const progress = newProgress();
    const pose: Pose = { x: SPAWN.x, y: floorAt(SPAWN.x, SPAWN.z), z: SPAWN.z, yaw: 0 };
    return this.transaction(async client => {
      const inserted = await client.query(
        `INSERT INTO accounts (id, nickname, password_hash, appearance) VALUES ($1, $2, $3, $4::jsonb)
         ON CONFLICT (nickname) DO NOTHING`,
        [account.id, nickname, passwordHash, JSON.stringify(appearance)],
      );
      if (inserted.rowCount === 0) return null;
      await client.query('INSERT INTO player_state (account_id, progress, pose) VALUES ($1, $2::jsonb, $3::jsonb)',
        [account.id, JSON.stringify(progress), JSON.stringify(pose)]);
      await recordGold(client, account.id, progress.coins, progress.coins, 'newbie');
      return { account, ...await this.insertSession(client, account.id, cookieHeader) };
    });
  }

  async credentials(nickname: string): Promise<Credentials | null> {
    const { rows: [row] } = await this.pool.query<Credentials>(
      'SELECT id, nickname, appearance, password_hash AS "passwordHash" FROM accounts WHERE nickname = $1', [nickname],
    );
    return row ?? null;
  }

  async issueSession(id: string, cookieHeader?: string): Promise<IssuedSession> {
    return this.transaction(client => this.insertSession(client, id, cookieHeader));
  }

  private async insertSession(client: PoolClient, id: string, cookieHeader?: string): Promise<IssuedSession> {
    const oldKey = cookieKey(cookieHeader);
    let revokedKey: string | undefined;
    if (oldKey !== null) {
      const result = await client.query('DELETE FROM account_sessions WHERE token_hash = $1', [oldKey]);
      if (result.rowCount === 1) revokedKey = oldKey;
    }
    const token = randomBytes(32).toString('base64url');
    await client.query(
      `INSERT INTO account_sessions (token_hash, account_id, expires_at)
       VALUES ($1, $2, statement_timestamp() + ($3::integer * interval '1 second'))`,
      [tokenKey(token), id, SESSION_MAX_AGE_SECONDS],
    );
    return { token, revokedKey };
  }

  async session(cookieHeader: string | undefined): Promise<AccountSession | null> {
    const key = cookieKey(cookieHeader);
    if (key === null) return null;
    const { rows: [row] } = await this.pool.query<Account & { expiresAt: Date }>(
      `SELECT a.id, a.nickname, a.appearance, s.expires_at AS "expiresAt"
       FROM account_sessions s JOIN accounts a ON a.id = s.account_id
       WHERE s.token_hash = $1 AND s.expires_at > statement_timestamp()`, [key],
    );
    if (!row) return null;
    const { expiresAt, ...account } = row;
    return { account, key, expiresAt: expiresAt.getTime() };
  }

  async revokeSession(cookieHeader: string | undefined): Promise<string | null> {
    const key = cookieKey(cookieHeader);
    if (key === null) return null;
    const result = await this.pool.query('DELETE FROM account_sessions WHERE token_hash = $1', [key]);
    return result.rowCount === 1 ? key : null;
  }
}
