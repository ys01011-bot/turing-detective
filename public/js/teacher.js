// 교사 화면 (T0~T7). 서버가 보내는 room-state(마피아 포함 전체 상태)를 그린다.
(function () {
  const $ = (id) => document.getElementById(id);
  const { esc, avatar } = TD;
  const socket = io({ transports: ['websocket', 'polling'] });

  let R = null; // room-state
  let stateAt = 0;
  let tab = 't1';
  let authed = false;
  let defaults = null;
  let showForm = false;
  let boardMode = 'sorted'; // sorted | all
  let boardGame = 0; // 0 = 전체
  let dragging = false;
  let addresses = [];

  const STATE_LABEL = {
    LOBBY: ['대기실', 'gray'],
    ROLE_REVEAL: ['역할 확인', 'lemon'],
    CAPTCHA: ['사람 인증', 'sky'],
    PLAYING: ['대화 중', 'mint'],
    DISCUSS: ['의견 나누기', 'sky'],
    VOTING: ['투표 중', 'lilac'],
    RESULT: ['결과', 'apricot'],
    CLOSING: ['정리', 'sky'],
  };
  // 근거 보드 칸 = AI의 의도적 허점(지도서의 AI 한계, content/flaws.json) + 겉모습·기타
  const LABELS = [
    ['experience', '겪은 일', '🧭'],
    ['emotion', '마음', '💗'],
    ['agree', '맞춰 주기', '🪞'],
    ['pattern', '정해진 답', '📋'],
    ['surface', '겉모습·기타', '🔤'],
    ['unclassified', '미분류', '❔'],
  ];
  const flawName = (k) => {
    const f = (R && R.flawInfo && R.flawInfo[k]) || null;
    if (f) return `${f.icon} ${f.name}`;
    const l = LABELS.find(([x]) => x === k);
    return l ? `${l[2]} ${l[1]}` : k;
  };
  const flawPlanText = (fl) => (fl ? `${flawName(fl.id)} · ${fl.laps.join('·')}바퀴` : '없음');

  // 출제 근거(교사용, 결과 화면): 이번 판 AI 문장마다 허점을 남긴 바퀴인지, 어디가 허점인지, 사람이라면 어땠을지
  const markQuote = (text, q) => {
    const i = q ? text.indexOf(q) : -1;
    return i < 0 ? esc(text) : `${esc(text.slice(0, i))}<mark>${esc(q)}</mark>${esc(text.slice(i + q.length))}`;
  };
  function evidenceBox(g) {
    const ai = g.messages.filter((m) => m.game === g.game && m.isAI && !m.pass);
    if (!ai.length) return '';
    const fi = (g.flaw && R.flawInfo && R.flawInfo[g.flaw.id]) || null;
    const lv = (R.settings.levels || [])[g.game - 1] || 'Lv2';
    const look = fi ? (lv === 'Lv1' && fi.lookLv1) || fi.look : '';
    const human = fi ? (lv === 'Lv1' && fi.humanLv1) || fi.human : '';
    const rows = ai
      .map((m) => {
        const tag = m.source === 'backup' ? '<span class="pill gray small">백업 문장 · 허점 없음</span>' : m.flaw ? '<span class="pill apricot small">허점 남긴 바퀴</span>' : '<span class="pill gray small">허점 없이 자연스럽게</span>';
        const ev = m.flaw && m.source !== 'backup';
        const why = ev ? (m.evidence && m.evidence.why ? esc(m.evidence.why) : fi ? `${esc(look)} <span class="muted">(구절 분석 중이거나 만들지 못해 기본 설명으로 보여요)</span>` : '') : '';
        return `<li><div><b>${m.round}바퀴</b> ${tag}</div>
          <div class="ev-text">“${ev && m.evidence ? markQuote(m.text, m.evidence.quote) : esc(m.text)}”</div>
          ${why ? `<div class="small">👉 ${why}</div>` : ''}</li>`;
      })
      .join('');
    return `<div class="evidence stack">
      <div><b>🔎 출제 근거</b> <span class="muted small">(교사에게만 보여요 · 결과 공개 뒤 설명용)</span></div>
      ${fi ? `<div class="small">허점: <b>${esc(fi.icon)} ${esc(fi.name)}</b> · ${esc(lv)} · ${esc(g.flaw.laps.join('·'))}바퀴에 남김</div>
      <div class="small">무엇을 보면 되나: ${esc(look)}</div>
      ${human ? `<div class="small">사람이라면: ${esc(human)}</div>` : ''}
      <div class="small muted">근거 자료: ${esc(fi.source)}</div>
      <div class="small">학생에게 물어볼 말: <b>${esc(fi.question)}</b></div>` : '<div class="small muted">이번 판은 허점을 정하지 않았어요(연습용 AI이거나 설정 없음).</div>'}
      <ol class="ev-list">${rows}</ol>
    </div>`;
  }


  const ss = {
    get(k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { v === null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, v); } catch (e) {} },
  };
  const ack = (ev, data) => new Promise((res) => socket.emit(ev, data, (r) => res(r || { ok: false })));
  const act = async (ev, data = {}, okMsg) => {
    const r = await ack(ev, { code: R && R.code, ...data });
    if (!r.ok) TD.toast(r.msg || '실행하지 못했어요.', true);
    else if (okMsg) TD.toast(okMsg);
    return r;
  };

  // ── T0 로그인 ─────────────────────────────────
  $('loginMascot').innerHTML = TD.turingi('basic', 110);
  $('headMascot').innerHTML = TD.turingi('basic', 40);
  async function login(pin, silent) {
    const r = await ack('teacher-auth', { pin });
    if (!r.ok) {
      if (!silent) TD.toast(r.msg || 'PIN이 맞지 않아요.', true);
      ss.set('td-pin', null);
      return;
    }
    authed = true;
    defaults = r.defaults;
    $('aiBadge').textContent = 'AI: ' + (r.provider === 'mock' ? '가짜(시험용)' : r.provider);
    ss.set('td-pin', pin);
    $('login').classList.add('hidden');
    $('main').classList.remove('hidden');
    const code = ss.get('td-room');
    if (code) {
      const w = await ack('watch-room', { code });
      if (!w.ok) ss.set('td-room', null);
    }
    if (!R) renderT1();
    // 놀이 방법 문서에 다녀오거나 다시 연결되면 보던 탭으로 돌아온다
    setTab(R ? ss.get('td-tab') || 't2' : 't1');
  }
  $('pinBtn').onclick = () => login($('pinInput').value.trim());
  $('pinInput').onkeydown = (e) => { if (e.key === 'Enter') login($('pinInput').value.trim()); };
  socket.on('connect', () => {
    const pin = ss.get('td-pin');
    if (pin) login(pin, true);
  });
  fetch('/api/addresses').then((r) => r.json()).then((a) => (addresses = a)).catch(() => {});

  // ── 탭 ───────────────────────────────────────
  function setTab(t) {
    tab = t;
    ss.set('td-tab', t);
    document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
    document.querySelectorAll('.tab').forEach((s) => s.classList.toggle('hidden', s.id !== t));
    if (t === 't1') renderT1();
    else render();
  }
  document.querySelectorAll('#tabs button').forEach((b) => (b.onclick = () => setTab(b.dataset.tab)));

  socket.on('room-state', (st) => {
    const first = !R || R.code !== st.code;
    R = st;
    stateAt = Date.now();
    ss.set('td-room', st.code);
    $('headCode').innerHTML = `방 코드 <b>${st.code}</b>`;
    $('qrBtn').classList.remove('hidden');
    paintQr();
    if (first && tab === 't1') renderT1();
    render();
  });
  socket.on('room-closed', () => {
    R = null;
    ss.set('td-room', null);
    $('headCode').innerHTML = '';
    $('qrBtn').classList.add('hidden');
    $('qrScreen').classList.add('hidden');
    showForm = false;
    TD.toast('방을 닫고 기록을 지웠어요.');
    setTab('t1');
  });

  function render() {
    if (!R) {
      document.querySelectorAll('#tabs button').forEach((b) => (b.disabled = b.dataset.tab !== 't1'));
      return;
    }
    document.querySelectorAll('#tabs button').forEach((b) => (b.disabled = false));
    renderAlerts();
    if (tab === 't2') renderT2();
    if (tab === 't3') renderT3();
    if (tab === 't4') renderT4();
    if (tab === 't5' && !dragging) renderT5();
    if (tab === 't6') renderT6();
    if (tab === 't7') renderT7();
  }

  function renderAlerts() {
    $('alertBar').innerHTML = R.alerts
      .slice(-4)
      .map((a) => `<div class="alert">⚠️ ${a.groupIdx + 1}모둠 · ${esc(a.text)} <span class="grow"></span><button class="btn soft small" data-dismiss="${a.id}">닫기</button></div>`)
      .join('');
    $('alertBar').querySelectorAll('[data-dismiss]').forEach((b) => (b.onclick = () => act('dismiss-alert', { id: b.dataset.dismiss })));
  }

  const remain = (g) => (g.remainingMs === null || g.remainingMs === undefined ? null : g.paused ? g.remainingMs : Math.max(0, g.remainingMs - (Date.now() - stateAt)));
  const statePill = (g) => {
    const [t, c] = STATE_LABEL[g.state] || [g.state, 'gray'];
    return `<span class="pill ${c} state-pill">${t}${g.game ? ` · ${g.game}판` : ''}${g.state === 'PLAYING' ? ` ${g.round}바퀴` : ''}${g.paused ? ' · ⏸ 멈춤' : ''}</span>`;
  };

  // ── 입장 QR 화면 · 전체 초기화 ─────────────────
  // 이 PC(localhost)에서 열었으면 같은 와이파이 크롬북이 들어올 수 있는 주소를 쓴다
  function lanUrls() {
    return /localhost|127\.0\.0\.1/.test(location.hostname) && addresses.length ? addresses.map((a) => `${a}/?code=${R.code}`) : [];
  }
  function entryUrl() {
    return lanUrls()[0] || `${location.origin}/?code=${R.code}`;
  }
  let qrFor = null;
  function paintQr() {
    if (!R || $('qrScreen').classList.contains('hidden')) return;
    const u = entryUrl();
    if (qrFor !== u) {
      $('qrBigImg').src = '/api/qr?text=' + encodeURIComponent(u);
      qrFor = u;
    }
    $('qrCode').textContent = R.code;
    $('qrUrl').textContent = u;
    $('qrGroups').innerHTML = R.groups.map((g) => `<span class="pill ${g.state === 'LOBBY' ? 'mint' : 'gray'}">${g.idx + 1}모둠 ${g.members.length}명</span>`).join('');
  }
  function openQr() {
    if (!R) return;
    $('qrScreen').classList.remove('hidden');
    paintQr();
  }
  $('qrBtn').onclick = openQr;
  $('qrClose').onclick = () => $('qrScreen').classList.add('hidden');
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') $('qrScreen').classList.add('hidden');
  });
  async function resetRoom() {
    if (!R) return;
    if (!confirm(`방 ${R.code}을(를) 처음 상태로 되돌릴까요?\n\n학생·대화·점수·근거가 모두 지워지고, 학생들은 입장 화면으로 돌아가 다시 들어와야 해요. (방 코드·설정은 그대로)`)) return;
    const r = await act('reset-room', {}, '전체 초기화했어요. 학생들이 다시 입장할 수 있어요.');
    if (r && r.ok !== false) openQr();
  }

  // ── T1 방 만들기 ──────────────────────────────
  function numField(id, label, v, min, max) {
    return `<div><label for="${id}">${label}</label><input id="${id}" type="number" min="${min}" max="${max}" value="${v}" /></div>`;
  }
  function renderT1() {
    const el = $('t1');
    if (R && !showForm) {
      const url = `${location.origin}/?code=${R.code}`;
      const lan = lanUrls();
      el.innerHTML = `<div class="card sky code-show">
          <div class="qr"><img alt="입장 QR 코드" src="/api/qr?text=${encodeURIComponent(lan[0] || url)}" /></div>
          <div class="stack">
            <div class="title muted">방 코드</div>
            <div class="big-code">${R.code}</div>
            <div class="url">${esc(lan[0] || url)}</div>
            ${lan.length ? `<p class="muted small">같은 와이파이의 크롬북은 위 주소로 들어와요. (이 PC에서는 ${esc(url)})</p>` : ''}
            <div class="row">
              <button class="btn soft" id="editSettings" type="button">설정 고치기</button>
              <button class="btn mint" id="goT2" type="button">접속 현황 보기 →</button>
              <button class="btn sky" id="openQr" type="button">📱 입장 QR 크게</button>
              <a class="btn lilac" href="/rules">📖 놀이 방법 함께 보기</a>
            </div>
            <div class="row"><button class="btn soft small" id="resetRoom" type="button" title="방 코드·설정은 그대로 두고 학생·대화·점수·근거를 모두 지워요. 학생은 처음부터 다시 입장해요.">↺ 전체 초기화 (학생 다시 입장)</button></div>
          </div>
        </div>`;
      $('editSettings').onclick = () => {
        showForm = true;
        renderT1();
      };
      $('goT2').onclick = () => setTab('t2');
      $('openQr').onclick = openQr;
      $('resetRoom').onclick = resetRoom;
      return;
    }
    const S = R ? R.settings : defaults || {};
    const cfg = R ? R.gameCfg : [];
    const sets = R ? R.sets : null;
    el.innerHTML = `<div class="card stack">
        <div class="row"><h2 class="grow">${R ? '설정 고치기' : '새 방 만들기'}</h2><button class="btn apricot small" id="demoPreset" type="button" title="1판·2바퀴·턴 20초·의견 나누기 60초·투표 60초·흑역사·허점 「마음을 모른다」·Lv2·교사 터치·참가자 대학생">⚡ 6분 실연 설정</button></div>
        <div class="form-grid">
          ${R ? '' : `<div><label for="fGroups">모둠 수</label><select id="fGroups">${[1, 2, 3, 4, 5, 6].map((n) => `<option ${n === 3 ? 'selected' : ''}>${n}</option>`).join('')}</select></div>`}
          ${numField('fSize', '모둠 권장 인원 (3~7, 적어도 시작 가능)', S.groupSize ?? 6, 3, 7)}
          ${numField('fGames', '판 수 (1~3)', S.games ?? 2, 1, 3)}
          ${numField('fRounds', '한 판의 바퀴 수 (1~3)', S.rounds ?? 2, 1, 3)}
          ${numField('fTurn', '턴 제한 시간 (20~60초)', S.turnSec ?? 45, 20, 60)}
          ${numField('fDiscuss', '의견 나누기 시간 (0~300초, 0이면 교사가 투표 시작)', S.discussSec ?? 60, 0, 300)}
          ${numField('fVote', '투표 시간 (60~180초)', S.voteSec ?? 90, 60, 180)}
          ${numField('fLen', '메시지 최대 길이 (40~150자)', S.maxLen ?? 80, 40, 150)}
          <div class="full row">
            <label>마피아 정하기</label>
            <select id="fPick"><option value="touch" ${S.mafiaPick !== 'app' ? 'selected' : ''}>교사 터치 (모두 엎드리면 교사가 등 터치 → 터치받은 학생이 '예'로 확인)</option><option value="app" ${S.mafiaPick === 'app' ? 'selected' : ''}>화면 역할 카드</option></select>
            <label for="fVoteMode">지목</label>
            <select id="fVoteMode"><option value="teacher" ${S.voteMode !== 'app' ? 'selected' : ''}>얼굴 보고 손가락 지목 → 교사가 결과 체크</option><option value="app" ${S.voteMode === 'app' ? 'selected' : ''}>앱에서 투표·근거 쓰기</option></select>
            <label for="fAud">참가자</label>
            <select id="fAud"><option value="kids" ${S.audience !== 'adult' ? 'selected' : ''}>초등 6학년 (실제 수업)</option><option value="adult" ${S.audience === 'adult' ? 'selected' : ''}>대학생 자기 모습 그대로 (수업 실연)</option></select>
            <label class="switch"><input type="checkbox" id="fSpell" ${S.spellAI !== false ? 'checked' : ''}/> 맞춤법 자동 보정 (AI 보정)</label>
            <label class="switch muted"><input type="checkbox" id="fChance" ${S.questionChance ? 'checked' : ''}/> 질문 찬스 (선택 기능 · 아직 동작 안 함)</label>
          </div>
        </div>
        <h3>판별 주제·난이도</h3>
        <div class="game-cfg" id="gameCfg"></div>
        <div class="row">
          <button class="btn mint big" id="saveRoom" type="button">${R ? '설정 저장' : '방 만들기'}</button>
          ${R ? '<button class="btn soft" id="cancelEdit" type="button">취소</button>' : ''}
        </div>
      </div>
      ${R ? '' : `<div class="card stack"><h3>만들어 둔 방 다시 열기</h3><div class="row"><input id="fOpen" class="grow" type="text" placeholder="방 코드 6자리" maxlength="6" /><button class="btn soft" id="openRoom" type="button">열기</button></div></div>`}`;
    const paint = (setsList) => {
      $('gameCfg').innerHTML = [0, 1, 2]
        .map((i) => {
          const c = cfg[i] || {};
          const lv = (S.levels || ['Lv2', 'Lv3', 'Lv3'])[i];
          const def = (setsList[[0, 1, 4][i]] || setsList[0]).id; // 기본: 밸런스 게임 → 흑역사 → 냄새 기억
          const setId = c.setId || def;
          return `<div class="card ${['mint', 'lilac', 'apricot'][i]} stack" data-game="${i}">
            <h3>${i + 1}판</h3>
            <label>주제 세트</label>
            <select class="cfg-set">${setsList.map((s) => `<option value="${s.id}" ${s.id === setId ? 'selected' : ''}>${esc(s.title)}</option>`).join('')}</select>
            <label>AI 난이도</label>
            <select class="cfg-lv">${['Lv1', 'Lv2', 'Lv3'].map((x) => `<option ${x === lv ? 'selected' : ''}>${x}</option>`).join('')}</select>
            ${(() => {
              const set = setsList.find((s) => s.id === setId) || setsList[0];
              const cu = (c.custom && c.custom.find((x) => x && x.question)) || {};
              const clues = (set.flaws || []).map(flawName).join(' · ');
              return `<label>이 판의 질문 <span class="muted small">(바퀴마다 같은 질문을 이어서 이야기해요)</span></label>
                <div class="small"><b>${esc(set.question || '')}</b></div>
                ${set.identity ? `<div class="muted small">드러나는 정체성: ${esc(set.identity)}</div>` : ''}
                <label>AI 허점</label>
                <select class="cfg-flaw">${['', 'experience', 'emotion', 'agree', 'pattern'].map((k) => `<option value="${k}" ${(c.flaw || '') === k ? 'selected' : ''}>${k ? flawName(k) : '무작위 (아래 후보 중)'}</option>`).join('')}</select>
                <div class="muted small">AI 허점 후보: ${esc(clues)}<br/>모둠마다 하나를 골라, Lv1은 1바퀴는 자연스럽게 2바퀴에 뚜렷한 위화감을, Lv2·Lv3은 한 바퀴에만 옅게 남겨요.</div>
                <details ${cu.question ? 'open' : ''}><summary class="title">질문 직접 입력 (선택)</summary>
                  <input class="grow cfg-q" type="text" maxlength="80" style="margin-top:8px" placeholder="${esc(set.question || '')}" value="${esc(cu.question || '')}" />
                  <p class="muted small">비워 두면 주제 세트의 질문을 써요. 직접 입력해도 AI 허점·백업 메시지는 이 주제 세트의 것을 써요.</p>
                </details>`;
            })()}
          </div>`;
        })
        .join('');
      $('gameCfg').querySelectorAll('.cfg-set').forEach((s) => (s.onchange = () => {
        const i = Number(s.closest('[data-game]').dataset.game);
        const fl = s.closest('[data-game]').querySelector('.cfg-flaw');
        cfg[i] = { setId: s.value, flaw: fl && fl.value ? fl.value : null };
        paint(setsList);
      }));
    };
    if (sets) paint(sets);
    else
      fetch('/content/sets')
        .then((r) => r.json())
        .then(paint)
        .catch(() => paint([{ id: 'balance', title: '밸런스 게임', question: '', flaws: ['agree', 'pattern', 'experience'], rounds: [{}] }]));
    $('saveRoom').onclick = saveRoom;
    // 6분 실연(SPEC 3.8): 핵심 활동 한 판만 짧게
    $('demoPreset').onclick = () => {
      const put = (id, v) => $(id) && ($(id).value = v);
      put('fGames', 1);
      put('fRounds', 2);
      put('fTurn', 20);
      put('fDiscuss', 60);
      put('fVote', 60);
      put('fAud', 'adult');
      put('fVoteMode', 'teacher');
      put('fLen', 60);
      put('fPick', 'touch');
      const first = document.querySelector('#gameCfg [data-game="0"]');
      if (first) {
        const sel = first.querySelector('.cfg-set');
        if (sel && [...sel.options].some((o) => o.value === 'blunder')) {
          sel.value = 'blunder';
          sel.dispatchEvent(new Event('change'));
        }
        const lv = document.querySelector('#gameCfg [data-game="0"] .cfg-lv');
        if (lv) lv.value = 'Lv2';
        // 대전제 'AI는 사람의 감정을 알 수 없다'가 드러나도록 허점을 '마음을 모른다'로 고정
        const fl = document.querySelector('#gameCfg [data-game="0"] .cfg-flaw');
        if (fl) fl.value = 'emotion';
      }
      TD.toast('6분 실연 설정을 넣었어요. 확인하고 저장하세요.');
    };
    if ($('cancelEdit')) $('cancelEdit').onclick = () => {
      showForm = false;
      renderT1();
    };
    if ($('openRoom')) $('openRoom').onclick = async () => {
      const r = await ack('watch-room', { code: $('fOpen').value.trim() });
      if (!r.ok) return TD.toast(r.msg || '방을 찾을 수 없어요.', true);
      setTab('t2');
    };
  }
  async function saveRoom() {
    const settings = {
      groupSize: +$('fSize').value,
      games: +$('fGames').value,
      rounds: +$('fRounds').value,
      turnSec: +$('fTurn').value,
      voteSec: +$('fVote').value,
      discussSec: +$('fDiscuss').value,
      audience: $('fAud').value,
      voteMode: $('fVoteMode').value,
      maxLen: +$('fLen').value,
      spellAI: $('fSpell').checked,
      mafiaPick: $('fPick').value,
      questionChance: $('fChance').checked,
      levels: [...document.querySelectorAll('.cfg-lv')].map((s) => s.value),
    };
    const gameCfg = [...document.querySelectorAll('#gameCfg [data-game]')].map((card) => {
      const q = card.querySelector('.cfg-q');
      const question = q ? q.value.trim() : '';
      const fl = card.querySelector('.cfg-flaw');
      return { setId: card.querySelector('.cfg-set').value, custom: question ? [{ question }] : null, flaw: fl && fl.value ? fl.value : null };
    });
    if (R) {
      const r = await act('update-settings', { settings, gameCfg }, '설정을 저장했어요.');
      if (r.ok) {
        showForm = false;
        renderT1();
      }
      return;
    }
    const r = await ack('create-room', { groupCount: +$('fGroups').value, settings, gameCfg });
    if (!r.ok) return TD.toast(r.msg || '방을 만들지 못했어요.', true);
    showForm = false;
    TD.confetti(40);
  }

  // ── T2 접속 현황 ──────────────────────────────
  function renderT2() {
    const anyLobby = R.groups.some((g) => g.state === 'LOBBY');
    const anyResult = R.groups.some((g) => g.state === 'RESULT' && g.game < R.settings.games);
    $('t2').innerHTML = `<div class="row" style="margin-bottom:14px">
        <h2 class="grow">접속 현황 · ${R.groups.reduce((n, g) => n + g.members.filter((m) => m.connected).length, 0)}명 접속</h2>
        ${anyLobby ? '<button class="btn mint big" data-start="all" type="button">▶ 전체 게임 시작</button>' : ''}
        ${anyResult ? '<button class="btn lilac big" data-start="all" type="button">▶ 전체 다음 판 시작</button>' : ''}
      </div>
      <div class="groups">${R.groups
        .map((g) => {
          const on = g.members.filter((m) => m.connected).length;
          const greeted = g.members.filter((m) => m.greeting).length;
          return `<div class="card gcard ${['mint', 'sky', 'lilac', 'apricot', 'lemon', 'coral'][g.idx % 6]}">
            <div class="g-title"><h2>${g.idx + 1}모둠</h2>${statePill(g)}<span class="grow"></span><span class="pill gray">접속 ${on}명 (권장 ${R.settings.groupSize})</span><span class="pill gray">인사 ${greeted}/${g.members.length}</span></div>
            ${g.members.length ? '' : '<p class="muted">아직 아무도 없어요.</p>'}
            ${g.members
              .map(
                (m) => `<div class="mem ${m.connected ? '' : 'off'}"><span class="dot ${m.connected ? 'on' : 'off'}" title="${m.connected ? '접속' : '끊김'}"></span>${avatar(m.nick)}<span class="nm">${esc(m.nick)}</span>
                <span class="greet">${m.greeting ? '💬 ' + esc(m.greeting) : '…인사 쓰는 중'}</span>
                ${g.state === 'LOBBY' ? `<select data-move="${m.id}" aria-label="모둠 이동"><option value="">이동</option>${R.groups.filter((x) => x.idx !== g.idx).map((x) => `<option value="${x.idx}">${x.idx + 1}모둠</option>`).join('')}</select>` : ''}
                ${g.state === 'LOBBY' || g.state === 'RESULT' ? `<button class="btn soft small" data-kick="${m.id}" data-nick="${esc(m.nick)}" type="button" title="내보내기">✕</button>` : ''}</div>`
              )
              .join('')}
            ${g.state === 'LOBBY' ? `<button class="btn mint" data-start="${g.idx}" type="button">${g.idx + 1}모둠만 시작</button>` : ''}
            ${g.state === 'RESULT' && g.game < R.settings.games ? `<button class="btn lilac" data-start="${g.idx}" type="button">${g.idx + 1}모둠 ${g.game + 1}판 시작</button>` : ''}
          </div>`;
        })
        .join('')}</div>`;
    bindCommon($('t2'));
    $('t2').querySelectorAll('[data-move]').forEach((s) => (s.onchange = () => s.value !== '' && act('move-player', { playerId: s.dataset.move, toIdx: +s.value })));
    $('t2').querySelectorAll('[data-kick]').forEach((b) => (b.onclick = () => confirm(`${b.dataset.nick} 학생을 내보낼까요?`) && act('kick-player', { playerId: b.dataset.kick })));
  }

  function bindCommon(root) {
    root.querySelectorAll('[data-start]').forEach((b) => (b.onclick = async () => {
      const groupIdx = b.dataset.start === 'all' ? 'all' : +b.dataset.start;
      const r = await act('start-game', { groupIdx });
      if (r.ok) {
        if (r.msg) TD.toast(r.msg);
        setTab('t3');
      }
    }));
  }

  // ── T3 진행 모니터링 ───────────────────────────
  // 교사 체크 입력 중에는 다시 그리지 않는다(다른 모둠 진행으로 입력이 날아가지 않게)
  const verdictDraft = {};
  let t3Deferred = false;
  function renderT3() {
    const el = $('t3');
    const ae = document.activeElement;
    if (ae && el.contains(ae) && ae.matches('[data-verdict-why], [data-verdict-sel]')) {
      t3Deferred = true;
      return;
    }
    const logs = {};
    el.querySelectorAll('.g-log').forEach((l) => (logs[l.dataset.g] = { top: l.scrollTop, bottom: l.scrollHeight - l.scrollTop - l.clientHeight < 40 }));
    const anyPaused = R.groups.some((g) => g.paused);
    el.innerHTML = `<div class="row" style="margin-bottom:14px">
        <h2 class="grow">진행 모니터링</h2>
        <span class="pill gray">AI 호출 ${R.aiCalls} / ${R.settings.aiCallLimit}</span>
        <button class="btn apricot" data-pause-all="${anyPaused ? 0 : 1}" type="button">${anyPaused ? '▶ 전체 다시 시작' : '⏸ 전체 일시정지'}</button>
        ${R.groups.some((g) => g.state === 'RESULT' && g.game < R.settings.games) ? '<button class="btn lilac" data-start="all" type="button">▶ 전체 다음 판</button>' : ''}
        ${R.settings.mafiaPick === 'touch' && R.groups.filter((g) => g.state === 'ROLE_REVEAL').length > 1 ? '<button class="btn mint" data-begin="all" type="button">🙆 모든 모둠 고개 들기</button>' : ''}
        ${R.settings.voteMode === 'app' && R.groups.filter((g) => g.state === 'DISCUSS').length > 1 ? '<button class="btn lilac" data-openvote="all" type="button">🗳 모든 모둠 투표 시작</button>' : ''}
      </div>
      <div class="groups">${R.groups.map(groupMonitor).join('')}</div>`;
    el.querySelectorAll('.g-log').forEach((l) => {
      const s = logs[l.dataset.g];
      l.scrollTop = !s || s.bottom ? l.scrollHeight : s.top;
    });
    bindCommon(el);
    el.querySelector('[data-pause-all]').onclick = (e) => act('pause', { groupIdx: 'all', paused: e.target.dataset.pauseAll === '1' });
    el.querySelectorAll('[data-setmafia]').forEach((s) => (s.onchange = () => act('set-mafia', { groupIdx: +s.dataset.setmafia, playerId: s.value || null }, s.value ? '터치한 학생을 체크했어요.' : "체크를 풀었어요. '예'를 누른 학생이 마피아가 돼요.")));
    const later = () => setTimeout(() => {
      if (t3Deferred) {
        t3Deferred = false;
        render();
      }
    }, 250);
    el.querySelectorAll('[data-verdict-sel]').forEach((s) => {
      s.onchange = () => ((verdictDraft[s.dataset.verdictSel] = verdictDraft[s.dataset.verdictSel] || {}).sel = s.value);
      s.onblur = later;
    });
    el.querySelectorAll('[data-verdict-why]').forEach((i) => {
      i.oninput = () => ((verdictDraft[i.dataset.verdictWhy] = verdictDraft[i.dataset.verdictWhy] || {}).why = i.value);
      i.onblur = later;
    });
    el.querySelectorAll('[data-verdict]').forEach((b) => (b.onclick = async () => {
      const gi = b.dataset.verdict;
      const d = verdictDraft[gi] || {};
      if (!d.sel) return TD.toast("지목받은 학생을 먼저 골라 주세요. (없으면 '지목 없음·동점')", true);
      const r = await act('set-verdict', { groupIdx: +gi, targetId: d.sel === 'none' ? null : d.sel, reason: d.why || '' }, '지목 결과를 공개했어요.');
      if (!r || r.ok !== false) {
        delete verdictDraft[gi];
        if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
        t3Deferred = false;
        render();
      }
    }));
    el.querySelectorAll('[data-openvote]').forEach((b) => (b.onclick = () => act('open-vote', { groupIdx: b.dataset.openvote === 'all' ? 'all' : +b.dataset.openvote }, '투표를 시작했어요.')));
    el.querySelectorAll('[data-begin]').forEach((b) => (b.onclick = () => act('begin-chat', { groupIdx: b.dataset.begin === 'all' ? 'all' : +b.dataset.begin }, b.dataset.begin !== 'all' && R.groups[+b.dataset.begin].state === 'CAPTCHA' ? '대화를 시작했어요.' : '고개 들기 → 사람 인증 화면을 띄웠어요.')));
    el.querySelectorAll('[data-act]').forEach((b) => (b.onclick = () => {
      const g = +b.dataset.g;
      const a = b.dataset.act;
      if (a === 'pause') return act('pause', { groupIdx: g, paused: b.dataset.v === '1' });
      if (a === 'end-vote' && !confirm(`${g + 1}모둠 투표를 지금 마감할까요?`)) return;
      act(a, { groupIdx: g }, { 'redo-turn': '현재 턴을 다시 시작했어요.', 'skip-turn': '턴을 건너뛰었어요.', 'force-backup': '백업 메시지로 바꿨어요.', 'end-vote': '투표를 마감했어요.' }[a]);
    }));
  }

  function groupMonitor(g) {
    const t = g.turn;
    const rem = remain(g);
    const msgs = g.messages.filter((m) => m.game === g.game);
    let turnBox = '';
    if (g.state === 'PLAYING' && t) {
      const ai = t.isMafia
        ? `<div class="small">🤖 AI 문장: ${t.aiReady ? `<b>${esc(t.aiText)}</b> <span class="muted">(${t.aiSource === 'backup' ? '백업' : 'AI'} · ${((t.aiLatency || 0) / 1000).toFixed(1)}초 · 진행 ${t.ghostPos}/${[...(t.aiText || '')].length}자)</span>` : '<span class="muted">만드는 중…</span>'}</div>`
        : '';
      turnBox = `<div class="turn-box"><b>${esc(t.nick)}</b> 차례 (${t.idx + 1}/${t.of})${t.isMafia ? ' <span class="ai-chip">마피아</span>' : ''}${t.sending ? ' · 보내는 중' : ''}${ai}</div>`;
    }
    if (g.state === 'DISCUSS' && R.settings.voteMode === 'app')
      turnBox = `<div class="turn-box stack">🗣 모둠이 얼굴을 보며 누가 AI 같은지 의견을 나누는 중이에요.${R.settings.discussSec > 0 ? ' 시간이 끝나면 투표가 시작돼요.' : ''}
              <div class="row"><button class="btn lilac small" data-openvote="${g.idx}" type="button">🗳 투표 시작 (지목)</button></div></div>`;
    if (g.state === 'DISCUSS' && R.settings.voteMode !== 'app') {
      const d = verdictDraft[g.idx] || {};
      turnBox = `<div class="turn-box stack">🗣 모둠이 얼굴을 보며 의견을 나누고, 신호에 맞춰 AI라고 생각하는 친구를 손가락으로 가리켜요. <b>👉 지목받은 학생을 체크</b>하세요.
              <div class="row"><select data-verdict-sel="${g.idx}" aria-label="지목받은 학생"><option value="" ${!d.sel ? 'selected' : ''} disabled>— 지목받은 학생 —</option>${g.members.map((m) => `<option value="${m.id}" ${d.sel === m.id ? 'selected' : ''}>${esc(m.nick)}</option>`).join('')}<option value="none" ${d.sel === 'none' ? 'selected' : ''}>지목 없음·동점</option></select>
              <input class="grow" data-verdict-why="${g.idx}" maxlength="200" placeholder="모둠이 말한 근거 (선택, 근거 보드에 올라가요)" value="${esc(d.why || '')}" />
              <button class="btn lilac small" data-verdict="${g.idx}" type="button">✅ 결과 공개</button></div></div>`;
    }
    if (g.state === 'VOTING') turnBox = `<div class="turn-box">🗳 투표 ${g.votes}/${g.members.length}명 완료</div>`;
    if (g.state === 'ROLE_REVEAL')
      turnBox =
        R.settings.mafiaPick === 'touch'
          ? `<div class="turn-box stack">🙈 모두 엎드려 있어요. 한 학생의 등을 터치하고 <b>🙆 고개 들기</b>를 누르세요. 터치받은 학생이 화면에서 <b>'예'</b>를 눌러 스스로 AI 마피아가 돼요.
              <div class="row"><select data-setmafia="${g.idx}" aria-label="터치한 학생 미리 체크 (선택)"><option value="" ${g.mafiaId ? '' : 'selected'}>체크 안 함 ('예'를 누른 학생이 마피아)</option>${g.members.map((m) => `<option value="${m.id}" ${m.id === g.mafiaId ? 'selected' : ''}>${esc(m.nick)} 미리 체크${m.wasMafia && m.id !== g.mafiaId ? ' (이전 판 마피아)' : ''}</option>`).join('')}</select>
              <button class="btn mint small" data-begin="${g.idx}" type="button">🙆 고개 들기 · 사람 인증</button></div></div>`
          : `<div class="turn-box">🃏 역할 확인 ${g.acks}/${g.members.length}명</div>`;
    if (g.state === 'CAPTCHA') {
      const cap = g.captcha || {};
      const okN = g.members.filter((m) => cap[m.id] === 'ok').length;
      const allIn = g.members.filter((m) => m.connected).every((m) => cap[m.id] === 'ok');
      const who = g.mafiaId
        ? `🤖 '예'를 누른 학생: <b>${esc(g.mafiaNick)}</b> <span class="muted small">(터치한 학생이 아니면 아래에서 바꾸세요)</span>`
        : allIn
          ? `<span class="verdict-no">아무도 '예'를 누르지 않았어요. 터치한 학생을 골라 주세요.</span>`
          : `아직 '예'를 누른 학생이 없어요.`;
      turnBox = `<div class="turn-box stack">🤖 학생들이 '당신은 AI 로봇입니까?'에 답하는 중 (${okN}/${g.members.length}명 통과). 모두 답하면 대화가 시작돼요.
              <div class="row">${g.members.map((m) => `<span class="pill ${cap[m.id] === 'ok' ? 'mint' : cap[m.id] === 'retry' ? 'coral' : 'gray'} small">${esc(m.nick)} ${cap[m.id] === 'ok' ? '✔' : cap[m.id] === 'retry' ? '↺ 다시 고르는 중' : '…'}${m.connected ? '' : ' (연결 끊김)'}</span>`).join('')}</div>
              <div>${who}</div>
              <div class="row"><select data-setmafia="${g.idx}" aria-label="터치한 학생으로 바꾸기">${g.mafiaId ? '' : '<option value="" selected disabled>— 터치한 학생 고르기 —</option>'}${g.members.map((m) => `<option value="${m.id}" ${m.id === g.mafiaId ? 'selected' : ''}>${esc(m.nick)}</option>`).join('')}</select>
              <button class="btn mint small" data-begin="${g.idx}" type="button" ${g.mafiaId ? '' : 'disabled'}>▶ 기다리지 않고 대화 시작</button></div></div>`;
    }
    if (g.state === 'RESULT') {
      const r = g.results[g.game - 1];
      turnBox = r ? `<div class="turn-box">${r.caught ? '<span class="verdict-ok">🎉 검거 성공</span>' : '<span class="verdict-no">🤫 검거 실패</span>'} · ${r.byTeacher ? `지목 ${r.pointedNick ? esc(r.pointedNick) : '없음·동점'}` : `득표 ${r.tally.filter((x) => x.count).map((x) => `${esc(x.nick)} ${x.count}`).join(', ')}`}${r.lookalike ? ` · 로봇 닮은꼴: ${esc(r.lookalike)}` : ''}</div>` : '';
    }
    const busy = ['PLAYING', 'DISCUSS', 'VOTING', 'ROLE_REVEAL', 'CAPTCHA'].includes(g.state);
    return `<div class="card gcard ${['mint', 'sky', 'lilac', 'apricot', 'lemon', 'coral'][g.idx % 6]}">
      <div class="g-title"><h2>${g.idx + 1}모둠</h2>${statePill(g)}<span class="grow"></span>${rem !== null ? `<span class="big-timer">⏱ ${Math.ceil(rem / 1000)}초</span>` : ''}</div>
      ${g.mafiaNick ? `<div><span class="mafia-tag">🤖 마피아: ${esc(g.mafiaNick)}</span> <span class="pill gray small">허점: ${esc(flawPlanText(g.flaw))}</span> <span class="muted small">(교사에게만 보여요)</span></div>` : ''}
      ${g.question ? `<div class="small muted">질문: <b>${esc(g.question)}</b></div>` : ''}
      ${turnBox}
      <div class="g-log" data-g="${g.idx}">${
        msgs.length
          ? msgs
              .map((m) => `<div class="ln ${m.isAI ? 'ai' : ''} ${m.pass ? 'pass' : ''}"><span class="nm">${esc(m.nick)}</span>${m.isAI ? `<span class="ai-chip">AI${m.source === 'backup' ? '·백업' : ''}</span>` : ''}<span>${esc(m.text)}${m.original ? ` <span class="orig">(원문: ${esc(m.original)})</span>` : ''}</span></div>`)
              .join('')
          : '<p class="muted center">아직 대화가 없어요.</p>'
      }</div>
      ${g.state === 'RESULT' ? evidenceBox(g) : ''}
      <div class="ctrl">
        ${busy ? `<button class="btn apricot small" data-act="pause" data-g="${g.idx}" data-v="${g.paused ? 0 : 1}" type="button">${g.paused ? '▶ 다시 시작' : '⏸ 일시정지'}</button>` : ''}
        ${g.state === 'PLAYING' ? `<button class="btn soft small" data-act="redo-turn" data-g="${g.idx}" type="button">↺ 턴 다시</button><button class="btn soft small" data-act="skip-turn" data-g="${g.idx}" type="button">⏭ 건너뛰기</button>` : ''}
        ${g.state === 'PLAYING' && t && t.isMafia ? `<button class="btn lilac small" data-act="force-backup" data-g="${g.idx}" type="button">🛟 백업 메시지</button>` : ''}
        ${g.state === 'VOTING' ? `<button class="btn soft small" data-act="end-vote" data-g="${g.idx}" type="button">🗳 투표 마감</button>` : ''}
        ${g.state === 'RESULT' && g.game < R.settings.games ? `<button class="btn lilac small" data-start="${g.idx}" type="button">▶ ${g.game + 1}판 시작</button>` : ''}
      </div>
    </div>`;
  }

  // ── T4 결과·점수판 ─────────────────────────────
  function renderT4() {
    const all = [];
    R.groups.forEach((g) => g.members.forEach((m) => all.push({ ...m, gi: g.idx })));
    const top5 = [...all].sort((a, b) => b.score - a.score).slice(0, 5);
    const games = Array.from({ length: R.settings.games }, (_, i) => i);
    $('t4').innerHTML = `<div class="two">
        <div class="card apricot stack">
          <h2>🏆 학급 전체 상위 5명</h2>
          <div class="big-table">${top5.map((m, i) => `<div class="score-line medal${i + 1}"><span class="rk">${['🥇', '🥈', '🥉', '4', '5'][i]}</span>${avatar(m.nick)}<span class="nm">${esc(m.nick)} <span class="muted small">${m.gi + 1}모둠</span></span><b>${m.score}점</b></div>`).join('') || '<p class="muted">아직 점수가 없어요.</p>'}</div>
        </div>
        <div class="card stack">
          <h2>🔍 판별 결과</h2>
          ${R.groups
            .map((g) => `<div class="score-line"><span class="nm">${g.idx + 1}모둠</span>${games.map((i) => {
              const r = g.results[i];
              return r ? `<span>${i + 1}판 ${r.caught ? '<span class="verdict-ok">검거 성공</span>' : '<span class="verdict-no">검거 실패</span>'} <span class="muted small">(${esc(r.mafiaNick)})</span></span>` : `<span class="muted">${i + 1}판 —</span>`;
            }).join(' · ')}</div>`)
            .join('')}
        </div>
      </div>
      <div class="groups" style="margin-top:16px">${R.groups
        .map((g) => `<div class="card gcard"><h2>${g.idx + 1}모둠 점수</h2><div class="big-table">${[...g.members]
          .sort((a, b) => b.score - a.score)
          .map((m, i) => `<div class="score-line"><span class="rk">${i + 1}</span>${avatar(m.nick)}<span class="nm">${esc(m.nick)}${g.results.some((r) => r && r.lookalike === m.nick) ? ' <span class="pill lemon small">🤖 닮은꼴</span>' : ''}</span><b>${m.score}점</b></div>`)
          .join('')}</div></div>`)
        .join('')}</div>`;
  }

  // ── T5 근거 보드 ──────────────────────────────
  function evHtml(e) {
    return `<div class="ev ${e.best ? 'best' : ''} ${e.targetWasMafia ? 'hit' : ''}" draggable="true" data-ev="${e.id}">${e.best ? '🏅 ' : ''}${esc(e.reason)}<div class="meta">${e.groupIdx + 1}모둠 ${e.game}판 · ${esc(e.voterNick)} → ${esc(e.targetNick)}</div></div>`;
  }
  function renderT5() {
    const evs = R.evidence.filter((e) => !boardGame || e.game === boardGame);
    const pending = evs.some((e) => e.label === 'pending');
    const games = Array.from({ length: R.settings.games }, (_, i) => i + 1);
    let body;
    if (boardMode === 'all') {
      body = `<div class="all-wrap">${evs.map(evHtml).join('') || '<p class="muted">아직 근거가 없어요. 투표가 끝나면 모여요.</p>'}</div>`;
    } else {
      body = `<div class="board">${LABELS.map(([k, t, ic]) => {
        const list = evs.filter((e) => (e.label || 'unclassified') === k || (k === 'unclassified' && e.label === 'pending'));
        return `<div class="col ${k}" data-col="${k}"><h3>${ic} ${t} <span class="pill gray small">${list.length}</span></h3>${list.map(evHtml).join('')}</div>`;
      }).join('')}</div>`;
    }
    $('t5').innerHTML = `<div class="row" style="margin-bottom:14px">
        <h2 class="grow">근거 보드 <span class="muted small">AI 분류(mock) · 끌어서 고칠 수 있어요 · 눌러서 크게 보기</span></h2>
        <button class="btn ${boardMode === 'all' ? '' : 'soft'} small" data-mode="all" type="button">분류 전 전체 보기</button>
        <button class="btn ${boardMode === 'sorted' ? '' : 'soft'} small" data-mode="sorted" type="button">분류해서 보기</button>
        <select id="boardGame" style="width:auto"><option value="0">모든 판</option>${games.map((n) => `<option value="${n}" ${boardGame === n ? 'selected' : ''}>${n}판</option>`).join('')}</select>
        <button class="btn soft small" id="reclassify" type="button">${pending ? '분류 중…' : '새 근거 분류'}</button>
      </div>${body}`;
    $('t5').querySelectorAll('[data-mode]').forEach((b) => (b.onclick = () => {
      boardMode = b.dataset.mode;
      renderT5();
    }));
    $('boardGame').onchange = (e) => {
      boardGame = +e.target.value;
      renderT5();
    };
    $('reclassify').onclick = () => act('classify', {}, '분류했어요.');
    $('t5').querySelectorAll('.ev').forEach((el) => {
      el.onclick = () => openEvidence(el.dataset.ev);
      el.ondragstart = (e) => {
        dragging = true;
        e.dataTransfer.setData('text/plain', el.dataset.ev);
      };
      el.ondragend = () => {
        dragging = false;
        setTimeout(render, 50);
      };
    });
    $('t5').querySelectorAll('[data-col]').forEach((col) => {
      col.ondragover = (e) => {
        e.preventDefault();
        col.classList.add('drag');
      };
      col.ondragleave = () => col.classList.remove('drag');
      col.ondrop = (e) => {
        e.preventDefault();
        col.classList.remove('drag');
        dragging = false;
        act('set-label', { id: e.dataTransfer.getData('text/plain'), label: col.dataset.col });
      };
    });
  }
  function openEvidence(id) {
    const e = R.evidence.find((x) => x.id === id);
    if (!e) return;
    const m = $('modal');
    m.innerHTML = `<div class="modal card stack center">
        <div class="ev-big">“${esc(e.reason)}”</div>
        <p class="muted">${e.groupIdx + 1}모둠 ${e.game}판 · ${esc(e.voterNick)} → ${esc(e.targetNick)} ${e.targetWasMafia ? '(정답 ✔)' : ''}</p>
        <div class="row" style="justify-content:center">
          <button class="btn ${e.best ? 'soft' : 'apricot'}" id="bestBtn" type="button">${e.best ? '🏅 근거상 취소' : '🏅 명탐정 근거상!'}</button>
          <button class="btn soft" id="closeModal" type="button">닫기</button>
        </div>
      </div>`;
    m.classList.remove('hidden');
    $('bestBtn').onclick = async () => {
      await act('toggle-best', { id });
      if (!e.best) TD.confetti(60);
      m.classList.add('hidden');
    };
    $('closeModal').onclick = () => m.classList.add('hidden');
    m.onclick = (ev) => ev.target === m && m.classList.add('hidden');
  }

  // ── T6 정리 ──────────────────────────────────
  // 정리 단계 ①~⑤를 교사가 넘긴다. 핵심: 찬반 이유 보드(사후 입장 + 이유, 입장 바뀐 학생 표시)
  let sbsG = 0; // 사람 답·AI 답 나란히: 모둠
  let sbsGame = 0; // 0 = 그 모둠의 마지막 판
  function t6ReasonBoard() {
    const P = R.poll;
    const list = R.reasons || [];
    const total = R.groups.reduce((n, g) => n + g.members.length, 0);
    const posted = list.filter((x) => x.post !== null && x.post !== undefined);
    const changed = posted.filter((x) => x.pre !== null && x.pre !== undefined && x.pre !== x.post);
    const preN = P.pre.reduce((x, y) => x + y, 0) || 1;
    const postN = P.post.reduce((x, y) => x + y, 0) || 1;
    const cols = P.options
      .map((o, i) => {
        const items = posted.filter((x) => x.post === i);
        return `<div class="rb-col rb-${i}"><h3>${esc(o)} <span class="pill gray small">${items.length}명</span></h3>${
          items
            .map((x) => {
              const moved = x.pre !== null && x.pre !== undefined && x.pre !== x.post;
              return `<div class="rb-item ${moved ? 'moved' : ''}">
                ${moved ? `<div class="rb-moved">🔀 생각이 바뀌었어요 (처음: ${esc(P.options[x.pre])})</div>` : ''}
                <div class="rb-reason">${esc(x.postReason || '(이유 없음)')}</div>
                <div class="muted small">${x.groupIdx + 1}모둠 ${esc(x.nick)}${moved && x.preReason ? ` · 처음 이유: ${esc(x.preReason)}` : ''}</div>
              </div>`;
            })
            .join('') || '<p class="muted small">아직 없어요.</p>'
        }</div>`;
      })
      .join('');
    return `<div class="card lilac stack t6-panel">
        <div class="row"><h2 class="grow">🗳 찬반 이유 보드 — ${esc(P.question)}</h2>
          <span class="pill mint">올린 친구 ${posted.length} / ${total}명</span>
          <span class="pill apricot">🔀 생각이 바뀐 친구 ${changed.length}명</span></div>
        <div class="poll-chart">${P.options
          .map((o, i) => `<div class="poll-row"><div class="lbl">${esc(o)}</div><div class="bars">
            <div class="bar pre" style="width:${Math.max(6, (P.pre[i] / preN) * 100)}%">사전 ${P.pre[i]}</div>
            <div class="bar post" style="width:${Math.max(6, (P.post[i] / postN) * 100)}%">사후 ${P.post[i]}</div></div></div>`)
          .join('')}</div>
        <p class="muted small">정답이 있는 질문이 아니에요. 입장을 평가하지 말고 "놀이의 어떤 장면 때문에?"라고 이유를 물어 주세요.</p>
        <div class="reason-board">${cols}</div>
      </div>`;
  }
  function t6SideBySide() {
    const g = R.groups[sbsG] || R.groups[0];
    if (!g) return '';
    const games = [...new Set(g.messages.map((m) => m.game))].sort((x, y) => x - y);
    const game = games.includes(sbsGame) ? sbsGame : games[games.length - 1] || 0;
    const msgs = g.messages.filter((m) => m.game === game && !m.pass);
    const rounds = [...new Set(msgs.map((m) => m.round))].sort((x, y) => x - y);
    const rows = rounds
      .map((rd) => {
        const hs = msgs.filter((m) => m.round === rd && !m.isAI);
        const as = msgs.filter((m) => m.round === rd && m.isAI);
        return `<div class="sbs-round">${rd}바퀴</div>
          <div class="sbs-cell">${hs.map((m) => `<div class="sbs-msg">${esc(m.text)}<div class="muted small">${esc(m.nick)}</div></div>`).join('') || '<span class="muted small">—</span>'}</div>
          <div class="sbs-cell ai">${as.map((m) => `<div class="sbs-msg ai">${esc(m.text)}<div class="muted small">${esc(m.nick)}인 척${m.flaw ? ' · 허점: ' + esc(flawName(m.flaw)) : ''}</div></div>`).join('') || '<span class="muted small">—</span>'}</div>`;
      })
      .join('');
    return `<div class="card sky stack t6-panel">
        <div class="row"><h2 class="grow">🙋 사람 답 · 🤖 AI 답 나란히</h2>
          <select id="sbsGroup">${R.groups.map((x) => `<option value="${x.idx}" ${x.idx === g.idx ? 'selected' : ''}>${x.idx + 1}모둠</option>`).join('')}</select>
          <select id="sbsGame">${games.map((n) => `<option value="${n}" ${n === game ? 'selected' : ''}>${n}판</option>`).join('') || '<option value="0">판 없음</option>'}</select></div>
        <p class="muted small">같은 질문에 사람과 AI가 한 답이에요. 같은 점·다른 점을 찾아봐요. "이 말을 할 때 AI는 정말 그 일을 겪었을까요?"</p>
        ${rows ? `<div class="sbs"><div class="sbs-head"></div><div class="sbs-head">🙋 사람 답</div><div class="sbs-head">🤖 AI 답</div>${rows}</div>` : '<p class="muted">이 모둠은 아직 대화가 없어요.</p>'}
      </div>`;
  }
  function t6Pledges() {
    const C = R.pledgeChecks || [];
    return `<div class="card mint stack t6-panel">
        <h2>🤝 AI 로봇과 지낼 원칙 게시판 <span class="pill gray small">${R.pledges.length}개</span></h2>
        ${R.responsibilityQ ? `<div class="resp-card">❓ ${esc(R.responsibilityQ)}<div class="muted small">마피아였던 친구: ${R.groups.map((g) => g.members.filter((m) => m.wasMafia).map((m) => `${g.idx + 1}모둠 ${esc(m.nick)}`).join(', ')).filter(Boolean).join(' / ') || '없음'}</div></div>` : ''}
        <p class="muted small">점검: ${C.map((c) => `${esc(c.icon)} ${esc(c.name)}`).join(' · ')}</p>
        <div class="pledges">${R.pledges.map((p) => `<div class="pledge">${esc(p.text)}
          <div class="pchecks">${C.map((c, i) => `<span class="pc ${p.checks && p.checks[i] ? 'on' : ''}" title="${esc(c.q)}">${esc(c.icon)} ${esc(c.name)}</span>`).join('')}</div>
          <div class="muted small">${p.groupIdx + 1}모둠 ${esc(p.nick)}</div></div>`).join('') || '<p class="muted">④ 원칙 세우기 단계에서 학생들이 쓰면 여기에 모여요.</p>'}</div>
      </div>`;
  }
  function t6SelfCheck() {
    const SC = R.selfCheck || { questions: [], faces: [], counts: [], done: 0 };
    return `<div class="card apricot stack t6-panel">
        <h2>🪞 자기 점검 집계 <span class="pill gray small">${SC.done}명 참여</span></h2>
        ${SC.questions
          .map((q, qi) => {
            const c = SC.counts[qi] || [0, 0, 0];
            const n = c.reduce((x, y) => x + y, 0) || 1;
            return `<div class="sc-row"><div>${qi + 1}. ${esc(q)}</div><div class="sc-bars">${SC.faces
              .map((f, v) => `<div class="sc-bar f${v}" style="flex:${Math.max(0.15, c[v] / n)}">${f} ${c[v]}</div>`)
              .join('')}</div></div>`;
          })
          .join('')}
      </div>`;
  }
  function t6Evidence() {
    const best = R.evidence.filter((e) => e.best);
    return `<div class="card apricot stack t6-panel"><h2>🏅 명탐정 근거상 <span class="muted small">(근거 보드 전체는 ⑤ 근거 보드 탭에서)</span></h2>${best.map((e) => `<div class="pledge">${esc(e.reason)}<div class="muted small">${e.groupIdx + 1}모둠 ${esc(e.voterNick)}</div></div>`).join('') || '<p class="muted">근거 보드에서 근거를 눌러 골라 주세요.</p>'}</div>`;
  }
  function t6AiMsgs() {
    const aiMsgs = [];
    R.groups.forEach((g) => g.messages.filter((m) => m.isAI).forEach((m) => aiMsgs.push({ ...m, gi: g.idx })));
    return `<div class="card lilac stack t6-panel"><h2>🤖 AI가 쓴 메시지 모음</h2><div class="stack">${aiMsgs.map((m) => `<div class="pledge" style="border-color:var(--lilac)">${esc(m.text)}<div class="muted small">${m.gi + 1}모둠 ${m.game}판 ${m.round}바퀴 · ${esc(m.nick)}인 척 · ${m.flaw ? '허점: ' + esc(flawName(m.flaw)) : m.source === 'backup' ? '백업 문장' : '허점 없음'}</div></div>`).join('') || '<p class="muted">아직 없어요.</p>'}</div></div>`;
  }
  function renderT6() {
    const closing = R.phase === 'CLOSING';
    const step = closing ? R.closingStep || 3 : 0;
    const names = R.closingStepNames || [];
    const cur = step ? R.closingSteps[step - 1] : null;
    const panelOf = { 1: t6Evidence, 2: t6SideBySide, 3: t6ReasonBoard, 4: t6Pledges, 5: t6SelfCheck };
    // 지금 단계의 보기를 먼저, 찬반 이유 보드는 늘 위쪽에
    const order = [step, 3, 2, 4, 5, 1].filter((x, i, arr) => x && arr.indexOf(x) === i);
    const wrap = (n, text, extra) =>
      text ? `<div class="wrap-line ${(n === 1 && step === 2) || (n === 2 && step === 5) ? 'now' : ''}"><b>교사 매듭 ${n === 1 ? '① (② 깊이 보기)' : '② (⑤ 매듭)'}</b><div class="wrap-text">“${esc(text)}”</div>${extra ? `<div class="muted small">${esc(extra)}</div>` : ''}</div>` : '';
    $('t6').innerHTML = `<div class="row" style="margin-bottom:14px">
        <h2 class="grow">정리</h2>
        ${closing
          ? `<div class="step-ctl"><button class="btn soft small" id="stepPrev" type="button" ${step <= 1 ? 'disabled' : ''}>◀ 이전 단계</button>
              ${[1, 2, 3, 4, 5].map((n) => `<button class="btn small ${n === step ? 'lilac' : 'soft'} step-go" data-step="${n}" type="button">${esc(names[n - 1] || n)}</button>`).join('')}
              <button class="btn lilac small" id="stepNext" type="button" ${step >= 5 ? 'disabled' : ''}>다음 단계 ▶</button></div>`
          : '<button class="btn mint big" id="startClosing" type="button">🧩 정리 단계 시작 (학생 화면 전환)</button>'}
      </div>
      ${cur
        ? `<div class="two">
          <div class="card stack step-now"><span class="pill lilac">지금: ${esc(names[step - 1] || step)}</span><div class="step-q">🗣 ${esc(cur.q)}</div><span class="muted small">띄울 화면: ${esc(cur.screen)}</span>
            <span class="muted small">학생 화면: ${step <= 2 ? '선생님 화면 함께 보기(대기)' : step === 3 ? '사후 입장 + 이유 쓰기' : step === 4 ? '원칙 쓰기 + 점검 3개' : '자기 점검 3문항'}</span></div>
          <div class="card lemon stack">${wrap(1, R.closingWrap1)}${wrap(2, R.closingWrap2, R.closingNext)}</div>
        </div>`
        : `<div class="card stack"><h2>🗣 발문 순서</h2><ol class="steps">${R.closingSteps.map((x, i) => `<li><b>${i + 1}. ${esc(x.q)}</b><br/><span class="muted small">띄울 화면: ${esc(x.screen)}</span></li>`).join('')}</ol>
          <p class="muted small">정리 단계를 시작하면 학생 화면은 바로 ③ 입장 나누기(사후 입장 + 이유)로 열려요. ①② 이야기를 먼저 하려면 '이전 단계'로 돌아가세요.</p></div>`}
      <div class="stack" style="margin-top:16px">${order.map((n) => panelOf[n]()).join('')}${t6AiMsgs()}</div>`;
    if ($('startClosing')) $('startClosing').onclick = () => confirm('모든 모둠을 정리 단계로 넘길까요? (진행 중인 판은 멈춰요)') && act('closing', {}, '정리 단계를 시작했어요.');
    const go = (n) => act('closing-step', { step: n });
    if ($('stepPrev')) $('stepPrev').onclick = () => go(step - 1);
    if ($('stepNext')) $('stepNext').onclick = () => go(step + 1);
    document.querySelectorAll('#t6 .step-go').forEach((b) => (b.onclick = () => go(Number(b.dataset.step))));
    if ($('sbsGroup')) $('sbsGroup').onchange = (e) => { sbsG = Number(e.target.value); sbsGame = 0; renderT6(); };
    if ($('sbsGame')) $('sbsGame').onchange = (e) => { sbsGame = Number(e.target.value); renderT6(); };
  }

  // ── T7 수업 종료 ──────────────────────────────
  function renderT7() {
    if ($('t7').dataset.code === R.code) return;
    $('t7').dataset.code = R.code;
    $('t7').innerHTML = `<div class="card coral stack center" style="max-width:640px;margin:0 auto">
        <div class="mascot">${TD.turingi('party', 120)}</div>
        <h2>수업 종료 및 기록 삭제</h2>
        <p>이 방의 모든 대화, 근거, 점수, 원칙을 서버에서 지워요.<br/>지운 기록은 되살릴 수 없어요. 필요한 화면은 먼저 캡처해 두세요.</p>
        <button class="btn coral big" id="closeRoom" type="button">🗑 수업 종료하고 기록 지우기</button>
      </div>`;
    $('closeRoom').onclick = () => {
      if (!confirm(`방 ${R.code}의 모든 기록을 지울까요? 되돌릴 수 없어요.`)) return;
      act('close-room');
    };
  }

  // 남은 시간 표시만 0.5초마다 새로 그린다
  setInterval(() => {
    if (!R || tab !== 't3') return;
    document.querySelectorAll('#t3 .gcard').forEach((card, i) => {
      const g = R.groups[i];
      const el = card.querySelector('.big-timer');
      const rem = remain(g);
      if (el && rem !== null) el.textContent = `⏱ ${Math.ceil(rem / 1000)}초`;
    });
  }, 500);

  render();
})();
