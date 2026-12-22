import { captureMorning, mergeMorning, applyMorning, decodeMorningCloud, encodeMorningCloud } from './morning-cloud.js';
import { animateTabPanel } from './tab-motion.js?v=1';
import { initMorningWeather } from './morning-weather.js?v=morning-widget-1';
import { icon } from './icons.js?v=morning-layout-1';
import { initMorningBackup } from './morning-backup.js?v=wake-reminder-1';

const storageKey = 'haru.morning.v1';
const reminderId = 'haru.morning.task';
const defaultWake = '04:00';
const defaultReminder = '13:00';
const dayLabel = new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric', weekday: 'long' });
const historyLabel = new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric', weekday: 'short' });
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

function weekStart(key) {
  return shiftDay(key, -((civilDate(key).getDay() + 6) % 7));
}

function localTime(date) {
  return pad(date.getHours()) + ':' + pad(date.getMinutes());
}

function minutes(time) {
  const [hour, minute] = time.split(':').map(Number);
  return hour * 60 + minute;
}

function withTodos(state) {
  if (Array.isArray(state.todos)) return state;
  const today = dayKey(new Date());
  const latestTaskDay = Object.keys(state.days).sort().reverse().find(key => state.days[key].task);
  const legacyTask = state.days[latestTaskDay]?.task;
  const todos = state.routines.filter(item => !item.removed).map(item => ({
    id: item.id, label: item.label, doneOn: state.days[today]?.routineChecks?.[item.id] ? today : null,
  }));
  if (legacyTask) {
    todos.push({
      id: 'legacy-task', label: legacyTask.label, doneOn: legacyTask.done ? latestTaskDay : null,
    });
  }
  return {
    ...state, todos,
    reminderEnabled: state.reminderEnabled ?? Boolean(legacyTask?.reminder),
  };
}

function readState() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (saved?.days && Array.isArray(saved.routines)) {
      return withTodos({ wake: defaultWake, reminderTime: defaultReminder, pendingReminder: null, ...saved });
    }
  } catch {}
  return {
    wake: defaultWake, reminderTime: defaultReminder, pendingReminder: null,
    reminderEnabled: true, wakeReminderEnabled: true, needsNotificationPermission: true,
    routines: [], todos: [], days: {},
  };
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

function briefingSeries(days, today, wake) {
  const keys = Array.from({ length: 7 }, (_, index) => shiftDay(today, index - 6));
  const visitMinutes = keys.map((key) => days[key]?.visit?.time).map((time) => time ? minutes(time) : null);
  const recorded = visitMinutes.filter((value) => value !== null);
  const goal = minutes(wake);
  const bottom = Math.max(1, Math.floor((Math.min(goal, ...recorded) - 20) / 60)) * 60;
  const top = Math.min(1440, Math.max(bottom + 120, Math.ceil((Math.max(goal, ...recorded) + 20) / 60) * 60));
  const min = Math.min(bottom, goal, ...recorded);
  const points = keys.map((key, index) => {
    const day = civilDate(key);
    return {
      key,
      label: (day.getMonth() + 1) + '/' + day.getDate(),
      time: days[key]?.visit?.time,
      position: visitMinutes[index] === null ? null : (top - visitMinutes[index]) / (top - min),
    };
  });
  return { points, top, min, guide: (top - goal) / (top - min) };
}

