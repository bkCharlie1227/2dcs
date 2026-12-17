/* ==========================================================================
   HARD STREAK EFFECT: CAUGHT (拘捕 — 鎮暴獵手 / RIOT HUNTER)
   1:1 Game Integration of hard_caught_5_tier_effect_preview.html:
   - 5-Tier PNG Badge Loader (badge_hard_1..5.png) + Gunmetal Dimmed Cache
     with Pre-Baked 128x128 Tactical Fallback Sprites
   - 4-Beat Corpse Finisher: Perimeter Lock & Red Laser Scan -> 4 Steel Winch
     Chains -> Pre-Clamp Tension & Twin Chrome Jaws -> Mechanical Clamp Snap,
     Snap Pixel Sparks & Siren Strobe Hold
   - Lv.5 Transfer Beat: Expanding Chrome Ping + Vertical Red/Blue Targeting
     Beam + Target-Acquired Crosshair Confirmation
   - Lv.5 Stage 1 (Riot Overwatch: 3 Popping Police Alarm Beacons) ->
     Stage 2 (Lockdown Protocol: Shutter Snap -> 6 Beacons, Counter-Rotating
     Inner Ring, 4 Holographic Riot-Shield Chevrons & Strobe Wake Pips)
   - Permanent DOOM Mutation Support (2x Badge EXP + Instant Lv.5 Stage 2)
   - Zero ctx.shadowBlur | Cached Banner Anchor | Death-State Persistence
   ========================================================================== */

const STORAGE_KEY = "cs2d_hard_caught_kills_v1";
const TIER_THRESHOLDS = [0, 25, 50, 100, 200]; // Lv.1..Lv.5
const BADGE_FILES = [
    "badge_hard_1.png",
    "badge_hard_2.png",
    "badge_hard_3.png",
    "badge_hard_4.png",
    "badge_hard_5.png"
];

export const CAUGHT_TIMING = {
    LOCK_END: 0.42,       // Beat 1: Perimeter Lock (0.00 - 0.42s)
    WINCH_END: 1.02,      // Beat 2: Winch Restraint (0.42 - 1.02s)
    TENSION_START: 1.05,  // Beat 3a: Pre-Clamp Tension (1.05 - 1.18s)
    SNAP_TIME: 1.18,      // Beat 3b: Mechanical Clamp Snap (1.18s)
    UPLINK_START: 1.24,   // Lv.5 Transfer Beat launch
    HOLD_END: 3.32,       // Beat 4: Detention Hold & Fade (3.32 - 3.55s)
    TOTAL: 3.55
};

const LV5_TIMING = {
    BEAM_DESCENT_END: 0.40,
    LOCK_CONFIRM_END: 0.62,
    STAGE1_HOLD: 6.5,
    SHUTTER_CONTRACT_END: 0.36,
    SHUTTER_PAUSE_END: 0.50, // 0.14s collapsed pause inside before re-emerging
    SHUTTER_EXPAND_END: 0.90,
    STAGE2_HOLD: 7.5
};

const clamp01 = (v) => (v < 0 ? 0 : (v > 1 ? 1 : v));
const lerp = (a, b, t) => a + (b - a) * t;
const easeOutCubic = (t) => 1 - Math.pow(1 - clamp01(t), 3);
const easeInCubic = (t) => Math.pow(clamp01(t), 3);
const easeInOutCubic = (t) => {
    const c = clamp01(t);
    return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
};
const easeOutBack = (t) => {
    const c = clamp01(t);
    const c1 = 1.70158;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(c - 1, 3) + c1 * Math.pow(c - 1, 2);
};

function traceRoundedRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    if (ctx.roundRect) {
        ctx.roundRect(x, y, w, h, r);
    } else {
        const rad = Math.min(r, w * 0.5, h * 0.5);
        ctx.moveTo(x + rad, y);
        ctx.lineTo(x + w - rad, y);
        ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
        ctx.lineTo(x + w, y + h - rad);
        ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
        ctx.lineTo(x + rad, y + h);
        ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
        ctx.lineTo(x, y + rad);
        ctx.quadraticCurveTo(x, y, x + rad, y);
        ctx.closePath();
    }
}

/* ==========================================================================
   1. PROGRESSION & PRACTICE OVERRIDE
   ========================================================================== */
let savedCaughtKills = 0;
let practiceTierOverride = 0; // 0 = use saved tier, 1..5 = forced Practice preview

function loadCaughtKills() {
    if (typeof localStorage === "undefined") return 0;
    try {
        const raw = Number(localStorage.getItem(STORAGE_KEY));
        return Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : 0;
    } catch (_) {
        return 0;
    }
}

function persistCaughtKills(val) {
    if (typeof localStorage === "undefined") return;
    try {
        localStorage.setItem(STORAGE_KEY, String(Math.max(0, Math.floor(val))));
    } catch (_) {}
}

savedCaughtKills = loadCaughtKills();

export function getTierFromKills(kills) {
    let tier = 1;
    for (let i = 0; i < TIER_THRESHOLDS.length; i++) {
        if (kills >= TIER_THRESHOLDS[i]) tier = i + 1;
    }
    return tier;
}

export function getHardCaughtStats() {
    const kills = savedCaughtKills;
    const tier = getTierFromKills(kills);
    const prevReq = TIER_THRESHOLDS[tier - 1] || 0;
    const nextReq = tier < 5 ? TIER_THRESHOLDS[tier] : null;
    const progress = tier >= 5
        ? 1
        : clamp01((kills - prevReq) / Math.max(1, nextReq - prevReq));
    return { kills, tier, prevReq, nextReq, progress, practiceTierOverride };
}

export function setPracticeHardCaughtTier(tier = 0) {
    const n = Number(tier);
    practiceTierOverride = (Number.isFinite(n) && n >= 1 && n <= 5) ? Math.floor(n) : 0;
    return practiceTierOverride;
}

export function setHardCaughtKills(kills = 0) {
    savedCaughtKills = Math.max(0, Math.floor(Number(kills) || 0));
    persistCaughtKills(savedCaughtKills);
    return getHardCaughtStats();
}

/* ==========================================================================
   2. 5-STAGE PNG BADGE LOADER + GUNMETAL DIMMED CACHE + PROCEDURAL FALLBACKS
   ========================================================================== */
const BADGE_CACHE_SIZE = 128;
const badgeCache = {
    initialized: false,
    bright: [null, null, null, null, null], // index 0..4 => Lv.1..Lv.5
    dim: [null, null, null, null, null]
};

function bakeDimmedGunmetalCopy(srcImg) {
    if (typeof document === "undefined" || !srcImg) return null;
    try {
        const w = srcImg.naturalWidth || srcImg.width || 256;
        const h = srcImg.naturalHeight || srcImg.height || 256;
        const size = Math.min(256, Math.max(w, h));
        const c = document.createElement("canvas");
        c.width = size;
        c.height = size;
        const g = c.getContext("2d");
        g.drawImage(srcImg, 0, 0, size, size);
        g.globalCompositeOperation = "source-atop";
        g.fillStyle = "rgba(12, 18, 34, 0.66)";
        g.fillRect(0, 0, size, size);
        g.globalCompositeOperation = "source-over";
        return c;
    } catch (_) {
        return null;
    }
}

function drawRivet(ctx, x, y, r) {
    ctx.fillStyle = "#090d16";
    ctx.beginPath();
    ctx.arc(x, y, r + 1.1, 0, Math.PI * 2);
    ctx.fill();

    const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.35, 0.3, x, y, r);
    g.addColorStop(0.0, "#f8fafc");
    g.addColorStop(0.55, "#94a3b8");
    g.addColorStop(1.0, "#334155");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
}

function bakeProceduralFallbackBadge(tier) {
    if (typeof document === "undefined") return null;
    const c = document.createElement("canvas");
    c.width = BADGE_CACHE_SIZE;
    c.height = BADGE_CACHE_SIZE;
    const ctx = c.getContext("2d");
    const cx = BADGE_CACHE_SIZE * 0.5;
    const cy = BADGE_CACHE_SIZE * 0.5;

    ctx.save();
    ctx.strokeStyle = "#090d16";
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(cx, cy, 42, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = "#cbd5e1";
    ctx.lineWidth = 5.5;
    ctx.beginPath();
    ctx.arc(cx, cy, 42, 0, Math.PI * 2);
    ctx.stroke();

    if (tier >= 3) {
        ctx.strokeStyle = "#ef4444";
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(cx, cy, 30, Math.PI * 0.7, Math.PI * 1.45);
        ctx.stroke();

        ctx.strokeStyle = "#3b82f6";
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(cx, cy, 30, -Math.PI * 0.45, Math.PI * 0.3);
        ctx.stroke();
    }

    for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2;
        drawRivet(ctx, cx + Math.cos(a) * 48, cy + Math.sin(a) * 48, 3);
    }

    ctx.strokeStyle = "#e2e8f0";
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(cx - 28, cy); ctx.lineTo(cx + 28, cy);
    ctx.moveTo(cx, cy - 28); ctx.lineTo(cx, cy + 28);
    ctx.stroke();
    ctx.restore();
    return c;
}

