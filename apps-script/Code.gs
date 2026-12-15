/**
 * Old Hong Kong: 100 Years Ago — Real-Time 40-Student Classroom Leaderboard Backend
 * Platform: Google Apps Script bound to a Google Sheet
 *
 * Tabs managed automatically:
 * - Scores: Live progress for Players 1–40 in the current session
 * - Results: Clean final record saved when each player finishes Q10 (Player, Score, Time — e.g. Player 1, 1240pts, 3m24s)
 * - History: Full archive of previous sessions when teacher resets
 */

var CONFIG = {
  SCORES_SHEET: "Scores",
  RESULTS_SHEET: "Results",
  HISTORY_SHEET: "History",
  MAX_PLAYERS: 40,
  TOTAL_QUESTIONS: 10,
  MIN_POINTS_PER_Q: 25,
  MAX_POINTS_PER_Q: 130,
  LOCK_TIMEOUT_MS: 15000,
  PROP_SESSION_ID: "CLASSROOM_SESSION_ID",
  PROP_TEACHER_SECRET: "TEACHER_RESET_SECRET"
};

var SCORES_HEADERS = [
  "PlayerNumber",
  "SessionId",
  "ClientToken",
  "Score",
  "QuestionsCompleted",
  "CompletedQuestions",
  "FirstTryCount",
  "Status",
  "StartedAt",
  "UpdatedAt",
  "FinishedAt",
  "TimeTaken"
];

var RESULTS_HEADERS = [
  "Player",
  "Score",
  "Time",
  "SessionId",
  "CompletedAt"
];

var HISTORY_HEADERS = [
  "ArchivedAt",
  "SessionId",
  "PlayerNumber",
  "Score",
  "QuestionsCompleted",
  "FirstTryCount",
  "Status",
  "StartedAt",
  "FinishedAt",
  "TimeTaken"
];

// ==================== GOOGLE SHEETS TEACHER MENU ====================

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu("Old HK Classroom")
    .addItem("1. Setup / Verify Sheets", "menuSetupSheets")
    .addSeparator()
    .addItem("2. Start New Session (Reset All Scores)", "menuResetAllScores")
    .addItem("3. Release Single Player Seat (1–40)", "menuReleaseSeat")
    .addItem("4. Clear Results Sheet", "menuClearResults")
    .addSeparator()
    .addItem("5. Set / Change Teacher Web Passcode", "menuSetTeacherPasscode")
    .addToUi();
}

function menuSetupSheets() {
  ensureSheets_();
  const sessionId = getOrCreateSessionId_();
  SpreadsheetApp.getUi().alert(
    "Setup Complete",
    "The 'Scores', 'Results', and 'History' tabs are ready.\nActive Session ID: " + sessionId,
    SpreadsheetApp.getUi().ButtonSet.OK
  );
}

function menuResetAllScores() {
  const ui = SpreadsheetApp.getUi();
  const resp = ui.alert(
    "Start New Classroom Session?",
    "This will archive current scores to 'History', clear all 40 seats in 'Scores', and generate a new Session ID.\n(Completed rows in 'Results' are preserved for your records.)",
    ui.ButtonSet.YES_NO
  );
  if (resp !== ui.Button.YES) return;

  const lock = LockService.getScriptLock();
  lock.waitLock(CONFIG.LOCK_TIMEOUT_MS);
  try {
    const newSessionId = resetAllScoresInternal_();
    ui.alert("New Session Ready", "All seats cleared.\nNew Session ID: " + newSessionId, ui.ButtonSet.OK);
  } finally {
    lock.releaseLock();
  }
}

