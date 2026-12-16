import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowLeft, Check, ExternalLink, Loader2, MessageCircle, Power, QrCode, RefreshCw, Save, Send, ShieldCheck, Search } from 'lucide-react';
import {
  MESSAGE_PLATFORMS, connectMessagePlatform, getMessagePlatformSnapshot, loadMessagePlatforms,
  requestMessagePlatform, saveMessagePlatform, stopMessagePlatform, subscribeMessagePlatforms,
  type MessagePlatformConfig, type MessagePlatformId,
} from '@/lib/messagePlatforms';
import { useStore } from '@/store/useStore';
import { DEFAULT_LOCALE } from '@/lib/i18n';
import { tauriAvailable } from '@/lib/tauri';
import { formatWorkspaceDisplayName } from '@/lib/workspaceHistory';
import './MessagePlatformsPanel.css';

const inputClass = 'w-full rounded-md border border-border bg-bg px-3 py-2.5 text-sm text-fg outline-none focus:border-accent placeholder:text-fg-faint';
const buttonClass = 'inline-flex items-center justify-center gap-2 rounded-md border border-border bg-panel-2 px-3 py-2 text-xs text-fg-dim hover:border-accent hover:text-fg disabled:cursor-not-allowed disabled:opacity-50';
const statusLabels = (isZh: boolean) => isZh
  ? { stopped: '已停止', connecting: '连接中', connected: '已连接', error: '连接失败' }
  : { stopped: 'Stopped', connecting: 'Connecting', connected: 'Connected', error: 'Error' };

