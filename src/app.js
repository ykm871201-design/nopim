import qrcode from 'qrcode-generator';
import { FirebaseBackend, LocalBackend } from './backend.js';
import { QUESTIONS } from './questions.js';
import {
  CELLS, N_CELLS, GOAL, LAPS, TOKENS, cellRC, toArr, makeGroups, newGame, curSid, posOf, lapsOf,
  applyRoll, applyAnswer, applySkip, applyForceEnd, addPlayer, shuffle,
} from './logic.js';

// ▼ (선택) Firebase 주소를 여기에 적어 두면, 선생님 화면에서 설정을 붙여넣지 않아도 됩니다.
//   예: 'https://my-class-default-rtdb.asia-southeast1.firebasedatabase.app'
const DEFAULT_DB_URL = 'https://nopim-9566d-default-rtdb.asia-southeast1.firebasedatabase.app';

const $app = document.getElementById('app');
const params = new URLSearchParams(location.search);
const DEMO = params.get('demo') === '1';
const ROOM = params.get('room');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rid = (p) => p + Math.random().toString(36).slice(2, 10);
const DB_RE = /https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:firebaseio\.com|firebasedatabase\.app)/i;

function savedDbUrl() { return params.get('db') || DEFAULT_DB_URL || localStorage.getItem('bm_db') || ''; }

let backend = null;
function getBackend() {
  if (backend) return backend;
  if (DEMO) backend = new LocalBackend();
  else if (savedDbUrl()) backend = new FirebaseBackend(savedDbUrl());
  return backend;
}

// ───────────── 공통: 연결 상태 표시 ─────────────
function connBadge() {
  const el = document.createElement('div');
  el.className = 'conn';
  el.textContent = DEMO ? '🧪 연습 모드' : '⏳ 연결 중…';
  document.body.appendChild(el);
  const b = getBackend();
  if (!b || DEMO) return;
  let ever = false;
  b.onConnected((ok) => {
    if (ok) ever = true;
    el.textContent = ok ? '🟢 연결됨' : (ever ? '🔴 연결 끊김 · 다시 연결 중…' : '⏳ 연결 중…');
    el.classList.toggle('bad', !ok && ever);
  });
}

function showError(msg) {
  let el = document.querySelector('.errbar');
  if (!el) { el = document.createElement('div'); el.className = 'errbar'; document.body.appendChild(el); }
  el.innerHTML = esc(msg);
}

// ───────────── 효과음 ─────────────
const Sound = {
  on: localStorage.getItem('bm_sound') !== 'off',
  ctx: null,
  beep(freqs, dur = 0.12, type = 'sine', gap = 0.09) {
    if (!this.on) return;
    try {
      this.ctx = this.ctx || new (window.AudioContext || window.webkitAudioContext)();
      const t0 = this.ctx.currentTime;
      freqs.forEach((f, i) => {
        const o = this.ctx.createOscillator(); const g = this.ctx.createGain();
        o.type = type; o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t0 + i * gap);
        g.gain.exponentialRampToValueAtTime(0.15, t0 + i * gap + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + i * gap + dur);
        o.connect(g).connect(this.ctx.destination); o.start(t0 + i * gap); o.stop(t0 + i * gap + dur + 0.05);
      });
    } catch { /* 소리 없이 진행 */ }
  },
  dice() { this.beep([520, 620, 560, 700], 0.06, 'square', 0.07); },
  step() { this.beep([880], 0.04, 'triangle'); },
  good() { this.beep([660, 880, 1100], 0.15); },
  bad() { this.beep([400, 300], 0.2, 'sawtooth', 0.15); },
  win() { this.beep([523, 659, 784, 1047], 0.25, 'sine', 0.14); },
  myTurn() { this.beep([784, 988], 0.12); },
};

// ════════════════════════════════════════════
//  선생님 화면
// ════════════════════════════════════════════
const RULES_JSON = `{
  "rules": {
    "rooms": {
      "$room": { ".read": true, ".write": true }
    }
  }
}`;

function teacherSetup() {
  $app.innerHTML = `
  <div class="page center-page">
    <div class="card wide">
      <h1 class="logo">높임 표현 <span>부루마블</span></h1>
      <p class="sub">국어 3-2 · 4단원 서로 존중하며 대화해요 (3~4차시)</p>
      <h2>처음 한 번만 설정해요</h2>
      <ol class="steps">
        <li><a href="https://console.firebase.google.com/" target="_blank" rel="noopener">Firebase 콘솔</a>에서 프로젝트를 만들어요.</li>
        <li><b>빌드 → Realtime Database → 데이터베이스 만들기</b> (위치: 싱가포르, <b>테스트 모드</b>로 시작)</li>
        <li>데이터베이스 화면 위쪽의 주소(<code>https://…firebasedatabase.app</code>)를 복사해 아래에 붙여넣어요.<br>
          <small>프로젝트 설정의 <code>firebaseConfig</code> 코드를 통째로 붙여넣어도 돼요.</small></li>
        <li><b>규칙</b> 탭에 아래 내용을 붙여넣고 <b>게시</b>해요. <small>(테스트 모드는 30일 뒤 막히므로 꼭 바꿔 주세요)</small>
          <pre class="rulesbox" id="rulestxt">${esc(RULES_JSON)}</pre>
          <button class="btn sm" id="copyrules">규칙 복사</button></li>
      </ol>
      <textarea id="cfg" rows="4" placeholder="https://내프로젝트-default-rtdb.asia-southeast1.firebasedatabase.app"></textarea>
      <div class="msg" id="cfgmsg"></div>
      <div class="row">
        <button class="btn primary" id="save">저장하고 시작하기</button>
        <button class="btn ghost" id="demo">🧪 연습 모드로 먼저 해 보기</button>
      </div>
      <p class="hint">연습 모드는 이 컴퓨터의 브라우저 안에서만 동작해요. 학생 창을 여러 개 띄워 미리 해 볼 수 있어요.</p>
    </div>
  </div>`;
  const cur = localStorage.getItem('bm_db'); if (cur) document.getElementById('cfg').value = cur;
  document.getElementById('copyrules').onclick = (e) => { navigator.clipboard?.writeText(RULES_JSON); e.target.textContent = '복사했어요 ✔'; };
  document.getElementById('save').onclick = () => {
    const m = document.getElementById('cfg').value.match(DB_RE);
    if (!m) { document.getElementById('cfgmsg').textContent = '데이터베이스 주소(https://…firebasedatabase.app 또는 …firebaseio.com)를 찾지 못했어요.'; return; }
    localStorage.setItem('bm_db', m[0]);
    location.href = location.pathname;
  };
  document.getElementById('demo').onclick = () => { location.href = `${location.pathname}?demo=1`; };
}

