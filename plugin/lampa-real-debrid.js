(function () {
  'use strict';
  if (window.__lampaRealDebridLoaded) return;
  window.__lampaRealDebridLoaded = true;

  const VERSION = '0.2.0';
  const API = 'https://lampa-real-debrid.azizmukhamadiev.workers.dev/rest/1.0';
  const OAUTH = 'https://lampa-real-debrid.azizmukhamadiev.workers.dev/oauth/v2';
  const OPEN_SOURCE_CLIENT_ID = 'X245A4XAIBGVM';
  const KEY = 'lampa_real_debrid_credentials_v1';
  const VIDEO = /\.(mkv|mp4|m4v|avi|mov|wmv|ts|m2ts|webm)$/i;

  const getSaved = () => {
    try { return Lampa.Storage.get(KEY, null); }
    catch (_) { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (_) { return null; } }
  };
  const save = value => {
    try { Lampa.Storage.set(KEY, value); }
    catch (_) { localStorage.setItem(KEY, JSON.stringify(value)); }
  };
  const clear = () => {
    try { Lampa.Storage.set(KEY, null); } catch (_) { localStorage.removeItem(KEY); }
  };
  const notify = message => {
    if (Lampa.Noty && Lampa.Noty.show) Lampa.Noty.show(message);
    else window.alert(message);
  };
  async function responseData(response) {
    const raw = await response.text();
    let data = {};
    try { data = raw ? JSON.parse(raw) : {}; } catch (_) { data = { raw }; }
    if (!response.ok) {
      const error = new Error(data.error || data.message || ('HTTP ' + response.status));
      error.status = response.status;
      throw error;
    }
    return data;
  }
  async function oauthGet(path, params) {
    const url = new URL(OAUTH + path);
    Object.entries(params || {}).forEach(([key, value]) => url.searchParams.set(key, value));
    return responseData(await fetch(url));
  }
  async function postForm(url, values, token) {
    const body = new URLSearchParams();
    Object.entries(values || {}).forEach(([key, value]) => body.set(key, value));
    const headers = { 'Content-Type': 'application/x-www-form-urlencoded' };
    if (token) headers.Authorization = 'Bearer ' + token;
    return responseData(await fetch(url, { method: 'POST', headers, body }));
  }
  async function exchange(credentials, code) {
    return postForm(OAUTH + '/token', {
      client_id: credentials.client_id,
      client_secret: credentials.client_secret,
      code,
      grant_type: 'http://oauth.net/grant_type/device/1.0'
    });
  }
  async function authorize(setStatus) {
    setStatus('Запрашиваем код авторизации…');
    const device = await oauthGet('/device/code', {
      client_id: OPEN_SOURCE_CLIENT_ID,
      new_credentials: 'yes'
    });
    setStatus('Откройте ' + device.verification_url + ' и введите код ' + device.user_code);
    notify('Real-Debrid: ' + device.verification_url + ' — код ' + device.user_code);
    const expires = Date.now() + (Number(device.expires_in) || 1800) * 1000;
    const interval = Math.max(5, Number(device.interval) || 5) * 1000;
    let userCredentials;
    while (Date.now() < expires) {
      try {
        userCredentials = await oauthGet('/device/credentials', {
          client_id: OPEN_SOURCE_CLIENT_ID,
          code: device.device_code
        });
        break;
      } catch (error) {
        if (![400, 403, 404].includes(error.status)) throw error;
        await new Promise(resolve => setTimeout(resolve, interval));
      }
    }
    if (!userCredentials) throw new Error('Код авторизации истёк. Попробуйте ещё раз.');
    setStatus('Получаем токен…');
    const credentials = {
      client_id: userCredentials.client_id,
      client_secret: userCredentials.client_secret
    };
    const token = await exchange(credentials, device.device_code);
    Object.assign(credentials, {
      access_token: token.access_token,
      refresh_token: token.refresh_token,
      expires_at: Date.now() + (Number(token.expires_in) || 0) * 1000
    });
    save(credentials);
    return credentials;
  }
  async function getCredentials() {
    const credentials = getSaved();
    if (!credentials || !credentials.client_id || !credentials.client_secret || !credentials.refresh_token) {
      throw new Error('Сначала подключите Real-Debrid.');
    }
    if (credentials.access_token && Date.now() < (credentials.expires_at || 0) - 60000) return credentials;
    const token = await exchange(credentials, credentials.refresh_token);
    Object.assign(credentials, {
      access_token: token.access_token,
      refresh_token: token.refresh_token || credentials.refresh_token,
      expires_at: Date.now() + (Number(token.expires_in) || 0) * 1000
    });
    save(credentials);
    return credentials;
  }
  async function api(method, path, data) {
    const credentials = await getCredentials();
    let url = API + path;
    const options = { method, headers: { Authorization: 'Bearer ' + credentials.access_token } };
    if (method === 'GET' || method === 'DELETE') {
      if (data) url += '?' + new URLSearchParams(data).toString();
    } else {
      const body = new URLSearchParams();
      Object.entries(data || {}).forEach(([key, value]) => body.set(key, value));
      options.headers['Content-Type'] = 'application/x-www-form-urlencoded';
      options.body = body.toString();
    }
    try { return await responseData(await fetch(url, options)); }
    catch (error) {
      if (error.status === 401) clear();
      throw error;
    }
  }
  async function account() { return api('GET', '/user'); }
  async function addMagnet(magnet) {
    if (!/^magnet:\?/i.test(magnet)) throw new Error('Некорректная magnet-ссылка.');
    return api('POST', '/torrents/addMagnet', { magnet });
  }
  async function torrentInfo(id) { return api('GET', '/torrents/info/' + encodeURIComponent(id)); }
  async function selectVideoFiles(torrent) {
    const files = (torrent.files || []).filter(file => VIDEO.test(file.path || ''));
    if (!files.length) throw new Error('Видео-файлы не найдены.');
    await api('POST', '/torrents/selectFiles/' + encodeURIComponent(torrent.id), {
      files: files.map(file => file.id).join(',')
    });
    return torrentInfo(torrent.id);
  }
  async function playTorrent(torrent, setStatus) {
    let current = torrent;
    for (let i = 0; i < 120; i++) {
      setStatus('Статус: ' + current.status + ' · ' + (current.progress || 0) + '%');
      if (current.status === 'downloaded') break;
      if (['error', 'magnet_error', 'dead', 'virus'].includes(current.status)) {
        throw new Error('Real-Debrid: ' + current.status);
      }
      await new Promise(resolve => setTimeout(resolve, 5000));
      current = await torrentInfo(torrent.id);
    }
    if (current.status !== 'downloaded') throw new Error('Ожидание готовности файла завершилось.');
    if (!current.links || !current.links.length) throw new Error('Нет готовой ссылки Real-Debrid.');
    const unrestricted = await api('POST', '/unrestrict/link', { link: current.links[0] });
    if (!unrestricted.download) throw new Error('Real-Debrid не вернул ссылку для скачивания.');
    if (!Lampa.Player || typeof Lampa.Player.play !== 'function') {
      throw new Error('В этой сборке Lampa не найден совместимый Player API.');
    }
    Lampa.Player.play({
      url: unrestricted.download,
      title: unrestricted.filename || current.filename || 'Real-Debrid',
      quality: 'auto'
    });
  }

  function panel() {
    const html = $('<div class="rd-panel" style="padding:1.5em;color:#fff;max-width:850px;margin:auto">' +
      '<h2>Lampa Real-Debrid <small>v' + VERSION + '</small></h2>' +
      '<div class="rd-status" style="margin:1em 0;opacity:.8">Не подключено</div>' +
      '<div class="selector rd-connect" style="padding:1em;margin:.5em 0;background:#ffffff18">Подключить аккаунт Real-Debrid</div>' +
      '<div class="selector rd-magnet" style="padding:1em;margin:.5em 0;background:#ffffff18">Добавить magnet-ссылку</div>' +
      '<div class="selector rd-torrents" style="padding:1em;margin:.5em 0;background:#ffffff18">Мои торренты</div>' +
      '<div class="selector rd-disconnect" style="padding:1em;margin:.5em 0;background:#ffffff18">Отключить аккаунт</div></div>');
    const status = html.find('.rd-status');
    const setStatus = value => status.text(value);
    html.find('.rd-connect').on('hover:enter click', async () => {
      try {
        await authorize(setStatus);
        const user = await account();
        setStatus('Подключено: ' + (user.username || 'Real-Debrid') + ' · ' + (user.type || ''));
        notify('Real-Debrid подключён.');
      } catch (error) { setStatus('Ошибка: ' + error.message); notify(error.message); }
    });
    html.find('.rd-magnet').on('hover:enter click', async () => {
      const magnet = window.prompt('Введите magnet-ссылку на контент, к которому у вас есть права доступа:');
      if (!magnet) return;
      try {
        setStatus('Добавляем magnet…');
        const added = await addMagnet(magnet.trim());
        let torrent = await torrentInfo(added.id);
        torrent = await selectVideoFiles(torrent);
        await playTorrent(torrent, setStatus);
      } catch (error) { setStatus('Ошибка: ' + error.message); notify(error.message); }
    });
    html.find('.rd-torrents').on('hover:enter click', async () => {
      try {
        const items = await api('GET', '/torrents', { limit: 50 });
        if (!items.length) { setStatus('Список пуст.'); return; }
        const choice = window.prompt(items.map((item, i) =>
          (i + 1) + '. ' + (item.filename || item.id) + ' — ' + item.status + ' (' + (item.progress || 0) + '%)'
        ).join('\\n') + '\\n\\nВведите номер:');
        const item = items[Number(choice) - 1];
        if (!item) return;
        const torrent = await torrentInfo(item.id);
        if (torrent.status !== 'downloaded') { setStatus('Торрент ещё не готов: ' + torrent.status); return; }
        await playTorrent(torrent, setStatus);
      } catch (error) { setStatus('Ошибка: ' + error.message); notify(error.message); }
    });
    html.find('.rd-disconnect').on('hover:enter click', () => {
      clear(); setStatus('Аккаунт отключён.'); notify('Локальные данные авторизации удалены.');
    });
    return html;
  }
  function PanelComponent() {
    let view;
    this.create = () => { view = panel(); return view; };
    this.render = () => view;
    this.destroy = () => { if (view) view.remove(); };
  }

  const WORKER = 'https://lampa-real-debrid.azizmukhamadiev.workers.dev';
  async function archiveSearch(title, year) {
    const url = new URL(WORKER + '/catalog/search');
    url.searchParams.set('title', title);
    if (year) url.searchParams.set('year', year);
    const response = await fetch(url.toString());
    const data = await responseData(response);
    return data.streams || [];
  }
  function movieFromEvent(event) {
    const candidates = [
      event && event.data && event.data.movie,
      event && event.object && event.object.movie,
      event && event.data,
      event && event.object,
      event && event.item
    ];
    for (const item of candidates) {
      if (!item || typeof item !== 'object') continue;
      const title = item.title || item.name || item.original_title || item.original_name;
      if (title) return {
        title: String(title),
        year: String(item.release_date || item.first_air_date || item.year || '').slice(0, 4),
        id: item.imdb_id || item.id
      };
    }
    return null;
  }
  function addFullSources(event) {
    if (!event || !event.body || !window.$) return;
    const movie = movieFromEvent(event);
    if (!movie) return;
    const body = $(event.body);
    if (!body.length || body.find('.rd-full-sources').length) return;
    const section = $('<div class="rd-full-sources" style="padding:1.2em;margin:1em 0;background:rgba(255,255,255,.06);border-radius:12px;color:#fff">' +
      '<div style="font-size:1.25em;font-weight:600;margin-bottom:.6em">Открытые источники · Real-Debrid</div>' +
      '<div class="rd-full-status" style="opacity:.75;margin-bottom:.7em">Поиск легальных источников…</div>' +
      '<div class="rd-full-results"></div></div>');
    body.append(section);
    const status = section.find('.rd-full-status');
    archiveSearch(movie.title, movie.year).then(streams => {
      status.text(streams.length ? 'Найдено источников: ' + streams.length : 'В открытом каталоге совпадений с подтверждённой лицензией нет.');
      streams.forEach(stream => {
        const button = $('<div class="selector" style="padding:.8em;margin:.4em 0;background:rgba(255,255,255,.08);border-radius:8px"></div>');
        button.text(stream.title + (stream.year ? ' (' + stream.year + ')' : '') + ' · ' + stream.quality + ' · Internet Archive');
        button.on('hover:enter click', () => {
          if (!Lampa.Player || typeof Lampa.Player.play !== 'function') {
            notify('В этой сборке Lampa не найден совместимый Player API.');
            return;
          }
          Lampa.Player.play({ url: stream.url, title: stream.title, quality: stream.quality });
        });
        section.find('.rd-full-results').append(button);
      });
    }).catch(error => status.text('Ошибка поиска: ' + error.message));
  }
  function bindFullPage() {
    if (!Lampa.Listener || !Lampa.Listener.follow) return;
    Lampa.Listener.follow('full', event => {
      if (event.type === 'complite') addFullSources(event);
    });
  }

  function init() {
    if (Lampa.Component && Lampa.Component.add) Lampa.Component.add('lampa_rd_panel', PanelComponent);
    if (Lampa.Menu && Lampa.Menu.addButton) {
      Lampa.Menu.addButton('realdebrid', 'Real-Debrid', () => {
        Lampa.Activity.push({ title: 'Real-Debrid', component: 'lampa_rd_panel', page: 1 });
      });
    }
    bindFullPage();
    console.log('[Lampa Real-Debrid] initialized ' + VERSION);
  }
  if (window.appready) init();
  else if (Lampa.Listener && Lampa.Listener.follow) {
    Lampa.Listener.follow('app', event => { if (event.type === 'ready') init(); });
  }
})();