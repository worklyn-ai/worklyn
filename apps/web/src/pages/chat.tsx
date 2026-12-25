import { useState } from 'react';
import { MessageSquarePlus, MessagesSquare, PanelLeft, Plus, Trash2 } from 'lucide-react';
import { motion } from 'motion/react';
import { Link, useParams, useNavigate } from 'react-router';
import { toast } from 'sonner';
import { ChatPanel } from '@/components/chat/chat-panel';
import { EmptyMark } from '@/components/effects/empty-mark';
import { ProjectSheet } from '@/components/projects/project-sheet';
import { timeAgo } from '@/components/tasks/task-status';
import { Button } from '@/components/ui/button';
import { errorMessage } from '@/lib/api';
import {
  useConversations,
  useDeleteConversation,
  useIsOwner,
  useWorkProjects,
} from '@/lib/queries';
import { cn } from '@/lib/utils';
import { Pick } from '@/components/ui/select';
import { WelcomeChecklist } from '@/components/welcome-checklist';

/**
 * Before any project exists: chats are about a project's code, so offer to add one right
 * here (owners), centred in the page.
 */
function NoProjectYet() {
  const isOwner = useIsOwner();
  const [creating, setCreating] = useState(false);
  return (
    <div className="flex min-h-[calc(100dvh-8rem)] flex-col items-center justify-center gap-8 px-4 py-8">
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
        className="flex max-w-md flex-col items-center gap-5 text-center"
      >
        <EmptyMark icon={MessagesSquare} />
        <div>
          <h1 className="text-lg font-semibold">Add a project to start chatting</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Agents read its code to answer, and turn your ideas into tasks.
          </p>
        </div>
        {isOwner ? (
          <Button onClick={() => setCreating(true)}>
            <Plus className="h-4 w-4" />
            New project
          </Button>
        ) : (
          <p className="text-sm text-muted-foreground">
            Ask a workspace owner to add one, or to let you open one.
          </p>
        )}
      </motion.div>
      <div className="w-full max-w-xl">
        <WelcomeChecklist />
      </div>
      <ProjectSheet open={creating} onOpenChange={setCreating} project={null} />
    </div>
  );
}

/** Chat (D69): conversations with agents about a project, like a chat assistant. */
export function ChatPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const projects = useWorkProjects();
  const conversations = useConversations();
  const remove = useDeleteConversation();
  const [projectId, setProjectId] = useState<string>('');
  const [showList, setShowList] = useState(false);

  const list = conversations.data ?? [];
  const current = list.find((c) => c.id === id) ?? null;
  const projectList = projects.data ?? [];
  const chosenProject = current?.projectId ?? (projectId || projectList[0]?.id || '');
  const projectName = projectList.find((p) => p.id === chosenProject)?.name;

  if (projects.isSuccess && projectList.length === 0) return <NoProjectYet />;

  return (
    <div className="flex h-[calc(100dvh-3.8rem)]">
      <aside
        className={cn(
          'w-72 shrink-0 flex-col border-r bg-background/40',
          showList ? 'absolute inset-y-0 left-0 z-30 flex md:hidden' : 'hidden',
        )}
      >
        <div className="flex flex-col gap-2 border-b p-3">
          <Button
            className="justify-start"
            variant="outline"
            onClick={() => {
              navigate('/chat');
              setShowList(false);
            }}
          >
            <MessageSquarePlus className="h-4 w-4" />
            New chat
          </Button>
        </div>
        <nav className="flex-1 overflow-y-auto p-2" aria-label="Chats">
          {list.length === 0 && (
            <p className="px-2 py-6 text-center text-xs text-muted-foreground">No chats yet</p>
          )}
          {list.map((c) => (
            <div
              key={c.id}
              className={cn(
                'group flex items-center gap-1 rounded-lg pr-1 transition-colors',
                c.id === id ? 'bg-accent' : 'hover:bg-accent/50',
              )}
            >
              <button
                type="button"
                onClick={() => {
                  navigate(`/chat/${c.id}`);
                  setShowList(false);
                }}
                className="min-w-0 flex-1 px-2.5 py-2 text-left"
              >
                <div className="truncate text-sm">{c.title}</div>
                <div className="truncate text-[11px] text-muted-foreground">
                  {c.projectName} · {timeAgo(c.updatedAt)}
                  {c.busy && ' · answering…'}
                </div>
              </button>
              <button
                type="button"
                aria-label={`Delete chat ${c.title}`}
                onClick={() =>
                  remove.mutate(c.id, {
                    onSuccess: () => {
                      if (c.id === id) navigate('/chat');
                    },
                    onError: (err) => toast.error(errorMessage(err)),
                  })
                }
                className="rounded-md p-1.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:text-destructive focus-visible:opacity-100"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </nav>
      </aside>

      <section className="relative flex min-w-0 flex-1 flex-col">
        <button
          type="button"
          aria-label="Show chats"
          onClick={() => setShowList((v) => !v)}
          className="absolute top-3 left-3 z-20 rounded-md p-1.5 text-muted-foreground hover:bg-accent md:hidden"
        >
          <PanelLeft className="h-4 w-4" />
        </button>
        {chosenProject && (
          <ChatPanel
            key={id ?? `new-${chosenProject}`}
            conversationId={id ?? null}
            projectId={chosenProject}
            {...(projectName && { projectName })}
            onConversation={(newId) => navigate(`/chat/${newId}`, { replace: true })}
            {...(!id && { emptyExtra: <WelcomeChecklist /> })}
            toolbarStart={
              current ? (
                <>
                  <span className="rounded-full border px-2.5 py-1 text-xs text-muted-foreground">
                    {current.projectName}
                  </span>
                  {current.requestId && (
                    <Link
                      to={`/requests/${current.requestId}`}
                      className="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
                    >
                      <MessageSquarePlus className="size-3" />
                      The request
                    </Link>
                  )}
                </>
              ) : (
                <Pick
                  size="sm"
                  aria-label="Project"
                  value={chosenProject}
                  onChange={setProjectId}
                  options={projectList.map((p) => ({ value: p.id, label: p.name }))}
                  className="h-8 rounded-full text-xs"
                />
              )
            }
            className="flex-1"
          />
        )}
      </section>
    </div>
  );
}