function teacherHome() {
  const b = getBackend();
  const roomKey = `bm_teacher_room_${b.kind}`;
  const prev = localStorage.getItem(roomKey);
  $app.innerHTML = `
  <div class="page center-page">
    <div class="card">
      <h1 class="logo">높임 표현 <span>부루마블</span></h1>
      <p class="sub">국어 3-2 · 4단원 서로 존중하며 대화해요</p>
      <button class="btn primary big" id="new">🏫 새 수업 방 만들기</button>
      ${prev ? `<button class="btn big" id="resume">↩️ ${esc(prev)}번 방 이어서 하기</button>` : ''}
      <div class="row small-row">
        ${DEMO ? '<button class="btn ghost" id="exitdemo">연습 모드 끝내기</button>' : DEFAULT_DB_URL ? '<button class="btn ghost" id="trydemo">🧪 연습 모드</button>' : '<button class="btn ghost" id="reset">⚙️ Firebase 설정 바꾸기</button>'}
      </div>
    </div>
  </div>`;
  document.getElementById('new').onclick = async () => {
    const btn = document.getElementById('new'); btn.disabled = true; btn.textContent = '방 만드는 중…';
    try {
      let code;
      for (let i = 0; i < 20; i++) {
        code = String(1000 + Math.floor(Math.random() * 9000));
        if (!(await b.get(`rooms/${code}/meta`))) break;
      }
      await b.set(`rooms/${code}`, { meta: { status: 'lobby', created: Date.now() } });
      localStorage.setItem(roomKey, code);
      teacherRoom(code);
    } catch (e) {
      console.error(e);
      btn.disabled = false; btn.textContent = '🏫 새 수업 방 만들기';
      showError('방을 만들지 못했어요. Firebase 주소와 데이터베이스 규칙(읽기/쓰기 허용)을 확인해 주세요.');
    }
  };
  const r = document.getElementById('resume'); if (r) r.onclick = () => teacherRoom(prev);
  const x = document.getElementById('reset'); if (x) x.onclick = () => teacherSetup();
  const td = document.getElementById('trydemo'); if (td) td.onclick = () => { location.href = `${location.pathname}?demo=1`; };
  const d = document.getElementById('exitdemo'); if (d) d.onclick = () => { location.href = location.pathname; };
}

function studentLink(code) {
  const u = new URL(location.href);
  u.search = '';
  u.hash = '';
  u.searchParams.set('room', code);
  if (DEMO) u.searchParams.set('demo', '1');
  else if (!DEFAULT_DB_URL) u.searchParams.set('db', savedDbUrl());
  return u.toString();
}

function qrSvg(text) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ cellSize: 8, margin: 2, scalable: true });
}

