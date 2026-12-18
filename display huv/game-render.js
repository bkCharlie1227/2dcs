/* ==========================================================================
   MAIN GAME CANVAS RENDERER (MAP, SMOKE FOG, CHARACTERS, CROSSHAIR & SCOPE)
   ========================================================================== */
import {
    world,
    matchState,
    c4State,
    practiceState,
    mouse,
    FIXED_VISION_RANGE,
    FIXED_VISION_HALF_FOV,
    normalizeAngle,
    TORSO_RADIUS,
    HEAD_RADIUS,
    HEAD_OFFSET,
    OPERATIVE_RIG_CONFIG,
    STREAK_THEMES,
    artAssets,
    getEquippedSkinId,
    getTopDownWeaponConfig,
    getWeaponHandAnchors,
    getWeaponMuzzleWorldPos,
    getAWPScopeConfig,
    getActiveFocus
} from '../state.js';

if (typeof window !== 'undefined') {
    artAssets.preloadTopDownArt('./');
    artAssets.preloadAllSkins('./');
    artAssets.preloadStreakBadges('./');
    artAssets.preloadHEKillFrames('./');
}
import { MAP } from '../js-map-physics/dedust2map.js';
import {
    checkWallCollision,
    getLineOfSight,
    getMapLineOfSight,
    computeSmokePolygon,
    isInsideSmoke,
    isPointInFire,
    isPointVisibleToTeam,
    getRayObstacleEndpoint,
    canBulletPenetrateTo
} from '../js-map-physics/map-physics.js';
import { WEAPONS } from '../combat-match/weapon-behavior.js';
import { renderRadar } from './radar.js';
import {
    updateExpertSoulHarvest,
    renderSoulPossessionLayer,
    renderExpertSoulFinisher,
    renderSoulInjectionStreams,
    renderExpertKillBanner,
    getSoulShakeOffset
} from '../expert-soul-harvest.js';
import {
    updateEasyPurify,
    renderPurifyPossessionLayer,
    renderEasyPurifyFinisher,
    renderEasyPurifySkyBlessings,
    renderEasyPurifyBanner
} from '../easy-purify.js';
import {
    updateHardCaught,
    renderCaughtPossessionLayer,
    renderHardCaughtFinisher,
    renderHardCaughtUplink,
    renderHardCaughtBanner
} from '../hard-caught.js';
import { renderBotMutationPopup, isGoldApexBot } from '../bot/bot-evolution.js';
import {
    renderApocalypseClones,
    renderApocalypseEntityEffects,
    renderSixthSenseOverlay
} from '../apocalypse-abilities.js';
let lastSmokeTransitionTime = performance.now();
let recentFriendlyOrdnance = [];


if (typeof window !== 'undefined' && !window.__killBannerListenerBound) {
    window.__killBannerListenerBound = true;
    window.addEventListener('cs:playerKill', (e) => {
        const detail = e.detail || {};
        const skinId = detail.skinId || (detail.weaponKey ? getEquippedSkinId(detail.weaponKey) : null);
        if (!skinId) return;

        // Ensure assets are loaded if a kill occurs immediately
        artAssets.preloadAllSkins('./');

        world.activeKillBanner = {
            skinId,
            weaponKey: detail.weaponKey || null,
            isHeadshot: Boolean(detail.isHeadshot),
            startTime: performance.now() / 1000
        };
    });
}

/* ==========================================================================
   UTILITY VISIBILITY & SMOKE TRANSITION
   ========================================================================== */
function trackFriendlyGrenades(viewerTeam) {
    const now = world.gameTime;
    recentFriendlyOrdnance = recentFriendlyOrdnance.filter(item => (now - item.time) >= 0 && (now - item.time) < 0.55);

    for (let i = 0; i < world.grenades.length; i++) {
        const g = world.grenades[i];
        if (!g || !g.owner || g.owner.team !== viewerTeam) continue;

        const existing = recentFriendlyOrdnance.find(item => item.ref === g);
        if (existing) {
            existing.x = g.x;
            existing.y = g.y;
            existing.time = now;
        } else {
            recentFriendlyOrdnance.push({
                ref: g,
                type: g.type,
                x: g.x,
                y: g.y,
                time: now
            });
        }
    }
}

function isUtilityAreaInTeamSight(x, y, radius, viewerTeam, poly = null) {
    if (isPointVisibleToTeam(x, y, viewerTeam)) return true;

    if (poly && poly.length >= 3) {
        const stride = Math.max(1, Math.floor(poly.length / 8));
        for (let i = 0; i < poly.length; i += stride) {
            const p1 = poly[i];
            if (isPointVisibleToTeam(p1.x, p1.y, viewerTeam)) return true;
        }
        return false;
    }

    const checkR = Math.max(16, (radius || 60) * 0.9);
    const steps = 8;
    for (let i = 0; i < steps; i++) {
        const ang = (i / steps) * Math.PI * 2;
        if (isPointVisibleToTeam(x + Math.cos(ang) * checkR, y + Math.sin(ang) * checkR, viewerTeam)) {
            return true;
        }
    }
    return false;
}

function isUtilityEffectVisible(effect, viewerTeam, player, expectedType = null) {
    if (!effect) return false;
    if (player && player.isDead) return true;

    if (!effect._seenBy) effect._seenBy = {};
    if (effect._seenBy[viewerTeam]) return true;

    // 0. Reveal smoke/fire immediately when touching or affecting the player's body (even behind their vision cone)
    const focus = getActiveFocus() || player;
    if (focus && !focus.isDead) {
        const effR = effect.radius || effect.maxRadius || 60;
        const dFocus = Math.hypot(focus.x - effect.x, focus.y - effect.y);
        if (dFocus <= effR + TORSO_RADIUS + 24 && getMapLineOfSight(effect.x, effect.y, focus.x, focus.y)) {
            if (expectedType === "MOLOTOV") {
                if (isPointInFire(focus.x, focus.y, effect, TORSO_RADIUS + 20)) {
                    effect._seenBy[viewerTeam] = true;
                    return true;
                }
            } else {
                effect._seenBy[viewerTeam] = true;
                return true;
            }
        }
    }

    // 1. Direct team ownership or recent friendly detonation
    const isFriendlyOwner = (effect.owner && effect.owner.team === viewerTeam) || effect.team === viewerTeam;
    const isNearFriendlyDetonation = recentFriendlyOrdnance.some(item =>
        (!expectedType || item.type === expectedType) &&
        Math.hypot(item.x - effect.x, item.y - effect.y) < 115
    );

    if (isFriendlyOwner || isNearFriendlyDetonation) {
        effect._seenBy[viewerTeam] = true;
        return true;
    }

    // 2. Throttle team-sight checks on unseen smoke/fire to ~8Hz instead of every frame
    if (!effect._nextSightCheck) effect._nextSightCheck = {};
    if (world.gameTime < (effect._nextSightCheck[viewerTeam] || 0)) {
        return false;
    }
    effect._nextSightCheck[viewerTeam] = world.gameTime + 0.12;

    const checkRadius = effect.radius || effect.maxRadius || 60;
    if (isUtilityAreaInTeamSight(effect.x, effect.y, checkRadius, viewerTeam, effect.poly || null)) {
        effect._seenBy[viewerTeam] = true;
        return true;
    }

    return false;
}

export function updateSmokeTransition(activeFocus) {
    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0.001, (now - lastSmokeTransitionTime) / 1000));
    lastSmokeTransitionTime = now;
    if (world.gameState !== "PLAYING") return;

    if (!activeFocus || activeFocus.isDead || matchState.roundPhase === "BUY_TIME") {
        world.smokeVisionFactor = 0.0;
        return;
    }

    const targetFactor = isInsideSmoke(activeFocus.x, activeFocus.y) ? 1.0 : 0.0;
    const transitionSeconds = 1.0;

    if (world.smokeVisionFactor < targetFactor) {
        world.smokeVisionFactor = Math.min(targetFactor, world.smokeVisionFactor + dt / transitionSeconds);
    } else if (world.smokeVisionFactor > targetFactor) {
        world.smokeVisionFactor = Math.max(targetFactor, world.smokeVisionFactor - dt / transitionSeconds);
    }
}

export function canViewerSeePointAcrossSmoke(viewer, targetX, targetY, targetEntity = null) {
    if (!viewer) return true;
    if (targetEntity && (targetEntity === viewer || targetEntity.team === viewer.team)) {
        return true;
    }
    if (isInsideSmoke(targetX, targetY) || world.smokeVisionFactor >= 0.85) {
        return false;
    }
    return getLineOfSight(viewer.x, viewer.y, targetX, targetY);
}

/* ==========================================================================
   SMOKE POLYGON & SCREEN-SPACE FOG OVERLAY
   ========================================================================== */
function tracePolygonPath(ctx, effect) {
    ctx.beginPath();
    if (effect.poly && effect.poly.length >= 3) {
        ctx.moveTo(effect.poly[0].x, effect.poly[0].y);
        for (let p = 1; p < effect.poly.length; p++) {
            ctx.lineTo(effect.poly[p].x, effect.poly[p].y);
        }
        ctx.closePath();
    } else {
        ctx.arc(effect.x, effect.y, effect.radius, 0, Math.PI * 2);
    }
}

function drawSmokeBoundaryIndicator(ctx, cloud, activeFocus) {
    if (!cloud || cloud.life <= 0.05) return;

    const lifeRatio = Math.max(0, cloud.life / cloud.maxLife);
    const expiringPulse = cloud.life < 3.0 ? (0.55 + 0.45 * Math.sin(world.gameTime * 10)) : 1.0;
    const alpha = Math.min(0.92, (0.45 + lifeRatio * 0.45) * expiringPulse);

    const distToFocus = activeFocus ? Math.hypot(activeFocus.x - cloud.x, activeFocus.y - cloud.y) : Infinity;
    const nearOrInside = distToFocus <= (cloud.radius + 32);

    ctx.save();
    tracePolygonPath(ctx, cloud);

    ctx.strokeStyle = nearOrInside
        ? `rgba(125, 211, 252, ${alpha.toFixed(3)})`
        : `rgba(235, 242, 250, ${(alpha * 0.85).toFixed(3)})`;
    ctx.lineWidth = nearOrInside ? 2.6 : 2.0;
    ctx.stroke();

    ctx.setLineDash([10, 7]);
    ctx.lineDashOffset = -world.gameTime * 18;
    ctx.strokeStyle = `rgba(15, 23, 42, ${(alpha * 0.55).toFixed(3)})`;
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.restore();
}

function renderPlayerSmokeScreen(ctx, activeFocus, screenWidth, screenHeight) {
    if (!activeFocus || world.smokeVisionFactor <= 0.005) return;

    const ease = world.smokeVisionFactor * world.smokeVisionFactor * (3 - 2 * world.smokeVisionFactor);
    const screenFocusX = (activeFocus.x - world.cameraX - screenWidth / 2) * world.cameraZoom + screenWidth / 2;
    const screenFocusY = (activeFocus.y - world.cameraY - screenHeight / 2) * world.cameraZoom + screenHeight / 2;

    const cleanCenterRadius = TORSO_RADIUS * 1.3;
    const innerRadius = Math.max(8, (cleanCenterRadius + (220 - cleanCenterRadius) * (1 - ease)) * world.cameraZoom);
    const outerRadius = Math.max(30, (135 + 285 * (1 - ease)) * world.cameraZoom);

    const smokeOverlay = ctx.createRadialGradient(
        screenFocusX, screenFocusY, innerRadius,
        screenFocusX, screenFocusY, outerRadius
    );
    smokeOverlay.addColorStop(0.0, "rgba(155, 160, 165, 0.0)");
    smokeOverlay.addColorStop(0.55, `rgba(145, 150, 155, ${(0.90 * ease).toFixed(3)})`);
    smokeOverlay.addColorStop(1.0, `rgba(135, 140, 145, ${(0.98 * ease).toFixed(3)})`);
    ctx.fillStyle = smokeOverlay;
    ctx.fillRect(0, 0, screenWidth, screenHeight);

    if (world.smokeClouds.length > 0) {
        const viewerTeam = world.player ? world.player.team : world.playerTeam;
        ctx.save();
        ctx.translate(screenWidth / 2, screenHeight / 2);
        ctx.scale(world.cameraZoom, world.cameraZoom);
        ctx.translate(-screenWidth / 2, -screenHeight / 2);
        ctx.translate(-world.cameraX, -world.cameraY);
        for (let i = 0; i < world.smokeClouds.length; i++) {
            const cloud = world.smokeClouds[i];
            if (!isUtilityEffectVisible(cloud, viewerTeam, world.player, "SMOKE")) continue;
            drawSmokeBoundaryIndicator(ctx, cloud, activeFocus);
        }
        ctx.restore();
    }
}

/* ==========================================================================
   UTILITY TRAJECTORY PREVIEW, CROSSHAIR & AWP OPTICS
   ========================================================================== */
export function predictUtilityLandingSpot(thrower, wepKey, targetX, targetY, isExtended) {
    const wep = WEAPONS[wepKey];
    if (!wep || wep.category !== "grenade") return null;

    const throwAngle = Math.atan2(targetY - thrower.y, targetX - thrower.x);
    const throwSpeed = isExtended ? wep.speed * 2.0 : wep.speed;

    let spawnDist = 20;
    let simX = thrower.x + Math.cos(throwAngle) * spawnDist;
    let simY = thrower.y + Math.sin(throwAngle) * spawnDist;

    if (checkWallCollision(simX, simY, 8)) {
        const altX = thrower.x + Math.cos(throwAngle) * 42;
        const altY = thrower.y + Math.sin(throwAngle) * 42;
        if (!checkWallCollision(altX, altY, 8) && getMapLineOfSight(thrower.x, thrower.y, altX, altY)) {
            spawnDist = 42;
            simX = altX;
            simY = altY;
        } else {
            return null;
        }
    }

    let vx = Math.cos(throwAngle) * throwSpeed;
    let vy = Math.sin(throwAngle) * throwSpeed;
    let fuse = 1.5;
    const stepDt = 1 / 60;
    const drag = Math.pow(0.08, stepDt);

    for (let step = 0; step < 150; step++) {
        const nextX = simX + vx * stepDt;
        const nextY = simY + vy * stepDt;

        if (checkWallCollision(nextX, simY, 8)) vx *= -0.5;
        else simX = nextX;

        if (checkWallCollision(simX, nextY, 8)) vy *= -0.5;
        else simY = nextY;

        vx *= drag;
        vy *= drag;
        fuse -= stepDt;

        const speed = Math.hypot(vx, vy);
        if (wepKey === "HEGRENADE") {
            if (speed < 35) break;
        } else if (wepKey === "MOLOTOV") {
            if (fuse <= 0 || speed < 30) break;
        } else if (fuse <= 0) {
            break;
        }
    }

    return { x: simX, y: simY };
}

function drawCenterLandingMarker(ctx, x, y, color, label, labelOffsetY = -12, radius = 7) {
    ctx.save();

    ctx.strokeStyle = "rgba(0, 0, 0, 0.85)";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = color;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, 2.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.font = "bold 10px 'Share Tech Mono', monospace";
    ctx.textAlign = "center";
    ctx.fillStyle = "rgba(0, 0, 0, 0.85)";
    ctx.fillText(label, x + 1, y + labelOffsetY + 1);
    ctx.fillStyle = color;
    ctx.fillText(label, x, y + labelOffsetY);

    ctx.restore();
}

function renderUtilityLandingPreview(ctx) {
    const player = world.player;
    if (!player || player.isDead) return;
    if (!Number.isFinite(mouse.worldX) || !Number.isFinite(mouse.worldY)) return;

    const wepKey = player.getEquippedKey();
    const wep = player.getWeapon();
    if (!wep || wep.category !== "grenade") return;

    const leftSpot = predictUtilityLandingSpot(player, wepKey, mouse.worldX, mouse.worldY, false);
    const rightSpot = predictUtilityLandingSpot(player, wepKey, mouse.worldX, mouse.worldY, true);
    if (!leftSpot || !rightSpot) return;

    const leftColor = "#38bdf8";
    const rightColor = "#ffffff";
    const spotsOverlap = Math.hypot(rightSpot.x - leftSpot.x, rightSpot.y - leftSpot.y) < 16;

    if (spotsOverlap) {
        drawCenterLandingMarker(ctx, leftSpot.x, leftSpot.y, leftColor, "[L]", -14, 9);
        drawCenterLandingMarker(ctx, rightSpot.x, rightSpot.y, rightColor, "[R]", 18, 5);
    } else {
        drawCenterLandingMarker(ctx, leftSpot.x, leftSpot.y, leftColor, "[L]", -12, 7);
        drawCenterLandingMarker(ctx, rightSpot.x, rightSpot.y, rightColor, "[R]", -12, 7);
    }
}

let crosshairColorState = { r: 75, g: 85, b: 99, lastTick: performance.now() };

function getGroundOppositeGrey() {
    const hex = (typeof MAP.bgColor === "string" && MAP.bgColor.startsWith("#"))
        ? MAP.bgColor.slice(1)
        : "d2b48c";
    const fullHex = hex.length === 3
        ? hex.split("").map(c => c + c).join("")
        : hex.padEnd(6, "0");
    const r = parseInt(fullHex.slice(0, 2), 16) || 210;
    const g = parseInt(fullHex.slice(2, 4), 16) || 180;
    const b = parseInt(fullHex.slice(4, 6), 16) || 140;

    // Invert ground luminance into a high-contrast neutral grey
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const inv = Math.round(Math.max(48, Math.min(210, 255 - lum)));
    return { r: inv, g: Math.min(220, inv + 4), b: Math.min(230, inv + 10) };
}

function isPointInRectList(list, x, y) {
    if (!list) return false;
    for (let i = 0; i < list.length; i++) {
        const r = list[i];
        if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return true;
    }
    return false;
}

function getTargetCrosshairRGB(tx, ty) {
    // Maze crates, walls, and dark shaded tunnels -> crisp white
    if (
        isPointInRectList(MAP.walls, tx, ty) ||
        isPointInRectList(MAP.crates, tx, ty) ||
        isPointInRectList(MAP.shadedZones, tx, ty)
    ) {
        return { r: 255, g: 255, b: 255 };
    }

    // Smoke cloud -> deep charcoal grey for visibility against bright smoke
    if (isInsideSmoke(tx, ty)) {
        return { r: 31, g: 41, b: 55 };
    }

    // Molotov fire -> bright ice-white against orange flames
    if (world.firePatches.some(f => isPointInFire(tx, ty, f))) {
        return { r: 236, g: 254, b: 255 };
    }

    // Bombsite A / B red-tinted floor -> dark slate grey
    const inSiteA = MAP.siteA && tx >= MAP.siteA.x && tx <= MAP.siteA.x + MAP.siteA.w &&
        ty >= MAP.siteA.y && ty <= MAP.siteA.y + MAP.siteA.h;
    const inSiteB = MAP.siteB && tx >= MAP.siteB.x && tx <= MAP.siteB.x + MAP.siteB.w &&
        ty >= MAP.siteB.y && ty <= MAP.siteB.y + MAP.siteB.h;
    if (inSiteA || inSiteB) {
        return { r: 55, g: 65, b: 81 };
    }

    // Open ground -> luminance-opposite grey of MAP.bgColor
    return getGroundOppositeGrey();
}

