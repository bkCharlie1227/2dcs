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
        world.ctCallerState = {
            round: matchState.roundNumber,
            callerId: initialCaller?.id ?? null,
            callerRef: initialCaller || null,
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
        const ctPosture = getActiveCTCall()?.posture || "PASSIVE_HOLD";
        const probeThreshold = ctPosture === "INFO_PUSH" ? 7.0 : (ctPosture === "PASSIVE_HOLD" ? 14.5 : 11.0);

        let activeProber = ctBots.find(b => b.isCTInfoPushing) || null;
        if (!activeProber && ctBots.length >= 2 && roundElapsed >= 11.0 && silenceSec >= probeThreshold) {
            const siteCounts = { A: 0, B: 0, MID: 0 };
            (world.livingCT || []).forEach(c => {
                if (c && !c.isDead) {
                    const s = c.assignedCTStrat?.site || getCTSectorForPoint(c.x, c.y);
                    if (siteCounts[s] !== undefined) siteCounts[s]++;
                }
            });
            // Never leave a bombsite empty: only probe from MID, or from Site B when 2+ CTs cover B
            const probeCandidates = ctBots.filter(b => {
                const s = b.assignedCTStrat?.site || "A";
                if (s !== "MID" && s !== "B") return false;
                if (s === "B" && siteCounts.B < 2) return false;
                if (!b.hasReachedAssignedSite || b.getEquippedKey?.() === "AWP") return false;
                return world.gameTime >= (b.ctInfoPushCooldown || 0);
            });
            activeProber = probeCandidates[0] || null;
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
            nextDirs[c.id] = {
                role: "PINCH_SWING",
                targetSite: chosenSite,
                focusPos,
                enemyCount,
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
        nextDirs[rBot.id] = {
            role: callType === "PINCH_NOW" ? "PINCH_SWING" : "COLLAPSE_HELP",
            targetSite: chosenSite,
            focusPos,
            enemyCount,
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

    const deathZones = world.tacticalIntel?.deathZones?.T || [];
    const deathsHere = deathZones.filter(dz => !dz.cleared && world.gameTime < dz.expiresAt && Math.hypot(sp.x - dz.x, sp.y - dz.y) < 190).length;
    score -= deathsHere * 220;

    // Penalize prongs with proven multi-round killer hotzones so T Caller routes around killboxes unless cleared
    const hotzones = world.tacticalIntel?.killerHotzones?.T || [];
    for (let i = 0; i < hotzones.length; i++) {
        const hz = hotzones[i];
        if (!hz || isSpotTemporarilyCleared(hz) || isSectorRecentlyCleared("T", hz.x, hz.y, 130)) continue;
        if (Math.hypot(sp.x - hz.x, sp.y - hz.y) < 260 || Math.hypot(prong.watchPos.x - hz.x, prong.watchPos.y - hz.y) < 220) {
            score -= Math.min(480, (hz.kills || 1) * 140);
        }
    }

    // DOOM+ cross-game danger caution on T attack prongs (clears immediately once swept empty this round)
    const refTBot = tBots[0] || { team: "T", x: sp.x, y: sp.y };
    const savedProngDangers = getPersistentDangerSpotsForBot(refTBot, "PRE_PLANT", 2400);
    for (let i = 0; i < savedProngDangers.length; i++) {
        const sd = savedProngDangers[i];
        if (isSectorRecentlyCleared("T", sd.x, sd.y, 135)) continue;
        if (Math.hypot(sp.x - sd.x, sp.y - sd.y) < 250 || Math.hypot(prong.watchPos.x - sd.x, prong.watchPos.y - sd.y) < 210) {
            score -= Math.min(220, (sd.count || 1) * 65);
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

    // Shared Timing Sync Beat: hold faster prong briefly (<= 1.85s) behind its own cover so MAIN_PACK + FLANK hit together
    const anyTInSiteOrFighting = tBots.some(b =>
        (execSiteRect && isInsideExpandedSite(b.x, b.y, execSiteRect)) ||
        Boolean(b.targetEnemy && !b.targetEnemy.isDead) ||
        Boolean(b.lastHitBy && !b.lastHitBy.isDead && (world.gameTime - (b.lastHitTime || -99)) < 1.2)
    );
    const flashPoppingNow = (world.teamUtilityReservations || []).some(r =>
        r && r.team === "T" && r.type === "FLASH" &&
        Math.hypot(r.x - focusPos.x, r.y - focusPos.y) <= 540 &&
        world.gameTime >= ((r.detonateAt || r.expiresAt) - 0.14) &&
        world.gameTime <= ((r.detonateAt || r.expiresAt) + 1.65)
    );

    const p1Bots = tBots.filter(b => prongOfBot[b.id] === primaryProng);
    const p2Bots = secondaryProng ? tBots.filter(b => prongOfBot[b.id] === secondaryProng) : [];
    const p1NearStage = p1Bots.some(b => Math.hypot(primaryProng.stagePos.x - b.x, primaryProng.stagePos.y - b.y) <= 230);
    const p2NearStage = p2Bots.length === 0 || p2Bots.some(b => Math.hypot(secondaryProng.stagePos.x - b.x, secondaryProng.stagePos.y - b.y) <= 250);

    let syncStartedAt = (prevCall.type === "ATTACK" && prevCall.targetSite === executeSite)
        ? (prevCall.syncStartedAt || null)
        : null;
    if (attackMode === "SPLIT" && (p1NearStage || p2NearStage) && !(p1NearStage && p2NearStage) && !syncStartedAt) {
        syncStartedAt = world.gameTime;
    }
    const syncElapsed = syncStartedAt ? (world.gameTime - syncStartedAt) : 0;
    const syncCommitted = Boolean(
        (prevCall.syncCommitted && prevCall.targetSite === executeSite) ||
        attackMode !== "SPLIT" ||
        anyTInSiteOrFighting ||
        flashPoppingNow ||
        matchState.roundTimer <= 26.0 ||
        (p1NearStage && p2NearStage) ||
        syncElapsed >= 1.85
    );
    const syncPhase = syncCommitted ? "GO" : "STAGING";

    const packLeaders = {};
    for (const prong of [primaryProng, secondaryProng].filter(Boolean)) {
        const members = tBots.filter(b => prongOfBot[b.id] === prong);
        const lead = members.find(b => !b.hasC4 && b.archetype === "ENTRY") ||
            members.find(b => !b.hasC4) || members[0] || null;
        if (lead) packLeaders[prong.id] = lead;
    }

    const nextDirs = {};
    for (let i = 0; i < tBots.length; i++) {
        const b = tBots[i];
        const myProng = prongOfBot[b.id];
        const isFlankProng = Boolean(secondaryProng && myProng.id === secondaryProng.id);
        const distToStage = Math.hypot(myProng.stagePos.x - b.x, myProng.stagePos.y - b.y);
        const wasStaging = st.directives?.[b.id]?.role === "ATTACK_STAGE";
        const shouldHoldStage = attackMode === "SPLIT" && syncPhase === "STAGING" && distToStage <= (wasStaging ? 225 : 180);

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
}const activeRoleNow = bot.team === "CT" ? getCTCallerDirective(bot)?.role : getTCallerDirective(bot)?.role;
    // T bots keep personal timing/lineup utility active during ATTACK, DROP_ESCORT, POST_DEFEND & AWP_PINCH
    const inUrgentCallerSwing = bot.team === "T"
        ? Boolean(
            activeRoleNow === "PLANT_PUSH" ||
            activeRoleNow === "PROTECT_CARRIER" ||
            activeRoleNow === "PIVOT_ROTATE" ||const activeRoleNow = bot.team === "CT" ? getCTCallerDirective(bot)?.role : getTCallerDirective(bot)?.role;
    // T bots keep personal timing/lineup utility active during ATTACK, DROP_ESCORT, POST_DEFEND & AWP_PINCH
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
            activeRoleNow === "PINCH_SWING" ||
            activeRoleNow === "COLLAPSE_HELP" ||
            activeRoleNow === "UTIL_DELAY" ||
            activeRoleNow === "FIRE_SUPPRESS_HOLD" ||
            activeRoleNow === "RETAKE_UTIL_FLUSH" ||
            activeRoleNow === "RETAKE_SWING" ||
            activeRoleNow === "RETAKE_FLOOD" ||
            activeRoleNow === "COVER_DEFUSER" ||
            activeRoleNow === "TEAM_SAVE" ||
            activeRoleNow?.startsWith("AWP_ATTACK_") ||
            activeRoleNow?.startsWith("AWP_PREVENT_")
        );const activeRoleNow = bot.team === "CT" ? getCTCallerDirective(bot)?.role : getTCallerDirective(bot)?.role;
    // T bots keep personal timing/lineup utility active during ATTACK, DROP_ESCORT, POST_DEFEND & AWP_PINCH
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
            activeRoleNow === "PINCH_SWING" ||
            activeRoleNow === "COLLAPSE_HELP" ||
            activeRoleNow === "UTIL_DELAY" ||
            activeRoleNow === "FIRE_SUPPRESS_HOLD" ||
            activeRoleNow === "RETAKE_UTIL_FLUSH" ||
            activeRoleNow === "RETAKE_SWING" ||
            activeRoleNow === "RETAKE_FLOOD" ||
            activeRoleNow === "COVER_DEFUSER" ||
            activeRoleNow === "TEAM_SAVE" ||
            activeRoleNow?.startsWith("AWP_ATTACK_") ||
            activeRoleNow?.startsWith("AWP_PREVENT_")
        );
            activeRoleNow === "DROP_GRAB" ||
            activeRoleNow === "POST_PLAY_TIME" ||
            activeRoleNow?.startsWith("DEFUSE_")
        )
        : Boolean(
            activeRoleNow === "PINCH_SWING" ||
            activeRoleNow === "COLLAPSE_HELP" ||
            activeRoleNow === "UTIL_DELAY" ||
            activeRoleNow === "FIRE_SUPPRESS_HOLD" ||
            activeRoleNow === "RETAKE_UTIL_FLUSH" ||
            activeRoleNow === "RETAKE_SWING" ||
            activeRoleNow === "RETAKE_FLOOD" ||
            activeRoleNow === "COVER_DEFUSER" ||
            activeRoleNow === "TEAM_SAVE" ||
            activeRoleNow?.startsWith("AWP_ATTACK_") ||
            activeRoleNow?.startsWith("AWP_PREVENT_")
        );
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
    score += getPersistentProngBonus(prong.id);const activeRoleNow = bot.team === "CT" ? getCTCallerDirective(bot)?.role : getTCallerDirective(bot)?.role;
    const activeRoleNow = bot.team === "CT" ? getCTCallerDirective(bot)?.role : getTCallerDirective(bot)?.role;
    // T bots keep personal timing/lineup utility active during ATTACK, DROP_ESCORT, POST_DEFEND & AWP_PINCH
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
            activeRoleNow === "PINCH_SWING" ||
            activeRoleNow === "COLLAPSE_HELP" ||
            activeRoleNow === "UTIL_DELAY" ||
            activeRoleNow === "FIRE_SUPPRESS_HOLD" ||
            activeRoleNow === "RETAKE_UTIL_FLUSH" ||
            activeRoleNow === "RETAKE_SWING" ||
            activeRoleNow === "RETAKE_FLOOD" ||
            activeRoleNow === "COVER_DEFUSER" ||
            activeRoleNow === "TEAM_SAVE" ||
            activeRoleNow?.startsWith("AWP_ATTACK_") ||
            activeRoleNow?.startsWith("AWP_PREVENT_")
        );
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

    // Shared Timing Sync Beat: hold faster prong briefly (<= 1.85s) behind its own cover so MAIN_PACK + FLANK hit together
    const anyTInSiteOrFighting = tBots.some(b =>
        (execSiteRect && isInsideExpandedSite(b.x, b.y, execSiteRect)) ||
        Boolean(b.targetEnemy && !b.targetEnemy.isDead) ||
        Boolean(b.lastHitBy && !b.lastHitBy.isDead && (world.gameTime - (b.lastHitTime || -99)) < 1.2)
    );
    const flashPoppingNow = (world.teamUtilityReservations || []).some(r =>
        r && r.team === "T" && r.type === "FLASH" &&
        Math.hypot(r.x - focusPos.x, r.y - focusPos.y) <= 540 &&
        world.gameTime >= ((r.detonateAt || r.expiresAt) - 0.14) &&
        world.gameTime <= ((r.detonateAt || r.expiresAt) + 1.65)
    );

    const p1Bots = tBots.filter(b => prongOfBot[b.id] === primaryProng);
    const p2Bots = secondaryProng ? tBots.filter(b => prongOfBot[b.id] === secondaryProng) : [];
    const p1NearStage = p1Bots.some(b => Math.hypot(primaryProng.stagePos.x - b.x, primaryProng.stagePos.y - b.y) <= 230);
    const p2NearStage = p2Bots.length === 0 || p2Bots.some(b => Math.hypot(secondaryProng.stagePos.x - b.x, secondaryProng.stagePos.y - b.y) <= 250);

    let syncStartedAt = (prevCall.type === "ATTACK" && prevCall.targetSite === executeSite)
        ? (prevCall.syncStartedAt || null)
        : null;
    if (attackMode === "SPLIT" && (p1NearStage || p2NearStage) && !(p1NearStage && p2NearStage) && !syncStartedAt) {
        syncStartedAt = world.gameTime;
    }
    const syncElapsed = syncStartedAt ? (world.gameTime - syncStartedAt) : 0;
    const syncCommitted = Boolean(
        (prevCall.syncCommitted && prevCall.targetSite === executeSite) ||
        attackMode !== "SPLIT" ||
        anyTInSiteOrFighting ||
        flashPoppingNow ||
        matchState.roundTimer <= 26.0 ||
        (p1NearStage && p2NearStage) ||
        syncElapsed >= 1.85
    );
    const syncPhase = syncCommitted ? "GO" : "STAGING";

    const packLeaders = {};
    for (const prong of [primaryProng, secondaryProng].filter(Boolean)) {
        const members = tBots.filter(b => prongOfBot[b.id] === prong);
        const lead = members.find(b => !b.hasC4 && b.archetype === "ENTRY") ||
            members.find(b => !b.hasC4) || members[0] || null;
        if (lead) packLeaders[prong.id] = lead;
    }

    const nextDirs = {};
    for (let i = 0; i < tBots.length; i++) {
        const b = tBots[i];
        const myProng = prongOfBot[b.id];
        const isFlankProng = Boolean(secondaryProng && myProng.id === secondaryProng.id);
        const distToStage = Math.hypot(myProng.stagePos.x - b.x, myProng.stagePos.y - b.y);
        const wasStaging = st.directives?.[b.id]?.role === "ATTACK_STAGE";
        const shouldHoldStage = attackMode === "SPLIT" && syncPhase === "STAGING" && distToStage <= (wasStaging ? 225 : 180);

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

        // Prong 2 (Flank / Mid Doors Wrap): enabled for 3-5 CTs, or 2 CTs if a non-defuser is already in Mid/flank
        const nonDefusers = ctBots.filter(b => b !== defuser);
        const alreadyHaveFlankBot = nonDefusers.some(b => b.x <= 1780);
        const allowTwoProngs = ctBots.length >= 3 || (ctBots.length === 2 && alreadyHaveFlankBot);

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
    const desiredFlankCount = flankPortal ? (ctBots.length >= 4 ? 2 : 1) : 0;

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
    if (pincerState.phase !== "UTIL_EXEC") return false;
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
    const siteRect = siteKey === "B" ? MAP.siteB : MAP.siteA;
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
    if (bot.team === "T" && !c4State.isPlanted && pincerState.phase === "UTIL_EXEC" && tryTUnifiedExecuteUtility(bot)) return true;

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
        if (dHz < 165) {
            penalty += Math.min(720, (hz.kills || 1) * 210);
        } else if (dHz <= 540 && !isInsideSmoke(node.x, node.y, 20) && getMapLineOfSight(hz.x, hz.y, node.x, node.y)) {
            penalty += Math.min(440, (hz.kills || 1) * 145);
        }
    }
    const savedDangerNodes = getPersistentDangerSpotsForBot(bot, "PRE_PLANT", 2400);
    for (let i = 0; i < savedDangerNodes.length; i++) {
        const sd = savedDangerNodes[i];
        if (isSectorRecentlyCleared("T", sd.x, sd.y, 135)) continue;
        if (Math.hypot(sd.x - node.x, sd.y - node.y) < 165) {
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

    // 5. Caller-driven prong cohesion: keep teammates on the same ATTACK prong grouped as a man-advantage trade train
    const tCallerDir = (world.tCallerState?.round === matchState.roundNumber)
        ? world.tCallerState.directives?.[bot.id]
        : null;
    const callerProngLanes = Array.isArray(tCallerDir?.prongLanes) ? tCallerDir.prongLanes : null;
    const callerUsesMid = Boolean(callerProngLanes && callerProngLanes.includes("MID"));

    if (callerProngLanes) {
        if (!callerProngLanes.includes(node.lane) && node.lane !== "SPINE" && node.lane !== "SITE_A" && node.lane !== "SITE_B") {
            penalty += 480;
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
        const callWantsDefault = activeCall?.callStyle === "DEFAULT_HOLD";
        const expertRollDefault = !activeCall && hasRecordedPush && (matchState.roundNumber > 1) && (rnd() < 0.28);
        const shouldDefault = Boolean(callWantsDefault || expertRollDefault) && world.livingT.length >= 3;

        world.tDefaultState = {
            round: matchState.roundNumber,
            active: shouldDefault,
            released: !shouldDefault,
            holdUntilElapsed: 6.5 + rnd() * 2.5, // Brief 6.5-9s anti-rush check so Ts never look frozen
            assignments: {}
        };
    }

    const st = world.tDefaultState;
    if (!st.active) return;

    // Release immediately on any kill, active fight/damage, fresh CT contact, or heavy stack
    const openingPickScored = world.livingCT.length < 5 || world.livingT.length < 5;
    const anyFightOrContact = (world.livingT || []).some(t =>
        t && !t.isDead && (
            Boolean(t.targetEnemy && !t.targetEnemy.isDead) ||
            Boolean(t.lastHitBy && !t.lastHitBy.isDead && (world.gameTime - (t.lastHitTime || -99)) < 2.0)
        )
    ) || Object.values(world.sharedEnemyIntelT || {}).some(intel =>
        intel && intel.enemy && !intel.enemy.isDead && !intel.isSpotCleared && (world.gameTime - intel.time) <= 2.5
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
    const callerDirs = bot.team === "CT" ? world.ctCallerState?.directives : world.tCallerState?.directives;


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

function beginTrackedReload(bot, inCover = true) {
    bot._reloadStartedAt = world.gameTime;
    bot._reloadStartClip = bot.getCurrentClip ? bot.getCurrentClip() : 0;
    bot._reloadWasInCover = Boolean(inCover);
    bot.isScoped = false;
    onEvoBotAction(bot, 'RELOAD');
    startReload(bot);
}

function evaluateReloadSafety(bot) {
    const cfg = getEffectiveReloadConfig();
    const now = world.gameTime;

    const recentHit = Boolean(bot.lastHitBy && !bot.lastHitBy.isDead && (now - (bot.lastHitTime || -99) < 2.2));
    const recentSight = bot.lastSeenEnemyPos && (!bot.lastSeenEnemy || !bot.lastSeenEnemy.isDead) &&
        (now - bot.lastSeenEnemyPos.time < 2.8)
        ? bot.lastSeenEnemyPos
        : null;
    const recentSound = bot.lastHeardSound && (!bot.lastHeardSound.shooter || !bot.lastHeardSound.shooter.isDead) &&
        (now - bot.lastHeardSound.time < 2.6)
        ? bot.lastHeardSound
        : null;

    let nearestThreatPos = null;
    let nearestThreatDist = Infinity;
    const considerThreat = (pos) => {
        if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)) return;
        const d = Math.hypot(pos.x - bot.x, pos.y - bot.y);
        if (d < nearestThreatDist) {
            nearestThreatDist = d;
            nearestThreatPos = pos;
        }
    };

    if (recentHit) considerThreat(bot.lastDamageSourcePos || bot.lastHitBy);
    if (recentSight) considerThreat(recentSight);
    if (recentSound) considerThreat(recentSound);
    if (bot.tradeTarget && !bot.tradeTarget.isDead && (bot.tradeTimer || 0) > 0) considerThreat(bot.tradeTarget);

    const intelMap = bot.team === "CT" ? world.sharedEnemyIntelCT : world.sharedEnemyIntelT;
    for (const id in (intelMap || {})) {
        const intel = intelMap[id];
        if (!intel || !intel.enemy || intel.enemy.isDead || intel.isSpotCleared) continue;
        if ((now - intel.time) > 3.0) continue;
        considerThreat({ x: intel.x, y: intel.y });
    }

    const isHiddenFromThreat = !nearestThreatPos ||
        isInsideSmoke(bot.x, bot.y, 12) ||
        !getMapLineOfSight(bot.x, bot.y, nearestThreatPos.x, nearestThreatPos.y);

    const teammates = bot.team === "CT" ? world.livingCT : world.livingT;
    const hasCoveringAlly = teammates.some(m =>
        m && m !== bot && !m.isDead && !m.isReloading && Math.hypot(m.x - bot.x, m.y - bot.y) <= 340
    );

    const urgentDefuseContest = c4State.isPlanted && bot.team === "T" && c4State.isBeingDefused;
    const isSafeLull = !recentHit &&
        !urgentDefuseContest &&
        (!bot.tradeTarget || bot.tradeTarget.isDead || (bot.tradeTimer || 0) <= 0) &&
        (!nearestThreatPos || nearestThreatDist > cfg.safeDist + 80);

    return { cfg, nearestThreatPos, nearestThreatDist, isHiddenFromThreat, hasCoveringAlly, isSafeLull };
}

export function tryTacticalReload(bot) {
    if (!bot || bot.isDead || bot.isReloading || bot.isDefusing || bot.executePhase === "PLANT_LOCK") return false;
    if (bot.pendingUtilityThrow || bot.targetEnemy) return false;

    const safety = evaluateReloadSafety(bot);
    const { cfg, nearestThreatDist, isHiddenFromThreat, hasCoveringAlly, isSafeLull } = safety;

    // 1. Background primary awareness: never run around with an empty (0/x) primary while holding knife or pistol
    const pKey = bot.primaryKey;
    const pWep = pKey ? WEAPONS[pKey] : null;
    if (pKey && pWep) {
        const pClip = bot.clips?.[pKey] || 0;
        const pRes = bot.reserves?.[pKey] || 0;
        if (bot.activeSlot !== 1 && pRes > 0) {
            const pEmpty = pClip <= 0;
            const pNeedsLullTopOff = isSafeLull && pClip < pWep.clip &&
                pClip <= Math.max(3, Math.floor(pWep.clip * cfg.lullTopOffRatio));
            if ((pEmpty && (isSafeLull || isHiddenFromThreat || nearestThreatDist > 260)) || pNeedsLullTopOff) {
                bot.selectSlot(1);
                beginTrackedReload(bot, isHiddenFromThreat);
                return true;
            }
        }
    }

    const key = bot.getEquippedKey();
    const wep = bot.getWeapon();
    if (!wep || wep.category === "knife" || wep.category === "c4" || wep.category === "grenade") return false;

    const currentClip = bot.getCurrentClip();
    const reserve = bot.reserves ? (bot.reserves[key] || 0) : 0;

    // 2. Equipped gun is completely dry (0/0): switch immediately to a loaded weapon instead of holding 0/0
    if (currentClip <= 0 && reserve <= 0) {
        if (bot.activeSlot === 1 && bot.secondaryKey) {
            const sTotal = (bot.clips?.[bot.secondaryKey] || 0) + (bot.reserves?.[bot.secondaryKey] || 0);
            bot.selectSlot(sTotal > 0 ? 2 : 3);
            return true;
        }
        if (bot.activeSlot === 2 && pKey) {
            const pTotal = (bot.clips?.[pKey] || 0) + (bot.reserves?.[pKey] || 0);
            bot.selectSlot(pTotal > 0 ? 1 : 3);
            return true;
        }
        bot.selectSlot(3);
        return true;
    }

    // 3. Empty magazine with reserve (0/x): always reload immediately instead of waiting to click dry
    if (currentClip <= 0 && reserve > 0) {
        beginTrackedReload(bot, isHiddenFromThreat);
        return true;
    }

    if (reserve <= 0 || currentClip >= wep.clip) return false;

    // 4. Good timing #1: Quiet lull / rotation -> proactively top off below lullTopOffRatio (default ~55%)
    const lullThreshold = Math.max(3, Math.floor(wep.clip * cfg.lullTopOffRatio));
    if (isSafeLull && currentClip <= lullThreshold) {
        beginTrackedReload(bot, isHiddenFromThreat);
        return true;
    }

    // 5. Good timing #2: Mid-round partial reload -> only reload when safe (in cover, teammate covering, or threat far)
    const cautiousThreshold = Math.max(2, Math.floor(wep.clip * cfg.cautiousClipRatio));
    if (currentClip <= cautiousThreshold) {
        const minFightableAmmo = (wep.category === "sniper" || key === "DEAGLE") ? 2 : 4;
        const enemyImminentExposed = !isHiddenFromThreat && nearestThreatDist < cfg.safeDist;

        // Hold fire-ready ammo if an enemy is actively closing in on our open angle
        if (enemyImminentExposed && currentClip >= minFightableAmmo) {
            return false;
        }
        if (cfg.preferCover && !isHiddenFromThreat && !hasCoveringAlly && nearestThreatDist < cfg.safeDist + 110 && currentClip >= minFightableAmmo) {
            return false;
        }

        beginTrackedReload(bot, isHiddenFromThreat);
        return true;
    }

    return false;
}

// Combat-time 0-ammo handler: never try to shoot a 0/x gun; quick-switch pistol up close or reload behind cover
function handleCombatEmptyClip(bot, activeTarget, distToTarget, aimAngle, dt) {
    if (!bot || bot.isReloading) return false;
    const key = bot.getEquippedKey();
    const wep = bot.getWeapon();
    if (!wep || wep.category === "knife" || wep.category === "c4" || wep.category === "grenade") return false;

    const currentClip = bot.getCurrentClip();
    if (currentClip > 0) return false;

    const reserve = bot.reserves ? (bot.reserves[key] || 0) : 0;
    const secKey = bot.secondaryKey;
    const secClip = secKey ? (bot.clips?.[secKey] || 0) : 0;
    const secTotal = secKey ? (secClip + (bot.reserves?.[secKey] || 0)) : 0;
    const priKey = bot.primaryKey;
    const priClip = priKey ? (bot.clips?.[priKey] || 0) : 0;
    const priTotal = priKey ? (priClip + (bot.reserves?.[priKey] || 0)) : 0;

    bot.isScoped = false;
    bot.multiCoverState = null;
    bot.isSegmentedRespray = false;

    // 1. Completely out of ammo (0/0) -> switch immediately
    if (reserve <= 0) {
        if (bot.activeSlot === 1) {
            bot.selectSlot(secTotal > 0 ? 2 : 3);
        } else if (bot.activeSlot === 2) {
            bot.selectSlot(priTotal > 0 ? 1 : 3);
        } else {
            bot.selectSlot(3);
        }
        return true;
    }

    // 2. Primary hit 0/x in a close fight with a loaded pistol ready -> instant pistol finish instead of reloading in their face
    const hasLOS = activeTarget && getMapLineOfSight(bot.x, bot.y, activeTarget.x, activeTarget.y);
    if (bot.activeSlot === 1 && key !== "AWP" && secClip > 0 && hasLOS && distToTarget <= 280) {
        bot.selectSlot(2);
        return true;
    }
    if (bot.activeSlot === 2 && priClip > 0) {
        bot.selectSlot(1);
        return true;
    }

    // 3. Immediately start reloading and move toward cover so the gun never stays stuck at 0/x
    beginTrackedReload(bot, !hasLOS);
    if (activeTarget && !activeTarget.isDead) {
        bot.reloadCoverSpot = bot.oppositeSitePushActive
            ? (c4State.plantSite === "A" ? { x: MAP.siteB.safeSpot.x, y: MAP.siteB.safeSpot.y } : { x: MAP.siteA.safeSpot.x, y: MAP.siteA.safeSpot.y })
            : findTacticalCover(bot, activeTarget.x, activeTarget.y);
        bot.angle = rotateTowardsDamped(bot.angle, aimAngle, 10.5, dt);
        if (Math.hypot(bot.reloadCoverSpot.x - bot.x, bot.reloadCoverSpot.y - bot.y) > 14) {
            steerBotToDestination(bot, bot.reloadCoverSpot.x, bot.reloadCoverSpot.y, 195, dt, { stopRadius: 12, autoAim: false });
        } else {
            brakeBot(bot, dt);
        }
    }
    return true;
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
            if (dBody < 46) score -= 500; // Avoid literal body overlap only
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

        // Crossfire angular separation relative to the enemy (strongly prefer >= 32° spread, but allow twin-peek if no wider angle exists)
        const enemyToCandAng = Math.atan2(cand.y - enemyPos.y, cand.x - enemyPos.x);
        const crossfireArc = Math.abs(normalizeAngle(enemyToCandAng - enemyToAllyAng));

        let score = baseBonus;
        score += Math.min(155, crossfireArc * 115);
        if (effectiveAllyPos && distToAlly < 140) {
            score -= (140 - distToAlly) * (twinEngage ? 1.4 : 3.0);
        }
        if (effectiveAllyPos && crossfireArc < (28 * Math.PI / 180)) {
            score -= twinEngage ? 65 : 165;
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
            if (dMate < 48) score -= 450;
            else if (dMate < stackRad) score -= (stackRad - dMate) * (twinEngage ? 1.8 : 3.4);

            const matePlan = mate.cachedCrossfirePlan;
            if (matePlan && world.gameTime < matePlan.until) {
                const dPlan = Math.hypot(cand.x - matePlan.x, cand.y - matePlan.y);
                if (dPlan < 52) score -= 340;
                else if (dPlan < stackRad + 15) score -= claimPen;
            }
            const mateClaim = mate._claimedMoveDest;
            if (mateClaim) {
                const dClaim = Math.hypot(cand.x - mateClaim.x, cand.y - mateClaim.y);
                if (dClaim < 52) score -= 340;
                else if (dClaim < stackRad + 15) score -= claimPen;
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
            for (let i = 0; i < teammates.length; i++) {
                const ally = teammates[i];
                if (ally === bot) continue;
                const dAlly = Math.hypot(worldPt.x - ally.x, worldPt.y - ally.y);
                if (dAlly < 48) score -= 480;
                else if (dAlly < desiredGap) score -= (desiredGap - dAlly) * (twinSwing ? 2.0 : 3.8);

                const allyClaim = ally.cachedSupportPos || ally._claimedMoveDest;
                if (allyClaim) {
                    const dClaim = Math.hypot(worldPt.x - allyClaim.x, worldPt.y - allyClaim.y);
                    if (dClaim < 48) score -= 380;
                    else if (dClaim < desiredGap) score -= twinSwing ? 130 : 250;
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

const AUTO_SPRAY_WEAPONS = new Set(["AK47", "M4A1", "MP5", "VECTOR"]);

export function evaluateMultiEnemyCombatContext(bot, primaryTarget) {
    if (!bot || !primaryTarget || primaryTarget.isDead) {
        return { isMultiEnemy: false, visibleCount: 0, groupCenterX: 0, groupCenterY: 0 };
    }

    const wepKey = bot.getEquippedKey();
    if (!AUTO_SPRAY_WEAPONS.has(wepKey)) {
        return { isMultiEnemy: false, visibleCount: 1, groupCenterX: primaryTarget.x, groupCenterY: primaryTarget.y };
    }

    const distPrimary = Math.hypot(primaryTarget.x - bot.x, primaryTarget.y - bot.y);
    if (distPrimary > 480) {
        return { isMultiEnemy: false, visibleCount: 1, groupCenterX: primaryTarget.x, groupCenterY: primaryTarget.y };
    }

    const enemies = bot.team === "CT" ? world.livingT : world.livingCT;
    const toPrimaryAng = Math.atan2(primaryTarget.y - bot.y, primaryTarget.x - bot.x);

    const sixthSenseActive = (apocalypseState.sixthSenseUntilByTeam?.[bot.team] || 0) > world.gameTime;
    const visibleCluster = [primaryTarget];
    for (let i = 0; i < enemies.length; i++) {
        const e = enemies[i];
        if (!e || e.isDead || e === primaryTarget) continue;
        const dBot = Math.hypot(e.x - bot.x, e.y - bot.y);
        if (dBot > 520) continue;

        const dBetween = Math.hypot(e.x - primaryTarget.x, e.y - primaryTarget.y);
        const angDiff = Math.abs(normalizeAngle(Math.atan2(e.y - bot.y, e.x - bot.x) - toPrimaryAng));
        if ((dBetween <= 245 || angDiff <= 0.62) &&
            ((sixthSenseActive && !e.isApocalypseClone) || !isInsideSmoke(e.x, e.y, 12)) &&
            getMapLineOfSight(bot.x, bot.y, e.x, e.y)) {
            visibleCluster.push(e);
        }
    }

    let expectedSecondEnemy = false;
    if (visibleCluster.length < 2) {
        // 1. Fresh acoustic footsteps/gunfire indicating a 2nd pusher stacked behind the entry fragger
        if (bot.lastHeardSound &&
            bot.lastHeardSound.shooter &&
            bot.lastHeardSound.shooter !== primaryTarget &&
            !bot.lastHeardSound.shooter.isDead &&
            (world.gameTime - bot.lastHeardSound.time < 2.0) &&
            Math.hypot(bot.lastHeardSound.x - primaryTarget.x, bot.lastHeardSound.y - primaryTarget.y) <= 280) {
            expectedSecondEnemy = true;
        }

        // 2. Shared squad intel showing another enemy stacked in the same choke/corridor
        if (!expectedSecondEnemy) {
            const intelMap = bot.team === "CT" ? world.sharedEnemyIntelCT : world.sharedEnemyIntelT;
            for (const id in (intelMap || {})) {
                const intel = intelMap[id];
                if (!intel || !intel.enemy || intel.enemy === primaryTarget || intel.enemy.isDead || intel.isSpotCleared) continue;
                if ((world.gameTime - intel.time < 2.2) &&
                    Math.hypot(intel.x - primaryTarget.x, intel.y - primaryTarget.y) <= 280) {
                    expectedSecondEnemy = true;
                    break;
                }
            }
        }

        // 3. Anchoring a choke at close-to-medium range while multiple enemies are alive
        if (!expectedSecondEnemy && bot.isHoldingCrossfire && distPrimary <= 340 && enemies.length >= 2) {
            expectedSecondEnemy = true;
        }
    }

    let sumX = 0;
    let sumY = 0;
    for (let i = 0; i < visibleCluster.length; i++) {
        sumX += visibleCluster[i].x;
        sumY += visibleCluster[i].y;
    }

    const ctx = {
        isMultiEnemy: visibleCluster.length >= 2 || expectedSecondEnemy,
        visibleCount: visibleCluster.length,
        groupCenterX: sumX / visibleCluster.length,
        groupCenterY: sumY / visibleCluster.length
    };
    bot.multiEnemyCombat = ctx;
    return ctx;
}

export function getBotCombatAimPoint(bot, target, dt) {
    if (!target) return { x: 0, y: 0 };
    const stepDt = (dt && dt > 0 && dt < 0.25) ? dt : 0.016;
    const diffCfg = getDifficultyConfig();
    const driftMult = diffCfg.aimDriftMult || 1.0;
    const lagMult = diffCfg.trackingLagMult || 1.0;
    const wepKey = bot.getEquippedKey();
    const wep = bot.getWeapon();
    const isSniper = wep.category === "sniper" || wepKey === "AWP";
    const multiCtx = evaluateMultiEnemyCombatContext(bot, target);
    const isControlledMultiSpray = Boolean(multiCtx.isMultiEnemy && !isSniper && (diffCfg.recoilCompMult ?? 1.0) >= 0.90);

    // 1. Tracking Inertia ("Perceived Target" Spring): scales with trackingLagMult on Easy/Hard so strafing breaks bot aim
    if (!bot.perceivedAim ||
        bot.perceivedAim.targetId !== target.id ||
        (world.gameTime - bot.perceivedAim.lastTime) > 0.45) {
        const isSprayTransfer = Boolean(bot.isSprayTransferring && (bot.shotsFired || 0) >= 2);
        bot.perceivedAim = {
            targetId: target.id,
            x: isSprayTransfer && bot.perceivedAim ? (bot.perceivedAim.x * 0.45 + target.x * 0.55) : target.x,
            y: isSprayTransfer && bot.perceivedAim ? (bot.perceivedAim.y * 0.45 + target.y * 0.55) : target.y,
            vx: (target.vx || 0) * 0.45,
            vy: (target.vy || 0) * 0.45,
            lastTime: world.gameTime
        };
    } else {
        const posAlpha = 1 - Math.exp(-stepDt / (0.045 * lagMult));
        const velAlpha = 1 - Math.exp(-stepDt / (0.095 * lagMult));
        bot.perceivedAim.x += (target.x - bot.perceivedAim.x) * posAlpha;
        bot.perceivedAim.y += (target.y - bot.perceivedAim.y) * posAlpha;
        bot.perceivedAim.vx += ((target.vx || 0) - bot.perceivedAim.vx) * velAlpha;
        bot.perceivedAim.vy += ((target.vy || 0) - bot.perceivedAim.vy) * velAlpha;
        bot.perceivedAim.lastTime = world.gameTime;
    }

    const dist = Math.hypot(bot.perceivedAim.x - bot.x, bot.perceivedAim.y - bot.y);
    const bulletSpeed = (wep && wep.speed) ? wep.speed : 1600;
    const leadAccuracy = driftMult > 1.0 ? Math.max(0.35, 1.0 - (driftMult - 1.0) * 0.50) : 1.0;
    const leadTime = Math.min(0.35, dist / bulletSpeed) * leadAccuracy;

    const predictedBaseX = bot.perceivedAim.x + bot.perceivedAim.vx * leadTime;
    const predictedBaseY = bot.perceivedAim.y + bot.perceivedAim.vy * leadTime;

    const recentlyFlinched = bot.lastHitBy && !bot.lastHitBy.isDead && (world.gameTime - (bot.lastHitTime || -99) < 0.18);
    const flinchJitter = recentlyFlinched ? 13.5 : 0;

    if (isSniper) {
        const sniperExtraSpread = Math.max(0, (driftMult - 1.0) * 18.0);
        const sniperJitter = ((bot.isMoving ? 15.0 : 2.6) + flinchJitter) * driftMult + sniperExtraSpread * (0.35 + rnd() * 0.65);
        bot.aimOffsetAngle = (bot.aimOffsetAngle || 0) + (rnd() - 0.5) * 0.55;
        return {
            x: predictedBaseX + Math.cos(bot.aimOffsetAngle) * sniperJitter,
            y: predictedBaseY + Math.sin(bot.aimOffsetAngle) * sniperJitter
        };
    }

    // 2. Conditional Head-vs-Chest Bias: pro multi-spray pulls down to upper chest after bullet 1
    const shots = bot.shotsFired || 0;
    const botSpeed = Math.hypot(bot.vx || 0, bot.vy || 0);
    const isStationary = botSpeed < 42;
    const angleToTarget = Math.atan2(predictedBaseY - bot.y, predictedBaseX - bot.x);
    const isPreAligned = Math.abs(normalizeAngle(angleToTarget - bot.angle)) < 0.24;
    const isLowHpFinish = (target.health || 100) <= 35;

    const archHeadCap = (bot.archetype === "ENTRY" || bot.archetype === "AWPER")
        ? 0.92
        : (bot.archetype === "SUPPORT" ? 0.55 : 0.68);
    const rangeFactor = Math.max(0.25, Math.min(1.0, 1.0 - Math.max(0, dist - 320) / 560));
    const moveFactor = isStationary ? 1.0 : 0.35;
    const alignFactor = isPreAligned ? 1.0 : 0.55;
    const shotDecay = Math.max(0.0, 1.0 - (shots * 0.42));

    let headBias = (isLowHpFinish || bot.isSegmentedRespray)
        ? 0.0
        : Math.max(0.0, Math.min(1.0, archHeadCap * rangeFactor * moveFactor * alignFactor * shotDecay));

    if (isControlledMultiSpray && shots >= 1) {
        headBias = Math.min(headBias, 0.18);
    }
    headBias *= diffCfg.headBiasMult;

    let aimX = predictedBaseX + Math.cos(target.angle) * (HEAD_OFFSET * headBias);
    let aimY = predictedBaseY + Math.sin(target.angle) * (HEAD_OFFSET * headBias);

    // 3. Recoil Pattern Compensation: extended clean control through bullet 8 & residual pull-down on segmented re-sprays
    const pattern = SPRAY_PATTERNS[wepKey];
    if (pattern && pattern.length > 0 && shots > 0) {
        const shotIdx = Math.min(shots, pattern.length - 1);
        const activePatternOffset = pattern[shotIdx];
        if (activePatternOffset !== 0) {
            let compEfficiency;
            if ((isControlledMultiSpray || bot.isSegmentedRespray) && shots <= 8) {
                const baseProControl = (bot.archetype === "ENTRY" || bot.archetype === "ANCHOR") ? 0.80 : 0.72;
                compEfficiency = baseProControl - Math.max(0, (shots - 5) * 0.04);
            } else {
                const fatigueT = Math.max(0, Math.min(1, (shots - 3) / 7));
                compEfficiency = 0.78 - fatigueT * 0.52;
            }
            const rawAngle = Math.atan2(aimY - bot.y, aimX - bot.x);
            const compensatedAngle = rawAngle - (activePatternOffset * compEfficiency * diffCfg.recoilCompMult);
            aimX = bot.x + Math.cos(compensatedAngle) * dist;
            aimY = bot.y + Math.sin(compensatedAngle) * dist;
        }
    }

    // 4. Dynamic Crosshair Drift (tightened ~35% during controlled 8-bullet multi-enemy spray)
    bot.aimOffsetAngle = (bot.aimOffsetAngle || 0) + (rnd() - 0.5) * 0.65;
    const controlScale = (isControlledMultiSpray && shots <= 8) ? 0.65 : 1.0;
    const rangeDrift = Math.min(6.5, dist * 0.011) * controlScale;
    const moveDrift = (isStationary ? 0 : 6.5) * (isControlledMultiSpray ? 0.60 : 1.0);
    const sprayDrift = Math.min(11.0, shots * 1.15) * controlScale;
    const panicDrift = (bot.health || 100) < 35 ? 5.5 : 0;

    // Extra pixel scatter only on difficulties with aimDriftMult > 1.0 (0px on Expert / DOOM / Apocalypse)
    const extraDiffDrift = Math.max(0, (driftMult - 1.0) * 14.0);
    const maxDrift = ((isStationary && shots === 0 ? (HEAD_RADIUS * 0.68) : (TORSO_RADIUS * 0.55)) +
        rangeDrift + moveDrift + sprayDrift + panicDrift + flinchJitter) * driftMult + extraDiffDrift;
    const minDrift = ((isStationary && shots === 0) ? 0.6 : 2.2) * driftMult + extraDiffDrift * 0.45;

    const desiredDivergence = minDrift + rnd() * Math.max(0.5, maxDrift - minDrift);
    bot.aimErrorDist = bot.aimErrorDist !== undefined
        ? (bot.aimErrorDist * 0.70 + desiredDivergence * 0.30)
        : desiredDivergence;

    return {
        x: aimX + Math.cos(bot.aimOffsetAngle) * bot.aimErrorDist,
        y: aimY + Math.sin(bot.aimOffsetAngle) * bot.aimErrorDist
    };
}

export function getDesiredAWPScopeLevel(bot, aimAngle = null) {
    const awpCfg = getBotAWPScopeConfig(bot);
    if (!awpCfg || (awpCfg.scopeZoomPref || 1) < 2) return 1;
    const checkAngle = (aimAngle !== null && aimAngle !== undefined) ? aimAngle : bot.angle;
    const muzzleDist = (bot.radius || TORSO_RADIUS) + 8;
    const startX = bot.x + Math.cos(checkAngle) * muzzleDist;
    const startY = bot.y + Math.sin(checkAngle) * muzzleDist;
    if (checkWallCollision(startX, startY, 4)) return 1;
    const hitPt = getRayObstacleEndpoint(startX, startY, checkAngle, 520);
    return Math.hypot(hitPt.x - startX, hitPt.y - startY) >= 440 ? 2 : 1;
}

export function hasAWPScopeLineClearance(bot, aimAngle = null) {
    if (!bot) return false;
    const checkAngle = (aimAngle !== null && aimAngle !== undefined) ? aimAngle : bot.angle;
    const muzzleDist = (bot.radius || TORSO_RADIUS) + 8;
    const startX = bot.x + Math.cos(checkAngle) * muzzleDist;
    const startY = bot.y + Math.sin(checkAngle) * muzzleDist;
    if (checkWallCollision(startX, startY, 4)) return false;

    const awpCfg = getBotAWPScopeConfig(bot);
    const minClearDist = awpCfg ? (awpCfg.preScopeRange ?? 135) : 135;
    const hitPt = getRayObstacleEndpoint(startX, startY, checkAngle, Math.max(220, minClearDist + 30));
    const clearDist = Math.hypot(hitPt.x - startX, hitPt.y - startY);
    return clearDist >= minClearDist;
}

// Verifies the actual weapon barrel (not just body center) has an unobstructed shot to (targetX, targetY)
export function hasBotMuzzleShotClearance(bot, targetX, targetY) {
    if (!bot || !Number.isFinite(targetX) || !Number.isFinite(targetY)) return false;

    // Point-blank enemies inside barrel length: fall back to body-center LOS so they aren't behind the muzzle
    const centerDist = Math.hypot(targetX - bot.x, targetY - bot.y);
    if (centerDist <= 58) {
        return getMapLineOfSight(bot.x, bot.y, targetX, targetY);
    }

    const wepKey = bot.getEquippedKey ? bot.getEquippedKey() : null;
    const muzzleChecks = wepKey === "DUALIES"
        ? [getWeaponMuzzleWorldPos(bot, "left", true), getWeaponMuzzleWorldPos(bot, "right", true)]
        : [getWeaponMuzzleWorldPos(bot, null, true)];

    for (let i = 0; i < muzzleChecks.length; i++) {
        const m = muzzleChecks[i];
        if (!m) continue;
        if (checkWallCollision(m.x, m.y, 2.5)) return false;
        if (!getMapLineOfSight(bot.x, bot.y, m.x, m.y)) return false;
        if (!getMapLineOfSight(m.x, m.y, targetX, targetY)) return false;
    }
    return true;
}

// Finds the shortest lateral/step-back direction that pulls a wall-blocked gun barrel past the corner edge
export function getMuzzleUnblockStrafeAngle(bot, targetX, targetY) {
    if (!bot || !Number.isFinite(targetX) || !Number.isFinite(targetY)) return null;

    const aimAng = Math.atan2(targetY - bot.y, targetX - bot.x);
    const muzzle = getWeaponMuzzleWorldPos(bot, null, true);
    const offX = muzzle.x - bot.x;
    const offY = muzzle.y - bot.y;
    const rad = (bot.radius || TORSO_RADIUS) + 2;

    // Try stepping left first (pulls right-mounted +6px barrels clear fastest), then right, then slight step-back
    const candidateDirs = [
        normalizeAngle(aimAng - Math.PI / 2),
        normalizeAngle(aimAng + Math.PI / 2),
        normalizeAngle(aimAng - Math.PI * 0.68),
        normalizeAngle(aimAng + Math.PI * 0.68),
        normalizeAngle(aimAng + Math.PI)
    ];

    for (const stepDist of [20, 34]) {
        for (let i = 0; i < candidateDirs.length; i++) {
            const dir = candidateDirs[i];
            const nx = bot.x + Math.cos(dir) * stepDist;
            const ny = bot.y + Math.sin(dir) * stepDist;
            if (checkWallCollision(nx, ny, rad)) continue;
            if (!hasBodyClearance(bot.x, bot.y, nx, ny, bot.radius + 1)) continue;

            const mx = nx + offX;
            const my = ny + offY;
            if (checkWallCollision(mx, my, 2.5)) continue;
            if (!getMapLineOfSight(nx, ny, mx, my)) continue;
            if (getMapLineOfSight(mx, my, targetX, targetY)) {
                return dir;
            }
        }
    }
    return null;
}

export function executeAWPTactics(bot, dt, activeTarget, aimAngle, distToTarget, aimPoint = null) {
    const sixthSenseCaptured = Boolean(
        activeTarget && !activeTarget.isApocalypseClone &&
        (apocalypseState.sixthSenseUntilByTeam?.[bot.team] || 0) > world.gameTime
    );
    const hasLOS = activeTarget
        ? (sixthSenseCaptured
            ? getMapLineOfSight(bot.x, bot.y, activeTarget.x, activeTarget.y)
            : getLineOfSight(bot.x, bot.y, activeTarget.x, activeTarget.y))
        : false;
    const fireTargetX = aimPoint ? aimPoint.x : (activeTarget ? activeTarget.x : bot.x + Math.cos(aimAngle) * 300);
    const fireTargetY = aimPoint ? aimPoint.y : (activeTarget ? activeTarget.y : bot.y + Math.sin(aimAngle) * 300);
    const STANDOFF_SAFE_DISTANCE = 420;
    const awpAmmoLeft = (bot.clips?.["AWP"] || 0) + (bot.reserves?.["AWP"] || 0);

    // During the un-defusable C4 opposite-site push, never stop to scope-hold inside the blast zone
    if (bot.oppositeSitePushActive) {
        bot.isScoped = false;
        bot.isCrouching = false;
        if (bot.secondaryKey && ((bot.clips?.[bot.secondaryKey] || 0) + (bot.reserves?.[bot.secondaryKey] || 0)) > 0) {
            bot.selectSlot(2);
            return false;
        }
        const oppSite = c4State.plantSite === "A" ? MAP.siteB : MAP.siteA;
        steerBotToDestination(bot, oppSite.safeSpot.x, oppSite.safeSpot.y, 200, dt, { stopRadius: 20, autoAim: false });
        if (activeTarget) {
            bot.angle = rotateTowardsDamped(bot.angle, aimAngle, 12.0, dt);
            if (hasLOS && (bot.equipTimer || 0) <= 0 && Math.abs(normalizeAngle(aimAngle - bot.angle)) < 0.20) {
                performAttack(bot, fireTargetX, fireTargetY, false);
            }
        }
        return true;
    }

    // Pure-AWP discipline: only switch to secondary weapon when completely out of AWP ammunition
    if (awpAmmoLeft <= 0) {
        bot.isScoped = false;
        bot.awpBoltActive = false;
        bot.awpCoverSpot = null;
        const hasSecondaryAmmo = bot.secondaryKey &&
            ((bot.clips?.[bot.secondaryKey] || 0) + (bot.reserves?.[bot.secondaryKey] || 0)) > 0;
        bot.selectSlot(hasSecondaryAmmo ? 2 : 3);
        return false;
    }

    const resolveAWPThreatPos = () => {
        if (activeTarget && !activeTarget.isDead) {
            return { x: activeTarget.x, y: activeTarget.y };
        }
        if (bot.lastSeenEnemyPos) {
            return { x: bot.lastSeenEnemyPos.x, y: bot.lastSeenEnemyPos.y };
        }
        if (bot.lastHeardSound) {
            return { x: bot.lastHeardSound.x, y: bot.lastHeardSound.y };
        }
        return {
            x: bot.x + Math.cos(aimAngle) * 360,
            y: bot.y + Math.sin(aimAngle) * 360
        };
    };

    // Priority 1 for AWP: Reloading -> unscope and tuck into safe cover immediately
    if (bot.isReloading) {
        bot.isScoped = false;
        bot.isCrouching = false;
        bot.awpBoltActive = false;
        bot.awpCoverSpot = null;

        const threatPos = resolveAWPThreatPos();
        if (!bot.reloadCoverSpot || Math.hypot(bot.reloadCoverSpot.x - bot.x, bot.reloadCoverSpot.y - bot.y) > 360) {
            bot.reloadCoverSpot = findTacticalCover(bot, threatPos.x, threatPos.y);
        }

        const watchAng = Math.atan2(threatPos.y - bot.y, threatPos.x - bot.x);
        bot.angle = rotateTowardsDamped(bot.angle, watchAng, 11.5, dt);

        const distToReloadCover = Math.hypot(bot.reloadCoverSpot.x - bot.x, bot.reloadCoverSpot.y - bot.y);
        if (distToReloadCover > 14) {
            steerBotToDestination(bot, bot.reloadCoverSpot.x, bot.reloadCoverSpot.y, 200, dt, { stopRadius: 10, autoAim: false });
        } else if (getLineOfSight(bot.x, bot.y, threatPos.x, threatPos.y)) {
            const awayAng = normalizeAngle(watchAng + Math.PI);
            if (!checkWallCollision(bot.x + Math.cos(awayAng) * 26, bot.y + Math.sin(awayAng) * 26, bot.radius)) {
                moveBotWithSliding(bot, awayAng, 195, dt, false);
            } else {
                brakeBot(bot, dt);
            }
        } else {
            brakeBot(bot, dt);
        }
        return true;
    }

    // Priority 2 for AWP: Cycling the bolt -> unscope and retreat into safe cover for the entire bolt cycle
    if (bot.awpBoltTimer > 0) {
        bot.isScoped = false;
        bot.isCrouching = false;

        const threatPos = resolveAWPThreatPos();
        if (!bot.awpBoltActive || !bot.awpCoverSpot || Math.hypot(bot.awpCoverSpot.x - bot.x, bot.awpCoverSpot.y - bot.y) > 360) {
            bot.awpBoltActive = true;
            bot.awpCoverSpot = findTacticalCover(bot, threatPos.x, threatPos.y);
        }

        const watchAng = Math.atan2(threatPos.y - bot.y, threatPos.x - bot.x);
        bot.angle = rotateTowardsDamped(bot.angle, watchAng, 12.0, dt);

        const coverBlocksThreat = !getLineOfSight(bot.awpCoverSpot.x, bot.awpCoverSpot.y, threatPos.x, threatPos.y);
        const distToBoltCover = Math.hypot(bot.awpCoverSpot.x - bot.x, bot.awpCoverSpot.y - bot.y);
        if (coverBlocksThreat && distToBoltCover > 16) {
            steerBotToDestination(bot, bot.awpCoverSpot.x, bot.awpCoverSpot.y, 200, dt, { stopRadius: 10, autoAim: false });
        } else if (!coverBlocksThreat && getLineOfSight(bot.x, bot.y, threatPos.x, threatPos.y)) {
            // Fallback evasive backpedal only when no real wall cover exists (never ping-pong around awpCoverSpot)
            const awayAng = normalizeAngle(watchAng + Math.PI + (bot.counterStrafeDir || 1) * 0.35);
            if (!checkWallCollision(bot.x + Math.cos(awayAng) * 26, bot.y + Math.sin(awayAng) * 26, bot.radius)) {
                moveBotWithSliding(bot, awayAng, 195, dt, false);
            } else {
                brakeBot(bot, dt);
            }
        } else {
            brakeBot(bot, dt);
        }
        return true;
    }

    bot.awpBoltActive = false;
    bot.awpCoverSpot = null;

    if (handleCombatEmptyClip(bot, activeTarget, distToTarget, aimAngle, dt)) {
        return true;
    }

    bot.awpEmergencyRetreat = false;
    const preAlignedDiff = Math.abs(normalizeAngle(aimAngle - bot.angle));
    const isCrosshairReady = preAlignedDiff < 0.28;
    if (isCrosshairReady && !bot.isMoving && bot.reactionTimer === 0) {
        bot.combatCadenceState = "STOP_AND_BURST";
        bot.combatCadenceTimer = 0;
    }

    const awpDiff = getDifficultyConfig();
    const awpTurnMult = awpDiff.aimTurnMult || 1.0;
    bot.reactionTimer += dt;
    const isFastReactionArchetype = bot.archetype === "AWPER" || bot.archetype === "ENTRY";
    const isReducedDiffAWP = (awpDiff.reactionMult || 1.0) > 1.05;
    const preAimScale = isReducedDiffAWP
        ? ((awpDiff.reactionMult || 1.0) >= 1.8 ? 1.0 : 0.88)
        : (isFastReactionArchetype ? 0.55 : 0.70);
    const rawAWPDelay = Math.max(bot.humanReactionDelay || 0.1775, awpDiff.reactionMin || 0);
    const baseDelay = isCrosshairReady ? rawAWPDelay * preAimScale : rawAWPDelay;
    const effectiveDelay = baseDelay + getSensoryDistraction(bot) * 0.08;
    if (bot.reactionTimer < effectiveDelay) {
        if ((awpDiff.reactionMult || 1.0) < 1.8) {
            brakeBot(bot, dt);
        }
        return true;
    }

    bot.angle = rotateTowardsDamped(bot.angle, aimAngle, 14.0 * awpTurnMult, dt, 10.5 * awpTurnMult);
    const alignedDiff = Math.abs(normalizeAngle(aimAngle - bot.angle));

    const awpEvoCfg = getBotAWPScopeConfig(bot);
    const unscopeDist = awpEvoCfg ? awpEvoCfg.unscopeCloseDist : 240;
    const pistolDist = awpEvoCfg ? awpEvoCfg.pistolSwitchDist : 0;

    // Close-range rush: evolved AWPer unscopes earlier and may quick-switch to secondary pistol when rushed up close
    if (distToTarget <= unscopeDist && activeTarget) {
        bot.isScoped = false;
        const secClip = bot.secondaryKey ? (bot.clips?.[bot.secondaryKey] || 0) : 0;
        if (pistolDist > 0 && distToTarget <= pistolDist && secClip > 0 &&
            (bot.getCurrentClip() <= 0 || alignedDiff >= 0.14 || activeTarget.health <= 55)) {
            bot.selectSlot(2);
            return false;
        }
        const hasCloseMuzzleClear = hasBotMuzzleShotClearance(bot, fireTargetX, fireTargetY);
        if (alignedDiff < 0.18 && hasCloseMuzzleClear) {
            brakeBot(bot, dt);
            performAttack(bot, fireTargetX, fireTargetY, false);
        } else if (!hasCloseMuzzleClear) {
            const unblockAng = getMuzzleUnblockStrafeAngle(bot, fireTargetX, fireTargetY);
            if (unblockAng !== null) {
                moveBotWithSliding(bot, unblockAng, 180, dt, false);
            } else {
                brakeBot(bot, dt);
            }
        } else {
            const kiteAng = normalizeAngle(aimAngle + ((bot.counterStrafeDir || 1) * (Math.PI * 0.62)));
            if (!checkWallCollision(bot.x + Math.cos(kiteAng) * 26, bot.y + Math.sin(kiteAng) * 26, bot.radius)) {
                moveBotWithSliding(bot, kiteAng, 180, dt, false);
            } else {
                brakeBot(bot, dt);
            }
        }
        return true;
    }

    if (hasLOS) {
        bot.awpHoldTimer = 0;

        // Stay evasive and un-scoped while still drawing the AWP (try opposite lateral side before cached cover fallback)
        if ((bot.equipTimer || 0) > 0) {
            bot.isScoped = false;
            const dir = bot.counterStrafeDir || 1;
            let evadeAng = aimAngle + dir * (Math.PI / 2);
            const oppAng = aimAngle - dir * (Math.PI / 2);
            if (checkWallCollision(bot.x + Math.cos(evadeAng) * 28, bot.y + Math.sin(evadeAng) * 28, bot.radius) &&
                !checkWallCollision(bot.x + Math.cos(oppAng) * 28, bot.y + Math.sin(oppAng) * 28, bot.radius)) {
                if (world.gameTime >= (bot.strafeDirLockUntil || 0)) {
                    bot.counterStrafeDir = -dir;
                    bot.strafeDirLockUntil = world.gameTime + 0.35;
                }
                evadeAng = oppAng;
            }
            if (!checkWallCollision(bot.x + Math.cos(evadeAng) * 28, bot.y + Math.sin(evadeAng) * 28, bot.radius)) {
                moveBotWithSliding(bot, evadeAng, 185, dt, false);
            } else {
                if (!bot.awpCoverSpot || Math.hypot(bot.awpCoverSpot.x - bot.x, bot.awpCoverSpot.y - bot.y) > 360) {
                    bot.awpCoverSpot = findTacticalCover(bot, activeTarget.x, activeTarget.y);
                }
                steerBotToDestination(bot, bot.awpCoverSpot.x, bot.awpCoverSpot.y, 190, dt, { stopRadius: 12, autoAim: false });
            }
            return true;
        }

        const hasMuzzleClear = hasBotMuzzleShotClearance(bot, fireTargetX, fireTargetY);
        if (!hasMuzzleClear) {
            const unblockAng = getMuzzleUnblockStrafeAngle(bot, fireTargetX, fireTargetY);
            if (unblockAng !== null) {
                bot.isScoped = false;
                moveBotWithSliding(bot, unblockAng, 165, dt, false);
                return true;
            }
        }

        bot.isScoped = true;
        bot.scopeLevel = (awpEvoCfg?.scopeZoomPref >= 2 && distToTarget >= 460) ? 2 : 1;
        brakeBot(bot, dt);

        if (alignedDiff < 0.11 && !bot.isMoving && hasMuzzleClear) {
            performAttack(bot, fireTargetX, fireTargetY, false);
        }
        return true;
    }

    if (bot.lastHeardSound && (world.gameTime - bot.lastHeardSound.time < 1.5)) {
        const sDist = Math.hypot(bot.lastHeardSound.x - bot.x, bot.lastHeardSound.y - bot.y);
        const sAng = Math.atan2(bot.lastHeardSound.y - bot.y, bot.lastHeardSound.x - bot.x);
        if (sDist <= 520 && Math.abs(normalizeAngle(sAng - bot.angle)) > (85 * Math.PI / 180)) {
            bot.isScoped = false;
            bot.awpHoldTimer = 0;
            bot.targetEnemy = null;
            bot.combatCommitmentTimer = 0;
            return false;
        }
    }

    bot.awpHoldTimer += dt;
    const canHoldCorner = hasAWPScopeLineClearance(bot, aimAngle);
    const evoCornerHold = awpEvoCfg ? awpEvoCfg.cornerHoldSec : 1.25;
    const maxCornerHold = (bot.team === "T" && !c4State.isPlanted) ? Math.min(0.95, evoCornerHold * 0.72) : evoCornerHold;
    const holdZoom = getDesiredAWPScopeLevel(bot, aimAngle);

    if (canHoldCorner && bot.awpHoldTimer <= Math.min(0.65, maxCornerHold)) {
        bot.isScoped = true;
        bot.scopeLevel = holdZoom;
        brakeBot(bot, dt);
        return true;
    }
    if (activeTarget && tryExecuteTacticalUtility(bot, dt, activeTarget)) {
        bot.isScoped = false;
        bot.awpHoldTimer = 0;
        return true;
    }
    if (canHoldCorner && bot.awpHoldTimer <= maxCornerHold) {
        bot.isScoped = true;
        bot.scopeLevel = holdZoom;
        brakeBot(bot, dt);
        return true;
    }

    bot.isScoped = false;
    bot.awpHoldTimer = 0;
    bot.targetEnemy = null;
    bot.combatCommitmentTimer = 0;
    return false;
}

function hasNearbyCornerToHug(bot) {
    const checkDist = (bot.radius || TORSO_RADIUS) + 30;
    for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        if (checkWallCollision(bot.x + Math.cos(a) * checkDist, bot.y + Math.sin(a) * checkDist, 8)) {
            return true;
        }
    }
    return false;
}

function resolveFancyOpenFootwork(bot, aimAngle, distToTarget, activeTarget, isRunAndGunWep, isFinishable, teammatesBehindInChoke, dt) {
    const now = world.gameTime;
    const pressAdvantage = isRunAndGunWep || isFinishable || bot.archetype === "ENTRY" || (activeTarget && activeTarget.health <= 48);
    const wantKite = ((bot.health || 100) < 62 || distToTarget < 215) && !teammatesBehindInChoke;

    // Pick a fresh evasive footwork pattern every 0.55–0.95s
    if (!bot._fancyFootwork || now >= bot._fancyFootwork.until) {
        const roll = rnd();
        let pattern = "CIRCLE_ARC";
        if (wantKite && roll < 0.44) {
            pattern = "SERPENTINE_KITE";
        } else if (pressAdvantage && distToTarget > 145 && roll < 0.42) {
            pattern = "ZIGZAG_PRESS";
        } else if (roll < 0.30) {
            pattern = "STUTTER_FAKE";
        } else if (roll < 0.56) {
            pattern = "CIRCLE_ARC";
        } else if (roll < 0.78) {
            pattern = "SLIDE_CROUCH_SWAP";
        } else {
            pattern = wantKite ? "SERPENTINE_KITE" : "ZIGZAG_PRESS";
        }

        bot._fancyFootwork = {
            pattern,
            timer: 0,
            dir: bot.counterStrafeDir || 1,
            arcBias: (rnd() < 0.5 ? -1 : 1) * (0.18 + rnd() * 0.22),
            until: now + (0.55 + rnd() * 0.40)
        };
    }

    const fw = bot._fancyFootwork;
    fw.timer += dt;
    const dir = fw.dir || 1;
    let moveAngle = normalizeAngle(aimAngle + dir * (Math.PI / 2));
    let speed = 190;
    let wantsCrouchDip = false;

    if (fw.pattern === "STUTTER_FAKE") {
        // Crisp jab -> fast opposite swing (hard to track, no 1-frame jitter)
        if (fw.timer < 0.16) {
            moveAngle = normalizeAngle(aimAngle + dir * (Math.PI * 0.48));
            speed = 190;
        } else {
            moveAngle = normalizeAngle(aimAngle - dir * (Math.PI * 0.46));
            speed = 190;
        }
    } else if (fw.pattern === "CIRCLE_ARC") {
        // Fast curved orbit around the enemy
        const radialSwing = Math.sin(fw.timer * 4.6) * 0.30 + fw.arcBias;
        moveAngle = normalizeAngle(aimAngle + dir * (Math.PI / 2 + radialSwing));
        speed = 190;
    } else if (fw.pattern === "ZIGZAG_PRESS") {
        // Fast alternating forward-diagonal cuts (0.24s per leg)
        const zigSign = (Math.floor(fw.timer / 0.24) % 2 === 0) ? dir : -dir;
        moveAngle = normalizeAngle(aimAngle + zigSign * (Math.PI * 0.31));
        speed = 190;
    } else if (fw.pattern === "SERPENTINE_KITE") {
        // Crisp S-curve back-diagonal weave while kiting
        const sCurve = Math.sin(fw.timer * 5.6) * 0.72;
        moveAngle = normalizeAngle(aimAngle + Math.PI + sCurve * dir);
        speed = 190;
    } else if (fw.pattern === "SLIDE_CROUCH_SWAP") {
        // Crisp burst -> quick 0.12s crouch-dip -> opposite swing
        if (fw.timer < 0.18) {
            moveAngle = normalizeAngle(aimAngle + dir * (Math.PI * 0.48));
            speed = 190;
        } else if (fw.timer < 0.30) {
            wantsCrouchDip = true;
            speed = 0;
        } else {
            moveAngle = normalizeAngle(aimAngle - dir * (Math.PI * 0.46));
            speed = 190;
        }
    }

    return { moveAngle, speed, wantsCrouchDip };
}

export function executeBotGunplay(bot, activeTarget, aimPoint, distToTarget, dt, isBombImminent) {
    if (bot.isDefusing || bot.startedFakeSequence || (c4State.designatedDefuser === bot && c4State.isBeingDefused)) {
        bot.isDefusing = false;
        bot.startedFakeSequence = false;
        bot.fakeDefuseStartTime = 0;
        bot.fakeDefuseBaitUntil = 0;
        c4State.isBeingDefused = false;
        c4State.defuseProgress = 0;
        if (c4State.designatedDefuser === bot) {
            c4State.designatedDefuser = null;
        }
    }
    if (bot.executePhase === "PLANT_LOCK" || c4State.planter === bot) {
        if (bot.executePhase === "PLANT_LOCK") bot.executePhase = "BREACH";
        if (c4State.planter === bot) {
            c4State.plantProgress = 0;
            c4State.planter = null;
        }
    }

    // Active gunfight: disengage stealth walk so combat strafing & burst-resets run at full speed
    bot.isSilentWalking = false;

    // Compensate for right-hand barrel offset so the straight barrel ray passes dead-center through aimPoint
    const rawAimAngle = Math.atan2(aimPoint.y - bot.y, aimPoint.x - bot.x);
    let aimAngle = rawAimAngle;
    if (bot.getEquippedKey() !== "DUALIES" && distToTarget >= 24) {
        const mPos = getWeaponMuzzleWorldPos(bot, null, true);
        const bCos = Math.cos(bot.angle || 0);
        const bSin = Math.sin(bot.angle || 0);
        const localMuzzleY = -(mPos.x - bot.x) * bSin + (mPos.y - bot.y) * bCos;
        if (Math.abs(localMuzzleY) > 0.1) {
            const ratio = Math.max(-0.45, Math.min(0.45, localMuzzleY / distToTarget));
            aimAngle = normalizeAngle(rawAimAngle - Math.asin(ratio));
        }
    }
    const primaryKey = bot.primaryKey;
    const primaryTotalAmmo = primaryKey ? ((bot.clips?.[primaryKey] || 0) + (bot.reserves?.[primaryKey] || 0)) : 0;

    const primaryClipNow = primaryKey ? (bot.clips?.[primaryKey] || 0) : 0;
    const secClipNow = bot.secondaryKey ? (bot.clips?.[bot.secondaryKey] || 0) : 0;
    if (bot.activeSlot === 3 ||
        (bot.activeSlot === 2 && primaryKey && !bot.isReloading && primaryClipNow > 0) ||
        (bot.activeSlot === 2 && primaryKey && !bot.isReloading && primaryTotalAmmo > 0 && secClipNow <= 0)) {
        bot.selectSlot(primaryTotalAmmo > 0 ? 1 : (bot.secondaryKey ? 2 : 3));
        bot.knifeLockTimer = 0;
    }
    if (bot.getEquippedKey() === "AWP") {
        if (executeAWPTactics(bot, dt, activeTarget, aimAngle, distToTarget, aimPoint)) return;
    }
    if (handleCombatEmptyClip(bot, activeTarget, distToTarget, aimAngle, dt)) {
        return;
    }

    const gunDiff = getDifficultyConfig();
    const gunTurnMult = gunDiff.aimTurnMult || 1.0;
    const isReducedDiffGun = (gunDiff.reactionMult || 1.0) > 1.05;
    bot.reactionTimer += dt;
    const preAlignedDiff = Math.abs(normalizeAngle(aimAngle - bot.angle));
    const isPreAimed = preAlignedDiff < 0.28;
    const isFastReactionArchetype = bot.archetype === "AWPER" || bot.archetype === "ENTRY";
    const preAimScale = isReducedDiffGun
        ? ((gunDiff.reactionMult || 1.0) >= 1.8 ? 1.0 : 0.88)
        : (isFastReactionArchetype ? 0.55 : 0.70);
    const rawGunDelay = Math.max(bot.humanReactionDelay || 0.1775, gunDiff.reactionMin || 0);
    const baseReaction = isPreAimed ? rawGunDelay * preAimScale : rawGunDelay;
    const effectiveDelay = baseReaction + getSensoryDistraction(bot) * 0.08;

    if (bot.isReloading) {
        bot.multiCoverState = null;
        bot.isSegmentedRespray = false;
        if (primaryKey !== "AWP" && distToTarget < 260 && bot.secondaryKey && (bot.clips[bot.secondaryKey] > 0) && bot.activeSlot !== 2) {
            bot.selectSlot(2);
        } else {
            if (bot.oppositeSitePushActive) {
                const oppSite = c4State.plantSite === "A" ? MAP.siteB : MAP.siteA;
                bot.reloadCoverSpot = { x: oppSite.safeSpot.x, y: oppSite.safeSpot.y };
            } else if (!bot.reloadCoverSpot) {
                bot.reloadCoverSpot = findTacticalCover(bot, activeTarget.x, activeTarget.y);
            }
            if (bot.reactionTimer >= effectiveDelay) {
                bot.angle = rotateTowardsDamped(bot.angle, aimAngle, 9.5, dt);
            }

            const distReloadCover = Math.hypot(bot.reloadCoverSpot.x - bot.x, bot.reloadCoverSpot.y - bot.y);
            if (distReloadCover > 24) {
                steerBotToDestination(bot, bot.reloadCoverSpot.x, bot.reloadCoverSpot.y, 195, dt, { stopRadius: 10, autoAim: false });
            } else {
                // Smooth cover-tethered micro-juke that never steps back into enemy sightlines
                bot.reloadJukePhase = (bot.reloadJukePhase ?? ((bot.id || 1) * 1.5)) + dt * 3.8;
                const perpAng = aimAngle + (Math.PI / 2);
                const latOff = Math.sin(bot.reloadJukePhase) * 15;
                const jx = Math.max(60, Math.min(MAP.width - 60, bot.reloadCoverSpot.x + Math.cos(perpAng) * latOff));
                const jy = Math.max(60, Math.min(MAP.height - 60, bot.reloadCoverSpot.y + Math.sin(perpAng) * latOff));
                const anchorHidden = !getMapLineOfSight(bot.reloadCoverSpot.x, bot.reloadCoverSpot.y, activeTarget.x, activeTarget.y);
                const safeJuke = !checkWallCollision(jx, jy, bot.radius + 3) &&
                    hasBodyClearance(bot.reloadCoverSpot.x, bot.reloadCoverSpot.y, jx, jy, bot.radius + 1.5) &&
                    (!anchorHidden || !getMapLineOfSight(jx, jy, activeTarget.x, activeTarget.y));

                const targetPt = safeJuke ? { x: jx, y: jy } : bot.reloadCoverSpot;
                if (Math.hypot(targetPt.x - bot.x, targetPt.y - bot.y) > 3.5) {
                    steerBotToDestination(bot, targetPt.x, targetPt.y, 135, dt, { stopRadius: 3, arriveRadius: 12, autoAim: false });
                } else {
                    brakeBot(bot, dt);
                }
            }
            return;
        }
    }

    if (bot.reactionTimer < effectiveDelay) {
        // Expert+ starts turning at 25% of reaction delay; Hard waits until 65%; Easy waits the full reaction window
        if ((gunDiff.reactionMult || 1.0) < 1.8) {
            brakeBot(bot, dt);
        }
        const earlyTurnGate = (gunDiff.reactionMult || 1.0) >= 1.8 ? 1.0 : (isReducedDiffGun ? 0.65 : 0.25);
        if (bot.antiFlashTimer <= 0 && bot.reactionTimer >= effectiveDelay * earlyTurnGate) {
            bot.angle = rotateTowardsDamped(bot.angle, aimAngle, 15.0 * gunTurnMult, dt, 13.0 * gunTurnMult);
        }
        return;
    }

    // Two-stage human flick (scales overshoot & settle time on Easy/Hard; unchanged on Expert+)
    if (!bot.flickState || bot.flickState.targetId !== activeTarget.id) {
        const initialTurnArc = Math.abs(normalizeAngle(aimAngle - bot.angle));
        const flickThreshold = (gunDiff.reactionMult || 1.0) >= 1.8 ? 0.45 : (isReducedDiffGun ? 0.80 : 1.15);
        const needsTwoStageFlick = initialTurnArc > flickThreshold;
        const flickErrScale = gunDiff.aimDriftMult || 1.0;
        const flickTimeScale = gunDiff.reactionMult || 1.0;
        bot.flickState = {
            targetId: activeTarget.id,
            stage: needsTwoStageFlick ? 1 : 0,
            offsetAngle: needsTwoStageFlick ? ((rnd() < 0.5 ? 1 : -1) * (0.08 + rnd() * 0.06) * flickErrScale) : 0,
            settleTimer: needsTwoStageFlick ? ((0.045 + rnd() * 0.025) * flickTimeScale) : 0
        };
        bot.combatCadenceState = "STOP_AND_BURST";
        bot.combatCadenceTimer = 0;
        bot.nextStopWindow = getDifficultyConfig().allowPrefire
            ? (0.14 + rnd() * 0.05)
            : (0.24 + rnd() * 0.10);
    }

    if (bot.antiFlashTimer <= 0) {
        if (bot.flickState.stage === 1) {
            const coarseAimAngle = normalizeAngle(aimAngle + bot.flickState.offsetAngle);
            bot.angle = rotateTowardsDamped(bot.angle, coarseAimAngle, 18.0 * gunTurnMult, dt, 15.5 * gunTurnMult);
            if (Math.abs(normalizeAngle(coarseAimAngle - bot.angle)) < 0.11) {
                bot.flickState.stage = 2;
            }
        } else if (bot.flickState.stage === 2) {
            bot.flickState.settleTimer -= dt;
            bot.angle = rotateTowardsDamped(bot.angle, aimAngle, 15.5 * gunTurnMult, dt, 14.0 * gunTurnMult);
            if (bot.flickState.settleTimer <= 0 || Math.abs(normalizeAngle(aimAngle - bot.angle)) < 0.11) {
                bot.flickState.stage = 0;
            }
        } else {
            bot.angle = rotateTowardsDamped(bot.angle, aimAngle, 16.5 * gunTurnMult, dt, 14.5 * gunTurnMult);
        }
    }

    const isFlickSettling = bot.flickState.stage > 0 && distToTarget > 280;
    const alignedDiff = Math.abs(normalizeAngle(aimAngle - bot.angle));
    const angleToBot = Math.atan2(bot.y - activeTarget.y, bot.x - activeTarget.x);
    const enemyFacingDiff = Math.abs(normalizeAngle(angleToBot - activeTarget.angle));
    const isEnemyUnaware = enemyFacingDiff > (85 * Math.PI / 180);

    if (!isBombImminent && isEnemyUnaware && distToTarget > 180 && (bot.shotsFired || 0) === 0 && alignedDiff > 0.07) {
        bot.isSilentWalking = true;
        brakeBot(bot, dt);
        return;
    }

    // While still drawing a weapon, strafe or tuck into cached cover without 60Hz direction flipping
    if ((bot.equipTimer || 0) > 0) {
        bot.isCrouching = false;
        const strafeDir = bot.counterStrafeDir || 1;
        let drawStrafeAng = aimAngle + strafeDir * (Math.PI / 2);
        const oppStrafeAng = aimAngle - strafeDir * (Math.PI / 2);
        const curClear = hasBodyClearance(bot.x, bot.y, bot.x + Math.cos(drawStrafeAng) * 34, bot.y + Math.sin(drawStrafeAng) * 34, bot.radius + 5);
        const oppClear = hasBodyClearance(bot.x, bot.y, bot.x + Math.cos(oppStrafeAng) * 34, bot.y + Math.sin(oppStrafeAng) * 34, bot.radius + 5);

        if (!curClear && oppClear) {
            if (world.gameTime >= (bot.strafeDirLockUntil || 0)) {
                bot.counterStrafeDir = -strafeDir;
                bot.strafeDirLockUntil = world.gameTime + 0.35;
            }
            drawStrafeAng = oppStrafeAng;
        }

        if (curClear || oppClear) {
            moveBotWithSliding(bot, drawStrafeAng, 185, dt, false);
        } else {
            if (!bot._drawCoverCache || world.gameTime >= bot._drawCoverCache.until) {
                bot._drawCoverCache = { pos: findTacticalCover(bot, activeTarget.x, activeTarget.y), until: world.gameTime + 0.45 };
            }
            steerBotToDestination(bot, bot._drawCoverCache.pos.x, bot._drawCoverCache.pos.y, 190, dt, { stopRadius: 12, autoAim: false });
        }
        return;
    }

    const wep = bot.getWeapon();
    const isRunAndGunWep = wep.category === "smg" || (wep.category === "pistol" && !wep.name.includes("DEAGLE"));
    const enemyHasAWP = activeTarget && (activeTarget.getEquippedKey?.() === "AWP" || activeTarget.getWeapon?.().category === "sniper");
    const enemyBoltOnCooldown = enemyHasAWP && (activeTarget.awpBoltTimer || 0) > 0.25;
    const enemyMidSwitch = activeTarget && (activeTarget.equipTimer || 0) > 0.18;
    const isTFastFlood = bot.team === "T" && isTFastExecuteActive(bot.assignedSite || "A");
    const isPassiveHolder = (bot.team === "CT" && !c4State.isPlanted) || (bot.team === "T" && c4State.isPlanted);
    const isFinishable = isPassiveHolder
        ? (distToTarget < 145)
        : (distToTarget < (isTFastFlood ? 290 : 215) || (activeTarget && activeTarget.health <= 32) || enemyMidSwitch);

    const inTightCorridor = (bot.x >= 1250 && bot.x <= 2075 && bot.y >= 1350 && bot.y <= 1950) ||
        (bot.x >= 1800 && bot.x <= 2075 && bot.y >= 380 && bot.y <= 700) ||
        (bot.x >= 2250 && bot.x <= 2560 && bot.y >= 40 && bot.y <= 750);

    bot.combatCadenceTimer = (bot.combatCadenceTimer || 0) + dt;
    if (!bot.nextStrafeWindow) bot.nextStrafeWindow = 0.28 + rnd() * 0.16;
    if (!bot.nextStopWindow) {
        bot.nextStopWindow = getDifficultyConfig().allowPrefire
            ? (0.14 + rnd() * 0.05)
            : (0.24 + rnd() * 0.14);
    }

    if (enemyHasAWP && !enemyBoltOnCooldown && !inTightCorridor && distToTarget >= 320 &&
        hasNearbyCornerToHug(bot) &&
        (bot.awpBaitCooldown || 0) <= 0 && !bot.isBaitingAWP) {
        const baitCover = findTacticalCover(bot, activeTarget.x, activeTarget.y);
        const dBaitCover = Math.hypot(baitCover.x - bot.x, baitCover.y - bot.y);
        if (dBaitCover >= 12 && dBaitCover <= 95 &&
            !checkWallCollision(baitCover.x, baitCover.y, bot.radius + 1.5) &&
            !getMapLineOfSight(baitCover.x, baitCover.y, activeTarget.x, activeTarget.y)) {
            bot.isBaitingAWP = true;
            bot.awpBaitTimer = 0;
            bot.awpBaitOrigin = { x: bot.x, y: bot.y };
            bot.awpBaitCover = baitCover;
        } else {
            bot.awpBaitCooldown = 1.6;
        }
    }

    if (bot.isBaitingAWP) {
        bot.awpBaitTimer = (bot.awpBaitTimer || 0) + dt;
        bot.isCrouching = false;

        // If the AWPer fired (bolt cycling), snap out immediately and punish during the bolt window
        if (enemyBoltOnCooldown || !bot.awpBaitCover) {
            bot.isBaitingAWP = false;
            bot.awpBaitCooldown = 3.2;
            bot.combatCadenceState = "STOP_AND_BURST";
            bot.combatCadenceTimer = 0;
        } else if (bot.awpBaitTimer <= 0.22) {
            // Snap cleanly behind nearby cover to force a whiff instead of walking sideways in the open
            const dCov = Math.hypot(bot.awpBaitCover.x - bot.x, bot.awpBaitCover.y - bot.y);
            if (dCov > 10) {
                steerBotToDestination(bot, bot.awpBaitCover.x, bot.awpBaitCover.y, 200, dt, { stopRadius: 8, autoAim: false });
            } else {
                brakeBot(bot, dt);
            }
            return;
        } else if (bot.awpBaitTimer <= 0.36 && bot.awpBaitOrigin) {
            steerBotToDestination(bot, bot.awpBaitOrigin.x, bot.awpBaitOrigin.y, 195, dt, { stopRadius: 10, autoAim: false });
            return;
        } else {
            bot.isBaitingAWP = false;
            bot.awpBaitCooldown = 3.2;
            bot.combatCadenceState = "STOP_AND_BURST";
            bot.combatCadenceTimer = 0;
        }
    }
    if (bot.awpBaitCooldown > 0) bot.awpBaitCooldown -= dt;

    // Imminent C4 / Opposite-Site Push: never brake or crouch in the blast zone; path cleanly while shooting
    if (isBombImminent) {
        bot.multiCoverState = null;
        bot.isCrouching = false;
        bot.isSilentWalking = false;

        const moveDest = bot.oppositeSitePushActive
            ? (c4State.plantSite === "A" ? MAP.siteB.safeSpot : MAP.siteA.safeSpot)
            : (c4State.plantSite === "A" ? { x: 1450, y: 1080 } : { x: 1810, y: 1140 });

            steerBotToDestination(bot, moveDest.x, moveDest.y, 200, dt, { stopRadius: 18, autoAim: false });
            if ((bot.equipTimer || 0) <= 0 && alignedDiff < 0.18 && hasBotMuzzleShotClearance(bot, aimPoint.x, aimPoint.y)) {
                performAttack(bot, aimPoint.x, aimPoint.y, false);
            }
            return;
        }

    // Long-Range Duel Refusal (non-AWP): never stand still shooting at far-away enemies — screen/duck into cover & construct a closer attack
    const isChippedPrePlantCT = bot.team === "CT" && !c4State.isPlanted && (bot.health || 100) < 75;
    const maxEffectiveDuelRange = isChippedPrePlantCT ? FIXED_VISION_RANGE : 620;

    const refuseLongStaticDuel = !isBombImminent &&
        !enemyMidSwitch &&
        (activeTarget.health || 100) > 30 &&
        distToTarget > maxEffectiveDuelRange &&
        !(c4State.isPlanted && c4State.timer <= (bot.hasDefuseKit ? 8.5 : 13.5)) &&
        !(!c4State.isPlanted && bot.team === "T" && matchState.roundTimer <= 20.0);

    if (refuseLongStaticDuel) {
        bot.isCrouching = false;
        bot.isSilentWalking = false;
        bot.longRangeAvoidThreat = { x: activeTarget.x, y: activeTarget.y, until: world.gameTime + 7.5 };

        // 1. Drop a vision-blocking Smoke/Flash if available to cut the long sightline safely
        if (!bot.pendingUtilityThrow && !bot.postThrowHoldState && (bot.hasSmoke || (bot.hasFlash && distToTarget <= 740))) {
            if (tryCounterAWPUtility(bot, activeTarget, true) || tryUtilityForPurpose(bot, activeTarget, "BLOCK_VISION")) {
                return;
            }
        }

        // 2. Break LOS immediately into cached cover (never stand still in the open)
        if (!bot._longRangeBreakCover || world.gameTime >= bot._longRangeBreakCover.until ||
            Math.hypot(bot._longRangeBreakCover.tx - activeTarget.x, bot._longRangeBreakCover.ty - activeTarget.y) > 140) {
            const cov = findTacticalCover(bot, activeTarget.x, activeTarget.y);
            bot._longRangeBreakCover = { pos: cov, tx: activeTarget.x, ty: activeTarget.y, until: world.gameTime + 0.85 };
        }
        const coverPt = bot._longRangeBreakCover.pos;
        const dCov = Math.hypot(coverPt.x - bot.x, coverPt.y - bot.y);
        const coverBreaksLOS = dCov <= 280 &&
            !checkWallCollision(coverPt.x, coverPt.y, bot.radius + 2) &&
            !getMapLineOfSight(coverPt.x, coverPt.y, activeTarget.x, activeTarget.y);

        // 3. Latch a follow-up closer-attack plan (attackers/retakers flank closer; defenders tighten to a close/mid cover angle)
        if (!bot._longRangeClosePlan || world.gameTime >= bot._longRangeClosePlan.until) {
            const isDefending = (bot.team === "CT" && !c4State.isPlanted) || (bot.team === "T" && c4State.isPlanted);
            const flankDest = isDefending
                ? coverPt
                : findMultiAngleSupportPosition(bot, activeTarget.x, activeTarget.y, bot, (bot.id % 2 === 0 ? 1 : -1));
            bot._longRangeClosePlan = {
                mode: isDefending ? "COVER_TIGHTEN" : "CLOSE_APPROACH",
                target: activeTarget,
                tx: activeTarget.x,
                ty: activeTarget.y,
                dest: flankDest || coverPt,
                desiredRange: Math.max(220, maxEffectiveDuelRange - 90),
                createdAt: world.gameTime,
                until: world.gameTime + 2.8
            };
        }

        if (coverBreaksLOS && dCov > 16) {
            steerBotToDestination(bot, coverPt.x, coverPt.y, 205, dt, { stopRadius: 10, autoAim: false });
        } else {
            // Open ground with no immediate cover: sprint diagonally to close/evade without ever braking
            const side = bot.counterStrafeDir || 1;
            const diagAng = normalizeAngle(aimAngle + side * (Math.PI * 0.40));
            const oppDiag = normalizeAngle(aimAngle - side * (Math.PI * 0.40));
            const moveDir = !checkWallCollision(bot.x + Math.cos(diagAng) * 32, bot.y + Math.sin(diagAng) * 32, bot.radius + 3)
                ? diagAng
                : oppDiag;
            moveBotWithSliding(bot, moveDir, 195, dt, false);
        }
        return;
    }

    const multiCtx = evaluateMultiEnemyCombatContext(bot, activeTarget);
    const isDeagle = bot.getEquippedKey() === "DEAGLE";
    const isAutoSprayGun = AUTO_SPRAY_WEAPONS.has(bot.getEquippedKey());

    // Low-Clip Discipline (<= 4 bullets left): quick-switch to pistol up close, or tuck into cover at range
    const curClip = bot.getCurrentClip();
    if (!isDeagle && primaryKey && primaryKey !== "AWP" && bot.activeSlot === 1 && curClip > 0 && curClip <= 4) {
        const secondaryAmmo = bot.secondaryKey
            ? ((bot.clips?.[bot.secondaryKey] || 0) + (bot.reserves?.[bot.secondaryKey] || 0))
            : 0;
        if (distToTarget <= 185 && secondaryAmmo > 0) {
            bot.multiCoverState = null;
            bot.isSegmentedRespray = false;
            bot.selectSlot(2);
            return;
        } else if (distToTarget > 185 && !bot.multiCoverState) {
            if (!bot.lowClipCoverSpot || Math.hypot(bot.lowClipCoverSpot.x - bot.x, bot.lowClipCoverSpot.y - bot.y) > 320) {
                bot.lowClipCoverSpot = findTacticalCover(bot, activeTarget.x, activeTarget.y);
            }
            if (Math.hypot(bot.lowClipCoverSpot.x - bot.x, bot.lowClipCoverSpot.y - bot.y) > 18) {
                bot.isCrouching = false;
                steerBotToDestination(bot, bot.lowClipCoverSpot.x, bot.lowClipCoverSpot.y, 195, dt, { stopRadius: 14, autoAim: false });
                if ((bot.equipTimer || 0) <= 0 && !isFlickSettling && alignedDiff < 0.16 && hasBotMuzzleShotClearance(bot, aimPoint.x, aimPoint.y)) {
                    performAttack(bot, aimPoint.x, aimPoint.y, false);
                }
                return;
            }
        }
    } else {
        bot.lowClipCoverSpot = null;
    }

    const isRunningOutOfTime = world.gameMode !== "PRACTICE" && (
        (c4State.isPlanted && c4State.timer <= (bot.hasDefuseKit ? 8.5 : 13.5)) ||
        (c4State.isPlanted && bot.team === "T" && c4State.isBeingDefused) ||
        (!c4State.isPlanted && bot.team === "T" && matchState.roundTimer <= 20.0)
    );
    const isUnarmedC4Carrier = bot.executePhase === "PLANT_LOCK";
    const isKiteCapableWeapon = wep.category !== "sniper" && wep.category !== "knife" && wep.category !== "grenade" && wep.category !== "c4";

    // Avoid backpedaling in a narrow choke if teammates are stacked directly behind the entry fragger
    const teammatesBehindInChoke = inTightCorridor && (bot.team === "CT" ? world.livingCT : world.livingT).some(m => {
        if (!m || m === bot || m.isDead) return false;
        const dMate = Math.hypot(m.x - bot.x, m.y - bot.y);
        if (dMate > 140) return false;
        const angToMate = Math.atan2(m.y - bot.y, m.x - bot.x);
        return Math.abs(normalizeAngle(angToMate - normalizeAngle(aimAngle + Math.PI))) < 0.85;
    });

    // Clear expired, target-switched, or time-urgent cover-retreat / re-peek cycle
    if (bot.multiCoverState) {
        if (!bot.multiCoverState.active ||
            world.gameTime >= bot.multiCoverState.expiresAt ||
            !bot.multiCoverState.target ||
            bot.multiCoverState.target.isDead ||
            bot.multiCoverState.target !== activeTarget ||
            isRunningOutOfTime ||
            isUnarmedC4Carrier ||
            !isKiteCapableWeapon) {
            bot.multiCoverState = null;
        }
    }

    // Trigger 3-Phase "拉扯" (Shoot -> Peel to 1.8 px Wall Cover -> Reset Recoil -> Off-Angle Re-Peek)
    // Disabled during tight-corridor pushes and full-team Terrorist site floods so attackers commit onto site cleanly
    const evoMicro = getBotMicroGenes(bot, distToTarget);
    const evoRole = getBotRoleGenes(bot);
    const evoAction = evaluateEmergentAction(bot, distToTarget);
    const isTFloodEntry = bot.team === "T" && !c4State.isPlanted && bot.archetype === "ENTRY" &&
        world.tActiveTeamCall?.callStyle === "FLASH_FLOOD";
    const roleKiteAdj = evoRole
        ? (bot.archetype === "ENTRY" ? -(evoRole.commitBias ?? 0.6) * 0.45 : (bot.archetype === "ANCHOR" ? (evoRole.stallBias ?? 0.65) * 0.25 : 0))
        : 0;
    const effKiteBias = Math.max(0.08, Math.min(0.96, (evoMicro ? evoMicro.coverKiteBias : 0.65) + roleKiteAdj));
    const evoKitePass = !isTFloodEntry && (!evoMicro || evoAction === 'KITE_COVER' || multiCtx.isMultiEnemy || (getBotRoundRoll(bot, 'kite') <= effKiteBias));
    const canTacticalKite = getDifficultyConfig().allowCoverKite &&
        isKiteCapableWeapon &&
        !isRunningOutOfTime &&
        !isUnarmedC4Carrier &&
        !teammatesBehindInChoke &&
        !inTightCorridor &&
        !isTFastFlood &&
        distToTarget >= 135 &&
        evoKitePass;

    const readyToPeelCover = multiCtx.isMultiEnemy || (bot.health || 100) < 65 || (bot.shotsFired || 0) >= 3;
    if (!bot.multiCoverState &&
        canTacticalKite &&
        readyToPeelCover &&
        world.gameTime >= (bot.multiRepeekCooldownUntil || 0)) {
        const threatCenterX = multiCtx.isMultiEnemy ? multiCtx.groupCenterX : activeTarget.x;
        const threatCenterY = multiCtx.isMultiEnemy ? multiCtx.groupCenterY : activeTarget.y;
        const coverCand = findTacticalCover(bot, threatCenterX, threatCenterY);
        const distToCover = Math.hypot(coverCand.x - bot.x, coverCand.y - bot.y);
        const hasValidOffAngleCover = distToCover >= 16 &&
            distToCover <= 300 &&
            !checkWallCollision(coverCand.x, coverCand.y, bot.radius + 1.5) &&
            !getMapLineOfSight(coverCand.x, coverCand.y, threatCenterX, threatCenterY);

        if (hasValidOffAngleCover) {
            const enemyToCoverAng = Math.atan2(coverCand.y - threatCenterY, coverCand.x - threatCenterX);
            const botSideSign = normalizeAngle(Math.atan2(bot.y - coverCand.y, bot.x - coverCand.x) - enemyToCoverAng) >= 0 ? 1 : -1;

            // Compute an off-angle re-peek spot past the corner lip that regains LOS
            const resolveOffAngleRepeek = () => {
                const tryPeekOffset = (sideSign, stepOutDist) => {
                    const sideAng = enemyToCoverAng + sideSign * (Math.PI / 2);
                    const px = Math.max(60, Math.min(MAP.width - 60, coverCand.x + Math.cos(sideAng) * stepOutDist));
                    const py = Math.max(60, Math.min(MAP.height - 60, coverCand.y + Math.sin(sideAng) * stepOutDist));
                    if (checkWallCollision(px, py, bot.radius + 3)) return null;
                    if (!hasBodyClearance(coverCand.x, coverCand.y, px, py, bot.radius + 1.5)) return null;
                    if (!getMapLineOfSight(px, py, threatCenterX, threatCenterY)) return null;
                    return { x: px, y: py };
                };

                return tryPeekOffset(-botSideSign, 46) ||
                    tryPeekOffset(-botSideSign, 68) ||
                    tryPeekOffset(botSideSign, 52) ||
                    tryPeekOffset(botSideSign, 76);
            };

            const repeekSpot = resolveOffAngleRepeek();
            if (repeekSpot) {
                bot.multiCoverState = {
                    active: true,
                    phase: "RETREAT_SPRAY",
                    target: activeTarget,
                    isMulti: multiCtx.isMultiEnemy,
                    coverPos: coverCand,
                    repeekPos: repeekSpot,
                    groupX: threatCenterX,
                    groupY: threatCenterY,
                    phaseTimer: 0,
                    jukeDir: bot.counterStrafeDir || 1,
                    jukeTimer: 0,
                    expiresAt: world.gameTime + 2.4
                };
            }
        }
    }

    // Execute active 3-Phase "拉扯": Peel & Shoot -> Tuck 1.8 px Behind Wall -> Off-Angle Re-Peek
    if (bot.multiCoverState && bot.multiCoverState.active) {
        const mc = bot.multiCoverState;
        mc.phaseTimer += dt;
        bot.isCrouching = false;
        bot.isSilentWalking = false;

        if (mc.phase === "RETREAT_SPRAY") {
            const distToCoverNow = Math.hypot(mc.coverPos.x - bot.x, mc.coverPos.y - bot.y);
            const directCoverClear = hasBodyClearance(bot.x, bot.y, mc.coverPos.x, mc.coverPos.y, bot.radius + 2);
            if (!directCoverClear && distToCoverNow > 36) {
                // Smoothly navigate around corner geometry instead of scraping into walls
                steerBotToDestination(bot, mc.coverPos.x, mc.coverPos.y, 195, dt, { stopRadius: 10, autoAim: false });
            } else {
                const toCoverAng = Math.atan2(mc.coverPos.y - bot.y, mc.coverPos.x - bot.x);
                const waveOffset = Math.sin(mc.phaseTimer * 7.2) * 0.26 * (mc.jukeDir || 1);
                const fancyRetreatAng = normalizeAngle(toCoverAng + waveOffset);
                const stepClear = !checkWallCollision(
                    bot.x + Math.cos(fancyRetreatAng) * 26,
                    bot.y + Math.sin(fancyRetreatAng) * 26,
                    bot.radius + 3
                );
                moveBotWithSliding(bot, stepClear ? fancyRetreatAng : toCoverAng, 195, dt, false);
            }

            const burstLimit = isAutoSprayGun ? (mc.isMulti ? 8 : 5) : (isDeagle ? 2 : 3);
            const deagleReady = !isDeagle || (world.gameTime - (bot.lastShotTime || -99)) >= 0.85;
            if ((bot.equipTimer || 0) <= 0 && !isFlickSettling && deagleReady && (bot.shotsFired || 0) < burstLimit && alignedDiff < 0.18 &&
                hasBotMuzzleShotClearance(bot, aimPoint.x, aimPoint.y)) {
                performAttack(bot, aimPoint.x, aimPoint.y, false);
            }

            const reachedCover = Math.hypot(mc.coverPos.x - bot.x, mc.coverPos.y - bot.y) <= 14;
            if (reachedCover || mc.phaseTimer >= 1.35) {
                mc.phase = "TUCK_RESET";
                mc.phaseTimer = 0;
                mc.settledTimer = 0;
            }
            return;
        }

        if (mc.phase === "TUCK_RESET") {
            // Tuck cleanly behind cover to reset recoil without micro-vibrating against the wall
            const distToCover = Math.hypot(mc.coverPos.x - bot.x, mc.coverPos.y - bot.y);
            if (distToCover > 12) {
                steerBotToDestination(bot, mc.coverPos.x, mc.coverPos.y, 195, dt, { stopRadius: 8, autoAim: false });
            } else {
                brakeBot(bot, dt);
            }

            if (distToCover <= 16) {
                mc.settledTimer = (mc.settledTimer || 0) + dt;
            }

            const seamApex = getCornerPeekPrefireTarget(bot, activeTarget.x, activeTarget.y, activeTarget.vx || 0, activeTarget.vy || 0);
            const preAimAng = seamApex
                ? Math.atan2(seamApex.y - bot.y, seamApex.x - bot.x)
                : Math.atan2(activeTarget.y - bot.y, activeTarget.x - bot.x);
            if (bot.antiFlashTimer <= 0) {
                bot.angle = rotateTowardsDamped(bot.angle, preAimAng, 12.0, dt);
            }

            bot.tapCount = 0;
            bot.shotsFired = 0;

            // Already tucked behind wall cover: if mag is empty or critically low, reload safely here instead of re-peeking dry
            const tuckKey = bot.getEquippedKey();
            const tuckClip = bot.getCurrentClip();
            const tuckRes = bot.reserves ? (bot.reserves[tuckKey] || 0) : 0;
            const tuckReloadAt = Math.max(3, Math.floor((wep.clip || 30) * 0.25));
            if (distToCover <= 18 && !bot.isReloading && tuckRes > 0 && tuckClip <= tuckReloadAt) {
                bot.multiCoverState = null;
                bot.reloadCoverSpot = { x: mc.coverPos.x, y: mc.coverPos.y };
                beginTrackedReload(bot, true);
                return;
            }

            const tuckDuration = getDifficultyConfig().allowPrefire
                ? (mc.isMulti ? 0.20 : 0.16)
                : (mc.isMulti ? 0.34 : 0.26);
            if ((mc.settledTimer || 0) >= tuckDuration || mc.phaseTimer >= 0.78) {
                mc.phase = "OFF_ANGLE_REPEEK";
                mc.phaseTimer = 0;
                mc.exposedTimer = 0;
            }
            return;
        }

        if (mc.phase === "OFF_ANGLE_REPEEK") {
            // Swing out on the off-angle with freshly reset recoil for a crisp burst (single move per tick)
            const distToRepeek = Math.hypot(mc.repeekPos.x - bot.x, mc.repeekPos.y - bot.y);
            const hasRepeekLOS = getMapLineOfSight(bot.x, bot.y, activeTarget.x, activeTarget.y);
            const hasRepeekMuzzle = hasRepeekLOS && hasBotMuzzleShotClearance(bot, aimPoint.x, aimPoint.y);

            if (hasRepeekLOS && !hasRepeekMuzzle && alignedDiff < 0.35) {
                const unblockAng = getMuzzleUnblockStrafeAngle(bot, aimPoint.x, aimPoint.y);
                if (unblockAng !== null) {
                    moveBotWithSliding(bot, unblockAng, 180, dt, false);
                } else {
                    brakeBot(bot, dt);
                }
            } else if (distToRepeek > 12) {
                steerBotToDestination(bot, mc.repeekPos.x, mc.repeekPos.y, 195, dt, { stopRadius: 8, autoAim: false });
            } else {
                brakeBot(bot, dt);
            }
            if (hasRepeekMuzzle) {
                mc.exposedTimer = (mc.exposedTimer || 0) + dt;
            }

            const deagleReady = !isDeagle || (world.gameTime - (bot.lastShotTime || -99)) >= 0.85;
            if (hasRepeekMuzzle && (bot.equipTimer || 0) <= 0 && deagleReady && alignedDiff < 0.16) {
                performAttack(bot, aimPoint.x, aimPoint.y, false);
            }

            const repeekShotCap = isAutoSprayGun ? 4 : 2;
            if ((mc.exposedTimer || 0) >= 0.42 || mc.phaseTimer >= 0.78 || (bot.shotsFired || 0) >= repeekShotCap) {
                bot.multiCoverState = null;
                bot.multiRepeekCooldownUntil = world.gameTime + (c4State.isPlanted ? 1.5 : 1.9);
                bot.combatCadenceState = "STRAFE";
                bot.combatCadenceTimer = 0;
            }
            return;
        }
    }

    // Segmented Re-Spray (190-430px auto-weapons: 5-7 bullet burst -> 0.22s micro-pause -> 50% partial recoil decay)
    // vs. long-range 2-tap burst discipline (> 430px)
    const useSegmentedResprayMode = isAutoSprayGun &&
        (multiCtx.isMultiEnemy || (distToTarget >= 190 && distToTarget <= 430 && !isFinishable));
    const roleBurstDelta = (evoRole && Number.isFinite(evoRole.burstDelta)) ? evoRole.burstDelta : 0;
    const baseBurstCap = evoAction === 'SHORT_BURST'
        ? 3
        : Math.max(2, Math.min(9, (evoMicro ? evoMicro.burstCap : 6) + roleBurstDelta));
    const burstShotCap = multiCtx.isMultiEnemy
        ? (bot.archetype === "ENTRY" ? 9 : 7)
        : (useSegmentedResprayMode
            ? Math.max(2, Math.min(8, Math.round(baseBurstCap - (bot.isSegmentedRespray ? 1 : 0))))
            : (distToTarget > 430 ? (evoMicro ? Math.min(3, Math.max(1, distToTarget > 580 ? baseBurstCap : Math.round(baseBurstCap * 0.5))) : 2) : 99));

    if (!isDeagle && (!isRunAndGunWep || useSegmentedResprayMode) && (bot.tapCount || 0) >= burstShotCap) {
        bot.combatCadenceState = "BURST_RESET";
        bot.combatCadenceTimer = 0;

        if (useSegmentedResprayMode && !bot.isSegmentedRespray) {
            bot.isSegmentedRespray = true;
            bot.nextStrafeWindow = 0.20 + rnd() * 0.06;
            bot.tapCount = 0;
            bot.shotsFired = Math.max(2, Math.floor((bot.shotsFired || 5) * 0.45));
        } else {
            bot.isSegmentedRespray = false;
            bot.nextStrafeWindow = 0.30 + rnd() * 0.16;
            bot.tapCount = 0;
            bot.shotsFired = 0;
        }
    }

    const useFancyOpenFootwork = !inTightCorridor && !hasNearbyCornerToHug(bot);

    if (bot.combatCadenceState === "BURST_RESET") {
        bot.isCrouching = false;
        bot.isSilentWalking = false;
        const curDir = bot.counterStrafeDir || 1;
        const resetBias = (bot.health < 55 || distToTarget < 240) ? 0.24 : -0.14;
        let strafeAngle = normalizeAngle(aimAngle + (curDir * (Math.PI * 0.5 + resetBias)));
        const oppAngle = normalizeAngle(aimAngle - (curDir * (Math.PI * 0.5 + resetBias)));
        const curBlocked = checkWallCollision(bot.x + Math.cos(strafeAngle) * 30, bot.y + Math.sin(strafeAngle) * 30, bot.radius);
        const oppBlocked = checkWallCollision(bot.x + Math.cos(oppAngle) * 30, bot.y + Math.sin(oppAngle) * 30, bot.radius);
        if (curBlocked && !oppBlocked) {
            if (world.gameTime >= (bot.strafeDirLockUntil || 0)) {
                bot.counterStrafeDir = -curDir;
                bot.strafeDirLockUntil = world.gameTime + 0.34;
            }
            strafeAngle = oppAngle;
        }
        if (!curBlocked || !oppBlocked) {
            moveBotWithSliding(bot, strafeAngle, 190, dt, false);
        } else {
            brakeBot(bot, dt);
        }

        if (bot.combatCadenceTimer >= bot.nextStrafeWindow) {
            bot.combatCadenceState = "STOP_AND_BURST";
            bot.combatCadenceTimer = 0;
            bot.nextStopWindow = bot.isSegmentedRespray ? (0.22 + rnd() * 0.08) : (0.15 + rnd() * 0.08);
            // 65% reverse direction, 35% double-strafe fake to break player tracking
            if (world.gameTime >= (bot.strafeDirLockUntil || 0) && rnd() < 0.65) {
                bot.counterStrafeDir = -(bot.counterStrafeDir || 1);
                bot.strafeDirLockUntil = world.gameTime + 0.28;
            }
        }
        return;
    }

    const shouldADADBait = !isFinishable && !isRunAndGunWep && !inTightCorridor && !enemyBoltOnCooldown &&
        distToTarget >= 165 && distToTarget <= 620;

    // Single-move utility cover tuck: never stack a 2nd moveBotWithSliding on top of STRAFE or STOP_AND_BURST
    const threwUtilityNow = tryExecuteTacticalUtility(bot, dt, activeTarget);
    const activeUtilRetreat = !threwUtilityNow &&
        bot.utilityCoverRetreat &&
        world.gameTime < bot.utilityCoverRetreat.expiresAt &&
        Math.hypot(bot.utilityCoverRetreat.x - bot.x, bot.utilityCoverRetreat.y - bot.y) > 18;

        const hasMuzzleClear = hasBotMuzzleShotClearance(bot, aimPoint.x, aimPoint.y);

        if (activeUtilRetreat) {
            bot.isCrouching = false;
            steerBotToDestination(bot, bot.utilityCoverRetreat.x, bot.utilityCoverRetreat.y, 185, dt, { stopRadius: 12, autoAim: false });
            const deagleReadyToTap = !isDeagle || distToTarget <= 195 || (world.gameTime - (bot.lastShotTime || -99)) >= 0.92;
            if ((bot.equipTimer || 0) <= 0 && !isFlickSettling && deagleReadyToTap && alignedDiff < 0.16 && hasMuzzleClear) {
                performAttack(bot, aimPoint.x, aimPoint.y, false);
            }
            return;
        } else if (bot.utilityCoverRetreat && Math.hypot(bot.utilityCoverRetreat.x - bot.x, bot.utilityCoverRetreat.y - bot.y) <= 18) {
            bot.utilityCoverRetreat = null;
        }

        if (!hasMuzzleClear && alignedDiff < 0.35 && getMapLineOfSight(bot.x, bot.y, activeTarget.x, activeTarget.y)) {
            const latchedUnblock = bot._muzzleUnblockLatch && world.gameTime < bot._muzzleUnblockLatch.until;
            const unblockAng = latchedUnblock
                ? bot._muzzleUnblockLatch.dir
                : getMuzzleUnblockStrafeAngle(bot, aimPoint.x, aimPoint.y);
            if (unblockAng !== null) {
                if (!latchedUnblock) {
                    bot._muzzleUnblockLatch = { dir: unblockAng, until: world.gameTime + 0.16 };
                }
                // Align strafe direction & settle into STOP_AND_BURST once clear so STRAFE doesn't step straight back behind the wall
                const sideDelta = normalizeAngle(unblockAng - aimAngle);
                if (Math.abs(sideDelta) > 0.25 && Math.abs(sideDelta) < 2.8) {
                    bot.counterStrafeDir = sideDelta >= 0 ? 1 : -1;
                    bot.strafeDirLockUntil = world.gameTime + 0.35;
                }
                bot.combatCadenceState = "STOP_AND_BURST";
                bot.combatCadenceTimer = 0;
                bot._muzzlePostUnblockUntil = world.gameTime + 0.45;
                bot.isCrouching = false;
                bot.isSilentWalking = false;
                moveBotWithSliding(bot, unblockAng, 180, dt, false);
                return;
            }
        } else if (hasMuzzleClear) {
            bot._muzzleUnblockLatch = null;
        }
    
        if (bot.combatCadenceState === "STRAFE") {
        bot.isCrouching = false;
        bot.isSilentWalking = false;

        // Roll a versatile combat footwork bias per strafe cycle (wide lateral, forward-diagonal press, or diagonal kite)
        if (!bot._combatMoveStyle || world.gameTime >= (bot._combatMoveStyleUntil || 0)) {
            const pressAdvantage = isRunAndGunWep || isFinishable || bot.archetype === "ENTRY" || (activeTarget && activeTarget.health <= 45);
            const wantKite = (bot.health < 55 || distToTarget < 210) && !teammatesBehindInChoke;
            const r = rnd();
            let depthBias = 0; // 0 = pure lateral, negative = forward-diagonal press, positive = back-diagonal kite
            if (wantKite && r < 0.58) depthBias = 0.34;
            else if (pressAdvantage && distToTarget > 135 && r < 0.55) depthBias = -0.34;
            else if (r < 0.25) depthBias = -0.22;
            else if (r < 0.50 && !teammatesBehindInChoke) depthBias = 0.24;
            bot._combatMoveStyle = { depthBias };
            bot._combatMoveStyleUntil = world.gameTime + (0.45 + rnd() * 0.45);
        }

        if (world.gameTime >= (bot.strafeDirLockUntil || 0)) {
            const nearbyDuelMate = world.allCharacters.find(other =>
                other && !other.isDead && other !== bot && other.team === bot.team &&
                (other.targetEnemy === activeTarget || Math.hypot(other.x - bot.x, other.y - bot.y) < 220)
            );
            if (nearbyDuelMate) {
                const toMateAngle = Math.atan2(nearbyDuelMate.y - bot.y, nearbyDuelMate.x - bot.x);
                const preferredDir = normalizeAngle(toMateAngle - aimAngle) > 0 ? -1 : 1;
                const testAng = aimAngle + (preferredDir * (Math.PI / 2));
                if (preferredDir !== bot.counterStrafeDir &&
                    !checkWallCollision(bot.x + Math.cos(testAng) * 30, bot.y + Math.sin(testAng) * 30, bot.radius)) {
                    bot.counterStrafeDir = preferredDir;
                    bot.strafeDirLockUntil = world.gameTime + 0.32;
                }
            }
        }

        const curDir = bot.counterStrafeDir || 1;
        let fancyMove = null;
        if (useFancyOpenFootwork) {
            fancyMove = resolveFancyOpenFootwork(
                bot, aimAngle, distToTarget, activeTarget,
                isRunAndGunWep, isFinishable, teammatesBehindInChoke, dt
            );
        }

        if (fancyMove && fancyMove.wantsCrouchDip) {
            bot.isCrouching = true;
            brakeBot(bot, dt);
            if (!threwUtilityNow && (bot.equipTimer || 0) <= 0 && !isFlickSettling && alignedDiff < 0.16 && hasMuzzleClear) {
                performAttack(bot, aimPoint.x, aimPoint.y, false);
            }
        } else {
            const depthBias = inTightCorridor ? 0 : (bot._combatMoveStyle?.depthBias || 0);
            let strafeAngle = fancyMove
                ? fancyMove.moveAngle
                : normalizeAngle(aimAngle + (curDir * (Math.PI / 2 + depthBias)));
            const oppStrafeAngle = fancyMove
                ? normalizeAngle(aimAngle - normalizeAngle(fancyMove.moveAngle - aimAngle))
                : normalizeAngle(aimAngle - (curDir * (Math.PI / 2 + depthBias)));
            const probeDist = inTightCorridor ? 22 : 30;
            const curSideBlocked = checkWallCollision(bot.x + Math.cos(strafeAngle) * probeDist, bot.y + Math.sin(strafeAngle) * probeDist, bot.radius);
            const oppSideBlocked = checkWallCollision(bot.x + Math.cos(oppStrafeAngle) * probeDist, bot.y + Math.sin(oppStrafeAngle) * probeDist, bot.radius);

            if (curSideBlocked && !oppSideBlocked) {
                if (world.gameTime >= (bot.strafeDirLockUntil || 0)) {
                    bot.counterStrafeDir = -curDir;
                    if (bot._fancyFootwork) bot._fancyFootwork.dir = -curDir;
                    bot.strafeDirLockUntil = world.gameTime + 0.32;
                }
                strafeAngle = oppStrafeAngle;
            }

            const sideBlocked = curSideBlocked && oppSideBlocked;

            if (sideBlocked) {
                // Even in tight hallways where both sides are walls, take a short depth step instead of standing frozen
                const depthStepAng = (!teammatesBehindInChoke && distToTarget < 240)
                    ? normalizeAngle(aimAngle + Math.PI)
                    : aimAngle;
                if (!checkWallCollision(bot.x + Math.cos(depthStepAng) * 24, bot.y + Math.sin(depthStepAng) * 24, bot.radius)) {
                    moveBotWithSliding(bot, depthStepAng, 165, dt, false);
                } else {
                    brakeBot(bot, dt);
                    bot.combatCadenceState = "STOP_AND_BURST";
                    bot.combatCadenceTimer = 0;
                }
            } else {
                const moveSpd = fancyMove ? fancyMove.speed : (shouldADADBait ? 190 : 184);
                moveBotWithSliding(bot, strafeAngle, moveSpd, dt, false);
            }

            if (!threwUtilityNow) {
                const allowMovingMultiSpray = multiCtx.isMultiEnemy && isAutoSprayGun && (bot.shotsFired || 0) < 8;
                if ((bot.equipTimer || 0) <= 0 && (distToTarget < 210 || isRunAndGunWep || allowMovingMultiSpray) && alignedDiff < 0.16 && hasMuzzleClear) {
                    performAttack(bot, aimPoint.x, aimPoint.y, false);
                }
            }
        }

        if (bot.combatCadenceTimer >= bot.nextStrafeWindow) {
            bot.combatCadenceState = "STOP_AND_BURST";
            bot.combatCadenceTimer = 0;
            const rawStop = evoMicro
                ? Math.max(0.16, evoMicro.stopWindow * 1.05 + (rnd() - 0.5) * 0.05)
                : (shouldADADBait ? (0.19 + rnd() * 0.08) : (0.22 + rnd() * 0.10));
            // Expert+ uses crisp 0.13-0.19s counter-strafe stops on visible enemies so they aim cleanly without planting their feet
            const styledStop = useFancyOpenFootwork ? Math.min(0.20, rawStop * 0.78) : rawStop;
            bot.nextStopWindow = getDifficultyConfig().allowPrefire
                ? Math.max(0.09, Math.min(0.14, styledStop * 0.65))
                : Math.min(0.20, styledStop * 0.85);
            const dirLockCooldown = isTFastFlood ? 0.50 : 0.28;
            // 65% snap-reverse, 35% double-strafe fake to stay unpredictable
            if (world.gameTime >= (bot.strafeDirLockUntil || 0) && rnd() < 0.65) {
                bot.counterStrafeDir = -bot.counterStrafeDir;
                bot.strafeDirLockUntil = world.gameTime + dirLockCooldown;
            }
        }
    } else {
        // Hysteresis on close-range backpedal (<165 start, >195 stop) so bots never stutter at 175px
        if (teammatesBehindInChoke || distToTarget > 195) {
            bot._closeBackpedalActive = false;
        } else if (distToTarget < 165) {
            bot._closeBackpedalActive = true;
        }
        if (bot._closeBackpedalActive) {
            const backOffAng = normalizeAngle(aimAngle + Math.PI + (bot.counterStrafeDir || 1) * 0.35);
            if (!checkWallCollision(bot.x + Math.cos(backOffAng) * 26, bot.y + Math.sin(backOffAng) * 26, bot.radius)) {
                moveBotWithSliding(bot, backOffAng, 175, dt, false);
            } else {
                brakeBot(bot, dt);
            }
        } else {
            brakeBot(bot, dt);
        }

        // Brief 0.16s mid-duel crouch-tap to dodge enemy head-level sprays in open ground without staying stationary
        if ((bot.duelCrouchTapTimer || 0) > 0) {
            bot.duelCrouchTapTimer = Math.max(0, bot.duelCrouchTapTimer - dt);
            bot.isCrouching = !bot.isMoving;
        } else {
            bot.isCrouching = false;
            const crouchProb = evoAction === 'CROUCH_SPRAY' ? 0.55 : (evoMicro ? evoMicro.crouchTapChance : 0.25);
            if (!bot.isMoving && !inTightCorridor && distToTarget >= 175 && distToTarget <= 460 &&
                (bot.shotsFired || 0) >= 2 && world.gameTime >= (bot.duelCrouchCooldown || 0) && rnd() < crouchProb) {
                bot.duelCrouchTapTimer = 0.16;
                bot.duelCrouchCooldown = world.gameTime + 0.72;
                bot.isCrouching = true;
            }
        }

        if (!threwUtilityNow) {
            const deagleReadyToTap = !isDeagle || distToTarget <= 195 || (world.gameTime - (bot.lastShotTime || -99)) >= 0.92;
            const fireAlignTol = isDeagle ? 0.11 : 0.14;
            if ((bot.equipTimer || 0) <= 0 && !isFlickSettling && deagleReadyToTap && alignedDiff < fireAlignTol && hasMuzzleClear) {
                performAttack(bot, aimPoint.x, aimPoint.y, false);
            }
        }

        if (bot.combatCadenceTimer >= bot.nextStopWindow && world.gameTime >= (bot._muzzlePostUnblockUntil || 0)) {
            bot.combatCadenceState = "STRAFE";
            bot.combatCadenceTimer = 0;
            const wideRoll = rnd() < 0.22 ? 0.08 : 0;
            bot.nextStrafeWindow = evoMicro
                ? Math.max(0.17, evoMicro.strafeWindow * 0.88 + wideRoll + (rnd() - 0.5) * 0.06)
                : (shouldADADBait ? (0.17 + wideRoll + rnd() * 0.11) : (0.19 + wideRoll + rnd() * 0.11));
        }
    }
}