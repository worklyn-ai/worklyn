import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ownTemp, windowsSandbox } from './codex.js';
import { colorsIn, lookText, readLook, screenOf, toHex } from './project-look.js';

function folder(files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'worklyn-look-'));
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), body);
  }
  return { dir, files: Object.keys(files) };
}

describe('the look of a project (D248)', () => {
  it('reads colours however they are written', () => {
    expect(toHex('#Fa0')).toBe('#ffaa00');
    expect(toHex('rgb(31, 59, 219)')).toBe('#1f3bdb');
    expect(toHex('31 59 219')).toBe('#1f3bdb');
    expect(toHex('0 0% 100%')).toBe('#ffffff');
    expect(toHex('hsl(0, 100%, 50%)')).toBe('#ff0000');
    expect(toHex('oklch(1 0 0)')).toBe('#ffffff');
    expect(toHex('var(--x)')).toBeNull();
    expect(toHex('12px')).toBeNull();
    expect(
      colorsIn('lib/theme/app_palette.dart', 'static const accent = Color(0xFF7C3AED);'),
    ).toEqual([{ name: 'accent', value: '#7c3aed' }]);
    expect(colorsIn('values/colors.xml', '<color name="brand">#FF1F3BDB</color>')).toEqual([
      { name: 'brand', value: '#1f3bdb' },
    ]);
  });

  it('reads the theme of a desktop program', async () => {
    const { dir, files } = folder({
      'Desk/Desk.csproj': '',
      'Desk/App.xaml':
        '<Color x:Key="Brand">#FF1F3BDB</Color><SolidColorBrush x:Key="Line" Color="#DDDDDD"/>',
      'Desk/MainWindow.xaml': '<Border CornerRadius="6"><TextBlock FontFamily="Lato"/>',
    });
    expect((await readLook(dir, files)).apps[0]).toMatchObject({
      path: 'Desk',
      colors: [
        { name: 'Brand', value: '#1f3bdb' },
        { name: 'Line', value: '#dddddd' },
      ],
      fonts: ['Lato'],
      corners: ['6px'],
      screens: ['main window'],
    });
  });

  it('knows screens by their address or name', () => {
    expect(screenOf('web/src/app/[locale]/(main)/orders/[id]/page.tsx')).toBe('/orders/[id]');
    expect(screenOf('src/routes/(app)/cart/+page.svelte')).toBe('/cart');
    expect(screenOf('src/pages/ProjectDetailPage.tsx')).toBe('project detail');
    expect(screenOf('lib/screens/chat/chat_list_screen.dart')).toBe('chat list');
    expect(screenOf('src/lib/orders.ts')).toBeNull();
    // Desktop programs, Android and pages a server draws.
    expect(screenOf('Desk/MainWindow.xaml')).toBe('main window');
    expect(screenOf('Desk/Views/OrdersView.axaml')).toBe('orders');
    expect(screenOf('app/src/OrderListActivity.java')).toBe('order list');
    expect(screenOf('forms/settings.ui')).toBe('settings');
    expect(screenOf('Site/Views/Cart.cshtml')).toBe('cart');
    expect(screenOf('api/src/OrderService.java')).toBeNull();
  });

  it('describes each app of a repository, and leaves tests, docs and servers out', async () => {
    const { dir, files } = folder({
      'web/package.json': '{}',
      'web/src/styles/globals.css':
        ':root { --espresso: #3a2018; --brand: 31 59 219; --radius: 12px; --page: #eef1f6; }\n@media (prefers-color-scheme: dark) { :root { --brand: #8899ff; } }\nbody { font-family: "Inter", sans-serif; }',
      'web/src/components/layout/Sidebar.tsx': '<nav className="rounded-lg">',
      'web/src/components/ui/date-picker.tsx': '<div className="rounded-lg">',
      'web/src/pages/Orders.tsx': '',
      'web/src/pages/Orders.test.tsx': '',
      'web/public/logo.svg': '<svg/>',
      'phone/pubspec.yaml': '',
      'phone/lib/screens/home_screen.dart': 'BorderRadius.circular(14)',
      'phone/lib/theme/app_theme.dart': 'const primary = Color(0xFF00AA55); fontFamily: "Lato"',
      'api/package.json': '{}',
      'api/src/server.ts': '',
      'docs/theme.css': ':root { --brand: #ff0000; }',
    });
    const look = await readLook(dir, files);
    expect(look.files).toBe(files.length);
    expect(look.apps.map((a) => a.path)).toEqual(['web', 'phone']);
    const [web, phone] = look.apps;
    // What says its use comes first; the light value, not the dark one.
    expect(web!.colors).toEqual([
      { name: 'brand', value: '#1f3bdb' },
      { name: 'page', value: '#eef1f6' },
      { name: 'espresso', value: '#3a2018' },
    ]);
    expect(web).toMatchObject({
      dark: true,
      fonts: ['Inter'],
      parts: ['date picker'],
      frame: ['web/src/components/layout/Sidebar.tsx'],
      logos: ['web/public/logo.svg'],
      screens: ['orders'],
    });
    expect(web!.corners).toContain('rounded-lg');
    expect(phone).toMatchObject({
      colors: [{ name: 'primary', value: '#00aa55' }],
      fonts: ['Lato'],
      corners: ['14px'],
      screens: ['home'],
    });
    const text = lookText(look);
    expect(text).toContain('brand #1f3bdb');
    expect(text).toContain('`web/src/components/layout/Sidebar.tsx`');
    expect(lookText({ files: 3, apps: [] })).toBe('');
  });
});

describe('Codex on Windows (D248)', () => {
  it('gives a run that writes its own temp folder, only there (D262)', () => {
    expect(ownTemp('run', true, 'win32')).toBe(join('run', 'tmp'));
    expect(ownTemp('run', false, 'win32')).toBeNull();
    expect(ownTemp('run', true, 'linux')).toBeNull();
  });

  it('names a sandbox, so it may read, unless the person chose one', async () => {
    const without = folder({ 'config.toml': 'model = "x"\n[other]\nsandbox = "y"\n' }).dir;
    const own = folder({ 'config.toml': '[windows]\nsandbox = "elevated"\n[other]\na = 1\n' }).dir;
    const set = ['-c', 'windows.sandbox="unelevated"'];
    expect(await windowsSandbox({ CODEX_HOME: without }, 'win32')).toEqual(set);
    expect(await windowsSandbox({ CODEX_HOME: join(without, 'none') }, 'win32')).toEqual(set);
    expect(await windowsSandbox({ CODEX_HOME: own }, 'win32')).toEqual([]);
    expect(await windowsSandbox({ CODEX_HOME: without }, 'linux')).toEqual([]);
  });
});
