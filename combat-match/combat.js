/* ==========================================================================
   COMBAT ACTIONS, ACOUSTIC ALERTS, BULLET BALLISTICS & GRENADE PHYSICS
   ========================================================================== */
   import {
    world,
    matchState,
    c4State,
    mouse,
    FIXED_VISION_RANGE,
    FIXED_VISION_HALF_FOV,
    getAWPScopeConfig,
    apocalypseState,
    APOCALYPSE_ABILITY_META,
    rnd,
    audio,
    createMuzzleFlash,
    createAWPMuzzleDust,
    createSparkParticles,
    showAnnouncerBanner,
    invokeBallisticImpact,
    getWeaponMuzzleWorldPos,
    STREAK_THEMES,
    getActiveStreakThemeKey,
    getDifficultyConfig,
    triggerStreakKillShowcase
} from '../state.js';

import { MAP } from '../js-map-physics/dedust2map.js';
import {
    checkWallCollision,
    lineIntersectsCircle,
    lineIntersectsRect,
    getMapLineOfSight,
    getLineOfSight,
    getRayObstacleEndpoint,
    getCollisionNormal,
    createSmokeCloud,
    createFirePatch,
    isPointInFire,
    isInsideSmoke,
    getFuzzedAcousticPos
} from '../js-map-physics/map-physics.js';
import { WEAPONS, SPRAY_PATTERNS, getMovementInaccuracy } from './weapon-behavior.js';
import {
    onEvoCombatHit,
    onEvoBotAction,
    isGoldApexBot,
    recordApocalypseAbilityEvent
} from '../bot/bot-evolution.js';
import {
    maybeAutoArmBotPrimeUtility,
    consumePrimeUtilityOnThrow
} from '../apocalypse-abilities.js';

/* ==========================================================================
   ACOUSTIC & THREAT BROADCASTS
   ========================================================================== */
export function registerAWPShot(awper) {
    if (world.gameMode === "PRACTICE") return;
    if (!awper || awper.isDead) return;
    world.activeAWPThreat = {
        shooter: awper,
        x: awper.x,
        y: awper.y,
        team: awper.team,
        time: world.gameTime
    };

    const opposingTeam = awper.team === "CT" ? "T" : "CT";
    const existingSignal = world.awpSwarmSignals.find(s => s.awper === awper && world.gameTime - s.time < 3.0);
    if (!existingSignal) {
        world.awpSwarmSignals.push({
            awper,
            x: awper.x,
            y: awper.y,
            team: opposingTeam,
            time: world.gameTime
        });
    }
}

function hasHigherPriorityCloseFootstep(bot, newDist, newShooter = null) {
    const prev = bot?.lastHeardSound;
    if (!prev) return false;
    if (prev.type !== "footstep" && prev.type !== "ripple") return false;
    if (prev.shooter && prev.shooter.isDead) return false;
    if (newShooter && prev.shooter === newShooter) return false;

    const age = world.gameTime - (prev.time ?? -99);
    if (age < 0 || age >= 1.45) return false;

    const prevDist = Math.hypot(prev.x - bot.x, prev.y - bot.y);
    if (prevDist <= 320 && newDist > Math.min(240, prevDist + 35)) {
        return true;
    }
    return (prevDist + 180) < newDist;
}

export function registerVulnerabilityNoise(character, type, radius = 620) {
    if (!character) return;

    world.soundRipples.push({
        x: character.x,
        y: character.y,
        fuzzX: 0,
        fuzzY: 0,
        radius: 8,
        maxRadius: radius,
        alpha: 0.8,
        type,
        owner: character
    });

    for (let i = 0; i < world.bots.length; i++) {
        const b = world.bots[i];
        if (!b || b.isDead || b.team === character.team) continue;
        const dist = Math.hypot(character.x - b.x, character.y - b.y);
        if (dist <= radius) {
            if (!hasHigherPriorityCloseFootstep(b, dist, character)) {
                const fuzzed = isInsideSmoke(character.x, character.y, 12)
                    ? getFuzzedAcousticPos(character.x, character.y, 65)
                    : { x: character.x, y: character.y, inSmoke: false };
                b.lastHeardSound = {
                    x: fuzzed.x,
                    y: fuzzed.y,
                    shooter: fuzzed.inSmoke ? null : character,
                    time: world.gameTime,
                    type
                };
            }
            b.vulnerableTarget = {
                target: character,
                time: world.gameTime,
                type
            };
        }
    }
}

export function registerGunfireNoise(shooter, radius) {
    if (!shooter) return;

    world.recentAcousticEvents.push({
        x: shooter.x,
        y: shooter.y,
        team: shooter.team,
        shooter,
        intensity: shooter.getWeapon().category === "sniper" ? 0.90 : 0.60,
        time: world.gameTime
    });

    const enemies = shooter.team === "CT" ? world.livingT : world.livingCT;
    for (let i = 0; i < enemies.length; i++) {
        const ent = enemies[i];
        if (!ent || !ent.isBot || ent.isDead) continue;

        const dist = Math.hypot(shooter.x - ent.x, shooter.y - ent.y);
        if (dist <= radius) {
            if (hasHigherPriorityCloseFootstep(ent, dist, shooter)) continue;

            const prev = ent.lastHeardSound;
            const prevAlive = prev && (!prev.shooter || !prev.shooter.isDead);
            const prevFresh = prevAlive && (world.gameTime - prev.time) < 1.25;
            const prevMuchCloser = prevFresh && (Math.hypot(prev.x - ent.x, prev.y - ent.y) + 140 < dist);
            if (prevMuchCloser) continue;

            const noiseError = 25 + (dist / radius) * 65;
            const fuzzed = getFuzzedAcousticPos(shooter.x, shooter.y, noiseError);

            ent.lastHeardSound = {
                x: fuzzed.x,
                y: fuzzed.y,
                shooter: fuzzed.inSmoke ? null : shooter,
                time: world.gameTime,
                type: 'firing_trace'
            };
            if (ent.team === "CT") {
                world.lastEnemyIntelTimeCT = world.gameTime;
            }
        }
    }
}

function sampleApproxSmokeSparkPos(muzzleX, muzzleY, cloud, fuzzRadius) {
    const maxFromCloud = Math.max(24, (cloud?.radius || 210) * 0.92);
    for (let attempt = 0; attempt < 8; attempt++) {
        const ang = rnd() * Math.PI * 2;
        // Minimum 35% offset ensures the perceived flash never lands dead-center on the exact muzzle
        const dist = (0.35 + rnd() * 0.65) * fuzzRadius;
        let cx = muzzleX + Math.cos(ang) * dist;
        let cy = muzzleY + Math.sin(ang) * dist;

        if (cloud) {
            const dCloud = Math.hypot(cx - cloud.x, cy - cloud.y);
            if (dCloud > maxFromCloud) {
                const scale = maxFromCloud / dCloud;
                cx = cloud.x + (cx - cloud.x) * scale;
                cy = cloud.y + (cy - cloud.y) * scale;
            }
        }

        if (!checkWallCollision(cx, cy, 10) && getMapLineOfSight(muzzleX, muzzleY, cx, cy)) {
            return { x: Math.round(cx), y: Math.round(cy) };
        }
    }
    const fallback = getFuzzedAcousticPos(muzzleX, muzzleY, fuzzRadius);
    return { x: Math.round(fallback.x), y: Math.round(fallback.y) };
}

