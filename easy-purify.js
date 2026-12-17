/* ==========================================================================
   EASY STREAK EFFECT: PURIFY (淨化 — CELESTIAL ASTROLABE)
   5-Tier PNG Badge Evolution, UFO Comforting Beam, Comfort Pop,
   Lv.5 Sky Blessing -> "Thank You" Pause -> Slow Transfer ->
   360° Celestial Orbit & Stage-2 Center-Contract Speedy Aurora Bloom.
   Zero ctx.shadowBlur | Cached Banner Anchor | Death-State Persistence
   ========================================================================== */

const STORAGE_KEY = "cs2d_easy_purify_kills_v1";
const TIER_THRESHOLDS = [0, 25, 50, 100, 200]; // Lv.1..Lv.5
const BADGE_FILES = [
    "badge_easy_1.png",
    "badge_easy_2.png",
    "badge_easy_3.png",
    "badge_easy_4.png",
    "badge_easy_5.png"
];

export const PURIFY_TIMING = {
    BEAM_END: 1.02,
    INHALE_START: 1.05,
    POP_TIME: 1.18,
    BLESSING_LAUNCH: 1.24,
    HOLD_END: 3.32,
    TOTAL: 3.55
};

const clamp01 = (v) => (v < 0 ? 0 : (v > 1 ? 1 : v));
const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
const easeInCubic = (t) => t * t * t;
const easeInOutSine = (t) => -(Math.cos(Math.PI * t) - 1) / 2;
const easeOutBackSoft = (t) => {
    const c1 = 1.35;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};

/* ==========================================================================
   PROGRESSION & PRACTICE OVERRIDE
   ========================================================================== */
let savedPurifyKills = 0;
let practiceTierOverride = 0; // 0 = use saved tier, 1..5 = forced Practice preview

function loadPurifyKills() {
    if (typeof localStorage === "undefined") return 0;
    try {
        const raw = Number(localStorage.getItem(STORAGE_KEY));
        return Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : 0;
    } catch (_) {
        return 0;
    }
}

function persistPurifyKills(val) {
    if (typeof localStorage === "undefined") return;
    try {
        localStorage.setItem(STORAGE_KEY, String(Math.max(0, Math.floor(val))));
    } catch (_) {}
}

savedPurifyKills = loadPurifyKills();

export function getTierFromKills(kills) {
    let tier = 1;
    for (let i = 0; i < TIER_THRESHOLDS.length; i++) {
        if (kills >= TIER_THRESHOLDS[i]) tier = i + 1;
    }
    return tier;
}

export function getEasyPurifyStats() {
    const kills = savedPurifyKills;
    const tier = getTierFromKills(kills);
    const prevReq = TIER_THRESHOLDS[tier - 1] || 0;
    const nextReq = tier < 5 ? TIER_THRESHOLDS[tier] : TIER_THRESHOLDS[4];
    const progress = tier >= 5
        ? 1
        : clamp01((kills - prevReq) / Math.max(1, nextReq - prevReq));
    return { kills, tier, prevReq, nextReq, progress, practiceTierOverride };
}

export function setPracticeEasyPurifyTier(tier = 0) {
    const n = Number(tier);
    practiceTierOverride = (Number.isFinite(n) && n >= 1 && n <= 5) ? Math.floor(n) : 0;
    return practiceTierOverride;
}

/* ==========================================================================
   5-STAGE PNG BADGE LOADER + OFFSCREEN DIMMED CACHE
   ========================================================================== */
const badgeCache = {
    initialized: false,
    bright: [null, null, null, null, null], // index 0..4 => Lv.1..Lv.5
    dim: [null, null, null, null, null]
};

function bakeDimmedCopy(img) {
    if (typeof document === "undefined" || !img) return null;
    try {
        const w = img.naturalWidth || img.width || 256;
        const h = img.naturalHeight || img.height || 256;
        const size = Math.min(256, Math.max(w, h));
        const c = document.createElement("canvas");
        c.width = size;
        c.height = size;
        const g = c.getContext("2d");
        g.drawImage(img, 0, 0, size, size);
        // Cool twilight tint clipped to badge alpha so it blooms into full brightness on Comfort Pop
        g.globalCompositeOperation = "source-atop";
        g.fillStyle = "rgba(15, 29, 58, 0.56)";
        g.fillRect(0, 0, size, size);
        g.globalCompositeOperation = "source-over";
        return c;
    } catch (_) {
        return null;
    }
}

export function preloadEasyPurifyBadges(basePath = "./") {
    if (badgeCache.initialized || typeof Image === "undefined") return;
    badgeCache.initialized = true;

    BADGE_FILES.forEach((fileName, idx) => {
        const img = new Image();
        img.onload = () => {
            badgeCache.bright[idx] = img;
            badgeCache.dim[idx] = bakeDimmedCopy(img);
        };
        img.src = encodeURI(`${basePath}${fileName}`);
    });
}

function drawProceduralFallbackBadge(ctx, x, y, size, tier, isLit, alpha) {
    const r = size * 0.36;
    ctx.save();
    ctx.translate(x, y);
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = tier >= 3 ? (isLit ? "#fde047" : "#94a3b8") : (isLit ? "#7dd3fc" : "#475569");
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = isLit ? "#7dd3fc" : "#3b82f6";
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
        const ang = (i * Math.PI) / 4 - Math.PI / 2;
        const rad = i % 2 === 0 ? r * 1.1 : r * 0.36;
        const px = Math.cos(ang) * rad;
        const py = Math.sin(ang) * rad;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();
}

function drawPurifyBadgeSprite(ctx, tier, cx, cy, drawSize, chargeBlend, alpha) {
    const idx = Math.max(0, Math.min(4, (tier || 1) - 1));
    const brightImg = badgeCache.bright[idx];
    const dimImg = badgeCache.dim[idx];

    if (!brightImg) {
        drawProceduralFallbackBadge(ctx, cx, cy, drawSize, tier, chargeBlend > 0.5, alpha);
        return;
    }

    const x = Math.round(cx - drawSize * 0.5);
    const y = Math.round(cy - drawSize * 0.5);
    const s = Math.round(drawSize);

    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";

    if (chargeBlend < 0.99 && dimImg) {
        ctx.globalAlpha = alpha * (1 - chargeBlend * 0.75);
        ctx.drawImage(dimImg, x, y, s, s);
    }
    if (chargeBlend > 0.01 || !dimImg) {
        ctx.globalAlpha = alpha * (dimImg ? chargeBlend : (0.55 + 0.45 * chargeBlend));
        ctx.drawImage(brightImg, x, y, s, s);
    }
    ctx.restore();
}

