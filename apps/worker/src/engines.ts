import { readEngineAccount } from './accounts.js';
import {
  ENGINE_ORDER,
  ENGINES,
  engineIdSchema,
  type EngineId,
  type InstalledEngine,
} from '@worklyn/shared';
import { runAntigravity } from './antigravity.js';
import type { AgentRunInput, AgentRunResult } from './agent-process.js';
import { runClaude } from './claude.js';
import { runCodex } from './codex.js';
import { runCopilot } from './copilot.js';
import { resolveCommand } from './find-command.js';
import { runGemini } from './gemini.js';
import { output, reportedModels } from './models.js';
import { runOpencode } from './opencode.js';

/** How to start each coding AI; a missing entry means its usual command (claude, codex…). */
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

/** Commands from the environment: WORKLYN_CLAUDE_BIN, WORKLYN_CODEX_BIN… */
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

/** Whether version a is b or newer. */
export function atLeast(a: string, b: string): boolean {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  const at = x!.findIndex((n, i) => n !== y![i]);
  return at < 0 || x![at]! > y![at]!;
}

/** The first Antigravity CLI known to take a run's settings (`--settings`) and prompt on stdin. */
const MIN_ANTIGRAVITY = '1.5.8';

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
  const look = async (id: EngineId) => {
    const command = commands[id];
    const versionOut = await output(command, ['--version']);
    const version = versionOut?.match(/\d+\.\d+\.\d+/)?.[0] ?? null;
    if (!version) return null;
    if (id === 'opencode') {
      // Version 1 has another headless format and other settings.
      const usable = Number.parseInt(version, 10) >= 2;
      return { id, version, usable, streams: false, account: null };
    }
    if (id === 'antigravity') {
      const usable = atLeast(version, MIN_ANTIGRAVITY);
      return { id, version, usable, streams: true, account: null };
    }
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
          : !!help?.includes(id === 'copilot' ? '--output-format' : 'stream-json');
    const streams =
      id === 'claude'
        ? !!help?.includes('--include-partial-messages')
        : id === 'gemini' || id === 'copilot';
    const account = usable
      ? await readEngineAccount(id, accountsFrom.env, accountsFrom.home)
      : null;
    return { id, version, usable, streams, account };
  };
  const results = await Promise.all(
    ENGINE_ORDER.filter((id) => allowed.has(id)).map(async (id) => {
      const found = await look(id);
      return found && { ...found, ...(found.usable && (await reportedModels(id, commands[id]))) };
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
      ...(r.models?.length && { models: r.models }),
      ...(Object.keys(r.modelNames ?? {}).length && { modelNames: r.modelNames }),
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
    case 'opencode':
      return runOpencode(input);
    case 'antigravity':
      return runAntigravity(input);
    case 'copilot':
      return runCopilot(input);
    default:
      return runClaude(input);
  }
}
