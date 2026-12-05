import { icon } from './icons.js?v=morning-1';
import { initMorningBackup } from './morning-backup.js';

const storageKey = 'haru.morning.v1';
const reminderId = 'haru.morning.task';
const defaultWake = '07:00';
const defaultReminder = '09:00';
const dayLabel = new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric', weekday: 'long' });
const historyLabel = new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric', weekday: 'short' });
const clockLabel = new Intl.DateTimeFormat('ko-KR', { hour: 'numeric', minute: '2-digit' });
const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const pad = (number) => String(number).padStart(2, '0');

function dayKey(date) {
  return [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-');
}

function civilDate(key, time = '12:00') {
  const [year, month, day] = key.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  return new Date(year, month - 1, day, hour, minute);
}

function shiftDay(key, amount) {
  const date = civilDate(key);
  date.setDate(date.getDate() + amount);
  return dayKey(date);
}

function localTime(date) {
  return pad(date.getHours()) + ':' + pad(date.getMinutes());
}

function minutes(time) {
  const [hour, minute] = time.split(':').map(Number);
  return hour * 60 + minute;
}

function readState() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (saved?.days && Array.isArray(saved.routines)) {
      return { wake: defaultWake, reminderTime: defaultReminder, pendingReminder: null, ...saved };
    }
  } catch {}
  return { wake: defaultWake, reminderTime: defaultReminder, pendingReminder: null, routines: [], days: {} };
}

function make(tag, className, content) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (content !== undefined) element.textContent = content;
  return element;
}

function button(className, label, action) {
  const element = make('button', className, label);
  element.type = 'button';
  element.addEventListener('click', action);
  return element;
}

function glyph(name, size = 17) {
  const element = make('span', 'morning-glyph');
  element.setAttribute('aria-hidden', 'true');
  element.innerHTML = icon(name, size);
  return element;
}

function chart(days, today, wake) {
  const keys = Array.from({ length: 7 }, (_, index) => shiftDay(today, index - 6));
  const visitMinutes = keys.map((key) => days[key]?.visit?.time).map((time) => time ? minutes(time) : null);
  const recorded = visitMinutes.filter((value) => value !== null);
  const goal = minutes(wake);
  const bottom = Math.max(1, Math.floor((Math.min(goal, ...recorded) - 20) / 60)) * 60;
  const top = Math.min(1440, Math.max(bottom + 120, Math.ceil((Math.max(goal, ...recorded) + 20) / 60) * 60));
  const min = Math.min(bottom, goal, ...recorded);
  const position = (value) => (value - min) / (top - min) * 100;

  const figure = make('figure', 'morning-chart');
  const caption = make('figcaption', 'morning-chart-caption', '첫 접속 시각');
  caption.append(make('span', 'morning-chart-key', '기상 기준 ' + wake));
  figure.append(caption);
  const graph = make('div', 'morning-plot');
  graph.setAttribute('aria-hidden', 'true');
  const axis = make('div', 'morning-plot-axis');
  const format = (value) => pad(Math.floor(value / 60)) + ':' + pad(value % 60);
  axis.append(make('span', '', format(min)), make('span', '', format(top)));
  const plot = make('div', 'morning-plot-grid');
  const guide = make('div', 'morning-plot-goal');
  guide.style.top = position(goal) + '%';
  plot.append(guide);
  for (const [index, value] of visitMinutes.entries()) {
    if (value === null) continue;
    const dot = make('span', 'morning-plot-dot');
    dot.style.left = (index + 0.5) / 7 * 100 + '%';
    dot.style.top = position(value) + '%';
    plot.append(dot);
  }
  graph.append(axis, plot);
  figure.append(graph);
  const week = make('ol', 'morning-week');
  for (const [index, key] of keys.entries()) {
    const day = civilDate(key);
    const time = visitMinutes[index] === null ? '—' : days[key].visit.time;
    const item = make('li', key === today ? 'morning-week-today' : '');
    const date = make('time', '', (day.getMonth() + 1) + '/' + day.getDate());
    date.dateTime = key;
    date.setAttribute('aria-label', dayLabel.format(day));
    const value = make('span', '', time);
    if (time === '—') value.setAttribute('aria-label', '기록 없음');
    item.append(date, value);
    week.append(item);
  }
  figure.append(week);
  return figure;
}