export function registerSmokeFireSpark(shooter, muzzleX, muzzleY, wepKey) {
    if (!shooter || shooter.isDead) return;
    if (!world.smokeClouds || world.smokeClouds.length === 0) return;

    const inSmoke = isInsideSmoke(muzzleX, muzzleY, 6) || isInsideSmoke(shooter.x, shooter.y, 6);
    if (!inSmoke) return;

    let enclosingCloud = null;
    let bestCloudDist = Infinity;
    for (let i = 0; i < world.smokeClouds.length; i++) {
        const c = world.smokeClouds[i];
        if (!c || c.life <= 0.35) continue;
        const d = Math.hypot(c.x - muzzleX, c.y - muzzleY);
        if (d <= c.radius + 16 && d < bestCloudDist) {
            bestCloudDist = d;
            enclosingCloud = c;
        }
    }
    if (!enclosingCloud) return;

    if (!world.smokeFireSparks) world.smokeFireSparks = [];
    const now = world.gameTime;

    for (let i = world.smokeFireSparks.length - 1; i >= 0; i--) {
        const s = world.smokeFireSparks[i];
        if (!s || now < s.firstShotTime || now >= s.expiresAt) {
            world.smokeFireSparks.splice(i, 1);
        }
    }

    const existing = world.smokeFireSparks.find(s =>
        s.team === shooter.team &&
        (s.shooter === shooter || Math.hypot(s.x - muzzleX, s.y - muzzleY) < 95) &&
        (now - s.lastShotTime) <= 2.4
    );

    const approxFireAngle = (shooter.angle || 0) + (rnd() - 0.5) * 0.90;

    if (existing) {
        const movedDist = Math.hypot(muzzleX - (existing._refX ?? muzzleX), muzzleY - (existing._refY ?? muzzleY));
        existing.shotCount = (existing.shotCount || 1) + 1;

        // Spraying in place narrows the approximate cloud zone down to a 42px floor; moving resets to wide ~78px
        const nextRadius = movedDist > 55
            ? 78
            : Math.max(42, 78 - (existing.shotCount - 1) * 9);
        const sample = sampleApproxSmokeSparkPos(muzzleX, muzzleY, enclosingCloud, nextRadius);

        if (movedDist > 55) {
            existing.x = sample.x;
            existing.y = sample.y;
        } else {
            existing.x = Math.round(existing.x * 0.62 + sample.x * 0.38);
            existing.y = Math.round(existing.y * 0.62 + sample.y * 0.38);
        }

        existing._refX = muzzleX;
        existing._refY = muzzleY;
        existing.approxRadius = nextRadius;
        existing.fireAngle = approxFireAngle;
        existing.weaponKey = wepKey;
        existing.cloud = enclosingCloud;
        existing.cloudX = enclosingCloud.x;
        existing.cloudY = enclosingCloud.y;
        existing.cloudRadius = enclosingCloud.radius;
        existing.lastShotTime = now;
        existing.expiresAt = now + 3.6;
    } else {
        const initRadius = 78;
        const approxPos = sampleApproxSmokeSparkPos(muzzleX, muzzleY, enclosingCloud, initRadius);
        world.smokeFireSparks.push({
            id: `SS_${Math.floor(now * 1000)}_${shooter.id || 0}`,
            x: approxPos.x,
            y: approxPos.y,
            _refX: muzzleX,
            _refY: muzzleY,
            approxRadius: initRadius,
            fireAngle: approxFireAngle,
            team: shooter.team,
            shooter,
            weaponKey: wepKey,
            cloud: enclosingCloud,
            cloudX: enclosingCloud.x,
            cloudY: enclosingCloud.y,
            cloudRadius: enclosingCloud.radius,
            shotCount: 1,
            firstShotTime: now,
            lastShotTime: now,
            expiresAt: now + 3.6,
            seenBy: { CT: false, T: false },
            seenAt: { CT: -99, T: -99 }
        });
    }
}

/* ==========================================================================
   RELOAD, WEAPON DROP & ATTACK EXECUTION
   ========================================================================== */
export function startReload(char) {
    if (!char || char.isReloading || char.isDead) return;
    const key = char.getEquippedKey();
    const wep = char.getWeapon();
    if (wep.category === "knife" || wep.category === "c4" || wep.category === "grenade") return;

    const currentClip = char.getCurrentClip();
    const currentReserve = char.reserves ? (char.reserves[key] || 0) : 0;

    if (currentClip >= wep.clip || currentReserve <= 0) return;

    char.isReloading = true;
    char.reloadTimer = wep.reloadTime;

    audio.playReload(char.x, char.y, wep.reloadTime, char);
    registerVulnerabilityNoise(char, "reloading", 620);
    onEvoBotAction(char, "RELOAD");
}

export function dropEquippedWeapon(char) {
    if (!char || char.isDead || matchState.roundPhase === "ROUND_END") return;

    if (char.isReloading) {
        char.isReloading = false;
        char.reloadTimer = 0;
        char.reloadCoverSpot = null;
    }

    const slot = char.activeSlot;
    const dropAngle = char.angle;
    const rawX = char.x + Math.cos(dropAngle) * 25;
    const rawY = char.y + Math.sin(dropAngle) * 25;
    const isBlocked = checkWallCollision(rawX, rawY, 10);
    const spawnX = isBlocked ? char.x : rawX;
    const spawnY = isBlocked ? char.y : rawY;

    if (slot === 1 && char.primaryKey) {
        const dropKey = char.primaryKey;
        const skin = char.activeWeaponSkins?.[dropKey] || null;
        if (char.activeWeaponSkins) delete char.activeWeaponSkins[dropKey];

        world.droppedWeapons.push({
            x: spawnX,
            y: spawnY,
            key: dropKey,
            clip: char.clips[dropKey] || WEAPONS[dropKey].clip,
            reserve: char.reserves[dropKey] !== undefined ? char.reserves[dropKey] : WEAPONS[dropKey].maxReserve,
            skin
        });
        char.primaryKey = null;
        char.selectSlot(char.secondaryKey ? 2 : 3);
    } else if (slot === 2 && char.secondaryKey) {
        const dropKey = char.secondaryKey;
        const skin = char.activeWeaponSkins?.[dropKey] || null;
        if (char.activeWeaponSkins) delete char.activeWeaponSkins[dropKey];

        world.droppedWeapons.push({
            x: spawnX,
            y: spawnY,
            key: dropKey,
            clip: char.clips[dropKey] || WEAPONS[dropKey].clip,
            reserve: char.reserves[dropKey] !== undefined ? char.reserves[dropKey] : WEAPONS[dropKey].maxReserve,
            skin
        });
        char.secondaryKey = null;
        char.selectSlot(3);
    } else if (slot === 4 && char.hasHE) {
        char.hasHE = false;
        world.droppedWeapons.push({ x: spawnX, y: spawnY, key: "HEGRENADE", clip: 1 });
        if (char.hasSmoke) char.selectSlot(5);
        else char.selectSlot(char.primaryKey ? 1 : (char.secondaryKey ? 2 : 3));
    } else if (slot === 5 && char.hasSmoke) {
        char.hasSmoke = false;
        world.droppedWeapons.push({ x: spawnX, y: spawnY, key: "SMOKE", clip: 1 });
        if (char.hasHE) char.selectSlot(4);
        else char.selectSlot(char.primaryKey ? 1 : (char.secondaryKey ? 2 : 3));
    } else if (slot === 7 && char.hasFlash) {
        char.flashCount = Math.max(0, (char.flashCount || 1) - 1);
        world.droppedWeapons.push({ x: spawnX, y: spawnY, key: "FLASH", clip: 1 });
        if (!char.hasFlash) {
            char.selectSlot(char.primaryKey ? 1 : (char.secondaryKey ? 2 : 3));
        }
    } else if (slot === 8 && char.hasMolotov) {
        char.hasMolotov = false;
        world.droppedWeapons.push({ x: spawnX, y: spawnY, key: "MOLOTOV", clip: 1 });
        char.selectSlot(char.primaryKey ? 1 : (char.secondaryKey ? 2 : 3));
    } else if (slot === 6 && char.hasC4) {
        char.hasC4 = false;
        c4State.carrier = null;
        c4State.c4Retriever = null;
        c4State.isDropped = true;
        c4State.dropX = spawnX;
        c4State.dropY = spawnY;
        char.selectSlot(char.primaryKey ? 1 : (char.secondaryKey ? 2 : 3));
        audio.announce("Bomb has been dropped", "T");
        showAnnouncerBanner("BOMB DROPPED", "C4 BOMB HAS BEEN DROPPED!", "T");
    }
}

function recordSmokeHitFollowup(attacker, victim) {
    if (!attacker || !attacker.isBot || attacker.isDead || !victim || victim.isApocalypseClone) return;
    if (isInsideSmoke(victim.x, victim.y, 14) || isInsideSmoke(attacker.x, attacker.y, 14)) {
        attacker._smokeHitFollowupUntil = world.gameTime + 1.15;
        attacker._smokeHitFollowupPos = { x: victim.x, y: victim.y };
    }
}

