// The desktop app ships only the npm packages its bundles import. A package the server loads at run time through
// import(<variable>) is invisible to the bundler, so the build script lists it by name (RUNTIME_ONLY_PACKAGES).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { RUNTIME_ONLY_PACKAGES } from '../../scripts/desktopPackages.mjs';

const root = join(__dirname, '..', '..');

function serverFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? serverFiles(path) : path.endsWith('.ts') ? [path] : [];
  });
}

describe('packages the desktop app loads at run time', () => {
  it('lists every package the server imports through a variable', () => {
    const found = new Set<string>();
    for (const file of serverFiles(join(root, 'src', 'server'))) {
      const text = readFileSync(file, 'utf8');
      for (const [, name] of text.matchAll(/await import\(\s*([A-Za-z_$][\w$]*)\s*\)/g)) {
        const value = new RegExp(`const ${name} = '([^']+)'`).exec(text)?.[1];
        expect(value, `${file}: import(${name}) needs a constant package name`).toBeDefined();
        found.add(value!);
      }
    }
    expect([...found]).toContain('@napi-rs/canvas'); // figure images cut out of PDFs
    for (const name of found) expect(RUNTIME_ONLY_PACKAGES).toContain(name);
  });

  it('declares each of them in package.json dependencies, so the app build installs it', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    for (const name of RUNTIME_ONLY_PACKAGES) expect(pkg.dependencies?.[name], name).toBeDefined();
  });
});
