const DEFAULT_SETTINGS = {
  enabled: true,
  preferredSpeed: 1.5,
  aiMode: false,
  studyMode: false,
  movieMode: false,
  siteSettings: {},
  analytics: {
    totalSecondsSaved: 0,
    sites: {}
  }
};

chrome.runtime.onInstalled.addListener(async () => {
  const current = await chrome.storage.sync.get(Object.keys(DEFAULT_SETTINGS));
  await chrome.storage.sync.set({ ...DEFAULT_SETTINGS, ...current });
});

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== "toggle-ai-mode" || !tab?.id) return;

  try {
    await chrome.tabs.sendMessage(tab.id, { type: "SMARTSPEED_TOGGLE_AI" });
  } catch {
    // Some browser pages and extension pages do not accept content messages.
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "SMARTSPEED_GET_TAB_HOST") {
    try {
      const url = sender?.tab?.url ? new URL(sender.tab.url) : null;
      sendResponse({ host: url?.hostname || "" });
    } catch {
      sendResponse({ host: "" });
    }
    return true;
  }

  if (message?.type === "SMARTSPEED_ANALYTICS_TICK") {
    updateAnalytics(message).then(() => sendResponse({ ok: true }));
    return true;
  }

  return false;
});

async function updateAnalytics({ host, secondsSaved }) {
  if (!host || !Number.isFinite(secondsSaved) || secondsSaved <= 0) return;

  const { analytics = DEFAULT_SETTINGS.analytics } = await chrome.storage.sync.get("analytics");
  const sites = analytics.sites || {};
  const site = sites[host] || { secondsSaved: 0, sessions: 0 };

  site.secondsSaved += secondsSaved;
  site.sessions += 1;
  sites[host] = site;

  await chrome.storage.sync.set({
    analytics: {
      totalSecondsSaved: (analytics.totalSecondsSaved || 0) + secondsSaved,
      sites
    }
  });
}
