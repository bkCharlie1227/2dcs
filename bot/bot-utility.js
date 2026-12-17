/* ==========================================================================
   BOT UTILITY ENGINE — GRENADE PHYSICS SOLVER, DECONFLICTION & SMOKE CONTAINMENT
   ========================================================================== */
import {
    world,
    matchState,
    c4State,
    pincerState,
    ctPincerState,
    apocalypseState,
    FIXED_VISION_RANGE,
    TORSO_RADIUS,
    rnd,
    normalizeAngle,
    rotateTowardsDamped
} from '../state.js';
import {
    MAP,
    TACTICAL_CORNERS,
    isNearSpawn,
    isStrictlyInsideSite,
    isInsideExpandedSite
} from '../js-map-physics/dedust2map.js';
import {
    checkWallCollision,
    getMapLineOfSight,
    getLineOfSight,
    getRayObstacleEndpoint,
    hasBodyClearance,
    isInsideSmoke,
    canBotSafelyTraverseFire
} from '../js-map-physics/map-physics.js';
import {
    worldToNavCell,
    navCellToWorld,
    findGridPath,
    brakeBot,
    moveBotWithSliding,
    steerBotToDestination
} from '../js-map-physics/map-finding.js';
import { WEAPONS } from '../combat-match/weapon-behavior.js';
import { performAttack } from '../combat-match/combat.js';
import {
    isPointVisibleToBot,
    getRelevantSuspiciousSpot,
    getTacticalBlackboardThreat,
    getCornerPeekPrefireTarget,
    isSectorRecentlyCleared,
    recordClearedSector,
    getDeducedAWPTarget,
    isSpotTemporarilyCleared,
    markSpotTemporarilyCleared,
    isPointInAWPSightline,
    getVisibleSmokeFireSpark
} from './bot-sensor.js';
import { predictUtilityLandingSpot } from '../display huv/game-render.js';
import {
    getEffectiveCTUtilityShift,
    getReflectionDirectives,
    getBotRoundRoll,
    getEffectiveUtilityConfig,
    getProactiveCounterContactTarget,
    claimProactiveCounterContactTarget,
    onEvoUtilityThrow,
    getEvoSpotCounterplay,
    onEvoSpotCounterplayStart,
    getLearnedUtilityLineupForBot,
    claimLearnedUtilityLineup,
    getPersistentDangerSpotsForBot,
    getPersistentCTChokeMemory,
    savePersistentCTChokeMemory
} from './bot-evolution.js';
import { hasAWPScopeLineClearance } from './bot-micro-combat.js';
import { findTacticalCover } from './bot-micro-movement.js';
import {
    isTFastExecuteActive,
    getCTCallerDirective,
    getTCallerDirective,
    getCTPostPlantRememberedSpots
} from './bot-macro.js';

const T_BREACH_CHOKES = [
    { x: 910, y: 200 },
    { x: 1280, y: 445 },
    { x: 1320, y: 1080 },
    { x: 1350, y: 545 },
    { x: 1715, y: 542 },
    { x: 1733, y: 1420 },
    { x: 2040, y: 1561 },
    { x: 2050, y: 1712 },
    { x: 2050, y: 1877 },
    { x: 2225, y: 340 },
    { x: 2310, y: 1435 }
];

const T_SITE_DEFENDER_POCKETS = {
    A: [
        { x: 2220, y: 175 },
        { x: 2048, y: 215 },
        { x: 1890, y: 180 }
    ],
    B: [
        { x: 2486, y: 1895 },
        { x: 2464, y: 1680 },
        { x: 2165, y: 1715 }
    ]
};

const T_EXECUTE_MOLOTOV_POCKETS = {
    A: [
        { x: 2220, y: 175 },
        { x: 2048, y: 215 },
        { x: 1890, y: 180 }
    ],
    B: [
        { x: 2486, y: 1895 },
        { x: 2464, y: 1680 },
        { x: 2165, y: 1820 }
    ]
};

function getRoundElapsed() {
    if (world.gameMode === "PRACTICE") return Math.max(25.0, world.gameTime || 25.0);
    return Math.max(0, 115 - matchState.roundTimer);
}

function hasUsableAWP(bot) {
    if (!bot || bot.primaryKey !== "AWP") return false;
    const clip = bot.clips ? (bot.clips["AWP"] || 0) : 0;
    const reserve = bot.reserves ? (bot.reserves["AWP"] || 0) : 0;
    return (clip + reserve) > 0;
}

/* ==========================================================================
   PHYSICS UTILITY SOLVER & SQUAD DECONFLICTION
   ========================================================================== */
function getWallBankCandidateAngles(bot, desiredX, desiredY) {
    const bankAngles = [];
    const rayCount = 16;
    const muzzleOffset = (bot.radius || TORSO_RADIUS) + 6;
    const baseAngle = Math.atan2(desiredY - bot.y, desiredX - bot.x);

    for (let i = 0; i < rayCount; i++) {
        const rayAng = (i * Math.PI * 2) / rayCount;
        const sx = bot.x + Math.cos(rayAng) * muzzleOffset;
        const sy = bot.y + Math.sin(rayAng) * muzzleOffset;
        if (checkWallCollision(sx, sy, 6)) continue;

        const hit = getRayObstacleEndpoint(sx, sy, rayAng, 420);
        const hitDist = Math.hypot(hit.x - bot.x, hit.y - bot.y);
        if (hitDist < 48 || hitDist > 400) continue;

        // Estimate outward wall normal around the impact point
        let nx = 0;
        let ny = 0;
        for (let k = 0; k < 8; k++) {
            const probeAng = (k * Math.PI) / 4;
            if (!checkWallCollision(hit.x + Math.cos(probeAng) * 14, hit.y + Math.sin(probeAng) * 14, 4)) {
                nx += Math.cos(probeAng);
                ny += Math.sin(probeAng);
            }
        }
        const nLen = Math.hypot(nx, ny);
        if (nLen < 0.001) continue;
        nx /= nLen;
        ny /= nLen;

        // Both thrower and target must lie on the open side of the bounce wall (blocks separating walls like W36/W48)
        const botSide = (bot.x - hit.x) * nx + (bot.y - hit.y) * ny;
        const targetSide = (desiredX - hit.x) * nx + (desiredY - hit.y) * ny;
        if (botSide <= 12 || targetSide <= 12) continue;

        // Exact mirror image of target across this wall plane so the bounce heads cleanly into the target
        const mirrorX = desiredX - 2 * targetSide * nx;
        const mirrorY = desiredY - 2 * targetSide * ny;
        const bankAng = normalizeAngle(Math.atan2(mirrorY - bot.y, mirrorX - bot.x));

        // Never throw backwards (> 115° away from target)
        if (Math.abs(normalizeAngle(bankAng - baseAngle)) > 2.0) continue;

        // Confirm the specular ray hits the wall cleanly and opens line-of-sight to the target
        const bsx = bot.x + Math.cos(bankAng) * muzzleOffset;
        const bsy = bot.y + Math.sin(bankAng) * muzzleOffset;
        if (checkWallCollision(bsx, bsy, 6)) continue;

        const bounceHit = getRayObstacleEndpoint(bsx, bsy, bankAng, 450);
        const bounceDist = Math.hypot(bounceHit.x - bot.x, bounceHit.y - bot.y);
        if (bounceDist < 36 || bounceDist > 430) continue;

        const bounceOffX = bounceHit.x + nx * 10;
        const bounceOffY = bounceHit.y + ny * 10;
        if (checkWallCollision(bounceOffX, bounceOffY, 6)) continue;
        if (!getMapLineOfSight(bounceOffX, bounceOffY, desiredX, desiredY)) continue;

        if (!bankAngles.some(prev => Math.abs(normalizeAngle(prev - bankAng)) < 0.14)) {
            bankAngles.push(bankAng);
        }
    }

    if (bankAngles.length > 5) {
        bankAngles.sort((a, b) => Math.abs(normalizeAngle(a - baseAngle)) - Math.abs(normalizeAngle(b - baseAngle)));
        bankAngles.length = 5;
    }
    return bankAngles;
}

export function solveBotUtilityThrow(bot, wepKey, desiredX, desiredY, maxError = 85, actualThreatPos = null) {
    const wep = WEAPONS[wepKey];
    if (!bot || !wep || wep.category !== "grenade") return null;

    // Spread heavy trajectory rollouts across frames without starving Molotov -> HE fallbacks
    if (world._utilSolveTick !== world.gameTime) {
        world._utilSolveTick = world.gameTime;
        world._utilSolveCount = 0;
    }
    if ((world._utilSolveCount || 0) >= 12) return null;
    world._utilSolveCount++;

    const baseAngle = Math.atan2(desiredY - bot.y, desiredX - bot.x);
    const targetDist = Math.max(120, Math.min(820, Math.hypot(desiredX - bot.x, desiredY - bot.y)));
    const angleOffsets = [0, -0.18, 0.18, -0.38, 0.38, -0.64, 0.64];
    const powerModes = [false, true];
    const teammates = bot.team === "CT" ? world.livingCT : world.livingT;
    const hasDirectTargetLOS = getMapLineOfSight(bot.x, bot.y, desiredX, desiredY);
    const isSplashNade = wepKey === "MOLOTOV" || wepKey === "HEGRENADE";

    let bestSolution = null;
    let bestScore = Infinity;

    const evaluateAngle = (candAngle, isWallBank, anglePenalty) => {
        // Keep throw clearance tight to actual grenade radius (6px) so wall-hugging bots can still throw past corners
        const wallCheckMax = isWallBank ? 32 : 48;
        for (let d = 16; d <= wallCheckMax; d += 16) {
            const wx = bot.x + Math.cos(candAngle) * d;
            const wy = bot.y + Math.sin(candAngle) * d;
            if (checkWallCollision(wx, wy, 6) || !getMapLineOfSight(bot.x, bot.y, wx, wy)) {
                return;
            }
        }

        const aimX = bot.x + Math.cos(candAngle) * targetDist;
        const aimY = bot.y + Math.sin(candAngle) * targetDist;

        for (let p = 0; p < powerModes.length; p++) {
            const isExtended = powerModes[p];
            const spot = predictUtilityLandingSpot(bot, wepKey, aimX, aimY, isExtended);
            if (!spot) continue;

            // Never accept a landing spot wedged inside/against a wall or separated from the target by a wall
            if (checkWallCollision(spot.x, spot.y, 8)) continue;
            if (!getMapLineOfSight(spot.x, spot.y, desiredX, desiredY)) continue;

            const isDirectPathClear = getMapLineOfSight(bot.x, bot.y, spot.x, spot.y);
            // Allow intentional corner wall-bounces, but reject dead-end hits that rebound back near the thrower
            if (!isDirectPathClear && Math.hypot(spot.x - bot.x, spot.y - bot.y) < 115) continue;

            const landingError = Math.hypot(spot.x - desiredX, spot.y - desiredY);
            const bounceCap = isSplashNade ? 115 : 75;
            const effectiveMaxErr = (isDirectPathClear || isWallBank) ? maxError : Math.min(maxError, bounceCap);
            if (landingError > effectiveMaxErr) continue;

            // Ensure the grenade actually lands on the real enemy's side of any wall
            if (actualThreatPos) {
                const distToRealThreat = Math.hypot(spot.x - actualThreatPos.x, spot.y - actualThreatPos.y);
                if (distToRealThreat > 220 || !getMapLineOfSight(spot.x, spot.y, actualThreatPos.x, actualThreatPos.y)) {
                    continue;
                }
            }

            if (wepKey === "MOLOTOV" || wepKey === "HEGRENADE") {
                const safeRadius = wepKey === "MOLOTOV" ? 165 : 145;
                const hitsAlly = teammates.some(m => m && !m.isDead && Math.hypot(spot.x - m.x, spot.y - m.y) < safeRadius);
                if (hitsAlly) continue;
            } else if (wepKey === "FLASH") {
                // Prevent self-blinding if the flash lands close with line-of-sight back to the thrower
                const distToSelf = Math.hypot(spot.x - bot.x, spot.y - bot.y);
                if (distToSelf < 245 && getMapLineOfSight(spot.x, spot.y, bot.x, bot.y)) {
                    continue;
                }
                // Prevent team-flashing teammates looking toward the predicted detonation point (evolved buffer)
                const flashAllyBuf = getEffectiveUtilityConfig(bot).flashAllyBuffer ?? 340;
                const blindsAlly = teammates.some(m => {
                    if (!m || m === bot || m.isDead) return false;
                    const dAlly = Math.hypot(spot.x - m.x, spot.y - m.y);
                    if (dAlly > flashAllyBuf || !getMapLineOfSight(spot.x, spot.y, m.x, m.y)) return false;
                    const allyToFlash = Math.atan2(spot.y - m.y, spot.x - m.x);
                    return Math.abs(normalizeAngle(allyToFlash - m.angle)) < (Math.PI * 0.48);
                });
                if (blindsAlly) continue;
            }

            const score = landingError + anglePenalty;
            if (score < bestScore) {
                bestScore = score;
                bestSolution = { aimX, aimY, isExtended, landingSpot: spot, error: landingError, isWallBank };
            }
        }
    };

    for (let i = 0; i < angleOffsets.length; i++) {
        const offset = angleOffsets[i];
        evaluateAngle(baseAngle + offset, false, Math.abs(offset) * 18);
        if (bestSolution && bestSolution.error <= 28) break;
    }

    // Use wall-bank reflections when the target is behind cover or no direct throw landed cleanly
    if (!hasDirectTargetLOS || !bestSolution || bestSolution.error > 42) {
        const bankAngles = getWallBankCandidateAngles(bot, desiredX, desiredY);
        for (let b = 0; b < bankAngles.length; b++) {
            evaluateAngle(bankAngles[b], true, 24);
            if (bestSolution && bestSolution.error <= 36) break;
        }
    }

    return bestSolution;
}

export function calculateCircleOverlapRatio(x1, y1, r1, x2, y2, r2) {
    const d = Math.hypot(x2 - x1, y2 - y1);
    if (d >= r1 + r2) return 0;
    if (d <= Math.abs(r1 - r2)) {
        const smallerArea = Math.PI * Math.min(r1, r2) * Math.min(r1, r2);
        return smallerArea / (Math.PI * r1 * r1);
    }
    const r1Sq = r1 * r1;
    const r2Sq = r2 * r2;
    const alpha = Math.acos((d * d + r1Sq - r2Sq) / (2 * d * r1));
    const beta = Math.acos((d * d + r2Sq - r1Sq) / (2 * d * r2));
    const intersectionArea = r1Sq * alpha + r2Sq * beta - 0.5 * Math.sqrt((-d + r1 + r2) * (d + r1 - r2) * (d - r1 + r2) * (d + r1 + r2));
    return intersectionArea / (Math.PI * r1 * r1);
}

// Evaluates Danger + Suspicion + Area Importance to decide how many utilities a spot/choke deserves (no fixed cap of 1)
export function evaluateUtilitySaturationDemand(team, tx, ty, wepKey = null) {
    let danger = 0;
    let suspicion = 0;
    let importance = 0;

    // 1. DANGER: killer hotzones, fresh teammate deaths, multi-enemy clusters, and enemy AWP presence
    const hotzones = world.tacticalIntel?.killerHotzones?.[team] || [];
    for (let i = 0; i < hotzones.length; i++) {
        const hz = hotzones[i];
        if (!hz || isSpotTemporarilyCleared(hz)) continue;
        if (Math.hypot(hz.x - tx, hz.y - ty) <= 210) {
            danger += Math.min(1.65, (hz.kills || 1) * 0.48);
            if (hz.weaponCategory === "sniper") danger += 0.45;
        }
    }

    const savedDangers = getPersistentDangerSpotsForBot({ team, x: tx, y: ty }, c4State.isPlanted ? "POST_PLANT" : "PRE_PLANT", 240);
    for (let i = 0; i < savedDangers.length; i++) {
        const sd = savedDangers[i];
        if (!isSectorRecentlyCleared(team, sd.x, sd.y, 135) && Math.hypot(sd.x - tx, sd.y - ty) <= 210) {
            danger += Math.min(1.10, (sd.count || 1) * 0.32);
        }
    }

    const deathZones = world.tacticalIntel?.deathZones?.[team] || [];
    let recentDeathsHere = 0;
    for (let i = 0; i < deathZones.length; i++) {
        const dz = deathZones[i];
        if (dz && !dz.cleared && world.gameTime < dz.expiresAt && Math.hypot(dz.x - tx, dz.y - ty) <= 210) {
            recentDeathsHere++;
        }
    }
    danger += Math.min(1.6, recentDeathsHere * 0.65);

    const intelMap = team === "CT" ? world.sharedEnemyIntelCT : world.sharedEnemyIntelT;
    let liveEnemiesHere = 0;
    for (const id in (intelMap || {})) {
        const intel = intelMap[id];
        if (!intel || !intel.enemy || intel.enemy.isDead || intel.isSpotCleared) continue;
        if ((world.gameTime - intel.time) <= 4.5 && Math.hypot(intel.x - tx, intel.y - ty) <= 260) {
            liveEnemiesHere++;
            if (intel.enemy.primaryKey === "AWP") danger += 0.55;
        }
    }
    danger += Math.min(1.5, liveEnemiesHere * 0.48);

    const awpNear = getDeducedAWPTarget(team, tx, ty, 320);
    if (awpNear || isPointInAWPSightline(team, tx, ty)) {
        danger += 0.70;
    }

    // 2. SUSPICION: ballistic traces, squad distress signals, and fresh un-cleared audio
    const traces = world.tacticalIntel?.ballisticTraces?.[team] || [];
    for (let i = 0; i < traces.length; i++) {
        const tr = traces[i];
        if (tr && world.gameTime < tr.expiresAt && Math.hypot(tr.x - tx, tr.y - ty) <= 220) {
            suspicion += (tr.hits >= 3 || tr.weaponCategory === "sniper") ? 0.65 : 0.35;
        }
    }
    const distressNear = (world.squadHelpSignals || []).filter(sig =>
        sig && sig.team === team && (world.gameTime - sig.time) <= 4.0 &&
        (!sig.targetEnemy || !sig.targetEnemy.isDead) &&
        Math.hypot((sig.approxPos || sig.enemyPos).x - tx, (sig.approxPos || sig.enemyPos).y - ty) <= 260
    ).length;
    suspicion += Math.min(0.95, distressNear * 0.45);
    suspicion = Math.min(1.35, suspicion);

    // 3. AREA IMPORTANCE: lethal funnel chokes, bombsite entries, C4 objective, and how many teammates are funneling toward it
    const isCriticalChoke = T_BREACH_CHOKES.some(c => Math.hypot(c.x - tx, c.y - ty) <= 175);
    if (isCriticalChoke) importance += 0.65;

    const insideSite = isInsideExpandedSite(tx, ty, MAP.siteA) || isInsideExpandedSite(tx, ty, MAP.siteB);
    if (insideSite) importance += 0.50;

    if (c4State.isPlanted && Math.hypot(c4State.plantX - tx, c4State.plantY - ty) <= 320) {
        importance += 0.80;
    } else if (c4State.isDropped && Math.hypot(c4State.dropX - tx, c4State.dropY - ty) <= 280) {
        importance += 0.75;
    }

    // Team-wipe choke multiplier: more teammates approaching/funneling through this choke = higher stakes
    const allies = (team === "CT" ? world.livingCT : world.livingT) || [];
    let funnelingAllies = 0;
    for (let i = 0; i < allies.length; i++) {
        const a = allies[i];
        if (!a || a.isDead) continue;
        if (Math.hypot(a.x - tx, a.y - ty) <= 640) funnelingAllies++;
    }
    if (funnelingAllies >= 2 && (isCriticalChoke || insideSite)) {
        importance += Math.min(0.95, (funnelingAllies - 1) * 0.32);
    }

    // Scale with DOOM's evolved saturation bias (defaults to 1.0 outside DOOM)
    const satBias = getEffectiveUtilityConfig(null)?.chokeSaturationBias ?? 1.0;
    const totalScore = (danger + suspicion + importance) * satBias;

    let maxAllowed = 1;
    if (totalScore >= 2.50) maxAllowed = 99;      // Unlimited: team-wipe choke / killbox
    else if (totalScore >= 1.70) maxAllowed = 3;  // Heavy saturation
    else if (totalScore >= 0.90) maxAllowed = 2;  // Paired utility / double-nade

    // HEs & Flashes stack directly on lethal spots more freely than overlapping Smokes
    if ((wepKey === "HEGRENADE" || wepKey === "FLASH") && totalScore >= 1.25 && maxAllowed < 3) {
        maxAllowed += 1;
    }

    return { danger, suspicion, importance, totalScore, maxAllowed };
}

export function isUtilityTargetClaimed(team, tx, ty, type, checkRadius = 220, maxAllowed = null) {
    world.teamUtilityReservations = world.teamUtilityReservations.filter(r => world.gameTime < r.expiresAt);
    const limit = maxAllowed !== null
        ? maxAllowed
        : (team ? evaluateUtilitySaturationDemand(team, tx, ty, type).maxAllowed : 1);

    if (type === "SMOKE") {
        const newRadius = 210;
        // High-danger/wide chokes allow adjacent smoke walls (only block near-identical pixel overlap > 0.74)
        const overlapGate = limit >= 2 ? 0.74 : 0.50;
        let overlapCount = 0;

        for (let i = 0; i < world.smokeClouds.length; i++) {
            const cloud = world.smokeClouds[i];
            if (cloud.life > 1.5 && calculateCircleOverlapRatio(tx, ty, newRadius, cloud.x, cloud.y, cloud.radius) > overlapGate) {
                overlapCount++;
            }
        }
        for (let i = 0; i < world.grenades.length; i++) {
            const g = world.grenades[i];
            if (g.type === "SMOKE" && calculateCircleOverlapRatio(tx, ty, newRadius, g.x, g.y, g.isExtended ? 250 : 210) > overlapGate) {
                overlapCount++;
            }
        }
        for (let i = 0; i < world.teamUtilityReservations.length; i++) {
            const res = world.teamUtilityReservations[i];
            if (res.type === "SMOKE" && (!team || res.team === team) &&
                calculateCircleOverlapRatio(tx, ty, newRadius, res.x, res.y, 210) > overlapGate) {
                overlapCount++;
            }
        }
        return overlapCount >= (limit >= 2 ? 2 : 1);
    }

    let activeCount = 0;
    for (let i = 0; i < world.teamUtilityReservations.length; i++) {
        const res = world.teamUtilityReservations[i];
        if (res.type === type && (!team || res.team === team) && Math.hypot(res.x - tx, res.y - ty) < checkRadius) {
            activeCount++;
        }
    }
    return activeCount >= limit;
}

export function claimUtilityTarget(team, tx, ty, type, reservationDuration = 3.0) {
    world.teamUtilityReservations = world.teamUtilityReservations.filter(r => world.gameTime < r.expiresAt);
    world.teamUtilityReservations.push({
        team,
        x: tx,
        y: ty,
        type,
        detonateAt: world.gameTime + 1.45,
        expiresAt: world.gameTime + reservationDuration
    });
}

export function hasClearThrowTrajectory(fromX, fromY, toX, toY) {
    const dist = Math.hypot(toX - fromX, toY - fromY);
    if (dist < 90 || dist > 850) return false;
    if (checkWallCollision(toX, toY, 16)) return false;

    const throwAngle = Math.atan2(toY - fromY, toX - fromX);
    const feelerX = fromX + Math.cos(throwAngle) * 35;
    const feelerY = fromY + Math.sin(throwAngle) * 35;
    if (checkWallCollision(feelerX, feelerY, 12)) return false;

    return getMapLineOfSight(fromX, fromY, toX, toY);
}