function getAllActiveClones() {
    const list = apocalypseState.clones || [];
    if (list.length === 0) return [];
    return list.filter(c => c && !c.isDead && !c.fadingOut);
}

function getActiveEnemyClones(team) {
    const list = apocalypseState.clones || [];
    if (list.length === 0) return [];
    return list.filter(c => c && !c.isDead && !c.fadingOut && c.team !== team);
}

function onApocalypseCombatKill(attacker, victim) {
    if (!attacker || !victim || attacker.team === victim.team || victim.isApocalypseClone) return;
    const now = world.gameTime;
    // 獵人本能: scoring a kill immediately ends the buff
    if ((attacker.hunterInstinctUntil || 0) > now) {
        attacker.hunterInstinctUntil = 0;
        attacker.hunterInstinctCastAt = 0;
    }
    // 腎上腺素: scoring a kill during active window extends duration by +0.5s
    if ((attacker.adrenalineUntil || 0) > now) {
        attacker.adrenalineUntil += (APOCALYPSE_ABILITY_META.ADRENALINE.killExtendSec ?? 0.5);
    }
}

function findHunterHomingTarget(shooter, originX, originY, aimAngle, visionRange, halfFov) {
    if (!shooter || isInsideSmoke(originX, originY, 12)) return null;
    const enemies = shooter.team === "CT" ? world.livingT : world.livingCT;
    const clones = getActiveEnemyClones(shooter.team);
    const pool = clones.length > 0 ? [...enemies, ...clones] : enemies;

    let bestTarget = null;
    let bestScore = Infinity;

    for (let i = 0; i < pool.length; i++) {
        const target = pool[i];
        if (!target || target.isDead || target.fadingOut) continue;

        const dist = Math.hypot(target.x - originX, target.y - originY);
        if (dist > visionRange || dist < 1) continue;

        const angToTarget = Math.atan2(target.y - originY, target.x - originX);
        const angDiff = Math.abs(normalizeAngle(angToTarget - aimAngle));
        if (angDiff > halfFov) continue;

        // Real vision only: walls AND smoke clouds block Hunter's Instinct homing
        if (isInsideSmoke(target.x, target.y, 12)) continue;
        if (!getLineOfSight(originX, originY, target.x, target.y)) continue;

        const score = angDiff * 360 + dist * 0.25;
        if (score < bestScore) {
            bestScore = score;
            bestTarget = target;
        }
    }
    return bestTarget;
}

