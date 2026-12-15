# Old Hong Kong: 100 Years Ago — Sentence-Making Game

An interactive 10-round English sentence-making classroom game set in 1920s Hong Kong, designed for **Unit 5: Now and Then** with support for up to **40 simultaneous players**.

## Repository Structure

```text
Old-Hong-Kong-Sentence-Game/
├── index.html                  # Main game entry page (ready for GitHub Pages)
├── css/
│   └── styles.css              # Old Hong Kong heritage theme, plaques, tiles & animations
├── js/
│   ├── questions.js            # 10 illustrated rounds, target structures, hints & HK facts
│   ├── sound.js                # Sound manager playing sounds/*.wav (with Web Audio fallback)
│   └── game.js                 # Core game engine, 40-player classroom column & leaderboard
├── images/
│   ├── bg_old_hk_hero.webp     # Main 1920s Old Hong Kong street background & lobby banner
│   ├── char_tim.webp           # Tim portrait (camo visor explorer)
│   ├── char_may.webp           # May portrait (camo bucket hat & binoculars explorer)
│   ├── char_ah_ming.webp       # Ah Ming portrait (1926 Hong Kong host)
│   └── round1_...–round10_...  # 10 custom storybook scene illustrations (1 per round)
├── sounds/
│   ├── tile_click.wav          # Wooden tile placement sound
│   ├── tile_remove.wav         # Tile removal sound
│   ├── wrong_nudge.wav         # Gentle incorrect-order cue
│   ├── tram_ding.wav           # Classic Hong Kong tram "ding-ding!" correct chime
│   └── victory_fanfare.wav     # End-of-game leaderboard celebration fanfare
└── README.md
```

## How to Play
- **Host on GitHub Pages:** In your repository **Settings → Pages**, set **Source** to `Deploy from a branch`, select `main` / `/ (root)`, and save.
- **Run locally:** Serve the folder with any static server (e.g., `python3 -m http.server 8000`) and open `http://localhost:8000`.
- **Multi-Tab Live Play:** Open the game in multiple browser tabs and choose different seats (`Player 1`–`Player 40`) to sync scores and progress live, or play alongside simulated classmates in **Live Class + Multi-Tab** mode.

## Target Grammar Structures
- `Was/Were there any/a/an ... 100 years ago?`
- `Yes, there was/were.` / `No, there wasn't/weren't.`
- `Did anybody ... 100 years ago?`
- `Nobody ...`
- `Everybody ...`

## 10 Illustrated Rounds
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