export function getCornerTossTarget(bot, threatX, threatY) {
    let bestTarget = null;
    let bestDist = Infinity;

    for (let i = 0; i < TACTICAL_CORNERS.length; i++) {
        const corner = TACTICAL_CORNERS[i];
        const distToCorner = Math.hypot(corner.x - bot.x, corner.y - bot.y);
        if (distToCorner < 95 || distToCorner > 760) continue;

        const distCornerToThreat = Math.hypot(threatX - corner.x, threatY - corner.y);
        if (distCornerToThreat < 35 || distCornerToThreat >= 280) continue;

        // Project past the corner lip toward the threat and verify the other side is actually open
        const pastAng = Math.atan2(threatY - corner.y, threatX - corner.x);
        const clearDist = Math.min(85, distCornerToThreat * 0.65);
        const deepX = corner.x + Math.cos(pastAng) * clearDist;
        const deepY = corner.y + Math.sin(pastAng) * clearDist;

        if (checkWallCollision(deepX, deepY, 14)) continue;
        if (!getMapLineOfSight(corner.x, corner.y, deepX, deepY)) continue;
        if (!getMapLineOfSight(deepX, deepY, threatX, threatY)) continue;

        if (distToCorner < bestDist && hasClearThrowTrajectory(bot.x, bot.y, deepX, deepY)) {
            bestDist = distToCorner;
            bestTarget = { x: deepX, y: deepY };
        }
    }
    return bestTarget;
}

function getExposingThreatForUtility(bot, closestEnemy) {
    const sixthSenseLive = (apocalypseState.sixthSenseUntilByTeam?.[bot.team] || 0) > world.gameTime;
    if (closestEnemy && !closestEnemy.isDead) {
        const d = Math.hypot(closestEnemy.x - bot.x, closestEnemy.y - bot.y);
        const seesThroughSmoke = sixthSenseLive && !closestEnemy.isApocalypseClone;
        if (d <= 720 && (seesThroughSmoke || !isInsideSmoke(closestEnemy.x, closestEnemy.y, 12)) &&
            getMapLineOfSight(closestEnemy.x, closestEnemy.y, bot.x, bot.y)) {
            return { x: closestEnemy.x, y: closestEnemy.y };
        }
    }

    const bbThreat = getTacticalBlackboardThreat(bot);
    const susSpot = (bbThreat && bbThreat.tier >= 2) ? bbThreat : getRelevantSuspiciousSpot(bot);
    if (susSpot) {
        const d = Math.hypot(susSpot.x - bot.x, susSpot.y - bot.y);
        if (d >= 130 && d <= 720 && !isInsideSmoke(susSpot.x, susSpot.y, 12) &&
            getMapLineOfSight(susSpot.x, susSpot.y, bot.x, bot.y)) {
            return { x: susSpot.x, y: susSpot.y };
        }
    }

    return null;
}

const SLOT_TO_GRENADE_FLAG = {
    4: "hasHE",
    5: "hasSmoke",
    7: "hasFlash",
    8: "hasMolotov"
};

function releaseBotGrenade(bot, slotNum, targetX, targetY, isExtended, throwAngle, expectedLanding = null) {
    const wepFlag = SLOT_TO_GRENADE_FLAG[slotNum] || null;
    if (wepFlag && !bot[wepFlag]) return false;

    const isFlash = slotNum === 7;
    bot.utilityLookAngle = isFlash ? normalizeAngle(throwAngle + Math.PI * 0.75) : throwAngle;
    bot.utilityLookLockTimer = isFlash ? 0.18 : 0.25;
    bot.utilityCoverRetreat = null;

    if (bot.activeSlot !== slotNum) {
        bot.selectSlot(slotNum);
    }
    const key = bot.getEquippedKey();
    if (bot.clips && key && bot.clips[key] !== undefined && bot.clips[key] <= 0) {
        bot.clips[key] = 1;
    }

    bot.angle = throwAngle;
    performAttack(bot, targetX, targetY, isExtended);

    // Track real grenade impact & context (SITE_ATTACK / SITE_RETAKE / GENERAL) for DOOM learning
    const landPt = expectedLanding || predictUtilityLandingSpot(bot, key, targetX, targetY, isExtended) || { x: targetX, y: targetY };
    let utilCtx = 'GENERAL';
    if (bot.team === 'CT' && c4State.isPlanted && Math.hypot(c4State.plantX - bot.x, c4State.plantY - bot.y) <= 820) {
        utilCtx = 'SITE_RETAKE';
    } else if (bot.team === 'T' && !c4State.isPlanted) {
        const sRect = bot.assignedSite === 'B' ? MAP.siteB : MAP.siteA;
        if (sRect && Math.hypot(sRect.safeSpot.x - bot.x, sRect.safeSpot.y - bot.y) <= 820) {
            utilCtx = 'SITE_ATTACK';
        }
    }
    const utilIntent = bot._pendingUtilIntent || 'ENGAGE';
    const counterSpotId = bot._pendingCounterSpotId || null;
    const counterplayMeta = bot._pendingCounterplayMeta || null;
    const learnedLineupId = bot._pendingLineupId || null;
    bot._pendingUtilIntent = null;
    bot._pendingCounterSpotId = null;
    bot._pendingCounterplayMeta = null;
    bot._pendingLineupId = null;
    if (utilIntent === "BLOCK_VISION" || utilIntent === "ZONE_OUT") {
        const pMem = ensureUtilityPurposeMemory();
        pMem.pending.push({
            team: bot.team,
            bot,
            purpose: utilIntent,
            wepKey: key,
            landX: landPt.x,
            landY: landPt.y,
            thrownAt: world.gameTime,
            hpAtThrow: bot.health || 100,
            hitDetected: false,
            blindDetected: false
        });
        if (pMem.pending.length > 24) pMem.pending.shift();
    }
    onEvoUtilityThrow(bot, key, landPt, utilCtx, utilIntent, counterSpotId, counterplayMeta, learnedLineupId);

    if (wepFlag && wepFlag !== "hasFlash") {
        bot[wepFlag] = false;
    }
    bot.lastUtilityThrowTime = world.gameTime;

    const isCTRetakeActive = bot.team === "CT" && c4State.isPlanted;
    const quickRetakeChain = isCTRetakeActive && slotNum !== 7;
    const popBufferBySlot = {
        4: 0.14, // HEGRENADE: brief shrapnel settle after detonation
        5: 0.36, // SMOKE: allow smoke cloud to bloom & block vision
        7: 0.10, // FLASH: swing right as enemies are blinded
        8: 0.24  // MOLOTOV: allow fire patch to spread across choke
    };
    bot.postThrowHoldState = {
        slotNum,
        targetX,
        targetY,
        throwAngle,
        minWaitUntil: world.gameTime + (quickRetakeChain ? 0.12 : 0.45),
        maxWaitUntil: world.gameTime + (quickRetakeChain ? 0.40 : 1.95),
        postPopExtra: quickRetakeChain ? 0.04 : (popBufferBySlot[slotNum] ?? 0.20),
        poppedAt: null
    };

    bot.selectSlot(bot.primaryKey ? 1 : (bot.secondaryKey ? 2 : 3));
    return true;
}

export function executeBotGrenadeThrow(bot, slotNum, targetX, targetY, isExtended = false, expectedLanding = null) {
    if (!bot || bot.isDead || bot.pendingUtilityThrow || bot.postThrowHoldState) return false;
    if ((bot.blindTimer || 0) > 0.65) return false;
    const minThrowGap = (bot.team === "CT" && c4State.isPlanted) ? 0.45 : 1.65;
    if (world.gameTime - (bot.lastUtilityThrowTime || -99) < minThrowGap) return false;

    const wepFlag = SLOT_TO_GRENADE_FLAG[slotNum] || null;
    if (wepFlag && !bot[wepFlag]) return false;

    const throwAngle = Math.atan2(targetY - bot.y, targetX - bot.x);
    bot.utilityCoverRetreat = null;

    // Pull out the grenade first so the switch/draw timer applies before release
    bot.selectSlot(slotNum);
    const isNearlyStopped = Math.hypot(bot.vx || 0, bot.vy || 0) < 45;
    if ((bot.equipTimer || 0) <= 0 && isNearlyStopped && Math.abs(normalizeAngle(throwAngle - bot.angle)) <= 0.14) {
        return releaseBotGrenade(bot, slotNum, targetX, targetY, isExtended, throwAngle, expectedLanding);
    }

    bot.utilityLookAngle = throwAngle;
    bot.utilityLookLockTimer = 0.85;
    bot.pendingUtilityThrow = {
        slotNum,
        wepFlag,
        targetX,
        targetY,
        expectedLanding,
        isExtended,
        throwAngle,
        expiresAt: world.gameTime + 0.85
    };
    return true;
}

function hasUrgentCloseAudioThreat(bot, maxDist = 320, maxAge = 0.95) {
    const s = bot?.lastHeardSound;
    if (!s || !Number.isFinite(s.time)) return false;
    const age = world.gameTime - s.time;
    if (age < 0 || age > maxAge) return false;
    if (s.shooter && (s.shooter.isDead || s.shooter.team === bot.team)) return false;
    return Math.hypot(s.x - bot.x, s.y - bot.y) <= maxDist;
}

function processPostUtilityPopWait(bot, dt, abortForCloseCombat = false) {
    const holdState = bot?.postThrowHoldState;
    if (!holdState) return false;

    const wasJustHit = bot.lastHitBy && !bot.lastHitBy.isDead && (world.gameTime - (bot.lastHitTime || -99) < 0.45);
    const closeFlankAudio = hasUrgentCloseAudioThreat(bot, 320, 0.95);
    const tDefuseAlert = c4State.isPlanted && bot.team === "T" &&
        (c4State.isBeingDefused || ((world.gameTime - (c4State.lastDefuseSoundTime ?? -99)) >= 0 && (world.gameTime - (c4State.lastDefuseSoundTime ?? -99)) < 5.0));
    const isUrgentClock = (c4State.isPlanted && bot.team === "CT" && c4State.timer <= (bot.hasDefuseKit ? 7.5 : 12.5)) ||
        tDefuseAlert ||
        (!c4State.isPlanted && bot.team === "T" && matchState.roundTimer <= 18.0);

    // Abort wait immediately if peeked/shot, hearing close footsteps, planting/defusing, or clock becomes critical
    if (bot.isDead || abortForCloseCombat || wasJustHit || closeFlankAudio || isUrgentClock ||
        bot.isDefusing || bot.executePhase === "PLANT_LOCK" || world.gameTime >= holdState.maxWaitUntil) {
        bot.postThrowHoldState = null;
        return false;
    }

    const ownGrenadeInFlight = world.grenades.find(g => g && g.owner === bot);
    if (!ownGrenadeInFlight && world.gameTime >= holdState.minWaitUntil) {
        if (!holdState.poppedAt) {
            holdState.poppedAt = world.gameTime;
        }
        const popEffectReady = (world.gameTime - holdState.poppedAt) >= holdState.postPopExtra;
        const weaponReady = (bot.equipTimer || 0) <= 0.12;
        if (popEffectReady && weaponReady) {
            bot.postThrowHoldState = null;
            return false;
        }
    }

    const performSafePostThrowWASD = (anchorPos, refAngle) => {
        bot.isSilentWalking = false;
        bot.isCrouching = false;
        if (bot.getEquippedKey?.() === "AWP") {
            const distToAnchor = Math.hypot(anchorPos.x - bot.x, anchorPos.y - bot.y);
            if (distToAnchor > 14) {
                steerBotToDestination(bot, anchorPos.x, anchorPos.y, 165, dt, { stopRadius: 10, arriveRadius: 24, autoAim: false });
            } else {
                brakeBot(bot, dt);
            }
            return;
        }
        // Wall-safe (>= 6px margin) hidden A-D stride behind cover so throwers never freeze in place
        const perp = (refAngle ?? holdState.throwAngle) + Math.PI / 2;
        if (!holdState.adPts) {
            const testPt = (sign) => {
                for (const d of [28, 22]) {
                    const tx = Math.max(65, Math.min(MAP.width - 65, anchorPos.x + Math.cos(perp) * d * sign));
                    const ty = Math.max(65, Math.min(MAP.height - 65, anchorPos.y + Math.sin(perp) * d * sign));
                    if (!checkWallCollision(tx, ty, bot.radius + 6.0) &&
                        hasBodyClearance(anchorPos.x, anchorPos.y, tx, ty, bot.radius + 2.0) &&
                        !getMapLineOfSight(tx, ty, holdState.targetX, holdState.targetY)) {
                        return { x: tx, y: ty };
                    }
                }
                return null;
            };
            const pA = testPt(1);
            const pB = testPt(-1);
            holdState.adPts = (pA && pB) ? [pA, pB] : (pA ? [anchorPos, pA] : (pB ? [anchorPos, pB] : [anchorPos]));
            holdState.adIdx = 0;
        }
        const curPt = holdState.adPts[holdState.adIdx % holdState.adPts.length];
        if (holdState.adPts.length > 1 && Math.hypot(curPt.x - bot.x, curPt.y - bot.y) <= 14) {
            holdState.adIdx = (holdState.adIdx + 1) % holdState.adPts.length;
        }
        const activePt = holdState.adPts[holdState.adIdx % holdState.adPts.length];
        if (Math.hypot(activePt.x - bot.x, activePt.y - bot.y) > 10) {
            steerBotToDestination(bot, activePt.x, activePt.y, 165, dt, { stopRadius: 6, arriveRadius: 14, autoAim: false });
        } else {
            brakeBot(bot, dt);
        }
    };

    const seamApex = getCornerPeekPrefireTarget(bot, holdState.targetX, holdState.targetY, 0, 0);
    const baseReadyAng = seamApex
        ? Math.atan2(seamApex.y - bot.y, seamApex.x - bot.x)
        : holdState.throwAngle;

    // Cache cover target once per throw so cover choice never flip-flops across frames
    const exposedToTarget = getMapLineOfSight(bot.x, bot.y, holdState.targetX, holdState.targetY);
    if (exposedToTarget) {
        if (!holdState.coverTarget) {
            holdState.coverTarget = findTacticalCover(bot, holdState.targetX, holdState.targetY);
        }
        const coverPt = holdState.coverTarget;
        if (Math.hypot(coverPt.x - bot.x, coverPt.y - bot.y) > 16 && !checkWallCollision(coverPt.x, coverPt.y, bot.radius)) {
            steerBotToDestination(bot, coverPt.x, coverPt.y, 195, dt, { stopRadius: 10, autoAim: false });
        } else {
            if (!holdState.coverAnchor) holdState.coverAnchor = { x: coverPt.x, y: coverPt.y };
            performSafePostThrowWASD(holdState.coverAnchor, baseReadyAng);
        }
    } else {
        if (!holdState.coverAnchor) holdState.coverAnchor = { x: bot.x, y: bot.y };
        performSafePostThrowWASD(holdState.coverAnchor, baseReadyAng);
    }

    // Turn away if our own flashbang is about to pop in LOS; otherwise scan subtly around the ready seam
    if (holdState.slotNum === 7 && ownGrenadeInFlight && ownGrenadeInFlight.fuse <= 0.42 &&
        getMapLineOfSight(bot.x, bot.y, ownGrenadeInFlight.x, ownGrenadeInFlight.y)) {
        const awayFromFlash = normalizeAngle(Math.atan2(ownGrenadeInFlight.y - bot.y, ownGrenadeInFlight.x - bot.x) + Math.PI);
        bot.angle = rotateTowardsDamped(bot.angle, awayFromFlash, 15.0, dt);
    } else {
        const subtleScan = Math.sin(world.gameTime * 4.2 + (bot.id || 0) * 1.3) * (10 * Math.PI / 180);
        const readyAimAng = normalizeAngle(baseReadyAng + subtleScan);
        bot.angle = rotateTowardsDamped(bot.angle, readyAimAng, 10.5, dt);
    }

    return true;
}

export function processPendingUtilityThrow(bot, dt, abortForCloseCombat = false) {
    const pending = bot?.pendingUtilityThrow;
    if (!pending) {
        return processPostUtilityPopWait(bot, dt, abortForCloseCombat);
    }
    const wepAvailable = !pending.wepFlag || Boolean(bot[pending.wepFlag]);
    const wasJustHit = bot.lastHitBy && !bot.lastHitBy.isDead && (world.gameTime - bot.lastHitTime < 0.45);
    const closeFlankAudio = hasUrgentCloseAudioThreat(bot, 300, 0.85);
    const isBlinded = (bot.blindTimer || 0) > 0.65;

    if (bot.isDead || abortForCloseCombat || wasJustHit || closeFlankAudio || isBlinded || bot.isDefusing ||
        bot.executePhase === "PLANT_LOCK" || !wepAvailable || world.gameTime >= pending.expiresAt) {
        if (abortForCloseCombat || wasJustHit || closeFlankAudio) {
            bot.lastUtilityThrowTime = Math.max(bot.lastUtilityThrowTime || -99, world.gameTime - 0.85);
        }
        bot.pendingUtilityThrow = null;
        bot._pendingCounterplayMeta = null;
        bot._pendingLineupId = null;
        bot.utilityLookLockTimer = 0;
        if ([4, 5, 7, 8].includes(bot.activeSlot)) {
            bot.selectSlot(bot.primaryKey ? 1 : (bot.secondaryKey ? 2 : 3));
        }
        return false;
    }

    brakeBot(bot, dt);
    bot.angle = rotateTowardsDamped(bot.angle, pending.throwAngle, 12.5, dt, 9.5);
    bot.utilityLookAngle = pending.throwAngle;
    bot.utilityLookLockTimer = 0.25;

    const remainingDiff = Math.abs(normalizeAngle(pending.throwAngle - bot.angle));
    if ((bot.equipTimer || 0) <= 0 && remainingDiff <= 0.14) {
        bot.pendingUtilityThrow = null;

        // Re-verify from the bot's exact release position using the true expected landing point (not the 300px aim vector)
        const slotToWep = { 4: "HEGRENADE", 5: "SMOKE", 7: "FLASH", 8: "MOLOTOV" };
        const wepKey = slotToWep[pending.slotNum];
        const liveSpot = wepKey
            ? predictUtilityLandingSpot(bot, wepKey, pending.targetX, pending.targetY, pending.isExtended)
            : null;
        const verifyPt = pending.expectedLanding || liveSpot;
        const stillClear = !wepKey || (
            liveSpot &&
            verifyPt &&
            !checkWallCollision(liveSpot.x, liveSpot.y, 10) &&
            getMapLineOfSight(liveSpot.x, liveSpot.y, verifyPt.x, verifyPt.y) &&
            Math.hypot(liveSpot.x - verifyPt.x, liveSpot.y - verifyPt.y) <= 145
        );

        if (stillClear) {
            releaseBotGrenade(bot, pending.slotNum, pending.targetX, pending.targetY, pending.isExtended, pending.throwAngle, liveSpot || pending.expectedLanding);
        } else {
            bot.utilityLookLockTimer = 0;
            bot.selectSlot(bot.primaryKey ? 1 : (bot.secondaryKey ? 2 : 3));
            return false;
        }
    }
    return true;
}

function tryPlannedThrow(bot, wepKey, slotNum, targetX, targetY, maxError, claimRadius, claimDuration, actualThreatPos = null, bypassClaimCap = false) {
    const demand = evaluateUtilitySaturationDemand(bot.team, targetX, targetY, wepKey);
    if (!bypassClaimCap && isUtilityTargetClaimed(bot.team, targetX, targetY, wepKey, claimRadius, demand.maxAllowed)) return false;

    // Anti-synergy guards: never extinguish friendly fire with smoke; allow multi-molotov choke blanketing on dangerous areas
    if (wepKey === "SMOKE") {
        const extinguishesFriendlyFire = world.firePatches.some(f =>
            f.life > 1.2 &&
            ((f.owner && f.owner.team === bot.team) || f.team === bot.team) &&
            Math.hypot(f.x - targetX, f.y - targetY) < (f.radius + 95)
        );
        if (extinguishesFriendlyFire) return false;
        if (bypassClaimCap) {
            const dupSmokeSamePixel = world.smokeClouds.some(c =>
                c.life > 2.0 && calculateCircleOverlapRatio(targetX, targetY, 210, c.x, c.y, c.radius) > 0.76
            ) || world.grenades.some(g =>
                g.type === "SMOKE" && Math.hypot(g.x - targetX, g.y - targetY) < 75
            );
            if (dupSmokeSamePixel) return false;
        }
    } else if (wepKey === "MOLOTOV") {
        // High-danger / retake spots allow burning adjacent pockets/escape lanes (only reject identical-pixel overlap)
        const minFireSpacing = (bypassClaimCap || demand.maxAllowed >= 2) ? 48 : 125;
        const alreadyBurning = world.firePatches.some(f =>
            f.life > 2.0 && Math.hypot(f.x - targetX, f.y - targetY) < minFireSpacing
        );
        if (alreadyBurning) return false;
    }
    const plan = solveBotUtilityThrow(bot, wepKey, targetX, targetY, maxError, actualThreatPos);
    if (!plan) return false;

    // Double-check actual predicted landing spot against friendly-fire smoke anti-synergy
    if (wepKey === "SMOKE") {
        const hitsFriendlyMolotov = world.firePatches.some(f =>
            f.life > 1.2 &&
            ((f.owner && f.owner.team === bot.team) || f.team === bot.team) &&
            Math.hypot(f.x - plan.landingSpot.x, f.y - plan.landingSpot.y) < (f.radius + 85)
        );
        if (hitsFriendlyMolotov) return false;
    }

    claimUtilityTarget(bot.team, targetX, targetY, wepKey, claimDuration);
    executeBotGrenadeThrow(bot, slotNum, plan.aimX, plan.aimY, plan.isExtended, plan.landingSpot);
    return true;
}

function hasCurrentRoundEvidenceAtSpot(bot, x, y, radius = 340) {
    const teammates = bot.team === "CT" ? world.livingCT : world.livingT;
    for (let i = 0; i < teammates.length; i++) {
        const s = teammates[i]?.lastHeardSound;
        if (s && (world.gameTime - s.time < 4.5) && Math.hypot(s.x - x, s.y - y) <= radius) {
            return true;
        }
    }

    if (world.squadHelpSignals.some(sig =>
        sig.team === bot.team &&
        (world.gameTime - sig.time < 5.0) &&
        (!sig.targetEnemy || !sig.targetEnemy.isDead) &&
        Math.hypot(sig.enemyPos.x - x, sig.enemyPos.y - y) <= radius
    )) {
        return true;
    }

    const intelMap = bot.team === "CT" ? world.sharedEnemyIntelCT : world.sharedEnemyIntelT;
    for (const id in intelMap) {
        const intel = intelMap[id];
        if (intel && intel.enemy && !intel.enemy.isDead && !intel.isSpotCleared &&
            (world.gameTime - intel.time < 5.0) &&
            Math.hypot(intel.x - x, intel.y - y) <= radius) {
            return true;
        }
    }

    return false;
}

