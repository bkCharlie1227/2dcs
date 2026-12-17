/* ==========================================================================
   天啟 (APOCALYPSE) ABILITY RUNTIME, CLONE AI & VISUAL OVERLAYS
   ========================================================================== */
   import {
    world,
    matchState,
    c4State,
    mouse,
    TORSO_RADIUS,
    HEAD_RADIUS,
    HEAD_OFFSET,
    APOCALYPSE_ABILITIES,
    APOCALYPSE_ABILITY_ORDER,
    APOCALYPSE_ABILITY_META,
    APOCALYPSE_CAST_GAP_SEC,
    apocalypseState,
    isApocalypseMode,
    getApocalypseLevel,
    getPlayerEquippedAbilities,
    getActivePlayerAbilityKey,
    cyclePlayerActiveAbility,
    rnd,
    normalizeAngle,
    audio,
    getEquippedSkinId
} from './state.js';
import {
    checkWallCollision,
    getMapLineOfSight,
    getLineOfSight,
    hasBodyClearance,
    hasThickWallBetween,
    isInsideSmoke,
    isPointInFire,
    isPointVisibleToTeam
} from './js-map-physics/map-physics.js';
import { WEAPONS } from './combat-match/weapon-behavior.js';
import {
    syncSixthSenseIntel,
    scanApocalypseCloneSensors
} from './bot/bot-sensor.js';
import {
    getBotApocalypseAbilityKey,
    getBotApocalypseStance,
    selectBotApocalypseDecision,
    selectBotPrimeUtilityDecision,
    recordApocalypseBaselineHoldout,
    getApocalypseBaselineSamples,
    onEvoApocalypseAbilityCast,
    recordApocalypseAbilityEvent,
    selectBotApocalypseCounterGene,
    onEvoApocalypseCounterStart,
    selectBotCounterAbilityChoice,
    isEntityUnspottedForSixthSense,
    selectBotUnspottedSixthSensePlay,
    onEvoUnspottedSixthSensePlayStart,
    isGoldApexBot
} from './bot/bot-evolution.js';

let nextCloneId = 9000;

function playApocalypseCastSound(abilityKey) {
    if (!audio || audio.muted) return;
    audio.init();
    if (!audio.ctx) return;
    const sfxScale = audio.getEffectiveSfxGain ? audio.getEffectiveSfxGain() : 0.8;
    if (sfxScale <= 0.001) return;

    const freqMap = {
        SIXTH_SENSE: [520, 1040],
        ADRENALINE: [440, 880],
        PRIME_UTILITY: [660, 990],
        SHADOW_CLONE: [360, 540],
        HUNTER_INSTINCT: [780, 1240]
    };
    const [f1, f2] = freqMap[abilityKey] || [520, 960];
    const now = audio.ctx.currentTime;

    [f1, f2].forEach((freq, idx) => {
        const osc = audio.ctx.createOscillator();
        const gain = audio.ctx.createGain();
        osc.type = idx === 0 ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.06);
        osc.frequency.exponentialRampToValueAtTime(freq * 1.18, now + idx * 0.06 + 0.16);
        gain.gain.setValueAtTime(0.24 * sfxScale, now + idx * 0.06);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.06 + 0.18);
        osc.connect(gain);
        gain.connect(audio.ctx.destination);
        osc.start(now + idx * 0.06);
        osc.stop(now + idx * 0.06 + 0.19);
    });
}

const APOCALYPSE_KILL_GRACE_SEC = 3.0;

function setPlayerAbilityKillWindow(abilityKey, expiresAt) {
    if (!abilityKey || !Number.isFinite(expiresAt)) return;
    if (!apocalypseState.playerAbilityKillWindowUntil) {
        apocalypseState.playerAbilityKillWindowUntil = {};
    }
    const targetUntil = expiresAt + APOCALYPSE_KILL_GRACE_SEC;
    apocalypseState.playerAbilityKillWindowUntil[abilityKey] = Math.max(
        apocalypseState.playerAbilityKillWindowUntil[abilityKey] || 0,
        targetUntil
    );
}

export function enforceHunterAWPCap(entity, now = world.gameTime) {
    if (!entity || (entity.hunterInstinctUntil || 0) <= now) return;
    if (entity.getEquippedKey?.() !== "AWP") return;

    const awpDur = APOCALYPSE_ABILITY_META.HUNTER_INSTINCT.awpDuration ?? 0.5;
    const awpCap = (entity.hunterInstinctCastAt || now) + awpDur;
    if (entity.hunterInstinctUntil > awpCap) {
        entity.hunterInstinctUntil = awpCap;
        if (entity === world.player && apocalypseState.playerAbilityKillWindowUntil) {
            apocalypseState.playerAbilityKillWindowUntil[APOCALYPSE_ABILITIES.HUNTER_INSTINCT] =
                Math.max(now, awpCap) + APOCALYPSE_KILL_GRACE_SEC;
        }
    }
    if (entity.hunterInstinctUntil <= now) {
        entity.hunterInstinctUntil = 0;
        entity.hunterInstinctCastAt = 0;
    }
}

/* ==========================================================================
   SHADOW CLONE ENTITY (100 HP / 100 ARMOR, MOVES, SHARES VISION, NO KILLS)
   ========================================================================== */
   function createShadowClone(owner, spawnX, spawnY, moveAngle) {
    const wepKey = owner.getEquippedKey ? owner.getEquippedKey() : (owner.primaryKey || owner.secondaryKey || "USP");
    const duration = APOCALYPSE_ABILITY_META.SHADOW_CLONE.duration ?? 3.0;
    const clonedSkins = owner.activeWeaponSkins ? { ...owner.activeWeaponSkins } : {};
    if (owner === world.player && wepKey && !clonedSkins[wepKey]) {
        const eqSkin = getEquippedSkinId(wepKey);
        if (eqSkin) clonedSkins[wepKey] = eqSkin;
    }

    return {
        id: ++nextCloneId,
        name: owner.name,
        team: owner.team,
        owner,
        isBot: true,
        isApocalypseClone: true,
        archetype: owner.archetype || "ANCHOR",
        x: spawnX,
        y: spawnY,
        vx: 0,
        vy: 0,
        radius: TORSO_RADIUS,
        angle: moveAngle,
        moveAngle,
        health: 100,
        armor: 100,
        hasHelmet: true,
        hasC4: Boolean(owner.hasC4 && !c4State.isPlanted),
        isDead: false,
        fadingOut: false,
        fadeAlpha: 1.0,
        fadeDuration: 0.55,
        spawnTime: world.gameTime,
        expiresAt: world.gameTime + duration,
        blindTimer: 0,
        isMoving: true,
        isSilentWalking: false,
        isScoped: false,
        scopeLevel: 0,
        stanceProgress: owner.stanceProgress || 0,
        lastShotTime: -99,
        visionScanThrottle: 0,
        turnTimer: 0.45 + rnd() * 0.55,
        equippedKey: wepKey,
        activeWeaponSkins: clonedSkins,
        getEquippedKey() {
            return this.equippedKey || "USP";
        },
        getWeapon() {
            return WEAPONS[this.equippedKey] || WEAPONS.USP;
        },
        getTorsoHitbox() {
            return { x: this.x, y: this.y, radius: TORSO_RADIUS };
        },
        getHeadHitbox() {
            return {
                x: this.x + Math.cos(this.angle) * HEAD_OFFSET,
                y: this.y + Math.sin(this.angle) * HEAD_OFFSET,
                radius: HEAD_RADIUS
            };
        },
        takeDamage(amount, attacker, isHeadshot, weaponName = "", weaponStatsOverride = null) {
            if (this.isDead || this.fadingOut) return false;
            const wep = weaponStatsOverride || (attacker?.getWeapon ? attacker.getWeapon() : WEAPONS.AK47);
            let actualDmg = amount;
            if (isHeadshot) {
                actualDmg = amount * (wep.hsMult ?? 4.0);
                if (this.hasHelmet) {
                    actualDmg *= (wep.helmetPen || 0.75);
                    if (this.armor > 0) this.armor = Math.max(0, this.armor - 20);
                }
            } else if (this.armor > 0) {
                const armorPen = wep.armorPen || 0.7;
                const absorbed = amount * (1 - armorPen);
                actualDmg = amount * armorPen;
                this.armor = Math.max(0, this.armor - absorbed * 0.8);
            }

            this.health -= actualDmg;

            if ((owner?.isBot || owner === world.player) && attacker && attacker.team !== owner.team) {
                recordApocalypseAbilityEvent(owner, 'CLONE_BAITED_HIT', {
                    damage: actualDmg,
                    killed: this.health <= 0
                });
            }

            if (attacker === world.player) {
                if (isHeadshot) audio.playHeadshotDing();
                else audio.playHitTick();
                if (Number.isFinite(mouse.worldX) && Number.isFinite(mouse.worldY)) {
                    world.hitmarkers.push({ x: mouse.worldX, y: mouse.worldY, life: 0.25, isHeadshot: Boolean(isHeadshot) });
                }
            }

            // Gradual fade-out on death; NEVER awards kills, deaths, money, or killfeed credit
            if (this.health <= 0) {
                this.health = 0;
                this.fadingOut = true;
                this.fadeStartTime = world.gameTime;
                for (let p = 0; p < 6; p++) {
                    if (world.particles.length >= 135) break;
                    world.particles.push({
                        x: this.x,
                        y: this.y,
                        vx: (rnd() - 0.5) * 90,
                        vy: (rnd() - 0.5) * 90,
                        color: "rgba(192, 132, 252, 0.75)",
                        size: 3 + rnd() * 3,
                        life: 0.4,
                        maxLife: 0.4,
                        isSmoke: true
                    });
                }
                return true;
            }
            return false;
        }
    };
}

function spawnTwoShadowClones(caster, stance = "BAIT_CROSSFIRE") {
    const baseAng = caster.angle || 0;
    const offsets = [Math.PI / 2, -Math.PI / 2];
    const spreadAngles = stance === "FLANK_DECOY"
        ? [1.05, -1.05]
        : (stance === "ESCAPE_SCREEN" ? [0.15, -0.15] : [0.35, -0.35]);

    for (let i = 0; i < offsets.length; i++) {
        const sideAng = normalizeAngle(baseAng + offsets[i]);
        let sx = caster.x;
        let sy = caster.y;

        for (const dist of [46, 34, 24]) {
            const cx = caster.x + Math.cos(sideAng) * dist;
            const cy = caster.y + Math.sin(sideAng) * dist;
            if (!checkWallCollision(cx, cy, TORSO_RADIUS + 2) &&
                getMapLineOfSight(caster.x, caster.y, cx, cy)) {
                sx = cx;
                sy = cy;
                break;
            }
        }

        const roamAng = normalizeAngle(baseAng + spreadAngles[i]);
        apocalypseState.clones.push(createShadowClone(caster, sx, sy, roamAng));
    }
}
function findOpenCloneAngle(cl) {
    const base = cl.moveAngle || 0;
    for (let k = 1; k <= 8; k++) {
        const cand = normalizeAngle(base + (k % 2 === 0 ? 1 : -1) * Math.ceil(k / 2) * (Math.PI / 4));
        if (!checkWallCollision(cl.x + Math.cos(cand) * 28, cl.y + Math.sin(cand) * 28, cl.radius + 2)) {
            return cand;
        }
    }
    return normalizeAngle(base + Math.PI);
}

