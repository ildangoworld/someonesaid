import { initNatureSound } from './nature-sound.js?v=morning-creek-1';
import { initCardTools } from './card-tools.js?v=quote-image-fit-2';
import { icon } from './icons.js?v=nature-sound-1';
import { initCommunity } from './community.js?v=quote-limit-120';
import { initMorning } from './morning.js?v=summary-reminder-1';

const $ = (selector) => document.querySelector(selector);
document.querySelectorAll('[data-icon]').forEach((node) => { node.innerHTML = icon(node.dataset.icon); });
const legalDialog = $('#legal-dialog');

document.addEventListener('click', (event) => {
  const link = event.target.closest?.('a[href]');
  if (!link || event.defaultPrevented || event.button !== 0 ||
      event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const url = new URL(link.href);
  if (url.origin !== location.origin || !/^\/(privacy|terms|support|delete-account)\/?$/.test(url.pathname)) return;
  event.preventDefault();
  const frame = document.createElement('iframe');
  frame.title = link.textContent.trim() || '서비스 안내';
  frame.src = url.href;
  legalDialog.replaceChildren(frame);
  legalDialog.showModal();
});
window.addEventListener('message', (event) => {
  if (event.origin === location.origin && event.source === legalDialog.querySelector('iframe')?.contentWindow &&
      event.data === 'haru:close-legal') legalDialog.close();
});
legalDialog.addEventListener('close', () => {
  if (!legalDialog.open) legalDialog.replaceChildren();
});
const splash = $('#reader-splash');
if (document.documentElement.hasAttribute('data-native-launch')) splash.hidden = true;
const splashStarted = window.haruLaunchStarted || performance.timeOrigin;
const splashReady = new Promise(resolve => setTimeout(resolve, Math.max(0, 1700 - (Date.now() - splashStarted))));
const readingFontReady = new Promise(resolve => {
  const finish = loaded => {
    clearTimeout(timeout);
    if (!loaded) document.documentElement.setAttribute('data-reading-font-fallback','');
    resolve();
  };
  const timeout = setTimeout(() => finish(false), 2500);
  document.fonts.load('500 32px "Haru Reading"').then(
    fonts => finish(fonts.length > 0),
    () => finish(false),
  );
});
let splashFinishing = false;
function finishSplash() {
  if (splashFinishing) return;
  splashFinishing = true;
  if (document.documentElement.hasAttribute('data-native-launch')) {
    fetch('/.well-known/haru-launch-ready', {cache:'no-store'}).catch(() => {});
  }
  splashReady.then(() => {
    splash.classList.add('splash-fading');
    setTimeout(() => { splash.hidden = true; }, 300);
  });
}
const timezone = 'Asia/Seoul';
const dateFormat = (options) => new Intl.DateTimeFormat('ko-KR', { timeZone: timezone, ...options });
const shortDate = dateFormat({ month: 'long', day: 'numeric', weekday: 'long' });
const time = dateFormat({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const storageKey = 'haru.saved.ids.v1';
let saved = [];
try {
  const ids = JSON.parse(localStorage.getItem(storageKey) || '[]');
  if (Array.isArray(ids)) saved = ids.filter((x) => typeof x === 'string');
} catch {}
let page, quotes = [], loadedDate = '', currentUser = null;
let alternate = null;
let catalog = null;
let changingQuote = false;
const seenQuotes = new Set();
const currentQuote = () => alternate ?? quotes[0];
let requestSerial = 0, savedSerial = 0;
function refreshVisibleContent() {
  catalog = null;
  alternate = null;
  loadDaily();
  if (page === 'saved') paintSaved();
  if (page === 'my-comments') community.loadActivity(page);
}
const community = initCommunity({ navigate:go, shareQuote:(quote) => shareCard(quote), isSaved:id => saved.includes(id), toggleSaved, toast:showToast,
  onVisibilityChange() {
    refreshVisibleContent();
    if (page === 'write') community.openBoard();
  },
  onChange(user) {
  const changed = currentUser?.name !== user?.name;
  currentUser = user;
  if (changed && page === 'write' && !$('#community-dialog').open) community.openBoard();
  community.renderAccount();
  if (changed) refreshVisibleContent();
  if (changed && page === 'my-quotes') community.loadActivity(page);
} });

function make(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}
function glyph(name, size) {
  const el = make('span', 'glyph');
  el.innerHTML = icon(name, size);
  return el;
}
function dayKey(now = new Date()) {
  return new Date(now.valueOf() + 9 * 3600000).toISOString().slice(0, 10);
}
function clockTick() {
  const now = new Date();
  $('#lockdate').textContent = shortDate.format(now);
  $('#clock').textContent = time.format(now);
  if (loadedDate && loadedDate !== dayKey(now)) loadDaily();
}
const homeQuote = $('#quote');

function fitCommunityQuote() {
  if (!homeQuote.hasAttribute('data-community-quote') || !homeQuote.clientWidth) return;
  const width = homeQuote.clientWidth - 1;
  for (const line of homeQuote.children) {
    line.style.fontSize = '';
    line.style.whiteSpace = 'nowrap';
    const range = document.createRange();
    range.selectNodeContents(line);
    const naturalWidth = range.getBoundingClientRect().width;
    const scale = width / naturalWidth;
    if (scale >= .9 && scale < 1) line.style.fontSize = scale + 'em';
    line.style.whiteSpace = '';
  }
}

function paintHomeQuote(quote) {
  const text = quote?.text || '지금 공개된 문장이 없어요.';
  const communityQuote = Boolean(quote && !quote.id.startsWith('seed-'));
  homeQuote.toggleAttribute('data-community-quote', communityQuote);
  if (communityQuote) {
    homeQuote.replaceChildren(...text.split(/\r\n?|\n/).map(line => make('span','home-quote-line',line)));
    fitCommunityQuote();
  } else homeQuote.textContent = text;
}

new ResizeObserver(entries => {
  const width = entries[0].contentRect.width;
  if (width === observedQuoteWidth) return;
  observedQuoteWidth = width;
  fitCommunityQuote();
}).observe(homeQuote);
let observedQuoteWidth;

function paintQuote() {
  const q = currentQuote();
  for (const id of ['#save','#share-quote','#discuss','#lock-quote','#copy-practice']) $(id).disabled = !q;
  $('#another-quote').disabled = !q || changingQuote;
  $('#quote-author').textContent = q?.author || '';
  $('#quote-author').hidden = !q?.author;
  $('#lock-author').textContent = quotes[0]?.author || '';
  $('#lock-author').hidden = !quotes[0]?.author;
  paintHomeQuote(q);
  if (!q) {
    $('#lock-text').textContent = '새 문장을 기다리고 있어요.';
    return;
  }
  const stored = saved.includes(q.id);
  $('#save').setAttribute('aria-pressed', stored);
  $('#save').setAttribute('aria-label', stored ? '보관함에서 빼기' : '문장 보관하기');
  $('#lock-text').textContent = quotes[0].text;
}

async function showAnotherQuote() {
  if (changingQuote || !currentQuote()) return;
  const date = loadedDate;
  changingQuote = true;
  paintQuote();
  try {
    const available = catalog ?? await json('/seeds.json').catch(() => null);
    if (date !== loadedDate || dayKey() !== date || !currentQuote()) return;
    catalog = available;
    const visible = [...new Map([...quotes, ...(catalog ?? [])].map(quote => [quote.id, quote])).values()]
      .filter(quote => quote.id !== currentQuote().id && quote.text !== currentQuote().text);
    let choices = visible.filter(quote => !seenQuotes.has(quote.text));
    if (!choices.length && visible.length) {
      seenQuotes.clear();
      seenQuotes.add(currentQuote().text);
      choices = visible;
    }
    if (!choices.length) {
      showToast('다른 문장을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.');
      return;
    }
    alternate = choices[Math.floor(Math.random() * choices.length)];
    seenQuotes.add(alternate.text);
  } finally {
    changingQuote = false;
    paintQuote();
  }
}

async function json(path, options) {
  const response = await fetch(path, options);
  if (!response.ok) throw Object.assign(new Error('불러올 수 없어요.'), {status:response.status});
  return response.json();
}
async function loadDaily() {
  const version = ++requestSerial;
  const key = dayKey();
  const path = '/api/daily?date=' + key;
  const fetchDaily = () => {
    const request = new AbortController();
    const timeout = setTimeout(() => request.abort(),4000);
    return json(path, { signal: request.signal }).finally(() => clearTimeout(timeout));
  };
  try {
    let result;
    try {
      result = await fetchDaily();
    } catch (error) {
      if (version !== requestSerial) return;
      if (error.status && error.status < 500 && error.status !== 429) throw error;
      result = await fetchDaily();
    }
    await readingFontReady;
    if (version !== requestSerial) return;
    if (loadedDate !== key) {
      alternate = null;
      catalog = null;
      seenQuotes.clear();
    }
    quotes = result.quotes;
    if (quotes[0]) seenQuotes.add(quotes[0].text);
    loadedDate = key;
    $('#reader-connection-error').hidden = true;
    $('#page-status').textContent = '';
    paintQuote();
    document.documentElement.removeAttribute('data-quote-starting');
    finishSplash();
  } catch {
    if (version !== requestSerial || loadedDate) return;
    finishSplash();
    $('#reader-connection-error').hidden = false;
  }
}
async function paintSaved() {
  const version = ++savedSerial;
  const list = $('#saved-list');
  const ids = [...saved];
  if (page === 'saved') $('#page-title').textContent = `문장 보관함 (${ids.length.toLocaleString('ko-KR')})`;
  if (!ids.length) {
    const empty = make('div', 'account-quote-empty');
    empty.append(glyph('bookmark',28), make('h2','','아직 보관한 문장이 없어요'), make('p','','문장의 책갈피를 누르면 여기에 모여요.'));
    list.replaceChildren(empty);
    return;
  }
  list.replaceChildren(make('p','dialog-hint', '보관한 문장을 펼치고 있어요.'));
  const results = await Promise.allSettled(ids.map((id) => json('/api/quotes/' + encodeURIComponent(id))));
  if (version !== savedSerial) return;
  list.replaceChildren();
  results.forEach((result,i) => {
    const id = ids[i];
    const holder = make('article','weekly-item');
    if (result.status === 'fulfilled') {
      list.append(community.quoteCard(result.value,'saved-quote'));
      return;
    } else holder.append(make('p','detail-byline',result.reason.status === 404 ? '공개가 종료된 문장이에요.' : '연결 후 다시 열어 주세요.'));
    const actions = make('div','dialog-actions');
    const remove = make('button','vote-button saved-card-remove');
    remove.type = 'button';
    remove.setAttribute('aria-label','보관함에서 빼기');
    remove.append(glyph('bookmark',16));
    remove.dataset.bookmarkId = id;
    remove.onclick = () => toggleSaved(id);
    actions.append(remove);
    holder.append(actions);
    list.append(holder);
  });
}
function notifyWidgetBookmark(id, bookmarked) {
  if (window.webkit?.messageHandlers?.haruBookmark) {
    window.webkit.messageHandlers.haruBookmark.postMessage({id, bookmarked});
  } else if (/HaruAndroid\b/.test(navigator.userAgent)) {
    location.href = 'haru-bookmark://' + (bookmarked ? 'save' : 'remove') + '/' + encodeURIComponent(id);
  }
}
function saveIDs(ids, syncWidget = true) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(ids));
    const previous = saved;
    saved = ids;
    if (syncWidget) {
      for (const id of previous) if (!ids.includes(id)) notifyWidgetBookmark(id,false);
      for (const id of ids) if (!previous.includes(id)) notifyWidgetBookmark(id,true);
    }
    paintQuote();
    if (page === 'saved') $('#page-title').textContent = `문장 보관함 (${saved.length.toLocaleString('ko-KR')})`;
    for (const bookmark of document.querySelectorAll('[data-bookmark-id]')) {
      const selected = saved.includes(bookmark.dataset.bookmarkId);
      bookmark.setAttribute('aria-pressed',String(selected));
      bookmark.setAttribute('aria-label',selected ? '보관함에서 빼기' : '문장 스크랩');
    }
    return true;
  }
  catch { $('#page-status').textContent = '이 기기에 저장할 수 없어요. 브라우저 저장 공간을 확인해 주세요.'; return false; }
}
const screens = ['today','morning','saved','widget','profile','write','my-quotes','my-comments'];
const primaryScreens = new Set(['today','morning','profile']);
function currentScreen() {
  const key = location.hash.slice(1);
  return key === 'morning-settings' ? 'profile' : screens.includes(key) ? key : 'today';
}
function go(next) {
  const hash = next === 'today' ? '' : '#' + next;
  if (location.hash !== hash) {
    const url = location.pathname + location.search + hash;
    if (primaryScreens.has(page) && primaryScreens.has(next)) history.replaceState(history.state,'',url);
    else history.pushState({ readerPrevious: page },'',url);
  }
  navigate(next);
}
function navigate(next, focus = true) {
  if (next !== 'today') natureSound.stop();
  page = next;
  const titles = {today:'오늘의 문장', morning:'좋은 아침', saved:'문장 보관함', widget:'위젯 추가 방법', profile:'내 정보', write:'누군가의 문장', 'my-quotes':'내가 올린 문장', 'my-comments':'내가 쓴 댓글'};
  for (const id of Object.keys(titles)) $('#' + id).hidden = id !== next;
  const nav = $('.reader-links');
  nav.hidden = !primaryScreens.has(next);
  for (const btn of nav.querySelectorAll('[data-page]')) {
    if (btn.dataset.page === next) btn.setAttribute('aria-current','page');
    else btn.removeAttribute('aria-current');
  }
  $('#main').dataset.screen = next;
  $('#screen-heading').hidden = !nav.hidden;
  const back = $('#screen-heading button');
  const fromAccount = ['saved','my-quotes','my-comments','widget'].includes(next);
  back.dataset.page = fromAccount ? 'profile' : 'today';
  back.setAttribute('aria-label',fromAccount ? '내 정보로 돌아가기' : '홈으로');
  $('#page-title').textContent = titles[next];
  document.title = next === 'write' ? '누군가의 문장 - 명언, 투두 위젯' : titles[next] + ' · 누군가의 문장 - 명언, 투두 위젯';
  if (focus) { $('#main').focus({preventScroll:true}); $('#main').scrollTop = 0; if (next === 'saved') $('#saved-scroll').scrollTop = 0; }
  if (page === 'morning') morning.open();
  if (page === 'saved') paintSaved();
  if (page === 'write') community.openBoard();
  if (page === 'my-quotes' || page === 'my-comments') community.loadActivity(page);
}
const steps = {
  ios: ['잠금 화면을 길게 누르고 ‘사용자화’를 선택하세요.', '잠금 화면의 시계 아래 ‘위젯 추가’를 누르세요.', '‘누군가의 문장’ 직사각형 위젯을 추가하고 ‘완료’를 누르세요.', '홈 화면에서는 위젯 검색에서 ‘좋은 아침’을 선택하면 목표와 할 일을 볼 수 있어요. 큰 크기에는 아침 브리핑도 표시돼요.', '잠금 화면에서는 나의 목표, 오늘 할 일, 오늘 기상 시간 위젯도 선택할 수 있어요.'],
  android: ['홈 화면 빈 곳을 길게 누르고 ‘위젯’을 선택하세요.', '‘누군가의 문장’의 위젯을 원하는 곳에 놓으세요. 꾸미기 아이콘이 있는 위젯은 글자 크기와 배경을 바꿀 수 있어요.', '‘좋은 아침’ 위젯을 추가한 뒤 크기를 키우면 아침 브리핑도 표시돼요.'],
};
function platform(name) {
  const android = name === 'android';
  $('.widget-demo').classList.toggle('android-widget-demo',android);
  $('.widget-demo').setAttribute('aria-label',android ? 'Android 홈 화면 위젯 미리보기' : 'iPhone 잠금 화면 위젯 미리보기');
  $('#widget-guide-title').textContent = android ? 'Android 홈 화면에 추가' : 'iPhone 잠금 화면에 추가';
  for (const btn of document.querySelectorAll('[data-platform]')) btn.setAttribute('aria-pressed', btn.dataset.platform === name);
  const list = make('ol', 'steps');
  for (const entry of steps[name]) list.append(make('li','',entry));
  $('#platform-steps').replaceChildren(list);
  if (name === 'android') $('#platform-steps').append(make('p','dialog-hint','잠금 화면 위젯 제공 여부와 추가 경로는 기기와 Android 버전에 따라 달라요.'));
}
for (const btn of document.querySelectorAll('[data-page]')) btn.onclick = () => go(btn.dataset.page);
for (const btn of document.querySelectorAll('[data-platform]')) btn.onclick = () => platform(btn.dataset.platform);
$('#reader-reload').onclick = () => location.reload();
window.addEventListener('online', () => {
  if (!$('#reader-connection-error').hidden) loadDaily();
});
$('#widget-guide').onclick = () => go('widget');
$('#another-quote').onclick = showAnotherQuote;
$('#discuss').onclick = () => currentQuote() && community.openDetail(currentQuote().id);
$('#lock-quote').onclick = () => quotes.length && community.openDetail(quotes[0].id);
let toastTimer;
let activeToast;
function showToast(message) {
  const overlay = $('#reader-toast');
  const dialogs = document.querySelectorAll('dialog[open]');
  const host = dialogs[dialogs.length - 1] ?? document.body;
  const status = typeof overlay.showPopover === 'function' ? overlay : document.createElement('p');
  clearTimeout(toastTimer);
  if (activeToast && activeToast !== overlay) activeToast.remove();
  if (status === overlay) {
    if (!status.matches(':popover-open')) status.showPopover();
  } else {
    host.append(status);
    status.setAttribute('role','status');
  }
  activeToast = status;
  status.className = 'reader-toast';
  status.textContent = message;
  toastTimer = setTimeout(() => {
    status.classList.add('toast-leaving');
    toastTimer = setTimeout(() => {
      status.textContent = '';
      if (status === overlay) status.hidePopover();
      else status.remove();
      activeToast = null;
    },200);
  },1500);
}

