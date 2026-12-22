import { icon } from './icons.js';

const imageBrand = '누군가의 문장';
const appName = imageBrand + ' - 명언, 투두 위젯';

export const themes = [
  {id:'paper',label:'종이',color:'#f4f6f8',ink:'#18232c'},
  {id:'sage',label:'연녹색',color:'#dce5d9',ink:'#26362b'},
  {id:'night',label:'밤',color:'#253b37',ink:'#fffaf0'},
  {id:'morning',pack:true,label:'아침 산',color:'#253b37',ink:'#fffaf0',image:'/assets/morning.webp'},
  {id:'dusk',pack:true,label:'저녁 숲',color:'#253b37',ink:'#fffaf0',image:'/assets/dusk.webp'},
  {id:'sea',pack:true,label:'푸른 바다',color:'#172b47',ink:'#f3f7fa',image:'/assets/sea.webp'},
];
const preferenceKey = 'haru.theme.v1';
const photoKey = 'haru.theme.photo.v1';
const customImageUsageKey = 'haru.custom-image.uses.v1';
const freeCustomImages = 10;
const imageFormatKey = 'haru.quote-image-format.v1';
const imageWidth = 1080;
const imageHeights = {square: imageWidth, portrait: 1920};
const trialKey = 'haru.theme.trial-start.v1';
const dayMs = 24 * 60 * 60 * 1000;
const trialLength = 7 * dayMs;

function fromStorage(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}
function loadImage(source) {
  return new Promise((resolve,reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = source;
  });
}
function cover(context,image,width,height) {
  const scale = Math.max(width/image.width,height/image.height);
  const w = image.width*scale;
  const h = image.height*scale;
  context.drawImage(image,(width-w)/2,(height-h)/2,w,h);
}
function linesFor(measure,text,width) {
  const lines = [];
  let line = '';
  for (const word of text.trim().split(/\s+/)) {
    if (line && measure(line+' '+word) > width) {
      lines.push(line);
      line = '';
    }
    if (line) line += ' ';
    for (const letter of word) {
      if (line && measure(line+letter) > width) {
        lines.push(line);
        line = '';
      }
      line += letter;
    }
  }
  if (line) lines.push(line);
  return lines;
}
function homeQuoteTypography() {
  const element = document.querySelector('#quote');
  const style = getComputedStyle(element);
  const author = getComputedStyle(document.querySelector('#quote-author'));
  const size = parseFloat(style.fontSize);
  const shadow = style.textShadow.match(/^(rgba?\([^)]+\)) (-?[\d.]+)px (-?[\d.]+)px ([\d.]+)px$/);
  return {
    family: style.fontFamily,
    weight: style.fontWeight,
    lineSpacing: parseFloat(style.lineHeight) / size || 1.5,
    tracking: (parseFloat(style.letterSpacing) || 0) / size,
    shadow: shadow && {color:shadow[1],x:Number(shadow[2])/size,y:Number(shadow[3])/size,blur:Number(shadow[4])/size},
    authorFamily: author.fontFamily,
    authorWeight: author.fontWeight,
    authorScale: parseFloat(author.fontSize) / size,
    authorTracking: (parseFloat(author.letterSpacing) || 0) / parseFloat(author.fontSize),
  };
}