export function performAttack(attacker, targetX, targetY, isRightClick = false) {
    if (!attacker || attacker.isDead || attacker.isReloading) return;
    const wep = attacker.getWeapon();
    if (wep.category === "c4") return;

    if (isRightClick && wep.category !== "grenade") return;
    if (world.gameTime - attacker.lastShotTime < (wep.fireRate - 0.001)) return;
    const currentClip = attacker.getCurrentClip();

    // Dry-fire click & acoustic vulnerability on empty chamber
    if (wep.category !== "knife" && wep.category !== "grenade" && currentClip <= 0) {
        if (world.gameTime - (attacker.lastDryFireTime || 0) >= 0.25) {
            attacker.lastDryFireTime = world.gameTime;
            audio.playDryFire(attacker.x, attacker.y, attacker);
            registerVulnerabilityNoise(attacker, "empty_click", 520);
        }

        const key = attacker.getEquippedKey();
        const reserve = attacker.reserves ? (attacker.reserves[key] || 0) : 0;
        if (reserve > 0) {
            startReload(attacker);
        } else if (attacker.isBot) {
            attacker.selectSlot(attacker.activeSlot === 1 && attacker.secondaryKey ? 2 : 3);
        }
        return;
    }

    // Cancel active plant or defuse lock on attack
    if (c4State.planter === attacker || attacker.executePhase === "PLANT_LOCK") {
        c4State.plantProgress = 0;
        c4State.planter = null;
        if (attacker.executePhase === "PLANT_LOCK") attacker.executePhase = "BREACH";
    }
    if (attacker.isDefusing || (c4State.designatedDefuser === attacker && c4State.isBeingDefused)) {
        attacker.isDefusing = false;
        c4State.isBeingDefused = false;
        c4State.defuseProgress = 0;
        if (c4State.designatedDefuser === attacker) c4State.designatedDefuser = null;
    }

    // Grenade Throwing
    if (wep.category === "grenade") {
        const thrownKey = attacker.getEquippedKey();
        if (!thrownKey) return;

        attacker.lastShotTime = world.gameTime;
        onEvoBotAction(attacker, "UTILITY");
        if (thrownKey === "HEGRENADE") attacker.hasHE = false;
        if (thrownKey === "SMOKE") attacker.hasSmoke = false;
        if (thrownKey === "FLASH") attacker.flashCount = Math.max(0, (attacker.flashCount || 1) - 1);
        if (thrownKey === "MOLOTOV") attacker.hasMolotov = false;

        const isExtended = isRightClick;
        const throwAngle = Math.atan2(targetY - attacker.y, targetX - attacker.x);
        const throwSpeed = isExtended ? wep.speed * 2.0 : wep.speed;

        let spawnDist = 20;
        let spawnX = attacker.x + Math.cos(throwAngle) * spawnDist;
        let spawnY = attacker.y + Math.sin(throwAngle) * spawnDist;

        if (checkWallCollision(spawnX, spawnY, 8)) {
            spawnDist = 42;
            spawnX = attacker.x + Math.cos(throwAngle) * spawnDist;
            spawnY = attacker.y + Math.sin(throwAngle) * spawnDist;
        }

        if (attacker.primeUtilityCharged && (attacker.primeUtilityUntil || 0) <= world.gameTime) {
            attacker.primeUtilityCharged = false;
            attacker.primeUtilityUntil = 0;
        }
        if (attacker.isBot && !attacker.primeUtilityCharged) {
            maybeAutoArmBotPrimeUtility(attacker, thrownKey);
        }
        const isPrimeUtility = Boolean(attacker.primeUtilityCharged && (attacker.primeUtilityUntil || 0) > world.gameTime);
        if (isPrimeUtility) {
            attacker.primeUtilityCharged = false;
            attacker.primeUtilityUntil = 0;
            consumePrimeUtilityOnThrow(attacker, thrownKey);
        }
        world.grenades.push({
            x: spawnX,
            y: spawnY,
            vx: Math.cos(throwAngle) * throwSpeed,
            vy: Math.sin(throwAngle) * throwSpeed,
            type: thrownKey,
            damage: wep.damage,
            owner: attacker,
            fuse: 1.5,
            isExtended,
            isPrimeUtility,
            hasLanded: false,
            landTimer: 0.5,
            soundTriggered: false
        });

        if (attacker.hasHE) attacker.selectSlot(4);
        else if (attacker.hasSmoke) attacker.selectSlot(5);
        else if (attacker.hasFlash) attacker.selectSlot(7);
        else if (attacker.hasMolotov) attacker.selectSlot(8);
        else attacker.selectSlot(attacker.primaryKey ? 1 : (attacker.secondaryKey ? 2 : 3));
        return;
    }

    if (wep.category !== "knife") {
        attacker.setCurrentClip(currentClip - 1);
        if (attacker === world.player && wep.semiAuto) {
            mouse.isDown = false;
        }
    }

    const wepKey = attacker.getEquippedKey();
    const isSniper = wep.category === "sniper" || wepKey === "AWP";
    const isDeagle = wepKey === "DEAGLE";
    const timeSinceLastShot = world.gameTime - (attacker.lastShotTime || 0);

    // Full reset only after pausing for the full cooldown window (0.55s standard, 1.0s Desert Eagle)
    const TAP_COOLDOWN_WINDOW = isDeagle ? 1.0 : 0.55;
    if (timeSinceLastShot >= TAP_COOLDOWN_WINDOW) {
        attacker.tapCount = 0;
        attacker.shotsFired = 0;
        attacker.recoilBloom = 0;
        attacker.recoilHeat = 0;
    }

    attacker.tapCount = (attacker.tapCount || 0) + 1;
    attacker.lastShotTime = world.gameTime;
    attacker.tapCooldownDuration = TAP_COOLDOWN_WINDOW;
    if (wepKey !== "DUALIES") {
        attacker.stanceProgress = 0;
        if (attacker.isBot) {
            attacker._smoothRenderAngle = attacker.angle;
        }
    }
    onEvoBotAction(attacker, "SHOT");

    // Shots 1-2 (shot 1 for Deagle) are accurate; shots 3+ escalate progressively like a rage/heat meter
    const accurateTapLimit = isDeagle ? 1 : 2;
    const isAccurateTap = !isSniper && attacker.tapCount <= accurateTapLimit;
    const excessTaps = Math.max(0, attacker.tapCount - accurateTapLimit);
    let rapidTapPenalty = 0;

    if (!isSniper) {
        if (isAccurateTap) {
            attacker.recoilBloom = Math.min(0.008, attacker.recoilBloom + wep.recoil * 0.12);
        } else {
            // Progressive "rage" escalation: grows wider with every consecutive shot inside 0.55s (1.0s Deagle)
            const rageFactor = 1 + (excessTaps - 1) * 0.35;
            const growth = (wep.recoilGrowth || 0.020) * rageFactor;
            const maxBloom = (wep.maxBloom || 0.12) * 1.85;
            attacker.recoilBloom = Math.min(maxBloom, attacker.recoilBloom + wep.recoil * 0.9 + growth);

            rapidTapPenalty = isDeagle
                ? Math.min(0.28, excessTaps * 0.048 + Math.pow(excessTaps, 1.35) * 0.018)
                : Math.min(0.22, excessTaps * 0.024 + Math.pow(excessTaps, 1.35) * 0.009);
        }
    } else {
        attacker.recoilHeat = 1.0;
    }

    wep.sound(attacker.x, attacker.y, attacker);
    registerGunfireNoise(attacker, wep.category === "sniper" ? 1200 : 960);

    if (isSniper) {
        registerAWPShot(attacker);
    }

    if (wep.category === "knife") {
        const baseTargets = attacker.team === "CT" ? world.livingT : world.livingCT;
        const cloneTargets = getActiveEnemyClones(attacker.team);
        const targets = cloneTargets.length > 0 ? [...baseTargets, ...cloneTargets] : baseTargets;
        for (let i = 0; i < targets.length; i++) {
            const target = targets[i];
            if (Math.hypot(target.x - attacker.x, target.y - attacker.y) < 45) {
                const killed = target.takeDamage(wep.damage, attacker, false, "KNIFE", wep);
                if (!target.isApocalypseClone) {
                    const effectiveDmg = target._lastActualDamageDealt ?? wep.damage;
                    recordSmokeHitFollowup(attacker, target);
                    onEvoCombatHit(attacker, target, effectiveDmg, killed, false, "KNIFE");
                    if (killed && attacker.team !== target.team) {
                        onApocalypseCombatKill(attacker, target);
                        if (attacker === world.player || (target === world.player && !isGoldApexBot(attacker))) {
                            triggerStreakKillShowcase(attacker, target, false);
                        }
                    }
                }
                break;
            }
        }
        return;
    }

    if (attacker === world.player) {
        if (wepKey === "AWP") {
            const recoilKick = 18;
            world.cameraRecoilX = -Math.cos(attacker.angle) * recoilKick;
            world.cameraRecoilY = -Math.sin(attacker.angle) * recoilKick;
            world.cameraShake = Math.max(world.cameraShake, 24);
        } else {
            world.cameraShake = Math.min(28, world.cameraShake + wep.recoil * 320);
        }
    }

    // Resolve combat-stance firing spot first so bullets align with the crosshair without running swing
    let dualSide = null;
    if (wepKey === "DUALIES") {
        attacker._dualFireLeft = !attacker._dualFireLeft;
        dualSide = attacker._dualFireLeft ? "left" : "right";
    }
    const rawMuzzle = getWeaponMuzzleWorldPos(attacker, dualSide, true);
    const barrelDirX = Math.cos(rawMuzzle.angle);
    const barrelDirY = Math.sin(rawMuzzle.angle);
    const forwardReach = Math.max(0, (rawMuzzle.x - attacker.x) * barrelDirX + (rawMuzzle.y - attacker.y) * barrelDirY);
    const targetForwardProj = (targetX - attacker.x) * barrelDirX + (targetY - attacker.y) * barrelDirY;
    const muzzleBodyClear = !checkWallCollision(rawMuzzle.x, rawMuzzle.y, 2) &&
        getMapLineOfSight(attacker.x, attacker.y, rawMuzzle.x, rawMuzzle.y);
    const pastPointBlankTarget = attacker.isBot && targetForwardProj > 0 && targetForwardProj < (forwardReach + 6);

    let muzzleX = rawMuzzle.x;
    let muzzleY = rawMuzzle.y;
    if (!muzzleBodyClear || pastPointBlankTarget) {
        // Slide strictly backward along the gun barrel's straight line so shots never leave the barrel axis
        const minBack = pastPointBlankTarget ? Math.max(0, forwardReach - Math.max(6, targetForwardProj - 6)) : 4;
        let foundOnBarrel = false;
        for (let back = minBack; back <= forwardReach; back += 4) {
            const cx = rawMuzzle.x - barrelDirX * back;
            const cy = rawMuzzle.y - barrelDirY * back;
            if (!checkWallCollision(cx, cy, 2) && getMapLineOfSight(attacker.x, attacker.y, cx, cy)) {
                muzzleX = cx;
                muzzleY = cy;
                foundOnBarrel = true;
                break;
            }
        }
        if (!foundOnBarrel) {
            muzzleX = attacker.x;
            muzzleY = attacker.y;
        }
    }

    let baseAngle;
    if (wepKey === "DUALIES") {
        // Aim both left & right Dual Berettas barrels onto the straight forward intercept for both player and bots
        const leftM = getWeaponMuzzleWorldPos(attacker, "left", true);
        const rightM = getWeaponMuzzleWorldPos(attacker, "right", true);
        const midX = (leftM.x + rightM.x) * 0.5;
        const midY = (leftM.y + rightM.y) * 0.5;
        const dirX = Math.cos(attacker.angle);
        const dirY = Math.sin(attacker.angle);
        const forwardDist = Math.max(12, (targetX - midX) * dirX + (targetY - midY) * dirY);
        const aimX = midX + dirX * forwardDist;
        const aimY = midY + dirY * forwardDist;
        baseAngle = Math.atan2(aimY - muzzleY, aimX - muzzleX);
    } else {
        // Single-barrel weapons fire straight along the gun barrel ray for both player and bots
        baseAngle = rawMuzzle.angle;
    }

    const pattern = SPRAY_PATTERNS[wepKey];
    let patternAngleOffset = 0;
    if (pattern && pattern.length > 0) {
        const shotIdx = Math.min(attacker.shotsFired, pattern.length - 1);
        const patternScale = isAccurateTap ? 0 : Math.min(1.0, excessTaps * 0.32);
        patternAngleOffset = pattern[shotIdx] * patternScale;
        attacker.shotsFired++;
    }

    const isScopedAWP = Boolean(attacker.isScoped && wepKey === "AWP");
    const rawMoveInaccuracy = getMovementInaccuracy(attacker, wep);
    const moveInaccuracy = (isScopedAWP && (!attacker.isMoving || attacker.isSilentWalking))
        ? 0
        : rawMoveInaccuracy;
    const effectiveVisionRange = isScopedAWP ? 780 : FIXED_VISION_RANGE;

    // Smoothly ramp base spread from tight 2-tap precision up to full weapon spread over shots 3 -> 7+
    const tightTapSpread = Math.min(wep.spread * 0.25, 0.006);
    const rageRampT = isAccurateTap ? 0 : Math.min(1.0, excessTaps / 5);
    const effectiveBaseSpread = tightTapSpread + (wep.spread - tightTapSpread) * rageRampT;

    const effectiveMoveInaccuracy = (isAccurateTap && moveInaccuracy < 0)
        ? -effectiveBaseSpread * 0.25
        : moveInaccuracy;
    const totalSpreadCone = Math.max(0.001, effectiveBaseSpread + attacker.recoilBloom * 0.55 + effectiveMoveInaccuracy + rapidTapPenalty);

    const totalInaccuracy = (rnd() - 0.5) * totalSpreadCone;
    const spreadAngle = baseAngle + patternAngleOffset + totalInaccuracy;

    createMuzzleFlash(muzzleX, muzzleY);
    registerSmokeFireSpark(attacker, muzzleX, muzzleY, wepKey);

    if (wepKey === "AWP") {
        createAWPMuzzleDust(muzzleX, muzzleY, attacker.angle);
    }
    if (wepKey === "AWP" && (attacker.hunterInstinctUntil || 0) > world.gameTime) {
        const awpCap = (attacker.hunterInstinctCastAt || world.gameTime) + (APOCALYPSE_ABILITY_META.HUNTER_INSTINCT.awpDuration ?? 0.5);
        if (attacker.hunterInstinctUntil > awpCap) {
            attacker.hunterInstinctUntil = awpCap;
        }
        if (attacker.hunterInstinctUntil <= world.gameTime) {
            attacker.hunterInstinctUntil = 0;
            attacker.hunterInstinctCastAt = 0;
        }
    }
    const hunterActive = Boolean((attacker.hunterInstinctUntil || 0) > world.gameTime);
    if (hunterActive && (attacker.isBot || attacker === world.player)) {
        recordApocalypseAbilityEvent(attacker, 'HUNTER_SHOT', { count: 1 });
    }
    const homingHalfFov = isScopedAWP
        ? getAWPScopeConfig(attacker.scopeLevel || 1, attacker.isBot).halfFov
        : FIXED_VISION_HALF_FOV;
    const homingTarget = hunterActive
        ? findHunterHomingTarget(attacker, attacker.x, attacker.y, attacker.angle || spreadAngle, effectiveVisionRange, homingHalfFov)
        : null;

    world.bullets.push({
        x: muzzleX,
        y: muzzleY,
        startX: muzzleX,
        startY: muzzleY,
        vx: Math.cos(spreadAngle) * wep.speed,
        vy: Math.sin(spreadAngle) * wep.speed,
        damage: wep.damage,
        piercingPower: wep.piercingPower,
        hsMult: hunterActive ? 1.0 : wep.hsMult,
        armorPen: wep.armorPen,
        helmetPen: wep.helmetPen,
        rangeModifier: wep.rangeModifier,
        visionRange: effectiveVisionRange,
        owner: attacker,
        weaponKey: wepKey,
        weaponName: wep.name,
        life: 1.0,
        isAWP: wepKey === "AWP",
        isHunterHoming: hunterActive,
        noHeadshot: hunterActive,
        homingTarget,
        homingVisionRange: effectiveVisionRange,
        homingHalfFov,
        tracerTheme: attacker === world.player ? getActiveStreakThemeKey() : null,
        tracerSeed: rnd() * 100,
        penetratedObstacles: new Set()
    });

    if (wepKey === "AWP") {
        attacker.scopeLevel = 0;
        attacker.isScoped = false;
        if (attacker.isBot) {
            attacker.awpShotOrigin = { x: attacker.x, y: attacker.y };
            attacker.awpBoltTimer = 1.25;
            attacker.awpHoldTimer = 0;
            attacker.awpCoverSpot = null;

            const enemies = attacker.team === "CT" ? world.livingT : world.livingCT;
            const closeRushers = enemies.filter(e => Math.hypot(e.x - attacker.x, e.y - attacker.y) <= 220);
            attacker.awpEmergencyRetreat = closeRushers.length >= 2;
        }
    }
}