function renderDynamicCrosshair(ctx, cx, cy) {
    const player = world.player;
    if (!player || player.isDead) return;

    const rawX = (typeof cx === "number" && Number.isFinite(cx)) ? cx : mouse.worldX;
    const rawY = (typeof cy === "number" && Number.isFinite(cy)) ? cy : mouse.worldY;
    if (!Number.isFinite(rawX) || !Number.isFinite(rawY)) return;

    const bloom = Number.isFinite(player.recoilBloom) ? player.recoilBloom : 0;
    const pWep = player.getWeapon();
    const wepKey = player.getEquippedKey();

    // Slightly larger reticle dimensions while keeping stance-locked gap
    const gap = Math.max(3, 5.5 + bloom * 115);
    const len = 11;

    const rawSpread = (pWep && Number.isFinite(pWep.spread)) ? pWep.spread : 0.02;
    const maxVisualSpread = wepKey === "VECTOR" ? Math.min(rawSpread, 0.075) : rawSpread;
    const tapLimit = wepKey === "DEAGLE" ? 1 : 2;
    const tapWindow = wepKey === "DEAGLE" ? 1.0 : 0.55;
    const activeTaps = (world.gameTime - (player.lastShotTime || 0) >= tapWindow) ? 0 : (player.tapCount || 0);

    const tapBase = Math.min(maxVisualSpread * 0.25, 0.006);
    const visualRampT = activeTaps <= tapLimit ? 0 : Math.min(1, (activeTaps - tapLimit) / 5);
    const visualSpread = tapBase + (maxVisualSpread - tapBase) * visualRampT;
    const spreadRadius = Math.max(1, (visualSpread + bloom * 0.55) * 320);

    // Project straight out from the held weapon's firing spot (foundation of the crosshair)
    const projectAlongFiringSpot = (muzzlePos) => {
        const dirX = Math.cos(muzzlePos.angle);
        const dirY = Math.sin(muzzlePos.angle);
        const forwardDist = Math.max(0, (rawX - muzzlePos.x) * dirX + (rawY - muzzlePos.y) * dirY);
        return {
            x: muzzlePos.x + dirX * forwardDist,
            y: muzzlePos.y + dirY * forwardDist
        };
    };

    const drawReticleAt = (tx, ty) => {
        const now = performance.now();
        const dt = Math.min(0.05, Math.max(0.001, (now - crosshairColorState.lastTick) / 1000));
        crosshairColorState.lastTick = now;

        const targetRGB = getTargetCrosshairRGB(tx, ty);
        const blend = 1 - Math.exp(-32 * dt);
        crosshairColorState.r += (targetRGB.r - crosshairColorState.r) * blend;
        crosshairColorState.g += (targetRGB.g - crosshairColorState.g) * blend;
        crosshairColorState.b += (targetRGB.b - crosshairColorState.b) * blend;

        const cr = Math.round(crosshairColorState.r);
        const cg = Math.round(crosshairColorState.g);
        const cb = Math.round(crosshairColorState.b);

        ctx.strokeStyle = `rgb(${cr}, ${cg}, ${cb})`;
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        ctx.moveTo(tx, ty - gap); ctx.lineTo(tx, ty - gap - len);
        ctx.moveTo(tx, ty + gap); ctx.lineTo(tx, ty + gap + len);
        ctx.moveTo(tx - gap, ty); ctx.lineTo(tx - gap - len, ty);
        ctx.moveTo(tx + gap, ty); ctx.lineTo(tx + gap + len, ty);
        ctx.stroke();

        ctx.strokeStyle = `rgba(${cr}, ${cg}, ${cb}, 0.28)`;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(tx, ty, spreadRadius, 0, Math.PI * 2);
        ctx.stroke();
    };

    ctx.save();
    if (wepKey === "DUALIES") {
        // Dynamically converge both left & right barrels at whatever distance you aim
        const leftMuzzle = getWeaponMuzzleWorldPos(player, "left", true);
        const rightMuzzle = getWeaponMuzzleWorldPos(player, "right", true);
        const midX = (leftMuzzle.x + rightMuzzle.x) * 0.5;
        const midY = (leftMuzzle.y + rightMuzzle.y) * 0.5;
        const dirX = Math.cos(player.angle);
        const dirY = Math.sin(player.angle);
        const forwardDist = Math.max(12, (rawX - midX) * dirX + (rawY - midY) * dirY);
        drawReticleAt(midX + dirX * forwardDist, midY + dirY * forwardDist);
    } else if (pWep && pWep.category !== "c4") {
        // Position shifts flexibly per weapon based on its firing/throw spot and barrel angle (no 26° run swing)
        const target = projectAlongFiringSpot(getWeaponMuzzleWorldPos(player, null, true));
        drawReticleAt(target.x, target.y);
    } else {
        drawReticleAt(rawX, rawY);
    }
    ctx.restore();

    for (let i = world.hitmarkers.length - 1; i >= 0; i--) {
        const hm = world.hitmarkers[i];
        if (!hm || !Number.isFinite(hm.x) || !Number.isFinite(hm.y)) continue;
        ctx.strokeStyle = hm.isHeadshot ? "#ef4444" : "#ffffff";
        ctx.lineWidth = 2;
        const hSize = 8;

        ctx.beginPath();
        ctx.moveTo(hm.x - hSize, hm.y - hSize);
        ctx.lineTo(hm.x + hSize, hm.y + hSize);
        ctx.moveTo(hm.x + hSize, hm.y - hSize);
        ctx.lineTo(hm.x - hSize, hm.y + hSize);
        ctx.stroke();
    }
}

