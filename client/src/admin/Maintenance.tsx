import { useCallback, useState } from 'preact/hooks';
import type { AuditEntry, TownSettings } from '@lake/shared/town';
import type { AdminApi } from './api';
import { integer, labelFor, messageOf, Notice, PageHeading, singleLine, Table, useRead, When } from './ui';
import type { Mutation } from './ui';

export function Settings({ api, mutation }: { api: AdminApi; mutation: Mutation }) {
  const source = useRead(useCallback((signal: AbortSignal) => api.settings(signal), [api]));
  const { data, error, loading, reload } = source;
  const [draft, setDraft] = useState<{ gold: string; words: string } | null>(null);
  const [saveError, setSaveError] = useState('');
  const [saved, setSaved] = useState(false);
  const fields = draft ?? (data ? { gold: String(data.sponsorGold), words: data.blockedWords.join('\n') } : null);

  function edit(field: 'gold' | 'words', value: string) {
    if (!fields) return;
    setDraft({ ...fields, [field]: value }); setSaveError(''); setSaved(false);
  }

  function save() {
    if (!draft || loading || !data) return;
    setSaveError(''); setSaved(false);
    const sponsorGold = integer(draft.gold, 1, 100_000);
    if (sponsorGold === null) { setSaveError('赞助金币须为 1 至 100000 的整数。'); return; }
    const words = new Set<string>();
    for (const line of draft.words.split('\n')) {
      const word = singleLine(line, 24);
      if (word === null) { setSaveError('每条屏蔽词最多 24 字，不能包含控制字符。'); return; }
      if (word) words.add(word);
    }
    if (words.size > 40) { setSaveError('最多保存 40 条屏蔽词。'); return; }
    const input: TownSettings = { sponsorGold, blockedWords: [...words] };
    void mutation.run(async () => {
      try {
        const updated = await api.saveSettings(input);
        source.update(() => updated);
        setDraft(null); setSaved(true);
      } catch (error) { setSaveError(messageOf(error)); }
    });
  }

  return <>
    <PageHeading title="小镇设置">调整当月首次赞助的金币回报，以及聊天使用的屏蔽词。</PageHeading>
    <section class="panel narrow-panel" aria-labelledby="settings-heading">
      <h2 id="settings-heading">赞助与聊天</h2>
      {loading && <Notice>正在读取设置…</Notice>}
      {error && <><Notice tone="error">{error}</Notice><button type="button" onClick={reload}>重新读取设置</button></>}
      {fields && <form class="form-stack" onSubmit={event => { event.preventDefault(); save(); }}>
        <fieldset class="form-stack" disabled={loading || mutation.busy}>
          <label class="field short-field">赞助回报（金币）
            <input type="text" inputMode="numeric" required value={fields.gold} aria-describedby="gold-hint"
              onInput={event => edit('gold', event.currentTarget.value)}/>
          </label>
          <p class="muted" id="gold-hint">1 至 100000 的整数，同一玩家每月最多获得一次，不随赞助金额变化。</p>
          <label class="field">聊天屏蔽词
            <textarea rows={8} value={fields.words} spellcheck={false} aria-describedby="words-hint"
              onInput={event => edit('words', event.currentTarget.value)}/>
          </label>
          <p class="muted" id="words-hint">每行一个词，最多 40 条，每条最多 24 字。忽略空行和重复项；留空保存会清空列表。</p>
          <div><button type="submit" class="primary" disabled={!draft}>保存设置</button></div>
        </fieldset>
        {saveError && <Notice tone="error">{saveError}</Notice>}
        {saved && <Notice tone="success">已保存小镇设置。</Notice>}
      </form>}
    </section>
  </>;
}

const auditLabels: Record<string, string> = {
  mute: '禁言管理', ban: '封号管理', kick: '踢下线',
  settings: '修改设置', fund_costs: '更新月度费用', sponsorship: '赞助记账',
};

export function Audit({ api }: { api: AdminApi }) {
  const { data, loading, error, reload } = useRead(useCallback((signal: AbortSignal) => api.audit(signal), [api]));
  const entries: AuditEntry[] | undefined = data?.entries;
  return <>
    <PageHeading title="操作审计">查看后台近期的账号管理、设置调整和基金记账记录。</PageHeading>
    <section class="panel" aria-labelledby="audit-heading">
      <div class="section-heading"><h2 id="audit-heading">近期操作</h2>
        <button type="button" disabled={loading} onClick={reload}>刷新审计记录</button>
      </div>
      {loading && <Notice>正在读取审计记录…</Notice>}
      {error && <Notice tone="error">{error}</Notice>}
      {entries && (entries.length === 0 ? <p class="muted">暂无审计记录。</p> :
        <Table title="操作审计" columns={['时间（北京时间）', '操作', '玩家', '详情']}>
          {entries.map((row, index) => <tr key={index}>
            <td><When at={row.at}/></td><td>{labelFor(row.action, auditLabels)}</td>
            <td>{row.player ?? '—'}</td><td class="long-text">{row.detail || '—'}</td>
          </tr>)}
        </Table>)}
    </section>
  </>;
}
