import type { Pool, PoolClient } from 'pg';
import { CHAT_HISTORY_LIMIT, DEFAULT_SPONSOR_GOLD, townMonth } from '@lake/shared/town';
import type {
  AdminDonation, AdminFund, AdminPlayers, AuditEntry, ChatLine, FundCosts, GameEvent, GoldEntry,
  PlayerHistory, PublicFund, PublicThanks, RestrictionEnd, RestrictionInput, Restrictions, SponsorshipInput, SponsorReceipt, TownSettings,
} from '@lake/shared/town';
import type { Account } from '@lake/shared/online';

type Transaction = <T>(work: (db: PoolClient) => Promise<T>) => Promise<T>;
type RestrictionRow = { mute: Date | number | null; ban: Date | number | null };

const epoch = (value: Date | number | null): RestrictionEnd => {
  if (value === Infinity) return 'permanent';
  return value instanceof Date && value.getTime() > Date.now() ? value.getTime() : null;
};
const restrictionsOf = (row: RestrictionRow): Restrictions => ({ muteUntil: epoch(row.mute), banUntil: epoch(row.ban) });
export const restricted = (until: RestrictionEnd) => until === 'permanent' || (until !== null && until > Date.now());

export class TownStoreError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

export async function recordGold(db: PoolClient, accountId: string, delta: number, balance: number, reason: string, ref?: string) {
  await db.query('INSERT INTO gold_ledger (account_id, delta, balance_after, reason, ref_id) VALUES ($1, $2, $3, $4, $5)',
    [accountId, delta, balance, reason, ref ?? null]);
}

export async function recordEvent(db: Pool | PoolClient, accountId: string, kind: string, ref?: string) {
  await db.query('INSERT INTO game_events (account_id, kind, ref_id) VALUES ($1, $2, $3)', [accountId, kind, ref ?? null]);
}

async function audit(db: PoolClient, action: string, accountId: string | null, detail: string) {
  await db.query('INSERT INTO admin_audit (action, account_id, detail) VALUES ($1, $2, $3)', [action, accountId, detail]);
}

async function requireAccount(db: Pool | PoolClient, id: string) {
  const result = await db.query('SELECT 1 FROM accounts WHERE id = $1', [id]);
  if (!result.rowCount) throw new TownStoreError(404, '没有找到该玩家');
}

interface DonationChange { receipt: SponsorReceipt; balance?: number }
export class TownStore {
  private readonly pool: Pool;
  private readonly transaction: Transaction;
  constructor(pool: Pool, transaction: Transaction) { this.pool = pool; this.transaction = transaction; }

  async activeRestrictions(): Promise<Map<string, Restrictions>> {
    const { rows } = await this.pool.query<RestrictionRow & { id: string }>(
      'SELECT account_id AS id, mute_until AS mute, ban_until AS ban FROM account_moderation WHERE mute_until > now() OR ban_until > now()');
    return new Map(rows.map(row => [row.id, restrictionsOf(row)]));
  }

  async modPlayer(id: string, { kind, minutes, reason }: RestrictionInput): Promise<Restrictions> {
    const column = kind === 'ban' ? 'ban_until' : 'mute_until';
    const end = minutes === 'permanent' ? 'infinity' : minutes === null ? null : new Date(Date.now() + minutes * 60_000);
    return this.transaction(async db => {
      await requireAccount(db, id);
      const { rows: [row] } = await db.query<RestrictionRow>(
        `INSERT INTO account_moderation (account_id, ${column}) VALUES ($1, $2)
         ON CONFLICT (account_id) DO UPDATE SET ${column} = EXCLUDED.${column}
         RETURNING mute_until AS mute, ban_until AS ban`, [id, end]);
      const detail = minutes === null ? '解除' : minutes === 'permanent' ? '永久' : `${minutes} 分钟`;
      await audit(db, kind, id, reason ? `${detail} · ${reason}` : detail);
      return restrictionsOf(row);
    });
  }

  async recordKick(id: string, reason: string) {
    await this.transaction(async db => {
      await requireAccount(db, id);
      await audit(db, 'kick', id, reason || '断开当前联机连接');
    });
  }

  async players(q: string, after: string | null): Promise<AdminPlayers> {
    type Row = RestrictionRow & Account & { coins: number; totalCaught: number; openedCount: number; created: Date };
    const limit = 40;
    const { rows } = await this.pool.query<Row>(
      `SELECT a.id, a.nickname, a.appearance, a.created_at AS created, m.mute_until AS mute, m.ban_until AS ban,
              p.progress->'coins' AS coins, p.progress->'totalCaught' AS "totalCaught",
              jsonb_array_length(p.progress->'opened') AS "openedCount"
       FROM accounts a JOIN player_state p ON p.account_id = a.id LEFT JOIN account_moderation m ON m.account_id = a.id
       WHERE ($2::uuid IS NULL OR a.id > $2) AND strpos(lower(a.nickname), lower($1)) > 0
       ORDER BY a.id LIMIT $3`, [q, after, limit + 1]);
    const players = rows.slice(0, limit).map(row => ({
      account: { id: row.id, nickname: row.nickname, appearance: row.appearance }, coins: row.coins,
      totalCaught: row.totalCaught, openedCount: row.openedCount, createdAt: row.created.getTime(), online: false,
      ...restrictionsOf(row),
    }));
    return { players, next: rows.length > limit ? players.at(-1)?.account.id : undefined };
  }

