// Draws the app icons (icons/*.png) for the installable app. Run: node icons.cjs ../icons
const { chromium } = require("playwright");
const svg = (pad) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
<defs>
<radialGradient id="bg" cx="50%" cy="45%" r="75%"><stop offset="0" stop-color="#0b1a3a"/><stop offset="1" stop-color="#02040a"/></radialGradient>
<radialGradient id="glow" cx="50%" cy="50%" r="50%"><stop offset="0.55" stop-color="#3d8bff" stop-opacity="0.55"/><stop offset="1" stop-color="#3d8bff" stop-opacity="0"/></radialGradient>
<linearGradient id="ring" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#67e8f9"/><stop offset="0.5" stop-color="#3d8bff"/><stop offset="1" stop-color="#1f6bff"/></linearGradient>
</defs>
<rect width="512" height="512" fill="url(#bg)"/>
<g transform="translate(256 256) scale(${pad})">
<circle r="230" fill="url(#glow)"/>
<ellipse rx="215" ry="62" fill="none" stroke="url(#ring)" stroke-width="16" opacity="0.85" transform="rotate(-18)"/>
<circle r="150" fill="none" stroke="url(#ring)" stroke-width="30"/>
<circle r="118" fill="#000"/>
<path d="M-215 0 A215 62 0 0 0 215 0" fill="none" stroke="url(#ring)" stroke-width="16" transform="rotate(-18)"/>
<text x="0" y="44" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="128" fill="#eaf3ff">S</text>
</g></svg>`;
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 512, height: 512 } });
  const out = process.argv[2];
  for (const [name, size, pad] of [["icon-512.png", 512, 1], ["icon-192.png", 192, 1], ["maskable-512.png", 512, 0.78], ["apple-touch-icon.png", 180, 0.9]]) {
    await p.setViewportSize({ width: size, height: size });
    await p.setContent(`<html><body style="margin:0">${svg(pad).replace('width="512" height="512"', `width="${size}" height="${size}"`)}</body></html>`);
    await p.screenshot({ path: `${out}/${name}`, clip: { x: 0, y: 0, width: size, height: size } });
  }
  await b.close();
})();
