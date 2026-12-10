import { readEngineAccount } from './accounts.js';
import { execFile } from 'node:child_process';
import {
  ENGINE_ORDER,
  ENGINES,
  engineIdSchema,
  type EngineId,
  type InstalledEngine,
} from '@worklyn/shared';
import type { AgentRunInput, AgentRunResult } from './agent-process.js';
import { runClaude } from './claude.js';
import { runCodex } from './codex.js';
import { resolveCommand } from './find-command.js';
import { runGemini } from './gemini.js';

/** How to start each coding AI; a missing entry means its usual command (claude, codex, gemini). */
export type EngineCommands = Partial<Record<EngineId, string[]>>;

/** Every AI's command, resolved so it can start without a shell (Windows launchers, D96). */
export function resolveEngineCommands(given: EngineCommands = {}): Record<EngineId, string[]> {
  return Object.fromEntries(
    ENGINE_ORDER.map((id) => [
      id,
      resolveCommand(ENGINES[id].command, given[id] ?? [ENGINES[id].command]),
    ]),
  ) as Record<EngineId, string[]>;
}

/** Commands from the environment: WORKLYN_CLAUDE_BIN, WORKLYN_CODEX_BIN, WORKLYN_GEMINI_BIN. */
export function engineCommandsFromEnv(env: NodeJS.ProcessEnv = process.env): EngineCommands {
  const out: EngineCommands = {};
  for (const id of ENGINE_ORDER) {
    const bin = env[`WORKLYN_${id.toUpperCase()}_BIN`];
    if (bin) out[id] = [bin];
  }
  return out;
}

/**
 * The AIs this machine may use (WORKLYN_ENGINES="claude,gemini"); all of them when unset. Lets
 * a machine owner keep an installed AI out of Worklyn.
 */
export function allowedEngines(env: NodeJS.ProcessEnv = process.env): Set<EngineId> {
  const list = env.WORKLYN_ENGINES?.split(',')
    .map((s) => engineIdSchema.safeParse(s.trim().toLowerCase()).data)
    .filter((id): id is EngineId => !!id);
  return new Set(list?.length ? list : ENGINE_ORDER);
}

function output(command: string[], args: string[]): Promise<string | null> {
  const [cmd, ...prefix] = command;
  if (!cmd) return Promise.resolve(null);
  return new Promise((resolve) => {
    execFile(
      cmd,
      [...prefix, ...args],
      { timeout: 15_000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout) => resolve(err ? null : stdout),
    );
  });
}

export interface EngineProbe {
  installed: InstalledEngine[];
  /** AIs that can stream the answer as it is written (D95). */
  streamsText: Set<EngineId>;
  /** Installed but too old for headless JSON output: said once, in the terminal. */
  tooOld: EngineId[];
}

/** Which AIs are installed and usable here: their versions, and what each can do. */
export async function probeEngines(
  commands: Record<EngineId, string[]>,
  allowed: Set<EngineId> = new Set(ENGINE_ORDER),
  /** Where the AIs keep their sign-in (D97); tests point it at a folder of their own. */
  accountsFrom: { env: NodeJS.ProcessEnv; home?: string } = { env: process.env },
): Promise<EngineProbe> {
  const probe: EngineProbe = { installed: [], streamsText: new Set(), tooOld: [] };
  const results = await Promise.all(
    ENGINE_ORDER.filter((id) => allowed.has(id)).map(async (id) => {
      const command = commands[id];
      const versionOut = await output(command, ['--version']);
      const version = versionOut?.match(/\d+\.\d+\.\d+/)?.[0] ?? null;
      if (!version) return null;
      // The headless JSON mode Worklyn reads, and live text where there is one.
      const help =
        id === 'codex'
          ? await output(command, ['exec', '--help'])
          : await output(command, ['--help']);
      const usable =
        id === 'claude'
          ? true
          : id === 'codex'
            ? !!help?.includes('--json')
            : !!help?.includes('stream-json');
      const streams =
        id === 'claude' ? !!help?.includes('--include-partial-messages') : id === 'gemini';
      const account = usable
        ? await readEngineAccount(id, accountsFrom.env, accountsFrom.home)
        : null;
      return { id, version, usable, streams, account };
    }),
  );
  for (const r of results) {
    if (!r) continue;
    if (!r.usable) {
      probe.tooOld.push(r.id);
      continue;
    }
    probe.installed.push({
      id: r.id,
      version: r.version,
      ...(r.account && { account: r.account }),
    });
    if (r.streams) probe.streamsText.add(r.id);
  }
  return probe;
}

/** Run one agent with the given AI. */
export function runAgent(engine: EngineId, input: AgentRunInput): Promise<AgentRunResult> {
  switch (engine) {
    case 'codex':
      return runCodex(input);
    case 'gemini':
      return runGemini(input);
    default:
      return runClaude(input);
  }
}
