// Zips dist/ plus the Lively metadata into release/bettabyte-<version>.zip.
// Lively expects LivelyInfo.json and the entry HTML at the zip root.
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync } from 'fflate';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const distDir = join(root, 'dist');
const livelyDir = join(root, 'lively');
const releaseDir = join(root, 'release');

const LIVELY_FILES = ['LivelyInfo.json', 'LivelyProperties.json'];
// Named by LivelyInfo.json's `Thumbnail`, relative to the wallpaper folder.
const LIVELY_ASSETS = ['thumbnail.jpg'];
const SKIP_FILES = new Set(['.gitkeep']);
const STORED_EXTENSIONS = /\.(png|jpe?g|gif|webp|ktx2|glb|zip|mp4|webm|woff2?)$/i;

async function listFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true });
  return entries
    .filter((entry) => entry.isFile() && !SKIP_FILES.has(entry.name))
    .map((entry) => join(entry.parentPath, entry.name));
}

function toZipPath(base, file) {
  return relative(base, file).split(sep).join('/');
}

async function main() {
  const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));

  let distFiles;
  try {
    distFiles = await listFiles(distDir);
  } catch {
    throw new Error('dist/ not found. Run `npm run build` first (or use `npm run package`).');
  }

  const entries = {};
  for (const file of distFiles) {
    const zipPath = toZipPath(distDir, file);
    const data = await readFile(file);
    entries[zipPath] = STORED_EXTENSIONS.test(zipPath) ? [data, { level: 0 }] : data;
  }
  if (!entries['index.html']) throw new Error('dist/index.html missing; the build looks broken.');

  for (const name of LIVELY_FILES) {
    if (entries[name]) throw new Error(`dist/${name} would be overwritten by lively/${name}.`);
    const raw = await readFile(join(livelyDir, name), 'utf8');
    JSON.parse(raw);
    entries[name] = new TextEncoder().encode(raw);
  }
  for (const name of LIVELY_ASSETS) {
    if (entries[name]) throw new Error(`dist/${name} would be overwritten by lively/${name}.`);
    entries[name] = [await readFile(join(livelyDir, name)), { level: 0 }];
  }

  const zip = zipSync(entries, { level: 9 });
  await mkdir(releaseDir, { recursive: true });
  const outFile = join(releaseDir, `bettabyte-${pkg.version}.zip`);
  await writeFile(outFile, zip);

  const names = Object.keys(entries).sort();
  console.log(`Packaged ${names.length} files (${(zip.byteLength / 1024).toFixed(1)} KiB):`);
  for (const name of names) console.log(`  ${name}`);
  console.log(`-> ${toZipPath(root, outFile)}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
