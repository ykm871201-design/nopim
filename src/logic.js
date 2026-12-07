// 게임 규칙 (순수 함수) — 트랜잭션 안에서 상태를 바꾼다.
import { QUESTIONS } from './questions.js';

export const N_CELLS = 24;
export const LAPS = 2;
export const GOAL = N_CELLS * LAPS; // 2바퀴 = 48칸

// 칸 번호는 '출발'(0)부터 시계 방향. PPT 판과 같은 배치.
// t: start | q(문제) | rest(쉬어 가기) | ladder | back | fwd | island
export const CELLS = [
  { t: 'start' },                    // 0  출발 (왼쪽 위)
  { t: 'rest', icon: '🎈' },         // 1
  { t: 'q' },                        // 2
  { t: 'rest', icon: '🃏' },         // 3
  { t: 'ladder', n: 4 },             // 4  사다리 → 8번 칸
  { t: 'q' },                        // 5
  { t: 'q' },                        // 6  (오른쪽 위)
  { t: 'q' },                        // 7
  { t: 'rest', icon: '🎲' },         // 8
  { t: 'back', n: 1 },               // 9  뒤로 한 칸
  { t: 'q' },                        // 10
  { t: 'rest', icon: '🎨' },         // 11
  { t: 'q' },                        // 12 (오른쪽 아래)
  { t: 'rest', icon: '🔔' },         // 13
  { t: 'q' },                        // 14
  { t: 'q' },                        // 15
  { t: 'fwd', n: 1 },                // 16 앞으로 한 칸
  { t: 'rest', icon: '🎵' },         // 17
  { t: 'island' },                   // 18 무인도 (왼쪽 아래)
  { t: 'q' },                        // 19
  { t: 'back', n: 3 },               // 20 뒤로 세 칸
  { t: 'q' },                        // 21
  { t: 'rest', icon: '⭐' },         // 22
  { t: 'q' },                        // 23
];

// 7x7 판의 테두리 위치(row, col)
export function cellRC(i) {
  if (i <= 6) return [0, i];
  if (i <= 12) return [i - 6, 6];
  if (i <= 18) return [6, 18 - i];
  return [24 - i, 0];
}

export const TOKENS = [
  { emoji: '🐰', color: '#ff6b81' },
  { emoji: '🐻', color: '#4d96ff' },
  { emoji: '🐯', color: '#ffa41b' },
  { emoji: '🐸', color: '#3cb371' },
  { emoji: '🐱', color: '#a66cff' },
];

export const toArr = (x) => {
  if (!x) return [];
  if (Array.isArray(x)) return x.filter((v) => v !== null && v !== undefined);
  return Object.keys(x).sort((a, b) => a - b).map((k) => x[k]);
};

export function shuffle(arr, rnd = Math.random) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// 학생을 3~4명 모둠으로 랜덤 배정 (모둠 크기 차이는 최대 1명)
export function makeGroups(ids, rnd = Math.random) {
  const s = shuffle(ids, rnd);
  if (s.length === 0) return [];
  const g = Math.max(1, Math.ceil(s.length / 4));
  const groups = Array.from({ length: g }, () => []);
  s.forEach((id, i) => groups[i % g].push(id));
  return groups;
}

export function newGame(members, names, rnd = Math.random) {
  const order = shuffle(members, rnd);
  const players = {};
  order.forEach((sid, i) => {
    players[sid] = { name: names[sid] || '친구', tk: i % TOKENS.length, progress: 0, skip: 0 };
  });
  return {
    status: 'playing',
    phase: 'roll',
    order,
    turn: 0,
    players,
    deck: shuffle(QUESTIONS.map((_, i) => i), rnd),
    deckPos: 0,
    seq: 1,
    dice: { v: 0, n: 0 },
    mv: { n: 0 },
    log: [{ n: 1, text: `${players[order[0]].name}부터 시작해요!` }],
    started: Date.now(),
  };
}

export const curSid = (g) => toArr(g.order)[g.turn];
export const posOf = (progress) => ((progress % N_CELLS) + N_CELLS) % N_CELLS;
export const lapsOf = (progress) => Math.floor(progress / N_CELLS);

function addLog(g, text) {
  g.seq = (g.seq || 0) + 1;
  g.log = [...toArr(g.log), { n: g.seq, text }].slice(-8);
}

function move(g, sid, steps) {
  g.seq = (g.seq || 0) + 1;
  g.mv = { n: g.seq, sid, steps };
}

export function nextTurn(g) {
  const order = toArr(g.order);
  const n = order.length;
  let t = g.turn;
  for (let i = 0; i < n * 3 + 1; i++) {
    t = (t + 1) % n;
    const p = g.players[order[t]];
    if (p && p.skip > 0) {
      p.skip -= 1;
      addLog(g, `🌴 ${p.name}: 무인도에서 쉬어요 (남은 휴식 ${p.skip}번)`);
      continue;
    }
    break;
  }
  g.turn = t;
  g.phase = 'roll';
  g.card = null;
}