/* ==========================================================================
   GRENADE, FIRE & SMOKE SIMULATION
   ========================================================================== */
function detonateHEGrenade(g) {
    if (!g.soundTriggered) {
        g.soundTriggered = true;
        audio.playGrenadeSequence("HEGRENADE", g.x, g.y, true);
    }
    world.cameraShake = 38;
    world.recentAcousticEvents.push({
        x: g.x,
        y: g.y,
        intensity: 0.65,
        time: world.gameTime
    });

    const primeScale = g.isPrimeUtility ? (APOCALYPSE_ABILITY_META.PRIME_UTILITY.effectMult || 1.5) : 1.0;
    const blastRadius = (g.isExtended ? 260 : 220) * primeScale;
    world.shockwaves.push({
        x: g.x,
        y: g.y,
        radius: 10,
        maxRadius: blastRadius,
        alpha: 1.0,
        isPrimeUtility: Boolean(g.isPrimeUtility)
    });

    const heStats = WEAPONS.HEGRENADE;
    const heClones = getAllActiveClones();
    const heTargets = heClones.length > 0 ? [...world.allCharacters, ...heClones] : world.allCharacters;
    let primeEnemyDmg = 0;

    for (let j = 0; j < heTargets.length; j++) {
        const ent = heTargets[j];
        if (!ent || ent.isDead) continue;
        const d = Math.hypot(ent.x - g.x, ent.y - g.y);
        if (d < blastRadius && getMapLineOfSight(g.x, g.y, ent.x, ent.y)) {
            const dmg = (1 - d / blastRadius) * (g.damage * primeScale);
            const killed = ent.takeDamage(dmg, g.owner, false, "HE GRENADE", heStats);
            const effectiveDmg = ent._lastActualDamageDealt ?? dmg;

            if (!ent.isApocalypseClone) {
                if (g.owner && ent.team !== g.owner.team) {
                    primeEnemyDmg += effectiveDmg;
                }
                recordSmokeHitFollowup(g.owner, ent);
                onEvoCombatHit(g.owner, ent, effectiveDmg, killed, false, "HEGRENADE");
                if (killed && g.owner && g.owner.team !== ent.team) {
                    onApocalypseCombatKill(g.owner, ent);
                    if (g.owner === world.player || (ent === world.player && !isGoldApexBot(g.owner))) {
                        triggerStreakKillShowcase(g.owner, ent, false);
                    }
                }
            }

            // Fixed 60Hz-equivalent impulse so knockback is identical at 60Hz, 120Hz & 144Hz
            const knockbackPx = (1 - d / blastRadius) * (5.35 * primeScale);
            const kbAngle = Math.atan2(ent.y - g.y, ent.x - g.x);
            const pushX = Math.cos(kbAngle) * knockbackPx;
            const pushY = Math.sin(kbAngle) * knockbackPx;
            if (!checkWallCollision(ent.x + pushX, ent.y, ent.radius)) ent.x += pushX;
            if (!checkWallCollision(ent.x, ent.y + pushY, ent.radius)) ent.y += pushY;
        }
    }

    if (g.isPrimeUtility && g.owner && (g.owner.isBot || g.owner === world.player)) {
        recordApocalypseAbilityEvent(g.owner, 'PRIME_UTIL_IMPACT', {
            score: Math.min(0.75, primeEnemyDmg / 110)
        });
    }

    world.decals.push({ x: g.x, y: g.y, size: rnd() * 20 + 25, alpha: 0.85 });

    for (let p = 0; p < 24; p++) {
        if (world.particles.length >= 165) break;
        world.particles.push({
            x: g.x,
            y: g.y,
            vx: (rnd() - 0.5) * 350,
            vy: (rnd() - 0.5) * 350,
            color: rnd() < 0.5 ? '#ff4400' : '#ffbb00',
            size: rnd() * 7 + 3,
            life: 0.5
        });
    }
}

