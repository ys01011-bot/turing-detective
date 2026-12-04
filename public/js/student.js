// 학생 화면 (S1~S7). 서버가 보내 준 '내 몫의 상태'만 그린다.
(function () {
  const $ = (id) => document.getElementById(id);
  const { esc, avatar, chars } = TD;
  const socket = io({ transports: ['websocket', 'polling'] });

  let S = null; // 마지막 상태
  let stateAt = 0; // 상태를 받은 시각
  let session = null; // {code, playerId}
  let pickedGroup = null;
  let voteTarget = null;
  let lastScreen = '';
  let lastTurnKey = '';
  let ghost = { turnId: null, text: null, pos: 0 };
  let typingTimer = null;
  let lastTypingSent = 0;
  let sendingNow = false;
  let roleHideTimer = null;
  let capShownAt = 0; // 인증 결과 문구를 띄운 시각 (몇 초 뒤 누구에게나 같은 '기다려요' 화면으로)
  let capTimer = null;

  // ── 저장소 ───────────────────────────────────
  const store = {
    getSession() {
      try { return JSON.parse(sessionStorage.getItem('td') || 'null'); } catch (e) { return null; }
    },
    setSession(v) {
      try {
        sessionStorage.setItem('td', JSON.stringify(v));
        localStorage.setItem('td-last', JSON.stringify(v));
      } catch (e) {}
    },
    getLast() {
      try { return JSON.parse(localStorage.getItem('td-last') || 'null'); } catch (e) { return null; }
    },
    clear() {
      try { sessionStorage.removeItem('td'); localStorage.removeItem('td-last'); } catch (e) {}
    },
  };

  // ── 화면 전환 ─────────────────────────────────
  function show(id) {
    if (lastScreen === id) return;
    document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('hidden', s.id !== id));
    lastScreen = id;
    window.scrollTo(0, 0);
  }

  function showMsg(text, mood = 'surprise') {
    $('msgMascot').innerHTML = TD.turingi(mood, 130);
    $('msgText').textContent = text;
    show('s-msg');
  }

  // ── S1 입장 ───────────────────────────────────
  $('joinMascot').innerHTML = TD.turingi('basic', 120);
  const params = new URLSearchParams(location.search);
  if (params.get('code')) $('codeInput').value = params.get('code').replace(/\D/g, '').slice(0, 6);

  function offerResume() {
    const last = store.getLast();
    if (last && last.nick) {
      $('resumeNick').textContent = last.nick;
      $('resumeBox').classList.remove('hidden');
    }
  }
  $('resumeBtn').onclick = () => {
    const last = store.getLast();
    if (last) resume(last, true);
  };

  async function checkCode() {
    const code = $('codeInput').value.trim();
    if (!/^\d{6}$/.test(code)) return TD.toast('방 코드 6자리를 넣어 주세요.', true);
    try {
      const r = await fetch('/api/room/' + code).then((x) => x.json());
      if (!r.ok) return TD.toast(r.msg || '방을 찾을 수 없어요.', true);
      $('groupPick').innerHTML = r.groups
        .map((g) => `<button type="button" class="btn soft" data-g="${g.idx}" ${g.open ? '' : 'disabled'}>${g.idx + 1}모둠 <span class="small">(${g.count}명)</span></button>`)
        .join('');
      pickedGroup = r.groups.length === 1 ? 0 : null;
      $('groupPick').querySelectorAll('button').forEach((b) => {
        if (Number(b.dataset.g) === pickedGroup) b.classList.add('sel');
        b.onclick = () => {
          pickedGroup = Number(b.dataset.g);
          $('groupPick').querySelectorAll('button').forEach((x) => x.classList.toggle('sel', x === b));
        };
      });
      $('step1').classList.add('hidden');
      $('step2').classList.remove('hidden');
      $('nickInput').focus();
    } catch (e) {
      TD.toast('서버에 연결할 수 없어요.', true);
    }
  }
  $('codeBtn').onclick = checkCode;
  // QR(주소에 ?code=)로 들어오면 코드 확인을 건너뛰고 바로 모둠 고르기
  if (/^\d{6}$/.test($('codeInput').value) && !store.getSession()) checkCode();
  if (params.get('reset')) TD.toast('선생님이 처음부터 다시 시작했어요. 다시 입장해 주세요.');
  $('codeInput').onkeydown = (e) => { if (e.key === 'Enter') checkCode(); };

  function join() {
    const nick = $('nickInput').value.trim();
    if (chars(nick) < 2) return TD.toast('별명을 2자 이상 써 주세요.', true);
    if (pickedGroup === null) return TD.toast('모둠을 골라 주세요.', true);
    const code = $('codeInput').value.trim();
    socket.emit('join', { code, nick, groupIdx: pickedGroup }, (r) => {
      if (!r || !r.ok) return TD.toast((r && r.msg) || '입장하지 못했어요.', true);
      session = { code: r.code, playerId: r.playerId, nick };
      store.setSession(session);
    });
  }
  $('joinBtn').onclick = join;
  $('nickInput').onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing) join(); };

  function resume(sess, fromButton) {
    socket.emit('resume', sess, (r) => {
      if (r && r.ok) {
        session = sess;
        store.setSession(sess);
      } else {
        session = null;
        if (fromButton) TD.toast('이전 자리가 없어졌어요. 새로 입장해 주세요.', true);
        store.clear();
        $('resumeBox').classList.add('hidden');
        show('s-join');
      }
    });
  }

  socket.on('connect', () => {
    $('connBanner').classList.add('hidden');
    const sess = session || store.getSession();
    if (sess) resume(sess);
    else {
      offerResume();
      show('s-join');
    }
  });
  socket.on('disconnect', () => $('connBanner').classList.remove('hidden'));
  socket.on('kicked', () => {
    store.clear();
    session = null;
    showMsg('선생님이 자리를 정리했어요. 다시 입장해 주세요.', 'think');
  });
  // 선생님이 전체 초기화: 처음부터 다시 입장 (방 코드는 그대로라 바로 모둠 고르기로)
  socket.on('room-reset', ({ code } = {}) => {
    store.clear();
    session = null;
    location.replace('/?code=' + encodeURIComponent(code || '') + '&reset=1');
  });
  socket.on('room-closed', () => {
    store.clear();
    session = null;
    showMsg('수업이 끝났어요. 함께해 줘서 고마워요!', 'party');
  });

  // ── 소리 버튼 ─────────────────────────────────
  function paintSound() {
    $('soundBtn').textContent = TD.isMuted() ? '🔕 소리 끔' : '🔔 소리 켬';
  }
  $('soundBtn').onclick = () => {
    TD.toggleMute();
    paintSound();
  };
  paintSound();

  // ── 상태 수신 ─────────────────────────────────
  socket.on('state', (st) => {
    S = st;
    stateAt = Date.now();
    if (session) session.nick = st.me.nick;
    render();
  });

  function remaining() {
    if (!S || S.group.remainingMs === null || S.group.remainingMs === undefined) return null;
    if (S.group.paused) return S.group.remainingMs;
    return Math.max(0, S.group.remainingMs - (Date.now() - stateAt));
  }

  function render() {
    if (!S) return;
    const g = S.group;
    if (g.state === 'CLOSING' || S.room.phase === 'CLOSING') return renderClosing();
    ({ LOBBY: renderLobby, ROLE_REVEAL: renderRole, CAPTCHA: renderCaptcha, PLAYING: renderChat, DISCUSS: renderDiscuss, VOTING: renderVote, RESULT: renderResult }[g.state] || renderLobby)();
    $('pausedBanner').classList.toggle('hidden', !g.paused);
  }

  // ── S2 대기실 ─────────────────────────────────
  $('lobbyMascot').innerHTML = TD.turingi('basic', 90);
  function memberHtml(m) {
    return `<div class="member ${m.connected ? '' : 'off'}">${avatar(m.nick)}<span class="grow">${esc(m.nick)}${m.id === S.me.id ? ' (나)' : ''}</span>
      ${m.greeted ? '<span class="pill mint small">인사 ✔</span>' : '<span class="pill gray small">인사 쓰는 중</span>'}
      ${m.connected ? '' : '<span class="pill coral small">연결 끊김</span>'}</div>`;
  }
  function bubbleHtml(nick, text, cls = '') {
    return `<div class="bubble-row">${avatar(nick)}<div><div class="who">${esc(nick)}</div><div class="bubble ${cls}">${esc(text)}</div></div></div>`;
  }
  // onPick 이 있으면 고르기만 하고(사후: 이유와 함께 올림), 없으면 바로 보낸다(사전)
  function pollButtons(el, which, chosen, onPick) {
    el.innerHTML = S.room.poll.options
      .map((o, i) => `<button type="button" class="btn soft ${chosen === i ? 'sel' : ''}" data-i="${i}">${esc(o)}</button>`)
      .join('');
    el.querySelectorAll('button').forEach((b) => {
      b.onclick = () => {
        const i = Number(b.dataset.i);
        if (onPick) return onPick(i);
        socket.emit('poll', { which, choice: i }, () => TD.toast('골랐어요!'));
      };
    });
  }
  // 입력 중인 칸은 덮어쓰지 않고, 비어 있을 때만 저장된 글을 채워 준다 (고쳐 쓰기)
  function fillInput(el, saved) {
    if (document.activeElement === el) return;
    if (el.dataset.saved !== saved) {
      if (!el.value || el.value === el.dataset.saved) el.value = saved || '';
      el.dataset.saved = saved || '';
    }
  }
  function renderLobby() {
    show('s-lobby');
    const g = S.group;
    $('lobbyGroup').textContent = `${g.idx + 1}모둠`;
    $('lobbyCode').textContent = S.room.code;
    $('lobbyMe').textContent = `나: ${S.me.nick}`;
    $('greetLabel').textContent = S.room.greetingPrompt;
    $('memberList').innerHTML = g.members.map(memberHtml).join('');
    const gl = $('greetList');
    gl.innerHTML = g.greetings.length
      ? g.greetings.map((x) => bubbleHtml(x.nick, x.text, x.id === S.me.id ? 'me' : '')).join('')
      : '<p class="empty-chat">아직 인사가 없어요. 먼저 인사해 볼까요?</p>';
    gl.scrollTop = gl.scrollHeight;
    $('greetInput').maxLength = S.room.maxLen;
    $('greetBtn').textContent = S.me.greeting ? '고치기' : '올리기';
    $('pollQ').textContent = S.room.poll.question;
    pollButtons($('prePoll'), 'pre', S.me.prePoll);
    $('preReasonPrompt').textContent = S.room.preReasonPrompt || '왜 그렇게 생각했는지 한 줄로 써 볼까요? (안 써도 괜찮아요)';
    $('preReasonDone').classList.toggle('hidden', !S.me.preReason);
    $('preReasonText').textContent = S.me.preReason || '';
    $('preReasonBtn').textContent = S.me.preReason ? '이유 고치기' : '이유 올리기';
  }
  function sendPreReason() {
    if (S.me.prePoll === null || S.me.prePoll === undefined) return TD.toast('먼저 위에서 하나를 골라 주세요.', true);
    const reason = $('preReasonInput').value.trim();
    if (!reason) return TD.toast('이유를 한 줄 써 주세요. 안 써도 괜찮아요.', true);
    socket.emit('poll', { which: 'pre', choice: S.me.prePoll, reason }, (r) => {
      if (!r || !r.ok) return TD.toast((r && r.msg) || '다시 써 주세요.', true);
      $('preReasonInput').value = '';
      TD.toast('이유를 올렸어요!');
    });
  }
  $('preReasonBtn').onclick = sendPreReason;
  $('preReasonInput').onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing) sendPreReason(); };
  function sendGreeting() {
    const text = $('greetInput').value.trim();
    if (!text) return TD.toast('한 줄 인사를 써 주세요.', true);
    $('greetBtn').disabled = true;
    socket.emit('greeting', { text }, (r) => {
      $('greetBtn').disabled = false;
      if (!r || !r.ok) return TD.toast((r && r.msg) || '다시 써 주세요.', true);
      $('greetInput').value = '';
    });
  }
  $('greetBtn').onclick = sendGreeting;
  $('greetInput').onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing) sendGreeting(); };

  // ── S3 역할 확인 ──────────────────────────────
  $('roleFrontArt').innerHTML = TD.turingi('think', 120);
  function renderRole() {
    const first = lastScreen !== 's-role';
    show('s-role');
    $('roleGame').textContent = S.group.game;
    if (first) $('roleCard').classList.remove('open');
    // 터치 지정: 화면은 누구에게나 똑같이 '엎드리기' 안내만 보인다(역할 카드 없음)
    const touch = S.room.mafiaPick === 'touch';
    $('touchPanel').classList.toggle('hidden', !touch);
    $('roleTitle').textContent = touch ? '엎드려요' : '내 역할은?';
    ['roleHint', 'roleWrap'].forEach((id) => $(id).classList.toggle('hidden', touch));
    $('ackBtn').classList.toggle('hidden', touch || S.me.acked);
    $('ackWait').classList.toggle('hidden', touch || !S.me.acked);
  }
  $('roleCard').onclick = () => {
    if (!S || !S.me.role) return;
    const back = $('roleCard').querySelector('.flip-back');
    back.className = 'flip-back ' + S.me.role;
    $('roleArt').innerHTML = TD.roleArt(S.me.role, 140);
    $('roleText').textContent = S.me.roleText;
    $('roleCard').classList.add('open');
    clearTimeout(roleHideTimer);
    roleHideTimer = setTimeout(() => {
      $('roleCard').classList.remove('open');
      // 뒤집힌 뒤에는 내용을 지워 둔다 (옆에서 보지 못하게)
      setTimeout(() => {
        $('roleArt').innerHTML = '';
        $('roleText').textContent = '';
      }, 600);
    }, 3000);
  };
  $('ackBtn').onclick = () => socket.emit('ack-role');

  // ── S3-2 사람 인증 ('당신은 AI 로봇입니까?') ─────────
  function renderCaptcha() {
    const first = lastScreen !== 's-captcha';
    show('s-captcha');
    const st = S.me.captcha;
    if (st !== 'ok') capShownAt = 0; // 교사가 마피아를 바꾸면 다시 답하게 된다
    const ok = st === 'ok';
    if (ok && !capShownAt && first) capShownAt = -1; // 새로 고침한 경우: 결과 문구 없이 바로 기다리기
    if (ok && !capShownAt) capShownAt = Date.now();
    const reveal = ok && capShownAt > 0 && Date.now() - capShownAt < 3500;
    $('capAsk').classList.toggle('hidden', ok);
    $('capRetry').classList.toggle('hidden', st !== 'retry');
    $('capDone').classList.toggle('hidden', !reveal);
    $('capWait').classList.toggle('hidden', !ok || reveal);
    $('capDoneText').textContent = S.me.role === 'mafia' ? '🤖 당신은 이번 판의 AI 로봇입니다. 내 차례에 아무 키나 누르세요.' : '🙂 당신은 사람입니다. 친구들 사이에 숨은 AI를 찾아보세요.';
    if (reveal) {
      clearTimeout(capTimer);
      capTimer = setTimeout(() => S && S.group.state === 'CAPTCHA' && renderCaptcha(), 3600 - (Date.now() - capShownAt));
    }
  }
  function answerCaptcha(yes) {
    $('capYes').disabled = $('capNo').disabled = true;
    socket.emit('captcha', { yes }, () => {
      $('capYes').disabled = $('capNo').disabled = false;
    });
  }
  $('capYes').onclick = () => answerCaptcha(true);
  $('capNo').onclick = () => answerCaptcha(false);

  // ── S4 채팅 ───────────────────────────────────
  const input = $('msgInput');
  function isMyTurn() {
    return S && S.group.state === 'PLAYING' && S.group.turn && S.group.turn.playerId === S.me.id;
  }
  function amMafia() {
    return S && S.me.role === 'mafia';
  }

  function renderChat() {
    show('s-chat');
    const g = S.group;
    $('chatRound').textContent = `${g.game}판 · ${g.round}바퀴`;
    $('chatTurnNo').textContent = g.turn ? `${g.turn.idx + 1} / ${g.turn.of} 번째 차례` : '';
    $('chatQuestion').textContent = g.question || '';
    $('chatGuide').textContent = g.guide || '';
    $('chatGuide').classList.toggle('hidden', !g.guide);
    $('noticeText').textContent = S.room.notice;
    renderMessages($('chatList'), g.messages);

    const mine = isMyTurn();
    const turnKey = g.turn ? `${g.game}-${g.round}-${g.turn.idx}-${g.turn.playerId}` : '';
    if (turnKey !== lastTurnKey) {
      // 새 차례
      lastTurnKey = turnKey;
      sendingNow = false;
      input.value = '';
      if (mine) {
        TD.beep('turn');
        if (!amMafia() && S.draft) input.value = S.draft;
        setTimeout(() => input.focus(), 50);
      }
    }
    // 마피아 고스트 문장 (내 차례일 때만 서버가 보내 줌)
    if (S.ghost) {
      if (ghost.turnId !== S.ghost.turnId || ghost.text !== S.ghost.text) {
        ghost = { turnId: S.ghost.turnId, text: S.ghost.text, pos: Math.max(ghost.turnId === S.ghost.turnId && ghost.text === S.ghost.text ? ghost.pos : 0, S.ghost.pos || 0) };
        if (ghost.text) ghost.pos = Math.min(ghost.pos, chars(ghost.text));
        input.value = ghost.text ? [...ghost.text].slice(0, ghost.pos).join('') : '';
      }
    } else if (ghost.turnId) {
      ghost = { turnId: null, text: null, pos: 0 };
    }
    const sending = sendingNow || (g.turn && g.turn.sending && mine);
    $('inputBox').classList.toggle('myturn', mine && !sending);
    input.disabled = !mine || sending || g.paused;
    input.maxLength = S.room.maxLen;
    input.placeholder = mine ? '여기에 써요. 다 쓰면 전송!' : g.turn ? `${g.turn.nick}의 차례예요` : '';
    $('turnLabel').textContent = mine ? (sending ? '보내는 중…' : '✨ 내 차례예요!') : g.turn ? `${g.turn.nick}의 차례` : '';
    updateSendState();
  }

  function renderMessages(el, msgs, aiIds) {
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
    const key = msgs.map((m) => m.id).join(',') + '|' + (aiIds || []).join(',');
    if (el.dataset.key === key) return;
    el.dataset.key = key;
    if (!msgs.length) {
      el.innerHTML = `<div class="empty-chat">${TD.turingi('think', 80)}<p>첫 번째 친구가 쓰는 중이에요</p></div>`;
      return;
    }
    let lastRound = null;
    el.innerHTML = msgs
      .map((m) => {
        let head = '';
        if (m.round !== lastRound) {
          head = `<div class="center"><span class="pill gray small">${m.round}바퀴</span></div>`;
          lastRound = m.round;
        }
        const cls = [m.pass ? 'pass' : '', S && m.playerId === S.me.id ? 'me' : '', aiIds && aiIds.includes(m.id) ? 'ai-reveal' : ''].join(' ');
        return head + bubbleHtml(m.nick, m.text, cls);
      })
      .join('');
    if (atBottom || true) el.scrollTop = el.scrollHeight;
  }

  function updateSendState() {
    const mine = isMyTurn();
    let ready = false;
    if (amMafia()) {
      ready = mine && !!ghost.text && ghost.pos >= chars(ghost.text);
      $('charCount').textContent = `${chars(input.value)} / ${S.room.maxLen}자`;
    } else {
      ready = mine && input.value.trim().length > 0;
      $('charCount').textContent = `${chars(input.value)} / ${S.room.maxLen}자`;
    }
    $('sendBtn').disabled = !ready || sendingNow || (S.group.turn && S.group.turn.sending) || S.group.paused;
    $('inputHint').textContent = mine ? 'Enter 키로도 보낼 수 있어요' : '';
  }

  function emitTyping(extra) {
    const now = Date.now();
    if (now - lastTypingSent < 350 && !extra.force) {
      clearTimeout(typingTimer);
      typingTimer = setTimeout(() => emitTyping({ ...extra, force: true }), 360);
      return;
    }
    lastTypingSent = now;
    const data = amMafia() ? { pos: ghost.pos } : { draft: input.value };
    socket.emit('typing', data);
  }

  // 마피아: 아무 키나 누르면 AI 문장이 1~2글자씩 나타난다
  function ghostStep() {
    if (!ghost.text) {
      emitTyping({}); // 문장 준비 전: 아무것도 안 나오지만 '입력 중…'은 똑같이
      return;
    }
    const total = chars(ghost.text);
    if (ghost.pos < total) {
      ghost.pos = Math.min(total, ghost.pos + 1 + (Math.random() < 0.5 ? 1 : 0));
      input.value = [...ghost.text].slice(0, ghost.pos).join('');
    }
    emitTyping({});
    updateSendState();
  }

  input.addEventListener('keydown', (e) => {
    if (!isMyTurn()) return;
    if (amMafia()) {
      if (e.key === 'Tab') return;
      if (e.key === 'Enter' && ghost.text && ghost.pos >= chars(ghost.text)) {
        e.preventDefault();
        return doSend();
      }
      if (e.key === 'Unidentified' || e.keyCode === 229) return; // 모바일 가상 키보드는 beforeinput 에서
      e.preventDefault();
      if (e.repeat && Math.random() < 0.5) return;
      ghostStep();
      return;
    }
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      doSend();
    }
  });
  input.addEventListener('beforeinput', (e) => {
    if (!isMyTurn() || !amMafia()) return;
    e.preventDefault();
    ghostStep();
  });
  input.addEventListener('paste', (e) => amMafia() && e.preventDefault());
  input.addEventListener('drop', (e) => e.preventDefault());
  input.addEventListener('input', () => {
    if (amMafia()) {
      // 어떤 경로로든 바뀌면 AI 문장 상태로 되돌린다
      input.value = ghost.text ? [...ghost.text].slice(0, ghost.pos).join('') : '';
    } else if (isMyTurn()) {
      emitTyping({});
    }
    updateSendState();
  });
  $('sendBtn').onclick = doSend;

  function doSend() {
    if (!isMyTurn() || sendingNow) return;
    if (amMafia()) {
      if (!ghost.text || ghost.pos < chars(ghost.text)) return;
    } else if (!input.value.trim()) return;
    sendingNow = true;
    input.disabled = true;
    $('sendBtn').disabled = true;
    $('turnLabel').textContent = '보내는 중…';
    socket.emit('send', { text: amMafia() ? '' : input.value }, (r) => {
      if (!r || !r.ok) {
        sendingNow = false;
        if (r && r.msg) TD.toast(r.msg, true);
        if (S) renderChat();
        input.focus();
      }
    });
  }

  // '○○ 입력 중…' (키 입력 신호 기준 — 사람·마피아 똑같이)
  let typingHide = null;
  socket.on('typing', ({ playerId, nick }) => {
    if (!S || playerId === S.me.id) return;
    $('typingLine').innerHTML = `${esc(nick)} 입력 중<span class="typing-dots"><span>.</span><span>.</span><span>.</span></span>`;
    clearTimeout(typingHide);
    typingHide = setTimeout(() => ($('typingLine').innerHTML = '&nbsp;'), 2200);
  });

  // ── S5 투표 ───────────────────────────────────
  $('voteMascot').innerHTML = TD.turingi('think', 100);
  // ── 의견 나누기(채팅이 끝난 뒤, 투표 전) ─────────────
  function renderDiscuss() {
    show('s-discuss');
    $('discussMafia').classList.toggle('hidden', S.me.role !== 'mafia');
    $('discussNext').textContent =
      S.room.voteMode !== 'app'
        ? '이야기가 끝나면 선생님 신호에 맞춰 AI라고 생각하는 친구를 모두 함께 손가락으로 가리켜요. 결과는 선생님이 체크해요.'
        : S.room.discussSec > 0
          ? '시간이 끝나면 AI라고 생각하는 친구 한 명을 지목해 투표해요.'
          : '선생님이 투표를 시작하면 AI라고 생각하는 친구 한 명을 지목해요.';
    renderMessages($('discussReview'), S.group.messages);
  }

  function renderVote() {
    const first = lastScreen !== 's-vote';
    show('s-vote');
    const v = S.group.vote;
    if (first) {
      voteTarget = null;
      $('reasonInput').value = '';
    }
    $('voteForm').classList.toggle('hidden', v.done);
    $('voteWait').classList.toggle('hidden', !v.done);
    $('voteProgress').textContent = `${v.count} / ${v.total}명 투표 완료`;
    const others = S.group.members.filter((m) => m.id !== S.me.id);
    const key = others.map((m) => m.id).join(',') + voteTarget;
    if ($('voteCards').dataset.key !== key) {
      $('voteCards').dataset.key = key;
      $('voteCards').innerHTML = others
        .map((m) => `<button type="button" class="vote-card ${voteTarget === m.id ? 'sel' : ''}" data-id="${m.id}">${avatar(m.nick)}<span>${esc(m.nick)}</span></button>`)
        .join('');
      $('voteCards').querySelectorAll('.vote-card').forEach((b) => {
        b.onclick = () => {
          voteTarget = b.dataset.id;
          renderVote();
        };
      });
    }
    renderMessages($('voteReview'), S.group.messages);
  }
  $('voteBtn').onclick = () => {
    if (!voteTarget) return TD.toast('AI 같은 친구를 한 명 골라 주세요.', true);
    const reason = $('reasonInput').value.trim();
    if (chars(reason.replace(/\s/g, '')) < 5) return TD.toast('근거를 5자 이상 써 주세요.', true);
    $('voteBtn').disabled = true;
    socket.emit('vote', { targetId: voteTarget, reason }, (r) => {
      $('voteBtn').disabled = false;
      if (!r || !r.ok) TD.toast((r && r.msg) || '투표하지 못했어요.', true);
    });
  };

  // ── S6 결과 ───────────────────────────────────
  function renderResult() {
    const r = S.group.result;
    if (!r) return;
    const first = lastScreen !== 's-result';
    show('s-result');
    $('revealArt').innerHTML = TD.turingi(r.caught ? 'surprise' : 'wink', 130);
    $('revealNick').textContent = r.mafiaNick + (r.mafiaId === S.me.id ? ' (나!)' : '');
    $('revealVerdict').textContent = r.caught ? '🎉 검거 성공! 모둠이 AI를 찾아냈어요' : '🤫 검거 실패! AI가 끝까지 숨었어요';
    $('revealVerdict').className = 'title verdict ' + (r.caught ? 'ok' : 'no');
    $('myDelta').textContent = (r.myDelta >= 0 ? '+' : '') + r.myDelta;
    $('myScore').textContent = S.me.score;
    $('lookalike').innerHTML = r.lookalike ? `<span class="badge">🤖 로봇 닮은꼴: ${esc(r.lookalike)}</span><p class="muted small">사람인데 ${r.byTeacher ? 'AI로 지목받았어요' : '표를 가장 많이 받았어요'}. 왜 AI처럼 보였을까?</p>` : '';
    $('tally').previousElementSibling.textContent = r.byTeacher ? '👉 지목 결과' : '🗳 득표 결과';
    $('voteReasons').previousElementSibling.textContent = r.byTeacher ? '💬 모둠이 말한 근거' : '💬 친구들의 근거';
    const max = Math.max(1, ...r.tally.map((t) => t.count));
    $('tally').innerHTML = r.tally
      .map((t) => `<div class="tally-row"><span class="name">${esc(t.nick)}${t.id === r.mafiaId ? ' 🤖' : ''}</span><div class="tally-bar ${t.id === r.mafiaId ? 'mafia' : ''}" style="width:${(t.count / max) * 70}%"></div><b>${t.count}표</b></div>`)
      .join('');
    const aiMsgs = S.group.messages.filter((m) => r.aiMessageIds.includes(m.id));
    $('aiMsgs').innerHTML = aiMsgs.length ? aiMsgs.map((m) => bubbleHtml(m.nick, `${m.round}바퀴: ${m.text}`, 'ai-reveal')).join('') : '<p class="muted">이번 판에는 AI 메시지가 없었어요 (모두 패스).</p>';
    if (r.byTeacher) {
      $('tally').innerHTML = r.pointedNick
        ? `<p class="title">모둠이 지목한 친구: <b>${esc(r.pointedNick)}</b>${r.pointedId === r.mafiaId ? ' 🤖 ✔' : ''}</p>`
        : '<p class="muted">이번 판은 한 명으로 모이지 않았어요 (지목 없음·동점).</p>';
    }
    $('voteReasons').innerHTML = r.byTeacher
      ? r.reasonNote
        ? `<div class="reason ${r.caught ? 'hit' : ''}"><span>${esc(r.reasonNote)}</span></div>`
        : '<p class="muted">근거는 모둠에서 얼굴을 보며 말로 나눴어요.</p>'
      : r.votes
      .map((v) =>
        v.abstain
          ? `<div class="reason"><b>${esc(v.voterNick)}</b> <span class="muted">기권</span></div>`
          : `<div class="reason ${v.targetId === r.mafiaId ? 'hit' : ''}"><b>${esc(v.voterNick)}</b> → <b>${esc(v.targetNick)}</b>${v.targetId === r.mafiaId ? ' ✔' : ''}<br/><span>${esc(v.reason)}</span></div>`
      )
      .join('');
    $('groupScores').innerHTML = r.scores
      .map((x, i) => `<div class="score-row"><span class="rank">${i + 1}</span>${avatar(x.nick)}<span class="grow">${esc(x.nick)}${x.id === S.me.id ? ' (나)' : ''}</span><b>${x.score}점</b></div>`)
      .join('');
    $('nextHint').textContent = r.isLast ? '모든 판이 끝났어요! 선생님 화면을 봐 주세요.' : '선생님이 다음 판을 시작할 때까지 기다려요.';
    if (first) {
      TD.beep('result');
      TD.confetti(r.caught ? 90 : 40);
      $('revealCard').classList.remove('pop');
      void $('revealCard').offsetWidth;
      $('revealCard').classList.add('pop');
    }
  }

  // ── S7 정리 ───────────────────────────────────
  // 교사가 넘기는 단계(①~⑤)에 따라 그 단계의 입력만 보인다.
  // ①② 대기, ③ 사후 입장+이유(기본), ④ 원칙+검사 3개, ⑤ 자기 점검
  $('closeMascot').innerHTML = TD.turingi('party', 110);
  let postSel = null; // 사후 입장: 고른 것 (이유와 함께 '올리기'로 보냄)
  function renderClosing() {
    show('s-closing');
    const step = S.room.closingStep || 3;
    const names = S.room.closingStepNames || [];
    $('closeStepPill').textContent = names[step - 1] || '';
    const postDone = S.me.postPoll !== null && S.me.postPoll !== undefined && !!S.me.postReason;
    // 사후 입장을 아직 안 냈으면 ④⑤에서도 함께 보여 준다 (빠뜨리지 않게)
    const showPoll = step === 3 || (step >= 4 && !postDone);
    $('closeWait').classList.toggle('hidden', step >= 3);
    $('closeWaitText').textContent = S.room.closingWaitText || '선생님 화면을 함께 봐요';
    $('closePoll').classList.toggle('hidden', !showPoll);
    $('closePledge').classList.toggle('hidden', step !== 4);
    $('closeSelf').classList.toggle('hidden', step !== 5);

    // ③ 사후 입장 + 이유
    if (postSel === null && S.me.postPoll !== null && S.me.postPoll !== undefined) postSel = S.me.postPoll;
    $('pollQ2').textContent = S.room.poll.question;
    pollButtons($('postPoll'), 'post', postSel, (i) => {
      postSel = i;
      renderClosing();
      if (!$('postReasonInput').value.trim()) $('postReasonInput').focus();
    });
    $('postReasonPrompt').textContent = S.room.postReasonPrompt || '왜 그렇게 생각했나요? 이유를 한 줄로 써 주세요.';
    fillInput($('postReasonInput'), S.me.postReason || '');
    $('postDone').classList.toggle('hidden', !postDone);
    $('postDoneChoice').textContent = postDone ? S.room.poll.options[S.me.postPoll] : '';
    $('postDoneReason').textContent = S.me.postReason || '';
    $('postBtn').textContent = postDone ? '고쳐서 올리기' : '올리기';

    // ④ 원칙 + 검사 3개
    $('pledgePrompt').textContent = S.room.pledgePrompt;
    $('pledgeExample').textContent = S.room.pledgeExample;
    fillInput($('pledgeInput'), S.me.pledge || '');
    $('pledgeDone').classList.toggle('hidden', !S.me.pledge);
    $('pledgeText').textContent = S.me.pledge;
    $('pledgeBtn').textContent = S.me.pledge ? '고쳐서 올리기' : '올리기';
    const checks = S.me.pledgeChecks || [false, false, false];
    $('pledgeChecks').innerHTML =
      '<p class="small"><b>내 원칙을 점검해 봐요.</b> 괜찮으면 체크하고, 아니면 고쳐 써요.</p>' +
      (S.room.pledgeChecks || [])
        .map((c, i) => `<label class="pcheck ${checks[i] ? 'on' : ''}"><input type="checkbox" data-i="${i}" ${checks[i] ? 'checked' : ''}/> <b>${esc(c.icon)} ${esc(c.name)}</b><span class="small">${esc(c.q)}</span></label>`)
        .join('');
    $('pledgeChecks').querySelectorAll('input').forEach((box) => {
      box.onchange = () => {
        const next = [...checks];
        next[Number(box.dataset.i)] = box.checked;
        socket.emit('pledge-checks', { checks: next });
      };
    });

    // ⑤ 자기 점검
    const SC = S.room.selfCheck || { questions: [], faces: [], faceNames: [] };
    const mine = S.me.selfCheck || [];
    const fn = SC.faceNames || [];
    $('selfCheckList').innerHTML = SC.questions
      .map((q, qi) => `<div class="sc-q"><p>${qi + 1}. ${esc(q)}</p><div class="sc-faces">${SC.faces
        .map((f, v) => `<button type="button" class="btn soft ${mine[qi] === v ? 'sel' : ''}" data-q="${qi}" data-v="${v}"><span class="face">${f}</span><span class="small">${esc(fn[v] || '')}</span></button>`)
        .join('')}</div></div>`)
      .join('');
    $('selfCheckList').querySelectorAll('button').forEach((b) => {
      b.onclick = () => socket.emit('self-check', { q: Number(b.dataset.q), v: Number(b.dataset.v) });
    });
    $('finalScore').textContent = S.me.score;
  }
  function sendPost() {
    if (postSel === null) return TD.toast('먼저 하나를 골라 주세요.', true);
    const reason = $('postReasonInput').value.trim();
    if (reason.length < 2) return TD.toast('왜 그렇게 생각했는지 이유를 한 줄 써 주세요.', true);
    $('postBtn').disabled = true;
    socket.emit('poll', { which: 'post', choice: postSel, reason }, (r) => {
      $('postBtn').disabled = false;
      if (!r || !r.ok) return TD.toast((r && r.msg) || '다시 써 주세요.', true);
      $('postReasonInput').dataset.saved = reason;
      TD.toast('생각을 올렸어요!');
    });
  }
  $('postBtn').onclick = sendPost;
  $('postReasonInput').onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing) sendPost(); };
  function sendPledge() {
    const text = $('pledgeInput').value.trim();
    if (!text) return TD.toast('원칙을 한 줄 써 주세요.', true);
    socket.emit('pledge', { text }, (r) => {
      if (!r || !r.ok) return TD.toast((r && r.msg) || '다시 써 주세요.', true);
      $('pledgeInput').dataset.saved = text;
      TD.toast('원칙을 올렸어요!');
    });
  }
  $('pledgeBtn').onclick = sendPledge;
  $('pledgeInput').onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing) sendPledge(); };

  // ── 타이머 ────────────────────────────────────
  setInterval(() => {
    if (!S) return;
    const rem = remaining();
    if (lastScreen === 's-chat') paintTimer($('chatTimer'), rem, S.room.turnSec * 1000);
    if (lastScreen === 's-vote') paintTimer($('voteTimer'), rem, S.room.voteSec * 1000);
    if (lastScreen === 's-discuss') paintTimer($('discussTimer'), rem, (S.room.discussSec || 60) * 1000);
  }, 250);
  function paintTimer(el, rem, total) {
    if (rem === null) {
      el.innerHTML = '';
      return;
    }
    el.innerHTML = TD.timerRing(rem, total);
    el.classList.toggle('hurry', rem <= 5000 && rem > 0 && !S.group.paused);
  }

  // 첫 연결 전 기본 화면
  show('s-join');
})();
