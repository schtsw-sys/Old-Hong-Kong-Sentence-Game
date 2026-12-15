# Old Hong Kong: 100 Years Ago — Real-Time 40-Student Sentence-Making Game

An interactive 10-round English sentence-making classroom game set in 1920s Hong Kong (**Unit 5: Now and Then**), powered by a genuine real-time **Google Sheets + Google Apps Script** leaderboard for up to **40 simultaneous students** on different devices.

- Zero simulated players or fake scores.
- 100% static frontend compatible with **GitHub Pages**.
- Auto-saves every student's score and progress to Google Sheets after each question and refreshes the classroom leaderboard every **5 seconds**.

---

## Repository Structure

```text
Old-Hong-Kong-Sentence-Game/
├── index.html                  # Main game page (GitHub Pages entry point)
├── apps-script/
│   └── Code.gs                 # Complete Google Apps Script backend for Google Sheets
├── css/
│   └── styles.css              # Old Hong Kong heritage theme, plaques, tiles & animations
├── js/
│   ├── config.js               # Paste your deployed Apps Script Web App URL here
│   ├── api.js                  # CORS-safe fetch client with retries & timeout handling
│   ├── questions.js            # 10 illustrated rounds, target structures, hints & HK facts
│   ├── sound.js                # Sound manager playing sounds/*.wav (with Web Audio fallback)
│   └── game.js                 # Game engine, seat protection, 5s polling & final leaderboard
├── images/                     # 14 WebP illustrations (hero, 3 characters, 10 rounds)
├── sounds/                     # 5 WAV sound effects (including HK tram "ding-ding!")
└── README.md
```

---

## Step-by-Step Deployment Guide (Google Sheets + GitHub Pages)

