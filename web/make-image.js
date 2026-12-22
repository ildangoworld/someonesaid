import { renderCard, themes } from './card-tools.js?v=quote-image-formats-1';

const form = document.querySelector('#image-form');
const {text, author, theme, size} = form.elements;
const preview = document.querySelector('#image-preview');
const save = document.querySelector('#image-download');
const status = document.querySelector('#image-status');
for (const option of themes) {
  theme.add(new Option(option.label, option.id, false, option.id === 'sea'));
}
size.addEventListener('input', () => { form.querySelector('output').value = size.value + '%'; });

let imageURL;
let renderVersion = 0;
form.addEventListener('submit', async event => {
  event.preventDefault();
  const quote = {text: text.value.trim(), author: author.value.trim()};
  if (!quote.text || quote.text.split('\n').length > 10) {
    status.textContent = quote.text ? '문장을 10줄 이내로 적어 주세요.' : '문장을 입력해 주세요.';
    text.focus();
    return;
  }
  const version = ++renderVersion;
  status.textContent = '이미지를 만들고 있어요.';
  save.hidden = true;
  try {
    const blob = await renderCard(quote, themes.find(item => item.id === theme.value), Number(size.value) / 100);
    if (version !== renderVersion) return;
    if (imageURL) URL.revokeObjectURL(imageURL);
    imageURL = URL.createObjectURL(blob);
    preview.src = imageURL;
    save.href = imageURL;
    preview.hidden = save.hidden = false;
    status.textContent = '';
  } catch {
    if (version === renderVersion) status.textContent = '이미지를 만들지 못했어요. 다시 시도해 주세요.';
  }
});
