window.XC_PLAYER = (function () {
  const instances = new Map(); // videoEl -> Hls instance
  let mainMeta = null;
  let aspectIndex = 0;
  const aspects = ['', 'aspect-cover', 'aspect-fill', 'aspect-zoom'];
  let resumeTimer = null;

  function destroyHls(videoEl) {
    const hls = instances.get(videoEl);
    if (hls) {
      try { hls.destroy(); } catch (_) {}
      instances.delete(videoEl);
    }
  }

  function updateResolutionBadge(videoEl) {
    const badge = document.getElementById('osd-res-badge');
    if (!badge || !videoEl) return;
    const w = videoEl.videoWidth || 0;
    const h = videoEl.videoHeight || 0;
    if (!w || !h) {
      badge.classList.add('hidden');
      return;
    }
    badge.classList.remove('hidden', 'hd');
    if (w >= 3800 || h >= 2100) {
      badge.textContent = `4K UHD (${w}×${h})`;
    } else if (w >= 2500 || h >= 1400) {
      badge.textContent = `2K QHD (${w}×${h})`;
    } else if (w >= 1900 || h >= 1000) {
      badge.textContent = '1080p FHD';
      badge.classList.add('hd');
    } else if (w >= 1200 || h >= 700) {
      badge.textContent = '720p HD';
      badge.classList.add('hd');
    } else {
      badge.textContent = `${h}p SD`;
      badge.classList.add('hd');
    }
  }

  function attachStream(videoEl, url, opts) {
    opts = opts || {};
    destroyHls(videoEl);
    videoEl.pause();
    videoEl.removeAttribute('src');
    videoEl.load();

    if (!url) return;

    const isHls = /\.m3u8(\?.*)?$/i.test(url) || url.includes('/live/');
    const canNativeHls = videoEl.canPlayType('application/vnd.apple.mpegurl');

    // Optimized for 4K UHD LG webOS TVs:
    // - capLevelToPlayerSize: false ensures 2160p streams are NOT capped by a 1080p UI layer
    // - 120MB buffer accommodates high-bitrate 4K HEVC/H.264 streams
    if (isHls && window.Hls && window.Hls.isSupported()) {
      const hls = new window.Hls({
        enableWorker: true,
        lowLatencyMode: false,
        capLevelToPlayerSize: false,
        startLevel: -1,
        maxBufferLength: 45,
        maxMaxBufferLength: 90,
        maxBufferSize: 120 * 1000 * 1000,
        backBufferLength: 30
      });
      hls.loadSource(url);
      hls.attachMedia(videoEl);
      hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
        if (opts.startTime > 0) videoEl.currentTime = opts.startTime;
        videoEl.play().catch(() => {});
      });
      hls.on(window.Hls.Events.LEVEL_SWITCHED, () => {
        if (videoEl.id === 'main-video') updateResolutionBadge(videoEl);
      });
      hls.on(window.Hls.Events.ERROR, (_, data) => {
        if (data.fatal) {
          if (data.type === window.Hls.ErrorTypes.NETWORK_ERROR) {
            hls.startLoad();
          } else if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR) {
            hls.recoverMediaError();
          } else {
            destroyHls(videoEl);
            // Fallback to native webOS hardware media pipeline (supports 4K HEVC/HDR)
            videoEl.src = url;
            videoEl.play().catch(() => {});
          }
        }
      });
      instances.set(videoEl, hls);
    } else if (isHls && canNativeHls) {
      videoEl.src = url;
      videoEl.addEventListener('loadedmetadata', function onMeta() {
        videoEl.removeEventListener('loadedmetadata', onMeta);
        if (opts.startTime > 0) videoEl.currentTime = opts.startTime;
        videoEl.play().catch(() => {});
      });
    } else {
      videoEl.src = url;
      videoEl.addEventListener('loadedmetadata', function onMeta() {
        videoEl.removeEventListener('loadedmetadata', onMeta);
        if (opts.startTime > 0) videoEl.currentTime = opts.startTime;
        videoEl.play().catch(() => {});
      });
    }
  }

  function stopVideo(videoEl) {
    if (!videoEl) return;
    destroyHls(videoEl);
    videoEl.pause();
    videoEl.removeAttribute('src');
    videoEl.load();
  }

  function saveCurrentProgress() {
    const videoEl = document.getElementById('main-video');
    if (!videoEl || !mainMeta || mainMeta.isLive || !mainMeta.resumeKey) return;
    if (isFinite(videoEl.currentTime) && videoEl.currentTime > 5) {
      XC_STORAGE.setResumePosition(mainMeta.resumeKey, videoEl.currentTime);
    }
  }

  function playMain(meta) {
    const videoEl = document.getElementById('main-video');
    const buff = document.getElementById('player-buffering');
    const statusText = document.getElementById('player-status-text');
    const badge = document.getElementById('osd-res-badge');
    mainMeta = meta;

    document.getElementById('osd-title').textContent = meta.title || 'Reproduzindo';
    document.getElementById('osd-subtitle').textContent = meta.subtitle || '';
    document.getElementById('osd-progress-wrap').classList.toggle('hidden', !!meta.isLive);
    if (badge) badge.classList.add('hidden');

    buff.classList.remove('hidden');
    statusText.textContent = 'Carregando stream...';

    const resumeKey = meta.resumeKey || '';
    const startTime = (!meta.isLive && resumeKey) ? XC_STORAGE.getResumePosition(resumeKey) : 0;

    let endedFired = false;
    function fireEndedOnce() {
      if (endedFired || mainMeta !== meta) return;
      endedFired = true;
      if (!meta.isLive && resumeKey) {
        XC_STORAGE.setResumePosition(resumeKey, 0);
      }
      if (typeof meta.onEnded === 'function') {
        meta.onEnded(meta);
      }
    }

    videoEl.onplaying = () => {
      buff.classList.add('hidden');
      updateResolutionBadge(videoEl);
    };
    videoEl.onresize = () => updateResolutionBadge(videoEl);
    videoEl.onwaiting = () => {
      statusText.textContent = 'Buffering...';
      buff.classList.remove('hidden');
    };
    videoEl.onerror = () => {
      statusText.textContent = 'Erro ao reproduzir stream. Tente trocar o formato (m3u8/ts) nas Configurações.';
      buff.classList.remove('hidden');
    };
    videoEl.onended = () => fireEndedOnce();
    // Fallback for LG webOS hardware decoder where 'ended' may not fire on some MP4/MKV/HLS IPTV streams
    videoEl.ontimeupdate = () => {
      if (meta.isLive || endedFired) return;
      if (isFinite(videoEl.duration) && videoEl.duration > 15) {
        const remaining = videoEl.duration - videoEl.currentTime;
        if (remaining <= 1.2) {
          fireEndedOnce();
        }
      }
    };

    clearInterval(resumeTimer);
    if (!meta.isLive && resumeKey) {
      resumeTimer = setInterval(() => {
        if (!videoEl.paused && videoEl.currentTime > 5) {
          XC_STORAGE.setResumePosition(resumeKey, videoEl.currentTime);
        }
      }, 5000);
    }

    attachStream(videoEl, meta.url, { startTime });
  }

  function getQualityLevels() {
    const hls = instances.get(document.getElementById('main-video'));
    if (!hls || !hls.levels || !hls.levels.length) return [];
    return hls.levels.map((lvl, idx) => ({
      index: idx,
      height: lvl.height || 0,
      width: lvl.width || 0,
      bitrate: lvl.bitrate || 0,
      label: lvl.height
        ? `${lvl.height >= 2100 ? '4K UHD' : lvl.height + 'p'} (${Math.round((lvl.bitrate || 0) / 1000)} kbps)`
        : `Nível ${idx + 1}`,
      active: hls.currentLevel === idx
    }));
  }

  function setQualityLevel(index) {
    const hls = instances.get(document.getElementById('main-video'));
    if (!hls) return;
    hls.currentLevel = index; // -1 = Auto (ABR)
  }

  function getAudioTracks() {
    const videoEl = document.getElementById('main-video');
    const hls = instances.get(videoEl);
    if (hls && hls.audioTracks && hls.audioTracks.length) {
      return hls.audioTracks.map((t, idx) => ({
        index: idx,
        label: [t.name || t.lang || `Faixa ${idx + 1}`, t.lang && t.name !== t.lang ? `(${t.lang})` : ''].filter(Boolean).join(' '),
        active: hls.audioTrack === idx,
        source: 'hls'
      }));
    }
    if (videoEl && videoEl.audioTracks && videoEl.audioTracks.length) {
      const out = [];
      for (let i = 0; i < videoEl.audioTracks.length; i++) {
        const t = videoEl.audioTracks[i];
        out.push({
          index: i,
          label: t.label || t.language || `Áudio ${i + 1}`,
          active: !!t.enabled,
          source: 'native'
        });
      }
      return out;
    }
    return [];
  }

  function setAudioTrack(index) {
    const videoEl = document.getElementById('main-video');
    const hls = instances.get(videoEl);
    if (hls && hls.audioTracks && hls.audioTracks.length) {
      hls.audioTrack = index;
      return;
    }
    if (videoEl && videoEl.audioTracks && videoEl.audioTracks.length) {
      for (let i = 0; i < videoEl.audioTracks.length; i++) {
        videoEl.audioTracks[i].enabled = (i === index);
      }
    }
  }

  function getSubtitleTracks() {
    const videoEl = document.getElementById('main-video');
    const hls = instances.get(videoEl);
    if (hls && hls.subtitleTracks && hls.subtitleTracks.length) {
      return hls.subtitleTracks.map((t, idx) => ({
        index: idx,
        label: [t.name || t.lang || `Legenda ${idx + 1}`, t.lang && t.name !== t.lang ? `(${t.lang})` : ''].filter(Boolean).join(' '),
        active: hls.subtitleTrack === idx,
        source: 'hls'
      }));
    }
    if (videoEl && videoEl.textTracks && videoEl.textTracks.length) {
      const out = [];
      for (let i = 0; i < videoEl.textTracks.length; i++) {
        const t = videoEl.textTracks[i];
        if (t.kind === 'subtitles' || t.kind === 'captions' || !t.kind) {
          out.push({
            index: i,
            label: t.label || t.language || `Legenda ${i + 1}`,
            active: t.mode === 'showing',
            source: 'native'
          });
        }
      }
      return out;
    }
    return [];
  }

  function setSubtitleTrack(index) {
    const videoEl = document.getElementById('main-video');
    const hls = instances.get(videoEl);
    if (hls && hls.subtitleTracks && hls.subtitleTracks.length) {
      hls.subtitleTrack = index; // -1 disables subtitles
      hls.subtitleDisplay = index >= 0;
      return;
    }
    if (videoEl && videoEl.textTracks && videoEl.textTracks.length) {
      for (let i = 0; i < videoEl.textTracks.length; i++) {
        videoEl.textTracks[i].mode = (i === index) ? 'showing' : 'disabled';
      }
    }
  }

  function stopMain() {
    clearInterval(resumeTimer);
    const videoEl = document.getElementById('main-video');
    stopVideo(videoEl);
    mainMeta = null;
  }

  function togglePlayPause() {
    const videoEl = document.getElementById('main-video');
    const btn = document.getElementById('osd-playpause');
    if (videoEl.paused) {
      videoEl.play().catch(() => {});
      btn.textContent = '⏸ Pausar';
    } else {
      videoEl.pause();
      btn.textContent = '▶ Reproduzir';
    }
  }

  function seekBy(seconds) {
    const videoEl = document.getElementById('main-video');
    if (!isFinite(videoEl.duration)) return;
    videoEl.currentTime = Math.max(0, Math.min(videoEl.duration, videoEl.currentTime + seconds));
  }

  function cycleAspect() {
    const videoEl = document.getElementById('main-video');
    aspects.forEach((cls) => cls && videoEl.classList.remove(cls));
    aspectIndex = (aspectIndex + 1) % aspects.length;
    if (aspects[aspectIndex]) videoEl.classList.add(aspects[aspectIndex]);
    return ['Ajustar (Contain)', 'Preencher (Cover)', 'Esticar (Fill)', 'Zoom (118%)'][aspectIndex];
  }

  return {
    attachStream,
    stopVideo,
    playMain,
    stopMain,
    saveCurrentProgress,
    togglePlayPause,
    seekBy,
    cycleAspect,
    getQualityLevels,
    setQualityLevel,
    getAudioTracks,
    setAudioTrack,
    getSubtitleTracks,
    setSubtitleTrack,
    getMainMeta: () => mainMeta
  };
})();
