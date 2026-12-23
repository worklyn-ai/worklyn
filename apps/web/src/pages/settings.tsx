import { useState, type ComponentType, type ReactNode } from 'react';
import {
  Bell,
  ChevronRight,
  Ghost,
  HardDrive,
  MessageSquareShare,
  Plug,
  Search,
  SquareTerminal,
  Users,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { Link, Navigate, useLocation, useParams } from 'react-router';
import { AiLogo } from '@/components/ai/ai-logo';
import { CLONE_MODES, ClonePane } from '@/components/clone/clone-card';
import { AiPane, QuickTasksPane, useChoiceLabel } from '@/components/settings/ai-settings';
import { AiToolsPane, useAccessTokens } from '@/components/settings/ai-tools';
import { CHAT_CHANGES, ChatChangesPane } from '@/components/settings/chat-changes';
import { IntegrationsPane } from '@/components/settings/connectors';
import { NotificationsPane } from '@/components/settings/notifications';
import { RowStatus, SettingsList } from '@/components/settings/settings-row';
import { StoragePane } from '@/components/settings/storage-health';
import { TelegramMark, TelegramPane } from '@/components/settings/telegram';
import { TeamPane } from '@/components/team/team-pane';
import { Input } from '@/components/ui/input';
import { canNotify, useNotifyEnabled } from '@/lib/notify';
import {
  useAiOverview,
  useChatChanges,
  useClone,
  useConnectors,
  useFlowSettings,
  useIsOwner,
  useTeam,
  useTelegram,
} from '@/lib/queries';
import { movedSettings, type SettingsSection } from '@/lib/settings-sections';
import { cn } from '@/lib/utils';

const PANES: Record<SettingsSection, ComponentType> = {
  ai: AiPane,
  'quick-tasks': QuickTasksPane,
  team: TeamPane,
  integrations: IntegrationsPane,
  'chat-changes': ChatChangesPane,
  storage: StoragePane,
  clone: ClonePane,
  telegram: TelegramPane,
  notifications: NotificationsPane,
  'ai-tools': AiToolsPane,
};

interface Item {
  id: SettingsSection;
  label: string;
  icon: ReactNode;
  status?: ReactNode;
  /** Other words someone may look for it by. */
  words: string;
}

const icon = (Icon: LucideIcon) => <Icon className="size-4" strokeWidth={1.75} />;
const onOff = (on: boolean) => (on ? 'On' : 'Off');

/** Every setting with its current state, in groups. */
function useItems(): { label: string; items: Item[] }[] {
  const isOwner = useIsOwner();
  const ai = useAiOverview().data;
  const choice = useChoiceLabel();
  const people = useTeam().data?.members.length;
  const connectors = useConnectors().data ?? [];
  const flow = useFlowSettings().data;
  const changes = useChatChanges().data?.chatChanges;
  const clone = useClone().data;
  const telegram = useTelegram(false).data;
  const notify = useNotifyEnabled();
  const tokens = useAccessTokens().data?.length;

  const connected = new Set(connectors.map((c) => c.catalogId)).size + (flow?.configured ? 1 : 0);
  const broken = !!flow?.lastError || connectors.some((c) => c.lastError);
  return [
    {
      label: 'AI',
      items: [
        {
          id: 'ai',
          label: 'Coding AI',
          icon: <AiLogo engine={ai?.choice.engine ?? null} className="size-4" />,
          status: choice,
          words: 'model claude codex gemini opencode antigravity copilot',
        },
        {
          id: 'quick-tasks',
          label: 'Quick tasks',
          icon: icon(Zap),
          status: ai && onOff(ai.quickFast),
          words: 'fastest model haiku small',
        },
      ],
    },
    {
      label: 'Workspace',
      items: [
        {
          id: 'team',
          label: 'Team',
          icon: icon(Users),
          status: people && `${people} ${people === 1 ? 'person' : 'people'}`,
          words: 'invite members roles owner people',
        },
        {
          id: 'integrations',
          label: 'Integrations',
          icon: icon(Plug),
          status: broken ? (
            <RowStatus tone="danger">Needs attention</RowStatus>
          ) : (
            connected > 0 && `${connected} connected`
          ),
          words: 'mcp connect flow jira linear github notion figma sentry services',
        },
        {
          id: 'chat-changes',
          label: 'Changes from chat',
          icon: icon(MessageSquareShare),
          status: CHAT_CHANGES.find((c) => c.value === changes)?.label,
          words: 'task comment direct',
        },
        ...(isOwner
          ? [
              {
                id: 'storage' as const,
                label: 'Storage & health',
                icon: icon(HardDrive),
                words: 'disk database clean up logs version',
              },
            ]
          : []),
      ],
    },
    {
      label: 'Personal',
      items: [
        {
          id: 'clone',
          label: 'Shadow clone',
          icon: icon(Ghost),
          status: CLONE_MODES.find((m) => m.value === clone?.mode)?.label,
          words: 'review accept',
        },
        {
          id: 'telegram',
          label: 'Telegram',
          icon: <TelegramMark className="size-[18px] rounded-[5px]" />,
          status:
            telegram &&
            (telegram.bot?.lastError ? (
              <RowStatus tone="danger">Bot issue</RowStatus>
            ) : !telegram.bot ? (
              'Not set up'
            ) : telegram.me.linked ? (
              'Linked'
            ) : (
              'Not linked'
            )),
          words: 'bot phone inbox approve',
        },
        {
          id: 'notifications',
          label: 'Notifications',
          icon: icon(Bell),
          status: canNotify() ? onOff(notify) : 'Needs HTTPS',
          words: 'browser alerts app install',
        },
        {
          id: 'ai-tools',
          label: 'Your AI tools',
          icon: icon(SquareTerminal),
          status: tokens !== undefined && `${tokens} ${tokens === 1 ? 'token' : 'tokens'}`,
          words: 'mcp terminal claude code access token',
        },
      ],
    },
  ];
}

function SettingsNav({ current, open }: { current: SettingsSection; open: boolean }) {
  const [query, setQuery] = useState('');
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const groups = useItems()
    .map((g) => ({
      ...g,
      items: g.items.filter((i) => {
        const text = `${i.label} ${i.words}`.toLowerCase();
        return words.every((w) => text.includes(w));
      }),
    }))
    .filter((g) => g.items.length > 0);
  return (
    <nav aria-label="Settings" className="flex flex-col gap-5">
      <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search"
          aria-label="Search settings"
          className="h-9 pl-9"
        />
      </div>
      {groups.map((g) => (
        <SettingsList key={g.label} label={g.label}>
          {g.items.map((i) => (
            <div key={i.id} role="listitem">
              <Link
                to={`/settings/${i.id}`}
                {...(i.id === current && { 'aria-current': 'page' as const })}
                className={cn(
                  'flex items-center gap-3 px-3.5 py-3 text-sm transition-colors outline-none hover:bg-accent/40 focus-visible:bg-accent/40 lg:py-2.5',
                  // On a phone nothing is open yet while the list shows.
                  i.id === current && (open ? 'bg-accent' : 'lg:bg-accent'),
                )}
              >
                <span className="grid size-5 shrink-0 place-items-center text-muted-foreground">
                  {i.icon}
                </span>
                <span className="shrink-0 font-medium">{i.label}</span>
                <span className="ml-auto min-w-0 truncate text-xs text-muted-foreground">
                  {i.status}
                </span>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground/50 lg:hidden" />
              </Link>
            </div>
          ))}
        </SettingsList>
      ))}
      {!groups.length && <p className="px-1 text-sm text-muted-foreground">No setting matches</p>}
    </nav>
  );
}

/**
 * Settings (D198): a list of settings, each with its own page. Side by side on a wide screen; on
 * a phone the list first, then the page with a way back.
 */
export function SettingsPage() {
  const { section } = useParams<{ section: SettingsSection }>();
  const { search, hash } = useLocation();
  const isOwner = useIsOwner();
  const moved = movedSettings(section, search, hash);
  if (moved) return <Navigate to={moved} replace />;

  const current = section && (section !== 'storage' || isOwner) ? section : 'ai';
  const Pane = PANES[current];
  return (
    <div className="grid grid-cols-1 items-start gap-10 lg:grid-cols-[18rem_minmax(0,1fr)]">
      <div className={cn('lg:sticky lg:top-24 lg:block', section && 'hidden')}>
        <SettingsNav current={current} open={!!section} />
      </div>
      <div className={cn('min-w-0 lg:block', !section && 'hidden')}>
        <Pane key={current} />
      </div>
    </div>
  );
}
