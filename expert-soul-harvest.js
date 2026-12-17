// expert-soul-harvest.js
// Complete 5-tier EXPERT Soul Harvest Finisher + Lv.5 360° Possession/Overdrive + Option A Kill Banner

const STORAGE_KEY = "dust2_expert_soul_progress_v1";

export const EXPERT_TIMING = {
    EMERGE_END: 0.40,
    SPLIT_END: 0.65,
    SUCTION_END: 1.15,
    SWALLOW_END: 1.60,
    HOLD_END: 3.32,
    TOTAL: 3.55
};

export const EXPERT_UPGRADE_TARGETS = { 1: 25, 2: 50, 3: 100, 4: 200, 5: null };
export const EXPERT_MAX_KILL_CAP = 9999;
const GHOST_COUNTS = { 1: 4, 2: 5, 3: 5, 4: 6, 5: 6 };

/* ==========================================================================
   1. PURE-CODE BAKED PIXEL ART (5-TIER BADGES & CREEPY GHOSTS)
   ========================================================================== */
const BASE_EXPERT_HALF = [
    ".....KKK",
    "....KVPP",
    "...KVPKK",
    ".KKSPKKT",
    "KSMPKKKT",
    "KSMKKKTC",
    "KSVKKTCW",
    "KSVKKTCW",
    "KSPKKKTC",
    ".KSVPKKT",
    "..KSMVKK",
    "...KSMVK",
    "....KVVS",
    ".....KVS",
    "......KS",
    ".......K"
];

const EXPERT_PALETTE_CHARGED = {
    K: "#090914", V: "#1E1B4B", P: "#4338CA", M: "#64748B",
    S: "#E2E8F0", T: "#14B8A6", C: "#5EEAD4", W: "#F0FDFA",
    U: "#99F6E4", B: "#2DD4BF", X: "#7E22CE", L: "#C084FC",
    E: "#E9D5FF", H: "#FFFFFF"
};

const EXPERT_PALETTE_DIM = {
    ...EXPERT_PALETTE_CHARGED,
    T: "#1A173B", C: "#262152", W: "#332C69", U: "#64748B",
    B: "#2E285E", L: "#581C87", E: "#6B21A8", H: "#3B337A"
};

const BIG_GHOST_GRID = [
    ".....CCCC.....",
    "...CCWWWWCC...",
    "..CWWWHHWWWC..",
    ".CWWWWWWWWWWC.",
    ".CWWKKWWKKWWC.",
    ".CWKKKWWKKKWC.",
    ".CWWKKWWKKWWC.",
    "..CWWWWWWWWC..",
    "..CWWWKKWWWC..",
    "..CWWWKKWWWC..",
    "..CWWWWWWWWC..",
    ".CWWCWWWWCWWC.",
    ".CWC.CWWC.CWC.",
    ".CC..CWWC..CC.",
    ".....C.WC.....",
    "....C..C......",
    ".......C......",
    ".............."
];
const BIG_GHOST_PALETTE = { C: "#5EEAD4", W: "#CCFBF1", H: "#FFFFFF", K: "#090914" };

const MINI_GHOST_GRID = [
    ".CCC.",
    "CWWWC",
    "CKWKC",
    "CWWWC",
    "C.C.C",
    "..C.."
];
const MINI_PALETTES = {
    cyan:      { C: "#5EEAD4", W: "#F0FDFA", K: "#090914" },
    violet:    { C: "#C084FC", W: "#FAF5FF", K: "#130722" },
    hotCyan:   { C: "#99F6E4", W: "#FFFFFF", K: "#0F172A" },
    hotViolet: { C: "#E879F9", W: "#FFFFFF", K: "#1E0938" }
};

let spritesBaked = false;
const bakedBadges = { charged: {}, dim: {} };
const bakedGhosts = {};

function bakeGridToCanvas(grid, palette) {
    const h = grid.length, w = grid[0].length;
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    const gctx = c.getContext("2d");
    gctx.imageSmoothingEnabled = false;
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const col = palette[grid[y][x]];
            if (col) { gctx.fillStyle = col; gctx.fillRect(x, y, 1, 1); }
        }
    }
    return c;
}

function buildTierBadgeCanvas(tier, isDim) {
    const W = 26, H = 24, ox = 5, oy = 5;
    const grid = Array.from({ length: H }, () => Array(W).fill("."));
    const putSym = (x, y, ch) => {
        if (x >= 0 && x < W && y >= 0 && y < H) grid[y][x] = ch;
        const mx = W - 1 - x;
        if (mx >= 0 && mx < W && y >= 0 && y < H) grid[y][mx] = ch;
    };

    for (let y = 0; y < 16; y++) {
        const half = BASE_EXPERT_HALF[y];
        const full = half + half.split("").reverse().join("");
        for (let x = 0; x < 16; x++) {
            let ch = full[x];
            if (ch === ".") continue;
            if (tier >= 2 && ch === "S") ch = "U";
            if (tier >= 5 && ch === "W") ch = "H";
            if (tier >= 5 && ch === "P") ch = "X";
            grid[oy + y][ox + x] = ch;
        }
    }
    if (tier >= 2) {
        putSym(4, 4, "B"); putSym(5, 4, "B"); putSym(4, 5, "B");
        putSym(4, 20, "B"); putSym(5, 20, "B"); putSym(4, 19, "B");
    }
    if (tier >= 3) {
        const wingColor = tier >= 5 ? "L" : "B";
        const wingInner = tier >= 4 ? "X" : "P";
        putSym(1, 8, "K"); putSym(2, 8, "K"); putSym(3, 8, "K"); putSym(4, 8, "K");
        putSym(0, 9, "K"); putSym(1, 9, wingColor); putSym(2, 9, wingColor); putSym(3, 9, wingInner); putSym(4, 9, "V");
        putSym(1, 10, "K"); putSym(2, 10, wingInner); putSym(3, 10, "V"); putSym(4, 10, "V");
        putSym(1, 11, "K"); putSym(2, 11, wingColor); putSym(3, 11, wingInner); putSym(4, 11, "K");
        putSym(2, 12, "K"); putSym(3, 12, "V"); putSym(4, 12, wingInner);
        putSym(2, 13, "K"); putSym(3, 13, wingColor); putSym(4, 13, "V");
        putSym(3, 14, "K"); putSym(4, 14, "K");
        if (tier >= 5) { putSym(0, 8, "C"); putSym(0, 10, "L"); }
    }
    if (tier >= 4) {
        const crownHi = tier >= 5 ? "E" : "L";
        const crownCore = tier >= 5 ? "C" : "X";
        putSym(7, 1, "K"); putSym(8, 2, "K");
        putSym(7, 2, crownHi); putSym(8, 3, "X"); putSym(9, 3, "V");
        putSym(7, 3, "K"); putSym(8, 4, "K"); putSym(9, 4, "X");
        putSym(12, 0, "K");
        putSym(12, 1, crownHi); putSym(11, 1, "K");
        putSym(12, 2, crownCore); putSym(11, 2, "X"); putSym(10, 2, "K");
        putSym(12, 3, "C"); putSym(11, 3, "V"); putSym(10, 3, "K");
        putSym(12, 4, "B"); putSym(11, 4, "P");
    }
    if (tier >= 5) {
        putSym(11, 10, "L"); putSym(11, 14, "L"); putSym(10, 12, "E");
    }

    const pal = isDim ? EXPERT_PALETTE_DIM : EXPERT_PALETTE_CHARGED;
    const c = document.createElement("canvas");
    c.width = W; c.height = H;
    const gctx = c.getContext("2d");
    gctx.imageSmoothingEnabled = false;
    for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
            const col = pal[grid[y][x]];
            if (col) { gctx.fillStyle = col; gctx.fillRect(x, y, 1, 1); }
        }
    }
    return c;
}

function bakeDimmedExpertPng(img, tier) {
    try {
        const w = img.naturalWidth || img.width || 256;
        const h = img.naturalHeight || img.height || 256;
        const c = document.createElement("canvas");
        c.width = w;
        c.height = h;
        const gctx = c.getContext("2d");
        gctx.drawImage(img, 0, 0, w, h);
        // Abyssal twilight tint clipped to badge alpha so it blooms bright on swallow
        gctx.globalCompositeOperation = "source-atop";
        gctx.fillStyle = "rgba(18, 14, 48, 0.62)";
        gctx.fillRect(0, 0, w, h);
        gctx.globalCompositeOperation = "source-over";
        c._isPng = true;
        c._tier = tier;
        return c;
    } catch (_) {
        return null;
    }
}

export function ensureExpertSpritesBaked() {
    if (spritesBaked || typeof document === "undefined") return;
    for (let t = 1; t <= 5; t++) {
        bakedBadges.charged[t] = buildTierBadgeCanvas(t, false);
        bakedBadges.dim[t] = buildTierBadgeCanvas(t, true);

        if (typeof Image !== "undefined") {
            const img = new Image();
            img.onload = () => {
                img._isPng = true;
                img._tier = t;
                bakedBadges.charged[t] = img;
                const dimCopy = bakeDimmedExpertPng(img, t);
                if (dimCopy) bakedBadges.dim[t] = dimCopy;
            };
            img.src = `./badge_expert_${t}.png`;
        }
    }
    bakedGhosts.big = bakeGridToCanvas(BIG_GHOST_GRID, BIG_GHOST_PALETTE);
    bakedGhosts.cyan = bakeGridToCanvas(MINI_GHOST_GRID, MINI_PALETTES.cyan);
    bakedGhosts.violet = bakeGridToCanvas(MINI_GHOST_GRID, MINI_PALETTES.violet);
    bakedGhosts.hotCyan = bakeGridToCanvas(MINI_GHOST_GRID, MINI_PALETTES.hotCyan);
    bakedGhosts.hotViolet = bakeGridToCanvas(MINI_GHOST_GRID, MINI_PALETTES.hotViolet);
    spritesBaked = true;
}
/* ==========================================================================
   2. PROGRESSION PERSISTENCE (25 -> 50 -> 100 -> 200 -> Lv.5 MAX 9999)
   ========================================================================== */
const progress = loadProgress();

function loadProgress() {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) {
            const parsed = JSON.parse(raw);
            return {
                tier: Math.max(1, Math.min(5, Number(parsed.tier) || 1)),
                kills: Math.max(0, Math.min(EXPERT_MAX_KILL_CAP, Number(parsed.kills) || 0))
            };
        }
    } catch (_) {}
    return { tier: 1, kills: 0 };
}

function saveProgress() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(progress)); } catch (_) {}
}

export function getExpertSoulProgress() {
    return {
        tier: progress.tier,
        kills: progress.kills,
        nextTarget: EXPERT_UPGRADE_TARGETS[progress.tier]
    };
}

export function setExpertSoulProgress(tier, kills = 0) {
    progress.tier = Math.max(1, Math.min(5, Number(tier) || 1));
    progress.kills = Math.max(0, Math.min(EXPERT_MAX_KILL_CAP, Number(kills) || 0));
    saveProgress();
    return getExpertSoulProgress();
}

let practicePreviewTier = null;

export function getPracticePreviewTier() {
    return practicePreviewTier || progress.tier;
}

export function cyclePracticePreviewTier() {
    const cur = getPracticePreviewTier();
    practicePreviewTier = (cur % 5) + 1;
    return practicePreviewTier;
}

function recordPlayerExpertKill(expGain = 1) {
    const prevTier = progress.tier;
    const prevKills = progress.kills;
    const prevTarget = EXPERT_UPGRADE_TARGETS[prevTier];
    const gain = prevTarget ? Math.max(1, Math.floor(Number(expGain) || 1)) : 1;

    let nextTier = prevTier;
    let nextKills = prevKills + gain;
    let didLevelUp = false;

    if (prevTarget && nextKills >= prevTarget && prevTier < 5) {
        didLevelUp = true;
        nextTier = prevTier + 1;
        const overflow = Math.max(0, nextKills - prevTarget);
        const nextTarget = EXPERT_UPGRADE_TARGETS[nextTier];
        progress.tier = nextTier;
        progress.kills = nextTarget
            ? Math.min(nextTarget - 1, overflow)
            : Math.min(EXPERT_MAX_KILL_CAP, overflow);
        saveProgress();
        return {
            prevTier,
            nextTier,
            prevKills,
            nextKills: prevTarget, // Display full bar (e.g. 25/25) during this kill's evolution
            targetKills: prevTarget,
            didLevelUp
        };
    }

    nextKills = prevTarget
        ? Math.min(prevTarget, nextKills)
        : Math.min(EXPERT_MAX_KILL_CAP, nextKills);

    progress.tier = nextTier;
    progress.kills = nextKills;
    saveProgress();

    return {
        prevTier,
        nextTier,
        prevKills,
        nextKills,
        targetKills: prevTarget,
        didLevelUp
    };
}