### Step 1: Create the Google Sheet & Paste `Code.gs`
1. Go to [Google Sheets](https://sheets.google.com) and create a new blank spreadsheet (e.g., `Old HK Classroom Leaderboard`).
2. In the top menu, click **Extensions → Apps Script**.
3. Delete any default `myFunction()` code in `Code.gs`.
4. Copy the entire contents of [`apps-script/Code.gs`](apps-script/Code.gs) and paste it into the Apps Script editor, then click **Save** (`Ctrl+S` / `Cmd+S`).
5. Reload your Google Sheet tab. A new menu **`Old HK Classroom`** will appear in the toolbar:
   - Click **`Old HK Classroom → 1. Setup / Verify Sheets`** (authorize the script when prompted). This automatically creates the `Scores` (40 player rows) and `History` tabs and generates your first Session ID.

### Step 2: Deploy as a Web App
1. Back in the Apps Script editor, click **Deploy → New deployment**.
2. Click the gear icon beside *Select type* and choose **Web app**.
3. Configure:
   - **Description:** `Old HK Classroom Leaderboard v1`
   - **Execute as:** **`Me`** *(so the script writes to your Sheet without students needing Google login or Sheet edit permissions)*
   - **Who has access:** **`Anyone`** *(required so students on classroom iPads/laptops can submit scores without signing into Google)*
4. Click **Deploy**, authorize if requested, and copy the **Web app URL** (it looks like `https://script.google.com/macros/s/AKfycb.../exec`).

> **Important:** Whenever you later edit `Code.gs`, go to **Deploy → Manage deployments → Edit (pencil) → Version: New version → Deploy** so the live URL runs your latest code.

### Step 3: Connect the Frontend & Publish on GitHub Pages
1. Open [`js/config.js`](js/config.js) and paste your Web App URL:
   ```js
   window.GAME_CONFIG = {
     APPS_SCRIPT_URL: "https://script.google.com/macros/s/YOUR_DEPLOYMENT_ID/exec",
     POLL_INTERVAL_MS: 5000,
     MAX_PLAYERS: 40,
     REQUEST_TIMEOUT_MS: 12000
   };
   ```
2. Commit and push to your `main` branch on GitHub.
3. In GitHub, open **Settings → Pages**, set **Source** to `Deploy from a branch`, select **`main`** and **`/ (root)`**, and click **Save**.
4. Share the GitHub Pages link with your students!

---

## Teacher Session Reset (Protected from Students)

No administrator credentials are ever stored in the frontend or GitHub repository. Teachers have **two safe ways** to reset between classes:

1. **Google Sheets Menu (Recommended — zero passcode needed):**
   - Open your Google Sheet and click **`Old HK Classroom → 2. Start New Session (Reset All Scores)`**.
   - Previous results are automatically archived into the **`History`** tab, all 40 rows in `Scores` are cleared, and a fresh Session ID is issued.
   - To fix a single student who chose the wrong seat or switched devices, click **`Old HK Classroom → 3. Release Single Player Seat (1–40)`**.
2. **Optional Web Reset via the Game's `Teacher` Button:**
   - In Google Sheets, click **`Old HK Classroom → 4. Set / Change Teacher Web Passcode`** (stored privately in Google Apps Script `ScriptProperties`, never in GitHub or browser code).
   - Click **Teacher** in the game's top bar, enter your passcode, and click **Start New Session (Reset All)** or **Release Seat**.

---

## How CORS, Concurrency & Data Integrity Are Handled

- **Browser CORS Compatibility:** Google Apps Script Web Apps do not answer browser `OPTIONS` preflight requests. `js/api.js` uses **CORS simple requests** only: `GET` with no custom headers for 5-second leaderboard polling, and `POST` with `Content-Type: text/plain;charset=utf-8` carrying JSON (`JSON.parse(e.postData.contents)` on the server), with `redirect: "follow"`.
- **40 Simultaneous Students (`LockService`):** Every `join`, `submit`, and `reset` call acquires `LockService.getScriptLock()` (`waitLock(15000)`) and flushes before releasing, preventing race conditions when many students finish a question at the same time. The frontend automatically retries transient `BUSY` or Wi-Fi errors.
- **Preventing Overwrites & Duplicate Scores:**
  - **Per-Seat Claim Token (`clientToken`):** When a student joins as `Player N`, their browser generates a random token stored per `(sessionId, playerNumber)` in `localStorage`. Apps Script locks Row `N` to that token for the current session: the same browser can refresh and resume safely, while any other device trying to claim `Player N` is rejected with `SEAT_TAKEN`.
  - **Per-Question Deduplication (`completedQuestions`):** Each question ID (`1`–`10`) is recorded in Row `N`'s completed set. Retried or duplicate submissions for an already-recorded question return `{ ok: true, duplicate: true }` without double-adding points.
  - **Server-Side Bounds:** Apps Script validates `playerNumber` (`1`–`40`), `questionId` (`1`–`10`), `pointsEarned` (`25`–`130`), and active `sessionId`.

### Limitations of Player-Number-Only Identification
Because students sign in with only a number (`1`–`40`) and no Google account or personal PIN:
1. **Early seat-claim collision:** If Student A accidentally types Student B's number *before* Student B joins, Student A's device claims that seat first. The teacher can fix this in seconds via **Release Single Player Seat**.
2. **Device switch / cleared browser storage:** Because seat ownership is tied to the device's `localStorage` token, a student who switches to a different iPad or clears browser data mid-game cannot reclaim their in-progress seat without the teacher releasing it.
3. **Client-side score calculation:** Without user authentication or moving sentence verification to the server, a technically advanced user with DevTools could open an unused seat or craft a valid request using their own `clientToken` (though `pointsEarned` bounds and 1-per-question deduplication prevent inflated scores or tampering with other students' seats). For higher-stakes graded assessments, add server-side answer checking or individual student PINs.

---

## 10 Illustrated Rounds (Unit 5: Now and Then)
1. `Was there a supermarket 100 years ago?` *(a supermarket)*
2. `No, there wasn't. There were small shops.` *(a shopping centre)*
3. `Were there any air-conditioners 100 years ago?` *(use air-conditioners)*
4. `Yes, there were. Some people worked in offices.` *(work in offices)*
5. `Did anybody use smartphones 100 years ago?` *(use smartphones)*
6. `Nobody drove electric cars 100 years ago.` *(drive electric cars)*
7. `Did anybody live on housing estates 100 years ago?` *(live on housing estates)*
8. `Nobody bought food online 100 years ago.` *(buy food online)*
9. `Everybody used coins and paper money 100 years ago.` *(use electronic money — contrast)*
10. `Everybody washed clothes by hand 100 years ago.` *(use washing machines — contrast)*