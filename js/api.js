// Old Hong Kong: 100 Years Ago — CORS-Safe Google Apps Script API Client
//
// Why text/plain for POST?
// Google Apps Script Web Apps do not answer browser CORS OPTIONS preflight requests.
// Using GET with no custom headers for reads and POST with Content-Type: text/plain;charset=utf-8
// keeps every call a CORS "simple request" (zero OPTIONS preflight) while still transmitting JSON
// that Apps Script parses via JSON.parse(e.postData.contents).

window.ClassroomAPI = (() => {
  const cfg = window.GAME_CONFIG || {};
  const DEFAULT_TIMEOUT = cfg.REQUEST_TIMEOUT_MS || 25000;

  function isAllowedEndpoint(url) {
    if (!url || typeof url !== "string") return false;
    const trimmed = url.trim();
    return (
      /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec(\?.*)?$/.test(trimmed) ||
      /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/.*)?$/.test(trimmed)
    );
  }

  function getEndpoint() {
    try {
      const params = new URLSearchParams(window.location.search);
      const qp = params.get("api");
      if (qp && isAllowedEndpoint(qp)) return qp.trim();
    } catch (_) {}

    if (cfg.APPS_SCRIPT_URL && cfg.APPS_SCRIPT_URL.trim()) {
      return cfg.APPS_SCRIPT_URL.trim();
    }
    return "";
  }

  function isConfigured() {
    return Boolean(getEndpoint());
  }

  async function fetchWithTimeout(url, options, timeoutMs = DEFAULT_TIMEOUT) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetch(url, {
        ...options,
        redirect: "follow",
        signal: controller.signal
      });
      const text = await resp.text();
      let data;
      try {
        data = JSON.parse(text);
      } catch (parseErr) {
        throw new Error(
          resp.ok
            ? "Unexpected non-JSON response from Apps Script. Check Web App access is set to 'Anyone'."
            : `HTTP ${resp.status}: Server error communicating with leaderboard.`
        );
      }
      if (!resp.ok && data && data.ok !== false) {
        data.ok = false;
        data.error = data.error || `HTTP ${resp.status}`;
      }
      return data;
    } catch (err) {
      if (err && err.name === "AbortError") {
        throw new Error("Connection timed out. Please check Wi-Fi and try again.");
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  async function getLeaderboard() {
    const endpoint = getEndpoint();
    if (!endpoint) {
      return { ok: false, code: "NOT_CONFIGURED", error: "Google Apps Script URL is not configured in js/config.js." };
    }
    const sep = endpoint.includes("?") ? "&" : "?";
    const url = `${endpoint}${sep}action=leaderboard&t=${Date.now()}`;
    return fetchWithTimeout(url, { method: "GET" });
  }

  async function postAction(payload, { retries = 2, onRetry = null } = {}) {
    const endpoint = getEndpoint();
    if (!endpoint) {
      return { ok: false, code: "NOT_CONFIGURED", error: "Google Apps Script URL is not configured in js/config.js." };
    }

    let lastErr = null;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const res = await fetchWithTimeout(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "text/plain;charset=utf-8"
          },
          body: JSON.stringify(payload)
        });

        if (res && res.ok === false && res.code === "BUSY" && attempt < retries) {
          if (typeof onRetry === "function") onRetry(attempt + 1, "Classroom busy, retrying...");
          await new Promise((r) => setTimeout(r, 450 * (attempt + 1) + Math.random() * 350));
          continue;
        }
        return res;
      } catch (err) {
        lastErr = err;
        if (attempt < retries) {
          if (typeof onRetry === "function") onRetry(attempt + 1, "Still connecting, retrying...");
          await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
          continue;
        }
      }
    }
    throw lastErr || new Error("Network error contacting Google Sheets leaderboard.");
  }

  function joinSeat(playerNumber, clientToken, opts = {}) {
    return postAction({
      action: "join",
      playerNumber,
      clientToken
    }, { retries: 2, onRetry: opts.onRetry || null });
  }

  function submitQuestion({ sessionId, playerNumber, clientToken, questionId, pointsEarned, firstTry }) {
    return postAction({
      action: "submit",
      sessionId,
      playerNumber,
      clientToken,
      questionId,
      pointsEarned,
      firstTry
    }, { retries: 3 });
  }

  function teacherReset({ teacherSecret, scope, playerNumber }) {
    return postAction({
      action: "reset",
      teacherSecret,
      scope,
      playerNumber
    }, { retries: 1 });
  }

  return {
    getEndpoint,
    isConfigured,
    getLeaderboard,
    joinSeat,
    submitQuestion,
    teacherReset
  };
})();
