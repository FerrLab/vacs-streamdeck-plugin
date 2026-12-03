// SVG rendering for keys (144x144) and the Stream Deck+ touch strip (200x100 per dial).
// Colours follow the vacs button palette.

export const COLORS = {
    gray: { bg: "#d1d5db", fg: "#111827" },
    green: { bg: "#4b8747", fg: "#000000" },
    yellow: { bg: "#f8ec2c", fg: "#1f1d05" },
    red: { bg: "#ef4444", fg: "#1f0505" },
    salmon: { bg: "#f87171", fg: "#1f0505" },
    sage: { bg: "#9bc997", fg: "#14210f" },
    peach: { bg: "#ffdf9e", fg: "#2b1d00" },
    honey: { bg: "#ffc246", fg: "#2b1d00" },
    blue: { bg: "#1d4ed8", fg: "#ffffff" },
    cornflower: { bg: "#5b95f9", fg: "#0a1530" },
    emerald: { bg: "#05cf9c", fg: "#02261c" },
    offline: { bg: "#3f4451", fg: "#8b93a3" },
    dark: { bg: "#1f2430", fg: "#e5e7eb" },
};

const esc = s =>
    String(s ?? "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;");

export const toDataUri = svg => `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;

const FONT = `font-family="Arial, Helvetica, sans-serif" font-weight="bold"`;

function fitSize(text, base, maxWidth) {
    const len = Math.max(String(text).length, 1);
    return Math.max(12, Math.min(base, Math.floor(maxWidth / (len * 0.68))));
}

// Port of getCallStateColors() from vacs
export function callStateColors(s, blink, defaultColor) {
    const background = defaultColor && COLORS[defaultColor] ? defaultColor : "gray";
    let color;
    if (s.inCall) color = s.prio ? "yellow" : "green";
    else if (s.isCalling) color = blink ? (s.prio ? "yellow" : "green") : background;
    else if (s.beingCalled && s.prio) color = blink ? "yellow" : background;
    else if (s.isRejected && blink) color = "green";
    else if (s.isError && blink) color = "red";
    else if (s.isTarget) color = "sage";
    else if (s.temporarySource) color = "peach";
    else if (s.defaultSource) color = "honey";
    else color = background;

    let highlight;
    if (s.isCalling && s.prio) highlight = blink ? "green" : background;
    else if ((s.beingCalled && !s.isTarget) || s.isRejected || (s.inCall && s.prio)) highlight = "green";
    return { color, highlight };
}

/**
 * Generic key face.
 * @param {object} o
 * @param {string[]} o.lines   up to 4 label lines
 * @param {string} o.color     palette name
 * @param {string} [o.highlight] palette name for a thick inner frame
 * @param {string} [o.fg]      override text colour
 * @param {string} [o.badge]   small text in the top-right corner
 * @param {boolean} [o.dim]    greyed text (own station / disabled)
 */
export function keySvg({ lines = [], color = "gray", highlight, fg, badge, dim = false, footer }) {
    const c = COLORS[color] ?? COLORS.gray;
    const text = dim ? "#6b7280" : (fg ?? c.fg);
    const shown = lines.filter(l => l !== undefined && l !== null && l !== "").slice(0, 4);
    const n = shown.length || 1;
    const lineH = (n >= 4 ? 28 : n === 3 ? 34 : n === 2 ? 40 : 48) - (badge && n >= 3 ? 3 : 0);
    const top = 72 - ((n - 1) * lineH) / 2 + (footer ? -8 : 0) + (badge ? 9 : 0);
    const textEls = shown
        .map((l, i) => {
            const base = (i === 0 ? (n >= 3 ? 34 : 40) : n >= 3 ? 30 : 34) - (badge && n >= 3 ? 3 : 0);
            const size = fitSize(l, base, 128);
            return `<text x="72" y="${top + i * lineH}" ${FONT} font-size="${size}" fill="${text}" text-anchor="middle" dominant-baseline="central">${esc(l)}</text>`;
        })
        .join("");
    const hl = highlight
        ? `<rect x="7" y="7" width="130" height="130" rx="10" fill="none" stroke="${(COLORS[highlight] ?? COLORS.green).bg}" stroke-width="10"/>`
        : "";
    const badgeEl = badge
        ? `<rect x="94" y="6" width="44" height="20" rx="5" fill="#111827" opacity="0.85"/><text x="116" y="16.5" ${FONT} font-size="13" fill="#f9fafb" text-anchor="middle" dominant-baseline="central">${esc(badge)}</text>`
        : "";
    const footerEl = footer
        ? `<text x="72" y="126" ${FONT} font-size="18" fill="${text}" text-anchor="middle" dominant-baseline="central" opacity="0.85">${esc(footer)}</text>`
        : "";
    return `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144">