export default function MessagePlatformsPanel({ onClose }: { onClose: () => void }) {
  const snapshot = useSyncExternalStore(subscribeMessagePlatforms, getMessagePlatformSnapshot);
  const locale = useStore((s) => s.locale) ?? DEFAULT_LOCALE;
  const isZh = locale === 'zh-CN';
  const statusLabel = statusLabels(isZh);
  const workspaces = useStore((s) => s.workspaces);
  const activeWorkspaceId = useStore((s) => s.activeWorkspaceId);
  const [selected, setSelected] = useState<MessagePlatformId>('feishu');
  const [query, setQuery] = useState('');
  const initial = snapshot.configs.find((c) => c.id === 'feishu')!;
  const [draft, setDraft] = useState<MessagePlatformConfig>({ ...initial, workspaceId: initial.workspaceId || activeWorkspaceId || '' });
  const [secret, setSecret] = useState('');
  const [signingSecret, setSigningSecret] = useState('');
  const [users, setUsers] = useState(initial.allowedUsers.join('\n'));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [qr, setQr] = useState<{ qrcode: string; image: string; url: string } | null>(null);
  const [qrStatus, setQrStatus] = useState('');
  const panel = useRef<HTMLElement>(null);
  const platform = MESSAGE_PLATFORMS.find((p) => p.id === selected)!;
  const status = snapshot.statuses[selected];
  const notificationOnly = selected === 'wecom' || selected === 'dingtalk';

  useEffect(() => {
    if (tauriAvailable()) void loadMessagePlatforms().catch((err) => setError(String(err)));
    panel.current?.focus();
  }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !busy) onClose();
    };
    const element = panel.current;
    element?.addEventListener('keydown', onKey);
    return () => { element?.removeEventListener('keydown', onKey); };
  }, [onClose, busy]);
  useEffect(() => {
    const config = snapshot.configs.find((c) => c.id === selected)!;
    setDraft({ ...config, workspaceId: config.workspaceId || activeWorkspaceId || '' });
    setUsers(config.allowedUsers.join('\n')); setSecret(''); setSigningSecret('');
  }, [selected, snapshot.configs, activeWorkspaceId]);
  useEffect(() => {
    if (!qr || selected !== 'wechat') return;
    let disposed = false; let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const result = await requestMessagePlatform<{ status: string; config?: MessagePlatformConfig }>('wechat', 'checkQr', { qrcode: qr.qrcode });
        if (disposed) return;
        if (result.status === 'confirmed' && result.config) {
          await loadMessagePlatformsAfterQr(result.config);
          setQr(null); setNotice(isZh ? '微信扫码成功。已将扫码用户加入允许名单，保存并连接后即可对话。' : 'WeChat QR sign-in confirmed. Added the user to the allowlist; save and connect to start chatting.'); return;
        }
        if (result.status === 'expired') { setQrStatus(isZh ? '二维码已过期，请刷新。' : 'QR code expired. Please refresh.'); return; }
        setQrStatus(result.status === 'scaned' ? (isZh ? '已扫码，请在手机上确认。' : 'Scanned. Please confirm on your phone.') : (isZh ? '等待微信扫码' : 'Waiting for WeChat QR scan'));
        timer = setTimeout(poll, 2000);
      } catch (err) { if (!disposed) { setError(String(err)); setQrStatus(isZh ? '扫码状态查询失败，请刷新重试。' : 'Failed to check QR scan status. Please refresh and try again.'); } }
    };
    timer = setTimeout(poll, 1000);
    return () => { disposed = true; clearTimeout(timer); };
  }, [isZh, qr, selected]);
  const run = async (action: () => Promise<void>) => {
    setBusy(true); setError(''); setNotice('');
    try { await action(); } catch (err) { setError(String(err).replace(/^Error: /, '')); } finally { setBusy(false); }
  };
  const persist = async (enabled = draft.enabled) => {
    const credential = selected === 'dingtalk' && secret.trim() && signingSecret.trim()
      ? JSON.stringify({ webhook: secret.trim(), signingSecret: signingSecret.trim() }) : secret;
    const saved = await saveMessagePlatform({ ...draft, enabled, allowedUsers: users.split(/[\n,，]/).map((s) => s.trim()).filter(Boolean) }, credential);
    setDraft(saved); setSecret(''); setSigningSecret(''); return saved;
  };
  const select = (id: MessagePlatformId) => { setSelected(id); setError(''); setNotice(''); setQr(null); };

  const platformName = (p: (typeof MESSAGE_PLATFORMS)[number]) => (isZh ? p.zhName : p.name);
  const platformShort = (p: (typeof MESSAGE_PLATFORMS)[number]) => (isZh ? p.zhShort : p.short);
  const platformMode = (p: (typeof MESSAGE_PLATFORMS)[number]) => (isZh ? p.zhMode : p.mode);
  const platformDesc = (p: (typeof MESSAGE_PLATFORMS)[number]) => (isZh ? p.zhDescription : p.description);
  const matchesQuery = (p: (typeof MESSAGE_PLATFORMS)[number]) => `${p.name} ${p.zhName} ${p.id} ${p.mode} ${p.zhMode}`.toLowerCase().includes(query.trim().toLowerCase());

  return <section ref={panel} tabIndex={-1} aria-labelledby="message-platforms-title" data-ugs-message-platforms className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-bg outline-none">
      <header className="flex shrink-0 items-center gap-2.5 border-b border-border-soft px-5 py-3">
        <MessageCircle size={16} className="text-fg-dim" /><h2 id="message-platforms-title" className="text-sm font-medium text-fg">{isZh ? '消息平台' : 'Message Platforms'}</h2>
        <span className="hidden text-xs text-fg-faint sm:block">{isZh ? '在常用通信软件中使用 UGS' : 'Use UGS in your messaging apps'}</span><div className="flex-1" />
        <button type="button" onClick={onClose} disabled={busy} className="inline-flex items-center gap-1.5 rounded px-2 py-1 text-xs text-fg-faint hover:bg-panel-2 hover:text-fg disabled:opacity-50" aria-label={isZh ? '返回对话' : 'Back to chat'}><ArrowLeft size={14} />{isZh ? '返回对话' : 'Back to chat'}</button>
      </header>
      <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
        <nav aria-label={isZh ? '通信平台' : 'Messaging platforms'} className="flex shrink-0 flex-col border-b border-border-soft bg-panel/20 p-2 sm:w-52 sm:border-b-0 sm:border-r">
          <label className="relative mb-3 block"><Search size={13} className="pointer-events-none absolute left-2 top-2.5 text-fg-faint" /><input type="search" aria-label={isZh ? '搜索消息平台' : 'Search message platforms'} placeholder={isZh ? '搜索平台…' : 'Search platforms…'} value={query} onChange={(e) => setQuery(e.target.value)} className="h-8 w-full rounded border border-transparent bg-transparent pl-7 pr-2 text-xs text-fg outline-none placeholder:text-fg-faint focus:border-border" /></label>
          <div className="flex overflow-x-auto sm:flex-col">
          {MESSAGE_PLATFORMS.filter(matchesQuery).map((p) => <button key={p.id} type="button" disabled={busy} onClick={() => select(p.id)} aria-pressed={selected === p.id} className={`mb-1 flex min-w-[128px] items-center gap-2.5 rounded border px-2.5 py-2 text-left text-xs ${selected === p.id ? 'border-border bg-panel-2/70 text-fg' : 'border-transparent text-fg-dim hover:bg-panel-2/40'}`}>
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-[10px] font-semibold text-white" style={{ background: p.color }}>{platformShort(p)}</span>
            <span className="min-w-0 flex-1 truncate">{platformName(p)}</span>
            <span aria-label={statusLabel[snapshot.statuses[p.id]?.state ?? 'stopped']} className={`h-1.5 w-1.5 rounded-full ${snapshot.statuses[p.id]?.state === 'connected' ? 'bg-status-success' : snapshot.statuses[p.id]?.state === 'error' ? 'bg-status-error' : snapshot.statuses[p.id]?.state === 'connecting' ? 'animate-pulse bg-accent' : 'bg-fg-faint/40'}`} />
          </button>)}
          </div>
          {!MESSAGE_PLATFORMS.some(matchesQuery) && <p className="px-2 py-3 text-xs text-fg-faint">{isZh ? '未找到平台' : 'No platforms found'}</p>}
          <div className="mt-auto hidden border-t border-border-soft px-2 pt-4 text-[11px] leading-5 text-fg-faint sm:block">{isZh ? <>连接在桌面端运行。<br />退出 UGS 后停止收发消息。</> : <>Connections run on desktop.<br />Messaging stops when UGS exits.</>}</div>
        </nav>
        <div className="message-platforms-content min-h-0 min-w-0 flex-1 overflow-y-auto">
          <div className="message-platforms-detail w-full pb-8">
          <div className="flex flex-wrap items-center gap-3"><span className="flex h-9 w-9 items-center justify-center rounded-lg text-sm font-semibold text-white" style={{ background: platform.color }}>{platformShort(platform)}</span><h3 className="text-lg font-semibold text-fg">{platformName(platform)}</h3>
            <span className={`rounded-full border px-2 py-0.5 text-[11px] ${status?.state === 'connected' ? 'border-status-success/30 text-status-success' : status?.state === 'error' ? 'border-status-error/30 text-status-error' : 'border-border text-fg-faint'}`}>{statusLabel[status?.state ?? 'stopped']}</span>
            <span className="rounded-full border border-border px-2 py-0.5 text-[11px] text-fg-faint">{platformMode(platform)}</span>
          </div>
          <p className="mt-3 text-xs leading-6 text-fg-dim">{platformDesc(platform)}</p>
          {status?.detail && <p className="mt-1 text-xs text-fg-faint">{status.detail}</p>}
          {!tauriAvailable() && <p className="mt-4 rounded-lg border border-border bg-panel-2 p-3 text-xs text-fg-dim">{isZh ? '当前为浏览器预览。请在 UGS 桌面版中配置和连接消息平台。' : 'Browser preview mode. Configure and connect message platforms in UGS Desktop.'}</p>}
          {error && <p role="alert" className="mt-4 rounded-lg border border-status-error/30 bg-status-error/5 p-3 text-xs text-status-error">{error}</p>}
          {notice && <p role="status" className="mt-4 flex gap-2 rounded-lg border border-status-success/30 bg-status-success/5 p-3 text-xs text-status-success"><Check size={14} />{notice}</p>}

          <section className="mt-6 rounded-lg border border-border bg-bg/30 p-4">
            <h4 className="flex items-center gap-2 text-sm font-medium text-fg">{selected === 'wechat' ? <QrCode size={15} className="text-accent" /> : <ShieldCheck size={15} className="text-accent" />}{selected === 'wechat' ? (isZh ? '扫码连接' : 'Scan QR to connect') : (isZh ? '快速设置' : 'Quick setup')}</h4>
            <p className="mt-2 text-xs leading-6 text-fg-dim">{selected === 'feishu'
              ? (isZh ? '创建企业自建应用，启用机器人；订阅「接收消息 im.message.receive_v1」，选择长连接接收事件并发布应用。开启单聊消息读取、群聊 @ 消息读取、以应用身份发送消息权限。' : 'Create a custom enterprise app and enable the bot; subscribe to "im.message.receive_v1", choose WebSocket long-connection events, and publish the app. Enable permissions for reading DMs, group @ mentions, and sending messages as the app.')
              : selected === 'wechat'
                ? (isZh ? '使用手机微信扫描二维码并确认登录，无需填写 API Key。接入的是 iLink 机器人私信；普通个人微信聊天和群聊不在当前范围内。' : 'Scan the QR code with mobile WeChat and confirm sign-in—no API key needed. Connects via iLink bot DMs; regular personal chats and groups are not supported.')
                : (isZh ? '在目标群中添加自定义机器人，复制 Webhook 地址。保存后发送测试通知，确认机器人权限及安全设置。' : 'Add a custom bot to the target group and copy its webhook URL. Save, then send a test alert to verify bot permissions and security settings.')} </p>
            <a href={platform.guide} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1 text-xs text-accent hover:underline">{isZh ? '打开设置指南' : 'Open setup guide'}<ExternalLink size={11} /></a>
            {selected === 'wechat' && <div className="mt-3">
              <button type="button" disabled={busy || !tauriAvailable()} onClick={() => void run(async () => { setQr(null); const result = await requestMessagePlatform<{ qrcode: string; image: string; url: string }>('wechat', 'qr'); setQr(result); setQrStatus(isZh ? '等待微信扫码' : 'Waiting for WeChat QR scan'); })} className={buttonClass}><RefreshCw size={13} />{qr ? (isZh ? '刷新二维码' : 'Refresh QR code') : (isZh ? '获取登录二维码' : 'Get login QR code')}</button>
              {qr && <div className="mt-4 flex flex-wrap items-center gap-5"><img src={qr.image} alt={isZh ? '微信登录二维码' : 'WeChat login QR code'} width={180} height={180} className="rounded-lg bg-white" /><p className="text-xs text-fg-dim">{qrStatus}</p></div>}
              {draft.accountId && <p className="mt-3 break-all text-xs text-fg-dim">{isZh ? `已登录账号：${draft.accountId}` : `Signed-in account: ${draft.accountId}`}</p>}
            </div>}
          </section>

          <fieldset disabled={busy} className="message-platforms-fields mt-6">
            {selected === 'feishu' && <label className="block text-xs text-fg-dim">{isZh ? '应用 ID' : 'App ID'}<span className="mb-2 mt-1 block text-[11px] text-fg-faint">{isZh ? '飞书开放平台的 App ID' : 'App ID from Feishu Open Platform'}</span><input className={inputClass} placeholder="cli_…" value={draft.appId} onChange={(e) => setDraft({ ...draft, appId: e.target.value })} /></label>}
            {selected !== 'wechat' && <label className="block text-xs text-fg-dim">{selected === 'feishu' ? (isZh ? '应用密钥' : 'App Secret') : (isZh ? '机器人 Webhook' : 'Bot Webhook')}<span className="mb-2 mt-1 block text-[11px] text-fg-faint">{draft.hasSecret ? (isZh ? '已有凭据。留空保留；输入新值替换。' : 'Credential saved. Leave blank to keep; enter a new value to replace.') : (isZh ? '凭据保存到操作系统安全存储。' : 'Credentials are saved in OS secure storage.')}</span><input type="password" autoComplete="new-password" className={inputClass} placeholder={selected === 'feishu' ? (isZh ? '输入 App Secret' : 'Enter App Secret') : (isZh ? '输入群机器人 HTTPS Webhook 地址' : 'Enter group bot HTTPS webhook URL')} value={secret} onChange={(e) => setSecret(e.target.value)} /></label>}
            {selected === 'dingtalk' && <label className="block text-xs text-fg-dim">{isZh ? '加签密钥（可选）' : 'Signing secret (optional)'}<input type="password" autoComplete="new-password" className={`${inputClass} mt-2`} placeholder={isZh ? '机器人使用加签时，与 Webhook 一起填写 SEC…' : 'Enter SEC… alongside the webhook if signing is enabled'} value={signingSecret} onChange={(e) => setSigningSecret(e.target.value)} /></label>}
            {notificationOnly && <>
              <label className="block text-xs text-fg-dim">{isZh ? '通知使用的项目' : 'Project for notifications'}<select className={`${inputClass} mt-2`} value={draft.workspaceId} onChange={(e) => setDraft({ ...draft, workspaceId: e.target.value })}><option value="">{isZh ? '选择项目' : 'Select project'}</option>{workspaces.map((w) => <option key={w.id} value={w.id}>{formatWorkspaceDisplayName(w.name, locale)}</option>)}</select></label>
              <label className="flex items-start gap-2 text-xs text-fg-dim"><input type="checkbox" className="mt-0.5 accent-accent" checked={draft.notifyOnCompletion} onChange={(e) => setDraft({ ...draft, notifyOnCompletion: e.target.checked })} /><span>{isZh ? '会话完成后发送结果到群' : 'Send results to group when session finishes'}<span className="mt-1 block text-[11px] leading-5 text-fg-faint">{isZh ? '只发送所选项目的新回复，包含定时任务结果。开启后，回复内容会对群成员可见。' : 'Only sends new replies from the selected project, including scheduled task results. When enabled, replies are visible to group members.'}</span></span></label>
            </>}
            {!notificationOnly && <>
              <label className="block text-xs text-fg-dim">{isZh ? '消息使用的项目' : 'Project for messages'}<span className="mb-2 mt-1 block text-[11px] text-fg-faint">{isZh ? '每位发送者拥有独立会话，使用 UGS 当前模型和所选项目的工作目录。' : 'Each sender gets an isolated session using the current UGS model and selected project directory.'}</span><select className={inputClass} value={draft.workspaceId} onChange={(e) => setDraft({ ...draft, workspaceId: e.target.value })}><option value="">{isZh ? '选择项目' : 'Select project'}</option>{workspaces.map((w) => <option key={w.id} value={w.id}>{formatWorkspaceDisplayName(w.name, locale)}</option>)}</select></label>
              <label className="block text-xs text-fg-dim">{isZh ? '允许的用户 ID' : 'Allowed user IDs'}<span className="mb-2 mt-1 block text-[11px] text-fg-faint">{isZh ? '每行一个。飞书填写 open_id；微信扫码用户自动加入。' : 'One per line. Use open_id for Feishu; WeChat QR sign-in users are added automatically.'}</span><textarea rows={3} className={inputClass} placeholder={selected === 'feishu' ? 'ou_…' : (isZh ? '微信 iLink 用户 ID' : 'WeChat iLink user ID')} value={users} onChange={(e) => setUsers(e.target.value)} /></label>
              <label className="flex items-start gap-2 text-xs text-fg-dim"><input type="checkbox" className="mt-0.5 accent-accent" checked={draft.allowAllUsers} onChange={(e) => setDraft({ ...draft, allowAllUsers: e.target.checked })} /><span>{isZh ? '允许所有用户' : 'Allow all users'}<span className="mt-1 block text-[11px] leading-5 text-fg-faint">{isZh ? '开启后，任何能联系机器人的用户都可以调用所选项目的模型和工具。' : 'When enabled, anyone who can message the bot can invoke models and tools in the selected project.'}</span></span></label>
              {selected === 'feishu' && <label className="flex items-center gap-2 text-xs text-fg-dim"><input type="checkbox" className="accent-accent" checked={draft.groupMentionOnly} onChange={(e) => setDraft({ ...draft, groupMentionOnly: e.target.checked })} />{isZh ? '群聊仅响应 @ 机器人' : 'Respond only to @mentions in group chats'}</label>}
            </>}
          </fieldset>
          <div className="mt-7 flex flex-wrap gap-2 border-t border-border-soft pt-5">
            <button type="button" disabled={busy || !tauriAvailable()} className={buttonClass} onClick={() => void run(async () => { await persist(); if (draft.enabled) await connectMessagePlatform(selected); setNotice(isZh ? '配置已保存。' : 'Configuration saved.'); })}><Save size={13} />{isZh ? '保存配置' : 'Save config'}</button>
            <button type="button" disabled={busy || !tauriAvailable()} className={`${buttonClass} border-accent/40 bg-accent/10 text-accent`} onClick={() => void run(async () => { await persist(true); await connectMessagePlatform(selected); setNotice(notificationOnly ? (isZh ? '地址已校验，请发送测试通知。' : 'URL verified. Send a test notification to confirm.') : (isZh ? '连接已启动，状态会持续更新。' : 'Connection started. Status updates will appear automatically.')); })}>{busy ? <Loader2 size={13} className="animate-spin" /> : <Power size={13} />}{isZh ? '保存并连接' : 'Save & connect'}</button>
            <button type="button" disabled={busy || !tauriAvailable() || !draft.enabled} className={buttonClass} onClick={() => void run(async () => { await persist(false); await stopMessagePlatform(selected); setNotice(isZh ? '连接已停止。' : 'Connection stopped.'); })}><Power size={13} />{isZh ? '停止连接' : 'Disconnect'}</button>
            {notificationOnly && <button type="button" disabled={busy || status?.state !== 'connected'} className={buttonClass} onClick={() => void run(async () => { await requestMessagePlatform(selected, 'send', { text: isZh ? 'UGS 测试通知：消息平台连接成功。' : 'UGS test alert: message platform connected.' }); setNotice(isZh ? '测试通知已送达。' : 'Test alert sent.'); })}><Send size={13} />{isZh ? '发送测试通知' : 'Send test alert'}</button>}
          </div>
          {!notificationOnly && <p className="mt-4 text-[11px] leading-6 text-fg-faint">{isZh ? '连接后，向机器人发送文字。UGS 自动创建独立会话，处理完成后回复原聊天。当前支持文字收发；图片、语音、文件暂不处理。' : 'Once connected, send a text message to the bot. UGS creates an isolated session and replies back to the original chat. Text messages are supported; images, voice, and files are not handled yet.'}</p>}
          </div>
        </div>
      </div>
  </section>;
}
async function loadMessagePlatformsAfterQr(config: MessagePlatformConfig) { await saveMessagePlatform(config); }
