/* ==========================================================================
   BOT MAIN AI DECISION STATE MACHINE & CONTINUOUS BODY EXECUTION
   ========================================================================== */
import {
    world,
    matchState,
    c4State,
    pincerState,
    ctPincerState,
    practiceState,
    getDifficultyConfig,
    apocalypseState,
    TORSO_RADIUS,
    FOOTSTEP_LISTEN_RADIUS,
    C4_DEFUSE_RANGE,
    rnd,
    normalizeAngle,
    rotateTowardsDamped,
    audio,
    showAnnouncerBanner
} from '../state.js';
import {
    MAP,
    TACTICAL_CORNERS,
    SITE_PATROL_POINTS,
    T_SITE_HOLD_ANGLES,
    T_POST_PLANT_ZONES,
    T_STRATEGIES,
    CT_STRATEGIES,
    CT_DEFENSE_SPOTS,
    AREA_CONTROL_ZONES,
    isNearSpawn,
    isStrictlyInsideSite,
    isInsideExpandedSite,
    getClosestRouteIndex,
    getBotPowerPosition,
    isEnemyInControlledZone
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
    canBulletPenetrateTo,
    canBotSafelyTraverseFire
} from '../js-map-physics/map-physics.js';
// bot-brain.js (1/3 — Replace imports)
import {
    worldToNavCell,
    navCellToWorld,
    findGridPath,
    brakeBot,
    moveBotWithSliding,
    steerBotToDestination
} from '../js-map-physics/map-finding.js';
import { performAttack, startReload } from '../combat-match/combat.js';
import { triggerC4Plant, triggerC4Defused, runPracticeBotBuy } from '../combat-match/match-cycle.js';
import {
    isPointVisibleToBot,
    getRelevantSuspiciousSpot,
    shouldCTBotSupport,
    getSquadMacroSearchTarget,
    getCornerPeekPrefireTarget,
    scanBotSensors,
    getTacticalBlackboardThreat,
    isSectorRecentlyCleared,
    recordClearedSector,
    getDeducedAWPTarget,
    isExposedToLongAWPSightline,
    evaluateAWPNestPinchability,
    getConnectedSmokeCluster,
    isPointInSmokeCluster,
    evaluateSoloClutchSiteChoice,
    isSpotTemporarilyCleared,
    getVisibleSmokeFireSpark,
    emitSquadIntelAlert
} from './bot-sensor.js';
import {
    evaluateCTDefuseTactic,
    isUtilityTargetClaimed,
    claimUtilityTarget,
    tryExecuteTacticalUtility,
    tryPostPlantDenial,
    updatePatrolVision,
    getSitePatrolDestination,
    tryTacticalReload,
    findTacticalCover,
    findMultiAngleSupportPosition,
    findCrossfireSupportAngle,
    getBotCombatAimPoint,
    executeBotGunplay,
    solveBotUtilityThrow,
    executeBotGrenadeThrow,
    processPendingUtilityThrow,
    isBeyondOverchaseTether,
    isTSiteSafeForCarrierPlant,
    executeTRotation,
    hasAWPScopeLineClearance,
    getDesiredAWPScopeLevel,
    getNextUnclearedSitePocket,
    commitCTSiteRotation,
    isTSquadOccupyingSite,
    isTReadyToPlantAtSite,
    isTFastExecuteActive,
    isTSideLaneDistraction,
    tryCounterAWPUtility,
    updateDesignatedRetriever,
    isMidDoorStrategyKey,
    isCTHalfOrMidDoorsStrategy,
    getKnownPostPlantEnemyAWP,
    isHarmlessCourtyardMidSpam,
    getCTMultiAngleApproachPlan,
    recordCTChokeExperience,
    tryAreaEffectUtilityOnSpot,
    tryUtilityForPurpose,
    executeSmokeSparkContainment,
    getTDefaultHoldPlan,
    resolveDynamicTNodePath,
    resolveDynamicCTNodePath,
    getCTCallerDirective,
    getTCallerDirective,
    getTMarkedThreats,
    hasBotMuzzleShotClearance,
    getMuzzleUnblockStrafeAngle,
    isPointInPreventedAWPCluster,
    isCTWatchAngleMeaningful,
    tryCTRetakeUtility,
    updateCTPostPlantHoldMemory,
    getCTRetakePreAimTarget,
    tryExtinguishFireChoke,
    getNextCTRetakeClearTarget,
    getCTPostPlantRememberedSpots
} from './bot-tactics.js';
import {
    getBotMicroGenes,
    getBotRoleGenes,
    getBotRoundRoll,
    getBotAWPScopeConfig,
    getActiveTCall,
    getActiveCTCall,
    getActiveTPlantTactic,
    onEvoTPlantDecision,
    getActiveTAntiDefuseTactic,
    onEvoTAntiDefuseAction,
    getActivePrefireProbeTactic,
    getEvolvedHotAngleTarget,
    onEvoPrefireProbe,
    getEvoPrefireSpotProfile,
    onEvoPrefireSpotStart,
    getEvoSpotCounterplay,
    onEvoSpotCounterplayStart,
    recordEnemyMacroObservation,
    evaluateEmergentAction,
    getDiscoveredOffAngleForBot,
    getDiscoveredZonePockets,
    getEffectivePostPlantConfig,
    getReflectionDirectives,
    getEffectiveRearAwarenessConfig,
    onEvoRearCheckState,
    shouldBotHoldOutsideSmoke,
    shouldBotAvoidSmokeCover,
    getEffectiveTSmokeBreakConfig,
    trackBotExposureAndAudio,
    shouldEvacuateSmokeNow,
    getActiveSmokeBlindSprayTactic,
    onEvoSmokeHitReactStart,
    getPersistentPostPlantMemory,
    onEvoRetakeStageTick,
    savePersistentPostPlantMemory,
    getPersistentNodeCost,
    getPersistentDangerSpotsForBot
} from './bot-evolution.js';
function isTeamSixthSenseActive(team) {
    return (apocalypseState.sixthSenseUntilByTeam?.[team] || 0) > world.gameTime;
}

const C4_EVAC_HAVENS = {
    A: { x: 1450, y: 1080 },
    B: { x: 1490, y: 1145 }
};

const SITE_CT_SIGHTLINE_ORIGINS = {
    A: [
        { x: 1580, y: 180, weight: 1.0 },  // A Long mid
        { x: 1810, y: 180, weight: 1.0 },  // A Long ramp entry
        { x: 2038, y: 542, weight: 1.15 }, // A Short doorway
        { x: 1735, y: 542, weight: 0.7 },  // A Short catwalk
        { x: 2225, y: 540, weight: 1.2 },  // CT Ramp mouth
        { x: 2225, y: 720, weight: 0.85 }  // Deep CT Ramp
    ],
    B: [
        { x: 2245, y: 1405, weight: 1.25 }, // B Doors west
        { x: 2375, y: 1405, weight: 1.25 }, // B Doors east
        { x: 2310, y: 1295, weight: 0.9 },  // Outside B Doors
        { x: 2040, y: 1561, weight: 0.95 }, // Top Maze exit
        { x: 2050, y: 1712, weight: 0.95 }, // Mid Maze exit
        { x: 2050, y: 1877, weight: 0.95 }  // Bottom Maze exit
    ]
};

const SITE_CURATED_PLANT_SPOTS = {
    A: [
        { x: 1972, y: 142 }, // Behind West Pillar (blocks A Short)
        { x: 2123, y: 142 }, // Behind East Pillar (blocks A Short / Ramp)
        { x: 1915, y: 358 }, // Behind A Short North Wall (blocks A Short & CT Ramp)
        { x: 1978, y: 362 }, // Tight A Short Wall tuck
        { x: 2242, y: 88 },  // Back-East Site A corner
        { x: 2050, y: 135 }  // Default safe spot
    ],
    B: [
        { x: 2486, y: 1905 }, // Deep Bottom-Right Cubby (blocks all Maze & West Doors)
        { x: 2283, y: 1795 }, // Behind South-West Box (blocks B Doors)
        { x: 2372, y: 1795 }, // Behind South-East Box (blocks B Doors & Top/Mid Maze)
        { x: 2135, y: 1495 }, // North-West Site B corner (blocks Mid/Bot Maze & East Doors)
        { x: 2205, y: 1645 }, // West side of Upper Box (blocks East Doors)
        { x: 2280, y: 1820 }  // Default safe spot
    ]
};

function gatherTIntelThreatPoints() {
    const threats = [];
    const addThreat = (x, y, weight) => {
        if (!Number.isFinite(x) || !Number.isFinite(y)) return;
        const existing = threats.find(t => Math.hypot(t.x - x, t.y - y) < 85);
        if (existing) {
            existing.weight = Math.max(existing.weight, weight);
        } else {
            threats.push({ x, y, weight });
        }
    };

    // 1. Live visual sightings shared by T team
    for (const id in (world.sharedEnemyIntelT || {})) {
        const intel = world.sharedEnemyIntelT[id];
        if (intel && intel.enemy && !intel.enemy.isDead && !intel.isSpotCleared && (world.gameTime - intel.time) <= 12.0) {
            const freshness = Math.max(0.4, 1.0 - (world.gameTime - intel.time) / 12.0);
            addThreat(intel.x, intel.y, 1.8 * freshness);
        }
    }

    // 2. Recent gunfire / footsteps heard by any living T
    for (let i = 0; i < world.livingT.length; i++) {
        const mate = world.livingT[i];
        if (!mate || mate.isDead) continue;
        const s = mate.lastHeardSound;
        if (s && (!s.shooter || (!s.shooter.isDead && s.shooter.team === "CT")) && (world.gameTime - s.time) <= 6.5) {
            const isGun = s.type === "firing_trace" || s.type === "visual";
            addThreat(s.x, s.y, isGun ? 1.5 : 1.15);
        }
    }

    // 3. Squad distress calls, deduced AWP nests, ballistic traces & current-round killer hotzones
    for (let i = 0; i < (world.squadHelpSignals || []).length; i++) {
        const sig = world.squadHelpSignals[i];
        if (sig && sig.team === "T" && (world.gameTime - sig.time) <= 6.5 && (!sig.targetEnemy || !sig.targetEnemy.isDead)) {
            const pos = sig.approxPos || sig.enemyPos;
            if (pos) addThreat(pos.x, pos.y, 1.55);
        }
    }
    (world.tacticalIntel?.deducedAWPNests?.T || []).forEach(n => {
        if (world.gameTime < n.expiresAt) addThreat(n.x, n.y, 2.0);
    });
    (world.tacticalIntel?.ballisticTraces?.T || []).forEach(tr => {
        if (world.gameTime < tr.expiresAt) addThreat(tr.x, tr.y, 1.35);
    });
    (world.tacticalIntel?.killerHotzones?.T || []).forEach(hz => {
        if (!isSpotTemporarilyCleared(hz) && hz.lastKillRound === matchState.roundNumber) {
            addThreat(hz.x, hz.y, 1.4);
        }
    });
    getPersistentDangerSpotsForBot({ team: "T", x: 2050, y: 950 }, "PRE_PLANT", 2400).forEach(sd => {
        if (!isSectorRecentlyCleared("T", sd.x, sd.y, 135)) {
            addThreat(sd.x, sd.y, Math.min(1.15, 0.55 + (sd.count || 1) * 0.15));
        }
    });

    return threats;
}

function scorePlantCandidate(bot, cand, siteKey, threats, entrances) {
    const rad = (bot.radius || TORSO_RADIUS) + 3;
    if (checkWallCollision(cand.x, cand.y, rad)) return -Infinity;
    if (world.firePatches.some(f => f.life > 0.45 && Math.hypot(f.x - cand.x, f.y - cand.y) < (f.radius + 45))) {
        return -Infinity;
    }

    const inSmoke = isInsideSmoke(cand.x, cand.y, 4);
    const smokeExposedByEnemy = shouldBotAvoidSmokeCover(bot);
    let score = inSmoke ? (smokeExposedByEnemy ? -140 : 240) : 0;
    let openSightlines = 0;

    // 1. Heavy penalty for direct sightlines from known/suspected CT positions (given intel)
    for (let i = 0; i < threats.length; i++) {
        const th = threats[i];
        const hasWallLOS = getMapLineOfSight(cand.x, cand.y, th.x, th.y);
        if (hasWallLOS) {
            const smokedLine = !smokeExposedByEnemy && (inSmoke || isInsideSmoke(th.x, th.y, 8) || isSegmentObscuredBySmoke(cand.x, cand.y, th.x, th.y));
            if (!smokedLine) {
                score -= 520 * th.weight;
                openSightlines++;
            } else {
                score -= 130 * th.weight; // Still slightly exposed to spam through smoke
            }
        }
        const dThreat = Math.hypot(cand.x - th.x, cand.y - th.y);
        if (dThreat < 360) score -= (360 - dThreat) * 0.45 * th.weight;
    }

    // 2. Penalize sightlines from default CT retake/anchor entrances
    const allies = world.livingT.filter(t => t && t !== bot && !t.isDead);
    for (let i = 0; i < entrances.length; i++) {
        const ent = entrances[i];
        if (!getMapLineOfSight(cand.x, cand.y, ent.x, ent.y)) continue;
        const smokedLine = !smokeExposedByEnemy && (inSmoke || isSegmentObscuredBySmoke(cand.x, cand.y, ent.x, ent.y));
        // Slightly lower weight if a living T teammate is already posted watching this entrance
        const allyWatching = allies.some(a =>
            Math.hypot(a.x - ent.x, a.y - ent.y) < 380 && getMapLineOfSight(a.x, a.y, ent.x, ent.y)
        );
        const mult = (allyWatching ? 0.65 : 1.0) * (smokedLine ? 0.25 : 1.0);
        score -= 145 * ent.weight * mult;
        if (!smokedLine) openSightlines++;
    }

    // 3. Reward solid adjacent cover (pillars/walls) and prefer deeper south cover on Site B (farther from B Doors / CT spawn)
    if (hasWallCoverNearby(cand.x, cand.y, 32)) score += 75;
    if (siteKey === "B") {
        if (cand.y >= 1740) score += 95;
        else if (cand.y >= 1650) score += 35;
        else if (cand.y < 1600) score -= 120;
    }
    score -= Math.hypot(cand.x - bot.x, cand.y - bot.y) * 0.14;

    return { score, openSightlines };
}

function findSafestPlantSpot(bot, siteKey = null) {
    const key = (siteKey || bot?.assignedSite || (T_STRATEGIES[world.currentTStrategyKey]?.targetSite) || "A") === "B" ? "B" : "A";
    const siteRect = key === "B" ? MAP.siteB : MAP.siteA;
    if (!siteRect) return { x: bot.x, y: bot.y, openSightlines: 0 };

    const cache = bot._safePlantSpotCache;
    if (cache && cache.siteKey === key && world.gameTime < cache.until) {
        const fireHit = world.firePatches.some(f => f.life > 0.45 && Math.hypot(f.x - cache.spot.x, f.y - cache.spot.y) < (f.radius + 45));
        if (!fireHit) return cache.spot;
    }

    const threats = gatherTIntelThreatPoints();
    const entrances = SITE_CT_SIGHTLINE_ORIGINS[key] || SITE_CT_SIGHTLINE_ORIGINS.A;
    const candidates = [];

    // 1. Curated pillar/cubby safe spots strictly inside the bombsite
    const curated = SITE_CURATED_PLANT_SPOTS[key] || [];
    for (let i = 0; i < curated.length; i++) {
        if (isStrictlyInsideSite(curated[i].x, curated[i].y, siteRect)) {
            candidates.push({ x: curated[i].x, y: curated[i].y });
        }
    }

    // 2. Uniform interior grid across the bombsite (24px inset so body stays cleanly inside the plant zone)
    const minX = siteRect.x + 24;
    const maxX = siteRect.x + siteRect.w - 24;
    const minY = siteRect.y + 24;
    const maxY = siteRect.y + siteRect.h - 24;
    for (let gx = minX; gx <= maxX; gx += 48) {
        for (let gy = minY; gy <= maxY; gy += 48) {
            if (isStrictlyInsideSite(gx, gy, siteRect)) {
                candidates.push({ x: gx, y: gy });
            }
        }
    }

    // Include bot's current position if already strictly inside the site
    if (isStrictlyInsideSite(bot.x, bot.y, siteRect)) {
        candidates.push({ x: bot.x, y: bot.y });
    }

    let bestSpot = { x: siteRect.safeSpot.x, y: siteRect.safeSpot.y, openSightlines: 99 };
    let bestScore = -Infinity;

    for (let i = 0; i < candidates.length; i++) {
        const res = scorePlantCandidate(bot, candidates[i], key, threats, entrances);
        if (res === -Infinity) continue;
        if (res.score > bestScore) {
            bestScore = res.score;
            bestSpot = { x: candidates[i].x, y: candidates[i].y, openSightlines: res.openSightlines };
        }
    }

    bot._safePlantSpotCache = { siteKey: key, spot: bestSpot, until: world.gameTime + 2.4 };
    return bestSpot;
}

// Persistent defuse-sound info for T bots: keeps checking the bomb for up to 5.0s after a defuse click
// until a living T visually confirms the bomb area is clear (never loses info the instant CT stops defusing)
function hasActiveDefuseInfoForT(bot = null) {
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

// Tracks when the latest defuse tap/attempt started (resets on each fresh defuse click)
function updateDefuseSoundEpisodeTracker() {
    if (world._lastDefuseEpisodeTick === world.gameTime) return;
    world._lastDefuseEpisodeTick = world.gameTime;

    if (!c4State.isPlanted) {
        world.tDefuseEpisodeStart = null;
        world.tWasBeingDefused = false;
        world.tDefuseInfoClearedAt = -99;
        return;
    }

    const isDefusingNow = Boolean(c4State.isBeingDefused);
    if (isDefusingNow && !world.tWasBeingDefused) {
        world.tDefuseEpisodeStart = world.gameTime;
        world.tDefuseInfoClearedAt = -99;
    } else if (!isDefusingNow && world.tDefuseEpisodeStart === null &&
        (c4State.lastDefuseSoundTime ?? -99) > 0 &&
        (world.gameTime - c4State.lastDefuseSoundTime) < 5.0) {
        world.tDefuseEpisodeStart = c4State.lastDefuseSoundTime;
    }
    world.tWasBeingDefused = isDefusingNow;
}

// Finds the closest walkable angle/spot where the T bot gets direct line-of-sight to check/deny the defuse
function findNearestDefuseCheckSpot(bot) {
    if (!bot || !c4State.isPlanted) return null;

    const cache = bot._defuseCheckCache;
    if (cache && world.gameTime < cache.until &&
        Math.hypot(cache.botX - bot.x, cache.botY - bot.y) < 28) {
        return cache.spot;
    }

    const bombX = c4State.plantX;
    const bombY = c4State.plantY;
    const bombSmoked = isInsideSmoke(bombX, bombY, C4_DEFUSE_RANGE);
    const isAWP = bot.getEquippedKey?.() === "AWP";
    const maxCheckDist = isAWP ? 720 : 435;

    const hasFireAt = (x, y) => world.firePatches.some(f =>
        f.life > 0.5 && Math.hypot(f.x - x, f.y - y) < (f.radius + 28)
    );

    // Already in valid unsmoked sightline & vision range (and cleanly outside any smoke rim) -> check from here
    const curDistToBomb = Math.hypot(bombX - bot.x, bombY - bot.y);
    const botInSmokeNow = isInsideSmoke(bot.x, bot.y, 24);
    const curLineSmoked = botInSmokeNow || isSegmentObscuredBySmoke(bot.x, bot.y, bombX, bombY);
    if (!bombSmoked &&
        !botInSmokeNow &&
        curDistToBomb <= maxCheckDist &&
        getMapLineOfSight(bot.x, bot.y, bombX, bombY) &&
        !curLineSmoked &&
        !hasFireAt(bot.x, bot.y)) {
        const spot = { x: bot.x, y: bot.y };
        bot._defuseCheckCache = { botX: bot.x, botY: bot.y, spot, until: world.gameTime + 0.25 };
        return spot;
    }
    // Bomb itself is inside smoke -> push directly toward the bomb rather than freezing at current spot
    if (bombSmoked) {
        const spot = { x: bombX, y: bombY };
        bot._defuseCheckCache = { botX: bot.x, botY: bot.y, spot, until: world.gameTime + 0.25 };
        return spot;
    }

    const siteKey = c4State.plantSite === "B" ? "B" : "A";
    const candidates = [];
    const pushCand = (x, y) => {
        const snapped = snapToWalkablePos(x, y, bot.radius + 3);
        if (checkWallCollision(snapped.x, snapped.y, bot.radius + 3)) return;
        const dBomb = Math.hypot(snapped.x - bombX, snapped.y - bombY);
        if (dBomb > maxCheckDist || dBomb < 28) return;
        if (!getMapLineOfSight(snapped.x, snapped.y, bombX, bombY)) return;
        if (hasFireAt(snapped.x, snapped.y)) return;
        candidates.push(snapped);
    };

    // 1. Immediate corner-peek lip opening onto the bomb
    const seamApex = getCornerPeekPrefireTarget(bot, bombX, bombY, 0, 0);
    if (seamApex) pushCand(seamApex.x, seamApex.y);

    // 2. Local steps around the bot (catches quick pillar/box/doorway peeks)
    const toBombAng = Math.atan2(bombY - bot.y, bombX - bot.x);
    for (const r of [65, 130, 200, 270]) {
        for (let i = -3; i <= 3; i++) {
            const ang = toBombAng + i * (Math.PI / 6);
            pushCand(bot.x + Math.cos(ang) * r, bot.y + Math.sin(ang) * r);
        }
    }

    // 2B. If the T bot is currently inside smoke, sample clean exit points well outside the rim toward the bomb
    if (botInSmokeNow) {
        const enclosingCloud = (world.smokeClouds || []).find(c =>
            c && c.life > 0.35 && Math.hypot(bot.x - c.x, bot.y - c.y) <= ((c.radius || 210) + 28)
        );
        if (enclosingCloud) {
            const exitDist = (enclosingCloud.radius || 210) + (bot.radius || TORSO_RADIUS) + 38;
            const cloudToBombAng = Math.atan2(bombY - enclosingCloud.y, bombX - enclosingCloud.x);
            for (const off of [0, 0.45, -0.45, 0.90, -0.90, 1.35, -1.35]) {
                const ang = normalizeAngle(cloudToBombAng + off);
                pushCand(enclosingCloud.x + Math.cos(ang) * exitDist, enclosingCloud.y + Math.sin(ang) * exitDist);
            }
        }
    }

    // 3. Site patrol points, post-plant peek angles & nearby tactical corners
    const patrolPts = SITE_PATROL_POINTS[siteKey] || [];
    for (let i = 0; i < patrolPts.length; i++) pushCand(patrolPts[i].x, patrolPts[i].y);

    const pockets = T_POST_PLANT_ZONES[siteKey]?.pockets || [];
    for (let i = 0; i < pockets.length; i++) {
        pushCand(pockets[i].x, pockets[i].y);
        if (pockets[i].peekX !== undefined) pushCand(pockets[i].peekX, pockets[i].peekY);
    }

    for (let i = 0; i < TACTICAL_CORNERS.length; i++) {
        if (Math.hypot(TACTICAL_CORNERS[i].x - bombX, TACTICAL_CORNERS[i].y - bombY) <= maxCheckDist) {
            pushCand(TACTICAL_CORNERS[i].x, TACTICAL_CORNERS[i].y);
        }
    }

    let bestSpot = null;
    let bestWalkDist = Infinity;
    for (let i = 0; i < candidates.length; i++) {
        const c = candidates[i];
        // Never stop inside or on the rim of a smoke cloud — pick a clear spot outside smoke, or fall back to pushing the bomb
        if (isInsideSmoke(c.x, c.y, 24)) continue;
        if (!bombSmoked && isSegmentObscuredBySmoke(c.x, c.y, bombX, bombY)) continue;
        const rawDist = Math.hypot(c.x - bot.x, c.y - bot.y);
        const clearLine = hasBodyClearance(bot.x, bot.y, c.x, c.y, bot.radius);
        const estWalkDist = rawDist * (clearLine ? 1.0 : 1.28);
        if (estWalkDist < bestWalkDist) {
            bestWalkDist = estWalkDist;
            bestSpot = c;
        }
    }

    const resolved = bestSpot || { x: bombX, y: bombY };
    bot._defuseCheckCache = { botX: bot.x, botY: bot.y, spot: resolved, until: world.gameTime + 0.25 };
    return resolved;
}

// Fair deductive corner-sweeper: finds every valid CT defuse pocket within C4_DEFUSE_RANGE hidden behind a wall/box,
// picks the shortest wrap-around vantage point to open LOS onto it, and aims straight into the hiding corner.
function findHiddenDefusePocketPlan(bot) {
    if (!bot || !c4State.isPlanted) return null;

    const bombX = c4State.plantX;
    const bombY = c4State.plantY;
    const now = world.gameTime;
    const epKey = `${matchState.roundNumber}_${Math.round((world.tDefuseEpisodeStart ?? (c4State.lastDefuseSoundTime || 0)) * 2)}`;

    if (bot._defuseSweepEp !== epKey) {
        bot._defuseSweepEp = epKey;
        bot._defuseClearedPockets = [];
        bot._defuseSweepPlan = null;
    }

    // Prune cleared pocket timestamps after 1.8s (in case CT repositions)
    bot._defuseClearedPockets = bot._defuseClearedPockets.filter(p => now < p.until);
    const markPocketCleared = (x, y) => {
        const existing = bot._defuseClearedPockets.find(p => Math.hypot(p.x - x, p.y - y) < 34);
        if (existing) existing.until = now + 1.8;
        else bot._defuseClearedPockets.push({ x, y, until: now + 1.8 });
    };

    const isPocketVisibleEmpty = (px, py) =>
        Math.hypot(px - bot.x, py - bot.y) <= 420 &&
        !isInsideSmoke(bot.x, bot.y, 14) &&
        !isInsideSmoke(px, py, 14) &&
        !isSegmentObscuredBySmoke(bot.x, bot.y, px, py) &&
        isPointVisibleToBot(bot, px, py);

    // 1. Keep current latched sweep plan until the target pocket is visually confirmed empty (or reached / timed out)
    const cur = bot._defuseSweepPlan;
    if (cur && now < cur.until) {
        const pocketCleared = isPocketVisibleEmpty(cur.pocket.x, cur.pocket.y);
        const reachedPocket = Math.hypot(cur.pocket.x - bot.x, cur.pocket.y - bot.y) <= 28;
        if (pocketCleared || reachedPocket) {
            markPocketCleared(cur.pocket.x, cur.pocket.y);
            bot._defuseSweepPlan = null;
        } else {
            return { dest: cur.dest, aimTarget: cur.pocket };
        }
    }

    // 2. Build all physically valid CT defuse pockets inside C4_DEFUSE_RANGE (including tight behind-box / wall-corner spots)
    const validPockets = [];
    for (const r of [34, 54, 72]) {
        for (let i = 0; i < 16; i++) {
            const ang = (i * Math.PI) / 8;
            const px = bombX + Math.cos(ang) * r;
            const py = bombY + Math.sin(ang) * r;
            if (checkWallCollision(px, py, 14)) continue;
            if (!getMapLineOfSight(px, py, bombX, bombY)) continue;
            if (world.firePatches.some(f => f.life > 0.45 && Math.hypot(f.x - px, f.y - py) < f.radius + 18)) continue;
            if (!validPockets.some(p => Math.hypot(p.x - px, p.y - py) < 26)) {
                validPockets.push({ x: px, y: py });
            }
        }
    }

    // Mark any pocket currently inside the bot's vision cone as confirmed empty (Priority 4 already saw no enemy)
    for (let i = 0; i < validPockets.length; i++) {
        if (isPocketVisibleEmpty(validPockets[i].x, validPockets[i].y)) {
            markPocketCleared(validPockets[i].x, validPockets[i].y);
        }
    }

    const teammates = (world.livingT || []).filter(t => t && t !== bot && !t.isDead);
    const pickBestPocket = (ignoreCleared = false) => {
        let best = null;
        let bestScore = -Infinity;
        for (let i = 0; i < validPockets.length; i++) {
            const p = validPockets[i];
            if (!ignoreCleared && bot._defuseClearedPockets.some(c => Math.hypot(c.x - p.x, c.y - p.y) < 34)) continue;

            const occludedByWall = !getMapLineOfSight(bot.x, bot.y, p.x, p.y);
            const occludedBySmoke = isSegmentObscuredBySmoke(bot.x, bot.y, p.x, p.y);
            const dBot = Math.hypot(p.x - bot.x, p.y - bot.y);

            let score = -dBot * 0.45;
            if (occludedByWall) score += 320;      // Highest priority: spots behind a box/wall corner that can still touch C4
            else if (occludedBySmoke) score += 180;
            if (hasWallCoverNearby(p.x, p.y, 34)) score += 75; // Reward wall/box-hugging defuse corners

            // Split multiple Ts so they wrap opposite sides of a box/pillar instead of checking the same side
            for (let t = 0; t < teammates.length; t++) {
                const matePocket = teammates[t]._defuseSweepPlan?.pocket;
                if (matePocket && Math.hypot(matePocket.x - p.x, matePocket.y - p.y) < 55) {
                    score -= 240;
                }
            }

            if (score > bestScore) {
                bestScore = score;
                best = p;
            }
        }
        return best;
    };

    let chosenPocket = pickBestPocket(false);
    if (!chosenPocket) {
        bot._defuseClearedPockets = [];
        chosenPocket = pickBestPocket(true);
    }
    if (!chosenPocket) {
        return { dest: { x: bombX, y: bombY }, aimTarget: { x: bombX, y: bombY } };
    }

    // 3. Find the shortest clean wrap-around vantage point that opens direct LOS onto chosenPocket
    const rad = (bot.radius || TORSO_RADIUS) + 3;
    const pocketDest = snapToWalkablePos(chosenPocket.x, chosenPocket.y, rad);
    let bestVantage = pocketDest;
    let bestVantageScore = Math.hypot(pocketDest.x - bot.x, pocketDest.y - bot.y) * 1.15;

    const toPocketAng = Math.atan2(chosenPocket.y - bot.y, chosenPocket.x - bot.x);
    for (const vDist of [58, 105, 160]) {
        for (let i = 0; i < 12; i++) {
            const ang = normalizeAngle(toPocketAng + Math.PI + (i * Math.PI) / 6);
            const cand = snapToWalkablePos(chosenPocket.x + Math.cos(ang) * vDist, chosenPocket.y + Math.sin(ang) * vDist, rad);
            if (checkWallCollision(cand.x, cand.y, rad)) continue;
            if (isInsideSmoke(cand.x, cand.y, 18) || isSegmentObscuredBySmoke(cand.x, cand.y, chosenPocket.x, chosenPocket.y)) continue;
            if (!getMapLineOfSight(cand.x, cand.y, chosenPocket.x, chosenPocket.y)) continue;
            if (world.firePatches.some(f => f.life > 0.45 && Math.hypot(f.x - cand.x, f.y - cand.y) < f.radius + 24)) continue;

            const dBot = Math.hypot(cand.x - bot.x, cand.y - bot.y);
            const clearDirect = hasBodyClearance(bot.x, bot.y, cand.x, cand.y, bot.radius + 1);
            const score = dBot * (clearDirect ? 0.92 : 1.22);
            if (score + 18 < bestVantageScore) {
                bestVantageScore = score;
                bestVantage = cand;
            }
        }
    }

    bot._defuseSweepPlan = {
        pocket: chosenPocket,
        dest: bestVantage,
        until: now + 1.65
    };
    return { dest: bestVantage, aimTarget: chosenPocket };
}
// Returns true if the T can silently shift-walk to checkSpot before a worst-case 5.0s kit defuse finishes
function canTShiftWalkToCheckDefuse(bot, checkSpot) {
    if (!bot || bot.team !== "T" || !hasActiveDefuseInfoForT(bot)) return false;

    const target = checkSpot || { x: c4State.plantX, y: c4State.plantY };
    const episodeStart = world.tDefuseEpisodeStart ?? (c4State.lastDefuseSoundTime ?? world.gameTime);
    const defuseElapsed = Math.max(0, world.gameTime - episodeStart);

    // Worst-case 5.0s kit defuse minus 0.85s buffer to aim and eliminate the defuser
    const availableWalkTime = 5.0 - defuseElapsed - 0.85;
    if (availableWalkTime <= 0.25) return false;

    const rawDist = Math.hypot(target.x - bot.x, target.y - bot.y);
    if (rawDist <= 22) return true;

    const clearLine = hasBodyClearance(bot.x, bot.y, target.x, target.y, bot.radius);
    const estPathDist = rawDist * (clearLine ? 1.0 : 1.28);
    const wepMult = bot.getWeapon?.()?.moveSpeedMult || 0.9;
    const silentSpeed = 190 * wepMult * 0.48; // Matches moveBotWithSliding silent-walk speed
    const walkTimeNeeded = estPathDist / Math.max(55, silentSpeed);

    return walkTimeNeeded <= availableWalkTime;
}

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

function snapToWalkablePos(x, y, radius = 18) {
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
/* ==========================================================================
   SPATIAL POSITIONING, OFF-ANGLE & DEFUSE WATCH HELPERS
   ========================================================================== */
   const _wallHugCache = new Map();

   // Snaps a defense/hold coordinate tight against the nearest wall (1.5-2 px clearance) for maximum cover
   function snapToWallHugPos(x, y, radius = TORSO_RADIUS, hugGap = 7.0) {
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
   
       // Coarse radial scan (16 rays, 8px stride) + binary search for exact 1.8px wall clearance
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

function getSpreadAttackWaypoint(bot, targetPt, isFinalApproach) {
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

function getDynamicCTOffAngle(bot, spot) {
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
function resolveRetakeOffSightStage(bot, lane, siteKey, isUtilFlush, dt = 0.016) {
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
            // Skip flank directions already covered by a close CT teammate behind us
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
function getOutwardDefuseWatchAngle(bot) {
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
function getDefenseADStrafeDest(bot, anchorPos, watchAngle, dt, strafeRadius = 28, requireLOS = true, keepHiddenFromPos = null) {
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
        // Keep >= 6px wall margin so A-D endpoints never bounce off getWallRepulsionVector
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
            // 1. Snappy A-D-A-D counter-strafe (hard to hit, zero standstill)
            const depthJitter = (rnd() - 0.5) * fwdRadius * 0.70;
            cand = testStride(depthJitter, dir * effectiveRadius, requireLOS) ||
                testStride(0, dir * effectiveRadius * 0.85, requireLOS) ||
                testStride(0, -dir * effectiveRadius * 0.85, requireLOS);
            st.pauseDur = isExpertPlus ? (0.03 + rnd() * 0.03) : (0.07 + rnd() * 0.06);
            st.maxMoveDur = 0.48;
        } else {
            // 2. Fast diagonal depth-shift arc (breaks fixed-depth crosshair placement)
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
function resolveAnchorADHold(bot, anchorPos, watchAngle, dt, strafeRadius = 24, requireLOS = false, keepHiddenFromPos = null) {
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

// Counts distinct detected enemies (vision, distress, audio) pushing a watched lane vs. friendly defenders covering it
function evaluateGunLinePressure(bot, watchPos) {
    if (!bot || !watchPos) {
        return { enemyCount: 0, allyCount: 1, isOutnumbered: false, isHeavyPush: false, centroid: null };
    }

    const myTeam = bot.team;
    const allies = (myTeam === "CT" ? world.livingCT : world.livingT).filter(m => m && !m.isDead);
    const intelMap = myTeam === "CT" ? world.sharedEnemyIntelCT : world.sharedEnemyIntelT;
    const watchAng = Math.atan2(watchPos.y - bot.y, watchPos.x - bot.x);

    const detected = [];
    const addDetected = (x, y, enemyId = null) => {
        if (!Number.isFinite(x) || !Number.isFinite(y)) return;
        const dWatch = Math.hypot(x - watchPos.x, y - watchPos.y);
        const dBot = Math.hypot(x - bot.x, y - bot.y);
        const cueAng = Math.atan2(y - bot.y, x - bot.x);
        const inLaneCone = Math.abs(normalizeAngle(cueAng - watchAng)) <= 1.15;
        if (dWatch > 660 && !(dBot <= 580 && inLaneCone)) return;

        const alreadyCounted = detected.some(e =>
            (enemyId !== null && e.id !== null && e.id === enemyId) ||
            Math.hypot(e.x - x, e.y - y) < 115
        );
        if (!alreadyCounted) {
            detected.push({ x, y, id: enemyId });
        }
    };

    if (bot.lastSeenEnemyPos && (!bot.lastSeenEnemy || !bot.lastSeenEnemy.isDead) &&
        (world.gameTime - bot.lastSeenEnemyPos.time) < 3.5) {
        addDetected(bot.lastSeenEnemyPos.x, bot.lastSeenEnemyPos.y, bot.lastSeenEnemy?.id ?? null);
    }

    for (const id in (intelMap || {})) {
        const intel = intelMap[id];
        if (!intel || !intel.enemy || intel.enemy.isDead || intel.isSpotCleared) continue;
        if ((world.gameTime - intel.time) > 4.2) continue;
        const ix = intel.x !== undefined ? intel.x : intel.enemy.x;
        const iy = intel.y !== undefined ? intel.y : intel.enemy.y;
        addDetected(ix, iy, intel.enemy.id ?? null);
    }

    for (let i = 0; i < (world.squadHelpSignals || []).length; i++) {
        const sig = world.squadHelpSignals[i];
        if (!sig || sig.team !== myTeam || (world.gameTime - sig.time) > 3.8) continue;
        if (sig.targetEnemy && sig.targetEnemy.isDead) continue;
        const pos = sig.approxPos || sig.enemyPos;
        if (pos) addDetected(pos.x, pos.y, sig.targetEnemy?.id ?? sig.attacker?.id ?? null);
    }

    for (let i = 0; i < allies.length; i++) {
        const mate = allies[i];
        const s = mate.lastHeardSound;
        if (!s || (world.gameTime - s.time) >= 3.0) continue;
        if (s.shooter && (s.shooter.isDead || s.shooter.team === myTeam)) continue;
        if (myTeam === "CT" && isHarmlessCourtyardMidSpam(bot, s.x, s.y, s.type)) continue;
        addDetected(s.x, s.y, s.shooter?.id ?? null);
    }

    if (detected.length === 0) {
        return { enemyCount: 0, allyCount: 1, isOutnumbered: false, isHeavyPush: false, centroid: null };
    }

    let sumX = 0;
    let sumY = 0;
    for (let i = 0; i < detected.length; i++) {
        sumX += detected[i].x;
        sumY += detected[i].y;
    }
    const centroid = { x: sumX / detected.length, y: sumY / detected.length };

    let allyCount = 1;
    for (let i = 0; i < allies.length; i++) {
        const mate = allies[i];
        if (mate === bot) continue;
        const dToBot = Math.hypot(mate.x - bot.x, mate.y - bot.y);
        const dToThreat = Math.hypot(mate.x - centroid.x, mate.y - centroid.y);
        if (dToBot <= 320 || (dToThreat <= 520 && getMapLineOfSight(mate.x, mate.y, centroid.x, centroid.y))) {
            allyCount++;
        }
    }

    return {
        enemyCount: detected.length,
        allyCount,
        isOutnumbered: detected.length >= 2 && detected.length > allyCount,
        isHeavyPush: detected.length >= 3,
        centroid
    };
}

// Finds a deeper wall-covered corner 110-240px back from an overwhelming gun-line to kite & bait enemies into walking
function findKiteBackCoverSpot(bot, threatPos, siteKey) {
    if (!bot || !threatPos) return null;
    const awayAng = Math.atan2(bot.y - threatPos.y, bot.x - threatPos.x);
    const allies = (bot.team === "CT" ? world.livingCT : world.livingT).filter(m => m && m !== bot && !m.isDead);
    const deathZones = world.tacticalIntel?.deathZones?.[bot.team] || [];

    const candidates = [];
    for (let i = 0; i < TACTICAL_CORNERS.length; i++) {
        const c = TACTICAL_CORNERS[i];
        const dBot = Math.hypot(c.x - bot.x, c.y - bot.y);
        if (dBot < 80 || dBot > 250) continue;
        const dThreatNow = Math.hypot(bot.x - threatPos.x, bot.y - threatPos.y);
        const dThreatCand = Math.hypot(c.x - threatPos.x, c.y - threatPos.y);
        if (dThreatCand <= dThreatNow + 55) continue;
        candidates.push(snapToWallHugPos(c.x, c.y, bot.radius, 1.8));
    }

    for (const angOff of [0, 0.45, -0.45, 0.85, -0.85]) {
        for (const dist of [135, 200]) {
            const ang = normalizeAngle(awayAng + angOff);
            const rx = Math.max(80, Math.min(MAP.width - 80, bot.x + Math.cos(ang) * dist));
            const ry = Math.max(80, Math.min(MAP.height - 80, bot.y + Math.sin(ang) * dist));
            candidates.push(snapToWallHugPos(rx, ry, bot.radius, 1.8));
        }
    }

    let bestSpot = null;
    let bestScore = -Infinity;

    for (let i = 0; i < candidates.length; i++) {
        const cand = candidates[i];
        if (checkWallCollision(cand.x, cand.y, bot.radius + 1.5)) continue;
        if (c4State.isPlanted && bot.team === "T" &&
            Math.hypot(cand.x - c4State.plantX, cand.y - c4State.plantY) > 720) {
            continue;
        }
        if (world.firePatches.some(f => f.life > 0.5 && Math.hypot(f.x - cand.x, f.y - cand.y) < f.radius + 45)) {
            continue;
        }
        if (deathZones.some(dz => !dz.cleared && world.gameTime < dz.expiresAt &&
            Math.hypot(dz.x - cand.x, dz.y - cand.y) < 165)) {
            continue;
        }

        const hiddenFromThreat = !getMapLineOfSight(cand.x, cand.y, threatPos.x, threatPos.y);
        const dBot = Math.hypot(cand.x - bot.x, cand.y - bot.y);
        let score = -dBot * 0.25;
        if (hiddenFromThreat) score += 130;
        if (hasWallCoverNearby(cand.x, cand.y, 36)) score += 80;
        if (siteKey === "B" && bot.team === "T" && cand.y >= 1650) score += 55;

        for (let a = 0; a < allies.length; a++) {
            const ally = allies[a];
            const dAlly = Math.hypot(cand.x - ally.x, cand.y - ally.y);
            if (dAlly < 145) score -= (145 - dAlly) * 3.2;
            const allyAnchor = ally.kiteBaitState?.anchor || ally._claimedMoveDest;
            if (allyAnchor) {
                const dClaim = Math.hypot(cand.x - allyAnchor.x, cand.y - allyAnchor.y);
                if (dClaim < 165) score -= 420 + (165 - dClaim) * 2.5;
                const candAng = Math.atan2(cand.y - threatPos.y, cand.x - threatPos.x);
                const allyAng = Math.atan2(allyAnchor.y - threatPos.y, allyAnchor.x - threatPos.x);
                if (Math.abs(normalizeAngle(candAng - allyAng)) >= 0.55) {
                    score += 95;
                }
            }
        }

        if (score > bestScore) {
            bestScore = score;
            bestSpot = cand;
        }
    }

    return bestSpot;
}

// Throws delaying Molotov / Smoke / HE / counter-Flash onto an incoming rush choke while kiting back for rotators
function tryKiteDelayUtility(bot, threatPos) {
    if (!bot || bot.isDead || !threatPos || bot.pendingUtilityThrow || bot.postThrowHoldState) return false;
    if (bot.getEquippedKey?.() === "AWP" || isNearSpawn(bot.x, bot.y)) return false;
    if (!bot.hasMolotov && !bot.hasSmoke && !bot.hasHE && !bot.hasFlash) return false;
    if ((world.gameTime - (bot.lastKiteDelayUtilAt || -99)) < 3.0) return false;
    if ((world.gameTime - (bot.lastUtilityThrowTime || -99)) < 1.65) return false;

    const dist = Math.hypot(threatPos.x - bot.x, threatPos.y - bot.y);
    const exposedPointBlank = dist < 235 &&
        !isInsideSmoke(bot.x, bot.y, 12) &&
        getMapLineOfSight(bot.x, bot.y, threatPos.x, threatPos.y);
    if (exposedPointBlank || dist > 780) return false;

    const chokePt = {
        x: bot.x + (threatPos.x - bot.x) * 0.58,
        y: bot.y + (threatPos.y - bot.y) * 0.58
    };
    const validChoke = !checkWallCollision(chokePt.x, chokePt.y, 14) ? chokePt : threatPos;
    const tryThrow = (wepKey, slotNum, pt, maxErr, claimRad, claimDur) => {
        if (isUtilityTargetClaimed(bot.team, pt.x, pt.y, wepKey, claimRad)) return false;
        const plan = solveBotUtilityThrow(bot, wepKey, pt.x, pt.y, maxErr);
        if (!plan) return false;
        claimUtilityTarget(bot.team, pt.x, pt.y, wepKey, claimDur);
        bot._pendingUtilIntent = "DISENGAGE";
        if (executeBotGrenadeThrow(bot, slotNum, plan.aimX, plan.aimY, plan.isExtended, plan.landingSpot)) {
            bot.lastKiteDelayUtilAt = world.gameTime;
            return true;
        }
        bot._pendingUtilIntent = null;
        return false;
    };

    // Retreat/low-HP kite -> BLOCK_VISION (Smoke/Flash only); choke delay -> ZONE_OUT (Molotov/HE only)
    const wantBlockVision = (bot.health || 100) < 55 || bot.kiteBaitState?.mode === "KITE_BAIT";
    const purpose = wantBlockVision ? "BLOCK_VISION" : "ZONE_OUT";
    const targetPt = wantBlockVision ? validChoke : threatPos;
    if (tryUtilityForPurpose(bot, targetPt, purpose)) {
        bot.lastKiteDelayUtilAt = world.gameTime;
        return true;
    }
    return false;
}

// Unified CT & T gun-line 拉扯 (delay utility + fallback for teammates) & Caller FALL_BACK_WAIT / PINCH_SWING orders
function updateDefensiveLineResponse(bot, watchPos, siteKey, dt) {
    if (!bot || !watchPos || bot.isDefusing || bot.executePhase === "PLANT_LOCK") return null;

    const squadDir = !c4State.isPlanted
        ? (bot.team === "CT" ? getCTCallerDirective(bot) : getTCallerDirective(bot))
        : null;
    if (squadDir?.role === "PINCH_SWING") {
        bot.kiteBaitState = null;
        return null;
    }

    const pressure = evaluateGunLinePressure(bot, watchPos);
    const callerOrderedStall = squadDir?.role === "FALL_BACK_WAIT";
    const activeThreat = pressure.centroid || (callerOrderedStall ? (squadDir.focusPos || squadDir.markedPos || watchPos) : null);

    // Clear stale kite/suppress latch only after a 1.0s minimum commitment so fading audio never bounces the bot
    if (bot.kiteBaitState) {
        const minHoldDone = world.gameTime >= (bot.kiteBaitState.minUntil || 0);
        if (world.gameTime >= bot.kiteBaitState.until ||
            (minHoldDone && !callerOrderedStall && !pressure.isOutnumbered && !pressure.isHeavyPush)) {
            bot.kiteBaitState = null;
        }
    }

    if (!activeThreat || (!callerOrderedStall && !pressure.isOutnumbered && !pressure.isHeavyPush)) {
        return null;
    }

    // Broadcast shared team stall/rush call for BOTH CT and T so nearby teammates collapse for numbers
    if (!c4State.isPlanted) {
        emitSquadIntelAlert(bot, activeThreat, {
            engagementSite: siteKey,
            enemyCount: pressure.enemyCount,
            isStallCall: true,
            isRushCall: pressure.isHeavyPush || pressure.enemyCount >= 2
        });
    }

    const isAWP = bot.getEquippedKey() === "AWP";
    const wep = bot.getWeapon();
    const canGunSuppress = !isAWP && wep &&
        wep.category !== "sniper" && wep.category !== "knife" &&
        wep.category !== "grenade" && wep.category !== "c4" &&
        bot.getCurrentClip() > Math.ceil((wep.clip || 30) * 0.35);

    const seamApex = getCornerPeekPrefireTarget(bot, activeThreat.x, activeThreat.y, 0, 0);
    const suppressTarget = seamApex || activeThreat;
    const suppressDist = Math.hypot(suppressTarget.x - bot.x, suppressTarget.y - bot.y);
    const canSeeSeam = suppressDist >= 70 && suppressDist <= 580 &&
        getMapLineOfSight(bot.x, bot.y, suppressTarget.x, suppressTarget.y) &&
        !isInsideSmoke(bot.x, bot.y, 12);

    if (!bot.kiteBaitState) {
        // Solo/outnumbered CT anchors strongly favor 拉扯 (delay util + fall back) over suicide dry-suppression
        const roleGeneForLine = getBotRoleGenes(bot);
        const rawSuppressChance = (roleGeneForLine && Number.isFinite(roleGeneForLine.suppressVsKite))
            ? roleGeneForLine.suppressVsKite
            : 0.45;
        const isSoloCTStall = callerOrderedStall || (!c4State.isPlanted && pressure.allyCount < 2);
        const suppressChance = isSoloCTStall
            ? Math.min(0.18, rawSuppressChance * 0.30)
            : rawSuppressChance;
        const pickSuppress = !callerOrderedStall && pressure.isHeavyPush && !isSoloCTStall && canGunSuppress && canSeeSeam &&
            getDifficultyConfig().allowPrefire && rnd() < suppressChance;

        if (pickSuppress) {
            bot.kiteBaitState = {
                mode: "SUPPRESS",
                anchor: { x: bot.x, y: bot.y },
                threatPos: activeThreat,
                tapsDone: 0,
                nextTapAt: world.gameTime + 0.08,
                until: world.gameTime + 1.65
            };
        } else {
            const kiteSpot = findKiteBackCoverSpot(bot, activeThreat, siteKey) ||
                snapToWallHugPos(findTacticalCover(bot, activeThreat.x, activeThreat.y).x, findTacticalCover(bot, activeThreat.x, activeThreat.y).y, bot.radius, 1.8);
            bot.areaControlState = null;
            bot.kiteBaitState = {
                mode: "KITE_BAIT",
                anchor: kiteSpot,
                threatPos: activeThreat,
                tapsDone: 0,
                nextTapAt: 0,
                minUntil: world.gameTime + 1.0,
                until: world.gameTime + (isSoloCTStall ? 3.6 : 2.8)
            };
        }
    }

    // While kiting back against a push, bank delay utility onto the choke to stall for rotating teammates
    if (bot.kiteBaitState.mode === "KITE_BAIT" && tryKiteDelayUtility(bot, activeThreat)) {
        const utilAim = Math.atan2(activeThreat.y - bot.y, activeThreat.x - bot.x);
        return {
            dest: { x: bot.x, y: bot.y },
            lookAngle: utilAim,
            hold: true,
            isADPeeking: false,
            isRetreating: false,
            mode: "KITE_UTIL"
        };
    }

    const st = bot.kiteBaitState;
    st.threatPos = activeThreat;

    const aimPt = getCornerPeekPrefireTarget(bot, activeThreat.x, activeThreat.y, 0, 0) || activeThreat;
    const aimAngle = Math.atan2(aimPt.y - bot.y, aimPt.x - bot.x);
    bot.spotPeekPreAimUntil = world.gameTime + 0.45;

    if (st.mode === "SUPPRESS") {
        // Transition smoothly into kite-back once 4 suppressive bursts are fired or ammo gets low
        if (!canGunSuppress || st.tapsDone >= 4 || !getMapLineOfSight(bot.x, bot.y, aimPt.x, aimPt.y)) {
            const kiteSpot = findKiteBackCoverSpot(bot, activeThreat, siteKey);
            if (kiteSpot) {
                bot.areaControlState = null;
                st.mode = "KITE_BAIT";
                st.anchor = kiteSpot;
                st.until = world.gameTime + 2.4;
            } else {
                bot.kiteBaitState = null;
                return null;
            }
        } else {
            const teammates = bot.team === "CT" ? world.livingCT : world.livingT;
            const allyInFireLine = teammates.some(m => {
                if (!m || m === bot || m.isDead) return false;
                const dMate = Math.hypot(m.x - bot.x, m.y - bot.y);
                if (dMate >= Math.hypot(aimPt.x - bot.x, aimPt.y - bot.y)) return false;
                return Math.abs(normalizeAngle(Math.atan2(m.y - bot.y, m.x - bot.x) - aimAngle)) < 0.22;
            });

            if (!allyInFireLine && world.gameTime >= st.nextTapAt &&
                (bot.equipTimer || 0) <= 0 &&
                Math.abs(normalizeAngle(aimAngle - bot.angle)) < 0.16) {
                const clipBefore = bot.getCurrentClip();
                bot.isPrefiringProbe = true;
                performAttack(bot, aimPt.x, aimPt.y, false);
                bot.isPrefiringProbe = false;
                if (bot.getCurrentClip() < clipBefore) {
                    st.tapsDone++;
                    st.nextTapAt = world.gameTime + (0.28 + rnd() * 0.16);
                }
            }

            const strafeDest = getDefenseADStrafeDest(bot, st.anchor, aimAngle, dt, 18, true);
            return {
                dest: strafeDest,
                lookAngle: aimAngle,
                hold: false,
                isADPeeking: true,
                mode: "SUPPRESS"
            };
        }
    }

    // Unified Pre-Plant Cover Counter-Swing: respect Caller FALL_BACK_WAIT until Caller flips to PINCH_SWING or a flash pops
    if (!c4State.isPlanted && st.mode === "KITE_BAIT") {
        const flashSwingNow = getFriendlyFlashWindow(bot, activeThreat.x, activeThreat.y) === "SWING_NOW";
        const myRoster = bot.team === "CT" ? world.livingCT : world.livingT;
        const rotatorArrived = !callerOrderedStall && myRoster.some(m =>
            m && m !== bot && !m.isDead &&
            Math.hypot(m.x - activeThreat.x, m.y - activeThreat.y) <= 390 &&
            Math.hypot(m.x - bot.x, m.y - bot.y) <= 460
        );
        if (flashSwingNow || rotatorArrived) {
            bot.kiteBaitState = null;
            return null;
        }
    }

    // KITE_BAIT: fall back to the deeper covered corner, stay silent with hidden WASD footwork, and bait enemies to walk in
    const distToKite = Math.hypot(st.anchor.x - bot.x, st.anchor.y - bot.y);
    if (distToKite <= 26) {
        if (isAWP) {
            return {
                dest: st.anchor,
                lookAngle: aimAngle,
                hold: true,
                isADPeeking: false,
                mode: "KITE_BAIT"
            };
        }
        const baitWeave = getDefenseADStrafeDest(bot, st.anchor, aimAngle, dt, 15, false, activeThreat);
        return {
            dest: baitWeave,
            lookAngle: aimAngle,
            hold: false,
            isADPeeking: true,
            mode: "KITE_BAIT"
        };
    }

    return {
        dest: st.anchor,
        lookAngle: aimAngle,
        hold: false,
        isADPeeking: false,
        isRetreating: true,
        mode: "KITE_BAIT"
    };
}
// Offsets crosshair away from the adjacent cover wall: wide (18-26px) against rushes, tight (8-12px) for AWP/lurks
function applyDynamicCrosshairHoldOffset(bot, anchorPos, rawWatchAngle) {
    if (!bot || rawWatchAngle === null || rawWatchAngle === undefined) return rawWatchAngle;
    const isAWP = bot.getEquippedKey() === "AWP";
    const roundElapsed = 115 - matchState.roundTimer;

    const recentFootsteps = bot.lastHeardSound &&
        (bot.lastHeardSound.type === "footstep" || bot.lastHeardSound.type === "ripple") &&
        (world.gameTime - bot.lastHeardSound.time < 2.4);
    const expectFastSwing = !isAWP && (recentFootsteps || roundElapsed < 18.0 || isTFastExecuteActive());

    const pxOffset = isAWP ? 9 : (expectFastSwing ? 22 : 12);
    const watchDist = 220;

    // Detect which side of the watch ray has the nearby cover wall, and offset into the open lane
    const leftAng = rawWatchAngle - Math.PI / 2;
    const rightAng = rawWatchAngle + Math.PI / 2;
    const wallLeft = checkWallCollision(anchorPos.x + Math.cos(leftAng) * 34, anchorPos.y + Math.sin(leftAng) * 34, 10);
    const wallRight = checkWallCollision(anchorPos.x + Math.cos(rightAng) * 34, anchorPos.y + Math.sin(rightAng) * 34, 10);

    if (wallLeft === wallRight) return rawWatchAngle;
    const openDir = wallLeft ? 1 : -1;
    const angularShift = Math.atan2(pxOffset, watchDist) * openDir;
    return normalizeAngle(rawWatchAngle + angularShift);
}

const CT_EXTENDED_INFO_ROUTES = {
    B: [
        // 1. Safe inside-site check of Top Maze east exit (never crosses out into Tunnels)
        {
            name: "B_TOP_MAZE_EXIT_CHECK",
            waypoints: [
                { x: 2130, y: 1514 },
                { x: 2050, y: 1561 }
            ]
        },
        // 2. Safe inside-site check of Mid Maze east exit
        {
            name: "B_MID_MAZE_EXIT_CHECK",
            waypoints: [
                { x: 2114, y: 1645 },
                { x: 2050, y: 1712 }
            ]
        },
        // 3. Safe inside-site check of Widened B Doors
        {
            name: "B_DOORS_INSIDE_CHECK",
            waypoints: [
                { x: 2225, y: 1435 },
                { x: 2280, y: 1465 }
            ]
        }
    ],
    MID: [
        // Push through Mid Doors into Mid Courtyard & T West Courtyard (A Short flank)
        {
            name: "MID_DOORS_COURTYARD_PUSH",
            waypoints: [
                { x: 1435, y: 1080 },
                { x: 1290, y: 1080 },
                { x: 1120, y: 1080 },
                { x: 870, y: 880 },
                { x: 1350, y: 545 }
            ]
        },
        // Push through Mid Doors into Mid Courtyard & Upper Tunnel flank
        {
            name: "MID_DOORS_TUNNEL_FLANK",
            waypoints: [
                { x: 1435, y: 1080 },
                { x: 1290, y: 1080 },
                { x: 1120, y: 1080 },
                { x: 870, y: 1120 },
                { x: 870, y: 1480 }
            ]
        }
    ]
};

function updateCTActiveInfoCheck(bot, siteKey, roundElapsed, dt, callerAuthorized = false) {
    if (!bot || bot.team !== "CT" || (siteKey !== "B" && siteKey !== "MID")) return null;
    if (c4State.isPlanted || c4State.isDropped || bot.isAggroPushing || bot.isRoamingPatrol) {
        bot.isCTInfoPushing = false;
        bot.ctInfoPushRoute = null;
        return null;
    }

    // Global intel/sound check: abort immediately if any enemy is seen or heard anywhere on the map
    const hasLocalAudio = bot.lastHeardSound && (world.gameTime - bot.lastHeardSound.time < 4.5);
    const hasGlobalCTIntel = Object.values(world.sharedEnemyIntelCT || {}).some(i =>
        i && i.enemy && !i.enemy.isDead && !i.isSpotCleared && (world.gameTime - i.time < 5.0)
    );
    const hasGlobalDistress = world.squadHelpSignals.some(s =>
        s.team === "CT" && (world.gameTime - s.time < 5.0) && (!s.targetEnemy || !s.targetEnemy.isDead)
    );
    const midUnderSuppression = siteKey === "MID" && (
        Boolean(bot.longRangeAvoidThreat && world.gameTime < bot.longRangeAvoidThreat.until) ||
        isInsideSmoke(1425, 1080, 28) ||
        isInsideSmoke(1290, 1080, 28)
    );
    const hasAnyInfo = Boolean(hasLocalAudio || hasGlobalCTIntel || hasGlobalDistress || bot.targetEnemy || midUnderSuppression);

    if (hasAnyInfo) {
        bot.ctNoInfoTimer = 0;
        if (bot.isCTInfoPushing) {
            bot.isCTInfoPushing = false;
            bot.ctInfoPushRoute = null;
            bot.ctCornerCheckTimer = 0;
            bot.ctInfoPushCooldown = world.gameTime + 12.0;
        }
        return null;
    }

    bot.ctNoInfoTimer = (bot.ctNoInfoTimer || 0) + dt;

    // Global 1-pusher cap: only 1 CT across the entire team probes deep at a time
    const anotherCTAlreadyPushing = world.livingCT.some(m =>
        m && m !== bot && !m.isDead && m.isCTInfoPushing
    );

    const ctCallPosture = getActiveCTCall()?.posture || 'PASSIVE_HOLD';
    const infoPushBaseWait = ctCallPosture === 'INFO_PUSH'
        ? 6.2
        : (ctCallPosture === 'PASSIVE_HOLD' ? 15.5 : 11.5);

        if (!bot.isCTInfoPushing &&
            !anotherCTAlreadyPushing &&
            world.livingCT.length >= 2 &&
            bot.getEquippedKey() !== "AWP" &&
            world.gameTime >= (bot.ctInfoPushCooldown || 0) &&
            (callerAuthorized || bot.ctNoInfoTimer >= (infoPushBaseWait + (bot.id % 3) * 1.5))) {
        recordEnemyMacroObservation('T', 'INFO_PUSH', siteKey);
        const routeTemplates = CT_EXTENDED_INFO_ROUTES[siteKey] || [];
        const allowGardenWrap = roundElapsed >= 24.0 && world.livingCT.length >= 3;

        const eligibleRoutes = routeTemplates.filter(tpl => {
            if (tpl.requiresLateQuietMap && !allowGardenWrap) return false;
            const pts = tpl.waypoints;
            const endPt = pts[pts.length - 1];
            const hasFire = pts.some(pt =>
                world.firePatches.some(f => f.life > 0.5 && Math.hypot(pt.x - f.x, pt.y - f.y) < f.radius + 32)
            );
            return !hasFire && !isSectorRecentlyCleared("CT", endPt.x, endPt.y, 160);
        });

        const pool = eligibleRoutes.length > 0
            ? eligibleRoutes
            : routeTemplates.filter(tpl => !tpl.requiresLateQuietMap);

        if (pool.length > 0) {
            const chosen = pool[Math.floor(rnd() * pool.length)];
            bot.isCTInfoPushing = true;
            bot.ctInfoPushRoute = chosen.waypoints;
            bot.ctInfoPushIndex = 0;
            bot.ctInfoPushStartTime = world.gameTime;
            bot.ctCornerCheckTimer = 0;
            bot.ctCheckedCorners = {};
            bot.areaControlState = null;
        }
    }

    if (!bot.isCTInfoPushing || !bot.ctInfoPushRoute) return null;

    const maxDuration = bot.ctInfoPushRoute.length >= 7 ? 15.0 : 12.0;
    const timedOut = (world.gameTime - (bot.ctInfoPushStartTime || 0)) >= maxDuration;
    const curWp = bot.ctInfoPushRoute[bot.ctInfoPushIndex];
    const wpInFire = curWp && world.firePatches.some(f =>
        f.life > 0.5 && Math.hypot(curWp.x - f.x, curWp.y - f.y) < f.radius + 32
    );

    if (curWp && (Math.hypot(curWp.x - bot.x, curWp.y - bot.y) <= 46 || wpInFire)) {
        bot.ctInfoPushIndex++;
        bot.ctCornerCheckTimer = 0;
    }

    if (timedOut || bot.ctInfoPushIndex >= bot.ctInfoPushRoute.length) {
        bot.isCTInfoPushing = false;
        bot.ctInfoPushRoute = null;
        bot.ctCornerCheckTimer = 0;
        bot.ctInfoPushCooldown = world.gameTime + 18.0;
        bot.ctNoInfoTimer = 0;
        return null;
    }

    const targetWp = bot.ctInfoPushRoute[bot.ctInfoPushIndex];
    const nextWp = bot.ctInfoPushRoute[Math.min(bot.ctInfoPushRoute.length - 1, bot.ctInfoPushIndex + 1)] || targetWp;
    const dest = snapToWalkablePos(targetWp.x, targetWp.y, bot.radius + 4);
    const moveAngle = Math.atan2(dest.y - bot.y, dest.x - bot.x);

    // Methodical corner pre-aiming & brief 0.24s slice at unchecked TACTICAL_CORNERS junctions
    let upcomingCorner = null;
    let bestCornerDist = 235;
    for (let i = 0; i < TACTICAL_CORNERS.length; i++) {
        const c = TACTICAL_CORNERS[i];
        const key = `${Math.round(c.x)}_${Math.round(c.y)}`;
        if (bot.ctCheckedCorners?.[key]) continue;

        const d = Math.hypot(c.x - bot.x, c.y - bot.y);
        if (d < 55 || d > bestCornerDist) continue;
        const angToCorner = Math.atan2(c.y - bot.y, c.x - bot.x);
        if (Math.abs(normalizeAngle(angToCorner - moveAngle)) > 0.85) continue;
        if (!getMapLineOfSight(bot.x, bot.y, c.x, c.y)) continue;

        bestCornerDist = d;
        upcomingCorner = { ...c, key };
    }

    let lookAngle = getForwardCornerPreAimAngle(bot, dest.x, dest.y) ??
        Math.atan2(nextWp.y - bot.y, nextWp.x - bot.x);
    let holdToSliceCorner = false;

    if (upcomingCorner) {
        const edgeAng = Math.atan2(upcomingCorner.y - bot.y, upcomingCorner.x - bot.x);const laneDir = (upcomingCorner.hotAngle !== undefined && Math.abs(normalizeAngle(upcomingCorner.hotAngle - moveAngle)) < 1.95)
        
            ? upcomingCorner.hotAngle
            : moveAngle;
        const perpSign = normalizeAngle(laneDir - edgeAng) >= 0 ? 1 : -1;
        const tangentAng = edgeAng + perpSign * (Math.PI / 2);
        const seamX = upcomingCorner.x + Math.cos(tangentAng) * 24 + Math.cos(laneDir) * 95;
        const seamY = upcomingCorner.y + Math.sin(tangentAng) * 24 + Math.sin(laneDir) * 95;
        lookAngle = Math.atan2(seamY - bot.y, seamX - bot.x);

        // Pause briefly (0.24s) just before stepping past the corner edge to clear the angle cleanly
        if (bestCornerDist <= 125) {
            bot.ctCornerCheckTimer = (bot.ctCornerCheckTimer || 0) + dt;
            if (bot.ctCornerCheckTimer < 0.24) {
                holdToSliceCorner = true;
            } else {
                bot.ctCheckedCorners[upcomingCorner.key] = true;
                markSightlineSectorCleared("CT", upcomingCorner.x, upcomingCorner.y, laneDir);
                bot.ctCornerCheckTimer = 0;
            }
        }
    }

    return {
        dest,
        lookAngle,
        hold: holdToSliceCorner
    };
}

// Returns the effective hold anchor of a teammate across all hold systems (area control, AWP overwatch, Mid spot, off-angle, or body)
function getAllyHoldAnchor(ally) {
    if (!ally || ally.isDead) return null;
    if (!ally.isBot) return { x: ally.x, y: ally.y, id: null, laneGroup: null };
    if (ally.tacticalOrder && world.gameTime < ally.tacticalOrder.expiresAt &&
        ally.tacticalOrder.role === "AWP_OVERWATCH" && ally.tacticalOrder.targetPos) {
        return { x: ally.tacticalOrder.targetPos.x, y: ally.tacticalOrder.targetPos.y, id: "AWP_OW", laneGroup: null };
    }
    if (ally.areaControlState?.pocket) {
        const p = ally.areaControlState.pocket;
        return { x: p.x, y: p.y, id: p.id, laneGroup: p.laneGroup || null };
    }
    if (ally.assignedMidSpot && ally.assignedCTStrat?.site === "MID") {
        return { x: ally.assignedMidSpot.x, y: ally.assignedMidSpot.y, id: ally.assignedMidSpot.id, laneGroup: "MID" };
    }
    if (ally.kiteBaitState?.anchor && world.gameTime < ally.kiteBaitState.until) {
        return { x: ally.kiteBaitState.anchor.x, y: ally.kiteBaitState.anchor.y, id: "KITE_BAIT", laneGroup: null };
    }
    if (ally.tSiteGuardSlot && world.gameTime < ally.tSiteGuardSlot.expiresAt && !c4State.isPlanted) {
        return { x: ally.tSiteGuardSlot.x, y: ally.tSiteGuardSlot.y, id: ally.tSiteGuardSlot.laneGroup, laneGroup: ally.tSiteGuardSlot.laneGroup };
    }
    if (ally.c4GuardSpot && c4State.isDropped) {
        return { x: ally.c4GuardSpot.x, y: ally.c4GuardSpot.y, id: "C4_GUARD", laneGroup: null };
    }
    if (ally.dynamicDefensePos) {
        return { x: ally.dynamicDefensePos.x, y: ally.dynamicDefensePos.y, id: ally.dynamicDefensePos.spotId, laneGroup: null };
    }
    if (ally._claimedMoveDest) {
        return { x: ally._claimedMoveDest.x, y: ally._claimedMoveDest.y, id: null, laneGroup: null };
    }
    return { x: ally.x, y: ally.y, id: null, laneGroup: null };
}

// Actively seeks a nearby wall/corner providing directional cover from the watched lane, with a crisp step-out peek lip
function getDynamicPostPlantOffAngle(bot, basePocket, allies, isForwardLurker) {
    if (!bot || !basePocket || !c4State.isPlanted) return basePocket;

    if (!world.tRecentPostPlantSpots) world.tRecentPostPlantSpots = [];
    world.tRecentPostPlantSpots = world.tRecentPostPlantSpots.filter(s => world.gameTime < s.expiresAt);

    const deathZones = world.tacticalIntel?.deathZones?.T || [];
    const baseWatchAng = Math.atan2(basePocket.watchY - basePocket.y, basePocket.watchX - basePocket.x);
    const maxBombDist = isForwardLurker ? 720 : 480;

    // Candidate pool: nearby tactical corners + wall-hugged directional cover points around the pocket
    const rawCandidates = [{ x: basePocket.x, y: basePocket.y, isBase: true }];

    for (let c = 0; c < TACTICAL_CORNERS.length; c++) {
        const tc = TACTICAL_CORNERS[c];
        if (Math.hypot(tc.x - basePocket.x, tc.y - basePocket.y) <= 175) {
            const hugged = snapToWallHugPos(tc.x, tc.y, bot.radius, 1.8);
            rawCandidates.push({ x: hugged.x, y: hugged.y, isCorner: true });
        }
    }

    const coverAnchor = findTacticalCover(bot, basePocket.watchX, basePocket.watchY);
    if (coverAnchor && Math.hypot(coverAnchor.x - basePocket.x, coverAnchor.y - basePocket.y) <= 190) {
        const huggedCover = snapToWallHugPos(coverAnchor.x, coverAnchor.y, bot.radius, 1.8);
        rawCandidates.push({ x: huggedCover.x, y: huggedCover.y, isCorner: true });
    }

    for (let i = 0; i < 12; i++) {
        const ang = rnd() * Math.PI * 2;
        const rad = 32 + rnd() * 105;
        const rx = Math.max(80, Math.min(MAP.width - 80, basePocket.x + Math.cos(ang) * rad));
        const ry = Math.max(80, Math.min(MAP.height - 80, basePocket.y + Math.sin(ang) * rad));
        const hugged = snapToWallHugPos(rx, ry, bot.radius, 1.8);
        rawCandidates.push({ x: hugged.x, y: hugged.y, isCorner: false });
    }

    let bestResult = null;
    let bestScore = -Infinity;

    for (let i = 0; i < rawCandidates.length; i++) {
        const candPos = rawCandidates[i];
        if (checkWallCollision(candPos.x, candPos.y, bot.radius + 1.5)) continue;

        const dBomb = Math.hypot(candPos.x - c4State.plantX, candPos.y - c4State.plantY);
        if (dBomb > maxBombDist) continue;

        if (world.firePatches.some(f => f.life > 0.5 && Math.hypot(f.x - candPos.x, f.y - candPos.y) < f.radius + 50)) {
            continue;
        }
        if (deathZones.some(dz => !dz.cleared && world.gameTime < dz.expiresAt &&
            Math.hypot(dz.x - candPos.x, dz.y - candPos.y) < 165)) {
            continue;
        }

        // True directional cover: blocks LOS from the watched threat direction while allowing a tight step-out peek
        const blockedFromThreat = !getMapLineOfSight(candPos.x, candPos.y, basePocket.watchX, basePocket.watchY);
        const perpA = baseWatchAng + Math.PI / 2;
        const perpB = baseWatchAng - Math.PI / 2;
        const peekCandidates = [
            { x: candPos.x + Math.cos(perpA) * 38, y: candPos.y + Math.sin(perpA) * 38 },
            { x: candPos.x + Math.cos(perpB) * 38, y: candPos.y + Math.sin(perpB) * 38 },
            { x: candPos.x + Math.cos(perpA) * 60, y: candPos.y + Math.sin(perpA) * 60 },
            { x: candPos.x + Math.cos(perpB) * 60, y: candPos.y + Math.sin(perpB) * 60 },
            { x: basePocket.peekX, y: basePocket.peekY },
            { x: candPos.x, y: candPos.y }
        ];

        let validPeek = null;
        for (let pIdx = 0; pIdx < peekCandidates.length; pIdx++) {
            const pk = snapToWalkablePos(peekCandidates[pIdx].x, peekCandidates[pIdx].y, bot.radius + 3);
            if (checkWallCollision(pk.x, pk.y, bot.radius + 3)) continue;
            const stepLen = Math.hypot(pk.x - candPos.x, pk.y - candPos.y);
            if (stepLen > 78) continue;
            if (stepLen > 12 && !hasBodyClearance(candPos.x, candPos.y, pk.x, pk.y, bot.radius + 1.5)) continue;
            if (!getMapLineOfSight(pk.x, pk.y, basePocket.watchX, basePocket.watchY)) continue;
            validPeek = pk;
            break;
        }
        if (!validPeek) continue;

        let score = (candPos.isBase ? -35 : 20) + (candPos.isCorner ? 40 : 0) + (rnd() - 0.5) * 24;
        if (blockedFromThreat) score += 125; // Strongly favor true directional corner cover over standing exposed
        if (hasWallCoverNearby(candPos.x, candPos.y, 34)) score += 75;

        // Avoid repeating exact pixels held recently
        for (let r = 0; r < world.tRecentPostPlantSpots.length; r++) {
            const dHist = Math.hypot(candPos.x - world.tRecentPostPlantSpots[r].x, candPos.y - world.tRecentPostPlantSpots[r].y);
            if (dHist < 95) score -= (95 - dHist) * 1.4;
        }

        // Keep clear spacing from teammates
        for (let a = 0; a < allies.length; a++) {
            const allyAnchor = getAllyHoldAnchor(allies[a]);
            if (!allyAnchor) continue;
            const dAlly = Math.hypot(candPos.x - allyAnchor.x, candPos.y - allyAnchor.y);
            if (dAlly < 145) score -= (145 - dAlly) * 3.2;
        }

        if (score > bestScore) {
            bestScore = score;
            bestResult = {
                ...basePocket,
                x: candPos.x,
                y: candPos.y,
                peekX: validPeek.x,
                peekY: validPeek.y
            };
        }
    }

    const chosen = bestResult || basePocket;
    world.tRecentPostPlantSpots.push({ x: chosen.x, y: chosen.y, expiresAt: world.gameTime + 95.0 });
    if (world.tRecentPostPlantSpots.length > 14) {
        world.tRecentPostPlantSpots.shift();
    }
    return chosen;
}

function updateAreaControlZone(bot, zoneKey, dt, zoneTable = AREA_CONTROL_ZONES) {
    const zone = zoneTable[zoneKey] || zoneTable.A || AREA_CONTROL_ZONES.A;
    if (!zone || !zone.pockets || zone.pockets.length === 0) return null;

    const teamName = bot.team || "CT";
    const isPostPlantPassive = zoneTable === T_POST_PLANT_ZONES;
    const isPassiveHoldMode = isPostPlantPassive || (teamName === "CT" && !c4State.isPlanted);
    const allies = (teamName === "CT" ? world.livingCT : world.livingT).filter(m => m && m !== bot && !m.isDead);
    const hotzones = world.tacticalIntel?.killerHotzones?.[teamName] || [];
    const deathZones = world.tacticalIntel?.deathZones?.[teamName] || [];

    // Include balanced cross-angle pivot pockets across North, Mid, Bottom & Connector Maze exits (and A Long <-> A Short)
    const extraPostPlantPockets = (isPostPlantPassive && zoneKey === "B")
        ? [
            { id: "B_POST_NORTH_EXIT", x: 2040, y: 1561, peekX: 2085, peekY: 1555, watchX: 2280, watchY: 1465, laneGroup: "MAZE_NORTH_EXIT", weight: 30 },
            { id: "B_POST_MID_EXIT", x: 2050, y: 1712, peekX: 2095, peekY: 1712, watchX: 2215, watchY: 1595, laneGroup: "MAZE_MID_EXIT", weight: 32 },
            { id: "B_POST_BOT_EXIT", x: 2050, y: 1877, peekX: 2095, peekY: 1877, watchX: 2215, watchY: 1760, laneGroup: "MAZE_BOT_EXIT", weight: 32 },
            { id: "B_POST_LOWER_CROSS", x: 2185, y: 1840, peekX: 2145, peekY: 1865, watchX: 2050, watchY: 1877, laneGroup: "MAZE_BOT_EXIT", weight: 30 },
            { id: "B_POST_UPPER_NORTH_CROSS", x: 2185, y: 1530, peekX: 2145, peekY: 1555, watchX: 2040, watchY: 1561, laneGroup: "MAZE_NORTH_EXIT", weight: 28 },
            { id: "B_POST_TOP_MAZE_BEND", x: 1915, y: 1561, peekX: 1875, peekY: 1545, watchX: 1665, watchY: 1525, laneGroup: "MAZE_TOP_DEEP", weight: 26 },
            { id: "B_POST_MID_MAZE_LURK", x: 1880, y: 1712, peekX: 1840, peekY: 1712, watchX: 1635, watchY: 1695, laneGroup: "MAZE_MID_DEEP", weight: 28 },
            { id: "B_POST_BOT_MAZE_LURK", x: 1880, y: 1866, peekX: 1840, peekY: 1866, watchX: 1635, watchY: 1860, laneGroup: "MAZE_BOT_DEEP", weight: 28 },
            { id: "B_POST_BOT_ALCOVE", x: 1900, y: 1930, peekX: 1900, peekY: 1866, watchX: 2050, watchY: 1866, laneGroup: "MAZE_BOT_DEEP", weight: 28 },
            { id: "B_POST_CONNECTOR_LURK", x: 1733, y: 1455, peekX: 1733, peekY: 1405, watchX: 1600, watchY: 1310, laneGroup: "MID_CONNECTOR", weight: 26 },
            { id: "B_POST_DOORS_EAST_FWD", x: 2464, y: 1490, peekX: 2405, peekY: 1475, watchX: 2265, watchY: 1310, laneGroup: "B_DOORS_EAST", weight: 28 },
            { id: "B_POST_DOORS_WEST_FWD", x: 2165, y: 1485, peekX: 2225, peekY: 1485, watchX: 2350, watchY: 1310, laneGroup: "B_DOORS_WEST", weight: 28 }
        ]
        : ((isPostPlantPassive && zoneKey === "A")
            ? [
                { id: "A_POST_LONG_RAMP", x: 1860, y: 180, peekX: 1825, peekY: 180, watchX: 1520, watchY: 180, laneGroup: "A_LONG", weight: 30 },
                { id: "A_POST_SHORT_CUBBY", x: 2038, y: 505, peekX: 2038, peekY: 455, watchX: 1715, watchY: 542, laneGroup: "A_SHORT", weight: 30 },
                { id: "A_POST_CATWALK_MOUTH", x: 1765, y: 542, peekX: 1715, peekY: 542, watchX: 1560, watchY: 760, laneGroup: "A_SHORT", weight: 26 },
                { id: "A_POST_RAMP_CROSS", x: 2220, y: 340, peekX: 2220, peekY: 390, watchX: 2225, watchY: 660, laneGroup: "A_CT_RAMP", weight: 28 }
            ]
            : []);
    const zoneRefPt = c4State.isPlanted
        ? { x: c4State.plantX, y: c4State.plantY }
        : (zone.pockets[0] || { x: bot.x, y: bot.y });
    const discoveredLimit = (teamName === "CT" && c4State.isPlanted) ? 3 : 2;
    const discoveredPockets = getDiscoveredZonePockets(bot, zoneRefPt.x, zoneRefPt.y, 520, discoveredLimit);
    const candidatePockets = [...zone.pockets, ...extraPostPlantPockets, ...discoveredPockets];
    const postPlantEvoCfg = isPostPlantPassive ? getEffectivePostPlantConfig() : null;

    // Rank post-plant Ts: AWPers & Rank-0 anchor close to C4; Rank 1-2 can take forward/cross-angle pivot spots (<= 720px)
    const squadPostPlantRank = (isPostPlantPassive && c4State.isPlanted)
        ? [bot, ...allies]
            .sort((a, b) => {
                const aAWP = a.getEquippedKey?.() === "AWP" ? -400 : 0;
                const bAWP = b.getEquippedKey?.() === "AWP" ? -400 : 0;
                return (Math.hypot(a.x - c4State.plantX, a.y - c4State.plantY) + aAWP) -
                    (Math.hypot(b.x - c4State.plantX, b.y - c4State.plantY) + bAWP);
            })
            .indexOf(bot)
        : 0;
    const isForwardMazeLurker = isPostPlantPassive && (zoneKey === "B" || zoneKey === "A") &&
        bot.getEquippedKey() !== "AWP" &&
        allies.length >= 1 &&
        squadPostPlantRank >= 1 && squadPostPlantRank <= 2;

    const teammateAWPOnBDoors = isPostPlantPassive && allies.some(m =>
        (m.getEquippedKey?.() === "AWP" || m.tacticalOrder?.role === "AWP_OVERWATCH") &&
        m.y < 1620 && m.x > 2120
    );

    const pickBestPocket = (excludeId = null) => {
        let best = null;
        let bestScore = -Infinity;

        for (let i = 0; i < candidatePockets.length; i++) {
            const p = candidatePockets[i];
            const snapped = isPostPlantPassive
                ? snapToWalkablePos(p.x, p.y, bot.radius + 6)
                : snapToWallHugPos(p.x, p.y, bot.radius, 1.8);
            if (checkWallCollision(snapped.x, snapped.y, bot.radius)) continue;

            let score = (p.id === excludeId) ? -65 : (p.weight || 20);
            score += (rnd() - 0.5) * 38;
            const pWatchAng = Math.atan2(p.watchY - snapped.y, p.watchX - snapped.x);

            // Prevent Maze pivots from always defaulting to the nearest North Exit; reward rotating to a fresh Maze exit lane
            const prevLaneGroup = bot.areaControlState?.pocket?.laneGroup;
            if (isPostPlantPassive && zoneKey === "B" && prevLaneGroup && p.laneGroup && p.laneGroup !== prevLaneGroup) {
                score += 48;
            }

            // Site B post-plant: anchor Mid & Bottom Maze + south Site B for B Doors crossfire,
            // while unlocking an opportunistic North B Maze -> B Doors triple flank when Mid/Bot are covered and rear is clear
            if (isPostPlantPassive && zoneKey === "B") {
                const isMidOrBotSafe = p.laneGroup === "MAZE_MID_EXIT" ||
                    p.laneGroup === "MAZE_BOT_EXIT" ||
                    p.laneGroup === "MAZE_MID_DEEP" ||
                    p.laneGroup === "MAZE_BOT_DEEP" ||
                    (snapped.y >= 1665 && snapped.x <= 2495);

                const midOrBotAllies = allies.filter(a => {
                    const anc = getAllyHoldAnchor(a);
                    return anc && anc.y >= 1650 && anc.x >= 1750;
                }).length;

                const bDoorsPressure = Object.values(world.sharedEnemyIntelT || {}).some(intel =>
                    intel && intel.enemy && !intel.enemy.isDead && !intel.isSpotCleared &&
                    (world.gameTime - intel.time < 4.5) && intel.x >= 2150 && intel.y <= 1560
                ) || (bot.lastHeardSound && (world.gameTime - bot.lastHeardSound.time < 4.0) &&
                    bot.lastHeardSound.x >= 2150 && bot.lastHeardSound.y <= 1560);

                const topMazeRearDanger = Object.values(world.sharedEnemyIntelT || {}).some(intel =>
                    intel && intel.enemy && !intel.enemy.isDead && !intel.isSpotCleared &&
                    (world.gameTime - intel.time < 4.5) && intel.x >= 1350 && intel.x <= 2020 && intel.y >= 1150 && intel.y <= 1620
                ) || (bot.lastHeardSound && (world.gameTime - bot.lastHeardSound.time < 4.0) &&
                    bot.lastHeardSound.x >= 1350 && bot.lastHeardSound.x <= 2020 && bot.lastHeardSound.y >= 1150 && bot.lastHeardSound.y <= 1620);

                const allowNorthTripleFlank = !topMazeRearDanger &&
                    ((midOrBotAllies >= 1 && (bDoorsPressure || allies.length >= 2)) || midOrBotAllies >= 2);

                if (isMidOrBotSafe) {
                    score += 75;
                } else if (p.id === "B_POST_NORTH_EXIT" || p.id === "B_POST_UPPER_NORTH_CROSS") {
                    if (allowNorthTripleFlank) score += 95;
                    else if (topMazeRearDanger) score -= 140;
                } else if (p.laneGroup === "B_DOORS_EAST" || p.laneGroup === "B_DOORS_WEST" || p.laneGroup === "MID_CONNECTOR") {
                    if (midOrBotAllies === 0) score -= 95;
                    else score -= 35;
                }
            }

            // If a teammate AWPer is holding B Doors, riflers prioritize Maze & crossfire angles instead of stacking near the AWPer
            if (teammateAWPOnBDoors && p.watchY < 1470 && p.x > 2140) {
                score -= 220;
            }

            // Boost a pocket if fresh footsteps, gunfire, or spam align with the lane this pocket watches
            if (bot.lastHeardSound && (world.gameTime - bot.lastHeardSound.time < 4.0)) {
                const dCueToWatch = Math.hypot(bot.lastHeardSound.x - p.watchX, bot.lastHeardSound.y - p.watchY);
                if (dCueToWatch < 680) {
                    score += (680 - dCueToWatch) * 0.16;
                }
                const cueFromPocketAng = Math.atan2(bot.lastHeardSound.y - snapped.y, bot.lastHeardSound.x - snapped.x);
                const watchAlign = Math.abs(normalizeAngle(cueFromPocketAng - pWatchAng));
                if (watchAlign < 0.42) {
                    score += 65;
                }
            }

            // Boost post-plant pockets that overlook marked frequent CT retake routes/spots (bounded so anti-stacking still spreads Ts)
            if (isPostPlantPassive && c4State.isPlanted && world.tPostPlantRetakeMemory) {
                const siteRoutes = world.tPostPlantRetakeMemory.routes?.[zoneKey] || {};
                const peekX = p.peekX ?? snapped.x;
                const peekY = p.peekY ?? snapped.y;
                let bestRetakeBonus = 0;

                for (const rId in siteRoutes) {
                    const rt = siteRoutes[rId];
                    if (rt.heat < 0.75) continue;
                    const rtPt = (rt.lastPos && rt.lastRound === matchState.roundNumber) ? rt.lastPos : rt.choke;
                    const dWatchToRoute = Math.hypot(p.watchX - rtPt.x, p.watchY - rtPt.y);
                    const toRouteAng = Math.atan2(rtPt.y - snapped.y, rtPt.x - snapped.x);
                    const alignedToRoute = Math.abs(normalizeAngle(toRouteAng - pWatchAng)) < 0.50;
                    const peekSeesRoute = getMapLineOfSight(peekX, peekY, rtPt.x, rtPt.y);

                    if (peekSeesRoute || dWatchToRoute < 290 || alignedToRoute) {
                        let bonus = Math.min(115, rt.heat * 34);
                        if (peekSeesRoute && !getMapLineOfSight(snapped.x, snapped.y, rtPt.x, rtPt.y)) {
                            bonus += 35; // Extra reward for holding hidden cover with a clean step-out peek onto the hot retake lane
                        }
                        if (bonus > bestRetakeBonus) bestRetakeBonus = bonus;
                    }
                }
                score += bestRetakeBonus;
            }

            for (let a = 0; a < allies.length; a++) {
                const ally = allies[a];
                const allyAnchor = getAllyHoldAnchor(ally);
                const sameRoomBody = getMapLineOfSight(snapped.x, snapped.y, ally.x, ally.y);
                const dBody = Math.hypot(snapped.x - ally.x, snapped.y - ally.y);
                if (dBody < 155 && sameRoomBody) {
                    score -= 420 + (155 - dBody) * 3.5;
                } else if (dBody < 115) {
                    score -= (115 - dBody) * 2.8;
                }

                if (allyAnchor) {
                    const dAnchor = Math.hypot(snapped.x - allyAnchor.x, snapped.y - allyAnchor.y);
                    const sameRoomAnchor = getMapLineOfSight(snapped.x, snapped.y, allyAnchor.x, allyAnchor.y);
                    if (p.id === allyAnchor.id || (dAnchor < 175 && sameRoomAnchor) || dAnchor < 115) {
                        score -= 700;
                    }
                }

                if (ally.areaControlState?.pocket) {
                    const allyPocket = ally.areaControlState.pocket;
                    const distinctLaneGroups = p.laneGroup && allyPocket.laneGroup && p.laneGroup !== allyPocket.laneGroup;
                    if (distinctLaneGroups) {
                        score += 55;
                    } else if (p.laneGroup && allyPocket.laneGroup && p.laneGroup === allyPocket.laneGroup) {
                        score -= 320;
                    } else {
                        const allyWatchAng = Math.atan2(allyPocket.watchY - allyPocket.y, allyPocket.watchX - allyPocket.x);
                        if (Math.abs(normalizeAngle(pWatchAng - allyWatchAng)) < 0.58) {
                            score -= 210;
                        }
                    }
                }
            }

            for (let h = 0; h < hotzones.length; h++) {
                const dHot = Math.hypot(snapped.x - hotzones[h].x, snapped.y - hotzones[h].y);
                if (dHot < 130) score -= (130 - dHot) * 1.8;
            }
            const savedZoneDangers = getPersistentDangerSpotsForBot(bot, isPostPlantPassive ? "POST_PLANT" : "PRE_PLANT", 560);
            for (let sdIdx = 0; sdIdx < savedZoneDangers.length; sdIdx++) {
                const sd = savedZoneDangers[sdIdx];
                if (isSectorRecentlyCleared(teamName, sd.x, sd.y, 135)) continue;
                const dSaved = Math.hypot(snapped.x - sd.x, snapped.y - sd.y);
                if (dSaved < 130) score -= (130 - dSaved) * 1.25;
            }
            // Never rotate into a pocket where a teammate just died
            for (let dz = 0; dz < deathZones.length; dz++) {
                if (!deathZones[dz].cleared && world.gameTime < deathZones[dz].expiresAt) {
                    const dDeath = Math.hypot(snapped.x - deathZones[dz].x, snapped.y - deathZones[dz].y);
                    if (dDeath < 200) score -= (200 - dDeath) * 2.2;
                }
            }
            // Post-plant Ts can defend up to 720px out in the Maze while keeping the Site Anchor near the bomb
            if (isPostPlantPassive && c4State.isPlanted) {
                const dBomb = Math.hypot(snapped.x - c4State.plantX, snapped.y - c4State.plantY);
                if (dBomb > 720) {
                    score -= (dBomb - 720) * 0.55;
                } else if (isForwardMazeLurker && dBomb >= 350) {
                    score += 60;
                } else if (!isForwardMazeLurker && dBomb > 440) {
                    score -= (dBomb - 440) * 0.35;
                }
            }
            if (world.firePatches.some(f => f.life > 0.5 && Math.hypot(f.x - snapped.x, f.y - snapped.y) < f.radius + 55)) {
                score -= 500;
            }
            if (bot.longRangeAvoidThreat && world.gameTime < bot.longRangeAvoidThreat.until) {
                const lrt = bot.longRangeAvoidThreat;
                const spotExposed = getMapLineOfSight(snapped.x, snapped.y, lrt.x, lrt.y) &&
                    !isSegmentObscuredBySmoke(snapped.x, snapped.y, lrt.x, lrt.y);
                const peekExposed = p.peekX !== undefined &&
                    getMapLineOfSight(p.peekX, p.peekY, lrt.x, lrt.y) &&
                    !isSegmentObscuredBySmoke(p.peekX, p.peekY, lrt.x, lrt.y);
                if (spotExposed) score -= 360;
                else if (peekExposed) score -= 180;
            }
            if (bot.getEquippedKey() !== "AWP" && isPointInPreventedAWPCluster(teamName, snapped.x, snapped.y, p.watchX, p.watchY)) {
                score -= 420;
            }
            if (teamName === "CT" && !c4State.isPlanted && getActiveAWPDangerMemoryThreat(bot, snapped.x, snapped.y, 4.5)) {
                score -= 480;
            } else if (teamName === "CT" && !c4State.isPlanted && p.peekX !== undefined && getActiveAWPDangerMemoryThreat(bot, p.peekX, p.peekY, 4.5)) {
                score -= 240;
            }
            if (teamName === "CT" && !c4State.isPlanted && !isCTWatchAngleMeaningful(zoneKey, snapped.x, snapped.y, p.watchX, p.watchY)) {
                score -= 520;
            }
            if (teamName === "CT" && !c4State.isPlanted && bot.getEquippedKey() !== "AWP" && (bot.health || 100) < 75) {
                const rayEnd = getRayObstacleEndpoint(snapped.x, snapped.y, pWatchAng, 640);
                const sightLen = Math.hypot(rayEnd.x - snapped.x, rayEnd.y - snapped.y);
                if (sightLen > 520) score -= 220;
                else score += 95;
            }
            // Never pick a pocket sitting inside or hugging the rim of a smoke cloud
            if (isInsideSmoke(snapped.x, snapped.y, 28)) {
                score -= 520;
            } else if (p.peekX !== undefined && isInsideSmoke(p.peekX, p.peekY, 24)) {
                score -= 280;
            }
            // Prefer watching unsmoked lanes; on CT defense, reward deep dry off-angles watching a smoked choke exit
            const hasCueAtWatch = bot.lastHeardSound && (world.gameTime - bot.lastHeardSound.time < 2.8) &&
                Math.hypot(bot.lastHeardSound.x - p.watchX, bot.lastHeardSound.y - p.watchY) < 260;

            if (!hasCueAtWatch && isSegmentObscuredBySmoke(snapped.x, snapped.y, p.watchX, p.watchY)) {
                const nearestBlockingCloud = (teamName === "CT" && !c4State.isPlanted)
                    ? world.smokeClouds.find(c => c.life > 1.2 && Math.hypot(c.x - snapped.x, c.y - snapped.y) <= c.radius + 360)
                    : null;
                const edgeGap = nearestBlockingCloud
                    ? (Math.hypot(snapped.x - nearestBlockingCloud.x, snapped.y - nearestBlockingCloud.y) - nearestBlockingCloud.radius)
                    : -1;
                if (nearestBlockingCloud && edgeGap >= 115 && edgeGap <= 340) {
                    score -= 25; // Clean deep exit-watch off-angle stays viable for CT anchors
                } else {
                    score -= 155;
                }
            }
            // DECOY_OUTSIDE: prefer off-angles outside smoke when the player is known to spray post-plant smokes
            if (postPlantEvoCfg?.smokeBaitMode === 'DECOY_OUTSIDE') {
                if (isInsideSmoke(snapped.x, snapped.y, 12)) score -= 240;
                else score += 45;
            }

            if (score > bestScore) {
                bestScore = score;
                best = { ...p, x: snapped.x, y: snapped.y };
            }
        }
        return best || { ...candidatePockets[0] };
    };

    const pocketCompromisedByDeath = bot.areaControlState?.pocket && deathZones.some(dz =>
        !dz.cleared && world.gameTime < dz.expiresAt &&
        Math.hypot(dz.x - bot.areaControlState.pocket.x, dz.y - bot.areaControlState.pocket.y) < 165
    );

    // Relocate calmly if sharing a sightline with a higher-priority ally (with 2.5s cooldown & skipped during live fights so defenders never bounce off-site)
    const activeLocalFight = Boolean(
        bot.lastHeardSound && (world.gameTime - bot.lastHeardSound.time < 2.0) &&
        Math.hypot(bot.lastHeardSound.x - bot.x, bot.lastHeardSound.y - bot.y) <= 440
    );
    const pocketCrowdedByAlly = Boolean(
        !activeLocalFight &&
        world.gameTime >= (bot._crowdRelocateCooldownUntil || 0) &&
        bot.areaControlState?.pocket &&
        allies.some(ally => {
            const allyHasPriority = !ally.isBot ||
                (ally.getEquippedKey?.() === "AWP" && bot.getEquippedKey() !== "AWP") ||
                ((ally.id || 0) < (bot.id || 0) && bot.getEquippedKey() !== "AWP");
            if (!allyHasPriority) return false;
            const anchor = getAllyHoldAnchor(ally);
            if (!anchor) return false;
            const d = Math.hypot(anchor.x - bot.areaControlState.pocket.x, anchor.y - bot.areaControlState.pocket.y);
            return d < 110 || (d < 145 && getMapLineOfSight(anchor.x, anchor.y, bot.areaControlState.pocket.x, bot.areaControlState.pocket.y));
        })
    );
    if (pocketCrowdedByAlly) {
        bot._crowdRelocateCooldownUntil = world.gameTime + 2.5;
    }

    const pocketEngulfedBySmoke = Boolean(
        bot.areaControlState?.pocket && (
            isInsideSmoke(bot.areaControlState.pocket.x, bot.areaControlState.pocket.y, 26) ||
            (bot.areaControlState.pocket.peekX !== undefined &&
                isInsideSmoke(bot.areaControlState.pocket.peekX, bot.areaControlState.pocket.peekY, 20))
        )
    );

    const pocketExposedToLongFire = Boolean(
        bot.areaControlState?.pocket &&
        bot.longRangeAvoidThreat &&
        world.gameTime < bot.longRangeAvoidThreat.until &&
        getMapLineOfSight(bot.areaControlState.pocket.x, bot.areaControlState.pocket.y, bot.longRangeAvoidThreat.x, bot.longRangeAvoidThreat.y) &&
        !isSegmentObscuredBySmoke(bot.areaControlState.pocket.x, bot.areaControlState.pocket.y, bot.longRangeAvoidThreat.x, bot.longRangeAvoidThreat.y)
    );

    const pocketInPreventedAWP = Boolean(
        bot.getEquippedKey() !== "AWP" &&
        bot.areaControlState?.pocket && (
            isPointInPreventedAWPCluster(teamName, bot.areaControlState.pocket.x, bot.areaControlState.pocket.y, bot.areaControlState.pocket.watchX, bot.areaControlState.pocket.watchY) ||
            (teamName === "CT" && !c4State.isPlanted && Boolean(getActiveAWPDangerMemoryThreat(bot, bot.areaControlState.pocket.x, bot.areaControlState.pocket.y, 4.5)))
        )
    );

    const pocketAngleMeaningless = Boolean(
        teamName === "CT" && !c4State.isPlanted &&
        bot.areaControlState?.pocket &&
        !isCTWatchAngleMeaningful(zoneKey, bot.areaControlState.pocket.x, bot.areaControlState.pocket.y, bot.areaControlState.pocket.watchX, bot.areaControlState.pocket.watchY)
    );

    const ctJustChipped = Boolean(
        teamName === "CT" && !c4State.isPlanted &&
        bot.getEquippedKey() !== "AWP" &&
        (bot.health || 100) < 75 &&
        !bot._ctLowHpPulledBack &&
        bot.areaControlState?.pocket
    );
    if ((bot.health || 100) >= 75) bot._ctLowHpPulledBack = false;
    if (ctJustChipped) bot._ctLowHpPulledBack = true;

    const needNewPocket = !bot.areaControlState ||
        bot.areaControlState.zoneKey !== zoneKey ||
        world.gameTime >= bot.areaControlState.rotateAt ||
        pocketCompromisedByDeath ||
        pocketCrowdedByAlly ||
        pocketEngulfedBySmoke ||
        pocketExposedToLongFire ||
        pocketInPreventedAWP ||
        pocketAngleMeaningless ||
        ctJustChipped ||
        bot.lastKillRepositionCount !== (bot.kills || 0) ||
        world.firePatches.some(f => f.life > 0.5 && Math.hypot(f.x - bot.areaControlState.pocket.x, f.y - bot.areaControlState.pocket.y) < f.radius + 55);

    if (needNewPocket) {
        const prevId = bot.areaControlState?.pocket?.id || null;
        const rawPocket = pickBestPocket(prevId);
        const chosenPocket = isPostPlantPassive
            ? getDynamicPostPlantOffAngle(bot, rawPocket, allies, isForwardMazeLurker)
            : rawPocket;
        bot.lastKillRepositionCount = bot.kills || 0;
        const roleGeneForHold = getBotRoleGenes(bot);
        const anchorRepoShift = (roleGeneForHold && Number.isFinite(roleGeneForHold.repositionDelta)) ? roleGeneForHold.repositionDelta : 0;
        const postPlantBaseSec = postPlantEvoCfg?.repositionSec || 7.5;
        const holdDuration = isPostPlantPassive
            ? Math.max(3.8, postPlantBaseSec + anchorRepoShift + (rnd() - 0.35) * 2.6)
            : (isPassiveHoldMode ? Math.max(5.5, 8.5 + anchorRepoShift + rnd() * 4.5) : (3.2 + rnd() * 2.0));
        bot.areaControlState = {
            zoneKey,
            pocket: chosenPocket,
            rotateAt: world.gameTime + holdDuration,
            cycleTimer: rnd() * 1.2,
            isPeeking: false
        };
    }

    const st = bot.areaControlState;
    const pocket = st.pocket;
    const distToPocket = Math.hypot(pocket.x - bot.x, pocket.y - bot.y);

    // Keep tether wider than A-D excursion so fast A-D-A-D never triggers a snap-back loop
    if (!st.isPeeking && distToPocket > 72) {
        return {
            dest: { x: pocket.x, y: pocket.y },
            lookAngle: null,
            hold: false,
            isPeeking: false
        };
    }
    const isAWP = bot.getEquippedKey() === "AWP";
    const useADPeek = !isAWP;
    const activeGazeAngle = getActiveGazeHoldAngle(bot);
    const hasActiveAimTarget = activeGazeAngle !== null;

    // Roll hold/peek durations once per cycle: post-plant Ts hold cover patiently & only take crisp info-jiggles so CTs cannot bait them out
    if (st.coverHoldTarget === undefined || st.lastAimFlag !== hasActiveAimTarget) {
        st.lastAimFlag = hasActiveAimTarget;
        st.coverHoldTarget = isAWP
            ? 1.4
            : (isPostPlantPassive
                ? (hasActiveAimTarget ? (3.6 + rnd() * 1.6) : (3.0 + rnd() * 1.5))
                : (isPassiveHoldMode ? (hasActiveAimTarget ? 0.95 : (1.35 + rnd() * 1.05)) : (hasActiveAimTarget ? 0.85 : 1.45)));
        st.peekHoldTarget = isAWP
            ? 3.2
            : (isPostPlantPassive
                ? (hasActiveAimTarget ? (0.42 + rnd() * 0.22) : (0.55 + rnd() * 0.25))
                : (isPassiveHoldMode
                    ? (hasActiveAimTarget ? (0.85 + rnd() * 0.35) : (0.62 + rnd() * 0.30))
                    : (useADPeek ? (1.60 + rnd() * 0.60) : (hasActiveAimTarget ? 1.05 : 0.72))));
    }
    const coverHoldDuration = st.coverHoldTarget;
    const peekHoldDuration = st.peekHoldTarget;

    const activePeekPocket = st.altPeekPocket || pocket;
    const rawPeekVecX = activePeekPocket.peekX - pocket.x;
    const rawPeekVecY = activePeekPocket.peekY - pocket.y;
    const rawPeekDist = Math.hypot(rawPeekVecX, rawPeekVecY);
    // Keep corner info-peeks tight (<= 64 px from the 1.8 px wall-hug spot) so bots never shuttle into the open
    const maxStepOut = Math.min(rawPeekDist, 64);
    const peekAng = rawPeekDist > 1 ? Math.atan2(rawPeekVecY, rawPeekVecX) : 0;
    let tightPeekCand = {
        x: pocket.x + Math.cos(peekAng) * maxStepOut,
        y: pocket.y + Math.sin(peekAng) * maxStepOut
    };
    if (checkWallCollision(tightPeekCand.x, tightPeekCand.y, bot.radius + 2) ||
        !hasBodyClearance(pocket.x, pocket.y, tightPeekCand.x, tightPeekCand.y, bot.radius + 1.5)) {
        tightPeekCand = snapToWalkablePos(activePeekPocket.peekX, activePeekPocket.peekY, bot.radius + 4);
    }
    const peekDest = tightPeekCand;
    const distToPeek = Math.hypot(peekDest.x - bot.x, peekDest.y - bot.y);
    const atActiveSpot = st.isPeeking
        ? (distToPeek <= 22)
        : (distToPocket <= 20);

    // Hold timer only advances once settled at the cover/peek spot (with a 0.85s transit safety cap)
    st.transitTimer = atActiveSpot ? 0 : ((st.transitTimer || 0) + dt);
    if (atActiveSpot || st.transitTimer >= 0.85) {
        st.cycleTimer = (st.cycleTimer || 0) + dt;
    }

    // AWP holders post directly on the angle and pre-aim marked CT retake lanes when no live threat is active
    if (isAWP) {
        const awpWatchAng = Math.atan2(pocket.watchY - peekDest.y, pocket.watchX - peekDest.x);
        const retakePreAim = (isPostPlantPassive && !hasActiveAimTarget)
            ? getPostPlantRetakePreAimTarget(bot, zoneKey, peekDest, awpWatchAng)
            : null;
        if (retakePreAim) bot.spotPeekPreAimUntil = world.gameTime + 0.45;
        const effectiveAWPLook = (hasActiveAimTarget && Math.abs(normalizeAngle(activeGazeAngle - awpWatchAng)) <= (115 * Math.PI / 180))
            ? activeGazeAngle
            : (retakePreAim ? retakePreAim.aimAngle : awpWatchAng);
        return {
            dest: peekDest,
            lookAngle: effectiveAWPLook,
            hold: distToPeek <= 18,
            isPeeking: true
        };
    }

    if (!st.isPeeking && st.cycleTimer >= coverHoldDuration) {
        st.isPeeking = true;
        st.cycleTimer = 0;
        st.transitTimer = 0;
        st.peekCount = (st.peekCount || 0) + 1;
        st.adDir = (bot.id % 2 === 0) ? 1 : -1;
        st.adTimer = 0;
        st.adDuration = 0.28 + rnd() * 0.16;

        // Every second info-peek without a live target, briefly check an extra nearby angle/lane
        if (isPostPlantPassive && !hasActiveAimTarget && st.peekCount % 2 === 0) {
            const baseWatchAng = Math.atan2(pocket.watchY - pocket.y, pocket.watchX - pocket.x);
            const extraAngles = zone.pockets.filter(cand => {
                if (cand.id === pocket.id) return false;
                if (Math.hypot(cand.peekX - pocket.x, cand.peekY - pocket.y) > 220) return false;
                if (!getMapLineOfSight(pocket.x, pocket.y, cand.peekX, cand.peekY)) return false;
                const candAng = Math.atan2(cand.watchY - cand.peekY, cand.watchX - cand.peekX);
                return Math.abs(normalizeAngle(candAng - baseWatchAng)) > 0.45;
            });
            st.altPeekPocket = extraAngles.length > 0
                ? extraAngles[Math.floor(rnd() * extraAngles.length)]
                : null;
        } else {
            st.altPeekPocket = null;
        }
    } else if (st.isPeeking && st.cycleTimer >= peekHoldDuration) {
        st.isPeeking = false;
        st.altPeekPocket = null;
        st.cycleTimer = 0;
        st.transitTimer = 0;
    }

    if (st.isPeeking) {
        const atPeek = distToPeek <= 20;
        const laneWatchAng = Math.atan2(activePeekPocket.watchY - peekDest.y, activePeekPocket.watchX - peekDest.x);
        const retakePeekPreAim = (isPostPlantPassive && !hasActiveAimTarget && !st.altPeekPocket)
            ? getPostPlantRetakePreAimTarget(bot, zoneKey, peekDest, laneWatchAng)
            : null;
        if (retakePeekPreAim) bot.spotPeekPreAimUntil = world.gameTime + 0.45;
        const effectivePeekLook = (hasActiveAimTarget && Math.abs(normalizeAngle(activeGazeAngle - laneWatchAng)) <= (115 * Math.PI / 180))
            ? activeGazeAngle
            : (retakePeekPreAim ? retakePeekPreAim.aimAngle : laneWatchAng);

            if (useADPeek && distToPeek <= 66) {
                const adRadius = isPostPlantPassive ? 24 : 28;
                const adDest = getDefenseADStrafeDest(bot, peekDest, effectivePeekLook, dt, adRadius, true);
                return {
                    dest: adDest,
                    lookAngle: effectivePeekLook,
                    hold: false,
                    isPeeking: true,
                    isADPeeking: true
                };
            }

        return {
            dest: peekDest,
            lookAngle: effectivePeekLook,
            hold: atPeek,
            isPeeking: true
        };
    }

    const distToCornerEdge = Math.hypot(peekDest.x - bot.x, peekDest.y - bot.y);
    const coverWatchAng = distToCornerEdge > 18
        ? Math.atan2(peekDest.y - bot.y, peekDest.x - bot.x)
        : Math.atan2(pocket.watchY - bot.y, pocket.watchX - bot.x);
    const retakeCoverPreAim = (isPostPlantPassive && !hasActiveAimTarget)
        ? getPostPlantRetakePreAimTarget(bot, zoneKey, { x: bot.x, y: bot.y }, coverWatchAng)
        : null;
    if (retakeCoverPreAim) bot.spotPeekPreAimUntil = world.gameTime + 0.45;
    const effectiveCoverLook = (hasActiveAimTarget && Math.abs(normalizeAngle(activeGazeAngle - coverWatchAng)) <= (115 * Math.PI / 180))
        ? activeGazeAngle
        : (retakeCoverPreAim ? retakeCoverPreAim.aimAngle : coverWatchAng);

    // All non-AWP angle holders keep crisp A-D footwork cleanly inside the 72px pocket tether
    if (!isAWP && distToPocket <= 66) {
        const keepHiddenPt = { x: pocket.watchX, y: pocket.watchY };
        const coverFootwork = getDefenseADStrafeDest(bot, { x: pocket.x, y: pocket.y }, effectiveCoverLook, dt, 24, false, keepHiddenPt);
        return {
            dest: coverFootwork,
            lookAngle: effectiveCoverLook,
            hold: false,
            isPeeking: false,
            isADPeeking: true
        };
    }

    return {
        dest: { x: pocket.x, y: pocket.y },
        lookAngle: effectiveCoverLook,
        hold: distToPocket <= 24,
        isPeeking: false
    };
}

function getForwardCornerPreAimAngle(bot, destX, destY) {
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

    // Tangent edge projection: aim just past the perpendicular corner edge toward the opening lane
    // Tangent edge projection: allow 90° lanes and lock straight down the opening before strafing out on attack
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

function markSightlineSectorCleared(team, cornerX, cornerY, laneAngle) {
    if (!world.tacticalIntel?.clearedSectors?.[team]) return;
    const list = world.tacticalIntel.clearedSectors[team];
    const farX = Math.max(80, Math.min(MAP.width - 80, cornerX + Math.cos(laneAngle) * 145));
    const farY = Math.max(80, Math.min(MAP.height - 80, cornerY + Math.sin(laneAngle) * 145));
    const expiresAt = world.gameTime + 6.5;

    list.push({ x: cornerX, y: cornerY, radius: 130, time: world.gameTime, expiresAt });
    list.push({ x: farX, y: farY, radius: 135, time: world.gameTime, expiresAt });
}
function getFriendlyFlashWindow(bot, focusX, focusY) {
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
function updateTAttackCornerPeek(bot, watchTarget, isSplitStaging, dt) {
    if (!bot || !watchTarget || isNearSpawn(bot.x, bot.y) || c4State.isDropped) return null;
    if (bot.team === "T" && (isInsideExpandedSite(bot.x, bot.y, MAP.siteA) || isInsideExpandedSite(bot.x, bot.y, MAP.siteB))) {
        bot.tAttackPeekState = null;
        return null;
    }
    if (bot.team === "T" && !c4State.isPlanted && (matchState.roundTimer <= 22.0 || world.gameTime < (bot.tCornerPeekCooldown || 0))) {
        return null;
    }

    if (!bot.tPeekedCorners || bot.tPeekedCorners.round !== matchState.roundNumber) {
        bot.tPeekedCorners = { round: matchState.roundNumber };
    }

    // Near-to-far corner selection so close angles are cleared before deep angles
    const approachAng = Math.atan2(watchTarget.y - bot.y, watchTarget.x - bot.x);
    const candidateCorners = [];

    for (let i = 0; i < TACTICAL_CORNERS.length; i++) {
        const c = TACTICAL_CORNERS[i];
        const key = `${Math.round(c.x)}_${Math.round(c.y)}`;
        if (bot.tPeekedCorners[key]) continue;

        const isActiveCorner = bot.tAttackPeekState?.cornerKey === key;
        const d = Math.hypot(c.x - bot.x, c.y - bot.y);
        if ((!isActiveCorner && d < 60) || d > 265) continue;
        if (!isActiveCorner) {
            if (!getMapLineOfSight(bot.x, bot.y, c.x, c.y)) continue;
            if (!isSplitStaging && Math.abs(normalizeAngle(Math.atan2(c.y - bot.y, c.x - bot.x) - approachAng)) > 1.05) {
                continue;
            }
        }
        candidateCorners.push({ x: c.x, y: c.y, hotAngle: c.hotAngle, key, d, isActiveCorner });
    }

    candidateCorners.sort((a, b) => (b.isActiveCorner ? 1 : 0) - (a.isActiveCorner ? 1 : 0) || a.d - b.d);
    const chokeCorner = candidateCorners[0] || null;

    if (!chokeCorner) {
        bot.tAttackPeekState = null;
        return null;
    }

    const hasSoundNearChoke = bot.lastHeardSound && (world.gameTime - bot.lastHeardSound.time < 3.2) &&
        !isTSideLaneDistraction(bot, bot.lastHeardSound) &&
        Math.hypot(bot.lastHeardSound.x - chokeCorner.x, bot.lastHeardSound.y - chokeCorner.y) < 420;
    const susSpot = getRelevantSuspiciousSpot(bot);
    const hasSusNearChoke = susSpot &&
        !isTSideLaneDistraction(bot, susSpot) &&
        Math.hypot(susSpot.x - chokeCorner.x, susSpot.y - chokeCorner.y) < 380;
    const bbThreat = getTacticalBlackboardThreat(bot);
    const isCurrentRoundBB = bbThreat && (bbThreat.isConfirmed || bbThreat.source === "BALLISTIC_TRACE" || bbThreat.lastKillRound === matchState.roundNumber);
    const markedNearChoke = getTMarkedThreats().find(m =>
        m && !isSectorRecentlyCleared("T", m.x, m.y, 125) &&
        !isTSideLaneDistraction(bot, m) &&
        Math.hypot(m.x - chokeCorner.x, m.y - chokeCorner.y) < 440
    ) || null;
    const savedDangerNearChoke = getPersistentDangerSpotsForBot(bot, "PRE_PLANT", 520).find(sd =>
        !isSectorRecentlyCleared("T", sd.x, sd.y, 130) &&
        !isTSideLaneDistraction(bot, sd) &&
        Math.hypot(sd.x - chokeCorner.x, sd.y - chokeCorner.y) < 400
    ) || null;
    const hasHotzoneNearChoke = Boolean(
        markedNearChoke ||
        savedDangerNearChoke ||
        (isCurrentRoundBB && bbThreat.tier >= 2 &&
            !isTSideLaneDistraction(bot, bbThreat) &&
            Math.hypot(bbThreat.x - chokeCorner.x, bbThreat.y - chokeCorner.y) < 420)
    );
    const inTightChoke = isTightCorridorAround(bot.x, bot.y, approachAng, bot.radius || TORSO_RADIUS);
    // Allow careful slicing at Maze / A Short exits where the corridor opens out into a site or junction
    const exitAheadX = chokeCorner.x + Math.cos(approachAng) * 85;
    const exitAheadY = chokeCorner.y + Math.sin(approachAng) * 85;
    const isChokeExitToOpen = !isTightCorridorAround(exitAheadX, exitAheadY, approachAng, bot.radius || TORSO_RADIUS);
    const hasCorpseNearChoke = (!inTightChoke || isChokeExitToOpen) && world.corpses.some(c =>
        c.team === "T" && Math.hypot(c.x - chokeCorner.x, c.y - chokeCorner.y) < 280
    );
    const angleAlreadyCleared = isSectorRecentlyCleared("T", chokeCorner.x, chokeCorner.y, 120);
    const roundElapsed = 115 - matchState.roundTimer;
    const inOpenSpawnOrGarden = bot.x < 840;
    // Proactively slice/jiggle unchecked choke corners & corridor exits once actually at the corner (<= 125px)
    const isProactiveChokeCheck = (!inTightChoke || isChokeExitToOpen) &&
        !inOpenSpawnOrGarden &&
        chokeCorner.hotAngle !== undefined &&
        chokeCorner.d >= 48 &&
        chokeCorner.d <= 125 &&
        roundElapsed >= 3.0;

    if (!isSplitStaging && (angleAlreadyCleared || (!hasSoundNearChoke && !hasSusNearChoke && !hasHotzoneNearChoke && !hasCorpseNearChoke && !isProactiveChokeCheck))) {
        bot.tAttackPeekState = null;
        return null;
    }

    // Mid Doors extreme choke check: throw screening smoke first if available, then slice Top, Top-Right & South angles
    const isMidDoorsChoke = chokeCorner.x >= 1180 && chokeCorner.x <= 1450 &&
        chokeCorner.y >= 980 && chokeCorner.y <= 1180;
    if (isMidDoorsChoke && bot.hasSmoke && !isNearSpawn(bot.x, bot.y) &&
        !isInsideSmoke(1490, 1080, 30) && !isUtilityTargetClaimed("T", 1490, 1080, "SMOKE", 220)) {
        const midSmokePlan = solveBotUtilityThrow(bot, "SMOKE", 1490, 1080, 130);
        if (midSmokePlan) {
            claimUtilityTarget("T", 1490, 1080, "SMOKE", 4.5);
            executeBotGrenadeThrow(bot, 5, midSmokePlan.aimX, midSmokePlan.aimY, midSmokePlan.isExtended);
        }
    }

    // Build ordered near-to-far threat points to slice sequentially as the bot steps out
    const laneDir = (chokeCorner.hotAngle !== undefined && Math.abs(normalizeAngle(chokeCorner.hotAngle - approachAng)) < 1.95)
        ? chokeCorner.hotAngle
        : approachAng;
    const nearSeamPt = {
        x: chokeCorner.x + Math.cos(laneDir) * 115,
        y: chokeCorner.y + Math.sin(laneDir) * 115
    };
    const slicePoints = [nearSeamPt];
    if (isMidDoorsChoke) {
        slicePoints.push({ x: 1460, y: 955 });  // Top Mid wall / catwalk ledge
        slicePoints.push({ x: 1620, y: 955 });  // Top-Right Mid corner wall
        slicePoints.push({ x: 1520, y: 1265 }); // South Mid / B-connector angle
    }
    if (hasSusNearChoke) slicePoints.push({ x: susSpot.x, y: susSpot.y });
    if (markedNearChoke) slicePoints.push({ x: markedNearChoke.x, y: markedNearChoke.y });
    else if (savedDangerNearChoke) slicePoints.push({ x: savedDangerNearChoke.x, y: savedDangerNearChoke.y });
    else if (hasHotzoneNearChoke && bbThreat) slicePoints.push({ x: bbThreat.x, y: bbThreat.y });
    if (hasSoundNearChoke) slicePoints.push({ x: bot.lastHeardSound.x, y: bot.lastHeardSound.y });
    slicePoints.push({ x: watchTarget.x, y: watchTarget.y });
    slicePoints.sort((a, b) =>
        Math.hypot(a.x - chokeCorner.x, a.y - chokeCorner.y) -
        Math.hypot(b.x - chokeCorner.x, b.y - chokeCorner.y)
    );

    const primaryFocus = slicePoints[slicePoints.length - 1];
    const flashWindow = !isSplitStaging ? getFriendlyFlashWindow(bot, primaryFocus.x, primaryFocus.y) : "NONE";

    // Step 1: Teammate's flashbang is still in flight -> stay behind cover so we don't blind ourselves
    if (flashWindow === "WAIT_FOR_POP") {
        const holdCover = findTacticalCover(bot, primaryFocus.x, primaryFocus.y);
        return {
            dest: holdCover,
            lookAngle: Math.atan2(primaryFocus.y - bot.y, primaryFocus.x - bot.x),
            hold: Math.hypot(holdCover.x - bot.x, holdCover.y - bot.y) <= 18,
            isPeeking: false,
            peekType: "JIGGLE_INFO",
            shouldBurstFire: false,
            burstFocusPos: primaryFocus
        };
    }

    const computePeekSpot = (stepDist) => {
        const toFocusAng = Math.atan2(primaryFocus.y - chokeCorner.y, primaryFocus.x - chokeCorner.x);
        const perpLeft = toFocusAng + Math.PI / 2;
        const perpRight = toFocusAng - Math.PI / 2;
        const candA = snapToWalkablePos(chokeCorner.x + Math.cos(perpLeft) * stepDist, chokeCorner.y + Math.sin(perpLeft) * stepDist, bot.radius + 4);
        const candB = snapToWalkablePos(chokeCorner.x + Math.cos(perpRight) * stepDist, chokeCorner.y + Math.sin(perpRight) * stepDist, bot.radius + 4);

        if (!checkWallCollision(candA.x, candA.y, bot.radius + 4) && getMapLineOfSight(candA.x, candA.y, primaryFocus.x, primaryFocus.y)) {
            return candA;
        }
        if (!checkWallCollision(candB.x, candB.y, bot.radius + 4) && getMapLineOfSight(candB.x, candB.y, primaryFocus.x, primaryFocus.y)) {
            return candB;
        }
        return { x: chokeCorner.x, y: chokeCorner.y };
    };

    if (!bot.tAttackPeekState || bot.tAttackPeekState.cornerKey !== chokeCorner.key) {
        const nearbyAllySwinging = Boolean(bot.tradeTarget && !bot.tradeTarget.isDead) ||
            world.livingT.some(m => m && m !== bot && !m.isDead && Math.hypot(m.x - bot.x, m.y - bot.y) < 210);
        const deducedAWPNearby = Boolean(getDeducedAWPTarget("T", chokeCorner.x, chokeCorner.y, 780));

        const hasAnyUtility = Boolean(bot.hasFlash || bot.hasSmoke || bot.hasMolotov || bot.hasHE);
        const isSuspiciousCorner = Boolean(hasHotzoneNearChoke || hasSusNearChoke);

        const commitThroughAWP = Boolean(
            (bot.tradeTarget && !bot.tradeTarget.isDead && (bot.tradeTimer || 0) > 0) ||
            (nearbyAllySwinging && matchState.roundTimer <= 42.0) ||
            (nearbyAllySwinging && (world.tAwpRotationsThisRound || 0) >= 1)
        );
        // Step 2: WIDE_SWING on flash/trade or multi-man AWP commit; SHOULDER_BAIT only when probing solo early
        let peekType = "JIGGLE_INFO";
        if (flashWindow === "SWING_NOW" || (!isSplitStaging && nearbyAllySwinging && (!deducedAWPNearby || commitThroughAWP) && (hasSoundNearChoke || isSuspiciousCorner || commitThroughAWP))) {
            peekType = "WIDE_SWING";
        } else if ((!deducedAWPNearby || commitThroughAWP) && nearbyAllySwinging && (isSuspiciousCorner || hasSoundNearChoke || hasCorpseNearChoke)) {
            peekType = "SLICE_BURST";
        } else if (!isSplitStaging && isSuspiciousCorner && !hasAnyUtility && !commitThroughAWP && (bot.archetype === "ENTRY" || bot.archetype === "SUPPORT")) {
            peekType = "SHOULDER_BAIT";
        }

        const peekGenes = getBotMicroGenes(bot, chokeCorner.d || 250);
        const peekRuleAction = evaluateEmergentAction(bot, chokeCorner.d || 250);
        if (peekRuleAction === 'WIDE_SWING' && !deducedAWPNearby) {
            peekType = "WIDE_SWING";
        } else if (peekRuleAction === 'JIGGLE_BAIT') {
            peekType = "SHOULDER_BAIT";
        } else if (peekType === "JIGGLE_INFO" && !deducedAWPNearby && peekGenes?.peekStyle && rnd() < 0.55) {
            peekType = peekGenes.peekStyle;
        }
        const peekRoleGene = getBotRoleGenes(bot);
        const entrySwingBonus = (bot.archetype === "ENTRY" && peekRoleGene && Number.isFinite(peekRoleGene.swingBonus)) ? peekRoleGene.swingBonus : 0;
        const stepDist = peekType === "WIDE_SWING"
            ? (peekGenes ? Math.max(46, Math.min(76, peekGenes.peekStepDist + entrySwingBonus + rnd() * 12)) : (55 + entrySwingBonus + rnd() * 17))
            : (peekType === "SLICE_BURST"
                ? (peekGenes ? Math.max(24, Math.min(44, peekGenes.peekStepDist * 0.85 + rnd() * 6)) : (30 + rnd() * 8))
                : (peekType === "SHOULDER_BAIT" ? 22 : (20 + rnd() * 6)));
        const isExpertPlusPeek = Boolean(getDifficultyConfig().allowPrefire) && bot.getEquippedKey() !== "AWP";
        const exposeDur = peekType === "WIDE_SWING"
            ? 0.55
            : (peekType === "SLICE_BURST"
                ? (0.44 + rnd() * 0.12)
                : (peekType === "SHOULDER_BAIT" ? 0.32 : (0.38 + rnd() * 0.10)));
        const tuckDur = peekType === "SHOULDER_BAIT" ? 0.48 : (0.52 + rnd() * 0.25);

        // Keep tuckSpot tight (45px) behind this exact choke corner instead of retreating 340px away
        const awayFromFocusAng = Math.atan2(chokeCorner.y - primaryFocus.y, chokeCorner.x - primaryFocus.x);
        const tightTuckCand = snapToWallHugPos(
            chokeCorner.x + Math.cos(awayFromFocusAng) * 45,
            chokeCorner.y + Math.sin(awayFromFocusAng) * 45,
            bot.radius,
            1.8
        );
        const fallbackCover = findTacticalCover(bot, primaryFocus.x, primaryFocus.y);
        const localTuckSpot = (!checkWallCollision(tightTuckCand.x, tightTuckCand.y, bot.radius + 4) &&
            !getMapLineOfSight(tightTuckCand.x, tightTuckCand.y, primaryFocus.x, primaryFocus.y))
            ? tightTuckCand
            : (Math.hypot(fallbackCover.x - chokeCorner.x, fallbackCover.y - chokeCorner.y) <= 95
                ? fallbackCover
                : { x: chokeCorner.x, y: chokeCorner.y });

        bot.tAttackPeekState = {
            cornerKey: chokeCorner.key,
            cornerX: chokeCorner.x,
            cornerY: chokeCorner.y,
            laneDir,
            peekType,
            exposeDur,
            tuckDur,
            tuckSpot: localTuckSpot,
            peekSpot: computePeekSpot(stepDist),
            totalTime: 0,
            cycleTimer: 0,
            transitTimer: 0,
            isPeeking: true,
            burstShotsDone: 0
        };
    }

    const st = bot.tAttackPeekState;
    // Step 3: If we were already jiggling at the corner when the flash popped, immediately widen our swing
    if (flashWindow === "SWING_NOW" && st.peekType !== "WIDE_SWING") {
        st.peekType = "WIDE_SWING";
        st.peekSpot = computePeekSpot(58);
        st.isPeeking = true;
        st.cycleTimer = 0;
        st.transitTimer = 0;
    }

    // Skip degenerate peek if peekSpot and tuckSpot collapsed to the same point
    if (st.peekType !== "WIDE_SWING" &&
        Math.hypot(st.peekSpot.x - st.tuckSpot.x, st.peekSpot.y - st.tuckSpot.y) < 12) {
        bot.tPeekedCorners[chokeCorner.key] = true;
        bot.tAttackPeekState = null;
        return null;
    }

    const curTargetDest = st.isPeeking ? st.peekSpot : st.tuckSpot;
    const reachedPeekEdge = Math.hypot(curTargetDest.x - bot.x, curTargetDest.y - bot.y) <= 24;
    if (reachedPeekEdge) st.reachedCornerOnce = true;

    st.transitTimer = reachedPeekEdge ? 0 : ((st.transitTimer || 0) + dt);
    // Only tick the corner duration once the bot has actually arrived at the corner (1.1s stuck safety cap)
    if (st.reachedCornerOnce || st.transitTimer >= 1.1) {
        st.totalTime += dt;
    }
    if (reachedPeekEdge || st.transitTimer >= 0.85) {
        st.cycleTimer += dt;
    }

    const hasConfirmedThreatCue = hasSoundNearChoke || hasSusNearChoke || hasHotzoneNearChoke || hasCorpseNearChoke;
    const maxCornerTime = st.peekType === "WIDE_SWING"
        ? 0.65
        : (isSplitStaging ? 1.35 : (!hasConfirmedThreatCue && bot.archetype !== "AWPER" ? 0.62 : (bot.archetype === "AWPER" ? 1.8 : 1.15)));

    if (st.totalTime >= maxCornerTime) {
        if (st.reachedCornerOnce) {
            bot.tPeekedCorners[chokeCorner.key] = true;
            if (!bot.universalPeekedCorners || bot.universalPeekedCorners.round !== matchState.roundNumber) {
                bot.universalPeekedCorners = { round: matchState.roundNumber };
            }
            bot.universalPeekedCorners[chokeCorner.key] = true;
            markSightlineSectorCleared("T", st.cornerX, st.cornerY, st.laneDir);
        }
        bot.tAttackPeekState = null;
        bot.tCornerPeekCooldown = world.gameTime + 3.5;
        return null;
    }

    if (st.peekType !== "WIDE_SWING") {
        if (st.isPeeking && st.cycleTimer >= st.exposeDur) {
            st.isPeeking = false;
            st.cycleTimer = 0;
            st.tuckDur = 0.50 + rnd() * 0.25;
            st.burstShotsDone = 0;
        } else if (!st.isPeeking && st.cycleTimer >= st.tuckDur) {
            st.isPeeking = true;
            st.cycleTimer = 0;
        }
    }

    // Sweep crosshair smoothly from nearest angle to farthest angle across the exposure window
    const sliceProgress = st.isPeeking ? Math.min(0.999, st.cycleTimer / Math.max(0.12, st.exposeDur)) : 0;
    const sliceIdx = Math.min(slicePoints.length - 1, Math.floor(sliceProgress * slicePoints.length));
    const activeSliceTarget = slicePoints[sliceIdx];

    const activeDest = st.isPeeking ? st.peekSpot : st.tuckSpot;
    const distToDest = Math.hypot(activeDest.x - bot.x, activeDest.y - bot.y);
    const lookAngle = Math.atan2(activeSliceTarget.y - bot.y, activeSliceTarget.x - bot.x);
    const shouldHoldAtEdge = st.peekType === "SLICE_BURST" && st.isPeeking && distToDest <= 18;
    const shouldBurstFire = shouldHoldAtEdge &&
        st.burstShotsDone < 3 &&
        (hasHotzoneNearChoke || hasSusNearChoke || hasSoundNearChoke);

    return {
        dest: activeDest,
        lookAngle,
        hold: shouldHoldAtEdge || (!st.isPeeking && distToDest <= 18),
        isPeeking: st.isPeeking,
        isSpotPeekPreAim: bot.team === "T",
        peekType: st.peekType,
        shouldBurstFire,
        burstFocusPos: activeSliceTarget
    };
}

function isBotInOpenDisadvantage(bot, threatX, threatY) {
    if (Math.hypot(threatX - bot.x, threatY - bot.y) < 440) return false;
    for (let a = 0; a < Math.PI * 2; a += Math.PI / 4) {
        if (checkWallCollision(bot.x + Math.cos(a) * 90, bot.y + Math.sin(a) * 90, 12)) {
            return false;
        }
    }
    return true;
}

function isTightCorridorAround(x, y, travelAngle, radius = 16) {
    const leftAng = travelAngle - Math.PI / 2;
    const rightAng = travelAngle + Math.PI / 2;
    return checkWallCollision(x + Math.cos(leftAng) * 38, y + Math.sin(leftAng) * 38, radius) ||
        checkWallCollision(x + Math.cos(rightAng) * 38, y + Math.sin(rightAng) * 38, radius);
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

/* ==========================================================================
   SMOKE EXIT / OFF-ANGLE HELPERS, APPROACHABILITY & HEAD ORIENTATION
   ========================================================================== */
   function assessSmokeBreakDanger(bot, smokeCluster) {
    if (!bot || !smokeCluster) {
        return { dangerScore: 0, isDangerous: false, hasAWP: false, hasFireOrNade: false, hasRecentDeath: false, hasActiveSpam: false, nearbyTs: 1, flashCarrier: null };
    }

    const r = smokeCluster.radius || 210;
    let dangerScore = 0;

    // 1. Deduced enemy AWP holding the smoke rim/lane
    const awpNest = getDeducedAWPTarget(bot.team, smokeCluster.x, smokeCluster.y, 820);
    const hasAWP = Boolean(awpNest && getMapLineOfSight(awpNest.x, awpNest.y, smokeCluster.x, smokeCluster.y));
    if (hasAWP) dangerScore += 0.55;

    // 2. Active Molotov fire or incoming HE/Molotov near the smoke exit
    const hasFireOrNade = world.firePatches.some(f =>
        f && f.life > 0.45 && Math.hypot(f.x - smokeCluster.x, f.y - smokeCluster.y) <= (r + f.radius + 75)
    ) || world.grenades.some(g =>
        g && (g.type === "HEGRENADE" || g.type === "MOLOTOV") &&
        Math.hypot(g.x - smokeCluster.x, g.y - smokeCluster.y) <= (r + 120)
    );
    if (hasFireOrNade) dangerScore += 0.45;

    // 3. Recent teammate death right at this smoke choke
    const teamDeaths = world.tacticalIntel?.deathZones?.[bot.team] || [];
    const hasRecentDeath = teamDeaths.some(dz =>
        dz && !dz.cleared && world.gameTime < dz.expiresAt &&
        Math.hypot(dz.x - smokeCluster.x, dz.y - smokeCluster.y) <= (r + 145)
    );
    if (hasRecentDeath) dangerScore += 0.38;

    // 4. Enemy actively spraying through or right behind the smoke
    const hasActiveSpam = (world.recentAcousticEvents || []).some(ev =>
        ev && ev.team !== bot.team &&
        (!ev.shooter || !ev.shooter.isDead) &&
        (world.gameTime - ev.time) < 1.8 &&
        Math.hypot(ev.x - smokeCluster.x, ev.y - smokeCluster.y) <= (r + 320)
    ) || Boolean(bot.lastHitBy && !bot.lastHitBy.isDead && (world.gameTime - (bot.lastHitTime || -99)) < 2.0);
    if (hasActiveSpam) dangerScore += 0.34;

    // 5. Squad support & flashbang availability reduce break risk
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

    // If not fanning out and the real objective is already outside the smoke cluster, follow A* straight to it
    if (!useFanSplit &&
        preferredDest &&
        Math.hypot(preferredDest.x - bot.x, preferredDest.y - bot.y) > 45 &&
        !isPointInSmokeCluster(preferredDest.x, preferredDest.y, smokeCluster, 18)) {
        return preferredDest;
    }

    // Reuse cached exit across consecutive smokes so the bot never reverses or tweaks mid-cloud
    if (bot.smokeTraverseCache &&
        world.gameTime < bot.smokeTraverseCache.until &&
        Math.abs((bot.smokeTraverseCache.fanRad || 0) - fanAngleRad) < 0.05 &&
        !isPointInSmokeCluster(bot.smokeTraverseCache.pos.x, bot.smokeTraverseCache.pos.y, smokeCluster, 18)) {
        return bot.smokeTraverseCache.pos;
    }

    const baseThroughAng = (preferredDest && Math.hypot(preferredDest.x - bot.x, preferredDest.y - bot.y) > 35)
        ? Math.atan2(preferredDest.y - bot.y, preferredDest.x - bot.x)
        : (bot.forwardProgressAngle ?? bot.angle);

    // Project beyond the far edge of the smoke cluster; try fanned left/right split angle first to break CT crosshairs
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
// Evaluates whether a bot inside smoke should PUSH_THROUGH, BACK_OUT_SAFE, or briefly STEALTH_HOLD (max 2.6s)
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

    // 1. Defusing/planting, T contesting an active defuse, or intentional Hunter's Instinct smoke break: don't ping-pong at the rim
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
    // 2. Immediate evacuation triggers (never sit like a duck in a fading, sprayed, or naded smoke)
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

    // Pre-plant attacking Ts never sit inside smoke: either break out fast or pull back immediately if dangerous
    const isAttackingT = bot.team === "T" && !c4State.isPlanted;
    const tSmokeDanger = isAttackingT && !isFriendlyOrCleared
        ? assessSmokeBreakDanger(bot, smokeCluster)
        : null;

    // 3. Decide direction if we must leave now
    const isCTPrePlantDefense = bot.team === "CT" && !c4State.isPlanted;

    const enemySixthSenseExposesSmoke = shouldBotAvoidSmokeCover(bot);

    // 3. Decide direction if we must leave now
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
        // Only stealth-hold if the bot actually wants to hold this spot; advancing bots push straight through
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

    // Check whether pushing through toward preferredDest is safer than backing out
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

    // Back out cleanly to the nearest non-smoke cover away from the threat/objective side
    if (smokeHoldPlan?.dest && !isPointInSmokeCluster(smokeHoldPlan.dest.x, smokeHoldPlan.dest.y, smokeCluster, 22)) {
        return { action: "BACK_OUT_SAFE", dest: smokeHoldPlan.dest };
    }

    let backAng;
    if (isCTPrePlantDefense && !(bot.lastHitBy && !bot.lastHitBy.isDead && (world.gameTime - (bot.lastHitTime || -99)) < 3.0)) {
        // Pre-plant CT caught in smoke always retreats toward their defended bombsite / CT-side cover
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

function hasWallCoverNearby(x, y, checkDist = 42) {
    for (let d = 0; d < 8; d++) {
        const wa = d * (Math.PI / 4);
        if (checkWallCollision(x + Math.cos(wa) * checkDist, y + Math.sin(wa) * checkDist, 10)) {
            return true;
        }
    }
    return false;
}

function getSafeSmokeFallbackPlan(bot, smokeCluster, fallbackDest) {
    if (!smokeCluster) return null;

    // Latch the 200-250px safe stance anchor for 2.2s so the bot never jitters between positions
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

    // Search in a 115-165px safe ring outside the smoke edge so bots hold calm exit-watch angles without rim jitter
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

            // Reject danger areas (Molotov fire or recent teammate death zones)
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

// Choke-proximity careful WASD slice: full speed in safe zones; only slows & weaves within 240px of an uncleared choke
function getTChokeProximityWeave(bot, forwardDest, lookAngle, dt) {
    if (!bot || bot.team !== "T" || c4State.isPlanted || bot.getEquippedKey() === "AWP") {
        return forwardDest;
    }
    // Phase 1 (Safe Transit): never crawl in T Spawn, Garden, or outer safe lanes
    if (isNearSpawn(bot.x, bot.y) || bot.x < 840) {
        return forwardDest;
    }

    const distToGoal = Math.hypot(forwardDest.x - bot.x, forwardDest.y - bot.y);
    if (distToGoal < 42) return forwardDest;

    const travelAng = Math.atan2(forwardDest.y - bot.y, forwardDest.x - bot.x);
    if (isTightCorridorAround(bot.x, bot.y, travelAng, bot.radius || TORSO_RADIUS)) {
        return forwardDest;
    }

    // Phase 2 (Choke Proximity): only engage careful WASD clearing when an uncleared choke/corner is <= 240px ahead
    let nearChokeAhead = false;
    for (let i = 0; i < TACTICAL_CORNERS.length; i++) {
        const c = TACTICAL_CORNERS[i];
        const d = Math.hypot(c.x - bot.x, c.y - bot.y);
        if (d < 45 || d > 240) continue;
        if (isSectorRecentlyCleared("T", c.x, c.y, 120)) continue;
        const angToCorner = Math.atan2(c.y - bot.y, c.x - bot.x);
        if (Math.abs(normalizeAngle(angToCorner - travelAng)) > 1.05) continue;
        if (getMapLineOfSight(bot.x, bot.y, c.x, c.y)) {
            nearChokeAhead = true;
            break;
        }
    }
    if (!nearChokeAhead) {
        return forwardDest;
    }

    if (!bot.tOpenWeaveState) {
        bot.tOpenWeaveState = {
            phase: ((bot.id || 1) * 1.7) % (Math.PI * 2),
            dir: ((bot.id || 0) % 2 === 0) ? 1 : -1
        };
    }

    const st = bot.tOpenWeaveState;
    st.phase += dt * 3.1;

    // Project smoothly along travelAng past arriveRadius (52px) so speed stays continuous while crosshair pre-aims the corner
    const fwdX = Math.cos(travelAng);
    const fwdY = Math.sin(travelAng);
    const rightX = Math.cos(travelAng + Math.PI / 2);
    const rightY = Math.sin(travelAng + Math.PI / 2);

    const forwardStep = Math.min(distToGoal, 102);
    const latOffset = Math.sin(st.phase) * 20 * st.dir;
    const candX = Math.max(60, Math.min(MAP.width - 60, bot.x + fwdX * forwardStep + rightX * latOffset));
    const candY = Math.max(60, Math.min(MAP.height - 60, bot.y + fwdY * forwardStep + rightY * latOffset));

    const clearStep = !checkWallCollision(candX, candY, bot.radius + 5) &&
        hasBodyClearance(bot.x, bot.y, candX, candY, bot.radius + 3) &&
        !world.firePatches.some(f => f.life > 0.45 && Math.hypot(f.x - candX, f.y - candY) < f.radius + bot.radius + 14);

    if (!clearStep) {
        return forwardDest;
    }

    return { x: candX, y: candY, isMeasuredWeave: true };
}

// Finds an open rear/flank corridor (>= 135px clear) for brief 260ms shoulder-checks while holding smoke
function getSmokeRearCheckAngle(bot, smokeWatchAngle) {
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
// Checks if open walkable ground lets the bot smoothly skirt around the outside of a smoke toward fallbackDest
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
        // Confirm skirting actually makes progress around the smoke rather than dead-ending behind a wall
        if (Math.hypot(cand.x - goalDest.x, cand.y - goalDest.y) < Math.hypot(bot.x - goalDest.x, bot.y - goalDest.y) + 65) {
            bot._smokeSkirtSide = sideSign;
            bot._smokeSkirtSideUntil = world.gameTime + 2.4;
            return cand;
        }
    }
    return null;
}
// Locks a bot's smoke reaction (REROUTE, WALL_AD, or OPEN_WASD) with hysteresis so head turns never cause movement jitter
function updateSmokeHoldController(bot, smokeCluster, fallbackDest, options, dt) {
    const {
        canPushThrough,
        isFriendlyOrCleared,
        hasHigherPriorityCue,
        roundElapsed,
        isUnarmedC4Carrier
    } = options;

    // Never lock a bot onto a smoke edge inside/near spawn or early T Garden exits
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

    // Release immediately if the smoke is gone, no longer blocks our path, or our hold/skirt window finished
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

        // Passive defenders stay dry and rotate to an unsmoked angle instead of blindly committing into smoke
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
    
            // 1. Pre-plant T Binary Smoke Policy: Fast Coordinated Break vs. Instant Angle Switch / Site Pivot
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
                    // Dangerous smoke: flag immediately for macro site pivot and switch angles without stalling at the rim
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
                    // Breakable smoke: pop-flash through far rim if available, sync nearby Ts briefly, then fan-out break!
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
    
                    // Shared per-cluster sync window (~0.42s max) so 2+ Ts pop out together on split left/right vectors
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
    
                    // Wait <= 0.44s for flash pop or partner arrival before exploding through
                    customHoldDur = Math.max(0.20, Math.min(0.55, (world.tSmokeBreakSync.readyAt - world.gameTime) + 0.08));
                }
            }

            const isPassiveCTSmokeHold = bot.team === "CT" && !c4State.isPlanted &&
            !(bot.committedRotateSite && world.gameTime < (bot.committedRotateUntil || 0) && !bot.hasReachedAssignedSite);

        // 2. If open walkable space exists around the outside of the smoke, skirt cleanly around it (skip for CT site anchors holding exits)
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

        // Optional pop-flash once before pushing/holding an uncleared enemy smoke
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

        // Pre-plant CTs hold calm exit-watch angles (4.8-6.4s); attackers/retakers use tight sync windows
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

    // Detect if the held smoke is about to fade (<= 2.4s left) -> hold dead-steady pre-aiming the clearing lane
    const heldCloud = world.smokeClouds.find(c =>
        c.life > 0.35 && Math.hypot(c.x - st.clusterX, c.y - st.clusterY) <= (st.clusterRadius + 75)
    );
    const smokeFadingSoon = Boolean(heldCloud && heldCloud.life <= 2.4);

    // Brief 260ms rear shoulder-check; suppressed while pre-aiming a fading smoke or when front cues exist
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

    // Calm CS edge-hold: post steadily on cover outside smoke, shifting once every 2.2-3.4s instead of frantic A-D jiggling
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

// Calm in-smoke shift-walk: replaces frantic A-D jitter when staying inside smoke, watching likely enemy angles
function updateInSmokeStealthPlan(bot, smokeCloud, fallbackLookAngle, dt) {
    if (!bot || !smokeCloud) return null;

    // 1. Pick the most likely potential enemy angle to watch from inside the smoke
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
        // Aim toward the nearest enemy-side corner/choke outside the smoke, or planted C4 / enemy half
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

    // 2. Slow, deliberate shift-walk repositioning inside the smoke (move 35-75px -> pause 1.2-2.2s -> repeat)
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
        // Pick a calm nearby point still comfortably inside the smoke cloud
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

function isSegmentObscuredBySmoke(x1, y1, x2, y2) {
    const dist = Math.hypot(x2 - x1, y2 - y1);
    const steps = Math.max(1, Math.ceil(dist / 36));
    for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const margin = i === 0 ? 12 : 8;
        if (isInsideSmoke(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, margin)) {
            return true;
        }
    }
    return false;
}

// Estimates seconds until mutual line-of-sight/fire contact (0s if already exposed in LOS; higher if behind wall cover)
function estimateTargetContactTime(bot, target) {
    const dist = Math.hypot(target.x - bot.x, target.y - bot.y);
    const hasDirectLOS = getMapLineOfSight(bot.x, bot.y, target.x, target.y);
    if (hasDirectLOS) {
        // Immediate sightline: factor in turn time needed to bring crosshair onto target
        const aimAng = Math.atan2(target.y - bot.y, target.x - bot.x);
        const turnTime = Math.abs(normalizeAngle(aimAng - bot.angle)) / 10.5;
        return turnTime + (dist / 2400);
    }

    // Behind a wall: estimate time for the closer player to step out around the intervening corner
    const apex = getCornerPeekPrefireTarget(bot, target.x, target.y, target.vx || 0, target.vy || 0);
    const cornerDist = apex
        ? Math.min(Math.hypot(apex.x - bot.x, apex.y - bot.y), Math.hypot(apex.x - target.x, apex.y - target.y))
        : dist * 0.5;
    const closingSpeed = Math.max(135, Math.hypot(target.vx || 0, target.vy || 0), 185);
    return (cornerDist / closingSpeed) + 0.35;
}

function getTargetApproachabilityScore(bot, target) {
    if (!target || target.isDead) return -Infinity;
    const dist = Math.hypot(target.x - bot.x, target.y - bot.y);
    const contactTime = estimateTargetContactTime(bot, target);
    // Prioritize fastest expected contact time so open threats outrank enemies tucked behind walls
    let score = -contactTime * 210 - dist * 0.25;

    // 1. Visibility & Smoke Clarity: Sixth Sense gives exact enemy position through smoke (treat as open area)
    const sixthSenseRevealed = isTeamSixthSenseActive(bot.team) && !target.isApocalypseClone;
    const targetInSmoke = !sixthSenseRevealed && isInsideSmoke(target.x, target.y, 12);
    const smokeObscuringLine = !sixthSenseRevealed && !targetInSmoke && isSegmentObscuredBySmoke(bot.x, bot.y, target.x, target.y);
    if (targetInSmoke) {
        score -= (dist < 95) ? 140 : 420;
    } else if (smokeObscuringLine) {
        score -= 260;
    } else {
        score += 180;
    }

    // 2. Direct Line of Sight (unblocked by walls)
    const hasDirectLOS = getMapLineOfSight(bot.x, bot.y, target.x, target.y);
    score += hasDirectLOS ? 160 : -260;

    // 3. Fire-Free Approach (penalize targets standing inside or directly behind Molotov flames)
    const midX = (bot.x + target.x) * 0.5;
    const midY = (bot.y + target.y) * 0.5;
    const blockedByFire = world.firePatches.some(f =>
        f.life > 0.45 && (
            Math.hypot(f.x - target.x, f.y - target.y) < (f.radius + 24) ||
            Math.hypot(f.x - midX, f.y - midY) < (f.radius + 16)
        )
    );
    if (blockedByFire) score -= 175;

    // 4. Tactical Exposure & Immediate Threat
    if (bot.lastHitBy === target && (world.gameTime - bot.lastHitTime < 1.2)) {
        score += 190;
    }
    if ((target.blindTimer || 0) > 0.35) {
        score += 175;
    }
    if (target.isReloading || (target.equipTimer || 0) > 0.12 || target.activeSlot === 3 || (target.activeSlot >= 4 && target.activeSlot <= 8)) {
        score += 85;
    }
    if (target.hasC4) {
        score += 65;
    }

    return score;
}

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

// Returns the locked forward threat angle when trading, chasing a recent sighting, or watching a teammate's killer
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
function resolveSoundContactPoint(bot, threatX, threatY, vx = 0, vy = 0, maxContactPathDist = 760) {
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

    // Sound is separated by a long wall/wrap with no coming contact -> do not stare into the wall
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

function getActiveGazeHoldAngle(bot) {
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

                // Only override head angle with a real visible line/corner seam — never stare into a solid wall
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

    // Never turn backward away from a live front trade, recent sighting, or witnessed teammate death unless hit or hearing close flank steps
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

    // Reuse previously chosen open ray until its clearance drops below 65px or desiredAngle shifts sharply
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

        // If a bullet passes close down an open >= 860px corridor with no visible enemy, flag long-range fire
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
function smoothRotateBotAngle(bot, targetAngle, speed = 10.0, dt = 0.0166, maxRate = 8.5, snapUrgent = false) {
    if (!Number.isFinite(targetAngle)) return bot.angle;
    const effDt = Math.min(0.05, Math.max(0.001, dt || 0.0166));
    const current = normalizeAngle(bot.angle);
    const diff = normalizeAngle(targetAngle - current);

    // Zero out stale spring velocity after gunplay or other direct angle controllers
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

    // Holding a tight crossfire, smoke edge, active pre-aim, or approaching/entering a site: micro-drift only (no 45° glances away)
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
        // Keep glances tight while moving (<= 45°) so bots never blind their 70° vision cone to enemies in front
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

    // Subtle organic mouse hand drift (±6°) while holding/tracking primaryAngle
    const seed = (bot.id || 1) * 1.91;
    const handDrift = (
        Math.sin(world.gameTime * 1.55 + seed) * 0.65 +
        Math.sin(world.gameTime * 0.72 + seed * 1.7) * 0.35
    ) * 0.105;
    return normalizeAngle(primaryAngle + handDrift);
}
function getUrgentNearbySound(bot, maxRange = 260, maxAge = 0.85) {
    if (!bot || bot.isDead) return null;
    const sound = bot.lastHeardSound;
    if (!sound || !Number.isFinite(sound.time)) return null;

    const age = world.gameTime - sound.time;
    if (age < 0 || age > maxAge) return null;

    // Ignore sounds made by the bot's own team
    if (sound.shooter && (!sound.shooter.isDead && sound.shooter.team === bot.team)) return null;

    // Ignore harmless CT courtyard mid-spam when no real threat exists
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
   AI LIFECYCLE & STAGE HELPERS
   ========================================================================== */
function decayBotTimers(bot, dt) {
    if (bot.equipTimer > 0) bot.equipTimer = Math.max(0, bot.equipTimer - dt);
    if (bot.targetLockTimer > 0) bot.targetLockTimer -= dt;
    if (bot.knifeLockTimer > 0) bot.knifeLockTimer -= dt;
    if (bot.awpBlindShotCooldown > 0) bot.awpBlindShotCooldown -= dt;
    if ((bot.smokeSpamCooldown || 0) > 0) bot.smokeSpamCooldown = Math.max(0, bot.smokeSpamCooldown - dt);
    if (bot.utilitySearchCooldown > 0) bot.utilitySearchCooldown -= dt;
    if (bot.utilityLookLockTimer > 0) bot.utilityLookLockTimer -= dt;
    if ((bot.awpBoltTimer || 0) > 0) {
        bot.awpBoltTimer = Math.max(0, bot.awpBoltTimer - dt);
        if (bot.awpBoltTimer <= 0) {
            bot.awpBoltActive = false;
            bot.awpCoverSpot = null;
        }
    }

    if (bot.combatCommitmentTimer > 0) {
        bot.combatCommitmentTimer -= dt;
        if (bot.combatCommitmentTimer <= 0 || (bot.lastCombatTarget && bot.lastCombatTarget.isDead)) {
            bot.combatCommitmentTimer = 0;
            bot.lastCombatTarget = null;
            bot.lastCombatTargetPos = null;
        }
    }

    if (bot.tradeTimer > 0) {
        bot.tradeTimer -= dt;
        if (bot.tradeTimer <= 0 || (bot.tradeTarget && bot.tradeTarget.isDead)) {
            bot.tradeTarget = null;
            bot.tradePartner = null;
            bot.tradeRoleIndex = 0;
            bot.tradeDeathPos = null;
            bot.tradeTimer = 0;
        }
    }

    if (bot.lastHeardSound && bot.lastHeardSound.shooter && bot.lastHeardSound.shooter.isDead) {
        bot.lastHeardSound = null;
    }
    if (bot.vulnerableTarget && (!bot.vulnerableTarget.target || bot.vulnerableTarget.target.isDead || (world.gameTime - bot.vulnerableTarget.time >= 2.2))) {
        bot.vulnerableTarget = null;
    }
}

function evaluateAntiFlashReflex(bot, dt) {
    if (bot.antiFlashTimer > 0) {
        bot.antiFlashTimer -= dt;
        return;
    }

    // Cannot visually spot incoming flashbangs if already flashed or vision is blocked by smoke
    if ((bot.blindTimer || 0) > 0.35 || isInsideSmoke(bot.x, bot.y, 8)) return;

    const incomingFlash = world.grenades.find(g =>
        g.type === "FLASH" && g.fuse > 0 && g.fuse <= 0.42 &&
        Math.hypot(g.x - bot.x, g.y - bot.y) < 480 &&
        !isInsideSmoke(g.x, g.y, 8) &&
        !isSegmentObscuredBySmoke(bot.x, bot.y, g.x, g.y) &&
        getMapLineOfSight(bot.x, bot.y, g.x, g.y)
    );
    if (!incomingFlash) return;

    const angleToFlash = Math.atan2(incomingFlash.y - bot.y, incomingFlash.x - bot.x);
    const flashDiff = Math.abs(normalizeAngle(angleToFlash - bot.angle));
    const reflexChance = (bot.archetype === "ENTRY" || bot.archetype === "AWPER" || bot.archetype === "SUPPORT") ? 0.85 : 0.68;
    if (flashDiff < Math.PI * 0.55 && rnd() < reflexChance) {
        bot.antiFlashAngle = normalizeAngle(angleToFlash + Math.PI);
        bot.antiFlashTimer = 0.42;
    }
}

function fuzzAcousticFootstep(bot) {
    if (!bot.lastHeardSound || (bot.lastHeardSound.type !== "footstep" && bot.lastHeardSound.type !== "ripple")) {
        return;
    }
    const s = bot.lastHeardSound;
    if (s.isApproximate || !s.shooter) return;

    const dist = Math.hypot(s.shooter.x - bot.x, s.shooter.y - bot.y);
    const occluded = !getMapLineOfSight(bot.x, bot.y, s.shooter.x, s.shooter.y) ||
        isInsideSmoke(bot.x, bot.y) ||
        isInsideSmoke(s.shooter.x, s.shooter.y);

    // Scale uncertainty with distance so close footsteps stay accurate and never jump behind the listener
    const distScale = Math.max(0.25, Math.min(1.0, dist / 380));
    const minR = (occluded ? 42 : 24) * distScale;
    const maxR = (occluded ? 115 : 75) * distScale;

    let resolvedX = s.shooter.x;
    let resolvedY = s.shooter.y;
    for (let attempt = 0; attempt < 6; attempt++) {
        const fuzzDist = minR + rnd() * Math.max(6, maxR - minR);
        const fuzzAng = rnd() * Math.PI * 2;
        const candX = s.shooter.x + Math.cos(fuzzAng) * fuzzDist;
        const candY = s.shooter.y + Math.sin(fuzzAng) * fuzzDist;
        if (!checkWallCollision(candX, candY, 12) &&
            getMapLineOfSight(s.shooter.x, s.shooter.y, candX, candY)) {
            resolvedX = candX;
            resolvedY = candY;
            break;
        }
    }

    s.x = resolvedX;
    s.y = resolvedY;
    s.isApproximate = true;
}

function processPassiveObjectiveEvents(bot) {
    if (bot.team === "CT" && c4State.isDropped && !c4State.ctSeenDropped) {
        if (isPointVisibleToBot(bot, c4State.dropX, c4State.dropY)) {
            c4State.ctSeenDropped = true;
            c4State.ctSeenRecovered = false;
            audio.announce("Bomb dropped", "CT");
            showAnnouncerBanner("CT RADIO", `${bot.name}: BOMB DROPPED!`, "CT");
        }
    }

    if (bot.team === "T" && c4State.isDropped && Math.hypot(c4State.dropX - bot.x, c4State.dropY - bot.y) < 45) {
        const witnessingCT = world.livingCT.find(b => b.isBot && isPointVisibleToBot(b, c4State.dropX, c4State.dropY));
        c4State.isDropped = false;
        c4State.c4Retriever = null;
        bot.hasC4 = true;
        c4State.carrier = bot;
        bot.squadGroup = "ALPHA";
        bot.tacticalOrder = null;
        bot.macroGoal = null;
        bot.utilityCoverRetreat = null;
        bot.smokeHoldState = null;
        bot.smokeBackoutHold = null;
        bot.tAttackPeekState = null;
        bot.preshootState = null;
        bot.tSiteGuardSlot = null;
        bot.tC4EscortSpot = null;
        bot._dropGrabWaitTimer = 0;
        bot.dynamicNodePlan = null;
        bot.planIndex = 0;
        bot.maxPlanIndex = 0;
        world.tPostDropRegroupUntil = world.gameTime + 6.0;
        // Clear stale drop-escort/reclaim caches on all T teammates so everyone regroups smoothly with the new carrier
        for (let mIdx = 0; mIdx < (world.livingT || []).length; mIdx++) {
            const mate = world.livingT[mIdx];
            if (!mate || mate === bot || !mate.isBot || mate.isDead) continue;
            mate.tC4EscortSpot = null;
            mate._dropGrabWaitTimer = 0;
            mate.dynamicNodePlan = null;
            mate.customMazeRoute = null;
            mate.customALaneRoute = null;
            mate.macroGoal = null;
            mate.tacticalOrder = null;
            mate.planIndex = 0;
            mate.maxPlanIndex = 0;
            mate.currentPath = [];
            mate._tCallerRoleLockUntil = 0;
        }
        bot.selectSlot(bot.primaryKey ? 1 : (bot.secondaryKey ? 2 : 3));
        if (world.tPendingDropPivotSite && matchState.roundTimer > 20.0) {
            const nextSite = world.tPendingDropPivotSite;
            world.tPendingDropPivotSite = null;
            const stratCandidates = Object.keys(T_STRATEGIES || {}).filter(k => T_STRATEGIES[k]?.targetSite === nextSite);
            if (stratCandidates.length > 0) {
                executeTRotation(stratCandidates[Math.floor(rnd() * stratCandidates.length)], "DROP RECOVER PIVOT", { silent: true });
            }
        } else {
            world.tPendingDropPivotSite = null;
        }
        audio.announce("Got the bomb", "T");
        showAnnouncerBanner("C4 RECOVERED", `${bot.name} RECOVERED THE BOMB!`, "T");
        if (witnessingCT) {
            c4State.ctSeenRecovered = true;
            c4State.ctSeenDropped = false;
            audio.announce("Bomb recovered", "CT");
            showAnnouncerBanner("CT RADIO", `${witnessingCT.name}: BOMB RECOVERED!`, "CT");
        }
    }

    if (bot.team === "CT" && !bot.hasReachedAssignedSite && bot.assignedCTStrat) {
        const strat = bot.assignedCTStrat;
        const routeFinished = bot.planIndex >= strat.route.length;
        if (bot.assignedDefenseSpot) {
            const distToSpot = Math.hypot(bot.assignedDefenseSpot.x - bot.x, bot.assignedDefenseSpot.y - bot.y);
            if (distToSpot < 55 || (routeFinished && distToSpot < 90)) bot.hasReachedAssignedSite = true;
        } else if (strat.type === "SITE") {
            const targetSite = (strat.site === "B") ? MAP.siteB : MAP.siteA;
            if (isInsideExpandedSite(bot.x, bot.y, targetSite) || routeFinished) bot.hasReachedAssignedSite = true;
        } else if (routeFinished) {
            bot.hasReachedAssignedSite = true;
        }
    }
}

function updateBaseAWPScope(bot, priorityEnemy) {
    if (bot.getEquippedKey() !== "AWP") {
        bot.isScoped = false;
        return;
    }
    if ((bot.awpBoltTimer || 0) > 0 || bot.isReloading) {
        bot.isScoped = false;
        return;
    }
    const awpEvoCfg = getBotAWPScopeConfig(bot);
    if (!priorityEnemy) {
        // Unscope proactively if a fresh enemy sound is inside the evolved close-range unscope radius
        const closeUnscopeDist = awpEvoCfg ? awpEvoCfg.unscopeCloseDist : 220;
        const closeEnemySound = bot.lastHeardSound &&
            (world.gameTime - bot.lastHeardSound.time < 1.6) &&
            (!bot.lastHeardSound.shooter || (!bot.lastHeardSound.shooter.isDead && bot.lastHeardSound.shooter.team !== bot.team)) &&
            Math.hypot(bot.lastHeardSound.x - bot.x, bot.lastHeardSound.y - bot.y) <= closeUnscopeDist;
        if (closeEnemySound) {
            bot.isScoped = false;
            return;
        }

        const nearlyStopped = Math.hypot(bot.vx || 0, bot.vy || 0) < 35;
        const checkAngle = (bot.desiredScopeLookAngle !== null && bot.desiredScopeLookAngle !== undefined)
            ? bot.desiredScopeLookAngle
            : bot.angle;
        const canHoldScoped = (bot.isHoldingCrossfire || bot.isPatrolling) &&
            nearlyStopped &&
            !isNearSpawn(bot.x, bot.y) &&
            hasAWPScopeLineClearance(bot, checkAngle);
        if (!canHoldScoped) {
            bot.isScoped = false;
        } else if (bot.isScoped) {
            bot.scopeLevel = getDesiredAWPScopeLevel(bot, checkAngle);
        }
    }
}

// DOOM Evolved Pre-Fire & Suspicion Probing: turns player hotAngles + fresh acoustic seams into disciplined bursts
function tryEvolvedSuspicionPrefire(bot, desiredLookAngle) {
    if (!bot || !bot.isBot || bot.isDead || !getDifficultyConfig().allowPrefire) return desiredLookAngle;
    if (isNearSpawn(bot.x, bot.y) || bot.isDefusing || bot.executePhase === "PLANT_LOCK" ||
        bot.isSilentWalking || bot.isReloading || bot.pendingUtilityThrow || (bot.equipTimer || 0) > 0) {
        return desiredLookAngle;
    }

    const wep = bot.getWeapon();
    if (!wep || wep.category === "sniper" || wep.category === "knife" ||
        wep.category === "grenade" || wep.category === "c4") {
        return desiredLookAngle;
    }

    const probeGene = getActivePrefireProbeTactic();
    if (!probeGene) return desiredLookAngle;

    const roundElapsed = 115 - (matchState.roundTimer || 0);
    if (roundElapsed < (bot.team === "T" ? 3.5 : 5.5)) return desiredLookAngle;

    const minClip = Math.max(6, Math.ceil((wep.clip || 30) * (probeGene.minClipRatio ?? 0.42)));
    if (bot.getCurrentClip() <= minClip) return desiredLookAngle;

    const emergentPrefire = evaluateEmergentAction(bot, 320) === 'PREFIRE_PROBE';
    const probeRange = probeGene.probeRange ?? 470;
    const forwardAxis = bot.forwardProgressAngle ?? bot.angle;

    // 1. Fair Intelligence Source A: Player repeat kill positions (hotAngles) from earlier rounds
    let candidate = null;
    let sourceTag = 'HOT_ANGLE';
    const hotTarget = getEvolvedHotAngleTarget(bot, probeRange, forwardAxis);
    if (hotTarget && !isSectorRecentlyCleared(bot.team, hotTarget.x, hotTarget.y, 125)) {
        candidate = hotTarget;
    }

    // 2. Fair Intelligence Source B: Fresh close enemy audio/gunfire corner seam (or emergent PREFIRE_PROBE rule)
    if (!candidate && bot.lastHeardSound && (world.gameTime - bot.lastHeardSound.time < 2.0) &&
        (!bot.lastHeardSound.shooter || (!bot.lastHeardSound.shooter.isDead && bot.lastHeardSound.shooter.team !== bot.team))) {
        const sDist = Math.hypot(bot.lastHeardSound.x - bot.x, bot.lastHeardSound.y - bot.y);
        const allowSoundProbe = emergentPrefire || (getBotRoundRoll(bot, 'soundProbe') <= (probeGene.soundProbeBias ?? 0.45));
        if (allowSoundProbe && sDist >= 85 && sDist <= probeRange &&
            !isSectorRecentlyCleared(bot.team, bot.lastHeardSound.x, bot.lastHeardSound.y, 120)) {
            candidate = { x: bot.lastHeardSound.x, y: bot.lastHeardSound.y, dist: sDist };
            sourceTag = 'SOUND_SEAM';
        }
    }

    if (!candidate) return desiredLookAngle;

    // Resolve exact aim point: direct LOS, penetrable wallbang, or corner seam lip opening onto the suspected spot
    const hasDirectLOS = getMapLineOfSight(bot.x, bot.y, candidate.x, candidate.y);
    let aimPt = { x: candidate.x, y: candidate.y };
    let canFireAtPt = hasDirectLOS || canBulletPenetrateTo(bot.x, bot.y, candidate.x, candidate.y, wep.piercingPower);

    if (!canFireAtPt) {
        const seamApex = getCornerPeekPrefireTarget(bot, candidate.x, candidate.y, 0, 0);
        if (seamApex && Math.hypot(seamApex.x - bot.x, seamApex.y - bot.y) <= probeRange &&
            getMapLineOfSight(bot.x, bot.y, seamApex.x, seamApex.y)) {
            aimPt = seamApex;
            canFireAtPt = true;
        }
    }
    if (!canFireAtPt) return desiredLookAngle;

    const aimAng = Math.atan2(aimPt.y - bot.y, aimPt.x - bot.x);
    const aimDist = Math.hypot(aimPt.x - bot.x, aimPt.y - bot.y);

    // Never fire through a teammate in front of our barrel
    const mates = bot.team === "CT" ? world.livingCT : world.livingT;
    const allyInLine = mates.some(m => {
        if (!m || m === bot || m.isDead) return false;
        const dMate = Math.hypot(m.x - bot.x, m.y - bot.y);
        if (dMate >= aimDist) return false;
        return Math.abs(normalizeAngle(Math.atan2(m.y - bot.y, m.x - bot.x) - aimAng)) < 0.24;
    });
    if (allyInLine) return desiredLookAngle;

    // Pre-aim the suspected spot cleanly (rewarding Expert reaction & crosshair alignment if enemy is there)
    bot.spotPeekPreAimUntil = world.gameTime + 0.50;
    const resolvedLook = desiredLookAngle ?? aimAng;

    const now = world.gameTime;
    const burstState = bot._evoProbeBurst;
    const continuingBurst = Boolean(
        burstState &&
        burstState.shotsLeft > 0 &&
        now < burstState.expiresAt &&
        Math.hypot(burstState.x - aimPt.x, burstState.y - aimPt.y) < 120
    );

    const cooldownSec = probeGene.probeCooldownSec ?? 2.0;
    if (!continuingBurst) {
        if ((now - (bot.lastPrefireTime || -99)) < cooldownSec) return resolvedLook;
        const prob = emergentPrefire ? Math.min(0.95, (probeGene.prefireChance ?? 0.50) + 0.25) : (probeGene.prefireChance ?? 0.50);
        if (rnd() > prob) {
            bot.lastPrefireTime = now - cooldownSec * 0.55; // Brief backoff so we don't re-roll 60x/sec
            return resolvedLook;
        }
        bot._evoProbeBurst = {
            x: aimPt.x,
            y: aimPt.y,
            shotsLeft: Math.max(1, Math.min(4, probeGene.burstShots ?? 2)),
            expiresAt: now + 0.65,
            sourceTag
        };
    }

    if (Math.abs(normalizeAngle(aimAng - bot.angle)) < 0.17) {
        const clipBefore = bot.getCurrentClip();
        bot.isPrefiringProbe = true;
        performAttack(bot, aimPt.x, aimPt.y, false);
        bot.isPrefiringProbe = false;
        if (bot.getCurrentClip() < clipBefore) {
            onEvoPrefireProbe(bot, bot._evoProbeBurst?.sourceTag || sourceTag);
            bot._evoProbeBurst.shotsLeft -= 1;
            if (bot._evoProbeBurst.shotsLeft <= 0) {
                bot.lastPrefireTime = now;
                bot._evoProbeBurst = null;
            }
        }
    }

    return aimAng;
}

// Checks if (px, py) is exposed to a previous-round AWP kill sightline during its recorded timing window (until smoked or cleared)
function getActiveAWPDangerMemoryThreat(bot, px = bot?.x, py = bot?.y, preWindowSec = 4.0) {
    if (!bot || c4State.isPlanted || bot.getEquippedKey?.() === "AWP") return null;
    const list = world.awpDangerMemory?.[bot.team];
    if (!Array.isArray(list) || list.length === 0) return null;

    const roundElapsed = Math.max(0, 115 - (matchState.roundTimer || 0));
    for (let i = 0; i < list.length; i++) {
        const spot = list[i];
        if (!spot || (spot.roundRoll ?? 0) >= (spot.smokeChance ?? 0)) continue;

        const winStart = Math.max(1.5, spot.roundElapsed - preWindowSec);
        const winEnd = spot.roundElapsed + 9.5;
        if (roundElapsed < winStart || roundElapsed > winEnd) continue;

        if (isSectorRecentlyCleared(bot.team, spot.awpX, spot.awpY, 130)) continue;
        if (isInsideSmoke(spot.smokeX, spot.smokeY, 24) ||
            isSegmentObscuredBySmoke(px, py, spot.awpX, spot.awpY)) {
            continue;
        }

        const nearVictimSpot = Math.hypot(px - spot.victimX, py - spot.victimY) <= 185;
        const exposedToAWP = getMapLineOfSight(px, py, spot.awpX, spot.awpY);
        if (nearVictimSpot || exposedToAWP) {
            return { x: spot.awpX, y: spot.awpY, spot };
        }
    }
    return null;
}

// Immediately breaks unsmoked >950px sightlines (e.g. Garden -> Site A or T Spawn -> Site B) by sprinting behind cover
function handleLongRangeSightlineEvade(bot, dt) {
    if (!bot || bot.isDead || isNearSpawn(bot.x, bot.y) || isInsideSmoke(bot.x, bot.y, 12)) return false;

    const now = world.gameTime;
    const isAWP = bot.getEquippedKey?.() === "AWP";
    const isChippedPrePlantCT = bot.team === "CT" && !c4State.isPlanted && !isAWP && (bot.health || 100) < 75;
    const evadeSightThreshold = isAWP ? 950 : (isChippedPrePlantCT ? 520 : 620);
    let threat = null;

    const s = bot.lastHeardSound;
    if (s && (s.type === "firing_trace" || s.type === "visual") &&
        (now - s.time) <= 2.2 &&
        (!s.shooter || (!s.shooter.isDead && s.shooter.team !== bot.team))) {
        const dS = Math.hypot(s.x - bot.x, s.y - bot.y);
        if (dS > evadeSightThreshold && getMapLineOfSight(bot.x, bot.y, s.x, s.y) && !isSegmentObscuredBySmoke(bot.x, bot.y, s.x, s.y)) {
            threat = { x: s.x, y: s.y };
        }
    }

    if (!threat && bot._longRangeFlybyThreat && now < bot._longRangeFlybyThreat.until) {
        const ft = bot._longRangeFlybyThreat;
        if (getMapLineOfSight(bot.x, bot.y, ft.x, ft.y) && !isSegmentObscuredBySmoke(bot.x, bot.y, ft.x, ft.y)) {
            threat = ft;
        }
    }

    if (!threat) {
        const farAWP = getDeducedAWPTarget(bot.team, bot.x, bot.y, 2400);
        if (farAWP && farAWP.dist > (isAWP ? 950 : 620) &&
            getMapLineOfSight(bot.x, bot.y, farAWP.x, farAWP.y) &&
            !isSegmentObscuredBySmoke(bot.x, bot.y, farAWP.x, farAWP.y)) {
            threat = { x: farAWP.x, y: farAWP.y };
        }
    }

    // Respect previous-round AWP kill timing: duck into cover until counter-smoke blooms or timing passes
    if (!threat && bot.team === "CT" && !c4State.isPlanted) {
        const memAWP = getActiveAWPDangerMemoryThreat(bot, bot.x, bot.y, 3.5);
        if (memAWP) {
            threat = { x: memAWP.x, y: memAWP.y };
        }
    }

    if (!threat) return false;

    // Remember this long sightline for 7.5s so area-control pockets don't step right back into it
    bot.longRangeAvoidThreat = { x: threat.x, y: threat.y, until: now + 7.5 };

    // Loaded AWPers can hold/counter-snipe via trySuperRangeClueReturnFire instead of ducking away
    if (bot.getEquippedKey?.() === "AWP" && bot.getCurrentClip() > 0 && (bot.awpBoltTimer || 0) <= 0 && !bot.isReloading) {
        return false;
    }

    // Release static Mid door spots / info-pushes exposed to this sightline so Priority 6G never walks back into the gap
    bot.isCTInfoPushing = false;
    bot.ctInfoPushRoute = null;
    if (bot.assignedMidSpot &&
        getMapLineOfSight(bot.assignedMidSpot.x, bot.assignedMidSpot.y, threat.x, threat.y) &&
        !isSegmentObscuredBySmoke(bot.assignedMidSpot.x, bot.assignedMidSpot.y, threat.x, threat.y)) {
        bot.assignedMidSpot = null;
    }

    // Only trigger a cover duck once per 2.8s window so advancing/rotating bots never bounce 1px in and out of a corner
    const activeDuck = bot._longRangeDuckCache && now < bot._longRangeDuckCache.until;
    if (!activeDuck && now >= (bot._longRangeDuckCooldownUntil || 0)) {
        bot._longRangeDuckCache = {
            pos: findTacticalCover(bot, threat.x, threat.y),
            tx: threat.x,
            ty: threat.y,
            until: now + 0.85
        };
        bot._longRangeDuckCooldownUntil = now + 2.8;
    }

    const coverPt = (bot._longRangeDuckCache && now < bot._longRangeDuckCache.until) ? bot._longRangeDuckCache.pos : null;
    const distCover = coverPt ? Math.hypot(coverPt.x - bot.x, coverPt.y - bot.y) : Infinity;
    const coverBreaksLOS = Boolean(
        coverPt &&
        distCover <= 280 &&
        !checkWallCollision(coverPt.x, coverPt.y, bot.radius + 1.5) &&
        !getMapLineOfSight(coverPt.x, coverPt.y, threat.x, threat.y)
    );

    if (coverBreaksLOS && distCover > 16) {
        bot.isSilentWalking = false;
        bot.isCrouching = false;
        bot.isPatrolling = false;
        bot.isHoldingCrossfire = false;
        bot.areaControlState = null;
        bot.forwardProgressAngle = Math.atan2(coverPt.y - bot.y, coverPt.x - bot.x);
        steerBotToDestination(bot, coverPt.x, coverPt.y, 205, dt, { stopRadius: 10, autoAim: false });
        updateBotHeadOrientation(bot, Math.atan2(threat.y - bot.y, threat.x - bot.x), true, true, dt);
        return true;
    }
    if (coverPt && distCover <= 16) {
        bot._longRangeDuckCache = null;
    }

    // No close LOS-breaking cover available: sprint across without shift-walking or crouching
    bot._longRangeSprintUntil = now + 1.2;
    bot.isFastCrossingAWP = true;
    bot.isSilentWalking = false;
    bot.isCrouching = false;
    return false;
}

// Fair 540-920px out-of-vision return fire using teammate mutual vision & fresh gunfire cues (no wallbang / no through-smoke)
function trySuperRangeClueReturnFire(bot, dt) {
    if (!bot || !bot.isBot || bot.isDead) return false;
    if (getDifficultyConfig().allowOutOfVisionFire === false) {
        bot._superRangeBurst = null;
        return false;
    }
    const sixthSenseActive = isTeamSixthSenseActive(bot.team);
    if (isNearSpawn(bot.x, bot.y) || bot.isDefusing || bot.executePhase === "PLANT_LOCK" ||
        bot.isReloading || bot.pendingUtilityThrow || bot.postThrowHoldState ||
        (bot.blindTimer || 0) > 0.5 || (bot.equipTimer || 0) > 0 || (!sixthSenseActive && isInsideSmoke(bot.x, bot.y, 12))) {
        bot._superRangeBurst = null;
        return false;
    }

    const wepKey = bot.getEquippedKey?.();
    const isAWP = wepKey === "AWP";
    const maxReturnDist = 2400;
    // Only AWPs take stationary 540+px return shots; rifles/SMGs/pistols take cover or close the distance instead
    if (!isAWP) {
        bot._superRangeBurst = null;
        return false;
    }
    if (isAWP && ((bot.awpBoltTimer || 0) > 0 || bot.getCurrentClip() <= 0)) {
        bot._superRangeBurst = null;
        return false;
    }
    if (!isAWP && bot.getCurrentClip() <= 6) {
        bot._superRangeBurst = null;
        return false;
    }

    const now = world.gameTime;
    const enemyTeam = bot.team === "CT" ? world.livingT : world.livingCT;
    if (!enemyTeam || enemyTeam.length === 0) return false;

    // 1. Gather best fair 540-920px clue (teammate mutual vision > visible smoke spark > fresh enemy gunfire trace)
    let target = null;
    let bestScore = -Infinity;

    const intelMap = bot.team === "CT" ? world.sharedEnemyIntelCT : world.sharedEnemyIntelT;
    for (const id in (intelMap || {})) {
        const intel = intelMap[id];
        if (!intel || !intel.enemy || intel.enemy.isDead || intel.isSpotCleared) continue;
        const age = now - intel.time;
        if (age > 1.25) continue;
        const ix = intel.x !== undefined ? intel.x : intel.enemy.x;
        const iy = intel.y !== undefined ? intel.y : intel.enemy.y;
        const d = Math.hypot(ix - bot.x, iy - bot.y);
        if (d < 540 || d > maxReturnDist) continue;
        if (bot.team === "T" && !c4State.isPlanted && isTSideLaneDistraction(bot, { x: ix, y: iy })) continue;
        const isSixthSenseIntel = Boolean(intel.fromSixthSense || (sixthSenseActive && !intel.enemy.isApocalypseClone));
        const isSmokeSparkIntel = Boolean(intel.fromSmokeSpark);
        if (!isSixthSenseIntel && !isSmokeSparkIntel && (isInsideSmoke(ix, iy, 12) || isSegmentObscuredBySmoke(bot.x, bot.y, ix, iy))) continue;
        if (!getMapLineOfSight(bot.x, bot.y, ix, iy)) continue;

        const score = (isSixthSenseIntel ? 260 : (isSmokeSparkIntel ? 185 : 200)) - age * 60 - d * 0.08;
        if (score > bestScore) {
            bestScore = score;
            target = {
                x: ix,
                y: iy,
                dist: d,
                spread: isSixthSenseIntel ? 0 : (isSmokeSparkIntel ? 34 : 14),
                sourceTag: isSixthSenseIntel ? "SIXTH_SENSE_EXACT" : (isSmokeSparkIntel ? "SMOKE_SPARK_920" : "MUTUAL_VISION_920")
            };
        }
    }

    // Visual gunfire sparks inside smoke (540-920px, clear wall LOS only)
    const sparks = world.smokeFireSparks || [];
    for (let i = 0; i < sparks.length; i++) {
        const sp = sparks[i];
        if (!sp || (sp.shooter && (sp.shooter.isDead || sp.shooter.team === bot.team))) continue;
        const age = sp.age ?? (sp.lastShotTime !== undefined ? (now - sp.lastShotTime) : 0);
        if (age > 0.85) continue;
        const d = Math.hypot(sp.x - bot.x, sp.y - bot.y);
        if (d < 540 || d > maxReturnDist) continue;
        if (bot.team === "T" && !c4State.isPlanted && isTSideLaneDistraction(bot, { x: sp.x, y: sp.y })) continue;
        if (!getMapLineOfSight(bot.x, bot.y, sp.x, sp.y)) continue;

        const score = 190 - age * 70 - d * 0.08;
        if (score > bestScore) {
            bestScore = score;
            target = { x: sp.x, y: sp.y, dist: d, spread: 34, sourceTag: "SMOKE_SPARK_920" };
        }
    }

    if (!target && bot.lastHeardSound && (now - bot.lastHeardSound.time) <= 1.0) {
        const s = bot.lastHeardSound;
        const isSmokeSparkCue = s.type === "smoke_spark";
        const isGun = s.type === "firing_trace" || s.type === "visual" || isSmokeSparkCue;
        const validShooter = !s.shooter || (!s.shooter.isDead && s.shooter.team !== bot.team);
        if (isGun && validShooter && !isHarmlessCourtyardMidSpam(bot, s.x, s.y, s.type)) {
            const d = Math.hypot(s.x - bot.x, s.y - bot.y);
            const smokeClear = isSmokeSparkCue || (!isInsideSmoke(s.x, s.y, 12) && !isSegmentObscuredBySmoke(bot.x, bot.y, s.x, s.y));
            if (d >= 540 && d <= maxReturnDist &&
                !(bot.team === "T" && !c4State.isPlanted && isTSideLaneDistraction(bot, { x: s.x, y: s.y })) &&
                smokeClear &&
                getMapLineOfSight(bot.x, bot.y, s.x, s.y)) {
                target = {
                    x: s.x,
                    y: s.y,
                    dist: d,
                    spread: isSmokeSparkCue ? 34 : 28,
                    sourceTag: isSmokeSparkCue ? "SMOKE_SPARK_920" : "GUNFIRE_CUE_920"
                };
            }
        }
    }

    if (!target) {
        bot._superRangeBurst = null;
        return false;
    }

    const baseAng = Math.atan2(target.y - bot.y, target.x - bot.x);
    const mates = bot.team === "CT" ? world.livingCT : world.livingT;
    const allyInLine = mates.some(m => {
        if (!m || m === bot || m.isDead) return false;
        const dMate = Math.hypot(m.x - bot.x, m.y - bot.y);
        if (dMate >= target.dist) return false;
        return Math.abs(normalizeAngle(Math.atan2(m.y - bot.y, m.x - bot.x) - baseAng)) < 0.20;
    });
    if (allyInLine) {
        bot._superRangeBurst = null;
        return false;
    }

    // 2. Manage disciplined SUPER-range burst state & cooldown
    const activeBurst = bot._superRangeBurst;
    const continuing = Boolean(
        activeBurst &&
        activeBurst.shotsLeft > 0 &&
        now < activeBurst.expiresAt &&
        Math.hypot(activeBurst.x - target.x, activeBurst.y - target.y) < 150
    );

    if (!continuing) {
        if (now < (bot._superRangeCooldownUntil || 0)) return false;
        const superMicro = getBotMicroGenes(bot, target.dist);
        const shots = isAWP ? 1 : Math.max(1, Math.min(3, superMicro?.burstCap ?? 2));
        const fuzzAng = rnd() * Math.PI * 2;
        const fuzzDist = rnd() * target.spread;
        bot._superRangeBurst = {
            x: target.x + Math.cos(fuzzAng) * fuzzDist,
            y: target.y + Math.sin(fuzzAng) * fuzzDist,
            shotsLeft: shots,
            sourceTag: target.sourceTag,
            expiresAt: now + (isAWP ? 0.65 : 0.34)
        };
    }

    const b = bot._superRangeBurst;
    const aimAng = Math.atan2(b.y - bot.y, b.x - bot.x);
    bot.isPatrolling = false;
    bot.isSilentWalking = false;
    bot.isCrouching = false;
    bot.spotPeekPreAimUntil = now + 0.55;
    bot.angle = smoothRotateBotAngle(bot, aimAng, isAWP ? 14.5 : 13.5, dt, 13.0, true);

    const alignTolPre = isAWP ? 0.08 : 0.14;
    if (isAWP || Math.abs(normalizeAngle(aimAng - bot.angle)) < alignTolPre) {
        brakeBot(bot, dt);
    } else {
        const perpStrafe = normalizeAngle(aimAng + ((bot.counterStrafeDir || 1) * (Math.PI / 2)));
        if (!checkWallCollision(bot.x + Math.cos(perpStrafe) * 26, bot.y + Math.sin(perpStrafe) * 26, bot.radius + 2)) {
            moveBotWithSliding(bot, perpStrafe, 165, dt, false);
        } else {
            brakeBot(bot, dt);
        }
    }

    if (isAWP) {
        bot.isScoped = true;
        bot.scopeLevel = 2;
    }

    const alignTol = isAWP ? 0.08 : 0.14;
    const nearlyStopped = Math.hypot(bot.vx || 0, bot.vy || 0) < 45;
    if (nearlyStopped && Math.abs(normalizeAngle(aimAng - bot.angle)) < alignTol &&
        hasBotMuzzleShotClearance(bot, b.x, b.y)) {
        const clipBefore = bot.getCurrentClip();
        bot.isPrefiringProbe = true;
        performAttack(bot, b.x, b.y, false);
        bot.isPrefiringProbe = false;
        if (bot.getCurrentClip() < clipBefore) {
            onEvoPrefireProbe(bot, b.sourceTag);
            b.shotsLeft -= 1;
            if (b.shotsLeft <= 0) {
                bot._superRangeBurst = null;
                bot._superRangeCooldownUntil = now + (isAWP ? 2.2 : 1.35);
            }
        }
    }

    return true;
}

const PRESHOOT_AUTO_WEAPONS = new Set(["AK47", "M4A1", "MP5", "VECTOR"]);

// Gathers dangerous/suspicious spots from THIS round first (where enemies killed teammates), then repeat hot spots
// Returns true when the bot is actively swinging/committing to engage a known enemy location
function botWantsToEngageLocation(bot, x, y, isDirectLiveCue = false) {
    if (!bot) return false;
    if (bot.tradeTarget && !bot.tradeTarget.isDead && (bot.tradeTimer || 0) > 0) return true;
    if (bot.vulnerableTarget && bot.vulnerableTarget.target && !bot.vulnerableTarget.target.isDead) return true;
    if (bot.macroGoal && (bot.macroGoal.type === "SUPPORT" || bot.macroGoal.type === "SOUND")) return true;
    if (bot.isPostPlantSupportSwing) return true;
    if (bot.tacticalOrder && (bot.tacticalOrder.role === "FLANK_PINCH" || bot.tacticalOrder.role === "DEAD_AREA_PINCH")) return true;

    const d = Math.hypot(x - bot.x, y - bot.y);
    // Attacking Ts & retaking CTs actively swing known enemy locations on their push/retake
    if ((bot.team === "T" && !c4State.isPlanted) || (bot.team === "CT" && c4State.isPlanted)) {
        return true;
    }
    // Defenders engage when the enemy is close inside/entering their zone or already fighting
    return isDirectLiveCue && d <= 360;
}

// Gathers BOTH live engagement targets (when bot knows enemy location & wants to swing) AND dangerous round spots
function findPreshootSuspiciousTarget(bot) {
    if (!bot || bot.isDead) return null;
    const team = bot.team;
    const now = world.gameTime;
    const forwardAxis = bot.forwardProgressAngle ?? bot.angle;
    const candidates = [];

    const addCand = (x, y, baseChance, priority, sourceTag, isActiveEngage = false) => {
        if (!Number.isFinite(x) || !Number.isFinite(y)) return;
        const d = Math.hypot(x - bot.x, y - bot.y);
        const minDist = isActiveEngage ? 60 : 105;
        if (d < minDist || d > 540) return;
        if (c4State.isPlanted && Math.hypot(x - c4State.plantX, y - c4State.plantY) > 850) return;
        if (!isActiveEngage && isSectorRecentlyCleared(team, x, y, 125)) return;
        if (!isTeamSixthSenseActive(team) && (isInsideSmoke(x, y, 12) || isSegmentObscuredBySmoke(bot.x, bot.y, x, y))) return;
        if (!isActiveEngage && bot.team === "T" && !c4State.isPlanted && isTSideLaneDistraction(bot, { x, y })) return;

        // Avoid turning backward for static spots; allow wide turns for active engagement targets
        const ang = Math.atan2(y - bot.y, x - bot.x);
        const maxTurnCone = isActiveEngage ? 2.45 : 1.55;
        if (Math.abs(normalizeAngle(ang - forwardAxis)) > maxTurnCone && d > 260) return;

        const key = `${Math.round(x / 80)}_${Math.round(y / 80)}`;
        if (bot._preshootEvaluated?.[key] && now < bot._preshootEvaluated[key]) return;

        const existing = candidates.find(c => Math.hypot(c.x - x, c.y - y) < 100);
        if (existing) {
            if (priority > existing.priority) {
                existing.x = x;
                existing.y = y;
                existing.dist = d;
                existing.baseChance = baseChance;
                existing.priority = priority;
                existing.sourceTag = sourceTag;
                existing.isActiveEngage = isActiveEngage;
                existing.key = key;
            }
            return;
        }
        candidates.push({ x, y, dist: d, baseChance, priority, sourceTag, isActiveEngage, key });
    };

    // === LIVE ENGAGEMENT TARGETS (Bot has enemy location and wants to swing/engage) ===

    // A. Active trade-frag swing on a teammate's killer
    if (bot.tradeTarget && !bot.tradeTarget.isDead && (bot.tradeTimer || 0) > 0) {
        addCand(bot.tradeTarget.x, bot.tradeTarget.y, 0.78, 155, "TRADE_ENGAGE", true);
    }

    // B. Pushing a vulnerable enemy (heard reloading or dry-firing)
    if (bot.vulnerableTarget?.target && !bot.vulnerableTarget.target.isDead && (now - bot.vulnerableTarget.time) < 2.2) {
        const vt = bot.vulnerableTarget.target;
        addCand(vt.x, vt.y, 0.76, 150, "VULNERABLE_ENGAGE", true);
    }

    // C. Re-peeking a recently seen enemy who just ducked behind cover
    if (bot.lastSeenEnemyPos && (!bot.lastSeenEnemy || !bot.lastSeenEnemy.isDead)) {
        const seenAge = now - bot.lastSeenEnemyPos.time;
        if (seenAge >= 0.20 && seenAge <= 3.5 &&
            botWantsToEngageLocation(bot, bot.lastSeenEnemyPos.x, bot.lastSeenEnemyPos.y, true)) {
            addCand(bot.lastSeenEnemyPos.x, bot.lastSeenEnemyPos.y, 0.70, 142, "REPEEK_ENGAGE", true);
        }
    }

    // D. Active squad fight & fatal distress calls (both fatal and live fighting calls)
    const signals = world.squadHelpSignals || [];
    for (let i = 0; i < signals.length; i++) {
        const sig = signals[i];
        if (!sig || sig.team !== team) continue;
        const maxSigAge = sig.isFatalCall ? 16.0 : 4.2;
        if ((now - sig.time) > maxSigAge || (sig.attacker && sig.attacker.isDead)) continue;
        const pos = sig.approxPos || sig.enemyPos;
        if (!pos) continue;
        const activeEngage = !sig.isFatalCall || (now - sig.time) <= 4.5;
        if (!sig.isFatalCall && !botWantsToEngageLocation(bot, pos.x, pos.y, true)) continue;
        addCand(
            pos.x, pos.y,
            sig.isFatalCall ? 0.66 : 0.68,
            sig.isFatalCall ? 128 : 132,
            sig.isFatalCall ? "FATAL_CALL" : "FIGHT_CALL",
            activeEngage
        );
    }

    // E. Recent shared team sightings (both pre-plant swings and post-plant retakes/defense)
    const intelMap = team === "CT" ? world.sharedEnemyIntelCT : world.sharedEnemyIntelT;
    for (const id in (intelMap || {})) {
        const intel = intelMap[id];
        if (!intel || !intel.enemy || intel.enemy.isDead || intel.isSpotCleared) continue;
        if ((now - intel.time) > 5.5) continue;
        const ix = intel.x !== undefined ? intel.x : intel.enemy.x;
        const iy = intel.y !== undefined ? intel.y : intel.enemy.y;
        const freshEngage = (now - intel.time) <= 3.0 && botWantsToEngageLocation(bot, ix, iy, true);
        addCand(ix, iy, freshEngage ? 0.68 : (c4State.isPlanted ? 0.62 : 0.50), freshEngage ? 130 : 108, "TEAM_INTEL", freshEngage);
    }

    // F. Close enemy gunfire or footsteps around a corner when the bot wants to engage
    if (bot.lastHeardSound && (!bot.lastHeardSound.shooter || (!bot.lastHeardSound.shooter.isDead && bot.lastHeardSound.shooter.team !== team))) {
        const s = bot.lastHeardSound;
        const sAge = now - s.time;
        const sDist = Math.hypot(s.x - bot.x, s.y - bot.y);
        const isGun = s.type === "firing_trace" || s.type === "visual";
        const isFreshCloseAudio = (isGun && sAge <= 2.4 && sDist <= 460) ||
            (!isGun && sAge <= 1.6 && sDist <= 340);
        if (isFreshCloseAudio && !isHarmlessCourtyardMidSpam(bot, s.x, s.y, s.type) &&
            botWantsToEngageLocation(bot, s.x, s.y, isGun)) {
            addCand(s.x, s.y, isGun ? 0.62 : 0.54, isGun ? 122 : 112, "AUDIO_ENGAGE", true);
        }
    }

    // === DANGEROUS / SUSPICIOUS ROUND SPOTS ===

    // 1. Spots where an enemy KILLED a teammate THIS round
    const hotzones = world.tacticalIntel?.killerHotzones?.[team] || [];
    for (let i = 0; i < hotzones.length; i++) {
        const hz = hotzones[i];
        if (!hz || isSpotTemporarilyCleared(hz)) continue;
        const killedThisRound = hz.lastKillRound === matchState.roundNumber || now < (hz.confirmedUntil || 0);
        if (killedThisRound) {
            addCand(hz.x, hz.y, 0.64, 120 + (hz.kills || 1) * 15, "ROUND_KILLER", false);
        } else if ((hz.kills || 0) >= 2) {
            addCand(hz.x, hz.y, 0.36, 65 + (hz.kills || 1) * 10, "REPEAT_HOTZONE", false);
        }
    }

    // 2. Repeated ballistic gunfire trace this round
    const traces = world.tacticalIntel?.ballisticTraces?.[team] || [];
    for (let i = 0; i < traces.length; i++) {
        const tr = traces[i];
        if (!tr || now >= tr.expiresAt || (tr.hits || 1) < 2) continue;
        addCand(tr.x, tr.y, 0.48, 85, "GUNFIRE_TRACE", false);
    }

    // 3. Recent teammate death zone
    const deathZones = world.tacticalIntel?.deathZones?.[team] || [];
    for (let i = 0; i < deathZones.length; i++) {
        const dz = deathZones[i];
        if (!dz || dz.cleared || now >= dz.expiresAt) continue;
        addCand(dz.x, dz.y, 0.44, 78, "DEATH_ZONE", false);
    }

    // 4. Post-plant T marked CT retake spots from this round
    if (c4State.isPlanted && team === "T") {
        const pSite = c4State.plantSite === "B" ? "B" : "A";
        const retakeSpots = world.tPostPlantRetakeMemory?.spots?.[pSite] || [];
        for (let i = 0; i < retakeSpots.length; i++) {
            const sp = retakeSpots[i];
            if (!sp || now < (sp.clearedUntil || 0)) continue;
            if (sp.round === matchState.roundNumber && (now - sp.time) <= 14.0) {
                addCand(sp.x, sp.y, 0.56, 98, "RETAKE_SPOT", false);
            }
        }
    }

    // 4B. CT post-plant remembered T spots (symmetric to T retake spots)
    if (c4State.isPlanted && team === "CT") {
        const pSite = c4State.plantSite === "B" ? "B" : "A";
        const ctRemembered = getCTPostPlantRememberedSpots(bot, pSite, 760);
        for (let i = 0; i < ctRemembered.length; i++) {
            const sp = ctRemembered[i];
            addCand(sp.x, sp.y, 0.56, 98 + Math.min(20, sp.weight * 5), "CT_HOLD_SPOT", false);
        }
    }

    // 4C. Caller marked threats, deduced AWP nests & suspicion memory
    if (team === "T") {
        const marked = getTMarkedThreats();
        for (let i = 0; i < marked.length; i++) {
            const m = marked[i];
            addCand(m.x, m.y, m.confirmed ? 0.66 : 0.52, m.confirmed ? 124 : 96, "CALLER_MARKED", Boolean(m.confirmed));
        }
    }
    const deducedAWP = getDeducedAWPTarget(team, bot.x, bot.y, 540);
    if (deducedAWP) {
        addCand(deducedAWP.x, deducedAWP.y, 0.60, 118, "DEDUCED_AWP", true);
    }
    const susMemSpot = getRelevantSuspiciousSpot(bot);
    if (susMemSpot) {
        addCand(susMemSpot.x, susMemSpot.y, 0.48, 86, "SUSPICION_SPOT", false);
    }

    // 5. DOOM+ evolved player repeat hotAngles & cross-game persistent danger spots
    const evoHot = getEvolvedHotAngleTarget(bot, 520, forwardAxis);
    if (evoHot) {
        addCand(evoHot.x, evoHot.y, 0.44, 76 + (evoHot.count || 1) * 8, "EVO_HOT_ANGLE", false);
    }
    const phase = c4State.isPlanted ? "POST_PLANT" : "PRE_PLANT";
    const crossGameDangers = getPersistentDangerSpotsForBot(bot, phase, 540);
    for (let i = 0; i < crossGameDangers.length; i++) {
        const sd = crossGameDangers[i];
        addCand(sd.x, sd.y, 0.44, 78 + Math.min(25, (sd.count || 1) * 8), "CROSS_GAME_DANGER", false);
    }

    if (candidates.length === 0) return null;
    candidates.sort((a, b) => (b.priority - b.dist * 0.12) - (a.priority - a.dist * 0.12));
    return candidates[0];
}

// Explicit tactical decision: should this bot swing out & preshoot-spray, or clear normally?
function evaluatePreshootDecision(bot, target) {
    if (!bot || !target) return { commit: false };

    const spotProfile = getEvoPrefireSpotProfile(bot, target.x, target.y);
    const probeGene = getActivePrefireProbeTactic();
    const wep = bot.getWeapon();
    const clipRatio = (bot.getCurrentClip?.() || 0) / Math.max(1, wep?.clip || 30);

    let prob = target.baseChance;

    // Archetype & tactical context modifiers
    if (bot.archetype === "ENTRY") prob += 0.14;
    else if (bot.archetype === "SUPPORT") prob += 0.04;
    else if (bot.archetype === "ANCHOR") prob -= 0.10;

    if ((bot.health || 100) < 50) prob -= 0.20;
    else if ((bot.health || 100) >= 85 && clipRatio >= 0.70) prob += 0.08;

    const hasClearUtil = Boolean(bot.hasFlash || bot.hasHE || bot.hasMolotov);
    if (hasClearUtil && target.dist > 260) prob -= 0.12;
    else if (!hasClearUtil) prob += 0.10;

    // DOOM mode: pair preshoot decision with unified spotCounterplay (rotates to PREAIM/UTIL/SMOKE if preshoot gets punished)
    const cp = getEvoSpotCounterplay(bot, target.x, target.y);
    if (probeGene) {
        prob += ((probeGene.prefireChance ?? 0.50) - 0.50) * 0.45;
    }
    prob += spotProfile.chanceMod;

    if (cp && cp.isLearned) {
        if (cp.mode === 'PRESHOOT_SWING') {
            prob += 0.22;
        } else if (cp.mode === 'PREAIM_OFFANGLE' || cp.mode === 'UTIL_FLUSH' || cp.mode === 'SMOKE_SCREEN') {
            prob -= 0.30;
        }
    }
    if (spotProfile.isLearned && spotProfile.sprayability <= 0.25) {
        prob = Math.min(prob, 0.08);
    }

    const finalProb = Math.max(0.05, Math.min(0.92, prob));
    const commit = rnd() < finalProb;
    const baseBurst = spotProfile.isLearned ? spotProfile.preferredBurst : (bot.archetype === "ENTRY" ? 7 : 6);
    const burstShots = Math.max(4, Math.min(10, baseBurst + Math.floor((rnd() - 0.4) * 3)));

    return { commit, burstShots, spotProfile, counterplay: cp };
}

// Finds a short step-out peek lip (26-66px) that opens LOS onto the suspected spot so the bot peeks & starts spraying
// Finds a short step-out peek lip or upcoming corner swing (up to 135px) that opens LOS onto the enemy/spot
function findPreshootPeekSpot(bot, targetX, targetY) {
    // Prefer DOOM's proven low-damage PRESHOOT_SWING counter-position when within 165px
    const cp = getEvoSpotCounterplay(bot, targetX, targetY);
    if (cp && cp.mode === 'PRESHOOT_SWING' && cp.counterPos) {
        const dCp = Math.hypot(cp.counterPos.x - bot.x, cp.counterPos.y - bot.y);
        if (dCp <= 165 && !checkWallCollision(cp.counterPos.x, cp.counterPos.y, bot.radius + 4) &&
            hasBodyClearance(bot.x, bot.y, cp.counterPos.x, cp.counterPos.y, bot.radius + 2) &&
            getMapLineOfSight(cp.counterPos.x, cp.counterPos.y, targetX, targetY)) {
            return { x: cp.counterPos.x, y: cp.counterPos.y, alreadyHasLOS: dCp <= 18 };
        }
    }
    if (getMapLineOfSight(bot.x, bot.y, targetX, targetY)) {
        return { x: bot.x, y: bot.y, alreadyHasLOS: true };
    }
    const toTargetAng = Math.atan2(targetY - bot.y, targetX - bot.x);
    const perpA = toTargetAng + Math.PI / 2;
    const perpB = toTargetAng - Math.PI / 2;
    const sideOrder = (bot.id % 2 === 0) ? [perpA, perpB] : [perpB, perpA];

    // 1. Tight lateral swing around immediate cover
    for (const stepDist of [34, 54, 74]) {
        for (let s = 0; s < sideOrder.length; s++) {
            const ang = sideOrder[s];
            const cand = snapToWalkablePos(bot.x + Math.cos(ang) * stepDist, bot.y + Math.sin(ang) * stepDist, bot.radius + 4);
            if (checkWallCollision(cand.x, cand.y, bot.radius + 4)) continue;
            if (!hasBodyClearance(bot.x, bot.y, cand.x, cand.y, bot.radius + 2)) continue;
            if (world.firePatches.some(f => f.life > 0.45 && Math.hypot(f.x - cand.x, f.y - cand.y) < f.radius + 32)) continue;
            if (getMapLineOfSight(cand.x, cand.y, targetX, targetY)) {
                return { x: cand.x, y: cand.y, alreadyHasLOS: false };
            }
        }
    }

    // 2. Upcoming corner swing (e.g. stepping past a doorway or pillar edge within 135px to engage a known enemy)
    const apex = getCornerPeekPrefireTarget(bot, targetX, targetY, 0, 0);
    if (apex && Math.hypot(apex.x - bot.x, apex.y - bot.y) <= 135) {
        const apexToTarget = Math.atan2(targetY - apex.y, targetX - apex.x);
        const cornerPerpA = apexToTarget + Math.PI / 2;
        const cornerPerpB = apexToTarget - Math.PI / 2;
        const swingCands = [
            apex,
            { x: apex.x + Math.cos(cornerPerpA) * 26, y: apex.y + Math.sin(cornerPerpA) * 26 },
            { x: apex.x + Math.cos(cornerPerpB) * 26, y: apex.y + Math.sin(cornerPerpB) * 26 }
        ];
        for (let i = 0; i < swingCands.length; i++) {
            const cand = snapToWalkablePos(swingCands[i].x, swingCands[i].y, bot.radius + 4);
            if (checkWallCollision(cand.x, cand.y, bot.radius + 4)) continue;
            if (!hasBodyClearance(bot.x, bot.y, cand.x, cand.y, bot.radius + 2)) continue;
            if (world.firePatches.some(f => f.life > 0.45 && Math.hypot(f.x - cand.x, f.y - cand.y) < f.radius + 32)) continue;
            if (getMapLineOfSight(cand.x, cand.y, targetX, targetY)) {
                return { x: cand.x, y: cand.y, alreadyHasLOS: false };
            }
        }
    }
    return null;
}

// Expert + DOOM Active "Peek & Preshoot-Spray" Controller (runs in Priority 5 when no live enemy is visible yet)
function updatePreshootPeekController(bot, dt) {
    if (!bot || !bot.isBot || bot.isDead || !getDifficultyConfig().allowPrefire) return false;

    const wepKey = bot.getEquippedKey?.();
    const wep = bot.getWeapon?.();
    const invalidState = isNearSpawn(bot.x, bot.y) ||
        bot.isDefusing ||
        bot.executePhase === "PLANT_LOCK" ||
        bot.isReloading ||
        bot.pendingUtilityThrow ||
        bot.postThrowHoldState ||
        (bot.blindTimer || 0) > 0.5 ||
        isInsideSmoke(bot.x, bot.y, 10) ||
        !PRESHOOT_AUTO_WEAPONS.has(wepKey) ||
        !wep ||
        bot.getCurrentClip() <= 9;

    if (invalidState) {
        bot.preshootState = null;
        return false;
    }

    const enemyTeam = bot.team === "CT" ? world.livingT : world.livingCT;
    if (!enemyTeam || enemyTeam.length === 0) {
        bot.preshootState = null;
        return false;
    }

    const roundElapsed = 115 - (matchState.roundTimer || 0);
    if (!c4State.isPlanted && roundElapsed < 4.0) return false;

    if (!bot._preshootEvaluated || bot._preshootEvalRound !== matchState.roundNumber) {
        bot._preshootEvaluated = {};
        bot._preshootEvalRound = matchState.roundNumber;
    }

    // Start a new peek-and-preshoot decision if not currently mid-preshoot
    if (!bot.preshootState) {
        if (world.gameTime < (bot.preshootCooldownUntil || 0)) return false;
        const target = findPreshootSuspiciousTarget(bot);
        if (!target) return false;

        // Shorter re-eval cooldown for moving live enemy engagements (2.4s) vs. static round spots (7.5s)
        bot._preshootEvaluated[target.key] = world.gameTime + (target.isActiveEngage ? 2.4 : 7.5);

        const peekSpot = findPreshootPeekSpot(bot, target.x, target.y);
        const canWallbangHere = canBulletPenetrateTo(bot.x, bot.y, target.x, target.y, wep.piercingPower);
        if (!peekSpot && !canWallbangHere) return false;

        const decision = evaluatePreshootDecision(bot, target);
        if (!decision.commit) return false;

        const chosenPeek = peekSpot || { x: bot.x, y: bot.y, alreadyHasLOS: true };
        const tuckCover = findTacticalCover(bot, target.x, target.y);
        const validTuck = Math.hypot(tuckCover.x - bot.x, tuckCover.y - bot.y) <= 160 &&
            !checkWallCollision(tuckCover.x, tuckCover.y, bot.radius + 3) &&
            !getMapLineOfSight(tuckCover.x, tuckCover.y, target.x, target.y);

        bot.preshootState = {
            phase: chosenPeek.alreadyHasLOS ? "SPRAY_SWEEP" : "PEEK_OUT",
            targetX: target.x,
            targetY: target.y,
            sourceTag: target.sourceTag,
            isActiveEngage: Boolean(target.isActiveEngage),
            peekPos: { x: chosenPeek.x, y: chosenPeek.y },
            tuckPos: validTuck ? tuckCover : { x: bot.x, y: bot.y },
            shotsTarget: decision.burstShots,
            shotsFired: 0,
            phaseTimer: 0,
            sweepDir: (bot.id % 2 === 0) ? 1 : -1,
            loggedStart: true,
            expiresAt: world.gameTime + 1.65
        };
        onEvoPrefireSpotStart(bot, target.x, target.y, target.sourceTag);
        onEvoSpotCounterplayStart(bot, target.x, target.y, 'PRESHOOT_SWING', { x: chosenPeek.x, y: chosenPeek.y });
    }

    const ps = bot.preshootState;
    ps.phaseTimer += dt;
    if (world.gameTime >= ps.expiresAt || bot.getCurrentClip() <= 7) {
        bot.preshootState = null;
        bot.preshootCooldownUntil = world.gameTime + 3.2;
        return false;
    }

    const aimBaseAng = Math.atan2(ps.targetY - bot.y, ps.targetX - bot.x);
    const targetDist = Math.hypot(ps.targetX - bot.x, ps.targetY - bot.y);

    // Never fire through a teammate in front of our barrel
    const mates = bot.team === "CT" ? world.livingCT : world.livingT;
    const allyInLine = mates.some(m => {
        if (!m || m === bot || m.isDead) return false;
        const dMate = Math.hypot(m.x - bot.x, m.y - bot.y);
        if (dMate >= targetDist) return false;
        return Math.abs(normalizeAngle(Math.atan2(m.y - bot.y, m.x - bot.x) - aimBaseAng)) < 0.24;
    });
    if (allyInLine) {
        bot.preshootState = null;
        bot.preshootCooldownUntil = world.gameTime + 2.0;
        return false;
    }

    bot.isPatrolling = false;
    bot.isSilentWalking = false;
    bot.isCrouching = false;
    bot.spotPeekPreAimUntil = world.gameTime + 0.55;

    // Phase 1: Swing out to the peek lip with crosshair already locked on the suspected spot
    if (ps.phase === "PEEK_OUT") {
        bot.angle = smoothRotateBotAngle(bot, aimBaseAng, 14.5, dt, 13.0, true);
        const distPeek = Math.hypot(ps.peekPos.x - bot.x, ps.peekPos.y - bot.y);
        if (distPeek > 12) {
            steerBotToDestination(bot, ps.peekPos.x, ps.peekPos.y, 195, dt, { stopRadius: 8, arriveRadius: 14, autoAim: false });
        } else {
            brakeBot(bot, dt);
        }

        const hasLineNow = hasBotMuzzleShotClearance(bot, ps.targetX, ps.targetY) ||
            canBulletPenetrateTo(bot.x, bot.y, ps.targetX, ps.targetY, wep.piercingPower);
        if (hasLineNow || (ps.isActiveEngage && distPeek <= 26 && ps.phaseTimer >= 0.14)) {
            ps.phase = "SPRAY_SWEEP";
            ps.phaseTimer = 0;
        } else if (ps.phaseTimer >= 0.72) {
            bot.preshootState = null;
            bot.preshootCooldownUntil = world.gameTime + 2.5;
            // Return true because movement already ran this frame; Priority 6 resumes cleanly next tick
            return true;
        }
        return true;
    }

    // Phase 2: Immediately start spraying the suspected spot (even with no visible enemy), sweeping gently across the angle
    if (ps.phase === "SPRAY_SWEEP") {
        if (!ps.loggedStart) {
            ps.loggedStart = true;
            onEvoPrefireSpotStart(bot, ps.targetX, ps.targetY, ps.sourceTag);
            onEvoSpotCounterplayStart(bot, ps.targetX, ps.targetY, 'PRESHOOT_SWING', { x: bot.x, y: bot.y });
        }

        const sweepRad = Math.sin(ps.phaseTimer * 7.5) * 0.065 * ps.sweepDir;
        const aimAng = normalizeAngle(aimBaseAng + sweepRad);
        const aimX = bot.x + Math.cos(aimAng) * targetDist;
        const aimY = bot.y + Math.sin(aimAng) * targetDist;

        bot.angle = smoothRotateBotAngle(bot, aimAng, 14.0, dt, 12.5, true);

        const preshootClear = hasBotMuzzleShotClearance(bot, aimX, aimY) ||
            canBulletPenetrateTo(bot.x, bot.y, ps.targetX, ps.targetY, wep.piercingPower);
        if (!preshootClear) {
            const unblockAng = getMuzzleUnblockStrafeAngle(bot, ps.targetX, ps.targetY);
            if (unblockAng !== null) {
                moveBotWithSliding(bot, unblockAng, 175, dt, false);
                return true;
            }
        }

        const remPeekDist = Math.hypot(ps.peekPos.x - bot.x, ps.peekPos.y - bot.y);
        if (ps.isActiveEngage && remPeekDist > 12) {
            steerBotToDestination(bot, ps.peekPos.x, ps.peekPos.y, 175, dt, { stopRadius: 8, arriveRadius: 14, autoAim: false });
        } else {
            const strafeAng = normalizeAngle(aimAng + ps.sweepDir * (Math.PI / 2));
            if (!checkWallCollision(bot.x + Math.cos(strafeAng) * 24, bot.y + Math.sin(strafeAng) * 24, bot.radius + 2)) {
                moveBotWithSliding(bot, strafeAng, 160, dt, false);
            } else {
                brakeBot(bot, dt);
            }
        }
        if (preshootClear && (bot.equipTimer || 0) <= 0 && Math.abs(normalizeAngle(aimAng - bot.angle)) < 0.22) {
            const clipBefore = bot.getCurrentClip();
            bot.isPrefiringProbe = true;
            performAttack(bot, aimX, aimY, false);
            bot.isPrefiringProbe = false;
            if (bot.getCurrentClip() < clipBefore) {
                ps.shotsFired += 1;
            }
        }

        if (ps.shotsFired >= ps.shotsTarget || ps.phaseTimer >= 0.80) {
            if (ps.isActiveEngage) {
                bot.preshootState = null;
                bot.preshootCooldownUntil = world.gameTime + 2.2;
                // Return true so Priority 6 doesn't stack a second move on the same tick
                return true;
            }
            ps.phase = "TUCK_BACK";
            ps.phaseTimer = 0;
        }
        return true;
    }

    // Phase 3: Tuck cleanly back behind cover after the preshoot burst (or resume route if no cover needed)
    const distTuck = Math.hypot(ps.tuckPos.x - bot.x, ps.tuckPos.y - bot.y);
    bot.angle = smoothRotateBotAngle(bot, aimBaseAng, 12.0, dt, 11.0, true);
    if (distTuck > 14 && ps.phaseTimer < 0.42) {
        steerBotToDestination(bot, ps.tuckPos.x, ps.tuckPos.y, 195, dt, { stopRadius: 10, arriveRadius: 16, autoAim: false });
        return true;
    }

    bot.preshootState = null;
    bot.preshootCooldownUntil = world.gameTime + 3.4;
    return false;
}

function executeTOppositeSiteAttack(bot, dt) {
    const oppositeSiteKey = c4State.plantSite === "A" ? "B" : "A";
    const oppositeSiteRect = oppositeSiteKey === "B" ? MAP.siteB : MAP.siteA;

    // Hard-clear sticky post-plant holds & smoke states once on activation so movement never stutters
    if (!bot.oppositeSitePushActive) {
        bot.oppositeSitePushActive = true;
        bot.assignedSite = oppositeSiteKey;
        bot.c4GuardSpot = null;
        bot.smokeHoldState = null;
        bot.tAttackPeekState = null;
        bot.areaControlState = null;
        bot.tacticalOrder = null;
        bot.macroGoal = null;
        bot.currentPath = [];
        bot.smokePushCommitted = true;
        bot.smokePushCommitUntil = world.gameTime + 12.0;

        if (!c4State.evacAnnounced) {
            c4State.evacAnnounced = true;
            showAnnouncerBanner("FINAL PUSH", `C4 LOCKED — TERRORISTS ATTACKING BOMBSITE ${oppositeSiteKey}!`, "T");
            audio.announce(`Attacking site ${oppositeSiteKey}`, "T");
        }
    }

    bot.isSilentWalking = false;
    bot.isCrouching = false;
    bot.isHoldingCrossfire = false;
    bot.isWallHuggingHold = false;
    bot.isADPeeking = false;
    bot.isScoped = false;

    const sitePockets = SITE_PATROL_POINTS[oppositeSiteKey] || [oppositeSiteRect.safeSpot];
    const aliveTs = world.livingT.filter(t => t && !t.isDead);
    const slotIdx = Math.max(0, aliveTs.indexOf(bot));
    const assignedPocket = snapToWalkablePos(
        (sitePockets[slotIdx % sitePockets.length] || oppositeSiteRect.safeSpot).x,
        (sitePockets[slotIdx % sitePockets.length] || oppositeSiteRect.safeSpot).y,
        bot.radius + 4
    );

    const arrivedAtOppositeSite = isInsideExpandedSite(bot.x, bot.y, oppositeSiteRect) ||
        Math.hypot(assignedPocket.x - bot.x, assignedPocket.y - bot.y) <= 50;

    let targetDest = assignedPocket;
    let lookAngle = null;

    if (arrivedAtOppositeSite) {
        // Actively sweep the opposite bombsite's pockets & angles for saving CTs
        bot.isPatrolling = true;
        targetDest = snapToWalkablePos(
            getSitePatrolDestination(bot, oppositeSiteKey).x,
            getSitePatrolDestination(bot, oppositeSiteKey).y,
            bot.radius + 4
        );
        const sweepMoveAngle = Math.atan2(targetDest.y - bot.y, targetDest.x - bot.x);
        updatePatrolVision(bot, sweepMoveAngle, dt);
        lookAngle = bot.angle;
    } else {
        bot.isPatrolling = false;
        lookAngle = getForwardCornerPreAimAngle(bot, targetDest.x, targetDest.y);
    }

    const distToOpposite = Math.hypot(targetDest.x - bot.x, targetDest.y - bot.y);
    const hasFreshCue = bot.lastHeardSound && (world.gameTime - bot.lastHeardSound.time < 2.5);

    // Run with knife during long cross-map rotation, then draw primary weapon before entering the opposite site
    if (!arrivedAtOppositeSite && distToOpposite > 340 && !hasFreshCue) {
        if (bot.activeSlot !== 3 && bot.knifeLockTimer <= 0) {
            bot.selectSlot(3);
        }
    } else if (bot.activeSlot === 3) {
        bot.selectSlot(bot.primaryKey ? 1 : (bot.secondaryKey ? 2 : 3));
        bot.knifeLockTimer = 0;
    }

    bot.forwardProgressAngle = Math.atan2(targetDest.y - bot.y, targetDest.x - bot.x);
    steerBotToDestination(bot, targetDest.x, targetDest.y, 205, dt, { stopRadius: 16, autoAim: false });
    updateBotHeadOrientation(bot, lookAngle, true, false, dt);
}

function handleImminentC4Evacuation(bot, priorityEnemy, distToPlantedC4, dt) {
    if (bot.isDefusing) {
        bot.isDefusing = false;
        c4State.isBeingDefused = false;
        c4State.defuseProgress = 0;
    }
    if (!c4State.evacAnnounced) {
        c4State.evacAnnounced = true;
        audio.announce("Get out of there, it's gonna blow");
    }

    bot.isSilentWalking = false;
    bot.isCrouching = false;
    bot.isPatrolling = false;
    bot.isHoldingCrossfire = false;

    if (!priorityEnemy && bot.activeSlot !== 3 && bot.knifeLockTimer <= 0) {
        bot.selectSlot(3);
    }

    const safeHaven = (c4State.plantSite === "A") ? C4_EVAC_HAVENS.A : C4_EVAC_HAVENS.B;
    const awayFromBombAng = Math.atan2(bot.y - c4State.plantY, bot.x - c4State.plantX);
    const evacDest = (Math.hypot(safeHaven.x - c4State.plantX, safeHaven.y - c4State.plantY) >= 760)
        ? safeHaven
        : snapToWalkablePos(
            bot.x + Math.cos(awayFromBombAng) * 500,
            bot.y + Math.sin(awayFromBombAng) * 500,
            bot.radius + 4
        );

    bot.forwardProgressAngle = Math.atan2(evacDest.y - bot.y, evacDest.x - bot.x);
    steerBotToDestination(bot, evacDest.x, evacDest.y, 195, dt, { stopRadius: 15, autoAim: false });

    if (priorityEnemy) {
        const aimPt = getBotCombatAimPoint(bot, priorityEnemy, dt);
        const aimAng = Math.atan2(aimPt.y - bot.y, aimPt.x - bot.x);
        updateBotHeadOrientation(bot, aimAng, true, true, dt);
        if (Math.abs(normalizeAngle(aimAng - bot.angle)) < 0.25) performAttack(bot, aimPt.x, aimPt.y, false);
    } else {
        updateBotHeadOrientation(bot, null, true, false, dt);
    }
}
function getTSiteGuardHoldPlan(bot, siteKey, dt = 0.016) {
    const key = siteKey === "B" ? "B" : "A";
    const siteRect = key === "B" ? MAP.siteB : MAP.siteA;
    const allies = world.livingT.filter(t => t && !t.isDead && t !== bot);

    const rawPool = [];
    const addCandidate = (x, y, watchX, watchY, laneGroup, priorityBonus = 0) => {
        const snapped = snapToWallHugPos(x, y, bot.radius, 1.8);
        if (checkWallCollision(snapped.x, snapped.y, bot.radius + 1.5)) return;
        if (rawPool.some(p => Math.hypot(p.x - snapped.x, p.y - snapped.y) < 85)) return;
        rawPool.push({
            x: snapped.x,
            y: snapped.y,
            watchX,
            watchY,
            laneGroup: laneGroup || `${Math.round(watchX)}_${Math.round(watchY)}`,
            watchAngle: Math.atan2(watchY - snapped.y, watchX - snapped.x),
            priorityBonus
        });
    };

    const holdList = T_SITE_HOLD_ANGLES[key] || [];
    for (let i = 0; i < holdList.length; i++) {
        addCandidate(holdList[i].x, holdList[i].y, holdList[i].watchX, holdList[i].watchY, holdList[i].laneGroup, 65);
    }

    if (key === "B") {
        // Extra safe south/mid-south B Doors watch spots with clear sightlines past the Site B boxes
        addCandidate(2185, 1790, 2245, 1435, "B_DOORS_SOUTH_WEST", 75);
        addCandidate(2464, 1705, 2365, 1435, "B_DOORS_EAST_MID", 70);
    }

    const zonePockets = AREA_CONTROL_ZONES[key]?.pockets || [];
    for (let i = 0; i < zonePockets.length; i++) {
        addCandidate(zonePockets[i].x, zonePockets[i].y, zonePockets[i].watchX, zonePockets[i].watchY, zonePockets[i].laneGroup, 35);
    }

    const curSlot = bot.tSiteGuardSlot;
    const curCompromised = curSlot && (
        curSlot.siteKey !== key ||
        world.gameTime >= curSlot.expiresAt ||
        world.firePatches.some(f => f.life > 0.5 && Math.hypot(f.x - curSlot.x, f.y - curSlot.y) < f.radius + 45) ||
        allies.some(a => a.tSiteGuardSlot && (a.id || 0) < (bot.id || 0) &&
            (a.tSiteGuardSlot.laneGroup === curSlot.laneGroup ||
                Math.hypot(a.tSiteGuardSlot.x - curSlot.x, a.tSiteGuardSlot.y - curSlot.y) < 105))
    );

    if (!curSlot || curCompromised) {
        let bestCand = null;
        let bestScore = -Infinity;

        for (let i = 0; i < rawPool.length; i++) {
            const cand = rawPool[i];
            if (world.firePatches.some(f => f.life > 0.5 && Math.hypot(f.x - cand.x, f.y - cand.y) < f.radius + 45)) {
                continue;
            }

            let score = cand.priorityBonus - Math.hypot(cand.x - bot.x, cand.y - bot.y) * 0.14 + (rnd() - 0.5) * 14;
            if (key === "B") {
                if (cand.y >= 1680) score += 85;
                else if (cand.y < 1600) score -= 185;
            }

            for (let a = 0; a < allies.length; a++) {
                const ally = allies[a];
                const dBody = Math.hypot(cand.x - ally.x, cand.y - ally.y);
                if (dBody < 130) score -= (130 - dBody) * 4.5;
                if (ally.tSiteGuardSlot) {
                    const aSlot = ally.tSiteGuardSlot;
                    if (aSlot.laneGroup === cand.laneGroup) score -= 520;
                    const dClaim = Math.hypot(cand.x - aSlot.x, cand.y - aSlot.y);
                    if (dClaim < 130) score -= 480;
                    const aWatch = Math.atan2(aSlot.watchY - aSlot.y, aSlot.watchX - aSlot.x);
                    if (Math.abs(normalizeAngle(cand.watchAngle - aWatch)) < 0.65) score -= 210;
                }
            }

            if (score > bestScore) {
                bestScore = score;
                bestCand = cand;
            }
        }

        const chosen = bestCand || rawPool[0] || {
            x: siteRect.safeSpot.x,
            y: siteRect.safeSpot.y,
            watchX: siteRect.safeSpot.x - 260,
            watchY: siteRect.safeSpot.y,
            laneGroup: "FALLBACK"
        };

        bot.tSiteGuardSlot = {
            siteKey: key,
            laneGroup: chosen.laneGroup,
            x: chosen.x,
            y: chosen.y,
            watchX: chosen.watchX,
            watchY: chosen.watchY,
            expiresAt: world.gameTime + 6.5
        };
    }

    const slot = bot.tSiteGuardSlot;
    const distToSlot = Math.hypot(slot.x - bot.x, slot.y - bot.y);
    const defaultWatchAngle = Math.atan2(slot.watchY - slot.y, slot.watchX - slot.x);
    const liveCueAngle = getActiveGazeHoldAngle(bot);
    const rawWatchAngle = (liveCueAngle !== null && (bot._gazeCueHasLOS || bot._gazeCueIsCornerSeam || bot._gazeCueIsUrgent))
        ? liveCueAngle
        : defaultWatchAngle;
    const watchAngle = applyDynamicCrosshairHoldOffset(bot, slot, rawWatchAngle);

    const holdRes = resolveAnchorADHold(bot, { x: slot.x, y: slot.y }, watchAngle, dt, 24, true);
    return {
        dest: holdRes.dest,
        lookAngle: watchAngle,
        hold: holdRes.hold,
        isADPeeking: holdRes.isADPeeking
    };
}

// Replaces random wait-hopping with natural WASD figure-eight footwork around a latched anchor while holding forward aim
function getTWaitingPatrolPlan(bot, anchorPos, dt, watchPos = null, maxRadius = 20) {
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

    // Hold purposeful crosshair placement (live cue -> suspicious spot -> forward choke/waypoint -> nearest corner)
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

    // AWPers stay steady on anchor; all other weapons run smooth WASD footwork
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

// Carrier follows normal team route without custom breadcrumb tracking

const T_RETAKE_ROUTE_ZONES = {
    A: [
        { id: "A_CT_RAMP", choke: { x: 2225, y: 540 }, zone: { minX: 2080, maxX: 2560, minY: 380, maxY: 940 } },
        { id: "A_SHORT",   choke: { x: 2038, y: 542 }, zone: { minX: 1480, maxX: 2079, minY: 400, maxY: 780 } },
        { id: "A_LONG",    choke: { x: 1810, y: 180 }, zone: { minX: 1120, maxX: 1860, minY: 40,  maxY: 399 } }
    ],
    B: [
        { id: "B_DOORS",     choke: { x: 2310, y: 1435 }, zone: { minX: 2160, maxX: 2550, minY: 1120, maxY: 1530 } },
        { id: "B_MAZE_TOP",  choke: { x: 2040, y: 1561 }, zone: { minX: 1600, maxX: 2159, minY: 1430, maxY: 1635 } },
        { id: "B_MAZE_MID",  choke: { x: 2050, y: 1712 }, zone: { minX: 1600, maxX: 2159, minY: 1636, maxY: 1795 } },
        { id: "B_MAZE_BOT",  choke: { x: 2050, y: 1877 }, zone: { minX: 1600, maxX: 2159, minY: 1796, maxY: 1960 } },
        { id: "B_CONNECTOR", choke: { x: 1733, y: 1420 }, zone: { minX: 1350, maxX: 1850, minY: 1120, maxY: 1460 } }
    ]
};

function ensureTRetakeMemory() {
    const curHalf = matchState.roundNumber >= 16 ? 2 : 1;
    if (!world.tPostPlantRetakeMemory ||
        world.tPostPlantRetakeMemory.seed !== world.matchSeed ||
        world.tPostPlantRetakeMemory.half !== curHalf) {
        const routes = { A: {}, B: {} };
        const spots = { A: [], B: [] };
        for (const site of ["A", "B"]) {
            const persisted = getPersistentPostPlantMemory("T_RETAKE", site);
            for (let i = 0; i < T_RETAKE_ROUTE_ZONES[site].length; i++) {
                const r = T_RETAKE_ROUTE_ZONES[site][i];
                const savedRoute = persisted?.zones?.[r.id];
                routes[site][r.id] = {
                    id: r.id,
                    choke: r.choke,
                    heat: savedRoute ? Math.min(3.5, (savedRoute.heat || 0) * 0.65) : 0,
                    lastPos: savedRoute?.lastPos ? { ...savedRoute.lastPos } : null,
                    lastSeenAt: -99,
                    lastRound: -1
                };
            }
            if (Array.isArray(persisted?.spots)) {
                spots[site] = persisted.spots
                    .filter(sp => sp && Number.isFinite(sp.x) && Number.isFinite(sp.y))
                    .map(sp => ({
                        x: sp.x,
                        y: sp.y,
                        weight: Math.max(0.8, Math.min(3.5, (sp.weight || 1.0) * 0.65)),
                        routeId: sp.routeId || null,
                        round: (matchState.roundNumber || 1) - 1,
                        time: -99,
                        clearedUntil: 0
                    }));
            }
        }
        world.tPostPlantRetakeMemory = {
            seed: world.matchSeed,
            half: curHalf,
            round: matchState.roundNumber,
            routes,
            spots,
            sourceCooldowns: {}
        };
    }

    const mem = world.tPostPlantRetakeMemory;
    // Gently decay cross-round route heat and clear old-round spot cooldowns each new round
    if (mem.round !== matchState.roundNumber) {
        mem.round = matchState.roundNumber;
        mem.sourceCooldowns = {};
        for (const site of ["A", "B"]) {
            for (const id in mem.routes[site]) {
                mem.routes[site][id].heat = Math.max(0, mem.routes[site][id].heat * 0.72);
            }
            mem.spots[site] = mem.spots[site]
                .map(sp => ({ ...sp, weight: sp.weight * 0.65, clearedUntil: 0 }))
                .filter(sp => sp.weight >= 0.65 && (matchState.roundNumber - sp.round) <= 3);
        }
    }
    return mem;
}

// Marks CT retake routes & exact suspicious positions from live T vision, audio, distress calls, and kills
function updateTPostPlantRetakeMemory() {
    if (world._lastTRetakeMemTick === world.gameTime) return;
    world._lastTRetakeMemTick = world.gameTime;

    const mem = ensureTRetakeMemory();
    if (!c4State.isPlanted) return;

    const siteKey = c4State.plantSite === "B" ? "B" : "A";
    const routeDefs = T_RETAKE_ROUTE_ZONES[siteKey] || [];
    const siteRoutes = mem.routes[siteKey];
    const siteSpots = mem.spots[siteKey];

    const recordRetakeCue = (x, y, weight, sourceKey, cooldownSec = 2.4) => {
        if (!Number.isFinite(x) || !Number.isFinite(y)) return;
        if (Math.hypot(x - c4State.plantX, y - c4State.plantY) > 1050) return;
        if (world.gameTime < (mem.sourceCooldowns[sourceKey] || 0)) return;
        mem.sourceCooldowns[sourceKey] = world.gameTime + cooldownSec;

        let matchedRoute = routeDefs.find(r =>
            x >= r.zone.minX && x <= r.zone.maxX && y >= r.zone.minY && y <= r.zone.maxY
        );
        if (!matchedRoute && routeDefs.length > 0) {
            matchedRoute = routeDefs.slice().sort((a, b) =>
                Math.hypot(a.choke.x - x, a.choke.y - y) - Math.hypot(b.choke.x - x, b.choke.y - y)
            )[0];
        }

        const routeId = matchedRoute ? matchedRoute.id : null;
        if (routeId && siteRoutes[routeId]) {
            const rt = siteRoutes[routeId];
            rt.heat = Math.min(6.0, rt.heat + weight);
            rt.lastPos = { x, y };
            rt.lastSeenAt = world.gameTime;
            rt.lastRound = matchState.roundNumber;
        }

        const existing = siteSpots.find(s => Math.hypot(s.x - x, s.y - y) < 110);
        if (existing) {
            existing.x = existing.x * 0.45 + x * 0.55;
            existing.y = existing.y * 0.45 + y * 0.55;
            existing.weight = Math.min(6.0, existing.weight + weight);
            existing.routeId = routeId || existing.routeId;
            existing.round = matchState.roundNumber;
            existing.time = world.gameTime;
            existing.clearedUntil = 0;
        } else {
            siteSpots.push({
                x,
                y,
                weight: Math.min(6.0, weight),
                routeId,
                round: matchState.roundNumber,
                time: world.gameTime,
                clearedUntil: 0
            });
            if (siteSpots.length > 10) {
                siteSpots.sort((a, b) => b.weight - a.weight);
                siteSpots.length = 10;
            }
        }
        savePersistentPostPlantMemory("T_RETAKE", siteKey, siteRoutes, siteSpots);
    };

    // 1. Live visual CT sightings shared by T teammates
    for (const id in (world.sharedEnemyIntelT || {})) {
        const intel = world.sharedEnemyIntelT[id];
        if (intel && intel.enemy && !intel.enemy.isDead && !intel.isSpotCleared && (world.gameTime - intel.time) <= 3.0) {
            recordRetakeCue(intel.x, intel.y, 1.5, `vis_${id}`, 2.5);
        }
    }

    // 2. Footsteps & gunfire heard by any living T
    for (let i = 0; i < world.livingT.length; i++) {
        const mate = world.livingT[i];
        if (!mate || mate.isDead || !mate.lastHeardSound) continue;
        const s = mate.lastHeardSound;
        if ((world.gameTime - s.time) > 2.8) continue;
        if (s.shooter && (s.shooter.isDead || s.shooter.team === "T")) continue;
        const isGun = s.type === "firing_trace" || s.type === "visual";
        recordRetakeCue(s.x, s.y, isGun ? 1.2 : 0.85, `snd_${mate.id}_${Math.round(s.time * 2)}`, 2.0);
    }

    // 3. Squad distress calls from Ts fighting retaking CTs
    for (let i = 0; i < (world.squadHelpSignals || []).length; i++) {
        const sig = world.squadHelpSignals[i];
        if (!sig || sig.team !== "T" || (world.gameTime - sig.time) > 3.0) continue;
        if (sig.targetEnemy && sig.targetEnemy.isDead) continue;
        const pos = sig.approxPos || sig.enemyPos;
        if (pos) recordRetakeCue(pos.x, pos.y, 1.5, `sig_${Math.round(sig.time * 10)}_${sig.victim?.id || 0}`, 2.5);
    }

    // 4. Current-round CT killer hotzones near the planted site
    (world.tacticalIntel?.killerHotzones?.T || []).forEach(hz => {
        if (hz.lastKillRound === matchState.roundNumber &&
            Math.hypot(hz.x - c4State.plantX, hz.y - c4State.plantY) <= 950) {
            recordRetakeCue(hz.x, hz.y, 2.0, `hz_${hz.id}_${hz.kills}`, 6.0);
        }
    });

    // Mark a retake spot temporarily cleared if a living T visually confirms it empty
    for (let i = 0; i < siteSpots.length; i++) {
        const sp = siteSpots[i];
        if (world.gameTime < (sp.clearedUntil || 0)) continue;
        if (sp.round === matchState.roundNumber && (world.gameTime - sp.time) < 1.5) continue;

        const ctPresent = world.livingCT.some(c => c && !c.isDead && Math.hypot(c.x - sp.x, c.y - sp.y) < 145);
        if (ctPresent) continue;

        const seenEmpty = world.livingT.some(t =>
            t && !t.isDead &&
            Math.hypot(t.x - sp.x, t.y - sp.y) <= 520 &&
            isPointVisibleToBot(t, sp.x, sp.y)
        );
        if (seenEmpty) {
            sp.clearedUntil = world.gameTime + 8.0;
        }
    }
}

// Resolves the best marked CT retake spot or corner seam to pre-aim from refPos when no live threat is active
function getPostPlantRetakePreAimTarget(bot, siteKey, refPos, baseWatchAngle = null) {
    if (!bot || bot.team !== "T" || !c4State.isPlanted) return null;

    const cache = bot._retakePreAimCache;
    if (cache && cache.siteKey === siteKey && world.gameTime < cache.until &&
        Math.hypot(cache.refX - refPos.x, cache.refY - refPos.y) < 28) {
        return cache.target;
    }

    const mem = ensureTRetakeMemory();
    const candidates = [];

    const spots = mem.spots[siteKey] || [];
    for (let i = 0; i < spots.length; i++) {
        const sp = spots[i];
        if (world.gameTime < (sp.clearedUntil || 0)) continue;
        const freshBonus = sp.round === matchState.roundNumber ? 1.45 : 0.85;
        candidates.push({ x: sp.x, y: sp.y, weight: sp.weight * freshBonus, routeId: sp.routeId });
    }

    const routes = mem.routes[siteKey] || {};
    for (const id in routes) {
        const rt = routes[id];
        if (rt.heat < 0.75) continue;
        const pt = (rt.lastPos && rt.lastRound === matchState.roundNumber) ? rt.lastPos : rt.choke;
        if (!candidates.some(c => Math.hypot(c.x - pt.x, c.y - pt.y) < 95)) {
            candidates.push({ x: pt.x, y: pt.y, weight: rt.heat, routeId: rt.id });
        }
    }

    let bestTarget = null;
    let bestScore = -Infinity;

    for (let i = 0; i < candidates.length; i++) {
        const c = candidates[i];
        const dist = Math.hypot(c.x - refPos.x, c.y - refPos.y);
        if (dist < 75 || dist > 860) continue;

        const hasDirectLOS = getMapLineOfSight(refPos.x, refPos.y, c.x, c.y);
        let aimPt = { x: c.x, y: c.y };
        let isCornerSeam = false;

        if (!hasDirectLOS) {
            const seam = getCornerPeekPrefireTarget(bot, c.x, c.y, 0, 0);
            if (!seam || !getMapLineOfSight(refPos.x, refPos.y, seam.x, seam.y)) continue;
            aimPt = seam;
            isCornerSeam = true;
        }

        if (isInsideSmoke(aimPt.x, aimPt.y, 12) || isSegmentObscuredBySmoke(refPos.x, refPos.y, aimPt.x, aimPt.y)) {
            continue;
        }

        const aimAngle = Math.atan2(aimPt.y - refPos.y, aimPt.x - refPos.x);
        const angDiff = baseWatchAngle !== null ? Math.abs(normalizeAngle(aimAngle - baseWatchAngle)) : 0;
        if (baseWatchAngle !== null && angDiff > (105 * Math.PI / 180)) continue;

        const score = c.weight * 65 + (hasDirectLOS ? 35 : 15) - dist * 0.08 - angDiff * 35;
        if (score > bestScore) {
            bestScore = score;
            bestTarget = { x: aimPt.x, y: aimPt.y, aimAngle, isCornerSeam, routeId: c.routeId, score };
        }
    }

    bot._retakePreAimCache = { siteKey, refX: refPos.x, refY: refPos.y, target: bestTarget, until: world.gameTime + 0.45 };
    return bestTarget;
}

function updatePostPlantLostAngles() {
    if (world._lastPostPlantLostAngleTick === world.gameTime) return;
    world._lastPostPlantLostAngleTick = world.gameTime;

    if (!c4State.isPlanted) {
        world.tPostPlantLostAngles = [];
        world.tPostPlantGuardSnapshots = {};
        return;
    }

    if (!world.tPostPlantLostAngles) world.tPostPlantLostAngles = [];
    if (!world.tPostPlantGuardSnapshots) world.tPostPlantGuardSnapshots = {};

    const aliveTs = world.livingT.filter(t => t && !t.isDead);
    const aliveIds = new Set(aliveTs.map(t => t.id));

    // Snapshot each living post-plant T's watched entrance/angle
    for (let i = 0; i < aliveTs.length; i++) {
        const t = aliveTs[i];
        const pocket = t.areaControlState?.pocket;
        world.tPostPlantGuardSnapshots[t.id] = {
            x: t.x,
            y: t.y,
            angle: t.angle,
            watchPos: pocket ? { x: pocket.watchX, y: pocket.watchY } : null,
            laneGroup: pocket?.laneGroup || null
        };
    }

    // Record uncovered angles whenever a post-plant T teammate dies
    const snapshotIds = Object.keys(world.tPostPlantGuardSnapshots);
    for (let i = 0; i < snapshotIds.length; i++) {
        const idStr = snapshotIds[i];
        const numericId = Number(idStr);
        if (!aliveIds.has(numericId) && !aliveIds.has(idStr)) {
            const snap = world.tPostPlantGuardSnapshots[idStr];
            const watchPos = snap.watchPos || {
                x: snap.x + Math.cos(snap.angle) * 220,
                y: snap.y + Math.sin(snap.angle) * 220
            };

            const alreadyTracked = world.tPostPlantLostAngles.some(entry =>
                Math.hypot(entry.watchPos.x - watchPos.x, entry.watchPos.y - watchPos.y) < 120
            );
            if (!alreadyTracked) {
                world.tPostPlantLostAngles.push({
                    watchPos,
                    deadPos: { x: snap.x, y: snap.y },
                    laneGroup: snap.laneGroup,
                    expiresAt: world.gameTime + 30.0
                });
            }
            delete world.tPostPlantGuardSnapshots[idStr];
        }
    }

    // Prune expired angles or angles that a surviving teammate has rotated to cover
    world.tPostPlantLostAngles = world.tPostPlantLostAngles.filter(entry => {
        if (world.gameTime >= entry.expiresAt) return false;
        const coveredByAlly = aliveTs.some(t =>
            Math.hypot(t.x - entry.deadPos.x, t.y - entry.deadPos.y) < 145 ||
            (entry.laneGroup && t.areaControlState?.pocket?.laneGroup === entry.laneGroup)
        );
        return !coveredByAlly;
    });
}

function getPostPlantLostAngleGlance(bot, baseLookAngle, dt) {
    if (!bot || bot.team !== "T" || !c4State.isPlanted || baseLookAngle === null || c4State.isBeingDefused || hasActiveDefuseInfoForT(bot)) {
        bot.lostAngleGlanceState = null;
        return baseLookAngle;
    }

    // Pause glancing if urgent local gunfire/footsteps just occurred nearby
    const hasUrgentCue = bot.lastHeardSound &&
        (world.gameTime - bot.lastHeardSound.time < 1.2) &&
        Math.hypot(bot.lastHeardSound.x - bot.x, bot.lastHeardSound.y - bot.y) < 420;
    if (hasUrgentCue) {
        bot.lostAngleGlanceState = null;
        return baseLookAngle;
    }

    const lostEntries = world.tPostPlantLostAngles || [];
    const validAngles = [];
    for (let i = 0; i < lostEntries.length; i++) {
        const entry = lostEntries[i];
        if (Math.hypot(entry.deadPos.x - bot.x, entry.deadPos.y - bot.y) > 850) continue;

        const checkPt = getMapLineOfSight(bot.x, bot.y, entry.watchPos.x, entry.watchPos.y)
            ? entry.watchPos
            : (getMapLineOfSight(bot.x, bot.y, entry.deadPos.x, entry.deadPos.y) ? entry.deadPos : entry.watchPos);
        const ang = Math.atan2(checkPt.y - bot.y, checkPt.x - bot.x);

        // Only glance if the lost angle is meaningfully outside the bot's current set angle (>= ~15 deg)
        if (Math.abs(normalizeAngle(ang - baseLookAngle)) >= 0.26) {
            validAngles.push(ang);
        }
    }

    if (validAngles.length === 0) {
        bot.lostAngleGlanceState = null;
        return baseLookAngle;
    }

    if (!bot.lostAngleGlanceState) {
        bot.lostAngleGlanceState = {
            phase: "HOLD_SET",
            timer: 0.3 + rnd() * 0.7,
            targetAngle: baseLookAngle,
            turnSafety: 0,
            cycleIdx: 0
        };
    }

    const st = bot.lostAngleGlanceState;

    if (st.phase === "HOLD_SET") {
        st.timer -= dt;
        if (st.timer <= 0) {
            st.targetAngle = validAngles[st.cycleIdx % validAngles.length];
            st.cycleIdx++;
            st.phase = "TURN_TO_LOST";
            st.turnSafety = 0.42;
        }
        return baseLookAngle;
    }

    if (st.phase === "TURN_TO_LOST") {
        st.turnSafety -= dt;
        if (Math.abs(normalizeAngle(st.targetAngle - bot.angle)) <= 0.16 || st.turnSafety <= 0) {
            st.phase = "HOLD_GLANCE";
            st.timer = 0.15;
        }
        return st.targetAngle;
    }

    // HOLD_GLANCE: check the lost angle for 0.15s, then return to set angle for random 0.3-1.0s
    st.timer -= dt;
    if (st.timer <= 0) {
        st.phase = "HOLD_SET";
        st.timer = 0.3 + rnd() * 0.7;
        return baseLookAngle;
    }
    return st.targetAngle;
}

// Universal pre-angle walk-out (both CT & T): pre-aims any upcoming 90°/sharp corner while still behind cover,
// then walks/strafes smoothly past the edge with the crosshair already locked down the new lane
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
    let distToPivot = Infinity;
    let pivotPos = null;

    // Source 1: Detect any blind corner bend directly from A* currentPath (works on every wall, lamp wall & box)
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

        // Confirm it is an actual wall-occluded corner (next lane is blind from current position)
        const probeEnd = getRayObstacleEndpoint(pivot.x, pivot.y, outAng, 175);
        const isBlindBend = !getMapLineOfSight(bot.x, bot.y, next.x, next.y) ||
            !getMapLineOfSight(bot.x, bot.y, probeEnd.x, probeEnd.y);
        if (!isBlindBend) continue;

        chosenAngle = outAng;
        distToPivot = dPivot;
        pivotPos = pivot;
        break;
    }

    // Source 2: Fallback to nearby TACTICAL_CORNERS with sharp hotAngle (catches doorways & exit corners)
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
            distToPivot = d;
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

        // Pre-aim smoothly while walking around the corner without stop-start braking stutters
        bot._cornerPreAlignTimer = 0;
        return { lookAngle: chosenAngle, holdForAlign: false };
    }

    // Hold the locked 90° angle briefly as the body finishes crossing the corner edge (prevents mid-clear snap-back)
    if (bot._cornerPreAngleLatch && world.gameTime < bot._cornerPreAngleLatch.expiresAt &&
        Math.hypot(bot.x - bot._cornerPreAngleLatch.pivotX, bot.y - bot._cornerPreAngleLatch.pivotY) <= 95) {
        bot._cornerPreAlignTimer = 0;
        return { lookAngle: bot._cornerPreAngleLatch.angle, holdForAlign: false };
    }

    bot._cornerPreAngleLatch = null;
    bot._cornerPreAlignTimer = 0;
    return null;
}



// Carrier plants immediately upon entering the bombsite without custom sub-paths

// Finds a short covered crossfire/trade step (tethered to the bot's advantage pocket) without over-chasing off-site
function getImmediateSiteSupportPeek(bot, enemyPos, maxSearchRadius = 250) {
    if (!bot || !enemyPos) return null;
    const isAWP = bot.getEquippedKey?.() === "AWP";

    const sixthSenseLive = isTeamSixthSenseActive(bot.team);
    // Already have direct line of sight (ignoring smoke when Sixth Sense is active) -> hold/weave and shoot
    if (getMapLineOfSight(bot.x, bot.y, enemyPos.x, enemyPos.y) &&
        (sixthSenseLive || (!isInsideSmoke(bot.x, bot.y, 12) && !isSegmentObscuredBySmoke(bot.x, bot.y, enemyPos.x, enemyPos.y)))) {
        return {
            dest: { x: bot.x, y: bot.y },
            lookAngle: Math.atan2(enemyPos.y - bot.y, enemyPos.x - bot.x),
            hold: true
        };
    }
    const cached = bot._siteSupportPeekCache;
    if (cached && world.gameTime < cached.until &&
        Math.hypot(cached.enemyX - enemyPos.x, cached.enemyY - enemyPos.y) < 110 &&
        getMapLineOfSight(cached.dest.x, cached.dest.y, enemyPos.x, enemyPos.y) &&
        !world.firePatches.some(f => f.life > 0.5 && Math.hypot(f.x - cached.dest.x, f.y - cached.dest.y) < f.radius + 36)) {
        return {
            dest: cached.dest,
            lookAngle: Math.atan2(enemyPos.y - cached.dest.y, enemyPos.x - cached.dest.x),
            hold: Math.hypot(cached.dest.x - bot.x, cached.dest.y - bot.y) <= 18
        };
    }
    const searchOrigin = { x: bot.x, y: bot.y };
    const pocketAnchor = bot.areaControlState?.pocket
        ? { x: bot.areaControlState.pocket.x, y: bot.areaControlState.pocket.y }
        : searchOrigin;
    const maxAnchorDrift = Math.max(maxSearchRadius + 30, 280);
    const allies = world.livingT.filter(t => t && t !== bot && !t.isDead);
    const candidates = [];

    // Include corner-peek apex if within support search radius
    const cornerApex = getCornerPeekPrefireTarget(bot, enemyPos.x, enemyPos.y, 0, 0);
    if (cornerApex && Math.hypot(cornerApex.x - searchOrigin.x, cornerApex.y - searchOrigin.y) <= maxSearchRadius) {
        candidates.push(snapToWalkablePos(cornerApex.x, cornerApex.y, bot.radius + 4));
    }

    const stepStride = Math.max(42, Math.round(maxSearchRadius / 6));
    for (let step = 42; step <= maxSearchRadius; step += stepStride) {
        for (let i = 0; i < 16; i++) {
            const ang = (i * Math.PI) / 8;
            const rawX = Math.max(60, Math.min(MAP.width - 60, searchOrigin.x + Math.cos(ang) * step));
            const rawY = Math.max(60, Math.min(MAP.height - 60, searchOrigin.y + Math.sin(ang) * step));
            candidates.push(snapToWalkablePos(rawX, rawY, bot.radius + 4));
        }
    }

    let bestPeek = null;
    let bestScore = -Infinity;

    for (let c = 0; c < candidates.length; c++) {
        const cand = candidates[c];
        const moveDist = Math.hypot(cand.x - bot.x, cand.y - bot.y);
        if (moveDist > maxSearchRadius + 20) continue;
        if (Math.hypot(cand.x - pocketAnchor.x, cand.y - pocketAnchor.y) > maxAnchorDrift) continue;
        if (c4State.isPlanted && Math.hypot(cand.x - c4State.plantX, cand.y - c4State.plantY) > 740) continue;
        if (checkWallCollision(cand.x, cand.y, bot.radius + 4)) continue;
        if (!getMapLineOfSight(cand.x, cand.y, enemyPos.x, enemyPos.y)) continue;
        if (!sixthSenseLive && (isInsideSmoke(cand.x, cand.y, 12) || isSegmentObscuredBySmoke(cand.x, cand.y, enemyPos.x, enemyPos.y))) continue;
        if (world.firePatches.some(f => f.life > 0.5 && Math.hypot(f.x - cand.x, f.y - cand.y) < f.radius + 36)) continue;

        const distToEnemy = Math.hypot(enemyPos.x - cand.x, enemyPos.y - cand.y);
        if (isAWP && distToEnemy < 220) continue;

        let score = -moveDist * 0.48;
        if (hasWallCoverNearby(cand.x, cand.y, 46)) score += 75;
        if (hasBodyClearance(bot.x, bot.y, cand.x, cand.y, bot.radius + 2)) score += 45;

        for (let a = 0; a < allies.length; a++) {
            const ally = allies[a];
            const dAlly = Math.hypot(cand.x - ally.x, cand.y - ally.y);
            if (dAlly < 145) score -= (145 - dAlly) * 3.2;
            const allyAnchor = ally.kiteBaitState?.anchor || ally._claimedMoveDest;
            if (allyAnchor) {
                const dClaim = Math.hypot(cand.x - allyAnchor.x, cand.y - allyAnchor.y);
                if (dClaim < 160) score -= 340 + (160 - dClaim) * 2.2;
                const candAng = Math.atan2(cand.y - enemyPos.y, cand.x - enemyPos.x);
                const allyAng = Math.atan2(allyAnchor.y - enemyPos.y, allyAnchor.x - enemyPos.x);
                if (Math.abs(normalizeAngle(candAng - allyAng)) >= 0.55) {
                    score += 95;
                }
            }
        }

        if (score > bestScore) {
            bestScore = score;
            bestPeek = cand;
        }
    }

    if (!bestPeek) return null;
    bot._siteSupportPeekCache = {
        dest: bestPeek,
        enemyX: enemyPos.x,
        enemyY: enemyPos.y,
        until: world.gameTime + 0.65
    };
    return {
        dest: bestPeek,
        lookAngle: Math.atan2(enemyPos.y - bestPeek.y, enemyPos.x - bestPeek.x),
        hold: Math.hypot(bestPeek.x - bot.x, bestPeek.y - bot.y) <= 18
    };
}
// Finds the cleanest off-axis maneuver destination when hit inside smoke (breaks the bullet line without running into fire)
function findSmokeHitManeuverDest(bot, hitAng, mode) {
    const rad = (bot.radius || TORSO_RADIUS) + 3;
    const isFireAt = (x, y) => world.firePatches.some(f =>
        f && f.life > 0.35 && Math.hypot(f.x - x, f.y - y) < (f.radius + rad + 16)
    );

    let angleOffsets;
    let distances;
    if (mode === "LATERAL_REANCHOR") {
        angleOffsets = [Math.PI / 2, -Math.PI / 2, Math.PI * 0.62, -Math.PI * 0.62];
        distances = [75, 105, 55];
    } else if (mode === "COUNTER_PUSH_OUT") {
        angleOffsets = [Math.PI * 0.32, -Math.PI * 0.32, Math.PI * 0.48, -Math.PI * 0.48];
        distances = [140, 195, 95];
    } else {
        // SILENT_EVADE_COVER & STRAFE_RETURN_BURST: cut perpendicular/angled-away off the spam axis
        angleOffsets = [Math.PI / 2, -Math.PI / 2, Math.PI * 0.68, -Math.PI * 0.68, Math.PI * 0.38, -Math.PI * 0.38];
        distances = [145, 200, 95];
    }

    let bestDest = null;
    let bestScore = -Infinity;

    for (let i = 0; i < angleOffsets.length; i++) {
        const ang = normalizeAngle(hitAng + angleOffsets[i]);
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);

        for (let dIdx = 0; dIdx < distances.length; dIdx++) {
            const dist = distances[dIdx];
            const cand = snapToWalkablePos(bot.x + ca * dist, bot.y + sa * dist, rad);
            if (checkWallCollision(cand.x, cand.y, rad)) continue;
            if (isFireAt(cand.x, cand.y)) continue;
            if (!hasBodyClearance(bot.x, bot.y, cand.x, cand.y, bot.radius + 1.5)) continue;

            const actualDist = Math.hypot(cand.x - bot.x, cand.y - bot.y);
            if (actualDist < 42) continue;

            const exitsSmoke = !isInsideSmoke(cand.x, cand.y, 12);
            const hasCover = hasWallCoverNearby(cand.x, cand.y, 44);
            let score = actualDist * 0.20;

            if (mode === "LATERAL_REANCHOR") {
                score += exitsSmoke ? -90 : 120;
                if (hasCover) score += 65;
            } else if (mode === "COUNTER_PUSH_OUT") {
                score += exitsSmoke ? 155 : 20;
                if (hasCover) score += 35;
            } else {
                score += exitsSmoke ? 165 : 15;
                if (hasCover) score += 85;
            }
            // Prefer cleaner perpendicular cut over shallow diagonal angles
            score -= Math.abs(Math.abs(angleOffsets[i]) - Math.PI / 2) * 45;

            if (score > bestScore) {
                bestScore = score;
                bestDest = cand;
            }
        }
    }

    if (bestDest) return bestDest;
    // Fallback if pinned against a tight corridor: step straight away from incoming fire axis
    const awayAng = normalizeAngle(hitAng + Math.PI);
    return snapToWalkablePos(bot.x + Math.cos(awayAng) * 115, bot.y + Math.sin(awayAng) * 115, rad);
}

function getGrenadeDangerCenter(g) {
    let dangerX = g.x;
    let dangerY = g.y;
    let gSpd = 0;
    if (Number.isFinite(g.vx) && Number.isFinite(g.vy)) {
        gSpd = Math.hypot(g.vx, g.vy);
        if (gSpd > 30) {
            const flyAng = Math.atan2(g.vy, g.vx);
            const lookAheadSec = Math.min(0.42, Math.max(0.18, g.fuse || 0.30));
            const projDist = Math.min(260, gSpd * lookAheadSec);
            const rayStop = getRayObstacleEndpoint(g.x, g.y, flyAng, projDist);
            dangerX = rayStop.x - Math.cos(flyAng) * 10;
            dangerY = rayStop.y - Math.sin(flyAng) * 10;
        }
    }
    return { x: dangerX, y: dangerY, speed: gSpd };
}

function findSafeGrenadeEvadeDest(bot, nade, dangerX, dangerY, evadeDist) {
    const now = world.gameTime;
    const rad = bot.radius || TORSO_RADIUS;

    // Keep one latched safe escape spot per grenade so bots never flip left/right into walls
    const latch = bot._nadeEvadeLatch;
    if (latch && latch.nade === nade && now < latch.until && (bot.stuckTime || 0) < 0.14) {
        const dLatchNow = Math.hypot(latch.dest.x - nade.x, latch.dest.y - nade.y);
        const dLatchPred = Math.hypot(latch.dest.x - dangerX, latch.dest.y - dangerY);
        const latchBehindWall = !getMapLineOfSight(latch.dest.x, latch.dest.y, dangerX, dangerY) &&
            !getMapLineOfSight(latch.dest.x, latch.dest.y, nade.x, nade.y);
        const latchInFire = world.firePatches.some(f =>
            f && f.life > 0.35 && Math.hypot(f.x - latch.dest.x, f.y - latch.dest.y) < (f.radius + rad + 14)
        );
        if (!latchInFire &&
            !checkWallCollision(latch.dest.x, latch.dest.y, rad + 4) &&
            (latchBehindWall || Math.min(dLatchNow, dLatchPred) >= Math.max(evadeDist * 0.85, 190))) {
            return latch.dest;
        }
    }

    const awayAng = Math.atan2(bot.y - dangerY, bot.x - dangerX);
    const allies = (bot.team === "CT" ? world.livingCT : world.livingT).filter(m => m && m !== bot && !m.isDead);
    const candidates = [];

    // 1. Sample 16 radial directions x 3 distances (escapes even when backed into a 90-deg wall corner)
    const stepDists = [
        Math.max(150, evadeDist * 0.70),
        Math.max(220, evadeDist * 0.95),
        Math.max(290, evadeDist + 55)
    ];
    for (let i = 0; i < 16; i++) {
        const off = (i === 0) ? 0 : ((i % 2 === 1 ? 1 : -1) * Math.ceil(i / 2) * (Math.PI / 8));
        const ang = normalizeAngle(awayAng + off);
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);
        for (let dIdx = 0; dIdx < stepDists.length; dIdx++) {
            const dist = stepDists[dIdx];
            candidates.push({
                x: Math.max(70, Math.min(MAP.width - 70, bot.x + ca * dist)),
                y: Math.max(70, Math.min(MAP.height - 70, bot.y + sa * dist))
            });
        }
    }

    // 2. Include nearby tactical corners so bots exit tight cubbies/doorways cleanly
    for (let i = 0; i < TACTICAL_CORNERS.length; i++) {
        const c = TACTICAL_CORNERS[i];
        const dBot = Math.hypot(c.x - bot.x, c.y - bot.y);
        if (dBot >= 85 && dBot <= 360) {
            candidates.push({ x: c.x, y: c.y });
        }
    }

    let bestDest = null;
    let bestScore = -Infinity;

    for (let i = 0; i < candidates.length; i++) {
        const cand = snapToWalkablePos(candidates[i].x, candidates[i].y, rad + 6);
        if (checkWallCollision(cand.x, cand.y, rad + 5)) continue;
        if (world.firePatches.some(f => f && f.life > 0.35 && Math.hypot(f.x - cand.x, f.y - cand.y) < (f.radius + rad + 16))) {
            continue;
        }

        const moveDist = Math.hypot(cand.x - bot.x, cand.y - bot.y);
        if (moveDist < 42) continue;

        const dPred = Math.hypot(cand.x - dangerX, cand.y - dangerY);
        const dNow = Math.hypot(cand.x - nade.x, cand.y - nade.y);
        const minDangerDist = Math.min(dPred, dNow);
        const behindWallCover = !getMapLineOfSight(cand.x, cand.y, dangerX, dangerY) &&
            !getMapLineOfSight(cand.x, cand.y, nade.x, nade.y);
        const clearStraightRun = hasBodyClearance(bot.x, bot.y, cand.x, cand.y, rad + 3);

        // Penalize dead-end corner pockets surrounded by walls so bots run OUT of cubbies
        let blockedRays = 0;
        for (let r = 0; r < 8; r++) {
            const ra = (r * Math.PI) / 4;
            if (checkWallCollision(cand.x + Math.cos(ra) * 34, cand.y + Math.sin(ra) * 34, 8)) {
                blockedRays++;
            }
        }

        let score = minDangerDist * 1.15 - moveDist * 0.42;
        if (minDangerDist >= evadeDist + 30) score += 260;
        if (behindWallCover) score += 175;
        if (clearStraightRun) score += 190;
        if (blockedRays >= 5) score -= 220;

        for (let a = 0; a < allies.length; a++) {
            const dAlly = Math.hypot(cand.x - allies[a].x, cand.y - allies[a].y);
            if (dAlly < 68) score -= (68 - dAlly) * 2.5;
        }

        if (score > bestScore) {
            bestScore = score;
            bestDest = cand;
        }
    }

    const resolved = bestDest || snapToWalkablePos(bot.x + Math.cos(awayAng) * 140, bot.y + Math.sin(awayAng) * 140, rad + 6);
    bot._nadeEvadeLatch = { nade, dest: resolved, until: now + 0.55 };
    return resolved;
}

/* ==========================================================================
   MAIN BOT AI UPDATE ENTRYPOINT
   ========================================================================== */
export function updateBotAI(bot, dt) {
    recordCTChokeExperience();

    if (bot.isDead) {
        if (bot.isDefusing || (c4State.designatedDefuser === bot && c4State.isBeingDefused)) {
            bot.isDefusing = false;
            c4State.isBeingDefused = false;
            c4State.defuseProgress = 0;
        }
        if (bot.executePhase === "PLANT_LOCK" || c4State.planter === bot) {
            bot.executePhase = "BREACH";
            c4State.plantProgress = 0;
            c4State.planter = null;
        }
        return;
    }
    if (matchState.roundPhase === "BUY_TIME") return;

    // Practice Mode: Freeze Toggle + 10s Infinite-Money Buy Window + Always-Know-Player Hunter AI
    if (world.gameMode === "PRACTICE") {
        if (practiceState.botsFrozen) {
            bot.isMoving = false;
            bot.isCrouching = false;
            bot.isSilentWalking = false;
            bot.isScoped = false;
            bot.targetEnemy = null;
            bot.pendingUtilityThrow = null;
            bot.postThrowHoldState = null;
            brakeBot(bot, dt);
            return;
        }

        if ((bot.practiceBuyWindow || 0) > 0) {
            bot.practiceBuyWindow = Math.max(0, bot.practiceBuyWindow - dt);
            const pKey = bot.primaryKey;
            const needsGear = !pKey || bot.armor < 50 ||
                ((bot.clips?.[pKey] || 0) + (bot.reserves?.[pKey] || 0) <= 0);
            if (needsGear) {
                runPracticeBotBuy(bot);
            }
        }

        decayBotTimers(bot, dt);
        evaluateAntiFlashReflex(bot, dt);

        const sensors = scanBotSensors(bot, dt);
        const { priorityEnemy, priorityDist } = sensors;
        const playerTarget = (world.player && !world.player.isDead && world.player.team !== bot.team)
            ? world.player
            : null;

        const hasCloseThreat = Boolean(priorityEnemy && priorityDist < 260);
        if (processPendingUtilityThrow(bot, dt, hasCloseThreat)) {
            return;
        }

        if (!playerTarget) {
            bot.targetEnemy = null;
            bot.isScoped = false;
            tryTacticalReload(bot);
            brakeBot(bot, dt);
            return;
        }

        bot.lastSeenEnemy = playerTarget;
        bot.lastSeenEnemyPos = { x: playerTarget.x, y: playerTarget.y, time: world.gameTime };
        bot.lastHeardSound = { x: playerTarget.x, y: playerTarget.y, shooter: playerTarget, time: world.gameTime, type: "visual" };

        const distToPlayer = Math.hypot(playerTarget.x - bot.x, playerTarget.y - bot.y);
        const engageRange = bot.getEquippedKey() === "AWP" ? 780 : 520;
        const canEngageDirect = (priorityEnemy === playerTarget) || (
            (bot.blindTimer || 0) <= 1.2 &&
            distToPlayer <= engageRange &&
            !isInsideSmoke(bot.x, bot.y, 12) &&
            !isInsideSmoke(playerTarget.x, playerTarget.y, 12) &&
            getMapLineOfSight(bot.x, bot.y, playerTarget.x, playerTarget.y)
        );

        if (canEngageDirect) {
            if (bot.targetEnemy !== playerTarget) {
                bot.targetEnemy = playerTarget;
                bot.targetLockTimer = 0.75;
                bot.reactionTimer = 0;
            }
            const aimPoint = getBotCombatAimPoint(bot, playerTarget, dt);
            executeBotGunplay(bot, playerTarget, aimPoint, distToPlayer, dt, false);
            return;
        }

        bot.targetEnemy = null;
        bot.reactionTimer = 0;
        bot.isScoped = false;
        bot.isCrouching = false;
        bot.isSilentWalking = false;
        tryTacticalReload(bot);

        if (bot.getEquippedKey() === "AWP" && ((bot.awpBoltTimer || 0) > 0 || bot.isReloading)) {
            if (!bot.awpCoverSpot || Math.hypot(bot.awpCoverSpot.x - bot.x, bot.awpCoverSpot.y - bot.y) > 360) {
                bot.awpCoverSpot = findTacticalCover(bot, playerTarget.x, playerTarget.y);
            }
            const coverDist = Math.hypot(bot.awpCoverSpot.x - bot.x, bot.awpCoverSpot.y - bot.y);
            if (coverDist > 14) {
                steerBotToDestination(bot, bot.awpCoverSpot.x, bot.awpCoverSpot.y, 200, dt, { stopRadius: 10, autoAim: false });
            } else {
                brakeBot(bot, dt);
            }
            updateBotHeadOrientation(bot, Math.atan2(playerTarget.y - bot.y, playerTarget.x - bot.x), coverDist > 14 && bot.isMoving, true, dt);
            return;
        }

        if (bot.activeSlot === 3 || bot.activeSlot === 6) {
            bot.selectSlot(bot.primaryKey ? 1 : (bot.secondaryKey ? 2 : 3));
        }

        const huntDest = snapToWalkablePos(playerTarget.x, playerTarget.y, bot.radius + 4);
        const preAimAng = getForwardCornerPreAimAngle(bot, huntDest.x, huntDest.y);
        const lookAng = preAimAng ?? Math.atan2(playerTarget.y - bot.y, playerTarget.x - bot.x);
        bot.forwardProgressAngle = Math.atan2(huntDest.y - bot.y, huntDest.x - bot.x);

        steerBotToDestination(bot, huntDest.x, huntDest.y, 195, dt, { stopRadius: 18, autoAim: false });
        updateBotHeadOrientation(bot, lookAng, bot.isMoving, true, dt);
        return;
    }

    // 1. Decay Timers, Reflexes & Sensor Sweep
    decayBotTimers(bot, dt);
    evaluateAntiFlashReflex(bot, dt);

    if (bot.spawnExitDelay > 0) {
        bot.spawnExitDelay -= dt;
        brakeBot(bot, dt);
        return;
    }

    if (bot.lastHitBy && !bot.lastHitBy.isDead && (world.gameTime - bot.lastHitTime < 0.75)) {
        bot.visionScanThrottle = 0;
    }

    const sensors = scanBotSensors(bot, dt);
    const { priorityEnemy, closestEnemy, priorityDist, smokeEnemyTarget, smokeCueType, visibleSmokeSpark, blockingSmokeCloud } = sensors;
    fuzzAcousticFootstep(bot);
    trackBotExposureAndAudio(bot, priorityEnemy, closestEnemy, dt);

    const hasCloseCombatThreat = Boolean(
        (priorityEnemy && priorityDist < 260) ||
        (closestEnemy && Math.hypot(closestEnemy.x - bot.x, closestEnemy.y - bot.y) < 240)
    );
    const sixthSenseLive = isTeamSixthSenseActive(bot.team);
    const exposedToVisibleEnemy = Boolean(
        priorityEnemy &&
        (sixthSenseLive || !isInsideSmoke(bot.x, bot.y, 12)) &&
        getMapLineOfSight(bot.x, bot.y, priorityEnemy.x, priorityEnemy.y)
    );
    const abortUtilityForSight = Boolean(
        hasCloseCombatThreat ||
        (bot.postThrowHoldState && exposedToVisibleEnemy)
    );
    if (processPendingUtilityThrow(bot, dt, abortUtilityForSight)) {
        return;
    }

    const hasActiveVisualOrGunfight = Boolean(
        bot.targetEnemy && !bot.targetEnemy.isDead &&
        getMapLineOfSight(bot.x, bot.y, bot.targetEnemy.x, bot.targetEnemy.y) &&
        ((sixthSenseLive && !bot.targetEnemy.isApocalypseClone) || !isInsideSmoke(bot.targetEnemy.x, bot.targetEnemy.y, 12))
    );
    const urgentNearbySound = (!hasActiveVisualOrGunfight &&
        !priorityEnemy &&
        (bot.blindTimer || 0) <= 0.35 &&
        !bot.isDefusing &&
        bot.executePhase !== "PLANT_LOCK" &&
        !bot.pendingUtilityThrow &&
        !bot.postThrowHoldState)
        ? getUrgentNearbySound(bot, 320, 0.95)
        : null;

    if (urgentNearbySound) {
        const isNewAlertEpisode = world.gameTime >= (bot._nearbySoundAlertUntil || 0);
        bot._nearbySoundAlertUntil = world.gameTime + 1.25;

        const urgentHasContact = urgentNearbySound.dist <= 200 ||
            Boolean(resolveSoundContactPoint(bot, urgentNearbySound.x, urgentNearbySound.y, 0, 0, 380));
        bot.isolatedRearCheckRemaining = 0;
        if (urgentHasContact) {
            bot.holdStartTime = null;
            bot.hasHeldWaypoint = false;
            bot.isHoldingCrossfire = false;
            bot.isWallHuggingHold = false;
            bot.isADPeeking = false;
            bot.isScoped = false;
            bot.nearbySoundFocusUntil = world.gameTime + 0.85;
        }

        // Only clear pocket holds & apply reaction delay ONCE per alert episode (prevents 60Hz pocket re-rolling)
        if (isNewAlertEpisode) {
            bot.areaControlState = null;
            bot.tSiteGuardSlot = null;
            bot.lastReactedNearbySoundTime = urgentNearbySound.time;
            bot.nearbySoundReactionTimer = 0.12 + rnd() * 0.08;
        }

        if (bot.nearbySoundReactionTimer > 0) {
            bot.nearbySoundReactionTimer -= dt;
            if (!getDifficultyConfig().allowPrefire) {
                brakeBot(bot, dt);
                return;
            }
        } else {
            // Clear non-visual forward locks so Priority 5 cannot pull the bot's head back away from the runner
            bot.combatCommitmentTimer = 0;
            bot.lastCombatTarget = null;
            bot.cornerDuelMemory = null;
            bot.preshootState = null;
            bot._superRangeBurst = null;

            if (urgentHasContact) {
                const baseSoundAng = Math.atan2(urgentNearbySound.y - bot.y, urgentNearbySound.x - bot.x);
                const isSmokeCue = urgentNearbySound.type === "smoke_rumble" ||
                    isInsideSmoke(urgentNearbySound.x, urgentNearbySound.y, 16);
                const sweepOffset = isSmokeCue ? Math.sin(world.gameTime * 2.2 + (bot.id || 0)) * 0.20 : 0;
                const targetAlertAng = normalizeAngle(baseSoundAng + sweepOffset);

                const lockedUrgent = bot._urgentSoundLookAngle !== undefined &&
                    world.gameTime < (bot._urgentSoundLatchUntil || 0) &&
                    Math.abs(normalizeAngle(baseSoundAng - bot._urgentSoundLookAngle)) > 0.65;
                if (!lockedUrgent) {
                    bot._urgentSoundLookAngle = targetAlertAng;
                    bot._urgentSoundLatchUntil = world.gameTime + 0.50;
                }
                bot._urgentSoundLookUntil = world.gameTime + 0.65;
                bot.gazeCueLock = { angle: bot._urgentSoundLookAngle, isUrgent: true, until: world.gameTime + 1.1 };
            }
        }
    }

    // 2. Immediate CT Stick-Defuse & Passive World Checks

    // 2. Immediate CT Stick-Defuse & Passive World Checks
    const allTerroristsDead = c4State.isPlanted && world.livingT.length === 0;
    if (bot.team === "CT" && allTerroristsDead) {
        if (!c4State.designatedDefuser || c4State.designatedDefuser.isDead || !c4State.isBeingDefused) {
            const aliveCTs = world.livingCT.filter(c => c && !c.isDead).sort((a, b) =>
                (Math.hypot(c4State.plantX - a.x, c4State.plantY - a.y) - (a.hasDefuseKit ? 180 : 0)) -
                (Math.hypot(c4State.plantX - b.x, c4State.plantY - b.y) - (b.hasDefuseKit ? 180 : 0))
            );
            if (aliveCTs[0]) c4State.designatedDefuser = aliveCTs[0];
        }
    }

    const ctTactic = (bot.team === "CT" && c4State.isPlanted)
        ? evaluateCTDefuseTactic(bot, closestEnemy, priorityEnemy)
        : "NONE";

    if (bot.isDefusing && ctTactic !== "STICK_DEFUSE" && ctTactic !== "DEFUSE_BOMB" && ctTactic !== "FAKE_DEFUSE") {
        bot.isDefusing = false;
        if (c4State.designatedDefuser === bot) {
            c4State.isBeingDefused = false;
            c4State.defuseProgress = 0;
        }
    }

    if (ctTactic === "STICK_DEFUSE") {
        bot.isPatrolling = false;
        bot.isCrouching = true;
        if (!bot.isDefusing) audio.playDefuseClick(c4State.plantX, c4State.plantY);
        bot.isDefusing = true;
        c4State.designatedDefuser = bot;
        c4State.isBeingDefused = true;
        c4State.lastDefuseSoundTime = world.gameTime;
        brakeBot(bot, dt);

        const stickWatchAngle = getOutwardDefuseWatchAngle(bot);
        bot.angle = rotateTowardsDamped(bot.angle, stickWatchAngle, 12.0, dt);

        const defuseTime = bot.hasDefuseKit ? 5.0 : 10.0;
        c4State.defuseProgress += dt / defuseTime;
        if (c4State.defuseProgress >= 1.0) triggerC4Defused();
        return;
    }

    const roundElapsed = 115 - matchState.roundTimer;
    const inSiteABox = isStrictlyInsideSite(bot.x, bot.y, MAP.siteA);
    const inSiteBBox = isStrictlyInsideSite(bot.x, bot.y, MAP.siteB);
    const inAnySiteBox = inSiteABox || inSiteBBox;

    processPassiveObjectiveEvents(bot);
    updateBaseAWPScope(bot, priorityEnemy);

    const isSoloTClutch = bot.team === "T" && !c4State.isPlanted && world.livingT.length === 1;
    const isTClockUnder20s = bot.team === "T" && !c4State.isPlanted && matchState.roundTimer <= 20.0;

    // Dynamic Role Escalation: if no other living T is actively pushing ahead (e.g. only SUPPORT/AWPER left or 1vN),
    // promote this bot out of passive waiting roles so nobody stands still waiting for teammates to act.
    const tInitiativeSiteRect = (bot.assignedSite === "B" ? MAP.siteB : MAP.siteA);
    const botDistToObjSite = tInitiativeSiteRect
        ? Math.hypot(tInitiativeSiteRect.safeSpot.x - bot.x, tInitiativeSiteRect.safeSpot.y - bot.y)
        : Infinity;
    const hasActiveAllyPushingAhead = bot.team === "T" && !c4State.isPlanted && world.livingT.some(m => {
        if (!m || m === bot || m.isDead) return false;
        const mDist = tInitiativeSiteRect
            ? Math.hypot(tInitiativeSiteRect.safeSpot.x - m.x, tInitiativeSiteRect.safeSpot.y - m.y)
            : Infinity;
        const mMovingForward = Math.hypot(m.vx || 0, m.vy || 0) > 45;
        const mIsEntryAhead = m.archetype === "ENTRY" && mDist < botDistToObjSite + 140;
        const mCloserAndActive = (mDist + 65 < botDistToObjSite) && (mMovingForward || !m.isBot);
        return mIsEntryAhead || mCloserAndActive;
    });
    const tMustTakeInitiative = bot.team === "T" && !c4State.isPlanted &&
        (isSoloTClutch || isTClockUnder20s || !hasActiveAllyPushingAhead);

    if (isSoloTClutch) {
        // Hard-clear passive squad-waiting roles every tick in a 1vN so a solo T never freezes on a stale role order
        pincerState.breachInitiated = true;
        if (bot.tacticalOrder && bot.tacticalOrder.role !== "OBJECTIVE_PLANT") {
            bot.tacticalOrder = null;
        }
        bot.tSiteGuardSlot = null;
        if (bot.macroGoal && (bot.macroGoal.type === "ALT_HOLD" || bot.macroGoal.type === "SOUND_OFFANGLE")) {
            bot.macroGoal = null;
        }
    }

    if ((isSoloTClutch || isTClockUnder20s) && (!bot.soloClutchCommitted || (isTClockUnder20s && !bot.soloClockUrgentTriggered))) {
        const refT = (c4State.carrier && !c4State.carrier.isDead) ? c4State.carrier : bot;
        const clutchPlan = evaluateSoloClutchSiteChoice(refT, 20.0);
        if (isSoloTClutch) bot.soloClutchCommitted = true;
        if (isTClockUnder20s) bot.soloClockUrgentTriggered = true;
        pincerState.breachInitiated = true;

        const chosenKey = clutchPlan?.stratKey || world.currentTStrategyKey;
        const chosenStrat = T_STRATEGIES[chosenKey] || T_STRATEGIES[world.currentTStrategyKey];
        if (chosenStrat) {
            world.currentTStrategyKey = chosenKey;
            world.lastTRotationTime = world.gameTime;
            bot.assignedSite = chosenStrat.targetSite;
            bot.executePhase = "BREACH";
            bot.siteObjectiveLock = true;
            bot.customMazeRoute = null;
            bot.customALaneRoute = null;
            bot.tAttackPeekState = null;
            bot.smokeHoldState = null;
            bot.smokeBackoutHold = null;
            bot.tacticalOrder = null;
            bot.macroGoal = null;
            bot.areaControlState = null;
            bot.tSiteGuardSlot = null;
            bot.fireHoldState = null;
            bot.arrivedAtTargetSite = false;
            bot.isHoldingCrossfire = false;
            bot.isPatrolling = false;

            bot.dynamicNodePlan = null;
            resolveDynamicTNodePath(bot, chosenStrat.targetSite);
            bot.planIndex = 0;
            bot.maxPlanIndex = 0;
            bot.isFollowingPlanRoute = true;
            bot.currentPath = [];
        }
    }

    const isUnarmedC4Carrier = bot.team === "T" && bot.hasC4 && !c4State.isPlanted && bot.executePhase === "PLANT_LOCK";
    const activeTCallerRoleEarly = (bot.team === "T" && world.tCallerState?.round === matchState.roundNumber)
        ? world.tCallerState.directives?.[bot.id]?.role
        : null;
    const isTDisengaging = Boolean(
        bot.team === "T" && !c4State.isPlanted && (
            activeTCallerRoleEarly === "RETREAT_DISENGAGE" ||
            activeTCallerRoleEarly === "ROTATE_OPEN_SITE" ||
            (activeTCallerRoleEarly !== "BAIT_AND_KITE" && bot.tDisengageUntil && world.gameTime < bot.tDisengageUntil)
        )
    );
    const isTPlantPriority = Boolean(
        bot.team === "T" && !c4State.isPlanted && !c4State.isDropped &&
        world.tCallerState?.round === matchState.roundNumber &&
        (world.tCallerState.activeCall?.type === "ATTACK" ||
            world.tCallerState.activeCall?.type === "PLANT_EXECUTE" ||
            world.tCallerState.activeCall?.type === "COVER_CARRIER_PLANT")
    );
    const retakeTargetSite = c4State.plantSite === "B" ? MAP.siteB : MAP.siteA;
    bot.isApproachingSite = (bot.team === "T")
        ? (!c4State.isPlanted && !inAnySiteBox)
        : (c4State.isPlanted
            ? !isInsideExpandedSite(bot.x, bot.y, retakeTargetSite)
            : (!bot.hasReachedAssignedSite && !bot.isHoldingCrossfire && !bot.isPatrolling));

    // =====================================================================
    // PRIORITY 1: IMMINENT C4 — T OPPOSITE-SITE PUSH / CT BLAST EVACUATION
    // =====================================================================
    if (!c4State.isPlanted) {
        bot.oppositeSitePushActive = false;
    }

    const distToPlantedC4 = c4State.isPlanted ? Math.hypot(bot.x - c4State.plantX, bot.y - c4State.plantY) : Infinity;
    const defuseDuration = bot.hasDefuseKit ? 5.0 : 10.0;
    const timeNeededToDefuse = (1.0 - c4State.defuseProgress) * defuseDuration;
    const walkTimeToC4 = distToPlantedC4 / 170;
    const isDefuser = c4State.isPlanted && (bot === c4State.designatedDefuser || !c4State.designatedDefuser || c4State.designatedDefuser.isDead);
    const canDefuseInTime = isDefuser && (c4State.timer > (timeNeededToDefuse + walkTimeToC4 + 0.3));

    // Check whether any living CT can still start or finish a defuse before detonation
    const anyCTHasKit = world.livingCT.some(c => c && !c.isDead && c.hasDefuseKit);
    const activeDefuser = c4State.designatedDefuser;
    const effDefuseDur = anyCTHasKit ? 5.0 : ((activeDefuser && !activeDefuser.isDead && activeDefuser.hasDefuseKit) ? 5.0 : 10.0);
    const remActiveDefuse = c4State.isBeingDefused
        ? (1.0 - (c4State.defuseProgress || 0)) * effDefuseDur
        : Infinity;
    const activeDefuseViable = c4State.isBeingDefused && (c4State.timer > remActiveDefuse + 0.15);
    const tLeaveClock = world.livingCT.length === 0 ? 9.5 : (anyCTHasKit ? 4.4 : 8.8);
    if (bot.oppositeSitePushActive && (activeDefuseViable || (c4State.isBeingDefused && c4State.timer > (anyCTHasKit ? 4.5 : 9.0)))) {
        bot.oppositeSitePushActive = false;
    }

    const isTOppositeSitePush = c4State.isPlanted && bot.team === "T" &&
        !activeDefuseViable &&
        (bot.oppositeSitePushActive || c4State.timer <= tLeaveClock);
    const isCTBombImminent = c4State.isPlanted && bot.team === "CT" && c4State.timer <= 7.0 && !canDefuseInTime;
    const isBombImminent = isTOppositeSitePush || isCTBombImminent;

    if (isTOppositeSitePush && !priorityEnemy && !closestEnemy) {
        executeTOppositeSiteAttack(bot, dt);
        return;
    }

    if (isCTBombImminent && distToPlantedC4 < 750) {
        handleImminentC4Evacuation(bot, priorityEnemy, distToPlantedC4, dt);
        return;
    }

    // =====================================================================
    // PRIORITY 2: C4 PLANTING & DEFUSING LOCKS (REQUIRES OCCUPIED SITE & NO NEARBY ENEMIES)
    // =====================================================================
    const cancelBotPlant = (hadPressure = false) => {
        if (bot.executePhase === "PLANT_LOCK") bot.executePhase = "BREACH";
        if (c4State.planter === bot) {
            c4State.plantProgress = 0;
            c4State.planter = null;
            if (hadPressure) {
                bot.plantRetryCooldown = world.gameTime + 1.35;
            }
        }
        bot.isCrouching = false;
        if (bot.activeSlot === 6) {
            bot.selectSlot(bot.primaryKey ? 1 : (bot.secondaryKey ? 2 : 3));
        }
    };

    const canSeeGrenade = (g) =>
        (bot.blindTimer || 0) <= 0.35 &&
        !isInsideSmoke(bot.x, bot.y, 8) &&
        !isInsideSmoke(g.x, g.y, 8) &&
        !isSegmentObscuredBySmoke(bot.x, bot.y, g.x, g.y) &&
        getMapLineOfSight(bot.x, bot.y, g.x, g.y);

    const incomingHEDanger = world.grenades.some(g => {
        if (!g || (g.type !== "HEGRENADE" && g.type !== "MOLOTOV")) return false;
        if (g.owner === bot || !canSeeGrenade(g)) return false;
        const pred = getGrenadeDangerCenter(g);
        const dangerRad = g.isPrimeUtility ? 345 : 250;
        return Math.min(Math.hypot(g.x - bot.x, g.y - bot.y), Math.hypot(pred.x - bot.x, pred.y - bot.y)) < dangerRad;
    });

    const activePlantSiteRect = inSiteABox ? MAP.siteA : (inSiteBBox ? MAP.siteB : null);
    const activePlantSiteKey = inSiteABox ? "A" : "B";
    const carrierInActiveSmoke = isInsideSmoke(bot.x, bot.y, 4);
    const isUrgentPlantClock = matchState.roundTimer <= 11.5;

    if (bot.fakePlantRound !== matchState.roundNumber) {
        bot.fakePlantRound = matchState.roundNumber;
        bot.fakePlantUsedThisRound = false;
        bot.fakePlantRollCheckedSite = null;
        bot.fakePlantStartTime = 0;
        bot.fakePlantBaitUntil = 0;
        bot._evoSmokePlantRoll = undefined;
    }

    const tPlantEvo = (bot.team === "T" && bot.hasC4 && !c4State.isPlanted) ? getActiveTPlantTactic() : null;
    const carrierInPlantSmoke = carrierInActiveSmoke || isInsideSmoke(bot.x, bot.y, 12) ||
        world.grenades.some(g => g.type === "SMOKE" && Math.hypot(g.x - bot.x, g.y - bot.y) < 160);
    const wasShotDuringPlant = Boolean(
        bot.lastHitBy && !bot.lastHitBy.isDead && (world.gameTime - (bot.lastHitTime || -99) < 0.85)
    );
    const safePlantEnemyDist = tPlantEvo ? (tPlantEvo.safeEnemyDist ?? 260) : 260;

    const isImmediateCloseEnemy = (enemy) => {
        if (!enemy || enemy.isDead) return false;
        const d = Math.hypot(enemy.x - bot.x, enemy.y - bot.y);
        if (d < 165) return true;
        const unsmokedDirectLOS = !carrierInPlantSmoke &&
            !isInsideSmoke(enemy.x, enemy.y, 12) &&
            !isSegmentObscuredBySmoke(enemy.x, enemy.y, bot.x, bot.y) &&
            getMapLineOfSight(enemy.x, enemy.y, bot.x, bot.y);
        return unsmokedDirectLOS && d < Math.max(260, safePlantEnemyDist);
    };

    const enemySeenNearPlant = Boolean(
        wasShotDuringPlant ||
        isImmediateCloseEnemy(priorityEnemy) ||
        isImmediateCloseEnemy(closestEnemy)
    );
    updatePostPlantLostAngles();
    updateTPostPlantRetakeMemory();
    updateCTPostPlantHoldMemory();
    updateDefuseSoundEpisodeTracker();

    const enemyHeardNearPlant = Boolean(
        !isUrgentPlantClock &&
        activePlantSiteRect &&
        bot.lastHeardSound &&
        (world.gameTime - bot.lastHeardSound.time < 1.5) &&
        (!bot.lastHeardSound.shooter || bot.lastHeardSound.shooter.team !== "T") &&
        Math.hypot(bot.lastHeardSound.x - bot.x, bot.lastHeardSound.y - bot.y) < 165 &&
        getMapLineOfSight(bot.x, bot.y, bot.lastHeardSound.x, bot.lastHeardSound.y)
    );

    if (bot.team === "T" && bot.hasC4 && !c4State.isPlanted && (inAnySiteBox || bot.executePhase === "PLANT_LOCK")) {
        const directUrgentDanger = Boolean(
            wasShotDuringPlant ||
            (closestEnemy && !closestEnemy.isDead &&
                Math.hypot(closestEnemy.x - bot.x, closestEnemy.y - bot.y) < 300 &&
                getLineOfSight(bot.x, bot.y, closestEnemy.x, closestEnemy.y))
        );
        const plantUnderPressure = carrierInActiveSmoke
            ? false
            : (isUrgentPlantClock ? directUrgentDanger : (incomingHEDanger || enemySeenNearPlant || enemyHeardNearPlant));
        const plantOnCooldown = !isUrgentPlantClock && !carrierInActiveSmoke &&
            (world.gameTime < (bot.plantRetryCooldown || 0) || world.gameTime < (bot.fakePlantBaitUntil || 0));

        if (!inAnySiteBox || plantUnderPressure || (plantOnCooldown && !bot.fakePlantStartTime)) {
            bot.sitePlantSeekStart = 0;
            bot.fakePlantStartTime = 0;
            cancelBotPlant(plantUnderPressure);
        } else if (bot.fakePlantStartTime > 0) {
            brakeBot(bot, dt);
            bot.selectSlot(6);
            bot.isCrouching = true;
            const plantFacingAngle = inSiteABox ? Math.PI : 0;
            bot.angle = rotateTowardsDamped(bot.angle, plantFacingAngle, 8.0, dt);

            if (world.gameTime - bot.fakePlantStartTime >= 0.45) {
                const baitDur = tPlantEvo ? (tPlantEvo.fakeBaitHoldSec ?? 1.40) : 1.40;
                bot.fakePlantStartTime = 0;
                bot.fakePlantBaitUntil = world.gameTime + baitDur;
                bot.plantRetryCooldown = Math.max(bot.plantRetryCooldown || 0, bot.fakePlantBaitUntil);
                cancelBotPlant(false);
            }
            return;
        } else {
            let readyToLockPlant = bot.executePhase === "PLANT_LOCK" || isUrgentPlantClock || carrierInActiveSmoke;
            if (!readyToLockPlant) {
                if (!bot.sitePlantSeekStart) bot.sitePlantSeekStart = world.gameTime;
                const safestSpot = findSafestPlantSpot(bot, activePlantSiteKey);
                const distToSafest = Math.hypot(safestSpot.x - bot.x, safestSpot.y - bot.y);
                const seekTimedOut = (world.gameTime - bot.sitePlantSeekStart) >= 2.0;
                readyToLockPlant = distToSafest <= 40 || seekTimedOut;
            }

            if (readyToLockPlant) {
                if (bot.executePhase !== "PLANT_LOCK" && tPlantEvo && !isUrgentPlantClock &&
                    !carrierInActiveSmoke && !bot.fakePlantUsedThisRound &&
                    world.livingCT.length > 0 && matchState.roundTimer > 11.5 &&
                    bot.fakePlantRollCheckedSite !== activePlantSiteKey) {
                    bot.fakePlantRollCheckedSite = activePlantSiteKey;
                    const isClutchBait = world.livingT.length <= 2 && world.livingCT.length <= 2;
                    const fRange = tPlantEvo.fakeTriggerRange ?? 540;
                    const ctHeardClose = Boolean(
                        bot.lastHeardSound && (world.gameTime - bot.lastHeardSound.time < 4.5) &&
                        (!bot.lastHeardSound.shooter || bot.lastHeardSound.shooter.team === "CT") &&
                        Math.hypot(bot.lastHeardSound.x - bot.x, bot.lastHeardSound.y - bot.y) <= fRange
                    );
                    const ctIntelClose = Object.values(world.sharedEnemyIntelT || {}).some(i =>
                        i && i.enemy && !i.enemy.isDead && (world.gameTime - i.time < 5.0) &&
                        Math.hypot(i.x - bot.x, i.y - bot.y) <= fRange
                    );
                    if ((isClutchBait || ctHeardClose || ctIntelClose) && rnd() < (tPlantEvo.fakePlantChance ?? 0.25)) {
                        bot.fakePlantUsedThisRound = true;
                        bot.fakePlantStartTime = world.gameTime;
                        bot.executePhase = "PLANT_LOCK";
                        c4State.planter = bot;
                        c4State.plantProgress = 0;
                        audio.playPlantStartAudio(bot.x, bot.y);
                        onEvoTPlantDecision(bot, 'FAKE_PLANT', isClutchBait ? 'CLUTCH' : 'NEARBY_CT');
                        brakeBot(bot, dt);
                        bot.selectSlot(6);
                        bot.isCrouching = true;
                        return;
                    }
                }

                const wantsSelfSmoke = !tPlantEvo || getBotRoundRoll(bot, 'smokePlant') <= (tPlantEvo.smokeBeforePlantBias ?? 0.60);
                if (bot.executePhase !== "PLANT_LOCK" && !carrierInActiveSmoke && !isUrgentPlantClock && matchState.roundTimer > 7.5 && wantsSelfSmoke && bot.hasSmoke && !isUtilityTargetClaimed("T", bot.x, bot.y, "SMOKE", 160)) {
                    if (executeBotGrenadeThrow(bot, 5, bot.x, bot.y, false)) {
                        claimUtilityTarget("T", bot.x, bot.y, "SMOKE", 5.0);
                        return;
                    }
                }

                if (bot.executePhase !== "PLANT_LOCK") {
                    bot.executePhase = "PLANT_LOCK";
                    c4State.planter = bot;
                    c4State.plantProgress = 0;
                    audio.playPlantStartAudio(bot.x, bot.y);
                    onEvoTPlantDecision(bot, 'STICK_PLANT', carrierInPlantSmoke ? 'SMOKE' : 'IN_SITE');
                }

                brakeBot(bot, dt);
                bot.selectSlot(6);
                bot.isCrouching = true;
                const plantFacingAngle = inSiteABox ? Math.PI : 0;
                bot.angle = rotateTowardsDamped(bot.angle, plantFacingAngle, 8.0, dt);

                c4State.plantProgress += dt / 3.2;
                if (c4State.plantProgress >= 1.0) {
                    bot.sitePlantSeekStart = 0;
                    onEvoTPlantDecision(bot, 'PLANT_COMPLETE');
                    triggerC4Plant(bot, inSiteABox ? "A" : "B");
                    bot.executePhase = "DEFEND_BOMB";
                    bot.isCrouching = false;
                    bot.selectSlot(bot.primaryKey ? 1 : (bot.secondaryKey ? 2 : 3));
                }
                return;
            }
        }
    } else if (c4State.planter === bot) {
        bot.sitePlantSeekStart = 0;
        bot.fakePlantStartTime = 0;
        cancelBotPlant(false);
    }

    if (bot.isDefusing && ctTactic !== "DEFUSE_BOMB" && ctTactic !== "FAKE_DEFUSE" && ctTactic !== "STICK_DEFUSE") {
        bot.isDefusing = false;
        if (c4State.designatedDefuser === bot) {
            c4State.isBeingDefused = false;
            c4State.defuseProgress = 0;
        }
    }

    // =====================================================================
    // PRIORITY 3: INCOMING LIVE HE & MOLOTOV EVASION (PRE-LANDING + WALL-SAFE)
    // =====================================================================
    let nearbyDangerNade = null;
    let closestDangerDist = Infinity;
    for (let i = 0; i < (world.grenades || []).length; i++) {
        const g = world.grenades[i];
        if (!g || (g.type !== "HEGRENADE" && g.type !== "MOLOTOV")) continue;
        if (!canSeeGrenade(g)) continue;

        const pred = getGrenadeDangerCenter(g);
        const distNow = Math.hypot(g.x - bot.x, g.y - bot.y);
        const distPred = Math.hypot(pred.x - bot.x, pred.y - bot.y);

        // Ignore our own grenade while it is flying cleanly away from us
        if (g.owner === bot) {
            const flyingAway = pred.speed > 65
                ? ((bot.x - g.x) * g.vx + (bot.y - g.y) * g.vy) <= 0
                : (world.gameTime - (bot.lastUtilityThrowTime || -99)) < 0.45;
            if (flyingAway) continue;
        }

        const evadeDist = g.isPrimeUtility ? 345 : (g.type === "MOLOTOV" ? 240 : 250);

        // Ignore fast mid-flight Molotovs that will land well past the bot
        if (g.type === "MOLOTOV" && distPred > evadeDist + 35 && pred.speed > 140 && (g.fuse ?? 1) > 0.35) {
            continue;
        }

        const effectiveDist = Math.min(distNow, distPred);
        if (effectiveDist < evadeDist && effectiveDist < closestDangerDist) {
            closestDangerDist = effectiveDist;
            nearbyDangerNade = {
                nade: g,
                dangerX: distPred <= distNow ? pred.x : g.x,
                dangerY: distPred <= distNow ? pred.y : g.y,
                evadeDist
            };
        }
    }

    if (nearbyDangerNade) {
        const { nade, dangerX, dangerY, evadeDist } = nearbyDangerNade;
        bot.isSilentWalking = false;
        bot.isCrouching = false;
        bot.isPatrolling = false;
        bot.isHoldingCrossfire = false;
        if (checkWallCollision(bot.x, bot.y, bot.radius)) {
            ejectFromWall(bot);
        }
        const evadeDest = findSafeGrenadeEvadeDest(bot, nade, dangerX, dangerY, evadeDist);
        if ((bot.stuckTime || 0) > 0.14) {
            bot.currentPath = [];
            bot.pathRecalcTimer = 0;
        }
        bot.forwardProgressAngle = Math.atan2(evadeDest.y - bot.y, evadeDest.x - bot.x);
        steerBotToDestination(bot, evadeDest.x, evadeDest.y, 205, dt, { stopRadius: 12, autoAim: false });
        updateBotHeadOrientation(bot, null, true, true, dt);
        return;
    } else {
        bot._nadeEvadeLatch = null;
    }
    
    // =====================================================================
    // PRIORITY 4: DIRECT VISUAL GUNPLAY (APPROACHABILITY-FIRST & SPRAY TRANSFER)
    // =====================================================================
    const visualCandidates = [];
    if (priorityEnemy && !priorityEnemy.isDead) visualCandidates.push(priorityEnemy);
    if (closestEnemy && !closestEnemy.isDead && !visualCandidates.includes(closestEnemy)) {
        visualCandidates.push(closestEnemy);
    }
    if (bot.targetEnemy && !bot.targetEnemy.isDead && !visualCandidates.includes(bot.targetEnemy) &&
        getMapLineOfSight(bot.x, bot.y, bot.targetEnemy.x, bot.targetEnemy.y)) {
        visualCandidates.push(bot.targetEnemy);
    }

    // Preserve active multi-enemy cover-tuck / off-angle re-peek target even while briefly occluded behind cover
    const hasActiveMultiCoverCycle = Boolean(
        bot.multiCoverState &&
        bot.multiCoverState.active &&
        world.gameTime < bot.multiCoverState.expiresAt &&
        bot.multiCoverState.target &&
        !bot.multiCoverState.target.isDead
    );
    if (hasActiveMultiCoverCycle && !visualCandidates.includes(bot.multiCoverState.target)) {
        visualCandidates.push(bot.multiCoverState.target);
    }

    let bestApproachableEnemy = null;
    let bestApproachScore = -Infinity;
    for (let i = 0; i < visualCandidates.length; i++) {
        const cand = visualCandidates[i];
        const s = getTargetApproachabilityScore(bot, cand);
        if (s > bestApproachScore) {
            bestApproachScore = s;
            bestApproachableEnemy = cand;
        }
    }

    if (bestApproachableEnemy) {
        bot.isPatrolling = false;
        bot.isHoldingCrossfire = false;
        bot.isWallHuggingHold = false;
        bot.isADPeeking = false;
        bot.preshootState = null;
        bot.tAttackPeekState = null;
        bot.smokeHoldState = null;
        bot.kiteBaitState = null;
        bot.prefireTimer = 0;
        bot.isSprayTransferring = false;

        const prevLocked = (bot.targetEnemy && !bot.targetEnemy.isDead) ? bot.targetEnemy : null;
        const prevLockedScore = prevLocked ? getTargetApproachabilityScore(bot, prevLocked) : -Infinity;
        const prevLockedClear = prevLocked &&
            getMapLineOfSight(bot.x, bot.y, prevLocked.x, prevLocked.y) &&
            ((sixthSenseLive && !prevLocked.isApocalypseClone) || !isInsideSmoke(prevLocked.x, prevLocked.y, 12));

        if (prevLocked !== bestApproachableEnemy) {
            const closePointBlank = Math.hypot(bestApproachableEnemy.x - bot.x, bestApproachableEnemy.y - bot.y) < 185;
            const clearlyMoreApproachable = closePointBlank || (bestApproachScore > prevLockedScore + 145);
            const immediateThreat = bot.lastHitBy === bestApproachableEnemy && (world.gameTime - bot.lastHitTime < 1.2);

            // Detect pro spray transfer: Target #1 just died mid-spray and Target #2 is within 40° & 440px
            const recentSpray = bot.lastSprayTransferSource && (world.gameTime - bot.lastSprayTransferSource.time < 0.25);
            const candDist = Math.hypot(bestApproachableEnemy.x - bot.x, bestApproachableEnemy.y - bot.y);
            const candAng = Math.atan2(bestApproachableEnemy.y - bot.y, bestApproachableEnemy.x - bot.x);
            const isValidSprayTransfer = Boolean(
                getDifficultyConfig().allowSprayTransfer &&
                recentSpray &&
                candDist <= 440 &&
                Math.abs(normalizeAngle(candAng - bot.lastSprayTransferSource.aimAngle)) <= (40 * Math.PI / 180)
            );

            const shouldSwitch = !prevLocked || !prevLockedClear || bot.targetLockTimer <= 0 || clearlyMoreApproachable || immediateThreat || isValidSprayTransfer;

            if (shouldSwitch) {
                const alreadyEngaged = prevLocked !== null && (bot.reactionTimer || 0) > 0;
                const isFastReactionArchetype = bot.archetype === "AWPER" || bot.archetype === "ENTRY";
                const switchHeadStart = isFastReactionArchetype ? 0.45 : 0.30;
                bot.targetEnemy = bestApproachableEnemy;
                bot.targetLockTimer = 0.75;

                if (isValidSprayTransfer) {
                    // Instant spray transfer: zero reaction delay and carry ongoing recoil into the 2nd target
                    bot.isSprayTransferring = true;
                    bot.reactionTimer = bot.humanReactionDelay || 0.1775;
                    bot.shotsFired = Math.min(8, bot.lastSprayTransferSource.shotsFired || 2);
                    bot.tapCount = Math.min(8, bot.lastSprayTransferSource.tapCount || 2);
                    bot.flickState = { targetId: bestApproachableEnemy.id, stage: 0, offsetAngle: 0, settleTimer: 0 };
                } else {
                    bot.reactionTimer = (immediateThreat || alreadyEngaged)
                        ? ((bot.humanReactionDelay || 0.1775) * switchHeadStart)
                        : 0;
                    // Reward deliberate spot-peek pre-aim on Expert+ only (so Easy/Hard keep their full reaction window)
                    const preAimDiffCfg = getDifficultyConfig();
                    if ((preAimDiffCfg.reactionMult || 1.0) <= 1.05 && bot.spotPeekPreAimUntil && world.gameTime <= bot.spotPeekPreAimUntil) {
                        const aimAtEnemy = Math.atan2(bestApproachableEnemy.y - bot.y, bestApproachableEnemy.x - bot.x);
                        if (Math.abs(normalizeAngle(aimAtEnemy - bot.angle)) <= 0.56) {
                            bot.angle = rotateTowardsDamped(bot.angle, aimAtEnemy, 15.0, dt, 12.0);
                            bot.reactionTimer = Math.max(bot.reactionTimer, (bot.humanReactionDelay || 0.1775) * 0.55);
                        }
                    }
                }
            }
        }

        const activeTarget = (bot.targetEnemy && !bot.targetEnemy.isDead) ? bot.targetEnemy : bestApproachableEnemy;
        const activeTargetDist = Math.hypot(activeTarget.x - bot.x, activeTarget.y - bot.y);

        if ((bot.shotsFired || 0) >= 2 && bot.getEquippedKey() !== "AWP") {
            bot.lastSprayTransferSource = {
                time: world.gameTime,
                aimAngle: Math.atan2(activeTarget.y - bot.y, activeTarget.x - bot.x),
                shotsFired: bot.shotsFired || 2,
                tapCount: bot.tapCount || 2
            };
        }

        bot.combatCommitmentTimer = (bot.getEquippedKey() === "AWP") ? 0.45 : 0.38;
        bot.lastCombatTarget = activeTarget;
        bot.lastCombatTargetPos = { x: activeTarget.x, y: activeTarget.y };

        bot.lastSeenEnemy = activeTarget;
        bot.lastSeenEnemyPos = {
            x: activeTarget.x,
            y: activeTarget.y,
            vx: activeTarget.vx || 0,
            vy: activeTarget.vy || 0,
            time: world.gameTime
        };

        // Track repeated corner peeks by this enemy for smooth re-peek timing pre-fire taps
        if (!bot.cornerDuelMemory ||
            bot.cornerDuelMemory.enemyId !== activeTarget.id ||
            (world.gameTime - bot.cornerDuelMemory.lastSeenTime) > 6.0) {
            bot.cornerDuelMemory = {
                enemyId: activeTarget.id,
                enemy: activeTarget,
                lastX: activeTarget.x,
                lastY: activeTarget.y,
                vx: activeTarget.vx || 0,
                vy: activeTarget.vy || 0,
                peekCount: 1,
                lastSeenTime: world.gameTime,
                cornerPos: null,
                holdAnchor: null,
                nextTapAt: 0,
                tapsDone: 0
            };
        } else {
            if ((world.gameTime - bot.cornerDuelMemory.lastSeenTime) >= 0.32) {
                bot.cornerDuelMemory.peekCount = Math.min(6, (bot.cornerDuelMemory.peekCount || 1) + 1);
                bot.cornerDuelMemory.tapsDone = 0;
                bot.cornerDuelMemory.holdAnchor = null;
            }
            bot.cornerDuelMemory.enemy = activeTarget;
            bot.cornerDuelMemory.lastX = activeTarget.x;
            bot.cornerDuelMemory.lastY = activeTarget.y;
            bot.cornerDuelMemory.vx = activeTarget.vx || 0;
            bot.cornerDuelMemory.vy = activeTarget.vy || 0;
            bot.cornerDuelMemory.lastSeenTime = world.gameTime;
        }

        const aimPoint = getBotCombatAimPoint(bot, activeTarget, dt);

        if (bot.activeSlot === 3 || (bot.activeSlot === 6 && bot.executePhase !== "PLANT_LOCK")) {
            bot.selectSlot(bot.primaryKey ? 1 : (bot.secondaryKey ? 2 : 3));
        }

        // Unified Pre-Plant Outnumbered 拉扯 (BOTH CT & T): call for backup, drop delay util, and peel to cover instead of dry-dying
        const exemptCarrierInSite = bot.team === "T" && bot.hasC4 && inAnySiteBox;
        const squadPressure = (!c4State.isPlanted && !isBombImminent && !exemptCarrierInSite)
            ? evaluateGunLinePressure(bot, activeTarget)
            : null;
        const squadCallerDirCombat = (!c4State.isPlanted && !isBombImminent && !exemptCarrierInSite)
            ? (bot.team === "CT" ? getCTCallerDirective(bot) : getTCallerDirective(bot))
            : null;
        const isOutnumberedCTAnchor = Boolean(
            squadCallerDirCombat?.role === "FALL_BACK_WAIT" ||
            (squadPressure &&
                (squadPressure.isOutnumbered || squadPressure.isHeavyPush) &&
                squadPressure.allyCount < 2)
        );
        if (isOutnumberedCTAnchor) {
            const sectorKey = bot.team === "CT"
                ? (bot.assignedCTStrat?.site === "B" ? "B" : (bot.assignedCTStrat?.site === "A" ? "A" : "MID"))
                : (bot.assignedSite === "B" ? "B" : "A");
            emitSquadIntelAlert(bot, activeTarget, {
                enemy: activeTarget,
                engagementSite: sectorKey,
                enemyCount: Math.max(2, squadPressure?.enemyCount || 2),
                isStallCall: true,
                isRushCall: true
            });

            const alreadyFiredDelayBurst = (bot.shotsFired || 0) >= 2 || (bot.health || 100) < 70 ||
                Boolean(bot._ctAnchorPeelCache && world.gameTime < bot._ctAnchorPeelCache.until);
            if (alreadyFiredDelayBurst && bot.getEquippedKey() !== "AWP" && activeTargetDist >= 175) {
                if (activeTargetDist >= 265 && tryKiteDelayUtility(bot, activeTarget)) {
                    brakeBot(bot, dt);
                    return;
                }
                if (!bot._ctAnchorPeelCache || world.gameTime >= bot._ctAnchorPeelCache.until) {
                    const peelSpot = findKiteBackCoverSpot(bot, activeTarget, sectorKey) || findTacticalCover(bot, activeTarget.x, activeTarget.y);
                    bot._ctAnchorPeelCache = { pos: peelSpot, until: world.gameTime + 1.1 };
                }
                const peelDest = bot._ctAnchorPeelCache.pos;
                if (peelDest && Math.hypot(peelDest.x - bot.x, peelDest.y - bot.y) > 22 && !checkWallCollision(peelDest.x, peelDest.y, bot.radius)) {
                    const peelDiff = getDifficultyConfig();
                    const peelDelay = Math.max(bot.humanReactionDelay || 0.1775, peelDiff.reactionMin || 0);
                    bot.reactionTimer += dt;
                    bot.isSilentWalking = false;
                    bot.isCrouching = false;
                    bot.forwardProgressAngle = Math.atan2(peelDest.y - bot.y, peelDest.x - bot.x);
                    steerBotToDestination(bot, peelDest.x, peelDest.y, 200, dt, { stopRadius: 12, autoAim: false });
                    const peelAimAng = Math.atan2(aimPoint.y - bot.y, aimPoint.x - bot.x);
                    if (bot.reactionTimer >= peelDelay) {
                        bot.angle = rotateTowardsDamped(bot.angle, peelAimAng, 13.5 * (peelDiff.aimTurnMult || 1.0), dt);
                        if (!bot.isReloading && bot.getCurrentClip() > 0 && (bot.equipTimer || 0) <= 0 &&
                            Math.abs(normalizeAngle(peelAimAng - bot.angle)) < 0.24 &&
                            hasBotMuzzleShotClearance(bot, aimPoint.x, aimPoint.y)) {
                            performAttack(bot, aimPoint.x, aimPoint.y, false);
                        }
                    }
                    return;
                }
            }
        }

        // Active T Retreat / Disengage: ALL retreating Ts (including AWPers) pull back along the escape route instead of hard-fighting
        if (isTDisengaging && !isBombImminent && activeTargetDist >= 145) {
            const retreatRoute = resolveDynamicTNodePath(bot, bot.assignedSite || "A");
            const retreatPt = retreatRoute?.[Math.min(retreatRoute.length - 1, Math.max(0, bot.planIndex || 0))] ||
                findKiteBackCoverSpot(bot, activeTarget, bot.assignedSite || "A") ||
                findTacticalCover(bot, activeTarget.x, activeTarget.y);
            if (retreatPt && Math.hypot(retreatPt.x - bot.x, retreatPt.y - bot.y) > 22 && !checkWallCollision(retreatPt.x, retreatPt.y, bot.radius)) {
                const isAWP = bot.getEquippedKey() === "AWP";
                if (isAWP) {
                    bot.isScoped = false;
                    const secClip = bot.secondaryKey ? (bot.clips?.[bot.secondaryKey] || 0) : 0;
                    if (activeTargetDist < 280 && secClip > 0) bot.selectSlot(2);
                }
                const disDiff = getDifficultyConfig();
                const disDelay = Math.max(bot.humanReactionDelay || 0.1775, disDiff.reactionMin || 0);
                bot.reactionTimer += dt;
                bot.isSilentWalking = false;
                bot.isCrouching = false;
                bot.forwardProgressAngle = Math.atan2(retreatPt.y - bot.y, retreatPt.x - bot.x);
                steerBotToDestination(bot, retreatPt.x, retreatPt.y, 200, dt, { stopRadius: 12, autoAim: false });
                const coverAimAng = Math.atan2(aimPoint.y - bot.y, aimPoint.x - bot.x);
                if (bot.reactionTimer >= disDelay) {
                    bot.angle = rotateTowardsDamped(bot.angle, coverAimAng, 13.5 * (disDiff.aimTurnMult || 1.0), dt);
                    if (!isAWP && !bot.isReloading && bot.getCurrentClip() > 0 && (bot.equipTimer || 0) <= 0 &&
                        Math.abs(normalizeAngle(coverAimAng - bot.angle)) < 0.24 &&
                        hasBotMuzzleShotClearance(bot, aimPoint.x, aimPoint.y)) {
                        performAttack(bot, aimPoint.x, aimPoint.y, false);
                    }
                }
                return;
            }
        }

        const heldPowerPos = getBotPowerPosition(bot);
        const enemyInFunnel = heldPowerPos && isEnemyInControlledZone(heldPowerPos, activeTarget);
        const hasSightToFunnelEnemy = enemyInFunnel &&
            getMapLineOfSight(bot.x, bot.y, activeTarget.x, activeTarget.y) &&
            hasBotMuzzleShotClearance(bot, activeTarget.x, activeTarget.y);
        const isAWPHold = bot.getEquippedKey() === "AWP";
        const powerHoldReady = !isOutnumberedCTAnchor &&
            !bot.isReloading &&
            bot.getCurrentClip() > 0 &&
            !(isAWPHold && (bot.awpBoltTimer || 0) > 0) &&
            (bot.health || 100) >= 45 &&
            activeTargetDist >= 190 &&
            (isAWPHold || (bot.shotsFired || 0) < (getDifficultyConfig().allowPrefire ? 3 : 6));

        if (heldPowerPos && hasSightToFunnelEnemy && !isBombImminent && powerHoldReady) {
            bot.isHoldingCrossfire = true;
            bot.isSilentWalking = true;
            bot.isCrouching = !isAWPHold;
            if (isAWPHold) {
                bot.isScoped = true;
                bot.scopeLevel = 1;
            }
            bot.reactionTimer += dt;

            const powerDiff = getDifficultyConfig();
            const powerTurnMult = powerDiff.aimTurnMult || 1.0;
            const aimAngle = Math.atan2(aimPoint.y - bot.y, aimPoint.x - bot.x);
            const powerPreAligned = Math.abs(normalizeAngle(aimAngle - bot.angle)) < 0.28;
            const isReducedDiff = (powerDiff.reactionMult || 1.0) > 1.05;
            const powerScale = isReducedDiff
                ? ((powerDiff.reactionMult || 1.0) >= 1.8 ? 1.0 : 0.88)
                : ((bot.archetype === "AWPER" || bot.archetype === "ENTRY") ? 0.55 : 0.70);
            const basePowerDelay = Math.max(bot.humanReactionDelay || 0.1775, powerDiff.reactionMin || 0);
            const powerReactDelay = basePowerDelay * (powerPreAligned ? powerScale : 1.0);
            const earlyTurnFrac = (powerDiff.reactionMult || 1.0) >= 1.8 ? 1.0 : (isReducedDiff ? 0.65 : 0.25);
            if (bot.reactionTimer < powerReactDelay) {
                brakeBot(bot, dt);
                if (bot.antiFlashTimer <= 0 && bot.reactionTimer >= powerReactDelay * earlyTurnFrac) {
                    bot.angle = rotateTowardsDamped(bot.angle, aimAngle, 15.0 * powerTurnMult, dt, 13.0 * powerTurnMult);
                }
                return;
            }

            bot.angle = rotateTowardsDamped(bot.angle, aimAngle, 16.5 * powerTurnMult, dt);

            const distToAnchor = Math.hypot(heldPowerPos.anchorX - bot.x, heldPowerPos.anchorY - bot.y);
            if (distToAnchor > 35) {
                steerBotToDestination(bot, heldPowerPos.anchorX, heldPowerPos.anchorY, 110, dt, { stopRadius: 12, autoAim: false });
            } else {
                brakeBot(bot, dt);
            }

            if ((bot.equipTimer || 0) <= 0 && Math.abs(normalizeAngle(aimAngle - bot.angle)) < 0.20 && bot.reactionTimer >= powerReactDelay) {
                performAttack(bot, aimPoint.x, aimPoint.y, false);
            }
            return;
        }

        // Immediately deploy Molotov, HE, Flash, or Smoke to zone out a spotted enemy AWPer/sniper
        const targetIsSniper = activeTarget.getEquippedKey?.() === "AWP" || activeTarget.getWeapon?.().category === "sniper";
        const hasAnyAntiAWPUtil = bot.hasSmoke || bot.hasFlash || bot.hasMolotov || bot.hasHE;
        if (targetIsSniper && hasAnyAntiAWPUtil && bot.getEquippedKey() !== "AWP" &&
            !isUnarmedC4Carrier && !isBombImminent && !isNearSpawn(bot.x, bot.y) &&
            !isInsideSmoke(bot.x, bot.y, 12) && activeTargetDist >= 260) {
            if (tryCounterAWPUtility(bot, activeTarget, true)) {
                brakeBot(bot, dt);
                updateBotHeadOrientation(bot, Math.atan2(activeTarget.y - bot.y, activeTarget.x - bot.x), false, true, dt);
                return;
            }
        }

        const isOpenAreaDisadvantage = bot.team === "T" && !c4State.isPlanted && bot.getEquippedKey() !== "AWP" &&
            activeTargetDist > 450 && isBotInOpenDisadvantage(bot, activeTarget.x, activeTarget.y);

        if (isOpenAreaDisadvantage && !isBombImminent) {
            const siteRect = bot.assignedSite === "B" ? MAP.siteB : MAP.siteA;
            const pushDest = siteRect ? siteRect.safeSpot : findTacticalCover(bot, activeTarget.x, activeTarget.y);

            if (bot.hasSmoke && activeTargetDist > 320 && !isNearSpawn(bot.x, bot.y)) {
                const screenX = (bot.x + activeTarget.x) * 0.5;
                const screenY = (bot.y + activeTarget.y) * 0.5;
                if (!isUtilityTargetClaimed("T", screenX, screenY, "SMOKE", 180)) {
                    const smokePlan = solveBotUtilityThrow(bot, "SMOKE", screenX, screenY, 120);
                    if (smokePlan) {
                        claimUtilityTarget("T", screenX, screenY, "SMOKE", 4.5);
                        executeBotGrenadeThrow(bot, 5, smokePlan.aimX, smokePlan.aimY, smokePlan.isExtended, smokePlan.landingSpot);
                    }
                }
            }

            if (bot.activeSlot === 3) {
                bot.selectSlot(bot.primaryKey ? 1 : (bot.secondaryKey ? 2 : 3));
            }
            if (!bot.isReloading && bot.getCurrentClip() <= 0) {
                const eqKey = bot.getEquippedKey();
                const eqRes = bot.reserves ? (bot.reserves[eqKey] || 0) : 0;
                if (eqRes > 0) {
                    startReload(bot);
                } else if (bot.activeSlot === 1 && bot.secondaryKey) {
                    bot.selectSlot(2);
                }
            }

            bot.reactionTimer += dt;
            bot.isSilentWalking = false;
            bot.isCrouching = false;
            bot.forwardProgressAngle = Math.atan2(pushDest.y - bot.y, pushDest.x - bot.x);
            steerBotToDestination(bot, pushDest.x, pushDest.y, 195, dt, { stopRadius: 14, autoAim: false });
            const aimAng = Math.atan2(aimPoint.y - bot.y, aimPoint.x - bot.x);
            updateBotHeadOrientation(bot, aimAng, true, true, dt);
            if (!bot.isReloading && bot.getCurrentClip() > 0 && (bot.equipTimer || 0) <= 0 &&
                Math.abs(normalizeAngle(aimAng - bot.angle)) < 0.24 && bot.reactionTimer >= bot.humanReactionDelay &&
                hasBotMuzzleShotClearance(bot, aimPoint.x, aimPoint.y)) {
                performAttack(bot, aimPoint.x, aimPoint.y, false);
            }
            return;
        }

        // Apocalypse In-Fight Emergent Behaviors (zero double-moves; fair observable cues only)
        const combatApocAct = evaluateEmergentAction(bot, activeTargetDist);

        if (combatApocAct === "CLONE_TRIGGER_DISCIPLINE" && world.gameTime >= (bot._apocCloneDismissCooldown || 0)) {
            const targetSilentMoving = (world.gameTime - (activeTarget.lastShotTime || -99)) > 1.15 && Boolean(activeTarget.isMoving);
            const realShotCue = bot.lastHeardSound &&
                bot.lastHeardSound.type === "firing_trace" &&
                (world.gameTime - bot.lastHeardSound.time) < 0.85 &&
                bot.lastHeardSound.shooter &&
                bot.lastHeardSound.shooter !== activeTarget &&
                !bot.lastHeardSound.shooter.isDead;
            if (targetSilentMoving && realShotCue) {
                const angT = Math.atan2(activeTarget.y - bot.y, activeTarget.x - bot.x);
                const angS = Math.atan2(bot.lastHeardSound.y - bot.y, bot.lastHeardSound.x - bot.x);
                if (Math.abs(normalizeAngle(angS - angT)) > 0.45) {
                    bot._apocCloneDismissCooldown = world.gameTime + 1.5;
                    bot.targetEnemy = bot.lastHeardSound.shooter;
                    bot.targetLockTimer = 0.65;
                    bot._urgentSoundLookAngle = angS;
                    bot._urgentSoundLookUntil = world.gameTime + 0.45;
                }
            }
        } else if (combatApocAct === "HUNTER_BAIT_TUCK" &&
            (activeTarget.hunterInstinctUntil || 0) > world.gameTime &&
            activeTargetDist >= 150 && !isBombImminent && !bot.isDefusing && bot.executePhase !== "PLANT_LOCK") {
            const existingTuck = bot._apocHunterBaitReSwing &&
                world.gameTime < bot._apocHunterBaitReSwing.until &&
                bot._apocHunterBaitReSwing.tuckPos;
            const rawCover = existingTuck
                ? bot._apocHunterBaitReSwing.tuckPos
                : findTacticalCover(bot, activeTarget.x, activeTarget.y);
            const tuckPt = existingTuck ? rawCover : snapToWalkablePos(rawCover.x, rawCover.y, bot.radius + 5);
            if (!checkWallCollision(tuckPt.x, tuckPt.y, bot.radius + 2) &&
                Math.hypot(tuckPt.x - bot.x, tuckPt.y - bot.y) <= 230 &&
                !getMapLineOfSight(tuckPt.x, tuckPt.y, activeTarget.x, activeTarget.y)) {
                if (!existingTuck) {
                    bot._apocHunterBaitReSwing = {
                        x: activeTarget.x,
                        y: activeTarget.y,
                        tuckPos: tuckPt,
                        reSwingAt: Math.max(world.gameTime + 0.65, activeTarget.hunterInstinctUntil + 0.08),
                        until: world.gameTime + 2.3
                    };
                }
                bot.isSilentWalking = false;
                bot.isCrouching = false;
                steerBotToDestination(bot, tuckPt.x, tuckPt.y, 205, dt, { stopRadius: 12, autoAim: false });
                updateBotHeadOrientation(bot, Math.atan2(activeTarget.y - bot.y, activeTarget.x - bot.x), true, true, dt);
                return;
            }
        } else if (combatApocAct === "HUNTER_INSTANT_COMMIT" && (bot.hunterInstinctUntil || 0) > world.gameTime) {
            bot.combatCadenceState = "STOP_AND_BURST";
            bot.combatCadenceTimer = 0;
        } else if (combatApocAct === "ADRENALINE_FERRARI_SWING" && (bot.adrenalineUntil || 0) > world.gameTime && bot.getEquippedKey() !== "AWP") {
            bot.combatCadenceState = "STRAFE";
        }

        executeBotGunplay(bot, activeTarget, aimPoint, activeTargetDist, dt, isBombImminent);
        return;
    }

    if (bot.targetLockTimer <= 0) bot.targetEnemy = null;
    bot.reactionTimer = 0;

    // Active Caller directive snapshot (BOTH pre-plant & post-plant) so Caller ALWAYS takes priority
    const activeCallerDir = bot.team === "CT"
        ? getCTCallerDirective(bot)
        : getTCallerDirective(bot);
    const activeCallerRole = activeCallerDir?.role || null;
    const isCallerAWPAttack = Boolean(activeCallerRole?.startsWith("AWP_ATTACK_"));
    const isCallerAWPPrevent = Boolean(activeCallerRole?.startsWith("AWP_PREVENT_"));
    const inUrgentCallerDirective = Boolean(
        activeCallerRole === "PROTECT_CARRIER" ||
        activeCallerRole === "FALL_BACK_WAIT" ||
        activeCallerRole === "COLLAPSE_HELP" ||
        activeCallerRole === "PINCH_SWING" ||
        activeCallerRole === "RETREAT_DISENGAGE" ||
        activeCallerRole === "ROTATE_OPEN_SITE" ||
        activeCallerRole === "TRADE_TRAIN" ||
        activeCallerRole === "SYNC_STAGE" ||
        activeCallerRole === "SYNC_SWING" ||
        activeCallerRole === "UTIL_SUPPRESS" ||
        activeCallerRole === "FIRE_SUPPRESS" ||
        activeCallerRole === "BAIT_AND_KITE" ||
        activeCallerRole === "UTIL_DELAY" ||
        activeCallerRole === "FIRE_SUPPRESS_HOLD" ||
        activeCallerRole === "INFO_PROBE" ||
        activeCallerRole === "DROP_C4_CHOKE" ||
        activeCallerRole === "RETAKE_STAGE" ||
        activeCallerRole === "RETAKE_UTIL_FLUSH" ||
        activeCallerRole === "RETAKE_SWING" ||
        activeCallerRole === "RETAKE_FLOOD" ||
        activeCallerRole === "COVER_DEFUSER" ||
        activeCallerRole === "TEAM_SAVE" ||
        activeCallerRole?.startsWith("DROP_") ||
        activeCallerRole?.startsWith("POST_") ||
        isCallerAWPAttack ||
        isCallerAWPPrevent ||
        activeCallerRole?.startsWith("DEFUSE_")
    );
    const ctCallerLockedAnchor = Boolean(
        bot.team === "CT" && !c4State.isPlanted &&
        world.ctCallerState?.round === matchState.roundNumber &&
        world.ctCallerState.activeCall?.type !== "HOLD_AND_SEARCH" &&
        world.ctCallerState.activeCall?.type !== "HOLD_DEFAULT" &&
        activeCallerRole === "ANCHOR_HOLD"
    );
    const tDefuseContestNow = bot.team === "T" && c4State.isPlanted && hasActiveDefuseInfoForT(bot) &&
        (!activeCallerRole || activeCallerRole.startsWith("DEFUSE_"));

    // =====================================================================
    // PRIORITY 5: SMOKE BURST (LOWEST PRIORITY), RETALIATION & UTILITY
    // =====================================================================
    if (bot.smokePushCommitted && world.gameTime >= (bot.smokePushCommitUntil || 0)) {
        bot.smokePushCommitted = false;
        bot.smokeWatchTimer = 0;
    }

    const tTargetSiteKey = bot.assignedSite === "B" ? "B" : "A";
    const tTargetSiteRect = tTargetSiteKey === "B" ? MAP.siteB : MAP.siteA;
    const activeSuspicious = getRelevantSuspiciousSpot(bot);

    // Pre-plant T bots ignore smoke completely unless they were hit from that smoke's direction
    const hitFromSmokeDir = Boolean(
        blockingSmokeCloud &&
        bot.lastHitBy &&
        (world.gameTime - bot.lastHitTime < 2.2) &&
        (() => {
            const dmgPos = bot.lastDamageSourcePos || bot.lastHitBy;
            const angToDmg = Math.atan2(dmgPos.y - bot.y, dmgPos.x - bot.x);
            const angToSmoke = Math.atan2(blockingSmokeCloud.y - bot.y, blockingSmokeCloud.x - bot.x);
            return Math.abs(normalizeAngle(angToDmg - angToSmoke)) <= (55 * Math.PI / 180) ||
                isInsideSmoke(dmgPos.x, dmgPos.y, 24);
        })()
    );
    const ignoreSmokePrePlantT = bot.team === "T" && !c4State.isPlanted && !hitFromSmokeDir;

    const isTPrePlantFastTrack = bot.team === "T" && !c4State.isPlanted && (
        !blockingSmokeCloud ||
        isTSquadOccupyingSite(tTargetSiteKey) ||
        isStrictlyInsideSite(bot.x, bot.y, tTargetSiteRect) ||
        isSectorRecentlyCleared("T", tTargetSiteRect.safeSpot.x, tTargetSiteRect.safeSpot.y, 185)
    );
    const forwardRefAxis = (bot.forwardProgressAngle !== undefined && bot.forwardProgressAngle !== null)
        ? bot.forwardProgressAngle
        : bot.angle;
    const smokeCueBehindApproach = Boolean(
        bot.isApproachingSite &&
        bot.lastHeardSound &&
        !(bot.lastHitBy && (world.gameTime - bot.lastHitTime < 1.5)) &&
        Math.abs(normalizeAngle(Math.atan2(bot.lastHeardSound.y - bot.y, bot.lastHeardSound.x - bot.x) - forwardRefAxis)) > (100 * Math.PI / 180)
    );

    // Smoke is strictly the lowest priority: any trade swing, clear cue, or suspicious spot overrides smoke checking
    const hasHigherPriorityCue = Boolean(
        (bot.tradeTarget && !bot.tradeTarget.isDead && bot.tradeTimer > 0) ||
        activeSuspicious ||
        (bot.lastHeardSound && (world.gameTime - bot.lastHeardSound.time < 2.8) && !isInsideSmoke(bot.lastHeardSound.x, bot.lastHeardSound.y, 14)) ||
        world.squadHelpSignals.some(s => s.team === bot.team && s.victim !== bot && (world.gameTime - s.time < 3.0)) ||
        (bot.team === "CT" && Object.values(world.sharedEnemyIntelCT || {}).some(i => i && i.enemy && !i.enemy.isDead && !i.isSpotCleared && (world.gameTime - i.time < 3.0)))
    );

    const smokeSoundIsFresh = bot.lastHeardSound &&
        (world.gameTime - bot.lastHeardSound.time < 2.2) &&
        !isSectorRecentlyCleared(bot.team, bot.lastHeardSound.x, bot.lastHeardSound.y, 130);

    // Hit-direction return fire from inside smoke (using directional hit cue without smoke-spark vision)
    const smokeEvoGene = (typeof window !== "undefined" && typeof window._getEvoSmokeBlindCfg === "function")
        ? window._getEvoSmokeBlindCfg(bot)
        : (bot?._evoSmokeBlindCfg || null);
    const smokeEmergent = evaluateEmergentAction(bot, 320);
    const blindFanRad = Math.max(0.14, Math.min(0.45,
        (smokeEvoGene?.smokeBlindFanRad ?? 0.28) + (smokeEmergent === "WIDE_SWING" ? 0.06 : 0)
    ));
    const blindLeadBias = Math.max(-0.25, Math.min(0.25, smokeEvoGene?.smokeBlindLeadBias ?? 0.14));
    const stepTestCooldown = Math.max(0.30, Math.min(1.40,
        (smokeEvoGene?.smokeStepTestCooldown ?? 0.55) - (smokeEmergent === "PREFIRE_PROBE" ? 0.12 : 0)
    ));
    const stepMaxDist = Math.max(180, Math.min(360, smokeEvoGene?.smokeStepMaxDist ?? 300));
    const stepBaseWait = Math.max(0.15, Math.min(0.80, smokeEvoGene?.smokeStepWaitSec ?? 0.32));
    const noShootRiskBias = Math.max(0.10, Math.min(0.85, smokeEvoGene?.smokeNoShootRiskBias ?? 0.38));

    const riskyBlindCondition = (bot.health || 100) < 55 ||
        isInsideSmoke(bot.x, bot.y, 12) ||
        smokeEmergent === "SILENT_HOLD" ||
        smokeEmergent === "KITE_COVER";
    const holdFireInsteadOfBlindShot = riskyBlindCondition &&
        getBotRoundRoll(bot, `smokeHold_${Math.floor(world.gameTime * 2)}`) < noShootRiskBias;

    // EXPERT / DOOM / 天啟 Smoke-Hit Reaction: fair fuzzed bullet direction (no GPS) + off-axis evasion or learned counter-attack
    const diffCfg = getDifficultyConfig();
    const allowSmokeHitReact = Boolean(diffCfg.allowSmokeHitReact ?? (diffCfg.allowPrefire || diffCfg.allowEvolution));
    const recentlyHitByEnemyInSmoke = Boolean(
        bot.lastHitBy &&
        bot.lastHitBy.team !== bot.team &&
        (world.gameTime - (bot.lastHitTime || -99)) < 1.75
    );
    const hasFreshSmokeHitCue = Boolean(
        (bot._smokeHitReturnPos && world.gameTime < (bot._smokeHitReturnUntil || 0)) ||
        recentlyHitByEnemyInSmoke
    );
    const activeSmokeReactValid = Boolean(
        bot._smokeHitReact &&
        bot._smokeHitReact.round === matchState.roundNumber &&
        world.gameTime < bot._smokeHitReact.expiresAt
    );

    const hitInSmokeActive = Boolean(
        allowSmokeHitReact &&
        isInsideSmoke(bot.x, bot.y, 12) &&
        (hasFreshSmokeHitCue || activeSmokeReactValid) &&
        !isUnarmedC4Carrier &&
        !isBombImminent &&
        !bot.isDefusing &&
        !(bot.team === "T" && c4State.isPlanted && hasActiveDefuseInfoForT(bot))
    );

    if (hitInSmokeActive) {
        const now = world.gameTime;
        const needFreshLatch = !activeSmokeReactValid ||
            (bot.lastHitTime && bot.lastHitTime > (bot._smokeHitReact.hitTime + 0.45));

        if (needFreshLatch) {
            // Strictly use fuzzed bullet origin (never live enemy GPS coordinates)
            const hitInfo = bot._smokeHitReturnPos;
            let hitAng;
            let estDist;
            if (hitInfo && Number.isFinite(hitInfo.x) && Number.isFinite(hitInfo.y)) {
                hitAng = Math.atan2(hitInfo.y - bot.y, hitInfo.x - bot.x);
                estDist = Math.hypot(hitInfo.x - bot.x, hitInfo.y - bot.y);
            } else if (hitInfo && Number.isFinite(hitInfo.angle)) {
                hitAng = hitInfo.angle;
                estDist = 320;
            } else {
                const src = bot.lastDamageSourcePos || bot.lastHitBy;
                const rawAng = src ? Math.atan2(src.y - bot.y, src.x - bot.x) : bot.angle;
                const rawDist = src ? Math.hypot(src.x - bot.x, src.y - bot.y) : 320;
                hitAng = normalizeAngle(rawAng + (rnd() - 0.5) * 0.44);
                estDist = Math.max(110, Math.min(620, rawDist + (rnd() - 0.5) * 130));
            }

            const hp = bot.health || 100;
            const wep = bot.getWeapon?.();
            const isAutoOrPistol = Boolean(
                wep && wep.category !== "sniper" && wep.category !== "knife" &&
                wep.category !== "grenade" && wep.category !== "c4"
            );
            const canReturnFire = isAutoOrPistol && !bot.isReloading && (bot.getCurrentClip?.() || 0) > 4;

            let mode = "SILENT_EVADE_COVER";
            let maxBurstShots = 0;

            if (diffCfg.allowEvolution) {
                const evoCfg = getActiveSmokeBlindSprayTactic(bot, true) || smokeEvoGene;
                const desiredMode = evoCfg?.hitReactionMode || "STRAFE_RETURN_BURST";
                const minHp = evoCfg?.counterMinHp ?? 52;
                const maxDist = evoCfg?.counterMaxDist ?? 390;
                const hpOk = hp >= minHp;
                const distOk = estDist <= maxDist;

                if (!canReturnFire) {
                    mode = "SILENT_EVADE_COVER";
                } else if (smokeEmergent === "KITE_COVER" || smokeEmergent === "SILENT_HOLD") {
                    mode = hpOk ? "LATERAL_REANCHOR" : "SILENT_EVADE_COVER";
                } else if (smokeEmergent === "WIDE_SWING" && hpOk && distOk) {
                    mode = "COUNTER_PUSH_OUT";
                } else if (!hpOk && desiredMode !== "LATERAL_REANCHOR") {
                    mode = "SILENT_EVADE_COVER";
                } else if (!distOk && (desiredMode === "STRAFE_RETURN_BURST" || desiredMode === "COUNTER_PUSH_OUT")) {
                    mode = "SILENT_EVADE_COVER";
                } else {
                    mode = desiredMode;
                }

                maxBurstShots = (mode === "SILENT_EVADE_COVER" || mode === "LATERAL_REANCHOR")
                    ? 0
                    : Math.max(2, Math.min(7, evoCfg?.hitBurstShots ?? 4));
                onEvoSmokeHitReactStart(bot, mode, evoCfg, maxBurstShots > 0);
            } else {
                // EXPERT deterministic reflex: low HP / AWP / long spam -> silent off-axis evade; healthy rifle/SMG -> short off-axis burst
                if (canReturnFire && hp > 50 && estDist <= 440) {
                    mode = "STRAFE_RETURN_BURST";
                    maxBurstShots = 4;
                } else {
                    mode = "SILENT_EVADE_COVER";
                    maxBurstShots = 0;
                }
            }

            if (shouldBotAvoidSmokeCover(bot)) {
                mode = "SILENT_EVADE_COVER";
                maxBurstShots = 0;
            }
            const evadeDest = findSmokeHitManeuverDest(bot, hitAng, mode);
            bot._smokeHitReact = {
                round: matchState.roundNumber,
                mode,
                hitAng,
                estDist: Math.max(120, Math.min(540, estDist)),
                evadeDest,
                maxBurstShots,
                shotsFired: 0,
                flashThrown: false,
                hitTime: bot.lastHitTime || now,
                expiresAt: now + (mode === "LATERAL_REANCHOR" ? 1.65 : 1.45)
            };
        }

        const react = bot._smokeHitReact;
        bot.isPatrolling = false;
        bot.isCrouching = false;
        bot.isHoldingCrossfire = false;
        bot.smokeHoldState = null;
        bot.smokeBackoutHold = null;

        // COUNTER_PUSH_OUT: optionally pop-flash out toward the spammer before swinging past the smoke rim
        if (react.mode === "COUNTER_PUSH_OUT" && !react.flashThrown && bot.hasFlash && !isNearSpawn(bot.x, bot.y)) {
            react.flashThrown = true;
            const flashX = bot.x + Math.cos(react.hitAng) * Math.min(340, react.estDist * 0.78);
            const flashY = bot.y + Math.sin(react.hitAng) * Math.min(340, react.estDist * 0.78);
            if (!isUtilityTargetClaimed(bot.team, flashX, flashY, "FLASH", 240)) {
                const flashPlan = solveBotUtilityThrow(bot, "FLASH", flashX, flashY, 120);
                if (flashPlan) {
                    claimUtilityTarget(bot.team, flashX, flashY, "FLASH", 2.0);
                    if (executeBotGrenadeThrow(bot, 7, flashPlan.aimX, flashPlan.aimY, flashPlan.isExtended, flashPlan.landingSpot)) {
                        return;
                    }
                }
            }
        }

        const curWep = bot.getWeapon?.();
        if (bot.activeSlot === 3 || (curWep && (curWep.category === "grenade" || curWep.category === "c4"))) {
            const hasPri = bot.primaryKey && ((bot.clips?.[bot.primaryKey] || 0) + (bot.reserves?.[bot.primaryKey] || 0)) > 0;
            bot.selectSlot(hasPri ? 1 : (bot.secondaryKey ? 2 : 3));
        }

        const distToDest = Math.hypot(react.evadeDest.x - bot.x, react.evadeDest.y - bot.y);
        if (react.mode === "COUNTER_PUSH_OUT") {
            bot.smokePushCommitted = true;
            bot.smokePushCommitUntil = Math.max(bot.smokePushCommitUntil || 0, now + 2.0);
        }

        bot.isSilentWalking = react.mode === "LATERAL_REANCHOR" && distToDest <= 34;
        bot.forwardProgressAngle = distToDest > 12
            ? Math.atan2(react.evadeDest.y - bot.y, react.evadeDest.x - bot.x)
            : react.hitAng;

        if (distToDest > 14) {
            const moveSpd = react.mode === "SILENT_EVADE_COVER" ? 200 : (react.mode === "COUNTER_PUSH_OUT" ? 205 : 185);
            steerBotToDestination(bot, react.evadeDest.x, react.evadeDest.y, moveSpd, dt, { stopRadius: 10, arriveRadius: 20, autoAim: false });
        } else {
            brakeBot(bot, dt);
        }

        // Pre-aim the fuzzed threat direction (with gentle fan when bursting) so the bot is ready upon clearing smoke
        const fanSweep = (react.maxBurstShots > 0 && react.shotsFired < react.maxBurstShots)
            ? Math.sin(now * 6.0 + (bot.weaveSeed || 0)) * Math.min(0.28, blindFanRad * 0.85)
            : 0;
        const aimAng = normalizeAngle(react.hitAng + fanSweep);
        bot.angle = rotateTowardsDamped(bot.angle, aimAng, 14.0, dt, 12.5, true);

        const activeWep = bot.getWeapon?.();
        const wantsReturnBurst = react.maxBurstShots > 0 &&
            react.shotsFired < react.maxBurstShots &&
            activeWep &&
            activeWep.category !== "sniper" &&
            activeWep.category !== "knife" &&
            activeWep.category !== "grenade" &&
            activeWep.category !== "c4" &&
            (bot.equipTimer || 0) <= 0 &&
            !bot.isReloading &&
            bot.getCurrentClip() > 4;

        if (wantsReturnBurst && Math.abs(normalizeAngle(aimAng - bot.angle)) < 0.24) {
            // Confirm at least 75px clearance in front of barrel so bot never sprays point-blank into a wall
            const rayEnd = getRayObstacleEndpoint(bot.x, bot.y, aimAng, 110);
            if (Math.hypot(rayEnd.x - bot.x, rayEnd.y - bot.y) >= 75) {
                const aimX = bot.x + Math.cos(aimAng) * react.estDist;
                const aimY = bot.y + Math.sin(aimAng) * react.estDist;
                const clipBefore = bot.getCurrentClip?.() ?? 0;
                bot.isPrefiringProbe = true;
                performAttack(bot, aimX, aimY, false);
                bot.isPrefiringProbe = false;
                if (typeof clipBefore === "number" && (bot.getCurrentClip?.() ?? clipBefore) < clipBefore) {
                    react.shotsFired += 1;
                    bot._evoLastBlindSmokeShotAt = now;
                }
            }
        }
        return;
    } else if (!isInsideSmoke(bot.x, bot.y, 12)) {
        bot._smokeHitReact = null;
    }

    // Nearby enemy step test-bullets around smoke (distance-scaled wait delay + max dist, skips if blocked by a wall)
    const sCue = bot.lastHeardSound;
    const rawStepDist = sCue ? Math.hypot(sCue.x - bot.x, sCue.y - bot.y) : Infinity;
    const stepAge = sCue ? (world.gameTime - sCue.time) : Infinity;
    const distRatio = Math.max(0.15, Math.min(1.2, rawStepDist / Math.max(1, stepMaxDist)));
    const requiredStepWait = stepBaseWait * (0.70 + 0.55 * distRatio);

    const heardEnemyStepCue = Boolean(
        sCue &&
        (sCue.type === "footstep" || sCue.type === "ripple") &&
        (!sCue.shooter || (!sCue.shooter.isDead && sCue.shooter.team !== bot.team)) &&
        stepAge >= requiredStepWait &&
        stepAge <= 1.35 &&
        rawStepDist <= stepMaxDist &&
        (isInsideSmoke(bot.x, bot.y, 14) || isInsideSmoke(sCue.x, sCue.y, 24))
    );

    if (heardEnemyStepCue && !holdFireInsteadOfBlindShot && !tDefuseContestNow && !inUrgentCallerDirective && !isUnarmedC4Carrier && !isBombImminent && !bot.isDefusing) {
        const wep = bot.getWeapon?.();
        const canStepTestGun = wep &&
            wep.category !== "sniper" &&
            wep.category !== "knife" &&
            wep.category !== "grenade" &&
            wep.category !== "c4" &&
            bot.getCurrentClip() > 6 &&
            (bot.equipTimer || 0) <= 0;

        if (canStepTestGun && world.gameTime >= (bot._smokeStepTestCooldownUntil || 0)) {
            const testDist = Math.max(110, Math.min(440, rawStepDist * (0.85 + 0.30 * Math.sin(world.gameTime * 3.1 + (bot.weaveSeed || 0)))));
            const baseStepAng = Math.atan2(sCue.y - bot.y, sCue.x - bot.x);
            const stepFan = Math.min(0.42, blindFanRad * 0.95);
            const fanOffset = Math.sin(world.gameTime * 5.0 + (bot.weaveSeed || 0)) * stepFan;
            const testAng = normalizeAngle(baseStepAng + fanOffset);
            const aimX = bot.x + Math.cos(testAng) * testDist;
            const aimY = bot.y + Math.sin(testAng) * testDist;

            const clearOfWall = !checkWallCollision(aimX, aimY, 8) &&
                getMapLineOfSight(bot.x, bot.y, aimX, aimY);

            if (clearOfWall) {
                bot.angle = rotateTowardsDamped(bot.angle, testAng, 11.5, dt, 10.5);
                if (Math.abs(normalizeAngle(testAng - bot.angle)) < 0.26) {
                    const clipBefore = bot.getCurrentClip();
                    bot.isPrefiringProbe = true;
                    performAttack(bot, aimX, aimY, false);
                    bot.isPrefiringProbe = false;
                    if (bot.getCurrentClip() < clipBefore) {
                        bot._smokeStepTestCooldownUntil = world.gameTime + stepTestCooldown;
                        bot._evoLastBlindSmokeShotAt = world.gameTime;
                    }
                }
            }
        }
    }

    // Continue spraying if a smoke shot/test-bullet just hit inside smoke (evolved off-center sweep, no wall shots)
    const hitByExternalFlanker = Boolean(
        bot.lastHitBy && !bot.lastHitBy.isDead && (world.gameTime - (bot.lastHitTime || -99)) < 1.2 &&
        !isInsideSmoke((bot.lastDamageSourcePos || bot.lastHitBy).x, (bot.lastDamageSourcePos || bot.lastHitBy).y, 24)
    );

    const smokeHitSprayActive = Boolean(
        !hitByExternalFlanker &&
        bot._smokeHitFollowupPos &&
        world.gameTime < (bot._smokeHitFollowupUntil || 0) &&
        !isUnarmedC4Carrier &&
        !isBombImminent &&
        !bot.isDefusing &&
        !tDefuseContestNow &&
        !inUrgentCallerDirective
    );
    if (smokeHitSprayActive) {
        const wep = bot.getWeapon?.();
        const canFollowupSpray = wep &&
            wep.category !== "sniper" &&
            wep.category !== "knife" &&
            wep.category !== "grenade" &&
            wep.category !== "c4" &&
            bot.getCurrentClip() > 4 &&
            (bot.equipTimer || 0) <= 0;

        if (canFollowupSpray) {
            const hitPt = bot._smokeHitFollowupPos;
            const rawDist = Math.hypot(hitPt.x - bot.x, hitPt.y - bot.y);
            const slowOffset = Math.sin((bot.weaveSeed || 0) * 2.3) * blindLeadBias;
            const sprayDist = Math.max(110, Math.min(540, rawDist * (0.86 + 0.24 * Math.sin(world.gameTime * 3.1 + (bot.weaveSeed || 0)))));
            const baseAng = Math.atan2(hitPt.y - bot.y, hitPt.x - bot.x);
            const followupFan = Math.max(0.14, Math.min(0.42, blindFanRad * 0.90));
            const sweepFan = slowOffset + Math.sin(world.gameTime * 5.2 + (bot.weaveSeed || 0)) * followupFan;
            const sprayAng = normalizeAngle(baseAng + sweepFan);
            const aimX = bot.x + Math.cos(sprayAng) * sprayDist;
            const aimY = bot.y + Math.sin(sprayAng) * sprayDist;

            const clearSpray = !checkWallCollision(aimX, aimY, 8) &&
                getMapLineOfSight(bot.x, bot.y, aimX, aimY);

            if (clearSpray) {
                bot.isPatrolling = false;
                bot.isSilentWalking = false;
                bot.isCrouching = false;

                const strafeAng = normalizeAngle(sprayAng + ((bot.counterStrafeDir || 1) * (Math.PI / 2)));
                if (!checkWallCollision(bot.x + Math.cos(strafeAng) * 28, bot.y + Math.sin(strafeAng) * 28, bot.radius + 3)) {
                    moveBotWithSliding(bot, strafeAng, 160, dt, false);
                } else {
                    brakeBot(bot, dt);
                }

                bot.angle = rotateTowardsDamped(bot.angle, sprayAng, 13.0, dt, 11.5);
                if (!holdFireInsteadOfBlindShot && Math.abs(normalizeAngle(sprayAng - bot.angle)) < 0.25) {
                    const clipBefore = bot.getCurrentClip();
                    bot.isPrefiringProbe = true;
                    performAttack(bot, aimX, aimY, false);
                    bot.isPrefiringProbe = false;
                    if (bot.getCurrentClip() < clipBefore) {
                        bot._evoLastBlindSmokeShotAt = world.gameTime;
                    }
                }
                return;
            }
        }
    }

    // Expert+ Asymmetric Smoke-Spark Punish: outside bots see firing sparks and contain/kill the shooter;
    // bots inside smoke receive visibleSmokeSpark === null and remain completely blind
    const activeSmokeSpark = visibleSmokeSpark || (!isInsideSmoke(bot.x, bot.y, 10) ? getVisibleSmokeFireSpark(bot) : null);
    if (activeSmokeSpark && !hitByExternalFlanker && !isUnarmedC4Carrier && !isBombImminent && !bot.isDefusing && !isTClockUnder20s && !isNearSpawn(bot.x, bot.y) &&
        !tDefuseContestNow && !inUrgentCallerDirective &&
        !isTSideLaneDistraction(bot, { x: activeSmokeSpark.x, y: activeSmokeSpark.y }) &&
        executeSmokeSparkContainment(bot, activeSmokeSpark, dt)) {
        return;
    }

    const isSmokeGunfireCue = Boolean(
        bot.lastHeardSound &&
        (bot.lastHeardSound.type === "firing_trace" || bot.lastHeardSound.type === "smoke_spark")
    );
    const hasActiveSmokeCue = !hitByExternalFlanker &&
        !smokeCueBehindApproach &&
        !tDefuseContestNow &&
        !inUrgentCallerDirective &&
        smokeEnemyTarget &&
        smokeSoundIsFresh &&
        (isSmokeGunfireCue ||
            (!ignoreSmokePrePlantT && !isTPrePlantFastTrack && !hasHigherPriorityCue && !bot.isSilentWalking &&
                Math.hypot(bot.lastHeardSound.x - bot.x, bot.lastHeardSound.y - bot.y) < 190)) &&
        getMapLineOfSight(bot.x, bot.y, bot.lastHeardSound.x, bot.lastHeardSound.y) &&
        (isSmokeGunfireCue || (bot.smokeSpamCooldown || 0) <= 0);

    if (hasActiveSmokeCue) {
        bot.smokeReactionTimer = (bot.smokeReactionTimer || 0) + dt;
    } else {
        bot.smokeReactionTimer = 0;
        bot.smokeBurstCount = 0;
        bot.smokeBurstTimer = 0;
    }

    const smokeProcessDelay = (bot.humanReactionDelay || 0.1775) + 0.10;
    if (hasActiveSmokeCue && bot.smokeReactionTimer >= smokeProcessDelay) {
        bot.isPatrolling = false;

        const baseThreatX = bot.lastHeardSound.x;
        const baseThreatY = bot.lastHeardSound.y;
        const cueType = smokeCueType || bot.lastHeardSound.type;
        const isAWP = bot.getEquippedKey() === "AWP";

        if (!bot.smokeSprayAnchor || world.gameTime >= (bot.smokeSprayAnchor.expiresAt || 0)) {
            const jitterRadius = isAWP
                ? ((cueType === "firing_trace") ? 18 : 34)
                : ((cueType === "firing_trace") ? 75 : 110);
            const randAng = rnd() * Math.PI * 2;
            const randDist = (0.2 + rnd() * 0.8) * jitterRadius;
            bot.smokeSprayAnchor = {
                x: baseThreatX + Math.cos(randAng) * randDist,
                y: baseThreatY + Math.sin(randAng) * randDist,
                expiresAt: world.gameTime + 0.65
            };
        }

        const baseAngle = Math.atan2(bot.smokeSprayAnchor.y - bot.y, bot.smokeSprayAnchor.x - bot.x);
        const sweepOffset = isAWP ? 0 : Math.sin(world.gameTime * 5.0 + bot.weaveSeed) * 0.18;
        const sprayAngle = normalizeAngle(baseAngle + sweepOffset);
        const threatDist = Math.hypot(bot.smokeSprayAnchor.x - bot.x, bot.smokeSprayAnchor.y - bot.y);
        const sprayTargetX = bot.x + Math.cos(sprayAngle) * threatDist;
        const sprayTargetY = bot.y + Math.sin(sprayAngle) * threatDist;

        bot.angle = rotateTowardsDamped(bot.angle, sprayAngle, isAWP ? 13.0 : 10.5, dt);
        const alignedDiff = Math.abs(normalizeAngle(sprayAngle - bot.angle));
        const wep = bot.getWeapon();
        const currentClip = bot.getCurrentClip();

        if (isAWP) {
            if (cueType === "firing_trace" && currentClip > 0) {
                bot.isScoped = true;
                bot.scopeLevel = 1;
                brakeBot(bot, dt);
                if (alignedDiff < 0.08 && Math.hypot(bot.vx || 0, bot.vy || 0) < 35) {
                    performAttack(bot, sprayTargetX, sprayTargetY, false);
                    bot.smokeSpamCooldown = 2.5;
                }
                return;
            }
        } else if (wep.category !== "knife" && wep.category !== "grenade" && wep.category !== "c4" && currentClip > 4) {
            bot.smokeBurstTimer = (bot.smokeBurstTimer || 0) + dt;
            bot.smokeBurstCount = bot.smokeBurstCount || 0;

            // Keep spraying back freely while enemy gunfire is coming from the smoke (only stop at <= 4 clip rounds)
            const freshEnemySmokeFire = isSmokeGunfireCue && (world.gameTime - bot.lastHeardSound.time) < 0.75;
            const maxSmokeSprayRounds = isSmokeGunfireCue ? 24 : 6;
            const maxSmokeSpraySec = isSmokeGunfireCue ? 2.40 : 0.75;
            if (freshEnemySmokeFire || (bot.smokeBurstCount < maxSmokeSprayRounds && bot.smokeBurstTimer <= maxSmokeSpraySec)) {
                const strafeAng = sprayAngle + ((bot.counterStrafeDir || 1) * (Math.PI / 2));
                if (!checkWallCollision(bot.x + Math.cos(strafeAng) * 28, bot.y + Math.sin(strafeAng) * 28, bot.radius + 2)) {
                    moveBotWithSliding(bot, strafeAng, 155, dt, false);
                } else {
                    brakeBot(bot, dt);
                }
                bot.isCrouching = false;
                if (alignedDiff < 0.24) {
                    const clipBefore = bot.getCurrentClip();
                    bot.isPrefiringProbe = true;
                    performAttack(bot, sprayTargetX, sprayTargetY, false);
                    bot.isPrefiringProbe = false;
                    if (bot.getCurrentClip() < clipBefore) bot.smokeBurstCount++;
                }
                return;
            } else {
                bot.smokeBurstCount = 0;
                bot.smokeBurstTimer = 0;
                bot.smokeSpamCooldown = 1.4;
            }
        }
    }

    const myLivingSquad = bot.team === "CT" ? world.livingCT : world.livingT;
    const enemyLivingSquad = bot.team === "CT" ? world.livingT : world.livingCT;
    const hasManAdvantage = myLivingSquad.length > enemyLivingSquad.length;
    const blockingSmokeCluster = blockingSmokeCloud ? getConnectedSmokeCluster(blockingSmokeCloud) : null;

    const isSmokeCloudFriendly = (cloud, cluster) => {
        const ref = cloud || cluster;
        if (!ref) return false;
        if (ref.owner === bot || cluster?.owner === bot) return true;
        if (ref.team === bot.team || ref.owner?.team === bot.team) return true;
        if (cluster?.team === bot.team || cluster?.owner?.team === bot.team) return true;
        if (Array.isArray(cluster?.clouds) && cluster.clouds.length > 0) {
            return cluster.clouds.every(c => c && (c.owner === bot || c.team === bot.team || c.owner?.team === bot.team));
        }
        return false;
    };

    const tContestingActiveDefuse = bot.team === "T" && c4State.isPlanted && hasActiveDefuseInfoForT(bot);
    const isOwnThrownSmoke = Boolean(
        (blockingSmokeCloud && blockingSmokeCloud.owner === bot) ||
        (blockingSmokeCluster && blockingSmokeCluster.owner === bot)
    );
    const isFriendlySmoke = isSmokeCloudFriendly(blockingSmokeCloud, blockingSmokeCluster);
    const isSmokeAreaCleared = blockingSmokeCluster &&
        isSectorRecentlyCleared(bot.team, blockingSmokeCluster.x, blockingSmokeCluster.y, 160);
    const hasFreshSmokeEnemyCue = Boolean(smokeEnemyTarget && smokeSoundIsFresh);
    const isFriendlyOrClearedSmoke = Boolean(
        blockingSmokeCluster && (
            isOwnThrownSmoke ||
            isFriendlySmoke ||
            isSmokeAreaCleared ||
            isNearSpawn(bot.x, bot.y)
        )
    );

    bot.activeBlockingSmoke = (blockingSmokeCluster && !isFriendlyOrClearedSmoke && !tContestingActiveDefuse)
        ? blockingSmokeCluster
        : null;

    if (bot.lastHitBy && !bot.lastHitBy.isDead && (world.gameTime - bot.lastHitTime < 1.2)) {
        const timeSinceHit = world.gameTime - bot.lastHitTime;
        const threatX = bot.lastDamageSourcePos ? bot.lastDamageSourcePos.x : bot.lastHitBy.x;
        const threatY = bot.lastDamageSourcePos ? bot.lastDamageSourcePos.y : bot.lastHitBy.y;
        const threatAngle = Math.atan2(threatY - bot.y, threatX - bot.x);

        bot.lastSeenEnemy = bot.lastHitBy;
        bot.lastSeenEnemyPos = { x: threatX, y: threatY, time: world.gameTime };

        if (isTDisengaging && !isBombImminent) {
            const escRoute = resolveDynamicTNodePath(bot, bot.assignedSite || "A");
            const escPt = escRoute?.[Math.min(escRoute.length - 1, Math.max(0, bot.planIndex || 0))] ||
                findTacticalCover(bot, threatX, threatY);
            bot.isSilentWalking = false;
            bot.isCrouching = false;
            bot.forwardProgressAngle = Math.atan2(escPt.y - bot.y, escPt.x - bot.x);
            steerBotToDestination(bot, escPt.x, escPt.y, 200, dt, { stopRadius: 12, autoAim: false });
        } else {
            const curDir = bot.counterStrafeDir || 1;
            let strafeAngle = threatAngle + (curDir * Math.PI / 2);
            const oppAngle = threatAngle - (curDir * Math.PI / 2);
            const curClear = hasBodyClearance(bot.x, bot.y, bot.x + Math.cos(strafeAngle) * 34, bot.y + Math.sin(strafeAngle) * 34, bot.radius + 5);
            const oppClear = hasBodyClearance(bot.x, bot.y, bot.x + Math.cos(oppAngle) * 34, bot.y + Math.sin(oppAngle) * 34, bot.radius + 5);

            if (!curClear && oppClear) {
                if (world.gameTime >= (bot.strafeDirLockUntil || 0)) {
                    bot.counterStrafeDir = -curDir;
                    bot.strafeDirLockUntil = world.gameTime + 0.35;
                }
                strafeAngle = oppAngle;
            }
            if (curClear || oppClear) {
                moveBotWithSliding(bot, strafeAngle, 165, dt, false);
            } else {
                if (!bot._hitCoverCache || world.gameTime >= bot._hitCoverCache.until) {
                    bot._hitCoverCache = { pos: findTacticalCover(bot, threatX, threatY), until: world.gameTime + 0.45 };
                }
                steerBotToDestination(bot, bot._hitCoverCache.pos.x, bot._hitCoverCache.pos.y, 185, dt, { stopRadius: 12, autoAim: false });
            }
        }

        const hitDiff = getDifficultyConfig();
        const hitTurnMult = hitDiff.aimTurnMult || 1.0;
        const hitRetaliateDelay = Math.max(0.16 * (hitDiff.reactionMult || 1.0), (hitDiff.reactionMin || 0) * 0.85);
        if (timeSinceHit >= hitRetaliateDelay && !isUnarmedC4Carrier) {
            bot.isPatrolling = false;
            const retAim = getBotCombatAimPoint(bot, bot.lastHitBy, dt);
            const retAng = Math.atan2(retAim.y - bot.y, retAim.x - bot.x);
            bot.angle = rotateTowardsDamped(bot.angle, retAng, 14.5 * hitTurnMult, dt, 11.5 * hitTurnMult);
            const alignedDiff = Math.abs(normalizeAngle(retAng - bot.angle));
            const wep = bot.getWeapon();
            const canWallbang = canBulletPenetrateTo(bot.x, bot.y, threatX, threatY, wep.piercingPower);
            const hasDirectSight = getMapLineOfSight(bot.x, bot.y, threatX, threatY);

            if ((bot.equipTimer || 0) <= 0 && wep.category !== "sniper" && wep.category !== "knife" && wep.category !== "grenade" && bot.getCurrentClip() > 0) {
                if (alignedDiff < 0.26 && (hasDirectSight || canWallbang)) {
                    performAttack(bot, retAim.x, retAim.y, false);
                }
            }
        }
        return;
    }

    const nearbyShotInterrupt = bot.lastHeardSound &&
        (world.gameTime - bot.lastHeardSound.time < 1.2) &&
        (bot.lastHeardSound.type === "firing_trace" || bot.lastHeardSound.type === "visual") &&
        Math.hypot(bot.lastHeardSound.x - bot.x, bot.lastHeardSound.y - bot.y) <= 460;

    if (nearbyShotInterrupt && bot.lastCombatTargetPos) {
        const oldHoldAng = Math.atan2(bot.lastCombatTargetPos.y - bot.y, bot.lastCombatTargetPos.x - bot.x);
        const newShotAng = Math.atan2(bot.lastHeardSound.y - bot.y, bot.lastHeardSound.x - bot.x);
        const oldHoldObscured = isInsideSmoke(bot.lastCombatTargetPos.x, bot.lastCombatTargetPos.y, 12);
        const newShotExposed = !isInsideSmoke(bot.lastHeardSound.x, bot.lastHeardSound.y, 12);
        if (Math.abs(normalizeAngle(newShotAng - oldHoldAng)) > 0.55 || (oldHoldObscured && newShotExposed)) {
            bot.combatCommitmentTimer = 0;
            bot.lastCombatTarget = null;
        }
    }

    const fastExecuteMode = bot.team === "T" && isTFastExecuteActive(tTargetSiteKey);
    if (fastExecuteMode || isTDisengaging) {
        bot.combatCommitmentTimer = 0;
        bot.utilityCoverRetreat = null;
        if (isTDisengaging) bot.cornerDuelMemory = null;
    }

    const awpNeedsCoverNow = bot.getEquippedKey() === "AWP" && ((bot.awpBoltTimer || 0) > 0 || bot.isReloading);

    const urgentDefuseContest = tDefuseContestNow && distToPlantedC4 <= 1050;
    // 5A. T Caller ANTI_DEFUSE Squad Call: break post-plant hiding, throw denial util, push through smoke & sweep C4_DEFUSE_RANGE
    if (bot.team === "T" && c4State.isPlanted && !isBombImminent && hasActiveDefuseInfoForT(bot)) {
        const antiDefuseDir = getTCallerDirective(bot);
        if (antiDefuseDir && antiDefuseDir.role?.startsWith("DEFUSE_")) {
            // Clear passive hiding / smoke-hold states and commit to crossing smoke cleanly
            bot.isPatrolling = false;
            bot.isHoldingCrossfire = false;
            bot.isWallHuggingHold = false;
            bot.isADPeeking = false;
            bot.areaControlState = null;
            bot.kiteBaitState = null;
            bot.smokeHoldState = null;
            bot.smokeBackoutHold = null;
            bot.smokeTraverseCache = null;
            bot._smokeHitReact = null;
            bot.tacticalOrder = null;
            bot.combatCommitmentTimer = 0;
            bot.smokePushCommitted = true;
            bot.smokePushCommitUntil = Math.max(bot.smokePushCommitUntil || 0, world.gameTime + 2.5);

            const bombPos = { x: c4State.plantX, y: c4State.plantY };
            const bombAng = Math.atan2(bombPos.y - bot.y, bombPos.x - bot.x);
            const botInSmoke = isInsideSmoke(bot.x, bot.y, 24);
            const bombAreaSmoked = Boolean(antiDefuseDir.bombSmoked || isInsideSmoke(bombPos.x, bombPos.y, C4_DEFUSE_RANGE));
            const lineToBombSmoked = botInSmoke || bombAreaSmoked || isSegmentObscuredBySmoke(bot.x, bot.y, bombPos.x, bombPos.y);

            // Draw weapon immediately; switch AWP to pistol inside/near smoke or when dry/bolting
            const secClip = bot.secondaryKey ? (bot.clips?.[bot.secondaryKey] || 0) : 0;
            if (bot.activeSlot === 3 || bot.activeSlot === 6) {
                bot.selectSlot(bot.primaryKey ? 1 : (bot.secondaryKey ? 2 : 3));
                bot.knifeLockTimer = 0;
            } else if (bot.getEquippedKey() === "AWP" &&
                (lineToBombSmoked || (bot.awpBoltTimer || 0) > 0 || bot.getCurrentClip() <= 0) &&
                secClip > 0 && distToPlantedC4 <= 460) {
                bot.isScoped = false;
                bot.selectSlot(2);
            } else if (!bot.isReloading && bot.getCurrentClip() <= 0) {
                if (bot.activeSlot === 1 && secClip > 0) {
                    bot.selectSlot(2);
                } else {
                    startReload(bot);
                }
            }

            // 0. Anti-fake discipline for single DEFUSE_CHECK on an unsmoked bomb:
            //    delay briefly in cover, and if the CT already let go (tap-fake), do NOT sprint into their bait crosshair
            if (antiDefuseDir.role === "DEFUSE_CHECK" && !antiDefuseDir.fullCommit && !bombAreaSmoked && c4State.timer > 11.5) {
                const adEvo = getActiveTAntiDefuseTactic();
                const safeDelay = Math.max(0.22, Math.min(0.68, adEvo?.peekDelaySec ?? 0.42));
                const tapAlreadyDropped = !c4State.isBeingDefused && (antiDefuseDir.defuseElapsed || 0) >= 0.40;

                if (tapAlreadyDropped) {
                    // CT tapped and stepped off -> stay behind cover watching the seam instead of running into a bait
                    if (getMapLineOfSight(bot.x, bot.y, bombPos.x, bombPos.y) && distToPlantedC4 <= 460 && !lineToBombSmoked) {
                        world.tDefuseInfoClearedAt = world.gameTime;
                    }
                    const holdCover = snapToWallHugPos(findTacticalCover(bot, bombPos.x, bombPos.y).x, findTacticalCover(bot, bombPos.x, bombPos.y).y, bot.radius, 1.8);
                    const seamPt = getCornerPeekPrefireTarget(bot, bombPos.x, bombPos.y, 0, 0);
                    const coverWatchAng = seamPt ? Math.atan2(seamPt.y - bot.y, seamPt.x - bot.x) : bombAng;
                    if (Math.hypot(holdCover.x - bot.x, holdCover.y - bot.y) > 20) {
                        steerBotToDestination(bot, holdCover.x, holdCover.y, 175, dt, { stopRadius: 10, autoAim: false });
                    } else {
                        brakeBot(bot, dt);
                    }
                    updateBotHeadOrientation(bot, coverWatchAng, false, true, dt);
                    return;
                }

                if ((antiDefuseDir.defuseElapsed || 0) < safeDelay && distToPlantedC4 <= 340) {
                    brakeBot(bot, dt);
                    updateBotHeadOrientation(bot, bombAng, false, true, dt);
                    return;
                }
            }

            // 1. Throw Molotov / HE onto the bomb first if available and in range
            if ((antiDefuseDir.role === "DEFUSE_UTIL" || bombAreaSmoked || antiDefuseDir.fullCommit) &&
                bot.getEquippedKey() !== "AWP" && tryPostPlantDenial(bot)) {
                onEvoTAntiDefuseAction(bot, "UTIL_DENY");
                brakeBot(bot, dt);
                updateBotHeadOrientation(bot, bombAng, false, true, dt);
                return;
            }

            // 2. Choose destination: smoked bomb/sightline -> push & spray; unsmoked -> clear LOS spot, then wrap hidden corners
            let moveDest = null;
            let pushingBombDirectly = false;
            let sweepAimTarget = null;
            bot.isDefuseCornerSweeping = false;

            const hasDirectBombLOS = getMapLineOfSight(bot.x, bot.y, bombPos.x, bombPos.y);

            if (bombAreaSmoked || lineToBombSmoked) {
                pushingBombDirectly = true;
                // Fan trailing Ts ±36px laterally around the bomb so they don't collide single-file or block each other's fire
                const aliveTs = (world.livingT || []).filter(t => t && !t.isDead).sort((a, b) => (a.id || 0) - (b.id || 0));
                const spreadRank = Math.max(0, aliveTs.indexOf(bot));
                const spreadSlots = [0, 38, -38, 64, -64];
                const latOff = spreadSlots[spreadRank % spreadSlots.length];
                if (latOff !== 0 && distToPlantedC4 > 85) {
                    const perpAng = bombAng + Math.PI / 2;
                    const cand = snapToWalkablePos(
                        bombPos.x + Math.cos(perpAng) * latOff,
                        bombPos.y + Math.sin(perpAng) * latOff,
                        bot.radius + 3
                    );
                    moveDest = (!checkWallCollision(cand.x, cand.y, bot.radius + 3) && getMapLineOfSight(cand.x, cand.y, bombPos.x, bombPos.y))
                        ? cand
                        : bombPos;
                } else {
                    moveDest = bombPos;
                }
            } else if (antiDefuseDir.role === "DEFUSE_FLANK") {
                const leadBot = (world.livingT || []).find(t => t && t.id === antiDefuseDir.leadId && !t.isDead) || bot;
                const flankSpot = findMultiAngleSupportPosition(bot, bombPos.x, bombPos.y, leadBot, antiDefuseDir.flankSide || 1);
                const flankClear = flankSpot &&
                    !isInsideSmoke(flankSpot.x, flankSpot.y, 24) &&
                    !isSegmentObscuredBySmoke(flankSpot.x, flankSpot.y, bombPos.x, bombPos.y);
                moveDest = flankClear ? flankSpot : findNearestDefuseCheckSpot(bot);
            } else {
                moveDest = findNearestDefuseCheckSpot(bot);
            }

            if (!moveDest || (!bombAreaSmoked && isInsideSmoke(moveDest.x, moveDest.y, 24))) {
                moveDest = bombPos;
                pushingBombDirectly = true;
            }
            if (Math.hypot(moveDest.x - bombPos.x, moveDest.y - bombPos.y) <= 20) {
                pushingBombDirectly = true;
            }

            // Deductive corner-hide detection: if the bomb is audibly being defused and we see the empty bomb (or reached our check spot) with NO visible CT,
            // the CT MUST be tucked behind a wall/box corner within C4_DEFUSE_RANGE -> immediately wrap around cover to clear hidden pockets!
            const visionCap = bot.getEquippedKey() === "AWP" ? 720 : 450;
            const watchingEmptyBomb = c4State.isBeingDefused && !lineToBombSmoked && (
                (hasDirectBombLOS && distToPlantedC4 <= visionCap) ||
                (!pushingBombDirectly && Math.hypot(moveDest.x - bot.x, moveDest.y - bot.y) <= 28)
            );
            if (watchingEmptyBomb) {
                bot.defuseBlindHoldTimer = (bot.defuseBlindHoldTimer || 0) + dt;
                if (bot.defuseBlindHoldTimer >= 0.15) {
                    bot.defuseBlindPushUntil = world.gameTime + 3.0;
                }
            } else if (!c4State.isBeingDefused) {
                bot.defuseBlindHoldTimer = 0;
            }

            const sweepingHiddenCorner = Boolean(
                c4State.isBeingDefused &&
                !lineToBombSmoked &&
                world.gameTime < (bot.defuseBlindPushUntil || 0)
            );
            if (sweepingHiddenCorner) {
                const sweepPlan = findHiddenDefusePocketPlan(bot);
                if (sweepPlan) {
                    bot.isDefuseCornerSweeping = true;
                    moveDest = sweepPlan.dest;
                    sweepAimTarget = sweepPlan.aimTarget;
                    pushingBombDirectly = false;
                    // Unscope / quick-switch to pistol when wrapping tight cover with an AWP
                    if (bot.getEquippedKey() === "AWP") {
                        bot.isScoped = false;
                        if (secClip > 0 && distToPlantedC4 <= 380) {
                            bot.selectSlot(2);
                        }
                    }
                }
            }

            const distToDest = Math.hypot(moveDest.x - bot.x, moveDest.y - bot.y);

            // Shift-walk only if completely unsmoked, not sweeping a hidden corner, early in defuse, and fast enough to beat a 5s kit
            const useSilentCheck = !bombAreaSmoked &&
                !botInSmoke &&
                !lineToBombSmoked &&
                !sweepingHiddenCorner &&
                !antiDefuseDir.fullCommit &&
                distToDest <= 260 &&
                canTShiftWalkToCheckDefuse(bot, moveDest);
            bot.isSilentWalking = useSilentCheck;
            bot.isCrouching = false;
            bot.spotPeekPreAimUntil = world.gameTime + 0.55;

            const stopDist = pushingBombDirectly ? 30 : 14;
            const awpWillBrakeAndSnipeBomb = bot.getEquippedKey() === "AWP" &&
                lineToBombSmoked && hasDirectBombLOS && distToPlantedC4 > 220 && distToPlantedC4 <= 720 &&
                !bot.isReloading && (bot.equipTimer || 0) <= 0 && bot.getCurrentClip() > 0;

            if (awpWillBrakeAndSnipeBomb) {
                bot._p5aStuckTimer = 0;
                brakeBot(bot, dt);
            } else if (distToDest > stopDist) {
                const moveAng = Math.atan2(moveDest.y - bot.y, moveDest.x - bot.x);
                bot.forwardProgressAngle = moveAng;
                const moveSpd = useSilentCheck ? 115 : 205;

                // Mini stuck-recovery for Priority 5A (which returns before Priority 6's stuck tracker)
                bot._p5aStuckTimer = (bot._p5aStuckTimer || 0) + dt;
                if (bot._p5aStuckX === undefined) {
                    bot._p5aStuckX = bot.x;
                    bot._p5aStuckY = bot.y;
                }
                let slidOffWall = false;
                if (bot._p5aStuckTimer >= 0.45) {
                    if (Math.hypot(bot.x - bot._p5aStuckX, bot.y - bot._p5aStuckY) < 10) {
                        bot.currentPath = [];
                        bot.pathRecalcTimer = 0;
                        if (checkWallCollision(bot.x, bot.y, bot.radius)) ejectFromWall(bot);
                        const colN = getCollisionNormal(bot.x, bot.y, bot.radius + 6);
                        if (colN.nx !== 0 || colN.ny !== 0) {
                            const dot = (-colN.ny * Math.cos(moveAng)) + (colN.nx * Math.sin(moveAng));
                            const tanAng = Math.atan2(colN.nx * (dot >= 0 ? 1 : -1), -colN.ny * (dot >= 0 ? 1 : -1));
                            moveBotWithSliding(bot, tanAng, 190, dt, false);
                            slidOffWall = true;
                        }
                    }
                    bot._p5aStuckTimer = 0;
                    bot._p5aStuckX = bot.x;
                    bot._p5aStuckY = bot.y;
                }

                if (!slidOffWall) {
                    // When pushing through smoke with unobstructed wall clearance, drive directly so A* smoke costs never stall the bot at the rim
                    if (pushingBombDirectly && lineToBombSmoked && hasBodyClearance(bot.x, bot.y, moveDest.x, moveDest.y, bot.radius + 2)) {
                        bot.currentPath = [];
                        moveBotWithSliding(bot, moveAng, moveSpd, dt, false);
                    } else {
                        steerBotToDestination(bot, moveDest.x, moveDest.y, moveSpd, dt, { stopRadius: Math.min(10, stopDist), autoAim: false });
                    }
                }
            } else if (c4State.isBeingDefused) {
                bot._p5aStuckTimer = 0;
                // Keep orbiting around the bomb / corner instead of stopping blind while defuse continues
                const orbitAng = normalizeAngle(bombAng + ((bot.id % 2 === 0 ? 1 : -1) * (Math.PI * 0.55)));
                if (!checkWallCollision(bot.x + Math.cos(orbitAng) * 26, bot.y + Math.sin(orbitAng) * 26, bot.radius + 2)) {
                    moveBotWithSliding(bot, orbitAng, 180, dt, false);
                } else {
                    brakeBot(bot, dt);
                }
            } else {
                bot._p5aStuckTimer = 0;
                brakeBot(bot, dt);
            }

            // Aim at the hidden corner seam / pocket while wrapping cover, or along the actual path — never into a solid wall
            const nextStepPt = (bot.currentPath && bot.currentPath.length > 0) ? bot.currentPath[0] : moveDest;
            const pathMoveAng = Math.hypot(nextStepPt.x - bot.x, nextStepPt.y - bot.y) > 12
                ? Math.atan2(nextStepPt.y - bot.y, nextStepPt.x - bot.x)
                : bombAng;
            let lookAng;
            if (sweepAimTarget) {
                const seesPocket = getMapLineOfSight(bot.x, bot.y, sweepAimTarget.x, sweepAimTarget.y);
                const pocketSeam = !seesPocket ? getCornerPeekPrefireTarget(bot, sweepAimTarget.x, sweepAimTarget.y, 0, 0) : null;
                lookAng = seesPocket
                    ? Math.atan2(sweepAimTarget.y - bot.y, sweepAimTarget.x - bot.x)
                    : (pocketSeam
                        ? Math.atan2(pocketSeam.y - bot.y, pocketSeam.x - bot.x)
                        : (getForwardCornerPreAimAngle(bot, moveDest.x, moveDest.y) ?? pathMoveAng));
            } else {
                const seamToBomb = !hasDirectBombLOS ? getCornerPeekPrefireTarget(bot, bombPos.x, bombPos.y, 0, 0) : null;
                lookAng = hasDirectBombLOS
                    ? bombAng
                    : (seamToBomb
                        ? Math.atan2(seamToBomb.y - bot.y, seamToBomb.x - bot.x)
                        : (getForwardCornerPreAimAngle(bot, moveDest.x, moveDest.y) ?? pathMoveAng));
            }

            // 3. Smoked defuse counter: sweep the full 75px C4_DEFUSE_RANGE circle while closing in through smoke
            if (lineToBombSmoked && hasDirectBombLOS && distToPlantedC4 <= 720 && !bot.isReloading && (bot.equipTimer || 0) <= 0) {
                const wep = bot.getWeapon?.();
                const isAWP = bot.getEquippedKey() === "AWP";
                const canSprayBomb = wep && wep.category !== "knife" && wep.category !== "grenade" && wep.category !== "c4" &&
                    bot.getCurrentClip() > 0;
                const allyInLine = (world.livingT || []).some(m => {
                    if (!m || m === bot || m.isDead) return false;
                    const dMate = Math.hypot(m.x - bot.x, m.y - bot.y);
                    return dMate < distToPlantedC4 && Math.abs(normalizeAngle(Math.atan2(m.y - bot.y, m.x - bot.x) - bombAng)) < 0.13;
                });

                if (canSprayBomb && !allyInLine) {
                    const sweepPhase = world.gameTime * 6.2 + (bot.id || 1) * 1.7;
                    const perpAng = bombAng + Math.PI / 2;
                    const latOff = Math.sin(sweepPhase) * (isAWP ? 42 : 66);
                    const depthOff = Math.cos(sweepPhase * 0.73) * (isAWP ? 18 : 26);
                    let rawAimX = bombPos.x + Math.cos(perpAng) * latOff + Math.cos(bombAng) * depthOff;
                    let rawAimY = bombPos.y + Math.sin(perpAng) * latOff + Math.sin(bombAng) * depthOff;
                    const offBombDist = Math.hypot(rawAimX - bombPos.x, rawAimY - bombPos.y);
                    if (offBombDist > C4_DEFUSE_RANGE) {
                        const sc = C4_DEFUSE_RANGE / offBombDist;
                        rawAimX = bombPos.x + (rawAimX - bombPos.x) * sc;
                        rawAimY = bombPos.y + (rawAimY - bombPos.y) * sc;
                    }
                    const aimX = (!checkWallCollision(rawAimX, rawAimY, 4) && getMapLineOfSight(bot.x, bot.y, rawAimX, rawAimY))
                        ? rawAimX
                        : bombPos.x;
                    const aimY = (!checkWallCollision(rawAimX, rawAimY, 4) && getMapLineOfSight(bot.x, bot.y, rawAimX, rawAimY))
                        ? rawAimY
                        : bombPos.y;
                    const sprayAng = Math.atan2(aimY - bot.y, aimX - bot.x);

                    bot.angle = smoothRotateBotAngle(bot, sprayAng, 15.0, dt, 14.0, true);
                    if (isAWP && distToPlantedC4 > 220) {
                        bot.isScoped = true;
                        bot.scopeLevel = 1;
                        brakeBot(bot, dt);
                    }
                    if (Math.abs(normalizeAngle(sprayAng - bot.angle)) < (isAWP ? 0.12 : 0.28)) {
                        bot.isPrefiringProbe = true;
                        performAttack(bot, aimX, aimY, false);
                        bot.isPrefiringProbe = false;
                        onEvoTAntiDefuseAction(bot, "SMOKE_SPRAY_BOMB");
                    }
                    return;
                }
            }

            updateBotHeadOrientation(bot, lookAng, distToDest > stopDist && bot.isMoving, true, dt);
            return;
        }
    }

    const isDefenseHoldPhase = (bot.team === "CT" && !c4State.isPlanted) || (bot.team === "T" && c4State.isPlanted);
    const holdPosForCommit = bot.lastCombatTargetPos || (bot.lastCombatTarget ? { x: bot.lastCombatTarget.x, y: bot.lastCombatTarget.y } : null);
    const commitIsSideLane = Boolean(holdPosForCommit && isTSideLaneDistraction(bot, holdPosForCommit));
    const commitOutnumbered = Boolean(
        isDefenseHoldPhase &&
        holdPosForCommit &&
        evaluateGunLinePressure(bot, holdPosForCommit).isOutnumbered
    );
    if (commitIsSideLane || commitOutnumbered || urgentDefuseContest || inUrgentCallerDirective) {
        bot.combatCommitmentTimer = 0;
        bot.lastCombatTarget = null;
    }
    if (!awpNeedsCoverNow && bot.getCurrentClip() > 0 && !commitIsSideLane && !commitOutnumbered && !urgentDefuseContest && bot.combatCommitmentTimer > 0 && bot.lastCombatTarget && !bot.lastCombatTarget.isDead && !isUnarmedC4Carrier && !fastExecuteMode) {
        bot.isPatrolling = false;
        const holdPos = holdPosForCommit;
        const holdAngle = Math.atan2(holdPos.y - bot.y, holdPos.x - bot.x);
        bot.angle = rotateTowardsDamped(bot.angle, holdAngle, 12.5, dt);

        // Zero standstill for all non-AWP bots (CT & T, pre-plant & post-plant): immediately peel to cover + active A-D footwork
        if (bot.getEquippedKey() !== "AWP") {
            if (!bot._commitCoverCache || world.gameTime >= bot._commitCoverCache.until ||
                Math.hypot(bot._commitCoverCache.tx - holdPos.x, bot._commitCoverCache.ty - holdPos.y) > 95) {
                const rawCover = findTacticalCover(bot, holdPos.x, holdPos.y);
                bot._commitCoverCache = {
                    pos: snapToWallHugPos(rawCover.x, rawCover.y, bot.radius, 1.8),
                    tx: holdPos.x,
                    ty: holdPos.y,
                    until: world.gameTime + 0.60
                };
            }
            const coverPt = bot._commitCoverCache.pos;
            const commitHold = resolveAnchorADHold(bot, coverPt, holdAngle, dt, 22, false, holdPos);
            if (Math.hypot(commitHold.dest.x - bot.x, commitHold.dest.y - bot.y) > 8) {
                steerBotToDestination(bot, commitHold.dest.x, commitHold.dest.y, 185, dt, { stopRadius: 6, arriveRadius: 16, autoAim: false });
            }
            tryExecuteTacticalUtility(bot, dt, bot.lastCombatTarget);
            return;
        }

        // AWP only holds scoped if it already has clear line clearance & nearby cover; otherwise steps into cover immediately
        const clearScope = hasAWPScopeLineClearance(bot, holdAngle);
        if (clearScope && hasWallCoverNearby(bot.x, bot.y, 46)) {
            bot.isScoped = true;
            bot.scopeLevel = 1;
            brakeBot(bot, dt);
        } else {
            bot.isScoped = false;
            const awpCover = findTacticalCover(bot, holdPos.x, holdPos.y);
            if (Math.hypot(awpCover.x - bot.x, awpCover.y - bot.y) > 18) {
                steerBotToDestination(bot, awpCover.x, awpCover.y, 195, dt, { stopRadius: 10, autoAim: false });
            } else {
                brakeBot(bot, dt);
            }
        }
        if (bot.combatCommitmentTimer <= 0.25) {
            tryExecuteTacticalUtility(bot, dt, bot.lastCombatTarget);
        }
        return;
    }

    // Advanced Re-Peek Corner Contest: smoothly tap the corner seam when an enemy ducks behind cover or repeatedly peeks
    if (bot.cornerDuelMemory) {
        const mem = bot.cornerDuelMemory;
        const lostSightAge = world.gameTime - mem.lastSeenTime;
        if (!mem.enemy || mem.enemy.isDead || lostSightAge > 6.0) {
            bot.cornerDuelMemory = null;
        } else if (getDifficultyConfig().allowPrefire &&
            !awpNeedsCoverNow && !urgentDefuseContest && !inUrgentCallerDirective && !isUnarmedC4Carrier && !fastExecuteMode && !isTClockUnder20s &&
            !isTSideLaneDistraction(bot, { x: mem.lastX, y: mem.lastY }) &&
            !(isDefenseHoldPhase && evaluateGunLinePressure(bot, { x: mem.lastX, y: mem.lastY }).isOutnumbered) &&
            !isBombImminent && !bot.isDefusing && (!bot.isSilentWalking || bot.isADPeeking)) {
            const isStealthPostPlantHold = c4State.isPlanted &&
                distToPlantedC4 <= FOOTSTEP_LISTEN_RADIUS + 30 &&
                (world.gameTime - (bot.lastShotTime || -99)) >= 2.0;
            const wep = bot.getWeapon();
            const isValidTapGun = wep && wep.category !== "sniper" && wep.category !== "knife" &&
                wep.category !== "grenade" && wep.category !== "c4";
            const maxContestAge = mem.peekCount >= 2 ? 2.4 : 1.55;
            const maxTaps = mem.peekCount >= 2 ? 4 : 2;

            if (!isStealthPostPlantHold && isValidTapGun &&
                bot.getCurrentClip() > Math.ceil((wep.clip || 30) * 0.35) &&
                lostSightAge >= 0.25 && lostSightAge <= maxContestAge && mem.tapsDone < maxTaps) {
                const liveApex = getCornerPeekPrefireTarget(bot, mem.lastX, mem.lastY, mem.vx, mem.vy) || mem.cornerPos;
                const apexDist = liveApex ? Math.hypot(liveApex.x - bot.x, liveApex.y - bot.y) : Infinity;

                if (liveApex && apexDist >= 65 && apexDist <= 560 &&
            getMapLineOfSight(bot.x, bot.y, liveApex.x, liveApex.y) &&
            (isTeamSixthSenseActive(bot.team) || (!isInsideSmoke(liveApex.x, liveApex.y, 12) && !isSegmentObscuredBySmoke(bot.x, bot.y, liveApex.x, liveApex.y)))) {
                    mem.cornerPos = liveApex;
                    if (!mem.holdAnchor || Math.hypot(mem.holdAnchor.x - bot.x, mem.holdAnchor.y - bot.y) > 65) {
                        mem.holdAnchor = { x: bot.x, y: bot.y };
                    }

                    const apexAng = Math.atan2(liveApex.y - bot.y, liveApex.x - bot.x);
                    const teammates = bot.team === "CT" ? world.livingCT : world.livingT;
                    const allyInLine = teammates.some(m => {
                        if (!m || m === bot || m.isDead) return false;
                        const dMate = Math.hypot(m.x - bot.x, m.y - bot.y);
                        if (dMate >= apexDist) return false;
                        const angMate = Math.atan2(m.y - bot.y, m.x - bot.x);
                        return Math.abs(normalizeAngle(angMate - apexAng)) < 0.22;
                    });

                    if (!allyInLine) {
                        bot.isPatrolling = false;
                        bot.isCrouching = false;
                        bot.angle = rotateTowardsDamped(bot.angle, apexAng, 13.0, dt);

                        const strafeDest = getDefenseADStrafeDest(bot, mem.holdAnchor, apexAng, dt, 18, true);
                        if (Math.hypot(strafeDest.x - bot.x, strafeDest.y - bot.y) > 8) {
                            steerBotToDestination(bot, strafeDest.x, strafeDest.y, 155, dt, { stopRadius: 6, autoAim: false });
                        } else {
                            brakeBot(bot, dt);
                        }

                        if (world.gameTime >= (mem.nextTapAt || 0) &&
                            (bot.equipTimer || 0) <= 0 &&
                            Math.abs(normalizeAngle(apexAng - bot.angle)) < 0.14) {
                            const clipBefore = bot.getCurrentClip();
                            bot.isPrefiringProbe = true;
                            performAttack(bot, liveApex.x, liveApex.y, false);
                            bot.isPrefiringProbe = false;
                            if (bot.getCurrentClip() < clipBefore) {
                                mem.tapsDone++;
                                mem.nextTapAt = world.gameTime + (mem.peekCount >= 2 ? (0.45 + rnd() * 0.20) : (0.58 + rnd() * 0.22));
                            }
                        }
                        return;
                    }
                }
            }
        }
    }

    const hasFreshSound = bot.lastHeardSound && (world.gameTime - bot.lastHeardSound.time < 3.5);
    const hasCTIntel = bot.team === "CT" && (
        world.squadHelpSignals.some(s => s.team === "CT" && (world.gameTime - s.time < 4.0) && (!s.targetEnemy || !s.targetEnemy.isDead)) ||
        Object.values(world.sharedEnemyIntelCT).some(intel => intel && !intel.enemy.isDead && !intel.isSpotCleared && (world.gameTime - intel.time < 4.0))
    );
    const hasDueAWPDangerSmoke = Boolean(
        bot.hasSmoke &&
        !c4State.isPlanted &&
        (world.awpDangerMemory?.[bot.team] || []).some(d =>
            !d.smokedThisRound &&
            (d.roundRoll ?? 0) < (d.smokeChance ?? 0) &&
            roundElapsed >= Math.max(1.8, d.roundElapsed - 5.2) &&
            roundElapsed <= d.roundElapsed + 10.0 &&
            Math.hypot(d.smokeX - bot.x, d.smokeY - bot.y) <= 950
        )
    );
    const hasCloseFreshSound = Boolean(
        hasFreshSound &&
        bot.lastHeardSound &&
        Math.hypot(bot.lastHeardSound.x - bot.x, bot.lastHeardSound.y - bot.y) <= 520 &&
        (bot.team === "CT" || bot.lastHeardSound.x >= 1320 || roundElapsed >= 4.8)
    );
    const tEarlyTunnelLock = bot.team === "T" && !c4State.isPlanted && roundElapsed < 3.8 && bot.x < 1380;
    const canUseProactiveUtility = !allTerroristsDead && !isNearSpawn(bot.x, bot.y) && !isTClockUnder20s && !tEarlyTunnelLock && (
        c4State.isPlanted ||
        hasCloseFreshSound ||
        hasCTIntel ||
        hasDueAWPDangerSmoke ||
        (bot.team === "CT" ? roundElapsed >= 2.5 : roundElapsed >= 4.5)
    );

    // Allow proactive suspicion/danger-zone utility during normal Caller movement (only block during dedicated util/retreat/save/stealth/defuse roles)
    const callerBlocksP5Util = Boolean(
        activeCallerRole === "PROTECT_CARRIER" ||
        activeCallerRole === "FALL_BACK_WAIT" ||
        activeCallerRole === "RETREAT_DISENGAGE" ||
        activeCallerRole === "ROTATE_OPEN_SITE" ||
        activeCallerRole === "UTIL_SUPPRESS" ||
        activeCallerRole === "UTIL_DELAY" ||
        activeCallerRole === "RETAKE_STAGE" ||
        activeCallerRole === "RETAKE_UTIL_FLUSH" ||
        activeCallerRole === "RETAKE_SWING" ||
        activeCallerRole === "RETAKE_FLOOD" ||
        activeCallerRole === "TEAM_SAVE" ||
        activeCallerRole === "POST_PLAY_TIME" ||
        activeCallerRole === "DROP_GRAB" ||
        activeCallerRole === "DROP_SUPPRESS" ||
        isCallerAWPAttack ||
        isCallerAWPPrevent ||
        activeCallerRole?.startsWith("DEFUSE_")
    );
    if (!awpNeedsCoverNow && !urgentNearbySound && !isBombImminent && !bot.isDefusing && !isUnarmedC4Carrier &&
        activeCallerRole !== "TEAM_SAVE" && activeCallerRole !== "POST_PLAY_TIME" &&
        tryExtinguishFireChoke(bot)) {
        brakeBot(bot, dt);
        return;
    }
    if (!awpNeedsCoverNow && !urgentNearbySound && !callerBlocksP5Util && canUseProactiveUtility && tryExecuteTacticalUtility(bot, dt, null)) {
        brakeBot(bot, dt);
        return;
    }
    const skipPreshootForDefuse = bot.team === "CT" && c4State.isPlanted && (
        ctTactic === "SAVE_GEAR" ||
        ctTactic === "STICK_DEFUSE" ||
        (bot === c4State.designatedDefuser && c4State.timer <= (bot.hasDefuseKit ? 9.5 : 14.5))
    );
    const blockPreshootForCaller = activeCallerRole === "FALL_BACK_WAIT" ||
        activeCallerRole === "PROTECT_CARRIER" ||
        activeCallerRole === "COLLAPSE_HELP" ||
        activeCallerRole === "RETREAT_DISENGAGE" ||
        activeCallerRole === "ROTATE_OPEN_SITE" ||
        activeCallerRole === "POST_PLAY_TIME" ||
        activeCallerRole === "POST_HARASS" ||
        activeCallerRole === "POST_FIRE_SUPPRESS" ||
        activeCallerRole === "POST_UTIL_SUPPRESS" ||
        activeCallerRole === "DROP_GRAB" ||
        activeCallerRole === "TEAM_SAVE" ||
        Boolean(bot._apocSixthSensePlay &&
            (bot._apocSixthSensePlay.play === "SNEAKY_AMBUSH" ||
                (bot._apocSixthSensePlay.play === "SHIFT_FAST_SWING" && !bot._apocSixthSensePlay.swingLatched)));
    if (!awpNeedsCoverNow && !urgentNearbySound && !isBombImminent && !isUnarmedC4Carrier && !urgentDefuseContest && !skipPreshootForDefuse && !isTDisengaging && !blockPreshootForCaller &&
        updatePreshootPeekController(bot, dt)) {
        return;
    }
    if (!awpNeedsCoverNow && !urgentNearbySound && !isBombImminent && !isUnarmedC4Carrier && !urgentDefuseContest && !skipPreshootForDefuse && !isTClockUnder20s && !inUrgentCallerDirective &&
        trySuperRangeClueReturnFire(bot, dt)) {
        return;
    }
    if (!isBombImminent && !isTDisengaging && !bot.isDefusing && !isUnarmedC4Carrier && !urgentDefuseContest && !isTClockUnder20s &&
        handleLongRangeSightlineEvade(bot, dt)) {
        return;
    }
    tryTacticalReload(bot);

    // First-priority cover retreat for AWP holders waiting on bolt cycle or reload (even after target dies/ducks)
    if (bot.getEquippedKey() === "AWP" && ((bot.awpBoltTimer || 0) > 0 || bot.isReloading) && !isBombImminent && !bot.isDefusing) {
        bot.isScoped = false;
        bot.isCrouching = false;
        bot.isSilentWalking = false;
        bot.isPatrolling = false;
        bot.isHoldingCrossfire = false;

        const threatRef = bot.lastSeenEnemyPos ||
            bot.lastHeardSound ||
            getRelevantSuspiciousSpot(bot) || {
                x: bot.x + Math.cos(bot.angle) * 360,
                y: bot.y + Math.sin(bot.angle) * 360
            };

        let safeCoverSpot = null;
        if (bot.isReloading) {
            if (!bot.reloadCoverSpot || Math.hypot(bot.reloadCoverSpot.x - bot.x, bot.reloadCoverSpot.y - bot.y) > 360) {
                bot.reloadCoverSpot = findTacticalCover(bot, threatRef.x, threatRef.y);
            }
            safeCoverSpot = bot.reloadCoverSpot;
        } else {
            if (!bot.awpBoltActive || !bot.awpCoverSpot || Math.hypot(bot.awpCoverSpot.x - bot.x, bot.awpCoverSpot.y - bot.y) > 360) {
                bot.awpBoltActive = true;
                bot.awpCoverSpot = findTacticalCover(bot, threatRef.x, threatRef.y);
            }
            safeCoverSpot = bot.awpCoverSpot;
        }

        const watchThreatAngle = Math.atan2(threatRef.y - bot.y, threatRef.x - bot.x);
        const distToSafeCover = Math.hypot(safeCoverSpot.x - bot.x, safeCoverSpot.y - bot.y);
        if (distToSafeCover > 14) {
            steerBotToDestination(bot, safeCoverSpot.x, safeCoverSpot.y, 200, dt, { stopRadius: 10, autoAim: false });
        } else {
            brakeBot(bot, dt);
        }
        updateBotHeadOrientation(bot, watchThreatAngle, distToSafeCover > 14 && bot.isMoving, true, dt);
        return;
    }

    if ((bot.awpBoltTimer || 0) <= 0) {
        bot.awpBoltActive = false;
        bot.awpCoverSpot = null;
    }
    if (!bot.isReloading) {
        bot.reloadCoverSpot = null;
    }

    // =====================================================================
    // PRIORITY 6: MACRO-OBJECTIVE & NAVIGATION BRAIN
    // =====================================================================
    let destinationPos = null;
    let desiredLookAngle = null;
    let wantsToHoldPosition = false;
    let goalPriority = 0;
    bot.isSilentWalking = false;
    bot.isADPeeking = false;
    bot.isQuickCornerPeeking = false;
    bot.isCornerPreAngling = false;
    bot.isCornerPreAlignSlowing = false;
    bot.isMeasuredEntryWeave = false;
    bot.isAvoidingFire = false;
    bot.isWallHuggingHold = false;
    bot.isHoldingCrossfire = false;
    bot.isHoldingSiteGuard = false;
    bot.isPostPlantSupportSwing = false;
    bot.isKitingRetreat = false;
    bot.isDefuseBlindPush = false;
    bot.isDefuseCornerSweeping = false;
    bot.isTDefaultHolding = false;

    // Detect fresh kill -> trigger immediate 48px Anti-Trade off-angle sidestep while pre-aiming the kill angle
    const currentKills = bot.kills || 0;
    if (bot.lastTrackedKillCount === undefined) {
        bot.lastTrackedKillCount = currentKills;
    } else if (currentKills > bot.lastTrackedKillCount) {
        bot.lastTrackedKillCount = currentKills;
        bot.isSegmentedRespray = false;

        const enemiesAlive = (bot.team === "CT" ? world.livingT : world.livingCT).length;
        const awpKillShiftCfg = bot.getEquippedKey() === "AWP" ? getBotAWPScopeConfig(bot) : null;
        const allowKillShift = !awpKillShiftCfg || rnd() <= (awpKillShiftCfg.postKillShiftBias ?? 0.65);
        if (allowKillShift && enemiesAlive >= 1 && !isBombImminent && !bot.isDefusing && !isUnarmedC4Carrier) {
            const killWatchAng = bot.lastSeenEnemyPos
                ? Math.atan2(bot.lastSeenEnemyPos.y - bot.y, bot.lastSeenEnemyPos.x - bot.x)
                : bot.angle;
            const sideSign = (bot.id % 2 === 0) ? 1 : -1;
            const perpA = killWatchAng + sideSign * (Math.PI / 2);
            const perpB = killWatchAng - sideSign * (Math.PI / 2);

            let shiftDest = null;
            for (const ang of [perpA, perpB]) {
                const cand = snapToWalkablePos(bot.x + Math.cos(ang) * 50, bot.y + Math.sin(ang) * 50, bot.radius + 6);
                if (!checkWallCollision(cand.x, cand.y, bot.radius + 6) &&
                    hasBodyClearance(bot.x, bot.y, cand.x, cand.y, bot.radius + 4)) {
                    shiftDest = cand;
                    break;
                }
            }
            if (shiftDest) {
                bot.antiTradeShift = {
                    dest: shiftDest,
                    lookAngle: killWatchAng,
                    until: world.gameTime + 0.50
                };
            }
        }
    }

    if (!destinationPos && bot.antiTradeShift && world.gameTime < bot.antiTradeShift.until && !isUnarmedC4Carrier) {
        goalPriority = 84;
        bot.isPatrolling = false;
        bot.isFollowingPlanRoute = false;
        bot.isHoldingCrossfire = true;
        desiredLookAngle = bot.antiTradeShift.lookAngle;
        const shiftHold = resolveAnchorADHold(bot, bot.antiTradeShift.dest, desiredLookAngle, dt, 22, false);
        destinationPos = shiftHold.dest;
        wantsToHoldPosition = shiftHold.hold;
        bot.isADPeeking = shiftHold.isADPeeking;
    } else if (bot.antiTradeShift && world.gameTime >= bot.antiTradeShift.until) {
        bot.antiTradeShift = null;
    }

    // Once the C4 carrier is inside a bombsite, stay strictly inside the site while seeking a safe spot or holding a fake-plant bait
    if (!destinationPos && bot.team === "T" && bot.hasC4 && !c4State.isPlanted && inAnySiteBox) {
        const siteKey = inSiteABox ? "A" : "B";
        const siteRect = inSiteABox ? MAP.siteA : MAP.siteB;
        const safestSpot = findSafestPlantSpot(bot, siteKey);
        const holdingBaitOrRetry = world.gameTime < (bot.fakePlantBaitUntil || 0) ||
            world.gameTime < (bot.plantRetryCooldown || 0);

        goalPriority = 95;
        bot.isFollowingPlanRoute = false;
        bot.isPatrolling = false;

        const baitLook = getActiveGazeHoldAngle(bot) ??
            getForwardCornerPreAimAngle(bot, safestSpot.x, safestSpot.y) ??
            (inSiteABox ? Math.PI : 0);
        desiredLookAngle = baitLook;

        if (holdingBaitOrRetry && Math.hypot(safestSpot.x - bot.x, safestSpot.y - bot.y) <= 44) {
            bot.isHoldingCrossfire = true;
            if (bot.getEquippedKey() !== "AWP") {
                const strafeCand = getDefenseADStrafeDest(bot, safestSpot, baitLook, dt, 16, false);
                destinationPos = isStrictlyInsideSite(strafeCand.x, strafeCand.y, siteRect)
                    ? strafeCand
                    : { x: safestSpot.x, y: safestSpot.y };
                bot.isADPeeking = destinationPos === strafeCand;
                wantsToHoldPosition = !bot.isADPeeking;
            } else {
                destinationPos = { x: safestSpot.x, y: safestSpot.y };
                wantsToHoldPosition = true;
            }
        } else {
            destinationPos = { x: safestSpot.x, y: safestSpot.y };
        }
    }

    const urgentBombAction = bot.isDefusing ||
        bot.executePhase === "PLANT_LOCK" ||
        inUrgentCallerDirective ||
        (bot.team === "T" && c4State.isPlanted && hasActiveDefuseInfoForT(bot)) ||
        (bot.team === "CT" && c4State.isPlanted && (ctTactic === "DEFUSE_BOMB" || ctTactic === "STICK_DEFUSE" || ctTactic === "FAKE_DEFUSE"));

    // Apocalypse Active Counter & Unspotted Ally Sixth Sense Action Executor (yields to bomb objectives, carrier, defuser & urgent floods)
    const apocActionBlockedByObjective = Boolean(
        inUrgentCallerDirective ||
        isUnarmedC4Carrier || (bot.team === "T" && bot.hasC4 && !c4State.isPlanted) ||
        isBombImminent || bot.isDefusing || bot.executePhase === "PLANT_LOCK" ||
        isSoloTClutch || isTClockUnder20s ||
        (bot.team === "T" && c4State.isPlanted && hasActiveDefuseInfoForT(bot)) ||
        (bot.team === "CT" && c4State.isPlanted && (bot === c4State.designatedDefuser || ctTactic === "DEFUSE_BOMB" || ctTactic === "STICK_DEFUSE" || ctTactic === "FAKE_DEFUSE")) ||
        activeCallerRole === "PLANT_PUSH" || activeCallerRole === "DEFUSE_OBJECTIVE"
    );

    // Cover-First Utility Step: tuck behind nearby wall cover before pulling a grenade pin in direct LOS
    if (!destinationPos && !apocActionBlockedByObjective && bot.utilityCoverRetreat && world.gameTime < bot.utilityCoverRetreat.expiresAt) {
        const ret = bot.utilityCoverRetreat;
        if (Math.hypot(ret.x - bot.x, ret.y - bot.y) > 18) {
            goalPriority = 86;
            bot.isPatrolling = false;
            bot.isFollowingPlanRoute = false;
            destinationPos = { x: ret.x, y: ret.y };
            desiredLookAngle = Math.atan2(ret.threatY - bot.y, ret.threatX - bot.x);
        } else {
            bot.utilityCoverRetreat = null;
        }
    } else if (apocActionBlockedByObjective || !bot.utilityCoverRetreat || world.gameTime >= bot.utilityCoverRetreat.expiresAt) {
        bot.utilityCoverRetreat = null;
    }
    const apocEmergentAction = (!destinationPos && !apocActionBlockedByObjective)
        ? evaluateEmergentAction(bot, 340)
        : null;

    // Resolve highest-priority nearby choke / killer hotzone / danger spot for active counterplay
    const resolveCounterThreatSpot = (fallbackPos = null) => {
        const team = bot.team;
        const hot = (world.tacticalIntel?.killerHotzones?.[team] || [])
            .filter(h => h && !isSpotTemporarilyCleared(h) && Math.hypot(h.x - bot.x, h.y - bot.y) <= 680)
            .sort((a, b) => Math.hypot(a.x - bot.x, a.y - bot.y) - Math.hypot(b.x - bot.x, b.y - bot.y))[0];
        if (hot) return { x: hot.x, y: hot.y };

        const sus = getRelevantSuspiciousSpot(bot);
        if (sus && Math.hypot(sus.x - bot.x, sus.y - bot.y) <= 680) return { x: sus.x, y: sus.y };

        if (fallbackPos && Number.isFinite(fallbackPos.x)) return fallbackPos;

        const corner = TACTICAL_CORNERS
            .filter(c => {
                const d = Math.hypot(c.x - bot.x, c.y - bot.y);
                return d >= 95 && d <= 480 && getMapLineOfSight(bot.x, bot.y, c.x, c.y);
            })
            .sort((a, b) => Math.hypot(a.x - bot.x, a.y - bot.y) - Math.hypot(b.x - bot.x, b.y - bot.y))[0];
        return corner ? { x: corner.x, y: corner.y } : null;
    };

    // Action A: UTILITY_FLUSH_COUNTER — flush nearby enemy angle / choke during enemy Sixth Sense or emergent trigger
    const wantsUtilFlushCounter = Boolean(
        !destinationPos && !apocActionBlockedByObjective && !isNearSpawn(bot.x, bot.y) && !tEarlyTunnelLock &&
        !bot.pendingUtilityThrow && !bot.postThrowHoldState &&
        bot.getEquippedKey?.() !== "AWP" &&
        ((bot._apocUtilFlushCounter && world.gameTime < bot._apocUtilFlushCounter.until) ||
            apocEmergentAction === "UTILITY_FLUSH_COUNTER")
    );
    if (wantsUtilFlushCounter) {
        const flushSpot = resolveCounterThreatSpot(
            bot._apocUtilFlushCounter ? { x: bot._apocUtilFlushCounter.targetX, y: bot._apocUtilFlushCounter.targetY } : null
        );
        bot._apocUtilFlushCounter = null;
        if (flushSpot && tryAreaEffectUtilityOnSpot(bot, flushSpot, false)) {
            brakeBot(bot, dt);
            updateBotHeadOrientation(bot, Math.atan2(flushSpot.y - bot.y, flushSpot.x - bot.x), false, true, dt);
            return;
        }
    }

    // Action B: PREAIM_CHOKE_FIRE — lock crosshair onto choke/danger seam & fire deterrent bursts during enemy Sixth Sense
    const wantsPreAimCounter = Boolean(
        !destinationPos && !apocActionBlockedByObjective && !isNearSpawn(bot.x, bot.y) &&
        ((bot._apocPreAimCounter && world.gameTime < bot._apocPreAimCounter.until) ||
            apocEmergentAction === "PREAIM_CHOKE_FIRE")
    );
    if (wantsPreAimCounter) {
        const rawSpot = resolveCounterThreatSpot(
            bot._apocPreAimCounter ? { x: bot._apocPreAimCounter.targetX, y: bot._apocPreAimCounter.targetY } : null
        );
        if (rawSpot) {
            const hasDirect = getMapLineOfSight(bot.x, bot.y, rawSpot.x, rawSpot.y);
            const seam = !hasDirect ? getCornerPeekPrefireTarget(bot, rawSpot.x, rawSpot.y, 0, 0) : null;
            const aimPt = hasDirect ? rawSpot : seam;
            if (aimPt) {
                const aimAng = Math.atan2(aimPt.y - bot.y, aimPt.x - bot.x);
                const aimDist = Math.hypot(aimPt.x - bot.x, aimPt.y - bot.y);
                goalPriority = 85;
                bot.isPatrolling = false;
                bot.isFollowingPlanRoute = false;
                bot.isHoldingCrossfire = true;
                bot.spotPeekPreAimUntil = world.gameTime + 0.55;
                desiredLookAngle = aimAng;
                if (!bot._apocPreAimAnchor ||
                    Math.hypot(bot._apocPreAimAnchor.x - bot.x, bot._apocPreAimAnchor.y - bot.y) > 95) {
                    bot._apocPreAimAnchor = snapToWalkablePos(bot.x, bot.y, bot.radius + 4);
                }
                if (bot.getEquippedKey() === "AWP") {
                    destinationPos = bot._apocPreAimAnchor;
                    wantsToHoldPosition = Math.hypot(destinationPos.x - bot.x, destinationPos.y - bot.y) <= 18;
                    if (wantsToHoldPosition && hasAWPScopeLineClearance(bot, aimAng)) {
                        bot.isScoped = true;
                        bot.scopeLevel = 1;
                    }
                } else {
                    bot.isADPeeking = true;
                    destinationPos = getDefenseADStrafeDest(bot, bot._apocPreAimAnchor, aimAng, dt, 26, true);
                    wantsToHoldPosition = Math.hypot(destinationPos.x - bot.x, destinationPos.y - bot.y) <= 10;
                }

                // Fire disciplined deterrent tap if clear of teammates and enemy is close/approaching
                const wep = bot.getWeapon?.();
                const mates = bot.team === "CT" ? world.livingCT : world.livingT;
                const allyInLine = mates.some(m =>
                    m && m !== bot && !m.isDead &&
                    Math.hypot(m.x - bot.x, m.y - bot.y) < aimDist &&
                    Math.abs(normalizeAngle(Math.atan2(m.y - bot.y, m.x - bot.x) - aimAng)) < 0.22
                );
                if (wep && wep.category !== "sniper" && wep.category !== "knife" && wep.category !== "grenade" &&
                    !allyInLine && (bot.equipTimer || 0) <= 0 && bot.getCurrentClip() > 8 &&
                    (world.gameTime - (bot.lastPrefireTime || -99)) >= 0.72 &&
                    Math.abs(normalizeAngle(aimAng - bot.angle)) < 0.16 &&
                    hasBotMuzzleShotClearance(bot, aimPt.x, aimPt.y)) {
                    bot.isPrefiringProbe = true;
                    performAttack(bot, aimPt.x, aimPt.y, false);
                    bot.isPrefiringProbe = false;
                    bot.lastPrefireTime = world.gameTime;
                }
            }
        }
    }

    // Action C: Unspotted Ally Sixth Sense Exploits (SHIFT_FAST_SWING / SNEAKY_AMBUSH / SILENT_FLANK_PINCH)
    const sixthPlay = (!destinationPos && !apocActionBlockedByObjective &&
        bot._apocSixthSensePlay && world.gameTime < bot._apocSixthSensePlay.until &&
        bot._apocSixthSensePlay.target && !bot._apocSixthSensePlay.target.isDead)
        ? bot._apocSixthSensePlay
        : null;

    if (sixthPlay && sixthPlay.play !== "OVERT_FAST_PUSH") {
        const tgt = sixthPlay.target;
        const dTgt = Math.hypot(tgt.x - bot.x, tgt.y - bot.y);
        const hasLOS = getMapLineOfSight(bot.x, bot.y, tgt.x, tgt.y);
        const apex = !hasLOS ? getCornerPeekPrefireTarget(bot, tgt.x, tgt.y, tgt.vx || 0, tgt.vy || 0) : null;
        const aimPt = hasLOS ? { x: tgt.x, y: tgt.y } : (apex || { x: tgt.x, y: tgt.y });
        const aimAng = Math.atan2(aimPt.y - bot.y, aimPt.x - bot.x);

        if (sixthPlay.play === "SHIFT_FAST_SWING") {
            goalPriority = 84;
            bot.isPatrolling = false;
            bot.isFollowingPlanRoute = false;
            bot.spotPeekPreAimUntil = world.gameTime + 0.55;
            desiredLookAngle = aimAng;
            const dApex = apex ? Math.hypot(apex.x - bot.x, apex.y - bot.y) : dTgt;

            // Shift-walk silently to the corner lip, then snap off shift-walk and wide-swing at full speed
            if (!sixthPlay.swingLatched && dApex > 62 && !hasLOS) {
                bot.isSilentWalking = true;
                destinationPos = apex ? { x: apex.x, y: apex.y } : { x: tgt.x, y: tgt.y };
            } else {
                sixthPlay.swingLatched = true;
                bot.isSilentWalking = false;
                if (!sixthPlay.latchedSwingDest || world.gameTime >= (sixthPlay.swingDestUntil || 0)) {
                    const perpSide = (bot.id % 2 === 0 ? 1 : -1) * (Math.PI / 2);
                    const wideStep = snapToWalkablePos(
                        (apex ? apex.x : tgt.x) + Math.cos(aimAng + perpSide) * 44,
                        (apex ? apex.y : tgt.y) + Math.sin(aimAng + perpSide) * 44,
                        bot.radius + 4
                    );
                    sixthPlay.latchedSwingDest = !checkWallCollision(wideStep.x, wideStep.y, bot.radius + 4) ? wideStep : { x: tgt.x, y: tgt.y };
                    sixthPlay.swingDestUntil = world.gameTime + 0.55;
                }
                destinationPos = sixthPlay.latchedSwingDest;
            }
        } else if (sixthPlay.play === "SNEAKY_AMBUSH") {
            goalPriority = 84;
            bot.isPatrolling = false;
            bot.isFollowingPlanRoute = false;
            bot.isSilentWalking = true;
            bot.spotPeekPreAimUntil = world.gameTime + 0.55;
            desiredLookAngle = aimAng;
            const enemyToBotAng = Math.atan2(bot.y - tgt.y, bot.x - tgt.x);
            const enemyLookingAway = Math.abs(normalizeAngle(enemyToBotAng - (tgt.angle || 0))) > 1.35;

            // Hysteresis on ambush mode so borderline enemy turns never ping-pong push vs. hide
            if (!sixthPlay.ambushMode || world.gameTime >= (sixthPlay.ambushLockUntil || 0)) {
                sixthPlay.ambushMode = (enemyLookingAway || dTgt <= 220) ? "CREEP" : "HIDE";
                sixthPlay.ambushLockUntil = world.gameTime + 0.55;
            }

            if (sixthPlay.ambushMode === "CREEP") {
                destinationPos = apex ? { x: apex.x, y: apex.y } : { x: tgt.x, y: tgt.y };
            } else {
                if (!sixthPlay.latchedHidePt || world.gameTime >= (sixthPlay.hidePtUntil || 0)) {
                    const cov = findTacticalCover(bot, tgt.x, tgt.y);
                    sixthPlay.latchedHidePt = snapToWalkablePos(cov.x, cov.y, bot.radius + 5);
                    sixthPlay.hidePtUntil = world.gameTime + 0.90;
                }
                destinationPos = sixthPlay.latchedHidePt;
                wantsToHoldPosition = Math.hypot(destinationPos.x - bot.x, destinationPos.y - bot.y) <= 22;
                bot.isHoldingCrossfire = wantsToHoldPosition;
            }
        } else if (sixthPlay.play === "SILENT_FLANK_PINCH") {
            goalPriority = 82;
            bot.isPatrolling = false;
            bot.isFollowingPlanRoute = false;
            bot.isSilentWalking = dTgt <= 420;
            bot.spotPeekPreAimUntil = world.gameTime + 0.55;
            const flankPt = findMultiAngleSupportPosition(bot, tgt.x, tgt.y, bot, (bot.id % 2 === 0 ? 1 : -1));
            destinationPos = flankPt || { x: tgt.x, y: tgt.y };
            desiredLookAngle = aimAng;
        } else if (sixthPlay.play === "SURPRISE_SMOKE_PICK") {
            goalPriority = 84;
            bot.isPatrolling = false;
            bot.isFollowingPlanRoute = false;
            bot.isSilentWalking = true;
            bot.spotPeekPreAimUntil = world.gameTime + 0.55;
            desiredLookAngle = aimAng;
            const canShootFromHere = hasLOS && dTgt <= (bot.getEquippedKey?.() === "AWP" ? 740 : 620);
            destinationPos = canShootFromHere ? { x: bot.x, y: bot.y } : (apex || { x: tgt.x, y: tgt.y });
            wantsToHoldPosition = canShootFromHere;
        }
    }

    // Action D: PRIME_WIDE_DISPERSE — latch one wide retreat point instead of recomputing from live (bot.x, bot.y) every tick
    const primeDisp = (!destinationPos && !apocActionBlockedByObjective &&
        ((bot._apocPrimeDisperse && world.gameTime < bot._apocPrimeDisperse.until) || apocEmergentAction === "PRIME_WIDE_DISPERSE"))
        ? (bot._apocPrimeDisperse || { threatX: (bot.lastSeenEnemyPos?.x ?? bot.x + Math.cos(bot.angle) * 240), threatY: (bot.lastSeenEnemyPos?.y ?? bot.y + Math.sin(bot.angle) * 240) })
        : null;
    if (primeDisp) {
        if (!primeDisp.latchedDest ||
            Math.hypot(primeDisp.latchedDest.x - primeDisp.threatX, primeDisp.latchedDest.y - primeDisp.threatY) < 160) {
            const awayAng = Math.atan2(bot.y - primeDisp.threatY, bot.x - primeDisp.threatX);
            const sideSpread = ((bot.id % 2 === 0) ? 1 : -1) * 0.58;
            const dispCand = snapToWalkablePos(
                bot.x + Math.cos(awayAng + sideSpread) * 195,
                bot.y + Math.sin(awayAng + sideSpread) * 195,
                bot.radius + 4
            );
            primeDisp.latchedDest = !checkWallCollision(dispCand.x, dispCand.y, bot.radius + 4) ? dispCand : null;
        }
        if (primeDisp.latchedDest) {
            goalPriority = 85;
            bot.isPatrolling = false;
            bot.isFollowingPlanRoute = false;
            bot.isSilentWalking = false;
            destinationPos = primeDisp.latchedDest;
            wantsToHoldPosition = Math.hypot(destinationPos.x - bot.x, destinationPos.y - bot.y) <= 18;
            desiredLookAngle = Math.atan2(primeDisp.threatY - bot.y, primeDisp.threatX - bot.x);
        }
    }

    // Action E: HUNTER_BAIT_TUCK — hold tucked cover smoothly until enemy's Hunter's Instinct expires, then swing once
    if (!destinationPos && !apocActionBlockedByObjective && bot._apocHunterBaitReSwing) {
        const hs = bot._apocHunterBaitReSwing;
        if (world.gameTime >= hs.until) {
            bot._apocHunterBaitReSwing = null;
        } else if (world.gameTime < hs.reSwingAt && hs.tuckPos) {
            goalPriority = 84;
            bot.isPatrolling = false;
            bot.isFollowingPlanRoute = false;
            bot.isSilentWalking = false;
            destinationPos = hs.tuckPos;
            wantsToHoldPosition = Math.hypot(hs.tuckPos.x - bot.x, hs.tuckPos.y - bot.y) <= 18;
            desiredLookAngle = Math.atan2(hs.y - bot.y, hs.x - bot.x);
        } else if (world.gameTime >= hs.reSwingAt) {
            const aimAng = Math.atan2(hs.y - bot.y, hs.x - bot.x);
            if (!hs.latchedSwingPt) {
                const apex = getCornerPeekPrefireTarget(bot, hs.x, hs.y, 0, 0);
                const perp = aimAng + ((bot.id % 2 === 0 ? 1 : -1) * (Math.PI / 2));
                const swingPt = snapToWalkablePos(
                    (apex ? apex.x : hs.x) + Math.cos(perp) * 48,
                    (apex ? apex.y : hs.y) + Math.sin(perp) * 48,
                    bot.radius + 4
                );
                hs.latchedSwingPt = !checkWallCollision(swingPt.x, swingPt.y, bot.radius + 4) ? swingPt : { x: hs.x, y: hs.y };
            }
            goalPriority = 84;
            bot.isPatrolling = false;
            bot.isFollowingPlanRoute = false;
            bot.isSilentWalking = false;
            bot.spotPeekPreAimUntil = world.gameTime + 0.55;
            destinationPos = hs.latchedSwingPt;
            desiredLookAngle = aimAng;
        }
    }

    // Action F: ADRENALINE_FERRARI_SWING / ADRENALINE_FLANK_BURST — exploit 1.5x speed to wide-swing corners or wrap fast
    if (!destinationPos && !apocActionBlockedByObjective && (bot.adrenalineUntil || 0) > world.gameTime &&
        (apocEmergentAction === "ADRENALINE_FERRARI_SWING" || apocEmergentAction === "ADRENALINE_FLANK_BURST")) {
        const adrTarget = resolveCounterThreatSpot(bot.lastSeenEnemyPos || null);
        if (adrTarget && Math.hypot(adrTarget.x - bot.x, adrTarget.y - bot.y) <= 580) {
            const aimAng = Math.atan2(adrTarget.y - bot.y, adrTarget.x - bot.x);
            goalPriority = 83;
            bot.isPatrolling = false;
            bot.isFollowingPlanRoute = false;
            bot.isSilentWalking = false;
            bot.spotPeekPreAimUntil = world.gameTime + 0.55;
            desiredLookAngle = aimAng;

            if (apocEmergentAction === "ADRENALINE_FERRARI_SWING") {
                const apex = getCornerPeekPrefireTarget(bot, adrTarget.x, adrTarget.y, 0, 0);
                const perp = aimAng + ((bot.id % 2 === 0 ? 1 : -1) * (Math.PI / 2));
                const widePt = snapToWalkablePos(
                    (apex ? apex.x : adrTarget.x) + Math.cos(perp) * 72,
                    (apex ? apex.y : adrTarget.y) + Math.sin(perp) * 72,
                    bot.radius + 4
                );
                destinationPos = !checkWallCollision(widePt.x, widePt.y, bot.radius + 4) ? widePt : { x: adrTarget.x, y: adrTarget.y };
            } else {
                const flankPt = findMultiAngleSupportPosition(bot, adrTarget.x, adrTarget.y, bot, (bot.id % 2 === 0 ? 1 : -1));
                destinationPos = flankPt || { x: adrTarget.x, y: adrTarget.y };
            }
        }
    }

    // Action G: CLONE_BAIT_TRADE — trail an ally Shadow Clone on an off-axis angle and swing to trade gunfire
    if (!destinationPos && !apocActionBlockedByObjective && apocEmergentAction === "CLONE_BAIT_TRADE") {
        const liveAllyClone = (apocalypseState.clones || []).find(cl =>
            cl && !cl.isDead && !cl.fadingOut && cl.team === bot.team &&
            Math.hypot(cl.x - bot.x, cl.y - bot.y) <= 460
        );
        if (liveAllyClone) {
            const clAng = liveAllyClone.moveAngle ?? liveAllyClone.angle ?? bot.angle;
            const shotNearClone = bot.lastHeardSound &&
                (world.gameTime - bot.lastHeardSound.time) < 1.2 &&
                Math.hypot(bot.lastHeardSound.x - liveAllyClone.x, bot.lastHeardSound.y - liveAllyClone.y) <= 380;
            goalPriority = 82;
            bot.isPatrolling = false;
            bot.isFollowingPlanRoute = false;
            bot.isSilentWalking = false;
            bot.spotPeekPreAimUntil = world.gameTime + 0.50;

            if (shotNearClone) {
                destinationPos = { x: bot.lastHeardSound.x, y: bot.lastHeardSound.y };
                desiredLookAngle = Math.atan2(bot.lastHeardSound.y - bot.y, bot.lastHeardSound.x - bot.x);
            } else {
                const sideOff = ((bot.id % 2 === 0 ? 1 : -1) * (Math.PI / 2));
                const trailPt = snapToWalkablePos(
                    liveAllyClone.x - Math.cos(clAng) * 58 + Math.cos(clAng + sideOff) * 78,
                    liveAllyClone.y - Math.sin(clAng) * 58 + Math.sin(clAng + sideOff) * 78,
                    bot.radius + 4
                );
                destinationPos = !checkWallCollision(trailPt.x, trailPt.y, bot.radius + 4) ? trailPt : { x: liveAllyClone.x, y: liveAllyClone.y };
                desiredLookAngle = clAng;
            }
        }
    }

    // Honor a short anti-stacking relocation (ALT_HOLD) before 6A/6C/6E can pull the bot back onto its teammate
    if (!destinationPos && !urgentBombAction && bot.macroGoal?.type === "ALT_HOLD" && world.gameTime < bot.macroGoal.until) {
        if (Math.hypot(bot.macroGoal.x - bot.x, bot.macroGoal.y - bot.y) > 26) {
            goalPriority = 74;
            bot.isPatrolling = false;
            bot.isFollowingPlanRoute = false;
            destinationPos = { x: bot.macroGoal.x, y: bot.macroGoal.y };
            desiredLookAngle = bot.macroGoal.lookAngle ?? null;
        } else {
            bot.macroGoal = null;
        }
    }

   // 6-CLOSE-ATTACK: After breaking LOS from a far-away enemy, construct a covered close-range flank (attack/retake) or tight cover hold (defense)
    const hardObjBlocksClose = Boolean(
        isUnarmedC4Carrier || isBombImminent || bot.isDefusing || bot.executePhase === "PLANT_LOCK" ||
        tDefuseContestNow || activeCallerRole === "TEAM_SAVE" || activeCallerRole === "PLANT_PUSH" ||
        activeCallerRole === "DEFUSE_OBJECTIVE" || activeCallerRole === "RETREAT_DISENGAGE" ||
        activeCallerRole === "ROTATE_OPEN_SITE" || (bot.team === "T" && bot.hasC4 && inAnySiteBox)
    );
    if (!destinationPos && !hardObjBlocksClose && bot._longRangeClosePlan) {
        const cp = bot._longRangeClosePlan;
        const tgtDead = cp.target && cp.target.isDead;
        const livePos = (cp.target && !cp.target.isDead && (world.gameTime - (cp.createdAt || 0)) < 1.2)
            ? { x: cp.target.x, y: cp.target.y }
            : { x: cp.tx, y: cp.ty };
        const dToThreat = Math.hypot(livePos.x - bot.x, livePos.y - bot.y);

        if (tgtDead || world.gameTime >= cp.until || dToThreat <= (cp.desiredRange || 340)) {
            bot._longRangeClosePlan = null;
        } else if (cp.mode === "COVER_TIGHTEN") {
            const tightHold = resolveAnchorADHold(bot, cp.dest, Math.atan2(livePos.y - bot.y, livePos.x - bot.x), dt, 22, false, livePos);
            goalPriority = 87;
            bot.isPatrolling = false;
            bot.isFollowingPlanRoute = false;
            bot.isSilentWalking = false;
            destinationPos = tightHold.dest;
            wantsToHoldPosition = tightHold.hold;
            bot.isADPeeking = tightHold.isADPeeking;
            desiredLookAngle = getActiveGazeHoldAngle(bot) ?? Math.atan2(livePos.y - bot.y, livePos.x - bot.x);
        } else {
            // Attacking/retaking: route through a covered flank corridor to close inside effective weapon range
            const approach = getCTMultiAngleApproachPlan(bot, livePos, dt);
            const closeDest = approach?.dest || cp.dest;
            goalPriority = 87;
            bot.isPatrolling = false;
            bot.isFollowingPlanRoute = false;
            bot.isSilentWalking = false;
            destinationPos = closeDest;
            wantsToHoldPosition = false;
            desiredLookAngle = approach?.lookAngle ??
                getForwardCornerPreAimAngle(bot, closeDest.x, closeDest.y) ??
                Math.atan2(livePos.y - bot.y, livePos.x - bot.x);
            if (Math.hypot(closeDest.x - bot.x, closeDest.y - bot.y) <= 28) {
                bot._longRangeClosePlan = null;
            }
        }
    }

    // 6-CALLER (PRIORITY #1 MACRO): UNIFIED CT & T CALLER DIRECTIVE EXECUTOR (RUNS BEFORE 6A, 6D, 6E, 6F, 6G)
    bot.isFastCrossingAWP = Boolean(bot._longRangeSprintUntil && world.gameTime < bot._longRangeSprintUntil);
    world.awpSwarmSignals = world.awpSwarmSignals.filter(s => world.gameTime - s.time < 14.0 && !s.awper.isDead);

    const yieldToDefuseOrDropGuard = Boolean(
        activeCallerRole === "DEFUSE_OBJECTIVE" ||
        activeCallerRole === "DROP_C4_GUARD" ||
        (bot.team === "CT" && c4State.isPlanted && activeCallerRole !== "TEAM_SAVE" && activeCallerRole !== "RETAKE_STAGE" && activeCallerRole !== "RETAKE_UTIL_FLUSH" && (
            bot === c4State.designatedDefuser ||
            ctTactic === "DEFUSE_BOMB" ||
            ctTactic === "STICK_DEFUSE" ||
            ctTactic === "FAKE_DEFUSE"
        ))
    );
    const callerCanRunNow = Boolean(
        !destinationPos &&
        activeCallerDir &&
        activeCallerRole !== "PROTECT_CARRIER" &&
        !(tDefuseContestNow && activeCallerRole?.startsWith("DEFUSE_")) &&
        !yieldToDefuseOrDropGuard &&
        !isUnarmedC4Carrier &&
        (!(isSoloTClutch || isTClockUnder20s) || c4State.isDropped) &&
        !(bot.team === "T" && bot.hasC4 && inAnySiteBox)
    );

    if (callerCanRunNow) {
        const role = activeCallerRole;
        const focus = activeCallerDir.focusPos || activeCallerDir.markedPos || activeCallerDir.awpPos || null;
        const mySite = bot.team === "CT" ? (bot.assignedCTStrat?.site || "A") : (bot.assignedSite || "A");

        if (activeCallerDir.boltWindowOpen) {
            bot.isFastCrossingAWP = true;
        }

        // --- A. BINARY ANTI-AWP SOLUTION 1: AWP_ATTACK (Synchronized Multi-Angle + Utility) ---
        if (role === "AWP_ATTACK_UTIL" && focus) {
            goalPriority = 90;
            bot.isPatrolling = false;
            bot.isFollowingPlanRoute = false;
            if (tryCounterAWPUtility(bot, focus, true) || tryAreaEffectUtilityOnSpot(bot, focus, false)) {
                brakeBot(bot, dt);
                updateBotHeadOrientation(bot, Math.atan2(focus.y - bot.y, focus.x - bot.x), false, true, dt);
                return;
            }
            const utilCover = findTacticalCover(bot, focus.x, focus.y);
            destinationPos = utilCover;
            desiredLookAngle = Math.atan2(focus.y - bot.y, focus.x - bot.x);
            wantsToHoldPosition = Math.hypot(utilCover.x - bot.x, utilCover.y - bot.y) <= 18;
        } else if (role === "AWP_ATTACK_PINCH" && focus) {
            goalPriority = 90;
            bot.isPatrolling = false;
            bot.isFollowingPlanRoute = false;
            bot.isSilentWalking = false;
            bot.spotPeekPreAimUntil = world.gameTime + 0.55;

            const flashWin = getFriendlyFlashWindow(bot, focus.x, focus.y);
            const holdForSync = (activeCallerDir.attackPhase === "UTIL_STAGE" && !activeCallerDir.boltWindowOpen && flashWin !== "SWING_NOW") ||
                flashWin === "WAIT_FOR_POP";

            if (holdForSync) {
                const stageCover = findTacticalCover(bot, focus.x, focus.y);
                destinationPos = stageCover;
                desiredLookAngle = Math.atan2(focus.y - bot.y, focus.x - bot.x);
                wantsToHoldPosition = Math.hypot(stageCover.x - bot.x, stageCover.y - bot.y) <= 18;
            } else {
                const corridorWrap = Math.hypot(focus.x - bot.x, focus.y - bot.y) > 360
                    ? getCTMultiAngleApproachPlan(bot, focus, dt)
                    : null;
                const leadBot = (bot.team === "CT" ? world.livingCT : world.livingT)
                    .find(m => m && !m.isDead && m.id === activeCallerDir.leadId) || bot;
                const crossAngle = !corridorWrap ? findCrossfireSupportAngle(bot, focus, leadBot !== bot ? leadBot : null) : null;
                destinationPos = corridorWrap
                    ? corridorWrap.dest
                    : (crossAngle
                        ? { x: crossAngle.x, y: crossAngle.y }
                        : findMultiAngleSupportPosition(bot, focus.x, focus.y, leadBot, activeCallerDir.pinchSide || 1));
                wantsToHoldPosition = Boolean(corridorWrap?.hold);
                desiredLookAngle = corridorWrap
                    ? corridorWrap.lookAngle
                    : (getForwardCornerPreAimAngle(bot, destinationPos.x, destinationPos.y) ?? Math.atan2(focus.y - bot.y, focus.x - bot.x));
            }
        } else if (role === "AWP_ATTACK_TRADE_AWP" && focus) {
            goalPriority = 88;
            bot.isPatrolling = false;
            bot.isFollowingPlanRoute = false;
            const tradeSpot = findCrossfireSupportAngle(bot, focus, null) || { x: bot.x, y: bot.y };
            destinationPos = { x: tradeSpot.x, y: tradeSpot.y };
            desiredLookAngle = Math.atan2(focus.y - bot.y, focus.x - bot.x);
            wantsToHoldPosition = Math.hypot(destinationPos.x - bot.x, destinationPos.y - bot.y) <= 22;
            if (wantsToHoldPosition && hasAWPScopeLineClearance(bot, desiredLookAngle)) {
                bot.isScoped = true;
                bot.scopeLevel = 2;
            }

        // --- B. BINARY ANTI-AWP SOLUTION 2: AWP_PREVENT (Deny Utility + Avoid Whole Cluster + Wait for Choke) ---
        } else if (role === "AWP_PREVENT_UTIL" && focus) {
            let threwDeny = false;
            if (tryCounterAWPUtility(bot, focus, true)) {
                threwDeny = true;
            } else if (Array.isArray(activeCallerDir.denialPoints)) {
                for (let dIdx = 0; dIdx < activeCallerDir.denialPoints.length; dIdx++) {
                    const dp = activeCallerDir.denialPoints[dIdx];
                    if (tryAreaEffectUtilityOnSpot(bot, dp, true)) {
                        threwDeny = true;
                        break;
                    }
                }
            }
            bot._awpPreventUtilCooldown = world.gameTime + (threwDeny ? 4.0 : 0.65);
            if (threwDeny) {
                brakeBot(bot, dt);
                updateBotHeadOrientation(bot, Math.atan2(focus.y - bot.y, focus.x - bot.x), false, true, dt);
                return;
            }
            // Pre-plant T out of throw range -> move with the pivoting pack instead of falling into old-site 6D/6F fights
            if (bot.team === "T" && !c4State.isPlanted) {
                const pRoute = resolveDynamicTNodePath(bot, activeCallerDir.targetSite || bot.assignedSite || "A");
                if (pRoute && pRoute.length > 0) {
                    let idx = Math.min(pRoute.length - 1, Math.max(0, bot.planIndex || 0));
                    while (idx < pRoute.length - 1 && Math.hypot(pRoute[idx].x - bot.x, pRoute[idx].y - bot.y) < 75) idx++;
                    bot.planIndex = idx;
                    goalPriority = 86;
                    bot.isPatrolling = false;
                    bot.isFollowingPlanRoute = true;
                    destinationPos = { x: pRoute[idx].x, y: pRoute[idx].y };
                    desiredLookAngle = getForwardCornerPreAimAngle(bot, destinationPos.x, destinationPos.y) ??
                        Math.atan2(destinationPos.y - bot.y, destinationPos.x - bot.x);
                }
            }
        } else if (role === "AWP_PREVENT_HOLD" && focus) {
            goalPriority = 86;
            bot.isPatrolling = false;
            bot.isFollowingPlanRoute = false;
            const zoneTable = (bot.team === "T" && c4State.isPlanted) ? T_POST_PLANT_ZONES : AREA_CONTROL_ZONES;
            const safePocket = updateAreaControlZone(bot, activeCallerDir.targetSite || mySite, dt, zoneTable);
            if (safePocket && !isPointInPreventedAWPCluster(bot.team, safePocket.dest.x, safePocket.dest.y)) {
                destinationPos = safePocket.dest;
                desiredLookAngle = safePocket.lookAngle ?? getForwardCornerPreAimAngle(bot, safePocket.dest.x, safePocket.dest.y);
                wantsToHoldPosition = safePocket.hold;
                bot.isADPeeking = Boolean(safePocket.isADPeeking);
                bot.isHoldingCrossfire = safePocket.hold || bot.isADPeeking;
            } else {
                const safeCover = snapToWallHugPos(findTacticalCover(bot, focus.x, focus.y).x, findTacticalCover(bot, focus.x, focus.y).y, bot.radius, 1.8);
                destinationPos = safeCover;
                desiredLookAngle = getForwardCornerPreAimAngle(bot, safeCover.x, safeCover.y) ?? Math.atan2(focus.y - bot.y, focus.x - bot.x);
                wantsToHoldPosition = Math.hypot(safeCover.x - bot.x, safeCover.y - bot.y) <= 20;
            }
        } else if (role === "AWP_PREVENT_OVERWATCH" && focus) {
            goalPriority = 84;
            bot.isPatrolling = false;
            bot.isFollowingPlanRoute = false;
            const watchPt = (Array.isArray(activeCallerDir.denialPoints) && activeCallerDir.denialPoints[0])
                ? activeCallerDir.denialPoints[0]
                : focus;
            const owCover = findCrossfireSupportAngle(bot, watchPt, null) || findTacticalCover(bot, focus.x, focus.y);
            destinationPos = { x: owCover.x, y: owCover.y };
            desiredLookAngle = Math.atan2(watchPt.y - bot.y, watchPt.x - bot.x);
            wantsToHoldPosition = Math.hypot(destinationPos.x - bot.x, destinationPos.y - bot.y) <= 22;
            if (wantsToHoldPosition && hasAWPScopeLineClearance(bot, desiredLookAngle)) {
                bot.isScoped = true;
                bot.scopeLevel = 1;
            }

        // --- C. UNIFIED CT & T SQUAD CALLER DIRECTIVES (FALL_BACK_WAIT / PINCH_SWING / COLLAPSE_HELP / CHEAT_MID / RETREAT) ---
        } else if (role === "RETREAT_DISENGAGE" || role === "ROTATE_OPEN_SITE") {
            const escapeRoute = resolveDynamicTNodePath(bot, activeCallerDir.targetSite || bot.assignedSite || "A");
            if (escapeRoute && escapeRoute.length > 0) {
                let stepIdx = Math.min(escapeRoute.length - 1, Math.max(0, bot.planIndex || 0));
                while (stepIdx < escapeRoute.length - 1 && Math.hypot(escapeRoute[stepIdx].x - bot.x, escapeRoute[stepIdx].y - bot.y) < 75) {
                    stepIdx++;
                }
                bot.planIndex = stepIdx;
                bot.maxPlanIndex = Math.max(bot.maxPlanIndex || 0, stepIdx);
                goalPriority = 86;
                bot.isPatrolling = false;
                bot.isFollowingPlanRoute = true;
                destinationPos = { x: escapeRoute[stepIdx].x, y: escapeRoute[stepIdx].y };
                const enRouteDanger = getTMarkedThreats().find(m =>
                    m && Math.hypot(m.x - bot.x, m.y - bot.y) <= 560 && getMapLineOfSight(bot.x, bot.y, m.x, m.y)
                ) || getRelevantSuspiciousSpot(bot) ||
                    getPersistentDangerSpotsForBot(bot, "PRE_PLANT", 560).find(sd =>
                        !isSectorRecentlyCleared("T", sd.x, sd.y, 135) && getMapLineOfSight(bot.x, bot.y, sd.x, sd.y)
                    ) || null;
                if (enRouteDanger && Math.hypot(enRouteDanger.x - bot.x, enRouteDanger.y - bot.y) <= 560 &&
                    getMapLineOfSight(bot.x, bot.y, enRouteDanger.x, enRouteDanger.y)) {
                    desiredLookAngle = Math.atan2(enRouteDanger.y - bot.y, enRouteDanger.x - bot.x);
                    bot.spotPeekPreAimUntil = world.gameTime + 0.45;
                } else {
                    desiredLookAngle = getForwardCornerPreAimAngle(bot, destinationPos.x, destinationPos.y) ??
                        Math.atan2(destinationPos.y - bot.y, destinationPos.x - bot.x);
                }
            }
        } else if (role === "FALL_BACK_WAIT" && focus) {
            goalPriority = 86;
            bot.isPatrolling = false;
            bot.isFollowingPlanRoute = false;
            const stallPlan = updateDefensiveLineResponse(bot, focus, activeCallerDir.targetSite || mySite, dt);
            if (stallPlan) {
                destinationPos = stallPlan.dest;
                desiredLookAngle = stallPlan.lookAngle;
                wantsToHoldPosition = stallPlan.hold;
                bot.isADPeeking = Boolean(stallPlan.isADPeeking);
                bot.isKitingRetreat = Boolean(stallPlan.isRetreating);
                bot.isHoldingCrossfire = stallPlan.hold || bot.isADPeeking;
                bot.isWallHuggingHold = stallPlan.mode === "KITE_BAIT" && !bot.isKitingRetreat;
                bot.spotPeekPreAimUntil = world.gameTime + 0.50;
            } else {
                const fbValid = bot._baitKiteCache &&
                    world.gameTime < bot._baitKiteCache.until &&
                    Math.hypot(bot._baitKiteCache.fx - focus.x, bot._baitKiteCache.fy - focus.y) <= 145;
                if (!fbValid) {
                    const rawFb = findKiteBackCoverSpot(bot, focus, activeCallerDir.targetSite || mySite) ||
                        snapToWallHugPos(findTacticalCover(bot, focus.x, focus.y).x, findTacticalCover(bot, focus.x, focus.y).y, bot.radius, 1.8);
                    bot._baitKiteCache = { pos: rawFb, fx: focus.x, fy: focus.y, until: world.gameTime + 2.2 };
                }
                const fbCover = bot._baitKiteCache.pos;
                destinationPos = fbCover;
                desiredLookAngle = Math.atan2(focus.y - bot.y, focus.x - bot.x);
                wantsToHoldPosition = Math.hypot(fbCover.x - bot.x, fbCover.y - bot.y) <= 20;
                bot.isHoldingCrossfire = wantsToHoldPosition;
                bot.isWallHuggingHold = true;
            }
        } else if (role === "PINCH_SWING" && focus) {
            goalPriority = 86;
            bot.kiteBaitState = null;
            bot.isPatrolling = false;
            bot.isFollowingPlanRoute = false;
            bot.spotPeekPreAimUntil = world.gameTime + 0.50;
            const pinchMate = (bot.team === "CT" ? world.livingCT : world.livingT)
                .filter(m => m && m !== bot && !m.isDead)
                .sort((a, b) => Math.hypot(focus.x - a.x, focus.y - a.y) - Math.hypot(focus.x - b.x, focus.y - b.y))[0] || null;
            const pinchApproach = getCTMultiAngleApproachPlan(bot, focus, dt);
            const pinchCross = !pinchApproach ? findCrossfireSupportAngle(bot, focus, pinchMate) : null;
            if (pinchApproach) {
                destinationPos = pinchApproach.dest;
                desiredLookAngle = pinchApproach.lookAngle;
                wantsToHoldPosition = pinchApproach.hold;
                bot.isHoldingCrossfire = pinchApproach.hold;
            } else if (pinchCross) {
                destinationPos = { x: pinchCross.x, y: pinchCross.y };
                desiredLookAngle = pinchCross.lookAngle;
                wantsToHoldPosition = false;
            } else {
                destinationPos = findMultiAngleSupportPosition(bot, focus.x, focus.y, pinchMate || bot, (bot.id % 2 === 0 ? 1 : -1));
                desiredLookAngle = Math.atan2(focus.y - bot.y, focus.x - bot.x);
            }
        } else if (role === "COLLAPSE_HELP" && focus) {
            goalPriority = 84;
            bot.isPatrolling = false;
            bot.isFollowingPlanRoute = false;
            bot.spotPeekPreAimUntil = world.gameTime + 0.45;
            const ctCoverStyle = (bot.team === "CT" && world.ctActiveTeamCall?.round === matchState.roundNumber)
                ? (world.ctActiveTeamCall.coverStyle || 'CHOKE_UTIL_PINCH')
                : 'CHOKE_UTIL_PINCH';
            if ((bot.team === "T" || ctCoverStyle === 'CHOKE_UTIL_PINCH') &&
                bot.getEquippedKey() !== "AWP" &&
                (bot.hasFlash || bot.hasMolotov || bot.hasHE || bot.hasSmoke)) {
                if (tryAreaEffectUtilityOnSpot(bot, focus, Boolean(activeCallerDir.isAWP))) {
                    brakeBot(bot, dt);
                    return;
                }
            }
            const colApproach = getCTMultiAngleApproachPlan(bot, focus, dt);
            if (colApproach) {
                destinationPos = colApproach.dest;
                desiredLookAngle = colApproach.lookAngle;
                wantsToHoldPosition = colApproach.hold;
                bot.isHoldingCrossfire = colApproach.hold;
            } else {
                const colMate = (bot.team === "CT" ? world.livingCT : world.livingT)
                    .filter(m => m && m !== bot && !m.isDead)
                    .sort((a, b) => Math.hypot(focus.x - a.x, focus.y - a.y) - Math.hypot(focus.x - b.x, focus.y - b.y))[0] || null;
                const colCross = findCrossfireSupportAngle(bot, focus, colMate);
                const rawCol = colCross
                    ? { x: colCross.x, y: colCross.y }
                    : findMultiAngleSupportPosition(bot, focus.x, focus.y, colMate || bot, (bot.id % 2 === 0 ? 1 : -1));
                destinationPos = snapToWallHugPos(rawCol.x, rawCol.y, bot.radius, 1.8);
                desiredLookAngle = colCross
                    ? colCross.lookAngle
                    : (getForwardCornerPreAimAngle(bot, destinationPos.x, destinationPos.y) ?? Math.atan2(focus.y - bot.y, focus.x - bot.x));
            }
        } else if (role === "CHEAT_MID" && activeCallerDir.cheatPos) {
            goalPriority = 80;
            bot.isPatrolling = false;
            bot.isFollowingPlanRoute = false;
            const cheatAnchor = snapToWallHugPos(activeCallerDir.cheatPos.x, activeCallerDir.cheatPos.y, bot.radius, 1.8);
            const cheatWatch = getActiveGazeHoldAngle(bot) ??
                Math.atan2((activeCallerDir.cheatWatchPos?.y ?? 1080) - bot.y, (activeCallerDir.cheatWatchPos?.x ?? 1490) - bot.x);
            desiredLookAngle = cheatWatch;
            const cheatRes = resolveAnchorADHold(bot, cheatAnchor, cheatWatch, dt, 24, false);
            destinationPos = cheatRes.dest;
            wantsToHoldPosition = cheatRes.hold;
            bot.isADPeeking = cheatRes.isADPeeking;
            bot.isHoldingCrossfire = cheatRes.hold || cheatRes.isADPeeking;
            bot.isWallHuggingHold = bot.isHoldingCrossfire;
            if (!bot.isHoldingCrossfire) {
                desiredLookAngle = getForwardCornerPreAimAngle(bot, cheatAnchor.x, cheatAnchor.y) ?? cheatWatch;
            } else if (bot.getEquippedKey() === "AWP" && hasAWPScopeLineClearance(bot, cheatWatch)) {
                bot.isScoped = true;
                bot.scopeLevel = 1;
            }
        // --- D. T ATTACK & PIVOT SUB-CALLS (UTIL_SUPPRESS / FIRE_SUPPRESS / BAIT_AND_KITE / SYNC_ATTACK / TRADE_TRAIN) ---
    } else if (role === "UTIL_SUPPRESS") {
        let threwSuppress = false;
        const cutoffPt = activeCallerDir.cutoffPos || null;
        if (bot.getEquippedKey() !== "AWP" && !bot.pendingUtilityThrow && !bot.postThrowHoldState) {
            if (focus && !activeCallerDir.preferScreenSmoke && (bot.hasMolotov || bot.hasHE)) {
                threwSuppress = tryAreaEffectUtilityOnSpot(bot, focus, false);
            }
            if (!threwSuppress && cutoffPt && bot.hasSmoke && !isInsideSmoke(cutoffPt.x, cutoffPt.y, 24) &&
                !isUtilityTargetClaimed(bot.team, cutoffPt.x, cutoffPt.y, "SMOKE", 200)) {
                const smokePlan = solveBotUtilityThrow(bot, "SMOKE", cutoffPt.x, cutoffPt.y, 130);
                if (smokePlan) {
                    claimUtilityTarget(bot.team, cutoffPt.x, cutoffPt.y, "SMOKE", 5.2);
                    threwSuppress = executeBotGrenadeThrow(bot, 5, smokePlan.aimX, smokePlan.aimY, smokePlan.isExtended, smokePlan.landingSpot);
                }
            }
            if (!threwSuppress && focus) {
                threwSuppress = tryAreaEffectUtilityOnSpot(bot, focus, Boolean(activeCallerDir.preferScreenSmoke));
            }
        }
        bot._tUtilSuppressCooldown = world.gameTime + (threwSuppress ? 3.2 : 0.75);
        if (threwSuppress) {
            brakeBot(bot, dt);
            if (focus) updateBotHeadOrientation(bot, Math.atan2(focus.y - bot.y, focus.x - bot.x), false, true, dt);
            return;
        }
        // Out of throw range -> advance seamlessly with the pack along the assigned prong
        const uRoute = resolveDynamicTNodePath(bot, activeCallerDir.targetSite || bot.assignedSite || "A");
        if (uRoute && uRoute.length > 0) {
            let idx = Math.min(uRoute.length - 1, Math.max(0, bot.planIndex || 0));
            while (idx < uRoute.length - 1 && Math.hypot(uRoute[idx].x - bot.x, uRoute[idx].y - bot.y) < 75) idx++;
            bot.planIndex = idx;
            bot.maxPlanIndex = Math.max(bot.maxPlanIndex || 0, idx);
            goalPriority = 84;
            bot.isPatrolling = false;
            bot.isFollowingPlanRoute = true;
            destinationPos = { x: uRoute[idx].x, y: uRoute[idx].y };
            desiredLookAngle = getForwardCornerPreAimAngle(bot, destinationPos.x, destinationPos.y) ??
                Math.atan2(destinationPos.y - bot.y, destinationPos.x - bot.x);
        }
    } else if (role === "FIRE_SUPPRESS" && focus) {
        goalPriority = 85;
        bot.isPatrolling = false;
        bot.isFollowingPlanRoute = false;
        const hasDirect = getMapLineOfSight(bot.x, bot.y, focus.x, focus.y);
        const seamPt = !hasDirect ? getCornerPeekPrefireTarget(bot, focus.x, focus.y, 0, 0) : null;
        const aimPt = hasDirect ? focus : (seamPt || focus);
        const aimAng = Math.atan2(aimPt.y - bot.y, aimPt.x - bot.x);

        const supCacheValid = bot._suppressAnchorCache &&
            world.gameTime < bot._suppressAnchorCache.until &&
            Math.hypot(bot._suppressAnchorCache.fx - focus.x, bot._suppressAnchorCache.fy - focus.y) <= 135;
        if (!supCacheValid) {
            const crossSpot = !hasDirect && !seamPt ? findCrossfireSupportAngle(bot, focus, null) : null;
            let snappedSup;
            if (crossSpot) {
                snappedSup = snapToWallHugPos(crossSpot.x, crossSpot.y, bot.radius, 1.8);
            } else if (hasDirect || seamPt) {
                snappedSup = snapToWallHugPos(bot.x, bot.y, bot.radius, 1.8);
            } else {
                // No angle from here: advance along the attack route instead of freezing behind a wall
                const advRoute = resolveDynamicTNodePath(bot, activeCallerDir.targetSite || bot.assignedSite || "A");
                snappedSup = (advRoute && advRoute[0]) ? advRoute[0] : focus;
            }
            bot._suppressAnchorCache = { pos: snappedSup, fx: focus.x, fy: focus.y, until: world.gameTime + 1.8 };
        }
        const anchor = bot._suppressAnchorCache.pos;

        desiredLookAngle = aimAng;
        bot.spotPeekPreAimUntil = world.gameTime + 0.50;
        bot.isHoldingCrossfire = true;
        bot.isWallHuggingHold = true;

        const supRes = resolveAnchorADHold(bot, anchor, aimAng, dt, 24, hasDirect);
        destinationPos = supRes.dest;
        wantsToHoldPosition = supRes.hold;
        bot.isADPeeking = supRes.isADPeeking;
        if (bot.getEquippedKey() === "AWP" && wantsToHoldPosition && hasAWPScopeLineClearance(bot, aimAng)) {
            bot.isScoped = true;
            bot.scopeLevel = 1;
        }

        // Disciplined suppressive bursts (never shoot through teammates)
        const wep = bot.getWeapon?.();
        const canSuppressGun = wep && wep.category !== "sniper" && wep.category !== "knife" && wep.category !== "grenade" && wep.category !== "c4";
        const dAim = Math.hypot(aimPt.x - bot.x, aimPt.y - bot.y);
        const allyInFireLine = (world.livingT || []).some(m =>
            m && m !== bot && !m.isDead &&
            Math.hypot(m.x - bot.x, m.y - bot.y) < dAim &&
            Math.abs(normalizeAngle(Math.atan2(m.y - bot.y, m.x - bot.x) - aimAng)) < 0.22
        );
        if (canSuppressGun && !allyInFireLine && (bot.equipTimer || 0) <= 0 &&
            bot.getCurrentClip() > Math.ceil((wep.clip || 30) * 0.35) &&
            (world.gameTime - (bot.lastPrefireTime || -99)) >= 0.45 &&
            Math.abs(normalizeAngle(aimAng - bot.angle)) < 0.18 &&
            (((hasDirect || seamPt) && hasBotMuzzleShotClearance(bot, aimPt.x, aimPt.y)) || canBulletPenetrateTo(bot.x, bot.y, focus.x, focus.y, wep.piercingPower))) {
            bot.isPrefiringProbe = true;
            performAttack(bot, aimPt.x, aimPt.y, false);
            bot.isPrefiringProbe = false;
            bot.lastPrefireTime = world.gameTime;
        }
    } else if (role === "BAIT_AND_KITE" && focus) {
        goalPriority = 85;
        bot.isPatrolling = false;
        bot.isFollowingPlanRoute = false;
        bot.spotPeekPreAimUntil = world.gameTime + 0.50;
        const baitCacheValid = bot._baitKiteCache &&
            world.gameTime < bot._baitKiteCache.until &&
            Math.hypot(bot._baitKiteCache.fx - focus.x, bot._baitKiteCache.fy - focus.y) <= 145 &&
            !world.firePatches.some(f => f.life > 0.5 && Math.hypot(f.x - bot._baitKiteCache.pos.x, f.y - bot._baitKiteCache.pos.y) < f.radius + 45);
        if (!baitCacheValid) {
            const rawBait = findKiteBackCoverSpot(bot, focus, activeCallerDir.targetSite || mySite) ||
                snapToWallHugPos(findTacticalCover(bot, focus.x, focus.y).x, findTacticalCover(bot, focus.x, focus.y).y, bot.radius, 1.8);
            bot._baitKiteCache = { pos: rawBait, fx: focus.x, fy: focus.y, until: world.gameTime + 2.4 };
        }
        const baitCover = bot._baitKiteCache.pos;
        const baitAng = Math.atan2(focus.y - bot.y, focus.x - bot.x);
        desiredLookAngle = baitAng;
        bot.isWallHuggingHold = true;

        const baitRes = resolveAnchorADHold(bot, baitCover, baitAng, dt, 24, false, focus);
        destinationPos = baitRes.dest;
        wantsToHoldPosition = baitRes.hold;
        bot.isADPeeking = baitRes.isADPeeking;
        bot.isHoldingCrossfire = baitRes.hold || baitRes.isADPeeking;

        // Pivot decoy fires occasional noise bursts toward the old lane to keep CT rotators pinned
        if (activeCallerDir.isPivotDecoy && bot.getEquippedKey() !== "AWP") {
            const wep = bot.getWeapon?.();
            const canDecoyFire = wep && wep.category !== "sniper" && wep.category !== "knife" && wep.category !== "grenade" && wep.category !== "c4";
            if (canDecoyFire && (bot.equipTimer || 0) <= 0 && bot.getCurrentClip() > 10 &&
                (world.gameTime - (bot.lastPrefireTime || -99)) >= 1.15 &&
                Math.abs(normalizeAngle(baitAng - bot.angle)) < 0.22) {
                bot.isPrefiringProbe = true;
                performAttack(bot, focus.x, focus.y, false);
                bot.isPrefiringProbe = false;
                bot.lastPrefireTime = world.gameTime;
            }
        }
    } else if (role === "SYNC_STAGE" && activeCallerDir.stagePos) {
        goalPriority = 84;
        bot.isPatrolling = false;
        bot.isFollowingPlanRoute = false;
        const stageAnchor = snapToWallHugPos(activeCallerDir.stagePos.x, activeCallerDir.stagePos.y, bot.radius, 1.8);
        const watchPt = activeCallerDir.watchPos || focus || stageAnchor;
        const stageWatchAng = getActiveGazeHoldAngle(bot) ?? Math.atan2(watchPt.y - bot.y, watchPt.x - bot.x);
        desiredLookAngle = stageWatchAng;
        bot.spotPeekPreAimUntil = world.gameTime + 0.50;

        const syncRes = resolveAnchorADHold(bot, stageAnchor, stageWatchAng, dt, 24, false, watchPt);
        destinationPos = syncRes.dest;
        wantsToHoldPosition = syncRes.hold;
        bot.isADPeeking = syncRes.isADPeeking;
        bot.isHoldingCrossfire = syncRes.hold || syncRes.isADPeeking;
        bot.isWallHuggingHold = bot.isHoldingCrossfire;
        if (!bot.isHoldingCrossfire) {
            desiredLookAngle = getForwardCornerPreAimAngle(bot, stageAnchor.x, stageAnchor.y) ?? stageWatchAng;
        } else if (bot.getEquippedKey() === "AWP" && hasAWPScopeLineClearance(bot, stageWatchAng)) {
            bot.isScoped = true;
            bot.scopeLevel = 1;
        }
    } else if (role === "TRADE_TRAIN" || role === "SYNC_SWING") {
        const siteKey = activeCallerDir.targetSite === "B" ? "B" : "A";
        const siteRect = siteKey === "B" ? MAP.siteB : MAP.siteA;
        bot.assignedSite = siteKey;
        goalPriority = 85;
        bot.isPatrolling = false;

        if (!bot.hasC4 && siteRect && isInsideExpandedSite(bot.x, bot.y, siteRect)) {
            // Pack reached bombsite -> lock down CT retake entrances while carrier plants
            bot.isFollowingPlanRoute = false;
            bot.isCrouching = false;
            bot.isWallHuggingHold = true;
            bot.isHoldingSiteGuard = true;
            const guardPlan = getTSiteGuardHoldPlan(bot, siteKey, dt);
            destinationPos = guardPlan.dest;
            desiredLookAngle = guardPlan.lookAngle;
            bot.isADPeeking = Boolean(guardPlan.isADPeeking);
            wantsToHoldPosition = Boolean(guardPlan.hold);
            bot.isHoldingCrossfire = guardPlan.hold || bot.isADPeeking;
            if (bot.getEquippedKey() === "AWP" && guardPlan.hold && hasAWPScopeLineClearance(bot, desiredLookAngle)) {
                bot.isScoped = true;
                bot.scopeLevel = 1;
            }
        } else {
            const packRoute = resolveDynamicTNodePath(bot, siteKey);
            let nextPt = siteRect ? siteRect.safeSpot : (focus || { x: bot.x, y: bot.y });
            if (packRoute && packRoute.length > 0) {
                let idx = Math.min(packRoute.length - 1, Math.max(0, bot.planIndex || 0));
                while (idx < packRoute.length - 1) {
                    const curWp = packRoute[idx];
                    const nxtWp = packRoute[idx + 1];
                    const spreadWp = getSpreadAttackWaypoint(bot, curWp, idx >= packRoute.length - 2);
                    const dCenter = Math.hypot(curWp.x - bot.x, curWp.y - bot.y);
                    const dSpread = Math.hypot(spreadWp.x - bot.x, spreadWp.y - bot.y);
                    const passedAlong = dCenter < 165 &&
                        ((bot.x - curWp.x) * (nxtWp.x - curWp.x) + (bot.y - curWp.y) * (nxtWp.y - curWp.y)) >= 0 &&
                        getMapLineOfSight(bot.x, bot.y, nxtWp.x, nxtWp.y);
                    const inFire = world.firePatches.some(f => f.life > 0.45 && Math.hypot(curWp.x - f.x, curWp.y - f.y) < (f.radius + 26));
                    if (dCenter < 75 || dSpread < 52 || passedAlong || inFire) {
                        idx++;
                    } else {
                        break;
                    }
                }
                bot.planIndex = idx;
                bot.maxPlanIndex = Math.max(bot.maxPlanIndex || 0, idx);
                nextPt = getSpreadAttackWaypoint(bot, packRoute[idx], idx >= packRoute.length - 2);
            }
            // Proactive danger-zone, known-threat & DOOM+ cross-game spot response while advancing in the Caller pack
            const bbDanger = getTacticalBlackboardThreat(bot);
            const susDanger = getRelevantSuspiciousSpot(bot);
            const closerMarkedThreat = getTMarkedThreats()
                .filter(m => m && !isSectorRecentlyCleared("T", m.x, m.y, 130) &&
                    !isTSideLaneDistraction(bot, m) &&
                    Math.hypot(m.x - bot.x, m.y - bot.y) <= 640)
                .sort((a, b) => Math.hypot(a.x - bot.x, a.y - bot.y) - Math.hypot(b.x - bot.x, b.y - bot.y))[0] || null;
            const savedPackDanger = getPersistentDangerSpotsForBot(bot, "PRE_PLANT", 680)
                .find(sd => !isSectorRecentlyCleared("T", sd.x, sd.y, 135) && !isTSideLaneDistraction(bot, sd)) || null;
            const rawDanger = closerMarkedThreat ||
                ((bbDanger && bbDanger.tier >= 2) ? bbDanger : (susDanger || bbDanger || savedPackDanger));
            const dangerSpot = (rawDanger &&
                !isSectorRecentlyCleared("T", rawDanger.x, rawDanger.y, 130) &&
                !isTSideLaneDistraction(bot, rawDanger) &&
                Math.hypot(rawDanger.x - bot.x, rawDanger.y - bot.y) <= 680)
                ? rawDanger
                : null;

            const ctCanPhysicallyBeAtDanger = Boolean(
                dangerSpot && (
                    dangerSpot.isConfirmed ||
                    (dangerSpot.x < 1050 ? roundElapsed >= 6.8 : (dangerSpot.x < 1380 ? roundElapsed >= 4.8 : roundElapsed >= 3.8))
                )
            );
            if (dangerSpot && ctCanPhysicallyBeAtDanger && !isNearSpawn(bot.x, bot.y) && !bot.hasC4 && bot.getEquippedKey() !== "AWP" &&
                !bot.pendingUtilityThrow && !bot.postThrowHoldState &&
                world.gameTime >= (bot._dangerFlushCooldown || 0) &&
                Math.hypot(dangerSpot.x - bot.x, dangerSpot.y - bot.y) >= 165) {
                bot._dangerFlushCooldown = world.gameTime + 0.65;
                if (tryAreaEffectUtilityOnSpot(bot, dangerSpot, false)) {
                    brakeBot(bot, dt);
                    updateBotHeadOrientation(bot, Math.atan2(dangerSpot.y - bot.y, dangerSpot.x - bot.x), false, true, dt);
                    return;
                }
            }

            const canSliceSuspiciousCorner = !bot.hasC4 &&
                matchState.roundTimer > 22.0 &&
                !bot.smokePushCommitted &&
                !isInsideSmoke(bot.x, bot.y, 16) &&
                !(siteRect && isInsideExpandedSite(bot.x, bot.y, siteRect));
            const packCornerPeek = canSliceSuspiciousCorner
                ? updateTAttackCornerPeek(bot, nextPt, false, dt)
                : null;

            if (packCornerPeek) {
                destinationPos = packCornerPeek.dest;
                desiredLookAngle = packCornerPeek.lookAngle;
                wantsToHoldPosition = packCornerPeek.hold;
                bot.isQuickCornerPeeking = true;
                bot.isFollowingPlanRoute = false;
                bot.spotPeekPreAimUntil = world.gameTime + 0.55;
                if (getDifficultyConfig().allowPrefire && packCornerPeek.shouldBurstFire && packCornerPeek.burstFocusPos &&
                    !bot.isSilentWalking && roundElapsed >= 3.5) {
                    const wep = bot.getWeapon();
                    const bTgt = packCornerPeek.burstFocusPos;
                    if (wep && wep.category !== "sniper" && wep.category !== "knife" && wep.category !== "grenade" &&
                        bot.getCurrentClip() > 6 && Math.abs(normalizeAngle(packCornerPeek.lookAngle - bot.angle)) < 0.18 &&
                        (getMapLineOfSight(bot.x, bot.y, bTgt.x, bTgt.y) || canBulletPenetrateTo(bot.x, bot.y, bTgt.x, bTgt.y, wep.piercingPower))) {
                        const clipBefore = bot.getCurrentClip();
                        bot.isPrefiringProbe = true;
                        performAttack(bot, bTgt.x, bTgt.y, false);
                        bot.isPrefiringProbe = false;
                        if (bot.getCurrentClip() < clipBefore && bot.tAttackPeekState) {
                            bot.tAttackPeekState.burstShotsDone++;
                        }
                    }
                }
            } else {
                bot.isFollowingPlanRoute = true;
                bot.isSilentWalking = false;
                destinationPos = { x: nextPt.x, y: nextPt.y };

                // Carrier pack-tether: trails nearby active escorts without chasing distant/static teammates or freezing in 2vX
                const dCarrierSiteNow = siteRect ? Math.hypot(siteRect.safeSpot.x - bot.x, siteRect.safeSpot.y - bot.y) : Infinity;
                if (bot.hasC4 && !c4State.isPlanted && !isSoloTClutch && !isTClockUnder20s &&
                    matchState.roundTimer > 24.0 && siteRect && dCarrierSiteNow > 440 && !isTSquadOccupyingSite(siteKey)) {
                    const tDirs = world.tCallerState?.round === matchState.roundNumber ? world.tCallerState.directives : null;
                    const staticRoles = new Set(["FIRE_SUPPRESS", "BAIT_AND_KITE", "AWP_PREVENT_OVERWATCH", "AWP_PREVENT_HOLD", "AWP_ATTACK_TRADE_AWP"]);
                    const activeEscorts = (world.livingT || []).filter(m => {
                        if (!m || m === bot || m.isDead) return false;
                        if (Math.hypot(m.x - bot.x, m.y - bot.y) > 560) return false;
                        if (!m.isBot) {
                            const dPlayerSite = Math.hypot(siteRect.safeSpot.x - m.x, siteRect.safeSpot.y - m.y);
                            return m.isMoving || dPlayerSite < dCarrierSiteNow;
                        }
                        const mRole = tDirs?.[m.id]?.role;
                        if (mRole && staticRoles.has(mRole)) return false;
                        if (m.getEquippedKey?.() === "AWP" && !m.isMoving) return false;
                        return true;
                    });
                    const sameProngMates = activeCallerDir.prongId
                        ? activeEscorts.filter(m => !m.isBot || tDirs?.[m.id]?.prongId === activeCallerDir.prongId)
                        : activeEscorts;
                    const escortPool = sameProngMates.length > 0 ? sameProngMates : activeEscorts;
                    const packLead = escortPool.find(m => m.id === activeCallerDir.leadId) ||
                        escortPool.slice().sort((a, b) =>
                            Math.hypot(siteRect.safeSpot.x - a.x, siteRect.safeSpot.y - a.y) -
                            Math.hypot(siteRect.safeSpot.x - b.x, siteRect.safeSpot.y - b.y)
                        )[0] || null;

                    if (packLead && (packLead.x >= 460 || bot.x < 460)) {
                        const dToLead = Math.hypot(packLead.x - bot.x, packLead.y - bot.y);
                        const dLeadSite = Math.hypot(siteRect.safeSpot.x - packLead.x, siteRect.safeSpot.y - packLead.y);

                        // Hysteresis + hard 2.4s cap + 3.5s cooldown so the carrier never loops or freezes in 2vX
                        if (!bot._carrierTrailMode) {
                            if (world.gameTime >= (bot._carrierTrailCooldownUntil || 0) &&
                                (dToLead > 270 || (dCarrierSiteNow + 55 < dLeadSite && dToLead > 115))) {
                                bot._carrierTrailMode = true;
                                bot._carrierWaitStart = world.gameTime;
                            }
                        } else {
                            const timedOut = (world.gameTime - (bot._carrierWaitStart || world.gameTime)) > 2.4;
                            if (timedOut) {
                                bot._carrierTrailMode = false;
                                bot._carrierTrailCooldownUntil = world.gameTime + 3.5;
                            } else if (dToLead <= 190 && dCarrierSiteNow >= dLeadSite - 15) {
                                bot._carrierTrailMode = false;
                            }
                        }

                        if (bot._carrierTrailMode) {
                            if (dToLead > 235) {
                                destinationPos = snapToWalkablePos(packLead.x, packLead.y, bot.radius + 4);
                                bot.isFollowingPlanRoute = false;
                            } else if (dCarrierSiteNow + 25 < dLeadSite) {
                                destinationPos = { x: bot.x, y: bot.y };
                                wantsToHoldPosition = true;
                                bot.isFollowingPlanRoute = false;
                            }
                        }
                    } else {
                        bot._carrierTrailMode = false;
                    }
                } else {
                    bot._carrierTrailMode = false;
                }

                const markedInSight = focus && Math.hypot(focus.x - bot.x, focus.y - bot.y) <= 560 &&
                    getMapLineOfSight(bot.x, bot.y, focus.x, focus.y);
                const dangerInSight = dangerSpot && Math.hypot(dangerSpot.x - bot.x, dangerSpot.y - bot.y) <= 560 &&
                    getMapLineOfSight(bot.x, bot.y, dangerSpot.x, dangerSpot.y);
                const dangerSeam = (dangerSpot && !dangerInSight)
                    ? getCornerPeekPrefireTarget(bot, dangerSpot.x, dangerSpot.y, 0, 0)
                    : null;

                if (markedInSight) {
                    desiredLookAngle = Math.atan2(focus.y - bot.y, focus.x - bot.x);
                    bot.spotPeekPreAimUntil = world.gameTime + 0.45;
                } else if (dangerInSight) {
                    desiredLookAngle = Math.atan2(dangerSpot.y - bot.y, dangerSpot.x - bot.x);
                    bot.spotPeekPreAimUntil = world.gameTime + 0.55;
                } else if (dangerSeam) {
                    desiredLookAngle = Math.atan2(dangerSeam.y - bot.y, dangerSeam.x - bot.x);
                    bot.spotPeekPreAimUntil = world.gameTime + 0.50;
                } else {
                    desiredLookAngle = getForwardCornerPreAimAngle(bot, destinationPos.x, destinationPos.y) ??
                        Math.atan2(destinationPos.y - bot.y, destinationPos.x - bot.x);
                }
            }
        }
    // --- E. CT PRE-PLANT CALLER SUB-CALLS (INFO_PROBE / UTIL_DELAY / FIRE_SUPPRESS_HOLD / DROP_C4_CHOKE) ---
        } else if (role === "INFO_PROBE") {
            const probeSite = activeCallerDir.targetSite || mySite;
            const probePlan = updateCTActiveInfoCheck(bot, probeSite, roundElapsed, dt, true);
            if (probePlan) {
                goalPriority = 82;
                destinationPos = probePlan.dest;
                desiredLookAngle = probePlan.lookAngle;
                wantsToHoldPosition = probePlan.hold;
                bot.isHoldingCrossfire = false;
                bot.isPatrolling = false;
                bot.isCrouching = false;
            }
        } else if ((role === "UTIL_DELAY" || role === "FIRE_SUPPRESS_HOLD") && focus) {
            if (role === "UTIL_DELAY" && bot.getEquippedKey() !== "AWP" && !bot.pendingUtilityThrow && !bot.postThrowHoldState) {
                const threwDelay = tryKiteDelayUtility(bot, focus) || tryAreaEffectUtilityOnSpot(bot, focus, false);
                bot._ctUtilDelayCooldown = world.gameTime + (threwDelay ? 3.5 : 0.75);
                if (threwDelay) {
                    brakeBot(bot, dt);
                    updateBotHeadOrientation(bot, Math.atan2(focus.y - bot.y, focus.x - bot.x), false, true, dt);
                    return;
                }
            }
            goalPriority = 85;
            bot.isPatrolling = false;
            bot.isFollowingPlanRoute = false;
            const holdSite = activeCallerDir.targetSite || mySite;
            const zoneHold = updateAreaControlZone(bot, holdSite, dt);
            const hasDirect = getMapLineOfSight(bot.x, bot.y, focus.x, focus.y);
            const seamPt = !hasDirect ? getCornerPeekPrefireTarget(bot, focus.x, focus.y, 0, 0) : null;
            const aimPt = hasDirect ? focus : (seamPt || focus);
            const aimAng = Math.atan2(aimPt.y - bot.y, aimPt.x - bot.x);

            if (zoneHold) {
                destinationPos = zoneHold.dest;
                desiredLookAngle = aimAng;
                wantsToHoldPosition = zoneHold.hold;
                bot.isADPeeking = Boolean(zoneHold.isADPeeking);
                bot.isHoldingCrossfire = zoneHold.hold || bot.isADPeeking;
                bot.isWallHuggingHold = !zoneHold.isPeeking;
            } else {
                const crossSpot = findCrossfireSupportAngle(bot, focus, null) || findTacticalCover(bot, focus.x, focus.y);
                const anchor = snapToWallHugPos(crossSpot.x, crossSpot.y, bot.radius, 1.8);
                desiredLookAngle = aimAng;
                bot.isWallHuggingHold = true;
                const delayRes = resolveAnchorADHold(bot, anchor, aimAng, dt, 24, hasDirect);
                destinationPos = delayRes.dest;
                wantsToHoldPosition = delayRes.hold;
                bot.isADPeeking = delayRes.isADPeeking;
                bot.isHoldingCrossfire = delayRes.hold || delayRes.isADPeeking;
            }
            bot.spotPeekPreAimUntil = world.gameTime + 0.50;

            // Active choke suppression taps (only with clean clearance and no teammate in line)
            const wep = bot.getWeapon?.();
            const canSuppress = wep && wep.category !== "sniper" && wep.category !== "knife" && wep.category !== "grenade" && wep.category !== "c4";
            const dAim = Math.hypot(aimPt.x - bot.x, aimPt.y - bot.y);
            const allyInLine = (world.livingCT || []).some(m =>
                m && m !== bot && !m.isDead &&
                Math.hypot(m.x - bot.x, m.y - bot.y) < dAim &&
                Math.abs(normalizeAngle(Math.atan2(m.y - bot.y, m.x - bot.x) - aimAng)) < 0.22
            );
            if (canSuppress && !allyInLine && (bot.equipTimer || 0) <= 0 &&
                bot.getCurrentClip() > Math.ceil((wep.clip || 30) * 0.35) &&
                (world.gameTime - (bot.lastPrefireTime || -99)) >= 0.55 &&
                Math.abs(normalizeAngle(aimAng - bot.angle)) < 0.18 &&
                (hasDirect || seamPt) && hasBotMuzzleShotClearance(bot, aimPt.x, aimPt.y)) {
                bot.isPrefiringProbe = true;
                performAttack(bot, aimPt.x, aimPt.y, false);
                bot.isPrefiringProbe = false;
                bot.lastPrefireTime = world.gameTime;
            }
        } else if (role === "DROP_C4_CHOKE" && activeCallerDir.chokePos) {
            goalPriority = 82;
            bot.isPatrolling = false;
            bot.isFollowingPlanRoute = false;
            const chokeAnchor = snapToWallHugPos(activeCallerDir.chokePos.x, activeCallerDir.chokePos.y, bot.radius, 1.8);
            const watchPt = activeCallerDir.watchPos || focus || chokeAnchor;
            const chokeWatch = getActiveGazeHoldAngle(bot) ?? Math.atan2(watchPt.y - bot.y, watchPt.x - bot.x);
            desiredLookAngle = chokeWatch;
            const chokeRes = resolveAnchorADHold(bot, chokeAnchor, chokeWatch, dt, 24, false);
            destinationPos = chokeRes.dest;
            wantsToHoldPosition = chokeRes.hold;
            bot.isADPeeking = chokeRes.isADPeeking;
            bot.isHoldingCrossfire = chokeRes.hold || chokeRes.isADPeeking;
            bot.isWallHuggingHold = bot.isHoldingCrossfire;
            if (!bot.isHoldingCrossfire) {
                desiredLookAngle = getForwardCornerPreAimAngle(bot, chokeAnchor.x, chokeAnchor.y) ?? chokeWatch;
            } else if (bot.getEquippedKey() === "AWP" && hasAWPScopeLineClearance(bot, chokeWatch)) {
                bot.isScoped = true;
                bot.scopeLevel = 1;
            }

        // --- F. CT POST-PLANT CALLER DIRECTIVES (TEAM_SAVE / COVER_DEFUSER / RETAKE_SYNC / RETAKE_FLOOD) ---
        } else if (role === "TEAM_SAVE" && activeCallerDir.savePos) {
            goalPriority = 96;
            bot.isDefusing = false;
            bot.isPatrolling = false;
            bot.isFollowingPlanRoute = false;
            bot.isCrouching = false;
            destinationPos = snapToWalkablePos(activeCallerDir.savePos.x, activeCallerDir.savePos.y, bot.radius + 4);
            desiredLookAngle = getActiveGazeHoldAngle(bot) ?? Math.atan2(c4State.plantY - bot.y, c4State.plantX - bot.x);
        } else if (role === "COVER_DEFUSER") {
            goalPriority = 92;
            bot.isDefusing = false;
            bot.isPatrolling = false;
            bot.isFollowingPlanRoute = false;
            bot.isCrouching = false;
            const siteKey = activeCallerDir.targetSite === "B" ? "B" : "A";

            if (activeCallerDir.hasLiveThreat && focus) {
                const covApproach = getCTMultiAngleApproachPlan(bot, focus, dt);
                const covCross = !covApproach ? findCrossfireSupportAngle(bot, focus, null) : null;
                if (covApproach) {
                    destinationPos = covApproach.dest;
                    desiredLookAngle = covApproach.lookAngle;
                    wantsToHoldPosition = covApproach.hold;
                    bot.isHoldingCrossfire = covApproach.hold;
                } else if (covCross) {
                    destinationPos = { x: covCross.x, y: covCross.y };
                    desiredLookAngle = covCross.lookAngle;
                } else {
                    destinationPos = findMultiAngleSupportPosition(bot, focus.x, focus.y, c4State.designatedDefuser || bot, (bot.id % 2 === 0 ? 1 : -1));
                    desiredLookAngle = Math.atan2(focus.y - bot.y, focus.x - bot.x);
                }
                bot.spotPeekPreAimUntil = world.gameTime + 0.50;
            } else {
                const coverPocket = updateAreaControlZone(bot, siteKey, dt);
                if (coverPocket) {
                    destinationPos = coverPocket.dest;
                    desiredLookAngle = coverPocket.lookAngle ?? getOutwardDefuseWatchAngle(bot);
                    wantsToHoldPosition = coverPocket.hold;
                    bot.isADPeeking = Boolean(coverPocket.isADPeeking);
                    bot.isHoldingCrossfire = coverPocket.hold || bot.isADPeeking;
                } else {
                    const outAng = getOutwardDefuseWatchAngle(bot);
                    const coverSpot = snapToWallHugPos(
                        c4State.plantX + Math.cos(outAng) * 145,
                        c4State.plantY + Math.sin(outAng) * 145,
                        bot.radius,
                        1.8
                    );
                    destinationPos = coverSpot;
                    desiredLookAngle = outAng;
                    wantsToHoldPosition = Math.hypot(coverSpot.x - bot.x, coverSpot.y - bot.y) <= 22;
                }
            }
        } else if (role === "RETAKE_STAGE" || role === "RETAKE_UTIL_FLUSH" || role === "RETAKE_SWING" || role === "RETAKE_FLOOD") {
            goalPriority = 92;
            bot.isDefusing = false;
            bot.isPatrolling = false;
            bot.isFollowingPlanRoute = false;
            bot.isCrouching = false;

            const lane = bot.retakeAssignment;
            const retakeRect = (activeCallerDir.targetSite === "B") ? MAP.siteB : MAP.siteA;
            const outsideSite = retakeRect && !isInsideExpandedSite(bot.x, bot.y, retakeRect);

            // Advance retake viaPoints smoothly
            const laneVias = Array.isArray(lane?.viaPoints) && lane.viaPoints.length > 0
                ? lane.viaPoints
                : (lane?.viaPos ? [lane.viaPos] : []);
            if (laneVias.length > 0 && !bot.retakeViaReached) {
                let vIdx = bot.retakeViaIndex || 0;
                while (vIdx < laneVias.length && Math.hypot(laneVias[vIdx].x - bot.x, laneVias[vIdx].y - bot.y) <= 95) vIdx++;
                bot.retakeViaIndex = vIdx;
                if (vIdx >= laneVias.length) bot.retakeViaReached = true;
            }
            const activeVia = (!bot.retakeViaReached && laneVias.length > 0)
                ? laneVias[Math.min(bot.retakeViaIndex || 0, laneVias.length - 1)]
                : null;

            // Unrestricted retake utility (en route along viaPoints/corridors AND during UTIL_FLUSH / SWING / FLOOD)
            if (!bot.pendingUtilityThrow && !bot.postThrowHoldState && tryCTRetakeUtility(bot)) {
                brakeBot(bot, dt);
                if (focus) updateBotHeadOrientation(bot, Math.atan2(focus.y - bot.y, focus.x - bot.x), false, true, dt);
                return;
            }

            if ((role === "RETAKE_STAGE" || role === "RETAKE_UTIL_FLUSH") && lane?.stagePos) {
                if (activeVia) {
                    destinationPos = snapToWalkablePos(activeVia.x, activeVia.y, bot.radius + 4);
                    desiredLookAngle = getForwardCornerPreAimAngle(bot, destinationPos.x, destinationPos.y) ??
                        Math.atan2(destinationPos.y - bot.y, destinationPos.x - bot.x);
                } else {
                    const retakeSiteKey = activeCallerDir.targetSite === "B" ? "B" : "A";
                    const stagePlan = resolveRetakeOffSightStage(bot, lane, retakeSiteKey, role === "RETAKE_UTIL_FLUSH", dt);
                    destinationPos = stagePlan.dest;
                    desiredLookAngle = stagePlan.lookAngle;
                    wantsToHoldPosition = stagePlan.hold;
                    bot.isSilentWalking = stagePlan.silentWalk;
                    bot.isWallHuggingHold = false;
                    bot.isHoldingCrossfire = Boolean(stagePlan.hold || stagePlan.isStrafing);
                    bot.isADPeeking = Boolean(stagePlan.isStrafing);
                }
            } else {
                // RETAKE_SWING or RETAKE_FLOOD (never U-turn a committed Mid Doors flanker mid-wrap)
                const retakeSiteKey = activeCallerDir.targetSite === "B" ? "B" : "A";
                const isFlood = role === "RETAKE_FLOOD";
                const committedDeepFlank = Boolean(lane?.isDeepFlank && ((bot.retakeViaIndex || 0) >= 1 || bot.x < 1550));
                const watchTarget = lane?.watchPos || { x: c4State.plantX, y: c4State.plantY };
                const baseEntryWatch = Math.atan2(watchTarget.y - bot.y, watchTarget.x - bot.x);
                const entryPreAim = getCTRetakePreAimTarget(bot, retakeSiteKey, { x: bot.x, y: bot.y }, baseEntryWatch);
                if (entryPreAim) bot.spotPeekPreAimUntil = world.gameTime + 0.50;
                const entryWatchAng = entryPreAim ? entryPreAim.aimAngle : baseEntryWatch;
                const entryFlashWin = (!isFlood && lane?.entryPos) ? getFriendlyFlashWindow(bot, watchTarget.x, watchTarget.y) : "NONE";

                if ((!isFlood || committedDeepFlank) && activeVia && outsideSite) {
                    destinationPos = snapToWalkablePos(activeVia.x, activeVia.y, bot.radius + 4);
                    desiredLookAngle = getForwardCornerPreAimAngle(bot, destinationPos.x, destinationPos.y) ??
                        Math.atan2(destinationPos.y - bot.y, destinationPos.x - bot.x);
                } else if (entryFlashWin === "WAIT_FOR_POP" && lane?.stagePos &&
                    Math.hypot(lane.entryPos.x - bot.x, lane.entryPos.y - bot.y) <= 135) {
                    const holdCover = snapToWalkablePos(lane.stagePos.x, lane.stagePos.y, bot.radius);
                    destinationPos = holdCover;
                    desiredLookAngle = entryWatchAng;
                    wantsToHoldPosition = Math.hypot(holdCover.x - bot.x, holdCover.y - bot.y) <= 24;
                } else if ((!isFlood || committedDeepFlank) && outsideSite && lane?.entryPos && Math.hypot(lane.entryPos.x - bot.x, lane.entryPos.y - bot.y) > 36) {
                    destinationPos = { x: lane.entryPos.x, y: lane.entryPos.y };
                    desiredLookAngle = entryWatchAng;
                } else if (activeCallerDir.hasLiveThreat && focus) {
                    const swingApproach = getCTMultiAngleApproachPlan(bot, focus, dt);
                    const swingCross = !swingApproach
                        ? findCrossfireSupportAngle(bot, focus, c4State.designatedDefuser || null)
                        : null;
                    if (swingApproach) {
                        destinationPos = swingApproach.dest;
                        desiredLookAngle = swingApproach.lookAngle;
                        wantsToHoldPosition = swingApproach.hold;
                        bot.isHoldingCrossfire = swingApproach.hold;
                    } else if (swingCross) {
                        destinationPos = { x: swingCross.x, y: swingCross.y };
                        desiredLookAngle = swingCross.lookAngle;
                    } else {
                        destinationPos = findMultiAngleSupportPosition(bot, focus.x, focus.y, c4State.designatedDefuser || bot, (bot.id % 2 === 0 ? 1 : -1));
                        desiredLookAngle = Math.atan2(focus.y - bot.y, focus.x - bot.x);
                    }
                } else {
                    const clearPocket = getNextCTRetakeClearTarget(bot, retakeSiteKey);
                    if (clearPocket) {
                        bot.retakeClearTarget = clearPocket;
                        destinationPos = snapToWalkablePos(clearPocket.x, clearPocket.y, bot.radius);
                        desiredLookAngle = Math.atan2(clearPocket.y - bot.y, clearPocket.x - bot.x);
                        bot.spotPeekPreAimUntil = world.gameTime + 0.50;
                        if (Math.hypot(destinationPos.x - bot.x, destinationPos.y - bot.y) <= 32 &&
                            getMapLineOfSight(bot.x, bot.y, clearPocket.x, clearPocket.y)) {
                            recordClearedSector("CT", clearPocket.x, clearPocket.y, 7.5);
                            bot.retakeClearTarget = null;
                        }
                    } else {
                        bot.retakeClearTarget = null;
                        const learnedRetakeHold = (bot !== c4State.designatedDefuser)
                            ? getDiscoveredOffAngleForBot(bot, c4State.plantX, c4State.plantY, 440)
                            : null;
                        const holdValid = learnedRetakeHold &&
                            !world.firePatches.some(f => f.life > 0.5 && Math.hypot(f.x - learnedRetakeHold.x, f.y - learnedRetakeHold.y) < f.radius + 36) &&
                            !world.livingCT.some(c => c && c !== bot && !c.isDead && Math.hypot(c.x - learnedRetakeHold.x, c.y - learnedRetakeHold.y) < 95);
                        if (holdValid) {
                            destinationPos = { x: learnedRetakeHold.x, y: learnedRetakeHold.y };
                            desiredLookAngle = learnedRetakeHold.angle ?? getOutwardDefuseWatchAngle(bot);
                            wantsToHoldPosition = Math.hypot(destinationPos.x - bot.x, destinationPos.y - bot.y) <= 22;
                            bot.isHoldingCrossfire = wantsToHoldPosition;
                        } else {
                            destinationPos = { x: c4State.plantX, y: c4State.plantY };
                            desiredLookAngle = getOutwardDefuseWatchAngle(bot);
                        }
                    }
                }
            }
    // --- G. T DROPPED C4 CALLER EXECUTORS (GRAB / SUPPRESS / ENGAGE / HARASS / PIVOT / ESCORT) ---
} else if (role === "DROP_GRAB") {
    const walkableDrop = snapToWalkablePos(c4State.dropX, c4State.dropY, TORSO_RADIUS + 4);
    c4State.dropX = walkableDrop.x;
    c4State.dropY = walkableDrop.y;
    goalPriority = 92;
    bot.isPatrolling = false;
    bot.isFollowingPlanRoute = false;
    bot.isHoldingCrossfire = false;
    bot.isSilentWalking = false;

    const dropKey = `${Math.round(walkableDrop.x / 40)}_${Math.round(walkableDrop.y / 40)}`;
            if (bot._dropGrabKey !== dropKey) {
                bot._dropGrabKey = dropKey;
                bot._dropGrabWaitTimer = 0;
            }
            if (activeCallerDir.waitForClear && focus) {
                bot._dropGrabWaitTimer = (bot._dropGrabWaitTimer || 0) + dt;
            } else {
                bot._dropGrabWaitTimer = 0;
            }

    const maxDropWait = activeCallerDir.alliesReady ? 1.15 : 2.15;
    if (activeCallerDir.waitForClear && focus && (bot._dropGrabWaitTimer || 0) < maxDropWait) {
        const safeStage = snapToWallHugPos(findTacticalCover(bot, focus.x, focus.y).x, findTacticalCover(bot, focus.x, focus.y).y, bot.radius, 7.0);
        const grabWatchAng = Math.atan2(focus.y - bot.y, focus.x - bot.x);
        const grabWaitRes = resolveAnchorADHold(bot, safeStage, grabWatchAng, dt, 22, false, focus);
        destinationPos = grabWaitRes.dest;
        desiredLookAngle = grabWatchAng;
        wantsToHoldPosition = grabWaitRes.hold;
        bot.isADPeeking = grabWaitRes.isADPeeking;
        bot.isHoldingCrossfire = grabWaitRes.hold || grabWaitRes.isADPeeking;
        bot.isWallHuggingHold = true;
    } else {
        destinationPos = walkableDrop;
        desiredLookAngle = getActiveGazeHoldAngle(bot) ??
            (focus ? Math.atan2(focus.y - bot.y, focus.x - bot.x) : Math.atan2(walkableDrop.y - bot.y, walkableDrop.x - bot.x));
    }
} else if (role === "DROP_SUPPRESS") {
    const dropPt = activeCallerDir.dropPos || { x: c4State.dropX, y: c4State.dropY };
    let threwDropUtil = false;
    if (bot.getEquippedKey() !== "AWP" && !bot.pendingUtilityThrow && !bot.postThrowHoldState) {
        if (activeCallerDir.preferScreenSmoke && bot.hasSmoke && !isInsideSmoke(dropPt.x, dropPt.y, 24) &&
            !isUtilityTargetClaimed("T", dropPt.x, dropPt.y, "SMOKE", 190)) {
            const screenPlan = solveBotUtilityThrow(bot, "SMOKE", dropPt.x, dropPt.y, 130);
            if (screenPlan) {
                claimUtilityTarget("T", dropPt.x, dropPt.y, "SMOKE", 5.0);
                threwDropUtil = executeBotGrenadeThrow(bot, 5, screenPlan.aimX, screenPlan.aimY, screenPlan.isExtended, screenPlan.landingSpot);
            }
        }
        if (!threwDropUtil && focus) {
            threwDropUtil = tryAreaEffectUtilityOnSpot(bot, focus, Boolean(activeCallerDir.preferScreenSmoke));
        }
    }
    bot._tDropUtilCooldown = world.gameTime + (threwDropUtil ? 3.2 : 0.75);
    if (threwDropUtil) {
        brakeBot(bot, dt);
        if (focus) updateBotHeadOrientation(bot, Math.atan2(focus.y - bot.y, focus.x - bot.x), false, true, dt);
        return;
    }
    goalPriority = 86;
    bot.isPatrolling = false;
    bot.isFollowingPlanRoute = false;
    const supPos = (focus ? findCrossfireSupportAngle(bot, focus, null) : null) || findTacticalCover(bot, (focus || dropPt).x, (focus || dropPt).y);
    destinationPos = snapToWallHugPos(supPos.x, supPos.y, bot.radius, 1.8);
    desiredLookAngle = Math.atan2((focus || dropPt).y - bot.y, (focus || dropPt).x - bot.x);
    wantsToHoldPosition = Math.hypot(destinationPos.x - bot.x, destinationPos.y - bot.y) <= 22;
} else if (role === "DROP_FIRE_SUPPRESS" && focus) {
    goalPriority = 86;
    bot.isPatrolling = false;
    bot.isFollowingPlanRoute = false;
    const hasDirect = getMapLineOfSight(bot.x, bot.y, focus.x, focus.y);
    const seamPt = !hasDirect ? getCornerPeekPrefireTarget(bot, focus.x, focus.y, 0, 0) : null;
    const aimPt = hasDirect ? focus : (seamPt || focus);
    const aimAng = Math.atan2(aimPt.y - bot.y, aimPt.x - bot.x);
    const dropSupValid = bot._suppressAnchorCache &&
                world.gameTime < bot._suppressAnchorCache.until &&
                Math.hypot(bot._suppressAnchorCache.fx - focus.x, bot._suppressAnchorCache.fy - focus.y) <= 135;
            if (!dropSupValid) {
                const crossPos = !hasDirect && !seamPt ? findCrossfireSupportAngle(bot, focus, null) : null;
                const snapped = snapToWallHugPos((crossPos || bot).x, (crossPos || bot).y, bot.radius, 1.8);
                bot._suppressAnchorCache = { pos: snapped, fx: focus.x, fy: focus.y, until: world.gameTime + 2.4 };
            }
            const anchor = bot._suppressAnchorCache.pos;

    desiredLookAngle = aimAng;
    bot.spotPeekPreAimUntil = world.gameTime + 0.50;
    bot.isWallHuggingHold = true;
    const dropSupRes = resolveAnchorADHold(bot, anchor, aimAng, dt, 24, hasDirect);
    destinationPos = dropSupRes.dest;
    wantsToHoldPosition = dropSupRes.hold;
    bot.isADPeeking = dropSupRes.isADPeeking;
    bot.isHoldingCrossfire = dropSupRes.hold || dropSupRes.isADPeeking;

    const wep = bot.getWeapon?.();
    const canGun = wep && wep.category !== "sniper" && wep.category !== "knife" && wep.category !== "grenade" && wep.category !== "c4";
    const dAim = Math.hypot(aimPt.x - bot.x, aimPt.y - bot.y);
    const allyInLine = (world.livingT || []).some(m =>
        m && m !== bot && !m.isDead &&
        Math.hypot(m.x - bot.x, m.y - bot.y) < dAim &&
        Math.abs(normalizeAngle(Math.atan2(m.y - bot.y, m.x - bot.x) - aimAng)) < 0.22
    );
    if (canGun && !allyInLine && (bot.equipTimer || 0) <= 0 &&
        bot.getCurrentClip() > Math.ceil((wep.clip || 30) * 0.35) &&
        (world.gameTime - (bot.lastPrefireTime || -99)) >= 0.50 &&
        Math.abs(normalizeAngle(aimAng - bot.angle)) < 0.18 &&
        (((hasDirect || seamPt) && hasBotMuzzleShotClearance(bot, aimPt.x, aimPt.y)) || canBulletPenetrateTo(bot.x, bot.y, focus.x, focus.y, wep.piercingPower))) {
        bot.isPrefiringProbe = true;
        performAttack(bot, aimPt.x, aimPt.y, false);
        bot.isPrefiringProbe = false;
        bot.lastPrefireTime = world.gameTime;
    }
} else if (role === "DROP_ENGAGE") {
    goalPriority = 88;
    bot.isPatrolling = false;
    bot.isFollowingPlanRoute = false;
    bot.isSilentWalking = false;
    bot.spotPeekPreAimUntil = world.gameTime + 0.50;
    const dropRef = activeCallerDir.dropPos || { x: c4State.dropX, y: c4State.dropY };
    const isReclaimTethered = !activeCallerDir.isElimOverride;

    if (focus) {
        const engApproach = getCTMultiAngleApproachPlan(bot, focus, dt);
        const engMate = (world.livingT || []).filter(m => m && m !== bot && !m.isDead)
            .sort((a, b) => Math.hypot(focus.x - a.x, focus.y - a.y) - Math.hypot(focus.x - b.x, focus.y - b.y))[0] || null;
        const engCross = !engApproach ? findCrossfireSupportAngle(bot, focus, engMate) : null;
        const withinReclaimZone = (pt) => !isReclaimTethered || !pt || Math.hypot(pt.x - dropRef.x, pt.y - dropRef.y) <= 520;

        if (engApproach && withinReclaimZone(engApproach.dest)) {
            destinationPos = engApproach.dest;
            desiredLookAngle = engApproach.lookAngle;
            wantsToHoldPosition = engApproach.hold;
            bot.isHoldingCrossfire = engApproach.hold;
        } else if (engCross && withinReclaimZone(engCross)) {
            destinationPos = { x: engCross.x, y: engCross.y };
            desiredLookAngle = engCross.lookAngle;
        } else {
            const supportPt = findMultiAngleSupportPosition(bot, focus.x, focus.y, engMate || bot, (bot.id % 2 === 0 ? 1 : -1));
            destinationPos = withinReclaimZone(supportPt)
                ? supportPt
                : snapToWalkablePos(dropRef.x + (focus.x - dropRef.x) * 0.45, dropRef.y + (focus.y - dropRef.y) * 0.45, bot.radius + 4);
            desiredLookAngle = Math.atan2(focus.y - bot.y, focus.x - bot.x);
        }
    } else {
        const searchPt = getSquadMacroSearchTarget(bot) || MAP.siteA.safeSpot;
        destinationPos = snapToWalkablePos(searchPt.x, searchPt.y, bot.radius + 4);
        desiredLookAngle = getForwardCornerPreAimAngle(bot, destinationPos.x, destinationPos.y) ??
            Math.atan2(destinationPos.y - bot.y, destinationPos.x - bot.x);
    }
} else if (role === "DROP_HARASS" && focus) {
    goalPriority = 86;
    bot.isPatrolling = false;
    bot.isFollowingPlanRoute = false;
    bot.spotPeekPreAimUntil = world.gameTime + 0.50;
    const harassValid = bot._baitKiteCache &&
        world.gameTime < bot._baitKiteCache.until &&
        Math.hypot(bot._baitKiteCache.fx - focus.x, bot._baitKiteCache.fy - focus.y) <= 145 &&
        !world.firePatches.some(f => f.life > 0.5 && Math.hypot(f.x - bot._baitKiteCache.pos.x, f.y - bot._baitKiteCache.pos.y) < f.radius + 45);
    if (!harassValid) {
        const rawH = findKiteBackCoverSpot(bot, focus, activeCallerDir.targetSite || mySite) ||
            snapToWallHugPos(findTacticalCover(bot, focus.x, focus.y).x, findTacticalCover(bot, focus.x, focus.y).y, bot.radius, 1.8);
        bot._baitKiteCache = { pos: rawH, fx: focus.x, fy: focus.y, until: world.gameTime + 2.4 };
    }
    const harassSpot = bot._baitKiteCache.pos;
    const harassAng = Math.atan2(focus.y - bot.y, focus.x - bot.x);
    desiredLookAngle = harassAng;
    bot.isWallHuggingHold = true;
    const harassRes = resolveAnchorADHold(bot, harassSpot, harassAng, dt, 24, false, focus);
    destinationPos = harassRes.dest;
    wantsToHoldPosition = harassRes.hold;
    bot.isADPeeking = harassRes.isADPeeking;
    bot.isHoldingCrossfire = harassRes.hold || harassRes.isADPeeking;
    const wep = bot.getWeapon?.();
    const canBaitFire = wep && wep.category !== "sniper" && wep.category !== "knife" && wep.category !== "grenade" && wep.category !== "c4";
    if (canBaitFire && (bot.equipTimer || 0) <= 0 && bot.getCurrentClip() > 10 &&
        (world.gameTime - (bot.lastPrefireTime || -99)) >= 1.1 &&
        Math.abs(normalizeAngle(harassAng - bot.angle)) < 0.22 &&
        getMapLineOfSight(bot.x, bot.y, focus.x, focus.y)) {
        bot.isPrefiringProbe = true;
        performAttack(bot, focus.x, focus.y, false);
        bot.isPrefiringProbe = false;
        bot.lastPrefireTime = world.gameTime;
    }
} else if (role === "DROP_FORWARD_HOLD" || role === "DROP_PIVOT_STAGE") {
    // Hold forward space toward the target site within regroup distance of the dropped bomb instead of piling backward onto the retriever
    const dropPt = snapToWalkablePos(c4State.dropX, c4State.dropY, TORSO_RADIUS + 4);
    const fSite = activeCallerDir.targetSite === "B" ? "B" : "A";
    const siteAnchor = fSite === "B" ? MAP.siteB.safeSpot : MAP.siteA.safeSpot;
    goalPriority = 82;
    bot.isPatrolling = false;
    bot.isFollowingPlanRoute = false;

    const fwdValid = bot.tC4EscortSpot &&
        bot.tC4EscortSpot.isForward &&
        world.gameTime < bot.tC4EscortSpot.until &&
        Math.hypot(bot.tC4EscortSpot.bombX - dropPt.x, bot.tC4EscortSpot.bombY - dropPt.y) < 40;
    if (!fwdValid) {
        const toSiteAng = Math.atan2(siteAnchor.y - dropPt.y, siteAnchor.x - dropPt.x);
        const sideSign = ((activeCallerDir.escortIdx || 0) % 2 === 0) ? 1 : -1;
        const holdDist = Math.min(420, Math.max(220, Math.hypot(bot.x - dropPt.x, bot.y - dropPt.y)));
        const rawFwd = {
            x: dropPt.x + Math.cos(toSiteAng + sideSign * 0.25) * holdDist,
            y: dropPt.y + Math.sin(toSiteAng + sideSign * 0.25) * holdDist
        };
        const snappedFwd = snapToWallHugPos(rawFwd.x, rawFwd.y, bot.radius, 7.0);
        bot.tC4EscortSpot = { pos: snappedFwd, bombX: dropPt.x, bombY: dropPt.y, isForward: true, until: world.gameTime + 2.6 };
    }

    const fwdPt = bot.tC4EscortSpot.pos;
    const fwdWatch = getActiveGazeHoldAngle(bot) ??
        getForwardCornerPreAimAngle(bot, siteAnchor.x, siteAnchor.y) ??
        Math.atan2(siteAnchor.y - bot.y, siteAnchor.x - bot.x);
    desiredLookAngle = fwdWatch;
    bot.isWallHuggingHold = true;
    const fwdRes = resolveAnchorADHold(bot, fwdPt, fwdWatch, dt, 22, false);
    destinationPos = fwdRes.dest;
    wantsToHoldPosition = fwdRes.hold;
    bot.isADPeeking = fwdRes.isADPeeking;
    bot.isHoldingCrossfire = fwdRes.hold || fwdRes.isADPeeking;
} else if (role === "DROP_ESCORT_HOLD") {
    const dropPt = snapToWalkablePos(c4State.dropX, c4State.dropY, TORSO_RADIUS + 4);
    goalPriority = 82;
    bot.isPatrolling = false;
    bot.isFollowingPlanRoute = false;
    const alliesT = (world.livingT || []).filter(m => m && m !== bot && !m.isDead);

    const escortValid = bot.tC4EscortSpot &&
        !bot.tC4EscortSpot.isForward &&
        world.gameTime < bot.tC4EscortSpot.until &&
        Math.hypot(bot.tC4EscortSpot.bombX - dropPt.x, bot.tC4EscortSpot.bombY - dropPt.y) < 35 &&
        Math.hypot(bot.tC4EscortSpot.pos.x - dropPt.x, bot.tC4EscortSpot.pos.y - dropPt.y) >= 95;
    if (!escortValid) {
        const slotAngles = [0, Math.PI * 0.5, -Math.PI * 0.5, Math.PI];
        const baseAng = slotAngles[(activeCallerDir.escortIdx || 0) % slotAngles.length];
        let bestSpot = null;
        let bestScore = -Infinity;

        const cands = [];
        for (const r of [145, 200, 255]) {
            for (let k = 0; k < 8; k++) {
                const ang = baseAng + k * (Math.PI / 4);
                cands.push({ x: dropPt.x + Math.cos(ang) * r, y: dropPt.y + Math.sin(ang) * r, prefBonus: k === 0 ? 45 : 0 });
            }
        }
        for (let i = 0; i < TACTICAL_CORNERS.length; i++) {
            const c = TACTICAL_CORNERS[i];
            const dC = Math.hypot(c.x - dropPt.x, c.y - dropPt.y);
            if (dC >= 115 && dC <= 290) cands.push({ x: c.x, y: c.y, prefBonus: 55 });
        }

        for (let i = 0; i < cands.length; i++) {
            const cand = snapToWallHugPos(cands[i].x, cands[i].y, bot.radius, 7.0);
            if (checkWallCollision(cand.x, cand.y, bot.radius + 4)) continue;
            const dBomb = Math.hypot(cand.x - dropPt.x, cand.y - dropPt.y);
            if (dBomb < 95 || dBomb > 310) continue; // Never stand on top of C4 or block the retriever
            if (world.firePatches.some(f => f.life > 0.5 && Math.hypot(f.x - cand.x, f.y - cand.y) < f.radius + 45)) continue;

            let score = cands[i].prefBonus - Math.hypot(cand.x - bot.x, cand.y - bot.y) * 0.22;
            if (getMapLineOfSight(cand.x, cand.y, dropPt.x, dropPt.y)) score += 90;
            if (hasWallCoverNearby(cand.x, cand.y, 40)) score += 65;

            for (let a = 0; a < alliesT.length; a++) {
                const otherPos = alliesT[a].tC4EscortSpot?.pos || alliesT[a];
                const dOther = Math.hypot(cand.x - otherPos.x, cand.y - otherPos.y);
                if (dOther < 125) score -= 380 + (125 - dOther) * 3.0;
            }
            if (score > bestScore) {
                bestScore = score;
                bestSpot = cand;
            }
        }
        const fallbackPerim = snapToWalkablePos(dropPt.x + Math.cos(baseAng) * 140, dropPt.y + Math.sin(baseAng) * 140, bot.radius + 4);
        bot.tC4EscortSpot = { pos: bestSpot || fallbackPerim, bombX: dropPt.x, bombY: dropPt.y, isForward: false, until: world.gameTime + 2.6 };
    }

    const escortPt = bot.tC4EscortSpot.pos;
    // Watch outward toward the nearest open incoming choke instead of staring down at the bomb
    const outwardChoke = TACTICAL_CORNERS
        .filter(c => {
            const d = Math.hypot(c.x - escortPt.x, c.y - escortPt.y);
            return d >= 100 && d <= 480 && getMapLineOfSight(escortPt.x, escortPt.y, c.x, c.y);
        })
        .sort((a, b) => (b.x - a.x) + (Math.hypot(a.x - escortPt.x, a.y - escortPt.y) - Math.hypot(b.x - escortPt.x, b.y - escortPt.y)) * 0.4)[0];
    const outwardAng = outwardChoke
        ? Math.atan2(outwardChoke.y - escortPt.y, outwardChoke.x - escortPt.x)
        : Math.atan2(escortPt.y - dropPt.y, escortPt.x - dropPt.x);
    const lookChoke = getActiveGazeHoldAngle(bot) ?? outwardAng;
    desiredLookAngle = lookChoke;
    bot.isWallHuggingHold = true;
    const escortRes = resolveAnchorADHold(bot, escortPt, lookChoke, dt, 22, false);
    destinationPos = escortRes.dest;
    wantsToHoldPosition = escortRes.hold;
    bot.isADPeeking = escortRes.isADPeeking;
    bot.isHoldingCrossfire = escortRes.hold || escortRes.isADPeeking;

// --- H. T POST-PLANT CALLER EXECUTORS (PLAY_TIME / ENGAGE / UTIL_SUPPRESS / FIRE_SUPPRESS / HARASS / PIVOT) ---
} else if (role === "POST_PLAY_TIME") {
    const siteKey = activeCallerDir.targetSite === "B" ? "B" : "A";
    goalPriority = 92;
    bot.isPatrolling = false;
    bot.isFollowingPlanRoute = false;
    bot.isSilentWalking = true;
    bot.isWallHuggingHold = true;
    const zoneHold = updateAreaControlZone(bot, siteKey, dt, T_POST_PLANT_ZONES);
    const hideAnchor = zoneHold?.dest || snapToWallHugPos(findTacticalCover(bot, (focus || { x: c4State.plantX, y: c4State.plantY }).x, (focus || { x: c4State.plantX, y: c4State.plantY }).y).x, findTacticalCover(bot, (focus || { x: c4State.plantX, y: c4State.plantY }).x, (focus || { x: c4State.plantX, y: c4State.plantY }).y).y, bot.radius, 1.8);
    // Force tucked pocket anchor during PLAY_TIME instead of info-peeking out into CTs
    const pocketCover = bot.areaControlState?.pocket
        ? { x: bot.areaControlState.pocket.x, y: bot.areaControlState.pocket.y }
        : hideAnchor;
    desiredLookAngle = getActiveGazeHoldAngle(bot) ??
        zoneHold?.lookAngle ??
        Math.atan2((focus?.y ?? c4State.plantY) - bot.y, (focus?.x ?? c4State.plantX) - bot.x);
    const playTimeRes = resolveAnchorADHold(bot, pocketCover, desiredLookAngle, dt, 22, false, focus || { x: c4State.plantX, y: c4State.plantY });
    destinationPos = playTimeRes.dest;
    wantsToHoldPosition = playTimeRes.hold;
    bot.isADPeeking = playTimeRes.isADPeeking;
    bot.isHoldingCrossfire = playTimeRes.hold || playTimeRes.isADPeeking;
} else if (role === "POST_ENGAGE" && focus) {
    goalPriority = 90;
    bot.isPatrolling = false;
    bot.isFollowingPlanRoute = false;
    bot.isSilentWalking = false;
    bot.isPostPlantSupportSwing = true;
    bot.spotPeekPreAimUntil = world.gameTime + 0.50;

    const supportPeek = getImmediateSiteSupportPeek(bot, focus, 260);
    const engCross = !supportPeek ? findCrossfireSupportAngle(bot, focus, null) : null;
    const validCross = engCross && Math.hypot(engCross.x - c4State.plantX, engCross.y - c4State.plantY) <= 700;
    if (supportPeek) {
        desiredLookAngle = supportPeek.lookAngle;
        bot.isHoldingCrossfire = true;
        if (supportPeek.hold && bot.getEquippedKey() !== "AWP") {
            destinationPos = getDefenseADStrafeDest(bot, supportPeek.dest, supportPeek.lookAngle, dt, 16, true);
            bot.isADPeeking = true;
        } else {
            destinationPos = supportPeek.dest;
            wantsToHoldPosition = supportPeek.hold;
        }
    } else if (validCross) {
        destinationPos = { x: engCross.x, y: engCross.y };
        desiredLookAngle = engCross.lookAngle;
    } else {
        destinationPos = findMultiAngleSupportPosition(bot, focus.x, focus.y, bot, (bot.id % 2 === 0 ? 1 : -1));
        desiredLookAngle = Math.atan2(focus.y - bot.y, focus.x - bot.x);
    }
} else if (role === "POST_UTIL_SUPPRESS" && focus) {
    let threwPostUtil = false;
    if (bot.getEquippedKey() !== "AWP" && !bot.pendingUtilityThrow && !bot.postThrowHoldState) {
        threwPostUtil = tryAreaEffectUtilityOnSpot(bot, focus, false);
    }
    bot._tPostUtilCooldown = world.gameTime + (threwPostUtil ? 3.5 : 0.75);
    if (threwPostUtil) {
        brakeBot(bot, dt);
        updateBotHeadOrientation(bot, Math.atan2(focus.y - bot.y, focus.x - bot.x), false, true, dt);
        return;
    }
    const siteKey = activeCallerDir.targetSite === "B" ? "B" : "A";
    const zonePlan = updateAreaControlZone(bot, siteKey, dt, T_POST_PLANT_ZONES);
    if (zonePlan) {
        goalPriority = 86;
        destinationPos = zonePlan.dest;
        desiredLookAngle = zonePlan.lookAngle ?? Math.atan2(focus.y - bot.y, focus.x - bot.x);
        wantsToHoldPosition = zonePlan.hold;
        bot.isADPeeking = Boolean(zonePlan.isADPeeking);
        bot.isHoldingCrossfire = zonePlan.hold || bot.isADPeeking;
    }
} else if (role === "POST_FIRE_SUPPRESS" && focus) {
    const siteKey = activeCallerDir.targetSite === "B" ? "B" : "A";
    goalPriority = 88;
    bot.isPatrolling = false;
    bot.isFollowingPlanRoute = false;
    const zonePlan = updateAreaControlZone(bot, siteKey, dt, T_POST_PLANT_ZONES);
    const hasDirect = getMapLineOfSight(bot.x, bot.y, focus.x, focus.y);
    const seamPt = !hasDirect ? getCornerPeekPrefireTarget(bot, focus.x, focus.y, 0, 0) : null;
    const aimPt = hasDirect ? focus : (seamPt || focus);
    const aimAng = Math.atan2(aimPt.y - bot.y, aimPt.x - bot.x);

    if (zonePlan) {
        destinationPos = zonePlan.dest;
        desiredLookAngle = aimAng;
        wantsToHoldPosition = zonePlan.hold;
        bot.isADPeeking = Boolean(zonePlan.isADPeeking);
        bot.isHoldingCrossfire = zonePlan.hold || bot.isADPeeking;
    } else {
        destinationPos = snapToWallHugPos(bot.x, bot.y, bot.radius, 1.8);
        desiredLookAngle = aimAng;
        wantsToHoldPosition = true;
    }
    bot.spotPeekPreAimUntil = world.gameTime + 0.50;

    const wep = bot.getWeapon?.();
    const canSup = wep && wep.category !== "sniper" && wep.category !== "knife" && wep.category !== "grenade" && wep.category !== "c4";
    const dAim = Math.hypot(aimPt.x - bot.x, aimPt.y - bot.y);
    const allyInLine = (world.livingT || []).some(m =>
        m && m !== bot && !m.isDead &&
        Math.hypot(m.x - bot.x, m.y - bot.y) < dAim &&
        Math.abs(normalizeAngle(Math.atan2(m.y - bot.y, m.x - bot.x) - aimAng)) < 0.22
    );
    if (canSup && !allyInLine && (bot.equipTimer || 0) <= 0 &&
        bot.getCurrentClip() > Math.ceil((wep.clip || 30) * 0.35) &&
        (world.gameTime - (bot.lastPrefireTime || -99)) >= 0.55 &&
        Math.abs(normalizeAngle(aimAng - bot.angle)) < 0.18 &&
        (hasDirect || seamPt) && hasBotMuzzleShotClearance(bot, aimPt.x, aimPt.y)) {
        bot.isPrefiringProbe = true;
        performAttack(bot, aimPt.x, aimPt.y, false);
        bot.isPrefiringProbe = false;
        bot.lastPrefireTime = world.gameTime;
    }
} else if (role === "POST_PIVOT" || role === "POST_HARASS") {
    const siteKey = activeCallerDir.targetSite === "B" ? "B" : "A";
    goalPriority = 86;
    bot.isPatrolling = false;
    bot.isFollowingPlanRoute = false;

    if (role === "POST_PIVOT" && bot._lastPostPivotAt !== activeCallerDir.startedAt) {
        bot._lastPostPivotAt = activeCallerDir.startedAt;
        if (bot.areaControlState) bot.areaControlState.rotateAt = 0;
    }

    const harassLine = (role === "POST_HARASS" && focus)
        ? updateDefensiveLineResponse(bot, focus, siteKey, dt)
        : null;
    if (harassLine && Math.hypot(harassLine.dest.x - c4State.plantX, harassLine.dest.y - c4State.plantY) <= 680) {
        destinationPos = harassLine.dest;
        desiredLookAngle = harassLine.lookAngle;
        wantsToHoldPosition = harassLine.hold;
        bot.isADPeeking = Boolean(harassLine.isADPeeking);
        bot.isKitingRetreat = Boolean(harassLine.isRetreating);
        bot.isHoldingCrossfire = harassLine.hold || bot.isADPeeking;
        bot.isWallHuggingHold = harassLine.mode === "KITE_BAIT" && !bot.isKitingRetreat;
    } else {
        const postPlan = updateAreaControlZone(bot, siteKey, dt, T_POST_PLANT_ZONES);
        if (postPlan) {
            destinationPos = postPlan.dest;
            desiredLookAngle = postPlan.lookAngle ?? (focus ? Math.atan2(focus.y - bot.y, focus.x - bot.x) : null);
            if (desiredLookAngle !== null && !focus) {
                desiredLookAngle = getPostPlantLostAngleGlance(bot, desiredLookAngle, dt);
            }
            wantsToHoldPosition = postPlan.hold;
            bot.isADPeeking = Boolean(postPlan.isADPeeking);
            bot.isHoldingCrossfire = postPlan.hold || bot.isADPeeking;
            if (bot.getEquippedKey() === "AWP" && postPlan.hold && hasAWPScopeLineClearance(bot, desiredLookAngle)) {
                bot.isScoped = true;
                bot.scopeLevel = 1;
            }
        }
    }
} else if (role === "PLANT_PUSH") {
    const siteKey = activeCallerDir.targetSite === "B" ? "B" : "A";
    const safestSpot = findSafestPlantSpot(bot, siteKey);
    bot.assignedSite = siteKey;
    goalPriority = 92;
    bot.isPatrolling = false;
    bot.isFollowingPlanRoute = false;
    bot.isSilentWalking = false;
    destinationPos = { x: safestSpot.x, y: safestSpot.y };
    desiredLookAngle = getActiveGazeHoldAngle(bot) ??
        getForwardCornerPreAimAngle(bot, safestSpot.x, safestSpot.y) ??
        Math.atan2(safestSpot.y - bot.y, safestSpot.x - bot.x);
} else if (role === "SUPPORT_UTIL" && focus && bot.getEquippedKey() !== "AWP" &&
    (bot.hasSmoke || bot.hasFlash || bot.hasMolotov || bot.hasHE)) {
    const dMark = Math.hypot(focus.x - bot.x, focus.y - bot.y);
    if (dMark >= 165 && dMark <= 780 && tryAreaEffectUtilityOnSpot(bot, focus, false)) {
        brakeBot(bot, dt);
        return;
    }
}
}

    // 6A. Planted C4 Retake / Post-Plant Defense (runs cleanly when Caller did not assign a move/action above)
    if (!destinationPos && c4State.isPlanted) {
        goalPriority = 100;
        bot.isFollowingPlanRoute = false;

        if (bot.team === "CT") {
            const lane = bot.retakeAssignment;
            const retakeSiteRect = c4State.plantSite === "B" ? MAP.siteB : MAP.siteA;
            const isOutsideRetakeSite = retakeSiteRect && !isInsideExpandedSite(bot.x, bot.y, retakeSiteRect);
            const laneViaList = Array.isArray(lane?.viaPoints) && lane.viaPoints.length > 0
                ? lane.viaPoints
                : (lane?.viaPos ? [lane.viaPos] : []);
            if (laneViaList.length > 0 && !bot.retakeViaReached) {
                let vIdx = bot.retakeViaIndex || 0;
                while (vIdx < laneViaList.length && Math.hypot(laneViaList[vIdx].x - bot.x, laneViaList[vIdx].y - bot.y) <= 95) {
                    vIdx++;
                }
                bot.retakeViaIndex = vIdx;
                if (vIdx >= laneViaList.length) {
                    bot.retakeViaReached = true;
                }
            }
            const activeViaPt = (!bot.retakeViaReached && laneViaList.length > 0)
                ? laneViaList[Math.min(bot.retakeViaIndex || 0, laneViaList.length - 1)]
                : null;
            const alreadyPastMidDoors = Boolean(lane?.isDeepFlank && ((bot.retakeViaIndex || 0) >= 1 || bot.x < 1550));
            const deepFlankForbidden = Boolean(
                lane?.isDeepFlank && (
                    allTerroristsDead ||
                    world.livingCT.length <= 1 ||
                    bot === c4State.designatedDefuser ||
                    (!alreadyPastMidDoors && c4State.timer <= (defuseDuration + 5.0))
                )
            );
            const approachingEntryPortal = Boolean(
                !deepFlankForbidden &&
                isOutsideRetakeSite &&
                lane?.entryPos &&
                Math.hypot(lane.entryPos.x - bot.x, lane.entryPos.y - bot.y) > 36
            );

            const knownPostPlantAWP = getKnownPostPlantEnemyAWP();
            const minRetakeClock = ctPincerState.minRequiredClock || 14.0;
            const ctRetakeTempo = getActiveCTCall()?.retakeTempo || 'SYNC_PINCER';
            const isMainLaneBaitSwing = ctRetakeTempo === 'BAIT_THEN_FLANK' &&
                !lane?.isFlankRoute &&
                ctPincerState.phase === "UTIL_FLUSH";

            const canStageRetake = !allTerroristsDead &&
                !ctPincerState.breachInitiated &&
                !isMainLaneBaitSwing &&
                !knownPostPlantAWP &&
                lane?.stagePos &&
                c4State.timer > minRetakeClock &&
                world.livingCT.length >= 2 &&
                ctTactic !== "SAVE_GEAR" &&
                ctTactic !== "STICK_DEFUSE";

            if (canStageRetake) {
                const needsStageVia = Boolean(!deepFlankForbidden && activeViaPt);
                bot.isPatrolling = false;
                bot.isCrouching = false;

                if (needsStageVia) {
                    destinationPos = snapToWalkablePos(activeViaPt.x, activeViaPt.y, bot.radius + 4);
                    desiredLookAngle = getForwardCornerPreAimAngle(bot, destinationPos.x, destinationPos.y) ??
                        Math.atan2(destinationPos.y - bot.y, destinationPos.x - bot.x);
                } else {
                    const retakeSiteKey = c4State.plantSite === "B" ? "B" : "A";
                    const stagePlan = resolveRetakeOffSightStage(bot, lane, retakeSiteKey, ctPincerState.phase === "UTIL_FLUSH", dt);
                    destinationPos = stagePlan.dest;
                    desiredLookAngle = stagePlan.lookAngle;
                    wantsToHoldPosition = stagePlan.hold;
                    bot.isSilentWalking = stagePlan.silentWalk;
                    bot.isWallHuggingHold = false;
                    bot.isHoldingCrossfire = Boolean(stagePlan.hold || stagePlan.isStrafing);
                    bot.isADPeeking = Boolean(stagePlan.isStrafing);
                }
            }

            if (destinationPos) {
                // Holding or advancing to synchronized retake staging point
            } else if (ctTactic === "SAVE_GEAR") {
                bot.isPatrolling = false;
                bot.isCrouching = false;
                // Save toward the opposite CT-side site instead of projecting straight west into T Spawn / Upper Tunnel
                const ctSaveSpot = c4State.plantSite === "A"
                    ? { x: 2365, y: 1575 }
                    : { x: 2225, y: 420 };
                destinationPos = snapToWalkablePos(ctSaveSpot.x, ctSaveSpot.y, bot.radius + 4);
                desiredLookAngle = getActiveGazeHoldAngle(bot) ?? Math.atan2(c4State.plantY - bot.y, c4State.plantX - bot.x);
            } else if (ctTactic === "FIGHT_FIRST") {
                bot.isPatrolling = false;
                const activeIntel = Object.values(world.sharedEnemyIntelCT || {}).find(
                    i => i && i.enemy && !i.enemy.isDead && !i.isSpotCleared && (world.gameTime - i.time < 3.5)
                );
                const clearTarget = (bot.lastHeardSound && (world.gameTime - bot.lastHeardSound.time < 2.6))
                    ? { x: bot.lastHeardSound.x, y: bot.lastHeardSound.y }
                    : (activeIntel
                        ? { x: activeIntel.x, y: activeIntel.y }
                        : (lane ? lane.entryPos : { x: c4State.plantX, y: c4State.plantY }));

                // Coordinate multi-angle entry or hold cover briefly for a closing CT teammate instead of dry-peeking 1 by 1
                const fightApproach = getCTMultiAngleApproachPlan(bot, clearTarget, dt);
                const partnerClosing = world.livingCT.some(m =>
                    m && m !== bot && !m.isDead &&
                    Math.hypot(m.x - bot.x, m.y - bot.y) > 130 &&
                    Math.hypot(m.x - bot.x, m.y - bot.y) <= 380
                );
                if (fightApproach) {
                    destinationPos = fightApproach.dest;
                    desiredLookAngle = fightApproach.lookAngle;
                    wantsToHoldPosition = fightApproach.hold;
                    bot.isHoldingCrossfire = fightApproach.hold;
                } else if (partnerClosing && c4State.timer > (defuseDuration + 4.5) &&
                    !getMapLineOfSight(bot.x, bot.y, clearTarget.x, clearTarget.y) &&
                    (bot.ctFightSyncTimer || 0) < 1.1) {
                    bot.ctFightSyncTimer = (bot.ctFightSyncTimer || 0) + dt;
                    const syncCover = snapToWallHugPos(
                        findTacticalCover(bot, clearTarget.x, clearTarget.y).x,
                        findTacticalCover(bot, clearTarget.x, clearTarget.y).y,
                        bot.radius,
                        1.8
                    );
                    destinationPos = syncCover;
                    desiredLookAngle = Math.atan2(clearTarget.y - bot.y, clearTarget.x - bot.x);
                    wantsToHoldPosition = Math.hypot(syncCover.x - bot.x, syncCover.y - bot.y) <= 20;
                    bot.isHoldingCrossfire = wantsToHoldPosition;
                } else {
                    bot.ctFightSyncTimer = 0;
                    destinationPos = clearTarget;
                    desiredLookAngle = Math.atan2(clearTarget.y - bot.y, clearTarget.x - bot.x);
                }
            } else if (ctTactic === "HUNT_AWP" && knownPostPlantAWP) {
                bot.isPatrolling = false;
                bot.isDefusing = false;
                bot.isCrouching = false;
                if (bot.getEquippedKey() !== "AWP") {
                    tryCounterAWPUtility(bot, knownPostPlantAWP, true);
                }

                const aliveCTs = world.livingCT
                    .filter(c => c && !c.isDead)
                    .sort((a, b) => Math.hypot(knownPostPlantAWP.x - a.x, knownPostPlantAWP.y - a.y) - Math.hypot(knownPostPlantAWP.x - b.x, knownPostPlantAWP.y - b.y));
                const pinchRank = Math.max(0, aliveCTs.indexOf(bot));
                const pinchSide = (pinchRank % 2 === 1) ? 1 : -1;
                const offAxisPlan = pinchRank === 0
                    ? findCrossfireSupportAngle(bot, { x: knownPostPlantAWP.x, y: knownPostPlantAWP.y }, null)
                    : null;
                const pinchDest = offAxisPlan
                    ? { x: offAxisPlan.x, y: offAxisPlan.y }
                    : findMultiAngleSupportPosition(bot, knownPostPlantAWP.x, knownPostPlantAWP.y, aliveCTs[0] || bot, pinchSide);

                const apex = getCornerPeekPrefireTarget(bot, knownPostPlantAWP.x, knownPostPlantAWP.y, 0, 0);
                destinationPos = pinchDest || { x: knownPostPlantAWP.x, y: knownPostPlantAWP.y };
                desiredLookAngle = apex
                    ? Math.atan2(apex.y - bot.y, apex.x - bot.x)
                    : Math.atan2(knownPostPlantAWP.y - bot.y, knownPostPlantAWP.x - bot.x);
            } else if (ctTactic === "CLEAR_SITE") {
                bot.isPatrolling = false;
                const pocket = getNextUnclearedSitePocket(c4State.plantSite || "A");
                if (pocket) {
                    destinationPos = snapToWalkablePos(pocket.x, pocket.y, bot.radius);
                    desiredLookAngle = Math.atan2(pocket.y - bot.y, pocket.x - bot.x);
                } else {
                    destinationPos = { x: c4State.plantX, y: c4State.plantY };
                    desiredLookAngle = getOutwardDefuseWatchAngle(bot);
                }
            } else if (ctTactic === "SMOKE_BOMB") {
                bot.isPatrolling = false;
                if (distToPlantedC4 <= 680 && !isUtilityTargetClaimed("CT", c4State.plantX, c4State.plantY, "SMOKE", 180)) {
                    const throwPlan = solveBotUtilityThrow(bot, "SMOKE", c4State.plantX, c4State.plantY, 85);
                    if (throwPlan) {
                        claimUtilityTarget("CT", c4State.plantX, c4State.plantY, "SMOKE", 4.5);
                        executeBotGrenadeThrow(bot, 5, throwPlan.aimX, throwPlan.aimY, throwPlan.isExtended, throwPlan.landingSpot);
                    }
                }
                destinationPos = { x: c4State.plantX, y: c4State.plantY };
                desiredLookAngle = getOutwardDefuseWatchAngle(bot);
            } else if (ctTactic === "FAKE_DEFUSE") {
                bot.isPatrolling = false;
                const canReachBombFake = distToPlantedC4 <= C4_DEFUSE_RANGE &&
                    getMapLineOfSight(bot.x, bot.y, c4State.plantX, c4State.plantY);
                if (!canReachBombFake) {
                    destinationPos = { x: c4State.plantX, y: c4State.plantY };
                    desiredLookAngle = getOutwardDefuseWatchAngle(bot);
                } else {
                    brakeBot(bot, dt);
                    bot.isCrouching = true;
                    if (!bot.fakeDefuseStartTime) {
                        bot.fakeDefuseStartTime = world.gameTime;
                        audio.playDefuseClick(c4State.plantX, c4State.plantY);
                    }
                    bot.isDefusing = true;
                    c4State.designatedDefuser = bot;
                    c4State.isBeingDefused = true;
                    c4State.lastDefuseSoundTime = world.gameTime;

                    const watchAng = getOutwardDefuseWatchAngle(bot);
                    bot.angle = rotateTowardsDamped(bot.angle, watchAng, 13.5, dt);

                    if (world.gameTime - bot.fakeDefuseStartTime >= 0.45) {
                        bot.isDefusing = false;
                        c4State.isBeingDefused = false;
                        c4State.defuseProgress = 0;
                        bot.fakeDefusesRemaining = Math.max(0, (bot.fakeDefusesRemaining || 1) - 1);
                        bot.startedFakeSequence = bot.fakeDefusesRemaining > 0;
                        bot.fakeDefuseStartTime = 0;
                        bot.fakeDefuseBaitUntil = world.gameTime + (1.3 + rnd() * 0.7);
                    }
                    return;
                }
            } else if (ctTactic === "HOLD_FAKE_BAIT") {
                bot.isPatrolling = false;
                bot.isCrouching = false;
                const watchAng = getOutwardDefuseWatchAngle(bot);

                // Compute the bait off-angle once per fake-defuse window so it never flips left/right at 60 Hz
                if (!bot.fakeBaitSpot || bot.fakeBaitSpot.baitUntil !== bot.fakeDefuseBaitUntil) {
                    const perpLeft = watchAng + Math.PI / 2;
                    const perpRight = watchAng - Math.PI / 2;
                    let chosenBait = { x: c4State.plantX, y: c4State.plantY };
                    for (const sideAng of [perpLeft, perpRight]) {
                        const cand = snapToWallHugPos(
                            c4State.plantX + Math.cos(sideAng) * 84,
                            c4State.plantY + Math.sin(sideAng) * 84,
                            bot.radius,
                            1.8
                        );
                        if (!checkWallCollision(cand.x, cand.y, bot.radius + 3) &&
                            Math.hypot(cand.x - c4State.plantX, cand.y - c4State.plantY) <= 155 &&
                            getMapLineOfSight(cand.x, cand.y, c4State.plantX, c4State.plantY)) {
                            chosenBait = cand;
                            break;
                        }
                    }
                    bot.fakeBaitSpot = { x: chosenBait.x, y: chosenBait.y, baitUntil: bot.fakeDefuseBaitUntil };
                }
                const baitOffAngle = { x: bot.fakeBaitSpot.x, y: bot.fakeBaitSpot.y };

                desiredLookAngle = watchAng;
                const fakeBaitRes = resolveAnchorADHold(bot, baitOffAngle, watchAng, dt, 24, false);
                destinationPos = fakeBaitRes.dest;
                wantsToHoldPosition = fakeBaitRes.hold;
                bot.isADPeeking = fakeBaitRes.isADPeeking;
                bot.isHoldingCrossfire = fakeBaitRes.hold || fakeBaitRes.isADPeeking;
            } else if (ctTactic === "DEFUSE_BOMB") {
                bot.isPatrolling = false;
                const canReachBombDefuse = distToPlantedC4 <= C4_DEFUSE_RANGE &&
                    getMapLineOfSight(bot.x, bot.y, c4State.plantX, c4State.plantY);
                if (!canReachBombDefuse) {
                    bot.isDefusing = false;
                    bot.isSilentWalking = false;
                    bot.isCrouching = false;
                    const isSoloCT = world.livingCT.length === 1;
                    const urgentDefuseClock = c4State.timer <= ((bot.hasDefuseKit ? 5.0 : 10.0) + 6.5);
                    const useDirectSprint = allTerroristsDead || isSoloCT || urgentDefuseClock || deepFlankForbidden || !approachingEntryPortal;
                    destinationPos = useDirectSprint
                        ? { x: c4State.plantX, y: c4State.plantY }
                        : { x: lane.entryPos.x, y: lane.entryPos.y };
                    desiredLookAngle = getActiveGazeHoldAngle(bot) ??
                        (lane?.watchPos ? Math.atan2(lane.watchPos.y - bot.y, lane.watchPos.x - bot.x) : getOutwardDefuseWatchAngle(bot));
                } else {
                    brakeBot(bot, dt);
                    bot.isCrouching = true;
                    if (!bot.isDefusing) audio.playDefuseClick(c4State.plantX, c4State.plantY);
                    bot.isDefusing = true;
                    c4State.designatedDefuser = bot;
                    c4State.isBeingDefused = true;
                    c4State.lastDefuseSoundTime = world.gameTime;

                    const watchOutwardAngle = getOutwardDefuseWatchAngle(bot);
                    bot.angle = rotateTowardsDamped(bot.angle, watchOutwardAngle, 13.5, dt);

                    const defuseTime = bot.hasDefuseKit ? 5.0 : 10.0;
                    c4State.defuseProgress += dt / defuseTime;
                    if (c4State.defuseProgress >= 1.0) triggerC4Defused();
                    return;
                }
            } else {
                // COVER_CHOKE: Support immediately on any teammate's visual, distress, or audio intel across parallel angles
                bot.isDefusing = false;
                bot.isCrouching = false;

                const activeSiteIntel = Object.values(world.sharedEnemyIntelCT || {})
                    .filter(i => i && i.enemy && !i.enemy.isDead && !i.isSpotCleared && (world.gameTime - i.time < 4.5))
                    .sort((a, b) => Math.hypot(a.x - bot.x, a.y - bot.y) - Math.hypot(b.x - bot.x, b.y - bot.y))[0];

                const activeCTDistress = world.squadHelpSignals
                    .filter(s => s.team === "CT" && (world.gameTime - s.time < 4.0) && (!s.targetEnemy || !s.targetEnemy.isDead))
                    .sort((a, b) => Math.hypot(a.enemyPos.x - bot.x, a.enemyPos.y - bot.y) - Math.hypot(b.enemyPos.x - bot.x, b.enemyPos.y - bot.y))[0];

                let squadAudioCue = null;
                let squadAudioListener = bot;
                const aliveCTsForAudio = world.livingCT.filter(c => c && !c.isDead);
                for (let i = 0; i < aliveCTsForAudio.length; i++) {
                    const mate = aliveCTsForAudio[i];
                    const s = mate.lastHeardSound;
                    if (!s || (world.gameTime - s.time >= 3.0)) continue;
                    if (s.shooter && s.shooter.isDead) continue;
                    if (Math.hypot(s.x - c4State.plantX, s.y - c4State.plantY) > 950) continue;
                    const dToMe = Math.hypot(s.x - bot.x, s.y - bot.y);
                    if (!squadAudioCue || dToMe < Math.hypot(squadAudioCue.x - bot.x, squadAudioCue.y - bot.y)) {
                        squadAudioCue = s;
                        squadAudioListener = mate;
                    }
                }

                let liveRetakeThreat = null;
                let liveSupportMate = bot;
                if (activeSiteIntel) {
                    liveRetakeThreat = {
                        x: activeSiteIntel.x !== undefined ? activeSiteIntel.x : activeSiteIntel.enemy.x,
                        y: activeSiteIntel.y !== undefined ? activeSiteIntel.y : activeSiteIntel.enemy.y
                    };
                    if (activeSiteIntel.spotter && !activeSiteIntel.spotter.isDead) liveSupportMate = activeSiteIntel.spotter;
                } else if (activeCTDistress) {
                    liveRetakeThreat = activeCTDistress.approxPos || activeCTDistress.enemyPos;
                    if (activeCTDistress.victim && !activeCTDistress.victim.isDead) liveSupportMate = activeCTDistress.victim;
                } else if (squadAudioCue) {
                    liveRetakeThreat = { x: squadAudioCue.x, y: squadAudioCue.y };
                    liveSupportMate = squadAudioListener;
                }

                const threatCloseToMyLane = liveRetakeThreat &&
                    Math.hypot(liveRetakeThreat.x - bot.x, liveRetakeThreat.y - bot.y) <= 680;

                    const ctAWPPreventActive = Boolean(
                        world.awpClusterLocks?.CT?.round === matchState.roundNumber &&
                        world.gameTime < world.awpClusterLocks.CT.expiresAt &&
                        world.awpClusterLocks.CT.mode === "AWP_PREVENT"
                    );
                    const defuserTimeNeeded = (c4State.designatedDefuser && c4State.designatedDefuser.hasDefuseKit) ? 5.0 : 10.0;
                    const huntAWPActive = Boolean(knownPostPlantAWP && !ctAWPPreventActive && c4State.timer > (defuserTimeNeeded + 4.8));

                const threatRightOnFlanker = Boolean(
                    liveRetakeThreat &&
                    Math.hypot(liveRetakeThreat.x - bot.x, liveRetakeThreat.y - bot.y) <= 420
                );
                const needsViaCheckpoint = Boolean(
                    !deepFlankForbidden &&
                    !threatRightOnFlanker &&
                    activeViaPt &&
                    isOutsideRetakeSite &&
                    (alreadyPastMidDoors || c4State.timer > (defuseDuration + 5.0))
                );

                if (huntAWPActive) {
                    bot.isPatrolling = false;
                    if (bot.getEquippedKey() !== "AWP") {
                        tryCounterAWPUtility(bot, knownPostPlantAWP, true);
                    }
                    const aliveCTs = world.livingCT
                        .filter(c => c && !c.isDead)
                        .sort((a, b) => Math.hypot(knownPostPlantAWP.x - a.x, knownPostPlantAWP.y - a.y) - Math.hypot(knownPostPlantAWP.x - b.x, knownPostPlantAWP.y - b.y));
                    const pinchRank = Math.max(0, aliveCTs.indexOf(bot));
                    const pinchSide = (pinchRank % 2 === 1) ? 1 : -1;
                    const pinchDest = findMultiAngleSupportPosition(
                        bot,
                        knownPostPlantAWP.x,
                        knownPostPlantAWP.y,
                        c4State.designatedDefuser || aliveCTs[0] || bot,
                        pinchSide
                    );
                    const apex = getCornerPeekPrefireTarget(bot, knownPostPlantAWP.x, knownPostPlantAWP.y, 0, 0);
                    destinationPos = pinchDest || { x: knownPostPlantAWP.x, y: knownPostPlantAWP.y };
                    desiredLookAngle = apex
                        ? Math.atan2(apex.y - bot.y, apex.x - bot.x)
                        : Math.atan2(knownPostPlantAWP.y - bot.y, knownPostPlantAWP.x - bot.x);
                } else if (needsViaCheckpoint || approachingEntryPortal) {
                    bot.isPatrolling = false;
                    const portalStep = needsViaCheckpoint ? activeViaPt : lane.entryPos;
                    const watchTarget = lane?.watchPos || { x: c4State.plantX, y: c4State.plantY };
                    const entryFlashWindow = !needsViaCheckpoint
                        ? getFriendlyFlashWindow(bot, watchTarget.x, watchTarget.y)
                        : "NONE";

                    // Hold behind cover just outside the entry portal if a teammate's entry flash is still in flight
                    if (entryFlashWindow === "WAIT_FOR_POP" && lane?.stagePos &&
                        Math.hypot(lane.entryPos.x - bot.x, lane.entryPos.y - bot.y) <= 135) {
                        const holdCover = snapToWalkablePos(lane.stagePos.x, lane.stagePos.y, bot.radius);
                        destinationPos = holdCover;
                        desiredLookAngle = Math.atan2(watchTarget.y - bot.y, watchTarget.x - bot.x);
                        if (Math.hypot(holdCover.x - bot.x, holdCover.y - bot.y) <= 24) {
                            wantsToHoldPosition = true;
                        }
                    } else {
                        destinationPos = { x: portalStep.x, y: portalStep.y };
                        desiredLookAngle = needsViaCheckpoint
                            ? getForwardCornerPreAimAngle(bot, portalStep.x, portalStep.y)
                            : Math.atan2(watchTarget.y - bot.y, watchTarget.x - bot.x);
                    }
                } else if (liveRetakeThreat && (threatCloseToMyLane || !lane?.isDeepFlank)) {
                    bot.isPatrolling = false;
                    const retakeApproach = getCTMultiAngleApproachPlan(bot, liveRetakeThreat, dt);
                    if (retakeApproach) {
                        destinationPos = retakeApproach.dest;
                        desiredLookAngle = retakeApproach.lookAngle;
                        wantsToHoldPosition = retakeApproach.hold;
                        bot.isHoldingCrossfire = retakeApproach.hold;
                    } else {
                        destinationPos = findMultiAngleSupportPosition(bot, liveRetakeThreat.x, liveRetakeThreat.y, liveSupportMate);
                        desiredLookAngle = Math.hypot(liveRetakeThreat.x - bot.x, liveRetakeThreat.y - bot.y) < 620
                            ? Math.atan2(liveRetakeThreat.y - bot.y, liveRetakeThreat.x - bot.x)
                            : null;
                    }
                } else {
                    const postPlantAWP = world.livingCT.length >= 2
                        ? getDeducedAWPTarget("CT", c4State.plantX, c4State.plantY, 1600)
                        : null;
                    if (postPlantAWP) {
                        bot.isPatrolling = false;
                        const pinchSide = (bot.id % 2 === 0) ? 1 : -1;
                        destinationPos = findMultiAngleSupportPosition(
                            bot,
                            postPlantAWP.x,
                            postPlantAWP.y,
                            c4State.designatedDefuser || bot,
                            pinchSide
                        );
                        desiredLookAngle = Math.atan2(postPlantAWP.y - bot.y, postPlantAWP.x - bot.x);
                    }

                    // Assign each CT a distinct uncleared site pocket so they clear all site angles in a crossfire
                    if (!destinationPos) {
                        const siteZoneKey = c4State.plantSite === "B" ? "B" : "A";
                        const rememberedClear = getNextCTRetakeClearTarget(bot, siteZoneKey);
                        const sitePockets = SITE_PATROL_POINTS[siteZoneKey] || [];
                        const unclearedPockets = sitePockets.filter(p =>
                            !isSectorRecentlyCleared("CT", p.x, p.y, 145) &&
                            !world.livingCT.some(c => c && c !== bot && !c.isDead &&
                                c.retakeClearTarget && Math.hypot(c.retakeClearTarget.x - p.x, c.retakeClearTarget.y - p.y) < 110)
                        );

                        const clearPocket = rememberedClear || (unclearedPockets.length > 0
                            ? unclearedPockets.sort((a, b) => Math.hypot(a.x - bot.x, a.y - bot.y) - Math.hypot(b.x - bot.x, b.y - bot.y))[0]
                            : null);

                        if (clearPocket) {
                            bot.retakeClearTarget = clearPocket;
                            bot.isPatrolling = false;
                            destinationPos = snapToWalkablePos(clearPocket.x, clearPocket.y, bot.radius);
                            desiredLookAngle = Math.atan2(clearPocket.y - bot.y, clearPocket.x - bot.x);
                            bot.spotPeekPreAimUntil = world.gameTime + 0.50;
                            if (Math.hypot(destinationPos.x - bot.x, destinationPos.y - bot.y) <= 32 &&
                                getMapLineOfSight(bot.x, bot.y, clearPocket.x, clearPocket.y)) {
                                recordClearedSector("CT", clearPocket.x, clearPocket.y, 7.5);
                                bot.retakeClearTarget = null;
                            }
                        } else {
                            bot.retakeClearTarget = null;
                            bot.isPatrolling = true;
                            destinationPos = getSitePatrolDestination(bot, siteZoneKey);
                            const inwardBombAng = Math.atan2(c4State.plantY - bot.y, c4State.plantX - bot.x);
                            updatePatrolVision(bot, inwardBombAng, dt);
                            desiredLookAngle = bot.angle;
                        }
                    }
                }
            }
        } else if (bot.team === "T") {
            const canSeeBombGeometry = getMapLineOfSight(bot.x, bot.y, c4State.plantX, c4State.plantY);
            const wep = bot.getWeapon();
            const hasShootingWeapon = wep.category !== "knife" && wep.category !== "grenade" && wep.category !== "c4";
            const heardDefuseRecently = hasActiveDefuseInfoForT(bot);
            const isActivelyDefusingNow = c4State.isBeingDefused || (world.gameTime - (c4State.lastDefuseSoundTime || -99) < 0.85);

            const bombAngleFromBot = Math.atan2(c4State.plantY - bot.y, c4State.plantX - bot.x);
            const hasFlankSound = bot.lastHeardSound && (world.gameTime - bot.lastHeardSound.time < 2.2) &&
                Math.hypot(bot.lastHeardSound.x - c4State.plantX, bot.lastHeardSound.y - c4State.plantY) > 170 &&
                (Math.hypot(bot.lastHeardSound.x - bot.x, bot.lastHeardSound.y - bot.y) < 520 ||
                    Math.abs(normalizeAngle(Math.atan2(bot.lastHeardSound.y - bot.y, bot.lastHeardSound.x - bot.x) - bombAngleFromBot)) > 0.65);

            const hasFlankSquadCall = world.squadHelpSignals.some(s =>
                s.team === "T" && s.victim !== bot && (world.gameTime - s.time < 3.0) &&
                Math.hypot(s.enemyPos.x - c4State.plantX, s.enemyPos.y - c4State.plantY) > 170
            );

            const hasCloseFlankCue = (t) => Boolean(
                t.lastHeardSound && (world.gameTime - t.lastHeardSound.time < 1.6) &&
                Math.hypot(t.lastHeardSound.x - c4State.plantX, t.lastHeardSound.y - c4State.plantY) > 170 &&
                Math.hypot(t.lastHeardSound.x - t.x, t.lastHeardSound.y - t.y) < 300
            );
            const rankedTBots = world.livingT
                .filter(t => t && t.isBot && !t.isDead)
                .sort((a, b) => {
                    const scoreA = Math.hypot(c4State.plantX - a.x, c4State.plantY - a.y)
                        - (getMapLineOfSight(a.x, a.y, c4State.plantX, c4State.plantY) ? 450 : 0)
                        - (a.isDefuseContesting ? 260 : 0)
                        - ((a.hasMolotov || a.hasHE) ? 160 : 0)
                        + (hasCloseFlankCue(a) ? 320 : 0);
                    const scoreB = Math.hypot(c4State.plantX - b.x, c4State.plantY - b.y)
                        - (getMapLineOfSight(b.x, b.y, c4State.plantX, c4State.plantY) ? 450 : 0)
                        - (b.isDefuseContesting ? 260 : 0)
                        - ((b.hasMolotov || b.hasHE) ? 160 : 0)
                        + (hasCloseFlankCue(b) ? 320 : 0);
                    return scoreA - scoreB;
                });
            const contestRank = rankedTBots.indexOf(bot);
            const maxContesters = (c4State.timer <= 13.0 && !hasFlankSound && !hasFlankSquadCall) ? 2 : 1;

            const isLastStandingT = world.livingT.length === 1;
            const noActiveContesterYet = !rankedTBots.some((t, idx) =>
                idx < maxContesters && (t.isDefuseBlindPush || t.tAntiDefuseState || Math.hypot(c4State.plantX - t.x, c4State.plantY - t.y) <= 460)
            );
            const isFallbackContester = noActiveContesterYet && rankedTBots[0] === bot;
            // Always guarantee at least Rank 0 (and any last-man-standing T at any distance) contests an active defuse
            const shouldContestBomb = heardDefuseRecently && (distToPlantedC4 <= 1250 || isLastStandingT || isFallbackContester) &&
                ((contestRank !== -1 && contestRank < maxContesters &&
                (contestRank === 0 || !(hasFlankSound && Math.hypot(bot.lastHeardSound.x - bot.x, bot.lastHeardSound.y - bot.y) < 340))) || isFallbackContester);
            if (shouldContestBomb) {
                bot.isDefuseContesting = true;
                bot.isPatrolling = false;
                const defuseCheckSpot = findNearestDefuseCheckSpot(bot);
                const distToCheckSpotEarly = defuseCheckSpot
                    ? Math.hypot(defuseCheckSpot.x - bot.x, defuseCheckSpot.y - bot.y)
                    : distToPlantedC4;
                const canQuietlyCheck = canTShiftWalkToCheckDefuse(bot, defuseCheckSpot);
                // Sprint immediately when C4 is actively being defused beyond close range so 5s kit defuses aren't lost to shift-walking
                const mustSprintToDeny = c4State.isBeingDefused && distToPlantedC4 > 260;
                bot.isSilentWalking = !mustSprintToDeny && canQuietlyCheck && (distToPlantedC4 <= FOOTSTEP_LISTEN_RADIUS + 100);

                if (bot.activeSlot === 3 || wep.category === "grenade" || wep.category === "c4") {
                    const priReady = bot.primaryKey && ((bot.clips?.[bot.primaryKey] || 0) + (bot.reserves?.[bot.primaryKey] || 0)) > 0;
                    const secReady = bot.secondaryKey && ((bot.clips?.[bot.secondaryKey] || 0) + (bot.reserves?.[bot.secondaryKey] || 0)) > 0;
                    bot.selectSlot(priReady ? 1 : (secReady ? 2 : 3));
                }

                if (tryPostPlantDenial(bot)) return;

                const tAntiDefuseEvo = getActiveTAntiDefuseTactic();
                const bombIsSmoked = isInsideSmoke(c4State.plantX, c4State.plantY, 20) ||
                    isSegmentObscuredBySmoke(bot.x, bot.y, c4State.plantX, c4State.plantY);
                const isCriticalTimer = c4State.timer <= 8.5;

                // Evolved anti-fake delay: only pause briefly when already staged near the check spot (never freeze far away)
                bot.defuseReactionTimer = (bot.defuseReactionTimer || 0) + dt;
                const walkTimeEst = distToCheckSpotEarly / 190;
                const maxSafeDelay = Math.max(0.10, Math.min(0.65, 1.25 - walkTimeEst));
                const evoPeekDelay = (tAntiDefuseEvo && !isCriticalTimer && !bombIsSmoked)
                    ? Math.min(maxSafeDelay, Math.min(0.55, tAntiDefuseEvo.peekDelaySec ?? 0.30))
                    : 0;
                const defuseReactDelay = Math.min(0.75, (bot.humanReactionDelay || 0.1775) + 0.05 + evoPeekDelay);
                if (distToCheckSpotEarly <= 95 && bot.defuseReactionTimer < defuseReactDelay) {
                    brakeBot(bot, dt);
                    bot.angle = rotateTowardsDamped(bot.angle, bombAngleFromBot, 10.0, dt);
                    return;
                }

                if (hasShootingWeapon && bot.getCurrentClip() <= 0) {
                    const curKey = bot.getEquippedKey?.();
                    const curRes = curKey && bot.reserves ? (bot.reserves[curKey] || 0) : 0;
                    const secClip = bot.secondaryKey ? (bot.clips?.[bot.secondaryKey] || 0) : 0;
                    const priClip = bot.primaryKey ? (bot.clips?.[bot.primaryKey] || 0) : 0;
                    if (bot.activeSlot === 1 && secClip > 0) {
                        bot.selectSlot(2);
                    } else if (bot.activeSlot === 2 && priClip > 0) {
                        bot.selectSlot(1);
                    } else if (curRes > 0) {
                        if (!bot.isReloading) startReload(bot);
                        const coverPt = findTacticalCover(bot, c4State.plantX, c4State.plantY);
                        steerBotToDestination(bot, coverPt.x, coverPt.y, 190, dt, { stopRadius: 14, autoAim: false });
                        return;
                    } else {
                        bot.selectSlot(3);
                    }
                }

                if (isActivelyDefusingNow && bombIsSmoked && canSeeBombGeometry && distToPlantedC4 <= 720 && hasShootingWeapon) {
                    onEvoTAntiDefuseAction(bot, 'SMOKE_SPRAY');
                    const edgeBias = tAntiDefuseEvo ? (tAntiDefuseEvo.smokeEdgeBias ?? 0.45) : 0;
                    const sweepRad = tAntiDefuseEvo ? (tAntiDefuseEvo.smokeSweepRadius ?? 42) : 31;
                    const burstLimit = tAntiDefuseEvo ? (tAntiDefuseEvo.smokeBurstShots ?? 5) : 5;
                    const pauseDur = tAntiDefuseEvo ? (tAntiDefuseEvo.smokePauseSec ?? 0.65) : 0.75;

                    // Bias smoke-spray center toward the far/cover rim of C4_DEFUSE_RANGE where CTs crouch in smoke
                    const biasCenterX = c4State.plantX + Math.cos(bombAngleFromBot) * (edgeBias * 30);
                    const biasCenterY = c4State.plantY + Math.sin(bombAngleFromBot) * (edgeBias * 30);

                    if (bot.getEquippedKey() === "AWP") {
                        brakeBot(bot, dt);
                        bot.isScoped = true;
                        bot.scopeLevel = 1;
                        const latAng = bombAngleFromBot + Math.PI / 2;
                        const awpLat = Math.sin(world.gameTime * 3.1 + bot.weaveSeed) * (sweepRad * 0.55);
                        const aimX = biasCenterX + Math.cos(latAng) * awpLat + (rnd() - 0.5) * 14;
                        const aimY = biasCenterY + Math.sin(latAng) * awpLat + (rnd() - 0.5) * 14;
                        const aimAng = Math.atan2(aimY - bot.y, aimX - bot.x);
                        bot.angle = rotateTowardsDamped(bot.angle, aimAng, 14.0, dt);

                        if (bot.defuseSprayCooldown > 0) {
                            bot.defuseSprayCooldown = Math.max(0, bot.defuseSprayCooldown - dt);
                        } else if (Math.abs(normalizeAngle(aimAng - bot.angle)) < 0.08 && Math.hypot(bot.vx || 0, bot.vy || 0) < 35) {
                            const clipBefore = bot.getCurrentClip();
                            performAttack(bot, aimX, aimY, false);
                            if (bot.getCurrentClip() < clipBefore) bot.defuseSprayCooldown = 2.0;
                        }
                        return;
                    }

                    const moveWhileContestingSmoke = () => {
                        bot.isCrouching = false;
                        bot.smokeStrafeTimer = (bot.smokeStrafeTimer || 0) + dt;
                        const checkSideAngle = bombAngleFromBot + ((bot.counterStrafeDir || 1) * (Math.PI * 0.45));

                        const blockedCur = checkWallCollision(bot.x + Math.cos(checkSideAngle) * 32, bot.y + Math.sin(checkSideAngle) * 32, bot.radius);
                        const oppAngle = bombAngleFromBot - ((bot.counterStrafeDir || 1) * (Math.PI * 0.45));
                        const blockedOpp = checkWallCollision(bot.x + Math.cos(oppAngle) * 32, bot.y + Math.sin(oppAngle) * 32, bot.radius);

                        if (blockedCur && blockedOpp) {
                            brakeBot(bot, dt);
                            return;
                        }
                        if (bot.smokeStrafeTimer >= 0.55 || (blockedCur && bot.smokeStrafeTimer >= 0.25)) {
                            bot.counterStrafeDir = -(bot.counterStrafeDir || 1);
                            bot.smokeStrafeTimer = 0;
                        }

                        const strafeOffset = (distToPlantedC4 > 125 ? Math.PI * 0.34 : Math.PI * 0.48) * (bot.counterStrafeDir || 1);
                        moveBotWithSliding(bot, bombAngleFromBot + strafeOffset, 168, dt, false);
                    };

                    if (bot.defuseSprayCooldown > 0) {
                        bot.defuseSprayCooldown = Math.max(0, bot.defuseSprayCooldown - dt);
                        bot.defuseSprayShots = 0;
                        moveWhileContestingSmoke();
                        bot.angle = rotateTowardsDamped(bot.angle, bombAngleFromBot, 12.0, dt);
                        return;
                    }

                    moveWhileContestingSmoke();
                    const sweepAng = world.gameTime * 5.2 + bot.weaveSeed;
                    const perpAng = bombAngleFromBot + Math.PI / 2;
                    const latOff = Math.sin(sweepAng) * sweepRad;
                    const depthOff = Math.cos(sweepAng * 0.72) * (sweepRad * 0.42);
                    let rawAimX = biasCenterX + Math.cos(perpAng) * latOff + Math.cos(bombAngleFromBot) * depthOff + (rnd() - 0.5) * 14;
                    let rawAimY = biasCenterY + Math.sin(perpAng) * latOff + Math.sin(bombAngleFromBot) * depthOff + (rnd() - 0.5) * 14;
                    const offBombDist = Math.hypot(rawAimX - c4State.plantX, rawAimY - c4State.plantY);
                    if (offBombDist > C4_DEFUSE_RANGE) {
                        const scale = C4_DEFUSE_RANGE / offBombDist;
                        rawAimX = c4State.plantX + (rawAimX - c4State.plantX) * scale;
                        rawAimY = c4State.plantY + (rawAimY - c4State.plantY) * scale;
                    }
                    const sprayAngle = Math.atan2(rawAimY - bot.y, rawAimX - bot.x);
                    bot.angle = rotateTowardsDamped(bot.angle, sprayAngle, 14.0, dt);

                    if (Math.abs(normalizeAngle(sprayAngle - bot.angle)) < 0.26) {
                        const clipBefore = bot.getCurrentClip();
                        performAttack(bot, rawAimX, rawAimY, false);
                        if (bot.getCurrentClip() < clipBefore) {
                            bot.defuseSprayShots = (bot.defuseSprayShots || 0) + 1;
                            if (!isCriticalTimer && bot.defuseSprayShots >= burstLimit) {
                                bot.defuseSprayCooldown = pauseDur;
                            }
                        }
                    }
                    return;
                }

                bot.isCrouching = false;
                const bombSeamApex = !canSeeBombGeometry
                    ? getCornerPeekPrefireTarget(bot, c4State.plantX, c4State.plantY, 0, 0)
                    : null;
                desiredLookAngle = bombSeamApex
                    ? Math.atan2(bombSeamApex.y - bot.y, bombSeamApex.x - bot.x)
                    : bombAngleFromBot;

                const distToCheckSpot = defuseCheckSpot
                    ? Math.hypot(defuseCheckSpot.x - bot.x, defuseCheckSpot.y - bot.y)
                    : distToPlantedC4;

                // Evolved Scare-Peek vs. Full Commit (jiggle/tap to force CT off bomb without over-committing into a fake)
                const epKey = Math.round((world.tDefuseEpisodeStart ?? (c4State.lastDefuseSoundTime || 0)) * 10);
                if (!bot.tAntiDefuseState || bot.tAntiDefuseState.epKey !== epKey) {
                    const useScare = Boolean(
                        tAntiDefuseEvo &&
                        !isCriticalTimer &&
                        !bombIsSmoked &&
                        bot.getEquippedKey() !== "AWP" &&
                        rnd() < (tAntiDefuseEvo.scarePeekChance ?? 0.45)
                    );
                    bot.tAntiDefuseState = {
                        epKey,
                        mode: useScare ? 'SCARE_PEEK' : 'COMMIT',
                        exposeTimer: 0,
                        tuckUntil: 0,
                        scareShotDone: false,
                        logged: false
                    };
                }
                const adState = bot.tAntiDefuseState;
                if (isCriticalTimer) adState.mode = 'COMMIT';
const blindPushLatched = Boolean(
                    c4State.isBeingDefused &&
                    world.gameTime < (bot.defuseBlindPushUntil || 0)
                );

                if (blindPushLatched) {
                    const sweepPlan = findHiddenDefusePocketPlan(bot);
                    bot.isDefuseBlindPush = true;
                    bot.isDefuseCornerSweeping = true;
                    bot.isSilentWalking = false;
                    destinationPos = sweepPlan?.dest || { x: c4State.plantX, y: c4State.plantY };
                    if (sweepPlan?.aimTarget) {
                        const seesPkt = getMapLineOfSight(bot.x, bot.y, sweepPlan.aimTarget.x, sweepPlan.aimTarget.y);
                        const pktSeam = !seesPkt ? getCornerPeekPrefireTarget(bot, sweepPlan.aimTarget.x, sweepPlan.aimTarget.y, 0, 0) : null;
                        desiredLookAngle = seesPkt
                            ? Math.atan2(sweepPlan.aimTarget.y - bot.y, sweepPlan.aimTarget.x - bot.x)
                            : (pktSeam
                                ? Math.atan2(pktSeam.y - bot.y, pktSeam.x - bot.x)
                                : (getForwardCornerPreAimAngle(bot, destinationPos.x, destinationPos.y) ?? desiredLookAngle));
                    }
                    wantsToHoldPosition = false;
                } else if (adState.mode === 'SCARE_PEEK' && !bombIsSmoked) {
                    if (adState.tuckUntil > world.gameTime) {
                        const tuckCover = findTacticalCover(bot, c4State.plantX, c4State.plantY);
                        destinationPos = tuckCover;
                        wantsToHoldPosition = Math.hypot(tuckCover.x - bot.x, tuckCover.y - bot.y) <= 18;
                    } else if (adState.tuckUntil > 0) {
                        if (c4State.isBeingDefused) {
                            adState.mode = 'COMMIT';
                            onEvoTAntiDefuseAction(bot, 'COMMIT_CONTEST');
                            destinationPos = defuseCheckSpot || { x: c4State.plantX, y: c4State.plantY };
                        } else {
                            // CT stopped defusing (scared off or faked) -> stay behind cover & burn clock
                            const tuckCover = findTacticalCover(bot, c4State.plantX, c4State.plantY);
                            destinationPos = tuckCover;
                            wantsToHoldPosition = Math.hypot(tuckCover.x - bot.x, tuckCover.y - bot.y) <= 18;
                        }
                    } else if (canSeeBombGeometry && distToCheckSpot <= 24) {
                        if (!adState.logged) {
                            adState.logged = true;
                            onEvoTAntiDefuseAction(bot, 'SCARE_PEEK');
                        }
                        adState.exposeTimer += dt;
                        if (!adState.scareShotDone && !bot.isSilentWalking && hasShootingWeapon &&
                            bot.getCurrentClip() > 8 && Math.abs(normalizeAngle(bombAngleFromBot - bot.angle)) < 0.22) {
                            bot.isPrefiringProbe = true;
                            performAttack(bot, c4State.plantX, c4State.plantY, false);
                            bot.isPrefiringProbe = false;
                            adState.scareShotDone = true;
                        }
                        if (adState.exposeTimer >= (tAntiDefuseEvo?.scareHoldSec ?? 0.34)) {
                            // Brief tuck (0.45-0.65s max) so sticking CTs cannot finish a 5s kit defuse behind cover
                            adState.tuckUntil = world.gameTime + (c4State.timer <= 12.0 ? 0.20 : (0.45 + rnd() * 0.20));
                            destinationPos = findTacticalCover(bot, c4State.plantX, c4State.plantY);
                            wantsToHoldPosition = false;
                        } else {
                            bot.isADPeeking = true;
                            destinationPos = getDefenseADStrafeDest(bot, { x: bot.x, y: bot.y }, desiredLookAngle, dt, 16, true);
                            wantsToHoldPosition = false;
                        }
                    } else {
                        destinationPos = defuseCheckSpot || { x: c4State.plantX, y: c4State.plantY };
                    }
                } else if (canSeeBombGeometry && !bombIsSmoked && distToCheckSpot <= 20) {
                    if (!adState.logged) {
                        adState.logged = true;
                        onEvoTAntiDefuseAction(bot, 'COMMIT_CONTEST');
                    }
                    // If bomb is still audibly being defused but no CT is visible (e.g. CT tucked behind a box within 75px), latch a continuous push onto the bomb
                    if (c4State.isBeingDefused) {
                        bot.defuseBlindHoldTimer = (bot.defuseBlindHoldTimer || 0) + dt;
                    } else {
                        bot.defuseBlindHoldTimer = 0;
                    }

                    if (c4State.isBeingDefused && bot.defuseBlindHoldTimer >= 0.15) {
                        const sweepPlan = findHiddenDefusePocketPlan(bot);
                        bot.defuseBlindPushUntil = world.gameTime + 3.0;
                        bot._defuseCheckCache = null;
                        bot.isDefuseBlindPush = true;
                        bot.isDefuseCornerSweeping = true;
                        bot.isSilentWalking = false;
                        destinationPos = sweepPlan?.dest || { x: c4State.plantX, y: c4State.plantY };
                        wantsToHoldPosition = false;
                    } else if (bot.getEquippedKey() === "AWP") {
                        destinationPos = { x: bot.x, y: bot.y };
                        wantsToHoldPosition = true;
                        bot.isHoldingCrossfire = true;
                        if (hasAWPScopeLineClearance(bot, desiredLookAngle)) {
                            bot.isScoped = true;
                            bot.scopeLevel = 1;
                        }
                    } else {
                        bot.isADPeeking = true;
                        bot.isHoldingCrossfire = true;
                        destinationPos = getDefenseADStrafeDest(bot, { x: bot.x, y: bot.y }, desiredLookAngle, dt, 16, true);
                        wantsToHoldPosition = false;
                    }
                } else {
                    bot.defuseBlindHoldTimer = 0;
                    destinationPos = defuseCheckSpot || { x: c4State.plantX, y: c4State.plantY };
                }
            } else {
                bot.isDefuseContesting = false;
                bot.defuseReactionTimer = 0;
                bot.defuseSprayShots = 0;
                bot.defuseBlindHoldTimer = 0;
                bot.defuseBlindPushUntil = 0;
                bot.tAntiDefuseState = null;
                const siteKey = c4State.plantSite === "B" ? "B" : "A";
                const tDeathZones = world.tacticalIntel?.deathZones?.T || [];

                // Prioritize actual enemy coordinates (shared intel -> attacker position -> non-corpse sound)
                let knownEnemyPos = null;
                let allyNearThreat = null;

                const freshTIntel = Object.values(world.sharedEnemyIntelT || {})
                    .filter(i => i && i.enemy && !i.enemy.isDead && !i.isSpotCleared && (world.gameTime - i.time < 4.5))
                    .sort((a, b) => Math.hypot(a.x - bot.x, a.y - bot.y) - Math.hypot(b.x - bot.x, b.y - bot.y))[0];

                const activeFlankSignal = world.squadHelpSignals
                    .filter(s => s.team === "T" && (world.gameTime - s.time < 4.0) && (!s.targetEnemy || !s.targetEnemy.isDead))
                    .sort((a, b) => Math.hypot(a.enemyPos.x - bot.x, a.enemyPos.y - bot.y) - Math.hypot(b.enemyPos.x - bot.x, b.enemyPos.y - bot.y))[0];

                // Share acoustic cues (footsteps & gunfire) within 720px of the bomb so teammates stay in crossfire range
                let sharedTAudio = null;
                let sharedTAudioListener = bot;
                const aliveTsForAudio = world.livingT.filter(t => t && !t.isDead);
                for (let i = 0; i < aliveTsForAudio.length; i++) {
                    const mate = aliveTsForAudio[i];
                    const s = mate.lastHeardSound;
                    if (!s || (world.gameTime - s.time >= 3.2)) continue;
                    if (s.shooter && s.shooter.isDead) continue;
                    const isStep = s.type === "footstep" || s.type === "ripple";
                    const onDeadMate = isStep && tDeathZones.some(dz =>
                        !dz.cleared && world.gameTime < dz.expiresAt && Math.hypot(dz.x - s.x, dz.y - s.y) < 110
                    );
                    if (onDeadMate) continue;
                    if (Math.hypot(s.x - c4State.plantX, s.y - c4State.plantY) > 720) continue;

                    const dToMe = Math.hypot(s.x - bot.x, s.y - bot.y);
                    if (!sharedTAudio || dToMe < Math.hypot(sharedTAudio.x - bot.x, sharedTAudio.y - bot.y)) {
                        sharedTAudio = s;
                        sharedTAudioListener = mate;
                    }
                }

                if (freshTIntel && Math.hypot(freshTIntel.x - c4State.plantX, freshTIntel.y - c4State.plantY) <= 720) {
                    knownEnemyPos = { x: freshTIntel.x, y: freshTIntel.y };
                    if (freshTIntel.spotter && !freshTIntel.spotter.isDead) allyNearThreat = freshTIntel.spotter;
                } else if (activeFlankSignal) {
                    const callPos = activeFlankSignal.approxPos || activeFlankSignal.enemyPos;
                    if (Math.hypot(callPos.x - c4State.plantX, callPos.y - c4State.plantY) <= 720) {
                        knownEnemyPos = { x: callPos.x, y: callPos.y };
                        if (activeFlankSignal.victim && !activeFlankSignal.victim.isDead) allyNearThreat = activeFlankSignal.victim;
                    }
                } else if (sharedTAudio) {
                    knownEnemyPos = { x: sharedTAudio.x, y: sharedTAudio.y };
                    if (sharedTAudioListener && !sharedTAudioListener.isDead) allyNearThreat = sharedTAudioListener;
                } else if (heardDefuseRecently && distToPlantedC4 <= 950) {
                    knownEnemyPos = { x: c4State.plantX, y: c4State.plantY };
                }

                const plantSiteRect = siteKey === "B" ? MAP.siteB : MAP.siteA;
                const enemyInOrEnteringSite = Boolean(
                    knownEnemyPos &&
                    (isInsideExpandedSite(knownEnemyPos.x, knownEnemyPos.y, plantSiteRect) ||
                        Math.hypot(knownEnemyPos.x - c4State.plantX, knownEnemyPos.y - c4State.plantY) <= 360)
                );


                const isLiveTeammateFight = Boolean(freshTIntel || activeFlankSignal);
                const hasActiveTradeSwing = Boolean(
                    world.livingT.length >= 2 &&
                    bot.getEquippedKey() !== "AWP" &&
                    bot.tradeTarget &&
                    !bot.tradeTarget.isDead &&
                    (bot.tradeTimer || 0) > 0 &&
                    (isInsideExpandedSite(bot.tradeTarget.x, bot.tradeTarget.y, plantSiteRect) ||
                        Math.hypot(bot.tradeTarget.x - c4State.plantX, bot.tradeTarget.y - c4State.plantY) <= 440) &&
                    Math.hypot(bot.tradeTarget.x - bot.x, bot.tradeTarget.y - bot.y) <= 340
                );
                const awpShouldSupportFight = Boolean(
                    bot.getEquippedKey() === "AWP" &&
                    isLiveTeammateFight &&
                    knownEnemyPos &&
                    Math.hypot(knownEnemyPos.x - c4State.plantX, knownEnemyPos.y - c4State.plantY) <= 740 &&
                    Math.hypot(knownEnemyPos.x - bot.x, knownEnemyPos.y - bot.y) <= 780
                );
                const isLastTPostPlant = world.livingT.length === 1;
                const hasActiveAWPOverwatch = Boolean(
                    !isLastTPostPlant &&
                    !awpShouldSupportFight &&
                    bot.tacticalOrder &&
                    world.gameTime < bot.tacticalOrder.expiresAt &&
                    bot.tacticalOrder.role === "AWP_OVERWATCH"
                );

                if (hasActiveTradeSwing || hasActiveAWPOverwatch) {
                    // Yield to Priority 6D (local trade swing) or Priority 6E (idle AWP overwatch)
                    bot.isPatrolling = false;
                } else if (knownEnemyPos) {
                    const threatAngle = Math.atan2(knownEnemyPos.y - bot.y, knownEnemyPos.x - bot.x);
                    bot.isPatrolling = false;

                    // Do not let a lone surviving T kite away from the bombsite once CTs enter site or clock drops under 20s
                    const rawDefLinePlan = (isLastTPostPlant && (enemyInOrEnteringSite || c4State.timer <= 20.0))
                        ? null
                        : updateDefensiveLineResponse(bot, knownEnemyPos, siteKey, dt);
                    const defLinePlan = (rawDefLinePlan && isLastTPostPlant &&
                        Math.hypot(rawDefLinePlan.dest.x - c4State.plantX, rawDefLinePlan.dest.y - c4State.plantY) > 360)
                        ? null
                        : rawDefLinePlan;

                    const enemyDistToBomb = Math.hypot(knownEnemyPos.x - c4State.plantX, knownEnemyPos.y - c4State.plantY);
                    const enemyDistToBot = Math.hypot(knownEnemyPos.x - bot.x, knownEnemyPos.y - bot.y);
                    const enemyWithinSupportReach = enemyDistToBomb <= 560 && enemyDistToBot <= 460;

                    const canImmediateSupportPeek = !defLinePlan &&
                        (enemyInOrEnteringSite || (enemyWithinSupportReach && !isLastTPostPlant)) &&
                        (world.livingT.length >= 2 || enemyInOrEnteringSite) &&
                        (bot.getEquippedKey() !== "AWP" || awpShouldSupportFight);
                    const supportSearchRad = isLiveTeammateFight ? 250 : 210;
                    const immediatePeek = canImmediateSupportPeek
                        ? getImmediateSiteSupportPeek(bot, knownEnemyPos, supportSearchRad)
                        : null;

                    // Short crossfire flank only (<= 240px from bot & covered); never chase far off advantage position
                    const shortCrossPlan = (!defLinePlan && !immediatePeek && isLiveTeammateFight &&
                        world.livingT.length >= 2 && bot.getEquippedKey() !== "AWP" &&
                        enemyDistToBomb <= 520 && enemyDistToBot <= 420)
                        ? findCrossfireSupportAngle(bot, knownEnemyPos, allyNearThreat)
                        : null;
                    const validShortCross = shortCrossPlan &&
                        Math.hypot(shortCrossPlan.x - bot.x, shortCrossPlan.y - bot.y) <= 240 &&
                        Math.hypot(shortCrossPlan.x - c4State.plantX, shortCrossPlan.y - c4State.plantY) <= 680 &&
                        hasWallCoverNearby(shortCrossPlan.x, shortCrossPlan.y, 44);

                    if (defLinePlan) {
                        destinationPos = defLinePlan.dest;
                        desiredLookAngle = defLinePlan.lookAngle;
                        wantsToHoldPosition = defLinePlan.hold;
                        bot.isADPeeking = Boolean(defLinePlan.isADPeeking);
                        bot.isKitingRetreat = Boolean(defLinePlan.isRetreating);
                        bot.isHoldingCrossfire = defLinePlan.hold || bot.isADPeeking;
                        bot.isWallHuggingHold = defLinePlan.mode === "KITE_BAIT" && !bot.isKitingRetreat;
                    } else if (immediatePeek) {
                        desiredLookAngle = immediatePeek.lookAngle;
                        bot.isHoldingCrossfire = true;
                        if (isLiveTeammateFight && !immediatePeek.hold) {
                            bot.isPostPlantSupportSwing = true;
                        }
                        if (immediatePeek.hold && bot.getEquippedKey() !== "AWP") {
                            destinationPos = getDefenseADStrafeDest(bot, immediatePeek.dest, immediatePeek.lookAngle, dt, 16, true);
                            wantsToHoldPosition = false;
                            bot.isADPeeking = true;
                            bot.isHoldingSiteGuard = false;
                        } else {
                            destinationPos = immediatePeek.dest;
                            wantsToHoldPosition = immediatePeek.hold;
                            bot.isHoldingSiteGuard = immediatePeek.hold;
                        }
                    } else if (validShortCross) {
                        bot.isPostPlantSupportSwing = true;
                        destinationPos = { x: shortCrossPlan.x, y: shortCrossPlan.y };
                        desiredLookAngle = shortCrossPlan.lookAngle;
                        wantsToHoldPosition = false;
                    } else {
                        // Trigger a fast cross-angle pivot (A Long <-> A Short or Maze <-> North Exit) when CTs are detected
                        const curPocket = bot.areaControlState?.pocket;
                        const watchingEnemyLane = curPocket &&
                            Math.abs(normalizeAngle(
                                Math.atan2(curPocket.watchY - curPocket.y, curPocket.watchX - curPocket.x) -
                                Math.atan2(knownEnemyPos.y - curPocket.y, knownEnemyPos.x - curPocket.x)
                            )) < 0.65;
                        const allyWatchingSameLane = curPocket && world.livingT.some(t =>
                            t && t !== bot && !t.isDead &&
                            t.areaControlState?.pocket?.laneGroup &&
                            t.areaControlState.pocket.laneGroup === curPocket.laneGroup
                        );

                        if (curPocket &&
                            bot.getEquippedKey() !== "AWP" &&
                            (!watchingEnemyLane || allyWatchingSameLane) &&
                            world.gameTime >= (bot.lastSmallPostPlantPivot || 0)) {
                            bot.areaControlState.rotateAt = 0;
                            bot.lastSmallPostPlantPivot = world.gameTime + 2.2;
                        }

                        // Hold advantageous site/Maze angles without overchasing outside the site
                        const zoneControl = updateAreaControlZone(bot, siteKey, dt, T_POST_PLANT_ZONES);
                        const apex = getCornerPeekPrefireTarget(bot, knownEnemyPos.x, knownEnemyPos.y, 0, 0);
                        if (zoneControl) {
                            destinationPos = zoneControl.dest;
                            wantsToHoldPosition = zoneControl.hold;
                            bot.isADPeeking = Boolean(zoneControl.isADPeeking);
                            bot.isHoldingCrossfire = zoneControl.hold || bot.isADPeeking;
                            bot.isHoldingSiteGuard = zoneControl.hold;
                            desiredLookAngle = zoneControl.isPeeking
                                ? zoneControl.lookAngle
                                : (apex ? Math.atan2(apex.y - bot.y, apex.x - bot.x) : threatAngle);
                        } else {
                            const rawAnchor = findTacticalCover(bot, knownEnemyPos.x, knownEnemyPos.y);
                            const huggedAnchor = snapToWallHugPos(rawAnchor.x, rawAnchor.y, bot.radius, 1.8);
                            const lookAng = apex ? Math.atan2(apex.y - bot.y, apex.x - bot.x) : threatAngle;
                            desiredLookAngle = lookAng;
                            bot.isWallHuggingHold = true;
                            if (Math.hypot(huggedAnchor.x - bot.x, huggedAnchor.y - bot.y) <= 28 && bot.getEquippedKey() !== "AWP") {
                                destinationPos = getDefenseADStrafeDest(bot, huggedAnchor, lookAng, dt, 15, false, knownEnemyPos);
                                wantsToHoldPosition = false;
                                bot.isADPeeking = true;
                                bot.isHoldingCrossfire = true;
                            } else {
                                destinationPos = huggedAnchor;
                                wantsToHoldPosition = Math.hypot(huggedAnchor.x - bot.x, huggedAnchor.y - bot.y) <= 24;
                                bot.isHoldingCrossfire = wantsToHoldPosition;
                                bot.isHoldingSiteGuard = wantsToHoldPosition;
                            }
                        }
                    }

                    if (bot.getEquippedKey() === "AWP" && wantsToHoldPosition && hasAWPScopeLineClearance(bot, desiredLookAngle)) {
                        bot.isScoped = true;
                        bot.scopeLevel = 1;
                    }
                } else {
                    const postPlantControl = updateAreaControlZone(bot, siteKey, dt, T_POST_PLANT_ZONES);
                    if (postPlantControl) {
                        destinationPos = postPlantControl.dest;
                        desiredLookAngle = postPlantControl.lookAngle;
                        if (desiredLookAngle === null) {
                            const transitPreAim = getPostPlantRetakePreAimTarget(bot, siteKey, { x: bot.x, y: bot.y }, null);
                            if (transitPreAim) {
                                desiredLookAngle = transitPreAim.aimAngle;
                                bot.spotPeekPreAimUntil = world.gameTime + 0.45;
                            }
                        }
                        wantsToHoldPosition = postPlantControl.hold;
                        bot.isADPeeking = Boolean(postPlantControl.isADPeeking);
                        bot.isHoldingCrossfire = postPlantControl.hold || bot.isADPeeking;
                        bot.isPatrolling = false;
                        bot.isCrouching = false;
                        if (desiredLookAngle !== null) {
                            desiredLookAngle = getPostPlantLostAngleGlance(bot, desiredLookAngle, dt);
                        }
                        if (bot.getEquippedKey() === "AWP" && postPlantControl.hold && hasAWPScopeLineClearance(bot, desiredLookAngle)) {
                            bot.isScoped = true;
                            bot.scopeLevel = 1;
                        }
                    } else {
                        bot.isPatrolling = true;
                        destinationPos = getSitePatrolDestination(bot, siteKey);
                        const moveAngle = Math.atan2(destinationPos.y - bot.y, destinationPos.x - bot.x);
                        updatePatrolVision(bot, moveAngle, dt);
                        desiredLookAngle = bot.angle;
                    }
                }
            }
        }
    }

    // 6A-T. Carrier Protection Priority (Carrier Near/In Site -> Guard CT Entrances, Screen & Intercept Threats)
    if (!destinationPos && bot.team === "T" && !bot.hasC4 && !c4State.isPlanted && !c4State.isDropped && !isBombImminent) {
        const protectDir = getTCallerDirective(bot);
        if (protectDir?.role === "PROTECT_CARRIER") {
            const siteKey = protectDir.targetSite === "B" ? "B" : "A";
            const siteRect = siteKey === "B" ? MAP.siteB : MAP.siteA;
            const liveCarrier = (c4State.planter && !c4State.planter.isDead)
                ? c4State.planter
                : ((c4State.carrier && !c4State.carrier.isDead) ? c4State.carrier : null);
            const carrierPos = liveCarrier
                ? { x: liveCarrier.x, y: liveCarrier.y }
                : (protectDir.carrierPos || siteRect.safeSpot);

            bot.assignedSite = siteKey;
            bot.tacticalOrder = null;
            bot.macroGoal = null;
            bot.isTDefaultHolding = false;
            bot.isPatrolling = false;
            bot.isFollowingPlanRoute = false;
            goalPriority = 92;

            // Detect any live CT threat pressuring the carrier or bombsite
            let threatPos = protectDir.threatPos || null;
            if (!threatPos) {
                const carrierDistress = (world.squadHelpSignals || []).find(s =>
                    s && s.team === "T" && (world.gameTime - s.time < 3.5) &&
                    (!s.targetEnemy || !s.targetEnemy.isDead) &&
                    (s.victim === liveCarrier || Math.hypot((s.approxPos || s.enemyPos).x - carrierPos.x, (s.approxPos || s.enemyPos).y - carrierPos.y) <= 480)
                );
                if (carrierDistress) {
                    threatPos = carrierDistress.approxPos || carrierDistress.enemyPos;
                } else if (bot.lastHeardSound && (world.gameTime - bot.lastHeardSound.time < 2.6) &&
                    (!bot.lastHeardSound.shooter || (!bot.lastHeardSound.shooter.isDead && bot.lastHeardSound.shooter.team === "CT")) &&
                    Math.hypot(bot.lastHeardSound.x - carrierPos.x, bot.lastHeardSound.y - carrierPos.y) <= 480) {
                    threatPos = { x: bot.lastHeardSound.x, y: bot.lastHeardSound.y };
                }
            }

            // 1. Throw screening smoke or counter-utility to protect the carrier from an incoming CT
            if (threatPos && bot.getEquippedKey() !== "AWP" && !bot.pendingUtilityThrow && !bot.postThrowHoldState) {
                const dThreat = Math.hypot(threatPos.x - bot.x, threatPos.y - bot.y);
                if (protectDir.carrierPlanting && bot.hasSmoke && dThreat >= 170 && dThreat <= 760) {
                    const screenX = (carrierPos.x + threatPos.x) * 0.5;
                    const screenY = (carrierPos.y + threatPos.y) * 0.5;
                    if (!isUtilityTargetClaimed("T", screenX, screenY, "SMOKE", 190)) {
                        const smokePlan = solveBotUtilityThrow(bot, "SMOKE", screenX, screenY, 130);
                        if (smokePlan) {
                            claimUtilityTarget("T", screenX, screenY, "SMOKE", 5.0);
                            if (executeBotGrenadeThrow(bot, 5, smokePlan.aimX, smokePlan.aimY, smokePlan.isExtended, smokePlan.landingSpot)) {
                                brakeBot(bot, dt);
                                return;
                            }
                        }
                    }
                }
                if (dThreat >= 170 && dThreat <= 760 && (bot.hasMolotov || bot.hasFlash || bot.hasHE) &&
                    tryAreaEffectUtilityOnSpot(bot, threatPos, false)) {
                    brakeBot(bot, dt);
                    return;
                }
            }

            const distToCarrier = Math.hypot(carrierPos.x - bot.x, carrierPos.y - bot.y);
            const inSitePerimeter = isInsideExpandedSite(bot.x, bot.y, siteRect) || distToCarrier <= 520;

            if (!inSitePerimeter) {
                // Collapse rapidly onto the carrier's bombsite via dynamic node graph (advance nodes as reached)
                const collapseRoute = resolveDynamicTNodePath(bot, siteKey);
                let nextPt = siteRect.safeSpot;
                if (collapseRoute && collapseRoute.length > 0) {
                    let idx = Math.min(collapseRoute.length - 1, Math.max(0, bot.planIndex || 0));
                    while (idx < collapseRoute.length - 1 && Math.hypot(collapseRoute[idx].x - bot.x, collapseRoute[idx].y - bot.y) < 75) {
                        idx++;
                    }
                    bot.planIndex = idx;
                    bot.maxPlanIndex = Math.max(bot.maxPlanIndex || 0, idx);
                    nextPt = collapseRoute[idx];
                }
                bot.isFollowingPlanRoute = true;
                bot.isSilentWalking = false;
                destinationPos = { x: nextPt.x, y: nextPt.y };
                desiredLookAngle = getActiveGazeHoldAngle(bot) ??
                    getForwardCornerPreAimAngle(bot, nextPt.x, nextPt.y) ??
                    Math.atan2(nextPt.y - bot.y, nextPt.x - bot.x);
            } else if (threatPos && Math.hypot(threatPos.x - carrierPos.x, threatPos.y - carrierPos.y) <= 460) {
                // Intercept any CT closing in on the carrier from an off-angle crossfire
                const interceptPeek = getImmediateSiteSupportPeek(bot, threatPos, 260);
                const interceptCross = !interceptPeek ? findCrossfireSupportAngle(bot, threatPos, carrierPos) : null;
                if (interceptPeek) {
                    desiredLookAngle = interceptPeek.lookAngle;
                    bot.isHoldingCrossfire = true;
                    bot.spotPeekPreAimUntil = world.gameTime + 0.50;
                    if (interceptPeek.hold && bot.getEquippedKey() !== "AWP") {
                        destinationPos = getDefenseADStrafeDest(bot, interceptPeek.dest, interceptPeek.lookAngle, dt, 16, true);
                        wantsToHoldPosition = false;
                        bot.isADPeeking = true;
                    } else {
                        destinationPos = interceptPeek.dest;
                        wantsToHoldPosition = interceptPeek.hold;
                    }
                } else if (interceptCross && Math.hypot(interceptCross.x - carrierPos.x, interceptCross.y - carrierPos.y) <= 520) {
                    destinationPos = { x: interceptCross.x, y: interceptCross.y };
                    desiredLookAngle = interceptCross.lookAngle;
                    bot.spotPeekPreAimUntil = world.gameTime + 0.50;
                } else {
                    const guardPlan = getTSiteGuardHoldPlan(bot, siteKey, dt);
                    destinationPos = guardPlan.dest;
                    desiredLookAngle = Math.atan2(threatPos.y - bot.y, threatPos.x - bot.x);
                    bot.isWallHuggingHold = true;
                    bot.isHoldingSiteGuard = true;
                    bot.isADPeeking = Boolean(guardPlan.isADPeeking);
                    wantsToHoldPosition = Boolean(guardPlan.hold);
                    bot.isHoldingCrossfire = guardPlan.hold || bot.isADPeeking;
                }
            } else {
                // Hold wall-hugged CT entry angles around the bombsite so the carrier plants safely
                bot.isCrouching = false;
                bot.isWallHuggingHold = true;
                bot.isHoldingSiteGuard = true;
                const guardPlan = getTSiteGuardHoldPlan(bot, siteKey, dt);
                destinationPos = guardPlan.dest;
                desiredLookAngle = guardPlan.lookAngle;
                bot.isADPeeking = Boolean(guardPlan.isADPeeking);
                if (guardPlan.hold || guardPlan.isADPeeking) {
                    wantsToHoldPosition = Boolean(guardPlan.hold);
                    bot.isHoldingCrossfire = true;
                    if (bot.getEquippedKey() === "AWP" && guardPlan.hold && hasAWPScopeLineClearance(bot, desiredLookAngle)) {
                        bot.isScoped = true;
                        bot.scopeLevel = 1;
                    }
                }
            }
        }
    }

    // 6C. Dropped C4 Area Clearing (Based on Existing Info) & Retrieval (Priority 88 / 78)
    if (!destinationPos && c4State.isDropped) {
        const walkableDrop = snapToWalkablePos(c4State.dropX, c4State.dropY, TORSO_RADIUS + 4);
        c4State.dropX = walkableDrop.x;
        c4State.dropY = walkableDrop.y;

        if (bot.team === "T") {
            updateDesignatedRetriever();

            // Cap area-clearing time at 2.4s (or bypass immediately when <= 2 Ts remain or clock <= 40s) so C4 recovery never deadlocks
            bot.c4ClearTimer = (bot.c4ClearTimer || 0) + dt;
            const bypassDropClear = bot.c4ClearTimer >= 2.4 || world.livingT.length <= 2 || matchState.roundTimer <= 40.0;

            // Gather reachable threat info within vision range (<= 460px) overlooking the dropped bomb
            const areaThreats = [];
            const addAreaThreat = (tx, ty, priority, label) => {
                if (bypassDropClear) return;
                if (Math.hypot(tx - walkableDrop.x, ty - walkableDrop.y) > 460) return;
                if (isSectorRecentlyCleared("T", tx, ty, 125)) return;
                // Mark cleared immediately if any alive T sees the spot empty or is already holding close to it
                const seenEmpty = world.livingT.some(m =>
                    m && !m.isDead &&
                    (isPointVisibleToBot(m, tx, ty) || (Math.hypot(m.x - tx, m.y - ty) < 220 && getMapLineOfSight(m.x, m.y, tx, ty))) &&
                    !world.livingCT.some(c => !c.isDead && Math.hypot(c.x - tx, c.y - ty) < 150)
                );
                if (seenEmpty) {
                    recordClearedSector("T", tx, ty, 7.0);
                    return;
                }
                if (!areaThreats.some(t => Math.hypot(t.x - tx, t.y - ty) < 110)) {
                    areaThreats.push({ x: tx, y: ty, priority, label });
                }
            };

            // 1. Live CT intel sightings near the dropped C4
            for (const id in (world.sharedEnemyIntelT || {})) {
                const intel = world.sharedEnemyIntelT[id];
                if (intel && intel.enemy && !intel.enemy.isDead && !intel.isSpotCleared &&
                    (world.gameTime - intel.time < 5.5) &&
                    Math.hypot(intel.x - walkableDrop.x, intel.y - walkableDrop.y) <= 580) {
                    addAreaThreat(intel.x, intel.y, 100, "INTEL");
                }
            }

            // 2. Recent CT footsteps / gunfire cues near the dropped C4
            if (bot.lastHeardSound && (world.gameTime - bot.lastHeardSound.time < 4.0) &&
                Math.hypot(bot.lastHeardSound.x - walkableDrop.x, bot.lastHeardSound.y - walkableDrop.y) <= 560) {
                addAreaThreat(bot.lastHeardSound.x, bot.lastHeardSound.y, 90, "SOUND");
            }

            // 3. Deduced AWP nests, ballistic traces, killer hotzones & suspicion memory near the dropped C4
            const awpNearDrop = getDeducedAWPTarget("T", walkableDrop.x, walkableDrop.y, 650);
            if (awpNearDrop) {
                addAreaThreat(awpNearDrop.x, awpNearDrop.y, 95, "AWP");
            }
            (world.tacticalIntel?.ballisticTraces?.T || []).forEach(tr => {
                if (world.gameTime < tr.expiresAt && Math.hypot(tr.x - walkableDrop.x, tr.y - walkableDrop.y) <= 560) {
                    addAreaThreat(tr.x, tr.y, 85, "TRACE");
                }
            });
            (world.tacticalIntel?.killerHotzones?.T || []).forEach(hz => {
                if (!isSpotTemporarilyCleared(hz) && Math.hypot(hz.x - walkableDrop.x, hz.y - walkableDrop.y) <= 540) {
                    addAreaThreat(hz.x, hz.y, 75, "HOTZONE");
                }
            });
            (world.teamSuspicionMemory?.T || []).forEach(sp => {
                if (!isSpotTemporarilyCleared(sp) && Math.hypot(sp.x - walkableDrop.x, sp.y - walkableDrop.y) <= 520) {
                    addAreaThreat(sp.x, sp.y, 70, "SUSPICION");
                }
            });

            areaThreats.sort((a, b) => (b.priority - Math.hypot(b.x - bot.x, b.y - bot.y) * 0.25) -
                (a.priority - Math.hypot(a.x - bot.x, a.y - bot.y) * 0.25));

            const primaryDropThreat = areaThreats[0] || null;
            const escorts = world.livingT
                .filter(m => m && !m.isDead && m !== c4State.c4Retriever)
                .sort((a, b) => Math.hypot(walkableDrop.x - a.x, walkableDrop.y - a.y) - Math.hypot(walkableDrop.x - b.x, walkableDrop.y - b.y));
            const escortIdx = Math.max(0, escorts.indexOf(bot));

            if (bot === c4State.c4Retriever) {
                // Designated retriever moves directly to pick up the dropped C4 without stalling on corner sweeps
                bot.tAttackPeekState = null;
                goalPriority = 88;
                bot.isPatrolling = false;
                bot.isHoldingCrossfire = false;
                bot.isFollowingPlanRoute = false;
                bot.isSilentWalking = false;
                destinationPos = { x: walkableDrop.x, y: walkableDrop.y };
                desiredLookAngle = getActiveGazeHoldAngle(bot) ??
                    (primaryDropThreat
                        ? Math.atan2(primaryDropThreat.y - bot.y, primaryDropThreat.x - bot.x)
                        : Math.atan2(walkableDrop.y - bot.y, walkableDrop.x - bot.x));
            } else if (primaryDropThreat) {
                // Escorts clear active enemy threats overlooking the dropped C4 while the retriever grabs it
                goalPriority = 86;
                bot.isPatrolling = false;
                bot.isHoldingCrossfire = false;
                bot.isFollowingPlanRoute = false;

                const clearTarget = areaThreats[escortIdx % areaThreats.length] || primaryDropThreat;
                const peekPlan = updateTAttackCornerPeek(bot, clearTarget, false, dt);

                if (peekPlan) {
                    destinationPos = peekPlan.dest;
                    desiredLookAngle = peekPlan.lookAngle;
                    wantsToHoldPosition = peekPlan.hold;
                } else {
                    const clearAnglePos = findCrossfireSupportAngle(bot, clearTarget, c4State.c4Retriever);
                    destinationPos = clearAnglePos
                        ? { x: clearAnglePos.x, y: clearAnglePos.y }
                        : { x: clearTarget.x, y: clearTarget.y };
                    desiredLookAngle = Math.atan2(clearTarget.y - bot.y, clearTarget.x - bot.x);

                    if (Math.hypot(destinationPos.x - bot.x, destinationPos.y - bot.y) <= 28 &&
                        getMapLineOfSight(bot.x, bot.y, clearTarget.x, clearTarget.y)) {
                        recordClearedSector("T", clearTarget.x, clearTarget.y, 7.0);
                    }
                }
            } else if ((bot.c4EscortHoldTimer || 0) < 2.5) {
                // Step 2 (Escorts): Hold perimeter angles briefly (up to 2.5s) while retriever closes in
                bot.c4EscortHoldTimer = (bot.c4EscortHoldTimer || 0) + dt;
                bot.tAttackPeekState = null;
                goalPriority = 78;
                bot.isPatrolling = false;
                bot.isFollowingPlanRoute = false;

                const distToBomb = Math.hypot(walkableDrop.x - bot.x, walkableDrop.y - bot.y);
                const escortCacheValid = bot.tC4EscortSpot &&
                    world.gameTime < bot.tC4EscortSpot.until &&
                    Math.hypot(bot.tC4EscortSpot.bombX - walkableDrop.x, bot.tC4EscortSpot.bombY - walkableDrop.y) < 30;

                let escortPt = escortCacheValid ? bot.tC4EscortSpot.pos : null;
                if (!escortPt) {
                    let bestEscortPt = null;
                    let bestEscortScore = -Infinity;
                    const slotAngles = [0, Math.PI * 0.5, -Math.PI * 0.5, Math.PI, Math.PI * 0.25];
                    const baseGuardAng = slotAngles[escortIdx % slotAngles.length];

                    for (let k = 0; k < 8; k++) {
                        const ang = baseGuardAng + k * (Math.PI / 4);
                        const ringDist = 145 + (escortIdx % 2) * 35;
                        const cand = snapToWallHugPos(
                            walkableDrop.x + Math.cos(ang) * ringDist,
                            walkableDrop.y + Math.sin(ang) * ringDist,
                            bot.radius,
                            5.5
                        );
                        if (checkWallCollision(cand.x, cand.y, bot.radius)) continue;
                        if (!getMapLineOfSight(cand.x, cand.y, walkableDrop.x, walkableDrop.y)) continue;

                        const dBomb = Math.hypot(cand.x - walkableDrop.x, cand.y - walkableDrop.y);
                        if (dBomb < 110 || dBomb > 240) continue;

                        let score = -Math.hypot(cand.x - bot.x, cand.y - bot.y) * 0.25 + (k === 0 ? 45 : 0);
                        for (let e = 0; e < escorts.length; e++) {
                            const other = escorts[e];
                            if (other === bot) continue;
                            const otherPos = other.tC4EscortSpot?.pos || other;
                            const dOther = Math.hypot(cand.x - otherPos.x, cand.y - otherPos.y);
                            if (dOther < 110) score -= (110 - dOther) * 3.0;
                        }
                        if (score > bestEscortScore) {
                            bestEscortScore = score;
                            bestEscortPt = cand;
                        }
                    }

                    escortPt = bestEscortPt || { x: walkableDrop.x, y: walkableDrop.y };
                    bot.tC4EscortSpot = {
                        pos: escortPt,
                        bombX: walkableDrop.x,
                        bombY: walkableDrop.y,
                        until: world.gameTime + 1.8
                    };
                }
                destinationPos = escortPt;

                const clearGaze = getActiveGazeHoldAngle(bot);
                const susSpot = getRelevantSuspiciousSpot(bot);
                const nearestChoke = TACTICAL_CORNERS
                    .filter(c => Math.hypot(c.x - escortPt.x, c.y - escortPt.y) > 90 &&
                        Math.hypot(c.x - escortPt.x, c.y - escortPt.y) < 420 &&
                        getMapLineOfSight(escortPt.x, escortPt.y, c.x, c.y))
                    .sort((a, b) => Math.hypot(a.x - escortPt.x, a.y - escortPt.y) - Math.hypot(b.x - escortPt.x, b.y - escortPt.y))[0];

                const chokeAngle = nearestChoke
                    ? Math.atan2(nearestChoke.y - escortPt.y, nearestChoke.x - escortPt.x)
                    : Math.atan2(walkableDrop.y - escortPt.y, walkableDrop.x - escortPt.x);

                desiredLookAngle = clearGaze ??
                    (susSpot ? Math.atan2(susSpot.y - bot.y, susSpot.x - bot.x) : chokeAngle);

                if (distToBomb <= 240 && Math.hypot(escortPt.x - bot.x, escortPt.y - bot.y) <= 10) {
                    wantsToHoldPosition = true;
                    bot.isHoldingCrossfire = true;
                }
            }
        } else {
            bot.c4ClearTimer = 0;
            if (bot.team === "CT" && c4State.ctSeenDropped) {
                const sortedCTs = world.livingCT.slice().sort((a, b) =>
                    Math.hypot(c4State.dropX - a.x, c4State.dropY - a.y) -
                    Math.hypot(c4State.dropX - b.x, c4State.dropY - b.y)
                );
                const guardRank = sortedCTs.indexOf(bot);

                // If a teammate just died nearby, yield to Section 6D for an immediate trade-frag swing
                const hasNearbyTrade = Boolean(
                    bot.tradeTarget && !bot.tradeTarget.isDead && (bot.tradeTimer || 0) > 0 &&
                    Math.hypot(bot.tradeTarget.x - bot.x, bot.tradeTarget.y - bot.y) <= 460
                );

                if ((activeCallerRole === "DROP_C4_GUARD" || (guardRank !== -1 && guardRank < 2)) && !hasNearbyTrade) {
                    const otherGuards = sortedCTs.slice(0, 2).filter(m => m && m !== bot && !m.isDead);
                    const ctDeathZones = world.tacticalIntel?.deathZones?.CT || [];

                    // 1. Check live nearby threats around the dropped C4 (shared intel, distress calls & local/squad audio)
                    let nearbyThreat = null;
                    let threatSupportMate = null;
                    let bestThreatScore = -Infinity;

                    const considerDropThreat = (tx, ty, priority, mate = null) => {
                        const dBomb = Math.hypot(tx - c4State.dropX, ty - c4State.dropY);
                        const dBot = Math.hypot(tx - bot.x, ty - bot.y);
                        if (dBomb > 680 && dBot > 540) return;
                        const score = priority - dBot * 0.25;
                        if (score > bestThreatScore) {
                            bestThreatScore = score;
                            nearbyThreat = { x: tx, y: ty };
                            threatSupportMate = mate;
                        }
                    };

                    for (const id in (world.sharedEnemyIntelCT || {})) {
                        const intel = world.sharedEnemyIntelCT[id];
                        if (!intel || !intel.enemy || intel.enemy.isDead || intel.isSpotCleared) continue;
                        if ((world.gameTime - intel.time) > 4.5) continue;
                        const ix = intel.x !== undefined ? intel.x : intel.enemy.x;
                        const iy = intel.y !== undefined ? intel.y : intel.enemy.y;
                        considerDropThreat(ix, iy, 220, (intel.spotter && !intel.spotter.isDead) ? intel.spotter : null);
                    }

                    for (let i = 0; i < (world.squadHelpSignals || []).length; i++) {
                        const sig = world.squadHelpSignals[i];
                        if (!sig || sig.team !== "CT" || (world.gameTime - sig.time) > 4.0) continue;
                        if (sig.targetEnemy && sig.targetEnemy.isDead) continue;
                        const pos = sig.approxPos || sig.enemyPos;
                        if (pos) {
                            considerDropThreat(pos.x, pos.y, 200, (sig.victim && !sig.victim.isDead) ? sig.victim : null);
                        }
                    }

                    for (let i = 0; i < world.livingCT.length; i++) {
                        const mate = world.livingCT[i];
                        if (!mate || mate.isDead || !mate.lastHeardSound) continue;
                        const s = mate.lastHeardSound;
                        if ((world.gameTime - s.time) >= 3.2) continue;
                        if (s.shooter && s.shooter.isDead) continue;
                        if (isHarmlessCourtyardMidSpam(bot, s.x, s.y, s.type)) continue;
                        const isGun = s.type === "firing_trace" || s.type === "visual";
                        considerDropThreat(s.x, s.y, isGun ? 185 : 155, mate !== bot ? mate : null);
                    }

                    bot.isFollowingPlanRoute = false;
                    bot.isPatrolling = false;
                    bot.isCrouching = false;

                    if (nearbyThreat) {
                        // Active nearby threat: take a wall-covered crossfire angle near the bomb and pre-aim the threat / corner seam
                        goalPriority = 78;
                        const hasDirectLOS = getMapLineOfSight(bot.x, bot.y, nearbyThreat.x, nearbyThreat.y);
                        const seamApex = !hasDirectLOS
                            ? getCornerPeekPrefireTarget(bot, nearbyThreat.x, nearbyThreat.y, 0, 0)
                            : null;
                        const watchAng = seamApex
                            ? Math.atan2(seamApex.y - bot.y, seamApex.x - bot.x)
                            : Math.atan2(nearbyThreat.y - bot.y, nearbyThreat.x - bot.x);

                        const crossPlan = findCrossfireSupportAngle(bot, nearbyThreat, threatSupportMate);
                        const useCross = crossPlan &&
                            Math.hypot(crossPlan.x - c4State.dropX, crossPlan.y - c4State.dropY) <= 360;
                        const rawCover = useCross
                            ? { x: crossPlan.x, y: crossPlan.y }
                            : findTacticalCover(bot, nearbyThreat.x, nearbyThreat.y);
                        const coverNearBomb = Math.hypot(rawCover.x - c4State.dropX, rawCover.y - c4State.dropY) <= 360;
                        const holdPt = coverNearBomb
                            ? snapToWallHugPos(rawCover.x, rawCover.y, bot.radius, 1.8)
                            : (bot.c4GuardSpot ? { x: bot.c4GuardSpot.x, y: bot.c4GuardSpot.y } : { x: bot.x, y: bot.y });

                        bot.isWallHuggingHold = true;
                        desiredLookAngle = watchAng;

                        const guardThreatRes = resolveAnchorADHold(bot, holdPt, watchAng, dt, 24, hasDirectLOS);
                        destinationPos = guardThreatRes.dest;
                        wantsToHoldPosition = guardThreatRes.hold;
                        bot.isADPeeking = guardThreatRes.isADPeeking;
                        bot.isHoldingCrossfire = guardThreatRes.hold || guardThreatRes.isADPeeking;
                        if (bot.getEquippedKey() === "AWP" && wantsToHoldPosition && hasAWPScopeLineClearance(bot, watchAng)) {
                            bot.isScoped = true;
                            bot.scopeLevel = 1;
                        }
                    } else {
                        // Calm dropped-bomb guard: hold a wall-covered crossfire angle watching the bomb & incoming T-side chokes
                        goalPriority = 70;
                        const bombMoved = !bot.c4GuardSpot ||
                            Math.hypot(bot.c4GuardSpot.bombX - c4State.dropX, bot.c4GuardSpot.bombY - c4State.dropY) > 40;
                        const spotInFire = bot.c4GuardSpot && world.firePatches.some(f =>
                            f.life > 0.5 && Math.hypot(f.x - bot.c4GuardSpot.x, f.y - bot.c4GuardSpot.y) < f.radius + 50
                        );
                        const crowdedByOther = bot.c4GuardSpot && otherGuards.some(m =>
                            (m.id || 0) < (bot.id || 0) &&
                            Math.hypot(m.x - bot.c4GuardSpot.x, m.y - bot.c4GuardSpot.y) < 145
                        );

                        if (bombMoved || spotInFire || crowdedByOther ||
                            bot.lastKillRepositionCount !== (bot.kills || 0) ||
                            world.gameTime >= (bot.c4GuardSpot.expiresAt || 0)) {
                            let bestGuard = null;
                            let bestScore = -Infinity;
                            const baseSector = guardRank === 0 ? 0 : Math.PI;

                            for (let k = 0; k < 16; k++) {
                                const ang = baseSector + (k * Math.PI / 8) + (rnd() - 0.5) * 0.25;
                                const rad = 155 + (k % 3) * 48;
                                const cand = snapToWallHugPos(
                                    c4State.dropX + Math.cos(ang) * rad,
                                    c4State.dropY + Math.sin(ang) * rad,
                                    bot.radius,
                                    1.8
                                );
                                if (checkWallCollision(cand.x, cand.y, bot.radius + 1.5)) continue;
                                const dBomb = Math.hypot(cand.x - c4State.dropX, cand.y - c4State.dropY);
                                if (dBomb < 115 || dBomb > 340) continue;
                                if (!getMapLineOfSight(cand.x, cand.y, c4State.dropX, c4State.dropY)) continue;
                                if (world.firePatches.some(f => f.life > 0.5 && Math.hypot(f.x - cand.x, f.y - cand.y) < f.radius + 50)) continue;
                                if (ctDeathZones.some(dz => !dz.cleared && world.gameTime < dz.expiresAt &&
                                    Math.hypot(dz.x - cand.x, dz.y - cand.y) < 165)) continue;

                                let score = -Math.hypot(cand.x - bot.x, cand.y - bot.y) * 0.14 + (rnd() - 0.5) * 24;
                                if (hasWallCoverNearby(cand.x, cand.y, 34)) score += 95;

                                const candBombAng = Math.atan2(cand.y - c4State.dropY, cand.x - c4State.dropX);
                                for (let o = 0; o < otherGuards.length; o++) {
                                    const otherPos = otherGuards[o].c4GuardSpot || otherGuards[o];
                                    const dOther = Math.hypot(cand.x - otherPos.x, cand.y - otherPos.y);
                                    if (dOther < 155) {
                                        score -= 420 + (155 - dOther) * 3.0;
                                    } else {
                                        const otherBombAng = Math.atan2(otherPos.y - c4State.dropY, otherPos.x - c4State.dropX);
                                        if (Math.abs(normalizeAngle(candBombAng - otherBombAng)) >= (65 * Math.PI / 180)) {
                                            score += 85;
                                        }
                                    }
                                }

                                if (score > bestScore) {
                                    bestScore = score;
                                    bestGuard = cand;
                                }
                            }

                            const chosenPt = bestGuard || snapToWalkablePos(
                                c4State.dropX + Math.cos(baseSector) * 195,
                                c4State.dropY + Math.sin(baseSector) * 195,
                                bot.radius + 4
                            );
                            bot.lastKillRepositionCount = bot.kills || 0;
                            bot.c4GuardSpot = {
                                x: chosenPt.x,
                                y: chosenPt.y,
                                bombX: c4State.dropX,
                                bombY: c4State.dropY,
                                expiresAt: world.gameTime + (6.5 + rnd() * 3.5)
                            };
                        }

                        const guardPt = { x: bot.c4GuardSpot.x, y: bot.c4GuardSpot.y };
                        const distToGuard = Math.hypot(guardPt.x - bot.x, guardPt.y - bot.y);

                        // Choose an incoming T-side choke corner or the dropped bomb to watch
                        const incomingChoke = TACTICAL_CORNERS
                            .filter(c => {
                                const d = Math.hypot(c.x - guardPt.x, c.y - guardPt.y);
                                return d >= 90 && d <= 460 && getMapLineOfSight(guardPt.x, guardPt.y, c.x, c.y);
                            })
                            .sort((a, b) => {
                                const aBias = a.x <= c4State.dropX + 120 ? -90 : 0;
                                const bBias = b.x <= c4State.dropX + 120 ? -90 : 0;
                                return (Math.hypot(a.x - c4State.dropX, a.y - c4State.dropY) + aBias) -
                                    (Math.hypot(b.x - c4State.dropX, b.y - c4State.dropY) + bBias);
                            })[0];

                        const bombWatchAng = Math.atan2(c4State.dropY - bot.y, c4State.dropX - bot.x);
                        const chokeWatchAng = incomingChoke
                            ? Math.atan2(incomingChoke.y - bot.y, incomingChoke.x - bot.x)
                            : bombWatchAng;
                        const activeGaze = getActiveGazeHoldAngle(bot);
                        const susSpot = getRelevantSuspiciousSpot(bot);

                        if (distToGuard > 28) {
                            destinationPos = guardPt;
                            desiredLookAngle = activeGaze ??
                                (susSpot ? Math.atan2(susSpot.y - bot.y, susSpot.x - bot.x) : getForwardCornerPreAimAngle(bot, guardPt.x, guardPt.y));
                        } else {
                            // Alternate smoothly between watching the dropped bomb and the nearest incoming T choke
                            const watchPrimary = (Math.floor(world.gameTime / 2.2) + guardRank) % 2 === 0
                                ? chokeWatchAng
                                : bombWatchAng;
                            const holdAim = activeGaze ??
                                (susSpot ? Math.atan2(susSpot.y - bot.y, susSpot.x - bot.x) : watchPrimary);

                            bot.isWallHuggingHold = true;
                            bot.isHoldingCrossfire = true;
                            desiredLookAngle = holdAim;

                            if (bot.getEquippedKey() === "AWP") {
                                destinationPos = guardPt;
                                wantsToHoldPosition = true;
                                if (hasAWPScopeLineClearance(bot, holdAim)) {
                                    bot.isScoped = true;
                                    bot.scopeLevel = 1;
                                }
                            } else {
                                bot.isADPeeking = true;
                                destinationPos = getDefenseADStrafeDest(bot, guardPt, bombWatchAng, dt, 18, false);
                                wantsToHoldPosition = false;
                            }
                        }
                    }
                }
            }
        }
    } else {
        bot.c4ClearTimer = 0;
        bot.c4EscortHoldTimer = 0;
    }

    // Approachability check for nearby unsmoked gunfire vs. distant or smoke-obscured chases
    const freshLocalGunfire = bot.lastHeardSound &&
        (world.gameTime - bot.lastHeardSound.time < 1.6) &&
        (bot.lastHeardSound.type === "firing_trace" || bot.lastHeardSound.type === "visual") &&
        Math.hypot(bot.lastHeardSound.x - bot.x, bot.lastHeardSound.y - bot.y) <= 520;
    const freshLocalShotDist = freshLocalGunfire
        ? Math.hypot(bot.lastHeardSound.x - bot.x, bot.lastHeardSound.y - bot.y)
        : Infinity;
    const freshLocalShotExposed = Boolean(
        freshLocalGunfire &&
        !isInsideSmoke(bot.lastHeardSound.x, bot.lastHeardSound.y, 12) &&
        getMapLineOfSight(bot.x, bot.y, bot.lastHeardSound.x, bot.lastHeardSound.y)
    );
    const isMoreApproachableLocalShot = (chasePos) => {
        if (!freshLocalGunfire) return false;
        const chaseDist = Math.hypot(chasePos.x - bot.x, chasePos.y - bot.y);
        const chaseInSmoke = isInsideSmoke(chasePos.x, chasePos.y, 12) ||
            isSegmentObscuredBySmoke(bot.x, bot.y, chasePos.x, chasePos.y);
        return (freshLocalShotExposed && chaseInSmoke) || (freshLocalShotDist + 135 < chaseDist);
    };

    // 6D. Synchronized 2-Bot Squad Trade-Frag Swing (Priority 82) & Vulnerable Enemy Push (Priority 75)
    const isPassiveDefender = (bot.team === "CT" && !c4State.isPlanted) || (bot.team === "T" && c4State.isPlanted);
    const tradeDist = bot.tradeTarget ? Math.hypot(bot.tradeTarget.x - bot.x, bot.tradeTarget.y - bot.y) : Infinity;
    const tradePlantRect = c4State.plantSite === "B" ? MAP.siteB : MAP.siteA;
    const isTPostPlantInSiteTrade = Boolean(
        c4State.isPlanted &&
        bot.team === "T" &&
        bot.tradeTarget &&
        (isInsideExpandedSite(bot.tradeTarget.x, bot.tradeTarget.y, tradePlantRect) ||
            Math.hypot(bot.tradeTarget.x - c4State.plantX, bot.tradeTarget.y - c4State.plantY) <= 440) &&
        tradeDist <= 340
    );
    const tradeRoleGene = getBotRoleGenes(bot);
    const tradeDisc = (tradeRoleGene && Number.isFinite(tradeRoleGene.tradeDiscipline)) ? tradeRoleGene.tradeDiscipline : 0.72;
    const passiveTradeRange = Math.round(255 + tradeDisc * 95);
    const callerBlocksTrade = activeCallerRole === "FALL_BACK_WAIT" ||
        activeCallerRole === "RETREAT_DISENGAGE" ||
        activeCallerRole === "ROTATE_OPEN_SITE" ||
        (ctCallerLockedAnchor && tradeDist > 320) ||
        (activeCallerRole === "COLLAPSE_HELP" && tradeDist > 280);
    const allowTradeSwing = !callerBlocksTrade && (!isPassiveDefender ||
        ((c4State.isPlanted && bot.team === "T") ? isTPostPlantInSiteTrade : tradeDist <= passiveTradeRange));

    if (!destinationPos && !isUnarmedC4Carrier && !isSoloTClutch && !isTClockUnder20s &&
        allowTradeSwing &&
        bot.tradeTarget && !bot.tradeTarget.isDead && bot.tradeTimer > 0 &&
        !isMoreApproachableLocalShot({ x: bot.tradeTarget.x, y: bot.tradeTarget.y }) &&
        !isBeyondOverchaseTether(bot, { x: bot.tradeTarget.x, y: bot.tradeTarget.y })) {
        const killer = bot.tradeTarget;

        // Post-plant Ts take an immediate short trade peek/crossfire (<= 270px) without chasing off-site
        if (c4State.isPlanted && bot.team === "T") {
            const tradePeek = getImmediateSiteSupportPeek(bot, killer, 270);
            const crossTrade = !tradePeek ? findCrossfireSupportAngle(bot, { x: killer.x, y: killer.y }, bot.tradeDeathPos) : null;
            const validCrossTrade = crossTrade &&
                Math.hypot(crossTrade.x - bot.x, crossTrade.y - bot.y) <= 260 &&
                Math.hypot(crossTrade.x - c4State.plantX, crossTrade.y - c4State.plantY) <= 680;

            if (tradePeek) {
                goalPriority = 82;
                bot.isPatrolling = false;
                bot.isFollowingPlanRoute = false;
                bot.isPostPlantSupportSwing = !tradePeek.hold;
                desiredLookAngle = tradePeek.lookAngle;
                bot.isHoldingCrossfire = true;
                if (tradePeek.hold && bot.getEquippedKey() !== "AWP") {
                    destinationPos = getDefenseADStrafeDest(bot, tradePeek.dest, tradePeek.lookAngle, dt, 16, true);
                    wantsToHoldPosition = false;
                    bot.isADPeeking = true;
                } else {
                    destinationPos = tradePeek.dest;
                    wantsToHoldPosition = tradePeek.hold;
                    bot.isHoldingSiteGuard = tradePeek.hold;
                }
            } else if (validCrossTrade) {
                goalPriority = 82;
                bot.isPatrolling = false;
                bot.isFollowingPlanRoute = false;
                bot.isPostPlantSupportSwing = true;
                destinationPos = { x: crossTrade.x, y: crossTrade.y };
                desiredLookAngle = crossTrade.lookAngle;
                wantsToHoldPosition = false;
            }
        }
    }

    const isCloseTTrade = bot.team === "T" && tradeDist <= (isTPlantPriority ? 260 : 460);
    const localShotIsSameKiller = Boolean(bot.lastHeardSound?.shooter && bot.lastHeardSound.shooter === bot.tradeTarget);
    const tradeBlocksPlantSite = !isTPlantPriority || (
        bot.tradeTarget && tTargetSiteRect &&
        (isInsideExpandedSite(bot.tradeTarget.x, bot.tradeTarget.y, tTargetSiteRect) ||
            Math.hypot(bot.tradeTarget.x - tTargetSiteRect.safeSpot.x, bot.tradeTarget.y - tTargetSiteRect.safeSpot.y) <= 460)
    );
    if (!destinationPos && !isUnarmedC4Carrier && !isTDisengaging && !isSoloTClutch && !isTClockUnder20s &&
        allowTradeSwing && tradeBlocksPlantSite &&
        !(c4State.isPlanted && bot.team === "T") &&
        bot.tradeTarget && !bot.tradeTarget.isDead && bot.tradeTimer > 0 &&
        (isCloseTTrade || !isTSideLaneDistraction(bot, { x: bot.tradeTarget.x, y: bot.tradeTarget.y })) &&
        (localShotIsSameKiller || !isMoreApproachableLocalShot({ x: bot.tradeTarget.x, y: bot.tradeTarget.y })) &&
        (isCloseTTrade || !isBeyondOverchaseTether(bot, { x: bot.tradeTarget.x, y: bot.tradeTarget.y }))) {
        const killer = bot.tradeTarget;
        const roleIdx = bot.tradeRoleIndex || 0;
        const partner = (bot.tradePartner && !bot.tradePartner.isDead && bot.tradePartner.tradeTarget === killer && (bot.tradePartner.tradeTimer || 0) > 0)
            ? bot.tradePartner
            : null;

        goalPriority = 82;
        bot.isPatrolling = false;
        bot.isFollowingPlanRoute = false;

        const toKillerAng = Math.atan2(killer.y - bot.y, killer.x - bot.x);
        const cornerApex = getCornerPeekPrefireTarget(bot, killer.x, killer.y, killer.vx || 0, killer.vy || 0);
        const stagingPt = cornerApex || bot.tradeDeathPos || { x: killer.x, y: killer.y };
        const hasDirectLOS = getMapLineOfSight(bot.x, bot.y, killer.x, killer.y);
        const distToStage = Math.hypot(stagingPt.x - bot.x, stagingPt.y - bot.y);
        const partnerDistToStage = partner ? Math.hypot(stagingPt.x - partner.x, stagingPt.y - partner.y) : 0;
        const tradeElapsed = world.gameTime - (bot.tradeStartTime || world.gameTime);

        // Shared TRADE_SWING_NOW beat: trigger simultaneous swing when partner arrives, evolved sync wait passes, or LOS opens
        const maxTradeSyncWait = 0.22 + tradeDisc * 0.26;
        const tradeSwingNow = !partner ||
            hasDirectLOS ||
            Boolean(partner.targetEnemy) ||
            partnerDistToStage <= 90 ||
            tradeElapsed >= maxTradeSyncWait;

        const teammateJustDiedInDoor = !hasDirectLOS && bot.tradeDeathPos &&
            Math.hypot(bot.tradeDeathPos.x - stagingPt.x, bot.tradeDeathPos.y - stagingPt.y) < 130;

        if (teammateJustDiedInDoor && roleIdx === 1) {
            // Second trader takes a distinct off-angle/exit rather than funneling behind the first victim
            const altOffAngle = findCrossfireSupportAngle(bot, { x: killer.x, y: killer.y }, bot.tradeDeathPos);
            if (altOffAngle) {
                destinationPos = { x: altOffAngle.x, y: altOffAngle.y };
                desiredLookAngle = altOffAngle.lookAngle;
            } else {
                const holdEdge = snapToWallHugPos(
                    stagingPt.x - Math.cos(toKillerAng) * 36,
                    stagingPt.y - Math.sin(toKillerAng) * 36,
                    bot.radius,
                    10.0
                );
                destinationPos = holdEdge;
                wantsToHoldPosition = Math.hypot(holdEdge.x - bot.x, holdEdge.y - bot.y) <= 14;
                desiredLookAngle = cornerApex
                    ? Math.atan2(cornerApex.y - bot.y, cornerApex.x - bot.x)
                    : toKillerAng;
            }
        } else if (!tradeSwingNow && roleIdx === 0 && distToStage <= 55) {
            // Point Man #1 stages briefly at the corner edge so both traders swing together
            const holdEdge = snapToWallHugPos(
                stagingPt.x - Math.cos(toKillerAng) * 36,
                stagingPt.y - Math.sin(toKillerAng) * 36,
                bot.radius,
                10.0
            );
            destinationPos = holdEdge;
            wantsToHoldPosition = Math.hypot(holdEdge.x - bot.x, holdEdge.y - bot.y) <= 14;
            desiredLookAngle = cornerApex
                ? Math.atan2(cornerApex.y - bot.y, cornerApex.x - bot.x)
                : toKillerAng;
        } else {
            const inTightTradeLane = isTightCorridorAround(bot.x, bot.y, toKillerAng, bot.radius || TORSO_RADIUS);
            if (roleIdx === 1 && !inTightTradeLane) {
                // Open area: Trader #2 takes a 52px wider crossfire offset so the killer faces two angles at once
                const sideSign = (bot.id % 2 === 0) ? 1 : -1;
                const perpAng = toKillerAng + sideSign * (Math.PI / 2);
                const wideSwing = snapToWalkablePos(
                    killer.x + Math.cos(perpAng) * 52,
                    killer.y + Math.sin(perpAng) * 52,
                    bot.radius + 4
                );
                destinationPos = (!checkWallCollision(wideSwing.x, wideSwing.y, bot.radius + 4) &&
                    getMapLineOfSight(wideSwing.x, wideSwing.y, killer.x, killer.y))
                    ? wideSwing
                    : { x: killer.x, y: killer.y };
            } else if (roleIdx === 0 && inTightTradeLane) {
                // Narrow tunnel: Trader #1 swings 45px deeper past the killer to pull crosshair while Trader #2 follows
                const deepSwing = snapToWalkablePos(
                    killer.x + Math.cos(toKillerAng) * 45,
                    killer.y + Math.sin(toKillerAng) * 45,
                    bot.radius + 4
                );
                destinationPos = (!checkWallCollision(deepSwing.x, deepSwing.y, bot.radius + 4) &&
                    getMapLineOfSight(killer.x, killer.y, deepSwing.x, deepSwing.y))
                    ? deepSwing
                    : { x: killer.x, y: killer.y };
            } else {
                destinationPos = { x: killer.x, y: killer.y };
            }
            desiredLookAngle = cornerApex && !hasDirectLOS
                ? Math.atan2(cornerApex.y - bot.y, cornerApex.x - bot.x)
                : toKillerAng;
        }
    }

    const vulnIsAWP = Boolean(
        bot.vulnerableTarget?.target && !bot.vulnerableTarget.target.isDead &&
        (bot.vulnerableTarget.target.primaryKey === "AWP" || bot.vulnerableTarget.target.getEquippedKey?.() === "AWP")
    );
    if (!destinationPos && !inUrgentCallerDirective && (!isPassiveDefender || (bot.team === "CT" && vulnIsAWP)) && !isUnarmedC4Carrier && !isTDisengaging && !isTPlantPriority && !isSoloTClutch && !isTClockUnder20s &&
        bot.vulnerableTarget && !bot.vulnerableTarget.target.isDead) {
        const vTarget = bot.vulnerableTarget.target;
        const vDist = Math.hypot(vTarget.x - bot.x, vTarget.y - bot.y);
        if (vDist < (vulnIsAWP ? 850 : 550) &&
            !isTSideLaneDistraction(bot, { x: vTarget.x, y: vTarget.y }) &&
            !isMoreApproachableLocalShot({ x: vTarget.x, y: vTarget.y }) &&
            !isBeyondOverchaseTether(bot, { x: vTarget.x, y: vTarget.y })) {
            goalPriority = 75;
            bot.isPatrolling = false;
            bot.isHoldingCrossfire = false;
            destinationPos = { x: vTarget.x, y: vTarget.y };
            desiredLookAngle = Math.atan2(vTarget.y - bot.y, vTarget.x - bot.x);
        }
    }

    // 6E. Dynamic Squad Coordinator Orders (yield passive/static orders to active Caller directives in 6F-0 / 6F-0T)
    const callerOverridesPassiveOrder = Boolean(bot.tacticalOrder && (inUrgentCallerDirective || ctCallerLockedAnchor));
    const skipOffSiteOrderForPlant = Boolean(
        isTPlantPriority &&
        bot.tacticalOrder &&
        ["FLANK_PINCH", "SUPPRESS_COVER", "PROBE_PREFIRE", "CONTAIN_UTILITY"].includes(bot.tacticalOrder.role) &&
        (!bot.tacticalOrder.focusPos || !tTargetSiteRect ||
            Math.hypot(bot.tacticalOrder.focusPos.x - tTargetSiteRect.safeSpot.x, bot.tacticalOrder.focusPos.y - tTargetSiteRect.safeSpot.y) > 460)
    );
    if (!destinationPos && !isUnarmedC4Carrier && !skipOffSiteOrderForPlant && !callerOverridesPassiveOrder && bot.tacticalOrder && world.gameTime < bot.tacticalOrder.expiresAt) {
        const order = bot.tacticalOrder;

        if (order.role === "SITE_PLANT_ESCORT") {
            bot.tacticalOrder = null;
        } else if (order.role === "DEAD_AREA_UTILITY" && order.focusPos && !isUnarmedC4Carrier) {
            if (isSectorRecentlyCleared("T", order.focusPos.x, order.focusPos.y, 125)) {
                bot.tacticalOrder = null;
            } else {
                const threwSafeUtil = tryAreaEffectUtilityOnSpot(bot, order.focusPos, Boolean(order.preferScreenSmoke));
                if (threwSafeUtil) {
                    bot.tacticalOrder = null;
                    brakeBot(bot, dt);
                    return;
                }
                // If stepping into cover first, yield cleanly to utilityCoverRetreat; otherwise release so bot keeps moving
                if (bot.utilityCoverRetreat) {
                    goalPriority = 86;
                    destinationPos = { x: bot.utilityCoverRetreat.x, y: bot.utilityCoverRetreat.y };
                    desiredLookAngle = Math.atan2(order.focusPos.y - bot.y, order.focusPos.x - bot.x);
                } else {
                    bot.deadAreaUtilCooldown = world.gameTime + 2.5;
                    bot.tacticalOrder = null;
                }
            }
        } else if (order.role === "DEAD_AREA_PINCH" && order.focusPos && order.targetPos && !isUnarmedC4Carrier) {
            const areaClearedNow = isSectorRecentlyCleared("T", order.focusPos.x, order.focusPos.y, 125) || (
                isPointVisibleToBot(bot, order.focusPos.x, order.focusPos.y) &&
                !world.livingCT.some(c => !c.isDead && Math.hypot(c.x - order.focusPos.x, c.y - order.focusPos.y) < 140)
            );
            if (areaClearedNow) {
                recordClearedSector("T", order.focusPos.x, order.focusPos.y, 8.0);
                bot.tacticalOrder = null;
            } else {
                goalPriority = 80;
                bot.isPatrolling = false;
                bot.isFollowingPlanRoute = false;

                const flashWin = getFriendlyFlashWindow(bot, order.focusPos.x, order.focusPos.y);
                const utilAlly = world.livingT.find(m => m && !m.isDead && m.id === order.utilityPartnerId);
                const utilStillPrepping = Boolean(
                    utilAlly && (
                        utilAlly.pendingUtilityThrow ||
                        utilAlly.tacticalOrder?.role === "DEAD_AREA_UTILITY"
                    )
                );
                const fireFlushedArea = world.firePatches.some(f =>
                    f.life > 0.6 && Math.hypot(f.x - order.focusPos.x, f.y - order.focusPos.y) <= f.radius + 75
                );
                const swingNow = flashWin === "SWING_NOW" || fireFlushedArea ||
                    (!utilStillPrepping && flashWin !== "WAIT_FOR_POP") ||
                    world.gameTime >= (order.syncReadyAt || 0);

                desiredLookAngle = Math.atan2(order.focusPos.y - bot.y, order.focusPos.x - bot.x);
                bot.spotPeekPreAimUntil = world.gameTime + 0.55;

                if (!swingNow && order.stagePos) {
                    const stageAnchor = snapToWallHugPos(order.stagePos.x, order.stagePos.y, bot.radius, 1.8);
                    destinationPos = stageAnchor;
                    if (Math.hypot(stageAnchor.x - bot.x, stageAnchor.y - bot.y) <= 20) {
                        wantsToHoldPosition = true;
                        bot.isHoldingCrossfire = true;
                        bot.isWallHuggingHold = true;
                    }
                } else {
                    destinationPos = order.targetPos;
                    bot.isSilentWalking = false;
                    if (Math.hypot(order.targetPos.x - bot.x, order.targetPos.y - bot.y) <= 26) {
                        recordClearedSector("T", order.focusPos.x, order.focusPos.y, 8.0);
                        bot.tacticalOrder = null;
                    }
                }
            }
        } else if (order.role === "PROBE_PREFIRE" && getDifficultyConfig().allowPrefire && order.focusPos && !isUnarmedC4Carrier) {
            const distFocus = Math.hypot(order.focusPos.x - bot.x, order.focusPos.y - bot.y);
            const sectorAlreadyCleared = isSectorRecentlyCleared(bot.team, order.focusPos.x, order.focusPos.y, 120);
            const minPrefireTime = bot.team === "T" ? 3.5 : 8.5;
            const maxPrefireRange = bot.team === "T" ? 480 : 420;

            if (!sectorAlreadyCleared && roundElapsed >= minPrefireTime && distFocus <= maxPrefireRange && !bot.isSilentWalking) {
                goalPriority = 68;
                bot.isPatrolling = false;
                const focusAng = Math.atan2(order.focusPos.y - bot.y, order.focusPos.x - bot.x);
                desiredLookAngle = focusAng;

                // Pre-plant T attackers fire probe bursts on the move toward site rather than standing still
                if (bot.team === "T" && !c4State.isPlanted) {
                    const siteRect = bot.assignedSite === "B" ? MAP.siteB : MAP.siteA;
                    destinationPos = { x: siteRect.safeSpot.x, y: siteRect.safeSpot.y };
                } else {
                    destinationPos = { x: bot.x, y: bot.y };
                    wantsToHoldPosition = true;
                }

                const wep = bot.getWeapon();
                const hasSight = getMapLineOfSight(bot.x, bot.y, order.focusPos.x, order.focusPos.y);
                const canWallbangWithin3s = canBulletPenetrateTo(bot.x, bot.y, order.focusPos.x, order.focusPos.y, wep.piercingPower) &&
                    (distFocus / Math.max(190, wep.speed || 1600)) <= 3.0;
                const prefireCooldown = bot.team === "T" ? 2.2 : 3.5;

                if (wep.category !== "sniper" && wep.category !== "knife" && wep.category !== "grenade" &&
                    bot.getCurrentClip() > 6 && (world.gameTime - (bot.lastPrefireTime || -99)) >= prefireCooldown &&
                    Math.abs(normalizeAngle(focusAng - bot.angle)) < 0.18 &&
                    (hasSight || canWallbangWithin3s)) {
                    bot.isPrefiringProbe = true;
                    performAttack(bot, order.focusPos.x, order.focusPos.y, false);
                    bot.isPrefiringProbe = false;
                    bot.lastPrefireTime = world.gameTime;
                }
            }
        } else if ((order.role === "SUPPRESS_COVER" || order.role === "CONTAIN_UTILITY") && order.focusPos && !isUnarmedC4Carrier) {
            const distFocus = Math.hypot(order.focusPos.x - bot.x, order.focusPos.y - bot.y);
            const sectorAlreadyCleared = isSectorRecentlyCleared(bot.team, order.focusPos.x, order.focusPos.y, 120);
            const minSuppressTime = bot.team === "T" ? 3.5 : 8.5;

            if (!sectorAlreadyCleared) {
                goalPriority = 72;
                bot.isPatrolling = false;
                const focusAng = Math.atan2(order.focusPos.y - bot.y, order.focusPos.x - bot.x);
                desiredLookAngle = focusAng;

                const threwAntiAWP = order.isAntiAWP && tryCounterAWPUtility(bot, order.focusPos);
                if (threwAntiAWP) {
                    bot.lastAntiAWPUtilTime = world.gameTime;
                    bot.tacticalOrder = null;
                } else if (getDifficultyConfig().allowPrefire && !tryExecuteTacticalUtility(bot, dt, null) && order.suppressFire && roundElapsed >= minSuppressTime && distFocus <= 480) {
                    const wep = bot.getWeapon();
                    const maxClip = wep.clip || 30;
                    const hasSight = getMapLineOfSight(bot.x, bot.y, order.focusPos.x, order.focusPos.y);
                    const canWallbangWithin3s = canBulletPenetrateTo(bot.x, bot.y, order.focusPos.x, order.focusPos.y, wep.piercingPower) &&
                        (distFocus / Math.max(190, wep.speed || 1600)) <= 3.0;

                    if (wep.category !== "sniper" && wep.category !== "knife" && wep.category !== "grenade" &&
                        bot.getCurrentClip() > Math.ceil(maxClip * 0.35) &&
                        Math.abs(normalizeAngle(focusAng - bot.angle)) < 0.20 &&
                        (hasSight || canWallbangWithin3s)) {
                        bot.isPrefiringProbe = true;
                        performAttack(bot, order.focusPos.x, order.focusPos.y, false);
                        bot.isPrefiringProbe = false;
                    }
                }

                if (order.role === "CONTAIN_UTILITY") {
                    if (order.avoidDryChase && !threwAntiAWP) {
                        // Cannot throw from here; release order immediately so the bot continues its route or rotation
                        bot.tacticalOrder = null;
                        goalPriority = 0;
                    } else if (order.isAntiAWP && order.targetPos) {
                        destinationPos = order.targetPos;
                    } else if (bot.team === "T" && !c4State.isPlanted) {
                        const siteRect = bot.assignedSite === "B" ? MAP.siteB : MAP.siteA;
                        destinationPos = { x: siteRect.safeSpot.x, y: siteRect.safeSpot.y };
                    } else {
                        destinationPos = { x: bot.x, y: bot.y };
                        wantsToHoldPosition = true;
                    }
                } else if (bot.team === "T" && !c4State.isPlanted && tMustTakeInitiative) {
                    // No teammate pushing ahead to capitalize on cover fire -> drop passive suppression and push site
                    bot.tacticalOrder = null;
                    goalPriority = 0;
                } else {
                    // SUPPRESS_COVER: anchor on a wall-hugged hold/crossfire spot so Priorities 6F/6G never override suppression
                    const baseAnchor = order.targetPos || { x: bot.x, y: bot.y };
                    const hasAnchorLOS = getMapLineOfSight(baseAnchor.x, baseAnchor.y, order.focusPos.x, order.focusPos.y);
                    const crossPlan = !hasAnchorLOS ? findCrossfireSupportAngle(bot, order.focusPos, null) : null;
                    const holdAnchor = crossPlan
                        ? snapToWallHugPos(crossPlan.x, crossPlan.y, bot.radius, 1.8)
                        : snapToWallHugPos(baseAnchor.x, baseAnchor.y, bot.radius, 1.8);

                    bot.isFollowingPlanRoute = false;
                    bot.isWallHuggingHold = true;
                    bot.isHoldingCrossfire = true;
                    if (Math.hypot(holdAnchor.x - bot.x, holdAnchor.y - bot.y) <= 24 && bot.getEquippedKey() !== "AWP") {
                        bot.isADPeeking = true;
                        destinationPos = getDefenseADStrafeDest(bot, holdAnchor, focusAng, dt, 16, true);
                    } else {
                        destinationPos = holdAnchor;
                        if (Math.hypot(holdAnchor.x - bot.x, holdAnchor.y - bot.y) <= 18) {
                            wantsToHoldPosition = true;
                        }
                    }
                }
            }
        } else if (order.role === "FLANK_PINCH" || order.role === "PREDICTED_CUTOFF") {
            if (bot.team === "T" && !c4State.isPlanted && order.targetPos &&
                Math.hypot(order.targetPos.x - bot.x, order.targetPos.y - bot.y) <= 32) {
                if (order.focusPos) recordClearedSector("T", order.focusPos.x, order.focusPos.y, 7.0);
                bot.tacticalOrder = null;
            } else {
                goalPriority = 72;
                bot.isPatrolling = false;
                bot.isFollowingPlanRoute = false;
                destinationPos = order.targetPos;
                desiredLookAngle = order.focusPos
                    ? Math.atan2(order.focusPos.y - bot.y, order.focusPos.x - bot.x)
                    : null;
            }
        } else if (order.role === "AWP_OVERWATCH") {
            goalPriority = 66;
            bot.isFollowingPlanRoute = false;
            bot.isPatrolling = false;
            destinationPos = order.targetPos;
            const distOw = Math.hypot(order.targetPos.x - bot.x, order.targetPos.y - bot.y);
            const lookAng = order.focusPos
                ? Math.atan2(order.focusPos.y - bot.y, order.focusPos.x - bot.x)
                : bot.angle;

            if (distOw <= 68) {
                if (hasAWPScopeLineClearance(bot, lookAng)) {
                    wantsToHoldPosition = true;
                    bot.isHoldingCrossfire = true;
                    bot.isScoped = true;
                    bot.scopeLevel = 1;
                } else if (!order.adjustedOnce && order.focusPos) {
                    order.adjustedOnce = true;
                    const clearSpot = findMultiAngleSupportPosition(bot, order.focusPos.x, order.focusPos.y, bot);
                    if (clearSpot && Math.hypot(clearSpot.x - order.targetPos.x, clearSpot.y - order.targetPos.y) > 20) {
                        order.targetPos = snapToWalkablePos(clearSpot.x, clearSpot.y, bot.radius + 4);
                        destinationPos = order.targetPos;
                    } else {
                        wantsToHoldPosition = true;
                        bot.isHoldingCrossfire = true;
                        bot.isScoped = false;
                    }
                } else {
                    wantsToHoldPosition = true;
                    bot.isHoldingCrossfire = true;
                    bot.isScoped = false;
                }
            }
            desiredLookAngle = lookAng;
        }
    }

    // (CT & T Caller directives execute at Priority 6B-CALLER above 6D & 6E so Caller always comes first)

    // 6F. Immediate Teammate Support & Hysteresis-Locked Tactical Responses (Priority 65 / 55)
    if (!destinationPos) {
        const freshCTIntel = bot.team === "CT"
            ? Object.values(world.sharedEnemyIntelCT).filter(
                intel => intel && intel.enemy && !intel.enemy.isDead && !intel.isSpotCleared && (world.gameTime - intel.time <= 4.5)
            )
            : [];
        const freshTIntel = bot.team === "T"
            ? Object.values(world.sharedEnemyIntelT || {}).filter(
                intel => intel && intel.enemy && !intel.enemy.isDead && !intel.isSpotCleared && (world.gameTime - intel.time <= 4.2)
            )
            : [];

        const hasUrgentSupportAlert = bot.team === "CT"
            ? (
                freshCTIntel.some(intel => (world.gameTime - intel.time) < 1.2) ||
                world.squadHelpSignals.some(s => s.team === "CT" && (world.gameTime - s.time) < 1.2 && (!s.targetEnemy || !s.targetEnemy.isDead))
            )
            : (
                freshTIntel.some(intel => (world.gameTime - intel.time) < 1.2 && Math.hypot(intel.x - bot.x, intel.y - bot.y) <= 580) ||
                world.squadHelpSignals.some(s => s.team === "T" && s.victim !== bot && (world.gameTime - s.time) < 1.4 &&
                    (!s.targetEnemy || !s.targetEnemy.isDead) &&
                    Math.hypot((s.approxPos || s.enemyPos).x - bot.x, (s.approxPos || s.enemyPos).y - bot.y) <= 560)
            );
        if (hasUrgentSupportAlert && bot.macroGoal && bot.macroGoal.type !== "SUPPORT") {
            bot.macroGoal = null;
        }

        const macroGoalDist = bot.macroGoal ? Math.hypot(bot.macroGoal.x - bot.x, bot.macroGoal.y - bot.y) : Infinity;
        const closerShotOverridesMacro = Boolean(
            bot.macroGoal &&
            isMoreApproachableLocalShot({ x: bot.macroGoal.x, y: bot.macroGoal.y })
        );

        // (ctCallerLockedAnchor is defined once at top of Priority 5 so 6D, 6E & 6F all honor it)

        if (bot.macroGoal && !isUnarmedC4Carrier && !isTPlantPriority && !isTDisengaging && !ctCallerLockedAnchor && !closerShotOverridesMacro && world.gameTime < bot.macroGoal.until && macroGoalDist > 45) {
            destinationPos = { x: bot.macroGoal.x, y: bot.macroGoal.y };
            desiredLookAngle = bot.macroGoal.lookAngle !== undefined ? bot.macroGoal.lookAngle : null;
        } else {
            bot.macroGoal = null;

            world.squadHelpSignals = world.squadHelpSignals.filter(
                s => (world.gameTime - s.time < 4.5) && (!s.targetEnemy || !s.targetEnemy.isDead)
            );
            const isTInGarden = bot.team === "T" && bot.x < 760 && bot.y > 460;
            const isTClockOrClutchUrgent = bot.team === "T" && !c4State.isPlanted &&
                (matchState.roundTimer <= 45.0 || world.livingT.length <= 3 || isTInGarden);
            const validSignals = world.squadHelpSignals.filter(s => {
                if (s.team !== bot.team) return false;
                if (bot.team === "CT") {
                    // Honor CT Caller's anti-fake ANCHOR_HOLD: only react to distress on our own assigned site
                    if (ctCallerLockedAnchor && s.engagementSite && s.engagementSite !== (bot.assignedCTStrat?.site || "A")) {
                        return false;
                    }
                    return shouldCTBotSupport(bot, s);
                }
                if (s.victim === bot || isUnarmedC4Carrier || isTDisengaging) return false;
                const sigPos = s.approxPos || s.enemyPos;
                if (isTPlantPriority && tTargetSiteRect &&
                    !isInsideExpandedSite(sigPos.x, sigPos.y, tTargetSiteRect) &&
                    Math.hypot(sigPos.x - tTargetSiteRect.safeSpot.x, sigPos.y - tTargetSiteRect.safeSpot.y) > 460) {
                    return false;
                }
                const dSig = Math.hypot(sigPos.x - bot.x, sigPos.y - bot.y);
                const isCloseFatalOrNearbyFight = (matchState.roundTimer || 0) > 20.0 &&
                    ((s.isFatalCall && dSig <= 560) || dSig <= 420);
                if (isCloseFatalOrNearbyFight) return true;
                if (isTClockOrClutchUrgent) return false;
                if (isTSideLaneDistraction(bot, sigPos)) return false;
                return true;
            });
            validSignals.sort((a, b) =>
                Math.hypot(a.enemyPos.x - bot.x, a.enemyPos.y - bot.y) -
                Math.hypot(b.enemyPos.x - bot.x, b.enemyPos.y - bot.y)
            );

            const activeDistress = validSignals[0];
            if (activeDistress) {
                goalPriority = 65;
                bot.isPatrolling = false;
                bot.isFollowingPlanRoute = false;

                const shooter = activeDistress.attacker;
                const shooterPos = (shooter && !shooter.isDead && (world.gameTime - (shooter.lastSpottedTime || -99) < 1.5))
                    ? { x: shooter.x, y: shooter.y }
                    : (activeDistress.approxPos || activeDistress.enemyPos);
                const allyPos = (activeDistress.victim && !activeDistress.victim.isDead)
                    ? { x: activeDistress.victim.x, y: activeDistress.victim.y }
                    : activeDistress.victimPos;

                const mySite = bot.assignedCTStrat?.site || "A";
                const isSameSiteAnchor = bot.team === "CT" &&
                    bot.hasReachedAssignedSite &&
                    (mySite === "A" || mySite === "B") &&
                    mySite === activeDistress.engagementSite;

                if (bot.team === "CT") {
                    const distressSite = shooterPos.y >= 1150 ? "B" : (shooterPos.y <= 780 ? "A" : null);
                    if (distressSite) commitCTSiteRotation(bot, distressSite, 12.0);
                }

                if (isSameSiteAnchor) {
                    // Outnumbered CT anchor kites/baits or fires suppressive pre-fire; otherwise uses pocket WASD cleanly (single tick)
                    const ctLinePlan = updateDefensiveLineResponse(bot, shooterPos, mySite, dt);
                    if (ctLinePlan) {
                        destinationPos = ctLinePlan.dest;
                        desiredLookAngle = ctLinePlan.lookAngle;
                        wantsToHoldPosition = ctLinePlan.hold;
                        bot.isADPeeking = Boolean(ctLinePlan.isADPeeking);
                        bot.isKitingRetreat = Boolean(ctLinePlan.isRetreating);
                        bot.isHoldingCrossfire = ctLinePlan.hold || bot.isADPeeking;
                        bot.isWallHuggingHold = ctLinePlan.mode === "KITE_BAIT" && !bot.isKitingRetreat;
                    } else {
                        const anchorControl = updateAreaControlZone(bot, mySite, dt);
                        const apex = getCornerPeekPrefireTarget(bot, shooterPos.x, shooterPos.y, 0, 0);
                        const lookAng = apex
                            ? Math.atan2(apex.y - bot.y, apex.x - bot.x)
                            : Math.atan2(shooterPos.y - bot.y, shooterPos.x - bot.x);
                        desiredLookAngle = lookAng;
                        if (anchorControl) {
                            destinationPos = anchorControl.dest;
                            wantsToHoldPosition = anchorControl.hold;
                            bot.isADPeeking = Boolean(anchorControl.isADPeeking);
                            bot.isHoldingCrossfire = anchorControl.hold || bot.isADPeeking;
                            bot.isWallHuggingHold = !anchorControl.isPeeking;
                        } else {
                            const rawCover = findTacticalCover(bot, shooterPos.x, shooterPos.y);
                            const huggedCover = snapToWallHugPos(rawCover.x, rawCover.y, bot.radius, 1.8);
                            bot.isWallHuggingHold = true;
                            if (Math.hypot(huggedCover.x - bot.x, huggedCover.y - bot.y) <= 28 && bot.getEquippedKey() !== "AWP") {
                                destinationPos = getDefenseADStrafeDest(bot, huggedCover, lookAng, dt, 15, false, shooterPos);
                                wantsToHoldPosition = false;
                                bot.isADPeeking = true;
                                bot.isHoldingCrossfire = true;
                            } else {
                                destinationPos = huggedCover;
                                wantsToHoldPosition = Math.hypot(huggedCover.x - bot.x, huggedCover.y - bot.y) <= 18;
                                bot.isHoldingCrossfire = true;
                            }
                        }
                    }
                } else {
                    const ctCoverStyle = (bot.team === "CT" && world.ctActiveTeamCall?.round === matchState.roundNumber)
                        ? (world.ctActiveTeamCall.coverStyle || 'CHOKE_UTIL_PINCH')
                        : 'CHOKE_UTIL_PINCH';
                    const targetSector = shooterPos.y >= 1150 ? "B" : (shooterPos.y <= 780 ? "A" : "MID");

                    // Evolved Where-to-Cover #1: CHOKE_UTIL_PINCH — throw counter-utility onto the T entry choke before pinching
                    if (bot.team === "CT" && ctCoverStyle === 'CHOKE_UTIL_PINCH' &&
                        bot.getEquippedKey() !== "AWP" && (bot.hasFlash || bot.hasMolotov || bot.hasHE || bot.hasSmoke)) {
                        if (tryAreaEffectUtilityOnSpot(bot, shooterPos, false)) {
                            brakeBot(bot, dt);
                            return;
                        }
                    }

                    // Evolved Where-to-Cover #2: DEEP_CROSSFIRE — take a site crossfire pocket to pair with the stalling anchor
                    const deepCrossPlan = (bot.team === "CT" && ctCoverStyle === 'DEEP_CROSSFIRE' && (targetSector === "A" || targetSector === "B"))
                        ? updateAreaControlZone(bot, targetSector, dt)
                        : null;

                    // Evolved Where-to-Cover #3: BACKSTAB_WRAP — Mid/flex rotator wraps behind the T execute when >=1 CT is already on site
                    const wantsBackstabWrap = bot.team === "CT" &&
                        ctCoverStyle === 'BACKSTAB_WRAP' &&
                        roundElapsed >= 8.0 &&
                        (mySite === "MID" || bot.archetype === "SUPPORT" || bot.archetype === "ENTRY") &&
                        world.livingCT.some(m => m && m !== bot && !m.isDead && m.assignedCTStrat?.site === targetSector);

                    const approachPlan = (!deepCrossPlan && !wantsBackstabWrap)
                        ? getCTMultiAngleApproachPlan(bot, shooterPos, dt)
                        : null;

                    if (deepCrossPlan) {
                        destinationPos = deepCrossPlan.dest;
                        desiredLookAngle = deepCrossPlan.lookAngle ?? Math.atan2(shooterPos.y - bot.y, shooterPos.x - bot.x);
                        wantsToHoldPosition = deepCrossPlan.hold;
                        bot.isADPeeking = Boolean(deepCrossPlan.isADPeeking);
                        bot.isHoldingCrossfire = deepCrossPlan.hold || bot.isADPeeking;
                        bot.macroGoal = { type: "SUPPORT", x: deepCrossPlan.dest.x, y: deepCrossPlan.dest.y, lookAngle: desiredLookAngle, until: world.gameTime + 1.8 };
                    } else if (wantsBackstabWrap) {
                        const wrapPt = findMultiAngleSupportPosition(bot, shooterPos.x, shooterPos.y, activeDistress.victim, (bot.id % 2 === 0 ? 1 : -1));
                        destinationPos = wrapPt;
                        desiredLookAngle = getForwardCornerPreAimAngle(bot, wrapPt.x, wrapPt.y) ??
                            Math.atan2(shooterPos.y - bot.y, shooterPos.x - bot.x);
                        bot.isHoldingCrossfire = false;
                        bot.macroGoal = { type: "SUPPORT", x: wrapPt.x, y: wrapPt.y, lookAngle: desiredLookAngle, until: world.gameTime + 2.2 };
                    } else if (approachPlan) {
                        destinationPos = approachPlan.dest;
                        desiredLookAngle = approachPlan.lookAngle;
                        wantsToHoldPosition = approachPlan.hold;
                        bot.isHoldingCrossfire = approachPlan.hold;
                        bot.macroGoal = { type: "SUPPORT", x: approachPlan.dest.x, y: approachPlan.dest.y, lookAngle: approachPlan.lookAngle, until: world.gameTime + 1.5 };
                    } else {
                        const crossfirePlan = findCrossfireSupportAngle(bot, shooterPos, allyPos);
                        const rawSupportPos = crossfirePlan
                            ? { x: crossfirePlan.x, y: crossfirePlan.y }
                            : findMultiAngleSupportPosition(bot, shooterPos.x, shooterPos.y, activeDistress.victim);
                        const supportPos = bot.team === "CT"
                            ? snapToWallHugPos(rawSupportPos.x, rawSupportPos.y, bot.radius, 1.8)
                            : rawSupportPos;

                        destinationPos = supportPos;
                        const distToEnemy = Math.hypot(shooterPos.x - bot.x, shooterPos.y - bot.y);
                        const lookAng = crossfirePlan
                            ? crossfirePlan.lookAngle
                            : (distToEnemy < 680 ? Math.atan2(shooterPos.y - bot.y, shooterPos.x - bot.x) : null);

                        if (bot.team === "CT" && Math.hypot(supportPos.x - bot.x, supportPos.y - bot.y) <= 22) {
                            wantsToHoldPosition = true;
                            bot.isHoldingCrossfire = true;
                            bot.isWallHuggingHold = true;
                        } else {
                            bot.isHoldingCrossfire = false;
                        }

                        bot.macroGoal = { type: "SUPPORT", x: supportPos.x, y: supportPos.y, lookAngle: lookAng, until: world.gameTime + 2.0 };
                        desiredLookAngle = lookAng;
                    }
                }
            }

            if (!destinationPos && bot.team === "CT" && freshCTIntel.length > 0) {
                freshCTIntel.sort((a, b) => {
                    const ax = a.x !== undefined ? a.x : a.enemy.x;
                    const ay = a.y !== undefined ? a.y : a.enemy.y;
                    const bx = b.x !== undefined ? b.x : b.enemy.x;
                    const by = b.y !== undefined ? b.y : b.enemy.y;
                    return Math.hypot(ax - bot.x, ay - bot.y) - Math.hypot(bx - bot.x, by - bot.y);
                });

                const primaryIntel = freshCTIntel[0];
                const intelX = primaryIntel.x !== undefined ? primaryIntel.x : primaryIntel.enemy.x;
                const intelY = primaryIntel.y !== undefined ? primaryIntel.y : primaryIntel.enemy.y;
                const distToSpotted = Math.hypot(intelX - bot.x, intelY - bot.y);
                const mySite = bot.assignedCTStrat?.site || "A";
                const targetSiteKey = intelY >= 1150 ? "B" : (intelY <= 780 ? "A" : null);
                const isSameSiteAnchor = bot.hasReachedAssignedSite &&
                    (mySite === "A" || mySite === "B") &&
                    mySite === targetSiteKey;

                const ctRotMode = getActiveCTCall()?.rotateDiscipline || 'STANDARD';
                const hasC4Intel = Boolean(primaryIntel.hasC4 || primaryIntel.enemy?.hasC4);
                const shouldRotateSupport = ctCallerLockedAnchor
                    ? false
                    : (ctRotMode === 'ANCHOR_LOCK'
                        ? (freshCTIntel.length >= 2 || hasC4Intel || mySite === "MID" || distToSpotted <= 480)
                        : (ctRotMode === 'FAST_ROTATE'
                            ? (freshCTIntel.length >= 1 || hasC4Intel || mySite === "MID" || distToSpotted <= 940)
                            : (freshCTIntel.length >= 2 || hasC4Intel || mySite === "MID" || distToSpotted <= 720)));
                if (shouldRotateSupport && !isSameSiteAnchor && mySite !== "MID" && roundElapsed <= 24.0) {
                    recordEnemyMacroObservation('T', 'FAST_ROTATE', targetSiteKey);
                }

                if (isSameSiteAnchor) {
                    // Outnumbered CT anchor kites/baits or fires suppressive pre-fire; otherwise uses pocket WASD cleanly (single tick)
                    goalPriority = 65;
                    bot.isPatrolling = false;
                    bot.isFollowingPlanRoute = false;
                    const intelPos = { x: intelX, y: intelY };
                    const ctLinePlan = updateDefensiveLineResponse(bot, intelPos, mySite, dt);
                    if (ctLinePlan) {
                        destinationPos = ctLinePlan.dest;
                        desiredLookAngle = ctLinePlan.lookAngle;
                        wantsToHoldPosition = ctLinePlan.hold;
                        bot.isADPeeking = Boolean(ctLinePlan.isADPeeking);
                        bot.isKitingRetreat = Boolean(ctLinePlan.isRetreating);
                        bot.isHoldingCrossfire = ctLinePlan.hold || bot.isADPeeking;
                        bot.isWallHuggingHold = ctLinePlan.mode === "KITE_BAIT" && !bot.isKitingRetreat;
                    } else {
                        const anchorControl = updateAreaControlZone(bot, mySite, dt);
                        const apex = getCornerPeekPrefireTarget(bot, intelX, intelY, 0, 0);
                        const lookAng = apex
                            ? Math.atan2(apex.y - bot.y, apex.x - bot.x)
                            : Math.atan2(intelY - bot.y, intelX - bot.x);
                        desiredLookAngle = lookAng;
                        if (anchorControl) {
                            destinationPos = anchorControl.dest;
                            wantsToHoldPosition = anchorControl.hold;
                            bot.isADPeeking = Boolean(anchorControl.isADPeeking);
                            bot.isHoldingCrossfire = anchorControl.hold || bot.isADPeeking;
                            bot.isWallHuggingHold = !anchorControl.isPeeking;
                        } else {
                            const rawCover = findTacticalCover(bot, intelX, intelY);
                            const huggedCover = snapToWallHugPos(rawCover.x, rawCover.y, bot.radius, 1.8);
                            bot.isWallHuggingHold = true;
                            if (Math.hypot(huggedCover.x - bot.x, huggedCover.y - bot.y) <= 28 && bot.getEquippedKey() !== "AWP") {
                                destinationPos = getDefenseADStrafeDest(bot, huggedCover, lookAng, dt, 15, false, intelPos);
                                wantsToHoldPosition = false;
                                bot.isADPeeking = true;
                                bot.isHoldingCrossfire = true;
                            } else {
                                destinationPos = huggedCover;
                                wantsToHoldPosition = Math.hypot(huggedCover.x - bot.x, huggedCover.y - bot.y) <= 18;
                                bot.isHoldingCrossfire = true;
                            }
                        }
                    }
                } else if (shouldRotateSupport) {
                    goalPriority = 65;
                    bot.isPatrolling = false;
                    bot.isFollowingPlanRoute = false;

                    const intelApproach = getCTMultiAngleApproachPlan(bot, { x: intelX, y: intelY }, dt);
                    if (intelApproach) {
                        destinationPos = intelApproach.dest;
                        desiredLookAngle = intelApproach.lookAngle;
                        wantsToHoldPosition = intelApproach.hold;
                        bot.isHoldingCrossfire = intelApproach.hold;
                        bot.macroGoal = { type: "SUPPORT", x: intelApproach.dest.x, y: intelApproach.dest.y, lookAngle: intelApproach.lookAngle, until: world.gameTime + 1.5 };
                    } else {
                        const holdZone = targetSiteKey || (mySite === "MID" ? "MID" : mySite);
                        if (targetSiteKey) {
                            commitCTSiteRotation(bot, targetSiteKey, 12.0);
                        }
                        const zoneControl = updateAreaControlZone(bot, holdZone, dt);
                        const lookAng = zoneControl
                            ? zoneControl.lookAngle
                            : (distToSpotted < 680 ? Math.atan2(intelY - bot.y, intelX - bot.x) : null);

                        if (zoneControl) {
                            destinationPos = zoneControl.dest;
                            wantsToHoldPosition = zoneControl.hold;
                            bot.isADPeeking = Boolean(zoneControl.isADPeeking);
                            bot.isHoldingCrossfire = zoneControl.hold || bot.isADPeeking;
                            bot.isWallHuggingHold = !zoneControl.isPeeking;
                            // Only latch macroGoal while still rotating from far away so arrived A-D holds never wall-hop
                            if (Math.hypot(zoneControl.dest.x - bot.x, zoneControl.dest.y - bot.y) > 95) {
                                bot.macroGoal = { type: "SUPPORT", x: zoneControl.dest.x, y: zoneControl.dest.y, lookAngle: lookAng, until: world.gameTime + 1.8 };
                            }
                        } else {
                            const rawSupportPos = findTacticalCover(bot, intelX, intelY);
                            const supportPos = snapToWallHugPos(rawSupportPos.x, rawSupportPos.y, bot.radius, 1.8);
                            destinationPos = supportPos;
                            if (Math.hypot(supportPos.x - bot.x, supportPos.y - bot.y) <= 22) {
                                wantsToHoldPosition = true;
                                bot.isHoldingCrossfire = true;
                                bot.isWallHuggingHold = true;
                            } else {
                                bot.isHoldingCrossfire = false;
                                bot.macroGoal = { type: "SUPPORT", x: supportPos.x, y: supportPos.y, lookAngle: lookAng, until: world.gameTime + 1.8 };
                            }
                        }
                        desiredLookAngle = lookAng;
                    }
                }
            }

            if (!destinationPos && bot.team === "T" && !c4State.isPlanted &&
                !isUnarmedC4Carrier && !isTDisengaging && !isTPlantPriority && !isSoloTClutch && !isTClockUnder20s && freshTIntel.length > 0) {
                const nearbyTIntel = freshTIntel
                    .filter(intel => {
                        const ix = intel.x !== undefined ? intel.x : intel.enemy.x;
                        const iy = intel.y !== undefined ? intel.y : intel.enemy.y;
                        return Math.hypot(ix - bot.x, iy - bot.y) <= 560;
                    })
                    .sort((a, b) => {
                        const ax = a.x !== undefined ? a.x : a.enemy.x;
                        const ay = a.y !== undefined ? a.y : a.enemy.y;
                        const bx = b.x !== undefined ? b.x : b.enemy.x;
                        const by = b.y !== undefined ? b.y : b.enemy.y;
                        return Math.hypot(ax - bot.x, ay - bot.y) - Math.hypot(bx - bot.x, by - bot.y);
                    });

                const primaryTIntel = nearbyTIntel[0];
                if (primaryTIntel) {
                    const ix = primaryTIntel.x !== undefined ? primaryTIntel.x : primaryTIntel.enemy.x;
                    const iy = primaryTIntel.y !== undefined ? primaryTIntel.y : primaryTIntel.enemy.y;
                    const spotter = (primaryTIntel.spotter && !primaryTIntel.spotter.isDead) ? primaryTIntel.spotter : null;
                    const corridorPlan = getCTMultiAngleApproachPlan(bot, { x: ix, y: iy }, dt);
                    if (corridorPlan) {
                        goalPriority = 66;
                        bot.isPatrolling = false;
                        bot.isFollowingPlanRoute = false;
                        destinationPos = corridorPlan.dest;
                        desiredLookAngle = corridorPlan.lookAngle;
                        wantsToHoldPosition = corridorPlan.hold;
                        bot.isHoldingCrossfire = corridorPlan.hold;
                        bot.macroGoal = {
                            type: "SUPPORT",
                            x: corridorPlan.dest.x,
                            y: corridorPlan.dest.y,
                            lookAngle: corridorPlan.lookAngle,
                            until: world.gameTime + 1.5
                        };
                    } else {
                    const crossPlan = findCrossfireSupportAngle(bot, { x: ix, y: iy }, spotter);
                    const apex = !getMapLineOfSight(bot.x, bot.y, ix, iy)
                        ? getCornerPeekPrefireTarget(bot, ix, iy, primaryTIntel.enemy.vx || 0, primaryTIntel.enemy.vy || 0)
                        : null;
                    const lookAng = crossPlan
                        ? crossPlan.lookAngle
                        : (apex ? Math.atan2(apex.y - bot.y, apex.x - bot.x) : Math.atan2(iy - bot.y, ix - bot.x));

                    goalPriority = 66;
                    bot.isPatrolling = false;
                    bot.isFollowingPlanRoute = false;
                    destinationPos = crossPlan
                        ? { x: crossPlan.x, y: crossPlan.y }
                        : findMultiAngleSupportPosition(bot, ix, iy, spotter || bot);
                    desiredLookAngle = lookAng;
                    bot.macroGoal = {
                        type: "SUPPORT",
                        x: destinationPos.x,
                        y: destinationPos.y,
                        lookAngle: lookAng,
                        until: world.gameTime + 1.6
                    };
                    }
                }
            }

            const isCloseKillerGunfire = Boolean(
                bot.lastHeardSound &&
                (bot.lastHeardSound.type === "firing_trace" || bot.lastHeardSound.type === "visual") &&
                (world.gameTime - bot.lastHeardSound.time < 2.4) &&
                Math.hypot(bot.lastHeardSound.x - bot.x, bot.lastHeardSound.y - bot.y) <= 760
            );
            const isCloseFlankFootstep = Boolean(
                bot.lastHeardSound &&
                (world.gameTime - bot.lastHeardSound.time < 1.2) &&
                Math.hypot(bot.lastHeardSound.x - bot.x, bot.lastHeardSound.y - bot.y) <= 320
            );
            if (!destinationPos && bot.lastHeardSound && !isUnarmedC4Carrier && !isTDisengaging && !isTPlantPriority &&
                (isCloseKillerGunfire || isCloseFlankFootstep || !(bot.team === "T" && !c4State.isPlanted && world.livingT.length <= 4))) {
                const soundAge = world.gameTime - bot.lastHeardSound.time;
                const soundDist = Math.hypot(bot.lastHeardSound.x - bot.x, bot.lastHeardSound.y - bot.y);
                const isGunfireTrace = bot.lastHeardSound.type === "firing_trace" || bot.lastHeardSound.type === "visual";
                const isFreshGunshot = isGunfireTrace && soundAge < 1.6 && soundDist <= 850;
                const canHearThroughWall = soundDist <= FOOTSTEP_LISTEN_RADIUS || isFreshGunshot || getMapLineOfSight(bot.x, bot.y, bot.lastHeardSound.x, bot.lastHeardSound.y);
                const tCanInvestigate = (bot.team !== "T" || (!isTInGarden && (isFreshGunshot || isCloseFlankFootstep || (!bot.siteObjectiveLock || soundDist <= (isGunfireTrace ? 520 : 220)))));
                const withinTether = isFreshGunshot || isCloseFlankFootstep || !isBeyondOverchaseTether(bot, { x: bot.lastHeardSound.x, y: bot.lastHeardSound.y });
                const minSoundAge = isCloseFlankFootstep ? 0.0 : ((bot.team === "T" && isGunfireTrace) ? 0.08 : 0.18);

                if (soundAge >= minSoundAge && soundAge < 3.2 && canHearThroughWall && tCanInvestigate && withinTether) {
                    const threatX = bot.lastHeardSound.x;
                    const threatY = bot.lastHeardSound.y;
                    const shooter = bot.lastHeardSound.shooter;
                    const courtyardSpam = isHarmlessCourtyardMidSpam(bot, threatX, threatY, bot.lastHeardSound.type);

                    if (courtyardSpam) {
                        const nearbyMidCTs = world.livingCT.filter(m =>
                            m && !m.isDead && Math.hypot(1450 - m.x, 1080 - m.y) <= 680
                        );
                        const deducedMidAWP = getDeducedAWPTarget("CT", 1290, 1080, 950);
                        const hasAntiAWPUtil = bot.hasSmoke || bot.hasFlash || nearbyMidCTs.some(m => m.hasSmoke || m.hasFlash);
                        const canPinchCourtyard = world.livingCT.length >= world.livingT.length &&
                            nearbyMidCTs.length >= 2 &&
                            roundElapsed >= 10.0 &&
                            (bot.health || 100) >= 65 &&
                            bot.getEquippedKey() !== "AWP" &&
                            (!deducedMidAWP || hasAntiAWPUtil) &&
                            world.gameTime >= (bot.ctCourtyardPinchCooldown || 0);

                        if (canPinchCourtyard) {
                            bot.ctCourtyardPinchUntil = world.gameTime + 4.0;
                            bot.ctCourtyardPinchCooldown = world.gameTime + 8.0;
                            // Condition A: Squad advantage -> synchronized multi-angle attack across Mid Doors, Connector & Catwalk
                            goalPriority = 60;
                            bot.isPatrolling = false;
                            bot.isFollowingPlanRoute = false;
                            const midPinch = getCTMultiAngleApproachPlan(bot, { x: threatX, y: threatY }, dt);
                            if (midPinch) {
                                destinationPos = midPinch.dest;
                                desiredLookAngle = midPinch.lookAngle;
                                wantsToHoldPosition = midPinch.hold;
                                bot.isHoldingCrossfire = midPinch.hold;
                            } else {
                                destinationPos = { x: threatX, y: threatY };
                                desiredLookAngle = Math.atan2(threatY - bot.y, threatX - bot.x);
                            }
                            bot.macroGoal = {
                                type: "SUPPORT",
                                x: destinationPos.x,
                                y: destinationPos.y,
                                lookAngle: desiredLookAngle,
                                until: world.gameTime + 2.4
                            };
                        } else {
                            // Condition B: Spam is no real threat -> latch onto a safe off-line angle instead of bouncing at y=1175
                            const inMidSpamLine = bot.x >= 1380 && bot.x <= 1620 && Math.abs(bot.y - 1080) <= 95;
                            const holdingSafeMidOffLine = Boolean(bot._midSpamSafeLatch && world.gameTime < bot._midSpamSafeLatch.until);
                            if ((inMidSpamLine || holdingSafeMidOffLine) && bot.getEquippedKey() !== "AWP") {
                                if (!holdingSafeMidOffLine) {
                                    const safeOffLine = bot.y >= 1080
                                        ? snapToWallHugPos(1510, 1185, bot.radius, 1.8)
                                        : snapToWallHugPos(1560, 880, bot.radius, 1.8);
                                    bot._midSpamSafeLatch = { pos: safeOffLine, until: world.gameTime + 2.6 };
                                    if (bot.assignedMidSpot &&
                                        bot.assignedMidSpot.x >= 1360 && bot.assignedMidSpot.x <= 1620 &&
                                        Math.abs(bot.assignedMidSpot.y - 1080) <= 105) {
                                        bot.assignedMidSpot = null;
                                    }
                                }
                                const safeOffLine = bot._midSpamSafeLatch.pos;
                                goalPriority = 56;
                                bot.isPatrolling = false;
                                bot.isFollowingPlanRoute = false;
                                destinationPos = safeOffLine;
                                desiredLookAngle = Math.atan2(1080 - bot.y, 1320 - bot.x);
                                if (Math.hypot(safeOffLine.x - bot.x, safeOffLine.y - bot.y) <= 22) {
                                    wantsToHoldPosition = true;
                                    bot.isHoldingCrossfire = true;
                                }
                            }
                            // Otherwise leave destinationPos null so CT cleanly defends Site A / Site B / Mid off-angles
                        }
                    } else {
                        goalPriority = 55;
                        bot.isPatrolling = false;
                        bot.isFollowingPlanRoute = false;

                        let lookAng = null;
                        const soundContact = resolveSoundContactPoint(
                            bot, threatX, threatY,
                            (isGunfireTrace && shooter) ? (shooter.vx || 0) : 0,
                            (isGunfireTrace && shooter) ? (shooter.vy || 0) : 0,
                            isGunfireTrace ? 820 : 680
                        );
                        if (!getMapLineOfSight(bot.x, bot.y, threatX, threatY)) {
                            const wep = bot.getWeapon();
                            const prefireApex = getCornerPeekPrefireTarget(
                                bot, threatX, threatY,
                                (isGunfireTrace && shooter) ? (shooter.vx || 0) : 0,
                                (isGunfireTrace && shooter) ? (shooter.vy || 0) : 0
                            );
                            if (bot.getEquippedKey() === "AWP") {
                                const canWallbang = canBulletPenetrateTo(bot.x, bot.y, threatX, threatY, wep.piercingPower);
                                const blindTarget = (prefireApex && soundAge < 1.35)
                                    ? prefireApex
                                    : ((canWallbang && soundAge < 0.95) ? { x: threatX, y: threatY } : null);

                                if (!isUnarmedC4Carrier && !tMustTakeInitiative && blindTarget && isGunfireTrace && bot.getCurrentClip() > 2 && (bot.awpBlindShotCooldown || 0) <= 0) {
                                    destinationPos = { x: bot.x, y: bot.y };
                                    wantsToHoldPosition = true;
                                    bot.isScoped = true;
                                    bot.scopeLevel = 1;
                                    lookAng = Math.atan2(blindTarget.y - bot.y, blindTarget.x - bot.x);
                                    if (Math.abs(normalizeAngle(lookAng - bot.angle)) < 0.08 && Math.hypot(bot.vx || 0, bot.vy || 0) < 35) {
                                        performAttack(bot, blindTarget.x, blindTarget.y, false);
                                        bot.awpBlindShotCooldown = 2.8;
                                    }
                                } else if (soundContact && soundAge < 2.2) {
                                    lookAng = Math.atan2(soundContact.y - bot.y, soundContact.x - bot.x);
                                }
                            } else if (prefireApex && soundAge < 1.8) {
                                lookAng = Math.atan2(prefireApex.y - bot.y, prefireApex.x - bot.x);
                                if (getDifficultyConfig().allowPrefire && !isUnarmedC4Carrier && !bot.isSilentWalking &&
                                    isGunfireTrace && wep.category !== "sniper" && wep.category !== "knife" && wep.category !== "grenade" &&
                                    (bot.equipTimer || 0) <= 0 && bot.getCurrentClip() > 6 &&
                                    (world.gameTime - (bot.lastPrefireTime || -99)) >= 1.4 &&
                                    Math.abs(normalizeAngle(lookAng - bot.angle)) < 0.20) {
                                    bot.isPrefiringProbe = true;
                                    performAttack(bot, prefireApex.x, prefireApex.y, false);
                                    bot.isPrefiringProbe = false;
                                    bot.lastPrefireTime = world.gameTime;
                                }
                            } else if (soundContact && soundAge < 2.4) {
                                lookAng = Math.atan2(soundContact.y - bot.y, soundContact.x - bot.x);
                            }
                        } else {
                            lookAng = Math.atan2(threatY - bot.y, threatX - bot.x);
                        }

                        // Pre-plant CTs use sound cues to pick the best inside angle (A, B, or Mid) without stepping into open spam
                        if (bot.team === "CT" && !c4State.isPlanted && world.gameTime >= (bot.ctCourtyardPinchUntil || 0)) {
                            const mySite = bot.assignedCTStrat?.site || "A";
                            const soundSector = threatY >= 1320 ? "B" : (threatY <= 680 ? "A" : "MID");
                            let holdZoneKey = mySite;

                            if (mySite === "MID" && (soundSector === "A" || soundSector === "B")) {
                                const defendersAtSector = world.livingCT.filter(m =>
                                    m && !m.isDead && m.assignedCTStrat?.site === soundSector
                                ).length;
                                if (defendersAtSector < 2) {
                                    holdZoneKey = soundSector;
                                    commitCTSiteRotation(bot, soundSector, 10.0);
                                }
                            }

                            // Only rotate pockets on sound if our current pocket cannot watch the heard lane at all
                            const curHoldPocket = bot.areaControlState?.pocket;
                            const curWatchesHeardLane = curHoldPocket && Math.abs(normalizeAngle(
                                Math.atan2(curHoldPocket.watchY - curHoldPocket.y, curHoldPocket.watchX - curHoldPocket.x) -
                                Math.atan2(threatY - curHoldPocket.y, threatX - curHoldPocket.x)
                            )) < 0.85;
                            if (bot.getEquippedKey() !== "AWP" &&
                                bot.areaControlState &&
                                bot.areaControlState.zoneKey === holdZoneKey &&
                                !curWatchesHeardLane &&
                                world.gameTime >= (bot.lastSpamAngleSwitchTime || 0)) {
                                bot.areaControlState.rotateAt = 0;
                                bot.lastSpamAngleSwitchTime = world.gameTime + 7.5;
                            }

                            const ctSoundLinePlan = (holdZoneKey === "A" || holdZoneKey === "B")
                                ? updateDefensiveLineResponse(bot, { x: threatX, y: threatY }, holdZoneKey, dt)
                                : null;
                            if (ctSoundLinePlan) {
                                destinationPos = ctSoundLinePlan.dest;
                                desiredLookAngle = ctSoundLinePlan.lookAngle;
                                wantsToHoldPosition = ctSoundLinePlan.hold;
                                bot.isADPeeking = Boolean(ctSoundLinePlan.isADPeeking);
                                bot.isKitingRetreat = Boolean(ctSoundLinePlan.isRetreating);
                                bot.isHoldingCrossfire = ctSoundLinePlan.hold || bot.isADPeeking;
                                bot.isWallHuggingHold = ctSoundLinePlan.mode === "KITE_BAIT" && !bot.isKitingRetreat;
                            } else {
                                const zonePlan = updateAreaControlZone(bot, holdZoneKey, dt);
                                if (zonePlan) {
                                    destinationPos = zonePlan.dest;
                                    desiredLookAngle = zonePlan.lookAngle ?? lookAng;
                                    wantsToHoldPosition = zonePlan.hold;
                                    bot.isADPeeking = Boolean(zonePlan.isADPeeking);
                                    bot.isHoldingCrossfire = zonePlan.hold || bot.isADPeeking;
                                    bot.isWallHuggingHold = !zonePlan.isPeeking;
                                } else {
                                    const rawAnchor = findTacticalCover(bot, threatX, threatY);
                                    const anchorPt = snapToWallHugPos(rawAnchor.x, rawAnchor.y, bot.radius, 1.8);
                                    const aimWatchAng = lookAng ?? Math.atan2(threatY - bot.y, threatX - bot.x);
                                    bot.isWallHuggingHold = true;
                                    desiredLookAngle = aimWatchAng;
                                    if (Math.hypot(anchorPt.x - bot.x, anchorPt.y - bot.y) <= 26 && bot.getEquippedKey() !== "AWP") {
                                        destinationPos = getDefenseADStrafeDest(bot, anchorPt, aimWatchAng, dt, 15, false, { x: threatX, y: threatY });
                                        wantsToHoldPosition = false;
                                        bot.isHoldingCrossfire = true;
                                        bot.isADPeeking = true;
                                    } else {
                                        destinationPos = anchorPt;
                                        if (Math.hypot(anchorPt.x - bot.x, anchorPt.y - bot.y) <= 22) {
                                            wantsToHoldPosition = true;
                                            bot.isHoldingCrossfire = true;
                                        }
                                    }
                                }
                            }
                        } else if (isPassiveDefender) {
                        const rawAnchor = findTacticalCover(bot, threatX, threatY);
                        const anchorPt = snapToWallHugPos(rawAnchor.x, rawAnchor.y, bot.radius, 1.8);
                        const aimWatchAng = lookAng ?? Math.atan2(threatY - bot.y, threatX - bot.x);

                        bot.isWallHuggingHold = true;
                        if (Math.hypot(anchorPt.x - bot.x, anchorPt.y - bot.y) <= 26 && bot.getEquippedKey() !== "AWP") {
                            bot.isADPeeking = true;
                            bot.isHoldingCrossfire = true;
                            destinationPos = getDefenseADStrafeDest(bot, anchorPt, aimWatchAng, dt, 20);
                        } else {
                            destinationPos = anchorPt;
                            if (Math.hypot(anchorPt.x - bot.x, anchorPt.y - bot.y) <= 18) {
                                wantsToHoldPosition = true;
                                bot.isHoldingCrossfire = true;
                            }
                        }
                        desiredLookAngle = aimWatchAng;
                        bot.macroGoal = { type: "SOUND_OFFANGLE", x: anchorPt.x, y: anchorPt.y, lookAngle: aimWatchAng, until: world.gameTime + 1.4 };
                    } else if (isGunfireTrace || isTSideLaneDistraction(bot, { x: threatX, y: threatY })) {
                       // Peel 1-2 closest Ts to form a counter-attack / crossfire against a flank shooter
                        const canPeelCounterAttack = bot.team === "T" &&
                            !c4State.isPlanted &&
                            isGunfireTrace &&
                            soundDist <= 760 &&
                            matchState.roundTimer > 22.0;

                        let assignedFlankPeel = false;
                        if (canPeelCounterAttack) {
                            const peelCandidates = world.livingT
                                .filter(t => t && t.isBot && !t.isDead && t.executePhase !== "PLANT_LOCK")
                                .sort((a, b) => Math.hypot(threatX - a.x, threatY - a.y) - Math.hypot(threatX - b.x, threatY - b.y));
                            const maxPeelers = peelCandidates.length >= 3 ? 2 : 1;
                            const myPeelRank = peelCandidates.indexOf(bot);

                            if (myPeelRank !== -1 && myPeelRank < maxPeelers) {
                                assignedFlankPeel = true;
                                const crossPlan = findCrossfireSupportAngle(bot, { x: threatX, y: threatY }, peelCandidates[0] !== bot ? peelCandidates[0] : null);
                                const attackDest = crossPlan
                                    ? { x: crossPlan.x, y: crossPlan.y }
                                    : { x: threatX, y: threatY };
                                const attackLook = crossPlan
                                    ? crossPlan.lookAngle
                                    : (lookAng ?? Math.atan2(threatY - bot.y, threatX - bot.x));
                                destinationPos = attackDest;
                                desiredLookAngle = attackLook;
                                bot.macroGoal = { type: "SUPPORT", x: attackDest.x, y: attackDest.y, lookAngle: attackLook, until: world.gameTime + 1.8 };
                            }
                        }

                        if (!assignedFlankPeel && lookAng !== null) {
                            desiredLookAngle = lookAng;
                        }
                    } else {
                        destinationPos = { x: threatX, y: threatY };
                        bot.macroGoal = { type: "SOUND", x: threatX, y: threatY, lookAngle: lookAng, until: world.gameTime + 1.0 };
                        desiredLookAngle = lookAng;
                    }
                    }
                }
            }
        }
    }

    // System 2 Anti-Flank Watch: assign 1 support bot to silently hold Mid/flank early if the player repeatedly flanks
    const teamAliveCount = (bot.team === "CT" ? world.livingCT : world.livingT).length;
    const refDirectives = !destinationPos && !c4State.isPlanted && !c4State.isDropped && !bot.hasC4 &&
        teamAliveCount >= 3 && !tMustTakeInitiative
        ? getReflectionDirectives()
        : null;
    if (!destinationPos && refDirectives?.antiFlankWatch &&
        refDirectives.antiFlankWatch.side === bot.team &&
        roundElapsed <= refDirectives.antiFlankWatch.untilElapsed &&
        bot.archetype === "SUPPORT") {
        const myTeamSupports = (bot.team === "CT" ? world.livingCT : world.livingT)
            .filter(m => m && m.isBot && !m.isDead && !m.hasC4 && m.archetype === "SUPPORT")
            .sort((a, b) => (a.id || 0) - (b.id || 0));
        if (myTeamSupports[0] === bot) {
            const watch = refDirectives.antiFlankWatch;
            const flankAnchor = snapToWallHugPos(watch.pos.x, watch.pos.y, bot.radius, 1.8);
            goalPriority = 54;
            bot.isPatrolling = false;
            bot.isFollowingPlanRoute = false;
            bot.isWallHuggingHold = true;
            bot.isHoldingCrossfire = true;
            destinationPos = flankAnchor;
            desiredLookAngle = Math.atan2(watch.watchPos.y - bot.y, watch.watchPos.x - bot.x);
            if (Math.hypot(flankAnchor.x - bot.x, flankAnchor.y - bot.y) <= 22) {
                wantsToHoldPosition = true;
            }
        }
    }

    // 6G. Default Team Execution / Site Defense & Patrol
    if (!destinationPos && bot.team === "T") {
        bot.isPatrolling = false;
        const activeStrat = T_STRATEGIES[world.currentTStrategyKey];
        const tDefaultSlot = !fastExecuteMode && !isSoloTClutch && !isTClockUnder20s
            ? getTDefaultHoldPlan(bot)
            : null;

        if (tDefaultSlot) {
            const holdAnchor = snapToWallHugPos(tDefaultSlot.holdPos.x, tDefaultSlot.holdPos.y, bot.radius, 1.8);
            const distToDefault = Math.hypot(holdAnchor.x - bot.x, holdAnchor.y - bot.y);
            const watchAng = getActiveGazeHoldAngle(bot) ??
                Math.atan2(tDefaultSlot.watchPos.y - bot.y, tDefaultSlot.watchPos.x - bot.x);

            goalPriority = 58;
            bot.isFollowingPlanRoute = false;
            bot.isWallHuggingHold = true;
            bot.isTDefaultHolding = distToDefault <= 42;
            desiredLookAngle = watchAng;

            const defRes = resolveAnchorADHold(bot, holdAnchor, watchAng, dt, 24, false, tDefaultSlot.watchPos);
            destinationPos = defRes.dest;
            wantsToHoldPosition = defRes.hold;
            bot.isADPeeking = defRes.isADPeeking;
            bot.isHoldingCrossfire = defRes.hold || defRes.isADPeeking;
            if (!bot.isHoldingCrossfire) {
                desiredLookAngle = getForwardCornerPreAimAngle(bot, holdAnchor.x, holdAnchor.y) ?? watchAng;
            } else if (bot.getEquippedKey() === "AWP" && hasAWPScopeLineClearance(bot, watchAng)) {
                bot.isScoped = true;
                bot.scopeLevel = 1;
            }
        }
    }

    if (!destinationPos && bot.team === "T") {
        bot.isPatrolling = false;
        const activeStrat = T_STRATEGIES[world.currentTStrategyKey];
        const baseRoute = resolveDynamicTNodePath(bot, activeStrat.targetSite || bot.assignedSite || "A");

        // Interchangeable Top / Mid / Bottom Maze rerouting (starts at West Maze Plaza x=900 for clean Bottom Maze entry)
        const inMazeBounds = activeStrat.targetSite === "B" &&
            bot.x >= 900 && bot.x <= 2060 &&
            bot.y >= 1455 && bot.y <= 1940;

        if (inMazeBounds) {
            const MAZE_LANE_ROUTES = {
                TOP: [
                    { x: 1350, y: 1520 }, { x: 1665, y: 1525 }, { x: 1910, y: 1485 },
                    { x: 1915, y: 1561 }, { x: 2040, y: 1561 }, { x: 2165, y: 1561 }, { x: 2280, y: 1820 }
                ],
                MID: [
                    { x: 1350, y: 1715 }, { x: 1635, y: 1695 }, { x: 1880, y: 1712 },
                    { x: 2050, y: 1712 }, { x: 2165, y: 1715 }, { x: 2280, y: 1820 }
                ],
                BOTTOM: [
                    { x: 1350, y: 1900 }, { x: 1635, y: 1860 }, { x: 1880, y: 1866 },
                    { x: 2050, y: 1866 }, { x: 2145, y: 1866 }, { x: 2280, y: 1820 }
                ]
            };

            const currentLaneKey = bot.y < 1615 ? "TOP" : (bot.y < 1790 ? "MID" : "BOTTOM");
            const activeLaneRoute = bot.customMazeRoute || baseRoute;
            const lookAheadPts = activeLaneRoute.slice(Math.max(0, bot.planIndex || 0), (bot.planIndex || 0) + 3);

            const laneBlockedByFire = lookAheadPts.some(pt =>
                world.firePatches.some(f => f.life > 0.45 && Math.hypot(pt.x - f.x, pt.y - f.y) < (f.radius + 32) && getMapLineOfSight(f.x, f.y, pt.x, pt.y))
            );
            const laneBlockedBySmoke = lookAheadPts.some(pt => isInsideSmoke(pt.x, pt.y, 18));
            const laneHasRecentDeath = lookAheadPts.some(pt =>
                (world.tacticalIntel?.deathZones?.T || []).some(dz => !dz.cleared && world.gameTime < dz.expiresAt && Math.hypot(pt.x - dz.x, pt.y - dz.y) < 115)
            );
            const alliesAheadInSameLane = world.livingT.filter(m =>
                m && m !== bot && !m.isDead &&
                Math.hypot(m.x - bot.x, m.y - bot.y) < 190 &&
                Math.abs(m.y - bot.y) < 55 &&
                m.x > bot.x
            ).length;
            const laneCongested = alliesAheadInSameLane >= 2 || (alliesAheadInSameLane >= 1 && world.gameTime >= (bot.mazeSplitRollCooldown || 0));
            const shouldRerouteMaze = laneBlockedByFire || (!bot.smokePushCommitted && laneBlockedBySmoke) || laneHasRecentDeath || laneCongested;

                const minMazeRerouteClock = laneBlockedBySmoke ? 24.0 : 32.0;
                if (matchState.roundTimer > minMazeRerouteClock && shouldRerouteMaze &&
                    world.gameTime >= (bot.mazeRerouteCooldown || 0)) {
                bot.mazeSplitRollCooldown = world.gameTime + 4.5;
                const candidateKeys = ["TOP", "MID", "BOTTOM"].filter(k => k !== currentLaneKey);
                let bestLane = null;
                let bestScore = -Infinity;

                for (let i = 0; i < candidateKeys.length; i++) {
                    const key = candidateKeys[i];
                    const candPts = MAZE_LANE_ROUTES[key];
                    const exitPt = candPts[candPts.length - 3];
                    // Equalize North/Top vs. Mid vs. Bottom exit selection so North Exit isn't favored by proximity alone
                    let score = (rnd() - 0.5) * 65 + (key !== "TOP" ? 28 : 0);

                    const alliesInLane = world.livingT.filter(m => m && m !== bot && !m.isDead && Math.abs(m.y - exitPt.y) < 60 && m.x >= 1100 && m.x <= 2120).length;

                    if (candPts.some(pt => world.firePatches.some(f => f.life > 0.45 && Math.hypot(pt.x - f.x, pt.y - f.y) < (f.radius + 32)))) {
                        score -= 500;
                    }
                    if (candPts.some(pt => isInsideSmoke(pt.x, pt.y, 18))) {
                        score -= 220;
                    }
                    if (candPts.some(pt => (world.tacticalIntel?.deathZones?.T || []).some(dz => !dz.cleared && world.gameTime < dz.expiresAt && Math.hypot(pt.x - dz.x, pt.y - dz.y) < 155))) {
                        score -= 650;
                    }
                    const persistentLaneRisk = Math.max(0, ...candPts.slice(0, 4).map(pt =>
                        isSectorRecentlyCleared("T", pt.x, pt.y, 135) ? 0 : getPersistentNodeCost("T", null, pt.x, pt.y, "PRE_PLANT")
                    ));
                    score -= Math.round(persistentLaneRisk * 0.55);
                    score -= alliesInLane * 85;

                    if (score > bestScore) {
                        bestScore = score;
                        bestLane = candPts;
                    }
                }

                if (bestLane && bestScore > -250) {
                    let connectorWp;
                    let filterMinX;
                    if (bot.x < 1350) {
                        connectorWp = { x: 1120, y: bestLane[0].y };
                        filterMinX = 1120;
                    } else if (bot.x <= 1710) {
                        connectorWp = { x: 1635, y: bestLane[1].y };
                        filterMinX = 1635;
                    } else {
                        connectorWp = { x: 1880, y: bestLane[2].y };
                        filterMinX = 1880;
                    }
                    const remainingLane = bestLane.filter(pt => pt.x >= filterMinX);

                    bot.customMazeRoute = [connectorWp, ...remainingLane];
                    bot.planIndex = 0;
                    bot.maxPlanIndex = 0;
                    bot.currentPath = [];
                    bot.mazeRerouteCooldown = world.gameTime + 2.8;
                }
            }
        } else if (!inMazeBounds && bot.customMazeRoute && activeStrat.targetSite === "B" && bot.x > 2060 && bot.y >= 1455) {
            bot.customMazeRoute = null;
        }

        // Interchangeable A Long <-> A Short rerouting through the wall gap (1280, 445)
        const inAGapZone = activeStrat.targetSite === "A" &&
            bot.x >= 820 && bot.x <= 1465 &&
            bot.y >= 90 && bot.y <= 600;

        if (inAGapZone) {
            const A_LANE_ROUTES = {
                LONG: [
                    { x: 1280, y: 220 }, { x: 1410, y: 180 }, { x: 1600, y: 180 }, { x: 2050, y: 135 }
                ],
                SHORT: [
                    { x: 1350, y: 545 }, { x: 1715, y: 542 }, { x: 2038, y: 450 }, { x: 2050, y: 135 }
                ]
            };

            const currentALane = bot.y < 420 ? "LONG" : "SHORT";
            const activeARoute = bot.customALaneRoute || bot.customMazeRoute || baseRoute;
            const lookAheadPts = activeARoute.slice(Math.max(0, bot.planIndex || 0), (bot.planIndex || 0) + 3);

            const aLaneBlockedByFire = lookAheadPts.some(pt =>
                world.firePatches.some(f => f.life > 0.45 && Math.hypot(pt.x - f.x, pt.y - f.y) < (f.radius + 32) && getMapLineOfSight(f.x, f.y, pt.x, pt.y))
            );
            const aLaneBlockedBySmoke = lookAheadPts.some(pt => isInsideSmoke(pt.x, pt.y, 18));
            const aLaneHasRecentDeath = lookAheadPts.some(pt =>
                (world.tacticalIntel?.deathZones?.T || []).some(dz => !dz.cleared && world.gameTime < dz.expiresAt && Math.hypot(pt.x - dz.x, pt.y - dz.y) < 115)
            );
            const aLaneCongested = world.livingT.filter(m =>
                m && m !== bot && !m.isDead &&
                Math.hypot(m.x - bot.x, m.y - bot.y) < 150 &&
                Math.abs(m.y - bot.y) < 75 &&
                m.x > bot.x
            ).length >= 2;

            const shouldRerouteALane = aLaneBlockedByFire || (!bot.smokePushCommitted && aLaneBlockedBySmoke) || aLaneHasRecentDeath || aLaneCongested;

                const minARerouteClock = aLaneBlockedBySmoke ? 24.0 : 32.0;
                if (matchState.roundTimer > minARerouteClock && shouldRerouteALane &&
                    world.gameTime >= (bot.aLaneRerouteCooldown || 0)) {
                const altLaneKey = currentALane === "LONG" ? "SHORT" : "LONG";
                const altPts = A_LANE_ROUTES[altLaneKey];

                const altHasFire = altPts.some(pt =>
                    world.firePatches.some(f => f.life > 0.45 && Math.hypot(pt.x - f.x, pt.y - f.y) < (f.radius + 32))
                );
                const altHasSmoke = altPts.some(pt => isInsideSmoke(pt.x, pt.y, 18));
                const altHasDeath = altPts.some(pt =>
                    (world.tacticalIntel?.deathZones?.T || []).some(dz => !dz.cleared && world.gameTime < dz.expiresAt && Math.hypot(pt.x - dz.x, pt.y - dz.y) < 115)
                );

                if (!altHasFire && !altHasSmoke && !altHasDeath) {
                    bot.customALaneRoute = [{ x: 1280, y: 445 }, ...altPts];
                    bot.planIndex = 0;
                    bot.maxPlanIndex = 0;
                    bot.currentPath = [];
                    bot.aLaneRerouteCooldown = world.gameTime + 4.5;
                }
            }
        } else if (!inAGapZone && bot.customALaneRoute && bot.x > 1650) {
            bot.customALaneRoute = null;
        }

        const planPath = bot.customALaneRoute || bot.customMazeRoute || baseRoute;

        if (bot.planIndex === undefined || bot.planIndex === null || bot.planIndex >= planPath.length) {
            bot.planIndex = getClosestRouteIndex(bot.x, bot.y, planPath);
        }
        if (bot.maxPlanIndex === undefined) bot.maxPlanIndex = bot.planIndex;
        bot.planIndex = Math.min(planPath.length - 1, Math.max(bot.planIndex, bot.maxPlanIndex));

        // Advance past waypoints when reaching the centerline, the wall-hugged spread point, or passing the waypoint along the lane
        const currentTargetPt = planPath[bot.planIndex];
        const currentSpreadPt = currentTargetPt
            ? getSpreadAttackWaypoint(bot, currentTargetPt, bot.planIndex >= planPath.length - 2)
            : null;
        const nextRoutePt = (bot.planIndex < planPath.length - 1) ? planPath[bot.planIndex + 1] : null;
        const distToCenterWp = currentTargetPt ? Math.hypot(currentTargetPt.x - bot.x, currentTargetPt.y - bot.y) : Infinity;
        const distToSpreadWp = currentSpreadPt ? Math.hypot(currentSpreadPt.x - bot.x, currentSpreadPt.y - bot.y) : Infinity;
        const passedWpAlongLane = Boolean(
            currentTargetPt && nextRoutePt &&
            distToCenterWp < 165 &&
            ((bot.x - currentTargetPt.x) * (nextRoutePt.x - currentTargetPt.x) +
             (bot.y - currentTargetPt.y) * (nextRoutePt.y - currentTargetPt.y)) >= 0 &&
            getMapLineOfSight(bot.x, bot.y, nextRoutePt.x, nextRoutePt.y)
        );
        const wpInsideFire = currentTargetPt && world.firePatches.some(f =>
            f.life > 0.45 && Math.hypot(currentTargetPt.x - f.x, currentTargetPt.y - f.y) < (f.radius + 26)
        );
        if (currentTargetPt && (distToCenterWp < 75 || distToSpreadWp < 48 || passedWpAlongLane || wpInsideFire) && bot.planIndex < planPath.length - 1) {
            bot.planIndex++;
            bot.maxPlanIndex = Math.max(bot.maxPlanIndex, bot.planIndex);
        }

        const targetSiteRect = activeStrat.targetSite === "B" ? MAP.siteB : MAP.siteA;
        const distToPlantSpot = Math.hypot(targetSiteRect.safeSpot.x - bot.x, targetSiteRect.safeSpot.y - bot.y);
        const siteOccupiedByTeam = isTSquadOccupyingSite(activeStrat.targetSite);

        const siteReadyForPlant = isTReadyToPlantAtSite(activeStrat.targetSite);
        const isClockUrgentCommit = matchState.roundTimer <= 22.0;
        const anyTContactNearSite = world.livingT.some(t =>
            t && !t.isDead &&
            Math.hypot(targetSiteRect.safeSpot.x - t.x, targetSiteRect.safeSpot.y - t.y) < 760 && (
                Boolean(t.targetEnemy && !t.targetEnemy.isDead) ||
                Boolean(t.lastHitBy && !t.lastHitBy.isDead && (world.gameTime - (t.lastHitTime || -99) < 1.2))
            )
        );
        if (!pincerState.phase) pincerState.phase = "STAGING";
        if (!pincerState.breachInitiated && (siteReadyForPlant || siteOccupiedByTeam || isClockUrgentCommit || anyTContactNearSite || fastExecuteMode)) {
            pincerState.phase = "SWING";
            pincerState.breachInitiated = true;
        }

        const isSplitStrat = Boolean(activeStrat.isSplit);
        const alphaAlive = world.livingT.some(t => t && t.isBot && !t.isDead && t.squadGroup === "ALPHA");
        const bravoAlive = world.livingT.some(t => t && t.isBot && !t.isDead && t.squadGroup === "BRAVO");
        if (!pincerState.breachInitiated && (world.livingT.length <= 2 || (isSplitStrat && (!alphaAlive || !bravoAlive)) || roundElapsed >= 22.0)) {
            pincerState.phase = "SWING";
            pincerState.breachInitiated = true;
        }

        // Stage at Mid Courtyard before crossing Mid Doors, or at the site's pre-entry choke lip so prongs & utility hit together
        const midCourtyardIdx = planPath.findIndex(pt => pt && Math.hypot(pt.x - 1120, pt.y - 1080) <= 60);
        const stageIdx = (midCourtyardIdx !== -1 && (bot.planIndex || 0) <= midCourtyardIdx)
            ? midCourtyardIdx
            : Math.max(1, planPath.length - 2);
        const stagePt = (planPath.length >= 2 && (bot.planIndex || 0) <= stageIdx) ? planPath[stageIdx] : null;
        const atStagePoint = !isClockUrgentCommit && !fastExecuteMode && !tMustTakeInitiative && stagePt &&
            Math.hypot(stagePt.x - bot.x, stagePt.y - bot.y) < 105;

        if (atStagePoint && !pincerState.breachInitiated) {
            if (bot.squadGroup === "ALPHA") pincerState.alphaStaged = true;
            if (bot.squadGroup === "BRAVO") pincerState.bravoStaged = true;

            // Advance shared staging/flush timers once per game tick (not once per bot)
            if (pincerState._lastStageTick !== world.gameTime) {
                pincerState._lastStageTick = world.gameTime;
                if (pincerState.phase === "UTIL_EXEC") {
                    pincerState.utilExecTimer = (pincerState.utilExecTimer || 0) + dt;
                    const tFlashPending = world.grenades.some(g =>
                        g && g.type === "FLASH" && g.owner?.team === "T" &&
                        Math.hypot(g.x - targetSiteRect.safeSpot.x, g.y - targetSiteRect.safeSpot.y) <= 560 &&
                        g.fuse > 0.14
                    );
                    const anyTThrowing = world.livingT.some(m => m && m.isBot && !m.isDead && (m.pendingUtilityThrow || m.postThrowHoldState));
                    if ((!tFlashPending && !anyTThrowing && pincerState.utilExecTimer >= 0.25) || pincerState.utilExecTimer >= 0.90) {
                        pincerState.phase = "SWING";
                        pincerState.breachInitiated = true;
                    }
                } else {
                    pincerState.stagingTimer += dt;
                    const tCallStageSec = (world.tActiveTeamCall?.round === matchState.roundNumber)
                        ? Math.max(1.4, world.tActiveTeamCall.syncStageSec ?? 2.0)
                        : 2.2;
                    const bothProngsReady = isSplitStrat
                        ? (pincerState.alphaStaged && pincerState.bravoStaged)
                        : (world.livingT.filter(m => m && !m.isDead && Math.hypot(stagePt.x - m.x, stagePt.y - m.y) < 260).length >= Math.min(2, world.livingT.length));
                    if (bothProngsReady || pincerState.stagingTimer >= tCallStageSec) {
                        const squadHasExecUtil = world.livingT.some(m =>
                            m && m.isBot && !m.isDead &&
                            (m.hasSmoke || m.hasFlash || m.hasMolotov || m.hasHE) &&
                            Math.hypot(targetSiteRect.safeSpot.x - m.x, targetSiteRect.safeSpot.y - m.y) <= 780
                        );
                        if (squadHasExecUtil) {
                            pincerState.phase = "UTIL_EXEC";
                            pincerState.utilExecTimer = 0;
                        } else {
                            pincerState.phase = "SWING";
                            pincerState.breachInitiated = true;
                        }
                    }
                }
            }
        }

        // Coordinated FAKE_AND_HIT call: designated noise bot pressures opposite site for first 14.5s while squad hits main site
        const activeFakeCall = world.tActiveTeamCall &&
            world.tActiveTeamCall.round === matchState.roundNumber &&
            world.tActiveTeamCall.callStyle === 'FAKE_AND_HIT' &&
            bot.id === world.tActiveTeamCall.fakeBotId &&
            !bot.hasC4 && !c4State.isPlanted && !c4State.isDropped &&
            roundElapsed < 14.5 && world.livingT.length >= 3;

        if (activeFakeCall) {
            const fakePt = world.tActiveTeamCall.fakeSite === 'B'
                ? { x: 1635, y: 1695 }
                : { x: 1280, y: 220 };
            const fakeWatch = world.tActiveTeamCall.fakeSite === 'B'
                ? { x: 2050, y: 1712 }
                : { x: 1810, y: 180 };
            destinationPos = snapToWalkablePos(fakePt.x, fakePt.y, bot.radius + 4);
            desiredLookAngle = Math.atan2(fakeWatch.y - bot.y, fakeWatch.x - bot.x);
            bot.isFollowingPlanRoute = false;
            bot.isSilentWalking = false;

            if (Math.hypot(destinationPos.x - bot.x, destinationPos.y - bot.y) <= 95) {
                wantsToHoldPosition = false;
                bot.isADPeeking = true;
                destinationPos = getDefenseADStrafeDest(bot, destinationPos, desiredLookAngle, dt, 20, false);
                const wep = bot.getWeapon();
                if (wep && wep.category !== "sniper" && wep.category !== "knife" && wep.category !== "grenade" &&
                    bot.getCurrentClip() > 10 && (world.gameTime - (bot.lastPrefireTime || -99)) >= 1.7 &&
                    Math.abs(normalizeAngle(desiredLookAngle - bot.angle)) < 0.22) {
                    bot.isPrefiringProbe = true;
                    performAttack(bot, fakeWatch.x, fakeWatch.y, false);
                    bot.isPrefiringProbe = false;
                    bot.lastPrefireTime = world.gameTime;
                }
            }
        }

        const nextWatchPt = planPath[Math.min(planPath.length - 1, (bot.planIndex || 0) + 1)] || targetSiteRect.safeSpot;
        const isHardRushing = isClockUrgentCommit ||
            fastExecuteMode ||
            isTDisengaging ||
            siteReadyForPlant ||
            isInsideExpandedSite(bot.x, bot.y, targetSiteRect) ||
            bot.smokePushCommitted ||
            isInsideSmoke(bot.x, bot.y, 16);
        const allowMeasuredAngleCheck = !isHardRushing && roundElapsed >= 5.0;

        if (activeFakeCall) {
            // Keep FAKE_AND_HIT destinationPos and lookAngle intact
        } else if (atStagePoint && !pincerState.breachInitiated) {
            const stagePeek = updateTAttackCornerPeek(bot, nextWatchPt, true, dt);
            if (stagePeek) {
                destinationPos = stagePeek.dest;
                desiredLookAngle = stagePeek.lookAngle;
                wantsToHoldPosition = stagePeek.hold;
                const atStagePeek = Math.hypot(stagePeek.dest.x - bot.x, stagePeek.dest.y - bot.y) <= 14 &&
                    Math.hypot(bot.vx || 0, bot.vy || 0) < 35;
                if (bot.getEquippedKey() === "AWP" && stagePeek.isPeeking && atStagePeek && hasAWPScopeLineClearance(bot, stagePeek.lookAngle)) {
                    bot.isScoped = true;
                    bot.scopeLevel = 1;
                }
            } else {
                const waitPatrol = getTWaitingPatrolPlan(bot, stagePt, dt, nextWatchPt, 20);
                destinationPos = waitPatrol.dest;
                desiredLookAngle = waitPatrol.lookAngle;
                wantsToHoldPosition = Boolean(waitPatrol.hold);
                bot.isADPeeking = Boolean(waitPatrol.isADPeeking);
                if (bot.getEquippedKey() === "AWP" && waitPatrol.hold && hasAWPScopeLineClearance(bot, waitPatrol.lookAngle)) {
                    bot.isScoped = true;
                    bot.scopeLevel = 1;
                }
            }
            bot.isFollowingPlanRoute = true;
        } else {
            const routeFinished = bot.planIndex >= planPath.length - 1;
            const targetPt = planPath[bot.planIndex];
            const distToFinal = targetPt ? Math.hypot(targetPt.x - bot.x, targetPt.y - bot.y) : Infinity;

            if (bot.arrivedSiteKey !== activeStrat.targetSite || distToPlantSpot > 440) {
                bot.arrivedAtTargetSite = false;
                bot.arrivedSiteKey = activeStrat.targetSite;
            }
            if ((routeFinished && distToFinal < 85 && (!bot.hasC4 || isStrictlyInsideSite(bot.x, bot.y, targetSiteRect))) ||
                isStrictlyInsideSite(bot.x, bot.y, targetSiteRect)) {
                bot.arrivedAtTargetSite = true;
                bot.arrivedSiteKey = activeStrat.targetSite;
            }

            if ((bot.arrivedAtTargetSite || inAnySiteBox) && bot.hasC4 && !c4State.isPlanted) {
                bot.isFollowingPlanRoute = false;
                bot.isPatrolling = false;
                const commitPlantSiteKey = inSiteABox ? "A" : (inSiteBBox ? "B" : activeStrat.targetSite);
                const safestPlantSpot = findSafestPlantSpot(bot, commitPlantSiteKey);
                destinationPos = { x: safestPlantSpot.x, y: safestPlantSpot.y };
                desiredLookAngle = getForwardCornerPreAimAngle(bot, destinationPos.x, destinationPos.y) ??
                    Math.atan2(safestPlantSpot.y - bot.y, safestPlantSpot.x - bot.x);
                wantsToHoldPosition = false;
            } else if (bot.arrivedAtTargetSite && !bot.hasC4) {
                if (c4State.isDropped) {
                    bot.isFollowingPlanRoute = false;
                    bot.isPatrolling = false;
                    destinationPos = snapToWalkablePos(c4State.dropX, c4State.dropY, bot.radius);
                } else {
                    bot.isFollowingPlanRoute = false;
                    bot.isPatrolling = false;
                    bot.isCrouching = false;
                    bot.isWallHuggingHold = true;
                    bot.isHoldingSiteGuard = true;

                    const siteKey = activeStrat.targetSite === "B" ? "B" : "A";
                    const guardPlan = getTSiteGuardHoldPlan(bot, siteKey, dt);
                    destinationPos = guardPlan.dest;
                    desiredLookAngle = guardPlan.lookAngle;
                    bot.isADPeeking = Boolean(guardPlan.isADPeeking);
                    if (guardPlan.hold || guardPlan.isADPeeking) {
                        wantsToHoldPosition = Boolean(guardPlan.hold);
                        bot.isHoldingCrossfire = true;
                        if (bot.getEquippedKey() === "AWP" && guardPlan.hold && hasAWPScopeLineClearance(bot, desiredLookAngle)) {
                            bot.isScoped = true;
                            bot.scopeLevel = 1;
                        }
                    }
                }
            } else if (targetPt) {
                const cornerPeekPlan = !isHardRushing ? updateTAttackCornerPeek(bot, targetPt, false, dt) : null;
                if (cornerPeekPlan) {
                    desiredLookAngle = cornerPeekPlan.lookAngle;
                    if (cornerPeekPlan.isSpotPeekPreAim) {
                        bot.spotPeekPreAimUntil = world.gameTime + 0.55;
                    }
                    const rushThroughCorner = isTFastExecuteActive(activeStrat.targetSite) && bot.getEquippedKey() !== "AWP";
                    if (!rushThroughCorner) {
                        destinationPos = cornerPeekPlan.dest;
                        wantsToHoldPosition = cornerPeekPlan.hold;
                        bot.isQuickCornerPeeking = true;
                        bot.isFollowingPlanRoute = false;
                    } else {
                        destinationPos = getSpreadAttackWaypoint(bot, targetPt, bot.planIndex >= planPath.length - 2);
                        bot.isFollowingPlanRoute = true;
                    }
                    const atCornerPeek = !rushThroughCorner &&
                        Math.hypot(cornerPeekPlan.dest.x - bot.x, cornerPeekPlan.dest.y - bot.y) <= 14 &&
                        Math.hypot(bot.vx || 0, bot.vy || 0) < 35;
                    if (bot.getEquippedKey() === "AWP" && cornerPeekPlan.isPeeking && atCornerPeek && hasAWPScopeLineClearance(bot, cornerPeekPlan.lookAngle)) {
                        bot.isScoped = true;
                        bot.scopeLevel = 1;
                    } else if (getDifficultyConfig().allowPrefire && cornerPeekPlan.shouldBurstFire && cornerPeekPlan.burstFocusPos &&
                        !isUnarmedC4Carrier && !bot.isSilentWalking && roundElapsed >= 3.5) {
                        const wep = bot.getWeapon();
                        const bTarget = cornerPeekPlan.burstFocusPos;
                        const hasSight = getMapLineOfSight(bot.x, bot.y, bTarget.x, bTarget.y);
                        const canPenetrate = canBulletPenetrateTo(bot.x, bot.y, bTarget.x, bTarget.y, wep.piercingPower);
                        if (wep.category !== "sniper" && wep.category !== "knife" && wep.category !== "grenade" &&
                            bot.getCurrentClip() > 6 &&
                            Math.abs(normalizeAngle(cornerPeekPlan.lookAngle - bot.angle)) < 0.18 &&
                            (hasSight || canPenetrate)) {
                            const clipBefore = bot.getCurrentClip();
                            bot.isPrefiringProbe = true;
                            performAttack(bot, bTarget.x, bTarget.y, false);
                            bot.isPrefiringProbe = false;
                            if (bot.getCurrentClip() < clipBefore && bot.tAttackPeekState) {
                                bot.tAttackPeekState.burstShotsDone++;
                            }
                        }
                    }
                } else {
                    const spreadPt = getSpreadAttackWaypoint(bot, targetPt, bot.planIndex >= planPath.length - 2);
                    destinationPos = spreadPt;
                    bot.isMeasuredEntryWeave = false;
                    bot.isFollowingPlanRoute = true;

                    // Pre-aim visible uncleared CT pockets when entering the bombsite so T lock-on matches CT site holds
                    if (distToPlantSpot <= 440) {
                        const siteKeyForAim = activeStrat.targetSite === "B" ? "B" : "A";
                        const sitePockets = SITE_PATROL_POINTS[siteKeyForAim] || [];
                        const visiblePocket = sitePockets
                            .filter(p => !isSectorRecentlyCleared("T", p.x, p.y, 130) &&
                                Math.hypot(p.x - bot.x, p.y - bot.y) >= 85 &&
                                Math.hypot(p.x - bot.x, p.y - bot.y) <= 520 &&
                                getMapLineOfSight(bot.x, bot.y, p.x, p.y))
                            .sort((a, b) => Math.hypot(a.x - bot.x, a.y - bot.y) - Math.hypot(b.x - bot.x, b.y - bot.y))[0];
                        if (visiblePocket) {
                            desiredLookAngle = Math.atan2(visiblePocket.y - bot.y, visiblePocket.x - bot.x);
                            bot.spotPeekPreAimUntil = world.gameTime + 0.50;
                        }
                    }

                
                    // Opening bait/probe fire (3.5s-13.5s) at chokes & hotzones to draw CT footsteps and utility before committing
                    const isOpeningBaitWindow = !fastExecuteMode && roundElapsed >= 3.5 && roundElapsed <= 13.5 &&
    bot.planIndex >= 1 && bot.planIndex <= 3;
                    const advanceHotspot = (!bot.isSilentWalking && roundElapsed >= 3.5)
                        ? (getTacticalBlackboardThreat(bot) || getRelevantSuspiciousSpot(bot) || (isOpeningBaitWindow ? nextWatchPt : null))
                        : null;

                    if (advanceHotspot &&
                        !isSectorRecentlyCleared("T", advanceHotspot.x, advanceHotspot.y, 120) &&
                        Math.hypot(advanceHotspot.x - bot.x, advanceHotspot.y - bot.y) <= 460) {
                        const hotAng = Math.atan2(advanceHotspot.y - bot.y, advanceHotspot.x - bot.x);
                        desiredLookAngle = hotAng;

                        const wep = bot.getWeapon();
                        const hasDirectLOS = getMapLineOfSight(bot.x, bot.y, advanceHotspot.x, advanceHotspot.y);
                        const canPenetrate = canBulletPenetrateTo(bot.x, bot.y, advanceHotspot.x, advanceHotspot.y, wep.piercingPower);
                        const probeCadence = isOpeningBaitWindow ? 1.6 : 2.2;

                        if (wep.category !== "sniper" && wep.category !== "knife" && wep.category !== "grenade" &&
                            bot.getCurrentClip() > 8 && (world.gameTime - (bot.lastPrefireTime || -99)) >= probeCadence &&
                            Math.abs(normalizeAngle(hotAng - bot.angle)) < 0.18 &&
                            (hasDirectLOS || canPenetrate)) {
                            bot.isPrefiringProbe = true;
                            performAttack(bot, advanceHotspot.x, advanceHotspot.y, false);
                            bot.isPrefiringProbe = false;
                            bot.lastPrefireTime = world.gameTime;
                        }
                    } else if (desiredLookAngle === null) {
                        const nearbyMark = getTMarkedThreats().find(m =>
                            Math.hypot(m.x - bot.x, m.y - bot.y) <= 560 &&
                            getMapLineOfSight(bot.x, bot.y, m.x, m.y)
                        );
                        if (nearbyMark) {
                            desiredLookAngle = Math.atan2(nearbyMark.y - bot.y, nearbyMark.x - bot.x);
                            bot.spotPeekPreAimUntil = world.gameTime + 0.45;
                        } else {
                            desiredLookAngle = getForwardCornerPreAimAngle(bot, destinationPos.x, destinationPos.y);
                        }
                    }
                }
            }
        }
    } else if (!destinationPos && bot.team === "CT") {
        bot.isFollowingPlanRoute = false;
        const activeStrat = bot.assignedCTStrat || CT_STRATEGIES["PATROL_A"];
        const route = activeStrat.route;

        // Dynamic pre-plant CT rollout via TACTICAL_NAV_GRAPH (routes around fire, smoke & remembered AWP sightlines)
        if (!c4State.isPlanted && !bot.hasReachedAssignedSite) {
            const ctTargetSite = activeStrat.site || "A";
            const ctDynRoute = resolveDynamicCTNodePath(bot, ctTargetSite);
            if (ctDynRoute && ctDynRoute.length > 0) {
                let idx = Math.min(ctDynRoute.length - 1, Math.max(0, bot.planIndex || 0));
                while (idx < ctDynRoute.length - 1) {
                    const curWp = ctDynRoute[idx];
                    const nxtWp = ctDynRoute[idx + 1];
                    const dWp = Math.hypot(curWp.x - bot.x, curWp.y - bot.y);
                    const passedWp = dWp < 165 &&
                        ((bot.x - curWp.x) * (nxtWp.x - curWp.x) + (bot.y - curWp.y) * (nxtWp.y - curWp.y)) >= 0 &&
                        getMapLineOfSight(bot.x, bot.y, nxtWp.x, nxtWp.y);
                    const wpInFire = world.firePatches.some(f => f.life > 0.45 && Math.hypot(curWp.x - f.x, curWp.y - f.y) < (f.radius + 26));
                    if (dWp < 75 || passedWp || wpInFire) idx++;
                    else break;
                }
                bot.planIndex = idx;
                bot.maxPlanIndex = Math.max(bot.maxPlanIndex || 0, idx);

                const finalWp = ctDynRoute[ctDynRoute.length - 1];
                const nearMidSpot = ctTargetSite === "MID" && bot.assignedMidSpot &&
                    Math.hypot(bot.assignedMidSpot.x - bot.x, bot.assignedMidSpot.y - bot.y) <= 165;
                if (nearMidSpot || (idx >= ctDynRoute.length - 1 && Math.hypot(finalWp.x - bot.x, finalWp.y - bot.y) <= 95)) {
                    bot.hasReachedAssignedSite = true;
                } else {
                    const nextPt = ctDynRoute[idx];
                    bot.isFollowingPlanRoute = true;
                    bot.isPatrolling = false;
                    bot.isHoldingCrossfire = false;
                    destinationPos = { x: nextPt.x, y: nextPt.y };
                    desiredLookAngle = getActiveGazeHoldAngle(bot) ??
                        getForwardCornerPreAimAngle(bot, nextPt.x, nextPt.y) ??
                        Math.atan2(nextPt.y - bot.y, nextPt.x - bot.x);
                }
            }
        }

        if (!destinationPos && activeStrat.site === "MID" && bot.assignedMidSpot) {
            const ms = bot.assignedMidSpot;
            const midInSmoke = isInsideSmoke(ms.x, ms.y, 28);
            const midInFire = world.firePatches.some(f => f.life > 0.5 && Math.hypot(f.x - ms.x, f.y - ms.y) < f.radius + 55);
            const midLongExposed = bot.getEquippedKey() !== "AWP" &&
                bot.longRangeAvoidThreat &&
                world.gameTime < bot.longRangeAvoidThreat.until &&
                getMapLineOfSight(ms.x, ms.y, bot.longRangeAvoidThreat.x, bot.longRangeAvoidThreat.y) &&
                !isSegmentObscuredBySmoke(ms.x, ms.y, bot.longRangeAvoidThreat.x, bot.longRangeAvoidThreat.y);
            const midAWPMemoryExposed = Boolean(getActiveAWPDangerMemoryThreat(bot, ms.x, ms.y, 5.0));
            const midChippedCT = bot.getEquippedKey() !== "AWP" && (bot.health || 100) < 75;
            if (midInSmoke || midInFire || midLongExposed || midAWPMemoryExposed || midChippedCT) {
                bot.assignedMidSpot = null;
            }
        }

        // Info pushes are now strictly authorized by CT Caller (INFO_PROBE in 6-CALLER)
        if (activeStrat.site === "MID" && bot.assignedMidSpot) {
            const midSpot = snapToWalkablePos(bot.assignedMidSpot.x, bot.assignedMidSpot.y, bot.radius + 4);
            const distToMidSpot = Math.hypot(midSpot.x - bot.x, midSpot.y - bot.y);
            const baseMidAngle = normalizeAngle(bot.assignedMidSpot.angle);
            const holdThreshold = bot.hasReachedAssignedSite ? 64 : 42;
            bot.isPatrolling = false;
            bot.isCrouching = false;

            if (distToMidSpot > holdThreshold) {
                destinationPos = midSpot;
                desiredLookAngle = Math.atan2(midSpot.y - bot.y, midSpot.x - bot.x);
                bot.isHoldingCrossfire = false;
            } else {
                bot.hasReachedAssignedSite = true;
                bot.isHoldingCrossfire = true;
                const clearGaze = getActiveGazeHoldAngle(bot);
                const susSpot = getRelevantSuspiciousSpot(bot);
                desiredLookAngle = clearGaze ??
                    (susSpot ? Math.atan2(susSpot.y - bot.y, susSpot.x - bot.x) : baseMidAngle);
                if (bot.getEquippedKey() === "AWP") {
                    wantsToHoldPosition = true;
                    destinationPos = midSpot;
                    if (hasAWPScopeLineClearance(bot, desiredLookAngle)) {
                        bot.isScoped = true;
                        bot.scopeLevel = 1;
                    }
                } else {
                    bot.isADPeeking = true;
                    destinationPos = getDefenseADStrafeDest(bot, midSpot, baseMidAngle, dt, 24, false);
                }
            }
        } else if (activeStrat.site === "MID") {
            const hasNoRecentCue = !bot.lastHeardSound || (world.gameTime - bot.lastHeardSound.time >= 4.5);
            const canLateSweep = roundElapsed >= 48.0 &&
                !c4State.isPlanted &&
                !c4State.isDropped &&
                hasNoRecentCue &&
                world.livingCT.length >= world.livingT.length &&
                bot.getEquippedKey() !== "AWP";
            const macroSearch = canLateSweep ? getSquadMacroSearchTarget(bot) : null;

            if (macroSearch && Number.isFinite(macroSearch.x) && Number.isFinite(macroSearch.y)) {
                const searchDest = snapToWalkablePos(macroSearch.x, macroSearch.y, bot.radius + 4);
                destinationPos = searchDest;
                desiredLookAngle = getForwardCornerPreAimAngle(bot, searchDest.x, searchDest.y);
                bot.isPatrolling = false;
                bot.hasReachedAssignedSite = true;
                bot.isCrouching = false;
            } else {
                let controlZoneKey = "MID";
                if (roundElapsed >= 20.0) {
                    const aActivity = Object.values(world.sharedEnemyIntelCT).some(i => i && !i.enemy.isDead && i.x > 1650 && i.y < 700);
                    const bActivity = Object.values(world.sharedEnemyIntelCT).some(i => i && !i.enemy.isDead && i.x > 1750 && i.y > 1250);
                    if (aActivity && !bActivity) controlZoneKey = "A";
                    else if (bActivity && !aActivity) controlZoneKey = "B";
                }

                const areaPlan = updateAreaControlZone(bot, controlZoneKey, dt);
                if (areaPlan) {
                    destinationPos = areaPlan.dest;
                    desiredLookAngle = areaPlan.lookAngle;
                    wantsToHoldPosition = areaPlan.hold;
                    bot.isADPeeking = Boolean(areaPlan.isADPeeking);
                    bot.isHoldingCrossfire = areaPlan.hold || bot.isADPeeking;
                    bot.isPatrolling = false;
                    bot.hasReachedAssignedSite = true;
                    bot.isCrouching = false;
                    if (bot.getEquippedKey() === "AWP" && areaPlan.hold && hasAWPScopeLineClearance(bot, areaPlan.lookAngle)) {
                        bot.isScoped = true;
                        bot.scopeLevel = 1;
                    }
                }
            }
        } else if (bot.planIndex < route.length) {
            bot.isFollowingPlanRoute = true;
            bot.isPatrolling = false;
            bot.isHoldingCrossfire = false;
            const targetPt = route[bot.planIndex];
            if (targetPt) {
                destinationPos = { x: targetPt.x, y: targetPt.y };
                if (Math.hypot(targetPt.x - bot.x, targetPt.y - bot.y) < 65) {
                    bot.planIndex++;
                }

                if (bot.planIndex >= route.length - 1 && roundElapsed < 14.0) {
                    const trailingPartner = world.livingCT.find(m =>
                        m && m !== bot && !m.isDead &&
                        m.assignedCTStrat?.site === activeStrat.site &&
                        Math.hypot(m.x - bot.x, m.y - bot.y) > 150 &&
                        Math.hypot(m.x - bot.x, m.y - bot.y) < 380
                    );
                    if (trailingPartner && Math.hypot(targetPt.x - bot.x, targetPt.y - bot.y) < 75) {
                        const prevPt = route[Math.max(0, bot.planIndex - 1)] || { x: bot.x, y: bot.y };
                        const routeAxis = Math.atan2(targetPt.y - prevPt.y, targetPt.x - prevPt.x);
                        const paceAng = routeAxis + ((bot.counterStrafeDir || 1) * Math.PI / 2);
                        const paceCand = snapToWalkablePos(
                            targetPt.x + Math.cos(paceAng) * 48,
                            targetPt.y + Math.sin(paceAng) * 48,
                            bot.radius + 4
                        );
                        if (Math.hypot(paceCand.x - targetPt.x, paceCand.y - targetPt.y) >= 24) {
                            destinationPos = paceCand;
                            if (Math.hypot(destinationPos.x - bot.x, destinationPos.y - bot.y) <= 22 &&
                                world.gameTime >= (bot.strafeDirLockUntil || 0)) {
                                bot.counterStrafeDir = -(bot.counterStrafeDir || 1);
                                bot.strafeDirLockUntil = world.gameTime + 0.45;
                            }
                        }
                    }
                }
            }
        } else if ((activeStrat.site === "A" || activeStrat.site === "B") && !bot.isAggroPushing && !bot.isRoamingPatrol) {
            bot.isADPeeking = false;
            const siteAreaPlan = updateAreaControlZone(bot, activeStrat.site, dt);
            if (siteAreaPlan) {
                destinationPos = siteAreaPlan.dest;
                desiredLookAngle = siteAreaPlan.lookAngle;
                wantsToHoldPosition = siteAreaPlan.hold;
                bot.isADPeeking = Boolean(siteAreaPlan.isADPeeking);
                bot.isHoldingCrossfire = siteAreaPlan.hold || bot.isADPeeking;
                bot.isWallHuggingHold = !siteAreaPlan.isPeeking;
                bot.isPatrolling = false;
                bot.isCrouching = false;
                if (bot.getEquippedKey() === "AWP" && siteAreaPlan.hold && hasAWPScopeLineClearance(bot, siteAreaPlan.lookAngle)) {
                    bot.isScoped = true;
                    bot.scopeLevel = 1;
                }
            }
        } else {
            bot.isADPeeking = false;
            const baseSpot = bot.assignedDefenseSpot;
            const hasRecentAcoustic = bot.lastHeardSound && (world.gameTime - bot.lastHeardSound.time < 3.5);

            if (bot.isAggroPushing && bot.ctAggroPushTarget) {
                const distToPush = Math.hypot(bot.ctAggroPushTarget.x - bot.x, bot.ctAggroPushTarget.y - bot.y);
                if (distToPush < 55 || hasRecentAcoustic) {
                    bot.isAggroPushing = false;
                    bot.aggroPushCompleted = true;
                    bot.ctAggroPushTarget = null;
                    bot.isRoamingPatrol = true;
                    bot.roamTimer = 6.0;
                } else {
                    bot.isCrouching = false;
                    destinationPos = bot.ctAggroPushTarget;
                    desiredLookAngle = Math.atan2(bot.ctAggroPushTarget.y - bot.y, bot.ctAggroPushTarget.x - bot.x);
                }
            }

            if (!destinationPos) {
                const dynSpotInFire = bot.dynamicDefensePos && world.firePatches.some(f =>
                    f.life > 0.6 && Math.hypot(f.x - bot.dynamicDefensePos.x, f.y - bot.dynamicDefensePos.y) < (f.radius + 55)
                );
                if (baseSpot && (!bot.dynamicDefensePos || dynSpotInFire || bot.dynamicDefensePos.spotId !== baseSpot.id || bot.lastKillRepositionCount !== (bot.kills || 0))) {
                    bot.dynamicDefensePos = getDynamicCTOffAngle(bot, baseSpot);
                    bot.lastKillRepositionCount = bot.kills || 0;
                    bot.anchorHoldTimer = 0;
                }
                const dynSpot = bot.dynamicDefensePos;
                const distToAnchor = dynSpot ? Math.hypot(dynSpot.x - bot.x, dynSpot.y - bot.y) : Infinity;
                const activeSuspicious = getRelevantSuspiciousSpot(bot);
                const sitePartnerNearby = world.livingCT.some(m =>
                    m && m !== bot && !m.isDead &&
                    m.assignedCTStrat?.site === activeStrat.site &&
                    Math.hypot(m.x - bot.x, m.y - bot.y) < 420
                );
                const isAmbushEligible = dynSpot && (distToAnchor < 85) &&
                    (activeSuspicious !== null || hasRecentAcoustic || sitePartnerNearby || bot.archetype === "AWPER" || bot.archetype === "ANCHOR");

                if (isAmbushEligible && !bot.isRoamingPatrol) {
                    bot.isHoldingCrossfire = true;
                    bot.isPatrolling = false;

                    const isAWPHolder = bot.getEquippedKey() === "AWP";

                    // Clear cues (recent footsteps/gunfire) always outrank suspicious memory spots
                    let targetAim = normalizeAngle(dynSpot.angle);
                    const clearGaze = getActiveGazeHoldAngle(bot);
                    if (clearGaze !== null) targetAim = clearGaze;
                    else if (activeSuspicious && getMapLineOfSight(bot.x, bot.y, activeSuspicious.x, activeSuspicious.y)) {
                        targetAim = Math.atan2(activeSuspicious.y - bot.y, activeSuspicious.x - bot.x);
                    }
                    desiredLookAngle = targetAim;

                    if (isAWPHolder) {
                        wantsToHoldPosition = true;
                        bot.isCrouching = false;
                        destinationPos = { x: dynSpot.x, y: dynSpot.y };
                    } else {
                        wantsToHoldPosition = false;
                        bot.isCrouching = false;
                        bot.isADPeeking = true;
                        destinationPos = getDefenseADStrafeDest(bot, { x: dynSpot.x, y: dynSpot.y }, targetAim, dt, 32);
                    }

                    if (isAWPHolder && hasAWPScopeLineClearance(bot, targetAim)) {
                        bot.isScoped = true;
                        bot.scopeLevel = 1;
                    }

                    const ctAnchorGene = getBotRoleGenes(bot);
                    const ctRepoShift = (!isAWPHolder && ctAnchorGene && Number.isFinite(ctAnchorGene.repositionDelta)) ? ctAnchorGene.repositionDelta : 0;
                    const defaultHoldDur = isAWPHolder ? (11.0 + rnd() * 5.0) : Math.max(4.0, 6.5 + ctRepoShift + rnd() * 4.0);
                    bot.anchorHoldTimer = (bot.anchorHoldTimer || 0) + dt;
                    if (bot.anchorHoldTimer >= (bot.anchorHoldDuration || defaultHoldDur)) {
                        bot.anchorHoldTimer = 0;
                        bot.anchorHoldDuration = defaultHoldDur;
                        bot.dynamicDefensePos = getDynamicCTOffAngle(bot, baseSpot);
                        bot.isHoldingCrossfire = false;
                    }
                } else {
                    bot.isHoldingCrossfire = false;
                    bot.isPatrolling = true;
                    bot.isCrouching = false;

                    if (bot.isRoamingPatrol) {
                        bot.roamTimer = (bot.roamTimer || 0) - dt;
                        if (bot.roamTimer <= 0) {
                            bot.isRoamingPatrol = false;
                            const isSiteA = activeStrat.site === "A";
                            const candidateSpots = CT_DEFENSE_SPOTS.filter(s => s.site === (isSiteA ? "A" : "B"));
                            if (candidateSpots.length > 0) {
                                bot.assignedDefenseSpot = candidateSpots[Math.floor(rnd() * candidateSpots.length)];
                                bot.dynamicDefensePos = getDynamicCTOffAngle(bot, bot.assignedDefenseSpot);
                            }
                        }
                    }

                    if (activeStrat.site === "MID" && activeStrat.patrolPoints) {
                        const pts = activeStrat.patrolPoints;
                        if (!bot.patrolTargetPt || Math.hypot(bot.patrolTargetPt.x - bot.x, bot.patrolTargetPt.y - bot.y) < 55) {
                            bot.patrolTargetPt = pts[Math.floor(rnd() * pts.length)];
                        }
                        destinationPos = bot.patrolTargetPt;
                    } else {
                        const currentSiteKey = activeStrat.site === "B" ? "B" : "A";
                        destinationPos = getSitePatrolDestination(bot, currentSiteKey);
                    }

                    const moveAngle = Math.atan2(destinationPos.y - bot.y, destinationPos.x - bot.x);
                    updatePatrolVision(bot, moveAngle, dt);
                    desiredLookAngle = bot.angle;
                }
            }
        }
    }

    if (!destinationPos) {
        destinationPos = { x: bot.x, y: bot.y };
        wantsToHoldPosition = !(bot.nearbySoundFocusUntil && world.gameTime < bot.nearbySoundFocusUntil);
    } else if (bot.nearbySoundFocusUntil && world.gameTime < bot.nearbySoundFocusUntil && !bot.isDefusing && bot.executePhase !== "PLANT_LOCK") {
        wantsToHoldPosition = false;
        bot.isPatrolling = false;
    }
    // Detect active Molotovs either on destinationPos OR blocking the immediate path segment ahead (staggered ~0.2s per bot)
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

            // Reuse latched skirt/hold spot for 0.65s while the same fire remains active
            const latchValid = bot.fireHoldState &&
                world.gameTime < bot.fireHoldState.until &&
                Math.hypot(bot.fireHoldState.fireX - blockingFire.x, bot.fireHoldState.fireY - blockingFire.y) < 40 &&
                !world.firePatches.some(f => f.life > 0.5 && Math.hypot(f.x - bot.fireHoldState.dest.x, f.y - bot.fireHoldState.dest.y) < f.radius + bot.radius + 8);

            if (!latchValid) {
                let resolvedDest = null;
                let shouldHoldNearEdge = false;

                if (distBotToFire < blockingFire.radius + bot.radius + 6) {
                    // Already touching flames: step straight out to the nearest fire-free side
                    const outAng = Math.atan2(bot.y - blockingFire.y, bot.x - blockingFire.x);
                    resolvedDest = snapToWalkablePos(
                        blockingFire.x + Math.cos(outAng) * standOffDist,
                        blockingFire.y + Math.sin(outAng) * standOffDist,
                        bot.radius + 4
                    );
                } else {
                    // Try skirting around the lateral edge of the fire if open space exists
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

                    // Narrow choke fully blocked by flames: hold cleanly behind the near edge instead of pushing in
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
            // Finish clearing the latched Molotov skirt waypoint so the bot doesn't cut diagonally back into the flame edge
            bot.isAvoidingFire = true;
            destinationPos = bot.fireHoldState.dest;
            wantsToHoldPosition = false;
        } else {
            bot.fireHoldState = null;
        }
    } else if (canRunMolotovReroute) {
        bot.fireHoldState = null;
    }

    // Hysteresis-locked smoke hold: smooth A-D-A-D counter-strafing, rear shoulder-checks, or clean route pivot
    // Only treat the bot as inside smoke once past the rim (c.radius - 6), never 12px outside the edge
    const rawEnclosingSmoke = world.smokeClouds.find(c =>
        c.life > 1.1 &&
        Math.hypot(bot.x - c.x, bot.y - c.y) <= Math.max(24, c.radius - 6) &&
        getMapLineOfSight(c.x, c.y, bot.x, bot.y)
    );
    const enclosingCluster = rawEnclosingSmoke ? getConnectedSmokeCluster(rawEnclosingSmoke) : null;
    const enclosingIsFriendly = isSmokeCloudFriendly(rawEnclosingSmoke, enclosingCluster);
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
// Pre-plant T riflers route through updateSmokeHoldController first to choose Fast Break vs. Instant Reroute/Pivot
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
// Pre-plant CT anchors hold smoke exits instead of dry-pushing through; attackers/retakers commit cleanly
const canPushThroughSmoke = (isPrePlantTSmokeEval || (isCTPrePlantDefender && !isCTRotatingAcrossMap))
  ? false
  : (rawCanPushSmoke || waitedOutThisSmoke ||
      (Boolean(smokeClusterForControl) && !evoHoldOutsideSmoke && bot.getEquippedKey() !== "AWP"));
    // Record smoked choke & trigger a one-time local lane reroute (only if not committed to a Fast Smoke Break)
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

 // Back-out hysteresis latch: after backing out of a smoke rim, override any smoked pocket for 2.6s so the bot never ping-pongs
 if (bot.smokeBackoutHold) {
     const bh = bot.smokeBackoutHold;
     const bhSmokeAlive = world.smokeClouds.some(c =>
         c.life > 0.45 && Math.hypot(c.x - bh.clusterX, c.y - bh.clusterY) <= (bh.clusterRadius + 75)
     );
     if (!bhSmokeAlive || world.gameTime >= bh.until || (!bh.forceHold && canPushThroughSmoke) || isActivelyDefusingOrPlanting || tContestingActiveDefuse || isBombImminent) {
        if (bh.forceHold && world.gameTime >= bh.until) {
            if (isCTPrePlantDefender || (bot.team === "T" && c4State.isPlanted && !tContestingActiveDefuse)) {
                // Passive defenders stay out of the smoke and re-pick a clean dry pocket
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

    // Anti-freeze safeguard: replace idle standing with smooth WASD footwork (with 46px hysteresis to prevent 18px flip-flop)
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

    // Universal Expert+ Never-Stand-Still Override (respects active A-D footwork, silent PLAY_TIME clutches, AWPs, and bomb locks)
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

    // =====================================================================
    // UNIVERSAL PRE-ANGLE 90° CORNER WALK-OUT (BOTH CT & T — ZERO TURNING WHILE EXPOSED)
    // =====================================================================
    const cornerPreAngle = resolvePreAngleCornerWalkOut(bot, destinationPos, wantsToHoldPosition, dt);
 if (cornerPreAngle) {
     desiredLookAngle = cornerPreAngle.lookAngle;
     bot.isCornerPreAngling = true;
     bot.spotPeekPreAimUntil = world.gameTime + 0.55;
     bot.isCornerPreAlignSlowing = Boolean(cornerPreAngle.holdForAlign);
 }

    // =====================================================================
    // CONTINUOUS BODY EXECUTION
    // =====================================================================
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
            const defuseCheckSpot = defuseInfoActive ? findNearestDefuseCheckSpot(bot) : null;
            const canQuietDefuseCheck = Boolean(defuseInfoActive && canTShiftWalkToCheckDefuse(bot, defuseCheckSpot));
            const heardDefuseMustSprint = defuseInfoActive && !canQuietDefuseCheck;
            const inAntiTradeShift = Boolean(bot.antiTradeShift && world.gameTime < bot.antiTradeShift.until);
            const tNeedsSprint = alreadyCompromised || justPlantedEscape || heardDefuseMustSprint || inAntiTradeShift || Boolean(bot.isPostPlantSupportSwing) || Boolean(bot.isKitingRetreat) || Boolean(bot.isDefuseBlindPush) || Boolean(closestEnemy);
            const stealthPerimeter = inAudiblePerimeter || Boolean(bot.isADPeeking) || (canQuietDefuseCheck && distToPlantedC4 <= FOOTSTEP_LISTEN_RADIUS + 100);
            bot.isSilentWalking = stealthPerimeter && !tNeedsSprint;
        }
    } else if (bot.team === "T") {
        bot.isSilentWalking = Boolean((bot.isADPeeking && bot.isHoldingSiteGuard) || bot.isTDefaultHolding);
    } else if (bot.isADPeeking) {
        // Only shift-walk A-D peeks when actively trying to stay hidden near an unheard enemy sound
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

        // Immediately deploy protective smoke/flash across ANY AWP sightline (skip utility throw only if C4 timer is critical)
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

    // Only mark deep smoke entry (inside core radius - 10) and require a 2.5s cooldown between post-smoke head sweeps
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

    if (stayingInsideSmoke && typeof updateInSmokeStealthPlan === "function") {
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
                // Commit smoothly all the way across the smoke cloud; pre-plant Ts fan out ±33° to break CT crosshairs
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
                // Clear nearby deathZones if a bot stalled oscillating in front of a dead teammate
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

    // Yield pace slightly when trailing directly behind a teammate in a tight corridor to prevent body-bump jitter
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

        // Allow single-file advances & rotations in narrow corridors without reversing into teammates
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

    // Anti-stacking: never stick right next to a teammate when holding (exempt active support/trade swings in transit)
    const isHoldingAnyAngle = !bot.isPostPlantSupportSwing &&
        (wantsToHoldPosition || bot.isADPeeking || bot.isWallHuggingHold || (bot.isHoldingCrossfire && distToGoal <= 42));
    if (isHoldingAnyAngle && !bot.isDefusing && bot.executePhase !== "PLANT_LOCK") {
        const overlappingHolder = world.allCharacters.find(other => {
            if (!other || other.isDead || other === bot || other.team !== bot.team) return false;
            // Deterministic tie-breaker: yield to human players, AWPers, or lower-ID teammates
            const otherHasPriority = !other.isBot ||
                (other.getEquippedKey?.() === "AWP" && bot.getEquippedKey() !== "AWP") ||
                ((other.id || 0) < (bot.id || 0) && bot.getEquippedKey() !== "AWP");
            if (!otherHasPriority) return false;

            const dToOther = Math.hypot(other.x - destinationPos.x, other.y - destinationPos.y);
            if (dToOther >= 145) return false;
            // Across a solid wall (> 95px) is a separate lane/room; same sightline (< 145px) or body-close (< 95px) is stacking
            return dToOther < 95 || getMapLineOfSight(other.x, other.y, destinationPos.x, destinationPos.y);
        });

        if (overlappingHolder) {
            // Invalidate all active hold caches so the bot commits to a fresh spot instead of snapping back next frame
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
                // Lock the new spot into areaControlState so it does not snap back after 2.2s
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

    // Open-lane transit spread with hysteresis (trigger < 52px, release >= 68px) and direct-LOS guard so A* routes never snap
    if (!wantsToHoldPosition && !inNarrowSpace && distToGoal > 85 && !bot.isDefusing && bot.executePhase !== "PLANT_LOCK" &&
        getMapLineOfSight(bot.x, bot.y, destinationPos.x, destinationPos.y)) {
        const spreadActive = Boolean(bot.transitSpreadSide && world.gameTime < (bot.transitSpreadSideUntil || 0));
        const spreadCheckDist = spreadActive ? 68 : 52;
        const closeSideMate = world.allCharacters.find(other => {
            if (!other || other.isDead || other === bot || other.team !== bot.team) return false;
            const d = Math.hypot(other.x - bot.x, other.y - bot.y);
            if (d <= 8 || d >= spreadCheckDist) return false;
            const angToOther = Math.atan2(other.y - bot.y, other.x - bot.x);
            return Math.abs(normalizeAngle(angToOther - travelAng)) > 0.45 &&
                   Math.abs(normalizeAngle(angToOther - travelAng)) < 2.35;
        });

        if (closeSideMate) {
            if (!spreadActive) {
                const mateAng = Math.atan2(closeSideMate.y - bot.y, closeSideMate.x - bot.x);
                bot.transitSpreadSide = normalizeAngle(mateAng - travelAng) >= 0 ? -1 : 1;
            }
            bot.transitSpreadSideUntil = world.gameTime + 0.65;
            const awayPerp = normalizeAngle(travelAng + bot.transitSpreadSide * (Math.PI / 2));
            const spreadDest = snapToWalkablePos(
                destinationPos.x + Math.cos(awayPerp) * 38,
                destinationPos.y + Math.sin(awayPerp) * 38,
                bot.radius + 4
            );
            if (!checkWallCollision(spreadDest.x, spreadDest.y, bot.radius + 4) &&
                getMapLineOfSight(bot.x, bot.y, spreadDest.x, spreadDest.y)) {
                destinationPos = spreadDest;
            }
        } else if (!spreadActive) {
            bot.transitSpreadSide = 0;
        }
    }

    // Apply dynamic crosshair hold offset (wide against expected rushes, tight seam for AWP/lurks)
    if ((bot.isHoldingCrossfire || bot.isADPeeking) && desiredLookAngle !== null && desiredLookAngle !== undefined) {
        desiredLookAngle = applyDynamicCrosshairHoldOffset(bot, destinationPos, desiredLookAngle);
    }

    // Universal player-like free-body footwork: subtle micro-drift when holding & organic weave in open transit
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
        // Brisk, versatile A-D & depth footwork around any hold spot (preserves silent walk only when stealth is active)
        const refLook = (desiredLookAngle !== null && desiredLookAngle !== undefined) ? desiredLookAngle : bot.angle;
        const driftDest = getDefenseADStrafeDest(bot, execDest, refLook, dt, 24, false);
        execDest = driftDest;
        execHold = false;
        execSpeed = Math.min(execSpeed, 172);
        if (c4State.isPlanted) bot.isSilentWalking = true;
        updatedDistToGoal = Math.hypot(execDest.x - bot.x, execDest.y - bot.y);
    } else if (canFreeFootwork && !execHold && !bot.isADPeeking && !bot.isMeasuredEntryWeave && !inNarrowSpace && !isQueueingBehindMate &&
        !isNearSpawn(bot.x, bot.y) && updatedDistToGoal > 115 && getMapLineOfSight(bot.x, bot.y, execDest.x, execDest.y)) {
        // Subtle organic lateral feathering ONLY on direct clear sightlines (never pulls bots off A* corner paths)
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
    desiredLookAngle = tryEvolvedSuspicionPrefire(bot, desiredLookAngle);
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