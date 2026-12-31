const format = 'someonesaid.morning';
const maxBytes = 1_000_000;
const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const dateKey = /^\d{4}-\d{2}-\d{2}$/;
const instant = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
const text = (value, max) => typeof value === 'string' && value.length > 0 && value.length <= max;
const object = value => value && typeof value === 'object' && !Array.isArray(value);

export function parseMorningBackup(source) {
  if (new TextEncoder().encode(source).length > maxBytes) throw new Error('백업 파일이 너무 커요.');
  const file = JSON.parse(source);
  const data = file?.data;
  if (file?.format !== format || file.version !== 1 || !object(data) ||
      !clock.test(data.wake) || !clock.test(data.reminderTime) ||
      !Array.isArray(data.routines) || !object(data.days)) throw new Error('백업 형식이 올바르지 않아요.');
  const routines = data.routines.map(item => {
    if (!object(item) || typeof item.id !== "string" || !/^[0-9a-f]+(?:-[0-9a-f.]+)+$/i.test(item.id) || !text(item.label, 60)) throw new Error('루틴 기록이 올바르지 않아요.');
    return { id: item.id, label: item.label, removed: item.removed === true };
  });
  const ids = new Set(routines.map(item => item.id));
  if (ids.size !== routines.length) throw new Error('중복 루틴이 있어요.');
  const days = Object.fromEntries(Object.entries(data.days).map(([key, day]) => {
    if (!dateKey.test(key) || !instant(key) || new Date(key).toISOString().slice(0, 10) !== key ||
        !object(day) || !object(day.routineChecks) || !Array.isArray(day.events)) throw new Error('날짜별 기록이 올바르지 않아요.');
    const routineChecks = Object.fromEntries(Object.entries(day.routineChecks).filter(([id, checked]) =>
      ids.has(id) && typeof checked === 'boolean'));
    const events = day.events.map(event => {
      if (!object(event) || !['visit','routine','task','edit','delete','complete','undo','copy-practice'].includes(event.kind) || !instant(event.at) ||
          (event.label != null && !text(event.label, 120)) || (event.time != null && !clock.test(event.time))) {
        throw new Error('타임라인 기록이 올바르지 않아요.');
      }
      return { kind: event.kind, at: event.at, label: event.label, time: event.time, taskId: text(event.taskId,100) ? event.taskId : undefined };
    });
    const record = { routineChecks, events };
    if (day.visitDismissed === true) record.visitDismissed = true;
    if (day.visit != null) {
      if (!instant(day.visit.at) || !clock.test(day.visit.time)) throw new Error('첫 접속 기록이 올바르지 않아요.');
      record.visit = { at: day.visit.at, time: day.visit.time };
    }
    if (day.task != null) {
      if (!text(day.task.label, 120) || (day.task.reminder != null && !clock.test(day.task.reminder))) {
        throw new Error('할 일 기록이 올바르지 않아요.');
      }
      record.task = { label: day.task.label, reminder: day.task.reminder ?? null, done: day.task.done === true };
    }
    return [key, record];
  }));
  let todos;
  if (data.todos !== undefined) {
    if (!Array.isArray(data.todos)) throw new Error('할 일 목록이 올바르지 않아요.');
    todos = data.todos.map(item => {
      if (!object(item) || !text(item.id,100) || !/^[a-z0-9.-]+$/i.test(item.id) ||
          !text(item.label,120) || (item.doneOn != null && (!dateKey.test(item.doneOn) || !instant(item.doneOn)))) {
        throw new Error('할 일이 올바르지 않아요.');
      }
      return { id:item.id, label:item.label, doneOn:item.doneOn ?? null, ...(instant(item.reminderAt) ? {reminderAt:item.reminderAt} : {}) };
    });
    if (new Set(todos.map(item => item.id)).size !== todos.length) throw new Error('중복 할 일이 있어요.');
  }
  return { wake: data.wake, reminderTime: data.reminderTime, routines, todos, days, goal: text(data.goal, 120) ? data.goal : '', wakeReminderEnabled: data.wakeReminderEnabled === true, wakeReminderContent: data.wakeReminderContent === 'goal' ? 'goal' : 'quote', reminderEnabled: typeof data.reminderEnabled === 'boolean' ? data.reminderEnabled : undefined };
}

export function initMorningBackup(panel, getState, restore) {
  const status = panel.querySelector('[role="status"]');
  const input = panel.querySelector('input[type="file"]');
  const confirmation = panel.querySelector('[data-backup-confirmation]');
  const ios = window.webkit?.messageHandlers?.haruMorningBackup;
  const android = /\bHaruBackup\b/.test(navigator.userAgent);
  let candidate;
  function reset() {
    candidate = undefined;
    confirmation.hidden = true;
  }
  function review(source) {
    reset();
    try {
      candidate = parseMorningBackup(source);
      status.textContent = '';
      confirmation.hidden = false;
      confirmation.querySelector('button').focus();
    } catch {
      status.textContent = '백업을 읽을 수 없어요. 좋은 아침에서 만든 백업 파일을 선택해 주세요.';
    }
  }
  panel.querySelector('[data-backup-export]').onclick = () => {
    reset();
    status.textContent = '';
    const { wake, reminderTime, routines, todos, days, goal, reminderEnabled, wakeReminderEnabled, wakeReminderContent } = getState();
    const source = JSON.stringify({ format, version: 1, data: { wake, reminderTime, routines, todos, days, goal, reminderEnabled, wakeReminderEnabled, wakeReminderContent } });
    const blob = new Blob([source], { type: 'application/json' });
    if (blob.size > maxBytes) {
      status.textContent = '백업 파일이 너무 커서 저장할 수 없어요.';
      return;
    }
    if (ios) {
      ios.postMessage(source);
    } else if (android) {
      const bytes = new TextEncoder().encode(source);
      let binary = '';
      for (let offset = 0; offset < bytes.length; offset += 8192) {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
      }
      location.href = 'haru-backup://export#' + btoa(binary);
    } else {
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = 'someonesaid-morning-' + new Date().toISOString().slice(0, 10) + '.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    }
  };
  panel.querySelector('[data-backup-import]').onclick = () => {
    reset();
    status.textContent = '';
    if (android) location.href = 'haru-backup://import';
    else input.click();
  };
  input.onchange = async () => {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try {
      if (file.size > maxBytes) throw new Error();
      review(await file.text());
    } catch {
      status.textContent = '백업 파일을 읽을 수 없어요.';
    }
  };
  panel.querySelector('[data-backup-cancel]').onclick = reset;
  panel.querySelector('[data-backup-restore]').onclick = () => {
    if (!candidate) return;
    try {
      restore(candidate);
      reset();
      status.textContent = '아침 기록을 복원했어요.';
    } catch {
      status.textContent = '아침 기록을 저장할 수 없어요.';
    }
  };
  window.addEventListener('haru:morning-backup', ({ detail }) => {
    if (typeof detail?.source === 'string') review(detail.source);
    else if (detail?.status === 'saved') status.textContent = '백업 파일을 저장했어요.';
    else if (detail?.status === 'error') status.textContent = '백업 파일 작업을 완료하지 못했어요.';
  });
}
