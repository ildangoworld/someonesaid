import { icon } from './icons.js';

const themes = [
  {id:'paper',label:'종이',color:'#f4f0e8',ink:'#292b28'},
  {id:'sage',label:'연녹색',color:'#dce5d9',ink:'#26362b'},
  {id:'night',label:'밤',color:'#253b37',ink:'#fffaf0'},
  {id:'morning',label:'아침 산',color:'#253b37',ink:'#fffaf0',image:'/assets/morning.webp'},
  {id:'dusk',label:'저녁 숲',color:'#253b37',ink:'#fffaf0',image:'/assets/dusk.webp'},
];
const preferenceKey = 'haru.theme.v1';
const photoKey = 'haru.theme.photo.v1';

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
function linesFor(context,text,width) {
  const lines = [];
  let line = '';
  for (const word of text.trim().split(/\s+/)) {
    if (line && context.measureText(line+' '+word).width > width) {
      lines.push(line);
      line = '';
    }
    if (line) line += ' ';
    for (const letter of word) {
      if (line && context.measureText(line+letter).width > width) {
        lines.push(line);
        line = '';
      }
      line += letter;
    }
  }
  if (line) lines.push(line);
  return lines;
}
async function renderCard(quote,theme) {
  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = 1350;
  const context = canvas.getContext('2d');
  context.fillStyle = theme.color;
  context.fillRect(0,0,1080,1350);
  if (theme.image) {
    cover(context,await loadImage(theme.image),1080,1350);
    context.fillStyle = '#0009';
    context.fillRect(0,0,1080,1350);
  }
  await document.fonts.ready;
  context.fillStyle = theme.ink;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  const family = getComputedStyle(document.documentElement).getPropertyValue('--reading-font');
  context.font = '500 68px '+family;
  const lines = linesFor(context,quote.text,840);
  const start = 640-(lines.length-1)*51;
  lines.forEach((line,i) => context.fillText(line,540,start+i*102));
  context.font = '500 29px system-ui, sans-serif';
  context.fillText(quote.author,540,start+lines.length*102+10,840);
  return new Promise((resolve,reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Image export failed')),'image/jpeg',.9));
}
function action(label,handler) {
  const button = document.createElement('button');
  button.textContent = label;
  button.type = 'button';
  button.className = 'dialog-secondary';
  button.onclick = handler;
  return button;
}
export function initCardTools(currentQuote) {
  const card = document.querySelector('.immersive');
  const dialog = document.querySelector('#reader-options');
  const title = document.querySelector('#reader-options-title');
  const body = document.querySelector('#reader-options-body');
  const status = document.querySelector('#reader-options-status');
  let presentation = 0;
  const slots = Array.from({length:5}, (_,i) => {
    const id = 'photo-' + (i+1);
    const saved = fromStorage(photoKey + '.' + id) || (i === 0 ? fromStorage(photoKey) : null);
    return {id, label:'내 사진 ' + (i+1), color:'#253b37', ink:'#fffaf0',
      image:saved?.startsWith('data:image/jpeg;base64,') ? saved : null};
  });
  const selected = fromStorage(preferenceKey);
  let theme = [...themes,...slots.filter(slot => slot.image)]
    .find(option => option.id === (selected === 'photo' ? 'photo-1' : selected)) || themes.find(t => t.id === 'dusk');
  function apply(next) {
    theme = next;
    card.style.setProperty('--card-color',theme.color);
    card.style.setProperty('--card-ink',theme.ink);
    card.style.setProperty('--card-photo',theme.image ? 'linear-gradient(#0009,#0009), url("'+theme.image+'")' : 'none');
    card.classList.toggle('has-photo',!!theme.image);
    try { localStorage.setItem(preferenceKey,theme.id); } catch {}
  }
  function show(label) {
    presentation++;
    title.textContent = label;
    body.replaceChildren();
    status.textContent = '';
    title.tabIndex = -1;
    dialog.showModal();
    title.focus({preventScroll:true});
  }
  apply(theme);
  document.querySelector('#themes').onclick = () => {
    show('배경');
    const request = presentation;
    const grid = document.createElement('div');
    grid.className = 'theme-grid';
    const picker = document.createElement('input');
    picker.type = 'file';
    picker.accept = 'image/*';
    picker.hidden = true;
    let pending;
    function pick(slot) {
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
        canvas.width = 720;
        canvas.height = 900;
        cover(canvas.getContext('2d'),image,720,900);
        const data = canvas.toDataURL('image/jpeg',.78);
        if (!dialog.open || request !== presentation) return;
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
        else { apply(option); dialog.close(); }
      });
      button.classList.add('theme-choice');
      button.style.setProperty('--swatch',empty ? '#edf0ea' : option.color);
      button.style.color = empty ? '#26362b' : option.ink;
      if (option.image) button.style.backgroundImage = 'linear-gradient(#0009,#0009),url("'+option.image+'")';
      if (empty) button.setAttribute('aria-label',option.label+' 추가');
      else button.setAttribute('aria-pressed',String(option.id === theme.id));
      tile.append(button);
      if (option.image && slots.includes(option)) {
        const replace = action('교체',() => pick(option));
        replace.classList.add('theme-replace');
        replace.setAttribute('aria-label',option.label+' 교체');
        tile.append(replace);
      }
      grid.append(tile);
    }
    body.append(grid,picker);
  };
  async function shareQuote(quote) {
    if (!quote) return;
    show('이미지로 공유');
    const request = presentation;
    status.textContent = '이미지를 만드는 중이에요.';
    try {
      const blob = await renderCard(quote,theme);
      if (!dialog.open || request !== presentation) return;
      const file = new File([blob],'하루한문장.jpg',{type:'image/jpeg'});
      const url = URL.createObjectURL(blob);
      dialog.addEventListener('close',() => URL.revokeObjectURL(url),{once:true});
      const preview = new Image();
      preview.src = url;
      preview.alt = quote.text;
      preview.className = 'share-preview';
      body.append(preview);
      const actions = document.createElement('div');
      actions.className = 'dialog-actions';
      const save = document.createElement('a');
      save.href = url;
      save.download = file.name;
      save.className = 'round share-action';
      save.setAttribute('aria-label','사진으로 저장');
      save.innerHTML = icon('download');
      const nativeShare = (operation) => {
        const reader = new FileReader();
        reader.onload = () => {
          const payload = String(reader.result).split(',')[1];
          if (window.webkit?.messageHandlers?.haruShare) {
            const channel = operation === 'save' ? 'haruSave' : 'haruShare';
            window.webkit.messageHandlers[channel]?.postMessage(payload);
          } else {
            location.href = 'haru-image://' + operation + '#' + payload;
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
        if (navigator.canShare?.({files:[file]})) actions.append(iconAction('공유','share',async () => {
          try { await navigator.share({files:[file]}); }
          catch (error) { if (error.name !== 'AbortError') status.textContent = '공유하지 못했어요. 사진으로 저장을 이용해 주세요.'; }
        }));
        actions.append(save);
      }
      body.append(actions);
      status.textContent = '';
    } catch { status.textContent = '이미지를 만들지 못했어요.'; }
  }
  document.querySelector('#share-quote').onclick = () => shareQuote(currentQuote());
  return shareQuote;
}