// Throws utility from cover to affect/screen a suspected killer area instead of dry-peeking for exact-pixel aim
export const UTILITY_PURPOSE_POOLS = {
    BLOCK_VISION: ["SMOKE", "FLASH"],
    ZONE_OUT: ["MOLOTOV", "HEGRENADE"]
};

function ensureUtilityPurposeMemory() {
    const curHalf = (matchState.roundNumber || 1) >= 16 ? 2 : 1;
    if (!world.utilityPurposeStats ||
        world.utilityPurposeStats.seed !== world.matchSeed ||
        world.utilityPurposeStats.half !== curHalf) {
        const makeTeam = () => ({
            BLOCK_VISION: { SMOKE: 0.55, FLASH: 0.50 },
            ZONE_OUT: { MOLOTOV: 0.55, HEGRENADE: 0.50 }
        });
        world.utilityPurposeStats = {
            seed: world.matchSeed,
            half: curHalf,
            CT: makeTeam(),
            T: makeTeam(),
            pending: []
        };
    }
    return world.utilityPurposeStats;
}

// Evaluates pending BLOCK_VISION / ZONE_OUT throws after 3.5s so each team learns which grenade performs each purpose best
export function updateUtilityPurposeLearning() {
    if (world.gameMode === "PRACTICE" || matchState.roundPhase !== "COMBAT") return;
    const mem = ensureUtilityPurposeMemory();
    if (!mem.pending || mem.pending.length === 0) return;

    const remaining = [];
    for (let i = 0; i < mem.pending.length; i++) {
        const ev = mem.pending[i];
        const age = world.gameTime - ev.thrownAt;
        const enemies = ev.team === "CT" ? (world.livingT || []) : (world.livingCT || []);
        const allEnemies = [world.player, ...(world.bots || [])].filter(e => e && e.team !== ev.team);
        const thrower = ev.bot;

        // Track enemy damage / death / displacement near the landing spot
        if (ev.purpose === "ZONE_OUT") {
            const hitOrKilled = allEnemies.some(e =>
                Math.hypot(e.x - ev.landX, e.y - ev.landY) <= 210 && (
                    (e.isDead && (world.gameTime - (e.deathTime || world.gameTime)) <= 3.6) ||
                    (e.lastHitBy === thrower && (e.lastHitTime || -99) >= ev.thrownAt)
                )
            );
            if (hitOrKilled) ev.hitDetected = true;
        } else if (ev.purpose === "BLOCK_VISION") {
            const blindedEnemy = enemies.some(e =>
                (e.blindTimer || 0) > 0.35 && Math.hypot(e.x - ev.landX, e.y - ev.landY) <= 420
            );
            if (blindedEnemy) ev.blindDetected = true;
        }

        const throwerDiedEarly = Boolean(thrower?.isDead && age <= 2.6);
        if (age < 3.4 && !throwerDiedEarly && !ev.hitDetected) {
            remaining.push(ev);
            continue;
        }

        let outcome = 0.50;
        if (ev.purpose === "ZONE_OUT") {
            const enemyStillHoldingSpot = enemies.some(e =>
                Math.hypot(e.x - ev.landX, e.y - ev.landY) <= 135
            );
            if (ev.hitDetected) outcome = 0.92;
            else if (throwerDiedEarly) outcome = 0.15;
            else if (enemyStillHoldingSpot) outcome = 0.25;
            else outcome = ev.wepKey === "MOLOTOV" ? 0.76 : 0.66; // Spot zoned & kept clear
        } else {
            const tookDmgFromThreat = Boolean(
                thrower && (thrower.health || 100) < (ev.hpAtThrow - 18)
            );
            if (throwerDiedEarly) outcome = 0.15;
            else if (ev.blindDetected) outcome = 0.90;
            else if (tookDmgFromThreat) outcome = 0.28;
            else outcome = 0.78; // Crossed / screened safely without taking fire
        }

        const bucket = mem[ev.team]?.[ev.purpose];
        if (bucket && bucket[ev.wepKey] !== undefined) {
            bucket[ev.wepKey] = Math.max(0.15, Math.min(0.95, bucket[ev.wepKey] * 0.75 + outcome * 0.25));
        }
    }
    mem.pending = remaining;
}

// Ranks ONLY the grenades allowed for a given purpose using mutation genes + in-match learned effectiveness
function getRankedUtilitiesForPurpose(bot, purpose, distToSpot) {
    const allowed = UTILITY_PURPOSE_POOLS[purpose];
    if (!allowed) return [];

    const mem = ensureUtilityPurposeMemory();
    const utilCfg = getEffectiveUtilityConfig(bot) || {};
    const evoPurposeScores = utilCfg.purposeScores?.[purpose] || null;
    const matchScores = mem[bot.team]?.[purpose] || {};

    const carries = {
        SMOKE: Boolean(bot.hasSmoke),
        FLASH: Boolean(bot.hasFlash),
        MOLOTOV: Boolean(bot.hasMolotov),
        HEGRENADE: Boolean(bot.hasHE)
    };

    const ranked = [];
    for (let i = 0; i < allowed.length; i++) {
        const wepKey = allowed[i];
        if (!carries[wepKey]) continue;

        const evoScore = evoPurposeScores?.[wepKey] ?? 0.52;
        const matchScore = matchScores[wepKey] ?? 0.52;
        let score = evoScore * 0.55 + matchScore * 0.45 + (rnd() - 0.5) * 0.12;

        // Light physical context tie-breaker (does not override strong learned preference)
        if (purpose === "BLOCK_VISION" && wepKey === "SMOKE" && distToSpot > 520) score += 0.08;
        if (purpose === "ZONE_OUT" && wepKey === "HEGRENADE" && distToSpot > 560) score += 0.06;

        ranked.push({ wepKey, score });
    }

    ranked.sort((a, b) => b.score - a.score);
    return ranked.map(r => r.wepKey);
}

// Purpose-driven utility executor: strictly uses ONLY grenades matching the bot's intent (never mixes purposes)
export function tryUtilityForPurpose(bot, spot, purpose, preferKey = null) {
    if (!bot || bot.isDead || !spot || bot.pendingUtilityThrow || bot.postThrowHoldState) return false;
    if (!UTILITY_PURPOSE_POOLS[purpose]) return false;

    const distToSpot = Math.hypot(spot.x - bot.x, spot.y - bot.y);
    if (distToSpot < 155 || distToSpot > 840) return false;

    const rankedKeys = getRankedUtilitiesForPurpose(bot, purpose, distToSpot);
    if (rankedKeys.length === 0) return false;
    if (preferKey && rankedKeys.includes(preferKey)) {
        const idx = rankedKeys.indexOf(preferKey);
        if (idx > 0) {
            rankedKeys.splice(idx, 1);
            rankedKeys.unshift(preferKey);
        }
    }

    // Only duck behind cover first if actively taking fire; otherwise execute the purpose throw cleanly
    const underActiveFire = Boolean(bot.lastHitBy && !bot.lastHitBy.isDead && (world.gameTime - (bot.lastHitTime || -99)) < 1.5);
    const sixthSenseLive = (apocalypseState.sixthSenseUntilByTeam?.[bot.team] || 0) > world.gameTime;
    const exposedToThreat = underActiveFire &&
        (sixthSenseLive || (!isInsideSmoke(bot.x, bot.y, 12) && !isInsideSmoke(spot.x, spot.y, 12))) &&
        getMapLineOfSight(bot.x, bot.y, spot.x, spot.y);
    if (exposedToThreat && world.gameTime >= (bot.utilityCoverCooldownUntil || 0)) {
        const coverPt = findTacticalCover(bot, spot.x, spot.y);
        if (Math.hypot(coverPt.x - bot.x, coverPt.y - bot.y) > 16 &&
            !checkWallCollision(coverPt.x, coverPt.y, bot.radius) &&
            !getMapLineOfSight(coverPt.x, coverPt.y, spot.x, spot.y)) {
            bot.utilityCoverCooldownUntil = world.gameTime + 2.4;
            bot.utilityCoverRetreat = {
                x: coverPt.x,
                y: coverPt.y,
                threatX: spot.x,
                threatY: spot.y,
                expiresAt: world.gameTime + 1.1
            };
            return false;
        }
    }

    const teammates = bot.team === "CT" ? world.livingCT : world.livingT;
    const teamNearSpot = teammates.some(t => t && !t.isDead && Math.hypot(t.x - spot.x, t.y - spot.y) < 160);
    const cornerToss = getCornerTossTarget(bot, spot.x, spot.y);
    const toBotAng = Math.atan2(bot.y - spot.y, bot.x - spot.x);

    const perpAng = toBotAng + Math.PI * 0.5;
    const spotDemand = evaluateUtilitySaturationDemand(bot.team, spot.x, spot.y, null);

    const trySmoke = () => {
        const smokePoints = [];
        for (const ratio of [0.45, 0.58, 0.32]) {
            const sx = spot.x + (bot.x - spot.x) * ratio;
            const sy = spot.y + (bot.y - spot.y) * ratio;
            if (!checkWallCollision(sx, sy, 14) && getMapLineOfSight(sx, sy, spot.x, spot.y)) {
                smokePoints.push({ x: sx, y: sy });
            }
        }
        // On high-danger / wide chokes, allow lateral smoke-wall extensions so 2+ smokes seal the entire lane
        if (spotDemand.maxAllowed >= 2) {
            const midX = spot.x + (bot.x - spot.x) * 0.45;
            const midY = spot.y + (bot.y - spot.y) * 0.45;
            for (const side of [1, -1]) {
                const wx = midX + Math.cos(perpAng) * 115 * side;
                const wy = midY + Math.sin(perpAng) * 115 * side;
                if (!checkWallCollision(wx, wy, 14) && getMapLineOfSight(wx, wy, spot.x, spot.y)) {
                    smokePoints.push({ x: wx, y: wy });
                }
            }
        }
        if (cornerToss) smokePoints.push(cornerToss);
        smokePoints.push({ x: spot.x, y: spot.y });
        for (let i = 0; i < smokePoints.length; i++) {
            if (tryPlannedThrow(bot, "SMOKE", 5, smokePoints[i].x, smokePoints[i].y, 135, 200, 5.0)) return true;
        }
        return false;
    };

    const tryFlash = () => {
        const flashPoints = [];
        if (cornerToss) flashPoints.push(cornerToss);
        for (const offsetDist of [145, 210]) {
            const fx = spot.x + Math.cos(toBotAng) * offsetDist;
            const fy = spot.y + Math.sin(toBotAng) * offsetDist;
            if (!checkWallCollision(fx, fy, 12) && getMapLineOfSight(fx, fy, spot.x, spot.y)) {
                flashPoints.push({ x: fx, y: fy });
            }
        }
        flashPoints.push({ x: spot.x, y: spot.y });
        for (let i = 0; i < flashPoints.length; i++) {
            if (tryPlannedThrow(bot, "FLASH", 7, flashPoints[i].x, flashPoints[i].y, 135, 240, 2.2)) return true;
        }
        return false;
    };

    const tryZoneSplash = (wepKey, slotNum, claimDur) => {
        if (teamNearSpot) return false;
        const splashPoints = [{ x: spot.x, y: spot.y }];
        if (cornerToss && Math.hypot(cornerToss.x - spot.x, cornerToss.y - spot.y) <= 135) {
            splashPoints.push(cornerToss);
        }
        if (spotDemand.maxAllowed >= 2) {
            for (const side of [1, -1]) {
                const lx = spot.x + Math.cos(perpAng) * 85 * side;
                const ly = spot.y + Math.sin(perpAng) * 85 * side;
                if (!checkWallCollision(lx, ly, 12) && getMapLineOfSight(lx, ly, spot.x, spot.y)) {
                    splashPoints.push({ x: lx, y: ly });
                }
            }
        }
        for (const offDist of [55, 95]) {
            const offPt = { x: spot.x + Math.cos(toBotAng) * offDist, y: spot.y + Math.sin(toBotAng) * offDist };
            if (!checkWallCollision(offPt.x, offPt.y, 12) && getMapLineOfSight(offPt.x, offPt.y, spot.x, spot.y)) {
                splashPoints.push(offPt);
            }
        }
        for (let i = 0; i < splashPoints.length; i++) {
            if (tryPlannedThrow(bot, wepKey, slotNum, splashPoints[i].x, splashPoints[i].y, 135, 155, claimDur, { x: spot.x, y: spot.y })) {
                return true;
            }
        }
        return false;
    };

    for (let i = 0; i < rankedKeys.length; i++) {
        const wepKey = rankedKeys[i];
        const cpMode = purpose === "BLOCK_VISION"
            ? "SMOKE_SCREEN"
            : (wepKey === "MOLOTOV" ? "MOLOTOV_ZONE" : "UTIL_FLUSH");
        bot._pendingUtilIntent = purpose;
        bot._pendingCounterplayMeta = { x: spot.x, y: spot.y, mode: cpMode };

        let threw = false;
        if (wepKey === "SMOKE") threw = trySmoke();
        else if (wepKey === "FLASH") threw = tryFlash();
        else if (wepKey === "MOLOTOV") threw = tryZoneSplash("MOLOTOV", 8, 3.8);
        else if (wepKey === "HEGRENADE") threw = tryZoneSplash("HEGRENADE", 4, 2.5);

        if (threw) return true;
        bot._pendingUtilIntent = null;
        bot._pendingCounterplayMeta = null;
    }

    return false;
}

// Backward-compatible wrapper: maps true -> BLOCK_VISION (Smoke/Flash only), false -> ZONE_OUT (Molotov/HE only)
export function tryAreaEffectUtilityOnSpot(bot, spot, purposeOrScreen = "ZONE_OUT") {
    const purpose = (purposeOrScreen === "BLOCK_VISION" || purposeOrScreen === true)
        ? "BLOCK_VISION"
        : "ZONE_OUT";
    return tryUtilityForPurpose(bot, spot, purpose);
}

function tryFlushSuspiciousSpot(bot) {
    if (!bot || bot.isDead) return false;
    if (bot.tacticalOrder?.role === "DEAD_AREA_UTILITY") return false;
    if (!bot.hasSmoke && !bot.hasHE && !bot.hasFlash && !bot.hasMolotov) return false;

    const bbThreat = getTacticalBlackboardThreat(bot);
    const legacySpot = getRelevantSuspiciousSpot(bot);
    let spot = (bbThreat && bbThreat.tier >= 2) ? bbThreat : (legacySpot || bbThreat);

    // Proactively flush any live known enemy location spotted by teammates within throw range
    if (!spot && bot.executePhase !== "PLANT_LOCK") {
        const intelMap = bot.team === "CT" ? world.sharedEnemyIntelCT : world.sharedEnemyIntelT;
        let closestIntel = null;
        let bestIntelDist = 760;
        for (const id in (intelMap || {})) {
            const intel = intelMap[id];
            if (!intel || !intel.enemy || intel.enemy.isDead || intel.isSpotCleared) continue;
            if ((world.gameTime - intel.time) > 4.5) continue;
            const ix = intel.x !== undefined ? intel.x : intel.enemy.x;
            const iy = intel.y !== undefined ? intel.y : intel.enemy.y;
            const d = Math.hypot(ix - bot.x, iy - bot.y);
            if (d >= 170 && d < bestIntelDist) {
                bestIntelDist = d;
                closestIntel = { x: ix, y: iy, tier: 3, isConfirmed: true, source: "KNOWN_INTEL", weaponCategory: intel.enemy.primaryKey === "AWP" ? "sniper" : "rifle" };
            }
        }
        if (closestIntel) spot = closestIntel;
    }

    // Fallback for both sides: flush a fresh teammate death corner right after Kill #1 (bank-flash, Molotov, or HE)
    if (!spot && bot.executePhase !== "PLANT_LOCK") {
        const recentDeath = (world.tacticalIntel?.deathZones?.[bot.team] || []).find(dz =>
            !dz.cleared && world.gameTime < dz.expiresAt &&
            !isSectorRecentlyCleared(bot.team, dz.x, dz.y, 135) &&
            Math.hypot(dz.x - bot.x, dz.y - bot.y) >= 160 &&
            Math.hypot(dz.x - bot.x, dz.y - bot.y) <= 680
        );
        if (recentDeath) {
            spot = { x: recentDeath.x, y: recentDeath.y, tier: 2, isConfirmed: true, source: "DEATH_SPOT", weaponCategory: "rifle" };
        }
    }

    // DOOM+ cross-game danger fallback: proactively flush remembered killer spots from prior matches (until vision-cleared)
    if (!spot && bot.executePhase !== "PLANT_LOCK") {
        const phase = c4State.isPlanted ? "POST_PLANT" : "PRE_PLANT";
        const savedDanger = getPersistentDangerSpotsForBot(bot, phase, 760)
            .find(s =>
                !isSectorRecentlyCleared(bot.team, s.x, s.y, 135) &&
                Math.hypot(s.x - bot.x, s.y - bot.y) >= 175 &&
                Math.hypot(s.x - bot.x, s.y - bot.y) <= 760
            );
        if (savedDanger) {
            spot = {
                x: savedDanger.x,
                y: savedDanger.y,
                tier: (savedDanger.count || 2) >= 3 ? 3 : 2,
                kills: savedDanger.count || 2,
                isConfirmed: false,
                source: "CROSS_GAME_DANGER",
                weaponCategory: "rifle"
            };
        }
    }

    if (!spot) return false;
    if (bot.team === "T" && !c4State.isPlanted && !spot.isConfirmed) {
        const elSec = Math.max(0, 115 - (matchState.roundTimer || 0));
        const minCTReachSec = spot.x < 1050 ? 6.8 : (spot.x < 1380 ? 4.8 : 3.5);
        if (elSec < minCTReachSec) return false;
    }
    if (!spot.isConfirmed && isSectorRecentlyCleared(bot.team, spot.x, spot.y, 130)) return false;

    // Flush current-round threats, recent-round killer spots (including Kill #1), OR repeat danger zones proactively
    const recentKillSpot = (spot.kills || 0) >= 1 && (spot.lastKillRound || -99) >= (matchState.roundNumber - 2);
    const isProvenDangerZone = (spot.kills || 0) >= 2 || (spot.tier || 0) >= 2 || recentKillSpot;
    const isCurrentRoundThreat = spot.isConfirmed ||
        isProvenDangerZone ||
        spot.source === "BALLISTIC_TRACE" ||
        spot.lastKillRound === matchState.roundNumber;
    if (!isCurrentRoundThreat && !hasCurrentRoundEvidenceAtSpot(bot, spot.x, spot.y, 340)) {
        return false;
    }

    const roundElapsed = getRoundElapsed();
    const minSpotTime = bot.team === "T" ? 3.0 : 5.5;
    if (!c4State.isPlanted && roundElapsed < minSpotTime) return false;
    const earliestReach = getEarliestEnemyArrivalTime(bot.team, spot.x, spot.y);
    if (!c4State.isPlanted && (roundElapsed + 1.45) < earliestReach) return false;

    const teammates = bot.team === "CT" ? world.livingCT : world.livingT;
    const enemies = bot.team === "CT" ? world.livingT : world.livingCT;

    // Only clear a remembered spot via LOS after enemies can physically be there and from within close-mid vision (<= 440px)
    const canVerifyEmptyNow = c4State.isPlanted || roundElapsed >= (earliestReach + 0.8);
    const knownEmptyByLOS = canVerifyEmptyNow && teammates.some(m =>
        m && !m.isDead &&
        Math.hypot(m.x - spot.x, m.y - spot.y) <= 440 &&
        isPointVisibleToBot(m, spot.x, spot.y) &&
        !enemies.some(e => !e.isDead && Math.hypot(e.x - spot.x, e.y - spot.y) < 150)
    );
    if (knownEmptyByLOS) {
        markSpotTemporarilyCleared(spot);
        (world.tacticalIntel?.killerHotzones?.[bot.team] || []).forEach(hz => {
            if (Math.hypot(hz.x - spot.x, hz.y - spot.y) <= 120) markSpotTemporarilyCleared(hz);
        });
        (world.teamSuspicionMemory?.[bot.team] || []).forEach(sp => {
            if (Math.hypot(sp.x - spot.x, sp.y - spot.y) <= 120) markSpotTemporarilyCleared(sp);
        });
        recordClearedSector(bot.team, spot.x, spot.y, spot.source === "CROSS_GAME_DANGER" ? 15.0 : 8.0);
        return false;
    }

    const distToSpot = Math.hypot(spot.x - bot.x, spot.y - bot.y);
    if (distToSpot < 165 || distToSpot > 780) return false;

    const hasDirectSight = hasClearThrowTrajectory(bot.x, bot.y, spot.x, spot.y);
    if (hasUsableAWP(bot) && hasDirectSight) return false;

    // Unified DOOM counterplay: prioritize MOLOTOV_ZONE / HE, then fall back to FLASH / SMOKE so Flash-carrying bots never dry-peek
    const cp = getEvoSpotCounterplay(bot, spot.x, spot.y);
    const mollyModeStats = cp?.modes?.MOLOTOV_ZONE;
    const mollyNotDisproven = !mollyModeStats || (mollyModeStats.trials || 0) < 2 || (mollyModeStats.fitness ?? 0.56) >= 0.40;
    const preferMolotovZone = Boolean(
        bot.hasMolotov &&
        (cp?.mode === 'MOLOTOV_ZONE' || ((isProvenDangerZone || spot.source === "CROSS_GAME_DANGER") && mollyNotDisproven))
    );
    const wantBlockVision = !preferMolotovZone && (cp?.mode === 'SMOKE_SCREEN' || (!bot.hasMolotov && !bot.hasHE));
    const purpose = wantBlockVision ? "BLOCK_VISION" : "ZONE_OUT";
    const chosenMode = wantBlockVision ? "SMOKE_SCREEN" : (preferMolotovZone ? "MOLOTOV_ZONE" : "UTIL_FLUSH");
    onEvoSpotCounterplayStart(bot, spot.x, spot.y, chosenMode, { x: bot.x, y: bot.y });

    if (!preferMolotovZone && cp && cp.isLearned && (cp.mode === 'PREAIM_OFFANGLE' || cp.mode === 'PRESHOOT_SWING') && cp.fitness >= 0.64) {
        return false;
    }
    if (tryUtilityForPurpose(bot, spot, purpose, preferMolotovZone ? "MOLOTOV" : null)) {
        return true;
    }
    // Cross-purpose fallback: if bot has no Molotov/HE (or couldn't land one), flash or smoke the killer spot instead of dry-peeking
    const fallbackPurpose = purpose === "ZONE_OUT" ? "BLOCK_VISION" : "ZONE_OUT";
    return tryUtilityForPurpose(bot, spot, fallbackPurpose);
}

