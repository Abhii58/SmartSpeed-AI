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
  const managedVideos = new Map();

  let settings = { ...DEFAULTS };
  let host = location.hostname;
  let lastFocusedController = null;

  init();

  async function init() {
    settings = await loadSettings();
    host = await getHost();

    scanVideos();
    observeDynamicVideos();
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

  function observeDynamicVideos() {
    const observer = new MutationObserver((mutations) => {
      if (!isEnabledForSite()) return;

      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) {
          if (node.nodeType !== Node.ELEMENT_NODE) continue;
          if (node.matches?.("video")) attachVideo(node);
          scanVideos(node);
        }
      }
    });

    observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  function attachVideo(video) {
    if (!(video instanceof HTMLVideoElement) || managedVideos.has(video)) return;

    const controller = createController(video);
    managedVideos.set(video, controller);
    controller.applySpeed(preferredSpeed(), false);
    controller.setAi(isAiEnabled());
    controller.mount();
  }

  function createController(video) {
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
      document.documentElement.appendChild(ui);
      placeNearVideo();
      bindVideoEvents();
      bindUiEvents();
      const resizeObserver = new ResizeObserver(placeNearVideo);
      resizeObserver.observe(video);
      ui.smartSpeedResizeObserver = resizeObserver;
    }

    function bindVideoEvents() {
      video.addEventListener("play", startAiLoop, { passive: true });
      video.addEventListener("pause", stopAiLoop, { passive: true });
      video.addEventListener("ratechange", syncFromVideo, { passive: true });
      video.addEventListener("emptied", stopAiLoop, { passive: true });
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
      const rect = video.getBoundingClientRect();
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
      video.playbackRate = normalized;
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
      if (Math.abs(video.playbackRate - currentSpeed) < 0.01) return;
      currentSpeed = video.playbackRate;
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
      if (!aiEnabled || video.paused || rafId) return;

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
      source = audioContext.createMediaElementSource(video);
      source.connect(analyser);
      analyser.connect(audioContext.destination);
    }

    function analyzeAudio(now) {
      if (!aiEnabled || video.paused || !analyser) {
        rafId = 0;
        return;
      }

      const level = readAudioLevel();
      const target = smartTargetSpeed(level, now);

      if (Math.abs(video.playbackRate - target) > 0.05) {
        video.playbackRate = target;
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
      if (video.paused || now - lastAnalyticsAt < ANALYTICS_INTERVAL_MS) return;

      const elapsed = (now - lastAnalyticsAt) / 1000;
      const saved = Math.max(0, elapsed - elapsed / Math.max(1, video.playbackRate));
      lastAnalyticsAt = now;

      if (saved > 0.5) {
        chrome.runtime.sendMessage({
          type: "SMARTSPEED_ANALYTICS_TICK",
          host,
          secondsSaved: saved
        }).catch(() => {});
      }
    }

    function destroy() {
      stopAiLoop();
      ui.smartSpeedResizeObserver?.disconnect();
      video.removeEventListener("play", startAiLoop);
      video.removeEventListener("pause", stopAiLoop);
      video.removeEventListener("ratechange", syncFromVideo);
      video.removeEventListener("emptied", stopAiLoop);
      document.removeEventListener("pointermove", drag);
      document.removeEventListener("pointerup", endDrag);
      try {
        source?.disconnect();
        analyser?.disconnect();
        audioContext?.close();
      } catch {
        // Audio nodes can already be closed by the browser.
      }
      ui.remove();
    }

    const api = {
      mount,
      applySpeed,
      setAi,
      destroy,
      video,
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
    for (const [video, controller] of managedVideos.entries()) {
      controller.destroy();
      managedVideos.delete(video);
    }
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
    const videos = [...document.querySelectorAll("video")].filter((video) => managedVideos.has(video));
    const playing = videos.find((video) => !video.paused && video.readyState > 1);
    return managedVideos.get(playing || videos[0]);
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

      scanVideos();
      document.querySelectorAll("video").forEach((video) => {
        const controller = managedVideos.get(video);
        controller?.setAi(isAiEnabled());
      });
    });

    chrome.runtime.onMessage.addListener((message) => {
      if (message?.type !== "SMARTSPEED_TOGGLE_AI") return;
      const controller = activeVideoController();
      controller?.setAi(!controller.aiEnabled, true);
    });
  }
})();