function chart(days, today, wake) {
  const { points, top, min, guide: guidePosition } = briefingSeries(days, today, wake);

  const figure = make('figure', 'morning-chart');
  const caption = make('figcaption', 'morning-sr-only', '최근 7일 기상 기록');
  caption.append(make('span', 'morning-chart-key', '기상 기준 ' + wake));
  figure.append(caption);
  const graph = make('div', 'morning-plot');
  graph.setAttribute('aria-hidden', 'true');
  const axis = make('div', 'morning-plot-axis');
  const format = (value) => pad(Math.floor(value / 60)) + ':' + pad(value % 60);
  axis.append(make('span', '', format(top)), make('span', '', format(min)));
  const plot = make('div', 'morning-plot-grid');
  const guide = make('div', 'morning-plot-goal');
  guide.style.top = (guidePosition * 100) + '%';
  plot.append(guide);
  for (const [index, point] of points.entries()) {
    if (point.position === null) continue;
    const dot = make('span', 'morning-plot-dot');
    dot.style.left = (index + 0.5) / 7 * 100 + '%';
    dot.style.top = (point.position * 100) + '%';
    plot.append(dot);
  }
  graph.append(axis, plot);
  figure.append(graph);
  const week = make('ol', 'morning-week');
  for (const {key,label,time = '—'} of points) {
    const day = civilDate(key);
    const item = make('li', key === today ? 'morning-week-today' : '');
    const date = make('time', '', label);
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

export function initMorning(container = document.querySelector('#morning'), toast = () => {}, saveTimeline = async () => {}, openPack = () => false) {
  if (!container) return { open() {}, recordVisit() {} };
  let state = readState();
  const cloudBridge = window.webkit?.messageHandlers?.haruMorningCloud;
  const cloudEnabledKey = 'haru.morning.cloud-enabled.v1';
  let cloudTimer;
  let visibleDay = dayKey(new Date());
  let requestedReminder = null;
  let retryReminder = false;
  let statusText = '';
  let storageError = false;
  let rolloverTimer;

  const ios = window.webkit?.messageHandlers?.haruMorningReminder;
  const android = /\bHaruMorning\b/.test(navigator.userAgent);
  const nativeReminders = Boolean(ios || android);
  const iosWake = window.webkit?.messageHandlers?.haruWakeReminder;
  const androidWake = /\bHaruWakeReminder\b/.test(navigator.userAgent);
  let lastWakeRequest;
  let wakeStatus = '';
  let showWakeFeedback = false;

  function syncWakeReminder({ requestPermission = false } = {}) {
    if (!iosWake && !androidWake) return;
    const enabled = Boolean(state.wakeReminderEnabled);
    const goal = enabled && state.wakeReminderContent === 'goal' ? (state.goal || '').trim() : '';
    const request = { enabled, time: state.wake, goal };
    const signature = JSON.stringify([request, enabled && !goal ? dayKey(new Date()) : null, new Date().getTimezoneOffset()]);
    if (!requestPermission && signature === lastWakeRequest) return;
    lastWakeRequest = signature;
    showWakeFeedback = requestPermission;
    try {
      if (iosWake) iosWake.postMessage({ ...request, requestPermission });
      else {
        window.haruWakeReminder = { ...request, requestPermission };
        fetch('/.well-known/haru-wake-reminder', { cache: 'no-store' }).catch(() => {
          if (lastWakeRequest === signature) lastWakeRequest = undefined;
        });
      }
    } catch {
      lastWakeRequest = undefined;
      toast('기상 알림을 설정할 수 없어요.');
    }
  }

  window.addEventListener('haru:wake-reminder', event => {
    wakeStatus = {
      denied: '기기의 알림 설정에서 앱 알림을 허용해 주세요.',
      error: '기상 알림을 설정할 수 없어요.',
    }[event.detail?.status] || '';
    find('wake-status').textContent = wakeStatus;
    if (wakeStatus && showWakeFeedback && !settingsDialog.open) toast(wakeStatus);
  });

  container.innerHTML = `
    <div class="morning-shell">
      <section class="morning-welcome" aria-label="아침 브리핑">
        <div class="morning-brief-heading">
          <div><p class="morning-date" data-morning-date></p><p data-morning-consecutive></p></div>
          <div data-morning-weather></div>
        </div>
        <div data-morning-chart></div>
      </section>
      <div class="morning-goal">
        <span aria-hidden="true" data-goal-icon></span>
        <button type="button" data-morning-goal><span data-morning-goal-text></span></button>
        <form data-morning-goal-form hidden>
          <input name="goal" aria-label="나의 목표" maxlength="120">
          <button type="submit" class="round" aria-label="목표 저장"></button>
        </form>
      </div>
      <div class="raised-tabs morning-tabs" role="tablist" aria-label="좋은 아침">
          <button type="button" id="morning-tasks-tab" role="tab" aria-selected="true" aria-controls="morning-tasks">오늘 할 일</button>
          <button type="button" id="morning-timeline-tab" role="tab" aria-selected="false" aria-controls="morning-timeline" tabindex="-1">타임라인</button>
        </div>
      <div class="morning-workspace-frame">
        <div class="morning-workspace">
          <section class="morning-card morning-pane" id="morning-tasks" role="tabpanel" aria-labelledby="morning-tasks-tab">
            <form class="morning-add morning-todo-form" data-morning-task-form hidden>
              <label class="morning-sr-only" for="morning-intention">할 일</label>
              <input id="morning-intention" name="intention" placeholder="할 일 추가" maxlength="120" required>
              <button class="round" type="submit" aria-label="할 일 저장"></button>
            </form>
            <ul class="morning-routines" aria-label="할 일 목록" data-morning-task></ul>
          </section>
          <section class="morning-card morning-pane" id="morning-timeline" role="tabpanel" aria-labelledby="morning-timeline-tab" hidden>
            <div data-morning-timeline></div>
            <button class="morning-secondary morning-more" type="button" data-morning-more hidden>기록 더 보기</button>
          </section>
        </div>
        <button class="round morning-todo-add" type="button" aria-label="할 일 추가" data-morning-add></button>
      </div>
    </div>`;
  const profile = document.querySelector('#morning-profile-settings');
  profile.innerHTML = `
      <button type="button" class="profile-row" data-morning-settings-link><span>기상·알림 설정</span><i aria-hidden="true">${icon('chevron-right',16)}</i></button>
      ${cloudBridge ? `<div class="morning-settings">
        <label class="profile-row morning-check"><span>iCloud 동기화</span><input type="checkbox" role="switch" data-morning-cloud></label>
        <p class="morning-note" data-morning-cloud-status role="status"></p>
      </div>` : ''}
      <details class="morning-settings" data-morning-backup>
        <summary class="profile-row"><span>아침 기록 백업</span><i aria-hidden="true">${icon('chevron-right',16)}</i></summary>
        <div class="morning-settings-content">
        <p class="morning-note">출석, 할 일과 설정을 백업 파일로 저장해요. 파일 앱에서 iCloud Drive나 Google Drive를 선택할 수 있어요.</p>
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
        </div>
      </details>
      `;
  const settingsDialog = document.querySelector('#morning-settings');
  const nativeTimePicker = window.webkit?.messageHandlers?.haruTimePicker;
  function timePicker(id, name, description = '') {
    const describedBy = description ? `aria-describedby="${description}"` : '';
    return `
      <div class="morning-time">
        ${icon('clock',20)}<span aria-hidden="true" data-time-value></span>
        <input id="${id}" name="${name}" type="time" ${describedBy} required ${nativeTimePicker ? 'hidden' : ''}>
        <button type="button" data-native-time aria-haspopup="dialog" ${describedBy} ${nativeTimePicker ? '' : 'hidden'}></button>
      </div>`;
  }
  settingsDialog.innerHTML = `
      <h2 id="morning-settings-title" class="dialog-title" tabindex="-1" autofocus>기상·알림 설정</h2>
      <form class="morning-settings-editor" data-morning-settings>
        <section class="morning-card morning-settings-form">
          <label id="morning-wake-label" for="morning-wake">기상 기준 시각</label>
          <p class="morning-note" id="morning-wake-note">설정한 시각 이후 앱을 열면 기상 시간으로 기록돼요.</p>
          <div>
            ${timePicker('morning-wake', 'wake', 'morning-wake-note')}
            <button class="dialog-link" type="button" data-reset-time>재설정</button>
          </div>
          <div class="morning-wake-options" ${iosWake || androidWake ? '' : 'hidden'}>
            <label class="morning-check"><input name="wakeEnabled" type="checkbox" role="switch"> 기상 알림</label>
            <fieldset class="morning-wake-content">
              <legend class="visually-hidden">기상 알림 내용</legend>
              <label><input type="radio" name="wakeContent" value="quote" checked><span>오늘의 문장</span></label>
              <label><input type="radio" name="wakeContent" value="goal"><span>나의 목표</span></label>
            </fieldset>
            <p class="morning-note" data-morning-wake-fallback hidden>목표가 없으면 오늘의 문장을 보내요.</p>
            <p class="morning-note" role="status" data-morning-wake-status></p>
          </div>
        </section>
        <section class="morning-card morning-settings-form">
          <label class="morning-check"><input name="enabled" type="checkbox" role="switch"> 오늘 할 일 알림</label>
          <label id="morning-reminder-time-label" for="morning-reminder-time">알림 시각</label>
          <div>
            ${timePicker('morning-reminder-time', 'time')}
            <button class="dialog-link" type="button" data-reset-time>재설정</button>
          </div>
          <p class="morning-note" role="status" data-morning-reminder-status></p>
        </section>
        <div class="dialog-actions">
          <button class="dialog-link" type="button" data-settings-cancel>취소</button>
          <button class="dialog-link morning-settings-save" type="submit">저장</button>
        </div>
      </form>
  `;
  const find = (name) => container.querySelector('[data-morning-' + name + ']') ?? profile.querySelector('[data-morning-' + name + ']') ?? settingsDialog.querySelector('[data-morning-' + name + ']');
  profile.insertBefore(document.getElementById('widget-guide'), find('backup'));
  const taskForm = find('task-form');
  const settingsForm = find('settings');
  const reminderTime = settingsForm.elements.time;
  const reminderToggle = settingsForm.elements.enabled;
  const wakeToggle = settingsForm.elements.wakeEnabled;
  const wakeContent = settingsForm.elements.wakeContent;
  const wakeContentOptions = wakeToggle.closest('.morning-wake-options').querySelector('fieldset');
  function paintWakeOptions() {
    wakeContentOptions.disabled = !wakeToggle.checked;
    find('wake-fallback').hidden = !wakeToggle.checked || wakeContent.value !== 'goal';
  }
  wakeToggle.addEventListener('change', paintWakeOptions);
  wakeContentOptions.addEventListener('change', paintWakeOptions);
  const taskInput = taskForm.elements.intention;
  const timeInputs = [settingsForm.elements.wake, reminderTime];
  function paintTimes() {
    for (const input of timeInputs) {
      const time = input.value || state[input === reminderTime ? 'reminderTime' : 'wake'];
      input.previousElementSibling.textContent = time;
      input.nextElementSibling.setAttribute('aria-label', input.labels[0].textContent + ' ' + time);
    }
  }
  for (const [input, fallback] of [[timeInputs[0], defaultWake], [reminderTime, defaultReminder]]) {
    function setDraftTime(value) {
      if (!timePattern.test(value)) return;
      input.value = value;
      paintTimes();
    }
    input.addEventListener('input', paintTimes);
    input.addEventListener('change', paintTimes);
    input.nextElementSibling.onclick = () => nativeTimePicker?.postMessage({
      id: input.id, time: input.value || state[input === reminderTime ? 'reminderTime' : 'wake'],
    });
    window.addEventListener('haru:time-picker', event => {
      if (settingsDialog.open && nativeTimePicker && event.detail?.id === input.id) setDraftTime(event.detail.time);
    });
    input.closest('.morning-settings-form').querySelector('[data-reset-time]').onclick = () => setDraftTime(fallback);
  }
  find('settings-link').onclick = () => {
    syncSettings();
    paintReminderStatus();
    settingsDialog.showModal();
  };
  settingsDialog.querySelector('[data-settings-cancel]').onclick = () => settingsDialog.close();
  settingsForm.addEventListener('submit', event => {
    event.preventDefault();
    const previous = state;
    const wake = settingsForm.elements.wake.value;
    const reminderEnabled = nativeReminders ? reminderToggle.checked : state.reminderEnabled;
    const reminderChanged = state.reminderTime !== reminderTime.value || Boolean(state.reminderEnabled) !== Boolean(reminderEnabled);
    const wakeReminderEnabled = iosWake || androidWake ? wakeToggle.checked : Boolean(state.wakeReminderEnabled);
    const wakeReminderContent = iosWake || androidWake ? wakeContent.value : (state.wakeReminderContent || 'quote');
    const wakeChanged = state.wake !== wake || Boolean(state.wakeReminderEnabled) !== wakeReminderEnabled ||
      (state.wakeReminderContent || 'quote') !== wakeReminderContent;
    if (wakeChanged || reminderChanged) {
      state = { ...state, wake, reminderTime: reminderTime.value, reminderEnabled, wakeReminderEnabled, wakeReminderContent };
      persist();
      if (storageError) {
        state = previous;
        return;
      }
      renderHistory();
      if (reminderChanged) updateReminderSettings();
    }
    if (wakeChanged || (wakeReminderEnabled && wakeStatus)) {
      syncWakeReminder({ requestPermission: wakeReminderEnabled });
    }
    settingsDialog.close();
  });
  taskForm.querySelector('[type=submit]').innerHTML = icon('check',19);
  let openSwipe;
  let editing = null;
  let editorOpen = false;
  let historyLimit = 4;

  function todayData() {
    return state.days[visibleDay] ||= { routineChecks: {}, events: [] };
  }

  const widgetBridge = window.webkit?.messageHandlers?.haruMorningWidget;
  const androidWidget = /\bHaruMorningWidget\b/.test(navigator.userAgent);
  const widgetWeatherKey = 'haru.morning.widget-weather';
  let widgetWeather;
  try { widgetWeather = JSON.parse(localStorage.getItem(widgetWeatherKey)); } catch {}
  let lastWidgetSnapshot;
  let widgetSyncTimer;

  function widgetSnapshot() {
    const today = dayKey(new Date());
    const wakes = Array.from({length: 7}, (_, index) => shiftDay(today, index - 6))
      .flatMap(day => {
        const time = state.days[day]?.visit?.time;
        return timePattern.test(time ?? '') ? [{day,time}] : [];
      });
    const visible = state.todos.filter(todo => !todo.doneOn || todo.doneOn === today);
    const tasks = [...visible.filter(todo => !todo.doneOn), ...visible.filter(todo => todo.doneOn)]
      .slice(0,6).map(({label,doneOn}) => ({label: label.slice(0,120),doneOn}));
    return {
      goal: (state.goal || '').slice(0,120),
      tasks, wakes,
      remaining: state.todos.filter(todo => !todo.doneOn).length,
      weather: widgetWeather?.day === today ? widgetWeather : null,
    };
  }

  if (androidWidget) window.haruMorningWidgetSnapshot = () => JSON.stringify(widgetSnapshot());

  function syncWidget() {
    if (!widgetBridge && !androidWidget) return;
    clearTimeout(widgetSyncTimer);
    widgetSyncTimer = setTimeout(() => {
      const snapshot = JSON.stringify(widgetSnapshot());
      if (snapshot === lastWidgetSnapshot) return;
      try {
        if (widgetBridge) widgetBridge.postMessage(snapshot);
        else fetch('/.well-known/haru-morning-widget-sync', {cache: 'no-store'}).catch(() => {});
        lastWidgetSnapshot = snapshot;
      } catch {}
    }, 80);
  }

  function queueCloud(delay = 600) {
    if (!cloudBridge || !find('cloud').checked) return;
    clearTimeout(cloudTimer);
    cloudTimer = setTimeout(() => {
      if (!document.hidden && find('cloud').checked) cloudBridge.postMessage('sync');
    }, delay);
  }

  function persist(message = '') {
    try {
      if (cloudBridge) state.cloudRecords = captureMorning(state.cloudRecords || {}, state, state.cloudRecords ? Date.now() : 0);
      localStorage.setItem(storageKey, JSON.stringify(state));
      storageError = false;
      syncWidget();
      queueCloud();
    } catch {
      storageError = true;
    }
    if (storageError) toast('이 기기에 기록을 저장할 수 없어요.');
    else if (message) toast(message);
  }

  function log(kind, label, taskId) {
    todayData().events.push({ kind, label, taskId, at: new Date().toISOString() });
  }

  function currentRun(day = visibleDay) {
    let key = state.days[day]?.visit ? day : shiftDay(day, -1);
    let count = 0;
    while (state.days[key]?.visit) {
      count++;
      key = shiftDay(key, -1);
    }
    return count;
  }

  function completeButton(label, done, action) {
    const control = button('morning-complete', '', action);
    control.setAttribute('role', 'checkbox');
    control.setAttribute('aria-checked', String(done));
    control.setAttribute('aria-label', label + ' 완료');
    const mark = make('span', 'morning-mark', done ? '✓' : '');
    mark.setAttribute('aria-hidden', 'true');
    control.append(mark);
    return control;
  }

  function showTaskEditor(task) {
    finishTaskEditor();
    editorOpen = true;
    editing = task?.id ?? null;
    taskInput.value = task?.label ?? '';
    taskForm.hidden = false;
    find('add').hidden = true;
    renderTask();
    taskInput.focus({ preventScroll: true });
    taskInput.setSelectionRange(taskInput.value.length, taskInput.value.length);
    revealTaskEditor();
  }

  function revealTaskEditor() {
    if (document.activeElement === taskInput) taskForm.scrollIntoView({ block:'nearest' });
  }
  window.visualViewport?.addEventListener('resize', () => requestAnimationFrame(revealTaskEditor));
  const root = document.documentElement;
  const keyboardAttributes = ['data-native-keyboard-open', 'data-keyboard-open'];
  let keyboardWasOpen = false;
  const keyboardObserver = new MutationObserver(() => {
    const keyboardOpen = keyboardAttributes.some(name => root.hasAttribute(name));
    const dismissed = keyboardWasOpen && !keyboardOpen;
    keyboardWasOpen = keyboardOpen;
    if (dismissed) finishTaskEditor();
    else requestAnimationFrame(revealTaskEditor);
  });
  keyboardObserver.observe(root, { attributeFilter: keyboardAttributes });
  function saveAfterFocusChange() {
    const formTask = editing;
    setTimeout(() => {
      if (editing === formTask && !taskForm.contains(document.activeElement)) finishTaskEditor();
    }, 0);
  }

  let pointerInTaskList = false;
  document.addEventListener('pointerdown', event => {
    pointerInTaskList = editorOpen && Boolean(event.target.closest?.('.morning-workspace')) &&
      !taskForm.contains(event.target);
  }, true);
  document.addEventListener('pointercancel', () => { pointerInTaskList = false; }, true);
  taskForm.addEventListener('focusout', event => {
    const nextControl = event.relatedTarget?.closest('.morning-workspace');
    if (!pointerInTaskList && !nextControl) saveAfterFocusChange();
  });
  document.addEventListener('click', event => {
    pointerInTaskList = false;
    if (!editorOpen || taskForm.contains(event.target)) return;
    if (document.activeElement === taskInput) taskInput.blur();
    saveAfterFocusChange();
  }, true);

  function activateTap(control) {
    let start;
    control.addEventListener('touchstart', event => {
      start = event.touches.length === 1 ? event.touches[0] : null;
    }, { passive: true });
    control.addEventListener('touchcancel', () => { start = null; });
    control.addEventListener('touchend', event => {
      const end = event.changedTouches[0];
      const beginning = start;
      start = null;
      if (!beginning || event.touches.length || end.identifier !== beginning.identifier ||
          Math.hypot(end.clientX - beginning.clientX,end.clientY - beginning.clientY) > 10 ||
          !control.contains(document.elementFromPoint(end.clientX,end.clientY))) return;
      event.preventDefault();
      control.click();
    }, { passive: false });
  }

  function closeSwipe() {
    openSwipe?.row.classList.remove('is-open');
    if (openSwipe) {
      openSwipe.action.disabled = true;
      openSwipe.action.setAttribute('aria-hidden','true');
      openSwipe.trigger.setAttribute('aria-expanded','false');
    }
    openSwipe = null;
  }

  function swipeDelete(row, content, label, remove) {
    row.classList.add('morning-swipe');
    const action = button('morning-swipe-delete', '삭제', remove);
    action.setAttribute('aria-label', label + ' 삭제');
    activateTap(action);
    action.disabled = true;
    action.setAttribute('aria-hidden','true');
    const trigger = button('morning-icon-button', '', () => {
      if (openSwipe?.row === row) closeSwipe();
      else {
        reveal();
        action.focus({preventScroll:true});
      }
    });
    trigger.innerHTML = icon('more',17);
    trigger.setAttribute('aria-label', label + ' 삭제 옵션');
    trigger.setAttribute('aria-expanded','false');
    function reveal() {
      closeSwipe();
      openSwipe = { row, action, trigger };
      row.classList.add('is-open');
      action.disabled = false;
      action.removeAttribute('aria-hidden');
      trigger.setAttribute('aria-expanded','true');
    }

    let gesture;
    let cancelClick = false;
    content.addEventListener('pointerdown', event => {
      cancelClick = false;
      if (!event.isPrimary || event.button !== 0 || event.target.closest('input,textarea')) return;
      gesture = { id:event.pointerId, x:event.clientX, y:event.clientY };
    });
    content.addEventListener('pointermove', event => {
      if (!gesture || event.pointerId !== gesture.id) return;
      const dx = event.clientX - gesture.x;
      const dy = event.clientY - gesture.y;
      if (!gesture.dragging && Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) {
        gesture = null;
        return;
      }
      if (!gesture.dragging && Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        gesture.dragging = true;
        if (event.pointerType === 'mouse') content.setPointerCapture(event.pointerId);
        row.classList.add('is-dragging');
      }
      if (gesture.dragging) {
        const offset = openSwipe?.row === row ? dx - action.offsetWidth : dx;
        row.style.setProperty('--swipe-offset', Math.max(-action.offsetWidth, Math.min(0,offset)) + 'px');
      }
    });
    function endGesture(event) {
      if (!gesture || event.pointerId !== gesture.id) return;
      const { x, dragging } = gesture;
      gesture = null;
      row.classList.remove('is-dragging');
      row.style.removeProperty('--swipe-offset');
      if (!dragging || event.type === 'pointercancel') return;
      cancelClick = true;
      if (event.clientX - x < -34) reveal();
      else if (event.clientX - x > 34 && openSwipe?.row === row) closeSwipe();
    }
    content.addEventListener('pointerup',endGesture);
    content.addEventListener('pointercancel',endGesture);
    content.addEventListener('click', event => {
      if (!cancelClick || event.detail === 0) return;
      cancelClick = false;
      event.stopPropagation();
      event.preventDefault();
    },true);
    row.addEventListener('keydown', event => {
      if (event.key === 'Escape' && openSwipe?.row === row) {
        closeSwipe();
        trigger.focus({preventScroll:true});
      }
    });
    content.append(trigger);
    row.append(action,content);
  }

  document.addEventListener('pointerdown', event => {
    if (openSwipe && !openSwipe.row.contains(event.target)) closeSwipe();
  }, true);
  new MutationObserver(() => { if (container.hidden) closeSwipe(); }).observe(container,{attributeFilter:['hidden']});

  function renderTask({ reset = false } = {}) {
    const list = find('task');
    if (reset) {
      editing = null;
      editorOpen = false;
      taskInput.value = '';
      taskForm.hidden = true;
      find('add').hidden = false;
    }
    closeSwipe();
    list.before(taskForm);
    list.replaceChildren();
    taskForm.classList.toggle('new-todo-form', editorOpen && !editing);
    if (editorOpen && !editing) {
      const row = make('li','morning-task morning-task-draft');
      row.append(taskForm);
      list.append(row);
    }
    for (const task of state.todos.filter(item => !item.doneOn || item.doneOn === visibleDay)) {
      const row = make('li', 'morning-task');
      row.classList.toggle('is-done', Boolean(task.doneOn));
      const check = completeButton(task.label, Boolean(task.doneOn), () => {
        finishTaskEditor();
        ensureDay();
        if (task.doneOn && task.doneOn !== visibleDay) return;
        if (task.doneOn) {
          const events = todayData().events;
          const index = events.findLastIndex(event => event.kind === 'complete' &&
            (event.taskId === task.id || (!event.taskId && event.label === task.label)));
          if (index >= 0) events.splice(index, 1);
          task.doneOn = null;
        } else {
          task.doneOn = visibleDay;
          log('complete', task.label, task.id);
        }
        persist(task.doneOn ? '완료했어요. 내일 목록에서 사라져요.' : '');
        statusText = '';
        reconcileReminder();
        renderTask();
        if (!editorOpen) list.querySelector('[data-todo-id="' + task.id + '"]')?.focus({ preventScroll: true });
        renderTimeline();
      });
      check.dataset.todoId = task.id;
      const label = button('morning-todo-label', task.label, () => {
        if (!ensureDay()) showTaskEditor(task);
      });
      label.setAttribute('aria-label', task.label + ' 수정');
      const content = make('div','morning-task morning-swipe-content');
      content.append(check,label);
      swipeDelete(row,content,task.label,() => deleteTask(task));
      list.append(row);
      if (editorOpen && editing === task.id) label.replaceWith(taskForm);
    }
  }

  find('add').innerHTML = icon('plus', 24);
  function taskLimitReached() {
    const count = state.todos.filter(task => !task.doneOn || task.doneOn === visibleDay).length;
    return count >= 10 && openPack('오늘 할 일은 10개까지 무료예요. 자연 배경 팩으로 더 추가할 수 있어요.');
  }
  find('add').onclick = () => {
    ensureDay();
    if (!taskLimitReached()) showTaskEditor();
  };

  function deleteTask(task) {
    closeSwipe();
    state.todos = state.todos.filter(item => item !== task);
    const days = Object.keys(state.days).sort().reverse().map(key => state.days[key]);
    const isAddition = event => event.kind === 'task' || event.kind === 'routine';
    const tracked = days.some(day => (day.events ?? []).some(event => isAddition(event) && event.taskId === task.id));
    let removeLegacy = !tracked && !state.todos.some(item => item.label === task.label);
    for (const day of days) {
      day.events = (day.events ?? []).filter(event => {
        if (!isAddition(event)) return true;
        if (event.taskId === task.id) return false;
        if (removeLegacy && !event.taskId && event.label === task.label) {
          removeLegacy = false;
          return false;
        }
        return true;
      });
    }
    persist('할 일을 삭제했어요.');
    renderTask({ reset: editing === task.id });
    renderTimeline();
    reconcileReminder();
  }

  function syncSettings() {
    settingsForm.elements.wake.value = state.wake;
    reminderTime.value = state.reminderTime;
    reminderToggle.checked = Boolean(state.reminderEnabled);
    reminderToggle.disabled = !nativeReminders;
    wakeToggle.checked = Boolean(state.wakeReminderEnabled);
    wakeContent.value = state.wakeReminderContent === 'goal' ? 'goal' : 'quote';
    paintWakeOptions();
    paintTimes();
  }

  function paintReminderStatus() {
    find('reminder-status').textContent = nativeReminders ? statusText : '할 일 알림은 지원되는 모바일 앱에서 받을 수 있어요.';
  }

  function renderTimeline() {
    const labels = { visit: '기상 시간', routine: '할 일 추가', task: '할 일 추가', edit: '할 일 수정', complete: '완료' };
    const sortedEvents = key => (state.days[key]?.events ?? []).filter(event => Object.hasOwn(labels,event.kind))
      .sort((a,b) => b.at.localeCompare(a.at));
    const daysWithEvents = [...new Set([visibleDay,...Object.keys(state.days)])]
      .filter(key => key === visibleDay || sortedEvents(key).length).sort().reverse();
    const area = find('timeline');
    if (openSwipe && area.contains(openSwipe.row)) closeSwipe();
    area.replaceChildren();
    const weeks = new Map();
    for (const key of daysWithEvents) {
      const start = weekStart(key);
      if (!weeks.has(start)) weeks.set(start, []);
      weeks.get(start).push(key);
    }
    find('more').hidden = weeks.size <= historyLimit;
    const thisWeek = weekStart(visibleDay);
    for (const [start, keys] of [...weeks].slice(0, historyLimit)) {
      const end = shiftDay(start,6);
      const range = `${start.replaceAll('-','.')} – ${end.slice(5).replace('-','.')}`;
      const group = make('section','morning-timeline-week');
      const weekHeading = make('div','morning-timeline-heading');
      const title = make('h3','morning-timeline-week-title',start === thisWeek ? '이번 주' : range);
      const save = button('round morning-timeline-save', '', async () => {
        if (start < weekStart(dayKey(new Date())) &&
            openPack('지난 주 타임라인 사진 저장은 자연 배경 팩으로 이용할 수 있어요.')) return;
        save.disabled = true;
        try {
          const entries = [...keys].reverse().flatMap(key => [
            {heading:true,text:dayLabel.format(civilDate(key))},
            ...sortedEvents(key).map(event => ({
              time:event.time || localTime(new Date(event.at)),
              text:[labels[event.kind],event.label].filter(Boolean).join(' · '),
            })),
          ]);
          const last = keys[0];
          await saveTimeline(range,start,entries,{
            ...briefingSeries(state.days,last,state.wake),
            streak:currentRun(last),
            weather:widgetWeather?.day === last ? widgetWeather : null,
            goal:state.goal,
          });
        } catch {
          toast('타임라인 사진을 저장하지 못했어요.');
        } finally {
          save.disabled = false;
        }
      });
      save.innerHTML = icon('download',20);
      save.setAttribute('aria-label', title.textContent + ' 타임라인 사진으로 저장');
      weekHeading.append(title,save);
      group.append(weekHeading);
      for (const key of keys) {
        const heading = make('h4','morning-timeline-date',key === visibleDay ? '오늘' : historyLabel.format(civilDate(key)));
        const events = make('ol','morning-timeline');
        const entries = sortedEvents(key);
        if (!entries.length) events.append(make('li','morning-note','아직 오늘의 기록이 없어요.'));
        for (const event of entries) {
          const date = new Date(event.at);
          const entry = make('li');
          const content = make('div','morning-event morning-swipe-content');
          const time = make('time', '', event.time || localTime(date));
          time.dateTime = event.at;
          const copy = make('div', 'morning-event-copy');
          copy.append(make('strong', '', labels[event.kind]));
          if (event.label) copy.append(make('span', '', event.label));
          content.append(time,copy);
          swipeDelete(entry,content,event.label || labels[event.kind],() => {
            const record = state.days[key];
            record.events = record.events.filter(item => item !== event);
            if (event.kind === 'visit') {
              delete record.visit;
              record.visitDismissed = true;
            }
            persist('기록을 삭제했어요.');
            renderHistory();
          });
          events.append(entry);
        }
        group.append(heading,events);
      }
      area.append(group);
    }
  }

  function renderHistory() {
    find('date').textContent = dayLabel.format(civilDate(visibleDay));
    const count = currentRun();
    find('consecutive').textContent = count ? count.toLocaleString('ko-KR') + '일 연속 기록' : '';
    find('chart').replaceChildren(chart(state.days, visibleDay, state.wake));
    renderTimeline();
  }

  function ensureDay(now = new Date()) {
    const nextDay = dayKey(now);
    if (visibleDay === nextDay) return false;
    visibleDay = nextDay;
    editing = null;
    statusText = '';
    historyLimit = 4;
    renderTask({ reset: true });
    renderHistory();
    syncWidget();
    if (widgetBridge || androidWidget) weather.refresh();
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
      syncWakeReminder();
    }, Math.max(100, tomorrow.valueOf() - Date.now() + 50));
  }

  function reconcileReminder({ force = false } = {}) {
    if (!nativeReminders) return;
    const now = new Date();
    const count = state.todos.filter(task => !task.doneOn).length;
    const time = state.reminderEnabled && count ? state.reminderTime : null;
    const today = dayKey(now);
    const candidate = time ? civilDate(today,time) : null;
    const next = candidate && (candidate > now ? candidate : civilDate(shiftDay(today,1),time));
    const desired = next?.toISOString() ?? null;
    if (requestedReminder) {
      retryReminder ||= force;
      return;
    }
    if (!force && ((state.pendingReminder === desired && (!desired || (state.pendingReminderCount === count && state.pendingReminderDaily))) || (desired && state.deniedReminder === desired))) return;
    if (!desired && !state.pendingReminder) return;
    requestedReminder = { date: desired, count };
    try {
      if (ios) ios.postMessage({ id: reminderId, date: desired, count, daily: true });
      else window.location.href = 'haru-morning://reminder/' + encodeURIComponent(reminderId) + '?date=' + encodeURIComponent(desired ?? '') + '&count=' + count + '&daily=1';
    } catch {
      requestedReminder = null;
      statusText = '알림을 설정할 수 없어요.';
      paintReminderStatus();
    }
  }

  function recordVisit(now = new Date()) {
    ensureDay();
    const key = dayKey(now);
    if (key <= visibleDay && localTime(now) >= state.wake && !state.days[key]?.visit && !state.days[key]?.visitDismissed) {
      const day = state.days[key] ||= { routineChecks: {}, events: [] };
      day.visit = { at: now.toISOString(), time: localTime(now) };
      day.events.push({ kind: 'visit', at: day.visit.at, time: day.visit.time });
      persist();
      renderHistory();
    }
    reconcileReminder();
    queueDayRefresh();
  }

  function updateReminderSettings() {
    statusText = '';
    reconcileReminder({ force: true });
    paintReminderStatus();
  }

  function finishTaskEditor() {
    if (!editorOpen) return;
    const label = taskInput.value.trim();
    const task = state.todos.find(item => item.id === editing);
    ensureDay();
    if (!label || task?.label === label) {
      renderTask({ reset: true });
      return;
    }
    if (!task && taskLimitReached()) {
      renderTask({ reset: true });
      return;
    }
    if (task) {
      task.label = label;
      log('edit', label, task.id);
    } else {
      const id = globalThis.crypto?.randomUUID?.() || Date.now() + '-' + Math.random();
      state.todos.unshift({ id, label, doneOn: null });
      log('task', label, id);
    }
    persist(task ? '할 일을 수정했어요.' : '할 일을 추가했어요.');
    reconcileReminder();
    renderTask({ reset: true });
    renderTimeline();
  }

  taskForm.addEventListener('submit', event => {
    event.preventDefault();
    finishTaskEditor();
  });

  taskInput.addEventListener('keydown', event => {
    if (event.key === 'Escape') renderTask({ reset: true });
  });

  find('more').addEventListener('click', () => {
    historyLimit += 4;
    renderTimeline();
  });

  window.addEventListener('haru:morning-reminder', (event) => {
    const { id, status } = event.detail || {};
    if (id !== reminderId || !requestedReminder) return;
    const { date, count } = requestedReminder;
    requestedReminder = null;
    if (status === 'scheduled' || status === 'cancelled') {
      state.pendingReminder = status === 'scheduled' ? date : null;
      state.pendingReminderCount = status === 'scheduled' ? count : null;
      state.pendingReminderDaily = status === 'scheduled';
      state.deniedReminder = null;
      persist();
    } else if (status === 'denied') {
      state.deniedReminder = date;
      persist();
    }
    statusText = {
      denied: '기기의 알림 설정에서 앱 알림을 허용해 주세요.',
      error: '알림을 설정할 수 없어요.',
    }[status] || '';
    paintReminderStatus();
    const force = retryReminder;
    retryReminder = false;
    if (force || status === 'scheduled' || status === 'cancelled') reconcileReminder({ force });
  });
  window.addEventListener('haru:foreground', (event) => {
    syncWakeReminder();
    recordVisit(Number.isFinite(event.detail?.at) ? new Date(event.detail.at) : new Date());
  });
  window.addEventListener('storage', (event) => {
    if (event.key !== storageKey) return;
    state = readState();
    syncWakeReminder();
    if (!settingsDialog.open) syncSettings();
    renderGoal();
    renderTask();
    renderHistory();
    syncWidget();
  });
  window.addEventListener('pageshow', () => {
    if (widgetBridge || androidWidget) weather.refresh();
    if (!nativeReminders && document.visibilityState !== 'hidden') recordVisit();
    syncWidget();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      if (nativeReminders) queueDayRefresh();
      else recordVisit();
    } else clearTimeout(rolloverTimer);
  });
  initMorningBackup(find('backup'), () => state, (data) => {
    const restored = withTodos({ ...data, cloudRecords: state.cloudRecords, pendingReminder: state.pendingReminder, deniedReminder: null });
    if (cloudBridge) restored.cloudRecords = captureMorning(restored.cloudRecords || {}, restored);
    localStorage.setItem(storageKey, JSON.stringify(restored));
    state = restored;
    editing = null;
    statusText = '';
    syncSettings();
    renderGoal();
    renderTask({ reset: true });
    renderHistory();
    reconcileReminder();
    syncWakeReminder({ requestPermission: Boolean(state.wakeReminderEnabled) });
    syncWidget();
    queueCloud();
  });
  const weather = initMorningWeather(find('weather'), forecast => {
    widgetWeather = forecast ? { ...forecast, day: dayKey(new Date()) } : null;
    try { localStorage.setItem(widgetWeatherKey, JSON.stringify(widgetWeather)); } catch {}
    syncWidget();
  });
  const goal = find('goal');
  const goalForm = find('goal-form');
  const goalInput = goalForm.elements.goal;
  container.querySelector('[data-goal-icon]').innerHTML = icon('target', 20);
  goalForm.querySelector('button').innerHTML = icon('check',19);
  function renderGoal() {
    find('goal-text').textContent = state.goal || '나의 목표';
    goal.setAttribute('aria-label', state.goal ? '나의 목표 수정 · ' + state.goal : '나의 목표 설정');
    goal.hidden = false;
    goalForm.hidden = true;
  }
  goal.onclick = () => {
    goalInput.value = state.goal || '';
    goal.hidden = true;
    goalForm.hidden = false;
    goalInput.focus({ preventScroll:true });
    goalInput.setSelectionRange(goalInput.value.length,goalInput.value.length);
  };
  const goalTextMeasure = document.createElement('canvas').getContext('2d');
  function fitGoalText(event) {
    if (event?.isComposing || !goalTextMeasure) return;
    const style = getComputedStyle(goalInput);
    goalTextMeasure.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const length = goalInput.selectionStart;
    const characters = typeof Intl.Segmenter === 'function'
      ? Array.from(new Intl.Segmenter('ko').segment(goalInput.value), part => part.segment)
      : [...goalInput.value];
    const width = goalInput.clientWidth - 2;
    while (characters.length && goalTextMeasure.measureText(characters.join('')).width > width) characters.pop();
    const fitted = characters.join('');
    if (fitted === goalInput.value) return;
    goalInput.value = fitted;
    goalInput.setSelectionRange(length, length);
  }
  goalInput.addEventListener('input',fitGoalText);
  goalInput.addEventListener('compositionend',fitGoalText);
  goalInput.addEventListener('keydown', event => {
    if (event.key === 'Escape') renderGoal();
  });
  function saveGoal() {
    if (goalForm.hidden) return;
    if (goalInput.value !== (state.goal || '')) {
      fitGoalText();
      state.goal = goalInput.value.trim();
      persist();
      if (!storageError) syncWakeReminder();
    }
    renderGoal();
  }

  goalForm.addEventListener('focusout', event => {
    if (!goalForm.contains(event.relatedTarget)) setTimeout(() => {
      if (!goalForm.contains(document.activeElement)) saveGoal();
    }, 0);
  });
  document.addEventListener('click', event => {
    if (!goalForm.hidden && !goalForm.contains(event.target)) saveGoal();
  }, true);
  goalForm.onsubmit = event => {
    event.preventDefault();
    saveGoal();
  };
  const tabs = [...container.querySelectorAll('[role="tab"]')];
  const workspace = container.querySelector('.morning-workspace');
  let currentTab = tabs[0];
  let panelMotion;
  function selectTab(selected) {
    if (selected === currentTab) return;
    const direction = tabs.indexOf(selected) > tabs.indexOf(currentTab) ? 1 : -1;
    currentTab = selected;
    closeSwipe();
    finishTaskEditor();
    panelMotion?.cancel();
    workspace.scrollTop = 0;
    for (const tab of tabs) {
      const active = selected === tab;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
      const panel = document.getElementById(tab.getAttribute('aria-controls'));
      panel.hidden = !active;
      if (active) panelMotion = animateTabPanel(panel, direction);
    }
  }
  for (const [index, tab] of tabs.entries()) {
    tab.onclick = () => selectTab(tab);
    activateTap(tab);
    tab.onkeydown = event => {
      if (!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
      event.preventDefault();
      const next = tabs[event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : 1 - index];
      selectTab(next);
      next.focus();
    };
  }
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting && !entry.target.hidden) entry.target.click();
    }, { root: workspace, rootMargin: '0px 0px 120px' }).observe(find('more'));
  }
  syncSettings();
  renderGoal();
  renderTask({ reset: true });
  renderHistory();
  if (widgetBridge || androidWidget) weather.refresh();
  if (!nativeReminders && document.visibilityState !== 'hidden') recordVisit();
  const requestPermission = Boolean((iosWake || androidWake) && state.needsNotificationPermission
    && state.wakeReminderEnabled);
  if (requestPermission) {
    delete state.needsNotificationPermission;
    persist();
  }
  syncWakeReminder({ requestPermission });
  syncWidget();

  if (cloudBridge) {
    const toggle = find('cloud');
    const status = find('cloud-status');
    try { toggle.checked = localStorage.getItem(cloudEnabledKey) !== 'off'; }
    catch { toggle.checked = true; }
    function paintCloud(message = '') {
      status.textContent = toggle.checked ? message || '기상 기록, 목표, 할 일을 같은 Apple 계정의 기기와 동기화해요.' : '';
      status.hidden = !toggle.checked;
    }
    toggle.onchange = () => {
      try { localStorage.setItem(cloudEnabledKey, toggle.checked ? 'on' : 'off'); }
      catch { toggle.checked = !toggle.checked; toast('동기화 설정을 저장할 수 없어요.'); }
      clearTimeout(cloudTimer);
      if (!toggle.checked) cloudBridge.postMessage('cancel');
      paintCloud();
      queueCloud(0);
    };
    window.haruMergeMorningCloud = source => {
      if (!toggle.checked || editorOpen || !goalForm.hidden) return null;
      const remote = decodeMorningCloud(source);
      const local = captureMorning(state.cloudRecords || {},state,state.cloudRecords ? Date.now() : 0);
      const records = mergeMorning(local,remote);
      if (JSON.stringify(records) !== JSON.stringify(state.cloudRecords)) {
        const changed = JSON.stringify(local) !== JSON.stringify(records);
        const next = changed ? applyMorning(state,records) : {...state};
        next.cloudRecords = records;
        localStorage.setItem(storageKey, JSON.stringify(next));
        state = next;
        if (changed) {
          renderGoal();
          renderTask();
          renderHistory();
          syncWidget();
          reconcileReminder();
          syncWakeReminder();
        }
      }
      return encodeMorningCloud(records);
    };
    window.addEventListener('haru:morning-cloud', ({detail}) => {
      paintCloud({
        unavailable:'iCloud에 로그인하면 동기화할 수 있어요.',
        accountChanged:'Apple 계정이 바뀌었어요. 기존 계정으로 돌아가면 동기화가 재개돼요.',
        error:'iCloud 동기화를 잠시 완료할 수 없어요. 기록은 이 기기에 저장돼요.',
      }[detail] || '');
      queueCloud(detail === 'retry' ? 1500 : 60000);
    });
    window.addEventListener('haru:foreground', () => queueCloud(0));
    document.addEventListener('visibilitychange', () => { if (!document.hidden) queueCloud(0); });
    paintCloud();
    queueCloud(0);
  }

  return {
    open() {
      weather.refresh();
      ensureDay();
      queueDayRefresh();
      reconcileReminder();
      renderHistory();
    },
    recordVisit,
  };
}
