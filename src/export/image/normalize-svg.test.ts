import { describe, expect, it } from 'vitest';
import { normalizeSvg } from './normalize-svg';

interface RunShape {
  /** Random pseudo-element classes the library handed out in this run, in creation order. */
  before: string;
  after: string;
  /** Custom properties in the order the run copied them. */
  custom: string[];
}

// Written by hand after a real export: the same tree, two runs.
function sheet({ before, after, custom }: RunShape): string {
  const customTail = custom.join('; ');

  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100">' +
    '<foreignObject width="100%" height="100%">' +
    `<div xmlns="http://www.w3.org/1999/xhtml" class="relative bg-canvas text-body" style="color: red; display: block; ${customTail};">` +
    `<div class="react-flow__pane draggable ${before}" style="font-family: &quot;IBM Plex Sans&quot;, sans-serif; ${customTail};">` +
    `<style>.${before}::before{content: 'a;b'; color: red; ${customTail};}</style>` +
    `<span class="node ${after}">Chat Server</span>` +
    `<style>.${after}::after{content: ''; ${customTail};}</style>` +
    '</div></div></foreignObject></svg>'
  );
}

const CUSTOM = ['--color-edge: #8d96a5', "--default-font: 'A;B', monospace", '--radius-lg: 8px'];

describe('normalizeSvg', () => {
  it('makes two runs that differ only in the random class and custom property order byte-equal', () => {
    const first = sheet({ before: 'ubd1h16', after: 'ubd1h17', custom: CUSTOM });
    const second = sheet({
      before: 'uzz9k42',
      after: 'uzz9k43',
      custom: [CUSTOM[2] ?? '', CUSTOM[0] ?? '', CUSTOM[1] ?? ''],
    });

    expect(first).not.toBe(second);
    expect(normalizeSvg(first)).toBe(normalizeSvg(second));
  });

  it('names pseudo classes by first appearance, consistently in class attributes and selectors', () => {
    const result = normalizeSvg(sheet({ before: 'ubd1h16', after: 'ubd1h17', custom: CUSTOM }));

    expect(result).toContain('class="react-flow__pane draggable pseudo-0"');
    expect(result).toContain('<style>.pseudo-0::before{');
    expect(result).toContain('class="node pseudo-1"');
    expect(result).toContain('<style>.pseudo-1::after{');
    expect(result).not.toMatch(/ubd1h1/);
  });

  it('moves custom properties last, sorted by name, and keeps ordinary declarations in place', () => {
    const result = normalizeSvg(sheet({ before: 'ubd1h16', after: 'ubd1h17', custom: CUSTOM }));

    expect(result).toContain(
      'style="color: red; display: block; --color-edge: #8d96a5; --default-font: \'A;B\', monospace; --radius-lg: 8px;"',
    );
    // A ';' inside a quoted value, an entity-encoded quote and a quoted `content` do not split a declaration.
    expect(result).toContain(
      'style="font-family: &quot;IBM Plex Sans&quot;, sans-serif; --color-edge',
    );
    expect(result).toContain("{content: 'a;b'; color: red; --color-edge");
  });

  it('leaves application classes and non-generated look-alikes alone', () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject>' +
      '<div xmlns="http://www.w3.org/1999/xhtml" class="relative bg-canvas text-body u12ab34 uniform1 data-x">x</div>' +
      '</foreignObject></svg>';

    expect(normalizeSvg(svg)).toBe(svg);
  });

  it('does not touch user text that looks like a random class or like markup', () => {
    const lookAlike = [
      'ubd1h16',
      '.ubd1h16::before{content: x; --b: 1; --a: 2}',
      'class="react-flow__pane ubd1h16" style="--b: 1; --a: 2"',
      '--b: 1; --a: 2;',
    ];
    const run = sheet({ before: 'ubd1h16', after: 'ubd1h17', custom: CUSTOM });
    const text = lookAlike
      .map((content) => `<text>${content.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</text>`)
      .join('');
    const withText = run.replace('</foreignObject>', `${text}</foreignObject>`);
    const result = normalizeSvg(withText);

    // The same user text, byte for byte, in the output...
    expect(result).toContain(text);
    // ...while the generated class next to it was still renamed.
    expect(result).toContain('class="react-flow__pane draggable pseudo-0"');
  });

  it('reads attributes by their boundaries: a name ending in ` style=` or ` class=` does not hide the real style and class', () => {
    const run = (className: string, custom: string): string =>
      '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject>' +
      `<div xmlns="http://www.w3.org/1999/xhtml" aria-label="Узел ширина style=" class="n" style="color: red; ${custom};">x</div>` +
      `<div aria-label="Связь от a class=" class="pane ${className}" style="${custom};">y<style>.${className}::before{content: '';}</style></div>` +
      '</foreignObject></svg>';
    const first = normalizeSvg(run('uabcd7', '--b: 1; --a: 2'));

    expect(first).toBe(normalizeSvg(run('uzzzz9', '--a: 2; --b: 1')));
    // The label values are byte-for-byte the user's text; the real attributes were normalized.
    expect(first).toContain('aria-label="Узел ширина style="');
    expect(first).toContain('aria-label="Связь от a class="');
    expect(first).toContain('style="color: red; --a: 2; --b: 1;"');
    expect(first).toContain('class="pane pseudo-0"');
    expect(first).toContain('<style>.pseudo-0::before{');
  });

  it('leaves the text of a label such as `style="--b:1;--a:2"` and `class="ubd1h16"` alone', () => {
    // In serialized XML a quote inside an attribute value is `&quot;`, so this text never closes the value.
    const label = 'Узел a style=&quot;--b:1;--a:2&quot; class=&quot;ubd1h16&quot;';
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject>' +
      `<div aria-label="${label}" class="x ubd1h16" style="--b: 1; --a: 2;">n<style>.ubd1h16::before{content: '';}</style></div>` +
      '</foreignObject></svg>';
    const result = normalizeSvg(svg);

    expect(result).toContain(`aria-label="${label}"`);
    expect(result).toContain('class="x pseudo-0" style="--a: 2; --b: 1;"');
  });

  it('rewrites only `style` and `class`: the values of every other attribute stay byte for byte', () => {
    const others =
      'data-style="--b: 1; --a: 2;" title="--b: 1; --a: 2;" ' +
      'aria-label="Узел: color: red; --b: 1; --a: 2;" ' +
      'data-note="x &quot;--b: 1; --a: 2&quot; y" ' +
      'data-class="ubd1h16" data-ids="n ubd1h16 ubd1h17" alt="class=&quot;ubd1h16&quot;"';
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject>' +
      `<div ${others} class="k ubd1h16" style="color: red; --b: 1; --a: 2;">x` +
      "<style>.ubd1h16::after{content: ''; --b: 1; --a: 2;}</style></div>" +
      '</foreignObject></svg>';
    const result = normalizeSvg(svg);

    // Generated class and custom properties are rewritten where they belong...
    expect(result).toContain('class="k pseudo-0" style="color: red; --a: 2; --b: 1;"');
    expect(result).toContain("<style>.pseudo-0::after{content: ''; --a: 2; --b: 1;}</style>");
    // ...and the other attributes are untouched.
    expect(result).toContain(`<div ${others} class=`);
  });

  it('does not split a declaration on `;` inside parentheses', () => {
    const run = (custom: string[]): string =>
      `<svg><div style="color: red; ${custom.join('; ')};"></div></svg>`;
    const urlDeclaration = '--bg: url(a;b)';
    const variableDeclaration = '--x: var(--y, a;b)';
    const first = normalizeSvg(run([variableDeclaration, urlDeclaration, '--a: 1']));

    expect(first).toBe(normalizeSvg(run(['--a: 1', urlDeclaration, variableDeclaration])));
    expect(first).toContain(`--a: 1; ${urlDeclaration}; ${variableDeclaration};`);
  });

  it('does not split a declaration on `;` inside an `&quot;` string', () => {
    const run = (custom: string[]): string =>
      `<svg><div style="color: red; ${custom.join('; ')};"></div></svg>`;
    const quoted = '--font: &quot;A;B&quot;, sans-serif';
    const first = normalizeSvg(run(['--z: 1', quoted]));

    expect(first).toBe(normalizeSvg(run([quoted, '--z: 1'])));
    expect(first).toContain(`${quoted}; --z: 1;`);
  });

  it('keeps a font-face style element (no custom properties, large quoted data) as it is', () => {
    const fontFace =
      '<style>@font-face { font-family: "IBM Plex Sans"; src: url("data:font/woff;base64,d09GMgABAAA="); }</style>';
    const svg = `<svg xmlns="http://www.w3.org/2000/svg">${fontFace}</svg>`;

    expect(normalizeSvg(svg)).toBe(svg);
  });

  it('is idempotent', () => {
    const once = normalizeSvg(sheet({ before: 'ubd1h16', after: 'ubd1h17', custom: CUSTOM }));

    expect(normalizeSvg(once)).toBe(once);
  });

  it('returns a document without pseudo classes or custom properties unchanged', () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><text>—</text></svg>';

    expect(normalizeSvg(svg)).toBe(svg);
    expect(normalizeSvg('')).toBe('');
  });

  it('is not fooled by the two runs differing in a real value: that difference is kept', () => {
    const first = sheet({ before: 'ubd1h16', after: 'ubd1h17', custom: CUSTOM });
    const changed = sheet({
      before: 'uzz9k42',
      after: 'uzz9k43',
      custom: CUSTOM.map((pathData) => pathData.replace('8px', '9px')),
    });

    expect(normalizeSvg(first)).not.toBe(normalizeSvg(changed));
  });
});