// Estimates the earliest round timestamp (in seconds) an enemy could physically reach (targetX, targetY) from their spawn
export function getEarliestEnemyArrivalTime(observerTeam, targetX, targetY) {
    const maxSprintSpeed = 205;

    if (observerTeam === "CT") {
        // Enemy is T (real spawns x=130..260, y=1480..1720)
        if (targetX >= 1840 && targetY <= 460) return 11.0; // Bombsite A
        if (targetX >= 2110 && targetY >= 1450) return 10.5; // Bombsite B
        if (targetX >= 1640 && targetY >= 1430) return 8.8;  // B Maze exits
        if (targetX >= 2180 && targetY >= 1260 && targetY <= 1460) return 9.6; // B Doors
        if (targetX >= 1650 && targetY >= 420 && targetY <= 720) return 8.5;   // Catwalk / A Short
        if (targetX >= 1350 && targetY <= 360) return 9.0;   // Mid-to-deep A Long
        if (targetX >= 850 && targetY <= 410) return 7.2;    // A Long Corner
        if (targetX >= 1200 && targetX <= 1550 && targetY >= 850 && targetY <= 1300) return 5.2; // Mid Doors

        const dFromTSpawn = Math.hypot(targetX - 260, targetY - 1480);
        return Math.max(4.0, dFromTSpawn / maxSprintSpeed);
    }

    // Enemy is CT (real spawns x=2310..2415, y=885..1035)
    if (targetX <= 1150 && targetY <= 360) return 9.2; // A Long Corner
    if (targetX <= 1450 && targetY <= 360) return 7.2; // Mid A Long
    if (targetX <= 1450 && targetY >= 1430) return 7.5; // Deep B Tunnels / West Maze
    if (targetX >= 1200 && targetX <= 1420 && targetY >= 900 && targetY <= 1250) return 4.8; // Mid Doors

    const dFromCTSpawn = Math.hypot(targetX - 2310, targetY - 960);
    return Math.max(2.5, dFromCTSpawn / maxSprintSpeed);
}

const CT_PROACTIVE_CHOKES = [
    {
        id: "A_LONG",
        sites: ["A", "MID"],
        x: 1030,
        y: 240,
        altX: 1280,
        altY: 220,
        defaultContact: 7.5,
        defaultActive: true,
        preferredOrder: ["SMOKE", "MOLOTOV", "HEGRENADE"],
        zone: { minX: 780, maxX: 1650, minY: 60, maxY: 410 }
    },
    {
        id: "A_SHORT",
        sites: ["A", "MID"],
        x: 1740,
        y: 542,
        altX: 1960,
        altY: 542,
        defaultContact: 9.5,
        defaultActive: false,
        preferredOrder: ["MOLOTOV", "SMOKE", "HEGRENADE"],
        zone: { minX: 1320, maxX: 2120, minY: 411, maxY: 820 }
    },
    {
        id: "MID_DOORS",
        sites: ["MID", "A", "B"],
        x: 1290,
        y: 1080,
        altX: 1420,
        altY: 1080,
        defaultContact: 6.5,
        defaultActive: true,
        preferredOrder: ["SMOKE", "MOLOTOV", "HEGRENADE"],
        zone: { minX: 1120, maxX: 1780, minY: 821, maxY: 1425 }
    },
    {
        id: "B_MAZE_TOP",
        sites: ["B"],
        x: 2040,
        y: 1561,
        altX: 1940,
        altY: 1561,
        defaultContact: 9.0,
        defaultActive: false,
        preferredOrder: ["MOLOTOV", "SMOKE", "HEGRENADE"],
        zone: { minX: 1640, maxX: 2210, minY: 1430, maxY: 1635 }
    },
    {
        id: "B_MAZE_MID",
        sites: ["B"],
        x: 2050,
        y: 1712,
        altX: 1940,
        altY: 1712,
        defaultContact: 9.0,
        defaultActive: false,
        preferredOrder: ["MOLOTOV", "SMOKE", "HEGRENADE"],
        zone: { minX: 1640, maxX: 2210, minY: 1636, maxY: 1795 }
    },
    {
        id: "B_MAZE_BOT",
        sites: ["B"],
        x: 2050,
        y: 1877,
        altX: 1940,
        altY: 1877,
        defaultContact: 9.5,
        defaultActive: false,
        preferredOrder: ["MOLOTOV", "SMOKE", "HEGRENADE"],
        zone: { minX: 1640, maxX: 2210, minY: 1796, maxY: 1960 }
    },
    {
        id: "B_DOORS",
        sites: ["B", "MID"],
        x: 2310,
        y: 1435,
        altX: 2310,
        altY: 1360,
        defaultContact: 11.5,
        defaultActive: false,
        preferredOrder: ["SMOKE", "MOLOTOV", "HEGRENADE"],
        zone: { minX: 2180, maxX: 2480, minY: 1260, maxY: 1520 }
    }
];

function ensureCTChokeMemory() {
    const curHalf = (matchState.roundNumber || 1) >= 16 ? 2 : 1;
    if (!world.ctChokeMemory ||
        world.ctChokeMemorySeed !== world.matchSeed ||
        world.ctChokeMemoryHalf !== curHalf) {
        world.ctChokeMemorySeed = world.matchSeed;
        world.ctChokeMemoryHalf = curHalf;
        world.ctChokeMemoryRound = matchState.roundNumber;
        world.ctChokeMemory = {};
        const savedChokes = getPersistentCTChokeMemory() || {};
        for (let i = 0; i < CT_PROACTIVE_CHOKES.length; i++) {
            const c = CT_PROACTIVE_CHOKES[i];
            const prev = savedChokes[c.id];
            world.ctChokeMemory[c.id] = {
                rushCount: prev ? Number(Math.min(3.0, (prev.rushCount || 0) * 0.65).toFixed(2)) : 0,
                avgContactTime: prev && Number.isFinite(prev.avgContactTime) ? prev.avgContactTime : c.defaultContact,
                lastDeathRound: -1,
                lastProactiveRound: -1
            };
        }
    }

    // Gently decay unused rush memory when Ts stop hitting a proactively denied choke
    if (world.ctChokeMemoryRound !== matchState.roundNumber) {
        const prevRound = world.ctChokeMemoryRound;
        world.ctChokeMemoryRound = matchState.roundNumber;
        if (prevRound !== undefined) {
            for (const id in world.ctChokeMemory) {
                const mem = world.ctChokeMemory[id];
                if (mem.lastProactiveRound === prevRound && mem.lastDeathRound !== prevRound) {
                    mem.rushCount = Math.max(0, mem.rushCount - 0.35);
                }
            }
        }
    }
    return world.ctChokeMemory;
}

export function recordCTChokeExperience() {
    if (world.gameMode === "PRACTICE" || matchState.roundPhase !== "COMBAT" || c4State.isPlanted) return;
    const memory = ensureCTChokeMemory();
    const roundElapsed = 115 - matchState.roundTimer;
    if (roundElapsed > 38.0) return;

    const ctRoster = [world.player, ...(world.bots || [])].filter(e => e && e.team === "CT");
    for (let i = 0; i < ctRoster.length; i++) {
        const ct = ctRoster[i];
        if (!ct.isDead || ct.ctChokeLoggedRound === matchState.roundNumber) continue;
        ct.ctChokeLoggedRound = matchState.roundNumber;

        // Match either the fallen CT's position or their killer's position to the pushed choke
        const refX = (ct.lastDamageSourcePos && Math.hypot(ct.lastDamageSourcePos.x - ct.x, ct.lastDamageSourcePos.y - ct.y) < 420)
            ? ct.lastDamageSourcePos.x
            : ct.x;
        const refY = (ct.lastDamageSourcePos && Math.hypot(ct.lastDamageSourcePos.x - ct.x, ct.lastDamageSourcePos.y - ct.y) < 420)
            ? ct.lastDamageSourcePos.y
            : ct.y;

        const matchedChoke = CT_PROACTIVE_CHOKES.find(c =>
            refX >= c.zone.minX && refX <= c.zone.maxX &&
            refY >= c.zone.minY && refY <= c.zone.maxY
        ) || CT_PROACTIVE_CHOKES.find(c =>
            ct.x >= c.zone.minX && ct.x <= c.zone.maxX &&
            ct.y >= c.zone.minY && ct.y <= c.zone.maxY
        );

        if (!matchedChoke) continue;
        const mem = memory[matchedChoke.id];
        if (mem.lastDeathRound !== matchState.roundNumber) {
            const clampedContact = Math.max(4.0, Math.min(32.0, roundElapsed));
            mem.avgContactTime = mem.rushCount > 0
                ? (mem.avgContactTime * 0.55 + clampedContact * 0.45)
                : clampedContact;
            mem.rushCount = Math.min(4, mem.rushCount + 1);
            mem.lastDeathRound = matchState.roundNumber;
            savePersistentCTChokeMemory(matchedChoke.id, mem.rushCount, mem.avgContactTime);
        }
    }
}

function isChokeAlreadyDenied(choke) {
    const pts = [{ x: choke.x, y: choke.y }];
    if (choke.altX !== undefined) pts.push({ x: choke.altX, y: choke.altY });

    for (let p = 0; p < pts.length; p++) {
        const pt = pts[p];
        if (world.smokeClouds.some(c => c.life > 2.2 && Math.hypot(c.x - pt.x, c.y - pt.y) < 165)) {
            return true;
        }
        if (world.firePatches.some(f => f.life > 1.8 && Math.hypot(f.x - pt.x, f.y - pt.y) < 145)) {
            return true;
        }
        if (world.grenades.some(g =>
            (g.type === "SMOKE" || g.type === "MOLOTOV" || g.type === "HEGRENADE") &&
            Math.hypot(g.x - pt.x, g.y - pt.y) < 185
        )) {
            return true;
        }
        if ((world.teamUtilityReservations || []).some(r =>
            r.team === "CT" &&
            (r.type === "SMOKE" || r.type === "MOLOTOV" || r.type === "HEGRENADE") &&
            Math.hypot(r.x - pt.x, r.y - pt.y) < 195
        )) {
            return true;
        }
    }
    return false;
}

function tryCTChokeDenial(bot, roundElapsed) {
    if (bot.team !== "CT" || (!bot.hasSmoke && !bot.hasMolotov && !bot.hasFlash && !bot.hasHE)) return false;
    if (hasUsableAWP(bot)) return false;
    if (world.gameTime - (bot.lastProactiveChokeThrow || -99) < 2.2) return false;

    const memory = ensureCTChokeMemory();
    const mySite = bot.assignedCTStrat?.site || "MID";

    // Mid opening pop-flash if a teammate is peeking Mid Doors early and no smoke is up yet
    if (mySite === "MID" && roundElapsed >= 3.0 && roundElapsed <= 6.2 && bot.hasFlash && bot.x > 1340) {
        const midChoke = CT_PROACTIVE_CHOKES.find(c => c.id === "MID_DOORS");
        if (midChoke && !isChokeAlreadyDenied(midChoke) &&
            tryPlannedThrow(bot, "FLASH", 7, 1160, 1080, 130, 260, 2.0)) {
            bot.lastProactiveChokeThrow = world.gameTime;
            return true;
        }
    }

    const candidates = [];
    for (let i = 0; i < CT_PROACTIVE_CHOKES.length; i++) {
        const choke = CT_PROACTIVE_CHOKES[i];
        if (!choke.sites.includes(mySite)) continue;

        const mem = memory[choke.id];
        const hasRushHistory = mem.rushCount >= 1;
        const isMidResmoke = choke.id === "MID_DOORS" && roundElapsed >= 25.0 && roundElapsed <= 75.0;

        // Never throw earlier than (earliestEnemyArrival - 1.5s flight time) so utility never pops at an unreachable spot
        const ctTimingShift = getEffectiveCTUtilityShift(bot);
        const earliestThrowTime = Math.max(2.0, getEarliestEnemyArrivalTime("CT", choke.x, choke.y) - 1.5 + ctTimingShift);
        const windowStart = hasRushHistory
            ? Math.max(earliestThrowTime, mem.avgContactTime - 3.5)
            : earliestThrowTime;
        const windowEnd = hasRushHistory
            ? Math.max(windowStart + 4.5, mem.avgContactTime + 3.5)
            : (windowStart + 6.0);

        const inTimingWindow = (hasRushHistory || choke.defaultActive) &&
            roundElapsed >= windowStart && roundElapsed <= windowEnd;
        if (!inTimingWindow && !isMidResmoke) continue;

        const chokeDemand = evaluateUtilitySaturationDemand("CT", choke.x, choke.y, "MOLOTOV");
        const isHighDangerChoke = chokeDemand.maxAllowed >= 2 || (mem.rushCount || 0) >= 2;
        const perBotCd = chokeDemand.maxAllowed >= 3 ? 2.4 : (isHighDangerChoke ? 5.0 : 12.0);
        if (world.gameTime - (bot.lastProactiveChokeThrow || -99) < perBotCd) continue;

        // Only skip already-denied chokes when threat is low; high-danger rush chokes allow stacked/multi-bot denial
        if (!isHighDangerChoke && isChokeAlreadyDenied(choke)) continue;

        const dist = Math.hypot(choke.x - bot.x, choke.y - bot.y);
        if (dist < 155 || dist > 840) continue;

        // Skip if a CT already holds direct LOS over this choke after initial contact time and confirms it empty
        if (!hasRushHistory && choke.id !== "MID_DOORS" && roundElapsed >= 6.5) {
            const visiblyEmpty = world.livingCT.some(m =>
                m && !m.isDead &&
                Math.hypot(choke.x - m.x, choke.y - m.y) <= FIXED_VISION_RANGE &&
                getLineOfSight(m.x, m.y, choke.x, choke.y) &&
                !world.livingT.some(t => !t.isDead && Math.hypot(t.x - choke.x, t.y - choke.y) < 180)
            );
            if (visiblyEmpty) continue;
        }

        // Routine quiet chokes use 1 thrower; high-danger chokes let multiple CTs throw together
        if (!isHighDangerChoke) {
            const closerEligibleAlly = world.livingCT.some(m => {
                if (!m || m === bot || m.isDead || !m.isBot || hasUsableAWP(m)) return false;
                if (!m.hasSmoke && !m.hasMolotov && !m.hasHE) return false;
                if (world.gameTime - (m.lastProactiveChokeThrow || -99) < 12.0) return false;
                const dAlly = Math.hypot(choke.x - m.x, choke.y - m.y);
                return dAlly >= 155 && (dAlly + 45) < dist;
            });
            if (closerEligibleAlly) continue;
        }

        const priorityScore = (mem.rushCount * 120) + (choke.sites[0] === mySite ? 45 : 0) - dist * 0.08;
        candidates.push({ choke, mem, score: priorityScore });
    }

    if (candidates.length === 0) return false;
    candidates.sort((a, b) => b.score - a.score);

    for (let cIdx = 0; cIdx < candidates.length; cIdx++) {
        const { choke, mem } = candidates[cIdx];
        // On fast repeated rushes (<= 9.5s contact), prioritize Molotov first to halt the push immediately
        const typeOrder = (mem.rushCount >= 2 && mem.avgContactTime <= 9.5)
            ? ["MOLOTOV", "SMOKE", "HEGRENADE"]
            : choke.preferredOrder;

        const targets = [{ x: choke.x, y: choke.y }];
        if (choke.altX !== undefined) targets.push({ x: choke.altX, y: choke.altY });

        for (let tIdx = 0; tIdx < typeOrder.length; tIdx++) {
            const utilType = typeOrder[tIdx];
            if (utilType === "SMOKE" && !bot.hasSmoke) continue;
            if (utilType === "MOLOTOV" && !bot.hasMolotov) continue;
            if (utilType === "HEGRENADE" && !bot.hasHE) continue;

            const slotNum = utilType === "SMOKE" ? 5 : (utilType === "MOLOTOV" ? 8 : 4);
            const maxErr = utilType === "SMOKE" ? 120 : 100;
            const dur = utilType === "SMOKE" ? 5.5 : (utilType === "MOLOTOV" ? 4.2 : 2.5);

            for (let pIdx = 0; pIdx < targets.length; pIdx++) {
                const pt = targets[pIdx];
                if (tryPlannedThrow(bot, utilType, slotNum, pt.x, pt.y, maxErr, 200, dur)) {
                    mem.lastProactiveRound = matchState.roundNumber;
                    bot.lastProactiveChokeThrow = world.gameTime;
                    return true;
                }
            }
        }
    }

    return false;
}

const T_EXECUTE_CUTOFF_SMOKES = {
    A: [
        { x: 2225, y: 420 }, // CT Ramp choke cutoff
        { x: 1890, y: 180 }  // West site / A Long cross cutoff
    ],
    B: [
        { x: 2310, y: 1435 } // Widened B Doors rotator cutoff
    ]
};

function tryFastExecuteUtilityDump(bot) {
    if (bot.team !== "T" || c4State.isPlanted || bot.executePhase === "PLANT_LOCK" || hasUsableAWP(bot)) return false;

    const targetSiteKey = bot.assignedSite === "B" ? "B" : "A";
    if (!isTFastExecuteActive(targetSiteKey)) return false;

    const siteRect = targetSiteKey === "B" ? MAP.siteB : MAP.siteA;
    if (!siteRect) return false;

    const siteCenterX = siteRect.x + siteRect.w * 0.5;
    const siteCenterY = siteRect.y + siteRect.h * 0.5;
    const distToSite = Math.hypot(siteCenterX - bot.x, siteCenterY - bot.y);
    if (distToSite < 165 || distToSite > 720) return false;

    const teammatesOnSite = world.livingT.some(t => t && !t.isDead && isStrictlyInsideSite(t.x, t.y, siteRect));

    // 1. Dump rotator cutoff smokes first (CT Ramp / Widened B Doors)
    if (bot.hasSmoke) {
        const smokes = T_EXECUTE_CUTOFF_SMOKES[targetSiteKey] || [];
        for (let i = 0; i < smokes.length; i++) {
            if (tryPlannedThrow(bot, "SMOKE", 5, smokes[i].x, smokes[i].y, 120, 210, 5.5)) {
                return true;
            }
        }
    }

    // 2. Dump Molotovs & HEs into common CT anchor cubbies before teammates enter the site box
    if (!teammatesOnSite && (bot.hasMolotov || bot.hasHE)) {
        const pockets = (T_EXECUTE_MOLOTOV_POCKETS[targetSiteKey] || T_EXECUTE_MOLOTOV_POCKETS.A)
            .slice()
            .sort((a, b) => Math.hypot(a.x - bot.x, a.y - bot.y) - Math.hypot(b.x - bot.x, b.y - bot.y));

        for (let i = 0; i < pockets.length; i++) {
            const pocket = pockets[i];
            if (isSectorRecentlyCleared("T", pocket.x, pocket.y, 150)) continue;
            if (bot.hasMolotov && tryPlannedThrow(bot, "MOLOTOV", 8, pocket.x, pocket.y, 100, 165, 4.0)) {
                return true;
            }
            if (bot.hasHE && tryPlannedThrow(bot, "HEGRENADE", 4, pocket.x, pocket.y, 105, 175, 2.5)) {
                return true;
            }
        }
    }

    // 3. Pop an entry flash onto the site ahead of the flood wave
    if (!teammatesOnSite && bot.hasFlash) {
        const flashX = siteRect.safeSpot.x;
        const flashY = siteRect.safeSpot.y;
        const allyAhead = world.livingT.some(m => m !== bot && !m.isDead && Math.hypot(m.x - flashX, m.y - flashY) < 240);
        if (!allyAhead && tryPlannedThrow(bot, "FLASH", 7, flashX, flashY, 135, 260, 2.2)) {
            return true;
        }
    }

    return false;
}

function tryTBombsiteExecuteMolotov(bot) {
    if (bot.team !== "T" || !bot.hasMolotov || c4State.isPlanted || !pincerState.breachInitiated) return false;
    if (bot.executePhase === "PLANT_LOCK" || hasUsableAWP(bot)) return false;

    const targetSiteKey = bot.assignedSite === "B" ? "B" : "A";
    const siteRect = targetSiteKey === "B" ? MAP.siteB : MAP.siteA;
    if (!siteRect) return false;

    if (world.livingT.some(t => t && !t.isDead && isStrictlyInsideSite(t.x, t.y, siteRect))) {
        return false;
    }

    const siteCenterX = siteRect.x + siteRect.w * 0.5;
    const siteCenterY = siteRect.y + siteRect.h * 0.5;
    const distToSite = Math.hypot(siteCenterX - bot.x, siteCenterY - bot.y);
    if (distToSite < 210 || distToSite > 660) return false;

    const pockets = (T_EXECUTE_MOLOTOV_POCKETS[targetSiteKey] || T_EXECUTE_MOLOTOV_POCKETS.A)
        .slice()
        .sort((a, b) => Math.hypot(a.x - bot.x, a.y - bot.y) - Math.hypot(b.x - bot.x, b.y - bot.y));

    for (let i = 0; i < pockets.length; i++) {
        const pocket = pockets[i];
        if (isSectorRecentlyCleared("T", pocket.x, pocket.y, 150)) continue;
        if (tryPlannedThrow(bot, "MOLOTOV", 8, pocket.x, pocket.y, 95, 165, 4.0)) {
            return true;
        }
    }

    return false;
}

function tryMolotovHEFollowup(bot) {
    if (!bot || !bot.hasHE || hasUsableAWP(bot)) return false;
    if (bot.executePhase === "PLANT_LOCK") return false;

    const siteKey = c4State.isPlanted
        ? (c4State.plantSite === "B" ? "B" : "A")
        : (bot.assignedSite === "B" ? "B" : "A");
    const pockets = bot.team === "T"
        ? (T_EXECUTE_MOLOTOV_POCKETS[siteKey] || T_EXECUTE_MOLOTOV_POCKETS.A)
        : (T_SITE_DEFENDER_POCKETS[siteKey] || T_SITE_DEFENDER_POCKETS.A);

    const exitAnchor = bot.team === "T"
        ? (siteKey === "B" ? MAP.siteB.safeSpot : MAP.siteA.safeSpot)
        : { x: c4State.plantX, y: c4State.plantY };

    for (let i = 0; i < pockets.length; i++) {
        const pocket = pockets[i];
        const mollyActiveHere = (world.teamUtilityReservations || []).some(r =>
            r.team === bot.team && r.type === "MOLOTOV" && Math.hypot(r.x - pocket.x, r.y - pocket.y) < 120
        ) || world.firePatches.some(f =>
            f.life > 3.2 && ((f.owner && f.owner.team === bot.team) || f.team === bot.team) &&
            Math.hypot(f.x - pocket.x, f.y - pocket.y) < (f.radius + 45)
        );
        if (!mollyActiveHere) continue;

        // Place the HE 70px along the defender's escape path out of the Molotov
        const escapeAng = Math.atan2(exitAnchor.y - pocket.y, exitAnchor.x - pocket.x);
        const rawX = Math.max(80, Math.min(MAP.width - 80, pocket.x + Math.cos(escapeAng) * 70));
        const rawY = Math.max(80, Math.min(MAP.height - 80, pocket.y + Math.sin(escapeAng) * 70));
        const punishPt = navCellToWorld(worldToNavCell(rawX, rawY));

        const dist = Math.hypot(punishPt.x - bot.x, punishPt.y - bot.y);
        if (dist >= 165 && dist <= 740 && tryPlannedThrow(bot, "HEGRENADE", 4, punishPt.x, punishPt.y, 100, 155, 2.4)) {
            return true;
        }
    }

    return false;
}

