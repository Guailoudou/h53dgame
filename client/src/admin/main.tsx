import { render } from 'preact';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { AdminError, checkSession, createAdminApi, login, logout } from './api';
import { Fund } from './Fund';
import type { DonationRetries } from './Fund';
import { Audit, Settings } from './Maintenance';
import { Players } from './Players';
import { messageOf, Notice, useMutation } from './ui';
import './admin.css';

type Gate = { phase: 'checking' } | { phase: 'login'; message?: string }
  | { phase: 'unavailable'; message: string } | { phase: 'ready' };

function Brand() {
  return <div class="brand"><span>摸鱼农场</span><strong>小镇管理台</strong></div>;
}

function Login({ message, onLogin, onUnavailable }: {
  message?: string; onLogin: () => void; onUnavailable: (message: string) => void;
}) {
  const passwordField = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const mutation = useMutation();
  useLayoutEffect(() => { passwordField.current?.focus(); }, []);

  async function signIn() {
    const field = passwordField.current;
    if (!field?.value) return;
    await mutation.run(async () => {
      const password = field.value;
      field.value = '';
      setError('');
      try { await login(password); onLogin(); }
      catch (error) {
        if (error instanceof AdminError && error.status === 503) onUnavailable(error.message);
        else setError(messageOf(error));
      }
    });
    requestAnimationFrame(() => passwordField.current?.focus());
  }

  return <>
    <h1>服主登录</h1>
    <p class="muted">这是私有管理入口，请输入服主口令。玩家账号不能用于登录。</p>
    {message && <Notice>{message}</Notice>}
    <form class="form-stack login-form" method="post" onSubmit={event => { event.preventDefault(); void signIn(); }}>
      <label class="field">服主口令
        <input ref={passwordField} name="owner-password" type="password" autoComplete="current-password" required disabled={mutation.busy}
          onInput={() => setError('')}/>
      </label>
      {error && <Notice tone="error">{error}</Notice>}
      <button type="submit" class="primary" disabled={mutation.busy}>{mutation.busy ? '正在登录…' : '登录管理台'}</button>
    </form>
  </>;
}

const pages = { players: '玩家管理', settings: '小镇设置', fund: '小镇基金', audit: '操作审计' } as const;
type Page = keyof typeof pages;

function Workbench({ onExpired, onLogout, retries }: {
  onExpired: () => void; onLogout: () => void; retries: DonationRetries;
}) {
  const [page, setPage] = useState<Page>('players');
  const [logoutError, setLogoutError] = useState('');
  const mutation = useMutation();
  const content = useRef<HTMLElement>(null);
  const active = useRef(true);
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  useLayoutEffect(() => { content.current?.focus({ preventScroll: true }); }, [page]);
  const api = useMemo(() => createAdminApi(() => { if (active.current) onExpired(); }), [onExpired]);

  function signOut() {
    void mutation.run(async () => {
      setLogoutError('');
      try { await logout(); onLogout(); }
      catch (error) {
        if (error instanceof AdminError && error.status === 401) onLogout();
        else setLogoutError(`未能确认退出：${messageOf(error)}`);
      }
    });
  }

  return <>
    <a class="skip-link" href="#admin-content">跳到管理内容</a>
    <header class="site-header">
      <div class="shell header-inner">
        <Brand/>
        <div class="header-actions"><span class="private-label">服主已登录</span>
          <button type="button" class="signout" onClick={signOut} disabled={mutation.busy}>退出登录</button>
        </div>
      </div>
    </header>
    <nav class="navigation" aria-label="管理页面">
      <div class="shell nav-inner">
        {(Object.keys(pages) as Page[]).map(key => <button type="button" key={key}
          aria-current={page === key ? 'page' : undefined} disabled={mutation.busy}
          onClick={() => setPage(key)}>{pages[key]}</button>)}
      </div>
    </nav>
    <main class="shell workspace" id="admin-content" ref={content} tabIndex={-1} aria-label={pages[page]}>
      {logoutError && <Notice tone="error">{logoutError}</Notice>}
      {page === 'players' && <Players api={api} mutation={mutation}/>}
      {page === 'settings' && <Settings api={api} mutation={mutation}/>}
      {page === 'fund' && <Fund api={api} mutation={mutation} retries={retries}/>}
      {page === 'audit' && <Audit api={api}/>}
    </main>
    <footer class="shell footer">仅供服主使用 · 界面日期和时间以北京时间显示</footer>
  </>;
}

function App() {
  const [gate, setGate] = useState<Gate>({ phase: 'checking' });
  const [attempt, setAttempt] = useState(0);
  // Keep pending sponsorship requests in memory, including across a session renewal.
  const retries = useRef<DonationRetries>(new Map());
  const onExpired = useCallback(() => setGate({ phase: 'login', message: '管理会话已失效，请重新登录。' }), []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void checkSession(signal).then(
      () => { if (!signal.aborted) setGate({ phase: 'ready' }); },
      error => {
        if (signal.aborted) return;
        if (error instanceof AdminError && error.status === 401) setGate({ phase: 'login' });
        else setGate({ phase: 'unavailable', message: messageOf(error) });
      },
    );
    return () => controller.abort();
  }, [attempt]);

  if (gate.phase === 'ready') return <Workbench onExpired={onExpired} retries={retries.current}
    onLogout={() => { retries.current.clear(); setGate({ phase: 'login', message: '已退出登录。' }); }}/>;

  return <main class="gate">
    <header class="gate-header"><Brand/><span class="private-label">私有入口</span></header>
    <section class="panel gate-panel">
      {gate.phase === 'checking' ? <><h1>管理后台</h1><Notice>正在检查登录状态…</Notice></>
        : gate.phase === 'unavailable' ? <>
          <h1>管理服务暂不可用</h1><Notice tone="error">{gate.message}</Notice>
          <button type="button" onClick={() => { setGate({ phase: 'checking' }); setAttempt(value => value + 1); }}>重新检查</button>
        </> : <Login message={gate.message} onLogin={() => setGate({ phase: 'ready' })}
          onUnavailable={message => setGate({ phase: 'unavailable', message })}/>}
    </section>
  </main>;
}

render(<App/>, document.getElementById('admin')!);
