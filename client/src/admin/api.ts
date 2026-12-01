import type {
  AdminFund, AdminPlayers, AuditEntry, FundCosts, PlayerHistory, RestrictionInput, Restrictions,
  SponsorReceipt, SponsorshipInput, TownSettings,
} from '@lake/shared/town';

const prefix = '/online/api/admin';
type Options = { signal?: AbortSignal; body?: object };

export class AdminError extends Error {
  constructor(message: string, readonly status?: number) { super(message); }
}

async function request(path: string, { signal, body }: Options = {}) {
  const timeout = AbortSignal.timeout(15_000);
  let response: Response;
  try {
    response = await fetch(prefix + path, {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      credentials: 'same-origin', mode: 'same-origin', cache: 'no-store', redirect: 'error',
      method: body === undefined ? 'GET' : 'POST',
      headers: body === undefined ? { Accept: 'application/json' }
        : { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new AdminError(timeout.aborted
      ? '管理请求超时，请核对操作结果后再试。'
      : '无法连接管理服务，请检查网络连接。');
  }
  if (response.ok) return response;

  let message = response.status === 401 ? '身份验证失败。' : response.status >= 500
    ? '未收到管理服务的确认，请确认游戏后端正在运行后重试。' : `管理请求失败（HTTP ${response.status}）。`;
  try {
    const data: unknown = await response.json();
    if (data && typeof data === 'object' && 'error' in data && typeof data.error === 'string' && data.error.trim()) {
      message = data.error;
    }
  } catch (error) {
    if (signal?.aborted) throw error;
  }
  throw new AdminError(message, response.status);
}

async function json<T>(path: string, options?: Options): Promise<T> {
  const response = await request(path, options);
  try {
    const data: unknown = await response.json();
    if (data && typeof data === 'object' && !Array.isArray(data)) return data as T;
  } catch (error) {
    if (options?.signal?.aborted) throw error;
  }
  throw new AdminError('管理接口返回了无法读取的数据，请检查接口配置。');
}

async function authenticate(path: string, options: Options) {
  const result = await json<{ authenticated: true }>(path, options);
  if (result.authenticated !== true) throw new AdminError('未收到有效的登录状态。');
}

export const checkSession = (signal: AbortSignal) => authenticate('/session', { signal });
export const login = (password: string) => authenticate('/login', { body: { password } });
export async function logout() {
  const response = await request('/logout', { body: {} });
  if (response.status !== 204) throw new AdminError('无法确认已退出登录，请重试。');
}

export function createAdminApi(onExpired: () => void) {
  const call = async <T>(path: string, options?: Options): Promise<T> => {
    try { return await json<T>(path, options); }
    catch (error) {
      if (error instanceof AdminError && error.status === 401 && !options?.signal?.aborted) onExpired();
      throw error;
    }
  };
  const player = (id: string) => `/players/${encodeURIComponent(id)}`;
  return {
    players(q: string, after: string | undefined, signal: AbortSignal) {
      const query = new URLSearchParams({ q });
      if (after !== undefined) query.set('after', after);
      return call<AdminPlayers>(`/players?${query}`, { signal });
    },
    history: (id: string, signal: AbortSignal) => call<PlayerHistory>(`${player(id)}/history`, { signal }),
    restriction: (id: string, body: RestrictionInput) => call<Restrictions>(`${player(id)}/restriction`, { body }),
    kick: (id: string, body: { reason?: string }) => call<{ kicked: boolean }>(`${player(id)}/kick`, { body }),
    settings: (signal: AbortSignal) => call<TownSettings>('/settings', { signal }),
    saveSettings: (body: TownSettings) => call<TownSettings>('/settings', { body }),
    fund: (month: string, signal: AbortSignal) => call<AdminFund>(`/fund?${new URLSearchParams({ month })}`, { signal }),
    saveCosts: (body: FundCosts) => call<FundCosts>('/fund/costs', { body }),
    async recordDonation(body: SponsorshipInput) {
      const receipt = await call<SponsorReceipt>('/fund/donations', { body });
      if (receipt.month !== body.paidOn.slice(0, 7) || typeof receipt.duplicate !== 'boolean'
          || !Number.isSafeInteger(receipt.grantedGold) || receipt.grantedGold < 0) {
        throw new AdminError('未收到有效的赞助回执。');
      }
      return receipt;
    },
    audit: (signal: AbortSignal) => call<{ entries: AuditEntry[] }>('/audit', { signal }),
  };
}

export type AdminApi = ReturnType<typeof createAdminApi>;
