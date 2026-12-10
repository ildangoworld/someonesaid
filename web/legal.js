import { icon } from './icons.js?v=inline-tools-1';

const back = document.querySelector('#legal-back');
const embedded = window.parent !== window;
document.documentElement.toggleAttribute('data-legal-embedded', embedded);
back.innerHTML = icon('arrow-left');
const previousPage = history.length > 1 && !!document.referrer;
back.hidden = !embedded && !previousPage;
back.addEventListener('click', () => {
  if (embedded) window.parent.postMessage('haru:close-legal',location.origin);
  else history.back();
});