export function initMorning(container = document.querySelector('#morning')) {
  if (!container) return { open() {}, recordVisit() {} };
  let state = readState();
  let visibleDay = dayKey(new Date());
  let requestedReminder = null;
  let retryReminder = false;
  let statusText = '';
  let storageError = false;
  let rolloverTimer;

  const ios = window.webkit?.messageHandlers?.haruMorningReminder;
  const android = /\bHaruMorning\b/.test(navigator.userAgent);
  const nativeReminders = Boolean(ios || android);

  container.innerHTML = `
    <div class="morning-shell">
      <section class="morning-welcome" aria-labelledby="morning-today-title">
        <div>
          <p class="morning-date" data-morning-date></p>
          <h2 id="morning-today-title">오늘의 아침</h2>
          <p class="morning-attendance" data-morning-attendance></p>
        </div>
        <span class="morning-welcome-art" aria-hidden="true"></span>
      </section>
      <div class="morning-columns">
        <section class="morning-card" aria-labelledby="morning-tasks-title">
          <h2 id="morning-tasks-title">오늘의 할 일</h2>
          <div class="morning-task-section">
            <h3>아침 루틴</h3>
            <ul class="morning-routines" aria-label="아침 루틴" data-morning-routines></ul>
            <form class="morning-add" data-morning-routine-form>
              <label class="morning-sr-only" for="morning-routine">루틴 이름</label>
              <input id="morning-routine" name="routine" placeholder="새 루틴 이름" maxlength="60" required>
              <button class="morning-secondary" type="submit">추가</button>
            </form>
          </div>
          <div class="morning-task-section">
            <h3>오늘 꼭 할 일</h3>
            <div data-morning-task></div>
            <form class="morning-task-form" data-morning-task-form>
              <label class="morning-sr-only" for="morning-intention">오늘 꼭 할 일</label>
              <input id="morning-intention" name="intention" placeholder="오늘 꼭 하고 싶은 한 가지" maxlength="120" required>
              <div class="morning-reminder-row">
                <label class="morning-check"><input name="reminder" type="checkbox"> 알림 받기</label>
                <label class="morning-sr-only" for="morning-reminder-time">알림 시각</label>
                <input id="morning-reminder-time" name="reminderTime" type="time" required>
              </div>
              <p class="morning-note" data-morning-reminder-status></p>
              <button class="morning-primary" type="submit">할 일 저장</button>
              <button class="morning-secondary" type="button" data-morning-cancel hidden>취소</button>
            </form>
          </div>
        </section>
        <div class="morning-stack">
          <section class="morning-card" aria-labelledby="morning-history-title">
            <div class="morning-section-heading">
              <h2 id="morning-history-title">최근 7일</h2>
              <p data-morning-consecutive></p>
            </div>
            <div data-morning-chart></div>
          </section>
          <section class="morning-card" aria-labelledby="morning-timeline-title">
            <h2 id="morning-timeline-title">아침 타임라인</h2>
            <div data-morning-timeline></div>
            <button class="morning-secondary morning-more" type="button" data-morning-more hidden>기록 더 보기</button>
          </section>
        </div>
      </div>
      <details class="morning-card morning-settings">
        <summary>아침 설정</summary>
        <form class="morning-settings-form" data-morning-settings>
          <label for="morning-wake">기상 기준 시각</label>
          <p class="morning-note" id="morning-wake-note">매일 이 시각 이후 앱을 처음 열면 자동으로 기록해요.</p>
          <div>
            <input id="morning-wake" name="wake" type="time" aria-describedby="morning-wake-note" required>
            <button class="morning-primary" type="submit">기준 저장</button>
          </div>
        </form>
      </details>
      <details class="morning-card morning-settings" data-morning-backup>
        <summary>아침 기록 백업</summary>
        <p class="morning-note">출석, 루틴, 할 일과 설정을 백업 파일로 저장해요. 파일 앱에서 iCloud Drive나 Google Drive를 선택할 수 있어요.</p>
        <div class="morning-backup-actions">
          <button type="button" class="morning-secondary" data-backup-export>백업 저장</button>
          <button type="button" class="morning-secondary" data-backup-import>백업 파일 열기</button>
          <input type="file" accept=".json,application/json" hidden>
        </div>
        <div data-backup-confirmation hidden>
          <p class="morning-note">복원하면 이 기기의 아침 기록과 설정이 백업 파일의 내용으로 바뀌어요.</p>
          <div class="morning-backup-actions">
            <button type="button" class="morning-secondary" data-backup-cancel>취소</button>
            <button type="button" class="morning-primary" data-backup-restore>복원하기</button>
          </div>
        </div>
        <p class="morning-note" role="status"></p>
      </details>
      <p class="morning-status" role="status" data-morning-status></p>
    </div>`;

  const find = (name) => container.querySelector('[data-morning-' + name + ']');
  const routineForm = find('routine-form');
  const taskForm = find('task-form');
  const settingsForm = find('settings');
  const reminderTime = taskForm.elements.reminderTime;
  const reminderToggle = taskForm.elements.reminder;
  const taskInput = taskForm.elements.intention;
  let editing = false;
  let historyLimit = 7;

  function todayData() {
    return state.days[visibleDay] ||= { routineChecks: {}, events: [] };
  }

  function persist(message = '') {
    try {
      localStorage.setItem(storageKey, JSON.stringify(state));
      storageError = false;
    } catch {
      storageError = true;
    }
    find('status').textContent = storageError ? '이 기기에 기록을 저장할 수 없어요.' : message;
  }

  function log(kind, label, now = new Date()) {
    todayData().events.push({ kind, label, at: now.toISOString() });
  }

  function currentRun() {
    let key = state.days[visibleDay]?.visit ? visibleDay : shiftDay(visibleDay, -1);
    let count = 0;
    while (state.days[key]?.visit) {
      count++;
      key = shiftDay(key, -1);
    }
    return count;
  }

  function completeButton(label, done, action) {
    const control = button('morning-complete', '', action);
    control.setAttribute('aria-pressed', String(done));
    const mark = make('span', 'morning-mark', done ? '✓' : '');
    mark.setAttribute('aria-hidden', 'true');
    control.append(mark, make('span', '', label));
    return control;
  }

  function renderRoutines() {
    const list = find('routines');
    list.replaceChildren();
    const routines = state.routines.filter((routine) => !routine.removed);
    if (!routines.length) list.append(make('li', 'morning-note', '매일 하고 싶은 일을 루틴으로 더해 보세요.'));
    for (const routine of routines) {
      const item = make('li', 'morning-routine');
      const done = Boolean(state.days[visibleDay]?.routineChecks[routine.id]);
      const check = completeButton(routine.label, done, (event) => {
        if (ensureDay()) return;
        const checked = !todayData().routineChecks[routine.id];
        todayData().routineChecks[routine.id] = checked;
        log(checked ? 'complete' : 'undo', routine.label);
        persist(checked ? '루틴을 완료했어요.' : '루틴 완료를 취소했어요.');
        event.currentTarget.setAttribute('aria-pressed', String(checked));
        event.currentTarget.firstElementChild.textContent = checked ? '✓' : '';
        renderTimeline();
      });
      const remove = button('morning-icon-button', '×', () => {
        routine.removed = true;
        persist('루틴을 삭제했어요.');
        renderRoutines();
        routineForm.elements.routine.focus();
      });
      remove.setAttribute('aria-label', routine.label + ' 루틴 삭제');
      item.append(check, remove);
      list.append(item);
    }
  }

  function renderTask({ reset = false } = {}) {
    const task = state.days[visibleDay]?.task;
    const area = find('task');
    if (reset) {
      taskInput.value = task?.label || '';
      reminderToggle.checked = Boolean(task?.reminder) && nativeReminders;
      reminderTime.value = task?.reminder || state.reminderTime;
      reminderTime.disabled = !reminderToggle.checked;
    }
    area.replaceChildren();
    area.hidden = !task || editing;
    taskForm.hidden = Boolean(task) && !editing;
    find('cancel').hidden = !task;
    reminderToggle.disabled = !nativeReminders;
    if (task && !editing) {
      const row = make('div', 'morning-task');
      const check = completeButton(task.label, task.done, () => {
        if (ensureDay()) return;
        task.done = !task.done;
        log(task.done ? 'complete' : 'undo', task.label);
        persist(task.done ? '할 일을 완료했어요.' : '할 일 완료를 취소했어요.');
        statusText = '';
        reconcileReminder();
        renderTask();
        area.querySelector('.morning-complete')?.focus();
        renderTimeline();
      });
      const edit = button('morning-secondary', '수정', () => {
        if (ensureDay()) return;
        editing = true;
        renderTask({ reset: true });
        taskInput.focus();
      });
      edit.setAttribute('aria-label', '오늘 꼭 할 일 수정');
      row.append(check, edit);
      area.append(row);
      if (task.reminder && !task.done) {
        area.append(make('p', 'morning-note', '알림 시각 ' + task.reminder));
        const status = make('p', 'morning-note morning-native-status');
        status.setAttribute('role', 'status');
        area.append(status);
      }
    }
    paintReminderStatus();
  }

  function paintReminderStatus() {
    const nativeStatus = container.querySelector('.morning-native-status');
    if (nativeStatus) {
      const task = state.days[visibleDay].task;
      const date = civilDate(visibleDay, task.reminder);
      let persistedStatus = '';
      if (date > new Date()) {
        if (state.pendingReminder === date.toISOString()) persistedStatus = '알림을 설정했어요.';
        if (state.deniedReminder === date.toISOString()) persistedStatus = '기기의 알림 설정에서 앱 알림을 허용해 주세요.';
      }
      nativeStatus.textContent = statusText || persistedStatus;
    }
    find('reminder-status').textContent = nativeReminders
      ? (reminderToggle.checked ? '설정한 시각에 오늘의 할 일을 알려드려요.' : '')
      : '할 일 알림은 모바일 앱에서 받을 수 있어요.';
  }

  function renderTimeline() {
    const labels = { visit: '첫 접속', routine: '루틴 추가', task: '할 일 저장', complete: '완료', undo: '완료 취소' };
    const daysWithEvents = Object.keys(state.days).filter((key) => state.days[key].events?.length).sort().reverse();
    const area = find('timeline');
    area.replaceChildren();
    find('more').hidden = daysWithEvents.length <= historyLimit;
    if (!daysWithEvents.length) {
      area.append(make('p', 'morning-note morning-empty', '첫 접속과 할 일을 마친 기록이 여기에 쌓여요.'));
      return;
    }
    for (const key of daysWithEvents.slice(0, historyLimit)) {
      const day = civilDate(key);
      const heading = make('h3', 'morning-timeline-date', key === visibleDay ? '오늘' : historyLabel.format(day));
      const events = make('ol', 'morning-timeline');
      for (const event of [...state.days[key].events].sort((a, b) => a.at.localeCompare(b.at))) {
        const date = new Date(event.at);
        const entry = make('li', 'morning-event');
        const time = make('time', '', event.time || clockLabel.format(date));
        time.dateTime = event.at;
        const copy = make('div', 'morning-event-copy');
        copy.append(make('strong', '', labels[event.kind]));
        if (event.label) copy.append(make('span', '', event.label));
        entry.append(time, copy);
        events.append(entry);
      }
      area.append(heading, events);
    }
  }

  function renderHistory() {
    const visit = state.days[visibleDay]?.visit;
    find('date').textContent = dayLabel.format(civilDate(visibleDay));
    const attendance = find('attendance');
    if (visit) {
      attendance.replaceChildren('첫 접속 ', make('strong', '', visit.time));
    } else {
      attendance.textContent = state.wake + ' 이후 앱을 처음 열면 자동으로 기록돼요.';
    }
    const count = currentRun();
    find('consecutive').textContent = count ? count.toLocaleString('ko-KR') + '일 연속 기록' : '';
    find('chart').replaceChildren(chart(state.days, visibleDay, state.wake));
    renderTimeline();
  }

  function ensureDay(now = new Date()) {
    const nextDay = dayKey(now);
    if (visibleDay === nextDay) return false;
    visibleDay = nextDay;
    editing = false;
    statusText = '';
    historyLimit = 7;
    renderRoutines();
    renderTask({ reset: true });
    renderHistory();
    return true;
  }

  function queueDayRefresh() {
    clearTimeout(rolloverTimer);
    if (container.hidden || document.visibilityState === 'hidden') return;
    const tomorrow = civilDate(shiftDay(dayKey(new Date()), 1), '00:00');
    rolloverTimer = setTimeout(() => {
      ensureDay();
      reconcileReminder();
      queueDayRefresh();
    }, Math.max(100, tomorrow.valueOf() - Date.now() + 50));
  }

  function reconcileReminder({ force = false, report = false } = {}) {
    if (!nativeReminders) return;
    const now = new Date();
    const task = state.days[dayKey(now)]?.task;
    const candidate = task?.reminder && !task.done ? civilDate(dayKey(now), task.reminder) : null;
    const desired = candidate > now ? candidate.toISOString() : null;
    if (report && task?.reminder && !task.done && !desired) {
      statusText = '알림 시각이 지났어요. 이후 시각을 선택해 주세요.';
    }
    if (requestedReminder) {
      retryReminder ||= force;
      return;
    }
    if (!force && (state.pendingReminder === desired || (desired && state.deniedReminder === desired))) return;
    if (!desired && !state.pendingReminder) return;
    requestedReminder = { date: desired };
    try {
      if (ios) ios.postMessage({ id: reminderId, date: desired });
      else window.location.href = 'haru-morning://reminder/' + encodeURIComponent(reminderId) + '?date=' + encodeURIComponent(desired ?? '');
    } catch {
      requestedReminder = null;
      statusText = '알림을 설정할 수 없어요.';
      paintReminderStatus();
    }
  }

  function recordVisit(now = new Date()) {
    ensureDay();
    const key = dayKey(now);
    if (key <= visibleDay && localTime(now) >= state.wake && !state.days[key]?.visit) {
      const day = state.days[key] ||= { routineChecks: {}, events: [] };
      day.visit = { at: now.toISOString(), time: localTime(now) };
      day.events.push({ kind: 'visit', at: day.visit.at, time: day.visit.time });
      persist();
      renderHistory();
    }
    reconcileReminder();
    queueDayRefresh();
  }

  routineForm.addEventListener('submit', (event) => {
    event.preventDefault();
    ensureDay();
    const input = routineForm.elements.routine;
    const label = input.value.trim();
    if (!label) return;
    state.routines.push({ id: globalThis.crypto?.randomUUID?.() || Date.now() + '-' + Math.random(), label });
    input.value = '';
    log('routine', label);
    persist('루틴을 추가했어요.');
    renderRoutines();
    renderTimeline();
  });

  reminderToggle.addEventListener('change', () => {
    reminderTime.disabled = !reminderToggle.checked;
    paintReminderStatus();
  });

  taskForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const label = taskInput.value.trim();
    const reminder = reminderToggle.checked ? reminderTime.value : null;
    ensureDay();
    if (!label || (reminder && !timePattern.test(reminder))) return;
    const day = todayData();
    const previous = day.task;
    day.task = { label, reminder, done: previous?.label === label && previous.done };
    if (reminder) state.reminderTime = reminder;
    if (previous?.label !== label) log('task', label);
    editing = false;
    statusText = '';
    persist('오늘 할 일을 저장했어요.');
    reconcileReminder({ force: true, report: true });
    renderTask({ reset: true });
    find('task').querySelector('.morning-complete')?.focus();
    renderTimeline();
  });

  find('cancel').addEventListener('click', () => {
    editing = false;
    renderTask({ reset: true });
    find('task').querySelector('.morning-secondary')?.focus();
  });

  settingsForm.elements.wake.value = state.wake;
  settingsForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const wake = settingsForm.elements.wake.value;
    if (!timePattern.test(wake)) return;
    state.wake = wake;
    persist('기상 기준을 저장했어요.');
    renderHistory();
  });
  find('more').addEventListener('click', () => {
    historyLimit += 7;
    renderTimeline();
  });

  window.addEventListener('haru:morning-reminder', (event) => {
    const { id, status } = event.detail || {};
    if (id !== reminderId || !requestedReminder) return;
    const { date } = requestedReminder;
    requestedReminder = null;
    if (status === 'scheduled' || status === 'cancelled') {
      state.pendingReminder = status === 'scheduled' ? date : null;
      state.deniedReminder = null;
      persist();
    } else if (status === 'denied') {
      state.deniedReminder = date;
      persist();
    }
    statusText = {
      scheduled: '알림을 설정했어요.',
      cancelled: '',
      denied: '기기의 알림 설정에서 앱 알림을 허용해 주세요.',
      error: '알림을 설정할 수 없어요.',
    }[status] || '';
    paintReminderStatus();
    const force = retryReminder;
    retryReminder = false;
    if (force || status === 'scheduled' || status === 'cancelled') reconcileReminder({ force });
  });
  window.addEventListener('haru:foreground', (event) => {
    recordVisit(Number.isFinite(event.detail?.at) ? new Date(event.detail.at) : new Date());
  });
  window.addEventListener('storage', (event) => {
    if (event.key !== storageKey) return;
    state = readState();
    settingsForm.elements.wake.value = state.wake;
    renderRoutines();
    renderTask();
    renderHistory();
  });
  window.addEventListener('pageshow', () => {
    if (!nativeReminders && document.visibilityState !== 'hidden') recordVisit();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      if (nativeReminders) queueDayRefresh();
      else recordVisit();
    } else clearTimeout(rolloverTimer);
  });
  initMorningBackup(find('backup'), () => state, (data) => {
    const restored = { ...data, pendingReminder: state.pendingReminder, deniedReminder: null };
    localStorage.setItem(storageKey, JSON.stringify(restored));
    state = restored;
    editing = false;
    statusText = '';
    settingsForm.elements.wake.value = state.wake;
    renderRoutines();
    renderTask({ reset: true });
    renderHistory();
    reconcileReminder();
  });
  find('attendance').setAttribute('aria-live', 'polite');
  container.querySelector('.morning-welcome-art').append(glyph('sun', 64));
  renderRoutines();
  renderTask({ reset: true });
  renderHistory();
  if (!nativeReminders && document.visibilityState !== 'hidden') recordVisit();

  return {
    open() {
      ensureDay();
      queueDayRefresh();
      reconcileReminder();
      renderHistory();
    },
    recordVisit,
  };
}
