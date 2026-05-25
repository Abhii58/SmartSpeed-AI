(function smartSpeedAI() {
  "use strict";

  const SPEEDS = [1, 1.25, 1.5, 2, 3, 4, 6, 8, 10, 15];
  const DEFAULTS = {
    enabled: true,
    preferredSpeed: 1.5,
    aiMode: false,
    studyMode: false,
    movieMode: false,
    siteSettings: {}
  };
  const SILENCE_THRESHOLD = 0.018;
  const SPEECH_THRESHOLD = 0.032;
  const SILENCE_MS = 2000;
  const ANALYTICS_INTERVAL_MS = 15000;
  const MIN_VIDEO_WIDTH = 160;
  const MIN_VIDEO_HEIGHT = 90;
  const PREVIEW_AREA_LIMIT = 320 * 180;
  const MUTED_PREVIEW_AREA_LIMIT = 480 * 270;
  const DEFAULT_SPEED = 1;
  const AI_RESET_GRACE_MS = 700;
  const managedVideos = new Map();

  let settings = { ...DEFAULTS };
  let host = location.hostname;
  let lastFocusedController = null;
  let videoObserver = null;
  let activeVideoSpeed = DEFAULT_SPEED;
  let defaultSpeed = DEFAULT_SPEED;
  let currentVideoId = "";
  let lastUrl = location.href;
  let navigationRefreshTimer = 0;

  init();

  async function init() {
    settings = await loadSettings();
    host = await getHost();

    scanVideos();
    observeDynamicVideos();
    bindViewportChanges();
    bindNavigationChanges();
    bindKeyboardShortcuts();
    bindStorageChanges();
  }

  async function loadSettings() {
    try {
      const stored = await chrome.storage.sync.get(Object.keys(DEFAULTS));
      return { ...DEFAULTS, ...stored };
    } catch (error) {
      console.warn("[SmartSpeed AI] Failed to load settings", error);
      return { ...DEFAULTS };
    }
  }

  async function getHost() {
    try {
      const response = await chrome.runtime.sendMessage({ type: "SMARTSPEED_GET_TAB_HOST" });
      return response?.host || location.hostname;
    } catch {
      return location.hostname;
    }
  }

  function sendRuntimeMessage(message) {
    try {
      if (!chrome?.runtime?.id) return;
      chrome.runtime.sendMessage(message, () => {
        void chrome.runtime.lastError;
      });
    } catch {
      // The extension context can disappear during navigation or reload.
    }
  }

  function siteConfig() {
    return settings.siteSettings?.[host] || {};
  }

  function isEnabledForSite() {
    const site = siteConfig();
    return settings.enabled && site.enabled !== false;
  }

  function preferredSpeed() {
    return Number(siteConfig().preferredSpeed || settings.preferredSpeed || 1);
  }

  function clampSpeed(speed) {
    const value = Number(speed);
    if (!Number.isFinite(value)) return DEFAULT_SPEED;
    return Math.min(16, Math.max(0.25, value));
  }

  function configuredDefaultSpeed() {
    const site = siteConfig();
    if (site.applyPreferredSpeed === true) return preferredSpeed();
    return DEFAULT_SPEED;
  }

  function isAiEnabled() {
    const site = siteConfig();
    return Boolean(site.aiMode ?? settings.aiMode);
  }

  function scanVideos(root = document) {
    if (!isEnabledForSite()) {
      cleanupAll();
      return;
    }

    root.querySelectorAll?.("video").forEach(attachVideo);
  }

  const controllerManager = {
    activeVideo: null,
    activeController: null,

    setActiveVideo(video) {
      removeDuplicateControllerElements(this.activeController?.element);
      const candidate = bestActiveVideo(video);
      if (!candidate) {
        this.removeActiveController();
        return;
      }

      ensureFreshVideoState(candidate, "active-video-check");

      if (this.activeVideo === candidate && this.activeController) {
        this.activeController.placeNearVideo();
        return;
      }

      prepareActiveVideo(candidate);
      this.activeVideo = candidate;

      if (this.activeController) {
        this.activeController.replaceVideo(candidate);
      } else {
        this.activeController = createController(candidate);
        this.activeController.mount();
      }

      this.activeController.resetForVideo(activeVideoSpeed);
      this.activeController.setAi(isAiEnabled());
      lastFocusedController = this.activeController;
    },

    removeActiveController() {
      if (this.activeController) {
        this.activeController.destroy();
      }
      this.activeVideo = null;
      this.activeController = null;
      if (lastFocusedController?.destroyed) lastFocusedController = null;
    },

    attachController(video) {
      this.setActiveVideo(video);
    },

    cleanup() {
      this.removeActiveController();
      for (const [video, managed] of managedVideos.entries()) {
        managed.destroy();
        managedVideos.delete(video);
      }
      videoObserver?.disconnect();
      videoObserver = null;
    }
  };

  function removeDuplicateControllerElements(currentElement = null) {
    document.querySelectorAll(".smart-speed-ai").forEach((element) => {
      if (element !== currentElement) element.remove();
    });
  }

  function observeDynamicVideos() {
    videoObserver?.disconnect();
    videoObserver = new MutationObserver((mutations) => {
      if (!isEnabledForSite()) return;

      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) {
          if (node.nodeType !== Node.ELEMENT_NODE) continue;
          if (node.matches?.("video")) attachVideo(node);
          scanVideos(node);
        }

        for (const node of mutation.removedNodes) {
          if (node.nodeType !== Node.ELEMENT_NODE) continue;
          cleanupRemovedVideos(node);
        }
      }

      refreshActiveVideo();
    });

    videoObserver.observe(document.documentElement, { childList: true, subtree: true });
  }

  function bindViewportChanges() {
    let pending = 0;
    const scheduleRefresh = () => {
      if (pending) return;
      pending = requestAnimationFrame(() => {
        pending = 0;
        refreshActiveVideo();
      });
    };

    window.addEventListener("scroll", scheduleRefresh, { passive: true });
    window.addEventListener("resize", scheduleRefresh, { passive: true });
    document.addEventListener("visibilitychange", scheduleRefresh, { passive: true });
  }

  function bindNavigationChanges() {
    const scheduleNavigationRefresh = () => {
      if (navigationRefreshTimer) return;
      navigationRefreshTimer = window.setTimeout(() => {
        navigationRefreshTimer = 0;
        handleNavigationChange();
      }, 0);
    };

    const wrapHistoryMethod = (methodName) => {
      const original = history[methodName];
      history[methodName] = function wrappedHistoryMethod(...args) {
        const result = original.apply(this, args);
        scheduleNavigationRefresh();
        return result;
      };
    };

    wrapHistoryMethod("pushState");
    wrapHistoryMethod("replaceState");
    window.addEventListener("popstate", scheduleNavigationRefresh, { passive: true });
    window.addEventListener("hashchange", scheduleNavigationRefresh, { passive: true });
    document.addEventListener("yt-navigate-finish", scheduleNavigationRefresh, { passive: true });
    document.addEventListener("yt-page-data-updated", scheduleNavigationRefresh, { passive: true });
  }

  function handleNavigationChange() {
    if (location.href === lastUrl) return;
    lastUrl = location.href;
    currentVideoId = "";
    activeVideoSpeed = configuredDefaultSpeed();
    defaultSpeed = activeVideoSpeed;

    for (const [video, managed] of managedVideos.entries()) {
      managed.videoId = videoIdentity(video);
      managed.src = videoSource(video);
      resetVideoSpeed(video, "navigation");
    }

    scanVideos();
    refreshActiveVideo();
  }

  function attachVideo(video) {
    if (!(video instanceof HTMLVideoElement) || managedVideos.has(video)) return;

    resetVideoSpeed(video, "new-video");

    const onPlay = () => refreshActiveVideo(video);
    const onPlaying = () => refreshActiveVideo(video);
    const onPause = () => handleInactiveVideo(video);
    const onEnded = () => handleInactiveVideo(video);
    const onEmptied = () => handleInactiveVideo(video);
    const onLoadedMetadata = () => {
      ensureFreshVideoState(video, "loadedmetadata");
      refreshActiveVideo(video);
    };
    const onDurationChange = () => ensureFreshVideoState(video, "durationchange");
    const onRateChange = () => {
      const managed = managedVideos.get(video);
      if (!managed || managed.resetting || controllerManager.activeVideo !== video) return;
      if (controllerManager.activeController?.aiEnabled) return;
      activeVideoSpeed = clampSpeed(video.playbackRate);
    };

    video.addEventListener("play", onPlay, { passive: true });
    video.addEventListener("playing", onPlaying, { passive: true });
    video.addEventListener("pause", onPause, { passive: true });
    video.addEventListener("ended", onEnded, { passive: true });
    video.addEventListener("emptied", onEmptied, { passive: true });
    video.addEventListener("loadedmetadata", onLoadedMetadata, { passive: true });
    video.addEventListener("durationchange", onDurationChange, { passive: true });
    video.addEventListener("ratechange", onRateChange, { passive: true });

    managedVideos.set(video, {
      videoId: videoIdentity(video),
      src: videoSource(video),
      resetting: false,
      lastResetAt: performance.now(),
      destroy() {
        video.removeEventListener("play", onPlay);
        video.removeEventListener("playing", onPlaying);
        video.removeEventListener("pause", onPause);
        video.removeEventListener("ended", onEnded);
        video.removeEventListener("emptied", onEmptied);
        video.removeEventListener("loadedmetadata", onLoadedMetadata);
        video.removeEventListener("durationchange", onDurationChange);
        video.removeEventListener("ratechange", onRateChange);
      }
    });

    if (isPlayableCandidate(video)) refreshActiveVideo(video);
  }

  function refreshActiveVideo(preferredVideo = null) {
    if (!isEnabledForSite()) {
      cleanupAll();
      return;
    }

    controllerManager.setActiveVideo(preferredVideo);
  }

  function handleInactiveVideo(video) {
    window.setTimeout(() => {
      if (controllerManager.activeVideo === video && !isPlayableCandidate(video)) {
        refreshActiveVideo();
      }
    }, 0);
  }

  function cleanupRemovedVideos(root) {
    const removed = [];
    if (root instanceof HTMLVideoElement) removed.push(root);
    root.querySelectorAll?.("video").forEach((video) => removed.push(video));

    for (const video of removed) {
      const managed = managedVideos.get(video);
      if (!managed) continue;
      managed.destroy();
      managedVideos.delete(video);

      if (controllerManager.activeVideo === video) {
        controllerManager.removeActiveController();
      }
    }
  }

  function prepareActiveVideo(video) {
    const nextVideoId = videoIdentity(video);
    const isNewActiveVideo = controllerManager.activeVideo !== video || currentVideoId !== nextVideoId;

    currentVideoId = nextVideoId;

    if (!isNewActiveVideo) return;

    defaultSpeed = configuredDefaultSpeed();
    activeVideoSpeed = defaultSpeed;
    resetVideoSpeed(video, "active-video-switch");
  }

  function ensureFreshVideoState(video, reason) {
    const managed = managedVideos.get(video);
    if (!managed) return;

    const nextVideoId = videoIdentity(video);
    const nextSrc = videoSource(video);
    if (managed.videoId === nextVideoId && managed.src === nextSrc) return;

    managed.videoId = nextVideoId;
    managed.src = nextSrc;
    resetVideoSpeed(video, reason);

    if (controllerManager.activeVideo === video) {
      currentVideoId = nextVideoId;
      controllerManager.activeController?.resetForVideo(defaultSpeed);
      controllerManager.activeController?.setAi(isAiEnabled());
    }
  }

  function resetVideoSpeed(video, reason) {
    const managed = managedVideos.get(video);
    const speed = configuredDefaultSpeed();

    defaultSpeed = speed;
    if (controllerManager.activeVideo === video || !controllerManager.activeVideo) {
      activeVideoSpeed = speed;
      currentVideoId = videoIdentity(video);
    }

    if (managed) {
      managed.resetting = true;
      managed.lastResetAt = performance.now();
    }

    video.playbackRate = speed;
    video.defaultPlaybackRate = speed;

    if (managed) {
      window.setTimeout(() => {
        managed.resetting = false;
      }, 0);
    }
  }

  function videoIdentity(video) {
    const youtubeId = youtubeVideoId();
    if (youtubeId) return `youtube:${youtubeId}`;

    const src = videoSource(video);
    if (src) return `src:${src}`;

    const duration = Number.isFinite(video.duration) ? video.duration.toFixed(3) : "unknown";
    const rect = video.getBoundingClientRect();
    return `element:${duration}:${Math.round(rect.width)}x${Math.round(rect.height)}`;
  }

  function videoSource(video) {
    return video.currentSrc || video.src || video.querySelector("source")?.src || "";
  }

  function youtubeVideoId() {
    if (!/(\.|^)youtube\.com$|(\.|^)youtu\.be$/.test(location.hostname)) return "";

    try {
      const url = new URL(location.href);
      if (url.hostname.includes("youtu.be")) return url.pathname.replace(/^\/+/, "").split("/")[0] || "";
      return url.searchParams.get("v") || "";
    } catch {
      return "";
    }
  }

  function bestActiveVideo(preferredVideo = null) {
    const candidates = [...managedVideos.keys()].filter(isPlayableCandidate);
    if (!candidates.length) return null;

    candidates.sort((a, b) => scoreActiveVideo(b, preferredVideo) - scoreActiveVideo(a, preferredVideo));
    return candidates[0];
  }

  function isPlayableCandidate(video) {
    if (!(video instanceof HTMLVideoElement)) return false;
    if (!video.isConnected || video.paused || video.ended || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return false;
    if (!isVisibleVideo(video)) return false;

    const rect = video.getBoundingClientRect();
    if (rect.width < MIN_VIDEO_WIDTH || rect.height < MIN_VIDEO_HEIGHT) return false;
    if (video.muted && rect.width * rect.height < MUTED_PREVIEW_AREA_LIMIT && !isFullscreenVideo(video)) return false;

    return true;
  }

  function isVisibleVideo(video) {
    const rect = video.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    if (rect.bottom <= 0 || rect.right <= 0 || rect.top >= window.innerHeight || rect.left >= window.innerWidth) return false;

    const style = window.getComputedStyle(video);
    if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return false;

    return true;
  }

  function isFullscreenVideo(video) {
    return document.fullscreenElement?.contains?.(video) || document.fullscreenElement === video;
  }

  function scoreActiveVideo(video, preferredVideo) {
    const rect = video.getBoundingClientRect();
    const area = rect.width * rect.height;
    let score = area;

    if (video === preferredVideo) score += 50000;
    if (!video.muted && video.volume > 0) score += 100000;
    if (isFullscreenVideo(video)) score += 200000;
    if (area < PREVIEW_AREA_LIMIT) score -= 100000;

    return score;
  }

  function createController(video) {
    let activeVideo = video;
    let currentSpeed = activeVideoSpeed;
    let aiEnabled = false;
    let audioContext = null;
    let analyser = null;
    let source = null;
    let rafId = 0;
    let aiStartTimer = 0;
    let audioAnalysisUnavailable = false;
    let silenceStartedAt = 0;
    let lastAnalyticsAt = performance.now();
    let dragState = null;

    const ui = document.createElement("div");
    ui.className = "smart-speed-ai";
    ui.innerHTML = `
      <div class="ssa-controller" role="group" aria-label="SmartSpeed AI controller">
        <div class="ssa-grip" title="Drag controller"></div>
        <button class="ssa-btn" data-action="slower" title="Slower">-</button>
        <button class="ssa-speed" data-action="cycle" title="Cycle speed">1x</button>
        <button class="ssa-btn" data-action="faster" title="Faster">+</button>
        <button class="ssa-ai" data-action="ai" title="Toggle AI mode">AI</button>
      </div>
      <div class="ssa-overlay">1x</div>
    `;

    const controllerEl = ui.querySelector(".ssa-controller");
    const speedEl = ui.querySelector(".ssa-speed");
    const aiEl = ui.querySelector(".ssa-ai");
    const overlayEl = ui.querySelector(".ssa-overlay");

    function mount() {
      removeDuplicateControllerElements(ui);
      if (!ui.isConnected) document.documentElement.appendChild(ui);
      bindUiEvents();
      bindActiveVideo();
      placeNearVideo();
    }

    function replaceVideo(nextVideo) {
      if (activeVideo === nextVideo) {
        placeNearVideo();
        return;
      }

      unbindActiveVideo();
      resetAudioAnalyzer();
      activeVideo = nextVideo;
      ui.dataset.dragged = "false";
      bindActiveVideo();
      resetForVideo(activeVideoSpeed);
      placeNearVideo();
    }

    function bindActiveVideo() {
      activeVideo.addEventListener("play", startAiLoop, { passive: true });
      activeVideo.addEventListener("playing", startAiLoop, { passive: true });
      activeVideo.addEventListener("pause", stopAiLoop, { passive: true });
      activeVideo.addEventListener("ended", stopAiLoop, { passive: true });
      activeVideo.addEventListener("ratechange", syncFromVideo, { passive: true });
      activeVideo.addEventListener("emptied", stopAiLoop, { passive: true });

      const resizeObserver = new ResizeObserver(placeNearVideo);
      resizeObserver.observe(activeVideo);
      ui.smartSpeedResizeObserver = resizeObserver;

      if (aiEnabled) startAiLoop();
    }

    function unbindActiveVideo() {
      stopAiLoop();
      ui.smartSpeedResizeObserver?.disconnect();
      activeVideo.removeEventListener("play", startAiLoop);
      activeVideo.removeEventListener("playing", startAiLoop);
      activeVideo.removeEventListener("pause", stopAiLoop);
      activeVideo.removeEventListener("ended", stopAiLoop);
      activeVideo.removeEventListener("ratechange", syncFromVideo);
      activeVideo.removeEventListener("emptied", stopAiLoop);
    }

    function bindUiEvents() {
      ui.addEventListener("click", (event) => {
        const action = event.target.closest("[data-action]")?.dataset.action;
        if (!action) return;
        lastFocusedController = api;

        if (action === "slower") stepSpeed(-1);
        if (action === "faster") stepSpeed(1);
        if (action === "cycle") stepSpeed(1);
        if (action === "ai") setAi(!aiEnabled, true);
      });

      controllerEl.addEventListener("pointerdown", startDrag);
      document.addEventListener("pointermove", drag, { passive: false });
      document.addEventListener("pointerup", endDrag, { passive: true });
    }

    function placeNearVideo() {
      if (ui.dataset.dragged === "true") return;
      const rect = activeVideo.getBoundingClientRect();
      if (rect.width < 80 || rect.height < 60) return;

      ui.style.left = `${Math.max(8, rect.left + 14 + window.scrollX)}px`;
      ui.style.top = `${Math.max(8, rect.top + 14 + window.scrollY)}px`;
    }

    function startDrag(event) {
      if (!event.target.closest(".ssa-grip")) return;
      const rect = ui.getBoundingClientRect();
      dragState = {
        startX: event.clientX,
        startY: event.clientY,
        left: rect.left + window.scrollX,
        top: rect.top + window.scrollY
      };
      ui.dataset.dragged = "true";
      controllerEl.setPointerCapture?.(event.pointerId);
    }

    function drag(event) {
      if (!dragState) return;
      event.preventDefault();
      const nextLeft = dragState.left + event.clientX - dragState.startX;
      const nextTop = dragState.top + event.clientY - dragState.startY;
      ui.style.left = `${Math.max(8, nextLeft)}px`;
      ui.style.top = `${Math.max(8, nextTop)}px`;
    }

    function endDrag() {
      dragState = null;
    }

    function stepSpeed(direction) {
      const index = nearestSpeedIndex(currentSpeed);
      const next = SPEEDS[Math.min(SPEEDS.length - 1, Math.max(0, index + direction))];
      applySpeed(next, true);
    }

    function nearestSpeedIndex(speed) {
      return SPEEDS.reduce((bestIndex, option, index) => {
        return Math.abs(option - speed) < Math.abs(SPEEDS[bestIndex] - speed) ? index : bestIndex;
      }, 0);
    }

    async function applySpeed(speed, persist) {
      const normalized = clampSpeed(speed);
      currentSpeed = normalized;
      activeVideoSpeed = normalized;
      activeVideo.playbackRate = normalized;
      speedEl.textContent = `${formatSpeed(normalized)}x`;
      overlayEl.textContent = `${formatSpeed(normalized)}x`;
      showOverlay();
      recordTimeSaved();
    }

    function formatSpeed(speed) {
      return Number(speed.toFixed(2)).toString();
    }

    function showOverlay() {
      overlayEl.classList.add("ssa-overlay-visible");
      clearTimeout(overlayEl._hideTimer);
      overlayEl._hideTimer = setTimeout(() => {
        overlayEl.classList.remove("ssa-overlay-visible");
      }, 900);
    }

    function syncFromVideo() {
      if (Math.abs(activeVideo.playbackRate - currentSpeed) < 0.01) return;
      currentSpeed = activeVideo.playbackRate;
      if (!aiEnabled) activeVideoSpeed = currentSpeed;
      speedEl.textContent = `${formatSpeed(currentSpeed)}x`;
      overlayEl.textContent = `${formatSpeed(currentSpeed)}x`;
    }

    async function setAi(enabled, persist = false) {
      aiEnabled = Boolean(enabled);
      aiEl.classList.toggle("ssa-active", aiEnabled);
      ui.classList.toggle("ssa-ai-on", aiEnabled);

      if (aiEnabled) startAiLoop();
      else {
        stopAiLoop();
        applySpeed(activeVideoSpeed || defaultSpeed, false);
      }

      if (persist) await saveSiteSetting({ aiMode: aiEnabled });
    }

    function startAiLoop() {
      if (!aiEnabled || activeVideo.paused || rafId) return;
      const managed = managedVideos.get(activeVideo);
      const resetAge = managed ? performance.now() - managed.lastResetAt : AI_RESET_GRACE_MS;
      if (resetAge < AI_RESET_GRACE_MS) {
        clearTimeout(aiStartTimer);
        aiStartTimer = window.setTimeout(startAiLoop, AI_RESET_GRACE_MS - resetAge);
        return;
      }

      if (!audioAnalysisUnavailable) {
        try {
          ensureAudioAnalyzer();
        } catch {
          resetAudioAnalyzer();
          audioAnalysisUnavailable = true;
        }
      }

      rafId = requestAnimationFrame(audioAnalysisUnavailable ? analyzePlaybackFallback : analyzeAudio);
    }

    function stopAiLoop() {
      if (rafId) cancelAnimationFrame(rafId);
      clearTimeout(aiStartTimer);
      aiStartTimer = 0;
      rafId = 0;
      silenceStartedAt = 0;
    }

    function ensureAudioAnalyzer() {
      if (analyser) return;

      const AudioContextConstructor = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextConstructor) throw new Error("AudioContext is not available");

      audioContext = new AudioContextConstructor();
      audioContext.resume?.().catch?.(() => {});
      analyser = audioContext.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.82;
      source = audioContext.createMediaElementSource(activeVideo);
      source.connect(analyser);
      analyser.connect(audioContext.destination);
    }

    function analyzeAudio(now) {
      if (!aiEnabled || activeVideo.paused || !analyser) {
        rafId = 0;
        return;
      }

      const level = readAudioLevel();
      const target = smartTargetSpeed(level, now);

      if (Math.abs(activeVideo.playbackRate - target) > 0.05) {
        activeVideo.playbackRate = target;
        currentSpeed = target;
        speedEl.textContent = `${formatSpeed(target)}x`;
        overlayEl.textContent = `AI ${formatSpeed(target)}x`;
        showOverlay();
      }

      recordTimeSaved();
      rafId = requestAnimationFrame(analyzeAudio);
    }

    function analyzePlaybackFallback(now) {
      if (!aiEnabled || activeVideo.paused) {
        rafId = 0;
        return;
      }

      const target = smartFallbackSpeed(now);
      if (Math.abs(activeVideo.playbackRate - target) > 0.05) {
        activeVideo.playbackRate = target;
        currentSpeed = target;
        speedEl.textContent = `${formatSpeed(target)}x`;
        overlayEl.textContent = `AI ${formatSpeed(target)}x`;
        showOverlay();
      }

      recordTimeSaved();
      rafId = requestAnimationFrame(analyzePlaybackFallback);
    }

    function readAudioLevel() {
      const data = new Uint8Array(analyser.frequencyBinCount);
      analyser.getByteFrequencyData(data);
      let sum = 0;
      for (const value of data) sum += value * value;
      return Math.sqrt(sum / data.length) / 255;
    }

    function smartTargetSpeed(level, now) {
      const base = Math.max(DEFAULT_SPEED, activeVideoSpeed || defaultSpeed);
      const silenceBoost = settings.studyMode ? 3 : 2.5;
      const movieCap = settings.movieMode ? Math.min(base, 1.25) : base;

      if (level < SILENCE_THRESHOLD) {
        silenceStartedAt ||= now;
        return now - silenceStartedAt >= SILENCE_MS ? Math.max(base, silenceBoost) : movieCap;
      }

      if (level > SPEECH_THRESHOLD) silenceStartedAt = 0;
      return movieCap;
    }

    function smartFallbackSpeed(now) {
      const base = Math.max(DEFAULT_SPEED, activeVideoSpeed || defaultSpeed);
      if (settings.movieMode) return Math.min(base, 1.25);
      if (!settings.studyMode) return base;

      silenceStartedAt ||= now;
      return now - silenceStartedAt >= SILENCE_MS ? Math.max(base, 1.5) : base;
    }

    function recordTimeSaved() {
      const now = performance.now();
      if (activeVideo.paused || now - lastAnalyticsAt < ANALYTICS_INTERVAL_MS) return;

      const elapsed = (now - lastAnalyticsAt) / 1000;
      const saved = Math.max(0, elapsed - elapsed / Math.max(1, activeVideo.playbackRate));
      lastAnalyticsAt = now;

      if (saved > 0.5) {
        sendRuntimeMessage({
          type: "SMARTSPEED_ANALYTICS_TICK",
          host,
          secondsSaved: saved
        });
      }
    }

    function resetAudioAnalyzer() {
      try {
        source?.disconnect();
        analyser?.disconnect();
        audioContext?.close();
      } catch {
        // Audio nodes can already be closed by the browser.
      }
      source = null;
      analyser = null;
      audioContext = null;
      audioAnalysisUnavailable = false;
    }

    function resetForVideo(speed = DEFAULT_SPEED) {
      const normalized = clampSpeed(speed);
      stopAiLoop();
      currentSpeed = normalized;
      activeVideoSpeed = normalized;
      activeVideo.playbackRate = normalized;
      activeVideo.defaultPlaybackRate = normalized;
      speedEl.textContent = `${formatSpeed(normalized)}x`;
      overlayEl.textContent = `${formatSpeed(normalized)}x`;
    }

    function destroy() {
      unbindActiveVideo();
      document.removeEventListener("pointermove", drag);
      document.removeEventListener("pointerup", endDrag);
      resetAudioAnalyzer();
      api.destroyed = true;
      ui.remove();
    }

    const api = {
      mount,
      replaceVideo,
      placeNearVideo,
      applySpeed,
      resetForVideo,
      setAi,
      destroy,
      destroyed: false,
      element: ui,
      get video() {
        return activeVideo;
      },
      get aiEnabled() {
        return aiEnabled;
      }
    };
    return api;
  }

  async function saveSiteSetting(patch) {
    const nextSiteSettings = {
      ...(settings.siteSettings || {}),
      [host]: {
        ...(settings.siteSettings?.[host] || {}),
        ...patch
      }
    };
    settings.siteSettings = nextSiteSettings;

    try {
      await chrome.storage.sync.set({ siteSettings: nextSiteSettings });
    } catch (error) {
      console.warn("[SmartSpeed AI] Failed to save setting", error);
    }
  }

  function cleanupAll() {
    controllerManager.cleanup();
    activeVideoSpeed = DEFAULT_SPEED;
    defaultSpeed = DEFAULT_SPEED;
    currentVideoId = "";
  }

  function bindKeyboardShortcuts() {
    document.addEventListener("keydown", (event) => {
      if (!isEnabledForSite() || shouldIgnoreKey(event)) return;

      const key = event.key.toLowerCase();
      if (!["s", "d", "r", "a"].includes(key)) return;

      const controller = lastFocusedController || activeVideoController();
      if (!controller) return;

      event.preventDefault();
      if (key === "s") nudgeController(controller, -1);
      if (key === "d") nudgeController(controller, 1);
      if (key === "r") controller.applySpeed(1, true);
      if (key === "a") controller.setAi(!controller.aiEnabled, true);
    }, true);
  }

  function shouldIgnoreKey(event) {
    const tag = event.target?.tagName?.toLowerCase();
    return event.altKey || event.ctrlKey || event.metaKey || ["input", "textarea", "select"].includes(tag) || event.target?.isContentEditable;
  }

  function activeVideoController() {
    refreshActiveVideo();
    return controllerManager.activeController;
  }

  function nudgeController(controller, direction) {
    const current = controller.video.playbackRate;
    const index = SPEEDS.reduce((bestIndex, option, optionIndex) => {
      return Math.abs(option - current) < Math.abs(SPEEDS[bestIndex] - current) ? optionIndex : bestIndex;
    }, 0);
    const next = SPEEDS[Math.min(SPEEDS.length - 1, Math.max(0, index + direction))];
    controller.applySpeed(next, true);
  }

  function bindStorageChanges() {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "sync") return;
      for (const [key, change] of Object.entries(changes)) {
        settings[key] = change.newValue;
      }

      if (!isEnabledForSite()) {
        cleanupAll();
        return;
      }

      if (!videoObserver) observeDynamicVideos();
      scanVideos();
      controllerManager.activeController?.setAi(isAiEnabled());
      refreshActiveVideo();
    });

    chrome.runtime.onMessage.addListener((message) => {
      if (message?.type !== "SMARTSPEED_TOGGLE_AI") return;
      const controller = activeVideoController();
      controller?.setAi(!controller.aiEnabled, true);
    });
  }
})();