function tryTBreachUtility(bot) {
    if (bot.team !== "T" || !pincerState.breachInitiated) return false;
    if (hasUsableAWP(bot)) return false;
    if (!T_BREACH_CHOKES.some(p => Math.hypot(bot.x - p.x, bot.y - p.y) < 95)) return false;

    if (bot.hasFlash) {
        const targetX = bot.x + Math.cos(bot.angle) * 420;
        const targetY = bot.y + Math.sin(bot.angle) * 420;
        const friendlyInFront = world.livingT.some(m =>
            m !== bot && Math.hypot(m.x - targetX, m.y - targetY) < 260
        );
        if (!friendlyInFront && tryPlannedThrow(bot, "FLASH", 7, targetX, targetY, 135, 260, 2.2)) {
            return true;
        }
    }

    const defenderPockets = bot.assignedSite === "B" ? T_SITE_DEFENDER_POCKETS.B : T_SITE_DEFENDER_POCKETS.A;
    for (let i = 0; i < defenderPockets.length; i++) {
        const spot = defenderPockets[i];
        if (isSectorRecentlyCleared("T", spot.x, spot.y, 145)) continue;
        const dist = Math.hypot(spot.x - bot.x, spot.y - bot.y);
        if (dist <= 180 || dist >= 680) continue;

        if (bot.hasMolotov && tryPlannedThrow(bot, "MOLOTOV", 8, spot.x, spot.y, 95, 140, 3.0)) {
            return true;
        }
        if (bot.hasHE && tryPlannedThrow(bot, "HEGRENADE", 4, spot.x, spot.y, 100, 160, 2.0)) {
            return true;
        }
    }

    return false;
}

const CT_RETAKE_CLEAR_POCKETS = {
    A: [
        { x: 2220, y: 175, priority: 35 },  // Back Site A / CT Ramp corner
        { x: 2050, y: 135, priority: 30 },  // Default box / back site pocket
        { x: 2038, y: 505, priority: 28 },  // A Short cubby
        { x: 1860, y: 180, priority: 25 },  // A Long ramp crossfire angle
        { x: 2220, y: 340, priority: 22 }   // Upper CT Ramp angle
    ],
    B: [
        { x: 2486, y: 1895, priority: 35 }, // Back Site B corner
        { x: 2464, y: 1680, priority: 32 }, // East Site B cubby
        { x: 2165, y: 1530, priority: 28 }, // Upper / North Maze exit pocket
        { x: 2185, y: 1840, priority: 28 }, // Lower / Bottom Maze exit pocket
        { x: 2050, y: 1712, priority: 24 }  // Mid Maze exit angle
    ]
};

function hasCTRetakeUtilityClockBudget(bot) {
    const defuser = c4State.designatedDefuser;
    const anyCTHasKit = (world.livingCT || []).some(c => c && !c.isDead && c.hasDefuseKit);
    const teamDefuseTime = (defuser && !defuser.isDead && defuser.hasDefuseKit) ? 5.0 : (anyCTHasKit ? 5.0 : 10.0);
    const isDefuser = bot === defuser;
    const walkToBombSec = Math.hypot(c4State.plantX - bot.x, c4State.plantY - bot.y) / 195;
    const floorClock = isDefuser
        ? (teamDefuseTime + walkToBombSec + 2.0)
        : (teamDefuseTime + 2.2);
    return c4State.timer > floorClock;
}

// Unrestricted pathway utility along the entire CT retake route (fire, smoke, known/heard blockers & upcoming uncleared chokes)
function tryCTRetakePathwayUtility(bot) {
    if (!bot || bot.team !== "CT" || !c4State.isPlanted || hasUsableAWP(bot)) return false;
    if (!bot.hasSmoke && !bot.hasFlash && !bot.hasHE && !bot.hasMolotov) return false;
    if (!hasCTRetakeUtilityClockBudget(bot)) return false;

    const isDefuser = bot === c4State.designatedDefuser;
    const saveSmokeForBomb = Boolean(
        isDefuser &&
        !isInsideSmoke(c4State.plantX, c4State.plantY, 20) &&
        Math.hypot(c4State.plantX - bot.x, c4State.plantY - bot.y) <= 440
    );
    const canSpendSmoke = bot.hasSmoke && !saveSmokeForBomb;

    const portal = bot.retakeAssignment;
    const routePts = [];
    if (Array.isArray(bot.currentPath)) {
        for (let i = 0; i < Math.min(4, bot.currentPath.length); i++) {
            if (bot.currentPath[i]) routePts.push(bot.currentPath[i]);
        }
    }
    const rawVias = Array.isArray(portal?.viaPoints) && portal.viaPoints.length > 0
        ? portal.viaPoints
        : (portal?.viaPos ? [portal.viaPos] : []);
    if (!bot.retakeViaReached) {
        const remVias = rawVias.slice(bot.retakeViaIndex || 0);
        for (let i = 0; i < remVias.length; i++) routePts.push(remVias[i]);
    }
    if (portal?.stagePos) routePts.push(portal.stagePos);
    if (portal?.entryPos) routePts.push(portal.entryPos);
    if (routePts.length === 0) return false;

    // 1. Extinguish blocking enemy Molotov fire anywhere along the retake pathway
    if (canSpendSmoke && world.firePatches.length > 0) {
        for (let fIdx = 0; fIdx < world.firePatches.length; fIdx++) {
            const fire = world.firePatches[fIdx];
            if (!fire || fire.life <= 1.0 || fire.owner?.team === "CT" || fire.team === "CT") continue;
            const dFire = Math.hypot(fire.x - bot.x, fire.y - bot.y);
            if (dFire < 95 || dFire > 760) continue;
            const blocksRoute = routePts.some(pt => Math.hypot(pt.x - fire.x, pt.y - fire.y) <= (fire.radius + 75));
            if (blocksRoute && tryPlannedThrow(bot, "SMOKE", 5, fire.x, fire.y, 125, 180, 4.5, null, true)) {
                return true;
            }
        }
    }

    // 2. Break through blocking hostile smoke on the pathway with Flash, Molotov, or HE
    if ((bot.hasFlash || bot.hasMolotov || bot.hasHE) && world.smokeClouds.length > 0) {
        for (let cIdx = 0; cIdx < world.smokeClouds.length; cIdx++) {
            const cloud = world.smokeClouds[cIdx];
            if (!cloud || cloud.life <= 1.4 || cloud.owner?.team === "CT" || cloud.team === "CT") continue;
            const dCloud = Math.hypot(cloud.x - bot.x, cloud.y - bot.y);
            if (dCloud < 120 || dCloud > (cloud.radius + 450)) continue;
            const blocksRoute = routePts.some(pt => Math.hypot(pt.x - cloud.x, pt.y - cloud.y) <= (cloud.radius + 70));
            if (!blocksRoute) continue;

            const throughAng = Math.atan2(cloud.y - bot.y, cloud.x - bot.x);
            const farX = cloud.x + Math.cos(throughAng) * (cloud.radius + 75);
            const farY = cloud.y + Math.sin(throughAng) * (cloud.radius + 75);
            if (bot.hasFlash && tryPlannedThrow(bot, "FLASH", 7, farX, farY, 145, 250, 2.0, null, true)) return true;
            if (bot.hasHE && tryPlannedThrow(bot, "HEGRENADE", 4, cloud.x, cloud.y, 130, 175, 2.2, null, true)) return true;
            if (bot.hasMolotov && tryPlannedThrow(bot, "MOLOTOV", 8, farX, farY, 130, 165, 3.8, null, true)) return true;
        }
    }

    // 3. Flush any known, heard, or hotzone T threat blocking the retake pathway using ANY available utility
    const pathThreats = [];
    const pushPathThreat = (x, y, prio) => {
        if (!Number.isFinite(x) || !Number.isFinite(y)) return;
        const dBot = Math.hypot(x - bot.x, y - bot.y);
        if (dBot < 165 || dBot > 800) return;
        const threatensRoute = routePts.some(pt =>
            Math.hypot(pt.x - x, pt.y - y) <= 360 && getMapLineOfSight(pt.x, pt.y, x, y)
        );
        if (!threatensRoute) return;
        if (!pathThreats.some(t => Math.hypot(t.x - x, t.y - y) < 95)) {
            pathThreats.push({ x, y, prio, dBot });
        }
    };

    for (const id in (world.sharedEnemyIntelCT || {})) {
        const intel = world.sharedEnemyIntelCT[id];
        if (!intel || !intel.enemy || intel.enemy.isDead || intel.isSpotCleared) continue;
        if ((world.gameTime - intel.time) <= 4.5) pushPathThreat(intel.x, intel.y, 100);
    }
    if (bot.lastHeardSound && (world.gameTime - bot.lastHeardSound.time) <= 2.8 &&
        (!bot.lastHeardSound.shooter || (!bot.lastHeardSound.shooter.isDead && bot.lastHeardSound.shooter.team === "T"))) {
        pushPathThreat(bot.lastHeardSound.x, bot.lastHeardSound.y, 85);
    }
    (world.tacticalIntel?.killerHotzones?.CT || []).forEach(hz => {
        if (hz && !isSpotTemporarilyCleared(hz) && !isSectorRecentlyCleared("CT", hz.x, hz.y, 135) && (hz.kills || 0) >= 2) {
            pushPathThreat(hz.x, hz.y, 70);
        }
    });

    const pathwaySiteKey = c4State.plantSite === "B" ? "B" : "A";
    const rememberedPathHolds = getCTPostPlantRememberedSpots(bot, pathwaySiteKey, 1150);
    for (let i = 0; i < rememberedPathHolds.length; i++) {
        const rh = rememberedPathHolds[i];
        pushPathThreat(rh.x, rh.y, 72 + Math.min(28, rh.weight * 8));
    }
    const savedRetakeDangers = getPersistentDangerSpotsForBot(bot, "POST_PLANT", 800);
    for (let i = 0; i < savedRetakeDangers.length; i++) {
        const sd = savedRetakeDangers[i];
        if (!isSectorRecentlyCleared("CT", sd.x, sd.y, 135)) {
            pushPathThreat(sd.x, sd.y, 66 + Math.min(24, (sd.count || 1) * 7));
        }
    }

    pathThreats.sort((a, b) => (b.prio - b.dBot * 0.1) - (a.prio - a.dBot * 0.1));
    for (let i = 0; i < pathThreats.length; i++) {
        const th = pathThreats[i];
        if (bot.hasMolotov && tryPlannedThrow(bot, "MOLOTOV", 8, th.x, th.y, 125, 165, 3.8, th, true)) return true;
        if (bot.hasHE && tryPlannedThrow(bot, "HEGRENADE", 4, th.x, th.y, 130, 175, 2.2, th, true)) return true;
        if (bot.hasFlash && tryPlannedThrow(bot, "FLASH", 7, th.x, th.y, 145, 240, 2.0, null, true)) return true;
        if (canSpendSmoke && th.dBot >= 240) {
            const screenX = bot.x + (th.x - bot.x) * 0.55;
            const screenY = bot.y + (th.y - bot.y) * 0.55;
            if (tryPlannedThrow(bot, "SMOKE", 5, screenX, screenY, 135, 200, 4.8, null, true)) return true;
        }
    }

    // 4. Proactively clear upcoming uncleared choke corners along the retake pathway (Mid Doors, Catwalk, Maze, etc.)
    if (!bot._retakeChokeUtilAt) bot._retakeChokeUtilAt = {};
    const nextGoal = routePts[0];
    const moveAng = nextGoal ? Math.atan2(nextGoal.y - bot.y, nextGoal.x - bot.x) : bot.angle;

    for (let i = 0; i < TACTICAL_CORNERS.length; i++) {
        const c = TACTICAL_CORNERS[i];
        const dBot = Math.hypot(c.x - bot.x, c.y - bot.y);
        if (dBot < 185 || dBot > 620) continue;
        if (isSectorRecentlyCleared("CT", c.x, c.y, 145)) continue;

        const cKey = `${Math.round(c.x / 80)}_${Math.round(c.y / 80)}`;
        if (world.gameTime < (bot._retakeChokeUtilAt[cKey] || 0)) continue;

        const angToCorner = Math.atan2(c.y - bot.y, c.x - bot.x);
        if (Math.abs(normalizeAngle(angToCorner - moveAng)) > 0.85) continue;

        const onPath = routePts.some(pt => Math.hypot(pt.x - c.x, pt.y - c.y) <= 210);
        if (!onPath) continue;

        // Project 65px past the corner into the blind side so the utility lands where a lurking T holds
        const pastX = c.x + Math.cos(angToCorner) * 65;
        const pastY = c.y + Math.sin(angToCorner) * 65;
        const aimPt = (!checkWallCollision(pastX, pastY, 12) && getMapLineOfSight(c.x, c.y, pastX, pastY))
            ? { x: pastX, y: pastY }
            : { x: c.x, y: c.y };

        let threwChoke = false;
        if (bot.hasFlash && tryPlannedThrow(bot, "FLASH", 7, aimPt.x, aimPt.y, 145, 240, 2.0, null, true)) threwChoke = true;
        else if (bot.hasMolotov && tryPlannedThrow(bot, "MOLOTOV", 8, aimPt.x, aimPt.y, 125, 165, 3.8, null, true)) threwChoke = true;
        else if (bot.hasHE && tryPlannedThrow(bot, "HEGRENADE", 4, aimPt.x, aimPt.y, 130, 175, 2.2, null, true)) threwChoke = true;
        else if (canSpendSmoke && Math.hypot(c.x - c4State.plantX, c.y - c4State.plantY) > 220 &&
            tryPlannedThrow(bot, "SMOKE", 5, aimPt.x, aimPt.y, 135, 200, 4.8, null, true)) threwChoke = true;

        if (threwChoke) {
            bot._retakeChokeUtilAt[cKey] = world.gameTime + 6.0;
            return true;
        }
    }

    return false;
}

// Throws coordinated Mid Courtyard -> Mid Doors utility (CT Mid smoke, L-Bunker Molotov/HE, Mid Doors pop-flash)
function tryTMidControlUtility(bot) {
    if (!bot || bot.team !== "T" || c4State.isPlanted || bot.executePhase === "PLANT_LOCK" || hasUsableAWP(bot)) return false;
    if (!bot.hasSmoke && !bot.hasFlash && !bot.hasMolotov && !bot.hasHE) return false;

    const inMidCourtyard = bot.x >= 840 && bot.x <= 1330 && bot.y >= 840 && bot.y <= 1330;
    if (!inMidCourtyard) return false;

    const midPlanActive = Boolean(
        (world.tActiveTeamCall?.round === matchState.roundNumber && world.tActiveTeamCall.midAttackPlan) ||
        bot.dynamicNodePlan?.nodeIds?.includes("MID_DOORS")
    );
    if (!midPlanActive) return false;

    // 1. Smoke CT Mid crossfire / Mid AWP sightline behind Mid Doors
    if (bot.hasSmoke && !isInsideSmoke(1490, 1080, 35)) {
        if (tryPlannedThrow(bot, "SMOKE", 5, 1490, 1080, 130, 220, 5.5) ||
            tryPlannedThrow(bot, "SMOKE", 5, 1435, 1080, 130, 220, 5.5)) {
            return true;
        }
    }

    // 2. Flush CT Mid L-Bunker / Mid Doors close anchor with Molotov or HE
    const allyPastDoors = world.livingT.some(m => m && !m.isDead && m.x >= 1340 && m.y >= 860 && m.y <= 1320);
    if (!allyPastDoors) {
        if (bot.hasMolotov &&
            (tryPlannedThrow(bot, "MOLOTOV", 8, 1490, 1145, 115, 165, 4.0) ||
             tryPlannedThrow(bot, "MOLOTOV", 8, 1460, 965, 115, 165, 4.0))) {
            return true;
        }
        if (bot.hasHE && tryPlannedThrow(bot, "HEGRENADE", 4, 1490, 1145, 120, 175, 2.5)) {
            return true;
        }
        // 3. Pop-flash through Mid Doors right ahead of the Mid Courtyard swing
        if (bot.hasFlash && bot.x >= 960 && tryPlannedThrow(bot, "FLASH", 7, 1445, 1080, 140, 260, 2.2)) {
            return true;
        }
    }

    return false;
}

function tryTUnifiedExecuteUtility(bot) {
    if (!bot || bot.team !== "T" || c4State.isPlanted || bot.executePhase === "PLANT_LOCK" || hasUsableAWP(bot)) return false;
    const isCallerStaging = getTCallerDirective(bot)?.role === "ATTACK_STAGE";
    if (pincerState.phase !== "UTIL_EXEC" && !isCallerStaging) return false;
    if (!bot.hasSmoke && !bot.hasFlash && !bot.hasMolotov && !bot.hasHE) return false;

    const targetSiteKey = bot.assignedSite === "B" ? "B" : "A";
    const siteRect = targetSiteKey === "B" ? MAP.siteB : MAP.siteA;
    if (!siteRect) return false;

    const distToSite = Math.hypot(siteRect.safeSpot.x - bot.x, siteRect.safeSpot.y - bot.y);
    if (distToSite < 155 || distToSite > 780) return false;

    // 1. Cutoff smoke onto CT rotator entrance first
    if (bot.hasSmoke) {
        const cutoffs = T_EXECUTE_CUTOFF_SMOKES[targetSiteKey] || [];
        for (let i = 0; i < cutoffs.length; i++) {
            if (tryPlannedThrow(bot, "SMOKE", 5, cutoffs[i].x, cutoffs[i].y, 125, 210, 5.5)) return true;
        }
    }

    // 2. Clear common CT anchor pockets with Molotov / HE
    if (bot.hasMolotov || bot.hasHE) {
        const pockets = (T_EXECUTE_MOLOTOV_POCKETS[targetSiteKey] || T_EXECUTE_MOLOTOV_POCKETS.A)
            .slice()
            .sort((a, b) => Math.hypot(a.x - bot.x, a.y - bot.y) - Math.hypot(b.x - bot.x, b.y - bot.y));
        for (let i = 0; i < pockets.length; i++) {
            if (isSectorRecentlyCleared("T", pockets[i].x, pockets[i].y, 150)) continue;
            if (bot.hasMolotov && tryPlannedThrow(bot, "MOLOTOV", 8, pockets[i].x, pockets[i].y, 105, 165, 4.0)) return true;
            if (bot.hasHE && tryPlannedThrow(bot, "HEGRENADE", 4, pockets[i].x, pockets[i].y, 110, 175, 2.5)) return true;
        }
    }

    // 3. Pop synchronized entry flash over the site lip so all prongs swing on SWING_NOW
    if (bot.hasFlash) {
        const fx = siteRect.safeSpot.x;
        const fy = siteRect.safeSpot.y;
        const allyInsideBlast = world.livingT.some(m => m !== bot && !m.isDead && Math.hypot(m.x - fx, m.y - fy) < 220);
        if (!allyInsideBlast && tryPlannedThrow(bot, "FLASH", 7, fx, fy, 140, 260, 2.2)) return true;
    }

    return false;
}

export function tryCTRetakeUtility(bot) {
    if (bot.team !== "CT" || !c4State.isPlanted || hasUsableAWP(bot)) return false;
    if (!bot.hasSmoke && !bot.hasFlash && !bot.hasHE && !bot.hasMolotov) return false;
    if (!hasCTRetakeUtilityClockBudget(bot)) return false;

    // 1. Always clear pathway obstacles, lurkers & upcoming chokes along the entire approach first
    if (tryCTRetakePathwayUtility(bot)) return true;

    // Save site-entry flashes, mollies, HEs & cutoff smokes for the synchronized UTIL_FLUSH / SWING beat
    if (ctPincerState.phase === "STAGING" && !ctPincerState.breachInitiated) return false;

    const isDefuser = bot === c4State.designatedDefuser;
    const defuseTime = bot.hasDefuseKit ? 5.0 : 10.0;
    const distToBomb = Math.hypot(c4State.plantX - bot.x, c4State.plantY - bot.y);
    const saveSmokeForBomb = Boolean(isDefuser && !isInsideSmoke(c4State.plantX, c4State.plantY, 20) && distToBomb <= 440);
    const canSpendSmoke = bot.hasSmoke && !saveSmokeForBomb;

    const siteKey = c4State.plantSite === "B" ? "B" : "A";
    const portal = bot.retakeAssignment;

    // 2. Pop entry Flash reliably over the doorway / mid-site lip from staging cover or on approach (no count cap)
    if (bot.hasFlash && (ctPincerState.phase === "UTIL_FLUSH" || ctPincerState.breachInitiated || distToBomb <= 720)) {
        const flashCandidates = [];
        if (portal?.entryPos && portal?.watchPos) {
            flashCandidates.push({
                x: (portal.entryPos.x + portal.watchPos.x) * 0.5,
                y: (portal.entryPos.y + portal.watchPos.y) * 0.5
            });
            flashCandidates.push(portal.watchPos);
            flashCandidates.push(portal.entryPos);
        }
        flashCandidates.push({ x: c4State.plantX, y: c4State.plantY });

        for (let i = 0; i < flashCandidates.length; i++) {
            const ft = flashCandidates[i];
            const dist = Math.hypot(ft.x - bot.x, ft.y - bot.y);
            if (dist < 155 || dist > 800) continue;
            if (tryPlannedThrow(bot, "FLASH", 7, ft.x, ft.y, 150, 240, 2.0, null, true)) {
                return true;
            }
        }
    }

    // 3. Flush known T positions, heard cues & site cubbies with Molotov / HE (no count cap)
    if (bot.hasMolotov || bot.hasHE) {
        const clearTargets = [];

        for (const id in (world.sharedEnemyIntelCT || {})) {
            const intel = world.sharedEnemyIntelCT[id];
            if (!intel || !intel.enemy || intel.enemy.isDead || intel.isSpotCleared) continue;
            if ((world.gameTime - intel.time) > 5.0) continue;
            if (Math.hypot(intel.x - c4State.plantX, intel.y - c4State.plantY) <= 720) {
                clearTargets.push({ x: intel.x, y: intel.y, priority: 100 });
            }
        }

        if (bot.lastHeardSound && (world.gameTime - bot.lastHeardSound.time) <= 3.0 &&
            (!bot.lastHeardSound.shooter || (!bot.lastHeardSound.shooter.isDead && bot.lastHeardSound.shooter.team === "T")) &&
            Math.hypot(bot.lastHeardSound.x - c4State.plantX, bot.lastHeardSound.y - c4State.plantY) <= 720) {
            clearTargets.push({ x: bot.lastHeardSound.x, y: bot.lastHeardSound.y, priority: 85 });
        }

        // Prioritized remembered post-plant T spots (interior + off-site chokes + DOOM hotAngles) ahead of static defaults
        const rememberedSpots = getCTPostPlantRememberedSpots(bot, siteKey, 950);
        for (let i = 0; i < rememberedSpots.length; i++) {
            const rs = rememberedSpots[i];
            if (!clearTargets.some(t => Math.hypot(t.x - rs.x, t.y - rs.y) < 105)) {
                clearTargets.push({ x: rs.x, y: rs.y, priority: 64 + Math.min(34, rs.weight * 10) });
            }
        }

        const basePockets = CT_RETAKE_CLEAR_POCKETS[siteKey] || CT_RETAKE_CLEAR_POCKETS.A;
        for (let i = 0; i < basePockets.length; i++) {
            const p = basePockets[i];
            if (!clearTargets.some(t => Math.hypot(t.x - p.x, t.y - p.y) < 110)) {
                clearTargets.push({ x: p.x, y: p.y, priority: p.priority });
            }
        }
        if (portal?.watchPos && !clearTargets.some(t => Math.hypot(t.x - portal.watchPos.x, t.y - portal.watchPos.y) < 110)) {
            clearTargets.push({ x: portal.watchPos.x, y: portal.watchPos.y, priority: 40 });
        }

        clearTargets.sort((a, b) =>
            (b.priority - Math.hypot(b.x - bot.x, b.y - bot.y) * 0.08) -
            (a.priority - Math.hypot(a.x - bot.x, a.y - bot.y) * 0.08)
        );

        for (let i = 0; i < clearTargets.length; i++) {
            const pocket = clearTargets[i];
            if (isSectorRecentlyCleared("CT", pocket.x, pocket.y, 145)) continue;
            const ctAlreadyThere = world.livingCT.some(c => c && !c.isDead && Math.hypot(c.x - pocket.x, c.y - pocket.y) < 155);
            if (ctAlreadyThere) continue;

            const dist = Math.hypot(pocket.x - bot.x, pocket.y - bot.y);
            if (dist < 155 || dist > 820) continue;

            const overlapsBomb = Math.hypot(pocket.x - c4State.plantX, pocket.y - c4State.plantY) < 130;
            const safeToMolly = !overlapsBomb || c4State.timer > (defuseTime + 7.2);

            if (safeToMolly && bot.hasMolotov && tryPlannedThrow(bot, "MOLOTOV", 8, pocket.x, pocket.y, 130, 165, 3.8, null, true)) {
                return true;
            }
            if (bot.hasHE && tryPlannedThrow(bot, "HEGRENADE", 4, pocket.x, pocket.y, 135, 175, 2.2, null, true)) {
                return true;
            }
        }
    }

    // 4. Isolating cutoff Smoke (hot remembered off-site T angles / DOOM SMOKE_SCREEN spots first, then portal cutoff)
    if (canSpendSmoke) {
        const smokeTargets = [];
        const rememberedForSmoke = getCTPostPlantRememberedSpots(bot, siteKey, 950);
        for (let i = 0; i < rememberedForSmoke.length; i++) {
            const rs = rememberedForSmoke[i];
            if (rs.isOffSite || rs.counterplay?.mode === "SMOKE_SCREEN") {
                if (Math.hypot(rs.x - c4State.plantX, rs.y - c4State.plantY) >= 180) {
                    smokeTargets.push({ x: rs.x, y: rs.y });
                }
            }
        }
        if (portal?.cutoffSmoke) {
            smokeTargets.push(portal.cutoffSmoke);
        }

        for (let i = 0; i < smokeTargets.length; i++) {
            const st = smokeTargets[i];
            const dist = Math.hypot(st.x - bot.x, st.y - bot.y);
            if (dist >= 165 && dist <= 840 &&
                tryPlannedThrow(bot, "SMOKE", 5, st.x, st.y, 135, 200, 4.8, null, true)) {
                return true;
            }
        }
    }

    return false;
}