function menuReleaseSeat() {
  const ui = SpreadsheetApp.getUi();
  const resp = ui.prompt(
    "Release Single Player Seat",
    "Enter the player number (1–40) to clear so a student can reclaim that seat:",
    ui.ButtonSet.OK_CANCEL
  );
  if (resp.getSelectedButton() !== ui.Button.OK) return;

  const num = parseInt(resp.getResponseText().trim(), 10);
  if (!isValidPlayerNumber_(num)) {
    ui.alert("Invalid Number", "Please enter a whole number from 1 to 40.", ui.ButtonSet.OK);
    return;
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(CONFIG.LOCK_TIMEOUT_MS);
  try {
    releaseSeatInternal_(num);
    ui.alert("Seat Released", "Player " + num + " has been cleared.", ui.ButtonSet.OK);
  } finally {
    lock.releaseLock();
  }
}

function menuClearResults() {
  const ui = SpreadsheetApp.getUi();
  const resp = ui.alert(
    "Clear Results Sheet?",
    "This will delete all saved final rows in the 'Results' tab (keeping the header row).",
    ui.ButtonSet.YES_NO
  );
  if (resp !== ui.Button.YES) return;

  const lock = LockService.getScriptLock();
  lock.waitLock(CONFIG.LOCK_TIMEOUT_MS);
  try {
    ensureSheets_();
    const results = getResultsSheet_();
    const lastRow = results.getLastRow();
    if (lastRow > 1) {
      results.deleteRows(2, lastRow - 1);
    }
    SpreadsheetApp.flush();
    ui.alert("Results Cleared", "All data rows in the 'Results' tab have been cleared.", ui.ButtonSet.OK);
  } finally {
    lock.releaseLock();
  }
}

function menuSetTeacherPasscode() {
  const ui = SpreadsheetApp.getUi();
  const resp = ui.prompt(
    "Set Teacher Web Reset Passcode",
    "Enter a secret passcode (at least 6 characters) to allow teacher resets from the game's Teacher modal.\nLeave blank and press OK to disable web resets (Sheets menu still works).",
    ui.ButtonSet.OK_CANCEL
  );
  if (resp.getSelectedButton() !== ui.Button.OK) return;

  const secret = resp.getResponseText().trim();
  const props = PropertiesService.getScriptProperties();
  if (!secret) {
    props.deleteProperty(CONFIG.PROP_TEACHER_SECRET);
    ui.alert("Web Reset Disabled", "Web passcode cleared. Use the Google Sheets menu to reset sessions.", ui.ButtonSet.OK);
    return;
  }
  if (secret.length < 6) {
    ui.alert("Too Short", "Please choose a passcode of at least 6 characters.", ui.ButtonSet.OK);
    return;
  }
  props.setProperty(CONFIG.PROP_TEACHER_SECRET, secret);
  ui.alert("Passcode Saved", "Teacher web reset passcode saved securely in Apps Script Properties.", ui.ButtonSet.OK);
}

// ==================== WEB APP HTTP ENTRYPOINTS ====================

function doGet(e) {
  try {
    ensureSheets_();
    const params = (e && e.parameter) || {};
    const action = String(params.action || "leaderboard").toLowerCase();
    const sessionId = getOrCreateSessionId_();

    if (action === "health") {
      return jsonResponse_({
        ok: true,
        service: "old-hk-sentence-game",
        sessionId: sessionId,
        maxPlayers: CONFIG.MAX_PLAYERS,
        totalQuestions: CONFIG.TOTAL_QUESTIONS,
        serverTime: new Date().toISOString()
      });
    }

    if (action === "leaderboard") {
      const players = readLeaderboard_(sessionId);
      return jsonResponse_({
        ok: true,
        sessionId: sessionId,
        maxPlayers: CONFIG.MAX_PLAYERS,
        totalQuestions: CONFIG.TOTAL_QUESTIONS,
        serverTime: new Date().toISOString(),
        players: players
      });
    }

    return jsonResponse_({
      ok: false,
      code: "UNKNOWN_ACTION",
      error: "Unsupported GET action: " + action
    });
  } catch (err) {
    return jsonResponse_({
      ok: false,
      code: "SERVER_ERROR",
      error: String(err && err.message ? err.message : err)
    });
  }
}

function doPost(e) {
  let payload;
  try {
    const raw = e && e.postData && e.postData.contents ? e.postData.contents : "";
    payload = JSON.parse(raw);
  } catch (err) {
    return jsonResponse_({
      ok: false,
      code: "INVALID_JSON",
      error: "Request body must be valid JSON sent as text/plain."
    });
  }

  const action = String((payload && payload.action) || "").toLowerCase();
  const lock = LockService.getScriptLock();

  try {
    lock.waitLock(CONFIG.LOCK_TIMEOUT_MS);
  } catch (lockErr) {
    return jsonResponse_({
      ok: false,
      code: "BUSY",
      error: "Classroom server is busy with simultaneous submissions. Please retry."
    });
  }

  try {
    ensureSheets_();

    if (action === "join") {
      return jsonResponse_(handleJoin_(payload));
    }
    if (action === "submit") {
      return jsonResponse_(handleSubmit_(payload));
    }
    if (action === "reset") {
      return jsonResponse_(handleTeacherReset_(payload));
    }

    return jsonResponse_({
      ok: false,
      code: "UNKNOWN_ACTION",
      error: "Unsupported POST action: " + action
    });
  } catch (err) {
    return jsonResponse_({
      ok: false,
      code: "SERVER_ERROR",
      error: String(err && err.message ? err.message : err)
    });
  } finally {
    lock.releaseLock();
  }
}

// ==================== ACTION HANDLERS ====================

function handleJoin_(payload) {
  const playerNumber = parseInt(payload.playerNumber, 10);
  const clientToken = String(payload.clientToken || "").trim();

  if (!isValidPlayerNumber_(playerNumber)) {
    return { ok: false, code: "INVALID_PLAYER", error: "Player number must be an integer from 1 to 40." };
  }
  if (clientToken.length < 8 || clientToken.length > 128) {
    return { ok: false, code: "INVALID_TOKEN", error: "Missing or invalid client session token." };
  }

  const sessionId = getOrCreateSessionId_();
  const sheet = getScoresSheet_();
  const rowIndex = playerNumber + 1;
  const row = sheet.getRange(rowIndex, 1, 1, SCORES_HEADERS.length).getValues()[0];

  const existingSession = String(row[1] || "").trim();
  const existingToken = String(row[2] || "").trim();
  const nowIso = new Date().toISOString();

  if (existingSession === sessionId && existingToken) {
    if (existingToken === clientToken) {
      const resumedPlayer = rowToPublicPlayer_(row, true);
      return {
        ok: true,
        resumed: true,
        sessionId: sessionId,
        serverTime: nowIso,
        player: resumedPlayer,
        leaderboard: readLeaderboard_(sessionId)
      };
    }
    return {
      ok: false,
      code: "SEAT_TAKEN",
      sessionId: sessionId,
      error: "Player " + playerNumber + " is already taken by another student in this session. Please choose another number or ask your teacher."
    };
  }

  const newRow = [
    playerNumber,
    sessionId,
    clientToken,
    0,
    0,
    "",
    0,
    "playing",
    nowIso,
    nowIso,
    "",
    ""
  ];
  sheet.getRange(rowIndex, 1, 1, SCORES_HEADERS.length).setValues([newRow]);
  SpreadsheetApp.flush();

  return {
    ok: true,
    resumed: false,
    sessionId: sessionId,
    serverTime: nowIso,
    player: rowToPublicPlayer_(newRow, true),
    leaderboard: readLeaderboard_(sessionId)
  };
}

function handleSubmit_(payload) {
  const playerNumber = parseInt(payload.playerNumber, 10);
  const clientToken = String(payload.clientToken || "").trim();
  const reqSessionId = String(payload.sessionId || "").trim();
  const questionId = parseInt(payload.questionId, 10);
  const pointsEarned = parseInt(payload.pointsEarned, 10);
  const firstTry = Boolean(payload.firstTry);

  if (!isValidPlayerNumber_(playerNumber)) {
    return { ok: false, code: "INVALID_PLAYER", error: "Player number must be between 1 and 40." };
  }
  if (!isValidQuestionId_(questionId)) {
    return { ok: false, code: "INVALID_QUESTION", error: "Question number must be between 1 and 10." };
  }
  if (isNaN(pointsEarned) || pointsEarned < CONFIG.MIN_POINTS_PER_Q || pointsEarned > CONFIG.MAX_POINTS_PER_Q) {
    return {
      ok: false,
      code: "INVALID_POINTS",
      error: "Points earned must be between " + CONFIG.MIN_POINTS_PER_Q + " and " + CONFIG.MAX_POINTS_PER_Q + "."
    };
  }

  const sessionId = getOrCreateSessionId_();
  if (reqSessionId && reqSessionId !== sessionId) {
    return {
      ok: false,
      code: "SESSION_CHANGED",
      sessionId: sessionId,
      error: "The teacher has started a new classroom session. Please rejoin from the start screen."
    };
  }

  const sheet = getScoresSheet_();
  const rowIndex = playerNumber + 1;
  const row = sheet.getRange(rowIndex, 1, 1, SCORES_HEADERS.length).getValues()[0];

  const existingSession = String(row[1] || "").trim();
  const existingToken = String(row[2] || "").trim();

  if (existingSession !== sessionId || !existingToken) {
    return {
      ok: false,
      code: "SEAT_NOT_JOINED",
      sessionId: sessionId,
      error: "Player " + playerNumber + " has not joined the active session yet."
    };
  }

  if (existingToken !== clientToken) {
    return {
      ok: false,
      code: "TOKEN_MISMATCH",
      sessionId: sessionId,
      error: "Cannot update Player " + playerNumber + ": this seat belongs to another device."
    };
  }

  const nowIso = new Date().toISOString();
  const completedList = parseCompletedQuestions_(row[5]);
  if (completedList.indexOf(questionId) !== -1) {
    return {
      ok: true,
      duplicate: true,
      sessionId: sessionId,
      serverTime: nowIso,
      player: rowToPublicPlayer_(row, true),
      leaderboard: readLeaderboard_(sessionId)
    };
  }

  const wasAlreadyFinished = String(row[7] || "") === "finished" || completedList.length >= CONFIG.TOTAL_QUESTIONS;

  completedList.push(questionId);
  completedList.sort(function (a, b) { return a - b; });

  const newScore = (Number(row[3]) || 0) + pointsEarned;
  const newQuestionsCompleted = completedList.length;
  const newFirstTryCount = (Number(row[6]) || 0) + (firstTry ? 1 : 0);
  const startedAt = String(row[8] || nowIso);
  const isFinished = newQuestionsCompleted >= CONFIG.TOTAL_QUESTIONS;
  const newStatus = isFinished ? "finished" : "playing";
  const finishedAt = isFinished ? (String(row[10] || "") || nowIso) : "";
  const timeTaken = isFinished
    ? (String(row[11] || "") || formatDuration_(startedAt, finishedAt))
    : "";

  const updatedRow = [
    playerNumber,
    sessionId,
    existingToken,
    newScore,
    newQuestionsCompleted,
    completedList.join(","),
    newFirstTryCount,
    newStatus,
    startedAt,
    nowIso,
    finishedAt,
    timeTaken
  ];

  sheet.getRange(rowIndex, 1, 1, SCORES_HEADERS.length).setValues([updatedRow]);

  // When the student finishes all 10 questions, save a clean summary row to the 'Results' tab:
  // e.g. Player 1 | 1240pts | 3m24s | <sessionId> | <completedAt>
  if (isFinished && !wasAlreadyFinished) {
    recordFinalResult_(sessionId, playerNumber, newScore, timeTaken, finishedAt);
  }

  SpreadsheetApp.flush();

  return {
    ok: true,
    duplicate: false,
    sessionId: sessionId,
    serverTime: nowIso,
    player: rowToPublicPlayer_(updatedRow, true),
    leaderboard: readLeaderboard_(sessionId)
  };
}

function handleTeacherReset_(payload) {
  const configuredSecret = PropertiesService.getScriptProperties().getProperty(CONFIG.PROP_TEACHER_SECRET);
  if (!configuredSecret) {
    return {
      ok: false,
      code: "RESET_NOT_CONFIGURED",
      error: "Web reset passcode is not set. Use the 'Old HK Classroom' menu in Google Sheets, or configure TEACHER_RESET_SECRET in Apps Script."
    };
  }

  const suppliedSecret = String(payload.teacherSecret || "");
  if (!constantTimeEquals_(configuredSecret, suppliedSecret)) {
    return {
      ok: false,
      code: "UNAUTHORIZED",
      error: "Invalid teacher passcode."
    };
  }

  const scope = String(payload.scope || "all").toLowerCase();
  const nowIso = new Date().toISOString();
  if (scope === "seat") {
    const seatNum = parseInt(payload.playerNumber, 10);
    if (!isValidPlayerNumber_(seatNum)) {
      return { ok: false, code: "INVALID_PLAYER", error: "Choose a player number from 1 to 40 to release." };
    }
    releaseSeatInternal_(seatNum);
    const sessionId = getOrCreateSessionId_();
    return {
      ok: true,
      scope: "seat",
      releasedSeat: seatNum,
      sessionId: sessionId,
      serverTime: nowIso,
      leaderboard: readLeaderboard_(sessionId)
    };
  }

  const newSessionId = resetAllScoresInternal_();
  return {
    ok: true,
    scope: "all",
    sessionId: newSessionId,
    serverTime: nowIso,
    leaderboard: []
  };
}

// ==================== SHEET STORAGE HELPERS ====================

function ensureSheets_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  // 1. Live Scores tab (40 rows)
  let scores = ss.getSheetByName(CONFIG.SCORES_SHEET);
  if (!scores) {
    scores = ss.insertSheet(CONFIG.SCORES_SHEET);
  }
  const headerRange = scores.getRange(1, 1, 1, SCORES_HEADERS.length);
  const currentHeaders = headerRange.getValues()[0];
  let headersNeedUpdate = false;
  for (let h = 0; h < SCORES_HEADERS.length; h++) {
    if (String(currentHeaders[h] || "") !== SCORES_HEADERS[h]) {
      headersNeedUpdate = true;
      break;
    }
  }
  if (headersNeedUpdate) {
    headerRange.setValues([SCORES_HEADERS]);
    headerRange.setFontWeight("bold");
    scores.setFrozenRows(1);
  }

  const existingNums = scores.getRange(2, 1, CONFIG.MAX_PLAYERS, 1).getValues();
  let needsInit = false;
  for (let i = 0; i < CONFIG.MAX_PLAYERS; i++) {
    if (Number(existingNums[i][0]) !== i + 1) {
      needsInit = true;
      break;
    }
  }
  if (needsInit) {
    const blankRows = [];
    for (let i = 1; i <= CONFIG.MAX_PLAYERS; i++) {
      blankRows.push([i, "", "", 0, 0, "", 0, "", "", "", "", ""]);
    }
    scores.getRange(2, 1, CONFIG.MAX_PLAYERS, SCORES_HEADERS.length).setValues(blankRows);
  }
  const completedCol = scores.getRange(2, 6, CONFIG.MAX_PLAYERS, 1);
  if (typeof completedCol.setNumberFormat === "function") {
    completedCol.setNumberFormat("@");
  }
  const timeCol = scores.getRange(2, 12, CONFIG.MAX_PLAYERS, 1);
  if (typeof timeCol.setNumberFormat === "function") {
    timeCol.setNumberFormat("@");
  }

  // 2. Final Results tab: Player | Score | Time | SessionId | CompletedAt
  let results = ss.getSheetByName(CONFIG.RESULTS_SHEET);
  if (!results) {
    results = ss.insertSheet(CONFIG.RESULTS_SHEET);
  }
  const resHeaderRange = results.getRange(1, 1, 1, RESULTS_HEADERS.length);
  if (String(resHeaderRange.getValues()[0][0] || "") !== RESULTS_HEADERS[0]) {
    resHeaderRange.setValues([RESULTS_HEADERS]);
    resHeaderRange.setFontWeight("bold");
    results.setFrozenRows(1);
  }

  // 3. History archive tab
  let history = ss.getSheetByName(CONFIG.HISTORY_SHEET);
  if (!history) {
    history = ss.insertSheet(CONFIG.HISTORY_SHEET);
  }
  const histHeaderRange = history.getRange(1, 1, 1, HISTORY_HEADERS.length);
  const histHeaders = histHeaderRange.getValues()[0];
  if (String(histHeaders[0] || "") !== HISTORY_HEADERS[0] || String(histHeaders[HISTORY_HEADERS.length - 1] || "") !== HISTORY_HEADERS[HISTORY_HEADERS.length - 1]) {
    histHeaderRange.setValues([HISTORY_HEADERS]);
    histHeaderRange.setFontWeight("bold");
    history.setFrozenRows(1);
  }
}