function playAbilitySwitchTick() {
    if (!audio || audio.muted) return;
    audio.init();
    if (!audio.ctx) return;
    const sfxScale = audio.getEffectiveSfxGain ? audio.getEffectiveSfxGain() : 0.8;
    if (sfxScale <= 0.001) return;

    const now = audio.ctx.currentTime;
    const osc = audio.ctx.createOscillator();
    const gain = audio.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(860, now);
    osc.frequency.exponentialRampToValueAtTime(1240, now + 0.045);
    gain.gain.setValueAtTime(0.14 * sfxScale, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
    osc.connect(gain);
    gain.connect(audio.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.055);
}

// Gives every bot its 1 preset title ability + (level - 1) random distinct extra abilities (max 5)
export function ensureBotApocalypseAbilities(bot) {
    if (!bot || !bot.isBot) return [];
    const curRound = matchState.roundNumber || 1;
    const targetCount = getApocalypseLevel();

    if (Array.isArray(bot.apocalypseAbilities) &&
        bot._apocLoadoutRound === curRound &&
        bot.apocalypseAbilities.length === targetCount) {
        return bot.apocalypseAbilities;
    }

    const presetKey = getBotApocalypseAbilityKey(bot) || APOCALYPSE_ABILITIES.HUNTER_INSTINCT;
    const loadout = [presetKey];

    if (targetCount > 1) {
        const pool = APOCALYPSE_ABILITY_ORDER.filter(k => k !== presetKey);
        for (let i = pool.length - 1; i > 0; i--) {
            const j = Math.floor(rnd() * (i + 1));
            [pool[i], pool[j]] = [pool[j], pool[i]];
        }
        for (let i = 0; i < pool.length && loadout.length < targetCount; i++) {
            loadout.push(pool[i]);
        }
    }

    bot.apocalypseAbilities = loadout;
    bot._apocLoadoutRound = curRound;
    if (!bot.apocalypseUsedAbilities) bot.apocalypseUsedAbilities = {};
    return loadout;
}

/* ==========================================================================
   ABILITY ACTIVATION (PLAYER SPACEBAR, [F] CYCLE, 5s GAP & BOT CAST)
   ========================================================================== */
   function classifyApocalypseTimingCategory(entity, ctx = null, now = world.gameTime) {
    const myAlive = (entity.team === "CT" ? world.livingCT : world.livingT).length;
    const elapsed = Math.max(0, 115 - (matchState.roundTimer || 0));
    const recentlyHit = Boolean(entity.lastHitBy && !entity.lastHitBy.isDead && (now - (entity.lastHitTime || -99)) < 1.5);

    if (c4State.isPlanted && (c4State.isBeingDefused || (c4State.timer || 99) <= 15.0)) {
        return 'DEFUSE_CONTEST';
    }
    if (myAlive <= 1 || ((entity.health || 100) <= 55 && (ctx?.inContact || recentlyHit))) {
        return 'CLUTCH_CRISIS';
    }
    if (c4State.isPlanted) {
        return 'POST_PLANT';
    }
    if (elapsed <= 14.0 && !ctx?.visualTarget && !recentlyHit) {
        return 'OPENING_CHECK';
    }
    if (ctx?.visualTarget || recentlyHit) {
        return 'ANGLE_AGGRO';
    }
    return 'PRE_PLANT_EXEC';
}

function classifyPlayerAbilityContext(player, now) {
    const enemies = player.team === "CT" ? (world.livingT || []) : (world.livingCT || []);
    const myAlive = (player.team === "CT" ? world.livingCT : world.livingT).length;
    const visualTarget = enemies.find(e =>
        e && !e.isDead && Math.hypot(e.x - player.x, e.y - player.y) <= 680 &&
        getLineOfSight(player.x, player.y, e.x, e.y)
    ) || null;
    const recentlyHit = Boolean(player.lastHitBy && !player.lastHitBy.isDead && (now - (player.lastHitTime || -99)) < 1.5);
    const facingSmoke = isInsideSmoke(player.x, player.y, 16) || (world.smokeClouds || []).some(c =>
        c && c.life > 0.6 && Math.hypot(c.x - player.x, c.y - player.y) <= (c.radius + 260)
    );
    const inContact = Boolean(visualTarget || recentlyHit || facingSmoke);
    const timingCategory = classifyApocalypseTimingCategory(player, { visualTarget, inContact }, now);

    let situation = 'MID_ROUND_INFO';
    if (c4State.isPlanted) situation = 'RETAKE_OBJECTIVE';
    else if (recentlyHit || (player.health || 100) <= 55 || myAlive < enemies.length) situation = 'OUTNUMBERED_PRESSURE';
    else if (facingSmoke) situation = 'COUNTER_UTILITY';
    else if (visualTarget) situation = 'OPEN_DUEL';
    else if (player.team === 'CT') situation = 'SITE_HOLD';
    else situation = 'SITE_ATTACK';

    const enemyCue = detectObservableEnemyAbilityThreat(player, now);
    const counteredEnemyAbility = enemyCue?.enemyAbility || null;
    if (counteredEnemyAbility) situation = 'COUNTER_ABILITY';
    return { situation, timingCategory, visualTarget, inContact, counteredEnemyAbility };
}

function commitAbilityUsageAndCooldown(caster, abilityKey, now) {
    const isPractice = world.gameMode === "PRACTICE";
    const gap = isPractice ? 0.5 : APOCALYPSE_CAST_GAP_SEC;
    caster.apocalypseCooldownUntil = Math.max(caster.apocalypseCooldownUntil || 0, now + gap);

    if (!isPractice) {
        if (!caster.apocalypseUsedAbilities) caster.apocalypseUsedAbilities = {};
        caster.apocalypseUsedAbilities[abilityKey] = true;

        const entKey = caster === world.player ? 'PLAYER' : caster.id;
        if (!Array.isArray(apocalypseState.usedByEntityId[entKey])) {
            apocalypseState.usedByEntityId[entKey] = [];
        }
        apocalypseState.usedByEntityId[entKey].push(abilityKey);

        if (caster === world.player) {
            if (!apocalypseState.playerUsedAbilities.includes(abilityKey)) {
                apocalypseState.playerUsedAbilities.push(abilityKey);
            }
            const equipped = getPlayerEquippedAbilities();
            const allSpent = equipped.every(k => Boolean(caster.apocalypseUsedAbilities[k]));
            caster.apocalypseUsedThisRound = allSpent;
            apocalypseState.playerUsedThisRound = allSpent;
            if (!allSpent) {
                cyclePlayerActiveAbility(true);
            }
        } else {
            const botList = ensureBotApocalypseAbilities(caster);
            caster.apocalypseUsedThisRound = botList.every(k => Boolean(caster.apocalypseUsedAbilities[k]));
        }
    }
}

const PRIME_UTILITY_HOLD_SEC = 10.0;
export const APOCALYPSE_ROUND_START_LOCK_SEC = 5.0;

export function getApocalypseRoundLockRemaining() {
    if (world.gameMode === "PRACTICE") return 0;
    if (matchState.roundPhase === "BUY_TIME") return APOCALYPSE_ROUND_START_LOCK_SEC;
    if (matchState.roundPhase !== "COMBAT") return 0;
    const elapsed = Math.max(0, 115 - (matchState.roundTimer ?? 115));
    return Math.max(0, APOCALYPSE_ROUND_START_LOCK_SEC - elapsed);
}

export function hasAnyUtility(entity) {
    if (!entity) return false;
    return Boolean(entity.hasHE || entity.hasSmoke || entity.hasFlash || (entity.flashCount || 0) > 0 || entity.hasMolotov);
}

// Consumes 花樣年華 & starts the 5s cooldown ONLY when a grenade is actually thrown
export function consumePrimeUtilityOnThrow(caster, thrownKey) {
    if (!isApocalypseMode() || !caster || caster.isApocalypseClone) return false;
    const now = world.gameTime;
    const meta = APOCALYPSE_ABILITY_META[APOCALYPSE_ABILITIES.PRIME_UTILITY];

    caster.primeUtilityCharged = false;
    caster.primeUtilityUntil = 0;
    commitAbilityUsageAndCooldown(caster, APOCALYPSE_ABILITIES.PRIME_UTILITY, now);
    caster.apocalypseActivePopup = {
        abilityKey: APOCALYPSE_ABILITIES.PRIME_UTILITY,
        name: meta?.name || "花樣年華",
        color: meta?.color || "#facc15",
        startTime: now,
        duration: 1.4
    };

    if (caster.isBot) {
        const metaRec = caster._pendingPrimeDecision || null;
        caster._pendingPrimeDecision = null;
        const ctx = buildBotApocalypseContext(caster, now);
        const sit = metaRec?.situation || ctx.activeSituations[0] || 'SITE_ATTACK';
        const tCat = metaRec?.timingCategory || ctx.timingCategory || 'PRE_PLANT_EXEC';
        onEvoApocalypseAbilityCast(caster, APOCALYPSE_ABILITIES.PRIME_UTILITY, sit, metaRec?.stanceObj || null, tCat, thrownKey);
    } else if (caster === world.player) {
        setPlayerAbilityKillWindow(APOCALYPSE_ABILITIES.PRIME_UTILITY, now);
        const pCtx = classifyPlayerAbilityContext(caster, now);
        onEvoApocalypseAbilityCast(caster, APOCALYPSE_ABILITIES.PRIME_UTILITY, pCtx.situation, null, pCtx.timingCategory, thrownKey, pCtx.counteredEnemyAbility);
    }
    return true;
}

// Called right before a bot throws a grenade: learns whether to empower HE (Kill), Molotov (Control), Smoke (Vision) or Flash (Entry)
export function maybeAutoArmBotPrimeUtility(bot, thrownKey) {
    if (world.gameMode === "PRACTICE" || !isApocalypseMode() || !bot || !bot.isBot || bot.isDead) return false;
    if (matchState.roundPhase !== "COMBAT" || bot.primeUtilityCharged || !hasAnyUtility(bot)) return false;
    if (getApocalypseRoundLockRemaining() > 0) return false;

    const now = world.gameTime;
    if ((bot.apocalypseCooldownUntil || 0) > now) return false;

    const abilities = ensureBotApocalypseAbilities(bot);
    if (!abilities.includes(APOCALYPSE_ABILITIES.PRIME_UTILITY)) return false;
    if (bot.apocalypseUsedAbilities?.[APOCALYPSE_ABILITIES.PRIME_UTILITY]) return false;

    const ctx = buildBotApocalypseContext(bot, now);
    const decision = selectBotPrimeUtilityDecision(bot, thrownKey, ctx);
    if (!decision) return false;

    bot.primeUtilityCharged = true;
    bot.primeUtilityUntil = now + PRIME_UTILITY_HOLD_SEC;
    bot._pendingPrimeDecision = decision;
    playApocalypseCastSound(APOCALYPSE_ABILITIES.PRIME_UTILITY);
    return true;
}

export function activateApocalypseAbility(caster, abilityKey, triggerReason = "MANUAL", stanceObj = null, timingCategory = null) {
    if (!isApocalypseMode() || !caster || caster.isDead || caster.isApocalypseClone) return false;
    if (matchState.roundPhase !== "COMBAT" || getApocalypseRoundLockRemaining() > 0) return false;

    const now = world.gameTime;
    if (!caster.apocalypseUsedAbilities) caster.apocalypseUsedAbilities = {};
    if (caster.apocalypseUsedAbilities[abilityKey]) return false;

    const meta = APOCALYPSE_ABILITY_META[abilityKey];
    if (!meta) return false;

    // 花樣年華: only enabled when owning utility; 10s charge window; NO 5s cooldown or consumption until actually thrown
    if (abilityKey === APOCALYPSE_ABILITIES.PRIME_UTILITY) {
        if (caster.primeUtilityCharged) {
            caster.primeUtilityCharged = false;
            caster.primeUtilityUntil = 0;
            if (caster.apocalypseActivePopup?.abilityKey === APOCALYPSE_ABILITIES.PRIME_UTILITY) {
                caster.apocalypseActivePopup = null;
            }
            playAbilitySwitchTick();
            return true;
        }
        if (!hasAnyUtility(caster)) return false;
        if ((caster.apocalypseCooldownUntil || 0) > now) return false;
        caster.primeUtilityCharged = true;
        caster.primeUtilityUntil = now + PRIME_UTILITY_HOLD_SEC;
        caster.apocalypseActivePopup = {
            abilityKey,
            name: meta.name,
            color: meta.color,
            startTime: now
        };
        playApocalypseCastSound(abilityKey);
        return true;
    }

    // 5-second global post-cast gap before this character can cast another ability
    if ((caster.apocalypseCooldownUntil || 0) > now) return false;

    commitAbilityUsageAndCooldown(caster, abilityKey, now);

    caster.apocalypseActivePopup = {
        abilityKey,
        name: meta.name,
        color: meta.color,
        startTime: now
    };

    if (abilityKey === APOCALYPSE_ABILITIES.SIXTH_SENSE) {
        const dur = meta.duration ?? 3.0;
        apocalypseState.sixthSenseUntilByTeam[caster.team] = Math.max(
            apocalypseState.sixthSenseUntilByTeam[caster.team] || 0,
            now + dur
        );
        caster.sixthSenseCastUntil = now + dur;
        if (caster === world.player) setPlayerAbilityKillWindow(abilityKey, now + dur);
        syncSixthSenseIntel(caster.team);
    } else if (abilityKey === APOCALYPSE_ABILITIES.ADRENALINE) {
        const dur = meta.duration ?? 2.0;
        caster.adrenalineUntil = now + dur;
        if (caster === world.player) setPlayerAbilityKillWindow(abilityKey, caster.adrenalineUntil);
    } else if (abilityKey === APOCALYPSE_ABILITIES.SHADOW_CLONE) {
        const cloneStance = stanceObj?.stance || "BAIT_CROSSFIRE";
        spawnTwoShadowClones(caster, cloneStance);
        if (caster === world.player) {
            caster._apocClonesActive = true;
            setPlayerAbilityKillWindow(abilityKey, now + (meta.duration ?? 3.0));
        }
    } else if (abilityKey === APOCALYPSE_ABILITIES.HUNTER_INSTINCT) {
        const isAWP = caster.getEquippedKey?.() === "AWP";
        const dur = isAWP ? (meta.awpDuration ?? 0.5) : (meta.duration ?? 1.0);
        caster.hunterInstinctCastAt = now;
        caster.hunterInstinctUntil = now + dur;
        if (caster === world.player) {
            caster._apocHunterWasActive = true;
            setPlayerAbilityKillWindow(abilityKey, caster.hunterInstinctUntil);
        }
    }

    if (caster.isBot) {
        caster._apocActiveStance = stanceObj?.stance || null;
        if (abilityKey === APOCALYPSE_ABILITIES.ADRENALINE) {
            caster._adrenalineCastInHazard = Boolean(
                (caster.health || 100) <= 55 ||
                world.firePatches.some(f => f.life > 0.35 && isPointInFire(caster.x, caster.y, f, caster.radius + 20))
            );
        }
        const resolvedTiming = timingCategory || classifyApocalypseTimingCategory(caster, null, now);
        onEvoApocalypseAbilityCast(caster, abilityKey, triggerReason, stanceObj, resolvedTiming, null);
    } else if (caster === world.player) {
        const pCtx = classifyPlayerAbilityContext(caster, now);
        onEvoApocalypseAbilityCast(caster, abilityKey, pCtx.situation, null, pCtx.timingCategory, null, pCtx.counteredEnemyAbility);
    }
    playApocalypseCastSound(abilityKey);
    return true;
}

export function handlePlayerCycleApocalypseAbility() {
    if (!isApocalypseMode()) return null;
    const player = world.player;
    if (!player || player.isDead) return null;
    const equipped = getPlayerEquippedAbilities();
    if (equipped.length <= 1) return equipped[0] || null;

    const prevKey = getActivePlayerAbilityKey();
    const nextKey = cyclePlayerActiveAbility(true);
    if (nextKey !== prevKey) {
        playAbilitySwitchTick();
    }
    return nextKey;
}

export function tryActivatePlayerApocalypseAbility() {
    if (!isApocalypseMode()) return false;
    const player = world.player;
    if (!player || player.isDead || matchState.roundPhase !== "COMBAT") return false;
    if (getApocalypseRoundLockRemaining() > 0) return false;

    const used = player.apocalypseUsedAbilities || {};
    let activeKey = getActivePlayerAbilityKey();
    if (used[activeKey]) {
        activeKey = cyclePlayerActiveAbility(true);
        if (used[activeKey]) return false;
    }

    // Allow toggling 花樣年華 OFF even during cooldown; otherwise enforce 5s gap
    const disarmingPrime = activeKey === APOCALYPSE_ABILITIES.PRIME_UTILITY && player.primeUtilityCharged;
    if (!disarmingPrime && (player.apocalypseCooldownUntil || 0) > world.gameTime) return false;

    return activateApocalypseAbility(player, activeKey, "PLAYER_SPACE");
}

function buildBotApocalypseContext(bot, now) {
    const enemyTeam = bot.team === "CT" ? "T" : "CT";
    const myAlive = (bot.team === "CT" ? world.livingCT : world.livingT).length;
    const enemyAlive = (bot.team === "CT" ? world.livingT : world.livingCT).length;

    const visualTarget = (bot.targetEnemy && !bot.targetEnemy.isDead)
        ? bot.targetEnemy
        : ((bot.cachedPriorityEnemy && !bot.cachedPriorityEnemy.isDead) ? bot.cachedPriorityEnemy : null);
    const visualDist = visualTarget ? Math.hypot(visualTarget.x - bot.x, visualTarget.y - bot.y) : Infinity;
    const recentlyHit = Boolean(bot.lastHitBy && !bot.lastHitBy.isDead && (now - (bot.lastHitTime || -99)) < 1.35);
    const urgentAudio = Boolean(
        bot.lastHeardSound &&
        (now - bot.lastHeardSound.time) < 1.5 &&
        Math.hypot(bot.lastHeardSound.x - bot.x, bot.lastHeardSound.y - bot.y) < 420
    );
    const inContact = Boolean(visualTarget || recentlyHit || urgentAudio);

    // Fair observable counter-utility cues (enemy smoke blocking lane, inside smoke, or nearby enemy fire)
    const nearEnemyFire = world.firePatches.some(f =>
        f && f.life > 0.45 && f.owner && f.owner.team !== bot.team &&
        Math.hypot(f.x - bot.x, f.y - bot.y) <= (f.radius + 115) &&
        getMapLineOfSight(bot.x, bot.y, f.x, f.y)
    );
    const facingSmokeObstacle = Boolean(
        bot.activeBlockingSmoke ||
        bot.cachedSmokeEnemyTarget ||
        isInsideSmoke(bot.x, bot.y, 14)
    );

    // Fair observable counter-ability cues (enemy Sixth Sense broadcast, visible enemy clones, or visible enemy aura)
    const enemySixthSenseAlert = (apocalypseState.sixthSenseUntilByTeam?.[enemyTeam] || 0) > now;
    const seesEnemyBuffed = Boolean(
        visualTarget &&
        ((visualTarget.adrenalineUntil || 0) > now || (visualTarget.hunterInstinctUntil || 0) > now || visualTarget.primeUtilityCharged)
    );
    const seesEnemyClone = !isInsideSmoke(bot.x, bot.y, 10) && (apocalypseState.clones || []).some(cl =>
        cl && !cl.isDead && !cl.fadingOut && cl.team !== bot.team &&
        !isInsideSmoke(cl.x, cl.y, 10) &&
        Math.hypot(cl.x - bot.x, cl.y - bot.y) <= 500 &&
        getLineOfSight(bot.x, bot.y, cl.x, cl.y)
    );

    const activeSituations = [];
    if (visualTarget) activeSituations.push('OPEN_DUEL');
    if (recentlyHit || (bot.health || 100) <= 58 || (inContact && myAlive < enemyAlive)) {
        activeSituations.push('OUTNUMBERED_PRESSURE');
    }
    if (nearEnemyFire || facingSmokeObstacle) {
        activeSituations.push('COUNTER_UTILITY');
    }
    if (enemySixthSenseAlert || seesEnemyBuffed || seesEnemyClone) {
        activeSituations.push('COUNTER_ABILITY');
    }
    const callerRole = bot.team === "CT"
        ? (world.ctCallerState?.round === matchState.roundNumber ? world.ctCallerState.directives?.[bot.id]?.role : null)
        : (world.tCallerState?.round === matchState.roundNumber ? world.tCallerState.directives?.[bot.id]?.role : null);

    if (callerRole === "FALL_BACK_WAIT" && !activeSituations.includes('OUTNUMBERED_PRESSURE')) {
        activeSituations.push('OUTNUMBERED_PRESSURE');
    }
    if (c4State.isPlanted && (bot.team === "CT" || c4State.isBeingDefused || callerRole?.startsWith("DEFUSE_") || inContact)) {
        activeSituations.push('RETAKE_OBJECTIVE');
    }
    if (bot.isHoldingSiteGuard || bot.isHoldingCrossfire || bot.executePhase === "DEFEND_BOMB" ||
        callerRole === "ANCHOR_HOLD" || callerRole === "AWP_PREVENT_HOLD" ||
        callerRole === "POST_DEFEND" || callerRole === "POST_PLAY_TIME" ||
        (bot.team === "CT" && !c4State.isPlanted && inContact)) {
        activeSituations.push('SITE_HOLD');
    }
    if (callerRole?.startsWith("AWP_ATTACK_") ||
        callerRole === "AWP_PINCH" || callerRole === "ATTACK_EXECUTE" || callerRole === "PROTECT_CARRIER" ||
        (bot.team === "T" && !c4State.isPlanted && (bot.executePhase === "BREACH" || bot.isApproachingSite || inContact))) {
        activeSituations.push('SITE_ATTACK');
    }
    if (activeSituations.length === 0 && (urgentAudio || (115 - matchState.roundTimer) >= 14.0)) {
        activeSituations.push('MID_ROUND_INFO');
    }

    const timingCategory = classifyApocalypseTimingCategory(bot, { visualTarget, inContact }, now);

    return {
        activeSituations,
        timingCategory,
        visualTarget,
        visualDist,
        inContact,
        recentlyHit,
        isEmergencyContact: inContact && (bot.health || 100) <= 55,
        nearEnemyFire,
        facingSmokeObstacle
    };
}

function isAbilitySaneRightNow(bot, abilityKey, ctx, now) {
    if (abilityKey === APOCALYPSE_ABILITIES.PRIME_UTILITY) {
        // Bots arm & consume 花樣年華 right at grenade release (maybeAutoArmBotPrimeUtility) — never hold idle
        return false;
    }

    if (abilityKey === APOCALYPSE_ABILITIES.SIXTH_SENSE) {
        if ((apocalypseState.sixthSenseUntilByTeam?.[bot.team] || 0) > now + 0.4) return false;
        const enemyAlive = (bot.team === "CT" ? world.livingT : world.livingCT).length;
        if (enemyAlive <= 0) return false;
        const st = getBotApocalypseStance(bot, abilityKey)?.stance;
        if (st === 'COUNTER_SMOKE' && !ctx.isEmergencyContact && !ctx.facingSmokeObstacle && ctx.timingCategory !== 'DEFUSE_CONTEST') {
            return false;
        }
        if (st === 'TEAM_EXECUTE' && !ctx.isEmergencyContact &&
            !['PRE_PLANT_EXEC', 'POST_PLANT', 'DEFUSE_CONTEST', 'OPENING_CHECK'].includes(ctx.timingCategory)) {
            return false;
        }
        return Boolean(ctx.inContact || ctx.facingSmokeObstacle || ctx.timingCategory === 'OPENING_CHECK' ||
            ctx.activeSituations.includes('COUNTER_ABILITY') || ctx.activeSituations.includes('RETAKE_OBJECTIVE'));
    }

    if (abilityKey === APOCALYPSE_ABILITIES.HUNTER_INSTINCT) {
        if (!ctx.visualTarget || bot.isReloading || (bot.equipTimer || 0) > 0) return false;
        if (isInsideSmoke(bot.x, bot.y, 12) ||
            isInsideSmoke(ctx.visualTarget.x, ctx.visualTarget.y, 12) ||
            !getLineOfSight(bot.x, bot.y, ctx.visualTarget.x, ctx.visualTarget.y)) {
            return false;
        }
        const wep = bot.getWeapon ? bot.getWeapon() : null;
        if (!wep || ['knife', 'grenade', 'c4'].includes(wep.category)) return false;
        if ((bot.getCurrentClip?.() || 0) <= 0) return false;
        const isAWP = bot.getEquippedKey?.() === "AWP";
        if (isAWP && (bot.awpBoltTimer || 0) > 0.1) return false;
        const maxRange = isAWP && bot.isScoped ? 780 : 520;
        if (ctx.visualDist > maxRange) return false;

        const st = getBotApocalypseStance(bot, abilityKey)?.stance;
        if (st === 'FINISHER_BURST' && !ctx.isEmergencyContact && ctx.visualDist > 440 && (ctx.visualTarget.health || 100) >= 95) {
            return false;
        }
        return true;
    }

    if (abilityKey === APOCALYPSE_ABILITIES.ADRENALINE) {
        const st = getBotApocalypseStance(bot, abilityKey)?.stance;
        if (st === 'DODGE_REPOSITION' && !ctx.recentlyHit && !ctx.nearEnemyFire && (bot.health || 100) > 75) {
            return false;
        }
        if (st === 'WIDE_SWING' && !ctx.visualTarget && !ctx.inContact) {
            return false;
        }
        return Boolean(ctx.inContact || ctx.nearEnemyFire || ctx.activeSituations.includes('RETAKE_OBJECTIVE'));
    }

    if (abilityKey === APOCALYPSE_ABILITIES.SHADOW_CLONE) {
        return Boolean(ctx.inContact || ctx.activeSituations.includes('COUNTER_ABILITY') || ctx.activeSituations.includes('RETAKE_OBJECTIVE'));
    }

    return ctx.inContact;
}

/* ==========================================================================
   EVOLUTIONARY BOT TRIGGER EVALUATION (TACTICAL SITUATION × TIMING × ABILITY BRAIN)
   ========================================================================== */
export function evaluateBotApocalypseAbility(bot, dt) {
    if (world.gameMode === "PRACTICE" || !isApocalypseMode() || !bot || !bot.isBot || bot.isDead) return false;
    if (matchState.roundPhase !== "COMBAT" || bot.apocalypseUsedThisRound) return false;
    if (getApocalypseRoundLockRemaining() > 0) return false;
    if (bot.isDefusing || bot.executePhase === "PLANT_LOCK") return false;

    const now = world.gameTime;
    if ((bot.apocalypseCooldownUntil || 0) > now) return false;

    bot._apocEvalThrottle = (bot._apocEvalThrottle || 0) - dt;
    if (bot._apocEvalThrottle > 0) return false;
    bot._apocEvalThrottle = 0.12;

    const abilities = ensureBotApocalypseAbilities(bot);
    if (!abilities.length) return false;

    const used = bot.apocalypseUsedAbilities || (bot.apocalypseUsedAbilities = {});
    const ctx = buildBotApocalypseContext(bot, now);
    if (ctx.activeSituations.length === 0) return false;

    const eligible = [];
    for (let i = 0; i < abilities.length; i++) {
        const aKey = abilities[i];
        if (used[aKey]) continue;
        if (isAbilitySaneRightNow(bot, aKey, ctx, now)) {
            eligible.push(aKey);
        }
    }
    if (eligible.length === 0) return false;

    const decision = selectBotApocalypseDecision(bot, eligible, ctx);
    if (!decision) {
        recordApocalypseBaselineHoldout(bot, ctx.activeSituations[0], ctx.timingCategory);
        return false;
    }

    // Small unbiased control-group holdout (14% while learning, 6% once calibrated) so baseline sees real castable moments
    if (!ctx.isEmergencyContact && now >= (bot._apocHoldoutCooldown || 0)) {
        const baseSamples = getApocalypseBaselineSamples(decision.situation, decision.timingCategory, bot.team);
        const holdoutRate = baseSamples < 6 ? 0.14 : 0.06;
        if (rnd() < holdoutRate) {
            bot._apocHoldoutCooldown = now + 8.0;
            recordApocalypseBaselineHoldout(bot, decision.situation, decision.timingCategory);
            return false;
        }
    }

    const gene = decision.stanceObj;
    const hpGate = gene?.hpThreshold ?? 100;
    const isDefensiveStance = ['DODGE_REPOSITION', 'ESCAPE_SCREEN', 'CLUTCH_COUNTER'].includes(gene?.stance) ||
        decision.situation === 'OUTNUMBERED_PRESSURE' ||
        decision.timingCategory === 'CLUTCH_CRISIS';
    if (!ctx.isEmergencyContact && isDefensiveStance && hpGate < 100 && (bot.health || 100) > hpGate) {
        recordApocalypseBaselineHoldout(bot, decision.situation, decision.timingCategory);
        return false;
    }

    const delaySec = ctx.isEmergencyContact ? 0 : Math.min(0.18, gene?.castDelaySec ?? 0.06);
    if (delaySec > 0.05) {
        const timers = bot._apocTriggerTimers || (bot._apocTriggerTimers = {});
        for (const k in timers) {
            if (k !== decision.abilityKey) timers[k] = 0;
        }
        timers[decision.abilityKey] = (timers[decision.abilityKey] || 0) + 0.12;
        if (timers[decision.abilityKey] < delaySec) {
            return false;
        }
        timers[decision.abilityKey] = 0;
    }

    return activateApocalypseAbility(bot, decision.abilityKey, decision.situation, gene, decision.timingCategory);
}

/* ==========================================================================
   PER-TICK APOCALYPSE SIMULATION (SIXTH SENSE, CLONES, AWP CAP & FX)
   ========================================================================== */
   export function applyBotAdrenalineBoost() {
    // Applied cleanly inside map-finding.js moveBotWithSliding/escapeActiveFire to prevent stop-radius overshoot & fire clipping
}

function findNearestCoverPoint(bot, threatX, threatY, maxDist = 140, requireThick = false, avoidSmoke = false) {
    const baseAng = Math.atan2(bot.y - threatY, bot.x - threatX);
    const rad = bot.radius || TORSO_RADIUS;
    let bestPt = null;
    let bestDist = Infinity;

    for (let i = 0; i < 8; i++) {
        const ang = normalizeAngle(baseAng + (i * Math.PI) / 4);
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);
        for (let d = 55; d <= maxDist; d += 35) {
            const tx = bot.x + ca * d;
            const ty = bot.y + sa * d;
            if (checkWallCollision(tx, ty, rad + 6)) break;
            if (!hasBodyClearance(bot.x, bot.y, tx, ty, rad + 2)) break;
            if (avoidSmoke && isInsideSmoke(tx, ty, 14)) continue;
            if (world.firePatches.some(f => f && f.life > 0.45 && isPointInFire(tx, ty, f, rad + 16))) continue;
            const blocked = requireThick
                ? hasThickWallBetween(tx, ty, threatX, threatY)
                : !getMapLineOfSight(tx, ty, threatX, threatY);
            if (blocked) {
                if (d < bestDist) {
                    bestDist = d;
                    bestPt = { x: tx, y: ty };
                }
                break;
            }
        }
    }
    return bestPt;
}

