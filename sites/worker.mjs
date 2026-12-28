import { assets, seeds } from './assets.mjs';

const categories = submissionRules.categories;
const seedIDs = JSON.stringify(seeds.map(quote => quote.id));
const archivedSeedIDs = new Set(seeds.filter(quote => quote.inRotation === false).map(quote => quote.id));
const seedBatches = [];
for (let start = 0; start < seeds.length; start += 50) {
  seedBatches.push(JSON.stringify(seeds.slice(start,start+50)));
}
function validateQuoteText(text) {
  const compact = text.normalize('NFKC').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
  if (submissionRules.blockedTerms.some(term => compact.includes(term.normalize('NFKC').normalize('NFC')))) {
    fail(400,'비속어나 공격적인 표현을 빼고 다시 적어 주세요.');
  }
}
const encoder = new TextEncoder();
const termsVersion = '2026-12-10';
const visibleAuthor = (column) => `NOT EXISTS(SELECT 1 FROM user_blocks b
  WHERE (b.blocker_id=?1 AND b.blocked_id=${column}) OR (b.blocked_id=?1 AND b.blocker_id=${column}))`;
const visibleComment = 'NOT EXISTS(SELECT 1 FROM hidden_comments h WHERE h.comment_id=c.id)';
const sessionAge = 30 * 86400;
const quoteFields = ({id,text,author,category}) => ({id,text,author,category});
const hex = (bytes) => Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2,'0')).join('');
const random = () => hex(crypto.getRandomValues(new Uint8Array(24)));
const hash = async (text) => hex(await crypto.subtle.digest('SHA-256', encoder.encode(text)));
const kst = () => new Date(Date.now() + 32400000).toISOString().slice(0,10);
const dayNumber = date => Math.floor(Date.parse(date + 'T00:00:00Z') / 86400000);
const dateAt = day => new Date(day * 86400000).toISOString().slice(0,10);
function weekStart(day) { return day - (((day + 3) % 7 + 7) % 7); }
const publicUser = (user) => user ? {name:user.name,loginId:user.login_id ?? user.name,admin:!!user.admin} : null;
const cookie = (token, age) => ({'Set-Cookie':`__Host-haru=${token}; Path=/; Max-Age=${age}; Secure; HttpOnly; SameSite=Lax`});
const json = (value, status=200, headers={}) => Response.json(value, {status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...headers}});

