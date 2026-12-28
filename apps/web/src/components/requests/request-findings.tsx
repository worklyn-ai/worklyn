import { useState } from 'react';
import { CheckCircle2, FileCheck2, Loader2, MessageCircleQuestion } from 'lucide-react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import type { ChatMessage, ChatProposal } from '@worklyn/shared';
import { Markdown } from '@/components/chat/markdown';
import { SizePick } from '@/components/requests/request-size';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { errorMessage } from '@/lib/api';
import { useAcceptProposal } from '@/lib/queries';
import { firstName } from '@/lib/request-handler';
import { useRequest } from '@/lib/requests';

type Finding = Extract<ChatProposal, { kind: 'solution' | 'question' }>;

/** What a chat about a request found (D253): checked here, then it goes to the request. */
export function RequestFindings({
  conversationId,
  requestId,
  message,
}: {
  conversationId: string;
  requestId: string;
  message: ChatMessage;
}) {
  const r = useRequest(requestId).data;
  const keep = useAcceptProposal(conversationId);
  const [draft, setFound] = useState(message.proposal as Finding);
  // The AI can't make it less sensitive: only the switch, pressed by a person, does.
  const [calm, setCalm] = useState(false);
  const [editing, setEditing] = useState(false);
  const found: Finding =
    draft.kind === 'solution' && r?.sensitive && !calm ? { ...draft, sensitive: true } : draft;
  const solution = found.kind === 'solution';
  const who = firstName(r?.by?.name);
  if (!r) return null;

  if (message.proposalResult) {
    return (
      <div className="mt-3 flex flex-wrap items-center gap-2 rounded-2xl border p-3 text-sm">
        <CheckCircle2 className="size-4 text-success" />
        {solution ? 'Saved to the request.' : `Sent to ${who}.`}
        <Link to={`/requests/${requestId}`} className="text-primary">
          Open R-{r.number}
        </Link>
      </div>
    );
  }

  const waits = r.can.review || r.can.check;
  const may = solution ? r.can.solve : waits || r.can.say;
  const empty = !(solution ? found.solution : found.text).trim();
  const save = () =>
    keep.mutate(
      { messageId: message.id, proposal: found },
      {
        onSuccess: () => toast.success(solution ? 'Saved to the request' : `Sent to ${who}`),
        onError: (err) => toast.error(errorMessage(err)),
      },
    );

  return (
    <section className="mt-3 rounded-2xl border text-sm">
      <h3 className="flex flex-wrap items-center gap-2 border-b px-4 py-3 font-semibold">
        {solution ? (
          <FileCheck2 className="size-4" />
        ) : (
          <MessageCircleQuestion className="size-4" />
        )}
        {solution ? `Solution for R-${r.number}` : `Question for ${who}`}
        <span className="ml-auto text-xs font-normal text-muted-foreground">
          {solution ? 'Only developers and their agents see it' : `${who} reads this`}
        </span>
      </h3>
      <div className="flex flex-col gap-4 p-4">
        {found.kind === 'question' ? (
          <Textarea
            aria-label="Your question"
            rows={3}
            maxLength={4_000}
            value={found.text}
            onChange={(e) => setFound({ ...found, text: e.target.value })}
          />
        ) : (
          <>
            {editing ? (
              <Textarea
                aria-label="The solution"
                rows={10}
                maxLength={4_000}
                value={found.solution}
                onChange={(e) => setFound({ ...found, solution: e.target.value })}
              />
            ) : (
              <Markdown text={found.solution} />
            )}
            {(['touches', 'risks'] as const).map((key) =>
              editing || found[key] ? (
                <div key={key}>
                  <p className="mb-1 text-xs text-muted-foreground">
                    {key === 'touches' ? 'Touches' : 'Watch out'}
                  </p>
                  {editing ? (
                    <Textarea
                      aria-label={key === 'touches' ? 'Touches' : 'Watch out'}
                      rows={2}
                      maxLength={2_000}
                      value={found[key]}
                      onChange={(e) => setFound({ ...found, [key]: e.target.value })}
                    />
                  ) : (
                    <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{found[key]}</p>
                  )}
                </div>
              ) : null,
            )}
            {r.can.review && (
              <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
                <SizePick
                  size={found.size}
                  sensitive={found.sensitive}
                  onSize={(size) => setFound({ ...found, size })}
                  onSensitive={(sensitive) => {
                    setCalm(!sensitive);
                    setFound({ ...found, sensitive });
                  }}
                />
              </div>
            )}
          </>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t px-4 py-3">
        <Button size="sm" disabled={!may || empty || keep.isPending} onClick={save}>
          {keep.isPending && <Loader2 className="size-3.5 animate-spin" />}
          {solution ? 'Save to the request' : `Send to ${who}`}
        </Button>
        {solution && (
          <Button size="sm" variant="outline" onClick={() => setEditing((e) => !e)}>
            {editing ? 'Preview' : 'Edit'}
          </Button>
        )}
        <span className="text-xs text-muted-foreground">
          {!may
            ? 'Only who handles it, a lead developer or an owner can.'
            : solution
              ? r.dev?.agreed && 'It replaces the solution saved before.'
              : waits
                ? 'The request waits for the answer.'
                : 'A message: nothing waits for the answer.'}
        </span>
      </div>
    </section>
  );
}
