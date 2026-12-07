// 데이터 저장소: Firebase Realtime Database 또는 연습 모드(이 브라우저 안에서만)
import { initializeApp } from 'firebase/app';
import {
  getDatabase, ref, onValue, set, update, remove, get, runTransaction, connectDatabaseEmulator,
} from 'firebase/database';

const clean = (v) => (v === undefined ? null : JSON.parse(JSON.stringify(v)));

export class FirebaseBackend {
  constructor(dbUrl) {
    this.kind = 'firebase';
    let url = dbUrl.trim().replace(/\/+$/, '');
    let emu = null;
    if (url.startsWith('http://')) {
      // 테스트용 에뮬레이터: http://127.0.0.1:9000?ns=이름
      const u = new URL(url);
      emu = { host: u.hostname, port: Number(u.port) };
      url = `https://${u.searchParams.get('ns') || 'demo-bm'}.firebaseio.com`;
    }
    this.app = initializeApp({ databaseURL: url });
    this.db = getDatabase(this.app);
    if (emu) connectDatabaseEmulator(this.db, emu.host, emu.port);
  }
  on(path, cb) {
    return onValue(ref(this.db, path), (s) => cb(s.val()), (err) => console.error('읽기 오류', path, err));
  }
  onConnected(cb) { return this.on('.info/connected', (v) => cb(!!v)); }
  async get(path) { return (await get(ref(this.db, path))).val(); }
  set(path, v) { return set(ref(this.db, path), clean(v)); }
  update(path, v) { return update(ref(this.db, path), clean(v)); }
  remove(path) { return remove(ref(this.db, path)); }
  async tx(path, fn) {
    const r = await runTransaction(ref(this.db, path), (cur) => {
      if (cur === null) return cur; // 캐시가 비었을 때: 서버 값으로 다시 실행됨
      const nv = fn(cur);
      return nv === undefined ? undefined : clean(nv);
    });
    return r.committed;
  }
}

// 연습 모드: localStorage + storage 이벤트로 같은 브라우저의 여러 탭을 연결
const KEY = 'bm_practice_db';
const split = (p) => p.split('/').filter(Boolean);

export class LocalBackend {
  constructor() {
    this.kind = 'local';
    this.subs = new Set();
    window.addEventListener('storage', (e) => { if (e.key === KEY) this.emitAll(); });
  }
  read() { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } }
  write(d) { localStorage.setItem(KEY, JSON.stringify(d)); setTimeout(() => this.emitAll(), 0); }
  getAt(d, path) { let c = d; for (const k of split(path)) { if (c == null) return null; c = c[k]; } return c ?? null; }
  setAt(d, path, v) {
    const ks = split(path); let c = d;
    for (let i = 0; i < ks.length - 1; i++) { if (typeof c[ks[i]] !== 'object' || c[ks[i]] === null) c[ks[i]] = {}; c = c[ks[i]]; }
    const last = ks[ks.length - 1];
    if (v === null || v === undefined) delete c[last]; else c[last] = clean(v);
  }
  emit(s) {
    const v = this.getAt(this.read(), s.path);
    const j = JSON.stringify(v);
    if (j !== s.last) { s.last = j; s.cb(v === null ? null : JSON.parse(j)); }
  }
  emitAll() { for (const s of this.subs) this.emit(s); }
  on(path, cb) {
    const s = { path, cb, last: undefined }; this.subs.add(s);
    setTimeout(() => this.emit(s), 0);
    return () => this.subs.delete(s);
  }
  onConnected(cb) { setTimeout(() => cb(true), 0); return () => {}; }
  async get(path) { return this.getAt(this.read(), path); }
  async set(path, v) { const d = this.read(); this.setAt(d, path, v); this.write(d); }
  async update(path, obj) { const d = this.read(); for (const k of Object.keys(obj)) this.setAt(d, `${path}/${k}`, obj[k]); this.write(d); }
  async remove(path) { const d = this.read(); this.setAt(d, path, null); this.write(d); }
  async tx(path, fn) {
    const d = this.read();
    const cur = this.getAt(d, path);
    const nv = fn(cur === null ? null : JSON.parse(JSON.stringify(cur)));
    if (nv === undefined) return false;
    this.setAt(d, path, nv); this.write(d);
    return true;
  }
}
