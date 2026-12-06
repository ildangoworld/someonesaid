const locationKey = 'haru.morning.weather-city.v2';
const cities = {
  seoul:'서울', busan:'부산', daegu:'대구', incheon:'인천', gwangju:'광주',
  daejeon:'대전', ulsan:'울산', sejong:'세종', suwon:'수원', chuncheon:'춘천',
  gangneung:'강릉', cheongju:'청주', jeonju:'전주', mokpo:'목포',
  pohang:'포항', changwon:'창원', jeju:'제주',
};

async function fetchForecast(url, timeout) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(url, { signal:controller.signal });
    if (!response.ok) throw new Error();
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

function condition(code) {
  if (code === 0) return '맑음';
  if (code <= 2) return '구름 조금';
  if (code === 3) return '흐림';
  if (code <= 48) return '안개';
  if ([71,73,75,77,85,86].includes(code)) return '눈';
  if (code >= 95) return '뇌우';
  return '비';
}

export function initMorningWeather(host, onForecast = () => {}) {
  let city = 'seoul';
  try {
    const stored = localStorage.getItem(locationKey);
    const previous = JSON.parse(localStorage.getItem('haru.morning.weather-location.v1'));
    const previousCity = Object.keys(cities).find(key => cities[key] === previous?.label);
    city = Object.hasOwn(cities,stored) ? stored : previousCity ?? city;
  } catch {}
  host.innerHTML = `
    <button type="button" class="morning-weather-button" aria-label="오늘 날씨 지역 설정"></button>
    <dialog class="morning-weather-dialog centered-account-dialog" aria-label="날씨 지역 설정">
      <form class="morning-card">
        <h2>오늘 날씨</h2>
        <div class="morning-weather-field">
          <span>지역</span>
          <details class="morning-weather-select">
            <summary aria-label="지역 선택"></summary>
            <div class="morning-weather-cities">
              ${Object.entries(cities).map(([key,label]) => `<button type="button" data-city="${key}">${label}</button>`).join('')}
            </div>
          </details>
        </div>
        <div class="dialog-actions morning-weather-actions"><button type="button" class="dialog-link" data-cancel autofocus>취소</button><button class="dialog-link" type="submit">저장</button></div>
        <p class="morning-note morning-weather-source">날씨 데이터 <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a> · <a href="https://wttr.in/:help" target="_blank" rel="noopener">wttr.in</a></p>
      </form>
    </dialog>`;
  const control = host.querySelector('button');
  const dialog = host.querySelector('dialog');
  const form = dialog.querySelector('form');
  const picker = form.querySelector('details');
  const region = picker.querySelector('summary');
  let selected = city;
  function chooseRegion(value) {
    selected = value;
    region.textContent = cities[value];
    region.setAttribute('aria-label', '지역 선택 · ' + cities[value]);
    picker.open = false;
  }
  picker.addEventListener('click', event => {
    const option = event.target.closest('button[data-city]');
    if (!option) return;
    chooseRegion(option.dataset.city);
    region.focus({preventScroll:true});
  });
  let refreshedAt = 0;
  let refreshedDay;
  let version = 0;
  let lastWeather;
  control.textContent = cities[city] + ' 날씨';

  async function refresh() {
    const today = new Date().toDateString();
    if (refreshedDay === today && Date.now() - refreshedAt < 20 * 60_000) return;
    refreshedDay = today;
    const current = ++version;
    refreshedAt = Date.now();
    try {
      const selected = city;
      let forecast;
      try {
        forecast = await fetchForecast('/api/weather?' + new URLSearchParams({city:selected}), 8500);
      } catch {
        const response = await fetch('/korea-weather.json');
        const coords = (await response.json())[selected];
        if (!coords) throw new Error();
        const query = new URLSearchParams({
          latitude: coords[0], longitude: coords[1], timezone:'Asia/Seoul', forecast_days:'1',
          current:'weather_code', daily:'temperature_2m_min,temperature_2m_max',
        });
        const data = await fetchForecast('https://api.open-meteo.com/v1/forecast?' + query, 6000);
        forecast = {low:data.daily?.temperature_2m_min?.[0],high:data.daily?.temperature_2m_max?.[0],code:data.current?.weather_code};
      }
      const { low, high, code } = forecast;
      if (current !== version || ![low, high, code].every(Number.isFinite)) return;
      lastWeather = { city, low, high, code };
      onForecast({ label: cities[city], condition: condition(code), low: Math.round(low), high: Math.round(high) });
      const name = document.createElement('span');
      name.textContent = cities[city] + ' · ' + condition(code);
      const range = document.createElement('strong');
      range.textContent = `${Math.round(low)}° / ${Math.round(high)}°`;
      control.replaceChildren(name, range);
      control.setAttribute('aria-label', `오늘 날씨 ${name.textContent}, 최저 ${Math.round(low)}도, 최고 ${Math.round(high)}도. 지역 설정`);
    } catch {
      if (current !== version) return;
      refreshedAt = 0;
      if (lastWeather?.city !== city) {
        control.textContent = cities[city] + ' 날씨 다시 보기';
        control.setAttribute('aria-label', '날씨 다시 보기 및 지역 설정');
      }
    }
  }
  control.onclick = () => {
    chooseRegion(city);
    dialog.showModal();
  };
  dialog.querySelector('[data-cancel]').onclick = () => dialog.close();
  dialog.addEventListener('click', event => {
    if (event.target === dialog) dialog.close();
  });
  form.onsubmit = event => {
    event.preventDefault();
    city = selected;
    try { localStorage.setItem(locationKey,city); } catch {}
    control.textContent = cities[city] + ' 날씨 불러오는 중';
    control.setAttribute('aria-label', '오늘 날씨 지역 설정');
    refreshedAt = 0;
    lastWeather = null;
    onForecast(null);
    refresh();
    dialog.close();
  };
  return { refresh };
}
