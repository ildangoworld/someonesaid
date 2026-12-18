// This page runs against sample data only. The document also blocks network requests.
const today = new Date(Date.now()+9*3600000).toISOString().slice(0,10);
const user = {loginId:'demo',nickname:'체험 사용자',communityConsent:true};
const quotes = [
  {id:'demo-1',text:'작은 걸음도 매일 이어지면 길이 된다.',author:'햇살',category:'성장',up:12},
  {id:'demo-2',text:'오늘은 어제보다 나에게 조금 더 다정하기로 했다.',author:'고요한 오후',category:'위로',up:8},
  {id:'demo-3',text:'완벽한 때를 기다리기보다 지금 할 수 있는 일을 해 보자.',author:'푸른 창',category:'용기',up:5},
].map(quote => ({...quote,day:today,down:0,vote:0,comments:[]}));
quotes[0].comments = [
  {id:'reply-1',text:'작게라도 시작해 보고 싶은 아침이에요.',author:'물결',up:3,down:0,vote:0,createdAt:new Date().toISOString()},
  {id:'reply-2',text:'오래 기억하고 싶은 문장이네요.',author:'느린 산책',up:1,down:0,vote:0,createdAt:new Date().toISOString()},
];
const card = ({comments,...quote}) => ({...quote,commentCount:comments.length});
let nextID = 0;
window.fetch = async (input,options = {}) => {
  const url = new URL(input instanceof Request ? input.url : input,location.href);
  const path = url.pathname;
  const reply = (data,status=200) => Response.json(data,{status});
  if (url.origin !== location.origin) return reply({},403);
  const method = options.method ?? 'GET';
  if (method === 'GET') {
    if (path === '/submission-rules.json') return reply({categories:['명언','용기','성장','위로','확언']});
    if (path === '/api/me') return reply({user});
    if (path === '/api/me/submissions') return reply({quotes:quotes.filter(item=>item.owned).map(card)});
    if (path === '/api/me/comments') return reply({comments:[]});
    if (path === '/api/daily') return reply({quotes:[card(quotes[0])]});
    if (path === '/seeds.json') return reply(quotes.map(card));
    if (path === '/api/weather') return reply({low:13,high:22,code:0});
    if (path === '/api/share-info') return reply({download:'https://apps.apple.com/kr/app/id6840517204'});
    if (path === '/api/weekly') {
      const items = [...quotes].sort((a,b)=>url.searchParams.get('sort') === 'latest' ? 0 : b.up-a.up);
      return reply({quotes:items.map(card),counts:{week:items.length,month:items.length,all:items.length}});
    }
    const quote = quotes.find(item=>path === '/api/quotes/'+item.id);
    if (quote) return reply(quote);
  }
  if (method === 'POST') {
    const body = JSON.parse(options.body || '{}');
    if (path === '/api/quotes') {
      const id = 'local-'+ ++nextID;
      quotes.unshift({id,text:body.text,category:body.category,author:user.nickname,day:today,
        owned:true,up:0,down:0,vote:0,comments:[]});
      return reply({id});
    }
    const commentParent = quotes.find(item=>path === '/api/quotes/'+item.id+'/comments');
    if (commentParent) {
      const id = 'local-'+ ++nextID;
      commentParent.comments.push({id,text:body.text,author:user.nickname,owned:true,up:0,down:0,vote:0,createdAt:new Date().toISOString()});
      return reply({id});
    }
    const subject = quotes.find(item=>path === '/api/quotes/'+item.id+'/vote') ??
      quotes.flatMap(item=>item.comments).find(item=>path === '/api/comments/'+item.id+'/vote');
    if (subject) {
      subject.up += Number(body.value===1)-Number(subject.vote===1);
      subject.down += Number(body.value===-1)-Number(subject.vote===-1);
      subject.vote = body.value;
      return reply({up:subject.up,down:subject.down,vote:subject.vote});
    }
  }
  return reply({error:'이 기능은 체험 화면에서 실제 계정에 연결되지 않아요.'},404);
};

await import('./app.js');
