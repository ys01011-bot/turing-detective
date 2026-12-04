// 방·모둠·플레이어 상태와, 학생·교사에게 보낼 상태 만들기.
// 원칙: 학생에게 보내는 state 에는 다른 사람의 역할과 AI 원문을 절대 넣지 않는다.
const crypto = require('crypto');
const content = require('./content');

const rooms = new Map(); // code → Room
const ROOM_TTL_MS = 3 * 60 * 60 * 1000;
const MAX_GROUPS = 6;

const DEFAULT_SETTINGS = {
  groupSize: 6, // 권장 인원 3~7 (표시용, 시작은 3명 이상이면 가능)
  games: 2, // 1~3
  rounds: 2, // 1~3
  turnSec: 45, // 20~60
  voteSec: 90, // 60~180
  discussSec: 60, // 0~300 채팅이 끝난 뒤 모둠 의견 나누기. 0이면 교사가 '투표 시작'을 누를 때까지
  voteMode: 'teacher', // teacher: 얼굴 보고 손가락 지목 → 교사가 결과 체크(기본) | app: 앱에서 투표·근거 입력
  audience: 'kids', // kids: 초등 6학년(실제 수업) | adult: 대학생(수업 실연, 참가자가 자기 모습 그대로 씀) → AI가 맡는 사람
  maxLen: 80, // 40~150
  levels: ['Lv2', 'Lv3', 'Lv3'],
  questionChance: false, // 12장 선택 기능 — 자리만
  spellAI: true, // 맞춤법 AI 보정
  postDelayMs: 2000, // 7.4 지연 통일 (AI 보정 제한 1.9초보다 길게)
  roleRevealSec: 20,
  mafiaPick: 'touch', // touch: 모두 엎드리고 교사가 어깨를 터치해 지정(교사 화면에 터치할 학생 표시) | app: 화면 역할 카드
  aiCallLimit: 300,
  absentPassSec: 30, // 30초 넘게 미접속이면 턴 자동 패스
};

const clamp = (v, lo, hi, d) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : d;
};

function sanitizeSettings(s = {}) {
  const d = DEFAULT_SETTINGS;
  const lv = (x, def) => (['Lv1', 'Lv2', 'Lv3'].includes(x) ? x : def);
  const levels = Array.isArray(s.levels) ? s.levels : d.levels;
  return {
    ...d,
    groupSize: clamp(s.groupSize, 3, 7, d.groupSize),
    games: clamp(s.games, 1, 3, d.games),
    rounds: clamp(s.rounds, 1, 3, d.rounds),
    turnSec: clamp(s.turnSec, 20, 60, d.turnSec),
    voteSec: clamp(s.voteSec, 60, 180, d.voteSec),
    discussSec: clamp(s.discussSec, 0, 300, d.discussSec),
    audience: s.audience === 'adult' ? 'adult' : 'kids',
    voteMode: s.voteMode === 'app' ? 'app' : 'teacher',
    maxLen: clamp(s.maxLen, 40, 150, d.maxLen),
    levels: [lv(levels[0], 'Lv2'), lv(levels[1], 'Lv3'), lv(levels[2], 'Lv3')],
    questionChance: !!s.questionChance,
    spellAI: s.spellAI === undefined ? d.spellAI : !!s.spellAI,
    mafiaPick: s.mafiaPick === 'app' ? 'app' : 'touch',
  };
}

function newCode() {
  let code;
  do code = String(Math.floor(100000 + Math.random() * 900000));
  while (rooms.has(code));
  return code;
}

function createRoom({ groupCount = 3, settings = {}, gameCfg = [] } = {}) {
  const code = newCode();
  const S = sanitizeSettings(settings);
  const defaults = content.topicSets().defaults || {};
  const cfg = [];
  for (let g = 0; g < 3; g++) {
    const c = gameCfg[g] || {};
    cfg.push({
      setId: c.setId || defaults['game' + (g + 1)] || content.topicSets().sets[0].id,
      custom: Array.isArray(c.custom) ? c.custom.map((x) => ({ question: String(x.question || '').slice(0, 80) })) : null,
      flaw: typeof c.flaw === 'string' && /^[a-z]{2,20}$/.test(c.flaw) ? c.flaw : null, // 교사가 고른 허점(없으면 후보 중 무작위)
    });
  }
  const room = {
    code,
    createdAt: Date.now(),
    expiresAt: Date.now() + ROOM_TTL_MS,
    settings: S,
    gameCfg: cfg,
    phase: 'ACTIVE', // ACTIVE | CLOSING
    closingStep: 0, // 정리 단계 ①~⑤ (교사가 넘김, 0 = 시작 전)
    players: new Map(),
    groups: [],
    evidence: [], // {id, game, groupIdx, voterId, voterNick, targetNick, targetWasMafia, reason, label, best}
    alerts: [], // {id, ts, groupIdx, text}
    usedBackups: new Set(),
    aiCalls: 0,
    seq: 0,
  };
  const n = clamp(groupCount, 1, MAX_GROUPS, 3);
  for (let i = 0; i < n; i++) room.groups.push(newGroup(i));
  rooms.set(code, room);
  return room;
}