export function rankPlayers(g, winner) {
  const list = toArr(g.order).map((sid) => ({ sid, name: g.players[sid].name, tk: g.players[sid].tk, progress: g.players[sid].progress }));
  list.sort((a, b) => (b.sid === winner) - (a.sid === winner) || b.progress - a.progress);
  let rank = 0;
  list.forEach((r, i) => {
    if (i === 0 || r.sid === winner || list[i - 1].progress !== r.progress || list[i - 1].sid === winner) rank = i + 1;
    r.rank = rank;
  });
  return list;
}

export function endGame(g, winner) {
  g.status = 'ended';
  g.phase = 'ended';
  g.card = null;
  g.winner = winner || null;
  g.ranking = rankPlayers(g, winner);
  addLog(g, winner ? `🏆 ${g.players[winner].name} 2바퀴 완주! 게임 끝!` : '⏰ 선생님이 게임을 마쳤어요!');
}

// 주사위 굴리기. 반환값 undefined → 무효(트랜잭션 취소)
export function applyRoll(g, sid, rnd = Math.random) {
  if (!g || g.status !== 'playing' || g.phase !== 'roll' || curSid(g) !== sid) return undefined;
  const p = g.players[sid];
  const d = 1 + Math.floor(rnd() * 6);
  const from = p.progress;
  const land = from + d;
  g.seq += 1;
  g.dice = { v: d, n: g.seq, sid };

  if (land >= GOAL) {
    p.progress = GOAL;
    move(g, sid, [GOAL]);
    addLog(g, `🎲 ${p.name}: ${d}! 출발 칸 도착!`);
    endGame(g, sid);
    return g;
  }
  p.progress = land;
  const lapMsg = lapsOf(land) > lapsOf(from) ? ' 🎉 한 바퀴 완주!' : '';
  const cell = CELLS[posOf(land)];
  let steps = [land];
  switch (cell.t) {
    case 'q': {
      const deck = toArr(g.deck);
      const id = deck[g.deckPos % deck.length];
      g.deckPos += 1; // 푼 카드는 더미 맨 밑으로 (순환)
      const nOpt = QUESTIONS[id].opts.length;
      g.card = { id, perm: shuffle([...Array(nOpt).keys()], rnd), from, sid, n: g.seq };
      g.phase = 'question';
      addLog(g, `🎲 ${p.name}: ${d}! 문제 카드를 뽑았어요.${lapMsg}`);
      move(g, sid, steps);
      return g;
    }
    case 'ladder':
      p.progress = land + cell.n;
      steps = [land, p.progress];
      addLog(g, `🎲 ${p.name}: ${d}! 🪜 사다리를 타고 올라가요!${lapMsg}`);
      break;
    case 'back':
      p.progress = land - cell.n;
      steps = [land, p.progress];
      addLog(g, `🎲 ${p.name}: ${d}! 뒤로 ${cell.n}칸 ↩️${lapMsg}`);
      break;
    case 'fwd':
      p.progress = land + cell.n;
      steps = [land, p.progress];
      addLog(g, `🎲 ${p.name}: ${d}! 앞으로 ${cell.n}칸 ➡️${lapMsg}`);
      break;
    case 'island':
      p.skip = 2;
      addLog(g, `🎲 ${p.name}: ${d}! 🌴 무인도 도착! 2번 쉬어요.${lapMsg}`);
      break;
    case 'start':
      addLog(g, `🎲 ${p.name}: ${d}! 출발 칸 도착!${lapMsg}`);
      break;
    default:
      addLog(g, `🎲 ${p.name}: ${d}! 쉬어 가는 칸이에요.${lapMsg}`);
  }
  move(g, sid, steps);
  nextTurn(g);
  return g;
}

// 문제 답하기. choice = 원래 보기 번호
export function applyAnswer(g, sid, choice) {
  if (!g || g.status !== 'playing' || g.phase !== 'question' || !g.card || g.card.sid !== sid) return undefined;
  const p = g.players[sid];
  const q = QUESTIONS[g.card.id];
  const ok = choice === q.a;
  const land = p.progress;
  g.seq += 1;
  g.answer = { n: g.seq, id: g.card.id, perm: g.card.perm, choice, ok, sid };
  if (ok) {
    addLog(g, `⭕ ${p.name}: 정답! 그 자리에 있어요.`);
  } else {
    p.progress = g.card.from;
    move(g, sid, [land, g.card.from]);
    addLog(g, `❌ ${p.name}: 아쉬워요! 원래 자리로 돌아가요.`);
  }
  nextTurn(g);
  return g;
}

// 선생님: 차례 넘기기
export function applySkip(g) {
  if (!g || g.status !== 'playing') return undefined;
  const p = g.players[curSid(g)];
  addLog(g, `⏭️ 선생님이 ${p ? p.name : ''} 차례를 넘겼어요.`);
  nextTurn(g);
  return g;
}

export function applyForceEnd(g) {
  if (!g || g.status !== 'playing') return undefined;
  endGame(g, null);
  return g;
}

// 늦게 들어온 학생을 진행 중인 게임에 추가
export function addPlayer(g, sid, name) {
  if (!g || g.players[sid]) return undefined;
  const order = toArr(g.order);
  g.players[sid] = { name, tk: order.length % TOKENS.length, progress: 0, skip: 0 };
  g.order = [...order, sid];
  addLog(g, `👋 ${name} 친구가 들어왔어요!`);
  return g;
}
