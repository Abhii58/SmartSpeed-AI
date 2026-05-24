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
  const managedVideos = new Map();

  let settings = { ...DEFAULTS };
  let host = location.hostname;
  let lastFocusedController = null;
  let videoObserver = null;

  init();

  async function init() {
    settings = await loadSettings();
    host = await getHost();

    scanVideos();
    observeDynamicVideos();
    bindViewportChanges();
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

      if (this.activeVideo === candidate && this.activeController) {
        this.activeController.placeNearVideo();
        return;
      }

      this.activeVideo = candidate;

      if (this.activeController) {
        this.activeController.replaceVideo(candidate);
      } else {
        this.activeController = createController(candidate);
        this.activeController.mount();
      }

      this.activeController.applySpeed(preferredSpeed(), false);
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

  function attachVideo(video) {
    if (!(video instanceof HTMLVideoElement) || managedVideos.has(video)) return;

    const onPlay = () => refreshActiveVideo(video);
    const onPlaying = () => refreshActiveVideo(video);
    const onPause = () => handleInactiveVideo(video);
    const onEnded = () => handleInactiveVideo(video);
    const onEmptied = () => handleInactiveVideo(video);

    video.addEventListener("play", onPlay, { passive: true });
    video.addEventListener("playing", onPlaying, { passive: true });
    video.addEventListener("pause", onPause, { passive: true });
    video.addEventListener("ended", onEnded, { passive: true });
    video.addEventListener("emptied", onEmptied, { passive: true });

    managedVideos.set(video, {
      destroy() {
        video.removeEventListener("play", onPlay);
        video.removeEventListener("playing", onPlaying);
        video.removeEventListener("pause", onPause);
        video.removeEventListener("ended", onEnded);
        video.removeEventListener("emptied", onEmptied);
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
    let currentSpeed = preferredSpeed();
    let aiEnabled = false;
    let audioContext = null;
    let analyser = null;
    let source = null;
    let rafId = 0;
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
      syncFromVideo();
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
      activeVideo.playbackRate = normalized;
      speedEl.textContent = `${formatSpeed(normalized)}x`;
      overlayEl.textContent = `${formatSpeed(normalized)}x`;
      showOverlay();
      recordTimeSaved();

      if (persist) {
        await saveSiteSetting({ preferredSpeed: normalized });
      }
    }

    function clampSpeed(speed) {
      const value = Number(speed);
      if (!Number.isFinite(value)) return 1;
      return Math.min(16, Math.max(0.25, value));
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
        applySpeed(preferredSpeed(), false);
      }

      if (persist) await saveSiteSetting({ aiMode: aiEnabled });
    }

    function startAiLoop() {
      if (!aiEnabled || activeVideo.paused || rafId) return;

      try {
        ensureAudioAnalyzer();
      } catch (error) {
        console.warn("[SmartSpeed AI] Audio analysis unavailable", error);
        return;
      }

      rafId = requestAnimationFrame(analyzeAudio);
    }

    function stopAiLoop() {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
      silenceStartedAt = 0;
    }

    function ensureAudioAnalyzer() {
      if (analyser) return;

      audioContext = new AudioContext();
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

    function readAudioLevel() {
      const data = new Uint8Array(analyser.frequencyBinCount);
      analyser.getByteFrequencyData(data);
      let sum = 0;
      for (const value of data) sum += value * value;
      return Math.sqrt(sum / data.length) / 255;
    }

    function smartTargetSpeed(level, now) {
      const base = preferredSpeed();
      const silenceBoost = settings.studyMode ? 3 : 2.5;
      const movieCap = settings.movieMode ? Math.min(base, 1.25) : base;

      if (level < SILENCE_THRESHOLD) {
        silenceStartedAt ||= now;
        return now - silenceStartedAt >= SILENCE_MS ? Math.max(base, silenceBoost) : movieCap;
      }

      if (level > SPEECH_THRESHOLD) silenceStartedAt = 0;
      return movieCap;
    }

    function recordTimeSaved() {
      const now = performance.now();
      if (activeVideo.paused || now - lastAnalyticsAt < ANALYTICS_INTERVAL_MS) return;

      const elapsed = (now - lastAnalyticsAt) / 1000;
      const saved = Math.max(0, elapsed - elapsed / Math.max(1, activeVideo.playbackRate));
      lastAnalyticsAt = now;

      if (saved > 0.5) {
        chrome.runtime.sendMessage({
          type: "SMARTSPEED_ANALYTICS_TICK",
          host,
          secondsSaved: saved
        }).catch(() => {});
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