function detectObservableEnemyAbilityThreat(bot, now) {
    const enemyTeam = bot.team === "CT" ? "T" : "CT";
    const enemies = enemyTeam === "CT" ? (world.livingCT || []) : (world.livingT || []);

   // 1. Visible enemy with Hunter's Instinct / Adrenaline / Prime Utility charge
    const botSmoked = isInsideSmoke(bot.x, bot.y, 10);
    if (!botSmoked) {
        for (let i = 0; i < enemies.length; i++) {
            const e = enemies[i];
            if (!e || e.isDead) continue;
            const dist = Math.hypot(e.x - bot.x, e.y - bot.y);
            if (dist > 640 || isInsideSmoke(e.x, e.y, 10) || !getLineOfSight(bot.x, bot.y, e.x, e.y)) continue;

            if ((e.hunterInstinctUntil || 0) > now) {
                return { enemyAbility: APOCALYPSE_ABILITIES.HUNTER_INSTINCT, threatX: e.x, threatY: e.y, target: e };
            }
            if (e.primeUtilityCharged) {
                return { enemyAbility: APOCALYPSE_ABILITIES.PRIME_UTILITY, threatX: e.x, threatY: e.y, target: e };
            }
            if ((e.adrenalineUntil || 0) > now) {
                return { enemyAbility: APOCALYPSE_ABILITIES.ADRENALINE, threatX: e.x, threatY: e.y, target: e };
            }
        }
    }

    // 2. Visible incoming 1.5x Prime Utility grenade (respects smoke occlusion)
    if (!botSmoked) {
        for (let i = 0; i < (world.grenades || []).length; i++) {
            const g = world.grenades[i];
            if (!g || !g.isPrimeUtility || !g.owner || g.owner.team === bot.team) continue;
            if (isInsideSmoke(g.x, g.y, 10)) continue;
            if (Math.hypot(g.x - bot.x, g.y - bot.y) <= 360 && getLineOfSight(bot.x, bot.y, g.x, g.y)) {
                return { enemyAbility: APOCALYPSE_ABILITIES.PRIME_UTILITY, threatX: g.x, threatY: g.y, target: g.owner };
            }
        }
    }

    // 3. Observable Shadow Clone bait (respects smoke occlusion)
    const visibleEnemyClones = botSmoked ? [] : (apocalypseState.clones || []).filter(cl =>
        cl && !cl.isDead && !cl.fadingOut && cl.team !== bot.team &&
        !isInsideSmoke(cl.x, cl.y, 10) &&
        Math.hypot(cl.x - bot.x, cl.y - bot.y) <= 500 &&
        getLineOfSight(bot.x, bot.y, cl.x, cl.y)
    );
    if (visibleEnemyClones.length >= 2 ||
        (visibleEnemyClones.length === 1 && (now - (visibleEnemyClones[0].spawnTime || now)) >= 0.35)) {
        const cl = visibleEnemyClones[0];
        return { enemyAbility: APOCALYPSE_ABILITIES.SHADOW_CLONE, threatX: cl.x, threatY: cl.y, target: cl };
    }

    // 4. Global broadcast alert when opposing team triggers Sixth Sense (real intel or smoke evacuation only — never phantom threats)
    if ((apocalypseState.sixthSenseUntilByTeam?.[enemyTeam] || 0) > now) {
        const intelMap = bot.team === "CT" ? world.sharedEnemyIntelCT : world.sharedEnemyIntelT;
        const freshIntel = Object.values(intelMap || {}).find(i =>
            i && i.enemy && !i.enemy.isDead && !i.isSpotCleared && (now - i.time) <= 5.0
        );
        const refThreat = bot.targetEnemy ||
            (bot.lastHeardSound && (now - bot.lastHeardSound.time) <= 4.0 ? bot.lastHeardSound : null) ||
            (freshIntel ? { x: freshIntel.x, y: freshIntel.y } : null);
        if (!refThreat && !botSmoked) return null;
        const resolved = refThreat || { x: bot.x + Math.cos(bot.angle || 0) * 260, y: bot.y + Math.sin(bot.angle || 0) * 260 };
        return { enemyAbility: APOCALYPSE_ABILITIES.SIXTH_SENSE, threatX: resolved.x, threatY: resolved.y, target: null };
    }

    return null;
}