export function preloadHardCaughtBadges(basePath = "./") {
    if (badgeCache.initialized) return;
    badgeCache.initialized = true;

    for (let idx = 0; idx < 5; idx++) {
        const fb = bakeProceduralFallbackBadge(idx + 1);
        if (fb) {
            badgeCache.bright[idx] = fb;
            badgeCache.dim[idx] = bakeDimmedGunmetalCopy(fb);
        }
    }

    if (typeof Image === "undefined") return;
    BADGE_FILES.forEach((fileName, idx) => {
        const img = new Image();
        img.onload = () => {
            badgeCache.bright[idx] = img;
            const dimCopy = bakeDimmedGunmetalCopy(img);
            if (dimCopy) badgeCache.dim[idx] = dimCopy;
        };
        img.src = encodeURI(`${basePath}${fileName}`);
    });
}

function drawCaughtBadgeSprite(ctx, tier, cx, cy, drawSize, chargeBlend, alpha) {
    const idx = Math.max(0, Math.min(4, (tier || 1) - 1));
    const brightImg = badgeCache.bright[idx];
    const dimImg = badgeCache.dim[idx];
    if (!brightImg) return;

    const x = Math.round(cx - drawSize * 0.5);
    const y = Math.round(cy - drawSize * 0.5);
    const s = Math.round(drawSize);

    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";

    if (chargeBlend < 0.99 && dimImg) {
        ctx.globalAlpha = alpha * (1 - chargeBlend * 0.85);
        ctx.drawImage(dimImg, x, y, s, s);
    }
    if (chargeBlend > 0.01 || !dimImg) {
        ctx.globalAlpha = alpha * (dimImg ? chargeBlend : (0.45 + 0.55 * chargeBlend));
        ctx.drawImage(brightImg, x, y, s, s);
    }
    ctx.restore();
}

/* ==========================================================================
   3. RUNTIME VFX POOLS
   ========================================================================== */
const vfx = {
    time: 0,
    snapSparks: [],         // Square pixel sparks burst on 1.18s Clamp Snap
    uplinks: new Map(),     // killer -> active Lv.5 Transfer Beat uplink beam
    originPings: [],        // Expanding chrome pings at clamped corpse badges
    rigs: new Map(),        // killer -> Lv.5 Riot Overwatch / Lockdown Protocol rig
    wakePips: [],           // Trailing red/blue strobe pixel pips behind operative
    banner: null            // Synced 3-zone bottom-left kill banner
};

let cachedBannerAnchor = null;
if (typeof window !== "undefined") {
    window.addEventListener("resize", () => { cachedBannerAnchor = null; });
}

export function resetRoundHardCaughtVFX() {
    vfx.snapSparks.length = 0;
    vfx.uplinks.clear();
    vfx.originPings.length = 0;
    vfx.rigs.clear();
    vfx.wakePips.length = 0;
    vfx.banner = null;
}

/* ==========================================================================
   4. FINISHER DATA BUILDER (CALLED FROM state.js -> triggerStreakKillShowcase)
   ========================================================================== */
export function buildHardCaughtFinisherData(attacker, victim, opts = {}) {
    preloadHardCaughtBadges("./");

    const isPlayerKill = Boolean(opts.isPlayerKill);
    const isPracticeMode = Boolean(opts.isPracticeMode);
    const isUsingHardBadge = opts.isUsingHardBadge !== false;
    const isEligibleLiveMatch = !isPracticeMode && opts.isEligibleDifficulty !== false;

    const prevKills = savedCaughtKills;
    const expGain = Math.max(1, Math.floor(Number(opts.badgeKillExp) || 1));

    if (isPlayerKill && isUsingHardBadge && isEligibleLiveMatch) {
        savedCaughtKills += expGain;
        persistCaughtKills(savedCaughtKills);
    }

    let tier = getTierFromKills(savedCaughtKills);
    if (!isPlayerKill && opts.botShowcaseTier) {
        tier = Math.max(1, Math.min(5, opts.botShowcaseTier));
    } else if (isPracticeMode && practiceTierOverride >= 1 && practiceTierOverride <= 5) {
        tier = practiceTierOverride;
    }

    const instantStage2 = Boolean(opts.instantStage2) && tier >= 5;
    const anchorAngles = [Math.PI * 0.25, Math.PI * 0.75, Math.PI * 1.25, Math.PI * 1.75];

    if (isPlayerKill) {
        const stats = getHardCaughtStats();
        const targetKills = tier < 5 ? TIER_THRESHOLDS[tier] : null;
        vfx.banner = {
            startTime: vfx.time,
            tier,
            prevKills: isPracticeMode ? 0 : prevKills,
            nextKills: isPracticeMode ? 0 : stats.kills,
            prevReq: stats.prevReq,
            targetKills,
            expGain,
            mutated: Boolean(opts.instantStage2),
            killerName: String(opts.killerName || attacker?.name || "YOU"),
            isHeadshot: Boolean(opts.isHeadshot)
        };
    }

    return {
        hardCaught: {
            tier,
            instantStage2,
            killer: attacker || null,
            anchorAngles,
            snapped: false,
            uplinkLaunched: false
        }
    };
}

/* ==========================================================================
   5. LV.5 UPLINK & RIOT OVERWATCH / LOCKDOWN PROTOCOL CONTROLLERS
   ========================================================================== */
function createOverwatchNodes(killer, count = 3) {
    const nodes = [];
    for (let i = 0; i < count; i++) {
        nodes.push({
            baseOffset: (i * Math.PI * 2) / count,
            isRed: i % 2 === 0,
            rotorAngle: (i * Math.PI) / count,
            trail: [],
            x: killer.x,
            y: killer.y,
            depth: 0
        });
    }
    return nodes;
}

function spawnSnapSparks(x, y, tier) {
    const count = 10 + tier * 2;
    const palette = ["#ef4444", "#3b82f6", "#f8fafc", "#cbd5e1"];
    for (let i = 0; i < count; i++) {
        const ang = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.35;
        const spd = 48 + Math.random() * 72;
        vfx.snapSparks.push({
            x,
            y,
            vx: Math.cos(ang) * spd,
            vy: Math.sin(ang) * spd,
            size: Math.random() < 0.45 ? 3.5 : 2.5,
            color: palette[i % palette.length],
            life: 0.34 + Math.random() * 0.22,
            maxLife: 0.56
        });
    }
    if (vfx.snapSparks.length > 48) {
        vfx.snapSparks.splice(0, vfx.snapSparks.length - 48);
    }
}

function launchLv5Uplink(originX, originY, killer, forceStage2 = false) {
    if (!killer) return;
    const existing = vfx.rigs.get(killer);
    const hadExistingRig = Boolean(existing && existing.remaining > 0.2);
    const isMultiKill = Boolean(forceStage2) || hadExistingRig;

    vfx.originPings.push({
        x: originX,
        y: originY,
        elapsed: 0,
        dur: 0.45
    });
    if (vfx.originPings.length > 8) vfx.originPings.shift();

    vfx.uplinks.set(killer, {
        killer,
        elapsed: 0,
        isMultiKill,
        hadExistingRig,
        deployed: false
    });
}

function deployOrUpgradeRig(killer, isMultiKill, hadExistingRig) {
    if (!killer) return;
    const existing = vfx.rigs.get(killer);

    if (!existing) {
        if (isMultiKill) {
            // Permanent DOOM Mutation instant Lv.5 Stage 2: expand smoothly from center into 6-beacon Lockdown Protocol
            vfx.rigs.set(killer, {
                stage: 2,
                mode: "SHUTTER_EXPAND",
                modeElapsed: 0,
                remaining: LV5_TIMING.STAGE2_HOLD,
                radius: 0,
                alpha: 0,
                collapseScale: 0.25,
                outerAngle: 0,
                innerAngle: 0,
                lockdownIntensity: 0,
                shutterFlash: 1.0,
                nodes: createOverwatchNodes(killer, 6)
            });
        } else {
            // Standard Kill #1: Stage 1 Riot Overwatch (3 beacons)
            vfx.rigs.set(killer, {
                stage: 1,
                mode: "DEPLOY",
                modeElapsed: 0,
                remaining: LV5_TIMING.STAGE1_HOLD,
                radius: 14,
                alpha: 0,
                collapseScale: 1.0,
                outerAngle: 0,
                innerAngle: 0,
                lockdownIntensity: 0,
                shutterFlash: 0.65,
                nodes: createOverwatchNodes(killer, 3)
            });
        }
    } else if (isMultiKill || hadExistingRig) {
        // Multi-Kill upgrade: smoothly collapse inward to center -> brief pause -> emerge as Stage 2
        existing.contractStartRadius = existing.radius;
        existing.contractStartLockdown = existing.lockdownIntensity || 0;
        existing.mode = "SHUTTER_CONTRACT";
        existing.modeElapsed = 0;
        existing.remaining = LV5_TIMING.STAGE2_HOLD;
        existing.shutterFlash = 0.85;
    } else {
        existing.remaining = Math.max(existing.remaining, LV5_TIMING.STAGE1_HOLD);
    }
}

