window.XC_API = (function () {
  let state = {
    mode: null, // 'xtream' | 'm3u' | 'demo'
    profile: null,
    accountInfo: null,
    liveCategories: [],
    liveStreams: [],
    vodCategories: [],
    vodStreams: [],
    seriesCategories: [],
    seriesList: [],
    epgMap: {} // channelId/streamId -> [{ title, desc, startMs, endMs, start, end }]
  };

  function cleanBaseUrl(url) {
    return (url || '').trim().replace(/\/+$/, '');
  }

  async function fetchJson(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json();
  }

  async function fetchText(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.text();
  }

  function decodeBase64Utf8(str) {
    if (!str) return '';
    try {
      const bin = atob(str);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new TextDecoder('utf-8').decode(bytes);
    } catch (_) {
      return str;
    }
  }

  function getOffsetMs() {
    const hrs = (window.XC_STORAGE && XC_STORAGE.getSettings().epgOffsetHours) || 0;
    return hrs * 3600000;
  }

  function fmtHHMM(ms) {
    const d = new Date(ms);
    return d.toTimeString().slice(0, 5);
  }

  // Parse XMLTV timestamp "20261129183000 +0000" -> epoch ms
  function parseXmltvTime(str) {
    if (!str) return 0;
    const m = String(str).trim().match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\s*([+-]\d{2})(\d{2}))?/);
    if (!m) return 0;
    const [, y, mo, d, h, mi, s, tzH, tzM] = m;
    const iso = tzH
      ? `${y}-${mo}-${d}T${h}:${mi}:${s}${tzH}:${tzM}`
      : `${y}-${mo}-${d}T${h}:${mi}:${s}Z`;
    const ms = Date.parse(iso);
    return isNaN(ms) ? 0 : ms + getOffsetMs();
  }

  // Parse Xtream timestamp ("2026-11-29 18:30:00" or unix seconds)
  function parseXtreamTime(str, unixSec) {
    if (unixSec && !isNaN(Number(unixSec))) {
      return Number(unixSec) * 1000 + getOffsetMs();
    }
    if (!str) return 0;
    const ms = Date.parse(String(str).replace(' ', 'T'));
    return isNaN(ms) ? 0 : ms + getOffsetMs();
  }

  // Parse full XMLTV document into state.epgMap
  function parseXmltvDocument(xmlText) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlText, 'text/xml');
    const progs = doc.getElementsByTagName('programme');
    const map = {};
    const now = Date.now();
    const minWindow = now - 86400000 * 3; // keep 3 days back for Catch-up
    const maxWindow = now + 86400000 * 2; // keep 2 days ahead

    for (let i = 0; i < progs.length; i++) {
      const p = progs[i];
      const chId = p.getAttribute('channel');
      if (!chId) continue;
      const startMs = parseXmltvTime(p.getAttribute('start'));
      const endMs = parseXmltvTime(p.getAttribute('stop'));
      if (!startMs || !endMs || endMs < minWindow || startMs > maxWindow) continue;

      const titleEl = p.getElementsByTagName('title')[0];
      const descEl = p.getElementsByTagName('desc')[0];
      if (!map[chId]) map[chId] = [];
      map[chId].push({
        title: titleEl ? titleEl.textContent.trim() : 'Sem título',
        desc: descEl ? descEl.textContent.trim() : '',
        startMs,
        endMs,
        start: fmtHHMM(startMs),
        end: fmtHHMM(endMs)
      });
    }

    Object.keys(map).forEach((k) => map[k].sort((a, b) => a.startMs - b.startMs));
    return map;
  }

  // ---- XTREAM CODES API (mirrors XCUpdateContents) ----
  async function connectXtream(profile, onProgress) {
    const base = cleanBaseUrl(profile.server);
    const u = encodeURIComponent(profile.username);
    const p = encodeURIComponent(profile.password);
    const apiBase = `${base}/player_api.php?username=${u}&password=${p}`;

    if (onProgress) onProgress('Autenticando no servidor Xtream Codes...');
    const auth = await fetchJson(apiBase);
    if (!auth || !auth.user_info || String(auth.user_info.auth) === '0') {
      throw new Error('Credenciais inválidas ou conta inativa.');
    }

    state.mode = 'xtream';
    state.profile = profile;
    state.accountInfo = auth;

    if (onProgress) onProgress('Carregando categorias, canais, VOD e séries...');
    const [liveCats, liveStreams, vodCats, vodStreams, seriesCats, seriesList] = await Promise.all([
      fetchJson(`${apiBase}&action=get_live_categories`).catch(() => []),
      fetchJson(`${apiBase}&action=get_live_streams`).catch(() => []),
      fetchJson(`${apiBase}&action=get_vod_categories`).catch(() => []),
      fetchJson(`${apiBase}&action=get_vod_streams`).catch(() => []),
      fetchJson(`${apiBase}&action=get_series_categories`).catch(() => []),
      fetchJson(`${apiBase}&action=get_series`).catch(() => [])
    ]);

    state.liveCategories = Array.isArray(liveCats) ? liveCats : [];
    state.liveStreams = Array.isArray(liveStreams) ? liveStreams : [];
    state.vodCategories = Array.isArray(vodCats) ? vodCats : [];
    state.vodStreams = Array.isArray(vodStreams) ? vodStreams : [];
    state.seriesCategories = Array.isArray(seriesCats) ? seriesCats : [];
    state.seriesList = Array.isArray(seriesList) ? seriesList : [];
    state.epgMap = {};

    return state;
  }

  function getLiveStreamUrl(stream) {
    if (stream.direct_url) return stream.direct_url;
    if (state.mode !== 'xtream' || !state.profile) return '';
    const base = cleanBaseUrl(state.profile.server);
    const ext = (XC_STORAGE.getSettings().streamFormat || 'm3u8');
    return `${base}/live/${encodeURIComponent(state.profile.username)}/${encodeURIComponent(state.profile.password)}/${stream.stream_id}.${ext}`;
  }

  // Xtream Codes Catch-up / Timeshift URL builder
  function getCatchupStreamUrl(stream, program) {
    if (program && program.direct_url) return program.direct_url;
    if (stream && stream.demo_catchup_url) return stream.demo_catchup_url;
    if (state.mode !== 'xtream' || !state.profile || !program) return '';
    const base = cleanBaseUrl(state.profile.server);
    const ext = (XC_STORAGE.getSettings().streamFormat || 'm3u8');
    const durationMin = Math.max(1, Math.round(((program.endMs || 0) - (program.startMs || 0)) / 60000));
    const d = new Date(program.startMs);
    const pad = (n) => (n < 10 ? '0' + n : '' + n);
    const startParam = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}:${pad(d.getHours())}-${pad(d.getMinutes())}`;
    return `${base}/timeshift/${encodeURIComponent(state.profile.username)}/${encodeURIComponent(state.profile.password)}/${durationMin}/${startParam}/${stream.stream_id}.${ext}`;
  }

  function getCatchupChannels() {
    return state.liveStreams.filter((ch) => Number(ch.tv_archive) === 1 || Number(ch.tv_archive_duration) > 0 || ch.has_catchup);
  }

  function getVodStreamUrl(vod) {
    if (vod.direct_url) return vod.direct_url;
    if (state.mode !== 'xtream' || !state.profile) return '';
    const base = cleanBaseUrl(state.profile.server);
    const ext = vod.container_extension || 'mp4';
    return `${base}/movie/${encodeURIComponent(state.profile.username)}/${encodeURIComponent(state.profile.password)}/${vod.stream_id}.${ext}`;
  }

  function getEpisodeStreamUrl(ep) {
    if (ep.direct_url) return ep.direct_url;
    if (state.mode !== 'xtream' || !state.profile) return '';
    const base = cleanBaseUrl(state.profile.server);
    const ext = ep.container_extension || 'mp4';
    return `${base}/series/${encodeURIComponent(state.profile.username)}/${encodeURIComponent(state.profile.password)}/${ep.id}.${ext}`;
  }

  async function fetchVodInfo(vodId) {
    if (state.mode !== 'xtream') return null;
    const base = cleanBaseUrl(state.profile.server);
    const u = encodeURIComponent(state.profile.username);
    const p = encodeURIComponent(state.profile.password);
    return fetchJson(`${base}/player_api.php?username=${u}&password=${p}&action=get_vod_info&vod_id=${vodId}`).catch(() => null);
  }

  async function fetchSeriesInfo(seriesId) {
    if (state.mode === 'demo') {
      const s = state.seriesList.find((x) => String(x.series_id) === String(seriesId));
      return s ? s._demoInfo : null;
    }
    if (state.mode !== 'xtream') return null;
    const base = cleanBaseUrl(state.profile.server);
    const u = encodeURIComponent(state.profile.username);
    const p = encodeURIComponent(state.profile.password);
    return fetchJson(`${base}/player_api.php?username=${u}&password=${p}&action=get_series_info&series_id=${seriesId}`).catch(() => null);
  }

  // Full channel EPG (supports past programs for Catch-up + future for Timeline)
  async function fetchChannelEpg(channel, fullTable) {
    const streamId = String(channel.stream_id || channel);
    const epgId = channel.epg_channel_id ? String(channel.epg_channel_id) : '';

    if (state.epgMap[streamId] && state.epgMap[streamId].length) return state.epgMap[streamId];
    if (epgId && state.epgMap[epgId] && state.epgMap[epgId].length) return state.epgMap[epgId];

    if (state.mode !== 'xtream' || !state.profile) return [];

    const base = cleanBaseUrl(state.profile.server);
    const u = encodeURIComponent(state.profile.username);
    const p = encodeURIComponent(state.profile.password);
    const action = fullTable ? 'get_simple_data_table' : 'get_short_epg';
    const extra = fullTable ? '' : '&limit=12';

    const data = await fetchJson(`${base}/player_api.php?username=${u}&password=${p}&action=${action}&stream_id=${streamId}${extra}`).catch(() => null);
    if (!data || !Array.isArray(data.epg_listings)) return [];

    const parsed = data.epg_listings.map((item) => {
      const startMs = parseXtreamTime(item.start, item.start_timestamp);
      const endMs = parseXtreamTime(item.end, item.stop_timestamp);
      return {
        id: item.id || '',
        title: decodeBase64Utf8(item.title),
        desc: decodeBase64Utf8(item.description),
        startMs,
        endMs,
        start: startMs ? fmtHHMM(startMs) : (item.start || ''),
        end: endMs ? fmtHHMM(endMs) : (item.end || ''),
        hasArchive: Number(item.has_archive) === 1
      };
    }).filter((x) => x.startMs > 0 && x.endMs > x.startMs);

    state.epgMap[streamId] = parsed;
    return parsed;
  }

  async function fetchShortEpg(streamId) {
    return fetchChannelEpg({ stream_id: streamId }, false);
  }

  // ---- M3U PLAYLIST PARSER (mirrors M3UUpdateContents + XMLTV EPG) ----
  function parseM3U(text) {
    const lines = text.split(/\r?\n/);
    const liveCatsMap = new Map();
    const vodCatsMap = new Map();
    const liveStreams = [];
    const vodStreams = [];

    let meta = null;
    let idx = 1;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      if (line.startsWith('#EXTINF:')) {
        const attr = {};
        const regex = /([a-zA-Z0-9_-]+)="([^"]*)"/g;
        let m;
        while ((m = regex.exec(line)) !== null) attr[m[1]] = m[2];
        const commaIdx = line.lastIndexOf(',');
        const name = commaIdx >= 0 ? line.slice(commaIdx + 1).trim() : 'Canal ' + idx;
        meta = {
          name,
          logo: attr['tvg-logo'] || '',
          epgId: attr['tvg-id'] || '',
          group: attr['group-title'] || 'Geral',
          catchupDays: Number(attr['catchup-days'] || attr['tvg-rec'] || 0)
        };
      } else if (!line.startsWith('#') && meta) {
        const isVod = /\.(mp4|mkv|avi|mov)(\?.*)?$/i.test(line);
        const catKey = meta.group;
        if (isVod) {
          if (!vodCatsMap.has(catKey)) {
            vodCatsMap.set(catKey, { category_id: 'mc_v_' + vodCatsMap.size, category_name: catKey });
          }
          vodStreams.push({
            stream_id: 'mv_' + idx,
            name: meta.name,
            stream_icon: meta.logo,
            category_id: vodCatsMap.get(catKey).category_id,
            direct_url: line
          });
        } else {
          if (!liveCatsMap.has(catKey)) {
            liveCatsMap.set(catKey, { category_id: 'mc_l_' + liveCatsMap.size, category_name: catKey });
          }
          liveStreams.push({
            num: idx,
            stream_id: 'ml_' + idx,
            epg_channel_id: meta.epgId,
            name: meta.name,
            stream_icon: meta.logo,
            category_id: liveCatsMap.get(catKey).category_id,
            tv_archive: meta.catchupDays > 0 ? 1 : 0,
            tv_archive_duration: meta.catchupDays,
            direct_url: line
          });
        }
        idx++;
        meta = null;
      }
    }

    return {
      liveCategories: Array.from(liveCatsMap.values()),
      liveStreams,
      vodCategories: Array.from(vodCatsMap.values()),
      vodStreams
    };
  }

  async function connectM3U(profile, onProgress) {
    if (onProgress) onProgress('Baixando playlist M3U...');
    const text = await fetchText(profile.m3uUrl);
    if (!text.includes('#EXTM3U')) {
      throw new Error('Arquivo M3U inválido (cabeçalho #EXTM3U não encontrado).');
    }
    if (onProgress) onProgress('Processando canais e categorias...');
    const parsed = parseM3U(text);

    state.mode = 'm3u';
    state.profile = profile;
    state.accountInfo = {
      user_info: {
        username: profile.name || 'Playlist M3U',
        status: 'Active',
        exp_date: null,
        active_cons: '1',
        max_connections: '1'
      },
      server_info: { url: profile.m3uUrl }
    };
    state.liveCategories = parsed.liveCategories;
    state.liveStreams = parsed.liveStreams;
    state.vodCategories = parsed.vodCategories;
    state.vodStreams = parsed.vodStreams;
    state.seriesCategories = [];
    state.seriesList = [];
    state.epgMap = {};

    if (profile.epgUrl) {
      try {
        if (onProgress) onProgress('Carregando guia XMLTV...');
        const xml = await fetchText(profile.epgUrl);
        state.epgMap = parseXmltvDocument(xml);
      } catch (_) {}
    }

    return state;
  }

  // ---- DEMO MODE (with 4K streams, full 12h EPG timeline & Catch-up!) ----
  function buildDemoTimeline(baseTitle, catchupUrl) {
    const now = Date.now();
    const hourStart = Math.floor(now / 3600000) * 3600000;
    const programs = [];
    const titles = [
      `${baseTitle} — Edição Anterior`,
      `${baseTitle} — Especial Reprise`,
      `${baseTitle} — Jornal 4K`,
      `${baseTitle} — Ao Vivo Agora`,
      `${baseTitle} — Sessão Ultra HD`,
      `${baseTitle} — Documentário HDR`,
      `${baseTitle} — Noite Cinema`
    ];
    for (let i = -3; i <= 3; i++) {
      const startMs = hourStart + i * 3600000;
      const endMs = startMs + 3600000;
      programs.push({
        id: 'dp_' + i,
        title: titles[i + 3],
        desc: 'Programação de demonstração compatível com Timeline XMLTV e Catch-up/Timeshift em LG webOS 4K.',
        startMs,
        endMs,
        start: fmtHHMM(startMs),
        end: fmtHHMM(endMs),
        hasArchive: i < 0,
        direct_url: i < 0 ? catchupUrl : ''
      });
    }
    return programs;
  }

  async function connectDemo(onProgress) {
    if (onProgress) onProgress('Carregando canais 4K, EPG e Catch-up de demonstração...');
    state.mode = 'demo';
    state.profile = { id: 'demo', name: 'Modo Demonstração 4K', type: 'demo' };
    state.accountInfo = {
      user_info: {
        username: 'demo_webos_4k',
        status: 'Active',
        exp_date: String(Math.floor(Date.now() / 1000) + 86400 * 365),
        active_cons: '1',
        max_connections: '4'
      },
      server_info: { url: 'Public Open-Source 4K Demo Streams' }
    };

    state.liveCategories = [
      { category_id: 'd1', category_name: 'Demonstração HLS / Multi-Áudio' },
      { category_id: 'd2', category_name: 'Testes 4K / UHD' }
    ];

    state.liveStreams = [
      {
        num: 1,
        stream_id: 'demo_1',
        name: 'Mux Test Stream (HLS HD)',
        stream_icon: '',
        category_id: 'd1',
        tv_archive: 1,
        tv_archive_duration: 3,
        has_catchup: true,
        demo_catchup_url: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4',
        direct_url: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8'
      },
      {
        num: 2,
        stream_id: 'demo_2',
        name: 'Apple BipBop (Multi-Áudio & Legendas)',
        stream_icon: '',
        category_id: 'd1',
        tv_archive: 1,
        tv_archive_duration: 3,
        has_catchup: true,
        demo_catchup_url: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/TearsOfSteel.mp4',
        direct_url: 'https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_fmp4/master.m3u8'
      },
      {
        num: 3,
        stream_id: 'demo_3',
        name: 'Sintel HLS Stream (UHD / HD)',
        stream_icon: '',
        category_id: 'd2',
        tv_archive: 1,
        tv_archive_duration: 2,
        has_catchup: true,
        demo_catchup_url: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/Sintel.mp4',
        direct_url: 'https://bitdash-a.akamaihd.net/content/sintel/hls/playlist.m3u8'
      }
    ];

    state.vodCategories = [
      { category_id: 'dv1', category_name: 'Filmes Open Source' }
    ];

    state.vodStreams = [
      {
        stream_id: 'vod_1',
        name: 'Big Buck Bunny (1080p)',
        stream_icon: 'https://upload.wikimedia.org/wikipedia/commons/thumb/c/c5/Big_buck_bunny_poster_big.jpg/400px-Big_buck_bunny_poster_big.jpg',
        category_id: 'dv1',
        rating: '8.5',
        direct_url: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4',
        plot: 'Um coelho gigante enfrenta três roedores travessos na floresta. Curta-metragem open-source da Blender Foundation.'
      },
      {
        stream_id: 'vod_2',
        name: 'Tears of Steel (HD)',
        stream_icon: 'https://upload.wikimedia.org/wikipedia/commons/thumb/7/70/Tears_of_Steel_poster.jpg/400px-Tears_of_Steel_poster.jpg',
        category_id: 'dv1',
        rating: '8.1',
        direct_url: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/TearsOfSteel.mp4',
        plot: 'Em uma Amsterdã futurista, um grupo de cientistas e guerreiros tenta salvar o mundo de robôs destrutivos.'
      }
    ];

    state.seriesCategories = [
      { category_id: 'ds1', category_name: 'Séries Demo' }
    ];

    state.seriesList = [
      {
        series_id: 'ser_1',
        name: 'Blender Open Movies',
        cover: 'https://upload.wikimedia.org/wikipedia/commons/thumb/c/c5/Big_buck_bunny_poster_big.jpg/400px-Big_buck_bunny_poster_big.jpg',
        category_id: 'ds1',
        rating: '9.0',
        plot: 'Coleção de curtas open-source para teste de reprodução de séries no LG webOS 4K.',
        _demoInfo: {
          episodes: {
            '1': [
              { id: 'ep1', episode_num: 1, title: 'S01E01 - Big Buck Bunny', direct_url: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4' },
              { id: 'ep2', episode_num: 2, title: 'S01E02 - Elephants Dream', direct_url: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ElephantsDream.mp4' }
            ]
          }
        }
      }
    ];

    state.epgMap = {
      demo_1: buildDemoTimeline('Mux TV', 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4'),
      demo_2: buildDemoTimeline('BipBop UHD', 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/TearsOfSteel.mp4'),
      demo_3: buildDemoTimeline('Sintel Channel', 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/Sintel.mp4')
    };

    return state;
  }

  return {
    getState: () => state,
    connectXtream,
    connectM3U,
    connectDemo,
    getLiveStreamUrl,
    getCatchupStreamUrl,
    getCatchupChannels,
    getVodStreamUrl,
    getEpisodeStreamUrl,
    fetchVodInfo,
    fetchSeriesInfo,
    fetchChannelEpg,
    fetchShortEpg
  };
})();