function isBotLockedByCallerOrObjective(bot) {
    if (bot.isDefusing || bot.executePhase === "PLANT_LOCK") return true;
    if (bot.team === "T" && bot.hasC4 && !c4State.isPlanted) return true;
    const callerRole = bot.team === "CT"
        ? (world.ctCallerState?.round === matchState.roundNumber ? world.ctCallerState.directives?.[bot.id]?.role : null)
        : (world.tCallerState?.round === matchState.roundNumber ? world.tCallerState.directives?.[bot.id]?.role : null);
    if (!callerRole) return false;
    // T-side macro orders keep personal Apocalypse counterplay & Sixth Sense exploits active (only hard objective locks block)
    if (bot.team === "T") {
        return callerRole === "PLANT_PUSH" ||
            callerRole === "PROTECT_CARRIER" ||
            callerRole === "PIVOT_ROTATE" ||
            callerRole === "DROP_GRAB" ||
            callerRole === "POST_PLAY_TIME" ||
            callerRole.startsWith("DEFUSE_");
    }
    return callerRole !== "ANCHOR_HOLD" && callerRole !== "DROP_C4_GUARD";
}
function evaluateBotApocalypseCounterplay(bot, dt, now) {
    if (world.gameMode === "PRACTICE" || !bot || !bot.isBot || bot.isDead || matchState.roundPhase !== "COMBAT") return;

    // Caller system & active plant/defuse locks always come first — never tug a bot off a Caller directive or bomb
    if (isBotLockedByCallerOrObjective(bot)) {
        bot._apocCounterState = null;
        return;
    }

    // 1. Detect new observable enemy ability cues (~8Hz) when no counter response is active
    if (!bot._apocCounterState || now >= bot._apocCounterState.expiresAt) {
        bot._apocCounterState = null;
        bot._apocCounterThrottle = (bot._apocCounterThrottle || 0) - dt;
        if (bot._apocCounterThrottle > 0) return;
        bot._apocCounterThrottle = 0.12;

        const cue = detectObservableEnemyAbilityThreat(bot, now);
        if (!cue) return;

        if (!bot._apocCounterCooldownByAbility) bot._apocCounterCooldownByAbility = {};
        if (now < (bot._apocCounterCooldownByAbility[cue.enemyAbility] || 0)) return;

        const gene = selectBotApocalypseCounterGene(bot, cue.enemyAbility);
        if (!gene) return;
        bot._apocCounterCooldownByAbility[cue.enemyAbility] = now + 4.5;
        // Counter-Ability decision (deduplicated team-wide: max 1 mirror Sixth Sense, max 2 personal counter-casts per wave)
        let castCounterAbility = 'NONE';
        if (getApocalypseRoundLockRemaining() <= 0 && (bot.apocalypseCooldownUntil || 0) <= now) {
            const abilities = ensureBotApocalypseAbilities(bot);
            const used = bot.apocalypseUsedAbilities || {};
            const ctx = buildBotApocalypseContext(bot, now);
            const readyCounters = abilities.filter(k => !used[k] && isAbilitySaneRightNow(bot, k, ctx, now));

            if (readyCounters.length > 0) {
                const chosenAb = selectBotCounterAbilityChoice(bot, cue.enemyAbility, gene, readyCounters, now);
                if (chosenAb && chosenAb !== 'NONE') {
                    const waveKey = `${bot.team}_${cue.enemyAbility}`;
                    if (!world._apocCounterWave) world._apocCounterWave = {};
                    const wave = world._apocCounterWave[waveKey];
                    const activeWave = (wave && now < wave.until) ? wave : { mirrorSixth: 0, total: 0, until: now + 3.2 };
                    const allowed = chosenAb === APOCALYPSE_ABILITIES.SIXTH_SENSE
                        ? activeWave.mirrorSixth < 1
                        : activeWave.total < 2;

                    if (allowed && activateApocalypseAbility(bot, chosenAb, 'COUNTER_ABILITY', getBotApocalypseStance(bot, chosenAb), ctx.timingCategory)) {
                        castCounterAbility = chosenAb;
                        if (chosenAb === APOCALYPSE_ABILITIES.SIXTH_SENSE) activeWave.mirrorSixth++;
                        activeWave.total++;
                        world._apocCounterWave[waveKey] = activeWave;
                    }
                }
            }
        }

        const botInSmokeNow = isInsideSmoke(bot.x, bot.y, 12);
        const isCoverTactic = ['FALL_BACK_SAFE', 'TUCK_HARD_COVER', 'ANCHOR_THICK_WALL', 'EVACUATE_SMOKE_COVER', 'SMOKE_BREAK_LOCK'].includes(gene.tactic);
        const wantsCoverRetreat = ((gene.tactic === 'EVACUATE_SMOKE_COVER' || gene.tactic === 'FALL_BACK_SAFE') && botInSmokeNow) ||
            (isCoverTactic && rnd() <= (gene.retreatBias ?? 0.70));
        const searchDist = ((gene.tactic === 'EVACUATE_SMOKE_COVER' || gene.tactic === 'FALL_BACK_SAFE') && botInSmokeNow)
            ? Math.max(gene.coverSearchDist || 160, 240)
            : (gene.coverSearchDist || 140);
        const requireThick = gene.tactic === 'ANCHOR_THICK_WALL' || gene.tactic === 'FALL_BACK_SAFE';
        const avoidSmoke = gene.tactic === 'EVACUATE_SMOKE_COVER' || gene.tactic === 'FALL_BACK_SAFE';
        const coverPt = wantsCoverRetreat
            ? findNearestCoverPoint(bot, cue.threatX, cue.threatY, searchDist, requireThick, avoidSmoke)
            : null;

        bot._apocCounterState = {
            enemyAbility: cue.enemyAbility,
            tactic: gene.tactic,
            counterAbilityKey: castCounterAbility,
            gene,
            threatX: cue.threatX,
            threatY: cue.threatY,
            coverPt,
            appliedOnce: false,
            startedAt: now,
            expiresAt: now + (gene.holdSec ?? 2.4)
        };
        onEvoApocalypseCounterStart(bot, cue.enemyAbility, gene, { x: cue.threatX, y: cue.threatY }, castCounterAbility);
    }

    // 2. Delegate active tactical execution cleanly to bot-brain.js
    const st = bot._apocCounterState;
    if (!st || now >= st.expiresAt) return;

    const tactic = st.tactic;

    if (!st.appliedOnce) {
        st.appliedOnce = true;

        if ((tactic === 'EVACUATE_SMOKE_COVER' || tactic === 'FALL_BACK_SAFE') && isInsideSmoke(bot.x, bot.y, 12)) {
            bot.smokeHoldState = null;
            bot.smokeBackoutHold = null;
            bot.areaControlState = null;
            if (st.coverPt && Math.hypot(st.coverPt.x - bot.x, st.coverPt.y - bot.y) > 20) {
                bot.utilityCoverRetreat = {
                    x: st.coverPt.x,
                    y: st.coverPt.y,
                    threatX: st.threatX,
                    threatY: st.threatY,
                    expiresAt: Math.min(st.expiresAt, now + 2.4)
                };
            } else {
                bot.smokePushCommitted = true;
                bot.smokePushCommitUntil = Math.max(bot.smokePushCommitUntil || 0, now + 1.8);
            }
        } else if (tactic === 'PREAIM_CHOKE_FIRE') {
            bot._apocPreAimCounter = {
                targetX: st.threatX,
                targetY: st.threatY,
                until: Math.min(st.expiresAt, now + 2.6)
            };
        } else if (tactic === 'UTILITY_FLUSH_COUNTER') {
            bot._apocUtilFlushCounter = {
                targetX: st.threatX,
                targetY: st.threatY,
                until: Math.min(st.expiresAt, now + 1.6)
            };
        } else if (tactic === 'SMOKE_BREAK_LOCK') {
            const nearSmoke = (world.smokeClouds || []).find(c =>
                c && c.life > 1.2 &&
                Math.hypot(c.x - bot.x, c.y - bot.y) <= c.radius + 135 &&
                !checkWallCollision(c.x, c.y, bot.radius + 4)
            );
            if (nearSmoke && !isInsideSmoke(bot.x, bot.y, 6) && !bot.utilityCoverRetreat) {
                bot.utilityCoverRetreat = {
                    x: nearSmoke.x,
                    y: nearSmoke.y,
                    threatX: st.threatX,
                    threatY: st.threatY,
                    expiresAt: Math.min(st.expiresAt, now + 1.1)
                };
            }
        } else if (st.coverPt && ['FALL_BACK_SAFE', 'TUCK_HARD_COVER', 'ANCHOR_THICK_WALL', 'EVACUATE_SMOKE_COVER'].includes(tactic)) {
            if (!bot.utilityCoverRetreat && Math.hypot(st.coverPt.x - bot.x, st.coverPt.y - bot.y) > 20) {
                bot.utilityCoverRetreat = {
                    x: st.coverPt.x,
                    y: st.coverPt.y,
                    threatX: st.threatX,
                    threatY: st.threatY,
                    expiresAt: Math.min(st.expiresAt, now + (st.enemyAbility === 'SIXTH_SENSE' ? 2.4 : 1.1))
                };
                bot.areaControlState = null;
            }
            if (tactic === 'TUCK_HARD_COVER' && st.enemyAbility === 'HUNTER_INSTINCT') {
                bot._apocHunterBaitReSwing = {
                    x: st.threatX,
                    y: st.threatY,
                    tuckPos: st.coverPt,
                    reSwingAt: now + 1.05,
                    until: now + 2.35
                };
            }
        } else if (tactic === 'DISPERSE_WIDE') {
            bot.isHoldingCrossfire = false;
            bot.areaControlState = null;
            bot._apocPrimeDisperse = {
                threatX: st.threatX,
                threatY: st.threatY,
                until: Math.min(st.expiresAt, now + 1.45)
            };
        } else if (tactic === 'COUNTER_SWING_PRESSURE' || tactic === 'KITE_SPACING' || tactic === 'BACK_OFF_DENY_BAIT') {
            bot.isHoldingCrossfire = false;
            bot.areaControlState = null;
        }
    }

    // One-shot clone dismissal (1.5s cooldown so bots never ping-pong target locks at 60Hz)
    if (tactic === 'DISCIPLINE_WAIT_SHOT' &&
        now >= (bot._apocCloneDismissCooldown || 0) &&
        bot.targetEnemy && !bot.targetEnemy.isDead) {
        const t = bot.targetEnemy;
        const targetSilent = (now - (t.lastShotTime || -99)) > 1.25 && Boolean(t.isMoving);
        const recentShot = bot.lastHeardSound &&
            bot.lastHeardSound.type === 'firing_trace' &&
            (now - bot.lastHeardSound.time) < 0.75 &&
            bot.lastHeardSound.shooter &&
            bot.lastHeardSound.shooter !== t &&
            !bot.lastHeardSound.shooter.isDead;
        if (targetSilent && recentShot) {
            const angToTarget = Math.atan2(t.y - bot.y, t.x - bot.x);
            const angToShooter = Math.atan2(bot.lastHeardSound.y - bot.y, bot.lastHeardSound.x - bot.x);
            if (Math.abs(normalizeAngle(angToShooter - angToTarget)) > 0.45) {
                bot._apocCloneDismissCooldown = now + 1.5;
                bot.targetEnemy = bot.lastHeardSound.shooter;
                bot.targetLockTimer = 0.65;
                bot._urgentSoundLookAngle = angToShooter;
                bot._urgentSoundLookUntil = now + 0.45;
            }
        }
    }
}

