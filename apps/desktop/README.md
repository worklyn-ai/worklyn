# Worklyn for Windows, Mac and Linux

The Worklyn app: a window around the screens your own server delivers at `/desktop`, with a
terminal, Quick ask over any program (Ctrl Shift Space), and an icon near the clock.

## Install it

Download `Worklyn-Setup-<version>.exe` from the
[latest release](https://github.com/worklyn-ai/worklyn/releases/latest) and open it. It is not
signed yet, so Windows warns first: More info, then Run anyway. Its SHA-256 is beside it.

**Linux** (64-bit Intel/AMD): download the `.deb` (Ubuntu 22.04, Debian 12, Mint 21 or later) from the
same page, then `sudo apt install ./Worklyn-<version>-linux-x64.deb`. For other systems there is an
`.AppImage`: make it executable and open it. Ubuntu 24.04 and later don't let an AppImage use the
app's sandbox, so use the `.deb` there. Check that a file is ours:

```sh
gh attestation verify Worklyn-<version>-linux-x64.deb -R worklyn-ai/worklyn
```

**Mac** (macOS 13 or later): download the `.dmg` for your Mac (`arm64` for Apple silicon, `x64` for
Intel), open it, and drag Worklyn to Applications.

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

## Make the Linux packages

On Linux (`.github/workflows/linux-app.yml` does the same): unpack `electron-v45.8.2-linux-x64.zip`, then

```sh
pnpm install && pnpm build && node scripts/release.mjs
(cd apps/desktop/node_modules/node-pty && npx node-gyp rebuild)
node scripts/desktop.mjs ~/electron/45.8.2
node scripts/linux.mjs                # the .deb; for the AppImage too, add a folder with
                                      # `appimagetool` and `runtime` from github.com/AppImage
sh apps/desktop/linux/test.sh release/desktop/linux/Worklyn/worklyn-desktop
```

## Make the Mac app

On a Mac (`.github/workflows/mac-app.yml` does the same, and says which secrets it signs with): unpack
`electron-v45.8.2-darwin-arm64.zip` with `ditto -x -k`, then

```sh
pnpm install && pnpm build && node scripts/release.mjs
node scripts/desktop.mjs ~/electron/45.8.2
node scripts/mac.mjs                  # the .dmg; without a certificate, for this Mac only
sh apps/desktop/mac/test.sh release/desktop/mac/Worklyn.app
```

## Make the installer

Needs [Inno Setup 6](https://jrsoftware.org/isinfo.php), once: `winget install JRSoftware.InnoSetup`.
After the two build commands above:

```sh
node scripts/installer.mjs
```

It makes `release\desktop\Worklyn-Setup-<version>.exe`, with its SHA-256 beside it. It installs for
you only, in `%LOCALAPPDATA%\Programs\Worklyn`, without an administrator. A newer one installs over
the old one. Uninstalling keeps your data: `%USERPROFILE%\.worklyn` (projects, tasks, history) and
`%APPDATA%\Worklyn` (the app's settings).

The installer is not signed yet, so Windows SmartScreen warns when someone downloads it.

## Make the Microsoft Store package

Needs `makeappx.exe` and `makepri.exe` from the Windows SDK. After the two build commands above:

```sh
node scripts/store.mjs
```

It makes `release\desktop\Worklyn-Store-<version>.msix`, not signed: Microsoft signs it in the Store.
What the Store page says is in `store/listing.md`.

## Try it without touching your own Worklyn

Give the app its own folders and port:

```sh
WORKLYN_DESKTOP_DIR=/c/temp/app WORKLYN_DATA_DIR=/c/temp/data WORKLYN_PORT=5790 \
  ./release/desktop/Worklyn/Worklyn.exe
```

(Git Bash. In PowerShell, set them first with `$env:WORKLYN_PORT = '5790'` and so on.)

## More than one workspace

The name at the top of the side menu opens the list: the Worklyn on this computer, your teams', and
Join another workspace. Your own goes on while you look at a team's.

**Your computer can work for a team too.** An owner adds it on the Workers page and sends you its
link. Open it, or paste it under Join my team, and say yes. Their tasks then run here while the app
is open, with your files and AI accounts, so say yes only to people you trust. Stop it from the same
list or from the icon near the clock.

`worklyn://` links ("Open in the Worklyn app") work once the app is installed with its installer.

## Where things are

| Folder                | What                                                           |
| --------------------- | -------------------------------------------------------------- |
| `src/main.js`         | The windows, the menu, the icon near the clock, the rights     |
| `src/server.js`       | Finds or starts the Worklyn on this computer                   |
| `src/places.js`       | The workspaces it knows, and the list to switch between them   |
| `src/worker.js`       | This computer working for a team                               |
| `src/preload.cjs`     | The few things a page may ask the app                          |
| `src/start/`          | The opening and the first question                             |
| `src/terminal/`       | The terminal: its own page, and the process with the shells    |
| `../web/src/desktop/` | The app's screens: tabs, side by side, menu, search            |
| `scripts/desktop.mjs` | Puts it all together (in the repository's `scripts` folder)    |
| `src/linux.js`        | What Linux does differently                                    |
| `linux/`              | The menu entry, the AppImage's start, and a test that opens it |
| `installer/`          | What the installer does; `scripts/installer.mjs` makes it      |

Why it is built this way: D231 to D255 in `docs/decisions/decision-log.md`.

Not done yet: signing on Windows, automatic updates.
