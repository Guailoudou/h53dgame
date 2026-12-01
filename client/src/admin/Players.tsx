import { useCallback, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { AdminPlayer, RestrictionEnd, RestrictionInput } from '@lake/shared/town';
import type { AdminApi } from './api';
import { Confirm, integer, labelFor, messageOf, Notice, numberText, PageHeading, singleLine, Table, useRead, When } from './ui';
import type { Mutation } from './ui';

type LookupPosition = { q: string; cursors: (string | undefined)[] };

export function usePlayerLookup(api: AdminApi) {
  const [input, setInput] = useState('');
  const [inputError, setInputError] = useState('');
  const [position, setPosition] = useState<LookupPosition>({ q: '', cursors: [undefined] });
  const { q, cursors } = position;
  const after = cursors.at(-1);
  const request = useCallback((signal: AbortSignal) => api.players(q, after, signal), [api, q, after]);
  const result = useRead(request);

  return {
    ...result, input, inputError, q, page: cursors.length,
    edit(value: string) { setInput(value); setInputError(''); },
    search() {
      const term = singleLine(input, 20);
      if (term === null) { setInputError('昵称搜索最多 20 字，不能包含控制字符。'); return; }
      setInput(term); setInputError('');
      if (term === q && cursors.length === 1) result.reload();
      else setPosition({ q: term, cursors: [undefined] });
    },
    previous() {
      if (cursors.length > 1) setPosition(current => current === position
        ? { q, cursors: cursors.slice(0, -1) } : current);
    },
    next() {
      const cursor = result.data?.next;
      if (cursor && cursor !== after) setPosition(current => current === position
        ? { q, cursors: [...cursors, cursor] } : current);
    },
  };
}

export function PlayerLookup({ model, onSelect, selectedId, disabled, pick = false }: {
  model: ReturnType<typeof usePlayerLookup>; onSelect: (player: AdminPlayer) => void;
  selectedId?: string; disabled: boolean; pick?: boolean;
}) {
  const { data, loading, error, inputError, page, q } = model;
  const buttonText = pick ? '选择' : '查看';
  return <div class="lookup">
    <form class="form-row" onSubmit={event => { event.preventDefault(); if (!disabled) model.search(); }}>
      <label class="field grow">玩家昵称
        <input type="search" enterKeyHint="search" value={model.input} placeholder="留空查找全部玩家"
          aria-invalid={!!inputError} onInput={event => model.edit(event.currentTarget.value)} disabled={disabled}/>
      </label>
      <button type="submit" class="primary" disabled={disabled}>查找</button>
    </form>
    {inputError && <Notice tone="error">{inputError}</Notice>}
    {loading && <Notice>正在查找玩家…</Notice>}
    {error && <Notice tone="error">{error}</Notice>}
    <div aria-busy={loading}>
      {data && (data.players.length > 0 ? <Table title="玩家查找结果" compact columns={['昵称', '连接', '操作']}>
        {data.players.map(player => {
          const selected = selectedId === player.account.id;
          return <tr key={player.account.id} class={selected ? 'selected-row' : undefined}>
            <th scope="row">{player.account.nickname}</th>
            <td><span class={player.online ? 'online' : 'muted'}>{player.online ? '在线' : '离线'}</span></td>
            <td><button type="button" class="small" aria-pressed={selected} aria-label={`${buttonText}玩家：${player.account.nickname}`}
              disabled={disabled || loading} onClick={() => onSelect(player)}>{buttonText}</button></td>
          </tr>;
        })}
      </Table> : !loading && <Notice>没有找到玩家。</Notice>)}
    </div>
    <div class="pagination">
      <span class="muted" aria-live="polite">{q ? `“${q}”` : '全部玩家'} · 第 {page} 页</span>
      <div class="actions">
        <button type="button" class="small" disabled={disabled || loading || page === 1} onClick={model.previous}>上一页</button>
        <button type="button" class="small" disabled={disabled || loading || !data?.next} onClick={model.next}>下一页</button>
      </div>
    </div>
  </div>;
}

const actions = { mute: '禁言', ban: '封号', kick: '踢下线' } as const;
type Action = keyof typeof actions;
type Moderation = RestrictionInput | { kind: 'kick'; reason?: string };

function Restriction({ until }: { until: RestrictionEnd }) {
  if (until === 'permanent') return <span class="restriction">永久</span>;
  if (until === null || until <= Date.now()) return <span class="muted">无</span>;
  return <span class="restriction">至 <When at={until}/></span>;
}

function actionText(input: Moderation) {
  if (input.kind === 'kick') return '踢下线';
  if (input.minutes === null) return `解除${actions[input.kind]}`;
  return input.minutes === 'permanent' ? `永久${actions[input.kind]}` : `${actions[input.kind]} ${input.minutes} 分钟`;
}

function PlayerDetail({ api, player, mutation, onUpdate }: {
  api: AdminApi; player: AdminPlayer; mutation: Mutation; onUpdate: (patch: Partial<AdminPlayer>) => void;
}) {
  const [kind, setKind] = useState<Action>('mute');
  const [duration, setDuration] = useState('timed');
  const [minutes, setMinutes] = useState('60');
  const [reason, setReason] = useState('');
  const [review, setReview] = useState<Moderation | null>(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const prepare = useRef<HTMLButtonElement>(null);
  const id = player.account.id;
  useLayoutEffect(() => { heading.current?.focus(); }, []);

  function prepareAction() {
    if (mutation.busy || review) return;
    setError(''); setSuccess('');
    const note = singleLine(reason, 160);
    if (note === null) { setError('原因最多 160 字，不能包含控制字符。'); return; }
    const why = note || undefined;
    if (kind === 'kick') { setReview({ kind, reason: why }); return; }
    if (duration === 'clear') { setReview({ kind, minutes: null, reason: why }); return; }
    if (duration === 'permanent') { setReview({ kind, minutes: 'permanent', reason: why }); return; }
    const value = integer(minutes, 1, 525_600);
    if (value === null) { setError('时长必须为 1 至 525600 的整数分钟。'); return; }
    setReview({ kind, minutes: value, reason: why });
  }

  function apply(input: Moderation) {
    void mutation.run(async () => {
      setError(''); setSuccess('');
      try {
        if (input.kind === 'kick') {
          const { kicked } = await api.kick(id, { reason: input.reason });
          onUpdate({ online: false });
          setSuccess(kicked ? '已踢下线。' : '玩家当前没有可断开的联机连接。');
        } else {
          const restrictions = await api.restriction(id, input);
          onUpdate(restrictions.banUntil === null ? restrictions : { ...restrictions, online: false });
          setSuccess(`已保存：${actionText(input)}。`);
        }
        setReview(null); setReason('');
        heading.current?.focus({ preventScroll: true });
      } catch (error) { setError(messageOf(error)); }
    });
  }

  return <section class="panel" aria-labelledby="player-detail">
    <div class="section-heading"><h2 id="player-detail" ref={heading} tabIndex={-1}>{player.account.nickname}</h2>
      <span class={player.online ? 'online' : 'muted'}>{player.online ? '在线' : '离线'}</span>
    </div>
    <code class="account-id">{id}</code>
    <dl class="details">
      <div><dt>金币余额</dt><dd>{numberText(player.coins)}</dd></div>
      <div><dt>累计钓获</dt><dd>{numberText(player.totalCaught)}</dd></div>
      <div><dt>已开宝箱</dt><dd>{numberText(player.openedCount)}</dd></div>
      <div><dt>注册时间</dt><dd><When at={player.createdAt}/></dd></div>
      <div><dt>禁言状态</dt><dd><Restriction until={player.muteUntil}/></dd></div>
      <div><dt>封号状态</dt><dd><Restriction until={player.banUntil}/></dd></div>
    </dl>
    <h3>账号管理</h3>
    <form onSubmit={event => { event.preventDefault(); prepareAction(); }}>
      <fieldset disabled={mutation.busy || review !== null} class="form-stack">
        <div class="form-grid">
          <label class="field">操作
            <select value={kind} onChange={event => setKind(event.currentTarget.value as Action)}>
              <option value="mute">禁言</option><option value="ban">封号</option><option value="kick">踢下线</option>
            </select>
          </label>
          {kind !== 'kick' && <label class="field">期限
            <select value={duration} onChange={event => setDuration(event.currentTarget.value)}>
              <option value="timed">限时</option><option value="permanent">永久</option><option value="clear">解除限制</option>
            </select>
          </label>}
        </div>
        {kind !== 'kick' && duration === 'timed' && <label class="field">时长（分钟）
          <input type="text" inputMode="numeric" required value={minutes} onInput={event => setMinutes(event.currentTarget.value)}/>
        </label>}
        <label class="field">原因（可选）
          <input type="text" value={reason} onInput={event => setReason(event.currentTarget.value)}/>
        </label>
        <div><button type="submit" ref={prepare}>核对操作</button></div>
      </fieldset>
    </form>
    {review && <Confirm title="确认账号操作" busy={mutation.busy} confirmText="确认执行" backText="取消"
      danger={review.kind === 'kick' || (review.kind === 'ban' && review.minutes !== null)}
      onConfirm={() => apply(review)} onBack={() => { setReview(null); setError(''); requestAnimationFrame(() => prepare.current?.focus()); }}>
      <p>对 <strong>{player.account.nickname}</strong> 执行：{actionText(review)}。</p>
      {review.reason && <p>原因：{review.reason}</p>}
    </Confirm>}
    {error && <Notice tone="error">{error}</Notice>}
    {success && <Notice tone="success">{success}</Notice>}
  </section>;
}

const eventLabels: Record<string, string> = {
  fishing: '钓鱼', fish_caught: '钓获', treasure: '寻宝', chest_opened: '开宝箱', shop: '商店购买',
  sell_fish: '出售鱼获', equipment: '装备', hotbar: '快捷栏调整', wave: '挥手',
  drop: '丢弃物品', pickup: '拾取物品', sponsor_reward: '领取赞助回报',
  gomoku_win: '五子棋获胜', gomoku_loss: '五子棋落败', gomoku_draw: '五子棋和局',
  uno_win: 'UNO 获胜', uno_loss: 'UNO 落败', uno_draw: 'UNO 和局',
};
const goldLabels: Record<string, string> = { ...eventLabels, sponsor: '赞助回报', newbie: '初始金币', progress_update: '存档更新' };

function History({ api, player }: { api: AdminApi; player: AdminPlayer }) {
  const id = player.account.id;
  const { data, loading, error, reload } = useRead(useCallback((signal: AbortSignal) => api.history(id, signal), [api, id]));
  return <section class="panel" aria-labelledby="history-heading">
    <div class="section-heading"><div><h2 id="history-heading">玩家记录</h2><p>{player.account.nickname}</p></div>
      <button type="button" disabled={loading} onClick={reload}>刷新记录</button>
    </div>
    {loading && <Notice>正在读取玩家记录…</Notice>}
    {error && <Notice tone="error">{error}</Notice>}
    {data && <div class="history-layout" aria-busy={loading}>
      <div><h3>游戏事件</h3>{data.events.length === 0 ? <p class="muted">暂无游戏事件。</p> :
        <Table title="游戏事件" columns={['时间', '事件', '关联记录']}>
          {data.events.map((row, index) => <tr key={index}>
            <td><When at={row.at}/></td><td>{labelFor(row.kind, eventLabels)}</td><td>{row.ref ?? '—'}</td>
          </tr>)}
        </Table>}
      </div>
      <div><h3>金币流水</h3>{data.ledger.length === 0 ? <p class="muted">暂无金币流水。</p> :
        <Table title="金币流水" columns={['时间', '变动', '余额', '原因', '关联记录']}>
          {data.ledger.map((row, index) => <tr key={index}>
            <td><When at={row.at}/></td><td class="numeric">{row.delta > 0 ? '+' : ''}{numberText(row.delta)}</td>
            <td class="numeric">{numberText(row.balance)}</td><td>{labelFor(row.reason, goldLabels)}</td><td>{row.ref ?? '—'}</td>
          </tr>)}
        </Table>}
      </div>
    </div>}
  </section>;
}

export function Players({ api, mutation }: { api: AdminApi; mutation: Mutation }) {
  const model = usePlayerLookup(api);
  const [selected, setSelected] = useState<AdminPlayer | null>(null);
  const player = selected && (model.data?.players.find(row => row.account.id === selected.account.id) ?? selected);
  // Retain refreshed details even when the lookup moves to another page.
  useLayoutEffect(() => {
    if (player !== selected) setSelected(current => current === selected ? player : current);
  }, [player, selected]);

  return <>
    <PageHeading title="玩家管理">按昵称查找玩家，查看存档与金币流水，或处理联机违规。</PageHeading>
    <div class="player-layout">
      <section class="panel" aria-labelledby="lookup-heading">
        <h2 id="lookup-heading">查找玩家</h2>
        <PlayerLookup model={model} selectedId={player?.account.id} disabled={mutation.busy} onSelect={setSelected}/>
      </section>
      {player ? <PlayerDetail key={player.account.id} api={api} player={player} mutation={mutation} onUpdate={patch => {
        const updated = { ...player, ...patch };
        setSelected(updated);
        model.update(data => ({ ...data, players: data.players.map(row => row.account.id === player.account.id ? { ...row, ...patch } : row) }));
        model.reload();
      }}/> : <section class="panel empty-panel"><h2>玩家详情</h2><p>在查找结果中选择玩家，即可查看资料并管理账号。</p></section>}
    </div>
    {player && <History key={player.account.id} api={api} player={player}/>}
  </>;
}