// Unspotted Ally Sixth Sense Exploit Selector (e.g. SHIFT_FAST_SWING, SNEAKY_AMBUSH, SILENT_FLANK_PINCH, SURPRISE_SMOKE_PICK)
function evaluateBotAllySixthSenseExploit(bot, now) {
    if (world.gameMode === "PRACTICE" || !bot || !bot.isBot || bot.isDead || matchState.roundPhase !== "COMBAT") return;
    if ((apocalypseState.sixthSenseUntilByTeam?.[bot.team] || 0) <= now) {
        bot._apocSixthSensePlay = null;
        return;
    }
    if (isBotLockedByCallerOrObjective(bot) || bot.targetEnemy) return;
    if (bot._apocSixthSensePlay && now < bot._apocSixthSensePlay.until) return;

    if (!isEntityUnspottedForSixthSense(bot, now)) {
        bot._apocSixthSensePlay = null;
        return;
    }

    const enemies = bot.team === "CT" ? (world.livingT || []) : (world.livingCT || []);
    let nearestEnemy = null;
    let bestDist = 680;
    for (let i = 0; i < enemies.length; i++) {
        const e = enemies[i];
        if (!e || e.isDead) continue;
        const d = Math.hypot(e.x - bot.x, e.y - bot.y);
        if (d >= 110 && d < bestDist) {
            bestDist = d;
            nearestEnemy = e;
        }
    }
    if (!nearestEnemy) return;

    const chosenPlay = selectBotUnspottedSixthSensePlay(bot);
    bot._apocSixthSensePlay = {
        play: chosenPlay,
        target: nearestEnemy,
        swingLatched: false,
        until: Math.min(apocalypseState.sixthSenseUntilByTeam[bot.team], now + 3.0)
    };
    onEvoUnspottedSixthSensePlayStart(bot, chosenPlay, { x: nearestEnemy.x, y: nearestEnemy.y });
}