function teacherRoom(code) {
  const b = getBackend();
  const link = studentLink(code);
  let room = null;
  let qrOpen = true;
  let firstPlaying = true;

  $app.innerHTML = `
  <div class="page teacher">
    <header class="tbar">
      <div class="logo small">높임 표현 <span>부루마블</span></div>
      <div class="roomcode">방 번호 <b>${esc(code)}</b></div>
      <div class="tbar-btns">
        <button class="btn ghost sm" id="toggleqr">📱 QR 접속</button>
        <button class="btn ghost sm" id="close">방 닫기</button>
      </div>
    </header>
    <div class="tmain">
      <section class="qrpanel" id="qrpanel">
        <div class="qrbox">${qrSvg(link)}</div>
        <p class="qrtip">태블릿 카메라로 QR 코드를 찍어 들어와요</p>
        <div class="linkbox"><input readonly value="${esc(link)}" id="linkin"><button class="btn sm" id="copy">복사</button></div>
        ${DEMO ? '<button class="btn sm" id="openstu">🧪 학생 창 새로 열기</button>' : ''}
      </section>
      <section class="tcontent" id="tcontent"></section>
    </div>
  </div>`;

  const setQr = (open) => { qrOpen = open; document.getElementById('qrpanel').classList.toggle('hidden', !open); };
  document.getElementById('toggleqr').onclick = () => setQr(!qrOpen);
  document.getElementById('copy').onclick = () => { const i = document.getElementById('linkin'); i.select(); navigator.clipboard?.writeText(i.value); };
  const os = document.getElementById('openstu'); if (os) os.onclick = () => window.open(link, '_blank', 'noopener');
  document.getElementById('close').onclick = async () => {
    if (!confirm('방을 닫을까요? 학생들의 접속과 게임 기록이 모두 지워져요.')) return;
    await b.remove(`rooms/${code}`);
    localStorage.removeItem(`bm_teacher_room_${b.kind}`);
    location.reload();
  };

  const $c = document.getElementById('tcontent');

  // 이벤트 위임
  $c.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-act]');
    if (!t || !room) return;
    const act = t.dataset.act;
    const students = room.students || {};
    const groups = room.groups || {};
    if (act === 'kick') {
      const sid = t.dataset.sid;
      if (!confirm(`${students[sid]?.name || ''} 학생을 내보낼까요?`)) return;
      const upd = { [`students/${sid}`]: null };
      for (const [gid, g] of Object.entries(groups)) {
        const m = toArr(g.members);
        if (m.includes(sid)) upd[`groups/${gid}/members`] = m.filter((x) => x !== sid);
      }
      await b.update(`rooms/${code}`, upd);
    } else if (act === 'group') {
      const ids = Object.keys(students);
      if (ids.length === 0) { alert('아직 들어온 학생이 없어요.'); return; }
      const gs = makeGroups(ids);
      const upd = { groups: {}, games: null, 'meta/status': 'grouped' };
      gs.forEach((m, i) => {
        upd.groups[`g${i + 1}`] = { no: i + 1, members: m };
        m.forEach((sid) => { upd[`students/${sid}/group`] = `g${i + 1}`; });
      });
      await b.update(`rooms/${code}`, upd);
    } else if (act === 'assign') {
      await assignLate();
    } else if (act === 'start') {
      await startGames();
    } else if (act === 'skip') {
      await b.tx(`rooms/${code}/games/${t.dataset.gid}`, (g) => applySkip(g));
    } else if (act === 'endall') {
      if (!confirm('모든 모둠의 게임을 지금 끝낼까요? 지금까지 간 거리로 순위를 정해요.')) return;
      await Promise.all(Object.keys(room.games || {}).map((gid) => b.tx(`rooms/${code}/games/${gid}`, (g) => applyForceEnd(g))));
    } else if (act === 'again') {
      if (!confirm('같은 모둠으로 새 게임을 시작할까요?')) return;
      await startGames();
    } else if (act === 'regroup') {
      if (!confirm('모둠을 새로 나눌까요? 지금 게임은 끝나요.')) return;
      const upd = { groups: null, games: null, 'meta/status': 'lobby' };
      for (const sid of Object.keys(students)) upd[`students/${sid}/group`] = null;
      await b.update(`rooms/${code}`, upd);
    }
  });

  async function startGames() {
    const students = room.students || {};
    const names = Object.fromEntries(Object.entries(students).map(([k, v]) => [k, v.name]));
    const upd = { 'meta/status': 'playing', games: {} };
    for (const [gid, g] of Object.entries(room.groups || {})) {
      const members = toArr(g.members).filter((s) => students[s]);
      if (members.length) upd.games[gid] = newGame(members, names);
    }
    await b.update(`rooms/${code}`, upd);
  }

  // 늦게 들어온 학생 → 인원이 가장 적은 모둠에 넣기
  async function assignLate() {
    const students = room.students || {};
    const groups = JSON.parse(JSON.stringify(room.groups || {}));
    const late = Object.keys(students).filter((s) => !students[s].group || !groups[students[s].group]);
    if (!late.length) return;
    if (!Object.keys(groups).length) groups.g1 = { no: 1, members: [] };
    const upd = {};
    for (const sid of late) {
      const [gid, g] = Object.entries(groups).sort((a, c) => toArr(a[1].members).length - toArr(c[1].members).length)[0];
      g.members = [...toArr(g.members), sid];
      upd[`groups/${gid}`] = g;
      upd[`students/${sid}/group`] = gid;
      if (room.games && room.games[gid]) {
        await b.tx(`rooms/${code}/games/${gid}`, (gm) => addPlayer(gm, sid, students[sid].name));
      } else if (room.meta?.status === 'playing') {
        upd[`games/${gid}`] = newGame([sid], { [sid]: students[sid].name });
      }
    }
    await b.update(`rooms/${code}`, upd);
  }

  function render() {
    if (!room || !room.meta) {
      $c.innerHTML = '<div class="card"><h2>방이 닫혔어요</h2><button class="btn primary" onclick="location.reload()">처음으로</button></div>';
      return;
    }
    const st = room.meta.status;
    const students = room.students || {};
    const groups = room.groups || {};
    const games = room.games || {};
    const ids = Object.keys(students).sort((a, c) => (students[a].joined || 0) - (students[c].joined || 0));
    const late = ids.filter((s) => !students[s].group || !groups[students[s].group]);
    const chip = (sid, kick = true) => `<span class="chip">${esc(students[sid]?.name || '?')}${kick ? `<button data-act="kick" data-sid="${sid}" title="내보내기">×</button>` : ''}</span>`;

    if (st === 'playing' && firstPlaying) { firstPlaying = false; setQr(false); }
    if (st !== 'playing') firstPlaying = true;

    if (st === 'lobby') {
      $c.innerHTML = `
        <div class="card">
          <h2>대기실 <span class="count">${ids.length}명 입장</span></h2>
          <div class="chips">${ids.map((s) => chip(s)).join('') || '<p class="hint">학생들이 QR 코드로 들어오면 여기에 이름이 보여요.</p>'}</div>
          <div class="row"><button class="btn primary big" data-act="group" ${ids.length ? '' : 'disabled'}>🎲 랜덤으로 모둠 나누기 (3~4명)</button></div>
        </div>`;
    } else if (st === 'grouped') {
      $c.innerHTML = `
        <div class="card">
          <h2>모둠 확인 <span class="count">${ids.length}명 · ${Object.keys(groups).length}모둠</span></h2>
          <div class="groups">${Object.entries(groups).sort((a, c) => a[1].no - c[1].no).map(([gid, g]) => `
            <div class="gcard"><h3>${g.no}모둠</h3><div class="chips">${toArr(g.members).filter((s) => students[s]).map((s) => chip(s)).join('')}</div></div>`).join('')}
          </div>
          ${late.length ? `<div class="late">새로 들어온 학생: ${late.map((s) => chip(s)).join('')} <button class="btn sm" data-act="assign">모둠에 넣기</button></div>` : ''}
          <div class="row">
            <button class="btn big" data-act="group">🔀 다시 섞기</button>
            <button class="btn primary big" data-act="start">▶ 게임 시작!</button>
          </div>
        </div>`;
    } else {
      const entries = Object.entries(groups).sort((a, c) => a[1].no - c[1].no);
      const allEnded = entries.every(([gid]) => !games[gid] || games[gid].status === 'ended');
      $c.innerHTML = `
        <div class="tactions">
          <span class="count">${allEnded ? '🏁 모든 모둠 게임 끝!' : '게임 진행 중 · 먼저 2바퀴를 돈 친구가 나오면 그 모둠은 끝나요'}</span>
          <span class="grow"></span>
          ${allEnded ? '' : '<button class="btn sm" data-act="endall">⏰ 모두 끝내고 순위 보기</button>'}
          <button class="btn sm" data-act="again">🔁 같은 모둠으로 다시</button>
          <button class="btn sm" data-act="regroup">🔀 모둠 새로 나누기</button>
        </div>
        ${late.length ? `<div class="late card">새로 들어온 학생: ${late.map((s) => chip(s)).join('')} <button class="btn sm" data-act="assign">인원이 적은 모둠에 넣기</button></div>` : ''}
        <div class="groups play">${entries.map(([gid, g]) => groupCard(gid, g, games[gid])).join('')}</div>`;
    }
  }

  function groupCard(gid, grp, g) {
    if (!g) return `<div class="gcard"><h3>${grp.no}모둠</h3><p class="hint">게임 없음</p></div>`;
    const order = toArr(g.order);
    const cur = curSid(g);
    if (g.status === 'ended') {
      return `<div class="gcard ended"><h3>${grp.no}모둠 <span class="tag">끝</span></h3>
        <ol class="rank">${toArr(g.ranking).map((r) => `<li><span class="medal">${medal(r.rank)}</span>${TOKENS[r.tk]?.emoji || ''} <b>${esc(r.name)}</b> <small>${progressText(r.progress)}</small></li>`).join('')}</ol></div>`;
    }
    const who = g.players[cur]?.name || '';
    return `<div class="gcard"><h3>${grp.no}모둠 <span class="tag live">${g.phase === 'question' ? `❓ ${esc(who)} 문제 푸는 중` : `🎲 ${esc(who)} 차례`}</span></h3>
      ${order.map((sid) => { const p = g.players[sid]; return `
        <div class="prow ${sid === cur ? 'cur' : ''}">
          <span class="tk" style="background:${TOKENS[p.tk].color}">${TOKENS[p.tk].emoji}</span>
          <span class="pname">${esc(p.name)}${p.skip ? ' 🌴' : ''}</span>
          <span class="bar"><i style="width:${(100 * p.progress) / GOAL}%;background:${TOKENS[p.tk].color}"></i></span>
          <small>${progressText(p.progress)}</small>
        </div>`; }).join('')}
      <div class="row end"><button class="btn sm ghost" data-act="skip" data-gid="${gid}" title="학생이 자리를 비웠을 때">⏭ 차례 넘기기</button></div>
    </div>`;
  }

  b.on(`rooms/${code}`, (v) => { room = v; render(); });
}

