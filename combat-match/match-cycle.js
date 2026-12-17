/* ==========================================================================
   MATCH LIFECYCLE, ROUND TIMERS, ECONOMY SHOP, C4 EVENTS & KILL TRACKING
   ========================================================================== */
import {
    world,
    matchState,
    c4State,
    pincerState,
    ctPincerState,
    practiceState,
    C4_DETONATION_TIME,
    PRACTICE_DURATION,
    getDifficultyConfig,
    rnd,
    setRoundSeed,
    audio,
    updateCharacterLists,
    registerKillHandler,
    getFormattedPlayerTag,
    WEAPON_SKINS,
    artAssets,
    getEquippedSkinId,
    showAnnouncerBanner,
    resetTacticalIntelForRound,
    recordDeducedAWPNest,
    recordAWPDangerSpot,
    updateAWPDangerMemoryForNewRound,
    recordDoomMatchOutcome,
    resetApocalypseRoundState,
    spawnHEKillEffect
} from '../state.js';
import {
    MAP,
    T_STRATEGIES,
    CT_STRATEGIES,
    CT_DEFENSE_SPOTS,
    TACTICAL_CORNERS,
    STRATEGIC_POWER_POSITIONS,
    getClosestRouteIndex
} from '../js-map-physics/dedust2map.js';
import { getLineOfSight, getMapLineOfSight } from '../js-map-physics/map-physics.js';
import { WEAPONS } from './weapon-behavior.js';
import { Character } from './character.js';
import { getActiveCTCall, isGoldApexBot, syncEvolutionRoundState } from '../bot/bot-evolution.js';
import { buildExpertFinisherData } from '../expert-soul-harvest.js';
import { buildHardCaughtFinisherData } from '../hard-caught.js';

const GRENADE_META = {
    HEGRENADE: { flag: "hasHE", slot: 4 },
    SMOKE: { flag: "hasSmoke", slot: 5 },
    FLASH: { flag: "hasFlash", slot: 7 },
    MOLOTOV: { flag: "hasMolotov", slot: 8 }
};

/* ==========================================================================
   KILLER SUSPICION & SNIPER ORIGIN DEDUCTION
   ========================================================================== */
function deduceSniperOriginFromKill(victim, killer) {
    const shotAngle = Math.atan2(killer.y - victim.y, killer.x - victim.x);
    let bestAnchor = null;
    let bestScore = Infinity;

    for (let i = 0; i < TACTICAL_CORNERS.length; i++) {
        const c = TACTICAL_CORNERS[i];
        if (!getMapLineOfSight(c.x, c.y, victim.x, victim.y)) continue;
        const dKiller = Math.hypot(c.x - killer.x, c.y - killer.y);
        if (dKiller > 160) continue;
        if (dKiller < bestScore) {
            bestScore = dKiller;
            bestAnchor = c;
        }
    }

    if (!bestAnchor) {
        for (let i = 0; i < STRATEGIC_POWER_POSITIONS.length; i++) {
            const p = STRATEGIC_POWER_POSITIONS[i];
            const dKiller = Math.hypot(p.anchorX - killer.x, p.anchorY - killer.y);
            if (dKiller <= 165 && getMapLineOfSight(p.anchorX, p.anchorY, victim.x, victim.y)) {
                bestAnchor = { x: p.anchorX, y: p.anchorY };
                break;
            }
        }
    }

    if (bestAnchor) {
        return { x: bestAnchor.x, y: bestAnchor.y };
    }

    const estDist = Math.min(780, Math.hypot(killer.x - victim.x, killer.y - victim.y));
    const fuzzAng = shotAngle + (rnd() - 0.5) * 0.12;
    return {
        x: victim.x + Math.cos(fuzzAng) * estDist,
        y: victim.y + Math.sin(fuzzAng) * estDist
    };
}

export function registerKillerSuspicion(killer, victim, weaponName) {
    if (world.gameMode === "PRACTICE") return;
    if (!killer || !victim || killer.team === victim.team) return;
    const wep = WEAPONS[weaponName] || (killer.getWeapon ? killer.getWeapon() : null);
    const isAWPKill = Boolean((weaponName && weaponName.includes("AWP")) || (wep && wep.category === "sniper"));
    const wepCategory = isAWPKill ? "sniper" : (wep ? wep.category : "rifle");

    // Killfeed [AWP] + teammate death location allows inferring the sniper's angle even through smoke or fog-of-war
    if (!isAWPKill && !getLineOfSight(victim.x, victim.y, killer.x, killer.y)) return;

    const deducedPos = isAWPKill ? deduceSniperOriginFromKill(victim, killer) : { x: killer.x, y: killer.y };
    if (isAWPKill) {
        recordDeducedAWPNest(victim.team, deducedPos.x, deducedPos.y, "KILLFEED_AWP", 16.0);
        if (!c4State.isPlanted && getDifficultyConfig().allowAWPDangerSmoke) {
            recordAWPDangerSpot(
                victim.team,
                victim.x,
                victim.y,
                deducedPos.x,
                deducedPos.y,
                115 - matchState.roundTimer,
                matchState.roundNumber
            );
        }
    }

    const memoryList = world.teamSuspicionMemory[victim.team];
    const existing = memoryList.find(s => Math.hypot(s.x - killer.x, s.y - killer.y) < 90);
    if (existing) {
        existing.x = (existing.x + killer.x) * 0.5;
        existing.y = (existing.y + killer.y) * 0.5;
        existing.kills++;
        existing.weaponCategory = wepCategory;
        existing.lastKillRound = matchState.roundNumber;
        existing.clearedThisRound = false;
    } else {
        memoryList.push({
            id: Math.floor(Math.random() * 100000),
            x: killer.x,
            y: killer.y,
            kills: 1,
            weaponCategory: wepCategory,
            lastKillRound: matchState.roundNumber,
            clearedThisRound: false
        });
    }

    if (world.tacticalIntel && world.tacticalIntel.killerHotzones) {
        const hotzones = world.tacticalIntel.killerHotzones[victim.team];
        const existingHz = hotzones.find(h => Math.hypot(h.x - killer.x, h.y - killer.y) < 95);
        if (existingHz) {
            existingHz.x = (existingHz.x + killer.x) * 0.5;
            existingHz.y = (existingHz.y + killer.y) * 0.5;
            existingHz.kills++;
            existingHz.streak = (existingHz.streak || 1) + 1;
            existingHz.weaponCategory = wepCategory;
            existingHz.lastKillRound = matchState.roundNumber;
            existingHz.clearedThisRound = false;
        } else {
            hotzones.push({
                id: Math.floor(Math.random() * 100000),
                x: killer.x,
                y: killer.y,
                kills: 1,
                streak: 1,
                weaponCategory: wepCategory,
                lastKillRound: matchState.roundNumber,
                clearedThisRound: false,
                confirmedUntil: 0
            });
        }
    }
}

/* ==========================================================================
   MATCH & ROUND LIFECYCLE
   ========================================================================== */
let pendingRoundTimeout = null;

export function clearPendingRoundTimeout() {
    if (pendingRoundTimeout) {
        clearTimeout(pendingRoundTimeout);
        pendingRoundTimeout = null;
    }
}

export function runPracticeBotBuy(bot) {
    if (!bot || !bot.isBot) return;
    bot.money = 16000;

    const rifleKey = bot.team === "T" ? "AK47" : "M4A1";
    if (!bot.primaryKey || (bot.primaryKey !== "AWP" && bot.primaryKey !== rifleKey)) {
        bot.primaryKey = bot.archetype === "AWPER" ? "AWP" : rifleKey;
    }
    if (bot.secondaryKey !== "DEAGLE") {
        bot.secondaryKey = "DEAGLE";
    }

    bot.armor = 100;
    bot.hasHelmet = true;
    bot.hasDefuseKit = bot.team === "CT";
    bot.flashCount = 2;
    bot.hasHE = true;
    bot.hasSmoke = true;
    bot.hasMolotov = true;

    if (bot.primaryKey && WEAPONS[bot.primaryKey]) {
        bot.clips[bot.primaryKey] = WEAPONS[bot.primaryKey].clip;
        if (bot.reserves) bot.reserves[bot.primaryKey] = WEAPONS[bot.primaryKey].maxReserve;
    }
    if (bot.secondaryKey && WEAPONS[bot.secondaryKey]) {
        bot.clips[bot.secondaryKey] = WEAPONS[bot.secondaryKey].clip;
        if (bot.reserves) bot.reserves[bot.secondaryKey] = WEAPONS[bot.secondaryKey].maxReserve;
    }

    bot.selectSlot(bot.primaryKey ? 1 : 2);
    bot.equipTimer = 0;
}

