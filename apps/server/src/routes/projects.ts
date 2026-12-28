import type { FastifyInstance, FastifyReply } from 'fastify';
import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import {
  agentRoleSchema,
  avatarUploadSchema,
  projectAgentInputSchema,
  projectInputSchema,
  projectSetupSchema,
  projectStartSchema,
  projectUpdateSchema,
  referenceAddSchema,
  repoInspectInputSchema,
  kitStartSchema,
  studySchema,
  studyStartSchema,
  type ChatCommand,
  type Conversation,
  type FolderListing,
  type PluginSkill,
  type ProjectHarnessInfo,
  type ProjectKnowledge,
  type ProjectSetupResult,
  type RepoInspection,
  type HarnessAgentsResponse,
  type Project,
  type ProjectAgent,
} from '@worklyn/shared';
import { requireScope, requireOwner } from '../http/auth-plugin.js';
import { sendDrawing } from '../http/drawing.js';
import { parse } from '../http/errors.js';
import type { LiveBus } from '../live/bus.js';
import type { ServerRepos } from '../live/server-repos.js';
import { projectBranches } from '../services/base-branch.js';
import type { ProjectBranches } from '@worklyn/shared';
import { detectHarness, setupProject, startProject } from '../services/project-setup.js';
import { chatCommands, workflowOptions } from '../services/chat-commands.js';
import { warmReferences } from '../services/references.js';
import { addReferenceProject } from '../services/folder-snapshots.js';
import { audit } from '../services/context.js';
import {
  approveKit,
  openKit,
  projectKnowledge,
  removeKit,
  startKit,
  startStudy,
} from '../services/project-knowledge.js';
import { KIT_LABELS } from '../services/project-kit.js';
import { saveStudy } from '../services/project-study.js';
import { removePicture } from '../services/profile.js';
import {
  foundLogos,
  projectLogos,
  readFoundLogo,
  readProjectLogo,
  setProjectLogo,
} from '../services/project-logo.js';
import { inspectRepo, listFolders } from '../services/local-repos.js';
import {
  assignProjectAgent,
  listHarnessAgents,
  removeProjectAgent,
} from '../services/harness-agents.js';
import {
  createProject,
  deleteProject,
  getProject,
  listProjects,
  updateProject,
} from '../services/projects.js';

type IdParams = { Params: { id: string } };
type RoleParams = { Params: { id: string; role: string } };