/* ==========================================================================
   6. MAIN PER-FRAME UPDATE (CALLED FROM game-render.js)
   ========================================================================== */
export function updateHardCaught(dt) {
    const effDt = Math.min(0.05, Math.max(0.001, dt || 0.016));
    vfx.time += effDt;

    // 1. Update Snap Sparks
    for (let i = vfx.snapSparks.length - 1; i >= 0; i--) {
        const sp = vfx.snapSparks[i];
        sp.life -= effDt;
        if (sp.life <= 0) {
            vfx.snapSparks.splice(i, 1);
            continue;
        }
        sp.x += sp.vx * effDt;
        sp.y += sp.vy * effDt;
        sp.vx *= Math.pow(0.16, effDt);
        sp.vy *= Math.pow(0.16, effDt);
    }

    // 2. Update Origin Chrome Pings
    for (let i = vfx.originPings.length - 1; i >= 0; i--) {
        const p = vfx.originPings[i];
        p.elapsed += effDt;
        if (p.elapsed >= p.dur) vfx.originPings.splice(i, 1);
    }

    // 3. Update Lv.5 Transfer Beat Uplinks (persist naturally even if killer is dead)
    for (const [killer, up] of vfx.uplinks.entries()) {
        if (!killer) {
            vfx.uplinks.delete(killer);
            continue;
        }
        up.elapsed += effDt;
        if (!up.deployed && up.elapsed >= LV5_TIMING.LOCK_CONFIRM_END) {
            up.deployed = true;
            deployOrUpgradeRig(killer, up.isMultiKill, up.hadExistingRig);
        }
        if (up.elapsed >= LV5_TIMING.LOCK_CONFIRM_END + 0.26) {
            vfx.uplinks.delete(killer);
        }
    }

    // 4. Update Lv.5 Riot Overwatch / Lockdown Protocol Rigs (persist & decay naturally on death)
    for (const [killer, rig] of vfx.rigs.entries()) {
        if (!killer || rig.remaining <= 0) {
            vfx.rigs.delete(killer);
            continue;
        }

        rig.modeElapsed += effDt;
        rig.remaining -= effDt;
        if (rig.shutterFlash > 0) {
            rig.shutterFlash = Math.max(0, rig.shutterFlash - effDt * 3.2);
        }

        let speedMult = 1.0;

        if (rig.mode === "DEPLOY") {
            const t = clamp01(rig.modeElapsed / 0.36);
            rig.radius = lerp(14, 32, easeOutBack(t));
            rig.alpha = easeOutCubic(t);
            rig.collapseScale = 1.0;
            rig.lockdownIntensity = 0;
            if (t >= 1) {
                rig.mode = "OVERWATCH";
                rig.modeElapsed = 0;
            }
        } else if (rig.mode === "OVERWATCH") {
            rig.radius = 32;
            rig.alpha = 1;
            rig.collapseScale = 1.0;
            rig.lockdownIntensity = 0;
        } else if (rig.mode === "SHUTTER_CONTRACT") {
            const t = clamp01(rig.modeElapsed / LV5_TIMING.SHUTTER_CONTRACT_END);
            const e = easeInOutCubic(t);
            rig.radius = lerp(rig.contractStartRadius ?? 32, 0, e);
            rig.collapseScale = lerp(1.0, 0.2, e);
            rig.alpha = 1 - easeInCubic(t);
            rig.lockdownIntensity = lerp(rig.contractStartLockdown ?? 0, 0, e);
            speedMult = lerp(1.0, 2.4, e);
            if (t >= 1) {
                rig.mode = "SHUTTER_PAUSE";
                rig.modeElapsed = 0;
                rig.radius = 0;
                rig.alpha = 0;
                rig.collapseScale = 0.2;
                rig.shutterFlash = 0.9;
                for (let n = 0; n < rig.nodes.length; n++) rig.nodes[n].trail.length = 0;
            }
        } else if (rig.mode === "SHUTTER_PAUSE") {
            rig.radius = 0;
            rig.alpha = 0;
            rig.collapseScale = 0.2;
            rig.lockdownIntensity = 0;
            speedMult = 0;
            const pauseDur = LV5_TIMING.SHUTTER_PAUSE_END - LV5_TIMING.SHUTTER_CONTRACT_END;
            if (rig.modeElapsed >= pauseDur) {
                rig.stage = 2;
                rig.mode = "SHUTTER_EXPAND";
                rig.modeElapsed = 0;
                rig.shutterFlash = 1.0;
                rig.nodes = createOverwatchNodes(killer, 6);
            }
        } else if (rig.mode === "SHUTTER_EXPAND") {
            const expDur = LV5_TIMING.SHUTTER_EXPAND_END - LV5_TIMING.SHUTTER_PAUSE_END;
            const t = clamp01(rig.modeElapsed / expDur);
            const e = easeOutCubic(t);
            rig.radius = lerp(0, 38, easeOutBack(t));
            rig.collapseScale = lerp(0.25, 1.0, e);
            rig.alpha = e;
            rig.lockdownIntensity = e;
            speedMult = lerp(2.5, 2.1, e);
            if (t >= 1) {
                rig.mode = "LOCKDOWN";
                rig.modeElapsed = 0;
            }
        } else if (rig.mode === "LOCKDOWN") {
            rig.radius = 38;
            rig.alpha = 1;
            rig.collapseScale = 1.0;
            rig.lockdownIntensity = 1;
            speedMult = 2.1;
        }

        if (rig.remaining < 0.85) {
            rig.alpha *= clamp01(rig.remaining / 0.85);
        }

        rig.outerAngle += effDt * 1.95 * speedMult;
        rig.innerAngle -= effDt * 2.55 * speedMult;

        const maxTrail = rig.stage >= 2 ? 16 : 8;
        const rotorSpeed = rig.stage >= 2 ? 15.5 : 8.5;
        for (let i = 0; i < rig.nodes.length; i++) {
            const nd = rig.nodes[i];
            const ang = rig.outerAngle + nd.baseOffset;
            nd.x = killer.x + Math.cos(ang) * rig.radius;
            nd.y = killer.y + Math.sin(ang) * rig.radius * 0.68;
            nd.depth = Math.sin(ang);
            nd.rotorAngle += effDt * rotorSpeed * (i % 2 === 0 ? 1 : -1);

            if (rig.alpha > 0.05) {
                nd.trail.push({ x: nd.x, y: nd.y });
                if (nd.trail.length > maxTrail) nd.trail.shift();
            }
        }

        // Trailing red/blue strobe pixel pips behind operative during Stage 2 Lockdown Protocol
        if (rig.lockdownIntensity > 0.35 && Math.random() < effDt * 24 && vfx.wakePips.length < 36) {
            const backAng = (killer.angle || 0) + Math.PI + (Math.random() - 0.5) * 0.72;
            const spd = 28 + Math.random() * 32;
            vfx.wakePips.push({
                killer,
                x: killer.x + Math.cos(backAng) * 20 + (Math.random() - 0.5) * 10,
                y: killer.y + Math.sin(backAng) * 20 + (Math.random() - 0.5) * 10,
                vx: Math.cos(backAng) * spd,
                vy: Math.sin(backAng) * spd,
                size: Math.random() < 0.5 ? 3 : 2,
                isRed: Math.random() < 0.5,
                life: 0.45 + Math.random() * 0.25,
                maxLife: 0.70
            });
        }
    }

    // 5. Update backward wake pips
    for (let i = vfx.wakePips.length - 1; i >= 0; i--) {
        const p = vfx.wakePips[i];
        p.life -= effDt;
        if (p.life <= 0) {
            vfx.wakePips.splice(i, 1);
            continue;
        }
        p.x += p.vx * effDt;
        p.y += p.vy * effDt;
        p.vx *= Math.pow(0.32, effDt);
        p.vy *= Math.pow(0.32, effDt);
    }

    if (vfx.banner && (vfx.time - vfx.banner.startTime) >= CAUGHT_TIMING.TOTAL) {
        vfx.banner = null;
    }
}

/* ==========================================================================
   7. WORLD-SPACE CORPSE FINISHER (PERIMETER LOCK -> WINCH -> CLAMP SNAP)
   ========================================================================== */
