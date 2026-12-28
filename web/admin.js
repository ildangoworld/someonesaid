const categories = await fetch('/submission-rules.json').then(response => response.json()).then(rules => rules.categories).catch(() => ['명언','용기','성장','위로','확언']);
const panel = document.querySelector('#admin-panel');
const status = document.querySelector('#admin-status');
const tabs = document.querySelector('.admin-tabs');
document.addEventListener('click', event => {
  const editor = document.activeElement;
  if (editor?.matches('.admin-form textarea') &&
      !event.target.closest('textarea,input,select,label,[contenteditable]')) editor.blur();
}, {capture: true});

const sections = { overview:'운영 현황', reports:'신고 내역', submissions:'등록 문장', comments:'댓글 관리', seeds:'기본 문장', members:'회원 관리' };
let data;
let section = 'overview';
const filters = new Map();
const commentDate = new Intl.DateTimeFormat('ko-KR', {
  timeZone:'Asia/Seoul', dateStyle:'medium', timeStyle:'short',
});

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function button(label, action) {
  const node = el('button', label, 'dialog-secondary');
  node.type = 'button';
  node.onclick = action;
  return node;
}
async function request(path, body) {
  const response = await fetch(path, body ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)} : {});
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}
async function refresh() {
  data = await request('/api/admin/dashboard');
  document.querySelector('#admin-date').textContent = data.day + ' · 한국 시간';
  document.querySelector('#dashboard').hidden = false;
  render();
}
async function mutate(body, confirmMessage) {
  if (confirmMessage && !window.confirm(confirmMessage)) return;
  if (panel.inert) return;
  panel.inert = true;
  tabs.inert = true;
  status.textContent = '저장 중이에요.';
  try {
    await request('/api/admin/manage', body);
    await refresh();
    status.textContent = '저장했어요.';
    document.querySelector('#admin-heading').focus();
  } catch (error) { status.textContent = error.message; }
  finally { panel.inert = false; tabs.inert = false; }
}
function row(title, meta) {
  const article = el('article', '', 'admin-row');
  article.append(el('strong', title), el('p', meta, 'dialog-hint'));
  return article;
}
function visibility(q) {
  return button(q.hidden ? '공개로 전환' : '숨기기', () =>
    mutate({action:'visibility',id:q.id,hidden:!q.hidden}, q.hidden ? '' : '이 문장을 숨길까요?'));
}
function quoteTextField(text = '', label = '문장') {
  const field = el('label','','dialog-field');
  const input = el('textarea');
  input.name = 'text';
  input.rows = 3;
  input.required = true;
  input.value = text;
  field.append(el('span',label),input,el('small','줄을 나눌 곳에서 Enter를 눌러 주세요.','dialog-hint'));
  return field;
}
function dailyQuoteEditor(quote) {
  const form = el('form','','dialog-form admin-form');
  const field = quoteTextField(quote.text,'오늘의 문장 편집 · 400자 이내');
  form.append(field,el('button','문장 저장','dialog-primary'));
  form.onsubmit = event => {
    event.preventDefault();
    mutate({action:'edit-daily-text',id:quote.id,originalText:quote.text,text:field.querySelector('textarea').value});
  };
  return form;
}
function seedForm(q = {}) {
  const form = el('form', '', 'dialog-form admin-form');
  form.append(el('h3', q.id ? '기본 문장 수정' : '기본 문장 추가'));
  form.append(quoteTextField(q.text,'문장 · 48자 이내'));
  for (const [key,label] of [['author','작성자 또는 출처'],['category','분류']]) {
    const field = el('label',label,'dialog-field');
    const input = el(key === 'category' ? 'select' : 'input');
    input.name = key;
    input.required = true;
    if (key === 'category') for (const name of categories) input.append(el('option',name));
    input.value = q[key] || (key === 'category' ? '명언' : key === 'author' ? '누군가의 문장 편집부' : '');
    field.append(input);
    form.append(field);
  }
  const submit = el('button',q.id ? '수정 저장' : '추가','dialog-primary');
  form.append(submit);
  form.onsubmit = (event) => {
    event.preventDefault();
    mutate({action:'seed',id:q.id,...Object.fromEntries(new FormData(form))});
  };
  return form;
}
const detailDialog = document.querySelector('#admin-detail');
const detailContent = document.querySelector('#admin-detail-content');
let detailRequest = 0;

