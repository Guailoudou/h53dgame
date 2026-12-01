import { useEffect, useRef, useState } from 'preact/hooks';
import { CHAT_LIMIT, sponsorEmotes } from '@lake/shared/town';
import type { ChatChannel, ChatInput, ChatLine, PublicFund, PublicThanks, TownReply } from '@lake/shared/town';

const channelName = { nearby: '附近', world: '全服' };
const channelKey = 'lake.chatChannel';
const dayTime = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
function startChannel(): ChatChannel {
  try { return localStorage.getItem(channelKey) === 'world' ? 'world' : 'nearby'; }
  catch { return 'nearby'; }
}

export function ChatPanel({ lines, ready, send }: {
  lines: readonly ChatLine[]; ready: boolean; send: (input: ChatInput) => Promise<TownReply>;
}) {
  const [channel, setChannel] = useState<ChatChannel>(startChannel);
  const [value, setValue] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const composing = useRef(false), sending = useRef(false), log = useRef<HTMLOListElement>(null);
  const shown = lines.filter(line => line.channel === channel);
  useEffect(() => { if (log.current) log.current.scrollTop = log.current.scrollHeight; }, [channel, shown.at(-1)?.id]);
  function choose(next: ChatChannel) {
    setChannel(next); setError('');
    try { localStorage.setItem(channelKey, next); } catch { /* optional preference */ }
  }
  async function submit() {
    const text = value.trim();
    if (!ready || !text || composing.current || sending.current) return;
    if ([...text].length > CHAT_LIMIT) { setError('单条消息最多 100 字'); return; }
    sending.current = true; setBusy(true); setError('');
    try {
      const reply = await send({ channel, text });
      if (reply.error) setError(reply.error); else setValue('');
    } finally { sending.current = false; setBusy(false); }
  }
  return <section class="town-chat">
    <div class="filters" aria-label="聊天频道">
      {(['nearby', 'world'] as const).map(which => <button key={which} type="button" disabled={busy}
        aria-pressed={which === channel} onClick={() => choose(which)}>{channelName[which]}</button>)}
      <small>{channel === 'nearby' ? '20 米内可见 · 不保存历史' : '全服可见 · 保留最近 200 条'}</small>
    </div>
    <ol class="town-chat-log" ref={log} aria-label={`${channelName[channel]}聊天记录`}>
      {!shown.length && <li class="town-muted">还没有消息。</li>}
      {shown.map(line => <li key={`${line.channel}:${line.id}`}><time>{dayTime.format(line.at)}</time> <strong>{line.nickname}</strong><span>{line.text}</span></li>)}
    </ol>
    <form class="town-chat-form" onSubmit={e => { e.preventDefault(); void submit(); }}>
      <input type="text" aria-label="聊天消息" placeholder={`向${channelName[channel]}说一句…`} maxLength={CHAT_LIMIT * 2} value={value}
        autoComplete="off" readOnly={busy} onInput={e => setValue(e.currentTarget.value)}
        onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
        onKeyDown={e => { if (e.key === 'Enter' && (e.isComposing || e.keyCode === 229 || composing.current)) e.preventDefault(); }}/>
      <button disabled={!ready || busy || !value.trim()}>发送</button>
    </form>
    {(error || !ready) && <p role="status" class="game-notice">{error || '连接中，恢复后即可发言'}</p>}
  </section>;
}

const yuan = (cents: number) => `¥${(cents / 100).toFixed(2)}`;
export function FundBoard({ fund, openThanks }: { fund: PublicFund; openThanks: () => void }) {
  const target = fund.serverCents + fund.npcCents;
  const percent = target > 0 ? Math.floor(fund.raisedCents * 100 / target) : 0;
  return <section class="town-fund" aria-label="小镇基金">
    <h2>{fund.month} 小镇基金</h2>
    <dl><div><dt>服务器费用</dt><dd>{yuan(fund.serverCents)}</dd></div>
      <div><dt>AI NPC 费用</dt><dd>{yuan(fund.npcCents)}</dd></div>
      <div><dt>本月已筹</dt><dd>{yuan(fund.raisedCents)}</dd></div></dl>
    {target > 0 ? <label class="fund-meter">本月进度 · {percent}%
      <progress value={Math.min(fund.raisedCents, target)} max={target}/></label> : <p class="town-muted">本月预算尚未设定。</p>}
    <p class="town-muted">只公示费用与筹款总额，不显示个人金额。</p>
    <button onClick={openThanks}>查看感谢墙</button>
  </section>;
}

export function ThanksWall({ entries }: { entries: readonly PublicThanks[] }) {
  return <section aria-label="感谢墙">
    <p>感谢一起维持小镇的朋友。名单按到账日期展示，可匿名，不显示个人金额。</p>
    {entries.length ? <ul class="thanks-wall">{entries.map((row, i) => <li key={i}>
      <strong>{row.name}</strong><time dateTime={row.paidOn}>{row.paidOn}</time>
    </li>)}</ul> : <p class="town-muted">暂时还没有赞助记录。</p>}
  </section>;
}

export function EmotePicker({ months, ready, send }: {
  months: readonly string[]; ready: boolean; send: (id: string) => Promise<TownReply>;
}) {
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const sending = useRef(false);
  async function pick(id: string) {
    if (!ready || sending.current) return;
    sending.current = true; setBusy(true); setError('');
    try { setError((await send(id)).error ?? '已展示给附近玩家'); }
    finally { sending.current = false; setBusy(false); }
  }
  return <section class="town-emotes">
    <p>当月赞助解锁整套表情，解锁后可一直使用。表情展示给 20 米内玩家。</p>
    {!months.length && <p class="town-muted">还没有解锁赞助表情。</p>}
    {months.map(month => <fieldset key={month}><legend>{month}</legend>{sponsorEmotes(month).map(emote =>
      <button key={emote.id} disabled={busy || !ready} onClick={() => void pick(emote.id)}>
        <b aria-hidden="true">{emote.symbol}</b> {emote.label}
      </button>)}</fieldset>)}
    {error && <p role="status" class="game-notice">{error}</p>}
  </section>;
}
