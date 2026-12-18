/* ==========================================================================
   C4 DEFUSE / FAKE-BAIT TACTICS, UTILITY COORDINATION & GUNPLAY / AWP EXECUTORS
   ========================================================================== */
import {
    world,
    matchState,
    c4State,
    pincerState,
    ctPincerState,
    getDifficultyConfig,
    apocalypseState,
    FIXED_VISION_RANGE,
    C4_DEFUSE_RANGE,
    TORSO_RADIUS,
    HEAD_RADIUS,
    HEAD_OFFSET,
    rnd,
    normalizeAngle,
    rotateTowardsDamped,
    audio,
    showAnnouncerBanner,
    getWeaponMuzzleWorldPos
} from '../state.js';
import {
    MAP,
    TACTICAL_CORNERS,
    SITE_PATROL_POINTS,
    T_STRATEGIES,
    CT_STRATEGIES,
    STRATEGIC_POWER_POSITIONS,
    isNearSpawn,
    isStrictlyInsideSite,
    isInsideExpandedSite,
    getClosestRouteIndex
} from '../js-map-physics/dedust2map.js';
import {
    checkWallCollision,
    getMapLineOfSight,
    getLineOfSight,
    getRayObstacleEndpoint,
    hasBodyClearance,
    isInsideSmoke,
    isPointInFire,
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
import { WEAPONS, SPRAY_PATTERNS } from '../combat-match/weapon-behavior.js';
import { performAttack, startReload } from '../combat-match/combat.js';
import {
    isPointVisibleToBot,
    getRelevantSuspiciousSpot,
    getSensoryDistraction,
    getTacticalBlackboardThreat,
    getCornerPeekPrefireTarget,
    isSectorRecentlyCleared,
    recordClearedSector,
    getDeducedAWPTarget,
    evaluateAWPNestPinchability,
    evaluateSoloClutchSiteChoice,
    isSpotTemporarilyCleared,
    markSpotTemporarilyCleared,
    isPointInAWPSightline,
    getVisibleSmokeFireSpark
} from './bot-sensor.js';
import { predictUtilityLandingSpot } from '../display huv/game-render.js';
import {
    syncEvolutionRoundState,
    getActiveMacroPlaybook,
    getEffectiveRetakeConfig,
    getActiveCTDefuseTactic,
    onEvoCTDefuseDecision,
    getEffectiveCTUtilityShift,
    getReflectionDirectives,
    getBotMicroGenes,
    evaluateEmergentAction,
    getEffectiveReloadConfig,
    getActiveTCall, 
    getActiveCTCall, 
    getBotRoleGenes,
    getBotRoundRoll,
    getBotAWPScopeConfig,
    getDiscoveredOffAngleForBot,
    getDiscoveredSniperSpotForBot,
    getEffectiveUtilityConfig,
    shouldBotAvoidSmokeCover,
    getProactiveCounterContactTarget,
    claimProactiveCounterContactTarget,
    onEvoUtilityThrow,
    recordEnemyMacroObservation,
    onEvoBotAction,
    getEvolvedHotAngleTarget,
    getEvoSpotCounterplay,
    onEvoSpotCounterplayStart,
    getLearnedUtilityLineupForBot,
    claimLearnedUtilityLineup,
    getEffectiveTSmokeBreakConfig,
    getRecordedPushTimings,
    getPersistentDangerSpotsForBot,
    getPersistentPostPlantMemory,
    savePersistentPostPlantMemory,
    getPersistentNodeCost,
    getPersistentProngBonus,
    getPersistentRetakePortalBonus,
    recordPersistentPathUsage,
    recordPlayerPathObservation,
    recordPlayerRetakeStageObservation,
    recordPlayerHoldObservation,
    getPersistentCTChokeMemory,
    savePersistentCTChokeMemory,
    getLearnedRetakeReadyZone,
    getRetakeReadyZonePenalty
} from './bot-evolution.js';
import {
    updateUtilityPurposeLearning,
    getEarliestEnemyArrivalTime,
    isUtilityTargetClaimed,
    evaluateUtilitySaturationDemand
} from './bot-utility.js';
import {
    findTacticalCover,
    findCrossfireSupportAngle,
    findMultiAngleSupportPosition
} from './bot-micro-movement.js';
const T_ROTATION_COOLDOWN = 8.5;
const EARLY_MID_DOOR_LOCK_SECONDS = 22.0;

function isDoomMidExplorationEnabled() {
    return true;
}
export function isMidDoorStrategyKey(stratKey) {
    const strat = T_STRATEGIES[stratKey];
    if (!strat) return false;
    const allPts = [...(strat.carrierRoute || []), ...(strat.supportRoute || [])];
    return allPts.some(pt => pt.x >= 1180 && pt.x <= 1450 && pt.y >= 980 && pt.y <= 1180);
}

// Returns true if a T strategy routes through Mid Doors, CT Mid, Catwalk Stairs, Bottom L Connector, CT Spawn, CT Ramp, or B Doors
export function isCTHalfOrMidDoorsStrategy(stratOrKey) {
    const strat = typeof stratOrKey === "string" ? T_STRATEGIES[stratOrKey] : stratOrKey;
    if (!strat) return false;
    const allPts = [...(strat.carrierRoute || []), ...(strat.supportRoute || [])];
    return allPts.some(pt =>
        (pt.x >= 1180 && pt.y >= 740 && pt.y <= 1450) ||
        (pt.x >= 2120 && pt.y >= 460 && pt.y <= 1450)
    );
}

const SITE_CLEAR_POCKETS = {
    A: [
        { x: 2050, y: 135 },
        { x: 2220, y: 175 },
        { x: 2220, y: 340 },
        { x: 2038, y: 542 },
        { x: 1890, y: 180 }
    ],
    B: [
        { x: 2486, y: 1895 },
        { x: 2464, y: 1680 },
        { x: 2165, y: 1530 },
        { x: 2310, y: 1465 }
    ]
};

const SITE_RETAKE_PORTALS = {
    A: [
        {
            name: "A_SHORT_CATWALK",
            doorGroup: "A_SHORT",
            entryPos: { x: 2038, y: 465 },
            preferredStagePos: { x: 1715, y: 542 },
            watchPos: { x: 2050, y: 220 },
            cutoffSmoke: { x: 1890, y: 180 },
            isFlankRoute: true
        },
        {
            name: "A_MID_DOOR_SHORT",
            doorGroup: "A_MID_SHORT_WRAP",
            viaPos: { x: 1290, y: 1080 },
            viaPoints: [
                { x: 1290, y: 1080 }, // Mid Doors
                { x: 870, y: 880 },   // T West Courtyard
                { x: 1350, y: 545 }   // T-side A Short entry (commits east, no U-turn)
            ],
            entryPos: { x: 2038, y: 465 },
            preferredStagePos: { x: 1715, y: 542 },
            watchPos: { x: 2050, y: 220 },
            cutoffSmoke: { x: 1890, y: 180 },
            isFlankRoute: true,
            isDeepFlank: true
        },
        {
            name: "A_CT_RAMP",
            doorGroup: "A_CT_RAMP",
            entryPos: { x: 2225, y: 465 },
            preferredStagePos: { x: 2225, y: 695 },
            watchPos: { x: 2050, y: 180 },
            cutoffSmoke: { x: 2038, y: 465 },
            isFlankRoute: false
        },
        {
            name: "A_LONG_RAMP",
            doorGroup: "A_LONG",
            viaPos: { x: 1290, y: 1080 },
            viaPoints: [
                { x: 1290, y: 1080 }, // Mid Doors
                { x: 870, y: 880 },   // T West Courtyard
                { x: 910, y: 200 }    // A Long Corner (commits straight down A Long)
            ],
            entryPos: { x: 1860, y: 180 },
            preferredStagePos: { x: 1620, y: 180 },
            watchPos: { x: 2050, y: 220 },
            cutoffSmoke: { x: 2225, y: 420 },
            isFlankRoute: true,
            isDeepFlank: true
        }
    ],
    B: [
        {
            name: "B_DOORS_WEST",
            doorGroup: "B_DOORS",
            entryPos: { x: 2245, y: 1435 },
            preferredStagePos: { x: 2225, y: 1310 },
            watchPos: { x: 2210, y: 1760 },
            cutoffSmoke: { x: 2245, y: 1435 },
            isFlankRoute: false
        },
        {
            name: "B_DOORS_EAST",
            doorGroup: "B_DOORS",
            entryPos: { x: 2375, y: 1435 },
            preferredStagePos: { x: 2395, y: 1310 },
            watchPos: { x: 2435, y: 1760 },
            cutoffSmoke: { x: 2375, y: 1435 },
            isFlankRoute: false
        },
        {
            name: "B_MAZE_TOP_FLANK",
            doorGroup: "MAZE_TOP",
            viaPos: { x: 1733, y: 1420 }, // Mid Connector -> Top Maze
            entryPos: { x: 2040, y: 1561 },
            preferredStagePos: { x: 1915, y: 1561 },
            watchPos: { x: 2185, y: 1625 },
            cutoffSmoke: { x: 1915, y: 1561 },
            isFlankRoute: true
        },
        {
            name: "B_MAZE_MID_FLANK",
            doorGroup: "MAZE_MID",
            entryPos: { x: 2050, y: 1712 },
            preferredStagePos: { x: 1880, y: 1712 },
            watchPos: { x: 2280, y: 1780 },
            cutoffSmoke: { x: 1955, y: 1712 },
            isFlankRoute: true
        },
        {
            name: "B_TUNNEL_MAZE_MID",
            doorGroup: "B_TUNNEL_MID_WRAP",
            viaPos: { x: 1290, y: 1080 },
            viaPoints: [
                { x: 1290, y: 1080 }, // Mid Doors
                { x: 900, y: 1715 },  // West Maze Plaza (via Upper Tunnel)
                { x: 1350, y: 1715 }  // Mid Maze west mouth
            ],
            entryPos: { x: 2050, y: 1712 },
            preferredStagePos: { x: 1880, y: 1712 },
            watchPos: { x: 2280, y: 1780 },
            cutoffSmoke: { x: 2245, y: 1435 },
            isFlankRoute: true,
            isDeepFlank: true
        },
        {
            name: "B_TUNNEL_MAZE_BOT",
            doorGroup: "B_TUNNEL_BOT_WRAP",
            viaPos: { x: 1290, y: 1080 },
            viaPoints: [
                { x: 1290, y: 1080 }, // Mid Doors
                { x: 900, y: 1715 },  // West Maze Plaza (via Upper Tunnel)
                { x: 1350, y: 1885 }  // Bottom Maze west mouth
            ],
            entryPos: { x: 2050, y: 1877 },
            preferredStagePos: { x: 1880, y: 1877 },
            watchPos: { x: 2340, y: 1820 },
            cutoffSmoke: { x: 2310, y: 1435 },
            isFlankRoute: true,
            isDeepFlank: true
        }
    ]
};

const T_AWP_OVERWATCH_ANCHORS = {
    prePlant: {
        A: { targetPos: { x: 1410, y: 180 }, focusPos: { x: 1890, y: 180 } },
        B: { targetPos: { x: 1912, y: 1520 }, focusPos: { x: 2165, y: 1530 } }
    },
    postPlant: {
        A: [
            { id: "A_AWP_EAST_CUBBY", targetPos: { x: 2220, y: 175 }, focusPos: { x: 1410, y: 180 }, altFocusPos: { x: 2225, y: 695 } },
            { id: "A_AWP_NORTH_WALL", targetPos: { x: 2050, y: 85 }, focusPos: { x: 1560, y: 180 } },
            { id: "A_AWP_LONG_PIT", targetPos: { x: 1410, y: 105 }, focusPos: { x: 1890, y: 180 } },
            { id: "A_AWP_SHORT_WATCH", targetPos: { x: 2038, y: 310 }, focusPos: { x: 2038, y: 542 } },
            { id: "A_AWP_RAMP_OFF", targetPos: { x: 2215, y: 310 }, focusPos: { x: 2225, y: 695 } },
            { id: "A_AWP_CATWALK", targetPos: { x: 1690, y: 542 }, focusPos: { x: 2038, y: 542 } }
        ],
        B: [
            { id: "B_AWP_SOUTH_DOORS", targetPos: { x: 2210, y: 1895 }, focusPos: { x: 2265, y: 1435 } },
            { id: "B_AWP_EAST_CUBBY", targetPos: { x: 2486, y: 1895 }, focusPos: { x: 2365, y: 1435 } },
            { id: "B_AWP_EAST_MID_OFF", targetPos: { x: 2465, y: 1680 }, focusPos: { x: 2310, y: 1435 } },
            { id: "B_AWP_NW_CROSS", targetPos: { x: 2140, y: 1495 }, focusPos: { x: 2375, y: 1435 } },
            { id: "B_AWP_TOP_MAZE", targetPos: { x: 2170, y: 1561 }, focusPos: { x: 1915, y: 1561 } },
            { id: "B_AWP_MID_MAZE", targetPos: { x: 2180, y: 1712 }, focusPos: { x: 1760, y: 1712 } }
        ]
    }
};

const CT_AWP_OVERWATCH_IDS = {
    prePlant: {
        A: ["A_SHORT_DOOR_HOLD", "A_EAST_CUBBY_HOLD"],
        B: ["B_DOORS_HOLD"],
        MID: ["MID_DOORS_CT_SIDE"]
    },
    postPlant: {
        A: ["A_SHORT_DOOR_HOLD", "A_EAST_CUBBY_HOLD", "MID_DOORS_CT_SIDE"],
        B: ["B_DOORS_HOLD", "MID_DOORS_CT_SIDE"]
    }
};

/* ==========================================================================
   TEAM ROTATION, SITE CONTROL & TETHER HELPERS
   ========================================================================== */
export function commitCTSiteRotation(bot, siteKey, duration = 12.0) {
    if (!bot || bot.team !== "CT" || (siteKey !== "A" && siteKey !== "B")) return;
    if (c4State.isPlanted) return;

    const stratKey = siteKey === "B" ? "PATROL_B" : "PATROL_A";
    const nextStrat = CT_STRATEGIES[stratKey];
    if (!nextStrat) return;

    const alreadyCommitted = bot.committedRotateSite === siteKey &&
        world.gameTime < (bot.committedRotateUntil || 0);

    bot.committedRotateSite = siteKey;
    bot.committedRotateUntil = Math.max(bot.committedRotateUntil || 0, world.gameTime + duration);

    if (!alreadyCommitted && bot.assignedCTStrat?.site !== siteKey) {
        bot.assignedCTStrat = nextStrat;
        bot.role = nextStrat.name;
        bot.planIndex = nextStrat.route.length;
        bot.isFollowingPlanRoute = false;
        bot.hasReachedAssignedSite = false;
        bot.areaControlState = null;
        bot.dynamicDefensePos = null;
        bot.isHoldingCrossfire = false;
    }
}

export function isTSquadOccupyingSite(siteKey = null) {
    const aliveTs = world.livingT.filter(t => t && !t.isDead);
    if (aliveTs.length === 0) return false;

    const checkSite = (key) => {
        const siteRect = key === "B" ? MAP.siteB : MAP.siteA;
        if (!siteRect) return false;

        const tsInSite = aliveTs.filter(t =>
            isInsideExpandedSite(t.x, t.y, siteRect) ||
            Math.hypot(siteRect.safeSpot.x - t.x, siteRect.safeSpot.y - t.y) < 230
        ).length;

        const ctsContesting = world.livingCT.filter(c =>
            c && !c.isDead && isInsideExpandedSite(c.x, c.y, siteRect)
        ).length;

        return tsInSite >= 1 && tsInSite >= ctsContesting;
    };

    if (siteKey) return checkSite(siteKey);
    return checkSite("A") || checkSite("B");
}

export function isTSiteSafeForCarrierPlant(siteKey = null) {
    // Carrier behaves like a normal T bot and plants naturally upon entering the bombsite (no teammate call-in gate)
    return isTReadyToPlantAtSite(siteKey);
}

export function isTReadyToPlantAtSite(siteKey = null) {
    if (c4State.isPlanted || c4State.isDropped || !c4State.carrier || c4State.carrier.isDead) {
        return false;
    }
    const carrier = c4State.carrier;
    const targetKey = siteKey || carrier.assignedSite ||
        (T_STRATEGIES[world.currentTStrategyKey]?.targetSite) || "A";
    const siteRect = targetKey === "B" ? MAP.siteB : MAP.siteA;
    if (!siteRect) return false;

    const carrierInsideSite = isStrictlyInsideSite(carrier.x, carrier.y, siteRect);
    if (!carrierInsideSite) return false;

    // Inside any active smoke, carrier commits to planting naturally
    if (isInsideSmoke(carrier.x, carrier.y, 4)) return true;

    // Only block planting if a CT is actually in the carrier's sightline or point-blank (< 165px); avoids blind freezes on unseen CTs
    const ctsThreateningPlant = world.livingCT.filter(c => {
        if (!c || c.isDead) return false;
        const distToCarrier = Math.hypot(c.x - carrier.x, c.y - carrier.y);
        if (distToCarrier < 165 && getMapLineOfSight(c.x, c.y, carrier.x, carrier.y)) return true;
        return false;
    }).length;

    return ctsThreateningPlant === 0;
}

function getRoundElapsed() {
    if (world.gameMode === "PRACTICE") return Math.max(25.0, world.gameTime || 25.0);
    return Math.max(0, 115 - matchState.roundTimer);
}

export function isTFastExecuteActive(siteKey = null) {
    if (world.gameMode === "PRACTICE" || c4State.isPlanted || matchState.roundPhase !== "COMBAT") return false;
    if (world.livingT.length === 1) return true;

    const activeStrat = T_STRATEGIES[world.currentTStrategyKey];
    const targetKey = siteKey || activeStrat?.targetSite || "A";
    const siteRect = targetKey === "B" ? MAP.siteB : MAP.siteA;
    if (!siteRect) return false;

    // 1. Site is already occupied or ready to plant
    if (isTSquadOccupyingSite(targetKey) || isTReadyToPlantAtSite(targetKey)) {
        return true;
    }

    // 2. Post-entry-kill flood: flood immediately only when a CT defender at our target site falls
    const allCTs = [world.player, ...world.bots].filter(e => e && e.team === "CT");
    const hasTargetSitePick = allCTs.some(c => c.isDead && isPointInTacticalSector(c.x, c.y, targetKey));
    if (hasTargetSitePick) {
        return true;
    }

    // 3. Late-round clock commit (< 26s left): commit together so the carrier has time to plant
    if (matchState.roundTimer <= 26.0) {
        return true;
    }

    // 4. Confirmed CT over-rotation away from our target site after opening bait phase
    const roundElapsed = 115 - matchState.roundTimer;
    if (roundElapsed >= 10.0) {
        const oppSite = targetKey === "A" ? "B" : "A";
        const ctOnTarget = countDistinctCTPresence(targetKey);
        const ctOnOpposite = countDistinctCTPresence(oppSite);
        if (ctOnTarget <= 1 && ctOnOpposite >= 2) {
            return true;
        }
    }

    return false;
}

// Returns true if a pre-plant T bot can push directly into its target bombsite without detouring toward a side-lane enemy
export function isTSideLaneDistraction(bot, threatPos) {
    if (!bot || bot.team !== "T" || c4State.isPlanted || c4State.isDropped || !threatPos) return false;

    const activeStrat = T_STRATEGIES[world.currentTStrategyKey];
    const targetSiteKey = bot.assignedSite || activeStrat?.targetSite || "A";
    const siteRect = targetSiteKey === "B" ? MAP.siteB : MAP.siteA;
    if (!siteRect) return false;

    const siteX = siteRect.safeSpot.x;
    const siteY = siteRect.safeSpot.y;
    const distBotToSite = Math.hypot(siteX - bot.x, siteY - bot.y);
    const distThreatToSite = Math.hypot(siteX - threatPos.x, siteY - threatPos.y);
    const distBotToThreat = Math.hypot(threatPos.x - bot.x, threatPos.y - bot.y);

    // 0. Never ignore an active flanker/shooter who just hit a T or has direct LOS within combat range
    const botJustHitByThreat = Boolean(
        bot.lastHitBy && !bot.lastHitBy.isDead &&
        (world.gameTime - (bot.lastHitTime || -99)) < 2.5 &&
        Math.hypot((bot.lastDamageSourcePos?.x ?? bot.lastHitBy.x) - threatPos.x, (bot.lastDamageSourcePos?.y ?? bot.lastHitBy.y) - threatPos.y) < 180
    );
    const squadJustHitHere = (world.squadHelpSignals || []).some(sig =>
        sig && sig.team === "T" &&
        (world.gameTime - sig.time) < 2.8 &&
        (!sig.targetEnemy || !sig.targetEnemy.isDead) &&
        Math.hypot((sig.approxPos || sig.enemyPos).x - threatPos.x, (sig.approxPos || sig.enemyPos).y - threatPos.y) < 180
    );
    const directLineShooter = distBotToThreat <= 680 && getMapLineOfSight(bot.x, bot.y, threatPos.x, threatPos.y);
    if (botJustHitByThreat || squadJustHitHere || directLineShooter) {
        return false;
    }

    // 1. Clear enemies inside the site — EXCEPT on Site B pre-plant, watch far-north B Doors CTs from bottom cover instead of chasing north
    if (isInsideExpandedSite(threatPos.x, threatPos.y, siteRect)) {
        const isFarNorthBDoorsThreat = targetSiteKey === "B" &&
            threatPos.y <= 1590 &&
            bot.y >= 1650 &&
            distBotToThreat >= 230;
        if (!isFarNorthBDoorsThreat) return false;
        return true;
    }

    // 2. Already inside or at the bombsite edge: push into site & hold from cover instead of pushing out to a side lane
    if (isInsideExpandedSite(bot.x, bot.y, siteRect) || distBotToSite <= 320) {
        return true;
    }

    // 3. Allow engaging enemies that physically sit on this bot's upcoming route into the bombsite
    const baseRoute = activeStrat
        ? ((bot.squadGroup === "ALPHA" || bot.archetype === "ENTRY") ? activeStrat.carrierRoute : activeStrat.supportRoute)
        : [];
    const planPath = bot.customALaneRoute || bot.customMazeRoute || baseRoute || [];
    const startIdx = Math.max(0, bot.planIndex || 0);
    const upcomingPts = planPath.slice(startIdx);

    const blocksUpcomingRoute = upcomingPts.some(pt =>
        Math.hypot(pt.x - threatPos.x, pt.y - threatPos.y) <= 155 &&
        getMapLineOfSight(pt.x, pt.y, threatPos.x, threatPos.y)
    );
    if (blocksUpcomingRoute && distThreatToSite < distBotToSite + 40) {
        return false;
    }

    // 4. Threat is behind/farther from site, behind a side wall, or requires detouring off the direct site push
    const nextGoal = upcomingPts[0] || siteRect.safeSpot;
    const routeAng = Math.atan2(nextGoal.y - bot.y, nextGoal.x - bot.x);
    const threatAng = Math.atan2(threatPos.y - bot.y, threatPos.x - bot.x);
    const offAxis = Math.abs(normalizeAngle(threatAng - routeAng)) > 0.62;
    const behindWall = !getMapLineOfSight(bot.x, bot.y, threatPos.x, threatPos.y);
    const fartherFromSite = distThreatToSite > (distBotToSite - 35);
    const requiresDetour = (distBotToThreat + distThreatToSite) > (distBotToSite + 165);

    return fartherFromSite || requiresDetour || (offAxis && (behindWall || distBotToThreat > 175));
}

export function isBeyondOverchaseTether(bot, targetPos) {
    if (!bot || !targetPos) return false;
    const teammates = bot.team === "CT" ? world.livingCT : world.livingT;
    if (teammates.length <= 1) return false;

    // Allow CTs to break the 340px anchor leash when actively chasing/pinching a confirmed AWPer
    if (bot.team === "CT" && (!c4State.isPlanted || c4State.timer > (bot.hasDefuseKit ? 9.5 : 14.5))) {
        const awpNest = getDeducedAWPTarget("CT", targetPos.x, targetPos.y, 1450);
        if (awpNest && Math.hypot(awpNest.x - targetPos.x, awpNest.y - targetPos.y) <= 220) {
            return false;
        }
    }

    let anchorX = bot.x;
    let anchorY = bot.y;

    if (c4State.isPlanted) {
        anchorX = c4State.plantX;
        anchorY = c4State.plantY;
    } else if (bot.team === "T") {
        if (c4State.isDropped) {
            anchorX = c4State.dropX;
            anchorY = c4State.dropY;
        } else if (c4State.carrier && !c4State.carrier.isDead && c4State.carrier !== bot) {
            anchorX = c4State.carrier.x;
            anchorY = c4State.carrier.y;
        } else {
            const siteRect = bot.assignedSite === "B" ? MAP.siteB : MAP.siteA;
            anchorX = siteRect.safeSpot.x;
            anchorY = siteRect.safeSpot.y;
        }
    } else if (bot.team === "CT" && bot.assignedDefenseSpot) {
        anchorX = bot.assignedDefenseSpot.x;
        anchorY = bot.assignedDefenseSpot.y;
    }

    const botToAnchor = Math.hypot(bot.x - anchorX, bot.y - anchorY);
    const targetToAnchor = Math.hypot(targetPos.x - anchorX, targetPos.y - anchorY);
    const isTPostPlant = c4State.isPlanted && bot.team === "T";
    const maxAnchorRadius = isTPostPlant ? 460 : 340;
    const maxChaseMargin = isTPostPlant ? 200 : 280;
    return targetToAnchor > botToAnchor + maxChaseMargin && targetToAnchor > maxAnchorRadius;
}

/* ==========================================================================
   SQUAD TACTICAL COORDINATOR & ROLE ASSIGNERS
   ========================================================================== */
function hasUsableAWP(bot) {
    if (!bot || bot.primaryKey !== "AWP") return false;
    const clip = bot.clips ? (bot.clips["AWP"] || 0) : 0;
    const reserve = bot.reserves ? (bot.reserves["AWP"] || 0) : 0;
    return (clip + reserve) > 0;
}

function getAWPOverwatchAnchor(bot) {
    const team = bot.team;
    const targetSite = c4State.isPlanted
        ? (c4State.plantSite || "A")
        : (team === "T" ? (bot.assignedSite || "A") : (bot.assignedCTStrat?.site || "A"));

    let rawAnchor = null;
    if (team === "CT") {
        const phaseTable = c4State.isPlanted ? CT_AWP_OVERWATCH_IDS.postPlant : CT_AWP_OVERWATCH_IDS.prePlant;
        const preferredIds = phaseTable[targetSite] || phaseTable.A;
        const orderedIds = preferredIds.length > 1 && bot.lastCTAWPAnchorId
            ? [...preferredIds.filter(id => id !== bot.lastCTAWPAnchorId), bot.lastCTAWPAnchorId]
            : preferredIds;

        for (let i = 0; i < orderedIds.length; i++) {
            const pos = STRATEGIC_POWER_POSITIONS.find(p => p.id === orderedIds[i]);
            if (pos) {
                bot.lastCTAWPAnchorId = pos.id;
                rawAnchor = {
                    targetPos: { x: pos.anchorX, y: pos.anchorY },
                    focusPos: { x: pos.doorSeamX, y: pos.doorSeamY }
                };
                break;
            }
        }
    } else if (!c4State.isPlanted) {
        const template = targetSite === "B" ? T_AWP_OVERWATCH_ANCHORS.prePlant.B : T_AWP_OVERWATCH_ANCHORS.prePlant.A;
        rawAnchor = {
            targetPos: { ...template.targetPos },
            focusPos: { ...template.focusPos }
        };
    } else {
        const pool = targetSite === "B" ? T_AWP_OVERWATCH_ANCHORS.postPlant.B : T_AWP_OVERWATCH_ANCHORS.postPlant.A;
        const allies = world.livingT.filter(t => t && t !== bot && !t.isDead);
        const deathZones = world.tacticalIntel?.deathZones?.T || [];
        if (!world.lastTPostPlantAWPId) world.lastTPostPlantAWPId = {};

        const ctOnRamp = targetSite === "A" && (
            Object.values(world.sharedEnemyIntelT || {}).some(i =>
                i && i.enemy && !i.enemy.isDead && !i.isSpotCleared &&
                (world.gameTime - i.time < 4.5) && i.x >= 2080 && i.y >= 320
            ) || (bot.lastHeardSound && (world.gameTime - bot.lastHeardSound.time < 3.2) &&
                bot.lastHeardSound.x >= 2080 && bot.lastHeardSound.y >= 320)
        );

        let chosenTemplate = pool[0];
        let bestScore = -Infinity;

        for (let i = 0; i < pool.length; i++) {
            const cand = pool[i];
            let score = (rnd() - 0.5) * 65;

            if (bot.lastPostPlantAWPAnchorId === cand.id) score -= 210;
            if (world.lastTPostPlantAWPId[targetSite] === cand.id) score -= 115;

            if (world.firePatches.some(f => f.life > 0.5 && isPointInFire(cand.targetPos.x, cand.targetPos.y, f, 45))) {
                score -= 600;
            }
            if (deathZones.some(dz => !dz.cleared && world.gameTime < dz.expiresAt &&
                Math.hypot(dz.x - cand.targetPos.x, dz.y - cand.targetPos.y) < 175)) {
                score -= 380;
            }
            for (let a = 0; a < allies.length; a++) {
                const dAlly = Math.hypot(cand.targetPos.x - allies[a].x, cand.targetPos.y - allies[a].y);
                if (dAlly < 135) score -= (135 - dAlly) * 2.2;
            }

            // Boost anchors whose watch lane matches fresh CT audio
            if (bot.lastHeardSound && (world.gameTime - bot.lastHeardSound.time < 4.0)) {
                const dCue = Math.hypot(bot.lastHeardSound.x - cand.focusPos.x, bot.lastHeardSound.y - cand.focusPos.y);
                if (dCue < 520) score += (520 - dCue) * 0.25;
            }

            // Boost anchors overlooking marked hot CT retake routes from this round or recent rounds
            const siteRetakeRoutes = world.tPostPlantRetakeMemory?.routes?.[targetSite];
            if (siteRetakeRoutes) {
                let routeBoost = 0;
                for (const rId in siteRetakeRoutes) {
                    const rt = siteRetakeRoutes[rId];
                    if (rt.heat < 0.75) continue;
                    const rtPt = (rt.lastPos && rt.lastRound === matchState.roundNumber) ? rt.lastPos : rt.choke;
                    if (Math.hypot(cand.focusPos.x - rtPt.x, cand.focusPos.y - rtPt.y) < 340 ||
                        getMapLineOfSight(cand.targetPos.x, cand.targetPos.y, rtPt.x, rtPt.y)) {
                        routeBoost = Math.max(routeBoost, Math.min(110, rt.heat * 32));
                    }
                }
                score += routeBoost;
            }

            if (score > bestScore) {
                bestScore = score;
                chosenTemplate = cand;
            }
        }

        bot.lastPostPlantAWPAnchorId = chosenTemplate.id;
        world.lastTPostPlantAWPId[targetSite] = chosenTemplate.id;

        const focusPt = (ctOnRamp && chosenTemplate.altFocusPos)
            ? { ...chosenTemplate.altFocusPos }
            : { ...chosenTemplate.focusPos };

        // Sample an unpredictable 20-68px off-angle offset around the chosen AWP anchor with clear scope sightline
        let jitteredPos = { ...chosenTemplate.targetPos };
        let bestJitterScore = -Infinity;
        for (let k = 0; k < 8; k++) {
            const ang = rnd() * Math.PI * 2;
            const rad = k === 0 ? 0 : (22 + rnd() * 46);
            const rawX = Math.max(80, Math.min(MAP.width - 80, chosenTemplate.targetPos.x + Math.cos(ang) * rad));
            const rawY = Math.max(80, Math.min(MAP.height - 80, chosenTemplate.targetPos.y + Math.sin(ang) * rad));
            const snapped = navCellToWorld(worldToNavCell(rawX, rawY));

            if (checkWallCollision(snapped.x, snapped.y, bot.radius + 4)) continue;
            if (world.firePatches.some(f => f.life > 0.5 && isPointInFire(snapped.x, snapped.y, f, 40))) continue;
            if (!getMapLineOfSight(snapped.x, snapped.y, focusPt.x, focusPt.y)) continue;

            const sightAng = Math.atan2(focusPt.y - snapped.y, focusPt.x - snapped.x);
            const hit = getRayObstacleEndpoint(snapped.x, snapped.y, sightAng, 220);
            if (Math.hypot(hit.x - snapped.x, hit.y - snapped.y) < 140) continue;

            let jScore = (k === 0 ? -18 : 25) + (rnd() - 0.5) * 16;
            for (let w = 0; w < 8; w++) {
                const wa = w * (Math.PI / 4);
                if (checkWallCollision(snapped.x + Math.cos(wa) * 34, snapped.y + Math.sin(wa) * 34, 10)) {
                    jScore += 45;
                    break;
                }
            }
            if (jScore > bestJitterScore) {
                bestJitterScore = jScore;
                jitteredPos = snapped;
            }
        }

        rawAnchor = {
            targetPos: jitteredPos,
            focusPos: focusPt
        };
    }

    if (!rawAnchor) return null;

    // DOOM AWPer Positioning Evolution: try winning sniper perches discovered in earlier rounds
    const awpEvoCfg = getBotAWPScopeConfig(bot);
    if (awpEvoCfg && rnd() < (0.35 + (awpEvoCfg.standoffAggro || 0.5) * 0.25)) {
        const sniperSpot = getDiscoveredSniperSpotForBot(bot, rawAnchor.targetPos.x, rawAnchor.targetPos.y, 640);
        if (sniperSpot && !world.firePatches.some(f => f.life > 0.5 && isPointInFire(sniperSpot.x, sniperSpot.y, f, 45))) {
            const lookFocus = {
                x: Math.max(80, Math.min(MAP.width - 80, sniperSpot.x + Math.cos(sniperSpot.angle || 0) * 420)),
                y: Math.max(80, Math.min(MAP.height - 80, sniperSpot.y + Math.sin(sniperSpot.angle || 0) * 420))
            };
            const hitCheck = getRayObstacleEndpoint(sniperSpot.x, sniperSpot.y, sniperSpot.angle || 0, 260);
            if (Math.hypot(hitCheck.x - sniperSpot.x, hitCheck.y - sniperSpot.y) >= (awpEvoCfg.preScopeRange || 140)) {
                rawAnchor = {
                    targetPos: { x: sniperSpot.x, y: sniperSpot.y },
                    focusPos: lookFocus
                };
            }
        }
    }

    const aimAng = Math.atan2(rawAnchor.focusPos.y - rawAnchor.targetPos.y, rawAnchor.focusPos.x - rawAnchor.targetPos.x);
    const hitPt = getRayObstacleEndpoint(rawAnchor.targetPos.x, rawAnchor.targetPos.y, aimAng, 200);
    const repeatingSameSpot = bot.lastAWPAnchorPos &&
        Math.hypot(bot.lastAWPAnchorPos.x - rawAnchor.targetPos.x, bot.lastAWPAnchorPos.y - rawAnchor.targetPos.y) < 42;
    if (repeatingSameSpot || Math.hypot(hitPt.x - rawAnchor.targetPos.x, hitPt.y - rawAnchor.targetPos.y) < 135) {
        const altCross = findCrossfireSupportAngle(bot, rawAnchor.focusPos, bot.lastAWPAnchorPos);
        const adjusted = altCross
            ? { x: altCross.x, y: altCross.y }
            : findMultiAngleSupportPosition(bot, rawAnchor.focusPos.x, rawAnchor.focusPos.y, bot, (bot.id % 2 === 0 ? 1 : -1));
        if (adjusted) rawAnchor.targetPos = adjusted;
    }

    bot.lastAWPAnchorPos = { x: rawAnchor.targetPos.x, y: rawAnchor.targetPos.y };
    return rawAnchor;
}

function createOrderScheduler(aliveBots, aliveCount, teamOrders) {
    const claimedIds = new Set();

    aliveBots.forEach(bot => {
        const ord = bot.tacticalOrder;
        const isLowPriorityDefault = Boolean(
            ord && (ord.isDefaultExecute || ord.role === "BREACH_ENTRY" || (ord.role === "SUPPRESS_COVER" && !ord.focusPos))
        );
        const isPersistentPlantOrder = ord &&
            (ord.role === "SITE_PLANT_ESCORT" || ord.role === "OBJECTIVE_PLANT") &&
            !c4State.isPlanted &&
            !c4State.isDropped;
        const defuseInterrupt = Boolean(
            c4State.isPlanted &&
            bot.team === "T" &&
            (c4State.isBeingDefused ||
                ((world.gameTime - (c4State.lastDefuseSoundTime ?? -99)) < 5.0 &&
                    (world.tDefuseInfoClearedAt ?? -99) < (c4State.lastDefuseSoundTime ?? -99)))
        );
        const awpFiredShot = Boolean(
            ord && ord.lastShotAtAssign !== undefined && (bot.lastShotTime || -99) > ord.lastShotAtAssign
        );
        const awpShouldReposition = Boolean(
            ord && ord.role === "AWP_OVERWATCH" && (
                defuseInterrupt ||
                awpFiredShot ||
                (ord.killsAtAssign !== undefined && (bot.kills || 0) > ord.killsAtAssign) ||
                (ord.targetPos && world.firePatches.some(f => f.life > 0.5 && isPointInFire(ord.targetPos.x, ord.targetPos.y, f, 45)))
            )
        );
        if (ord &&
            !isLowPriorityDefault &&
            !awpShouldReposition &&
            !defuseInterrupt &&
            world.gameTime < ord.expiresAt &&
            (ord.assignedByCount === aliveCount || isPersistentPlantOrder) &&
            ord.isPlantedSnapshot === c4State.isPlanted) {
            claimedIds.add(bot.id);
        } else {
            bot.tacticalOrder = null;
            delete teamOrders[bot.id];
        }
    });

    return {
        setOrder(bot, orderData) {
            if (!bot || !bot.isBot || claimedIds.has(bot.id)) return false;
            const fullOrder = {
                ...orderData,
                assignedByCount: aliveCount,
                isPlantedSnapshot: c4State.isPlanted
            };
            bot.tacticalOrder = fullOrder;
            teamOrders[bot.id] = fullOrder;
            claimedIds.add(bot.id);
            return true;
        },
        getUnclaimed() {
            return aliveBots.filter(b => !claimedIds.has(b.id));
        }
    };
}

function assignObjectiveOrders(team, scheduler) {
    if (team === "T" && !c4State.isPlanted) {
        if (c4State.isDropped) {
            updateDesignatedRetriever();
        }
        return false;
    } else if (team === "CT" && c4State.isPlanted && c4State.designatedDefuser &&
        c4State.designatedDefuser.isBot && !c4State.designatedDefuser.isDead) {
        scheduler.setOrder(c4State.designatedDefuser, {
            role: "OBJECTIVE_DEFUSE",
            targetPos: { x: c4State.plantX, y: c4State.plantY },
            focusPos: { x: c4State.plantX, y: c4State.plantY },
            avoidLongDuels: false,
            expiresAt: world.gameTime + 1.2
        });
    }

    return false;
}

function assignAWPOrders(team, scheduler) {
    if (team === "T" && !c4State.isPlanted) return;
    scheduler.getUnclaimed().forEach(bot => {
        if (!hasUsableAWP(bot)) return;
        const ow = getAWPOverwatchAnchor(bot);
        if (!ow) return;

        const awpThreat = getDeducedAWPTarget(team, bot.x, bot.y, 780);
        const hasDirectAWPLine = awpThreat && getMapLineOfSight(ow.targetPos.x, ow.targetPos.y, awpThreat.x, awpThreat.y);
        const focus = hasDirectAWPLine
            ? { x: awpThreat.x, y: awpThreat.y }
            : ow.focusPos;

        const awpCfg = getBotAWPScopeConfig(bot);
        const patienceScale = awpCfg ? (0.65 + (awpCfg.holdPatience ?? 0.65) * 0.75) : 1.0;
        const holdDuration = ((team === "T" && c4State.isPlanted)
            ? (7.5 + rnd() * 4.5)
            : 6.0) * patienceScale;
        scheduler.setOrder(bot, {
            role: "AWP_OVERWATCH",
            targetPos: ow.targetPos,
            focusPos: focus,
            killsAtAssign: bot.kills || 0,
            lastShotAtAssign: bot.lastShotTime || -99,
            expiresAt: world.gameTime + holdDuration
        });
    });
}

function assignSuspicionOrders(team, scheduler) {
    const roundElapsed = 115 - matchState.roundTimer;
    const minEscalationTime = team === "T" ? 3.5 : 8.5;

    const hotzones = (world.tacticalIntel.killerHotzones[team] || []).filter(h =>
        (!isSpotTemporarilyCleared(h) && !isSectorRecentlyCleared(team, h.x, h.y, 120)) ||
        world.gameTime < (h.confirmedUntil || 0)
    );
    const traces = (world.tacticalIntel.ballisticTraces[team] || []).filter(t =>
        world.gameTime < t.expiresAt && !isSectorRecentlyCleared(team, t.x, t.y, 120)
    );

    let topThreat = null;
    let topTier = 0;

    for (let i = 0; i < hotzones.length; i++) {
        const hz = hotzones[i];
        if (team === "CT" && !c4State.isPlanted && hz.weaponCategory !== "sniper" && hz.x < 760) {
            continue;
        }
        const isConfirmed = world.gameTime < (hz.confirmedUntil || 0) || (hz.kills || 0) >= 2;
        const effKills = isConfirmed ? Math.max(hz.kills || 0, 4) : (hz.kills || 1);
        const tier = effKills >= 4 ? 3 : (effKills >= 2 ? 2 : 1);
        if (tier > topTier) {
            topTier = tier;
            topThreat = { x: hz.x, y: hz.y, tier, isConfirmed, weaponCategory: hz.weaponCategory || "rifle" };
        }
    }
    for (let i = 0; i < traces.length; i++) {
        const tr = traces[i];
        // Pre-plant CTs ignore deep T-spawn traces, but can contest Mid Doors / Mid Courtyard freely
        if (team === "CT" && !c4State.isPlanted && tr.weaponCategory !== "sniper") {
            const outsideCTLines = tr.x < 760 || (tr.x < 1200 && tr.y > 1480);
            if (outsideCTLines) continue;
        }
        const tier = (tr.hits >= 3 || tr.weaponCategory === "sniper") ? 2 : 1;
        if (tier > topTier) {
            topTier = tier;
            topThreat = { x: tr.x, y: tr.y, tier, isConfirmed: false, weaponCategory: tr.weaponCategory || "rifle" };
        }
    }

    if (!topThreat || (!topThreat.isConfirmed && roundElapsed < minEscalationTime)) {
        return;
    }
    const freeRiflers = scheduler.getUnclaimed().filter(b =>
        !(b.team === "T" && b.hasC4 && !c4State.isPlanted) &&
        !(b.team === "T" && b.x < 760 && b.y > 460) &&
        !isTSideLaneDistraction(b, topThreat)
    );
    if (freeRiflers.length === 0) {
        return;
    }

    freeRiflers.sort((a, b) => Math.hypot(topThreat.x - a.x, topThreat.y - a.y) - Math.hypot(topThreat.x - b.x, topThreat.y - b.y));
    const closestDist = Math.hypot(topThreat.x - freeRiflers[0].x, topThreat.y - freeRiflers[0].y);
    const maxEscalationDist = (team === "CT" && topThreat.weaponCategory === "sniper")
        ? 1350
        : (topThreat.isConfirmed ? 780 : 480);
    if (closestDist > maxEscalationDist) return;

    if (topTier === 3) {
        const targetSiteRect = (team === "T" && freeRiflers[0].assignedSite === "B") ? MAP.siteB : MAP.siteA;
        const offSiteThreat = !isStrictlyInsideSite(topThreat.x, topThreat.y, targetSiteRect);
        const utilityBot = freeRiflers.find(b => b.hasSmoke || b.hasMolotov);

        if (team === "T" && !c4State.isPlanted && offSiteThreat && utilityBot && freeRiflers.length >= 2) {
            scheduler.setOrder(utilityBot, {
                role: "CONTAIN_UTILITY",
                targetPos: { x: utilityBot.x, y: utilityBot.y },
                focusPos: { x: topThreat.x, y: topThreat.y },
                suppressFire: true,
                expiresAt: world.gameTime + 2.5
            });
            scheduler.getUnclaimed().forEach(runner => {
                scheduler.setOrder(runner, {
                    role: "BREACH_ENTRY",
                    targetPos: { x: targetSiteRect.safeSpot.x, y: targetSiteRect.safeSpot.y },
                    focusPos: { x: topThreat.x, y: topThreat.y },
                    expiresAt: world.gameTime + 2.4
                });
            });
        } else if (team === "CT" || c4State.isPlanted || freeRiflers.length >= 3) {
            const suppressor = freeRiflers[0];
            scheduler.setOrder(suppressor, {
                role: "SUPPRESS_COVER",
                targetPos: { x: suppressor.x, y: suppressor.y },
                focusPos: { x: topThreat.x, y: topThreat.y },
                suppressFire: true,
                expiresAt: world.gameTime + 2.4
            });

            scheduler.getUnclaimed()
                .filter(b => !(b.team === "T" && b.hasC4 && !c4State.isPlanted))
                .slice(0, 2)
                .forEach((flanker, fIdx) => {
                    const pinchSide = fIdx === 0 ? 1 : -1;
                    const pinchPos = findMultiAngleSupportPosition(flanker, topThreat.x, topThreat.y, suppressor, pinchSide);
                    scheduler.setOrder(flanker, {
                        role: "FLANK_PINCH",
                        targetPos: pinchPos,
                        focusPos: { x: topThreat.x, y: topThreat.y },
                        expiresAt: world.gameTime + 2.6
                    });
                });
        }
    } else if (topTier === 2 && !(team === "T" && !c4State.isPlanted && (isTFastExecuteActive() || freeRiflers.length < 3))) {
        const suppressor = freeRiflers[0];
        scheduler.setOrder(suppressor, {
            role: "SUPPRESS_COVER",
            targetPos: { x: suppressor.x, y: suppressor.y },
            focusPos: { x: topThreat.x, y: topThreat.y },
            suppressFire: true,
            useReachAwareUtility: true,
            expiresAt: world.gameTime + 2.2
        });
    } else if (topTier === 1 && !(team === "T" && !c4State.isPlanted) && closestDist <= 420 && roundElapsed >= minEscalationTime) {
        const prober = freeRiflers[0];
        scheduler.setOrder(prober, {
            role: "PROBE_PREFIRE",
            targetPos: { x: prober.x, y: prober.y },
            focusPos: { x: topThreat.x, y: topThreat.y },
            expiresAt: world.gameTime + 1.8
        });
    }
}

function assignPredictedCutoffOrders(team, scheduler) {
    if (team === "T") return;
    const predictedZones = (world.tacticalIntel.predictedZones[team] || []).filter(p => {
        if (team === "CT" && !c4State.isPlanted) {
            return p.x >= 840 && !(p.x < 1200 && p.y > 1480);
        }
        return true;
    });
    if (predictedZones.length === 0 || scheduler.getUnclaimed().length === 0) return;

    const candidates = scheduler.getUnclaimed()
        .filter(b => b.archetype === "SUPPORT" || b.archetype === "ANCHOR" || team === "CT");
    if (candidates.length === 0) return;

    let bestBot = null;
    let bestPred = null;
    let bestDist = 750;

    for (let p = 0; p < predictedZones.length; p++) {
        const pred = predictedZones[p];
        for (let c = 0; c < candidates.length; c++) {
            const bot = candidates[c];
            const d = Math.hypot(pred.x - bot.x, pred.y - bot.y);
            if (d < bestDist) {
                bestDist = d;
                bestBot = bot;
                bestPred = pred;
            }
        }
    }

    if (bestBot && bestPred) {
        scheduler.setOrder(bestBot, {
            role: "PREDICTED_CUTOFF",
            targetPos: { x: bestPred.x, y: bestPred.y },
            focusPos: { x: bestPred.originX, y: bestPred.originY },
            expiresAt: world.gameTime + 2.0
        });
    }
}

function isPinchRouteDangerous(bot, destPos, ignoreHotzone) {
    if (!bot || !destPos) return true;
    const hotzones = world.tacticalIntel?.killerHotzones?.T || [];
    const deathZones = world.tacticalIntel?.deathZones?.T || [];
    const dist = Math.hypot(destPos.x - bot.x, destPos.y - bot.y);
    const steps = Math.max(2, Math.min(8, Math.ceil(dist / 95)));

    for (let s = 1; s <= steps; s++) {
        const t = s / steps;
        const px = bot.x + (destPos.x - bot.x) * t;
        const py = bot.y + (destPos.y - bot.y) * t;

        // 1. Another seriously dangerous killer hotzone along the flank path
        for (let h = 0; h < hotzones.length; h++) {
            const hz = hotzones[h];
            if (hz === ignoreHotzone || isSpotTemporarilyCleared(hz)) continue;
            if ((hz.kills || 0) < 2) continue;
            if (Math.hypot(hz.x - ignoreHotzone.x, hz.y - ignoreHotzone.y) < 160) continue;
            if (Math.hypot(hz.x - px, hz.y - py) < 280 && getMapLineOfSight(hz.x, hz.y, px, py)) {
                return true;
            }
        }

        // 2. Active enemy AWP sightline covering the flank crossing
        const awpLine = isPointInAWPSightline("T", px, py);
        if (awpLine && Math.hypot(awpLine.x - ignoreHotzone.x, awpLine.y - ignoreHotzone.y) > 160) {
            return true;
        }

        // 3. Active Molotov fire or recent T death zone on the flank path
        if (world.firePatches.some(f => f.life > 0.5 && Math.hypot(px - f.x, py - f.y) <= (f.radius + 28) && isPointInFire(px, py, f, 28))) {
            return true;
        }
        if (deathZones.some(dz => !dz.cleared && world.gameTime < dz.expiresAt &&
            Math.hypot(dz.x - ignoreHotzone.x, dz.y - ignoreHotzone.y) > 160 &&
            Math.hypot(dz.x - px, dz.y - py) < 130)) {
            return true;
        }
    }
    return false;
}

function getActiveTSuperDeadArea() {
    if (world.gameMode === "PRACTICE" || c4State.isPlanted || c4State.isDropped) return null;
    if (isTSquadOccupyingSite() || matchState.roundTimer <= 22.0) return null;

    const hotzones = world.tacticalIntel?.killerHotzones?.T || [];
    if (hotzones.length === 0) return null;

    const activeStrat = T_STRATEGIES[world.currentTStrategyKey];
    const routePts = activeStrat
        ? [...(activeStrat.carrierRoute || []), ...(activeStrat.supportRoute || [])]
        : [];
    const targetSiteRect = activeStrat?.targetSite === "B" ? MAP.siteB : MAP.siteA;

    let bestZone = null;
    let bestDangerScore = -Infinity;

    for (let i = 0; i < hotzones.length; i++) {
        const hz = hotzones[i];
        const kills = hz.kills || 0;
        if (kills < 3) continue; // Team-wide threshold: 3+ T deaths at this spot across the match
        if (isSpotTemporarilyCleared(hz) || isSectorRecentlyCleared("T", hz.x, hz.y, 130)) continue;

        const onAttackLane = routePts.some(pt => Math.hypot(pt.x - hz.x, pt.y - hz.y) <= 190) ||
            (targetSiteRect && isInsideExpandedSite(hz.x, hz.y, targetSiteRect));
        if (!onAttackLane) continue;

        const nearbyTs = world.livingT.filter(t => t && !t.isDead && Math.hypot(hz.x - t.x, hz.y - t.y) <= 820);
        if (nearbyTs.length === 0) continue;

        const closestDist = Math.min(...nearbyTs.map(t => Math.hypot(hz.x - t.x, hz.y - t.y)));
        const dangerScore = kills * 250 + (820 - closestDist) * 0.5;
        if (dangerScore > bestDangerScore) {
            bestDangerScore = dangerScore;
            bestZone = hz;
        }
    }

    return bestZone;
}

function assignTSuperDeadAreaOrders(aliveBots, scheduler) {
    const activeTCallType = world.tCallerState?.round === matchState.roundNumber
        ? world.tCallerState.activeCall?.type
        : null;
    if (["ATTACK", "PIVOT_RETREAT", "COVER_CARRIER_PLANT", "AWP_ATTACK", "AWP_PREVENT", "STALL_AND_COLLAPSE", "PINCH_NOW", "RETREAT_AND_PIVOT"].includes(activeTCallType)) {
        return false;
    }
    const deadArea = getActiveTSuperDeadArea();
    if (!deadArea) return;

    const roundElapsed = getRoundElapsed();
    const earliestReach = getEarliestEnemyArrivalTime("T", deadArea.x, deadArea.y);
    if ((roundElapsed + 1.5) < earliestReach) return;

    const dangerKills = deadArea.kills || 3;
    const isExtremeKillbox = dangerKills >= 5;

    const available = scheduler.getUnclaimed()
        .filter(b =>
            !b.hasC4 &&
            b.executePhase !== "PLANT_LOCK" &&
            !(b.x < 760 && b.y > 460) &&
            !isTSideLaneDistraction(b, deadArea) &&
            Math.hypot(deadArea.x - b.x, deadArea.y - b.y) <= 780
        )
        .sort((a, b) => Math.hypot(deadArea.x - a.x, deadArea.y - a.y) - Math.hypot(deadArea.x - b.x, deadArea.y - b.y));

    if (available.length === 0) return false;

    const deadAreaAlreadyControlled = world.firePatches.some(f => f.life > 1.0 && Math.hypot(f.x - deadArea.x, f.y - deadArea.y) < f.radius + 75) ||
        isUtilityTargetClaimed("T", deadArea.x, deadArea.y, "SMOKE", 200) ||
        isUtilityTargetClaimed("T", deadArea.x, deadArea.y, "MOLOTOV", 160) ||
        isUtilityTargetClaimed("T", deadArea.x, deadArea.y, "FLASH", 240);

    const canAttemptUtil = (b) => world.gameTime >= (b.deadAreaUtilCooldown || 0);
    const hasFlushUtil = (b) => canAttemptUtil(b) && Boolean(b.hasMolotov || b.hasHE || b.hasFlash || b.hasSmoke);
    const hasHardClearUtil = (b) => canAttemptUtil(b) && Boolean(b.hasMolotov || b.hasHE || b.hasFlash);
    const utilBot = deadAreaAlreadyControlled ? null : (available.find(hasHardClearUtil) || available.find(hasFlushUtil) || null);
    const pinchPool = available.filter(b => b !== utilBot && b.getEquippedKey() !== "AWP");

    // Evaluate whether safe multi-angle positions exist without crossing another seriously dangerous choke
    const pinchEval = evaluateAWPNestPinchability(deadArea.x, deadArea.y);
    const safePinchPlans = [];

    if (pinchEval.isOpenMultiAngle && pinchPool.length >= 1) {
        const refPos = utilBot ? { x: utilBot.x, y: utilBot.y } : { x: available[0].x, y: available[0].y };
        const baseAng = Math.atan2(refPos.y - deadArea.y, refPos.x - deadArea.x);
        const sideOrder = [1, -1];

        for (let pIdx = 0; pIdx < Math.min(2, pinchPool.length); pIdx++) {
            const bot = pinchPool[pIdx];
            const forcedSide = sideOrder[pIdx % sideOrder.length];
            const crossPlan = findCrossfireSupportAngle(bot, { x: deadArea.x, y: deadArea.y }, refPos);
            const targetPos = crossPlan
                ? { x: crossPlan.x, y: crossPlan.y }
                : findMultiAngleSupportPosition(bot, deadArea.x, deadArea.y, utilBot || available[0], forcedSide);

            if (!targetPos) continue;
            const angFromDead = Math.atan2(targetPos.y - deadArea.y, targetPos.x - deadArea.x);
            const spreadEnough = pIdx === 0 || Math.abs(normalizeAngle(angFromDead - baseAng)) >= (42 * Math.PI / 180);
            if (!spreadEnough) continue;

            // Find safe staging cover just behind the pinch angle so the bot doesn't dry-peek before utility pops
            const stagePos = findTacticalCover(bot, deadArea.x, deadArea.y);
            if (isPinchRouteDangerous(bot, targetPos, deadArea) || isPinchRouteDangerous(bot, stagePos, deadArea)) {
                continue;
            }

            safePinchPlans.push({
                bot,
                stagePos: Math.hypot(stagePos.x - targetPos.x, stagePos.y - targetPos.y) <= 220 ? stagePos : targetPos,
                targetPos
            });
        }
    }

    // BRANCH 1: Safe multi-angle + utility flush synchronized clear
    if (utilBot && safePinchPlans.length >= 1) {
        onEvoSpotCounterplayStart(utilBot, deadArea.x, deadArea.y, 'UTIL_FLUSH', { x: utilBot.x, y: utilBot.y });
        safePinchPlans.forEach(p => {
            onEvoSpotCounterplayStart(p.bot, deadArea.x, deadArea.y, 'PREAIM_OFFANGLE', p.targetPos);
        });
        const syncReadyAt = world.gameTime + 1.45;
        scheduler.setOrder(utilBot, {
            role: "DEAD_AREA_UTILITY",
            targetPos: { x: utilBot.x, y: utilBot.y },
            focusPos: { x: deadArea.x, y: deadArea.y },
            dangerKills,
            preferScreenSmoke: false,
            expiresAt: world.gameTime + 2.4
        });

        safePinchPlans.forEach(plan => {
            scheduler.setOrder(plan.bot, {
                role: "DEAD_AREA_PINCH",
                stagePos: plan.stagePos,
                targetPos: plan.targetPos,
                focusPos: { x: deadArea.x, y: deadArea.y },
                utilityPartnerId: utilBot.id,
                syncReadyAt,
                dangerKills,
                expiresAt: world.gameTime + 3.4
            });
        });
        return;
    }

    // BRANCH 2: Multi-angle is unsafe/blocked -> control with safe area-effect utility (Smoke/Molotov/Flash) and continue attack
    if (utilBot) {
        onEvoSpotCounterplayStart(utilBot, deadArea.x, deadArea.y, 'UTIL_FLUSH', { x: utilBot.x, y: utilBot.y });
        scheduler.setOrder(utilBot, {
            role: "DEAD_AREA_UTILITY",
            targetPos: { x: utilBot.x, y: utilBot.y },
            focusPos: { x: deadArea.x, y: deadArea.y },
            dangerKills,
            preferScreenSmoke: true,
            expiresAt: world.gameTime + 2.2
        });
        return;
    }

    // BRANCH 3: Only pivot away if no learned high-confidence gunplay counter exists for this spot
 const learnedCounter = available[0] ? getEvoSpotCounterplay(available[0], deadArea.x, deadArea.y) : null;
 const hasReliableCounter = Boolean(learnedCounter && learnedCounter.isLearned && learnedCounter.fitness >= 0.56);
 const canPivotAway = !hasReliableCounter &&
     matchState.roundTimer > 28.0 &&
     (world.gameTime - world.lastTRotationTime) >= T_ROTATION_COOLDOWN &&
     (isExtremeKillbox || available.length <= 2);

    if (canPivotAway) {
        const curStrat = T_STRATEGIES[world.currentTStrategyKey];
        const curSite = curStrat ? curStrat.targetSite : "A";
        const oppSite = curSite === "A" ? "B" : "A";
        const ctAtCur = countDistinctCTPresence(curSite);
        const ctAtOpp = countDistinctCTPresence(oppSite);
        const ctAtMidNow = countDistinctCTPresence("MID");
        const tsNearCur = world.livingT.filter(t => t && !t.isDead && isPointInTacticalSector(t.x, t.y, curSite)).length;
        if (ctAtOpp < ctAtCur && !isTargetSiteCleanOrAdvantaged(curSite, ctAtCur, ctAtOpp, ctAtMidNow, tsNearCur)) {
            const allowDoomMid = isDoomMidExplorationEnabled();
            const rawPool = allowDoomMid
                ? Object.keys(T_STRATEGIES).filter(k => T_STRATEGIES[k]?.targetSite === oppSite)
                : (oppSite === "B"
                    ? ["MAZE_TOP_LANE_RUSH", "MAZE_MID_LANE_RUSH", "MAZE_BOTTOM_LANE_RUSH", "MAZE_TOP_BOTTOM_PINCER", "MAZE_MID_BOTTOM_PINCER"]
                    : ["GARDEN_A_SHORT", "DIRECT_A_LONG", "SPLIT_A_LONG_GAP_SHORT", "A_SHORT_GAP_WRAP_LONG"]);
            const pivotPool = rawPool.filter(k =>
                T_STRATEGIES[k] &&
                k !== world.currentTStrategyKey &&
                (allowDoomMid || !isCTHalfOrMidDoorsStrategy(k))
            );

            if (pivotPool.length > 0) {
                const chosenKey = pivotPool[Math.floor(rnd() * pivotPool.length)];
                executeTRotation(chosenKey, `DEAD AREA (${dangerKills} KILLS) — PIVOTING`);
                aliveBots.forEach(b => { b.tacticalOrder = null; });
                return true;
            }
        }
    }
    return false;
}

const CT_ALLOCATION_SPLITS = {
    BALANCED:       ['A', 'A', 'MID', 'B', 'B'],
    STACK_A:        ['A', 'A', 'A', 'MID', 'B'],
    STACK_B:        ['B', 'B', 'B', 'MID', 'A'],
    MID_CRUNCH:     ['A', 'A', 'MID', 'MID', 'B'],
    HEAVY_A_NO_MID: ['A', 'A', 'A', 'B', 'B'],
    HEAVY_B_NO_MID: ['B', 'B', 'B', 'A', 'A']
};

function applyDoomCTOpeningAllocation() {
    if (world.gameMode === "PRACTICE" || matchState.roundPhase !== "COMBAT" || c4State.isPlanted) return;
    if (world._doomCTOpeningRound === matchState.roundNumber) return;

    const roundElapsed = 115 - (matchState.roundTimer || 0);
    if (roundElapsed > 1.5) return;
    world._doomCTOpeningRound = matchState.roundNumber;

    const ctCall = getActiveCTCall();
    if (!ctCall) {
        world.ctActiveTeamCall = null;
        return;
    }

    const formation = CT_ALLOCATION_SPLITS[ctCall.formation] ? ctCall.formation : 'BALANCED';
    world.ctActiveTeamCall = {
        round: matchState.roundNumber,
        formation,
        coverTiming: ctCall.coverTiming || 'CONTACT_COLLAPSE',
        coverStyle: ctCall.coverStyle || 'CHOKE_UTIL_PINCH',
        rotateDiscipline: ctCall.rotateDiscipline || 'STANDARD',
        posture: ctCall.posture || 'PASSIVE_HOLD',
        retakeTempo: ctCall.retakeTempo || 'SYNC_PINCER'
    };

    const ctStratList = Object.values(CT_STRATEGIES || {});
    const stratA = CT_STRATEGIES.PATROL_A || ctStratList.find(s => s?.site === 'A');
    const stratB = CT_STRATEGIES.PATROL_B || ctStratList.find(s => s?.site === 'B');
    const stratMid = ctStratList.find(s => s?.site === 'MID') || stratA;
    if (!stratA || !stratB) return;

    // Sort CT bots so AWPers claim Mid/A lanes first and anchors fill site holds
    const ctBots = (world.bots || [])
        .filter(b => b && !b.isDead && b.team === 'CT')
        .sort((a, b) => {
            const aScore = (a.getEquippedKey?.() === 'AWP' ? -20 : 0) + (a.archetype === 'SUPPORT' ? -5 : 0);
            const bScore = (b.getEquippedKey?.() === 'AWP' ? -20 : 0) + (b.archetype === 'SUPPORT' ? -5 : 0);
            return aScore - bScore || (a.id || 0) - (b.id || 0);
        });

    const slots = CT_ALLOCATION_SPLITS[formation].slice();
    // Put MID first in slot order if an AWPer is sorted first so the AWPer naturally takes Mid or A
    if (ctBots[0]?.getEquippedKey?.() === 'AWP') {
        const midIdx = slots.indexOf('MID');
        if (midIdx > 0) {
            slots.splice(midIdx, 1);
            slots.unshift('MID');
        }
    }

    for (let i = 0; i < ctBots.length; i++) {
        const bot = ctBots[i];
        const siteCode = slots[i % slots.length];
        const targetStrat = siteCode === 'B' ? stratB : (siteCode === 'MID' ? stratMid : stratA);
        if (!targetStrat) continue;

        bot.assignedCTStrat = targetStrat;
        bot.role = targetStrat.name;
        bot.planIndex = 0;
        bot.hasReachedAssignedSite = false;
        bot.assignedDefenseSpot = null;
        bot.areaControlState = null;
        bot.dynamicDefensePos = null;
        bot.isHoldingCrossfire = false;
        bot.currentPath = [];
        if (siteCode !== 'MID') {
            bot.assignedMidSpot = null;
        }
    }
}

/* ==========================================================================
   CT CALLER (IGL) SYSTEM — INFO COLLECTORS, DIRECTIVES & SEAMLESS SUCCESSION
   ========================================================================== */
const CT_CHEAT_ANCHORS = {
    A:   { holdPos: { x: 2225, y: 695  }, watchPos: { x: 1860, y: 542  } }, // Bottom CT Ramp (quick snap to A or Mid/B)
    B:   { holdPos: { x: 2310, y: 1320 }, watchPos: { x: 2050, y: 1435 } }, // Outside B Doors (quick snap to B or CT Ramp)
    MID: { holdPos: { x: 1733, y: 1345 }, watchPos: { x: 1490, y: 1145 } }  // Mid Connector lip
};

function getCTSectorForPoint(x, y) {
    if (x > 1420 && y < 740) return "A";
    if (x > 1520 && y > 1280) return "B";
    return "MID";
}

function electNextCTCaller(ctBots) {
    if (!ctBots || ctBots.length === 0) return null;
    const roleRank = { SUPPORT: 0, ANCHOR: 1, ENTRY: 2, AWPER: 3 };
    return ctBots
        .slice()
        .sort((a, b) => {
            const aPinned = (a.lastHitBy && (world.gameTime - (a.lastHitTime || -99)) < 2.0) ? 1 : 0;
            const bPinned = (b.lastHitBy && (world.gameTime - (b.lastHitTime || -99)) < 2.0) ? 1 : 0;
            if (aPinned !== bPinned) return aPinned - bPinned;
            const rA = roleRank[a.archetype] ?? 2;
            const rB = roleRank[b.archetype] ?? 2;
            if (rA !== rB) return rA - rB;
            return ((b.health || 100) - (a.health || 100)) || ((a.id || 0) - (b.id || 0));
        })[0];
}

function gatherCTCollectorReports() {
    const sectors = {
        A:   { ids: new Set(), pts: [], c4Confirmed: false, isRushOrStall: false, activeFight: false, latestTime: -99 },
        B:   { ids: new Set(), pts: [], c4Confirmed: false, isRushOrStall: false, activeFight: false, latestTime: -99 },
        MID: { ids: new Set(), pts: [], c4Confirmed: false, isRushOrStall: false, activeFight: false, latestTime: -99 }
    };

    const addReport = (x, y, opts = {}) => {
        if (!Number.isFinite(x) || !Number.isFinite(y)) return;
        const secKey = opts.sector || getCTSectorForPoint(x, y);
        const sec = sectors[secKey];
        if (!sec) return;
        const token = opts.enemyId !== undefined && opts.enemyId !== null
            ? `E_${opts.enemyId}`
            : `P_${Math.round(x / 130)}_${Math.round(y / 130)}`;
        sec.ids.add(token);
        sec.pts.push({ x, y });
        if (opts.hasC4) sec.c4Confirmed = true;
        if (opts.isRushOrStall) sec.isRushOrStall = true;
        if (opts.activeFight) sec.activeFight = true;
        if ((opts.time ?? world.gameTime) > sec.latestTime) sec.latestTime = opts.time ?? world.gameTime;
    };

    // 1. Live visual sightings collected by all CTs (bots + human player)
    for (const id in (world.sharedEnemyIntelCT || {})) {
        const intel = world.sharedEnemyIntelCT[id];
        if (!intel || !intel.enemy || intel.enemy.isDead || intel.isSpotCleared) continue;
        if ((world.gameTime - intel.time) > 4.5) continue;
        const ix = intel.x !== undefined ? intel.x : intel.enemy.x;
        const iy = intel.y !== undefined ? intel.y : intel.enemy.y;
        addReport(ix, iy, {
            enemyId: intel.enemy.id,
            hasC4: Boolean(intel.hasC4 || intel.enemy.hasC4),
            time: intel.time
        });
    }

    // 2. Squad distress, rush, stall, and audio alerts from teammates
    for (let i = 0; i < (world.squadHelpSignals || []).length; i++) {
        const sig = world.squadHelpSignals[i];
        if (!sig || sig.team !== "CT" || (world.gameTime - sig.time) > 4.0) continue;
        if (sig.targetEnemy && sig.targetEnemy.isDead) continue;
        const pos = sig.approxPos || sig.enemyPos;
        if (!pos) continue;
        const enemyRef = sig.targetEnemy || sig.attacker;
        addReport(pos.x, pos.y, {
            sector: sig.engagementSite,
            enemyId: enemyRef?.id ?? null,
            hasC4: Boolean(enemyRef?.hasC4),
            isRushOrStall: Boolean(sig.isStallCall || sig.isRushCall || (sig.enemyCount || 1) >= 2),
            activeFight: Boolean(!sig.isAudioCall || sig.isFatalCall),
            time: sig.time
        });
    }

    // 3. Fresh footsteps / gunfire heard by any living CT (ignoring harmless Mid Courtyard spam)
    const livingCTs = world.livingCT || [];
    for (let i = 0; i < livingCTs.length; i++) {
        const mate = livingCTs[i];
        if (!mate || mate.isDead) continue;
        if (mate.lastHitBy && !mate.lastHitBy.isDead && (world.gameTime - (mate.lastHitTime || -99)) < 1.8) {
            const src = mate.lastDamageSourcePos || mate.lastHitBy;
            addReport(src.x, src.y, {
                enemyId: mate.lastHitBy.id,
                hasC4: Boolean(mate.lastHitBy.hasC4),
                activeFight: true,
                time: mate.lastHitTime
            });
        }
        const s = mate.lastHeardSound;
        if (!s || (world.gameTime - s.time) > 3.0) continue;
        if (s.shooter && (s.shooter.isDead || s.shooter.team === "CT")) continue;
        if (isHarmlessCourtyardMidSpam(mate, s.x, s.y, s.type)) continue;
        addReport(s.x, s.y, {
            enemyId: s.shooter?.id ?? null,
            hasC4: Boolean(s.shooter?.hasC4),
            time: s.time
        });
    }

    // Finalize centroids and enemy counts
    for (const key of ["A", "B", "MID"]) {
        const sec = sectors[key];
        sec.count = sec.ids.size;
        if (sec.pts.length > 0) {
            let sx = 0, sy = 0;
            for (let i = 0; i < sec.pts.length; i++) {
                sx += sec.pts[i].x;
                sy += sec.pts[i].y;
            }
            sec.focusPos = { x: sx / sec.pts.length, y: sy / sec.pts.length };
        } else {
            sec.focusPos = null;
        }
    }
    return sectors;
}

/* ==========================================================================
   UNIFIED BINARY ANTI-AWP CALLER ENGINE (AWP_ATTACK vs. AWP_PREVENT)
   ========================================================================== */
const AWP_COVERAGE_CLUSTERS = [
    {
        id: "B_MAZE_SITE",
        sector: "B",
        match: (x, y) => x >= 1640 && y >= 1320,
        lanes: ["MAZE_TOP", "MAZE_MID", "MAZE_BOT", "B_DOORS", "CONNECTOR", "SITE_B"],
        doorGroups: ["MAZE_TOP", "MAZE_MID", "MAZE_BOT", "B_DOORS", "B_TUNNEL_MID_WRAP", "B_TUNNEL_BOT_WRAP"],
        denialPoints: [{ x: 2050, y: 1712 }, { x: 2040, y: 1561 }, { x: 2050, y: 1877 }, { x: 2310, y: 1435 }]
    },
    {
        id: "T_OUTER_TUNNEL",
        sector: "B",
        match: (x, y) => x < 1640 && y >= 1380,
        lanes: ["MAZE_TOP", "MAZE_MID", "MAZE_BOT", "SPINE"],
        doorGroups: ["MAZE_TOP", "MAZE_MID", "MAZE_BOT", "B_TUNNEL_MID_WRAP", "B_TUNNEL_BOT_WRAP"],
        denialPoints: [{ x: 1635, y: 1695 }, { x: 2050, y: 1712 }, { x: 2040, y: 1561 }]
    },
    {
        id: "A_SITE_HUB",
        sector: "A",
        match: (x, y) => x >= 1800 && y <= 540,
        lanes: ["A_LONG", "A_SHORT", "A_GAP", "SITE_A"],
        doorGroups: ["A_LONG", "A_SHORT", "A_CT_RAMP", "A_MID_SHORT_WRAP"],
        denialPoints: [{ x: 1860, y: 180 }, { x: 2038, y: 465 }, { x: 2225, y: 420 }]
    },
    {
        id: "A_LONG_CORRIDOR",
        sector: "A",
        match: (x, y) => x >= 840 && x < 1800 && y <= 415,
        lanes: ["A_LONG", "A_GAP"],
        doorGroups: ["A_LONG"],
        denialPoints: [{ x: 1410, y: 180 }, { x: 1280, y: 220 }, { x: 1860, y: 180 }]
    },
    {
        id: "A_SHORT_CATWALK",
        sector: "A",
        match: (x, y) => x >= 1220 && y > 415 && y <= 760,
        lanes: ["A_SHORT", "A_GAP", "SITE_A"],
        doorGroups: ["A_SHORT", "A_MID_SHORT_WRAP"],
        denialPoints: [{ x: 1715, y: 542 }, { x: 2038, y: 465 }]
    },
    {
        id: "MID_DOORS_LANE",
        sector: "MID",
        match: (x, y) => x >= 820 && x <= 1850 && y > 760 && y < 1380,
        lanes: ["MID", "CONNECTOR", "A_SHORT"],
        doorGroups: ["MID_DOORS", "A_MID_SHORT_WRAP"],
        denialPoints: [{ x: 1290, y: 1080 }, { x: 1490, y: 1080 }]
    }
];

function resolveAWPCoverageCluster(x, y) {
    for (let i = 0; i < AWP_COVERAGE_CLUSTERS.length; i++) {
        if (AWP_COVERAGE_CLUSTERS[i].match(x, y)) return AWP_COVERAGE_CLUSTERS[i];
    }
    return AWP_COVERAGE_CLUSTERS[AWP_COVERAGE_CLUSTERS.length - 1];
}

export function isPointInPreventedAWPCluster(team, x, y, watchX = null, watchY = null) {
    const lock = world.awpClusterLocks?.[team];
    if (!lock || lock.round !== matchState.roundNumber || world.gameTime >= lock.expiresAt) return false;
    if (lock.mode !== "AWP_PREVENT") return false;

    const laneTag = getLaneTagForPoint(x, y);
    if (Array.isArray(lock.lanes) && lock.lanes.includes(laneTag)) return true;

    if (lock.awpPos && getMapLineOfSight(x, y, lock.awpPos.x, lock.awpPos.y)) {
        return true;
    }
    if (watchX !== null && watchY !== null) {
        const watchLane = getLaneTagForPoint(watchX, watchY);
        if (Array.isArray(lock.lanes) && lock.lanes.includes(watchLane)) return true;
    }
    return false;
}

function findActiveEnemyAWPForCaller(team, teamBots) {
    const refBot = teamBots[0];
    if (!refBot) return null;

    // 1. Live spotted living enemy carrying an AWP (within 10s)
    const intelMap = team === "CT" ? world.sharedEnemyIntelCT : world.sharedEnemyIntelT;
    let bestAWP = null;
    let bestScore = -Infinity;

    for (const id in (intelMap || {})) {
        const intel = intelMap[id];
        if (!intel || !intel.enemy || intel.enemy.isDead || intel.isSpotCleared) continue;
        const age = world.gameTime - intel.time;
        if (age > 10.0) continue;
        const carriesAWP = intel.enemy.primaryKey === "AWP" || intel.enemy.getEquippedKey?.() === "AWP";
        if (!carriesAWP) continue;
        const ix = intel.x !== undefined ? intel.x : intel.enemy.x;
        const iy = intel.y !== undefined ? intel.y : intel.enemy.y;
        if (isSectorRecentlyCleared(team, ix, iy, 140)) continue;
        const sc = 220 - age * 15;
        if (sc > bestScore) {
            bestScore = sc;
            bestAWP = {
                x: ix,
                y: iy,
                awper: intel.enemy,
                boltWindowOpen: (intel.enemy.awpBoltTimer || 0) > 0.25 || Boolean(intel.enemy.isReloading),
                time: intel.time
            };
        }
    }

    // 2. Deduced AWP nest / sniper bullet trace / killfeed AWP
    if (!bestAWP) {
        const deduced = getDeducedAWPTarget(team, refBot.x, refBot.y, 2400);
        if (deduced && !isSectorRecentlyCleared(team, deduced.x, deduced.y, 140)) {
            const seenEmpty = (team === "CT" ? world.livingCT : world.livingT).some(m =>
                m && !m.isDead &&
                isPointVisibleToBot(m, deduced.x, deduced.y) &&
                !(team === "CT" ? world.livingT : world.livingCT).some(e => !e.isDead && Math.hypot(e.x - deduced.x, e.y - deduced.y) < 165)
            );
            if (seenEmpty) {
                recordClearedSector(team, deduced.x, deduced.y, 8.0);
            } else {
                const awpEnt = deduced.awper || null;
                const freshTraceBolt = (world.tacticalIntel?.ballisticTraces?.[team] || []).some(tr =>
                    tr && tr.weaponCategory === "sniper" &&
                    Math.hypot(tr.x - deduced.x, tr.y - deduced.y) < 180 &&
                    (world.gameTime - (tr.time || 0)) < 1.1
                );
                bestAWP = {
                    x: deduced.x,
                    y: deduced.y,
                    awper: awpEnt,
                    boltWindowOpen: Boolean(freshTraceBolt || (awpEnt && !awpEnt.isDead && ((awpEnt.awpBoltTimer || 0) > 0.25 || awpEnt.isReloading))),
                    time: deduced.time || world.gameTime
                };
            }
        }
    }

    return bestAWP;
}

// Binary Caller Anti-AWP Decision: strictly AWP_ATTACK (multi-angle + utility sync) OR AWP_PREVENT (avoid cluster + deny + wait/pivot)
function evaluateTeamAWPCall(team, teamBots) {
    if (!world.awpClusterLocks) world.awpClusterLocks = {};
    const prevLock = world.awpClusterLocks[team];

    if (!teamBots || teamBots.length === 0) {
        delete world.awpClusterLocks[team];
        return null;
    }

    const awpInfo = findActiveEnemyAWPForCaller(team, teamBots);
    if (!awpInfo) {
        if (prevLock && prevLock.round === matchState.roundNumber && world.gameTime >= prevLock.expiresAt) {
            delete world.awpClusterLocks[team];
        }
        return null;
    }

    const cluster = resolveAWPCoverageCluster(awpInfo.x, awpInfo.y);
    const pinchEval = evaluateAWPNestPinchability(awpInfo.x, awpInfo.y);
    const attackRange = team === "CT" ? 1320 : 880;
    const defuser = c4State.designatedDefuser;
    const defuseTime = (defuser && defuser.hasDefuseKit) ? 5.0 : 10.0;

    // Eligible riflers/SMGs for a coordinated multi-angle attack
    const attackPool = teamBots
        .filter(b => {
            if (!b || b.isDead || b.executePhase === "PLANT_LOCK") return false;
            if (b.getEquippedKey?.() === "AWP") return false;
            if (team === "T" && b.hasC4 && !c4State.isPlanted) return false;
            if (team === "CT" && c4State.isPlanted && b === defuser && c4State.timer <= (defuseTime + 7.5)) return false;
            return Math.hypot(awpInfo.x - b.x, awpInfo.y - b.y) <= attackRange;
        })
        .sort((a, b) => Math.hypot(awpInfo.x - a.x, awpInfo.y - a.y) - Math.hypot(awpInfo.x - b.x, awpInfo.y - b.y));

    const hasTeamUtil = attackPool.some(b => b.hasFlash || b.hasMolotov || b.hasSmoke || b.hasHE);
    const isDefenderClock = (team === "CT" && !c4State.isPlanted) || (team === "T" && c4State.isPlanted);
    const isUrgentObjectiveClock = (team === "T" && !c4State.isPlanted && matchState.roundTimer <= 24.0) ||
        (team === "CT" && c4State.isPlanted && c4State.timer <= (defuseTime + 7.5));

    // Decide binary mode (with 2.6s hysteresis lock so Caller never oscillates between ATTACK and PREVENT)
    let mode = "AWP_PREVENT";
    const keepPrevMode = prevLock &&
        prevLock.round === matchState.roundNumber &&
        prevLock.clusterId === cluster.id &&
        world.gameTime < (prevLock.modeLockUntil || 0) &&
        !isUrgentObjectiveClock;

    if (keepPrevMode) {
        mode = prevLock.mode;
    } else if (isUrgentObjectiveClock && attackPool.length >= 1) {
        mode = "AWP_ATTACK";
    } else if (team === "CT" && c4State.isPlanted) {
        // Post-plant CT: attack if 2+ CTs can pinch with clock to defuse; otherwise prevent/isolate with smoke
        const canHuntPostPlant = c4State.timer > (defuseTime + 4.8) &&
            attackPool.length >= 2 &&
            Math.hypot(awpInfo.x - c4State.plantX, awpInfo.y - c4State.plantY) <= 1550;
        mode = canHuntPostPlant ? "AWP_ATTACK" : "AWP_PREVENT";
    } else if (team === "T" && c4State.isPlanted) {
        // Post-plant T owns the bomb clock -> default to PREVENT (hide outside cluster, kill other CTs, wait for AWPer to choke)
        const awpInsideBombSite = Math.hypot(awpInfo.x - c4State.plantX, awpInfo.y - c4State.plantY) <= 380;
        mode = (awpInsideBombSite && attackPool.length >= 2 && (hasTeamUtil || pinchEval.isOpenMultiAngle))
            ? "AWP_ATTACK"
            : "AWP_PREVENT";
    } else if (team === "CT" && !c4State.isPlanted) {
        // Pre-plant CT owns the round clock -> PREVENT by default; only ATTACK if 3+ CTs alive, AWPer pushed into CT territory, and 2+ can pinch with util
        const awpPushedIntoCT = awpInfo.x >= 860;
        const canPinchWithoutLeavingSitesEmpty = teamBots.length >= 3 && attackPool.length >= 2 && (hasTeamUtil || pinchEval.isOpenMultiAngle);
        mode = (awpPushedIntoCT && canPinchWithoutLeavingSitesEmpty) ? "AWP_ATTACK" : "AWP_PREVENT";
    } else {
        // Pre-plant T: ATTACK if 2+ Ts in range on a multi-angle or with utility; PREVENT (smoke + pivot away from cluster) otherwise
        const canBreakNow = attackPool.length >= 2 && (pinchEval.isOpenMultiAngle || hasTeamUtil);
        mode = canBreakNow ? "AWP_ATTACK" : "AWP_PREVENT";
    }

    // Track 2-beat ATTACK sync (UTIL_STAGE -> SWING_NOW)
    let attackPhase = "UTIL_STAGE";
    let attackStartedAt = (prevLock && prevLock.mode === "AWP_ATTACK" && prevLock.clusterId === cluster.id)
        ? (prevLock.attackStartedAt || world.gameTime)
        : world.gameTime;
    if (mode === "AWP_ATTACK") {
        const flashPopping = (world.teamUtilityReservations || []).some(r =>
            r && r.team === team && r.type === "FLASH" &&
            Math.hypot(r.x - awpInfo.x, r.y - awpInfo.y) <= 440 &&
            world.gameTime >= ((r.detonateAt || r.expiresAt) - 0.12) &&
            world.gameTime <= ((r.detonateAt || r.expiresAt) + 1.65)
        );
        const utilElapsed = world.gameTime - attackStartedAt;
        if (!hasTeamUtil || flashPopping || awpInfo.boltWindowOpen || utilElapsed >= 1.05 || isUrgentObjectiveClock) {
            attackPhase = "SWING_NOW";
        }
    }

    const lockEntry = {
        round: matchState.roundNumber,
        mode,
        attackPhase,
        attackStartedAt,
        clusterId: cluster.id,
        sector: cluster.sector,
        lanes: cluster.lanes,
        doorGroups: cluster.doorGroups,
        denialPoints: cluster.denialPoints,
        awpPos: { x: awpInfo.x, y: awpInfo.y },
        boltWindowOpen: awpInfo.boltWindowOpen,
        modeLockUntil: keepPrevMode ? prevLock.modeLockUntil : (world.gameTime + 2.6),
        expiresAt: world.gameTime + 11.0
    };
    world.awpClusterLocks[team] = lockEntry;

    // Build per-bot Caller directives for the chosen binary solution
    const directives = {};
    const awpPos = { x: awpInfo.x, y: awpInfo.y };

    if (mode === "AWP_ATTACK") {
        const maxAttackers = (team === "CT" && !c4State.isPlanted)
            ? Math.min(2, Math.max(1, teamBots.length - 1)) // Always leave >= 1 CT anchoring sites pre-plant
            : Math.min(3, attackPool.length);
        const squad = attackPool.slice(0, maxAttackers);
        const utilBot = squad.find(b => b.hasFlash || b.hasMolotov || b.hasSmoke || b.hasHE) || null;
        const leadRef = utilBot || squad[0] || teamBots[0];

        let pinchSlot = 0;
        for (let i = 0; i < squad.length; i++) {
            const b = squad[i];
            if (utilBot && b === utilBot && attackPhase === "UTIL_STAGE") {
                directives[b.id] = {
                    role: "AWP_ATTACK_UTIL",
                    awpPos,
                    focusPos: awpPos,
                    markedPos: awpPos,
                    clusterId: cluster.id,
                    targetSite: cluster.sector,
                    attackPhase,
                    boltWindowOpen: awpInfo.boltWindowOpen,
                    leadId: leadRef?.id ?? null,
                    pinchSide: (i % 2 === 0) ? 1 : -1
                };
            } else {
                const side = (pinchSlot % 2 === 0) ? 1 : -1;
                pinchSlot++;
                directives[b.id] = {
                    role: "AWP_ATTACK_PINCH",
                    awpPos,
                    focusPos: awpPos,
                    markedPos: awpPos,
                    clusterId: cluster.id,
                    targetSite: cluster.sector,
                    attackPhase,
                    boltWindowOpen: awpInfo.boltWindowOpen,
                    leadId: leadRef?.id ?? null,
                    pinchSide: side
                };
            }
        }

        // Friendly AWPer holds the long trade line while riflers pinch
        const friendlyAWPers = teamBots.filter(b => !directives[b.id] && b.getEquippedKey?.() === "AWP");
        for (let i = 0; i < friendlyAWPers.length; i++) {
            directives[friendlyAWPers[i].id] = {
                role: "AWP_ATTACK_TRADE_AWP",
                awpPos,
                focusPos: awpPos,
                markedPos: awpPos,
                clusterId: cluster.id,
                targetSite: cluster.sector,
                attackPhase
            };
        }
    } else {
        // AWP_PREVENT: 1 bot drops denying Smoke/Molotov onto the cluster; friendly AWPer watches for choke push; others avoid entire cluster & pivot/hold
        const utilBot = teamBots
            .filter(b => b.getEquippedKey?.() !== "AWP" && (b.hasSmoke || b.hasMolotov) &&
                Math.hypot(awpPos.x - b.x, awpPos.y - b.y) <= 1850)
            .sort((a, b) => Math.hypot(awpPos.x - a.x, awpPos.y - a.y) - Math.hypot(awpPos.x - b.x, awpPos.y - b.y))[0] || null;

        const clusterAlreadyDenied = cluster.denialPoints.some(pt =>
            isInsideSmoke(pt.x, pt.y, 28) ||
            world.firePatches.some(f => f.life > 1.2 && Math.hypot(f.x - pt.x, f.y - pt.y) < f.radius + 60)
        );

        for (let i = 0; i < teamBots.length; i++) {
            const b = teamBots[i];
            if (team === "CT" && c4State.isPlanted && b === defuser) continue;

            if (utilBot && b === utilBot && !clusterAlreadyDenied && world.gameTime >= (b._awpPreventUtilCooldown || 0)) {
                directives[b.id] = {
                    role: "AWP_PREVENT_UTIL",
                    awpPos,
                    focusPos: awpPos,
                    markedPos: awpPos,
                    clusterId: cluster.id,
                    denialPoints: cluster.denialPoints,
                    targetSite: cluster.sector,
                    boltWindowOpen: awpInfo.boltWindowOpen
                };
            } else if (b.getEquippedKey?.() === "AWP") {
                directives[b.id] = {
                    role: "AWP_PREVENT_OVERWATCH",
                    awpPos,
                    focusPos: awpPos,
                    markedPos: awpPos,
                    clusterId: cluster.id,
                    denialPoints: cluster.denialPoints,
                    targetSite: cluster.sector,
                    boltWindowOpen: awpInfo.boltWindowOpen
                };
            } else if (isDefenderClock) {
                // Defenders stay outside the prevented cluster, deal with other enemies, and wait for the AWPer to choke
                const botInCluster = isPointInPreventedAWPCluster(team, b.x, b.y);
                if (botInCluster) {
                    directives[b.id] = {
                        role: "AWP_PREVENT_HOLD",
                        awpPos,
                        focusPos: awpPos,
                        markedPos: awpPos,
                        clusterId: cluster.id,
                        targetSite: b.assignedCTStrat?.site || cluster.sector,
                        boltWindowOpen: awpInfo.boltWindowOpen
                    };
                }
            }
        }
    }

    return {
        mode,
        attackPhase,
        cluster,
        awpPos,
        boltWindowOpen: awpInfo.boltWindowOpen,
        directives
    };
}

// Validates that a pre-plant CT watch angle points toward a lane where Terrorists can actually be (never East wall / unbreached rear doors)
export function isCTWatchAngleMeaningful(siteKey, fromX, fromY, watchX, watchY) {
    if (c4State.isPlanted || !Number.isFinite(watchX) || !Number.isFinite(watchY)) return true;

    const roundElapsed = getRoundElapsed();
    const livingCT = (world.livingCT || []).filter(c => c && !c.isDead);
    const allCT = [world.player, ...(world.bots || [])].filter(e => e && e.team === "CT");

    // Detect whether Mid / CT-side has been breached or left unguarded
    const ctHoldingMid = livingCT.some(c => c.x >= 1320 && c.x <= 2120 && c.y >= 680 && c.y <= 1420);
    const ctDiedInMid = allCT.some(c => c.isDead && c.x >= 1250 && c.x <= 2160 && c.y >= 680 && c.y <= 1460);
    const enemyInCTMidOrRear = Object.values(world.sharedEnemyIntelCT || {}).some(intel =>
        intel && intel.enemy && !intel.enemy.isDead && !intel.isSpotCleared &&
        (world.gameTime - intel.time) <= 7.0 &&
        intel.x >= 1380 && intel.y >= 680 && intel.y <= 1480
    ) || (world.squadHelpSignals || []).some(sig =>
        sig && sig.team === "CT" && (world.gameTime - sig.time) <= 6.0 &&
        sig.engagementSite === "MID"
    );
    const midSecure = (ctHoldingMid && !ctDiedInMid && !enemyInCTMidOrRear) ||
        (!ctDiedInMid && !enemyInCTMidOrRear && roundElapsed < 11.0);

    if (siteKey === "B") {
        const enemyInsideB = Object.values(world.sharedEnemyIntelCT || {}).some(intel =>
            intel && intel.enemy && !intel.enemy.isDead && !intel.isSpotCleared &&
            (world.gameTime - intel.time) <= 5.5 &&
            intel.x >= 2100 && intel.y >= 1450
        );
        if (enemyInsideB) return true;

        // Watching B Doors / North CT approach while Mid is secure and Ts can't be behind B Doors yet
        const watchingBDoors = watchX >= 2150 && watchY <= 1490;
        if (watchingBDoors && (midSecure || roundElapsed < 9.5)) return false;

        // Watching eastward into the solid back-east side of Site B instead of Maze/Doors
        const watchingEastWall = fromX >= 2100 && watchX > fromX + 55 && watchY >= 1460;
        if (watchingEastWall) return false;
    } else if (siteKey === "A") {
        const enemyInsideA = Object.values(world.sharedEnemyIntelCT || {}).some(intel =>
            intel && intel.enemy && !intel.enemy.isDead && !intel.isSpotCleared &&
            (world.gameTime - intel.time) <= 5.5 &&
            intel.x >= 1840 && intel.y <= 470
        );
        if (enemyInsideA) return true;

        // Watching CT Ramp / CT Spawn while Mid is secure and Ts cannot wrap CT Spawn
        const watchingCTRamp = watchX >= 2120 && watchY >= 400;
        if (watchingCTRamp && (midSecure || roundElapsed < 10.5)) return false;

        // Watching eastward into back-east Site A wall
        const watchingEastA = fromX >= 2040 && watchX > fromX + 55 && watchY <= 380;
        if (watchingEastA) return false;
    }

    return true;
}

const DROP_C4_CHOKE_ANCHORS = {
    A:   [{ x: 1410, y: 180, watchX: 910, yW: 200 }, { x: 1715, y: 542, watchX: 1350, yW: 545 }],
    B:   [{ x: 1915, y: 1561, watchX: 1580, yW: 1525 }, { x: 1880, y: 1712, watchX: 1580, yW: 1715 }],
    MID: [{ x: 1490, y: 1145, watchX: 1120, yW: 1080 }, { x: 1733, y: 1345, watchX: 1490, yW: 1145 }]
};

export function updateCTCallerSystem() {
    if (world.gameMode === "PRACTICE" || matchState.roundPhase !== "COMBAT") return;

    const ctBots = (world.livingCT || []).filter(c => c && c.isBot && !c.isDead);
    if (ctBots.length === 0) {
        world.ctCallerState = null;
        return;
    }

    if (!world.ctCallerState || world.ctCallerState.round !== matchState.roundNumber) {
        const initialCaller = electNextCTCaller(ctBots);
        const tempoRoll = rnd();
        const roundTempo = tempoRoll < 0.34
            ? "EARLY_PROBE"
            : (tempoRoll < 0.68 ? "BALANCED" : "DEEP_CROSSFIRE");
        world.ctCallerState = {
            round: matchState.roundNumber,
            callerId: initialCaller?.id ?? null,
            callerRef: initialCaller || null,
            roundTempo,
            activeCall: {
                type: "HOLD_DEFAULT",
                targetSite: null,
                focusPos: null,
                enemyCount: 0,
                c4Confirmed: false,
                startedAt: world.gameTime,
                lockUntil: 0
            },
            directives: {}
        };
    }

    const st = world.ctCallerState;

    // Seamless succession: pass leadership to the next living CT bot without wiping the active call
    const currentAlive = st.callerRef && !st.callerRef.isDead && st.callerRef.team === "CT";
    if (!currentAlive) {
        const nextCaller = electNextCTCaller(ctBots);
        st.callerRef = nextCaller || null;
        st.callerId = nextCaller?.id ?? null;
    }

    if (!st.callerRef) return;

    const roundElapsed = getRoundElapsed();

    // =========================================================================
    // STAGE 2: POST-PLANT CT CALLER (TEAM_SAVE / COVER_DEFUSER / RETAKE_SYNC / RETAKE_FLOOD / AWP)
    // =========================================================================
    if (c4State.isPlanted) {
        const plantSite = c4State.plantSite === "B" ? "B" : "A";
        const bombPos = { x: c4State.plantX, y: c4State.plantY };
        const aliveEnemies = (world.livingT || []).length;
        const defuser = c4State.designatedDefuser;
        const anyLivingCTHasKit = (world.livingCT || []).some(c => c && !c.isDead && c.hasDefuseKit);
        const activeTimeNeeded = (defuser && !defuser.isDead && defuser.hasDefuseKit)
            ? 5.0
            : (anyLivingCTHasKit ? 5.0 : 10.0);
        const remActiveDefuse = c4State.isBeingDefused
            ? (1.0 - (c4State.defuseProgress || 0)) * ((defuser && defuser.hasDefuseKit) ? 5.0 : 10.0)
            : activeTimeNeeded;

        // 2A. TEAM_SAVE: Bomb clock is unwinnable -> entire CT squad saves gear together on opposite site
        if (aliveEnemies > 0 && c4State.timer < (remActiveDefuse - 0.15)) {
            const saveSite = plantSite === "A" ? "B" : "A";
            const saveSpot = plantSite === "A" ? { x: 2365, y: 1575 } : { x: 2225, y: 420 };
            const saveDirs = {};
            for (let i = 0; i < ctBots.length; i++) {
                saveDirs[ctBots[i].id] = {
                    role: "TEAM_SAVE",
                    targetSite: saveSite,
                    savePos: saveSpot,
                    focusPos: bombPos
                };
            }
            st.activeCall = {
                type: "TEAM_SAVE",
                targetSite: saveSite,
                focusPos: saveSpot,
                enemyCount: aliveEnemies,
                c4Confirmed: true,
                startedAt: st.activeCall.type === "TEAM_SAVE" ? st.activeCall.startedAt : world.gameTime,
                lockUntil: world.gameTime + 2.0
            };
            st.directives = saveDirs;
            return;
        }

        const awpCallPost = evaluateTeamAWPCall("CT", ctBots);

        // Gather closest live T threat near the planted bombsite for retake/cover coordination
        let siteThreatPos = null;
        let bestThreatDist = 820;
        for (const id in (world.sharedEnemyIntelCT || {})) {
            const intel = world.sharedEnemyIntelCT[id];
            if (!intel || !intel.enemy || intel.enemy.isDead || intel.isSpotCleared) continue;
            if ((world.gameTime - intel.time) > 4.5) continue;
            const dBomb = Math.hypot(intel.x - bombPos.x, intel.y - bombPos.y);
            if (dBomb < bestThreatDist) {
                bestThreatDist = dBomb;
                siteThreatPos = { x: intel.x, y: intel.y };
            }
        }
        if (!siteThreatPos) {
            const distress = (world.squadHelpSignals || []).find(s =>
                s && s.team === "CT" && (world.gameTime - s.time) <= 4.0 &&
                (!s.targetEnemy || !s.targetEnemy.isDead) &&
                Math.hypot((s.approxPos || s.enemyPos).x - bombPos.x, (s.approxPos || s.enemyPos).y - bombPos.y) <= 820
            );
            if (distress) siteThreatPos = distress.approxPos || distress.enemyPos;
        }

        // 2B. COVER_DEFUSER: Defuser is defusing, smoking, or staged right on the bomb -> teammates guard live T sightlines
        const defuserAtBomb = Boolean(
            aliveEnemies > 0 &&
            defuser && !defuser.isDead &&
            (c4State.isBeingDefused ||
                (defuser.fakeDefuseBaitUntil && world.gameTime < defuser.fakeDefuseBaitUntil) ||
                Math.hypot(defuser.x - bombPos.x, defuser.y - bombPos.y) <= 215)
        );
        if (defuserAtBomb && ctBots.length >= 2) {
            const nextDirs = {};
            for (let i = 0; i < ctBots.length; i++) {
                const b = ctBots[i];
                if (b === defuser) {
                    nextDirs[b.id] = { role: "DEFUSE_OBJECTIVE", targetSite: plantSite, focusPos: bombPos };
                } else if (awpCallPost?.directives?.[b.id] &&
                    (awpCallPost.mode === "AWP_ATTACK" || awpCallPost.directives[b.id].role === "AWP_PREVENT_UTIL")) {
                    nextDirs[b.id] = awpCallPost.directives[b.id];
                } else {
                    nextDirs[b.id] = {
                        role: "COVER_DEFUSER",
                        targetSite: plantSite,
                        bombPos,
                        focusPos: siteThreatPos || bombPos,
                        hasLiveThreat: Boolean(siteThreatPos),
                        defuserId: defuser.id
                    };
                }
            }
            st.activeCall = {
                type: "COVER_DEFUSER",
                targetSite: plantSite,
                focusPos: siteThreatPos || bombPos,
                enemyCount: aliveEnemies,
                c4Confirmed: true,
                startedAt: st.activeCall.type === "COVER_DEFUSER" ? st.activeCall.startedAt : world.gameTime,
                lockUntil: world.gameTime + 1.2
            };
            st.directives = nextDirs;
            return;
        }

        // 2C. RETAKE_FLOOD (tight clock / solo / all Ts dead) vs. RETAKE_SYNC (locked 2-prong stage -> unlimited util flush -> simultaneous swing)
        const minRetakeClock = ctPincerState.minRequiredClock || (activeTimeNeeded + 5.0);
        const isUrgentFlood = Boolean(
            aliveEnemies === 0 ||
            (world.livingCT || []).length <= 1 ||
            c4State.timer <= Math.max(minRetakeClock, activeTimeNeeded + 4.5)
        );
        if (isUrgentFlood) {
            ctPincerState.phase = "SWING";
            ctPincerState.breachInitiated = true;
        }

        const retakePhase = isUrgentFlood ? "FLOOD" : (ctPincerState.breachInitiated ? "SWING" : (ctPincerState.phase || "STAGING"));
        const callType = isUrgentFlood ? "RETAKE_FLOOD" : "RETAKE_SYNC";
        const nextDirs = {};

        for (let i = 0; i < ctBots.length; i++) {
            const b = ctBots[i];
            if (b === defuser && (retakePhase === "SWING" || retakePhase === "FLOOD" || aliveEnemies === 0)) {
                nextDirs[b.id] = { role: "DEFUSE_OBJECTIVE", targetSite: plantSite, focusPos: bombPos };
                continue;
            }
            if (awpCallPost?.directives?.[b.id] && b !== defuser &&
                (awpCallPost.mode === "AWP_ATTACK" || awpCallPost.directives[b.id].role === "AWP_PREVENT_UTIL")) {
                nextDirs[b.id] = awpCallPost.directives[b.id];
                continue;
            }

            if (retakePhase === "FLOOD") {
                nextDirs[b.id] = {
                    role: "RETAKE_FLOOD",
                    targetSite: plantSite,
                    bombPos,
                    focusPos: siteThreatPos || bombPos,
                    hasLiveThreat: Boolean(siteThreatPos)
                };
            } else if (retakePhase === "STAGING") {
                nextDirs[b.id] = {
                    role: "RETAKE_STAGE",
                    targetSite: plantSite,
                    bombPos,
                    focusPos: b.retakeAssignment?.watchPos || bombPos
                };
            } else if (retakePhase === "UTIL_FLUSH") {
                const hasFlushUtil = b.getEquippedKey?.() !== "AWP" && (b.hasFlash || b.hasMolotov || b.hasHE || b.hasSmoke);
                nextDirs[b.id] = {
                    role: hasFlushUtil ? "RETAKE_UTIL_FLUSH" : "RETAKE_STAGE",
                    targetSite: plantSite,
                    bombPos,
                    focusPos: siteThreatPos || b.retakeAssignment?.watchPos || bombPos
                };
            } else {
                nextDirs[b.id] = {
                    role: "RETAKE_SWING",
                    targetSite: plantSite,
                    bombPos,
                    focusPos: siteThreatPos || b.retakeAssignment?.watchPos || bombPos,
                    hasLiveThreat: Boolean(siteThreatPos)
                };
            }
        }

        st.activeCall = {
            type: awpCallPost?.mode === "AWP_ATTACK" ? "AWP_ATTACK" : callType,
            retakePhase,
            targetSite: plantSite,
            focusPos: awpCallPost ? awpCallPost.awpPos : (siteThreatPos || bombPos),
            enemyCount: aliveEnemies,
            c4Confirmed: true,
            startedAt: st.activeCall.type === callType ? st.activeCall.startedAt : world.gameTime,
            lockUntil: 0
        };
        st.directives = nextDirs;
        return;
    }

    // =========================================================================
    // STAGE 1.5: DROPPED C4 CONTROL (LOCK_DROPPED_C4: 2 BOMB GUARDS + INCOMING CHOKE LOCKS)
    // =========================================================================
    if (c4State.isDropped && c4State.ctSeenDropped) {
        const dropPos = { x: c4State.dropX, y: c4State.dropY };
        const dropSector = getCTSectorForPoint(dropPos.x, dropPos.y);
        const sortedCTs = ctBots.slice().sort((a, b) =>
            Math.hypot(dropPos.x - a.x, dropPos.y - a.y) - Math.hypot(dropPos.x - b.x, dropPos.y - b.y)
        );
        const dropAWPCall = evaluateTeamAWPCall("CT", ctBots);
        const chokePool = DROP_C4_CHOKE_ANCHORS[dropSector] || DROP_C4_CHOKE_ANCHORS.MID;
        const nextDirs = {};

        for (let i = 0; i < sortedCTs.length; i++) {
            const b = sortedCTs[i];
            if (dropAWPCall?.directives?.[b.id]?.role === "AWP_PREVENT_UTIL") {
                nextDirs[b.id] = dropAWPCall.directives[b.id];
            } else if (i < 2) {
                nextDirs[b.id] = {
                    role: "DROP_C4_GUARD",
                    guardRank: i,
                    targetSite: dropSector,
                    dropPos,
                    focusPos: dropPos
                };
            } else {
                const chokeDef = chokePool[(i - 2) % chokePool.length];
                nextDirs[b.id] = {
                    role: "DROP_C4_CHOKE",
                    targetSite: dropSector,
                    dropPos,
                    chokePos: { x: chokeDef.x, y: chokeDef.y },
                    watchPos: { x: chokeDef.watchX, y: chokeDef.yW },
                    focusPos: { x: chokeDef.watchX, y: chokeDef.yW }
                };
            }
        }
        st.activeCall = {
            type: "LOCK_DROPPED_C4",
            targetSite: dropSector,
            focusPos: dropPos,
            enemyCount: (world.livingT || []).length,
            c4Confirmed: true,
            startedAt: st.activeCall.type === "LOCK_DROPPED_C4" ? st.activeCall.startedAt : world.gameTime,
            lockUntil: world.gameTime + 1.5
        };
        st.directives = nextDirs;
        return;
    }

    // =========================================================================
    // STAGE 1: PRE-PLANT CT CALLER (HOLD_AND_SEARCH / DELAY_AND_SUPPORT / FALL_BACK_WAIT / PINCH_NOW / AWP)
    // =========================================================================
    const reports = gatherCTCollectorReports();
    const ctAWPCall = evaluateTeamAWPCall("CT", ctBots);

    // Binary AWP_ATTACK commits pinch squad first while leaving anchors on site
    if (ctAWPCall && ctAWPCall.mode === "AWP_ATTACK" && Object.keys(ctAWPCall.directives).length > 0) {
        const awpDirs = { ...ctAWPCall.directives };
        for (let i = 0; i < ctBots.length; i++) {
            if (!awpDirs[ctBots[i].id]) {
                awpDirs[ctBots[i].id] = {
                    role: "ANCHOR_HOLD",
                    targetSite: ctBots[i].assignedCTStrat?.site || "A",
                    focusPos: null,
                    enemyCount: 0
                };
            }
        }
        st.activeCall = {
            type: "AWP_ATTACK",
            targetSite: ctAWPCall.cluster.sector,
            focusPos: ctAWPCall.awpPos,
            enemyCount: Math.max(1, reports[ctAWPCall.cluster.sector]?.count || 1),
            c4Confirmed: Boolean(reports[ctAWPCall.cluster.sector]?.c4Confirmed),
            startedAt: st.activeCall.type === "AWP_ATTACK" ? st.activeCall.startedAt : world.gameTime,
            lockUntil: world.gameTime + 2.4
        };
        st.directives = awpDirs;
        return;
    }

    const callerArch = st.callerRef.archetype || "SUPPORT";
    const coverTiming = (world.ctActiveTeamCall?.round === matchState.roundNumber)
        ? (world.ctActiveTeamCall.coverTiming || "CONTACT_COLLAPSE")
        : "CONTACT_COLLAPSE";

    const sectorScores = ["A", "B", "MID"].map(key => {
        const r = reports[key];
        const score = (r.c4Confirmed ? 140 : 0) +
            (r.count * 34) +
            (r.isRushOrStall ? 32 : 0) +
            (r.activeFight ? 24 : 0);
        return { key, report: r, score };
    }).sort((a, b) => b.score - a.score);

    const hottest = sectorScores[0];
    const prevCall = st.activeCall;
    const prevSectorRep = prevCall.targetSite ? reports[prevCall.targetSite] : null;
    const prevStillActive = Boolean(prevSectorRep && prevSectorRep.count > 0);
    const lockActive = world.gameTime < (prevCall.lockUntil || 0);

    const urgentOverride = hottest.score > 0 && (
        hottest.report.c4Confirmed ||
        (!prevStillActive && (hottest.report.count >= 2 || hottest.report.isRushOrStall))
    );

    let chosenSite = prevCall.targetSite;
    let chosenRep = prevSectorRep;

    if (!lockActive || urgentOverride || !prevStillActive) {
        if (hottest.score > 0) {
            chosenSite = hottest.key;
            chosenRep = hottest.report;
        } else {
            chosenSite = null;
            chosenRep = null;
        }
    }

    // 1A. HOLD_AND_SEARCH (No enemy contact -> hold frontline-valid angles + Caller-authorized 1-man INFO_PROBE on silence)
    if (!chosenSite || !chosenRep || !chosenRep.focusPos) {
        if (!st.noInfoSince || prevCall.type !== "HOLD_AND_SEARCH") {
            st.noInfoSince = world.gameTime;
        }
        const silenceSec = world.gameTime - st.noInfoSince;
        const ctPosture = getActiveCTCall()?.posture || (st.roundTempo === "EARLY_PROBE" ? "INFO_PUSH" : (st.roundTempo === "BALANCED" ? "BALANCED" : "PASSIVE_HOLD"));
        const probeMinElapsed = ctPosture === "INFO_PUSH" ? 5.5 : (ctPosture === "BALANCED" ? 8.5 : 11.5);
        const probeThreshold = ctPosture === "INFO_PUSH" ? 4.2 : (ctPosture === "BALANCED" ? 7.5 : 12.0);

        let activeProber = ctBots.find(b => b.isCTInfoPushing) || null;
        if (!activeProber && ctBots.length >= 2 && roundElapsed >= probeMinElapsed && silenceSec >= probeThreshold) {
            const siteCounts = { A: 0, B: 0, MID: 0 };
            (world.livingCT || []).forEach(c => {
                if (c && !c.isDead) {
                    const s = c.assignedCTStrat?.site || getCTSectorForPoint(c.x, c.y);
                    if (siteCounts[s] !== undefined) siteCounts[s]++;
                }
            });
            // Never leave a bombsite empty: probe from MID, or from Site A / B whenever 2+ CTs hold that site
            const probeCandidates = ctBots.filter(b => {
                const s = b.assignedCTStrat?.site || "A";
                if (s === "A" && siteCounts.A < 2) return false;
                if (s === "B" && siteCounts.B < 2) return false;
                if (!b.hasReachedAssignedSite || b.getEquippedKey?.() === "AWP") return false;
                return world.gameTime >= (b.ctInfoPushCooldown || 0);
            });
            if (probeCandidates.length > 0) {
                activeProber = probeCandidates[Math.floor(rnd() * probeCandidates.length)];
            }
        }

        const nextDirs = {};
        for (let i = 0; i < ctBots.length; i++) {
            const b = ctBots[i];
            const homeSite = b.assignedCTStrat?.site || "A";
            if (activeProber && b === activeProber) {
                nextDirs[b.id] = { role: "INFO_PROBE", targetSite: homeSite, focusPos: null };
            } else {
                nextDirs[b.id] = { role: "ANCHOR_HOLD", targetSite: homeSite, focusPos: null, enforceFrontline: true };
            }
        }
        if (ctAWPCall && ctAWPCall.mode === "AWP_PREVENT") {
            for (const botId in ctAWPCall.directives) {
                nextDirs[botId] = ctAWPCall.directives[botId];
            }
        }

        st.activeCall = {
            type: "HOLD_AND_SEARCH",
            targetSite: null,
            focusPos: null,
            enemyCount: 0,
            c4Confirmed: false,
            startedAt: prevCall.type === "HOLD_AND_SEARCH" ? prevCall.startedAt : world.gameTime,
            lockUntil: 0
        };
        st.directives = nextDirs;
        return;
    }

    st.noInfoSince = null;

    // 1B / 1C / 1D: Active Contact -> DELAY_AND_SUPPORT vs. FALL_BACK_WAIT vs. PINCH_NOW
    const focusPos = chosenRep.focusPos;
    const enemyCount = Math.max(1, chosenRep.count);
    const isHeavyOrC4 = chosenRep.c4Confirmed || chosenRep.isRushOrStall || enemyCount >= 2;

    const allLivingCT = (world.livingCT || []).filter(c => c && !c.isDead);
    const onSiteCTs = allLivingCT.filter(c => {
        const mySite = c.assignedCTStrat?.site || getCTSectorForPoint(c.x, c.y);
        const physicallyAtSite = c.isBot ? Boolean(c.hasReachedAssignedSite) : (getCTSectorForPoint(c.x, c.y) === chosenSite);
        return Math.hypot(c.x - focusPos.x, c.y - focusPos.y) <= 480 || (physicallyAtSite && mySite === chosenSite);
    });
    const offSiteBots = ctBots
        .filter(b => !onSiteCTs.includes(b))
        .sort((a, b) => Math.hypot(focusPos.x - a.x, focusPos.y - a.y) - Math.hypot(focusPos.x - b.x, focusPos.y - b.y));

    const wasPinchingSameSite = prevCall.type === "PINCH_NOW" && prevCall.targetSite === chosenSite;
    const pinchDist = (callerArch === "ENTRY" ? 490 : 420) + (wasPinchingSameSite ? 110 : 0);
    const ctsWithinPinchRange = onSiteCTs.filter(c => Math.hypot(c.x - focusPos.x, c.y - focusPos.y) <= pinchDist).length;
    const backupArrivedNearFocus = ctsWithinPinchRange >= 2;
    const friendlyFlashPopping = (world.teamUtilityReservations || []).some(r =>
        r && r.team === "CT" && r.type === "FLASH" &&
        Math.hypot(r.x - focusPos.x, r.y - focusPos.y) <= 420 &&
        world.gameTime >= ((r.detonateAt || r.expiresAt) - 0.10) &&
        world.gameTime <= ((r.detonateAt || r.expiresAt) + 1.50)
    );

    const onSiteDelayUtilBot = onSiteCTs.find(c =>
        c.isBot && c.getEquippedKey?.() !== "AWP" &&
        (c.hasMolotov || c.hasSmoke || c.hasHE) &&
        world.gameTime >= (c._ctUtilDelayCooldown || 0)
    ) || null;
    const onSiteHealthy = onSiteCTs.some(c => (c.health || 100) >= 55);
    const soloWeakAnchor = onSiteCTs.length <= 1 && (!onSiteDelayUtilBot || !onSiteHealthy || enemyCount >= 3);
    const hasIncomingHelp = offSiteBots.length > 0;

    let callType = "LOCAL_REINFORCE";
    if (backupArrivedNearFocus || friendlyFlashPopping) {
        callType = "PINCH_NOW";
    } else if (isHeavyOrC4) {
        if (soloWeakAnchor && hasIncomingHelp) {
            callType = "FALL_BACK_WAIT";
        } else if (hasIncomingHelp) {
            callType = "DELAY_AND_SUPPORT";
        } else {
            callType = "FULL_ROTATE";
        }
    }

    // Hysteresis: keep FALL_BACK_WAIT / DELAY_AND_SUPPORT / PINCH_NOW steady on the same site until backup arrives or lock expires
    if (lockActive && prevCall.targetSite === chosenSite && !friendlyFlashPopping) {
        if ((prevCall.type === "FALL_BACK_WAIT" || prevCall.type === "DELAY_AND_SUPPORT") && !backupArrivedNearFocus && hasIncomingHelp) {
            callType = prevCall.type;
        } else if (prevCall.type === "PINCH_NOW" && ctsWithinPinchRange >= 1) {
            callType = "PINCH_NOW";
        }
    }

    const lockChanged = prevCall.targetSite !== chosenSite || prevCall.type !== callType;
    st.activeCall = {
        type: callType,
        targetSite: chosenSite,
        focusPos,
        enemyCount,
        c4Confirmed: chosenRep.c4Confirmed,
        startedAt: lockChanged ? world.gameTime : prevCall.startedAt,
        lockUntil: lockChanged ? (world.gameTime + (isHeavyOrC4 ? 2.8 : 2.2)) : prevCall.lockUntil
    };

    const pullAllCTs = chosenRep.c4Confirmed ||
        enemyCount >= 3 ||
        (chosenRep.isRushOrStall && coverTiming === "EARLY_AUDIO_CHEAT");
    const maxRotatorsToPull = pullAllCTs
        ? offSiteBots.length
        : (isHeavyOrC4
            ? Math.max(1, offSiteBots.length - 1)
            : (coverTiming === "MULTI_CONFIRM" || callerArch === "ANCHOR" ? 1 : Math.min(2, offSiteBots.length)));

    const rotators = offSiteBots.slice(0, maxRotatorsToPull);
    const holders = offSiteBots.slice(maxRotatorsToPull);

    const nextDirs = {};
    let pinchSideIdx = 0;

    // 1. On-site CTs: FALL_BACK_WAIT (solo weak anchor) | UTIL_DELAY + FIRE_SUPPRESS_HOLD (delay & support) | PINCH_SWING
    for (let i = 0; i < onSiteCTs.length; i++) {
        const c = onSiteCTs[i];
        if (!c.isBot) continue;

        if (callType === "FALL_BACK_WAIT") {
            nextDirs[c.id] = {
                role: "FALL_BACK_WAIT",
                targetSite: chosenSite,
                focusPos,
                enemyCount,
                waitForAllies: true
            };
        } else if (callType === "PINCH_NOW") {
            const pSide = (pinchSideIdx++ % 2 === 0) ? 1 : -1;
            nextDirs[c.id] = {
                role: "PINCH_SWING",
                targetSite: chosenSite,
                focusPos,
                enemyCount,
                pinchSide: pSide,
                waitForAllies: false
            };
        } else if (callType === "DELAY_AND_SUPPORT") {
            const ctDelayDemand = evaluateUtilitySaturationDemand("CT", focusPos.x, focusPos.y, "MOLOTOV");
            const canBotDelayUtil = c.getEquippedKey?.() !== "AWP" &&
                (c.hasMolotov || c.hasHE || c.hasSmoke || c.hasFlash) &&
                world.gameTime >= (c._ctUtilDelayCooldown || 0);
            const allowMultiDelay = ctDelayDemand.maxAllowed >= 2 || enemyCount >= 2;
            const role = ((allowMultiDelay && canBotDelayUtil) || (onSiteDelayUtilBot && c === onSiteDelayUtilBot))
                ? "UTIL_DELAY"
                : ((c.health || 100) < 45 ? "FALL_BACK_WAIT" : "FIRE_SUPPRESS_HOLD");
            nextDirs[c.id] = {
                role,
                targetSite: chosenSite,
                focusPos,
                enemyCount,
                waitForAllies: role === "FALL_BACK_WAIT"
            };
        } else {
            nextDirs[c.id] = {
                role: c.getEquippedKey?.() === "AWP" ? "ANCHOR_HOLD" : "FIRE_SUPPRESS_HOLD",
                targetSite: chosenSite,
                focusPos,
                enemyCount,
                waitForAllies: false
            };
        }
    }

    // 2. Pulled rotators: collapse for numbers (or swing immediately on PINCH_NOW)
    for (let i = 0; i < rotators.length; i++) {
        const rBot = rotators[i];
        if (chosenSite === "A" || chosenSite === "B") {
            commitCTSiteRotation(rBot, chosenSite, 9.0);
        }
        const rSide = (pinchSideIdx++ % 2 === 0) ? 1 : -1;
        nextDirs[rBot.id] = {
            role: callType === "PINCH_NOW" ? "PINCH_SWING" : "COLLAPSE_HELP",
            targetSite: chosenSite,
            focusPos,
            enemyCount,
            pinchSide: rSide,
            waitForAllies: false
        };
    }

    // 3. Opposite-site anchors: cheat halfway toward Mid/CT Spawn on 2-man hits or stay locked home against fakes
    for (let i = 0; i < holders.length; i++) {
        const hBot = holders[i];
        const homeSite = hBot.assignedCTStrat?.site || "A";
        const shouldCheat = (isHeavyOrC4 || coverTiming === "EARLY_AUDIO_CHEAT") &&
            coverTiming !== "MULTI_CONFIRM" &&
            CT_CHEAT_ANCHORS[homeSite];
        if (shouldCheat) {
            const cheatDef = CT_CHEAT_ANCHORS[homeSite];
            const snapHold = navCellToWorld(worldToNavCell(cheatDef.holdPos.x, cheatDef.holdPos.y));
            nextDirs[hBot.id] = {
                role: "CHEAT_MID",
                targetSite: homeSite,
                focusPos,
                cheatPos: snapHold,
                cheatWatchPos: cheatDef.watchPos,
                enemyCount
            };
        } else {
            nextDirs[hBot.id] = {
                role: "ANCHOR_HOLD",
                targetSite: homeSite,
                focusPos: null,
                enemyCount: 0,
                enforceFrontline: true
            };
        }
    }

    if (ctAWPCall && ctAWPCall.mode === "AWP_PREVENT") {
        for (const botId in ctAWPCall.directives) {
            const pDir = ctAWPCall.directives[botId];
            const curDir = nextDirs[botId];
            if (!curDir || curDir.role === "ANCHOR_HOLD" || pDir.role === "AWP_PREVENT_UTIL") {
                nextDirs[botId] = pDir;
            }
        }
    }

    // Preserve each CT bot's Caller role for >= 0.95s while macro call & site stay unchanged (stops 60Hz role flapping)
    const prevDirs = st.directives || {};
    if (!lockChanged) {
        for (let i = 0; i < ctBots.length; i++) {
            const b = ctBots[i];
            const prevD = prevDirs[b.id];
            const nextD = nextDirs[b.id];
            if (prevD && nextD && prevD.role !== nextD.role &&
                world.gameTime < (b._ctCallerRoleLockUntil || 0) &&
                prevD.targetSite === nextD.targetSite &&
                prevD.role !== "UTIL_DELAY" &&
                nextD.role !== "PINCH_SWING" &&
                !nextD.role?.startsWith("AWP_")) {
                nextDirs[b.id] = { ...prevD, focusPos: nextD.focusPos ?? prevD.focusPos };
            } else if (!prevD || !nextD || prevD.role !== nextD.role) {
                b._ctCallerRoleLockUntil = world.gameTime + 0.95;
            }
        }
    } else {
        for (let i = 0; i < ctBots.length; i++) {
            ctBots[i]._ctCallerRoleLockUntil = world.gameTime + 0.95;
        }
    }

    st.directives = nextDirs;
}

export function getCTCallerDirective(bot) {
    if (!bot || !bot.isBot || bot.team !== "CT") return null;
    const st = world.ctCallerState;
    if (!st || st.round !== matchState.roundNumber || !st.directives) return null;
    return st.directives[bot.id] || null;
}
/* ==========================================================================
   T CALLER (IGL) SYSTEM — MARKED THREATS, FLANK CALLS, RETREATS & SUCCESSION
   ========================================================================== */
function getTSectorForPoint(x, y) {
    if (isPointInTacticalSector(x, y, "A")) return "A";
    if (isPointInTacticalSector(x, y, "B")) return "B";
    if (isPointInTacticalSector(x, y, "MID")) return "MID";
    return y < 900 ? "A" : "B";
}

function getLaneTagForPoint(x, y) {
    if (x >= 1840 && y <= 460) return "SITE_A";
    if (x >= 2110 && y >= 1450) return "SITE_B";
    if (x >= 2160 && y >= 1260 && y < 1450) return "B_DOORS";
    if (x >= 1860 && y > 680 && y < 1380) return "CT_SPAWN";
    if (y <= 410 && x >= 880) return "A_LONG";
    if (y > 410 && y <= 680 && x >= 1150) return "A_SHORT";
    if (y > 680 && y < 1380 && x >= 920) return "MID";
    if (y >= 1380 && y < 1620 && x >= 1180) return "MAZE_TOP";
    if (y >= 1620 && y < 1795 && x >= 1180) return "MAZE_MID";
    if (y >= 1795 && x >= 1180) return "MAZE_BOT";
    return "SPINE";
}

function electNextTCaller(tBots) {
    if (!tBots || tBots.length === 0) return null;
    const roleRank = { SUPPORT: 0, ENTRY: 1, ANCHOR: 2, AWPER: 3 };
    return tBots
        .slice()
        .sort((a, b) => {
            const aPinned = (a.lastHitBy && (world.gameTime - (a.lastHitTime || -99)) < 2.0) ? 1 : 0;
            const bPinned = (b.lastHitBy && (world.gameTime - (b.lastHitTime || -99)) < 2.0) ? 1 : 0;
            if (aPinned !== bPinned) return aPinned - bPinned;
            const rA = roleRank[a.archetype] ?? 2;
            const rB = roleRank[b.archetype] ?? 2;
            if (rA !== rB) return rA - rB;
            return ((b.health || 100) - (a.health || 100)) || ((a.id || 0) - (b.id || 0));
        })[0];
}

function gatherTCollectorReports() {
    const sectors = {
        A:   { ids: new Set(), pts: [], hasAWP: false, activeFight: false, utilWall: false, latestTime: -99 },
        B:   { ids: new Set(), pts: [], hasAWP: false, activeFight: false, utilWall: false, latestTime: -99 },
        MID: { ids: new Set(), pts: [], hasAWP: false, activeFight: false, utilWall: false, latestTime: -99 }
    };
    const markedList = [];

    const addMark = (x, y, opts = {}) => {
        if (!Number.isFinite(x) || !Number.isFinite(y)) return;
        const secKey = opts.sector || getTSectorForPoint(x, y);
        const sec = sectors[secKey];
        if (!sec) return;

        const token = opts.enemyId !== undefined && opts.enemyId !== null
            ? `E_${opts.enemyId}`
            : `P_${Math.round(x / 130)}_${Math.round(y / 130)}`;
        sec.ids.add(token);
        sec.pts.push({ x, y });
        if (opts.isAWP) sec.hasAWP = true;
        if (opts.activeFight) sec.activeFight = true;
        if ((opts.time ?? world.gameTime) > sec.latestTime) sec.latestTime = opts.time ?? world.gameTime;

        const existing = markedList.find(m =>
            (opts.enemyId !== null && opts.enemyId !== undefined && m.enemyId === opts.enemyId) ||
            Math.hypot(m.x - x, m.y - y) < 120
        );
        if (existing) {
            existing.x = existing.x * 0.4 + x * 0.6;
            existing.y = existing.y * 0.4 + y * 0.6;
            existing.isAWP = existing.isAWP || Boolean(opts.isAWP);
            existing.confirmed = existing.confirmed || Boolean(opts.confirmed);
            existing.markedAt = Math.max(existing.markedAt, opts.time ?? world.gameTime);
            existing.expiresAt = Math.max(existing.expiresAt, world.gameTime + (opts.confirmed ? 5.5 : 3.5));
        } else {
            markedList.push({
                x,
                y,
                sector: secKey,
                lane: getLaneTagForPoint(x, y),
                enemyId: opts.enemyId ?? null,
                enemyRef: opts.enemyRef || null,
                isAWP: Boolean(opts.isAWP),
                confirmed: Boolean(opts.confirmed),
                markedAt: opts.time ?? world.gameTime,
                expiresAt: world.gameTime + (opts.confirmed ? 5.5 : 3.5)
            });
        }
    };

    // 1. Live visual CT sightings shared by all living Ts (bots + human player)
    for (const id in (world.sharedEnemyIntelT || {})) {
        const intel = world.sharedEnemyIntelT[id];
        if (!intel || !intel.enemy || intel.enemy.isDead || intel.isSpotCleared) continue;
        if ((world.gameTime - intel.time) > 5.0) continue;
        const ix = intel.x !== undefined ? intel.x : intel.enemy.x;
        const iy = intel.y !== undefined ? intel.y : intel.enemy.y;
        addMark(ix, iy, {
            enemyId: intel.enemy.id,
            enemyRef: intel.enemy,
            isAWP: intel.enemy.primaryKey === "AWP" || intel.enemy.getEquippedKey?.() === "AWP",
            confirmed: true,
            activeFight: true,
            time: intel.time
        });
    }

    // 2. Squad spotted, hit, fatal, and audio calls from teammates
    for (let i = 0; i < (world.squadHelpSignals || []).length; i++) {
        const sig = world.squadHelpSignals[i];
        if (!sig || sig.team !== "T" || (world.gameTime - sig.time) > 4.2) continue;
        if (sig.targetEnemy && sig.targetEnemy.isDead) continue;
        const pos = sig.approxPos || sig.enemyPos;
        if (!pos) continue;
        const enemyRef = sig.targetEnemy || sig.attacker;
        addMark(pos.x, pos.y, {
            sector: sig.engagementSite,
            enemyId: enemyRef?.id ?? null,
            enemyRef: enemyRef || null,
            isAWP: enemyRef?.primaryKey === "AWP",
            confirmed: !sig.isAudioCall,
            activeFight: Boolean(!sig.isAudioCall || sig.isFatalCall),
            time: sig.time
        });
    }

    // 3. Deduced enemy AWP nests
    const awpNests = world.tacticalIntel?.deducedAWPNests?.T || [];
    for (let i = 0; i < awpNests.length; i++) {
        const n = awpNests[i];
        if (!n || world.gameTime >= n.expiresAt) continue;
        addMark(n.x, n.y, { isAWP: true, confirmed: true, time: n.time || world.gameTime });
    }

    // 4. Fresh gunfire / footsteps heard by living Ts
    const livingTs = world.livingT || [];
    for (let i = 0; i < livingTs.length; i++) {
        const mate = livingTs[i];
        if (!mate || mate.isDead) continue;
        const s = mate.lastHeardSound;
        if (!s || (world.gameTime - s.time) > 3.0) continue;
        if (s.shooter && (s.shooter.isDead || s.shooter.team === "T")) continue;
        addMark(s.x, s.y, {
            enemyId: s.shooter?.id ?? null,
            enemyRef: s.shooter || null,
            isAWP: s.shooter?.primaryKey === "AWP",
            confirmed: s.type === "firing_trace" || s.type === "visual",
            time: s.time
        });
    }

    // Finalize sector centroids, counts & CT defensive utility presence
    for (const key of ["A", "B", "MID"]) {
        const sec = sectors[key];
        sec.count = sec.ids.size;
        sec.utilWall = hasCTDefensiveUtilityAtSite(key);
        if (sec.pts.length > 0) {
            let sx = 0, sy = 0;
            for (let i = 0; i < sec.pts.length; i++) { sx += sec.pts[i].x; sy += sec.pts[i].y; }
            sec.focusPos = { x: sx / sec.pts.length, y: sy / sec.pts.length };
        } else {
            sec.focusPos = null;
        }
    }

    markedList.sort((a, b) =>
        ((b.confirmed ? 40 : 0) + (b.isAWP ? 35 : 0) + b.markedAt * 10) -
        ((a.confirmed ? 40 : 0) + (a.isAWP ? 35 : 0) + a.markedAt * 10)
    );
    return { sectors, markedList };
}

const T_ATTACK_PRONGS = {
    A: [
        { id: "A_LONG",   lanes: ["A_LONG", "A_GAP"],  stagePos: { x: 1410, y: 180 },  watchPos: { x: 1860, y: 180 },  cutoffSmoke: { x: 2225, y: 420 }, flushSpot: { x: 2220, y: 175 } },
        { id: "A_SHORT",  lanes: ["A_SHORT"],          stagePos: { x: 1715, y: 542 },  watchPos: { x: 2038, y: 465 },  cutoffSmoke: { x: 2225, y: 420 }, flushSpot: { x: 2048, y: 215 } },
        { id: "MID_TO_A", lanes: ["MID", "A_SHORT", "A_CT_RAMP"], stagePos: { x: 1290, y: 1080 }, watchPos: { x: 1490, y: 1080 }, cutoffSmoke: { x: 1490, y: 1080 }, flushSpot: { x: 1755, y: 675 }, usesMid: true }
    ],
    B: [
        { id: "MAZE_MAIN", lanes: ["MAZE_MID", "MAZE_BOT"],        stagePos: { x: 1635, y: 1695 }, watchPos: { x: 2050, y: 1712 }, cutoffSmoke: { x: 2310, y: 1435 }, flushSpot: { x: 2486, y: 1895 } },
        { id: "MAZE_TOP",  lanes: ["MAZE_TOP"],                    stagePos: { x: 1665, y: 1525 }, watchPos: { x: 2040, y: 1561 }, cutoffSmoke: { x: 2310, y: 1435 }, flushSpot: { x: 2464, y: 1680 } },
        { id: "MID_TO_B",  lanes: ["MID", "CONNECTOR", "B_DOORS"], stagePos: { x: 1290, y: 1080 }, watchPos: { x: 1733, y: 1420 }, cutoffSmoke: { x: 1490, y: 1080 }, flushSpot: { x: 2310, y: 1435 }, usesMid: true }
    ]
};

function scoreTProngCleanliness(prong, siteKey, tBots) {
    let score = 100;
    const sp = prong.stagePos;
    const avoidZones = (world.tAvoidNodes?.round === matchState.roundNumber) ? (world.tAvoidNodes.zones || []) : [];
    const tAWPLock = world.awpClusterLocks?.T;
    const awpPreventActive = Boolean(tAWPLock && tAWPLock.round === matchState.roundNumber && world.gameTime < tAWPLock.expiresAt && tAWPLock.mode === "AWP_PREVENT");

    if (prong.usesMid && avoidZones.some(z => z && world.gameTime < z.expiresAt && z.sector === "MID")) score -= 650;
    if (avoidZones.some(z => z && world.gameTime < z.expiresAt && Math.hypot(sp.x - z.x, sp.y - z.y) <= (z.radius || 300))) score -= 500;
    if (awpPreventActive && prong.lanes.some(l => (tAWPLock.lanes || []).includes(l))) score -= 600;
    if (world.firePatches.some(f => f && f.life > 0.5 && Math.hypot(sp.x - f.x, sp.y - f.y) < f.radius + 75)) score -= 240;
    if (isInsideSmoke(sp.x, sp.y, 26)) score -= 120;

    const isOnProngCorridor = (x, y) =>
        (Array.isArray(prong.lanes) && prong.lanes.includes(getLaneTagForPoint(x, y))) ||
        Math.hypot(sp.x - x, sp.y - y) < 260 ||
        Math.hypot(prong.watchPos.x - x, prong.watchPos.y - y) < 240;

    const deathZones = world.tacticalIntel?.deathZones?.T || [];
    const deathsHere = deathZones.filter(dz => !dz.cleared && world.gameTime < dz.expiresAt && isOnProngCorridor(dz.x, dz.y)).length;
    score -= deathsHere * 260;

    // Penalize prongs with killer hotzones anywhere along the approach lane so T Caller routes around killboxes
    const hotzones = world.tacticalIntel?.killerHotzones?.T || [];
    for (let i = 0; i < hotzones.length; i++) {
        const hz = hotzones[i];
        if (!hz || isSpotTemporarilyCleared(hz) || isSectorRecentlyCleared("T", hz.x, hz.y, 130)) continue;
        if (isOnProngCorridor(hz.x, hz.y)) {
            score -= Math.min(560, (hz.kills || 1) * 185);
        }
    }

    // DOOM+ cross-game danger caution across the entire attack prong (clears once swept empty this round)
    const refTBot = tBots[0] || { team: "T", x: sp.x, y: sp.y };
    const savedProngDangers = getPersistentDangerSpotsForBot(refTBot, "PRE_PLANT", 2400);
    for (let i = 0; i < savedProngDangers.length; i++) {
        const sd = savedProngDangers[i];
        if (isSectorRecentlyCleared("T", sd.x, sd.y, 135)) continue;
        if (isOnProngCorridor(sd.x, sd.y)) {
            score -= Math.min(360, (sd.count || 1) * 95);
        }
    }

    // Favor prongs matching current squad & carrier proximity (stronger right after recovering a dropped C4)
    if (tBots.length > 0) {
        let avgDist = 0;
        for (let i = 0; i < tBots.length; i++) avgDist += Math.hypot(sp.x - tBots[i].x, sp.y - tBots[i].y);
        score -= (avgDist / tBots.length) * 0.04;
    }
    if (c4State.carrier && !c4State.carrier.isDead && world.gameTime < (world.tPostDropRegroupUntil || 0)) {
        score -= Math.hypot(sp.x - c4State.carrier.x, sp.y - c4State.carrier.y) * 0.14;
    }
    const midCall = world.tActiveTeamCall?.round === matchState.roundNumber ? world.tActiveTeamCall.midAttackPlan : null;
    if (prong.usesMid && midCall) score += 45;

    // Cross-game DOOM memory: favor proven winning attack prongs and avoid corridors where Ts repeatedly died
    score += getPersistentProngBonus(prong.id);
    if (!isSectorRecentlyCleared("T", sp.x, sp.y, 135)) {
        score -= Math.round(getPersistentNodeCost("T", null, sp.x, sp.y, "PRE_PLANT") * 0.55);
    }

    // Slight per-round variety so Ts don't repeat the exact same prong every round
    const roundSeed = Math.abs(Math.sin((matchState.roundNumber || 1) * 13.7 + sp.x * 0.017 + sp.y * 0.011)) * 45;
    
return score + roundSeed;
}

export function updateTCallerSystem() {
    if (world.gameMode === "PRACTICE" || matchState.roundPhase !== "COMBAT") return;

    const tBots = (world.livingT || []).filter(t => t && t.isBot && !t.isDead);
    if (tBots.length === 0) {
        world.tCallerState = null;
        return;
    }

    if (!world.tCallerState || world.tCallerState.round !== matchState.roundNumber) {
        const initialCaller = electNextTCaller(tBots);
        world.tCallerState = {
            round: matchState.roundNumber,
            callerId: initialCaller?.id ?? null,
            callerRef: initialCaller || null,
            activeCall: {
                type: "ATTACK",
                targetSite: T_STRATEGIES[world.currentTStrategyKey]?.targetSite || "A",
                markedPos: null,
                sector: null,
                startedAt: world.gameTime,
                lockUntil: 0
            },
            markedThreats: [],
            directives: {}
        };
    }

    const st = world.tCallerState;

    // Seamless succession when T Caller dies (keeps active macro call & marked threats intact)
    const currentAlive = st.callerRef && !st.callerRef.isDead && st.callerRef.team === "T";
    if (!currentAlive) {
        const nextCaller = electNextTCaller(tBots);
        st.callerRef = nextCaller || null;
        st.callerId = nextCaller?.id ?? null;
    }
    if (!st.callerRef) return;

    const { sectors, markedList } = gatherTCollectorReports();
    st.markedThreats = markedList;

    // =========================================================================
    // STAGE 1.5: DROPPED C4 (MACRO: RETRIEVER + AUTONOMOUS ESCORTS / HUNT)
    // =========================================================================
    if (c4State.isDropped) {
        updateDesignatedRetriever();
        const dropPos = { x: c4State.dropX, y: c4State.dropY };
        const dropSector = getTSectorForPoint(dropPos.x, dropPos.y);
        const curSite = T_STRATEGIES[world.currentTStrategyKey]?.targetSite || "A";
        const pivotSite = dropSector === "A" ? "B" : (dropSector === "B" ? "A" : (curSite === "A" ? "B" : "A"));
        const retriever = (c4State.c4Retriever && !c4State.c4Retriever.isDead && c4State.c4Retriever.isBot)
            ? c4State.c4Retriever
            : tBots.slice().sort((a, b) => Math.hypot(dropPos.x - a.x, dropPos.y - a.y) - Math.hypot(dropPos.x - b.x, dropPos.y - b.y))[0];

        const dropThreats = markedList
            .filter(m => m && !isSectorRecentlyCleared("T", m.x, m.y, 130) && Math.hypot(m.x - dropPos.x, m.y - dropPos.y) <= 680)
            .sort((a, b) => Math.hypot(a.x - dropPos.x, a.y - dropPos.y) - Math.hypot(b.x - dropPos.x, b.y - dropPos.y));
        const primaryPos = dropThreats[0] ? { x: dropThreats[0].x, y: dropThreats[0].y } : null;

        const distNearestSite = Math.min(
            Math.hypot(MAP.siteA.safeSpot.x - dropPos.x, MAP.siteA.safeSpot.y - dropPos.y),
            Math.hypot(MAP.siteB.safeSpot.x - dropPos.x, MAP.siteB.safeSpot.y - dropPos.y)
        );
        const distRetrieverDrop = retriever ? Math.hypot(dropPos.x - retriever.x, dropPos.y - retriever.y) : 0;
        const minPlantTimeNeeded = ((distRetrieverDrop + distNearestSite) / 190) + 3.6;
        const aliveCTCount = (world.livingCT || []).length;
        const isElimOverride = aliveCTCount > 0 && (
            matchState.roundTimer < minPlantTimeNeeded ||
            (aliveCTCount === 1 && markedList.length > 0)
        );

        const dropAWPCall = evaluateTeamAWPCall("T", tBots);
        const ctCountNearDrop = Math.max(dropThreats.length, sectors[dropSector]?.count || 0);
        const nonRetrievers = tBots
            .filter(b => b !== retriever)
            .sort((a, b) => Math.hypot(dropPos.x - a.x, dropPos.y - a.y) - Math.hypot(dropPos.x - b.x, dropPos.y - b.y));

        const prevDropCall = st.activeCall?.isDropCall ? st.activeCall : null;
        const dropLockActive = Boolean(prevDropCall && world.gameTime < (prevDropCall.lockUntil || 0));
        const hasContestedThreat = Boolean(primaryPos || (dropAWPCall && dropAWPCall.cluster.sector === dropSector));
        const threatPos = primaryPos || dropAWPCall?.awpPos || null;

        let callType = "RECLAIM_C4";
        let subCall = "CLEAN_GRAB";
        const nextDirs = {};

        if (isElimOverride) {
            callType = "ELIM_HUNT";
            subCall = "ELIMINATION_OVERRIDE";
            world.tPendingDropPivotSite = null;
            const huntPos = primaryPos || (markedList[0] ? { x: markedList[0].x, y: markedList[0].y } : null);
            for (let i = 0; i < tBots.length; i++) {
                nextDirs[tBots[i].id] = {
                    role: "DROP_HUNT",
                    targetSite: curSite,
                    dropPos,
                    focusPos: huntPos,
                    markedPos: huntPos,
                    sector: dropSector
                };
            }
        } else {
            const wantsPivotOnGrab = hasContestedThreat && ctCountNearDrop >= 2 && tBots.length >= 3 && matchState.roundTimer > 28.0;
            if (dropLockActive && prevDropCall.subCall && prevDropCall.subCall !== "ELIMINATION_OVERRIDE") {
                subCall = prevDropCall.subCall;
            } else if (!hasContestedThreat) {
                subCall = "CLEAN_GRAB";
            } else {
                subCall = wantsPivotOnGrab ? "PIVOT_ON_GRAB" : "CONTESTED_RECLAIM";
            }
            const targetAfterGrab = subCall === "PIVOT_ON_GRAB" ? pivotSite : curSite;
            world.tPendingDropPivotSite = subCall === "PIVOT_ON_GRAB" ? pivotSite : null;

            if (retriever) {
                const dropSmoked = isInsideSmoke(dropPos.x, dropPos.y, 20);
                const dropExposed = Boolean(threatPos && getMapLineOfSight(dropPos.x, dropPos.y, threatPos.x, threatPos.y) && !dropSmoked);
                const alliesInSupport = nonRetrievers.filter(m => Math.hypot(m.x - dropPos.x, m.y - dropPos.y) <= 440).length;
                nextDirs[retriever.id] = {
                    role: "DROP_GRAB",
                    waitForClear: Boolean(dropExposed && nonRetrievers.length >= 1 && matchState.roundTimer > 24.0),
                    alliesReady: alliesInSupport >= 1,
                    targetSite: targetAfterGrab,
                    dropPos,
                    focusPos: threatPos || dropPos,
                    markedPos: threatPos,
                    sector: dropSector
                };
            }

            // On a clean grab, keep <= 2 close perimeter escorts and let extra teammates hold forward space toward site;
            // on a contested drop, all non-retrievers escort/reclaim autonomously with full personal utility & combat AI.
            const maxPerimeterEscorts = Math.min(2, nonRetrievers.length);
            for (let i = 0; i < nonRetrievers.length; i++) {
                const mate = nonRetrievers[i];
                const dDrop = Math.hypot(dropPos.x - mate.x, dropPos.y - mate.y);
                const useForwardHold = !hasContestedThreat &&
                    (i >= maxPerimeterEscorts || (i >= 1 && distRetrieverDrop <= 260 && dDrop > 360));
                nextDirs[mate.id] = {
                    role: useForwardHold ? "DROP_FORWARD_HOLD" : "DROP_ESCORT",
                    escortIdx: i,
                    contested: hasContestedThreat,
                    targetSite: targetAfterGrab,
                    dropPos,
                    focusPos: threatPos || dropPos,
                    markedPos: threatPos,
                    sector: dropSector
                };
            }
        }

        const sameDropCall = Boolean(prevDropCall && prevDropCall.subCall === subCall);
        st.activeCall = {
            type: callType,
            subCall,
            isDropCall: true,
            targetSite: subCall === "PIVOT_ON_GRAB" ? pivotSite : curSite,
            markedPos: threatPos,
            focusPos: threatPos || dropPos,
            sector: dropSector,
            startedAt: sameDropCall ? prevDropCall.startedAt : world.gameTime,
            lockUntil: sameDropCall ? prevDropCall.lockUntil : (world.gameTime + 1.8)
        };
        st.directives = nextDirs;
        return;
    }

    // Transition out of dropped-C4 phase (bot OR human pickup): clear stale drop routes & regroup as one PACK
    if (st.activeCall?.isDropCall && !c4State.isPlanted) {
        world.tPostDropRegroupUntil = world.gameTime + 6.0;
        const pendingPivot = world.tPendingDropPivotSite;
        world.tPendingDropPivotSite = null;
        if (pendingPivot && matchState.roundTimer > 20.0) {
            const stratCandidates = Object.keys(T_STRATEGIES || {}).filter(k => T_STRATEGIES[k]?.targetSite === pendingPivot);
            if (stratCandidates.length > 0) {
                executeTRotation(stratCandidates[Math.floor(rnd() * stratCandidates.length)], "DROP RECOVER PIVOT", { silent: true });
            }
        }
        for (let i = 0; i < tBots.length; i++) {
            const b = tBots[i];
            b.tC4EscortSpot = null;
            b._dropGrabWaitTimer = 0;
            b.dynamicNodePlan = null;
            b.customMazeRoute = null;
            b.customALaneRoute = null;
            b.macroGoal = null;
            b.tacticalOrder = null;
            b.planIndex = 0;
            b.maxPlanIndex = 0;
            b.currentPath = [];
        }
    }

    // =========================================================================
    // STAGE 2: POST-PLANT (MACRO: ANTI_DEFUSE / EXIT_BLAST / PLAY_TIME / DEFEND)
    // =========================================================================
    if (c4State.isPlanted) {
        const plantSite = c4State.plantSite || T_STRATEGIES[world.currentTStrategyKey]?.targetSite || "A";
        const bombPos = { x: c4State.plantX, y: c4State.plantY };
        const lastDefuseAt = c4State.lastDefuseSoundTime ?? -99;
        const defuseHeard = Boolean(
            c4State.isBeingDefused ||
            ((world.gameTime - lastDefuseAt) >= 0 &&
                (world.gameTime - lastDefuseAt) < 5.0 &&
                (world.tDefuseInfoClearedAt ?? -99) < lastDefuseAt)
        );

        const anyCTHasKit = (world.livingCT || []).some(c => c && !c.isDead && c.hasDefuseKit);
        const activeDefuser = c4State.designatedDefuser;
        const effDefuseDur = anyCTHasKit ? 5.0 : ((activeDefuser && !activeDefuser.isDead && activeDefuser.hasDefuseKit) ? 5.0 : 10.0);
        const remActiveDefuse = c4State.isBeingDefused
            ? (1.0 - (c4State.defuseProgress || 0)) * effDefuseDur
            : effDefuseDur;
        const defuseCanSucceed = (world.livingCT || []).length > 0 && c4State.timer > (remActiveDefuse - 0.35);

        // 2A. ANTI_DEFUSE: 1 checker on early unsmoked tap (anti-fake), or up to 2 contesters on stick/smoke
        if (defuseHeard && defuseCanSucceed) {
            if (!st.defuseCallStart || st.activeCall.type !== "ANTI_DEFUSE") {
                st.defuseCallStart = world.tDefuseEpisodeStart ?? world.gameTime;
            }
            const defuseElapsed = Math.max(0, world.gameTime - st.defuseCallStart);
            const bombSmoked = isInsideSmoke(c4State.plantX, c4State.plantY, C4_DEFUSE_RANGE);
            const activelyDefusingNow = Boolean(c4State.isBeingDefused);
            const fullCommit = Boolean(bombSmoked || (activelyDefusingNow && (defuseElapsed >= 1.15 || c4State.timer <= 11.5)));

            const sortedByBomb = tBots
                .slice()
                .sort((a, b) => Math.hypot(bombPos.x - a.x, bombPos.y - a.y) - Math.hypot(bombPos.x - b.x, bombPos.y - b.y));
            const leadSwinger = sortedByBomb[0];
            const nextDirs = {};

            for (let i = 0; i < sortedByBomb.length; i++) {
                const b = sortedByBomb[i];
                if (!fullCommit) {
                    nextDirs[b.id] = i === 0
                        ? {
                            role: "DEFUSE_CHECK",
                            targetSite: plantSite,
                            focusPos: bombPos,
                            markedPos: bombPos,
                            bombSmoked,
                            fullCommit: false,
                            defuseElapsed,
                            leadId: leadSwinger?.id ?? null,
                            isFlank: false,
                            flankSide: 1
                        }
                        : {
                            role: "POST_DEFEND",
                            targetSite: plantSite,
                            bombPos,
                            focusPos: bombPos,
                            markedPos: bombPos
                        };
                } else {
                    const maxContesters = (bombSmoked || c4State.timer <= 11.5) ? sortedByBomb.length : 2;
                    nextDirs[b.id] = i < maxContesters
                        ? {
                            role: "DEFUSE_CONTEST",
                            targetSite: plantSite,
                            focusPos: bombPos,
                            markedPos: bombPos,
                            bombSmoked,
                            fullCommit: true,
                            defuseElapsed,
                            leadId: leadSwinger?.id ?? null,
                            isFlank: i >= 1 && (i % 2 === 1),
                            flankSide: (i % 2 === 0) ? 1 : -1
                        }
                        : {
                            role: "POST_DEFEND",
                            targetSite: plantSite,
                            bombPos,
                            focusPos: bombPos,
                            markedPos: bombPos
                        };
                }
            }

            st.activeCall = {
                type: "ANTI_DEFUSE",
                targetSite: plantSite,
                markedPos: bombPos,
                focusPos: bombPos,
                sector: plantSite,
                bombSmoked,
                fullCommit,
                defuseElapsed,
                startedAt: st.defuseCallStart,
                lockUntil: world.gameTime + 1.0
            };
            st.directives = nextDirs;
            return;
        }

        st.defuseCallStart = null;
        const tLeaveClock = (world.livingCT || []).length === 0 ? 9.5 : (anyCTHasKit ? 4.4 : 8.8);
        if (!defuseCanSucceed || c4State.timer <= tLeaveClock) {
            st.activeCall = {
                type: "EXIT_BLAST",
                targetSite: plantSite === "A" ? "B" : "A",
                markedPos: null,
                focusPos: bombPos,
                sector: plantSite,
                startedAt: st.activeCall.type === "EXIT_BLAST" ? st.activeCall.startedAt : world.gameTime,
                lockUntil: 0
            };
            st.directives = {};
            return;
        }

        // Update binary AWP cluster memory (so bots avoid prevented AWP lanes automatically)
        evaluateTeamAWPCall("T", tBots);

        const siteCTThreats = markedList
            .filter(m => m && !isSectorRecentlyCleared("T", m.x, m.y, 135) && Math.hypot(m.x - bombPos.x, m.y - bombPos.y) <= 860)
            .sort((a, b) => Math.hypot(a.x - bombPos.x, a.y - bombPos.y) - Math.hypot(b.x - bombPos.x, b.y - bombPos.y));
        const threatPos = siteCTThreats[0] ? { x: siteCTThreats[0].x, y: siteCTThreats[0].y } : null;

        const plantRect = plantSite === "B" ? MAP.siteB : MAP.siteA;
        const ctEnteringSite = Boolean(
            threatPos &&
            ((plantRect && isInsideExpandedSite(threatPos.x, threatPos.y, plantRect)) ||
                Math.hypot(threatPos.x - bombPos.x, threatPos.y - bombPos.y) <= 260)
        );
        const isSilentClutchClock = !ctEnteringSite && (
            (tBots.length === 1 && c4State.timer <= 28.0) ||
            (tBots.length <= 2 && c4State.timer <= 21.0)
        );

        const sitePositionsCompromised = tBots.length >= 2 && c4State.timer > 10.5 && (
            tBots.some(b =>
                isInsideSmoke(b.x, b.y, 20) ||
                world.firePatches.some(f => f && f.life > 0.5 && Math.hypot(f.x - b.x, f.y - b.y) < f.radius + 75)
            ) ||
            (world.tacticalIntel?.deathZones?.T || []).some(dz =>
                !dz.cleared && world.gameTime < dz.expiresAt &&
                Math.hypot(dz.x - bombPos.x, dz.y - bombPos.y) <= 380 &&
                (world.gameTime - (dz.time || 0)) <= 4.0
            )
        );
        if (sitePositionsCompromised && (world.gameTime - (st.lastPostPivotAt || -99)) >= 6.5) {
            st.lastPostPivotAt = world.gameTime;
            st.postPivotToken = (st.postPivotToken || 0) + 1;
        }

        const postCallType = isSilentClutchClock ? "PLAY_TIME" : "POST_DEFEND";
        const nextDirs = {};
        for (let i = 0; i < tBots.length; i++) {
            nextDirs[tBots[i].id] = {
                role: isSilentClutchClock ? "POST_PLAY_TIME" : "POST_DEFEND",
                targetSite: plantSite,
                bombPos,
                focusPos: threatPos || bombPos,
                markedPos: threatPos,
                pivotToken: st.postPivotToken || 0
            };
        }

        st.activeCall = {
            type: postCallType,
            targetSite: plantSite,
            markedPos: threatPos,
            focusPos: threatPos || bombPos,
            sector: plantSite,
            startedAt: st.activeCall.type === postCallType ? st.activeCall.startedAt : world.gameTime,
            lockUntil: 0
        };
        st.directives = nextDirs;
        return;
    }

    // =========================================================================
    // STAGE 1: PRE-PLANT MACRO CALLER (PROTECT_CARRIER / PIVOT_RETREAT / ATTACK)
    // =========================================================================
    const roundElapsed = getRoundElapsed();
    const curTargetSite = T_STRATEGIES[world.currentTStrategyKey]?.targetSite || "A";
    const oppSite = curTargetSite === "A" ? "B" : "A";
    const allLivingT = (world.livingT || []).filter(t => t && !t.isDead);
    const allCTs = [world.player, ...(world.bots || [])].filter(e => e && e.team === "CT");
    const prevCall = st.activeCall || {};

    const carrier = (c4State.planter && !c4State.planter.isDead)
        ? c4State.planter
        : ((c4State.carrier && !c4State.carrier.isDead) ? c4State.carrier : null);
    const carrierActivelyPlanting = Boolean(
        (c4State.planter && !c4State.planter.isDead) ||
        carrier?.executePhase === "PLANT_LOCK"
    );
    const carrierNearA = Boolean(carrier && (
        isInsideExpandedSite(carrier.x, carrier.y, MAP.siteA) ||
        Math.hypot(MAP.siteA.safeSpot.x - carrier.x, MAP.siteA.safeSpot.y - carrier.y) <= 440
    ));
    const carrierNearB = Boolean(carrier && (
        isInsideExpandedSite(carrier.x, carrier.y, MAP.siteB) ||
        Math.hypot(MAP.siteB.safeSpot.x - carrier.x, MAP.siteB.safeSpot.y - carrier.y) <= 440
    ));
    const carrierPlantSite = carrierNearA ? "A" : (carrierNearB ? "B" : null);

    // 1. PROTECT_CARRIER: once carrier nears/enters a bombsite, whole squad secures the plant
    if (carrier && carrierPlantSite && allLivingT.length >= 2) {
        const plantRect = carrierPlantSite === "B" ? MAP.siteB : MAP.siteA;
        if (world.tDefaultState?.active) {
            world.tDefaultState.active = false;
            world.tDefaultState.released = true;
        }
        pincerState.phase = "SWING";
        pincerState.breachInitiated = true;

        const carrierThreat = markedList
            .filter(m => m && (
                Math.hypot(m.x - carrier.x, m.y - carrier.y) <= 540 ||
                isInsideExpandedSite(m.x, m.y, plantRect)
            ))
            .sort((a, b) => Math.hypot(a.x - carrier.x, a.y - carrier.y) - Math.hypot(b.x - carrier.x, b.y - carrier.y))[0] || null;

        st.activeCall = {
            type: "ATTACK",
            subCall: "PROTECT_CARRIER",
            attackMode: "PACK",
            targetSite: carrierPlantSite,
            markedPos: carrierThreat ? { x: carrierThreat.x, y: carrierThreat.y } : null,
            focusPos: carrierThreat ? { x: carrierThreat.x, y: carrierThreat.y } : null,
            carrierPos: { x: carrier.x, y: carrier.y },
            sector: carrierPlantSite,
            startedAt: prevCall.subCall === "PROTECT_CARRIER" ? prevCall.startedAt : world.gameTime,
            lockUntil: world.gameTime + 1.5
        };

        const nextDirs = {};
        for (let i = 0; i < tBots.length; i++) {
            const b = tBots[i];
            nextDirs[b.id] = (b === carrier || b.hasC4)
                ? {
                    role: "PLANT_PUSH",
                    targetSite: carrierPlantSite,
                    markedPos: carrierThreat ? { x: carrierThreat.x, y: carrierThreat.y } : null,
                    sector: carrierPlantSite
                }
                : {
                    role: "PROTECT_CARRIER",
                    targetSite: carrierPlantSite,
                    carrierPos: { x: carrier.x, y: carrier.y },
                    carrierPlanting: carrierActivelyPlanting,
                    threatPos: carrierThreat ? { x: carrierThreat.x, y: carrierThreat.y } : null,
                    sector: carrierPlantSite
                };
        }
        st.directives = nextDirs;
        return;
    }

    // Default Trap Core or Solo Clutch / <= 20s Clock Commit
    if (world.tDefaultState?.active || allLivingT.length <= 1 || matchState.roundTimer <= 20.0) {
        st.activeCall = {
            type: world.tDefaultState?.active ? "DEFAULT_PROBE" : "ATTACK",
            subCall: world.tDefaultState?.active ? "DEFAULT_PROBE" : "URGENT_PACK",
            attackMode: "PACK",
            targetSite: curTargetSite,
            markedPos: markedList[0] ? { x: markedList[0].x, y: markedList[0].y } : null,
            sector: markedList[0]?.sector || curTargetSite,
            startedAt: prevCall.startedAt || world.gameTime,
            lockUntil: 0
        };
        st.directives = {};
        return;
    }

    // 2. BINARY ANTI-AWP MACRO CALL (AWP_PINCH vs. PIVOT_RETREAT)
    const tAWPCall = evaluateTeamAWPCall("T", tBots);
    if (tAWPCall) {
        const awpBlocksCurrentPlan = tAWPCall.cluster.sector === curTargetSite ||
            tAWPCall.cluster.sector === "MID" ||
            (carrier && Math.hypot(tAWPCall.awpPos.x - carrier.x, tAWPCall.awpPos.y - carrier.y) <= 540);

        if (tAWPCall.mode === "AWP_ATTACK" && awpBlocksCurrentPlan) {
            const pinchEligible = tBots
                .filter(b => !b.hasC4 && b.getEquippedKey?.() !== "AWP" &&
                    Math.hypot(tAWPCall.awpPos.x - b.x, tAWPCall.awpPos.y - b.y) <= 880)
                .sort((a, b) => Math.hypot(tAWPCall.awpPos.x - a.x, tAWPCall.awpPos.y - a.y) - Math.hypot(tAWPCall.awpPos.x - b.x, tAWPCall.awpPos.y - b.y))
                .slice(0, Math.min(3, tBots.length));

            if (pinchEligible.length >= 2) {
                const nextDirs = {};
                const leadRef = pinchEligible[0];
                for (let i = 0; i < pinchEligible.length; i++) {
                    nextDirs[pinchEligible[i].id] = {
                        role: "AWP_PINCH",
                        awpPos: tAWPCall.awpPos,
                        focusPos: tAWPCall.awpPos,
                        markedPos: tAWPCall.awpPos,
                        clusterId: tAWPCall.cluster.id,
                        targetSite: curTargetSite,
                        attackPhase: tAWPCall.attackPhase,
                        boltWindowOpen: tAWPCall.boltWindowOpen,
                        leadId: leadRef?.id ?? null,
                        pinchSide: (i % 2 === 0) ? 1 : -1
                    };
                }
                for (let i = 0; i < tBots.length; i++) {
                    if (!nextDirs[tBots[i].id]) {
                        nextDirs[tBots[i].id] = {
                            role: "ATTACK_EXECUTE",
                            laneRole: "MAIN_PACK",
                            targetSite: curTargetSite,
                            focusPos: tAWPCall.awpPos,
                            markedPos: tAWPCall.awpPos,
                            leadId: leadRef?.id ?? null,
                            syncPhase: "GO",
                            sector: curTargetSite
                        };
                    }
                }
                st.activeCall = {
                    type: "ATTACK",
                    subCall: "AWP_PINCH",
                    attackMode: "SPLIT",
                    targetSite: curTargetSite,
                    markedPos: tAWPCall.awpPos,
                    focusPos: tAWPCall.awpPos,
                    sector: tAWPCall.cluster.sector,
                    startedAt: prevCall.subCall === "AWP_PINCH" ? prevCall.startedAt : world.gameTime,
                    lockUntil: world.gameTime + 2.4
                };
                st.directives = nextDirs;
                return;
            }
        }

        const clusterBlocksCurrentSite = tAWPCall.cluster.sector === curTargetSite || tAWPCall.cluster.sector === "MID";
        const canPivotOffAWP = clusterBlocksCurrentSite &&
            matchState.roundTimer > 25.0 &&
            !isTSquadOccupyingSite(curTargetSite) &&
            (world.gameTime - (world.lastTRotationTime || -99)) >= 5.5;
        if (canPivotOffAWP) {
            const safeSite = tAWPCall.cluster.sector === "MID"
                ? ((sectors.A?.count || 0) <= (sectors.B?.count || 0) ? "A" : "B")
                : (tAWPCall.cluster.sector === "A" ? "B" : "A");
            triggerTDisengageRetreat(tAWPCall.awpPos, tAWPCall.cluster.sector, safeSite);

            const nextDirs = {};
            const decoyCand = tBots.length >= 4
                ? tBots.find(b => !b.hasC4 && (b.health || 100) >= 70 &&
                    isPointInTacticalSector(b.x, b.y, tAWPCall.cluster.sector))
                : null;
            for (let i = 0; i < tBots.length; i++) {
                const b = tBots[i];
                const isDecoy = Boolean(decoyCand && b === decoyCand);
                nextDirs[b.id] = {
                    role: "PIVOT_ROTATE",
                    isPivotDecoy: isDecoy,
                    decoyUntil: isDecoy ? (world.gameTime + 2.0) : 0,
                    targetSite: safeSite,
                    markedPos: tAWPCall.awpPos,
                    focusPos: tAWPCall.awpPos,
                    sector: tAWPCall.cluster.sector
                };
            }
            st.activeCall = {
                type: "PIVOT_RETREAT",
                subCall: "AWP_PREVENT",
                attackMode: "PACK",
                targetSite: safeSite,
                markedPos: tAWPCall.awpPos,
                focusPos: tAWPCall.awpPos,
                sector: tAWPCall.cluster.sector,
                startedAt: world.gameTime,
                lockUntil: world.gameTime + 4.5
            };
            st.directives = nextDirs;
            return;
        }
    }

    // Hold active PIVOT_RETREAT lock cleanly (folding brief noise decoy into full rotation after 2s or chip dmg)
    if (prevCall.type === "PIVOT_RETREAT" && world.gameTime < (prevCall.lockUntil || 0)) {
        for (let i = 0; i < tBots.length; i++) {
            const b = tBots[i];
            const d = st.directives?.[b.id];
            if (d?.isPivotDecoy && (world.gameTime >= (d.decoyUntil || 0) || (b.health || 100) < 65)) {
                st.directives[b.id] = { ...d, isPivotDecoy: false, decoyUntil: 0 };
                b.tDisengageUntil = Math.max(b.tDisengageUntil || 0, world.gameTime + 2.5);
            }
        }
        return;
    }

    const ctAtCur = sectors[curTargetSite]?.count || 0;
    const ctAtOpp = sectors[oppSite]?.count || 0;

    // 3. MACRO PIVOT_RETREAT (Stacked / Utility-Walled / Stalled -> Rotate to Open Site)
    let retreatSec = null;
    let retreatPos = null;
    const canCallRetreat = roundElapsed >= 4.0 &&
        matchState.roundTimer > 25.0 &&
        !isTSquadOccupyingSite() &&
        (world.tAvoidNodes?.retreatsThisRound || 0) < 3 &&
        (world.gameTime - (world.lastTRotationTime || -99)) >= 5.5;

    if (canCallRetreat) {
        if (ctAtCur >= 2 && ctAtOpp === 0 && roundElapsed >= 7.5 &&
            !allCTs.some(c => c.isDead && isPointInTacticalSector(c.x, c.y, curTargetSite))) {
            retreatSec = curTargetSite;
            retreatPos = sectors[curTargetSite]?.focusPos || getCTPresenceCentroid(curTargetSite);
        } else {
            for (const secKey of ["MID", curTargetSite, oppSite]) {
                const rep = sectors[secKey];
                if (!rep || rep.count === 0 || !rep.focusPos) continue;
                const tsInSec = allLivingT.filter(t => isPointInTacticalSector(t.x, t.y, secKey));
                if (tsInSec.length === 0) continue;

                const ctDiedHere = allCTs.some(c => c.isDead && isPointInTacticalSector(c.x, c.y, secKey));
                if (ctDiedHere && rep.count < tsInSec.length) continue;

                const tCasualties = world.corpses.filter(c => c.team === "T" && isPointInTacticalSector(c.x, c.y, secKey)).length;
                const staleSec = world.tSectorStalemates?.timers?.[secKey] || 0;
                const badMatchup = rep.count >= 3 ||
                    (rep.count >= 2 && (rep.count >= tsInSec.length || rep.utilWall || tCasualties >= 1 || staleSec >= 4.6)) ||
                    (rep.count >= 1 && rep.hasAWP && tCasualties >= 1);

                if (badMatchup) {
                    retreatSec = secKey;
                    retreatPos = rep.focusPos;
                    break;
                }
            }
        }
    }

    if (retreatSec && retreatPos) {
        const nextSite = retreatSec === "MID"
            ? (sectors.A.count < sectors.B.count ? "A" : (sectors.B.count < sectors.A.count ? "B" : curTargetSite))
            : (retreatSec === "A" ? "B" : "A");

        triggerTDisengageRetreat(retreatPos, retreatSec, nextSite);

        const decoyBot = tBots.length >= 4
            ? tBots.find(b => !b.hasC4 && (b.health || 100) >= 70 &&
                (isPointInTacticalSector(b.x, b.y, retreatSec) || Math.hypot(retreatPos.x - b.x, retreatPos.y - b.y) <= 680))
            : null;

        const nextDirs = {};
        for (let i = 0; i < tBots.length; i++) {
            const b = tBots[i];
            const isDecoy = Boolean(decoyBot && b === decoyBot);
            nextDirs[b.id] = {
                role: "PIVOT_ROTATE",
                isPivotDecoy: isDecoy,
                decoyUntil: isDecoy ? (world.gameTime + 2.0) : 0,
                targetSite: nextSite,
                markedPos: retreatPos,
                focusPos: retreatPos,
                sector: retreatSec
            };
        }

        st.activeCall = {
            type: "PIVOT_RETREAT",
            subCall: decoyBot ? "DECOY_PIVOT" : "ROTATE",
            attackMode: "PACK",
            targetSite: nextSite,
            markedPos: retreatPos,
            focusPos: retreatPos,
            sector: retreatSec,
            startedAt: world.gameTime,
            lockUntil: world.gameTime + 4.5
        };
        st.directives = nextDirs;
        return;
    }

    // =========================================================================
    // 4. MACRO ATTACK (AREA + MAIN_PACK / FLANK PRONGS + TIMING SYNC BEAT ONLY)
    // =========================================================================
    const executeSite = curTargetSite;
    const execSiteRect = executeSite === "B" ? MAP.siteB : MAP.siteA;
    const rawProngs = T_ATTACK_PRONGS[executeSite] || T_ATTACK_PRONGS.A;
    const rankedProngs = rawProngs
        .map(p => ({ prong: p, score: scoreTProngCleanliness(p, executeSite, tBots) }))
        .sort((a, b) => b.score - a.score);

    const tCallStyle = world.tActiveTeamCall?.round === matchState.roundNumber ? world.tActiveTeamCall.callStyle : null;
    const keepPrevAttackProngs = prevCall.type === "ATTACK" &&
        prevCall.targetSite === executeSite &&
        prevCall.primaryProngId &&
        world.gameTime < (prevCall.prongLockUntil || 0);

    const primaryEntry = (keepPrevAttackProngs
        ? rankedProngs.find(r => r.prong.id === prevCall.primaryProngId && r.score > -180)
        : null) || rankedProngs[0];
    const primaryProng = primaryEntry.prong;

    const adjacentSecondary = rankedProngs.find(r =>
        r.prong.id !== primaryProng.id && !r.prong.usesMid && r.score > -120
    );
    const midSecondary = rankedProngs.find(r =>
        r.prong.id !== primaryProng.id && r.prong.usesMid && r.score > -120
    );
    const preferredSecondary = (tCallStyle === "MID_SPLIT" && midSecondary)
        ? midSecondary
        : (adjacentSecondary || midSecondary || null);

    const secondaryProng = (keepPrevAttackProngs && prevCall.secondaryProngId
        ? rankedProngs.find(r => r.prong.id === prevCall.secondaryProngId && r.prong.id !== primaryProng.id && r.score > -120)?.prong
        : null) || preferredSecondary?.prong || null;

    const primaryObstructed = primaryEntry.score < 85 || Boolean(sectors[executeSite]?.utilWall);
    const hasSplitReason = ctAtCur >= 1 || primaryObstructed || tCallStyle === "SYNC_PINCER" || tCallStyle === "MID_SPLIT";
    const prefersPackOnly = tCallStyle === "FLASH_FLOOD" ||
        matchState.roundTimer <= 26.0 ||
        isTSquadOccupyingSite(executeSite) ||
        world.gameTime < (world.tPostDropRegroupUntil || 0);
    const canSplit = Boolean(!prefersPackOnly && tBots.length >= 4 && secondaryProng && hasSplitReason);
    const attackMode = keepPrevAttackProngs
        ? (prevCall.attackMode === "SPLIT" && tBots.length >= 4 && secondaryProng ? "SPLIT" : "PACK")
        : (canSplit ? "SPLIT" : "PACK");

    // Assign & latch MAIN_PACK vs FLANK prong membership (carrier stays in MAIN_PACK with >= 2 escorts)
    const prongOfBot = {};
    let splitIds = new Set();
    if (attackMode === "SPLIT" && secondaryProng) {
        const targetSplitSize = tBots.length >= 5 ? 2 : 1;
        const prevSplitIds = (keepPrevAttackProngs && Array.isArray(prevCall.splitBotIds))
            ? prevCall.splitBotIds.filter(id => tBots.some(b => b.id === id && !b.hasC4))
            : [];
        if (prevSplitIds.length >= targetSplitSize) {
            splitIds = new Set(prevSplitIds.slice(0, targetSplitSize));
        } else {
            const nonCarriers = tBots
                .filter(b => !b.hasC4 && !prevSplitIds.includes(b.id))
                .sort((a, b) =>
                    (Math.hypot(secondaryProng.stagePos.x - a.x, secondaryProng.stagePos.y - a.y) - (a.squadGroup === "BRAVO" ? 180 : 0)) -
                    (Math.hypot(secondaryProng.stagePos.x - b.x, secondaryProng.stagePos.y - b.y) - (b.squadGroup === "BRAVO" ? 180 : 0))
                );
            splitIds = new Set([...prevSplitIds, ...nonCarriers.slice(0, targetSplitSize - prevSplitIds.length).map(b => b.id)]);
        }
        for (let i = 0; i < tBots.length; i++) {
            prongOfBot[tBots[i].id] = splitIds.has(tBots[i].id) ? secondaryProng : primaryProng;
        }
    } else {
        for (let i = 0; i < tBots.length; i++) {
            prongOfBot[tBots[i].id] = primaryProng;
        }
    }

    // Live threat + remembered danger info (passed as shared intel; each bot decides its own pre-aim, preshoot & utility)
    const siteThreat = markedList.find(m =>
        m && !isSectorRecentlyCleared("T", m.x, m.y, 130) &&
        (m.sector === executeSite ||
            (execSiteRect && Math.hypot(m.x - execSiteRect.safeSpot.x, m.y - execSiteRect.safeSpot.y) <= 520))
    ) || null;
    const focusPos = siteThreat ? { x: siteThreat.x, y: siteThreat.y } : (execSiteRect ? { ...execSiteRect.safeSpot } : primaryProng.watchPos);

    const refTBotForDanger = tBots[0] || { team: "T", x: primaryProng.stagePos.x, y: primaryProng.stagePos.y };
    const isNearActiveAttackProng = (x, y) => {
        if (getTSectorForPoint(x, y) === executeSite) return true;
        if (Math.hypot(x - primaryProng.stagePos.x, y - primaryProng.stagePos.y) <= 520 ||
            Math.hypot(x - primaryProng.watchPos.x, y - primaryProng.watchPos.y) <= 460) return true;
        if (secondaryProng && (
            Math.hypot(x - secondaryProng.stagePos.x, y - secondaryProng.stagePos.y) <= 480 ||
            Math.hypot(x - secondaryProng.watchPos.x, y - secondaryProng.watchPos.y) <= 420
        )) return true;
        if ((primaryProng.usesMid || secondaryProng?.usesMid) && getTSectorForPoint(x, y) === "MID") return true;
        return tBots.some(b => Math.hypot(x - b.x, y - b.y) <= 560);
    };
    const prongDangerZone = !siteThreat
        ? ((world.tacticalIntel?.killerHotzones?.T || [])
            .filter(hz => hz &&
                ((hz.kills || 0) >= 2 || (hz.lastKillRound || -99) >= (matchState.roundNumber - 2)) &&
                !isSpotTemporarilyCleared(hz) &&
                !isSectorRecentlyCleared("T", hz.x, hz.y, 130) &&
                isNearActiveAttackProng(hz.x, hz.y))
            .sort((a, b) => ((b.lastKillRound || 0) * 3 + (b.kills || 0) * 5) - ((a.lastKillRound || 0) * 3 + (a.kills || 0) * 5))[0] ||
            getPersistentDangerSpotsForBot(refTBotForDanger, "PRE_PLANT", 2400)
                .filter(sd => !isSectorRecentlyCleared("T", sd.x, sd.y, 135) && isNearActiveAttackProng(sd.x, sd.y))
                .sort((a, b) => (b.count || 0) - (a.count || 0))[0] || null)
        : null;
    const rememberedDangerPos = prongDangerZone
        ? { x: prongDangerZone.x, y: prongDangerZone.y, kills: prongDangerZone.kills || prongDangerZone.count || 1 }
        : null;

    // Shared Timing Sync Beat + Real Tempo Variation (Instant Flash Flood vs. Danger Pause vs. Fake-and-Hit Delay)
    const activeFakeBotId = (world.tActiveTeamCall?.round === matchState.roundNumber &&
        world.tActiveTeamCall.callStyle === "FAKE_AND_HIT" &&
        roundElapsed < 14.5 &&
        tBots.length >= 3)
        ? world.tActiveTeamCall.fakeBotId
        : null;

    const anyTInSiteOrFighting = tBots.some(b =>
        b.id !== activeFakeBotId && (
            (execSiteRect && isInsideExpandedSite(b.x, b.y, execSiteRect)) ||
            Boolean(b.targetEnemy && !b.targetEnemy.isDead) ||
            Boolean(b.lastHitBy && !b.lastHitBy.isDead && (world.gameTime - (b.lastHitTime || -99)) < 1.2)
        )
    );
    const flashPoppingNow = (world.teamUtilityReservations || []).some(r =>
        r && r.team === "T" && r.type === "FLASH" &&
        Math.hypot(r.x - focusPos.x, r.y - focusPos.y) <= 540 &&
        world.gameTime >= ((r.detonateAt || r.expiresAt) - 0.14) &&
        world.gameTime <= ((r.detonateAt || r.expiresAt) + 1.65)
    );

    const p1Bots = tBots.filter(b => b.id !== activeFakeBotId && prongOfBot[b.id] === primaryProng);
    const p2Bots = secondaryProng ? tBots.filter(b => b.id !== activeFakeBotId && prongOfBot[b.id] === secondaryProng) : [];
    const p1NearStage = p1Bots.some(b => Math.hypot(primaryProng.stagePos.x - b.x, primaryProng.stagePos.y - b.y) <= 230);
    const p2NearStage = p2Bots.length === 0 || p2Bots.some(b => Math.hypot(secondaryProng.stagePos.x - b.x, secondaryProng.stagePos.y - b.y) <= 250);

    const wantsTempoPause = Boolean(
        !isTSquadOccupyingSite(executeSite) &&
        matchState.roundTimer > 28.0 &&
        tCallStyle !== "FLASH_FLOOD" &&
        (activeFakeBotId || rememberedDangerPos || tCallStyle === "LURK_SPLIT")
    );
    const tempoSeed = Math.abs(Math.sin((matchState.roundNumber || 1) * 23.1 + executeSite.charCodeAt(0) * 3.7));
    const stagePauseLimit = activeFakeBotId
        ? 4.6
        : (rememberedDangerPos
            ? (2.4 + tempoSeed * 2.2)
            : (tCallStyle === "LURK_SPLIT" ? (2.8 + tempoSeed * 2.0) : (1.85 + tempoSeed * 1.4)));

    let syncStartedAt = (prevCall.type === "ATTACK" && prevCall.targetSite === executeSite)
        ? (prevCall.syncStartedAt || null)
        : null;
    const stageTriggerMet = attackMode === "SPLIT" ? (p1NearStage || p2NearStage) : p1NearStage;
    if ((attackMode === "SPLIT" || wantsTempoPause) && stageTriggerMet && !syncStartedAt) {
        syncStartedAt = world.gameTime;
    }
    const syncElapsed = syncStartedAt ? (world.gameTime - syncStartedAt) : 0;
    const bothProngsReadyNoHold = !wantsTempoPause && attackMode === "SPLIT" && p1NearStage && p2NearStage;
    const syncCommitted = Boolean(
        (prevCall.syncCommitted && prevCall.targetSite === executeSite) ||
        (attackMode !== "SPLIT" && !wantsTempoPause) ||
        anyTInSiteOrFighting ||
        flashPoppingNow ||
        matchState.roundTimer <= 26.0 ||
        bothProngsReadyNoHold ||
        (syncStartedAt !== null && syncElapsed >= stagePauseLimit)
    );
    const syncPhase = syncCommitted ? "GO" : "STAGING";

    const packLeaders = {};
    for (const prong of [primaryProng, secondaryProng].filter(Boolean)) {
        const members = tBots.filter(b => b.id !== activeFakeBotId && prongOfBot[b.id] === prong);
        const lead = members.find(b => !b.hasC4 && b.archetype === "ENTRY") ||
            members.find(b => !b.hasC4) || members[0] || null;
        if (lead) packLeaders[prong.id] = lead;
    }

    const nextDirs = {};
    for (let i = 0; i < tBots.length; i++) {
        const b = tBots[i];
        // Leave fakeBotId free so 6G's FAKE_AND_HIT noise decoy executes on the opposite site
        if (activeFakeBotId && b.id === activeFakeBotId && !b.hasC4) continue;
        const myProng = prongOfBot[b.id];
        const isFlankProng = Boolean(secondaryProng && myProng.id === secondaryProng.id);
        const distToStage = Math.hypot(myProng.stagePos.x - b.x, myProng.stagePos.y - b.y);
        const wasStaging = st.directives?.[b.id]?.role === "ATTACK_STAGE";
        const shouldHoldStage = (attackMode === "SPLIT" || wantsTempoPause) && syncPhase === "STAGING" && distToStage <= (wasStaging ? 235 : 190);

        nextDirs[b.id] = {
            role: shouldHoldStage ? "ATTACK_STAGE" : "ATTACK_EXECUTE",
            laneRole: isFlankProng ? "FLANK" : "MAIN_PACK",
            syncPhase,
            targetSite: executeSite,
            focusPos,
            markedPos: siteThreat ? { x: siteThreat.x, y: siteThreat.y } : null,
            rememberedDangerPos,
            prongId: myProng.id,
            prongLanes: myProng.lanes,
            stagePos: myProng.stagePos,
            watchPos: myProng.watchPos,
            cutoffPos: myProng.cutoffSmoke,
            leadId: packLeaders[myProng.id]?.id ?? null,
            attackMode,
            sector: executeSite
        };
    }

    recordPersistentPathUsage("T", "PRONG", primaryProng.id);
    if (attackMode === "SPLIT" && secondaryProng) {
        recordPersistentPathUsage("T", "PRONG", secondaryProng.id);
    }

    st.activeCall = {
        type: "ATTACK",
        subCall: attackMode === "SPLIT" ? (syncCommitted ? "SPLIT_GO" : "SPLIT_STAGE") : "PACK_ATTACK",
        attackMode,
        syncPhase,
        targetSite: executeSite,
        primaryProngId: primaryProng.id,
        secondaryProngId: attackMode === "SPLIT" && secondaryProng ? secondaryProng.id : null,
        splitBotIds: Array.from(splitIds),
        syncStartedAt,
        syncCommitted,
        markedPos: siteThreat ? { x: siteThreat.x, y: siteThreat.y } : null,
        rememberedDangerPos,
        focusPos,
        sector: executeSite,
        startedAt: (prevCall.type === "ATTACK" && prevCall.targetSite === executeSite) ? prevCall.startedAt : world.gameTime,
        prongLockUntil: keepPrevAttackProngs ? prevCall.prongLockUntil : (world.gameTime + 4.5),
        lockUntil: 0
    };
    st.directives = nextDirs;
}

export function getTCallerDirective(bot) {
    if (!bot || !bot.isBot || bot.team !== "T") return null;
    const st = world.tCallerState;
    if (!st || st.round !== matchState.roundNumber || !st.directives) return null;
    return st.directives[bot.id] || null;
}

export function getTMarkedThreats() {
    const st = world.tCallerState;
    if (!st || st.round !== matchState.roundNumber || !Array.isArray(st.markedThreats)) return [];
    return st.markedThreats.filter(m => m && world.gameTime < m.expiresAt);
}

function trackPlayerTacticalPathAndPositions() {
    if (world.gameMode === "PRACTICE" || matchState.roundPhase !== "COMBAT") return;
    const p = world.player;
    if (!p || p.isDead) return;
    const now = world.gameTime;
    if (now < (world._nextPlayerPathSampleAt || 0)) return;
    world._nextPlayerPathSampleAt = now + 0.25;

    const team = p.team;
    const inSpawn = isNearSpawn(p.x, p.y);

    if (!c4State.isPlanted) {
        // 1. Pre-plant T & CT pathing: map live position onto TACTICAL_NAV_GRAPH
        let bestNodeId = null;
        let bestNodeDist = 150;
        for (const id in TACTICAL_NAV_GRAPH) {
            const n = TACTICAL_NAV_GRAPH[id];
            const d = Math.hypot(n.x - p.x, n.y - p.y);
            if (d < bestNodeDist && getMapLineOfSight(p.x, p.y, n.x, n.y)) {
                bestNodeDist = d;
                bestNodeId = id;
            }
        }
        if (bestNodeId) {
            recordPlayerPathObservation(team, "NODE", bestNodeId);
        }

        // 2. Pre-plant T attack prong recognition
        if (team === "T" && !inSpawn) {
            const lane = getLaneTagForPoint(p.x, p.y);
            for (const siteKey of ["A", "B"]) {
                const prongs = T_ATTACK_PRONGS[siteKey] || [];
                for (let i = 0; i < prongs.length; i++) {
                    const pr = prongs[i];
                    if (pr.lanes.includes(lane) && Math.hypot(pr.stagePos.x - p.x, pr.stagePos.y - p.y) <= 280) {
                        recordPlayerPathObservation("T", "PRONG", pr.id);
                    }
                }
            }
        }
    } else if (team === "CT") {
        // 3. Post-plant CT retake portal & off-sight staging corner recognition
        const siteKey = c4State.plantSite === "B" ? "B" : "A";
        const siteRect = siteKey === "B" ? MAP.siteB : MAP.siteA;
        const portals = SITE_RETAKE_PORTALS[siteKey] || [];
        const pSpeed = Math.hypot(p.vx || 0, p.vy || 0);

        for (let i = 0; i < portals.length; i++) {
            const pr = portals[i];
            const nearEntry = Math.hypot(pr.entryPos.x - p.x, pr.entryPos.y - p.y) <= 145;
            const nearStage = pr.preferredStagePos && Math.hypot(pr.preferredStagePos.x - p.x, pr.preferredStagePos.y - p.y) <= 155;
            const nearVia = pr.viaPos && Math.hypot(pr.viaPos.x - p.x, pr.viaPos.y - p.y) <= 145;
            if (nearEntry || nearStage || nearVia) {
                recordPlayerPathObservation("CT", "PORTAL", pr.name);
            }
            if (nearStage && pSpeed < 45 && !isInsideExpandedSite(p.x, p.y, siteRect) &&
                !getMapLineOfSight(p.x, p.y, c4State.plantX, c4State.plantY)) {
                recordPlayerRetakeStageObservation(pr.name, p.x, p.y, p.health || 100);
            }
        }
    }

    // 4. Non-lethal effective positioning (both sides, pre-plant & post-plant)
    const pSpeedNow = Math.hypot(p.vx || 0, p.vy || 0);
    if (!inSpawn && pSpeedNow < 45 && !checkWallCollision(p.x, p.y, 20)) {
        const hitPt = getRayObstacleEndpoint(p.x, p.y, p.angle || 0, 720);
        const sightDist = Math.hypot(hitPt.x - p.x, hitPt.y - p.y);
        if (sightDist >= 150) {
            recordPlayerHoldObservation(p, c4State.isPlanted ? "POST_PLANT" : "PRE_PLANT", sightDist);
        }
    }
}

export function assignSquadTacticalOrders() {
    if (!world.tacticalIntel) return;
    syncEvolutionRoundState();
    trackPlayerTacticalPathAndPositions();
    updateUtilityPurposeLearning();
    applyDoomCTOpeningAllocation();
    updateCTCallerSystem();
    updateTCallerSystem();

    for (const team of ["CT", "T"]) {
        const aliveTeam = team === "CT" ? world.livingCT : world.livingT;
        const teamOrders = world.tacticalIntel.squadOrders[team] || {};
        const aliveBots = aliveTeam.filter(b => {
            if (!b || !b.isBot || b.isDead) return false;
            if (b.oppositeSitePushActive) {
                b.tacticalOrder = null;
                delete teamOrders[b.id];
                return false;
            }
            return true;
        });

        // 1vX Clutch Mode: clear multi-bot roles so the last survivor plays self-reliantly
        if (aliveTeam.length <= 1) {
            aliveBots.forEach(b => {
                b.tacticalOrder = null;
                delete teamOrders[b.id];
            });
            world.tacticalIntel.squadOrders[team] = teamOrders;
            continue;
        }

        const scheduler = createOrderScheduler(aliveBots, aliveTeam.length, teamOrders);
        const objectiveLocked = assignObjectiveOrders(team, scheduler);

        if (!objectiveLocked) {
            // Only assign background coordinator orders to bots not currently holding an active Caller directive
            const callerDirs = team === "CT"
                ? (world.ctCallerState?.round === matchState.roundNumber ? world.ctCallerState.directives : null)
                : (world.tCallerState?.round === matchState.roundNumber ? world.tCallerState.directives : null);
            const hasFreeUncommandedBots = aliveBots.some(b => {
                const r = callerDirs?.[b.id]?.role;
                return !r || r === "ANCHOR_HOLD";
            });

            assignAWPOrders(team, scheduler);
            if (hasFreeUncommandedBots) {
                const pivotedForDeadArea = team === "T" && assignTSuperDeadAreaOrders(aliveBots, scheduler);
                if (!pivotedForDeadArea) {
                    assignSuspicionOrders(team, scheduler);
                    assignPredictedCutoffOrders(team, scheduler);
                }
            }
        }
        world.tacticalIntel.squadOrders[team] = teamOrders;
    }
}

/* ==========================================================================
   C4 RETRIEVER, DEFUSER & CT RETAKE MACRO
   ========================================================================== */
export function updateDesignatedRetriever() {
    if (!c4State.isDropped) {
        c4State.c4Retriever = null;
        return;
    }

    const aliveTs = world.livingT.filter(t => t && !t.isDead);
    if (aliveTs.length === 0) {
        c4State.c4Retriever = null;
        return;
    }

    if (c4State.c4Retriever && (c4State.c4Retriever.isDead || c4State.c4Retriever.team !== "T")) {
        c4State.c4Retriever = null;
    }

    const playerRightOnBomb = world.player && !world.player.isDead && world.player.team === "T" &&
        Math.hypot(c4State.dropX - world.player.x, c4State.dropY - world.player.y) <= 130;
    const tBots = aliveTs.filter(t => t.isBot);
    const retrieverPool = (!playerRightOnBomb && tBots.length > 0) ? tBots : aliveTs;

    const sorted = retrieverPool.slice().sort(
        (a, b) => Math.hypot(c4State.dropX - a.x, c4State.dropY - a.y) - Math.hypot(c4State.dropX - b.x, c4State.dropY - b.y)
    );
    const closestT = sorted[0];

    if (!c4State.c4Retriever) {
        c4State.c4Retriever = closestT;
        return;
    }

    const curDist = Math.hypot(c4State.dropX - c4State.c4Retriever.x, c4State.dropY - c4State.c4Retriever.y);
    const bestDist = Math.hypot(c4State.dropX - closestT.x, c4State.dropY - closestT.y);
    if (closestT !== c4State.c4Retriever && bestDist + 140 < curDist) {
        c4State.c4Retriever = closestT;
    }
}

export function updateDesignatedDefuser() {
    if (!c4State.isPlanted) {
        c4State.designatedDefuser = null;
        c4State.isBeingDefused = false;
        return;
    }

    if (world.player && !world.player.isDead && world.player.team === "CT" &&
        c4State.designatedDefuser === world.player && c4State.isBeingDefused) {
        return;
    }

    const current = c4State.designatedDefuser;
    if (current && current.isBot && !current.isDead && current.team === "CT") {
        const isHoldingBait = current.fakeDefuseBaitUntil && world.gameTime < current.fakeDefuseBaitUntil;
        const isContinuingFakes = current.startedFakeSequence &&
            (current.fakeDefusesRemaining || 0) > 0 &&
            !current.targetEnemy &&
            Math.hypot(c4State.plantX - current.x, c4State.plantY - current.y) < 260;
        if (current.isDefusing || isHoldingBait || isContinuingFakes) {
            return;
        }
    }

    const ctBots = world.livingCT.filter(c => c && c.isBot && !c.isDead);
    if (ctBots.length === 0) {
        if (c4State.designatedDefuser !== world.player) {
            c4State.designatedDefuser = null;
        }
        return;
    }

    let bestBot = null;
    let bestScore = Infinity;

    for (const ct of ctBots) {
        const dist = Math.hypot(c4State.plantX - ct.x, c4State.plantY - ct.y);
        const kitBonus = ct.hasDefuseKit ? (c4State.timer <= 18.0 ? -1400 : -650) : 0;
        const hpBonus = -(ct.health || 100) * 0.6;
        const score = dist + kitBonus + hpBonus;

        if (score < bestScore) {
            bestScore = score;
            bestBot = ct;
        }
    }

    c4State.designatedDefuser = bestBot;
}

/* ==========================================================================
   CT POST-PLANT HOLD MEMORY (SYMMETRIC TO T RETAKE MEMORY — BOTH SITES + CHOKES)
   ========================================================================== */
const CT_POST_PLANT_HOLD_ZONES = {
    A: [
        { id: "A_SITE_BACK",     choke: { x: 2220, y: 175 }, isOffSite: false, zone: { minX: 2110, maxX: 2420, minY: 40,  maxY: 280 } },
        { id: "A_SITE_DEFAULT",  choke: { x: 2050, y: 135 }, isOffSite: false, zone: { minX: 1840, maxX: 2109, minY: 40,  maxY: 360 } },
        { id: "A_SHORT_CUBBY",   choke: { x: 2038, y: 505 }, isOffSite: false, zone: { minX: 1820, maxX: 2120, minY: 361, maxY: 620 } },
        { id: "A_SHORT_CATWALK", choke: { x: 1715, y: 542 }, isOffSite: true,  zone: { minX: 1320, maxX: 1819, minY: 400, maxY: 760 } },
        { id: "A_LONG_PIT",      choke: { x: 1520, y: 180 }, isOffSite: true,  zone: { minX: 1080, maxX: 1839, minY: 40,  maxY: 399 } },
        { id: "A_CT_RAMP",       choke: { x: 2225, y: 420 }, isOffSite: true,  zone: { minX: 2121, maxX: 2520, minY: 281, maxY: 780 } }
    ],
    B: [
        { id: "B_SITE_CUBBY",    choke: { x: 2486, y: 1895 }, isOffSite: false, zone: { minX: 2340, maxX: 2560, minY: 1740, maxY: 1960 } },
        { id: "B_SITE_EAST",     choke: { x: 2464, y: 1680 }, isOffSite: false, zone: { minX: 2340, maxX: 2560, minY: 1480, maxY: 1739 } },
        { id: "B_SITE_DEFAULT",  choke: { x: 2210, y: 1760 }, isOffSite: false, zone: { minX: 2090, maxX: 2339, minY: 1580, maxY: 1960 } },
        { id: "B_DOORS_INSIDE",  choke: { x: 2245, y: 1495 }, isOffSite: false, zone: { minX: 2100, maxX: 2480, minY: 1260, maxY: 1579 } },
        { id: "B_MAZE_TOP",      choke: { x: 2040, y: 1561 }, isOffSite: true,  zone: { minX: 1560, maxX: 2099, minY: 1430, maxY: 1635 } },
        { id: "B_MAZE_MID",      choke: { x: 2050, y: 1712 }, isOffSite: true,  zone: { minX: 1560, maxX: 2089, minY: 1636, maxY: 1795 } },
        { id: "B_MAZE_BOT",      choke: { x: 2050, y: 1877 }, isOffSite: true,  zone: { minX: 1560, maxX: 2089, minY: 1796, maxY: 1960 } },
        { id: "B_CONNECTOR",     choke: { x: 1733, y: 1420 }, isOffSite: true,  zone: { minX: 1380, maxX: 1850, minY: 1120, maxY: 1429 } }
    ]
};

function ensureCTPostPlantHoldMemory() {
    const curHalf = (matchState.roundNumber || 1) >= 16 ? 2 : 1;
    if (!world.ctPostPlantHoldMemory ||
        world.ctPostPlantHoldMemory.seed !== world.matchSeed ||
        world.ctPostPlantHoldMemory.half !== curHalf) {
        const zones = { A: {}, B: {} };
        const spots = { A: [], B: [] };
        for (const site of ["A", "B"]) {
            const persisted = getPersistentPostPlantMemory("CT_HOLD", site);
            for (let i = 0; i < CT_POST_PLANT_HOLD_ZONES[site].length; i++) {
                const z = CT_POST_PLANT_HOLD_ZONES[site][i];
                const savedZone = persisted?.zones?.[z.id];
                zones[site][z.id] = {
                    id: z.id,
                    choke: z.choke,
                    isOffSite: Boolean(z.isOffSite),
                    heat: savedZone ? Math.min(3.5, (savedZone.heat || 0) * 0.65) : 0,
                    lastPos: savedZone?.lastPos ? { ...savedZone.lastPos } : null,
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
                        zoneId: sp.zoneId || null,
                        isOffSite: Boolean(sp.isOffSite),
                        round: (matchState.roundNumber || 1) - 1,
                        time: -99,
                        clearedUntil: 0
                    }));
            }
        }
        world.ctPostPlantHoldMemory = {
            seed: world.matchSeed,
            half: curHalf,
            round: matchState.roundNumber,
            zones,
            spots,
            sourceCooldowns: {}
        };
    }

    const mem = world.ctPostPlantHoldMemory;
    if (mem.round !== matchState.roundNumber) {
        mem.round = matchState.roundNumber;
        mem.sourceCooldowns = {};
        for (const site of ["A", "B"]) {
            for (const id in mem.zones[site]) {
                mem.zones[site][id].heat = Math.max(0, mem.zones[site][id].heat * 0.74);
            }
            mem.spots[site] = mem.spots[site]
                .map(sp => ({ ...sp, weight: sp.weight * 0.68, clearedUntil: 0 }))
                .filter(sp => sp.weight >= 0.65 && (matchState.roundNumber - sp.round) <= 4);
        }
    }
    return mem;
}

// Records every post-plant T sighting, sound, distress call, AWP nest & retake kill for the planted site
export function updateCTPostPlantHoldMemory() {
    if (world.gameMode === "PRACTICE") return;
    if (world._lastCTHoldMemTick === world.gameTime) return;
    world._lastCTHoldMemTick = world.gameTime;

    const mem = ensureCTPostPlantHoldMemory();
    if (!c4State.isPlanted) return;

    const siteKey = c4State.plantSite === "B" ? "B" : "A";
    const zoneDefs = CT_POST_PLANT_HOLD_ZONES[siteKey] || [];
    const siteZones = mem.zones[siteKey];
    const siteSpots = mem.spots[siteKey];

    const recordHoldCue = (x, y, weight, sourceKey, cooldownSec = 2.4) => {
        if (!Number.isFinite(x) || !Number.isFinite(y)) return;
        if (Math.hypot(x - c4State.plantX, y - c4State.plantY) > 1150) return;
        if (world.gameTime < (mem.sourceCooldowns[sourceKey] || 0)) return;
        mem.sourceCooldowns[sourceKey] = world.gameTime + cooldownSec;

        let matchedZone = zoneDefs.find(z =>
            x >= z.zone.minX && x <= z.zone.maxX && y >= z.zone.minY && y <= z.zone.maxY
        );
        if (!matchedZone && zoneDefs.length > 0) {
            matchedZone = zoneDefs.slice().sort((a, b) =>
                Math.hypot(a.choke.x - x, a.choke.y - y) - Math.hypot(b.choke.x - x, b.choke.y - y)
            )[0];
        }

        const zoneId = matchedZone ? matchedZone.id : null;
        const isOffSite = Boolean(matchedZone?.isOffSite);
        if (zoneId && siteZones[zoneId]) {
            const zt = siteZones[zoneId];
            zt.heat = Math.min(6.0, zt.heat + weight);
            zt.lastPos = { x, y };
            zt.lastSeenAt = world.gameTime;
            zt.lastRound = matchState.roundNumber;
        }

        const existing = siteSpots.find(s => Math.hypot(s.x - x, s.y - y) < 110);
        if (existing) {
            existing.x = existing.x * 0.45 + x * 0.55;
            existing.y = existing.y * 0.45 + y * 0.55;
            existing.weight = Math.min(6.0, existing.weight + weight);
            existing.zoneId = zoneId || existing.zoneId;
            existing.isOffSite = isOffSite;
            existing.round = matchState.roundNumber;
            existing.time = world.gameTime;
            existing.clearedUntil = 0;
        } else {
            siteSpots.push({
                x,
                y,
                weight: Math.min(6.0, weight),
                zoneId,
                isOffSite,
                round: matchState.roundNumber,
                time: world.gameTime,
                clearedUntil: 0
            });
            if (siteSpots.length > 12) {
                siteSpots.sort((a, b) => b.weight - a.weight);
                siteSpots.length = 12;
            }
        }
        savePersistentPostPlantMemory("CT_HOLD", siteKey, siteZones, siteSpots);
    };

    // 1. Live visual T sightings shared by CT teammates
    for (const id in (world.sharedEnemyIntelCT || {})) {
        const intel = world.sharedEnemyIntelCT[id];
        if (intel && intel.enemy && !intel.enemy.isDead && !intel.isSpotCleared && (world.gameTime - intel.time) <= 3.0) {
            recordHoldCue(intel.x, intel.y, 1.5, `vis_${id}`, 2.5);
        }
    }

    // 2. Footsteps & gunfire heard by any living CT
    const livingCTs = world.livingCT || [];
    for (let i = 0; i < livingCTs.length; i++) {
        const mate = livingCTs[i];
        if (!mate || mate.isDead || !mate.lastHeardSound) continue;
        const s = mate.lastHeardSound;
        if ((world.gameTime - s.time) > 2.8) continue;
        if (s.shooter && (s.shooter.isDead || s.shooter.team === "CT")) continue;
        const isGun = s.type === "firing_trace" || s.type === "visual";
        recordHoldCue(s.x, s.y, isGun ? 1.2 : 0.85, `snd_${mate.id}_${Math.round(s.time * 2)}`, 2.0);
    }

    // 3. CT squad distress calls during retake fights
    for (let i = 0; i < (world.squadHelpSignals || []).length; i++) {
        const sig = world.squadHelpSignals[i];
        if (!sig || sig.team !== "CT" || (world.gameTime - sig.time) > 3.0) continue;
        if (sig.targetEnemy && sig.targetEnemy.isDead) continue;
        const pos = sig.approxPos || sig.enemyPos;
        if (pos) recordHoldCue(pos.x, pos.y, 1.5, `sig_${Math.round(sig.time * 10)}_${sig.victim?.id || 0}`, 2.5);
    }

    // 4. Current-round T killer hotzones & active AWP nests near the planted site
    (world.tacticalIntel?.killerHotzones?.CT || []).forEach(hz => {
        if (hz.lastKillRound === matchState.roundNumber &&
            Math.hypot(hz.x - c4State.plantX, hz.y - c4State.plantY) <= 1050) {
            recordHoldCue(hz.x, hz.y, 2.0, `hz_${hz.id}_${hz.kills}`, 6.0);
        }
    });
    (world.tacticalIntel?.deducedAWPNests?.CT || []).forEach(n => {
        if (n && world.gameTime < n.expiresAt &&
            Math.hypot(n.x - c4State.plantX, n.y - c4State.plantY) <= 1150) {
            recordHoldCue(n.x, n.y, 1.8, `awp_${Math.round(n.x / 80)}_${Math.round(n.y / 80)}`, 4.0);
        }
    });

    // Auto-clear remembered spots once a living CT's vision cone sweeps them empty
    const livingTs = world.livingT || [];
    for (let i = 0; i < siteSpots.length; i++) {
        const sp = siteSpots[i];
        if (world.gameTime < (sp.clearedUntil || 0)) continue;
        if (sp.round === matchState.roundNumber && (world.gameTime - sp.time) < 1.5) continue;

        const tPresent = livingTs.some(t => t && !t.isDead && Math.hypot(t.x - sp.x, t.y - sp.y) < 145);
        if (tPresent) continue;

        const seenEmpty = livingCTs.some(c =>
            c && !c.isDead &&
            Math.hypot(c.x - sp.x, c.y - sp.y) <= 520 &&
            isPointVisibleToBot(c, sp.x, sp.y)
        );
        if (seenEmpty) {
            sp.clearedUntil = world.gameTime + 8.0;
            recordClearedSector("CT", sp.x, sp.y, 6.0);
        }
    }
}

export function getCTPostPlantRememberedSpots(bot, siteKey, maxBombDist = 950) {
    if (!c4State.isPlanted) return [];
    const mem = ensureCTPostPlantHoldMemory();
    const key = siteKey === "B" ? "B" : "A";
    const results = [];

    const addSpot = (x, y, weight, isOffSite, zoneId) => {
        if (!Number.isFinite(x) || !Number.isFinite(y)) return;
        if (Math.hypot(x - c4State.plantX, y - c4State.plantY) > maxBombDist) return;
        if (isSectorRecentlyCleared("CT", x, y, 135)) return;
        const existing = results.find(r => Math.hypot(r.x - x, r.y - y) < 100);
        if (existing) {
            if (weight > existing.weight) existing.weight = weight;
            return;
        }
        const cp = bot ? getEvoSpotCounterplay(bot, x, y) : null;
        results.push({ x, y, weight, isOffSite: Boolean(isOffSite), zoneId: zoneId || null, counterplay: cp });
    };

    const spots = mem.spots[key] || [];
    for (let i = 0; i < spots.length; i++) {
        const sp = spots[i];
        if (world.gameTime < (sp.clearedUntil || 0)) continue;
        const mult = sp.round === matchState.roundNumber ? 1.45 : 0.90;
        addSpot(sp.x, sp.y, sp.weight * mult, sp.isOffSite, sp.zoneId);
    }

    const zones = mem.zones[key] || {};
    for (const id in zones) {
        const z = zones[id];
        if (!z || z.heat < 0.85) continue;
        const pt = (z.lastPos && z.lastRound === matchState.roundNumber) ? z.lastPos : z.choke;
        addSpot(pt.x, pt.y, z.heat, z.isOffSite, z.id);
    }

    // Blend in DOOM's cross-match player repeat kill angle if near this bombsite
    const evoHot = bot ? getEvolvedHotAngleTarget(bot, 840, null) : null;
    if (evoHot && Math.hypot(evoHot.x - c4State.plantX, evoHot.y - c4State.plantY) <= maxBombDist) {
        const siteRect = key === "B" ? MAP.siteB : MAP.siteA;
        addSpot(evoHot.x, evoHot.y, 1.5 + (evoHot.count || 1) * 0.45, !isInsideExpandedSite(evoHot.x, evoHot.y, siteRect), "EVO_HOT");
    }

    results.sort((a, b) => b.weight - a.weight);
    return results;
}

// Pre-aims the hottest remembered T post-plant angle visible from a CT's staging or entry doorway
export function getCTRetakePreAimTarget(bot, siteKey, refPos, baseWatchAngle = null) {
    if (!bot || bot.team !== "CT" || !c4State.isPlanted) return null;

    const cache = bot._ctRetakePreAimCache;
    if (cache && cache.siteKey === siteKey && world.gameTime < cache.until &&
        Math.hypot(cache.refX - refPos.x, cache.refY - refPos.y) < 28) {
        return cache.target;
    }

    const candidates = getCTPostPlantRememberedSpots(bot, siteKey, 950);
    const sixthSenseLive = (apocalypseState.sixthSenseUntilByTeam?.CT || 0) > world.gameTime;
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

        if (!sixthSenseLive && (isInsideSmoke(aimPt.x, aimPt.y, 12) || !getLineOfSight(refPos.x, refPos.y, aimPt.x, aimPt.y))) {
            continue;
        }

        const aimAngle = Math.atan2(aimPt.y - refPos.y, aimPt.x - refPos.x);
        const angDiff = baseWatchAngle !== null ? Math.abs(normalizeAngle(aimAngle - baseWatchAngle)) : 0;
        if (baseWatchAngle !== null && angDiff > (115 * Math.PI / 180)) continue;

        const score = c.weight * 65 + (hasDirectLOS ? 35 : 15) - dist * 0.08 - angDiff * 30;
        if (score > bestScore) {
            bestScore = score;
            bestTarget = { x: aimPt.x, y: aimPt.y, aimAngle, isCornerSeam, zoneId: c.zoneId, score };
        }
    }

    bot._ctRetakePreAimCache = { siteKey, refX: refPos.x, refY: refPos.y, target: bestTarget, until: world.gameTime + 0.45 };
    return bestTarget;
}

// Picks the next uncleared remembered T post-plant angle (site or nearby choke) before falling back to static pockets
export function getNextCTRetakeClearTarget(bot, siteKey) {
    if (!bot || !c4State.isPlanted) return null;
    const key = siteKey === "B" ? "B" : "A";
    const teammates = (world.livingCT || []).filter(c => c && c !== bot && !c.isDead);
    const isClaimedByMate = (x, y) => teammates.some(c =>
        c.retakeClearTarget && Math.hypot(c.retakeClearTarget.x - x, c.retakeClearTarget.y - y) < 115
    );

    const remembered = getCTPostPlantRememberedSpots(bot, key, 760)
        .filter(sp => !isClaimedByMate(sp.x, sp.y))
        .sort((a, b) =>
            (b.weight * 60 - Math.hypot(b.x - bot.x, b.y - bot.y) * 0.22) -
            (a.weight * 60 - Math.hypot(a.x - bot.x, a.y - bot.y) * 0.22)
        );
    if (remembered.length > 0) {
        return { x: remembered[0].x, y: remembered[0].y, isRemembered: true };
    }

    const staticPockets = (key === "B" ? SITE_CLEAR_POCKETS.B : SITE_CLEAR_POCKETS.A)
        .filter(p => !isSectorRecentlyCleared("CT", p.x, p.y, 145) && !isClaimedByMate(p.x, p.y))
        .sort((a, b) => Math.hypot(a.x - bot.x, a.y - bot.y) - Math.hypot(b.x - bot.x, b.y - bot.y));
    if (staticPockets.length > 0) {
        return staticPockets[0];
    }

    return getNextUnclearedSitePocket(key, "CT");
}

export function getNextUnclearedSitePocket(siteKey, team = "CT") {
    const pockets = siteKey === "B" ? SITE_CLEAR_POCKETS.B : SITE_CLEAR_POCKETS.A;
    for (let i = 0; i < pockets.length; i++) {
        if (!isSectorRecentlyCleared(team, pockets[i].x, pockets[i].y, 145)) {
            return pockets[i];
        }
    }
    return null;
}

function computePolylineDistance(points) {
    let total = 0;
    for (let i = 0; i < points.length - 1; i++) {
        total += Math.hypot(points[i + 1].x - points[i].x, points[i + 1].y - points[i].y);
    }
    return total;
}

function findOffSightRetakeCover(bot, baseAnchor, portal, siteRect) {
    const rad = bot.radius || TORSO_RADIUS;
    const watchPt = portal.watchPos || { x: c4State.plantX, y: c4State.plantY };
    const entryPt = portal.entryPos || baseAnchor;
    const allies = (world.livingCT || []).filter(c => c && c !== bot && !c.isDead);

    // DOOM+: prefer a proven cross-game ready zone for this retake portal when safe and unclaimed
    const learnedZone = portal?.name
        ? getLearnedRetakeReadyZone(bot, portal.name, baseAnchor, siteRect, allies)
        : null;
    if (learnedZone) {
        return { x: learnedZone.x, y: learnedZone.y };
    }

    const hugNearestWall = (x, y) => {
        let bestAng = null;
        let bestDist = 88;
        for (let a = 0; a < Math.PI * 2; a += Math.PI / 4) {
            const ca = Math.cos(a);
            const sa = Math.sin(a);
            for (let d = 8; d <= bestDist; d += 8) {
                if (checkWallCollision(x + ca * d, y + sa * d, rad)) {
                    if (d < bestDist) {
                        bestDist = d;
                        bestAng = a;
                    }
                    break;
                }
            }
        }
        if (bestAng === null) return { x, y, hasWall: false };
        const ca = Math.cos(bestAng);
        const sa = Math.sin(bestAng);
        let lo = 0;
        let hi = bestDist;
        for (let k = 0; k < 5; k++) {
            const mid = (lo + hi) * 0.5;
            if (checkWallCollision(x + ca * mid, y + sa * mid, rad + 8.0)) hi = mid;
            else lo = mid;
        }
        return { x: x + ca * lo, y: y + sa * lo, hasWall: true };
    };

    const rawCandidates = [{ x: baseAnchor.x, y: baseAnchor.y }];
    for (let i = 0; i < TACTICAL_CORNERS.length; i++) {
        const c = TACTICAL_CORNERS[i];
        if (Math.hypot(c.x - baseAnchor.x, c.y - baseAnchor.y) <= 175) {
            rawCandidates.push({ x: c.x, y: c.y });
        }
    }
    for (const r of [48, 92, 138]) {
        for (let i = 0; i < 12; i++) {
            const ang = (i * Math.PI) / 6;
            rawCandidates.push({
                x: Math.max(70, Math.min(MAP.width - 70, baseAnchor.x + Math.cos(ang) * r)),
                y: Math.max(70, Math.min(MAP.height - 70, baseAnchor.y + Math.sin(ang) * r))
            });
        }
    }

    let bestSpot = baseAnchor;
    let bestScore = -Infinity;

    for (let i = 0; i < rawCandidates.length; i++) {
        const raw = rawCandidates[i];
        if (checkWallCollision(raw.x, raw.y, rad + 2.5)) continue;
        // Stay in the same approach corridor/room as baseAnchor so bots never tuck behind a divider wall
        if (!getMapLineOfSight(raw.x, raw.y, baseAnchor.x, baseAnchor.y)) continue;

        const hugged = hugNearestWall(raw.x, raw.y);
        const cx = hugged.x;
        const cy = hugged.y;

        if (checkWallCollision(cx, cy, rad + 2.0)) continue;
        if (isInsideExpandedSite(cx, cy, siteRect)) continue;
        if (!getMapLineOfSight(cx, cy, baseAnchor.x, baseAnchor.y)) continue;
        if (isInsideSmoke(cx, cy, 18)) continue;
        if (world.firePatches.some(f => f.life > 0.5 && isPointInFire(cx, cy, f, 28))) continue;

        const hiddenFromBomb = !getMapLineOfSight(cx, cy, c4State.plantX, c4State.plantY);
        const hiddenFromWatch = !getMapLineOfSight(cx, cy, watchPt.x, watchPt.y);
        const hiddenFromEntry = !getMapLineOfSight(cx, cy, entryPt.x, entryPt.y);

        let score = -Math.hypot(cx - baseAnchor.x, cy - baseAnchor.y) * 0.35;
        if (hiddenFromBomb) score += 220;
        if (hiddenFromWatch) score += 180;
        if (hiddenFromEntry) score += 125;
        if (hugged.hasWall) score += 115;
        if (portal?.name) score -= getRetakeReadyZonePenalty(portal.name, cx, cy);

        // Spread staging teammates across distinct cover pockets so they don't stack on one pixel
        for (let a = 0; a < allies.length; a++) {
            const allyStage = allies[a].retakeAssignment?.stagePos;
            if (!allyStage) continue;
            const dAlly = Math.hypot(cx - allyStage.x, cy - allyStage.y);
            if (dAlly < 95) score -= 240 + (95 - dAlly) * 2.5;
        }

        if (score > bestScore) {
            bestScore = score;
            bestSpot = { x: cx, y: cy };
        }
    }

    return bestSpot;
}

function computeRetakeStagingData(bot, portal, siteRect) {
    // Pick a true off-sight wall-hugged cover spot near the portal's staging corridor
    if (portal.preferredStagePos) {
        const baseAnchor = navCellToWorld(worldToNavCell(portal.preferredStagePos.x, portal.preferredStagePos.y));
        const anchor = findOffSightRetakeCover(bot, baseAnchor, portal, siteRect);
        const inFire = world.firePatches.some(f => f.life > 0.5 && isPointInFire(anchor.x, anchor.y, f, 24));
        if (!inFire && !checkWallCollision(anchor.x, anchor.y, bot.radius + 2)) {
            let distToAnchor = 0;
            const rawVias = Array.isArray(portal.viaPoints) && portal.viaPoints.length > 0
                ? portal.viaPoints
                : (portal.viaPos ? [portal.viaPos] : []);
            const isSamePortal = bot.retakeAssignment?.name === portal.name;
            const startIdx = isSamePortal ? (bot.retakeViaIndex || 0) : 0;
            const remVias = (!isSamePortal || !bot.retakeViaReached) ? rawVias.slice(startIdx) : [];

            if (remVias.length > 0) {
                const firstVia = remVias[0];
                const p1 = findGridPath(bot.x, bot.y, firstVia.x, firstVia.y, bot);
                distToAnchor = computePolylineDistance([{ x: bot.x, y: bot.y }, ...p1, firstVia]);
                for (let k = 0; k < remVias.length - 1; k++) {
                    distToAnchor += Math.hypot(remVias[k + 1].x - remVias[k].x, remVias[k + 1].y - remVias[k].y) * 1.12;
                }
                const lastVia = remVias[remVias.length - 1];
                distToAnchor += Math.hypot(anchor.x - lastVia.x, anchor.y - lastVia.y) * 1.12;
            } else {
                const pathToAnchor = findGridPath(bot.x, bot.y, anchor.x, anchor.y, bot);
                distToAnchor = computePolylineDistance([{ x: bot.x, y: bot.y }, ...pathToAnchor, anchor]);
            }
            const entryDist = Math.hypot(portal.entryPos.x - anchor.x, portal.entryPos.y - anchor.y);
            return {
                stagePos: anchor,
                pathDist: distToAnchor + entryDist
            };
        }
    }

    const path = findGridPath(bot.x, bot.y, portal.entryPos.x, portal.entryPos.y, bot);
    const waypoints = [{ x: bot.x, y: bot.y }, ...path, portal.entryPos];
    const fullPathDist = computePolylineDistance(waypoints);
    let lastSafeCover = null;
    let safePathDist = 0;
    let walkedDist = 0;

    // Walk along the bot's actual A* path around the walls and stop at the last safe cover point before site LOS opens
    for (let i = 0; i < waypoints.length - 1; i++) {
        const a = waypoints[i];
        const b = waypoints[i + 1];
        const segLen = Math.hypot(b.x - a.x, b.y - a.y);
        const steps = Math.max(1, Math.ceil(segLen / 32));

        for (let s = 0; s <= steps; s++) {
            const t = s / steps;
            const px = a.x + (b.x - a.x) * t;
            const py = a.y + (b.y - a.y) * t;
            if (checkWallCollision(px, py, bot.radius + 4)) continue;

            const insideSite = isInsideExpandedSite(px, py, siteRect);
            const exposedToBomb = getMapLineOfSight(px, py, c4State.plantX, c4State.plantY);
            if (insideSite || exposedToBomb) {
                if (lastSafeCover) {
                    return { stagePos: lastSafeCover, pathDist: safePathDist };
                }
                break;
            }
            lastSafeCover = { x: px, y: py };
            safePathDist = walkedDist + segLen * t;
        }
        walkedDist += segLen;
    }

    if (lastSafeCover) {
        return { stagePos: lastSafeCover, pathDist: safePathDist };
    }

    // Fallback: step 85px back outside the portal away from the bomb
    const outAng = Math.atan2(portal.entryPos.y - c4State.plantY, portal.entryPos.x - c4State.plantX);
    const rawX = Math.max(80, Math.min(MAP.width - 80, portal.entryPos.x + Math.cos(outAng) * 85));
    const rawY = Math.max(80, Math.min(MAP.height - 80, portal.entryPos.y + Math.sin(outAng) * 85));
    const fallbackPos = navCellToWorld(worldToNavCell(rawX, rawY));
    return {
        stagePos: fallbackPos,
        pathDist: Math.max(0, fullPathDist - 85)
    };
}

function isRetakePortalBlockedByFire(bot, portal) {
    if (!portal || world.firePatches.length === 0) return false;

    const checkPoints = [portal.entryPos];
    if (portal.preferredStagePos) checkPoints.push(portal.preferredStagePos);
    if (portal.viaPos) checkPoints.push(portal.viaPos);

    // Sample the final approach corridor between stagePos and entryPos so mid-hallway molotovs are caught
    if (portal.preferredStagePos && portal.entryPos) {
        checkPoints.push({
            x: (portal.preferredStagePos.x + portal.entryPos.x) * 0.5,
            y: (portal.preferredStagePos.y + portal.entryPos.y) * 0.5
        });
    }

    for (let fIdx = 0; fIdx < world.firePatches.length; fIdx++) {
        const f = world.firePatches[fIdx];
        if (f.life <= 0.5) continue;

        // Do not abandon the route if this CT is actively throwing/waiting on a Smoke to extinguish this exact fire
        const smokingThisFire = (bot.pendingUtilityThrow?.slotNum === 5 &&
            Math.hypot(bot.pendingUtilityThrow.targetX - f.x, bot.pendingUtilityThrow.targetY - f.y) < f.radius + 95) ||
            (bot.postThrowHoldState?.slotNum === 5 &&
                Math.hypot(bot.postThrowHoldState.targetX - f.x, bot.postThrowHoldState.targetY - f.y) < f.radius + 95);
        if (smokingThisFire) continue;

        for (let pIdx = 0; pIdx < checkPoints.length; pIdx++) {
            const pt = checkPoints[pIdx];
            if (Math.hypot(pt.x - f.x, pt.y - f.y) > (f.radius + 32)) continue;
            if (isPointInFire(pt.x, pt.y, f, 32) &&
                !canBotSafelyTraverseFire(bot, f, bot.x, bot.y, pt.x, pt.y)) {
                return true;
            }
        }
    }
    return false;
}

function scoreRetakeProngPortal(portal, refBot, stagingData, mainPortal = null) {
    const defuser = c4State.designatedDefuser;
    const defuseTime = (defuser && !defuser.isDead && defuser.hasDefuseKit)
        ? 5.0
        : ((world.livingCT || []).some(c => c && !c.isDead && c.hasDefuseKit) ? 5.0 : 10.0);
    const pathDist = stagingData.pathDist;
    const travelSec = pathDist / 205;

    // Prong 1 (Main Pack) always takes a direct non-deep route; Prong 2 (Flank) can use Mid Doors deep wraps when clock permits
    if (!mainPortal && portal.isDeepFlank) return -9999;
    if (mainPortal && portal.doorGroup === mainPortal.doorGroup) return -9999;
    if (portal.isDeepFlank) {
        if (pathDist > 3450 || c4State.timer <= (travelSec + defuseTime + 3.2)) return -9999;
    }

    const distWeight = portal.isDeepFlank ? 0.10 : (mainPortal ? 0.28 : 0.48);
    let score = -pathDist * distWeight;

    if (!mainPortal) {
        const distToBomb = Math.hypot(c4State.plantX - portal.entryPos.x, c4State.plantY - portal.entryPos.y);
        score -= distToBomb * 0.45;
    } else {
        const mainAng = Math.atan2(mainPortal.entryPos.y - c4State.plantY, mainPortal.entryPos.x - c4State.plantX);
        const candAng = Math.atan2(portal.entryPos.y - c4State.plantY, portal.entryPos.x - c4State.plantX);
        const spread = Math.abs(normalizeAngle(candAng - mainAng));
        if (spread >= (65 * Math.PI / 180)) score += 260;
        else if (spread >= (40 * Math.PI / 180)) score += 130;

        // Reward Mid Doors deep wraps when a flanker is well positioned and bomb clock supports the synchronized pinch
        if (portal.isDeepFlank) {
            const wellPositioned = refBot.x <= 2080 ||
                (portal.name.startsWith("A_") && refBot.y >= 720) ||
                (portal.name.startsWith("B_") && refBot.y <= 1280);
            score += wellPositioned ? 240 : 135;
        } else if (portal.isFlankRoute) {
            score += 120;
        }
    }

    if (isRetakePortalBlockedByFire(refBot, portal)) score -= 1200;

    const recentDeaths = (world.tacticalIntel?.deathZones?.CT || []).filter(dz =>
        !dz.cleared && world.gameTime < dz.expiresAt && Math.hypot(dz.x - portal.entryPos.x, dz.y - portal.entryPos.y) < 145
    ).length;
    score -= recentDeaths * 240;

    const ctAWPLock = world.awpClusterLocks?.CT;
    if (ctAWPLock && ctAWPLock.round === matchState.roundNumber && world.gameTime < ctAWPLock.expiresAt &&
        ctAWPLock.mode === "AWP_PREVENT" && Array.isArray(ctAWPLock.doorGroups) && ctAWPLock.doorGroups.includes(portal.doorGroup)) {
        score -= 420;
    }

    const portalAngFromBomb = Math.atan2(portal.entryPos.y - c4State.plantY, portal.entryPos.x - c4State.plantX);
    const freshTIntel = Object.values(world.sharedEnemyIntelCT || {}).filter(
        intel => intel && intel.enemy && !intel.enemy.isDead && !intel.isSpotCleared && (world.gameTime - intel.time < 4.5)
    );
    for (let i = 0; i < freshTIntel.length; i++) {
        const tInfo = freshTIntel[i];
        const enemyAng = Math.atan2(tInfo.y - c4State.plantY, tInfo.x - c4State.plantX);
        const angDiff = Math.abs(normalizeAngle(portalAngFromBomb - enemyAng));
        if (angDiff >= (70 * Math.PI / 180)) score += 135;
        else if (angDiff < (35 * Math.PI / 180)) score -= 65;
    }

    // Cross-game DOOM memory: favor retake portals that won prior games and avoid repeatedly farmed doorways
    score += getPersistentRetakePortalBonus(portal.name);
    if (!isSectorRecentlyCleared("CT", portal.entryPos.x, portal.entryPos.y, 135)) {
        score -= Math.round(getPersistentNodeCost("CT", null, portal.entryPos.x, portal.entryPos.y, "POST_PLANT") * 0.45);
    }

    return score;
}

function getBotRetakeRemainingDist(bot, assign) {
    if (!bot || !assign?.stagePos) return 0;
    const rawVias = Array.isArray(assign.viaPoints) && assign.viaPoints.length > 0
        ? assign.viaPoints
        : (assign.viaPos ? [assign.viaPos] : []);
    const remVias = !bot.retakeViaReached ? rawVias.slice(bot.retakeViaIndex || 0) : [];
    let remDist = 0;
    if (remVias.length > 0) {
        remDist = Math.hypot(remVias[0].x - bot.x, remVias[0].y - bot.y);
        for (let k = 0; k < remVias.length - 1; k++) {
            remDist += Math.hypot(remVias[k + 1].x - remVias[k].x, remVias[k + 1].y - remVias[k].y);
        }
        const lastV = remVias[remVias.length - 1];
        remDist += Math.hypot(assign.stagePos.x - lastV.x, assign.stagePos.y - lastV.y);
    } else {
        remDist = Math.hypot(assign.stagePos.x - bot.x, assign.stagePos.y - bot.y);
    }
    return remDist;
}

let lastRetakeReplanTime = -99;

export function updateCTRetakeMacro(dt) {
    if (!c4State.isPlanted) {
        ctPincerState.alphaStaged = false;
        ctPincerState.bravoStaged = false;
        ctPincerState.breachInitiated = false;
        ctPincerState.phase = "STAGING";
        ctPincerState.stagingTimer = 0;
        ctPincerState.prepUtilTimer = 0;
        ctPincerState.utilFlushTimer = 0;
        ctPincerState.minRequiredClock = 14.0;
        ctPincerState.prongs = null;
        ctPincerState.siteKey = null;
        lastRetakeReplanTime = -99;
        return;
    }

    const ctBots = world.livingCT.filter(c => c && c.isBot && !c.isDead);
    if (ctBots.length === 0) return;

    const siteKey = c4State.plantSite === "B" ? "B" : "A";
    const siteRect = siteKey === "B" ? MAP.siteB : MAP.siteA;
    const portals = SITE_RETAKE_PORTALS[siteKey] || SITE_RETAKE_PORTALS.A;
    const defuser = c4State.designatedDefuser;
    const anyCTHasKit = (world.livingCT || []).some(c => c && !c.isDead && c.hasDefuseKit);
    const defuseDuration = (defuser && !defuser.isDead && defuser.hasDefuseKit) ? 5.0 : (anyCTHasKit ? 5.0 : 10.0);

    // 1. Pick max 2 retake prongs ONCE per plant (only swap a prong if blocked by active Molotov fire)
    const needInitialProngs = !ctPincerState.prongs || ctPincerState.siteKey !== siteKey;
    const mainBlockedByFire = ctPincerState.prongs?.main &&
        (world.gameTime - lastRetakeReplanTime >= 0.45) &&
        ctBots.some(b => b.retakeAssignment?.prongRole === "MAIN" && isRetakePortalBlockedByFire(b, ctPincerState.prongs.main));
    const flankBlockedByFire = ctPincerState.prongs?.flank &&
        (world.gameTime - lastRetakeReplanTime >= 0.45) &&
        ctBots.some(b => b.retakeAssignment?.prongRole === "FLANK" && isRetakePortalBlockedByFire(b, ctPincerState.prongs.flank));

    if (needInitialProngs || mainBlockedByFire || flankBlockedByFire) {
        lastRetakeReplanTime = world.gameTime;
        const mainRefBot = (defuser && defuser.isBot && !defuser.isDead)
            ? defuser
            : ctBots.slice().sort((a, b) => Math.hypot(c4State.plantX - a.x, c4State.plantY - a.y) - Math.hypot(c4State.plantX - b.x, c4State.plantY - b.y))[0];

        let mainPortal = (!needInitialProngs && !mainBlockedByFire && ctPincerState.prongs?.main)
            ? ctPincerState.prongs.main
            : null;
        if (!mainPortal) {
            let bestScore = -Infinity;
            for (let i = 0; i < portals.length; i++) {
                const p = portals[i];
                const staging = computeRetakeStagingData(mainRefBot, p, siteRect);
                const s = scoreRetakeProngPortal(p, mainRefBot, staging, null);
                if (s > bestScore) {
                    bestScore = s;
                    mainPortal = p;
                }
            }
            mainPortal = mainPortal || portals[0];
        }

        // Prong 2 (Cross-Portal Split): enabled whenever 2+ CTs retake with enough clock (prevents 2-man single-file door entries)
        const nonDefusers = ctBots.filter(b => b !== defuser);
        const allowTwoProngs = ctBots.length >= 2 && nonDefusers.length >= 1 && c4State.timer > (defuseDuration + 5.0);

        let flankPortal = (!needInitialProngs && !flankBlockedByFire && ctPincerState.prongs?.flank)
            ? ctPincerState.prongs.flank
            : null;
        if (allowTwoProngs && !flankPortal && nonDefusers.length > 0) {
            // Pick the non-defuser best positioned for a flank/Mid Doors wrap as reference
            const flankRefBot = nonDefusers.slice().sort((a, b) => a.x - b.x)[0];
            let bestFlankScore = -Infinity;
            for (let i = 0; i < portals.length; i++) {
                const p = portals[i];
                const staging = computeRetakeStagingData(flankRefBot, p, siteRect);
                const s = scoreRetakeProngPortal(p, flankRefBot, staging, mainPortal);
                if (s > bestFlankScore) {
                    bestFlankScore = s;
                    flankPortal = p;
                }
            }
            if (bestFlankScore <= -9000) flankPortal = null;
        } else if (!allowTwoProngs) {
            flankPortal = null;
        }

        ctPincerState.siteKey = siteKey;
        ctPincerState.prongs = { main: mainPortal, flank: flankPortal };
    }

    // 2. Assign each CT bot to Prong 1 (Main Pack) or Prong 2 (Flank Pack) and LOCK their assignment (zero mid-walk U-turns)
    const { main: mainPortal, flank: flankPortal } = ctPincerState.prongs;
    const sameGroupMainPortals = portals.filter(p => p.doorGroup === mainPortal.doorGroup);
    const desiredFlankCount = flankPortal
        ? Math.min(ctBots.length - 1, Math.max(1, Math.floor(ctBots.length / 2)))
        : 0;

    let currentFlankBots = ctBots.filter(b =>
        b.retakeAssignment &&
        flankPortal &&
        b.retakeAssignment.prongRole === "FLANK" &&
        b.retakeAssignment.name === flankPortal.name &&
        !isRetakePortalBlockedByFire(b, flankPortal)
    );

    const needsBotAssign = ctBots.filter(b => {
        if (!b.retakeAssignment || !b.retakeAssignment.stagePos) return true;
        if (b.retakeAssignment.prongRole === "MAIN" && b.retakeAssignment.doorGroup !== mainPortal.doorGroup) return true;
        if (b.retakeAssignment.prongRole === "FLANK" && (!flankPortal || b.retakeAssignment.name !== flankPortal.name)) return true;
        if (isRetakePortalBlockedByFire(b, b.retakeAssignment)) return true;
        return false;
    });

    if (needsBotAssign.length > 0) {
        // Assign flank slots first to non-defusers closest to the flank/Mid Doors entry; everyone else stacks on Main Pack
        const flankCandidates = needsBotAssign
            .filter(b => b !== defuser && flankPortal)
            .sort((a, b) => {
                const aMidBonus = (flankPortal.isDeepFlank && a.x <= 1850) ? -420 : 0;
                const bMidBonus = (flankPortal.isDeepFlank && b.x <= 1850) ? -420 : 0;
                const dA = Math.hypot((flankPortal.viaPos?.x ?? flankPortal.entryPos.x) - a.x, (flankPortal.viaPos?.y ?? flankPortal.entryPos.y) - a.y) + aMidBonus;
                const dB = Math.hypot((flankPortal.viaPos?.x ?? flankPortal.entryPos.x) - b.x, (flankPortal.viaPos?.y ?? flankPortal.entryPos.y) - b.y) + bMidBonus;
                return dA - dB;
            });

        const assignedFlankSet = new Set(currentFlankBots.map(b => b.id));
        for (let i = 0; i < flankCandidates.length && assignedFlankSet.size < desiredFlankCount; i++) {
            assignedFlankSet.add(flankCandidates[i].id);
        }

        let mainSlotIdx = ctBots.filter(b => b.retakeAssignment?.prongRole === "MAIN").length;
        for (let i = 0; i < needsBotAssign.length; i++) {
            const bot = needsBotAssign[i];
            const isFlank = assignedFlankSet.has(bot.id) && Boolean(flankPortal);
            // Spread Main Pack across twin doors of the same doorGroup (e.g., B_DOORS_WEST & B_DOORS_EAST) so trade pairs don't collide
            const chosenPortal = isFlank
                ? flankPortal
                : sameGroupMainPortals[(mainSlotIdx++) % sameGroupMainPortals.length];

            const prev = bot.retakeAssignment;
            if (!prev || prev.name !== chosenPortal.name) {
                bot.retakeViaReached = false;
                bot.retakeViaIndex = 0;
            }
            const staging = computeRetakeStagingData(bot, chosenPortal, siteRect);
            bot.retakeAssignment = {
                ...chosenPortal,
                prongRole: isFlank ? "FLANK" : "MAIN",
                stagePos: staging.stagePos,
                eta: staging.pathDist / 200
            };
            recordPersistentPathUsage("CT", "PORTAL", chosenPortal.name);
        }
    }

    // 3. Update live ETA per bot without altering committed routes
    for (let i = 0; i < ctBots.length; i++) {
        const b = ctBots[i];
        if (b.retakeAssignment?.stagePos) {
            b.retakeAssignment.eta = getBotRetakeRemainingDist(b, b.retakeAssignment) / 200;
        }
    }

    const mainBots = ctBots.filter(b => b.retakeAssignment?.prongRole === "MAIN");
    const flankBots = ctBots.filter(b => b.retakeAssignment?.prongRole === "FLANK");
    const mainMaxEta = mainBots.length > 0 ? Math.max(...mainBots.map(b => b.retakeAssignment?.eta ?? 0)) : 0;
    const minRequiredClock = Math.min(20.0, defuseDuration + Math.min(4.2, mainMaxEta) + 4.2);
    ctPincerState.minRequiredClock = minRequiredClock;

    if (!ctPincerState.phase) ctPincerState.phase = "STAGING";
    if (ctPincerState.breachInitiated || ctPincerState.phase === "SWING") {
        ctPincerState.phase = "SWING";
        ctPincerState.breachInitiated = true;
        return;
    }

    const mainStagedCount = mainBots.filter(b => (b.retakeAssignment?.eta ?? 0) <= 0.95).length;
    const flankReady = flankBots.length === 0 || flankBots.some(b => (b.retakeAssignment?.eta ?? 0) <= 1.75);
    const hasActiveDeepFlanker = flankBots.some(b => b.retakeAssignment?.isDeepFlank && (b.retakeAssignment?.eta ?? 0) > 1.75);

    // Abort staging immediately on solo CT, bomb-clock floor, or if a CT is already physically inside the planted bombsite
    const anyBotAlreadyOnSite = ctBots.some(b => isInsideExpandedSite(b.x, b.y, siteRect));

    if (world.livingCT.length <= 1 || c4State.timer <= minRequiredClock || anyBotAlreadyOnSite) {
        ctPincerState.phase = "SWING";
        ctPincerState.breachInitiated = true;
        return;
    }

    // Phase 2 — UTIL_FLUSH: staged CTs chain utility together (up to 1.55s) before synchronized SWING
    if (ctPincerState.phase === "UTIL_FLUSH") {
        ctPincerState.utilFlushTimer = (ctPincerState.utilFlushTimer || 0) + dt;
        const anyThrowingOrReady = ctBots.some(b =>
            (b.retakeAssignment?.eta ?? 0) <= 1.35 &&
            b.getEquippedKey?.() !== "AWP" && (
                b.pendingUtilityThrow ||
                ((b.hasFlash || b.hasMolotov || b.hasHE || b.hasSmoke) &&
                    (world.gameTime - (b.lastUtilityThrowTime || -99) > 0.50))
            )
        );
        const flashInFlight = world.grenades.some(g =>
            g && g.type === "FLASH" && g.owner?.team === "CT" &&
            Math.hypot(g.x - c4State.plantX, g.y - c4State.plantY) <= 640 &&
            g.fuse > 0.14
        );
        if ((!anyThrowingOrReady && !flashInFlight && ctPincerState.utilFlushTimer >= 0.35) ||
            ctPincerState.utilFlushTimer >= 1.55) {
            ctPincerState.phase = "SWING";
            ctPincerState.breachInitiated = true;
        }
        return;
    }

    const beginFlushOrSwing = () => {
        const hasFlushUtility = ctBots.some(b =>
            (b.retakeAssignment?.eta ?? 0) <= 1.50 &&
            b.getEquippedKey?.() !== "AWP" &&
            (b.hasFlash || b.hasMolotov || b.hasHE || b.hasSmoke)
        );
        if (hasFlushUtility && c4State.timer > (minRequiredClock + 1.0)) {
            ctPincerState.phase = "UTIL_FLUSH";
            ctPincerState.utilFlushTimer = 0;
        } else {
            ctPincerState.phase = "SWING";
            ctPincerState.breachInitiated = true;
        }
    };

    const mainPackReady = mainBots.length === 0 ||
        mainStagedCount >= Math.min(2, mainBots.length) ||
        mainStagedCount === mainBots.length;

    if (mainPackReady && flankReady) {
        beginFlushOrSwing();
        return;
    }

    const totalStaged = ctBots.filter(b => (b.retakeAssignment?.eta ?? 0) <= 0.85).length;
    if (totalStaged >= 1) {
        ctPincerState.stagingTimer += dt;
        const maxStageWait = hasActiveDeepFlanker ? 5.5 : 3.0;
        if (ctPincerState.stagingTimer >= maxStageWait) {
            beginFlushOrSwing();
        }
    }
}

/* ==========================================================================
   CT COURTYARD SPAM FILTER & MACRO MULTI-ANGLE APPROACH PATHWAYS
   ========================================================================== */
const CT_APPROACH_CORRIDORS = [
    {
        id: "MID_DOORS_DIRECT",
        group: "MID_DOORS",
        stagePos: { x: 1435, y: 1035 },
        entryPos: { x: 1290, y: 1080 },
        bounds: { minX: 820, maxX: 1620, minY: 820, maxY: 1380 }
    },
    {
        id: "MID_CONNECTOR_FLANK",
        group: "MID_CONNECTOR",
        stagePos: { x: 1733, y: 1345 },
        entryPos: { x: 1733, y: 1420 },
        bounds: { minX: 1050, maxX: 2540, minY: 1020, maxY: 1960 }
    },
    {
        id: "CATWALK_SHORT_FLANK",
        group: "CATWALK_SHORT",
        stagePos: { x: 1755, y: 675 },
        entryPos: { x: 1715, y: 542 },
        bounds: { minX: 1120, maxX: 2150, minY: 320, maxY: 1160 }
    },
    {
        id: "A_CT_RAMP_APPROACH",
        group: "A_CT_RAMP",
        stagePos: { x: 2225, y: 660 },
        entryPos: { x: 2225, y: 465 },
        bounds: { minX: 1750, maxX: 2520, minY: 90, maxY: 820 }
    },
    {
        id: "A_LONG_GAP_APPROACH",
        group: "A_LONG_GAP",
        stagePos: { x: 1280, y: 525 },
        entryPos: { x: 1280, y: 445 },
        bounds: { minX: 820, maxX: 1960, minY: 90, maxY: 660 }
    },
    {
        id: "B_DOORS_APPROACH",
        group: "B_DOORS",
        stagePos: { x: 2310, y: 1320 },
        entryPos: { x: 2310, y: 1435 },
        bounds: { minX: 1920, maxX: 2540, minY: 1120, maxY: 1960 }
    },
    {
        id: "LAMP_WALL_WEST_FLANK",
        group: "LAMP_WEST",
        stagePos: { x: 1733, y: 1320 },
        entryPos: { x: 2045, y: 1320 },
        bounds: { minX: 1820, maxX: 2520, minY: 1250, maxY: 1480 }
    },
    {
        id: "LAMP_WALL_EAST_FLANK",
        group: "LAMP_EAST",
        stagePos: { x: 2435, y: 1140 },
        entryPos: { x: 2435, y: 1295 },
        bounds: { minX: 1820, maxX: 2520, minY: 1050, maxY: 1480 }
    },
    {
        id: "MAZE_TOP_APPROACH",
        group: "MAZE_TOP",
        stagePos: { x: 1915, y: 1561 },
        entryPos: { x: 2040, y: 1561 },
        bounds: { minX: 1420, maxX: 2540, minY: 1340, maxY: 1960 }
    },
    {
        id: "MAZE_MID_APPROACH",
        group: "MAZE_MID",
        stagePos: { x: 2115, y: 1712 },
        entryPos: { x: 2050, y: 1712 },
        bounds: { minX: 1420, maxX: 2450, minY: 1520, maxY: 1960 }
    }
];

export function isHarmlessCourtyardMidSpam(bot, threatX, threatY, soundType = "firing_trace") {
    if (!bot || bot.team !== "CT" || c4State.isPlanted) return false;
    if (soundType !== "firing_trace") return false;

    // Only distant site anchors (> 620px away) ignore blind Mid Courtyard spam; Mid CTs contest & push through Mid Doors
    if (Math.hypot(threatX - bot.x, threatY - bot.y) <= 620) return false;

    // Shooter is in T-side Mid Courtyard / outer Mid spamming toward Mid Doors or B Doors
    const inCourtyardSpamZone = threatX >= 860 && threatX <= 1375 && threatY >= 800 && threatY <= 1390;
    if (!inCourtyardSpamZone) return false;

    // CT is safely behind the Mid Doors wall, unhit, and has no direct line of sight
    if (bot.x < 1380) return false;
    if (bot.lastHitBy && (world.gameTime - (bot.lastHitTime || -99) < 1.8)) return false;
    if (getMapLineOfSight(bot.x, bot.y, threatX, threatY)) return false;

    // Confirm no T has actually breached into CT Mid or spotted visually near Mid Doors
    const tBreachedCTMid = Object.values(world.sharedEnemyIntelCT || {}).some(intel =>
        intel && intel.enemy && !intel.enemy.isDead && !intel.isSpotCleared &&
        (world.gameTime - intel.time < 4.0) &&
        intel.x >= 1385 && intel.y >= 800 && intel.y <= 1420
    );
    return !tBreachedCTMid;
}

export function getCTMultiAngleApproachPlan(bot, targetPos, dt = 0.016) {
    if (!bot || !targetPos) return null;
    if (bot.team === "T" && bot.hasC4 && !c4State.isPlanted) return null;

    // If bot already has direct LOS or just cleared a corridor into this target area, converge directly without U-turning
    if (getMapLineOfSight(bot.x, bot.y, targetPos.x, targetPos.y)) {
        bot.ctApproachCorridor = null;
        return null;
    }
    if (bot._ctCorridorDone && world.gameTime < bot._ctCorridorDone.until &&
        Math.hypot(bot._ctCorridorDone.x - targetPos.x, bot._ctCorridorDone.y - targetPos.y) <= 240) {
        return null;
    }

    const matchingCorridors = CT_APPROACH_CORRIDORS.filter(c =>
        targetPos.x >= c.bounds.minX && targetPos.x <= c.bounds.maxX &&
        targetPos.y >= c.bounds.minY && targetPos.y <= c.bounds.maxY
    );
    if (matchingCorridors.length < 2) return null;

    const teamRoster = bot.team === "CT" ? world.livingCT : world.livingT;
    const convergingAllies = teamRoster.filter(m =>
        m && m !== bot && !m.isDead &&
        Math.hypot(targetPos.x - m.x, targetPos.y - m.y) <= 820
    );
    if (convergingAllies.length === 0) return null;

    const existing = bot.ctApproachCorridor;
    const keepExisting = existing &&
        world.gameTime < existing.until &&
        Math.hypot(existing.targetX - targetPos.x, existing.targetY - targetPos.y) < (c4State.isPlanted ? 380 : 300);

    let chosenCorridor = keepExisting ? existing.corridor : null;

    if (!chosenCorridor) {
        const claimedGroups = new Set(
            convergingAllies
                .map(a => a.ctApproachCorridor?.corridor?.group)
                .filter(Boolean)
        );
        const awpNest = getDeducedAWPTarget(bot.team, targetPos.x, targetPos.y, 850);

        let bestScore = -Infinity;
        for (let i = 0; i < matchingCorridors.length; i++) {
            const c = matchingCorridors[i];
            const distToStage = Math.hypot(c.stagePos.x - bot.x, c.stagePos.y - bot.y);
            const distEntryToTarget = Math.hypot(targetPos.x - c.entryPos.x, targetPos.y - c.entryPos.y);
            let score = -(distToStage * 0.45 + distEntryToTarget * 0.35);

            // Force multi-angle split across distinct corridors
            if (claimedGroups.has(c.group)) {
                score -= 480;
            } else {
                score += 180;
            }

            if (isInsideSmoke(c.entryPos.x, c.entryPos.y, 24)) score -= 240;
            if (world.firePatches.some(f => f.life > 0.5 && isPointInFire(c.entryPos.x, c.entryPos.y, f, 28))) {
                score -= 450;
            }
            if (awpNest && getMapLineOfSight(awpNest.x, awpNest.y, c.entryPos.x, c.entryPos.y)) {
                score -= 190;
            }
            const recentDoorDeaths = (world.tacticalIntel?.deathZones?.[bot.team] || []).filter(dz =>
                !dz.cleared && world.gameTime < dz.expiresAt &&
                Math.hypot(dz.x - c.entryPos.x, dz.y - c.entryPos.y) < 155
            ).length;
            score -= recentDoorDeaths * 650;

            if (score > bestScore) {
                bestScore = score;
                chosenCorridor = c;
            }
        }

        if (!chosenCorridor) return null;
        bot.ctApproachCorridor = {
            corridor: chosenCorridor,
            targetX: targetPos.x,
            targetY: targetPos.y,
            stageTimer: 0,
            stageReached: false,
            until: world.gameTime + 1.8
        };
    } else {
        existing.until = world.gameTime + 1.8;
    }

    const st = bot.ctApproachCorridor;
    const stageSnap = navCellToWorld(worldToNavCell(chosenCorridor.stagePos.x, chosenCorridor.stagePos.y));
    const entrySnap = navCellToWorld(worldToNavCell(chosenCorridor.entryPos.x, chosenCorridor.entryPos.y));
    const distToStage = Math.hypot(stageSnap.x - bot.x, stageSnap.y - bot.y);
    const distToEntry = Math.hypot(entrySnap.x - bot.x, entrySnap.y - bot.y);
    const distBotToTarget = Math.hypot(targetPos.x - bot.x, targetPos.y - bot.y);
    const distEntryToTarget = Math.hypot(targetPos.x - entrySnap.x, targetPos.y - entrySnap.y);

    // Already past the corridor doorway -> latch completion for 2.2s so bot converges smoothly instead of U-turning to a second corridor
    if (distToEntry <= 52 || distBotToTarget < distEntryToTarget) {
        bot.ctApproachCorridor = null;
        bot._ctCorridorDone = { x: targetPos.x, y: targetPos.y, until: world.gameTime + 2.2 };
        return null;
    }

    // One-way latch: once the CT reaches stageSnap (or is already closer to entrySnap), never snap back to stageSnap
    if (distToStage <= 42 || distToEntry < distToStage) {
        st.stageReached = true;
    }

    // Synchronize timing: if this CT reaches their corridor stage early while a partner is still rotating, hold up to 0.85s
    const partnerStillRotating = convergingAllies.some(a => {
        const allyStage = a.ctApproachCorridor?.corridor?.stagePos;
        return allyStage && !a.ctApproachCorridor.stageReached && Math.hypot(allyStage.x - a.x, allyStage.y - a.y) > 95;
    });

    if (st.stageReached && distToStage <= 42 && partnerStillRotating && st.stageTimer < 0.85) {
        st.stageTimer += dt;
        return {
            dest: stageSnap,
            lookAngle: Math.atan2(entrySnap.y - bot.y, entrySnap.x - bot.x),
            hold: true
        };
    }

    const nextStep = st.stageReached ? entrySnap : stageSnap;
    return {
        dest: nextStep,
        lookAngle: Math.atan2(entrySnap.y - bot.y, entrySnap.x - bot.x),
        hold: false
    };
}

export function getKnownPostPlantEnemyAWP() {
    if (!c4State.isPlanted || world.livingT.length === 0) return null;

    // 1. Check deduced AWP nests, active AWP signals, and sniper bullet traces up to 1600px from the bombsite
    const deduced = getDeducedAWPTarget("CT", c4State.plantX, c4State.plantY, 1600);
    if (deduced && !isSectorRecentlyCleared("CT", deduced.x, deduced.y, 150)) {
        const seenEmpty = world.livingCT.some(c =>
            c && !c.isDead &&
            isPointVisibleToBot(c, deduced.x, deduced.y) &&
            !world.livingT.some(t => !t.isDead && Math.hypot(t.x - deduced.x, t.y - deduced.y) < 160)
        );
        if (!seenEmpty) {
            return { x: deduced.x, y: deduced.y, awper: deduced.awper || null, source: deduced.source };
        }
        recordClearedSector("CT", deduced.x, deduced.y, 8.0);
        if (world.awpSwarmSignals) {
            world.awpSwarmSignals = world.awpSwarmSignals.filter(s =>
                !s.awper || Math.hypot(s.awper.x - deduced.x, s.awper.y - deduced.y) > 180
            );
        }
        if (world.activeAWPThreat) {
            const awpEnt = world.activeAWPThreat.awper || world.activeAWPThreat.shooter;
            if (!awpEnt || Math.hypot(awpEnt.x - deduced.x, awpEnt.y - deduced.y) <= 180) {
                world.activeAWPThreat = null;
            }
        }
    }

    // 2. Check current-round sniper killer hotzones that haven't been cleared within the last 15s
    const hotzones = world.tacticalIntel?.killerHotzones?.CT || [];
    for (let i = 0; i < hotzones.length; i++) {
        const hz = hotzones[i];
        if (isSpotTemporarilyCleared(hz) || hz.weaponCategory !== "sniper") continue;
        if (hz.lastKillRound !== matchState.roundNumber && world.gameTime >= (hz.confirmedUntil || 0)) continue;
        if (Math.hypot(hz.x - c4State.plantX, hz.y - c4State.plantY) > 1650) continue;

        const seenEmpty = world.livingCT.some(c =>
            c && !c.isDead &&
            isPointVisibleToBot(c, hz.x, hz.y) &&
            !world.livingT.some(t => !t.isDead && Math.hypot(t.x - hz.x, t.y - hz.y) < 160)
        );
        if (!seenEmpty) {
            return { x: hz.x, y: hz.y, awper: null, source: "SNIPER_HOTZONE" };
        }
        markSpotTemporarilyCleared(hz);
        recordClearedSector("CT", hz.x, hz.y, 6.0);
    }

    // 3. Check if any living Terrorist was spotted carrying an AWP recently this round
    for (let i = 0; i < world.livingT.length; i++) {
        const t = world.livingT[i];
        if (!t || t.isDead) continue;
        const hasAWP = t.primaryKey === "AWP" || (t.getEquippedKey && t.getEquippedKey() === "AWP");
        if (!hasAWP) continue;

        const intel = world.sharedEnemyIntelCT?.[t.id];
        const spotTime = Math.max(t.lastSpottedTime || -99, intel?.time || -99);
        if (spotTime <= 0 || (world.gameTime - spotTime) > 16.0) continue;

        const kx = t.lastSpottedX !== undefined ? t.lastSpottedX : (intel?.x ?? t.x);
        const ky = t.lastSpottedY !== undefined ? t.lastSpottedY : (intel?.y ?? t.y);
        const seenEmpty = world.livingCT.some(c =>
            c && !c.isDead &&
            isPointVisibleToBot(c, kx, ky) &&
            Math.hypot(t.x - kx, t.y - ky) > 160
        );
        if (!seenEmpty) {
            return { x: kx, y: ky, awper: t, source: "KNOWN_AWP_CARRIER" };
        }
    }

    return null;
}

function gatherCTKnownPostPlantThreats(bot, closestEnemy, priorityEnemy) {
    const threats = [];
    const addThreat = (x, y, enemyRef = null, isAWP = false) => {
        if (!Number.isFinite(x) || !Number.isFinite(y)) return;
        const existing = threats.find(t =>
            (enemyRef && t.enemyRef && t.enemyRef === enemyRef) ||
            Math.hypot(t.x - x, t.y - y) < 115
        );
        if (existing) {
            existing.x = x;
            existing.y = y;
            if (isAWP) existing.isAWP = true;
            return;
        }
        threats.push({ x, y, enemyRef, isAWP: Boolean(isAWP) });
    };

    if (priorityEnemy && !priorityEnemy.isDead) {
        addThreat(priorityEnemy.x, priorityEnemy.y, priorityEnemy, priorityEnemy.getEquippedKey?.() === "AWP");
    }
    if (closestEnemy && !closestEnemy.isDead) {
        addThreat(closestEnemy.x, closestEnemy.y, closestEnemy, closestEnemy.getEquippedKey?.() === "AWP");
    }

    for (const id in (world.sharedEnemyIntelCT || {})) {
        const intel = world.sharedEnemyIntelCT[id];
        if (!intel || !intel.enemy || intel.enemy.isDead || intel.isSpotCleared) continue;
        if ((world.gameTime - intel.time) > 5.0) continue;
        const ix = intel.x !== undefined ? intel.x : intel.enemy.x;
        const iy = intel.y !== undefined ? intel.y : intel.enemy.y;
        addThreat(ix, iy, intel.enemy, intel.enemy.primaryKey === "AWP");
    }

    for (let i = 0; i < (world.squadHelpSignals || []).length; i++) {
        const sig = world.squadHelpSignals[i];
        if (!sig || sig.team !== "CT" || (world.gameTime - sig.time) > 4.5) continue;
        if (sig.targetEnemy && sig.targetEnemy.isDead) continue;
        const pos = sig.approxPos || sig.enemyPos;
        if (pos) addThreat(pos.x, pos.y, sig.targetEnemy || sig.attacker || null, false);
    }

    for (let i = 0; i < world.livingCT.length; i++) {
        const mate = world.livingCT[i];
        const s = mate?.lastHeardSound;
        if (!s || (world.gameTime - s.time) > 4.0) continue;
        if (s.shooter && (s.shooter.isDead || s.shooter.team === "CT")) continue;
        addThreat(s.x, s.y, s.shooter || null, s.shooter?.primaryKey === "AWP");
    }

    return threats;
}

function countCoveringCTTeammates(defuser, knownThreats, bombInSmoke) {
    let covering = 0;
    for (let i = 0; i < world.livingCT.length; i++) {
        const mate = world.livingCT[i];
        if (!mate || mate === defuser || mate.isDead || mate.isReloading) continue;
        const dBomb = Math.hypot(mate.x - c4State.plantX, mate.y - c4State.plantY);
        if (dBomb > 440) continue;

        const activelyFighting = Boolean(mate.targetEnemy && !mate.targetEnemy.isDead);
        const holdingThreatAngle = knownThreats.some(th => {
            const dMateToThreat = Math.hypot(mate.x - th.x, mate.y - th.y);
            const dBombToThreat = Math.hypot(c4State.plantX - th.x, c4State.plantY - th.y);
            return getMapLineOfSight(mate.x, mate.y, th.x, th.y) || dMateToThreat < dBombToThreat;
        });

        if (activelyFighting || holdingThreatAngle || (bombInSmoke && dBomb <= 340)) {
            covering += 1;
        }
    }
    return covering;
}

export function evaluateCTDefuseTactic(bot, closestEnemy, priorityEnemy) {
    if (!c4State.isPlanted || bot.team !== "CT") return "NONE";

    const timeNeeded = bot.hasDefuseKit ? 5.0 : 10.0;
    const isDefuser = (bot === c4State.designatedDefuser);
    const bombInSmoke = isInsideSmoke(c4State.plantX, c4State.plantY, 15);
    const aliveEnemies = world.livingT.length;

    // All Terrorists eliminated: sprint straight to the bomb and defuse immediately without smokes, fakes, or sweeps
    if (aliveEnemies === 0) {
        return isDefuser ? "DEFUSE_BOMB" : "COVER_CHOKE";
    }

    const hasManAdvantage = world.livingCT.length > aliveEnemies;
    const distToBombNow = Math.hypot(c4State.plantX - bot.x, c4State.plantY - bot.y);
    const canTouchBomb = bot.isDefusing ||
        (distToBombNow <= C4_DEFUSE_RANGE && getMapLineOfSight(bot.x, bot.y, c4State.plantX, c4State.plantY));

        const activeDefuser = c4State.designatedDefuser;
        const anyLivingCTHasKit = world.livingCT.some(c => c && !c.isDead && c.hasDefuseKit);
        const activeTimeNeeded = (activeDefuser && !activeDefuser.isDead && activeDefuser.hasDefuseKit)
            ? 5.0
            : (anyLivingCTHasKit ? 5.0 : 10.0);
        const remainingActiveDefuse = c4State.isBeingDefused
            ? (1.0 - (c4State.defuseProgress || 0)) * ((activeDefuser && activeDefuser.hasDefuseKit) ? 5.0 : 10.0)
            : activeTimeNeeded;
    
        // 1. Unwinnable timer even for the team's fastest kit defuser -> save gear
        if (aliveEnemies > 0 && c4State.timer < (remainingActiveDefuse - 0.15)) {
            return "SAVE_GEAR";
        }

    const ctAWPLockNow = world.awpClusterLocks?.CT;
    const callerForbidsAWPHunt = Boolean(
        ctAWPLockNow && ctAWPLockNow.round === matchState.roundNumber &&
        world.gameTime < ctAWPLockNow.expiresAt && ctAWPLockNow.mode === "AWP_PREVENT"
    );
    const postPlantAWP = getKnownPostPlantEnemyAWP();
    const minHuntAWPClock = timeNeeded + 4.8;
    const shouldHuntAWPFirst = Boolean(postPlantAWP && !callerForbidsAWPHunt && c4State.timer > minHuntAWPClock);
    const remSelf = (1.0 - (c4State.defuseProgress || 0)) * timeNeeded;
    const hitRecently = (world.gameTime - (bot.lastHitTime || -99)) < 0.45;

    // 2. True point-of-no-return stick check (base third-system rule)
    if (isDefuser && bot.isDefusing) {
        if (c4State.timer <= remSelf + 1.1) {
            onEvoCTDefuseDecision(bot, "STICK_DEFUSE", "NO_TIME");
            return "STICK_DEFUSE";
        }
        const smokeCompromised = bombInSmoke && shouldBotAvoidSmokeCover(bot);
        if (bombInSmoke && !smokeCompromised && !shouldHuntAWPFirst) {
            const closeGunfireOrSteps = bot.lastHeardSound && (world.gameTime - bot.lastHeardSound.time < 0.9) &&
                Math.hypot(bot.lastHeardSound.x - bot.x, bot.lastHeardSound.y - bot.y) < 280;
            const enemyInSmokeRange = closestEnemy && Math.hypot(closestEnemy.x - bot.x, closestEnemy.y - bot.y) < 145;
            if (!hitRecently && !closeGunfireOrSteps && !enemyInSmokeRange) {
                onEvoCTDefuseDecision(bot, "STICK_DEFUSE", "SMOKE");
                return "STICK_DEFUSE";
            }
        }
    }

    // 2B. DOOM CT-Specific Defuse Mutation Layer:
    //     Learn when enemies are too far to stop the defuse OR teammates mark them well enough to stick
    const ctDefuseGenes = isDefuser ? getActiveCTDefuseTactic() : null;
    const knownThreats = ctDefuseGenes ? gatherCTKnownPostPlantThreats(bot, closestEnemy, priorityEnemy) : [];
    const retakeCfg = getEffectiveRetakeConfig();
    const allowDefuseSmoke = retakeCfg ? retakeCfg.smokeBeforeDefuse : true;

    if (isDefuser && ctDefuseGenes && !hitRecently) {
        const travelToBombSec = canTouchBomb ? 0 : (Math.max(0, distToBombNow - C4_DEFUSE_RANGE) / 195);
        const totalDefuseSec = remSelf + travelToBombSec;

        // A) Enemy Too Far: all living Ts are accounted for by intel and cannot reach a clear angle in time
        if (knownThreats.length >= aliveEnemies) {
            let minEnemyETA = Infinity;
            for (let i = 0; i < knownThreats.length; i++) {
                const th = knownThreats[i];
                const dBomb = Math.hypot(th.x - c4State.plantX, th.y - c4State.plantY);
                const clearShotNow = !bombInSmoke &&
                    !isInsideSmoke(th.x, th.y, 12) &&
                    getMapLineOfSight(th.x, th.y, c4State.plantX, c4State.plantY) &&
                    dBomb <= (th.isAWP ? 820 : 620);

                const eta = clearShotNow
                    ? 0
                    : (Math.max(0, dBomb - 150) / 205) + 0.45;
                if (eta < minEnemyETA) minEnemyETA = eta;
            }

            if (minEnemyETA >= totalDefuseSec + (ctDefuseGenes.farEnemyMarginSec ?? 0.5)) {
                if (canTouchBomb) {
                    onEvoCTDefuseDecision(bot, "STICK_DEFUSE", "ENEMY_FAR");
                    return "STICK_DEFUSE";
                }
                if (allowDefuseSmoke && bot.hasSmoke && !bombInSmoke && minEnemyETA >= totalDefuseSec + 1.8 && c4State.timer > totalDefuseSec + 2.2) {
                    return "SMOKE_BOMB";
                }
                onEvoCTDefuseDecision(bot, "DEFUSE_BOMB", "ENEMY_FAR");
                return "DEFUSE_BOMB";
            }
        }

        // B) Teammate Marking / Cover Trust: insist on sticking even with nearby enemies if teammates are marking them
        const coveringAllies = countCoveringCTTeammates(bot, knownThreats, bombInSmoke);
        const minThreatDist = knownThreats.length > 0
            ? Math.min(...knownThreats.map(th => Math.hypot(th.x - bot.x, th.y - bot.y)))
            : Infinity;
        const visibleCloseThreat = (closestEnemy && Math.hypot(closestEnemy.x - bot.x, closestEnemy.y - bot.y) < (ctDefuseGenes.coveredStickEnemyDist ?? 175) &&
            !bombInSmoke && getMapLineOfSight(closestEnemy.x, closestEnemy.y, bot.x, bot.y));
        const nearlyFinishedDefuse = bot.isDefusing && (c4State.defuseProgress || 0) >= (ctDefuseGenes.stickProgressThreshold ?? 0.65) && remSelf <= 1.75;
        const enoughHp = (bot.health || 100) >= (ctDefuseGenes.stickMinHp ?? 55);

        const canTrustCoverToStick = coveringAllies >= (ctDefuseGenes.minCoverAllies ?? 1) &&
            enoughHp &&
            minThreatDist >= 110 &&
            (!visibleCloseThreat || nearlyFinishedDefuse) &&
            !shouldHuntAWPFirst;

        if (canTrustCoverToStick) {
            if (canTouchBomb) {
                onEvoCTDefuseDecision(bot, "STICK_DEFUSE", "TEAMMATE_COVER");
                return "STICK_DEFUSE";
            }
            if (!priorityEnemy && !closestEnemy) {
                if (allowDefuseSmoke && bot.hasSmoke && !bombInSmoke && c4State.timer > remSelf + 2.2) {
                    return "SMOKE_BOMB";
                }
                onEvoCTDefuseDecision(bot, "DEFUSE_BOMB", "TEAMMATE_COVER");
                return "DEFUSE_BOMB";
            }
        }
    }

    // 3. Visible enemy -> break defuse and fight first (base third-system rule)
    if (priorityEnemy || closestEnemy) {
        return "FIGHT_FIRST";
    }

    // 3B. Post-plant enemy AWP known alive -> coordinate multi-angle kill before defusing while clock permits
    if (shouldHuntAWPFirst) {
        return isDefuser ? "HUNT_AWP" : "COVER_CHOKE";
    }

    // 4. Man advantage -> skip fakes & corner sweeps; smoke if available and commit straight to defusing
    if (isDefuser && hasManAdvantage) {
        if (allowDefuseSmoke && bot.hasSmoke && !bombInSmoke && c4State.timer > timeNeeded + 2.0) {
            return "SMOKE_BOMB";
        }
        return "DEFUSE_BOMB";
    }

    // 5. Fresh gunshot, footsteps, or teammate sighting on site -> locate & clear enemy before defusing
    if (aliveEnemies > 0 && c4State.timer > timeNeeded + 2.5) {
        const recentLocalThreat = bot.lastHeardSound && (world.gameTime - bot.lastHeardSound.time < 2.6) &&
            Math.hypot(bot.lastHeardSound.x - c4State.plantX, bot.lastHeardSound.y - c4State.plantY) < 420;
        const freshSiteIntel = Object.values(world.sharedEnemyIntelCT || {}).some(intel =>
            intel && intel.enemy && !intel.enemy.isDead && !intel.isSpotCleared &&
            (world.gameTime - intel.time < 3.5) &&
            Math.hypot(intel.x - c4State.plantX, intel.y - c4State.plantY) < 460
        );
        if (recentLocalThreat || freshSiteIntel) {
            return "FIGHT_FIRST";
        }
    }

    const isSoloCTClutch = world.livingCT.length === 1;

    // 6. Fake-Defuse Quota & Reactive Cover Bait (tuned by CT Defuse mutation when in DOOM)
    if (isDefuser && aliveEnemies >= 1) {
        if (bot.fakeDefuseBaitUntil && world.gameTime < bot.fakeDefuseBaitUntil) {
            return "HOLD_FAKE_BAIT";
        }
        if (isSoloCTClutch && (bot.fakeDefusesRemaining || 0) > 1) {
            bot.fakeDefusesRemaining = 1;
        }
        const rawFakes = bot.fakeDefusesRemaining !== undefined ? bot.fakeDefusesRemaining : 0;
        let effectiveFakeCap = retakeCfg ? retakeCfg.fakeDefuseCap : rawFakes;
        if (ctDefuseGenes) {
            effectiveFakeCap = Math.min(effectiveFakeCap, ctDefuseGenes.fakeCountCap ?? effectiveFakeCap);
        }
        const fakesLeft = Math.min(effectiveFakeCap, rawFakes);
        const minFakeClock = isSoloCTClutch ? (timeNeeded + 6.5) : (timeNeeded + 4.2);

        const enemyInBaitRange = !ctDefuseGenes ||
            knownThreats.length < aliveEnemies ||
            knownThreats.some(th => Math.hypot(th.x - c4State.plantX, th.y - c4State.plantY) <= (ctDefuseGenes.fakeBaitRange ?? 340));

        if (fakesLeft > 0 && enemyInBaitRange && c4State.timer > minFakeClock) {
            onEvoCTDefuseDecision(bot, "FAKE_DEFUSE", "BAIT_NEARBY");
            return "FAKE_DEFUSE";
        }
    }

    // 7. Sweep close uncleared bombsite pockets only when teammates cover or solo CT is still far from the bomb
    if (isDefuser && !bot.isDefusing && !isSoloCTClutch && aliveEnemies > 0 &&
        distToBombNow > 160 && c4State.timer > timeNeeded + 6.5) {
        const unclearedPocket = getNextUnclearedSitePocket(c4State.plantSite || "A");
        if (unclearedPocket) {
            return "CLEAR_SITE";
        }
    }

    // 8. Drop smoke on bomb before committing to a full defuse
    if (allowDefuseSmoke && isDefuser && bot.hasSmoke && !bombInSmoke && c4State.timer > timeNeeded + 2.0) {
        return "SMOKE_BOMB";
    }

    if (isDefuser) onEvoCTDefuseDecision(bot, "DEFUSE_BOMB", "STANDARD");
    return isDefuser ? "DEFUSE_BOMB" : "COVER_CHOKE";
}

/* ==========================================================================
   ADAPTIVE T-SIDE ROTATION ENGINE
   ========================================================================== */
function isPointInTacticalSector(x, y, sectorKey) {
    if (sectorKey === "A") return x >= 880 && y <= 660;
    if (sectorKey === "B") return x >= 1180 && y >= 1380;
    if (sectorKey === "MID") return x >= 920 && x <= 1880 && y > 660 && y < 1380;
    return false;
}

function getCTPresenceCentroid(sectorKey) {
    const pts = [];
    const pushPt = (x, y) => {
        if (Number.isFinite(x) && Number.isFinite(y) && isPointInTacticalSector(x, y, sectorKey)) {
            pts.push({ x, y });
        }
    };

    for (const id in (world.sharedEnemyIntelT || {})) {
        const intel = world.sharedEnemyIntelT[id];
        if (intel && intel.enemy && !intel.enemy.isDead && !intel.isSpotCleared && (world.gameTime - intel.time <= 5.5)) {
            pushPt(intel.x, intel.y);
        }
    }
    const aliveTs = world.livingT.filter(t => t && !t.isDead);
    for (let i = 0; i < aliveTs.length; i++) {
        const s = aliveTs[i].lastHeardSound;
        if (s && s.shooter && !s.shooter.isDead && s.shooter.team === "CT" && (world.gameTime - s.time <= 5.0)) {
            pushPt(s.x, s.y);
        }
    }
    for (let i = 0; i < (world.recentAcousticEvents || []).length; i++) {
        const ev = world.recentAcousticEvents[i];
        if (ev && ev.team === "CT" && (!ev.shooter || !ev.shooter.isDead) && (world.gameTime - ev.time <= 3.5)) {
            pushPt(ev.x, ev.y);
        }
    }
    if (pts.length > 0) {
        let sx = 0, sy = 0;
        for (let i = 0; i < pts.length; i++) { sx += pts[i].x; sy += pts[i].y; }
        return { x: sx / pts.length, y: sy / pts.length };
    }
    if (sectorKey === "MID") return { x: 1290, y: 1080 };
    if (sectorKey === "B") return { x: 1880, y: 1715 };
    return { x: 1410, y: 240 };
}

function countDistinctCTPresence(sectorKey) {
    const clusters = [];
    const addCue = (x, y) => {
        if (!isPointInTacticalSector(x, y, sectorKey)) return;
        if (!clusters.some(c => Math.hypot(c.x - x, c.y - y) < 115)) {
            clusters.push({ x, y });
        }
    };

    // 1. Visual intel from T teammates (living CTs only)
    for (const id in world.sharedEnemyIntelT) {
        const intel = world.sharedEnemyIntelT[id];
        if (intel && intel.enemy && !intel.enemy.isDead && !intel.isSpotCleared && (world.gameTime - intel.time <= 5.5)) {
            addCue(intel.x, intel.y);
        }
    }

    // 2. Footstep & gunfire cues heard by any living T (living CTs only)
    const aliveTs = world.livingT.filter(t => t && !t.isDead);
    for (let i = 0; i < aliveTs.length; i++) {
        const s = aliveTs[i].lastHeardSound;
        if (s && s.shooter && !s.shooter.isDead && s.shooter.team === "CT" && (world.gameTime - s.time <= 5.0)) {
            addCue(s.x, s.y);
        }
    }

    // 3. Global acoustic events (ignore gunfire from already-eliminated CTs)
    for (let i = 0; i < world.recentAcousticEvents.length; i++) {
        const ev = world.recentAcousticEvents[i];
        if (ev && ev.team === "CT" && (!ev.shooter || !ev.shooter.isDead) && (world.gameTime - ev.time <= 3.5)) {
            addCue(ev.x, ev.y);
        }
    }

    return clusters.length;
}

function hasTOffensiveUtilityAtSite(siteKey) {
    const activeGrenade = (world.grenades || []).some(g =>
        g && g.owner?.team === "T" && isPointInTacticalSector(g.x, g.y, siteKey)
    );
    const activeReservation = (world.teamUtilityReservations || []).some(r =>
        r && r.team === "T" && world.gameTime < r.expiresAt && isPointInTacticalSector(r.x, r.y, siteKey)
    );
    const activeFire = (world.firePatches || []).some(f =>
        f && f.life > 0.8 && f.owner?.team === "T" && isPointInTacticalSector(f.x, f.y, siteKey)
    );
    const activeSmoke = (world.smokeClouds || []).some(c =>
        c && c.life > 5.0 && c.owner?.team === "T" && isPointInTacticalSector(c.x, c.y, siteKey)
    );
    return activeGrenade || activeReservation || activeFire || activeSmoke;
}

function isTargetSiteCleanOrAdvantaged(targetSiteKey, ctAtTarget, ctAtOpposite, ctAtMid, tsNearTarget) {
    // 1. Entry pick already opened this site
    const allCTs = [world.player, ...(world.bots || [])].filter(e => e && e.team === "CT");
    const ctDiedAtTarget = allCTs.some(c => c.isDead && isPointInTacticalSector(c.x, c.y, targetSiteKey));
    if (ctDiedAtTarget && ctAtTarget <= tsNearTarget) return true;

    // 2. Ts already spent offensive utility to clear/isolate this site — execute instead of abandoning it
    if (hasTOffensiveUtilityAtSite(targetSiteKey) && ctAtTarget <= Math.max(1, tsNearTarget)) return true;

    // 3. Enemy firing lines / intel elsewhere prove at most 1 CT can be on our site
    const maxPossibleCTsAtTarget = Math.max(ctAtTarget, world.livingCT.length - ctAtOpposite - ctAtMid);
    if (maxPossibleCTsAtTarget <= 1 && tsNearTarget >= 1) return true;

    // 4. Strong local positional & numbers advantage at our target site
    if (tsNearTarget >= 2 && ctAtTarget < tsNearTarget) return true;
    if (ctAtTarget === 0 && tsNearTarget >= 1) return true;

    return false;
}

function hasCTDefensiveUtilityAtSite(siteKey) {
    const smokesAtSite = world.smokeClouds.some(c =>
        c.life > 1.5 && c.owner?.team === "CT" && isPointInTacticalSector(c.x, c.y, siteKey)
    );
    const firesAtSite = world.firePatches.some(f =>
        f.life > 1.2 && (f.owner?.team === "CT" || f.team === "CT") && isPointInTacticalSector(f.x, f.y, siteKey)
    );
    return smokesAtSite || firesAtSite;
}

function updateTEngagementStalemateTracker(targetSiteKey) {
    if (!world.tEngagementStalemate || world.tEngagementStalemate.round !== matchState.roundNumber) {
        world.tEngagementStalemate = {
            round: matchState.roundNumber,
            site: targetSiteKey,
            startTime: null,
            lastContactAt: -99,
            pivotsThisRound: 0
        };
    }

    const st = world.tEngagementStalemate;
    if (st.site !== targetSiteKey) {
        st.site = targetSiteKey;
        st.startTime = null;
        st.lastContactAt = -99;
    }

    const siteRect = targetSiteKey === "B" ? MAP.siteB : MAP.siteA;
    const aliveTs = world.livingT.filter(t => t && !t.isDead);
    const tsInArea = aliveTs.filter(t =>
        isPointInTacticalSector(t.x, t.y, targetSiteKey) ||
        Math.hypot(siteRect.safeSpot.x - t.x, siteRect.safeSpot.y - t.y) < 760
    );

    if (tsInArea.length === 0) {
        if (st.startTime !== null && (world.gameTime - st.lastContactAt) > 2.5) {
            st.startTime = null;
        }
        return 0;
    }

    // Real engagement only (active duel, recent hit, fresh visual CT sighting, distress call, or CT gunfire in sector)
    const activeDuelOrHit = tsInArea.some(t =>
        Boolean(t.targetEnemy && !t.targetEnemy.isDead) ||
        Boolean(t.lastHitBy && !t.lastHitBy.isDead && (world.gameTime - (t.lastHitTime || -99)) <= 2.2)
    );
    const freshVisualContact = Object.values(world.sharedEnemyIntelT || {}).some(intel =>
        intel && intel.enemy && !intel.enemy.isDead && !intel.isSpotCleared &&
        (world.gameTime - intel.time) <= 2.2 &&
        isPointInTacticalSector(intel.x, intel.y, targetSiteKey)
    );
    const freshDistress = (world.squadHelpSignals || []).some(sig =>
        sig && sig.team === "T" && (world.gameTime - sig.time) <= 2.2 &&
        (!sig.targetEnemy || !sig.targetEnemy.isDead) &&
        isPointInTacticalSector((sig.approxPos || sig.enemyPos).x, (sig.approxPos || sig.enemyPos).y, targetSiteKey)
    );
    const freshCTReturnFire = (world.recentAcousticEvents || []).some(ev =>
        ev && ev.team === "CT" && (!ev.shooter || !ev.shooter.isDead) &&
        (world.gameTime - ev.time) <= 2.2 &&
        isPointInTacticalSector(ev.x, ev.y, targetSiteKey)
    );

    if (activeDuelOrHit || freshVisualContact || freshDistress || freshCTReturnFire) {
        if (st.startTime === null) st.startTime = world.gameTime;
        st.lastContactAt = world.gameTime;
    } else if (st.startTime !== null && (world.gameTime - st.lastContactAt) > 2.5) {
        st.startTime = null;
    }

    return st.startTime !== null ? (world.gameTime - st.startTime) : 0;
}

/* ==========================================================================
   DYNAMIC TACTICAL CHOKE-NODE GRAPH (REPLACES FIXED WAYPOINT PATHWAYS)
   ========================================================================== */
const TACTICAL_NAV_GRAPH = {
    T_WEST_COURTYARD: { x: 870,  y: 880,  lane: "SPINE", neighbors: ["T_WEST_MID_PLAZA", "MID_COURTYARD", "A_LONG_CORNER", "A_SHORT_ENTRY"] },
    T_WEST_MID_PLAZA: { x: 870,  y: 1120, lane: "SPINE", neighbors: ["T_WEST_COURTYARD", "T_NW_MAZE_PLAZA", "MID_COURTYARD"] },
    MID_COURTYARD:    { x: 1120, y: 1080, lane: "MID",   isMidCourtyard: true, neighbors: ["T_WEST_COURTYARD", "T_WEST_MID_PLAZA", "MID_DOORS"] },
    T_NW_MAZE_PLAZA:  { x: 870,  y: 1480, lane: "SPINE", neighbors: ["T_WEST_MID_PLAZA", "WEST_MAZE_PLAZA"] },
    WEST_MAZE_PLAZA:  { x: 900,  y: 1715, lane: "SPINE", neighbors: ["T_NW_MAZE_PLAZA", "MAZE_W_TOP", "MAZE_W_MID", "MAZE_W_BOT"] },

    A_LONG_CORNER:    { x: 910,  y: 200,  lane: "A_LONG",  neighbors: ["T_WEST_COURTYARD", "A_LONG_MID", "A_WALL_GAP"] },
    A_LONG_MID:       { x: 1410, y: 180,  lane: "A_LONG",  neighbors: ["A_LONG_CORNER", "A_WALL_GAP", "A_LONG_RAMP"] },
    A_LONG_RAMP:      { x: 1860, y: 180,  lane: "A_LONG",  neighbors: ["A_LONG_MID", "SITE_A"] },
    A_WALL_GAP:       { x: 1280, y: 445,  lane: "A_GAP",   neighbors: ["A_LONG_CORNER", "A_LONG_MID", "A_SHORT_ENTRY"] },
    A_SHORT_ENTRY:    { x: 1350, y: 545,  lane: "A_SHORT", neighbors: ["T_WEST_COURTYARD", "A_WALL_GAP", "A_SHORT_CATWALK"] },
    A_SHORT_CATWALK:  { x: 1715, y: 542,  lane: "A_SHORT", neighbors: ["A_SHORT_ENTRY", "CATWALK_STAIRS", "A_SHORT_DOOR"] },
    A_SHORT_DOOR:     { x: 2038, y: 465,  lane: "A_SHORT", neighbors: ["A_SHORT_CATWALK", "SITE_A"] },

    MID_DOORS:        { x: 1290, y: 1080, lane: "MID",       isMidDoor: true, neighbors: ["MID_COURTYARD", "CT_MID"] },
    CT_MID:           { x: 1490, y: 1145, lane: "MID",       isMidDoor: true, neighbors: ["MID_DOORS", "CATWALK_STAIRS", "MID_CONNECTOR", "CT_RAMP"] },
    CATWALK_STAIRS:   { x: 1755, y: 675,  lane: "A_SHORT",   isMidDoor: true, neighbors: ["CT_MID", "A_SHORT_CATWALK", "CT_RAMP"] },
    CT_RAMP:          { x: 2225, y: 695,  lane: "A_CT_RAMP", isMidDoor: true, neighbors: ["CT_MID", "CATWALK_STAIRS", "B_DOORS_OUT", "SITE_A"] },
    MID_CONNECTOR:    { x: 1733, y: 1420, lane: "CONNECTOR", isMidDoor: true, neighbors: ["CT_MID", "MAZE_M_TOP", "MAZE_E_TOP", "B_DOORS_OUT"] },
    B_DOORS_OUT:      { x: 2310, y: 1320, lane: "B_DOORS",   isMidDoor: true, neighbors: ["MID_CONNECTOR", "CT_RAMP", "SITE_B"] },

    MAZE_W_TOP:       { x: 1350, y: 1520, lane: "MAZE_TOP", neighbors: ["WEST_MAZE_PLAZA", "MAZE_W_MID", "MAZE_M_TOP"] },
    MAZE_W_MID:       { x: 1350, y: 1715, lane: "MAZE_MID", neighbors: ["WEST_MAZE_PLAZA", "MAZE_W_TOP", "MAZE_W_BOT", "MAZE_M_MID"] },
    MAZE_W_BOT:       { x: 1350, y: 1900, lane: "MAZE_BOT", neighbors: ["WEST_MAZE_PLAZA", "MAZE_W_MID", "MAZE_M_BOT"] },
    MAZE_M_TOP:       { x: 1665, y: 1525, lane: "MAZE_TOP", neighbors: ["MAZE_W_TOP", "MAZE_M_MID", "MID_CONNECTOR", "MAZE_E_TOP"] },
    MAZE_M_MID:       { x: 1635, y: 1695, lane: "MAZE_MID", neighbors: ["MAZE_W_MID", "MAZE_M_TOP", "MAZE_M_BOT", "MAZE_E_MID"] },
    MAZE_M_BOT:       { x: 1635, y: 1860, lane: "MAZE_BOT", neighbors: ["MAZE_W_BOT", "MAZE_M_MID", "MAZE_E_BOT"] },
    MAZE_E_TOP:       { x: 2040, y: 1561, lane: "MAZE_TOP", neighbors: ["MAZE_M_TOP", "MID_CONNECTOR", "SITE_B"] },
    MAZE_E_MID:       { x: 2050, y: 1712, lane: "MAZE_MID", neighbors: ["MAZE_M_MID", "SITE_B"] },
    MAZE_E_BOT:       { x: 2050, y: 1866, lane: "MAZE_BOT", neighbors: ["MAZE_M_BOT", "SITE_B"] },

    SITE_A:           { x: 2050, y: 135,  lane: "SITE_A", neighbors: ["A_LONG_RAMP", "A_SHORT_DOOR", "CT_RAMP"] },
    SITE_B:           { x: 2280, y: 1820, lane: "SITE_B", neighbors: ["MAZE_E_TOP", "MAZE_E_MID", "MAZE_E_BOT", "B_DOORS_OUT"] }
};

function getNodeDynamicCost(bot, nodeId, node, targetSiteKey, roundElapsed) {
    // 140 baseline keeps Dijkstra strictly non-negative while letting winning nodes (-135) undercut neutral nodes
    let penalty = 140;
    if (!isSectorRecentlyCleared("T", node.x, node.y, 135)) {
        penalty += getPersistentNodeCost("T", nodeId, node.x, node.y, "PRE_PLANT");
    }
    // 0. Called-off / retreated chokes (Mid Doors, A Long, A Short, Maze, etc.)
    if (world.tAvoidNodes?.round === matchState.roundNumber && Array.isArray(world.tAvoidNodes.zones)) {
        for (let i = 0; i < world.tAvoidNodes.zones.length; i++) {
            const az = world.tAvoidNodes.zones[i];
            if (!az || world.gameTime >= az.expiresAt) continue;
            const avoidEntireMid = az.sector === "MID" &&
                (node.isMidDoor || node.isMidCourtyard || node.lane === "MID" || node.lane === "CONNECTOR");
            if (avoidEntireMid || Math.hypot(node.x - az.x, node.y - az.y) <= (az.radius || 300)) {
                penalty += 1450;
            }
        }
    }

    // 0B. Strict Cross-Site Sector Fence (Pre-Plant T Only — never restricts CT retakes or long flanks)
    if (bot.team === "T" && !c4State.isPlanted) {
        const isBOnlyNode = node.lane === "MAZE_TOP" || node.lane === "MAZE_MID" || node.lane === "MAZE_BOT" ||
            node.lane === "CONNECTOR" || node.lane === "B_DOORS" || node.lane === "SITE_B";
        const isAOnlyNode = node.lane === "A_LONG" || node.lane === "A_GAP" || node.lane === "A_SHORT" ||
            node.lane === "A_CT_RAMP" || node.lane === "SITE_A";

        if (targetSiteKey === "A" && isBOnlyNode) {
            const botEscapingB = bot.x >= 1140 && bot.y >= 1340;
            const movingOutOfB = botEscapingB && node.x <= bot.x + 40 && node.lane !== "B_DOORS" && node.lane !== "SITE_B";
            if (!movingOutOfB) {
                penalty += 3200;
            }
        } else if (targetSiteKey === "B" && isAOnlyNode) {
            const botEscapingA = bot.x >= 880 && bot.y <= 720;
            const movingOutOfA = botEscapingA && node.x <= bot.x + 40 && node.lane !== "A_CT_RAMP" && node.lane !== "SITE_A";
            if (!movingOutOfA) {
                penalty += 3200;
            }
        }
    }

    // 1. Active Molotov fire on node
    if (world.firePatches.some(f => f && f.life > 0.45 && Math.hypot(node.x - f.x, node.y - f.y) < (f.radius + 36))) {
        penalty += 1400;
    }
    // 2. Hostile un-flashed smoke blocking node
    if (!bot.smokePushCommitted && isInsideSmoke(node.x, node.y, 20)) {
        penalty += 420;
    }
    // 3. Recent teammate death zone on node
    const deathZones = world.tacticalIntel?.deathZones?.T || [];
    if (deathZones.some(dz => !dz.cleared && world.gameTime < dz.expiresAt && Math.hypot(node.x - dz.x, node.y - dz.y) < 145)) {
        penalty += 680;
    }
    // 4. Killer hotzones (standing spot + 540px rifle sightline over the node) & active AWP sightline
    const hotzones = world.tacticalIntel?.killerHotzones?.T || [];
    for (let i = 0; i < hotzones.length; i++) {
        const hz = hotzones[i];
        if (!hz || isSpotTemporarilyCleared(hz)) continue;
        const dHz = Math.hypot(hz.x - node.x, hz.y - node.y);
        if (dHz < 185) {
            penalty += Math.min(950, (hz.kills || 1) * 300);
        } else if (dHz <= 540 && !isInsideSmoke(node.x, node.y, 20) && getMapLineOfSight(hz.x, hz.y, node.x, node.y)) {
            penalty += Math.min(580, (hz.kills || 1) * 195);
        }
    }
    const savedDangerNodes = getPersistentDangerSpotsForBot(bot, "PRE_PLANT", 2400);
    for (let i = 0; i < savedDangerNodes.length; i++) {
        const sd = savedDangerNodes[i];
        if (isSectorRecentlyCleared("T", sd.x, sd.y, 135)) continue;
        const dSd = Math.hypot(sd.x - node.x, sd.y - node.y);
        if (dSd < 185) {
            penalty += Math.min(560, (sd.count || 1) * 145);
        } else if (dSd <= 520 && !isInsideSmoke(node.x, node.y, 20) && getMapLineOfSight(sd.x, sd.y, node.x, node.y)) {
            penalty += Math.min(360, (sd.count || 1) * 95);
        }
    }
    const awpLine = isPointInAWPSightline("T", node.x, node.y);
    if (awpLine) penalty += 540;

    // AWP_PREVENT linked cluster lock: penalize every linked lane (e.g. Top + Mid + Bottom Maze together)
    const tAWPLock = world.awpClusterLocks?.T;
    if (tAWPLock && tAWPLock.round === matchState.roundNumber && world.gameTime < tAWPLock.expiresAt &&
        tAWPLock.mode === "AWP_PREVENT" && Array.isArray(tAWPLock.lanes) && tAWPLock.lanes.includes(node.lane)) {
        penalty += 1250;
    }

    // 5. Caller-driven prong cohesion: light enough that proven killer/danger nodes still divert into adjacent lanes
    const tCallerDir = (world.tCallerState?.round === matchState.roundNumber)
        ? world.tCallerState.directives?.[bot.id]
        : null;
    const callerProngLanes = Array.isArray(tCallerDir?.prongLanes) ? tCallerDir.prongLanes : null;
    const callerUsesMid = Boolean(callerProngLanes && callerProngLanes.includes("MID"));

    if (callerProngLanes) {
        if (!callerProngLanes.includes(node.lane) && node.lane !== "SPINE" && node.lane !== "SITE_A" && node.lane !== "SITE_B") {
            penalty += 260;
        }
        if (callerUsesMid && (node.isMidCourtyard || node.isMidDoor)) {
            penalty -= 110;
        }
    }

    // 6. Keep pack together: zero penalty for up to 3 teammates in the same prong lane (only light overflow in tight Maze)
    if (node.lane !== "SPINE" && node.lane !== "SITE_A" && node.lane !== "SITE_B") {
        let sameLaneAllies = 0;
        const aliveTs = world.livingT || [];
        for (let i = 0; i < aliveTs.length; i++) {
            const m = aliveTs[i];
            if (!m || m === bot || m.isDead) continue;
            if (m.dynamicNodePlan?.nodeIds?.includes(nodeId)) sameLaneAllies++;
        }
        const inOwnCallerProng = Boolean(callerProngLanes && callerProngLanes.includes(node.lane));
        if (bot.hasC4 && !c4State.isPlanted && sameLaneAllies > 0 && penalty < 650) {
            // Pull C4 carrier onto the exact corridor nodes its escorts are pushing
            penalty -= Math.min(125, sameLaneAllies * 65);
        } else if (!inOwnCallerProng) {
            penalty += sameLaneAllies * 110;
        } else if (sameLaneAllies >= 4 && node.lane.startsWith("MAZE_")) {
            penalty += 90;
        }
    }

    // 7. Squad-shared per-round prong variation + continuity discount for current committed nodes (stops mid-corridor U-turns)
    const prongSeed = tCallerDir?.prongId ? tCallerDir.prongId.charCodeAt(0) : 1;
    const sharedLaneHash = Math.abs(Math.sin((matchState.roundNumber || 1) * 19.3 + prongSeed * 5.7 + node.x * 0.013)) * 85;
    penalty += sharedLaneHash;

    if (bot.dynamicNodePlan?.siteKey === targetSiteKey &&
        Array.isArray(bot.dynamicNodePlan.nodeIds) &&
        bot.dynamicNodePlan.nodeIds.includes(nodeId) &&
        penalty < 650) {
        penalty -= 95;
    }

    return Math.max(0, penalty);
}

export function resolveDynamicTNodePath(bot, targetSiteKey = "A") {
    const goalId = targetSiteKey === "B" ? "SITE_B" : "SITE_A";
    const goalNode = TACTICAL_NAV_GRAPH[goalId];
    const roundElapsed = getRoundElapsed();

    // Reuse cached dynamic path for 1.8s unless target site changed or an upcoming node became blocked/avoided
    const cached = bot.dynamicNodePlan;
    if (cached && cached.siteKey === targetSiteKey && world.gameTime < cached.replanAt && cached.points?.length > 0) {
        const upcoming = cached.points.slice(Math.max(0, bot.planIndex || 0), (bot.planIndex || 0) + 2);
        const avoidZones = (world.tAvoidNodes?.round === matchState.roundNumber) ? (world.tAvoidNodes.zones || []) : [];
        const blockedAhead = upcoming.some(pt =>
            world.firePatches.some(f => f.life > 0.45 && Math.hypot(pt.x - f.x, pt.y - f.y) < (f.radius + 32)) ||
            (!bot.smokePushCommitted && isInsideSmoke(pt.x, pt.y, 18)) ||
            (world.tacticalIntel?.deathZones?.T || []).some(dz => !dz.cleared && world.gameTime < dz.expiresAt && Math.hypot(pt.x - dz.x, pt.y - dz.y) < 130) ||
            avoidZones.some(az => az && world.gameTime < az.expiresAt && Math.hypot(pt.x - az.x, pt.y - az.y) <= (az.radius || 300)) ||
            isPointInPreventedAWPCluster("T", pt.x, pt.y)
        );
        if (!blockedAhead) {
            return cached.points;
        }
    }

    // Already close to the site: go straight to the site node
    if (Math.hypot(goalNode.x - bot.x, goalNode.y - bot.y) <= 240) {
        const directPts = [{ x: goalNode.x, y: goalNode.y }];
        bot.dynamicNodePlan = { siteKey: targetSiteKey, nodeIds: [goalId], points: directPts, replanAt: world.gameTime + 1.8 };
        bot.planIndex = 0;
        bot.maxPlanIndex = 0;
        return directPts;
    }

    // Seed Dijkstra from the 2 closest walkable nodes around the bot
    const nodeIds = Object.keys(TACTICAL_NAV_GRAPH);
    const startCands = nodeIds
        .map(id => {
            const n = TACTICAL_NAV_GRAPH[id];
            const d = Math.hypot(n.x - bot.x, n.y - bot.y);
            const hasLOS = getMapLineOfSight(bot.x, bot.y, n.x, n.y);
            return { id, score: d * (hasLOS ? 0.85 : 1.15) };
        })
        .sort((a, b) => a.score - b.score)
        .slice(0, 2);

    const distMap = {};
    const prevMap = {};
    const unvisited = new Set(nodeIds);
    for (let i = 0; i < nodeIds.length; i++) distMap[nodeIds[i]] = Infinity;
    for (let i = 0; i < startCands.length; i++) {
        const sc = startCands[i];
        const sn = TACTICAL_NAV_GRAPH[sc.id];
        distMap[sc.id] = sc.score + getNodeDynamicCost(bot, sc.id, sn, targetSiteKey, roundElapsed);
    }

    while (unvisited.size > 0) {
        let curId = null;
        let bestD = Infinity;
        unvisited.forEach(id => {
            if (distMap[id] < bestD) {
                bestD = distMap[id];
                curId = id;
            }
        });
        if (!curId || curId === goalId || bestD === Infinity) break;
        unvisited.delete(curId);

        const curNode = TACTICAL_NAV_GRAPH[curId];
        const neighbors = curNode.neighbors || [];
        for (let i = 0; i < neighbors.length; i++) {
            const nxtId = neighbors[i];
            if (!unvisited.has(nxtId)) continue;
            const nxtNode = TACTICAL_NAV_GRAPH[nxtId];
            if (!nxtNode) continue;

            const edgeDist = Math.hypot(nxtNode.x - curNode.x, nxtNode.y - curNode.y);
            const nodeCost = getNodeDynamicCost(bot, nxtId, nxtNode, targetSiteKey, roundElapsed);
            const alt = bestD + edgeDist + nodeCost;
            if (alt < distMap[nxtId]) {
                distMap[nxtId] = alt;
                prevMap[nxtId] = curId;
            }
        }
    }

    const chosenIds = [];
    let walk = goalId;
    while (walk) {
        chosenIds.unshift(walk);
        walk = prevMap[walk] || null;
        if (chosenIds.length > 18) break;
    }

    // Drop leading nodes the bot has reached, wall-hugged abeam of, or passed toward the next node
    while (chosenIds.length >= 2) {
        const n0 = TACTICAL_NAV_GRAPH[chosenIds[0]];
        const n1 = TACTICAL_NAV_GRAPH[chosenIds[1]];
        const d0 = Math.hypot(n0.x - bot.x, n0.y - bot.y);
        const passedN0 = d0 < 165 &&
            ((bot.x - n0.x) * (n1.x - n0.x) + (bot.y - n0.y) * (n1.y - n0.y)) >= 0 &&
            getMapLineOfSight(bot.x, bot.y, n1.x, n1.y);
        if (d0 < 75 || passedN0 ||
            Math.hypot(n1.x - bot.x, n1.y - bot.y) < Math.hypot(n1.x - n0.x, n1.y - n0.y)) {
            chosenIds.shift();
        } else {
            break;
        }
    }

    const points = chosenIds.map(id => ({ x: TACTICAL_NAV_GRAPH[id].x, y: TACTICAL_NAV_GRAPH[id].y }));
    const oldRouteKey = cached?.nodeIds ? cached.nodeIds.join(">") : "";
    const newRouteKey = chosenIds.join(">");

    for (let i = 0; i < chosenIds.length; i++) {
        recordPersistentPathUsage("T", "NODE", chosenIds[i]);
    }
    bot.dynamicNodePlan = {
        siteKey: targetSiteKey,
        nodeIds: chosenIds,
        points,
        replanAt: world.gameTime + 1.8
    };
    if (oldRouteKey !== newRouteKey) {
        bot.planIndex = 0;
        bot.maxPlanIndex = 0;
    }
    return points;
}

function getCTNodeDynamicCost(bot, nodeId, node, targetSiteKey, roundElapsed) {
    let penalty = 140;
    if (!isSectorRecentlyCleared("CT", node.x, node.y, 135)) {
        penalty += getPersistentNodeCost("CT", nodeId, node.x, node.y, "PRE_PLANT");
    }

    // 1. Keep pre-plant CT rollouts on CT-controlled territory (never wrap through T Spawn / deep T lanes)
    if (node.lane === "SPINE" || node.isMidCourtyard || node.x < 1260) {
        penalty += 3000;
    }
    if (targetSiteKey === "A" && (node.lane === "SITE_B" || node.lane === "MAZE_BOT" || node.lane === "MAZE_MID")) {
        penalty += 1800;
    } else if (targetSiteKey === "B" && (node.lane === "SITE_A" || node.lane === "A_LONG" || node.lane === "A_GAP")) {
        penalty += 1800;
    }

    // 2. Active Molotov fire & hostile smoke
    if (world.firePatches.some(f => f && f.life > 0.45 && Math.hypot(node.x - f.x, node.y - f.y) < (f.radius + 36))) {
        penalty += 1400;
    }
    if (!bot.smokePushCommitted && isInsideSmoke(node.x, node.y, 20)) {
        penalty += 380;
    }

    // 3. Recent CT death zones & active AWP sightlines / AWP_PREVENT locks
    const deathZones = world.tacticalIntel?.deathZones?.CT || [];
    if (deathZones.some(dz => !dz.cleared && world.gameTime < dz.expiresAt && Math.hypot(node.x - dz.x, node.y - dz.y) < 145)) {
        penalty += 650;
    }
    if (bot.getEquippedKey?.() !== "AWP") {
        if (isPointInAWPSightline("CT", node.x, node.y)) {
            penalty += 540;
        }
        const ctAWPLock = world.awpClusterLocks?.CT;
        if (ctAWPLock && ctAWPLock.round === matchState.roundNumber && world.gameTime < ctAWPLock.expiresAt &&
            ctAWPLock.mode === "AWP_PREVENT" && Array.isArray(ctAWPLock.lanes) && ctAWPLock.lanes.includes(node.lane)) {
            penalty += 1250;
        }
        // Previous-round AWP kill memory during its recorded timing window (until smoked or cleared)
        const awpMem = world.awpDangerMemory?.CT || [];
        for (let i = 0; i < awpMem.length; i++) {
            const spot = awpMem[i];
            if (!spot || (spot.roundRoll ?? 0) >= (spot.smokeChance ?? 0)) continue;
            if (roundElapsed < Math.max(1.5, spot.roundElapsed - 4.5) || roundElapsed > spot.roundElapsed + 9.5) continue;
            if (isSectorRecentlyCleared("CT", spot.awpX, spot.awpY, 130) || isInsideSmoke(spot.smokeX, spot.smokeY, 24)) continue;
            if (Math.hypot(node.x - spot.victimX, node.y - spot.victimY) <= 185 ||
                getMapLineOfSight(node.x, node.y, spot.awpX, spot.awpY)) {
                penalty += 1350;
                break;
            }
        }
    }

    // 4. Continuity discount so CTs don't U-turn mid-rollout unless a node becomes dangerous
    if (bot.dynamicCTNodePlan?.siteKey === targetSiteKey &&
        Array.isArray(bot.dynamicCTNodePlan.nodeIds) &&
        bot.dynamicCTNodePlan.nodeIds.includes(nodeId) &&
        penalty < 650) {
        penalty -= 90;
    }

    return Math.max(0, penalty);
}

export function resolveDynamicCTNodePath(bot, targetSiteKey = "A") {
    const goalId = targetSiteKey === "B" ? "SITE_B" : (targetSiteKey === "MID" ? "CT_MID" : "SITE_A");
    const goalNode = TACTICAL_NAV_GRAPH[goalId];
    const roundElapsed = getRoundElapsed();

    const cached = bot.dynamicCTNodePlan;
    if (cached && cached.siteKey === targetSiteKey && world.gameTime < cached.replanAt && cached.points?.length > 0) {
        const upcoming = cached.points.slice(Math.max(0, bot.planIndex || 0), (bot.planIndex || 0) + 2);
        const blockedAhead = upcoming.some(pt =>
            world.firePatches.some(f => f.life > 0.45 && Math.hypot(pt.x - f.x, pt.y - f.y) < (f.radius + 32)) ||
            (!bot.smokePushCommitted && isInsideSmoke(pt.x, pt.y, 18)) ||
            (world.tacticalIntel?.deathZones?.CT || []).some(dz => !dz.cleared && world.gameTime < dz.expiresAt && Math.hypot(pt.x - dz.x, pt.y - dz.y) < 130) ||
            isPointInPreventedAWPCluster("CT", pt.x, pt.y)
        );
        if (!blockedAhead) {
            return cached.points;
        }
    }

    if (Math.hypot(goalNode.x - bot.x, goalNode.y - bot.y) <= 220) {
        const directPts = [{ x: goalNode.x, y: goalNode.y }];
        bot.dynamicCTNodePlan = { siteKey: targetSiteKey, nodeIds: [goalId], points: directPts, replanAt: world.gameTime + 1.8 };
        bot.planIndex = 0;
        bot.maxPlanIndex = 0;
        return directPts;
    }

    const nodeIds = Object.keys(TACTICAL_NAV_GRAPH);
    const startCands = nodeIds
        .map(id => {
            const n = TACTICAL_NAV_GRAPH[id];
            const d = Math.hypot(n.x - bot.x, n.y - bot.y);
            const hasLOS = getMapLineOfSight(bot.x, bot.y, n.x, n.y);
            return { id, score: d * (hasLOS ? 0.85 : 1.15) };
        })
        .sort((a, b) => a.score - b.score)
        .slice(0, 2);

    const distMap = {};
    const prevMap = {};
    const unvisited = new Set(nodeIds);
    for (let i = 0; i < nodeIds.length; i++) distMap[nodeIds[i]] = Infinity;
    for (let i = 0; i < startCands.length; i++) {
        const sc = startCands[i];
        const sn = TACTICAL_NAV_GRAPH[sc.id];
        distMap[sc.id] = sc.score + getCTNodeDynamicCost(bot, sc.id, sn, targetSiteKey, roundElapsed);
    }

    while (unvisited.size > 0) {
        let curId = null;
        let bestD = Infinity;
        unvisited.forEach(id => {
            if (distMap[id] < bestD) {
                bestD = distMap[id];
                curId = id;
            }
        });
        if (!curId || curId === goalId || bestD === Infinity) break;
        unvisited.delete(curId);

        const curNode = TACTICAL_NAV_GRAPH[curId];
        const neighbors = curNode.neighbors || [];
        for (let i = 0; i < neighbors.length; i++) {
            const nxtId = neighbors[i];
            if (!unvisited.has(nxtId)) continue;
            const nxtNode = TACTICAL_NAV_GRAPH[nxtId];
            if (!nxtNode) continue;

            const edgeDist = Math.hypot(nxtNode.x - curNode.x, nxtNode.y - curNode.y);
            const nodeCost = getCTNodeDynamicCost(bot, nxtId, nxtNode, targetSiteKey, roundElapsed);
            const alt = bestD + edgeDist + nodeCost;
            if (alt < distMap[nxtId]) {
                distMap[nxtId] = alt;
                prevMap[nxtId] = curId;
            }
        }
    }

    const chosenIds = [];
    let walk = goalId;
    while (walk) {
        chosenIds.unshift(walk);
        walk = prevMap[walk] || null;
        if (chosenIds.length > 16) break;
    }

    while (chosenIds.length >= 2) {
        const n0 = TACTICAL_NAV_GRAPH[chosenIds[0]];
        const n1 = TACTICAL_NAV_GRAPH[chosenIds[1]];
        const d0 = Math.hypot(n0.x - bot.x, n0.y - bot.y);
        const passedN0 = d0 < 165 &&
            ((bot.x - n0.x) * (n1.x - n0.x) + (bot.y - n0.y) * (n1.y - n0.y)) >= 0 &&
            getMapLineOfSight(bot.x, bot.y, n1.x, n1.y);
        if (d0 < 75 || passedN0 ||
            Math.hypot(n1.x - bot.x, n1.y - bot.y) < Math.hypot(n1.x - n0.x, n1.y - n0.y)) {
            chosenIds.shift();
        } else {
            break;
        }
    }

    const points = chosenIds.map(id => ({ x: TACTICAL_NAV_GRAPH[id].x, y: TACTICAL_NAV_GRAPH[id].y }));
    const oldRouteKey = cached?.nodeIds ? cached.nodeIds.join(">") : "";
    const newRouteKey = chosenIds.join(">");

    for (let i = 0; i < chosenIds.length; i++) {
        recordPersistentPathUsage("CT", "NODE", chosenIds[i]);
    }
    bot.dynamicCTNodePlan = {
        siteKey: targetSiteKey,
        nodeIds: chosenIds,
        points,
        replanAt: world.gameTime + 1.8
    };
    if (oldRouteKey !== newRouteKey) {
        bot.planIndex = 0;
        bot.maxPlanIndex = 0;
    }
    return points;
}

/* ==========================================================================
   COORDINATED T-SIDE DEFAULT HOLD & TIMER-BASED ANTI-FLANK / PUSHER TRAPS
   ========================================================================== */
const T_DEFAULT_HOLD_ANCHORS = [
    { id: "DEF_A_LONG",       holdPos: { x: 910,  y: 255  }, watchPos: { x: 1410, y: 180  }, sector: "A" },
    { id: "DEF_A_SHORT",      holdPos: { x: 1295, y: 545  }, watchPos: { x: 1715, y: 542  }, sector: "A" },
    { id: "DEF_MID_COURTYARD",holdPos: { x: 945,  y: 1080 }, watchPos: { x: 1290, y: 1080 }, sector: "MID" },
    { id: "DEF_MAZE_TOP",     holdPos: { x: 1580, y: 1525 }, watchPos: { x: 1915, y: 1561 }, sector: "B" },
    { id: "DEF_MAZE_MID",     holdPos: { x: 1580, y: 1715 }, watchPos: { x: 2050, y: 1712 }, sector: "B" }
];

function recordMatchCTPushTimers(roundElapsed) {
    if (c4State.isPlanted || roundElapsed > 36.0) return;
    const curHalf = (matchState.roundNumber || 1) >= 16 ? 2 : 1;
    if (!world.tCTPushTimers || world.tCTPushTimers.seed !== world.matchSeed || world.tCTPushTimers.half !== curHalf) {
        world.tCTPushTimers = { seed: world.matchSeed, half: curHalf, spots: [], roundSeen: new Set(), round: matchState.roundNumber };
    }
    if (world.tCTPushTimers.round !== matchState.roundNumber) {
        world.tCTPushTimers.round = matchState.roundNumber;
        world.tCTPushTimers.roundSeen = new Set();
    }

    const logPush = (key, x, y) => {
        if (x > 1900 || world.tCTPushTimers.roundSeen.has(key)) return;
        world.tCTPushTimers.roundSeen.add(key);
        const existing = world.tCTPushTimers.spots.find(s => Math.hypot(s.x - x, s.y - y) < 180);
        if (existing) {
            existing.x = Math.round(existing.x * 0.6 + x * 0.4);
            existing.y = Math.round(existing.y * 0.6 + y * 0.4);
            existing.avgTime = Number((existing.avgTime * 0.65 + roundElapsed * 0.35).toFixed(1));
            existing.count = Math.min(8, (existing.count || 1) + 1);
            existing.lastRound = matchState.roundNumber;
        } else {
            world.tCTPushTimers.spots.push({
                id: `PUSH_${Math.round(x)}_${Math.round(y)}`,
                x: Math.round(x),
                y: Math.round(y),
                avgTime: Number(roundElapsed.toFixed(1)),
                count: 1,
                lastRound: matchState.roundNumber
            });
            if (world.tCTPushTimers.spots.length > 8) {
                world.tCTPushTimers.spots.sort((a, b) => (b.count || 0) - (a.count || 0));
                world.tCTPushTimers.spots.length = 8;
            }
        }
    };

    for (const id in (world.sharedEnemyIntelT || {})) {
        const intel = world.sharedEnemyIntelT[id];
        if (intel && intel.enemy && !intel.enemy.isDead && (world.gameTime - intel.time) <= 2.0) {
            logPush(`vis_${id}`, intel.x, intel.y);
        }
    }
    for (let i = 0; i < (world.recentAcousticEvents || []).length; i++) {
        const ev = world.recentAcousticEvents[i];
        if (ev && ev.team === "CT" && (!ev.shooter || !ev.shooter.isDead) && (world.gameTime - ev.time) <= 1.5) {
            logPush(`snd_${ev.shooter?.id ?? Math.round(ev.x / 100)}`, ev.x, ev.y);
        }
    }
}

export function updateTDefaultHoldState() {
    if (world.gameMode === "PRACTICE" || matchState.roundPhase !== "COMBAT") return;
    const roundElapsed = getRoundElapsed();
    recordMatchCTPushTimers(roundElapsed);

    if (!world.tDefaultState || world.tDefaultState.round !== matchState.roundNumber) {
        const activeCall = getActiveTCall();
        const hasRecordedPush = (world.tCTPushTimers?.spots || []).some(s => (s.count || 0) >= 1) ||
            getRecordedPushTimings("T", 12.0).length > 0;
        const hasKnownDanger = (world.tacticalIntel?.killerHotzones?.T || []).some(h => h && (h.kills || 0) >= 1) ||
            getPersistentDangerSpotsForBot({ team: "T", x: 1120, y: 1080 }, "PRE_PLANT", 2400).length > 0;
        const callWantsDefault = activeCall?.callStyle === "DEFAULT_HOLD";
        const allowSlowTempoRoll = (matchState.roundNumber > 1) && activeCall?.callStyle !== "FLASH_FLOOD";
        const slowTempoRoll = allowSlowTempoRoll && (rnd() < (hasRecordedPush || hasKnownDanger ? 0.36 : 0.24));
        const shouldDefault = Boolean(callWantsDefault || slowTempoRoll) && world.livingT.length >= 3;

        world.tDefaultState = {
            round: matchState.roundNumber,
            active: shouldDefault,
            released: !shouldDefault,
            holdUntilElapsed: 11.5 + rnd() * 7.5, // True 11.5-19s slow-play tempo variation
            assignments: {}
        };
    }

    const st = world.tDefaultState;
    if (!st.active) return;

    // Release on a real pick, active duel/damage, or confirmed heavy stack (not a distant brief glance)
    const openingPickScored = world.livingCT.length < 5 || world.livingT.length < 5;
    const anyFightOrContact = (world.livingT || []).some(t =>
        t && !t.isDead && (
            Boolean(t.targetEnemy && !t.targetEnemy.isDead) ||
            Boolean(t.lastHitBy && !t.lastHitBy.isDead && (world.gameTime - (t.lastHitTime || -99)) < 1.8)
        )
    );
    const ctAtA = countDistinctCTPresence("A");
    const ctAtB = countDistinctCTPresence("B");
    const spottedHeavyStack = (ctAtA >= 2 && ctAtB === 0 && roundElapsed >= 5.5) || (ctAtB >= 2 && ctAtA === 0 && roundElapsed >= 5.5);

    if (c4State.isPlanted || c4State.isDropped || world.livingT.length <= 2 ||
        matchState.roundTimer <= 46.0 || roundElapsed >= st.holdUntilElapsed ||
        openingPickScored || anyFightOrContact || spottedHeavyStack) {
        st.active = false;
        st.released = true;

        // Pick the weaker bombsite on release so the entire T squad transitions smoothly onto one unified purpose
        const targetSite = ctAtA > ctAtB ? "B" : (ctAtB > ctAtA ? "A" : (T_STRATEGIES[world.currentTStrategyKey]?.targetSite || "A"));
        const aliveTBots = world.livingT.filter(t => t && t.isBot && !t.isDead);
        aliveTBots.forEach(b => {
            b.assignedSite = targetSite;
            b.dynamicNodePlan = null;
            b.isTDefaultHolding = false;
        });
        pincerState.phase = "STAGING";
        pincerState.alphaStaged = false;
        pincerState.bravoStaged = false;
        pincerState.breachInitiated = false;
        pincerState.stagingTimer = 0;
        return;
    }

    // Gather active timer-recorded CT push spots + current/prior danger hotzones to set 2-man crossfire traps
    const trapTargets = [];
    const evoTimings = getRecordedPushTimings("T", roundElapsed);
    for (let i = 0; i < evoTimings.length; i++) {
        trapTargets.push({ x: evoTimings[i].x, y: evoTimings[i].y, priority: evoTimings[i].isImminent ? 120 : 90 });
    }
    const matchTimers = world.tCTPushTimers?.spots || [];
    for (let i = 0; i < matchTimers.length; i++) {
        const mt = matchTimers[i];
        if (roundElapsed >= Math.max(2.5, mt.avgTime - 4.5) && roundElapsed <= mt.avgTime + 3.5) {
            if (!trapTargets.some(t => Math.hypot(t.x - mt.x, t.y - mt.y) < 160)) {
                trapTargets.push({ x: mt.x, y: mt.y, priority: 85 + (mt.count || 1) * 15 });
            }
        }
    }
    const hotzones = world.tacticalIntel?.killerHotzones?.T || [];
    for (let i = 0; i < hotzones.length; i++) {
        const hz = hotzones[i];
        if (!hz || isSpotTemporarilyCleared(hz) || hz.x > 1920) continue;
        if (!trapTargets.some(t => Math.hypot(t.x - hz.x, t.y - hz.y) < 160)) {
            trapTargets.push({ x: hz.x, y: hz.y, priority: 60 + (hz.kills || 1) * 12 });
        }
    }
    const savedTrapDangers = getPersistentDangerSpotsForBot({ team: "T", x: 1120, y: 1080 }, "PRE_PLANT", 2000);
    for (let i = 0; i < savedTrapDangers.length; i++) {
        const sd = savedTrapDangers[i];
        if (sd.x > 1920 || isSectorRecentlyCleared("T", sd.x, sd.y, 135)) continue;
        if (!trapTargets.some(t => Math.hypot(t.x - sd.x, t.y - sd.y) < 160)) {
            trapTargets.push({ x: sd.x, y: sd.y, priority: 54 + (sd.count || 1) * 10 });
        }
    }
    trapTargets.sort((a, b) => b.priority - a.priority);

    const aliveTBots = world.livingT.filter(t => t && t.isBot && !t.isDead);
    const assignedIds = new Set();

    // Assign up to 2 nearest Ts to trap the highest-priority timer/danger push spot in a crossfire
    if (trapTargets.length > 0) {
        const primaryTrap = trapTargets[0];
        const trapCandidates = aliveTBots
            .slice()
            .sort((a, b) => Math.hypot(primaryTrap.x - a.x, primaryTrap.y - a.y) - Math.hypot(primaryTrap.x - b.x, primaryTrap.y - b.y))
            .slice(0, Math.min(2, aliveTBots.length));

        trapCandidates.forEach((bot, idx) => {
            const prev = st.assignments[bot.id];
            if (prev && prev.isTrap && Math.hypot(prev.watchPos.x - primaryTrap.x, prev.watchPos.y - primaryTrap.y) < 140) {
                assignedIds.add(bot.id);
                return;
            }
            const crossPlan = findCrossfireSupportAngle(bot, primaryTrap, idx === 1 ? trapCandidates[0] : null);
            const rawHold = crossPlan
                ? { x: crossPlan.x, y: crossPlan.y }
                : findTacticalCover(bot, primaryTrap.x, primaryTrap.y);
            const holdSnap = navCellToWorld(worldToNavCell(rawHold.x, rawHold.y));
            st.assignments[bot.id] = {
                id: `TRAP_${idx}`,
                holdPos: holdSnap,
                watchPos: { x: primaryTrap.x, y: primaryTrap.y },
                isTrap: true
            };
            assignedIds.add(bot.id);
        });
    }

    // Keep remaining Ts (including Carrier) grouped as a compact 2-3 man core near the target site (never a 5-way CT spread)
    const remaining = aliveTBots.filter(b => !assignedIds.has(b.id));
    const targetSector = T_STRATEGIES[world.currentTStrategyKey]?.targetSite || "A";
    const coreAnchors = T_DEFAULT_HOLD_ANCHORS.filter(a => a.sector === targetSector);
    const anchorPool = coreAnchors.length > 0 ? coreAnchors : T_DEFAULT_HOLD_ANCHORS.slice(0, 2);

    remaining.forEach((bot, idx) => {
        const baseAnchor = anchorPool[idx % anchorPool.length];
        const evoSpot = !bot.hasC4
            ? getDiscoveredOffAngleForBot(bot, baseAnchor.holdPos.x, baseAnchor.holdPos.y, 560)
            : null;
        const spotSafe = evoSpot &&
            !world.firePatches.some(f => f.life > 0.5 && isPointInFire(evoSpot.x, evoSpot.y, f, 45)) &&
            !Object.values(st.assignments).some(a => a?.holdPos && Math.hypot(a.holdPos.x - evoSpot.x, a.holdPos.y - evoSpot.y) < 95);

        if (spotSafe) {
            st.assignments[bot.id] = {
                id: `EVO_DEF_${evoSpot.id}`,
                holdPos: { x: evoSpot.x, y: evoSpot.y },
                watchPos: {
                    x: Math.max(80, Math.min(MAP.width - 80, Math.round(evoSpot.x + Math.cos(evoSpot.angle || 0) * 260))),
                    y: Math.max(80, Math.min(MAP.height - 80, Math.round(evoSpot.y + Math.sin(evoSpot.angle || 0) * 260)))
                },
                isTrap: false
            };
            return;
        }

        // Slight lateral offset when 2 bots share a core anchor so they hold a tight trade pair without overlapping
        const pairOffset = idx >= anchorPool.length ? 58 : 0;
        const watchAng = Math.atan2(baseAnchor.watchPos.y - baseAnchor.holdPos.y, baseAnchor.watchPos.x - baseAnchor.holdPos.x);
        const perp = watchAng + ((idx % 2 === 0 ? 1 : -1) * (Math.PI / 2));
        const rawX = baseAnchor.holdPos.x + Math.cos(perp) * pairOffset;
        const rawY = baseAnchor.holdPos.y + Math.sin(perp) * pairOffset;
        const snapPos = navCellToWorld(worldToNavCell(rawX, rawY));
        const finalHold = !checkWallCollision(snapPos.x, snapPos.y, (bot.radius || 18) + 4)
            ? snapPos
            : { ...baseAnchor.holdPos };

        st.assignments[bot.id] = {
            id: `${baseAnchor.id}_${idx}`,
            holdPos: finalHold,
            watchPos: { ...baseAnchor.watchPos },
            isTrap: false
        };
    });
}

export function getTDefaultHoldPlan(bot) {
    if (!bot || bot.team !== "T" || c4State.isPlanted || c4State.isDropped) return null;
    const st = world.tDefaultState;
    if (!st || !st.active || st.round !== matchState.roundNumber) return null;
    const slot = st.assignments?.[bot.id];
    if (!slot) return null;

    // Never hold in active fire
    if (world.firePatches.some(f => f.life > 0.5 && isPointInFire(slot.holdPos.x, slot.holdPos.y, f, 45))) {
        return null;
    }
    return slot;
}

export function evaluateAdaptiveTStrategy() {
    if (c4State.isPlanted || matchState.roundPhase !== "COMBAT") return;
    if (world.livingT.length === 0) return;
    updateTDefaultHoldState();

    const isSoloT = world.livingT.length === 1;
    const isClockUrgent = matchState.roundTimer <= 20.0;

    // Trigger immediate 20s-intel site commit when 1 T is left OR when <= 20s remain on the clock (regardless of team count)
    if (isSoloT || isClockUrgent) {
        const aliveTBots = world.bots.filter(b => b && !b.isDead && b.team === "T");
        const needsCommit = aliveTBots.some(b =>
            (isSoloT && !b.soloClutchCommitted) ||
            (isClockUrgent && !b.soloClockUrgentTriggered)
        );

        if (needsCommit && aliveTBots.length > 0) {
            const refT = (c4State.carrier && !c4State.carrier.isDead) ? c4State.carrier : aliveTBots[0];
            const clutchPlan = evaluateSoloClutchSiteChoice(refT, 20.0);

            pincerState.breachInitiated = true;
            const chosenKey = clutchPlan?.stratKey || world.currentTStrategyKey;
            const chosenStrat = T_STRATEGIES[chosenKey] || T_STRATEGIES[world.currentTStrategyKey];

            if (chosenStrat) {
                world.currentTStrategyKey = chosenKey;
                world.lastTRotationTime = world.gameTime;

                aliveTBots.forEach(bot => {
                    if (isSoloT) bot.soloClutchCommitted = true;
                    if (isClockUrgent) bot.soloClockUrgentTriggered = true;

                    bot.assignedSite = chosenStrat.targetSite;
                    bot.executePhase = "BREACH";
                    bot.siteObjectiveLock = true;
                    bot.customMazeRoute = null;
                    bot.customALaneRoute = null;
                    bot.tAttackPeekState = null;
                    bot.smokeHoldState = null;
                    bot.isPatrolling = false;

                    bot.dynamicNodePlan = null;
                    const dynRoute = resolveDynamicTNodePath(bot, chosenStrat.targetSite);
                    bot.planIndex = 0;
                    bot.maxPlanIndex = 0;
                    bot.isFollowingPlanRoute = true;
                    const entryPt = dynRoute[0];
                    bot.currentPath = entryPt ? findGridPath(bot.x, bot.y, entryPt.x, entryPt.y, bot) : [];
                });

                const title = isSoloT ? "SOLO CLUTCH EXECUTE" : "FINAL 20S EXECUTE";
                const reason = isClockUrgent
                    ? `20S LEFT — ALL TERRORISTS PUSHING SITE ${chosenStrat.targetSite}!`
                    : `LAST ALIVE (20S INTEL) — ATTACKING SITE ${chosenStrat.targetSite}`;
                showAnnouncerBanner(title, reason, "T");
                audio.announce(`Attacking site ${chosenStrat.targetSite}`, "T");
            }
        }
        return;
    }

    const roundElapsed = 115 - matchState.roundTimer;

    // DOOM System 1 + 2 Team Calling setup (runs once at round start while Ts are in spawn)
    if (roundElapsed < 1.0 && world._doomOpeningRound !== matchState.roundNumber) {
        world._doomOpeningRound = matchState.roundNumber;
        const openCallT = getActiveTCall();
        const dir = getReflectionDirectives();
        const allowDoomMid = isDoomMidExplorationEnabled();
        let desiredKey = openCallT?.stratKey || null;

        if (dir?.avoidSite) {
            const safeSite = dir.avoidSite === 'A' ? 'B' : 'A';
            const currentMatchesAvoid = T_STRATEGIES[world.currentTStrategyKey]?.targetSite === dir.avoidSite;
            const macroMatchesSafe = desiredKey && T_STRATEGIES[desiredKey]?.targetSite === safeSite;
            if (!macroMatchesSafe && currentMatchesAvoid) {
                const altPool = Object.keys(T_STRATEGIES).filter(k => T_STRATEGIES[k]?.targetSite === safeSite);
                if (altPool.length > 0) desiredKey = altPool[Math.floor(rnd() * altPool.length)];
            }
        }

        // For SYNC_PINCER, include all split strategies (outer + Mid splits equally)
        if (openCallT?.callStyle === 'SYNC_PINCER') {
            const wantSite = T_STRATEGIES[desiredKey]?.targetSite || T_STRATEGIES[world.currentTStrategyKey]?.targetSite || 'A';
            if (!T_STRATEGIES[desiredKey]?.isSplit) {
                const splitPool = Object.keys(T_STRATEGIES).filter(k =>
                    T_STRATEGIES[k]?.targetSite === wantSite && T_STRATEGIES[k]?.isSplit
                );
                if (splitPool.length > 0) desiredKey = splitPool[Math.floor(rnd() * splitPool.length)];
            }
        }

        if (desiredKey && T_STRATEGIES[desiredKey] && desiredKey !== world.currentTStrategyKey) {
            world.currentTStrategyKey = desiredKey;
            const strat = T_STRATEGIES[desiredKey];
            world.bots.filter(b => b && !b.isDead && b.team === 'T').forEach(b => {
                b.assignedSite = strat.targetSite;
                b.planIndex = 0;
                b.maxPlanIndex = 0;
                b.dynamicNodePlan = null;
                b.customMazeRoute = null;
                b.customALaneRoute = null;
                b.currentPath = [];
            });
        }

        const activeTStrat = T_STRATEGIES[world.currentTStrategyKey];
        const mainSite = activeTStrat?.targetSite || 'A';
        const oppSite = mainSite === 'A' ? 'B' : 'A';
        const nonCarrierTBots = world.bots.filter(b => b && !b.isDead && b.team === 'T' && !b.hasC4);

        const stratUsesMid = isMidDoorStrategyKey(world.currentTStrategyKey) || isCTHalfOrMidDoorsStrategy(world.currentTStrategyKey);
        const wantsMidSplit = Boolean(
            openCallT?.callStyle === 'MID_SPLIT' ||
            stratUsesMid ||
            (!openCallT && rnd() < 0.34)
        );
        const resolvedMidPlan = wantsMidSplit
            ? (rnd() < 0.35
                ? (mainSite === 'B' ? 'FULL_MID_B' : 'FULL_MID_A')
                : (mainSite === 'B' ? 'MID_TO_B' : 'MID_TO_A'))
            : null;

        // Ensure at least 2 Ts are in BRAVO when running a Mid Courtyard -> Mid Doors split
        if (resolvedMidPlan === 'MID_TO_A' || resolvedMidPlan === 'MID_TO_B') {
            const aliveTs = world.bots.filter(b => b && !b.isDead && b.team === 'T');
            const bravoCount = aliveTs.filter(b => b.squadGroup === 'BRAVO').length;
            if (bravoCount < 2) {
                aliveTs.forEach((b, idx) => {
                    b.squadGroup = idx < Math.ceil(aliveTs.length / 2) ? 'ALPHA' : 'BRAVO';
                });
            }
        }

        if (openCallT) {
            const fakeBot = (openCallT.callStyle === 'FAKE_AND_HIT' && nonCarrierTBots.length >= 2)
                ? (nonCarrierTBots.find(b => b.archetype === 'SUPPORT') || nonCarrierTBots.find(b => b.archetype === 'ANCHOR') || nonCarrierTBots[0])
                : null;
            const lurkerBot = (openCallT.callStyle === 'LURK_SPLIT' && nonCarrierTBots.length >= 2)
                ? nonCarrierTBots
                    .slice()
                    .sort((a, b) => (getBotRoleGenes(b)?.lurkBias ?? 0.25) - (getBotRoleGenes(a)?.lurkBias ?? 0.25))[0]
                : null;

            world.tActiveTeamCall = {
                round: matchState.roundNumber,
                callStyle: openCallT.callStyle || 'SYNC_PINCER',
                targetSite: mainSite,
                fakeSite: oppSite,
                fakeBotId: fakeBot ? fakeBot.id : null,
                lurkerBotId: lurkerBot ? lurkerBot.id : null,
                midAttackPlan: resolvedMidPlan,
                syncStageSec: openCallT.syncStageSec ?? 1.8,
                utilityTimingShift: openCallT.utilityTimingShift || 0,
                splitAggression: openCallT.splitAggression ?? 0.65
            };
        } else {
            world.tActiveTeamCall = resolvedMidPlan ? {
                round: matchState.roundNumber,
                callStyle: 'MID_SPLIT',
                targetSite: mainSite,
                fakeSite: oppSite,
                fakeBotId: null,
                lurkerBotId: null,
                midAttackPlan: resolvedMidPlan,
                syncStageSec: 2.0,
                utilityTimingShift: 0,
                splitAggression: 0.70
            } : null;
        }
    }

    if (c4State.isDropped) return;

    // Reset per-round avoid zones & stalemate trackers
    if (!world.tAvoidNodes || world.tAvoidNodes.round !== matchState.roundNumber) {
        world.tAvoidNodes = { round: matchState.roundNumber, zones: [], retreatsThisRound: 0 };
    }
    world.tAvoidNodes.zones = world.tAvoidNodes.zones.filter(z => z && world.gameTime < z.expiresAt);

    if (!world.tSectorStalemates || world.tSectorStalemates.round !== matchState.roundNumber) {
        world.tSectorStalemates = { round: matchState.roundNumber, timers: { A: 0, B: 0, MID: 0 }, lastTick: world.gameTime };
    }
    const staleDt = Math.max(0, Math.min(0.2, world.gameTime - (world.tSectorStalemates.lastTick || world.gameTime)));
    world.tSectorStalemates.lastTick = world.gameTime;

    const currentStrat = T_STRATEGIES[world.currentTStrategyKey];
    const currentTargetSite = currentStrat ? currentStrat.targetSite : "A";
    const oppositeSite = currentTargetSite === "A" ? "B" : "A";
    updateTEngagementStalemateTracker(currentTargetSite);

    if (roundElapsed < 3.5 || matchState.roundTimer <= 25.0) return;
    if ((world.tAvoidNodes.retreatsThisRound || 0) >= 3) return;
    if (world.gameTime - (world.lastTRotationTime || -99) < 5.5) return;
    if (isTSquadOccupyingSite(currentTargetSite) || isTSquadOccupyingSite()) return;
    // T Caller owns mid-round ATTACK vs. PIVOT_RETREAT decisions once active
    const lockedTCall = world.tCallerState?.round === matchState.roundNumber
        ? world.tCallerState.activeCall?.type
        : null;
    if (["ATTACK", "PIVOT_RETREAT", "COVER_CARRIER_PLANT", "AWP_ATTACK", "AWP_PREVENT", "STALL_AND_COLLAPSE", "PINCH_NOW", "RETREAT_AND_PIVOT"].includes(lockedTCall)) {
        return;
    }

    const aliveTs = world.livingT.filter(t => t && !t.isDead);
    const allCTs = [world.player, ...(world.bots || [])].filter(e => e && e.team === "CT");
    const ctCounts = {
        A: countDistinctCTPresence("A"),
        B: countDistinctCTPresence("B"),
        MID: countDistinctCTPresence("MID")
    };
    const activeMacroT = getActiveTCall();
    const smokeBreakCfg = getEffectiveTSmokeBreakConfig();
    const fastPivotVotes = aliveTs.filter(t => t.isBot && evaluateEmergentAction(t, 320) === 'FAST_PIVOT').length;
    const fastPivotTriggered = fastPivotVotes >= (aliveTs.length <= 2 ? 1 : 2);
    const baseStalemateSec = activeMacroT ? activeMacroT.stalematePivotSec : 4.6;
    const effStalemateSec = fastPivotTriggered ? Math.max(2.8, baseStalemateSec - 1.2) : baseStalemateSec;

    // Evaluate resistance in ANY sector where Ts are actively operating (MID Doors/Courtyard, A Long/Short, B Maze)
    let hottestRetreat = null;

    for (const sec of ["MID", "A", "B"]) {
        const tsInSec = aliveTs.filter(t => isPointInTacticalSector(t.x, t.y, sec));
        if (tsInSec.length === 0) {
            world.tSectorStalemates.timers[sec] = Math.max(0, (world.tSectorStalemates.timers[sec] || 0) - staleDt * 1.5);
            continue;
        }

        const alreadyAvoidingSec = world.tAvoidNodes.zones.some(z => z.sector === sec && world.gameTime < z.expiresAt);
        if (alreadyAvoidingSec) continue;

        const ctHere = ctCounts[sec];
        const ctDiedHere = allCTs.some(c => c.isDead && isPointInTacticalSector(c.x, c.y, sec));
        const activeFightHere = tsInSec.some(t =>
            Boolean(t.targetEnemy && !t.targetEnemy.isDead) ||
            Boolean(t.lastHitBy && !t.lastHitBy.isDead && (world.gameTime - (t.lastHitTime || -99)) <= 2.2)
        ) || (world.recentAcousticEvents || []).some(ev =>
            ev && ev.team === "CT" && (!ev.shooter || !ev.shooter.isDead) &&
            (world.gameTime - ev.time) <= 2.2 && isPointInTacticalSector(ev.x, ev.y, sec)
        );

        if (activeFightHere && !ctDiedHere) {
            world.tSectorStalemates.timers[sec] = (world.tSectorStalemates.timers[sec] || 0) + staleDt;
        } else {
            world.tSectorStalemates.timers[sec] = Math.max(0, (world.tSectorStalemates.timers[sec] || 0) - staleDt);
        }

        // If Ts already broke open this sector with a kill and hold numbers, press the advantage instead of retreating
        if (ctDiedHere && ctHere < tsInSec.length) continue;

        const focusCentroid = getCTPresenceCentroid(sec);
        const utilWallHere = hasCTDefensiveUtilityAtSite(sec);
        const awpHere = Boolean(getDeducedAWPTarget("T", focusCentroid.x, focusCentroid.y, 720));
        const casualtiesHere = world.corpses.filter(c => c.team === "T" && isPointInTacticalSector(c.x, c.y, sec)).length;
        const smokedInSec = tsInSec.filter(t => t.smokedChokeUntil && world.gameTime < t.smokedChokeUntil).length;
        const dangerousSmokeInSec = tsInSec.filter(t => t.smokedChokeDangerousUntil && world.gameTime < t.smokedChokeDangerousUntil).length;

        const isMid = sec === "MID";
        const stalemateLimit = effStalemateSec;
        const stalledHere = (world.tSectorStalemates.timers[sec] || 0) >= stalemateLimit && ctHere >= 1;
        const outnumberedHere = ctHere >= 2 && (ctHere >= tsInSec.length || ctHere >= 3);
        const sealedByUtilOrAWP = (dangerousSmokeInSec >= 1) ||
            (utilWallHere && ctHere >= 1 && (casualtiesHere >= 1 || smokedInSec >= 2 || smokeBreakCfg.style === "INSTANT_PIVOT"));
        const bledOutHere = casualtiesHere >= 2 && (ctHere >= 1 || utilWallHere || awpHere);

        if (!outnumberedHere && !sealedByUtilOrAWP && !bledOutHere && !stalledHere) continue;

        // For non-Mid target site, skip retreat only if Ts already spent util and hold a clean advantage without stalemate/danger smoke
        if (!isMid && sec === currentTargetSite && !stalledHere && dangerousSmokeInSec === 0 && !bledOutHere &&
            isTargetSiteCleanOrAdvantaged(currentTargetSite, ctCounts[currentTargetSite], ctCounts[oppositeSite], ctCounts.MID, tsInSec.length)) {
            continue;
        }

        const urgency = (isMid ? 30 : 0) + (outnumberedHere ? 60 : 0) + (bledOutHere ? 55 : 0) +
            (sealedByUtilOrAWP ? 45 : 0) + (stalledHere ? 40 : 0) + ctHere * 15;
        if (!hottestRetreat || urgency > hottestRetreat.urgency) {
            hottestRetreat = { sec, avoidPos: focusCentroid, urgency };
        }
    }

    if (hottestRetreat) {
        const hotSec = hottestRetreat.sec;
        let nextSite = currentTargetSite;
        if (hotSec === "MID") {
            nextSite = ctCounts.A < ctCounts.B ? "A" : (ctCounts.B < ctCounts.A ? "B" : currentTargetSite);
        } else if (hotSec === "A") {
            nextSite = ctCounts.B <= Math.max(1, ctCounts.A) ? "B" : "A";
        } else if (hotSec === "B") {
            nextSite = ctCounts.A <= Math.max(1, ctCounts.B) ? "A" : "B";
        }

        triggerTDisengageRetreat(hottestRetreat.avoidPos, hotSec, nextSite);
        return;
    }

    // Opportunistic carrier flank pivot if opposite site is wide open late in the round
    if (c4State.carrier && roundElapsed >= 20.0) {
        const carrier = c4State.carrier;
        const distToA = Math.hypot(MAP.siteA.x - carrier.x, MAP.siteA.y - carrier.y);
        const distToB = Math.hypot(MAP.siteB.x - carrier.x, MAP.siteB.y - carrier.y);

        if (currentTargetSite === "A" && distToB < distToA - 550 && ctCounts.B <= 1) {
            triggerTDisengageRetreat(getCTPresenceCentroid("A"), "A", "B");
        } else if (currentTargetSite === "B" && distToA < distToB - 550 && ctCounts.A <= 1) {
            triggerTDisengageRetreat(getCTPresenceCentroid("B"), "B", "A");
        }
    }
}

export function triggerTDisengageRetreat(avoidPos, avoidSector, nextSiteKey) {
    if (isTSquadOccupyingSite() || c4State.isPlanted) return;

    if (!world.tAvoidNodes || world.tAvoidNodes.round !== matchState.roundNumber) {
        world.tAvoidNodes = { round: matchState.roundNumber, zones: [], retreatsThisRound: 0 };
    }
    if (avoidPos && Number.isFinite(avoidPos.x) && Number.isFinite(avoidPos.y)) {
        world.tAvoidNodes.zones.push({
            x: avoidPos.x,
            y: avoidPos.y,
            sector: avoidSector || "MID",
            radius: avoidSector === "MID" ? 340 : 285,
            expiresAt: world.gameTime + 18.0
        });
    }
    world.tAvoidNodes.retreatsThisRound = (world.tAvoidNodes.retreatsThisRound || 0) + 1;

    // Cancel Mid Doors attack if retreating from Mid so BRAVO pulls out to outer lanes
    if (avoidSector === "MID" && world.tActiveTeamCall) {
        world.tActiveTeamCall.midAttackPlan = null;
    }

    const siteCandidates = Object.keys(T_STRATEGIES || {}).filter(k => {
        const s = T_STRATEGIES[k];
        if (!s || s.targetSite !== nextSiteKey) return false;
        if (avoidSector === "MID" && isCTHalfOrMidDoorsStrategy(k)) return false;
        return true;
    });
    const chosenKey = siteCandidates.length > 0
        ? siteCandidates[Math.floor(rnd() * siteCandidates.length)]
        : world.currentTStrategyKey;

    executeTRotation(chosenKey, "TACTICAL DISENGAGE", { avoidPos, avoidSector, silent: true });
}

export function executeTRotation(newStratKey, reasonLabel = "DEFENSE DETECTED", opts = {}) {
    if (isTSquadOccupyingSite()) return;

    const resolvedKey = T_STRATEGIES[newStratKey] ? newStratKey : world.currentTStrategyKey;
    world.currentTStrategyKey = resolvedKey;
    const nextStrat = T_STRATEGIES[resolvedKey];
    if (!nextStrat) return;

    world.lastTRotationTime = world.gameTime;
    if (world.tEngagementStalemate) {
        world.tEngagementStalemate.site = nextStrat.targetSite;
        world.tEngagementStalemate.startTime = null;
        world.tEngagementStalemate.lastContactAt = -99;
    }
    if (world.tSectorStalemates?.timers) {
        world.tSectorStalemates.timers.A = 0;
        world.tSectorStalemates.timers.B = 0;
        world.tSectorStalemates.timers.MID = 0;
    }

    pincerState.alphaStaged = false;
    pincerState.bravoStaged = false;
    pincerState.breachInitiated = false;
    pincerState.phase = "STAGING";
    pincerState.stagingTimer = 0;
    pincerState.utilExecTimer = 0;

    const avoidPos = opts?.avoidPos || null;
    const avoidSector = opts?.avoidSector || null;

    const aliveTBots = world.bots.filter(b => b && !b.isDead && b.team === "T");
    aliveTBots.forEach(bot => {
        bot.assignedSite = nextStrat.targetSite;
        bot.executePhase = "BREACH";
        bot.siteObjectiveLock = true;
        bot.dynamicNodePlan = null;
        bot.customMazeRoute = null;
        bot.customALaneRoute = null;
        bot.tAttackPeekState = null;
        bot.smokeHoldState = null;
        bot.smokeBackoutHold = null;
        bot.preshootState = null;
        bot.macroGoal = null;
        bot.tacticalOrder = null;
        bot.combatCommitmentTimer = 0;
        bot.cornerDuelMemory = null;
        bot.isTDefaultHolding = false;

        // Clear stale fight/trade locks and give the whole T squad a unified 4.5s disengage window on pivot
        bot.tradeTarget = null;
        bot.tradeTimer = 0;
        bot.vulnerableTarget = null;
        bot.kiteBaitState = null;
        if (avoidPos) {
            bot.tDisengageUntil = world.gameTime + 4.5;
            bot.tDisengageFrom = { x: avoidPos.x, y: avoidPos.y };
        }

        // Route dynamically from the bot's live position around all avoided/hot nodes to the new objective
        const dynRoute = resolveDynamicTNodePath(bot, nextStrat.targetSite);
        bot.planIndex = 0;
        bot.maxPlanIndex = 0;
        bot.isFollowingPlanRoute = true;
        const firstPt = dynRoute[0];
        bot.currentPath = firstPt ? findGridPath(bot.x, bot.y, firstPt.x, firstPt.y, bot) : [];
    });
}
