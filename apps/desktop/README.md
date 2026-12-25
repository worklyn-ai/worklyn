# Worklyn for Windows

The Worklyn app: a window around the screens your own server delivers at `/desktop`, with a
terminal, Quick ask over any program (Ctrl Shift Space), and an icon near the clock. There is no
installer yet, so you put it together yourself.

## Build and open it

You need Windows, Node.js 24 and pnpm.

1. Download `electron-v45.8.2-win32-x64.zip` from
   [Electron's releases](https://github.com/electron/electron/releases/tag/v45.8.2) and unpack it,
   for example to `C:\electron\45.8.2`.
2. In the Worklyn folder:

   ```sh
   pnpm install
   pnpm build
   node scripts/desktop.mjs C:/electron/45.8.2
   ```

3. Open `release\desktop\Worklyn\Worklyn.exe`. It asks one thing: start Worklyn on this computer,
   or join your team's.

After a change, close the app (Quit, from the icon near the clock) and run the last two commands
again. A change in `apps/web` shows once the server you are connected to has the new build.

## Try it without touching your own Worklyn

Give the app its own folders and port:

```sh
WORKLYN_DESKTOP_DIR=/c/temp/app WORKLYN_DATA_DIR=/c/temp/data WORKLYN_PORT=5790 \
  ./release/desktop/Worklyn/Worklyn.exe
```

(Git Bash. In PowerShell, set them first with `$env:WORKLYN_PORT = '5790'` and so on.)

## Where things are

| Folder                | What                                                        |
| --------------------- | ----------------------------------------------------------- |
| `src/main.js`         | The windows, the menu, the icon near the clock, the rights  |
| `src/server.js`       | Finds or starts the Worklyn on this computer                |
| `src/preload.cjs`     | The few things a page may ask the app                       |
| `src/start/`          | The opening and the first question                          |
| `src/terminal/`       | The terminal: its own page, and the process with the shells |
| `../web/src/desktop/` | The app's screens: tabs, side by side, menu, search         |
| `scripts/desktop.mjs` | Puts it all together (in the repository's `scripts` folder) |

Why it is built this way: D231, D232 and D233 in `docs/decisions/decision-log.md`.

Not done yet: an installer, signing, automatic updates, Mac.