const T_POTENTIAL_PEEK_SPOTS = [
    // Site A attack path potential CT peek points
    { x: 910, y: 200, site: "A", utility: "FLASH", minDist: 210, maxDist: 560 },   // A Long corner swing
    { x: 1410, y: 180, site: "A", utility: "FLASH", minDist: 220, maxDist: 600 },  // A Long pit / mid-long angle
    { x: 1750, y: 180, site: "A", utility: "SMOKE", minDist: 280, maxDist: 720 },  // A Long cross / CT ramp peek
    { x: 1715, y: 542, site: "A", utility: "FLASH", minDist: 210, maxDist: 580 },  // Extended A Short catwalk mouth
    { x: 2038, y: 542, site: "A", utility: "MOLOTOV", minDist: 210, maxDist: 560 }, // Site A Short door cubby
    { x: 2225, y: 420, site: "A", utility: "SMOKE", minDist: 260, maxDist: 700 },  // CT Ramp cutoff

    // Mid & Site B attack path potential CT peek points
    { x: 1290, y: 1080, site: "ANY", utility: "FLASH", minDist: 210, maxDist: 560 }, // Mid Doors peek
    { x: 1490, y: 1145, site: "ANY", utility: "MOLOTOV", minDist: 220, maxDist: 580 }, // Mid L-Bunker corner
    { x: 1733, y: 1420, site: "B", utility: "FLASH", minDist: 210, maxDist: 580 },  // Mid-to-Ant-Hill connector exit
    { x: 2040, y: 1561, site: "B", utility: "FLASH", minDist: 200, maxDist: 540 },  // Top Maze east exit peek
    { x: 2050, y: 1712, site: "B", utility: "FLASH", minDist: 200, maxDist: 540 },  // Mid Maze east exit peek
    { x: 2050, y: 1877, site: "B", utility: "FLASH", minDist: 200, maxDist: 540 },  // Bottom Maze east exit peek
    { x: 2310, y: 1435, site: "B", utility: "SMOKE", minDist: 260, maxDist: 720 }   // Widened B Doors CT peek
];

function tryTProactivePeekUtility(bot, roundElapsed) {
    if (bot.team !== "T" || c4State.isPlanted || bot.executePhase === "PLANT_LOCK" || hasUsableAWP(bot)) return false;
    const tPeekUtilShift = getEffectiveUtilityConfig(bot).utilTimingShift ?? 0;
    if (roundElapsed < Math.max(2.5, 4.5 + tPeekUtilShift)) return false;
    if (!bot.hasFlash && !bot.hasSmoke && !bot.hasMolotov && !bot.hasHE) return false;

    // Defer fixed peek-point throws if the bot has a fresh acoustic cue or an active danger zone to clear
    const hasFreshCue = bot.lastHeardSound && (world.gameTime - bot.lastHeardSound.time < 3.5);
    const hasDangerZone = Boolean(getTacticalBlackboardThreat(bot) || getRelevantSuspiciousSpot(bot));
    if (hasFreshCue || hasDangerZone) return false;

    const targetSite = bot.assignedSite === "B" ? "B" : "A";
    const forwardDir = (bot.forwardProgressAngle !== undefined && bot.forwardProgressAngle !== null)
        ? bot.forwardProgressAngle
        : bot.angle;

    let bestSpot = null;
    let bestScore = -Infinity;

    for (let i = 0; i < T_POTENTIAL_PEEK_SPOTS.length; i++) {
        const spot = T_POTENTIAL_PEEK_SPOTS[i];
        if (spot.site !== "ANY" && spot.site !== targetSite) continue;

        if ((roundElapsed + 1.45) < getEarliestEnemyArrivalTime("T", spot.x, spot.y)) continue;

        const dist = Math.hypot(spot.x - bot.x, spot.y - bot.y);
        if (dist < spot.minDist || dist > spot.maxDist) continue;

        // Only throw utility at potential peek angles ahead of the bot's advance
        const angToSpot = Math.atan2(spot.y - bot.y, spot.x - bot.x);
        if (Math.abs(normalizeAngle(angToSpot - forwardDir)) > 0.95) continue;

        // Skip angles already cleared by teammates or already smoked/molotoved
        if (isSectorRecentlyCleared("T", spot.x, spot.y, 150)) continue;
        if (isInsideSmoke(spot.x, spot.y, 24)) continue;
        if (world.firePatches.some(f => f.life > 0.6 && Math.hypot(f.x - spot.x, f.y - spot.y) < f.radius + 32)) continue;

        // Never flash or molotov on top of an advancing teammate
        const allyNearSpot = world.livingT.some(m => m && m !== bot && !m.isDead && Math.hypot(m.x - spot.x, m.y - spot.y) < 230);
        if (allyNearSpot) continue;

        const score = (spot.maxDist - dist) + (spot.utility === "SMOKE" ? 40 : 20);
        if (score > bestScore) {
            bestScore = score;
            bestSpot = spot;
        }
    }

    if (!bestSpot) return false;

    if (bestSpot.utility === "SMOKE" && bot.hasSmoke &&
        tryPlannedThrow(bot, "SMOKE", 5, bestSpot.x, bestSpot.y, 120, 210, 5.0)) {
        return true;
    }
    if (bestSpot.utility === "MOLOTOV") {
        if (bot.hasMolotov && tryPlannedThrow(bot, "MOLOTOV", 8, bestSpot.x, bestSpot.y, 95, 160, 3.5)) {
            return true;
        }
        if (bot.hasHE && tryPlannedThrow(bot, "HEGRENADE", 4, bestSpot.x, bestSpot.y, 100, 170, 2.5)) {
            return true;
        }
    }
    if (bot.hasFlash && tryPlannedThrow(bot, "FLASH", 7, bestSpot.x, bestSpot.y, 130, 260, 2.2)) {
        return true;
    }

    return false;
}

function trySupportSetpieceUtility(bot) {
    if (bot.team !== "T" || c4State.isPlanted) return false;
    const isSupport = bot.archetype === "SUPPORT" || bot.id % 2 === 0;
    if (!isSupport) return false;

    if (bot.assignedSite === "A") {
        const isNearLongChoke = Math.hypot(bot.x - 910, bot.y - 200) < 170;
        if (isNearLongChoke && bot.hasSmoke && !bot.hasThrownCrossSmoke &&
            tryPlannedThrow(bot, "SMOKE", 5, 1600, 180, 115, 220, 5.0)) {
            bot.hasThrownCrossSmoke = true;
            return true;
        }
        if (isNearLongChoke && bot.hasFlash && !bot.hasThrownLongFlash &&
            tryPlannedThrow(bot, "FLASH", 7, 2050, 135, 130, 280, 2.2)) {
            bot.hasThrownLongFlash = true;
            return true;
        }
    }

    if (bot.assignedSite === "B") {
        const isNearTunnelChoke = Math.hypot(bot.x - 1350, bot.y - 1520) < 180 ||
            Math.hypot(bot.x - 1733, bot.y - 1420) < 180;
        if (isNearTunnelChoke && bot.hasSmoke &&
            tryPlannedThrow(bot, "SMOKE", 5, 2310, 1435, 115, 220, 5.0)) {
            return true;
        }
    }

    return false;
}

export function trySmokeDefuse(bot) {
    if (bot.team !== "CT" || !bot.hasSmoke || !c4State.isPlanted) return false;
    if (bot !== c4State.designatedDefuser) return false;

    const distToBomb = Math.hypot(c4State.plantX - bot.x, c4State.plantY - bot.y);
    if (distToBomb <= 140) {
        return tryPlannedThrow(bot, "SMOKE", 5, c4State.plantX, c4State.plantY, 65, 160, 5.0);
    }
    return false;
}

export function tryExtinguishFireChoke(bot) {
    if (!bot || bot.isDead || !bot.hasSmoke || world.firePatches.length === 0) return false;
    if (bot.pendingUtilityThrow || bot.postThrowHoldState || bot.isDefusing || bot.executePhase === "PLANT_LOCK") return false;
    if ((bot.blindTimer || 0) > 0.65 || isNearSpawn(bot.x, bot.y)) return false;

    const activeRole = bot.team === "CT" ? getCTCallerDirective(bot)?.role : getTCallerDirective(bot)?.role;
    const isActivelyAdvancing = Boolean(
        c4State.isPlanted ||
        c4State.isDropped ||
        matchState.roundTimer <= 32 ||
        (bot.team === "T" && !c4State.isPlanted && !bot.isTDefaultHolding && !bot.isHoldingSiteGuard) ||
        (bot.team === "CT" && !c4State.isPlanted && (
            activeRole === "COLLAPSE_HELP" ||
            activeRole === "PINCH_SWING" ||
            activeRole === "AWP_ATTACK_PINCH" ||
            (!bot.isHoldingCrossfire && !bot.hasReachedAssignedSite)
        ))
    );
    if (!isActivelyAdvancing) return false;

    for (const fire of world.firePatches) {
        if (!fire || fire.life <= 1.2) continue;

        const isFriendlyFire = (fire.owner && fire.owner.team === bot.team) || fire.team === bot.team;
        if (isFriendlyFire) continue;

        const distToFire = Math.hypot(fire.x - bot.x, fire.y - bot.y);
        if (distToFire < 45 || distToFire > 720) continue;

        let isBlockingPath = false;
        if (bot.currentPath && bot.currentPath.length > 0) {
            isBlockingPath = bot.currentPath.slice(0, 4).some(pt =>
                pt && Math.hypot(pt.x - fire.x, pt.y - fire.y) < (fire.radius + 55)
            );
        }

        if (!isBlockingPath && bot.fireHoldState && world.gameTime < bot.fireHoldState.until &&
            Math.hypot(bot.fireHoldState.fireX - fire.x, bot.fireHoldState.fireY - fire.y) < (fire.radius + 60)) {
            isBlockingPath = true;
        }

        if (!isBlockingPath && !bot.isHoldingCrossfire) {
            const forwardRef = bot.forwardProgressAngle ?? bot.angle;
            const angleToFire = Math.atan2(fire.y - bot.y, fire.x - bot.x);
            const angleDiff = Math.abs(normalizeAngle(angleToFire - forwardRef));
            if (angleDiff < Math.PI * 0.35 && distToFire < (fire.radius + 210)) {
                isBlockingPath = true;
            }
        }

        if (isBlockingPath) {
            const isDangerous = !canBotSafelyTraverseFire(bot, fire, bot.x, bot.y, fire.x, fire.y);
            if (isDangerous && tryPlannedThrow(bot, "SMOKE", 5, fire.x, fire.y, 120, 175, 4.2)) {
                return true;
            }
        }
    }
    return false;
}

export function tryPostPlantDenial(bot) {
    if (bot.team !== "T" || !c4State.isPlanted || (!bot.hasMolotov && !bot.hasHE)) return false;

    if (!c4State.isBeingDefused) {
        bot.defuseDenialWaitStart = 0;
        return false;
    }

    if (!bot.defuseDenialWaitStart) {
        bot.defuseDenialWaitStart = world.gameTime;
    }

    // Hold utility for 0.65s on unsmoked tap-fakes; throw immediately if bomb is smoked or clock is urgent
    const heardDuration = world.gameTime - bot.defuseDenialWaitStart;
    const bombInSmoke = isInsideSmoke(c4State.plantX, c4State.plantY, 18);
    const isUrgentTimer = c4State.timer <= 11.5;
    if (heardDuration < 0.65 && !isUrgentTimer && !bombInSmoke) {
        return false;
    }

    const distToBomb = Math.hypot(c4State.plantX - bot.x, c4State.plantY - bot.y);
    if (distToBomb <= 180 || distToBomb >= 720) return false;

    // Molotov thrown after smoke still burns — use Molotov for sustained denial (even in smoke) and HE for fast burst damage
    if (c4State.timer > 6.5 && bot.hasMolotov &&
        tryPlannedThrow(bot, "MOLOTOV", 8, c4State.plantX, c4State.plantY, 90, 140, 3.2)) {
        return true;
    }
    if (bot.hasHE && tryPlannedThrow(bot, "HEGRENADE", 4, c4State.plantX, c4State.plantY, 95, 140, 2.2)) {
        return true;
    }

    return false;
}

function tryProactiveAWPDangerSmoke(bot, roundElapsed) {
    if (!bot || bot.isDead || !bot.hasSmoke || c4State.isPlanted) return false;
    if (hasUsableAWP(bot)) return false;
    if (bot.team !== "CT" && isNearSpawn(bot.x, bot.y)) return false;

    const dangerList = world.awpDangerMemory?.[bot.team];
    if (!dangerList || dangerList.length === 0) return false;

    const dueSpots = dangerList
        .filter(spot => {
            if (!spot || spot.smokedThisRound) return false;
            if ((spot.roundRoll ?? 0) >= (spot.smokeChance ?? 0)) return false;

            // Throw ~5.5s before the recorded death time so draw + flight + bloom finish before the AWP peek
            const minReachThrow = Math.max(1.2, getEarliestEnemyArrivalTime(bot.team, spot.awpX, spot.awpY) - 2.8);
            const triggerStart = Math.max(minReachThrow, spot.roundElapsed - 5.5);
            const triggerEnd = spot.roundElapsed + 10.0;
            if (roundElapsed < triggerStart || roundElapsed > triggerEnd) return false;

            if (isSectorRecentlyCleared(bot.team, spot.awpX, spot.awpY, 130)) return false;
            if (isInsideSmoke(spot.smokeX, spot.smokeY, 24)) return false;
            const distToSmoke = Math.hypot(spot.smokeX - bot.x, spot.smokeY - bot.y);
            return distToSmoke >= 135 && distToSmoke <= 950;
        })
        .sort((a, b) => Math.hypot(a.smokeX - bot.x, a.smokeY - bot.y) - Math.hypot(b.smokeX - bot.x, b.smokeY - bot.y));

    for (let i = 0; i < dueSpots.length; i++) {
        const spot = dueSpots[i];
        if (tryPlannedThrow(bot, "SMOKE", 5, spot.smokeX, spot.smokeY, 155, 210, 6.5) ||
            tryPlannedThrow(bot, "SMOKE", 5, spot.victimX, spot.victimY, 155, 210, 6.5)) {
            spot.smokedThisRound = true;
            spot.smokeThrownAt = world.gameTime;
            return true;
        }
    }

    return false;
}

function tryEvoCounterEngageUtility(bot, roundElapsed) {
    if (!bot || bot.isDead || c4State.isPlanted || hasUsableAWP(bot) || bot.executePhase === "PLANT_LOCK") return false;
    const spot = getProactiveCounterContactTarget(bot, roundElapsed);
    if (!spot) return false;

    const utilCfg = getEffectiveUtilityConfig(bot);
    const intentMap = utilCfg.utilIntent || {};

    // Rank available denial grenades by evolved disengage bias (Molotov/HE punish early rushes; Smoke forces reroutes)
    const candidates = [];
    if (bot.hasMolotov) candidates.push({ key: "MOLOTOV", slot: 8, rad: 110, dup: 175, claim: 4.5, bias: intentMap.MOLOTOV?.disengageBias ?? 0.74 });
    if (bot.hasHE)      candidates.push({ key: "HEGRENADE", slot: 4, rad: 115, dup: 185, claim: 2.8, bias: intentMap.HEGRENADE?.disengageBias ?? 0.70 });
    if (bot.hasSmoke)   candidates.push({ key: "SMOKE", slot: 5, rad: 120, dup: 210, claim: 5.5, bias: intentMap.SMOKE?.disengageBias ?? 0.76 });
    if (bot.hasFlash)   candidates.push({ key: "FLASH", slot: 7, rad: 135, dup: 240, claim: 2.2, bias: intentMap.FLASH?.engageBias ?? 0.72 });
    if (candidates.length === 0) return false;

    candidates.sort((a, b) => b.bias - a.bias);
    for (let i = 0; i < candidates.length; i++) {
        const c = candidates[i];
        if (getBotRoundRoll(bot, `cntEng_${c.key}`) > Math.min(0.96, c.bias + 0.14)) continue;
        bot._pendingUtilIntent = 'DISENGAGE';
        bot._pendingCounterSpotId = spot.id;
        if (tryPlannedThrow(bot, c.key, c.slot, spot.x, spot.y, c.rad, c.dup, c.claim)) {
            claimProactiveCounterContactTarget(bot.team, spot.id);
            return true;
        }
        bot._pendingUtilIntent = null;
        bot._pendingCounterSpotId = null;
    }
    return false;
}

function tryEvoDisengageUtility(bot, closestEnemy) {
    if (!bot || bot.isDead || hasUsableAWP(bot) || bot.executePhase === "PLANT_LOCK") return false;
    const now = world.gameTime;
    const wasHitRecently = Boolean(bot.lastHitBy && !bot.lastHitBy.isDead && (now - (bot.lastHitTime || -99)) < 1.8);
    const heardCloseRush = Boolean(
        !closestEnemy &&
        bot.lastHeardSound &&
        (now - bot.lastHeardSound.time) < 1.6 &&
        Math.hypot(bot.lastHeardSound.x - bot.x, bot.lastHeardSound.y - bot.y) <= 390
    );

    const enemies = bot.team === "CT" ? world.livingT : world.livingCT;
    const allies = bot.team === "CT" ? world.livingCT : world.livingT;
    const nearEnemies = enemies.filter(e => e && !e.isDead && Math.hypot(e.x - bot.x, e.y - bot.y) <= 460).length;
    const nearAllies = allies.filter(a => a && a !== bot && !a.isDead && Math.hypot(a.x - bot.x, a.y - bot.y) <= 360).length;
    const isPressured = (bot.health < 58 && Boolean(closestEnemy)) ||
        (wasHitRecently && (nearEnemies > nearAllies || bot.health < 72)) ||
        (nearEnemies >= 2 && nearEnemies > nearAllies) ||
        heardCloseRush;

    if (!isPressured) return false;

    const threatPos = closestEnemy
        ? { x: closestEnemy.x, y: closestEnemy.y }
        : (heardCloseRush ? { x: bot.lastHeardSound.x, y: bot.lastHeardSound.y } : (wasHitRecently ? { x: bot.lastHitBy.x, y: bot.lastHitBy.y } : null));
    if (!threatPos) return false;

    const threatDist = Math.hypot(threatPos.x - bot.x, threatPos.y - bot.y);
    // Don't pull a pin at point-blank gunfight range (< 230px)
    if (closestEnemy && threatDist < 230) return false;

    const utilCfg = getEffectiveUtilityConfig(bot);
    const intentMap = utilCfg.utilIntent || {};

    // Midpoint choke for Smoke / Molotov stall; enemy position for defensive HE / pop-Flash
    const stallX = bot.x + (threatPos.x - bot.x) * 0.55;
    const stallY = bot.y + (threatPos.y - bot.y) * 0.55;

    const options = [];
    if (bot.hasSmoke && threatDist >= 220 && threatDist <= 780) {
        options.push({ key: "SMOKE", slot: 5, x: stallX, y: stallY, rad: 120, dup: 195, claim: 4.5, bias: intentMap.SMOKE?.disengageBias ?? 0.76 });
    }
    if (bot.hasMolotov && !closestEnemy && threatDist >= 180 && threatDist <= 680) {
        options.push({ key: "MOLOTOV", slot: 8, x: stallX, y: stallY, rad: 110, dup: 170, claim: 4.0, bias: intentMap.MOLOTOV?.disengageBias ?? 0.74 });
    }
    if (bot.hasHE && !closestEnemy && threatDist >= 180 && threatDist <= 680) {
        options.push({ key: "HEGRENADE", slot: 4, x: threatPos.x, y: threatPos.y, rad: 115, dup: 180, claim: 2.6, bias: intentMap.HEGRENADE?.disengageBias ?? 0.70 });
    }
    if (bot.hasFlash && threatDist >= 240 && threatDist <= 660) {
        options.push({ key: "FLASH", slot: 7, x: threatPos.x, y: threatPos.y, rad: 135, dup: 250, claim: 2.2, bias: intentMap.FLASH?.disengageBias ?? 0.62 });
    }

    if (options.length === 0) return false;
    options.sort((a, b) => b.bias - a.bias);

    for (let i = 0; i < options.length; i++) {
        const opt = options[i];
        if (getBotRoundRoll(bot, `diseng_${opt.key}`) > opt.bias) continue;
        bot._pendingUtilIntent = 'DISENGAGE';
        bot._pendingCounterSpotId = null;
        if (tryPlannedThrow(bot, opt.key, opt.slot, opt.x, opt.y, opt.rad, opt.dup, opt.claim)) {
            return true;
        }
        bot._pendingUtilIntent = null;
    }
    return false;
}

