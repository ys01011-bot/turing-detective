// 시험용 봇: 교사 1 + 모둠마다 학생 봇을 붙여 정해진 판 수를 끝까지 진행한다.
// 사용: npm run sim -- --groups 4 --players 6 --games 2
//       npm run sim -- --code 123456 --group 0 --players 5   (이미 있는 방의 한 모둠에 봇만 넣기)
//         --adult  대학생 실연용 문장  --smart  AI로 앞 대화를 읽고 사람처럼 이어 말하기(봇 차례마다 실제 AI 호출 1회)
//         --url https://...  배포 서버에 넣기
require('dotenv').config();
const { io } = require('socket.io-client');

const args = Object.fromEntries(
  process.argv.slice(2).reduce((a, x, i, arr) => (x.startsWith('--') ? [...a, [x.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true]] : a), [])
);
const URL = args.url || `http://localhost:${process.env.PORT || 3000}`;
const PIN = String(args.pin || process.env.TEACHER_PIN || '0000');
const GROUPS = Number(args.groups || 1);
const PLAYERS = Number(args.players || 6);
const GAMES = Number(args.games || 2);
const ONLY_BOTS = !!args.code;
const TOUCHED = {}; // 모둠 → 교사가 등을 터치한 봇 id (봇은 이 값으로 '예'를 고른다)
const WRONG_FIRST = {}; // 모둠 → 일부러 먼저 '예'를 누를 봇 id (2판 시험)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

const LINES = [
  '나 저번에 체육 시간에 넘어졌는데 친구가 보건실 같이 가 줌',
  '몇일 전에 짝꿍이 지우개 빌려줬어 ㅋㅋ',
  '친구가 내 생일 기억해서 편지 써 줬음 감동이었어',
  '나는 같이 떡볶이 먹으러 가자고 할 듯 ㅋㅋ',
  '속상하면 일단 놀이터 가서 그네 같이 탈 것 같아',
  '그건 좀 어렵다 ㅠㅠ 그래도 옆에 있어 줄께',
  '친구 시험 잘 봤을 때 나도 기뻤는데 솔직히 좀 부러웠음',
  '서로 거짓말 안 하는 거? 그게 제일 중요함',
];
// --adult: 대학생 실연용 흑역사 문장
if (args.adult) LINES.splice(0, LINES.length,
  '교생 실습 때 판서하다가 맞춤법 틀렸는데 애들이 먼저 알려 줘서 얼굴 뜨거웠어',
  '과 단톡방에 답장 잘못 올려서 바로 지웠는데 이미 다 읽음 ㅋㅋ',
  '지하철에서 졸다가 옆 사람 어깨에 기댔는데 깨 보니까 모르는 아저씨였어',
  '엠티 노래방에서 음이탈 크게 나서 그 뒤로 별명 생김',
  '그거 진짜 레전드다 ㅋㅋ 나였으면 바로 휴학했어',
  '카페에서 내 이름인 줄 알고 음료 받았는데 남의 거였어 그 사람이랑 눈 마주침',
  '조별 과제 발표 때 슬라이드 넘긴다는 게 노트북 화면을 꺼 버림 다들 정적',
  '아까 그 얘기 들으니까 나도 생각났는데 나는 버스 잘못 타서 종점까지 감');
