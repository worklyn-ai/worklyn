import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Check,
  CheckCircle2,
  ChevronRight,
  KeyRound,
  Loader2,
  LogIn,
  Plug,
  PlugZap,
  Plus,
  RefreshCw,
  Search,
  ServerCog,
  TriangleAlert,
  Unplug,
} from 'lucide-react';
import { toast } from 'sonner';
import { useSearchParams } from 'react-router';
import {
  CONNECTOR_CATALOG,
  CONNECTOR_CATEGORIES,
  CUSTOM_CONNECTOR,
  type Connector,
  type ConnectorAuth,
  type ConnectorCatalogEntry,
} from '@worklyn/shared';
import { SpotlightCard } from '@/components/effects/spotlight-card';
import { Field } from '@/components/forms/field';
import { PasswordInput } from '@/components/forms/password-input';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { errorMessage } from '@/lib/api';
import { serverFieldErrors } from '@/lib/form';
import {
  useAddConnector,
  useCheckConnector,
  useConnectors,
  useIsOwner,
  useRemoveConnector,
  useStartConnectorOAuth,
  useUpdateConnector,
} from '@/lib/queries';
import { cn } from '@/lib/utils';

/* ---------- Integrations catalog (D92) ---------- */

/** The custom server "entry": anything that speaks MCP over HTTP. */
const CUSTOM: ConnectorCatalogEntry = {
  id: CUSTOM_CONNECTOR,
  name: 'Custom MCP server',
  category: 'Code',
  description: 'Any service with an MCP server, including your own.',
  features: [
    'Connect any MCP server over HTTP, hosted or on your network',
    'Sign in with OAuth, an access token, or no sign-in',
  ],
  url: '',
  auth: ['token', 'none', 'oauth'],
  color: '#71717A',
};

type Filter = 'All' | 'Connected' | (typeof CONNECTOR_CATEGORIES)[number];

/** Readable text on a brand color: dark on light colors, white on the rest. */
function inkOn(hex: string) {
  const n = Number.parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return 0.299 * r + 0.587 * g + 0.114 * b > 160 ? '#111114' : '#FFFFFF';
}

/**
 * Services with a bundled logo in /integrations/<id>.svg: marks from Simple Icons (CC0, the
 * source OpenHands uses too), served from this server so no request leaves for a CDN. Brand
 * names and logos belong to their owners and only show which service a card is for.
 */
const LOGOS = new Set([
  'linear',
  'atlassian',
  'asana',
  'notion',
  'cloudflare-docs',
  'github',
  'gitlab',
  'huggingface',
  'sentry',
  'posthog',
  'supabase',
  'neon',
  'stripe',
]);

/** App-icon style tile: the service's color with its logo (or initials). */
export function ConnectorTile({
  entry,
  size = 'md',
}: {
  entry: Pick<ConnectorCatalogEntry, 'id' | 'name' | 'color'>;
  size?: 'md' | 'lg';
}) {
  const initials =
    entry.id === CUSTOM_CONNECTOR
      ? null
      : entry.name
          .replace(/&.*/, '')
          .split(/[\s-]+/)
          .filter(Boolean)
          .slice(0, 2)
          .map((w) => w[0]!.toUpperCase())
          .join('');
  return (
    <span
      aria-hidden
      className={cn(
        'flex shrink-0 items-center justify-center font-semibold tracking-tight shadow-[inset_0_0_0_1px_rgb(255_255_255/0.12),0_1px_2px_rgb(0_0_0/0.2)]',
        size === 'lg' ? 'size-11 rounded-[13px] text-base' : 'size-9 rounded-[10px] text-[13px]',
      )}
      style={{
        background: `linear-gradient(145deg, ${entry.color}, color-mix(in oklab, ${entry.color} 78%, black))`,
        color: inkOn(entry.color),
      }}
    >
      {LOGOS.has(entry.id) ? (
        // The mark is painted with the tile's ink through a mask, so it reads on any brand color.
        <span
          className={size === 'lg' ? 'size-6' : 'size-[18px]'}
          style={{
            backgroundColor: inkOn(entry.color),
            mask: `url(/integrations/${entry.id}.svg) center / contain no-repeat`,
            WebkitMask: `url(/integrations/${entry.id}.svg) center / contain no-repeat`,
          }}
        />
      ) : (
        (initials ?? <ServerCog className={size === 'lg' ? 'size-5' : 'size-4'} />)
      )}
    </span>
  );
}

