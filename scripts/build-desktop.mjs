#!/usr/bin/env node
// Builds MAXResearch for Mac and Windows (the Electron app in desktop/).
//
//   node scripts/build-desktop.mjs          what goes inside the app → build/desktop-app
//   node scripts/build-desktop.mjs --app    … then release/mac-<arch>/MAXResearch.app
//   node scripts/build-desktop.mjs --dmg    … then release/MAXResearch-<version>-<arch>.dmg (and the .app)
//   node scripts/build-desktop.mjs --win    release/MAXResearch-Setup-<version>-x64.exe, the installer for 64-bit Windows.
//                                           Made on a Mac or on Windows; not signed, so Windows warns of an unknown publisher.
//                                           Its stage is build/desktop-app-win.
//
// build/desktop-app is a small project of its own (the "two package.json" layout of electron-builder):
//   main.cjs      desktop/main.ts, bundled           (Electron main process)
//   server.mjs    desktop/server.ts + src/server     (the local server, run by the app as a child process)
//   web/          the built web UI (vite build)
//   assets/       files the server reads at run time
//   node_modules  only the packages the two bundles import, at the versions this repo is locked to.
// Nothing is compiled: the one native module (better-sqlite3) comes with a ready-made binary for every platform
// that runs in Node and in Electron alike; the app keeps the one of the system it is built for.
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RUNTIME_ONLY_PACKAGES } from './desktopPackages.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const forWindows = args.has('--win');
if (forWindows && ['--app', '--dmg'].some((a) => args.has(a))) throw new Error('--win is built on its own, without --app or --dmg.');
const stageName = forWindows ? 'desktop-app-win' : 'desktop-app';
const stage = join(root, 'build', stageName);
/** The system the app is for. */
const target = forWindows ? { platform: 'win32', arch: 'x64' } : { platform: process.platform, arch: process.arch };
const wantDmg = args.has('--dmg');
const wantApp = wantDmg || forWindows || args.has('--app');

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const pkg = readJson(join(root, 'package.json'));
// npm is a batch file on Windows, which only a shell starts; the arguments are all fixed words
const npm = (argv, cwd = root) => execFileSync('npm', argv, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
const step = (text) => console.log(`\n▸ ${text}`);

// 1. The web UI ---------------------------------------------------------------------------------------------
step('Web UI (typecheck + vite build) → dist/web');
npm(['run', 'build']);

// 2. The two bundles ----------------------------------------------------------------------------------------
step(`App code → build/${stageName}`);
mkdirSync(stage, { recursive: true });
for (const stale of ['main.cjs', 'server.mjs', 'web', 'assets']) rmSync(join(stage, stale), { recursive: true, force: true });

const common = {
  bundle: true,
  platform: 'node',
  target: 'node22',
  packages: 'external', // npm packages stay in node_modules: they run exactly as they do in `npm run dev`
  metafile: true,
  legalComments: 'none',
  logLevel: 'warning',
};
const bundles = [
  await build({ ...common, entryPoints: [join(root, 'desktop', 'main.ts')], format: 'cjs', outfile: join(stage, 'main.cjs') }),
  await build({ ...common, entryPoints: [join(root, 'desktop', 'server.ts')], format: 'esm', outfile: join(stage, 'server.mjs') }),
];

// 3. Their npm packages -------------------------------------------------------------------------------------
const builtins = new Set(builtinModules);
const imported = new Set();
for (const { metafile } of bundles) {
  for (const output of Object.values(metafile.outputs)) {
    for (const { path, external } of output.imports) {
      if (!external || path.startsWith('node:') || builtins.has(path) || path === 'electron') continue;
      imported.add(path.startsWith('@') ? path.split('/').slice(0, 2).join('/') : path.split('/')[0]);
    }
  }
}
for (const name of RUNTIME_ONLY_PACKAGES) imported.add(name); // loaded through import(<variable>)
const dependencies = {};
for (const name of [...imported].sort()) {
  if (!pkg.dependencies?.[name]) {
    throw new Error(`"${name}" is imported by the desktop app but is not in package.json "dependencies"`);
  }
  dependencies[name] = readJson(join(root, 'node_modules', name, 'package.json')).version; // the installed version
}
const stagePackage = `${JSON.stringify(
  {
    name: pkg.name,
    productName: 'MAXResearch',
    version: pkg.version,
    description: `MAXResearch: close reading of English research papers on a canvas, on your ${forWindows ? 'computer' : 'Mac'}`,
    author: 'MAXResearch',
    private: true,
    main: 'main.cjs',
    dependencies,
  },
  null,
  2,
)}\n`;
const stagePackageFile = join(stage, 'package.json');
const installed = existsSync(join(stage, 'node_modules')) && existsSync(stagePackageFile) && readFileSync(stagePackageFile, 'utf8') === stagePackage;
if (installed) {
  console.log(`packages unchanged (${Object.keys(dependencies).length}), keeping build/${stageName}/node_modules`);
} else {
  step(`npm packages of the app (${Object.keys(dependencies).join(', ')})`);
  rmSync(join(stage, 'node_modules'), { recursive: true, force: true });
  writeFileSync(stagePackageFile, stagePackage);
  // Start from the repo's lock file so the packages behind these get the versions the tests ran with.
  cpSync(join(root, 'package-lock.json'), join(stage, 'package-lock.json'));
  // No install scripts: none of these packages needs one (see below for the native module).
  // Were a package to come with a build for each system, take the one for the system the app is for.
  const system = forWindows ? [`--os=${target.platform}`, `--cpu=${target.arch}`] : [];
  npm(['install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', ...system], stage);
}

// better-sqlite3 loads prebuilds/<platform>-<arch>.node. Keep the one of the system the app is for; drop the other platforms' and the
// SQLite sources the package carries for people who compile it themselves (about 26 MB together).
const sqlite = join(stage, 'node_modules', 'better-sqlite3');
const sqliteBinary = `${target.platform}-${target.arch}.node`;
if (!existsSync(join(sqlite, 'prebuilds', sqliteBinary))) {
  throw new Error(
    `better-sqlite3 has no ready-made binary for this system (prebuilds/${sqliteBinary}). ` +
      `Delete build/${stageName}/node_modules and build again; if it is still missing, this version of the package has to be compiled for Electron.`,
  );
}
for (const file of readdirSync(join(sqlite, 'prebuilds'))) {
  if (file !== sqliteBinary) rmSync(join(sqlite, 'prebuilds', file), { recursive: true, force: true });
}
for (const unused of ['deps', 'src', 'binding.gyp']) rmSync(join(sqlite, unused), { recursive: true, force: true });

// @napi-rs/canvas loads its binary from a package of its own per platform (@napi-rs/canvas-darwin-arm64…).
// npm installs only the one of the system named above; check it is there, or figure images would silently stop being cut out.
const canvasBinary = join(stage, 'node_modules', '@napi-rs', `canvas-${target.platform}-${target.arch}${forWindows ? '-msvc' : ''}`);
if (!existsSync(canvasBinary)) {
  throw new Error(`@napi-rs/canvas has no binary package for this system (${canvasBinary}). Delete build/${stageName}/node_modules and build again.`);
}

// 4. Files next to the bundles ------------------------------------------------------------------------------
cpSync(join(root, 'dist', 'web'), join(stage, 'web'), { recursive: true });
mkdirSync(join(stage, 'assets'), { recursive: true });
cpSync(join(root, 'src', 'web', 'styles', 'smartkit-tokens.css'), join(stage, 'assets', 'smartkit-tokens.css'));

if (!wantApp) {
  console.log('\nbuild/desktop-app is ready. Add --app or --dmg to package it (--win for Windows).');
  process.exit(0);
}

// 5. The Windows installer --------------------------------------------------------------------------------------
const electronVersion = readJson(join(root, 'node_modules', 'electron', 'package.json')).version;
if (forWindows) {
  step('MAXResearch for Windows → release/');
  const { build: pack, Platform, Arch } = await import('electron-builder');
  await pack({
    projectDir: root,
    targets: Platform.WINDOWS.createTarget(['nsis'], Arch.x64),
    config: {
      appId: 'com.maxresearch.desktop',
      productName: 'MAXResearch',
      electronVersion,
      directories: { app: `build/${stageName}`, output: 'release', buildResources: 'desktop/resources' },
      asar: false, // as on the Mac, see below
      // electron-builder also finds the @napi-rs/canvas of the Mac this is built on, in the repo's own node_modules
      files: ['**/*', '!**/node_modules/@napi-rs/canvas-darwin-*/**'],
      npmRebuild: false,
      electronLanguages: ['zh-CN', 'zh-TW', 'en-US'],
      win: { icon: 'desktop/resources/icon.png' },
      nsis: {
        artifactName: 'MAXResearch-Setup-${version}-${arch}.${ext}',
        oneClick: false, // the user may choose the folder
        perMachine: false, // for this user only: no administrator needed
        allowToChangeInstallationDirectory: true,
        deleteAppDataOnUninstall: false, // the documents stay
        differentialPackage: false,
      },
      publish: null,
    },
  });
  console.log('\nDone. See release/.');
  process.exit(0);
}

// 6. MAXResearch.app (and the .dmg) ------------------------------------------------------------------------------
if (process.platform !== 'darwin') throw new Error('The Mac app can only be packaged on a Mac.');
step(wantDmg ? 'MAXResearch.app + .dmg → release/' : 'MAXResearch.app → release/');
const { build: pack, Platform, Arch } = await import('electron-builder');
const arch = process.arch === 'arm64' ? Arch.arm64 : Arch.x64; // the app keeps this machine's better-sqlite3 binary
await pack({
  projectDir: root,
  targets: Platform.MAC.createTarget(wantDmg ? ['dmg'] : ['dir'], arch),
  config: {
    appId: 'com.maxresearch.desktop',
    productName: 'MAXResearch',
    electronVersion,
    directories: { app: 'build/desktop-app', output: 'release', buildResources: 'desktop/resources' },
    // Plain files instead of an asar archive: the server reads fonts, wasm and the web UI from disk as it does in dev.
    asar: false,
    npmRebuild: false, // nothing to compile (see step 3)
    electronLanguages: ['zh_CN', 'zh_TW', 'en'],
    mac: {
      category: 'public.app-category.education',
      icon: 'desktop/resources/icon.icns',
      // Signed for this Mac only ("ad-hoc"): no Apple developer certificate is involved.
      // Giving the app to other people needs a Developer ID certificate and notarization.
      identity: '-',
      hardenedRuntime: false,
    },
    dmg: {
      title: 'MAXResearch',
      artifactName: 'MAXResearch-${version}-${arch}.dmg',
      writeUpdateInfo: false,
      icon: 'desktop/resources/icon.icns', // the opened disk looks like the app
      background: 'desktop/resources/dmg-background.png', // its @2x twin next to it is picked up for Retina screens
      window: { width: 660, height: 400 },
      iconSize: 128,
      contents: [
        { x: 180, y: 170, type: 'file' },
        { x: 480, y: 170, type: 'link', path: '/Applications' },
      ],
    },
    publish: null,
  },
});
console.log('\nDone. See release/.');