export function respawnPracticeCharacter(char, spawnIdx = 0) {
    if (!char) return;
    const spawns = char.team === "CT" ? MAP.spawnsCT : MAP.spawnsT;
    const sp = spawns[Math.abs(spawnIdx) % spawns.length];

    if (!char.isBot) {
        char.isDead = false; // Preserve bought test loadout & refill HP/ammo
        char.resetForNewRound(sp.x, sp.y);
        char.money = 16000;
        char.armor = 100;
        char.hasHelmet = true;
        char.hasDefuseKit = char.team === "CT";
        char.angle = char.team === "CT" ? Math.PI : 0;
        char.apocalypseUsedAbilities = {};
        char.apocalypseUsedThisRound = false;
        char.apocalypseCooldownUntil = 0;
        char.hunterInstinctUntil = 0;
        char.hunterInstinctCastAt = 0;
        char.adrenalineUntil = 0;
        char.primeUtilityCharged = false;
        char.sixthSenseCastUntil = 0;
        char.apocalypseActivePopup = null;
    } else {
        char.isDead = true;
        char.resetForNewRound(sp.x, sp.y);
        char.angle = char.team === "CT" ? Math.PI : 0;
        char.practiceBuyWindow = 10.0;
        runPracticeBotBuy(char);
    }
}

export function startPracticeMatch(selectedTeam = "CT") {
    clearPendingRoundTimeout();
    audio.fadeOutLobbyMusic(1200);
    world.gameMode = "PRACTICE";
    world.playerTeam = selectedTeam;
    matchState.ctScore = 0;
    matchState.tScore = 0;
    matchState.roundNumber = 1;
    matchState.roundPhase = "COMBAT";
    matchState.freezeTimer = 0;
    matchState.roundTimer = PRACTICE_DURATION;
    matchState.lossStreakCT = 0;
    matchState.lossStreakT = 0;
    world.gameTime = 0;

    practiceState.timer = PRACTICE_DURATION;
    practiceState.playerImmune = false;
    practiceState.botsImmune = false;
    practiceState.botsFrozen = false;
    practiceState.showDamageMeter = false;
    practiceState.botBuyWindowTimer = 10.0;

    world.matchSeed = Math.floor(Math.random() * 100000);
    setRoundSeed(world.matchSeed);
    audio.resetRoundKillAudio();
    world.activeKillBanner = null;
    world.teamSuspicionMemory = { CT: [], T: [] };
    updateAWPDangerMemoryForNewRound(1, true);
    resetTacticalIntelForRound(true);
    world.playerDeathTime = -99;

    world.bullets = [];
    world.grenades = [];
    world.smokeClouds = [];
    world.smokeFireSparks = [];
    world.shockwaves = [];
    world.particles = [];
    world.decals = [];
    world.corpses = [];
    world.droppedWeapons = [];
    world.soundRipples = [];
    world.firePatches = [];
    world.squadHelpSignals = [];
    world.teamUtilityReservations = [];
    world.recentAcousticEvents = [];
    world.sharedEnemyIntelCT = {};
    world.sharedEnemyIntelT = {};
    world.activeAWPThreat = null;
    world.awpSwarmSignals = [];

    c4State.carrier = null;
    c4State.isDropped = false;
    c4State.isPlanted = false;
    c4State.plantSite = null;
    c4State.plantProgress = 0;
    c4State.defuseProgress = 0;
    c4State.designatedDefuser = null;
    c4State.c4Retriever = null;
    c4State.isBeingDefused = false;
    c4State.planter = null;

    window.dispatchEvent(new CustomEvent('cs:matchStart'));

    const pSpawns = selectedTeam === "CT" ? MAP.spawnsCT : MAP.spawnsT;
    world.player = new Character(1, getFormattedPlayerTag(), false, selectedTeam, pSpawns[0].x, pSpawns[0].y);
    world.player.money = 16000;
    world.player.armor = 100;
    world.player.hasHelmet = true;
    world.player.hasDefuseKit = selectedTeam === "CT";
    world.player.angle = selectedTeam === "CT" ? Math.PI : 0;

    const enemyTeam = selectedTeam === "CT" ? "T" : "CT";
    const botNames = enemyTeam === "CT"
        ? ["Alpha", "Bravo", "Charlie", "Delta", "Echo"]
        : ["Viper", "Ghost", "Reaper", "Shadow", "Titan"];
    const bSpawns = enemyTeam === "CT" ? MAP.spawnsCT : MAP.spawnsT;

    world.bots = [];
    for (let i = 0; i < 5; i++) {
        const sp = bSpawns[i % bSpawns.length];
        world.bots.push(new Character(i + 2, botNames[i], true, enemyTeam, sp.x, sp.y));
    }

    assignBotArchetypes();
    world.bots.forEach((bot, idx) => respawnPracticeCharacter(bot, idx));
    updateCharacterLists();

    document.getElementById('start-screen')?.classList.add('hidden');
    document.getElementById('gameover-screen')?.classList.add('hidden');
    document.getElementById('hud-overlay')?.classList.remove('hidden');

    world.gameState = "PLAYING";
    showAnnouncerBanner("PRACTICE MODE", "30:00 TDM — [B] BUY ANYWHERE & SANDBOX CONTROLS");
}

export function switchPracticeTeam() {
    if (world.gameMode !== "PRACTICE" || !world.player) return;

    world.playerTeam = world.playerTeam === "CT" ? "T" : "CT";
    const enemyTeam = world.playerTeam === "CT" ? "T" : "CT";

    resetApocalypseRoundState();
    world.player.team = world.playerTeam;
    respawnPracticeCharacter(world.player, 0);

    const botNames = enemyTeam === "CT"
        ? ["Alpha", "Bravo", "Charlie", "Delta", "Echo"]
        : ["Viper", "Ghost", "Reaper", "Shadow", "Titan"];

    world.bots.forEach((bot, idx) => {
        bot.team = enemyTeam;
        bot.name = botNames[idx % botNames.length];
        bot.primaryKey = null;
        respawnPracticeCharacter(bot, idx);
    });

    assignBotArchetypes();
    world.bots.forEach(bot => {
        bot.practiceBuyWindow = 10.0;
        runPracticeBotBuy(bot);
    });

    updateCharacterLists();
    window.dispatchEvent(new CustomEvent('cs:buyUpdated'));
    showAnnouncerBanner("TEAM SWITCHED", `NOW PLAYING AS ${world.playerTeam === "CT" ? "COUNTER-TERRORIST" : "TERRORIST"}`);
}