/* ==========================================================================
   3. RUNTIME VFX & BANNER STATE
   ========================================================================== */
const vfx = {
    time: 0,
    shake: 0,
    streams: [],
    possessions: new Map(),
    burstSparks: [],
    immolateEmbers: [],
    banner: null
};

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const lerp = (a, b, t) => a + (b - a) * t;
const easeOutCubic = (t) => 1 - Math.pow(1 - clamp01(t), 3);
const easeOutQuart = (t) => 1 - Math.pow(1 - clamp01(t), 4);
const easeInCubic = (t) => { const c = clamp01(t); return c * c * c; };
const easeInOutCubic = (t) => {
    const c = clamp01(t);
    return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
};
const easeOutBackSoft = (t) => {
    const c = clamp01(t);
    const c1 = 1.15, c3 = c1 + 1;
    return 1 + c3 * Math.pow(c - 1, 3) + c1 * Math.pow(c - 1, 2);
};
function quadBezier(p0, p1, p2, t) {
    const inv = 1 - t;
    return {
        x: inv * inv * p0.x + 2 * inv * t * p1.x + t * t * p2.x,
        y: inv * inv * p0.y + 2 * inv * t * p1.y + t * t * p2.y
    };
}

export function resetRoundSoulHarvestVFX() {
    vfx.shake = 0;
    vfx.streams.length = 0;
    vfx.possessions.clear();
    vfx.burstSparks.length = 0;
    vfx.immolateEmbers.length = 0;
    vfx.banner = null;
}

export function getSoulShakeOffset() {
    if (vfx.shake <= 0.05) return { x: 0, y: 0 };
    return {
        x: (Math.random() - 0.5) * vfx.shake * 2,
        y: (Math.random() - 0.5) * vfx.shake * 2
    };
}

function createOrbitingGhosts(killer) {
    const configs = [
        { planeTilt: -0.44, rx: 36, ry: 17, startAngle: 0.0,             speed: 2.05, color: "cyan"   },
        { planeTilt: -0.44, rx: 36, ry: 17, startAngle: Math.PI,         speed: 2.05, color: "violet" },
        { planeTilt:  0.42, rx: 39, ry: 17, startAngle: Math.PI / 3,     speed: 2.05, color: "violet" },
        { planeTilt:  0.42, rx: 39, ry: 17, startAngle: Math.PI * 4 / 3, speed: 2.05, color: "cyan"   },
        { planeTilt:  0.00, rx: 42, ry: 15, startAngle: Math.PI * 2 / 3, speed: 2.05, color: "cyan"   },
        { planeTilt:  0.00, rx: 42, ry: 15, startAngle: Math.PI * 5 / 3, speed: 2.05, color: "violet" }
    ];
    return configs.map((cfg, idx) => ({
        ...cfg,
        angle: cfg.startAngle,
        disperseDelay: idx * 0.032,
        trail: [],
        x: killer.x, y: killer.y, depth: 0, scale: 1, alpha: 0
    }));
}

function getGhost3DOffset(g, radiusMult) {
    const lx = Math.cos(g.angle) * g.rx * radiusMult;
    const ly = Math.sin(g.angle) * g.ry * radiusMult;
    const ct = Math.cos(g.planeTilt), st = Math.sin(g.planeTilt);
    return { dx: lx * ct - ly * st, dy: lx * st + ly * ct, depth: Math.sin(g.angle) };
}

/**
 * Call inside state.js when a kill occurs with the EXPERT badge.
 * Souls ONLY increment if: isPlayerKill && isUsingExpertBadge && isExpertMode && !isPracticeMode.
 */
export function buildExpertFinisherData(
    attacker,
    victim,
    {
        isPlayerKill = true,
        isUsingExpertBadge = true,
        isExpertMode = false,
        isPracticeMode = false,
        badgeKillExp = 1,
        instantStage2 = false,
        killerName = "YOU",
        botShowcaseTier = 5,
        allowShake = null
    } = {}
) {
    ensureExpertSpritesBaked();

    const canCollectSoul = Boolean(
        isPlayerKill && isUsingExpertBadge && isExpertMode && !isPracticeMode
    );

    let prevTier, nextTier, prevKills, nextKills, targetKills, didLevelUp = false;

    if (canCollectSoul) {
        const rec = recordPlayerExpertKill(badgeKillExp);
        prevTier = rec.prevTier;
        nextTier = rec.nextTier;
        prevKills = rec.prevKills;
        nextKills = rec.nextKills;
        targetKills = rec.targetKills;
        didLevelUp = rec.didLevelUp;
    } else if (isPlayerKill && isUsingExpertBadge) {
        // Non-Expert mode OR Practice mode: play full animations, number does NOT go up
        const cur = getExpertSoulProgress();
        const displayTier = isPracticeMode ? getPracticePreviewTier() : cur.tier;
        prevTier = displayTier;
        nextTier = displayTier;
        prevKills = isPracticeMode ? 0 : cur.kills;
        nextKills = isPracticeMode ? 0 : cur.kills;
        targetKills = EXPERT_UPGRADE_TARGETS[displayTier];
    } else {
        prevTier = botShowcaseTier;
        nextTier = botShowcaseTier;
        prevKills = 0;
        nextKills = 0;
        targetKills = null;
    }

    // Trigger the synced 3.55s Kill Banner for player kills
    if (isPlayerKill && isUsingExpertBadge) {
        vfx.banner = {
            startTime: vfx.time,
            killerName: String(killerName || "YOU"),
            prevTier,
            nextTier,
            prevKills,
            nextKills,
            targetKills,
            didLevelUp,
            canCollectSoul,
            isMutated: Boolean(instantStage2)
        };
    }

    const activeTier = nextTier;
    const forceOverdrive = Boolean(instantStage2) && activeTier === 5;
    const existingPoss = attacker ? vfx.possessions.get(attacker) : null;
    const alreadyPossessed = Boolean(activeTier === 5 && existingPoss && existingPoss.remaining > 0.25);

    const count = GHOST_COUNTS[activeTier] || 4;
    const ghosts = [];
    for (let i = 0; i < count; i++) {
        const spreadAngle = ((i / count) * Math.PI * 2) - Math.PI * 0.5 + (Math.random() - 0.5) * 0.22;
        const popR = 22 + (i % 2) * 8 + Math.random() * 4;
        const isViolet = (activeTier === 5) ? (i % 2 === 1) : (activeTier === 4 && i % 3 === 1);
        ghosts.push({
            popDx: Math.cos(spreadAngle) * popR,
            popDy: Math.sin(spreadAngle) * (popR * 0.72),
            curveSide: (i % 2 === 0 ? 1 : -1) * (14 + (i % 3) * 5),
            delay: i * 0.042,
            color: isViolet ? "violet" : "cyan"
        });
    }

    const splitSparks = [];
    for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2 + Math.random() * 0.3;
        splitSparks.push({
            ang: a,
            dist: 14 + Math.random() * 14,
            size: i % 2 === 0 ? 3 : 2,
            color: (activeTier >= 4 && i % 2 === 1) ? "#C084FC" : "#5EEAD4"
        });
    }

    return {
        expertSoulHarvest: true,
        tier: activeTier,
        killer: attacker,
        ghosts,
        splitSparks,
        streamLaunched: false,
        isMultiKillHarvest: alreadyPossessed,
        forceOverdrive,
        allowShake: allowShake !== null ? Boolean(allowShake) : Boolean(isPlayerKill)
    };
}

function launchSoulInjectionStream(startX, startY, killer, isMultiKill, forceOverdrive = false, allowShake = true) {
    if (!killer) return;
    const hasPendingOrActive = Boolean(
        isMultiKill ||
        forceOverdrive ||
        vfx.possessions.has(killer) ||
        vfx.streams.some(s => s.killer === killer && !s.arrived)
    );
    vfx.streams.push({
        killer,
        p0: { x: startX, y: startY },
        p1: { x: (startX + killer.x) * 0.5, y: Math.min(startY, killer.y) - (hasPendingOrActive ? 88 : 74) },
        p2: { x: killer.x, y: killer.y },
        startTime: vfx.time,
        duration: hasPendingOrActive ? 0.44 : 0.48,
        isMultiKill: hasPendingOrActive,
        forceOverdrive: Boolean(forceOverdrive),
        allowShake: Boolean(allowShake),
        arrived: false,
        trailParticles: []
    });
}

function onSoulStreamArrived(stream) {
    const killer = stream.killer;
    if (!killer) return;

    const incomingAng = Math.atan2(stream.p2.y - stream.p1.y, stream.p2.x - stream.p1.x);
    let existing = vfx.possessions.get(killer);
    const shouldOverdrive = Boolean(stream.forceOverdrive) || Boolean(existing && existing.remaining > 0.15);

    if (!shouldOverdrive) {
        const ghosts = createOrbitingGhosts(killer);
        for (const g of ghosts) g.trail = [{ x: killer.x, y: killer.y, depth: 0 }];
        vfx.possessions.set(killer, {
            killer,
            allowShake: Boolean(stream.allowShake),
            elapsed: 0, remaining: 7.5, mode: "DISPERSE",
            disperseElapsed: 0, disperseDuration: 0.62,
            incomingAngle: incomingAng, impactFlash: 1.0, flamePhase: 0,
            currentImmolate: 0, currentAlpha: 1, currentRingScale: 1, braceProgress: 0,
            ghosts, overdrive: null
        });
        if (stream.allowShake) vfx.shake = Math.max(vfx.shake, 2.2);

        for (let i = 0; i < 12; i++) {
            const a = (i / 12) * Math.PI * 2 + (Math.random() - 0.5) * 0.3;
            const d = 34 + Math.random() * 18;
            vfx.burstSparks.push({
                killer, mode: "DISPERSE_ONLY",
                peakDx: Math.cos(a) * d, peakDy: Math.sin(a) * (d * 0.72),
                x: killer.x, y: killer.y, age: 0, life: 0.55 + Math.random() * 0.18,
                size: i % 3 === 0 ? 3 : 2, color: i % 2 === 0 ? "#5EEAD4" : "#C084FC", alpha: 0.9
            });
        }
    } else {
        if (!existing || existing.remaining <= 0.15) {
            const ghosts = createOrbitingGhosts(killer);
            for (const g of ghosts) g.trail = [{ x: killer.x, y: killer.y, depth: 0 }];
            existing = {
                killer,
                elapsed: 0, remaining: 10.0, mode: "OVERDRIVE",
                disperseElapsed: 0.62, disperseDuration: 0.62,
                incomingAngle: incomingAng, impactFlash: 0.85, flamePhase: 0,
                currentImmolate: 0, currentAlpha: 1, currentRingScale: 1, braceProgress: 0,
                ghosts, overdrive: null
            };
            vfx.possessions.set(killer, existing);
        }
        existing.remaining = Math.max(existing.remaining, 10.0);
        existing.mode = "OVERDRIVE";
        existing.impactFlash = 0.85;
        existing.allowShake = Boolean(existing.allowShake || stream.allowShake);
        existing.overdrive = {
            elapsed: 0, pinchEnd: 0.11, burstEnd: 0.46, pullbackEnd: 0.78,
            immolateFadeStart: 5.22, immolateEnd: 6.47, burstFired: false, incomingAngle: incomingAng
        };
        if (existing.allowShake) vfx.shake = Math.max(vfx.shake, 2.4);

        for (let i = 0; i < 34; i++) {
            const a = (i / 34) * Math.PI * 2 + (Math.random() - 0.5) * 0.22;
            const dist = 76 + Math.random() * 58;
            vfx.burstSparks.push({
                killer, mode: "BURST_PULLBACK",
                peakDx: Math.cos(a) * dist, peakDy: Math.sin(a) * (dist * 0.80),
                swirlSign: (i % 2 === 0 ? 1 : -1) * (12 + Math.random() * 14),
                x: killer.x, y: killer.y, age: 0,
                pinchEnd: 0.11, burstEnd: 0.46, pullbackEnd: 0.78,
                size: i % 3 === 0 ? 4 : (i % 2 === 0 ? 3 : 2),
                color: i % 2 === 0 ? (i % 4 === 0 ? "#F0FDFA" : "#5EEAD4") : (i % 4 === 1 ? "#E9D5FF" : "#C084FC"),
                alpha: 0
            });
        }
    }
}