export function updateApocalypseRuntime(dt) {
    if (!isApocalypseMode()) return;
    const now = world.gameTime;

    // 0. Sync exact player ability expiration + 3s grace windows (handles Adrenaline extensions, early Clone/Hunter ends & live Prime grenades)
    const p = world.player;
    if (p) {
        const winMap = apocalypseState.playerAbilityKillWindowUntil || (apocalypseState.playerAbilityKillWindowUntil = {});

        if ((p.adrenalineUntil || 0) > now) {
            setPlayerAbilityKillWindow(APOCALYPSE_ABILITIES.ADRENALINE, p.adrenalineUntil);
        }

        if ((p.hunterInstinctUntil || 0) > now) {
            p._apocHunterWasActive = true;
            setPlayerAbilityKillWindow(APOCALYPSE_ABILITIES.HUNTER_INSTINCT, p.hunterInstinctUntil);
        } else if (p._apocHunterWasActive) {
            p._apocHunterWasActive = false;
            winMap[APOCALYPSE_ABILITIES.HUNTER_INSTINCT] = Math.min(
                winMap[APOCALYPSE_ABILITIES.HUNTER_INSTINCT] || (now + APOCALYPSE_KILL_GRACE_SEC),
                now + APOCALYPSE_KILL_GRACE_SEC
            );
        }

        const hasLivePlayerClone = (apocalypseState.clones || []).some(
            cl => cl && cl.owner === p && !cl.isDead && !cl.fadingOut
        );
        if (hasLivePlayerClone) {
            p._apocClonesActive = true;
        } else if (p._apocClonesActive) {
            p._apocClonesActive = false;
            winMap[APOCALYPSE_ABILITIES.SHADOW_CLONE] = Math.min(
                winMap[APOCALYPSE_ABILITIES.SHADOW_CLONE] || (now + APOCALYPSE_KILL_GRACE_SEC),
                now + APOCALYPSE_KILL_GRACE_SEC
            );
        }

        const hasLivePrimeEffect =
            (world.grenades || []).some(g => g && g.isPrimeUtility && g.owner === p) ||
            (world.firePatches || []).some(f => f && f.isPrimeUtility && f.owner === p && f.life > 0.05) ||
            (world.smokeClouds || []).some(c => c && c.isPrimeUtility && c.owner === p && c.life > 0.05);
        if (hasLivePrimeEffect) {
            setPlayerAbilityKillWindow(APOCALYPSE_ABILITIES.PRIME_UTILITY, now);
        }
    }

    // 1. Keep Sixth Sense team intel refreshed every tick while active
    if ((apocalypseState.sixthSenseUntilByTeam.CT || 0) > now) {
        syncSixthSenseIntel("CT");
    }
    if ((apocalypseState.sixthSenseUntilByTeam.T || 0) > now) {
        syncSixthSenseIntel("T");
    }

    // 2. Enforce mid-buff AWP cap, run defensive counterplay & emit Adrenaline speed motes
    const chars = world.allCharacters || [];
    for (let i = 0; i < chars.length; i++) {
        const c = chars[i];
        if (!c || c.isDead) continue;

        enforceHunterAWPCap(c, now);
        // 花樣年華: auto-cool-off after 10s without throwing (or if utilities are dropped) — no 5s CD & not consumed
        if (c.primeUtilityCharged && ((c.primeUtilityUntil || 0) <= now || !hasAnyUtility(c))) {
            c.primeUtilityCharged = false;
            c.primeUtilityUntil = 0;
            if (c.apocalypseActivePopup?.abilityKey === APOCALYPSE_ABILITIES.PRIME_UTILITY) {
                c.apocalypseActivePopup = null;
            }
        }
        if (c.isBot) {
            evaluateBotApocalypseCounterplay(c, dt, now);
            evaluateBotAllySixthSenseExploit(c, now);
        }
        // Credit Adrenaline hazard escape only while Adrenaline is actually nearing the end of its active window
        if (c.isBot && c._adrenalineCastInHazard) {
            const remAdr = (c.adrenalineUntil || 0) - now;
            if (remAdr <= 0) {
                c._adrenalineCastInHazard = false;
            } else if (remAdr < 0.45) {
                const stillBurning = world.firePatches.some(f => f.life > 0.35 && isPointInFire(c.x, c.y, f, c.radius + 10));
                if (!stillBurning) {
                    recordApocalypseAbilityEvent(c, 'ADRENALINE_ESCAPED', {});
                    c._adrenalineCastInHazard = false;
                }
            }
        }

        if ((c.adrenalineUntil || 0) > now && c.isMoving && world.particles.length < 130 && rnd() < 0.45) {
            world.particles.push({
                x: c.x + (rnd() - 0.5) * 14,
                y: c.y + (rnd() - 0.5) * 14,
                vx: -(c.vx || 0) * 0.15,
                vy: -(c.vy || 0) * 0.15,
                color: "rgba(56, 189, 248, 0.72)",
                size: 3.0,
                life: 0.22,
                maxLife: 0.22,
                isDust: true
            });
        }
    }

    // 3. Update autonomous Shadow Clones (movement, smoke-affected vision, gradual fade-out)
    const clones = apocalypseState.clones || [];
    for (let i = clones.length - 1; i >= 0; i--) {
        const cl = clones[i];
        if (!cl) {
            clones.splice(i, 1);
            continue;
        }

        if (cl.blindTimer > 0) cl.blindTimer = Math.max(0, cl.blindTimer - dt);

        if (!cl.fadingOut && now >= cl.expiresAt) {
            cl.fadingOut = true;
            cl.fadeStartTime = now;
        }

        if (cl.fadingOut) {
            const fadeElapsed = now - (cl.fadeStartTime || now);
            cl.fadeAlpha = Math.max(0, 1.0 - fadeElapsed / (cl.fadeDuration || 0.55));
            cl.vx *= 0.85;
            cl.vy *= 0.85;
            if (cl.fadeAlpha <= 0.01) {
                cl.isDead = true;
                clones.splice(i, 1);
            }
            continue;
        }

        cl.turnTimer -= dt;
        const speed = 168;
        const stepX = Math.cos(cl.moveAngle) * speed * dt;
        const stepY = Math.sin(cl.moveAngle) * speed * dt;
        const blockedAhead = checkWallCollision(cl.x + Math.cos(cl.moveAngle) * 26, cl.y + Math.sin(cl.moveAngle) * 26, cl.radius + 2);
        const fireAhead = world.firePatches.some(f => f.life > 0.35 && isPointInFire(cl.x + stepX * 6, cl.y + stepY * 6, f, cl.radius + 10));

        if (((blockedAhead || fireAhead) && now >= (cl._blockTurnCooldown || 0)) || cl.turnTimer <= 0) {
            cl.turnTimer = 0.55 + rnd() * 0.65;
            if (blockedAhead || fireAhead) cl._blockTurnCooldown = now + 0.28;
            cl.moveAngle = (blockedAhead || fireAhead)
                ? findOpenCloneAngle(cl)
                : normalizeAngle(cl.moveAngle + (rnd() - 0.5) * 0.9);
        }

        const nx = cl.x + Math.cos(cl.moveAngle) * speed * dt;
        const ny = cl.y + Math.sin(cl.moveAngle) * speed * dt;
        let moved = false;
        if (!checkWallCollision(nx, cl.y, cl.radius)) {
            cl.x = nx;
            moved = true;
        }
        if (!checkWallCollision(cl.x, ny, cl.radius)) {
            cl.y = ny;
            moved = true;
        }
        if (!moved) {
            cl.moveAngle = findOpenCloneAngle(cl);
        }
        cl.vx = moved ? Math.cos(cl.moveAngle) * speed : 0;
        cl.vy = moved ? Math.sin(cl.moveAngle) * speed : 0;
        cl.angle = cl.moveAngle;
        cl.isMoving = moved;

        // Share vision with team (obeys walls and smoke occlusion like normal players)
        const spottedNow = scanApocalypseCloneSensors(cl, dt);
        if (spottedNow > 0 && (cl.owner?.isBot || cl.owner === world.player)) {
            recordApocalypseAbilityEvent(cl.owner, 'CLONE_SPOTTED_ENEMY', { count: spottedNow });
        }
    }
}