function StatusDot({ tone, children }: { tone: 'ok' | 'error' | 'off'; children: ReactNode }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 text-xs',
        tone === 'ok' && 'text-success',
        tone === 'error' && 'text-destructive',
        tone === 'off' && 'text-muted-foreground',
      )}
    >
      <span
        className={cn(
          'h-1.5 w-1.5 rounded-full',
          tone === 'ok' && 'bg-success',
          tone === 'error' && 'bg-destructive',
          tone === 'off' && 'bg-muted-foreground/40',
        )}
      />
      {children}
    </span>
  );
}

function connectorStatus(list: Connector[]) {
  if (!list.length) return <StatusDot tone="off">Not connected</StatusDot>;
  if (list.some((c) => c.lastError)) return <StatusDot tone="error">Needs attention</StatusDot>;
  if (!list.some((c) => c.enabled)) return <StatusDot tone="off">Connected · off</StatusDot>;
  const tools = list.reduce((n, c) => n + (c.toolCount ?? 0), 0);
  return (
    <StatusDot tone="ok">
      {list.length > 1 ? `${list.length} connected` : 'Connected'}
      {tools ? ` · ${tools} tools` : ''}
    </StatusDot>
  );
}

function CatalogCard({
  entry,
  connected,
  onOpen,
}: {
  entry: ConnectorCatalogEntry;
  connected: Connector[];
  onOpen: () => void;
}) {
  return (
    <SpotlightCard
      role="button"
      tabIndex={0}
      aria-haspopup="dialog"
      aria-label={`${entry.name}: ${connected.length ? 'manage' : 'connect'}`}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen();
        }
      }}
      className="group flex cursor-pointer flex-col gap-4 p-5 transition-colors outline-none hover:border-foreground/20 focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div className="flex items-center gap-3">
        <ConnectorTile entry={entry} />
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold tracking-tight">{entry.name}</div>
          <div className="truncate text-xs text-muted-foreground">
            {entry.id === CUSTOM_CONNECTOR ? 'Any MCP server' : entry.category}
          </div>
        </div>
        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
      </div>
      <p className="text-sm text-muted-foreground">{entry.description}</p>
      <div className="mt-auto flex items-center justify-between border-t pt-3">
        {connectorStatus(connected)}
        <span className="text-xs font-medium text-foreground/80">
          {connected.length ? 'Manage' : 'Connect'}
        </span>
      </div>
    </SpotlightCard>
  );
}

/* ---------- Managing a connection ---------- */

const AUTH_LABEL: Record<ConnectorAuth, string> = {
  oauth: 'Signed in',
  token: 'Access token',
  none: 'No sign-in',
};

function SettingRow({
  title,
  description,
  checked,
  disabled,
  onChange,
}: {
  title: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label
      className={cn(
        'flex items-start gap-3 rounded-xl border p-3 transition-colors',
        disabled ? 'opacity-60' : 'cursor-pointer hover:bg-accent/30',
      )}
    >
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-sm font-medium">{title}</span>
        <span className="text-xs text-muted-foreground">{description}</span>
      </span>
      <Switch className="mt-0.5" checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </label>
  );
}

