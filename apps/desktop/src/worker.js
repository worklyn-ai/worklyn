// This computer working for a team's Worklyn (D236): one worker process per team, while the app
// is open. The team's server gives it tasks; the person here said yes to that first.
import { spawn } from 'node:child_process';
import { closeSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { afterCrash } from './logic.js';
import { busyIn, findNode, letGo, openLog } from './server.js';

/** The worker's exit code for "the server does not take me": trying again won't help. */
const REFUSED = 78;

export class LentWorker {
  #child = null;
  #stopped = false;
  #crashes = [];

  constructor({ entry, logFile, address, token, onRefused }) {
    Object.assign(this, { entry, logFile, address, token, onRefused });
    void this.#start();
  }

  async #start() {
    const node = await findNode();
    if (this.#stopped) return;
    const log = openLog(this.logFile);
    const { WORKLYN_DATA_DIR: dir, ...env } = process.env;
    this.#child = spawn(
      node.path,
      // --supervised: it stops when we let go. The app brings its own version, so nothing is
      // downloaded from the team's server.
      [this.entry, 'worker', '--server', this.address, '--no-auto-update', '--supervised'],
      {
        stdio: ['ignore', log, log, 'ipc'],
        windowsHide: true,
        env: {
          ...env,
          ...node.env,
          // Never the folder of the Worklyn on this computer.
          WORKLYN_DATA_DIR: dir ? join(dir, 'worker') : join(homedir(), '.worklyn-worker'),
          // Not on the command line: every program can read those.
          WORKLYN_WORKER_TOKEN: this.token,
          NO_COLOR: '1',
        },
      },
    );
    closeSync(log);
    this.#child.on('error', () => undefined);
    this.#child.on('exit', (code) => {
      this.#child = null;
      if (this.#stopped) return;
      const crashes = code === REFUSED ? null : afterCrash(this.#crashes, Date.now());
      if (!crashes) return this.onRefused(code === REFUSED);
      this.#crashes = crashes;
      setTimeout(() => !this.#stopped && void this.#start(), 5_000);
    });
  }

  busy() {
    return busyIn(this.#child);
  }

  stop() {
    this.#stopped = true;
    return this.#child ? letGo(this.#child) : Promise.resolve();
  }
}
