// node tools/build.js            -> dist/ served by the game server
// node tools/build.js --preview  -> dist-preview/index.html, a single self-contained offline page
import esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), at = (...p) => path.join(root, ...p), preview = process.argv.includes('--preview');
const opts = { bundle: true, minify: true, target: ['chrome90', 'safari15'], format: 'iife', logLevel: 'warning' };
const text = async (entry, define) => (await esbuild.build({ ...opts, entryPoints: [at(entry)], define, write: false })).outputFiles[0].text;
const worker = await text('client/render/mesh-worker.js');
const js = await text('client/main.js', { LOCAL: String(preview), WORKER: JSON.stringify(worker) });
const font = fs.readFileSync(at('node_modules/@fontsource-variable/fredoka/files/fredoka-latin-wght-normal.woff2')), css = fs.readFileSync(at('client/app.css'), 'utf8'), html = fs.readFileSync(at('client/index.html'), 'utf8');
if (preview) {
  fs.mkdirSync(at('dist-preview'), { recursive: true });
  const meta = '<meta name="claude:search" content="A 3D voxel city game for tablets and computers. Walk, drive, build houses in one tap, cook, make perfume, take jobs and explore a living city. Solo preview of a multiplayer building and life game, similar in spirit to block-building sandboxes.">';
  const page = html.replace(/<link[^>]*>/g, '').replace('</title>', '</title>' + meta).replace('</head>', () => `<style>${css.replace('fredoka.woff2', 'data:font/woff2;base64,' + font.toString('base64'))}</style></head>`).replace('<script src="app.js"></script>', () => `<script>${js.replace(/<\/script/gi, '<\\/script')}</script>`);
  fs.writeFileSync(at('dist-preview/index.html'), page); console.log('dist-preview/index.html', (page.length / 1024 | 0) + ' KB');
} else {
  fs.rmSync(at('dist'), { recursive: true, force: true }); fs.mkdirSync(at('dist'));
  fs.writeFileSync(at('dist/app.js'), js); fs.writeFileSync(at('dist/admin.js'), await text('client/admin.js', { LOCAL: 'false', WORKER: '""' })); fs.writeFileSync(at('dist/fredoka.woff2'), font);
  for (const f of ['index.html', 'admin.html', 'app.css', 'icon.svg', 'icon-192.png', 'icon-512.png', 'app.webmanifest']) fs.copyFileSync(at('client', f), at('dist', f));
  console.log('dist/app.js', (js.length / 1024 | 0) + ' KB');
}
