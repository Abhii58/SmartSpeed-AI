const DEFAULT_ANALYTICS = { totalSecondsSaved: 0, sites: {} };

init();

async function init() {
  const { analytics = DEFAULT_ANALYTICS } = await chrome.storage.sync.get("analytics");
  document.querySelector("#totalHours").textContent = ((analytics.totalSecondsSaved || 0) / 3600).toFixed(1);

  const rows = Object.entries(analytics.sites || {})
    .sort(([, a], [, b]) => (b.secondsSaved || 0) - (a.secondsSaved || 0))
    .slice(0, 12);

  document.querySelector("#sites").innerHTML = rows.length
    ? rows.map(([host, data]) => siteRow(host, data)).join("")
    : `<div class="site"><strong>No sessions yet</strong><span>Start watching to collect stats</span></div>`;
}

function siteRow(host, data) {
  const minutes = Math.round((data.secondsSaved || 0) / 60);
  return `
    <article class="site">
      <strong>${escapeHtml(host)}</strong>
      <span>${minutes}m saved · ${data.sessions || 0} sessions</span>
    </article>
  `;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[char];
  });
}