function newGroup(idx) {
  return {
    idx,
    playerIds: [], // 자리(입장) 순서
    state: 'LOBBY', // LOBBY | ROLE_REVEAL | CAPTCHA | PLAYING | DISCUSS | VOTING | RESULT | CLOSING
    captcha: new Map(), // 사람 인증 화면: playerId → 'ok' | 'retry'
    game: 0,
    round: 0,
    turnIdx: 0,
    order: [], // 이번 판 발언 순서 (playerId)
    mafiaId: null,
    pastMafia: new Set(),
    acks: new Set(),
    turn: null, // {id, playerId, startedAt, deadline, draft, aiText, aiSource, aiLatency, ghostPos, keyPressed, sending}
    messages: [], // {id, game, round, playerId, nick, text, isAI, pass, ts, source}
    votes: new Map(), // voterId → {targetId, reason}
    results: [], // game-1 → result
    paused: false,
    timer: null,
    timerFn: null,
    deadline: null,
    pausedRemaining: null,
  };
}

function getRoom(code) {
  const r = rooms.get(String(code || '').trim());
  if (r && r.expiresAt < Date.now()) {
    deleteRoom(r.code);
    return null;
  }
  return r || null;
}

/** 전체 초기화: 방 코드·설정은 그대로 두고 학생·대화·기록을 모두 지운다(학생은 처음부터 다시 입장) */
function resetRoom(room) {
  for (const g of room.groups) clearTimeout(g.timer);
  const n = room.groups.length;
  room.players = new Map();
  room.groups = [];
  for (let i = 0; i < n; i++) room.groups.push(newGroup(i));
  room.phase = 'ACTIVE';
  room.closingStep = 0;
  room.evidence = [];
  room.alerts = [];
  room.usedBackups = new Set();
  room.expiresAt = Date.now() + ROOM_TTL_MS;
}

function deleteRoom(code) {
  const r = rooms.get(code);
  if (!r) return;
  for (const g of r.groups) clearTimeout(g.timer);
  rooms.delete(code);
}

function newId(prefix = 'p') {
  return prefix + crypto.randomBytes(6).toString('hex');
}

function addPlayer(room, { nick, groupIdx }) {
  const g = room.groups[groupIdx];
  const p = {
    id: newId('p'),
    nick,
    groupIdx,
    greeting: '',
    connected: true,
    sockets: 0,
    lastSeen: Date.now(),
    disconnectedAt: null,
    score: 0,
    prePoll: null,
    postPoll: null,
    preReason: '',
    postReason: '',
    pledge: '',
    pledgeChecks: [false, false, false], // 🔄 입장 바꾸기 / 🌍 모두가 하면 / 🆕 다른 경우
    selfCheck: [null, null, null], // 0 ☺ / 1 😐 / 2 ☹
  };
  room.players.set(p.id, p);
  g.playerIds.push(p.id);
  return p;
}

function removePlayer(room, playerId) {
  const p = room.players.get(playerId);
  if (!p) return;
  const g = room.groups[p.groupIdx];
  g.playerIds = g.playerIds.filter((id) => id !== playerId);
  room.players.delete(playerId);
}

function movePlayer(room, playerId, toIdx) {
  const p = room.players.get(playerId);
  const to = room.groups[toIdx];
  if (!p || !to) return false;
  const from = room.groups[p.groupIdx];
  from.playerIds = from.playerIds.filter((id) => id !== playerId);
  to.playerIds.push(playerId);
  p.groupIdx = toIdx;
  return true;
}

function roundInfo(room, group) {
  if (!group.game) return null;
  return content.getRound(room.gameCfg[group.game - 1], Math.max(1, group.round || 1));
}

const remainingMs = (g) => (g.paused ? g.pausedRemaining : g.deadline ? Math.max(0, g.deadline - Date.now()) : null);