export function startNewMatch(selectedTeam) {
    clearPendingRoundTimeout();
    audio.fadeOutLobbyMusic(1200);
    world.gameMode = "MATCH";
    world.playerTeam = selectedTeam;
    matchState.ctScore = 0;
    matchState.tScore = 0;
    matchState.roundNumber = 1;
    matchState.lossStreakCT = 0;
    matchState.lossStreakT = 0;
    world.gameTime = 0;

    world.matchSeed = Math.floor(Math.random() * 100000);
    world.teamSuspicionMemory = { CT: [], T: [] };
    updateAWPDangerMemoryForNewRound(1, true);
    world.playerDeathTime = -99;
    world.midBotSpotWeights = {
        MID_1516_940: 1.0,
        MID_1454_755: 1.0,
        MID_1547_1262: 1.0,
        MID_1702_1410: 1.0,
        STRENGTHEN_A: 1.0,
        STRENGTHEN_B: 1.0
    };
    resetTacticalIntelForRound(true);
    resetApocalypseRoundState();
    world.decals = [];
    world.killFinishers = [];
    world.heKillEffects = [];
    world.botKillBanners = [];
    world.hitmarkers = [];
    world.directionalIndicators = [];
    world.activeKillBanner = null;
    world.activeStreakBanner = null;
    world.cameraShake = 0;
    world.cameraRecoilX = 0;
    world.cameraRecoilY = 0;
    world.cameraZoom = 1.0;
    const kfStart = document.getElementById('killfeed');
    if (kfStart) kfStart.innerHTML = '';

    window.dispatchEvent(new CustomEvent('cs:matchStart'));

    world.player = new Character(1, getFormattedPlayerTag(), false, world.playerTeam, 0, 0);

    world.bots = [];
    const enemyTeam = world.playerTeam === "CT" ? "T" : "CT";
    const ctBotNames = ["Alpha", "Bravo", "Charlie", "Delta", "Echo"];
    const tBotNames = ["Viper", "Ghost", "Reaper", "Shadow", "Titan"];

    const friendlyNames = world.playerTeam === "CT" ? ctBotNames : tBotNames;
    const enemyNames = enemyTeam === "CT" ? ctBotNames : tBotNames;

    let nextId = 2;
    for (let i = 0; i < 4; i++) {
        world.bots.push(new Character(nextId++, friendlyNames[i], true, world.playerTeam, 0, 0));
    }
    for (let i = 0; i < 5; i++) {
        world.bots.push(new Character(nextId++, enemyNames[i], true, enemyTeam, 0, 0));
    }

    updateCharacterLists();

    document.getElementById('start-screen')?.classList.add('hidden');
    document.getElementById('gameover-screen')?.classList.add('hidden');
    document.getElementById('hud-overlay')?.classList.remove('hidden');

    startRound();
}

export function assignBotArchetypes() {
    const ctBots = world.bots.filter(b => b.team === "CT");
    const tBots = world.bots.filter(b => b.team === "T");

    const ctArchetypes = ["AWPER", "ENTRY", "SUPPORT", "ANCHOR", "ANCHOR"];

    const ctCall = getActiveCTCall();
    let chosenFormation;
    if (world.playerTeam === "CT") {
        const CT_4_BY_CALL = {
            BALANCED:       ["PATROL_A", "PATROL_A", "PATROL_B", "MID_DOORS"],
            STACK_A:        ["PATROL_A", "PATROL_A", "PATROL_A", "PATROL_B"],
            STACK_B:        ["PATROL_A", "PATROL_B", "PATROL_B", "PATROL_B"],
            MID_CRUNCH:     ["PATROL_A", "MID_DOORS", "MID_DOORS", "PATROL_B"],
            HEAVY_A_NO_MID: ["PATROL_A", "PATROL_A", "PATROL_A", "PATROL_B"],
            HEAVY_B_NO_MID: ["PATROL_A", "PATROL_B", "PATROL_B", "PATROL_B"]
        };
        const FORMATIONS_4_BOTS = [
            ["PATROL_A", "PATROL_A", "PATROL_B", "MID_DOORS"],
            ["PATROL_A", "PATROL_B", "PATROL_B", "MID_DOORS"],
            ["PATROL_A", "PATROL_A", "PATROL_B", "PATROL_B"]
        ];
        chosenFormation = (ctCall && CT_4_BY_CALL[ctCall.formation])
            ? CT_4_BY_CALL[ctCall.formation]
            : FORMATIONS_4_BOTS[Math.floor(rnd() * FORMATIONS_4_BOTS.length)];
    } else {
        const CT_5_BY_CALL = {
            BALANCED:       ["PATROL_A", "PATROL_A", "MID_DOORS", "PATROL_B", "PATROL_B"],
            STACK_A:        ["PATROL_A", "PATROL_A", "PATROL_A", "MID_DOORS", "PATROL_B"],
            STACK_B:        ["PATROL_A", "PATROL_B", "PATROL_B", "PATROL_B", "MID_DOORS"],
            MID_CRUNCH:     ["PATROL_A", "MID_DOORS", "MID_DOORS", "PATROL_B", "PATROL_B"],
            HEAVY_A_NO_MID: ["PATROL_A", "PATROL_A", "PATROL_A", "PATROL_B", "PATROL_B"],
            HEAVY_B_NO_MID: ["PATROL_A", "PATROL_A", "PATROL_B", "PATROL_B", "PATROL_B"]
        };
        const FORMATIONS_5_BOTS = [
            ["PATROL_A", "PATROL_A", "MID_DOORS", "PATROL_B", "PATROL_B"],
            ["PATROL_A", "PATROL_A", "MID_DOORS", "PATROL_B", "PATROL_B"],
            ["PATROL_A", "PATROL_A", "MID_DOORS", "PATROL_B", "PATROL_B"],
            ["PATROL_A", "PATROL_A", "PATROL_A", "MID_DOORS", "PATROL_B"],
            ["PATROL_A", "PATROL_B", "PATROL_B", "PATROL_B", "MID_DOORS"]
        ];
        chosenFormation = (ctCall && CT_5_BY_CALL[ctCall.formation])
            ? CT_5_BY_CALL[ctCall.formation]
            : FORMATIONS_5_BOTS[Math.floor(rnd() * FORMATIONS_5_BOTS.length)];
    }

    const availableASpots = ["A_LONG_CORNER", "A_SITE_PILLAR", "A_SHORT_DOOR", "A_EAST_CUBBY"];
    for (let i = availableASpots.length - 1; i > 0; i--) {
        const j = Math.floor(rnd() * (i + 1));
        [availableASpots[i], availableASpots[j]] = [availableASpots[j], availableASpots[i]];
    }

    const availableBSpots = ["B_DOOR_CHOKE", "B_ANT_HILL_CHOKE", "B_EAST_CUBBY"];
    for (let i = availableBSpots.length - 1; i > 0; i--) {
        const j = Math.floor(rnd() * (i + 1));
        [availableBSpots[i], availableBSpots[j]] = [availableBSpots[j], availableBSpots[i]];
    }

    if (!world.midBotSpotWeights) {
        world.midBotSpotWeights = {
            MID_1516_940: 1.0,
            MID_1454_755: 1.0,
            MID_1547_1262: 1.0,
            MID_1702_1410: 1.0,
            STRENGTHEN_A: 1.0,
            STRENGTHEN_B: 1.0
        };
    }

    // 6 equal-start options for the Mid CT bot with unobstructed sightlines down Mid & Connector
    const MID_BOT_OPTIONS = [
        // 1. Mid Bunker North-West Corner: looks cleanly through the Mid Doors opening (1290, 1080)
        { key: "MID_1516_940", strat: "MID_DOORS", spot: { id: "MID_1516_940", name: "Mid L-Bunker North", x: 1495, y: 1020, angle: Math.atan2(1080 - 1020, 1290 - 1495), site: "MID" } },
        // 2. Upper-Mid Pillar West Edge: watches down the full Mid corridor toward (1385, 1080)
        { key: "MID_1454_755", strat: "MID_DOORS", spot: { id: "MID_1454_755", name: "Upper Mid Pillar", x: 1434, y: 805, angle: Math.atan2(1080 - 805, 1385 - 1434), site: "MID" } },
        // 3. South-West Mid Bunker Corner: watches diagonally through Mid Doors (1290, 1080)
        { key: "MID_1547_1262", strat: "MID_DOORS", spot: { id: "MID_1547_1262", name: "South-West Mid Watch", x: 1547, y: 1272, angle: Math.atan2(1080 - 1272, 1290 - 1547), site: "MID" } },
        // 4. Mid-to-Ant-Hill Connector: hugs east edge of pillar (1690) and watches south into Ant-Hill (1733, 1540)
        { key: "MID_1702_1410", strat: "MID_DOORS", spot: { id: "MID_1702_1410", name: "Mid Connector Watch", x: 1712, y: 1425, angle: Math.PI / 2, site: "MID" } },
        { key: "STRENGTHEN_A", strat: "PATROL_A", spot: null },
        { key: "STRENGTHEN_B", strat: "PATROL_B", spot: null }
    ];

    const usedMidKeys = new Set();
    const pickWeightedMidOption = () => {
        const available = MID_BOT_OPTIONS.filter(o => !usedMidKeys.has(o.key));
        const pool = available.length > 0 ? available : MID_BOT_OPTIONS;
        let totalWeight = 0;
        for (let i = 0; i < pool.length; i++) {
            totalWeight += (world.midBotSpotWeights[pool[i].key] ?? 1.0);
        }
        let roll = rnd() * totalWeight;
        for (let i = 0; i < pool.length; i++) {
            const opt = pool[i];
            roll -= (world.midBotSpotWeights[opt.key] ?? 1.0);
            if (roll <= 0) {
                usedMidKeys.add(opt.key);
                return opt;
            }
        }
        usedMidKeys.add(pool[0].key);
        return pool[0];
    };

    let aSpotIdx = 0;
    let bSpotIdx = 0;

    ctBots.forEach((bot, idx) => {
        bot.archetype = ctArchetypes[idx % ctArchetypes.length];
        bot.aggroFactor = bot.archetype === "ENTRY" ? 0.9 : (bot.archetype === "AWPER" ? 0.35 : 0.65);
        bot.retakeGroup = (idx % 2 === 0) ? "RAMP" : "CATWALK";
        const ctDiffCfg = getDifficultyConfig();
        bot.humanReactionDelay = (ctDiffCfg.reactionMin !== undefined && ctDiffCfg.reactionMax !== undefined)
            ? (ctDiffCfg.reactionMin + rnd() * (ctDiffCfg.reactionMax - ctDiffCfg.reactionMin))
            : (((bot.archetype === "AWPER" || bot.archetype === "ENTRY")
                ? (0.1575 + rnd() * 0.03)
                : (0.1675 + rnd() * 0.04)) * ctDiffCfg.reactionMult);

        let assignedStratKey = chosenFormation[idx % chosenFormation.length];
        bot.midOptionKey = null;
        bot.assignedMidSpot = null;

        if (assignedStratKey === "MID_DOORS") {
            const chosenOpt = pickWeightedMidOption();
            assignedStratKey = chosenOpt.strat;
            bot.midOptionKey = chosenOpt.key;
            bot.assignedMidSpot = chosenOpt.spot;
        }

        bot.assignedCTStrat = CT_STRATEGIES[assignedStratKey];
        bot.role = bot.assignedCTStrat.name;
        bot.planIndex = 0;
        bot.maxPlanIndex = 0;
        bot.isFollowingPlanRoute = true;
        bot.patrolTargetWp = null;
        bot.dynamicDefensePos = null;
        bot.lastKillRepositionCount = bot.kills || 0;
        bot.anchorHoldTimer = 0;
        bot.isAggroPushing = false;
        bot.aggroPushCompleted = false;
        bot.ctAggroPushTarget = null;

        if (assignedStratKey === "PATROL_A") {
            const spotId = availableASpots[aSpotIdx % availableASpots.length];
            bot.assignedDefenseSpot = CT_DEFENSE_SPOTS.find(s => s.id === spotId) || null;
            aSpotIdx++;
        } else if (assignedStratKey === "PATROL_B") {
            const spotId = availableBSpots[bSpotIdx % availableBSpots.length];
            bot.assignedDefenseSpot = CT_DEFENSE_SPOTS.find(s => s.id === spotId) || null;
            bSpotIdx++;
        } else {
            bot.assignedDefenseSpot = bot.assignedMidSpot || null;
        }
    });

    const tDiffCfg = getDifficultyConfig();
    const tArchetypes = ["ENTRY", "AWPER", "SUPPORT", "ANCHOR", "ANCHOR"];
    tBots.forEach((bot, idx) => {
        bot.archetype = tArchetypes[idx % tArchetypes.length];
        bot.aggroFactor = bot.archetype === "ENTRY" ? 0.95 : (bot.archetype === "AWPER" ? 0.30 : 0.7);
        bot.squadGroup = (idx % 2 === 0) ? "ALPHA" : "BRAVO";
        bot.humanReactionDelay = (tDiffCfg.reactionMin !== undefined && tDiffCfg.reactionMax !== undefined)
            ? (tDiffCfg.reactionMin + rnd() * (tDiffCfg.reactionMax - tDiffCfg.reactionMin))
            : (((bot.archetype === "AWPER" || bot.archetype === "ENTRY")
                ? (0.1575 + rnd() * 0.03)
                : (0.1675 + rnd() * 0.04)) * tDiffCfg.reactionMult);
    });
}

