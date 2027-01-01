import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import worker from '../dist/server/index.js';

const sqlite = new DatabaseSync(':memory:');
sqlite.exec('PRAGMA foreign_keys=ON');
const DB = {
  prepare(sql) { return {bind(...values) {
    const s=()=>sqlite.prepare(sql);
    return {all:()=>({results:s().all(...values)}),first:()=>s().get(...values),
      run:()=>({meta:s().run(...values)})};
  }}; },
  async batch(statements) {
    sqlite.exec('BEGIN');
    try {
      const results = statements.map(s=>s.run());
      sqlite.exec('COMMIT');
      return results;
    } catch (error) { sqlite.exec('ROLLBACK'); throw error; }
  },
};
const root = 'https://test.example';
const env = {DB,HARU_ADMIN_KEY:'hosted-test-only'};
const android = 'Mozilla/5.0 (Linux; Android 15; wv) AppleWebKit/537.36 HaruAndroid';
const ios = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
const safari = ios + ' Version/18.0 Safari/604.1';
const browser = (path, init={}) => worker.fetch(new Request(root+path,{
  ...init, headers:{'User-Agent':safari,'Sec-Fetch-Mode':'navigate',...init.headers},
}),env);
for (const path of ['/', '/index.html', '/q/seed-01']) {
  const landing = await browser(path);
  assert.equal(landing.status,200);
  assert.match(landing.headers.get('vary'),/User-Agent/i);
  const html = await landing.text();
  assert.equal((html.match(/play\.google\.com\/store\/apps\/details\?id=app\.haru\.quote&amp;pcampaignid=web_share/g) || []).length,2);
  assert.doesNotMatch(html,/출시 예정/);
  assert.match(html,/apps\.apple\.com\/kr\/app\/id6840517204/);
}
for (const agent of [android, ios]) {
  const response = await browser('/',{headers:{'User-Agent':agent}});
  assert.match(await response.text(),/hasAttribute\("data-haru-native"\)/);
}
for (const path of ['/api/daily','/api/signup','/api/quotes','/api/admin/dashboard','/seeds.json']) {
  assert.equal((await browser(path)).status,403);
}
for (const path of ['/admin','/admin.html','/admin-setup.html','/app.js']) {
  assert.equal((await browser(path)).status,404);
}
for (const path of ['/privacy','/terms','/support','/delete-account','/make-image','/make-image.js','/card-tools.js']) {
  assert.equal((await browser(path)).status,200);
}
assert.match(await (await browser('/make-image')).text(),/image-form/);
async function call(path,{method='GET',body,session}={}) {
  const response=await worker.fetch(new Request(root+path,{method,
    headers:{Origin:root,'User-Agent':android,...(session ? {Cookie:session} : {})},
    body:body===undefined?undefined:JSON.stringify(body)}),env);
  return {status:response.status,data:await response.json(),session:response.headers.get('set-cookie')?.split(';')[0]};
}
const submit = (path,body,session)=>call(path,{method:'POST',body,session});
const accept = (session) => submit('/api/me/community-consent',{version:'2026-12-10'},session);
const signup = (nickname,password) => submit('/api/signup',{
  loginId:'user'+Buffer.from(nickname).toString('hex').slice(0,20),nickname,password,communityConsent:'2026-12-10',
});
for (const path of ['/admin','/privacy','/terms','/support','/delete-account']) {
  assert.equal((await worker.fetch(new Request(root+path,{headers:{'User-Agent':ios}}),env)).status,200);
}
const credentials = {loginId:'newmember',nickname:'새 가입자',password:'testpassword'};
assert.equal((await submit('/api/signup',credentials)).status,400);
assert.equal((await submit('/api/signup',{...credentials,communityConsent:'old'})).status,400);
const newMember = await submit('/api/signup',{...credentials,communityConsent:'2026-12-10'});
assert.equal(newMember.data.user.communityConsent,true);
assert.equal(newMember.data.user.hasBlocks,false);
sqlite.prepare('DELETE FROM community_consents WHERE user_id=(SELECT id FROM users WHERE login_id=?)').run('newmember');
assert.equal((await submit('/api/quotes',{text:'첫 문장'},newMember.session)).status,403);
assert.equal((await submit('/api/me/community-consent',{version:'old'},newMember.session)).status,400);
assert.equal((await accept(newMember.session)).data.user.communityConsent,true);
assert.equal((await submit('/api/delete-account',{loginId:'newmember',password:'incorrect'})).status,403);
sqlite.prepare('UPDATE users SET suspended=1 WHERE login_id=?').run('newmember');
assert.equal((await browser('/api/delete-account',{
  method:'POST', headers:{Origin:root,'Content-Type':'application/json','Sec-Fetch-Mode':'cors'},
  body:JSON.stringify({loginId:'newmember',password:'testpassword'}),
})).status,200);
assert.equal(sqlite.prepare('SELECT COUNT(*) AS count FROM community_consents').get().count,0);
// Upgrade a populated deployment without deleting saved or moderated quotes.
const catalog = JSON.parse(readFileSync(new URL('../shared/seeds.json',import.meta.url),'utf8'));
const active = catalog.filter(quote=>quote.inRotation !== false);
assert.equal(active.length,300);
assert.ok(active.every(quote=>quote.source && quote.author));
const insertSeed = sqlite.prepare('INSERT INTO quotes(id,text,author,category) VALUES(?,?,?,?)');
for (const quote of catalog.slice(0,71)) insertSeed.run(quote.id,quote.text,quote.author,quote.category);
sqlite.prepare('UPDATE quotes SET author=?,text=? WHERE id=?').run('하루한문장 편집부','운영자가 수정한 문장','seed-01');
sqlite.prepare('UPDATE quotes SET hidden=1 WHERE id=?').run('seed-02');
const date = new Date(Date.now()+32400000).toISOString().slice(0,10);
sqlite.prepare('INSERT INTO daily(day,ids) VALUES(?,?)').run(date,JSON.stringify(['seed-01',active[0].id,'seed-03']));
const upgraded = (await call('/seeds.json')).data;
assert.deepEqual(upgraded.map(q=>q.id),active.map(q=>q.id));
const archived = await call('/api/quotes/seed-01');
assert.equal(archived.data.text,'운영자가 수정한 문장');
assert.equal(archived.data.author,'누군가의 문장 편집부');
assert.equal((await call('/api/quotes/seed-02')).status,404);
const todayQuotes = (await call('/api/daily')).data.quotes;
assert.equal(todayQuotes.length,3);
assert.equal(todayQuotes[0].id,active[0].id);
assert.ok(todayQuotes.every(q=>active.some(seed=>seed.id===q.id)));
const ordinal = Math.floor(Date.parse(date+'T00:00:00Z') / 86400000);
const nextCollection = ordinal + 1 + (36 - (ordinal + 1) % active.length + active.length) % active.length;
const previewDate = new Date(nextCollection * 86400000).toISOString().slice(0,10);
assert.deepEqual((await call('/api/daily?date='+previewDate)).data.quotes.map(q=>q.id),active.slice(36,39).map(q=>q.id));
const reader = await signup('독자','testpassword');
const operator = await signup('운영자','testpassword');
assert.equal(reader.status,200);
assert.equal((await submit('/api/quotes',{text:'씨. 발',category:'명언'},reader.session)).status,400);

