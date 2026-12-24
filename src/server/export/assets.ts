// Static CSS inlined into every export: SmartKit tokens and KaTeX.
// KaTeX fonts are embedded as base64 woff2 (the woff/ttf fallbacks are dropped), so formulas render with the right
// glyphs offline and from file://. Loaded once per process.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

let tokensCss: string | null = null;
let katexCss: string | null = null;

/**
 * SmartKit tokens. The packaged desktop app has no source tree: it ships the file in the folder it names in
 * MAXRESEARCH_ASSETS_DIR. From source (dev, tests) the file is read where the web app keeps it.
 */
export function smartKitTokensCss(): string {
  if (tokensCss === null) {
    const assetsDir = process.env.MAXRESEARCH_ASSETS_DIR;
    const file = assetsDir
      ? join(assetsDir, 'smartkit-tokens.css')
      : join(here, '..', '..', 'web', 'styles', 'smartkit-tokens.css');
    tokensCss = readFileSync(file, 'utf8');
  }
  return tokensCss;
}

export function katexInlineCss(): string {
  if (katexCss !== null) return katexCss;
  const cssPath = require.resolve('katex/dist/katex.min.css');
  const fontsDir = join(dirname(cssPath), 'fonts');
  const raw = readFileSync(cssPath, 'utf8');
  // src:url(fonts/X.woff2) format("woff2"),url(fonts/X.woff) format("woff"),url(fonts/X.ttf) format("truetype")
  katexCss = raw.replace(/src:url\(fonts\/([\w.-]+\.woff2)\) format\("woff2"\)(?:,url\([^)]*\) format\("[^"]*"\))*/g, (_m, file: string) => {
    const b64 = readFileSync(join(fontsDir, file)).toString('base64');
    return `src:url(data:font/woff2;base64,${b64}) format("woff2")`;
  });
  // Any font face the pattern did not cover must not point at a relative file that will not exist offline.
  katexCss = katexCss.replace(/url\(fonts\/[^)]*\)/g, 'local("serif")');
  return katexCss;
}