export function startRound() {
    setRoundSeed(world.matchSeed + matchState.roundNumber * 10007);
    audio.resetRoundKillAudio();

    matchState.roundPhase = "BUY_TIME";
    matchState.freezeTimer = 10;
    matchState.roundTimer = 115;
    world.activeKillBanner = null;
    world.activeStreakBanner = null;
    world.botKillBanners = [];
    world.killFinishers = [];
    world.heKillEffects = [];
    world.hitmarkers = [];
    world.directionalIndicators = [];
    world.decals = [];
    resetApocalypseRoundState();
    const kfRound = document.getElementById('killfeed');
    if (kfRound) kfRound.innerHTML = '';

    world.squadHelpSignals = [];
    world.teamUtilityReservations = [];
    world.recentAcousticEvents = [];
    world.sharedEnemyIntelCT = {};
    world.sharedEnemyIntelT = {};
    world.activeAWPThreat = null;
    world.awpSwarmSignals = [];
    world.lastEnemyIntelTimeCT = world.gameTime;
    world.lastEnemyIntelTimeT = world.gameTime;

    c4State.carrier = null;
    c4State.isDropped = false;
    c4State.isPlanted = false;
    c4State.plantSite = null;
    c4State.timer = C4_DETONATION_TIME;
    c4State.plantProgress = 0;
    c4State.defuseProgress = 0;
    c4State.designatedDefuser = null;
    c4State.c4Retriever = null;
    c4State.isBeingDefused = false;
    c4State.ctRetakeAnnounced = false;
    c4State.evacAnnounced = false;
    c4State.planter = null;
    c4State.ctSeenDropped = false;
    c4State.ctSeenRecovered = false;
    c4State.lastDefuseSoundTime = -99;

    pincerState.alphaStaged = false;
    pincerState.bravoStaged = false;
    pincerState.breachInitiated = false;
    pincerState.stagingTimer = 0;

    ctPincerState.alphaStaged = false;
    ctPincerState.bravoStaged = false;
    ctPincerState.breachInitiated = false;
    ctPincerState.stagingTimer = 0;

    world.bullets = [];
    world.grenades = [];
    world.smokeClouds = [];
    world.smokeFireSparks = [];
    world.shockwaves = [];
    world.particles = [];
    world.corpses = [];
    world.droppedWeapons = [];
    world.soundRipples = [];
    world.firePatches = [];

    for (const team in world.teamSuspicionMemory) {
        world.teamSuspicionMemory[team].forEach(s => { s.clearedThisRound = false; });
    }
    resetTacticalIntelForRound(false);
    updateAWPDangerMemoryForNewRound(matchState.roundNumber, false);

    const ctList = [world.player, ...world.bots].filter(e => e && e.team === "CT");
    ctList.forEach((ct, idx) => {
        const sp = MAP.spawnsCT[idx % MAP.spawnsCT.length];
        ct.resetForNewRound(sp.x, sp.y);
        ct.angle = Math.PI;
        if (ct.isBot) ct.spawnExitDelay = idx * 0.08;
    });

    const tList = [world.player, ...world.bots].filter(e => e && e.team === "T");
    tList.forEach((t, idx) => {
        const sp = MAP.spawnsT[idx % MAP.spawnsT.length];
        t.resetForNewRound(sp.x, sp.y);
        if (t.isBot) t.spawnExitDelay = idx * 0.08;
    });

    assignBotArchetypes();

    const randomT = tList[Math.floor(rnd() * tList.length)];
    if (randomT) {
        randomT.hasC4 = true;
        c4State.carrier = randomT;
    }

    const T_STRATEGY_WEIGHTS = {
        // Site A strategies (8 × 2.5 = 20.0 total)
        DIRECT_A_LONG: 2.5,
        GARDEN_A_SHORT: 2.5,
        TOP_MID_A_SHORT: 2.5,
        SPLIT_A: 2.5,
        SPLIT_A_LONG_GAP_SHORT: 2.5,
        A_SHORT_GAP_WRAP_LONG: 2.5,
        MID_TO_A: 2.5,
        SPLIT_MID_CATWALK_A_SHORT: 2.5,
        // Site B strategies (10 × 2.0 = 20.0 total — all 3 Maze tunnels equal)
        MAZE_TOP_LANE_RUSH: 2.0,
        MAZE_MID_LANE_RUSH: 2.0,
        MAZE_BOTTOM_LANE_RUSH: 2.0,
        MAZE_TOP_BOTTOM_PINCER: 2.0,
        MAZE_MID_BOTTOM_PINCER: 2.0,
        SPLIT_B_MID: 2.0,
        MID_TO_B_DOORS: 2.0,
        SPLIT_MID_MAZE_B_DOORS: 2.0,
        MID_CONNECTOR_MAZE_TOP_MID: 2.0,
        MID_CONNECTOR_MAZE_BOTTOM: 2.0
    };

    const isOpeningMidOrCTHalf = (k) => {
        const st = T_STRATEGIES[k];
        if (!st) return true;
        const pts = [...(st.carrierRoute || []), ...(st.supportRoute || [])];
        return pts.some(pt =>
            (pt.x >= 1180 && pt.y >= 740 && pt.y <= 1450) ||
            (pt.x >= 2120 && pt.y >= 460 && pt.y <= 1450)
        );
    };
    const filteredStratKeys = Object.keys(T_STRATEGIES).filter(k => !isOpeningMidOrCTHalf(k));
    const stratKeys = filteredStratKeys.length > 0 ? filteredStratKeys : Object.keys(T_STRATEGIES);
    let totalStratWeight = 0;
    for (let i = 0; i < stratKeys.length; i++) {
        totalStratWeight += (T_STRATEGY_WEIGHTS[stratKeys[i]] ?? 1.0);
    }
    let stratRoll = rnd() * totalStratWeight;
    let pickedStratKey = stratKeys[0];
    for (let i = 0; i < stratKeys.length; i++) {
        const k = stratKeys[i];
        stratRoll -= (T_STRATEGY_WEIGHTS[k] ?? 1.0);
        if (stratRoll <= 0) {
            pickedStratKey = k;
            break;
        }
    }
    world.currentTStrategyKey = pickedStratKey;
    const activeStrat = T_STRATEGIES[world.currentTStrategyKey];

    tList.forEach(t => {
        t.assignedSite = activeStrat.targetSite;
        t.executePhase = "BREACH";
        t.assemblyTimer = 0;
        t.siteObjectiveLock = true;
        const useAlphaRoute = t.hasC4 || t.squadGroup === "ALPHA" || !activeStrat.isSplit;
        const planPath = useAlphaRoute ? activeStrat.carrierRoute : activeStrat.supportRoute;
        t.planIndex = getClosestRouteIndex(t.x, t.y, planPath);
        t.maxPlanIndex = t.planIndex;
        t.isFollowingPlanRoute = true;
    });

    if (!activeStrat.isSplit) {
        pincerState.breachInitiated = true;
    }

    triggerBotShopping();
    updateCharacterLists();

    world.gameState = "PLAYING";

    if (world.playerTeam === "CT") {
        showAnnouncerBanner(`ROUND ${matchState.roundNumber}`, `DEFEND BOMBSITES A & B`);
    } else {
        showAnnouncerBanner(`ROUND ${matchState.roundNumber}`, `STRATEGY: ${activeStrat.name}`);
    }
}

