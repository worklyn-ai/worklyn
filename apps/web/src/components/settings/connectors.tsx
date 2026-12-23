import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  CheckCircle2,
  KeyRound,
  Loader2,
  LogIn,
  Plug,
  PlugZap,
  Plus,
  RefreshCw,
  Search,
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
import { ConnectorTile } from '@/components/settings/connector-tile';
import { FlowRow } from '@/components/settings/flow';
import {
  RowStatus,
  SettingsList,
  SettingsPane,
  SettingsRow,
  ToggleRow,
} from '@/components/settings/settings-row';
import { Field } from '@/components/forms/field';
import { PasswordInput } from '@/components/forms/password-input';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { InfoTip } from '@/components/ui/info-tip';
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
  useFlowSettings,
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

function connectorStatus(list: Connector[]) {
  if (!list.length) return null;
  if (list.some((c) => c.lastError)) return <RowStatus tone="danger">Needs attention</RowStatus>;
  if (!list.some((c) => c.enabled)) return 'Off';
  const tools = list.reduce((n, c) => n + (c.toolCount ?? 0), 0);
  return (
    <RowStatus tone="success">
      {list.length > 1 ? `${list.length} connected` : 'Connected'}
      {tools ? ` · ${tools} tools` : ''}
    </RowStatus>
  );
}

/* ---------- Managing a connection ---------- */

const AUTH_LABEL: Record<ConnectorAuth, string> = {
  oauth: 'Signed in',
  token: 'Access token',
  none: 'No sign-in',
};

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
      <SettingsList>
        <ToggleRow
          title="Agents can use it"
          checked={c.enabled}
          disabled={!isOwner}
          onChange={(enabled) => set({ enabled })}
        />
        <ToggleRow
          title="Allow changes"
          note="Create, update and delete, as the person who asked. Off: read-only."
          info="Chats follow “Changes from chat”. Agents delete only when told to, and every change is recorded."
          checked={c.write}
          disabled={!isOwner || !c.enabled}
          onChange={(write) => set({ write })}
        />
      </SettingsList>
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
          You sign in on {label}&apos;s page and come straight back.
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
      <SheetContent panel="connectorPanel" className="w-full gap-0 sm:max-w-md">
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
        <div className="panel-body flex flex-1 flex-col gap-6 overflow-y-auto p-4">
          <div className="flex flex-col gap-4">
            <h3 className="flex items-center gap-1 text-sm font-semibold">
              {custom && connected.length > 1 ? 'Servers' : 'Connection'}
              <InfoTip about="how agents connect" docs="integrations#safe-by-default">
                {entry.features.join('. ')}. The sign-in stays encrypted on this server: agents
                reach the service with a key that only works during their run.
              </InfoTip>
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
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}

/* ---------- The section ---------- */

/** Settings → Integrations (D92): what is connected first, then every service by kind. */
export function IntegrationsPane() {
  const connectors = useConnectors();
  const [params, setParams] = useSearchParams();
  const [query, setQuery] = useState('');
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
    if (!q) return true;
    return `${e.name} ${e.category} ${e.description}`.toLowerCase().includes(q);
  });
  const flowOn = !!useFlowSettings().data?.configured;
  const showFlow = !q || 'flow project management tasks'.includes(q);
  const row = (entry: ConnectorCatalogEntry) => (
    <SettingsRow
      key={entry.id}
      icon={<ConnectorTile entry={entry} size="sm" />}
      title={entry.name}
      status={connectorStatus(byCatalog.get(entry.id) ?? [])}
      onOpen={() => setOpenId(entry.id)}
    />
  );
  const flow = <FlowRow key="flow" />;
  const connected = visible.filter((e) => byCatalog.has(e.id));
  const groups = [
    { label: 'Connected', rows: [...(showFlow && flowOn ? [flow] : []), ...connected.map(row)] },
    ...CONNECTOR_CATEGORIES.map((category) => ({
      label: category,
      rows: [
        ...(showFlow && !flowOn && category === 'Project management' ? [flow] : []),
        ...visible
          .filter((e) => e !== CUSTOM && e.category === category && !byCatalog.has(e.id))
          .map(row),
      ],
    })),
    {
      label: 'Your own',
      rows: visible.includes(CUSTOM) && !byCatalog.has(CUSTOM.id) ? [row(CUSTOM)] : [],
    },
  ].filter((g) => g.rows.length > 0);
  const openEntry = entries.find((e) => e.id === sheet?.id) ?? null;

  return (
    <SettingsPane
      title="Integrations"
      description="Services your agents can use while they work."
      info="Agents only read, unless you allow changes for a service. Each project can turn a service off."
      docs="integrations"
    >
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search integrations"
          aria-label="Search integrations"
          className="h-9 pl-9"
        />
      </div>
      {groups.map((g) => (
        <SettingsList key={g.label} label={g.label}>
          {g.rows}
        </SettingsList>
      ))}
      {!groups.length && (
        <p className="rounded-2xl border border-dashed p-8 text-center text-sm text-muted-foreground">
          No match.{' '}
          <button
            type="button"
            className="text-foreground underline-offset-4 hover:underline"
            onClick={() => setOpenId(CUSTOM_CONNECTOR)}
          >
            Add your own MCP server
          </button>
        </p>
      )}
      {openEntry && (
        <ConnectorSheet
          entry={openEntry}
          connected={byCatalog.get(openEntry.id) ?? []}
          open={!!sheet?.open}
          onOpenChange={(open) => setSheet((s) => s && { ...s, open })}
        />
      )}
    </SettingsPane>
  );
}
