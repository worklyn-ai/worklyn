/**
 * On the desktop (D231) a page fills a pane, not the window. Its breakpoints and heights then
 * mean the pane: the same classes, measured by the container they are in.
 */
export const paneCss = (css: string) =>
  css
    .replace(
      /@media\s+(not all and\s+)?\((width\s*(?:>=|<=|<|>)\s*[\d.]+rem|(?:min|max)-width:\s*[\d.]+rem)\)/g,
      (_, not: string | undefined, width: string) => `@container ${not ? 'not ' : ''}(${width})`,
    )
    // The web's top line, which a pane has outside the page.
    .replace(/calc\(100dvh - 3\.8rem\)/g, '100cqh')
    .replace(/calc\(100dvh - /g, 'calc(100cqh - ')
    .replace(/(height:\s*)100d?vh/g, '$1100cqh');