function getScoresSheet_() {
  return SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CONFIG.SCORES_SHEET);
}

function getResultsSheet_() {
  return SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CONFIG.RESULTS_SHEET);
}

function getHistorySheet_() {
  return SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CONFIG.HISTORY_SHEET);
}

function recordFinalResult_(sessionId, playerNumber, score, timeFormatted, finishedAtIso) {
  const results = getResultsSheet_();
  const playerLabel = "Player " + playerNumber;
  const lastRow = results.getLastRow();

  // Deduplication guard: never write a duplicate final result for the same (sessionId, player)
  if (lastRow > 1) {
    const existing = results.getRange(2, 1, lastRow - 1, 4).getValues();
    for (let i = 0; i < existing.length; i++) {
      if (String(existing[i][0] || "") === playerLabel && String(existing[i][3] || "") === sessionId) {
        return;
      }
    }
  }

  const targetRow = lastRow + 1;
  const range = results.getRange(targetRow, 1, 1, RESULTS_HEADERS.length);
  if (typeof range.setNumberFormat === "function") {
    range.setNumberFormat("@");
  }
  range.setValues([[
    playerLabel,
    score + "pts",
    timeFormatted,
    sessionId,
    finishedAtIso
  ]]);
}

function formatDuration_(startedAtIso, finishedAtIso) {
  const startMs = Date.parse(startedAtIso);
  const endMs = Date.parse(finishedAtIso);
  let totalSec = 1;
  if (!isNaN(startMs) && !isNaN(endMs) && endMs >= startMs) {
    totalSec = Math.max(1, Math.round((endMs - startMs) / 1000));
  }
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  const secStr = secs < 10 ? "0" + secs : String(secs);
  return mins + "m" + secStr + "s";
}

