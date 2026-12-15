// Old Hong Kong: 100 Years Ago — Genuine Real-Time 40-Student Classroom Game Engine
// Backed by Google Sheets + Google Apps Script (zero simulated players, zero BroadcastChannel)

(() => {
  const CFG = window.GAME_CONFIG || {};
  const API = window.ClassroomAPI;
  const QUESTIONS = window.QUESTIONS;
  const GAME_IMAGES = window.GAME_IMAGES;
  const SFX = window.GameSound;

  const MAX_PLAYERS = CFG.MAX_PLAYERS || 40;
  const POLL_INTERVAL_MS = CFG.POLL_INTERVAL_MS || 5000;
  const STORAGE_KEY_PREFIX = "old_hk_seat_token_v2_";
  const STREAK_KEY_PREFIX = "old_hk_seat_streak_v2_";

  const state = {
    phase: "lobby", // "lobby" | "playing" | "leaderboard"
    spectatorMode: false, // true when teacher opens "Watch Live Board" without occupying a seat
    sessionId: "",
    mySeat: null,
    clientToken: "",
    sortMode: "score", // "score" | "number"
    showEmptySeats: false,
    currentQ: 0,
    attempts: 0,
    hintsUsed: 0,
    roundLocked: false,
    savingQuestion: false,
    pendingSubmission: null,
    completedQuestionIds: new Set(),
    tiles: [],
    placedIds: [],
    myScore: 0,
    myStreak: 0,
    myFirstTryCount: 0,
    gameStartTime: 0,
    finishedAt: null,
    leaderboard: [], // ONLY genuine participating players returned by Google Sheets
    lastSyncOk: false,
    lastSyncTime: null,
    lastServerTime: "", // monotonic ISO timestamp guard against out-of-order responses
    syncGeneration: 0,  // increments on every mutation (join/submit/reset) to discard stale polls
    pollTimer: null,
    inFlightPoll: false,
    sessionChangedDetected: false,
    flashMap: new Map()
  };

  const $ = (id) => document.getElementById(id);

  // ==================== CLIENT TOKEN & STREAK STORAGE ====================
  function generateToken() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID();
    }
    return "tk_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 14);
  }

  function hasSavedSeatToken(sessionId, playerNumber) {
    if (!sessionId) return false;
    try {
      const val = localStorage.getItem(`${STORAGE_KEY_PREFIX}${sessionId}_${playerNumber}`);
      return Boolean(val && val.length >= 8);
    } catch (_) {
      return false;
    }
  }

  function getOrCreateSeatToken(sessionId, playerNumber) {
    const key = `${STORAGE_KEY_PREFIX}${sessionId || "default"}_${playerNumber}`;
    try {
      const existing = localStorage.getItem(key);
      if (existing && existing.length >= 8) return existing;
      const fresh = generateToken();
      localStorage.setItem(key, fresh);
      return fresh;
    } catch (_) {
      return generateToken();
    }
  }

  function loadSavedStreak(sessionId, playerNumber) {
    try {
      const v = parseInt(localStorage.getItem(`${STREAK_KEY_PREFIX}${sessionId}_${playerNumber}`), 10);
      return isNaN(v) || v < 0 ? 0 : v;
    } catch (_) {
      return 0;
    }
  }

  function saveStreak(sessionId, playerNumber, streak) {
    if (!sessionId || !playerNumber) return;
    try {
      localStorage.setItem(`${STREAK_KEY_PREFIX}${sessionId}_${playerNumber}`, String(streak));
    } catch (_) {}
  }

  function formatClock(ts) {
    const d = ts ? new Date(ts) : new Date();
    const pad = (n) => (n < 10 ? "0" : "") + n;
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  // ==================== POLLING & RACE-FREE LEADERBOARD SYNC ====================
  function startPolling() {
    stopPolling();
    pollLeaderboardOnce();
    state.pollTimer = setInterval(pollLeaderboardOnce, POLL_INTERVAL_MS);
  }

  function stopPolling() {
    if (state.pollTimer) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
  }

  async function pollLeaderboardOnce() {
    if (state.inFlightPoll) return;
    if (!API.isConfigured()) {
      updateLobbyConnectionUI("unconfigured", "Setup needed: Paste your deployed Google Apps Script Web App URL into js/config.js.");
      return;
    }

    const genAtStart = state.syncGeneration;
    state.inFlightPoll = true;
    try {
      const res = await API.getLeaderboard();
      if (!res || !res.ok) {
        throw new Error((res && res.error) || "Unable to fetch classroom leaderboard.");
      }

      // Discard stale poll if a newer join/submit/reset completed while this GET was in flight
      if (genAtStart !== state.syncGeneration) {
        return;
      }

      // Discard out-of-order snapshot if serverTime is strictly older than our last applied snapshot
      if (res.serverTime && state.lastServerTime && res.serverTime < state.lastServerTime) {
        return;
      }

      handleServerLeaderboardSnapshot(res.sessionId, res.players || [], res.serverTime);
      state.lastSyncOk = true;
      state.lastSyncTime = Date.now();
      updateLobbyConnectionUI(
        "connected",
        `Connected to Google Sheets • ${(res.players || []).length} of ${MAX_PLAYERS} students joined`
      );
    } catch (err) {
      state.lastSyncOk = false;
      const msg = err && err.message ? err.message : "Connection error";
      updateLobbyConnectionUI("error", `Connection issue: ${msg}`);
      updateSyncStatusText("Reconnecting...");
    } finally {
      state.inFlightPoll = false;
    }
  }

  function handleServerLeaderboardSnapshot(serverSessionId, players, serverTime) {
    if (serverTime && (!state.lastServerTime || serverTime > state.lastServerTime)) {
      state.lastServerTime = serverTime;
    }

    // Detect if teacher reset the session while student is playing or viewing final leaderboard
    if (
      state.phase !== "lobby" &&
      !state.spectatorMode &&
      state.sessionId &&
      serverSessionId &&
      serverSessionId !== state.sessionId
    ) {
      state.sessionChangedDetected = true;
      $("sessionResetBanner").classList.remove("hidden");
    }

    if (state.phase === "lobby" || state.spectatorMode || !state.sessionId) {
      state.sessionId = serverSessionId || state.sessionId;
    }

    // Track score increases for subtle highlight flash
    const prevScores = new Map(state.leaderboard.map((p) => [p.playerNumber, p.score]));
    const now = Date.now();
    (players || []).forEach((p) => {
      const prev = prevScores.get(p.playerNumber);
      if (typeof prev === "number" && p.score > prev) {
        state.flashMap.set(p.playerNumber, { delta: p.score - prev, until: now + 2200 });
      }
    });

    state.leaderboard = (players || []).slice();

    // Sync local HUD with canonical server score (only when no local save is pending)
    if (state.mySeat && !state.pendingSubmission && !state.savingQuestion) {
      const me = state.leaderboard.find((p) => p.playerNumber === state.mySeat);
      if (me) {
        // Never regress locally confirmed score if a server mirror lagged
        if (me.score >= state.myScore) {
          state.myScore = me.score;
          state.myFirstTryCount = me.firstTryCount;
        }
      }
    }

    state.lastSyncTime = Date.now();
    renderLobbyTakenSeats();
    renderSeatPickerGrid();

    if (state.phase === "playing") {
      updateHud();
      renderPlayersColumn();
    } else if (state.phase === "leaderboard") {
      renderLeaderboardScreen();
    }
    updateSyncStatusText(`Synced ${formatClock(state.lastSyncTime)}`);
  }

  function updateLobbyConnectionUI(status, text) {
    const dot = $("lobbyConnDot");
    const txt = $("lobbyConnText");
    const badge = $("lobbySessionBadge");
    if (!dot || !txt) return;

    txt.textContent = text;
    if (status === "connected") {
      dot.className = "inline-block h-2.5 w-2.5 shrink-0 rounded-full bg-[#1F5B3C]";
      if (state.sessionId) {
        badge.textContent = `Session: ${state.sessionId}`;
        badge.classList.remove("hidden");
      }
    } else if (status === "unconfigured") {
      dot.className = "inline-block h-2.5 w-2.5 shrink-0 rounded-full bg-[#C8922E]";
      badge.classList.add("hidden");
    } else {
      dot.className = "inline-block h-2.5 w-2.5 shrink-0 rounded-full bg-[#A62B22]";
    }
  }

  function updateSyncStatusText(label) {
    const el = $("colSyncStatus");
    if (el) el.textContent = label;
    const lbEl = $("lbLastSyncLabel");
    if (lbEl) lbEl.textContent = label;
  }

  function renderLobbyTakenSeats() {
    const wrap = $("lobbyTakenWrap");
    const list = $("lobbyTakenList");
    const summary = $("lobbyTakenSummary");
    if (!wrap || !list) return;
    if (!state.leaderboard.length) {
      wrap.classList.add("hidden");
      return;
    }
    const ranked = getRankedPlayers();
    const doneCount = ranked.filter((p) => p.finished || p.questionsCompleted >= QUESTIONS.length).length;
    if (summary) {
      summary.textContent = `${ranked.length} joined • ${doneCount} finished`;
    }
    list.innerHTML = ranked.map((p, idx) => `
      <span class="inline-flex items-center gap-1.5 rounded-lg border border-[#D8BE94] bg-[#FFFDF8] px-2 py-1 text-xs font-bold text-[#2C1D14] tabular-nums">
        <span class="text-[#8A5812]">#${idx + 1}</span>
        <span>${p.name}</span>
        <span class="text-[#1F5B3C]">${p.score} pts</span>
        <span class="text-[11px] font-normal text-[#7A614E]">(${p.finished ? "10/10 ✓" : `Q${p.questionsCompleted}/10`})</span>
      </span>
    `).join("");
    wrap.classList.remove("hidden");
  }

  function renderSeatPickerGrid() {
    const grid = $("seatPickerGrid");
    if (!grid) return;
    const selectedVal = parseInt($("inputPlayerNumber").value, 10) || 0;
    const activeMap = new Map(state.leaderboard.map((p) => [p.playerNumber, p]));

    let html = "";
    for (let n = 1; n <= MAX_PLAYERS; n++) {
      const taken = activeMap.has(n);
      const isMineSaved = taken && hasSavedSeatToken(state.sessionId, n);
      const isSelected = selectedVal === n;

      let cls = "rounded-lg border px-1 py-1.5 text-xs font-bold tabular-nums transition cursor-pointer ";
      let title = `Select Player ${n}`;

      if (isSelected) {
        cls += "border-[#A62B22] bg-[#A62B22] text-white ring-2 ring-[#E2B256]";
      } else if (isMineSaved) {
        cls += "border-[#1F5B3C] bg-[#1F5B3C] text-[#FFF8E8] hover:brightness-110";
        title = `Player ${n} — Your saved seat (click to resume)`;
      } else if (taken) {
        cls += "border-[#CBB697] bg-[#E3D5BE] text-[#7D6852] hover:bg-[#DAC7A9]";
        const p = activeMap.get(n);
        title = `Player ${n} is currently taken (${p.score} pts, Q${p.questionsCompleted}/10)`;
      } else {
        cls += "border-[#D8BE94] bg-[#FFFBF2] text-[#2C1D14] hover:border-[#A62B22] hover:bg-[#FFF2D6]";
      }

      html += `<button type="button" data-seat="${n}" title="${title}" class="${cls}">${n}</button>`;
    }
    grid.innerHTML = html;
  }

  function showLobbyError(msg) {
    const box = $("lobbyErrorBox");
    if (!msg) {
      box.classList.add("hidden");
      box.textContent = "";
      return;
    }
    box.textContent = msg;
    box.classList.remove("hidden");
  }

  // ==================== JOIN CLASSROOM / WATCH LIVE BOARD ====================
  async function handleJoinSubmit(e) {
    e.preventDefault();
    showLobbyError("");

    if (!API.isConfigured()) {
      showLobbyError("Please configure your Google Apps Script Web App URL in js/config.js before starting.");
      return;
    }

    const rawVal = $("inputPlayerNumber").value.trim();
    const num = Number(rawVal);
    if (!rawVal || !Number.isInteger(num) || num < 1 || num > MAX_PLAYERS) {
      showLobbyError(`Please enter a whole Player Number from 1 to ${MAX_PLAYERS}.`);
      $("inputPlayerNumber").focus();
      return;
    }

    const btn = $("btnStartGame");
    btn.disabled = true;
    btn.textContent = "Joining Classroom...";

    try {
      // Use existing per-session seat token if already saved; otherwise use persistent device token
      // so joining completes in ONE single POST request without waiting for a separate pre-join GET.
      const token = (state.sessionId && hasSavedSeatToken(state.sessionId, num))
        ? getOrCreateSeatToken(state.sessionId, num)
        : getOrCreateSeatToken("device", num);

      const res = await API.joinSeat(num, token, {
        onRetry: (_attempt, msg) => {
          btn.textContent = msg;
        }
      });

      if (!res || !res.ok) {
        if (res && res.code === "SEAT_TAKEN") {
          showLobbyError(res.error || `Player ${num} is already in use by another device. Please pick a different number or ask your teacher.`);
          pollLeaderboardOnce();
          return;
        }
        throw new Error((res && res.error) || "Could not join classroom session.");
      }

      state.syncGeneration++;
      state.sessionId = res.sessionId;
      try {
        localStorage.setItem(`${STORAGE_KEY_PREFIX}${state.sessionId}_${num}`, token);
      } catch (_) {}

      state.spectatorMode = false;
      state.mySeat = num;
      state.clientToken = token;
      state.sessionChangedDetected = false;
      $("sessionResetBanner").classList.add("hidden");

      const player = res.player || {
        playerNumber: num,
        score: 0,
        questionsCompleted: 0,
        completedQuestionIds: [],
        firstTryCount: 0,
        finished: false
      };

      state.myScore = player.score || 0;
      state.myFirstTryCount = player.firstTryCount || 0;
      state.myStreak = res.resumed ? loadSavedStreak(state.sessionId, num) : 0;
      if (!res.resumed) saveStreak(state.sessionId, num, 0);
      state.completedQuestionIds = new Set(player.completedQuestionIds || []);
      state.gameStartTime = player.startedAt ? Date.parse(player.startedAt) || Date.now() : Date.now();
      state.finishedAt = player.finishedAt ? Date.parse(player.finishedAt) || null : null;
      state.pendingSubmission = null;

      if (Array.isArray(res.leaderboard)) {
        handleServerLeaderboardSnapshot(res.sessionId, res.leaderboard, res.serverTime);
      }

      enterGameOrLeaderboard(player);
      SFX.click();
    } catch (err) {
      showLobbyError(err && err.message ? err.message : "Failed to connect to Google Sheets leaderboard.");
    } finally {
      btn.disabled = false;
      btn.textContent = "Join Classroom & Start →";
    }
  }

  function openWatchLiveBoard() {
    if (!API.isConfigured()) {
      showLobbyError("Please configure your Google Apps Script Web App URL in js/config.js first.");
      return;
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
    state.spectatorMode = true;
    state.mySeat = null;
    state.phase = "leaderboard";
    $("screenLobby").classList.add("hidden");
    $("screenGame").classList.add("hidden");
    $("screenLeaderboard").classList.remove("hidden");
    $("btnReturnLobby").classList.remove("hidden");
    $("btnReturnLobby").textContent = "Back to Lobby";
    renderLeaderboardScreen();
    pollLeaderboardOnce();
  }

  function enterGameOrLeaderboard(player) {
    window.scrollTo({ top: 0, behavior: "smooth" });
    $("screenLobby").classList.add("hidden");
    $("btnReturnLobby").classList.remove("hidden");
    $("btnReturnLobby").textContent = "Leave Seat";

    if (player.finished || state.completedQuestionIds.size >= QUESTIONS.length) {
      state.phase = "leaderboard";
      $("screenGame").classList.add("hidden");
      $("screenLeaderboard").classList.remove("hidden");
      renderLeaderboardScreen();
      return;
    }

    let startIdx = 0;
    for (let i = 0; i < QUESTIONS.length; i++) {
      if (!state.completedQuestionIds.has(QUESTIONS[i].id)) {
        startIdx = i;
        break;
      }
    }

    state.phase = "playing";
    $("screenLeaderboard").classList.add("hidden");
    $("screenGame").classList.remove("hidden");
    $("hudPlayerBadge").textContent = `Player ${state.mySeat} (You)`;

    loadRound(startIdx);
    renderPlayersColumn();
  }

  function returnToLobby() {
    window.scrollTo({ top: 0, behavior: "smooth" });
    stopConfetti();
    state.phase = "lobby";
    state.spectatorMode = false;
    state.mySeat = null;
    state.clientToken = "";
    state.pendingSubmission = null;
    state.sessionChangedDetected = false;
    $("sessionResetBanner").classList.add("hidden");
    $("screenGame").classList.add("hidden");
    $("screenLeaderboard").classList.add("hidden");
    $("screenLobby").classList.remove("hidden");
    $("btnReturnLobby").classList.add("hidden");
    pollLeaderboardOnce();
  }

  // ==================== ROUND & SENTENCE TILE LOGIC (UNCHANGED RULES) ====================
  function shuffleGuaranteed(arr) {
    const copy = arr.slice();
    if (copy.length <= 1) return copy;
    let tries = 0;
    do {
      for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
      }
      tries++;
    } while (copy.every((v, idx) => v === arr[idx]) && tries < 15);
    return copy;
  }

  function loadRound(index) {
    state.currentQ = index;
    state.attempts = 0;
    state.hintsUsed = 0;
    state.roundLocked = false;
    state.savingQuestion = false;
    state.pendingSubmission = null;
    state.placedIds = [];

    const q = QUESTIONS[index];

    $("hudRoundText").textContent = `Question ${index + 1} of ${QUESTIONS.length}`;
    $("qStructureLabel").textContent = q.structure;
    $("qVocabLabel").textContent = q.vocab;
    $("qAttemptBadge").textContent = "First try: +100 pts (+streak bonus)";
    $("qImage").src = q.image;
    $("qSpeakerAvatar").src = q.speaker.avatar;
    $("qSpeakerName").textContent = q.speaker.name;
    $("qSpeakerRole").textContent = q.speaker.role;
    $("qCueText").textContent = q.cue;
    $("qInstruction").textContent = q.instruction;

    const fb = $("feedbackBox");
    fb.classList.add("hidden");
    fb.className = "hidden rounded-xl border-2 p-3.5 text-sm animate-pop";
    $("saveStatusRow").classList.add("hidden");
    $("btnRetrySave").classList.add("hidden");

    $("btnCheck").classList.remove("hidden");
    $("btnNext").classList.add("hidden");
    $("btnNext").disabled = false;
    $("btnHint").disabled = false;

    const tray = $("answerTray");
    tray.classList.remove("tray-correct", "tray-wrong", "drag-over");

    const shuffled = shuffleGuaranteed(q.words);
    state.tiles = shuffled.map((text, idx) => ({
      id: `t_${index}_${idx}`,
      text,
      placed: false,
      hintLocked: false
    }));

    renderRoundDots();
    renderTiles();
    updateHud();
  }

  function renderRoundDots() {
    const wrap = $("roundStepDots");
    wrap.innerHTML = "";
    for (let i = 0; i < QUESTIONS.length; i++) {
      const qId = QUESTIONS[i].id;
      const dot = document.createElement("div");
      let cls = "h-2.5 rounded-full transition-all ";
      if (state.completedQuestionIds.has(qId)) {
        cls += "bg-[#1F5B3C]";
      } else if (i === state.currentQ && state.phase === "playing") {
        cls += "bg-[#A62B22] ring-2 ring-[#E2B256]";
      } else {
        cls += "bg-[#DFC9A4]";
      }
      dot.className = cls;
      dot.title = `Question ${qId}`;
      wrap.appendChild(dot);
    }
  }

  function renderTiles(highlightWrongIndices = null) {
    const tray = $("answerTray");
    const bank = $("wordBank");
    tray.innerHTML = "";
    bank.innerHTML = "";

    if (state.placedIds.length === 0) {
      const ph = document.createElement("span");
      ph.id = "trayPlaceholder";
      ph.className = "text-sm italic text-[#8D745E] select-none px-1";
      ph.textContent = "Tap the scrambled word tiles below to assemble the sentence...";
      tray.appendChild(ph);
    } else {
      state.placedIds.forEach((tileId, pos) => {
        const tile = state.tiles.find((t) => t.id === tileId);
        if (!tile) return;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.dataset.tileId = tile.id;
        btn.draggable = !state.roundLocked && !tile.hintLocked;

        let extraCls = "placed";
        if (state.roundLocked) {
          extraCls = "correct-tile";
        } else if (highlightWrongIndices && highlightWrongIndices.has(pos)) {
          extraCls = "wrong-tile";
        } else if (tile.hintLocked) {
          extraCls = "hint-locked";
        }

        btn.className = `word-tile ${extraCls}`;
        btn.textContent = tile.text;
        btn.title = state.roundLocked ? "" : (tile.hintLocked ? "Hint word (locked)" : "Click to remove");

        btn.addEventListener("click", () => {
          if (state.roundLocked || tile.hintLocked) return;
          removeTileFromTray(tile.id);
        });

        btn.addEventListener("dragstart", (e) => {
          e.dataTransfer.setData("text/plain", tile.id);
        });
        btn.addEventListener("dragover", (e) => {
          if (!state.roundLocked) e.preventDefault();
        });
        btn.addEventListener("drop", (e) => {
          e.preventDefault();
          if (state.roundLocked) return;
          const draggedId = e.dataTransfer.getData("text/plain");
          if (!draggedId || draggedId === tile.id) return;
          reorderOrInsertTile(draggedId, pos);
        });

        tray.appendChild(btn);
      });
    }

    const unplaced = state.tiles.filter((t) => !t.placed);
    if (unplaced.length === 0) {
      const doneNote = document.createElement("span");
      doneNote.className = "text-xs font-semibold text-[#1F5B3C] select-none";
      doneNote.textContent = "All word tiles placed! Press Check Sentence when ready.";
      bank.appendChild(doneNote);
    } else {
      unplaced.forEach((tile) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.dataset.tileId = tile.id;
        btn.draggable = !state.roundLocked;
        btn.className = "word-tile";
        btn.textContent = tile.text;
        btn.addEventListener("click", () => {
          if (state.roundLocked) return;
          placeTileInTray(tile.id);
        });
        btn.addEventListener("dragstart", (e) => {
          e.dataTransfer.setData("text/plain", tile.id);
        });
        bank.appendChild(btn);
      });
    }

    const hasEditablePlaced = state.placedIds.some((id) => {
      const t = state.tiles.find((x) => x.id === id);
      return t && !t.hintLocked;
    });
    $("btnUndo").disabled = state.roundLocked || !hasEditablePlaced;
    $("btnClear").disabled = state.roundLocked || !hasEditablePlaced;
    $("btnCheck").disabled = state.roundLocked || state.placedIds.length !== state.tiles.length;
  }

  function placeTileInTray(tileId) {
    const tile = state.tiles.find((t) => t.id === tileId);
    if (!tile || tile.placed) return;
    tile.placed = true;
    state.placedIds.push(tileId);
    $("answerTray").classList.remove("tray-wrong");
    SFX.click();
    renderTiles();
  }

  function removeTileFromTray(tileId) {
    const tile = state.tiles.find((t) => t.id === tileId);
    if (!tile || !tile.placed || tile.hintLocked) return;
    tile.placed = false;
    state.placedIds = state.placedIds.filter((id) => id !== tileId);
    $("answerTray").classList.remove("tray-wrong");
    SFX.remove();
    renderTiles();
  }

  function reorderOrInsertTile(draggedId, targetPos) {
    const tile = state.tiles.find((t) => t.id === draggedId);
    if (!tile || tile.hintLocked) return;
    const existingIdx = state.placedIds.indexOf(draggedId);
    if (existingIdx !== -1) {
      state.placedIds.splice(existingIdx, 1);
    } else {
      tile.placed = true;
    }
    let lockedPrefix = 0;
    while (lockedPrefix < state.placedIds.length) {
      const t = state.tiles.find((x) => x.id === state.placedIds[lockedPrefix]);
      if (t && t.hintLocked) lockedPrefix++;
      else break;
    }
    const safePos = Math.max(lockedPrefix, Math.min(targetPos, state.placedIds.length));
    state.placedIds.splice(safePos, 0, draggedId);
    SFX.click();
    renderTiles();
  }

  function undoLastTile() {
    if (state.roundLocked) return;
    for (let i = state.placedIds.length - 1; i >= 0; i--) {
      const t = state.tiles.find((x) => x.id === state.placedIds[i]);
      if (t && !t.hintLocked) {
        removeTileFromTray(t.id);
        return;
      }
    }
  }

  function clearEditableTiles() {
    if (state.roundLocked) return;
    const kept = [];
    state.placedIds.forEach((id) => {
      const t = state.tiles.find((x) => x.id === id);
      if (t && t.hintLocked) {
        kept.push(id);
      } else if (t) {
        t.placed = false;
      }
    });
    state.placedIds = kept;
    $("answerTray").classList.remove("tray-wrong");
    SFX.remove();
    renderTiles();
  }

  function useHint() {
    if (state.roundLocked) return;
    const q = QUESTIONS[state.currentQ];
    const expectedWords = q.words;

    let targetIdx = 0;
    while (targetIdx < expectedWords.length && targetIdx < state.placedIds.length) {
      const t = state.tiles.find((x) => x.id === state.placedIds[targetIdx]);
      if (t && t.text === expectedWords[targetIdx]) {
        t.hintLocked = true;
        targetIdx++;
      } else {
        break;
      }
    }

    if (targetIdx >= expectedWords.length) return;

    for (let i = state.placedIds.length - 1; i >= targetIdx; i--) {
      const t = state.tiles.find((x) => x.id === state.placedIds[i]);
      if (t) {
        t.placed = false;
        t.hintLocked = false;
      }
    }
    state.placedIds = state.placedIds.slice(0, targetIdx);

    const neededWord = expectedWords[targetIdx];
    const matchTile = state.tiles.find((t) => !t.placed && t.text === neededWord);
    if (matchTile) {
      matchTile.placed = true;
      matchTile.hintLocked = true;
      state.placedIds.push(matchTile.id);
      state.hintsUsed++;
      SFX.click();
      renderTiles();
      updateAttemptLabel();
    }
  }

  function updateAttemptLabel() {
    const base = state.attempts === 0 ? 100 : (state.attempts === 1 ? 75 : 50);
    const net = Math.max(25, base - state.hintsUsed * 10);
    $("qAttemptBadge").textContent = `Current reward: +${net} pts`;
  }

  // ==================== CHECK SENTENCE & AUTO-SAVE TO GOOGLE SHEETS ====================
  function checkSentence() {
    if (state.roundLocked) return;
    if (state.placedIds.length !== state.tiles.length) return;

    const q = QUESTIONS[state.currentQ];
    const builtWords = state.placedIds.map((id) => state.tiles.find((t) => t.id === id).text);
    const builtStr = builtWords.join(" ");
    const isCorrect = q.accepted.includes(builtStr);

    const fb = $("feedbackBox");
    const tray = $("answerTray");

    if (isCorrect) {
      state.roundLocked = true;
      tray.classList.remove("tray-wrong");
      tray.classList.add("tray-correct");

      const basePts = state.attempts === 0 ? 100 : (state.attempts === 1 ? 75 : 50);
      const isFirstTry = state.attempts === 0 && state.hintsUsed === 0;
      if (isFirstTry) {
        state.myStreak++;
      } else {
        state.myStreak = 0;
      }
      saveStreak(state.sessionId, state.mySeat, state.myStreak);

      const streakBonus = state.myStreak >= 2 ? Math.min(30, (state.myStreak - 1) * 10) : 0;
      const earned = Math.max(25, basePts - state.hintsUsed * 10) + streakBonus;

      fb.className = "rounded-xl border-2 border-[#1F5B3C] bg-[#EBF7F0] p-3.5 text-sm text-[#143D27] animate-pop";
      $("fbAvatar").src = GAME_IMAGES.charAhMing;
      $("fbTitle").textContent = `Ding-Ding! Correct! +${earned} pts${streakBonus > 0 ? ` (incl. +${streakBonus} streak!)` : ""}`;
      $("fbMessage").textContent = q.hkFact;

      $("btnCheck").classList.add("hidden");
      $("btnNext").classList.remove("hidden");
      $("btnNext").disabled = true;
      $("btnNext").textContent = "Saving Score...";
      $("btnHint").disabled = true;

      SFX.tramDing();
      renderTiles();

      state.pendingSubmission = {
        sessionId: state.sessionId,
        playerNumber: state.mySeat,
        clientToken: state.clientToken,
        questionId: q.id,
        pointsEarned: earned,
        firstTry: isFirstTry
      };
      savePendingSubmission();
    } else {
      state.attempts++;
      state.myStreak = 0;
      saveStreak(state.sessionId, state.mySeat, 0);
      tray.classList.remove("tray-wrong");
      void tray.offsetWidth;
      tray.classList.add("tray-wrong");

      const wrongSet = new Set();
      builtWords.forEach((w, idx) => {
        if (w !== q.words[idx]) wrongSet.add(idx);
      });

      fb.className = "rounded-xl border-2 border-[#A62B22] bg-[#FDEEEB] p-3.5 text-sm text-[#6E1711] animate-pop";
      $("fbAvatar").src = q.speaker.avatar;
      $("fbTitle").textContent = "Almost there! Check the red word tiles:";
      $("fbMessage").textContent = q.hintTip;

      SFX.wrong();
      renderTiles(wrongSet);
      updateAttemptLabel();
      updateHud();
    }
  }

  async function savePendingSubmission() {
    if (!state.pendingSubmission || state.savingQuestion) return;

    state.savingQuestion = true;
    const statusRow = $("saveStatusRow");
    const statusText = $("saveStatusText");
    const retryBtn = $("btnRetrySave");

    statusRow.classList.remove("hidden");
    statusText.className = "text-[#8A5812]";
    statusText.textContent = "Saving progress to Google Sheets...";
    retryBtn.classList.add("hidden");
    $("btnNext").disabled = true;
    $("btnNext").textContent = "Saving Score...";

    try {
      const res = await API.submitQuestion(state.pendingSubmission);
      if (!res || !res.ok) {
        if (res && res.code === "SESSION_CHANGED") {
          state.sessionChangedDetected = true;
          $("sessionResetBanner").classList.remove("hidden");
          throw new Error(res.error || "The teacher started a new session.");
        }
        throw new Error((res && res.error) || "Could not save score to Google Sheets.");
      }

      // Bump syncGeneration so any older in-flight GET poll cannot overwrite this fresh result
      state.syncGeneration++;

      const p = res.player;
      state.myScore = p.score;
      state.myFirstTryCount = p.firstTryCount;
      state.completedQuestionIds = new Set(p.completedQuestionIds || []);
      if (p.finishedAt) state.finishedAt = Date.parse(p.finishedAt) || Date.now();
      state.pendingSubmission = null;

      if (Array.isArray(res.leaderboard)) {
        handleServerLeaderboardSnapshot(res.sessionId, res.leaderboard, res.serverTime);
      }

      const allTenDone = state.completedQuestionIds.size >= QUESTIONS.length;
      statusText.className = "text-[#1F5B3C]";
      if (allTenDone && p.timeTaken) {
        statusText.textContent = `Final result saved to Google Sheets (${p.name}, ${p.score}pts, ${p.timeTaken}) ✓`;
      } else {
        statusText.textContent = res.duplicate
          ? "Already saved to classroom leaderboard ✓"
          : "Saved to classroom leaderboard ✓";
      }
      retryBtn.classList.add("hidden");

      $("btnNext").disabled = false;
      $("btnNext").textContent = allTenDone
        ? "View Final Leaderboard →"
        : "Next Question →";

      renderRoundDots();
      updateHud();
      renderPlayersColumn();
    } catch (err) {
      statusText.className = "text-[#A62B22]";
      statusText.textContent = `Save failed: ${err && err.message ? err.message : "Network error"}.`;
      retryBtn.classList.remove("hidden");
      $("btnNext").disabled = true;
      $("btnNext").textContent = "Save Required Before Continuing";
    } finally {
      state.savingQuestion = false;
    }
  }

  function advanceAfterCorrect() {
    if (!state.roundLocked || state.savingQuestion || state.pendingSubmission) return;

    if (state.completedQuestionIds.size >= QUESTIONS.length) {
      state.phase = "leaderboard";
      window.scrollTo({ top: 0, behavior: "smooth" });
      $("screenGame").classList.add("hidden");
      $("screenLeaderboard").classList.remove("hidden");
      renderLeaderboardScreen();
      SFX.fanfare();
      launchConfetti();
      pollLeaderboardOnce();
      return;
    }

    let nextIdx = state.currentQ + 1;
    for (let i = 0; i < QUESTIONS.length; i++) {
      const idx = (state.currentQ + 1 + i) % QUESTIONS.length;
      if (!state.completedQuestionIds.has(QUESTIONS[idx].id)) {
        nextIdx = idx;
        break;
      }
    }
    loadRound(nextIdx);
    SFX.click();
  }

  // ==================== RENDER HUD & ALWAYS-VISIBLE LIVE CLASSROOM COLUMN ====================
  function getRankedPlayers() {
    return state.leaderboard.slice().sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (b.questionsCompleted !== a.questionsCompleted) return b.questionsCompleted - a.questionsCompleted;
      if (a.finishedAt && b.finishedAt && a.finishedAt !== b.finishedAt) {
        return a.finishedAt < b.finishedAt ? -1 : 1;
      }
      return a.playerNumber - b.playerNumber;
    });
  }

  function getRankMap() {
    const ranked = getRankedPlayers();
    const map = new Map();
    ranked.forEach((p, idx) => map.set(p.playerNumber, idx + 1));
    return map;
  }

  function updateHud() {
    const rankMap = getRankMap();
    const activeCount = Math.max(1, state.leaderboard.length);
    $("hudScore").textContent = state.myScore;
    $("hudRank").textContent = `#${rankMap.get(state.mySeat) || 1}`;
    $("hudActivePlayers").textContent = activeCount;
    $("hudStreak").textContent = state.myStreak;

    // Update compact top-3 live ticker for split-screen / phone views
    const ticker = $("compactTickerLeaders");
    if (ticker) {
      const top3 = getRankedPlayers().slice(0, 3);
      if (!top3.length) {
        ticker.innerHTML = `<span class="text-[#7A614E]">Waiting for live scores...</span>`;
      } else {
        ticker.innerHTML = top3.map((p, idx) => {
          const isMe = p.playerNumber === state.mySeat;
          return `<span class="inline-flex items-center gap-1 rounded px-1.5 py-0.5 ${isMe ? "bg-[#A62B22] text-white" : "bg-[#FFFDF8] border border-[#DFC9A4] text-[#2C1D14]"} tabular-nums">
            #${idx + 1} ${p.name}: ${p.score}pt (${p.questionsCompleted}/10)
          </span>`;
        }).join("");
      }
    }
  }

  function renderPlayersColumn() {
    const activePlayers = state.leaderboard;
    const activeCount = activePlayers.length;
    const finishedCount = activePlayers.filter((p) => p.finished || p.questionsCompleted >= QUESTIONS.length).length;
    const rankMap = getRankMap();
    const now = Date.now();

    $("colActiveCount").textContent = activeCount;
    $("colFinishedCount").textContent = finishedCount;
    const pctDone = activeCount > 0 ? Math.round((finishedCount / activeCount) * 100) : 0;
    $("colOverallBar").style.width = `${pctDone}%`;

    const myRank = rankMap.get(state.mySeat) || 1;
    const myQDone = state.completedQuestionIds.size;
    const myPct = Math.round((myQDone / QUESTIONS.length) * 100);
    $("pinnedMyRow").innerHTML = `
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2 min-w-0">
          <span class="inline-flex h-6 min-w-[28px] items-center justify-center rounded-md bg-[#A62B22] px-1.5 text-[11px] font-bold text-[#FFF8E8] tabular-nums">#${myRank}</span>
          <span class="font-bold text-[#2C1D14] truncate">Player ${state.mySeat}</span>
          <span class="rounded bg-[#1F5B3C] px-1.5 py-0.5 text-[10px] font-bold text-[#FFF8E8]">YOU</span>
        </div>
        <div class="flex items-center gap-2 shrink-0 tabular-nums">
          <span class="font-semibold text-[#5A3A24]">${myQDone >= QUESTIONS.length ? "Done ✓" : `Q${myQDone}/${QUESTIONS.length}`}</span>
          <span class="font-bold text-[#8E221A]">${state.myScore} pts</span>
        </div>
      </div>
      <div class="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#E5D0A8]">
        <div class="h-full bg-[#A62B22] transition-all duration-300" style="width:${myPct}%"></div>
      </div>
    `;

    let displayRows = [];
    if (state.showEmptySeats) {
      const byNum = new Map(activePlayers.map((p) => [p.playerNumber, p]));
      for (let i = 1; i <= MAX_PLAYERS; i++) {
        displayRows.push(
          byNum.get(i) || {
            playerNumber: i,
            name: `Player ${i}`,
            empty: true,
            score: 0,
            questionsCompleted: 0,
            finished: false
          }
        );
      }
      if (state.sortMode === "score") {
        displayRows.sort((a, b) => {
          if (Boolean(a.empty) !== Boolean(b.empty)) return a.empty ? 1 : -1;
          if (b.score !== a.score) return b.score - a.score;
          if (b.questionsCompleted !== a.questionsCompleted) return b.questionsCompleted - a.questionsCompleted;
          return a.playerNumber - b.playerNumber;
        });
      }
    } else {
      displayRows = state.sortMode === "score"
        ? getRankedPlayers()
        : activePlayers.slice().sort((a, b) => a.playerNumber - b.playerNumber);
    }

    const listEl = $("playersList");
    const scrollTop = listEl.scrollTop;

    if (displayRows.length === 0) {
      listEl.innerHTML = `<div class="p-4 text-center text-xs text-[#7A614E]">Waiting for students to join...</div>`;
      return;
    }

    listEl.innerHTML = displayRows.map((p) => {
      if (p.empty) {
        return `
          <div id="prow_${p.playerNumber}" class="px-3 py-1.5 bg-[#FAF5EA]/70 text-xs text-[#9C8773] flex items-center justify-between">
            <span class="font-medium">${p.name}</span>
            <span class="text-[11px] italic">Not joined</span>
          </div>
        `;
      }

      const rank = rankMap.get(p.playerNumber) || 1;
      const isMe = p.playerNumber === state.mySeat;
      const qDone = p.questionsCompleted || 0;
      const finished = p.finished || qDone >= QUESTIONS.length;
      const pct = Math.round((qDone / QUESTIONS.length) * 100);
      const flashInfo = state.flashMap.get(p.playerNumber);
      const flashing = flashInfo && flashInfo.until > now;

      const rankBadgeCls = rank === 1
        ? "bg-[#D9A229] text-[#24150D]"
        : rank === 2
        ? "bg-[#9AA3AB] text-[#1D2226]"
        : rank === 3
        ? "bg-[#B87442] text-[#FFF8EE]"
        : "bg-[#EFE1C6] text-[#5A3A24]";

      return `
        <div id="prow_${p.playerNumber}" class="px-3 py-2 transition-colors ${isMe ? "bg-[#FFF5DA]" : ""} ${flashing ? "player-row-flash" : ""}">
          <div class="flex items-center justify-between gap-2 text-xs">
            <div class="flex items-center gap-2 min-w-0">
              <span class="inline-flex h-5 min-w-[26px] items-center justify-center rounded px-1 text-[11px] font-bold tabular-nums ${rankBadgeCls}">#${rank}</span>
              <span class="font-bold ${isMe ? "text-[#9E241C]" : "text-[#2C1D14]"} truncate">${p.name}</span>
              ${isMe ? `<span class="rounded bg-[#A62B22] px-1.5 py-0.5 text-[10px] font-bold text-white">YOU</span>` : ""}
            </div>
            <div class="flex items-center gap-1.5 shrink-0 tabular-nums">
              ${flashing && flashInfo.delta > 0 ? `<span class="text-[11px] font-bold text-[#1F5B3C]">+${flashInfo.delta}</span>` : ""}
              <span class="font-bold text-[#2C1D14]">${p.score} <span class="font-normal text-[#7B624F]">pts</span></span>
            </div>
          </div>
          <div class="mt-1.5 flex items-center gap-2">
            <div class="h-1.5 flex-1 overflow-hidden rounded-full bg-[#EFE1C6]">
              <div class="h-full transition-all duration-300 ${finished ? "bg-[#1F5B3C]" : isMe ? "bg-[#A62B22]" : "bg-[#C8922E]"}" style="width:${pct}%"></div>
            </div>
            <span class="w-12 text-right text-[11px] font-semibold tabular-nums ${finished ? "text-[#1F5B3C]" : "text-[#7A614E]"}">
              ${finished ? "Done ✓" : `${qDone}/${QUESTIONS.length}`}
            </span>
          </div>
        </div>
      `;
    }).join("");

    listEl.scrollTop = scrollTop;
  }

  // ==================== FINAL / LIVE PROJECTOR LEADERBOARD (REAL PARTICIPANTS ONLY) ====================
  function renderLeaderboardScreen() {
    const ranked = getRankedPlayers();
    const totalActive = ranked.length;
    const totalFinished = ranked.filter((p) => p.finished || p.questionsCompleted >= QUESTIONS.length).length;
    const avatars = [GAME_IMAGES.charAhMing, GAME_IMAGES.charTim, GAME_IMAGES.charMay];

    $("lbTotalCount").textContent = totalActive;

    if (state.spectatorMode) {
      $("lbLiveBadge").textContent = totalActive === 0
        ? "Live Projector View • Waiting for Students to Join"
        : `Live Projector View • ${totalActive} Joined • ${totalFinished} Finished`;
      $("lbLiveSubtext").textContent = `Session: ${state.sessionId || "—"} • Refreshes automatically every 5 seconds.`;
    } else {
      $("lbLiveBadge").textContent =
        totalActive > 0 && totalFinished === totalActive
          ? `All ${totalActive} Participating Students Finished!`
          : `${totalFinished} of ${totalActive} Participating Students Finished • Live 5s Updates`;
      $("lbLiveSubtext").textContent =
        totalActive > 0 && totalFinished === totalActive
          ? "Shu Shu, Sic Sic & Chan Li applaud every time-traveler in the class!"
          : "Leaderboard refreshes automatically every 5 seconds as remaining classmates finish.";
    }

    const podiumSlots = [
      { idx: 1, medal: "2nd Place", border: "border-[#9AA3AB]", bg: "bg-[#F8F9FA]", badge: "bg-[#7F8A93] text-white", height: "sm:min-h-[168px]" },
      { idx: 0, medal: "1st Place • Leader!", border: "border-[#D9A229]", bg: "bg-gradient-to-b from-[#FFF9E6] to-[#F9E7B6]", badge: "bg-[#C8922E] text-[#24150D]", height: "sm:min-h-[196px]" },
      { idx: 2, medal: "3rd Place", border: "border-[#B87442]", bg: "bg-[#FDF5EE]", badge: "bg-[#A86232] text-white", height: "sm:min-h-[154px]" }
    ].filter((s) => Boolean(ranked[s.idx]));

    function formatElapsed(startMs, endMs) {
      const totalSec = Math.max(1, Math.round((endMs - startMs) / 1000));
      const m = Math.floor(totalSec / 60);
      const s = totalSec % 60;
      return `${m}m${s < 10 ? "0" + s : s}s`;
    }

    function getPlayerTimeLabel(p) {
      if (p.timeTaken) return p.timeTaken;
      if (p.startedAt && p.finishedAt) {
        const sMs = Date.parse(p.startedAt);
        const eMs = Date.parse(p.finishedAt);
        if (!isNaN(sMs) && !isNaN(eMs) && eMs >= sMs) return formatElapsed(sMs, eMs);
      }
      return "—";
    }

    $("podiumGrid").innerHTML = podiumSlots.length
      ? podiumSlots.map((slot) => {
          const p = ranked[slot.idx];
          const isMe = !state.spectatorMode && p.playerNumber === state.mySeat;
          const done = p.finished || p.questionsCompleted >= QUESTIONS.length;
          const tLabel = done ? getPlayerTimeLabel(p) : "";
          return `
            <div class="rounded-2xl border-2 ${slot.border} ${slot.bg} ${slot.height} p-4 flex flex-col items-center justify-center text-center shadow-sm">
              <img src="${avatars[slot.idx]}" alt="Character" class="h-14 w-14 rounded-full border-2 ${slot.border} object-cover shadow mb-2" />
              <span class="rounded-md px-2.5 py-0.5 text-xs font-bold ${slot.badge}">${slot.medal}</span>
              <div class="mt-2 font-heritage text-lg font-bold text-[#2C1D14]">
                ${p.name} ${isMe ? `<span class="text-xs font-sans rounded bg-[#A62B22] px-1.5 py-0.5 text-white align-middle">YOU</span>` : ""}
              </div>
              <div class="mt-0.5 text-xl font-extrabold text-[#A62B22] tabular-nums">${p.score}pts</div>
              <div class="text-xs text-[#6E5544]">${done ? `10 / 10 ✓${tLabel && tLabel !== "—" ? ` • ${tLabel}` : ""}` : `Q${p.questionsCompleted} / 10 In Progress`}</div>
            </div>
          `;
        }).join("")
      : `<div class="sm:col-span-3 rounded-xl border border-dashed border-[#C7A46B] bg-[#FAF3E3] p-6 text-center text-sm text-[#6E5544]">No students have joined this session yet. Scores will appear here automatically as students join and answer questions!</div>`;

    // Personal Summary Card (hidden in Teacher Watch Live Board mode)
    const summaryEl = $("mySummaryCard");
    if (state.spectatorMode) {
      summaryEl.classList.add("hidden");
    } else {
      summaryEl.classList.remove("hidden");
      const myRankIdx = ranked.findIndex((p) => p.playerNumber === state.mySeat);
      const me = myRankIdx >= 0 ? ranked[myRankIdx] : {
        playerNumber: state.mySeat,
        name: `Player ${state.mySeat}`,
        score: state.myScore,
        firstTryCount: state.myFirstTryCount
      };
      const myTimeText = getPlayerTimeLabel(me) !== "—"
        ? getPlayerTimeLabel(me)
        : formatElapsed(state.gameStartTime, state.finishedAt || Date.now());

      summaryEl.innerHTML = `
        <div class="flex items-center gap-3">
          <img src="${GAME_IMAGES.charAhMing}" alt="Chan Li" class="h-14 w-14 rounded-full border-2 border-[#A62B22] object-cover" />
          <div>
            <div class="text-xs font-bold uppercase tracking-wider text-[#8A5812]">Your Final Result (Saved to Google Sheets)</div>
            <div class="font-heritage text-lg sm:text-xl font-bold text-[#2C1D14]">
              ${me.name} is ranked <span class="text-[#A62B22]">#${myRankIdx >= 0 ? myRankIdx + 1 : 1}</span> out of ${Math.max(1, totalActive)} participating ${totalActive === 1 ? "student" : "students"}!
            </div>
          </div>
        </div>
        <div class="flex flex-wrap gap-3 text-xs sm:text-sm font-bold tabular-nums">
          <div class="rounded-lg border border-[#D8BE94] bg-white px-3 py-1.5 text-[#A62B22]">Score: ${me.score}pts</div>
          <div class="rounded-lg border border-[#D8BE94] bg-white px-3 py-1.5 text-[#1F5B3C]">First-Try: ${me.firstTryCount}/10</div>
          <div class="rounded-lg border border-[#D8BE94] bg-white px-3 py-1.5 text-[#5A3A24]">Time: ${myTimeText}</div>
        </div>
      `;
    }

    $("lbTableBody").innerHTML = ranked.length
      ? ranked.map((p, i) => {
          const rank = i + 1;
          const isMe = !state.spectatorMode && p.playerNumber === state.mySeat;
          const medalIcon = rank === 1 ? "🥇" : rank === 2 ? "🥈" : rank === 3 ? "🥉" : `#${rank}`;
          const done = p.finished || p.questionsCompleted >= QUESTIONS.length;
          const timeCell = done ? getPlayerTimeLabel(p) : "—";
          return `
            <tr class="${isMe ? "bg-[#FFF3D1] font-bold" : "hover:bg-[#FAF3E3]"}">
              <td class="px-3 py-2.5 tabular-nums font-bold text-[#5A3A24]">${medalIcon}</td>
              <td class="px-3 py-2.5 text-[#2C1D14]">
                ${p.name}
                ${isMe ? `<span class="ml-1.5 rounded bg-[#A62B22] px-1.5 py-0.5 text-[10px] font-bold text-white">YOU</span>` : ""}
              </td>
              <td class="px-3 py-2.5">
                ${done
                  ? `<span class="inline-flex items-center rounded-md bg-[#E7F4EC] px-2 py-0.5 text-xs font-semibold text-[#1F5B3C]">10 / 10 ✓</span>`
                  : `<span class="inline-flex items-center rounded-md bg-[#F6E9CE] px-2 py-0.5 text-xs font-semibold text-[#8A5812]">Q${p.questionsCompleted} / 10 Playing</span>`
                }
              </td>
              <td class="px-3 py-2.5 tabular-nums text-[#5A3A24]">${timeCell}</td>
              <td class="px-3 py-2.5 text-right font-extrabold tabular-nums ${isMe ? "text-[#A62B22]" : "text-[#2C1D14]"}">${p.score}pts</td>
            </tr>
          `;
        }).join("")
      : `<tr><td colspan="5" class="px-4 py-6 text-center text-xs text-[#7A614E]">No participating students in this session yet.</td></tr>`;

    if (!$("panelReview").dataset.rendered) {
      $("panelReview").innerHTML = QUESTIONS.map((q) => `
        <div class="flex gap-3 rounded-xl border border-[#DBC49C] bg-[#FFFDF8] p-3">
          <img src="${q.image}" alt="Round ${q.id}" class="h-16 w-28 shrink-0 rounded-lg border border-[#C8922E] object-cover" />
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
              <span class="rounded bg-[#2D1D14] px-1.5 py-0.5 text-[#FFF5DD]">Q${q.id}</span>
              <span class="rounded bg-[#E7F4EC] px-1.5 py-0.5 text-[#1F5B3C]">${q.vocab}</span>
            </div>
            <div class="mt-1 font-bold text-sm text-[#2C1D14]">${q.accepted[0]}</div>
            <div class="mt-0.5 text-xs text-[#6E5544]">${q.structure}</div>
          </div>
        </div>
      `).join("");
      $("panelReview").dataset.rendered = "1";
    }
  }

  // ==================== TEACHER PROTECTED RESET ====================
  function showTeacherStatus(ok, msg) {
    const box = $("teacherStatusBox");
    box.textContent = msg;
    box.className = ok
      ? "rounded-xl border-2 border-[#1F5B3C] bg-[#EBF7F0] px-3.5 py-2.5 text-xs font-semibold text-[#143D27]"
      : "rounded-xl border-2 border-[#A62B22] bg-[#FDEEEB] px-3.5 py-2.5 text-xs font-semibold text-[#7D1D17]";
    box.classList.remove("hidden");
  }

  async function runTeacherReset(scope) {
    const secret = $("inputTeacherSecret").value.trim();
    if (!secret) {
      showTeacherStatus(false, "Please enter your teacher passcode first.");
      return;
    }

    let seatNum = null;
    if (scope === "seat") {
      seatNum = Number($("inputReleaseSeat").value.trim());
      if (!Number.isInteger(seatNum) || seatNum < 1 || seatNum > MAX_PLAYERS) {
        showTeacherStatus(false, `Enter a valid seat number from 1 to ${MAX_PLAYERS} to release.`);
        return;
      }
    }

    $("btnTeacherResetAll").disabled = true;
    $("btnTeacherReleaseSeat").disabled = true;
    showTeacherStatus(true, "Sending request to Google Apps Script...");

    try {
      const res = await API.teacherReset({
        teacherSecret: secret,
        scope,
        playerNumber: seatNum
      });
      if (!res || !res.ok) {
        throw new Error((res && res.error) || "Teacher reset rejected.");
      }

      state.syncGeneration++;
      if (res.serverTime) state.lastServerTime = res.serverTime;
      $("inputTeacherSecret").value = "";

      if (scope === "all") {
        showTeacherStatus(true, `New classroom session started! Session ID: ${res.sessionId}. All 40 seats cleared.`);
        state.sessionId = res.sessionId;
        state.leaderboard = [];
        if (state.phase !== "lobby" && !state.spectatorMode) {
          returnToLobby();
        } else {
          renderLeaderboardScreen();
          pollLeaderboardOnce();
        }
      } else {
        showTeacherStatus(true, `Player ${res.releasedSeat} seat has been released.`);
        $("inputReleaseSeat").value = "";
        pollLeaderboardOnce();
      }
    } catch (err) {
      showTeacherStatus(false, err && err.message ? err.message : "Reset failed.");
    } finally {
      $("btnTeacherResetAll").disabled = false;
      $("btnTeacherReleaseSeat").disabled = false;
    }
  }

  // ==================== CONFETTI CELEBRATION ====================
  let confettiAnim = null;
  function launchConfetti() {
    stopConfetti();
    const canvas = $("confettiCanvas");
    const ctx = canvas.getContext("2d");
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;

    const colors = ["#A62B22", "#1F5B3C", "#D9A229", "#F3DFB1", "#E06D3B"];
    const pieces = Array.from({ length: 110 }, () => ({
      x: Math.random() * canvas.width,
      y: -20 - Math.random() * canvas.height * 0.5,
      w: 6 + Math.random() * 6,
      h: 8 + Math.random() * 8,
      vx: -2 + Math.random() * 4,
      vy: 2.5 + Math.random() * 4,
      rot: Math.random() * Math.PI * 2,
      vrot: -0.15 + Math.random() * 0.3,
      color: colors[Math.floor(Math.random() * colors.length)]
    }));

    let frames = 0;
    function frame() {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      pieces.forEach((p) => {
        p.x += p.vx;
        p.y += p.vy;
        p.rot += p.vrot;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      });
      frames++;
      if (frames < 210) {
        confettiAnim = requestAnimationFrame(frame);
      } else {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
      }
    }
    confettiAnim = requestAnimationFrame(frame);
  }

  function stopConfetti() {
    if (confettiAnim) {
      cancelAnimationFrame(confettiAnim);
      confettiAnim = null;
    }
    const canvas = $("confettiCanvas");
    if (canvas) {
      const ctx = canvas.getContext("2d");
      ctx && ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
  }

  // ==================== EVENT WIRING ====================
  function on(id, event, handler) {
    const el = $(id);
    if (el) el.addEventListener(event, handler);
  }

  function bindEvents() {
    on("joinForm", "submit", handleJoinSubmit);
    on("btnLobbyRefresh", "click", pollLeaderboardOnce);
    on("btnColRefresh", "click", pollLeaderboardOnce);
    on("btnLbRefresh", "click", pollLeaderboardOnce);
    on("btnWatchLiveBoard", "click", openWatchLiveBoard);
    on("btnReturnLobby", "click", returnToLobby);
    on("btnPlayAgain", "click", returnToLobby);
    on("btnBannerRejoin", "click", returnToLobby);

    // Seat picker click + input sync
    on("seatPickerGrid", "click", (e) => {
      const btn = e.target.closest("button[data-seat]");
      if (!btn) return;
      const inp = $("inputPlayerNumber");
      if (inp) inp.value = btn.dataset.seat;
      showLobbyError("");
      renderSeatPickerGrid();
      SFX.click();
    });
    on("inputPlayerNumber", "input", () => {
      showLobbyError("");
      renderSeatPickerGrid();
    });

    on("btnUndo", "click", undoLastTile);
    on("btnClear", "click", clearEditableTiles);
    on("btnHint", "click", useHint);
    on("btnCheck", "click", checkSentence);
    on("btnNext", "click", advanceAfterCorrect);
    on("btnRetrySave", "click", savePendingSubmission);

    const tray = $("answerTray");
    if (tray) {
      tray.addEventListener("dragover", (e) => {
        if (!state.roundLocked) {
          e.preventDefault();
          tray.classList.add("drag-over");
        }
      });
      tray.addEventListener("dragleave", () => tray.classList.remove("drag-over"));
      tray.addEventListener("drop", (e) => {
        e.preventDefault();
        tray.classList.remove("drag-over");
        if (state.roundLocked) return;
        const draggedId = e.dataTransfer.getData("text/plain");
        if (draggedId) reorderOrInsertTile(draggedId, state.placedIds.length);
      });
    }

    on("sortByScore", "click", () => {
      state.sortMode = "score";
      $("sortByScore").className = "rounded-md bg-[#C8922E] px-2 py-1 text-[#24150D] transition cursor-pointer";
      $("sortByNum").className = "rounded-md px-2 py-1 text-[#EAD4AF] hover:text-white transition cursor-pointer";
      renderPlayersColumn();
    });

    on("sortByNum", "click", () => {
      state.sortMode = "number";
      $("sortByNum").className = "rounded-md bg-[#C8922E] px-2 py-1 text-[#24150D] transition cursor-pointer";
      $("sortByScore").className = "rounded-md px-2 py-1 text-[#EAD4AF] hover:text-white transition cursor-pointer";
      renderPlayersColumn();
    });

    on("btnToggleEmptySeats", "click", () => {
      state.showEmptySeats = !state.showEmptySeats;
      $("btnToggleEmptySeats").textContent = state.showEmptySeats ? "All 1–40" : "Joined Only";
      renderPlayersColumn();
    });

    on("btnJumpToMe", "click", () => {
      const myEl = document.getElementById(`prow_${state.mySeat}`);
      if (myEl) myEl.scrollIntoView({ behavior: "smooth", block: "center" });
    });

    on("btnSound", "click", () => {
      const onState = SFX.toggle();
      $("btnSound").textContent = onState ? "Sound: ON" : "Sound: OFF";
    });

    on("btnGrammarRef", "click", () => $("grammarModal") && $("grammarModal").classList.remove("hidden"));
    on("btnCloseGrammar", "click", () => $("grammarModal") && $("grammarModal").classList.add("hidden"));
    on("grammarModal", "click", (e) => {
      if (e.target === $("grammarModal")) $("grammarModal").classList.add("hidden");
    });

    on("btnTeacher", "click", () => {
      if ($("teacherStatusBox")) $("teacherStatusBox").classList.add("hidden");
      if ($("teacherModal")) $("teacherModal").classList.remove("hidden");
    });
    on("btnCloseTeacher", "click", () => {
      if ($("inputTeacherSecret")) $("inputTeacherSecret").value = "";
      if ($("teacherModal")) $("teacherModal").classList.add("hidden");
    });
    on("teacherModal", "click", (e) => {
      if (e.target === $("teacherModal")) {
        if ($("inputTeacherSecret")) $("inputTeacherSecret").value = "";
        $("teacherModal").classList.add("hidden");
      }
    });
    on("teacherResetForm", "submit", (e) => {
      e.preventDefault();
      runTeacherReset("all");
    });
    on("btnTeacherReleaseSeat", "click", () => runTeacherReset("seat"));

    on("tabStandings", "click", () => {
      $("panelStandings").classList.remove("hidden");
      $("panelReview").classList.add("hidden");
      $("tabStandings").className = "rounded-lg bg-[#2D1D14] px-3.5 py-1.5 text-xs sm:text-sm font-bold text-[#FFF6E0] cursor-pointer";
      $("tabReview").className = "rounded-lg border border-[#C7A46B] bg-[#FFFDF8] px-3.5 py-1.5 text-xs sm:text-sm font-bold text-[#5A3A24] hover:bg-[#F6E9CE] cursor-pointer";
    });

    on("tabReview", "click", () => {
      $("panelReview").classList.remove("hidden");
      $("panelStandings").classList.add("hidden");
      $("tabReview").className = "rounded-lg bg-[#2D1D14] px-3.5 py-1.5 text-xs sm:text-sm font-bold text-[#FFF6E0] cursor-pointer";
      $("tabStandings").className = "rounded-lg border border-[#C7A46B] bg-[#FFFDF8] px-3.5 py-1.5 text-xs sm:text-sm font-bold text-[#5A3A24] hover:bg-[#F6E9CE] cursor-pointer";
    });

    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) pollLeaderboardOnce();
    });

    document.addEventListener("keydown", (e) => {
      if (state.phase !== "playing") return;
      const gm = $("grammarModal");
      const tm = $("teacherModal");
      if ((gm && !gm.classList.contains("hidden")) || (tm && !tm.classList.contains("hidden"))) {
        if (e.key === "Escape") {
          if (gm) gm.classList.add("hidden");
          if (tm) tm.classList.add("hidden");
        }
        return;
      }
      if (e.key === "Backspace") {
        e.preventDefault();
        undoLastTile();
      } else if (e.key === "Enter") {
        e.preventDefault();
        if (state.roundLocked) advanceAfterCorrect();
        else checkSentence();
      }
    });
  }

  try {
    renderSeatPickerGrid();
    bindEvents();
    startPolling();
  } catch (bootErr) {
    console.error("Old HK Game startup error:", bootErr);
    showLobbyError("Startup error: " + (bootErr && bootErr.message ? bootErr.message : String(bootErr)));
  }
})();