function detonateFlashbang(g) {
    if (!g.soundTriggered) {
        g.soundTriggered = true;
        audio.playGrenadeSequence("FLASH", g.x, g.y, true);
    }
    const primeScale = g.isPrimeUtility ? (APOCALYPSE_ABILITY_META.PRIME_UTILITY.effectMult || 1.5) : 1.0;
    const flashRange = 550 * primeScale;
    const flashFalloff = 650 * primeScale;

    world.shockwaves.push({
        x: g.x,
        y: g.y,
        radius: 10,
        maxRadius: 280 * primeScale,
        alpha: 1.0,
        isPrimeUtility: Boolean(g.isPrimeUtility)
    });

    const flashClones = getAllActiveClones();
    const flashTargets = flashClones.length > 0 ? [...world.allCharacters, ...flashClones] : world.allCharacters;
    for (let j = 0; j < flashTargets.length; j++) {
        const ent = flashTargets[j];
        if (!ent || ent.isDead) continue;
        const d = Math.hypot(ent.x - g.x, ent.y - g.y);
        if (d < flashRange && getMapLineOfSight(g.x, g.y, ent.x, ent.y)) {
            const facingAngle = Math.atan2(g.y - ent.y, g.x - ent.x);
            let angleDiff = Math.abs(facingAngle - ent.angle);
            while (angleDiff > Math.PI) angleDiff -= Math.PI * 2;
            angleDiff = Math.abs(angleDiff);

            const isFacing = angleDiff < Math.PI * 0.55;
            const duration = (isFacing ? 3.5 : 0.3) * (1 - d / flashFalloff) * primeScale;
            ent.blindTimer = Math.max(ent.blindTimer || 0, duration);
            if (g.isPrimeUtility && g.owner && (g.owner.isBot || g.owner === world.player) && !ent.isApocalypseClone && duration > 0.6) {
                if (ent.team !== g.owner.team) g._primeEnemyBlinds = (g._primeEnemyBlinds || 0) + 1;
                else if (ent !== g.owner) g._primeAllyBlinded = true;
            }
        }
    }
    if (g.isPrimeUtility && g.owner && (g.owner.isBot || g.owner === world.player)) {
        recordApocalypseAbilityEvent(g.owner, 'PRIME_UTIL_IMPACT', {
            score: Math.min(0.70, (g._primeEnemyBlinds || 0) * 0.36),
            allyBlinded: Boolean(g._primeAllyBlinded)
        });
    }
}

function detonateSmokeGrenade(g) {
    if (!g.soundTriggered) {
        g.soundTriggered = true;
        audio.playGrenadeSequence("SMOKE", g.x, g.y, true);
    }
    const primeScale = g.isPrimeUtility ? (APOCALYPSE_ABILITY_META.PRIME_UTILITY.effectMult || 1.5) : 1.0;
    const smokeRad = (g.isExtended ? 250 : 210) * primeScale;
    const smokeDur = 15.0 * primeScale;
    createSmokeCloud(g.x, g.y, smokeRad, smokeDur, g.owner);
    const createdCloud = world.smokeClouds[world.smokeClouds.length - 1];
    if (createdCloud) {
        if (g.owner) {
            createdCloud.owner = g.owner;
            createdCloud.team = g.owner.team;
        }
        createdCloud.isPrimeUtility = Boolean(g.isPrimeUtility);
    }

    let extinguishedFire = 0;
    for (let f = world.firePatches.length - 1; f >= 0; f--) {
        if (Math.hypot(world.firePatches[f].x - g.x, world.firePatches[f].y - g.y) < smokeRad &&
            getMapLineOfSight(g.x, g.y, world.firePatches[f].x, world.firePatches[f].y)) {
            world.firePatches.splice(f, 1);
            extinguishedFire++;
        }
    }
    if (g.isPrimeUtility && g.owner && (g.owner.isBot || g.owner === world.player)) {
        const enemies = g.owner.team === "CT" ? world.livingT : world.livingCT;
        const blockedEnemySight = enemies.some(e =>
            e && !e.isDead &&
            Math.hypot(e.x - g.x, e.y - g.y) <= smokeRad + 180 &&
            getMapLineOfSight(g.x, g.y, e.x, e.y)
        );
        recordApocalypseAbilityEvent(g.owner, 'PRIME_UTIL_IMPACT', {
            score: (extinguishedFire > 0 ? 0.50 : 0) + (blockedEnemySight ? 0.36 : 0.02)
        });
    }
}

function detonateMolotov(g) {
    if (!g.soundTriggered) {
        g.soundTriggered = true;
        audio.playGrenadeSequence("MOLOTOV", g.x, g.y, true);
    }
    const primeScale = g.isPrimeUtility ? (APOCALYPSE_ABILITY_META.PRIME_UTILITY.effectMult || 1.5) : 1.0;
    createFirePatch(g.x, g.y, g.owner, 155 * primeScale, 7.0 * primeScale);
    const createdFire = world.firePatches[world.firePatches.length - 1];
    if (createdFire) {
        createdFire.damagePerTick = Math.round(8 * primeScale);
        createdFire.isPrimeUtility = Boolean(g.isPrimeUtility);
    }
}

export function updateGrenades(dt) {
    for (let i = world.grenades.length - 1; i >= 0; i--) {
        const g = world.grenades[i];

        const nextX = g.x + g.vx * dt;
        const nextY = g.y + g.vy * dt;

        if (checkWallCollision(nextX, g.y, 8)) g.vx *= -0.5;
        else g.x = nextX;

        if (checkWallCollision(g.x, nextY, 8)) g.vy *= -0.5;
        else g.y = nextY;

        g.vx *= Math.pow(0.08, dt);
        g.vy *= Math.pow(0.08, dt);

        const currentSpeed = Math.hypot(g.vx, g.vy);

        if (g.type === "HEGRENADE") {
            if (!g.hasLanded && currentSpeed < 35) {
                g.hasLanded = true;
                g.landTimer = 0.5;
            }
            if (g.hasLanded) {
                g.landTimer -= dt;
                const leadIn = audio.getGrenadeLeadInTime("HEGRENADE");
                if (!g.soundTriggered && g.landTimer <= leadIn) {
                    g.soundTriggered = true;
                    audio.playGrenadeSequence("HEGRENADE", g.x, g.y);
                }
                if (g.landTimer <= 0) {
                    detonateHEGrenade(g);
                    world.grenades.splice(i, 1);
                }
            }
        } else if (g.type === "FLASH") {
            g.fuse -= dt;
            const leadIn = audio.getGrenadeLeadInTime("FLASH");
            if (!g.soundTriggered && g.fuse <= leadIn) {
                g.soundTriggered = true;
                audio.playGrenadeSequence("FLASH", g.x, g.y);
            }
            if (g.fuse <= 0) {
                detonateFlashbang(g);
                world.grenades.splice(i, 1);
            }
        } else if (g.type === "SMOKE") {
            g.fuse -= dt;
            const leadIn = audio.getGrenadeLeadInTime("SMOKE");
            if (!g.soundTriggered && g.fuse <= leadIn) {
                g.soundTriggered = true;
                audio.playGrenadeSequence("SMOKE", g.x, g.y);
            }
            if (g.fuse <= 0) {
                detonateSmokeGrenade(g);
                world.grenades.splice(i, 1);
            }
        } else if (g.type === "MOLOTOV") {
            g.fuse -= dt;
            const leadIn = audio.getGrenadeLeadInTime("MOLOTOV");
            if (!g.hasLanded && (currentSpeed < 35 || g.fuse <= leadIn)) {
                g.hasLanded = true;
                g.landTimer = leadIn;
                if (!g.soundTriggered) {
                    g.soundTriggered = true;
                    audio.playGrenadeSequence("MOLOTOV", g.x, g.y);
                }
            }
            if (g.hasLanded) {
                g.landTimer -= dt;
                if (g.landTimer <= 0) {
                    detonateMolotov(g);
                    world.grenades.splice(i, 1);
                }
            }
        }
    }

    // Process fire damage and extinguish timers (strictly wall-clipped)
    for (let i = world.firePatches.length - 1; i >= 0; i--) {
        const fire = world.firePatches[i];
        fire.life -= dt;
        fire.damageTimer += dt;

        if (world.particles.length < 130 && rnd() < 0.40) {
            const pAng = rnd() * Math.PI * 2;
            const pDist = Math.sqrt(rnd()) * fire.radius * 0.96;
            const px = fire.x + Math.cos(pAng) * pDist;
            const py = fire.y + Math.sin(pAng) * pDist;
            if (isPointInFire(px, py, fire)) {
                world.particles.push({
                    x: px,
                    y: py,
                    vx: (rnd() - 0.5) * 35,
                    vy: -rnd() * 75,
                    color: fire.isPrimeUtility ? (rnd() < 0.5 ? '#facc15' : '#f97316') : (rnd() < 0.5 ? '#f97316' : '#ef4444'),
                    size: rnd() * 6 + 3,
                    life: 0.35
                });
            }
        }

        if (fire.damageTimer >= 0.2) {
            fire.damageTimer = 0;
            const maxReach = (fire.radius || 155) + 24;
            const fireDmg = fire.damagePerTick || 8;
            const fireClones = getAllActiveClones();
            const fireTargets = fireClones.length > 0 ? [...world.allCharacters, ...fireClones] : world.allCharacters;

            for (let j = 0; j < fireTargets.length; j++) {
                const ent = fireTargets[j];
                if (!ent || ent.isDead) continue;
                if (Math.abs(ent.x - fire.x) > maxReach || Math.abs(ent.y - fire.y) > maxReach) continue;
                if (isPointInFire(ent.x, ent.y, fire)) {
                    const killed = ent.takeDamage(fireDmg, fire.owner, false, "MOLOTOV", WEAPONS.MOLOTOV);
                    if (!ent.isApocalypseClone) {
                        const effectiveDmg = ent._lastActualDamageDealt ?? fireDmg;
                        if (fire.isPrimeUtility && fire.owner && (fire.owner.isBot || fire.owner === world.player) && ent.team !== fire.owner.team) {
                            recordApocalypseAbilityEvent(fire.owner, 'PRIME_UTIL_IMPACT', {
                                score: killed ? 0.45 : 0.16
                            });
                        }
                        recordSmokeHitFollowup(fire.owner, ent);
                        onEvoCombatHit(fire.owner, ent, effectiveDmg, killed, false, "MOLOTOV");
                        if (killed && fire.owner && fire.owner.team !== ent.team) {
                            onApocalypseCombatKill(fire.owner, ent);
                            if (fire.owner === world.player || (ent === world.player && !isGoldApexBot(fire.owner))) {
                                triggerStreakKillShowcase(fire.owner, ent, false);
                            }
                        }
                    }
                }
            }
        }

        if (fire.life <= 0) {
            world.firePatches.splice(i, 1);
        }
    }

    for (let i = world.smokeClouds.length - 1; i >= 0; i--) {
        const cloud = world.smokeClouds[i];
        cloud.life -= dt;
        if (cloud.life <= 0) world.smokeClouds.splice(i, 1);
    }

    if (world.smokeFireSparks && world.smokeFireSparks.length > 0) {
        for (let i = world.smokeFireSparks.length - 1; i >= 0; i--) {
            const sp = world.smokeFireSparks[i];
            const shooterDead = Boolean(sp?.shooter && sp.shooter.isDead);
            const cloudGone = !sp?.cloud || sp.cloud.life <= 0.2 || !world.smokeClouds.includes(sp.cloud);
            if (!sp || world.gameTime < sp.firstShotTime || world.gameTime >= sp.expiresAt || shooterDead || cloudGone) {
                world.smokeFireSparks.splice(i, 1);
            }
        }
    }

    for (let i = world.shockwaves.length - 1; i >= 0; i--) {
        const sw = world.shockwaves[i];
        sw.radius += (sw.maxRadius - sw.radius) * 12 * dt;
        sw.alpha -= 1.8 * dt;
        if (sw.alpha <= 0) world.shockwaves.splice(i, 1);
    }
}