function getOrCreateSessionId_() {
  const props = PropertiesService.getScriptProperties();
  let sid = props.getProperty(CONFIG.PROP_SESSION_ID);
  if (!sid) {
    sid = generateSessionId_();
    props.setProperty(CONFIG.PROP_SESSION_ID, sid);
  }
  return sid;
}

function generateSessionId_() {
  const d = new Date();
  const pad = function (n) { return (n < 10 ? "0" : "") + n; };
  const stamp =
    d.getUTCFullYear() +
    pad(d.getUTCMonth() + 1) +
    pad(d.getUTCDate()) + "-" +
    pad(d.getUTCHours()) +
    pad(d.getUTCMinutes()) +
    pad(d.getUTCSeconds());
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return "HK-" + stamp + "-" + rand;
}

function resetAllScoresInternal_() {
  const scores = getScoresSheet_();
  const history = getHistorySheet_();
  const rows = scores.getRange(2, 1, CONFIG.MAX_PLAYERS, SCORES_HEADERS.length).getValues();
  const archivedAt = new Date().toISOString();

  const toArchive = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (String(r[1] || "").trim() && String(r[2] || "").trim()) {
      toArchive.push([
        archivedAt,
        r[1],
        r[0],
        Number(r[3]) || 0,
        Number(r[4]) || 0,
        Number(r[6]) || 0,
        r[7] || "playing",
        r[8] || "",
        r[10] || "",
        r[11] || ""
      ]);
    }
  }
  if (toArchive.length > 0) {
    history.getRange(history.getLastRow() + 1, 1, toArchive.length, HISTORY_HEADERS.length).setValues(toArchive);
  }

  const cleared = [];
  for (let i = 1; i <= CONFIG.MAX_PLAYERS; i++) {
    cleared.push([i, "", "", 0, 0, "", 0, "", "", "", "", ""]);
  }
  scores.getRange(2, 1, CONFIG.MAX_PLAYERS, SCORES_HEADERS.length).setValues(cleared);

  const newSessionId = generateSessionId_();
  PropertiesService.getScriptProperties().setProperty(CONFIG.PROP_SESSION_ID, newSessionId);
  SpreadsheetApp.flush();
  return newSessionId;
}