/* ==========================================================================
   4. PER-FRAME UPDATE
   ========================================================================== */
export function updateExpertSoulHarvest(dt) {
    const effDt = Math.min(0.05, Math.max(0.001, dt || 0.016));
    vfx.time += effDt;
    if (vfx.shake > 0) vfx.shake = Math.max(0, vfx.shake - effDt * 18);

    if (vfx.banner && (vfx.time - vfx.banner.startTime) >= EXPERT_TIMING.TOTAL) {
        vfx.banner = null;
    }

    for (let i = vfx.streams.length - 1; i >= 0; i--) {
        const s = vfx.streams[i];
        if (!s.killer) { vfx.streams.splice(i, 1); continue; }
        s.p2.x = s.killer.x; s.p2.y = s.killer.y;
        s.p1.x = (s.p0.x + s.p2.x) * 0.5;
        s.p1.y = Math.min(s.p0.y, s.p2.y) - (s.isMultiKill ? 88 : 74);

        const rawT = (vfx.time - s.startTime) / s.duration;
        const t = clamp01(rawT);
        const headPos = quadBezier(s.p0, s.p1, s.p2, easeInOutCubic(t));

        if (t < 0.96 && Math.random() < 0.75) {
            s.trailParticles.push({
                x: headPos.x + (Math.random() - 0.5) * 6, y: headPos.y + (Math.random() - 0.5) * 6,
                vx: (Math.random() - 0.5) * 18, vy: (Math.random() - 0.5) * 18 - 8,
                life: 0.28, maxLife: 0.28, size: Math.random() < 0.45 ? 3 : 2,
                color: Math.random() < 0.5 ? "#5EEAD4" : "#C084FC"
            });
        }
        for (let j = s.trailParticles.length - 1; j >= 0; j--) {
            const p = s.trailParticles[j];
            p.life -= effDt; p.x += p.vx * effDt; p.y += p.vy * effDt;
            if (p.life <= 0) s.trailParticles.splice(j, 1);
        }

        if (rawT >= 1.0 && !s.arrived) { s.arrived = true; onSoulStreamArrived(s); }
        if (rawT >= 1.28) vfx.streams.splice(i, 1);
    }

    for (const [killer, poss] of vfx.possessions.entries()) {
        if (!killer || poss.remaining <= 0) { vfx.possessions.delete(killer); continue; }
        poss.elapsed += effDt;
        poss.remaining -= effDt;
        if (poss.impactFlash > 0) poss.impactFlash = Math.max(0, poss.impactFlash - effDt * 2.8);

        let globalRadiusMult = 1.0, ringScaleMult = 1.0, speedMult = 1.0, immolateIntensity = 0.0, braceProgress = 0.0;

        const incoming = vfx.streams.find(st => st.killer === killer && !st.arrived);
        if (incoming) {
            const st = clamp01((vfx.time - incoming.startTime) / incoming.duration);
            if (st > 0.45) {
                braceProgress = easeInCubic((st - 0.45) / 0.55);
                globalRadiusMult = lerp(1.0, 0.34, braceProgress);
                ringScaleMult = lerp(1.0, 0.38, braceProgress);
                speedMult = lerp(1.0, 2.35, braceProgress);
            }
        }

        if (poss.mode === "DISPERSE") {
            poss.disperseElapsed += effDt;
            if (poss.disperseElapsed >= poss.disperseDuration) poss.mode = "ORBIT";
        } else if (poss.mode === "OVERDRIVE" && poss.overdrive) {
            const ov = poss.overdrive;
            ov.elapsed += effDt;
            if (ov.elapsed < ov.pinchEnd) {
                const p = ov.elapsed / ov.pinchEnd, ep = easeInCubic(p);
                globalRadiusMult = lerp(0.34, 0.15, ep);
                ringScaleMult = lerp(0.38, 0.18, ep);
                speedMult = lerp(2.35, 3.2, ep);
                poss.impactFlash = Math.max(poss.impactFlash, 0.55 + p * 0.45);
            } else if (ov.elapsed < ov.burstEnd) {
                if (!ov.burstFired) { ov.burstFired = true; poss.impactFlash = 1.35; if (poss.allowShake) vfx.shake = Math.max(vfx.shake, 7.2); }
                const p = (ov.elapsed - ov.pinchEnd) / (ov.burstEnd - ov.pinchEnd);
                globalRadiusMult = lerp(0.15, 2.75, easeOutQuart(p));
                ringScaleMult = lerp(0.18, 1.85, easeOutQuart(p));
                speedMult = lerp(3.4, 2.5, easeOutCubic(p));
            } else if (ov.elapsed < ov.pullbackEnd) {
                const p = (ov.elapsed - ov.burstEnd) / (ov.pullbackEnd - ov.burstEnd);
                globalRadiusMult = lerp(2.75, 0.56, easeInOutCubic(p));
                ringScaleMult = lerp(1.85, 1.0, easeInOutCubic(p));
                speedMult = lerp(2.5, 1.3, p);
                if (p > 0.85) poss.impactFlash = Math.max(poss.impactFlash, ((p - 0.85) / 0.15) * 0.9);
            } else if (ov.elapsed < ov.immolateEnd) {
                const burnAge = ov.elapsed - ov.pullbackEnd;
                const rampIn = easeOutBackSoft(clamp01(burnAge / 0.28));
                const coolDown = ov.elapsed > ov.immolateFadeStart
                    ? clamp01((ov.elapsed - ov.immolateFadeStart) / (ov.immolateEnd - ov.immolateFadeStart)) : 0;
                const activeHeat = easeOutCubic(clamp01(burnAge / 0.18)) * (1 - easeInOutCubic(coolDown));
                globalRadiusMult = lerp(0.56, 1.14, rampIn) - 0.14 * easeInOutCubic(coolDown);
                ringScaleMult = 1.0;
                speedMult = lerp(1.0, 1.78, activeHeat);
                immolateIntensity = activeHeat;
                if (activeHeat > 0.25 && Math.random() < 0.65) {
                    vfx.immolateEmbers.push({
                        killer, ang: Math.random() * Math.PI * 2, r: 14 + Math.random() * 14,
                        yOff: 8 - Math.random() * 16, vy: -(34 + Math.random() * 34),
                        vAng: (Math.random() < 0.5 ? 1 : -1) * (2.6 + Math.random() * 1.8),
                        life: 0.55 + Math.random() * 0.35, maxLife: 0.9,
                        size: Math.random() < 0.45 ? 3 : 2, color: Math.random() < 0.5 ? "#5EEAD4" : "#C084FC"
                    });
                }
            } else {
                poss.mode = "ORBIT"; poss.overdrive = null;
            }
        }

        const exitT = poss.remaining < 0.60 ? clamp01(1 - poss.remaining / 0.60) : 0;
        const exitAlpha = 1 - easeInCubic(exitT);
        const exitSpread = 1 + 0.42 * easeOutCubic(exitT);

        poss.flamePhase = (poss.flamePhase || 0) + (1.2 + immolateIntensity * 1.4) * effDt;
        poss.currentImmolate = immolateIntensity;
        poss.currentAlpha = exitAlpha;
        poss.currentRingScale = ringScaleMult;
        poss.braceProgress = braceProgress;

        for (let i = 0; i < poss.ghosts.length; i++) {
            const g = poss.ghosts[i];
            g.angle += g.speed * speedMult * effDt;
            let localRadiusMult = globalRadiusMult * exitSpread, localScale = 1.0, localAlpha = exitAlpha, flowBiasX = 0, flowBiasY = 0;
            if (poss.mode === "DISPERSE") {
                const rawU = clamp01((poss.disperseElapsed - g.disperseDelay) / (poss.disperseDuration - 0.16));
                localRadiusMult = Math.max(0.01, easeOutCubic(rawU)) * exitSpread;
                localScale = lerp(0.38, 1.0, easeOutCubic(rawU));
                localAlpha = clamp01(rawU * 2.6) * exitAlpha;
                const carry = Math.sin(rawU * Math.PI) * (1 - rawU) * 5;
                flowBiasX = Math.cos(poss.incomingAngle) * carry;
                flowBiasY = Math.sin(poss.incomingAngle) * carry;
            }
            const off = getGhost3DOffset(g, localRadiusMult);
            g.x = killer.x + off.dx + flowBiasX;
            g.y = killer.y + off.dy + flowBiasY;
            g.depth = off.depth;
            g.scale = localScale * (0.82 + 0.30 * ((off.depth + 1) * 0.5));
            g.alpha = localAlpha;

            g.trail.push({ x: g.x, y: g.y, depth: g.depth });
            const isBurstOrPull = poss.mode === "OVERDRIVE" && poss.overdrive && poss.overdrive.elapsed < poss.overdrive.pullbackEnd;
            const maxTrail = isBurstOrPull ? 18 : Math.round(lerp(13, 18, immolateIntensity));
            if (g.trail.length > maxTrail) { g.trail.shift(); if (g.trail.length > maxTrail) g.trail.shift(); }
        }
    }

    for (let i = vfx.burstSparks.length - 1; i >= 0; i--) {
        const sp = vfx.burstSparks[i];
        if (!sp.killer) { vfx.burstSparks.splice(i, 1); continue; }
        sp.age += effDt;
        const kx = sp.killer.x, ky = sp.killer.y, px = kx + sp.peakDx, py = ky + sp.peakDy;
        if (sp.mode === "DISPERSE_ONLY") {
            const t = clamp01(sp.age / sp.life), e = easeOutCubic(t);
            sp.x = lerp(kx, px, e); sp.y = lerp(ky, py, e); sp.alpha = (1 - t) * 0.9;
            if (sp.age >= sp.life) vfx.burstSparks.splice(i, 1);
        } else {
            const pEnd = sp.pinchEnd || 0;
            if (sp.age < pEnd) { sp.x = kx; sp.y = ky; sp.alpha = 0; }
            else if (sp.age < sp.burstEnd) {
                const t = easeOutQuart((sp.age - pEnd) / Math.max(0.01, sp.burstEnd - pEnd));
                sp.x = lerp(kx, px, t); sp.y = lerp(ky, py, t); sp.alpha = 1.0;
            } else if (sp.age < sp.pullbackEnd) {
                const t = easeInOutCubic((sp.age - sp.burstEnd) / (sp.pullbackEnd - sp.burstEnd));
                const ang = Math.atan2(ky - py, kx - px) + Math.PI * 0.5;
                const curve = Math.sin(t * Math.PI) * sp.swirlSign;
                sp.x = lerp(px, kx, t) + Math.cos(ang) * curve;
                sp.y = lerp(py, ky, t) + Math.sin(ang) * curve;
                sp.alpha = 1.0 - t * 0.25;
            } else vfx.burstSparks.splice(i, 1);
        }
    }

    for (let i = vfx.immolateEmbers.length - 1; i >= 0; i--) {
        const em = vfx.immolateEmbers[i];
        if (!em.killer) { vfx.immolateEmbers.splice(i, 1); continue; }
        em.life -= effDt; em.ang += em.vAng * effDt; em.yOff += em.vy * effDt;
        em.r = Math.max(4, em.r - effDt * 6);
        if (em.life <= 0) vfx.immolateEmbers.splice(i, 1);
    }

    if (vfx.burstSparks.length > 60) vfx.burstSparks.splice(0, vfx.burstSparks.length - 60);
    if (vfx.immolateEmbers.length > 40) vfx.immolateEmbers.splice(0, vfx.immolateEmbers.length - 40);
}

/* ==========================================================================
   5. RENDER: 360° POSSESSION, CORPSE HARVEST FINISHER & RETURN STREAMS
   ========================================================================== */
function drawTiltedRingHalf(ctx, cx, cy, rx, ry, tilt, isFront, colorA, colorB, alpha, lineWidth) {
    if (alpha <= 0.01) return;
    ctx.save();
    ctx.translate(cx, cy); ctx.rotate(tilt);
    const grad = ctx.createLinearGradient(-rx, 0, rx, 0);
    grad.addColorStop(0.0, colorA); grad.addColorStop(0.5, colorB); grad.addColorStop(1.0, colorA);
    ctx.globalAlpha = alpha; ctx.strokeStyle = grad; ctx.lineWidth = lineWidth;
    ctx.beginPath(); ctx.ellipse(0, 0, rx, ry, 0, isFront ? 0 : Math.PI, isFront ? Math.PI : Math.PI * 2); ctx.stroke();
    ctx.restore();
}

