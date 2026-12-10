import { useState, type FormEvent } from 'react';
import { ChevronRight, KeyRound, Loader2, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AccessToken, CreatedAccessToken } from '@worklyn/shared';
import { SpotlightCard } from '@/components/effects/spotlight-card';
import { Command } from '@/components/tasks/command-block';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { api, errorMessage } from '@/lib/api';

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

/** Use Worklyn from your own Claude Code, Codex or other MCP tool (D146). */
export function AiToolsCard() {
  const [open, setOpen] = useState(false);
  const tokens = useQuery({
    queryKey: KEY,
    queryFn: () => api<AccessToken[]>('GET', '/api/me/tokens'),
  });
  const count = tokens.data?.length ?? 0;
  return (
    <>
      <SpotlightCard
        role="button"
        tabIndex={0}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setOpen(true);
          }
        }}
        className="group flex cursor-pointer flex-col gap-4 p-5 transition-colors outline-none hover:border-foreground/20 focus-visible:ring-2 focus-visible:ring-ring"
      >
        <div className="flex items-center justify-between gap-3">
          <span className="text-lg font-semibold tracking-tight">Your AI tools</span>
          <ChevronRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
        </div>
        <p className="text-sm text-muted-foreground">
          Let Claude Code or another MCP tool in your terminal see tasks, give agents work and send
          results back, as you.
        </p>
        <div className="mt-auto flex items-center justify-between border-t pt-3 text-xs text-muted-foreground">
          <KeyRound className="h-4 w-4" />
          <span>
            {count} {count === 1 ? 'token' : 'tokens'}
          </span>
        </div>
      </SpotlightCard>
      <AiToolsSheet open={open} onOpenChange={setOpen} tokens={tokens.data ?? []} />
    </>
  );
}

function AiToolsSheet({
  open,
  onOpenChange,
  tokens,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  tokens: AccessToken[];
}) {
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
    <Sheet
      open={open}
      onOpenChange={(o) => {
        if (!o) setCreated(null);
        onOpenChange(o);
      }}
    >
      <SheetContent className="flex w-full flex-col gap-0 sm:max-w-lg">
        <SheetHeader className="border-b">
          <SheetTitle>Your AI tools</SheetTitle>
          <SheetDescription>
            A token lets your own AI tool use Worklyn as you: list projects and tasks, give an agent
            a task, and request changes. Approving, merging and deleting stay here. Treat a token
            like a password; remove it when you no longer use it.
          </SheetDescription>
        </SheetHeader>

        <div className="flex flex-1 flex-col gap-6 overflow-y-auto p-4">
          {setup ? (
            <div className="space-y-3 rounded-lg border bg-muted/30 p-4">
              <p className="text-sm font-medium">
                Copy it now: “{created!.name}” won&apos;t be shown again.
              </p>
              <p className="text-xs text-muted-foreground">Claude Code (in your terminal):</p>
              <Command text={setup.claude} />
              <p className="text-xs text-muted-foreground">
                Other MCP tools (a project&apos;s <code>.mcp.json</code> or the tool&apos;s
                settings):
              </p>
              <Command text={setup.json} />
              <Button size="sm" variant="outline" onClick={() => setCreated(null)}>
                Done
              </Button>
            </div>
          ) : (
            <form onSubmit={submit} className="space-y-2">
              <h3 className="text-sm font-semibold">New token</h3>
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
                <li className="px-4 py-6 text-center text-sm text-muted-foreground">
                  No tokens yet. Create one above for each computer or tool.
                </li>
              )}
              {tokens.map((t) => (
                <li key={t.id} className="flex items-center gap-3 px-3 py-2.5">
                  <span className="grid size-8 shrink-0 place-items-center rounded-lg border bg-muted/40 text-muted-foreground">
                    <KeyRound className="size-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{t.name}</div>
                    <div className="font-mono text-xs text-muted-foreground">
                      {t.prefix}… ·{' '}
                      {t.lastUsedAt
                        ? `used ${new Date(t.lastUsedAt).toLocaleString()}`
                        : 'never used'}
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
          </section>
        </div>
      </SheetContent>
    </Sheet>
  );
}
