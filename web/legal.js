const back = document.querySelector('#legal-back');
const embedded = window.parent !== window;
const previousPage = history.length > 1 && !!document.referrer;
back.hidden = !embedded && !previousPage;
back.addEventListener('click', () => {
  if (embedded) window.parent.postMessage('haru:close-legal',location.origin);
  else history.back();
});