export async function projectRoutes(
  app: FastifyInstance,
  {
    db,
    repos,
    bus,
    dispatch,
    pluginSkills,
    dataDir,
  }: {
    db: Kysely<Database>;
    repos: ServerRepos;
    bus: LiveBus;
    dispatch: () => void;
    dataDir: string;
    /** What the workspace's online machines' plugins offer (D175). */
    pluginSkills: (orgId: string) => { skills: PluginSkill[]; installed: Set<string> };
  },
) {
  /** The /commands this project's chat can run, like a terminal's (D175). */
  app.get<IdParams>('/api/projects/:id/commands', async (request): Promise<ChatCommand[]> => {
    const scope = requireScope(request, db);
    return chatCommands(scope, repos, pluginSkills(scope.orgId), request.params.id);
  });

  /** What new work can start from (D226). */
  app.get<IdParams>('/api/projects/:id/branches', async (request): Promise<ProjectBranches> =>
    projectBranches(requireScope(request, db), repos, request.params.id),
  );

  /** What a new or existing project can start with (D177). */
  app.get<{ Querystring: { projectId?: string; harnessFrom?: string } }>(
    '/api/workflows',
    async (request): Promise<ChatCommand[]> => {
      const scope = requireScope(request, db);
      return workflowOptions(scope, repos, pluginSkills(scope.orgId), {
        projectId: request.query.projectId || null,
        harnessFrom: request.query.harnessFrom || null,
      });
    },
  );

  /* ---------- Project builder (D162) ---------- */

  const started = (orgId: string, result: ProjectSetupResult) => {
    for (const t of result.tasks) bus.publish(orgId, { type: 'task.updated', taskId: t.id });
    if (result.tasks.length) dispatch();
    return result;
  };

  /** Start a project from nothing: a new repository on the Worklyn PC, set up for agents. */
  app.post('/api/projects/start', async (request, reply): Promise<ProjectSetupResult> => {
    const scope = requireOwner(request, db);
    const result = await startProject(repos, scope, parse(projectStartSchema, request.body));
    reply.code(201);
    return started(scope.orgId, result);
  });

  /** Set an existing project up for agents, now or later ("renew"). */
  app.post<IdParams>('/api/projects/:id/setup', async (request): Promise<ProjectSetupResult> => {
    const scope = requireOwner(request, db);
    return started(
      scope.orgId,
      await setupProject(repos, scope, request.params.id, parse(projectSetupSchema, request.body)),
    );
  });

  /**
   * Add a project to read (D163): a git URL, a git folder, or any plain folder (read through
   * Worklyn's own copy; the folder is never changed).
   */
  app.post('/api/projects/reference', async (request, reply) => {
    const scope = requireOwner(request, db);
    const result = await addReferenceProject(repos, scope, parse(referenceAddSchema, request.body));
    reply.code(201);
    return result;
  });

  /** What the repository already has for agents. */
  app.get<IdParams>('/api/projects/:id/harness', async (request): Promise<ProjectHarnessInfo> =>
    detectHarness(repos, requireScope(request, db), request.params.id),
  );

  /** Look at a repo or folder before adding it: detected branch, remote, local or not (D67). */
  // Pick a local project folder on the Worklyn PC (D79); owners only, like adding projects.
  app.get<{ Querystring: { path?: string } }>(
    '/api/local-folders',
    async (request): Promise<FolderListing> => {
      requireOwner(request, db);
      return listFolders(request.query.path?.trim() || null);
    },
  );

  app.post('/api/projects/inspect', async (request): Promise<RepoInspection> => {
    requireOwner(request, db);
    const { repoUrl } = parse(repoInspectInputSchema, request.body);
    return inspectRepo(repoUrl);
  });

  /* ---------- Imported harness agents (D59) ---------- */

  app.get<IdParams>(
    '/api/projects/:id/harness-agents',
    async (request): Promise<HarnessAgentsResponse> =>
      listHarnessAgents(requireScope(request, db), repos, request.params.id),
  );

  app.put<RoleParams>('/api/projects/:id/agents/:role', async (request): Promise<ProjectAgent> =>
    assignProjectAgent(
      requireOwner(request, db),
      repos,
      request.params.id,
      parse(agentRoleSchema, request.params.role),
      parse(projectAgentInputSchema, request.body),
    ),
  );

  app.delete<RoleParams>('/api/projects/:id/agents/:role', async (request, reply) => {
    await removeProjectAgent(
      requireOwner(request, db),
      request.params.id,
      parse(agentRoleSchema, request.params.role),
    );
    reply.code(204);
  });

  app.get('/api/projects', async (request): Promise<Project[]> =>
    listProjects(requireScope(request, db)),
  );

  app.post('/api/projects', async (request, reply): Promise<Project> => {
    const scope = requireOwner(request, db);
    const project = await createProject(scope, parse(projectInputSchema, request.body));
    reply.code(201);
    return project;
  });

  app.get<IdParams>('/api/projects/:id', async (request): Promise<Project> =>
    getProject(requireScope(request, db), request.params.id),
  );

  app.patch<IdParams>('/api/projects/:id', async (request): Promise<Project> => {
    const scope = requireOwner(request, db);
    // Strip keys the client did not send so partial updates do not apply defaults.
    const sent = (request.body ?? {}) as Record<string, unknown>;
    const parsed = parse(projectUpdateSchema, sent);
    const changes = Object.fromEntries(
      Object.entries(parsed).filter(([key]) => key in sent),
    ) as typeof parsed;
    const updated = await updateProject(scope, request.params.id, changes);
    // New reference projects (D163): get the server's copies ready before the first run.
    if (changes.references) warmReferences(db, repos, scope.orgId, changes.references);
    return updated;
  });

  /* ---------- What Worklyn knows about it (D248) ---------- */

  app.get<IdParams>('/api/projects/:id/knowledge', async (request): Promise<ProjectKnowledge> =>
    projectKnowledge(requireScope(request, db), repos, request.params.id),
  );

  /** An AI reads the whole project once, so every agent and draft starts from that. */
  app.post<IdParams>('/api/projects/:id/study', async (request, reply): Promise<Conversation> => {
    const { ai } = parse(studyStartSchema, request.body ?? {});
    const chat = await startStudy(requireScope(request, db), bus, request.params.id, ai);
    dispatch();
    reply.code(201);
    return chat;
  });

  /** Correct it by hand; empty forgets it. */
  app.put<IdParams>('/api/projects/:id/study', async (request, reply) => {
    const scope = requireScope(request, db);
    const { text } = parse(studySchema, request.body);
    const project = await getProject(scope, request.params.id);
    await saveStudy(db, project.id, text);
    await audit(scope, 'project.study_edited', { type: 'project', id: project.id });
    return reply.code(204).send();
  });

  /* ---------- Its UI kit (D254) ---------- */

  type KitParams = { Params: { id: string; kitId: string } };

  app.post<IdParams>('/api/projects/:id/kits', async (request, reply): Promise<Conversation> => {
    const input = parse(kitStartSchema, request.body ?? {});
    const chat = await startKit(requireScope(request, db), bus, request.params.id, input);
    dispatch();
    reply.code(201);
    return chat;
  });

  app.post<KitParams>('/api/projects/:id/kits/:kitId/approve', async (request, reply) => {
    await approveKit(requireScope(request, db), request.params.id, request.params.kitId);
    return reply.code(204).send();
  });

  app.delete<KitParams>('/api/projects/:id/kits/:kitId', async (request, reply) => {
    await removeKit(requireScope(request, db), request.params.id, request.params.kitId);
    return reply.code(204).send();
  });

  /** The kit as a page, in the same locked frame as a draft (D219). */
  app.get<KitParams>('/api/projects/:id/kits/:kitId', async (request, reply) => {
    const { id, kitId } = request.params;
    const kit = await openKit(requireScope(request, db), id, kitId);
    return sendDrawing(reply, { title: kit.title, html: KIT_LABELS + kit.html });
  });

  /* ---------- Its logo (D249) ---------- */

  app.get('/api/project-logos', async (request): Promise<Record<string, string>> =>
    projectLogos(requireScope(request, db)),
  );

  // Pictures are shown, never run: nothing in them may load or start anything.
  const picture = (reply: FastifyReply, type: string) =>
    reply
      .header('content-type', type)
      .header('x-content-type-options', 'nosniff')
      .header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");

  app.get<IdParams>('/api/project-logos/:id', async (request, reply) => {
    const { bytes, type } = await readProjectLogo(
      requireScope(request, db),
      dataDir,
      request.params.id,
    );
    return picture(reply, type)
      .header('cache-control', 'private, max-age=31536000, immutable')
      .send(bytes);
  });

  app.put<IdParams>(
    '/api/projects/:id/logo',
    { bodyLimit: 1024 * 1024 },
    async (request, reply) => {
      const scope = requireOwner(request, db);
      const { image } = parse(avatarUploadSchema, request.body);
      await setProjectLogo(scope, dataDir, request.params.id, image);
      return reply.code(204).send();
    },
  );

  app.delete<IdParams>('/api/projects/:id/logo', async (request, reply) => {
    await setProjectLogo(requireOwner(request, db), dataDir, request.params.id, null);
    return reply.code(204).send();
  });

  /** Pictures in its own files that look like a logo. */
  app.get<IdParams>('/api/projects/:id/found-logos', async (request): Promise<string[]> =>
    foundLogos(requireOwner(request, db), repos, request.params.id),
  );

  app.get<IdParams & { Querystring: { path?: string } }>(
    '/api/projects/:id/found-logo',
    async (request, reply) => {
      const { bytes, type } = await readFoundLogo(
        requireOwner(request, db),
        repos,
        request.params.id,
        String(request.query.path ?? ''),
      );
      return picture(reply, type).header('cache-control', 'private, no-cache').send(bytes);
    },
  );

  app.delete<IdParams>('/api/projects/:id', async (request, reply) => {
    const scope = requireOwner(request, db);
    const logo = (await projectLogos(scope))[request.params.id];
    await deleteProject(scope, request.params.id);
    if (logo) await removePicture(dataDir, logo.split('/').pop()!);
    return reply.code(204).send();
  });
}