assert.equal((await call('/api/admin/dashboard',{session:reader.session})).status,403);
assert.equal((await submit('/api/admin/claim',{key:env.HARU_ADMIN_KEY},operator.session)).status,200);
const quote = await submit('/api/quotes',{text:'한 문장',category:'위로'},reader.session);
assert.equal(quote.status,200);
assert.equal((await submit('/api/quotes',{text:'두 번째',category:'위로'},reader.session)).status,409);
const path = '/api/quotes/'+quote.data.id;
const formatted = {action:'line-breaks',id:quote.data.id,text:'한\n문장'};
assert.equal((await submit('/api/admin/manage',formatted,reader.session)).status,403);
assert.equal((await submit('/api/admin/manage',{...formatted,text:'다른 문장'},operator.session)).status,400);
assert.equal((await submit('/api/admin/manage',formatted,operator.session)).status,200);
assert.equal(sqlite.prepare('SELECT text FROM quotes WHERE id=?').get(formatted.id).text,formatted.text);
const edit = {action:'edit-daily-text',id:formatted.id,originalText:formatted.text,text:'한 문장.\n새 구절을 보탰어요.'};
assert.equal((await submit('/api/admin/manage',edit,reader.session)).status,403);
assert.equal((await submit('/api/admin/manage',edit,operator.session)).status,200);
assert.equal((await call(path,{session:reader.session})).data.text,edit.text);
assert.equal((await submit('/api/admin/manage',edit,operator.session)).status,409);
const editedSeed = {action:'seed',id:active[0].id,text:'첫 구절\n다음 구절',author:'출처',category:'명언'};
assert.equal((await submit('/api/admin/manage',editedSeed,operator.session)).status,200);
assert.equal(sqlite.prepare('SELECT text FROM quotes WHERE id=?').get(editedSeed.id).text,editedSeed.text);
const comment = await submit(path+'/comments',{text:'좋아요'},operator.session);
assert.equal(comment.status,200);
const reportPath = '/api/comments/'+comment.data.id+'/report';
assert.equal((await submit(reportPath,{reason:'검토'})).status,401);
assert.equal((await submit(reportPath,{reason:'댓글 검토'},reader.session)).status,200);
assert.equal((await submit(path+'/vote',{value:1},operator.session)).data.up,1);
assert.equal((await submit(path+'/report',{reason:'검토'},operator.session)).status,200);
const dashboard = await call('/api/admin/dashboard',{session:operator.session});
assert.equal(dashboard.data.reports.length,2);
const listedComment = dashboard.data.comments.find(item => item.id === comment.data.id);
assert.equal(listedComment.quoteId, path.split('/').at(-1));
assert.equal(listedComment.hidden, 0);
assert.equal(dashboard.data.quotes.find(item => item.id === listedComment.quoteId).commentCount, 1);