/* ==========================================================================
   RUNTIME VFX POOLS
   ========================================================================== */
const vfx = {
    time: 0,
    skyBlessings: [],      // Vertical beams descending onto killer (Lv.5)
    possessions: new Map(), // entity -> Lv.5 360° Celestial Orbit & Stage-2 Aurora state
    auroraSparks: [],      // Trailing stardust sparks
    banner: null           // Synced 3-zone bottom-left kill banner
};

let cachedBannerAnchor = null;
if (typeof window !== "undefined") {
    window.addEventListener("resize", () => { cachedBannerAnchor = null; });
}

export function resetRoundEasyPurifyVFX() {
    vfx.skyBlessings.length = 0;
    vfx.possessions.clear();
    vfx.auroraSparks.length = 0;
    vfx.banner = null;
}

/* ==========================================================================
   FINISHER DATA BUILDER (CALLED FROM state.js -> triggerStreakKillShowcase)
   ========================================================================== */
export function buildEasyPurifyFinisherData(attacker, victim, opts = {}) {
    preloadEasyPurifyBadges("./");

    const isPlayerKill = Boolean(opts.isPlayerKill);
    const isPracticeMode = Boolean(opts.isPracticeMode);
    const isUsingEasyBadge = opts.isUsingEasyBadge !== false;
    // Collection rule: Easy badge counts in EASY, HARD, EXPERT, or DOOM (any non-practice match)
    const isEligibleLiveMatch = !isPracticeMode && opts.isEligibleDifficulty !== false;

    const expGain = Math.max(1, Math.floor(Number(opts.badgeKillExp) || 1));
    if (isPlayerKill && isUsingEasyBadge && isEligibleLiveMatch) {
        savedPurifyKills += expGain;
        persistPurifyKills(savedPurifyKills);
    }

    let tier = getTierFromKills(savedPurifyKills);
    if (!isPlayerKill && opts.botShowcaseTier) {
        tier = Math.max(1, Math.min(5, opts.botShowcaseTier));
    } else if (isPracticeMode && practiceTierOverride >= 1 && practiceTierOverride <= 5) {
        tier = practiceTierOverride;
    }

    const instantStage2 = Boolean(opts.instantStage2) && tier >= 5;

    const moteCount = tier >= 4 ? 6 : (tier >= 2 ? 5 : 4);
    const beamMotes = [];
    for (let i = 0; i < moteCount; i++) {
        beamMotes.push({
            seed: i * 1.37 + Math.random() * 0.5,
            startOffsetX: (i / Math.max(1, moteCount - 1) - 0.5) * 28,
            delay: i * 0.085,
            dur: 0.56 + (i % 3) * 0.06,
            swayAmp: 6 + (i % 2) * 5,
            swayDir: i % 2 === 0 ? 1 : -1,
            gold: i % 2 === 1,
            size: i % 3 === 0 ? 3.2 : 2.3
        });
    }

    const comfortMotes = [];
    const popCount = 7 + tier * 2;
    for (let i = 0; i < popCount; i++) {
        const ang = (i / popCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.35;
        comfortMotes.push({
            ang,
            speed: 18 + Math.random() * 24,
            lift: 14 + Math.random() * 18,
            size: Math.random() < 0.45 ? 3 : 2,
            gold: i % 2 === 0
        });
    }

    if (isPlayerKill) {
        const stats = getEasyPurifyStats();
        vfx.banner = {
            startTime: vfx.time,
            tier,
            kills: stats.kills,
            prevReq: stats.prevReq,
            nextReq: stats.nextReq,
            progress: tier >= 5 ? 1 : stats.progress,
            expGain,
            mutated: Boolean(opts.instantStage2),
            killerName: String(opts.killerName || attacker?.name || "YOU"),
            isHeadshot: Boolean(opts.isHeadshot)
        };
    }

    return {
        easyPurify: {
            tier,
            instantStage2,
            killer: attacker || null,
            blessingTriggered: false,
            beamMotes,
            comfortMotes
        }
    };
}

/* ==========================================================================
   LV.5 BLESSING FROM ABOVE & STAGE-2 CENTER CONTRACTION
   ========================================================================== */
function launchSkyBlessing(killer, forceStage2 = false) {
    if (!killer) return;
    const existing = vfx.possessions.get(killer);
    const hadExistingOrbit = Boolean(existing && existing.remaining > 0.15);
    const isMultiKill = Boolean(forceStage2) || hadExistingOrbit;

    const dropMotes = [];
    for (let i = 0; i < 14; i++) {
        dropMotes.push({
            ox: (Math.random() - 0.5) * 30,
            phase: Math.random(),
            speed: 0.75 + Math.random() * 0.55,
            size: Math.random() < 0.45 ? 3 : 2,
            gold: i % 2 === 0
        });
    }

    vfx.skyBlessings.push({
        killer,
        elapsed: 0,
        descentEnd: 0.42,
        pauseEnd: 0.74,
        transferEnd: 1.14,
        totalDur: 1.50,
        hadExistingOrbit,
        isMultiKill,
        applied: false,
        dropMotes
    });

    if (vfx.skyBlessings.length > 6) {
        vfx.skyBlessings.splice(0, vfx.skyBlessings.length - 6);
    }

    if (hadExistingOrbit && existing) {
        existing.stage2CueAt = 0.74;
        existing.stage2Timer = 0;
        existing.stage2Active = true;
    }
}

function applyPurifyBlessingToKiller(killer, isMultiKill) {
    if (!killer) return;
    let poss = vfx.possessions.get(killer);

    if (!poss) {
        const startStage2 = Boolean(isMultiKill);
        const wisps = [];
        for (let i = 0; i < 6; i++) {
            wisps.push({
                baseAngle: (i / 6) * Math.PI * 2,
                tilt: (i % 2 === 0 ? 1 : -1) * (0.24 + (i % 3) * 0.08),
                size: i % 2 === 0 ? 3.8 : 3.0,
                gold: i % 2 === 0,
                trail: []
            });
        }
        poss = {
            stage: startStage2 ? 2 : 1,
            elapsed: 0,
            unfurlT: 0,
            remaining: startStage2 ? 7.4 : 6.2,
            maxDuration: startStage2 ? 7.4 : 6.2,
            orbitAngle: 0,
            orbitRadius: startStage2 ? 0 : 10,
            orbitAlpha: 0,
            speedMult: startStage2 ? 2.4 : 1.0,
            auroraIntensity: 0,
            s2Phase: startStage2 ? "REAPPEAR" : "NONE",
            s2Elapsed: 0,
            rippleT: startStage2 ? 0.001 : 0,
            wisps
        };
        vfx.possessions.set(killer, poss);
    } else if (isMultiKill) {
        poss.stage = 2;
        poss.remaining = 7.4;
        poss.maxDuration = 7.4;
        poss.s2Phase = "CONTRACT";
        poss.s2Elapsed = 0;
    } else {
        poss.remaining = Math.max(poss.remaining, 6.2);
    }
}

/* ==========================================================================
   MAIN PER-FRAME UPDATE (CALLED FROM game-render.js)
   ========================================================================== */
export function updateEasyPurify(dt) {
    const effDt = Math.min(0.05, Math.max(0.001, dt || 0.016));
    vfx.time += effDt;

    // 1. Update Sky Blessings (persist naturally even if killer is dead)
    for (let i = vfx.skyBlessings.length - 1; i >= 0; i--) {
        const b = vfx.skyBlessings[i];
        if (!b.killer) {
            vfx.skyBlessings.splice(i, 1);
            continue;
        }
        b.elapsed += effDt;

        // Only run early contraction at Beat 3 if Stage 1 stars are already orbiting
        if (b.hadExistingOrbit && !b.contractStarted && b.elapsed >= b.pauseEnd) {
            b.contractStarted = true;
            applyPurifyBlessingToKiller(b.killer, true);
            b.applied = true;
        }

        // Trigger Stage-1 Gentle Unfurl at end of Beat 3
        if (!b.applied && b.elapsed >= b.transferEnd) {
            b.applied = true;
            applyPurifyBlessingToKiller(b.killer, b.isMultiKill);
        }

        if (b.elapsed >= b.totalDur) {
            vfx.skyBlessings.splice(i, 1);
        }
    }

    // 2. Update Killer Possessions (persist & decay naturally even when killer.isDead)
    for (const [killer, poss] of vfx.possessions.entries()) {
        if (!killer || poss.remaining <= 0) {
            vfx.possessions.delete(killer);
            continue;
        }

        poss.elapsed += effDt;
        poss.remaining -= effDt;
        poss.unfurlT = Math.min(1, poss.unfurlT + effDt / 0.55);

        // Stage 2: Contract to center (0.36s) -> Disappear stillness (0.18s) -> Speedy Reappear (0.40s) -> Active
        if (poss.s2Phase === "CONTRACT") {
            poss.s2Elapsed += effDt;
            const t = clamp01(poss.s2Elapsed / 0.36);
            const e = easeInCubic(t);
            poss.orbitRadius = 30 * (1 - e);
            poss.orbitAlpha = 1 - e;
            poss.speedMult = 1.0 + e * 2.2;
            if (t >= 1) {
                poss.s2Phase = "VANISH";
                poss.s2Elapsed = 0;
                poss.orbitRadius = 0;
                poss.orbitAlpha = 0;
                for (let w = 0; w < poss.wisps.length; w++) poss.wisps[w].trail.length = 0;
            }
        } else if (poss.s2Phase === "VANISH") {
            poss.s2Elapsed += effDt;
            poss.orbitRadius = 0;
            poss.orbitAlpha = 0;
            if (poss.s2Elapsed >= 0.18) {
                poss.s2Phase = "REAPPEAR";
                poss.s2Elapsed = 0;
                poss.rippleT = 0.001;
            }
        } else if (poss.s2Phase === "REAPPEAR") {
            poss.s2Elapsed += effDt;
            const t = clamp01(poss.s2Elapsed / 0.42);
            const e = easeOutCubic(t);
            poss.orbitRadius = 38 * e;
            poss.orbitAlpha = e;
            poss.speedMult = 2.4;
            poss.auroraIntensity = e;
            if (t >= 1) {
                poss.s2Phase = "ACTIVE";
                poss.orbitRadius = 38;
                poss.orbitAlpha = 1;
                poss.auroraIntensity = 1;
            }
        } else if (poss.s2Phase === "ACTIVE") {
            poss.orbitRadius = 38;
            poss.orbitAlpha = 1;
            poss.speedMult = 2.4;
            poss.auroraIntensity = 1;
        } else {
            // Stage 1 gentle unfurl
            poss.orbitRadius = 10 + 20 * easeOutCubic(poss.unfurlT);
            poss.orbitAlpha = easeOutCubic(poss.unfurlT);
            poss.speedMult = 1.0;
            poss.auroraIntensity = 0;
        }

        if (poss.rippleT > 0 && poss.rippleT < 1) {
            poss.rippleT = Math.min(1, poss.rippleT + effDt / 0.65);
        }

        // Advance orbit angle
        poss.orbitAngle += effDt * 1.65 * poss.speedMult;

        // Record crisp stardust trails for each orbiting star-wisp
        const maxTrail = poss.stage >= 2 ? 9 : 5;
        for (let i = 0; i < poss.wisps.length; i++) {
            const w = poss.wisps[i];
            const ang = poss.orbitAngle + w.baseAngle;
            const wx = killer.x + Math.cos(ang) * poss.orbitRadius;
            const wy = killer.y + Math.sin(ang) * poss.orbitRadius * 0.68 + Math.sin(ang * 2 + i) * poss.orbitRadius * w.tilt * 0.35;
            w.currX = wx;
            w.currY = wy;
            w.depth = Math.sin(ang); // < 0 behind body, >= 0 in front

            if (poss.orbitAlpha > 0.08) {
                w.trail.push({ x: wx, y: wy });
                if (w.trail.length > maxTrail) w.trail.shift();
            }
        }

        // Gentle backward aurora sparks during Stage 2
        if (poss.auroraIntensity > 0.35 && Math.random() < effDt * 18) {
            const backAng = (killer.angle || 0) + Math.PI + (Math.random() - 0.5) * 0.9;
            const spd = 18 + Math.random() * 24;
            vfx.auroraSparks.push({
                x: killer.x + Math.cos(backAng) * (10 + Math.random() * 14),
                y: killer.y + Math.sin(backAng) * (10 + Math.random() * 14),
                vx: Math.cos(backAng) * spd,
                vy: Math.sin(backAng) * spd,
                life: 0.65 + Math.random() * 0.35,
                maxLife: 1.0,
                size: Math.random() < 0.45 ? 2.6 : 1.8,
                gold: Math.random() < 0.4
            });
        }
    }

    // 3. Update trailing aurora sparks (capped for FPS)
    for (let i = vfx.auroraSparks.length - 1; i >= 0; i--) {
        const sp = vfx.auroraSparks[i];
        sp.life -= effDt;
        sp.x += sp.vx * effDt;
        sp.y += sp.vy * effDt;
        sp.vx *= 0.96;
        sp.vy *= 0.96;
        if (sp.life <= 0) vfx.auroraSparks.splice(i, 1);
    }
    if (vfx.auroraSparks.length > 48) {
        vfx.auroraSparks.splice(0, vfx.auroraSparks.length - 48);
    }

    if (vfx.banner && (vfx.time - vfx.banner.startTime) >= PURIFY_TIMING.TOTAL) {
        vfx.banner = null;
    }
}

/* ==========================================================================
   WORLD-SPACE CORPSE FINISHER (UFO BEAM -> INHALE -> COMFORT POP)
   ========================================================================== */
export function renderEasyPurifyFinisher(ctx, f, nowSec) {
    const ep = f.easyPurify;
    if (!ep) return;
    preloadEasyPurifyBadges("./");

    const el = nowSec - f.startTime;
    if (el < 0 || el >= PURIFY_TIMING.TOTAL) return;

    // Trigger Lv.5 Sky Blessing cleanly right after the Comfort Pop
    if (ep.tier >= 5 && !ep.blessingTriggered && el >= PURIFY_TIMING.BLESSING_LAUNCH) {
        ep.blessingTriggered = true;
        launchSkyBlessing(ep.killer, ep.instantStage2);
    }

    const fadeOutT = el > PURIFY_TIMING.HOLD_END
        ? clamp01((el - PURIFY_TIMING.HOLD_END) / (PURIFY_TIMING.TOTAL - PURIFY_TIMING.HOLD_END))
        : 0;
    const masterAlpha = clamp01(el / 0.14) * (1 - fadeOutT);

    const baseX = f.x;
    const baseY = f.y;
    const popEase = easeOutCubic(clamp01(el / 0.34));
    const hoverBob = el > 0.34 ? Math.sin((el - 0.34) * 3.1) * 1.8 : 0;
    const badgeX = baseX;
    const badgeY = baseY - (16 + 34 * popEase) + hoverBob - fadeOutT * 8;

    ctx.save();

    // 1. Soft moonlit ground ripple (0.00s -> 1.15s)
    const groundFade = el < 1.05 ? 1 : clamp01(1 - (el - 1.05) / 0.55);
    if (groundFade > 0.01) {
        const rippleR = 16 + 22 * easeOutCubic(clamp01(el / 0.50));
        const gGrad = ctx.createRadialGradient(baseX, baseY, 2, baseX, baseY, rippleR);
        gGrad.addColorStop(0.0, `rgba(186, 230, 253, ${(0.34 * groundFade * masterAlpha).toFixed(3)})`);
        gGrad.addColorStop(0.6, `rgba(56, 189, 248, ${(0.20 * groundFade * masterAlpha).toFixed(3)})`);
        gGrad.addColorStop(1.0, "rgba(56, 189, 248, 0)");
        ctx.fillStyle = gGrad;
        ctx.beginPath();
        ctx.ellipse(baseX, baseY, rippleR, rippleR * 0.62, 0, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = `rgba(125, 211, 252, ${(0.45 * groundFade * masterAlpha).toFixed(3)})`;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.ellipse(baseX, baseY, rippleR * 0.85, rippleR * 0.52, 0, 0, Math.PI * 2);
        ctx.stroke();
    }

    // 2. UFO-Style Comforting Tractor Beam (strictly completes & retracts cleanly by 1.02s)
    if (el < PURIFY_TIMING.BEAM_END) {
        const beamIn = easeOutCubic(clamp01(el / 0.24));
        const beamOut = el > 0.78 ? easeInCubic(clamp01((el - 0.78) / 0.24)) : 0;
        const beamAlpha = beamIn * (1 - beamOut) * masterAlpha;

        const botY = baseY - beamOut * (baseY - badgeY) * 0.85;
        const topY = badgeY + 12;
        const botHalfW = (20 + ep.tier * 1.8) * (1 - beamOut * 0.6);
        const topHalfW = 7;

        // Conical starlight wash
        const coneGrad = ctx.createLinearGradient(baseX, botY, badgeX, topY);
        coneGrad.addColorStop(0.0, `rgba(56, 189, 248, ${(0.32 * beamAlpha).toFixed(3)})`);
        coneGrad.addColorStop(0.55, `rgba(186, 230, 253, ${(0.24 * beamAlpha).toFixed(3)})`);
        coneGrad.addColorStop(1.0, `rgba(254, 240, 138, ${(0.14 * beamAlpha).toFixed(3)})`);
        ctx.fillStyle = coneGrad;
        ctx.beginPath();
        ctx.moveTo(baseX - botHalfW, botY);
        ctx.lineTo(baseX + botHalfW, botY);
        ctx.lineTo(badgeX + topHalfW, topY);
        ctx.lineTo(badgeX - topHalfW, topY);
        ctx.closePath();
        ctx.fill();

        // Crisp UFO tractor beam edge shafts
        ctx.strokeStyle = `rgba(186, 230, 253, ${(0.42 * beamAlpha).toFixed(3)})`;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(baseX - botHalfW, botY);
        ctx.lineTo(badgeX - topHalfW, topY);
        ctx.moveTo(baseX + botHalfW, botY);
        ctx.lineTo(badgeX + topHalfW, topY);
        ctx.stroke();

        // 3 rising concentric UFO light rings inside the cone
        for (let rIdx = 0; rIdx < 3; rIdx++) {
            const p = ((el * 1.45 + rIdx / 3) % 1.0);
            const ry = botY + (topY - botY) * p;
            const rx = botHalfW + (topHalfW - botHalfW) * p;
            const rAlpha = Math.sin(p * Math.PI) * 0.62 * beamAlpha;
            if (rAlpha <= 0.02) continue;
            ctx.strokeStyle = rIdx === 1
                ? `rgba(254, 240, 138, ${rAlpha.toFixed(3)})`
                : `rgba(186, 230, 253, ${rAlpha.toFixed(3)})`;
            ctx.lineWidth = 1.3;
            ctx.beginPath();
            ctx.ellipse(baseX, ry, Math.max(3, rx), Math.max(2, rx * 0.34), 0, 0, Math.PI * 2);
            ctx.stroke();
        }
    }

    // 3. Ascending Star-Petals / Fireflies (all finish arriving cleanly before 1.02s)
    for (let i = 0; i < ep.beamMotes.length; i++) {
        const m = ep.beamMotes[i];
        const localT = (el - m.delay) / m.dur;
        if (localT <= 0 || localT >= 1.0) continue;
        if (el > PURIFY_TIMING.BEAM_END) continue;

        const e = easeInOutSine(localT);
        const mx = baseX + m.startOffsetX * (1 - e) + Math.sin(localT * Math.PI * 2 + m.seed) * m.swayAmp * m.swayDir * (1 - e * 0.65);
        const my = baseY + (badgeY - baseY) * e;
        const mAlpha = Math.sin(localT * Math.PI) * 0.92 * masterAlpha;

        ctx.fillStyle = m.gold
            ? `rgba(254, 240, 138, ${mAlpha.toFixed(3)})`
            : `rgba(186, 230, 253, ${mAlpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(mx, my, m.size, 0, Math.PI * 2);
        ctx.fill();
    }

    // 4. Sequential Inhale (1.05s..1.18s) -> Comfort Pop (1.18s+)
    let badgeScale = 0.88 + 0.12 * popEase;
    let chargeBlend = 0.15;

    if (el >= PURIFY_TIMING.INHALE_START && el < PURIFY_TIMING.POP_TIME) {
        const inT = (el - PURIFY_TIMING.INHALE_START) / (PURIFY_TIMING.POP_TIME - PURIFY_TIMING.INHALE_START);
        badgeScale = 1.0 - 0.14 * Math.sin(inT * Math.PI * 0.5);
        chargeBlend = 0.15 + 0.30 * inT;
    } else if (el >= PURIFY_TIMING.POP_TIME) {
        const postPop = el - PURIFY_TIMING.POP_TIME;
        const popAnim = clamp01(postPop / 0.34);
        badgeScale = 0.86 + 0.18 * easeOutBackSoft(popAnim);
        chargeBlend = clamp01(0.45 + postPop / 0.16);

        // Warm golden-cyan Comfort Pop halo ripple
        if (postPop < 0.72) {
            const rt = postPop / 0.72;
            const haloR = 14 + easeOutCubic(rt) * (28 + ep.tier * 3);
            ctx.strokeStyle = `rgba(254, 240, 138, ${((1 - rt) * 0.82 * masterAlpha).toFixed(3)})`;
            ctx.lineWidth = 2.2 * (1 - rt * 0.55);
            ctx.beginPath();
            ctx.arc(badgeX, badgeY, haloR, 0, Math.PI * 2);
            ctx.stroke();

            ctx.strokeStyle = `rgba(125, 211, 252, ${((1 - rt) * 0.55 * masterAlpha).toFixed(3)})`;
            ctx.lineWidth = 1.3;
            ctx.beginPath();
            ctx.arc(badgeX, badgeY, haloR * 0.72, 0, Math.PI * 2);
            ctx.stroke();
        }

        // Gentle vertical light filament rising skyward on Comfort Pop
        if (postPop < 0.55) {
            const ft = postPop / 0.55;
            const filAlpha = Math.sin(ft * Math.PI) * 0.55 * masterAlpha;
            const fGrad = ctx.createLinearGradient(badgeX, badgeY, badgeX, badgeY - 120 * ft);
            fGrad.addColorStop(0.0, `rgba(254, 240, 138, ${filAlpha.toFixed(3)})`);
            fGrad.addColorStop(0.5, `rgba(125, 211, 252, ${(filAlpha * 0.75).toFixed(3)})`);
            fGrad.addColorStop(1.0, "rgba(125, 211, 252, 0)");
            ctx.strokeStyle = fGrad;
            ctx.lineWidth = 2.4;
            ctx.beginPath();
            ctx.moveTo(badgeX, badgeY - 8);
            ctx.lineTo(badgeX, badgeY - 120 * easeOutCubic(ft));
            ctx.stroke();
        }

        // Weightless golden comfort-motes drifting outward & upward
        if (postPop < 1.15) {
            const mt = postPop / 1.15;
            const mEase = easeOutCubic(mt);
            const mAlpha = (1 - easeInCubic(mt)) * 0.90 * masterAlpha;
            for (let i = 0; i < ep.comfortMotes.length; i++) {
                const cm = ep.comfortMotes[i];
                const mx = badgeX + Math.cos(cm.ang) * cm.speed * mEase;
                const my = badgeY + Math.sin(cm.ang) * cm.speed * 0.75 * mEase - cm.lift * mt;
                ctx.fillStyle = cm.gold
                    ? `rgba(254, 240, 138, ${mAlpha.toFixed(3)})`
                    : `rgba(186, 230, 253, ${mAlpha.toFixed(3)})`;
                ctx.fillRect(Math.round(mx - cm.size * 0.5), Math.round(my - cm.size * 0.5), cm.size, cm.size);
            }
        }
    }

    // Soft radial backlight behind badge (zero shadowBlur)
    const auraR = (22 + ep.tier * 2.5) * badgeScale;
    const auraGrad = ctx.createRadialGradient(badgeX, badgeY, 2, badgeX, badgeY, auraR);
    auraGrad.addColorStop(0.0, `rgba(186, 230, 253, ${((0.20 + 0.24 * chargeBlend) * masterAlpha).toFixed(3)})`);
    auraGrad.addColorStop(0.55, `rgba(56, 189, 248, ${((0.12 + 0.14 * chargeBlend) * masterAlpha).toFixed(3)})`);
    auraGrad.addColorStop(1.0, "rgba(56, 189, 248, 0)");
    ctx.fillStyle = auraGrad;
    ctx.beginPath();
    ctx.arc(badgeX, badgeY, auraR, 0, Math.PI * 2);
    ctx.fill();

    // 5. Render the PNG Badge Sprite (scales gently from 42px to 50px across Lv.1..Lv.5)
    const drawSize = (42 + ep.tier * 1.6) * badgeScale;
    drawPurifyBadgeSprite(ctx, ep.tier, badgeX, badgeY, drawSize, chargeBlend, masterAlpha);

    ctx.restore();
}

/* ==========================================================================
   LV.5 SKY BLESSING COLUMN (RENDERED IN WORLD SPACE AFTER FINISHERS)
   ========================================================================== */
export function renderEasyPurifySkyBlessings(ctx) {
    if (vfx.skyBlessings.length === 0 && vfx.auroraSparks.length === 0) return;

    // Trailing Stage-2 aurora sparks
    for (let i = 0; i < vfx.auroraSparks.length; i++) {
        const sp = vfx.auroraSparks[i];
        const a = clamp01(sp.life / sp.maxLife) * 0.85;
        ctx.fillStyle = sp.gold
            ? `rgba(254, 240, 138, ${a.toFixed(3)})`
            : `rgba(125, 211, 252, ${a.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, sp.size, 0, Math.PI * 2);
        ctx.fill();
    }

    // Vertical Blessing from Above beams
    for (let i = 0; i < vfx.skyBlessings.length; i++) {
        const b = vfx.skyBlessings[i];
        const k = b.killer;
        if (!k || !Number.isFinite(k.x) || !Number.isFinite(k.y)) continue;

        const el = b.elapsed;
        const descentT = easeOutCubic(clamp01(el / b.descentEnd));
        const fadeOut = el > b.transferEnd
            ? easeInCubic(clamp01((el - b.transferEnd) / (b.totalDur - b.transferEnd)))
            : 0;
        const alpha = (1 - fadeOut);
        if (alpha <= 0.01) continue;

        const skyTopY = k.y - 320;
        const beamEndY = skyTopY + (k.y - skyTopY) * descentT;
        const beamHalfW = (el >= b.descentEnd && el <= b.transferEnd)
            ? 22 + Math.sin((el - b.descentEnd) * 6.0) * 2.5
            : 20 * (1 - fadeOut * 0.5);

        ctx.save();
        const colGrad = ctx.createLinearGradient(k.x, skyTopY, k.x, beamEndY);
        colGrad.addColorStop(0.0, "rgba(186, 230, 253, 0)");
        colGrad.addColorStop(0.55, `rgba(125, 211, 252, ${(0.22 * alpha).toFixed(3)})`);
        colGrad.addColorStop(0.88, `rgba(254, 240, 138, ${(0.30 * alpha).toFixed(3)})`);
        colGrad.addColorStop(1.0, `rgba(255, 255, 255, ${(0.38 * alpha).toFixed(3)})`);

        ctx.fillStyle = colGrad;
        ctx.fillRect(k.x - beamHalfW, skyTopY, beamHalfW * 2, Math.max(0, beamEndY - skyTopY));

        // Inner narrow moonlight core shaft
        ctx.fillStyle = `rgba(255, 255, 255, ${(0.20 * alpha).toFixed(3)})`;
        ctx.fillRect(k.x - beamHalfW * 0.32, skyTopY, beamHalfW * 0.64, Math.max(0, beamEndY - skyTopY));

        // Falling blessing stardust inside the column
        for (let m = 0; m < b.dropMotes.length; m++) {
            const dm = b.dropMotes[m];
            const p = ((dm.phase + el * dm.speed) % 1.0);
            const my = skyTopY + (beamEndY - skyTopY) * p;
            const mx = k.x + dm.ox * (1 - p * 0.35);
            const ma = Math.sin(p * Math.PI) * 0.85 * alpha;
            if (ma <= 0.02) continue;
            ctx.fillStyle = dm.gold
                ? `rgba(254, 240, 138, ${ma.toFixed(3)})`
                : `rgba(224, 242, 254, ${ma.toFixed(3)})`;
            ctx.fillRect(Math.round(mx), Math.round(my), dm.size, dm.size);
        }

        // Beat 2 ("Thank You" Pause) & Beat 3 (Slow Energy Transfer) warm halo on killer
        if (el >= b.descentEnd) {
            const touchEl = el - b.descentEnd;
            const pulse = 0.5 + 0.5 * Math.sin(touchEl * 7.5);
            const ringR = el < b.pauseEnd
                ? 24 + pulse * 4
                : 24 + (1 - clamp01((el - b.pauseEnd) / (b.transferEnd - b.pauseEnd))) * 8;

            ctx.strokeStyle = `rgba(254, 240, 138, ${(0.65 * alpha).toFixed(3)})`;
            ctx.lineWidth = 1.8;
            ctx.beginPath();
            ctx.arc(k.x, k.y, ringR, 0, Math.PI * 2);
            ctx.stroke();
        }
        ctx.restore();
    }
}

/* ==========================================================================
   LV.5 KILLER SELF-EFFECT: 360° CELESTIAL ORBIT & STAGE-2 AURORA VEIL
   (isFront = false drawn behind operative; isFront = true drawn in front)
   ========================================================================== */
export function renderPurifyPossessionLayer(ctx, entity, isFront) {
    const poss = vfx.possessions.get(entity);
    if (!poss || !entity || poss.remaining <= 0) return;

    const fade = clamp01(poss.remaining / 0.85);
    const masterAlpha = fade * (poss.orbitAlpha > 0 ? 1 : 0.9);
    const cx = entity.x;
    const cy = entity.y;

    ctx.save();

    // BACK LAYER ONLY: Soft moonlight ground aura, tilted orbital rings & Stage-2 Tranquil Aurora Veil
    if (!isFront) {
        // Stage-2 glassy moonlight expansion ripple on reappearance
        if (poss.rippleT > 0 && poss.rippleT < 1) {
            const rt = poss.rippleT;
            const rr = 14 + easeOutCubic(rt) * 56;
            ctx.strokeStyle = `rgba(186, 230, 253, ${((1 - rt) * 0.72 * fade).toFixed(3)})`;
            ctx.lineWidth = 2.4 * (1 - rt * 0.5);
            ctx.beginPath();
            ctx.arc(cx, cy, rr, 0, Math.PI * 2);
            ctx.stroke();
        }

        // Stage-2 Tranquil Aurora Veil flowing cleanly behind the operative (keeps body 100% clear)
        if (poss.auroraIntensity > 0.02) {
            const aInt = poss.auroraIntensity * fade;
            const backAng = (entity.angle || 0) + Math.PI;
            ctx.save();
            ctx.translate(cx, cy);
            ctx.rotate(backAng);

            const ribbonCount = 3;
            for (let r = 0; r < ribbonCount; r++) {
                const phase = vfx.time * (2.6 + r * 0.5) + r * 1.9;
                const spreadY = (r - 1) * 11;
                const len = 46 + r * 6;
                const wave1 = Math.sin(phase) * 7;
                const wave2 = Math.cos(phase * 1.25) * 9;

                const rGrad = ctx.createLinearGradient(12, spreadY, len, spreadY + wave2);
                if (r === 1) {
                    rGrad.addColorStop(0.0, `rgba(254, 240, 138, ${(0.34 * aInt).toFixed(3)})`);
                    rGrad.addColorStop(0.55, `rgba(125, 211, 252, ${(0.24 * aInt).toFixed(3)})`);
                    rGrad.addColorStop(1.0, "rgba(56, 189, 248, 0)");
                } else {
                    rGrad.addColorStop(0.0, `rgba(56, 189, 248, ${(0.32 * aInt).toFixed(3)})`);
                    rGrad.addColorStop(0.55, `rgba(94, 234, 212, ${(0.22 * aInt).toFixed(3)})`);
                    rGrad.addColorStop(1.0, "rgba(125, 211, 252, 0)");
                }

                ctx.strokeStyle = rGrad;
                ctx.lineWidth = r === 1 ? 6.5 : 5.0;
                ctx.lineCap = "round";
                ctx.beginPath();
                ctx.moveTo(14, spreadY * 0.6);
                ctx.quadraticCurveTo(len * 0.55, spreadY + wave1, len, spreadY + wave2);
                ctx.stroke();
            }
            ctx.restore();
        }

        // Subtle tilted celestial orbital ring
        if (poss.orbitRadius > 6 && poss.orbitAlpha > 0.05) {
            const ringAlpha = 0.28 * poss.orbitAlpha * fade;
            ctx.strokeStyle = poss.stage >= 2
                ? `rgba(254, 240, 138, ${(ringAlpha * 1.2).toFixed(3)})`
                : `rgba(125, 211, 252, ${ringAlpha.toFixed(3)})`;
            ctx.lineWidth = 1.2;
            ctx.beginPath();
            ctx.ellipse(cx, cy, poss.orbitRadius, poss.orbitRadius * 0.68, 0, 0, Math.PI * 2);
            ctx.stroke();
        }
    }

    // 360° ORBITING STAR-WISPS (split by depth: behind vs in front of operative)
    if (poss.orbitAlpha > 0.02) {
        const wAlpha = poss.orbitAlpha * masterAlpha;
        for (let i = 0; i < poss.wisps.length; i++) {
            const w = poss.wisps[i];
            const wIsFront = w.depth >= 0;
            if (wIsFront !== isFront) continue;

            // Streaming stardust trail
            if (w.trail.length >= 2) {
                for (let t = 1; t < w.trail.length; t++) {
                    const frac = t / w.trail.length;
                    ctx.strokeStyle = w.gold
                        ? `rgba(254, 240, 138, ${(frac * 0.50 * wAlpha).toFixed(3)})`
                        : `rgba(125, 211, 252, ${(frac * 0.55 * wAlpha).toFixed(3)})`;
                    ctx.lineWidth = Math.max(1, w.size * frac * 0.8);
                    ctx.beginPath();
                    ctx.moveTo(w.trail[t - 1].x, w.trail[t - 1].y);
                    ctx.lineTo(w.trail[t].x, w.trail[t].y);
                    ctx.stroke();
                }
            }

            // Crisp 4-point star glint (zero shadowBlur)
            const s = w.size * (poss.stage >= 2 ? 1.18 : 1.0);
            ctx.fillStyle = w.gold
                ? `rgba(254, 249, 195, ${(0.35 * wAlpha).toFixed(3)})`
                : `rgba(186, 230, 253, ${(0.35 * wAlpha).toFixed(3)})`;
            ctx.beginPath();
            ctx.arc(w.currX, w.currY, s * 1.55, 0, Math.PI * 2);
            ctx.fill();

            ctx.fillStyle = w.gold
                ? `rgba(254, 240, 138, ${(0.95 * wAlpha).toFixed(3)})`
                : `rgba(224, 242, 254, ${(0.95 * wAlpha).toFixed(3)})`;
            ctx.beginPath();
            ctx.moveTo(w.currX, w.currY - s * 1.45);
            ctx.lineTo(w.currX + s * 0.45, w.currY - s * 0.45);
            ctx.lineTo(w.currX + s * 1.45, w.currY);
            ctx.lineTo(w.currX + s * 0.45, w.currY + s * 0.45);
            ctx.lineTo(w.currX, w.currY + s * 1.45);
            ctx.lineTo(w.currX - s * 0.45, w.currY + s * 0.45);
            ctx.lineTo(w.currX - s * 1.45, w.currY);
            ctx.lineTo(w.currX - s * 0.45, w.currY - s * 0.45);
            ctx.closePath();
            ctx.fill();
        }
    }

    ctx.restore();
}

/* ==========================================================================
   SYNCED 3-ZONE KILL BANNER (ANCHORED 10px RIGHT OF HUD HEALTH BOX)
   ========================================================================== */
export function renderEasyPurifyBanner(ctx, canvasWidth, canvasHeight) {
    const b = vfx.banner;
    if (!b) return;
    preloadEasyPurifyBadges("./");

    const el = vfx.time - b.startTime;
    if (el < 0 || el >= PURIFY_TIMING.TOTAL) return;

    const enterT = easeOutBackSoft(clamp01(el / 0.30));
    const exitT = el > PURIFY_TIMING.HOLD_END
        ? easeInCubic(clamp01((el - PURIFY_TIMING.HOLD_END) / (PURIFY_TIMING.TOTAL - PURIFY_TIMING.HOLD_END)))
        : 0;
    const masterAlpha = clamp01(el / 0.16) * (1 - exitT);

    const W = 320;
    const H = 62;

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

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = masterAlpha;

    // Deep midnight celestial backing panel
    const bgGrad = ctx.createLinearGradient(x, y, x + W, y + H);
    bgGrad.addColorStop(0.0, "rgba(8, 22, 48, 0.92)");
    bgGrad.addColorStop(0.55, "rgba(12, 34, 68, 0.90)");
    bgGrad.addColorStop(1.0, "rgba(15, 23, 42, 0.94)");

    ctx.fillStyle = bgGrad;
    ctx.strokeStyle = b.tier >= 5 ? "rgba(254, 240, 138, 0.85)" : "rgba(56, 189, 248, 0.78)";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, W, H, 8);
    else ctx.rect(x, y, W, H);
    ctx.fill();
    ctx.stroke();

    // Zone 1 (Left): Current Tier PNG Badge
    const badgeCx = x + 31;
    const badgeCy = y + H * 0.5;
    const popGlow = el >= PURIFY_TIMING.POP_TIME ? 1.0 : 0.45;
    drawPurifyBadgeSprite(ctx, b.tier, badgeCx, badgeCy, 44, popGlow, masterAlpha);

    // Zone 2 (Center): PURIFIED BY + Killer Name + Tier Progress Rail
    const textX = x + 62;
    ctx.textAlign = "left";
    ctx.font = "bold 9px 'Share Tech Mono', monospace";
    ctx.fillStyle = b.isHeadshot ? "#fde047" : "#7dd3fc";
    ctx.fillText(b.isHeadshot ? "PURIFIED • HEADSHOT" : "PURIFIED BY • 蔚藍星空", textX, y + 18);

    ctx.font = "900 13px 'Inter', sans-serif";
    ctx.fillStyle = "#f8fafc";
    const shortName = b.killerName.length > 14 ? `${b.killerName.slice(0, 13)}…` : b.killerName;
    ctx.fillText(shortName, textX, y + 35);

    // Progress rail
    const barX = textX;
    const barY = y + 44;
    const barW = 148;
    const barH = 5;
    ctx.fillStyle = "rgba(148, 163, 184, 0.24)";
    ctx.fillRect(barX, barY, barW, barH);

    const railGrad = ctx.createLinearGradient(barX, barY, barX + barW, barY);
    railGrad.addColorStop(0.0, "#38bdf8");
    railGrad.addColorStop(1.0, "#fef08a");
    ctx.fillStyle = railGrad;
    ctx.fillRect(barX, barY, Math.round(barW * b.progress), barH);

    ctx.font = "bold 8px 'Share Tech Mono', monospace";
    ctx.fillStyle = "#bae6fd";
    const mutTag = b.mutated ? (b.tier >= 5 ? " • MUTATED" : ` • ${b.expGain}× EXP`) : "";
    const counterText = (b.tier >= 5 ? `LV.5 MAX • ${b.kills}` : `LV.${b.tier} • ${b.kills}/${b.nextReq}`) + mutTag;
    ctx.fillText(counterText, barX, y + 57);

    // Zone 3 (Right): 5 Glowing Star Slots (Lv.1..Lv.5)
    const slotStartX = x + 224;
    const slotY = y + H * 0.5;
    for (let s = 1; s <= 5; s++) {
        const sx = slotStartX + (s - 1) * 18;
        const lit = s <= b.tier;
        const sr = lit ? 5.2 : 3.6;

        if (lit) {
            ctx.fillStyle = s === 5 ? "rgba(254, 240, 138, 0.28)" : "rgba(56, 189, 248, 0.28)";
            ctx.beginPath();
            ctx.arc(sx, slotY, 8.2, 0, Math.PI * 2);
            ctx.fill();
        }

        ctx.fillStyle = lit ? (s === 5 ? "#fef08a" : "#7dd3fc") : "rgba(148, 163, 184, 0.30)";
        ctx.beginPath();
        ctx.moveTo(sx, slotY - sr);
        ctx.lineTo(sx + sr * 0.36, slotY - sr * 0.36);
        ctx.lineTo(sx + sr, slotY);
        ctx.lineTo(sx + sr * 0.36, slotY + sr * 0.36);
        ctx.lineTo(sx, slotY + sr);
        ctx.lineTo(sx - sr * 0.36, slotY + sr * 0.36);
        ctx.lineTo(sx - sr, slotY);
        ctx.lineTo(sx - sr * 0.36, slotY - sr * 0.36);
        ctx.closePath();
        ctx.fill();
    }

    ctx.restore();
}