/** 학생 한 명에게 보낼 상태 (그 학생이 알아야 할 것만) */
function studentState(room, p) {
  const g = room.groups[p.groupIdx];
  const Q = content.classQuestions();
  const ri = roundInfo(room, g);
  const nickOf = (id) => room.players.get(id)?.nick || '(나간 친구)';
  const isMafia = g.mafiaId === p.id;
  const showRole = g.state !== 'LOBBY' && g.game > 0;
  const curGameMsgs = g.messages.filter((m) => m.game === g.game);
  const result = g.state === 'RESULT' ? g.results[g.game - 1] : null;
  const st = {
    now: Date.now(),
    room: {
      code: room.code,
      phase: room.phase,
      maxLen: room.settings.maxLen,
      turnSec: room.settings.turnSec,
      voteSec: room.settings.voteSec,
      discussSec: room.settings.discussSec,
      voteMode: room.settings.voteMode,
      games: room.settings.games,
      rounds: room.settings.rounds,
      mafiaPick: room.settings.mafiaPick,
      notice: Q.notice,
      poll: Q.poll,
      greetingPrompt: Q.greetingPrompt,
      pledgePrompt: Q.pledgePrompt,
      pledgeExample: Q.pledgeExample,
      closingStep: room.closingStep || 0,
      closingStepNames: Q.closingStepNames || [],
      closingWaitText: Q.closingWaitText || '',
      preReasonPrompt: Q.preReasonPrompt || '',
      postReasonPrompt: Q.postReasonPrompt || '',
      pledgeChecks: Q.pledgeChecks || [],
      selfCheck: Q.selfCheck || null,
    },
    me: {
      id: p.id,
      nick: p.nick,
      groupIdx: p.groupIdx,
      greeting: p.greeting,
      score: p.score,
      prePoll: p.prePoll,
      postPoll: p.postPoll,
      preReason: p.preReason || '',
      postReason: p.postReason || '',
      pledge: p.pledge,
      pledgeChecks: p.pledgeChecks || [false, false, false],
      selfCheck: p.selfCheck || [null, null, null],
      role: showRole ? (isMafia ? 'mafia' : 'human') : null,
      roleText: showRole ? Q.roleText[isMafia ? 'mafia' : 'human'] : null,
      acked: g.acks.has(p.id),
      captcha: g.state === 'CAPTCHA' ? g.captcha.get(p.id) || null : null,
    },
    group: {
      idx: g.idx,
      state: g.state,
      game: g.game,
      round: g.round,
      paused: g.paused,
      question: ri ? ri.question : null,
      guide: ri ? ri.guide : '',
      remainingMs: remainingMs(g),
      members: g.playerIds.map((id) => {
        const m = room.players.get(id);
        return { id, nick: m.nick, connected: m.connected, greeted: !!m.greeting };
      }),
      greetings: g.playerIds
        .map((id) => room.players.get(id))
        .filter((m) => m.greeting)
        .map((m) => ({ id: m.id, nick: m.nick, text: m.greeting })),
      messages: curGameMsgs.map((m) => ({ id: m.id, round: m.round, playerId: m.playerId, nick: m.nick, text: m.text, pass: m.pass })),
      turn: g.turn && g.state === 'PLAYING' ? { playerId: g.turn.playerId, nick: nickOf(g.turn.playerId), sending: g.turn.sending, idx: g.turnIdx, of: g.order.length } : null,
      vote:
        g.state === 'VOTING'
          ? { done: g.votes.has(p.id), count: g.votes.size, total: g.playerIds.length, my: g.votes.get(p.id) || null }
          : null,
      result: result ? studentResult(room, g, result, p) : null,
    },
  };
  // 마피아 본인에게만, 자기 차례일 때만 고스트 문장
  if (isMafia && g.state === 'PLAYING' && g.turn && g.turn.playerId === p.id) {
    st.ghost = { turnId: g.turn.id, text: g.turn.aiText, pos: g.turn.ghostPos };
  }
  // 재접속 시 사람의 입력 중 글 복구
  if (!isMafia && g.state === 'PLAYING' && g.turn && g.turn.playerId === p.id) st.draft = g.turn.draft;
  return st;
}

function studentResult(room, g, r, p) {
  return {
    game: r.game,
    mafiaId: r.mafiaId,
    mafiaNick: r.mafiaNick,
    caught: r.caught,
    aiMessageIds: r.aiMessageIds,
    tally: r.tally,
    votes: r.votes,
    lookalike: r.lookalike,
    byTeacher: !!r.byTeacher,
    pointedId: r.pointedId || null,
    pointedNick: r.pointedNick || null,
    reasonNote: r.reasonNote || null,
    myDelta: r.deltas[p.id] || 0,
    scores: g.playerIds.map((id) => ({ id, nick: room.players.get(id).nick, score: room.players.get(id).score })).sort((a, b) => b.score - a.score),
    isLast: g.game >= room.settings.games,
  };
}

