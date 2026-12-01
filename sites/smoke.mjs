import assert from 'node:assert/strict';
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
async function call(path,{method='GET',body,session}={}) {
  const response=await worker.fetch(new Request(root+path,{method,
    headers:{Origin:root,...(session ? {Cookie:session} : {})},
    body:body===undefined?undefined:JSON.stringify(body)}),env);
  return {status:response.status,data:await response.json(),session:response.headers.get('set-cookie')?.split(';')[0]};
}
const submit = (path,body,session)=>call(path,{method:'POST',body,session});
const signup = (nickname,password) => submit('/api/signup',{
  loginId:'user'+Buffer.from(nickname).toString('hex').slice(0,20),nickname,password,
});
assert.equal((await worker.fetch(new Request(root+'/admin'),env)).status,200);
assert.equal((await call('/api/daily')).data.quotes.length,3);
sqlite.prepare('UPDATE quotes SET author=? WHERE user_id IS NULL').run('하루한문장 편집부');
assert.ok((await call('/api/daily')).data.quotes.every(quote => quote.author === '누군가의 한 문장 편집부'));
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
const comment = await submit(path+'/comments',{text:'좋아요'},operator.session);
assert.equal(comment.status,200);
const reportPath = '/api/comments/'+comment.data.id+'/report';
assert.equal((await submit(reportPath,{reason:'검토'})).status,401);
assert.equal((await submit(reportPath,{reason:'댓글 검토'},reader.session)).status,200);
assert.equal((await submit(path+'/vote',{value:1},operator.session)).data.up,1);
assert.equal((await submit(path+'/report',{reason:'검토'},operator.session)).status,200);
const dashboard = await call('/api/admin/dashboard',{session:operator.session});
assert.equal(dashboard.data.reports.length,2);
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
const history = await call('/api/me/submissions',{session:reader.session});
assert.equal(history.data.quotes[0].comments[0].text,'좋아요');
assert.equal(history.data.quotes[0].hidden,true);
assert.equal((await call('/api/me',{method:'DELETE',body:{password:'testpassword'},session:reader.session})).status,200);
assert.equal((await call('/api/me',{session:reader.session})).data.user,null);
const account = await submit('/api/signup',{loginId:'Travel2',nickname:'별빛',password:'secret6'});
assert.equal(account.status,200);
assert.equal((await submit('/api/signup',{loginId:'travel2',nickname:'다른별',password:'secret6'})).status,409);
assert.equal((await submit('/api/me/profile',{nickname:'새별빛'},account.session)).data.user.name,'새별빛');
assert.equal((await submit('/api/me/password',{currentPassword:'wrong',password:'better6'},account.session)).status,403);
assert.equal((await submit('/api/me/password',{currentPassword:'secret6',password:'better6'},account.session)).status,200);
assert.equal((await submit('/api/login',{loginId:'travel2',password:'better6'})).data.user.loginId,'Travel2');
const authored = await submit('/api/quotes',{text:'작은 길을 걸어요',category:'명언'},account.session);
const authoredPath = '/api/quotes/'+authored.data.id;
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