const commentReport = dashboard.data.reports.find(report=>report.comment_id===comment.data.id);
assert.equal(commentReport.reason,'댓글 검토');
assert.equal((await submit('/api/admin/manage',{action:'review-comment',id:comment.data.id,reporter:commentReport.user_id},operator.session)).status,200);
assert.equal((await call('/api/admin/dashboard',{session:operator.session})).data.reports.find(report=>report.comment_id===comment.data.id).reviewed,1);
assert.deepEqual(dashboard.data.daily,(await call('/api/daily')).data.quotes);
assert.equal((await submit(path+'/hide',{},operator.session)).status,200);
assert.equal((await call(path)).status,404);
const adminDetail = '/api/admin/quotes/' + quote.data.id;
assert.equal((await call(adminDetail,{session:reader.session})).status,403);
const hiddenDetail = await call(adminDetail,{session:operator.session});
assert.equal(hiddenDetail.data.hidden,true);
assert.equal(hiddenDetail.data.comments[0].text,'좋아요');
const seedPath = '/api/quotes/' + (await call('/api/daily')).data.quotes[0].id;
const seedComment = await submit(seedPath+'/comments',{text:'다른 사람의 댓글'},operator.session);
assert.equal((await submit(seedPath+'/comments',{text:'씨. 발'},operator.session)).status,400);
const seedCommentPath = '/api/comments/' + seedComment.data.id;
assert.equal((await submit(seedCommentPath+'/block',{},reader.session)).data.user.hasBlocks,true);
assert.equal((await call(seedPath,{session:reader.session})).data.comments.length,0);
assert.equal((await call(seedPath)).data.comments.length,1);
assert.equal((await call('/api/weekly',{session:operator.session})).data.counts.all,0);
const blocked = (await call('/api/me/blocks',{session:reader.session})).data.users[0];
assert.equal(blocked.name,'운영자');
assert.equal((await submit('/api/me/blocks',{userId:blocked.id},reader.session)).data.user.hasBlocks,false);
assert.equal((await call(seedPath,{session:reader.session})).data.comments.length,1);
assert.equal((await submit('/api/admin/manage',{action:'hide-comment',id:seedComment.data.id},reader.session)).status,403);
assert.equal((await submit('/api/admin/manage',{action:'hide-comment',id:seedComment.data.id},operator.session)).status,200);
assert.equal((await call(seedPath)).data.comments.length,0);
const history = await call('/api/me/submissions',{session:reader.session});
assert.equal(history.data.quotes[0].comments[0].text,'좋아요');
assert.equal(history.data.quotes[0].hidden,true);
assert.equal((await call('/api/me',{method:'DELETE',body:{password:'testpassword'},session:reader.session})).status,200);
assert.equal((await call('/api/me',{session:reader.session})).data.user,null);
const account = await submit('/api/signup',{loginId:'Travel2',nickname:'별빛',password:'secret6',communityConsent:'2026-12-10'});
assert.equal(account.status,200);
assert.equal((await submit('/api/signup',{loginId:'travel2',nickname:'다른별',password:'secret6',communityConsent:'2026-12-10'})).status,409);
assert.equal((await submit('/api/me/profile',{nickname:'새별빛'},account.session)).data.user.name,'새별빛');
assert.equal((await submit('/api/me/password',{currentPassword:'wrong',password:'better6'},account.session)).status,403);
assert.equal((await submit('/api/me/password',{currentPassword:'secret6',password:'better6'},account.session)).status,200);
assert.equal((await submit('/api/login',{loginId:'travel2',password:'better6'})).data.user.loginId,'Travel2');
assert.equal(account.data.user.communityConsent,true);
const longQuote = '가'.repeat(59)+'\n'+'é'.repeat(60);
assert.equal((await submit('/api/quotes',{text:longQuote+'가',category:'명언'},account.session)).status,400);
const authored = await submit('/api/quotes',{text:longQuote.normalize('NFD'),category:'명언'},account.session);
assert.equal(authored.status,200);
const authoredPath = '/api/quotes/'+authored.data.id;
assert.equal((await call(authoredPath,{session:account.session})).data.text,longQuote);
const ownedComment = await submit(authoredPath+'/comments',{text:'오늘도 꾸준히'},account.session);
const ownedCommentPath = '/api/comments/'+ownedComment.data.id;
assert.equal((await call(authoredPath,{session:account.session})).data.comments[0].owned,1);
assert.equal((await call(ownedCommentPath,{method:'DELETE',session:operator.session})).status,404);
assert.equal((await call(ownedCommentPath,{method:'DELETE',session:account.session})).status,200);
assert.equal((await call(authoredPath,{method:'DELETE',session:operator.session})).status,404);
assert.equal((await call(authoredPath,{method:'DELETE',session:account.session})).status,200);
console.log('Sites Worker API and permission checks passed');

