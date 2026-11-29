window.XC_STORAGE = (function () {
  const KEYS = {
    PROFILES: 'xciptv_profiles_v1',
    ACTIVE_PROFILE: 'xciptv_active_profile_v1',
    FAVORITES: 'xciptv_favorites_v1',
    HISTORY: 'xciptv_history_v1',
    SETTINGS: 'xciptv_settings_v1',
    RESUME: 'xciptv_resume_v1',
    LAST_SESSION: 'xciptv_last_session_v1'
  };

  const DEFAULT_SETTINGS = {
    streamFormat: 'm3u8',
    language: 'pt-BR',
    epgOffsetHours: 0,
    parentalPin: '',
    autoPlayNextEpisode: true,
    resumeOnLaunch: true
  };

  function read(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function write(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val));
    } catch (_) {}
  }

  function getProfiles() {
    return read(KEYS.PROFILES, []);
  }

  function saveProfile(profile) {
    const list = getProfiles();
    const id = profile.id || ('p_' + Date.now());
    const entry = Object.assign({}, profile, { id, updatedAt: Date.now() });
    const idx = list.findIndex((p) => p.id === id);
    if (idx >= 0) list[idx] = entry;
    else list.unshift(entry);
    write(KEYS.PROFILES, list);
    write(KEYS.ACTIVE_PROFILE, id);
    return entry;
  }

  function deleteProfile(id) {
    const list = getProfiles().filter((p) => p.id !== id);
    write(KEYS.PROFILES, list);
    if (getActiveProfileId() === id) write(KEYS.ACTIVE_PROFILE, null);
  }

  function getActiveProfileId() {
    return read(KEYS.ACTIVE_PROFILE, null);
  }

  function setActiveProfileId(id) {
    write(KEYS.ACTIVE_PROFILE, id);
  }

  function getActiveProfile() {
    const id = getActiveProfileId();
    return getProfiles().find((p) => p.id === id) || null;
  }

  function getFavorites() {
    return read(KEYS.FAVORITES, []);
  }

  function isFavorite(type, id) {
    return getFavorites().some((f) => f.type === type && String(f.id) === String(id));
  }

  function toggleFavorite(item) {
    const list = getFavorites();
    const idx = list.findIndex((f) => f.type === item.type && String(f.id) === String(item.id));
    let added = false;
    if (idx >= 0) {
      list.splice(idx, 1);
    } else {
      list.unshift({
        type: item.type,
        id: String(item.id),
        name: item.name,
        icon: item.icon || '',
        url: item.url || '',
        ext: item.ext || ''
      });
      added = true;
    }
    write(KEYS.FAVORITES, list);
    return added;
  }

  function getHistory() {
    return read(KEYS.HISTORY, []);
  }

  function addHistory(item) {
    const list = getHistory().filter((h) => !(h.type === item.type && String(h.id) === String(item.id)));
    list.unshift({
      type: item.type,
      id: String(item.id),
      name: item.name,
      icon: item.icon || '',
      url: item.url || '',
      ext: item.ext || '',
      watchedAt: Date.now()
    });
    write(KEYS.HISTORY, list.slice(0, 40));
  }

  function clearHistory() {
    write(KEYS.HISTORY, []);
    write(KEYS.RESUME, {});
    write(KEYS.LAST_SESSION, null);
  }

  function getLastSession() {
    return read(KEYS.LAST_SESSION, null);
  }

  function saveLastSession(session) {
    write(KEYS.LAST_SESSION, session ? Object.assign({}, session, { savedAt: Date.now() }) : null);
  }

  function clearLastSession() {
    write(KEYS.LAST_SESSION, null);
  }

  function getResumePosition(key) {
    const map = read(KEYS.RESUME, {});
    return map[key] || 0;
  }

  function setResumePosition(key, seconds) {
    const map = read(KEYS.RESUME, {});
    if (seconds > 10) map[key] = Math.floor(seconds);
    else delete map[key];
    write(KEYS.RESUME, map);
  }

  function getSettings() {
    return Object.assign({}, DEFAULT_SETTINGS, read(KEYS.SETTINGS, {}));
  }

  function updateSettings(patch) {
    const next = Object.assign(getSettings(), patch);
    write(KEYS.SETTINGS, next);
    return next;
  }

  return {
    getProfiles,
    saveProfile,
    deleteProfile,
    getActiveProfile,
    setActiveProfileId,
    getFavorites,
    isFavorite,
    toggleFavorite,
    getHistory,
    addHistory,
    clearHistory,
    getResumePosition,
    setResumePosition,
    getLastSession,
    saveLastSession,
    clearLastSession,
    getSettings,
    updateSettings
  };
})();
