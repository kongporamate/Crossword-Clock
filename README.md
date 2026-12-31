# Crossword Clock

Web-based tournament clock, scoreboard, and word checker for Crossword (Scrabble).

Live: https://crossword-clock.kongporamate.blog

## Features

- Dual-player countdown timer with overtime tracking (`-10 pts/min`) and automatic timeout at `-05:00`
- Scoreboard with numeric keypad, automatic turn switching, and gold animation on `50+` point plays
- Word challenge adjudication and lookup tools (Anagram Solver, Pattern Match) using the CSW24 word list
- Elite word list synced with Supabase, validated against CSW24, with PIN-protected batch adding and deletion
- Scroll-wheel time editor for manual clock adjustments
- Light, dark, and system appearance modes

## Tech I Use

![HTML5](https://img.shields.io/badge/HTML5-E34F26?style=for-the-badge&logo=html5&logoColor=white)
![CSS3](https://img.shields.io/badge/CSS3-1572B6?style=for-the-badge&logo=css3&logoColor=white)
![JavaScript](https://img.shields.io/badge/JavaScript-F7DF1E?style=for-the-badge&logo=javascript&logoColor=black)
![Node.js](https://img.shields.io/badge/Node.js-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)
![Supabase](https://img.shields.io/badge/Supabase-3ECF8E?style=for-the-badge&logo=supabase&logoColor=white)
![Vercel](https://img.shields.io/badge/Vercel-000000?style=for-the-badge&logo=vercel&logoColor=white)

- **Frontend**: HTML5, CSS3, Vanilla JavaScript
- **Word List**: CSW24 (`280,887` words)
- **Database**: Supabase (PostgreSQL)
- **Server / API**: Node.js (`api/elite.js`, `server.js`)
- **Hosting**: Vercel

## Usage

```bash
git clone https://github.com/kongporamate/crossword-clock.git
cd crossword-clock
npm start
```

The application runs at `http://localhost:8080`. To enable the Elite word list, configure `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and `ELITE_PIN` (see `.env.example`).

## License

MIT License. See [LICENSE](./LICENSE).