export function resolveSmokeSparkPunishParams(bot) {
    // Query live round selector first so bots never stay stuck on a prior round's cached gene
    const evoCfg = (typeof window !== "undefined" && typeof window._getEvoSmokePunishCfg === "function"
        ? window._getEvoSmokePunishCfg(bot)
        : null) || bot?._evoSmokePunishCfg || null;

    // System-2 Fix #6: when the player repeatedly baits/punishes smoke sprays, opposing bots switch to silent exit-edge traps
    const refDir = getReflectionDirectives();
    const forceSilentEdge = Boolean(
        refDir &&
        refDir.opposingTeam === bot?.team &&
        refDir.smokeSparkCounterMode === "HOLD_EDGE_SILENT"
    );

    if (evoCfg) {
        return {
            minShotsToCommit: Math.max(forceSilentEdge ? 2 : 1, Math.min(3, evoCfg.minShotsToCommit ?? 1)),
            throwDelaySec: Math.max(forceSilentEdge ? 0.35 : 0.12, Math.min(0.95, evoCfg.throwDelaySec ?? 0.20)),
            heOffsetBias: evoCfg.heOffsetBias || "EXIT_LEAD",
            mollyRimMode: evoCfg.mollyRimMode || "CUTOFF_RETREAT",
            shootAction: forceSilentEdge ? "HOLD_EDGE_SILENT" : (evoCfg.shootAction || "SPRAY_SPARK"),
            sprayBurstShots: Math.max(12, Math.min(30, evoCfg.sprayBurstShots ?? 20)),
            spraySpreadRad: Math.max(0.06, Math.min(0.22, evoCfg.spraySpreadRad ?? 0.12)),
            forceSilentEdge,
            geneId: evoCfg.id || null
        };
    }

    // Base Expert+ defaults (all Expert & DOOM bots)
    return {
        minShotsToCommit: forceSilentEdge ? 2 : 1,
        throwDelaySec: forceSilentEdge ? 0.35 : 0.18,
        heOffsetBias: "EXIT_LEAD",
        mollyRimMode: "CUTOFF_RETREAT",
        shootAction: forceSilentEdge ? "HOLD_EDGE_SILENT" : "SPRAY_SPARK",
        sprayBurstShots: 20,
        spraySpreadRad: 0.12,
        forceSilentEdge,
        geneId: null
    };
}

// Finds a walkable Molotov/trap coordinate just OUTSIDE the smoke edge so smoke never extinguishes the fire
export function findSmokeExitRimTarget(bot, spark, rimMode = "CUTOFF_RETREAT") {
    if (!bot || !spark || !spark.cloud) return null;
    const cloud = spark.cloud;
    const rimDist = (cloud.radius || 210) + 28;

    const awayFromBotAng = Math.atan2(spark.y - bot.y, spark.x - bot.x);
    const pushDirAng = Number.isFinite(spark.fireAngle) ? spark.fireAngle : awayFromBotAng;
    const primaryAng = rimMode === "BLOCK_PUSH" ? pushDirAng : awayFromBotAng;

    const candidateAngles = [
        primaryAng,
        normalizeAngle(primaryAng + 0.42),
        normalizeAngle(primaryAng - 0.42),
        normalizeAngle(primaryAng + 0.85),
        normalizeAngle(primaryAng - 0.85),
        normalizeAngle(awayFromBotAng + Math.PI * 0.5),
        normalizeAngle(awayFromBotAng - Math.PI * 0.5)
    ];

    let bestPt = null;
    let bestScore = -Infinity;

    for (let i = 0; i < candidateAngles.length; i++) {
        const ang = candidateAngles[i];
        const rx = Math.max(70, Math.min(MAP.width - 70, cloud.x + Math.cos(ang) * rimDist));
        const ry = Math.max(70, Math.min(MAP.height - 70, cloud.y + Math.sin(ang) * rimDist));
        const snapped = navCellToWorld(worldToNavCell(rx, ry));

        if (checkWallCollision(snapped.x, snapped.y, 14)) continue;
        if (isInsideSmoke(snapped.x, snapped.y, 18)) continue;
        if (!getMapLineOfSight(snapped.x, snapped.y, spark.x, spark.y)) continue;

        const distFromSpark = Math.hypot(snapped.x - spark.x, snapped.y - spark.y);
        if (distFromSpark > 265) continue;

        let score = -i * 18 - distFromSpark * 0.15;
        if (i === 0) score += 35;
        if (score > bestScore) {
            bestScore = score;
            bestPt = snapped;
        }
    }

    return bestPt;
}

function recordSmokeSparkPunishTelemetry(bot, spark, cfg, actionTaken) {
    if (!bot || !spark) return;
    bot._activeSmokeSparkPunish = {
        sparkId: spark.id,
        shooter: spark.shooter || null,
        x: spark.x,
        y: spark.y,
        cloudX: spark.cloudX ?? spark.cloud?.x ?? spark.x,
        cloudY: spark.cloudY ?? spark.cloud?.y ?? spark.y,
        cloudRadius: spark.cloudRadius ?? spark.cloud?.radius ?? 210,
        action: actionTaken,
        geneId: cfg.geneId || null,
        startedAt: world.gameTime,
        expiresAt: world.gameTime + 4.5
    };
}

export function trySmokeSparkContainmentUtility(bot, spark) {
    if (!bot || bot.isDead || !spark || bot.pendingUtilityThrow || bot.postThrowHoldState) return false;
    if (isInsideSmoke(bot.x, bot.y, 10)) return false;
    if (isNearSpawn(bot.x, bot.y) || bot.executePhase === "PLANT_LOCK") return false;
    if (!bot.hasHE && !bot.hasMolotov && !bot.hasFlash) return false;

    const cfg = resolveSmokeSparkPunishParams(bot);
    if ((spark.shotCount || 1) < cfg.minShotsToCommit) return false;
    if ((world.gameTime - (spark.firstShotTime || world.gameTime)) < cfg.throwDelaySec) return false;

    const distToSpark = Math.hypot(spark.x - bot.x, spark.y - bot.y);
    if (distToSpark < 150 || distToSpark > 820) return false;

    const exitRim = findSmokeExitRimTarget(bot, spark, cfg.mollyRimMode);
    const threatPos = { x: spark.x, y: spark.y };

    // 1. Direct Molotov into existing smoke (thrown after smoke so it burns & counters smoke sprayers)
    if (bot.hasMolotov) {
        bot._pendingUtilIntent = "SMOKE_SPARK_PUNISH";
        if (tryPlannedThrow(bot, "MOLOTOV", 8, spark.x, spark.y, 110, 165, 4.5, threatPos)) {
            recordSmokeSparkPunishTelemetry(bot, spark, cfg, "THROW_MOLOTOV_DIRECT");
            return true;
        }
        if (exitRim && tryPlannedThrow(bot, "MOLOTOV", 8, exitRim.x, exitRim.y, 105, 160, 4.2)) {
            recordSmokeSparkPunishTelemetry(bot, spark, cfg, "THROW_MOLOTOV_RIM");
            return true;
        }
        bot._pendingUtilIntent = null;
    }

    // 2. Lethal burst inside smoke: HE Grenade onto spark or led toward the exit rim
    if (bot.hasHE) {
        let heTarget = { x: spark.x, y: spark.y };
        if (cfg.heOffsetBias === "EXIT_LEAD" && exitRim) {
            const leadAng = Math.atan2(exitRim.y - spark.y, exitRim.x - spark.x);
            const lx = spark.x + Math.cos(leadAng) * 36;
            const ly = spark.y + Math.sin(leadAng) * 36;
            if (!checkWallCollision(lx, ly, 12) && getMapLineOfSight(lx, ly, spark.x, spark.y)) {
                heTarget = { x: lx, y: ly };
            }
        }
        bot._pendingUtilIntent = "SMOKE_SPARK_PUNISH";
        if (tryPlannedThrow(bot, "HEGRENADE", 4, heTarget.x, heTarget.y, 105, 165, 2.8, threatPos)) {
            recordSmokeSparkPunishTelemetry(bot, spark, cfg, "THROW_HE");
            return true;
        }
        bot._pendingUtilIntent = null;
    }

    // 3. Fallback flash at the smoke exit rim
    if (bot.hasFlash) {
        const flashPt = exitRim || { x: spark.x, y: spark.y };
        bot._pendingUtilIntent = "SMOKE_SPARK_PUNISH";
        if (tryPlannedThrow(bot, "FLASH", 7, flashPt.x, flashPt.y, 135, 240, 2.2)) {
            recordSmokeSparkPunishTelemetry(bot, spark, cfg, "THROW_FLASH_RIM");
            return true;
        }
        bot._pendingUtilIntent = null;
    }

    return false;
}

export function executeSmokeSparkContainment(bot, spark, dt) {
    if (!bot || bot.isDead || !spark) return false;
    if (isInsideSmoke(bot.x, bot.y, 10)) return false;
    if ((apocalypseState.sixthSenseUntilByTeam?.[bot.team] || 0) > world.gameTime) return false;
    if (hasUrgentCloseAudioThreat(bot, 300, 0.90)) return false;

    const cfg = resolveSmokeSparkPunishParams(bot);
    if ((spark.shotCount || 1) < cfg.minShotsToCommit) return false;

    // 0. Share approximate sprayer position as free team intel
    const intelMap = bot.team === "CT" ? world.sharedEnemyIntelCT : world.sharedEnemyIntelT;
    if (intelMap && spark.shooter && !spark.shooter.isDead) {
        const existing = intelMap[spark.shooter.id];
        if (!existing || (world.gameTime - existing.time) > 0.6) {
            intelMap[spark.shooter.id] = {
                enemy: spark.shooter,
                x: spark.x,
                y: spark.y,
                time: world.gameTime,
                isSpotCleared: false,
                fromSmokeSpark: true
            };
        }
    }

    // 1. Lead with Molotov / HE / Flash when available
    if (!hasUsableAWP(bot) && trySmokeSparkContainmentUtility(bot, spark)) {
        brakeBot(bot, dt);
        return true;
    }

    const exitRim = findSmokeExitRimTarget(bot, spark, cfg.mollyRimMode) || { x: spark.x, y: spark.y };
    const isAWP = hasUsableAWP(bot);
    const wep = bot.getWeapon();
    const canShoot = !isAWP && wep &&
        wep.category !== "knife" && wep.category !== "grenade" && wep.category !== "c4" &&
        bot.getCurrentClip() > 4;

    // Enemy is actively spraying inside smoke (2+ recent shots) -> spray back freely instead of holding silently
    const enemyActivelySpraying = (spark.shotCount || 1) >= 2 && (spark.age ?? 0) <= 0.75;
    const holdExitSilently = (cfg.forceSilentEdge || !isAWP) && (
        cfg.forceSilentEdge ||
        (!enemyActivelySpraying && cfg.shootAction === "HOLD_EDGE_SILENT") ||
        (!enemyActivelySpraying && (bot.smokeSpamCooldown || 0) > 0) ||
        !canShoot
    );

    bot.isPatrolling = false;

    // Never let DOOM silent-edge hold lock C4 carriers, CT retakers, or fast-executing T attackers on a smoke edge
    const allowSilentEdgeHold = !(bot.team === "T" && bot.hasC4 && !c4State.isPlanted) &&
        !(bot.team === "CT" && c4State.isPlanted) &&
        !(bot.team === "T" && !c4State.isPlanted && isTFastExecuteActive(bot.assignedSite || "A"));
    if (holdExitSilently && !allowSilentEdgeHold) {
        return false;
    }

    // 2. Silent Exit-Edge Hold (only when low ammo, forced anti-bait, or single stray tap on cooldown)
    if (holdExitSilently) {
        const watchPt = exitRim;
        const watchDist = Math.hypot(watchPt.x - bot.x, watchPt.y - bot.y);
        const watchAng = Math.atan2(watchPt.y - bot.y, watchPt.x - bot.x);

        if (!bot._smokeEdgeCover ||
            bot._smokeEdgeCover.sparkId !== spark.id ||
            world.gameTime >= bot._smokeEdgeCover.until) {
            const rawCover = findTacticalCover(bot, spark.x, spark.y);
            const validCover = Math.hypot(rawCover.x - bot.x, rawCover.y - bot.y) <= 210 &&
                getMapLineOfSight(rawCover.x, rawCover.y, watchPt.x, watchPt.y) &&
                !isInsideSmoke(rawCover.x, rawCover.y, 20);
            bot._smokeEdgeCover = {
                sparkId: spark.id,
                pos: validCover ? rawCover : { x: bot.x, y: bot.y },
                until: world.gameTime + 2.2
            };
        }

        const holdPos = bot._smokeEdgeCover.pos;
        const distToHold = Math.hypot(holdPos.x - bot.x, holdPos.y - bot.y);

        recordSmokeSparkPunishTelemetry(bot, spark, cfg, "HOLD_EXIT_EDGE");
        bot.spotPeekPreAimUntil = world.gameTime + 0.45;
        bot.angle = rotateTowardsDamped(bot.angle, watchAng, isAWP ? 13.0 : 11.5, dt);

        if (isAWP) {
            brakeBot(bot, dt);
            if ((bot.awpBoltTimer || 0) <= 0 && !bot.isReloading && hasAWPScopeLineClearance(bot, watchAng)) {
                bot.isScoped = true;
                bot.scopeLevel = watchDist >= 460 ? 2 : 1;
            }
        } else if (distToHold > 20) {
            steerBotToDestination(bot, holdPos.x, holdPos.y, 185, dt, { stopRadius: 12, autoAim: false });
        } else {
            brakeBot(bot, dt);
        }
        return true;
    }

    // 3. Spray back at the enemy's approximate flash zone for as long as they keep spraying
    const zoneRadius = Math.max(36, spark.uncertaintyRadius ?? 72);
    if (!bot._smokeSparkAimSpot ||
        bot._smokeSparkAimSpot.sparkId !== spark.id ||
        world.gameTime >= bot._smokeSparkAimSpot.expiresAt) {
        const offAng = rnd() * Math.PI * 2;
        const offDist = (0.18 + rnd() * 0.52) * (isAWP ? zoneRadius * 0.55 : zoneRadius * 0.68);
        bot._smokeSparkAimSpot = {
            sparkId: spark.id,
            x: spark.x + Math.cos(offAng) * offDist,
            y: spark.y + Math.sin(offAng) * offDist,
            expiresAt: world.gameTime + 0.55
        };
    }

    const approxX = bot._smokeSparkAimSpot.x;
    const approxY = bot._smokeSparkAimSpot.y;
    const sparkDist = Math.hypot(approxX - bot.x, approxY - bot.y);
    const baseSparkAng = Math.atan2(approxY - bot.y, approxX - bot.x);

    if (isAWP && bot.getCurrentClip() > 0 && (bot.awpBoltTimer || 0) <= 0 && !bot.isReloading) {
        recordSmokeSparkPunishTelemetry(bot, spark, cfg, "AWP_SPARK_SNIPE");
        bot.isScoped = true;
        bot.scopeLevel = sparkDist >= 460 ? 2 : 1;
        brakeBot(bot, dt);
        bot.angle = rotateTowardsDamped(bot.angle, baseSparkAng, 13.5, dt);
        if (Math.abs(normalizeAngle(baseSparkAng - bot.angle)) < 0.08 && Math.hypot(bot.vx || 0, bot.vy || 0) < 35) {
            performAttack(bot, approxX, approxY, false);
            bot._smokeSparkAimSpot = null;
            bot.smokeSpamCooldown = 1.4;
        }
        return true;
    }

    if (canShoot) {
        recordSmokeSparkPunishTelemetry(bot, spark, cfg, "SPRAY_SPARK");
        bot.smokeBurstTimer = (bot.smokeBurstTimer || 0) + dt;
        bot.smokeBurstCount = bot.smokeBurstCount || 0;

        // Keep spraying freely while enemy is still spraying in smoke (only stop if clip <= 4 or after enemy stops)
        const keepSpraying = enemyActivelySpraying ||
            (bot.smokeBurstCount < cfg.sprayBurstShots && bot.smokeBurstTimer <= 1.85);

        if (keepSpraying && bot.getCurrentClip() > 4) {
            const sweep = Math.sin(world.gameTime * 4.8 + (bot.weaveSeed || 0)) * (cfg.spraySpreadRad * 0.55);
            const aimAng = normalizeAngle(baseSparkAng + sweep);
            const aimX = bot.x + Math.cos(aimAng) * sparkDist;
            const aimY = bot.y + Math.sin(aimAng) * sparkDist;

            let strafeDir = bot.counterStrafeDir || 1;
            let strafeAng = aimAng + strafeDir * (Math.PI / 2);
            if (checkWallCollision(bot.x + Math.cos(strafeAng) * 30, bot.y + Math.sin(strafeAng) * 30, bot.radius + 3)) {
                if (world.gameTime >= (bot.strafeDirLockUntil || 0)) {
                    strafeDir = -strafeDir;
                    bot.counterStrafeDir = strafeDir;
                    bot.strafeDirLockUntil = world.gameTime + 0.35;
                }
                strafeAng = aimAng + strafeDir * (Math.PI / 2);
            }
            if (!checkWallCollision(bot.x + Math.cos(strafeAng) * 30, bot.y + Math.sin(strafeAng) * 30, bot.radius + 3)) {
                moveBotWithSliding(bot, strafeAng, 160, dt, false);
            } else {
                brakeBot(bot, dt);
            }

            bot.isCrouching = false;
            bot.angle = rotateTowardsDamped(bot.angle, aimAng, 12.0, dt);
            if ((bot.equipTimer || 0) <= 0 && Math.abs(normalizeAngle(aimAng - bot.angle)) < 0.24) {
                const clipBefore = bot.getCurrentClip();
                bot.isPrefiringProbe = true;
                performAttack(bot, aimX, aimY, false);
                bot.isPrefiringProbe = false;
                if (bot.getCurrentClip() < clipBefore) {
                    bot.smokeBurstCount++;
                }
            }
            return true;
        }

        bot.smokeBurstCount = 0;
        bot.smokeBurstTimer = 0;
        bot.smokeSpamCooldown = 0.85;
    }

    return false;
}

function tryLearnedUtilityLineup(bot, roundElapsed) {
    if (!bot || bot.isDead || hasUsableAWP(bot) || bot.executePhase === "PLANT_LOCK") return false;
    const lineup = getLearnedUtilityLineupForBot(bot, roundElapsed);
    if (!lineup) return false;

    const slotMap = { HEGRENADE: 4, SMOKE: 5, FLASH: 7, MOLOTOV: 8 };
    const errMap = { HEGRENADE: 115, SMOKE: 125, FLASH: 135, MOLOTOV: 110 };
    const dupMap = { HEGRENADE: 180, SMOKE: 210, FLASH: 250, MOLOTOV: 170 };
    const durMap = { HEGRENADE: 2.6, SMOKE: 5.2, FLASH: 2.3, MOLOTOV: 4.2 };
    const slotNum = slotMap[lineup.type];
    if (!slotNum) return false;

    bot._pendingUtilIntent = 'ENGAGE';
    bot._pendingLineupId = lineup.id;
    if (tryPlannedThrow(bot, lineup.type, slotNum, lineup.x, lineup.y, errMap[lineup.type], dupMap[lineup.type], durMap[lineup.type])) {
        claimLearnedUtilityLineup(bot.team, lineup.id);
        return true;
    }
    bot._pendingUtilIntent = null;
    bot._pendingLineupId = null;
    return false;
}