function ManageConnector({
  connector,
  onReconnect,
}: {
  connector: Connector;
  onReconnect?: () => void;
}) {
  const isOwner = useIsOwner();
  const update = useUpdateConnector();
  const check = useCheckConnector();
  const remove = useRemoveConnector();
  const c = connector;
  const set = (input: { enabled?: boolean; write?: boolean }) =>
    update.mutate({ id: c.id, input }, { onError: (err) => toast.error(errorMessage(err)) });

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -6 }}
      className="flex flex-col gap-3"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm">
        <span className="inline-flex items-center gap-1.5 text-success">
          <CheckCircle2 className="h-4 w-4" />
          {c.catalogId === CUSTOM_CONNECTOR ? c.name : 'Connected'}
        </span>
        <span className="text-xs text-muted-foreground">{AUTH_LABEL[c.auth]}</span>
        {c.toolCount !== null && (
          <span className="text-xs text-muted-foreground">{c.toolCount} tools</span>
        )}
      </div>
      <div className="truncate font-mono text-xs text-muted-foreground" title={c.url}>
        {c.url}
      </div>
      <div className="text-xs text-muted-foreground">
        Agents see it as <code className="font-mono text-foreground/80">mcp__{c.key}</code>
      </div>
      {c.lastError && (
        <div className="flex gap-2 rounded-lg border border-destructive/40 p-3 text-sm text-destructive">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="min-w-0 break-words">{c.lastError}</span>
        </div>
      )}
      <SettingRow
        title="Agents can use it"
        description="Every agent run in this workspace gets its tools. Credentials stay on the server."
        checked={c.enabled}
        disabled={!isOwner}
        onChange={(enabled) => set({ enabled })}
      />
      <SettingRow
        title="Allow changes"
        description="Tasks may use every tool this service provides: create, update and delete, as the person who asked. Chats follow “Changes from chat”. Agents delete only when told to, and every change is recorded. Off: read-only."
        checked={c.write}
        disabled={!isOwner || !c.enabled}
        onChange={(write) => set({ write })}
      />
      {isOwner && (
        <div className="flex flex-wrap gap-2 pt-1">
          <Button
            variant="outline"
            size="sm"
            disabled={check.isPending}
            onClick={() =>
              check.mutate(c.id, {
                onSuccess: (r) =>
                  r.lastError
                    ? toast.error(`${r.name} is not reachable`, { description: r.lastError })
                    : toast.success(`${r.name} works`, {
                        description: `${r.toolCount ?? 0} tools available`,
                      }),
                onError: (err) => toast.error(errorMessage(err)),
              })
            }
          >
            {check.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            Check connection
          </Button>
          {onReconnect && c.auth !== 'none' && (
            <Button variant="outline" size="sm" onClick={onReconnect}>
              {c.auth === 'oauth' ? 'Sign in again' : 'Change token'}
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            className="text-muted-foreground hover:text-destructive"
            disabled={remove.isPending}
            onClick={() =>
              remove.mutate(c.id, {
                onSuccess: () => toast.success(`Disconnected ${c.name}`),
                onError: (err) => toast.error(errorMessage(err)),
              })
            }
          >
            <Unplug className="h-3.5 w-3.5" />
            Disconnect
          </Button>
        </div>
      )}
    </motion.div>
  );
}

/* ---------- Connecting ---------- */

function ConnectForm({
  entry,
  onDone,
  onCancel,
}: {
  entry: ConnectorCatalogEntry;
  onDone: () => void;
  onCancel?: () => void;
}) {
  const custom = entry.id === CUSTOM_CONNECTOR;
  const add = useAddConnector();
  const start = useStartConnectorOAuth();
  const [method, setMethod] = useState<ConnectorAuth>(entry.auth[0]!);
  const [url, setUrl] = useState(entry.url);
  const [name, setName] = useState('');
  const [token, setToken] = useState('');
  const [editUrl, setEditUrl] = useState(custom);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const label = custom ? name.trim() || 'the server' : entry.name;
  const pending = add.isPending || start.isPending;

  const fail = (err: unknown) => {
    setErrors(serverFieldErrors(err));
    setFormError(errorMessage(err));
  };
  const common = {
    catalogId: entry.id,
    url: url.trim(),
    ...(custom && { name: name.trim() }),
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setErrors({});
    setFormError(null);
    if (custom && !name.trim()) return setErrors({ name: 'Name it' });
    if (!url.trim()) return setErrors({ url: 'Enter the MCP server address' });
    if (method === 'oauth') {
      start.mutate(common, {
        onSuccess: ({ authorizationUrl }) => window.location.assign(authorizationUrl),
        onError: fail,
      });
      return;
    }
    if (method === 'token' && token.trim().length < 8) {
      return setErrors({ token: 'Paste the access token' });
    }
    add.mutate(
      { ...common, auth: method, ...(method === 'token' && { token: token.trim() }) },
      {
        onSuccess: (c) => {
          toast.success(`Connected ${c.name}`, {
            description: `${c.toolCount ?? 0} tools available to agents`,
          });
          setToken('');
          onDone();
        },
        onError: fail,
      },
    );
  };

  const others = entry.auth.filter((m) => m !== method);
  const otherLabel: Record<ConnectorAuth, string> = {
    oauth: 'Sign in instead',
    token: 'Use an access token instead',
    none: 'Connect without signing in',
  };

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      {custom && (
        <Field id="connectorName" label="Name" error={errors.name}>
          <Input
            id="connectorName"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Internal API"
            autoFocus
          />
        </Field>
      )}
      {editUrl ? (
        <Field
          id="connectorUrl"
          label="MCP server address"
          error={errors.url}
          hint={custom ? 'Streamable HTTP endpoint, e.g. https://mcp.example.com/mcp' : undefined}
        >
          <Input
            id="connectorUrl"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://…/mcp"
            className="font-mono text-[13px]"
            spellCheck={false}
          />
        </Field>
      ) : null}
      {method === 'token' && (
        <Field
          id="connectorToken"
          label="Access token"
          error={errors.token}
          hint={entry.tokenHelp ?? 'Stored encrypted on this server; agents never see it.'}
        >
          <PasswordInput
            id="connectorToken"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            autoComplete="off"
            className="font-mono text-[13px]"
          />
        </Field>
      )}
      {formError && (
        <p role="alert" className="text-sm text-destructive">
          {formError}
        </p>
      )}
      <Button type="submit" className="h-10 rounded-xl" disabled={pending}>
        {pending ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : method === 'oauth' ? (
          <LogIn className="h-4 w-4" />
        ) : (
          <PlugZap className="h-4 w-4" />
        )}
        {method === 'oauth'
          ? start.isPending
            ? 'Opening sign-in…'
            : `Sign in with ${label}`
          : add.isPending
            ? 'Checking the connection…'
            : method === 'token'
              ? 'Test & connect'
              : `Connect ${label}`}
      </Button>
      {method === 'oauth' && (
        <p className="-mt-1 text-xs text-muted-foreground">
          You sign in on {label}&apos;s page and come straight back. Worklyn keeps the sign-in
          encrypted and renews it on its own.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {others.map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => {
              setMethod(m);
              setFormError(null);
              setErrors({});
            }}
            className="inline-flex items-center gap-1.5 text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          >
            {m === 'token' ? (
              <KeyRound className="h-3.5 w-3.5" />
            ) : (
              <Plug className="h-3.5 w-3.5" />
            )}
            {otherLabel[m]}
          </button>
        ))}
        {!editUrl && (
          <button
            type="button"
            onClick={() => setEditUrl(true)}
            className="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          >
            Self-hosted or another address?
          </button>
        )}
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="ml-auto text-xs text-muted-foreground hover:text-foreground"
          >
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}