class RequestError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
function fail(status, message) { throw new RequestError(status,message); }
function clean(value, max, label, single=false) {
  if (typeof value !== 'string') fail(400,label);
  const normalized = value.normalize('NFC');
  const text = normalized.trim();
  if (!text || [...text].length > max || (single && /[\t\n\r\u0085\u2028\u2029]/u.test(normalized)) ||
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(text)) fail(400,label);
  return text;
}
async function passwordHash(password, salt) {
  const key = await crypto.subtle.importKey('raw',encoder.encode(password),'PBKDF2',false,['deriveBits']);
  return hex(await crypto.subtle.deriveBits({name:'PBKDF2',salt:encoder.encode(salt),iterations:100000,hash:'SHA-256'},key,256));
}
async function verify(password, stored) {
  const [salt, expected] = (stored || '0000000000000000:' + '0'.repeat(64)).split(':');
  const actual = await passwordHash(password,salt);
  let diff = 0;
  for (let i=0;i<actual.length;i++) diff |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
  return !!stored && !diff;
}
function validatePassword(value,min) {
  if (typeof value !== 'string' || [...value].length < min || [...value].length > 128) {
    fail(400,'비밀번호는 6~128자로 입력해 주세요.');
  }
  return value;
}
class Community {
  constructor(db) { this.db = db; }
  statement(sql,...params) { return this.db.prepare(sql).bind(...params); }
  async all(sql,...params) { return (await this.statement(sql,...params).all()).results; }
  first(sql,...params) { return this.statement(sql,...params).first(); }
  run(sql,...params) { return this.statement(sql,...params).run(); }
  async seed() {
    const { seeded, legacy } = await this.first(`SELECT
      NOT EXISTS(
        SELECT 1 FROM json_each(?) seed WHERE NOT EXISTS (SELECT 1 FROM quotes WHERE id=seed.value)
      ) AS seeded,
      EXISTS(SELECT 1 FROM quotes WHERE user_id IS NULL AND author IN (?,?)) AS legacy`,seedIDs,'하루한문장 편집부','누군가의 한 문장 편집부');
    if (legacy) {
      await this.run('UPDATE quotes SET author=? WHERE user_id IS NULL AND author IN (?,?)',
        '누군가의 문장 편집부','하루한문장 편집부','누군가의 한 문장 편집부');
    }
    if (seeded) return;
    await this.db.batch(seedBatches.map(batch => this.statement(`INSERT OR IGNORE INTO quotes(id,text,author,category)
      SELECT json_extract(value,'$.id'),json_extract(value,'$.text'),json_extract(value,'$.author'),json_extract(value,'$.category')
      FROM json_each(?)`,batch)));
  }
  async account(user) {
    if (!user) return null;
    const state = await this.first(`SELECT
      EXISTS(SELECT 1 FROM community_consents WHERE user_id=?1 AND version=?2) AS consent,
      EXISTS(SELECT 1 FROM user_blocks WHERE blocker_id=?1) AS blocks`,user.id,termsVersion);
    return {...publicUser(user),communityConsent:!!state.consent,hasBlocks:!!state.blocks};
  }
  async requireConsent(user) {
    if (!(await this.account(user)).communityConsent) fail(403,'내 정보에서 커뮤니티 운영정책에 동의해 주세요.');
  }
  async block(user, target) {
    if (target == null || target === user.id) fail(400,'차단할 수 없는 사용자예요.');
    await this.run('INSERT OR IGNORE INTO user_blocks VALUES(?,?)',user.id,target);
    return {user:await this.account(user)};
  }
  async weeklyBoard(user,period,sort) {
    const today = kst();
    const monday = dateAt(weekStart(dayNumber(today)));
    const start = period === 'month' ? today.slice(0,7)+'-01' : period === 'all' ? '0001-01-01' : monday;
    const order = sort === 'latest' ? 'q.day DESC,q.rowid DESC' : '(up-down) DESC,q.day,q.rowid';
    const quotes = await this.all(`SELECT q.id,q.text,q.author,q.category,q.day,
      COUNT(CASE WHEN v.value=1 THEN 1 END) AS up,
      COUNT(CASE WHEN v.value=-1 THEN 1 END) AS down,
      COALESCE(MAX(CASE WHEN v.user_id=?1 THEN v.value END),0) AS vote,
      (SELECT COUNT(*) FROM comments c WHERE c.quote_id=q.id AND ${visibleComment} AND ${visibleAuthor('c.user_id')}) AS comments
      FROM quotes q LEFT JOIN quote_votes v ON v.quote_id=q.id
      WHERE q.user_id IS NOT NULL AND q.hidden=0 AND q.day BETWEEN ?2 AND ?3 AND ${visibleAuthor('q.user_id')}
      GROUP BY q.id ORDER BY ${order} LIMIT 100`,
      user?.id ?? null,start,today);
    const counts = await this.first(`SELECT
      COUNT(CASE WHEN day>=?2 THEN 1 END) AS week,
      COUNT(CASE WHEN day>=?3 THEN 1 END) AS month,
      COUNT(*) AS "all"
      FROM quotes q WHERE user_id IS NOT NULL AND hidden=0 AND day<=?4 AND ${visibleAuthor('q.user_id')}`,
      user?.id ?? null,monday,today.slice(0,7)+'-01',today);
    return {quotes,counts};
  }
  async weeklySlate(day) {
    const start = weekStart(day);
    const key = 'week:' + dateAt(start);
    const existing = await this.first('SELECT ids FROM daily WHERE day=?',key);
    if (existing) return JSON.parse(existing.ids);
    if (start > weekStart(dayNumber(kst()))) return [];
    await this.run(`INSERT OR IGNORE INTO daily(day,ids)
      WITH candidates AS (
        SELECT q.id FROM quotes q JOIN quote_votes v ON v.quote_id=q.id
        WHERE q.user_id IS NOT NULL AND q.hidden=0 AND q.day<?
        GROUP BY q.id HAVING SUM(v.value)>0
        ORDER BY SUM(v.value) DESC,COUNT(CASE WHEN v.value=1 THEN 1 END) DESC,q.id LIMIT 50
      ), exposure AS (
        SELECT json_extract(ids,'$[0]') AS id,MAX(day) AS last_day FROM daily
        WHERE length(day)=10 AND day<? GROUP BY id
      )
      SELECT ?,json_group_array(id) FROM (
        SELECT c.id FROM candidates c LEFT JOIN exposure e ON e.id=c.id
        WHERE e.last_day IS NULL OR e.last_day<?
        ORDER BY e.last_day ASC,random() LIMIT 7
      )`,dateAt(start),dateAt(start),key,dateAt(start-28));
    return JSON.parse((await this.first('SELECT ids FROM daily WHERE day=?',key)).ids);
  }
  async daily(date,user=null) {
    const ordinal = Math.floor(Date.parse(date+'T00:00:00Z') / 86400000);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(ordinal) ||
        new Date(ordinal*86400000).toISOString().slice(0,10) !== date) fail(400,'날짜를 확인해 주세요.');
    const base = (await this.all('SELECT id FROM quotes WHERE user_id IS NULL ORDER BY id')).filter(q=>!archivedSeedIDs.has(q.id));
    const offset = ((ordinal % base.length) + base.length) % base.length;
    const rotated = [...base.slice(offset),...base.slice(0,offset)].map(q=>q.id);
    let frozen = await this.first('SELECT ids FROM daily WHERE day=?',date);
    if (!frozen) {
      const visible = new Set((await this.all('SELECT id FROM quotes WHERE hidden=0 AND user_id IS NULL')).map(q=>q.id));
      const curated = rotated.filter(id=>visible.has(id));
      const slate = await this.weeklySlate(ordinal);
      const featured = slate[ordinal-weekStart(ordinal)];
      const ids = [featured,...curated].filter(Boolean).slice(0,3);
      if (date <= kst()) {
        await this.run('INSERT OR IGNORE INTO daily VALUES(?,?)',date,JSON.stringify(ids));
        frozen = await this.first('SELECT ids FROM daily WHERE day=?',date);
      } else frozen = {ids:JSON.stringify(ids)};
    }
    const quotes = [];
    for (const id of new Set([...JSON.parse(frozen.ids),...rotated])) {
      if (archivedSeedIDs.has(id)) continue;
      const q = await this.first(`SELECT id,text,author,category FROM quotes q WHERE id=?2 AND hidden=0 AND ${visibleAuthor('q.user_id')}`,user?.id ?? null,id);
      if (q) quotes.push(q);
      if (quotes.length === 3) break;
    }
    return {quotes};
  }
  async quote(id,user=null) {
    const q = await this.first(`SELECT * FROM quotes q WHERE id=?2 AND hidden=0 AND ${visibleAuthor('q.user_id')}`,user?.id ?? null,id);
    if (!q) fail(404,'문장을 찾을 수 없어요.');
    return q;
  }
  tally(table,column,id,user) {
    return this.first(`SELECT COUNT(CASE WHEN value=1 THEN 1 END) AS up,
      COUNT(CASE WHEN value=-1 THEN 1 END) AS down,
      COALESCE(MAX(CASE WHEN user_id=? THEN value END),0) AS vote FROM ${table} WHERE ${column}=?`,user?.id ?? null,id);
  }
  async detail(q,user,moderating=false) {
    const comments = await this.all(`SELECT c.id,c.text,u.name AS author,c.created_at AS createdAt,COALESCE(c.user_id=?1,0) AS owned,
      (SELECT COUNT(*) FROM comment_votes WHERE comment_id=c.id AND value=1) AS up,
      (SELECT COUNT(*) FROM comment_votes WHERE comment_id=c.id AND value=-1) AS down,
      COALESCE((SELECT value FROM comment_votes WHERE comment_id=c.id AND user_id=?1),0) AS vote
      FROM comments c JOIN users u ON u.id=c.user_id WHERE c.quote_id=?2 AND (?3 OR (${visibleComment} AND ${visibleAuthor('c.user_id')})) ORDER BY c.created_at,c.id`,
      user?.id ?? null,q.id,Number(moderating));
    return {...quoteFields(q),blockable:q.user_id != null && q.user_id !== user?.id,owned:!!user && q.user_id===user.id,...await this.tally('quote_votes','quote_id',q.id,user),comments};
  }
  async queue() {
    const rows = await this.all(`WITH review AS (SELECT q.*,
      (SELECT COUNT(*) FROM reports WHERE quote_id=q.id AND reviewed=0) AS reports,
      (SELECT COUNT(*) FROM quote_votes WHERE quote_id=q.id AND value=1) AS up,
      (SELECT COUNT(*) FROM quote_votes WHERE quote_id=q.id AND value=-1) AS down
      FROM quotes q WHERE q.hidden=0)
      SELECT * FROM review WHERE reports>0 OR (down>=3 AND down>=2*up AND down-up>=3)
      ORDER BY reports DESC, (down-up) DESC, id`);
    return Promise.all(rows.map(async q=>({...quoteFields(q), reports:q.reports,up:q.up,down:q.down,hidden:false,
      reportReasons:(await this.all('SELECT reason FROM reports WHERE quote_id=? AND reviewed=0',q.id)).map(r=>r.reason)})));
  }
  async dashboard() {
    const day = kst();
    const members = await this.all('SELECT id,name,admin,suspended FROM users ORDER BY id DESC');
    const quotes = await this.all(`SELECT id,text,author,category,day,hidden,user_id IS NULL AS seed,
      (SELECT COUNT(*) FROM quote_votes WHERE quote_id=quotes.id AND value=1) AS up,
      (SELECT COUNT(*) FROM quote_votes WHERE quote_id=quotes.id AND value=-1) AS down,
      (SELECT COUNT(*) FROM comments WHERE quote_id=quotes.id) AS commentCount FROM quotes ORDER BY day DESC,id`);
    for (const quote of quotes) { quote.seed = !!quote.seed; quote.hidden = !!quote.hidden; }
    const comments = await this.all(`SELECT c.id,c.text,c.created_at AS createdAt,u.name AS author,q.id AS quoteId,q.text AS quote,
      q.hidden AS quoteHidden, EXISTS(SELECT 1 FROM hidden_comments h WHERE h.comment_id=c.id) AS hidden,
      (SELECT COUNT(*) FROM comment_votes WHERE comment_id=c.id AND value=1) AS up,
      (SELECT COUNT(*) FROM comment_votes WHERE comment_id=c.id AND value=-1) AS down
      FROM comments c JOIN users u ON u.id=c.user_id JOIN quotes q ON q.id=c.quote_id
      ORDER BY c.created_at DESC,c.id DESC LIMIT 200`);
    const reports = await this.all(`SELECT r.quote_id,r.user_id,r.reason,r.reviewed,u.name AS reporter,q.text,q.hidden,NULL AS comment_id
      FROM reports r JOIN users u ON u.id=r.user_id JOIN quotes q ON q.id=r.quote_id
      UNION ALL
      SELECT q.id,r.user_id,r.reason,r.reviewed,u.name,c.text,(q.hidden OR EXISTS(SELECT 1 FROM hidden_comments h WHERE h.comment_id=c.id)),c.id
      FROM comment_reports r JOIN users u ON u.id=r.user_id
      JOIN comments c ON c.id=r.comment_id JOIN quotes q ON q.id=c.quote_id
      ORDER BY 4,1,2`);
    const totals = await this.first(`SELECT (SELECT COUNT(*) FROM comments) AS comments,
      (SELECT COUNT(*) FROM quote_votes)+(SELECT COUNT(*) FROM comment_votes) AS votes`);
    return {day,members,quotes,comments,reports, daily:(await this.daily(day)).quotes,queue:await this.queue(),
      metrics:{'회원':members.length,'오늘 제출':quotes.filter(q=>q.day===day).length,
        '전체 댓글':totals.comments,'전체 반응':totals.votes,'미처리 신고':reports.filter(r=>!r.reviewed&&!r.hidden).length}};
  }
  async manage(body) {
    const {id,action} = body;
    if (action === 'member' && Number.isInteger(id) && typeof body.suspended === 'boolean') {
      await this.db.batch([
        this.statement('UPDATE users SET suspended=? WHERE id=? AND admin=0',Number(body.suspended),id),
        this.statement('DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE id=? AND suspended=1)',id),
      ]);
    } else if (action === 'visibility' && typeof id === 'string' && typeof body.hidden === 'boolean') {
      await this.run('UPDATE quotes SET hidden=? WHERE id=?',Number(body.hidden),id);
    } else if (action === 'review' && typeof id === 'string' && Number.isInteger(body.reporter)) {
      await this.run('UPDATE reports SET reviewed=1 WHERE quote_id=? AND user_id=?',id,body.reporter);
    } else if (action === 'hide-comment' && typeof id === 'string') {
      await this.db.batch([
        this.statement('INSERT OR IGNORE INTO hidden_comments SELECT id FROM comments WHERE id=?',id),
        this.statement('UPDATE comment_reports SET reviewed=1 WHERE comment_id=?',id),
      ]);
    } else if (action === 'restore-comment' && typeof id === 'string') {
      await this.run('DELETE FROM hidden_comments WHERE comment_id=?',id);
    } else if (action === 'review-comment' && typeof id === 'string' && Number.isInteger(body.reporter)) {
      await this.run('UPDATE comment_reports SET reviewed=1 WHERE comment_id=? AND user_id=?',id,body.reporter);
    } else if (['line-breaks','edit-daily-text'].includes(action) && typeof id === 'string') {
      const text = clean(body.text,400,'문장을 1~400자로 입력해 주세요.').replace(/\r\n?/g,'\n');
      const quote = await this.first('SELECT text FROM quotes WHERE id=?',id);
      if (!quote) fail(404,'문장을 찾을 수 없어요.');
      const withoutWhitespace = value => value.normalize('NFC').replace(/\s+/gu,'');
      if (action === 'edit-daily-text' && body.originalText !== quote.text) fail(409,'문장이 변경됐어요. 새로고침한 뒤 다시 시도해 주세요.');
      if (action === 'line-breaks' && withoutWhitespace(text) !== withoutWhitespace(quote.text)) fail(400,'문장 내용은 그대로 두고 줄바꿈만 바꿔 주세요.');
      const result = await this.run('UPDATE quotes SET text=? WHERE id=? AND text=?',text,id,quote.text);
      if (!result.meta.changes) fail(409,'문장이 변경됐어요. 새로고침한 뒤 다시 시도해 주세요.');
    } else if (action === 'seed') {
      const text = clean(body.text,48,'문장을 1~48자로 입력해 주세요.').replace(/\r\n?/g,'\n');
      const author = clean(body.author,48,'출처를 입력해 주세요.',true);
      const category = this.category(body.category);
      if (typeof id === 'string') await this.run('UPDATE quotes SET text=?,author=?,category=? WHERE id=? AND user_id IS NULL',text,author,category,id);
      else if (id == null) await this.run('INSERT INTO quotes(id,text,author,category) VALUES(?,?,?,?)','seed-'+random(),text,author,category);
      else fail(400,'문장 ID를 확인해 주세요.');
    } else fail(400,'관리 작업을 확인해 주세요.');
    return {};
  }
  category(value) {
    if (!categories.includes(value)) fail(400,'분류를 선택해 주세요.');
    return value;
  }
  async vote(table,column,id,user,value) {
    if (![-1,0,1].includes(value)) fail(400,'반응을 확인해 주세요.');
    if (value) await this.run(`INSERT INTO ${table} VALUES(?,?,?) ON CONFLICT(${column},user_id) DO UPDATE SET value=excluded.value`,id,user.id,value);
    else await this.run(`DELETE FROM ${table} WHERE ${column}=? AND user_id=?`,id,user.id);
    return this.tally(table,column,id,user);
  }
}