function syncKeyboardViewport() {
  const viewport = window.visualViewport;
  if (!viewport || viewport.scale > 1.05) return;
  const root = document.documentElement;
  const height = Math.floor(viewport.height);
  const top = Math.max(0, Math.round(viewport.offsetTop));
  const keyboardOpen = root.clientHeight - height > 80;
  root.toggleAttribute('data-keyboard-open', keyboardOpen);
  root.style.setProperty('--visual-composer-height', height+'px');
  root.style.setProperty('--discussion-viewport-top', top+'px');
}
window.visualViewport?.addEventListener('resize',syncKeyboardViewport);
window.visualViewport?.addEventListener('scroll',syncKeyboardViewport);
window.addEventListener('resize',syncKeyboardViewport);
syncKeyboardViewport();

document.addEventListener('click', (event) => {
  const editor = document.activeElement;
  if (editor?.matches('.compact-composer :is(input,textarea)') &&
      event.target.closest('.discussion-scroll,.weekly-board') &&
      !event.target.closest('button,a')) editor.blur();
});

document.addEventListener('contextmenu', event => {
  if (!event.target.closest('input,textarea,[contenteditable="true"]')) event.preventDefault();
});

let touchStart;
document.addEventListener('touchstart', (event) => {
  touchStart = null;
  if (event.touches.length !== 1 || event.target.closest('input, textarea, select, [contenteditable], [data-platform], .morning-swipe.is-open')) return;
  const point = event.touches[0];
  const dialogs = [...document.querySelectorAll('dialog[open]')];
  const modal = event.target.closest('dialog[open]') ?? dialogs.at(-1);
  touchStart = {
    x: point.clientX, y: point.clientY, modal,
  };
}, {passive:true});