/* ==========================================================================
   VISUAL RENDERERS (CLONES, AURAS & SIXTH SENSE RED ▲ + YELLOW ! IN SMOKE)
   ========================================================================== */
   export function renderApocalypseClones(ctx, activeFocus, viewerTeam, player, canViewerSeeFn, renderRigFn = null) {
    const clones = apocalypseState.clones || [];
    if (clones.length === 0) return;

    for (let i = 0; i < clones.length; i++) {
        const cl = clones[i];
        if (!cl || cl.isDead || cl.fadeAlpha <= 0.01) continue;

        const isEnemyClone = cl.team !== viewerTeam && !(player && player.isDead);
        const visible = !isEnemyClone ||
            (isPointVisibleToTeam(cl.x, cl.y, viewerTeam) && (!canViewerSeeFn || canViewerSeeFn(activeFocus, cl.x, cl.y, cl)));
        if (!visible) continue;

        const smokeFade = (isEnemyClone && world.smokeVisionFactor > 0.01)
            ? Math.max(0.0, 1.0 - world.smokeVisionFactor)
            : 1.0;
        const alpha = cl.fadeAlpha * smokeFade;
        if (alpha <= 0.01) continue;

        const isCT = cl.team === "CT";
        const isGoldClone = isGoldApexBot(cl.owner);

        // Subtle purple rim visible to caster's team only; enemies see a 100% authentic operative rig
        const drawFriendlyRim = !isEnemyClone
            ? (rCtx, torsoR) => {
                rCtx.strokeStyle = "rgba(192, 132, 252, 0.75)";
                rCtx.lineWidth = 2.0;
                rCtx.setLineDash([4, 3]);
                rCtx.beginPath();
                rCtx.arc(0, 0, torsoR + 4, 0, Math.PI * 2);
                rCtx.stroke();
                rCtx.setLineDash([]);
            }
            : null;

        ctx.save();
        ctx.globalAlpha = alpha;
        if (typeof renderRigFn === "function") {
            renderRigFn(ctx, cl, cl.angle || 0, isGoldClone, cl.x, cl.y, drawFriendlyRim);
        }
        ctx.restore();

        ctx.save();
        ctx.globalAlpha = alpha;
        if (cl.health < 100) {
            ctx.fillStyle = "rgba(0, 0, 0, 0.6)";
            ctx.fillRect(cl.x - 20, cl.y - 28, 40, 5);
            ctx.fillStyle = isGoldClone ? "#facc15" : (isCT ? "#60a5fa" : "#f87171");
            ctx.fillRect(cl.x - 20, cl.y - 28, (cl.health / 100) * 40, 5);
        }
        ctx.font = "bold 10px sans-serif";
        ctx.fillStyle = isGoldClone ? "#fde047" : (isCT ? "#93c5fd" : "#fca5a5");
        ctx.textAlign = "center";
        const enemyTag = cl.owner?.isBot ? `${cl.name} [${cl.archetype}]` : cl.name;
        const tag = !isEnemyClone ? `${cl.name}` : enemyTag;
        ctx.fillText(tag, cl.x, cl.y - 32);
        ctx.restore();
    }
}