export function endRound(winningTeam, reasonText, force = false) {
    if (matchState.roundPhase === "ROUND_END" && !force) return;
    matchState.roundPhase = "ROUND_END";

    if (winningTeam === "CT") {
        matchState.ctScore++;
        matchState.lossStreakCT = 0;
        matchState.lossStreakT++;
        audio.announce("Counter-Terrorists win", "ALL", true);
        showAnnouncerBanner("COUNTER-TERRORISTS WIN", reasonText, "ALL", "CT");
    } else {
        matchState.tScore++;
        matchState.lossStreakT = 0;
        matchState.lossStreakCT++;
        audio.announce("Terrorists win", "ALL", true);
        showAnnouncerBanner("TERRORISTS WIN", reasonText, "ALL", "T");
    }

    distributeEconomyRewards(winningTeam);
    syncEvolutionRoundState();

    clearPendingRoundTimeout();
    pendingRoundTimeout = setTimeout(() => {
        pendingRoundTimeout = null;
        if (world.gameMode === "PRACTICE" || world.gameState === "START") return;
        if (matchState.ctScore >= 16 || matchState.tScore >= 16) {
            triggerMatchVictory();
        } else {
            if (matchState.roundNumber === 15) {
                const tempScore = matchState.ctScore;
                matchState.ctScore = matchState.tScore;
                matchState.tScore = tempScore;

                matchState.lossStreakCT = 0;
                matchState.lossStreakT = 0;

                world.playerTeam = world.playerTeam === "CT" ? "T" : "CT";
                if (world.player) world.player.team = world.playerTeam;
                world.bots.forEach(b => { b.team = b.team === "CT" ? "T" : "CT"; });

                [world.player, ...world.bots].filter(Boolean).forEach(ent => {
                    ent.resetForHalftime();
                });

                showAnnouncerBanner("HALFTIME", "TEAMS SWAPPING SIDES!");
                world.teamSuspicionMemory = { CT: [], T: [] };
                updateAWPDangerMemoryForNewRound(16, true);
                world.midBotSpotWeights = {
                    MID_1516_940: 1.0,
                    MID_1454_755: 1.0,
                    MID_1547_1262: 1.0,
                    MID_1702_1410: 1.0,
                    STRENGTHEN_A: 1.0,
                    STRENGTHEN_B: 1.0
                };
                resetTacticalIntelForRound(true);
            }
            matchState.roundNumber++;
            startRound();
        }
    }, 4000);
}

export function distributeEconomyRewards(winningTeam) {
    const allEntities = [world.player, ...world.bots].filter(Boolean);

    allEntities.forEach(ent => {
        let reward = 0;
        if (ent.team === winningTeam) {
            reward = 3250;
        } else {
            const streak = ent.team === "CT" ? matchState.lossStreakCT : matchState.lossStreakT;
            reward = Math.min(3400, 1400 + (streak - 1) * 500);
            if (ent.team === "T" && (c4State.isPlanted || c4State.plantSite)) reward += 800;
        }
        ent.money = Math.min(16000, ent.money + reward);
    });
}

export function triggerMatchVictory() {
    const winningTeam = matchState.ctScore >= matchState.tScore ? "CT" : "T";
    try {
        recordDoomMatchOutcome(winningTeam === world.playerTeam);
    } catch (err) {
        console.error("DOOM mutation update failed:", err);
    }

    world.gameState = "GAMEOVER";
    document.getElementById('buy-menu')?.classList.add('hidden');
    document.getElementById('scoreboard')?.classList.add('hidden');
    document.getElementById('gameover-screen')?.classList.remove('hidden');

    try {
        window.dispatchEvent(new CustomEvent('cs:matchVictory'));
    } catch (err) {
        console.error("Match victory UI handler failed:", err);
    }
}

/* ==========================================================================
   KILL TRACKING, KILLFEED & ROUND WIN CHECKS
   ========================================================================== */