export async function renderCard(quote,theme,textScale = 1,format = 'square') {
  const typography = homeQuoteTypography();
  const canvas = document.createElement('canvas');
  const height = format === 'portrait' ? imageHeights.portrait : imageHeights.square;
  canvas.width = imageWidth;
  canvas.height = height;
  const context = canvas.getContext('2d');
  context.fillStyle = theme.color;
  context.fillRect(0,0,imageWidth,height);
  if (theme.image) {
    cover(context,await loadImage(theme.image),imageWidth,height);
    context.fillStyle = '#0009';
    context.fillRect(0,0,imageWidth,height);
  }
  const {family,weight,authorFamily,authorWeight} = typography;
  const supportsTracking = 'letterSpacing' in context;
  const segmenter = !supportsTracking ? new Intl.Segmenter('ko',{granularity:'grapheme'}) : null;
  const tracking = () => typography.tracking * fontSize;
  function lineWidth(line) {
    const width = context.measureText(line).width;
    return segmenter ? width + [...segmenter.segment(line)].length * tracking() : width;
  }
  function drawLine(line,y) {
    if (!segmenter || !tracking()) {
      context.fillText(line,540,y);
      return;
    }
    context.textAlign = 'left';
    const left = 540 - lineWidth(line) / 2;
    let offset = 0;
    for (const {segment,index} of segmenter.segment(line)) {
      context.fillText(segment,left + context.measureText(line.slice(0,index)).width + offset,y);
      offset += tracking();
    }
    context.textAlign = 'center';
  }
  const fonts = [document.fonts.load(weight + ' 68px ' + family,quote.text)];
  if (quote.author) fonts.push(document.fonts.load(authorWeight + ' 50px ' + authorFamily,quote.author));
  await Promise.allSettled(fonts);
  context.fillStyle = theme.ink;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  const paragraphs = quote.text.split(/\r?\n/);
  const textAreaHeight = height - 190;
  const textAreaPadding = 64;
  const lineSpacing = typography.lineSpacing;
  const authorScale = typography.authorScale;
  const authorGap = () => 10 + fontSize * (lineSpacing - (1 + authorScale) / 2);
  let fontSize = 68;
  function wrap() {
    context.font = weight+' '+fontSize+'px '+family;
    if (supportsTracking) context.letterSpacing = tracking() + 'px';
    return paragraphs.flatMap(line => line.trim() ? linesFor(lineWidth,line,840) : ['']);
  }
  function blockHeight(lineCount) {
    const quoteHeight = (lineCount - 1) * fontSize * lineSpacing + fontSize;
    return quoteHeight + (quote.author ? authorGap() + fontSize * authorScale : 0);
  }
  let lines = wrap();
  while (fontSize > 32 && blockHeight(lines.length) > textAreaHeight - 2 * textAreaPadding) {
    fontSize -= 2;
    lines = wrap();
  }
  if (textScale !== 1) {
    fontSize = Math.round(fontSize * textScale);
    lines = wrap();
  }
  const lineHeight = fontSize * lineSpacing;
  const start = (textAreaHeight - blockHeight(lines.length) + fontSize) / 2;
  context.globalAlpha = theme.image ? .78 : 1;
  if (theme.image && typography.shadow) {
    const {color,x,y,blur} = typography.shadow;
    context.shadowColor = color;
    context.shadowOffsetX = x * fontSize;
    context.shadowOffsetY = y * fontSize;
    context.shadowBlur = blur * fontSize;
  }
  lines.forEach((line,i) => drawLine(line,start+i*lineHeight));
  context.shadowColor = 'transparent';
  context.shadowBlur = 0;
  if (quote.author) {
    context.font = authorWeight+' '+(fontSize * authorScale)+'px '+authorFamily;
    if (supportsTracking) context.letterSpacing = typography.authorTracking * fontSize * authorScale + 'px';
    context.globalAlpha = .76;
    const authorCenter = start + (lines.length - 1) * lineHeight + fontSize * (1 + authorScale) / 2 + authorGap();
    context.fillText(quote.author,540,authorCenter,840);
  }
  context.globalAlpha = 1;
  const mark = await loadImage('/assets/mark.svg');
  context.drawImage(mark,512,height - 146,56,56);
  if (supportsTracking) context.letterSpacing = '0px';
  context.font = '600 30px '+family;
  context.fillText(imageBrand,540,height - 65,920);
  return new Promise((resolve,reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Image export failed')),'image/jpeg',.9));
}
async function saveTimelineImage(theme, date, key, entries, briefing) {
  await document.fonts.ready;
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  const width = 720;
  const font = '400 27px system-ui, sans-serif';
  context.font = font;
  const measure = text => context.measureText(text).width;
  const rows = entries.map(entry => ({...entry, lines: linesFor(measure,entry.text,entry.heading ? 608 : 490)}));
  const goalLines = briefing.goal ? linesFor(measure,briefing.goal,562) : [];
  const goalHeight = goalLines.length ? 52 + goalLines.length * 36 : 0;
  const height = Math.max(850, 425 + goalHeight + rows.reduce((total,row) => total + row.lines.length * 39 + 18,0));
  const scale = Math.min(1, 12000 / height);
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
  context.scale(scale,scale);
  context.fillStyle = theme.color;
  context.fillRect(0,0,width,height);
  if (theme.image) {
    cover(context,await loadImage(theme.image),width,height);
    context.fillStyle = '#000a';
    context.fillRect(0,0,width,height);
  }
  context.fillStyle = theme.ink;
  context.font = '600 44px system-ui, sans-serif';
  context.fillText('좋은 아침',56,100);
  function panel(x, y, w, h) {
    context.fillStyle = theme.color;
    context.globalAlpha = .76;
    context.beginPath();
    context.roundRect(x,y,w,h,22);
    context.fill();
    context.globalAlpha = .34;
    context.strokeStyle = theme.ink;
    context.stroke();
    context.globalAlpha = 1;
    context.fillStyle = theme.ink;
  }

  panel(48,128,624,222);
  context.font = '600 25px system-ui, sans-serif';
  context.fillText(date,70,165,350);
  context.font = '400 20px system-ui, sans-serif';
  if (briefing.streak) context.fillText(briefing.streak + '일 연속 기록',70,195);
  if (briefing.weather) {
    const {label,condition,low,high} = briefing.weather;
    context.textAlign = 'right';
    context.fillText(`${label} · ${condition}`,648,165,170);
    context.fillText(`${low}° / ${high}°`,648,195);
    context.textAlign = 'left';
  }

  const graphTop = 213;
  const graphHeight = 69;
  const guideY = graphTop + briefing.guide * graphHeight;
  context.strokeStyle = theme.ink;
  context.globalAlpha = .4;
  context.setLineDash([4,5]);
  context.beginPath();
  context.moveTo(72,guideY);
  context.lineTo(648,guideY);
  context.stroke();
  context.setLineDash([]);
  context.globalAlpha = 1;
  context.textAlign = 'center';
  context.font = '400 18px system-ui, sans-serif';
  for (const [index, point] of briefing.points.entries()) {
    const x = 108 + index * 84;
    if (point.position !== null) {
      context.beginPath();
      context.arc(x,graphTop + point.position * graphHeight,4,0,Math.PI * 2);
      context.fill();
    }
    context.fillText(point.label,x,306);
    context.fillText(point.time || '—',x,330);
  }
  context.textAlign = 'left';

  let y = 376;
  if (goalLines.length) {
    panel(48,y,624,goalHeight);
    context.font = '600 20px system-ui, sans-serif';
    context.fillText('나의 목표',70,y+30);
    context.font = font;
    for (const [index,line] of goalLines.entries()) context.fillText(line,70,y+63+index*36);
    y += goalHeight + 18;
  }
  context.font = font;
  y += 34;
  for (const row of rows) {
    if (row.heading) {
      context.font = '600 28px system-ui, sans-serif';
      for (const line of row.lines) {
        context.fillText(line,56,y);
        y += 39;
      }
      context.font = font;
      y += 18;
      continue;
    }
    context.globalAlpha = .8;
    context.fillText(row.time,56,y,110);
    context.globalAlpha = 1;
    for (const line of row.lines) {
      context.fillText(line,175,y);
      y += 39;
    }
    y += 18;
  }
  if (!rows.length) context.fillText('아직 오늘의 기록이 없어요.',56,y);
  const blob = await new Promise((resolve,reject) => canvas.toBlob(
    result => result ? resolve(result) : reject(new Error('Image export failed')),'image/jpeg',.84));
  const bridge = window.webkit?.messageHandlers?.haruSave;
  if (bridge || /HaruAndroid\b/.test(navigator.userAgent)) {
    const payload = await new Promise((resolve,reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1]);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
    if (payload.length > 1_900_000) throw new Error('Image export too large');
    if (bridge) bridge.postMessage(payload);
    else location.href = 'haru-image://save#' + payload;
    return;
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = '좋은 아침-' + key + '.jpg';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href),1000);
}

function action(label,handler) {
  const button = document.createElement('button');
  button.textContent = label;
  button.type = 'button';
  button.className = 'dialog-secondary';
  button.onclick = handler;
  return button;
}
export function initCardTools(currentQuote,onThemeChange) {
  const card = document.querySelector('.immersive');
  const dialog = document.querySelector('#reader-options');
  const title = document.querySelector('#reader-options-title');
  const body = document.querySelector('#reader-options-body');
  const status = document.querySelector('#reader-options-status');
  let presentation = 0;
  let previewUrl;
  function clearPreview() {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = null;
  }
  dialog.addEventListener('close',() => {
    if (!dialog.open) clearPreview();
  });
  const slots = Array.from({length:4}, (_,i) => {
    const id = 'photo-' + (i+1);
    const saved = fromStorage(photoKey + '.' + id) || (i === 0 ? fromStorage(photoKey) : null);
    return {id, pack:true, label:'내 사진 ' + (i+1), color:'#253b37', ink:'#fffaf0',
      image:saved?.startsWith('data:image/jpeg;base64,') ? saved : null};
  });
  const iosStore = window.webkit?.messageHandlers?.haruThemePack;
  const androidStore = /\bHaruThemePack\b/.test(navigator.userAgent);
  const hasStore = Boolean(iosStore || androidStore);
  const firstLaunch = Number(fromStorage(trialKey)) || Date.now();
  const trialEnds = firstLaunch + trialLength;
  if (hasStore) {
    try { localStorage.setItem(trialKey, String(firstLaunch)); } catch {}
  }
  let owned = null;
  let price = '';
  let storeBusy = false;
  let updateThemePicker;
  let updateImageQuota;
  let updateImageFormat;
  function trialDaysLeft() {
    return hasStore ? Math.max(0, Math.ceil((trialEnds - Date.now()) / dayMs)) : 0;
  }
  function trialActive() {
    return trialDaysLeft() > 0;
  }
  function isTrialTheme(option) {
    return (option.id === 'photo-1' || (option.pack && themes.includes(option))) && trialActive();
  }
  function scheduleTrialUpdate() {
    const remaining = trialEnds - Date.now();
    if (remaining <= 0) return;
    const nextUpdate = remaining % dayMs || dayMs;
    setTimeout(() => {
      reconcileTheme();
      scheduleTrialUpdate();
    }, nextUpdate);
  }
  function canUse(option) {
    return !hasStore || !option.pack || owned === true || isTrialTheme(option);
  }
  function sendStoreAction(action) {
    if (iosStore) iosStore.postMessage(action);
    else if (androidStore) {
      if (action === 'refresh') fetch('/.well-known/haru-theme-pack', {cache:'no-store'}).catch(() => {});
      else window.location.href = 'haru-store://theme-pack/' + action;
    }
  }

  const selected = fromStorage(preferenceKey);
  // Keep a formerly selected fifth photo visible while leaving four editable slots.
  const retired = selected === 'photo-5' ? fromStorage(photoKey + '.photo-5') : null;
  const retained = retired?.startsWith('data:image/jpeg;base64,')
    ? {...slots[0],id:'photo-5',image:retired} : null;
  let preferred = [...themes,...slots.filter(slot => slot.image),...(retained ? [retained] : [])]
    .find(option => option.id === (selected === 'photo' ? 'photo-1' : selected)) || themes.find(t => t.id === 'sea');
  let theme;
  function apply(next, remember = true) {
    if (remember) {
      preferred = next;
      try { localStorage.setItem(preferenceKey,next.id); } catch {}
    }
    theme = next;
    onThemeChange(theme.id);
    card.style.setProperty('--card-color',theme.color);
    card.style.setProperty('--card-ink',theme.ink);
    card.style.setProperty('--card-photo',theme.image ? 'linear-gradient(#0009,#0009), url("'+theme.image+'")' : 'none');
    card.classList.toggle('has-photo',!!theme.image);
    const root = document.documentElement.style;
    root.setProperty('--discussion-wallpaper',card.style.getPropertyValue('--card-photo'));
    root.setProperty('--discussion-wallpaper-color',theme.color);
    const main = document.querySelector('#main');
    for (const key of ['--card-color','--card-ink','--card-photo']) {
      const value = card.style.getPropertyValue(key);
      main.style.setProperty(key, value);
      document.querySelector('#community-dialog').style.setProperty(key, value);
    }
  }
  function reconcileTheme() {
    const fallback = themes.find(option => option.id === (trialActive() ? 'sea' : 'sage'));
    if (canUse(preferred)) {
      if (theme !== preferred) apply(preferred, false);
    } else if (owned !== null) {
      apply(fallback);
    } else if (theme !== fallback) {
      apply(fallback, false);
    }
    updateThemePicker?.();
  }
  function refreshThemeStore() {
    reconcileTheme();
    if (hasStore) sendStoreAction('refresh');
  }
  function show(label) {
    presentation++;
    updateImageQuota = undefined;
    updateImageFormat = undefined;
    clearPreview();
    title.textContent = label;
    dialog.classList.toggle('image-sharing',label === '이미지로 공유');
    body.replaceChildren();
    status.textContent = '';
    title.tabIndex = -1;
    dialog.showModal();
    dialog.scrollTop = 0;
    title.focus({preventScroll:true});
  }
  const packDialog = document.querySelector('#theme-pack-dialog');
  const testPassDays = /\bHaruClosedTestPass15\b/.test(navigator.userAgent) ? 15 :
    /\bHaruClosedTestPass\b/.test(navigator.userAgent) ? 30 : 0;
  if (testPassDays) {
    packDialog.querySelector('#theme-pack-title').textContent = `자연 배경 팩 · 테스트 ${testPassDays}일`;
    packDialog.querySelector('.dialog-hint').textContent = `비공개 테스트용 이용권이에요. 구매일부터 ${testPassDays}일 동안 이용할 수 있고 자동으로 갱신되지 않아요.`;
  }
  packDialog.addEventListener('close', () => {
    if (!packDialog.open && dialog.open && title.textContent === '배경') {
      title.focus({preventScroll:true});
    }
  });
  const packReason = document.querySelector('#theme-pack-reason');
  const packStatus = document.querySelector('#theme-pack-status');
  const purchase = document.querySelector('#theme-pack-purchase');
  const restore = document.querySelector('#theme-pack-restore');

  function updatePackControls() {
    purchase.textContent = owned === true ? '구매 완료' : price ? price + ' · 구매' : '구매';
    purchase.disabled = storeBusy || !price || owned === true;
    restore.hidden = owned === true;
    restore.disabled = storeBusy;
  }

  for (const [control, operation] of [[purchase,'purchase'],[restore,'restore']]) {
    control.onclick = () => {
      storeBusy = true;
      updatePackControls();
      packStatus.textContent = '스토어 응답을 기다리고 있어요.';
      sendStoreAction(operation);
    };
  }

  reconcileTheme();
  if (hasStore) {
    scheduleTrialUpdate();
    window.addEventListener('haru:theme-pack', event => {
      const result = event.detail;
      if (!result) return;
      if (result.owned === true || (result.owned === false && result.status !== 'working')) {
        owned = result.owned;
      }
      price = typeof result.price === 'string' ? result.price : '';
      storeBusy = result.status === 'working';
      reconcileTheme();
      updatePackControls();
      updateImageQuota?.();
      updateImageFormat?.();
      if (packDialog.open) {
        packStatus.textContent = {
          purchased: '이제 팩의 모든 기능을 사용할 수 있어요.',
          restored: '자연 배경 팩을 복원했어요.',
          missing: '복원할 구매가 없어요.',
          pending: '결제가 완료되면 유료 기능을 사용할 수 있어요.',
          working: '스토어 응답을 기다리고 있어요.',
          error: '스토어에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.',
        }[result.status] || (!price && owned !== true ? '스토어에서 가격을 확인할 수 없어요.' : '');
      }
    });
    window.addEventListener('haru:foreground', refreshThemeStore);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) reconcileTheme();
    });
    window.addEventListener('pageshow', reconcileTheme);
    sendStoreAction('refresh');
  }
  document.querySelector('#themes').onclick = () => {
    reconcileTheme();
    show('배경');
    const request = presentation;
    const tiles = [];
    const trialStatus = document.createElement('p');
    trialStatus.className = 'dialog-hint';
    trialStatus.setAttribute('role','status');
    const grid = document.createElement('div');
    grid.className = 'theme-grid';
    const picker = document.createElement('input');
    picker.type = 'file';
    picker.accept = 'image/*';
    picker.hidden = true;
    let pending;
    function pick(slot) {
      if (!canUse(slot)) {
        openPack('자연 배경 팩을 구매하면 내 사진을 사용할 수 있어요.');
        return;
      }
      pending = slot;
      picker.value = '';
      picker.click();
    }
    picker.onchange = async () => {
      const file = picker.files[0];
      const slot = pending;
      if (!file || !slot) return;
      const url = URL.createObjectURL(file);
      try {
        const image = await loadImage(url);
        const canvas = document.createElement('canvas');
        const scale = Math.min(1, 1000 / Math.max(image.width,image.height));
        canvas.width = Math.max(1,Math.round(image.width * scale));
        canvas.height = Math.max(1,Math.round(image.height * scale));
        canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
        const data = canvas.toDataURL('image/jpeg',.78);
        if (!dialog.open || request !== presentation || !canUse(slot)) return;
        localStorage.setItem(photoKey + '.' + slot.id,data);
        slot.image = data;
        apply(slot);
        dialog.close();
      } catch {
        if (request === presentation) status.textContent = '사진을 저장하지 못했어요. 다른 사진을 골라 주세요.';
      } finally { URL.revokeObjectURL(url); }
    };
    for (const option of [...themes,...slots]) {
      const tile = document.createElement('div');
      tile.className = 'theme-tile';
      const empty = !option.image && slots.includes(option);
      const button = action(option.label,() => {
        if (empty) pick(option);
        else if (canUse(option)) { apply(option); dialog.close(); }
        else openPack('자연 배경 팩을 구매하면 이 배경을 사용할 수 있어요.');
      });
      button.classList.add('theme-choice');
      button.style.setProperty('--swatch',empty ? '#edf0ea' : option.color);
      button.style.color = empty ? '#26362b' : option.ink;
      if (option.image) button.style.backgroundImage = 'linear-gradient(#0009,#0009),url("'+option.image+'")';
      const badge = document.createElement('span');
      badge.className = 'theme-pack-badge';
      badge.hidden = true;
      button.append(badge);
      tile.append(button);
      let replace;
      if (option.image && slots.includes(option)) {
        replace = action('',() => pick(option));
        replace.innerHTML = icon('refresh',16);
        replace.classList.add('theme-replace');
        replace.setAttribute('aria-label',option.label+' 교체');
        tile.append(replace);
      }
      tiles.push({option, button, badge, empty, replace});
      grid.append(tile);
    }
    body.append(trialStatus,grid,picker);
    const pack = action('자연 배경 팩 보기', () => openPack());
    pack.className = 'dialog-secondary theme-pack-entry';
    if (hasStore) body.append(pack);

    updateThemePicker = () => {
      if (!dialog.open || request !== presentation) return;
      const days = trialDaysLeft();
      trialStatus.hidden = owned === true || days === 0;
      trialStatus.textContent = trialStatus.hidden ? '' : `무료 체험 ${days}일 남았어요.`;
      for (const {option, button, badge, empty, replace} of tiles) {
        if (!empty) button.setAttribute('aria-pressed', String(option.id === theme.id));
        const locked = !canUse(option);
        const badgeText = locked ? '유료' : owned !== true && isTrialTheme(option) ? '7일 체험' : '';
        if (empty) button.setAttribute('aria-label',option.label + ' 추가' + (badgeText ? ' · ' + badgeText : ''));
        if (replace) replace.hidden = locked;
        badge.textContent = badgeText;
        badge.hidden = !badge.textContent;
      }
      pack.hidden = owned === true;
    };
    updateThemePicker();
    if (hasStore) sendStoreAction('refresh');
  };
  let customImageUses = 0;
  function imagesUsed() {
    return Math.max(customImageUses, Number(fromStorage(customImageUsageKey)) || 0);
  }
  function openPack(message) {
    if (!hasStore || owned === true) return false;
    packReason.textContent = message ?? '';
    packReason.hidden = !message;
    packStatus.textContent = price ? '' : '스토어에서 가격을 불러오고 있어요.';
    updatePackControls();
    if (!packDialog.open) {
      packDialog.showModal();
      packDialog.scrollTop = 0;
    }
    sendStoreAction('refresh');
    return true;
  }
  function openImagePack() {
    openPack('무료 이미지 만들기 10회를 모두 사용했어요. 자연 배경 팩으로 계속 만들 수 있어요.');
  }
  function editImage(draft) {
    if (hasStore && owned === false && imagesUsed() >= freeCustomImages) {
      openImagePack();
      return;
    }
    show('직접 이미지 만들기');
    const form = document.querySelector('#custom-image-form').content.firstElementChild.cloneNode(true);
    const {text,author} = form.elements;
    text.value = draft?.text ?? '';
    author.value = draft?.author ?? '';
    text.addEventListener('input',() => { status.textContent = ''; });
    form.addEventListener('submit',event => {
      event.preventDefault();
      if (hasStore && owned === null) return;
      const quote = {text:text.value.trim(),author:author.value.trim()};
      if (!quote.text || quote.text.split('\n').length > 10) {
        status.textContent = quote.text ? '문장을 10줄 이내로 적어 주세요.' : '문장을 입력해 주세요.';
        text.focus();
        return;
      }
      shareQuote(quote,() => editImage(quote));
    });
    body.append(form);
    if (hasStore) {
      const remaining = document.createElement('p');
      remaining.className = 'dialog-hint';
      remaining.setAttribute('role','status');
      const retry = action('구매 상태 다시 확인',() => sendStoreAction('refresh'));
      retry.className = 'dialog-link';
      const submit = form.querySelector('button[type="submit"]');
      form.prepend(remaining, retry);
      updateImageQuota = () => {
        if (!dialog.open || !form.isConnected) return;
        const pending = owned === null;
        remaining.hidden = owned === true;
        remaining.textContent = owned === true ? '' : pending ? '구매 상태를 확인하고 있어요.' :
          '무료 이미지 만들기 ' + Math.max(0,freeCustomImages - imagesUsed()) + '회 남았어요.';
        retry.hidden = !pending;
        submit.disabled = pending || (owned === false && imagesUsed() >= freeCustomImages);
        if (!pending && owned === false && imagesUsed() >= freeCustomImages && !packDialog.open) openImagePack();
      };
      updateImageQuota();
    }
  }

  async function shareQuote(quote,edit) {
    if (!quote) return;
    if (edit && hasStore && owned === false && imagesUsed() >= freeCustomImages) {
      openImagePack();
      return;
    }
    reconcileTheme();
    show('이미지로 공유');
    const request = presentation;
    const preferredFormat = () => owned === true && fromStorage(imageFormatKey) === 'portrait' ? 'portrait' : 'square';
    let format = preferredFormat();
    let selectedInDialog = false;
    const previewSlot = document.createElement('div');
    previewSlot.className = 'share-preview skeleton';
    previewSlot.setAttribute('aria-busy','true');
    const actions = document.createElement('div');
    actions.className = 'dialog-actions';
    body.append(previewSlot, actions);
    const themeAtOpen = theme;
    const shareInfoRequest = fetch('/api/share-info').then(response => response.json()).catch(() => ({}));
    let renderVersion = 0;
    let renderTimer;
    let counted = false;
    const sizeLabel = document.createElement('label');
    sizeLabel.className = 'custom-image-size';
    const caption = document.createElement('span');
    caption.textContent = '글자 크기';
    const size = document.createElement('input');
    size.type = 'range';
    size.min = '60';
    size.max = '100';
    size.step = '5';
    size.value = '100';
    size.setAttribute('aria-label','글자 크기');
    const value = document.createElement('span');
    value.textContent = '100%';
    sizeLabel.append(caption,size,value);
    const formats = document.createElement('div');
    formats.className = 'quote-image-formats';
    formats.setAttribute('role','group');
    formats.setAttribute('aria-label','이미지 비율');
    const square = action('정방형', () => selectFormat('square'));
    const portrait = action('세로 · 유료', () => {
      if (owned !== true) {
        openPack('자연 배경 팩으로 배경화면용 세로 이미지를 만들 수 있어요.');
        return;
      }
      selectFormat('portrait');
    });
    formats.append(square);
    if (hasStore) formats.append(portrait);
    previewSlot.after(formats,sizeLabel);

    function paintFormat() {
      square.setAttribute('aria-pressed',String(format === 'square'));
      portrait.setAttribute('aria-pressed',String(format === 'portrait'));
      portrait.textContent = owned === true ? '세로' : '세로 · 유료';
      previewSlot.style.setProperty('--quote-image-ratio',String(imageWidth / imageHeights[format]));
    }
    function selectFormat(next) {
      selectedInDialog = true;
      changeFormat(next);
    }
    function changeFormat(next) {
      if (next === format) return;
      format = next;
      paintFormat();
      previewSlot.replaceChildren();
      previewSlot.classList.add('skeleton');
      previewSlot.setAttribute('aria-busy','true');
      actions.replaceChildren();
      clearTimeout(renderTimer);
      void drawPreview(Number(size.value) / 100,++renderVersion);
    }
    updateImageFormat = () => {
      if (!dialog.open || request !== presentation) return;
      changeFormat(owned === true && selectedInDialog ? format : preferredFormat());
      paintFormat();
    };
    paintFormat();
    size.addEventListener('input', () => {
      value.textContent = size.value + '%';
      size.setAttribute('aria-valuetext',value.textContent);
      previewSlot.setAttribute('aria-busy','true');
      actions.replaceChildren();
      const version = ++renderVersion;
      clearTimeout(renderTimer);
      renderTimer = setTimeout(() => drawPreview(Number(size.value) / 100,version),100);
    });
    if (edit) {
      const change = action('문장 수정',edit);
      change.className = 'dialog-link custom-image-edit';
      body.append(change);
    }

    async function drawPreview(scale,version) {
      const active = () => dialog.open && request === presentation && version === renderVersion;
      if (!active()) return;
      status.textContent = '';
      const renderedFormat = format;
      const canExport = () => active() && (renderedFormat === 'square' || owned === true);
      let url;
      try {
        const [blob, shareInfo] = await Promise.all([renderCard(quote,themeAtOpen,scale,renderedFormat),shareInfoRequest]);
        if (!active()) return;
        const shareText = shareInfo.download ? appName + '\n' + shareInfo.download : appName;
        const file = new File([blob],'누군가의 문장.jpg',{type:'image/jpeg'});
        url = URL.createObjectURL(blob);
        const preview = new Image();
        preview.src = url;
        preview.alt = quote.text;
        preview.className = 'share-preview-image';
        await preview.decode();
        if (!canExport()) return;
        if (owned === true) {
          try { localStorage.setItem(imageFormatKey,renderedFormat); } catch {}
        }
        if (!counted && edit && hasStore && owned === false) {
          if (imagesUsed() >= freeCustomImages) {
            openImagePack();
            return;
          }
          customImageUses = imagesUsed() + 1;
          try { localStorage.setItem(customImageUsageKey,String(customImageUses)); } catch {}
        }
        counted = true;
        clearPreview();
        previewUrl = url;
        previewSlot.classList.remove('skeleton');
        previewSlot.removeAttribute('aria-busy');
        previewSlot.replaceChildren(preview);
        const save = document.createElement('a');
        save.href = url;
        save.download = file.name;
        save.className = 'round share-action';
        save.setAttribute('aria-label','사진으로 저장');
        save.innerHTML = icon('download');
        const nativeShare = (operation) => {
          if (!canExport()) return;
          const reader = new FileReader();
          reader.onload = () => {
            if (!canExport()) return;
            const payload = String(reader.result).split(',')[1];
            if (window.webkit?.messageHandlers?.haruShare) {
              const channel = operation === 'save' ? 'haruSave' : 'haruShare';
              if (operation === 'share' && window.webkit.messageHandlers.haruShareCard) {
                window.webkit.messageHandlers.haruShareCard.postMessage({payload,text:shareText});
              } else {
                window.webkit.messageHandlers[channel]?.postMessage(payload);
              }
            } else {
              location.href = 'haru-image://' + operation + '?text=' + encodeURIComponent(shareText) + '#' + payload;
            }
          };
          reader.readAsDataURL(blob);
        };
        function iconAction(label, name, handler) {
          const control = action(label,handler);
          control.className = 'round share-action';
          control.setAttribute('aria-label',label);
          control.innerHTML = icon(name);
          return control;
        }
        if (window.webkit?.messageHandlers?.haruShare || /HaruAndroid\b/.test(navigator.userAgent)) {
          actions.append(iconAction('공유','share',() => nativeShare('share')));
          if (window.webkit?.messageHandlers?.haruSave || /HaruAndroid\b/.test(navigator.userAgent)) {
            actions.append(iconAction('사진으로 저장','download',() => nativeShare('save')));
          }
        } else {
          if (navigator.canShare?.({files:[file],text:shareText})) actions.append(iconAction('공유','share',async () => {
            try { await navigator.share({files:[file],text:shareText}); }
            catch (error) { if (error.name !== 'AbortError') status.textContent = '공유하지 못했어요. 사진으로 저장을 이용해 주세요.'; }
          }));
          else actions.append(iconAction(shareInfo.download ? '링크 복사' : '앱 이름 복사','share',async () => {
            try { await navigator.clipboard.writeText(shareText); status.textContent = shareInfo.download ? '공유 링크를 복사했어요.' : '앱 이름을 복사했어요.'; }
            catch { status.textContent = shareText; }
          }));
          actions.append(save);
        }
      } catch {
        if (!active()) return;
        previewSlot.classList.remove('skeleton');
        previewSlot.removeAttribute('aria-busy');
        status.textContent = '이미지를 만들지 못했어요.';
      } finally {
        if (url && url !== previewUrl) URL.revokeObjectURL(url);
      }
    }
    await drawPreview(1,++renderVersion);
  }
  document.querySelector('#make-quote-image').onclick = () => editImage();
  document.querySelector('#share-quote').onclick = () => shareQuote(currentQuote());
  shareQuote.openPack = openPack;
  shareQuote.saveTimeline = (...args) => {
    reconcileTheme();
    return saveTimelineImage(theme,...args);
  };
  return shareQuote;
}
