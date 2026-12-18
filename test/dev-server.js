/**
 * dev-server.js — 브라우저 확인용 로컬 서버 (배포에는 쓰지 않음)
 * 사용: node test/dev-server.js [포트]   → http://localhost:8787
 *  - index.html 을 제공하고, /exec 로 들어오는 요청을 gas-mock 위의 Code.gs 로 처리한다.
 *  - index.html 은 localhost 에서 열리면 자동으로 /exec 를 API 로 쓴다.
 *  - 시작할 때 연습용 반 '연습반'(학생 4명)을 만들고 PIN을 콘솔에 출력한다. 교사 암호: teacher-pass
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { makeContext } = require('./gas-mock');

const port = Number(process.argv[2] || 8787);
const root = path.join(__dirname, '..');
const ctx = makeContext({ quiet: false });
ctx.setup();
ctx._eval("CONFIG.IMAGE_URL = '/photo?id={id}'");

// 연습용 반
const call = (body) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(body) } }).content);
const made = call({ action: 'adminCreateClass', adminKey: 'teacher-pass', name: '연습반', count: 4 });
console.log('연습반 PIN:', made.data.pins.map((p) => p.number + '번=' + p.pin).join(', '));
fs.writeFileSync(path.join(__dirname, '.dev-pins.json'), JSON.stringify(made.data, null, 2));

const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' };

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/exec') {
    if (req.method === 'GET') {
      const params = Object.fromEntries(url.searchParams.entries());
      const out = ctx.doGet({ parameter: params });
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      return res.end(out.content);
    }
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const out = ctx.doPost({ postData: { contents: body } });
      // 실제 GAS 처럼 약간 느리게 응답해 로딩 상태를 확인한다.
      setTimeout(() => {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
        res.end(out.content);
      }, 150);
    });
    return;
  }
  if (url.pathname === '/photo') {
    const f = ctx._drive._files.get(url.searchParams.get('id'));
    if (!f || f._trashed) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'image/jpeg' });
    return res.end(Buffer.from(f._bytes.map((b) => b & 0xff)));
  }
  const file = path.join(root, url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname));
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}).listen(port, () => console.log('개발 서버: http://localhost:' + port));