export function handleKill(killer, victim, isHeadshot, weaponName) {
    const isTeamkill = Boolean(killer && victim && killer.team === victim.team);
    if (killer && !isTeamkill) {
        killer.kills++;
        if (world.gameMode !== "PRACTICE") {
            const matchedWep = WEAPONS[weaponName] ||
                Object.values(WEAPONS).find(w => w && w.name === weaponName) ||
                (weaponName === "HE GRENADE" ? WEAPONS.HEGRENADE : null) ||
                (weaponName === "MOLOTOV" ? WEAPONS.MOLOTOV : null);
            const reward = matchedWep?.killReward ?? 300;
            killer.money = Math.min(16000, (killer.money || 0) + reward);
        }
    }

    const wepUpper = String(weaponName || "").toUpperCase();
    const isHEKill = wepUpper === "HE GRENADE" || wepUpper === "HEGRENADE";
    if (isHEKill && killer && victim && killer !== victim && !isTeamkill &&
        (killer === world.player || isGoldApexBot(killer))) {
        spawnHEKillEffect(killer, victim);
    }

    // If the Mid CT bot dies within the first 20s nearby his chosen defense spot/site, halve that option's probability next round
    if (victim && victim.isBot && victim.team === "CT" && victim.midOptionKey && world.midBotSpotWeights) {
        const roundElapsed = 115 - matchState.roundTimer;
        if (roundElapsed <= 20.0) {
            let diedNearAssignedArea = false;
            if (victim.midOptionKey === "STRENGTHEN_A") {
                diedNearAssignedArea = (victim.x >= 1350 && victim.y <= 720);
            } else if (victim.midOptionKey === "STRENGTHEN_B") {
                diedNearAssignedArea = (victim.x >= 1550 && victim.y >= 1320);
            } else if (victim.assignedMidSpot) {
                diedNearAssignedArea = Math.hypot(victim.x - victim.assignedMidSpot.x, victim.y - victim.assignedMidSpot.y) <= 340;
            }

            if (diedNearAssignedArea) {
                const curWeight = world.midBotSpotWeights[victim.midOptionKey] ?? 1.0;
                world.midBotSpotWeights[victim.midOptionKey] = Math.max(0.05, curWeight * 0.5);
            }
        }
    }

    if (killer === world.player && victim !== world.player && !isTeamkill) {
        audio.playPlayerKillAudio();
        const weaponKey = killer.getEquippedKey ? killer.getEquippedKey() : weaponName;
        const skinId = killer.activeWeaponSkins?.[weaponKey] || getEquippedSkinId(weaponKey) || null;
        window.dispatchEvent(new CustomEvent('cs:playerKill', {
            detail: {
                isHeadshot,
                weaponName,
                weaponKey,
                skinId,
                victimName: victim.name,
                victimTeam: victim.team,
                skin: skinId
            }
        }));
    } else if (killer && victim && killer !== victim && !isTeamkill && isGoldApexBot(killer)) {
        // Ascended Gold Enemy Bots: trigger full kill effect (CT = Hard Caught, T = Expert Soul Harvest)
        // + weapon skin kill banner on ANY kill (player or teammate bot), with anti-lag caps
        const nowSec = performance.now() / 1000;
        if (!Array.isArray(world.killFinishers)) world.killFinishers = [];
        if (world.killFinishers.length >= 4) world.killFinishers.shift();

        if (killer.team === "CT") {
            const hcData = buildHardCaughtFinisherData(killer, victim, {
                isPlayerKill: false,
                isUsingHardBadge: false,
                isPracticeMode: false,
                isEligibleDifficulty: false,
                botShowcaseTier: 5,
                isHeadshot,
                killerName: killer.name
            });
            world.killFinishers.push({
                themeKey: "HARD",
                x: victim.x,
                y: victim.y,
                startTime: nowSec,
                killer,
                victim,
                isBotFinisher: true,
                ...hcData
            });
        } else {
            const expData = buildExpertFinisherData(killer, victim, {
                isPlayerKill: false,
                isUsingExpertBadge: false,
                isExpertMode: false,
                isPracticeMode: false,
                botShowcaseTier: 5,
                allowShake: false,
                killerName: killer.name
            });
            world.killFinishers.push({
                themeKey: "EXPERT",
                x: victim.x,
                y: victim.y,
                startTime: nowSec,
                killer,
                victim,
                isBotFinisher: true,
                ...expData
            });
        }

        // Bot Weapon Skin Kill Banner (compact, capped at 3 concurrent, replaces same bot's old banner)
        const resolveWepKey = () => {
            const eq = killer.getEquippedKey ? killer.getEquippedKey() : null;
            if (eq && killer.activeWeaponSkins?.[eq]) return eq;
            const upper = String(weaponName || "").toUpperCase();
            if (upper.includes("AK")) return "AK47";
            if (upper.includes("M4A1")) return "M4A1";
            if (upper.includes("AWP")) return "AWP";
            if (upper.includes("VECTOR")) return "VECTOR";
            if (upper.includes("MP5")) return "MP5";
            if (upper.includes("DEAGLE") || upper.includes("DESERT")) return "DEAGLE";
            if (upper.includes("DUAL") || upper.includes("BERETTA")) return "DUALIES";
            return eq;
        };
        const bWepKey = resolveWepKey();
        const bSkinId = bWepKey ? killer.activeWeaponSkins?.[bWepKey] : null;
        if (bSkinId) {
            artAssets.preloadAllSkins('./');
            if (!Array.isArray(world.botKillBanners)) world.botKillBanners = [];
            for (let bIdx = world.botKillBanners.length - 1; bIdx >= 0; bIdx--) {
                if (world.botKillBanners[bIdx].killer === killer) {
                    world.botKillBanners.splice(bIdx, 1);
                }
            }
            if (world.botKillBanners.length >= 3) world.botKillBanners.shift();
            world.botKillBanners.push({
                killer,
                skinId: bSkinId,
                weaponKey: bWepKey,
                isHeadshot: Boolean(isHeadshot),
                startTime: nowSec,
                lastX: killer.x,
                lastY: killer.y,
                lastAngle: killer.angle || 0
            });
        }
    }

    world.squadHelpSignals = world.squadHelpSignals.filter(
        s => s.victim !== victim && s.targetEnemy !== victim && s.attacker !== victim
    );

    // Clear active AWP signals & deduced nests if an AWPer was eliminated
    if (world.activeAWPThreat?.shooter === victim) {
        world.activeAWPThreat = null;
    }
    world.awpSwarmSignals = world.awpSwarmSignals.filter(s => s.awper !== victim);
    if (victim && (victim.primaryKey === "AWP" || victim.archetype === "AWPER")) {
        const opposingTeam = victim.team === "CT" ? "T" : "CT";
        const nests = world.tacticalIntel?.deducedAWPNests?.[opposingTeam];
        if (nests) {
            for (let i = nests.length - 1; i >= 0; i--) {
                if (Math.hypot(nests[i].x - victim.x, nests[i].y - victim.y) < 180) {
                    nests.splice(i, 1);
                }
            }
        }
    }

    registerKillerSuspicion(killer, victim, weaponName);

    const isAWPKill = Boolean((weaponName && weaponName.includes("AWP")) || (killer && killer.getEquippedKey && killer.getEquippedKey() === "AWP"));
    const maxTraders = getDifficultyConfig().maxTraders ?? 2;
    if (killer && killer !== victim && !isTeamkill && maxTraders > 0) {
        // Lock forward gaze for any teammate who saw the ally die inside their forward 120° cone
        world.bots.forEach(b => {
            if (!b || b.isDead || b.team !== victim.team || b === victim) return;
            const dVictim = Math.hypot(victim.x - b.x, victim.y - b.y);
            if (dVictim > 560) return;
            const angToVictim = Math.atan2(victim.y - b.y, victim.x - b.x);
            const inForwardCone = Math.abs(Math.atan2(Math.sin(angToVictim - b.angle), Math.cos(angToVictim - b.angle))) <= (60 * Math.PI / 180);
            if (inForwardCone && getMapLineOfSight(b.x, b.y, victim.x, victim.y)) {
                b.witnessedAllyDeathAngle = Math.atan2(killer.y - b.y, killer.x - b.x);
                b.witnessedAllyDeathUntil = world.gameTime + 2.8;
            }
        });

        // Assign up to a 2-bot synchronized trade-frag pair within 450px of the fallen teammate
        const tradeCandidates = world.bots.filter(
            b => b && !b.isDead && b.team === victim.team && b !== victim && Math.hypot(b.x - victim.x, b.y - victim.y) < 450
        );
        if (tradeCandidates.length > 0) {
            tradeCandidates.sort((a, b) => Math.hypot(a.x - victim.x, a.y - victim.y) - Math.hypot(b.x - victim.x, b.y - victim.y));
            const eligibleTraders = tradeCandidates.filter(t => {
                const distToKiller = Math.hypot(killer.x - t.x, killer.y - t.y);
                // Punish enemy AWPer's 1.25s un-scoped bolt rechamber window up to 480px
                return !isAWPKill || distToKiller <= 480 || t.getEquippedKey() === "AWP";
            }).slice(0, maxTraders);

            eligibleTraders.forEach((trader, idx) => {
                trader.tradeTarget = killer;
                trader.tradeTimer = 3.2;
                trader.tradeRoleIndex = idx; // 0 = tight point angle, 1 = wider crossfire/stagger angle
                trader.tradePartner = eligibleTraders[1 - idx] || null;
                trader.tradeDeathPos = { x: victim.x, y: victim.y };
                trader.tradeStartTime = world.gameTime;
                if (trader.activeSlot === 3) {
                    trader.selectSlot(trader.primaryKey ? 1 : (trader.secondaryKey ? 2 : 3));
                }
            });
        }
    }

    const killfeedEl = document.getElementById('killfeed');
    if (killfeedEl) {
        const item = document.createElement('div');
        item.className = 'cs-box-bg px-3 py-1 rounded text-xs font-bold flex flex-nowrap items-center gap-2 whitespace-nowrap w-max border border-amber-500/30 animate-pulse';

        const killerName = killer ? killer.name : "WORLD";
        const killerTeam = killer ? killer.team : "CT";
        const killerColor = killerTeam === 'CT' ? 'text-blue-400' : 'text-red-400';
        const victimColor = victim.team === 'CT' ? 'text-blue-400' : 'text-red-400';

        item.innerHTML = `
            <span class="${killerColor}">${killerName}</span>
            <span class="text-gray-400 font-mono">[${weaponName}${isHeadshot ? ' 🎯' : ''}]</span>
            <span class="${victimColor}">${victim.name}</span>
        `;
        killfeedEl.appendChild(item);
        setTimeout(() => { if (item.parentNode) item.parentNode.removeChild(item); }, 5000);
    }

    checkRoundConditions();
}