export function renderHardCaughtFinisher(ctx, f, nowSec, visAlpha = 1.0) {
    const hc = f.hardCaught;
    if (!hc) return;
    preloadHardCaughtBadges("./");

    const el = nowSec - f.startTime;
    if (el < 0 || el >= CAUGHT_TIMING.TOTAL) return;

    const tier = hc.tier || 1;
    const baseX = f.x;
    const baseY = f.y;
    const badgeX = baseX;

    // Always advance Lv.5 uplink & snap triggers even if corpse is temporarily out of vision
    if (!hc.snapped && el >= CAUGHT_TIMING.SNAP_TIME) {
        hc.snapped = true;
        if (visAlpha > 0.05) spawnSnapSparks(badgeX, baseY - 54, tier);
    }
    if (tier >= 5 && !hc.uplinkLaunched && el >= CAUGHT_TIMING.UPLINK_START) {
        hc.uplinkLaunched = true;
        launchLv5Uplink(badgeX, baseY - 54, hc.killer, Boolean(hc.instantStage2));
    }
    if (visAlpha <= 0.01) return;

    const fadeOutT = el > CAUGHT_TIMING.HOLD_END
        ? clamp01((el - CAUGHT_TIMING.HOLD_END) / (CAUGHT_TIMING.TOTAL - CAUGHT_TIMING.HOLD_END))
        : 0;
    const masterAlpha = clamp01(el / 0.12) * (1 - fadeOutT) * visAlpha;

    const popEase = easeOutCubic(clamp01(el / 0.30));
    const hoverY = el >= CAUGHT_TIMING.SNAP_TIME ? Math.sin((el - CAUGHT_TIMING.SNAP_TIME) * 2.6) * 1.6 : 0;
    const badgeY = baseY - (18 + 36 * popEase) + hoverY - 8 * fadeOutT;

    ctx.save();

    // ------------------------------------------------------------------
    // BEAT 1 (0.00s - 0.42s): PERIMETER LOCK + HORIZONTAL LASER SCAN
    // ------------------------------------------------------------------
    const groundFade = el < 1.05 ? 1 : clamp01(1 - (el - 1.05) / 0.45);
    if (groundFade > 0.01) {
        const ga = groundFade * masterAlpha;
        const slamT = easeOutCubic(clamp01(el / CAUGHT_TIMING.LOCK_END));

        // Dark tactical radar disc under corpse
        const discG = ctx.createRadialGradient(baseX, baseY, 4, baseX, baseY, 38);
        discG.addColorStop(0.0, `rgba(15, 23, 42, ${(0.44 * ga).toFixed(3)})`);
        discG.addColorStop(0.7, `rgba(30, 41, 59, ${(0.28 * ga).toFixed(3)})`);
        discG.addColorStop(1.0, "rgba(15, 23, 42, 0)");
        ctx.fillStyle = discG;
        ctx.beginPath();
        ctx.ellipse(baseX, baseY, 38, 24, 0, 0, Math.PI * 2);
        ctx.fill();

        // Dark-outlined chrome containment ring
        const ringRx = lerp(38, 29, slamT);
        const ringRy = ringRx * 0.62;
        ctx.strokeStyle = `rgba(9, 13, 22, ${(0.82 * ga).toFixed(3)})`;
        ctx.lineWidth = 4.2;
        ctx.beginPath();
        ctx.ellipse(baseX, baseY, ringRx, ringRy, 0, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = `rgba(226, 232, 240, ${(0.88 * ga).toFixed(3)})`;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.ellipse(baseX, baseY, ringRx, ringRy, 0, 0, Math.PI * 2);
        ctx.stroke();

        // 4 Heavy gunmetal-and-chrome containment brackets slamming inward
        const bDist = lerp(50, 29, slamT);
        const bLen = 8;
        const corners = [[-1, -1], [1, -1], [-1, 1], [1, 1]];
        for (let pass = 0; pass < 2; pass++) {
            ctx.strokeStyle = pass === 0
                ? `rgba(9, 13, 22, ${(0.88 * ga).toFixed(3)})`
                : `rgba(241, 245, 249, ${(0.95 * ga).toFixed(3)})`;
            ctx.lineWidth = pass === 0 ? 4.0 : 1.9;
            for (let c = 0; c < corners.length; c++) {
                const sx = corners[c][0];
                const sy = corners[c][1];
                const cx = baseX + sx * bDist;
                const cy = baseY + sy * (bDist * 0.65);
                ctx.beginPath();
                ctx.moveTo(cx, cy - sy * bLen * 0.8);
                ctx.lineTo(cx, cy);
                ctx.lineTo(cx - sx * bLen, cy);
                ctx.stroke();
            }
        }

        // Crisp horizontal red laser scan bar sweeping across the body (0.08s - 0.42s)
        if (el >= 0.08 && el <= CAUGHT_TIMING.LOCK_END) {
            const scanT = (el - 0.08) / (CAUGHT_TIMING.LOCK_END - 0.08);
            const scanY = lerp(baseY - 18, baseY + 18, easeInOutCubic(scanT));
            const scanA = Math.sin(scanT * Math.PI) * 0.92 * ga;

            ctx.strokeStyle = `rgba(239, 68, 68, ${(scanA * 0.45).toFixed(3)})`;
            ctx.lineWidth = 5.0;
            ctx.beginPath();
            ctx.moveTo(baseX - 28, scanY); ctx.lineTo(baseX + 28, scanY);
            ctx.stroke();

            ctx.strokeStyle = `rgba(254, 202, 202, ${scanA.toFixed(3)})`;
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.moveTo(baseX - 28, scanY); ctx.lineTo(baseX + 28, scanY);
            ctx.stroke();
        }
    }

    // ------------------------------------------------------------------
    // BEAT 2 (0.42s - 1.02s): 4 STEEL WINCH CHAINS / LASER TETHERS
    // ------------------------------------------------------------------
    if (el >= CAUGHT_TIMING.LOCK_END && el < CAUGHT_TIMING.WINCH_END) {
        const wt = (el - CAUGHT_TIMING.LOCK_END) / (CAUGHT_TIMING.WINCH_END - CAUGHT_TIMING.LOCK_END);
        const extendT = easeOutCubic(clamp01(wt / 0.48));
        const retractT = wt > 0.72 ? easeInCubic(clamp01((wt - 0.72) / 0.28)) : 0;
        const chainAlpha = (1 - retractT * 0.85) * masterAlpha;

        for (let i = 0; i < hc.anchorAngles.length; i++) {
            const ang = hc.anchorAngles[i];
            const gx = baseX + Math.cos(ang) * 29;
            const gy = baseY + Math.sin(ang) * 18;

            const headX = lerp(gx, badgeX, extendT);
            const headY = lerp(gy, badgeY, extendT);
            const tailX = lerp(gx, badgeX, retractT);
            const tailY = lerp(gy, badgeY, retractT);

            // Dark steel outline
            ctx.strokeStyle = `rgba(9, 13, 22, ${(0.78 * chainAlpha).toFixed(3)})`;
            ctx.lineWidth = 3.8;
            ctx.beginPath();
            ctx.moveTo(tailX, tailY); ctx.lineTo(headX, headY);
            ctx.stroke();

            // Chrome chain link core (dashed)
            ctx.strokeStyle = `rgba(226, 232, 240, ${(0.90 * chainAlpha).toFixed(3)})`;
            ctx.lineWidth = 1.8;
            ctx.setLineDash([4, 3]);
            ctx.lineDashOffset = -el * 38;
            ctx.beginPath();
            ctx.moveTo(tailX, tailY); ctx.lineTo(headX, headY);
            ctx.stroke();
            ctx.setLineDash([]);

            // Red/blue tactical tension spark sliding up the winch chain
            if (wt < 0.85) {
                const sparkU = (wt * 1.45) % 1.0;
                const sx = lerp(tailX, headX, sparkU);
                const sy = lerp(tailY, headY, sparkU);
                ctx.fillStyle = i % 2 === 0
                    ? `rgba(239, 68, 68, ${(0.95 * chainAlpha).toFixed(3)})`
                    : `rgba(59, 130, 246, ${(0.95 * chainAlpha).toFixed(3)})`;
                ctx.fillRect(Math.round(sx - 2), Math.round(sy - 2), 4, 4);
            }
        }
    }

    // ------------------------------------------------------------------
    // BEAT 3 (1.05s - 1.22s): PRE-CLAMP TENSION -> MECHANICAL CLAMP SNAP
    // BEAT 4 (1.22s - 3.55s): DETENTION HOLD & CLEAN FADE
    // ------------------------------------------------------------------
    let badgeScale = 0.86 + 0.14 * popEase;
    let chargeBlend = 0.08;

    if (el < CAUGHT_TIMING.TENSION_START) {
        chargeBlend = 0.08 + 0.22 * clamp01((el - 0.42) / 0.60);
    } else if (el < CAUGHT_TIMING.SNAP_TIME) {
        const inT = (el - CAUGHT_TIMING.TENSION_START) / (CAUGHT_TIMING.SNAP_TIME - CAUGHT_TIMING.TENSION_START);
        badgeScale = lerp(1.0, 0.86, easeInOutCubic(inT));
        chargeBlend = lerp(0.30, 0.55, inT);

        // Twin chrome clamp jaws closing in from left & right around the badge
        const jawDist = lerp(34, 20, easeInCubic(inT));
        for (const side of [-1, 1]) {
            const jx = badgeX + side * jawDist;
            ctx.strokeStyle = `rgba(9, 13, 22, ${(0.88 * masterAlpha).toFixed(3)})`;
            ctx.lineWidth = 4.6;
            ctx.beginPath();
            ctx.moveTo(jx - side * 4, badgeY - 14);
            ctx.lineTo(jx, badgeY - 14);
            ctx.lineTo(jx, badgeY + 14);
            ctx.lineTo(jx - side * 4, badgeY + 14);
            ctx.stroke();

            ctx.strokeStyle = `rgba(241, 245, 249, ${(0.95 * masterAlpha).toFixed(3)})`;
            ctx.lineWidth = 2.0;
            ctx.stroke();
        }
    } else {
        const post = el - CAUGHT_TIMING.SNAP_TIME;
        chargeBlend = lerp(0.55, 1.0, easeOutCubic(clamp01(post / 0.16)));

        // Double-click mechanical snap bounce (0.86 -> 1.18 -> 0.96 -> 1.00)
        if (post < 0.12) {
            badgeScale = lerp(0.86, 1.18, easeOutCubic(post / 0.12));
        } else if (post < 0.24) {
            badgeScale = lerp(1.18, 0.96, easeInOutCubic((post - 0.12) / 0.12));
        } else if (post < 0.34) {
            badgeScale = lerp(0.96, 1.00, easeOutCubic((post - 0.24) / 0.10));
        } else {
            badgeScale = 1.00;
        }

        // Sharp red/blue siren strobe shock-ring on Clamp Snap
        if (post < 0.62) {
            const rt = post / 0.62;
            const sR = 16 + easeOutCubic(rt) * (32 + tier * 2.5);
            const isRed = Math.floor(post * 16) % 2 === 0;
            ctx.strokeStyle = isRed
                ? `rgba(239, 68, 68, ${((1 - rt) * 0.88 * masterAlpha).toFixed(3)})`
                : `rgba(59, 130, 246, ${((1 - rt) * 0.88 * masterAlpha).toFixed(3)})`;
            ctx.lineWidth = 2.6 * (1 - rt * 0.45);
            ctx.beginPath();
            ctx.arc(badgeX, badgeY, sR, 0, Math.PI * 2);
            ctx.stroke();

            ctx.strokeStyle = `rgba(248, 250, 252, ${((1 - rt) * 0.72 * masterAlpha).toFixed(3)})`;
            ctx.lineWidth = 1.2;
            ctx.beginPath();
            ctx.arc(badgeX, badgeY, sR * 0.78, 0, Math.PI * 2);
            ctx.stroke();
        }

        // Slow-sweeping tactical radar tick around detained badge
        const sweepAng = post * 2.2;
        const tickR = 32;
        ctx.strokeStyle = `rgba(148, 163, 184, ${(0.38 * masterAlpha).toFixed(3)})`;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(badgeX, badgeY, tickR, sweepAng, sweepAng + 0.95);
        ctx.stroke();
    }

    // Dark gunmetal backing disc behind badge for strong contrast on Dust2 sand
    const backR = (26 + tier * 1.8) * badgeScale;
    const bgG = ctx.createRadialGradient(badgeX, badgeY, 4, badgeX, badgeY, backR);
    bgG.addColorStop(0.0, `rgba(9, 13, 22, ${(0.52 * masterAlpha).toFixed(3)})`);
    bgG.addColorStop(0.65, `rgba(30, 41, 59, ${(0.24 * masterAlpha).toFixed(3)})`);
    bgG.addColorStop(1.0, "rgba(15, 23, 42, 0)");
    ctx.fillStyle = bgG;
    ctx.beginPath();
    ctx.arc(badgeX, badgeY, backR, 0, Math.PI * 2);
    ctx.fill();

    // Alternating red/blue siren backlight glow after Clamp Snap
    if (el >= CAUGHT_TIMING.SNAP_TIME) {
        const isRed = Math.floor(vfx.time * 7.5) % 2 === 0;
        const srG = ctx.createRadialGradient(badgeX, badgeY, 3, badgeX, badgeY, backR * 0.92);
        srG.addColorStop(0.0, isRed
            ? `rgba(239, 68, 68, ${(0.28 * masterAlpha).toFixed(3)})`
            : `rgba(59, 130, 246, ${(0.28 * masterAlpha).toFixed(3)})`);
        srG.addColorStop(1.0, "rgba(0, 0, 0, 0)");
        ctx.fillStyle = srG;
        ctx.beginPath();
        ctx.arc(badgeX, badgeY, backR * 0.92, 0, Math.PI * 2);
        ctx.fill();
    }

    // Draw PNG Badge Sprite (dimmed -> full chrome brightness on snap)
    const drawSz = Math.round((56 + tier * 1.4) * badgeScale);
    drawCaughtBadgeSprite(ctx, tier, badgeX, badgeY, drawSz, chargeBlend, masterAlpha);

    ctx.restore();
}

/* ==========================================================================
   8. WORLD-SPACE FINISHER OVERLAY: SNAP SPARKS & ORIGIN CHROME PINGS
   ========================================================================== */
export function renderHardCaughtUplink(ctx, getPointAlphaFn = null) {
    // 1. Segmented chrome uplink pings expanding from clamped corpse badges
    for (let i = 0; i < vfx.originPings.length; i++) {
        const p = vfx.originPings[i];
        const pVis = getPointAlphaFn ? clamp01(getPointAlphaFn(p.x, p.y)) : 1.0;
        if (pVis <= 0.01) continue;
        const pt = clamp01(p.elapsed / p.dur);
        const pr = 18 + easeOutCubic(pt) * 44;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.strokeStyle = `rgba(226, 232, 240, ${((1 - pt) * 0.85 * pVis).toFixed(3)})`;
        ctx.lineWidth = 2.0;
        ctx.setLineDash([8, 6]);
        ctx.beginPath();
        ctx.arc(0, 0, pr, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
    }

    // 2. Square pixel snap sparks with crisp dark borders
    for (let i = 0; i < vfx.snapSparks.length; i++) {
        const sp = vfx.snapSparks[i];
        const sVis = getPointAlphaFn ? clamp01(getPointAlphaFn(sp.x, sp.y)) : 1.0;
        if (sVis <= 0.01) continue;
        const sa = clamp01(sp.life / sp.maxLife) * sVis;
        ctx.save();
        ctx.globalAlpha = sa;
        ctx.fillStyle = "#090d16";
        ctx.fillRect(Math.round(sp.x - sp.size * 0.5 - 0.8), Math.round(sp.y - sp.size * 0.5 - 0.8), sp.size + 1.6, sp.size + 1.6);
        ctx.fillStyle = sp.color;
        ctx.fillRect(Math.round(sp.x - sp.size * 0.5), Math.round(sp.y - sp.size * 0.5), sp.size, sp.size);
        ctx.restore();
    }
}

/* ==========================================================================
   9. LV.5 KILLER LAYERS: UPLINK BEAM + RIOT OVERWATCH & LOCKDOWN PROTOCOL
   (isFront = false drawn behind operative; isFront = true drawn in front)
   ========================================================================== */
function renderEntityUplink(ctx, entity, isFront, visAlpha = 1.0) {
    const up = vfx.uplinks.get(entity);
    if (!up || !entity || visAlpha <= 0.01 || !Number.isFinite(entity.x) || !Number.isFinite(entity.y)) return;

    const el = up.elapsed;
    const opX = entity.x;
    const opY = entity.y;

    const descT = easeOutCubic(clamp01(el / LV5_TIMING.BEAM_DESCENT_END));
    const fadeOut = el > LV5_TIMING.LOCK_CONFIRM_END
        ? easeInCubic(clamp01((el - LV5_TIMING.LOCK_CONFIRM_END) / 0.25))
        : 0;
    const bAlpha = (1 - fadeOut) * visAlpha;
    if (bAlpha <= 0.01) return;

    const beamTopY = opY - 460;
    const beamBotY = lerp(beamTopY, opY + 14, descT);
    const isRed = Math.floor(el * 20) % 2 === 0;

    ctx.save();

    if (!isFront) {
        const colW = lerp(18, 22, descT) * (1 - fadeOut * 0.5);
        const g = ctx.createLinearGradient(opX - colW, 0, opX + colW, 0);
        g.addColorStop(0.0, "rgba(15, 23, 42, 0)");
        g.addColorStop(0.32, isRed
            ? `rgba(239, 68, 68, ${(0.22 * bAlpha).toFixed(3)})`
            : `rgba(59, 130, 246, ${(0.22 * bAlpha).toFixed(3)})`);
        g.addColorStop(0.50, `rgba(248, 250, 252, ${(0.34 * bAlpha).toFixed(3)})`);
        g.addColorStop(0.68, isRed
            ? `rgba(59, 130, 246, ${(0.22 * bAlpha).toFixed(3)})`
            : `rgba(239, 68, 68, ${(0.22 * bAlpha).toFixed(3)})`);
        g.addColorStop(1.0, "rgba(15, 23, 42, 0)");

        ctx.fillStyle = g;
        ctx.fillRect(opX - colW, beamTopY, colW * 2, Math.max(0, beamBotY - beamTopY));

        const lineG = ctx.createLinearGradient(opX, beamTopY, opX, beamBotY);
        lineG.addColorStop(0.0, "rgba(255, 255, 255, 0)");
        lineG.addColorStop(0.25, isRed
            ? `rgba(239, 68, 68, ${(0.72 * bAlpha).toFixed(3)})`
            : `rgba(59, 130, 246, ${(0.72 * bAlpha).toFixed(3)})`);
        lineG.addColorStop(1.0, isRed
            ? `rgba(239, 68, 68, ${(0.78 * bAlpha).toFixed(3)})`
            : `rgba(59, 130, 246, ${(0.78 * bAlpha).toFixed(3)})`);
        ctx.strokeStyle = lineG;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(opX, beamTopY);
        ctx.lineTo(opX, beamBotY);
        ctx.stroke();
    } else {
        // Horizontal descending scan bars
        if (el < LV5_TIMING.BEAM_DESCENT_END + 0.08) {
            for (let k = 0; k < 2; k++) {
                const barY = beamBotY - k * 36;
                if (barY < beamTopY) continue;
                ctx.strokeStyle = `rgba(9, 13, 22, ${(0.85 * bAlpha).toFixed(3)})`;
                ctx.lineWidth = 3.2;
                ctx.beginPath(); ctx.moveTo(opX - 24, barY); ctx.lineTo(opX + 24, barY); ctx.stroke();

                ctx.strokeStyle = `rgba(241, 245, 249, ${(0.92 * bAlpha).toFixed(3)})`;
                ctx.lineWidth = 1.4;
                ctx.beginPath(); ctx.moveTo(opX - 24, barY); ctx.lineTo(opX + 24, barY); ctx.stroke();
            }
        }

        // Target-acquired crosshair confirmation ring (0.40s - 0.62s)
        if (el >= LV5_TIMING.BEAM_DESCENT_END) {
            const cT = clamp01((el - LV5_TIMING.BEAM_DESCENT_END) / (LV5_TIMING.LOCK_CONFIRM_END - LV5_TIMING.BEAM_DESCENT_END));
            const lockR = lerp(38, 24, easeOutCubic(cT));

            ctx.strokeStyle = `rgba(9, 13, 22, ${(0.85 * bAlpha).toFixed(3)})`;
            ctx.lineWidth = 3.6;
            ctx.beginPath(); ctx.arc(opX, opY, lockR, 0, Math.PI * 2); ctx.stroke();

            ctx.strokeStyle = isRed
                ? `rgba(239, 68, 68, ${(0.95 * bAlpha).toFixed(3)})`
                : `rgba(59, 130, 246, ${(0.95 * bAlpha).toFixed(3)})`;
            ctx.lineWidth = 1.6;
            ctx.beginPath(); ctx.arc(opX, opY, lockR, 0, Math.PI * 2); ctx.stroke();

            for (let i = 0; i < 4; i++) {
                const a = i * Math.PI * 0.5;
                ctx.strokeStyle = `rgba(248, 250, 252, ${(0.95 * bAlpha).toFixed(3)})`;
                ctx.lineWidth = 1.8;
                ctx.beginPath();
                ctx.moveTo(opX + Math.cos(a) * (lockR - 6), opY + Math.sin(a) * (lockR - 6));
                ctx.lineTo(opX + Math.cos(a) * (lockR + 5), opY + Math.sin(a) * (lockR + 5));
                ctx.stroke();
            }
        }
    }

    ctx.restore();
}

function drawSegmentedRingHalf(ctx, cx, cy, rx, ry, rotOffset, segments, isFront, mainColor, accentColor, alpha, lw) {
    if (alpha <= 0.01 || rx <= 2) return;
    const span = (Math.PI * 2) / segments;
    const gap = 0.24;

    for (let i = 0; i < segments; i++) {
        const rawStart = rotOffset + i * span + gap * 0.5;
        const rawEnd = rotOffset + (i + 1) * span - gap * 0.5;
        const mid = (rawStart + rawEnd) * 0.5;
        const segFront = Math.sin(mid) >= 0;
        if (segFront !== isFront) continue;

        ctx.strokeStyle = `rgba(9, 13, 22, ${(0.82 * alpha).toFixed(3)})`;
        ctx.lineWidth = lw + 2.4;
        ctx.beginPath();
        ctx.ellipse(cx, cy, rx, ry, 0, rawStart, rawEnd);
        ctx.stroke();

        ctx.strokeStyle = i % 2 === 0 ? mainColor : accentColor;
        ctx.globalAlpha = alpha;
        ctx.lineWidth = lw;
        ctx.beginPath();
        ctx.ellipse(cx, cy, rx, ry, 0, rawStart, rawEnd);
        ctx.stroke();
        ctx.globalAlpha = 1.0;
    }
}

export function renderCaughtPossessionLayer(ctx, entity, isFront, visAlpha = 1.0) {
    if (!entity || visAlpha <= 0.01) return;

    // Back pass draws uplink column behind operative; front pass draws rig then crosshair confirmation in front
    if (!isFront) {
        renderEntityUplink(ctx, entity, false, visAlpha);
    }

    const rig = vfx.rigs.get(entity);
    if (rig && (rig.alpha > 0.01 || rig.shutterFlash > 0.02)) {
        const opX = entity.x;
        const opY = entity.y;
        const alpha = rig.alpha * visAlpha;
        const lockdown = rig.lockdownIntensity;
        const curR = rig.radius;

        ctx.save();

        // 1. BACK LAYER ONLY: Holographic Riot-Shield Chevron Wake + Trailing Strobe Pips
        if (!isFront && lockdown > 0.02) {
            const backAng = (entity.angle || 0) + Math.PI;
            const wAlpha = lockdown * alpha;

            ctx.save();
            ctx.translate(opX, opY);
            ctx.rotate(backAng);

            for (let c = 0; c < 4; c++) {
                const pulse = 0.65 + 0.35 * Math.sin(vfx.time * 7.5 - c * 1.15);
                const dist = 24 + c * 12 + Math.sin(vfx.time * 5.0 - c) * 2.0;
                const halfH = 16 + c * 3.0;
                const cAlpha = (1 - c * 0.19) * pulse * wAlpha;

                ctx.fillStyle = c === 1
                    ? `rgba(239, 68, 68, ${(0.18 * cAlpha).toFixed(3)})`
                    : (c === 2
                        ? `rgba(59, 130, 246, ${(0.20 * cAlpha).toFixed(3)})`
                        : `rgba(226, 232, 240, ${(0.18 * cAlpha).toFixed(3)})`);
                ctx.beginPath();
                ctx.moveTo(dist - 5, -halfH);
                ctx.lineTo(dist + 7, 0);
                ctx.lineTo(dist - 5, halfH);
                ctx.lineTo(dist - 1, 0);
                ctx.closePath();
                ctx.fill();

                ctx.strokeStyle = `rgba(9, 13, 22, ${(0.72 * cAlpha).toFixed(3)})`;
                ctx.lineWidth = 3.4;
                ctx.beginPath();
                ctx.moveTo(dist - 5, -halfH);
                ctx.lineTo(dist + 7, 0);
                ctx.lineTo(dist - 5, halfH);
                ctx.stroke();

                const col = (c === 0 || c === 3) ? "#e2e8f0" : (c === 1 ? "#ef4444" : "#3b82f6");
                ctx.strokeStyle = col;
                ctx.globalAlpha = cAlpha * 0.92;
                ctx.lineWidth = 1.7;
                ctx.beginPath();
                ctx.moveTo(dist - 5, -halfH);
                ctx.lineTo(dist + 7, 0);
                ctx.lineTo(dist - 5, halfH);
                ctx.stroke();
                ctx.globalAlpha = 1.0;
            }
            ctx.restore();

            for (let i = 0; i < vfx.wakePips.length; i++) {
                const p = vfx.wakePips[i];
                if (p.killer !== entity) continue;
                const pa = clamp01(p.life / p.maxLife) * 0.92 * alpha;
                ctx.fillStyle = "#090d16";
                ctx.fillRect(Math.round(p.x - p.size * 0.5 - 1), Math.round(p.y - p.size * 0.5 - 1), p.size + 2, p.size + 2);
                ctx.fillStyle = p.isRed
                    ? `rgba(239, 68, 68, ${pa.toFixed(3)})`
                    : `rgba(59, 130, 246, ${pa.toFixed(3)})`;
                ctx.fillRect(Math.round(p.x - p.size * 0.5), Math.round(p.y - p.size * 0.5), p.size, p.size);
            }
        }

        // 2. Shutter Snap Flash Ring
      if (isFront && rig.shutterFlash > 0.02) {
          const sf = rig.shutterFlash * visAlpha;
            const flashR = rig.mode === "SHUTTER_EXPAND" ? lerp(6, 46, 1 - sf) : 14;
            const isRed = Math.floor(vfx.time * 24) % 2 === 0;
            ctx.strokeStyle = isRed
                ? `rgba(239, 68, 68, ${(0.88 * sf).toFixed(3)})`
                : `rgba(59, 130, 246, ${(0.88 * sf).toFixed(3)})`;
            ctx.lineWidth = 2.6 * sf;
            ctx.beginPath(); ctx.arc(opX, opY, flashR, 0, Math.PI * 2); ctx.stroke();

            ctx.strokeStyle = `rgba(248, 250, 252, ${(0.90 * sf).toFixed(3)})`;
            ctx.lineWidth = 1.4;
            ctx.beginPath(); ctx.arc(opX, opY, flashR * 0.84, 0, Math.PI * 2); ctx.stroke();
        }

        // 3. Segmented Chrome Tactical Ring(s) — depth-sorted back / front
        const outerAccent = rig.stage >= 2 ? "#ef4444" : "#94a3b8";
        drawSegmentedRingHalf(
            ctx, opX, opY, curR, curR * 0.68, rig.outerAngle, 6, isFront,
            "#e2e8f0", outerAccent, alpha * 0.90, rig.stage >= 2 ? 2.0 : 1.7
        );

        if (lockdown > 0.05) {
            const inR = curR * 0.78;
            drawSegmentedRingHalf(
                ctx, opX, opY, inR, inR * 0.68, rig.innerAngle, 4, isFront,
                "#3b82f6", "#cbd5e1", alpha * lockdown * 0.88, 1.6
            );
        }

        // 4. Orbiting Circular Popping Police Car Alarm/Siren Beacons (3 in Stage 1, 6 in Stage 2)
        const isStage2 = rig.stage >= 2;
        const beatFreq = isStage2 ? 7.5 : 4.2;
        const collapseScale = rig.collapseScale ?? 1.0;

        for (let i = 0; alpha > 0.01 && i < rig.nodes.length; i++) {
            const nd = rig.nodes[i];
            const ndFront = nd.depth >= 0;
            if (ndFront !== isFront) continue;

            const isRed = nd.isRed;
            const mainHex = isRed ? "#f87171" : "#60a5fa";
            const deepHex = isRed ? "#dc2626" : "#2563eb";
            const hotHex = isRed ? "#fee2e2" : "#dbeafe";
            const midHex = isRed ? "#fca5a5" : "#93c5fd";
            const strobeRGBA = isRed ? "rgba(248, 113, 113," : "rgba(96, 165, 250,";
            const softRingRGBA = isRed ? "rgba(252, 165, 165," : "rgba(147, 197, 253,";

            // Alternating police siren beat & snappy pop envelope
            const phase = (vfx.time * beatFreq + (isRed ? 0.0 : 0.5)) % 1.0;
            let pop = 0;
            if (phase < 0.16) {
                pop = easeOutCubic(phase / 0.16);
            } else if (phase < 0.56) {
                pop = 1 - easeOutCubic((phase - 0.16) / 0.40);
            }

            // Smooth circular dotted red/blue light wake behind each orbiting beacon
            if (nd.trail.length > 1) {
                const step = isStage2 ? 1 : 2;
                for (let t = 0; t < nd.trail.length - 1; t += step) {
                    const pt = nd.trail[t];
                    const frac = (t + 1) / nd.trail.length;
                    const dotR = (isStage2 ? 1.8 : 1.4) * (0.45 + 0.55 * frac);
                    ctx.fillStyle = `${strobeRGBA} ${(frac * (0.18 + 0.12 * pop) * alpha).toFixed(3)})`;
                    ctx.beginPath();
                    ctx.arc(pt.x, pt.y, dotR, 0, Math.PI * 2);
                    ctx.fill();
                }
            }

            const baseR = (isStage2 ? 4.8 : 4.2) * collapseScale;
            const domeR = baseR * (1.0 + pop * (isStage2 ? 0.28 : 0.22));

            // Delicate translucent radial strobe wash (zero shadowBlur)
            const haloR = domeR * (2.1 + pop * (isStage2 ? 1.9 : 1.4));
            const haloG = ctx.createRadialGradient(nd.x, nd.y, domeR * 0.3, nd.x, nd.y, haloR);
            haloG.addColorStop(0.0, `${strobeRGBA} ${((0.10 + 0.12 * pop) * alpha).toFixed(3)})`);
            haloG.addColorStop(0.55, `${strobeRGBA} ${((0.05 + 0.09 * pop) * alpha).toFixed(3)})`);
            haloG.addColorStop(1.0, "rgba(0, 0, 0, 0)");
            ctx.fillStyle = haloG;
            ctx.beginPath();
            ctx.arc(nd.x, nd.y, haloR, 0, Math.PI * 2);
            ctx.fill();

            // Two opposite rotating mini searchlight/siren beam wedges
            const beamLen = (isStage2 ? 19.5 : 13.5) * (0.72 + 0.52 * pop);
            const wedgeHalf = isStage2 ? 0.30 : 0.26;
            const beamAlpha = (0.08 + 0.10 * pop) * alpha;
            const beamG = ctx.createRadialGradient(nd.x, nd.y, domeR * 0.4, nd.x, nd.y, beamLen);
            beamG.addColorStop(0.0, `${strobeRGBA} ${beamAlpha.toFixed(3)})`);
            beamG.addColorStop(0.55, `${strobeRGBA} ${(beamAlpha * 0.42).toFixed(3)})`);
            beamG.addColorStop(1.0, "rgba(0, 0, 0, 0)");

            ctx.fillStyle = beamG;
            for (let bSide = 0; bSide < 2; bSide++) {
                const bAng = nd.rotorAngle + bSide * Math.PI;
                ctx.beginPath();
                ctx.moveTo(nd.x, nd.y);
                ctx.arc(nd.x, nd.y, beamLen, bAng - wedgeHalf, bAng + wedgeHalf);
                ctx.closePath();
                ctx.fill();
            }

            // Soft circular strobe pop ring expanding off the dome on each siren beat
            if (phase < 0.34) {
                const ringT = phase / 0.34;
                const ringR = domeR + 1.5 + easeOutCubic(ringT) * (isStage2 ? 10.5 : 7.5);
                ctx.strokeStyle = `${softRingRGBA} ${((1 - ringT) * 0.34 * alpha).toFixed(3)})`;
                ctx.lineWidth = 1.25 * (1 - ringT * 0.45);
                ctx.beginPath();
                ctx.arc(nd.x, nd.y, ringR, 0, Math.PI * 2);
                ctx.stroke();
            }

            // Dark gunmetal outer base rim
            ctx.fillStyle = `rgba(9, 13, 22, ${(0.95 * alpha).toFixed(3)})`;
            ctx.beginPath();
            ctx.arc(nd.x, nd.y, domeR + 2.1, 0, Math.PI * 2);
            ctx.fill();

            // Brushed chrome circular bezel ring
            const rimG = ctx.createLinearGradient(
                nd.x - domeR - 1, nd.y - domeR - 1,
                nd.x + domeR + 1, nd.y + domeR + 1
            );
            rimG.addColorStop(0.0, "#f8fafc");
            rimG.addColorStop(0.5, "#94a3b8");
            rimG.addColorStop(1.0, "#475569");
            ctx.globalAlpha = alpha;
            ctx.fillStyle = rimG;
            ctx.beginPath();
            ctx.arc(nd.x, nd.y, domeR + 1.1, 0, Math.PI * 2);
            ctx.fill();

            // Round glossy soft rose-red or powder-cobalt police alarm dome
            const domeG = ctx.createRadialGradient(
                nd.x - domeR * 0.25, nd.y - domeR * 0.25, 0.4,
                nd.x, nd.y, domeR
            );
            domeG.addColorStop(0.0, hotHex);
            domeG.addColorStop(0.45, mainHex);
            domeG.addColorStop(1.0, deepHex);
            ctx.fillStyle = domeG;
            ctx.beginPath();
            ctx.arc(nd.x, nd.y, domeR, 0, Math.PI * 2);
            ctx.fill();

            // Rotating inner reflector glint inside the alarm dome
            ctx.strokeStyle = midHex;
            ctx.globalAlpha = (0.28 + 0.24 * pop) * alpha;
            ctx.lineWidth = 1.1;
            ctx.beginPath();
            ctx.moveTo(nd.x - Math.cos(nd.rotorAngle) * (domeR * 0.72), nd.y - Math.sin(nd.rotorAngle) * (domeR * 0.72));
            ctx.lineTo(nd.x + Math.cos(nd.rotorAngle) * (domeR * 0.72), nd.y + Math.sin(nd.rotorAngle) * (domeR * 0.72));
            ctx.stroke();

            // Glossy upper-left glass specular highlight
            ctx.strokeStyle = `rgba(255, 255, 255, ${(0.52 * alpha).toFixed(3)})`;
            ctx.lineWidth = 1.0;
            ctx.beginPath();
            ctx.arc(nd.x, nd.y, domeR * 0.68, Math.PI * 1.05, Math.PI * 1.55);
            ctx.stroke();

            // Soft internal popping filament glow
            const bulbR = 1.2 + pop * (isStage2 ? 1.35 : 1.1);
            ctx.globalAlpha = (0.38 + 0.17 * pop) * alpha;
            ctx.fillStyle = hotHex;
            ctx.beginPath();
            ctx.arc(nd.x, nd.y, bulbR, 0, Math.PI * 2);
            ctx.fill();
            ctx.globalAlpha = 1.0;
        }

        ctx.restore();
    }

    if (isFront) {
      renderEntityUplink(ctx, entity, true, visAlpha);
  }
}

/* ==========================================================================
   10. SYNCED 3-ZONE BOTTOM-LEFT KILL BANNER (DETAINED BY • 鎮暴獵手)
   ========================================================================== */
export function renderHardCaughtBanner(ctx, canvasWidth, canvasHeight) {
    const b = vfx.banner;
    if (!b) return;
    preloadHardCaughtBadges("./");

    const el = vfx.time - b.startTime;
    if (el < 0 || el >= CAUGHT_TIMING.TOTAL) {
        vfx.banner = null;
        return;
    }

    const enterT = easeOutBack(clamp01(el / 0.28));
    const exitT = el > CAUGHT_TIMING.HOLD_END
        ? easeInCubic(clamp01((el - CAUGHT_TIMING.HOLD_END) / (CAUGHT_TIMING.TOTAL - CAUGHT_TIMING.HOLD_END)))
        : 0;
    const alpha = clamp01(el / 0.14) * (1 - exitT);

    const W = 324;
    const H = 64;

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
    const anchorY = cachedBannerAnchor ? cachedBannerAnchor.y : (canvasHeight - H - 18);
    const x = anchorX;
    const y = Math.round(anchorY + (1 - enterT) * 14 + exitT * 10);

    const snapped = el >= CAUGHT_TIMING.SNAP_TIME;
    const snapBlend = snapped ? easeOutCubic(clamp01((el - CAUGHT_TIMING.SNAP_TIME) / 0.22)) : 0;

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = alpha;

    // Dark gunmetal panel with crisp steel border
    const bgGrad = ctx.createLinearGradient(x, y, x + W, y + H);
    bgGrad.addColorStop(0.0, "rgba(10, 15, 28, 0.96)");
    bgGrad.addColorStop(0.6, "rgba(15, 23, 42, 0.95)");
    bgGrad.addColorStop(1.0, "rgba(11, 17, 30, 0.97)");

    ctx.fillStyle = bgGrad;
    ctx.strokeStyle = snapped ? "rgba(203, 213, 225, 0.85)" : "rgba(100, 116, 139, 0.72)";
    ctx.lineWidth = 1.6;
    traceRoundedRect(ctx, x, y, W, H, 8);
    ctx.fill();
    ctx.stroke();

    // Split red/blue siren accent strip along the bottom edge
    const stripY = y + H - 3.5;
    ctx.fillStyle = "#ef4444";
    ctx.fillRect(x + 8, stripY, (W - 16) * 0.5, 2.2);
    ctx.fillStyle = "#3b82f6";
    ctx.fillRect(x + 8 + (W - 16) * 0.5, stripY, (W - 16) * 0.5, 2.2);

    // Zone 1 (Left): Current Tier PNG Badge Sprite (dim -> bright at 1.18s)
    const iconSz = 46;
    const icx = x + 31;
    const icy = y + H * 0.5 - 1;

    if (snapped && (el - CAUGHT_TIMING.SNAP_TIME) < 0.36) {
        const ft = (el - CAUGHT_TIMING.SNAP_TIME) / 0.36;
        const fg = ctx.createRadialGradient(icx, icy, 2, icx, icy, 28);
        fg.addColorStop(0.0, `rgba(255, 255, 255, ${((1 - ft) * 0.75).toFixed(3)})`);
        fg.addColorStop(0.5, `rgba(59, 130, 246, ${((1 - ft) * 0.42).toFixed(3)})`);
        fg.addColorStop(1.0, "rgba(239, 68, 68, 0)");
        ctx.fillStyle = fg;
        ctx.beginPath(); ctx.arc(icx, icy, 28, 0, Math.PI * 2); ctx.fill();
    }

    drawCaughtBadgeSprite(ctx, b.tier, icx, icy, iconSz, snapBlend, alpha);
    ctx.globalAlpha = alpha;

    // Zone 2 (Center): Header, Operative Name & Red-to-Blue Progress Rail
    const tx = x + 63;
    ctx.textAlign = "left";
    ctx.font = "bold 9.5px 'Share Tech Mono', monospace";
    ctx.fillStyle = b.isHeadshot ? "#ef4444" : "#cbd5e1";
    ctx.fillText(b.isHeadshot ? "LOCKDOWN • HEADSHOT" : "DETAINED BY • 鎮暴獵手", tx, y + 18);

    ctx.font = "900 13px 'Inter', sans-serif";
    ctx.fillStyle = "#f8fafc";
    const displayName = b.killerName.length > 14 ? `${b.killerName.slice(0, 13)}…` : b.killerName;
    ctx.fillText(displayName, tx, y + 35);

    // Progress rail
    const barX = tx;
    const barY = y + 43;
    const barW = 148;
    const barH = 5;
    ctx.fillStyle = "rgba(71, 85, 105, 0.38)";
    traceRoundedRect(ctx, barX, barY, barW, barH, 2.5);
    ctx.fill();

    const curCount = Math.round(lerp(b.prevKills, b.nextKills, snapBlend));
    const fillRatio = b.targetKills
        ? clamp01((lerp(b.prevKills, b.nextKills, snapBlend) - b.prevReq) / Math.max(1, b.targetKills - b.prevReq))
        : 1.0;
    const prGrad = ctx.createLinearGradient(barX, barY, barX + barW, barY);
    prGrad.addColorStop(0.0, "#ef4444");
    prGrad.addColorStop(0.5, "#94a3b8");
    prGrad.addColorStop(1.0, "#3b82f6");
    ctx.fillStyle = prGrad;
    traceRoundedRect(ctx, barX, barY, Math.max(4, barW * fillRatio), barH, 2.5);
    ctx.fill();

    ctx.font = "bold 8.5px 'Share Tech Mono', monospace";
    ctx.fillStyle = "#94a3b8";
    const mutTag = b.mutated ? (b.tier >= 5 ? " • MUTATED" : ` • ${b.expGain}× EXP`) : "";
    const subLbl = (b.targetKills ? `LV.${b.tier} • ${curCount}/${b.targetKills}` : `LV.5 MAX • ${curCount}`) + mutTag;
    ctx.fillText(subLbl, barX, y + 57);

    // Zone 3 (Right): 5 Glowing Square Tactical Lock-Pip Slots (Alternating Crimson / Cobalt)
    const slotStartX = x + 226;
    const slotY = y + H * 0.5 - 1;
    for (let s = 1; s <= 5; s++) {
        const sx = slotStartX + (s - 1) * 18;
        const unlocked = s <= b.tier;
        const isRed = s % 2 === 1;
        const sz = unlocked ? 7.5 : 5.5;

        if (unlocked) {
            const sg = ctx.createRadialGradient(sx, slotY, 1, sx, slotY, 10);
            sg.addColorStop(0.0, isRed ? "rgba(239, 68, 68, 0.45)" : "rgba(59, 130, 246, 0.45)");
            sg.addColorStop(1.0, "rgba(0,0,0,0)");
            ctx.fillStyle = sg;
            ctx.beginPath(); ctx.arc(sx, slotY, 10, 0, Math.PI * 2); ctx.fill();
        }

        ctx.fillStyle = "#090d16";
        ctx.fillRect(Math.round(sx - sz * 0.5 - 1), Math.round(slotY - sz * 0.5 - 1), sz + 2, sz + 2);

        ctx.fillStyle = unlocked
            ? (isRed ? "#ef4444" : "#3b82f6")
            : "rgba(71, 85, 105, 0.45)";
        ctx.fillRect(Math.round(sx - sz * 0.5), Math.round(slotY - sz * 0.5), sz, sz);

        if (unlocked) {
            ctx.fillStyle = isRed ? "#fecaca" : "#bfdbfe";
            ctx.fillRect(Math.round(sx - 1), Math.round(slotY - 1), 2, 2);
        }
    }

    ctx.restore();
}

// DevTools debug helpers
if (typeof window !== "undefined") {
    window.setHardTier = (tier) => setHardCaughtKills(TIER_THRESHOLDS[Math.max(1, Math.min(5, tier)) - 1] || 0);
    window.getHardTier = getHardCaughtStats;
}
