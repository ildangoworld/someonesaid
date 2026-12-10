const form = document.querySelector('#delete-account-form');
const status = document.querySelector('#delete-account-status');
const submit = form.querySelector('button');
submit.disabled = false;
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (submit.disabled) return;
  submit.disabled = true;
  status.textContent = '계정을 확인하고 있어요.';
  const data = new FormData(form);
  try {
    const response = await fetch('/api/delete-account', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({loginId:data.get('loginId'), password:data.get('password')}),
    });
    const result = await response.json().catch(() => null);
    if (!response.ok) throw new Error(result?.error || '계정을 삭제하지 못했어요.');
    form.reset();
    form.hidden = true;
    status.textContent = '계정이 삭제됐어요.';
  } catch (error) {
    status.textContent = error.message === 'Failed to fetch'
      ? '인터넷 연결을 확인하고 다시 시도해 주세요.' : error.message;
  } finally {
    form.elements.password.value = '';
    submit.disabled = false;
  }
});