function draw360SoulFlames(ctx, cx, cy, isFront, alpha, immolateIntensity, radiusScale, flamePhase) {
    if (alpha <= 0.02) return;
    const baseR = (22 + immolateIntensity * 4) * radiusScale;
    const drawRing = (count, phaseOffset, ringAlphaMult, heightMult) => {
        if (ringAlphaMult <= 0.01) return;
        for (let i = 0; i < count; i++) {
            const ang = (i / count) * Math.PI * 2 + flamePhase + phaseOffset;
            const depth = Math.sin(ang);
            if (isFront ? depth < 0 : depth >= 0) continue;
            const fx = cx + Math.cos(ang) * baseR, fy = cy + Math.sin(ang) * (baseR * 0.56) + 5;
            const flicker = 0.65 + 0.35 * Math.sin(vfx.time * (16 + (i % 4) * 3) + i * 2.1 + phaseOffset);
            const flameH = (8 + immolateIntensity * 16) * flicker * heightMult;
            const fw = Math.round(3 + immolateIntensity), isCyan = i % 2 === 0;
            const depthAlpha = (isFront ? 0.92 : 0.72) * alpha * (0.42 + immolateIntensity * 0.58) * ringAlphaMult;
            ctx.globalAlpha = clamp01(depthAlpha);
            const bx = Math.round(fx - fw * 0.5), by = Math.round(fy);
            ctx.fillStyle = isCyan ? "#14B8A6" : "#9333EA";
            ctx.fillRect(bx - 1, Math.round(by - flameH * 0.45), fw + 2, Math.max(3, Math.round(flameH * 0.55)));
            ctx.fillStyle = isCyan ? "#5EEAD4" : "#C084FC";
            ctx.fillRect(bx, Math.round(by - flameH * 0.80), fw, Math.max(3, Math.round(flameH * 0.65)));
            ctx.fillStyle = isCyan ? "#F0FDFA" : "#FAF5FF";
            ctx.fillRect(Math.round(fx - 1), Math.round(by - flameH * 0.50), 2, Math.max(2, Math.round(flameH * 0.38)));
            if (immolateIntensity > 0.15 && flicker > 0.80) {
                ctx.globalAlpha = clamp01(depthAlpha * ((immolateIntensity - 0.15) / 0.85));
                ctx.fillRect(Math.round(fx - 1), Math.round(by - flameH - 3), 2, 2);
            }
        }
    };
    ctx.save();
    drawRing(10, 0, 1.0, 1.0);
    if (immolateIntensity > 0.02) drawRing(6, 0.31, immolateIntensity, 0.75 + 0.25 * immolateIntensity);
    ctx.restore();
}

