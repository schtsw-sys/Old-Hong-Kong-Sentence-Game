// Old Hong Kong: 100 Years Ago — 40-Player Sentence-Making Game Engine

(() => {
  const QUESTIONS = window.QUESTIONS;
  const GAME_IMAGES = window.GAME_IMAGES;
  const SFX = window.GameSound;

  const TAB_ID = "tab_" + Math.random().toString(36).slice(2, 10);
  const CHANNEL_NAME = "old_hk_sentence_game_v1";
  let channel = null;

  const state = {
    phase: "lobby", // "lobby" | "playing" | "waiting" | "leaderboard"
    totalPlayers: 40,
    mySeat: 1,
    mode: "live-sim", // "live-sim" | "fast-sim" | "tabs-only"
    sortMode: "number", // "number" | "score"
    currentQ: 0,
    attempts: 0,
    hintsUsed: 0,
    roundLocked: false,
    tiles: [],
    placedIds: [],
    myStreak: 0,
    myFirstTryCount: 0,
    gameStartTime: 0,
    players: [],
    fastForwarding: false,
    simTimer: null
  };

  const $ = (id) => document.getElementById(id);

  function populateSeatDropdown(maxSeats) {
    const sel = $("selectSeat");
    const prev = parseInt(sel.value, 10) || 1;
    sel.innerHTML = "";
    for (let i = 1; i <= maxSeats; i++) {
      const opt = document.createElement("option");
      opt.value = i;
      opt.textContent = `Player ${i}`;
      sel.appendChild(opt);
    }
    sel.value = Math.min(prev, maxSeats);
  }

  // ==================== MULTI-TAB REAL-TIME SYNC ====================
  function setupBroadcast() {
    if (typeof BroadcastChannel === "undefined") return;
    if (channel) channel.close();
    channel = new BroadcastChannel(CHANNEL_NAME);
    channel.onmessage = (ev) => {
      const msg = ev.data;
      if (!msg || msg.tabId === TAB_ID) return;
      if (state.phase === "lobby") return;

      if (msg.type === "PLAYER_UPDATE" && msg.seatId >= 1 && msg.seatId <= state.totalPlayers) {
        const p = state.players[msg.seatId - 1];
        if (p && p.id !== state.mySeat) {
          const delta = Math.max(0, msg.score - p.score);
          p.isHuman = true;
          p.ownerTab = msg.tabId;
          p.qDone = msg.qDone;
          p.score = msg.score;
          p.finished = msg.finished;
          if (msg.finished && !p.finishTime) p.finishTime = Date.now();
          if (delta > 0) {
            p.lastDelta = delta;
            p.flashUntil = Date.now() + 1200;
          }
          renderPlayersColumn();
          checkGameEndCondition();
        }
      } else if (msg.type === "REQUEST_SYNC") {
        broadcastMyState();
      }
    };
  }

  function broadcastMyState() {
    if (!channel || state.phase === "lobby") return;
    const me = state.players[state.mySeat - 1];
    if (!me) return;
    channel.postMessage({
      type: "PLAYER_UPDATE",
      tabId: TAB_ID,
      seatId: me.id,
      qDone: me.qDone,
      score: me.score,
      finished: me.finished
    });
  }

  // ==================== INITIALIZE 40 PLAYERS ====================
  function createPlayers(count, mySeat, mode) {
    const now = Date.now();
    const arr = [];
    for (let i = 1; i <= count; i++) {
      const isMe = i === mySeat;
      const paceBase = mode === "fast-sim" ? 2600 : 5800;
      const paceSpread = mode === "fast-sim" ? 4200 : 10500;
      const pace = paceBase + Math.random() * paceSpread;
      const skill = 0.58 + Math.random() * 0.39;
      arr.push({
        id: i,
        name: `Player ${i}`,
        qDone: 0,
        score: 0,
        finished: false,
        finishTime: null,
        isHuman: isMe,
        ownerTab: isMe ? TAB_ID : null,
        pace,
        skill,
        nextTickAt: now + 1800 + Math.random() * (mode === "fast-sim" ? 2800 : 6500),
        lastDelta: 0,
        flashUntil: 0
      });
    }
    return arr;
  }

  // ==================== GAME FLOW ====================
  function startGame() {
    window.scrollTo({ top: 0, behavior: "smooth" });
    state.totalPlayers = parseInt($("selectClassSize").value, 10) || 40;
    state.mySeat = parseInt($("selectSeat").value, 10) || 1;
    state.mode = $("selectMode").value || "live-sim";
    state.phase = "playing";
    state.currentQ = 0;
    state.myStreak = 0;
    state.myFirstTryCount = 0;
    state.fastForwarding = false;
    state.gameStartTime = Date.now();
    state.players = createPlayers(state.totalPlayers, state.mySeat, state.mode);

    $("screenLobby").classList.add("hidden");
    $("screenLeaderboard").classList.add("hidden");
    $("screenGame").classList.remove("hidden");
    $("questionCard").classList.remove("hidden");
    $("waitingCard").classList.add("hidden");
    $("btnReturnLobby").classList.remove("hidden");
    $("btnFastForward").disabled = false;
    $("btnFastForward").textContent = "Fast-Forward Remaining Players →";

    $("hudPlayerBadge").textContent = `Player ${state.mySeat} (You)`;
    $("hudTotalPlayers").textContent = state.totalPlayers;
    $("colTotalCount").textContent = state.totalPlayers;
    $("colTotalCount2").textContent = state.totalPlayers;
    $("sortByNum").textContent = `Player 1–${state.totalPlayers}`;

    setupBroadcast();
    if (channel) channel.postMessage({ type: "REQUEST_SYNC", tabId: TAB_ID });
    broadcastMyState();

    loadRound(0);
    renderPlayersColumn();
    startSimulationLoop();
    SFX.click();
  }

  function returnToLobby() {
    window.scrollTo({ top: 0, behavior: "smooth" });
    stopSimulationLoop();
    stopConfetti();
    state.phase = "lobby";
    $("screenGame").classList.add("hidden");
    $("screenLeaderboard").classList.add("hidden");
    $("screenLobby").classList.remove("hidden");
    $("btnReturnLobby").classList.add("hidden");
    closeMobileDrawer();
  }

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

    $("btnCheck").classList.remove("hidden");
    $("btnNext").classList.add("hidden");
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
      const dot = document.createElement("div");
      let cls = "h-2.5 rounded-full transition-all ";
      if (i < state.currentQ || state.phase === "waiting") {
        cls += "bg-[#1F5B3C]";
      } else if (i === state.currentQ && state.phase === "playing") {
        cls += "bg-[#A62B22] ring-2 ring-[#E2B256]";
      } else {
        cls += "bg-[#DFC9A4]";
      }
      dot.className = cls;
      dot.title = `Question ${i + 1}`;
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
      if (state.attempts === 0 && state.hintsUsed === 0) {
        state.myStreak++;
        state.myFirstTryCount++;
      } else {
        state.myStreak = 0;
      }
      const streakBonus = state.myStreak >= 2 ? Math.min(30, (state.myStreak - 1) * 10) : 0;
      const earned = Math.max(25, basePts - state.hintsUsed * 10) + streakBonus;

      const me = state.players[state.mySeat - 1];
      me.score += earned;
      me.qDone = state.currentQ + 1;
      me.lastDelta = earned;
      me.flashUntil = Date.now() + 1300;
      if (me.qDone >= QUESTIONS.length) {
        me.finished = true;
        me.finishTime = Date.now();
      }

      fb.className = "rounded-xl border-2 border-[#1F5B3C] bg-[#EBF7F0] p-3.5 text-sm text-[#143D27] animate-pop";
      $("fbAvatar").src = GAME_IMAGES.charAhMing;
      $("fbTitle").textContent = `Ding-Ding! Correct! +${earned} pts${streakBonus > 0 ? ` (incl. +${streakBonus} streak!)` : ""}`;
      $("fbMessage").textContent = q.hkFact;

      $("btnCheck").classList.add("hidden");
      $("btnNext").classList.remove("hidden");
      $("btnNext").textContent = (state.currentQ === QUESTIONS.length - 1)
        ? "Finish & View Class Progress →"
        : "Next Question →";
      $("btnHint").disabled = true;

      SFX.tramDing();
      renderTiles();
      updateHud();
      renderPlayersColumn();
      broadcastMyState();
    } else {
      state.attempts++;
      state.myStreak = 0;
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

  function advanceAfterCorrect() {
    if (!state.roundLocked) return;
    if (state.currentQ < QUESTIONS.length - 1) {
      loadRound(state.currentQ + 1);
      SFX.click();
    } else {
      state.phase = "waiting";
      renderRoundDots();
      if (!checkGameEndCondition()) {
        $("questionCard").classList.add("hidden");
        $("waitingCard").classList.remove("hidden");
        const me = state.players[state.mySeat - 1];
        $("waitPlayerName").textContent = me.name;
        $("waitMyScore").textContent = `${me.score} pts`;
        updateWaitingPanel();
      }
    }
  }

  // ==================== 40-PLAYER SIMULATION ENGINE ====================
  function startSimulationLoop() {
    stopSimulationLoop();
    state.simTimer = setInterval(tickSimulation, 350);
  }

  function stopSimulationLoop() {
    if (state.simTimer) {
      clearInterval(state.simTimer);
      state.simTimer = null;
    }
  }

  function tickSimulation() {
    if (state.phase !== "playing" && state.phase !== "waiting") return;
    if (state.mode === "tabs-only" && !state.fastForwarding) return;

    const now = Date.now();
    let changed = false;

    for (const p of state.players) {
      if (p.isHuman || p.finished) continue;

      if (state.fastForwarding) {
        if (Math.random() < 0.45) {
          completeBotQuestion(p, now);
          changed = true;
        }
      } else if (now >= p.nextTickAt) {
        completeBotQuestion(p, now);
        changed = true;
      }
    }

    if (changed) {
      updateHud();
      renderPlayersColumn();
      if (state.phase === "waiting") updateWaitingPanel();
      checkGameEndCondition();
    }
  }

  function completeBotQuestion(p, now) {
    p.qDone = Math.min(QUESTIONS.length, p.qDone + 1);
    const roll = Math.random();
    let pts = 50;
    if (roll < p.skill) {
      pts = 100 + (Math.random() < 0.45 ? 10 * Math.floor(1 + Math.random() * 3) : 0);
    } else if (roll < p.skill + 0.28) {
      pts = 75;
    }
    p.score += pts;
    p.lastDelta = pts;
    p.flashUntil = now + 1100;

    if (p.qDone >= QUESTIONS.length) {
      p.finished = true;
      p.finishTime = now;
    } else {
      const jitter = 0.65 + Math.random() * 0.75;
      p.nextTickAt = now + p.pace * jitter;
    }
  }

  function fastForwardRemaining() {
    state.fastForwarding = true;
    $("btnFastForward").disabled = true;
    $("btnFastForward").textContent = "Finishing Remaining Classmates...";
    SFX.click();
  }

  function checkGameEndCondition() {
    if (state.phase === "leaderboard" || state.phase === "lobby") return false;
    const allDone = state.players.length > 0 && state.players.every((p) => p.finished);
    if (allDone) {
      stopSimulationLoop();
      state.phase = "leaderboard";
      showLeaderboard();
      return true;
    }
    return false;
  }

  // ==================== RENDER HUD & 40-PLAYER COLUMN ====================
  function getRankedPlayers() {
    return state.players.slice().sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (b.qDone !== a.qDone) return b.qDone - a.qDone;
      if (a.finishTime && b.finishTime) return a.finishTime - b.finishTime;
      return a.id - b.id;
    });
  }

  function getRankMap() {
    const ranked = getRankedPlayers();
    const map = new Map();
    ranked.forEach((p, idx) => map.set(p.id, idx + 1));
    return map;
  }

  function updateHud() {
    const me = state.players[state.mySeat - 1];
    if (!me) return;
    const rankMap = getRankMap();
    $("hudScore").textContent = me.score;
    $("hudRank").textContent = `#${rankMap.get(me.id) || 1}`;
    $("hudStreak").textContent = state.myStreak;
  }

  function updateWaitingPanel() {
    const doneCount = state.players.filter((p) => p.finished).length;
    const total = state.players.length;
    $("waitClassProgressText").textContent = `${doneCount} / ${total} Players Finished`;
    $("waitClassProgressBar").style.width = `${Math.round((doneCount / total) * 100)}%`;
  }

  function renderPlayersColumn() {
    const total = state.players.length;
    const doneCount = state.players.filter((p) => p.finished).length;
    const rankMap = getRankMap();
    const now = Date.now();

    $("colFinishedCount").textContent = doneCount;
    $("mobileDoneBadge").textContent = `${doneCount}/${total}`;
    $("colOverallBar").style.width = `${Math.round((doneCount / total) * 100)}%`;

    const me = state.players[state.mySeat - 1];
    if (me) {
      const myRank = rankMap.get(me.id);
      const pct = Math.round((me.qDone / QUESTIONS.length) * 100);
      $("pinnedMyRow").innerHTML = `
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2 min-w-0">
            <span class="inline-flex h-6 min-w-[28px] items-center justify-center rounded-md bg-[#A62B22] px-1.5 text-[11px] font-bold text-[#FFF8E8] tabular-nums">#${myRank}</span>
            <span class="font-bold text-[#2C1D14] truncate">${me.name}</span>
            <span class="rounded bg-[#1F5B3C] px-1.5 py-0.5 text-[10px] font-bold text-[#FFF8E8]">YOU</span>
          </div>
          <div class="flex items-center gap-2 shrink-0 tabular-nums">
            <span class="font-semibold text-[#5A3A24]">${me.finished ? "Done ✓" : `Q${me.qDone}/${QUESTIONS.length}`}</span>
            <span class="font-bold text-[#8E221A]">${me.score} pts</span>
          </div>
        </div>
        <div class="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#E5D0A8]">
          <div class="h-full bg-[#A62B22] transition-all duration-300" style="width:${pct}%"></div>
        </div>
      `;
    }

    const displayList = state.sortMode === "score" ? getRankedPlayers() : state.players;
    const listEl = $("playersList");
    const scrollTop = listEl.scrollTop;

    const html = displayList.map((p) => {
      const rank = rankMap.get(p.id);
      const isMe = p.id === state.mySeat;
      const pct = Math.round((p.qDone / QUESTIONS.length) * 100);
      const flashing = p.flashUntil > now;

      const rankBadgeCls = rank === 1
        ? "bg-[#D9A229] text-[#24150D]"
        : rank === 2
        ? "bg-[#9AA3AB] text-[#1D2226]"
        : rank === 3
        ? "bg-[#B87442] text-[#FFF8EE]"
        : "bg-[#EFE1C6] text-[#5A3A24]";

      return `
        <div id="prow_${p.id}" class="px-3 py-2 transition-colors ${isMe ? "bg-[#FFF5DA]" : ""} ${flashing ? "player-row-flash" : ""}">
          <div class="flex items-center justify-between gap-2 text-xs">
            <div class="flex items-center gap-2 min-w-0">
              <span class="inline-flex h-5 min-w-[26px] items-center justify-center rounded px-1 text-[11px] font-bold tabular-nums ${rankBadgeCls}">#${rank}</span>
              <span class="font-bold ${isMe ? "text-[#9E241C]" : "text-[#2C1D14]"} truncate">${p.name}</span>
              ${isMe ? `<span class="rounded bg-[#A62B22] px-1.5 py-0.5 text-[10px] font-bold text-white">YOU</span>` : ""}
              ${!isMe && p.isHuman ? `<span class="rounded bg-[#1F5B3C]/15 px-1.5 py-0.5 text-[10px] font-bold text-[#1F5B3C]">LIVE</span>` : ""}
            </div>
            <div class="flex items-center gap-1.5 shrink-0 tabular-nums">
              ${flashing && p.lastDelta > 0 ? `<span class="text-[11px] font-bold text-[#1F5B3C]">+${p.lastDelta}</span>` : ""}
              <span class="font-bold text-[#2C1D14]">${p.score} <span class="font-normal text-[#7B624F]">pts</span></span>
            </div>
          </div>
          <div class="mt-1.5 flex items-center gap-2">
            <div class="h-1.5 flex-1 overflow-hidden rounded-full bg-[#EFE1C6]">
              <div class="h-full transition-all duration-300 ${p.finished ? "bg-[#1F5B3C]" : isMe ? "bg-[#A62B22]" : "bg-[#C8922E]"}" style="width:${pct}%"></div>
            </div>
            <span class="w-12 text-right text-[11px] font-semibold tabular-nums ${p.finished ? "text-[#1F5B3C]" : "text-[#7A614E]"}">
              ${p.finished ? "Done ✓" : `${p.qDone}/${QUESTIONS.length}`}
            </span>
          </div>
        </div>
      `;
    }).join("");

    listEl.innerHTML = html;
    listEl.scrollTop = scrollTop;
  }

  // ==================== LEADERBOARD SCREEN ====================
  function showLeaderboard() {
    window.scrollTo({ top: 0, behavior: "smooth" });
    closeMobileDrawer();
    $("screenGame").classList.add("hidden");
    $("screenLeaderboard").classList.remove("hidden");

    const ranked = getRankedPlayers();
    const avatars = [GAME_IMAGES.charAhMing, GAME_IMAGES.charTim, GAME_IMAGES.charMay];

    const podiumOrder = [
      { idx: 1, medal: "2nd Place", border: "border-[#9AA3AB]", bg: "bg-[#F8F9FA]", badge: "bg-[#7F8A93] text-white", height: "sm:min-h-[168px]" },
      { idx: 0, medal: "1st Place • Champion!", border: "border-[#D9A229]", bg: "bg-gradient-to-b from-[#FFF9E6] to-[#F9E7B6]", badge: "bg-[#C8922E] text-[#24150D]", height: "sm:min-h-[196px]" },
      { idx: 2, medal: "3rd Place", border: "border-[#B87442]", bg: "bg-[#FDF5EE]", badge: "bg-[#A86232] text-white", height: "sm:min-h-[154px]" }
    ];

    $("podiumGrid").innerHTML = podiumOrder.map((slot) => {
      const p = ranked[slot.idx];
      if (!p) return "";
      const isMe = p.id === state.mySeat;
      return `
        <div class="rounded-2xl border-2 ${slot.border} ${slot.bg} ${slot.height} p-4 flex flex-col items-center justify-center text-center shadow-sm">
          <img src="${avatars[slot.idx]}" alt="Character" class="h-14 w-14 rounded-full border-2 ${slot.border} object-cover shadow mb-2" />
          <span class="rounded-md px-2.5 py-0.5 text-xs font-bold ${slot.badge}">${slot.medal}</span>
          <div class="mt-2 font-heritage text-lg font-bold text-[#2C1D14]">
            ${p.name} ${isMe ? `<span class="text-xs font-sans rounded bg-[#A62B22] px-1.5 py-0.5 text-white align-middle">YOU</span>` : ""}
          </div>
          <div class="mt-0.5 text-xl font-extrabold text-[#A62B22] tabular-nums">${p.score} pts</div>
          <div class="text-xs text-[#6E5544]">10 / 10 Questions Completed</div>
        </div>
      `;
    }).join("");

    const myRankIdx = ranked.findIndex((p) => p.id === state.mySeat);
    const me = ranked[myRankIdx];
    const elapsedSec = Math.max(1, Math.round(((me.finishTime || Date.now()) - state.gameStartTime) / 1000));
    const mins = Math.floor(elapsedSec / 60);
    const secs = elapsedSec % 60;

    $("mySummaryCard").innerHTML = `
      <div class="flex items-center gap-3">
        <img src="${GAME_IMAGES.charAhMing}" alt="Ah Ming" class="h-14 w-14 rounded-full border-2 border-[#A62B22] object-cover" />
        <div>
          <div class="text-xs font-bold uppercase tracking-wider text-[#8A5812]">Your Final Result</div>
          <div class="font-heritage text-lg sm:text-xl font-bold text-[#2C1D14]">
            ${me.name} finished <span class="text-[#A62B22]">#${myRankIdx + 1}</span> out of ${ranked.length} players!
          </div>
        </div>
      </div>
      <div class="flex flex-wrap gap-3 text-xs sm:text-sm font-bold tabular-nums">
        <div class="rounded-lg border border-[#D8BE94] bg-white px-3 py-1.5 text-[#A62B22]">Score: ${me.score} pts</div>
        <div class="rounded-lg border border-[#D8BE94] bg-white px-3 py-1.5 text-[#1F5B3C]">First-Try: ${state.myFirstTryCount}/10</div>
        <div class="rounded-lg border border-[#D8BE94] bg-white px-3 py-1.5 text-[#5A3A24]">Time: ${mins}m ${secs}s</div>
      </div>
    `;

    $("lbTableBody").innerHTML = ranked.map((p, i) => {
      const rank = i + 1;
      const isMe = p.id === state.mySeat;
      const medalIcon = rank === 1 ? "🥇" : rank === 2 ? "🥈" : rank === 3 ? "🥉" : `#${rank}`;
      return `
        <tr class="${isMe ? "bg-[#FFF3D1] font-bold" : "hover:bg-[#FAF3E3]"}">
          <td class="px-3 py-2.5 tabular-nums font-bold text-[#5A3A24]">${medalIcon}</td>
          <td class="px-3 py-2.5 text-[#2C1D14]">
            ${p.name}
            ${isMe ? `<span class="ml-1.5 rounded bg-[#A62B22] px-1.5 py-0.5 text-[10px] font-bold text-white">YOU</span>` : ""}
          </td>
          <td class="px-3 py-2.5">
            <span class="inline-flex items-center rounded-md bg-[#E7F4EC] px-2 py-0.5 text-xs font-semibold text-[#1F5B3C]">10 / 10 ✓</span>
          </td>
          <td class="px-3 py-2.5 text-right font-extrabold tabular-nums ${isMe ? "text-[#A62B22]" : "text-[#2C1D14]"}">${p.score} pts</td>
        </tr>
      `;
    }).join("");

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

    SFX.fanfare();
    launchConfetti();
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

  // ==================== MOBILE DRAWER FOR 40-PLAYER COLUMN ====================
  function openMobileDrawer() {
    const col = $("playersColumn");
    col.classList.remove("hidden");
    col.classList.add("fixed", "inset-y-3", "right-3", "z-50", "w-[90vw]", "max-w-[360px]", "flex");
    $("mobileOverlay").classList.remove("hidden");
  }

  function closeMobileDrawer() {
    const col = $("playersColumn");
    col.classList.remove("fixed", "inset-y-3", "right-3", "z-50", "w-[90vw]", "max-w-[360px]");
    if (window.innerWidth < 1024) {
      col.classList.add("hidden");
    }
    $("mobileOverlay").classList.add("hidden");
  }

  // ==================== EVENT WIRING ====================
  function bindEvents() {
    $("selectClassSize").addEventListener("change", (e) => {
      populateSeatDropdown(parseInt(e.target.value, 10) || 40);
    });

    $("btnStartGame").addEventListener("click", startGame);
    $("btnReturnLobby").addEventListener("click", returnToLobby);
    $("btnPlayAgain").addEventListener("click", returnToLobby);

    $("btnUndo").addEventListener("click", undoLastTile);
    $("btnClear").addEventListener("click", clearEditableTiles);
    $("btnHint").addEventListener("click", useHint);
    $("btnCheck").addEventListener("click", checkSentence);
    $("btnNext").addEventListener("click", advanceAfterCorrect);
    $("btnFastForward").addEventListener("click", fastForwardRemaining);

    const tray = $("answerTray");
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

    $("sortByNum").addEventListener("click", () => {
      state.sortMode = "number";
      $("sortByNum").className = "rounded-md bg-[#C8922E] px-2.5 py-1 text-[#24150D] transition cursor-pointer";
      $("sortByScore").className = "rounded-md px-2.5 py-1 text-[#EAD4AF] hover:text-white transition cursor-pointer";
      renderPlayersColumn();
    });

    $("sortByScore").addEventListener("click", () => {
      state.sortMode = "score";
      $("sortByScore").className = "rounded-md bg-[#C8922E] px-2.5 py-1 text-[#24150D] transition cursor-pointer";
      $("sortByNum").className = "rounded-md px-2.5 py-1 text-[#EAD4AF] hover:text-white transition cursor-pointer";
      renderPlayersColumn();
    });

    $("btnJumpToMe").addEventListener("click", () => {
      const myEl = document.getElementById(`prow_${state.mySeat}`);
      if (myEl) myEl.scrollIntoView({ behavior: "smooth", block: "center" });
    });

    $("btnSound").addEventListener("click", () => {
      const on = SFX.toggle();
      $("btnSound").textContent = on ? "Sound: ON" : "Sound: OFF";
    });

    $("btnGrammarRef").addEventListener("click", () => $("grammarModal").classList.remove("hidden"));
    $("btnCloseGrammar").addEventListener("click", () => $("grammarModal").classList.add("hidden"));
    $("grammarModal").addEventListener("click", (e) => {
      if (e.target === $("grammarModal")) $("grammarModal").classList.add("hidden");
    });

    $("btnMobilePlayers").addEventListener("click", openMobileDrawer);
    $("btnCloseMobilePlayers").addEventListener("click", closeMobileDrawer);
    $("mobileOverlay").addEventListener("click", closeMobileDrawer);

    $("tabStandings").addEventListener("click", () => {
      $("panelStandings").classList.remove("hidden");
      $("panelReview").classList.add("hidden");
      $("tabStandings").className = "rounded-lg bg-[#2D1D14] px-3.5 py-1.5 text-xs sm:text-sm font-bold text-[#FFF6E0] cursor-pointer";
      $("tabReview").className = "rounded-lg border border-[#C7A46B] bg-[#FFFDF8] px-3.5 py-1.5 text-xs sm:text-sm font-bold text-[#5A3A24] hover:bg-[#F6E9CE] cursor-pointer";
    });

    $("tabReview").addEventListener("click", () => {
      $("panelReview").classList.remove("hidden");
      $("panelStandings").classList.add("hidden");
      $("tabReview").className = "rounded-lg bg-[#2D1D14] px-3.5 py-1.5 text-xs sm:text-sm font-bold text-[#FFF6E0] cursor-pointer";
      $("tabStandings").className = "rounded-lg border border-[#C7A46B] bg-[#FFFDF8] px-3.5 py-1.5 text-xs sm:text-sm font-bold text-[#5A3A24] hover:bg-[#F6E9CE] cursor-pointer";
    });

    document.addEventListener("keydown", (e) => {
      if (state.phase !== "playing") return;
      if (!$("grammarModal").classList.contains("hidden")) {
        if (e.key === "Escape") $("grammarModal").classList.add("hidden");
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

    window.addEventListener("resize", () => {
      if (window.innerWidth >= 1024) {
        $("playersColumn").classList.remove("fixed", "inset-y-3", "right-3", "z-50", "w-[90vw]", "max-w-[360px]");
        $("mobileOverlay").classList.add("hidden");
      }
    });
  }

  populateSeatDropdown(40);
  bindEvents();
})();