/* ==========================================================================
   BULLET BALLISTICS & PENETRATION
   ========================================================================== */
function getWallSurfaceImpact(b, nextX, nextY) {
    const dx = nextX - b.x;
    const dy = nextY - b.y;
    const stepDist = Math.hypot(dx, dy);
    if (stepDist < 0.001) {
        return { x: b.x, y: b.y, bounceAngle: Math.atan2(-dy, -dx) };
    }

    const bulletAngle = Math.atan2(dy, dx);
    const edgePt = getRayObstacleEndpoint(b.x, b.y, bulletAngle, stepDist);
    const dirX = dx / stepDist;
    const dirY = dy / stepDist;

    // Step 4px back off the wall face into open air so sparks pass LOS checks and aren't culled as inside-wall
    const surfX = edgePt.x - dirX * 4;
    const surfY = edgePt.y - dirY * 4;
    const col = getCollisionNormal(edgePt.x + dirX * 2, edgePt.y + dirY * 2, 4);
    const bounceAngle = (col.nx !== 0 || col.ny !== 0)
        ? Math.atan2(col.ny, col.nx)
        : Math.atan2(-dirY, -dirX);

    return { x: surfX, y: surfY, bounceAngle };
}

function checkBulletObstacleCollision(b, nextX, nextY) {
    const obstacleLists = [MAP.walls, MAP.crates || []];
    for (let l = 0; l < obstacleLists.length; l++) {
        const list = obstacleLists[l];
        for (let i = 0; i < list.length; i++) {
            const obs = list[i];
            if (!lineIntersectsRect(b.x, b.y, nextX, nextY, obs.x, obs.y, obs.w, obs.h)) continue;
            if (b.penetratedObstacles && b.penetratedObstacles.has(obs)) continue;

            if (obs.penetrable && b.piercingPower > 0) {
                if (b.penetratedObstacles) b.penetratedObstacles.add(obs);
                b.piercingPower--;
                b.damage *= 0.65;
                const impact = getWallSurfaceImpact(b, nextX, nextY);
                createSparkParticles(impact.x, impact.y, impact.bounceAngle, true);
                audio.playWallImpact(impact.x, impact.y, true);
            } else {
                return true;
            }
        }
    }
    return false;
}

function normalizeAngle(angle) {
    while (angle > Math.PI) angle -= Math.PI * 2;
    while (angle <= -Math.PI) angle += Math.PI * 2;
    return angle;
}

// Returns [tEntry, tExit] in [0, 1] for a segment intersecting a circle, or null
function rayCircleInterval(x0, y0, x1, y1, cx, cy, r) {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const fx = x0 - cx;
    const fy = y0 - cy;
    const a = dx * dx + dy * dy;
    const c = fx * fx + fy * fy - r * r;

    if (a < 1e-8) return c <= 0 ? [0, 0] : null;
    const b = 2 * (fx * dx + fy * dy);
    const disc = b * b - 4 * a * c;
    if (disc < 0) return null;

    const s = Math.sqrt(disc);
    const t0 = (-b - s) / (2 * a);
    const t1 = (-b + s) / (2 * a);
    if (t1 < 0 || t0 > 1) return null;
    return [Math.max(0, t0), Math.min(1, t1)];
}

// Earliest entry t in [0, 1] into torso: full torsoR across back/shoulders, chestRx depth in front
// so frontal shots hit the head (+14.5) first while side/back shots stop immediately on the body
function rayTorsoEntryT(x0, y0, x1, y1, cx, cy, angle, torsoR = 18.0, chestRx = 11.5) {
    const cosA = Math.cos(-angle);
    const sinA = Math.sin(-angle);
    const dx0 = x0 - cx;
    const dy0 = y0 - cy;
    const dx1 = x1 - cx;
    const dy1 = y1 - cy;

    const lx0 = dx0 * cosA - dy0 * sinA;
    const ly0 = dx0 * sinA + dy0 * cosA;
    const lx1 = dx1 * cosA - dy1 * sinA;
    const ly1 = dx1 * sinA + dy1 * cosA;
    const ldx = lx1 - lx0;

    let bestT = null;

    // 1. Back half (lx <= 0): full visual radius
    const backInt = rayCircleInterval(lx0, ly0, lx1, ly1, 0, 0, torsoR);
    if (backInt) {
        const [t0, t1] = backInt;
        let bt = null;
        if (Math.abs(ldx) < 1e-8) {
            if (lx0 <= 0) bt = t0;
        } else {
            const tx0 = -lx0 / ldx;
            if (ldx > 0) {
                if (t0 <= tx0) bt = t0;
            } else if (t1 >= tx0) {
                bt = Math.max(t0, tx0);
            }
        }
        if (bt !== null) bestT = bt;
    }

    // 2. Front half (lx >= 0): chest ellipse (lx / chestRx)^2 + (ly / torsoR)^2 <= 1
    const frontInt = rayCircleInterval(lx0 / chestRx, ly0 / torsoR, lx1 / chestRx, ly1 / torsoR, 0, 0, 1.0);
    if (frontInt) {
        const [t0, t1] = frontInt;
        let ft = null;
        if (Math.abs(ldx) < 1e-8) {
            if (lx0 >= 0) ft = t0;
        } else {
            const tx0 = -lx0 / ldx;
            if (ldx > 0) {
                if (t1 >= tx0) ft = Math.max(t0, tx0);
            } else if (t0 <= tx0) {
                ft = t0;
            }
        }
        if (ft !== null && (bestT === null || ft < bestT)) bestT = ft;
    }

    return bestT;
}

