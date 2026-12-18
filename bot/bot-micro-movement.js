/* ==========================================================================
   BOT MICRO MOVEMENT — COVER, OFF-ANGLES, A-D FOOTWORK & HEAD ORIENTATION
   ========================================================================== */
import {
    world,
    matchState,
    c4State,
    getDifficultyConfig,
    FIXED_VISION_RANGE,
    FOOTSTEP_LISTEN_RADIUS,
    TORSO_RADIUS,
    rnd,
    normalizeAngle,
    rotateTowardsDamped
} from '../state.js';
import {
    MAP,
    TACTICAL_CORNERS,
    SITE_PATROL_POINTS,
    isNearSpawn,
    isStrictlyInsideSite,
    isInsideExpandedSite
} from '../js-map-physics/dedust2map.js';
import {
    checkWallCollision,
    ejectFromWall,
    getMapLineOfSight,
    getLineOfSight,
    getRayObstacleEndpoint,
    hasBodyClearance,
    isInsideSmoke,
    getCollisionNormal,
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
import {
    isPointVisibleToBot,
    getRelevantSuspiciousSpot,
    getCornerPeekPrefireTarget,
    isSectorRecentlyCleared,
    getDeducedAWPTarget,
    isExposedToLongAWPSightline,
    getConnectedSmokeCluster,
    isPointInSmokeCluster
} from './bot-sensor.js';
import {
    getBotRoleGenes,
    evaluateEmergentAction,
    getDiscoveredOffAngleForBot,
    getEvoSpotCounterplay,
    onEvoSpotCounterplayStart,
    getEffectiveRearAwarenessConfig,
    onEvoRearCheckState,
    onEvoRetakeStageTick,
    shouldBotHoldOutsideSmoke,
    shouldBotAvoidSmokeCover,
    getEffectiveTSmokeBreakConfig,
    shouldEvacuateSmokeNow,
    getPersistentDangerSpotsForBot
} from './bot-evolution.js';
import {
    getCTCallerDirective,
    getTCallerDirective,
    isHarmlessCourtyardMidSpam,
    getCTRetakePreAimTarget,
    isTSquadOccupyingSite,
    isTReadyToPlantAtSite,
    isTFastExecuteActive
} from './bot-macro.js';
import {
    isUtilityTargetClaimed,
    claimUtilityTarget,
    solveBotUtilityThrow,
    executeBotGrenadeThrow,
    tryCounterAWPUtility
} from './bot-utility.js';
import {
    hasAWPScopeLineClearance,
    getDesiredAWPScopeLevel
} from './bot-micro-combat.js';
function hasUsableAWP(bot) {
    if (!bot || bot.primaryKey !== "AWP") return false;
    const clip = bot.clips ? (bot.clips["AWP"] || 0) : 0;
    const reserve = bot.reserves ? (bot.reserves["AWP"] || 0) : 0;
    return (clip + reserve) > 0;
}

/* ==========================================================================
   PATROL VISION, COVER & CROSSFIRE ANGLES
   ========================================================================== */
export function updatePatrolVision(bot, baseAngle, dt) {
    bot.patrolBaseAngle = baseAngle;
    const isPostPlantT = c4State.isPlanted && bot.team === "T";

    if (bot.patrolNextInterval === undefined) {
        bot.patrolNextInterval = isPostPlantT ? (1.35 + rnd() * 0.95) : (0.65 + rnd() * 1.0);
    }

    bot.patrolTimer += dt;
    if (bot.patrolTimer >= bot.patrolNextInterval) {
        bot.patrolTimer = 0;

        if (isPostPlantT) {
            bot.patrolNextInterval = 1.35 + rnd() * 0.95;
            bot.patrolScanDir = -(bot.patrolScanDir || (bot.id % 2 === 0 ? 1 : -1));
            bot.patrolSweepCount = (bot.patrolSweepCount || 0) + 1;

            if (bot.isMoving) {
                bot.patrolScanAngle = bot.patrolScanDir * ((6 + rnd() * 5) * Math.PI / 180);
            } else {
                bot.patrolScanAngle = bot.patrolScanDir * ((12 + rnd() * 8) * Math.PI / 180);
            }
        } else {
            bot.patrolNextInterval = bot.isMoving ? (0.8 + rnd() * 1.1) : (0.55 + rnd() * 1.0);
            if (bot.isMoving) {
                bot.patrolScanAngle = (rnd() - 0.5) * (24 * Math.PI / 180);
            } else {
                const isWideCheck = rnd() < 0.25;
                const sweepSpread = isWideCheck ? (96 * Math.PI / 180) : (58 * Math.PI / 180);
                bot.patrolScanAngle = (rnd() - 0.5) * sweepSpread;
            }
        }
    }

    const maxOffset = isPostPlantT
        ? (bot.isMoving ? (14 * Math.PI / 180) : (40 * Math.PI / 180))
        : (bot.isMoving ? (14 * Math.PI / 180) : (48 * Math.PI / 180));
    const clampedScan = Math.max(-maxOffset, Math.min(maxOffset, bot.patrolScanAngle || 0));
    const targetFacing = normalizeAngle(bot.patrolBaseAngle + clampedScan);
    const turnSpeed = isPostPlantT ? 4.2 : (bot.isMoving ? 5.8 : 4.8);
    bot.angle = rotateTowardsDamped(bot.angle, targetFacing, turnSpeed, dt);
}

export function getSitePatrolDestination(bot, siteKey) {
    const points = SITE_PATROL_POINTS[siteKey] || SITE_PATROL_POINTS.A;
    const siteChanged = bot.patrolSiteKey !== siteKey;
    if (siteChanged || !bot.patrolTargetPt || Math.hypot(bot.patrolTargetPt.x - bot.x, bot.patrolTargetPt.y - bot.y) < 55) {
        const candidates = points.filter(p => siteChanged || !bot.patrolTargetPt || Math.hypot(p.x - bot.patrolTargetPt.x, p.y - bot.patrolTargetPt.y) > 40);
        bot.patrolTargetPt = candidates[Math.floor(rnd() * candidates.length)] || points[0];
        bot.patrolSiteKey = siteKey;
    }
    return bot.patrolTargetPt;
}

function snapCoverPointToWall(x, y, radius, threatX, threatY, hugGap = 7.0) {
    const safeGap = Math.max(6.5, hugGap);
    if (checkWallCollision(x, y, radius + safeGap)) return null;

    let bestWallAng = null;
    let bestWallDist = 140;
    for (let a = 0; a < Math.PI * 2; a += Math.PI / 8) {
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        for (let d = 8; d <= bestWallDist; d += 8) {
            if (checkWallCollision(x + ca * d, y + sa * d, radius)) {
                if (d < bestWallDist) {
                    bestWallDist = d;
                    bestWallAng = a;
                }
                break;
            }
        }
    }

    if (bestWallAng === null) return null;

    const ca = Math.cos(bestWallAng);
    const sa = Math.sin(bestWallAng);
    let lo = 0;
    let hi = bestWallDist;
    for (let iter = 0; iter < 5; iter++) {
        const mid = (lo + hi) * 0.5;
        if (checkWallCollision(x + ca * mid, y + sa * mid, radius + safeGap)) {
            hi = mid;
        } else {
            lo = mid;
        }
    }

    const hugged = { x: x + ca * lo, y: y + sa * lo };
    if (getLineOfSight(hugged.x, hugged.y, threatX, threatY)) return null;
    return hugged;
}

function isBotInTwinEngageContext(bot, threatPos = null) {
    if (!bot) return false;
    const callerRole = bot.team === "CT"
        ? getCTCallerDirective(bot)?.role
        : getTCallerDirective(bot)?.role;
    if (callerRole === "PINCH_SWING" ||
        callerRole === "COLLAPSE_HELP" ||
        callerRole === "AWP_ATTACK_PINCH" ||
        callerRole === "AWP_PINCH" ||
        callerRole === "PROTECT_CARRIER" ||
        callerRole === "ATTACK_EXECUTE" ||
        callerRole === "DROP_ESCORT" ||
        callerRole === "DROP_HUNT" ||
        callerRole === "RETAKE_SWING" ||
        callerRole === "RETAKE_FLOOD" ||
        callerRole === "COVER_DEFUSER" ||
        callerRole?.startsWith("DEFUSE_")) {
        return true;
    }
    if (bot.tradeTarget && !bot.tradeTarget.isDead && (bot.tradeTimer || 0) > 0) return true;
    if (bot.targetEnemy && !bot.targetEnemy.isDead) return true;
    if (threatPos && Math.hypot(threatPos.x - bot.x, threatPos.y - bot.y) <= 420) return true;
    return false;
}

export function findTacticalCover(bot, threatX, threatY) {
    const rad = bot.radius || TORSO_RADIUS;
    const tcCache = bot._tacticalCoverCache;
    if (tcCache && world.gameTime < tcCache.until &&
        Math.hypot(tcCache.threatX - threatX, tcCache.threatY - threatY) < 130 &&
        Math.hypot(tcCache.pos.x - bot.x, tcCache.pos.y - bot.y) <= 240 &&
        !checkWallCollision(tcCache.pos.x, tcCache.pos.y, rad + 2) &&
        !getLineOfSight(tcCache.pos.x, tcCache.pos.y, threatX, threatY) &&
        !world.firePatches.some(f => f.life > 0.45 && Math.hypot(f.x - tcCache.pos.x, f.y - tcCache.pos.y) < f.radius + rad + 16)) {
        return tcCache.pos;
    }
    const teammates = (bot.team === "CT" ? world.livingCT : world.livingT).filter(m => m && m !== bot && !m.isDead);
    const twinEngage = isBotInTwinEngageContext(bot, { x: threatX, y: threatY });
    const softBodyRad = twinEngage ? 68 : 125;
    const softClaimRad = twinEngage ? 76 : 140;
    const softPenaltyScale = twinEngage ? 2.2 : 4.4;

    let bestCover = null;
    let bestScore = -Infinity;

    const scoreCoverCandidate = (cx, cy, dist, cornerBonus = 0) => {
        let score = cornerBonus - dist;
        for (let i = 0; i < teammates.length; i++) {
            const mate = teammates[i];
            const dBody = Math.hypot(cx - mate.x, cy - mate.y);
            if (dBody < 46) score -= 500;
            else if (dBody < softBodyRad) score -= (softBodyRad - dBody) * softPenaltyScale;

            const claim = mate.kiteBaitState?.anchor || mate._claimedMoveDest;
            if (claim) {
                const dClaim = Math.hypot(cx - claim.x, cy - claim.y);
                if (dClaim < 46) score -= 420;
                else if (dClaim < softClaimRad) score -= (softClaimRad - dClaim) * softPenaltyScale;
            }
        }
        if (score > bestScore) {
            bestScore = score;
            bestCover = { x: cx, y: cy };
        }
    };

    // 1. Score hidden tactical corners within 340 px
    for (let i = 0; i < TACTICAL_CORNERS.length; i++) {
        const c = TACTICAL_CORNERS[i];
        const d = Math.hypot(c.x - bot.x, c.y - bot.y);
        if (d >= 340) continue;
        if (!hasBodyClearance(bot.x, bot.y, c.x, c.y, rad)) continue;
        if (getLineOfSight(c.x, c.y, threatX, threatY)) continue;

        scoreCoverCandidate(c.x, c.y, d, 24);
    }

    // 2. Scan local walls/pillars within 240 px
    for (let a = 0; a < Math.PI * 2; a += Math.PI / 8) {
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        for (let step = 45; step <= 240; step += 45) {
            const sx = Math.max(60, Math.min(MAP.width - 60, bot.x + ca * step));
            const sy = Math.max(60, Math.min(MAP.height - 60, bot.y + sa * step));
            if (checkWallCollision(sx, sy, rad + 2)) break;
            if (!hasBodyClearance(bot.x, bot.y, sx, sy, rad)) break;
            if (getLineOfSight(sx, sy, threatX, threatY)) continue;

            scoreCoverCandidate(sx, sy, step, 0);
            break;
        }
    }

    let resolvedCover;
    if (bestCover) {
        const hugged = snapCoverPointToWall(bestCover.x, bestCover.y, rad, threatX, threatY, 7.0);
        resolvedCover = (hugged && hasBodyClearance(bot.x, bot.y, hugged.x, hugged.y, rad)) ? hugged : bestCover;
    } else {
        const awayAngle = Math.atan2(bot.y - threatY, bot.x - threatX);
        const fbX = bot.x + Math.cos(awayAngle) * 70;
        const fbY = bot.y + Math.sin(awayAngle) * 70;
        resolvedCover = !checkWallCollision(fbX, fbY, rad) ? { x: fbX, y: fbY } : { x: bot.x, y: bot.y };
    }
    bot._tacticalCoverCache = { pos: resolvedCover, threatX, threatY, until: world.gameTime + 0.65 };
    return resolvedCover;
}

export function findCrossfireSupportAngle(bot, enemyPos, allyPos) {
    if (!bot || !enemyPos) return null;

    if (bot.cachedCrossfirePlan &&
        world.gameTime < bot.cachedCrossfirePlan.until &&
        Math.hypot(bot.cachedCrossfirePlan.enemyX - enemyPos.x, bot.cachedCrossfirePlan.enemyY - enemyPos.y) < 95) {
        return bot.cachedCrossfirePlan;
    }

    const teammates = (bot.team === "CT" ? world.livingCT : world.livingT).filter(m => m && !m.isDead);
    const twinEngage = isBotInTwinEngageContext(bot, enemyPos);
    let effectiveAllyPos = allyPos;
    if (!effectiveAllyPos) {
        const nearestEngagingMate = teammates
            .filter(m => m !== bot)
            .map(m => {
                const pos = m._claimedMoveDest || m.cachedCrossfirePlan || m;
                return { pos, d: Math.hypot(enemyPos.x - pos.x, enemyPos.y - pos.y) };
            })
            .filter(item => item.d <= 760)
            .sort((a, b) => a.d - b.d)[0];
        if (nearestEngagingMate) effectiveAllyPos = nearestEngagingMate.pos;
    }
    const allyRef = effectiveAllyPos || bot;
    const allyToEnemyAng = Math.atan2(enemyPos.y - allyRef.y, enemyPos.x - allyRef.x);
    const enemyToAllyAng = Math.atan2(allyRef.y - enemyPos.y, allyRef.x - enemyPos.x);
    const isAWP = hasUsableAWP(bot);
    const minEngagementDist = isAWP ? 300 : 185;
    const isChippedPrePlantCT = bot.team === "CT" && !c4State.isPlanted && !isAWP && (bot.health || 100) < 75;
    const maxEngagementDist = isAWP ? 860 : (isChippedPrePlantCT ? FIXED_VISION_RANGE : 620);

    // Unified DOOM counterplay: move into the proven low-damage counter-angle for this specific enemy spot when valid
    const cp = getEvoSpotCounterplay(bot, enemyPos.x, enemyPos.y);
    if (cp && cp.counterPos && !world.firePatches.some(f => f.life > 0.5 && Math.hypot(f.x - cp.counterPos.x, f.y - cp.counterPos.y) < f.radius + 40)) {
        const dBot = Math.hypot(cp.counterPos.x - bot.x, cp.counterPos.y - bot.y);
        const dEnemy = Math.hypot(cp.counterPos.x - enemyPos.x, cp.counterPos.y - enemyPos.y);
        const allyStacked = (allyPos && Math.hypot(cp.counterPos.x - allyPos.x, cp.counterPos.y - allyPos.y) < 145) ||
            teammates.some(m => m !== bot && (
                Math.hypot(cp.counterPos.x - m.x, cp.counterPos.y - m.y) < 135 ||
                (m.cachedCrossfirePlan && world.gameTime < m.cachedCrossfirePlan.until &&
                    Math.hypot(cp.counterPos.x - m.cachedCrossfirePlan.x, cp.counterPos.y - m.cachedCrossfirePlan.y) < 155)
            ));
        if (!allyStacked && dBot <= 520 && dEnemy >= minEngagementDist && dEnemy <= maxEngagementDist &&
            getMapLineOfSight(cp.counterPos.x, cp.counterPos.y, enemyPos.x, enemyPos.y)) {
            onEvoSpotCounterplayStart(bot, enemyPos.x, enemyPos.y, cp.mode, cp.counterPos);
            const learnedPlan = {
                x: cp.counterPos.x,
                y: cp.counterPos.y,
                enemyX: enemyPos.x,
                enemyY: enemyPos.y,
                lookAngle: Math.atan2(enemyPos.y - cp.counterPos.y, enemyPos.x - cp.counterPos.x),
                until: world.gameTime + 1.6
            };
            bot.cachedCrossfirePlan = learnedPlan;
            return learnedPlan;
        }
    }

    let bestSpot = null;
    let bestScore = -Infinity;

    const considerCandidate = (rawX, rawY, baseBonus = 0) => {
        const clampedX = Math.max(80, Math.min(MAP.width - 80, rawX));
        const clampedY = Math.max(80, Math.min(MAP.height - 80, rawY));
        const cand = navCellToWorld(worldToNavCell(clampedX, clampedY));

        if (checkWallCollision(cand.x, cand.y, bot.radius + 5)) return;
        const distToEnemy = Math.hypot(enemyPos.x - cand.x, enemyPos.y - cand.y);
        if (distToEnemy < minEngagementDist || distToEnemy > maxEngagementDist) return;

        // Must have direct line-of-sight to the deduced enemy shooter
        if (!getMapLineOfSight(cand.x, cand.y, enemyPos.x, enemyPos.y)) return;

        // Hard-reject only literal body overlap (< 48px); use soft scoring so tight-choke twin-engages still join the fight
        const distToAlly = Math.hypot(cand.x - allyRef.x, cand.y - allyRef.y);
        if (effectiveAllyPos && distToAlly < 48) return;

        const enemyToCandAng = Math.atan2(cand.y - enemyPos.y, cand.x - enemyPos.x);
        const crossfireArc = Math.abs(normalizeAngle(enemyToCandAng - enemyToAllyAng));

        let score = baseBonus;
        score += Math.min(185, crossfireArc * 135);
        if (effectiveAllyPos && distToAlly < 145) {
            score -= (145 - distToAlly) * (twinEngage ? 2.2 : 3.2);
        }
        // Hard anti-lineup check: never stand directly behind/in front of a teammate on the same enemy ray
        if (effectiveAllyPos) {
            if (crossfireArc < (18 * Math.PI / 180)) {
                score -= 420;
            } else if (crossfireArc < (32 * Math.PI / 180)) {
                score -= twinEngage ? 195 : 240;
            } else if (crossfireArc >= (52 * Math.PI / 180)) {
                score += 95;
            }
        }
        score -= Math.hypot(cand.x - bot.x, cand.y - bot.y) * 0.22;

        // Strong reward for wall cover adjacent to the holding spot
        for (let d = 0; d < 8; d++) {
            const wa = d * (Math.PI / 4);
            if (checkWallCollision(cand.x + Math.cos(wa) * 34, cand.y + Math.sin(wa) * 34, 10)) {
                score += 110;
                break;
            }
        }

        // Prefer uncrowded angles (using live position + claimed destination) without hard-locking out twin-engages
        const stackRad = twinEngage ? 95 : 148;
        const claimPen = twinEngage ? 135 : 310;
        for (let i = 0; i < teammates.length; i++) {
            const mate = teammates[i];
            if (mate === bot) continue;
            const dMate = Math.hypot(cand.x - mate.x, cand.y - mate.y);
            if (dMate < 56) score -= 520;
            else if (dMate < stackRad) score -= (stackRad - dMate) * (twinEngage ? 2.4 : 3.4);

            // Prevent lining up behind/ahead of any teammate already engaging the same enemy
            const mateRef = mate.cachedCrossfirePlan || mate._claimedMoveDest || mate;
            if (Math.hypot(mateRef.x - enemyPos.x, mateRef.y - enemyPos.y) <= 760) {
                const mateArc = Math.abs(normalizeAngle(
                    enemyToCandAng - Math.atan2(mateRef.y - enemyPos.y, mateRef.x - enemyPos.x)
                ));
                if (mateArc < (18 * Math.PI / 180)) {
                    score -= 380;
                } else if (mateArc < (30 * Math.PI / 180)) {
                    score -= 175;
                } else if (mateArc >= (52 * Math.PI / 180) && dMate >= 120) {
                    score += 55;
                }
            }

            const matePlan = mate.cachedCrossfirePlan;
            if (matePlan && world.gameTime < matePlan.until) {
                const dPlan = Math.hypot(cand.x - matePlan.x, cand.y - matePlan.y);
                if (dPlan < 56) score -= 380;
                else if (dPlan < stackRad + 20) score -= claimPen;
            }
            const mateClaim = mate._claimedMoveDest;
            if (mateClaim) {
                const dClaim = Math.hypot(cand.x - mateClaim.x, cand.y - mateClaim.y);
                if (dClaim < 56) score -= 380;
                else if (dClaim < stackRad + 20) score -= claimPen;
            }
        }

        // Penalize picking a spot right where a teammate just died
        const teamDeaths = world.tacticalIntel?.deathZones?.[bot.team] || [];
        for (let dz = 0; dz < teamDeaths.length; dz++) {
            if (!teamDeaths[dz].cleared && world.gameTime < teamDeaths[dz].expiresAt) {
                const dDeath = Math.hypot(cand.x - teamDeaths[dz].x, cand.y - teamDeaths[dz].y);
                if (dDeath < 150) score -= (150 - dDeath) * 2.5;
            }
        }

        if (score > bestScore) {
            bestScore = score;
            bestSpot = cand;
        }
    };

    // 1. Check nearby tactical corners that open a crossfire angle onto the enemy
    for (let i = 0; i < TACTICAL_CORNERS.length; i++) {
        const c = TACTICAL_CORNERS[i];
        if (Math.hypot(c.x - bot.x, c.y - bot.y) <= 520) {
            considerCandidate(c.x, c.y, 45);
        }
    }

    // 2. Sample lateral & diagonal off-angles around the bot and around the enemy's flank
    const radii = [240, 320, 410];
    const sideOffsets = [-1.15, -0.78, -0.45, 0.45, 0.78, 1.15];
    for (let r = 0; r < radii.length; r++) {
        for (let s = 0; s < sideOffsets.length; s++) {
            const ang = enemyToAllyAng + sideOffsets[s];
            considerCandidate(
                enemyPos.x + Math.cos(ang) * radii[r],
                enemyPos.y + Math.sin(ang) * radii[r],
                0
            );
        }
    }

    // 3. Local lateral sidestep around the bot's own position to peek the enemy from cover
    const perpLeft = allyToEnemyAng + Math.PI / 2;
    const perpRight = allyToEnemyAng - Math.PI / 2;
    for (let step = 70; step <= 210; step += 70) {
        considerCandidate(bot.x + Math.cos(perpLeft) * step, bot.y + Math.sin(perpLeft) * step, 20);
        considerCandidate(bot.x + Math.cos(perpRight) * step, bot.y + Math.sin(perpRight) * step, 20);
    }

    if (!bestSpot) return null;

    onEvoSpotCounterplayStart(bot, enemyPos.x, enemyPos.y, 'PREAIM_OFFANGLE', bestSpot);
    const plan = {
        x: bestSpot.x,
        y: bestSpot.y,
        enemyX: enemyPos.x,
        enemyY: enemyPos.y,
        lookAngle: Math.atan2(enemyPos.y - bestSpot.y, enemyPos.x - bestSpot.x),
        until: world.gameTime + 1.6
    };
    bot.cachedCrossfirePlan = plan;
    return plan;
}

export function findMultiAngleSupportPosition(bot, threatX, threatY, teammate, forcedSide = 0) {
    if (!teammate) return { x: threatX, y: threatY };
    const sideKey = forcedSide !== 0 ? Math.sign(forcedSide) : 0;
    if (bot.cachedSupportPos &&
        bot._cachedSupportSide === sideKey &&
        (world.gameTime - (bot.cachedSupportPosTime || 0)) < 1.2 &&
        Math.hypot((bot._cachedSupportThreatX ?? threatX) - threatX, (bot._cachedSupportThreatY ?? threatY) - threatY) < 145) {
        return bot.cachedSupportPos;
    }

    const teammates = (bot.team === "CT" ? world.livingCT : world.livingT).filter(m => m && !m.isDead);
    const mateRank = Math.max(0, teammates.indexOf(bot));
    const mateAngle = Math.atan2(teammate.y - threatY, teammate.x - threatX);
    const sideSign = forcedSide !== 0 ? Math.sign(forcedSide) : ((mateRank % 2 === 0) ? 1 : -1);

    // Assign each teammate a distinct angular arc & standoff radius so flankers never stack
    const arcOffsets = [0, 0.42, -0.42, 0.78, -0.78];
    const rankArc = arcOffsets[mateRank % arcOffsets.length];
    const baseFlankAngle = mateAngle + sideSign * (Math.PI * 0.48) + rankArc;
    const radii = [235 + (mateRank % 3) * 25, 290, 195];

    let bestPt = null;
    let bestScore = -Infinity;

    for (let rIdx = 0; rIdx < radii.length; rIdx++) {
        const rad = radii[rIdx];
        for (let offset = -0.45; offset <= 0.45; offset += 0.225) {
            const testAng = baseFlankAngle + offset;
            const tx = Math.max(80, Math.min(MAP.width - 80, threatX + Math.cos(testAng) * rad));
            const ty = Math.max(80, Math.min(MAP.height - 80, threatY + Math.sin(testAng) * rad));
            const worldPt = navCellToWorld(worldToNavCell(tx, ty));

            if (checkWallCollision(worldPt.x, worldPt.y, bot.radius + 6)) continue;
            if (!getMapLineOfSight(worldPt.x, worldPt.y, threatX, threatY)) continue;

            const twinSwing = isBotInTwinEngageContext(bot, { x: threatX, y: threatY });
            const desiredGap = twinSwing ? 92 : 135;
            let score = -Math.abs(offset) * 30 - Math.hypot(worldPt.x - bot.x, worldPt.y - bot.y) * 0.08;
            const candAngFromThreat = Math.atan2(worldPt.y - threatY, worldPt.x - threatX);
            for (let i = 0; i < teammates.length; i++) {
                const ally = teammates[i];
                if (ally === bot) continue;
                const dAlly = Math.hypot(worldPt.x - ally.x, worldPt.y - ally.y);
                if (dAlly < 54) score -= 520;
                else if (dAlly < desiredGap) score -= (desiredGap - dAlly) * (twinSwing ? 2.4 : 3.8);

                const allyClaim = ally.cachedSupportPos || ally._claimedMoveDest;
                const refAlly = allyClaim || ally;
                if (Math.hypot(refAlly.x - threatX, refAlly.y - threatY) <= 780) {
                    const rayArc = Math.abs(normalizeAngle(
                        candAngFromThreat - Math.atan2(refAlly.y - threatY, refAlly.x - threatX)
                    ));
                    if (rayArc < (20 * Math.PI / 180)) score -= 360;
                    else if (rayArc >= (55 * Math.PI / 180)) score += 65;
                }
                if (allyClaim) {
                    const dClaim = Math.hypot(worldPt.x - allyClaim.x, worldPt.y - allyClaim.y);
                    if (dClaim < 54) score -= 400;
                    else if (dClaim < desiredGap) score -= twinSwing ? 175 : 260;
                }
            }

            if (score > bestScore) {
                bestScore = score;
                bestPt = worldPt;
            }
        }
    }

    bot.cachedSupportPos = bestPt || { x: threatX, y: threatY };
    bot.cachedSupportPosTime = world.gameTime;
    bot._cachedSupportSide = sideKey;
    bot._cachedSupportThreatX = threatX;
    bot._cachedSupportThreatY = threatY;
    return bot.cachedSupportPos;
}

/* ==========================================================================
   SPATIAL SNAPPING, WALL-HUGGING, A-D FOOTWORK & CORNER PRE-AIM
   ========================================================================== */
// Persistent defuse-sound info for T bots: keeps checking the bomb for up to 5.0s after a defuse click
export function hasActiveDefuseInfoForT(bot = null) {
    if (!c4State.isPlanted) return false;
    if (bot && bot.team !== "T") return false;

    const lastDefuseTime = c4State.lastDefuseSoundTime ?? -99;
    if (c4State.isBeingDefused) {
        world.tDefuseInfoClearedAt = -99;
        return true;
    }

    const defuseAge = world.gameTime - lastDefuseTime;
    if (defuseAge < 0 || defuseAge >= 5.0) return false;

    if ((world.tDefuseInfoClearedAt ?? -99) >= lastDefuseTime) {
        return false;
    }

    // Clear early only after >= 0.9s AND a T has unsmoked direct vision of the bomb with no CT lurking nearby
    if (defuseAge >= 0.90 && !isInsideSmoke(c4State.plantX, c4State.plantY, 18)) {
        const ctStillNearBomb = world.livingCT.some(c =>
            c && !c.isDead && Math.hypot(c.x - c4State.plantX, c.y - c4State.plantY) <= 175
        );
        if (!ctStillNearBomb) {
            const tVerifiedBombEmpty = world.livingT.some(t =>
                t && !t.isDead &&
                Math.hypot(t.x - c4State.plantX, t.y - c4State.plantY) <= 480 &&
                isPointVisibleToBot(t, c4State.plantX, c4State.plantY)
            );
            if (tVerifiedBombEmpty) {
                world.tDefuseInfoClearedAt = world.gameTime;
                return false;
            }
        }
    }

    return true;
}

export function snapToWalkablePos(x, y, radius = 18) {
    const clampedX = Math.max(80, Math.min(MAP.width - 80, x));
    const clampedY = Math.max(80, Math.min(MAP.height - 80, y));
    const base = navCellToWorld(worldToNavCell(clampedX, clampedY));

    // Accept the requested point immediately if the bot fits there (never reject tight Maze corridors with +8px bloat)
    if (!checkWallCollision(clampedX, clampedY, radius + 2)) return { x: clampedX, y: clampedY };
    if (!checkWallCollision(base.x, base.y, radius + 2) && getMapLineOfSight(clampedX, clampedY, base.x, base.y)) {
        return base;
    }

    // First pass: stay on the SAME side of any thin wall (requires LOS from target point)
    for (let r = 16; r <= 144; r += 16) {
        for (let a = 0; a < Math.PI * 2; a += Math.PI / 8) {
            const tx = Math.max(80, Math.min(MAP.width - 80, clampedX + Math.cos(a) * r));
            const ty = Math.max(80, Math.min(MAP.height - 80, clampedY + Math.sin(a) * r));
            if (!checkWallCollision(tx, ty, radius + 2) && getMapLineOfSight(clampedX, clampedY, tx, ty)) {
                return { x: tx, y: ty };
            }
        }
    }

    // Fallback only if the original coordinate was buried deep inside a solid wall
    for (let r = 24; r <= 168; r += 24) {
        for (let a = 0; a < Math.PI * 2; a += Math.PI / 4) {
            const cand = navCellToWorld(worldToNavCell(clampedX + Math.cos(a) * r, clampedY + Math.sin(a) * r));
            if (!checkWallCollision(cand.x, cand.y, radius)) return cand;
        }
    }
    return base;
}

const _wallHugCache = new Map();

// Snaps a defense/hold coordinate tight against the nearest wall for maximum cover
export function snapToWallHugPos(x, y, radius = TORSO_RADIUS, hugGap = 7.0) {
    const safeGap = Math.max(6.5, hugGap);
    const clampedX = Math.max(40 + radius + safeGap, Math.min(MAP.width - 40 - radius - safeGap, x));
    const clampedY = Math.max(40 + radius + safeGap, Math.min(MAP.height - 40 - radius - safeGap, y));

    const cacheKey = `${Math.round(clampedX / 4)}_${Math.round(clampedY / 4)}_${Math.round(radius)}`;
    const cached = _wallHugCache.get(cacheKey);
    if (cached) return { x: cached.x, y: cached.y };

    let origin = { x: clampedX, y: clampedY };
    if (checkWallCollision(origin.x, origin.y, radius + safeGap)) {
        let escaped = null;
        for (let r = 6; r <= 96 && !escaped; r += 6) {
            for (let a = 0; a < Math.PI * 2; a += Math.PI / 8) {
                const tx = clampedX + Math.cos(a) * r;
                const ty = clampedY + Math.sin(a) * r;
                if (!checkWallCollision(tx, ty, radius + safeGap)) {
                    escaped = { x: tx, y: ty };
                    break;
                }
            }
        }
        origin = escaped || snapToWalkablePos(clampedX, clampedY, radius);
    }

    // Coarse radial scan (16 rays, 8px stride) + binary search for exact wall clearance
    let bestWallAng = null;
    let bestWallDist = 140;
    for (let a = 0; a < Math.PI * 2; a += Math.PI / 8) {
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        for (let d = 8; d <= bestWallDist; d += 8) {
            if (checkWallCollision(origin.x + ca * d, origin.y + sa * d, radius)) {
                if (d < bestWallDist) {
                    bestWallDist = d;
                    bestWallAng = a;
                }
                break;
            }
        }
    }

    let hugged = origin;
    if (bestWallAng !== null) {
        const ca = Math.cos(bestWallAng);
        const sa = Math.sin(bestWallAng);
        let lo = 0;
        let hi = bestWallDist;
        for (let iter = 0; iter < 6; iter++) {
            const mid = (lo + hi) * 0.5;
            if (checkWallCollision(origin.x + ca * mid, origin.y + sa * mid, radius + safeGap)) {
                hi = mid;
            } else {
                lo = mid;
            }
        }
        hugged = { x: origin.x + ca * lo, y: origin.y + sa * lo };
    }

    if (_wallHugCache.size > 600) _wallHugCache.clear();
    _wallHugCache.set(cacheKey, hugged);
    return { x: hugged.x, y: hugged.y };
}

export function getSpreadAttackWaypoint(bot, targetPt, isFinalApproach) {
    if (!targetPt) return { x: bot.x, y: bot.y };
    const allies = (bot.team === "CT" ? world.livingCT : world.livingT).filter(m => m && !m.isDead);
    const myRank = Math.max(0, allies.indexOf(bot));

    const wpKey = `${bot.team}_${Math.round(targetPt.x)}_${Math.round(targetPt.y)}_${myRank}_${isFinalApproach ? 1 : 0}`;
    if (bot.spreadWpCache && bot.spreadWpCache.key === wpKey) {
        return bot.spreadWpCache.pos;
    }

    const approachAng = Math.atan2(targetPt.y - bot.y, targetPt.x - bot.x);
    const perpAng = approachAng + Math.PI / 2;

    // Never wall-hug a solo T or a C4 carrier's final bombsite waypoint outside the plant zone
    if (allies.length <= 1 || (isFinalApproach && bot.hasC4)) {
        return { x: targetPt.x, y: targetPt.y };
    }

    // T-side attackers hug adjacent cover walls instead of walking down the exposed center of lanes
    if (bot.team === "T" && !isNearSpawn(bot.x, bot.y)) {
        const preferredSide = (myRank % 2 === 0) ? 1 : -1;
        const sideOrder = [preferredSide, -preferredSide];
        let bestWallHug = null;
        let bestScore = -Infinity;

        for (let s = 0; s < sideOrder.length; s++) {
            const side = sideOrder[s];
            for (let latDist = 28; latDist <= 108; latDist += 20) {
                const cand = snapToWalkablePos(
                    targetPt.x + Math.cos(perpAng) * (side * latDist),
                    targetPt.y + Math.sin(perpAng) * (side * latDist),
                    bot.radius + 4
                );
                if (checkWallCollision(cand.x, cand.y, bot.radius + 5)) continue;
                if (!getMapLineOfSight(cand.x, cand.y, targetPt.x, targetPt.y)) continue;

                // Reward hugging a solid wall within 34px on the outside edge for cover
                const wallCheckX = cand.x + Math.cos(perpAng) * (side * 34);
                const wallCheckY = cand.y + Math.sin(perpAng) * (side * 34);
                const hugsWall = checkWallCollision(wallCheckX, wallCheckY, 10);
                if (!hugsWall) continue;

                let score = (s === 0 ? 45 : 15) - latDist * 0.25;
                for (let a = 0; a < allies.length; a++) {
                    const ally = allies[a];
                    if (ally === bot) continue;
                    const dAlly = Math.hypot(cand.x - ally.x, cand.y - ally.y);
                    if (dAlly < 85) score -= (85 - dAlly) * 2.5;
                }

                if (score > bestScore) {
                    bestScore = score;
                    bestWallHug = cand;
                }
            }
        }

        if (bestWallHug) {
            bot.spreadWpCache = { key: wpKey, pos: bestWallHug };
            return bestWallHug;
        }
    }

    if (allies.length <= 1) return { x: targetPt.x, y: targetPt.y };

    const slotOrder = [0, -1, 1, -2, 2];
    const laneSlot = slotOrder[myRank % slotOrder.length];
    if (laneSlot === 0) return { x: targetPt.x, y: targetPt.y };

    const spacing = isFinalApproach ? 68 : 44;
    const cand = snapToWalkablePos(
        targetPt.x + Math.cos(perpAng) * (laneSlot * spacing),
        targetPt.y + Math.sin(perpAng) * (laneSlot * spacing),
        bot.radius + 4
    );

    const resolved = (!checkWallCollision(cand.x, cand.y, bot.radius + 4) &&
        getMapLineOfSight(cand.x, cand.y, targetPt.x, targetPt.y))
        ? cand
        : { x: targetPt.x, y: targetPt.y };

    bot.spreadWpCache = { key: wpKey, pos: resolved };
    return resolved;
}

export function getDynamicCTOffAngle(bot, spot) {
    if (!spot) return null;
    const susSpots = world.teamSuspicionMemory?.T || [];
    const discovered = getDiscoveredOffAngleForBot(bot, spot.x, spot.y, 420);
    const discoveredInSusZone = discovered && susSpots.some(s => Math.hypot(discovered.x - s.x, discovered.y - s.y) < 140);
    if (discovered && !discoveredInSusZone && rnd() < 0.45) {
        return { x: discovered.x, y: discovered.y, angle: discovered.angle, spotId: spot.id };
    }
    const baseAngle = normalizeAngle(spot.angle);
    const chokeX = spot.x + Math.cos(baseAngle) * 260;
    const chokeY = spot.y + Math.sin(baseAngle) * 260;
    const siteAllies = world.livingCT.filter(m => m && m !== bot && !m.isDead && m.assignedCTStrat?.site === spot.site);

    let bestCand = null;
    let bestScore = -Infinity;

    for (let i = 0; i < 14; i++) {
        const offsetAng = (i === 0) ? 0 : (rnd() * Math.PI * 2);
        const offsetDist = (i === 0) ? 0 : (85 + rnd() * 135);
        const rawX = Math.max(80, Math.min(MAP.width - 80, spot.x + Math.cos(offsetAng) * offsetDist));
        const rawY = Math.max(80, Math.min(MAP.height - 80, spot.y + Math.sin(offsetAng) * offsetDist));
        const cand = navCellToWorld(worldToNavCell(rawX, rawY));

        if (checkWallCollision(cand.x, cand.y, bot.radius + 5)) continue;
        if (isInsideSmoke(cand.x, cand.y, 28)) continue;
        if (!getMapLineOfSight(cand.x, cand.y, chokeX, chokeY)) continue;

        let score = (i === 0 ? -40 : 25);

        for (let s = 0; s < susSpots.length; s++) {
            const dSus = Math.hypot(cand.x - susSpots[s].x, cand.y - susSpots[s].y);
            if (dSus < 140) score -= (140 - dSus) * 2.2;
        }

        for (let d = 0; d < 4; d++) {
            const wa = d * (Math.PI / 2);
            if (checkWallCollision(cand.x + Math.cos(wa) * 32, cand.y + Math.sin(wa) * 32, 10)) {
                score += 35;
                break;
            }
        }

        const candWatchAng = Math.atan2(chokeY - cand.y, chokeX - cand.x);
        for (let a = 0; a < siteAllies.length; a++) {
            const ally = siteAllies[a];
            const allyPos = ally.dynamicDefensePos || { x: ally.x, y: ally.y };
            const dAlly = Math.hypot(cand.x - allyPos.x, cand.y - allyPos.y);
            if (dAlly < 165) {
                score -= (165 - dAlly) * 2.0;
            } else {
                const allyWatchAng = Math.atan2(chokeY - allyPos.y, chokeX - allyPos.x);
                if (Math.abs(normalizeAngle(candWatchAng - allyWatchAng)) > 0.65) score += 45;
            }
        }

        if (score > bestScore) {
            bestScore = score;
            bestCand = { x: cand.x, y: cand.y, angle: candWatchAng, spotId: spot.id };
        }
    }

    return bestCand || { x: spot.x, y: spot.y, angle: baseAngle, spotId: spot.id };
}

// Smooth off-sight retake staging: deliberate cover strafing + active doorway/flank angle checking while waiting for teammates
export function resolveRetakeOffSightStage(bot, lane, siteKey, isUtilFlush, dt = 0.016) {
    const watchPt = lane.watchPos || { x: c4State.plantX, y: c4State.plantY };
    const entryPt = lane.entryPos || lane.stagePos;
    const siteRect = siteKey === "B" ? MAP.siteB : MAP.siteA;
    const rad = bot.radius || TORSO_RADIUS;
    const stageKey = `${matchState.roundNumber}_${lane.name}_${Math.round(lane.stagePos.x / 24)}_${Math.round(lane.stagePos.y / 24)}`;

    const stagingAllies = (world.livingCT || []).filter(c =>
        c && c !== bot && c.isBot && !c.isDead
    );

    if (!bot._retakeStageState || bot._retakeStageState.key !== stageKey) {
        // 1. Pick a clean off-sight anchor with >= 6px wall margin (avoids wall-repulsion fighting)
        let baseAnchor = snapToWalkablePos(lane.stagePos.x, lane.stagePos.y, rad + 6);
        const exposedAtStage = getMapLineOfSight(baseAnchor.x, baseAnchor.y, watchPt.x, watchPt.y) ||
            getMapLineOfSight(baseAnchor.x, baseAnchor.y, c4State.plantX, c4State.plantY);
        if (exposedAtStage) {
            const coverCand = findTacticalCover(bot, watchPt.x, watchPt.y);
            if (coverCand &&
                Math.hypot(coverCand.x - lane.stagePos.x, coverCand.y - lane.stagePos.y) <= 185 &&
                !checkWallCollision(coverCand.x, coverCand.y, rad + 4)) {
                baseAnchor = snapToWalkablePos(coverCand.x, coverCand.y, rad + 5);
            }
        }

        const entryAng = Math.atan2(entryPt.y - baseAnchor.y, entryPt.x - baseAnchor.x);

        // Spread away from any teammate already staging at the same corner so they never bump/jiggle
        const crowdedAtAnchor = stagingAllies.some(a => {
            const aPos = a._retakeStageState?.anchor || a.retakeAssignment?.stagePos;
            return aPos && Math.hypot(aPos.x - baseAnchor.x, aPos.y - baseAnchor.y) < 76;
        });
        if (crowdedAtAnchor) {
            for (const side of [1, -1]) {
                const offAng = normalizeAngle(entryAng + side * (Math.PI / 2));
                const cand = snapToWalkablePos(baseAnchor.x + Math.cos(offAng) * 78, baseAnchor.y + Math.sin(offAng) * 78, rad + 5);
                if (!checkWallCollision(cand.x, cand.y, rad + 4) &&
                    !isInsideExpandedSite(cand.x, cand.y, siteRect) &&
                    !getMapLineOfSight(cand.x, cand.y, c4State.plantX, c4State.plantY) &&
                    !stagingAllies.some(a => {
                        const aPos = a._retakeStageState?.anchor || a.retakeAssignment?.stagePos;
                        return aPos && Math.hypot(aPos.x - cand.x, aPos.y - cand.y) < 68;
                    })) {
                    baseAnchor = cand;
                    break;
                }
            }
        }

        // 2. Build a clean 2-point strafe lane (>= 28px stride, off-sight from bomb, clear of walls/fire/smoke/allies)
        const testStrafePt = (dirAng, dist) => {
            const cx = Math.max(65, Math.min(MAP.width - 65, baseAnchor.x + Math.cos(dirAng) * dist));
            const cy = Math.max(65, Math.min(MAP.height - 65, baseAnchor.y + Math.sin(dirAng) * dist));
            if (checkWallCollision(cx, cy, rad + 4)) return null;
            if (!hasBodyClearance(baseAnchor.x, baseAnchor.y, cx, cy, rad + 2)) return null;
            if (isInsideExpandedSite(cx, cy, siteRect)) return null;
            if (isInsideSmoke(cx, cy, 18)) return null;
            if (getMapLineOfSight(cx, cy, c4State.plantX, c4State.plantY)) return null;
            if (world.firePatches.some(f => f.life > 0.45 && Math.hypot(f.x - cx, f.y - cy) < f.radius + rad + 18)) return null;
            if (stagingAllies.some(a => {
                const aPos = a._retakeStageState?.anchor || a.retakeAssignment?.stagePos;
                return aPos && Math.hypot(aPos.x - cx, aPos.y - cy) < 58;
            })) return null;
            return { x: cx, y: cy };
        };

        let ptLeft = null;
        let ptRight = null;
        for (const angleOff of [Math.PI / 2, Math.PI * 0.36, Math.PI * 0.64]) {
            for (const stepDist of [40, 30]) {
                if (!ptLeft) ptLeft = testStrafePt(normalizeAngle(entryAng - angleOff), stepDist);
                if (!ptRight) ptRight = testStrafePt(normalizeAngle(entryAng + angleOff), stepDist);
            }
        }

        let strafePts = null;
        if (ptLeft && ptRight &&
            Math.hypot(ptLeft.x - ptRight.x, ptLeft.y - ptRight.y) >= 32 &&
            hasBodyClearance(ptLeft.x, ptLeft.y, ptRight.x, ptRight.y, rad + 2)) {
            strafePts = (bot.id % 2 === 0) ? [ptLeft, ptRight] : [ptRight, ptLeft];
        } else if (ptLeft && Math.hypot(ptLeft.x - baseAnchor.x, ptLeft.y - baseAnchor.y) >= 26) {
            strafePts = [baseAnchor, ptLeft];
        } else if (ptRight && Math.hypot(ptRight.x - baseAnchor.x, ptRight.y - baseAnchor.y) >= 26) {
            strafePts = [baseAnchor, ptRight];
        }

        // 3. Find 1-2 real open secondary/flank angles to periodically check while waiting
        const primaryRefAng = Math.atan2(entryPt.y - baseAnchor.y, entryPt.x - baseAnchor.x);
        const altAngles = [];
        for (let i = 0; i < 12; i++) {
            const candAng = normalizeAngle(primaryRefAng + (i * Math.PI) / 6);
            const delta = Math.abs(normalizeAngle(candAng - primaryRefAng));
            if (delta < 0.72 || delta > 2.95) continue;
            const sx = baseAnchor.x + Math.cos(candAng) * (rad + 4);
            const sy = baseAnchor.y + Math.sin(candAng) * (rad + 4);
            if (checkWallCollision(sx, sy, 3)) continue;
            const hit = getRayObstacleEndpoint(sx, sy, candAng, 340);
            const clearDist = Math.hypot(hit.x - sx, hit.y - sy);
            if (clearDist < 145) continue;
            const coveredByMate = stagingAllies.some(a =>
                Math.hypot(a.x - baseAnchor.x, a.y - baseAnchor.y) < 380 &&
                Math.abs(normalizeAngle(Math.atan2(a.y - baseAnchor.y, a.x - baseAnchor.x) - candAng)) < 0.65
            );
            if (!coveredByMate) {
                altAngles.push({ ang: candAng, clearDist });
            }
        }
        altAngles.sort((a, b) => b.clearDist - a.clearDist);
        const pickedAlts = [];
        for (let i = 0; i < altAngles.length && pickedAlts.length < 2; i++) {
            if (!pickedAlts.some(p => Math.abs(normalizeAngle(p - altAngles[i].ang)) < 0.75)) {
                pickedAlts.push(altAngles[i].ang);
            }
        }

        bot._retakeStageState = {
            key: stageKey,
            anchor: baseAnchor,
            strafePts,
            ptIndex: 0,
            arrived: false,
            phase: "HOLD",
            holdTimer: 0.45 + rnd() * 0.35,
            moveTimer: 0,
            altAngles: pickedAlts,
            altIdx: 0,
            lookMode: "PRIMARY",
            lookTimer: 1.25 + rnd() * 0.80
        };
    }

    const st = bot._retakeStageState;
    const anchor = st.anchor;
    const distToAnchor = Math.hypot(anchor.x - bot.x, anchor.y - bot.y);

    // Hysteresis on arrival so strafing 40px never triggers a snap-back loop
    if (!st.arrived && distToAnchor <= 34) {
        st.arrived = true;
        st.phase = st.strafePts ? "STRAFE" : "HOLD";
        st.moveTimer = 0;
        st.holdTimer = 0.45 + rnd() * 0.35;
    } else if (st.arrived && distToAnchor > 125) {
        st.arrived = false;
    }

    // Active angle checking: primary entry doorway seam + periodic flank/secondary checks
    const seamApex = getCornerPeekPrefireTarget(bot, watchPt.x, watchPt.y, 0, 0);
    const baseStageWatch = seamApex
        ? Math.atan2(seamApex.y - bot.y, seamApex.x - bot.x)
        : Math.atan2(entryPt.y - bot.y, entryPt.x - bot.x);
    const stagePreAim = getCTRetakePreAimTarget(bot, siteKey, { x: bot.x, y: bot.y }, baseStageWatch);
    if (stagePreAim) bot.spotPeekPreAimUntil = world.gameTime + 0.50;
    const primaryLook = stagePreAim ? stagePreAim.aimAngle : baseStageWatch;

    const liveCueAngle = getActiveGazeHoldAngle(bot);
    let lookAngle = primaryLook;

    if (liveCueAngle !== null) {
        lookAngle = liveCueAngle;
        st.lookMode = "PRIMARY";
        st.lookTimer = 1.40;
    } else if (st.arrived && !isUtilFlush && st.altAngles.length > 0) {
        st.lookTimer -= dt;
        if (st.lookTimer <= 0) {
            if (st.lookMode === "PRIMARY") {
                st.lookMode = "CHECK_ALT";
                st.lookTimer = 0.55 + rnd() * 0.25;
            } else {
                st.lookMode = "PRIMARY";
                st.altIdx = (st.altIdx + 1) % st.altAngles.length;
                st.lookTimer = 1.35 + rnd() * 0.75;
            }
        }
        lookAngle = st.lookMode === "CHECK_ALT"
            ? st.altAngles[st.altIdx % st.altAngles.length]
            : primaryLook;
    }

    // Record live waiting session for DOOM+ cross-game ready-zone learning once staged
    if (st.arrived && lane?.name) {
        onEvoRetakeStageTick(bot, lane.name, anchor.x, anchor.y);
    }

    // Still rotating to the staging spot -> run cleanly there without silent-walk stalling
    if (!st.arrived) {
        return {
            dest: anchor,
            lookAngle: distToAnchor > 140 ? (getForwardCornerPreAimAngle(bot, anchor.x, anchor.y) ?? lookAngle) : lookAngle,
            hold: false,
            silentWalk: distToAnchor <= 85,
            isStrafing: false
        };
    }

    // AWP, utility-flush, or tight corridor -> hold calm & check angles without jittering
    const isAWP = bot.getEquippedKey?.() === "AWP";
    if (isUtilFlush || isAWP || !st.strafePts) {
        return {
            dest: anchor,
            lookAngle,
            hold: distToAnchor <= 20,
            silentWalk: true,
            isStrafing: false
        };
    }

    // Continuous smooth A-D cover strafe + doorway/flank angle checking (zero static standstill)
    const targetPt = st.strafePts[st.ptIndex];
    const distToPt = Math.hypot(targetPt.x - bot.x, targetPt.y - bot.y);

    if (st.phase === "HOLD") {
        st.holdTimer -= dt;
        if (st.holdTimer <= 0) {
            st.ptIndex = 1 - st.ptIndex;
            st.phase = "STRAFE";
            st.moveTimer = 0;
        }
    }

    st.moveTimer += dt;
    const mateBlockingTarget = stagingAllies.some(a => Math.hypot(a.x - targetPt.x, a.y - targetPt.y) < 48);
    if (distToPt <= 16 || st.moveTimer >= 0.85 || mateBlockingTarget) {
        st.ptIndex = 1 - st.ptIndex;
        st.phase = "STRAFE";
        st.holdTimer = 0;
        st.moveTimer = 0;
    }

    return {
        dest: st.strafePts[st.ptIndex],
        lookAngle,
        hold: false,
        silentWalk: true,
        isStrafing: true
    };
}

export function getOutwardDefuseWatchAngle(bot) {
    if (bot.lastHeardSound && (world.gameTime - bot.lastHeardSound.time < 3.5)) {
        return Math.atan2(bot.lastHeardSound.y - bot.y, bot.lastHeardSound.x - bot.x);
    }
    const freshIntel = Object.values(world.sharedEnemyIntelCT || {}).find(
        i => i && i.enemy && !i.enemy.isDead && (world.gameTime - i.time < 4.5)
    );
    if (freshIntel) {
        return Math.atan2(freshIntel.y - bot.y, freshIntel.x - bot.x);
    }
    const sus = getRelevantSuspiciousSpot(bot);
    if (sus) {
        return Math.atan2(sus.y - bot.y, sus.x - bot.x);
    }

    const bombOutward = Math.atan2(bot.y - c4State.plantY, bot.x - c4State.plantX);
    let bestAngle = bombOutward;
    let bestClearDist = -1;

    for (let i = 0; i < 12; i++) {
        const candAng = normalizeAngle(bombOutward + (i - 6) * (Math.PI / 6));
        let clearSteps = 0;
        for (let d = 40; d <= 360; d += 40) {
            if (checkWallCollision(bot.x + Math.cos(candAng) * d, bot.y + Math.sin(candAng) * d, 8)) break;
            clearSteps = d;
        }
        if (clearSteps > bestClearDist) {
            bestClearDist = clearSteps;
            bestAngle = candAng;
        }
    }
    return bestAngle;
}

// Versatile cover-aware CS footwork: mixes snappy A-D counter-strafes, shoulder-jiggles, diagonal depth arcs & stillness fakes
export function getDefenseADStrafeDest(bot, anchorPos, watchAngle, dt, strafeRadius = 28, requireLOS = true, keepHiddenFromPos = null) {
    if (!bot || bot.getEquippedKey() === "AWP") return anchorPos;
    if (isInsideSmoke(bot.x, bot.y, 24) || isInsideSmoke(anchorPos.x, anchorPos.y, 24)) return anchorPos;
    // Keep stride inside <= 36px of anchorPos so A-D strafing never trips outer anchor tethers
    const effectiveRadius = Math.max(22, Math.min(34, strafeRadius * 1.15));
    const fwdRadius = Math.max(12, Math.min(18, effectiveRadius * 0.55));
    const fwdX = Math.cos(watchAngle);
    const fwdY = Math.sin(watchAngle);
    const rightX = Math.cos(watchAngle + Math.PI / 2);
    const rightY = Math.sin(watchAngle + Math.PI / 2);

    const allies = (bot.team === "CT" ? world.livingCT : world.livingT).filter(m => m && m !== bot && !m.isDead);
    const activeFightNearby = Boolean(
        bot.targetEnemy ||
        (bot.lastHeardSound && (world.gameTime - bot.lastHeardSound.time < 2.0) && Math.hypot(bot.lastHeardSound.x - bot.x, bot.lastHeardSound.y - bot.y) <= 460)
    );
    const minStrafeMateGap = activeFightNearby ? 54 : 84;
    const anchorAlreadyHidden = keepHiddenFromPos
        ? !getMapLineOfSight(anchorPos.x, anchorPos.y, keepHiddenFromPos.x, keepHiddenFromPos.y)
        : false;
    const watchPtX = anchorPos.x + fwdX * 180;
    const watchPtY = anchorPos.y + fwdY * 180;

    const testPoint = (fOff, rOff, checkLOS) => {
        const cx = Math.max(60, Math.min(MAP.width - 60, anchorPos.x + fwdX * fOff + rightX * rOff));
        const cy = Math.max(60, Math.min(MAP.height - 60, anchorPos.y + fwdY * fOff + rightY * rOff));
        if (checkWallCollision(cx, cy, bot.radius + 6.0)) return null;
        if (!hasBodyClearance(bot.x, bot.y, cx, cy, bot.radius + 2.0)) return null;
        if (world.firePatches.some(f => f.life > 0.5 && Math.hypot(f.x - cx, f.y - cy) < f.radius + bot.radius + 14)) {
            return null;
        }
        if (isInsideSmoke(cx, cy, 26)) {
            return null;
        }
        for (let a = 0; a < allies.length; a++) {
            const ally = allies[a];
            const dNow = Math.hypot(bot.x - ally.x, bot.y - ally.y);
            const dStep = Math.hypot(cx - ally.x, cy - ally.y);
            if (dStep < minStrafeMateGap && dStep < dNow) return null;
        }
        if (anchorAlreadyHidden && getMapLineOfSight(cx, cy, keepHiddenFromPos.x, keepHiddenFromPos.y)) {
            return null;
        }
        if (checkLOS && !getMapLineOfSight(cx, cy, watchPtX, watchPtY)) return null;
        return { x: cx, y: cy };
    };

    const isExpertPlus = Boolean(getDifficultyConfig().allowPrefire);
    const testStride = (fOff, rOff, checkLOS) => {
        const pt = testPoint(fOff, rOff, checkLOS);
        if (!pt) return null;
        return Math.hypot(pt.x - bot.x, pt.y - bot.y) >= 18 ? pt : null;
    };

    const pickStepTarget = (st) => {
        const r = rnd();
        const dir = st.dir;
        let cand = null;

        if (r < 0.62) {
            const depthJitter = (rnd() - 0.5) * fwdRadius * 0.70;
            cand = testStride(depthJitter, dir * effectiveRadius, requireLOS) ||
                testStride(0, dir * effectiveRadius * 0.85, requireLOS) ||
                testStride(0, -dir * effectiveRadius * 0.85, requireLOS);
            st.pauseDur = isExpertPlus ? (0.03 + rnd() * 0.03) : (0.07 + rnd() * 0.06);
            st.maxMoveDur = 0.48;
        } else {
            const fSign = rnd() < 0.5 ? 1 : -1;
            cand = testStride(fSign * fwdRadius, dir * effectiveRadius * 0.90, requireLOS) ||
                testStride(-fSign * fwdRadius, dir * effectiveRadius * 0.90, requireLOS) ||
                testStride(0, dir * effectiveRadius * 0.85, requireLOS);
            st.pauseDur = isExpertPlus ? (0.04 + rnd() * 0.03) : (0.08 + rnd() * 0.06);
            st.maxMoveDur = 0.52;
        }

        if (!cand) {
            cand = testStride(0, -dir * effectiveRadius * 0.85, false) ||
                testStride(fwdRadius * 1.15, 0, false) ||
                testStride(-fwdRadius * 1.15, 0, false) ||
                testPoint(0, dir * effectiveRadius * 0.70, false) ||
                testPoint(0, -dir * effectiveRadius * 0.70, false) ||
                anchorPos;
        }
        st.target = cand;
        st.moveTimer = 0;
        st.pauseTimer = 0;
        st.atTarget = false;
    };

    if (!bot.defenseADState ||
        Math.hypot(bot.defenseADState.anchorX - anchorPos.x, bot.defenseADState.anchorY - anchorPos.y) > 90) {
        bot.defenseADState = {
            anchorX: anchorPos.x,
            anchorY: anchorPos.y,
            dir: (bot.id % 2 === 0) ? 1 : -1,
            target: anchorPos,
            moveTimer: 0,
            maxMoveDur: 0.48,
            pauseTimer: 0,
            pauseDur: 0.04,
            atTarget: false
        };
        pickStepTarget(bot.defenseADState);
    }

    const st = bot.defenseADState;
    const distToStep = Math.hypot(st.target.x - bot.x, st.target.y - bot.y);
    st.moveTimer += dt;

    if ((distToStep <= 12 && st.moveTimer >= 0.14) || st.moveTimer >= (st.maxMoveDur || 0.48)) {
        st.atTarget = true;
    }

    if (st.atTarget) {
        st.pauseTimer += dt;
        if (st.pauseTimer >= (st.pauseDur || 0.04)) {
            st.dir = (rnd() < 0.82) ? -st.dir : st.dir;
            pickStepTarget(st);
            return st.target;
        }
        return st.target;
    }

    return st.target;
}

// Hysteresis wrapper for ALL anchor holds: enters A-D at <= 36px, stays in A-D up to 68px (eliminates 26-28px snap-back jiggling)
export function resolveAnchorADHold(bot, anchorPos, watchAngle, dt, strafeRadius = 24, requireLOS = false, keepHiddenFromPos = null) {
    const distToAnchor = Math.hypot(anchorPos.x - bot.x, anchorPos.y - bot.y);
    const isAWP = bot.getEquippedKey?.() === "AWP";

    const latchedHere = Boolean(
        bot._adHoldAnchor &&
        Math.hypot(bot._adHoldAnchor.x - anchorPos.x, bot._adHoldAnchor.y - anchorPos.y) <= 28
    );
    const inHoldZone = latchedHere ? (distToAnchor <= 68) : (distToAnchor <= 36);

    if (!inHoldZone) {
        bot._adHoldAnchor = null;
        return { dest: anchorPos, hold: false, isADPeeking: false };
    }

    bot._adHoldAnchor = { x: anchorPos.x, y: anchorPos.y };

    if (isAWP) {
        return { dest: anchorPos, hold: distToAnchor <= 20, isADPeeking: false };
    }

    const adDest = getDefenseADStrafeDest(bot, anchorPos, watchAngle, dt, strafeRadius, requireLOS, keepHiddenFromPos);
    return { dest: adDest, hold: false, isADPeeking: true };
}

export function getForwardCornerPreAimAngle(bot, destX, destY) {
    const moveDist = Math.hypot(destX - bot.x, destY - bot.y);
    if (moveDist < 35) return null;
    const moveAngle = Math.atan2(destY - bot.y, destX - bot.x);

    const activeThreatFocus = (bot.team === "T" && !c4State.isPlanted)
        ? (getRelevantSuspiciousSpot(bot) || (world.tacticalIntel?.deathZones?.T || []).find(dz =>
            !dz.cleared && world.gameTime < dz.expiresAt &&
            !isSectorRecentlyCleared("T", dz.x, dz.y, 125) &&
            Math.hypot(dz.x - bot.x, dz.y - bot.y) < 420
        ))
        : null;

    // Near-to-far corner ordering: clear the closest visible corner seam before deeper angles
    let bestCorner = null;
    let bestDist = bot.team === "T" ? 340 : 260;

    for (let i = 0; i < TACTICAL_CORNERS.length; i++) {
        const c = TACTICAL_CORNERS[i];
        const d = Math.hypot(c.x - bot.x, c.y - bot.y);
        if (d < 55 || d > bestDist) continue;
        const angToCorner = Math.atan2(c.y - bot.y, c.x - bot.x);
        const maxCone = activeThreatFocus ? 1.15 : 0.90;
        if (Math.abs(normalizeAngle(angToCorner - moveAngle)) > maxCone) continue;
        if (!getMapLineOfSight(bot.x, bot.y, c.x, c.y)) continue;

        if (activeThreatFocus && Math.hypot(c.x - activeThreatFocus.x, c.y - activeThreatFocus.y) < 280) {
            bestCorner = c;
            break;
        }

        bestDist = d;
        bestCorner = c;
    }

    if (!bestCorner) return null;

    const edgeAng = Math.atan2(bestCorner.y - bot.y, bestCorner.x - bot.x);
    const laneDir = (bestCorner.hotAngle !== undefined && Math.abs(normalizeAngle(bestCorner.hotAngle - moveAngle)) < 1.95)
        ? bestCorner.hotAngle
        : moveAngle;
    const cornerDist = Math.hypot(bestCorner.x - bot.x, bestCorner.y - bot.y);
    const isAttack90Corner = cornerDist <= 95 &&
        Math.abs(normalizeAngle(laneDir - moveAngle)) >= 0.95;
    if (isAttack90Corner) {
        return laneDir;
    }

    const perpSign = normalizeAngle(laneDir - edgeAng) >= 0 ? 1 : -1;
    const tangentAng = edgeAng + perpSign * (Math.PI / 2);

    const seamX = bestCorner.x + Math.cos(tangentAng) * 24 + Math.cos(laneDir) * 115;
    const seamY = bestCorner.y + Math.sin(tangentAng) * 24 + Math.sin(laneDir) * 115;
    return Math.atan2(seamY - bot.y, seamX - bot.x);
}

export function markSightlineSectorCleared(team, cornerX, cornerY, laneAngle) {
    if (!world.tacticalIntel?.clearedSectors?.[team]) return;
    const list = world.tacticalIntel.clearedSectors[team];
    const farX = Math.max(80, Math.min(MAP.width - 80, cornerX + Math.cos(laneAngle) * 145));
    const farY = Math.max(80, Math.min(MAP.height - 80, cornerY + Math.sin(laneAngle) * 145));
    const expiresAt = world.gameTime + 6.5;

    list.push({ x: cornerX, y: cornerY, radius: 130, time: world.gameTime, expiresAt });
    list.push({ x: farX, y: farY, radius: 135, time: world.gameTime, expiresAt });
}

export function getFriendlyFlashWindow(bot, focusX, focusY) {
    // 1. Check live friendly (and self-thrown) flashbangs in flight near the target angle
    for (let i = 0; i < world.grenades.length; i++) {
        const g = world.grenades[i];
        if (!g || g.type !== "FLASH" || g.owner?.team !== bot.team) continue;
        if (Math.hypot(g.x - focusX, g.y - focusY) > 380) continue;

        if (g.fuse > 0.14) return "WAIT_FOR_POP";
        if (g.fuse > 0) return "SWING_NOW";
    }

    // 2. Check recent friendly flash reservations that just detonated (1.65s blind window)
    const reservations = world.teamUtilityReservations || [];
    for (let i = 0; i < reservations.length; i++) {
        const res = reservations[i];
        if (!res || res.team !== bot.team || res.type !== "FLASH") continue;
        if (Math.hypot(res.x - focusX, res.y - focusY) > 380) continue;

        const popTime = res.detonateAt || (res.expiresAt - 0.75);
        if (world.gameTime >= popTime && world.gameTime <= popTime + 1.65) {
            return "SWING_NOW";
        }
    }

    return "NONE";
}

// Finds an open rear/flank corridor (>= 135px clear) for brief 260ms shoulder-checks while holding smoke
export function getSmokeRearCheckAngle(bot, smokeWatchAngle) {
    const rearBase = normalizeAngle(smokeWatchAngle + Math.PI);

    // Skip rear glance if a living teammate is already positioned behind us covering that angle
    const teammates = bot.team === "CT" ? world.livingCT : world.livingT;
    const allyCoveringRear = teammates.some(m => {
        if (!m || m === bot || m.isDead) return false;
        const dMate = Math.hypot(m.x - bot.x, m.y - bot.y);
        if (dMate > 480) return false;
        const angToMate = Math.atan2(m.y - bot.y, m.x - bot.x);
        return Math.abs(normalizeAngle(angToMate - rearBase)) < 1.05;
    });
    if (allyCoveringRear) return null;

    const muzzleDist = (bot.radius || TORSO_RADIUS) + 4;
    let bestAngle = null;
    let bestScore = -Infinity;

    for (let i = -3; i <= 3; i++) {
        const candAng = normalizeAngle(rearBase + i * (Math.PI / 8));
        const sx = bot.x + Math.cos(candAng) * muzzleDist;
        const sy = bot.y + Math.sin(candAng) * muzzleDist;
        if (checkWallCollision(sx, sy, 3)) continue;

        const hit = getRayObstacleEndpoint(sx, sy, candAng, 360);
        const clearDist = Math.hypot(hit.x - sx, hit.y - sy);
        if (clearDist < 135) continue;

        const score = Math.min(360, clearDist) - Math.abs(i) * 32;
        if (score > bestScore) {
            bestScore = score;
            bestAngle = candAng;
        }
    }

    return bestAngle;
}

/* ==========================================================================
   HEAD ORIENTATION, GAZE LOCKS & FREE-LOOK SCANNER
   ========================================================================== */
function isPointingAtPlantedBombWithoutCue(bot, candidateAngle) {
    if (!c4State.isPlanted || bot.isDefusing) return false;
    const defuseCueActive = c4State.isBeingDefused ||
        (bot.team === "T"
            ? hasActiveDefuseInfoForT(bot)
            : (world.gameTime - (c4State.lastDefuseSoundTime || -99) < 1.2));
    if (defuseCueActive) return false;

    const distToBomb = Math.hypot(c4State.plantX - bot.x, c4State.plantY - bot.y);
    if (distToBomb <= 45) return false;

    const angleToBomb = Math.atan2(c4State.plantY - bot.y, c4State.plantX - bot.x);
    return Math.abs(normalizeAngle(candidateAngle - angleToBomb)) < 0.34;
}

function getFrontThreatGazeLockAngle(bot) {
    if (!bot) return null;
    if (bot.tradeTarget && !bot.tradeTarget.isDead && (bot.tradeTimer || 0) > 0) {
        return Math.atan2(bot.tradeTarget.y - bot.y, bot.tradeTarget.x - bot.x);
    }
    if (bot.lastSeenEnemyPos && (!bot.lastSeenEnemy || !bot.lastSeenEnemy.isDead) &&
        (world.gameTime - bot.lastSeenEnemyPos.time < 3.6)) {
        return Math.atan2(bot.lastSeenEnemyPos.y - bot.y, bot.lastSeenEnemyPos.x - bot.x);
    }
    if (bot.witnessedAllyDeathUntil && world.gameTime < bot.witnessedAllyDeathUntil &&
        bot.witnessedAllyDeathAngle !== undefined) {
        return bot.witnessedAllyDeathAngle;
    }
    return null;
}

// Resolves the actual visible doorway/corner contact point along the enemy's walkable path (returns null if no imminent contact across walls)
export function resolveSoundContactPoint(bot, threatX, threatY, vx = 0, vy = 0, maxContactPathDist = 760) {
    if (!bot || !Number.isFinite(threatX) || !Number.isFinite(threatY)) return null;

    const directDist = Math.hypot(threatX - bot.x, threatY - bot.y);
    if (getMapLineOfSight(bot.x, bot.y, threatX, threatY)) {
        return { x: threatX, y: threatY, isDirect: true, isCornerSeam: false, pathDist: directDist };
    }

    // Euclidean distance is always <= walkable path length — never run full-map A* on distant AWP shots
    if (directDist > maxContactPathDist) return null;

    // Fast path: enemy is tucked right around a single visible corner seam
    const seamApex = getCornerPeekPrefireTarget(bot, threatX, threatY, vx, vy);
    if (seamApex && getMapLineOfSight(bot.x, bot.y, seamApex.x, seamApex.y)) {
        const seamPathDist = Math.hypot(seamApex.x - bot.x, seamApex.y - bot.y) +
            Math.hypot(threatX - seamApex.x, threatY - seamApex.y);
        if (seamPathDist <= maxContactPathDist) {
            return { x: seamApex.x, y: seamApex.y, isDirect: false, isCornerSeam: true, pathDist: seamPathDist };
        }
    }

    // Reuse cached walkable contact point for 0.45s so A* stays lightweight
    const cache = bot._soundContactCache;
    if (cache && world.gameTime < cache.until &&
        Math.hypot(cache.bx - bot.x, cache.by - bot.y) < 28 &&
        Math.hypot(cache.tx - threatX, cache.ty - threatY) < 48 &&
        cache.maxDist === maxContactPathDist) {
        return cache.result;
    }

    // Spread simultaneous gunshot A* lookups across frames (max 2 per tick across all bots)
    if (world._soundAStarTick !== world.gameTime) {
        world._soundAStarTick = world.gameTime;
        world._soundAStarCount = 0;
    }
    if ((world._soundAStarCount || 0) >= 2) return null;
    world._soundAStarCount++;

    const path = findGridPath(bot.x, bot.y, threatX, threatY, bot);
    if (!path || path.length === 0) {
        bot._soundContactCache = { bx: bot.x, by: bot.y, tx: threatX, ty: threatY, maxDist: maxContactPathDist, result: null, until: world.gameTime + 0.45 };
        return null;
    }

    const fullPts = [{ x: bot.x, y: bot.y }, ...path];
    let totalPathDist = 0;
    for (let i = 0; i < fullPts.length - 1; i++) {
        totalPathDist += Math.hypot(fullPts[i + 1].x - fullPts[i].x, fullPts[i + 1].y - fullPts[i].y);
    }

    if (totalPathDist > maxContactPathDist) {
        bot._soundContactCache = { bx: bot.x, by: bot.y, tx: threatX, ty: threatY, maxDist: maxContactPathDist, result: null, until: world.gameTime + 0.45 };
        return null;
    }

    // Find the furthest visible point along the real walkable path (the choke/doorway where the enemy will actually emerge)
    let contactPt = null;
    for (let i = 0; i < fullPts.length - 1; i++) {
        const a = fullPts[i];
        const b = fullPts[i + 1];
        if (getMapLineOfSight(bot.x, bot.y, b.x, b.y)) {
            if (Math.hypot(b.x - bot.x, b.y - bot.y) >= 32) contactPt = b;
        } else {
            const segLen = Math.hypot(b.x - a.x, b.y - a.y);
            const steps = Math.max(2, Math.min(12, Math.ceil(segLen / 24)));
            for (let s = 1; s < steps; s++) {
                const t = s / steps;
                const px = a.x + (b.x - a.x) * t;
                const py = a.y + (b.y - a.y) * t;
                if (getMapLineOfSight(bot.x, bot.y, px, py)) {
                    if (Math.hypot(px - bot.x, py - bot.y) >= 32) {
                        contactPt = { x: px, y: py };
                    }
                } else {
                    break;
                }
            }
            break;
        }
    }

    const result = contactPt
        ? { x: contactPt.x, y: contactPt.y, isDirect: false, isCornerSeam: true, pathDist: totalPathDist }
        : null;
    bot._soundContactCache = { bx: bot.x, by: bot.y, tx: threatX, ty: threatY, maxDist: maxContactPathDist, result, until: world.gameTime + 0.45 };
    return result;
}

export function getActiveGazeHoldAngle(bot) {
    bot._gazeCueIsUrgent = false;
    bot._gazeCueIsCornerSeam = false;
    const frontLockAngle = getFrontThreatGazeLockAngle(bot);
    const isBehindFrontLock = (ang) => frontLockAngle !== null &&
        Math.abs(normalizeAngle(ang - frontLockAngle)) > (100 * Math.PI / 180);

    const closeAudioDist = bot.lastHeardSound
        ? Math.hypot(bot.lastHeardSound.x - bot.x, bot.lastHeardSound.y - bot.y)
        : Infinity;
    const hasFreshCloseAudio = bot.lastHeardSound &&
        (!bot.lastHeardSound.shooter || !bot.lastHeardSound.shooter.isDead) &&
        (world.gameTime - bot.lastHeardSound.time < 1.35) &&
        (closeAudioDist <= 300 || (closeAudioDist <= 440 && !isBehindFrontLock(Math.atan2(bot.lastHeardSound.y - bot.y, bot.lastHeardSound.x - bot.x))));

    if (bot.lastSeenEnemyPos && (!bot.lastSeenEnemy || !bot.lastSeenEnemy.isDead)) {
        const pos = bot.lastSeenEnemyPos;
        const seenAge = world.gameTime - pos.time;
        if (seenAge < 4.5 && (seenAge < 1.8 || !hasFreshCloseAudio)) {
            const seenContact = resolveSoundContactPoint(bot, pos.x, pos.y, pos.vx || 0, pos.vy || 0, 820);
            if (seenContact) {
                bot._gazeCueHasLOS = true;
                bot._gazeCueIsCornerSeam = Boolean(seenContact.isCornerSeam);
                bot._gazeCueIsUrgent = seenAge < 3.2;
                return Math.atan2(seenContact.y - bot.y, seenContact.x - bot.x);
            }
        }
    }

    // Compare clear acoustic cues (gunfire, footsteps) vs. shared squad intel — only pre-aim real contact points
    let bestClearCue = null;
    let bestClearScore = -Infinity;

    if (bot.lastHeardSound && (!bot.lastHeardSound.shooter || !bot.lastHeardSound.shooter.isDead)) {
        const ignoreSpamGaze = bot.macroGoal?.type !== "SUPPORT" &&
            isHarmlessCourtyardMidSpam(bot, bot.lastHeardSound.x, bot.lastHeardSound.y, bot.lastHeardSound.type);
        const age = world.gameTime - bot.lastHeardSound.time;
        if (!ignoreSpamGaze && age < 3.2) {
            const isGunfire = bot.lastHeardSound.type === "firing_trace" || bot.lastHeardSound.type === "visual";
            const maxPath = isGunfire ? 820 : 680;
            const shooter = bot.lastHeardSound.shooter;
            const contact = resolveSoundContactPoint(
                bot,
                bot.lastHeardSound.x,
                bot.lastHeardSound.y,
                (isGunfire && shooter) ? (shooter.vx || 0) : 0,
                (isGunfire && shooter) ? (shooter.vy || 0) : 0,
                maxPath
            );
            if (contact) {
                const contactAng = Math.atan2(contact.y - bot.y, contact.x - bot.x);
                const isImmediateRearFlank = Math.hypot(bot.lastHeardSound.x - bot.x, bot.lastHeardSound.y - bot.y) <= 300 && age < 1.4;
                if (isImmediateRearFlank || !isBehindFrontLock(contactAng)) {
                    const score = (isGunfire ? 220 : 165) - age * 45 - contact.pathDist * 0.12;
                    if (score > bestClearScore) {
                        bestClearScore = score;
                        bestClearCue = {
                            x: contact.x,
                            y: contact.y,
                            age,
                            dist: contact.pathDist,
                            isGunfire,
                            isCornerSeam: contact.isCornerSeam
                        };
                    }
                }
            }
        }
    }

    const intelMap = bot.team === "CT" ? world.sharedEnemyIntelCT : world.sharedEnemyIntelT;
    if (intelMap) {
        for (const key in intelMap) {
            const intel = intelMap[key];
            if (!intel || !intel.enemy || intel.enemy.isDead || intel.isSpotCleared) continue;
            const age = world.gameTime - intel.time;
            if (age > 3.2) continue;
            const ix = intel.x !== undefined ? intel.x : intel.enemy.x;
            const iy = intel.y !== undefined ? intel.y : intel.enemy.y;

            const contact = resolveSoundContactPoint(bot, ix, iy, intel.enemy.vx || 0, intel.enemy.vy || 0, 780);
            if (!contact) continue;
            const contactAng = Math.atan2(contact.y - bot.y, contact.x - bot.x);
            if (isBehindFrontLock(contactAng)) continue;

            const score = (intel.fromSixthSense ? 280 : 185) - age * 45 - contact.pathDist * 0.12;
            if (score > bestClearScore) {
                bestClearScore = score;
                bestClearCue = {
                    x: contact.x,
                    y: contact.y,
                    age,
                    dist: contact.pathDist,
                    isGunfire: true,
                    isCornerSeam: contact.isCornerSeam
                };
            }
        }
    }

    if (bot.team === "T" && hasActiveDefuseInfoForT(bot) && !bot.isDefuseCornerSweeping) {
        const distToBomb = Math.hypot(c4State.plantX - bot.x, c4State.plantY - bot.y);
        if (distToBomb <= 1050) {
            const defuseAge = c4State.isBeingDefused
                ? 0
                : Math.max(0, world.gameTime - (c4State.lastDefuseSoundTime ?? -99));
            const bombScore = 260 - defuseAge * 25 - distToBomb * 0.08;
            if (bombScore > bestClearScore) {
                const hasBombLOS = getMapLineOfSight(bot.x, bot.y, c4State.plantX, c4State.plantY);
                const bombApex = !hasBombLOS
                    ? getCornerPeekPrefireTarget(bot, c4State.plantX, c4State.plantY, 0, 0)
                    : null;
                const bombContact = (!hasBombLOS && !bombApex)
                    ? resolveSoundContactPoint(bot, c4State.plantX, c4State.plantY, 0, 0, 1050)
                    : null;

                if (hasBombLOS) {
                    bestClearScore = bombScore;
                    bestClearCue = { x: c4State.plantX, y: c4State.plantY, age: defuseAge, dist: distToBomb, isGunfire: true, isDefuseCue: true };
                } else if (bombApex) {
                    bestClearScore = bombScore;
                    bestClearCue = { x: bombApex.x, y: bombApex.y, age: defuseAge, dist: distToBomb, isGunfire: true, isCornerSeam: true, isDefuseCue: true };
                } else if (bombContact) {
                    bestClearScore = bombScore;
                    bestClearCue = { x: bombContact.x, y: bombContact.y, age: defuseAge, dist: distToBomb, isGunfire: true, isCornerSeam: true, isDefuseCue: true };
                }
            }
        }
    }

    if (bestClearCue) {
        const hasLOS = getMapLineOfSight(bot.x, bot.y, bestClearCue.x, bestClearCue.y);
        const rawAng = Math.atan2(bestClearCue.y - bot.y, bestClearCue.x - bot.x);
        const cueAge = bestClearCue.age ?? 0;
        const cueDist = bestClearCue.dist ?? Math.hypot(bestClearCue.x - bot.x, bestClearCue.y - bot.y);
        const isUrgent = Boolean(
            bestClearCue.isDefuseCue ||
            (bestClearCue.isGunfire && cueAge < 2.0 && cueDist <= 720) ||
            (!bestClearCue.isGunfire && cueAge < 1.8 && cueDist <= FOOTSTEP_LISTEN_RADIUS)
        );

        // Hold non-LOS acoustic gaze direction for 1.1s so alternating footsteps from two entrances never whip the bot's head
        if (!hasLOS && !bestClearCue.isCornerSeam && !bestClearCue.isDefuseCue &&
            bot.gazeCueLock && world.gameTime < bot.gazeCueLock.until &&
            Math.abs(normalizeAngle(rawAng - bot.gazeCueLock.angle)) > 0.65) {
            bot._gazeCueHasLOS = false;
            bot._gazeCueIsUrgent = bot.gazeCueLock.isUrgent;
            return bot.gazeCueLock.angle;
        }

        bot.gazeCueLock = { angle: rawAng, isUrgent, until: world.gameTime + 1.1 };
        bot._gazeCueHasLOS = hasLOS || Boolean(bestClearCue.isCornerSeam);
        bot._gazeCueIsCornerSeam = Boolean(bestClearCue.isCornerSeam);
        bot._gazeCueIsUrgent = isUrgent;
        return rawAng;
    }

    if (frontLockAngle !== null) {
        bot._gazeCueHasLOS = false;
        bot._gazeCueIsUrgent = true;
        return frontLockAngle;
    }

    bot._gazeCueHasLOS = false;
    return null;
}

function isRearGazeBlocked(bot, candidateAngle, isMoving) {
    const recentlyHit = bot.lastHitBy && !bot.lastHitBy.isDead && (world.gameTime - bot.lastHitTime < 1.5);
    const frontLockAngle = getFrontThreatGazeLockAngle(bot);
    const rearCfg = getEffectiveRearAwarenessConfig(bot);

    const closeRearAudioNow = Boolean(
        bot.lastHeardSound &&
        (!bot.lastHeardSound.shooter || (!bot.lastHeardSound.shooter.isDead && bot.lastHeardSound.shooter.team !== bot.team)) &&
        (world.gameTime - bot.lastHeardSound.time < 1.4) &&
        Math.hypot(bot.lastHeardSound.x - bot.x, bot.lastHeardSound.y - bot.y) <= 300
    );

    if (frontLockAngle !== null && !recentlyHit && !closeRearAudioNow) {
        const diffFromLock = Math.abs(normalizeAngle(candidateAngle - frontLockAngle));
        if (diffFromLock <= 0.45) {
            return false;
        }
        if (diffFromLock > rearCfg.frontLockConeRad) {
            return true;
        }
    }

    if (bot.isHoldingCrossfire || bot.isDefusing || bot.executePhase === "PLANT_LOCK" || bot.isExitingSmoke || bot.isADPeeking || bot.pendingUtilityThrow || bot.isQuickCornerPeeking || bot.isCornerPreAngling || Boolean(bot.tAttackPeekState)) {
        return false;
    }

    const enforcingForwardApproach = Boolean(bot.isApproachingSite);
    if (!isMoving && !enforcingForwardApproach) {
        return false;
    }

    const heardGunfireRecently = bot.lastHeardSound &&
        (bot.lastHeardSound.type === "firing_trace" || bot.lastHeardSound.type === "visual") &&
        (world.gameTime - bot.lastHeardSound.time < 3.2);
    const heardCloseFootstepRecently = bot.lastHeardSound &&
        (bot.lastHeardSound.type === "footstep" || bot.lastHeardSound.type === "ripple") &&
        (world.gameTime - bot.lastHeardSound.time < 2.2) &&
        Math.hypot(bot.lastHeardSound.x - bot.x, bot.lastHeardSound.y - bot.y) <= Math.max(FOOTSTEP_LISTEN_RADIUS, rearCfg.flankSoundTurnDist);
    const hasDirectVisualTarget = bot.targetEnemy && !bot.targetEnemy.isDead &&
        getMapLineOfSight(bot.x, bot.y, bot.targetEnemy.x, bot.targetEnemy.y);
    const hasRecentSighting = Boolean(
        bot.lastSeenEnemyPos &&
        (!bot.lastSeenEnemy || !bot.lastSeenEnemy.isDead) &&
        (world.gameTime - bot.lastSeenEnemyPos.time < 3.6)
    );
    const contestingDefuse = bot.team === "T" && c4State.isPlanted && (c4State.isBeingDefused || hasActiveDefuseInfoForT(bot));
    if (recentlyHit || heardGunfireRecently || heardCloseFootstepRecently || hasDirectVisualTarget || hasRecentSighting || contestingDefuse) {
        return false;
    }

    const forwardAxis = (bot.forwardProgressAngle !== undefined && bot.forwardProgressAngle !== null)
        ? bot.forwardProgressAngle
        : ((Math.hypot(bot.vx || 0, bot.vy || 0) > 15) ? Math.atan2(bot.vy, bot.vx) : bot.angle);

    const maxCone = enforcingForwardApproach ? (100 * Math.PI / 180) : (105 * Math.PI / 180);
    return Math.abs(normalizeAngle(candidateAngle - forwardAxis)) > maxCone;
}

// Redirects non-combat look angles away from close walls (< minClearance) with angular hysteresis to prevent ray jumping
function sanitizeOpenLookAngle(bot, desiredAngle, minClearance = 105) {
    if (!bot || desiredAngle === null || desiredAngle === undefined || !Number.isFinite(desiredAngle)) {
        return desiredAngle;
    }
    const muzzleDist = (bot.radius || TORSO_RADIUS) + 3;
    const startX = bot.x + Math.cos(desiredAngle) * muzzleDist;
    const startY = bot.y + Math.sin(desiredAngle) * muzzleDist;
    if (!checkWallCollision(startX, startY, 1.5)) {
        const hit = getRayObstacleEndpoint(startX, startY, desiredAngle, 260);
        if (Math.hypot(hit.x - startX, hit.y - startY) >= minClearance) {
            bot.sanitizedLookCache = null;
            return desiredAngle;
        }
    }

    const cache = bot.sanitizedLookCache;
    if (cache && world.gameTime < cache.until && Math.abs(normalizeAngle(cache.angle - desiredAngle)) < 1.35) {
        const csx = bot.x + Math.cos(cache.angle) * muzzleDist;
        const csy = bot.y + Math.sin(cache.angle) * muzzleDist;
        if (!checkWallCollision(csx, csy, 3)) {
            const cHit = getRayObstacleEndpoint(csx, csy, cache.angle, 260);
            if (Math.hypot(cHit.x - csx, cHit.y - csy) >= 65) {
                return cache.angle;
            }
        }
    }

    const prevSanitized = cache ? cache.angle : desiredAngle;
    let bestAngle = desiredAngle;
    let bestScore = -Infinity;

    for (let i = 0; i < 24; i++) {
        const candAng = normalizeAngle(desiredAngle + (i * Math.PI) / 12);
        const sx = bot.x + Math.cos(candAng) * muzzleDist;
        const sy = bot.y + Math.sin(candAng) * muzzleDist;
        if (checkWallCollision(sx, sy, 3)) continue;

        const hit = getRayObstacleEndpoint(sx, sy, candAng, 340);
        const clearDist = Math.hypot(hit.x - sx, hit.y - sy);
        if (clearDist < 55) continue;

        const angDiff = Math.abs(normalizeAngle(candAng - desiredAngle));
        const continuityBonus = -Math.abs(normalizeAngle(candAng - prevSanitized)) * 72;
        const clearanceScore = Math.min(340, clearDist) + (clearDist >= minClearance ? 140 : -120);
        const score = clearanceScore - angDiff * 70 + continuityBonus;
        if (score > bestScore) {
            bestScore = score;
            bestAngle = candAng;
        }
    }

    bot.sanitizedLookCache = { angle: bestAngle, until: world.gameTime + 0.85 };
    return bestAngle;
}

// Detects enemy bullets passing inside the bot's vision cone that originated from behind/flank
function evaluateRearBulletFlyby(bot, dt) {
    if ((bot.rearBulletSweepTimer || 0) > 0) {
        bot.rearBulletSweepTimer = Math.max(0, bot.rearBulletSweepTimer - dt);
        return;
    }
    if (!world.bullets || world.bullets.length === 0) return;

    for (let i = 0; i < world.bullets.length; i++) {
        const b = world.bullets[i];
        if (!b || b.owner?.team === bot.team) continue;

        const dBullet = Math.hypot(b.x - bot.x, b.y - bot.y);
        if (dBullet > 340) continue;

        if (!getMapLineOfSight(bot.x, bot.y, b.x, b.y)) continue;

        const bulletTravelAng = Math.atan2(b.vy || 0, b.vx || 0);
        const bulletOriginAng = normalizeAngle(bulletTravelAng + Math.PI);

        if (dBullet <= 220 && !bot.targetEnemy) {
            const rayEnd = getRayObstacleEndpoint(bot.x, bot.y, bulletOriginAng, 1600);
            const clearRayDist = Math.hypot(rayEnd.x - bot.x, rayEnd.y - bot.y);
            if (clearRayDist >= 860) {
                bot._longRangeFlybyThreat = {
                    x: rayEnd.x - Math.cos(bulletOriginAng) * 18,
                    y: rayEnd.y - Math.sin(bulletOriginAng) * 18,
                    until: world.gameTime + 2.4
                };
            }
        }

        if (getDifficultyConfig().allowRearSnap) {
            bot.rearBulletSweepTimer = 0.55;
            bot.rearBulletTargetAngle = bulletOriginAng;
            break;
        }
    }
}

// Brief (0.28s) shoulder-check when isolated late in the round with an open rear corridor and no teammate behind
function evaluateIsolatedRearCheck(bot, hasThreat, dt) {
    if (!bot || world.gameMode === "PRACTICE" || matchState.roundPhase !== "COMBAT") {
        if (bot) bot.isolatedRearCheckRemaining = 0;
        return null;
    }

    const blockedByAction = hasThreat || bot.isDefusing || bot.executePhase === "PLANT_LOCK" ||
        Boolean(bot.targetEnemy) || Boolean(bot.smokeHoldState) || Boolean(bot.pendingUtilityThrow) ||
        Boolean(bot.postThrowHoldState) || (bot.rearBulletSweepTimer || 0) > 0;
    const hasActiveFrontCue = getFrontThreatGazeLockAngle(bot) !== null ||
        (bot.lastHeardSound && (world.gameTime - bot.lastHeardSound.time < 2.8));

    if (blockedByAction || hasActiveFrontCue) {
        bot.isolatedRearCheckRemaining = 0;
        return null;
    }

    const roundElapsed = 115 - matchState.roundTimer;
    const mySquad = bot.team === "CT" ? world.livingCT : world.livingT;
    const enemySquad = bot.team === "CT" ? world.livingT : world.livingCT;
    const isLateOrIsolated = roundElapsed >= 24.0 || c4State.isPlanted || mySquad.length <= 2;

    if (!isLateOrIsolated || enemySquad.length === 0) {
        bot.isolatedRearCheckRemaining = 0;
        return null;
    }

    const rearCfg = getEffectiveRearAwarenessConfig(bot);
    if ((bot.isolatedRearCheckRemaining || 0) > 0) {
        bot.isolatedRearCheckRemaining = Math.max(0, bot.isolatedRearCheckRemaining - dt);
        onEvoRearCheckState(bot, true);
        return bot.isolatedRearCheckAngle ?? null;
    }

    if (bot.isolatedRearCheckCooldown === undefined) {
        bot.isolatedRearCheckCooldown = world.gameTime + Math.max(2.5, rearCfg.rearCheckIntervalSec - 1.0) + rnd() * 3.0;
        return null;
    }

    if (world.gameTime >= bot.isolatedRearCheckCooldown) {
        bot.isolatedRearCheckCooldown = world.gameTime + rearCfg.rearCheckIntervalSec + rnd() * 3.2;
        const rearAng = getSmokeRearCheckAngle(bot, bot.angle);
        if (rearAng !== null) {
            bot.isolatedRearCheckAngle = rearAng;
            bot.isolatedRearCheckRemaining = rearCfg.rearCheckDurSec;
            onEvoRearCheckState(bot, true);
            return rearAng;
        }
    }

    return null;
}

// Exact critically-damped angular spring: silky ease-in/ease-out with zero overshoot or robotic velocity jumps
export function smoothRotateBotAngle(bot, targetAngle, speed = 10.0, dt = 0.0166, maxRate = 8.5, snapUrgent = false) {
    if (!Number.isFinite(targetAngle)) return bot.angle;
    const effDt = Math.min(0.05, Math.max(0.001, dt || 0.0166));
    const current = normalizeAngle(bot.angle);
    const diff = normalizeAngle(targetAngle - current);

    const springStale = !bot._headSpringLastTime || (world.gameTime - bot._headSpringLastTime) > 0.10;
    bot._headSpringLastTime = world.gameTime;
    let vel = (!springStale && Number.isFinite(bot._headAngVel)) ? bot._headAngVel : 0;
    if (Math.abs(diff) < 0.0008 && Math.abs(vel) < 0.01) {
        bot._headAngVel = 0;
        return normalizeAngle(targetAngle);
    }

    const omega = snapUrgent ? Math.min(24.0, speed * 1.8) : Math.min(14.5, speed * 1.35);
    const e0 = -diff;
    const c1 = e0;
    const c2 = vel + omega * e0;
    const decay = Math.exp(-omega * effDt);
    const nextE = (c1 + c2 * effDt) * decay;
    let nextVel = (c2 - omega * (c1 + c2 * effDt)) * decay;

    let step = nextE - e0;
    const maxStep = (snapUrgent ? Math.max(maxRate, 11.5) : maxRate) * effDt;
    if (step > maxStep) {
        step = maxStep;
        nextVel = maxStep / effDt;
    } else if (step < -maxStep) {
        step = -maxStep;
        nextVel = -maxStep / effDt;
    }

    bot._headAngVel = nextVel;
    return normalizeAngle(current + step);
}

// Player-like free-look sightline scanner: lets bots glance across real nearby corners, doors & flanks at any time
function applyUniversalFreeLook(bot, primaryAngle, isMoving, hasThreat, dt) {
    if (hasThreat || bot.isPatrolling || bot.isDefusing || bot.executePhase === "PLANT_LOCK" ||
        bot.isScoped || bot.pendingUtilityThrow || bot.isQuickCornerPeeking ||
        bot.isCornerPreAngling || Boolean(bot.tAttackPeekState) || Boolean(bot.targetEnemy)) {
        if (bot._freeLookState) {
            bot._freeLookState.mode = "PRIMARY";
            bot._freeLookState.timer = 0.75 + rnd() * 0.65;
        }
        return primaryAngle;
    }

    const activePreAimLock = Boolean(bot.spotPeekPreAimUntil && world.gameTime <= bot.spotPeekPreAimUntil);
    if (bot.isHoldingCrossfire || bot.isApproachingSite || activePreAimLock || Boolean(bot.smokeHoldState) || Boolean(bot.smokeBackoutHold)) {
        if (bot._freeLookState) {
            bot._freeLookState.mode = "PRIMARY";
            bot._freeLookState.timer = 1.0 + rnd() * 0.8;
        }
        const holdDrift = Math.sin(world.gameTime * 1.35 + (bot.id || 1) * 1.91) * 0.055;
        return normalizeAngle(primaryAngle + holdDrift);
    }

    if (!bot._freeLookState) {
        bot._freeLookState = {
            mode: "PRIMARY",
            timer: 0.65 + rnd() * 1.15,
            glanceAngle: primaryAngle
        };
    }

    const st = bot._freeLookState;
    st.timer -= dt;

    if (st.mode === "GLANCE") {
        if (st.timer <= 0) {
            st.mode = "PRIMARY";
            st.timer = isMoving ? (1.45 + rnd() * 1.15) : (1.25 + rnd() * 1.45);
            return primaryAngle;
        }
        return sanitizeOpenLookAngle(bot, st.glanceAngle, 80);
    }

    if (st.timer <= 0) {
        const maxGlanceCone = isMoving ? 0.78 : 1.15;
        const candidates = [];
        for (let i = 0; i < TACTICAL_CORNERS.length; i++) {
            const c = TACTICAL_CORNERS[i];
            const d = Math.hypot(c.x - bot.x, c.y - bot.y);
            if (d < 70 || d > 440) continue;
            const ang = Math.atan2(c.y - bot.y, c.x - bot.x);
            const delta = Math.abs(normalizeAngle(ang - primaryAngle));
            if (delta < 0.22 || delta > maxGlanceCone) continue;
            if (!getMapLineOfSight(bot.x, bot.y, c.x, c.y)) continue;
            candidates.push({ ang, score: 260 - d * 0.35 + (rnd() - 0.5) * 90 });
        }

        if (candidates.length === 0) {
            const muzzleDist = (bot.radius || TORSO_RADIUS) + 4;
            for (const off of [0.45, -0.45, 0.75, -0.75]) {
                const candAng = normalizeAngle(primaryAngle + off);
                const sx = bot.x + Math.cos(candAng) * muzzleDist;
                const sy = bot.y + Math.sin(candAng) * muzzleDist;
                if (checkWallCollision(sx, sy, 3)) continue;
                const hit = getRayObstacleEndpoint(sx, sy, candAng, 320);
                const clearDist = Math.hypot(hit.x - sx, hit.y - sy);
                if (clearDist >= 135) {
                    candidates.push({ ang: candAng, score: clearDist + (rnd() - 0.5) * 110 });
                }
            }
        }

        if (candidates.length > 0) {
            candidates.sort((a, b) => b.score - a.score);
            const pick = candidates[Math.floor(rnd() * Math.min(2, candidates.length))];
            st.glanceAngle = pick.ang;
            st.mode = "GLANCE";
            st.timer = isMoving ? (0.20 + rnd() * 0.14) : (0.28 + rnd() * 0.18);
            return sanitizeOpenLookAngle(bot, st.glanceAngle, 80);
        }

        st.timer = 0.8 + rnd() * 0.8;
    }

    const seed = (bot.id || 1) * 1.91;
    const handDrift = (
        Math.sin(world.gameTime * 1.55 + seed) * 0.65 +
        Math.sin(world.gameTime * 0.72 + seed * 1.7) * 0.35
    ) * 0.105;
    return normalizeAngle(primaryAngle + handDrift);
}

export function getUrgentNearbySound(bot, maxRange = 260, maxAge = 0.85) {
    if (!bot || bot.isDead) return null;
    const sound = bot.lastHeardSound;
    if (!sound || !Number.isFinite(sound.time)) return null;

    const age = world.gameTime - sound.time;
    if (age < 0 || age > maxAge) return null;

    if (sound.shooter && (!sound.shooter.isDead && sound.shooter.team === bot.team)) return null;

    if (bot.team === "CT" && !c4State.isPlanted && isHarmlessCourtyardMidSpam(bot, sound.x, sound.y, sound.type)) {
        return null;
    }

    const dist = Math.hypot(sound.x - bot.x, sound.y - bot.y);
    if (dist > maxRange) return null;

    return { ...sound, dist, age };
}

export function updateBotHeadOrientation(bot, lookAngle, isMoving, hasThreat, dt) {
    if (bot.antiFlashTimer > 0) {
        bot.postSmokeSweepTimer = 0;
        bot.rearBulletSweepTimer = 0;
        bot.angle = smoothRotateBotAngle(bot, bot.antiFlashAngle, 16.0, dt, 15.0, true);
        return;
    }
    if (!bot.targetEnemy && !bot.isDefusing && bot.executePhase !== "PLANT_LOCK" &&
        bot._urgentSoundLookAngle !== undefined && world.gameTime < (bot._urgentSoundLookUntil || 0)) {
        const urgentLook = isInsideSmoke(bot.x, bot.y, 12)
            ? bot._urgentSoundLookAngle
            : sanitizeOpenLookAngle(bot, bot._urgentSoundLookAngle, 65);
        bot.angle = smoothRotateBotAngle(bot, urgentLook, 13.5, dt, 12.5, true);
        return;
    }

    evaluateRearBulletFlyby(bot, dt);
    if ((bot.rearBulletSweepTimer || 0) > 0 && !hasThreat && bot.rearBulletTargetAngle !== undefined) {
        const rearLook = sanitizeOpenLookAngle(bot, bot.rearBulletTargetAngle, 75);
        bot.angle = smoothRotateBotAngle(bot, rearLook, 11.0, dt, 9.2, true);
        return;
    }

    if ((bot.utilityLookLockTimer || 0) > 0 && bot.utilityLookAngle !== undefined) {
        if (bot.pendingUtilityThrow || !bot.isApproachingSite || !isRearGazeBlocked(bot, bot.utilityLookAngle, true)) {
            bot.angle = smoothRotateBotAngle(bot, bot.utilityLookAngle, 11.0, dt, 8.8, true);
            return;
        }
    }

    // Tier 1/2: Direct-LOS cues and urgent close gunfire/footsteps override forward corner pre-aims
    const rawGazeHoldAngle = getActiveGazeHoldAngle(bot);
    const hasExplicitCornerAim = lookAngle !== null && lookAngle !== undefined;
    const allowUrgentAudioTurn = Boolean(bot._gazeCueIsUrgent) && !bot.isDefusing && bot.executePhase !== "PLANT_LOCK";
    if (rawGazeHoldAngle !== null && (!hasThreat || allowUrgentAudioTurn) &&
        (bot._gazeCueHasLOS || bot._gazeCueIsUrgent || !hasExplicitCornerAim) &&
        !isRearGazeBlocked(bot, rawGazeHoldAngle, isMoving)) {
        const gazeHoldAngle = (bot._gazeCueHasLOS || bot._gazeCueIsCornerSeam)
            ? rawGazeHoldAngle
            : sanitizeOpenLookAngle(bot, rawGazeHoldAngle, 65);
        bot.postSmokeSweepTimer = 0;
        bot.transitScanAngle = 0;
        bot.isolatedRearCheckRemaining = 0;
        const turnDelta = Math.abs(normalizeAngle(gazeHoldAngle - bot.angle));
        const isLargeRearTurn = turnDelta > (Math.PI * 0.55);
        const turnSpeed = isLargeRearTurn ? 9.5 : 11.5;
        const maxTurnRate = isLargeRearTurn ? 8.2 : 9.2;
        bot.angle = smoothRotateBotAngle(bot, gazeHoldAngle, turnSpeed, dt, maxTurnRate, Boolean(bot._gazeCueIsUrgent));
        return;
    }

    const isolatedRearAngle = evaluateIsolatedRearCheck(bot, hasThreat, dt);
    if (isolatedRearAngle !== null) {
        const rearGlance = sanitizeOpenLookAngle(bot, isolatedRearAngle, 75);
        bot.angle = smoothRotateBotAngle(bot, rearGlance, 10.5, dt, 8.8, false);
        return;
    }

    // Smooth 180-degree check within 0.5s after exiting a smoke cluster when no sound cues exist
    if ((bot.postSmokeSweepTimer || 0) > 0) {
        const wasShotRecently = bot.lastHitBy && !bot.lastHitBy.isDead && (world.gameTime - bot.lastHitTime < 0.45);
        if (hasThreat || wasShotRecently) {
            bot.postSmokeSweepTimer = 0;
        } else {
            bot.postSmokeSweepTimer = Math.max(0, bot.postSmokeSweepTimer - dt);
            const progress = 1.0 - (bot.postSmokeSweepTimer / 0.5);
            const sweepPhase = Math.sin(progress * Math.PI * 2);
            const dir = bot.postSmokeSweepDir || 1;
            const rawSweepAngle = normalizeAngle((bot.postSmokeSweepBaseAngle ?? bot.angle) + dir * sweepPhase * (Math.PI / 2));
            const sweepAngle = sanitizeOpenLookAngle(bot, rawSweepAngle, 85);
            bot.angle = smoothRotateBotAngle(bot, sweepAngle, 10.5, dt, 8.5, false);
            return;
        }
    }

    if (lookAngle !== null && lookAngle !== undefined) {
        const rawLookAngle = (!hasThreat && isPointingAtPlantedBombWithoutCue(bot, lookAngle))
            ? getOutwardDefuseWatchAngle(bot)
            : lookAngle;
        const isActiveCornerPeek = Boolean(bot.isQuickCornerPeeking || bot.isCornerPreAngling || bot.tAttackPeekState);
        const cornerClearance = (bot.isHoldingCrossfire || bot.isADPeeking) ? 58 : 105;
        const baseLookAngle = (hasThreat || isActiveCornerPeek)
            ? rawLookAngle
            : sanitizeOpenLookAngle(bot, rawLookAngle, cornerClearance);
        if (hasThreat || isActiveCornerPeek || !isRearGazeBlocked(bot, baseLookAngle, isMoving)) {
            bot.transitScanAngle = 0;
            const freeLookedAngle = applyUniversalFreeLook(bot, baseLookAngle, isMoving, hasThreat, dt);
            const rotSpeed = isActiveCornerPeek ? 13.0 : (hasThreat ? 11.5 : 7.8);
            const rotCap = isActiveCornerPeek ? 12.0 : (hasThreat ? 9.5 : 7.2);
            bot.angle = smoothRotateBotAngle(bot, freeLookedAngle, rotSpeed, dt, rotCap, hasThreat || isActiveCornerPeek);
            return;
        }
    }

    // Tier 3: Suspicious spots + DOOM+ cross-game danger spots (with 0.40s gaze hysteresis and open-corridor check)
    const suspiciousSpot = getRelevantSuspiciousSpot(bot) ||
        getPersistentDangerSpotsForBot(bot, c4State.isPlanted ? "POST_PLANT" : "PRE_PLANT", 560)
            .find(sd => !isSectorRecentlyCleared(bot.team, sd.x, sd.y, 135) && getMapLineOfSight(bot.x, bot.y, sd.x, sd.y)) ||
        null;
    if (suspiciousSpot && (!isMoving || getMapLineOfSight(bot.x, bot.y, suspiciousSpot.x, suspiciousSpot.y))) {
        const spotAngle = sanitizeOpenLookAngle(bot, Math.atan2(suspiciousSpot.y - bot.y, suspiciousSpot.x - bot.x), 105);
        if (!isRearGazeBlocked(bot, spotAngle, isMoving) && !isPointingAtPlantedBombWithoutCue(bot, spotAngle)) {
            bot.transitScanAngle = 0;
            bot.smoothGazeCache = { angle: spotAngle, until: world.gameTime + 0.40 };
            const freeSpotAngle = applyUniversalFreeLook(bot, spotAngle, isMoving, false, dt);
            bot.angle = smoothRotateBotAngle(bot, freeSpotAngle, 7.2, dt, 7.0, false);
            return;
        }
    }

    if (bot.smoothGazeCache && world.gameTime < bot.smoothGazeCache.until &&
        !isRearGazeBlocked(bot, bot.smoothGazeCache.angle, isMoving) &&
        !isPointingAtPlantedBombWithoutCue(bot, bot.smoothGazeCache.angle)) {
        const cachedAngle = sanitizeOpenLookAngle(bot, bot.smoothGazeCache.angle, 105);
        const freeCachedAngle = applyUniversalFreeLook(bot, cachedAngle, isMoving, false, dt);
        bot.angle = smoothRotateBotAngle(bot, freeCachedAngle, 6.8, dt, 6.8, false);
        return;
    }

    const baseAxis = (isMoving && bot.forwardProgressAngle !== undefined && bot.forwardProgressAngle !== null)
        ? bot.forwardProgressAngle
        : ((Math.hypot(bot.vx || 0, bot.vy || 0) > 15) ? Math.atan2(bot.vy, bot.vx) : bot.angle);
    const freeIdleAngle = applyUniversalFreeLook(bot, sanitizeOpenLookAngle(bot, baseAxis, 95), isMoving, false, dt);
    bot.angle = smoothRotateBotAngle(bot, freeIdleAngle, 6.2, dt, 6.5, false);
}

/* ==========================================================================
   CORRIDOR FLOW, SMOKE NAVIGATION & CONTINUOUS BODY LOCOMOTION
   ========================================================================== */
const SECTOR_ALT_EXITS = {
    northEast: [
        { x: 2038, y: 542 }, // A Short Site A doorway
        { x: 1715, y: 542 }, // Extended A Short catwalk mouth
        { x: 1860, y: 200 }, // A Long ramp entry
        { x: 2225, y: 540 }, // CT Ramp to Site A
        { x: 1280, y: 445 }  // A Long <-> A Short wall gap
    ],
    southEast: [
        { x: 2040, y: 1561 }, // Top Maze Lane east exit
        { x: 2050, y: 1712 }, // Mid Maze Lane east exit
        { x: 2050, y: 1877 }, // Bottom Maze Lane east exit
        { x: 2245, y: 1435 }, // Widened B Doors (west)
        { x: 2375, y: 1435 }  // Widened B Doors (east)
    ]
};

const CT_SPAWN_WALL_BYPASSES = [
    // North CT-spawn wall { x: 1850, y: 820, w: 400, h: 90 } — strictly scoped to y=[680..1045]
    {
        xMin: 1835, xMax: 2265, destXMin: 1825, destXMax: 2275,
        sideAMin: 680, sideAYMax: 825, sideBYMin: 905, sideBMax: 1045,
        westCornerX: 1790, eastCornerX: 2310, midX: 2050,
        sideAY: 785, sideBY: 945
    },
    // South CT-spawn wall { x: 1850, y: 1050, w: 200, h: 45 } — strictly scoped above B-Doors wall (y <= 1195)
    {
        xMin: 1835, xMax: 2065, destXMin: 1825, destXMax: 2075,
        sideAMin: 915, sideAYMax: 1055, sideBYMin: 1090, sideBMax: 1195,
        westCornerX: 1790, eastCornerX: 2105, midX: 1950,
        sideAY: 1020, sideBY: 1125
    },
    // CT Corridor L-Wall W48/W53 { x: 1575..2371, y: 1189..1259 } — west end is sealed by W47, so always wrap EAST via x=2435
    {
        xMin: 1580, xMax: 2375, destXMin: 1560, destXMax: 2420,
        sideAMin: 1095, sideAYMax: 1200, sideBYMin: 1260, sideBMax: 1390,
        westCornerX: 2435, eastCornerX: 2435, midX: 1580,
        sideAY: 1150, sideBY: 1295
    },
    // Maze North / Outside B-Doors divider wall W36/W27 — strictly below W48 (y >= 1265); west wraps via Mid Connector (1733, 1485), east via B Doors (2265, 1505)
    {
        xMin: 1775, xMax: 2205, destXMin: 1765, destXMax: 2220,
        sideAMin: 1265, sideAYMax: 1390, sideBYMin: 1455, sideBMax: 1600,
        westCornerX: 1733, eastCornerX: 2265, midX: 1990,
        sideAY: 1345, sideBY: 1485, eastSideBY: 1505
    }
];

export function hasWallCoverNearby(x, y, checkDist = 42) {
    for (let d = 0; d < 8; d++) {
        const wa = d * (Math.PI / 4);
        if (checkWallCollision(x + Math.cos(wa) * checkDist, y + Math.sin(wa) * checkDist, 10)) {
            return true;
        }
    }
    return false;
}

export function isTightCorridorAround(x, y, travelAngle, radius = 16) {
    const leftAng = travelAngle - Math.PI / 2;
    const rightAng = travelAngle + Math.PI / 2;
    return checkWallCollision(x + Math.cos(leftAng) * 38, y + Math.sin(leftAng) * 38, radius) ||
        checkWallCollision(x + Math.cos(rightAng) * 38, y + Math.sin(rightAng) * 38, radius);
}

// Offsets crosshair away from the adjacent cover wall: wide (18-26px) against rushes, tight (8-12px) for AWP/lurks
export function applyDynamicCrosshairHoldOffset(bot, anchorPos, rawWatchAngle) {
    if (!bot || rawWatchAngle === null || rawWatchAngle === undefined) return rawWatchAngle;
    const isAWP = bot.getEquippedKey() === "AWP";
    const roundElapsed = 115 - matchState.roundTimer;

    const recentFootsteps = bot.lastHeardSound &&
        (bot.lastHeardSound.type === "footstep" || bot.lastHeardSound.type === "ripple") &&
        (world.gameTime - bot.lastHeardSound.time < 2.4);
    const expectFastSwing = !isAWP && (recentFootsteps || roundElapsed < 18.0 || isTFastExecuteActive());

    const pxOffset = isAWP ? 9 : (expectFastSwing ? 22 : 12);
    const watchDist = 220;

    const leftAng = rawWatchAngle - Math.PI / 2;
    const rightAng = rawWatchAngle + Math.PI / 2;
    const wallLeft = checkWallCollision(anchorPos.x + Math.cos(leftAng) * 34, anchorPos.y + Math.sin(leftAng) * 34, 10);
    const wallRight = checkWallCollision(anchorPos.x + Math.cos(rightAng) * 34, anchorPos.y + Math.sin(rightAng) * 34, 10);

    if (wallLeft === wallRight) return rawWatchAngle;
    const openDir = wallLeft ? 1 : -1;
    const angularShift = Math.atan2(pxOffset, watchDist) * openDir;
    return normalizeAngle(rawWatchAngle + angularShift);
}

// Natural WASD figure-eight footwork around a latched anchor while holding forward aim
export function getTWaitingPatrolPlan(bot, anchorPos, dt, watchPos = null, maxRadius = 20) {
    const rawAnchor = anchorPos || { x: bot.x, y: bot.y };
    const needFreshAnchor = !bot.tWaitAnchor ||
        (world.gameTime - (bot.tWaitAnchor.lastUsedAt || -99)) > 0.35 ||
        Math.hypot(bot.tWaitAnchor.x - rawAnchor.x, bot.tWaitAnchor.y - rawAnchor.y) > 85;

    if (needFreshAnchor) {
        const snapped = snapToWalkablePos(rawAnchor.x, rawAnchor.y, bot.radius + 3);
        bot.tWaitAnchor = { x: snapped.x, y: snapped.y, lastUsedAt: world.gameTime };
    } else {
        bot.tWaitAnchor.lastUsedAt = world.gameTime;
    }

    const anchor = { x: bot.tWaitAnchor.x, y: bot.tWaitAnchor.y };
    const distToAnchor = Math.hypot(anchor.x - bot.x, anchor.y - bot.y);

    const activeGaze = getActiveGazeHoldAngle(bot);
    const susSpot = getRelevantSuspiciousSpot(bot);
    let watchAngle = activeGaze;
    if (watchAngle === null && susSpot) {
        watchAngle = Math.atan2(susSpot.y - bot.y, susSpot.x - bot.x);
    }
    if (watchAngle === null && watchPos && Math.hypot(watchPos.x - bot.x, watchPos.y - bot.y) > 35) {
        watchAngle = getForwardCornerPreAimAngle(bot, watchPos.x, watchPos.y) ??
            Math.atan2(watchPos.y - bot.y, watchPos.x - bot.x);
    }
    if (watchAngle === null) {
        const nearestCorner = TACTICAL_CORNERS
            .filter(c => {
                const d = Math.hypot(c.x - bot.x, c.y - bot.y);
                return d >= 65 && d <= 420 && getMapLineOfSight(bot.x, bot.y, c.x, c.y);
            })
            .sort((a, b) => Math.hypot(a.x - bot.x, a.y - bot.y) - Math.hypot(b.x - bot.x, b.y - bot.y))[0];
        watchAngle = nearestCorner
            ? Math.atan2(nearestCorner.y - bot.y, nearestCorner.x - bot.x)
            : (bot.forwardProgressAngle ?? bot.angle);
    }

    bot.isPatrolling = false;
    bot.isCrouching = false;

    if (bot.getEquippedKey() === "AWP") {
        return {
            dest: anchor,
            lookAngle: watchAngle,
            hold: distToAnchor <= 18,
            isADPeeking: false
        };
    }

    if (distToAnchor <= 46) {
        const wasdDest = getDefenseADStrafeDest(bot, anchor, watchAngle, dt, maxRadius, false);
        return {
            dest: wasdDest,
            lookAngle: watchAngle,
            hold: false,
            isADPeeking: true
        };
    }

    return {
        dest: anchor,
        lookAngle: watchAngle,
        hold: false,
        isADPeeking: false
    };
}

function getCorridorRightOfWayScore(entity, goalPriority = 0) {
    if (!entity) return -Infinity;
    if (!entity.isBot) return 1000;
    let score = goalPriority;
    if (entity.hasC4 || entity === c4State.designatedDefuser || entity.isDefusing) score += 500;
    if (entity.targetEnemy) score += 350;
    if (entity.isAggroPushing || (entity.macroGoal && entity.macroGoal.type === "SUPPORT")) score += 80;
    score += (entity.id || 0) * 0.01;
    return score;
}

function findAlternateExitOrAngle(bot, blockingMate, currentDest, wantsToHold) {
    const angToMate = Math.atan2(blockingMate.y - bot.y, blockingMate.x - bot.x);

    if (wantsToHold || bot.isPatrolling || bot.isHoldingCrossfire) {
        if (bot.team === "CT" && bot.assignedDefenseSpot && !c4State.isPlanted) {
            const newSpot = getDynamicCTOffAngle(bot, bot.assignedDefenseSpot);
            if (newSpot && Math.hypot(newSpot.x - blockingMate.x, newSpot.y - blockingMate.y) > 130) {
                bot.dynamicDefensePos = newSpot;
                bot.isHoldingCrossfire = false;
                return { x: newSpot.x, y: newSpot.y, lookAngle: newSpot.angle, isHoldShift: true };
            }
        }

        const siteKey = (bot.assignedCTStrat?.site === "B" || bot.assignedSite === "B" || c4State.plantSite === "B") ? "B" : "A";
        const patrolPool = SITE_PATROL_POINTS[siteKey] || SITE_PATROL_POINTS.A;
        const altPatrol = patrolPool
            .filter(p => Math.hypot(p.x - blockingMate.x, p.y - blockingMate.y) > 150 && !checkWallCollision(p.x, p.y, bot.radius))
            .sort((a, b) => Math.hypot(a.x - bot.x, a.y - bot.y) - Math.hypot(b.x - bot.x, b.y - bot.y))[0];

        if (altPatrol) {
            bot.patrolTargetPt = altPatrol;
            return { x: altPatrol.x, y: altPatrol.y, lookAngle: null, isHoldShift: true };
        }
    }

    const isNorthEastGoal = currentDest.y < 900 && currentDest.x > 1350;
    const isSouthEastGoal = currentDest.y >= 1150 && currentDest.x > 1350;
    const sectorExits = isNorthEastGoal
        ? SECTOR_ALT_EXITS.northEast
        : (isSouthEastGoal ? SECTOR_ALT_EXITS.southEast : []);

    const validExits = sectorExits
        .map(pt => snapToWalkablePos(pt.x, pt.y, bot.radius))
        .filter(pt => {
            if (Math.hypot(pt.x - blockingMate.x, pt.y - blockingMate.y) < 145) return false;
            if (Math.hypot(pt.x - bot.x, pt.y - bot.y) < 65) return false;
            const angToExit = Math.atan2(pt.y - bot.y, pt.x - bot.x);
            return Math.abs(normalizeAngle(angToExit - angToMate)) > 0.50;
        })
        .sort((a, b) => Math.hypot(a.x - bot.x, a.y - bot.y) - Math.hypot(b.x - bot.x, b.y - bot.y));

    if (validExits.length > 0) {
        return { x: validExits[0].x, y: validExits[0].y, lookAngle: null, isHoldShift: false };
    }

    const flankPt = findMultiAngleSupportPosition(bot, currentDest.x, currentDest.y, blockingMate);
    if (flankPt && Math.hypot(flankPt.x - blockingMate.x, flankPt.y - blockingMate.y) > 135 && !checkWallCollision(flankPt.x, flankPt.y, bot.radius)) {
        return { x: flankPt.x, y: flankPt.y, lookAngle: null, isHoldShift: false };
    }

    return null;
}

function isSmokeCloudFriendlyForBot(bot, cloud, cluster) {
    const ref = cloud || cluster;
    if (!ref) return false;
    if (ref.owner === bot || cluster?.owner === bot) return true;
    if (ref.team === bot.team || ref.owner?.team === bot.team) return true;
    if (cluster?.team === bot.team || cluster?.owner?.team === bot.team) return true;
    if (Array.isArray(cluster?.clouds) && cluster.clouds.length > 0) {
        return cluster.clouds.every(c => c && (c.owner === bot || c.team === bot.team || c.owner?.team === bot.team));
    }
    return false;
}

function assessSmokeBreakDanger(bot, smokeCluster) {
    if (!bot || !smokeCluster) {
        return { dangerScore: 0, isDangerous: false, hasAWP: false, hasFireOrNade: false, hasRecentDeath: false, hasActiveSpam: false, nearbyTs: 1, flashCarrier: null };
    }

    const r = smokeCluster.radius || 210;
    let dangerScore = 0;

    const awpNest = getDeducedAWPTarget(bot.team, smokeCluster.x, smokeCluster.y, 820);
    const hasAWP = Boolean(awpNest && getMapLineOfSight(awpNest.x, awpNest.y, smokeCluster.x, smokeCluster.y));
    if (hasAWP) dangerScore += 0.55;

    const hasFireOrNade = world.firePatches.some(f =>
        f && f.life > 0.45 && Math.hypot(f.x - smokeCluster.x, f.y - smokeCluster.y) <= (r + f.radius + 75)
    ) || world.grenades.some(g =>
        g && (g.type === "HEGRENADE" || g.type === "MOLOTOV") &&
        Math.hypot(g.x - smokeCluster.x, g.y - smokeCluster.y) <= (r + 120)
    );
    if (hasFireOrNade) dangerScore += 0.45;

    const teamDeaths = world.tacticalIntel?.deathZones?.[bot.team] || [];
    const hasRecentDeath = teamDeaths.some(dz =>
        dz && !dz.cleared && world.gameTime < dz.expiresAt &&
        Math.hypot(dz.x - smokeCluster.x, dz.y - smokeCluster.y) <= (r + 145)
    );
    if (hasRecentDeath) dangerScore += 0.38;

    const hasActiveSpam = (world.recentAcousticEvents || []).some(ev =>
        ev && ev.team !== bot.team &&
        (!ev.shooter || !ev.shooter.isDead) &&
        (world.gameTime - ev.time) < 1.8 &&
        Math.hypot(ev.x - smokeCluster.x, ev.y - smokeCluster.y) <= (r + 320)
    ) || Boolean(bot.lastHitBy && !bot.lastHitBy.isDead && (world.gameTime - (bot.lastHitTime || -99)) < 2.0);
    if (hasActiveSpam) dangerScore += 0.34;

    const allies = (bot.team === "CT" ? world.livingCT : world.livingT) || [];
    const nearbyAllies = allies.filter(m =>
        m && !m.isDead && Math.hypot(m.x - smokeCluster.x, m.y - smokeCluster.y) <= (r + 275)
    );
    const flashCarrier = nearbyAllies.find(m => m.hasFlash) || null;
    const activeFlashSwing = getFriendlyFlashWindow(bot, smokeCluster.x, smokeCluster.y) === "SWING_NOW";

    if (activeFlashSwing) dangerScore -= 0.32;
    else if (flashCarrier) dangerScore -= 0.22;
    if (nearbyAllies.length >= 2) dangerScore -= 0.16;
    if ((bot.health || 100) < 48) dangerScore += 0.22;

    const breakCfg = getEffectiveTSmokeBreakConfig();
    const isDangerous = hasAWP || hasFireOrNade || dangerScore >= breakCfg.dangerTolerance;

    return {
        dangerScore,
        isDangerous,
        hasAWP,
        hasFireOrNade,
        hasRecentDeath,
        hasActiveSpam,
        nearbyTs: nearbyAllies.length,
        flashCarrier,
        activeFlashSwing
    };
}

function getSmokeClusterThroughExit(bot, smokeCluster, preferredDest, fanAngleRad = 0) {
    if (!smokeCluster) return preferredDest || { x: bot.x, y: bot.y };

    const useFanSplit = Math.abs(fanAngleRad) > 0.05;

    if (!useFanSplit &&
        preferredDest &&
        Math.hypot(preferredDest.x - bot.x, preferredDest.y - bot.y) > 45 &&
        !isPointInSmokeCluster(preferredDest.x, preferredDest.y, smokeCluster, 18)) {
        return preferredDest;
    }

    if (bot.smokeTraverseCache &&
        world.gameTime < bot.smokeTraverseCache.until &&
        Math.abs((bot.smokeTraverseCache.fanRad || 0) - fanAngleRad) < 0.05 &&
        !isPointInSmokeCluster(bot.smokeTraverseCache.pos.x, bot.smokeTraverseCache.pos.y, smokeCluster, 18)) {
        return bot.smokeTraverseCache.pos;
    }

    const baseThroughAng = (preferredDest && Math.hypot(preferredDest.x - bot.x, preferredDest.y - bot.y) > 35)
        ? Math.atan2(preferredDest.y - bot.y, preferredDest.x - bot.x)
        : (bot.forwardProgressAngle ?? bot.angle);

    const maxStep = smokeCluster.radius * 2 + 180;
    const angleTries = useFanSplit
        ? [normalizeAngle(baseThroughAng + fanAngleRad), baseThroughAng]
        : [baseThroughAng];
    let chosenExit = null;

    for (let aIdx = 0; aIdx < angleTries.length && !chosenExit; aIdx++) {
        const tryAng = angleTries[aIdx];
        for (let dist = 90; dist <= maxStep; dist += 36) {
            const cand = snapToWalkablePos(
                bot.x + Math.cos(tryAng) * dist,
                bot.y + Math.sin(tryAng) * dist,
                bot.radius + 4
            );
            if (checkWallCollision(cand.x, cand.y, bot.radius + 4)) continue;
            if (isPointInSmokeCluster(cand.x, cand.y, smokeCluster, 22)) continue;
            if (world.firePatches.some(f => f.life > 0.45 && Math.hypot(f.x - cand.x, f.y - cand.y) < (f.radius + 24))) {
                continue;
            }
            chosenExit = cand;
            break;
        }
    }

    if (!chosenExit) {
        for (let i = 0; i < 16; i++) {
            const ang = baseThroughAng + ((i % 2 === 0 ? 1 : -1) * Math.ceil(i / 2) * (Math.PI / 8));
            const cand = snapToWalkablePos(
                smokeCluster.x + Math.cos(ang) * (smokeCluster.radius + bot.radius + 36),
                smokeCluster.y + Math.sin(ang) * (smokeCluster.radius + bot.radius + 36),
                bot.radius + 4
            );
            if (!checkWallCollision(cand.x, cand.y, bot.radius + 4) &&
                !isPointInSmokeCluster(cand.x, cand.y, smokeCluster, 20)) {
                chosenExit = cand;
                break;
            }
        }
    }

    const resolved = chosenExit || preferredDest || { x: bot.x, y: bot.y };
    bot.smokeTraverseCache = { pos: resolved, fanRad: fanAngleRad, until: world.gameTime + 1.4 };
    return resolved;
}

function evaluateInSmokeDecision(bot, rawSmoke, smokeCluster, preferredDest, ctx) {
    if (!rawSmoke || !smokeCluster) {
        bot._inSmokeEntryTime = null;
        return null;
    }
    if (!bot._inSmokeEntryTime) {
        bot._inSmokeEntryTime = world.gameTime;
    }
    const dwellSec = world.gameTime - bot._inSmokeEntryTime;

    const {
        canPushThrough,
        isFriendlyOrCleared,
        isActivelyDefusingOrPlanting,
        isBombImminent,
        hasFlashThroughSmoke,
        smokeHoldPlan
    } = ctx;

    const tContestingDefuse = bot.team === "T" && c4State.isPlanted && hasActiveDefuseInfoForT(bot);
    const divingSmokeBreakLock = Boolean(
        !shouldBotAvoidSmokeCover(bot) &&
        bot._apocCounterState?.tactic === "SMOKE_BREAK_LOCK" &&
        bot.utilityCoverRetreat &&
        world.gameTime < bot.utilityCoverRetreat.expiresAt
    );
    if ((isActivelyDefusingOrPlanting || tContestingDefuse || divingSmokeBreakLock) && !isBombImminent) {
        return null;
    }

    const smokeFadingSoon = (rawSmoke.life ?? 99) <= 2.8;
    const hitInSmoke = Boolean(bot.lastHitBy && !bot.lastHitBy.isDead && (world.gameTime - (bot.lastHitTime || -99)) < 2.2);
    const dangerNadeNearSmoke = world.grenades.some(g =>
        (g.type === "HEGRENADE" || g.type === "MOLOTOV") &&
        Math.hypot(g.x - bot.x, g.y - bot.y) < 260
    ) || world.firePatches.some(f =>
        f.life > 0.45 && Math.hypot(f.x - bot.x, f.y - bot.y) < (f.radius + 95)
    );
    const enemySprayingNearSmoke = (world.recentAcousticEvents || []).some(ev =>
        ev && ev.team !== bot.team &&
        (!ev.shooter || !ev.shooter.isDead) &&
        (world.gameTime - ev.time) < 1.8 &&
        Math.hypot(ev.x - smokeCluster.x, ev.y - smokeCluster.y) <= (smokeCluster.radius + 320)
    );
    const isAWP = bot.getEquippedKey?.() === "AWP";
    const lowHp = (bot.health || 100) < 48;
    const dwellExpired = dwellSec >= 2.6;

    const isAttackingT = bot.team === "T" && !c4State.isPlanted;
    const tSmokeDanger = isAttackingT && !isFriendlyOrCleared
        ? assessSmokeBreakDanger(bot, smokeCluster)
        : null;

    const isCTPrePlantDefense = bot.team === "CT" && !c4State.isPlanted;
    const enemySixthSenseExposesSmoke = shouldBotAvoidSmokeCover(bot);

    const mustExitNow = Boolean(
        enemySixthSenseExposesSmoke ||
        isAttackingT ||
        (isCTPrePlantDefense && !isFriendlyOrCleared) ||
        isBombImminent ||
        canPushThrough ||
        hasFlashThroughSmoke ||
        smokeFadingSoon ||
        hitInSmoke ||
        dangerNadeNearSmoke ||
        enemySprayingNearSmoke ||
        isAWP ||
        lowHp ||
        dwellExpired
    );

    if (!mustExitNow) {
        if (!ctx.wantsToHoldPosition && Math.hypot(preferredDest.x - bot.x, preferredDest.y - bot.y) > 65) {
            return { action: "PUSH_THROUGH" };
        }
        return { action: "STEALTH_HOLD" };
    }

    if (isAttackingT && tSmokeDanger?.isDangerous && !bot.smokePushCommitted && !hasFlashThroughSmoke && matchState.roundTimer > 22.0) {
        bot.smokedChokeUntil = Math.max(bot.smokedChokeUntil || 0, world.gameTime + 4.5);
        bot.smokedChokeDangerousUntil = Math.max(bot.smokedChokeDangerousUntil || 0, world.gameTime + 5.0);
        if (smokeHoldPlan?.dest && !isPointInSmokeCluster(smokeHoldPlan.dest.x, smokeHoldPlan.dest.y, smokeCluster, 18)) {
            return { action: "BACK_OUT_SAFE", dest: smokeHoldPlan.dest };
        }
    }

    const farSideHostile = Boolean(
        enemySprayingNearSmoke ||
        (bot.lastHeardSound &&
            (!bot.lastHeardSound.shooter || bot.lastHeardSound.shooter.team !== bot.team) &&
            (world.gameTime - bot.lastHeardSound.time < 2.4) &&
            Math.hypot(bot.lastHeardSound.x - preferredDest.x, bot.lastHeardSound.y - preferredDest.y) <
            Math.hypot(bot.lastHeardSound.x - bot.x, bot.lastHeardSound.y - bot.y) + 90)
    );

    const isCTRotatingAcrossMap = Boolean(
        isCTPrePlantDefense &&
        bot.committedRotateSite &&
        world.gameTime < (bot.committedRotateUntil || 0) &&
        !bot.hasReachedAssignedSite
    );

    const urgentSmokeCross = Boolean(
        isBombImminent ||
        (bot.team === "T" && !c4State.isPlanted && matchState.roundTimer <= 22.0) ||
        (bot.team === "CT" && c4State.isPlanted)
    );
    const hasDryCoverRetreatDest = Boolean(
        enemySixthSenseExposesSmoke &&
        bot.utilityCoverRetreat &&
        preferredDest &&
        !isPointInSmokeCluster(preferredDest.x, preferredDest.y, smokeCluster, 14)
    );
    const preferPush = Boolean(
        urgentSmokeCross ||
        hasDryCoverRetreatDest ||
        (!hitInSmoke && !enemySixthSenseExposesSmoke && (!isCTPrePlantDefense || isCTRotatingAcrossMap) && (
            canPushThrough ||
            hasFlashThroughSmoke ||
            isFriendlyOrCleared ||
            (!isAWP && !lowHp && !farSideHostile && !smokeHoldPlan)
        ))
    );

    if (preferPush) {
        return { action: "PUSH_THROUGH" };
    }

    if (smokeHoldPlan?.dest && !isPointInSmokeCluster(smokeHoldPlan.dest.x, smokeHoldPlan.dest.y, smokeCluster, 22)) {
        return { action: "BACK_OUT_SAFE", dest: smokeHoldPlan.dest };
    }

    let backAng;
    if (isCTPrePlantDefense && !(bot.lastHitBy && !bot.lastHitBy.isDead && (world.gameTime - (bot.lastHitTime || -99)) < 3.0)) {
        const ctSiteAnchor = bot.assignedCTStrat?.site === "B"
            ? MAP.siteB.safeSpot
            : (bot.assignedCTStrat?.site === "A" ? MAP.siteA.safeSpot : { x: Math.min(MAP.width - 120, bot.x + 280), y: bot.y });
        backAng = Math.atan2(ctSiteAnchor.y - smokeCluster.y, ctSiteAnchor.x - smokeCluster.x);
    } else {
        const threatAng = (bot.lastHitBy && !bot.lastHitBy.isDead && (world.gameTime - (bot.lastHitTime || -99)) < 3.0)
            ? Math.atan2(bot.lastHitBy.y - bot.y, bot.lastHitBy.x - bot.x)
            : Math.atan2(preferredDest.y - bot.y, preferredDest.x - bot.x);
        backAng = normalizeAngle(threatAng + Math.PI);
    }

    let safeExit = null;
    for (let i = 0; i < 9; i++) {
        const offset = (i === 0) ? 0 : ((i % 2 === 1 ? 1 : -1) * Math.ceil(i / 2) * (Math.PI / 6));
        const ang = normalizeAngle(backAng + offset);
        const cand = snapToWalkablePos(
            smokeCluster.x + Math.cos(ang) * (smokeCluster.radius + bot.radius + 42),
            smokeCluster.y + Math.sin(ang) * (smokeCluster.radius + bot.radius + 42),
            bot.radius + 4
        );
        if (checkWallCollision(cand.x, cand.y, bot.radius + 4)) continue;
        if (isPointInSmokeCluster(cand.x, cand.y, smokeCluster, 18)) continue;
        if (world.firePatches.some(f => f.life > 0.45 && Math.hypot(f.x - cand.x, f.y - cand.y) < (f.radius + 26))) continue;
        safeExit = cand;
        break;
    }

    return safeExit
        ? { action: "BACK_OUT_SAFE", dest: safeExit }
        : { action: "PUSH_THROUGH" };
}

function getSafeSmokeFallbackPlan(bot, smokeCluster, fallbackDest) {
    if (!smokeCluster) return null;

    if (bot.smokeFallbackCache &&
        world.gameTime < bot.smokeFallbackCache.until &&
        Math.hypot(bot.smokeFallbackCache.clusterX - smokeCluster.x, bot.smokeFallbackCache.clusterY - smokeCluster.y) < 90 &&
        !isPointInSmokeCluster(bot.smokeFallbackCache.dest.x, bot.smokeFallbackCache.dest.y, smokeCluster, 24)) {
        return bot.smokeFallbackCache;
    }

    const allies = (bot.team === "CT" ? world.livingCT : world.livingT)
        .filter(m => m && !m.isDead && Math.hypot(m.x - smokeCluster.x, m.y - smokeCluster.y) < smokeCluster.radius + 540)
        .sort((a, b) => a.id - b.id);
    const slotRank = Math.max(0, allies.indexOf(bot));
    const deathZones = world.tacticalIntel?.deathZones?.[bot.team] || [];

    const angleSlots = [-0.52, 0.52, -0.92, 0.92, 0.22];
    const slotArc = angleSlots[slotRank % angleSlots.length];
    const isCTAnchor = bot.team === "CT" && !c4State.isPlanted;
    const ctSafeAnchor = isCTAnchor
        ? (bot.assignedCTStrat?.site === "B" ? MAP.siteB.safeSpot : (bot.assignedCTStrat?.site === "A" ? MAP.siteA.safeSpot : { x: Math.min(MAP.width - 120, smokeCluster.x + 260), y: smokeCluster.y }))
        : null;
    const fromSmokeAng = (ctSafeAnchor && isPointInSmokeCluster(bot.x, bot.y, smokeCluster, 18))
        ? Math.atan2(ctSafeAnchor.y - smokeCluster.y, ctSafeAnchor.x - smokeCluster.x)
        : Math.atan2(bot.y - smokeCluster.y, bot.x - smokeCluster.x);
    const targetSectorAng = normalizeAngle(fromSmokeAng + slotArc);

    let bestSpot = null;
    let bestHasWall = false;
    let bestScore = -Infinity;

    for (let edgeOffset = 115; edgeOffset <= 165; edgeOffset += 25) {
        const standDist = smokeCluster.radius + edgeOffset;
        for (let offset = -0.45; offset <= 0.45; offset += 0.225) {
            const testAng = normalizeAngle(targetSectorAng + offset);
            const rawX = Math.max(80, Math.min(MAP.width - 80, smokeCluster.x + Math.cos(testAng) * standDist));
            const rawY = Math.max(80, Math.min(MAP.height - 80, smokeCluster.y + Math.sin(testAng) * standDist));
            const cand = snapToWalkablePos(rawX, rawY, bot.radius + 6);

            if (checkWallCollision(cand.x, cand.y, bot.radius + 6)) continue;
            if (isPointInSmokeCluster(cand.x, cand.y, smokeCluster, 28)) continue;
            if (!getMapLineOfSight(cand.x, cand.y, smokeCluster.x, smokeCluster.y)) continue;

            if (world.firePatches.some(f => f.life > 0.5 && Math.hypot(f.x - cand.x, f.y - cand.y) < (f.radius + 45))) {
                continue;
            }
            if (deathZones.some(dz => !dz.cleared && world.gameTime < dz.expiresAt && Math.hypot(dz.x - cand.x, dz.y - cand.y) < 175)) {
                continue;
            }

            const wallNearby = hasWallCoverNearby(cand.x, cand.y, 48);
            let score = (wallNearby ? 165 : 0) - Math.abs(offset) * 30 - Math.hypot(cand.x - bot.x, cand.y - bot.y) * 0.10;

            for (let i = 0; i < allies.length; i++) {
                const ally = allies[i];
                if (ally === bot) continue;
                const dAlly = Math.hypot(cand.x - ally.x, cand.y - ally.y);
                if (dAlly < 145) score -= (145 - dAlly) * 3.0;
            }

            if (score > bestScore) {
                bestScore = score;
                bestSpot = cand;
                bestHasWall = wallNearby;
            }
        }
    }

    const rawChosen = bestSpot || findTacticalCover(bot, smokeCluster.x, smokeCluster.y) || fallbackDest;
    const hasWallCover = bestSpot ? bestHasWall : hasWallCoverNearby(rawChosen.x, rawChosen.y, 48);
    const huggedCand = hasWallCover ? snapToWallHugPos(rawChosen.x, rawChosen.y, bot.radius, 1.8) : null;
    const withinAwarenessZone = huggedCand &&
        Math.hypot(huggedCand.x - smokeCluster.x, huggedCand.y - smokeCluster.y) <= (smokeCluster.radius + 185);
    const chosenSpot = (withinAwarenessZone && !isPointInSmokeCluster(huggedCand.x, huggedCand.y, smokeCluster, 22))
        ? huggedCand
        : snapToWalkablePos(rawChosen.x, rawChosen.y, bot.radius + 6);

    if (isPointInSmokeCluster(chosenSpot.x, chosenSpot.y, smokeCluster, 14)) {
        return null;
    }

    const seamPerp = targetSectorAng + (slotRank % 2 === 0 ? Math.PI / 2 : -Math.PI / 2);
    const seamX = smokeCluster.x + Math.cos(seamPerp) * (smokeCluster.radius * 0.45);
    const seamY = smokeCluster.y + Math.sin(seamPerp) * (smokeCluster.radius * 0.45);

    const plan = {
        dest: chosenSpot,
        hasWallCover,
        watchAngle: Math.atan2(seamY - chosenSpot.y, seamX - chosenSpot.x),
        clusterX: smokeCluster.x,
        clusterY: smokeCluster.y,
        until: world.gameTime + (isCTAnchor ? 4.2 : 2.6)
    };
    bot.smokeFallbackCache = plan;
    return plan;
}

function findSmokeSkirtWaypoint(bot, smokeCluster, goalDest) {
    if (!bot || !smokeCluster || !goalDest) return null;
    if (Math.hypot(goalDest.x - bot.x, goalDest.y - bot.y) < 90) return null;
    if (isPointInSmokeCluster(goalDest.x, goalDest.y, smokeCluster, 18)) return null;

    const toSmokeAng = Math.atan2(smokeCluster.y - bot.y, smokeCluster.x - bot.x);
    const goalFromSmokeAng = Math.atan2(goalDest.y - smokeCluster.y, goalDest.x - smokeCluster.x);
    const latchedSide = (bot._smokeSkirtSide && world.gameTime < (bot._smokeSkirtSideUntil || 0))
        ? bot._smokeSkirtSide
        : null;
    const prefSign = latchedSide ?? (normalizeAngle(goalFromSmokeAng - toSmokeAng) >= 0 ? 1 : -1);
    const skirtDist = smokeCluster.radius + (bot.radius || TORSO_RADIUS) + 38;

    for (const sideSign of [prefSign, -prefSign]) {
        const skirtAng = normalizeAngle(toSmokeAng + sideSign * (Math.PI * 0.56));
        const rawX = Math.max(80, Math.min(MAP.width - 80, smokeCluster.x + Math.cos(skirtAng) * skirtDist));
        const rawY = Math.max(80, Math.min(MAP.height - 80, smokeCluster.y + Math.sin(skirtAng) * skirtDist));
        const cand = snapToWalkablePos(rawX, rawY, bot.radius + 4);

        if (checkWallCollision(cand.x, cand.y, bot.radius + 4)) continue;
        if (isPointInSmokeCluster(cand.x, cand.y, smokeCluster, 22)) continue;
        if (!hasBodyClearance(bot.x, bot.y, cand.x, cand.y, bot.radius + 2)) continue;
        if (world.firePatches.some(f => f.life > 0.45 && Math.hypot(f.x - cand.x, f.y - cand.y) < (f.radius + 28))) continue;
        if (Math.hypot(cand.x - goalDest.x, cand.y - goalDest.y) < Math.hypot(bot.x - goalDest.x, bot.y - goalDest.y) + 65) {
            bot._smokeSkirtSide = sideSign;
            bot._smokeSkirtSideUntil = world.gameTime + 2.4;
            return cand;
        }
    }
    return null;
}

function updateSmokeHoldController(bot, smokeCluster, fallbackDest, options, dt) {
    const {
        canPushThrough,
        isFriendlyOrCleared,
        hasHigherPriorityCue,
        isUnarmedC4Carrier
    } = options;

    if (isNearSpawn(bot.x, bot.y) || (bot.team === "T" && !c4State.isPlanted && bot.x < 920)) {
        bot.smokeHoldState = null;
        return null;
    }

    if (!Array.isArray(bot._smokeWaitedOut)) bot._smokeWaitedOut = [];
    bot._smokeWaitedOut = bot._smokeWaitedOut.filter(w => world.gameTime < w.until);

    const markSmokeWaitedOut = (cx, cy, commitThrough = true) => {
        bot._smokeWaitedOut.push({ x: cx, y: cy, until: world.gameTime + 14.0 });
        if (commitThrough) {
            bot.smokePushCommitted = true;
            bot.smokePushCommitUntil = Math.max(bot.smokePushCommitUntil || 0, world.gameTime + 3.0);
        }
    };

    if (bot.smokeHoldState) {
        const curSt = bot.smokeHoldState;
        const stillActive = world.smokeClouds.some(c =>
            c.life > 1.1 &&
            Math.hypot(c.x - curSt.clusterX, c.y - curSt.clusterY) <= (curSt.clusterRadius + 75)
        );
        const goalStillAcrossSmoke = Boolean(
            smokeCluster ||
            (fallbackDest &&
                Math.hypot(fallbackDest.x - curSt.clusterX, fallbackDest.y - curSt.clusterY) <
                Math.hypot(bot.x - curSt.clusterX, bot.y - curSt.clusterY) + 45)
        );

        const isPassiveDefenseHold = (bot.team === "CT" && !c4State.isPlanted) ||
            (bot.team === "T" && c4State.isPlanted && !hasActiveDefuseInfoForT(bot));

        if ((curSt.mode === "HOLD_STANCE" || curSt.mode === "SKIRT") && world.gameTime >= curSt.until) {
            if (isPassiveDefenseHold) {
                bot.areaControlState = null;
                bot.smokeHoldState = null;
                return null;
            }
            markSmokeWaitedOut(curSt.clusterX, curSt.clusterY, curSt.mode !== "SKIRT");
            bot.smokeHoldState = null;
            return null;
        }

        if (!stillActive || !goalStillAcrossSmoke || canPushThrough || isFriendlyOrCleared || hasHigherPriorityCue) {
            bot.smokeHoldState = null;
        }
    }

    const effectiveCluster = smokeCluster || (bot.smokeHoldState
        ? {
            x: bot.smokeHoldState.clusterX,
            y: bot.smokeHoldState.clusterY,
            radius: bot.smokeHoldState.clusterRadius
        }
        : null);

    if (!effectiveCluster || canPushThrough || isFriendlyOrCleared || hasHigherPriorityCue) {
        return null;
    }

    if (bot._smokeWaitedOut.some(w => Math.hypot(w.x - effectiveCluster.x, w.y - effectiveCluster.y) <= 220)) {
        bot.smokeHoldState = null;
        return null;
    }

    const needNewDecision = !bot.smokeHoldState ||
        world.gameTime >= bot.smokeHoldState.until ||
        Math.hypot(bot.smokeHoldState.clusterX - effectiveCluster.x, bot.smokeHoldState.clusterY - effectiveCluster.y) > 130;

    if (needNewDecision) {
        let mode = "HOLD_STANCE";
        let skirtDest = null;
        let customHoldDur = null;

        if (bot.team === "T" && !c4State.isPlanted && !isTSquadOccupyingSite() && bot.getEquippedKey() !== "AWP") {
            bot.smokedChokeUntil = world.gameTime + 4.5;
            const breakCfg = getEffectiveTSmokeBreakConfig();
            const danger = assessSmokeBreakDanger(bot, effectiveCluster);
            const inMazeArea = bot.x >= 900 && bot.x <= 2060 && bot.y >= 1455 && bot.y <= 1940;
            const inAGapArea = bot.x >= 820 && bot.x <= 1465 && bot.y >= 90 && bot.y <= 600;
            const hasLocalAltLane = inMazeArea || inAGapArea || Boolean(bot.customMazeRoute) || Boolean(bot.customALaneRoute);
            const wantsInstantPivot = danger.isDangerous ||
                (breakCfg.style === "INSTANT_PIVOT" && !danger.flashCarrier && !danger.activeFlashSwing && matchState.roundTimer > 28.0);

            if (wantsInstantPivot) {
                bot.smokedChokeDangerousUntil = world.gameTime + 5.0;
                if (hasLocalAltLane && matchState.roundTimer > 24.0) {
                    bot.mazeRerouteCooldown = 0;
                    bot.aLaneRerouteCooldown = 0;
                    bot.smokeHoldState = null;
                    return null;
                }
                const evadeSkirt = fallbackDest ? findSmokeSkirtWaypoint(bot, effectiveCluster, fallbackDest) : null;
                if (evadeSkirt) {
                    mode = "SKIRT";
                    skirtDest = evadeSkirt;
                } else {
                    customHoldDur = 0.85;
                }
            } else {
                const flashWin = getFriendlyFlashWindow(bot, effectiveCluster.x, effectiveCluster.y);
                if (bot.hasFlash && flashWin === "NONE" && !isUnarmedC4Carrier) {
                    const throughAng = Math.atan2(effectiveCluster.y - bot.y, effectiveCluster.x - bot.x);
                    const flashX = effectiveCluster.x + Math.cos(throughAng) * (effectiveCluster.radius + 75);
                    const flashY = effectiveCluster.y + Math.sin(throughAng) * (effectiveCluster.radius + 75);
                    const throwPlan = solveBotUtilityThrow(bot, "FLASH", flashX, flashY, 125);
                    if (throwPlan && !isUtilityTargetClaimed("T", flashX, flashY, "FLASH", 260)) {
                        claimUtilityTarget("T", flashX, flashY, "FLASH", 2.2);
                        executeBotGrenadeThrow(bot, 7, throwPlan.aimX, throwPlan.aimY, throwPlan.isExtended, throwPlan.landingSpot);
                    }
                }

                const syncKey = `${Math.round(effectiveCluster.x / 120)}_${Math.round(effectiveCluster.y / 120)}`;
                if (!world.tSmokeBreakSync || world.tSmokeBreakSync.key !== syncKey || world.gameTime > world.tSmokeBreakSync.expiresAt) {
                    world.tSmokeBreakSync = {
                        key: syncKey,
                        readyAt: world.gameTime + (danger.nearbyTs >= 2 ? breakCfg.syncWaitSec : 0.0),
                        expiresAt: world.gameTime + 4.5
                    };
                }

                const readyToBreakNow = flashWin === "SWING_NOW" ||
                    (flashWin !== "WAIT_FOR_POP" && (danger.nearbyTs <= 1 || world.gameTime >= world.tSmokeBreakSync.readyAt));

                if (readyToBreakNow) {
                    const breakSquad = (world.livingT || [])
                        .filter(m => m && !m.isDead && Math.hypot(m.x - effectiveCluster.x, m.y - effectiveCluster.y) <= (effectiveCluster.radius + 290))
                        .sort((a, b) => (a.id || 0) - (b.id || 0));
                    const rank = Math.max(0, breakSquad.indexOf(bot));
                    const fanPattern = [-1, 1, 0, -1, 1];
                    bot.smokeBreakFanSign = fanPattern[rank % fanPattern.length];
                    markSmokeWaitedOut(effectiveCluster.x, effectiveCluster.y, true);
                    bot.smokeHoldState = null;
                    return null;
                }

                customHoldDur = Math.max(0.20, Math.min(0.55, (world.tSmokeBreakSync.readyAt - world.gameTime) + 0.08));
            }
        }

        const isPassiveCTSmokeHold = bot.team === "CT" && !c4State.isPlanted &&
            !(bot.committedRotateSite && world.gameTime < (bot.committedRotateUntil || 0) && !bot.hasReachedAssignedSite);

        if (!isPassiveCTSmokeHold && mode === "HOLD_STANCE" && customHoldDur === null && bot.getEquippedKey() !== "AWP" && fallbackDest) {
            skirtDest = findSmokeSkirtWaypoint(bot, effectiveCluster, fallbackDest);
            if (skirtDest) {
                mode = "SKIRT";
            }
        }

        const fallbackPlan = getSafeSmokeFallbackPlan(bot, effectiveCluster, fallbackDest);
        if (!skirtDest && !fallbackPlan) {
            markSmokeWaitedOut(effectiveCluster.x, effectiveCluster.y, !isPassiveCTSmokeHold);
            bot.smokeHoldState = null;
            return null;
        }
        const anchorPos = skirtDest || fallbackPlan.dest;
        const hasWallCover = Boolean(!skirtDest && fallbackPlan?.hasWallCover);
        const watchAngle = fallbackPlan
            ? fallbackPlan.watchAngle
            : Math.atan2(effectiveCluster.y - bot.y, effectiveCluster.x - bot.x);

        if (mode === "HOLD_STANCE" && bot.hasFlash && !isNearSpawn(bot.x, bot.y) && !isUnarmedC4Carrier && rnd() < 0.45) {
            const throughAng = Math.atan2(effectiveCluster.y - bot.y, effectiveCluster.x - bot.x);
            const flashX = effectiveCluster.x + Math.cos(throughAng) * (effectiveCluster.radius + 70);
            const flashY = effectiveCluster.y + Math.sin(throughAng) * (effectiveCluster.radius + 70);
            const throwPlan = solveBotUtilityThrow(bot, "FLASH", flashX, flashY, 120);
            if (throwPlan && !isUtilityTargetClaimed(bot.team, flashX, flashY, "FLASH", 260)) {
                claimUtilityTarget(bot.team, flashX, flashY, "FLASH", 2.2);
                executeBotGrenadeThrow(bot, 7, throwPlan.aimX, throwPlan.aimY, throwPlan.isExtended);
            }
        }

        const holdDur = customHoldDur !== null
            ? customHoldDur
            : (isPassiveCTSmokeHold
                ? (4.8 + rnd() * 1.6)
                : (bot.getEquippedKey() === "AWP" ? (2.6 + rnd() * 0.8) : (1.8 + rnd() * 1.0)));
        bot.smokeHoldState = {
            mode,
            hasWallCover,
            clusterX: effectiveCluster.x,
            clusterY: effectiveCluster.y,
            clusterRadius: effectiveCluster.radius,
            anchorPos,
            microPos: anchorPos,
            nextMicroShiftAt: world.gameTime + (1.4 + rnd() * 0.8),
            watchAngle,
            until: world.gameTime + (mode === "REROUTE" ? 1.8 : (mode === "SKIRT" ? 1.8 : holdDur)),
            rearCheckTimer: 3.4 + rnd() * 1.4,
            rearCheckRemaining: 0,
            rearLookAngle: null
        };
    }

    const st = bot.smokeHoldState;
    if (!st || st.mode === "REROUTE") return null;

    if (st.mode === "SKIRT") {
        const distSkirt = Math.hypot(st.anchorPos.x - bot.x, st.anchorPos.y - bot.y);
        if (distSkirt <= 24) {
            markSmokeWaitedOut(st.clusterX, st.clusterY, false);
            bot.smokeHoldState = null;
            return null;
        }
        return {
            dest: st.anchorPos,
            lookAngle: Math.atan2(st.clusterY - bot.y, st.clusterX - bot.x),
            hold: false,
            isADPeeking: false
        };
    }

    const heldCloud = world.smokeClouds.find(c =>
        c.life > 0.35 && Math.hypot(c.x - st.clusterX, c.y - st.clusterY) <= (st.clusterRadius + 75)
    );
    const smokeFadingSoon = Boolean(heldCloud && heldCloud.life <= 2.4);

    const hasFrontSighting = bot.lastSeenEnemyPos && (world.gameTime - bot.lastSeenEnemyPos.time < 2.5);
    const hasActiveTrade = Boolean(bot.tradeTarget && !bot.tradeTarget.isDead && bot.tradeTimer > 0);
    const hasActiveFrontCue = smokeFadingSoon || hasFrontSighting || hasActiveTrade ||
        getActiveGazeHoldAngle(bot) !== null ||
        (bot.lastHeardSound && (world.gameTime - bot.lastHeardSound.time < 2.5));

    const smokeRearCfg = getEffectiveRearAwarenessConfig(bot);
    if (hasActiveFrontCue) {
        st.rearCheckRemaining = 0;
        st.rearCheckTimer = Math.max(2.2, smokeRearCfg.rearCheckIntervalSec * 0.60) + rnd() * 1.4;
    } else if (st.rearCheckRemaining > 0) {
        st.rearCheckRemaining = Math.max(0, st.rearCheckRemaining - dt);
        onEvoRearCheckState(bot, true);
    } else {
        st.rearCheckTimer -= dt;
        if (st.rearCheckTimer <= 0) {
            const rearAng = getSmokeRearCheckAngle(bot, st.watchAngle);
            if (rearAng !== null) {
                st.rearLookAngle = rearAng;
                st.rearCheckRemaining = smokeRearCfg.rearCheckDurSec;
                onEvoRearCheckState(bot, true);
            }
            st.rearCheckTimer = Math.max(2.4, smokeRearCfg.rearCheckIntervalSec * 0.68) + rnd() * 1.5;
        }
    }

    const lookAngle = smokeFadingSoon
        ? Math.atan2(st.clusterY - bot.y, st.clusterX - bot.x)
        : ((st.rearCheckRemaining > 0 && st.rearLookAngle !== null) ? st.rearLookAngle : st.watchAngle);

    if (!smokeFadingSoon && bot.getEquippedKey() !== "AWP" &&
        world.gameTime >= (st.nextMicroShiftAt || 0) &&
        Math.hypot((st.microPos || st.anchorPos).x - bot.x, (st.microPos || st.anchorPos).y - bot.y) <= 20) {
        st.nextMicroShiftAt = world.gameTime + (2.2 + rnd() * 1.2);
        const perp = st.watchAngle + ((rnd() < 0.5 ? 1 : -1) * (Math.PI / 2));
        const shiftDist = 22 + rnd() * 16;
        const cand = snapToWalkablePos(st.anchorPos.x + Math.cos(perp) * shiftDist, st.anchorPos.y + Math.sin(perp) * shiftDist, bot.radius + 4);
        const staysSafeOutside = Math.hypot(cand.x - st.clusterX, cand.y - st.clusterY) >= (st.clusterRadius + 65) &&
            !isInsideSmoke(cand.x, cand.y, 44) &&
            !checkWallCollision(cand.x, cand.y, bot.radius + 4) &&
            hasBodyClearance(bot.x, bot.y, cand.x, cand.y, bot.radius + 2);
        st.microPos = staysSafeOutside ? cand : st.anchorPos;
    }

    const activeHoldPos = smokeFadingSoon ? st.anchorPos : (st.microPos || st.anchorPos);
    const distToHold = Math.hypot(activeHoldPos.x - bot.x, activeHoldPos.y - bot.y);

    return {
        dest: activeHoldPos,
        lookAngle,
        hold: distToHold <= 20,
        isADPeeking: false
    };
}

function updateInSmokeStealthPlan(bot, smokeCloud, fallbackLookAngle, dt) {
    if (!bot || !smokeCloud) return null;

    let watchAngle = getActiveGazeHoldAngle(bot);
    if (watchAngle === null) {
        const sus = getRelevantSuspiciousSpot(bot);
        if (sus && Math.hypot(sus.x - bot.x, sus.y - bot.y) <= 780) {
            watchAngle = Math.atan2(sus.y - bot.y, sus.x - bot.x);
        }
    }
    if (watchAngle === null) {
        const intelMap = bot.team === "CT" ? world.sharedEnemyIntelCT : world.sharedEnemyIntelT;
        let bestIntel = null;
        let bestIntelDist = 900;
        for (const id in (intelMap || {})) {
            const info = intelMap[id];
            if (!info || !info.enemy || info.enemy.isDead || info.isSpotCleared) continue;
            if ((world.gameTime - info.time) > 6.0) continue;
            const d = Math.hypot(info.x - bot.x, info.y - bot.y);
            if (d < bestIntelDist) {
                bestIntelDist = d;
                bestIntel = info;
            }
        }
        if (bestIntel) {
            watchAngle = Math.atan2(bestIntel.y - bot.y, bestIntel.x - bot.x);
        }
    }
    if (watchAngle === null) {
        const refX = c4State.isPlanted ? c4State.plantX : (bot.team === "CT" ? 880 : 2220);
        const refY = c4State.isPlanted ? c4State.plantY : (bot.y < 1000 ? 350 : 1650);
        let bestCorner = null;
        let bestScore = -Infinity;
        for (let i = 0; i < TACTICAL_CORNERS.length; i++) {
            const c = TACTICAL_CORNERS[i];
            const dBot = Math.hypot(c.x - bot.x, c.y - bot.y);
            if (dBot < 80 || dBot > 620) continue;
            if (!getMapLineOfSight(bot.x, bot.y, c.x, c.y)) continue;
            const dRef = Math.hypot(c.x - refX, c.y - refY);
            const score = -dBot * 0.4 - dRef * 0.35;
            if (score > bestScore) {
                bestScore = score;
                bestCorner = c;
            }
        }
        watchAngle = bestCorner
            ? Math.atan2(bestCorner.y - bot.y, bestCorner.x - bot.x)
            : (fallbackLookAngle ?? Math.atan2(refY - bot.y, refX - bot.x));
    }

    const safeInnerR = Math.max(24, (smokeCloud.radius || 180) - (bot.radius || TORSO_RADIUS) - 18);
    if (!bot._inSmokeStealth ||
        Math.hypot(bot._inSmokeStealth.cloudX - smokeCloud.x, bot._inSmokeStealth.cloudY - smokeCloud.y) > 95) {
        bot._inSmokeStealth = {
            cloudX: smokeCloud.x,
            cloudY: smokeCloud.y,
            dest: { x: bot.x, y: bot.y },
            pauseUntil: world.gameTime + (0.9 + rnd() * 0.9),
            nextMoveAt: world.gameTime + (1.4 + rnd() * 1.1)
        };
    }

    const st = bot._inSmokeStealth;
    const distToDest = Math.hypot(st.dest.x - bot.x, st.dest.y - bot.y);

    const continuousSmokeGlide = Boolean(getDifficultyConfig().allowPrefire) && bot.getEquippedKey() !== "AWP";
    if (distToDest <= 12) {
        if (!continuousSmokeGlide && world.gameTime < st.nextMoveAt) {
            return { dest: st.dest, lookAngle: watchAngle, hold: true };
        }
        let nextDest = { x: bot.x, y: bot.y };
        const perpBase = watchAngle + ((rnd() < 0.5 ? 1 : -1) * (Math.PI / 2));
        for (let attempt = 0; attempt < 8; attempt++) {
            const ang = normalizeAngle(perpBase + (attempt * Math.PI / 4) + (rnd() - 0.5) * 0.45);
            const stepDist = 36 + rnd() * 38;
            const candX = Math.max(60, Math.min(MAP.width - 60, bot.x + Math.cos(ang) * stepDist));
            const candY = Math.max(60, Math.min(MAP.height - 60, bot.y + Math.sin(ang) * stepDist));
            if (Math.hypot(candX - smokeCloud.x, candY - smokeCloud.y) > safeInnerR) continue;
            if (checkWallCollision(candX, candY, (bot.radius || TORSO_RADIUS) + 4)) continue;
            if (!hasBodyClearance(bot.x, bot.y, candX, candY, (bot.radius || TORSO_RADIUS) + 2)) continue;
            if (world.firePatches.some(f => f.life > 0.45 && Math.hypot(f.x - candX, f.y - candY) < f.radius + 36)) continue;
            nextDest = { x: candX, y: candY };
            break;
        }
        st.dest = nextDest;
        st.nextMoveAt = world.gameTime + (continuousSmokeGlide ? 0.05 : (1.6 + rnd() * 1.4));
    }

    return {
        dest: st.dest,
        lookAngle: watchAngle,
        hold: !continuousSmokeGlide && Math.hypot(st.dest.x - bot.x, st.dest.y - bot.y) <= 12
    };
}

function resolvePreAngleCornerWalkOut(bot, destinationPos, wantsToHoldPosition, dt) {
    if (!bot || !destinationPos || wantsToHoldPosition || matchState.roundPhase !== "COMBAT") {
        bot._cornerPreAngleLatch = null;
        bot._cornerPreAlignTimer = 0;
        return null;
    }
    if (isNearSpawn(bot.x, bot.y) || bot.isDefusing || bot.executePhase === "PLANT_LOCK" ||
        bot.isExitingSmoke || bot.smokeHoldState || bot.isAvoidingFire || bot.tAttackPeekState ||
        bot.targetEnemy || bot.isADPeeking || (bot.combatCommitmentTimer || 0) > 0 ||
        bot.antiTradeShift || bot.pendingUtilityThrow || (bot.antiFlashTimer || 0) > 0) {
        bot._cornerPreAngleLatch = null;
        bot._cornerPreAlignTimer = 0;
        return null;
    }

    const distToGoal = Math.hypot(destinationPos.x - bot.x, destinationPos.y - bot.y);
    if (distToGoal <= 28) {
        bot._cornerPreAngleLatch = null;
        bot._cornerPreAlignTimer = 0;
        return null;
    }

    let chosenAngle = null;
    let pivotPos = null;

    const rawPath = Array.isArray(bot.currentPath) ? bot.currentPath : [];
    const pts = [{ x: bot.x, y: bot.y }];
    for (let i = 0; i < rawPath.length && pts.length < 4; i++) {
        const p = rawPath[i];
        const prev = pts[pts.length - 1];
        if (p && Math.hypot(p.x - prev.x, p.y - prev.y) >= 14) {
            pts.push(p);
        }
    }
    if (pts.length >= 2) {
        const lastPt = pts[pts.length - 1];
        if (Math.hypot(destinationPos.x - lastPt.x, destinationPos.y - lastPt.y) >= 24) {
            pts.push(destinationPos);
        }
    }

    for (let i = 1; i < pts.length - 1; i++) {
        const prev = pts[i - 1];
        const pivot = pts[i];
        const next = pts[i + 1];
        const dPivot = Math.hypot(pivot.x - bot.x, pivot.y - bot.y);
        if (dPivot < 10 || dPivot > 148) continue;
        if (!getMapLineOfSight(bot.x, bot.y, pivot.x, pivot.y)) continue;

        const inAng = Math.atan2(pivot.y - prev.y, pivot.x - prev.x);
        const outAng = Math.atan2(next.y - pivot.y, next.x - pivot.x);
        const turnMag = Math.abs(normalizeAngle(outAng - inAng));
        if (turnMag < 0.65 || turnMag > 2.55) continue;

        const probeEnd = getRayObstacleEndpoint(pivot.x, pivot.y, outAng, 175);
        const isBlindBend = !getMapLineOfSight(bot.x, bot.y, next.x, next.y) ||
            !getMapLineOfSight(bot.x, bot.y, probeEnd.x, probeEnd.y);
        if (!isBlindBend) continue;

        chosenAngle = outAng;
        pivotPos = pivot;
        break;
    }

    if (chosenAngle === null) {
        const stepRef = (rawPath.length > 0) ? rawPath[0] : destinationPos;
        const moveAng = Math.atan2(stepRef.y - bot.y, stepRef.x - bot.x);
        let bestDist = 135;

        for (let i = 0; i < TACTICAL_CORNERS.length; i++) {
            const c = TACTICAL_CORNERS[i];
            if (c.hotAngle === undefined) continue;
            const d = Math.hypot(c.x - bot.x, c.y - bot.y);
            if (d < 22 || d > bestDist) continue;
            const angToC = Math.atan2(c.y - bot.y, c.x - bot.x);
            if (Math.abs(normalizeAngle(angToC - moveAng)) > 0.88) continue;
            const hotDelta = Math.abs(normalizeAngle(c.hotAngle - moveAng));
            if (hotDelta < 0.72 || hotDelta > 2.15) continue;
            if (!getMapLineOfSight(bot.x, bot.y, c.x, c.y)) continue;

            bestDist = d;
            chosenAngle = c.hotAngle;
            pivotPos = { x: c.x, y: c.y };
        }
    }

    if (chosenAngle !== null && pivotPos) {
        bot._cornerPreAngleLatch = {
            angle: chosenAngle,
            pivotX: pivotPos.x,
            pivotY: pivotPos.y,
            expiresAt: world.gameTime + 0.48
        };
        bot._cornerPreAlignTimer = 0;
        return { lookAngle: chosenAngle, holdForAlign: false };
    }

    if (bot._cornerPreAngleLatch && world.gameTime < bot._cornerPreAngleLatch.expiresAt &&
        Math.hypot(bot.x - bot._cornerPreAngleLatch.pivotX, bot.y - bot._cornerPreAngleLatch.pivotY) <= 95) {
        bot._cornerPreAlignTimer = 0;
        return { lookAngle: bot._cornerPreAngleLatch.angle, holdForAlign: false };
    }

    bot._cornerPreAngleLatch = null;
    bot._cornerPreAlignTimer = 0;
    return null;
}

// Translates a high-level intent ({ destinationPos, desiredLookAngle, wantsToHoldPosition, goalPriority })
// into hazard-safe, collision-free body locomotion, weapon drawing, footwork, and head orientation.
export function executeBotLocomotion(bot, intent, ctx, dt) {
    let {
        destinationPos,
        desiredLookAngle,
        wantsToHoldPosition,
        goalPriority
    } = intent;

    const {
        isBombImminent,
        isUnarmedC4Carrier,
        roundElapsed,
        inAnySiteBox,
        distToPlantedC4,
        ctTactic,
        closestEnemy,
        priorityDist,
        activeCallerRole,
        activeSuspicious,
        tTargetSiteKey,
        tTargetSiteRect,
        isTClockUnder20s,
        fastExecuteMode,
        hasManAdvantage,
        hasHigherPriorityCue,
        isFriendlyOrClearedSmoke,
        isTPrePlantFastTrack,
        tContestingActiveDefuse,
        canQuietDefuseCheck,
        resolvePrefireLook
    } = ctx;

    // 1. Molotov Fire Avoidance & Lateral Skirting (staggered ~0.2s per bot)
    const botNearAnyFire = world.firePatches.some(f =>
        f && f.life > 0.35 && Math.hypot(bot.x - f.x, bot.y - f.y) <= (f.radius + (bot.radius || 18) + 36)
    );
    const hasLatchedFireMove = Boolean(bot.fireHoldState && world.gameTime < bot.fireHoldState.until);
    if (bot._fireScanNextAt === undefined) {
        bot._fireScanNextAt = world.gameTime + ((bot.id || 0) % 7) * 0.028 + rnd() * 0.035;
    }
    const canScanFireNow = botNearAnyFire || hasLatchedFireMove || world.gameTime >= bot._fireScanNextAt;
    if (canScanFireNow) {
        bot._fireScanNextAt = world.gameTime + 0.20 + ((bot.id || 0) % 4) * 0.015;
    }
    const canRunMolotovReroute = canScanFireNow;

    if (canScanFireNow && world.firePatches.length > 0 && !isBombImminent && !bot.isDefusing) {
        const nextNavPt = (bot.currentPath && bot.currentPath.length > 0) ? bot.currentPath[0] : destinationPos;
        const stepDx = nextNavPt.x - bot.x;
        const stepDy = nextNavPt.y - bot.y;
        const stepDist = Math.hypot(stepDx, stepDy);
        const stepAng = stepDist > 1 ? Math.atan2(stepDy, stepDx) : bot.angle;

        const isBlockingFire = (f) => {
            if (!f || f.life <= 0.55) return false;
            if (canBotSafelyTraverseFire(bot, f, bot.x, bot.y, destinationPos.x, destinationPos.y)) return false;

            const safeR = f.radius + bot.radius + 12;
            if (Math.hypot(f.x - destinationPos.x, f.y - destinationPos.y) < safeR &&
                getMapLineOfSight(f.x, f.y, destinationPos.x, destinationPos.y)) {
                return true;
            }

            if (stepDist > 10) {
                const checkMax = Math.min(stepDist, 145);
                for (let d = 32; d <= checkMax; d += 36) {
                    const sx = bot.x + Math.cos(stepAng) * d;
                    const sy = bot.y + Math.sin(stepAng) * d;
                    if (Math.hypot(f.x - sx, f.y - sy) < safeR && getMapLineOfSight(f.x, f.y, sx, sy)) {
                        return true;
                    }
                }
            }
            return false;
        };

        const blockingFire = world.firePatches.find(isBlockingFire);

        if (blockingFire) {
            bot.isAvoidingFire = true;
            const distBotToFire = Math.hypot(bot.x - blockingFire.x, bot.y - blockingFire.y);
            const standOffDist = blockingFire.radius + bot.radius + 26;

            const latchValid = bot.fireHoldState &&
                world.gameTime < bot.fireHoldState.until &&
                Math.hypot(bot.fireHoldState.fireX - blockingFire.x, bot.fireHoldState.fireY - blockingFire.y) < 40 &&
                !world.firePatches.some(f => f.life > 0.5 && Math.hypot(f.x - bot.fireHoldState.dest.x, f.y - bot.fireHoldState.dest.y) < f.radius + bot.radius + 8);

            if (!latchValid) {
                let resolvedDest = null;
                let shouldHoldNearEdge = false;

                if (distBotToFire < blockingFire.radius + bot.radius + 6) {
                    const outAng = Math.atan2(bot.y - blockingFire.y, bot.x - blockingFire.x);
                    resolvedDest = snapToWalkablePos(
                        blockingFire.x + Math.cos(outAng) * standOffDist,
                        blockingFire.y + Math.sin(outAng) * standOffDist,
                        bot.radius + 4
                    );
                } else {
                    const toFireAng = Math.atan2(blockingFire.y - bot.y, blockingFire.x - bot.x);
                    const goalAng = Math.atan2(destinationPos.y - blockingFire.y, destinationPos.x - blockingFire.x);
                    const prefSign = normalizeAngle(goalAng - toFireAng) >= 0 ? 1 : -1;

                    for (const sideSign of [prefSign, -prefSign]) {
                        const skirtAng = toFireAng + sideSign * (Math.PI * 0.55);
                        const cand = snapToWalkablePos(
                            blockingFire.x + Math.cos(skirtAng) * (standOffDist + 16),
                            blockingFire.y + Math.sin(skirtAng) * (standOffDist + 16),
                            bot.radius + 4
                        );
                        const candClear = !checkWallCollision(cand.x, cand.y, bot.radius + 4) &&
                            hasBodyClearance(bot.x, bot.y, cand.x, cand.y, bot.radius + 2) &&
                            !world.firePatches.some(f => f.life > 0.5 && Math.hypot(f.x - cand.x, f.y - cand.y) < f.radius + bot.radius + 10);
                        if (candClear) {
                            resolvedDest = cand;
                            break;
                        }
                    }

                    if (!resolvedDest) {
                        const nearAng = Math.atan2(bot.y - blockingFire.y, bot.x - blockingFire.x);
                        resolvedDest = snapToWalkablePos(
                            blockingFire.x + Math.cos(nearAng) * standOffDist,
                            blockingFire.y + Math.sin(nearAng) * standOffDist,
                            bot.radius + 4
                        );
                        shouldHoldNearEdge = true;
                    }
                }

                bot.fireHoldState = {
                    fireX: blockingFire.x,
                    fireY: blockingFire.y,
                    dest: resolvedDest,
                    shouldHold: shouldHoldNearEdge,
                    until: world.gameTime + 0.65
                };
            }

            if (desiredLookAngle === null) {
                desiredLookAngle = Math.atan2(destinationPos.y - bot.y, destinationPos.x - bot.x);
            }
            destinationPos = bot.fireHoldState.dest;
            wantsToHoldPosition = bot.fireHoldState.shouldHold &&
                Math.hypot(destinationPos.x - bot.x, destinationPos.y - bot.y) <= 24;
        } else if (bot.fireHoldState && world.gameTime < bot.fireHoldState.until &&
            !bot.fireHoldState.shouldHold &&
            Math.hypot(bot.fireHoldState.dest.x - bot.x, bot.fireHoldState.dest.y - bot.y) > 22 &&
            world.firePatches.some(f => f.life > 0.45 && Math.hypot(f.x - bot.fireHoldState.fireX, f.y - bot.fireHoldState.fireY) < 45)) {
            bot.isAvoidingFire = true;
            destinationPos = bot.fireHoldState.dest;
            wantsToHoldPosition = false;
        } else {
            bot.fireHoldState = null;
        }
    } else if (canRunMolotovReroute) {
        bot.fireHoldState = null;
    }

    // 2. Hysteresis-Locked Smoke Hold, Backout & Break Controller
    const rawEnclosingSmoke = world.smokeClouds.find(c =>
        c.life > 1.1 &&
        Math.hypot(bot.x - c.x, bot.y - c.y) <= Math.max(24, c.radius - 6) &&
        getMapLineOfSight(c.x, c.y, bot.x, bot.y)
    );
    const enclosingCluster = rawEnclosingSmoke ? getConnectedSmokeCluster(rawEnclosingSmoke) : null;
    const enclosingIsFriendly = isSmokeCloudFriendlyForBot(bot, rawEnclosingSmoke, enclosingCluster);
    const enclosingIsFriendlyOrCleared = Boolean(
        enclosingCluster && (
            rawEnclosingSmoke?.owner === bot ||
            enclosingCluster.owner === bot ||
            enclosingIsFriendly ||
            isNearSpawn(bot.x, bot.y) ||
            isSectorRecentlyCleared(bot.team, enclosingCluster.x, enclosingCluster.y, 160)
        )
    );
    const isActivelyDefusingOrPlanting = bot.isDefusing ||
        bot.executePhase === "PLANT_LOCK" ||
        (bot.team === "CT" && c4State.isPlanted && (ctTactic === "DEFUSE_BOMB" || ctTactic === "FAKE_DEFUSE" || ctTactic === "STICK_DEFUSE"));

    const hostileEnclosingCluster = (enclosingCluster && !enclosingIsFriendlyOrCleared) ? enclosingCluster : null;
    const smokeClusterForControl = bot.activeBlockingSmoke || hostileEnclosingCluster;
    const controlClusterIsFriendlyOrCleared = smokeClusterForControl
        ? (smokeClusterForControl === enclosingCluster ? enclosingIsFriendlyOrCleared : isFriendlyOrClearedSmoke)
        : true;
    const isTUrgentCommit = bot.team === "T" && !c4State.isPlanted && matchState.roundTimer <= 22.0;
    const isTInGardenArea = bot.team === "T" && bot.x < 760 && bot.y > 460;
    const isCTRetakingOrHolding = bot.team === "CT" && c4State.isPlanted;
    const hasFlashThroughSmoke = Boolean(
        smokeClusterForControl &&
        getFriendlyFlashWindow(bot, smokeClusterForControl.x, smokeClusterForControl.y) === "SWING_NOW"
    );
    const isCTPrePlantDefender = bot.team === "CT" && !c4State.isPlanted;
    const isCTRotatingAcrossMap = Boolean(
        isCTPrePlantDefender && (
            activeCallerRole === "COLLAPSE_HELP" ||
            activeCallerRole === "PINCH_SWING" ||
            (bot.committedRotateSite &&
                world.gameTime < (bot.committedRotateUntil || 0) &&
                !bot.hasReachedAssignedSite)
        )
    );
    const rawCanPushSmoke = (!isCTPrePlantDefender && hasManAdvantage) ||
        hasFlashThroughSmoke ||
        (!isCTPrePlantDefender && shouldEvacuateSmokeNow(bot, smokeClusterForControl)) ||
        tContestingActiveDefuse ||
        isTPrePlantFastTrack ||
        isTUrgentCommit ||
        isTInGardenArea ||
        (!isCTPrePlantDefender && bot.smokePushCommitted) ||
        fastExecuteMode ||
        isTSquadOccupyingSite(tTargetSiteKey) ||
        isStrictlyInsideSite(bot.x, bot.y, tTargetSiteRect) ||
        isActivelyDefusingOrPlanting ||
        isCTRetakingOrHolding;
    const waitedOutThisSmoke = Boolean(
        smokeClusterForControl &&
        Array.isArray(bot._smokeWaitedOut) &&
        bot._smokeWaitedOut.some(w => world.gameTime < w.until &&
            Math.hypot(w.x - smokeClusterForControl.x, w.y - smokeClusterForControl.y) <= 220)
    );
    const evoHoldOutsideSmoke = (rawCanPushSmoke || waitedOutThisSmoke)
        ? false
        : shouldBotHoldOutsideSmoke(bot, smokeClusterForControl, {
            isFriendlyOrCleared: controlClusterIsFriendlyOrCleared,
            hasFlashThroughSmoke,
            tContestingActiveDefuse,
            isActivelyDefusingOrPlanting,
            trappedInsideSmoke: Boolean(hostileEnclosingCluster)
        });
    const isPrePlantTSmokeEval = Boolean(
        bot.team === "T" &&
        !c4State.isPlanted &&
        !isActivelyDefusingOrPlanting &&
        !isTUrgentCommit &&
        !isTInGardenArea &&
        !bot.smokePushCommitted &&
        !waitedOutThisSmoke &&
        !hasFlashThroughSmoke &&
        !isTSquadOccupyingSite(tTargetSiteKey) &&
        !isStrictlyInsideSite(bot.x, bot.y, tTargetSiteRect) &&
        smokeClusterForControl &&
        !controlClusterIsFriendlyOrCleared &&
        bot.getEquippedKey() !== "AWP"
    );
    const canPushThroughSmoke = (isPrePlantTSmokeEval || (isCTPrePlantDefender && !isCTRotatingAcrossMap))
        ? false
        : (rawCanPushSmoke || waitedOutThisSmoke ||
            (Boolean(smokeClusterForControl) && !evoHoldOutsideSmoke && bot.getEquippedKey() !== "AWP"));

    if (bot.team === "T" && !c4State.isPlanted && !fastExecuteMode && !bot.smokePushCommitted &&
        smokeClusterForControl && !controlClusterIsFriendlyOrCleared && !isTSquadOccupyingSite()) {
        bot.smokedChokeUntil = world.gameTime + 4.5;
        const inMazeArea = bot.x >= 900 && bot.x <= 2060 && bot.y >= 1455 && bot.y <= 1940;
        const inAGapArea = bot.x >= 820 && bot.x <= 1465 && bot.y >= 90 && bot.y <= 600;
        if ((inMazeArea || inAGapArea || bot.customMazeRoute || bot.customALaneRoute) &&
            world.gameTime >= (bot.smokeRerouteTriggerCooldown || 0)) {
            bot.mazeRerouteCooldown = 0;
            bot.aLaneRerouteCooldown = 0;
            bot.smokeRerouteTriggerCooldown = world.gameTime + 3.5;
        }
    }

    const preSmokeObjectiveDest = destinationPos;
    const smokeHoldPlan = updateSmokeHoldController(bot, smokeClusterForControl, destinationPos, {
        canPushThrough: canPushThroughSmoke,
        isFriendlyOrCleared: controlClusterIsFriendlyOrCleared,
        hasHigherPriorityCue,
        roundElapsed,
        isUnarmedC4Carrier
    }, dt);

    const destInsideBlockingSmoke = Boolean(
        smokeClusterForControl &&
        isPointInSmokeCluster(destinationPos.x, destinationPos.y, smokeClusterForControl, 24)
    );
    const huggingSmokeRim = Boolean(
        isCTPrePlantDefender &&
        smokeClusterForControl &&
        isPointInSmokeCluster(bot.x, bot.y, smokeClusterForControl, 44)
    );
    const hasActiveBackoutHold = Boolean(bot.smokeBackoutHold && world.gameTime < bot.smokeBackoutHold.until);
    const applySmokeHold = Boolean(
        !hasActiveBackoutHold &&
        smokeHoldPlan && (
            destInsideBlockingSmoke ||
            huggingSmokeRim ||
            (!wantsToHoldPosition && !bot.isWallHuggingHold && !bot.isHoldingCrossfire)
        )
    );

    if (applySmokeHold) {
        if (destInsideBlockingSmoke) {
            bot.areaControlState = null;
            bot.isWallHuggingHold = false;
            bot.isHoldingCrossfire = false;
            bot.isADPeeking = false;
        }
        destinationPos = smokeHoldPlan.dest;
        wantsToHoldPosition = smokeHoldPlan.hold;
        if (desiredLookAngle === null && getActiveGazeHoldAngle(bot) === null && !activeSuspicious) {
            desiredLookAngle = smokeHoldPlan.lookAngle;
        }
        if (bot.getEquippedKey() === "AWP" && smokeHoldPlan.hold && hasAWPScopeLineClearance(bot, desiredLookAngle ?? smokeHoldPlan.lookAngle)) {
            bot.isScoped = true;
            bot.scopeLevel = getDesiredAWPScopeLevel(bot, desiredLookAngle ?? smokeHoldPlan.lookAngle);
        }
    }

    if (bot.smokeBackoutHold) {
        const bh = bot.smokeBackoutHold;
        const bhSmokeAlive = world.smokeClouds.some(c =>
            c.life > 0.45 && Math.hypot(c.x - bh.clusterX, c.y - bh.clusterY) <= (bh.clusterRadius + 75)
        );
        if (!bhSmokeAlive || world.gameTime >= bh.until || (!bh.forceHold && canPushThroughSmoke) || isActivelyDefusingOrPlanting || tContestingActiveDefuse || isBombImminent) {
            if (bh.forceHold && world.gameTime >= bh.until) {
                if (isCTPrePlantDefender || (bot.team === "T" && c4State.isPlanted && !tContestingActiveDefuse)) {
                    bot.areaControlState = null;
                } else {
                    if (!Array.isArray(bot._smokeWaitedOut)) bot._smokeWaitedOut = [];
                    bot._smokeWaitedOut.push({ x: bh.clusterX, y: bh.clusterY, until: world.gameTime + 12.0 });
                    bot.smokePushCommitted = true;
                    bot.smokePushCommitUntil = Math.max(bot.smokePushCommitUntil || 0, world.gameTime + 2.6);
                }
            }
            bot.smokeBackoutHold = null;
        } else if (!applySmokeHold) {
            if (Math.hypot(destinationPos.x - bh.clusterX, destinationPos.y - bh.clusterY) <= (bh.clusterRadius + 24)) {
                bot.areaControlState = null;
            }
            bot.isWallHuggingHold = false;
            bot.isHoldingCrossfire = false;
            bot.isADPeeking = false;
            destinationPos = bh.dest;
            const dBackout = Math.hypot(bh.dest.x - bot.x, bh.dest.y - bot.y);
            wantsToHoldPosition = dBackout <= 22;
            if (desiredLookAngle === null && getActiveGazeHoldAngle(bot) === null) {
                desiredLookAngle = bh.watchAngle;
            }
            if (bot.getEquippedKey() === "AWP" && wantsToHoldPosition && hasAWPScopeLineClearance(bot, desiredLookAngle ?? bh.watchAngle)) {
                bot.isScoped = true;
                bot.scopeLevel = getDesiredAWPScopeLevel(bot, desiredLookAngle ?? bh.watchAngle);
            }
        }
    }

    // 3. Anti-Freeze & Expert+ Micro-Footwork Safeguards
    const isTradeStaging = Boolean(bot.tradeTarget && !bot.tradeTarget.isDead && bot.tradeTimer > 0);
    const isIntentionalHoldAction = Boolean(
        smokeHoldPlan || bot.smokeBackoutHold || isTradeStaging || bot.isHoldingSiteGuard || bot.isADPeeking ||
        bot.tAttackPeekState || bot.isAvoidingFire || bot.isHoldingCrossfire || bot.antiTradeShift
    );
    const distToIdleDest = Math.hypot(destinationPos.x - bot.x, destinationPos.y - bot.y);
    const continuingIdleWeave = Boolean(bot.tIdleWeaveUntil && world.gameTime < bot.tIdleWeaveUntil && distToIdleDest <= 46);
    if (!isIntentionalHoldAction &&
        !bot.isFollowingPlanRoute &&
        !(bot.hasC4 && inAnySiteBox) &&
        bot.team === "T" && !c4State.isPlanted && !isTClockUnder20s &&
        bot.executePhase !== "PLANT_LOCK" &&
        (wantsToHoldPosition || distToIdleDest <= 18 || continuingIdleWeave)) {
        bot.tIdleWeaveUntil = world.gameTime + 0.35;
        const watchRef = desiredLookAngle !== null
            ? { x: bot.x + Math.cos(desiredLookAngle) * 260, y: bot.y + Math.sin(desiredLookAngle) * 260 }
            : tTargetSiteRect?.safeSpot;
        const weaveRad = (bot.hasC4 && inAnySiteBox) ? 14 : 20;
        const idlePatrol = getTWaitingPatrolPlan(bot, destinationPos, dt, watchRef, weaveRad);
        destinationPos = idlePatrol.dest;
        if (desiredLookAngle === null) desiredLookAngle = idlePatrol.lookAngle;
        wantsToHoldPosition = Boolean(idlePatrol.hold);
        bot.isADPeeking = Boolean(idlePatrol.isADPeeking);
    }

    const canExpertMicroHold = Boolean(getDifficultyConfig().allowPrefire) &&
        !bot.isADPeeking &&
        activeCallerRole !== "POST_PLAY_TIME" &&
        bot.getEquippedKey() !== "AWP" &&
        !bot.isDefusing &&
        bot.executePhase !== "PLANT_LOCK" &&
        !(bot.hasC4 && inAnySiteBox) &&
        !isInsideSmoke(bot.x, bot.y, 18);
    if (canExpertMicroHold && (wantsToHoldPosition || Math.hypot(destinationPos.x - bot.x, destinationPos.y - bot.y) <= 14)) {
        const holdLook = desiredLookAngle ?? getActiveGazeHoldAngle(bot) ?? bot.angle;
        const keepHiddenRef = bot.kiteBaitState?.threatPos
            ? bot.kiteBaitState.threatPos
            : (bot.isWallHuggingHold
                ? { x: destinationPos.x + Math.cos(holdLook) * 260, y: destinationPos.y + Math.sin(holdLook) * 260 }
                : null);
        const microFootwork = getDefenseADStrafeDest(bot, destinationPos, holdLook, dt, 18, false, keepHiddenRef);
        if (Math.hypot(microFootwork.x - bot.x, microFootwork.y - bot.y) > 4) {
            destinationPos = microFootwork;
            wantsToHoldPosition = false;
            bot.isADPeeking = true;
        }
    }

    bot._claimedMoveDest = destinationPos ? { x: destinationPos.x, y: destinationPos.y } : null;

    // 4. Universal Pre-Angle 90° Corner Walk-Out
    const cornerPreAngle = resolvePreAngleCornerWalkOut(bot, destinationPos, wantsToHoldPosition, dt);
    if (cornerPreAngle) {
        desiredLookAngle = cornerPreAngle.lookAngle;
        bot.isCornerPreAngling = true;
        bot.spotPeekPreAimUntil = world.gameTime + 0.55;
        bot.isCornerPreAlignSlowing = Boolean(cornerPreAngle.holdForAlign);
    }

    // 5. Continuous Body Execution (Wall Bypasses, Stealth, AWP Lines, Smoke Exit, Weapon Draw, Stuck, Yield & Steering)
    const immediateStepTarget = (bot.currentPath && bot.currentPath.length > 0)
        ? bot.currentPath[0]
        : destinationPos;
    if (Math.hypot(immediateStepTarget.x - bot.x, immediateStepTarget.y - bot.y) > 16) {
        bot.forwardProgressAngle = Math.atan2(immediateStepTarget.y - bot.y, immediateStepTarget.x - bot.x);
    } else if (Math.hypot(destinationPos.x - bot.x, destinationPos.y - bot.y) > 20) {
        bot.forwardProgressAngle = Math.atan2(destinationPos.y - bot.y, destinationPos.x - bot.x);
    }

    if (!wantsToHoldPosition) {
        if (bot.ctWallBypass && world.gameTime >= bot.ctWallBypass.until) {
            bot.ctWallBypass = null;
        }
        if (bot.ctWallBypass) {
            const bp = bot.ctWallBypass;
            const crossedY = bp.goNorth ? (bot.y <= bp.exitY + 14) : (bot.y >= bp.exitY - 14);
            if (crossedY) {
                bot.ctWallBypass = null;
            } else {
                if (Math.abs(bot.x - bp.cornerX) <= 32) {
                    bp.reachedCornerX = true;
                }
                destinationPos = bp.reachedCornerX
                    ? { x: bp.cornerX, y: bp.exitY }
                    : { x: bp.cornerX, y: bp.entryY };
            }
        }
        if (!bot.ctWallBypass) {
            for (let bIdx = 0; bIdx < CT_SPAWN_WALL_BYPASSES.length; bIdx++) {
                const wall = CT_SPAWN_WALL_BYPASSES[bIdx];
                if (bot.x >= wall.xMin && bot.x <= wall.xMax &&
                    bot.y >= wall.sideAMin && bot.y <= wall.sideBMax &&
                    destinationPos.x >= wall.destXMin && destinationPos.x <= wall.destXMax) {
                    const botSideA = bot.y <= wall.sideAYMax;
                    const botSideB = bot.y >= wall.sideBYMin;
                    const goalSideA = destinationPos.y <= wall.sideAYMax;
                    const goalSideB = destinationPos.y >= wall.sideBYMin;

                    if ((botSideB && goalSideA) || (botSideA && goalSideB)) {
                        const useWestCorner = bot.x <= wall.midX;
                        const cornerX = useWestCorner ? wall.westCornerX : wall.eastCornerX;
                        const southY = (!useWestCorner && wall.eastSideBY !== undefined) ? wall.eastSideBY : wall.sideBY;
                        const entryY = botSideB ? southY : wall.sideAY;
                        const exitY = botSideB ? wall.sideAY : southY;
                        bot.ctWallBypass = { cornerX, entryY, exitY, goNorth: botSideB, until: world.gameTime + 2.6 };
                        destinationPos = { x: cornerX, y: entryY };
                        break;
                    }
                }
            }
        }
    } else {
        bot.ctWallBypass = null;
    }

    const distToGoal = Math.hypot(destinationPos.x - bot.x, destinationPos.y - bot.y);

    if (c4State.isPlanted) {
        const targetSite = (c4State.plantSite === "B") ? MAP.siteB : MAP.siteA;
        const inAudiblePerimeter = (distToPlantedC4 <= FOOTSTEP_LISTEN_RADIUS + 30) || isInsideExpandedSite(bot.x, bot.y, targetSite);
        const enemiesAlive = (bot.team === "CT" ? world.livingT : world.livingCT).length;
        const recentlyShot = (world.gameTime - (bot.lastShotTime || -99)) < 2.0;
        const recentlyHit = (world.gameTime - (bot.lastHitTime || -99)) < 2.0;
        const recentlySpotted = (world.gameTime - (bot.lastSpottedTime || -99)) < 1.5;
        const isActiveTrade = Boolean(
            bot.tradeTarget && !bot.tradeTarget.isDead && (bot.tradeTimer || 0) > 0 &&
            (world.gameTime - (bot.tradeStartTime || 0)) < 1.2
        );
        const isUrgentEvade = Boolean(bot.isAvoidingFire || bot.isExitingSmoke || bot.smokePushCommitted || isBombImminent);
        const alreadyCompromised = recentlyShot || recentlyHit || recentlySpotted || isActiveTrade || isUrgentEvade || enemiesAlive === 0;

        if (bot.team === "CT") {
            const defuseDur = bot.hasDefuseKit ? 5.0 : 10.0;
            const walkTimeToBomb = distToPlantedC4 / 95;
            const isTimeCritical = c4State.timer <= (walkTimeToBomb + defuseDur + 2.0);
            const entryWatch = bot.retakeAssignment?.watchPos || { x: c4State.plantX, y: c4State.plantY };
            const isFlashSwing = getFriendlyFlashWindow(bot, entryWatch.x, entryWatch.y) === "SWING_NOW";
            const urgentDefuseRush = ctTactic === "DEFUSE_BOMB" && c4State.timer <= (defuseDur + 4.5);
            bot.isSilentWalking = inAudiblePerimeter && !alreadyCompromised && !isTimeCritical && !isFlashSwing && !urgentDefuseRush;
        } else {
            const justPlantedEscape = c4State.timer > 37.5;
            const defuseInfoActive = hasActiveDefuseInfoForT(bot);
            const heardDefuseMustSprint = defuseInfoActive && !canQuietDefuseCheck;
            const inAntiTradeShift = Boolean(bot.antiTradeShift && world.gameTime < bot.antiTradeShift.until);
            const tNeedsSprint = alreadyCompromised || justPlantedEscape || heardDefuseMustSprint || inAntiTradeShift || Boolean(bot.isPostPlantSupportSwing) || Boolean(bot.isKitingRetreat) || Boolean(bot.isDefuseBlindPush) || Boolean(closestEnemy);
            const stealthPerimeter = inAudiblePerimeter || Boolean(bot.isADPeeking) || (canQuietDefuseCheck && distToPlantedC4 <= FOOTSTEP_LISTEN_RADIUS + 100);
            bot.isSilentWalking = stealthPerimeter && !tNeedsSprint;
        }
    } else if (bot.team === "T") {
        bot.isSilentWalking = Boolean((bot.isADPeeking && bot.isHoldingSiteGuard) || bot.isTDefaultHolding);
    } else if (bot.isADPeeking) {
        const closeEnemySound = bot.lastHeardSound && (world.gameTime - bot.lastHeardSound.time < 2.8) &&
            Math.hypot(bot.lastHeardSound.x - bot.x, bot.lastHeardSound.y - bot.y) <= FOOTSTEP_LISTEN_RADIUS;
        bot.isSilentWalking = Boolean(closeEnemySound && !bot.isHoldingCrossfire);
    } else if (bot.isAggroPushing || bot.isCTInfoPushing || bot.isKitingRetreat) {
        bot.isSilentWalking = false;
    } else if (bot.macroGoal && bot.macroGoal.type === "SUPPORT") {
        const dSupport = Math.hypot(bot.macroGoal.x - bot.x, bot.macroGoal.y - bot.y);
        bot.isSilentWalking = (dSupport <= 320 && dSupport > 160);
    } else if (c4State.isDropped) {
        bot.isSilentWalking = goalPriority < 78 && Math.hypot(c4State.dropX - bot.x, c4State.dropY - bot.y) <= 450;
    } else if (bot.lastHeardSound && (world.gameTime - bot.lastHeardSound.time < 3.0)) {
        const dSound = Math.hypot(bot.lastHeardSound.x - bot.x, bot.lastHeardSound.y - bot.y);
        bot.isSilentWalking = (dSound <= FOOTSTEP_LISTEN_RADIUS && dSound > 140);
    } else {
        bot.isSilentWalking = bot.hasReachedAssignedSite && !bot.isPatrolling;
    }

    const nearbyTDeathSpot = (bot.team === "T" && !c4State.isPlanted)
        ? (world.tacticalIntel?.deathZones?.T || []).find(dz =>
            !dz.cleared &&
            world.gameTime < dz.expiresAt &&
            !isSectorRecentlyCleared("T", dz.x, dz.y, 125) &&
            Math.hypot(dz.x - bot.x, dz.y - bot.y) < 340
        )
        : null;
    const silentApproachSpot = activeSuspicious || nearbyTDeathSpot;

    const isPinchSwinging = bot.tacticalOrder?.role === "DEAD_AREA_PINCH" && !wantsToHoldPosition;
    const isUrgentTEngage = bot.team === "T" && !c4State.isPlanted &&
        (fastExecuteMode || isPinchSwinging || matchState.roundTimer <= 24.0 || isTReadyToPlantAtSite(tTargetSiteKey));
    if (!isUrgentTEngage && silentApproachSpot && Math.hypot(silentApproachSpot.x - bot.x, silentApproachSpot.y - bot.y) < 340) {
        bot.isSilentWalking = true;
    }
    if (bot.isQuickCornerPeeking) {
        bot.isSilentWalking = false;
    }
    const roleGeneForStealth = getBotRoleGenes(bot);
    const inTFloodBreach = bot.team === "T" && !c4State.isPlanted &&
        world.tActiveTeamCall?.callStyle === 'FLASH_FLOOD' &&
        bot.id !== world.tActiveTeamCall?.lurkerBotId;
    if (!bot.isQuickCornerPeeking && !isBombImminent && !inTFloodBreach &&
        (bot.archetype !== 'ENTRY' || (roleGeneForStealth?.commitBias ?? 0.6) < 0.65) &&
        evaluateEmergentAction(bot, priorityDist || 320) === 'SILENT_HOLD') {
        bot.isSilentWalking = true;
    }

    const standingInAWPLine = isExposedToLongAWPSightline(bot.team, bot.x, bot.y, 2200);
    const nextStepCheck = (bot.currentPath && bot.currentPath.length > 0) ? bot.currentPath[0] : destinationPos;
    const enteringAWPLine = !standingInAWPLine && nextStepCheck &&
        (isExposedToLongAWPSightline(bot.team, nextStepCheck.x, nextStepCheck.y, 2200) ||
            isExposedToLongAWPSightline(bot.team, (bot.x + nextStepCheck.x) * 0.5, (bot.y + nextStepCheck.y) * 0.5, 2200));
    const awpSightlineDanger = standingInAWPLine || enteringAWPLine;

    if (awpSightlineDanger) {
        bot.isSilentWalking = false;
        const hasPostPlantUtilMargin = !c4State.isPlanted || c4State.timer > (bot.hasDefuseKit ? 7.5 : 12.5);

        if (hasPostPlantUtilMargin && !isBombImminent && !bot.isDefusing && !isUnarmedC4Carrier && bot.getEquippedKey() !== "AWP") {
            if (tryCounterAWPUtility(bot, awpSightlineDanger, true)) {
                brakeBot(bot, dt);
                updateBotHeadOrientation(bot, Math.atan2(awpSightlineDanger.y - bot.y, awpSightlineDanger.x - bot.x), false, true, dt);
                return;
            }
        }

        if (awpSightlineDanger.dist > 780 || c4State.isPlanted) {
            bot.isFastCrossingAWP = true;
            bot.isCrouching = false;
            if (!isBombImminent && !bot.isDefusing && distToGoal > 18) {
                wantsToHoldPosition = false;
            }
        }

        if (desiredLookAngle === null || c4State.isPlanted) {
            desiredLookAngle = Math.atan2(awpSightlineDanger.y - bot.y, awpSightlineDanger.x - bot.x);
        }
    }

    bot.isExitingSmoke = false;

    const deepInsideSmoke = Boolean(
        rawEnclosingSmoke &&
        Math.hypot(bot.x - rawEnclosingSmoke.x, bot.y - rawEnclosingSmoke.y) <= Math.max(24, rawEnclosingSmoke.radius - 10)
    );
    if (enclosingCluster && !enclosingIsFriendlyOrCleared && deepInsideSmoke) {
        bot.wasInSmokeCluster = true;
    } else if (bot.wasInSmokeCluster && !enclosingCluster) {
        bot.wasInSmokeCluster = false;
        bot._evoLastSmokeExitTime = world.gameTime;
        bot.smokeTraverseCache = null;

        const hasPostSmokeCue = getActiveGazeHoldAngle(bot) !== null ||
            (bot.lastHeardSound && (world.gameTime - bot.lastHeardSound.time < 2.5));
        if (!hasPostSmokeCue && world.gameTime >= (bot.postSmokeSweepCooldown || 0)) {
            bot.postSmokeSweepTimer = 0.5;
            bot.postSmokeSweepBaseAngle = bot.angle;
            bot.postSmokeSweepDir = (bot.id % 2 === 0) ? 1 : -1;
            bot.postSmokeSweepCooldown = world.gameTime + 2.5;
        }
    }

    if (!rawEnclosingSmoke) {
        bot._inSmokeEntryTime = null;
        bot._inSmokeStealth = null;
    }

    const canTraverseSmoke = canPushThroughSmoke || isTPrePlantFastTrack;
    const smokeDecision = rawEnclosingSmoke
        ? evaluateInSmokeDecision(bot, rawEnclosingSmoke, enclosingCluster, preSmokeObjectiveDest, {
            canPushThrough: canTraverseSmoke,
            isFriendlyOrCleared: enclosingIsFriendlyOrCleared,
            isActivelyDefusingOrPlanting,
            isBombImminent,
            hasFlashThroughSmoke,
            smokeHoldPlan,
            wantsToHoldPosition
        })
        : null;

    const stayingInsideSmoke = Boolean(smokeDecision && smokeDecision.action === "STEALTH_HOLD");
    const traversingSmoke = Boolean(
        !isActivelyDefusingOrPlanting && (
            (smokeDecision && (smokeDecision.action === "PUSH_THROUGH" || smokeDecision.action === "BACK_OUT_SAFE")) ||
            bot.smokePushCommitted
        )
    );

    if (stayingInsideSmoke) {
        const stealthPlan = updateInSmokeStealthPlan(bot, rawEnclosingSmoke, desiredLookAngle, dt);
        if (stealthPlan) {
            destinationPos = stealthPlan.dest;
            desiredLookAngle = stealthPlan.lookAngle;
            wantsToHoldPosition = stealthPlan.hold;
            bot.isSilentWalking = true;
            bot.isADPeeking = false;
            bot.isCrouching = false;
            bot.isPatrolling = false;
        }
    } else {
        bot._inSmokeStealth = null;
    }

    if (traversingSmoke) {
        bot.isSilentWalking = false;
        bot.isCrouching = false;
        if (!isBombImminent) wantsToHoldPosition = false;

        if (enclosingCluster && !isActivelyDefusingOrPlanting) {
            if (smokeDecision?.action === "BACK_OUT_SAFE" && smokeDecision.dest) {
                bot.smokePushCommitted = false;
                bot.areaControlState = null;
                bot.isExitingSmoke = true;
                const keepExistingBackout = bot.smokeBackoutHold &&
                    world.gameTime < bot.smokeBackoutHold.until &&
                    Math.hypot(bot.smokeBackoutHold.clusterX - enclosingCluster.x, bot.smokeBackoutHold.clusterY - enclosingCluster.y) < 95;
                if (!keepExistingBackout) {
                    bot.smokeBackoutHold = {
                        dest: smokeDecision.dest,
                        clusterX: enclosingCluster.x,
                        clusterY: enclosingCluster.y,
                        clusterRadius: enclosingCluster.radius,
                        watchAngle: Math.atan2(enclosingCluster.y - smokeDecision.dest.y, enclosingCluster.x - smokeDecision.dest.x),
                        forceHold: true,
                        until: world.gameTime + (isCTPrePlantDefender ? 3.2 : 1.5)
                    };
                }
                destinationPos = bot.smokeBackoutHold.dest;
            } else {
                bot.smokePushCommitted = true;
                bot.smokePushCommitUntil = world.gameTime + 2.6;
                const fanAngleRad = (bot.team === "T" && !c4State.isPlanted && bot.smokeBreakFanSign)
                    ? (bot.smokeBreakFanSign * 0.58)
                    : 0;
                destinationPos = getSmokeClusterThroughExit(bot, enclosingCluster, preSmokeObjectiveDest, fanAngleRad);
            }

            if (desiredLookAngle === null && getActiveGazeHoldAngle(bot) === null && !activeSuspicious && distToGoal > 15) {
                desiredLookAngle = Math.atan2(destinationPos.y - bot.y, destinationPos.x - bot.x);
            }
        } else if (desiredLookAngle === null && getActiveGazeHoldAngle(bot) === null) {
            if (activeSuspicious && Math.hypot(activeSuspicious.x - bot.x, activeSuspicious.y - bot.y) < 420) {
                desiredLookAngle = Math.atan2(activeSuspicious.y - bot.y, activeSuspicious.x - bot.x);
            } else if (distToGoal > 15) {
                desiredLookAngle = Math.atan2(destinationPos.y - bot.y, destinationPos.x - bot.x);
            }
        }
    }

    const switchDelay = bot.getWeaponSwitchDelay ? bot.getWeaponSwitchDelay(1) : 0.62;
    const cornerDrawRange = Math.round(210 + switchDelay * 240);
    const cornerDrawRangeSq = cornerDrawRange * cornerDrawRange;
    const goalDrawDist = Math.round(220 + switchDelay * 210);

    const inCombatZone = inAnySiteBox || traversingSmoke || Boolean(awpSightlineDanger) ||
        bot.isCornerPreAngling ||
        (c4State.isPlanted && bot.team === "T") ||
        (bot.lastHeardSound && (world.gameTime - bot.lastHeardSound.time < 3.2));
    const nearThreatCorner = (activeSuspicious !== null && Math.hypot(activeSuspicious.x - bot.x, activeSuspicious.y - bot.y) < cornerDrawRange + 90) ||
        TACTICAL_CORNERS.some(c => {
            const dx = c.x - bot.x;
            const dy = c.y - bot.y;
            return (dx * dx + dy * dy) < cornerDrawRangeSq;
        });

    const priAmmoTotal = bot.primaryKey ? ((bot.clips?.[bot.primaryKey] || 0) + (bot.reserves?.[bot.primaryKey] || 0)) : 0;
    const secAmmoTotal = bot.secondaryKey ? ((bot.clips?.[bot.secondaryKey] || 0) + (bot.reserves?.[bot.secondaryKey] || 0)) : 0;
    if (inCombatZone || nearThreatCorner || bot.isReloading || bot.isDefusing || bot.executePhase === "PLANT_LOCK" || distToGoal < goalDrawDist || bot.isSilentWalking || wantsToHoldPosition) {
        if (bot.activeSlot === 3) {
            bot.selectSlot(priAmmoTotal > 0 ? 1 : (secAmmoTotal > 0 ? 2 : 3));
            bot.knifeLockTimer = 0;
        }
    } else if (!bot.isReloading && bot.primaryKey !== "AWP" && distToGoal > goalDrawDist + 130 && bot.knifeLockTimer <= 0 && bot.activeSlot !== 3) {
        bot.selectSlot(3);
        bot.knifeLockTimer = 1.4;
    }

    const goalAngle = Math.atan2(destinationPos.y - bot.y, destinationPos.x - bot.x);
    const isQueueingBehindMate = world.allCharacters.some(other => {
        if (!other || other.isDead || other === bot || other.team !== bot.team) return false;
        const d = Math.hypot(other.x - bot.x, other.y - bot.y);
        if (d >= 75) return false;
        const otherSpeed = Math.hypot(other.vx || 0, other.vy || 0);
        if (otherSpeed < 45) return false;
        const angToOther = Math.atan2(other.y - bot.y, other.x - bot.x);
        return Math.abs(normalizeAngle(angToOther - goalAngle)) < 0.95;
    });

    const isIntentionalMicroFootwork = bot.isADPeeking || bot.isQuickCornerPeeking || stayingInsideSmoke || (bot.isWallHuggingHold && distToGoal <= 32);
    if (matchState.roundPhase === "COMBAT" && !wantsToHoldPosition && !isIntentionalMicroFootwork && !isQueueingBehindMate && distToGoal > 16) {
        bot.stuckTrackerTimer = (bot.stuckTrackerTimer || 0) + dt;
        if (bot.stuckTrackerTimer >= 0.75) {
            const distMoved = Math.hypot(bot.x - bot.stuckSampleX, bot.y - bot.stuckSampleY);
            if (distMoved < 16) {
                bot.currentPath = [];
                bot.pathRecalcTimer = 0;
                bot.macroGoal = null;
                bot.tAttackPeekState = null;
                bot.smokeHoldState = null;
                bot.smokeBackoutHold = null;
                bot.preshootState = null;
                bot.smokeFallbackCache = null;
                bot.smokeTraverseCache = null;
                bot.areaControlState = null;
                bot.kiteBaitState = null;
                bot.fireHoldState = null;
                bot.ctWallBypass = null;
                bot.customMazeRoute = null;
                bot.customALaneRoute = null;
                bot.mazeRerouteCooldown = world.gameTime + 2.5;
                bot.aLaneRerouteCooldown = world.gameTime + 2.5;
                bot.tacticalOrder = null;
                wantsToHoldPosition = false;
                const teamDeaths = world.tacticalIntel?.deathZones?.[bot.team];
                if (teamDeaths) {
                    for (let dzIdx = teamDeaths.length - 1; dzIdx >= 0; dzIdx--) {
                        if (Math.hypot(teamDeaths[dzIdx].x - bot.x, teamDeaths[dzIdx].y - bot.y) < 150) {
                            teamDeaths[dzIdx].cleared = true;
                            teamDeaths.splice(dzIdx, 1);
                        }
                    }
                }
                if (bot.isFollowingPlanRoute && bot.planIndex !== undefined && bot.planIndex < 14) {
                    bot.planIndex++;
                    bot.maxPlanIndex = Math.max(bot.maxPlanIndex || 0, bot.planIndex);
                }
                if (checkWallCollision(bot.x, bot.y, bot.radius)) {
                    ejectFromWall(bot);
                }
                const colNormal = getCollisionNormal(bot.x, bot.y, bot.radius + 6);
                if (colNormal.nx !== 0 || colNormal.ny !== 0) {
                    const toGoalX = Math.cos(goalAngle);
                    const toGoalY = Math.sin(goalAngle);
                    const dotPos = (-colNormal.ny * toGoalX) + (colNormal.nx * toGoalY);
                    const preferredDir = dotPos >= 0 ? 1 : -1;
                    const tanAng = Math.atan2(colNormal.nx * preferredDir, -colNormal.ny * preferredDir);
                    moveBotWithSliding(bot, tanAng, 175, dt, false);
                    bot.stuckTrackerTimer = 0;
                    bot.stuckSampleX = bot.x;
                    bot.stuckSampleY = bot.y;
                    updateBotHeadOrientation(bot, desiredLookAngle, true, goalPriority >= 70, dt);
                    return;
                }
            }
            bot.stuckTrackerTimer = 0;
            bot.stuckSampleX = bot.x;
            bot.stuckSampleY = bot.y;
        }
    } else {
        bot.stuckTrackerTimer = 0;
        bot.stuckSampleX = bot.x;
        bot.stuckSampleY = bot.y;
    }

    const isSubtleControlledAD = bot.isADPeeking && !bot.isSilentWalking && !c4State.isBeingDefused;
    const rawBaseSpeed = (traversingSmoke || bot.isFastCrossingAWP || bot.isPostPlantSupportSwing || bot.isKitingRetreat)
        ? 205
        : (isSubtleControlledAD ? 178 : (bot.isMeasuredEntryWeave ? 168 : ((bot.team === "CT" && bot.isPatrolling) ? 172 : 190)));
    const travelAng = distToGoal > 8 ? Math.atan2(destinationPos.y - bot.y, destinationPos.x - bot.x) : bot.angle;
    const inNarrowSpace = isTightCorridorAround(bot.x, bot.y, travelAng, bot.radius || TORSO_RADIUS);

    const trailingCloselyInCorridor = inNarrowSpace && distToGoal > 24 && world.allCharacters.some(other => {
        if (!other || other.isDead || other === bot || other.team !== bot.team) return false;
        const d = Math.hypot(other.x - bot.x, other.y - bot.y);
        if (d < 34 || d > 76) return false;
        const angToOther = Math.atan2(other.y - bot.y, other.x - bot.x);
        return Math.abs(normalizeAngle(angToOther - travelAng)) < 0.75;
    });
    const baseSpeed = trailingCloselyInCorridor ? Math.round(rawBaseSpeed * 0.78) : rawBaseSpeed;

    bot.lastGoalPriority = goalPriority;

    const blockingMate = world.allCharacters.find(other => {
        if (!other || other.isDead || other === bot || other.team !== bot.team) return false;
        const d = Math.hypot(other.x - bot.x, other.y - bot.y);
        if (d > 84) return false;

        const angToOther = Math.atan2(other.y - bot.y, other.x - bot.x);
        const otherSpeed = Math.hypot(other.vx || 0, other.vy || 0);
        const otherMoveAng = otherSpeed > 35 ? Math.atan2(other.vy, other.vx) : travelAng;

        const otherAdvancingSameWay = otherSpeed > 12 && Math.abs(normalizeAngle(otherMoveAng - travelAng)) < 1.45;
        const sameTeamRotating = c4State.isPlanted || (bot.team === "CT" && bot.y >= 1220 && bot.y <= 1455 && destinationPos.y < 1180);
        const inFrontOfMe = distToGoal > 18 && !otherAdvancingSameWay && !sameTeamRotating &&
            Math.abs(normalizeAngle(angToOther - travelAng)) < 1.15;
        const opposingHeadOn = otherSpeed > 35 &&
            Math.abs(normalizeAngle(otherMoveAng - travelAng)) > 1.75 &&
            Math.abs(normalizeAngle(otherMoveAng - (angToOther + Math.PI))) < 0.85;

        return inFrontOfMe || opposingHeadOn;
    });

    if (blockingMate && inNarrowSpace) {
        const myScore = getCorridorRightOfWayScore(bot, goalPriority);
        const mateScore = getCorridorRightOfWayScore(blockingMate, blockingMate.lastGoalPriority || 0);

        if (myScore < mateScore) {
            const altPlan = findAlternateExitOrAngle(bot, blockingMate, destinationPos, wantsToHoldPosition);
            if (altPlan) {
                destinationPos = { x: altPlan.x, y: altPlan.y };
                if (altPlan.lookAngle !== null) desiredLookAngle = altPlan.lookAngle;
                wantsToHoldPosition = false;

                if (!altPlan.isHoldShift) {
                    bot.macroGoal = {
                        type: "ALT_ROUTE",
                        x: altPlan.x,
                        y: altPlan.y,
                        lookAngle: null,
                        until: world.gameTime + 2.2
                    };
                    if (bot.isFollowingPlanRoute && bot.planIndex !== undefined) {
                        bot.planIndex++;
                        bot.maxPlanIndex = Math.max(bot.maxPlanIndex || 0, bot.planIndex);
                    }
                }
            } else {
                const angToMate = Math.atan2(blockingMate.y - bot.y, blockingMate.x - bot.x);
                moveBotWithSliding(bot, normalizeAngle(angToMate + Math.PI), 165, dt, false);
                updateBotHeadOrientation(bot, desiredLookAngle, true, goalPriority >= 70, dt);
                return;
            }
        }
    }

    const isHoldingAnyAngle = !bot.isPostPlantSupportSwing &&
        (wantsToHoldPosition || bot.isADPeeking || bot.isWallHuggingHold || (bot.isHoldingCrossfire && distToGoal <= 42));
    if (isHoldingAnyAngle && !bot.isDefusing && bot.executePhase !== "PLANT_LOCK") {
        const overlappingHolder = world.allCharacters.find(other => {
            if (!other || other.isDead || other === bot || other.team !== bot.team) return false;
            const otherHasPriority = !other.isBot ||
                (other.getEquippedKey?.() === "AWP" && bot.getEquippedKey() !== "AWP") ||
                ((other.id || 0) < (bot.id || 0) && bot.getEquippedKey() !== "AWP");
            if (!otherHasPriority) return false;

            const dToOther = Math.hypot(other.x - destinationPos.x, other.y - destinationPos.y);
            if (dToOther >= 145) return false;
            return dToOther < 95 || getMapLineOfSight(other.x, other.y, destinationPos.x, destinationPos.y);
        });

        if (overlappingHolder) {
            bot.areaControlState = null;
            bot.dynamicDefensePos = null;
            bot.c4GuardSpot = null;
            bot.kiteBaitState = null;
            bot.tSiteGuardSlot = null;
            if (bot.tacticalOrder?.role === "AWP_OVERWATCH") {
                bot.tacticalOrder = null;
            }
            bot.isADPeeking = false;
            bot.isHoldingCrossfire = false;

            const altAnglePos = findAlternateExitOrAngle(bot, overlappingHolder, destinationPos, true);
            const validAlt = altAnglePos &&
                Math.hypot(altAnglePos.x - overlappingHolder.x, altAnglePos.y - overlappingHolder.y) >= 155 &&
                getMapLineOfSight(bot.x, bot.y, altAnglePos.x, altAnglePos.y);
            if (validAlt) {
                destinationPos = { x: altAnglePos.x, y: altAnglePos.y };
                if (altAnglePos.lookAngle !== null) desiredLookAngle = altAnglePos.lookAngle;
                wantsToHoldPosition = false;
                bot.areaControlState = {
                    zoneKey: bot.assignedCTStrat?.site || bot.assignedSite || "B",
                    pocket: {
                        id: `ALT_${bot.id}_${Math.round(destinationPos.x)}`,
                        x: destinationPos.x,
                        y: destinationPos.y,
                        peekX: destinationPos.x,
                        peekY: destinationPos.y,
                        watchX: destinationPos.x + Math.cos(desiredLookAngle ?? bot.angle) * 240,
                        watchY: destinationPos.y + Math.sin(desiredLookAngle ?? bot.angle) * 240
                    },
                    rotateAt: world.gameTime + 8.5,
                    cycleTimer: 0,
                    isPeeking: false
                };
                bot.macroGoal = {
                    type: "ALT_HOLD",
                    x: destinationPos.x,
                    y: destinationPos.y,
                    lookAngle: desiredLookAngle,
                    until: world.gameTime + 3.5
                };
            } else {
                const awayAng = Math.atan2(bot.y - overlappingHolder.y, bot.x - overlappingHolder.x);
                let bestShift = null;
                for (const offset of [0, Math.PI / 3, -Math.PI / 3, Math.PI / 2, -Math.PI / 2]) {
                    const testAng = normalizeAngle(awayAng + offset);
                    const cand = snapToWallHugPos(
                        overlappingHolder.x + Math.cos(testAng) * 165,
                        overlappingHolder.y + Math.sin(testAng) * 165,
                        bot.radius,
                        1.8
                    );
                    if (!checkWallCollision(cand.x, cand.y, bot.radius + 2) &&
                        Math.hypot(cand.x - overlappingHolder.x, cand.y - overlappingHolder.y) >= 135) {
                        bestShift = cand;
                        break;
                    }
                }
                if (bestShift) {
                    destinationPos = bestShift;
                    wantsToHoldPosition = false;
                    bot.macroGoal = {
                        type: "ALT_HOLD",
                        x: bestShift.x,
                        y: bestShift.y,
                        lookAngle: desiredLookAngle,
                        until: world.gameTime + 2.2
                    };
                }
            }
        }
    }

    if (!wantsToHoldPosition && !inNarrowSpace && distToGoal > 85 && !bot.isDefusing && bot.executePhase !== "PLANT_LOCK" &&
        getMapLineOfSight(bot.x, bot.y, destinationPos.x, destinationPos.y)) {
        const spreadActive = Boolean(bot.transitSpreadSide && world.gameTime < (bot.transitSpreadSideUntil || 0));
        const spreadCheckDist = spreadActive ? 115 : 96;
        const closeLineMate = world.allCharacters.find(other => {
            if (!other || other.isDead || other === bot || other.team !== bot.team) return false;
            const d = Math.hypot(other.x - bot.x, other.y - bot.y);
            if (d <= 8 || d >= spreadCheckDist) return false;
            const angToOther = Math.atan2(other.y - bot.y, other.x - bot.x);
            const relAng = Math.abs(normalizeAngle(angToOther - travelAng));
            // Catch both side-by-side crowding (< 68px) AND single-file trailing directly behind an ally (< 115px)
            return (relAng <= 0.48) || (d < (spreadActive ? 72 : 56) && relAng < 2.35);
        });

        if (closeLineMate) {
            const mateAng = Math.atan2(closeLineMate.y - bot.y, closeLineMate.x - bot.x);
            const relDiff = normalizeAngle(mateAng - travelAng);
            if (!spreadActive) {
                bot.transitSpreadSide = Math.abs(relDiff) < 0.14
                    ? ((bot.id % 2 === 0) ? 1 : -1)
                    : (relDiff >= 0 ? -1 : 1);
            }
            bot.transitSpreadSideUntil = world.gameTime + 0.75;
            const echelonOffset = Math.abs(relDiff) <= 0.48 ? 56 : 42;
            const trySides = [bot.transitSpreadSide, -bot.transitSpreadSide];
            for (let sIdx = 0; sIdx < trySides.length; sIdx++) {
                const awayPerp = normalizeAngle(travelAng + trySides[sIdx] * (Math.PI / 2));
                const spreadDest = snapToWalkablePos(
                    destinationPos.x + Math.cos(awayPerp) * echelonOffset,
                    destinationPos.y + Math.sin(awayPerp) * echelonOffset,
                    bot.radius + 4
                );
                if (!checkWallCollision(spreadDest.x, spreadDest.y, bot.radius + 4) &&
                    getMapLineOfSight(bot.x, bot.y, spreadDest.x, spreadDest.y)) {
                    bot.transitSpreadSide = trySides[sIdx];
                    destinationPos = spreadDest;
                    break;
                }
            }
        } else if (!spreadActive) {
            bot.transitSpreadSide = 0;
        }
    }
    if ((bot.isHoldingCrossfire || bot.isADPeeking) && desiredLookAngle !== null && desiredLookAngle !== undefined) {
        desiredLookAngle = applyDynamicCrosshairHoldOffset(bot, destinationPos, desiredLookAngle);
    }

    let execDest = destinationPos;
    let execSpeed = baseSpeed;
    if (bot.isCornerPreAlignSlowing) {
        execSpeed = Math.min(execSpeed, 85);
    }
    let execHold = wantsToHoldPosition;
    const isAWPHolder = bot.getEquippedKey() === "AWP";
    const canFreeFootwork = !isAWPHolder &&
        !stayingInsideSmoke &&
        !Boolean(rawEnclosingSmoke) &&
        !applySmokeHold &&
        !Boolean(bot.smokeBackoutHold) &&
        !Boolean(bot.smokeHoldState) &&
        !isInsideSmoke(bot.x, bot.y, 28) &&
        !bot.isDefusing &&
        bot.executePhase !== "PLANT_LOCK" &&
        !bot.pendingUtilityThrow &&
        !bot.isAvoidingFire &&
        !bot.isQuickCornerPeeking &&
        !bot.isCornerPreAngling &&
        (bot.antiFlashTimer || 0) <= 0;

    let updatedDistToGoal = Math.hypot(execDest.x - bot.x, execDest.y - bot.y);

    if (canFreeFootwork && execHold && updatedDistToGoal <= 34) {
        const refLook = (desiredLookAngle !== null && desiredLookAngle !== undefined) ? desiredLookAngle : bot.angle;
        const driftDest = getDefenseADStrafeDest(bot, execDest, refLook, dt, 24, false);
        execDest = driftDest;
        execHold = false;
        execSpeed = Math.min(execSpeed, 172);
        if (c4State.isPlanted) bot.isSilentWalking = true;
        updatedDistToGoal = Math.hypot(execDest.x - bot.x, execDest.y - bot.y);
    } else if (canFreeFootwork && !execHold && !bot.isADPeeking && !bot.isMeasuredEntryWeave && !inNarrowSpace && !isQueueingBehindMate &&
        !isNearSpawn(bot.x, bot.y) && updatedDistToGoal > 115 && getMapLineOfSight(bot.x, bot.y, execDest.x, execDest.y)) {
        bot._openStrafePhase = (bot._openStrafePhase ?? ((bot.id || 1) * 2.1)) + dt * 2.0;
        const weaveLat = Math.sin(bot._openStrafePhase) * 18;
        const moveAng = Math.atan2(execDest.y - bot.y, execDest.x - bot.x);
        const perpAng = moveAng + Math.PI / 2;
        const lookAhead = Math.min(updatedDistToGoal, 118);
        const candX = Math.max(60, Math.min(MAP.width - 60, bot.x + Math.cos(moveAng) * lookAhead + Math.cos(perpAng) * weaveLat));
        const candY = Math.max(60, Math.min(MAP.height - 60, bot.y + Math.sin(moveAng) * lookAhead + Math.sin(perpAng) * weaveLat));
        const clearWeave = !checkWallCollision(candX, candY, bot.radius + 5) &&
            hasBodyClearance(bot.x, bot.y, candX, candY, bot.radius + 3) &&
            !isInsideSmoke(candX, candY, 22) &&
            !world.firePatches.some(f => f.life > 0.45 && Math.hypot(f.x - candX, f.y - candY) < f.radius + bot.radius + 14);
        if (clearWeave) {
            execDest = { x: candX, y: candY };
            updatedDistToGoal = Math.hypot(execDest.x - bot.x, execDest.y - bot.y);
        }
    }

    const holdSnapRadius = (bot.isADPeeking || (wantsToHoldPosition && !execHold))
        ? 4.0
        : (bot.isHoldingSiteGuard ? 26.0 : ((bot.isQuickCornerPeeking || bot.isWallHuggingHold || bot.isHoldingCrossfire) ? 6.0 : 14));
    const effectiveArriveRadius = (bot.isADPeeking || (wantsToHoldPosition && !execHold))
        ? 10
        : (bot.isHoldingSiteGuard ? 34 : (bot.isQuickCornerPeeking ? 14 : (bot.isWallHuggingHold ? 22 : 52)));
    if (typeof resolvePrefireLook === "function") {
        desiredLookAngle = resolvePrefireLook(desiredLookAngle);
    }
    const isHardCombatFocus = (goalPriority >= 85 && !c4State.isPlanted) || Boolean(bot.isHoldingSiteGuard);
    bot.desiredScopeLookAngle = (wantsToHoldPosition || bot.isHoldingCrossfire || bot.isPatrolling) ? desiredLookAngle : null;
    if (isAWPHolder && bot.isScoped && bot.desiredScopeLookAngle !== null) {
        bot.scopeLevel = getDesiredAWPScopeLevel(bot, bot.desiredScopeLookAngle);
    }
    if (execHold && updatedDistToGoal <= holdSnapRadius + 2) {
        brakeBot(bot, dt);
        updateBotHeadOrientation(bot, desiredLookAngle, false, isHardCombatFocus, dt);
    } else {
        steerBotToDestination(bot, execDest.x, execDest.y, execSpeed, dt, {
            stopRadius: holdSnapRadius,
            arriveRadius: effectiveArriveRadius,
            autoAim: false
        });
        updateBotHeadOrientation(bot, desiredLookAngle, bot.isMoving, isHardCombatFocus, dt);
    }
}