  async history(id: string): Promise<PlayerHistory> {
    await requireAccount(this.pool, id);
    type Row<T> = Omit<T, 'at'> & { created: Date };
    const [events, ledger] = await Promise.all([
      this.pool.query<Row<GameEvent>>('SELECT kind, ref_id AS ref, created_at AS created FROM game_events WHERE account_id = $1 ORDER BY id DESC LIMIT 50', [id]),
      this.pool.query<Omit<Row<GoldEntry>, 'delta' | 'balance'> & { delta: string; balance: string }>(
        'SELECT delta, balance_after AS balance, reason, ref_id AS ref, created_at AS created FROM gold_ledger WHERE account_id = $1 ORDER BY id DESC LIMIT 50', [id]),
    ]);
    return {
      events: events.rows.map(({ created, ...row }) => ({ ...row, at: created.getTime() })),
      ledger: ledger.rows.map(({ created, ...row }) => ({ ...row, delta: Number(row.delta), balance: Number(row.balance), at: created.getTime() })),
    };
  }

  async audit(): Promise<AuditEntry[]> {
    const { rows } = await this.pool.query<Omit<AuditEntry, 'at'> & { created: Date }>(
      `SELECT log.action, a.nickname AS player, log.detail, log.created_at AS created
       FROM admin_audit log LEFT JOIN accounts a ON a.id = log.account_id ORDER BY log.id DESC LIMIT 100`);
    return rows.map(({ created, ...row }) => ({ ...row, at: created.getTime() }));
  }

  async settings(): Promise<TownSettings> {
    const { rows: [row] } = await this.pool.query<TownSettings>('SELECT sponsor_gold AS "sponsorGold", blocked_words AS "blockedWords" FROM town_settings WHERE singleton');
    return row ?? { sponsorGold: DEFAULT_SPONSOR_GOLD, blockedWords: [] };
  }

  async saveSettings(settings: TownSettings): Promise<TownSettings> {
    return this.transaction(async db => {
      await db.query(`INSERT INTO town_settings (sponsor_gold, blocked_words) VALUES ($1, $2)
        ON CONFLICT (singleton) DO UPDATE SET sponsor_gold = EXCLUDED.sponsor_gold, blocked_words = EXCLUDED.blocked_words`,
        [settings.sponsorGold, settings.blockedWords]);
      await audit(db, 'settings', null, `赞助金币 ${settings.sponsorGold}，屏蔽词 ${settings.blockedWords.length} 条`);
      return settings;
    });
  }

  private async fundTotals(month: string) {
    const { rows: [row] } = await this.pool.query<{ server: number; npc: number; raised: string }>(
      `SELECT COALESCE((SELECT server_cents FROM fund_month WHERE month = $1), 0) AS server,
              COALESCE((SELECT npc_cents FROM fund_month WHERE month = $1), 0) AS npc,
              COALESCE((SELECT sum(amount_cents) FROM sponsorship WHERE month = $1), 0) AS raised`, [month]);
    return { month, serverCents: row.server, npcCents: row.npc, raisedCents: Number(row.raised) };
  }

  async fund(month: string): Promise<AdminFund> {
    const [totals, entries] = await Promise.all([
      this.fundTotals(month),
      this.pool.query<AdminDonation>(
        `SELECT s.id, s.account_id AS "accountId", s.amount_cents AS "amountCents", to_char(s.paid_on, 'YYYY-MM-DD') AS "paidOn",
                s.anonymous, s.note, s.granted_gold AS "grantedGold", a.nickname
         FROM sponsorship s JOIN accounts a ON a.id = s.account_id WHERE s.month = $1
         ORDER BY s.paid_on DESC, s.created_at DESC, s.id DESC LIMIT 200`, [month]),
    ]);
    return { ...totals, donations: entries.rows };
  }

  async publicFund(): Promise<PublicFund> { return this.fundTotals(townMonth()); }

  async publicThanks(): Promise<PublicThanks[]> {
    const { rows } = await this.pool.query<PublicThanks>(
      `SELECT CASE WHEN s.anonymous THEN '匿名朋友' ELSE a.nickname END AS name, to_char(s.paid_on, 'YYYY-MM-DD') AS "paidOn"
       FROM sponsorship s JOIN accounts a ON a.id = s.account_id
       ORDER BY s.paid_on DESC, s.created_at DESC, s.id DESC LIMIT 100`);
    return rows;
  }

