import { ChevronRight, SquarePen } from 'lucide-react';
import { Link } from 'react-router';
import type { RequestStatus, RequestSummary } from '@worklyn/shared';
import { Rows } from '@/components/requests/request-list';
import { Button } from '@/components/ui/button';
import { ListLoading } from '@/components/ui/loading';
import { errorMessage } from '@/lib/api';
import { dueState } from '@/lib/due';
import { useIsClient } from '@/lib/business-view';
import { useMe } from '@/lib/queries';
import { useRequests } from '@/lib/requests';

const OPEN: RequestStatus[] = ['review', 'question', 'approval', 'accepted', 'building', 'try'];
const SHOWN = 6;

function Part({ title, items, empty }: { title: string; items: RequestSummary[]; empty: string }) {
  return (
    <section>
      <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold">
        {title}
        {items.length > 0 && (
          <span className="font-normal text-muted-foreground tabular-nums">{items.length}</span>
        )}
      </h2>
      {items.length ? (
        <Rows items={items.slice(0, SHOWN)} />
      ) : (
        <p className="rounded-2xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
          {empty}
        </p>
      )}
      {items.length > SHOWN && (
        <Link
          to="/requests"
          className="mt-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          See all {items.length} <ChevronRight className="size-4" />
        </Link>
      )}
    </section>
  );
}

/** Where a Business person starts (D220): what waits for them, then how theirs are going. */
export function BusinessHomePage() {
  const me = useMe().data?.user;
  const client = useIsClient();
  const requests = useRequests();
  // Reviewing is done in the developers' view; looking at a client's request is done here (D230).
  const open = (requests.data ?? []).filter((r) => OPEN.includes(r.status));
  const waiting = open.filter((r) => r.needsYou && (r.status !== 'review' || r.checking));
  // A client has no "Try it" page: it is the first thing here (D229).
  const ready = client ? waiting.filter((r) => r.status === 'try') : [];
  const other = waiting.filter((r) => !ready.includes(r));
  const mine = open.filter((r) => (r.by?.id === me?.id || r.joined) && !waiting.includes(r));
  const late = open.filter((r) => r.by?.id === me?.id && dueState(r)?.tone === 'late').length;
  const line =
    [
      waiting.length > 0 &&
        `${waiting.length} ${waiting.length === 1 ? 'thing waits' : 'things wait'} for you`,
      late > 0 && `${late} late`,
    ]
      .filter(Boolean)
      .join(', ') || 'Nothing waits for you.';

  return (
    <div className="flex flex-col gap-10">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 data-greeting className="text-3xl font-semibold tracking-tight">
            Hello, {me?.name.split(' ')[0]}
          </h1>
          <p className="mt-1 text-muted-foreground">{requests.data ? line : ' '}</p>
        </div>
        <Button asChild>
          <Link to={client ? '/new' : '/chat'}>
            <SquarePen className="size-4" />
            New request
          </Link>
        </Button>
      </header>
      {requests.isPending ? (
        <ListLoading rows={3} />
      ) : requests.isError ? (
        <p className="text-sm text-destructive">{errorMessage(requests.error)}</p>
      ) : (
        <>
          {ready.length > 0 && <Part title="Ready to try" items={ready} empty="" />}
          {other.length > 0 && <Part title="Waits for you" items={other} empty="" />}
          <Part
            title="Your requests"
            items={mine}
            empty={
              waiting.length
                ? 'Nothing else is going on.'
                : client
                  ? 'Nothing is going on. Press New request to ask for something.'
                  : 'Nothing is going on. Tell the AI what you need.'
            }
          />
        </>
      )}
    </div>
  );
}
