'use strict';
/*
 * Generates the Android launcher icon pack (legacy PNGs, adaptive icon XML and
 * foreground bitmaps) plus the matching Java option list, string/colour resources
 * and AndroidManifest activity-alias block, from a single list of icon designs.
 *
 * Run from the project root with Edge installed:
 *   node android/generate-icon-pack.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = __dirname;
const RES = path.join(ROOT, 'twa', 'app', 'src', 'main', 'res');
const JAVA = path.join(ROOT, 'twa', 'app', 'src', 'main', 'java', 'uk', 'sarecurity', 'feed');
const MANIFEST = path.join(ROOT, 'twa', 'app', 'src', 'main', 'AndroidManifest.xml');
const CDP_PORT = 9281;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Book glyph in the 32x32 brand coordinate space, recoloured per theme.
function bookPaths(book, lines, pageOpacity = 0.92) {
  return `<path d="M4 7.5A2.5 2.5 0 0 1 6.5 5h16A2.5 2.5 0 0 1 25 7.5V24a3 3 0 0 0 3 3H7.5A3.5 3.5 0 0 1 4 23.5z" fill="${book}"/>` +
    `<path d="M25 11h2.5A1.5 1.5 0 0 1 29 12.5V24a2 2 0 0 1-4 0z" fill="${book}" opacity=".55"/>` +
    `<rect x="7.5" y="8.5" width="14" height="3" rx="1" fill="${lines}" opacity="${pageOpacity}"/>` +
    `<rect x="7.5" y="14" width="6.5" height="6" rx="1" fill="${lines}" opacity="${pageOpacity}"/>` +
    `<rect x="16" y="14" width="5.5" height="1.7" rx=".85" fill="${lines}" opacity="${pageOpacity}"/>` +
    `<rect x="16" y="17.2" width="5.5" height="1.7" rx=".85" fill="${lines}" opacity="${pageOpacity}"/>` +
    `<rect x="7.5" y="22.3" width="14" height="1.7" rx=".85" fill="${lines}" opacity="${pageOpacity}"/>`;
}

// The Catalonian icon is the Sagrada Familia on senyera gold (drawn in a 32x32 space).
const SAGRADA_GLYPH = `<g transform="translate(22 22) scale(2)">` +
  `<g fill="#C8102E"><path d="M16 2.5 18.4 12v11h-4.8V12z"/><path d="M10.2 7l1.9 9v7H8.3v-7z"/><path d="M21.8 7l1.9 9v7h-3.8v-7z"/><path d="M6.2 12l1.5 6v5H4.7v-5z"/><path d="M25.8 12l1.5 6v5h-3v-5z"/><rect x="3.8" y="23" width="24.4" height="4.6" rx="1"/></g>` +
  `<g fill="#FFF6D8"><path d="M13.8 27.6v-2.7a2.2 2.2 0 0 1 4.4 0v2.7z"/><path d="M7.6 27.6v-2a1.5 1.5 0 0 1 3 0v2z"/><path d="M21.4 27.6v-2a1.5 1.5 0 0 1 3 0v2z"/></g>` +
  `<path d="M16 0v4M14.2 1.8h3.6" stroke="#C8102E" stroke-width="1.3" stroke-linecap="round" fill="none"/></g>`;

// The Catalonian icon uses the same folded newspaper shape as the rest of the icons,
// with the Sagrada Familia building inside (32x32 space).
const CATALONIAN_GLYPH_32 =
  `<rect x="20.5" y="9.5" width="7" height="16.5" rx="2.2" fill="#F8CE55" stroke="#C8102E" stroke-width="1.1"/>` +
  `<rect x="3.5" y="4.5" width="22" height="23.5" rx="2.6" fill="#FFF8E7" stroke="#C8102E" stroke-width="1.2"/>` +
  `<g transform="translate(-2.86 -0.86) scale(0.34)">${SAGRADA_GLYPH}</g>`;

// The England icon is the folded newspaper glyph inverted (white paper, red inner blocks)
// with a larger borderless red St George's cross (8x8 = 1/4 of the icon) and the foreground tick (32x32 space).
const ENGLAND_GLYPH_32 =
  `<rect x="20.5" y="9.5" width="7" height="16.5" rx="2.2" fill="#f6d7da" stroke="#d22630" stroke-width="1.1"/>` +
  `<rect x="3.5" y="4.5" width="22" height="23.5" rx="2.6" fill="#ffffff" stroke="#d22630" stroke-width="1.2"/>` +
  // Same text-bar proportions as the book icons: 14x3 header, 5.5x1.7 lines, 14x1.7 footer.
  `<rect x="7.5" y="8.5" width="14" height="3" rx="1" fill="#d22630"/>` +
  `<rect x="9.1" y="12.9" width="2.8" height="8" fill="#d22630"/>` +
  `<rect x="6.5" y="15.5" width="8" height="2.8" fill="#d22630"/>` +
  `<rect x="16" y="14" width="5.5" height="1.7" rx=".85" fill="#d22630"/>` +
  `<rect x="16" y="17.2" width="5.5" height="1.7" rx=".85" fill="#d22630"/>` +
  `<rect x="7.5" y="22.3" width="14" height="1.7" rx=".85" fill="#d22630"/>`;

// Every option is the Sarecurity book coloured for a theme, except Catalonian (Sagrada)
// and England (newspaper with St George's cross).
// bg = [panel, panel-2] from that theme's styles.css tokens; accent / lines = --accent / --accent-text.
const BOOK_THEMES = [
  { id: 'classic', name: 'Classic', bg: ['#151c27', '#1b1e25'], accent: '#4f8cff', lines: '#ffffff' },
  { id: 'light', name: 'Light', bg: ['#f6f7f9', '#eef0f3'], accent: '#2563eb', lines: '#ffffff' },
  { id: 'dark', name: 'Dark', bg: ['#1b1e25', '#22262f'], accent: '#4f8cff', lines: '#0a1022' },
  { id: 'brown', name: 'Brown', bg: ['#2c211b', '#352820'], accent: '#d4935a', lines: '#1e140e' },
  { id: 'midnight', name: 'Midnight Blue', bg: ['#0e1630', '#142042'], accent: '#7b96ff', lines: '#0a1022' },
  { id: 'forest', name: 'Forest Green', bg: ['#15221a', '#1b2c21'], accent: '#5cc47d', lines: '#0c1a10' },
  { id: 'ocean', name: 'Ocean Teal', bg: ['#0f2634', '#132e40'], accent: '#2ec4d6', lines: '#062029' },
  { id: 'purple', name: 'Purple', bg: ['#211a2e', '#291f39'], accent: '#b07cff', lines: '#170d26' },
  { id: 'rose', name: 'Rose', bg: ['#fdeff2', '#fae4e9'], accent: '#d6336c', lines: '#ffffff' },
  { id: 'sepia', name: 'Sepia', bg: ['#ece2ca', '#e5d8bb'], accent: '#a0522d', lines: '#fff8ee' },
  { id: 'terminal', name: 'Terminal Green', bg: ['#071007', '#0b180b'], accent: '#39ff14', lines: '#021002' },
  { id: 'crimson', name: 'Crimson', bg: ['#24151a', '#2e1b21'], accent: '#ff5c72', lines: '#2b070e' },
  { id: 'nord', name: 'Nord', bg: ['#353c4a', '#3b4252'], accent: '#88c0d0', lines: '#17222b' },
  { id: 'sage', name: 'Sage', bg: ['#e9f0e0', '#dde8d2'], accent: '#4a7c36', lines: '#ffffff' },
  { id: 'lavender', name: 'Lavender', bg: ['#f0e9ff', '#e7dcff'], accent: '#7a4de0', lines: '#ffffff' },
  { id: 'sky', name: 'Sky', bg: ['#e7f2fd', '#dbeaf9'], accent: '#0369a1', lines: '#ffffff' },
  { id: 'solar', name: 'Solar', bg: ['#fff5f0', '#ffe9df'], accent: '#fa582d', lines: '#1a0702' },
  { id: 'catalonian', name: 'Catalonian', bg: ['#F8CE55', '#DDA514'], accent: '#c8102e', lines: '#fff6d8', catalonian: true },
  { id: 'falcon', name: 'Falcon', bg: ['#151517', '#1d1d20'], accent: '#e5192e', lines: '#ffffff' },
  { id: 'newblack', name: 'New Black', bg: ['#151518', '#1f1f23'], accent: '#ff7300', lines: '#140800' },
  { id: 'amoled', name: 'AMOLED', bg: ['#060606', '#0d0d0d'], accent: '#4f8cff', lines: '#06101f' },
  // Christmas uses the gold --xmas-gold brand colour from the top-left logo, not the red accent.
  { id: 'christmas', name: 'Christmas', bg: ['#0c231a', '#133327'], accent: '#f6c453', lines: '#2a0808' },
  { id: 'birthday', name: 'Birthday', bg: ['#261844', '#32205a'], accent: '#ff86bd', lines: '#2a1038' },
  { id: 'buzz', name: 'Buzz', bg: ['#202023', '#29292d'], accent: '#facc15', lines: '#1a1400' },
  { id: 'england', name: 'England', bg: ['#f5f7fa', '#e9eef5'], accent: '#d22630', lines: '#ffffff', england: true },
];

function isLight(hex) {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.62;
}

// Centre the glyph's actual bounding box in the 108x108 adaptive-icon foreground
// (the old fixed translate(27 30) left the artwork slightly left of centre).
function centredGlyphTransform(bbox, scale = 1.5, size = 108) {
  const [x0, y0, x1, y1] = bbox;
  const tx = (size - (x0 + x1) * scale) / 2;
  const ty = (size - (y0 + y1) * scale) / 2;
  return `translate(${Number(tx.toFixed(3))} ${Number(ty.toFixed(3))}) scale(${scale})`;
}
const BOOK_BBOX = [4, 5, 29, 27];
const NEWSPAPER_BBOX = [3, 4, 28, 28];

const ICONS = BOOK_THEMES.map((t) => {
  if (t.catalonian) {
    return {
      id: t.id, name: t.name, bg: t.bg, accent: t.accent, lines: t.lines, light: false,
      ring: 'rgba(255,255,255,.24)',
      glyph: `<g transform="${centredGlyphTransform(NEWSPAPER_BBOX)}">${CATALONIAN_GLYPH_32}</g>`,
      faviconBook: true,
      book32: CATALONIAN_GLYPH_32,
      webGlyph: CATALONIAN_GLYPH_32,
      webBbox: NEWSPAPER_BBOX,
    };
  }
  const glyph32 = t.england ? ENGLAND_GLYPH_32 : bookPaths(t.accent, t.lines);
  const bbox = t.england ? NEWSPAPER_BBOX : BOOK_BBOX;
  return {
    id: t.id, name: t.name, bg: t.bg, accent: t.accent, lines: t.lines, light: isLight(t.bg[0]),
    ring: isLight(t.bg[0]) ? 'rgba(0,0,0,.10)' : 'rgba(255,255,255,.10)',
    glyph: `<g transform="${centredGlyphTransform(bbox)}">${glyph32}</g>`,
    faviconBook: true,
    book32: glyph32,
    webGlyph: glyph32,
    webBbox: bbox,
  };
});



function legacySvg(icon) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${icon.bg[0]}"/><stop offset="1" stop-color="${icon.bg[1]}"/></linearGradient></defs>` +
    `<rect width="512" height="512" rx="116" fill="url(#g)"/>` +
    `<rect x="7" y="7" width="498" height="498" rx="110" fill="none" stroke="${icon.ring}" stroke-width="4"/>` +
    `<g transform="scale(4.74074)">${icon.glyph}</g></svg>`;
}
// Installable web app icons: transparent background, sized like the original icon PNGs
// (glyph fills 90% of the "any" icon and 59% of the maskable icon).
function webIconSvg(icon, maskable) {
  const [x0, y0, x1, y1] = icon.webBbox;
  const w = x1 - x0, h = y1 - y0;
  const scale = ((maskable ? 0.59 : 0.90) * 512) / Math.max(w, h);
  const tx = 256 - scale * (x0 + x1) / 2;
  const ty = 256 - scale * (y0 + y1) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">` +
    `<g transform="translate(${tx.toFixed(3)} ${ty.toFixed(3)}) scale(${scale.toFixed(5)})">${icon.webGlyph}</g></svg>`;
}
// Monochrome notification icons (Android uses the alpha channel only).
// Folded back page: only the strip visible outside the front page, so its outline
// doesn't draw a stray line through the front sheet in outline/monochrome icons.
const NEWSPAPER_BACK_PAGE = `<path d="M25.5 9.5H25.3A2.2 2.2 0 0 1 27.5 11.7V23.8A2.2 2.2 0 0 1 25.3 26H25.5"/>`;
const NEWSPAPER_FRONT_PAGE = `<rect x="3.5" y="4.5" width="22" height="23.5" rx="2.6"/>`;
const NOTIF_CATALONIAN_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">` +
  `<g fill="none" stroke="#fff" stroke-width="1.2" stroke-linejoin="round">${NEWSPAPER_BACK_PAGE}${NEWSPAPER_FRONT_PAGE}</g>` +
  `<g transform="translate(-2.86 -0.86) scale(0.34)"><g transform="translate(22 22) scale(2)" fill="#fff">` +
  `<path d="M16 2.5 18.4 12v11h-4.8V12z"/><path d="M10.2 7l1.9 9v7H8.3v-7z"/><path d="M21.8 7l1.9 9v7h-3.8v-7z"/><path d="M6.2 12l1.5 6v5H4.7v-5z"/><path d="M25.8 12l1.5 6v5h-3v-5z"/><rect x="3.8" y="23" width="24.4" height="4.6" rx="1"/>` +
  `</g></g></svg>`;
const NOTIF_ENGLAND_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">` +
  `<g fill="none" stroke="#fff" stroke-width="1.2" stroke-linejoin="round">${NEWSPAPER_BACK_PAGE}${NEWSPAPER_FRONT_PAGE}</g>` +
  `<rect x="9.1" y="12.9" width="2.8" height="8" fill="#fff"/><rect x="6.5" y="15.5" width="8" height="2.8" fill="#fff"/></svg>`;

// Monochrome layers for Android 13+ themed icons. The launcher tints the alpha mask,
// so these are white silhouettes on transparent (book details punched out).
const MONO_DETAILS_32 = [
  [7.5, 8.5, 14, 3, 1],
  [7.5, 14, 6.5, 6, 1],
  [16, 14, 5.5, 1.9, 0.95],
  [16, 17.4, 5.5, 1.9, 0.95],
  [7.5, 22.3, 14, 1.9, 0.95],
];
function monoBookSvg() {
  const transform = centredGlyphTransform(BOOK_BBOX);
  const holes = MONO_DETAILS_32.map(([x, y, w, h, r]) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="#000"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 108 108">` +
    `<defs><mask id="m" maskUnits="userSpaceOnUse" x="0" y="0" width="32" height="32">` +
    `<rect width="32" height="32" fill="#fff"/>${holes}</mask></defs>` +
    `<g transform="${transform}"><g fill="#fff" mask="url(#m)">` +
    `<path d="M4 7.5A2.5 2.5 0 0 1 6.5 5h16A2.5 2.5 0 0 1 25 7.5V24a3 3 0 0 0 3 3H7.5A3.5 3.5 0 0 1 4 23.5z"/>` +
    `<path d="M25 11h2.5A1.5 1.5 0 0 1 29 12.5V24a2 2 0 0 1-4 0z"/>` +
    `</g></g></svg>`;
}
function monoCatalonianSvg() {
  const transform = centredGlyphTransform(NEWSPAPER_BBOX);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 108 108"><g transform="${transform}">` +
    `<g fill="none" stroke="#fff" stroke-width="1.2" stroke-linejoin="round">${NEWSPAPER_BACK_PAGE}${NEWSPAPER_FRONT_PAGE}</g>` +
    `<g transform="translate(-2.86 -0.86) scale(0.34)"><g transform="translate(22 22) scale(2)" fill="#fff">` +
    `<path d="M16 2.5 18.4 12v11h-4.8V12z"/><path d="M10.2 7l1.9 9v7H8.3v-7z"/><path d="M21.8 7l1.9 9v7h-3.8v-7z"/><path d="M6.2 12l1.5 6v5H4.7v-5z"/><path d="M25.8 12l1.5 6v5h-3v-5z"/><rect x="3.8" y="23" width="24.4" height="4.6" rx="1"/>` +
    `</g></g></g></svg>`;
}
function monoEnglandSvg() {
  const transform = centredGlyphTransform(NEWSPAPER_BBOX);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 108 108"><g transform="${transform}">` +
    `<g fill="none" stroke="#fff" stroke-width="1.2" stroke-linejoin="round">${NEWSPAPER_BACK_PAGE}${NEWSPAPER_FRONT_PAGE}</g>` +
    `<rect x="7.5" y="8.5" width="14" height="3" rx="1" fill="#fff"/>` +
    `<rect x="9.1" y="12.9" width="2.8" height="8" fill="#fff"/><rect x="6.5" y="15.5" width="8" height="2.8" fill="#fff"/>` +
    `<rect x="16" y="14" width="5.5" height="1.7" rx=".85" fill="#fff"/>` +
    `<rect x="16" y="17.2" width="5.5" height="1.7" rx=".85" fill="#fff"/>` +
    `<rect x="7.5" y="22.3" width="14" height="1.7" rx=".85" fill="#fff"/></g></svg>`;
}
function foregroundSvg(icon) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 108 108">${icon.glyph}</svg>`;
}
// The browser-tab favicons use the same artwork as the Android launcher icons.
function faviconSvg(icon) {
  if (icon.id === 'classic') {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">` +
      `<rect width="64" height="64" rx="15" fill="#15171c"/>` +
      `<g transform="translate(8 8) scale(1.5)">${icon.book32.replace(/opacity="0.92"/g, 'opacity=".92"').replace(/#ffffff/g, '#fff')}</g></svg>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${icon.bg[0]}"/><stop offset="1" stop-color="${icon.bg[1]}"/></linearGradient></defs>` +
    `<rect width="64" height="64" rx="15" fill="url(#g)"/>` +
    `<rect x=".7" y=".7" width="62.6" height="62.6" rx="14.3" fill="none" stroke="${icon.ring}" stroke-width="1.4"/>` +
    (icon.faviconBook
      ? `<g transform="translate(8 8) scale(1.5)">${icon.book32}</g></svg>`
      : `<g transform="scale(0.592593)">${icon.glyph}</g></svg>`);
}

const DENSITIES = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
const round = (n) => Math.round(n);

async function main() {
  // Browser-tab favicons for every theme (served from /icons and used by early.js/app.js).
  const webIcons = path.join(__dirname, '..', 'public', 'icons');
  fs.mkdirSync(webIcons, { recursive: true });
  for (const icon of ICONS) fs.writeFileSync(path.join(webIcons, `favicon-${icon.id}.svg`), faviconSvg(icon));
  console.log('wrote web favicons:', ICONS.length);

  const built = ICONS.filter((i) => i.id !== 'classic');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-icons-edge-'));
  const edge = spawn('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', [
    '--headless=new', `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${tmp}`,
    '--no-first-run', '--disable-gpu', 'about:blank'
  ], { stdio: 'ignore' });
  const { connect } = require(path.join(process.env.TEMP, 'opencode', 'cdp-client.js'));
  let c;
  try {
    c = await connect(CDP_PORT);
    const render = async (svg, w, h) => {
      const expr = `(async()=>{const img=new Image();img.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(${JSON.stringify(svg)});await img.decode();const cv=document.createElement('canvas');cv.width=${w};cv.height=${h};cv.getContext('2d').drawImage(img,0,0,${w},${h});return cv.toDataURL('image/png').split(',')[1];})()`;
      return Buffer.from(await c.ev(expr), 'base64');
    };
    // Installable web app icons (PWA manifest): transparent "any" and maskable icons.
    for (const icon of ICONS) {
      for (const size of [192, 512]) {
        fs.writeFileSync(path.join(webIcons, `icon-${icon.id}-${size}.png`), await render(webIconSvg(icon, false), size, size));
        fs.writeFileSync(path.join(webIcons, `icon-${icon.id}-maskable-${size}.png`), await render(webIconSvg(icon, true), size, size));
      }
      console.log('generated web app icons', icon.id);
    }
    // Monochrome notification/badge icons: book, Catalonian newspaper+Sagrada, England newspaper+cross.
    const notifDir = path.join(RES, 'drawable-xxxhdpi');
    fs.mkdirSync(notifDir, { recursive: true });
    const bookNotif = await render(fs.readFileSync(path.join(__dirname, 'notification-icon.svg'), 'utf8'), 96, 96);
    fs.writeFileSync(path.join(notifDir, 'ic_notification_icon.png'), bookNotif);
    fs.writeFileSync(path.join(webIcons, 'badge-96.png'), bookNotif);
    const catNotif = await render(NOTIF_CATALONIAN_SVG, 96, 96);
    fs.writeFileSync(path.join(notifDir, 'ic_notification_icon_catalonian.png'), catNotif);
    fs.writeFileSync(path.join(webIcons, 'badge-catalonian-96.png'), catNotif);
    const engNotif = await render(NOTIF_ENGLAND_SVG, 96, 96);
    fs.writeFileSync(path.join(notifDir, 'ic_notification_icon_england.png'), engNotif);
    fs.writeFileSync(path.join(webIcons, 'badge-england-96.png'), engNotif);
    console.log('generated notification icons');
    // Monochrome layers for Android 13+ themed icons (book, Catalonian, England).
    const monoBook = monoBookSvg(), monoCat = monoCatalonianSvg(), monoEng = monoEnglandSvg();
    for (const [d, scale] of Object.entries(DENSITIES)) {
      const monoDir = path.join(RES, `drawable-${d}`);
      fs.mkdirSync(monoDir, { recursive: true });
      const size = round(108 * scale);
      fs.writeFileSync(path.join(monoDir, 'ic_launcher_monochrome_book.png'), await render(monoBook, size, size));
      fs.writeFileSync(path.join(monoDir, 'ic_launcher_monochrome_catalonian.png'), await render(monoCat, size, size));
      fs.writeFileSync(path.join(monoDir, 'ic_launcher_monochrome_england.png'), await render(monoEng, size, size));
    }
    console.log('generated themed icon monochrome layers');
    fs.mkdirSync(path.join(RES, 'mipmap-anydpi-v26'), { recursive: true });
    fs.mkdirSync(path.join(RES, 'mipmap-anydpi-v33'), { recursive: true });
    for (const icon of built) {
      for (const [d, scale] of Object.entries(DENSITIES)) {
        const legacyDir = path.join(RES, `mipmap-${d}`);
        fs.mkdirSync(legacyDir, { recursive: true });
        fs.writeFileSync(path.join(legacyDir, `ic_launcher_${icon.id}.png`), await render(legacySvg(icon), round(48 * scale), round(48 * scale)));
        fs.writeFileSync(path.join(legacyDir, `ic_launcher_${icon.id}_foreground.png`), await render(foregroundSvg(icon), round(108 * scale), round(108 * scale)));
      }
      const adaptive = `<?xml version="1.0" encoding="utf-8"?>\n<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n    <background android:drawable="@color/icon_bg_${icon.id}" />\n    <foreground android:drawable="@mipmap/ic_launcher_${icon.id}_foreground" />\n</adaptive-icon>\n`;
      fs.writeFileSync(path.join(RES, 'mipmap-anydpi-v26', `ic_launcher_${icon.id}.xml`), adaptive);
      const monoName = icon.id === 'catalonian' ? 'ic_launcher_monochrome_catalonian' : icon.id === 'england' ? 'ic_launcher_monochrome_england' : 'ic_launcher_monochrome_book';
      const adaptive33 = adaptive.replace('</adaptive-icon>', `    <monochrome android:drawable="@drawable/${monoName}" />\n</adaptive-icon>`);
      fs.writeFileSync(path.join(RES, 'mipmap-anydpi-v33', `ic_launcher_${icon.id}.xml`), adaptive33);
      console.log('generated', icon.id);
    }
    // Classic uses the legacy vector foreground and theme colour; add its v33 themed variant too.
    for (const name of ['ic_launcher.xml', 'ic_launcher_round.xml']) {
      const classic33 = `<?xml version="1.0" encoding="utf-8"?>\n<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n    <background android:drawable="@color/theme_color" />\n    <foreground android:drawable="@drawable/ic_launcher_foreground" />\n    <monochrome android:drawable="@drawable/ic_launcher_monochrome_book" />\n</adaptive-icon>\n`;
      fs.writeFileSync(path.join(RES, 'mipmap-anydpi-v33', name), classic33);
    }

    // Contact sheet for visual review.
    const cell = 132, cols = 6, rows = Math.ceil(ICONS.length / cols);
    const sheet = `<svg xmlns="http://www.w3.org/2000/svg" width="${cols * cell}" height="${rows * (cell + 22)}" viewBox="0 0 ${cols * cell} ${rows * (cell + 22)}">` +
      `<rect width="100%" height="100%" fill="#101216"/>` +
      ICONS.map((icon, i) => {
        const x = (i % cols) * cell + 18, y = Math.floor(i / cols) * (cell + 22) + 12;
        const art = `<defs><linearGradient id="lg${i}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${icon.bg[0]}"/><stop offset="1" stop-color="${icon.bg[1]}"/></linearGradient></defs>` +
          `<rect x="${x}" y="${y}" width="96" height="96" rx="22" fill="url(#lg${i})"/>` +
          `<rect x="${x + 1}" y="${y + 1}" width="94" height="94" rx="21" fill="none" stroke="${icon.ring}" stroke-width="1.5"/>` +
          `<g transform="translate(${x} ${y}) scale(0.88889)">${icon.glyph}</g>`;
        return art + `<text x="${x + 48}" y="${y + 116}" text-anchor="middle" fill="#E8EBF0" font-family="Segoe UI, sans-serif" font-size="12">${icon.name}</text>`;
      }).join('') + `</svg>`;
    fs.mkdirSync(path.join(process.env.TEMP, 'opencode'), { recursive: true });
    fs.writeFileSync(path.join(process.env.TEMP, 'opencode', 'icon-pack-sheet.png'), await render(sheet, cols * cell, rows * (cell + 22)));
  } finally {
    try { c && c.close(); } catch (e) {}
    try { edge.kill(); } catch (e) {}
  }

  // Colours
  fs.writeFileSync(path.join(RES, 'values', 'icon_colors.xml'),
    `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n` +
    built.map((i) => `    <color name="icon_bg_${i.id}">${i.bg[0]}</color>`).join('\n') +
    `\n</resources>\n`);

  // Strings
  const pickerStrings = {
    icon_title: 'App icon',
    icon_help: 'Choose the app icon shown on your home screen and app drawer: the book in 22 theme colours, the Catalonian newspaper with the Sagrada Fam\u00edlia inside or the England St George cross newspaper.',
    icon_note: "It can take a few seconds for the new icon to appear. If your home screen doesn't update, restart your phone's launcher.",
    icon_done: 'Done',
    icon_changed: 'App icon changed to %1$s',
    icon_shortcut_short: 'Change app icon',
    icon_shortcut_long: 'Change app icon',
  };
  fs.writeFileSync(path.join(RES, 'values', 'icon_strings.xml'),
    `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n` +
    Object.entries(pickerStrings).map(([k, v]) => `    <string name="${k}">${v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/'/g, "\\'")}</string>`).join('\n') + '\n' +
    ICONS.map((i) => `    <string name="icon_name_${i.id}">${i.name}</string>`).join('\n') +
    `\n</resources>\n`);

  // Java option list
  const className = (id) => 'Icon' + id.charAt(0).toUpperCase() + id.slice(1);
  const javaOptions = ICONS.map((i) => `            new Option("${i.id}", R.string.icon_name_${i.id}, "${className(i.id)}", R.mipmap.${i.id === 'classic' ? 'ic_launcher' : 'ic_launcher_' + i.id})`).join(',\n');
  fs.writeFileSync(path.join(JAVA, 'AppIcons.java'), `package uk.sarecurity.feed;

import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.drawable.Drawable;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;

/**
 * The built-in launcher icon pack. Each icon is an enabled/disabled activity-alias of
 * SarecurityLauncherActivity (see AndroidManifest.xml); generated by android/generate-icon-pack.js.
 * Keep this list in sync with the manifest aliases and res/mipmap-* resources.
 */
