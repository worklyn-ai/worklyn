import { useState, type FormEvent } from 'react';
import { Check, KeyRound, Loader2, SquareTerminal, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AccessToken, CreatedAccessToken } from '@worklyn/shared';
import { SettingsRow } from '@/components/settings/settings-row';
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

/** What the Worklyn MCP server offers (D146, D187), in groups. */
const CAN_DO: [string, string][] = [
  [
    'Tasks',
    'list, read, create, follow live, see the diff, accept, request changes, retry, cancel',
  ],
  ['Goals', 'start one, read its plan and tasks, approve or replan it, add a task'],
  ['Chat', 'ask the agents about a project, turn it into work, answer their questions'],
  ['Review', 'what waits for you, and your notifications'],
  ['Memory', "read and teach what a project's agents remember"],
  ['More', 'automations (run, approve), notes, team, agents, machines and usage'],
];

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
      <SettingsRow
        icon={<SquareTerminal className="h-4 w-4" strokeWidth={1.75} />}
        title="Your AI tools"
        description="Let Claude Code or another MCP tool in your terminal see tasks, give work and send results back, as you."
        onOpen={() => setOpen(true)}
        status={`${count} ${count === 1 ? 'token' : 'tokens'}`}
      />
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
            A token lets your own AI tool, like Claude Code, use Worklyn as you, with the same
            access you have here. Treat it like a password; remove it when you no longer use it.
          </SheetDescription>
        </SheetHeader>

        <div className="flex flex-1 flex-col gap-6 overflow-y-auto p-4">
          <section className="space-y-2">
            <h3 className="text-sm font-semibold">What your AI tool can do</h3>
            <ul className="space-y-1.5 text-sm text-muted-foreground">
              {CAN_DO.map(([what, how]) => (
                <li key={what} className="flex gap-2">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-foreground/70" />
                  <span>
                    <span className="text-foreground">{what}:</span> {how}
                  </span>
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">
              Shipping to your main branch, pushing, deleting, and team, security or connection
              settings stay here in Worklyn.
            </p>
          </section>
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