export function updateBullets(dt) {
    for (let i = world.bullets.length - 1; i >= 0; i--) {
        const b = world.bullets[i];
        b.life -= dt;

        if (b.life <= 0 || b.x < 0 || b.x > MAP.width || b.y < 0 || b.y > MAP.height) {
            world.bullets.splice(i, 1);
            continue;
        }

        // 獵人本能: auto-track bullets toward enemies inside vision range & LOS
        if (b.isHunterHoming) {
            const vRange = b.homingVisionRange || b.visionRange || FIXED_VISION_RANGE;
            const curAng = Math.atan2(b.vy, b.vx);
            let hTarget = b.homingTarget;
            const originX = b.startX ?? b.x;
            const originY = b.startY ?? b.y;
            const validExisting = hTarget &&
                !hTarget.isDead &&
                !hTarget.fadingOut &&
                Math.hypot(hTarget.x - originX, hTarget.y - originY) <= vRange &&
                !isInsideSmoke(originX, originY, 12) &&
                !isInsideSmoke(hTarget.x, hTarget.y, 12) &&
                getLineOfSight(originX, originY, hTarget.x, hTarget.y) &&
                getMapLineOfSight(b.x, b.y, hTarget.x, hTarget.y);

            if (!validExisting) {
                hTarget = findHunterHomingTarget(
                    b.owner,
                    b.startX ?? b.x,
                    b.startY ?? b.y,
                    curAng,
                    vRange,
                    b.homingHalfFov || FIXED_VISION_HALF_FOV
                );
                b.homingTarget = hTarget;
            }

            if (hTarget && getMapLineOfSight(b.x, b.y, hTarget.x, hTarget.y)) {
                const spd = Math.hypot(b.vx, b.vy);
                const desiredAng = Math.atan2(hTarget.y - b.y, hTarget.x - b.x);
                const delta = normalizeAngle(desiredAng - curAng);
                const maxTurn = 24.0 * dt;
                const nextAng = curAng + Math.max(-maxTurn, Math.min(maxTurn, delta));
                b.vx = Math.cos(nextAng) * spd;
                b.vy = Math.sin(nextAng) * spd;
            }
        }

        const nextX = b.x + b.vx * dt;
        const nextY = b.y + b.vy * dt;

        // Lingering AWP supersonic vapor trail
        if (b.isAWP && rnd() < 0.85) {
            world.particles.push({
                x: b.x + (nextX - b.x) * rnd(),
                y: b.y + (nextY - b.y) * rnd(),
                vx: (rnd() - 0.5) * 8,
                vy: (rnd() - 0.5) * 8,
                color: 'rgba(230, 235, 240, 0.4)',
                size: 2.2,
                life: 0.45,
                maxLife: 0.45,
                isSmoke: true
            });
        }

        // Near-miss bullet whiz -> geometric back-trace + immediate rear/flank awareness (once per bullet per bot)
        const enemies = b.owner.team === "CT" ? world.livingT : world.livingCT;
        for (let j = 0; j < enemies.length; j++) {
            const ent = enemies[j];
            if (!ent.isBot || ent.isDead) continue;
            if (b._whizNotified && b._whizNotified.has(ent.id)) continue;
            if (lineIntersectsCircle(b.x, b.y, nextX, nextY, ent.x, ent.y, 165) &&
                getMapLineOfSight(ent.x, ent.y, nextX, nextY)) {
                if (!b._whizNotified) b._whizNotified = new Set();
                b._whizNotified.add(ent.id);
                invokeBallisticImpact(b, nextX, nextY, false);
                const originX = b.startX !== undefined ? b.startX : b.owner.x;
                const originY = b.startY !== undefined ? b.startY : b.owner.y;
                const originAng = Math.atan2(originY - ent.y, originX - ent.x);
                if (getDifficultyConfig().allowRearSnap &&
                    !isInsideSmoke(originX, originY, 12) &&
                    getMapLineOfSight(ent.x, ent.y, originX, originY)) {
                    ent.rearBulletSweepTimer = 0.55;
                    ent.rearBulletTargetAngle = originAng;
                }
            }
        }

        // Check Wall & Crate Collisions / Penetration
        if (checkBulletObstacleCollision(b, nextX, nextY)) {
            const impact = getWallSurfaceImpact(b, nextX, nextY);
            createSparkParticles(impact.x, impact.y, impact.bounceAngle, false);
            audio.playWallImpact(impact.x, impact.y, false);
            invokeBallisticImpact(b, impact.x, impact.y, false);
            world.bullets.splice(i, 1);
            continue;
        }

        // Check First-Contact Target Hitboxes (earliest surface along segment wins immediately)
        const baseTargets = b.owner.team === "CT" ? world.livingT : world.livingCT;
        const cloneTargets = getActiveEnemyClones(b.owner.team);
        const targets = cloneTargets.length > 0 ? [...baseTargets, ...cloneTargets] : baseTargets;
        let earliestHit = null;

        for (let tIdx = 0; tIdx < targets.length; tIdx++) {
            const target = targets[tIdx];
            if (!target || target.isDead) continue;

            const head = target.getHeadHitbox();
            const torso = target.getTorsoHitbox();

            const headInt = rayCircleInterval(b.x, b.y, nextX, nextY, head.x, head.y, head.radius);
            const tHead = headInt ? headInt[0] : null;
            const tTorso = rayTorsoEntryT(b.x, b.y, nextX, nextY, torso.x, torso.y, target.angle || 0, torso.radius, 11.5);

            if (tHead === null && tTorso === null) continue;

            let hitT;
            let isHeadshot;
            if (tHead !== null && (tTorso === null || tHead <= tTorso)) {
                hitT = tHead;
                isHeadshot = true;
            } else {
                hitT = tTorso;
                isHeadshot = false;
            }

            if (!earliestHit || hitT < earliestHit.t) {
                earliestHit = { target, t: hitT, isHeadshot };
            }
        }

        if (earliestHit) {
            const { target, t } = earliestHit;
            // 獵人本能 suppresses headshot bonus (body damage only)
            const suppressHeadshot = Boolean(b.noHeadshot || (b.owner && world.gameTime < (b.owner.hunterInstinctUntil || 0)));
            const isHeadshot = suppressHeadshot ? false : earliestHit.isHeadshot;
            const hitX = b.x + (nextX - b.x) * t;
            const hitY = b.y + (nextY - b.y) * t;
            let finalDmg = b.damage;

            if (!b.isAWP && b.startX !== undefined && b.startY !== undefined) {
                const travelDist = Math.hypot(hitX - b.startX, hitY - b.startY);
                const vRange = b.visionRange || FIXED_VISION_RANGE;
                if (travelDist > vRange) {
                    const excessDist = travelDist - vRange;
                    const rate = isHeadshot ? 0.054 : 0.012;
                    const maxReduction = isHeadshot ? 0.90 : 0.90;
                    const reduction = Math.min(maxReduction, excessDist * rate);
                    finalDmg *= (1 - reduction);
                }
            }

            const bulletWepStats = {
                hsMult: b.hsMult,
                armorPen: b.armorPen,
                helmetPen: b.helmetPen,
                category: b.isAWP ? "sniper" : (WEAPONS[b.weaponKey]?.category || "rifle")
            };
            const killed = target.takeDamage(finalDmg, b.owner, isHeadshot, b.weaponName, bulletWepStats);
            if (!target.isApocalypseClone) {
                const effectiveDmg = target._lastActualDamageDealt ?? finalDmg;
                recordSmokeHitFollowup(b.owner, target);
                onEvoCombatHit(b.owner, target, effectiveDmg, killed, isHeadshot, b.weaponKey);

                if (killed && b.owner.team !== target.team) {
                    onApocalypseCombatKill(b.owner, target);
                    if (b.owner === world.player || (target === world.player && !isGoldApexBot(b.owner))) {
                        triggerStreakKillShowcase(b.owner, target, isHeadshot);
                    }
                }
            }
            world.bullets.splice(i, 1);
            continue;
        }

        b.x = nextX;
        b.y = nextY;
    }
}
