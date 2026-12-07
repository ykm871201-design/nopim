import { build } from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';

const r = await build({
  entryPoints: ['src/app.js'], bundle: true, minify: true, format: 'iife',
  target: ['es2019'], write: false, charset: 'utf8', legalComments: 'none',
});
const js = r.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const css = readFileSync('src/style.css', 'utf8');
const html = readFileSync('src/index.html', 'utf8')
  .replace('/*__CSS__*/', () => css)
  .replace('/*__JS__*/', () => js);
writeFileSync('index.html', html); // 저장소 맨 위에 바로 배포할 파일
console.log('index.html', (html.length / 1024).toFixed(0), 'KB');
