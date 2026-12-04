// 놀이 방법 문서: 사람 인증 예시, 'AI 마피아 입력' 체험, 하나·둘·셋
(function () {
  const $ = (id) => document.getElementById(id);
  $('heroMascot').innerHTML = TD.turingi('think', 150);
  $('endMascot').innerHTML = TD.turingi('wink', 90);

  // 사람 인증 예시
  document.querySelectorAll('[data-cap]').forEach((b) => {
    b.onclick = () => {
      document.querySelectorAll('[data-cap]').forEach((x) => x.classList.toggle('on', x === b));
      $('capNote').textContent = b.dataset.cap === 'yes' ? '✔ 인증 완료 — 당신은 이번 판의 AI 로봇입니다. (쉿)' : '✔ 인증 완료 — 당신은 사람입니다. 숨은 AI를 찾아보세요.';
    };
  });

  // AI 마피아 입력 체험: 무슨 키를 눌러도 정해진 문장이 한두 글자씩 채워진다
  const lines = [
    '아 나도 비슷한 거 있어 ㅋㅋ 발표하다가 선생님을 엄마라고 불렀어',
    '그거 진짜 민망했겠다 나도 그런 적 있어서 공감돼',
    '체육시간에 바지 거꾸로 입고 나갔는데 끝날 때까지 몰랐음',
  ];
  let li = 0;
  let pos = 0;
  let presses = 0;
  const box = $('tryBox');
  const text = () => [...lines[li % lines.length]];
  function paint() {
    const t = text();
    $('tryText').textContent = t.slice(0, pos).join('');
    $('tryPh').style.display = pos ? 'none' : '';
    $('trySend').disabled = pos < t.length;
    if (pos >= t.length) $('tryFoot').textContent = `다 채워졌어요. 키를 ${presses}번 눌렀네요. 이제 전송!`;
    else if (presses) $('tryFoot').textContent = '쓰는 척, 잘하고 있어요. 계속 두드려요.';
  }
  function tap() {
    const t = text();
    if (pos >= t.length) return;
    presses++;
    pos = Math.min(t.length, pos + 1 + (Math.random() < 0.45 ? 1 : 0));
    box.classList.remove('tap');
    void box.offsetWidth;
    box.classList.add('tap');
    paint();
  }
  box.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.key === 'Tab') return;
    e.preventDefault();
    tap();
  });
  // 터치 화면: 칸을 톡톡 두드려도 된다
  box.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch' || document.activeElement === box) tap();
  });
  $('trySend').onclick = () => {
    const m = document.createElement('div');
    m.className = 'r-msg me';
    m.innerHTML = `<span class="r-nick">나 (AI 마피아)</span><span class="r-bubble">${TD.esc(lines[li % lines.length])}</span>`;
    $('tryLog').appendChild(m);
    const all = $('tryLog').querySelectorAll('.r-msg.me');
    if (all.length > 2) all[0].remove();
    li++;
    pos = 0;
    presses = 0;
    $('tryFoot').textContent = '보냈어요. 친구들 눈에는 그냥 내가 쓴 말이에요. 한 번 더 해 볼까요?';
    paint();
    box.focus();
  };
  paint();
  $('tryFoot').textContent = '무슨 키를 눌러도 정해진 글자가 나와요.';

  // 하나, 둘, 셋: 화면에 들어오면 한 번 센다
  const count = document.querySelector('.r-count');
  const io = new IntersectionObserver((es) => {
    es.forEach((e) => {
      if (e.isIntersecting) {
        count.classList.remove('go');
        void count.offsetWidth;
        count.classList.add('go');
      } else count.classList.remove('go');
    });
  }, { threshold: 0.8 });
  io.observe(count);
})();