  async saveCosts(costs: FundCosts): Promise<FundCosts> {
    const { month, serverCents, npcCents } = costs;
    return this.transaction(async db => {
      await db.query(`INSERT INTO fund_month (month, server_cents, npc_cents) VALUES ($1, $2, $3)
        ON CONFLICT (month) DO UPDATE SET server_cents = EXCLUDED.server_cents, npc_cents = EXCLUDED.npc_cents`, [month, serverCents, npcCents]);
      await audit(db, 'fund_costs', null, `${month} · 服务器 ${(serverCents / 100).toFixed(2)} 元，AI ${(npcCents / 100).toFixed(2)} 元`);
      return costs;
    });
  }

  async sponsorMonths(accountId: string): Promise<string[]> {
    const { rows } = await this.pool.query<{ month: string }>('SELECT month FROM sponsor_emote_owned WHERE account_id = $1 ORDER BY month DESC', [accountId]);
    return rows.map(row => row.month);
  }

  async recordSponsorship(input: SponsorshipInput): Promise<DonationChange> {
    const { id, accountId, paidOn, amountCents, anonymous, note = '' } = input, month = paidOn.slice(0, 7);
    return this.transaction(async db => {
      await requireAccount(db, accountId);
      const inserted = await db.query(`INSERT INTO sponsorship (id, account_id, month, amount_cents, paid_on, anonymous, note)
        VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (id) DO NOTHING`, [id, accountId, month, amountCents, paidOn, anonymous, note]);
      if (!inserted.rowCount) {
        const { rows: [previous] } = await db.query<{ same: boolean; granted: number }>(
          `SELECT (account_id = $2 AND month = $3 AND amount_cents = $4 AND paid_on = $5 AND anonymous = $6 AND note = $7) AS same,
                  granted_gold AS granted FROM sponsorship WHERE id = $1`, [id, accountId, month, amountCents, paidOn, anonymous, note]);
        if (!previous?.same) throw new TownStoreError(409, '此记账编号已经用在另一笔记录');
        return { receipt: { month, grantedGold: previous.granted, duplicate: true } };
      }
      const granted = await db.query(`INSERT INTO sponsor_emote_owned (account_id, month) VALUES ($1, $2)
        ON CONFLICT (account_id, month) DO NOTHING`, [accountId, month]);
      let balance: number | undefined, grantedGold = 0;
      if (granted.rowCount) {
        const { rows: [setting] } = await db.query<{ gold: number }>('SELECT sponsor_gold AS gold FROM town_settings WHERE singleton');
        const { rows: [state] } = await db.query<{ coins: number }>("SELECT progress->'coins' AS coins FROM player_state WHERE account_id = $1 FOR UPDATE", [accountId]);
        grantedGold = setting?.gold ?? DEFAULT_SPONSOR_GOLD;
        if (!state || !Number.isSafeInteger(state.coins) || state.coins < 0 || !Number.isSafeInteger(state.coins + grantedGold)) {
          throw new TownStoreError(409, '玩家金币存档无效，未记账');
        }
        balance = state.coins + grantedGold;
        await db.query("UPDATE player_state SET progress = jsonb_set(progress, '{coins}', to_jsonb($2::bigint)) WHERE account_id = $1", [accountId, balance]);
        await db.query('UPDATE sponsorship SET granted_gold = $2 WHERE id = $1', [id, grantedGold]);
        await recordGold(db, accountId, grantedGold, balance, 'sponsor', id);
        await recordEvent(db, accountId, 'sponsor_reward', month);
      }
      await audit(db, 'sponsorship', accountId, `${month} · 记账成功${grantedGold ? `，发放 ${grantedGold} 金币和表情` : '，当月奖励已领'}`);
      return { receipt: { month, grantedGold, duplicate: false }, balance };
    });
  }

  async worldHistory(): Promise<ChatLine[]> {
    const { rows } = await this.pool.query<Omit<ChatLine, 'channel' | 'at'> & { created: Date }>(
      `SELECT c.id::text, c.account_id AS "senderId", a.nickname, c.text, c.created_at AS created
       FROM world_chat c JOIN accounts a ON a.id = c.account_id ORDER BY c.id DESC LIMIT $1`, [CHAT_HISTORY_LIMIT]);
    return rows.reverse().map(({ created, ...row }) => ({ ...row, channel: 'world', at: created.getTime() }));
  }

  async saveWorldChat(sender: Account, text: string): Promise<ChatLine> {
    return this.transaction(async db => {
      const { rows: [row] } = await db.query<{ id: string; created: Date }>(
        'INSERT INTO world_chat (account_id, text) VALUES ($1, $2) RETURNING id::text, created_at AS created', [sender.id, text]);
      await db.query('DELETE FROM world_chat WHERE id <= (SELECT id FROM world_chat ORDER BY id DESC OFFSET $1 LIMIT 1)', [CHAT_HISTORY_LIMIT]);
      return { id: row.id, at: row.created.getTime(), senderId: sender.id, nickname: sender.nickname, channel: 'world', text };
    });
  }
}