/** 교사 화면 전체 상태 (마피아 포함) */
function teacherState(room) {
  const Q = content.classQuestions();
  const sets = content.topicSets().sets.map((s) => ({ id: s.id, title: s.title, question: s.question, identity: s.identity || '', flaws: s.flaws || [], rounds: s.rounds.map(() => ({})) }));
  const F = content.flaws().flaws;
  const flawInfo = Object.fromEntries(Object.entries(F).map(([k, f]) => [k, { name: f.name, board: f.board, icon: f.icon, question: f.question, source: f.source, look: f.look || '', human: f.human || '', lookLv1: f.lookLv1 || '', humanLv1: f.humanLv1 || '' }]));
  const players = [...room.players.values()];
  const pollCount = (key) => {
    const c = Q.poll.options.map(() => 0);
    for (const p of players) if (p[key] !== null && p[key] !== undefined) c[p[key]]++;
    return c;
  };
  return {
    now: Date.now(),
    code: room.code,
    phase: room.phase,
    settings: room.settings,
    gameCfg: room.gameCfg,
    sets,
    flawInfo,
    aiCalls: room.aiCalls,
    expiresAt: room.expiresAt,
    poll: { question: Q.poll.question, options: Q.poll.options, pre: pollCount('prePoll'), post: pollCount('postPoll') },
    closingSteps: Q.closingSteps,
    closingStep: room.closingStep || 0,
    closingStepNames: Q.closingStepNames || [],
    closingWrap1: Q.closingWrap1 || '',
    closingWrap2: Q.closingWrap2 || '',
    closingNext: Q.closingNext || '',
    responsibilityQ: Q.responsibilityQ || '',
    pledgeChecks: Q.pledgeChecks || [],
    selfCheck: selfCheckTally(Q, players),
    reasons: players
      .filter((p) => p.prePoll !== null || p.postPoll !== null)
      .map((p) => ({ id: p.id, nick: p.nick, groupIdx: p.groupIdx, pre: p.prePoll, post: p.postPoll, preReason: p.preReason || '', postReason: p.postReason || '' })),
    pledges: players.filter((p) => p.pledge).map((p) => ({ nick: p.nick, groupIdx: p.groupIdx, text: p.pledge, checks: p.pledgeChecks || [false, false, false] })),
    evidence: room.evidence,
    alerts: room.alerts.slice(-30),
    groups: room.groups.map((g) => {
      const ri = roundInfo(room, g);
      return {
        idx: g.idx,
        state: g.state,
        game: g.game,
        round: g.round,
        paused: g.paused,
        question: ri ? ri.question : null,
        remainingMs: remainingMs(g),
        mafiaId: g.mafiaId,
        mafiaNick: g.mafiaId ? room.players.get(g.mafiaId)?.nick : null,
        flaw: g.flaw || null,
        acks: g.acks.size,
        captcha: g.state === 'CAPTCHA' ? Object.fromEntries(g.captcha) : null,
        members: g.playerIds.map((id) => {
          const m = room.players.get(id);
          return { id, nick: m.nick, connected: m.connected, greeting: m.greeting, score: m.score, voted: g.votes.has(id), wasMafia: g.pastMafia.has(id) };
        }),
        turn: g.turn
          ? {
              playerId: g.turn.playerId,
              nick: room.players.get(g.turn.playerId)?.nick,
              idx: g.turnIdx,
              of: g.order.length,
              isMafia: g.turn.playerId === g.mafiaId,
              aiReady: !!g.turn.aiText,
              aiText: g.turn.aiText,
              aiSource: g.turn.aiSource,
              aiLatency: g.turn.aiLatency,
              ghostPos: g.turn.ghostPos,
              sending: g.turn.sending,
            }
          : null,
        messages: g.messages.map((m) => ({ id: m.id, game: m.game, round: m.round, nick: m.nick, text: m.text, isAI: m.isAI, pass: m.pass, source: m.source, original: m.original, flaw: m.flaw || null, evidence: m.evidence || null })),
        votes: g.state === 'VOTING' ? g.votes.size : null,
        results: g.results,
      };
    }),
  };
}

/** 자기 점검 집계: 문항마다 [☺, 😐, ☹] 인원 */
function selfCheckTally(Q, players) {
  const qs = (Q.selfCheck && Q.selfCheck.questions) || [];
  const counts = qs.map(() => [0, 0, 0]);
  let done = 0;
  for (const p of players) {
    const a = p.selfCheck || [];
    if (a.some((v) => v !== null && v !== undefined)) done++;
    a.forEach((v, i) => {
      if (counts[i] && v >= 0 && v <= 2) counts[i][v]++;
    });
  }
  return { questions: qs, faces: (Q.selfCheck && Q.selfCheck.faces) || ['☺', '😐', '☹'], counts, done };
}

// 만료된 방 정리
setInterval(() => {
  const now = Date.now();
  for (const [code, r] of rooms) if (r.expiresAt < now) deleteRoom(code);
}, 60 * 1000).unref();

module.exports = {
  rooms,
  createRoom,
  getRoom,
  deleteRoom,
  resetRoom,
  MAX_GROUPS,
  addPlayer,
  removePlayer,
  movePlayer,
  newId,
  studentState,
  teacherState,
  roundInfo,
  sanitizeSettings,
  DEFAULT_SETTINGS,
};