export function renderSoulPossessionLayer(ctx, entity, isFront, visAlpha = 1.0) {
    const poss = vfx.possessions.get(entity);
    if (!poss || !entity || visAlpha <= 0.01) return;
    ensureExpertSpritesBaked();

    const k = entity, alpha = (poss.currentAlpha ?? 1.0) * visAlpha, immolate = poss.currentImmolate ?? 0.0;
    const auraReveal = poss.mode === "DISPERSE" ? easeOutCubic(clamp01(poss.disperseElapsed / 0.45)) : 1.0;
    const auraScale = lerp(0.28, 1.0, auraReveal) * (1 + immolate * 0.14) * (poss.currentRingScale ?? 1.0);
    const auraAlpha = alpha * auraReveal;

    if (!isFront && auraAlpha > 0.02) {
        const gR = 36 * auraScale * (1 + 0.06 * Math.sin(vfx.time * 4.5));
        const grad = ctx.createRadialGradient(k.x, k.y + 4, 4, k.x, k.y + 4, gR);
        grad.addColorStop(0.0, `rgba(19, 7, 34, ${(0.55 * auraAlpha).toFixed(3)})`);
        grad.addColorStop(0.55, `rgba(88, 28, 135, ${(0.28 * auraAlpha + immolate * 0.20).toFixed(3)})`);
        grad.addColorStop(0.82, `rgba(20, 184, 166, ${(0.18 * auraAlpha + immolate * 0.14).toFixed(3)})`);
        grad.addColorStop(1.0, "rgba(15, 23, 42, 0)");
        ctx.fillStyle = grad;
        ctx.beginPath(); ctx.arc(k.x, k.y + 4, gR, 0, Math.PI * 2); ctx.fill();
    }

    // Dragon Ball-style Circular White Ki Flame + Subtle Backward Fire Tail (behind body so character stays clear)
    if (!isFront && immolate > 0.02) {
        const ki = easeOutCubic(immolate);
        const kiAlpha = ki * alpha;
        const backAng = (Number.isFinite(k.angle) ? k.angle : 0) + Math.PI;

        ctx.save();
        ctx.translate(k.x, k.y);
        ctx.rotate(backAng); // +X now points directly behind the character

        // 1. Circular white-hot Ki halo behind the body
        const haloR = 26 + ki * 12;
        const bodyGlow = ctx.createRadialGradient(2, 0, 10, 4, 0, haloR);
        bodyGlow.addColorStop(0.0, `rgba(255, 255, 255, ${(0.62 * kiAlpha).toFixed(3)})`);
        bodyGlow.addColorStop(0.55, `rgba(224, 252, 255, ${(0.34 * kiAlpha).toFixed(3)})`);
        bodyGlow.addColorStop(1.0, "rgba(255, 255, 255, 0)");
        ctx.fillStyle = bodyGlow;
        ctx.beginPath();
        ctx.arc(3, 0, haloR, 0, Math.PI * 2);
        ctx.fill();

        // 2. Subtle backward fire tail streaming opposite the aim direction (+X)
        ctx.shadowColor = "rgba(224, 252, 255, 0.9)";
        /* shadowBlur disabled for FPS */
        for (let tIdx = 0; tIdx < 3; tIdx++) {
            const lat = (tIdx - 1) * 7.5;
            const sway = Math.sin(vfx.time * (18 + tIdx * 3) + tIdx * 2.1) * (2.5 + ki * 2.0);
            const roar = 0.72 + 0.28 * Math.sin(vfx.time * 24 + tIdx * 1.7);
            const tailLen = (tIdx === 1 ? 34 : 26) * (0.45 + ki * 0.65) * roar;
            const halfW = (tIdx === 1 ? 9.5 : 6.2) * (0.65 + ki * 0.35);

            // Outer pale-cyan/white tail
            ctx.fillStyle = `rgba(224, 252, 255, ${(0.45 * kiAlpha * roar).toFixed(3)})`;
            ctx.beginPath();
            ctx.moveTo(10, lat - halfW);
            ctx.quadraticCurveTo(10 + tailLen * 0.55, lat - halfW * 0.45 + sway * 0.5, 10 + tailLen, lat + sway);
            ctx.quadraticCurveTo(10 + tailLen * 0.55, lat + halfW * 0.45 + sway * 0.5, 10, lat + halfW);
            ctx.closePath();
            ctx.fill();

            // Bright white inner core tail
            ctx.fillStyle = `rgba(255, 255, 255, ${(0.78 * kiAlpha * roar).toFixed(3)})`;
            ctx.beginPath();
            ctx.moveTo(12, lat - halfW * 0.52);
            ctx.quadraticCurveTo(12 + tailLen * 0.45, lat + sway * 0.35, 12 + tailLen * 0.76, lat + sway * 0.75);
            ctx.quadraticCurveTo(12 + tailLen * 0.45, lat + sway * 0.35, 12, lat + halfW * 0.52);
            ctx.closePath();
            ctx.fill();
        }

        // 3. Circular 360° roaring white Ki flame ring around the body (slightly longer toward the back)
        const tongueCount = 12;
        for (let f = 0; f < tongueCount; f++) {
            const ang = (f / tongueCount) * Math.PI * 2;
            const backBias = Math.max(0, Math.cos(ang)); // 1.0 behind, 0.0 in front
            const roar = 0.60 + 0.40 * Math.sin(vfx.time * (20 + (f % 3) * 4) + f * 1.9);
            const rInner = 16.5;
            const flameLen = (8 + ki * 12 + backBias * (7 + ki * 7)) * roar;
            const spread = 0.24;
            const tipAng = ang + Math.sin(vfx.time * 16 + f * 2.3) * 0.07;

            // Outer flame tongue
            ctx.fillStyle = `rgba(224, 252, 255, ${(0.52 * kiAlpha * roar).toFixed(3)})`;
            ctx.beginPath();
            ctx.moveTo(Math.cos(ang - spread) * rInner, Math.sin(ang - spread) * rInner);
            ctx.lineTo(Math.cos(tipAng) * (rInner + flameLen), Math.sin(tipAng) * (rInner + flameLen));
            ctx.lineTo(Math.cos(ang + spread) * rInner, Math.sin(ang + spread) * rInner);
            ctx.closePath();
            ctx.fill();

            // Pure white inner tongue
            ctx.fillStyle = `rgba(255, 255, 255, ${(0.82 * kiAlpha * roar).toFixed(3)})`;
            ctx.beginPath();
            ctx.moveTo(Math.cos(ang - spread * 0.55) * rInner, Math.sin(ang - spread * 0.55) * rInner);
            ctx.lineTo(Math.cos(tipAng) * (rInner + flameLen * 0.72), Math.sin(tipAng) * (rInner + flameLen * 0.72));
            ctx.lineTo(Math.cos(ang + spread * 0.55) * rInner, Math.sin(ang + spread * 0.55) * rInner);
            ctx.closePath();
            ctx.fill();
        }

        // 4. Subtle backward-streaming Ki speed lines
        /* shadowBlur disabled for FPS */
        ctx.lineCap = "round";
        for (let s = 0; s < 5; s++) {
            const cycle = ((vfx.time * (2.5 + (s % 3) * 0.5) + s * 0.37) % 1.0);
            const sx = 6 + cycle * (30 + ki * 14);
            const sy = Math.sin(s * 2.7) * 14;
            const sLen = 5 + ki * 6;
            const sAlpha = Math.sin(cycle * Math.PI) * 0.75 * kiAlpha;
            ctx.strokeStyle = `rgba(255, 255, 255, ${sAlpha.toFixed(3)})`;
            ctx.lineWidth = s % 2 === 0 ? 1.6 : 1.1;
            ctx.beginPath();
            ctx.moveTo(sx, sy);
            ctx.lineTo(sx + sLen, sy);
            ctx.stroke();
        }

        ctx.restore();
    }

    const ringAlpha = auraAlpha * (0.58 + immolate * 0.32);
    drawTiltedRingHalf(ctx, k.x, k.y, 35 * auraScale, 15 * auraScale, -0.44, isFront, "#5EEAD4", "#C084FC", ringAlpha, 1.6 + immolate * 0.8);
    drawTiltedRingHalf(ctx, k.x, k.y, 38 * auraScale, 16 * auraScale,  0.42, isFront, "#C084FC", "#5EEAD4", ringAlpha * 0.9, 1.4 + immolate * 0.8);
    draw360SoulFlames(ctx, k.x, k.y, isFront, auraAlpha, immolate, auraScale, poss.flamePhase || 0);

    for (let i = 0; i < poss.ghosts.length; i++) {
        const g = poss.ghosts[i];
        if (g.alpha <= 0.02) continue;
        const isCyan = g.color === "cyan";

        if (g.trail.length >= 2) {
            ctx.save(); ctx.lineCap = "round";
            for (let tIdx = 1; tIdx < g.trail.length; tIdx++) {
                const prev = g.trail[tIdx - 1], cur = g.trail[tIdx];
                if ((cur.depth >= 0) !== isFront) continue;
                const frac = tIdx / (g.trail.length - 1);
                ctx.globalAlpha = frac * frac * (0.72 + immolate * 0.25) * g.alpha * visAlpha;
                ctx.strokeStyle = frac > 0.45 ? (isCyan ? "#5EEAD4" : "#C084FC") : (isCyan ? "#1D4ED8" : "#6B21A8");
                ctx.lineWidth = (1.0 + frac * 2.2) * (1 + immolate * 0.35);
                ctx.beginPath(); ctx.moveTo(prev.x, prev.y); ctx.lineTo(cur.x, cur.y); ctx.stroke();
                if (tIdx % 3 === 0) {
                    ctx.fillStyle = isCyan ? "#F0FDFA" : "#FAF5FF";
                    ctx.fillRect(Math.round(cur.x - 1), Math.round(cur.y - 1), 2, 2);
                }
            }
            ctx.restore();
        }

        if (poss.mode === "DISPERSE" && isFront) {
            const rawU = clamp01((poss.disperseElapsed - g.disperseDelay) / (poss.disperseDuration - 0.16));
            if (rawU > 0 && rawU < 0.92) {
                const filAlpha = Math.sin((rawU / 0.92) * Math.PI) * 0.95 * alpha;
                const grad = ctx.createLinearGradient(k.x, k.y, g.x, g.y);
                if (isCyan) { grad.addColorStop(0.0, "#0D9488"); grad.addColorStop(0.55, "#2DD4BF"); grad.addColorStop(1.0, "#99F6E4"); }
                else { grad.addColorStop(0.0, "#7E22CE"); grad.addColorStop(0.55, "#A855F7"); grad.addColorStop(1.0, "#E9D5FF"); }
                ctx.save(); ctx.globalAlpha = filAlpha; ctx.lineCap = "round";
                ctx.shadowColor = isCyan ? "#14B8A6" : "#9333EA"; /* shadowBlur disabled for FPS */
                ctx.beginPath(); ctx.moveTo(k.x, k.y); ctx.lineTo(g.x, g.y); ctx.stroke();
                ctx.restore();
            }
        }

        if ((g.depth >= 0) === isFront) {
            const dw = Math.round(5 * 2.1 * g.scale), dh = Math.round(6 * 2.1 * g.scale);
            const dx = Math.round(g.x - dw * 0.5), dy = Math.round(g.y - dh * 0.5);
            ctx.save(); ctx.imageSmoothingEnabled = false;
            ctx.shadowColor = isCyan ? "rgba(94, 234, 212, 0.85)" : "rgba(192, 132, 252, 0.85)";
            /* shadowBlur disabled for FPS */
            ctx.globalAlpha = g.alpha * visAlpha;
          ctx.drawImage(isCyan ? bakedGhosts.cyan : bakedGhosts.violet, dx, dy, dw, dh);
          if (immolate > 0.02) {
              ctx.globalAlpha = g.alpha * immolate * visAlpha;
                ctx.drawImage(isCyan ? bakedGhosts.hotCyan : bakedGhosts.hotViolet, dx, dy, dw, dh);
            }
            ctx.restore();
        }
    }

    for (let i = 0; i < vfx.immolateEmbers.length; i++) {
        const em = vfx.immolateEmbers[i];
        if (em.killer !== entity) continue;
        const d = Math.sin(em.ang);
        if (isFront ? d < 0 : d >= 0) continue;
        ctx.save(); ctx.globalAlpha = clamp01(em.life / em.maxLife) * visAlpha; ctx.fillStyle = em.color;
        ctx.fillRect(Math.round(k.x + Math.cos(em.ang) * em.r - em.size * 0.5), Math.round(k.y + em.yOff + d * 6 - em.size * 0.5), em.size, em.size);
        ctx.restore();
    }

    if (isFront) {
        // 1. Subtle simmering rim aura around torso
        if (immolate > 0.02 || poss.impactFlash > 0.05) {
            const heat = Math.max(immolate, (poss.impactFlash || 0) * 0.85);
            const flickerPulse = 0.85 + 0.15 * Math.sin(vfx.time * 20);
            const rimAlpha = Math.min(0.85, heat * 0.72 * flickerPulse) * alpha;
            const pulseCol = Math.sin(vfx.time * 18) >= 0
                ? `rgba(94, 234, 212, ${(rimAlpha * 0.75).toFixed(3)})`
                : `rgba(192, 132, 252, ${(rimAlpha * 0.75).toFixed(3)})`;

            ctx.save();
            ctx.shadowColor = pulseCol;
            /* shadowBlur disabled for FPS */
            ctx.strokeStyle = `rgba(240, 253, 250, ${rimAlpha.toFixed(3)})`;
            ctx.lineWidth = 1.3 * flickerPulse;

            const segs = 24;
            ctx.beginPath();
            for (let s = 0; s <= segs; s++) {
                const ang = (s / segs) * Math.PI * 2;
                const wave = Math.sin(ang * 5 - vfx.time * 14) * 0.8 + Math.sin(ang * 9 + vfx.time * 22) * 0.4;
                const r = 18.2 + wave * (0.4 + heat * 0.4);
                const px = k.x + Math.cos(ang) * r;
                const py = k.y + Math.sin(ang) * r;
                if (s === 0) ctx.moveTo(px, py);
                else ctx.lineTo(px, py);
            }
            ctx.closePath();
            ctx.stroke();
            ctx.restore();
        }

        // 2. Light translucent front edge-shimmer so character stays fully readable inside the Ki flame
        if (immolate > 0.02) {
            const kiAlpha = easeOutCubic(immolate) * alpha * 0.24;
            ctx.save();
            const sheen = ctx.createRadialGradient(k.x, k.y, 10, k.x, k.y, 20);
            sheen.addColorStop(0.0, "rgba(255, 255, 255, 0)");
            sheen.addColorStop(0.75, `rgba(224, 252, 255, ${(kiAlpha * 0.8).toFixed(3)})`);
            sheen.addColorStop(1.0, `rgba(255, 255, 255, ${kiAlpha.toFixed(3)})`);
            ctx.fillStyle = sheen;
            ctx.beginPath();
            ctx.arc(k.x, k.y, 20, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
        }

        const brace = poss.braceProgress || 0;
        if (brace > 0.02) {
            const rIn = lerp(52, 11, brace), ba = Math.min(0.95, brace * 1.15);
            ctx.save();
            ctx.strokeStyle = `rgba(192, 132, 252, ${ba.toFixed(3)})`;
            ctx.lineWidth = 1.6 + brace * 1.4; ctx.setLineDash([6, 4]);
            ctx.beginPath(); ctx.ellipse(k.x, k.y, rIn, rIn * 0.74, 0, 0, Math.PI * 2); ctx.stroke();
            ctx.setLineDash([]);
            for (let r = 0; r < 6; r++) {
                const ang = (r / 6) * Math.PI * 2 + vfx.time * 4.5;
                const rOut = lerp(48, 16, brace), rInn = Math.max(4, rOut - 12);
                ctx.strokeStyle = r % 2 === 0 ? `rgba(94, 234, 212, ${(ba * 0.85).toFixed(3)})` : `rgba(192, 132, 252, ${(ba * 0.85).toFixed(3)})`;
                ctx.lineWidth = 1.6;
                ctx.beginPath();
                ctx.moveTo(k.x + Math.cos(ang) * rOut, k.y + Math.sin(ang) * rOut * 0.74);
                ctx.lineTo(k.x + Math.cos(ang) * rInn, k.y + Math.sin(ang) * rInn * 0.74);
                ctx.stroke();
            }
            ctx.restore();
        }

        if (poss.impactFlash > 0.02) {
            const fc = clamp01(poss.impactFlash), fr = 12 + (1 - fc) * 44 + Math.max(0, poss.impactFlash - 1) * 32;
            const grad = ctx.createRadialGradient(k.x, k.y, 2, k.x, k.y, fr);
            grad.addColorStop(0.0, `rgba(255, 255, 255, ${(fc * 0.96).toFixed(3)})`);
            grad.addColorStop(0.42, `rgba(94, 234, 212, ${(fc * 0.72).toFixed(3)})`);
            grad.addColorStop(0.78, `rgba(192, 132, 252, ${(fc * 0.50).toFixed(3)})`);
            grad.addColorStop(1.0, "rgba(192, 132, 252, 0)");
            ctx.fillStyle = grad; ctx.beginPath(); ctx.arc(k.x, k.y, fr, 0, Math.PI * 2); ctx.fill();
        }

        if (poss.mode === "OVERDRIVE" && poss.overdrive) {
            const ov = poss.overdrive;
            if (ov.elapsed < ov.pinchEnd) {
                const p = ov.elapsed / ov.pinchEnd;
                ctx.save();
                ctx.strokeStyle = `rgba(240, 253, 250, ${(0.85 + p * 0.15).toFixed(3)})`;
                ctx.lineWidth = 2.4 + p * 1.4;
                ctx.beginPath(); ctx.arc(k.x, k.y, lerp(22, 4, easeInCubic(p)), 0, Math.PI * 2); ctx.stroke();
                ctx.fillStyle = `rgba(255, 255, 255, ${(0.55 + p * 0.45).toFixed(3)})`;
                ctx.beginPath(); ctx.arc(k.x, k.y, 5 + p * 6, 0, Math.PI * 2); ctx.fill();
                ctx.restore();
            } else if (ov.elapsed < ov.burstEnd) {
                const p = (ov.elapsed - ov.pinchEnd) / (ov.burstEnd - ov.pinchEnd);
                const rOuter = 12 + easeOutQuart(p) * 98, rMid = 10 + easeOutCubic(p) * 72, rInner = 8 + easeOutCubic(p) * 46;
                const a = (1 - p) * 0.98, segs = 28;
                ctx.save();
                ctx.shadowColor = "#5EEAD4"; /* shadowBlur disabled for FPS */
                ctx.strokeStyle = `rgba(94, 234, 212, ${a.toFixed(3)})`; ctx.lineWidth = 3.2 * (1 - p * 0.45);
                ctx.beginPath();
                for (let s = 0; s <= segs; s++) {
                    const ang = (s / segs) * Math.PI * 2 + ov.elapsed * 3.5, jag = s % 2 === 0 ? 1.12 : 0.88;
                    const px = k.x + Math.cos(ang) * rOuter * jag, py = k.y + Math.sin(ang) * rOuter * 0.78 * jag;
                    if (s === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
                }
                ctx.closePath(); ctx.stroke();

                ctx.shadowColor = "#C084FC";
                ctx.strokeStyle = `rgba(192, 132, 252, ${(a * 0.92).toFixed(3)})`; ctx.lineWidth = 2.4 * (1 - p * 0.4);
                ctx.beginPath();
                for (let s = 0; s <= segs; s++) {
                    const ang = (s / segs) * Math.PI * 2 - ov.elapsed * 2.8, jag = s % 2 === 0 ? 1.09 : 0.91;
                    const px = k.x + Math.cos(ang) * rMid * jag, py = k.y + Math.sin(ang) * rMid * 0.78 * jag;
                    if (s === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
                }
                ctx.closePath(); ctx.stroke();

                ctx.shadowBlur = 0;
                ctx.strokeStyle = `rgba(240, 253, 250, ${(Math.max(0, 1 - p * 1.35) * 0.95).toFixed(3)})`; ctx.lineWidth = 2.0;
                ctx.beginPath(); ctx.ellipse(k.x, k.y, rInner, rInner * 0.78, 0, 0, Math.PI * 2); ctx.stroke();

                if (p < 0.75) {
                    const rayAlpha = (1 - p / 0.75) * 0.95, rayTip = 16 + easeOutQuart(p / 0.75) * 92;
                    const rayTail = Math.max(8, rayTip - 34 * (1 - p * 0.6));
                    ctx.lineCap = "round";
                    for (let r = 0; r < 8; r++) {
                        const ang = (r / 8) * Math.PI * 2 + 0.22;
                        ctx.strokeStyle = r % 2 === 0 ? `rgba(94, 234, 212, ${rayAlpha.toFixed(3)})` : `rgba(192, 132, 252, ${rayAlpha.toFixed(3)})`;
                        ctx.lineWidth = (r % 2 === 0 ? 2.6 : 2.2) * (1 - p * 0.5);
                        ctx.beginPath();
                        ctx.moveTo(k.x + Math.cos(ang) * rayTail, k.y + Math.sin(ang) * rayTail * 0.78);
                        ctx.lineTo(k.x + Math.cos(ang) * rayTip,  k.y + Math.sin(ang) * rayTip * 0.78);
                        ctx.stroke();
                    }
                }
                ctx.restore();
            } else if (ov.elapsed < ov.pullbackEnd) {
                const p = (ov.elapsed - ov.burstEnd) / (ov.pullbackEnd - ov.burstEnd);
                const rPull = lerp(84, 10, easeInOutCubic(p));
                ctx.save();
                ctx.strokeStyle = `rgba(192, 132, 252, ${(Math.sin(p * Math.PI) * 0.92).toFixed(3)})`;
                ctx.lineWidth = 2.4; ctx.setLineDash([6, 4]);
                ctx.beginPath(); ctx.ellipse(k.x, k.y, rPull, rPull * 0.78, 0, 0, Math.PI * 2); ctx.stroke();
                ctx.setLineDash([]); ctx.restore();
            } else if (ov.elapsed < ov.pullbackEnd + 0.42) {
                const p = (ov.elapsed - ov.pullbackEnd) / 0.42, rIgn = 12 + easeOutCubic(p) * 46;
                ctx.save();
                ctx.strokeStyle = `rgba(240, 253, 250, ${((1 - p) * 0.9).toFixed(3)})`; ctx.lineWidth = 2.2 * (1 - p * 0.5);
                ctx.beginPath(); ctx.ellipse(k.x, k.y, rIgn, rIgn * 0.78, 0, 0, Math.PI * 2); ctx.stroke();
                ctx.restore();
            }
        }

        for (let i = 0; i < vfx.burstSparks.length; i++) {
            const sp = vfx.burstSparks[i];
            if (sp.killer !== entity || sp.alpha <= 0.01) continue;
            ctx.save(); ctx.globalAlpha = clamp01(sp.alpha) * visAlpha; ctx.fillStyle = sp.color;
            ctx.fillRect(Math.round(sp.x - sp.size * 0.5), Math.round(sp.y - sp.size * 0.5), sp.size, sp.size);
            ctx.restore();
        }
    }
}

export function renderExpertSoulFinisher(ctx, f, nowSec, visAlpha = 1.0) {
    ensureExpertSpritesBaked();
    const el = nowSec - f.startTime;
    if (el < 0 || el >= EXPERT_TIMING.TOTAL) return;

    const tier = f.tier || 1;
    const baseX = f.x, baseY = f.y, badgeX = baseX;
    if (tier === 5 && !f.streamLaunched && el >= EXPERT_TIMING.SUCTION_END) {
        f.streamLaunched = true;
        launchSoulInjectionStream(badgeX, baseY - 54, f.killer, Boolean(f.isMultiKillHarvest), Boolean(f.forceOverdrive), f.allowShake !== false);
    }
    if (visAlpha <= 0.01) return;

    const fadeOutT = el > EXPERT_TIMING.HOLD_END ? clamp01((el - EXPERT_TIMING.HOLD_END) / (EXPERT_TIMING.TOTAL - EXPERT_TIMING.HOLD_END)) : 0;
    const masterAlpha = (1 - fadeOutT) * visAlpha;
    const badgeAppear = easeOutCubic(clamp01((el - 0.34) / 0.28));
    const hoverBob = el >= EXPERT_TIMING.SUCTION_END ? Math.sin((el - EXPERT_TIMING.SUCTION_END) * 3.0) * 1.8 : 0;
    const badgeY = baseY - (42 + 12 * badgeAppear) + hoverBob - 8 * fadeOutT;
    const isCharged = el >= EXPERT_TIMING.SUCTION_END;
    ctx.save();

    // 1. Tight ground mist
    const mistR = 22 + 8 * easeOutCubic(clamp01(el / 0.5));
    const mistAlpha = (el < EXPERT_TIMING.SUCTION_END ? 0.45 : 0.28) * masterAlpha;
    const mistGrad = ctx.createRadialGradient(baseX, baseY, 2, baseX, baseY, mistR);
    mistGrad.addColorStop(0.0, `rgba(30, 27, 75, ${mistAlpha.toFixed(3)})`);
    mistGrad.addColorStop(0.65, `rgba(67, 56, 202, ${(mistAlpha * 0.45).toFixed(3)})`);
    mistGrad.addColorStop(1.0, "rgba(15, 23, 42, 0)");
    ctx.fillStyle = mistGrad;
    ctx.beginPath(); ctx.arc(baseX, baseY, mistR, 0, Math.PI * 2); ctx.fill();

    // 2. Stage 1 (0.00 - 0.54s): Big Ghost rises & tears apart (割裂)
    if (el < EXPERT_TIMING.EMERGE_END + 0.14) {
        const t = clamp01(el / EXPERT_TIMING.EMERGE_END);
        const gy = baseY - 16 * easeOutCubic(t);
        const swayX = Math.sin(t * Math.PI * 2) * 2.0;

        if (el < EXPERT_TIMING.EMERGE_END) {
            const squeeze = t > 0.78 ? (t - 0.78) / 0.22 : 0;
            const jitterX = squeeze > 0 ? Math.sin(el * 95) * squeeze * 1.4 : 0;
            ctx.save();
            ctx.globalAlpha = Math.min(1, t * 3.2) * 0.92 * visAlpha;
            ctx.translate(baseX + swayX + jitterX, gy);
            ctx.scale(1.0 + squeeze * 0.18, 1.0 - squeeze * 0.12);
            ctx.imageSmoothingEnabled = false;
            ctx.shadowColor = "rgba(94, 234, 212, 0.75)"; /* shadowBlur disabled for FPS */
            ctx.drawImage(bakedGhosts.big, -10, -13, 20, 26);
            ctx.restore();
        } else {
            const dtSplit = clamp01((el - EXPERT_TIMING.EMERGE_END) / 0.14);
            const eSplit = easeOutCubic(dtSplit);
            const tearGap = eSplit * 9.5, tearTilt = eSplit * 0.22, gAlpha = (1 - eSplit) * 0.92 * visAlpha;
            const halfSrcW = bakedGhosts.big.width * 0.5, sh = bakedGhosts.big.height;

            if (gAlpha > 0.01) {
                ctx.save(); ctx.globalAlpha = gAlpha;
                ctx.translate(baseX + swayX - tearGap, gy - eSplit * 2.5); ctx.rotate(-tearTilt);
                ctx.scale(1.12 - eSplit * 0.15, 0.92 + eSplit * 0.24);
                ctx.imageSmoothingEnabled = false;
                ctx.drawImage(bakedGhosts.big, 0, 0, halfSrcW, sh, -10, -13, 10, 26);
                ctx.restore();

                ctx.save(); ctx.globalAlpha = gAlpha;
                ctx.translate(baseX + swayX + tearGap, gy + eSplit * 2.0); ctx.rotate(tearTilt);
                ctx.scale(1.12 - eSplit * 0.15, 0.92 + eSplit * 0.24);
                ctx.imageSmoothingEnabled = false;
                ctx.drawImage(bakedGhosts.big, halfSrcW, 0, halfSrcW, sh, 0, -13, 10, 26);
                ctx.restore();

                const riftAlpha = Math.sin(dtSplit * Math.PI) * 0.95, riftH = 12 + eSplit * 14;
                ctx.save();
                ctx.strokeStyle = `rgba(240, 253, 250, ${riftAlpha.toFixed(3)})`;
                ctx.shadowColor = "#5EEAD4"; ctx.shadowBlur = 8; ctx.lineWidth = 1.6 * (1 - dtSplit * 0.4);
                ctx.beginPath();
                ctx.moveTo(baseX + swayX - 2, gy - riftH * 0.5);
                ctx.lineTo(baseX + swayX + 2.5, gy - riftH * 0.16);
                ctx.lineTo(baseX + swayX - 2.5, gy + riftH * 0.18);
                ctx.lineTo(baseX + swayX + 1.5, gy + riftH * 0.5);
                ctx.stroke(); ctx.restore();
            }
        }
    }

    // Tear beat core flash (0.38 - 0.54s)
    if (el >= EXPERT_TIMING.EMERGE_END - 0.02 && el < EXPERT_TIMING.EMERGE_END + 0.14) {
        const ft = clamp01((el - (EXPERT_TIMING.EMERGE_END - 0.02)) / 0.16);
        const pulse = Math.sin(ft * Math.PI), fr = 6 + easeOutCubic(ft) * 14, splitY = baseY - 16;
        const fg = ctx.createRadialGradient(baseX, splitY, 1, baseX, splitY, fr);
        fg.addColorStop(0.0, `rgba(240, 253, 250, ${(pulse * 0.85).toFixed(3)})`);
        fg.addColorStop(0.55, `rgba(94, 234, 212, ${(pulse * 0.45).toFixed(3)})`);
        fg.addColorStop(1.0, "rgba(94, 234, 212, 0)");
        ctx.fillStyle = fg; ctx.beginPath(); ctx.arc(baseX, splitY, fr, 0, Math.PI * 2); ctx.fill();
    }

    // 3. Compute Elastic Swallow Scale & Render Corpse Badge FIRST (behind suction/absorb FX)
    let badgeScale = 0.72 + 0.28 * badgeAppear, swallowGlow = 0;
    const swEl = isCharged ? (el - EXPERT_TIMING.SUCTION_END) : 0;
    if (isCharged) {
        const boost = 1 + (tier - 1) * 0.03;
        if (swEl < 0.15) { const t = easeOutCubic(swEl / 0.15); badgeScale = lerp(1.0, 1.28 * boost, t); swallowGlow = t; }
        else if (swEl < 0.30) { const t = easeInOutCubic((swEl - 0.15) / 0.15); badgeScale = lerp(1.28 * boost, 0.88, t); swallowGlow = 1 - t * 0.5; }
        else if (swEl < 0.45) { const t = easeOutCubic((swEl - 0.30) / 0.15); badgeScale = lerp(0.88, 1.0, t); swallowGlow = 0.5 * (1 - t); }
        else badgeScale = 1.0;
    }

    const dimSrc = bakedBadges.dim[tier];
    const chargedSrc = bakedBadges.charged[tier];
    if ((dimSrc || chargedSrc) && badgeAppear > 0.01) {
        const chargeBlend = isCharged ? easeOutCubic(clamp01(swEl / 0.20)) : 0;
        const auraR = (22 + tier * 3 + swallowGlow * 10) * badgeScale;
        const ag = ctx.createRadialGradient(badgeX, badgeY, 2, badgeX, badgeY, auraR);
        ag.addColorStop(0.0, `rgba(94, 234, 212, ${((0.16 + chargeBlend * 0.26 + swallowGlow * 0.32) * masterAlpha).toFixed(3)})`);
        if (tier >= 4) ag.addColorStop(0.6, `rgba(192, 132, 252, ${((0.10 + chargeBlend * 0.18) * masterAlpha).toFixed(3)})`);
        ag.addColorStop(1.0, "rgba(30, 27, 75, 0)");
        ctx.fillStyle = ag; ctx.beginPath(); ctx.arc(badgeX, badgeY, auraR, 0, Math.PI * 2); ctx.fill();

        const pngBaseSize = 46 + (tier - 1) * 2.5;
        const drawLayer = (src, layerAlpha) => {
            if (!src || layerAlpha <= 0.01) return;
            const isPng = Boolean(src._isPng);
            const drawW = isPng ? Math.round(pngBaseSize * badgeScale) : Math.round(src.width * 2.4 * badgeScale);
            const drawH = isPng ? Math.round(pngBaseSize * badgeScale) : Math.round(src.height * 2.4 * badgeScale);
            ctx.save();
            ctx.globalAlpha = layerAlpha * masterAlpha;
            ctx.imageSmoothingEnabled = isPng && src._tier !== 1;
            if (ctx.imageSmoothingEnabled) ctx.imageSmoothingQuality = "high";
            ctx.drawImage(src, Math.round(badgeX - drawW * 0.5), Math.round(badgeY - drawH * 0.5), drawW, drawH);
            ctx.restore();
        };

        if (chargeBlend < 0.99) drawLayer(dimSrc || chargedSrc, (1 - chargeBlend * 0.85) * 0.78 * badgeAppear);
        if (chargeBlend > 0.01) drawLayer(chargedSrc, chargeBlend);
    }

    // 4. Stage 2 & 3 (0.40 - 1.15s): Mini-Ghosts + Marching Dotted Lines + Suction Vortex IN FRONT of Badge
    if (el >= EXPERT_TIMING.EMERGE_END && el < EXPERT_TIMING.SUCTION_END + 0.18 && f.ghosts) {
        const splitOriginY = baseY - 16;
        if (el < EXPERT_TIMING.SPLIT_END + 0.10 && f.splitSparks) {
            const st = clamp01((el - EXPERT_TIMING.EMERGE_END) / 0.32);
            for (const sp of f.splitSparks) {
                const r = sp.dist * easeOutCubic(st);
                ctx.save(); ctx.globalAlpha = (1 - st) * 0.85; ctx.fillStyle = sp.color;
                ctx.fillRect(Math.round(baseX + Math.cos(sp.ang) * r), Math.round(splitOriginY + Math.sin(sp.ang) * r), sp.size, sp.size);
                ctx.restore();
            }
        }
        if (el >= EXPERT_TIMING.SPLIT_END - 0.05 && el < EXPERT_TIMING.SUCTION_END) {
            const gt = clamp01((el - (EXPERT_TIMING.SPLIT_END - 0.05)) / (EXPERT_TIMING.SUCTION_END - (EXPERT_TIMING.SPLIT_END - 0.05)));
            ctx.save();
            ctx.strokeStyle = `rgba(94, 234, 212, ${(Math.sin(gt * Math.PI) * 0.85).toFixed(3)})`; ctx.lineWidth = 1.6;
            ctx.beginPath(); ctx.arc(badgeX, badgeY, lerp(28, 4, gt), 0, Math.PI * 2); ctx.stroke();
            ctx.restore();
        }

        for (let i = 0; i < f.ghosts.length; i++) {
            const g = f.ghosts[i];
            const popPt = { x: baseX + g.popDx, y: splitOriginY + g.popDy };
            const ctrlPt = { x: (popPt.x + badgeX) * 0.5 + g.curveSide, y: (popPt.y + badgeY) * 0.5 - 6 };
            const corePt = { x: badgeX, y: badgeY };
            let gx, gy, stretchX = 1, stretchY = 1, gAlpha = 0.95;

            if (el < EXPERT_TIMING.SPLIT_END) {
                const p = easeOutCubic((el - EXPERT_TIMING.EMERGE_END) / (EXPERT_TIMING.SPLIT_END - EXPERT_TIMING.EMERGE_END));
                gx = lerp(baseX, popPt.x, p); gy = lerp(splitOriginY, popPt.y, p);
                const spawnScale = lerp(0.35, 1.0, p);
                stretchX = spawnScale; stretchY = spawnScale;
                gAlpha = clamp01(p * 2.2) * 0.95;

                const lineExtend = easeOutCubic(clamp01((el - (EXPERT_TIMING.SPLIT_END - 0.15)) / 0.15));
                if (lineExtend > 0.02) {
                    const startPt = { x: gx, y: gy };
                    const liveCtrl = { x: (gx + badgeX) * 0.5 + g.curveSide, y: (gy + badgeY) * 0.5 - 6 };
                    const isViolet = g.color === "violet";
                    const lineGrad = ctx.createLinearGradient(gx, gy, badgeX, badgeY);
                    if (isViolet) { lineGrad.addColorStop(0.0, "#7E22CE"); lineGrad.addColorStop(1.0, "#C084FC"); }
                    else { lineGrad.addColorStop(0.0, "#0D9488"); lineGrad.addColorStop(1.0, "#5EEAD4"); }
                    ctx.save(); ctx.beginPath();
                    for (let s = 0; s <= 12; s++) {
                        const lp = quadBezier(startPt, liveCtrl, corePt, (s / 12) * lineExtend);
                        if (s === 0) ctx.moveTo(lp.x, lp.y); else ctx.lineTo(lp.x, lp.y);
                    }
                    ctx.globalAlpha = clamp01(0.88 * lineExtend);
                    ctx.strokeStyle = lineGrad; ctx.lineWidth = 1.8; ctx.lineCap = "round";
                    ctx.setLineDash([1.5, 4.5]); ctx.lineDashOffset = -(vfx.time * 28);
                    ctx.stroke(); ctx.setLineDash([]); ctx.restore();
                }
            } else {
                const sucDur = (EXPERT_TIMING.SUCTION_END - EXPERT_TIMING.SPLIT_END) - 0.05;
                const rawS = (el - EXPERT_TIMING.SPLIT_END - g.delay) / Math.max(0.18, sucDur);
                if (rawS >= 1.02) continue;
                const sucT = clamp01(rawS), pull = easeInCubic(sucT);
                const pos = quadBezier(popPt, ctrlPt, corePt, pull);
                gx = pos.x; gy = pos.y;
                stretchX = 1.0 - pull * 0.35; stretchY = 1.0 + pull * 0.55;
                gAlpha = sucT > 0.85 ? (1 - (sucT - 0.85) / 0.15) : 0.95;

                const isViolet = g.color === "violet";
                const lineGrad = ctx.createLinearGradient(gx, gy, badgeX, badgeY);
                if (isViolet) { lineGrad.addColorStop(0.0, "#7E22CE"); lineGrad.addColorStop(1.0, "#C084FC"); }
                else { lineGrad.addColorStop(0.0, "#0D9488"); lineGrad.addColorStop(1.0, "#5EEAD4"); }
                ctx.save(); ctx.beginPath();
                for (let s = 0; s <= 12; s++) {
                    const lp = quadBezier(popPt, ctrlPt, corePt, lerp(pull, 1.0, s / 12));
                    if (s === 0) ctx.moveTo(lp.x, lp.y); else ctx.lineTo(lp.x, lp.y);
                }
                ctx.globalAlpha = clamp01(0.88 * (1 - pull * 0.45));
                ctx.strokeStyle = lineGrad; ctx.lineWidth = 1.8; ctx.lineCap = "round";
                ctx.setLineDash([1.5, 4.5]); ctx.lineDashOffset = -(vfx.time * 28);
                ctx.stroke(); ctx.setLineDash([]); ctx.restore();

                for (let k = 1; k <= 3; k++) {
                    const tp = quadBezier(popPt, ctrlPt, corePt, Math.max(0, pull - k * 0.09));
                    const sz = k === 1 ? 3 : 2;
                    ctx.save(); ctx.globalAlpha = (1 - k * 0.28) * gAlpha * 0.85;
                    ctx.fillStyle = isViolet ? (k === 1 ? "#C084FC" : "#6B21A8") : (k === 1 ? "#5EEAD4" : "#4338CA");
                    ctx.fillRect(Math.round(tp.x - sz * 0.5), Math.round(tp.y - sz * 0.5), sz, sz);
                    ctx.restore();
                }
            }

            ctx.save(); ctx.globalAlpha = gAlpha * visAlpha; ctx.translate(gx, gy); ctx.scale(stretchX, stretchY);
            ctx.imageSmoothingEnabled = false;
            ctx.drawImage(g.color === "violet" ? bakedGhosts.violet : bakedGhosts.cyan, -5, -6, 10, 12);
            ctx.restore();
        }
    }

    // 5. Stage 4 (1.15 - 3.55s): Core Absorb Flash + Seal Rings + Glint + Rune Ring IN FRONT of Badge
    if (isCharged) {
        if (swEl < 0.28) {
            const ft = swEl / 0.28;
            const flashR = 8 + easeOutCubic(ft) * 24;
            const fg = ctx.createRadialGradient(badgeX, badgeY, 1, badgeX, badgeY, flashR);
            fg.addColorStop(0.0, `rgba(255, 255, 255, ${((1 - ft) * 0.92 * masterAlpha).toFixed(3)})`);
            fg.addColorStop(0.45, `rgba(94, 234, 212, ${((1 - ft) * 0.65 * masterAlpha).toFixed(3)})`);
            fg.addColorStop(1.0, "rgba(192, 132, 252, 0)");
            ctx.fillStyle = fg; ctx.beginPath(); ctx.arc(badgeX, badgeY, flashR, 0, Math.PI * 2); ctx.fill();
        }
        if (swEl < 0.65) {
            const rt = swEl / 0.65, r1 = 14 + easeOutCubic(rt) * (28 + tier * 3.5);
            ctx.save();
            ctx.strokeStyle = `rgba(240, 253, 250, ${((1 - rt) * 0.88 * masterAlpha).toFixed(3)})`; ctx.lineWidth = 1.8 * (1 - rt * 0.4);
            ctx.beginPath(); ctx.arc(badgeX, badgeY, r1, 0, Math.PI * 2); ctx.stroke();
            if (tier >= 3) {
                ctx.strokeStyle = tier >= 4 ? `rgba(192, 132, 252, ${((1 - rt) * 0.72 * masterAlpha).toFixed(3)})` : `rgba(94, 234, 212, ${((1 - rt) * 0.68 * masterAlpha).toFixed(3)})`;
                ctx.lineWidth = 1.3; ctx.beginPath(); ctx.arc(badgeX, badgeY, r1 * 0.72, 0, Math.PI * 2); ctx.stroke();
            }
            ctx.restore();
        }
        if (tier >= 2 && swEl < 0.40) {
            const gt = Math.sin((swEl / 0.40) * Math.PI), len = (16 + tier * 3.5) * gt;
            ctx.save(); ctx.strokeStyle = `rgba(240, 253, 250, ${(gt * 0.9 * masterAlpha).toFixed(3)})`; ctx.lineWidth = 1.6;
            ctx.beginPath(); ctx.moveTo(badgeX - len, badgeY); ctx.lineTo(badgeX + len, badgeY);
            ctx.moveTo(badgeX, badgeY - len); ctx.lineTo(badgeX, badgeY + len); ctx.stroke(); ctx.restore();
        }
        if (tier === 5) {
            ctx.save(); ctx.translate(badgeX, badgeY); ctx.rotate(swEl * 1.1); ctx.lineWidth = 1.8;
            for (let seg = 0; seg < 4; seg++) {
                const a0 = seg * (Math.PI * 0.5) + 0.16;
                ctx.strokeStyle = seg % 2 === 0 ? `rgba(94, 234, 212, ${(0.75 * masterAlpha).toFixed(3)})` : `rgba(192, 132, 252, ${(0.75 * masterAlpha).toFixed(3)})`;
                ctx.beginPath(); ctx.arc(0, 0, 32, a0, a0 + 0.92); ctx.stroke();
            }
            ctx.restore();
        }
        const moteCount = tier >= 3 ? 3 : 2;
        for (let m = 0; m < moteCount; m++) {
            const ma = swEl * 2.2 + (m / moteCount) * Math.PI * 2;
            ctx.fillStyle = (tier >= 4 && m % 2 === 1) ? `rgba(192, 132, 252, ${(0.88 * masterAlpha).toFixed(3)})` : `rgba(94, 234, 212, ${(0.88 * masterAlpha).toFixed(3)})`;
            ctx.fillRect(Math.round(badgeX + Math.cos(ma) * (26 + tier * 1.8) - 1), Math.round(badgeY + Math.sin(ma) * 16 - 1), 2, 2);
        }
    }

    ctx.restore();
}

export function renderSoulInjectionStreams(ctx, getStreamAlphaFn = null) {
    for (let idx = 0; idx < vfx.streams.length; idx++) {
        const s = vfx.streams[idx];
        const rawT = (vfx.time - s.startTime) / s.duration;
        const headT = easeInOutCubic(clamp01(rawT));
        const tailT = easeInCubic(clamp01((rawT - 0.16) / 1.12));
        const headPos = quadBezier(s.p0, s.p1, s.p2, headT);
        const sVis = getStreamAlphaFn ? clamp01(getStreamAlphaFn(s, headPos.x, headPos.y)) : 1.0;
        if (sVis <= 0.01) continue;

        if (headT > tailT + 0.005) {
            for (let strand = 0; strand < 2; strand++) {
                const isCyan = strand === 0, waveSign = isCyan ? 1 : -1;
                ctx.save(); ctx.beginPath();
                for (let i = 0; i <= 24; i++) {
                    const frac = i / 24, u = lerp(tailT, headT, frac);
                    const pt = quadBezier(s.p0, s.p1, s.p2, u);
                    const wave = Math.sin(u * Math.PI * 2.5 - vfx.time * 12) * Math.sin(frac * Math.PI) * (s.isMultiKill ? 3.8 : 2.8) * waveSign;
                    if (i === 0) ctx.moveTo(pt.x, pt.y + wave); else ctx.lineTo(pt.x, pt.y + wave);
                }
                ctx.strokeStyle = isCyan
                    ? `rgba(94, 234, 212, ${(0.92 * sVis).toFixed(3)})`
                    : `rgba(192, 132, 252, ${(0.88 * sVis).toFixed(3)})`;
                ctx.lineWidth = s.isMultiKill ? 2.6 : 2.1; ctx.lineCap = "round";
                ctx.stroke(); ctx.restore();
            }
            if (rawT < 1.0) {
                const orbR = s.isMultiKill ? 8.5 : 7.0;
                const grad = ctx.createRadialGradient(headPos.x, headPos.y, 1, headPos.x, headPos.y, orbR * 2.1);
                grad.addColorStop(0.0, `rgba(255, 255, 255, ${sVis.toFixed(3)})`);
                grad.addColorStop(0.35, `rgba(94, 234, 212, ${sVis.toFixed(3)})`);
                grad.addColorStop(0.75, `rgba(192, 132, 252, ${(0.65 * sVis).toFixed(3)})`);
                grad.addColorStop(1.0, "rgba(192, 132, 252, 0)");
                ctx.fillStyle = grad; ctx.beginPath(); ctx.arc(headPos.x, headPos.y, orbR * 2.1, 0, Math.PI * 2); ctx.fill();
            }
        }
        for (let i = 0; i < s.trailParticles.length; i++) {
            const p = s.trailParticles[i];
            ctx.save(); ctx.globalAlpha = clamp01(p.life / p.maxLife) * sVis; ctx.fillStyle = p.color;
            ctx.fillRect(Math.round(p.x - p.size * 0.5), Math.round(p.y - p.size * 0.5), p.size, p.size);
            ctx.restore();
        }
    }
}

/* ==========================================================================
   6. RENDER: 3-ZONE OPTION A KILL BANNER (SCREEN SPACE HUD)
   ========================================================================== */
function truncateCanvasText(ctx, text, maxW) {
    if (ctx.measureText(text).width <= maxW) return text;
    let t = text;
    while (t.length > 1 && ctx.measureText(t + "…").width > maxW) t = t.slice(0, -1);
    return t + "…";
}

function drawSoulMistSlot(ctx, cx, cy, isLit, isViolet, alpha, phase, popScale = 1.0) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(popScale, popScale);
    ctx.globalAlpha = alpha;

    if (!isLit) {
        // Dull static grey slot (unreached tier)
        ctx.fillStyle = "#334155";
        ctx.fillRect(-3, -2, 6, 5);
        ctx.fillStyle = "#475569";
        ctx.fillRect(-2, -4, 4, 2);
        ctx.fillRect(-1, -5, 2, 1);
    } else {
        // Lit animated dual-tone pixel soul-mist
        const flicker = Math.sin(vfx.time * 12 + phase) * 1.5;
        ctx.shadowColor = isViolet ? "#C084FC" : "#5EEAD4";
        ctx.shadowBlur = 5;
        ctx.fillStyle = isViolet ? "#7E22CE" : "#0D9488";
        ctx.fillRect(-3, -2, 6, 5);
        ctx.fillStyle = isViolet ? "#C084FC" : "#5EEAD4";
        ctx.fillRect(-2, -4, 4, 5);
        ctx.fillStyle = isViolet ? "#FAF5FF" : "#F0FDFA";
        ctx.fillRect(-1, -2, 2, 3);
        // Rising 2px wisp
        ctx.fillStyle = isViolet ? "#E9D5FF" : "#99F6E4";
        ctx.fillRect(Math.round(Math.sin(vfx.time * 8 + phase)), Math.round(-6 - Math.max(0, flicker)), 2, 2);
    }
    ctx.restore();
}

/**
 * Call once per frame in screen space (after restoring camera transform).
 */
let cachedBannerAnchor = null;
if (typeof window !== "undefined") {
    window.addEventListener("resize", () => { cachedBannerAnchor = null; });
}

export function renderExpertKillBanner(ctx, canvasWidth, canvasHeight) {
    const b = vfx.banner;
    if (!b) return;
    ensureExpertSpritesBaked();

    const el = vfx.time - b.startTime;
    if (el < 0 || el >= EXPERT_TIMING.TOTAL) return;

    const enterT = easeOutBackSoft(clamp01(el / 0.30));
    const exitT = el > EXPERT_TIMING.HOLD_END ? easeInCubic(clamp01((el - EXPERT_TIMING.HOLD_END) / (EXPERT_TIMING.TOTAL - EXPERT_TIMING.HOLD_END))) : 0;
    const masterAlpha = clamp01(el / 0.16) * (1 - exitT);

    const W = 320, H = 62;
    if (!cachedBannerAnchor && typeof document !== "undefined" && ctx?.canvas) {
        const healthBox = document.getElementById("hud-health-box") || document.getElementById("hud-health")?.closest(".cs-box-bg");
        const cRect = ctx.canvas.getBoundingClientRect();
        if (healthBox && cRect.width > 0 && cRect.height > 0) {
            const rect = healthBox.getBoundingClientRect();
            if (rect.width > 0 && rect.height > 0) {
                const scaleX = canvasWidth / cRect.width;
                const scaleY = canvasHeight / cRect.height;
                const rawX = (rect.right + 10 - cRect.left) * scaleX;
                const rawY = (rect.bottom - cRect.top) * scaleY - H;
                cachedBannerAnchor = {
                    x: Math.round(Math.max(8, Math.min(canvasWidth - W - 8, rawX))),
                    y: Math.round(Math.max(8, Math.min(canvasHeight - H - 8, rawY)))
                };
            }
        }
    }
    const anchorX = cachedBannerAnchor ? cachedBannerAnchor.x : 220;
    const anchorY = cachedBannerAnchor ? cachedBannerAnchor.y : (canvasHeight - H - 16);
    const x = anchorX;
    const y = Math.round(anchorY + (1 - enterT) * 14 + exitT * 10);

    const isCharged = el >= EXPERT_TIMING.SUCTION_END;
    const postEl = Math.max(0, el - EXPERT_TIMING.SUCTION_END);
    const chargeBlend = isCharged ? easeOutCubic(clamp01(postEl / 0.30)) : 0;
    const barSlide = isCharged ? easeInOutCubic(clamp01(postEl / 0.40)) : 0;

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = masterAlpha;

    // 1. Pill Container
    ctx.fillStyle = "rgba(9, 13, 28, 0.90)";
    ctx.strokeStyle = isCharged
        ? `rgba(94, 234, 212, ${(0.38 + 0.32 * Math.sin(clamp01(postEl / 0.45) * Math.PI)).toFixed(3)})`
        : "rgba(94, 234, 212, 0.25)";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, W, H, 10);
    else ctx.rect(x, y, W, H);
    ctx.fill();
    ctx.stroke();

    // 2. Left Zone (64px): Smoothly Morphing 5-Tier Badge
    const badgeCx = x + 32, badgeCy = y + H * 0.5 - 1;
    let badgeScale = 1.0;
    if (el >= 0.85 && el < EXPERT_TIMING.SUCTION_END) {
        badgeScale = lerp(1.0, 0.93, easeInOutCubic((el - 0.85) / 0.30));
    } else if (isCharged) {
        if (postEl < 0.14) badgeScale = lerp(0.93, b.didLevelUp ? 1.22 : 1.16, easeOutCubic(postEl / 0.14));
        else if (postEl < 0.28) badgeScale = lerp(b.didLevelUp ? 1.22 : 1.16, 0.97, easeInOutCubic((postEl - 0.14) / 0.14));
        else if (postEl < 0.42) badgeScale = lerp(0.97, 1.0, easeOutCubic((postEl - 0.28) / 0.14));
    }

    const activeTier = isCharged ? b.nextTier : b.prevTier;
    const drawBadgeSprite = (src, alpha, scale) => {
        if (!src || alpha <= 0.01) return;
        const isPng = Boolean(src._isPng);
        const dw = isPng ? Math.round(44 * scale) : Math.round(src.width * 1.65 * scale);
        const dh = isPng ? Math.round(44 * scale) : Math.round(src.height * 1.65 * scale);
        ctx.save();
        ctx.globalAlpha = alpha * masterAlpha;
        ctx.imageSmoothingEnabled = isPng && src._tier !== 1;
        if (ctx.imageSmoothingEnabled) ctx.imageSmoothingQuality = "high";
        ctx.drawImage(src, Math.round(badgeCx - dw * 0.5), Math.round(badgeCy - dh * 0.5), dw, dh);
        ctx.restore();
    };

    if (chargeBlend < 1) drawBadgeSprite(bakedBadges.dim[b.prevTier], (1 - chargeBlend) * 0.85, badgeScale);
    if (chargeBlend > 0) drawBadgeSprite(bakedBadges.charged[b.nextTier], chargeBlend, badgeScale);

    // Lv.5 gliding rotating rune ring
    if (activeTier === 5 && chargeBlend > 0.02) {
        const rr = lerp(26, 21, easeOutCubic(clamp01(postEl / 0.38)));
        ctx.save();
        ctx.translate(badgeCx, badgeCy);
        ctx.rotate(postEl * 1.2);
        ctx.lineWidth = 1.4;
        for (let seg = 0; seg < 4; seg++) {
            const a0 = seg * (Math.PI * 0.5) + 0.18;
            ctx.strokeStyle = seg % 2 === 0
                ? `rgba(94, 234, 212, ${(0.75 * chargeBlend * masterAlpha).toFixed(3)})`
                : `rgba(192, 132, 252, ${(0.75 * chargeBlend * masterAlpha).toFixed(3)})`;
            ctx.beginPath(); ctx.arc(0, 0, rr, a0, a0 + 0.85); ctx.stroke();
        }
        ctx.restore();
    }

    // 3. Center Zone (strictly clipped 142px safe zone so text NEVER touches right-side mists)
    const centerLeft = x + 64, maxTextW = 142;
    ctx.save();
    ctx.beginPath();
    ctx.rect(centerLeft, y + 6, maxTextW, H - 14);
    ctx.clip();
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";

    ctx.font = "700 10px system-ui, -apple-system, sans-serif";
    ctx.fillStyle = "#5EEAD4";
    ctx.fillText(truncateCanvasText(ctx, "SOUL COLLECTED BY", maxTextW), centerLeft, y + 21);

    ctx.font = "800 14px system-ui, -apple-system, sans-serif";
    ctx.fillStyle = "#F8FAFC";
    ctx.fillText(truncateCanvasText(ctx, b.killerName, maxTextW), centerLeft, y + 40);
    ctx.restore();

    // 4. Right Zone (104px): Readout + 5 Horizontal Option A Soul-Mists
    const rightEdge = x + W - 14;
    const displayKills = isCharged ? b.nextKills : b.prevKills;
    let readout = "";
    if (b.didLevelUp && isCharged) {
        readout = b.nextTier === 5 ? "EVOLVED • MAX" : `EVOLVED • LV.${b.nextTier}`;
    } else if (activeTier === 5) {
        readout = b.isMutated ? `MUTATED • ${displayKills}` : `KILLS  ${displayKills}`;
    } else {
        readout = b.isMutated
            ? `2× LV.${activeTier} ${displayKills}/${b.targetKills}`
            : `LV.${activeTier}  ${displayKills}/${b.targetKills}`;
    }

    ctx.save();
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    ctx.font = "700 10px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
    ctx.fillStyle = (b.didLevelUp && isCharged) ? "#F0FDFA" : (isCharged ? "#CBD5E1" : "#94A3B8");
    ctx.fillText(readout, rightEdge, y + 20);
    ctx.restore();

    // 5 Option A Soul-Mists under the readout
    const mistSpacing = 16;
    const firstMistX = rightEdge - 4 - mistSpacing * 4;
    const mistY = y + 42;
    for (let slot = 1; slot <= 5; slot++) {
        const mx = firstMistX + (slot - 1) * mistSpacing;
        const isViolet = slot % 2 === 0;
        const wasLit = slot <= b.prevTier;
        const nowLit = slot <= activeTier;
        const justUnlocked = !wasLit && nowLit;
        const popScale = justUnlocked ? (1.0 + Math.sin(clamp01(postEl / 0.35) * Math.PI) * 0.35) : 1.0;
        drawSoulMistSlot(ctx, mx, mistY, nowLit, isViolet, masterAlpha, slot * 1.3, popScale);
    }

    // 5. Bottom 2.5px Progress Rail
    const railX = x + 10, railY = y + H - 4.5, railW = W - 20, railH = 2.5;
    ctx.fillStyle = "rgba(30, 41, 59, 0.85)";
    ctx.fillRect(railX, railY, railW, railH);

    let fillRatio = 1.0;
    if (b.targetKills) {
        const startRatio = clamp01(b.prevKills / b.targetKills);
        const endRatio = clamp01(b.nextKills / b.targetKills);
        fillRatio = lerp(startRatio, endRatio, barSlide);
    }

    const fillW = Math.max(0, railW * fillRatio);
    if (fillW > 0.5) {
        const barGrad = ctx.createLinearGradient(railX, 0, railX + railW, 0);
        barGrad.addColorStop(0.0, "#5EEAD4");
        barGrad.addColorStop(1.0, "#C084FC");
        ctx.fillStyle = barGrad;
        ctx.fillRect(railX, railY, fillW, railH);

        // Glint sweep on soul absorption (only when soul was actually collected)
        if (b.canCollectSoul && isCharged && postEl < 0.45) {
            const gt = postEl / 0.45;
            const gx = railX + fillW * gt;
            ctx.fillStyle = `rgba(240, 253, 250, ${(Math.sin(gt * Math.PI) * 0.9).toFixed(3)})`;
            ctx.fillRect(Math.max(railX, gx - 18), railY - 0.5, 22, railH + 1);
        }
    }

    ctx.restore();
}

// DevTools debug helpers: setExpertTier(1..5, kills)
if (typeof window !== "undefined") {
    window.setExpertTier = setExpertSoulProgress;
    window.getExpertTier = getExpertSoulProgress;
}
