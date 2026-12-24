// npm packages the desktop app's server loads at run time through import(<variable>), which the bundler cannot see.
// scripts/build-desktop.mjs installs them next to the ones the bundles import (tests/desktop/runtimePackages.test.ts).
export const RUNTIME_ONLY_PACKAGES = [
  '@napi-rs/canvas', // src/server/parser/pdfPaper.ts: draws PDF pages to cut out figure and table images
];
