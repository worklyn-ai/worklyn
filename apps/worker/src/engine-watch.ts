/**
 * The coding AIs of this machine, kept up to date while Worklyn runs (D241): one that is
 * installed, updated or removed shows by itself. Looking is cheap: only the dates of files and
 * folders are read, and an AI is started (to ask its version and models) only when those changed.
 */
import { lstat, stat } from 'node:fs/promises';
import { delimiter, isAbsolute, join } from 'node:path';
import type { EngineAccount, EngineId, InstalledEngine } from '@worklyn/shared';
import { probeEngines, resolveEngineCommands, type EngineCommands } from './engines.js';
import { commandFolders } from './find-command.js';

/** An AI that is there but didn't answer (still being installed, say) is asked again after this. */
const RETRY_MS = 30_000;
/** One that is too old, or that named no models (not signed in yet, say). */
const ASK_AGAIN_MS = 5 * 60_000;
/** Everything is asked again this often: an AI's maker can add a model any time. */
const ALL_MS = 60 * 60_000;

/** What tells one version of a file or folder from the next; null when it isn't there. */
export const printOf = (path: string): Promise<string | null> =>
  stat(path)
    // Windows' app aliases can only be looked at as links.
    .catch(() => lstat(path))
    .then(
      (s) => `${s.size}:${s.mtimeMs}`,
      () => null,
    );

interface Seen {
  /** The command and its files; null when there are none. */
  print: string | null;
  engine: InstalledEngine | null;
  streams: boolean;
  tooOld: boolean;
  /** When to ask it again although nothing changed. */
  again: number;
}

export interface EngineChanges {
  added: InstalledEngine[];
  removed: InstalledEngine[];
  tooOld: EngineId[];
}

const identity = (a: EngineAccount | null | undefined) =>
  JSON.stringify([a?.method, a?.email, a?.organization]);

export class EngineWatch {
  /** How to start each AI: the same object always, so a run uses the newest. */
  readonly commands: Record<EngineId, string[]>;
  #seen = new Map<EngineId, Seen>();
  #folders: string | null = null;
  #allAt = 0;

  constructor(
    private readonly given: EngineCommands,
    private readonly allowed: Set<EngineId>,
    private readonly readAccount: (id: EngineId) => Promise<EngineAccount | null>,
    private readonly probe: typeof probeEngines = probeEngines,
  ) {
    this.commands = resolveEngineCommands(given);
  }

  get installed(): InstalledEngine[] {
    return [...this.#seen.values()].flatMap((s) => (s.engine ? [s.engine] : []));
  }
  has(id: EngineId) {
    return !!this.#seen.get(id)?.engine;
  }
  streams(id: EngineId) {
    return !!this.#seen.get(id)?.streams;
  }

  /** The command and the dates of its files, or null when there is nothing to start. */
  async #print(id: EngineId): Promise<string | null> {
    const command = this.commands[id];
    const files = command.filter((part) => isAbsolute(part));
    if (!isAbsolute(command[0]!)) {
      // Started by its name: the first one on PATH.
      for (const dir of (process.env.PATH ?? '').split(delimiter)) {
        const file = dir && join(dir, command[0]!);
        const found = file && ((await printOf(file)) ?? (await printOf(`${file}.exe`)));
        if (found) return JSON.stringify([command, file, found]);
      }
      return null;
    }
    const prints = await Promise.all(files.map(printOf));
    return prints.includes(null) ? null : JSON.stringify([command, prints]);
  }

  /** Look again: which AIs came, went or changed. */
  async look(now = Date.now()): Promise<EngineChanges> {
    const folders = commandFolders();
    const dates = JSON.stringify([folders, await Promise.all(folders.map(printOf))]);
    if (dates !== this.#folders) {
      Object.assign(this.commands, resolveEngineCommands(this.given));
      this.#folders = dates;
    }
    const all = now - this.#allAt >= ALL_MS;
    if (all) this.#allAt = now;
    const prints = new Map<EngineId, string | null>();
    for (const id of this.allowed) {
      const print = await this.#print(id);
      const seen = this.#seen.get(id);
      if (all || !seen || seen.print !== print || now >= seen.again) prints.set(id, print);
    }
    const changes: EngineChanges = { added: [], removed: [], tooOld: [] };
    if (!prints.size) return changes;

    const found = await this.probe(this.commands, new Set(prints.keys()));
    for (const [id, print] of prints) {
      const before = this.#seen.get(id);
      const tooOld = found.tooOld.includes(id);
      let engine = found.installed.find((e) => e.id === id) ?? null;
      let again = tooOld ? now + ASK_AGAIN_MS : Infinity;
      if (engine) {
        engine = withAccount(engine, await this.readAccount(id).catch(() => null));
        if (!engine.models?.length && id !== 'gemini') again = now + ASK_AGAIN_MS;
      } else if (!tooOld && print !== null) {
        // It is there but didn't answer (a busy computer, an update going on): it stays as it was.
        engine = before?.engine ?? null;
        again = now + RETRY_MS;
      }
      const streams = found.streamsText.has(id) || (engine === before?.engine && !!before?.streams);
      this.#seen.set(id, { print, engine, streams, tooOld, again });
      if (engine && engine.version !== before?.engine?.version) changes.added.push(engine);
      if (!engine && before?.engine) changes.removed.push(before.engine);
      if (tooOld && !before?.tooOld) changes.tooOld.push(id);
    }
    return changes;
  }

  /** Read again who each AI is signed in as (D122). True when one has another account now. */
  async lookAtAccounts(): Promise<boolean> {
    let switched = false;
    for (const [id, seen] of this.#seen) {
      if (!seen.engine) continue;
      const account = await this.readAccount(id).catch(() => null);
      const now = this.#seen.get(id);
      if (!now?.engine) continue;
      if (identity(account) !== identity(now.engine.account)) {
        switched = true;
        // Its models can be others too.
        now.again = 0;
      }
      now.engine = withAccount(now.engine, account);
    }
    return switched;
  }
}

function withAccount(engine: InstalledEngine, account: EngineAccount | null): InstalledEngine {
  const rest = { ...engine };
  delete rest.account;
  return account ? { ...rest, account } : rest;
}
