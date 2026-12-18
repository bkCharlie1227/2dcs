/* ==========================================================================
   BOT MICRO COMBAT — RELOAD DISCIPLINE, AIMING, AWP & DUEL GUNPLAY
   ========================================================================== */
import {
    world,
    matchState,
    c4State,
    getDifficultyConfig,
    apocalypseState,
    FIXED_VISION_RANGE,
    TORSO_RADIUS,
    HEAD_RADIUS,
    HEAD_OFFSET,
    rnd,
    normalizeAngle,
    rotateTowardsDamped,
    getWeaponMuzzleWorldPos
} from '../state.js';
import { MAP } from '../js-map-physics/dedust2map.js';
import {
    checkWallCollision,
    getMapLineOfSight,
    getLineOfSight,
    getRayObstacleEndpoint,
    hasBodyClearance,
    isInsideSmoke
} from '../js-map-physics/map-physics.js';
import {
    brakeBot,
    moveBotWithSliding,
    steerBotToDestination
} from '../js-map-physics/map-finding.js';
import { WEAPONS, SPRAY_PATTERNS } from '../combat-match/weapon-behavior.js';
import { performAttack, startReload } from '../combat-match/combat.js';
import {
    getSensoryDistraction,
    getCornerPeekPrefireTarget
} from './bot-sensor.js';
import {
    getBotMicroGenes,
    evaluateEmergentAction,
    getEffectiveReloadConfig,
    getBotRoleGenes,
    getBotRoundRoll,
    getBotAWPScopeConfig,
    onEvoBotAction
} from './bot-evolution.js';
import {
    tryExecuteTacticalUtility,
    tryCounterAWPUtility,
    tryUtilityForPurpose
} from './bot-utility.js';
import {
    findTacticalCover,
    findMultiAngleSupportPosition
} from './bot-micro-movement.js';
import { isTFastExecuteActive } from './bot-macro.js';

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
        const initVelGain = isSniper ? 0.72 : 0.45;
        bot.perceivedAim = {
            targetId: target.id,
            x: isSprayTransfer && bot.perceivedAim ? (bot.perceivedAim.x * 0.45 + target.x * 0.55) : target.x,
            y: isSprayTransfer && bot.perceivedAim ? (bot.perceivedAim.y * 0.45 + target.y * 0.55) : target.y,
            vx: (target.vx || 0) * initVelGain,
            vy: (target.vy || 0) * initVelGain,
            lastTime: world.gameTime
        };
    } else {
        const posTau = (isSniper ? 0.020 : 0.045) * lagMult;
        const velTau = (isSniper ? 0.050 : 0.095) * lagMult;
        const posAlpha = 1 - Math.exp(-stepDt / posTau);
        const velAlpha = 1 - Math.exp(-stepDt / velTau);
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
        // Keep aim point steady on center-mass; committed flick variance is handled in executeAWPTactics()
        const sniperExtraSpread = Math.max(0, (driftMult - 1.0) * 14.0);
        const baseSway = bot.isMoving ? 9.5 : 0.9;
        const sniperJitter = (baseSway + flinchJitter * 0.40) * driftMult + sniperExtraSpread * 0.55;
        bot.aimOffsetAngle = (bot.aimOffsetAngle || 0) + (rnd() - 0.5) * 0.25;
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
function stepAWPBallisticTurn(currentAngle, targetAngle, maxSpeed, dt) {
    const diff = normalizeAngle(targetAngle - currentAngle);
    const maxStep = Math.max(0.001, maxSpeed * dt);
    if (Math.abs(diff) <= maxStep) return normalizeAngle(targetAngle);
    return normalizeAngle(currentAngle + Math.sign(diff) * maxStep);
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
        bot._awpFlick = null;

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
        bot._awpFlick = null;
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

    const awpEvoCfg = getBotAWPScopeConfig(bot);
    const unscopeDist = awpEvoCfg ? awpEvoCfg.unscopeCloseDist : 240;
    const pistolDist = awpEvoCfg ? awpEvoCfg.pistolSwitchDist : 0;
    const driftMult = awpDiff.aimDriftMult || 1.0;

    // Initialize or refresh the committed Pro AWP Flick state for this target
    if (activeTarget && hasLOS) {
        const currentArc = Math.abs(normalizeAngle(aimAngle - bot.angle));
        const lateralSpeed = Math.abs(
            -(activeTarget.vx || 0) * Math.sin(aimAngle) +
            (activeTarget.vy || 0) * Math.cos(aimAngle)
        );
        const latRatio = Math.min(1.0, lateralSpeed / 210);
        const flinchPunch = (bot.lastHitBy && !bot.lastHitBy.isDead && (world.gameTime - (bot.lastHitTime || -99) < 0.16))
            ? 0.011 * driftMult
            : 0;

        if (!bot._awpFlick || bot._awpFlick.targetId !== activeTarget.id) {
            const tier = currentArc <= 0.30 ? "MICRO" : (currentArc <= 1.15 ? "FLICK" : "FLANK");
            const flickSign = normalizeAngle(aimAngle - bot.angle) >= 0 ? 1 : -1;

            // Compute one committed flick error per shot (tight on held micro-flicks, realistic risk on wide flicks)
            let maxErr = 0.004 * driftMult + flinchPunch;
            let overshoot = 0;
            let settleTimer = 0;
            let phase = "LOCK";
            let bailCover = null;

            if (tier === "FLICK") {
                const flickRatio = Math.max(0, Math.min(1, (currentArc - 0.30) / 0.85));
                maxErr = (0.006 + flickRatio * 0.018 + latRatio * 0.010) * driftMult + flinchPunch;
                if (currentArc > 0.52) {
                    phase = "WHIP";
                    const ovSign = rnd() < 0.60 ? flickSign : -flickSign;
                    overshoot = ovSign * (0.025 + flickRatio * 0.045) * driftMult;
                    settleTimer = (0.032 + flickRatio * 0.024) * (awpDiff.reactionMult || 1.0);
                }
            } else if (tier === "FLANK") {
                maxErr = (0.011 + latRatio * 0.012) * driftMult + flinchPunch;
                // Pro instinct when hard-flanked (>66 deg): bail to close cover if available instead of dying mid-spin
                if (distToTarget > 130) {
                    const cov = findTacticalCover(bot, activeTarget.x, activeTarget.y);
                    const dCov = Math.hypot(cov.x - bot.x, cov.y - bot.y);
                    if (dCov >= 12 && dCov <= 145 &&
                        !checkWallCollision(cov.x, cov.y, bot.radius + 1.5) &&
                        !getMapLineOfSight(cov.x, cov.y, activeTarget.x, activeTarget.y)) {
                        bailCover = cov;
                    }
                }
            }

            // Triangular distribution keeps most flicks tight around center while allowing natural pro variance
            const triRand = (rnd() + rnd() - 1.0);
            bot._awpFlick = {
                targetId: activeTarget.id,
                tier,
                phase,
                overshoot,
                settleTimer,
                committedErr: triRand * maxErr,
                trackTimer: 0,
                bailCover,
                bailTimer: 0
            };
        }

        const flick = bot._awpFlick;

        // Hard-flank survival bail: unscope, snap angle toward flanker, and tuck into nearby cover first
        if (flick.bailCover) {
            flick.bailTimer += dt;
            bot.isScoped = false;
            bot.isCrouching = false;
            bot.angle = stepAWPBallisticTurn(bot.angle, aimAngle, 20.0 * awpTurnMult, dt);
            const dBail = Math.hypot(flick.bailCover.x - bot.x, flick.bailCover.y - bot.y);
            if (dBail <= 14 || flick.bailTimer >= 0.58) {
                flick.bailCover = null;
            } else {
                steerBotToDestination(bot, flick.bailCover.x, flick.bailCover.y, 200, dt, { stopRadius: 10, autoAim: false });
                return true;
            }
        }

        // Stay evasive and un-scoped while still drawing the AWP
        if ((bot.equipTimer || 0) > 0) {
            bot.isScoped = false;
            bot.angle = stepAWPBallisticTurn(bot.angle, aimAngle, 18.0 * awpTurnMult, dt);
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

        // Close-range decision: smart pistol swap when rushed/flanked, point-blank noscope <= 115px, quick-scope 115..unscopeDist
        const secClip = bot.secondaryKey ? (bot.clips?.[bot.secondaryKey] || 0) : 0;
        if (distToTarget <= unscopeDist && pistolDist > 0 && distToTarget <= pistolDist && secClip > 0 &&
            (bot.getCurrentClip() <= 0 || currentArc >= 0.45 || activeTarget.health <= 55)) {
            bot.isScoped = false;
            bot._awpFlick = null;
            bot.selectSlot(2);
            return false;
        }

        // Advance two-phase ballistic flick onto desiredShotAngle
        const desiredShotAngle = normalizeAngle(aimAngle + flick.committedErr);
        if (flick.phase === "WHIP") {
            const whipTarget = normalizeAngle(aimAngle + flick.overshoot);
            bot.angle = stepAWPBallisticTurn(bot.angle, whipTarget, 22.0 * awpTurnMult, dt);
            if (Math.abs(normalizeAngle(whipTarget - bot.angle)) <= 0.02) {
                flick.phase = "SETTLE";
            }
        } else if (flick.phase === "SETTLE") {
            flick.settleTimer -= dt;
            bot.angle = stepAWPBallisticTurn(bot.angle, desiredShotAngle, 15.0 * awpTurnMult, dt);
            if (flick.settleTimer <= 0 && Math.abs(normalizeAngle(desiredShotAngle - bot.angle)) <= 0.015) {
                flick.phase = "LOCK";
            }
        } else {
            const snapRate = (flick.tier === "MICRO" ? 26.0 : (flick.tier === "FLANK" ? 23.0 : 20.0)) * awpTurnMult;
            bot.angle = stepAWPBallisticTurn(bot.angle, desiredShotAngle, snapRate, dt);
        }

        const shotDiff = Math.abs(normalizeAngle(desiredShotAngle - bot.angle));
        const hasMuzzleClear = hasBotMuzzleShotClearance(bot, fireTargetX, fireTargetY);

        // Point-blank (<= 115px): centered noscope instead of wide 0.18 rad spray-and-pray
        if (distToTarget <= 115) {
            bot.isScoped = false;
            const noscopeGate = Math.max(0.045, Math.min(0.095, Math.atan2(TORSO_RADIUS * 0.78, Math.max(35, distToTarget))));
            if (!hasMuzzleClear) {
                const unblockAng = getMuzzleUnblockStrafeAngle(bot, fireTargetX, fireTargetY);
                if (unblockAng !== null) {
                    moveBotWithSliding(bot, unblockAng, 180, dt, false);
                } else {
                    brakeBot(bot, dt);
                }
            } else if (shotDiff <= noscopeGate) {
                brakeBot(bot, dt);
                performAttack(bot, fireTargetX, fireTargetY, false);
                bot._awpFlick = null;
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

        bot.awpHoldTimer = 0;

        if (!hasMuzzleClear) {
            const unblockAng = getMuzzleUnblockStrafeAngle(bot, fireTargetX, fireTargetY);
            if (unblockAng !== null) {
                bot.isScoped = false;
                moveBotWithSliding(bot, unblockAng, 165, dt, false);
                return true;
            }
        }

        // Unscope while whipping a huge turn (> 0.48 rad), then quick-scope as the crosshair closes in
        if (shotDiff > 0.48) {
            bot.isScoped = false;
        } else {
            bot.isScoped = true;
            bot.scopeLevel = (awpEvoCfg?.scopeZoomPref >= 2 && distToTarget >= 460) ? 2 : 1;
        }
        brakeBot(bot, dt);

        // Track fast lateral crossers briefly (~110ms) for a clean lead lock instead of panic-firing behind them
        const isFastLateralCross = lateralSpeed > 155 && distToTarget > 260 && flick.tier !== "MICRO";
        if (isFastLateralCross && flick.trackTimer < 0.11) {
            flick.trackTimer += dt;
            return true;
        }

        // Hitbox-true fire gate: barrel must arrive on desiredShotAngle + full stop for zero movement inaccuracy
        const fireGate = Math.max(0.012, Math.min(0.045, Math.atan2(TORSO_RADIUS * 0.55, Math.max(40, distToTarget))));
        if (flick.phase === "LOCK" && bot.isScoped && !bot.isMoving && shotDiff <= fireGate && hasMuzzleClear) {
            performAttack(bot, fireTargetX, fireTargetY, false);
            bot._awpFlick = null;
        }
        return true;
    }

    bot._awpFlick = null;
    bot.angle = rotateTowardsDamped(bot.angle, aimAngle, 14.0 * awpTurnMult, dt, 10.5 * awpTurnMult);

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

    // Compensate for right-hand barrel offset so the straight barrel ray passes dead-center through aimPoint
    const rawAimAngle = Math.atan2(aimPoint.y - bot.y, aimPoint.x - bot.x);
    const aimDist = Math.hypot(aimPoint.x - bot.x, aimPoint.y - bot.y);
    const resolveBarrelAimAngle = () => {
        if (bot.getEquippedKey() === "DUALIES" || aimDist < 24) return rawAimAngle;
        const mPos = getWeaponMuzzleWorldPos(bot, null, true);
        const bCos = Math.cos(bot.angle || 0);
        const bSin = Math.sin(bot.angle || 0);
        const localMuzzleY = -(mPos.x - bot.x) * bSin + (mPos.y - bot.y) * bCos;
        if (Math.abs(localMuzzleY) <= 0.1) return rawAimAngle;
        const ratio = Math.max(-0.45, Math.min(0.45, localMuzzleY / aimDist));
        return normalizeAngle(rawAimAngle - Math.asin(ratio));
    };

    let aimAngle = resolveBarrelAimAngle();
    if (bot.getEquippedKey() === "AWP") {
        if (executeAWPTactics(bot, dt, activeTarget, aimAngle, distToTarget, aimPoint)) return;
        // Recompute if AWP switched to secondary pistol (e.g. close rush or out of ammo)
        aimAngle = resolveBarrelAimAngle();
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