async function ensureInitialSchema(db) {
  const marker = await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='reports'").bind().first();
  if (!marker) await db.batch(initialSchema.map(sql => db.prepare(sql).bind()));
  const commentReports = await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='comment_reports'").bind().first();
  if (!commentReports) await db.prepare(commentReportSchema).bind().run();
  const columns = async () => (await db.prepare('PRAGMA table_info(users)').bind().all()).results;
  if (!(await columns()).some(column => column.name === 'login_id')) {
    try { await db.prepare('ALTER TABLE users ADD COLUMN login_id TEXT COLLATE NOCASE').bind().run(); }
    catch (error) { if (!(await columns()).some(column => column.name === 'login_id')) throw error; }
  }
  const safety = await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='hidden_comments'").bind().first();
  if (!safety) await db.batch(communitySafetySchema.map(sql => db.prepare(sql).bind()));
  const index = await db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='users_login_id'").bind().first();
  if (!index) await db.prepare('CREATE UNIQUE INDEX IF NOT EXISTS users_login_id ON users(login_id)').bind().run();
}

async function cityWeather(city) {
  if (!Object.hasOwn(weatherCities,city)) fail(400,'지원되는 지역을 선택해 주세요.');
  const [latitude, longitude] = weatherCities[city];
  const query = new URLSearchParams({
    latitude, longitude, timezone:'Asia/Seoul', forecast_days:'1',
    current:'weather_code', daily:'temperature_2m_min,temperature_2m_max',
  });
  const options = () => ({
    signal: AbortSignal.timeout(4000),
    cf: { cacheEverything:true, cacheTtlByStatus:{ '200-299': 600, '400-599': 0 } },
  });
  const endpoints = [
    {
      name:'Open-Meteo',
      url:'https://api.open-meteo.com/v1/forecast?' + query,
      read: forecast => ({
        low: forecast.daily?.temperature_2m_min?.[0],
        high: forecast.daily?.temperature_2m_max?.[0],
        code: forecast.current?.weather_code,
      }),
    },
    {
      name:'wttr.in',
      url:'https://wttr.in/' + latitude + ',' + longitude + '?format=j1',
      read: forecast => {
        const raw = Number(forecast.current_condition?.[0]?.weatherCode ?? NaN);
        const clear = {113:0,116:2,119:3,122:3,143:45,248:45,260:48};
        const snowy = [179,182,185,227,230,281,284,311,314,317,320,323,326,329,332,335,338,350,362,365,368,371,374,377,392,395];
        const storms = [200,386,389];
        return {
          low: Number(forecast.weather?.[0]?.mintempC ?? NaN),
          high: Number(forecast.weather?.[0]?.maxtempC ?? NaN),
          code: Number.isFinite(raw) ? clear[raw] ?? (snowy.includes(raw) ? 73 : storms.includes(raw) ? 95 : 61) : NaN,
        };
      },
    },
  ];
  for (const provider of endpoints) {
    try {
      const response = await fetch(provider.url, options());
      if (!response.ok) {
        console.warn('Weather provider returned HTTP ' + response.status + ': ' + provider.name);
        continue;
      }
      const result = provider.read(await response.json());
      if (Object.values(result).every(Number.isFinite)) {
        return json(result,200,{'Cache-Control':'private, max-age=600','Vary':'User-Agent'});
      }
      console.warn('Incomplete weather response: ' + provider.name);
    } catch (error) {
      console.warn('Weather provider unavailable: ' + provider.name + ' (' + error.name + ')');
    }
  }
  fail(503,'날씨를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.');
}