export function renderApocalypseEntityEffects(ctx, char) {
    if (!isApocalypseMode() || !char || char.isDead) return;
    const now = world.gameTime;
    const pulse = 0.5 + 0.5 * Math.sin(now * 10);

    let barRatio = 0;
    let barColor = null;

    // 腎上腺素: cyan electric aura
    if ((char.adrenalineUntil || 0) > now) {
        const rem = char.adrenalineUntil - now;
        const maxDur = APOCALYPSE_ABILITY_META.ADRENALINE.duration ?? 2.0;
        barRatio = Math.min(1, rem / maxDur);
        barColor = "#38bdf8";

        ctx.save();
        ctx.strokeStyle = `rgba(56, 189, 248, ${(0.55 + 0.4 * pulse).toFixed(2)})`;
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.arc(char.x, char.y, TORSO_RADIUS + 6 + pulse * 3, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
    }

    // 獵人本能: crimson-orange tracking ring
    if ((char.hunterInstinctUntil || 0) > now) {
        const rem = char.hunterInstinctUntil - now;
        const isAWP = char.getEquippedKey?.() === "AWP";
        const maxDur = isAWP
            ? (APOCALYPSE_ABILITY_META.HUNTER_INSTINCT.awpDuration ?? 0.5)
            : (APOCALYPSE_ABILITY_META.HUNTER_INSTINCT.duration ?? 1.0);
        barRatio = Math.min(1, rem / Math.max(0.1, maxDur));
        barColor = "#f97316";

        ctx.save();
        ctx.strokeStyle = `rgba(249, 115, 22, ${(0.65 + 0.35 * pulse).toFixed(2)})`;
        ctx.lineWidth = 2.4;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.arc(char.x, char.y, TORSO_RADIUS + 8, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
    }

    // 花樣年華: golden charged ring + shrinking 10s cool-off bar
    const primeRem = (char.primeUtilityUntil || 0) - now;
    if (char.primeUtilityCharged && primeRem > 0) {
        if (!barColor) {
            barRatio = Math.min(1, primeRem / PRIME_UTILITY_HOLD_SEC);
            barColor = "#facc15";
        }
        ctx.save();
        ctx.strokeStyle = `rgba(250, 204, 21, ${(0.60 + 0.35 * pulse).toFixed(2)})`;
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.arc(char.x, char.y, TORSO_RADIUS + 7, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
    }

    // Compact duration bar below active buff caster
    if (barColor && barRatio > 0.01) {
        const bw = 34;
        const bx = char.x - bw * 0.5;
        const by = char.y + TORSO_RADIUS + 6;
        ctx.save();
        ctx.fillStyle = "rgba(0, 0, 0, 0.72)";
        ctx.fillRect(bx - 1, by - 1, bw + 2, 5);
        ctx.fillStyle = barColor;
        ctx.fillRect(bx, by, bw * barRatio, 3);
        ctx.restore();
    }

    // Floating cast badge popup above caster (synced 1:1 with live ability active state)
    const pop = char.apocalypseActivePopup;
    if (pop) {
        const el = now - pop.startTime;
        let isActive = false;
        let remaining = 0;

        if (pop.abilityKey === APOCALYPSE_ABILITIES.HUNTER_INSTINCT) {
            remaining = (char.hunterInstinctUntil || 0) - now;
            isActive = remaining > 0;
        } else if (pop.abilityKey === APOCALYPSE_ABILITIES.ADRENALINE) {
            remaining = (char.adrenalineUntil || 0) - now;
            isActive = remaining > 0;
        } else if (pop.abilityKey === APOCALYPSE_ABILITIES.SIXTH_SENSE) {
            remaining = (char.sixthSenseCastUntil || 0) - now;
            isActive = remaining > 0;
        } else if (pop.abilityKey === APOCALYPSE_ABILITIES.PRIME_UTILITY) {
            if (char.primeUtilityCharged) {
                remaining = (char.primeUtilityUntil || 0) - now;
                isActive = remaining > 0;
            } else if (pop.duration) {
                remaining = pop.duration - el;
                isActive = el >= 0 && remaining > 0;
            }
        } else if (pop.abilityKey === APOCALYPSE_ABILITIES.SHADOW_CLONE) {
            const clones = apocalypseState.clones || [];
            let maxCloneEnd = 0;
            for (let i = 0; i < clones.length; i++) {
                const cl = clones[i];
                if (cl && cl.owner === char && !cl.isDead && !cl.fadingOut && (cl.expiresAt || 0) > maxCloneEnd) {
                    maxCloneEnd = cl.expiresAt;
                }
            }
            remaining = maxCloneEnd - now;
            isActive = remaining > 0;
        } else {
            const fallbackDur = pop.duration || 2.0;
            remaining = fallbackDur - el;
            isActive = el >= 0 && remaining > 0;
        }

        if (el >= 0 && isActive) {
            const fadeWin = pop.abilityKey === APOCALYPSE_ABILITIES.HUNTER_INSTINCT ? 0.16 : 0.35;
            const alpha = (Number.isFinite(remaining) && remaining < fadeWin)
                ? Math.max(0, remaining / fadeWin)
                : 1.0;
            const yOff = 48 + Math.min(14, el * 26);
            ctx.save();
            ctx.globalAlpha = alpha;
            ctx.font = "900 11px 'Inter', sans-serif";
            ctx.textAlign = "center";
            const primeSuffix = (pop.abilityKey === APOCALYPSE_ABILITIES.PRIME_UTILITY && char.primeUtilityCharged && Number.isFinite(remaining))
                ? ` ${Math.max(0, remaining).toFixed(1)}s`
                : '';
            const label = `⚡ ${pop.name}${primeSuffix}`;
            const w = Math.max(66, ctx.measureText(label).width + 16);
            ctx.fillStyle = "rgba(9, 9, 11, 0.88)";
            ctx.strokeStyle = pop.color || "#facc15";
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            if (ctx.roundRect) ctx.roundRect(char.x - w / 2, char.y - yOff - 10, w, 20, 6);
            else ctx.rect(char.x - w / 2, char.y - yOff - 10, w, 20);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = pop.color || "#facc15";
            ctx.fillText(label, char.x, char.y - yOff + 4);
            ctx.restore();
        } else {
            char.apocalypseActivePopup = null;
        }
    }
}

export function renderSixthSenseOverlay(ctx, viewerTeam, player, screenWidth, screenHeight) {
    if (!isApocalypseMode()) return;
    const now = world.gameTime;
    const teamUntil = apocalypseState.sixthSenseUntilByTeam?.[viewerTeam] || 0;
    const otherTeam = viewerTeam === "CT" ? "T" : "CT";
    const enemyUntil = apocalypseState.sixthSenseUntilByTeam?.[otherTeam] || 0;
    const isSpectator = Boolean(player && player.isDead);
    const zoom = (Number.isFinite(world.cameraZoom) && world.cameraZoom > 0.01) ? world.cameraZoom : 1.0;
    const FADE_OUT_SEC = 0.85;

    // 1. Casting Team View: reveal opponents with sonar ring + red ▲ / yellow !
    const activeTeam = teamUntil > now
        ? viewerTeam
        : (isSpectator && enemyUntil > now ? otherTeam : null);

    if (activeTeam) {
        const activeUntil = apocalypseState.sixthSenseUntilByTeam?.[activeTeam] || 0;
        const remaining = activeUntil - now;
        if (remaining > 0) {
            const rawFade = remaining < FADE_OUT_SEC ? Math.max(0, remaining / FADE_OUT_SEC) : 1.0;
            const fadeAlpha = rawFade * rawFade * (3 - 2 * rawFade);
            const enemies = activeTeam === "CT" ? (world.livingT || []) : (world.livingCT || []);

            if (fadeAlpha > 0.01 && enemies.length > 0) {
                const fadeScale = 0.82 + 0.18 * fadeAlpha;
                const fadeLift = -6 * (1 - fadeAlpha);
                const pulse = (0.5 + 0.5 * Math.sin(now * 12)) * fadeAlpha;

                ctx.save();
                ctx.setTransform(1, 0, 0, 1, 0, 0);
                ctx.globalAlpha = fadeAlpha;

                for (let i = 0; i < enemies.length; i++) {
                    const enemy = enemies[i];
                    if (!enemy || enemy.isDead) continue;

                    const sx = (enemy.x - world.cameraX - screenWidth / 2) * zoom + screenWidth / 2;
                    const sy = (enemy.y - world.cameraY - screenHeight / 2) * zoom + screenHeight / 2;
                    if (sx < -60 || sx > screenWidth + 60 || sy < -60 || sy > screenHeight + 60) continue;

                    const inSmoke = isInsideSmoke(enemy.x, enemy.y, 12);
                    const triSize = ((inSmoke ? 17 : 13) + pulse * 2.5) * fadeScale;

                    ctx.save();
                    ctx.translate(sx, sy);

                    // Pulsing crimson sonar ring around revealed opponent
                    ctx.strokeStyle = `rgba(239, 68, 68, ${(0.45 + 0.45 * pulse).toFixed(2)})`;
                    ctx.lineWidth = inSmoke ? 2.4 : 1.8;
                    ctx.beginPath();
                    ctx.arc(0, 0, (TORSO_RADIUS + 7) * zoom + pulse * 4, 0, Math.PI * 2);
                    ctx.stroke();

                    // Red warning triangle (▲) with yellow exclamation mark (!)
                    const triCenterY = (inSmoke ? -6 : -24 * zoom) + fadeLift;
                    ctx.translate(0, triCenterY);

                    ctx.beginPath();
                    ctx.moveTo(0, -triSize);
                    ctx.lineTo(triSize * 0.92, triSize * 0.72);
                    ctx.lineTo(-triSize * 0.92, triSize * 0.72);
                    ctx.closePath();

                    ctx.fillStyle = inSmoke ? "rgba(220, 38, 38, 0.94)" : "rgba(220, 38, 38, 0.80)";
                    ctx.fill();
                    ctx.strokeStyle = inSmoke ? "#facc15" : "#fecaca";
                    ctx.lineWidth = inSmoke ? 2.2 : 1.6;
                    ctx.stroke();

                    ctx.fillStyle = "#fde047";
                    ctx.font = inSmoke ? "900 17px 'Inter', sans-serif" : "900 12px 'Inter', sans-serif";
                    ctx.textAlign = "center";
                    ctx.textBaseline = "middle";
                    ctx.fillText("!", 0, 1);

                    if (inSmoke) {
                        ctx.font = "900 9px 'Share Tech Mono', monospace";
                        ctx.fillStyle = "#fef08a";
                        ctx.strokeStyle = "rgba(0, 0, 0, 0.9)";
                        ctx.lineWidth = 2.5;
                        ctx.strokeText("SMOKE", 0, triSize + 9);
                        ctx.fillText("SMOKE", 0, triSize + 9);
                    }

                    ctx.restore();
                }

                ctx.restore();
            }
        }
    }

    // 2. Exposed Target View: draw pulsing crimson sonar circle at feet of viewer's team while revealed by enemy Sixth Sense
    if (!isSpectator && enemyUntil > now) {
        const expRem = enemyUntil - now;
        const rawExpFade = expRem < FADE_OUT_SEC ? Math.max(0, expRem / FADE_OUT_SEC) : 1.0;
        const expFadeAlpha = rawExpFade * rawExpFade * (3 - 2 * rawExpFade);
        const exposedAllies = viewerTeam === "CT" ? (world.livingCT || []) : (world.livingT || []);

        if (expFadeAlpha > 0.01 && exposedAllies.length > 0) {
            const expPulse = (0.5 + 0.5 * Math.sin(now * 12)) * expFadeAlpha;

            ctx.save();
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.globalAlpha = expFadeAlpha;

            for (let i = 0; i < exposedAllies.length; i++) {
                const ally = exposedAllies[i];
                if (!ally || ally.isDead) continue;

                const sx = (ally.x - world.cameraX - screenWidth / 2) * zoom + screenWidth / 2;
                const sy = (ally.y - world.cameraY - screenHeight / 2) * zoom + screenHeight / 2;
                if (sx < -60 || sx > screenWidth + 60 || sy < -60 || sy > screenHeight + 60) continue;

                const ringR = (TORSO_RADIUS + 7) * zoom + expPulse * 4;
                ctx.strokeStyle = `rgba(239, 68, 68, ${(0.55 + 0.40 * expPulse).toFixed(2)})`;
                ctx.lineWidth = 2.2;
                ctx.beginPath();
                ctx.arc(sx, sy, ringR, 0, Math.PI * 2);
                ctx.stroke();

                ctx.strokeStyle = `rgba(250, 204, 21, ${(0.28 + 0.28 * expPulse).toFixed(2)})`;
                ctx.lineWidth = 1.2;
                ctx.setLineDash([5, 4]);
                ctx.beginPath();
                ctx.arc(sx, sy, ringR + 4.5, 0, Math.PI * 2);
                ctx.stroke();
                ctx.setLineDash([]);
            }

            ctx.restore();
        }
    }
}
