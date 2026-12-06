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

export function initMorningWeather(host) {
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
        <label for="morning-weather-city">지역</label>
        <select id="morning-weather-city" name="city">
          ${Object.entries(cities).map(([key,label]) => `<option value="${key}">${label}</option>`).join('')}
        </select>
        <div class="dialog-actions morning-weather-actions"><button class="dialog-primary">저장</button></div>
        <p class="morning-note morning-weather-source">날씨 데이터 <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a> · <a href="https://wttr.in/:help" target="_blank" rel="noopener">wttr.in</a></p>
      </form>
    </dialog>`;
  const control = host.querySelector('button');
  const dialog = host.querySelector('dialog');
  const form = dialog.querySelector('form');
  let refreshedAt = 0;
  let version = 0;
  let lastWeather;
  control.textContent = cities[city] + ' 날씨';

  async function refresh() {
    if (Date.now() - refreshedAt < 20 * 60_000) return;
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
    form.elements.city.value = city;
    dialog.showModal();
  };
  dialog.addEventListener('click', event => {
    if (event.target === dialog) dialog.close();
  });
  form.onsubmit = event => {
    event.preventDefault();
    const selected = form.elements.city.value;
    if (!Object.hasOwn(cities,selected)) return;
    city = selected;
    try { localStorage.setItem(locationKey,city); } catch {}
    control.textContent = cities[city] + ' 날씨 불러오는 중';
    control.setAttribute('aria-label', '오늘 날씨 지역 설정');
    refreshedAt = 0;
    lastWeather = null;
    refresh();
    dialog.close();
  };
  return { refresh };
}