public final class AppIcons {
    public static final String PREFS = "sarecurity_native";
    public static final String KEY_ICON = "app_icon";
    public static final String DEFAULT_ID = "classic";

    public static final class Option {
        public final String id;
        public final int labelRes;
        public final String aliasClass;
        public final int iconRes;

        Option(String id, int labelRes, String aliasClass, int iconRes) {
            this.id = id;
            this.labelRes = labelRes;
            this.aliasClass = aliasClass;
            this.iconRes = iconRes;
        }

        public ComponentName component(Context context) {
            return new ComponentName(context.getPackageName(), context.getPackageName() + "." + aliasClass);
        }
    }

    public static final List<Option> OPTIONS = Collections.unmodifiableList(Arrays.asList(
${javaOptions}
    ));

    private AppIcons() {}

    public static Option find(String id) {
        if (id != null) {
            for (Option o : OPTIONS) {
                if (o.id.equals(id)) return o;
            }
        }
        for (Option o : OPTIONS) {
            if (o.id.equals(DEFAULT_ID)) return o;
        }
        return OPTIONS.get(0);
    }

    public static String current(Context context) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        return find(prefs.getString(KEY_ICON, DEFAULT_ID)).id;
    }

    /** Monochrome status-bar/notification small icon matching the chosen launcher icon family. */
    public static int notificationIconRes(Context context) {
        String id = current(context);
        if ("catalonian".equals(id)) return R.drawable.ic_notification_icon_catalonian;
        if ("england".equals(id)) return R.drawable.ic_notification_icon_england;
        return R.drawable.ic_notification_icon;
    }

    /** Colored large notification icon matching the chosen launcher icon. */
    public static Bitmap notificationLargeIcon(Context context) {
        Option option = find(current(context));
        int size = Math.max(96, Math.round(context.getResources().getDisplayMetrics().density * 64));
        Bitmap bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bitmap);
        try {
            Drawable d = context.getDrawable(option.iconRes);
            if (d != null) {
                d.setBounds(0, 0, size, size);
                d.draw(canvas);
                return bitmap;
            }
        } catch (Exception ignored) {}
        return null;
    }

    private static void setIfNeeded(PackageManager pm, ComponentName component, int state) {
        try {
            if (pm.getComponentEnabledSetting(component) != state) {
                pm.setComponentEnabledSetting(component, state, PackageManager.DONT_KILL_APP);
            }
        } catch (Exception ignored) {}
    }

    /**
     * Makes the enabled activity-aliases match the remembered icon. Called on every launch so an
     * app update or a cleared package state can never leave the picker and the launcher out of sync.
     */
    public static Option ensure(Context context) {
        Option wanted = find(current(context));
        PackageManager pm = context.getPackageManager();
        // Enable the chosen alias first so there is never a moment with no launcher entry.
        setIfNeeded(pm, wanted.component(context), PackageManager.COMPONENT_ENABLED_STATE_ENABLED);
        for (Option o : OPTIONS) {
            if (o.id.equals(wanted.id)) continue;
            setIfNeeded(pm, o.component(context), PackageManager.COMPONENT_ENABLED_STATE_DISABLED);
        }
        return wanted;
    }

    /** Switches the launcher icon to the chosen alias (or the closest known one) and remembers it. */
    public static Option apply(Context context, String id) {
        Option wanted = find(id);
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY_ICON, wanted.id).apply();
        return ensure(context);
    }
}
`);

  // Manifest alias block
  const aliases = ICONS.map((i) => {
    const classic = i.id === 'classic';
    const icon = classic ? '@mipmap/ic_launcher' : `@mipmap/ic_launcher_${i.id}`;
    const roundIcon = classic ? '@mipmap/ic_launcher_round' : icon;
    return `        <!-- ${i.name} launcher icon -->\n` +
      `        <activity-alias\n` +
      `            android:name=".${className(i.id)}"\n` +
      `            android:enabled="${classic}"\n` +
      `            android:exported="true"\n` +
      `            android:icon="${icon}"\n` +
      `            android:label="@string/app_name"\n` +
      `            android:roundIcon="${roundIcon}"\n` +
      `            android:targetActivity=".SarecurityLauncherActivity">\n` +
      `            <intent-filter>\n` +
      `                <action android:name="android.intent.action.MAIN" />\n` +
      `                <category android:name="android.intent.category.LAUNCHER" />\n` +
      `            </intent-filter>\n` +
      `        </activity-alias>`;
  }).join('\n\n');
  let manifest = fs.readFileSync(MANIFEST, 'utf8');
  const start = '        <!-- ICON_ALIASES_START -->';
  const end = '        <!-- ICON_ALIASES_END -->';
  const a = manifest.indexOf(start), b = manifest.indexOf(end);
  if (a < 0 || b < a) throw new Error('manifest icon alias markers missing');
  const nl = manifest.includes('\r\n') ? '\r\n' : '\n';
  manifest = manifest.slice(0, a + start.length) + nl + aliases.replace(/\n/g, nl) + nl + manifest.slice(b);
  fs.writeFileSync(MANIFEST, manifest);
  console.log('wrote resources, AppIcons.java and manifest aliases');
}

main().catch((e) => { console.error(e); process.exit(1); });
