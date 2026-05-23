const SPEEDS = [1, 1.25, 1.5, 2, 3, 4, 6, 8, 10, 15];
const DEFAULTS = {
  enabled: true,
  preferredSpeed: 1.5,
  aiMode: false,
  studyMode: false,
  movieMode: false,
  siteSettings: {},
  analytics: { totalSecondsSaved: 0, sites: {} }
};

const els = {
  siteEnabled: document.querySelector("#siteEnabled"),
  speedRange: document.querySelector("#speedRange"),
  speedValue: document.querySelector("#speedValue"),
  presets: document.querySelector("#presets"),
  aiMode: document.querySelector("#aiMode"),
  studyMode: document.querySelector("#studyMode"),
  movieMode: document.querySelector("#movieMode"),
  timeSaved: document.querySelector("#timeSaved"),
  analyticsButton: document.querySelector("#analyticsButton")
};

let settings = { ...DEFAULTS };
let host = "";

init();

async function init() {
  settings = { ...DEFAULTS, ...(await chrome.storage.sync.get(Object.keys(DEFAULTS))) };
  host = await activeHost();
  renderPresets();
  render();
  bindEvents();
}

async function activeHost() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  try {
    return new URL(tab?.url || "").hostname;
  } catch {
    return "";
  }
}

function site() {
  return settings.siteSettings?.[host] || {};
}

function currentSpeed() {
  return Number(site().preferredSpeed || settings.preferredSpeed || 1);
}

function renderPresets() {
  els.presets.innerHTML = SPEEDS.map((speed) => {
    return `<button class="preset" data-speed="${speed}" type="button">${speed}x</button>`;
  }).join("");
}

function render() {
  const speed = currentSpeed();
  els.siteEnabled.checked = settings.enabled && site().enabled !== false;
  els.speedRange.value = speed;
  els.speedValue.textContent = `${formatSpeed(speed)}x`;
  els.aiMode.checked = Boolean(site().aiMode ?? settings.aiMode);
  els.studyMode.checked = Boolean(settings.studyMode);
  els.movieMode.checked = Boolean(settings.movieMode);
  els.timeSaved.textContent = formatDuration(settings.analytics?.totalSecondsSaved || 0);

  document.querySelectorAll(".preset").forEach((button) => {
    button.classList.toggle("active", Number(button.dataset.speed) === speed);
  });
}

function bindEvents() {
  els.siteEnabled.addEventListener("change", () => saveSite({ enabled: els.siteEnabled.checked }));
  els.speedRange.addEventListener("input", () => saveSite({ preferredSpeed: Number(els.speedRange.value) }));
  els.aiMode.addEventListener("change", () => saveSite({ aiMode: els.aiMode.checked }));
  els.studyMode.addEventListener("change", () => saveGlobal({ studyMode: els.studyMode.checked }));
  els.movieMode.addEventListener("change", () => saveGlobal({ movieMode: els.movieMode.checked }));
  els.analyticsButton.addEventListener("click", () => chrome.tabs.create({ url: chrome.runtime.getURL("analytics.html") }));

  els.presets.addEventListener("click", (event) => {
    const button = event.target.closest("[data-speed]");
    if (!button) return;
    saveSite({ preferredSpeed: Number(button.dataset.speed) });
  });
}

async function saveSite(patch) {
  settings.siteSettings = {
    ...(settings.siteSettings || {}),
    [host]: {
      ...site(),
      ...patch
    }
  };
  await chrome.storage.sync.set({ siteSettings: settings.siteSettings });
  render();
}

async function saveGlobal(patch) {
  settings = { ...settings, ...patch };
  await chrome.storage.sync.set(patch);
  render();
}

function formatSpeed(speed) {
  return Number(speed.toFixed(2)).toString();
}

function formatDuration(seconds) {
  if (seconds < 3600) return `${Math.round(seconds / 60)}m`;
  return `${(seconds / 3600).toFixed(1)}h`;
}