const medal = (r) => ['🥇', '🥈', '🥉'][r - 1] || `${r}등`;
function progressText(p) {
  if (p >= GOAL) return '2바퀴 완주!';
  const l = lapsOf(p); const c = p % N_CELLS;
  return l ? `${l}바퀴 + ${c}칸` : `${c}칸`;
}

// ════════════════════════════════════════════
//  학생 화면
// ════════════════════════════════════════════
function student(code) {
  const b = getBackend();
  if (!b) {
    $app.innerHTML = '<div class="page center-page"><div class="card"><h2>접속 주소가 올바르지 않아요</h2><p>선생님 화면의 QR 코드를 다시 찍어 주세요.</p></div></div>';
    return;
  }
  const sidKey = `bm_sid_${b.kind}_${code}`;
  // 연습 모드는 한 브라우저에 학생 창이 여러 개이므로 탭마다 따로 기억
  let sid = sessionStorage.getItem(sidKey) || (DEMO ? null : localStorage.getItem(sidKey));
  let meta; let students = {}; let me = null; let joinedOnce = false;
  let gameUnsub = null; let gameGid = null; let gameView = null; let groupsVal = {};
  let screen = '';

  b.on(`rooms/${code}/meta`, (v) => { meta = v; route(); });
  b.on(`rooms/${code}/students`, (v) => { students = v || {}; me = sid ? students[sid] || null : null; if (me) joinedOnce = true; route(); });
  b.on(`rooms/${code}/groups`, (v) => { groupsVal = v || {}; route(); });

  function route() {
    if (meta === undefined) return;
    if (meta === null) { setScreen('noroom'); $app.innerHTML = '<div class="page center-page"><div class="card"><h2>방을 찾을 수 없어요 😢</h2><p>선생님께 방 번호와 QR 코드를 다시 확인해 달라고 말씀드려요.</p></div></div>'; return; }
    if (!me) {
      if (sid && joinedOnce) { sid = null; localStorage.removeItem(sidKey); sessionStorage.removeItem(sidKey); }
      if (screen !== 'join') join();
      return;
    }
    const gid = me.group;
    if (gid !== gameGid) {
      if (gameUnsub) gameUnsub();
      if (gameView) gameView.destroy();
      gameUnsub = null; gameGid = gid; gameView = null;
      if (screen === 'game') screen = '';
      if (gid) gameUnsub = b.on(`rooms/${code}/games/${gid}`, (g) => { onGame(g); });
    }
    if (screen !== 'game') waiting();
  }

  function setScreen(s) { screen = s; }

  function join() {
    setScreen('join');
    $app.innerHTML = `
      <div class="page center-page">
        <form class="card" id="joinf">
          <h1 class="logo">높임 표현 <span>부루마블</span></h1>
          <p class="sub">${esc(code)}번 방</p>
          <label class="lbl" for="nm">내 이름을 적어요</label>
          <input id="nm" maxlength="8" autocomplete="off" placeholder="이름" class="nameinput">
          <button class="btn primary big" type="submit">입장하기 👉</button>
        </form>
      </div>`;
    const f = document.getElementById('joinf');
    f.onsubmit = async (e) => {
      e.preventDefault();
      const name = document.getElementById('nm').value.trim().slice(0, 8);
      if (!name) { document.getElementById('nm').focus(); return; }
      f.querySelector('button').disabled = true;
      sid = rid('s');
      if (!DEMO) localStorage.setItem(sidKey, sid);
      sessionStorage.setItem(sidKey, sid);
      try {
        await b.set(`rooms/${code}/students/${sid}`, { name, joined: Date.now() });
        screen = '';
        route();
      } catch (err) {
        console.error(err); showError('입장하지 못했어요. 잠시 뒤 다시 해 보세요.');
        f.querySelector('button').disabled = false;
      }
    };
  }

  function waiting() {
    setScreen('wait');
    const all = Object.entries(students).sort((a, c) => (a[1].joined || 0) - (c[1].joined || 0));
    const grp = me.group && groupsVal[me.group];
    const rulesOpen = !!document.querySelector('details.rules[open]');
    $app.innerHTML = `
      <div class="page center-page">
        <div class="card">
          <h1 class="logo small">높임 표현 <span>부루마블</span></h1>
          <div class="hello">안녕, <b>${esc(me.name)}</b>! 👋</div>
          ${grp ? `
            <div class="mygroup"><div class="big">나는 <b>${grp.no}모둠</b>!</div>
            <div class="chips">${toArr(grp.members).map((s) => `<span class="chip ${s === sid ? 'me' : ''}">${esc(students[s]?.name || '?')}</span>`).join('')}</div></div>
            <p class="wait-msg">선생님이 게임을 시작하면 바로 시작돼요<span class="dots"></span></p>` : `
            <p class="wait-msg">대기실이에요. 선생님이 모둠을 나눌 때까지 기다려요<span class="dots"></span></p>`}
          <div class="lobby-list"><small>들어온 친구 ${all.length}명</small>
            <div class="chips">${all.map(([s, v]) => `<span class="chip ${s === sid ? 'me' : ''}">${esc(v.name)}</span>`).join('')}</div>
          </div>
          <details class="rules" ${rulesOpen ? 'open' : ''}><summary>📖 게임 방법</summary>${rulesHtml()}</details>
        </div>
      </div>`;
  }

  function onGame(g) {
    if (gameView && (!g || g.started !== gameView.g.started)) { gameView.destroy(); gameView = null; }
    if (!g) { if (screen === 'game') { screen = ''; route(); } return; }
    if (!gameView) { setScreen('game'); gameView = new GameView($app, g, sid, b, `rooms/${code}/games/${gameGid}`, gameGid && groupsVal[gameGid] ? groupsVal[gameGid].no : ''); }
    else gameView.update(g);
  }
}