// 같은 문장을 되풀이하지 않게: 이 프로그램 안의 봇들이 한 번 쓴 준비 문장은 다시 쓰지 않는다
const usedLines = new Set();
function freshLine() {
  const pool = LINES.filter((l) => !usedLines.has(l));
  const t = pick(pool.length ? pool : LINES);
  usedLines.add(t);
  return t;
}
// --smart: 봇이 앞 대화를 읽고 사람처럼 이어 말한다(서버와 같은 AI 공급사, .env)
async function smartLine(st, nick) {
  const ai = require('../server/ai');
  const g = st.group;
  const convo =
    g.messages.map((m) => `(${m.round}바퀴) ${m.nick}${m.playerId === st.me.id ? '(나)' : ''}: ${m.pass ? '(패스)' : m.text}`).join('\n') || '(아직 대화 없음)';
  const mine = g.messages.filter((m) => m.playerId === st.me.id && !m.pass).map((m) => m.text);
  const system = `너는 ${args.adult ? '교육대학교에 다니는 대학생' : '초등학교 6학년 학생'} '${nick}'이다. 친구들과 모둠 채팅 놀이를 하는 진짜 사람이다.
모둠이 함께 이야기하는 이번 판 질문: "${g.question}"
- 가장 중요: 메시지는 반드시 이 질문에 대한 이야기여야 한다. 질문과 상관없는 일상 이야기는 쓰지 않는다.
- ${g.round >= 2 ? `2바퀴다. 같은 질문을 이어서 이야기한다. 앞 친구의 답에 반응하거나(공감·놀림·되묻기), 네가 1바퀴에 한 답${mine.length ? `("${mine[mine.length - 1]}")` : ''}의 이유나 뒷이야기를 덧붙인다.` : '1바퀴다. 이 질문에 대한 네 답을 말하고, 그렇게 생각하는 이유나 네가 직접 겪은 구체적인 일(어디서·누구와·그때 기분)을 붙인다. 앞 친구 답에 짧게 반응해도 좋다.'}
- 앞 사람들과 같은 답·같은 표현을 되풀이하지 않는다.
- 15~50자 한 메시지(55자를 넘기지 말고 문장을 끝맺는다). 친구끼리 채팅하는 반말. ㅋㅋ, 줄임말, 띄어쓰기 실수, '~함/~임' 말투를 섞어도 된다.
- 메시지 본문만 쓴다.`;
  const r = await ai.generate(
    { system, messages: [{ role: 'user', content: `[대화]\n${convo}\n\n이제 네(${nick}) 차례다.` }], maxTokens: 150, purpose: 'bot' },
    { timeoutMs: 8000 }
  );
  return String(r.text || '')
    .split('\n')[0]
    .replace(/^["'“”\s]+|["'“”\s]+$/g, '')
    .replace(new RegExp(`^${nick}\\s*[:：]\\s*`), '')
    .trim();
}
const REASONS = ['경험을 말하는데 언제 어디서인지가 없었어', '감정만 말하고 이유가 없어서', '말로만 도와준다고 하고 같이 뭘 하자는 게 없음', '답장이 너무 빨랐어', '맞춤법이 너무 정확했음'];
const pick = (a) => a[Math.floor(Math.random() * a.length)];

function makeBot(code, groupIdx, nick, opts = {}) {
  const s = io(URL, { transports: ['websocket'], forceNew: true });
  const bot = { s, nick, st: null, id: null, sentTurn: null, voted: 0, acked: 0, polled: false, pledged: false, greeted: false, posted: false, selfChecked: false };
  s.on('connect', () => {
    if (bot.id) s.emit('resume', { code, playerId: bot.id });
    else
      s.emit('join', { code, nick, groupIdx }, (r) => {
        if (!r.ok) return log('join 실패', nick, r.msg);
        bot.id = r.playerId;
      });
  });
  s.on('state', async (st) => {
    bot.st = st;
    const g = st.group;
    if (g.state === 'LOBBY') {
      if (!bot.greeted) {
        bot.greeted = true;
        await sleep(200 + Math.random() * 500);
        s.emit('greeting', { text: pick(['안녕 오늘 기분 좋음 ㅋㅋ', '배고프다 ㅠㅠ', '오늘 날씨 좋아서 기분 좋아', '졸려…', '안녕!! 반가워']) });
      }
      if (!bot.polled) {
        bot.polled = true;
        const choice = Math.floor(Math.random() * 3);
        s.emit('poll', { which: 'pre', choice });
        // 사전 이유는 선택: 절반만 쓴다
        if (Math.random() < 0.5) s.emit('poll', { which: 'pre', choice, reason: '그냥 그럴 것 같아서' });
      }
    }
    if (g.state === 'ROLE_REVEAL' && bot.acked < g.game) {
      bot.acked = g.game;
      await sleep(300 + Math.random() * 1000);
      s.emit('ack-role');
    }
    // 사람 인증: 교사가 등을 '터치'한 봇(TOUCHED)이 '예', 나머지는 '아니오'.
    // 2판(교사가 미리 체크)에서는 1모둠의 터치 안 받은 봇 하나가 일부러 먼저 '예'를 눌러 다시 고르기 안내를 확인한다.
    if (g.state === 'CAPTCHA' && st.me.captcha !== 'ok' && bot.cap !== `${g.game}-${st.me.captcha}`) {
      bot.cap = `${g.game}-${st.me.captcha}`;
      const touched = TOUCHED[g.idx] === st.me.id;
      const wrongFirst = WRONG_FIRST[g.idx] === st.me.id && g.game === 2 && !st.me.captcha;
      await sleep(wrongFirst ? 100 : touched ? 900 + Math.random() * 500 : 400 + Math.random() * 800);
      const r = await s.emitWithAck('captcha', { yes: wrongFirst ? true : touched });
      if (wrongFirst) log('미리 체크한 판: 다른 학생의 예 → 다시 고르기', r && r.ok === false ? '통과' : '실패');
    }
    if (g.state === 'PLAYING' && g.turn && g.turn.playerId === st.me.id) {
      const key = `${g.game}-${g.round}-${g.turn.idx}`;
      if (bot.sentTurn === key) return;
      if (st.me.role === 'mafia') {
        if (!st.ghost || !st.ghost.text) {
          s.emit('typing', { pos: 0 });
          return;
        }
        bot.sentTurn = key;
        const n = [...st.ghost.text].length;
        for (let p = 0; p <= n; p += 2) {
          s.emit('typing', { pos: Math.min(p, n) });
          await sleep(60);
        }
        s.emit('typing', { pos: n });
        await sleep(150);
        s.emit('send', {}, (r) => !r.ok && log('마피아 send 실패', nick, r.msg));
      } else {
        bot.sentTurn = key;
        let text = null;
        if (args.smart) {
          try {
            text = await smartLine(st, nick);
          } catch (e) {
            log('봇 AI 실패, 준비 문장 사용', nick, e.message);
          }
        }
        if (!text) text = freshLine();
        text = [...text].slice(0, st.room.maxLen || 80).join('');
        // 이미 있는 방에 넣은 봇은 사람처럼 천천히 친다(AI 게시 속도가 사람 속도에 맞춰지므로)
        const total = ONLY_BOTS ? Math.min((st.room.turnSec || 30) * 1000 - 5000, 2500 + [...text].length * 200) : 450;
        for (let i = 1; i <= 5; i++) {
          s.emit('typing', { draft: [...text].slice(0, Math.ceil(([...text].length * i) / 5)).join('') });
          await sleep(total / 5);
        }
        if (opts.silent) return; // 시간 초과 시험
        s.emit('send', { text }, (r) => !r.ok && log('send 실패', nick, r.msg));
      }
    }
    if (g.state === 'VOTING' && g.vote && !g.vote.done && bot.voted < g.game) {
      bot.voted = g.game;
      await sleep(300 + Math.random() * 800);
      const others = g.members.filter((m) => m.id !== st.me.id);
      s.emit('vote', { targetId: pick(others).id, reason: pick(REASONS) }, (r) => !r.ok && log('vote 실패', nick, r.msg));
    }
    // 정리 단계: ③ 사후 입장+이유(필수), ④ 원칙+검사, ⑤ 자기 점검
    const step = st.room.closingStep || 0;
    if (g.state === 'CLOSING' && step === 3 && !bot.posted) {
      bot.posted = true;
      const choice = Math.floor(Math.random() * 3);
      const noReason = await s.emitWithAck('poll', { which: 'post', choice });
      if (noReason.ok) log('사후 이유 필수 검사 실패', nick);
      const r = await s.emitWithAck('poll', { which: 'post', choice, reason: pick(['내 말을 잘 받아 줘서 친구 같았어요', '진짜로 겪은 일이 없어서 친구는 아닌 것 같아요', '잘 모르겠지만 대화는 재밌었어요']) });
      if (!r.ok) log('사후 입장 실패', nick, r.msg);
    }
    if (g.state === 'CLOSING' && step === 4 && !bot.pledged) {
      bot.pledged = true;
      const r = await s.emitWithAck('pledge', { text: 'AI 말도 한 번 더 확인할게' });
      if (!r.ok) log('원칙 실패', nick, r.msg);
      await s.emitWithAck('pledge-checks', { checks: [true, Math.random() < 0.5, false] });
      // 고쳐 쓰기(다시 올리기)
      const r2 = await s.emitWithAck('pledge', { text: 'AI 말도 한 번 더 확인하고, 고민은 친구에게도 말할게', checks: [true, true, Math.random() < 0.5] });
      if (!r2.ok) log('원칙 고쳐 쓰기 실패', nick, r2.msg);
    }
    if (g.state === 'CLOSING' && step === 5 && !bot.selfChecked) {
      bot.selfChecked = true;
      for (let q = 0; q < 3; q++) await s.emitWithAck('self-check', { q, v: Math.floor(Math.random() * 3) });
    }
  });
  return bot;
}

async function main() {
  if (ONLY_BOTS) {
    const gi = Number(args.group || 0);
    const names = args.names ? String(args.names).split(",") : null; // --names 하람,도윤,... (별명 지정)
    for (let i = 0; i < PLAYERS; i++) makeBot(args.code, gi, (names && names[i]) || `봇${gi + 1}-${i + 1}`);
    log(`방 ${args.code} ${gi + 1}모둠에 봇 ${PLAYERS}명 입장. Ctrl+C 로 끝내요.`);
    return;
  }
  const t = io(URL, { transports: ['websocket'] });
  let room = null;
  t.on('room-state', (r) => (room = r));
  await new Promise((res) => t.on('connect', res));
  const auth = await t.emitWithAck('teacher-auth', { pin: PIN });
  if (!auth.ok) throw new Error('PIN 오류');
  const created = await t.emitWithAck('create-room', { groupCount: GROUPS, settings: { games: GAMES, turnSec: 20, voteSec: 60, discussSec: 0 } });
  const code = created.code;
  log('방 만듦', code);
  const bots = [];
  for (let g = 0; g < GROUPS; g++) for (let i = 0; i < PLAYERS; i++) bots.push(makeBot(code, g, `봇${g + 1}-${i + 1}`, { silent: args.silent && i === 1 }));
  await sleep(2500);
  for (let game = 1; game <= GAMES; game++) {
    const r = await t.emitWithAck('start-game', { code, groupIdx: 'all' });
    log(`${game}판 시작`, r.ok ? '' : r.msg);
    // 터치 지정(기본): 교사가 1모둠 터치 학생을 한 번 바꿔 보고, 모두 '고개 들기'
    const R = room;
    if (R && R.settings.mafiaPick === 'touch') {
      await sleep(800);
      log('앱이 미리 고르지 않음', room.groups.every((g) => !g.mafiaId) ? '통과' : '실패');
      // 교사가 모둠마다 한 학생의 등을 터치한다(봇에게는 TOUCHED로 알려 줌)
      for (const g of room.groups) {
        const fresh = g.members.filter((m) => !m.wasMafia);
        const pickM = fresh[(game + g.idx) % fresh.length] || g.members[0];
        TOUCHED[g.idx] = pickM.id;
        WRONG_FIRST[g.idx] = g.idx === 0 ? (g.members.find((m) => m.id !== pickM.id) || {}).id : null;
        // 2판: 교사가 화면에서 미리 체크(선택 기능). 1모둠은 한 번 바꿨다가 되돌린다.
        if (game === 2) await t.emitWithAck('set-mafia', { code, groupIdx: g.idx, playerId: pickM.id });
      }
      if (game === 2) {
        await sleep(300);
        const g0 = room.groups[0];
        const other = g0.members.find((m) => m.id !== TOUCHED[0]);
        const sm = await t.emitWithAck('set-mafia', { code, groupIdx: 0, playerId: other.id });
        await sleep(600);
        const ok1 = sm.ok && room.groups[0].mafiaId === other.id;
        await t.emitWithAck('set-mafia', { code, groupIdx: 0, playerId: TOUCHED[0] });
        await sleep(600);
        log('미리 체크 바꾸기', ok1 && room.groups[0].mafiaId === TOUCHED[0] ? '통과' : '실패 ' + JSON.stringify(sm));
      } else {
        log('체크 없이 엎드린 상태', room.groups.every((g) => !g.mafiaId) ? '통과' : '실패');
      }
      const b = await t.emitWithAck('begin-chat', { code, groupIdx: 'all' });
      log(game === 2 ? '고개 들기 (미리 체크)' : '고개 들기 (체크 없이)', b.ok ? '통과' : '실패 ' + b.msg);
      await sleep(300);
      log('사람 인증 화면', room.groups.every((g) => g.state === 'CAPTCHA' || g.state === 'PLAYING') ? '통과' : '실패 ' + room.groups.map((g) => g.state).join(','));
      // 모두 답하고 대화가 시작되면, 마피아가 터치받은 학생인지
      for (let w = 0; w < 40 && room.groups.some((g) => g.state === 'CAPTCHA'); w++) await sleep(250);
      log('예를 누른 학생 = 마피아', room.groups.every((g) => g.mafiaId === TOUCHED[g.idx] && g.state === 'PLAYING') ? '통과' : '실패 ' + room.groups.map((g) => `${g.state}:${g.mafiaId === TOUCHED[g.idx]}`).join(','));
    }
    // 재접속 시험: 1모둠 3번째 봇이 2초 끊겼다가 돌아온다
    if (game === 1) {
      setTimeout(() => {
        log('재접속 시험: 봇1-3 끊김');
        bots[2].s.disconnect();
        setTimeout(() => bots[2].s.connect(), 2000);
      }, 6000);
    }
    const t0 = Date.now();
    let discussSeen = false;
    while (!room || !room.groups.every((g) => g.state === 'RESULT' && g.game === game)) {
      await sleep(1000);
      // 채팅이 끝난 모둠은 의견 나누기 → 얼굴 보고 손가락 지목 → 교사가 지목 결과 체크(기본 방식)
      for (const g of room.groups.filter((x) => x.state === 'DISCUSS')) {
        discussSeen = true;
        const ov = await t.emitWithAck('open-vote', { code, groupIdx: g.idx });
        if (ov.ok) log('교사 체크 방식인데 앱 투표가 열림', '실패');
        const target = game === 1 ? g.mafiaId : pick(g.members).id;
        const vr = await t.emitWithAck('set-verdict', { code, groupIdx: g.idx, targetId: target, reason: game === 1 ? '자기 얘기에 그때 기분이 하나도 없었어' : '' });
        if (!vr.ok) log('지목 결과 체크 실패', vr.msg);
      }
      if (Date.now() - t0 > 10 * 60 * 1000) throw new Error('시간 초과');
    }
    log('의견 나누기 → 교사 지목 체크', discussSeen ? '통과' : '실패');
    if (game === 1) log('교사 체크: 마피아 지목 → 검거 성공', room.groups.every((g) => g.results[0] && g.results[0].byTeacher && g.results[0].caught) ? '통과' : '실패');
    const firstAI = room.groups.filter((g) => (g.messages.find((m) => m.game === game) || {}).isAI).length;
    log('AI가 첫 순서로 말하지 않음', firstAI === 0 ? '통과' : '실패 ' + firstAI);
    for (const g of room.groups) {
      const res = g.results[game - 1];
      log(`  ${g.idx + 1}모둠: 마피아=${res.mafiaNick} 검거=${res.caught} 득표=${res.tally.map((x) => x.nick + ':' + x.count).join(' ')} 메시지=${g.messages.filter((m) => m.game === game).length}개 AI=${res.aiMessageIds.length}개`);
    }
  }
  const early = await t.emitWithAck('closing-step', { code, step: 4 });
  log('정리 전 단계 넘기기 거절', !early.ok ? '통과' : '실패');
  await t.emitWithAck('closing', { code });
  await sleep(2000);
  const nPlayers = room.groups.reduce((n, g) => n + g.members.length, 0);
  log('정리 기본 단계 ③', room.closingStep === 3 ? '통과' : '실패 ' + room.closingStep);
  const posted = (room.reasons || []).filter((x) => x.post !== null && x.postReason).length;
  log('찬반 이유 보드', posted === nPlayers ? '통과' : '실패', `${posted}/${nPlayers}`, '바뀐 친구', (room.reasons || []).filter((x) => x.pre !== null && x.post !== null && x.pre !== x.post).length);
  const bad = await t.emitWithAck('closing-step', { code, step: 9 });
  log('잘못된 단계 거절', !bad.ok ? '통과' : '실패');
  await t.emitWithAck('closing-step', { code, step: 4 });
  await sleep(1500);
  const checked = room.pledges.filter((p) => p.checks && p.checks[0]).length;
  log('④ 원칙+검사', room.closingStep === 4 && room.pledges.length === nPlayers && checked === nPlayers ? '통과' : '실패', `${room.pledges.length}/${nPlayers}`);
  await t.emitWithAck('closing-step', { code, step: 5 });
  await sleep(1500);
  log('⑤ 자기 점검', room.selfCheck && room.selfCheck.done === nPlayers ? '통과' : '실패', JSON.stringify(room.selfCheck && room.selfCheck.counts));
  await t.emitWithAck('closing-step', { code, step: 1 });
  await sleep(500);
  log('① 되돌아가기', room.closingStep === 1 ? '통과' : '실패');
  log('근거 분류:', room.evidence.map((e) => e.label).join(','));
  log('점수:', room.groups.map((g) => g.members.map((m) => `${m.nick}=${m.score}`).join(' ')).join(' | '));
  log('사전/사후:', JSON.stringify(room.poll.pre), JSON.stringify(room.poll.post), '약속', room.pledges.length);
  log('AI 메시지 예:', room.groups[0].messages.filter((m) => m.isAI).map((m) => m.text).join(' / '));
  log('보정된 메시지 예:', room.groups[0].messages.filter((m) => m.original).map((m) => `${m.original} → ${m.text}`).slice(0, 3).join(' / '));
  if (!args.keep) {
    await t.emitWithAck('close-room', { code });
    log('방 삭제 완료');
  }
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
