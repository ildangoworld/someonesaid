import { icon } from './icons.js';

const submissionRules = fetch('/submission-rules.json?v=quote-limit-120').then(response => response.json())
  .catch(() => ({ categories: ['명언'], quoteMaxLength: 120 }));
const rememberedNameKey = 'haru.account.last-name';
function rememberedName() {
  try { return localStorage.getItem(rememberedNameKey) || ''; } catch { return ''; }
}
function rememberName(name) {
  try {
    if (name) localStorage.setItem(rememberedNameKey,name);
    else localStorage.removeItem(rememberedNameKey);
  } catch {}
}
const dateFormat = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium' });

function element(tag, className = '', text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(label, className, action, iconName) {
  const node = element('button', className);
  node.type = 'button';
  if (iconName) node.innerHTML = icon(iconName, 16);
  node.append(element('span', '', label));
  if (action) node.addEventListener('click', action);
  return node;
}

function quoteCardContent(quote, open) {
  const content = document.createDocumentFragment();
  const metadata = element('p','detail-byline');
  if (quote.author) metadata.append(button(quote.author,'quote-card-link',open));
  if (quote.category) metadata.append(document.createTextNode((quote.author ? ' · ' : '') + quote.category));
  if (quote.day) {
    const date = element('time','',quote.day.replaceAll('-','.'));
    date.dateTime = quote.day;
    if (metadata.textContent) metadata.append(document.createTextNode(' · '));
    metadata.append(date);
  }
  const text = element('blockquote','detail-quote');
  text.append(button(quote.text,'quote-card-link',open));
  content.append(text);
  if (metadata.hasChildNodes()) content.append(metadata);
  return content;
}

function field(label, input, hint) {
  const node = element('label', 'dialog-field');
  node.append(element('span', '', label), input);
  if (hint) {
    hint.id = `${input.id}-hint`;
    input.setAttribute('aria-describedby', hint.id);
    node.append(hint);
  }
  return node;
}

function control(tag, id, options = {}) {
  const node = element(tag);
  node.id = id;
  Object.assign(node, { required: true, ...options });
  return node;
}

function limitText(input, maximum, message, counter) {
  const validate = () => {
    const length = Array.from(input.value.normalize('NFC').trim()).length;
    if (counter) counter.textContent = `${length} / ${maximum}자`;
    input.setCustomValidity(length > maximum ? message : '');
  };
  input.addEventListener('input', validate);
  validate();
}

async function request(path, method = 'GET', body) {
  let response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      ...(body === undefined ? {} : {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    });
  } catch {
    throw new Error('연결이 끊겼어요. 잠시 후 다시 시도해 주세요.');
  }
  const result = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(result?.error || '요청을 완료하지 못했어요. 다시 시도해 주세요.');
    error.status = response.status;
    throw error;
  }
  return result;
}

const termsVersion = '2026-12-10';

