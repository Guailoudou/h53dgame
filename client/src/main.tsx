import { render } from 'preact';
import { useState } from 'preact/hooks';
import type { Account, Appearance } from '@lake/shared/online';
import { Help } from './hud';
import { authenticate, findAccount, logout } from './online';
import { playGame } from './play';
import './game.css';

const root = document.querySelector<HTMLElement>('#hud')!;
const view = document.querySelector<HTMLElement>('#view')!;
const starter: Appearance = { species: 'cat', fur: '#e6ac77' };
const browserHint = /MicroMessenger/i.test(navigator.userAgent);
const messageOf = (err: unknown) => err instanceof Error ? err.message : String(err);
let welcome = 0;

function savedAppearance(): Appearance {
  try {
    const a: unknown = JSON.parse(localStorage.getItem('lake.avatar') ?? 'null');
    if (Array.isArray(a) && (a[0] === 'cat' || a[0] === 'rabbit' || a[0] === 'bear') && /^#[0-9a-f]{6}$/i.test(a[1]))
      return { species: a[0], fur: a[1] };
  } catch { /* 浏览器不可用时仍可尝试联机。 */ }
  return starter;
}

function AvatarFields({ appearance, change }: { appearance: Appearance; change: (a: Appearance) => void }) {
  return <div class="avatar-fields">
    <label>动物 <select value={appearance.species} onChange={e => change({ ...appearance, species: e.currentTarget.value as Appearance['species'] })}>
      <option value="cat">猫</option><option value="rabbit">兔</option><option value="bear">熊</option>
    </select></label>
    <label>毛色 <input type="color" value={appearance.fur} onInput={e => change({ ...appearance, fur: e.currentTarget.value })}/></label>
  </div>;
}

function StartScreen({ initialMessage = '', online = false }: { initialMessage?: string; online?: boolean }) {
  const [mode, setMode] = useState<'title' | 'login' | 'register'>(online ? 'login' : 'title');
  const [appearance, setAppearance] = useState(savedAppearance);
  const [account, setAccount] = useState<Account | null>(null);
  const [sound, setSound] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(initialMessage);

  async function run(operation: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setMessage('');
    try { await operation(); }
    catch (err) { setMessage(messageOf(err)); }
    finally { setBusy(false); }
  }
  const enter = (player?: Account) => playGame({ root, view, sound, account: player,
    appearance: player?.appearance ?? appearance, exit: (reason, online) => showTitle(reason, online) });
  const selectOnline = () => {
    setMode('login');
    void run(async () => setAccount(await findAccount()));
  };

  return <div class="shade"><article class="start-screen">
    <small>摸鱼农场 / {mode === 'title' ? '第 1 版试玩' : '联机'}</small>
    <h1>湖边钓鱼</h1>
    {mode === 'title' ? <>
      <p>沿湖岸、码头和木桥钓鱼，去广场西侧买装备，也可以到林间寻宝。广场东侧可下五子棋，联机还能和朋友打 UNO。</p>
      <AvatarFields appearance={appearance} change={setAppearance}/>
      <label><input type="checkbox" checked={sound} onChange={e => setSound(e.currentTarget.checked)}/> 声音</label>
      <div class="start-actions">
        <button disabled={busy} onClick={selectOnline}>进入联机</button>
        <button disabled={busy} onClick={() => void run(() => enter())}>单机试玩</button>
      </div>
      <p class="muted">联机与单机使用独立存档，不覆盖彼此。</p>
      <details><summary>操作说明</summary><Help/></details>
    </> : account ? <>
      <p>欢迎回来，<strong>{account.nickname}</strong>。将从联机存档继续。</p>
      <div class="start-actions">
        <button disabled={busy} onClick={() => void run(() => enter(account))}>进入小镇</button>
        <button disabled={busy} onClick={() => void run(async () => { await logout(); setAccount(null); })}>退出登录</button>
        <button disabled={busy} onClick={() => { setMode('title'); setMessage(''); }}>返回</button>
      </div>
    </> : <>
      <p>{mode === 'login' ? '登录后与朋友在同一张地图里钓鱼。' : '创建账号并选择联机角色。'}</p>
      <form class="account-form" onSubmit={e => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        void run(async () => {
          const player = await authenticate(mode, String(data.get('nickname') ?? ''), String(data.get('password') ?? ''), appearance);
          setAccount(player);
          await enter(player);
        });
      }}>
        <label>昵称 <input name="nickname" autoComplete="username" minLength={2} maxLength={40} required/></label>
        <label>密码 <input key={mode} name="password" type="password" autoComplete={mode === 'register' ? 'new-password' : 'current-password'} minLength={8} maxLength={128} required/></label>
        {mode === 'register' && <AvatarFields appearance={appearance} change={setAppearance}/>}
        <div class="start-actions">
          <button disabled={busy} type="submit">{mode === 'login' ? '登录并进入' : '注册并进入'}</button>
          <button disabled={busy} type="button" onClick={() => { setMessage(''); setMode(mode === 'login' ? 'register' : 'login'); }}>
            {mode === 'login' ? '创建账号' : '已有账号'}
          </button>
          <button disabled={busy} type="button" onClick={() => { setMessage(''); setMode('title'); }}>返回</button>
        </div>
      </form>
    </>}
    {busy && <p role="status">正在连接…</p>}
    {message && <p class="game-notice" role="alert">{message}</p>}
    {browserHint && <p>点右上角，在浏览器打开。</p>}
  </article></div>;
}

function showTitle(message?: string, online?: boolean) {
  render(<StartScreen key={++welcome} initialMessage={message} online={online}/>, root);
}

showTitle();