async function handle(request, env, url) {
  const path = url.pathname;
  const method = request.method;
  if (method === 'GET' && path === '/api/weather') return cityWeather(url.searchParams.get('city'));
  if (method === 'GET' && path === '/api/share-info') {
    let download = 'https://apps.apple.com/kr/app/id6840517204';
    try {
      const configured = new URL(env.HARU_APP_DOWNLOAD_URL);
      if (configured.protocol === 'https:' && ['apps.apple.com','testflight.apple.com','play.google.com'].includes(configured.hostname)) {
        download = configured.href;
      }
    } catch {}
    return json({download});
  }
  await ensureInitialSchema(env.DB);
  const db = new Community(env.DB);
  // Migrate the original administrator's legacy login on the production site only.
  if (url.hostname === 'someonesaid.ildango.chatgpt.site') {
    const legacy = await db.first('SELECT id FROM users WHERE id=1 AND name=? AND admin=1 AND login_id IS NULL','일단고');
    if (legacy) await db.run(`UPDATE users SET login_id=? WHERE id=? AND name=? AND admin=1 AND login_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM users WHERE login_id=? OR (id<>1 AND login_id IS NULL AND name=? COLLATE NOCASE))`,
      'ildango',legacy.id,'일단고','ildango','ildango');
  }
  if (method === 'GET' && path === '/seeds.json') {
    await db.seed();
    const catalog = await db.all('SELECT id,text,author,category FROM quotes WHERE hidden=0 AND user_id IS NULL ORDER BY id');
    return json(catalog.filter(q=>!archivedSeedIDs.has(q.id)));
  }
  const token = request.headers.get('Cookie')?.match(/(?:^|;\s*)__Host-haru=([a-f0-9]{48})(?:;|$)/)?.[1];
  const digest = token ? await hash(token) : '';
  const now = Math.floor(Date.now()/1000);
  const user = token ? await db.first(`SELECT u.*,s.expires AS sessionExpires FROM sessions s JOIN users u ON u.id=s.user_id
    WHERE s.token=? AND s.expires>? AND u.suspended=0`,digest,now) : null;
  const requireUser = () => { if (!user) fail(401,'로그인 후 이용해 주세요.'); };
  const requireAdmin = () => { requireUser(); if (!user.admin) fail(403,'관리자만 이용할 수 있어요.'); };
  const match = path.match(/^\/api\/(quotes|comments)\/([a-zA-Z0-9_-]+)(?:\/(vote|comments|report|hide|block))?$/);
  const [, kind, id, action] = match || [];

  if (method === 'GET') {
    if (path === '/api/daily') { await db.seed(); return json(await db.daily(url.searchParams.get('date') ?? kst(),user)); }
    if (path === '/api/me/blocks') {
      requireUser();
      return json({users:await db.all('SELECT u.id,u.name FROM user_blocks b JOIN users u ON u.id=b.blocked_id WHERE b.blocker_id=? ORDER BY u.name',user.id)});
    }
    if (path === '/api/me') {
      if (user && user.sessionExpires <= now + 7 * 86400) {
        const renewed = await db.run('UPDATE sessions SET expires=? WHERE token=? AND expires>? AND expires<=?',
          now + sessionAge,digest,now,now + 7 * 86400);
        if (renewed.meta.changes) return json({user:await db.account(user)},200,cookie(token,sessionAge));
      }
      return json({user:await db.account(user)});
    }
    if (path === '/api/weekly') return json(await db.weeklyBoard(user,url.searchParams.get('period'),url.searchParams.get('sort')));
    if (path === '/api/me/comments') {
      requireUser();
      const comments = await db.all(`SELECT c.id,c.text,c.created_at AS createdAt,c.quote_id AS quoteId,q.text AS quote,
        (SELECT COUNT(*) FROM comment_votes WHERE comment_id=c.id AND value=1) AS up,
        (SELECT COUNT(*) FROM comment_votes WHERE comment_id=c.id AND value=-1) AS down
        FROM comments c JOIN quotes q ON q.id=c.quote_id
        WHERE c.user_id=?1 AND q.hidden=0 AND ${visibleComment} AND ${visibleAuthor('q.user_id')} ORDER BY c.created_at DESC,c.id`,user.id);
      return json({comments});
    }
    if (path === '/api/me/submissions') {
      requireUser();
      const quotes = await db.all('SELECT * FROM quotes WHERE user_id=? ORDER BY day DESC',user.id);
      return json({quotes:await Promise.all(quotes.map(async q=>({...await db.detail(q,user),hidden:!!q.hidden,day:q.day})))});
    }
    const adminQuote = path.match(/^\/api\/admin\/quotes\/([\w-]+)$/);
    if (adminQuote) {
      requireAdmin();
      const q = await db.first('SELECT * FROM quotes WHERE id=?',adminQuote[1]);
      if (!q) fail(404,'제출 문장을 찾을 수 없어요.');
      return json({...await db.detail(q,user,true),hidden:!!q.hidden});
    }
    if (path === '/api/admin/dashboard') { requireAdmin(); await db.seed(); return json(await db.dashboard()); }
    if (path === '/api/admin') { requireAdmin(); return json({quotes:await db.queue()}); }
    if (kind === 'quotes' && !action) { await db.seed(); return json(await db.detail(await db.quote(id,user),user)); }
  } else if (method === 'POST' || method === 'DELETE') {
    const source = request.headers.get('Origin');
    if (source !== url.origin || request.headers.get('Sec-Fetch-Site') === 'cross-site') fail(403,'이 사이트에서 다시 시도해 주세요.');
    const raw = await request.text();
    if (raw.length > 16000) fail(413,'입력이 너무 길어요.');
    let body;
    try { body = raw ? JSON.parse(raw) : {}; } catch { fail(400,'요청 내용을 확인해 주세요.'); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400,'요청 내용을 확인해 주세요.');
    if (method === 'POST' && (path === '/api/signup' || path === '/api/login')) {
      const signup = path.endsWith('/signup');
      const loginId = clean(body.loginId ?? body.name,24,'아이디를 입력해 주세요.',true);
      const password = validatePassword(body.password,signup ? 6 : 1);
      if (signup) {
        if (!/^[A-Za-z0-9]{1,24}$/.test(loginId) || typeof body.loginId !== 'string') fail(400,'아이디는 영문 또는 숫자 1~24자로 입력해 주세요.');
        const name = clean(body.nickname,24,'닉네임을 1~24자로 입력해 주세요.',true);
        if (body.communityConsent !== termsVersion) fail(400,'이용약관 및 커뮤니티 운영정책에 동의해 주세요.');
        const salt = random();
        const storedPassword = salt+':'+await passwordHash(password,salt);
        const [inserted] = await db.db.batch([
          db.statement(`INSERT OR IGNORE INTO users(name,password,login_id)
            SELECT ?,?,? WHERE NOT EXISTS (SELECT 1 FROM users WHERE login_id IS NULL AND name=? COLLATE NOCASE)`,
          name,storedPassword,loginId,loginId),
          db.statement(`INSERT INTO community_consents SELECT id,?,? FROM users WHERE login_id=? AND password=?`,
          termsVersion,new Date().toISOString(),loginId,storedPassword),
        ]);
        if (!inserted.meta.changes) fail(409,'이미 사용 중인 아이디 또는 닉네임이에요.');
      }
      const account = await db.first('SELECT * FROM users WHERE login_id=? OR (login_id IS NULL AND name=?) ORDER BY login_id IS NULL LIMIT 1',loginId,loginId);
      if (!signup && (!(await verify(password,account?.password)) || account.suspended)) fail(401,'아이디 또는 비밀번호를 확인해 주세요.');
      const next = random();
      await db.db.batch([
        db.statement('DELETE FROM sessions WHERE expires<=? OR token=?',now,digest),
        db.statement('INSERT INTO sessions VALUES(?,?,?)',await hash(next),account.id,now+sessionAge),
      ]);
      return json({user:await db.account(account)},200,cookie(next,sessionAge));
    }
    if (method === 'POST' && path === '/api/logout') {
      if (token) await db.run('DELETE FROM sessions WHERE token=?',digest);
      return json({},200,cookie('',0));
    }
    if ((method === 'DELETE' && path === '/api/me') || (method === 'POST' && path === '/api/delete-account')) {
      const external = method === 'POST' && typeof body.loginId === 'string';
      let account = user;
      if (external) {
        const loginId = clean(body.loginId,24,'아이디를 입력해 주세요.',true);
        account = await db.first('SELECT * FROM users WHERE login_id=? OR (login_id IS NULL AND name=?) ORDER BY login_id IS NULL LIMIT 1',loginId,loginId);
      } else requireUser();
      if (!await verify(validatePassword(body.password,1),account?.password)) fail(403,'아이디 또는 비밀번호를 확인해 주세요.');
      const removed = await db.run('DELETE FROM users WHERE id=? AND password=?',account.id,account.password);
      if (!removed.meta.changes) fail(409,'계정 정보가 변경됐어요. 다시 시도해 주세요.');
      return !external || user?.id === account.id ? json({},200,cookie('',0)) : json({});
    }
    if (method === 'DELETE' && kind && !action) {
      requireUser();
      const table = kind === 'quotes' ? 'quotes' : 'comments';
      const removed = await db.run(`DELETE FROM ${table} WHERE id=? AND user_id=?`,id,user.id);
      if (!removed.meta.changes) fail(404,'삭제할 글을 찾을 수 없어요.');
      return json({});
    }
    if (method === 'POST' && path === '/api/me/profile') {
      requireUser();
      const name = clean(body.nickname,24,'닉네임을 1~24자로 입력해 주세요.',true);
      const updated = await db.db.batch([
        db.statement('UPDATE OR IGNORE users SET login_id=COALESCE(login_id,name),name=? WHERE id=?',name,user.id),
        db.statement('UPDATE quotes SET author=(SELECT name FROM users WHERE id=?) WHERE user_id=?',user.id,user.id),
      ]);
      if (!updated[0].meta.changes) fail(409,'이미 사용 중인 닉네임이에요.');
      return json({user:await db.account({...user,name,login_id:user.login_id ?? user.name})});
    }
    if (method === 'POST' && path === '/api/me/password') {
      requireUser();
      if (!await verify(validatePassword(body.currentPassword,1),user.password)) fail(403,'현재 비밀번호를 확인해 주세요.');
      const salt = random();
      const password = salt+':'+await passwordHash(validatePassword(body.password,6),salt);
      const updated = await db.db.batch([
        db.statement('UPDATE users SET password=? WHERE id=? AND password=?',password,user.id,user.password),
        db.statement('DELETE FROM sessions WHERE user_id=? AND token<>? AND EXISTS(SELECT 1 FROM users WHERE id=? AND password=?)',user.id,digest,user.id,password),
      ]);
      if (!updated[0].meta.changes) fail(409,'비밀번호가 변경됐어요. 다시 시도해 주세요.');
      return json({});
    }
    if (method !== 'POST') fail(404,'페이지를 찾을 수 없어요.');
    requireUser();
    if (path === '/api/admin/claim') {
      // A runtime secret grants only one initial administrator, even under concurrent requests.
      const proof = body.key;
      if (!env.HARU_ADMIN_KEY || typeof proof !== 'string' || proof.length > 256 ||
          await hash(proof) !== await hash(env.HARU_ADMIN_KEY)) fail(403,'관리자 설정 키를 확인해 주세요.');
      const result = await db.run('UPDATE users SET admin=1 WHERE id=? AND NOT EXISTS (SELECT 1 FROM users WHERE admin=1)',user.id);
      if (!result.meta.changes) fail(409,'관리자 계정이 이미 설정되어 있어요.');
      return json({});
    }
    if (path === '/api/admin/manage') { requireAdmin(); return json(await db.manage(body)); }
    if (path === '/api/me/community-consent') {
      if (body.version !== termsVersion) fail(400,'최신 운영정책을 확인해 주세요.');
      await db.run(`INSERT INTO community_consents VALUES(?,?,?) ON CONFLICT(user_id)
        DO UPDATE SET version=excluded.version,accepted_at=excluded.accepted_at WHERE version<>excluded.version`,
      user.id,termsVersion,new Date().toISOString());
      return json({user:await db.account(user)});
    }
    if (path === '/api/me/blocks') {
      if (!Number.isSafeInteger(body.userId)) fail(400,'사용자를 확인해 주세요.');
      await db.run('DELETE FROM user_blocks WHERE blocker_id=? AND blocked_id=?',user.id,body.userId);
      return json({user:await db.account(user)});
    }
    if (path === '/api/quotes') {
      await db.requireConsent(user);
      const maximum = submissionRules.quoteMaxLength;
      const text = clean(body.text,maximum,`문장을 1~${maximum}자로 입력해 주세요.`);
      if (text.split('\n').length > 3) fail(400,'문장은 세 줄까지 입력할 수 있어요.');
      validateQuoteText(text);
      const id = random();
      const result = await db.run('INSERT OR IGNORE INTO quotes(id,text,author,category,user_id,day) VALUES(?,?,?,?,?,?)',id,text,user.name,db.category(body.category ?? '명언'),user.id,kst());
      if (!result.meta.changes) fail(409,'문장은 하루에 한 번 올릴 수 있어요.');
      return json({id});
    }
    if (kind === 'comments' && ['vote','report','block'].includes(action)) {
      const comment = await db.first(`SELECT quote_id,user_id FROM comments c WHERE id=? AND ${visibleComment}`,id);
      if (!comment) fail(404,'댓글을 찾을 수 없어요.');
      await db.quote(comment.quote_id,user);
      if (action === 'block') return json(await db.block(user,comment.user_id));
      if (!await db.first(`SELECT id FROM comments c WHERE id=?2 AND ${visibleAuthor('c.user_id')}`,user.id,id)) fail(404,'댓글을 찾을 수 없어요.');
      if (action === 'vote') return json(await db.vote('comment_votes','comment_id',id,user,body.value));
      const reason = clean(body.reason,400,'신고 이유를 1~400자로 입력해 주세요.');
      await db.run(`INSERT INTO comment_reports(comment_id,user_id,reason) VALUES(?,?,?)
        ON CONFLICT(comment_id,user_id) DO UPDATE SET reason=excluded.reason,reviewed=0`,id,user.id,reason);
      return json({});
    }
    if (kind === 'quotes' && action) {
      await db.seed();
      if (action === 'hide') { requireAdmin(); await db.quote(id); return json(await db.manage({action:'visibility',id,hidden:true})); }
      if (action === 'block') return json(await db.block(user,(await db.quote(id)).user_id));
      await db.quote(id,user);
      if (action === 'vote') {
        await db.weeklySlate(dayNumber(kst()));
        return json(await db.vote('quote_votes','quote_id',id,user,body.value));
      }
      if (action === 'comments') {
        await db.requireConsent(user);
        const commentID = random();
        const text = clean(body.text,400,'댓글을 1~400자로 입력해 주세요.');
        validateQuoteText(text);
        await db.run('INSERT INTO comments VALUES(?,?,?,?,?)',commentID,id,user.id,text,new Date().toISOString());
        return json({id:commentID});
      }
      const reason = clean(body.reason,400,'신고 이유를 1~400자로 입력해 주세요.');
      await db.run(`INSERT INTO reports(quote_id,user_id,reason) VALUES(?,?,?)
        ON CONFLICT(quote_id,user_id) DO UPDATE SET reason=excluded.reason,reviewed=0`,id,user.id,reason);
      return json({});
    }
  }
  fail(404,'페이지를 찾을 수 없어요.');
}

