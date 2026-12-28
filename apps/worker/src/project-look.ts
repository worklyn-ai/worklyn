import { readFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import type { AppLook, LookColor, ProjectLook } from '@worklyn/shared';

/*
 * What a project looks like (D248), read from its own files without an AI: colours, fonts,
 * corners, shared parts, its frame (menu, header) and its screens. A drawing or a new page made
 * without this is a guess. A repository can hold several apps (web and phone), each with a look
 * of its own.
 */

const APPS = 3;
const COLORS = 16;
const SCREENS = 40;
const PARTS = 30;
const STYLE_FILES = 6;
const MAX_TEXT = 6_000;

const MANIFEST =
  /(^|\/)(package\.json|pubspec\.yaml|build\.gradle(\.kts)?|Package\.swift|composer\.json|Gemfile|manage\.py|pyproject\.toml|Cargo\.toml|pom\.xml|[^/]+\.(csproj|vbproj|pro))$/;
/** Not what people see: tests, documentation, built or borrowed files. */
const ASIDE =
  /(^|\/)(node_modules|vendor|dist|build|out|docs?|tests?|__tests__|e2e|spec|fixtures|examples?|infra|\.[^/]+)\/|\.(test|spec|stories|min)\.[a-z]+$|_test\.dart$/i;
const STYLE =
  /(^|\/)(tailwind\.config\.[cm]?[jt]s|colou?rs\.xml|[^/]*(global|theme|tokens|variable|palette|colou?rs?)[^/]*\.(css|scss|sass|less|dart|kt|swift|ts|js|xaml|axaml|qml|qss)|(app|index|main|styles?|base|root)\.(css|scss|sass|less|xaml|axaml|qss))$/i;
const CODE =
  /\.(tsx|jsx|vue|svelte|dart|kt|java|swift|html|php|erb|blade\.php|astro|xaml|axaml|qml|ui|fxml|razor|cshtml|jsp|twig|hbs|ejs|slint)$/i;
const FRAME =
  /^(app[-_]?)?(layout|shell|sidebar|side[-_]?nav|nav|navbar|nav[-_]?bar|navigation|header|top[-_]?bar|topnav|menu|tab[-_]?bar|bottom[-_]?nav|bottom[-_]?bar)([-_](bar|menu|screen))?$/i;
const LOGO = /(^|\/)[^/]*(logo|brand|wordmark|favicon)[^/]*\.(svg|png|webp|ico)$/i;

/** Names that say what a colour is for; these are the ones a drawing needs. */
const ROLE =
  /brand|primary|accent|secondary|background|\bbg\b|page|canvas|surface|card|panel|ink|foreground|\bfg\b|text|muted|soft|line|border|danger|error|alert|destructive|success|warning/i;
const FIRST = /brand|primary|accent/i;

/* ---------- Colours in the ways people write them ---------- */

const hex2 = (n: number) =>
  Math.round(Math.min(255, Math.max(0, n)))
    .toString(16)
    .padStart(2, '0');
const rgbHex = (r: number, g: number, b: number) => `#${hex2(r)}${hex2(g)}${hex2(b)}`;

function hslHex(h: number, s: number, l: number): string {
  const a = s * Math.min(l, 1 - l);
  const channel = (n: number) => {
    const k = (n + h / 30) % 12;
    return 255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  return rgbHex(channel(0), channel(8), channel(4));
}

function oklchHex(l: number, c: number, h: number): string {
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const L = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const M = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const S = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const out = (v: number) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
  return rgbHex(
    out(Math.max(0, 4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S)),
    out(Math.max(0, -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S)),
    out(Math.max(0, -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S)),
  );
}

const share = (v: string) => (v.endsWith('%') ? parseFloat(v) / 100 : parseFloat(v));

/** Any common way to write a solid colour, as #rrggbb; null when it is something else. */
export function toHex(raw: string): string | null {
  const v = raw.trim().replace(/;$/, '').trim().toLowerCase();
  let m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(v);
  if (m) return m[1]!.length === 6 ? v : `#${[...m[1]!].map((c) => c + c).join('')}`;
  m = /^(?:rgba?\()?(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})\)?$/.exec(v);
  if (m) {
    const [r, g, b] = [Number(m[1]), Number(m[2]), Number(m[3])];
    return Math.max(r, g, b) <= 255 ? rgbHex(r, g, b) : null;
  }
  m = /^(?:hsla?\()?([\d.]+)(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%\)?$/.exec(v);
  if (m) return hslHex(Number(m[1]) % 360, Number(m[2]) / 100, Number(m[3]) / 100);
  m = /^oklch\(([\d.]+%?)\s+([\d.]+)\s+([\d.]+)(?:deg)?\)$/.exec(v);
  if (m) return oklchHex(share(m[1]!), Number(m[2]), Number(m[3]));
  return null;
}

const tidy = (name: string) => name.replace(/^--(color-)?/, '').slice(0, 40);

/** Named colours of one style file, in its order. */
export function colorsIn(file: string, text: string): LookColor[] {
  const found: LookColor[] = [];
  const add = (name: string, value: string | null) => {
    if (value) found.push({ name: tidy(name), value });
  };
  if (/\.(css|scss|sass|less|qss)$/i.test(file)) {
    for (const m of text.matchAll(/(--[\w-]+|[$@][\w-]+)\s*:\s*([^;{}\n]{3,60})/g)) {
      // Three plain numbers are a colour only where the name says so.
      if (/^[\d.\s,%]+$/.test(m[2]!) && /radius|space|shadow|size|z-/i.test(m[1]!)) continue;
      add(m[1]!.replace(/^[$@]/, ''), toHex(m[2]!));
    }
  } else if (/\.a?xaml$/i.test(file)) {
    // <Color x:Key="Brand">#FF1F3BDB</Color> and <SolidColorBrush x:Key="Brand" Color="#1F3BDB"/>
    for (const m of text.matchAll(
      /<(?:Color|SolidColorBrush)\s+x:Key="([\w.]+)"(?:\s+Color="|\s*>\s*)#(?:[0-9a-f]{2})?([0-9a-f]{6})\b/gi,
    ))
      add(m[1]!, `#${m[2]!.toLowerCase()}`);
  } else if (/\.xml$/i.test(file)) {
    for (const m of text.matchAll(/<color name="([\w.]+)">\s*#(?:[0-9a-f]{2})?([0-9a-f]{6})\s*</gi))
      add(m[1]!, `#${m[2]!.toLowerCase()}`);
  } else {
    // Dart and Kotlin: brand = Color(0xFF1F3BDB)
    for (const m of text.matchAll(
      /(\w+)\s*(?::\s*Color\s*)?[=:]\s*(?:const\s+)?Color\(\s*0xff([0-9a-f]{6})\s*\)/gi,
    ))
      add(m[1]!, `#${m[2]!.toLowerCase()}`);
    // JavaScript, TypeScript and Swift: brand: '#1f3bdb'
    for (const m of text.matchAll(
      /['"]?([\w-]+)['"]?\s*[:=]\s*[^\n'"#]{0,24}['"](#[0-9a-f]{3,6})['"]/gi,
    ))
      add(m[1]!, toHex(m[2]!));
  }
  return found;
}

/** The ones that say what they are for come first: brand, then page, card, text and lines. */
function pick(all: LookColor[]): LookColor[] {
  const seen = new Set<string>();
  const once = all.filter((c) => !seen.has(c.name) && seen.add(c.name));
  const rank = (c: LookColor) => (FIRST.test(c.name) ? 0 : ROLE.test(c.name) ? 1 : 2);
  return once
    .map((c, i) => ({ c, i, r: rank(c) }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .slice(0, COLORS)
    .map((x) => x.c);
}

/* ---------- Fonts, corners ---------- */

const GENERIC =
  /^(inherit|initial|unset|var\(|system-ui|sans-serif|serif|monospace|ui-|-apple-system|blinkmacsystemfont|segoe ui|roboto mono|arial|helvetica|courier)/i;

function fontsIn(text: string): string[] {
  const names: string[] = [];
  const first = (list: string) => {
    for (const part of list.split(',')) {
      const name = part.trim().replace(/^['"]|['"]$/g, '');
      if (name && !GENERIC.test(name) && /^[\p{L}\d][\p{L}\d _+-]{1,39}$/u.test(name)) {
        names.push(name.replace(/_/g, ' '));
        return;
      }
    }
  };
  for (const m of text.matchAll(/(?:font-family|--font-[\w-]+)\s*:\s*([^;{}\n]+)/g)) first(m[1]!);
  for (const m of text.matchAll(/import\s*\{([^}]+)\}\s*from\s*['"]next\/font\/google['"]/g))
    for (const n of m[1]!.split(',')) first(n.split(/\s+as\s+/)[0]!);
  for (const m of text.matchAll(/fontFamily(?::\s*|=)['"]([^'"]+)['"]/gi)) first(m[1]!);
  for (const m of text.matchAll(/GoogleFonts\.([a-z]\w+?)(?:TextTheme)?\(/g))
    first(m[1]!.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase()));
  for (const m of text.matchAll(/fonts\.googleapis\.com\/css2?\?family=([\w+]+)/g))
    first(m[1]!.replace(/\+/g, ' '));
  return names;
}

function cornersIn(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(
    /(?:--radius[\w-]*|border-radius)\s*:\s*([\d.]+(?:px|rem|em))\s*[;}\n]/g,
  ))
    out.push(m[1]!);
  for (const m of text.matchAll(/\brounded(?:-(sm|md|lg|xl|2xl|3xl|full))?(?=[\s"'`])/g))
    out.push(m[1] ? `rounded-${m[1]}` : 'rounded');
  for (const m of text.matchAll(
    /(?:BorderRadius\.circular\(|RoundedCornerShape\(|\bcornerRadius(?:\(|:\s*)|CornerRadius=")(\d+)/g,
  ))
    out.push(`${m[1]}px`);
  return out;
}

/** Most used first. */
function common(values: string[], max: number): string[] {
  const count = new Map<string, number>();
  for (const v of values) count.set(v, (count.get(v) ?? 0) + 1);
  return [...count]
    .sort((a, b) => b[1] - a[1])
    .slice(0, max)
    .map(([v]) => v);
}

/* ---------- Screens ---------- */

const words = (s: string) =>
  s
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .replace(/[-_.]+/g, ' ')
    .trim()
    .toLowerCase();

/** What a file is as a screen: its address or its name; null when it is none. */
export function screenOf(path: string): string | null {
  const route = (dir: string) =>
    `/${dir
      .split('/')
      .filter((p) => p && !/^\(.*\)$|^@|^\[(locale|lang)\]$/.test(p))
      .join('/')}`;
  let m = /(?:^|\/)app\/((?:.*\/)?)page\.(?:tsx|jsx|ts|js)$/.exec(path);
  if (m) return route(m[1]!);
  m = /(?:^|\/)routes\/((?:.*\/)?)\+page\.svelte$/.exec(path);
  if (m) return route(m[1]!);
  m =
    /(?:^|\/)(?:pages|screens|views|routes)\/(?:.*\/)?([^/]+)\.(?:tsx|jsx|vue|svelte|dart|kt|swift|astro|php|xaml|axaml|qml|fxml|razor|cshtml|jsp|erb|twig|hbs|ejs|slint)$/i.exec(
      path,
    );
  if (m) {
    const name = m[1]!;
    if (/^(_|\[|index$|layout$|\+)|^use[A-Z]/.test(name)) return null;
    return words(name.replace(/([-_]?(page|screen|view))$/i, '')) || null;
  }
  m = /(?:^|\/)([^/]+)_(?:screen|page)\.dart$/.exec(path);
  if (m) return words(m[1]!);
  m =
    /(?:^|\/)([^/]+(?:Window|Page|View|Screen|Dialog))\.(?:xaml|axaml|qml|fxml)$/.exec(path) ??
    /(?:^|\/)([^/]+(?:Activity|Fragment|Screen))\.(?:kt|java)$/.exec(path) ??
    /(?:^|\/)([^/]+)\.(?:html|ui)$/i.exec(path);
  return m ? words(m[1]!.replace(/(Page|View|Screen|Activity|Fragment)$/, '')) || null : null;
}

/* ---------- One app ---------- */

/** The folder of the app a file belongs to: the nearest one with a manifest. */
function homes(files: string[]) {
  const roots = files
    .filter((f) => MANIFEST.test(f))
    .map((f) => (dirname(f) === '.' ? '' : dirname(f)))
    .sort((a, b) => b.length - a.length);
  return (f: string) => roots.find((r) => !r || f.startsWith(`${r}/`)) ?? '';
}

async function appLook(
  path: string,
  files: string[],
  read: (file: string) => Promise<string>,
): Promise<AppLook> {
  const depth = (f: string) => f.split('/').length;
  const styleScore = (f: string) =>
    /theme|tokens|palette|colou?r|tailwind|global/i.test(f) ? 0 : 1;
  const styles = files
    .filter((f) => STYLE.test(f))
    .sort((a, b) => styleScore(a) - styleScore(b) || depth(a) - depth(b))
    .slice(0, STYLE_FILES);
  const screens = [...new Set(files.map(screenOf).filter((s): s is string => s !== null))].sort();
  const frame = files
    .filter((f) => CODE.test(f) && FRAME.test(basename(f).replace(/\..*$/, '')))
    .sort((a, b) => depth(a) - depth(b))
    .slice(0, 6);
  const ui = files.filter(
    (f) => CODE.test(f) && /(^|\/)(components\/(ui|common|shared|base)|widgets|ui)\/[^/]+$/.test(f),
  );
  // A few real screens and parts tell which corners and fonts are used most.
  const sample = [
    ...new Set([...frame, ...ui.slice(0, 14), ...files.filter((f) => screenOf(f)).slice(0, 8)]),
  ];
  const styleTexts = await Promise.all(styles.map(async (f) => ({ f, text: await read(f) })));
  const codeTexts = await Promise.all(sample.map(read));
  const all = [...styleTexts.map((s) => s.text), ...codeTexts];
  return {
    path,
    colors: pick(styleTexts.flatMap(({ f, text }) => colorsIn(f, text))),
    dark: styleTexts.some(({ text }) =>
      /prefers-color-scheme:\s*dark|\.dark\b|data-theme=['"]?dark|darkMode|Brightness\.dark/.test(
        text,
      ),
    ),
    fonts: common(all.flatMap(fontsIn), 3),
    corners: common(all.flatMap(cornersIn), 4),
    parts: [...new Set(ui.map((f) => words(basename(f).replace(/\..*$/, ''))))]
      .sort()
      .slice(0, PARTS),
    frame,
    logos: files
      .filter((f) => LOGO.test(f))
      .sort(
        (a, b) => Number(/favicon/i.test(a)) - Number(/favicon/i.test(b)) || depth(a) - depth(b),
      )
      .slice(0, 3),
    screens: screens.slice(0, SCREENS),
    screenCount: screens.length,
    styleFiles: styles,
  };
}

/** The look of the checkout at `dir`, from its tracked files. */
export async function readLook(dir: string, tracked: string[]): Promise<ProjectLook> {
  const files = tracked.filter((f) => !ASIDE.test(f));
  const home = homes(files);
  const apps = new Map<string, string[]>();
  for (const f of files) {
    if (!STYLE.test(f) && !CODE.test(f) && !LOGO.test(f)) continue;
    const key = home(f);
    const list = apps.get(key);
    if (list) list.push(f);
    else apps.set(key, [f]);
  }
  const read = async (f: string) =>
    (await readFile(join(dir, f), 'utf8').catch(() => '')).slice(0, 200_000);
  const looks = await Promise.all(
    [...apps]
      // Only what has screens or a style of its own; a server's folder has neither.
      .filter(([, list]) => list.some((f) => screenOf(f) !== null || STYLE.test(f)))
      .sort((a, b) => b[1].length - a[1].length)
      .slice(0, APPS + 2)
      .map(([path, list]) => appLook(path, list, read)),
  );
  return {
    files: tracked.length,
    apps: looks
      .filter((a) => a.colors.length || a.screens.length || a.parts.length)
      // A phone app's inner platform folder says nothing its app doesn't.
      .filter((a) => a.screens.length || !looks.some((b) => b !== a && a.path.startsWith(b.path)))
      .slice(0, APPS),
  };
}

/** The look as part of what every agent starts from. */
export function lookText(look: ProjectLook): string {
  if (!look.apps.length) return '';
  const code = (list: string[]) => list.map((f) => `\`${f}\``).join(', ');
  const apps = look.apps.map((a) => {
    const lines = [
      a.colors.length &&
        `- Colours: ${a.colors.map((c) => `${c.name} ${c.value}`).join(', ')}${a.dark ? ' (it has a dark look too)' : ''}`,
      a.fonts.length && `- Fonts: ${a.fonts.join(', ')}`,
      a.corners.length && `- Corners used most: ${a.corners.join(', ')}`,
      a.frame.length && `- Menu, header and page frame: ${code(a.frame)}`,
      a.parts.length && `- Shared parts: ${a.parts.join(', ')}`,
      a.logos.length && `- Logo: ${code(a.logos)}`,
      a.screens.length &&
        `- Screens: ${a.screens.join(', ')}${a.screenCount > a.screens.length ? `, and ${a.screenCount - a.screens.length} more` : ''}`,
      a.styleFiles.length && `- Styles: ${code(a.styleFiles)}`,
    ].filter(Boolean);
    return `${look.apps.length > 1 || a.path ? `#### ${a.path || 'The project'}\n` : ''}${lines.join('\n')}`;
  });
  const text = `### Look and screens\nWhat people see today. Anything new must look like it belongs here.\n${apps.join('\n')}`;
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT).trimEnd()}…` : text;
}