export function initCommunity({ navigate, shareQuote, isSaved, toggleSaved, toast, onChange, onVisibilityChange }) {
  const dialog = document.getElementById('community-dialog');
  const content = document.getElementById('dialog-content');
  let user = null;
  let viewVersion = 0;
  let userVersion = 0;
  const offeredConsent = new Set();

  dialog.setAttribute('aria-labelledby', 'community-dialog-title');
  dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    if (!dialog.open) viewVersion += 1;
  });

  function setUser(nextUser) {
    userVersion += 1;
    user = nextUser;
    if (user?.loginId) rememberName(user.loginId);
    onChange(user);
    return user;
  }

  async function refreshUser() {
    const version = ++userVersion;
    const result = await request('/me');
    if (version !== userVersion) return user;
    setUser(result.user ?? null);
    if (user && !user.communityConsent && !offeredConsent.has(user.loginId) && !dialog.open && !reportDialog.open) {
      openCommunityConsent();
    }
    return user;
  }

  const reportDialog = document.querySelector('#report-dialog');
  function view(eyebrow, title, description, fullScreen = false, host = dialog, centered = false) {
    host.classList.toggle('centered-account-dialog', centered);
    const overlay = host === reportDialog;
    const container = overlay ? host.querySelector('.report-content') : content;
    if (!overlay) {
      dialog.classList.toggle('quote-discussion', fullScreen);
      const header = dialog.querySelector('.discussion-header');
      header.hidden = !fullScreen;
      if (fullScreen) header.querySelector('span').textContent = title;
    }
    const version = overlay ? null : ++viewVersion;
    const node = element('section', 'dialog-view');
    const heading = element('h2', 'dialog-title', title);
    heading.id = overlay ? 'report-dialog-title' : 'community-dialog-title';
    heading.tabIndex = -1;
    const error = element('p', 'dialog-error');
    error.setAttribute('role', 'alert');
    if (eyebrow) node.append(element('p', 'dialog-eyebrow', eyebrow));
    if (fullScreen) heading.classList.add('visually-hidden');
    node.append(heading);
    if (description) node.append(element('p', 'dialog-copy', description));
    node.append(error);
    container.replaceChildren(node);
    if (!host.open) host.showModal();
    container.scrollTo(0, 0);
    heading.focus({ preventScroll: true });
    return { node, error, active: () => host.open && node.isConnected && (overlay || viewVersion === version) };
  }

  function errorTo(target, error) {
    target.textContent = error.message;
  }

  async function busy(screen, operation) {
    if (screen.node.getAttribute('aria-busy') === 'true') return;
    screen.error.textContent = '';
    screen.node.setAttribute('aria-busy', 'true');
    const controls = [...screen.node.querySelectorAll('button, input, select, textarea')].filter((node) => !node.disabled);
    const focused = document.activeElement;
    controls.forEach((node) => { node.disabled = true; });
    try {
      await operation();
    } catch (error) {
      if (screen.active()) errorTo(screen.error, error);
    } finally {
      controls.forEach((node) => { node.disabled = false; });
      screen.node.removeAttribute('aria-busy');
      if (screen.active() && controls.includes(focused) && !screen.node.contains(document.activeElement)) {
        focused.focus({ preventScroll: true });
      }
    }
  }

  function formFor(screen, submitLabel, operation) {
    const form = element('form', 'dialog-form');
    const submit = button(submitLabel, 'dialog-primary');
    submit.type = 'submit';
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      return busy(screen, operation);
    });
    return { form, submit };
  }

  function openCommunityConsent(after, host = dialog) {
    offeredConsent.add(user.loginId);
    const screen = view('', '커뮤니티 운영정책 확인', null, false, host, true);
    screen.node.append(element('p','dialog-copy','괴롭힘, 혐오 표현, 개인정보 공개 등 운영정책을 위반하는 내용은 게시할 수 없어요.'));
    const rules = element('a','dialog-link','이용약관 및 커뮤니티 운영정책 보기');
    rules.href = '/terms#community';
    screen.node.append(rules);
    const {form,submit} = formFor(screen,'동의하고 계속하기',async () => {
      const result = await request('/me/community-consent','POST',{version:termsVersion});
      setUser(result.user);
      if (screen.active()) {
        if (after) await after(screen.active);
        else host.close();
      }
    });
    const actions = element('div','dialog-actions');
    actions.append(button('나중에','dialog-link',() => host.close()),submit);
    form.append(actions);
    screen.node.append(form);
  }

  function openAuth({ after, back, signup = false, name, host = dialog } = {}) {
    const screen = view('', signup ? '회원가입' : '로그인', null, false, host, true);
    const username = control('input', 'community-name', { type: 'text', autocomplete: 'username', autocapitalize: 'none', spellcheck: false, value: name ?? (signup ? '' : rememberedName()) });
    const password = control('input', 'community-password', { type: 'password', autocomplete: signup ? 'new-password' : 'current-password' });
    const passwordConfirmation = signup
      ? control('input', 'community-password-confirmation', { type: 'password', autocomplete: 'new-password' })
      : null;
    limitText(username, 24, '아이디를 24자 이내로 입력해 주세요.');
    if (signup) username.pattern = '[A-Za-z0-9]{1,24}';
    const consent = signup ? control('input','community-consent',{type:'checkbox',required:true}) : null;
    const nickname = signup ? control('input','community-nickname',{autocomplete:'nickname'}) : null;
    if (nickname) limitText(nickname,24,'닉네임을 24자 이내로 입력해 주세요.');
    const { form, submit } = formFor(screen, signup ? '가입하기' : '로그인', async () => {
      if (signup && [...password.value].length < 6) throw new Error('비밀번호는 6자 이상으로 입력해 주세요.');
      if (passwordConfirmation && passwordConfirmation.value !== password.value) {
        throw new Error('비밀번호가 일치하지 않아요. 다시 확인해 주세요.');
      }
      if (consent && !consent.checked) throw new Error('이용약관 및 커뮤니티 운영정책에 동의해 주세요.');
      const result = await request(signup ? '/signup' : '/login', 'POST', {
        loginId: username.value.normalize('NFC').trim(),
        ...(nickname ? {nickname:nickname.value.trim(),communityConsent:termsVersion} : {}),
        password: password.value,
      });
      if (result?.user) setUser(result.user);
      else await refreshUser();
      if (screen.active()) {
        if (user && !user.communityConsent && !offeredConsent.has(user.loginId)) {
          openCommunityConsent(after,host);
        } else if (after) await after(screen.active);
        else host.close();
      }
    });
    const actions = element('div', 'dialog-actions');
    const switchMode = button(signup ? '이미 계정이 있어요' : '새 계정 만들기', 'dialog-secondary', () => {
      openAuth({ after, back, host, signup: !signup, name: username.value || undefined });
    });
    if (signup) {
      actions.append(submit, switchMode);
    } else {
      switchMode.classList.add('login-create-account');
      actions.append(switchMode, submit);
    }
    if (back) actions.insertBefore(button('돌아가기', 'dialog-link', back, 'arrow-left'), signup ? null : submit);
    const passwordHint = signup ? element('span', 'dialog-hint', '6~128자로 입력해 주세요.') : null;
    form.append(field(signup ? '아이디 (영문·숫자)' : '아이디', username));
    if (nickname) form.append(field('닉네임',nickname));
    form.append(field('비밀번호', password, passwordHint));
    if (signup) {
      form.append(field('비밀번호 확인', passwordConfirmation));
      const agreement = element('div','signup-agreement');
      const label = element('label');
      label.htmlFor = consent.id;
      label.append(consent,document.createTextNode('이용약관 및 커뮤니티 운영정책에 동의합니다.'));
      const rules = element('a','','이용약관 및 운영정책');
      rules.href = '/terms';
      const privacy = element('a','','개인정보처리방침');
      privacy.href = '/privacy';
      agreement.append(label,rules,privacy);
      form.append(agreement);
    }
    form.append(actions);
    if (signup && host === dialog) {
      screen.node.classList.add('signup-view');
      const fields = element('div','signup-scroll');
      fields.append(screen.error,form);
      screen.node.append(fields);
    } else {
      screen.node.append(form);
    }
  }

  function iconSubmit(control,label) {
    control.className = 'round composer-send';
    control.setAttribute('aria-label',label);
    control.innerHTML = icon('send',24);
  }

  function bindSendButton(input, submit) {
    const update = () => {
      submit.disabled = !input.value.trim() || !input.validity.valid;
    };
    input.addEventListener('input', update);
    update();
  }

  function loadingCards(label) {
    const loading = element('div', 'discussion-loading');
    loading.setAttribute('role', 'status');
    loading.setAttribute('aria-label', label);
    for (let index = 0; index < 3; index++) loading.append(element('div','skeleton'));
    return loading;
  }

  let boardVersion = 0;
  let boardListVersion = 0;
  let boardPeriod = 'week';
  const boardOrders = { week: 'latest', month: 'popular', all: 'popular' };
  let displayedPeriod;
  function setBoardFilter(event) {
    const option = event.target.closest('button');
    if (!option || option.getAttribute('aria-pressed') === 'true') return;
    const options = [...option.parentElement.children];
    if (option.dataset.period) boardPeriod = option.dataset.period;
    else boardOrders[boardPeriod] = option.dataset.order;
    for (const item of options) item.setAttribute('aria-pressed',String(item === option));
    for (const item of document.querySelectorAll('#board-order button')) {
      item.setAttribute('aria-pressed',String(item.dataset.order === boardOrders[boardPeriod]));
    }
    loadBoardQuotes();
  }
  document.querySelector('#board-period').addEventListener('click',setBoardFilter);
  document.querySelector('#board-order').addEventListener('click',setBoardFilter);
  let closeCategoryPicker;
  async function openBoard() {
    closeCategoryPicker?.();
    const version = ++boardVersion;
    const composer = document.querySelector('#weekly-composer');
    const loading = loadBoardQuotes();
    const active = () => version === boardVersion && !document.querySelector('#write').hidden;
    const error = element('p', 'dialog-error');
    error.setAttribute('role','alert');
    composer.replaceChildren(error);
    if (!user) {
      composer.append(button('로그인하고 문장 쓰기','dialog-secondary',() =>
        openAuth({ after: () => { dialog.close(); openBoard(); } }),'feather'));
    } else {
      const {categories: choices, quoteMaxLength = 120} = await submissionRules;
      if (!active()) return;
      const quote = control('textarea', 'community-quote', { rows:1, autocomplete:'off', placeholder:'문장을 공유해 주세요.', value:'' });
      let category = choices[0];
      const counter = element('span', 'dialog-hint');
      limitText(quote,quoteMaxLength,`문장을 ${quoteMaxLength}자 이내로 적어 주세요.`,counter);
      const form = element('form');
      const submit = button('한 줄 올리기');
      submit.type = 'submit';
      form.addEventListener('submit', event => {
        event.preventDefault();
        if (document.querySelector('.quote-confirmation')) return;
        error.textContent = '';
        const text = quote.value.normalize('NFC').trim();
        if (!text || text.split('\n').length > 3) {
          error.textContent = text ? '문장은 세 줄까지 입력할 수 있어요.' : '문장을 입력해 주세요.';
          return;
        }

        const overlay = element('div','quote-confirmation');
        overlay.setAttribute('popover','manual');
        const viewport = window.visualViewport;
        const top = viewport?.offsetTop ?? 0;
        const bottom = Math.min(top + (viewport?.height ?? window.innerHeight),
          document.querySelector('#main').getBoundingClientRect().bottom);
        overlay.style.setProperty('--confirmation-center', `${(top + bottom) / 2}px`);
        overlay.style.setProperty('--confirmation-available-height', `${bottom - top}px`);
        const panel = element('section','quote-confirmation-panel centered-account-dialog dialog-view');
        panel.setAttribute('role','dialog');
        panel.setAttribute('aria-labelledby','quote-confirmation-title');
        const title = element('h2','dialog-title','문장을 올릴까요?');
        title.id = 'quote-confirmation-title';
        const failure = element('p','dialog-error');
        failure.setAttribute('role','alert');
        function close() {
          const restoreFocus = overlay.contains(document.activeElement);
          document.removeEventListener('keydown', escape);
          overlay.remove();
          if (restoreFocus) submit.focus({preventScroll:true});
        }
        function escape(event) {
          if (event.key !== 'Escape') return;
          event.preventDefault();
          if (panel.getAttribute('aria-busy') !== 'true') close();
        }
        const {form: confirmForm,submit: confirmSubmit} = formFor({
          node:panel,error:failure,active:() => overlay.isConnected && active(),
        },'보내기',async () => {
          if (!active()) return close();
          await request('/quotes','POST',{text,category});
          close();
          if (active()) {
            await openBoard();
            toast('문장을 올렸어요.');
          }
        });
        const cancel = button('취소','dialog-link',close);
        preserveComposerFocus(quote, cancel, close);
        preserveComposerFocus(quote, confirmSubmit, () => {
          if (!confirmSubmit.disabled) confirmForm.requestSubmit(confirmSubmit);
        });
        const actions = element('div','dialog-actions');
        actions.append(cancel,confirmSubmit);
        confirmForm.append(actions);
        const guidance = element('p','dialog-copy',
          '문장은 하루에 한 번 올릴 수 있어요. 많은 공감을 받은 문장 중 일부는 다음 주 ‘오늘의 문장’으로 소개돼요.');
        guidance.id = 'quote-confirmation-guidance';
        panel.setAttribute('aria-describedby', guidance.id);
        panel.append(title,element('blockquote','report-excerpt',text),guidance,failure,confirmForm);
        overlay.append(panel);
        overlay.addEventListener('pointerdown', event => {
          if (document.activeElement === quote) event.preventDefault();
        });
        document.addEventListener('keydown',escape);
        document.body.append(overlay);
        overlay.showPopover?.();
        if (document.activeElement !== quote) cancel.focus({preventScroll:true});
      });
      form.classList.add('compact-composer');
      iconSubmit(submit,'한 줄 올리기');
      const categoryField = element('div', 'composer-category');
      const trigger = button('', 'category-trigger', openCategories);
      trigger.id = 'community-category';
      trigger.setAttribute('aria-haspopup','dialog');
      trigger.setAttribute('aria-expanded','false');
      preserveComposerFocus(quote, trigger, openCategories);
      preserveComposerFocus(quote, submit, () => {
        if (!submit.disabled) form.requestSubmit(submit);
      });
      function applyCategory(value) {
        category = value;
        form.dataset.categoryValue = value;
        trigger.replaceChildren(element('span', '', value));
        trigger.insertAdjacentHTML('beforeend', '<img src="/assets/chevron-down.svg" alt="">');
        trigger.setAttribute('aria-label', '카테고리 · ' + value);
      }
      function openCategories() {
        if (closeCategoryPicker) return;
        trigger.setAttribute('aria-expanded','true');
        const picker = element('div','category-picker');
        picker.setAttribute('role','dialog');
        if (typeof picker.showPopover === 'function') picker.setAttribute('popover','manual');
        picker.setAttribute('aria-label','카테고리');
        const panel = element('div','category-picker-panel');
        function dismiss() {
          quote.removeEventListener('keydown', escape);
          trigger.setAttribute('aria-expanded','false');
          closeCategoryPicker = null;
          picker.remove();
        }
        const close = button('','round',dismiss,'x');
        close.setAttribute('aria-label','카테고리 닫기');
        preserveComposerFocus(quote, close, dismiss);
        panel.append(element('h2','','카테고리'),close);
        picker.append(panel);
        function dismissBackdrop(event) {
          if (event.target !== picker) return;
          if (event.type === 'touchend') {
            if (event.changedTouches.length !== 1) return;
            event.preventDefault();
          }
          dismiss();
          quote.focus({preventScroll:true});
        }
        picker.addEventListener('click',dismissBackdrop);
        picker.addEventListener('touchend',dismissBackdrop,{passive:false});
        picker.addEventListener('pointerdown',event => {
          if (event.target === picker && document.activeElement === quote) event.preventDefault();
        });
        function escape(event) {
          if (event.key !== 'Escape') return;
          event.preventDefault();
          dismiss();
          quote.focus({preventScroll:true});
        }
        picker.addEventListener('keydown', escape);
        quote.addEventListener('keydown', escape);
        const options = element('div','category-dialog-grid');
        for (const value of choices) {
          const select = () => {
            applyCategory(value);
            dismiss();
            quote.focus({preventScroll:true});
          };
          const option = button(value,'category-option',select);
          preserveComposerFocus(quote, option, select);
          option.setAttribute('aria-pressed',String(value===category));
          options.append(option);
        }
        panel.append(options);
        closeCategoryPicker = dismiss;
        document.body.append(picker);
        picker.showPopover?.();
        if (document.activeElement !== quote) close.focus({preventScroll:true});
      }
      categoryField.append(trigger);
      applyCategory(category);
      const editor = field('나의 문장', quote, counter);
      const toolbar = element('div', 'composer-toolbar');
      toolbar.append(categoryField, counter, submit);
      form.append(editor, toolbar);
      bindSendButton(quote, submit);
      keepComposerExpanded(quote, form);
      quote.addEventListener('focus', () => { quote.placeholder = '문장은 하루에 하나만 등록할 수 있어요.\n공감이 많은 문장은 다음 주 오늘의 문장으로 소개될 수 있어요.'; });
      quote.addEventListener('blur', () => { quote.placeholder = '문장을 공유해 주세요.'; });
      composer.append(form);
    }
    await loading;
  }

  async function loadBoardQuotes() {
    const version = ++boardListVersion;
    const list = document.querySelector('#weekly-list');
    const panel = list.closest('.weekly-board');
    const active = () => version === boardListVersion && !document.querySelector('#write').hidden;
    const period = boardPeriod;
    if (!list.firstElementChild) list.append(loadingCards('문장 목록 불러오는 중'));
    try {
      const data = await request('/weekly?' + new URLSearchParams({period,sort:boardOrders[period]}));
      if (!active()) return;
      for (const option of document.querySelectorAll('#board-period button')) {
        const count = data.counts?.[option.dataset.period];
        const label = option.firstElementChild;
        label.textContent = option.dataset.label ??= label.textContent;
        if (Number.isInteger(count)) label.textContent += ' (' + count.toLocaleString('ko-KR') + ')';
      }
      const cards = document.createDocumentFragment();
      if (!data.quotes.length) cards.append(element('p','dialog-hint','표시할 문장이 없어요.'));
      for (const quote of data.quotes) cards.append(quoteCard(quote,'weekly'));
      list.replaceChildren(cards);
      if (displayedPeriod !== undefined && displayedPeriod !== period) panel.scrollTop = 0;
      displayedPeriod = period;
    } catch (reason) {
      if (active()) list.replaceChildren(element('p','dialog-error',reason.message),button('다시 시도','dialog-secondary',() => loadBoardQuotes()));
    }
  }

  function voteButtons(subject, kind, activate, prefix = kind) {
    const group = element('div', 'detail-votes');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', kind === 'quote' ? '문장 평가' : '댓글 평가');
    for (const [value, count, label, symbol] of [
      [1, subject.up, '좋아요', 'thumb-up'],
      [-1, subject.down, '싫어요', 'thumb-down'],
    ]) {
      const id = `${prefix}-${subject.id}-vote-${value}`;
      const node = button(String(count ?? 0), 'vote-button', () => activate(value, id), symbol);
      node.id = id;
      node.setAttribute('aria-label', `${label} ${count ?? 0}개`);
      node.setAttribute('aria-pressed', String(subject.vote === value));
      group.append(node);
    }
    return group;
  }

  function preserveComposerFocus(editor, control, activate) {
    control.addEventListener('pointerdown', event => {
      if (event.isPrimary && document.activeElement === editor) event.preventDefault();
    });
    control.addEventListener('touchend', event => {
      if (event.changedTouches.length !== 1 || document.activeElement !== editor) return;
      const { clientX, clientY } = event.changedTouches[0];
      if (!control.contains(document.elementFromPoint(clientX, clientY))) return;
      event.preventDefault();
      activate();
    }, { passive: false });
  }

  function keepComposerExpanded(editor, form) {
    const root = document.documentElement;
    const keyboard = '[data-keyboard-open],[data-native-keyboard-open]';
    let observer;
    editor.addEventListener('focus', () => {
      observer?.disconnect();
      form.classList.remove('composer-dismissing');
      form.classList.add('composer-editing');
    });
    editor.addEventListener('blur', (event) => {
      form.classList.remove('composer-editing');
      if (!root.matches(keyboard) || form.contains(event.relatedTarget) ||
          event.relatedTarget?.matches('input,textarea,[contenteditable]')) return;
      form.classList.add('composer-dismissing');
      function settle() {
        const visibleHeight = window.visualViewport?.height ?? root.clientHeight;
        const viewportStillReduced = root.clientHeight - visibleHeight > 12;
        if (form.isConnected && (root.matches(keyboard) || viewportStillReduced)) return;
        observer.disconnect();
        form.classList.remove('composer-dismissing');
      }
      observer = new MutationObserver(settle);
      observer.observe(root,{attributeFilter:['style','data-keyboard-open','data-native-keyboard-open']});
      settle();
    });
  }

  function quoteUtilities(quote, discussion) {
    const bookmark = button('', 'round discussion-action detail-bookmark', () => {
      const saved = toggleSaved(quote.id, !discussion);
      if (saved == null) return;
      syncBookmark();
      if (discussion) toast(
        saved ? '보관함에 담았어요.' : document.querySelector('#main').dataset.screen === 'saved'
          ? '보관함에서 뺐어요. 다시 열면 목록에서 사라져요.' : '보관함에서 뺐어요.');
    }, 'bookmark');
    function syncBookmark() {
      const saved = isSaved(quote.id);
      bookmark.setAttribute('aria-pressed',String(saved));
      bookmark.setAttribute('aria-label', saved ? '보관함에서 빼기' : '문장 스크랩');
    }
    syncBookmark();
    bookmark.dataset.bookmarkId = quote.id;
    const share = button('', 'round discussion-action', () => shareQuote(quote), 'share');
    share.setAttribute('aria-label','문장 공유');
    return {bookmark,share};
  }

  function quoteCard(quote, prefix, detail = () => openDetail(quote.id)) {
    const actions = element('div','dialog-actions quote-reactions');
    const submitVote = async value => {
      const tally = await request('/quotes/'+encodeURIComponent(quote.id)+'/vote','POST',{value:quote.vote === value ? 0 : value});
      Object.assign(quote,tally);
      actions.firstElementChild.replaceWith(voteButtons(quote,'quote',activate,prefix));
    };
    const activate = async value => {
      if (!user) return openAuth({after:async () => {
        dialog.close();
        try { await submitVote(value); } catch (error) { toast(error.message); }
      }});
      if (actions.getAttribute('aria-busy') === 'true') return;
      actions.setAttribute('aria-busy','true');
      try { await submitVote(value); } catch (error) { toast(error.message); }
      finally { actions.removeAttribute('aria-busy'); }
    };
    const count = Array.isArray(quote.comments) ? quote.comments.length : quote.comments ?? 0;
    const comments = button(String(count),'vote-button',detail,'message');
    comments.setAttribute('aria-label',`댓글 ${count}개`);
    actions.append(voteButtons(quote,'quote',activate,prefix),quoteUtilities(quote).bookmark,comments);
    const card = element('article','weekly-item');
    card.append(quoteCardContent(quote,detail),actions);
    return card;
  }

  function openReport(subject, discussion, kind = 'quotes') {
    if (!user) return openAuth({
      host: reportDialog, after: () => openReport(subject, discussion, kind),
    });
    const screen = view('', kind === 'comments' ? '댓글 신고하기' : '문장 신고하기',
      null, false, reportDialog, true);
    const excerpt = element('div', 'report-excerpt');
    if (subject.author) excerpt.append(element('p', 'report-author', subject.author));
    excerpt.append(element('blockquote', '', subject.text));
    screen.node.append(excerpt);
    const reason = control('textarea', 'community-reason', { rows: 4 });
    limitText(reason, 400, '신고 사유를 400자 이내로 입력해 주세요.');
    const { form, submit } = formFor(screen, '신고 보내기', async () => {
      if (!reason.value.trim()) throw new Error('신고 사유를 입력해 주세요.');
      await request(`/${kind}/${encodeURIComponent(subject.id)}/report`, 'POST', { reason: reason.value.trim() });
      if (screen.active()) {
        reportDialog.close();
        toast('신고를 접수했어요.');
      }
    });
    const actions = element('div', 'dialog-actions');
    iconSubmit(submit,'신고 보내기');
    bindSendButton(reason, submit);
    actions.append(submit);
    form.append(field('신고 사유', reason), actions);
    screen.node.append(form);
  }

  function openBlock(subject, kind, after) {
    if (!user) return openAuth({host:reportDialog, after:() => openBlock(subject,kind,after)});
    const screen = view('', '이 사용자를 차단할까요?', null, false, reportDialog, true);
    screen.node.append(element('p','dialog-copy', `${subject.author} 님과 서로의 문장과 댓글이 보이지 않아요.`));
    const {form,submit} = formFor(screen,'차단',async () => {
      const result = await request(`/${kind}/${encodeURIComponent(subject.id)}/block`,'POST',{});
      if (result.user) setUser(result.user);
      if (screen.active()) {
        reportDialog.close();
        after();
        onVisibilityChange();
        toast('사용자를 차단했어요.');
      }
    });
    const actions = element('div','dialog-actions');
    actions.append(button('취소','dialog-link',() => reportDialog.close()),submit);
    form.append(actions);
    screen.node.append(form);
  }

  async function openBlockedUsers() {
    const screen = view('', '차단한 사용자', null, false, dialog, true);
    const list = element('div','profile-list');
    screen.node.append(list);
    try {
      const result = await request('/me/blocks');
      if (!screen.active()) return;
      if (!result.users.length) list.append(element('p','dialog-copy','차단한 사용자가 없어요.'));
      for (const blocked of result.users) {
        const {form,submit} = formFor(screen,'차단 해제',async () => {
          const result = await request('/me/blocks','POST',{userId:blocked.id});
          if (result.user) setUser(result.user);
          onVisibilityChange();
          if (screen.active()) {
            toast('차단을 해제했어요.');
            await openBlockedUsers();
          }
        });
        form.classList.add('blocked-user-row');
        form.append(element('span','',blocked.name),submit);
        list.append(form);
      }
    } catch (error) {
      if (screen.active()) errorTo(screen.error,error);
    }
  }

  async function openDetail(id, { sort = 'best', notice = '', focus = '', fromAdmin = false, failure = '', draft = '', activity } = {}) {
    const path = `/quotes/${encodeURIComponent(id)}`;
    const screen = view('', activity?.title ?? '댓글', null, true);
    const loading = loadingCards('댓글 불러오는 중');
    screen.node.append(loading);
    let quote;
    try {
      quote = await request(path);
    } catch (error) {
      if (screen.active()) {
        loading.remove();
        errorTo(screen.error, error);
        screen.node.append(button('다시 불러오기', 'dialog-secondary', () => openDetail(id, { sort })));
      }
      return;
    }
    if (!screen.active()) return;
    loading.remove();
    const back = (options) => openDetail(id, {
      sort, fromAdmin, activity, draft: screen.node.querySelector('#community-comment')?.value ?? draft, ...options,
    });
    const pendingVotes = new Set();
    async function vote(subject, kind, value, buttonID) {
      const votePath = kind === 'quote' ? path : `/comments/${encodeURIComponent(subject.id)}`;
      const apply = async (nextValue) => request(`${votePath}/vote`, 'POST', { value: nextValue });
      if (!user) {
        return openAuth({ back: () => back({ focus: buttonID }), after: async (active) => {
          try {
            await apply(value);
            if (active()) await back({ focus: buttonID });
          } catch (error) {
            if (active()) await back({ failure: error.message, focus: buttonID });
          }
        } });
      }
      if (pendingVotes.has(votePath)) return;
      pendingVotes.add(votePath);
      try {
        const tally = await apply(subject.vote === value ? 0 : value);
        if (!screen.active()) return;
        Object.assign(subject, tally);
        for (const [choice, count, label] of [[1,subject.up,'좋아요'],[-1,subject.down,'싫어요']]) {
          const control = document.getElementById(`${kind}-${subject.id}-vote-${choice}`);
          if (!control) continue;
          control.lastElementChild.textContent = String(count ?? 0);
          control.setAttribute('aria-pressed', String(subject.vote === choice));
          control.setAttribute('aria-label', `${label} ${count ?? 0}개`);
        }
        if (kind === 'comment') renderComments();
        if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
          document.getElementById(buttonID)?.querySelector('svg')?.animate(
            [{ transform: 'scale(.86)' }, { transform: 'scale(1.18)' }, { transform: 'scale(1)' }],
            { duration: 230, easing: 'ease-out' },
          );
        }
      } catch (error) {
        if (screen.active()) toast(error.message);
      } finally {
        pendingVotes.delete(votePath);
      }
    }

    if (failure) screen.error.textContent = failure;
    if (notice) toast(notice);
    const quoteActions = element('div', 'dialog-actions quote-reactions discussion-quote-footer');
    const utilities = quoteUtilities(quote,screen);
    quoteActions.append(
      voteButtons(quote, 'quote', (...args) => vote(quote, 'quote', ...args)),
      utilities.bookmark,utilities.share,
    );
    const menu = deletionMenu('quotes',quote.id,quote.owned ? () => {
      dialog.close();
      refreshActivityIfOpen();
      toast('문장을 삭제했어요.');
    } : null,() => openReport(quote,screen),quote.blockable ? () => openBlock(quote,'quotes',() => dialog.close()) : null);
    quoteActions.append(menu);
    const card = element('div', 'discussion-quote weekly-item');
    card.append(element('blockquote', 'detail-quote', quote.text));
    if (quote.author || quote.category) card.append(element('p', 'detail-byline', [quote.author, quote.category].filter(Boolean).join(' · ')));
    const scroll = element('div', 'discussion-scroll');
    card.append(quoteActions);
    if (fromAdmin) card.append(button('신고 관리로 돌아가기', 'dialog-link', openAdmin, 'arrow-left'));
    const fixed = element('div', 'discussion-fixed');
    fixed.append(card);
    screen.node.append(fixed, scroll);

    const comments = quote.comments ?? [];
    function updateDiscussionTitle() {
      const title = activity?.title ?? `댓글 (${comments.length.toLocaleString('ko-KR')})`;
      dialog.querySelector('.discussion-header span').textContent = title;
      screen.node.querySelector('h2').textContent = title;
    }
    updateDiscussionTitle();
    const commentHeader = element('div', 'comment-header');
    const sortButtons = element('div','comment-sort-tabs sort-toggle');
    sortButtons.setAttribute('role','group');
    sortButtons.setAttribute('aria-label','댓글 정렬');
    for (const [key, label] of [['best','공감순'],['latest','최신순']]) {
      const option = button(label,'comment-sort-tab',() => {
        sort = key;
        for (const item of sortButtons.children) item.setAttribute('aria-pressed',String(item === option));
        renderComments();
      });
      option.replaceChildren(element('span','',label));
      option.setAttribute('aria-pressed',String(sort === key));
      sortButtons.append(option);
    }
    commentHeader.append(sortButtons);
    const list = element('div', 'comment-list');
    const newestFirst = (a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0)
      || String(b.createdAt ?? '').localeCompare(a.createdAt ?? '')
      || String(b.id).localeCompare(a.id);
    const score = (comment) => (comment.up ?? 0) - (comment.down ?? 0);
    const commentCards = new Map();
    function renderComments() {
      const ranked = [...comments].sort((a, b) => score(b) - score(a) || newestFirst(a, b));
      const best = score(ranked[0] ?? {}) > 0 ? ranked[0] : null;
      const ordered = sort === 'best' ? ranked : [...comments].sort(newestFirst);
      if (!ordered.length) {
        list.replaceChildren(element('p', 'dialog-copy', '아직 댓글이 없어요.'));
        return;
      }
      list.querySelector('.dialog-copy')?.remove();
      let position = list.firstElementChild;
      for (const comment of ordered) {
        const existing = commentCards.get(comment.id);
        if (existing) {
          const byline = existing.querySelector('.comment-author');
          const badge = byline.querySelector('.comment-best');
          if (comment === best && !badge) byline.querySelector('strong').after(element('span', 'comment-best', 'BEST'));
          if (comment !== best) badge?.remove();
          if (existing !== position) list.insertBefore(existing, position);
          position = existing.nextElementSibling;
          continue;
        }
        const card = element('article', 'comment-card');
        card.id = 'comment-' + comment.id;
        const byline = element('p', 'comment-author');
        byline.append(element('strong', '', comment.author));
        if (comment === best) byline.append(element('span', 'comment-best', 'BEST'));
        const date = new Date(comment.createdAt);
        if (!Number.isNaN(date.valueOf())) {
          const time = element('time', '', dateFormat.format(date));
          time.dateTime = date.toISOString();
          byline.append(time);
        }
        const actions = element('div', 'comment-actions');
        actions.append(voteButtons(comment, 'comment', (...args) => vote(comment, 'comment', ...args)));
        actions.append(deletionMenu('comments',comment.id,comment.owned ? () => {
          comments.splice(comments.indexOf(comment),1);
          commentCards.delete(comment.id);
          card.remove();
          if (activity?.commentId === comment.id) {
            dialog.close();
            refreshActivityIfOpen();
            toast('댓글을 삭제했어요.');
            return;
          }
          updateDiscussionTitle();
          renderComments();
          toast('댓글을 삭제했어요.');
          refreshActivityIfOpen();
        } : null,() => openReport(comment,screen,'comments'),comment.owned ? null :
          () => openBlock(comment,'comments',() => back())));
        card.append(byline, element('p', 'comment-text', comment.text), actions);
        commentCards.set(comment.id, card);
        list.insertBefore(card, position);
      }
    }
    renderComments();
    fixed.append(commentHeader);
    scroll.append(list);
    if (user) {
      const comment = control('textarea', 'community-comment', { rows: 1, value: draft });
      const counter = element('span', 'dialog-hint');
      limitText(comment, 400, '댓글을 400자 이내로 입력해 주세요.', counter);
      const { form, submit } = formFor(screen, '댓글 쓰기', async () => {
        if (!comment.value.trim()) throw new Error('댓글을 입력해 주세요.');
        await request(`${path}/comments`, 'POST', { text: comment.value.trim() });
        if (screen.active()) await back({ notice: '댓글을 남겼어요.', draft: '' });
      });
      form.classList.add('thread-composer','compact-composer');
      iconSubmit(submit,'댓글 쓰기');
      comment.placeholder = '댓글을 남겨 주세요';
      comment.addEventListener('focus', () => { comment.placeholder = '문장에 대한 생각을 남겨 주세요'; });
      comment.addEventListener('blur', () => { comment.placeholder = '댓글을 남겨 주세요'; });
      const editor = field('댓글 남기기', comment, counter);
      const toolbar = element('div', 'composer-toolbar');
      toolbar.append(counter, submit);
      form.append(editor, toolbar);
      bindSendButton(comment, submit);
      keepComposerExpanded(comment, form);
      preserveComposerFocus(comment, submit, () => {
        if (!submit.disabled) form.requestSubmit(submit);
      });
      screen.node.append(form);
    } else {
      const returnToComment = () => back({ focus: 'community-comment' });
      const login = button('댓글을 남겨 주세요', 'comment-login', () => openAuth({
        after: returnToComment, back: () => back(),
      }), 'message');
      login.setAttribute('aria-label', '로그인하고 댓글 쓰기');
      screen.node.append(login);
    }
    if (focus) document.getElementById(focus)?.focus();
    else if (activity?.commentId) document.getElementById('comment-' + activity.commentId)?.scrollIntoView({block:'nearest'});
  }

  function deletionMenu(kind, id, after, report, block) {
    const menu = element('details','delete-menu');
    const trigger = element('summary');
    trigger.setAttribute('aria-label','글 관리');
    trigger.innerHTML = icon('more',20);
    const remove = button('삭제하기','delete-option',() => {
      menu.open = false;
      const noun = kind === 'quotes' ? '문장' : '댓글';
      const screen = view('',noun+'을 삭제할까요?',null,false,reportDialog);
      const {form,submit} = formFor(screen,'삭제',async () => {
        await request('/'+kind+'/'+encodeURIComponent(id),'DELETE');
        if (screen.active()) {
          reportDialog.close();
          after();
        }
      });
      submit.className = 'dialog-danger';
      const actions = element('div','dialog-actions');
      actions.append(button('취소','dialog-link',() => reportDialog.close()),submit);
      form.append(actions);
      screen.node.append(form);
    });
    const options = element('div','post-menu-options');
    if (report) options.append(button('신고하기','post-report-option',() => {
      menu.open = false;
      report();
    }));
    if (block) options.append(button('사용자 차단','post-report-option',() => {
      menu.open = false;
      block();
    }));
    if (after) options.append(remove);
    menu.append(trigger,options);
    return menu;
  }

  function refreshActivityIfOpen() {
    const active = document.querySelector('.activity-screen:not([hidden])');
    if (active) loadActivity(active.id);
  }

  let activityVersion = 0;
  const activityOrder = {};
  async function loadActivity(screen) {
    const target = document.getElementById(screen);
    const version = ++activityVersion;
    if (!user) {
      target.replaceChildren(button('로그인','profile-row',() => openAuth({after: () => {
        dialog.close();
        loadActivity(screen);
      }})));
      return;
    }
    target.replaceChildren(loadingCards('내 활동 불러오는 중'));
    try {
      const submissions = screen === 'my-quotes';
      const data = await request(submissions ? '/me/submissions' : '/me/comments');
      if (target.hidden || version !== activityVersion) return;
      const entries = submissions ? data.quotes : data.comments;
      const label = submissions ? '내가 올린 문장' : '내가 쓴 댓글';
      const title = `${label} (${entries.length.toLocaleString('ko-KR')})`;
      document.querySelector('#page-title').textContent = title;
      target.replaceChildren();
      const tabs = element('div','board-order activity-order sort-toggle');
      const viewport = element('div','account-quote-window');
      const scroll = element('div','account-quote-scroll');
      const list = element('div','account-quote-list');
      tabs.setAttribute('role','group');
      tabs.setAttribute('aria-label','활동 정렬');
      for (const [key,label] of [['latest','최신순'],['popular','공감순']]) {
        const option = button(label,'',() => {
          if (activityOrder[screen] === key) return;
          activityOrder[screen] = key;
          scroll.scrollTop = 0;
          draw();
        });
        option.dataset.order = key;
        tabs.append(option);
      }
      scroll.append(list);
      viewport.append(scroll);
      target.append(tabs,viewport);
      function draw() {
        const order = activityOrder[screen] ?? 'latest';
        for (const tab of tabs.children) tab.setAttribute('aria-pressed',String(tab.dataset.order === order));
        const dateKey = (entry) => entry.createdAt ?? entry.day ?? '';
        const score = (entry) => (entry.up ?? 0) - (entry.down ?? 0);
        const ordered = [...entries].sort((a,b) => (order==='popular' ? score(b)-score(a) : 0) || dateKey(b).localeCompare(dateKey(a)));
        list.replaceChildren();
        if (!entries.length) list.append(element('p','dialog-hint',submissions ? '아직 올린 문장이 없어요.' : '아직 쓴 댓글이 없어요.'));
        for (const entry of ordered) {
          const detail = () => openDetail(submissions ? entry.id : entry.quoteId,{
            activity:{title,commentId:submissions ? null : entry.id},
          });
          if (submissions && !entry.hidden) {
            list.append(quoteCard(entry,'activity',detail));
            continue;
          }
          const card = element('article','activity-row weekly-item');
          const metadata = entry.day || entry.createdAt?.slice(0,10);
          if (metadata) {
            const date = element('time','detail-byline',metadata.replaceAll('-','.'));
            date.dateTime = metadata;
            card.append(date);
          }
          if (!submissions && entry.quote) {
            const source = element('p','detail-byline');
            source.append(entry.hidden ? document.createTextNode(entry.quote) : button(entry.quote,'quote-card-link',detail));
            card.append(source);
          }
          const text = element('p','detail-quote');
          text.append(entry.hidden ? document.createTextNode(entry.text) : button(entry.text,'quote-card-link',detail));
          card.append(text);
          const stats = element('div','activity-stats');
          for (const [symbol,count,label] of [['thumb-up',entry.up,'좋아요'],['thumb-down',entry.down,'싫어요'],['message',entry.comments?.length,'댓글']]) {
            if (count == null) continue;
            const stat = element('span');
            stat.setAttribute('aria-label',label+' '+count+'개');
            stat.innerHTML = icon(symbol,15);
            stat.append(document.createTextNode(String(count)));
            stats.append(stat);
          }
          stats.classList.add('quote-reactions');
          card.append(stats);
          if (entry.hidden) card.append(element('p','detail-byline','숨김'));
          if (entry.hidden) card.append(deletionMenu(submissions ? 'quotes' : 'comments',entry.id,() => {
            loadActivity(screen);
            toast(submissions ? '문장을 삭제했어요.' : '댓글을 삭제했어요.');
          }));
          list.append(card);
        }
      }
      draw();
    } catch (error) {
      if (version === activityVersion && !target.hidden) target.replaceChildren(
        element('p','dialog-error',error.message),button('다시 시도','dialog-link',() => loadActivity(screen)));
    }
  }

  function renderAccount() {
    const menu = document.querySelector('#account-menu');
    const footer = document.querySelector('#account-footer');
    document.querySelector('#profile-name').textContent = user ? `${user.name} (${user.loginId ?? user.name})` : '';
    const row = (label, handler) => {
      const item = button(label,'profile-row',handler);
      const arrow = element('i');
      arrow.innerHTML = icon('chevron-right',16);
      item.append(arrow);
      return item;
    };
    menu.replaceChildren(row('문장 보관함',() => navigate('saved')));
    footer.replaceChildren();
    if (!user) {
      menu.append(row('로그인',() => openAuth()));
      return;
    }
    menu.append(row('내가 올린 문장',() => navigate('my-quotes')),
      row('내가 쓴 댓글',() => navigate('my-comments')),
      row('닉네임 변경',() => editAccount(false)),
      row('비밀번호 변경',() => editAccount(true)));
    if (user.hasBlocks) menu.append(row('차단한 사용자',openBlockedUsers));
    if (!user.communityConsent) menu.append(row('커뮤니티 운영정책 동의',() => openCommunityConsent()));
    if (user.admin) {
      const admin = element('a','profile-row');
      admin.href = '/admin';
      admin.innerHTML = '<span>관리자 대시보드</span>' + icon('chevron-right',16);
      menu.append(admin);
    }
    footer.append(button('로그아웃','account-logout',confirmLogout),button('계정 삭제','account-delete',openDeleteAccount));
  }

  function confirmLogout() {
    const screen = view('', '로그아웃할까요?', null, false, dialog, true);
    screen.node.dataset.dismissOnBackdrop = '';
    const {form,submit} = formFor(screen,'로그아웃',async () => {
      await request('/logout','POST');
      setUser(null);
      if (screen.active()) dialog.close();
    });
    const actions = element('div','dialog-actions');
    actions.append(button('취소','dialog-link',() => dialog.close()),submit);
    form.append(actions);
    screen.node.append(form);
  }
  function openAccount() {
    if (dialog.open) dialog.close();
    navigate('profile');
  }

  function editAccount(passwordChange) {
    const screen = view('',passwordChange ? '비밀번호 변경' : '닉네임 변경', null, false, dialog, true);
    screen.node.dataset.dismissOnBackdrop = '';
    const nickname = control('input','edit-nickname',{value:user.name, autocomplete:'nickname'});
    const current = control('input','current-password',{type:'password',autocomplete:'current-password'});
    const password = control('input','new-password',{type:'password',autocomplete:'new-password',minLength:6});
    const passwordConfirmation = control('input','new-password-confirmation',{type:'password',autocomplete:'new-password'});
    const {form,submit} = formFor(screen,'저장',async () => {
      if (passwordChange) {
        if (passwordConfirmation.value !== password.value) {
          throw new Error('새 비밀번호가 일치하지 않아요. 다시 확인해 주세요.');
        }
        await request('/me/password','POST',{currentPassword:current.value,password:password.value});
      } else {
        setUser((await request('/me/profile','POST',{nickname:nickname.value.trim()})).user);
      }
      if (screen.active()) {
        dialog.close();
        toast(passwordChange ? '비밀번호를 변경했어요.' : '닉네임을 변경했어요.');
      }
    });
    if (passwordChange) {
      form.append(field('현재 비밀번호',current),field('새 비밀번호',password),field('새 비밀번호 확인',passwordConfirmation));
    } else form.append(field('닉네임',nickname));
    form.append(submit);
    screen.node.append(form);
  }

  function openDeleteAccount() {
    const screen = view('내 계정', '계정 삭제', '계정 삭제를 확인하려면 비밀번호를 입력해 주세요. 삭제한 계정은 복구할 수 없어요.', false, dialog, true);
    const password = control('input', 'community-delete-password', { type: 'password', autocomplete: 'current-password' });
    const { form, submit } = formFor(screen, '계정 영구 삭제', async () => {
      await request('/me', 'DELETE', { password: password.value });
      if (rememberedName() === user?.loginId) rememberName(null);
      setUser(null);
      if (screen.active()) dialog.close();
    });
    submit.className = 'dialog-danger';
    const actions = element('div', 'dialog-actions');
    actions.append(submit, button('취소', 'dialog-secondary', openAccount));
    form.append(field('비밀번호', password), actions);
    screen.node.append(form);
  }

  function openHideConfirmation(quote) {
    const screen = view('관리자', '이 문장을 숨길까요?', '숨긴 문장은 오늘의 문장과 문장 상세에서 보이지 않아요.');
    const actions = element('div', 'dialog-actions');
    actions.append(
      button('숨기기', 'dialog-danger', () => busy(screen, async () => {
        await request(`/quotes/${encodeURIComponent(quote.id)}/hide`, 'POST');
        if (screen.active()) await openAdmin();
      })),
      button('취소', 'dialog-secondary', openAdmin),
    );
    screen.node.append(element('blockquote', 'detail-quote', quote.text), actions);
  }

  async function openAdmin() {
    if (!user) return openAuth({ after: openAdmin });
    const screen = view('관리자', '신고 관리');
    if (!user.admin) {
      screen.error.textContent = '관리자만 열 수 있어요.';
      return;
    }
    const queue = element('div', 'moderation-list');
    queue.setAttribute('aria-busy', 'true');
    queue.append(element('p', 'dialog-copy', '신고를 불러오는 중이에요.'));
    screen.node.append(queue);
    try {
      const { quotes } = await request('/admin');
      if (!screen.active()) return;
      queue.replaceChildren();
      if (!quotes.length) queue.append(element('p', 'dialog-copy', '접수된 신고가 없어요.'));
      for (const quote of quotes) {
        const card = element('article', 'moderation-card');
        card.append(element('p', 'comment-text', quote.text), element('p', 'comment-author', quote.author));
        const reports = quote.reportReasons ?? (Array.isArray(quote.reports) ? quote.reports : []);
        const count = typeof quote.reports === 'number' ? quote.reports : reports.length;
        card.append(element('p', 'dialog-hint', `좋아요 ${quote.up ?? 0}개 · 싫어요 ${quote.down ?? 0}개`));
        card.append(element('p', 'dialog-hint', `신고 ${count}건`));
        for (const report of reports) {
          card.append(element('p', 'dialog-copy', typeof report === 'string' ? report : report.reason));
        }
        const actions = element('div', 'dialog-actions');
        if (quote.hidden) {
          card.append(element('p', 'dialog-hint', '숨김 처리됨'));
          queue.append(card);
          continue;
        }
        actions.append(button('문장 보기', 'dialog-secondary', () => openDetail(quote.id, { fromAdmin: true }), 'chevron-right'));
        actions.append(button('숨기기', 'dialog-danger', () => openHideConfirmation(quote)));
        card.append(actions);
        queue.append(card);
      }
    } catch (error) {
      if (screen.active()) {
        queue.replaceChildren(button('다시 불러오기', 'dialog-secondary', openAdmin));
        errorTo(screen.error, error);
      }
    } finally {
      queue.removeAttribute('aria-busy');
    }
  }

  refreshUser().catch(() => {
    if (userVersion === 1) setUser(null);
  });

  return { openDetail, quoteCard, openAuth, openBoard, openAccount, openAdmin, refreshUser, renderAccount, loadActivity };
}