<rect width="144" height="144" fill="#0b0d12"/>
<rect x="2" y="2" width="140" height="140" rx="14" fill="${c.bg}"/>
<path d="M4 16 Q4 4 16 4 H128 Q140 4 140 16" fill="none" stroke="#ffffff" stroke-opacity="0.35" stroke-width="3"/>
<path d="M140 128 Q140 140 128 140 H16 Q4 140 4 128" fill="none" stroke="#000000" stroke-opacity="0.35" stroke-width="3"/>
${hl}${textEls}${badgeEl}${footerEl}
</svg>`;
}

/**
 * Touch strip panel for one dial (200x100).
 * @param {object} o
 * @param {string} o.title       small header line
 * @param {string} o.main        big text
 * @param {string} [o.sub]       second line
 * @param {string} [o.color]     palette name for the main panel
 * @param {string} [o.highlight] palette name for a frame
 * @param {number} [o.bar]       0..1 progress bar at the bottom
 * @param {string} [o.left]      faint text on the left (previous item)
 * @param {string} [o.right]     faint text on the right (next item)
 * @param {string} [o.corner]    small text top-right
 */
export function stripSvg({ title = "", main = "", sub = "", color = "dark", highlight, bar, left, right, corner, dim }) {
    const c = COLORS[color] ?? COLORS.dark;
    const text = dim ? "#6b7280" : c.fg;
    const mainSize = fitSize(main, 32, 150);
    const subSize = fitSize(sub, 20, 170);
    const hl = highlight
        ? `<rect x="24" y="23" width="152" height="${bar !== undefined ? 56 : 70}" rx="8" fill="none" stroke="${(COLORS[highlight] ?? COLORS.green).bg}" stroke-width="5"/>`
        : "";
    const panelH = bar !== undefined ? 56 : 70;
    const barEl =
        bar !== undefined
            ? `<rect x="22" y="84" width="156" height="10" rx="5" fill="#374151"/><rect x="22" y="84" width="${Math.round(156 * Math.max(0, Math.min(1, bar)))}" height="10" rx="5" fill="#5b95f9"/>`
            : "";
    const arrows =
        (left !== undefined
            ? `<text x="11" y="${23 + panelH / 2}" ${FONT} font-size="18" fill="#9ca3af" text-anchor="middle" dominant-baseline="central">‹</text>`
            : "") +
        (right !== undefined
            ? `<text x="189" y="${23 + panelH / 2}" ${FONT} font-size="18" fill="#9ca3af" text-anchor="middle" dominant-baseline="central">›</text>`
            : "");
    const mainY = sub ? 23 + panelH * 0.36 : 23 + panelH / 2;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 200 100">
<rect width="200" height="100" fill="#0b0d12"/>
<text x="8" y="11" ${FONT} font-size="13" fill="#9ca3af" dominant-baseline="central">${esc(title)}</text>
${corner ? `<text x="192" y="11" ${FONT} font-size="13" fill="#9ca3af" text-anchor="end" dominant-baseline="central">${esc(corner)}</text>` : ""}
<rect x="24" y="23" width="152" height="${panelH}" rx="8" fill="${c.bg}"/>
${hl}
<text x="100" y="${mainY}" ${FONT} font-size="${mainSize}" fill="${text}" text-anchor="middle" dominant-baseline="central">${esc(main)}</text>
${sub ? `<text x="100" y="${23 + panelH * 0.76}" ${FONT} font-size="${subSize}" fill="${text}" text-anchor="middle" dominant-baseline="central" opacity="0.85">${esc(sub)}</text>` : ""}
${arrows}${barEl}
</svg>`;
}

export function offlineKey(name) {
    return keySvg({ lines: [name, "vacs", "offline"], color: "offline" });
}