async function openSubmission(id) {
  const requestID = ++detailRequest;
  detailContent.replaceChildren(el('p','문장과 댓글을 불러오는 중이에요.'));
  detailDialog.showModal();
  try {
    const quote = await request('/api/admin/quotes/' + encodeURIComponent(id));
    if (!detailDialog.open || requestID !== detailRequest) return;
    detailContent.replaceChildren(
      el('blockquote',quote.text,'detail-quote'),
      el('p',quote.author + ' · ' + (quote.hidden ? '숨김' : '공개'),'detail-byline'),
      el('p',`좋아요 ${quote.up} · 싫어요 ${quote.down}`,'dialog-hint'),
      el('h3',`댓글 ${quote.comments.length}개`),
    );
    if (!quote.comments.length) detailContent.append(el('p','아직 댓글이 없어요.','dialog-hint'));
    for (const comment of quote.comments) {
      const date = new Date(comment.createdAt);
      const item = row(comment.author,[Number.isNaN(date.valueOf()) ? '' : commentDate.format(date),
        `좋아요 ${comment.up} · 싫어요 ${comment.down}`].filter(Boolean).join(' · '));
      item.append(el('p',comment.text,'comment-text'));
      detailContent.append(item);
    }
  } catch (error) {
    if (detailDialog.open && requestID === detailRequest) {
      const message = el('p',error.message,'dialog-error');
      message.setAttribute('role','alert');
      detailContent.replaceChildren(message);
    }
  }
}

