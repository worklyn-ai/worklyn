import { opens, projectsOf } from '../services/access.js';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import type { Readable } from 'node:stream';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import type { ServerRepos } from '../live/server-repos.js';
import { findWorkerByToken } from '../services/workers.js';

const GIT_CONTENT_TYPES = [
  'application/x-git-upload-pack-request',
  'application/x-git-receive-pack-request',
];

type GitRequest = FastifyRequest<{ Params: { projectId: string; '*': string } }>;

/** Pushes carry their ref commands first; anything bigger than this is not a real push. */
const MAX_COMMANDS_BYTES = 64 * 1024;

/**
 * Read the ref update commands at the start of a receive-pack request ("<old> <new> <ref>"
 * pkt-lines up to a flush packet) without consuming the rest. Returns the refs and the bytes
 * read, which must be replayed to git before the remaining stream. Null if unreadable.
 */
export function readPushCommands(body: Readable): Promise<{ refs: string[]; head: Buffer } | null> {
  /** The refs if the commands are complete, null if malformed, undefined if more is needed. */
  const parse = (head: Buffer): string[] | null | undefined => {
    const refs: string[] = [];
    for (let pos = 0; ;) {
      if (head.length < pos + 4) return undefined;
      const len = Number.parseInt(head.subarray(pos, pos + 4).toString('latin1'), 16);
      if (!Number.isFinite(len)) return null;
      if (len === 0) return refs;
      if (len < 4) return null;
      if (head.length < pos + len) return undefined;
      const ref = head
        .subarray(pos + 4, pos + len)
        .toString('utf8')
        .split('\0')[0]!
        .trim()
        .split(' ')[2];
      if (!ref) return null;
      refs.push(ref);
      pos += len;
    }
  };

  return new Promise((resolve) => {
    let head = Buffer.alloc(0);
    const finish = (result: { refs: string[]; head: Buffer } | null) => {
      // Pause (not destroy): the caller replays `head` and pipes the rest to git.
      body.pause();
      body.off('data', onData);
      body.off('end', onEnd);
      body.off('error', onEnd);
      resolve(result);
    };
    const onData = (chunk: Buffer) => {
      head = Buffer.concat([head, chunk]);
      const refs = parse(head);
      if (refs) finish({ refs, head });
      else if (refs === null || head.length > MAX_COMMANDS_BYTES) finish(null);
    };
    const onEnd = () => finish(null);
    body.on('data', onData);
    body.on('end', onEnd);
    body.on('error', onEnd);
  });
}

/**
 * Smart HTTP endpoint for the server mirror (D47), implemented by delegating to
 * `git http-backend`. Authenticated with the worker credential (Bearer token), and scoped to
 * what that worker is doing right now:
 * - fetch: projects where it runs a task, or was asked to publish from;
 * - push: only the branches of its own running tasks (never the default branch, goal
 *   branches, other people's task branches or tags), so a leaked credential or a misled
 *   agent cannot change work people reviewed.
 */