function rulesHtml() {
  return `<ol class="ruleslist">
    <li>차례가 되면 <b>주사위 굴리기</b>를 눌러 시계 방향으로 움직여요.</li>
    <li><b>❓ 문제 칸</b>에 도착하면 높임 표현 문제를 풀어요. 틀리면 <b>원래 자리로</b> 돌아가요.</li>
    <li><b>🌴 무인도</b>에 도착하면 2번 쉬어요. 🪜 사다리, ⬅️ 뒤로, ➡️ 앞으로 칸도 있어요.</li>
    <li>누군가 <b>2바퀴</b>를 돌면 게임 끝! 많이 간 순서대로 순위가 정해져요.</li>
  </ol>`;
}

// ════════════════════════════════════════════
//  게임 판
// ════════════════════════════════════════════
function cellHtml(i) {
  const c = CELLS[i];
  const [r, col] = cellRC(i);
  const side = i === 0 ? 'c-start' : i === 6 || i === 12 ? 'c-corner' : i === 18 ? 'c-island' : i < 6 ? 's-top' : i < 12 ? 's-right' : i < 18 ? 's-bottom' : 's-left';
  let inner = '';
  switch (c.t) {
    case 'start': inner = '<div class="ic">🚩</div><b>출발!</b>'; break;
    case 'q': inner = '<div class="ic qmark">?</div><b>문제 카드</b>'; break;
    case 'rest': inner = `<div class="ic">${c.icon}</div><span>쉬어 가요</span>`; break;
    case 'ladder': inner = '<div class="ic">🪜</div><b>사다리 타고 이동!</b>'; break;
    case 'back': inner = `<div class="ic">⬅️</div><b>뒤로 ${c.n === 1 ? '한' : '세'} 칸</b>`; break;
    case 'fwd': inner = '<div class="ic">➡️</div><b>앞으로 한 칸</b>'; break;
    case 'island': inner = '<div class="ic">🌴</div><b>무인도</b><span>2번 쉬기</span>'; break;
    default: break;
  }
  return `<div class="cell ${side} t-${c.t}" style="grid-row:${r + 1};grid-column:${col + 1}" data-i="${i}">${inner}</div>`;
}