function renderAWPScopeLaser(ctx, activeFocus) {
    if (!activeFocus || activeFocus.isDead || activeFocus.getEquippedKey() !== "AWP") {
        if (activeFocus) activeFocus._awpLaserVis = 0;
        return;
    }

    const nowSec = performance.now() / 1000;
    const dt = Math.min(0.05, Math.max(0.001, nowSec - (activeFocus._lastAwpLaserTick || nowSec)));
    activeFocus._lastAwpLaserTick = nowSec;

    const prevLx = activeFocus._lastLaserPosX !== undefined ? activeFocus._lastLaserPosX : activeFocus.x;
    const prevLy = activeFocus._lastLaserPosY !== undefined ? activeFocus._lastLaserPosY : activeFocus.y;
    const movedDist = Math.hypot(activeFocus.x - prevLx, activeFocus.y - prevLy);
    activeFocus._lastLaserPosX = activeFocus.x;
    activeFocus._lastLaserPosY = activeFocus.y;

    const isScoped = Boolean(activeFocus.isScoped);
    const isClipEmpty = activeFocus.getCurrentClip && activeFocus.getCurrentClip() <= 0;
    const isMoving = Boolean(activeFocus.isMoving) || movedDist > 0.25;
    const isShiftWalking = Boolean(activeFocus.isSilentWalking);
    const holdDur = OPERATIVE_RIG_CONFIG.stanceHoldDuration ?? 1.0;
    const timeSinceShot = (activeFocus.lastShotTime || 0) > 0 ? (world.gameTime - activeFocus.lastShotTime) : Infinity;
    const isShootingStance = timeSinceShot >= 0 && timeSinceShot < holdDur;

    // Smoothly cancel unscoped laser when sprint/moving animation is active; keep/restore on stance, Shift, or standstill
    let targetVis = 1.0;
    if (activeFocus.isReloading || isClipEmpty) {
        targetVis = 0.0;
    } else if (!isScoped && isMoving && !isShiftWalking && !isShootingStance) {
        targetVis = 0.0;
    }

    if (activeFocus._awpLaserVis === undefined) {
        activeFocus._awpLaserVis = targetVis;
    } else {
        const fadeSpeed = targetVis < activeFocus._awpLaserVis ? 9.0 : 11.0;
        activeFocus._awpLaserVis += (targetVis - activeFocus._awpLaserVis) * (1 - Math.exp(-fadeSpeed * dt));
        if (Math.abs(targetVis - activeFocus._awpLaserVis) < 0.003) {
            activeFocus._awpLaserVis = targetVis;
        }
    }

    const rawVis = activeFocus._awpLaserVis;
    if (rawVis <= 0.005) return;
    const vis = rawVis * rawVis * (3 - 2 * rawVis);

    const maxRange = isScoped ? 780 : (FIXED_VISION_RANGE || 520);
    const isLocalPlayer = activeFocus === world.player;
    const rawTargetX = isLocalPlayer ? mouse.worldX : activeFocus.x + Math.cos(activeFocus.angle) * maxRange;
    const rawTargetY = isLocalPlayer ? mouse.worldY : activeFocus.y + Math.sin(activeFocus.angle) * maxRange;
    if (!Number.isFinite(rawTargetX) || !Number.isFinite(rawTargetY)) return;

    const rawTargetDist = Math.hypot(rawTargetX - activeFocus.x, rawTargetY - activeFocus.y);
    if (rawTargetDist < 1) return;

    const muzzlePos = getWeaponMuzzleWorldPos(activeFocus, null, true);
    const angle = muzzlePos.angle;
    const muzzleReach = Math.hypot(muzzlePos.x - activeFocus.x, muzzlePos.y - activeFocus.y);
    const hasClearMuzzle = !checkWallCollision(muzzlePos.x, muzzlePos.y, 2) &&
        getMapLineOfSight(activeFocus.x, activeFocus.y, muzzlePos.x, muzzlePos.y);

    let startX = muzzlePos.x;
    let startY = muzzlePos.y;
    if (!hasClearMuzzle) {
        const clamped = getRayObstacleEndpoint(activeFocus.x, activeFocus.y, angle, muzzleReach);
        startX = clamped.x;
        startY = clamped.y;
    }

    const targetDist = Math.max(8, maxRange - muzzleReach);
    const endX = startX + Math.cos(angle) * targetDist;
    const endY = startY + Math.sin(angle) * targetDist;

    const hitPt = getRayObstacleEndpoint(startX, startY, angle, targetDist);
    const hitDist = Math.hypot(hitPt.x - startX, hitPt.y - startY);
    const isBlocked = hitDist < targetDist - 2;

    const speed = Math.hypot(activeFocus.vx || 0, activeFocus.vy || 0);
    const isSteady = isShiftWalking || isShootingStance || (!isMoving && speed <= 35);
    const smokeDim = isInsideSmoke(activeFocus.x, activeFocus.y) ? 0.35 : 1.0;
    const stateAlpha = isScoped ? (isSteady ? 0.85 : 0.38) : (isSteady ? 0.65 : 0.30);
    const baseAlpha = stateAlpha * smokeDim * vis;

    ctx.save();
    ctx.lineCap = "round";

    const beamGrad = ctx.createLinearGradient(startX, startY, hitPt.x, hitPt.y);
    beamGrad.addColorStop(0, `rgba(255, 55, 55, ${baseAlpha.toFixed(3)})`);
    beamGrad.addColorStop(1, `rgba(255, 45, 45, ${(baseAlpha * 0.55).toFixed(3)})`);

    ctx.beginPath();
    ctx.moveTo(startX, startY);
    ctx.lineTo(hitPt.x, hitPt.y);
    ctx.strokeStyle = `rgba(255, 30, 30, ${(baseAlpha * 0.22).toFixed(3)})`;
    ctx.lineWidth = isSteady ? 3.5 : 5.0;
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(startX, startY);
    ctx.lineTo(hitPt.x, hitPt.y);
    ctx.strokeStyle = beamGrad;
    ctx.lineWidth = isSteady ? 1.1 : 1.5;
    ctx.stroke();

    if (isBlocked) {
        ctx.beginPath();
        ctx.arc(hitPt.x, hitPt.y, 3.8, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(255, 50, 50, ${(0.28 * smokeDim * vis).toFixed(3)})`;
        ctx.fill();

        ctx.beginPath();
        ctx.arc(hitPt.x, hitPt.y, 1.7, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(255, 130, 130, ${(0.95 * smokeDim * vis).toFixed(3)})`;
        ctx.fill();

        const piercing = activeFocus.getWeapon ? (activeFocus.getWeapon().piercingPower ?? 0) : 0;
        const canWallbang = canBulletPenetrateTo(startX, startY, endX, endY, piercing);

        ctx.beginPath();
        ctx.setLineDash([4, 6]);
        ctx.moveTo(hitPt.x, hitPt.y);
        ctx.lineTo(endX, endY);
        ctx.strokeStyle = canWallbang
            ? `rgba(255, 175, 45, ${(0.55 * smokeDim * vis).toFixed(3)})`
            : `rgba(255, 65, 65, ${(0.22 * smokeDim * vis).toFixed(3)})`;
        ctx.lineWidth = 1.0;
        ctx.stroke();
        ctx.setLineDash([]);
    } else {
        ctx.beginPath();
        ctx.arc(endX, endY, 1.8, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(255, 90, 90, ${baseAlpha.toFixed(3)})`;
        ctx.fill();
    }

    ctx.restore();
}

function renderAWPScopeOverlay(ctx, screenWidth, screenHeight, scopeLevel = 1) {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const cx = screenWidth / 2;
    const cy = screenHeight / 2;
    const radius = Math.min(screenWidth, screenHeight) * 0.48;

    ctx.fillStyle = "rgba(0, 0, 0, 0.42)";
    ctx.beginPath();
    ctx.rect(0, 0, screenWidth, screenHeight);
    ctx.arc(cx, cy, radius, 0, Math.PI * 2, true);
    ctx.fill();

    ctx.strokeStyle = "rgba(17, 24, 39, 0.85)";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = "rgba(0, 0, 0, 0.45)";
    ctx.lineWidth = 1.0;
    ctx.beginPath();
    ctx.moveTo(cx - radius, cy);
    ctx.lineTo(cx + radius, cy);
    ctx.moveTo(cx, cy - radius);
    ctx.lineTo(cx, cy + radius);
    ctx.stroke();

    const hudY = cy + radius - 22;
    const pipW = 18;
    const pipH = 4;
    const pipGap = 5;
    const totalW = pipW * 3 + pipGap * 2;
    const startX = cx - totalW / 2;

    for (let i = 1; i <= 3; i++) {
        ctx.fillStyle = i <= scopeLevel ? "rgba(34, 211, 238, 0.85)" : "rgba(255, 255, 255, 0.20)";
        ctx.fillRect(startX + (i - 1) * (pipW + pipGap), hudY, pipW, pipH);
    }

    ctx.font = "bold 10px 'Share Tech Mono', monospace";
    ctx.textAlign = "center";
    ctx.fillStyle = "rgba(34, 211, 238, 0.85)";
    ctx.fillText(`ZOOM ${scopeLevel}/3`, cx, hudY - 5);

    ctx.restore();
}

/* ==========================================================================
   MODULAR WORLD RENDER PASSES
   ========================================================================== */
   function rectsOverlap(ax, ay, aw, ah, bx, by, bw, bh) {
    return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
}

function drawStaticMapDirect(g, vx, vy, vw, vh) {
    const bx = Math.max(0, vx);
    const by = Math.max(0, vy);
    const bw = Math.min(MAP.width, vx + vw) - bx;
    const bh = Math.min(MAP.height, vy + vh) - by;
    if (bw > 0 && bh > 0) {
        g.fillStyle = MAP.bgColor;
        g.fillRect(bx, by, bw, bh);
    }

    if (MAP.shadedZones && MAP.shadedZones.length > 0) {
        for (let i = 0; i < MAP.shadedZones.length; i++) {
            const zone = MAP.shadedZones[i];
            if (!rectsOverlap(zone.x, zone.y, zone.w, zone.h, vx, vy, vw, vh)) continue;

            const zGrad = g.createLinearGradient(zone.x, zone.y, zone.x + zone.w, zone.y);
            zGrad.addColorStop(0.0, "#64748b");
            zGrad.addColorStop(0.25, "#3f3f46");
            zGrad.addColorStop(0.55, "#18181b");
            zGrad.addColorStop(0.85, "#27272a");
            zGrad.addColorStop(1.0, "#52525b");

            g.fillStyle = zGrad;
            g.fillRect(zone.x, zone.y, zone.w, zone.h);

            g.strokeStyle = "rgba(0, 0, 0, 0.35)";
            g.lineWidth = 2;
            g.beginPath();
            for (let seamX = zone.x + 50; seamX < zone.x + zone.w; seamX += 65) {
                g.moveTo(seamX, zone.y);
                g.lineTo(seamX, zone.y + zone.h);
            }
            g.stroke();
        }
    }

    g.fillStyle = "rgba(220, 38, 38, 0.18)";
    g.strokeStyle = "rgba(220, 38, 38, 0.75)";
    g.lineWidth = 3;
    if (rectsOverlap(MAP.siteA.x, MAP.siteA.y, MAP.siteA.w, MAP.siteA.h, vx, vy, vw, vh)) {
        g.fillRect(MAP.siteA.x, MAP.siteA.y, MAP.siteA.w, MAP.siteA.h);
        g.strokeRect(MAP.siteA.x, MAP.siteA.y, MAP.siteA.w, MAP.siteA.h);
    }
    if (rectsOverlap(MAP.siteB.x, MAP.siteB.y, MAP.siteB.w, MAP.siteB.h, vx, vy, vw, vh)) {
        g.fillRect(MAP.siteB.x, MAP.siteB.y, MAP.siteB.w, MAP.siteB.h);
        g.strokeRect(MAP.siteB.x, MAP.siteB.y, MAP.siteB.w, MAP.siteB.h);
    }

    if (MAP.areas) {
        g.textAlign = "center";
        for (let i = 0; i < MAP.areas.length; i++) {
            const area = MAP.areas[i];
            if (area.x + 180 < vx || area.x - 180 > vx + vw || area.y + 40 < vy || area.y - 40 > vy + vh) continue;
            if (area.label.toLowerCase().includes("site") || area.label.toLowerCase().includes("boom")) {
                g.font = "900 24px 'Share Tech Mono'";
                g.fillStyle = "#ff3333";
            } else {
                g.font = "bold 13px 'Share Tech Mono'";
                g.fillStyle = "rgba(255, 190, 0, 0.65)";
            }
            g.fillText(area.label.toUpperCase(), area.x, area.y);
        }
    }

    g.fillStyle = "#5c4f3d";
    g.strokeStyle = "#383025";
    g.lineWidth = 3;
    for (let i = 0; i < MAP.walls.length; i++) {
        const wall = MAP.walls[i];
        if (!rectsOverlap(wall.x, wall.y, wall.w, wall.h, vx, vy, vw, vh)) continue;
        g.fillRect(wall.x, wall.y, wall.w, wall.h);
        g.strokeRect(wall.x, wall.y, wall.w, wall.h);
    }

    const crates = MAP.crates || [];
    if (crates.length > 0) {
        g.fillStyle = "#8a6d48";
        g.strokeStyle = "#4d3a24";
        for (let i = 0; i < crates.length; i++) {
            const crate = crates[i];
            if (!rectsOverlap(crate.x, crate.y, crate.w, crate.h, vx, vy, vw, vh)) continue;
            g.fillRect(crate.x, crate.y, crate.w, crate.h);
            g.strokeRect(crate.x, crate.y, crate.w, crate.h);
            g.beginPath();
            g.moveTo(crate.x, crate.y);
            g.lineTo(crate.x + crate.w, crate.y + crate.h);
            g.moveTo(crate.x + crate.w, crate.y);
            g.lineTo(crate.x, crate.y + crate.h);
            g.stroke();
        }
    }
}

function renderMapLayer(ctx, view, isLobby = false) {
    const vx = (view && Number.isFinite(view.x)) ? view.x : 0;
    const vy = (view && Number.isFinite(view.y)) ? view.y : 0;
    const vw = (view && Number.isFinite(view.w) && view.w > 0) ? view.w : MAP.width;
    const vh = (view && Number.isFinite(view.h) && view.h > 0) ? view.h : MAP.height;

    drawStaticMapDirect(ctx, vx, vy, vw, vh);

    if (!isLobby) {
        for (let i = 0; i < world.decals.length; i++) {
            const d = world.decals[i];
            if (d.x + d.size < vx || d.x - d.size > vx + vw || d.y + d.size < vy || d.y - d.size > vy + vh) continue;
            ctx.fillStyle = `rgba(139, 0, 0, ${d.alpha})`;
            ctx.beginPath();
            ctx.arc(d.x, d.y, d.size, 0, Math.PI * 2);
            ctx.fill();
        }

        if (matchState.roundPhase === "BUY_TIME") {
            ctx.strokeStyle = "rgba(239, 68, 68, 0.6)";
            ctx.lineWidth = 4;
            ctx.setLineDash([8, 8]);

            const ctB = MAP.spawnBoundsCT;
            ctx.strokeRect(ctB.x1, ctB.y1, ctB.x2 - ctB.x1, ctB.y2 - ctB.y1);

            const tB = MAP.spawnBoundsT;
            ctx.strokeRect(tB.x1, tB.y1, tB.x2 - tB.x1, tB.y2 - tB.y1);
            ctx.setLineDash([]);
        }
    }
}

function renderUtilityLayer(ctx, activeFocus, viewerTeam, player) {
    trackFriendlyGrenades(viewerTeam);

    // Fire Patches
    for (const fire of world.firePatches) {
        if (!isUtilityEffectVisible(fire, viewerTeam, player, "MOLOTOV")) continue;

        ctx.save();
        const fireAlpha = Math.min(0.62, fire.life / 2.0);
        const fireGrad = ctx.createRadialGradient(fire.x, fire.y, 12, fire.x, fire.y, fire.radius);
        fireGrad.addColorStop(0.0, `rgba(251, 146, 60, ${(fireAlpha * 1.15).toFixed(3)})`);
        fireGrad.addColorStop(0.7, `rgba(234, 88, 12, ${fireAlpha.toFixed(3)})`);
        fireGrad.addColorStop(1.0, `rgba(220, 38, 38, ${(fireAlpha * 0.75).toFixed(3)})`);

        ctx.fillStyle = fireGrad;
        tracePolygonPath(ctx, fire);
        ctx.fill();

        ctx.strokeStyle = `rgba(248, 113, 113, ${Math.min(0.95, fireAlpha * 1.4).toFixed(3)})`;
        ctx.lineWidth = 2.5;
        ctx.stroke();
        ctx.restore();
    }

    // Smoke Clouds
    for (const cloud of world.smokeClouds) {
        if (!isUtilityEffectVisible(cloud, viewerTeam, player, "SMOKE")) continue;

        ctx.save();
        const lifeRatio = Math.max(0, cloud.life / cloud.maxLife);
        const smokeGrad = ctx.createRadialGradient(cloud.x, cloud.y, 15, cloud.x, cloud.y, cloud.radius);
        smokeGrad.addColorStop(0.0, `rgba(185, 190, 195, ${(lifeRatio * 0.82).toFixed(3)})`);
        smokeGrad.addColorStop(0.75, `rgba(175, 180, 185, ${(lifeRatio * 0.74).toFixed(3)})`);
        smokeGrad.addColorStop(1.0, `rgba(165, 170, 175, ${(lifeRatio * 0.45).toFixed(3)})`);

        ctx.fillStyle = smokeGrad;
        tracePolygonPath(ctx, cloud);
        ctx.fill();
        ctx.restore();

        drawSmokeBoundaryIndicator(ctx, cloud, activeFocus);
    }

    // Shockwaves (Occluded behind walls and clipped to room geometry)
    for (const sw of world.shockwaves) {
        const isC4Blast = (sw.maxRadius || 0) >= 700;
        if (!isC4Blast && !isUtilityEffectVisible(sw, viewerTeam, player)) continue;
        if (!isC4Blast && activeFocus && !(player && player.isDead)) {
            if (!getMapLineOfSight(activeFocus.x, activeFocus.y, sw.x, sw.y)) continue;
        }

        if (!sw.poly && !isC4Blast) {
            sw.poly = computeSmokePolygon(sw.x, sw.y, sw.maxRadius || 260, 36);
        }

        ctx.save();
        if (sw.poly && sw.poly.length >= 3) {
            ctx.beginPath();
            ctx.moveTo(sw.poly[0].x, sw.poly[0].y);
            for (let p = 1; p < sw.poly.length; p++) {
                ctx.lineTo(sw.poly[p].x, sw.poly[p].y);
            }
            ctx.closePath();
            ctx.clip();
        }
        ctx.strokeStyle = sw.isPrimeUtility
            ? `rgba(250, 204, 21, ${sw.alpha})`
            : `rgba(255, 200, 100, ${sw.alpha})`;
        ctx.lineWidth = sw.isPrimeUtility ? 4.5 : 3;
        ctx.beginPath();
        ctx.arc(sw.x, sw.y, sw.radius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
    }

    // Active Grenades (Pixel-Art Sprites in Flight)
    for (const g of world.grenades) {
        const isFriendly = g.owner && g.owner.team === viewerTeam;
        const isVisible = isFriendly || (player && player.isDead) || isPointVisibleToTeam(g.x, g.y, viewerTeam);
        if (!isVisible) continue;

        ctx.save();
        ctx.translate(g.x, g.y);

        // Ground shadow
        ctx.fillStyle = "rgba(0, 0, 0, 0.35)";
        ctx.beginPath();
        ctx.ellipse(0, 4, 7, 3.5, 0, 0, Math.PI * 2);
        ctx.fill();

        if (g.isPrimeUtility) {
            ctx.strokeStyle = "rgba(250, 204, 21, 0.95)";
            ctx.lineWidth = 2.4;
            ctx.beginPath();
            ctx.arc(0, 0, 12, 0, Math.PI * 2);
            ctx.stroke();
        } else if (g.isExtended) {
            ctx.strokeStyle = "rgba(34, 211, 238, 0.85)";
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.arc(0, 0, 10, 0, Math.PI * 2);
            ctx.stroke();
        }

        const gSprite = artAssets.getTopDownSprite(g.type);
        if (gSprite) {
            const spin = (g.x + g.y) * 0.05;
            ctx.rotate(spin);
            ctx.imageSmoothingEnabled = false;
            const scale = g.isExtended ? 1.15 : 0.95;
            const dw = gSprite.width * scale;
            const dh = gSprite.height * scale;
            ctx.drawImage(gSprite, -dw * 0.5, -dh * 0.5, dw, dh);
        } else {
            ctx.fillStyle = g.type === "HEGRENADE" ? "#ef4444" : (g.type === "MOLOTOV" ? "#ea580c" : (g.type === "FLASH" ? "#facc15" : "#9ca3af"));
            ctx.beginPath();
            ctx.arc(0, 0, g.isExtended ? 8 : 6, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = g.isExtended ? "#22d3ee" : "#000000";
            ctx.lineWidth = 2;
            ctx.stroke();
        }
        ctx.restore();

        // Upright small red ▲ + yellow ! warning icon above 花樣年華 super grenades
        if (g.isPrimeUtility) {
            const pulse = 0.5 + 0.5 * Math.sin(world.gameTime * 14);
            const triSize = 7.5 + pulse * 1.1;
            const iconX = g.x;
            const iconY = g.y - 19 - pulse * 1.5;

            ctx.save();
            ctx.translate(iconX, iconY);

            ctx.beginPath();
            ctx.moveTo(0, -triSize);
            ctx.lineTo(triSize * 0.92, triSize * 0.72);
            ctx.lineTo(-triSize * 0.92, triSize * 0.72);
            ctx.closePath();

            ctx.fillStyle = "rgba(220, 38, 38, 0.94)";
            ctx.fill();
            ctx.strokeStyle = "#facc15";
            ctx.lineWidth = 1.5;
            ctx.stroke();

            ctx.fillStyle = "#fde047";
            ctx.font = "900 9px 'Inter', sans-serif";
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.fillText("!", 0, 0.8);
            ctx.restore();
        }
    }
}

function getC4BeepFlashIntensity() {
    if (!c4State.isPlanted) return 0;
    const pulseDuration = 0.14;
    const sinceBeep = c4State.beepTimer || 0;
    if (sinceBeep >= 0 && sinceBeep < pulseDuration) {
        return 1.0 - (sinceBeep / pulseDuration);
    }
    return 0;
}

function drawPlantedC4BrownBag(ctx, x, y) {
    const flash = getC4BeepFlashIntensity();

    ctx.save();
    ctx.translate(x, y);

    // Ground contact shadow
    ctx.fillStyle = "rgba(0, 0, 0, 0.35)";
    ctx.beginPath();
    ctx.ellipse(0, 3, 12, 7.5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Brown satchel bag body (matches carried C4 bag palette)
    ctx.fillStyle = "#7c4a21";
    ctx.strokeStyle = "#3b200c";
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    if (ctx.roundRect) {
        ctx.roundRect(-11, -8, 22, 16, 3.5);
    } else {
        ctx.rect(-11, -8, 22, 16);
    }
    ctx.fill();
    ctx.stroke();

    // Darker leather flap & strap detail
    ctx.fillStyle = "#5c3415";
    ctx.fillRect(-9, -6.5, 18, 4.5);
    ctx.fillRect(-9, 2.5, 18, 3.5);

    // Dark detonator keypad module in center
    ctx.fillStyle = "#18181b";
    ctx.strokeStyle = "#09090b";
    ctx.lineWidth = 1;
    ctx.fillRect(-5, -4.5, 10, 9);
    ctx.strokeRect(-5, -4.5, 10, 9);

    // Periodic red beep LED + radial light halo
    if (flash > 0.02) {
        const haloRadius = 10 + flash * 14;
        const halo = ctx.createRadialGradient(0, 0, 1, 0, 0, haloRadius);
        halo.addColorStop(0.0, `rgba(255, 60, 60, ${(0.95 * flash).toFixed(3)})`);
        halo.addColorStop(0.45, `rgba(239, 68, 68, ${(0.55 * flash).toFixed(3)})`);
        halo.addColorStop(1.0, "rgba(239, 68, 68, 0.0)");
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(0, 0, haloRadius, 0, Math.PI * 2);
        ctx.fill();
    }

    // Center LED diode (bright red on beep, dim dark red between beeps)
    ctx.fillStyle = flash > 0.02
        ? `rgba(255, 75, 75, ${(0.45 + 0.55 * flash).toFixed(3)})`
        : "rgba(127, 29, 29, 0.75)";
    ctx.beginPath();
    ctx.arc(0, 0, flash > 0.02 ? 2.4 : 1.6, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
}

function renderPlantedC4SmokeBeepLight(ctx, activeFocus, viewerTeam, player, screenWidth, screenHeight) {
    if (!c4State.isPlanted) return;

    const flash = getC4BeepFlashIntensity();
    if (flash <= 0.02) return;

    const isSpectator = Boolean(player && player.isDead);
    const isObscuredBySmoke = !isPointVisibleToTeam(c4State.plantX, c4State.plantY, viewerTeam) ||
        isInsideSmoke(c4State.plantX, c4State.plantY, 12) ||
        (world.smokeVisionFactor || 0) > 0.05;

    // Only needed when smoke is obscuring the C4 or blinding the viewer's screen
    if (!isObscuredBySmoke) return;

    if (!isSpectator) {
        if (!activeFocus || activeFocus.isDead) return;

        const isScopedAWP = activeFocus.isScoped && activeFocus.getEquippedKey() === "AWP";
        const scopeCfg = isScopedAWP ? getAWPScopeConfig(activeFocus.scopeLevel) : null;
        const visionRange = scopeCfg ? scopeCfg.visionRange : FIXED_VISION_RANGE;
        const halfFov = scopeCfg ? scopeCfg.halfFov : FIXED_VISION_HALF_FOV;

        const dx = c4State.plantX - activeFocus.x;
        const dy = c4State.plantY - activeFocus.y;
        const dist = Math.hypot(dx, dy);
        if (dist > visionRange) return;

        const angleDiff = Math.abs(normalizeAngle(Math.atan2(dy, dx) - activeFocus.angle));
        if (angleDiff > halfFov) return;

        // Solid walls still block the C4 beep light; smoke does not
        if (!getMapLineOfSight(activeFocus.x, activeFocus.y, c4State.plantX, c4State.plantY)) return;
    }

    ctx.save();
    ctx.translate(screenWidth / 2, screenHeight / 2);
    ctx.scale(world.cameraZoom, world.cameraZoom);
    ctx.translate(-screenWidth / 2, -screenHeight / 2);
    ctx.translate(-world.cameraX, -world.cameraY);
    ctx.translate(c4State.plantX, c4State.plantY);

    // Wide diffused red glow piercing through the smoke volume
    const outerRadius = 18 + flash * 22;
    const outerGlow = ctx.createRadialGradient(0, 0, 1, 0, 0, outerRadius);
    outerGlow.addColorStop(0.0, `rgba(255, 65, 65, ${(0.92 * flash).toFixed(3)})`);
    outerGlow.addColorStop(0.4, `rgba(239, 68, 68, ${(0.48 * flash).toFixed(3)})`);
    outerGlow.addColorStop(1.0, "rgba(239, 68, 68, 0.0)");
    ctx.fillStyle = outerGlow;
    ctx.beginPath();
    ctx.arc(0, 0, outerRadius, 0, Math.PI * 2);
    ctx.fill();

    // Crisp red LED core pinpoint
    ctx.fillStyle = `rgba(255, 195, 195, ${(0.95 * flash).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(0, 0, 2.3, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
}

function renderC4Objective(ctx, viewerTeam, player) {
    const isSpectator = Boolean(player && player.isDead);

    if (c4State.isDropped && (isPointVisibleToTeam(c4State.dropX, c4State.dropY, viewerTeam) || isSpectator)) {
        ctx.save();
        ctx.fillStyle = "#dc2626";
        ctx.fillRect(c4State.dropX - 10, c4State.dropY - 10, 20, 20);
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 2;
        ctx.strokeRect(c4State.dropX - 10, c4State.dropY - 10, 20, 20);
        ctx.restore();
    } else if (c4State.isPlanted && (isPointVisibleToTeam(c4State.plantX, c4State.plantY, viewerTeam) || isSpectator)) {
        drawPlantedC4BrownBag(ctx, c4State.plantX, c4State.plantY);

        const canSeeDefuseTether = viewerTeam === "CT" || isSpectator;
        if (canSeeDefuseTether && c4State.isBeingDefused && c4State.designatedDefuser &&
            Number.isFinite(c4State.designatedDefuser.x) && Number.isFinite(c4State.designatedDefuser.y)) {
            ctx.save();
            ctx.strokeStyle = "#22d3ee";
            ctx.lineWidth = 3;
            ctx.setLineDash([4, 4]);
            ctx.beginPath();
            ctx.moveTo(c4State.designatedDefuser.x, c4State.designatedDefuser.y);
            ctx.lineTo(c4State.plantX, c4State.plantY);
            ctx.stroke();
            ctx.restore();
        }
    }
}

function renderObjectivesAndItems(ctx, viewerTeam, player) {
    const isSpectator = Boolean(player && player.isDead);

    // Dropped Weapons & Grenades (Top-Down Pixel Art on Ground)
    for (const item of world.droppedWeapons) {
        if (isPointVisibleToTeam(item.x, item.y, viewerTeam) || isSpectator) {
            const cfg = getTopDownWeaponConfig(item.key, item.skin || null);
            const sprite = artAssets.getTopDownSprite(item.key, item.skin || null);
            const dropLen = cfg?.groundDropLength || 26;

            ctx.save();
            ctx.translate(item.x, item.y);

            // Subtle ground contact shadow
            ctx.fillStyle = "rgba(0, 0, 0, 0.24)";
            ctx.beginPath();
            ctx.ellipse(0, 2, dropLen * 0.42, 6, 0, 0, Math.PI * 2);
            ctx.fill();

            ctx.imageSmoothingEnabled = false;
            if (item.key === "DUALIES" && sprite && (sprite.left || sprite.right)) {
                const dualCfg = { ...(cfg || { facing: "UP", widthScale: 1.05 }), gripFromMuzzle: 0.5 };
                if (sprite.left) {
                    ctx.save();
                    ctx.translate(-5, -2);
                    ctx.rotate(-0.35);
                    drawTopDownGunSprite(ctx, sprite.left, dualCfg, dropLen);
                    ctx.restore();
                }
                if (sprite.right) {
                    ctx.save();
                    ctx.translate(5, 2);
                    ctx.rotate(0.45);
                    drawTopDownGunSprite(ctx, sprite.right, dualCfg, dropLen);
                    ctx.restore();
                }
            } else if (sprite && !sprite.left) {
                ctx.save();
                ctx.rotate(Math.PI / 5);
                drawTopDownGunSprite(
                    ctx,
                    sprite,
                    { ...(cfg || { facing: "UP", widthScale: 1.05 }), gripFromMuzzle: 0.5 },
                    dropLen
                );
                ctx.restore();
            } else {
                ctx.fillStyle = "#fbbf24";
                ctx.strokeStyle = "#000000";
                ctx.lineWidth = 1.5;
                ctx.fillRect(-8, -4, 16, 8);
                ctx.strokeRect(-8, -4, 16, 8);
            }

            ctx.font = "bold 8px sans-serif";
            ctx.fillStyle = item.skin ? "#fde047" : "#ffffff";
            ctx.strokeStyle = "rgba(0, 0, 0, 0.85)";
            ctx.lineWidth = 2;
            ctx.textAlign = "center";
            const dropLabel = item.key === "HEGRENADE" ? "HE" : item.key.substring(0, 6);
            ctx.strokeText(dropLabel, 0, -10);
            ctx.fillText(dropLabel, 0, -10);
            ctx.restore();
        }
    }
}

function drawTopDownGunSprite(ctx, drawable, cfg, targetLen) {
    if (!drawable) return false;
    const src = drawable.img || drawable;
    const sx = drawable.sx ?? 0;
    const sy = drawable.sy ?? 0;
    const srcW = drawable.sw ?? (src.naturalWidth || src.width);
    const srcH = drawable.sh ?? (src.naturalHeight || src.height);
    if (!src || !srcW || !srcH) return false;

    ctx.save();
    ctx.imageSmoothingEnabled = false;
    const facing = cfg?.facing || "UP";
    const widthScale = cfg?.widthScale ?? 1.05;
    const gripRatio = cfg?.gripFromMuzzle ?? 0.65;

    if (facing === "UP") {
        const drawH = targetLen;
        const drawW = (srcW / srcH) * drawH * widthScale;
        ctx.rotate(Math.PI / 2);
        ctx.drawImage(src, sx, sy, srcW, srcH, -drawW * 0.5, -drawH * gripRatio, drawW, drawH);
    } else {
        const drawW = targetLen;
        const drawH = (srcH / srcW) * drawW * widthScale;
        ctx.drawImage(src, sx, sy, srcW, srcH, -drawW * (1 - gripRatio), -drawH * 0.5, drawW, drawH);
    }
    ctx.restore();
    return true;
}

function drawTacticalArmSegment(ctx, sleeveColor, gloveColor, sx, sy, hx, hy, bendDir) {
    const armWidth = OPERATIVE_RIG_CONFIG.armWidth ?? 4.0;
    const gloveRadius = OPERATIVE_RIG_CONFIG.gloveRadius ?? 3.2;

    const mx = (sx + hx) * 0.5;
    const my = (sy + hy) * 0.5;
    const dx = hx - sx;
    const dy = hy - sy;
    const len = Math.hypot(dx, dy) || 1;
    const px = -dy / len;
    const py = dx / len;
    const elbowFlare = 5.0 * bendDir;
    const ex = mx + px * elbowFlare;
    const ey = my + py * elbowFlare;

    ctx.strokeStyle = "#09090b";
    ctx.lineWidth = armWidth + 1.6;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(ex, ey);
    ctx.lineTo(hx, hy);
    ctx.stroke();

    ctx.strokeStyle = sleeveColor;
    ctx.lineWidth = armWidth;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(ex, ey);
    ctx.lineTo(hx, hy);
    ctx.stroke();

    ctx.fillStyle = gloveColor;
    ctx.strokeStyle = "#09090b";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(hx, hy, gloveRadius, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
}

function renderCharacterWeapon(ctx, char, mountX, mountY, mountAngle, t, hands) {
    const wepKey = char.getEquippedKey();
    const wep = char.getWeapon();
    const skinId = char.activeWeaponSkins?.[wepKey] ||
        (char === world.player ? getEquippedSkinId(wepKey) : null);
    const cfg = getTopDownWeaponConfig(wepKey, skinId);
    const sprite = artAssets.getTopDownSprite(wepKey, skinId);

    // Dual Berettas: two separate left & right top-down pistol models
    if (wepKey === "DUALIES") {
        const toeInRad = ((cfg?.toeInAngleDeg ?? 6) * Math.PI) / 180;
        const sprintAngle = t * 0.35;
        const targetLen = cfg?.targetLength || 24;

        // Left pistol
        ctx.save();
        ctx.translate(hands.leftHandX, hands.leftHandY);
        ctx.rotate(toeInRad + sprintAngle);
        ctx.translate(cfg?.gunOffsetX || 0, cfg?.gunOffsetY || 0);
        const drewLeft = sprite?.left ? drawTopDownGunSprite(ctx, sprite.left, cfg, targetLen) : false;
        if (!drewLeft) {
            ctx.fillStyle = "#18181b";
            ctx.fillRect(-4, -2.5, 16, 5);
        }
        ctx.restore();

        // Right pistol
        ctx.save();
        ctx.translate(hands.rightHandX, hands.rightHandY);
        ctx.rotate(-toeInRad + sprintAngle);
        ctx.translate(cfg?.gunOffsetX || 0, cfg?.gunOffsetY || 0);
        const drewRight = sprite?.right ? drawTopDownGunSprite(ctx, sprite.right, cfg, targetLen) : false;
        if (!drewRight) {
            ctx.fillStyle = "#18181b";
            ctx.fillRect(-4, -2.5, 16, 5);
        }
        ctx.restore();
        return;
    }

    // Held C4 Explosive Pack (Slot 6)
    if (wepKey === "C4") {
        ctx.save();
        ctx.translate(mountX, mountY);
        ctx.rotate(mountAngle);
        ctx.fillStyle = "#7c4a21";
        ctx.strokeStyle = "#09090b";
        ctx.lineWidth = 1.5;
        ctx.fillRect(-5, -6, 12, 12);
        ctx.strokeRect(-5, -6, 12, 12);
        ctx.fillStyle = "#18181b";
        ctx.fillRect(-2, -4, 6, 8);
        const ledPulse = 0.55 + 0.45 * Math.sin(world.gameTime * 10);
        ctx.fillStyle = `rgba(239, 68, 68, ${ledPulse.toFixed(2)})`;
        ctx.fillRect(0, -1.5, 2.5, 3);
        ctx.restore();
        return;
    }

    // All Single Guns, Knife & Procedural Pixel-Art Grenades
    ctx.save();
    ctx.translate(mountX, mountY);
    ctx.rotate(mountAngle);
    if (cfg) {
        ctx.translate(cfg.gunOffsetX || 0, cfg.gunOffsetY || 0);
    }

    const targetLen = cfg?.targetLength || (wep.category === "sniper" ? 80 : (wep.category === "rifle" ? 62 : 26));
    const drawn = sprite ? drawTopDownGunSprite(ctx, sprite, cfg, targetLen) : false;

    if (!drawn) {
        ctx.fillStyle = "#18181b";
        const bLen = wep.category === "sniper" ? 28 : (wep.category === "rifle" ? 22 : (wep.category === "smg" ? 16 : 10));
        ctx.fillRect(-4, -3, bLen + 6, 6);
        ctx.fillStyle = "#09090b";
        ctx.fillRect(bLen + 2, -2, 6, 4);
    }
    ctx.restore();
}

let _goldApexAuraCanvas = null;

export function onCanvasContextRestored() {
    if (_goldApexAuraCanvas) {
        _goldApexAuraCanvas.width = 0;
        _goldApexAuraCanvas.height = 0;
        _goldApexAuraCanvas = null;
    }
    if (renderEffectsAndVision._pVisCache) {
        renderEffectsAndVision._pVisCache.clear();
    }
}

function getGoldApexAuraCanvas() {
    if (_goldApexAuraCanvas || typeof document === "undefined") return _goldApexAuraCanvas;
    const size = 96;
    const c = document.createElement("canvas");
    c.width = size;
    c.height = size;
    const g = c.getContext("2d");
    const cx = size * 0.5;
    const cy = size * 0.5;

    // Soft radial golden-amber aura (baked once -> zero per-frame gradient or shadowBlur cost)
    const grad = g.createRadialGradient(cx, cy, 12, cx, cy, 42);
    grad.addColorStop(0.0, "rgba(254, 240, 138, 0.42)");
    grad.addColorStop(0.45, "rgba(234, 179, 8, 0.24)");
    grad.addColorStop(0.78, "rgba(217, 119, 6, 0.08)");
    grad.addColorStop(1.0, "rgba(217, 119, 6, 0.0)");
    g.fillStyle = grad;
    g.beginPath();
    g.arc(cx, cy, 42, 0, Math.PI * 2);
    g.fill();

    // Sleek metallic gold outer ring (no holy rays)
    g.strokeStyle = "rgba(250, 204, 21, 0.58)";
    g.lineWidth = 1.6;
    g.beginPath();
    g.arc(cx, cy, 27, 0, Math.PI * 2);
    g.stroke();

    _goldApexAuraCanvas = c;
    return c;
}

function drawGoldApexAura(ctx, torsoRadius) {
    const auraSprite = getGoldApexAuraCanvas();
    if (!auraSprite) return;
    const pulse = 0.5 + 0.5 * Math.sin(world.gameTime * 3.8);
    const drawSize = (torsoRadius * 4.4) * (0.97 + pulse * 0.06);
    ctx.drawImage(auraSprite, -drawSize * 0.5, -drawSize * 0.5, drawSize, drawSize);
}

function drawHolyLightAura(ctx, torsoRadius) {
    const pulse = 0.5 + 0.5 * Math.sin(world.gameTime * 5.2);
    const outerRadius = torsoRadius + 16 + pulse * 5;

    ctx.save();

    // Soft radiant golden holy-light glow
    const glow = ctx.createRadialGradient(0, 0, torsoRadius * 0.65, 0, 0, outerRadius);
    glow.addColorStop(0.0, "rgba(255, 253, 224, 0.55)");
    glow.addColorStop(0.45, `rgba(253, 224, 71, ${(0.45 + pulse * 0.2).toFixed(3)})`);
    glow.addColorStop(0.8, "rgba(245, 158, 11, 0.22)");
    glow.addColorStop(1.0, "rgba(245, 158, 11, 0.0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, 0, outerRadius, 0, Math.PI * 2);
    ctx.fill();

    // Slowly rotating divine light rays
    const rayCount = 8;
    const rot = world.gameTime * 1.15;
    ctx.strokeStyle = `rgba(254, 249, 195, ${(0.55 + pulse * 0.3).toFixed(3)})`;
    ctx.lineWidth = 2.0;
    for (let i = 0; i < rayCount; i++) {
        const a = rot + (i * Math.PI * 2) / rayCount;
        const rInner = torsoRadius + 3;
        const rOuter = torsoRadius + 11 + (i % 2 === 0 ? 4 : 0) + pulse * 2.5;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * rInner, Math.sin(a) * rInner);
        ctx.lineTo(Math.cos(a) * rOuter, Math.sin(a) * rOuter);
        ctx.stroke();
    }

    // Crisp luminous golden halo ring
    ctx.strokeStyle = `rgba(254, 240, 138, ${(0.75 + pulse * 0.25).toFixed(3)})`;
    ctx.lineWidth = 2.2;
    ctx.shadowColor = "rgba(250, 204, 21, 0.9)";
    /* shadowBlur disabled for FPS */
    ctx.beginPath();
    ctx.arc(0, 0, torsoRadius + 5.5, 0, Math.PI * 2);
    ctx.stroke();

    ctx.restore();
}

function drawPracticeDamageMeter(ctx, char, activeFocus) {
    const timeSinceHit = world.gameTime - (char.practiceDmgLastHitTime ?? -99);
    const hasActiveDmg = (char.practiceDmgTotal || 0) > 0 && timeSinceHit >= 0 && timeSinceHit < 5.0;
    const totalDmg = hasActiveDmg ? Math.round(char.practiceDmgTotal) : 0;
    const elapsedCombat = hasActiveDmg
        ? Math.max(1.0, (char.practiceDmgLastHitTime - char.practiceDmgFirstHitTime))
        : 1.0;
    const dps = hasActiveDmg ? Math.round(char.practiceDmgTotal / elapsedCombat) : 0;
    const remainingRatio = hasActiveDmg ? Math.max(0, Math.min(1, 1.0 - (timeSinceHit / 5.0))) : 0;

    const baseY = char.y + char.radius + (char === activeFocus ? 22 : 14);
    const label = `DPS ${dps} | DMG ${totalDmg}`;
    const barW = 64;
    const barH = 4;
    const bx = char.x - barW / 2;

    ctx.save();
    ctx.font = "bold 9px 'Share Tech Mono', monospace";
    ctx.textAlign = "center";

    // Compact dark backing pill
    ctx.fillStyle = "rgba(0, 0, 0, 0.72)";
    ctx.fillRect(char.x - 42, baseY - 8, 84, 18);

    ctx.fillStyle = hasActiveDmg ? "#fde047" : "#9ca3af";
    ctx.fillText(label, char.x, baseY);

    // 5-second wash countdown bar
    const by = baseY + 4;
    ctx.fillStyle = "rgba(255, 255, 255, 0.16)";
    ctx.fillRect(bx, by, barW, barH);

    if (hasActiveDmg) {
        ctx.fillStyle = remainingRatio > 0.4 ? "#34d399" : (remainingRatio > 0.2 ? "#fbbf24" : "#f87171");
        ctx.fillRect(bx, by, barW * remainingRatio, barH);
    }

    ctx.restore();
}

function renderOperativeRig(ctx, char, renderAngle, isGoldBot, drawX = char.x, drawY = char.y, extraUnderlayFn = null) {
    const prevX = char._prevRenderX !== undefined ? char._prevRenderX : char.x;
    const prevY = char._prevRenderY !== undefined ? char._prevRenderY : char.y;
    const distMoved = Math.hypot(char.x - prevX, char.y - prevY);
    char._prevRenderX = char.x;
    char._prevRenderY = char.y;

    const wepKey = char.getEquippedKey();
    const isAwp = wepKey === "AWP";
    const isScoped = Boolean(char.isScoped) && isAwp;
    const holdDur = OPERATIVE_RIG_CONFIG.stanceHoldDuration ?? 1.0;
    const timeSinceShot = (char.lastShotTime || 0) > 0 ? (world.gameTime - char.lastShotTime) : Infinity;
    const isShooting = timeSinceShot >= 0 && timeSinceShot < holdDur;
    const isRecoilKick = timeSinceShot >= 0 && timeSinceShot < 0.14;
    const isMoving = Boolean(char.isMoving) || distMoved > 0.25;

    const nowSec = performance.now() / 1000;
    const frameDt = Math.min(0.05, Math.max(0.001, nowSec - (char._lastStanceTick || nowSec)));
    char._lastStanceTick = nowSec;

    const botEngagingStraight = Boolean(
        char.isBot && wepKey !== "DUALIES" && (isShooting || (char.targetEnemy && !char.targetEnemy.isDead))
    );
    const targetStance = (isMoving && !char.isSilentWalking && !isScoped && !isShooting && !botEngagingStraight) ? 1.0 : 0.0;
    char.stanceProgress = char.stanceProgress !== undefined ? char.stanceProgress : 0;

    if (botEngagingStraight && isShooting) {
        char.stanceProgress = 0;
    } else {
        // Fast raise into combat shot (22/s), smooth gradual ease-out into sprint carry (5.5/s)
        const transitionSpeed = targetStance < char.stanceProgress ? 22.0 : 5.5;
        char.stanceProgress += (targetStance - char.stanceProgress) * (1 - Math.exp(-transitionSpeed * frameDt));
        if (Math.abs(targetStance - char.stanceProgress) < 0.002) {
            char.stanceProgress = targetStance;
        }
    }

    const rawT = char.stanceProgress;
    const t = rawT * rawT * (3 - 2 * rawT);
    const runBob = Math.sin(world.gameTime * 14) * 2.0 * t;
    const recoilDisplacement = isRecoilKick ? 3.5 : 0;

    const skinId = char.activeWeaponSkins?.[wepKey] ||
        (char === world.player ? getEquippedSkinId(wepKey) : null);
    const baseHands = getWeaponHandAnchors(wepKey, skinId, t);

    const mountX = (1 - t) * (14 - recoilDisplacement) + t * 6;
    const mountY = (1 - t) * 6 + t * (12 + runBob);
    const mountAngle = (1 - t) * 0.0 + t * 0.45;

    const hands = {
        leftHandX: baseHands.leftHandX - recoilDisplacement,
        leftHandY: baseHands.leftHandY + (wepKey === "DUALIES" ? -runBob * 0.5 : runBob),
        rightHandX: baseHands.rightHandX - recoilDisplacement,
        rightHandY: baseHands.rightHandY + (wepKey === "DUALIES" ? runBob * 0.5 : runBob)
    };

    const isCT = char.team === "CT";
    const teamVest = isGoldBot ? "#a16207" : (isCT ? "#1e3a8a" : "#7f1d1d");
    const teamPlate = isGoldBot ? "#eab308" : (isCT ? "#2563eb" : "#b91c1c");
    const sleeveColor = isGoldBot ? "#713f12" : (isCT ? "#172554" : "#450a0a");
    const gloveColor = "#27272a";
    const showHelmet = (char.isApocalypseClone && char.owner) ? Boolean(char.owner.hasHelmet) : Boolean(char.hasHelmet);

    ctx.save();
    ctx.translate(drawX, drawY);
    ctx.rotate(renderAngle);

    const torso = char.getTorsoHitbox();

    if (char.isPracticeImmune && char.isPracticeImmune()) {
        drawHolyLightAura(ctx, torso.radius);
    } else if (isGoldBot) {
        drawGoldApexAura(ctx, torso.radius);
    }
    if (extraUnderlayFn) {
        extraUnderlayFn(ctx, torso.radius);
    }

    // LAYER 1 (BOTTOM): BODY (C4 Satchel, Torso Circle & Tactical Plate)
    if (char.hasC4 && !c4State.isPlanted) {
        ctx.fillStyle = "#7c4a21";
        ctx.strokeStyle = "#3b200c";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        if (ctx.roundRect) {
            ctx.roundRect(-torso.radius - 5, -7, 8, 14, 2.5);
        } else {
            ctx.rect(-torso.radius - 5, -7, 8, 14);
        }
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = "#5c3415";
        ctx.fillRect(-torso.radius - 4, -5, 3, 10);

        const ledPulse = 0.55 + 0.45 * Math.sin(world.gameTime * 8);
        ctx.fillStyle = `rgba(239, 68, 68, ${ledPulse.toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(-torso.radius - 2, 0, 1.4, 0, Math.PI * 2);
        ctx.fill();
    }

    ctx.fillStyle = teamVest;
    ctx.strokeStyle = "#09090b";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(0, 0, torso.radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = teamPlate;
    ctx.beginPath();
    if (ctx.roundRect) {
        ctx.roundRect(-8, -10, 16, 20, 4);
    } else {
        ctx.rect(-8, -10, 16, 20);
    }
    ctx.fill();

    // LAYER 2: ARMS / HANDS / SHOULDERS
    const shRad = OPERATIVE_RIG_CONFIG.shoulderRadius ?? 4.0;
    const shX = OPERATIVE_RIG_CONFIG.shoulderOffsetX ?? -2.0;
    const shY = OPERATIVE_RIG_CONFIG.shoulderOffsetY ?? 18.0;

    ctx.fillStyle = sleeveColor;
    ctx.strokeStyle = "#09090b";
    ctx.lineWidth = 1.5;

    ctx.beginPath();
    ctx.arc(shX, -shY, shRad, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(shX, shY, shRad, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    drawTacticalArmSegment(ctx, sleeveColor, gloveColor, shX, -shY, hands.leftHandX, hands.leftHandY, -1);
    drawTacticalArmSegment(ctx, sleeveColor, gloveColor, shX, shY, hands.rightHandX, hands.rightHandY, 1);

    // LAYER 3: GUN / HELD WEAPON / GRENADE
    renderCharacterWeapon(ctx, char, mountX, mountY, mountAngle, t, hands);

    // LAYER 4 (TOP-MOST): HEAD / HELMET
    const head = char.getHeadHitbox();
    ctx.fillStyle = isGoldBot ? (showHelmet ? "#ca8a04" : "#fef08a") : (showHelmet ? "#475569" : "#fbcfe8");
    ctx.strokeStyle = "#09090b";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(HEAD_OFFSET, 0, head.radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    if (showHelmet) {
        ctx.fillStyle = "#1e293b";
        ctx.fillRect(HEAD_OFFSET + 2, -3.5, 3, 7);
    }

    ctx.restore();
}

function renderEntitiesLayer(ctx, activeFocus, viewerTeam, player) {
    // Corpses
    for (const c of world.corpses) {
        ctx.save();
        ctx.translate(c.x, c.y);
        ctx.rotate(c.angle);
        ctx.fillStyle = c.team === "CT" ? "#1e3a8a" : "#881337";
        ctx.beginPath();
        ctx.arc(0, 0, TORSO_RADIUS, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#000000";
        ctx.lineWidth = 2;
        ctx.stroke();

        ctx.fillStyle = "#fbcfe8";
        ctx.beginPath();
        ctx.arc(HEAD_OFFSET, 0, HEAD_RADIUS, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = "#ef4444";
        ctx.beginPath();
        ctx.moveTo(-6, -6); ctx.lineTo(6, 6);
        ctx.moveTo(6, -6); ctx.lineTo(-6, 6);
        ctx.stroke();
        ctx.restore();

        ctx.font = "bold 9px sans-serif";
        ctx.fillStyle = "#ef4444";
        ctx.textAlign = "center";
        ctx.fillText(`[DEAD] ${c.name}`, c.x, c.y - 22);
    }

    // Living Characters — Layer Order: Head > Gun > Arms/Hands/Shoulders > Body
    const visibleMutationPopups = [];
    const nowVisSec = performance.now() / 1000;
    for (const char of world.allCharacters) {
        if (!char) continue;

        const isEnemyChar = char.team !== viewerTeam && !(player && player.isDead);
        const rawVisible = !isEnemyChar ||
            (isPointVisibleToTeam(char.x, char.y, viewerTeam) && canViewerSeePointAcrossSmoke(activeFocus, char.x, char.y, char));
        const smokeFade = (isEnemyChar && world.smokeVisionFactor > 0.01)
            ? Math.max(0.0, 1.0 - world.smokeVisionFactor)
            : 1.0;
        const charAlpha = rawVisible ? smokeFade : 0.0;
        char._visAlpha = charAlpha;

        if (char.isDead) {
            if (charAlpha > 0.01) {
                renderSoulPossessionLayer(ctx, char, false, charAlpha);
                renderSoulPossessionLayer(ctx, char, true, charAlpha);
                renderPurifyPossessionLayer(ctx, char, false);
                renderPurifyPossessionLayer(ctx, char, true);
                renderCaughtPossessionLayer(ctx, char, false, charAlpha);
                renderCaughtPossessionLayer(ctx, char, true, charAlpha);
            }
            continue;
        }

        if (!rawVisible || charAlpha <= 0.01) {
            char._wasRawVisible = false;
            continue;
        }
        const justAppeared = !char._wasRawVisible;
        char._wasRawVisible = true;
        const drawX = char.x;
        const drawY = char.y;
        const fadeShiftX = 0;
        const fadeShiftY = 0;
        ctx.globalAlpha = charAlpha;

        const nowSec = performance.now() / 1000;
        const frameDt = Math.min(0.05, Math.max(0.001, nowSec - (char._lastAngleTick || nowSec)));
        char._lastAngleTick = nowSec;
        const isGoldBot = isGoldApexBot(char);

        // Smooth high-refresh visual interpolation synced 1:1 with the bot's true AI vision & free-look angle
        let renderAngle = rawVisible ? char.angle : (char._lastSeenAngle ?? char.angle);
        if (char.isBot) {
            const wepKey = char.getEquippedKey ? char.getEquippedKey() : "";
            const holdDur = OPERATIVE_RIG_CONFIG.stanceHoldDuration ?? 1.0;
            const timeSinceShot = (char.lastShotTime || 0) > 0 ? (world.gameTime - char.lastShotTime) : Infinity;
            const inCombatAngleLock = wepKey !== "DUALIES" && (
                (timeSinceShot >= 0 && timeSinceShot < holdDur) ||
                Boolean(char.targetEnemy && !char.targetEnemy.isDead)
            );
            if (justAppeared || inCombatAngleLock || char._smoothRenderAngle === undefined || !Number.isFinite(char._smoothRenderAngle)) {
                char._smoothRenderAngle = renderAngle;
            } else if (rawVisible) {
                const angDiff = normalizeAngle(char.angle - char._smoothRenderAngle);
                char._smoothRenderAngle = normalizeAngle(
                    char._smoothRenderAngle + angDiff * (1 - Math.exp(-22.0 * frameDt))
                );
            }
            renderAngle = char._smoothRenderAngle;
        }

        ctx.save();
        if (!rawVisible) ctx.translate(fadeShiftX, fadeShiftY);
        renderSoulPossessionLayer(ctx, char, false, charAlpha);
        renderPurifyPossessionLayer(ctx, char, false);
        renderCaughtPossessionLayer(ctx, char, false, charAlpha);
        ctx.restore();
        ctx.globalAlpha = charAlpha;

        renderOperativeRig(ctx, char, renderAngle, isGoldBot, drawX, drawY);

        ctx.save();
        if (!rawVisible) ctx.translate(fadeShiftX, fadeShiftY);
        renderSoulPossessionLayer(ctx, char, true, charAlpha);
        renderPurifyPossessionLayer(ctx, char, true);
        renderCaughtPossessionLayer(ctx, char, true, charAlpha);
        ctx.restore();
        ctx.globalAlpha = charAlpha;

        // Health Bar
        if (char.health < 100) {
            ctx.fillStyle = "rgba(0, 0, 0, 0.6)";
            ctx.fillRect(drawX - 20, drawY - 28, 40, 5);
            ctx.fillStyle = isGoldBot ? "#facc15" : (char.team === "CT" ? "#60a5fa" : "#f87171");
            ctx.fillRect(drawX - 20, drawY - 28, (char.health / 100) * 40, 5);
        }

        // Name Tag
        ctx.font = "bold 10px sans-serif";
        ctx.fillStyle = isGoldBot ? "#fde047" : (char.team === "CT" ? "#93c5fd" : "#fca5a5");
        ctx.textAlign = "center";
        const displayTag = char.isBot ? `${char.name} [${char.archetype}]` : char.name;
        ctx.fillText(displayTag, drawX, drawY - 32);

        // Tap-Reset Cooldown & Progressive Recoil Rage Bar
        if (char === activeFocus) {
            const wepKey = char.getEquippedKey();
            const isDeagle = wepKey === "DEAGLE";
            const TAP_COOLDOWN_WINDOW = char.tapCooldownDuration || (isDeagle ? 1.0 : 0.55);
            const timeSinceLastShot = world.gameTime - (char.lastShotTime || 0);
            const taps = char.tapCount || 0;

            if (taps > 0 && timeSinceLastShot >= 0 && timeSinceLastShot < TAP_COOLDOWN_WINDOW) {
                const accurateLimit = isDeagle ? 1 : 2;
                const excessTaps = Math.max(0, taps - accurateLimit);
                const decayRatio = 1.0 - (timeSinceLastShot / TAP_COOLDOWN_WINDOW);
                const fillRatio = Math.max(0.05, Math.min(1.0, decayRatio));
                const barW = 36;
                const barH = 4;
                const bx = char.x - barW / 2;
                const by = char.y + char.radius + 10;

                ctx.fillStyle = "rgba(0, 0, 0, 0.75)";
                ctx.fillRect(bx - 1, by - 1, barW + 2, barH + 2);

                // Cyan = inside accurate 2-tap (1-tap Deagle) window; Amber -> Red = progressive rage spread
                ctx.fillStyle = excessTaps >= 3
                    ? "#ef4444"
                    : (excessTaps >= 1 ? "#f59e0b" : "#22d3ee");
                ctx.fillRect(bx, by, barW * fillRatio, barH);
            }
        }

        if (world.gameMode === "PRACTICE" && practiceState.showDamageMeter) {
            drawPracticeDamageMeter(ctx, char, activeFocus);
        }

        renderApocalypseEntityEffects(ctx, char);

        if (char._mutationPopup && charAlpha > 0.01) {
            visibleMutationPopups.push({ char, alpha: charAlpha });
        }
    }

    // Render active & fading Shadow Clones (分身術) using the exact same operative rig
    renderApocalypseClones(ctx, activeFocus, viewerTeam, player, canViewerSeePointAcrossSmoke, renderOperativeRig);

    // Outermost Entity Layer: DNA Mutation Pop-Ups (always above all name tags & health bars)
    for (let i = 0; i < visibleMutationPopups.length; i++) {
        const entry = visibleMutationPopups[i];
        ctx.save();
        ctx.globalAlpha = entry.alpha;
        renderBotMutationPopup(ctx, entry.char);
        ctx.restore();
    }

    ctx.globalAlpha = 1.0;
}

function renderEffectsAndVision(ctx, activeFocus, viewerTeam, player) {
    // Sound Ripples
    const viewerInSmoke = activeFocus && isInsideSmoke(activeFocus.x, activeFocus.y);
    if (!viewerInSmoke) {
        for (let i = world.soundRipples.length - 1; i >= 0; i--) {
            const s = world.soundRipples[i];
            const isFriendly = s.owner && s.owner.team === viewerTeam;
            const distToFocus = activeFocus ? Math.hypot(s.x - activeFocus.x, s.y - activeFocus.y) : Infinity;

            if (!isFriendly && (distToFocus > 200 || isInsideSmoke(s.x, s.y))) continue;

            const drawX = isFriendly ? s.x : (s.x + (s.fuzzX || 0));
            const drawY = isFriendly ? s.y : (s.y + (s.fuzzY || 0));

            ctx.save();
            ctx.strokeStyle = isFriendly
                ? `rgba(96, 165, 250, ${s.alpha * 0.55})`
                : `rgba(239, 68, 68, ${s.alpha * 0.65})`;
            ctx.lineWidth = 2.5;
            ctx.beginPath();
            ctx.arc(drawX, drawY, s.radius, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
        }
    }

    // Bullets (Hitbox unchanged; optional minimal pixel-trail tracer for active 3-win streak theme)
    for (const b of world.bullets) {
        if (!Number.isFinite(b.x) || !Number.isFinite(b.y) || !Number.isFinite(b.vx) || !Number.isFinite(b.vy)) continue;

        if (b.isHunterHoming) {
            ctx.save();
            ctx.strokeStyle = "#f97316";
            ctx.lineWidth = 3.8;
            ctx.beginPath();
            ctx.moveTo(b.x, b.y);
            ctx.lineTo(b.x - b.vx * 0.04, b.y - b.vy * 0.04);
            ctx.stroke();
            ctx.strokeStyle = "#fef08a";
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.moveTo(b.x, b.y);
            ctx.lineTo(b.x - b.vx * 0.025, b.y - b.vy * 0.025);
            ctx.stroke();
            ctx.restore();
            continue;
        }

        const theme = b.tracerTheme ? STREAK_THEMES[b.tracerTheme] : null;
        if (!theme) {
            ctx.strokeStyle = "#fbbf24";
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.moveTo(b.x, b.y);
            ctx.lineTo(b.x - b.vx * 0.03, b.y - b.vy * 0.03);
            ctx.stroke();
            continue;
        }

        const tailX = b.x - b.vx * 0.036;
        const tailY = b.y - b.vy * 0.036;
        const dx = b.x - tailX;
        const dy = b.y - tailY;
        const len = Math.hypot(dx, dy) || 1;
        const px = -dy / len;
        const py = dx / len;

        ctx.save();
        ctx.lineCap = "round";

        // Soft tinted outer halo
        ctx.strokeStyle = theme.tracerOuter;
        ctx.lineWidth = b.isAWP ? 5.2 : 4.2;
        ctx.beginPath();
        ctx.moveTo(tailX, tailY);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();

        // Crisp gradient core streak
        const grad = ctx.createLinearGradient(tailX, tailY, b.x, b.y);
        grad.addColorStop(0.0, "rgba(255, 255, 255, 0)");
        grad.addColorStop(0.45, theme.tracerMid);
        grad.addColorStop(1.0, theme.tracerCore);
        ctx.strokeStyle = grad;
        ctx.lineWidth = b.isAWP ? 2.8 : 2.2;
        ctx.beginPath();
        ctx.moveTo(tailX, tailY);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();

        // 2 minimal crisp pixel motes trailing behind the round
        const seed = (b.tracerSeed || 0) + world.gameTime * 34;
        for (let k = 0; k < 2; k++) {
            const frac = 0.25 + k * 0.40;
            const lat = Math.sin(seed + k * 2.7) * 3.0;
            const mx = Math.round(tailX + dx * frac + px * lat);
            const my = Math.round(tailY + dy * frac + py * lat);
            ctx.fillStyle = k === 0 ? theme.tracerPixelA : theme.tracerPixelB;
            ctx.fillRect(mx - 1, my - 1, 2, 2);
        }

        ctx.restore();
    }
    // Particles (32px per-frame spatial cell cache cuts redundant LOS/smoke raycasts by ~90%)
    const isSpectating = !player || player.isDead;
    const pVisCache = renderEffectsAndVision._pVisCache || (renderEffectsAndVision._pVisCache = new Map());
    pVisCache.clear();
    for (let i = 0; i < world.particles.length; i++) {
        const p = world.particles[i];
        if (!isSpectating) {
            const cellKey = ((((p.x / 32) | 0) & 0x3FF) << 10) | (((p.y / 32) | 0) & 0x3FF);
            let inTeamSight = pVisCache.get(cellKey);
            if (inTeamSight === undefined) {
                const hasDirectWallLOS = !activeFocus || getMapLineOfSight(activeFocus.x, activeFocus.y, p.x, p.y);
                inTeamSight = hasDirectWallLOS &&
                    isPointVisibleToTeam(p.x, p.y, viewerTeam) &&
                    canViewerSeePointAcrossSmoke(activeFocus, p.x, p.y);
                pVisCache.set(cellKey, inTeamSight);
            }
            if (!inTeamSight) continue;
        }
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
    }

    // Active Focus Vision Cone
    if (activeFocus && !activeFocus.isDead &&
        Number.isFinite(activeFocus.x) && Number.isFinite(activeFocus.y) && Number.isFinite(activeFocus.angle)) {
        ctx.save();
        const isFocusScoped = activeFocus.isScoped && activeFocus.getEquippedKey() === "AWP";
        const focusScopeCfg = isFocusScoped ? getAWPScopeConfig(activeFocus.scopeLevel) : null;
        const visionLen = focusScopeCfg ? focusScopeCfg.visionRange : FIXED_VISION_RANGE;
        const halfFov = focusScopeCfg ? focusScopeCfg.halfFov : FIXED_VISION_HALF_FOV;
        ctx.beginPath();
        ctx.moveTo(activeFocus.x, activeFocus.y);
        ctx.arc(activeFocus.x, activeFocus.y, visionLen, activeFocus.angle - halfFov, activeFocus.angle + halfFov);
        ctx.closePath();

        ctx.fillStyle = isFocusScoped ? "rgba(34, 211, 238, 0.08)" : "rgba(255, 200, 50, 0.05)";
        ctx.fill();

        ctx.strokeStyle = isFocusScoped ? "rgba(34, 211, 238, 0.6)" : "rgba(255, 190, 0, 0.35)";
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.restore();
    }
}


function syncGameplayCursor(canvas, player) {
    if (typeof document === 'undefined') return;
    const modalIds = [
        'start-screen',
        'pause-menu',
        'buy-menu',
        'scoreboard',
        'gameover-screen',
        'arsenal-modal',
        'achievement-hall-modal'
    ];
    const isAnyModalOpen = modalIds.some(id => {
        const el = document.getElementById(id);
        return el && !el.classList.contains('hidden');
    });

    const hideCursor = world.gameState === "PLAYING" &&
        Boolean(player && !player.isDead) &&
        !isAnyModalOpen;

    const canvasCursor = hideCursor ? 'none' : 'crosshair';
    const bodyCursor = hideCursor ? 'none' : '';
    if (canvas && canvas.style.cursor !== canvasCursor) {
        canvas.style.cursor = canvasCursor;
    }
    if (document.body && document.body.style.cursor !== bodyCursor) {
        document.body.style.cursor = bodyCursor;
    }
}

/* ==========================================================================
   LOBBY LIVE MAP BACKDROP (SLOW CINEMATIC PAN OVER DE_DUST2)
   ========================================================================== */
export function renderLobbyBackdrop(ctx, screenWidth, screenHeight, nowMs = performance.now()) {
    if (!ctx || (typeof ctx.isContextLost === "function" && ctx.isContextLost())) return;
    syncGameplayCursor(ctx?.canvas, null);

    const t = nowMs * 0.00016;
    const zoom = Math.max(0.68, Math.min(0.95, Math.min(screenWidth / 1650, screenHeight / 1000)));
    const halfW = (screenWidth / 2) / zoom;
    const halfH = (screenHeight / 2) / zoom;

    // Gentle figure-8 drift biased across Mid, Bombsite A, and Bombsite B
    const anchorX = MAP.width * 0.56;
    const anchorY = MAP.height * 0.50;
    const panAmpX = Math.max(0, Math.min(460, MAP.width * 0.5 - halfW - 60));
    const panAmpY = Math.max(0, Math.min(380, MAP.height * 0.5 - halfH - 60));

    const minFocusX = Math.min(MAP.width * 0.5, halfW);
    const maxFocusX = Math.max(MAP.width * 0.5, MAP.width - halfW);
    const minFocusY = Math.min(MAP.height * 0.5, halfH);
    const maxFocusY = Math.max(MAP.height * 0.5, MAP.height - halfH);

    const focusX = Math.max(minFocusX, Math.min(maxFocusX, anchorX + Math.sin(t) * panAmpX));
    const focusY = Math.max(minFocusY, Math.min(maxFocusY, anchorY + Math.sin(t * 1.45) * panAmpY));
    const camX = focusX - screenWidth / 2;
    const camY = focusY - screenHeight / 2;

    const pad = 64;
    const viewBounds = {
        x: focusX - halfW - pad,
        y: focusY - halfH - pad,
        w: halfW * 2 + pad * 2,
        h: halfH * 2 + pad * 2
    };

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1.0;
    ctx.fillStyle = "#09090b";
    ctx.fillRect(0, 0, screenWidth, screenHeight);

    ctx.save();
    try {
        ctx.translate(screenWidth / 2, screenHeight / 2);
        ctx.scale(zoom, zoom);
        ctx.translate(-screenWidth / 2, -screenHeight / 2);
        ctx.translate(-camX, -camY);

        renderMapLayer(ctx, viewBounds, true);
    } finally {
        ctx.restore();
    }

    // Subtle edge vignette so the translucent lobby rails read crisply
    const vig = ctx.createRadialGradient(
        screenWidth * 0.5, screenHeight * 0.5, Math.min(screenWidth, screenHeight) * 0.22,
        screenWidth * 0.5, screenHeight * 0.5, Math.max(screenWidth, screenHeight) * 0.72
    );
    vig.addColorStop(0.0, "rgba(2, 6, 23, 0.05)");
    vig.addColorStop(1.0, "rgba(2, 6, 23, 0.62)");
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, screenWidth, screenHeight);
}

/* ==========================================================================
   MAIN RENDER ENTRYPOINT
   ========================================================================== */
export function renderGame(ctx, radarCtx, screenWidth, screenHeight) {
    if (!ctx || (typeof ctx.isContextLost === "function" && ctx.isContextLost())) return;

    const activeFocus = getActiveFocus();
    const player = world.player;
    const viewerTeam = player ? player.team : world.playerTeam;
    syncGameplayCursor(ctx?.canvas, player);
    updateSmokeTransition(activeFocus);

    const isPlaying = world.gameState === "PLAYING";
    const nowSoulMs = performance.now();
    const soulDt = renderGame._lastSoulMs ? Math.min(0.05, Math.max(0, (nowSoulMs - renderGame._lastSoulMs) / 1000)) : 0.016;
    renderGame._lastSoulMs = nowSoulMs;
    if (isPlaying) {
        updateExpertSoulHarvest(soulDt);
        updateEasyPurify(soulDt);
        updateHardCaught(soulDt);
    }

    const safeZoom = (Number.isFinite(world.cameraZoom) && world.cameraZoom > 0.01) ? world.cameraZoom : 1.0;
    const safeCamX = Number.isFinite(world.cameraX) ? world.cameraX : 0;
    const safeCamY = Number.isFinite(world.cameraY) ? world.cameraY : 0;
    mouse.worldX = (mouse.x - screenWidth / 2) / safeZoom + screenWidth / 2 + safeCamX;
    mouse.worldY = (mouse.y - screenHeight / 2) / safeZoom + screenHeight / 2 + safeCamY;

    if (isPlaying && player && !player.isDead && Number.isFinite(mouse.worldX) && Number.isFinite(mouse.worldY)) {
        player.angle = Math.atan2(mouse.worldY - player.y, mouse.worldX - player.x);
    }

    const rawShake = getSoulShakeOffset() || { x: 0, y: 0 };
    const shakeX = Number.isFinite(rawShake.x) ? rawShake.x : 0;
    const shakeY = Number.isFinite(rawShake.y) ? rawShake.y : 0;

    const halfW = (screenWidth / 2) / safeZoom;
    const halfH = (screenHeight / 2) / safeZoom;
    const pad = 64;
    const viewBounds = {
        x: screenWidth / 2 + safeCamX - shakeX - halfW - pad,
        y: screenHeight / 2 + safeCamY - shakeY - halfH - pad,
        w: halfW * 2 + pad * 2,
        h: halfH * 2 + pad * 2
    };

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1.0;
    ctx.clearRect(0, 0, screenWidth, screenHeight);

    ctx.save();
    try {
        ctx.translate(screenWidth / 2, screenHeight / 2);
        ctx.scale(safeZoom, safeZoom);
        ctx.translate(-screenWidth / 2, -screenHeight / 2);
        ctx.translate(-safeCamX + shakeX, -safeCamY + shakeY);

        renderMapLayer(ctx, viewBounds);
        renderEffectsAndVision(ctx, activeFocus, viewerTeam, player);
        renderUtilityLayer(ctx, activeFocus, viewerTeam, player);
        renderObjectivesAndItems(ctx, viewerTeam, player);
        renderEntitiesLayer(ctx, activeFocus, viewerTeam, player);
        renderC4Objective(ctx, viewerTeam, player);
        renderHEKillEffects(ctx, activeFocus, viewerTeam, player);

        ctx.globalAlpha = 1.0;
        renderUtilityLandingPreview(ctx);
        renderAWPScopeLaser(ctx, activeFocus);
        renderDynamicCrosshair(ctx);

        if (activeFocus && !activeFocus.isDead && activeFocus.isScoped && activeFocus.getEquippedKey() === "AWP") {
            renderAWPScopeOverlay(ctx, screenWidth, screenHeight, activeFocus.scopeLevel || 1);
        }
    } finally {
        ctx.restore();
    }

    renderPlayerSmokeScreen(ctx, activeFocus, screenWidth, screenHeight);
    renderSixthSenseOverlay(ctx, viewerTeam, player, screenWidth, screenHeight);
    renderKillFinishers(ctx, screenWidth, screenHeight, activeFocus, viewerTeam, player);
    renderPlantedC4SmokeBeepLight(ctx, activeFocus, viewerTeam, player, screenWidth, screenHeight);
    renderBotKillBanners(ctx, screenWidth, screenHeight, activeFocus, viewerTeam, player);

    // Full opaque whiteout over all world, smoke, radar, and Sixth Sense layers
    const flashBlindTimer = (activeFocus && !activeFocus.isDead) ? (activeFocus.blindTimer || 0) : 0;
    const flashAlpha = flashBlindTimer > 0
        ? (flashBlindTimer >= 0.85 ? 1.0 : Math.min(1.0, flashBlindTimer / 0.85))
        : 0;
    if (flashAlpha > 0) {
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = 1.0;
        ctx.fillStyle = flashAlpha >= 1.0 ? "#ffffff" : `rgba(255, 255, 255, ${flashAlpha.toFixed(3)})`;
        ctx.fillRect(0, 0, screenWidth, screenHeight);
        ctx.restore();
    }

    renderDirectionalDamageIndicators(ctx, screenWidth / 2, screenHeight / 2, isPlaying ? soulDt : 0);
    renderActiveKillBanner(ctx, screenWidth, screenHeight);
    renderActiveStreakBanner(ctx, screenWidth, screenHeight);
    renderExpertKillBanner(ctx, screenWidth, screenHeight);
    renderEasyPurifyBanner(ctx, screenWidth, screenHeight);
    renderHardCaughtBanner(ctx, screenWidth, screenHeight);
    if (radarCtx) {
        renderRadar(radarCtx, canViewerSeePointAcrossSmoke);
        if (flashAlpha > 0) {
            radarCtx.save();
            radarCtx.setTransform(1, 0, 0, 1, 0, 0);
            radarCtx.fillStyle = flashAlpha >= 1.0 ? "#ffffff" : `rgba(255, 255, 255, ${flashAlpha.toFixed(3)})`;
            radarCtx.fillRect(0, 0, radarCtx.canvas.width, radarCtx.canvas.height);
            radarCtx.restore();
        }
    }
}

function renderDirectionalDamageIndicators(ctx, centerX, centerY, dt = 0.016) {
    if (!world.directionalIndicators || world.directionalIndicators.length === 0) return;

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    for (let i = world.directionalIndicators.length - 1; i >= 0; i--) {
        const ind = world.directionalIndicators[i];
        ind.alpha -= 1.32 * dt;
        if (ind.alpha <= 0) {
            world.directionalIndicators.splice(i, 1);
            continue;
        }

        const arcRadius = 74;
        const arcSpread = ind.isHeadshot ? 0.42 : 0.32;
        ctx.beginPath();
        ctx.arc(centerX, centerY, arcRadius, ind.angle - arcSpread, ind.angle + arcSpread);
        ctx.strokeStyle = ind.isHeadshot
            ? `rgba(255, 45, 45, ${Math.min(1, ind.alpha).toFixed(3)})`
            : `rgba(225, 35, 35, ${Math.min(0.9, ind.alpha).toFixed(3)})`;
        ctx.lineWidth = ind.isHeadshot ? 8 : 6;
        ctx.lineCap = "round";
        ctx.stroke();
    }
    ctx.restore();
}
function renderActiveKillBanner(ctx, screenWidth, screenHeight) {
    const banner = world.activeKillBanner;
    const player = world.player;
    if (!banner || !player) return;

    const now = performance.now() / 1000;
    const elapsed = now - banner.startTime;

    const TWINGE_1_END = 0.16;
    const TWINGE_2_END = 0.32;
    const HOLD_END = 3.32;       // 3.00s steady hold after the two twinges
    const TOTAL_DURATION = 3.55; // 0.23s smooth fade-out

    if (elapsed < 0 || elapsed >= TOTAL_DURATION || matchState.roundPhase === "BUY_TIME") {
        world.activeKillBanner = null;
        return;
    }

    const bannerEntry = artAssets.killBannerCanvases?.[banner.skinId] || artAssets.killBannerImages?.[banner.skinId];
    if (!bannerEntry) return;

    const bannerSource = bannerEntry.img || bannerEntry;
    const sx = bannerEntry.sx ?? 0;
    const sy = bannerEntry.sy ?? 0;
    const srcW = bannerEntry.sw ?? (bannerSource.naturalWidth || bannerSource.width);
    const srcH = bannerEntry.sh ?? (bannerSource.naturalHeight || bannerSource.height);
    if (!bannerSource || !srcW || !srcH) return;

    // Fit emblem inside a larger 252x88 box so text and fine art details stay legible
    const MAX_W = 252;
    const MAX_H = 88;
    const fitScale = Math.min(MAX_W / srcW, MAX_H / srcH);
    const drawW = Math.round(srcW * fitScale);
    const drawH = Math.round(srcH * fitScale);

    // Two fast twinges -> 3.0s hold -> smooth upward fade
    let animScale = 1.0;
    let twingeX = 0;
    let twingeY = 0;
    let tiltRad = 0;
    let alpha = 1.0;

    if (elapsed < TWINGE_1_END) {
        const t1 = elapsed / TWINGE_1_END;
        const pulse1 = Math.sin(t1 * Math.PI);
        animScale = 0.65 + 0.43 * Math.sin(t1 * Math.PI * 0.65);
        twingeX = pulse1 * 8.0;
        twingeY = -pulse1 * 2.5;
        tiltRad = -pulse1 * 0.055;
    } else if (elapsed < TWINGE_2_END) {
        const t2 = (elapsed - TWINGE_1_END) / (TWINGE_2_END - TWINGE_1_END);
        const pulse2 = Math.sin(t2 * Math.PI);
        animScale = 1.04 - 0.04 * t2;
        twingeX = -pulse2 * 5.5;
        twingeY = pulse2 * 1.5;
        tiltRad = pulse2 * 0.04;
    } else if (elapsed > HOLD_END) {
        const tOut = (elapsed - HOLD_END) / (TOTAL_DURATION - HOLD_END);
        alpha = Math.max(0, 1.0 - tOut);
        twingeY = -10.0 * tOut;
    }

    // Project anchor character world coordinates to screen space
    const anchorChar = !player.isDead ? player : (getActiveFocus() || player);
    const zoom = (Number.isFinite(world.cameraZoom) && world.cameraZoom > 0.01) ? world.cameraZoom : 1.0;
    const screenPlayerX = (anchorChar.x - world.cameraX - screenWidth / 2) * zoom + screenWidth / 2;
    const screenPlayerY = (anchorChar.y - world.cameraY - screenHeight / 2) * zoom + screenHeight / 2;

    // Place banner opposite the player's aim direction with elliptical clearance around body & name tag
    const aimAngle = Number.isFinite(anchorChar.angle) ? anchorChar.angle : 0;
    const oppAngle = aimAngle + Math.PI;
    const clearRx = drawW * 0.5 + 87;
    const clearRy = drawH * 0.5 + 85;

    const minX = 16;
    const maxX = screenWidth - 16;
    const minY = 68;
    const maxY = screenHeight - 24;

    // If backed against a screen edge, deflect along open flank angles (all >100° outside forward FOV)
    const flankOffsets = [0, 0.35, -0.35, 0.7, -0.7, 1.05, -1.05, 1.35, -1.35];
    let targetOrbitAngle = oppAngle;
    for (let i = 0; i < flankOffsets.length; i++) {
        const candAng = oppAngle + flankOffsets[i];
        const testCx = screenPlayerX + Math.cos(candAng) * clearRx;
        const testCy = screenPlayerY + Math.sin(candAng) * clearRy;
        if (
            testCx - drawW * 0.5 >= minX &&
            testCx + drawW * 0.5 <= maxX &&
            testCy - drawH * 0.5 >= minY &&
            testCy + drawH * 0.5 <= maxY
        ) {
            targetOrbitAngle = candAng;
            break;
        }
    }

    // Smoothly orbit around the character when turning so it never cuts across the sightline
    const dt = banner._lastFrameTime ? Math.min(0.05, Math.max(0.001, now - banner._lastFrameTime)) : 0.016;
    banner._lastFrameTime = now;

    if (banner._orbitAngle === undefined) {
        banner._orbitAngle = targetOrbitAngle;
    } else {
        let diff = (targetOrbitAngle - banner._orbitAngle) % (Math.PI * 2);
        if (diff <= -Math.PI) diff += Math.PI * 2;
        if (diff > Math.PI) diff -= Math.PI * 2;
        banner._orbitAngle += diff * (1 - Math.exp(-12.0 * dt));
    }

    const rawCenterX = screenPlayerX + Math.cos(banner._orbitAngle) * clearRx;
    const rawCenterY = screenPlayerY + Math.sin(banner._orbitAngle) * clearRy;

    const clampedCenterX = Math.max(minX + drawW * 0.5, Math.min(maxX - drawW * 0.5, rawCenterX));
    const clampedCenterY = Math.max(minY + drawH * 0.5, Math.min(maxY - drawH * 0.5, rawCenterY));

    const centerX = clampedCenterX + twingeX;
    const centerY = clampedCenterY + twingeY;

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = alpha;
    // High-quality downsampling preserves fine text & border details when shrinking high-res art
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";

    ctx.translate(centerX, centerY);
    ctx.rotate(tiltRad);
    ctx.scale(animScale, animScale);

    ctx.shadowColor = banner.isHeadshot ? "rgba(245, 158, 11, 0.75)" : "rgba(0, 0, 0, 0.95)";
    ctx.shadowBlur = banner.isHeadshot ? 16 : 12;
    ctx.shadowOffsetY = 3;

    ctx.drawImage(bannerSource, sx, sy, srcW, srcH, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
    ctx.restore();
}

function renderBotKillBanners(ctx, screenWidth, screenHeight, activeFocus, viewerTeam, player) {
    if (!world.botKillBanners || world.botKillBanners.length === 0) return;
    if (matchState.roundPhase === "BUY_TIME") {
        world.botKillBanners.length = 0;
        return;
    }

    const now = performance.now() / 1000;
    const TWINGE_1_END = 0.16;
    const TWINGE_2_END = 0.32;
    const HOLD_END = 3.32;
    const TOTAL_DURATION = 3.55;
    const zoom = (Number.isFinite(world.cameraZoom) && world.cameraZoom > 0.01) ? world.cameraZoom : 1.0;

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "medium";

    for (let i = world.botKillBanners.length - 1; i >= 0; i--) {
        const banner = world.botKillBanners[i];
        const elapsed = now - banner.startTime;
        if (elapsed < 0 || elapsed >= TOTAL_DURATION) {
            world.botKillBanners.splice(i, 1);
            continue;
        }

        const killer = banner.killer;
        const visAlpha = killer ? (killer._visAlpha ?? 0) : 0;
        if (visAlpha <= 0.01) continue;

        const bannerEntry = artAssets.killBannerCanvases?.[banner.skinId] || artAssets.killBannerImages?.[banner.skinId];
        if (!bannerEntry) continue;

        const bannerSource = bannerEntry.img || bannerEntry;
        const sx = bannerEntry.sx ?? 0;
        const sy = bannerEntry.sy ?? 0;
        const srcW = bannerEntry.sw ?? (bannerSource.naturalWidth || bannerSource.width);
        const srcH = bannerEntry.sh ?? (bannerSource.naturalHeight || bannerSource.height);
        if (!bannerSource || !srcW || !srcH) continue;

        const isVisibleNow = Boolean(
            killer && !killer.isDead &&
            (killer.team === viewerTeam || (player && player.isDead) ||
                (isPointVisibleToTeam(killer.x, killer.y, viewerTeam) && canViewerSeePointAcrossSmoke(activeFocus, killer.x, killer.y, killer)))
        );
        if (isVisibleNow) {
            banner.lastX = killer.x;
            banner.lastY = killer.y;
            banner.lastAngle = Number.isFinite(killer.angle) ? killer.angle : banner.lastAngle;
        }

        const wx = banner.lastX;
        const wy = banner.lastY;
        const screenX = (wx - world.cameraX - screenWidth / 2) * zoom + screenWidth / 2;
        const screenY = (wy - world.cameraY - screenHeight / 2) * zoom + screenHeight / 2;
        if (screenX < -220 || screenX > screenWidth + 220 || screenY < -140 || screenY > screenHeight + 140) {
            continue;
        }

        const MAX_W = 168;
        const MAX_H = 58;
        const fitScale = Math.min(MAX_W / srcW, MAX_H / srcH);
        const drawW = Math.round(srcW * fitScale);
        const drawH = Math.round(srcH * fitScale);

        let animScale = 1.0;
        let twingeX = 0;
        let twingeY = 0;
        let tiltRad = 0;
        let timeAlpha = 1.0;

        if (elapsed < TWINGE_1_END) {
            const t1 = elapsed / TWINGE_1_END;
            const p1 = Math.sin(t1 * Math.PI);
            animScale = 0.68 + 0.38 * Math.sin(t1 * Math.PI * 0.65);
            twingeX = p1 * 6.0;
            twingeY = -p1 * 2.0;
            tiltRad = -p1 * 0.045;
        } else if (elapsed < TWINGE_2_END) {
            const t2 = (elapsed - TWINGE_1_END) / (TWINGE_2_END - TWINGE_1_END);
            const p2 = Math.sin(t2 * Math.PI);
            animScale = 1.03 - 0.03 * t2;
            twingeX = -p2 * 4.0;
            twingeY = p2 * 1.2;
            tiltRad = p2 * 0.035;
        } else if (elapsed > HOLD_END) {
            const tOut = (elapsed - HOLD_END) / (TOTAL_DURATION - HOLD_END);
            timeAlpha = Math.max(0, 1.0 - tOut);
            twingeY = -8.0 * tOut;
        }

        const finalAlpha = timeAlpha * visAlpha;
        if (finalAlpha <= 0.01) continue;

        const oppAngle = (banner.lastAngle || 0) + Math.PI;
        const dt = banner._lastFrameTime ? Math.min(0.05, Math.max(0.001, now - banner._lastFrameTime)) : 0.016;
        banner._lastFrameTime = now;

        if (banner._orbitAngle === undefined) {
            banner._orbitAngle = oppAngle;
        } else {
            let diff = (oppAngle - banner._orbitAngle) % (Math.PI * 2);
            if (diff <= -Math.PI) diff += Math.PI * 2;
            if (diff > Math.PI) diff -= Math.PI * 2;
            banner._orbitAngle += diff * (1 - Math.exp(-10.0 * dt));
        }

        const clearRx = (drawW * 0.5 + 48) * Math.min(1.1, Math.max(0.75, zoom));
        const clearRy = (drawH * 0.5 + 46) * Math.min(1.1, Math.max(0.75, zoom));
        const cx = screenX + Math.cos(banner._orbitAngle) * clearRx + twingeX;
        const cy = screenY + Math.sin(banner._orbitAngle) * clearRy + twingeY;

        ctx.save();
        ctx.globalAlpha = finalAlpha;
        ctx.translate(cx, cy);
        ctx.rotate(tiltRad);
        ctx.scale(animScale, animScale);
        // Zero shadowBlur on bot banners for locked 60 FPS even with 3 simultaneous kills
        ctx.drawImage(bannerSource, sx, sy, srcW, srcH, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
        ctx.restore();
    }

    ctx.restore();
}

// Keyframe peak timestamps (seconds) for frames 01..06
const HE_KILL_KEYFRAMES = [0.00, 0.14, 0.34, 0.58, 0.88, 1.14];
const HE_KILL_TOTAL_DURATION = 1.48;

function renderHEKillEffects(ctx, activeFocus, viewerTeam, player) {
    if (!world.heKillEffects || world.heKillEffects.length === 0) return;
    if (matchState.roundPhase === "BUY_TIME") {
        world.heKillEffects.length = 0;
        return;
    }

    const now = performance.now() / 1000;
    const frames = artAssets.getHEKillFrames ? artAssets.getHEKillFrames() : [];
    const isSpectator = Boolean(player && player.isDead);
    const smokeFade = world.smokeVisionFactor > 0.01 ? Math.max(0.0, 1.0 - world.smokeVisionFactor) : 1.0;

    for (let i = world.heKillEffects.length - 1; i >= 0; i--) {
        const fx = world.heKillEffects[i];
        const el = now - fx.startTime;
        if (el < 0 || el >= HE_KILL_TOTAL_DURATION) {
            world.heKillEffects.splice(i, 1);
            continue;
        }

        let visAlpha = 1.0;
        if (!isSpectator) {
            const teamSees = isPointVisibleToTeam(fx.x, fx.y, viewerTeam) &&
                canViewerSeePointAcrossSmoke(activeFocus, fx.x, fx.y, null);
            const playerDirectLOS = fx.isPlayerKill && activeFocus &&
                getMapLineOfSight(activeFocus.x, activeFocus.y, fx.x, fx.y) &&
                !isInsideSmoke(fx.x, fx.y, 12);
            if (!teamSees && !playerDirectLOS) continue;
            visAlpha = smokeFade;
        }
        if (visAlpha <= 0.01) continue;

        // Continuous overall scale curve: snappy detonation punch -> lush bloom -> airy drift
        let baseScale = 1.0;
        if (el < 0.14) {
            const t = el / 0.14;
            const ease = 1 - Math.pow(1 - t, 3);
            baseScale = 0.60 + 0.40 * ease;
        } else if (el < 0.62) {
            const t = (el - 0.14) / 0.48;
            const ease = t * t * (3 - 2 * t);
            baseScale = 1.00 + 0.12 * ease;
        } else {
            const t = (el - 0.62) / (HE_KILL_TOTAL_DURATION - 0.62);
            const ease = 1 - Math.pow(1 - t, 2);
            baseScale = 1.12 + 0.18 * ease;
        }

        // Smooth S-curve vortex rotation (starts gently after burst, coasts to rest in dissipation)
        const spinT = Math.max(0, Math.min(1, (el - 0.12) / (HE_KILL_TOTAL_DURATION - 0.12)));
        const spinEase = spinT * spinT * (3 - 2 * spinT);
        const spinAngle = (fx.baseAngle || 0) + (fx.spinDir || 1) * (spinEase * 0.85);

        // Clean fade-in on impact & soft fade-out across Frame 6 tail
        const entryFade = el < 0.04 ? (0.75 + 0.25 * (el / 0.04)) : 1.0;
        const tailStart = HE_KILL_KEYFRAMES[HE_KILL_KEYFRAMES.length - 1];
        const tailFade = el > tailStart
            ? Math.pow(Math.max(0, 1.0 - (el - tailStart) / (HE_KILL_TOTAL_DURATION - tailStart)), 1.35)
            : 1.0;
        const masterAlpha = entryFade * tailFade * visAlpha;

        ctx.save();
        ctx.translate(fx.x, fx.y);

        // 1. Expanding violet shockwave ring & initial impact flash (0.00s - 0.28s)
        if (el < 0.28) {
            const rt = el / 0.28;
            const ringR = 18 + (1 - Math.pow(1 - rt, 3)) * 102;
            ctx.strokeStyle = `rgba(192, 132, 252, ${((1 - rt) * 0.72 * visAlpha).toFixed(3)})`;
            ctx.lineWidth = 2.8 * (1 - rt * 0.65);
            ctx.beginPath();
            ctx.arc(0, 0, ringR, 0, Math.PI * 2);
            ctx.stroke();

            if (el < 0.12) {
                const ft = el / 0.12;
                const fR = 24 + ft * 46;
                const grad = ctx.createRadialGradient(0, 0, 2, 0, 0, fR);
                grad.addColorStop(0.0, `rgba(255, 255, 255, ${((1 - ft) * 0.82 * visAlpha).toFixed(3)})`);
                grad.addColorStop(0.45, `rgba(192, 132, 252, ${((1 - ft) * 0.48 * visAlpha).toFixed(3)})`);
                grad.addColorStop(1.0, "rgba(147, 51, 234, 0)");
                ctx.fillStyle = grad;
                ctx.beginPath();
                ctx.arc(0, 0, fR, 0, Math.PI * 2);
                ctx.fill();
            }
        }

        // 2. Continuous equal-power cross-morph across the 6 untouched transparent frames
        const drawSize = 210 * baseScale;
        ctx.save();
        ctx.rotate(spinAngle);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";

        const lastIdx = HE_KILL_KEYFRAMES.length - 1;
        if (el >= HE_KILL_KEYFRAMES[lastIdx]) {
            const sprite = frames[lastIdx];
            if (sprite && sprite.complete && sprite.naturalWidth > 0 && masterAlpha > 0.01) {
                const tailDrift = (el - tailStart) / (HE_KILL_TOTAL_DURATION - tailStart);
                const sSize = drawSize * (1.0 + tailDrift * 0.08);
                ctx.globalAlpha = masterAlpha;
                ctx.drawImage(sprite, -sSize * 0.5, -sSize * 0.5, sSize, sSize);
            }
        } else {
            let k = 0;
            while (k < lastIdx - 1 && el >= HE_KILL_KEYFRAMES[k + 1]) k++;

            const t0 = HE_KILL_KEYFRAMES[k];
            const t1 = HE_KILL_KEYFRAMES[k + 1];
            const u = Math.max(0, Math.min(1, (el - t0) / Math.max(0.001, t1 - t0)));
            const s = u * u * (3 - 2 * u); // Smoothstep

            const alphaOut = Math.cos(s * Math.PI * 0.5) * masterAlpha;
            const alphaIn  = Math.sin(s * Math.PI * 0.5) * masterAlpha;

            const sprOut = frames[k];
            if (sprOut && sprOut.complete && sprOut.naturalWidth > 0 && alphaOut > 0.01) {
                const outSize = drawSize * (1.0 + s * 0.09);
                ctx.globalAlpha = alphaOut;
                ctx.drawImage(sprOut, -outSize * 0.5, -outSize * 0.5, outSize, outSize);
            }

            const sprIn = frames[k + 1];
            if (sprIn && sprIn.complete && sprIn.naturalWidth > 0 && alphaIn > 0.01) {
                const inSize = drawSize * (0.91 + s * 0.09);
                ctx.globalAlpha = alphaIn;
                ctx.drawImage(sprIn, -inSize * 0.5, -inSize * 0.5, inSize, inSize);
            }
        }
        ctx.restore();

        // 3. Drifting lavender/white petal motes during Bloom -> Dissipation (0.35s - 1.48s)
        if (el >= 0.35 && fx.motes) {
            const mt = (el - 0.35) / (HE_KILL_TOTAL_DURATION - 0.35);
            const mEase = 1 - Math.pow(1 - mt, 2);
            const mAlpha = Math.sin(mt * Math.PI) * 0.85 * visAlpha;
            if (mAlpha > 0.02) {
                for (let m = 0; m < fx.motes.length; m++) {
                    const p = fx.motes[m];
                    const dist = p.startDist + p.travelDist * mEase;
                    const ang = p.angle + p.swirl * mt;
                    const mx = Math.cos(ang) * dist;
                    const my = Math.sin(ang) * dist;
                    ctx.fillStyle = p.bright
                        ? `rgba(245, 243, 255, ${mAlpha.toFixed(3)})`
                        : `rgba(192, 132, 252, ${mAlpha.toFixed(3)})`;
                    ctx.fillRect(Math.round(mx - p.size * 0.5), Math.round(my - p.size * 0.5), p.size, p.size);
                }
            }
        }

        ctx.restore();
    }
}

function renderKillFinishers(ctx, screenWidth, screenHeight, activeFocus = null, viewerTeam = "CT", player = null) {
    if (!world.killFinishers || world.killFinishers.length === 0) return;
    if (matchState.roundPhase === "BUY_TIME") {
        world.killFinishers.length = 0;
        return;
    }

    const now = performance.now() / 1000;
    const POP_END = 0.28;
    const HOLD_END = 3.32;       // Exact sync with renderActiveKillBanner
    const TOTAL_DURATION = 3.55; // Exact sync with renderActiveKillBanner
    const isSpectator = Boolean(player && player.isDead);
    const smokeFade = world.smokeVisionFactor > 0.01 ? Math.max(0.0, 1.0 - world.smokeVisionFactor) : 1.0;

    const getPointVisTarget = (px, py, entityRef = null) => {
        if (isSpectator) return 1.0;
        if (entityRef && entityRef === player) return 1.0;
        const visible = isPointVisibleToTeam(px, py, viewerTeam) &&
            canViewerSeePointAcrossSmoke(activeFocus, px, py, entityRef);
        return visible ? smokeFade : 0.0;
    };

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.translate(screenWidth / 2, screenHeight / 2);
    ctx.scale(world.cameraZoom, world.cameraZoom);
    ctx.translate(-screenWidth / 2, -screenHeight / 2);
    ctx.translate(-world.cameraX, -world.cameraY);

    for (let i = world.killFinishers.length - 1; i >= 0; i--) {
        const f = world.killFinishers[i];
        const elapsed = now - f.startTime;
        if (elapsed < 0 || elapsed >= TOTAL_DURATION) {
            world.killFinishers.splice(i, 1);
            continue;
        }

        f._visAlpha = (!f.isBotFinisher && (!f.killer || f.killer === player))
            ? 1.0
            : getPointVisTarget(f.x, f.y, null);

        if (f.themeKey === "EXPERT" && f.expertSoulHarvest) {
            renderExpertSoulFinisher(ctx, f, now, f._visAlpha);
            continue;
        }

        if (f.themeKey === "EASY" && f.easyPurify) {
            if (f._visAlpha > 0.01) renderEasyPurifyFinisher(ctx, f, now);
            continue;
        }

        if (f.themeKey === "HARD" && f.hardCaught) {
            renderHardCaughtFinisher(ctx, f, now, f._visAlpha);
            continue;
        }
        if (f._visAlpha <= 0.01) continue;

        const theme = STREAK_THEMES[f.themeKey];
        if (!theme) {
            world.killFinishers.splice(i, 1);
            continue;
        }

        const fadeOutT = elapsed > HOLD_END
            ? Math.min(1, (elapsed - HOLD_END) / (TOTAL_DURATION - HOLD_END))
            : 0;
        const masterAlpha = 1.0 - fadeOutT;

        // Smooth pop-up: badge rises from just above corpse center (-10px) up to hover above head (-38px)
        const popT = Math.min(1, elapsed / POP_END);
        const popEase = 1 - Math.pow(1 - popT, 3);
        const hoverBob = popT >= 1 ? Math.sin((elapsed - POP_END) * 3.8) * 1.8 : 0;
        const dissolveRise = -8.0 * fadeOutT;

        const baseX = f.x;
        const baseY = f.y;
        const badgeX = baseX;
        const badgeY = baseY - (10 + 28 * popEase) + hoverBob + dissolveRise;

        // Crisp pop scale bounce (0.45 -> 1.12 -> 1.00)
        let badgeScale = 1.0;
        if (elapsed < 0.18) {
            const t1 = elapsed / 0.18;
            badgeScale = 0.45 + 0.67 * Math.sin(t1 * Math.PI * 0.5);
        } else if (elapsed < 0.32) {
            const t2 = (elapsed - 0.18) / 0.14;
            badgeScale = 1.12 - 0.12 * t2;
        }

        ctx.save();

        // ------------------------------------------------------------------
        // 1. CORPSE-LEVEL EFFECT + VERTICAL LINKAGE TO ELEVATED BADGE
        // ------------------------------------------------------------------
        if (f.themeKey === "EASY") {
            // 蔚藍星空: Starlight ghost-pop bloom + ascending shimmer column + rising star motes
            const popPulse = Math.min(1, elapsed / 0.42);
            const bloomR = 16 + 32 * (1 - Math.pow(1 - popPulse, 3));
            const bloomAlpha = (0.48 - 0.16 * popPulse) * masterAlpha;

            const groundGrad = ctx.createRadialGradient(baseX, baseY, 4, baseX, baseY, bloomR);
            groundGrad.addColorStop(0.0, `rgba(${theme.accentRGB}, ${(bloomAlpha * 0.95).toFixed(3)})`);
            groundGrad.addColorStop(0.55, `rgba(${theme.deepRGB}, ${(bloomAlpha * 0.55).toFixed(3)})`);
            groundGrad.addColorStop(1.0, `rgba(${theme.deepRGB}, 0)`);
            ctx.fillStyle = groundGrad;
            ctx.beginPath();
            ctx.arc(baseX, baseY, bloomR, 0, Math.PI * 2);
            ctx.fill();

            // Expanding ghost-pop starlight halo (0.0s -> 0.45s)
            if (elapsed < 0.48) {
                const rt = elapsed / 0.48;
                ctx.strokeStyle = `rgba(${theme.accentRGB}, ${((1 - rt) * 0.65).toFixed(3)})`;
                ctx.lineWidth = 2.0 * (1 - rt * 0.5);
                ctx.beginPath();
                ctx.arc(baseX, baseY, 14 + rt * 38, 0, Math.PI * 2);
                ctx.stroke();
            }

            // Vertical starlight ascension column linking corpse -> hovering moon badge
            const colGrad = ctx.createLinearGradient(baseX, baseY, badgeX, badgeY);
            colGrad.addColorStop(0.0, `rgba(${theme.accentRGB}, ${(0.28 * masterAlpha).toFixed(3)})`);
            colGrad.addColorStop(0.65, `rgba(${theme.secondaryRGB}, ${(0.18 * masterAlpha).toFixed(3)})`);
            colGrad.addColorStop(1.0, `rgba(${theme.accentRGB}, 0)`);
            ctx.fillStyle = colGrad;
            ctx.beginPath();
            ctx.moveTo(baseX - 10, baseY);
            ctx.lineTo(baseX + 10, baseY);
            ctx.lineTo(badgeX + 6, badgeY + 8);
            ctx.lineTo(badgeX - 6, badgeY + 8);
            ctx.closePath();
            ctx.fill();

            // Drifting pixel star-motes rising through the column
            for (let m = 0; m < f.motes.length; m++) {
                const mt = f.motes[m];
                const cycle = ((elapsed * mt.speed * 0.55 + m * 0.17) % 1.0);
                const mx = Math.round(baseX + Math.cos(mt.angle) * (mt.startDist * (1 - cycle * 0.45)) + Math.sin(elapsed * 3.5 + mt.phase) * 3.5);
                const my = Math.round(baseY - cycle * 56);
                const mAlpha = Math.sin(cycle * Math.PI) * 0.85 * masterAlpha;
                if (mAlpha <= 0.02) continue;
                ctx.fillStyle = mt.alt
                    ? `rgba(${theme.secondaryRGB}, ${mAlpha.toFixed(3)})`
                    : `rgba(${theme.accentRGB}, ${mAlpha.toFixed(3)})`;
                ctx.fillRect(mx - 1, my - 1, mt.size, mt.size);
            }
        } else if (f.themeKey === "HARD") {
            // 鎮暴獵手: Chrome silver + dark gunmetal target-lock rings, outlined brackets & vertical holo-grid
            const lockT = Math.min(1, elapsed / 0.24);
            const lockEase = 1 - Math.pow(1 - lockT, 3);
            const bracketDist = 30 - 7 * lockEase;
            const bLen = 7;

            // Subtle dark gunmetal shadow disc so chrome silver stays high-contrast on Dust2 sand
            const baseDisc = ctx.createRadialGradient(baseX, baseY, 6, baseX, baseY, 36);
            baseDisc.addColorStop(0.0, `rgba(15, 23, 42, ${(0.34 * masterAlpha).toFixed(3)})`);
            baseDisc.addColorStop(0.65, `rgba(51, 65, 85, ${(0.22 * masterAlpha).toFixed(3)})`);
            baseDisc.addColorStop(1.0, "rgba(15, 23, 42, 0)");
            ctx.fillStyle = baseDisc;
            ctx.beginPath();
            ctx.arc(baseX, baseY, 36, 0, Math.PI * 2);
            ctx.fill();

            // Concentric metallic chrome lock-on rings framing the corpse
            const ringR = 20 + 3 * (1 - lockEase);
            ctx.strokeStyle = `rgba(15, 23, 42, ${(0.72 * masterAlpha).toFixed(3)})`;
            ctx.lineWidth = 4.2;
            ctx.beginPath();
            ctx.arc(baseX, baseY, ringR, 0, Math.PI * 2);
            ctx.stroke();

            ctx.strokeStyle = `rgba(241, 245, 249, ${(0.88 * masterAlpha).toFixed(3)})`;
            ctx.lineWidth = 2.0;
            ctx.beginPath();
            ctx.arc(baseX, baseY, ringR, 0, Math.PI * 2);
            ctx.stroke();

            ctx.strokeStyle = `rgba(148, 163, 184, ${(0.55 * masterAlpha).toFixed(3)})`;
            ctx.lineWidth = 1.0;
            ctx.beginPath();
            ctx.arc(baseX, baseY, ringR + 4.5, 0, Math.PI * 2);
            ctx.stroke();

            // Expanding chrome shock-ring on kill impact (0.0s -> 0.40s)
            if (elapsed < 0.40) {
                const rt = elapsed / 0.40;
                const expR = 16 + rt * 32;
                ctx.strokeStyle = `rgba(15, 23, 42, ${((1 - rt) * 0.45).toFixed(3)})`;
                ctx.lineWidth = 3.2;
                ctx.beginPath();
                ctx.arc(baseX, baseY, expR, 0, Math.PI * 2);
                ctx.stroke();

                ctx.strokeStyle = `rgba(248, 250, 252, ${((1 - rt) * 0.85).toFixed(3)})`;
                ctx.lineWidth = 1.6;
                ctx.beginPath();
                ctx.arc(baseX, baseY, expR, 0, Math.PI * 2);
                ctx.stroke();
            }

            // 4 crisp chrome corner brackets with dark steel outlines
            const corners = [[-1, -1], [1, -1], [-1, 1], [1, 1]];
            for (let pass = 0; pass < 2; pass++) {
                ctx.strokeStyle = pass === 0
                    ? `rgba(15, 23, 42, ${(0.82 * masterAlpha).toFixed(3)})`
                    : `rgba(248, 250, 252, ${(0.92 * masterAlpha).toFixed(3)})`;
                ctx.lineWidth = pass === 0 ? 3.4 : 1.7;
                for (let c = 0; c < corners.length; c++) {
                    const sx = corners[c][0];
                    const sy = corners[c][1];
                    const cx = baseX + sx * bracketDist;
                    const cy = baseY + sy * bracketDist;
                    ctx.beginPath();
                    ctx.moveTo(cx, cy - sy * bLen);
                    ctx.lineTo(cx, cy);
                    ctx.lineTo(cx - sx * bLen, cy);
                    ctx.stroke();
                }
            }

            // Vertical chrome projection column + subtle pixel scan-grid linking corpse -> Tactical Lock-On badge
            const colTop = badgeY + 14;
            const colBot = baseY - 6;
            const colW = 14;
            const holoGrad = ctx.createLinearGradient(baseX, colBot, badgeX, colTop);
            holoGrad.addColorStop(0.0, `rgba(226, 232, 240, ${(0.20 * masterAlpha).toFixed(3)})`);
            holoGrad.addColorStop(0.6, `rgba(148, 163, 184, ${(0.14 * masterAlpha).toFixed(3)})`);
            holoGrad.addColorStop(1.0, "rgba(248, 250, 252, 0)");
            ctx.fillStyle = holoGrad;
            ctx.fillRect(baseX - colW, colTop, colW * 2, Math.max(0, colBot - colTop));

            // Crisp dashed chrome uplink lines
            ctx.strokeStyle = `rgba(241, 245, 249, ${(0.55 * masterAlpha).toFixed(3)})`;
            ctx.lineWidth = 1.0;
            ctx.setLineDash([3, 3]);
            ctx.lineDashOffset = -elapsed * 18;
            for (const ox of [-9, 0, 9]) {
                ctx.beginPath();
                ctx.moveTo(baseX + ox, colBot);
                ctx.lineTo(badgeX + ox, colTop);
                ctx.stroke();
            }
            ctx.setLineDash([]);

            // Minimal white-chrome & steel pixel motes drifting upward through the lock-on column
            for (let m = 0; m < f.motes.length; m++) {
                const mt = f.motes[m];
                const cycle = ((elapsed * mt.speed * 0.65 + m * 0.19) % 1.0);
                const mx = Math.round(baseX + (mt.driftX * 0.45));
                const my = Math.round(baseY - 4 - cycle * 44);
                const mAlpha = Math.sin(cycle * Math.PI) * 0.85 * masterAlpha;
                if (mAlpha <= 0.02) continue;
                ctx.fillStyle = mt.alt
                    ? `rgba(148, 163, 184, ${mAlpha.toFixed(3)})`
                    : `rgba(248, 250, 252, ${mAlpha.toFixed(3)})`;
                ctx.fillRect(mx - 1, my - 1, mt.size, mt.size);
            }
        } else if (f.themeKey === "EXPERT") {
            // 靈魂收割: Calm assassin shadow mist on corpse + upward S-curve soul collection into badge core
            const mistPulse = Math.min(1, elapsed / 0.55);
            const mistR = 16 + 26 * (1 - Math.pow(1 - mistPulse, 3));
            const mistGrad = ctx.createRadialGradient(baseX, baseY, 3, baseX, baseY, mistR);
            mistGrad.addColorStop(0.0, `rgba(${theme.deepRGB}, ${(0.48 * masterAlpha).toFixed(3)})`);
            mistGrad.addColorStop(0.55, `rgba(${theme.secondaryRGB}, ${(0.24 * masterAlpha).toFixed(3)})`);
            mistGrad.addColorStop(1.0, `rgba(${theme.deepRGB}, 0)`);
            ctx.fillStyle = mistGrad;
            ctx.beginPath();
            ctx.arc(baseX, baseY, mistR, 0, Math.PI * 2);
            ctx.fill();

            // Slender translucent spectral filament connecting corpse -> badge soul crystal (fades cleanly after collection)
            const filamentFade = elapsed < 1.35 ? 1.0 : Math.max(0.22, 1.0 - (elapsed - 1.35) / 1.4);
            const filGrad = ctx.createLinearGradient(baseX, baseY, badgeX, badgeY);
            filGrad.addColorStop(0.0, `rgba(${theme.secondaryRGB}, ${(0.34 * filamentFade * masterAlpha).toFixed(3)})`);
            filGrad.addColorStop(0.55, `rgba(${theme.accentRGB}, ${(0.42 * filamentFade * masterAlpha).toFixed(3)})`);
            filGrad.addColorStop(1.0, `rgba(${theme.accentRGB}, 0)`);
            ctx.strokeStyle = filGrad;
            ctx.lineWidth = 2.4;
            ctx.beginPath();
            ctx.moveTo(baseX, baseY - 2);
            ctx.quadraticCurveTo(baseX + Math.sin(elapsed * 4.2) * 5, (baseY + badgeY) * 0.5, badgeX, badgeY + 6);
            ctx.stroke();

            // 9 spirit pixel motes lifting off the corpse and curving smoothly UP into the badge core (0.0s -> 1.10s)
            for (let m = 0; m < f.motes.length; m++) {
                const mt = f.motes[m];
                const delay = m * 0.045;
                const localT = (elapsed - delay) / 0.88;
                if (localT <= 0 || localT >= 1.05) continue;

                const t = Math.min(1, localT);
                const easeIn = t * t * (3 - 2 * t);
                const startX = baseX + Math.cos(mt.angle) * (mt.startDist + 8);
                const startY = baseY + Math.sin(mt.angle) * (mt.startDist * 0.65);
                const swirl = Math.sin(t * Math.PI) * mt.curveSign;

                const mx = Math.round(startX + (badgeX - startX) * easeIn + swirl);
                const my = Math.round(startY + (badgeY - startY) * easeIn);
                const mAlpha = Math.sin(Math.min(1, t) * Math.PI) * 0.95 * masterAlpha;
                if (mAlpha <= 0.02) continue;

                ctx.fillStyle = mt.alt
                    ? `rgba(${theme.secondaryRGB}, ${mAlpha.toFixed(3)})`
                    : `rgba(${theme.accentRGB}, ${mAlpha.toFixed(3)})`;
                ctx.fillRect(mx - 1, my - 1, mt.size, mt.size);
            }

            // Quiet soul-sealed confirmation ring around the elevated badge as motes arrive (0.78s -> 1.38s)
            if (elapsed >= 0.78 && elapsed <= 1.38) {
                const st = (elapsed - 0.78) / 0.60;
                const sealR = 10 + st * 24;
                ctx.strokeStyle = `rgba(${theme.accentRGB}, ${((1 - st) * 0.75 * masterAlpha).toFixed(3)})`;
                ctx.lineWidth = 1.8 * (1 - st * 0.5);
                ctx.beginPath();
                ctx.arc(badgeX, badgeY, sealR, 0, Math.PI * 2);
                ctx.stroke();
            }
        }

        // ------------------------------------------------------------------
        // 2. ELEVATED PIXEL-ART THEME BADGE (42x42px, crisp nearest-neighbor)
        // ------------------------------------------------------------------
        const badgeImg = artAssets.getStreakBadge(f.themeKey);
        if (badgeImg && badgeImg.complete && badgeImg.naturalWidth > 0) {
            // Soft halo directly behind the elevated badge
            const auraR = 24 * badgeScale;
            const auraGrad = ctx.createRadialGradient(badgeX, badgeY, 2, badgeX, badgeY, auraR);
            auraGrad.addColorStop(0.0, `rgba(${theme.accentRGB}, ${(0.34 * masterAlpha).toFixed(3)})`);
            auraGrad.addColorStop(1.0, `rgba(${theme.accentRGB}, 0)`);
            ctx.fillStyle = auraGrad;
            ctx.beginPath();
            ctx.arc(badgeX, badgeY, auraR, 0, Math.PI * 2);
            ctx.fill();

            const drawSize = 42 * badgeScale;
            ctx.save();
            ctx.globalAlpha = masterAlpha;
            ctx.imageSmoothingEnabled = false;
            ctx.shadowColor = `rgba(${theme.accentRGB}, 0.55)`;
            /* shadowBlur disabled for FPS */
            ctx.drawImage(
                badgeImg,
                Math.round(badgeX - drawSize * 0.5),
                Math.round(badgeY - drawSize * 0.5),
                Math.round(drawSize),
                Math.round(drawSize)
            );
            ctx.restore();
        }

        ctx.restore();
    }

    renderSoulInjectionStreams(ctx, (s, hx, hy) => {
        if (isSpectator || (s.killer && s.killer === player)) return 1.0;
        const killerVis = s.killer ? (s.killer._visAlpha ?? 0) : 0;
        const headVis = getPointVisTarget(hx, hy, s.killer);
        return Math.max(killerVis, headVis);
    });
    renderEasyPurifySkyBlessings(ctx);
    renderHardCaughtUplink(ctx, (px, py) => getPointVisTarget(px, py, null));
    ctx.restore();
}
function renderActiveStreakBanner(ctx, screenWidth, screenHeight) {
    const el = document.getElementById('streak-kill-banner');
    const banner = world.activeStreakBanner;

    if (!banner || matchState.roundPhase === "BUY_TIME") {
        world.activeStreakBanner = null;
        if (el) el.classList.add('hidden');
        return;
    }

    const theme = STREAK_THEMES[banner.themeKey];
    if (!theme) {
        world.activeStreakBanner = null;
        if (el) el.classList.add('hidden');
        return;
    }

    const now = performance.now() / 1000;
    const elapsed = now - banner.startTime;

    const TWINGE_1_END = 0.16;
    const TWINGE_2_END = 0.32;
    const HOLD_END = 3.32;       // Exact sync with renderKillFinishers & preview editor
    const TOTAL_DURATION = 3.55; // Exact sync with renderKillFinishers & preview editor

    if (elapsed < 0 || elapsed >= TOTAL_DURATION) {
        world.activeStreakBanner = null;
        if (el) el.classList.add('hidden');
        return;
    }

    const showAboveKiller = Boolean(
        banner.showAboveKiller ?? (banner.killer && banner.killer !== world.player)
    );

    // ------------------------------------------------------------------
    // CASE 1: PLAYER KILLED AN ENEMY -> Original Under-Radar DOM Banner
    // ------------------------------------------------------------------
    if (!showAboveKiller) {
        if (!el) return;

        let scale = 1.0;
        let offsetX = 0;
        let offsetY = 0;
        let alpha = 1.0;

        if (elapsed < TWINGE_1_END) {
            const t1 = elapsed / TWINGE_1_END;
            scale = 0.86 + 0.18 * Math.sin(t1 * Math.PI * 0.5);
            offsetX = (1 - t1) * -10;
        } else if (elapsed < TWINGE_2_END) {
            const t2 = (elapsed - TWINGE_1_END) / (TWINGE_2_END - TWINGE_1_END);
            scale = 1.04 - 0.04 * t2;
        } else if (elapsed > HOLD_END) {
            const tOut = (elapsed - HOLD_END) / (TOTAL_DURATION - HOLD_END);
            alpha = Math.max(0, 1.0 - tOut);
            offsetY = -6 * tOut;
        }

        const badgeEl = document.getElementById('streak-kill-banner-badge');
        const titleEl = document.getElementById('streak-kill-banner-title');
        const subEl = document.getElementById('streak-kill-banner-sub');
        const barEl = document.getElementById('streak-kill-banner-bar');

        if (el.getAttribute('data-theme-key') !== theme.key) {
            el.setAttribute('data-theme-key', theme.key);
            el.style.background = theme.bannerBg;
            el.style.borderColor = theme.bannerBorder;
            el.style.boxShadow = `0 6px 18px rgba(0, 0, 0, 0.7), 0 0 12px rgba(${theme.accentRGB}, 0.30)`;
            if (badgeEl) {
                const loaded = artAssets.getStreakBadge(theme.key);
                badgeEl.src = loaded ? loaded.src : `./${theme.badgeFile}`;
            }
            if (titleEl) {
                titleEl.textContent = theme.title;
                titleEl.style.color = theme.accent;
            }
            if (barEl) {
                barEl.style.background = theme.accent;
            }
        }

        if (subEl) {
            subEl.textContent = banner.isHeadshot ? `HEADSHOT • ${theme.key}` : `ELIMINATED • ${theme.key}`;
            subEl.style.color = banner.isHeadshot ? "#fde047" : "#e2e8f0";
        }
        if (barEl) {
            const remPct = Math.max(0, Math.min(100, (1 - elapsed / TOTAL_DURATION) * 100));
            barEl.style.width = `${remPct.toFixed(1)}%`;
        }

        el.classList.remove('hidden');
        el.style.opacity = alpha.toFixed(3);
        el.style.transform = `translate(${offsetX.toFixed(1)}px, ${offsetY.toFixed(1)}px) scale(${scale.toFixed(3)})`;
        return;
    }

    // ------------------------------------------------------------------
    // CASE 2: BOT KILLED THE PLAYER -> Overhead Banner On Top Of Killer
    // ------------------------------------------------------------------
    if (el && !el.classList.contains('hidden')) {
        el.classList.add('hidden');
    }
    if (!ctx) return;

    let animScale = 1.0;
    let twingeX = 0;
    let twingeY = 0;
    let tiltRad = 0;
    let alpha = 1.0;

    if (elapsed < TWINGE_1_END) {
        const t1 = elapsed / TWINGE_1_END;
        const pulse1 = Math.sin(t1 * Math.PI);
        animScale = 0.65 + 0.43 * Math.sin(t1 * Math.PI * 0.65);
        twingeX = pulse1 * 8.0;
        twingeY = -pulse1 * 2.5;
        tiltRad = -pulse1 * 0.055;
    } else if (elapsed < TWINGE_2_END) {
        const t2 = (elapsed - TWINGE_1_END) / (TWINGE_2_END - TWINGE_1_END);
        const pulse2 = Math.sin(t2 * Math.PI);
        animScale = 1.04 - 0.04 * t2;
        twingeX = -pulse2 * 5.5;
        twingeY = pulse2 * 1.5;
        tiltRad = pulse2 * 0.04;
    } else if (elapsed > HOLD_END) {
        const tOut = (elapsed - HOLD_END) / (TOTAL_DURATION - HOLD_END);
        alpha = Math.max(0, 1.0 - tOut);
        twingeY = -10.0 * tOut;
    }

    const badgeImg = artAssets.getStreakBadge(theme.key);
    const hasBadge = Boolean(badgeImg && badgeImg.complete && badgeImg.naturalWidth > 0);
    const rawVictim = String(banner.victimName || "YOU");
    const shortVictim = rawVictim.length > 18 ? `${rawVictim.slice(0, 17)}…` : rawVictim;
    const titleText = `KILL BANNER • ${theme.title}`;
    const subText = `${shortVictim} ${banner.isHeadshot ? "[HEADSHOT]" : "[ELIMINATED]"} • ${theme.key}`;

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);

    ctx.font = "900 11px 'Inter', sans-serif";
    const titleW = ctx.measureText(titleText).width;
    ctx.font = "bold 9px 'Share Tech Mono', monospace";
    const subW = ctx.measureText(subText).width;

    const leftPad = hasBadge ? 46 : 14;
    const pillW = Math.max(204, Math.min(286, Math.ceil(leftPad + Math.max(titleW, subW) + 14)));
    const pillH = 44;

    const killerRef = banner.killer;
    const worldKX = (killerRef && Number.isFinite(killerRef.x)) ? killerRef.x : banner.killerX;
    const worldKY = (killerRef && Number.isFinite(killerRef.y)) ? killerRef.y : banner.killerY;
    if (!Number.isFinite(worldKX) || !Number.isFinite(worldKY)) {
        ctx.restore();
        return;
    }

    const zoom = (Number.isFinite(world.cameraZoom) && world.cameraZoom > 0.01) ? world.cameraZoom : 1.0;
    const screenKillerX = (worldKX - world.cameraX - screenWidth / 2) * zoom + screenWidth / 2;
    const screenKillerY = (worldKY - world.cameraY - screenHeight / 2) * zoom + screenHeight / 2;

    const anchorX = Math.max(pillW * 0.5 + 14, Math.min(screenWidth - pillW * 0.5 - 14, screenKillerX));
    const anchorY = Math.max(96, Math.min(screenHeight - pillH * 0.5 - 14, screenKillerY - (54 * zoom + 22)));

    ctx.globalAlpha = alpha;
    ctx.translate(anchorX + twingeX, anchorY + twingeY);
    ctx.rotate(tiltRad);
    ctx.scale(animScale, animScale);

    ctx.fillStyle = theme.bannerBg;
    ctx.strokeStyle = theme.bannerBorder;
    ctx.lineWidth = 1.8;
    ctx.shadowColor = theme.accent;
    ctx.shadowBlur = 12;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(-pillW * 0.5, -pillH * 0.5, pillW, pillH, 10);
    else ctx.rect(-pillW * 0.5, -pillH * 0.5, pillW, pillH);
    ctx.fill();
    ctx.stroke();
    ctx.shadowBlur = 0;

    if (hasBadge) {
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(badgeImg, -pillW * 0.5 + 10, -14, 28, 28);
    }

    const textStartX = -pillW * 0.5 + leftPad;
    ctx.textAlign = "left";
    ctx.font = "900 11px 'Inter', sans-serif";
    ctx.fillStyle = theme.accent;
    ctx.fillText(titleText, textStartX, -3);

    ctx.font = "bold 9px 'Share Tech Mono', monospace";
    ctx.fillStyle = banner.isHeadshot ? "#fde047" : "#e2e8f0";
    ctx.fillText(subText, textStartX, 11);

    const remRatio = Math.max(0, Math.min(1, 1 - elapsed / TOTAL_DURATION));
    ctx.fillStyle = theme.accent;
    ctx.fillRect(-pillW * 0.5 + 6, pillH * 0.5 - 3, (pillW - 12) * remRatio, 2);

    ctx.restore();
}