export async function gitRoutes(
  app: FastifyInstance,
  {
    db,
    repos,
    isPublishing,
  }: {
    db: Kysely<Database>;
    repos: ServerRepos;
    isPublishing: (workerId: string, projectId: string) => boolean;
  },
) {
  // Keep git request bodies as raw streams (packfiles can be large and gzip-encoded).
  app.addContentTypeParser(GIT_CONTENT_TYPES, (_req, payload, done) => done(null, payload));

  const handler = async (request: GitRequest, reply: FastifyReply) => {
    const auth = request.headers.authorization ?? '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    const worker = token ? await findWorkerByToken(db, token) : null;
    if (!worker) {
      return reply.code(401).header('www-authenticate', 'Bearer').send('Unauthorized');
    }
    const projectId = request.params.projectId.replace(/\.git$/, '');
    const project = await db
      .selectFrom('projects')
      .select(['id', 'repo_url', 'default_branch'])
      .where('id', '=', projectId)
      .where('organization_id', '=', worker.organization_id)
      .executeTakeFirst();
    if (!project) return reply.code(404).send('Not found');

    const rest = request.params['*'];
    // Only the smart protocol endpoints; no path tricks.
    if (!/^(info\/refs|git-upload-pack|git-receive-pack)$/.test(rest)) {
      return reply.code(404).send('Not found');
    }

    // The branches of this worker's running tasks in this project.
    const ownBranches = new Set(
      (
        await db
          .selectFrom('executions')
          .innerJoin('tasks', 'tasks.id', 'executions.task_id')
          .select('tasks.branch')
          .where('executions.worker_id', '=', worker.id)
          .where('executions.status', 'in', ['leased', 'running'])
          .where('tasks.project_id', '=', project.id)
          .execute()
      ).map((r) => r.branch),
    );
    // Reference projects (D163): a worker running a task in a project that reads this one may
    // fetch it (never push to it: pushing below still needs a task branch of its own here).
    const readsAsReference = async () =>
      opens(await projectsOf(db, worker.owner_user_id), project.id) &&
      !!(await db
        .selectFrom('executions')
        .innerJoin('tasks', 'tasks.id', 'executions.task_id')
        .innerJoin('projects', 'projects.id', 'tasks.project_id')
        .select('executions.id')
        .where('executions.worker_id', '=', worker.id)
        .where('executions.status', 'in', ['leased', 'running'])
        .where('projects.organization_id', '=', worker.organization_id)
        .where('projects.reference_ids', 'like', `%"${project.id}"%`)
        .executeTakeFirst());
    if (!ownBranches.size && !isPublishing(worker.id, project.id) && !(await readsAsReference())) {
      return reply.code(403).send('This worker has no work in this project right now');
    }
    const query = request.url.includes('?') ? request.url.slice(request.url.indexOf('?') + 1) : '';
    const pushing =
      rest === 'git-receive-pack' ||
      (rest === 'info/refs' && /(^|&)service=git-receive-pack(&|$)/.test(query));
    if (pushing && !ownBranches.size) {
      return reply.code(403).send('This worker has no task branch to push in this project');
    }
    let pushHead: Buffer | null = null;
    if (rest === 'git-receive-pack') {
      if (request.headers['content-encoding']) {
        return reply.code(415).send('Compressed pushes are not accepted');
      }
      const commands = request.body ? await readPushCommands(request.body as Readable) : null;
      const allowed = (ref: string) =>
        ref.startsWith('refs/heads/') && ownBranches.has(ref.slice('refs/heads/'.length));
      if (!commands || !commands.refs.length || !commands.refs.every(allowed)) {
        request.log.warn(
          `Refused a push from worker ${worker.id}: ${commands?.refs.join(', ') || 'unreadable request'}`,
        );
        return reply.code(403).send('Workers may only push the branch of their own running task');
      }
      pushHead = commands.head;
    }
    // Make sure the mirror exists before the first clone. (Refreshing from the real remote
    // happens when work is dispatched, not on every git request.)
    if (!existsSync(repos.repoDir(project.id))) {
      await repos.prepare({
        id: project.id,
        repoUrl: project.repo_url,
        defaultBranch: project.default_branch,
      });
    }

    const repoDir = repos.repoDir(project.id);
    const relative = repoDir.slice(repos.base.length + '/repos'.length).replace(/\\/g, '/');

    const child = spawn('git', ['http-backend'], {
      windowsHide: true,
      env: {
        ...process.env,
        GIT_PROJECT_ROOT: `${repos.base}/repos`,
        GIT_HTTP_EXPORT_ALL: '1',
        PATH_INFO: `${relative}/${rest}`,
        REQUEST_METHOD: request.method,
        QUERY_STRING: query,
        CONTENT_TYPE: request.headers['content-type'] ?? '',
        REMOTE_USER: `worker-${worker.id}`,
        REMOTE_ADDR: request.ip,
        ...(request.headers['content-encoding'] && {
          HTTP_CONTENT_ENCODING: String(request.headers['content-encoding']),
        }),
        ...(request.headers['git-protocol'] && {
          GIT_PROTOCOL: String(request.headers['git-protocol']),
        }),
      },
    });

    reply.hijack();
    const res = reply.raw;
    if (request.method === 'POST' && request.body) {
      // Replay the ref commands already read for the check, then the rest of the stream.
      if (pushHead) child.stdin.write(pushHead);
      (request.body as Readable).pipe(child.stdin);
    } else child.stdin.end();

    // Parse the CGI response: headers, blank line, body.
    let headerBuf = Buffer.alloc(0);
    let headersSent = false;
    child.stdout.on('data', (chunk: Buffer) => {
      if (headersSent) {
        res.write(chunk);
        return;
      }
      headerBuf = Buffer.concat([headerBuf, chunk]);
      const text = headerBuf.toString('latin1');
      const end = text.search(/\r?\n\r?\n/);
      if (end === -1) return;
      const sep = text.slice(end).startsWith('\r\n\r\n') ? 4 : 2;
      let status = 200;
      const headers: Record<string, string> = {};
      for (const line of text.slice(0, end).split(/\r?\n/)) {
        const i = line.indexOf(':');
        if (i === -1) continue;
        const name = line.slice(0, i).trim();
        const value = line.slice(i + 1).trim();
        if (name.toLowerCase() === 'status') status = Number.parseInt(value, 10) || 200;
        else headers[name] = value;
      }
      res.writeHead(status, headers);
      headersSent = true;
      res.write(headerBuf.subarray(Buffer.byteLength(text.slice(0, end), 'latin1') + sep));
    });
    child.stderr.on('data', (d: Buffer) =>
      request.log.warn(`git http-backend: ${d.toString().trim()}`),
    );
    child.on('close', () => {
      if (!headersSent) res.writeHead(500);
      res.end();
    });
    child.on('error', () => {
      if (!headersSent) res.writeHead(500);
      res.end();
    });
  };

  app.get('/git/:projectId/*', handler);
  app.post('/git/:projectId/*', handler);
}
