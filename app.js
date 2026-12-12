/* AI 비서실 — 웹 대시보드
 *
 * - Google 로그인 게이트 (Google Identity Services)
 * - 비서실 지시: 1회 질문, 25초 폴링, 화면에 뜨면 ack
 * - 에이전트 채팅방: 28초 피드 동기화, 3인 말풍선, 정리·되돌리기
 *
 * 비밀값은 이 파일에 없습니다. 토큰은 sessionStorage 에만 보관합니다.
 */
(() => {
  'use strict';

  const CFG = window.AI_OFFICE_CONFIG || {};
  const RELAY = String(CFG.RELAY_URL || '').replace(/\/+$/, '');
  const DIRECTIVE_POLL = Number(CFG.DIRECTIVE_POLL_MS) > 0 ? Number(CFG.DIRECTIVE_POLL_MS) : 25000;
  const ROOM_POLL = Number(CFG.ROOM_POLL_MS) > 0 ? Number(CFG.ROOM_POLL_MS) : 28000;
  const TOKEN_KEY = 'ai_office_token';
  const TURNS_KEY = 'ai_office_turns';
  const TAB_KEY = 'ai_office_tab';
  const MODE_KEY = 'ai_office_mode';
  const TARGET_KEY = 'ai_office_target';
  const TIDY_KEY = 'ai_office_tidy';

  const PEOPLE = {
    'web': { name: '나', emoji: '🙂', side: 'right', cls: 'right' },
    'pickle': { name: '피클AI', emoji: '🥒', side: 'left', cls: 'pickle' },
    'agent-room': { name: '메타 뮤즈', emoji: '🎭', side: 'left', cls: 'muse' },
  };

  const state = {
    token: sessionStorage.getItem(TOKEN_KEY) || '',
    tab: sessionStorage.getItem(TAB_KEY) === 'room' ? 'room' : 'directive',
    mode: sessionStorage.getItem(MODE_KEY) === 'meeting' ? 'meeting' : 'single',
    turns: normalizeTurns(sessionStorage.getItem(TURNS_KEY)),
    target: sessionStorage.getItem(TARGET_KEY) === 'pickle' ? 'pickle' : 'muse',
    tidy: sessionStorage.getItem(TIDY_KEY) === '1',
    items: [],
    busy: false,
    timer: null,
    lastSync: null,
  };

  const dom = {};
  const timeFmt = new Intl.DateTimeFormat('ko-KR', {
    hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Seoul',
  });
  const dayFmt = new Intl.DateTimeFormat('ko-KR', {
    month: 'long', day: 'numeric', weekday: 'short', timeZone: 'Asia/Seoul',
  });

  class ApiError extends Error {
    constructor(status, message, detail) {
      super(message);
      this.status = status;
      this.detail = detail;
    }
  }

  // ---------------------------------------------------------------- utils

  function normalizeTurns(raw) {
    const n = Number(raw);
    return n === 6 || n === 8 ? n : 4;
  }

  function person(role) {
    return PEOPLE[role] || PEOPLE['web'];
  }

  function targetRole(target) {
    return target === 'pickle' ? 'pickle' : 'agent-room';
  }

  function el(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs)) {
      if (value === null || value === undefined || value === false) continue;
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value;
      else if (key === 'dataset') Object.assign(node.dataset, value);
      else if (key.startsWith('on') && typeof value === 'function') {
        node.addEventListener(key.slice(2), value);
      } else node.setAttribute(key, value);
    }
    for (const child of [].concat(children)) {
      if (child === null || child === undefined || child === false) continue;
      node.append(child.nodeType ? child : document.createTextNode(String(child)));
    }
    return node;
  }

  function dots() {
    return el('span', { class: 'dots', 'aria-hidden': 'true' }, [
      el('i'), el('i'), el('i'),
    ]);
  }

  function timeLabel(iso) {
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? '' : timeFmt.format(date);
  }

  function dayKey(iso) {
    const date = new Date(iso);
    return Number.isNaN(date.getTime())
      ? ''
      : date.toLocaleDateString('en-CA', { timeZone: 'Asia/Seoul' });
  }

  function dayLabel(iso) {
    const key = dayKey(iso);
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Seoul' });
    const yesterday = new Date(Date.now() - 86400000)
      .toLocaleDateString('en-CA', { timeZone: 'Asia/Seoul' });
    if (key === today) return '오늘';
    if (key === yesterday) return '어제';
    return dayFmt.format(new Date(iso));
  }

  function stripHeader(message) {
    return String(message || '')
      .replace(/^\[자동 회의\s*\d+\s*\/\s*\d+\]\s*주제:\s*/, '')
      .split('\n\n')[0]
      .trim();
  }

  function questionOf(item) {
    if (item.meeting_id) return item.topic || stripHeader(item.message);
    return item.message;
  }

  function toast(message, ms = 3200) {
    if (!dom.toast) return;
    dom.toast.textContent = message;
    dom.toast.hidden = false;
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => { dom.toast.hidden = true; }, ms);
  }

  function setSync(kind) {
    if (!dom.syncDot) return;
    dom.syncDot.classList.remove('is-ok', 'is-busy', 'is-error');
    if (kind === 'ok') {
      dom.syncDot.classList.add('is-ok');
      dom.syncDot.textContent = '연결됨';
    } else if (kind === 'busy') {
      dom.syncDot.classList.add('is-busy');
      dom.syncDot.textContent = '동기화 중';
    } else {
      dom.syncDot.classList.add('is-error');
      dom.syncDot.textContent = '연결 오류';
    }
  }

  function authErrorText(data) {
    const detail = data && data.detail;
    if (detail === 'email_not_allowed') return '허용된 계정이 아니에요. ALLOWED_EMAILS를 확인해 주세요.';
    if (detail === 'email_not_verified') return '이메일 인증이 되지 않은 계정이에요.';
    if (detail === 'invalid_google_token') return 'Google 로그인 확인에 실패했어요. 다시 시도해 주세요.';
    return '로그인이 필요해요.';
  }

  // ------------------------------------------------------------------ api

  async function safeJson(response) {
    try { return await response.json(); } catch (_) { return null; }
  }

  async function api(path, opts = {}) {
    const { method = 'GET', body = null, auth = true, on401 = 'logout' } = opts;
    const headers = { Accept: 'application/json' };
    if (body !== null) headers['Content-Type'] = 'application/json';
    if (auth && state.token) headers.Authorization = `Bearer ${state.token}`;

    let response;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25000);
    try {
      response = await fetch(`${RELAY}${path}`, {
        method,
        headers,
        body: body === null ? undefined : JSON.stringify(body),
        cache: 'no-store',
        signal: controller.signal,
      });
    } catch (_) {
      throw new ApiError(0, '서버에 연결하지 못했어요. 잠시 뒤 다시 시도할게요.');
    } finally {
      clearTimeout(timer);
    }

    if (response.status === 401) {
      const data = await safeJson(response);
      if (on401 === 'logout') logout('세션이 만료됐어요. 다시 로그인해 주세요.');
      throw new ApiError(401, authErrorText(data), data && data.detail);
    }
    if (response.status === 429) {
      const retry = response.headers.get('Retry-After') || '60';
      throw new ApiError(429, `요청이 잠깐 많아요. ${retry}초 뒤에 다시 시도할게요.`);
    }
    if (!response.ok) {
      const data = await safeJson(response);
      throw new ApiError(response.status, `요청을 처리하지 못했어요 (${response.status})`, data && data.detail);
    }
    return response.json();
  }

  // --------------------------------------------------------------- login

  function showGate(message) {
    dom.gate.hidden = false;
    dom.app.hidden = true;
    gateError(message || '');
    renderConfigWarn();
  }

  function hideGate() {
    dom.gate.hidden = true;
    dom.app.hidden = false;
  }

  function gateError(message) {
    if (dom.gateError) dom.gateError.textContent = message || '';
  }

  function logout(reason) {
    clearTimeout(state.timer);
    state.token = '';
    state.items = [];
    sessionStorage.removeItem(TOKEN_KEY);
    showGate(reason && reason !== 'manual' ? reason : '');
    initGoogle(true);
  }

  function initGoogle(force) {
    if (!dom.googleBtn) return;
    if (!CFG.GOOGLE_CLIENT_ID) {
      dom.googleBtn.replaceChildren();
      renderConfigWarn();
      return;
    }
    if (force) dom.googleBtn.replaceChildren();
    if (dom.googleBtn.dataset.ready === '1' && !force) return;

    let tries = 0;
    const attempt = () => {
      const gis = window.google && window.google.accounts && window.google.accounts.id;
      if (gis) {
        try {
          gis.initialize({
            client_id: CFG.GOOGLE_CLIENT_ID,
            callback: onCredential,
            ux_mode: 'popup',
            auto_select: false,
            cancel_on_tap_outside: true,
          });
          gis.renderButton(dom.googleBtn, {
            type: 'standard',
            theme: 'filled_black',
            size: 'large',
            shape: 'pill',
            text: 'signin_with',
            logo_alignment: 'center',
            locale: 'ko',
          });
          dom.googleBtn.dataset.ready = '1';
        } catch (_) {
          gateError('Google 로그인을 초기화하지 못했어요. 새로고침해 주세요.');
        }
        return;
      }
      if (++tries > 40) {
        gateError('Google 로그인 스크립트를 불러오지 못했어요. 새로고침해 주세요.');
        return;
      }
      setTimeout(attempt, 200);
    };
    attempt();
  }

  function onCredential(response) {
    if (!response || !response.credential) {
      gateError('Google 로그인 응답이 비어 있어요. 다시 시도해 주세요.');
      return;
    }
    loginWithGoogle(response.credential);
  }

  async function loginWithGoogle(credential) {
    gateError('로그인 확인 중…');
    try {
      const data = await api('/api/auth/google', {
        method: 'POST',
        body: { id_token: credential },
        auth: false,
        on401: 'throw',
      });
      state.token = data.token;
      sessionStorage.setItem(TOKEN_KEY, data.token);
      gateError('');
      await enterApp();
    } catch (error) {
      gateError(error.message || '로그인하지 못했어요.');
    }
  }

  function renderConfigWarn() {
    const box = dom.configWarn;
    if (!box) return;
    const missing = [];
    if (!CFG.RELAY_URL) missing.push('RELAY_URL');
    if (!CFG.GOOGLE_CLIENT_ID) missing.push('GOOGLE_CLIENT_ID');
    if (!missing.length) { box.hidden = true; box.replaceChildren(); return; }
    box.hidden = false;
    box.replaceChildren(
      el('div', { class: 'config-warn' }, [
        el('strong', { text: '설정이 아직 비어 있어요. ' }),
        el('span', { text: `${missing.join(' · ')} 값을 config.js에 넣어 주세요.` }),
        el('br'),
        el('code', { text: 'ai-office-web/config.js' }),
      ]),
    );
  }

  // --------------------------------------------------------------- boot

  function cacheDom() {
    dom.gate = document.getElementById('gate');
    dom.app = document.getElementById('app');
    dom.googleBtn = document.getElementById('google-btn');
    dom.gateError = document.getElementById('gate-error');
    dom.configWarn = document.getElementById('config-warn');
    dom.syncDot = document.getElementById('sync-dot');
    dom.logoutBtn = document.getElementById('logout-btn');
    dom.tabDirective = document.getElementById('tab-directive');
    dom.tabRoom = document.getElementById('tab-room');
    dom.viewDirective = document.getElementById('view-directive');
    dom.viewRoom = document.getElementById('view-room');
    dom.directiveList = document.getElementById('directive-list');
    dom.directiveCount = document.getElementById('directive-count');
    dom.directiveUpdated = document.getElementById('directive-updated');
    dom.roomList = document.getElementById('room-list');
    dom.roomCount = document.getElementById('room-count');
    dom.roomSub = document.getElementById('room-sub');
    dom.activeMeeting = document.getElementById('active-meeting');
    dom.tidyBtn = document.getElementById('tidy-btn');
    dom.undoBtn = document.getElementById('undo-btn');
    dom.statusLine = document.getElementById('status-line');
    dom.statusText = document.getElementById('status-text');
    dom.modeSingle = document.getElementById('mode-single');
    dom.modeMeeting = document.getElementById('mode-meeting');
    dom.turnsRow = document.getElementById('turns-row');
    dom.message = document.getElementById('message');
    dom.send = document.getElementById('send');
    dom.composerHint = document.getElementById('composer-hint');
    dom.toast = document.getElementById('toast');
    dom.targets = Array.from(document.querySelectorAll('.target'));
    dom.turnPills = Array.from(document.querySelectorAll('.pill[data-turns]'));
    dom.tabs = [dom.tabDirective, dom.tabRoom];
  }

  function bindEvents() {
    dom.tabs.forEach((tab) => {
      tab.addEventListener('click', () => setTab(tab.dataset.tab));
    });

    dom.targets.forEach((button) => {
      button.addEventListener('click', () => setTarget(button.dataset.target));
    });

    [dom.modeSingle, dom.modeMeeting].forEach((button) => {
      button.addEventListener('click', () => setMode(button.dataset.mode));
    });

    dom.turnPills.forEach((pill) => {
      pill.addEventListener('click', () => setTurns(Number(pill.dataset.turns)));
    });

    dom.send.addEventListener('click', send);
    dom.message.addEventListener('input', () => {
      autoGrow();
      syncSendState();
    });
    dom.message.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        send();
      }
    });

    dom.tidyBtn.addEventListener('click', () => setTidy(true));
    dom.undoBtn.addEventListener('click', () => setTidy(false));
    dom.logoutBtn.addEventListener('click', () => logout('manual'));

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && state.token) {
        refresh({ quiet: true }).catch(ignoreAuth);
      }
    });
  }

  function ignoreAuth(error) {
    if (error && error.status === 401) return;
    if (error) setSync('error');
  }

  function applyStored() {
    setTab(state.tab, { silent: true });
    setMode(state.mode, { silent: true });
    setTurns(state.turns, { silent: true });
    setTarget(state.target, { silent: true });
  }

  function init() {
    cacheDom();
    bindEvents();
    applyStored();
    renderConfigWarn();
    if (state.token) {
      enterApp();
    } else {
      showGate();
      initGoogle();
    }
  }

  async function enterApp() {
    hideGate();
    setSync('busy');
    try {
      await refresh({ quiet: true });
    } catch (error) {
      if (error.status === 401) return;
      setSync('error');
      toast(error.message);
    }
    scrollRoomToEnd();
    schedulePoll();
  }

  // --------------------------------------------------------------- data

  async function refresh() {
    if (!state.token) return;
    setSync('busy');
    const data = await api('/api/muse-chat/feed?limit=200');
    state.items = Array.isArray(data.items) ? data.items : [];
    state.lastSync = data.server_time || new Date().toISOString();
    render();
    setSync('ok');
    ackVisible();
  }

  function schedulePoll() {
    clearTimeout(state.timer);
    if (!state.token) return;
    const delay = state.tab === 'room' ? ROOM_POLL : DIRECTIVE_POLL;
    state.timer = setTimeout(tick, delay);
  }

  async function tick() {
    if (!state.token) return;
    if (!document.hidden) {
      try {
        await refresh({ quiet: true });
      } catch (error) {
        ignoreAuth(error);
      }
    }
    schedulePoll();
  }

  async function ackVisible() {
    if (!state.token) return;
    const visible = state.tab === 'room'
      ? state.items.filter((i) => (i.meeting_id || i.kind === 'signal')
          && i.status === 'done' && !i.acked && i.reply !== undefined)
      : state.items.filter((i) => i.kind === 'turn' && !i.meeting_id
          && i.status === 'done' && !i.acked);
    const ids = visible.slice(0, 100).map((i) => i.id);
    if (!ids.length) return;
    ids.forEach((id) => {
      const item = state.items.find((x) => x.id === id);
      if (item) item.acked = true;
    });
    try {
      await api('/api/muse-chat/ack', { method: 'POST', body: { ids } });
    } catch (_) {
      // 다음 폴링에서 다시 시도한다.
    }
  }

  async function send() {
    const text = dom.message.value.trim();
    if (!text || state.busy || !state.token) return;
    state.busy = true;
    dom.send.disabled = true;
    try {
      if (state.mode === 'meeting') {
        await api('/api/muse-chat/send', {
          method: 'POST',
          body: { message: text, meeting_turns: state.turns },
        });
        setTab('room', { silent: true });
        toast(`🤝 ${state.turns}턴 회의를 시작했어요. 답변을 기다릴게요.`);
      } else {
        const role = targetRole(state.target);
        await api('/api/muse-chat/send', {
          method: 'POST',
          body: { message: text, target: state.target, meeting_turns: 1 },
        });
        setTab('directive', { silent: true });
        toast(`${person(role).emoji} ${person(role).name}에게 전달했어요.`);
      }
      dom.message.value = '';
      autoGrow();
      await refresh();
      switchTabUI();
      scrollRoomToEnd();
    } catch (error) {
      toast(error.message);
    } finally {
      state.busy = false;
      syncSendState();
      dom.message.focus();
      schedulePoll();
    }
  }

  // --------------------------------------------------------------- render

  function render() {
    renderTabs();
    renderDirective();
    renderActiveMeeting();
    renderRoom();
    renderStatus();
    renderTidyButtons();
    renderComposer();
  }

  function renderTabs() {
    const singlePending = state.items.filter(
      (i) => i.kind === 'turn' && !i.meeting_id && i.status === 'pending',
    ).length;
    const roomPending = state.items.filter(
      (i) => (i.meeting_id || i.kind === 'signal') && i.status === 'pending',
    ).length;

    if (singlePending) {
      dom.directiveCount.hidden = false;
      dom.directiveCount.textContent = String(singlePending);
    } else {
      dom.directiveCount.hidden = true;
    }

    if (roomPending) {
      dom.roomCount.hidden = false;
      dom.roomCount.textContent = String(roomPending);
    } else {
      dom.roomCount.hidden = true;
    }

    dom.directiveUpdated.textContent = state.lastSync ? `마지막 ${timeLabel(state.lastSync)}` : '';
  }

  function emptyState(icon, title, sub) {
    return el('div', { class: 'empty' }, [
      el('div', { class: 'e-icon', 'aria-hidden': 'true', text: icon }),
      el('div', { class: 'e-title', text: title }),
      el('div', { class: 'e-sub', text: sub }),
    ]);
  }

  function renderDirective() {
    const items = state.items
      .filter((i) => i.kind === 'turn' && !i.meeting_id)
      .slice(-20)
      .reverse();

    dom.directiveList.replaceChildren();
    if (!items.length) {
      dom.directiveList.append(
        emptyState('🗂️', '아직 지시가 없어요', '아래에서 1회 질문을 골라 한 번만 물어보세요.'),
      );
      return;
    }

    for (const item of items) {
      const agent = person(item.source);
      const top = el('div', { class: 'instr-top' }, [
        el('span', { class: 'to' }, [el('span', { text: agent.emoji }), `${agent.name}에게`]),
        el('span', { class: 'dot' }),
        el('time', { text: timeLabel(item.created_at) }),
        el('span', { class: 'spacer' }),
        el('span', { class: 'check', text: item.acked ? '확인함' : '' }),
      ]);

      const answer = item.status === 'done' && item.reply
        ? el('div', { class: 'instr-a', dataset: { agent: item.source }, text: item.reply })
        : el('div', { class: 'instr-a pending' }, [dots(), el('span', { text: '답변 준비 중' })]);

      dom.directiveList.append(
        el('article', { class: 'instr' }, [
          top,
          el('div', { class: 'instr-q', text: item.message }),
          answer,
        ]),
      );
    }
  }

  function renderActiveMeeting() {
    const meetings = state.items.filter((i) => i.meeting_id && i.status === 'pending');
    dom.activeMeeting.replaceChildren();
    if (!meetings.length) return;
    const last = meetings[meetings.length - 1];
    const agent = person(last.source);
    dom.activeMeeting.append(
      el('button', {
        class: 'meeting-card',
        type: 'button',
        onclick: () => setTab('room'),
      }, [
        el('span', { class: 'mc-icon', 'aria-hidden': 'true', text: '🤝' }),
        el('span', { class: 'mc-body' }, [
          el('span', { class: 'mc-title', text: `진행 중인 회의 · ${last.turn_index}/${last.max_turns}턴` }),
          el('span', { class: 'mc-sub', text: `${agent.emoji} ${agent.name} 차례 · ${last.topic || ''}` }),
        ]),
        el('span', { class: 'mc-go', text: '보기 →' }),
      ]),
    );
  }

  function renderRoom() {
    const list = dom.roomList;
    list.replaceChildren();
    const items = state.items
      .filter((i) => i.meeting_id || i.kind === 'signal')
      .slice(-200);

    if (!items.length) {
      list.append(
        emptyState('🤝', '회의방이 비어 있어요', '아래에서 🤝 자동 회의를 켜고 주제를 던져 보세요.'),
      );
      dom.roomSub.textContent = '28초마다 동기화';
      return;
    }

    let hiddenBadges = 0;
    if (state.tidy) {
      hiddenBadges = items.filter((i) => i.meeting_id && i.turn_index > 1).length;
      if (hiddenBadges) {
        list.append(el('div', { class: 'tidy-note' }, [
          `중계 배지 ${hiddenBadges}건을 접어 뒀어요 · 되돌리기로 펼치기`,
        ]));
      }
    }

    let lastDay = '';
    for (const item of items) {
      const key = dayKey(item.created_at);
      if (key && key !== lastDay) {
        list.append(el('div', { class: 'day-sep', text: dayLabel(item.created_at) }));
        lastDay = key;
      }

      if (item.kind === 'signal') {
        list.append(bubbleRow(item.source, item.message, item.created_at, null));
        continue;
      }

      if (!item.meeting_id) continue;

      if (item.turn_index <= 1) {
        list.append(bubbleRow('web', questionOf(item), item.created_at, `회의 1/${item.max_turns}`));
      } else if (!state.tidy) {
        list.append(relayBadge(item));
      }

      if (item.status === 'done' && item.reply) {
        list.append(bubbleRow(
          item.source,
          item.reply,
          item.replied_at || item.created_at,
          `회의 ${item.turn_index}/${item.max_turns}`,
        ));
      }
    }

    const pending = items.filter((i) => i.status === 'pending');
    if (pending.length) {
      const last = pending[pending.length - 1];
      const agent = person(last.source);
      list.append(el('div', { class: 'typing' }, [
        dots(),
        el('span', { text: `다음 답변을 기다려요 · ${agent.name}` }),
      ]));
    }

    dom.roomSub.textContent = state.lastSync
      ? `28초마다 동기화 · 마지막 ${timeLabel(state.lastSync)}`
      : '28초마다 동기화';
  }

  function bubbleRow(role, text, createdAt, tag) {
    const agent = person(role);
    const right = agent.side === 'right';
    const rowClass = right ? 'row right' : `row left ${agent.cls}`;
    const children = [];

    if (!right) {
      children.push(el('div', { class: 'avatar', 'aria-hidden': 'true', text: agent.emoji }));
    }

    children.push(el('div', { class: 'bubble-wrap' }, [
      el('div', { class: 'who' }, [
        el('span', { text: agent.name }),
        tag ? el('span', { class: 'turn-tag', text: tag }) : null,
      ]),
      el('div', { class: 'bubble', text: String(text || '') }),
      el('div', { class: 'meta', text: timeLabel(createdAt) }),
    ]));

    return el('div', { class: rowClass }, children);
  }

  function relayBadge(item) {
    const agent = person(item.source);
    const done = item.status === 'done';
    return el('div', {
      class: `relay-badge${done ? ' is-done' : ''}`,
      role: 'note',
    }, [
      el('span', { 'aria-hidden': 'true', text: '🤝' }),
      el('b', { text: `회의 ${item.turn_index}/${item.max_turns}` }),
      el('span', { class: 'to', text: `· ${agent.name}에게 ${done ? '전달됨' : '전달 중'}` }),
    ]);
  }

  function renderStatus() {
    const pending = state.tab === 'room'
      ? state.items.filter((i) => i.meeting_id && i.status === 'pending')
      : state.items.filter((i) => i.kind === 'turn' && !i.meeting_id && i.status === 'pending');

    if (!pending.length) {
      dom.statusLine.hidden = true;
      return;
    }
    const last = pending[pending.length - 1];
    const agent = person(last.source);
    dom.statusLine.hidden = false;
    dom.statusLine.classList.remove('is-done');
    dom.statusText.textContent = `다음 답변을 기다려요 · ${agent.emoji} ${agent.name}`;
  }

  function renderTidyButtons() {
    dom.tidyBtn.disabled = state.tidy;
    dom.undoBtn.disabled = !state.tidy;
    dom.tidyBtn.textContent = state.tidy ? '정리됨' : '정리';
  }

  function renderComposer() {
    const meeting = state.mode === 'meeting';
    dom.turnsRow.hidden = !meeting;

    if (meeting) {
      dom.message.placeholder = '회의 주제를 입력하세요';
      dom.composerHint.textContent =
        `🤝 피클AI ↔ 메타 뮤즈가 ${state.turns}턴 동안 번갈아 토론해요. 끝나면 채팅방에 쌓여요.`;
    } else {
      const agent = person(targetRole(state.target));
      dom.message.placeholder = '예: 이번 주 금요일 인천 날씨 어때?';
      dom.composerHint.textContent =
        `💬 ${agent.name}에게 한 번만 물어봐요. 답변은 25초마다 새로 확인해요.`;
    }
    syncSendState();
  }

  function syncSendState() {
    const empty = !dom.message.value.trim();
    dom.send.disabled = empty || state.busy;
  }

  function autoGrow() {
    dom.message.style.height = 'auto';
    dom.message.style.height = `${Math.min(dom.message.scrollHeight, 112)}px`;
  }

  // --------------------------------------------------------------- ui state

  function setTab(tab, opts = {}) {
    state.tab = tab === 'room' ? 'room' : 'directive';
    sessionStorage.setItem(TAB_KEY, state.tab);
    switchTabUI();
    if (!opts.silent && state.token) {
      refresh().catch(ignoreAuth);
    }
    schedulePoll();
  }

  function switchTabUI() {
    const room = state.tab === 'room';
    dom.tabDirective.classList.toggle('is-active', !room);
    dom.tabDirective.setAttribute('aria-selected', String(!room));
    dom.tabRoom.classList.toggle('is-active', room);
    dom.tabRoom.setAttribute('aria-selected', String(room));
    dom.viewDirective.hidden = room;
    dom.viewRoom.hidden = !room;
    renderStatus();
    if (room) requestAnimationFrame(scrollRoomToEnd);
  }

  function scrollRoomToEnd() {
    if (state.tab !== 'room' || !dom.viewRoom) return;
    dom.viewRoom.scrollTop = dom.viewRoom.scrollHeight;
  }

  function setMode(mode, opts = {}) {
    state.mode = mode === 'meeting' ? 'meeting' : 'single';
    sessionStorage.setItem(MODE_KEY, state.mode);
    const meeting = state.mode === 'meeting';
    dom.modeSingle.classList.toggle('is-active', !meeting);
    dom.modeMeeting.classList.toggle('is-active', meeting);
    renderComposer();
    if (!opts.silent) dom.message.focus();
  }

  function setTurns(turns, opts = {}) {
    state.turns = normalizeTurns(turns);
    sessionStorage.setItem(TURNS_KEY, String(state.turns));
    dom.turnPills.forEach((pill) => {
      const on = Number(pill.dataset.turns) === state.turns;
      pill.classList.toggle('is-active', on);
      pill.setAttribute('aria-pressed', String(on));
    });
    renderComposer();
  }

  function setTarget(target, opts = {}) {
    state.target = target === 'pickle' ? 'pickle' : 'muse';
    sessionStorage.setItem(TARGET_KEY, state.target);
    dom.targets.forEach((button) => {
      const on = button.dataset.target === state.target;
      button.classList.toggle('is-active', on);
      button.setAttribute('aria-checked', String(on));
    });
    renderComposer();
  }

  function setTidy(on) {
    state.tidy = Boolean(on);
    sessionStorage.setItem(TIDY_KEY, state.tidy ? '1' : '0');
    renderRoom();
    renderTidyButtons();
  }

  // --------------------------------------------------------------- start

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
