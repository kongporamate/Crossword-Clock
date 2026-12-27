# Crossword Clock

A minimal, Apple-inspired **Crossword (Scrabble) tournament clock, scoreboard, word challenge judge, and word tools** web app. Built with plain HTML, CSS, and vanilla JavaScript — zero build step required.

**Live Demo:** https://crossword-clock.kongporamate.blog

## Features

- **Dual-Player Clock**: Tap your side to end your turn and switch the clock to your opponent, with a green active-turn indicator, overtime tracking (`−10 pts/min`), and automatic timeout at `−05:00` with confetti.
- **Auto-Switch Scoreboard**: Tap `+` / `−` to open the numeric keypad. Adding a score on your turn automatically switches turns to your opponent, shows recent additions, highlights the leading player, and celebrates `50+` point plays with a 2-second metallic gold animation.
- **Word Challenge (CSW24)**: Automatically pauses both clocks, checks single or multiple words against the bundled CSW24 word list (`public/words.js`, 280,887 words), and displays a full-screen green/red verdict reveal.
- **Word Tools**: Built-in **Anagram Solver** and **Pattern Match** supporting `?` or `.` blank tiles.
- **Scroll-Wheel Edit Time**: Adjust either player's clock (including overtime) with an iOS-inspired scroll-wheel drum picker.
- **Appearance & Ergonomics**: Light / Dark / Auto themes, Fullscreen mode, Screen Wake Lock, and iPad/mobile-friendly touch handling.

## Tech I Use

![HTML5](https://img.shields.io/badge/HTML5-E34F26?style=for-the-badge&logo=html5&logoColor=white)
![CSS3](https://img.shields.io/badge/CSS3-1572B6?style=for-the-badge&logo=css3&logoColor=white)
![JavaScript](https://img.shields.io/badge/JavaScript-F7DF1E?style=for-the-badge&logo=javascript&logoColor=black)
![Node.js](https://img.shields.io/badge/Node.js-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)
![Vercel](https://img.shields.io/badge/Vercel-000000?style=for-the-badge&logo=vercel&logoColor=white)

- **Frontend**: Plain HTML5, CSS3 (Custom Properties, Light/Dark Themes, CSS Scroll Snap), and Vanilla JavaScript (ES6+, Web Audio API, Screen Wake Lock API) — zero build tools or frameworks
- **Word List**: Bundled CSW24 dictionary (`280,887` words) for instant offline Challenge adjudication, Anagram Solver, and Pattern Match
- **Local Server**: Zero-dependency Node.js HTTP server (`node:http`, `node:zlib` gzip caching)
- **Hosting**: Deployed as a static edge site on **Vercel** with custom domain & automatic HTTPS

## Quick Start

### Run with Node.js (Recommended — includes gzip compression)
```bash
git clone https://github.com/kongporamate/crossword-clock.git
cd crossword-clock
npm start
```
Open `http://localhost:8080` in your browser.

### Or open directly
You can also open `public/index.html` directly or serve the `public/` folder with any static web server.

## Project Structure

```text
crossword-clock/
├── public/
│   ├── index.html            # App markup & sheets
│   ├── style.css             # Apple-inspired light/dark styles
│   ├── app.js                # Clock, scoreboard, challenge, wheel picker & word tools
│   ├── words.js              # CSW24 word list
│   ├── favicon.png           # Browser favicon
│   └── apple-touch-icon.png  # iOS/iPadOS Home Screen icon
├── server.js                 # Zero-dependency Node.js static server with gzip caching
├── vercel.json               # Vercel static hosting config
├── package.json
└── LICENSE
```

## Deploy to Vercel

This repository includes `vercel.json` configured with `"outputDirectory": "public"`. Import the repository directly into Vercel with no build command required.

## License

MIT — see [LICENSE](./LICENSE).
