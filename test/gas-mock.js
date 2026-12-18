/**
 * gas-mock.js — Apps Script 서비스를 메모리로 흉내 내어 Code.gs 를 Node 에서 실행한다.
 * mock-test.js(자동 테스트)와 dev-server.js(브라우저 확인용 로컬 서버)가 함께 쓴다.
 * 실제 Apps Script 의 대체가 아니다. 배포 후 실제 URL로도 확인한다.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

/** 시트 동작 흉내: ' 로 시작하는 글은 ' 를 빼고 저장한다(실제 시트와 같음). */
function makeSheet() {
  const rows = [];
  const store = (v) => (typeof v === 'string' && v.startsWith("'") ? v.slice(1) : v);
  return {
    _rows: rows,
    appendRow(r) { rows.push(r.map(store)); },
    getLastRow() { return rows.length; },
    setFrozenRows() {},
    getRange(r, c, nr, nc) {
      nr = nr || 1; nc = nc || 1;
      return {
        getValues() {
          return rows.slice(r - 1, r - 1 + nr).map((x) => {
            const out = x.slice(c - 1, c - 1 + nc);
            while (out.length < nc) out.push('');
            return out;
          });
        },
        setValues(vals) {
          if (vals.length !== nr || vals.some((v) => v.length !== nc)) throw new Error('setValues 크기 불일치');
          vals.forEach((v, i) => {
            const idx = r - 1 + i;
            while (rows.length <= idx) rows.push([]);
            v.forEach((cell, j) => { rows[idx][c - 1 + j] = store(cell); });
          });
        }
      };
    }
  };
}

function makeCache() {
  const m = new Map();
  return {
    get(k) { const e = m.get(k); if (!e) return null; if (e.exp < Date.now()) { m.delete(k); return null; } return e.v; },
    put(k, v, sec) { m.set(k, { v: String(v), exp: Date.now() + (sec || 600) * 1000 }); },
    remove(k) { m.delete(k); },
    _map: m
  };
}

function makeDrive() {
  const files = new Map();
  let folderSeq = 0;
  function folder(name) {
    const id = 'folder-' + (++folderSeq);
    const children = [];
    const f = {
      getId() { return id; },
      getName() { return name; },
      createFolder(n) { const c = folder(n); children.push(c); return c; },
      getFoldersByName(n) {
        const list = children.filter((c) => c.getName() === n);
        let i = 0;
        return { hasNext() { return i < list.length; }, next() { return list[i++]; } };
      },
      createFile(blob) {
        const fid = 'file-' + crypto.randomUUID();
        const file = {
          _bytes: blob._bytes, _trashed: false, _sharing: null,
          getId() { return fid; },
          setSharing(a, p) { this._sharing = [a, p]; },
          setTrashed(t) { this._trashed = t; }
        };
        files.set(fid, file);
        return file;
      }
    };
    folders.set(id, f);
    return f;
  }
  const folders = new Map();
  return {
    _files: files,
    Access: { ANYONE_WITH_LINK: 'ANYONE_WITH_LINK' },
    Permission: { VIEW: 'VIEW' },
    createFolder(n) { return folder(n); },
    getFolderById(id) { const f = folders.get(id); if (!f) throw new Error('no folder'); return f; },
    getFileById(id) { const f = files.get(id); if (!f) throw new Error('no file'); return f; }
  };
}

function makeContext(opts) {
  opts = opts || {};
  const codePath = opts.codePath || path.join(__dirname, '..', 'gas', 'Code.gs');
  const source = fs.readFileSync(codePath, 'utf8');
  const sheets = {};
  const props = Object.assign({ ADMIN_PASSCODE: 'teacher-pass' }, opts.props);
  Object.keys(props).forEach((k) => { if (props[k] === undefined) delete props[k]; });
  const ss = {
    getSheetByName(n) { return sheets[n] || null; },
    insertSheet(n) { sheets[n] = makeSheet(); return sheets[n]; }
  };
  const cache = makeCache();
  const drive = makeDrive();
  const toSigned = (buf) => Array.from(buf).map((b) => (b > 127 ? b - 256 : b));
  const ctx = {
    console: { log() {}, error: opts.quiet === false ? console.error : () => {} },
    SpreadsheetApp: { getActiveSpreadsheet() { return ss; }, openById() { return ss; } },
    PropertiesService: {
      getScriptProperties() {
        return {
          getProperty(k) { return Object.prototype.hasOwnProperty.call(props, k) ? props[k] : null; },
          setProperty(k, v) { props[k] = String(v); }
        };
      }
    },
    LockService: { getScriptLock() { return { tryLock() { return true; }, releaseLock() {} }; } },
    CacheService: { getScriptCache() { return cache; } },
    DriveApp: drive,
    Utilities: {
      getUuid() { return crypto.randomUUID(); },
      formatDate(d) { return d.toISOString().slice(0, 19).replace('T', ' '); },
      sleep() {},
      DigestAlgorithm: { SHA_256: 'sha256' },
      Charset: { UTF_8: 'utf8' },
      computeDigest(alg, s) { return toSigned(crypto.createHash('sha256').update(s, 'utf8').digest()); },
      computeHmacSha256Signature(v, k) { return toSigned(crypto.createHmac('sha256', k).update(v, 'utf8').digest()); },
      base64EncodeWebSafe(bytes) { return Buffer.from(bytes.map((b) => b & 0xff)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'); },
      base64Decode(s) { return toSigned(Buffer.from(s, 'base64')); },
      newBlob(bytes, type, name) { return { _bytes: bytes, type, name }; }
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput(s) { return { content: s, setMimeType() { return this; } }; }
    }
  };
  vm.createContext(ctx);
  vm.runInContext(source, ctx, { filename: 'Code.gs' });
  ctx._sheets = sheets;
  ctx._props = props;
  ctx._cache = cache;
  ctx._drive = drive;
  ctx._eval = (code) => vm.runInContext(code, ctx);
  return ctx;
}

module.exports = { makeContext };