function diceFace(v) {
  const pips = { 1: [5], 2: [1, 9], 3: [1, 5, 9], 4: [1, 3, 7, 9], 5: [1, 3, 5, 7, 9], 6: [1, 3, 4, 6, 7, 9] }[v] || [];
  return Array.from({ length: 9 }, (_, k) => `<i class="${pips.includes(k + 1) ? 'on' : ''}"></i>`).join('');
}

class GameView {
  constructor(root, g, me, backend, path, groupNo) {
    this.me = me; this.b = backend; this.path = path; this.g = g;
    this.disp = {}; this.queue = []; this.holdUntil = 0; this.pauseUntil = 0;
    this.lastDice = g.dice?.n || 0; this.lastMv = g.mv?.n || 0; this.lastAns = g.answer?.n || 0;
    this.lastTurnKey = ''; this.busy = false; this.resultOpen = false; this.rankShown = false;
    for (const sid of toArr(g.order)) this.disp[sid] = g.players[sid].progress;

    root.innerHTML = `
      <div class="game">
        <div class="boardwrap">
          <div class="board" id="board">
            ${CELLS.map((_, i) => cellHtml(i)).join('')}
            <svg class="deco" viewBox="0 0 7 7" aria-hidden="true">
              <g class="ladder"><line x1="4.75" y1="0.9" x2="6.05" y2="2.2"/><line x1="4.95" y1="0.7" x2="6.25" y2="2.0"/>
                ${[0.15, 0.3, 0.45, 0.6, 0.75, 0.9].map((t) => { const x = 4.75 + 1.3 * t; const y = 0.9 + 1.3 * t; return `<line x1="${x}" y1="${y}" x2="${x + 0.2}" y2="${y - 0.2}"/>`; }).join('')}</g>
              <path class="arrow" d="M1.0 4.75 C 1.7 5.0, 1.75 5.6, 1.55 6.05"/><path class="arrowhead" d="M1.38 5.95 L1.55 6.2 L1.72 5.93"/>
            </svg>
            <div class="center">
              <div class="ctitle">높임 표현 부루마블 <small>${groupNo ? `${groupNo}모둠` : ''}</small></div>
              <div class="turn" id="turn"></div>
              <div class="dice" id="dice">${diceFace(g.dice?.v || 1)}</div>
              <button class="btn primary big rollbtn" id="roll">🎲 주사위 굴리기</button>
              <div class="lastlog" id="lastlog"></div>
            </div>
            <div class="tokens" id="tokens"></div>
          </div>
        </div>
        <aside class="side">
          <div class="sidehead"><b>${groupNo ? `${groupNo}모둠` : ''}</b> <span class="goal">🏁 2바퀴 먼저 돌기</span>
            <button class="iconbtn" id="snd" title="소리">${Sound.on ? '🔊' : '🔇'}</button>
            <button class="iconbtn" id="help" title="게임 방법">❔</button></div>
          <div id="plist" class="plist"></div>
          <div class="logbox" id="log"></div>
        </aside>
      </div>
      <div class="overlay hidden" id="ov"></div>`;
    this.$ = (id) => root.querySelector(`#${id}`);
    this.$('roll').onclick = () => this.roll();
    this.$('snd').onclick = () => { Sound.on = !Sound.on; localStorage.setItem('bm_sound', Sound.on ? 'on' : 'off'); this.$('snd').textContent = Sound.on ? '🔊' : '🔇'; };
    this.$('help').onclick = () => this.showModal(`<h2>📖 게임 방법</h2>${rulesHtml()}<button class="btn primary" data-close>알겠어요!</button>`, 'help');
    this.$('ov').addEventListener('click', (e) => {
      const opt = e.target.closest('[data-opt]');
      if (opt && !opt.disabled) { this.answer(Number(opt.dataset.opt)); return; }
      if (e.target.closest('[data-close]')) this.closeModal();
    });
    // 토큰 만들기
    this.$('tokens').innerHTML = toArr(g.order).map((sid) => {
      const p = g.players[sid]; const t = TOKENS[p.tk];
      return `<div class="token ${sid === me ? 'mine' : ''}" data-sid="${sid}" style="--c:${t.color}">${t.emoji}</div>`;
    }).join('');
    this.timer = setInterval(() => this.tick(), 210);
    this.update(g, true);
  }

  update(g, first = false) {
    this.g = g;
    // 새로 들어온 학생 토큰
    for (const sid of toArr(g.order)) {
      if (this.disp[sid] === undefined) {
        this.disp[sid] = g.players[sid].progress;
        const p = g.players[sid]; const t = TOKENS[p.tk];
        this.$('tokens').insertAdjacentHTML('beforeend', `<div class="token ${sid === this.me ? 'mine' : ''}" data-sid="${sid}" style="--c:${t.color}">${t.emoji}</div>`);
      }
    }
    if (!first && g.dice && g.dice.n > this.lastDice) {
      this.lastDice = g.dice.n;
      this.rollAnim(g.dice.v);
      this.holdUntil = Date.now() + 950;
    }
    if (!first && g.mv && g.mv.n > this.lastMv) {
      this.lastMv = g.mv.n;
      for (const s of toArr(g.mv.steps)) this.queue.push({ sid: g.mv.sid, to: s });
    }
    if (!first && g.answer && g.answer.n > this.lastAns) {
      this.lastAns = g.answer.n;
      this.showResult(g.answer);
    }
    this.renderStatic();
    this.renderTokens();
    this.renderOverlay();
  }