function ConnectorSheet({
  entry,
  connected,
  open,
  onOpenChange,
}: {
  entry: ConnectorCatalogEntry;
  connected: Connector[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const isOwner = useIsOwner();
  const custom = entry.id === CUSTOM_CONNECTOR;
  // Catalog services connect once; custom servers can be many.
  const [adding, setAdding] = useState(false);
  const showForm = isOwner && (adding || !connected.length);

  return (
    <Sheet
      open={open}
      onOpenChange={(o) => {
        if (!o) setAdding(false);
        onOpenChange(o);
      }}
    >
      <SheetContent className="w-full gap-0 sm:max-w-md">
        <SheetHeader className="border-b">
          <SheetTitle className="flex items-center gap-3">
            <ConnectorTile entry={entry} size="lg" />
            <span className="flex min-w-0 flex-col">
              <span className="truncate">{entry.name}</span>
              <span className="text-xs font-normal text-muted-foreground">
                {custom ? 'Any MCP server' : entry.category}
              </span>
            </span>
          </SheetTitle>
          <SheetDescription>{entry.description}</SheetDescription>
        </SheetHeader>
        <div className="flex flex-1 flex-col gap-6 overflow-y-auto p-4">
          <ul className="flex flex-col gap-2.5">
            {entry.features.map((f) => (
              <li key={f} className="flex gap-2.5 text-sm text-muted-foreground">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-foreground/70" />
                {f}
              </li>
            ))}
          </ul>

          <div className="flex flex-col gap-4 border-t pt-5">
            <h3 className="text-sm font-semibold">
              {custom && connected.length > 1 ? 'Servers' : 'Connection'}
            </h3>
            <AnimatePresence initial={false} mode="popLayout">
              {connected.map((c, i) => (
                <div key={c.id} className={cn(i > 0 && 'border-t pt-4')}>
                  <ManageConnector
                    connector={c}
                    {...(!custom && { onReconnect: () => setAdding(true) })}
                  />
                </div>
              ))}
            </AnimatePresence>
            {!connected.length && !isOwner && (
              <p className="text-sm text-muted-foreground">
                Not connected yet. Only workspace owners can connect services.
              </p>
            )}
            {showForm ? (
              <div className={cn(connected.length > 0 && 'border-t pt-4')}>
                <ConnectForm
                  entry={entry}
                  onDone={() => setAdding(false)}
                  {...(connected.length > 0 && { onCancel: () => setAdding(false) })}
                />
              </div>
            ) : (
              isOwner &&
              custom && (
                <Button
                  variant="outline"
                  size="sm"
                  className="w-fit"
                  onClick={() => setAdding(true)}
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add another server
                </Button>
              )
            )}
            <p className="text-xs text-muted-foreground">
              Agents reach it through this server with a key that only works while their run is
              active. Workers never receive the sign-in.
            </p>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}

/* ---------- The section ---------- */

/**
 * Settings → Integrations: Flow (passed in) and the connector catalog, with search and
 * category filters.
 */
export function IntegrationsSection({ flowCard }: { flowCard: ReactNode }) {
  const connectors = useConnectors();
  const [params, setParams] = useSearchParams();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('All');
  // The sheet keeps its entry while it animates closed.
  const [sheet, setSheet] = useState<{ id: string; open: boolean } | null>(null);
  const setOpenId = (id: string) => setSheet({ id, open: true });
  const reported = useRef(false);

  const byCatalog = useMemo(() => {
    const map = new Map<string, Connector[]>();
    for (const c of connectors.data ?? []) {
      map.set(c.catalogId, [...(map.get(c.catalogId) ?? []), c]);
    }
    return map;
  }, [connectors.data]);

  // Coming back from a service's sign-in page.
  useEffect(() => {
    if (reported.current) return;
    const ok = params.get('connector');
    const error = params.get('connector_error');
    if (!ok && !error) return;
    reported.current = true;
    if (ok) {
      const c = connectors.data?.find((x) => x.key === ok);
      toast.success(`Connected ${c?.name ?? ok}`, {
        description: 'Agents can use it now.',
      });
    } else {
      toast.error('Could not connect', { description: error ?? undefined });
    }
    setParams({}, { replace: true });
  }, [params, setParams, connectors.data]);

  const entries = [...CONNECTOR_CATALOG, CUSTOM];
  const q = query.trim().toLowerCase();
  const visible = entries.filter((e) => {
    if (filter === 'Connected' && !byCatalog.has(e.id)) return false;
    if (filter !== 'All' && filter !== 'Connected' && e.category !== filter) return false;
    if (!q) return true;
    return `${e.name} ${e.category} ${e.description}`.toLowerCase().includes(q);
  });
  const showFlow =
    (filter === 'All' || filter === 'Project management') &&
    (!q || 'flow project management tasks'.includes(q));
  const connectedCount = byCatalog.size;
  const filters: Filter[] = [
    'All',
    ...(connectedCount ? (['Connected'] as const) : []),
    ...CONNECTOR_CATEGORIES,
  ];
  const openEntry = entries.find((e) => e.id === sheet?.id) ?? null;

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-sm font-medium text-muted-foreground">Integrations</h2>
          <p className="mt-0.5 text-xs text-muted-foreground/80">
            Services your agents can use while they work, through MCP.
          </p>
        </div>
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search integrations"
            aria-label="Search integrations"
            className="h-9 pl-9"
          />
        </div>
      </div>
      <div role="tablist" aria-label="Filter integrations" className="flex flex-wrap gap-1.5">
        {filters.map((f) => (
          <button
            key={f}
            type="button"
            role="tab"
            aria-selected={filter === f}
            onClick={() => setFilter(f)}
            className={cn(
              'h-7 rounded-full border px-3 text-xs transition-colors',
              filter === f
                ? 'border-primary/40 bg-primary/15 text-foreground'
                : 'text-muted-foreground hover:border-foreground/20 hover:text-foreground',
            )}
          >
            {f}
            {f === 'Connected' && (
              <span className="ml-1 text-muted-foreground">{connectedCount}</span>
            )}
          </button>
        ))}
      </div>
      {visible.length === 0 && !showFlow ? (
        <div className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
          No integration matches. Any service with an MCP server can be added as a{' '}
          <button
            type="button"
            className="text-foreground underline-offset-4 hover:underline"
            onClick={() => setOpenId(CUSTOM_CONNECTOR)}
          >
            custom server
          </button>
          .
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {showFlow && flowCard}
          {visible.map((entry) => (
            <CatalogCard
              key={entry.id}
              entry={entry}
              connected={byCatalog.get(entry.id) ?? []}
              onOpen={() => setOpenId(entry.id)}
            />
          ))}
        </div>
      )}
      {openEntry && (
        <ConnectorSheet
          entry={openEntry}
          connected={byCatalog.get(openEntry.id) ?? []}
          open={!!sheet?.open}
          onOpenChange={(open) => setSheet((s) => s && { ...s, open })}
        />
      )}
    </section>
  );
}
