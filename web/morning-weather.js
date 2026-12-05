const locationKey = 'haru.morning.weather-location.v1';

export function initMorningWeather(host) {
  host.innerHTML = `
    <button type="button" class="morning-weather-button" aria-label="오늘 날씨 지역 설정">날씨</button>
    <dialog class="morning-weather-dialog" aria-label="날씨 지역 설정">
      <div class="morning-card">
        <h2>오늘 날씨</h2>
        <button type="button" class="morning-secondary" data-locate>현재 위치 사용</button>
        <form class="morning-add"><input name="city" aria-label="도시 이름" placeholder="도시 이름" required maxlength="80"><button class="morning-secondary">검색</button></form>
        <div data-results></div>
        <p class="morning-note" role="status"></p>
        <div class="dialog-actions"><a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a><button type="button" class="dialog-link" data-close>닫기</button></div>
      </div>
    </dialog>`;
  const control = host.querySelector('button');
  const dialog = host.querySelector('dialog');
  const status = dialog.querySelector('[role="status"]');
  const results = dialog.querySelector('[data-results]');
  let place;
  let fetchedAt = 0;
  let version = 0;
  let locationRequest = 0;
  try { place = JSON.parse(localStorage.getItem(locationKey)); } catch {}
  const valid = point => Number.isFinite(point?.latitude) && Math.abs(point.latitude) <= 90 &&
    Number.isFinite(point?.longitude) && Math.abs(point.longitude) <= 180;
  function condition(code) {
    if (code === 0) return '맑음';
    if (code <= 2) return '구름 조금';
    if (code === 3) return '흐림';
    if (code <= 48) return '안개';
    if ([71,73,75,77,85,86].includes(code)) return '눈';
    if (code >= 95) return '뇌우';
    return '비';
  }
  async function refresh() {
    if (!valid(place) || Date.now() - fetchedAt < 20 * 60_000) return;
    const current = ++version;
    fetchedAt = Date.now();
    const query = new URLSearchParams({
      latitude: place.latitude, longitude: place.longitude, timezone: 'auto',
      current: 'weather_code', daily: 'temperature_2m_min,temperature_2m_max', forecast_days: '1',
    });
    try {
      const response = await fetch('https://api.open-meteo.com/v1/forecast?' + query);
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (current !== version) return;
      const low = data.daily?.temperature_2m_min?.[0];
      const high = data.daily?.temperature_2m_max?.[0];
      const code = data.current?.weather_code;
      if (![low, high, code].every(Number.isFinite)) throw new Error();
      const degrees = `${Math.round(low)}° / ${Math.round(high)}°`;
      const name = document.createElement('span');
      name.textContent = place.label ? place.label + ' · ' + condition(code) : condition(code);
      const range = document.createElement('strong');
      range.textContent = degrees;
      control.replaceChildren(name, range);
      control.setAttribute('aria-label', `오늘 날씨 ${name.textContent}, 최저 ${Math.round(low)}도, 최고 ${Math.round(high)}도. 지역 설정`);
    } catch {
      if (current === version) {
        control.textContent = '날씨 다시 보기';
        control.setAttribute('aria-label', '오늘 날씨 다시 보기 및 지역 설정');
        status.textContent = '날씨를 불러오지 못했어요.';
      }
    }
  }
  function select(point) {
    if (!valid(point)) return;
    place = point;
    try { localStorage.setItem(locationKey, JSON.stringify(place)); } catch {}
    fetchedAt = 0;
    refresh();
    if (dialog.open) dialog.close();
  }
  control.onclick = () => {
    dialog.showModal();
    if (control.textContent === '날씨 다시 보기') { fetchedAt = 0; refresh(); }
  };
  dialog.querySelector('[data-close]').onclick = () => dialog.close();
  dialog.addEventListener('close', () => { locationRequest++; });
  dialog.querySelector('[data-locate]').onclick = () => {
    const request = ++locationRequest;
    const unavailable = () => {
      if (request === locationRequest) status.textContent = '현재 위치를 확인할 수 없어요. 도시 이름으로 검색해 주세요.';
    };
    if (!navigator.geolocation) return unavailable();
    status.textContent = '위치를 확인하고 있어요.';
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      if (request !== locationRequest) return;
      select({ latitude: +coords.latitude.toFixed(2), longitude: +coords.longitude.toFixed(2), label: '현재 지역' });
    }, unavailable, { timeout: 8000, maximumAge: 300000 });
  };
  dialog.querySelector('form').onsubmit = async event => {
    event.preventDefault();
    const city = event.currentTarget.elements.city.value.trim();
    if (!city) return;
    const request = ++locationRequest;
    status.textContent = '도시를 찾고 있어요.';
    results.replaceChildren();
    try {
      const response = await fetch('https://geocoding-api.open-meteo.com/v1/search?' + new URLSearchParams({name:city,count:'5',language:'ko'}));
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (request !== locationRequest) return;
      for (const option of (data.results ?? []).filter(valid)) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'morning-secondary';
        button.textContent = [...new Set([option.name, option.admin1, option.country].filter(Boolean))].join(' · ');
        button.onclick = () => select({latitude:option.latitude, longitude:option.longitude, label:option.name});
        results.append(button);
      }
      status.textContent = results.childElementCount ? '' : '도시를 찾지 못했어요.';
    } catch {
      if (request === locationRequest) status.textContent = '검색을 완료하지 못했어요. 다시 시도해 주세요.';
    }
  };
  return { refresh };
}
