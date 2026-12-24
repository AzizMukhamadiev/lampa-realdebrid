(function () {
  'use strict';
  if (window.__lampaRealDebridLoaded) return;
  window.__lampaRealDebridLoaded = true;

  const VERSION = '0.4.0';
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
  async function archiveTorrentSearch(title, year) {
    const url = new URL(WORKER + '/catalog/torrents');
    url.searchParams.set('title', title);
    if (year) url.searchParams.set('year', year);
    const response = await fetch(url.toString());
    const data = await responseData(response);
    return data.torrents || [];
  }
  async function addArchiveTorrent(identifier, setStatus) {
    const credentials = await getCredentials();
    setStatus('Отправляем публичный торрент в Real-Debrid…');
    const response = await fetch(WORKER + '/catalog/add-torrent', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + credentials.access_token
      },
      body: JSON.stringify({ identifier })
    });
    const added = await responseData(response);
    if (!added.id) throw new Error('Real-Debrid не вернул ID торрента.');
    setStatus('Получаем список видеофайлов…');
    const info = await torrentInfo(added.id);
    const selected = await selectVideoFiles(info);
    await playTorrent(selected, setStatus);
  }

  async function archiveSearch(title, year) {
    const url = new URL(WORKER + '/catalog/search');
    url.searchParams.set('title', title);
    if (year) url.searchParams.set('year', year);
    const response = await fetch(url.toString());
    const data = await responseData(response);
    return data.streams || [];
  }
  function launchSources(movieData) {
    const title = movieData.title || movieData.name || 'Фильм';
    Lampa.Activity.push({
      component: 'lampa_rd_sources',
      title: 'Real-Debrid - ' + title,
      movie: movieData,
      page: 1
    });
  }

  function SourcesComponent(object) {
    let view;
    const movie = object && object.movie ? object.movie : {};
    this.create = () => {
      const title = movie.title || movie.name || movie.original_title || movie.original_name || 'Фильм';
      const year = String(movie.release_date || movie.first_air_date || movie.year || '').slice(0, 4);
      view = $('<div class="rd-sources" style="padding:1.5em;color:#fff"><h2>Real-Debrid</h2><div class="rd-source-subtitle" style="opacity:.65;margin:.3em 0 1em"></div><div class="rd-source-status" style="opacity:.8;margin:1em 0">Поиск легальных источников…</div><div class="rd-source-list"></div></div>');
      view.find('.rd-source-subtitle').text(title + (year ? ' (' + year + ')' : ''));
      const status = view.find('.rd-source-status');
      const list = view.find('.rd-source-list');
      archiveTorrentSearch(title, year).then(torrents => {
        status.text(torrents.length ? 'Найдено публичных торрент-раздач: ' + torrents.length : 'В Internet Archive не найдено подходящих торрент-раздач с подтверждённой лицензией.');
        torrents.forEach(torrent => {
          const item = $('<div class="selector" style="padding:1em;margin:.5em 0;background:rgba(255,255,255,.08);border-radius:8px"></div>');
          item.text(torrent.title + (torrent.year ? ' (' + torrent.year + ')' : '') + ' · Internet Archive · Public Domain / CC');
          item.on('hover:enter', () => {
            status.text('Подключаем торрент к Real-Debrid…');
            addArchiveTorrent(torrent.identifier, message => status.text(message)).catch(error => {
              status.text('Ошибка: ' + error.message);
            });
          });
          list.append(item);
        });
      }).catch(error => status.text('Ошибка поиска торрентов: ' + error.message));
      return view;
    };
    this.start = () => {};
    this.stop = () => {};
    this.render = () => view;
    this.destroy = () => { if (view) view.remove(); };
  }

  function bindMovieButton() {
    if (!Lampa.Listener || !Lampa.Listener.follow) return;
    if (Lampa.Component && Lampa.Component.add) {
      Lampa.Component.add('lampa_rd_sources', SourcesComponent);
    }
    Lampa.Listener.follow('full', event => {
      if (event.type !== 'complite' || !event.data || !event.data.movie) return;
      const root = event.object && event.object.activity && event.object.activity.render && event.object.activity.render();
      if (!root || !root.length || root.find('.view--realdebrid').length) return;
      const button = $('<div class="full-start__button selector view--realdebrid" data-subtitle="Real-Debrid"><span>Real-Debrid</span></div>');
      button.on('hover:enter', () => launchSources(event.data.movie || {}));
      const torrentButton = root.find('.view--torrent');
      if (torrentButton.length) torrentButton.after(button);
      else root.find('.full-start__play').after(button);
    });
  }

  function init() {
    if (Lampa.Component && Lampa.Component.add) Lampa.Component.add('lampa_rd_panel', PanelComponent);
    if (Lampa.Menu && Lampa.Menu.addButton) {
      Lampa.Menu.addButton('realdebrid', 'Real-Debrid', () => {
        Lampa.Activity.push({ title: 'Real-Debrid', component: 'lampa_rd_panel', page: 1 });
      });
    }
    bindMovieButton();
    console.log('[Lampa Real-Debrid] initialized ' + VERSION);
  }
  if (window.appready) init();
  else if (Lampa.Listener && Lampa.Listener.follow) {
    Lampa.Listener.follow('app', event => { if (event.type === 'ready') init(); });
  }
})();