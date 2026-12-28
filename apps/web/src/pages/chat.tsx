import { ProjectName, projectOption } from '@/components/projects/project-mark';
import { lazy, Suspense, useState, type ReactNode } from 'react';
import { MessageSquarePlus, MessagesSquare, Plus } from 'lucide-react';
import { motion } from 'motion/react';
import { Link, useParams, useNavigate } from 'react-router';
import { ChatPanel } from '@/components/chat/chat-panel';
import { EmptyMark } from '@/components/effects/empty-mark';
import { Button } from '@/components/ui/button';
import { useConversations, useIsOwner, useWorkProjects } from '@/lib/queries';
import { Pick } from '@/components/ui/select';
import { WelcomeChecklist } from '@/components/welcome-checklist';

/** Opened rarely, and large: it loads when it is. */
const ProjectSheet = lazy(async () => ({
  default: (await import('@/components/projects/project-sheet')).ProjectSheet,
}));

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
      {creating && (
        <Suspense fallback={null}>
          <ProjectSheet open onOpenChange={setCreating} project={null} />
        </Suspense>
      )}
    </div>
  );
}

/** Chat (D69): conversations with agents about a project, like a chat assistant. */
export function ChatPage({ welcome }: { welcome?: ReactNode } = {}) {
  const { id } = useParams();
  const navigate = useNavigate();
  const projects = useWorkProjects();
  const conversations = useConversations();
  const [projectId, setProjectId] = useState<string>('');

  const list = conversations.data ?? [];
  const current = list.find((c) => c.id === id) ?? null;
  const projectList = projects.data ?? [];
  const chosenProject = current?.projectId ?? (projectId || projectList[0]?.id || '');
  const projectName = projectList.find((p) => p.id === chosenProject)?.name;

  if (projects.isSuccess && projectList.length === 0) return <NoProjectYet />;

  return (
    <div className="flex h-[calc(100dvh-3.8rem)]">
      <section className="relative flex min-w-0 flex-1 flex-col">
        {chosenProject && (
          <ChatPanel
            key={id ?? `new-${chosenProject}`}
            conversationId={id ?? null}
            projectId={chosenProject}
            {...(projectName && { projectName })}
            onConversation={(newId) => navigate(`/chat/${newId}`, { replace: true })}
            {...(!id && { emptyExtra: welcome ?? <WelcomeChecklist /> })}
            toolbarStart={
              current ? (
                <>
                  <span className="rounded-full border px-2.5 py-1 text-xs text-muted-foreground">
                    <ProjectName id={current.projectId} name={current.projectName} />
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
                  options={projectList.map((p) => projectOption(p))}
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