document.addEventListener('touchend', (event) => {
  const start = touchStart;
  touchStart = null;
  if (!start || event.touches.length || window.visualViewport?.scale > 1.05) return;
  const point = event.changedTouches[0];
  const dx = point.clientX - start.x;
  const dy = point.clientY - start.y;
  if (Math.abs(dx) <= Math.abs(dy) * 1.5) return;
  if (dx >= 75 && start.modal?.open) {
    if (!start.modal.hasAttribute('data-no-swipe-dismiss')) start.modal.close();
    return;
  }
  if (start.modal) return;
  if (dx >= 75 && !primaryScreens.has(page)) {
    if (history.state?.readerPrevious) {
      history.back();
    } else {
      const next = $('#screen-heading button').dataset.page;
      history.replaceState(null, '', location.pathname + location.search + (next === 'today' ? '' : '#' + next));
      navigate(next);
    }
    return;
  }
}, {passive:true});
document.addEventListener('touchcancel', () => { touchStart = null; });

function toggleSaved(id, notify = true) {
  const included = saved.includes(id);
  if (!saveIDs(included ? saved.filter(item => item !== id) : [id,...saved])) return null;
  if (notify) showToast(included ? page === 'saved' ? '보관함에서 뺐어요. 다시 열면 목록에서 사라져요.' : '보관함에서 뺐어요.' : '보관함에 담았어요.');
  return !included;
}
window.haruSetWidgetBookmark = (id, bookmarked) => {
  if (!/^[\w-]{1,100}$/.test(id) || typeof bookmarked !== 'boolean') return false;
  if (saved.includes(id) !== bookmarked) return saveIDs(bookmarked ? [id,...saved] : saved.filter(item => item !== id),false);
  return true;
};
window.haruSaveFromWidget = id => window.haruSetWidgetBookmark(id,true);
$('#save').onclick = () => { if (currentQuote()) toggleSaved(currentQuote().id); };
for (const dialog of [$('#reader-options'),$('#theme-pack-dialog'),$('#report-dialog'),$('#community-dialog')]) {
  dialog.addEventListener('click', (event) => {
    if (event.target !== dialog) return;
    if (dialog.id === 'community-dialog' &&
        !dialog.querySelector('[data-dismiss-on-backdrop]:not([aria-busy="true"])')) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
  });
}
$('#community-dialog').addEventListener('close', () => {
  if (/^\/q\//.test(location.pathname)) history.replaceState(history.state,'','/' + location.hash);
  loadDaily();
  if (page === 'write') community.openBoard();
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) { clockTick(); loadDaily(); community.refreshUser().catch(() => {}); }
});
clockTick();
setInterval(clockTick, 15000);
platform(/Android/.test(navigator.userAgent) ? 'android' : 'ios');
const natureSound = initNatureSound($('#nature-sound'),showToast);
const shareCard = initCardTools(() => currentQuote(),natureSound.setTheme);
community.renderAccount();
const morning = initMorning($('#morning'), showToast, shareCard.saveTimeline, shareCard.openPack);
const practice = $('#copy-practice-dialog');
const practiceForm = practice.querySelector('.dialog-form');
const practiceInput = practiceForm.querySelector('textarea');
const practiceOriginal = practiceForm.querySelector('blockquote');
const practiceStatus = practiceForm.querySelector('[role="status"]');
const practiceComplete = practice.querySelector('[data-copy-practice-complete]');
const comparableText = text => text.normalize('NFC').replace(/\s+/gu,'');
$('#copy-practice').onclick = () => {
  const quote = currentQuote();
  if (!quote || practice.open) return;
  practiceInput.value = practiceStatus.textContent = '';
  practiceOriginal.textContent = quote.text;
  practiceForm.hidden = false;
  practiceComplete.hidden = true;
  practice.showModal();
  $("#copy-practice-title").focus({preventScroll:true});
};
practiceInput.oninput = () => { practiceStatus.textContent = ''; };
practiceForm.onsubmit = event => {
  event.preventDefault();
  if (!practice.open || practiceForm.hidden) return;
  if (comparableText(practiceInput.value) !== comparableText(practiceOriginal.textContent)) {
    practiceStatus.textContent = '원문과 다른 글자나 문장부호가 있는지 확인해 주세요.';
    return;
  }
  if (!morning.recordCopyPractice?.()) return;
  practiceInput.blur();
  practiceInput.value = '';
  practiceForm.hidden = true;
  practiceComplete.hidden = false;
  practiceComplete.querySelector('button').focus();
};
practice.addEventListener('close', () => {
  if (!practice.open) practiceInput.value = '';
});
const initialURL = new URL(location.href);
if (initialURL.searchParams.get('page') === 'morning') {
  initialURL.searchParams.delete('page');
  initialURL.hash = 'morning';
  history.replaceState(history.state, '', initialURL);
}
navigate(currentScreen(), false);
window.addEventListener('haru:open-morning', () => {
  for (const dialog of [$('#reader-options'),$('#theme-pack-dialog'),$('#report-dialog'),$('#community-dialog'),$('#morning-settings')]) {
    if (dialog.open) dialog.close();
  }
  go('morning');
});
window.addEventListener('popstate', () => navigate(currentScreen()));
const dailyReady = loadDaily();
const match = location.pathname.match(/^\/q\/([\w-]+)\/?$/);
if (match && new URLSearchParams(location.search).get('scrap') === '1') {
  if (window.haruSaveFromWidget(match[1])) showToast('보관함에 담았어요.');
  history.replaceState(null,'','/');
} else if (match) {
  Promise.all([splashReady, dailyReady]).then(() => {
    if ($('#reader-connection-error').hidden) community.openDetail(match[1]);
  });
}