function releaseSeatInternal_(playerNumber) {
  const scores = getScoresSheet_();
  const rowIndex = playerNumber + 1;
  scores.getRange(rowIndex, 1, 1, SCORES_HEADERS.length).setValues([
    [playerNumber, "", "", 0, 0, "", 0, "", "", "", "", ""]
  ]);
  SpreadsheetApp.flush();
}

function readLeaderboard_(sessionId) {
  const scores = getScoresSheet_();
  const rows = scores.getRange(2, 1, CONFIG.MAX_PLAYERS, SCORES_HEADERS.length).getValues();
  const active = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (String(r[1] || "").trim() === sessionId && String(r[2] || "").trim()) {
      active.push(rowToPublicPlayer_(r, false));
    }
  }
  active.sort(function (a, b) {
    if (b.score !== a.score) return b.score - a.score;
    if (b.questionsCompleted !== a.questionsCompleted) return b.questionsCompleted - a.questionsCompleted;
    if (a.finishedAt && b.finishedAt && a.finishedAt !== b.finishedAt) {
      return a.finishedAt < b.finishedAt ? -1 : 1;
    }
    return a.playerNumber - b.playerNumber;
  });
  return active;
}

function rowToPublicPlayer_(row, includeCompletedIds) {
  const finished = String(row[7] || "") === "finished" || Number(row[4]) >= CONFIG.TOTAL_QUESTIONS;
  const startedAt = String(row[8] || "");
  const finishedAt = String(row[10] || "");
  const storedTime = String(row[11] || "");
  const timeTaken = storedTime || (finished && startedAt && finishedAt ? formatDuration_(startedAt, finishedAt) : "");

  const obj = {
    playerNumber: Number(row[0]),
    name: "Player " + Number(row[0]),
    score: Number(row[3]) || 0,
    questionsCompleted: Number(row[4]) || 0,
    firstTryCount: Number(row[6]) || 0,
    status: String(row[7] || "playing"),
    finished: finished,
    startedAt: startedAt,
    updatedAt: String(row[9] || ""),
    finishedAt: finishedAt,
    timeTaken: timeTaken
  };
  if (includeCompletedIds) {
    obj.completedQuestionIds = parseCompletedQuestions_(row[5]);
  }
  return obj;
}

function parseCompletedQuestions_(raw) {
  if (!raw) return [];
  return String(raw)
    .split(",")
    .map(function (s) { return parseInt(s.trim(), 10); })
    .filter(function (n) { return isValidQuestionId_(n); });
}

function isValidPlayerNumber_(n) {
  return typeof n === "number" && !isNaN(n) && Math.floor(n) === n && n >= 1 && n <= CONFIG.MAX_PLAYERS;
}

function isValidQuestionId_(n) {
  return typeof n === "number" && !isNaN(n) && Math.floor(n) === n && n >= 1 && n <= CONFIG.TOTAL_QUESTIONS;
}

function constantTimeEquals_(a, b) {
  const sa = String(a);
  const sb = String(b);
  let diff = sa.length ^ sb.length;
  const maxLen = Math.max(sa.length, sb.length);
  for (let i = 0; i < maxLen; i++) {
    diff |= (sa.charCodeAt(i) || 0) ^ (sb.charCodeAt(i) || 0);
  }
  return diff === 0;
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
