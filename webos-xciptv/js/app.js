(function () {
  let currentScreen = 'splash';
  let screenHistory = [];
  let selectedLiveCat = 'all';
  let selectedLiveStream = null;
  let currentLiveList = [];
  let catalogType = 'vod'; // 'vod' | 'series'
  let selectedCatalogCat = 'all';
  let currentDetailsItem = null;
  let osdTimer = null;
  let playerProgressTimer = null;
  const msSlots = [null, null, null, null];
  let epgWindowStartMs = 0;
  let epgCacheRows = [];
  let selectedCatchupChannel = null;
  let channelNumBuffer = '';
  let channelNumTimer = null;
  let nextEpCountdownTimer = null;
  let pendingNextEp = null;

  // ---- Utilities ----
  function $(id) { return document.getElementById(id); }

  function showToast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.add('hidden'), 2600);
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatTime(sec) {
    if (!isFinite(sec) || sec < 0) return '00:00';
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = Math.floor(sec % 60);
    const pad = (n) => (n < 10 ? '0' + n : '' + n);
    return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  }

  function updateClocks() {
    const now = new Date();
    const timeStr = now.toTimeString().slice(0, 5);
    const dateStr = now.toLocaleDateString(XC_I18N.getLang(), {
      weekday: 'short', day: '2-digit', month: 'short', year: 'numeric'
    });
    if ($('dash-clock')) $('dash-clock').textContent = timeStr;
    if ($('dash-date')) $('dash-date').textContent = dateStr;
    if ($('osd-clock')) $('osd-clock').textContent = timeStr;
    if ($('epg-now-label')) $('epg-now-label').textContent = `${dateStr} • ${timeStr}`;
  }

  // ---- Screen Router ----
  function stopBackgroundMedia() {
    XC_PLAYER.stopVideo($('live-preview-video'));
    for (let i = 0; i < 4; i++) {
      XC_PLAYER.stopVideo($('ms-video-' + i));
    }
  }

  function showScreen(name, pushHistory, skipPersist) {
    if (pushHistory !== false && currentScreen && currentScreen !== name && currentScreen !== 'splash') {
      screenHistory.push(currentScreen);
    }

    if (currentScreen === 'player' && name !== 'player') {
      cancelNextEpisodeOverlay();
      XC_PLAYER.saveCurrentProgress();
      XC_PLAYER.stopMain();
      clearInterval(playerProgressTimer);
    }
    if (currentScreen === 'live' && name !== 'live') {
      XC_PLAYER.stopVideo($('live-preview-video'));
    }
    if (currentScreen === 'multiscreen' && name !== 'multiscreen') {
      stopBackgroundMedia();
    }

    document.querySelectorAll('.screen').forEach((s) => s.classList.remove('active'));
    const target = $('screen-' + name);
    if (target) target.classList.add('active');
    currentScreen = name;

    // Persist active screen for resume-on-launch (unless skipped during boot restore)
    const activeProfile = XC_API.getState().profile;
    if (!skipPersist && activeProfile && ['dashboard', 'live', 'catalog', 'epg', 'catchup', 'multiscreen', 'favorites'].includes(name)) {
      XC_STORAGE.saveLastSession({
        mode: 'screen',
        profileId: activeProfile.id,
        screen: name,
        catalogType: name === 'catalog' ? catalogType : null
      });
    }

    setTimeout(() => XC_NAV.focusFirst(target), 40);
  }

  function goBack() {
    const modal = $('modal-backdrop');
    if (modal && !modal.classList.contains('hidden')) {
      closeModal();
      return;
    }

    if (currentScreen === 'player') {
      const prev = screenHistory.pop() || 'dashboard';
      showScreen(prev, false);
      return;
    }

    if (currentScreen === 'dashboard' || currentScreen === 'login') {
      if (window.webOS && typeof window.webOS.platformBack === 'function') {
        window.webOS.platformBack();
      } else {
        showToast('Pressione HOME no controle para sair');
      }
      return;
    }

    const prev = screenHistory.pop() || 'dashboard';
    showScreen(prev, false);
  }

  // ---- Modal ----
  function openModal(title, renderFn) {
    $('modal-title').textContent = title;
    const body = $('modal-body');
    body.innerHTML = '';
    renderFn(body);
    $('modal-backdrop').classList.remove('hidden');
    setTimeout(() => XC_NAV.focusFirst($('modal-backdrop')), 40);
  }

  function closeModal() {
    $('modal-backdrop').classList.add('hidden');
    const active = document.querySelector('.screen.active');
    setTimeout(() => XC_NAV.focusFirst(active), 40);
  }

  // ---- Parental Control ----
  function isAdultCategory(name) {
    return /(adult|xxx|18\+|porn|sex|erotic)/i.test(name || '');
  }

  function checkParental(catName, onPass) {
    const pin = XC_STORAGE.getSettings().parentalPin;
    if (!pin || !isAdultCategory(catName)) {
      onPass();
      return;
    }
    openModal('Controle Parental — Digite o PIN', (body) => {
      const inp = document.createElement('input');
      inp.type = 'password';
      inp.maxLength = 4;
      inp.placeholder = 'PIN de 4 dígitos';
      inp.className = 'input-field focusable';
      const btn = document.createElement('button');
      btn.className = 'btn primary focusable';
      btn.textContent = 'Desbloquear';
      btn.onclick = () => {
        if (inp.value === pin) {
          closeModal();
          onPass();
        } else {
          showToast('PIN incorreto!');
        }
      };
      body.appendChild(inp);
      body.appendChild(btn);
    });
  }

  // ---- Login & Profiles ----
  function renderProfiles() {
    const list = XC_STORAGE.getProfiles();
    const wrap = $('profiles-list');
    wrap.innerHTML = '';
    if (!list.length) {
      wrap.innerHTML = '<p class="muted">Nenhum perfil salvo ainda. Preencha os dados ao lado ou teste o Modo Demonstração.</p>';
      return;
    }
    list.forEach((p) => {
      const row = document.createElement('div');
      row.className = 'profile-item';

      const mainBtn = document.createElement('button');
      mainBtn.className = 'profile-item-main focusable';
      mainBtn.innerHTML = `<strong>${escapeHtml(p.name || p.username || 'Perfil')}</strong><div class="profile-item-sub">${p.type === 'm3u' ? 'M3U: ' + escapeHtml(p.m3uUrl) : 'Xtream: ' + escapeHtml(p.server)}</div>`;
      mainBtn.onclick = () => connectWithProfile(p);

      const delBtn = document.createElement('button');
      delBtn.className = 'btn danger focusable';
      delBtn.textContent = '🗑';
      delBtn.onclick = () => {
        XC_STORAGE.deleteProfile(p.id);
        renderProfiles();
        showToast('Perfil removido');
      };

      row.appendChild(mainBtn);
      row.appendChild(delBtn);
      wrap.appendChild(row);
    });
  }

  async function connectWithProfile(profile) {
    $('login-error').classList.add('hidden');
    $('splash-status').textContent = 'Conectando...';
    showScreen('splash', false);
    try {
      if (profile.type === 'demo') {
        await XC_API.connectDemo((m) => { $('splash-status').textContent = m; });
      } else if (profile.type === 'm3u') {
        await XC_API.connectM3U(profile, (m) => { $('splash-status').textContent = m; });
        XC_STORAGE.setActiveProfileId(profile.id);
      } else {
        await XC_API.connectXtream(profile, (m) => { $('splash-status').textContent = m; });
        XC_STORAGE.setActiveProfileId(profile.id);
      }
      refreshDashboardStats();
      screenHistory = [];
      // Read saved session BEFORE showing dashboard so we never overwrite it!
      const savedSession = (profile._autoBoot && XC_STORAGE.getSettings().resumeOnLaunch)
        ? XC_STORAGE.getLastSession()
        : null;

      showScreen('dashboard', false, true);

      if (savedSession && String(savedSession.profileId) === String(profile.id)) {
        restoreLastSession(savedSession);
      }
    } catch (err) {
      showScreen('login', false);
      $('login-error').textContent = 'Falha ao conectar: ' + (err.message || err);
      $('login-error').classList.remove('hidden');
    }
  }

  function refreshDashboardStats() {
    const st = XC_API.getState();
    $('dash-profile-name').textContent = (st.profile && st.profile.name) || 'Conectado';
    $('count-live').textContent = `${st.liveStreams.length} canais`;
    $('count-vod').textContent = `${st.vodStreams.length} filmes`;
    $('count-series').textContent = `${st.seriesList.length} séries`;
    $('count-fav').textContent = `${XC_STORAGE.getFavorites().length} itens`;
    if ($('count-catchup')) {
      $('count-catchup').textContent = `${XC_API.getCatchupChannels().length} canais com arquivo`;
    }

    const ui = st.accountInfo && st.accountInfo.user_info;
    if (ui && ui.exp_date) {
      const exp = new Date(Number(ui.exp_date) * 1000).toLocaleDateString(XC_I18N.getLang());
      $('dash-exp').textContent = `Expira: ${exp}`;
    } else {
      $('dash-exp').textContent = (ui && ui.status) || 'Ativo';
    }
  }

  // ---- LIVE TV ----
  function openLiveScreen() {
    selectedLiveCat = 'all';
    $('live-filter-input').value = '';
    renderLiveCategories();
    renderLiveChannels();
    showScreen('live');
  }

  function renderLiveCategories() {
    const st = XC_API.getState();
    const wrap = $('live-categories');
    wrap.innerHTML = '';

    const cats = [{ category_id: 'all', category_name: `Todos os Canais (${st.liveStreams.length})` }]
      .concat(st.liveCategories);

    cats.forEach((cat) => {
      const btn = document.createElement('button');
      btn.className = 'cat-item focusable' + (String(selectedLiveCat) === String(cat.category_id) ? ' selected' : '');
      btn.textContent = cat.category_name;
      btn.onclick = () => {
        checkParental(cat.category_name, () => {
          selectedLiveCat = cat.category_id;
          renderLiveCategories();
          renderLiveChannels();
        });
      };
      wrap.appendChild(btn);
    });
  }

  function renderLiveChannels() {
    const st = XC_API.getState();
    const query = ($('live-filter-input').value || '').trim().toLowerCase();
    let list = st.liveStreams;
    if (selectedLiveCat !== 'all') {
      list = list.filter((c) => String(c.category_id) === String(selectedLiveCat));
    }
    if (query) {
      list = list.filter((c) => (c.name || '').toLowerCase().includes(query));
    }
    currentLiveList = list;
    $('live-count-badge').textContent = String(list.length);

    const wrap = $('live-channels');
    wrap.innerHTML = '';
    const slice = list.slice(0, 250); // Keep TV DOM fast

    slice.forEach((ch, idx) => {
      const btn = document.createElement('button');
      const isSel = selectedLiveStream && String(selectedLiveStream.stream_id) === String(ch.stream_id);
      btn.className = 'chan-item focusable' + (isSel ? ' selected' : '');
      const logoHtml = ch.stream_icon
        ? `<img class="chan-logo" src="${escapeHtml(ch.stream_icon)}" onerror="this.style.display='none'" />`
        : `<div class="chan-logo" style="display:flex;align-items:center;justify-content:center;">📺</div>`;
      btn.innerHTML = `<span class="chan-num">${ch.num || (idx + 1)}</span>${logoHtml}<span class="chan-name">${escapeHtml(ch.name)}</span>`;
      btn.onclick = () => selectLiveChannel(ch);
      wrap.appendChild(btn);
    });

    if (list.length > 250) {
      const note = document.createElement('p');
      note.className = 'muted';
      note.style.padding = '12px';
      note.textContent = `Mostrando 250 de ${list.length} canais. Use o filtro acima para refinar.`;
      wrap.appendChild(note);
    }
  }

  async function selectLiveChannel(ch) {
    const alreadySelected = selectedLiveStream && String(selectedLiveStream.stream_id) === String(ch.stream_id);
    selectedLiveStream = ch;

    if (alreadySelected) {
      playLiveFullscreen(ch);
      return;
    }

    $('live-preview-title').textContent = ch.name;
    $('live-preview-overlay').classList.add('hidden');
    $('live-preview-epg').textContent = 'Carregando programação (EPG)...';

    const url = XC_API.getLiveStreamUrl(ch);
    XC_PLAYER.attachStream($('live-preview-video'), url);

    const isFav = XC_STORAGE.isFavorite('live', ch.stream_id);
    $('btn-live-fav').textContent = isFav ? '★ Remover Favorito' : '⭐ Favorito';

    const epg = await XC_API.fetchShortEpg(ch.stream_id);
    if (epg.length > 0) {
      const cur = epg[0];
      $('live-preview-epg').textContent = `Agora: ${cur.title} (${cur.start || ''} - ${cur.end || ''})`;
    } else {
      $('live-preview-epg').textContent = 'Sem informação de programação disponível';
    }
  }

  function getActiveLivePool() {
    if (currentLiveList && currentLiveList.length) return currentLiveList;
    const all = XC_API.getState().liveStreams || [];
    currentLiveList = all;
    return all;
  }

  function getChannelNumber(ch, fallbackIdx) {
    const n = Number(ch && ch.num);
    if (n > 0) return n;
    const pool = getActiveLivePool();
    const idx = pool.findIndex((c) => String(c.stream_id) === String(ch && ch.stream_id));
    return idx >= 0 ? idx + 1 : (fallbackIdx || 1);
  }

  function findChannelByNumber(num) {
    if (!num || num < 1) return null;
    const pool = getActiveLivePool();
    const all = XC_API.getState().liveStreams || [];

    // 1) Exact match by stream's own channel number in current category
    let found = pool.find((c) => Number(c.num) === num);
    if (found) return found;

    // 2) Exact match by stream's own channel number across all live streams
    found = all.find((c) => Number(c.num) === num);
    if (found) return found;

    // 3) Fallback to 1-based index in current list or all streams
    if (pool[num - 1]) return pool[num - 1];
    if (all[num - 1]) return all[num - 1];
    return null;
  }

  function clearChannelNumOverlay() {
    clearTimeout(channelNumTimer);
    channelNumBuffer = '';
    const box = $('channel-num-osd');
    if (box) box.classList.add('hidden');
  }

  function commitChannelNumInput() {
    const typed = channelNumBuffer;
    clearChannelNumOverlay();
    if (!typed) return;
    const num = parseInt(typed, 10);
    const ch = findChannelByNumber(num);
    if (!ch) {
      showToast(`Canal ${num} não encontrado`);
      return;
    }
    selectedLiveStream = ch;
    if (currentScreen === 'player') {
      playLiveFullscreen(ch);
    } else if (currentScreen === 'live') {
      selectLiveChannel(ch);
      playLiveFullscreen(ch);
    }
  }

  function handleChannelDigit(digit) {
    if (currentScreen !== 'player' && currentScreen !== 'live') return false;
    if (currentScreen === 'player') {
      const meta = XC_PLAYER.getMainMeta();
      if (!meta || !meta.isLive) return false;
    }
    if (channelNumBuffer.length >= 4) channelNumBuffer = '';
    channelNumBuffer += digit;

    const num = parseInt(channelNumBuffer, 10);
    const match = findChannelByNumber(num);

    $('channel-num-digits').textContent = channelNumBuffer;
    $('channel-num-preview').textContent = match ? match.name : 'Canal não encontrado';
    $('channel-num-osd').classList.remove('hidden');

    clearTimeout(channelNumTimer);
    channelNumTimer = setTimeout(commitChannelNumInput, 1600);
    return true;
  }

  function playLiveFullscreen(ch) {
    if (!ch) return;
    const url = XC_API.getLiveStreamUrl(ch);
    const chNum = getChannelNumber(ch);
    XC_STORAGE.addHistory({ type: 'live', id: ch.stream_id, name: ch.name, icon: ch.stream_icon, url });
    openFullscreenPlayer({
      type: 'live',
      id: ch.stream_id,
      title: `#${chNum} • ${ch.name}`,
      subtitle: 'TV ao Vivo • ▲/▼ ou CH+/CH- ou 0-9 para mudar canal',
      url,
      isLive: true
    });
  }

  // ---- VOD & SERIES CATALOG ----
  function openCatalogScreen(type) {
    catalogType = type;
    selectedCatalogCat = 'all';
    $('catalog-filter-input').value = '';
    $('catalog-title').textContent = type === 'vod' ? XC_I18N.t('tile_vod') : XC_I18N.t('tile_series');
    renderCatalogCategories();
    renderCatalogGrid();
    showScreen('catalog');
  }

  function renderCatalogCategories() {
    const st = XC_API.getState();
    const catsRaw = catalogType === 'vod' ? st.vodCategories : st.seriesCategories;
    const total = catalogType === 'vod' ? st.vodStreams.length : st.seriesList.length;
    const wrap = $('catalog-categories');
    wrap.innerHTML = '';

    const cats = [{ category_id: 'all', category_name: `Todos (${total})` }].concat(catsRaw);
    cats.forEach((cat) => {
      const btn = document.createElement('button');
      btn.className = 'cat-item focusable' + (String(selectedCatalogCat) === String(cat.category_id) ? ' selected' : '');
      btn.textContent = cat.category_name;
      btn.onclick = () => {
        checkParental(cat.category_name, () => {
          selectedCatalogCat = cat.category_id;
          renderCatalogCategories();
          renderCatalogGrid();
        });
      };
      wrap.appendChild(btn);
    });
  }

  function renderCatalogGrid() {
    const st = XC_API.getState();
    const query = ($('catalog-filter-input').value || '').trim().toLowerCase();
    let list = catalogType === 'vod' ? st.vodStreams : st.seriesList;
    if (selectedCatalogCat !== 'all') {
      list = list.filter((x) => String(x.category_id) === String(selectedCatalogCat));
    }
    if (query) {
      list = list.filter((x) => (x.name || '').toLowerCase().includes(query));
    }
    $('catalog-count-badge').textContent = String(list.length);

    const wrap = $('catalog-grid');
    wrap.innerHTML = '';
    list.slice(0, 120).forEach((item) => {
      const card = document.createElement('button');
      card.className = 'poster-card focusable';
      const poster = item.stream_icon || item.cover || '';
      card.innerHTML = `
        <img class="poster-img" loading="lazy" decoding="async" src="${escapeHtml(poster)}" onerror="this.src='';this.style.background='#102042'" />
        <div class="poster-title">${escapeHtml(item.name)}</div>
      `;
      card.onclick = () => openDetails(catalogType, item);
      wrap.appendChild(card);
    });
  }

  async function openDetails(type, item) {
    currentDetailsItem = { type, item };
    $('details-header-title').textContent = type === 'vod' ? 'Filme' : 'Série';
    $('details-title').textContent = item.name || 'Sem título';
    $('details-poster').src = item.stream_icon || item.cover || '';
    $('details-meta').textContent = item.rating ? `★ ${item.rating}` : '';
    $('details-plot').textContent = item.plot || 'Carregando informações...';

    const id = type === 'vod' ? item.stream_id : item.series_id;
    const isFav = XC_STORAGE.isFavorite(type, id);
    $('btn-details-fav').textContent = isFav ? '★ Remover Favorito' : '⭐ Favorito';

    $('series-seasons-wrap').classList.toggle('hidden', type !== 'series');
    $('btn-details-play').classList.toggle('hidden', type === 'series');

    showScreen('details');

    if (type === 'vod') {
      const info = await XC_API.fetchVodInfo(item.stream_id);
      if (info && info.info) {
        $('details-plot').textContent = info.info.plot || item.plot || 'Sem sinopse disponível.';
        const parts = [];
        if (info.info.releasedate) parts.push(info.info.releasedate);
        if (info.info.genre) parts.push(info.info.genre);
        if (info.info.duration) parts.push(info.info.duration);
        if (info.info.rating) parts.push('★ ' + info.info.rating);
        $('details-meta').textContent = parts.join(' • ');
      } else if (!item.plot) {
        $('details-plot').textContent = 'Sem sinopse disponível.';
      }
    } else {
      const info = await XC_API.fetchSeriesInfo(item.series_id);
      if (info && info.info) {
        $('details-plot').textContent = info.info.plot || item.plot || 'Sem sinopse disponível.';
        $('details-meta').textContent = [info.info.releaseDate, info.info.genre, info.info.rating ? '★ ' + info.info.rating : ''].filter(Boolean).join(' • ');
      }
      renderSeriesEpisodes(info && info.episodes ? info.episodes : {});
    }
  }

  function restoreLastSession(last) {
    if (!last) return;

    if (last.mode === 'player' && last.meta && last.meta.url) {
      showToast('Retomando de onde você parou...');
      if (last.meta.type === 'episode' && Array.isArray(last.meta.episodeQueue) && typeof last.meta.episodeIndex === 'number') {
        playEpisodeFromQueue(last.meta.episodeQueue, last.meta.episodeIndex);
      } else {
        openFullscreenPlayer(last.meta);
      }
      return;
    }

    if (last.mode === 'screen' && last.screen && last.screen !== 'dashboard') {
      if (last.screen === 'live') openLiveScreen();
      else if (last.screen === 'catalog') openCatalogScreen(last.catalogType || 'vod');
      else if (last.screen === 'epg') openEpgScreen();
      else if (last.screen === 'catchup') openCatchupScreen();
      else if (last.screen === 'multiscreen') openMultiScreen();
      else if (last.screen === 'favorites') openFavoritesScreen();
    }
  }

  function cancelNextEpisodeOverlay() {
    clearInterval(nextEpCountdownTimer);
    nextEpCountdownTimer = null;
    pendingNextEp = null;
    const el = $('next-ep-overlay');
    if (el) el.classList.add('hidden');
  }

  function playEpisodeFromQueue(queue, index) {
    if (!Array.isArray(queue) || index < 0 || index >= queue.length) return;
    cancelNextEpisodeOverlay();
    const ep = queue[index];
    XC_STORAGE.addHistory({ type: 'episode', id: ep.id, name: ep.title, url: ep.url });
    openFullscreenPlayer({
      type: 'episode',
      id: ep.id,
      title: ep.title,
      subtitle: `${ep.seriesName} • T${ep.season}E${ep.episode_num} (${index + 1}/${queue.length})`,
      url: ep.url,
      isLive: false,
      resumeKey: ep.resumeKey,
      episodeQueue: queue,
      episodeIndex: index,
      onEnded: () => handleEpisodeEnded(queue, index)
    });
  }

  function handleEpisodeEnded(queue, index) {
    if (!XC_STORAGE.getSettings().autoPlayNextEpisode) return;
    const nextIdx = index + 1;
    if (!Array.isArray(queue) || nextIdx >= queue.length) {
      showToast('Último episódio concluído');
      return;
    }

    const nextEp = queue[nextIdx];
    pendingNextEp = { queue, index: nextIdx };
    let secondsLeft = 5;

    $('next-ep-title').textContent = `T${nextEp.season}E${nextEp.episode_num} • ${nextEp.title}`;
    $('next-ep-countdown').textContent = `Iniciando automaticamente em ${secondsLeft}s...`;
    $('next-ep-overlay').classList.remove('hidden');
    setTimeout(() => XC_NAV.focusElement($('btn-next-ep-now')), 40);

    clearInterval(nextEpCountdownTimer);
    nextEpCountdownTimer = setInterval(() => {
      secondsLeft--;
      if (secondsLeft <= 0) {
        const target = pendingNextEp;
        cancelNextEpisodeOverlay();
        if (target) playEpisodeFromQueue(target.queue, target.index);
      } else {
        $('next-ep-countdown').textContent = `Iniciando automaticamente em ${secondsLeft}s...`;
      }
    }, 1000);
  }

  function renderSeriesEpisodes(episodesBySeason) {
    const seasons = Object.keys(episodesBySeason).sort((a, b) => Number(a) - Number(b));
    const tabsWrap = $('series-season-tabs');
    const epWrap = $('series-episodes-list');
    tabsWrap.innerHTML = '';
    epWrap.innerHTML = '';

    if (!seasons.length) {
      epWrap.innerHTML = '<p class="muted">Nenhum episódio encontrado.</p>';
      return;
    }

    const seriesName = (currentDetailsItem && currentDetailsItem.item && currentDetailsItem.item.name) || 'Série';
    const flatQueue = [];
    seasons.forEach((s) => {
      const sortedEps = (episodesBySeason[s] || []).slice().sort((a, b) => Number(a.episode_num || 0) - Number(b.episode_num || 0));
      sortedEps.forEach((ep, i) => {
        flatQueue.push({
          id: ep.id,
          season: s,
          episode_num: ep.episode_num || (i + 1),
          title: ep.title || (`Episódio ${ep.episode_num || (i + 1)}`),
          seriesName,
          url: XC_API.getEpisodeStreamUrl(ep),
          resumeKey: 'ep_' + ep.id
        });
      });
    });

    function showSeason(seasonNum) {
      tabsWrap.querySelectorAll('.btn').forEach((b) => {
        b.classList.toggle('primary', b.dataset.season === seasonNum);
        b.classList.toggle('secondary', b.dataset.season !== seasonNum);
      });
      epWrap.innerHTML = '';
      (episodesBySeason[seasonNum] || []).forEach((ep) => {
        const qIdx = flatQueue.findIndex((q) => String(q.id) === String(ep.id));
        const btn = document.createElement('button');
        btn.className = 'chan-item focusable';
        btn.textContent = `▶ ${ep.title || ('Episódio ' + ep.episode_num)}`;
        btn.onclick = () => playEpisodeFromQueue(flatQueue, qIdx >= 0 ? qIdx : 0);
        epWrap.appendChild(btn);
      });
    }

    seasons.forEach((s) => {
      const btn = document.createElement('button');
      btn.className = 'btn secondary focusable';
      btn.dataset.season = s;
      btn.textContent = `Temporada ${s}`;
      btn.onclick = () => showSeason(s);
      tabsWrap.appendChild(btn);
    });

    showSeason(seasons[0]);
  }

  // ---- HORIZONTAL EPG TIMELINE ----
  async function openEpgScreen() {
    showScreen('epg');
    const st = XC_API.getState();
    const wrap = $('epg-grid-container');
    wrap.innerHTML = '<p class="muted" style="padding:1rem;">Carregando guia XMLTV / EPG...</p>';

    const now = Date.now();
    epgWindowStartMs = Math.floor(now / 1800000) * 1800000 - 3600000; // start 1h before now (4h window)

    const sample = st.liveStreams.slice(0, 28);
    epgCacheRows = await Promise.all(sample.map(async (ch) => {
      const items = await XC_API.fetchChannelEpg(ch, true);
      return { ch, items };
    }));

    renderEpgTimeline();
    setTimeout(() => XC_NAV.focusFirst($('screen-epg')), 40);
  }

  function renderEpgTimeline() {
    const windowMs = 4 * 3600000; // 4 hours across 8 x 30-min ticks
    const winStart = epgWindowStartMs;
    const winEnd = winStart + windowMs;
    const now = Date.now();

    // Render ruler ticks
    const ticksWrap = $('epg-ruler-ticks');
    ticksWrap.innerHTML = '';
    for (let i = 0; i < 8; i++) {
      const t = new Date(winStart + i * 1800000);
      const span = document.createElement('span');
      span.textContent = t.toTimeString().slice(0, 5);
      ticksWrap.appendChild(span);
    }

    const wrap = $('epg-grid-container');
    wrap.innerHTML = '';

    epgCacheRows.forEach(({ ch, items }) => {
      const row = document.createElement('div');
      row.className = 'epg-row';

      const chanDiv = document.createElement('div');
      chanDiv.className = 'epg-chan';
      const hasArchive = Number(ch.tv_archive) === 1 || ch.has_catchup;
      chanDiv.innerHTML = `<span>${hasArchive ? '⏮️' : '📺'}</span><span style="overflow:hidden;text-overflow:ellipsis;">${escapeHtml(ch.name)}</span>`;
      row.appendChild(chanDiv);

      const track = document.createElement('div');
      track.className = 'epg-track';

      if (now >= winStart && now <= winEnd) {
        const nowLine = document.createElement('div');
        nowLine.className = 'epg-now-line';
        nowLine.style.left = `${((now - winStart) / windowMs) * 100}%`;
        track.appendChild(nowLine);
      }

      const visible = items.filter((p) => p.endMs > winStart && p.startMs < winEnd);
      if (!visible.length) {
        const emptyBtn = document.createElement('button');
        emptyBtn.className = 'epg-prog focusable';
        emptyBtn.style.left = '0%';
        emptyBtn.style.width = '100%';
        emptyBtn.innerHTML = '<div class="epg-prog-title muted">Sem programação disponível — OK para assistir ao vivo</div>';
        emptyBtn.onclick = () => playLiveFullscreen(ch);
        track.appendChild(emptyBtn);
      } else {
        visible.forEach((p) => {
          const clampedStart = Math.max(p.startMs, winStart);
          const clampedEnd = Math.min(p.endMs, winEnd);
          const leftPct = ((clampedStart - winStart) / windowMs) * 100;
          const widthPct = Math.max(6, ((clampedEnd - clampedStart) / windowMs) * 100);
          const isLive = now >= p.startMs && now < p.endMs;
          const isPast = p.endMs <= now;

          const btn = document.createElement('button');
          btn.className = 'epg-prog focusable' + (isLive ? ' live' : (isPast && (hasArchive || p.hasArchive) ? ' past' : ''));
          btn.style.left = `${leftPct}%`;
          btn.style.width = `calc(${widthPct}% - 4px)`;
          const tag = isLive ? '● AO VIVO ' : (isPast && (hasArchive || p.hasArchive) ? '⏮ ' : '');
          btn.innerHTML = `<div class="epg-prog-title">${tag}${escapeHtml(p.title)}</div><div class="epg-prog-time">${escapeHtml(p.start)} - ${escapeHtml(p.end)}</div>`;

          const updateSyn = () => {
            $('epg-syn-title').textContent = `${ch.name} — ${p.title}`;
            $('epg-syn-time').textContent = `${p.start} - ${p.end}`;
            $('epg-syn-desc').textContent = p.desc || (isPast && (hasArchive || p.hasArchive)
              ? 'Aperte OK para reproduzir via Catch-up / Timeshift.'
              : 'Aperte OK para sintonizar o canal.');
          };
          btn.onfocus = updateSyn;
          btn.onmouseenter = updateSyn;
          btn.onclick = () => {
            if (isPast && (hasArchive || p.hasArchive)) {
              playCatchupProgram(ch, p);
            } else {
              playLiveFullscreen(ch);
            }
          };
          track.appendChild(btn);
        });
      }

      row.appendChild(track);
      wrap.appendChild(row);
    });
  }

  // ---- CATCH-UP / TIMESHIFT ----
  function playCatchupProgram(ch, prog) {
    const url = XC_API.getCatchupStreamUrl(ch, prog);
    if (!url) {
      showToast('Catch-up não disponível para este programa');
      return;
    }
    XC_STORAGE.addHistory({
      type: 'catchup',
      id: `${ch.stream_id}_${prog.startMs}`,
      name: `[Catch-up] ${ch.name} — ${prog.title}`,
      url
    });
    openFullscreenPlayer({
      type: 'catchup',
      id: `${ch.stream_id}_${prog.startMs}`,
      title: prog.title,
      subtitle: `Catch-up • ${ch.name} (${prog.start} - ${prog.end})`,
      url,
      isLive: false,
      resumeKey: `cu_${ch.stream_id}_${prog.startMs}`
    });
  }

  function openCatchupScreen() {
    const channels = XC_API.getCatchupChannels();
    $('catchup-count-badge').textContent = `${channels.length} canais`;
    const chWrap = $('catchup-channels');
    const dayWrap = $('catchup-day-tabs');
    const progWrap = $('catchup-programs-list');
    chWrap.innerHTML = '';
    dayWrap.innerHTML = '';
    progWrap.innerHTML = '';

    if (!channels.length) {
      chWrap.innerHTML = '<p class="muted" style="padding:1rem;">Nenhum canal com Catch-up/Timeshift encontrado nesta conta.</p>';
      showScreen('catchup');
      return;
    }

    channels.slice(0, 150).forEach((ch) => {
      const btn = document.createElement('button');
      btn.className = 'cat-item focusable' + (selectedCatchupChannel && selectedCatchupChannel.stream_id === ch.stream_id ? ' selected' : '');
      btn.textContent = `⏮️ ${ch.name}`;
      btn.onclick = () => selectCatchupChannel(ch);
      chWrap.appendChild(btn);
    });

    showScreen('catchup');
    selectCatchupChannel(channels[0]);
  }

  async function selectCatchupChannel(ch) {
    selectedCatchupChannel = ch;
    const dayWrap = $('catchup-day-tabs');
    const progWrap = $('catchup-programs-list');
    dayWrap.innerHTML = '';
    progWrap.innerHTML = '<p class="muted">Carregando arquivo de programas...</p>';

    const items = await XC_API.fetchChannelEpg(ch, true);
    const now = Date.now();
    const past = items.filter((p) => p.endMs <= now).sort((a, b) => b.startMs - a.startMs);

    if (!past.length) {
      progWrap.innerHTML = '<p class="muted">Nenhum programa passado encontrado para este canal.</p>';
      return;
    }

    const byDay = {};
    past.forEach((p) => {
      const key = new Date(p.startMs).toLocaleDateString(XC_I18N.getLang(), { weekday: 'short', day: '2-digit', month: '2-digit' });
      if (!byDay[key]) byDay[key] = [];
      byDay[key].push(p);
    });

    const days = Object.keys(byDay);
    function renderDay(dayKey) {
      dayWrap.querySelectorAll('.btn').forEach((b) => {
        b.classList.toggle('primary', b.dataset.day === dayKey);
        b.classList.toggle('secondary', b.dataset.day !== dayKey);
      });
      progWrap.innerHTML = '';
      (byDay[dayKey] || []).forEach((p) => {
        const btn = document.createElement('button');
        btn.className = 'chan-item focusable';
        btn.innerHTML = `<span class="pill">${escapeHtml(p.start)} - ${escapeHtml(p.end)}</span><span class="chan-name">${escapeHtml(p.title)}</span><span>▶</span>`;
        btn.onclick = () => playCatchupProgram(ch, p);
        progWrap.appendChild(btn);
      });
    }

    days.forEach((d) => {
      const b = document.createElement('button');
      b.className = 'btn secondary focusable';
      b.dataset.day = d;
      b.textContent = d;
      b.onclick = () => renderDay(d);
      dayWrap.appendChild(b);
    });

    renderDay(days[0]);
  }

  // ---- MULTI-SCREEN ----
  function openMultiScreen() {
    showScreen('multiscreen');
    document.querySelectorAll('.ms-slot').forEach((slotEl) => {
      slotEl.onclick = () => {
        const idx = Number(slotEl.dataset.slot);
        openChannelPickerModal((ch) => {
          msSlots[idx] = ch;
          const v = $('ms-video-' + idx);
          $('ms-label-' + idx).textContent = ch.name;
          // Unmute only the most recently selected slot
          for (let i = 0; i < 4; i++) $('ms-video-' + i).muted = (i !== idx);
          XC_PLAYER.attachStream(v, XC_API.getLiveStreamUrl(ch));
        });
      };
    });
  }

  function openChannelPickerModal(onPick) {
    const list = XC_API.getState().liveStreams.slice(0, 100);
    openModal('Escolher Canal', (body) => {
      list.forEach((ch) => {
        const btn = document.createElement('button');
        btn.className = 'chan-item focusable';
        btn.textContent = ch.name;
        btn.onclick = () => {
          closeModal();
          onPick(ch);
        };
        body.appendChild(btn);
      });
    });
  }

  // ---- GLOBAL SEARCH ----
  function runGlobalSearch() {
    const q = ($('global-search-input').value || '').trim().toLowerCase();
    const wrap = $('search-results');
    wrap.innerHTML = '';
    if (!q) return;

    const st = XC_API.getState();
    const results = [];
    st.liveStreams.forEach((c) => {
      if ((c.name || '').toLowerCase().includes(q)) results.push({ kind: 'live', item: c });
    });
    st.vodStreams.forEach((v) => {
      if ((v.name || '').toLowerCase().includes(q)) results.push({ kind: 'vod', item: v });
    });
    st.seriesList.forEach((s) => {
      if ((s.name || '').toLowerCase().includes(q)) results.push({ kind: 'series', item: s });
    });

    if (!results.length) {
      wrap.innerHTML = '<p class="muted">Nenhum resultado encontrado.</p>';
      return;
    }

    results.slice(0, 60).forEach((r) => {
      const btn = document.createElement('button');
      btn.className = 'chan-item focusable';
      const icon = r.kind === 'live' ? '📺' : (r.kind === 'vod' ? '🎬' : '🎞️');
      btn.innerHTML = `<span>${icon}</span><span class="chan-name">${escapeHtml(r.item.name)}</span>`;
      btn.onclick = () => {
        if (r.kind === 'live') playLiveFullscreen(r.item);
        else openDetails(r.kind, r.item);
      };
      wrap.appendChild(btn);
    });
  }

  // ---- FAVORITES & HISTORY ----
  function openFavoritesScreen() {
    const favWrap = $('fav-items-list');
    const histWrap = $('history-items-list');
    favWrap.innerHTML = '';
    histWrap.innerHTML = '';

    const favs = XC_STORAGE.getFavorites();
    if (!favs.length) favWrap.innerHTML = '<p class="muted">Nenhum favorito salvo.</p>';
    favs.forEach((f) => {
      const btn = document.createElement('button');
      btn.className = 'chan-item focusable';
      btn.textContent = `${f.type === 'live' ? '📺' : '🎬'} ${f.name}`;
      btn.onclick = () => openFullscreenPlayer({
        type: f.type, id: f.id, title: f.name, subtitle: 'Favorito',
        url: f.url, isLive: f.type === 'live', resumeKey: f.type + '_' + f.id
      });
      favWrap.appendChild(btn);
    });

    const hist = XC_STORAGE.getHistory();
    if (!hist.length) histWrap.innerHTML = '<p class="muted">Nenhum item assistido recentemente.</p>';
    hist.forEach((h) => {
      const btn = document.createElement('button');
      btn.className = 'chan-item focusable';
      btn.textContent = `${h.type === 'live' ? '📺' : '🎬'} ${h.name}`;
      btn.onclick = () => openFullscreenPlayer({
        type: h.type, id: h.id, title: h.name, subtitle: 'Recente',
        url: h.url, isLive: h.type === 'live', resumeKey: h.type + '_' + h.id
      });
      histWrap.appendChild(btn);
    });

    showScreen('favorites');
  }

  // ---- ACCOUNT STATUS ----
  function openAccountScreen() {
    const st = XC_API.getState();
    const ui = (st.accountInfo && st.accountInfo.user_info) || {};
    const si = (st.accountInfo && st.accountInfo.server_info) || {};
    const expStr = ui.exp_date ? new Date(Number(ui.exp_date) * 1000).toLocaleString(XC_I18N.getLang()) : 'Ilimitado / N/A';

    $('account-info-card').innerHTML = `
      <div class="info-row"><span>Usuário</span><strong>${escapeHtml(ui.username || '-')}</strong></div>
      <div class="info-row"><span>Status</span><strong style="color:var(--success)">${escapeHtml(ui.status || 'Active')}</strong></div>
      <div class="info-row"><span>Expiração</span><strong>${escapeHtml(expStr)}</strong></div>
      <div class="info-row"><span>Conexões Ativas / Máx.</span><strong>${escapeHtml(ui.active_cons || '0')} / ${escapeHtml(ui.max_connections || '1')}</strong></div>
      <div class="info-row"><span>Servidor</span><strong>${escapeHtml(si.url || (st.profile && st.profile.server) || '-')}</strong></div>
      <div class="info-row"><span>Total de Conteúdo</span><strong>${st.liveStreams.length} canais • ${st.vodStreams.length} filmes • ${st.seriesList.length} séries</strong></div>
    `;
    showScreen('account');
  }

  // ---- SETTINGS ----
  function renderSettings() {
    const s = XC_STORAGE.getSettings();
    $('set-stream-format').textContent = s.streamFormat.toUpperCase();
    $('set-language').textContent = s.language;
    $('set-epg-offset').textContent = `${s.epgOffsetHours >= 0 ? '+' : ''}${s.epgOffsetHours}h`;
    $('set-auto-next').textContent = s.autoPlayNextEpisode ? 'Ativado' : 'Desativado';
    $('set-resume-launch').textContent = s.resumeOnLaunch ? 'Ativado' : 'Desativado';
    $('set-parental-pin').textContent = s.parentalPin ? 'Ativado (****)' : 'Desativado';
  }

  // ---- FULLSCREEN PLAYER & OSD ----
  function showOsdTemporarily() {
    const osd = $('player-osd');
    osd.classList.remove('osd-hidden');
    clearTimeout(osdTimer);
    osdTimer = setTimeout(() => osd.classList.add('osd-hidden'), 5000);
  }

  function openFullscreenPlayer(meta) {
    cancelNextEpisodeOverlay();
    showScreen('player');
    XC_PLAYER.playMain(meta);
    $('osd-playpause').textContent = '⏸ Pausar';
    showOsdTemporarily();

    // Persist active playback session so reopening the app returns right here
    const activeProfile = XC_API.getState().profile;
    if (activeProfile && meta && meta.url) {
      const serializableMeta = Object.assign({}, meta);
      delete serializableMeta.onEnded;
      XC_STORAGE.saveLastSession({
        mode: 'player',
        profileId: activeProfile.id,
        meta: serializableMeta
      });
    }

    clearInterval(playerProgressTimer);
    playerProgressTimer = setInterval(() => {
      const v = $('main-video');
      if (isFinite(v.duration) && v.duration > 0) {
        $('osd-time-cur').textContent = formatTime(v.currentTime);
        $('osd-time-dur').textContent = formatTime(v.duration);
        $('osd-progress-fill').style.width = `${(v.currentTime / v.duration) * 100}%`;
      }
    }, 500);
  }

  function zapChannel(delta) {
    const pool = getActiveLivePool();
    if (!pool.length) return;

    if (currentScreen === 'player') {
      const meta = XC_PLAYER.getMainMeta();
      if (!meta || !meta.isLive) return;
      const idx = pool.findIndex((c) => String(c.stream_id) === String(meta.id));
      const baseIdx = idx >= 0 ? idx : 0;
      const nextIdx = (baseIdx + delta + pool.length) % pool.length;
      const nextCh = pool[nextIdx];
      selectedLiveStream = nextCh;
      playLiveFullscreen(nextCh);
      return;
    }

    if (currentScreen === 'live') {
      const idx = selectedLiveStream
        ? pool.findIndex((c) => String(c.stream_id) === String(selectedLiveStream.stream_id))
        : -1;
      const nextIdx = idx >= 0 ? (idx + delta + pool.length) % pool.length : 0;
      const nextCh = pool[nextIdx];
      selectLiveChannel(nextCh);
    }
  }

  // ---- Wire Events & Boot ----
  function bindEvents() {
    // Login tabs
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.onclick = () => {
        document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        const isM3u = btn.dataset.tab === 'm3u';
        $('form-xtream').classList.toggle('hidden', isM3u);
        $('form-m3u').classList.toggle('hidden', !isM3u);
      };
    });

    $('btn-login-connect').onclick = () => {
      const isM3u = $('tab-m3u').classList.contains('active');
      if (isM3u) {
        const url = $('m3u-url').value.trim();
        if (!url) {
          $('login-error').textContent = 'Informe a URL da playlist M3U.';
          $('login-error').classList.remove('hidden');
          return;
        }
        const profile = XC_STORAGE.saveProfile({
          type: 'm3u',
          name: $('m3u-name').value.trim() || 'Playlist M3U',
          m3uUrl: url,
          epgUrl: $('m3u-epg').value.trim()
        });
        renderProfiles();
        connectWithProfile(profile);
      } else {
        const server = $('xc-server').value.trim();
        const username = $('xc-user').value.trim();
        const password = $('xc-pass').value.trim();
        if (!server || !username || !password) {
          $('login-error').textContent = 'Preencha Servidor, Usuário e Senha.';
          $('login-error').classList.remove('hidden');
          return;
        }
        const profile = XC_STORAGE.saveProfile({
          type: 'xtream',
          name: $('xc-name').value.trim() || username,
          server,
          username,
          password
        });
        renderProfiles();
        connectWithProfile(profile);
      }
    };

    $('btn-login-demo').onclick = () => connectWithProfile({ id: 'demo', type: 'demo', name: 'Modo Demonstração' });

    // Dashboard tiles
    document.querySelectorAll('.dash-card').forEach((card) => {
      card.onclick = () => {
        const act = card.dataset.action;
        if (act === 'live') openLiveScreen();
        else if (act === 'vod') openCatalogScreen('vod');
        else if (act === 'series') openCatalogScreen('series');
        else if (act === 'epg') openEpgScreen();
        else if (act === 'catchup') openCatchupScreen();
        else if (act === 'multiscreen') openMultiScreen();
        else if (act === 'favorites') openFavoritesScreen();
        else if (act === 'account') openAccountScreen();
        else if (act === 'settings') { renderSettings(); showScreen('settings'); }
      };
    });

    $('btn-dash-search').onclick = () => { $('search-results').innerHTML = ''; showScreen('search'); };
    $('btn-dash-refresh').onclick = () => {
      const p = XC_API.getState().profile;
      if (p) connectWithProfile(p);
    };
    $('btn-dash-profiles').onclick = () => { renderProfiles(); showScreen('login'); };

    // Back buttons
    document.querySelectorAll('.btn-back').forEach((btn) => {
      btn.onclick = () => goBack();
    });

    // Live actions
    $('live-filter-input').oninput = () => renderLiveChannels();
    $('btn-live-fullscreen').onclick = () => playLiveFullscreen(selectedLiveStream);
    $('btn-live-fav').onclick = () => {
      if (!selectedLiveStream) return;
      const added = XC_STORAGE.toggleFavorite({
        type: 'live',
        id: selectedLiveStream.stream_id,
        name: selectedLiveStream.name,
        icon: selectedLiveStream.stream_icon,
        url: XC_API.getLiveStreamUrl(selectedLiveStream)
      });
      $('btn-live-fav').textContent = added ? '★ Remover Favorito' : '⭐ Favorito';
      refreshDashboardStats();
      showToast(added ? 'Adicionado aos favoritos' : 'Removido dos favoritos');
    };

    // Catalog filter
    $('catalog-filter-input').oninput = () => renderCatalogGrid();

    // Details actions
    $('btn-details-play').onclick = () => {
      if (!currentDetailsItem || currentDetailsItem.type !== 'vod') return;
      const v = currentDetailsItem.item;
      const url = XC_API.getVodStreamUrl(v);
      XC_STORAGE.addHistory({ type: 'vod', id: v.stream_id, name: v.name, icon: v.stream_icon, url });
      openFullscreenPlayer({
        type: 'vod', id: v.stream_id, title: v.name, subtitle: 'Filme (VOD)',
        url, isLive: false, resumeKey: 'vod_' + v.stream_id
      });
    };

    $('btn-details-fav').onclick = () => {
      if (!currentDetailsItem) return;
      const { type, item } = currentDetailsItem;
      const id = type === 'vod' ? item.stream_id : item.series_id;
      const added = XC_STORAGE.toggleFavorite({
        type, id, name: item.name, icon: item.stream_icon || item.cover || '',
        url: type === 'vod' ? XC_API.getVodStreamUrl(item) : ''
      });
      $('btn-details-fav').textContent = added ? '★ Remover Favorito' : '⭐ Favorito';
      refreshDashboardStats();
      showToast(added ? 'Adicionado aos favoritos' : 'Removido dos favoritos');
    };

    // Search
    $('btn-run-search').onclick = runGlobalSearch;
    $('global-search-input').onkeydown = (e) => { if (e.keyCode === 13) runGlobalSearch(); };

    // Settings
    $('set-stream-format').onclick = () => {
      const cur = XC_STORAGE.getSettings().streamFormat;
      XC_STORAGE.updateSettings({ streamFormat: cur === 'm3u8' ? 'ts' : 'm3u8' });
      renderSettings();
      showToast('Formato de stream atualizado');
    };

    $('set-language').onclick = () => {
      const langs = XC_I18N.languages;
      const cur = XC_STORAGE.getSettings().language;
      const next = langs[(langs.indexOf(cur) + 1) % langs.length];
      XC_STORAGE.updateSettings({ language: next });
      XC_I18N.setLang(next);
      renderSettings();
    };

    $('set-epg-offset').onclick = () => {
      const cur = XC_STORAGE.getSettings().epgOffsetHours;
      const next = cur >= 6 ? -6 : cur + 1;
      XC_STORAGE.updateSettings({ epgOffsetHours: next });
      renderSettings();
    };

    $('set-auto-next').onclick = () => {
      const cur = XC_STORAGE.getSettings().autoPlayNextEpisode;
      XC_STORAGE.updateSettings({ autoPlayNextEpisode: !cur });
      renderSettings();
      showToast(!cur ? 'Próximo episódio automático ativado' : 'Próximo episódio automático desativado');
    };

    $('set-resume-launch').onclick = () => {
      const cur = XC_STORAGE.getSettings().resumeOnLaunch;
      XC_STORAGE.updateSettings({ resumeOnLaunch: !cur });
      renderSettings();
      showToast(!cur ? 'Retomar ao abrir ativado' : 'Retomar ao abrir desativado');
    };

    $('set-parental-pin').onclick = () => {
      openModal('Definir PIN Parental (deixe vazio para desativar)', (body) => {
        const inp = document.createElement('input');
        inp.type = 'password';
        inp.maxLength = 4;
        inp.placeholder = 'Ex: 1234';
        inp.className = 'input-field focusable';
        const btn = document.createElement('button');
        btn.className = 'btn primary focusable';
        btn.textContent = 'Salvar PIN';
        btn.onclick = () => {
          XC_STORAGE.updateSettings({ parentalPin: inp.value.trim() });
          renderSettings();
          closeModal();
          showToast(inp.value.trim() ? 'Controle parental ativado' : 'Controle parental desativado');
        };
        body.appendChild(inp);
        body.appendChild(btn);
      });
    };

    $('set-clear-cache').onclick = () => {
      XC_STORAGE.clearHistory();
      showToast('Histórico e posições de reprodução limpos');
    };

    // EPG timeline window controls
    $('epg-prev-window').onclick = () => { epgWindowStartMs -= 2 * 3600000; renderEpgTimeline(); };
    $('epg-now-window').onclick = () => {
      epgWindowStartMs = Math.floor(Date.now() / 1800000) * 1800000 - 3600000;
      renderEpgTimeline();
    };
    $('epg-next-window').onclick = () => { epgWindowStartMs += 2 * 3600000; renderEpgTimeline(); };

    // Player OSD controls
    $('screen-player').onmousemove = showOsdTemporarily;
    $('screen-player').onclick = showOsdTemporarily;
    $('osd-playpause').onclick = () => { XC_PLAYER.togglePlayPause(); showOsdTemporarily(); };
    $('osd-rw').onclick = () => { XC_PLAYER.seekBy(-30); showOsdTemporarily(); };
    $('osd-ff').onclick = () => { XC_PLAYER.seekBy(30); showOsdTemporarily(); };
    $('osd-prev').onclick = () => {
      const meta = XC_PLAYER.getMainMeta();
      if (meta && meta.type === 'episode' && Array.isArray(meta.episodeQueue) && meta.episodeIndex > 0) {
        playEpisodeFromQueue(meta.episodeQueue, meta.episodeIndex - 1);
      } else {
        zapChannel(-1);
      }
    };
    $('osd-next').onclick = () => {
      const meta = XC_PLAYER.getMainMeta();
      if (meta && meta.type === 'episode' && Array.isArray(meta.episodeQueue) && meta.episodeIndex + 1 < meta.episodeQueue.length) {
        playEpisodeFromQueue(meta.episodeQueue, meta.episodeIndex + 1);
      } else {
        zapChannel(1);
      }
    };

    $('btn-next-ep-now').onclick = () => {
      const target = pendingNextEp;
      cancelNextEpisodeOverlay();
      if (target) playEpisodeFromQueue(target.queue, target.index);
    };
    $('btn-next-ep-cancel').onclick = () => {
      cancelNextEpisodeOverlay();
      showToast('Auto-avanço cancelado');
    };

    // Save exact playback position when LG webOS hides/closes the app
    const flushStateOnHide = () => {
      XC_PLAYER.saveCurrentProgress();
    };
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) flushStateOnHide();
    });
    window.addEventListener('pagehide', flushStateOnHide);
    window.addEventListener('beforeunload', flushStateOnHide);

    $('osd-audio').onclick = () => {
      const tracks = XC_PLAYER.getAudioTracks();
      if (!tracks.length) {
        showToast('Stream com faixa de áudio única');
        return;
      }
      openModal('Selecionar Faixa de Áudio', (body) => {
        tracks.forEach((t) => {
          const btn = document.createElement('button');
          btn.className = 'chan-item focusable' + (t.active ? ' selected' : '');
          btn.textContent = (t.active ? '🔊 ' : '   ') + t.label;
          btn.onclick = () => {
            XC_PLAYER.setAudioTrack(t.index);
            closeModal();
            showToast('Áudio: ' + t.label);
          };
          body.appendChild(btn);
        });
      });
    };

    $('osd-subs').onclick = () => {
      const tracks = XC_PLAYER.getSubtitleTracks();
      if (!tracks.length) {
        showToast('Nenhuma legenda embutida neste stream');
        return;
      }
      openModal('Selecionar Legendas', (body) => {
        const offBtn = document.createElement('button');
        offBtn.className = 'chan-item focusable';
        offBtn.textContent = '✕ Desativar Legendas';
        offBtn.onclick = () => {
          XC_PLAYER.setSubtitleTrack(-1);
          closeModal();
          showToast('Legendas desativadas');
        };
        body.appendChild(offBtn);

        tracks.forEach((t) => {
          const btn = document.createElement('button');
          btn.className = 'chan-item focusable' + (t.active ? ' selected' : '');
          btn.textContent = (t.active ? '💬 ' : '   ') + t.label;
          btn.onclick = () => {
            XC_PLAYER.setSubtitleTrack(t.index);
            closeModal();
            showToast('Legenda: ' + t.label);
          };
          body.appendChild(btn);
        });
      });
    };
    $('osd-quality').onclick = () => {
      const levels = XC_PLAYER.getQualityLevels();
      if (!levels.length) {
        showToast('Stream com qualidade única (adaptativa nativa)');
        return;
      }
      openModal('Qualidade de Vídeo (4K / ABR)', (body) => {
        const autoBtn = document.createElement('button');
        autoBtn.className = 'chan-item focusable';
        autoBtn.textContent = '⚡ Automático (Melhor qualidade disponível)';
        autoBtn.onclick = () => {
          XC_PLAYER.setQualityLevel(-1);
          closeModal();
          showToast('Qualidade: Automático');
        };
        body.appendChild(autoBtn);

        levels.slice().reverse().forEach((lvl) => {
          const btn = document.createElement('button');
          btn.className = 'chan-item focusable' + (lvl.active ? ' selected' : '');
          btn.textContent = (lvl.active ? '● ' : '') + lvl.label;
          btn.onclick = () => {
            XC_PLAYER.setQualityLevel(lvl.index);
            closeModal();
            showToast('Qualidade: ' + lvl.label);
          };
          body.appendChild(btn);
        });
      });
    };
    $('osd-aspect').onclick = () => { showToast(XC_PLAYER.cycleAspect()); showOsdTemporarily(); };
    $('osd-back').onclick = () => goBack();

    $('modal-close').onclick = closeModal;

    // Remote Navigation
    XC_NAV.init({
      onBack: () => {
        if (channelNumBuffer) {
          clearChannelNumOverlay();
          return;
        }
        goBack();
      },
      onDigit: handleChannelDigit,
      onKeyIntercept: (code) => {
        // Confirm numeric channel immediately on OK/Enter
        if (channelNumBuffer && code === XC_NAV.KEYS.ENTER) {
          commitChannelNumInput();
          return true;
        }

        // In fullscreen Live TV when OSD is hidden: Up/Down changes channel directly, OK/Left/Right shows OSD
        if (currentScreen === 'player') {
          // Allow direct OK/Left/Right navigation on Next Episode overlay buttons
          if (!$('next-ep-overlay').classList.contains('hidden')) {
            return false;
          }
          const osdHidden = $('player-osd').classList.contains('osd-hidden');
          const meta = XC_PLAYER.getMainMeta();
          if (osdHidden) {
            if (meta && meta.isLive && code === XC_NAV.KEYS.UP) {
              zapChannel(1);
              return true;
            }
            if (meta && meta.isLive && code === XC_NAV.KEYS.DOWN) {
              zapChannel(-1);
              return true;
            }
            if ([XC_NAV.KEYS.ENTER, XC_NAV.KEYS.LEFT, XC_NAV.KEYS.RIGHT, XC_NAV.KEYS.UP, XC_NAV.KEYS.DOWN].includes(code)) {
              showOsdTemporarily();
              XC_NAV.focusElement($('osd-playpause'));
              return true;
            }
          } else {
            showOsdTemporarily();
          }
        }
        return false;
      },
      onMediaKey: (code) => {
        if (code === XC_NAV.KEYS.GUIDE) {
          if (XC_API.getState().liveStreams.length) openEpgScreen();
          return;
        }
        if (code === XC_NAV.KEYS.CH_UP || code === XC_NAV.KEYS.PAGE_UP) {
          zapChannel(1);
          return;
        }
        if (code === XC_NAV.KEYS.CH_DOWN || code === XC_NAV.KEYS.PAGE_DOWN) {
          zapChannel(-1);
          return;
        }
        if (currentScreen !== 'player') return;
        showOsdTemporarily();
        if (code === XC_NAV.KEYS.PLAY || code === XC_NAV.KEYS.PAUSE) XC_PLAYER.togglePlayPause();
        else if (code === XC_NAV.KEYS.STOP) goBack();
        else if (code === XC_NAV.KEYS.REWIND) XC_PLAYER.seekBy(-30);
        else if (code === XC_NAV.KEYS.FAST_FORWARD) XC_PLAYER.seekBy(30);
      }
    });
  }

  function boot() {
    const settings = XC_STORAGE.getSettings();
    XC_I18N.setLang(settings.language);
    updateClocks();
    setInterval(updateClocks, 15000);
    bindEvents();
    renderProfiles();

    const activeProfile = XC_STORAGE.getActiveProfile();
    if (activeProfile) {
      connectWithProfile(Object.assign({}, activeProfile, { _autoBoot: true }));
    } else {
      setTimeout(() => showScreen('login', false), 600);
    }
  }

  window.addEventListener('DOMContentLoaded', boot);
})();