export function tryExecuteTacticalUtility(bot, dt, closestEnemy) {
    if (bot.pendingUtilityThrow || bot.postThrowHoldState) return false;
    if ((bot.blindTimer || 0) > 0.65) return false;
    if (isNearSpawn(bot.x, bot.y)) return false;
    if (bot.executePhase === "PLANT_LOCK") return false;
    const isCTRetakeActive = bot.team === "CT" && c4State.isPlanted;
    if (world.gameTime - (bot.lastUtilityThrowTime || -99) < (isCTRetakeActive ? 0.45 : 1.65)) return false;
    if (!bot.hasSmoke && !bot.hasHE && !bot.hasFlash && !bot.hasMolotov) return false;
    if (!closestEnemy && hasUrgentCloseAudioThreat(bot, 320, 0.95)) return false;

    // Immediate bomb-defuse smoke, blocking-fire extinguish, proactive AWP counter-smoke & CT retake utility bypass the slow search throttle
    if (trySmokeDefuse(bot)) return true;
    if (!closestEnemy && tryExtinguishFireChoke(bot)) return true;
    if (!closestEnemy && !c4State.isPlanted && tryProactiveAWPDangerSmoke(bot, getRoundElapsed())) return true;
    if (isCTRetakeActive && !closestEnemy && tryCTRetakeUtility(bot)) return true;
    if (bot.team === "T" && !c4State.isPlanted &&
        (pincerState.phase === "UTIL_EXEC" || getTCallerDirective(bot)?.role === "ATTACK_STAGE") &&
        tryTUnifiedExecuteUtility(bot)) return true;
    // During Sixth Sense, kill wall-clear enemies (including inside smoke) immediately instead of pulling a grenade pin
    if (closestEnemy && !closestEnemy.isDead && !closestEnemy.isApocalypseClone &&
        (apocalypseState.sixthSenseUntilByTeam?.[bot.team] || 0) > world.gameTime &&
        getMapLineOfSight(bot.x, bot.y, closestEnemy.x, closestEnemy.y)) {
        return false;
    }

    if (bot.team === "T" && !c4State.isPlanted && tryTMidControlUtility(bot)) return true;
    if ((bot.utilitySearchCooldown || 0) > 0) return false;
    bot.utilitySearchCooldown = 0.26 + rnd() * 0.14;

    const roundElapsed = getRoundElapsed();
    const fastExecute = bot.team === "T" && isTFastExecuteActive(bot.assignedSite || "A");
    const deducedAWP = getDeducedAWPTarget(bot.team, bot.x, bot.y, 2400);

    if (deducedAWP && tryCounterAWPUtility(bot, deducedAWP, true)) {
        return true;
    }

    // Long-range (>850px) direct-LOS gunfire or bullet flyby: drop a screening smoke 240-440px ahead on the sightline
    if (!closestEnemy && bot.hasSmoke && !hasUsableAWP(bot) && !isInsideSmoke(bot.x, bot.y, 14)) {
        let longThreat = null;
        const s = bot.lastHeardSound;
        if (s && (s.type === "firing_trace" || s.type === "visual") &&
            (world.gameTime - s.time) <= 2.2 &&
            (!s.shooter || (!s.shooter.isDead && s.shooter.team !== bot.team))) {
            const dS = Math.hypot(s.x - bot.x, s.y - bot.y);
            if (dS > 850 && dS <= 2400 && getLineOfSight(bot.x, bot.y, s.x, s.y)) {
                longThreat = { x: s.x, y: s.y };
            }
        } else if (bot._longRangeFlybyThreat && world.gameTime < bot._longRangeFlybyThreat.until &&
            getLineOfSight(bot.x, bot.y, bot._longRangeFlybyThreat.x, bot._longRangeFlybyThreat.y)) {
            longThreat = bot._longRangeFlybyThreat;
        }

        if (longThreat) {
            const toThreatAng = Math.atan2(longThreat.y - bot.y, longThreat.x - bot.x);
            for (const step of [340, 240, 440]) {
                const sx = bot.x + Math.cos(toThreatAng) * step;
                const sy = bot.y + Math.sin(toThreatAng) * step;
                if (checkWallCollision(sx, sy, 14) || !getMapLineOfSight(bot.x, bot.y, sx, sy)) continue;
                if (tryPlannedThrow(bot, "SMOKE", 5, sx, sy, 150, 220, 5.5)) {
                    return true;
                }
            }
        }
    }

    const visibleSpark = getVisibleSmokeFireSpark(bot);
    if (visibleSpark && trySmokeSparkContainmentUtility(bot, visibleSpark)) {
        return true;
    }

    if (tryProactiveAWPDangerSmoke(bot, roundElapsed)) {
        return true;
    }

    const activeRoleNow = bot.team === "CT"
        ? getCTCallerDirective(bot)?.role
        : getTCallerDirective(bot)?.role;
    const inUrgentCallerSwing = bot.team === "T"
        ? Boolean(
            activeRoleNow === "PLANT_PUSH" ||
            activeRoleNow === "PROTECT_CARRIER" ||
            activeRoleNow === "PIVOT_ROTATE" ||
            activeRoleNow === "DROP_GRAB" ||
            activeRoleNow === "POST_PLAY_TIME" ||
            activeRoleNow?.startsWith("DEFUSE_")
        )
        : Boolean(
            activeRoleNow === "TEAM_SAVE" ||
            activeRoleNow === "COVER_DEFUSER" ||
            activeRoleNow === "FALL_BACK_WAIT" ||
            activeRoleNow === "PINCH_SWING" ||
            activeRoleNow === "COLLAPSE_HELP" ||
            activeRoleNow === "FIRE_SUPPRESS_HOLD" ||
            activeRoleNow === "RETAKE_SWING" ||
            activeRoleNow === "RETAKE_FLOOD" ||
            activeRoleNow === "DEFUSE_OBJECTIVE" ||
            activeRoleNow?.startsWith("AWP_ATTACK_")
        );

    // Variance-aware counter-engage pre-throw (yields when Caller is running a live collapse/pinch/cover swing)
    if (!closestEnemy && !inUrgentCallerSwing && tryEvoCounterEngageUtility(bot, roundElapsed)) {
        return true;
    }

    // Consequence-verified player utility lineups (yields during urgent Caller swings)
    if (!closestEnemy && !inUrgentCallerSwing && tryLearnedUtilityLineup(bot, roundElapsed)) {
        return true;
    }

    if (bot.team === "T" && !c4State.isPlanted && !fastExecute && roundElapsed < 11.5 && bot.x < 760 && !closestEnemy) {
        return false;
    }

    if (!closestEnemy && bot.lastHeardSound && (world.gameTime - bot.lastHeardSound.time < 2.2)) {
        const sDist = Math.hypot(bot.lastHeardSound.x - bot.x, bot.lastHeardSound.y - bot.y);
        const sAng = Math.atan2(bot.lastHeardSound.y - bot.y, bot.lastHeardSound.x - bot.x);
        if (sDist <= 450 && Math.abs(normalizeAngle(sAng - bot.angle)) > (85 * Math.PI / 180)) {
            return false;
        }
    }

    if (trySmokeDefuse(bot)) return true;
    if (tryExtinguishFireChoke(bot)) return true;
    if (tryPostPlantDenial(bot)) return true;
    if (!closestEnemy && tryFlushSuspiciousSpot(bot)) return true;
    if (tryEvoDisengageUtility(bot, closestEnemy)) return true;

    if (bot.health < 35 && closestEnemy && bot.hasSmoke) {
        const midX = (bot.x + closestEnemy.x) * 0.5;
        const midY = (bot.y + closestEnemy.y) * 0.5;
        if (tryPlannedThrow(bot, "SMOKE", 5, midX, midY, 110, 180, 4.0)) {
            return true;
        }
    }

    // Proactive Bombsite Attack & Retake Utility (when attacking or retaking a bombsite nearby)
    const utilEvoCfg = getEffectiveUtilityConfig(bot);
    if (!closestEnemy && !hasUsableAWP(bot)) {
        if (bot.team === "CT" && c4State.isPlanted &&
            Math.hypot(c4State.plantX - bot.x, c4State.plantY - bot.y) <= 780 &&
            getBotRoundRoll(bot, 'retakeUtil') <= utilEvoCfg.siteRetakeUtilBias) {
            if (tryCTRetakeUtility(bot)) return true;
        } else if (bot.team === "T" && !c4State.isPlanted && roundElapsed >= 5.5 &&
            getBotRoundRoll(bot, 'attackUtil') <= utilEvoCfg.siteAttackUtilBias) {
            const tgtKey = bot.assignedSite === "B" ? "B" : "A";
            const tgtRect = tgtKey === "B" ? MAP.siteB : MAP.siteA;
            const dSite = tgtRect ? Math.hypot(tgtRect.safeSpot.x - bot.x, tgtRect.safeSpot.y - bot.y) : Infinity;
            if (dSite >= 165 && dSite <= 740) {
                const alliesInSite = world.livingT.some(t => t && !t.isDead && isStrictlyInsideSite(t.x, t.y, tgtRect));
                if (bot.hasSmoke) {
                    const cutoffs = T_EXECUTE_CUTOFF_SMOKES[tgtKey] || [];
                    for (let i = 0; i < cutoffs.length; i++) {
                        if (tryPlannedThrow(bot, "SMOKE", 5, cutoffs[i].x, cutoffs[i].y, 120, 210, 5.5)) return true;
                    }
                }
                if (!alliesInSite && (bot.hasMolotov || bot.hasHE)) {
                    const pockets = (T_EXECUTE_MOLOTOV_POCKETS[tgtKey] || T_EXECUTE_MOLOTOV_POCKETS.A)
                        .slice()
                        .sort((a, b) => Math.hypot(a.x - bot.x, a.y - bot.y) - Math.hypot(b.x - bot.x, b.y - bot.y));
                    for (let i = 0; i < pockets.length; i++) {
                        if (isSectorRecentlyCleared("T", pockets[i].x, pockets[i].y, 150)) continue;
                        if (bot.hasMolotov && tryPlannedThrow(bot, "MOLOTOV", 8, pockets[i].x, pockets[i].y, 100, 165, 4.0)) return true;
                        if (bot.hasHE && tryPlannedThrow(bot, "HEGRENADE", 4, pockets[i].x, pockets[i].y, 105, 175, 2.5)) return true;
                    }
                }
                if (!alliesInSite && bot.hasFlash) {
                    const fx = tgtRect.safeSpot.x;
                    const fy = tgtRect.safeSpot.y;
                    const allyAhead = world.livingT.some(m => m !== bot && !m.isDead && Math.hypot(m.x - fx, m.y - fy) < 240);
                    if (!allyAhead && tryPlannedThrow(bot, "FLASH", 7, fx, fy, 135, 260, 2.2)) return true;
                }
            }
        }
    }

    if (tryFastExecuteUtilityDump(bot)) return true;

    // Tiered Cover & Open-Space Utility Discipline
    const exposingThreat = !fastExecute ? getExposingThreatForUtility(bot, closestEnemy) : null;
    if (exposingThreat) {
        const hasLiveShooter = Boolean(closestEnemy && !closestEnemy.isDead);

        // 1. Suspected threat only (no live enemy in sight yet): throw immediately from current position
        if (!hasLiveShooter) {
            if (tryCTRetakeUtility(bot)) return true;
            if (tryFlushSuspiciousSpot(bot)) return true;
            if (tryTBombsiteExecuteMolotov(bot)) return true;
            if (tryMolotovHEFollowup(bot)) return true;
            if (trySupportSetpieceUtility(bot)) return true;
            if (tryTProactivePeekUtility(bot, roundElapsed)) return true;
            if (tryCTChokeDenial(bot, roundElapsed)) return true;
            if (tryTBreachUtility(bot)) return true;
            return false;
        }

        // 2. Live shooter visible: tuck behind nearby wall cover first if it actually breaks LOS
        const coverPt = findTacticalCover(bot, exposingThreat.x, exposingThreat.y);
        const hasRealWallCover = world.gameTime >= (bot.utilityCoverCooldownUntil || 0) &&
            Math.hypot(coverPt.x - bot.x, coverPt.y - bot.y) > 16 &&
            !checkWallCollision(coverPt.x, coverPt.y, bot.radius) &&
            !getLineOfSight(coverPt.x, coverPt.y, exposingThreat.x, exposingThreat.y);

        if (hasRealWallCover) {
            bot.utilityCoverCooldownUntil = world.gameTime + 2.8;
            bot.utilityCoverRetreat = {
                x: coverPt.x,
                y: coverPt.y,
                threatX: exposingThreat.x,
                threatY: exposingThreat.y,
                expiresAt: world.gameTime + 1.1
            };
            return false;
        }

        // 3. Truly open area (no cover nearby): allow Smoke/Flash only outside safe distance (tightened when requireCoverUnderFire is active)
        const liveDist = Math.hypot(closestEnemy.x - bot.x, closestEnemy.y - bot.y);
        const minOpenThrowDist = utilEvoCfg.requireCoverUnderFire ? 355 : 265;
        if (liveDist >= minOpenThrowDist) {
            if (bot.hasSmoke && liveDist <= 850) {
                const screenX = (bot.x + closestEnemy.x) * 0.5;
                const screenY = (bot.y + closestEnemy.y) * 0.5;
                if (tryPlannedThrow(bot, "SMOKE", 5, screenX, screenY, 120, 200, 4.5)) {
                    return true;
                }
            }
            if (bot.hasFlash && liveDist <= 750) {
                if (tryPlannedThrow(bot, "FLASH", 7, closestEnemy.x, closestEnemy.y, 135, 250, 2.2)) {
                    return true;
                }
            }
        }
        return false;
    }

    if (tryCTRetakeUtility(bot)) return true;
    // Dynamic danger zones & site execute denials always outrank static fixed-point throws
    if (tryFlushSuspiciousSpot(bot)) return true;
    if (tryTBombsiteExecuteMolotov(bot)) return true;
    if (tryMolotovHEFollowup(bot)) return true;
    if (trySupportSetpieceUtility(bot)) return true;
    if (tryTProactivePeekUtility(bot, roundElapsed)) return true;
    if (tryCTChokeDenial(bot, roundElapsed)) return true;
    if (tryTBreachUtility(bot)) return true;

    if (closestEnemy || (bot.lastHeardSound && (world.gameTime - bot.lastHeardSound.time < 3.5))) {
        const isPassiveHolder = (bot.team === "CT" && !c4State.isPlanted) || (bot.team === "T" && c4State.isPlanted);
        const wasRecentlyDamaged = bot.lastHitBy && !bot.lastHitBy.isDead && (world.gameTime - (bot.lastHitTime || -99) < 2.0);
        if (isPassiveHolder && !closestEnemy && !wasRecentlyDamaged && !(bot.team === "T" && c4State.isBeingDefused)) {
            return false;
        }

        const isAWP = hasUsableAWP(bot);
        const rawThreatX = closestEnemy ? closestEnemy.x : bot.lastHeardSound.x;
        const rawThreatY = closestEnemy ? closestEnemy.y : bot.lastHeardSound.y;
        const soundType = bot.lastHeardSound?.type;

        if (isAWP && closestEnemy && getMapLineOfSight(bot.x, bot.y, closestEnemy.x, closestEnemy.y)) {
            return false;
        }

        let aimX = rawThreatX;
        let aimY = rawThreatY;
        const hasDirectSight = hasClearThrowTrajectory(bot.x, bot.y, rawThreatX, rawThreatY);

        if (isAWP && hasDirectSight) return false;

        if (!hasDirectSight) {
            // Never blind-throw grenades at muffled footsteps or distant AWP shots behind walls
            if (!closestEnemy && (soundType === "footstep" || soundType === "ripple")) {
                return false;
            }
            if (Math.hypot(rawThreatX - bot.x, rawThreatY - bot.y) > 900) {
                return false;
            }
            const cornerTarget = getCornerTossTarget(bot, rawThreatX, rawThreatY);
            if (cornerTarget) {
                aimX = cornerTarget.x;
                aimY = cornerTarget.y;
            } else {
                // Euclidean distance is a strict lower bound on walkable path length — skip A* if already > 560px
                if (Math.hypot(rawThreatX - bot.x, rawThreatY - bot.y) > 560) {
                    return false;
                }
                // No valid corner toss opening onto the threat -> only allow if enemy is actually nearby along walkable path
                const pathToSound = findGridPath(bot.x, bot.y, rawThreatX, rawThreatY, bot);
                const pts = [{ x: bot.x, y: bot.y }, ...pathToSound];
                let walkDist = 0;
                for (let p = 0; p < pts.length - 1; p++) {
                    walkDist += Math.hypot(pts[p + 1].x - pts[p].x, pts[p + 1].y - pts[p].y);
                }
                if (pathToSound.length === 0 || walkDist > 560) {
                    return false;
                }
            }
        }

        const threatDist = Math.hypot(aimX - bot.x, aimY - bot.y);
        if (bot.team === "T" && !c4State.isPlanted && roundElapsed < 11.5 && aimX < 920 && !closestEnemy) {
            return false;
        }

        const teammates = bot.team === "CT" ? world.livingCT : world.livingT;
        if (teammates.some(t => Math.hypot(t.x - aimX, t.y - aimY) < 170)) return false;

        const targetWounded = closestEnemy && closestEnemy.health <= 40;
        const targetIsReloading = closestEnemy && closestEnemy.isReloading;
        const isSniperThreat = closestEnemy && (closestEnemy.getEquippedKey() === "AWP" || closestEnemy.getWeapon().category === "sniper");
        const inCornerCover = !hasDirectSight;
        const soundAge = bot.lastHeardSound ? (world.gameTime - bot.lastHeardSound.time) : 999;
        const isRushingFootsteps = bot.lastHeardSound && bot.lastHeardSound.type === "footstep" && soundAge < 1.2;

        const livingEnemies = bot.team === "CT" ? world.livingT : world.livingCT;
        const isClusterTarget = livingEnemies.filter(e => Math.hypot(e.x - aimX, e.y - aimY) < 220).length >= 2;
        const matePlantingNearby = teammates.some(e => e.executePhase === "PLANT_LOCK" && Math.hypot(e.x - bot.x, e.y - bot.y) < 300);

        const utilityWeights = [];

        if (bot.hasMolotov && (inCornerCover || matePlantingNearby) && threatDist > 180 && threatDist < 600) {
            let score = 45;
            if (inCornerCover) score += 65;
            if (matePlantingNearby) score += 70;
            if (isSniperThreat && inCornerCover) score += 45;
            utilityWeights.push({ type: "MOLOTOV", slot: 8, score, maxErr: 95, claimRad: 190, dur: 2.5 });
        }

        if (bot.hasHE && threatDist > 150 && threatDist < 750) {
            let score = 35;
            if (isClusterTarget) score += 80;
            if (targetWounded && inCornerCover) score += 75;
            else if (targetWounded) score += 50;
            if (targetIsReloading) score += 60;
            if (isRushingFootsteps && threatDist < 500) score += 45;
            utilityWeights.push({ type: "HEGRENADE", slot: 4, score, maxErr: 100, claimRad: 190, dur: 2.5 });
        }

        const isFlashSafeDist = !hasDirectSight || threatDist >= 260;
        if (bot.hasFlash && threatDist > 160 && threatDist < 750 && isFlashSafeDist) {
            let score = 30;
            if (inCornerCover && threatDist < 420) score += 65;
            if (isSniperThreat && hasDirectSight && threatDist > 320) score += 75;
            if (bot.health < 40 && closestEnemy && hasDirectSight) score += 60;
            if (hasDirectSight && threatDist > 280 && threatDist < 550) score += 45;
            utilityWeights.push({ type: "FLASH", slot: 7, score, maxErr: 120, claimRad: 220, dur: 2.2 });
        }

        if (!isAWP && bot.hasSmoke && threatDist > 200 && threatDist < 850) {
            let score = 35;
            if (hasDirectSight && threatDist > 260) score += 45;
            if (isSniperThreat && threatDist > 360 && hasDirectSight) score += 80;
            if (bot.health < 35 && closestEnemy) score += 70;
            if (c4State.isPlanted && bot.team === "T" && hasDirectSight) score += 55;
            if (isRushingFootsteps && threatDist > 240) score += 65;
            utilityWeights.push({ type: "SMOKE", slot: 5, score, maxErr: 110, claimRad: 210, dur: 4.5 });
        }

        if (utilityWeights.length > 0) {
            utilityWeights.sort((a, b) => b.score - a.score);
            const chosen = utilityWeights[0];
            const realThreat = !hasDirectSight ? { x: rawThreatX, y: rawThreatY } : null;
            if (chosen.score >= 45 && tryPlannedThrow(bot, chosen.type, chosen.slot, aimX, aimY, chosen.maxErr, chosen.claimRad, chosen.dur, realThreat)) {
                return true;
            }
        }
    }

    return false;
}

export function deployAntiAWPFlash(bot, threatX, threatY) {
    if (!bot.hasFlash) return false;
    return tryPlannedThrow(bot, "FLASH", 7, threatX, threatY, 135, 260, 2.4);
}

export function tryCounterAWPUtility(bot, awpPos, isSelfProtection = false) {
    if (!bot || bot.isDead || !awpPos || bot.pendingUtilityThrow) return false;
    if (world.gameTime < (bot._antiAWPCheckUntil || 0)) return false;
    if (world._antiAWPFrameTick !== world.gameTime) {
        world._antiAWPFrameTick = world.gameTime;
        world._antiAWPFrameCount = 0;
    }
    if ((world._antiAWPFrameCount || 0) >= 3) return false;
    world._antiAWPFrameCount++;
    if (isNearSpawn(bot.x, bot.y)) return false;
    if (bot.executePhase === "PLANT_LOCK") return false;
    if (bot.getEquippedKey() === "AWP") return false;
    if (world.gameTime - (bot.lastUtilityThrowTime || -99) < 1.65) return false;
    if (!bot.hasFlash && !bot.hasMolotov && !bot.hasHE && !bot.hasSmoke) return false;
    bot._antiAWPCheckUntil = world.gameTime + 0.55 + rnd() * 0.25;

    const dist = Math.hypot(awpPos.x - bot.x, awpPos.y - bot.y);
    const maxAWPRange = bot.hasSmoke ? 2400 : 850;
    if (dist < 140 || dist > maxAWPRange) return false;
    const hasDirectLOS = getMapLineOfSight(bot.x, bot.y, awpPos.x, awpPos.y);
    const canThrowImmediateScreenOrBlind = bot.hasSmoke || (bot.hasFlash && dist >= 220 && dist <= 850);

    // Only step into cover first pre-plant if exposed in direct LOS without an immediate smoke or flashbang
    if (!c4State.isPlanted && hasDirectLOS && !canThrowImmediateScreenOrBlind && !isSelfProtection && !isInsideSmoke(bot.x, bot.y, 12) &&
        world.gameTime >= (bot.utilityCoverCooldownUntil || 0)) {
        const coverPt = findTacticalCover(bot, awpPos.x, awpPos.y);
        if (Math.hypot(coverPt.x - bot.x, coverPt.y - bot.y) > 16 && !checkWallCollision(coverPt.x, coverPt.y, bot.radius)) {
            bot.utilityCoverCooldownUntil = world.gameTime + 2.8;
            bot.utilityCoverRetreat = {
                x: coverPt.x,
                y: coverPt.y,
                threatX: awpPos.x,
                threatY: awpPos.y,
                expiresAt: world.gameTime + 1.1
            };
            return false;
        }
    }

    const teammates = bot.team === "CT" ? world.livingCT : world.livingT;
    const allyNearNest = teammates.some(m => m && !m.isDead && Math.hypot(m.x - awpPos.x, m.y - awpPos.y) < 155);

    // Strict purpose separation: AWP_PREVENT / self-crossing -> BLOCK_VISION (Smoke/Flash); AWP_ATTACK nest flush -> ZONE_OUT (Molotov/HE)
    const awpLockMode = world.awpClusterLocks?.[bot.team]?.mode;
    const purpose = (isSelfProtection || awpLockMode === "AWP_PREVENT" || dist > 680)
        ? "BLOCK_VISION"
        : "ZONE_OUT";
    const rankedKeys = getRankedUtilitiesForPurpose(bot, purpose, dist);
    if (rankedKeys.length === 0) return false;

    for (let i = 0; i < rankedKeys.length; i++) {
        const wepKey = rankedKeys[i];
        bot._pendingUtilIntent = purpose;

        if (wepKey === "SMOKE" && dist >= 160 && dist <= 2400) {
            const crossAnchor = (bot.currentPath && bot.currentPath.length > 0 && !getMapLineOfSight(bot.x, bot.y, awpPos.x, awpPos.y))
                ? bot.currentPath[0]
                : { x: bot.x, y: bot.y };
            const laneDist = Math.hypot(awpPos.x - crossAnchor.x, awpPos.y - crossAnchor.y);
            const toAWPAng = Math.atan2(awpPos.y - crossAnchor.y, awpPos.x - crossAnchor.x);
            const smokeTargets = laneDist > 420
                ? [Math.min(laneDist * 0.45, 350), Math.min(laneDist * 0.30, 240), Math.min(laneDist * 0.60, 460)].map(step => ({
                    x: crossAnchor.x + Math.cos(toAWPAng) * step,
                    y: crossAnchor.y + Math.sin(toAWPAng) * step
                }))
                : [{ x: awpPos.x, y: awpPos.y }];

            for (let sIdx = 0; sIdx < smokeTargets.length; sIdx++) {
                const st = smokeTargets[sIdx];
                if (checkWallCollision(st.x, st.y, 14) || isUtilityTargetClaimed(bot.team, st.x, st.y, "SMOKE", 210)) continue;
                const plan = solveBotUtilityThrow(bot, "SMOKE", st.x, st.y, 165);
                if (plan) {
                    claimUtilityTarget(bot.team, st.x, st.y, "SMOKE", 4.5);
                    if (executeBotGrenadeThrow(bot, 5, plan.aimX, plan.aimY, plan.isExtended, plan.landingSpot)) return true;
                }
            }
        } else if (wepKey === "FLASH" && dist >= 220 && dist <= 850) {
            if (!isUtilityTargetClaimed(bot.team, awpPos.x, awpPos.y, "FLASH", 260)) {
                const plan = solveBotUtilityThrow(bot, "FLASH", awpPos.x, awpPos.y, 135);
                if (plan) {
                    claimUtilityTarget(bot.team, awpPos.x, awpPos.y, "FLASH", 2.4);
                    if (executeBotGrenadeThrow(bot, 7, plan.aimX, plan.aimY, plan.isExtended, plan.landingSpot)) return true;
                }
            }
        } else if (wepKey === "MOLOTOV" && !allyNearNest && dist >= 170 && dist <= 680) {
            if (!isUtilityTargetClaimed(bot.team, awpPos.x, awpPos.y, "MOLOTOV", 160)) {
                const plan = solveBotUtilityThrow(bot, "MOLOTOV", awpPos.x, awpPos.y, 135);
                if (plan) {
                    claimUtilityTarget(bot.team, awpPos.x, awpPos.y, "MOLOTOV", 4.0);
                    if (executeBotGrenadeThrow(bot, 8, plan.aimX, plan.aimY, plan.isExtended, plan.landingSpot)) return true;
                }
            }
        } else if (wepKey === "HEGRENADE" && !allyNearNest && dist >= 160 && dist <= 750) {
            if (!isUtilityTargetClaimed(bot.team, awpPos.x, awpPos.y, "HEGRENADE", 165)) {
                const plan = solveBotUtilityThrow(bot, "HEGRENADE", awpPos.x, awpPos.y, 135);
                if (plan) {
                    claimUtilityTarget(bot.team, awpPos.x, awpPos.y, "HEGRENADE", 2.5);
                    if (executeBotGrenadeThrow(bot, 4, plan.aimX, plan.aimY, plan.isExtended, plan.landingSpot)) return true;
                }
            }
        }
        bot._pendingUtilIntent = null;
    }
    return false;
}