import { ProjectMark } from '@/components/projects/project-mark';
import { useRef, type ReactNode } from 'react';
import { FolderKanban, ListChecks, MessageSquare, Target, type LucideIcon } from 'lucide-react';
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { useBusinessNav } from '@/components/business/nav';
import { useBusinessView } from '@/lib/business-view';
import { keysHere } from '@/lib/keyboard-shortcuts';
import { NAV_ITEMS, type NavItem } from '@/lib/nav';
import { useConversations, useGoals, useProjects } from '@/lib/queries';
import { useRequests } from '@/lib/requests';
import { useRecentWork } from './crew';
import { matchOf } from './match';

interface Hit {
  /** Instead of the icon: a project's own logo. */
  mark?: ReactNode;
  icon: LucideIcon;
  label: string;
  hint: string;
  path: string;
}

/** One search for pages, chats, tasks, goals and projects. */
export function DeskSearch({
  open,
  onOpenChange,
  onGo,
  onBeside,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onGo: (path: string) => void;
  onBeside: (path: string) => void;
}) {
  const business = useBusinessView();
  const Found = business ? BusinessResults : BuilderResults;
  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Search"
      description={business ? 'Find a page or request' : 'Find a page, task, chat, goal or project'}
      // The value is only the address, so its letters are never what was searched for.
      filter={(_path, typed, keywords) => matchOf(typed, keywords?.[0] ?? '', keywords?.[1])}
    >
      {open && (
        <Found
          onPick={(path, next) => {
            onOpenChange(false);
            (next ? onBeside : onGo)(path);
          }}
        />
      )}
    </CommandDialog>
  );
}

type Pick = (path: string, beside: boolean) => void;

const pages = (items: NavItem[]): [string, Hit[]] => [
  'Go to',
  items.map((n) => ({ icon: n.icon, label: n.label, hint: n.description, path: n.to })),
];

function BusinessResults({ onPick }: { onPick: Pick }) {
  const { items } = useBusinessNav();
  const requests = useRequests().data ?? [];
  return (
    <Results
      onPick={onPick}
      groups={[
        pages(items),
        [
          'Requests',
          requests.slice(0, 100).map((r) => ({
            icon: ListChecks,
            label: r.title,
            hint: r.projectName,
            path: `/requests/${r.id}`,
          })),
        ],
      ]}
    />
  );
}

function BuilderResults({ onPick }: { onPick: Pick }) {
  const chats = useConversations().data ?? [];
  const goals = useGoals().data ?? [];
  const projects = useProjects().data ?? [];
  const work = useRecentWork();
  const groups: [string, Hit[]][] = [
    pages(NAV_ITEMS),
    [
      'Tasks',
      work.map((t) => ({
        icon: ListChecks,
        label: t.title,
        hint: t.projectName,
        path: `/tasks/${t.id}`,
      })),
    ],
    [
      'Chats',
      chats.slice(0, 50).map((c) => ({
        icon: MessageSquare,
        label: c.title,
        hint: c.projectName,
        path: `/chat/${c.id}`,
      })),
    ],
    [
      'Goals',
      goals.slice(0, 50).map((g) => ({
        icon: Target,
        label: g.title,
        hint: g.projectName,
        path: `/goals/${g.id}`,
      })),
    ],
    [
      'Projects',
      projects.map((p) => ({
        mark: <ProjectMark id={p.id} name={p.name} className="size-5 text-[9px]" />,
        icon: FolderKanban,
        label: p.name,
        hint: '',
        path: `/projects/${p.id}`,
      })),
    ],
  ];
  return <Results groups={groups} onPick={onPick} />;
}

function Results({ groups, onPick }: { groups: [string, Hit[]][]; onPick: Pick }) {
  const beside = useRef(false);
  return (
    <div
      // Which key or button chose it is known only here; cmdk tells just that it was chosen.
      onKeyDownCapture={(e) => {
        beside.current = e.ctrlKey || e.metaKey;
      }}
      onPointerDownCapture={(e) => {
        beside.current = e.ctrlKey || e.metaKey;
      }}
    >
      <CommandInput
        placeholder={`Search ${groups.map(([name]) => (name === 'Go to' ? 'pages' : name.toLowerCase())).join(', ')}…`}
      />
      <CommandList className="max-h-96">
        <CommandEmpty>Nothing found.</CommandEmpty>
        {groups.map(
          ([heading, items]) =>
            items.length > 0 && (
              <CommandGroup key={heading} heading={heading}>
                {items.map((i) => (
                  <CommandItem
                    key={i.path}
                    value={i.path}
                    keywords={[i.label, i.hint]}
                    onSelect={() => onPick(i.path, beside.current)}
                  >
                    {i.mark ?? <i.icon />}
                    <span className="max-w-[60%] truncate">{i.label}</span>
                    <span className="ml-auto truncate text-xs text-muted-foreground">{i.hint}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            ),
        )}
      </CommandList>
      <p className="border-t px-3 py-2 text-[11px] text-muted-foreground">
        <kbd className="font-mono">Enter</kbd> opens it here,{' '}
        <kbd className="font-mono">{keysHere('Ctrl Enter')}</kbd> beside
      </p>
    </div>
  );
}