registerKillHandler(handleKill);

export function checkRoundConditions() {
    if (world.gameMode === "PRACTICE" || matchState.roundPhase === "ROUND_END") return;

    const ctAlive = [world.player, ...world.bots].filter(e => e && !e.isDead && e.team === "CT").length;
    const tAlive = [world.player, ...world.bots].filter(e => e && !e.isDead && e.team === "T").length;

    if (tAlive === 0 && !c4State.isPlanted) {
        endRound("CT", "ALL TERRORISTS ELIMINATED");
    } else if (ctAlive === 0) {
        endRound("T", "ALL COUNTER-TERRORISTS ELIMINATED");
    }
}

/* ==========================================================================
   C4 PLANT, DEFUSE & DETONATION EVENTS
   ========================================================================== */
export function triggerC4Plant(planter, site) {
    if (c4State.isPlanted) return;
    c4State.isPlanted = true;
    c4State.plantX = planter.x;
    c4State.plantY = planter.y;
    c4State.plantSite = site;
    c4State.timer = C4_DETONATION_TIME;
    c4State.beepTimer = 0;
    c4State.plantProgress = 0;
    c4State.defuseProgress = 0;
    c4State.isBeingDefused = false;
    c4State.ctRetakeAnnounced = false;
    planter.hasC4 = false;
    c4State.carrier = null;

    planter.money = Math.min(16000, planter.money + 300);

    const tList = [world.player, ...world.bots].filter(e => e && e.team === "T");
    tList.forEach(t => {
        t.executePhase = "DEFEND_BOMB";
        t.siteObjectiveLock = false;
        t.arrivedAtTargetSite = false;
        t.tSiteGuardSlot = null;
        t.smokeBackoutHold = null;
    });

    audio.announce("Bomb has been planted", "ALL", true);
    showAnnouncerBanner("BOMB HAS BEEN PLANTED", `DEFUSE AT BOMBSITE ${site}!`, "ALL", "T");
    document.getElementById('hud-c4-status')?.classList.remove('hidden');
}

export function triggerC4Defused() {
    if (!c4State.isPlanted) return;
    c4State.isPlanted = false;
    c4State.isBeingDefused = false;
    c4State.defuseProgress = 0;
    if (c4State.designatedDefuser) {
        c4State.designatedDefuser.money = Math.min(16000, c4State.designatedDefuser.money + 300);
    }
    audio.announce("The bomb has been defused", "ALL", true);
    endRound("CT", "BOMB HAS BEEN DEFUSED");
}

export function triggerC4Explosion() {
    if (!c4State.isPlanted) return;
    const roundAlreadyEnded = matchState.roundPhase === "ROUND_END";
    matchState.roundPhase = "ROUND_END";
    c4State.isPlanted = false;
    c4State.isBeingDefused = false;
    audio.playC4Explosion(c4State.plantX, c4State.plantY);
    world.cameraShake = 40;
    world.shockwaves.push({ x: c4State.plantX, y: c4State.plantY, radius: 20, maxRadius: 750, alpha: 1.0 });

    const allEntities = [world.player, ...world.bots].filter(Boolean);
    allEntities.forEach(ent => {
        if (!ent.isDead) {
            const d = Math.hypot(ent.x - c4State.plantX, ent.y - c4State.plantY);
            if (d < 650) {
                const dmg = (1 - d / 650) * 350;
                ent.takeDamage(dmg, null, false, "C4 EXPLOSION");
            }
        }
    });

    if (!roundAlreadyEnded) {
        endRound("T", "C4 BOMB DETONATED", true);
    }
}

/* ==========================================================================
   PLAYER & BOT ECONOMY PURCHASES
   ========================================================================== */
export function buyItem(item) {
    const player = world.player;
    const isPractice = world.gameMode === "PRACTICE";
    if (!player || (!isPractice && player.money < item.price)) return;

    if (item.type === "weapon") {
        if (player.primaryKey === item.key || player.secondaryKey === item.key) return;
    } else if (item.type === "grenade") {
        const meta = GRENADE_META[item.key];
        if (!meta) return;
        if (item.key === "FLASH") {
            if ((player.flashCount || 0) >= 2) return;
        } else if (player[meta.flag]) {
            return;
        }
    } else if (item.type === "armor_vest" && player.armor >= 100) return;
    else if (item.type === "armor" && player.armor >= 100 && player.hasHelmet) return;
    else if (item.type === "kit" && player.hasDefuseKit) return;

    if (isPractice) {
        player.money = 16000;
    } else {
        player.money -= item.price;
    }
    audio.playBuySound();

    if (item.type === "weapon") {
        const wep = WEAPONS[item.key];
        if (wep.slot === 2) {
            player.secondaryKey = item.key;
            player.selectSlot(2);
        } else if (wep.slot === 1) {
            player.primaryKey = item.key;
            player.selectSlot(1);
        }
        player.clips[item.key] = wep.clip;
        if (player.reserves && wep.maxReserve !== undefined) {
            player.reserves[item.key] = wep.maxReserve;
        }
    } else if (item.type === "grenade") {
        const meta = GRENADE_META[item.key];
        if (meta) {
            if (item.key === "FLASH") {
                player.flashCount = Math.min(2, (player.flashCount || 0) + 1);
            } else {
                player[meta.flag] = true;
            }
            player.selectSlot(meta.slot);
        }
    } else if (item.type === "armor_vest") {
        player.armor = 100;
    } else if (item.type === "armor") {
        player.armor = 100;
        player.hasHelmet = true;
    } else if (item.type === "kit") {
        player.hasDefuseKit = true;
    }

    window.dispatchEvent(new CustomEvent('cs:buyUpdated'));
}

