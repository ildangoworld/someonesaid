const version = 1;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const key = (...parts) => JSON.stringify(parts);

export function captureMorning(records, state, now = Date.now()) {
  const current = {};
  if (state.goal) current[key('goal')] = state.goal;
  for (const task of state.todos) current[key('todo', task.id)] = task;
  for (const [day, record] of Object.entries(state.days)) {
    if (record.visit || record.visitDismissed) current[key('visit', day)] = record.visitDismissed ? false : record.visit;
    for (const event of record.events || []) {
      if (event.kind === 'visit') continue;
      const id = event.kind === 'complete' && event.taskId ? event.taskId : key(event.at,event.taskId,event.label,event.time);
      current[key('event', day, event.kind, id)] = event;
    }
  }
  let stamp = now;
  for (const record of Object.values(records)) stamp = Math.max(stamp, record.stamp + 1);
  const result = {...records};
  for (const id of new Set([...Object.keys(records), ...Object.keys(current)])) {
    const value = current[id] ?? null;
    if (!same(value,records[id]?.value ?? null)) result[id] = {stamp, value};
  }
  return result;
}

export function mergeMorning(local, remote) {
  const merged = {...local};
  for (const [id, incoming] of Object.entries(remote)) {
    const existing = local[id];
    if (existing && JSON.parse(id)[0] === 'visit') {
      const a = existing.value;
      const b = incoming.value;
      if (a && b) {
        if (b.at < a.at || (b.at === a.at && JSON.stringify(b) < JSON.stringify(a))) merged[id] = incoming;
        continue;
      }
      // An explicit timeline deletion wins over another device's first visit.
      if (a === false || b === false) {
        merged[id] = a === false ? existing : incoming;
        continue;
      }
    }
    if (!existing || incoming.stamp > existing.stamp ||
        (incoming.stamp === existing.stamp && JSON.stringify(incoming.value) > JSON.stringify(existing.value))) {
      merged[id] = incoming;
    }
  }
  return merged;
}

export function applyMorning(state, records) {
  const days = Object.fromEntries(Object.entries(state.days).map(([day, record]) => {
    const {visit, visitDismissed, events, ...legacy} = record;
    return [day,{...legacy, events:[]}];
  }));
  const todos = new Map();
  let goal = '';
  for (const [id, {value}] of Object.entries(records)) {
    if (value === null) continue;
    const [kind, part] = JSON.parse(id);
    if (kind === 'goal') goal = value;
    if (kind === 'todo') todos.set(part,value);
    if (kind === 'visit' || kind === 'event') {
      const day = days[part] ||= {routineChecks:{},events:[]};
      if (kind === 'event') {
        if (!value.taskId || records[key('todo', value.taskId)]?.value !== null) day.events.push(value);
      }
      else if (value === false) day.visitDismissed = true;
      else {
        day.visit = value;
        day.events.push({...value,kind:'visit'});
      }
    }
  }
  const order = [...state.todos.map(todo => todo.id),...todos.keys()];
  return {...state, goal, days, todos:[...new Set(order)].filter(id=>todos.has(id)).map(id=>todos.get(id))};
}

export function decodeMorningCloud(source) {
  if (!source) return {};
  const data = JSON.parse(source);
  if (data?.version !== version || !data.records || Array.isArray(data.records) || typeof data.records !== 'object') {
    throw new Error('Unsupported morning sync format');
  }
  for (const [id, entry] of Object.entries(data.records)) {
    const parts = JSON.parse(id);
    const [kind, part] = Array.isArray(parts) ? parts : [];
    const validKey = kind === 'goal' && parts.length === 1 ||
      kind === 'todo' && parts.length === 2 && typeof part === 'string' ||
      (kind === 'visit' || kind === 'event') && typeof part === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(part);
    if (!validKey || !Number.isSafeInteger(entry?.stamp) || !Object.hasOwn(entry,'value')) throw new Error('Invalid morning record');
    const value = entry.value;
    if (value === null) continue;
    const validValue = kind === 'goal' ? typeof value === 'string' :
      kind === 'todo' ? value?.id === part && typeof value.label === 'string' :
      kind === 'visit' && value === false || typeof value?.at === 'string' &&
        (kind === 'visit' ? typeof value.time === 'string' : typeof value.kind === 'string');
    if (!validValue) throw new Error('Invalid morning value');
  }
  return data.records;
}

export function encodeMorningCloud(records) {
  return JSON.stringify({version, records:Object.fromEntries(Object.keys(records).sort().map(id=>[id,records[id]]))});
}