  get animating() { return this.queue.length > 0 || Date.now() < this.holdUntil; }

  tick() {
    const now = Date.now();
    if (now < this.holdUntil || now < this.pauseUntil) return;
    if (this.queue.length) {
      const q = this.queue[0];
      const d = this.disp[q.sid];
      if (d === q.to) { this.queue.shift(); this.pauseUntil = now + 380; if (!this.queue.length) this.afterAnim(); return; }
      this.disp[q.sid] = d + Math.sign(q.to - d);
      Sound.step();
      this.renderTokens();
      return;
    }
    // 놓친 이동이 있으면 맞추기
    let changed = false;
    for (const sid of toArr(this.g.order)) {
      const p = this.g.players[sid].progress;
      if (this.disp[sid] !== p) { this.disp[sid] = p; changed = true; }
    }
    if (changed) this.renderTokens();
  }

  destroy() { clearInterval(this.timer); clearTimeout(this.autoClose); }

  afterAnim() { this.renderStatic(); this.renderOverlay(); }

  rollAnim(v) {
    const el = this.$('dice');
    el.classList.add('rolling');
    Sound.dice();
    let k = 0;
    const iv = setInterval(() => {
      el.innerHTML = diceFace(1 + Math.floor(Math.random() * 6));
      if (++k >= 8) { clearInterval(iv); el.innerHTML = diceFace(v); el.classList.remove('rolling'); el.classList.add('pop'); setTimeout(() => el.classList.remove('pop'), 400); }
    }, 100);
  }

  renderTokens() {
    const g = this.g; const byCell = {};
    for (const sid of toArr(g.order)) {
      const c = posOf(this.disp[sid] ?? 0);
      (byCell[c] = byCell[c] || []).push(sid);
    }
    // 말은 칸의 위쪽(그림 자리)에 놓아 글자가 가려지지 않게
    const offs = [[0.02, 0.02], [0.6, 0.02], [0.02, 0.5], [0.6, 0.5], [0.31, 0.26]];
    for (const [c, sids] of Object.entries(byCell)) {
      const [r, col] = cellRC(Number(c));
      sids.forEach((sid, k) => {
        const el = this.$('tokens').querySelector(`[data-sid="${sid}"]`);
        if (!el) return;
        const solo = sids.length === 1;
        const [ox, oy] = solo ? [0.31, 0.04] : offs[k % offs.length];
        el.style.left = `${((col + ox) * 100) / 7}%`;
        el.style.top = `${((r + oy) * 100) / 7}%`;
        el.classList.toggle('turn', sid === curSid(g) && g.status === 'playing');
      });
    }
  }

  renderStatic() {
    const g = this.g; const cur = curSid(g); const curP = g.players[cur];
    const myTurn = cur === this.me && g.status === 'playing';
    const anim = this.animating;
    // 차례 표시
    const turnEl = this.$('turn');
    if (g.status === 'ended') turnEl.innerHTML = '🏁 게임 끝!';
    else if (anim) turnEl.innerHTML = '말이 움직이는 중…';
    else if (myTurn) turnEl.innerHTML = g.phase === 'question' ? '<b class="me">내가 문제를 풀 차례!</b>' : '<b class="me">✨ 내 차례예요! ✨</b>';
    else turnEl.innerHTML = `<span class="tkmini" style="background:${TOKENS[curP?.tk || 0].color}">${TOKENS[curP?.tk || 0].emoji}</span> <b>${esc(curP?.name)}</b> 차례`;
    const key = `${g.turn}-${g.seq}`;
    if (myTurn && !anim && g.phase === 'roll' && this.lastTurnKey !== key) { this.lastTurnKey = key; Sound.myTurn(); }

    const rb = this.$('roll');
    rb.style.visibility = g.status === 'playing' && g.phase === 'roll' && myTurn ? 'visible' : 'hidden';
    rb.disabled = this.busy || anim || this.resultOpen;
    this.$('board').classList.toggle('myturn', myTurn && !anim);

    const logs = toArr(g.log);
    this.$('lastlog').textContent = logs.length ? logs[logs.length - 1].text : '';
    this.$('log').innerHTML = logs.slice().reverse().map((l) => `<div>${esc(l.text)}</div>`).join('');
    this.$('plist').innerHTML = toArr(g.order).map((sid) => {
      const p = g.players[sid]; const t = TOKENS[p.tk];
      return `<div class="prow ${sid === cur && g.status === 'playing' ? 'cur' : ''} ${sid === this.me ? 'meRow' : ''}">
        <span class="tk" style="background:${t.color}">${t.emoji}</span>
        <span class="pname">${esc(p.name)}${sid === this.me ? ' (나)' : ''}${p.skip ? ` <small>🌴×${p.skip}</small>` : ''}</span>
        <span class="bar"><i style="width:${(100 * p.progress) / GOAL}%;background:${t.color}"></i></span>
        <small class="ptext">${progressText(p.progress)}</small></div>`;
    }).join('');
  }