const publicPages = new Map([
  ['/privacy', '/privacy.html'],
  ['/support', '/support.html'],
  ['/terms', '/terms.html'],
  ['/delete-account', '/delete-account.html'],
  ['/make-image', '/make-image.html'],
  ['/download', '/download.html'],
]);
const publicFiles = new Set([
  ...publicPages.values(), '/public-pages.css', '/make-image.js', '/card-tools.js',
  '/icons.js', '/style.css', '/legal.css', '/legal.js', '/screen-heading.css', '/delete-account.js',
]);

function isAppWebView(agent) {
  // The released iOS app still sends the standard iOS WKWebView user agent.
  return /\bHaruAndroid\b/.test(agent) ||
    (/\b(?:iPhone|iPad|iPod)\b/.test(agent) && /\bAppleWebKit\//.test(agent) &&
      /\bMobile\//.test(agent) && !/\b(?:Safari|CriOS|FxiOS|EdgiOS)\//.test(agent));
}

const experienceExpiry = Date.parse('2027-02-01T00:00:00+09:00');
const experienceTokenHash = '78bd15935cf23528576bfff2535e7ede88181b03474aeff82d9f4c6528723f4c';
const experienceAssets = new Set([
  '/experience.js','/app.js','/card-tools.js','/icons.js','/community.js','/morning.js',
  '/morning-weather.js','/morning-backup.js','/tab-motion.js','/nature-sound.js','/morning.css',
]);

async function serveExperience(path,method) {
  const match = path.match(/^\/experience\/([A-Za-z0-9_-]{32})(\/[^/]+|\/)?$/);
  if (!match || Date.now() >= experienceExpiry || await hash(match[1]) !== experienceTokenHash) {
    return new Response('Not found',{status:404,headers:{'Cache-Control':'no-store'}});
  }
  const prefix = '/experience/' + match[1] + '/';
  const route = match[2];
  const headers = {'Cache-Control':'no-store','Referrer-Policy':'no-referrer',
    'X-Robots-Tag':'noindex, nofollow','X-Content-Type-Options':'nosniff'};
  if (!route) return new Response(null,{status:307,headers:{...headers,Location:prefix}});
  if (route === '/') {
    const html = assets['/index.html'][1]
      .replace(/<script type="module" src="\/app\.js[^"]*"><\/script>/,
        '<script type="module" src="'+prefix+'experience.js"></script>')
      .replace('href="/morning.css','href="'+prefix+'morning.css');
    return new Response(method === 'HEAD' ? null : html,{headers:{...headers,
      'Content-Type':'text/html; charset=utf-8',
      'Content-Security-Policy':"default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self'; connect-src 'none'; form-action 'none'; frame-ancestors 'none'"}});
  }
  const asset = experienceAssets.has(route) && assets[route];
  if (!asset) return new Response('Not found',{status:404,headers});
  return new Response(method === 'HEAD' ? null : asset[1],{headers:{...headers,'Content-Type':asset[0]}});
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const agent = request.headers.get('User-Agent') || '';
    const app = isAppWebView(agent);
    const read = request.method === 'GET' || request.method === 'HEAD';
    if (read && path.startsWith('/experience/')) return serveExperience(path,request.method);
    if (path.startsWith('/api/') || path === '/seeds.json') {
      // The released iOS widget and wake notifications also fetch daily quotes using URLSession.
      const nativeDaily = path === '/api/daily' && read && !/Mozilla\//.test(agent)
        && !request.headers.has('Sec-Fetch-Mode');
      const publicDeletion = path === '/api/delete-account' && request.method === 'POST';
      if (!app && !nativeDaily && !publicDeletion) {
        return json({error:'누군가의 문장 앱에서 이용해 주세요.'},403);
      }
      try { return await handle(request,env,url); }
      catch (error) {
        if (error instanceof RequestError) return json({error:error.message},error.status);
        console.error('Community request failed',error.message);
        return json({error:'잠시 후 다시 시도해 주세요.'},503);
      }
    }
    if (!read) return new Response(null,{status:405,headers:{Allow:'GET, HEAD'}});
    const page = publicPages.get(path.replace(/\/$/,''));
    let route = page || path;
    if (path === '/' || path === '/index.html' || /^\/q\/[\w-]+\/?$/.test(path)) {
      route = app ? '/index.html' : '/download.html';
    } else if (app && (path === '/admin' || path === '/admin/')) {
      route = '/admin.html';
    } else if (app && (path === '/admin/setup' || path === '/admin/setup/')) {
      route = '/admin-setup.html';
    }
    if (!app && !publicFiles.has(route) && !route.startsWith('/assets/')) {
      return new Response('Not found',{status:404,headers:{'Cache-Control':'no-store','Vary':'User-Agent'}});
    }
    const asset = Object.hasOwn(assets,route) ? assets[route] : null;
    if (!asset) return new Response('Not found',{status:404});
    const [type, body, binary] = asset;
    const cache = /\.html$/.test(route) ? 'no-store' : /\.(?:css|js)$/.test(route) ? 'no-cache' : 'public, max-age=300';
    const content = route === '/index.html'
      ? body.replace(/<script type="module" src="(\/app\.js[^"]*)"><\/script>/,
        '<script type="module">if (document.documentElement.hasAttribute("data-haru-native")) import("$1"); else location.replace("/download");</script>')
      : binary ? Uint8Array.from(atob(body),c=>c.charCodeAt(0)) : body;
    return new Response(request.method === 'HEAD' ? null : content,
      {headers:{'Content-Type':type,'Cache-Control':cache,'Vary':'User-Agent','X-Content-Type-Options':'nosniff',
        ...(page ? {'Content-Security-Policy':"frame-ancestors 'self'"} : {})}});
  },
};