const shortPassword = await signup('짧은암호','12345');
assert.equal(shortPassword.status,400);
const sixCharacter = await signup('여섯글자','123456');
assert.equal(sixCharacter.status,200);
const wallClock = Date.now;
const signupTime = Date.now();
try {
  Date.now = () => signupTime + 25 * 86400000;
  const renewed = await call('/api/me',{session:sixCharacter.session});
  assert.equal(renewed.session,sixCharacter.session);
  Date.now = () => signupTime + 31 * 86400000;
  assert.equal((await call('/api/me',{session:sixCharacter.session})).data.user.name,'여섯글자');
  await submit('/api/logout',{},sixCharacter.session);
  assert.equal((await call('/api/me',{session:sixCharacter.session})).data.user,null);
} finally {
  Date.now = wallClock;
}

const realNow = Date.now;
try {
  Date.now = () => Date.parse('2030-01-06T14:59:00Z');
  const writer = await signup('주간 작성자','testpassword');
  const voter = await signup('주간 투표자','testpassword');
  const first = await submit('/api/quotes',{text:'첫 번째 주간 문장',category:'위로'},writer.session);
  const second = await submit('/api/quotes',{text:'두 번째 주간 문장',category:'위로'},voter.session);
  await submit('/api/quotes/'+first.data.id+'/vote',{value:-1},voter.session);
  await submit('/api/quotes/'+second.data.id+'/vote',{value:1},writer.session);
  const board = await call('/api/weekly');
  assert.deepEqual(board.data.quotes.map(q=>q.id),[second.data.id,first.data.id]);
  Date.now = () => Date.parse('2030-01-06T15:01:00Z');
  assert.deepEqual((await call('/api/weekly')).data.quotes,[]);
  // A vote after Monday's rollover does not change the frozen selection.
  await submit('/api/quotes/'+second.data.id+'/vote',{value:-1},writer.session);
  assert.equal((await call('/api/daily')).data.quotes[0].id,second.data.id);
  Date.now = () => Date.parse('2030-01-07T15:01:00Z');
  assert.notEqual((await call('/api/daily')).data.quotes[0].id,second.data.id);
  Date.now = () => Date.parse('2030-01-13T15:01:00Z');
  assert.notEqual((await call('/api/daily')).data.quotes[0].id,second.data.id);
  assert.ok((await call('/api/weekly?period=all&sort=latest')).data.quotes.some(q=>q.id===second.data.id));
} finally {
  Date.now = realNow;
}
console.log('Weekly ranking and KST rollover passed');
