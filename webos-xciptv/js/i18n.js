window.XC_I18N = (function () {
  const dicts = {
    'pt-BR': {
      login_subtitle: 'Player IPTV compatível com Xtream Codes API e M3U',
      tab_xtream: 'Xtream Codes API',
      tab_m3u: 'Playlist M3U',
      profile_name: 'Nome do Perfil',
      server_url: 'URL do Servidor',
      username: 'Usuário',
      password: 'Senha',
      m3u_url: 'URL da Playlist (.m3u / .m3u8)',
      epg_url: 'URL do EPG XMLTV (opcional)',
      btn_connect: 'Conectar',
      btn_demo: 'Modo Demonstração',
      saved_profiles: 'Perfis Salvos',
      search: 'Buscar',
      refresh: 'Atualizar',
      profiles: 'Perfis',
      tile_live: 'TV ao Vivo',
      tile_vod: 'Filmes (VOD)',
      tile_series: 'Séries',
      tile_epg: 'Guia EPG',
      tile_epg_sub: 'Timeline horizontal',
      tile_catchup: 'Catch-up',
      tile_multi: 'Multi-Tela',
      tile_multi_sub: 'Até 4 canais',
      tile_favorites: 'Favoritos',
      tile_account: 'Minha Conta',
      tile_settings: 'Configurações',
      tile_settings_sub: 'Player, PIN, Idioma',
      back: 'Voltar',
      fullscreen: 'Tela Cheia',
      favorite: 'Favorito',
      play: 'Assistir'
    },
    'en': {
      login_subtitle: 'IPTV Player compatible with Xtream Codes API & M3U',
      tab_xtream: 'Xtream Codes API',
      tab_m3u: 'M3U Playlist',
      profile_name: 'Profile Name',
      server_url: 'Server URL',
      username: 'Username',
      password: 'Password',
      m3u_url: 'Playlist URL (.m3u / .m3u8)',
      epg_url: 'XMLTV EPG URL (optional)',
      btn_connect: 'Connect',
      btn_demo: 'Demo Mode',
      saved_profiles: 'Saved Profiles',
      search: 'Search',
      refresh: 'Refresh',
      profiles: 'Profiles',
      tile_live: 'Live TV',
      tile_vod: 'Movies (VOD)',
      tile_series: 'Series',
      tile_epg: 'EPG Guide',
      tile_epg_sub: 'Horizontal timeline',
      tile_catchup: 'Catch-up',
      tile_multi: 'Multi-Screen',
      tile_multi_sub: 'Up to 4 channels',
      tile_favorites: 'Favorites',
      tile_account: 'My Account',
      tile_settings: 'Settings',
      tile_settings_sub: 'Player, PIN, Language',
      back: 'Back',
      fullscreen: 'Fullscreen',
      favorite: 'Favorite',
      play: 'Watch'
    },
    'es': {
      login_subtitle: 'Reproductor IPTV compatible con Xtream Codes API y M3U',
      tab_xtream: 'Xtream Codes API',
      tab_m3u: 'Lista M3U',
      profile_name: 'Nombre del Perfil',
      server_url: 'URL del Servidor',
      username: 'Usuario',
      password: 'Contraseña',
      m3u_url: 'URL de la Lista (.m3u / .m3u8)',
      epg_url: 'URL de EPG XMLTV (opcional)',
      btn_connect: 'Conectar',
      btn_demo: 'Modo Demo',
      saved_profiles: 'Perfiles Guardados',
      search: 'Buscar',
      refresh: 'Actualizar',
      profiles: 'Perfiles',
      tile_live: 'TV en Vivo',
      tile_vod: 'Películas (VOD)',
      tile_series: 'Series',
      tile_epg: 'Guía EPG',
      tile_epg_sub: 'Línea de tiempo',
      tile_catchup: 'Catch-up',
      tile_multi: 'Multi-Pantalla',
      tile_multi_sub: 'Hasta 4 canales',
      tile_favorites: 'Favoritos',
      tile_account: 'Mi Cuenta',
      tile_settings: 'Configuración',
      tile_settings_sub: 'Reproductor, PIN, Idioma',
      back: 'Volver',
      fullscreen: 'Pantalla Completa',
      favorite: 'Favorito',
      play: 'Ver'
    }
  };

  let current = 'pt-BR';

  function setLang(lang) {
    current = dicts[lang] ? lang : 'pt-BR';
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const key = el.getAttribute('data-i18n');
      if (dicts[current][key]) el.textContent = dicts[current][key];
    });
  }

  function t(key) {
    return (dicts[current] && dicts[current][key]) || dicts['pt-BR'][key] || key;
  }

  return { setLang, t, languages: Object.keys(dicts), getLang: () => current };
})();
