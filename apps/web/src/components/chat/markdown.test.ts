import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Markdown } from './markdown';

const html = (text: string) => renderToStaticMarkup(createElement(Markdown, { text }));

describe('Markdown', () => {
  it('shows a code block with more than its language on the first line', () => {
    const out = html('Look:\n\n```js title="a.js" {1,3}\nconst a = 1;\n```\nDone');
    expect(out).toContain('const a = 1;');
    expect(out).toContain('js');
    expect(out).toContain('Done');
    expect(html('```worklyn-draft {"title":"Orders"}\n<main>half')).toContain('&lt;main&gt;half');
  });

  // Each of these, or one that isn't finished, once froze or could freeze the whole window.
  it('ends for every start of a line', () => {
    const starts = [
      '```',
      '```a b',
      '```npm test```',
      '````',
      '#',
      '# ',
      '####### x',
      '-',
      '- ',
      '*',
    ];
    starts.push(
      '1.',
      '1. ',
      '1)',
      '>',
      '> ',
      '|',
      '| a |',
      '|--|',
      '| a |\n|--|',
      '  ',
      '\t',
      '**',
      '[a](',
    );
    for (const a of starts) {
      for (const b of ['', ...starts]) expect(html(`${a}\n${b}`)).toMatch(/^<div/);
    }
    expect(html('```npm test```')).toContain('npm test');
  });
});
