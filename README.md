# Crossword Clock

Web-based tournament clock, scoreboard, and word checker for Crossword (Scrabble).

Live: https://crossword-clock.kongporamate.blog

## Features

- Dual-player countdown timer with overtime tracking (`-10 pts/min`) and automatic timeout at `-05:00`
- Scoreboard with numeric keypad and automatic turn switching on score entry
- Word challenge adjudication and lookup tools (Anagram Solver, Pattern Match) using the CSW24 word list
- Scroll-wheel time editor for manual clock adjustments
- Light, dark, and system appearance modes

## Tech I Use

- HTML5, CSS3, Vanilla JavaScript
- Node.js (static HTTP server)
- Vercel (hosting)

## Usage

```bash
git clone https://github.com/kongporamate/crossword-clock.git
cd crossword-clock
npm start
```

The application runs at `http://localhost:8080`. Static assets are located in `public/`.

## License

MIT License. See [LICENSE](./LICENSE).