export function quickBuyFull() {
    const player = world.player;
    if (!player) return;
    const rifleKey = player.team === "T" ? "AK47" : "M4A1";
    const rifleCost = player.team === "T" ? 2700 : 3100;

    if (player.primaryKey !== rifleKey && player.money >= rifleCost) {
        buyItem({ key: rifleKey, price: rifleCost, type: "weapon" });
    }
    if ((!player.hasHelmet || player.armor < 100) && player.money >= 1000) {
        buyItem({ key: "ARMOR", price: 1000, type: "armor" });
    }
    if (!player.hasHE && player.money >= 300) buyItem({ key: "HEGRENADE", price: 300, type: "grenade" });
    if (!player.hasSmoke && player.money >= 300) buyItem({ key: "SMOKE", price: 300, type: "grenade" });
    if (player.team === "CT" && !player.hasDefuseKit && player.money >= 400) {
        buyItem({ key: "KIT", price: 400, type: "kit" });
    }
}

export function quickBuyEco() {
    const player = world.player;
    if (!player) return;
    if (player.secondaryKey !== "DEAGLE" && player.money >= 650) {
        buyItem({ key: "DEAGLE", price: 650, type: "weapon" });
    }
    if ((!player.hasHelmet || player.armor < 100) && player.money >= 1000) {
        buyItem({ key: "ARMOR", price: 1000, type: "armor" });
    }
}

export function triggerBotShopping() {
    const teams = ["CT", "T"];
    teams.forEach(teamName => {
        const teamBots = world.bots.filter(b => b.team === teamName && !b.isDead);
        if (teamBots.length === 0) return;

        const diffCfg = getDifficultyConfig();
        teamBots.forEach(bot => {
            const isSupport = bot.archetype === "SUPPORT";
            const isAwper = bot.archetype === "AWPER" && diffCfg.allowAWPBuy;
            const rifleKey = bot.team === "T" ? "AK47" : "M4A1";
            const rifleCost = bot.team === "T" ? 2700 : 3100;

            const buyUtility = () => {
                if (!diffCfg.allowUtilityBuy) return;
                let bought = 0;
                const limit = diffCfg.utilityLimit ?? 4;

                while ((bot.flashCount || 0) < 2 && bought < limit && bot.money >= 200) {
                    bot.flashCount = (bot.flashCount || 0) + 1;
                    bot.money -= 200;
                    bought++;
                }
                if (bought < limit && !bot.hasSmoke && bot.money >= 300) { bot.hasSmoke = true; bot.money -= 300; bought++; }
                if (bought < limit && !bot.hasHE && bot.money >= 300) { bot.hasHE = true; bot.money -= 300; bought++; }
                if (bought < limit && !bot.hasMolotov && bot.money >= 400) { bot.hasMolotov = true; bot.money -= 400; bought++; }
            };

            const buyArmorAndKit = () => {
                if (diffCfg.key === "EASY") {
                    if (bot.money >= 650 && bot.armor < 65) {
                        bot.armor = 100;
                        bot.money -= 650;
                    }
                    return;
                }
                if (bot.armor >= 65 && !bot.hasHelmet && bot.money >= 350) {
                    bot.hasHelmet = true;
                    bot.money -= 350;
                } else if (bot.armor < 65) {
                    if (bot.money >= 1000) {
                        bot.armor = 100;
                        bot.hasHelmet = true;
                        bot.money -= 1000;
                    } else if (bot.money >= 650) {
                        bot.armor = 100;
                        bot.money -= 650;
                    }
                }

                if (bot.team === "CT" && bot.money >= 400 && !bot.hasDefuseKit) {
                    bot.hasDefuseKit = true;
                    bot.money -= 400;
                }
            };

            const buySecondaryPistol = () => {
                if (bot.secondaryKey !== "DEAGLE" && bot.money >= 650) {
                    bot.secondaryKey = "DEAGLE";
                    bot.money -= 650;
                } else if (bot.secondaryKey !== "DEAGLE" && bot.secondaryKey !== "DUALIES" && bot.money >= 400) {
                    bot.secondaryKey = "DUALIES";
                    bot.money -= 400;
                }
            };

            const buyPrimaryGun = () => {
                if (bot.primaryKey !== rifleKey && bot.money >= rifleCost) {
                    bot.primaryKey = rifleKey;
                    bot.money -= rifleCost;
                } else if ((!bot.primaryKey || bot.primaryKey === "MP5") && bot.money >= 2100) {
                    bot.primaryKey = "VECTOR";
                    bot.money -= 2100;
                } else if (!bot.primaryKey && bot.money >= 1500) {
                    bot.primaryKey = "MP5";
                    bot.money -= 1500;
                }
            };

            if (isSupport) {
                buyUtility();
                buyArmorAndKit();
                buyPrimaryGun();
                buySecondaryPistol();
            } else if (isAwper) {
                const isFinalOrMatchPoint = matchState.roundNumber === 15 ||
                    matchState.ctScore >= 15 ||
                    matchState.tScore >= 15;
                if (bot.primaryKey !== "AWP" && bot.money >= 4750) {
                    bot.primaryKey = "AWP";
                    bot.money -= 4750;
                    buyArmorAndKit();
                    buySecondaryPistol();
                    buyUtility();
                } else if (bot.primaryKey === "AWP") {
                    buyArmorAndKit();
                    buySecondaryPistol();
                    buyUtility();
                } else if (!isFinalOrMatchPoint && !bot.primaryKey && bot.money >= 2800) {
                    // Save cleanly for AWP + armor next round instead of bleeding cash into pistol loops
                    if (bot.team === "CT" && !bot.hasDefuseKit && bot.money >= 4200) {
                        bot.hasDefuseKit = true;
                        bot.money -= 400;
                    }
                } else {
                    buyPrimaryGun();
                    buyArmorAndKit();
                    buySecondaryPistol();
                    buyUtility();
                }
            } else {
                buyPrimaryGun();
                buySecondaryPistol();
                buyArmorAndKit();
                buyUtility();
            }

            if (bot.primaryKey && WEAPONS[bot.primaryKey]) {
                bot.clips[bot.primaryKey] = WEAPONS[bot.primaryKey].clip;
                if (bot.reserves) bot.reserves[bot.primaryKey] = WEAPONS[bot.primaryKey].maxReserve;
            }
            if (bot.secondaryKey && WEAPONS[bot.secondaryKey]) {
                bot.clips[bot.secondaryKey] = WEAPONS[bot.secondaryKey].clip;
                if (bot.reserves) bot.reserves[bot.secondaryKey] = WEAPONS[bot.secondaryKey].maxReserve;
            }

            // Assign random weapon skins to Ascended Gold enemy bots on spawn/buy
            if (isGoldApexBot(bot)) {
                if (!bot.activeWeaponSkins) bot.activeWeaponSkins = {};
                const assignRandomSkin = (wKey) => {
                    if (!wKey) return;
                    const pool = WEAPON_SKINS[wKey];
                    if (!Array.isArray(pool) || pool.length === 0) return;
                    if (!bot.activeWeaponSkins[wKey]) {
                        const pickSkin = pool[Math.floor(rnd() * pool.length)];
                        if (pickSkin) bot.activeWeaponSkins[wKey] = pickSkin.id;
                    }
                };
                assignRandomSkin(bot.primaryKey);
                assignRandomSkin(bot.secondaryKey);
                artAssets.preloadAllSkins('./');
            } else if (bot.activeWeaponSkins && Object.keys(bot.activeWeaponSkins).length > 0) {
                bot.activeWeaponSkins = {};
            }

            bot.selectSlot(bot.primaryKey ? 1 : 2);
        });
    });
}