function searchList() {
  const key = section;
  const toolbar = el('div','','admin-filters');
  const label = el('label','목록 검색','dialog-field admin-search');
  const search = el('input');
  search.type = 'search';
  search.placeholder = '본문 또는 닉네임';
  const result = el('p','','dialog-hint admin-result');
  result.setAttribute('role','status');
  const visibilityLabel = el('label','공개 상태','dialog-field');
  const visibility = el('select');
  for (const [value,text] of [['','전체'],['public','공개'],['hidden','숨김']]) {
    const option = el('option',text);
    option.value = value;
    visibility.append(option);
  }
  visibilityLabel.append(visibility);
  const hasVisibility = ['submissions','comments','seeds'].includes(key);
  const saved = filters.get(key);
  search.value = saved?.search ?? '';
  visibility.value = saved?.visibility ?? '';
  function apply() {
    filters.set(key,{search:search.value,visibility:visibility.value});
    const query = search.value.normalize('NFC').trim().toLocaleLowerCase('ko');
    let count = 0;
    for (const item of panel.querySelectorAll('.admin-row')) {
      item.hidden = Boolean((visibility.value && item.dataset.visibility !== visibility.value) ||
        (query && !(item.dataset.search ?? item.textContent).normalize('NFC').toLocaleLowerCase('ko').includes(query)));
      if (!item.hidden) count++;
    }
    result.textContent = count ? `표시 ${count.toLocaleString('ko-KR')}개` : '표시할 항목이 없어요.';
  }
  search.addEventListener('input',apply);
  visibility.addEventListener('change',apply);
  label.append(search);
  toolbar.append(label);
  if (hasVisibility) toolbar.append(visibilityLabel);
  panel.insertBefore(toolbar,panel.children[1] ?? null);
  toolbar.after(result);
  apply();
}
function render() {
  const heading = el('h2',sections[section]);
  heading.id = 'admin-heading';
  heading.tabIndex = -1;
  panel.replaceChildren(heading);
  for (const tab of tabs.children) {
    if (tab.dataset.section === section) tab.setAttribute('aria-current','page');
    else tab.removeAttribute('aria-current');
  }
  if (section === 'overview') {
    const metrics = el('div','','admin-metrics');
    for (const [label,value] of Object.entries(data.metrics)) {
      const card = el('div',label,'admin-metric');
      card.append(el('strong',String(value)));
      metrics.append(card);
    }
    panel.append(metrics,el('h3','오늘의 공개 편성'));
    if (data.daily[0]) {
      const quote = data.daily[0];
      const item = row(quote.text,'홈 첫 문장 · 위젯 · 기상 알림 · ' + quote.author);
      const edit = button('줄바꿈 편집',() => {
        edit.hidden = true;
        const form = dailyQuoteEditor(quote);
        item.append(form);
        form.querySelector('textarea').focus();
      });
      item.append(edit);
      panel.append(item);
    }
    if (!data.daily.length) panel.append(el('p','현재 공개 문장이 없어요.'));
    panel.append(el('h3','검토가 필요한 문장'));
    data.queue.forEach(q => {
      const item = row(q.text,`신고 ${q.reports} · 좋아요 ${q.up} · 싫어요 ${q.down}`);
      item.append(visibility(q));
      panel.append(item);
    });
    if (!data.queue.length) panel.append(el('p','검토할 문장이 없어요.'));
  } else if (section === 'comments') {
    panel.append(el('p','최근 댓글 최대 200개를 표시해요. 이전 댓글은 등록 문장의 상세에서 볼 수 있어요.','dialog-hint'));
    for (const comment of data.comments ?? []) {
      const hidden = Boolean(comment.hidden || comment.quoteHidden);
      const date = new Date(comment.createdAt);
      const item = row(comment.text,[comment.author,Number.isNaN(date.valueOf()) ? '' : commentDate.format(date),
        comment.hidden ? '댓글 숨김' : comment.quoteHidden ? '원문 숨김' : '공개',
        `좋아요 ${comment.up} · 싫어요 ${comment.down}`].filter(Boolean).join(' · '));
      item.dataset.visibility = hidden ? 'hidden' : 'public';
      item.dataset.search = [comment.text,comment.author,comment.quote].join(' ');
      item.append(el('blockquote','원문 · ' + comment.quote,'admin-parent-quote'));
      const actions = el('div','','admin-row-actions');
      actions.append(button('원문과 댓글 보기',() => openSubmission(comment.quoteId)),
        button(comment.hidden ? '댓글 복원' : '댓글 숨기기',() => mutate({
          action: comment.hidden ? 'restore-comment' : 'hide-comment', id: comment.id,
        },comment.hidden ? '' : '이 댓글을 숨길까요?')));
      item.append(actions);
      panel.append(item);
    }
  } else if (section === 'members') {
    for (const member of data.members) {
      const item = row(member.name,member.admin ? '관리자' : member.suspended ? '이용 정지' : '이용 중');
      if (!member.admin) item.append(button(member.suspended ? '이용 재개' : '이용 정지', () =>
        mutate({action:'member',id:member.id,suspended:!member.suspended}, member.suspended ? '' : '이 회원의 이용을 정지할까요?')));
      panel.append(item);
    }
  } else if (section === 'reports') {
    if (!data.reports.length) panel.append(el('p','신고 내역이 없어요.'));
    for (const report of data.reports) {
      const item = row(report.text,`${report.comment_id ? '댓글' : '문장'} · ${report.reporter} · ${report.hidden ? '숨김' : report.reviewed ? '검토 완료' : '검토 대기'}`);
      item.append(el('p',report.reason,'comment-text'));
      const actions = el('div','','admin-row-actions');
      if (!report.reviewed) actions.append(button('검토 완료',() => mutate({action:report.comment_id ? 'review-comment' : 'review',id:report.comment_id ?? report.quote_id,reporter:report.user_id})));
      if (report.comment_id && !report.hidden) {
        actions.append(button('문장과 댓글 보기',() => openSubmission(report.quote_id)));
        actions.append(button('댓글 숨기기',() => mutate({action:'hide-comment',id:report.comment_id},'이 댓글을 숨길까요?')));
      }
      if (!report.comment_id && !report.hidden) actions.append(visibility({id:report.quote_id,hidden:false}));
      item.append(actions);
      panel.append(item);
    }
  } else {
    if (section === 'seeds') panel.append(seedForm());
    const quotes = data.quotes.filter(q => q.seed === (section === 'seeds'));
    if (!quotes.length) panel.append(el('p','등록된 문장이 없어요.'));
    for (const q of quotes) {
      const item = row(q.text,[q.author,q.day,q.category,q.hidden ? '숨김' : '공개',`댓글 ${q.commentCount ?? 0} · 좋아요 ${q.up} · 싫어요 ${q.down}`].filter(Boolean).join(' · '));
      const actions = el('div','','admin-row-actions');
      item.dataset.visibility = q.hidden ? 'hidden' : 'public';
      item.dataset.search = [q.text,q.author,q.category,q.day].filter(Boolean).join(' ');
      actions.append(visibility(q));
      if (q.seed) {
        const edit = button('수정', () => {
          edit.disabled = true;
          const form = seedForm(q);
          item.append(form);
          form.querySelector('textarea').focus();
        });
        actions.append(edit);
      }
      actions.append(button('문장과 댓글', () => openSubmission(q.id)));
      item.append(actions);
      panel.append(item);
    }
  }
  if (section !== 'overview') searchList();
}
for (const [key,label] of Object.entries(sections)) {
  const tab = button(label, () => { section = key; render(); document.querySelector('#admin-heading').focus(); });
  tab.dataset.section = key;
  tabs.append(tab);
}
refresh().then(() => { status.textContent = ''; }).catch(error => {
  status.textContent = error.message + ' 서비스에서 관리자 계정으로 로그인한 뒤 다시 열어 주세요.';
});
