import { useState, type FormEvent } from 'react';
import { KeyRound, Loader2, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AccessToken, CreatedAccessToken } from '@worklyn/shared';
import { SettingsPane } from '@/components/settings/settings-row';
import { Command } from '@/components/tasks/command-block';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { api, errorMessage } from '@/lib/api';
import { Pager, usePages } from '@/components/ui/pager';

const KEY = ['me', 'tokens'];

/** The commands that add Worklyn to a person's own AI tools (D146). */
export function mcpSetup(origin: string, token: string) {
  const url = `${origin}/mcp/worklyn`;
  return {
    claude: `claude mcp add --transport http worklyn ${url} --header "Authorization: Bearer ${token}"`,
    json: JSON.stringify(
      {
        mcpServers: {
          worklyn: { type: 'http', url, headers: { Authorization: `Bearer ${token}` } },
        },
      },
      null,
      2,
    ),
  };
}

/** Your tokens for your own AI tools. */
export const useAccessTokens = () =>
  useQuery({ queryKey: KEY, queryFn: () => api<AccessToken[]>('GET', '/api/me/tokens') });

/** Use Worklyn from your own Claude Code, Codex or other MCP tool (D146). */
export function AiToolsPane() {
  const tokens = useAccessTokens().data ?? [];
  const paged = usePages(tokens, 10);
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [created, setCreated] = useState<CreatedAccessToken | null>(null);
  const create = useMutation({
    mutationFn: (n: string) => api<CreatedAccessToken>('POST', '/api/me/tokens', { name: n }),
    onSuccess: (t) => {
      setCreated(t);
      setName('');
      void qc.invalidateQueries({ queryKey: KEY });
    },
    onError: (err) => toast.error(errorMessage(err)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api<null>('DELETE', `/api/me/tokens/${id}`),
    onSuccess: () => {
      toast.success('Token removed: tools using it stop working');
      void qc.invalidateQueries({ queryKey: KEY });
    },
    onError: (err) => toast.error(errorMessage(err)),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim()) create.mutate(name.trim());
  };
  const setup = created ? mcpSetup(window.location.origin, created.token) : null;

  return (
    <SettingsPane
      title="Your AI tools"
      description="Use Worklyn from your own Claude Code or another MCP tool."
      info="It can work with tasks, goals, requests, chats, reviews, memory and automations, and pick the AI. Shipping, pushing, deleting, and team, security or connection settings stay here in Worklyn."
      docs="ai-tools#what-it-can-do"
    >
      {setup ? (
        <div className="space-y-3 rounded-lg border bg-muted/30 p-4">
          <p className="text-sm font-medium">
            Copy it now: “{created!.name}” won&apos;t be shown again.
          </p>
          <p className="text-xs text-muted-foreground">Claude Code (in your terminal):</p>
          <Command text={setup.claude} />
          <p className="text-xs text-muted-foreground">
            Other MCP tools (a project&apos;s <code>.mcp.json</code> or the tool&apos;s settings):
          </p>
          <Command text={setup.json} />
          <Button size="sm" variant="outline" onClick={() => setCreated(null)}>
            Done
          </Button>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-2">
          <h3 className="text-sm font-semibold">New token</h3>
          <p className="text-xs text-muted-foreground">
            It acts as you. Treat it like a password, and remove it when you’re done with it.
          </p>
          <div className="flex gap-2">
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Name it, e.g. My laptop"
              aria-label="Token name"
              maxLength={60}
              className="h-10"
            />
            <Button
              type="submit"
              className="h-10 shrink-0"
              disabled={!name.trim() || create.isPending}
            >
              {create.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              Create token
            </Button>
          </div>
        </form>
      )}

      <section className="space-y-2">
        <h3 className="flex items-center justify-between text-sm font-semibold">
          Your tokens
          <span className="text-xs font-normal text-muted-foreground">{tokens.length}</span>
        </h3>
        <ul className="divide-y rounded-lg border">
          {tokens.length === 0 && (
            <li className="px-4 py-6 text-center text-sm text-muted-foreground">No tokens yet</li>
          )}
          {paged.shown.map((t) => (
            <li key={t.id} className="flex items-center gap-3 px-3 py-2.5">
              <span className="grid size-8 shrink-0 place-items-center rounded-lg border bg-muted/40 text-muted-foreground">
                <KeyRound className="size-4" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">{t.name}</div>
                <div className="font-mono text-xs text-muted-foreground">
                  {t.prefix}… ·{' '}
                  {t.lastUsedAt ? `used ${new Date(t.lastUsedAt).toLocaleString()}` : 'never used'}
                </div>
              </div>
              <Button
                size="icon"
                variant="ghost"
                aria-label={`Remove ${t.name}`}
                disabled={remove.isPending}
                onClick={() => remove.mutate(t.id)}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </li>
          ))}
        </ul>
        <Pager {...paged.pager} />
      </section>
    </SettingsPane>
  );
}
