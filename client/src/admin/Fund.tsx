import { useCallback, useRef, useState } from 'preact/hooks';
import { townDate, townMonth } from '@lake/shared/town';
import type { FundCosts, SponsorReceipt, SponsorshipInput } from '@lake/shared/town';
import type { AdminApi } from './api';
import { PlayerLookup, usePlayerLookup } from './Players';
import { Confirm, messageOf, Notice, numberText, PageHeading, singleLine, Table, useRead } from './ui';
import type { Mutation } from './ui';

const maxCents = 100_000_000;
const monthPattern = /^20\d{2}-(0[1-9]|1[0-2])$/;
const yuanHint = '金额以人民币元填写，最多两位小数，如 120.50。';

function centsOf(text: string, min: number) {
  const parts = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!parts) return null;
  // Convert the decimal digits directly to cents; never multiply or round a floating-point amount.
  const cents = Number(parts[1] + (parts[2] ?? '').padEnd(2, '0'));
  return Number.isSafeInteger(cents) && cents >= min && cents <= maxCents ? cents : null;
}

function yuan(cents: number) {
  const digits = String(cents).padStart(3, '0');
  return `${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

function validDate(date: string) {
  if (!monthPattern.test(date.slice(0, 7)) || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date > townDate()) return false;
  const time = Date.parse(`${date}T00:00:00+08:00`);
  return Number.isFinite(time) && townDate(time) === date;
}

function Costs({ api, costs, onSave, mutation, loading }: {
  api: AdminApi; costs: FundCosts; onSave: (costs: FundCosts) => void; mutation: Mutation; loading: boolean;
}) {
  const [draft, setDraft] = useState<{ server: string; npc: string } | null>(null);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const fields = draft ?? { server: yuan(costs.serverCents), npc: yuan(costs.npcCents) };

  function save() {
    if (loading || !draft) return;
    setError(''); setSaved(false);
    const serverCents = centsOf(fields.server, 0);
    const npcCents = centsOf(fields.npc, 0);
    if (serverCents === null || npcCents === null) {
      setError('两项费用都需要填写 0 至 100 万元，最多两位小数。');
      return;
    }
    void mutation.run(async () => {
      try {
        onSave(await api.saveCosts({ month: costs.month, serverCents, npcCents }));
        setDraft(null); setSaved(true);
      } catch (error) { setError(messageOf(error)); }
    });
  }

  function edit(field: 'server' | 'npc', value: string) {
    setDraft({ ...fields, [field]: value }); setSaved(false); setError('');
  }

  return <form class="form-stack" onSubmit={event => { event.preventDefault(); save(); }}>
    <h3>{costs.month} 月度费用</h3>
    <fieldset disabled={loading || mutation.busy} class="form-stack">
      <div class="form-grid">
        <label class="field">服务器费用（元）
          <input type="text" inputMode="decimal" required value={fields.server}
            aria-describedby="costs-hint" onInput={event => edit('server', event.currentTarget.value)}/>
        </label>
        <label class="field">AI NPC 费用（元）
          <input type="text" inputMode="decimal" required value={fields.npc}
            aria-describedby="costs-hint" onInput={event => edit('npc', event.currentTarget.value)}/>
        </label>
      </div>
      <p class="muted" id="costs-hint">{yuanHint}</p>
      <div><button type="submit" class="primary" disabled={!draft}>保存月度费用</button></div>
    </fieldset>
    {error && <Notice tone="error">{error}</Notice>}
    {saved && <Notice tone="success">已保存 {costs.month} 的月度费用。</Notice>}
  </form>;
}

type DonationFields = Omit<SponsorshipInput, 'id'>;
type DonationReview = { fields: DonationFields; nickname: string };

export type DonationRetries = Map<string, { id: string; entry: DonationReview }>;
// Compare normalized POST fields, not input text, so 1.0 and 1.00 are the same request.
const donationKey = ({ fields }: DonationReview) => JSON.stringify(fields);

function DonationForm({ api, month, mutation, retries, onReceipt, onViewMonth }: {
  api: AdminApi; month: string; mutation: Mutation; retries: DonationRetries;
  onReceipt: (receipt: SponsorReceipt) => void; onViewMonth: (month: string) => void;
}) {
  const lookup = usePlayerLookup(api);
  const [latest] = useState(() => Array.from(retries.values()).at(-1)?.entry);
  const [selected, setSelected] = useState<{ id: string; nickname: string } | null>(() => latest
    ? { id: latest.fields.accountId, nickname: latest.nickname } : null);
  const [amount, setAmount] = useState(() => latest ? yuan(latest.fields.amountCents) : '');
  const [date, setDate] = useState(() => latest?.fields.paidOn ?? townDate());
  const [anonymous, setAnonymous] = useState(() => latest?.fields.anonymous ?? false);
  const [note, setNote] = useState(() => latest?.fields.note ?? '');
  const [review, setReview] = useState<DonationReview | null>(() => latest ?? null);
  const [receipt, setReceipt] = useState<SponsorReceipt | null>(null);
  const [error, setError] = useState('');
  const amountField = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const locked = mutation.busy || review !== null;

  function prepare() {
    if (locked) return;
    setError(''); setReceipt(null);
    if (!selected) { setError('请先从查找结果中选择赞助玩家。'); return; }
    const cents = centsOf(amount, 1);
    if (cents === null) { setError('赞助金额须为 0.01 至 100 万元，最多两位小数。'); return; }
    if (!validDate(date)) { setError('请填写有效的收款日期，不能晚于今天（北京时间）。'); return; }
    const normalizedNote = singleLine(note, 160);
    if (normalizedNote === null) { setError('备注最多 160 字，不能包含控制字符。'); return; }
    setReview({ nickname: selected.nickname, fields: {
      accountId: selected.id, amountCents: cents, paidOn: date, anonymous, note: normalizedNote || undefined,
    } });
  }

  function record(entry: DonationReview) {
    void mutation.run(async () => {
      setError('');
      const key = donationKey(entry);
      try {
        const previous = retries.get(key);
        if (!previous && typeof globalThis.crypto?.randomUUID !== 'function') {
          throw new Error('当前页面无法生成安全的记账编号，请通过 HTTPS 或本机地址打开管理后台。');
        }
        const id = previous?.id ?? globalThis.crypto.randomUUID();
        retries.delete(key);
        retries.set(key, { id, entry });
        const result = await api.recordDonation({ id, ...entry.fields });
        retries.delete(key);
        setReceipt(result); setReview(null); setSelected(null); setAmount(''); setDate(townDate()); setNote(''); setAnonymous(false);
        heading.current?.focus({ preventScroll: true });
        onReceipt(result);
      } catch (error) { setError(messageOf(error)); }
    });
  }

  const retry = review !== null && retries.has(donationKey(review));
  return <section class="panel" aria-labelledby="donation-heading">
    <div class="section-heading"><div><h2 id="donation-heading" ref={heading} tabIndex={-1}>录入赞助</h2>
      <p>只记录已确认收到的款项，不会发起支付。记录归入收款日期所在月份。</p></div></div>
    <div class="donation-layout">
      <div><h3>选择赞助玩家</h3>
        <PlayerLookup model={lookup} selectedId={selected?.id} disabled={locked} pick onSelect={player => {
          setSelected(player.account); setError(''); amountField.current?.focus();
        }}/>
      </div>
      <div>
        <form class="form-stack" onSubmit={event => { event.preventDefault(); prepare(); }}>
          <h3>收款信息</h3>
          <div class="selected-player">
            {selected ? <>已选：<strong>{selected.nickname}</strong><code class="account-id">{selected.id}</code></>
              : <span class="muted">未选择玩家</span>}
          </div>
          <fieldset disabled={locked} class="form-stack">
            <div class="form-grid">
              <label class="field">收款金额（元）
                <input ref={amountField} type="text" inputMode="decimal" placeholder="例如 120.50" required
                  value={amount} aria-describedby="donation-amount-hint" onInput={event => setAmount(event.currentTarget.value)}/>
              </label>
              <label class="field">收款日期（北京时间）
                <input type="date" required min="2000-01-01" max={townDate()} value={date} onInput={event => setDate(event.currentTarget.value)}/>
              </label>
            </div>
            <p class="muted" id="donation-amount-hint">{yuanHint}</p>
            <label class="field">备注（可选）
              <input type="text" value={note} placeholder="最多 160 字" onInput={event => setNote(event.currentTarget.value)}/>
            </label>
            <label class="check"><input type="checkbox" checked={anonymous}
              onChange={event => setAnonymous(event.currentTarget.checked)}/> 在公开感谢名单上匿名</label>
            <div><button type="submit" class="primary">核对这笔赞助</button></div>
          </fieldset>
        </form>
        {review && <Confirm title="确认记账" busy={mutation.busy} confirmText={retry ? '用同一编号重试' : '确认已收款并记账'}
          backText="返回修改" onConfirm={() => record(review)} onBack={() => {
            setReview(null); setError(''); requestAnimationFrame(() => amountField.current?.focus());
          }}>
          <p><strong>{review.nickname}</strong> · {yuan(review.fields.amountCents)} 元 · {review.fields.paidOn} · {review.fields.anonymous ? '匿名' : '不匿名'}</p>
          <p>备注：{review.fields.note || '无'}</p>
          {retry ? <p>尚未收到成功回执。原样重试会使用同一个记账编号。</p> :
            <p>确认后将写入赞助明细，并由服务器发放当月尚未领取的赞助回报。</p>}
        </Confirm>}
        {!retry && retries.size > 0 && <Notice>还有赞助未收到成功回执。若是同一笔收款，请先核对明细；改动内容会使用新编号。</Notice>}
        {error && <Notice tone="error">{error}</Notice>}
        {receipt && <>
          <Notice tone="success">{receipt.duplicate ? '已核实这笔赞助此前已记账，未重复录入。' : '赞助已记账。'}
            {' '}{receipt.month} · {receipt.grantedGold > 0 ? `该笔发放 ${numberText(receipt.grantedGold)} 金币。` : '该笔未另发金币。'}
          </Notice>
          {receipt.month !== month && <button type="button" disabled={mutation.busy} onClick={() => onViewMonth(receipt.month)}>
            查看 {receipt.month} 明细
          </button>}
        </>}
      </div>
    </div>
  </section>;
}

export function Fund({ api, mutation, retries }: { api: AdminApi; mutation: Mutation; retries: DonationRetries }) {
  const [month, setMonth] = useState(townMonth);
  const [input, setInput] = useState(month);
  const [monthError, setMonthError] = useState('');
  const result = useRead(useCallback((signal: AbortSignal) => api.fund(month, signal), [api, month]));
  const { data, loading, error, reload } = result;

  function viewMonth(value: string) {
    if (mutation.busy) return;
    const next = value.trim();
    if (!monthPattern.test(next)) { setMonthError('请按 YYYY-MM 填写有效月份，例如 2026-01。'); return; }
    setInput(next); setMonthError('');
    if (next === month) reload(); else setMonth(next);
  }

  return <>
    <PageHeading title="小镇基金">设置每月费用、记录到账赞助。单笔金额和备注仅供后台查看。</PageHeading>
    <section class="panel" aria-labelledby="fund-month-heading">
      <h2 id="fund-month-heading">月度账本</h2>
      <form class="form-row" onSubmit={event => { event.preventDefault(); viewMonth(input); }}>
        <label class="field">账本月份（YYYY-MM）
          <input type="text" placeholder="例如 2026-01" required value={input} disabled={mutation.busy}
            onInput={event => { setInput(event.currentTarget.value); setMonthError(''); }}/>
        </label>
        <button type="submit" disabled={mutation.busy}>查看月份</button>
      </form>
      {monthError && <Notice tone="error">{monthError}</Notice>}
      {loading && <Notice>正在读取 {month} 的账本…</Notice>}
      {error && <Notice tone="error">{error}</Notice>}
      {data && <div class="month-details" aria-busy={loading}>
        <p>{data.month} 已收到赞助 <strong>{yuan(data.raisedCents)} 元</strong>。</p>
        <Costs key={data.month} api={api} costs={data} mutation={mutation} loading={loading}
          onSave={costs => result.update(previous => ({ ...previous, ...costs }))}/>
      </div>}
    </section>
    <DonationForm api={api} month={month} mutation={mutation} retries={retries}
      onReceipt={receipt => { if (receipt.month === month) reload(); }} onViewMonth={viewMonth}/>
    <section class="panel" aria-labelledby="donations-heading">
      <h2 id="donations-heading">{month} 赞助明细</h2>
      {data ? (data.donations.length === 0 ? <p class="muted">这个月暂无赞助记录。</p> :
        <Table title={`${month} 赞助明细`} columns={['收款日期', '玩家', '金额（元）', '匿名', '发放金币', '备注']}>
          {data.donations.map(row => <tr key={row.id}>
            <td><time dateTime={row.paidOn}>{row.paidOn}</time></td>
            <th scope="row">{row.nickname}</th><td class="numeric">{yuan(row.amountCents)}</td>
            <td>{row.anonymous ? '是' : '否'}</td><td class="numeric">{numberText(row.grantedGold)}</td>
            <td class="long-text">{row.note || '—'}</td>
          </tr>)}
        </Table>) : <p class="muted">{loading ? '正在读取明细…' : '明细未载入，请重新查看月份。'}</p>}
    </section>
  </>;
}