  renderOverlay() {
    const g = this.g;
    if (g.status === 'ended') {
      if (!this.animating && !this.rankShown) { this.rankShown = true; this.showRanking(); }
      return;
    }
    this.rankShown = false;
    if (g.phase === 'question' && g.card && !this.animating) {
      if (this.ovKind === 'question' && this.ovCard === g.card.n) return;
      this.showQuestion(g.card);
    } else if (this.ovKind === 'question') {
      this.closeModal();
    }
  }

  showModal(html, kind) {
    const ov = this.$('ov');
    ov.innerHTML = `<div class="modal ${kind}">${html}</div>`;
    ov.classList.remove('hidden');
    this.ovKind = kind;
  }

  closeModal() {
    this.$('ov').classList.add('hidden');
    this.$('ov').innerHTML = '';
    if (this.ovKind === 'result') this.resultOpen = false;
    this.ovKind = null; this.ovCard = null;
    clearTimeout(this.autoClose);
    this.renderStatic();
  }

  showQuestion(card) {
    const q = QUESTIONS[card.id]; const mine = card.sid === this.me;
    const who = this.g.players[card.sid]; const t = TOKENS[who.tk];
    this.resultOpen = false; clearTimeout(this.autoClose);
    this.showModal(`
      <div class="qhead"><span class="qbadge">❓ 문제 카드</span>
        <span class="who"><span class="tkmini" style="background:${t.color}">${t.emoji}</span> ${mine ? '<b>내가</b> 풀어요!' : `<b>${esc(who.name)}</b>이(가) 풀고 있어요`}</span></div>
      <div class="qtext">${esc(q.q)}</div>
      <div class="opts">${toArr(card.perm).map((oi, k) => `<button class="opt" data-opt="${oi}" ${mine ? '' : 'disabled'}><span class="num">${k + 1}</span>${esc(q.opts[oi])}</button>`).join('')}</div>
      ${mine ? '<p class="qnote">정답을 골라요! 틀리면 원래 자리로 돌아가요.</p>' : '<p class="qnote">같이 생각해 봐요! 🤔</p>'}`, 'question');
    this.ovCard = card.n;
  }

  showResult(a) {
    const q = QUESTIONS[a.id]; const p = this.g.players[a.sid];
    if (a.ok) Sound.good(); else Sound.bad();
    this.resultOpen = true;
    this.showModal(`
      <div class="result ${a.ok ? 'ok' : 'no'}">${a.ok ? '⭕ 정답!' : '❌ 아쉬워요!'}</div>
      <div class="who center-text"><b>${esc(p?.name)}</b> ${a.ok ? '그 자리에 머물러요' : '원래 자리로 돌아가요'}</div>
      <div class="qtext sm">${esc(q.q)}</div>
      <div class="opts">${toArr(a.perm).map((oi) => `<div class="opt ${oi === q.a ? 'correct' : ''} ${oi === a.choice && !a.ok ? 'wrong' : ''}">${oi === q.a ? '✔ ' : oi === a.choice ? '✖ ' : ''}${esc(q.opts[oi])}</div>`).join('')}</div>
      <div class="exp">💡 ${esc(q.exp)}</div>
      <button class="btn primary" data-close>확인</button>`, 'result');
    clearTimeout(this.autoClose);
    this.autoClose = setTimeout(() => { if (this.ovKind === 'result') this.closeModal(); }, 8000);
    this.renderStatic();
  }

  showRanking() {
    const rk = toArr(this.g.ranking);
    const mine = rk.find((r) => r.sid === this.me);
    if (mine && mine.rank === 1) Sound.win();
    this.resultOpen = false;
    this.showModal(`
      <h2 class="rtitle">🏁 게임 끝!</h2>
      ${this.g.winner ? `<p class="center-text">${esc(this.g.players[this.g.winner].name)} 친구가 가장 먼저 2바퀴를 돌았어요!</p>` : '<p class="center-text">지금까지 간 거리로 순위를 정했어요.</p>'}
      <ol class="rank big">${rk.map((r) => `<li class="${r.sid === this.me ? 'me' : ''}"><span class="medal">${medal(r.rank)}</span><span class="tkmini" style="background:${TOKENS[r.tk]?.color}">${TOKENS[r.tk]?.emoji}</span> <b>${esc(r.name)}</b> <small>${progressText(r.progress)}</small></li>`).join('')}</ol>
      <p class="center-text hint">수고했어요! 선생님 말씀을 기다려요 😊</p>
      <button class="btn" data-close>판 보기</button>`, 'ranking');
  }

  async roll() {
    if (this.busy) return;
    this.busy = true; this.renderStatic();
    try { await this.b.tx(this.path, (g) => applyRoll(g, this.me)); }
    catch (e) { console.error(e); showError('주사위를 굴리지 못했어요. 인터넷 연결을 확인해 주세요.'); }
    this.busy = false; this.renderStatic();
  }

  async answer(choice) {
    if (this.busy) return;
    this.busy = true;
    this.$('ov').querySelectorAll('[data-opt]').forEach((x) => { x.disabled = true; if (Number(x.dataset.opt) === choice) x.classList.add('picked'); });
    try { await this.b.tx(this.path, (g) => applyAnswer(g, this.me, choice)); }
    catch (e) { console.error(e); showError('답을 보내지 못했어요. 인터넷 연결을 확인해 주세요.'); }
    this.busy = false;
  }
}

// ───────────── 시작 ─────────────
function boot() {
  if (ROOM) { connBadge(); student(ROOM); return; }
  if (!getBackend()) { teacherSetup(); return; }
  connBadge();
  teacherHome();
}
boot();

// 디버그/테스트용
window.__bm = { CELLS, LAPS, shuffle };
