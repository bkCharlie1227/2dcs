import { buildExpertFinisherData, resetRoundSoulHarvestVFX } from './expert-soul-harvest.js';
import { buildEasyPurifyFinisherData, resetRoundEasyPurifyVFX } from './easy-purify.js';
import { buildHardCaughtFinisherData, resetRoundHardCaughtVFX } from './hard-caught.js';
/* ==========================================================================
   SHARED ENGINE STATE, DETERMINISTIC MATH, AUDIO SYNTH & PARTICLE HELPERS
   ========================================================================== */

// --- CORE VISION & HITBOX CONSTANTS ---
export const FIXED_VISION_RANGE = 520;
export const FIXED_VISION_HALF_FOV = 35 * Math.PI / 180; // ~70° pure sector FOV
export const SCOPED_VISION_HALF_FOV = 20 * Math.PI / 180; // Tight 40° Stage-1 scoped AWP FOV
export const BOT_SCOPED_HALF_FOV = 30 * Math.PI / 180;    // Steady 60° scoped tracking FOV for bot AWPers

export const AWP_SCOPE_STAGES = [
    { level: 0, visionRange: FIXED_VISION_RANGE, halfFov: FIXED_VISION_HALF_FOV, cameraZoom: 1.00, lookAhead: 0.00, moveSpeedMult: 1.00 },
    { level: 1, visionRange: 780, halfFov: 20 * Math.PI / 180, cameraZoom: 0.60, lookAhead: 0.22, moveSpeedMult: 0.28 },
    { level: 2, visionRange: 780, halfFov: 15 * Math.PI / 180, cameraZoom: 0.85, lookAhead: 0.34, moveSpeedMult: 0.22 },
    { level: 3, visionRange: 780, halfFov: 11 * Math.PI / 180, cameraZoom: 1.15, lookAhead: 0.45, moveSpeedMult: 0.16 }
];

export function getAWPScopeConfig(scopeLevel = 0, isBot = false) {
    const raw = Number(scopeLevel);
    const safeLevel = Number.isFinite(raw) ? Math.floor(raw) : 0;
    const idx = Math.max(0, Math.min(AWP_SCOPE_STAGES.length - 1, safeLevel));
    const baseCfg = AWP_SCOPE_STAGES[idx] || AWP_SCOPE_STAGES[0];

    if (isBot && idx > 0) {
        return { ...baseCfg, halfFov: BOT_SCOPED_HALF_FOV };
    }
    return baseCfg;
}

export const TORSO_RADIUS = 18.0;  // Torso body radius
export const HEAD_RADIUS = 4.5;    // Concentric head radius
export const HEAD_OFFSET = 10.0;   // Forward distance offset

export const BODY_SIZE = TORSO_RADIUS * 2; // 36px
export const FOOTSTEP_LISTEN_RADIUS = 520; // 520px
export const C4_DETONATION_TIME = 40.0;    // 40s bomb timer
export const C4_DEFUSE_RANGE = 75;       // Unified player & bot defuse range (40px base + 35px extra)
export const PRACTICE_DURATION = 1800;     // 30-minute Practice Mode timer

export const DIFFICULTY_CONFIG = {
    EASY: {
        key: "EASY",
        label: "EASY",
        xpMult: 0.5,
        reactionMult: 2.15,
        reactionMin: 0.36,
        reactionMax: 0.46,
        aimDriftMult: 2.30,
        aimTurnMult: 0.52,
        trackingLagMult: 2.40,
        recoilCompMult: 0.30,
        headBiasMult: 0.35,
        allowCoverKite: false,
        allowSprayTransfer: false,
        allowPrefire: false,
        allowOutOfVisionFire: false,
        maxTraders: 0,
        allowUtilityBuy: false,
        utilityLimit: 0,
        allowAWPBuy: false,
        allowRearSnap: false,
        allowAWPDangerSmoke: false
    },
    HARD: {
        key: "HARD",
        label: "HARD",
        xpMult: 0.8,
        reactionMult: 1.45,
        reactionMin: 0.24,
        reactionMax: 0.31,
        aimDriftMult: 1.48,
        aimTurnMult: 0.76,
        trackingLagMult: 1.50,
        recoilCompMult: 0.68,
        headBiasMult: 0.72,
        allowCoverKite: true,
        allowSprayTransfer: false,
        allowPrefire: false,
        allowOutOfVisionFire: false,
        maxTraders: 1,
        allowUtilityBuy: true,
        utilityLimit: 1,
        allowAWPBuy: true,
        allowRearSnap: true,
        allowAWPDangerSmoke: false
    },
    EXPERT: {
        key: "EXPERT",
        label: "EXPERT",
        xpMult: 1.0,
        reactionMult: 1.0,
        aimDriftMult: 1.0,
        recoilCompMult: 1.0,
        headBiasMult: 1.0,
        allowCoverKite: true,
        allowSprayTransfer: true,
        allowPrefire: true,
        maxTraders: 2,
        allowUtilityBuy: true,
        utilityLimit: 4,
        allowAWPBuy: true,
        allowRearSnap: true,
        allowAWPDangerSmoke: true,
        allowEvolution: false
    },
    DOOM: {
        key: "DOOM",
        label: "DOOM",
        xpMult: 1.5,
        reactionMult: 1.0,
        aimDriftMult: 1.0,
        recoilCompMult: 1.0,
        headBiasMult: 1.0,
        allowCoverKite: true,
        allowSprayTransfer: true,
        allowPrefire: true,
        maxTraders: 2,
        allowUtilityBuy: true,
        utilityLimit: 4,
        allowAWPBuy: true,
        allowRearSnap: true,
        allowAWPDangerSmoke: true,
        allowEvolution: true,
        allowApocalypseAbilities: false
    },
    APOCALYPSE: {
        key: "APOCALYPSE",
        label: "天啟",
        xpMult: 1.75,
        reactionMult: 1.0,
        aimDriftMult: 1.0,
        recoilCompMult: 1.0,
        headBiasMult: 1.0,
        allowCoverKite: true,
        allowSprayTransfer: true,
        allowPrefire: true,
        maxTraders: 2,
        allowUtilityBuy: true,
        utilityLimit: 4,
        allowAWPBuy: true,
        allowRearSnap: true,
        allowAWPDangerSmoke: true,
        allowEvolution: true,
        allowApocalypseAbilities: true
    }
};
export function getDifficultyConfig() {
    return DIFFICULTY_CONFIG[world.difficulty] || DIFFICULTY_CONFIG.EXPERT;
}

const DOOM_STREAK_STORAGE_KEY = "cs2d_doom_win_streak_v1";
const MUTATED_STORAGE_KEY = "cs2d_player_mutated_v1";

export const mutationState = {
    doomWinStreak: 0,
    isMutated: false
};

function loadMutationState() {
    if (typeof localStorage === "undefined") return;
    try {
        mutationState.isMutated = localStorage.getItem(MUTATED_STORAGE_KEY) === "1";
        const rawStreak = Number(localStorage.getItem(DOOM_STREAK_STORAGE_KEY));
        mutationState.doomWinStreak = Number.isFinite(rawStreak) && rawStreak >= 0 ? Math.floor(rawStreak) : 0;
        if (mutationState.doomWinStreak >= 3) {
            mutationState.isMutated = true;
            localStorage.setItem(MUTATED_STORAGE_KEY, "1");
        }
    } catch (_) {}
}
loadMutationState();

export function isPlayerMutated() {
    return Boolean(mutationState.isMutated);
}

export function getMutationStatus() {
    return {
        isMutated: Boolean(mutationState.isMutated),
        doomWinStreak: mutationState.doomWinStreak,
        requiredWins: 3,
        badgeExpMult: mutationState.isMutated ? 2 : 1
    };
}

export const APOCALYPSE_ABILITIES = {
    SIXTH_SENSE: "SIXTH_SENSE",
    ADRENALINE: "ADRENALINE",
    PRIME_UTILITY: "PRIME_UTILITY",
    SHADOW_CLONE: "SHADOW_CLONE",
    HUNTER_INSTINCT: "HUNTER_INSTINCT"
};

export const APOCALYPSE_ABILITY_ORDER = [
    APOCALYPSE_ABILITIES.SIXTH_SENSE,
    APOCALYPSE_ABILITIES.ADRENALINE,
    APOCALYPSE_ABILITIES.PRIME_UTILITY,
    APOCALYPSE_ABILITIES.SHADOW_CLONE,
    APOCALYPSE_ABILITIES.HUNTER_INSTINCT
];

export const APOCALYPSE_ABILITY_META = {
    SIXTH_SENSE: {
        key: "SIXTH_SENSE",
        name: "第六感",
        enName: "SIXTH SENSE",
        defaultTitle: "AWPER",
        duration: 3.0,
        color: "#ef4444",
        desc: "揭示所有對手位置（含煙霧內紅三角黃驚嘆號標記），持續3秒"
    },
    ADRENALINE: {
        key: "ADRENALINE",
        name: "腎上腺素",
        enName: "ADRENALINE",
        defaultTitle: "ENTRY",
        duration: 2.0,
        killExtendSec: 0.5,
        speedMult: 1.50,
        color: "#38bdf8",
        desc: "跑速增加50%並免疫中彈減速，持續2秒，持續期間擊殺延長0.5秒"
    },
    PRIME_UTILITY: {
        key: "PRIME_UTILITY",
        name: "花樣年華",
        enName: "PRIME UTILITY",
        defaultTitle: "SUPPORT",
        duration: 0,
        effectMult: 1.5,
        color: "#facc15",
        desc: "下一個投擲物的範圍、持續時間、傷害、效果變為1.5倍"
    },
    SHADOW_CLONE: {
        key: "SHADOW_CLONE",
        name: "分身術",
        enName: "SHADOW CLONE",
        defaultTitle: "ANCHOR",
        duration: 3.0,
        color: "#a855f7",
        desc: "身旁生成兩個滿血滿護甲分身，可移動並提供視野，不計擊殺數，持續3秒"
    },
    HUNTER_INSTINCT: {
        key: "HUNTER_INSTINCT",
        name: "獵人本能",
        enName: "HUNTER'S INSTINCT",
        defaultTitle: "LURKER",
        duration: 1.0,
        awpDuration: 0.5,
        color: "#f97316",
        desc: "子彈自動追蹤視線範圍內敵人（無爆頭加成），持續1秒（AWP為0.5秒），擊殺後立即失效"
    }
};

export const TITLE_ABILITY_MAP = {
    AWPER: APOCALYPSE_ABILITIES.SIXTH_SENSE,
    ENTRY: APOCALYPSE_ABILITIES.ADRENALINE,
    SUPPORT: APOCALYPSE_ABILITIES.PRIME_UTILITY,
    ANCHOR: APOCALYPSE_ABILITIES.SHADOW_CLONE,
    LURKER: APOCALYPSE_ABILITIES.HUNTER_INSTINCT,
    DUELIST: APOCALYPSE_ABILITIES.HUNTER_INSTINCT
};

const APOCALYPSE_STORAGE_KEY = "cs2d_apocalypse_state_v1";
export const APOCALYPSE_REQUIRED_STREAK = 5;
export const APOCALYPSE_MAX_LEVEL = 5;
export const APOCALYPSE_WINS_PER_LEVEL = 2;
export const APOCALYPSE_CAST_GAP_SEC = 5.0;

let goldApexResolverFn = () => false;
export function registerGoldApexResolver(fn) {
    goldApexResolverFn = fn;
}

export const apocalypseState = {
    goldApexWinStreak: 0,
    isUnlocked: false,
    level: 1, // 1..5 (every 2-win streak in 天啟 unlocks +1 ability slot, max 5)
    apocalypseWinStreak: 0,
    selectedPlayerAbilities: [APOCALYPSE_ABILITIES.SIXTH_SENSE],
    selectedPlayerAbility: APOCALYPSE_ABILITIES.SIXTH_SENSE,
    // Per-round runtime tracking
    activePlayerAbilityIndex: 0,
    playerUsedAbilities: [],
    playerUsedThisRound: false,
    usedByEntityId: {},
    playerAbilityKillWindowUntil: {},
    sixthSenseUntilByTeam: { CT: 0, T: 0 },
    clones: []
};

function sanitizeSelectedAbilities(list, maxSlots) {
    const valid = [];
    const src = Array.isArray(list) ? list : [];
    for (let i = 0; i < src.length; i++) {
        const k = src[i];
        if (APOCALYPSE_ABILITIES[k] && !valid.includes(k)) {
            valid.push(k);
        }
    }
    if (valid.length === 0) {
        valid.push(APOCALYPSE_ABILITIES.SIXTH_SENSE);
    }
    return valid.slice(0, Math.max(1, Math.min(APOCALYPSE_MAX_LEVEL, maxSlots)));
}

function loadApocalypseState() {
    if (typeof localStorage === "undefined") return;
    try {
        const raw = localStorage.getItem(APOCALYPSE_STORAGE_KEY);
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== "object") return;
        apocalypseState.goldApexWinStreak = Number.isFinite(parsed.goldApexWinStreak) && parsed.goldApexWinStreak >= 0
            ? Math.floor(parsed.goldApexWinStreak)
            : 0;
        apocalypseState.isUnlocked = Boolean(parsed.isUnlocked) || apocalypseState.goldApexWinStreak >= APOCALYPSE_REQUIRED_STREAK;
        apocalypseState.level = Number.isFinite(parsed.level)
            ? Math.max(1, Math.min(APOCALYPSE_MAX_LEVEL, Math.floor(parsed.level)))
            : 1;
        apocalypseState.apocalypseWinStreak = Number.isFinite(parsed.apocalypseWinStreak) && parsed.apocalypseWinStreak >= 0
            ? Math.floor(parsed.apocalypseWinStreak)
            : 0;

        const savedList = Array.isArray(parsed.selectedPlayerAbilities)
            ? parsed.selectedPlayerAbilities
            : (parsed.selectedPlayerAbility ? [parsed.selectedPlayerAbility] : []);
        apocalypseState.selectedPlayerAbilities = sanitizeSelectedAbilities(savedList, apocalypseState.level);
        apocalypseState.selectedPlayerAbility = apocalypseState.selectedPlayerAbilities[0];
    } catch (_) {}
}
loadApocalypseState();

export function saveApocalypseState() {
    if (typeof localStorage === "undefined") return;
    try {
        localStorage.setItem(APOCALYPSE_STORAGE_KEY, JSON.stringify({
            goldApexWinStreak: apocalypseState.goldApexWinStreak,
            isUnlocked: apocalypseState.isUnlocked,
            level: apocalypseState.level,
            apocalypseWinStreak: apocalypseState.apocalypseWinStreak,
            selectedPlayerAbilities: apocalypseState.selectedPlayerAbilities,
            selectedPlayerAbility: apocalypseState.selectedPlayerAbilities[0]
        }));
    } catch (_) {}
}

export function isApocalypseMode() {
    return world.gameMode === "PRACTICE" || Boolean(getDifficultyConfig().allowApocalypseAbilities);
}

export function isApocalypseUnlocked() {
    return Boolean(apocalypseState.isUnlocked);
}

export function getApocalypseLevel() {
    return Math.max(1, Math.min(APOCALYPSE_MAX_LEVEL, Math.floor(apocalypseState.level || 1)));
}

export function getPlayerEquippedAbilities() {
    if (world.gameMode === "PRACTICE") {
        return APOCALYPSE_ABILITY_ORDER.slice();
    }
    const maxSlots = getApocalypseLevel();
    apocalypseState.selectedPlayerAbilities = sanitizeSelectedAbilities(apocalypseState.selectedPlayerAbilities, maxSlots);
    apocalypseState.selectedPlayerAbility = apocalypseState.selectedPlayerAbilities[0];
    return apocalypseState.selectedPlayerAbilities;
}

export function getActivePlayerAbilityKey() {
    const list = getPlayerEquippedAbilities();
    const idx = ((apocalypseState.activePlayerAbilityIndex || 0) % list.length + list.length) % list.length;
    apocalypseState.activePlayerAbilityIndex = idx;
    return list[idx];
}

export function cyclePlayerActiveAbility(preferUnused = true) {
    const list = getPlayerEquippedAbilities();
    if (list.length <= 1) return list[0];

    const used = world.player?.apocalypseUsedAbilities || {};
    const startIdx = apocalypseState.activePlayerAbilityIndex || 0;

    if (preferUnused) {
        for (let step = 1; step <= list.length; step++) {
            const candIdx = (startIdx + step) % list.length;
            if (!used[list[candIdx]]) {
                apocalypseState.activePlayerAbilityIndex = candIdx;
                return list[candIdx];
            }
        }
    }

    apocalypseState.activePlayerAbilityIndex = (startIdx + 1) % list.length;
    return list[apocalypseState.activePlayerAbilityIndex];
}

export function getApocalypseStatus() {
    const equipped = getPlayerEquippedAbilities();
    return {
        isUnlocked: Boolean(apocalypseState.isUnlocked),
        goldApexWinStreak: apocalypseState.goldApexWinStreak,
        requiredWins: APOCALYPSE_REQUIRED_STREAK,
        level: getApocalypseLevel(),
        maxLevel: APOCALYPSE_MAX_LEVEL,
        apocalypseWinStreak: apocalypseState.apocalypseWinStreak,
        winsPerLevel: APOCALYPSE_WINS_PER_LEVEL,
        selectedPlayerAbilities: equipped.slice(),
        selectedPlayerAbility: equipped[0],
        activePlayerAbility: getActivePlayerAbilityKey(),
        playerUsedThisRound: Boolean(apocalypseState.playerUsedThisRound)
    };
}

export function toggleLobbyPlayerAbility(abilityKey) {
    if (!APOCALYPSE_ABILITIES[abilityKey]) return getPlayerEquippedAbilities();
    const maxSlots = getApocalypseLevel();
    const list = getPlayerEquippedAbilities().slice();
    const existingIdx = list.indexOf(abilityKey);

    if (maxSlots <= 1) {
        apocalypseState.selectedPlayerAbilities = [abilityKey];
    } else if (existingIdx !== -1) {
        if (list.length > 1) {
            list.splice(existingIdx, 1);
            apocalypseState.selectedPlayerAbilities = list;
        }
    } else {
        if (list.length >= maxSlots) {
            list.shift(); // Drop oldest slot so switching stays effortless
        }
        list.push(abilityKey);
        apocalypseState.selectedPlayerAbilities = list;
    }

    apocalypseState.selectedPlayerAbility = apocalypseState.selectedPlayerAbilities[0];
    apocalypseState.activePlayerAbilityIndex = 0;
    saveApocalypseState();
    return apocalypseState.selectedPlayerAbilities;
}

export function setLobbyPlayerAbility(abilityKey) {
    return toggleLobbyPlayerAbility(abilityKey)[0];
}

export function recordApocalypseMatchOutcome(playerWon) {
    if (world.gameMode === "PRACTICE") return getApocalypseStatus();
    if (String(world.difficulty || "").toUpperCase() !== "APOCALYPSE") return getApocalypseStatus();
    if (getApocalypseLevel() >= APOCALYPSE_MAX_LEVEL) return getApocalypseStatus();

    if (playerWon) {
        apocalypseState.apocalypseWinStreak += 1;
        if (apocalypseState.apocalypseWinStreak >= APOCALYPSE_WINS_PER_LEVEL) {
            apocalypseState.level = Math.min(APOCALYPSE_MAX_LEVEL, getApocalypseLevel() + 1);
            apocalypseState.apocalypseWinStreak = 0;
            showAnnouncerBanner(
                `天啟階級提升：LV.${apocalypseState.level}`,
                `電腦獲得 1 項額外隨機異能！你現在可於大廳裝備 ${apocalypseState.level} 項異能（[F] 切換）`,
                "ALL"
            );
        }
    } else {
        apocalypseState.apocalypseWinStreak = 0;
    }
    saveApocalypseState();
    return getApocalypseStatus();
}

export function resetApocalypseRoundState() {
    apocalypseState.activePlayerAbilityIndex = 0;
    apocalypseState.playerUsedAbilities = [];
    apocalypseState.playerUsedThisRound = false;
    apocalypseState.usedByEntityId = {};
    apocalypseState.playerAbilityKillWindowUntil = {};
    apocalypseState.sixthSenseUntilByTeam = { CT: 0, T: 0 };
    apocalypseState.clones = [];
    world._apocCounterWave = {};
    const chars = world.allCharacters || [];
    for (let i = 0; i < chars.length; i++) {
        const c = chars[i];
        if (!c) continue;
        c.apocalypseAbilities = null;
        c._apocLoadoutRound = -1;
        c.apocalypseUsedAbilities = {};
        c.apocalypseUsedThisRound = false;
        c.apocalypseCooldownUntil = 0;
        c.hunterInstinctUntil = 0;
        c.hunterInstinctCastAt = 0;
        c.adrenalineUntil = 0;
        c.primeUtilityCharged = false;
        c.primeUtilityUntil = 0;
        c.sixthSenseCastUntil = 0;
        c.apocalypseActivePopup = null;
        c._apocTriggerTimers = {};
        c._apocTriggerTimer = 0;
        c._apocHunterWasActive = false;
        c._apocClonesActive = false;
        c._pendingPrimeDecision = null;
        c._adrenalineCastInHazard = false;
        c._apocActiveStance = null;
        c._apocCounterState = null;
        c._apocCounterCooldownByAbility = {};
        c._apocCloneDismissCooldown = 0;
        c._apocHoldoutCooldown = 0;
        c._apocPreAimCounter = null;
        c._apocUtilFlushCounter = null;
        c._apocHunterBaitReSwing = null;
        c._apocPrimeDisperse = null;
        c._apocSixthSensePlay = null;
    }
}

export function recordGoldApexMatchOutcome(playerWon, forceGoldApexFlag = null) {
    if (world.gameMode === "PRACTICE") return getApocalypseStatus();
    if (String(world.difficulty || "").toUpperCase() !== "DOOM") return getApocalypseStatus();
    const isGoldApexMatch = forceGoldApexFlag !== null ? Boolean(forceGoldApexFlag) : Boolean(goldApexResolverFn());
    if (!isGoldApexMatch) return getApocalypseStatus();

    // Permanent unlock once 5-win Gold Apex streak is achieved
    if (apocalypseState.isUnlocked) return getApocalypseStatus();

    if (playerWon) {
        apocalypseState.goldApexWinStreak += 1;
        if (apocalypseState.goldApexWinStreak >= APOCALYPSE_REQUIRED_STREAK) {
            apocalypseState.isUnlocked = true;
            showAnnouncerBanner(
                "天啟模式已解鎖",
                "GOLD APEX 5連勝達成 — 可於大廳選擇「天啟」模式與專屬能力",
                "ALL"
            );
        }
    } else {
        apocalypseState.goldApexWinStreak = 0;
    }
    saveApocalypseState();
    return getApocalypseStatus();
}

export function recordDoomMatchOutcome(playerWon) {
    if (world.gameMode === "PRACTICE") return getMutationStatus();
    const diffUpper = String(world.difficulty || "").toUpperCase();
    if (diffUpper !== "DOOM" && diffUpper !== "APOCALYPSE") return getMutationStatus();

    // Always track Gold Apex 5-win streak for 天啟 unlock, and 2-win streaks inside 天啟 for LV.1-5
    if (diffUpper === "DOOM") {
        recordGoldApexMatchOutcome(playerWon);
    } else if (diffUpper === "APOCALYPSE") {
        recordApocalypseMatchOutcome(playerWon);
    }

    // Permanent unlock: never revoke once mutated
    if (mutationState.isMutated) return getMutationStatus();

    if (playerWon) {
        mutationState.doomWinStreak += 1;
        if (mutationState.doomWinStreak >= 3) {
            mutationState.isMutated = true;
            try { localStorage.setItem(MUTATED_STORAGE_KEY, "1"); } catch (_) {}
            showAnnouncerBanner(
                "MUTATION COMPLETE",
                "PERMANENT: 2× BADGE EXP + INSTANT LV.5 STAGE 2 EFFECTS",
                "ALL"
            );
        }
    } else {
        mutationState.doomWinStreak = 0;
    }

    try {
        localStorage.setItem(DOOM_STREAK_STORAGE_KEY, String(mutationState.doomWinStreak));
    } catch (_) {}
    return getMutationStatus();
}

export const STREAK_THEME_ORDER = ["EASY", "HARD", "EXPERT"];

export const STREAK_THEMES = {
    EASY: {
        key: "EASY",
        title: "蔚藍星空",
        enTitle: "AZURE STARRY SKY",
        badgeFile: "badge_easy.png",
        tracerCore: "#e0f2fe",
        tracerMid: "#38bdf8",
        tracerOuter: "rgba(56, 189, 248, 0.42)",
        tracerPixelA: "#7dd3fc",
        tracerPixelB: "#fef08a",
        accent: "#38bdf8",
        accentRGB: "56, 189, 248",
        secondaryRGB: "254, 240, 138",
        deepRGB: "29, 78, 216",
        bannerBg: "rgba(8, 22, 48, 0.90)",
        bannerBorder: "#38bdf8"
    },
    HARD: {
        key: "HARD",
        title: "鎮暴獵手",
        enTitle: "RIOT HUNTER",
        badgeFile: "badge_hard.png",
        tracerCore: "#ffffff",
        tracerMid: "#e2e8f0",
        tracerOuter: "rgba(15, 23, 42, 0.58)",
        tracerPixelA: "#f8fafc",
        tracerPixelB: "#94a3b8",
        accent: "#e2e8f0",
        accentRGB: "226, 232, 240",
        secondaryRGB: "148, 163, 184",
        deepRGB: "15, 23, 42",
        bannerBg: "rgba(15, 23, 42, 0.94)",
        bannerBorder: "#cbd5e1"
    },
    EXPERT: {
        key: "EXPERT",
        title: "靈魂收割",
        enTitle: "SOUL REAPER",
        badgeFile: "badge_expert.png",
        tracerCore: "#f0fdfa",
        tracerMid: "#5eead4",
        tracerOuter: "rgba(67, 56, 202, 0.48)",
        tracerPixelA: "#5eead4",
        tracerPixelB: "#a5b4fc",
        accent: "#5eead4",
        accentRGB: "94, 234, 212",
        secondaryRGB: "99, 102, 241",
        deepRGB: "30, 27, 75",
        bannerBg: "rgba(13, 15, 36, 0.92)",
        bannerBorder: "#5eead4"
    }
};

let streakThemeResolverFn = () => null;
export function registerStreakThemeResolver(fn) {
    streakThemeResolverFn = fn;
}
export function getActiveStreakThemeKey() {
    return streakThemeResolverFn ? streakThemeResolverFn() : null;
}

export function triggerStreakKillShowcase(attacker, victim, isHeadshot = false) {
    if (!attacker || !victim || attacker.team === victim.team) return;
    if (victim.isApocalypseClone || attacker.isApocalypseClone) return;

    const guardNow = performance.now() / 1000;
    if (victim._lastStreakShowcaseTime && (guardNow - victim._lastStreakShowcaseTime) < 0.25) {
        return;
    }
    victim._lastStreakShowcaseTime = guardNow;

    const isBotKillingPlayer = victim === world.player && attacker !== world.player;
    const isPlayerKillingBot = attacker === world.player && victim !== world.player;
    if (!isBotKillingPlayer && !isPlayerKillingBot) return;

    // Bot killing player ALWAYS showcases the selected match difficulty (no pre-game selection or unlock needed)
    // Player killing enemy uses the player's equipped streak theme
    let themeKey = null;
    if (isBotKillingPlayer) {
        const diffKey = String(world.difficulty || "EXPERT").toUpperCase();
        themeKey = STREAK_THEMES[diffKey] ? diffKey : "EXPERT";
    } else {
        themeKey = getActiveStreakThemeKey();
    }
    if (!themeKey || !STREAK_THEMES[themeKey]) return;

    if (artAssets && artAssets.preloadStreakBadges) {
        artAssets.preloadStreakBadges('./');
    }

    const nowSec = performance.now() / 1000;
    const moteCount = themeKey === "EXPERT" ? 9 : (themeKey === "EASY" ? 8 : 7);
    const motes = [];
    for (let i = 0; i < moteCount; i++) {
        const baseAng = (i / moteCount) * Math.PI * 2 + (rnd() - 0.5) * 0.45;
        motes.push({
            angle: baseAng,
            startDist: 10 + rnd() * 20,
            driftX: (rnd() - 0.5) * 32,
            curveSign: (i % 2 === 0 ? 1 : -1) * (10 + rnd() * 14),
            speed: 0.78 + rnd() * 0.45,
            size: rnd() < 0.45 ? 3 : 2,
            phase: rnd() * Math.PI * 2,
            alt: i % 2 === 1
        });
    }

    const diffUpper = String(world.difficulty || "").toUpperCase();
    const isExpertMode = diffUpper === "EXPERT" || diffUpper === "DOOM" || diffUpper === "APOCALYPSE";
    const isEasyOrAbove = ["EASY", "HARD", "EXPERT", "DOOM", "APOCALYPSE"].includes(diffUpper);
    const isHardOrAbove = ["HARD", "EXPERT", "DOOM", "APOCALYPSE"].includes(diffUpper);
    const isPracticeMode = world.gameMode === "PRACTICE";
    const playerMutated = isPlayerKillingBot && isPlayerMutated();
    const badgeKillExp = playerMutated ? 2 : 1;

    const expertExtra = themeKey === "EXPERT"
        ? buildExpertFinisherData(attacker, victim, {
            isPlayerKill: isPlayerKillingBot,
            isUsingExpertBadge: themeKey === "EXPERT",
            isExpertMode,
            isPracticeMode,
            badgeKillExp,
            instantStage2: playerMutated,
            killerName: attacker.name || "YOU",
            botShowcaseTier: 5
        })
        : {};

    const easyExtra = themeKey === "EASY"
        ? buildEasyPurifyFinisherData(attacker, victim, {
            isPlayerKill: isPlayerKillingBot,
            isUsingEasyBadge: themeKey === "EASY",
            isEligibleDifficulty: isEasyOrAbove,
            isPracticeMode,
            badgeKillExp,
            instantStage2: playerMutated,
            isHeadshot: Boolean(isHeadshot),
            killerName: attacker.name || "YOU",
            botShowcaseTier: 5
        })
        : {};

    const hardExtra = themeKey === "HARD"
        ? buildHardCaughtFinisherData(attacker, victim, {
            isPlayerKill: isPlayerKillingBot,
            isUsingHardBadge: themeKey === "HARD",
            isEligibleDifficulty: isHardOrAbove,
            isPracticeMode,
            badgeKillExp,
            instantStage2: playerMutated,
            isHeadshot: Boolean(isHeadshot),
            killerName: attacker.name || "YOU",
            botShowcaseTier: 5
        })
        : {};

    world.killFinishers.push({
        x: victim.x,
        y: victim.y,
        angle: victim.angle || 0,
        themeKey,
        isHeadshot: Boolean(isHeadshot),
        startTime: nowSec,
        motes,
        ...expertExtra,
        ...easyExtra,
        ...hardExtra
    });
    if (world.killFinishers.length > 10) {
        world.killFinishers.shift();
    }

    world.activeStreakBanner = {
        themeKey,
        isHeadshot: Boolean(isHeadshot),
        killer: attacker,
        killerX: attacker.x,
        killerY: attacker.y,
        victimName: victim.name || "TARGET",
        showAboveKiller: isBotKillingPlayer,
        startTime: nowSec
    };
}

export function spawnHEKillEffect(killer, victim) {
    if (!victim || victim.isApocalypseClone) return;
    if (artAssets && artAssets.preloadHEKillFrames) {
        artAssets.preloadHEKillFrames('./');
    }

    if (!Array.isArray(world.heKillEffects)) {
        world.heKillEffects = [];
    }

    const nowSec = performance.now() / 1000;
    const motes = [];
    for (let i = 0; i < 8; i++) {
        const ang = (i / 8) * Math.PI * 2 + (rnd() - 0.5) * 0.4;
        motes.push({
            angle: ang,
            startDist: 22 + rnd() * 24,
            travelDist: 58 + rnd() * 44,
            swirl: (i % 2 === 0 ? 1 : -1) * (0.45 + rnd() * 0.45),
            size: rnd() < 0.45 ? 3.2 : 2.2,
            phase: rnd() * Math.PI * 2,
            bright: i % 2 === 0
        });
    }

    world.heKillEffects.push({
        x: victim.x,
        y: victim.y,
        killer: killer || null,
        isPlayerKill: Boolean(killer && killer === world.player),
        startTime: nowSec,
        baseAngle: (rnd() - 0.5) * 0.28,
        spinDir: rnd() < 0.5 ? 1 : -1,
        motes
    });

    if (world.heKillEffects.length > 8) {
        world.heKillEffects.shift();
    }
}

// --- SEEDED PRNG & DETERMINISTIC ANGLE MATH ---
let prngState = 1337;

export function setRoundSeed(seed) {
    world.roundSeed = seed;
    prngState = seed >>> 0;
}

export function rnd() {
    let t = prngState += 0x6D2B79F5;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function normalizeAngle(a) {
    if (!Number.isFinite(a)) return 0;
    a = a % (Math.PI * 2);
    if (a <= -Math.PI) a += Math.PI * 2;
    if (a > Math.PI) a -= Math.PI * 2;
    return a;
}

export function rotateTowardsDamped(currentAngle, targetAngle, speed = 10.0, dt = 0.0166, maxRate = 8.5) {
    if (!Number.isFinite(currentAngle)) currentAngle = 0;
    if (!Number.isFinite(targetAngle)) targetAngle = 0;
    currentAngle = normalizeAngle(currentAngle);
    targetAngle = normalizeAngle(targetAngle);

    let diff = targetAngle - currentAngle;
    while (diff < -Math.PI) diff += Math.PI * 2;
    while (diff > Math.PI) diff -= Math.PI * 2;

    const absDiff = Math.abs(diff);
    if (absDiff < 0.0005) return targetAngle;

    // Smooth ease-in on turn initiation + exponential feathering into target angle
    const turnRamp = 0.42 + 0.58 * Math.min(1.0, absDiff / 0.45);
    let step = diff * (1 - Math.exp(-speed * dt)) * turnRamp;
    const maxStep = maxRate * dt;
    if (step > maxStep) step = maxStep;
    else if (step < -maxStep) step = -maxStep;

    return normalizeAngle(currentAngle + step);
}

// --- CENTRALIZED MUTABLE WORLD STATE ---
export const world = {
    matchSeed: 1337,
    roundSeed: 1337,
    gameState: "START",
    gameMode: "MATCH",    // "MATCH" | "PRACTICE"
    difficulty: "EXPERT", // "EASY" | "HARD" | "EXPERT"
    playerTeam: "CT",
    spectatorIndex: 0,
    gameTime: 0,
    activeKillBanner: null,
    activeStreakBanner: null,

    currentTStrategyKey: "SPLIT_A",
    lastTRotationTime: 0,

    player: null,
    bots: [],
    allCharacters: [],
    livingCT: [],
    livingT: [],
    playerDeathTime: -99,
    midBotSpotWeights: null,

    bullets: [],
    grenades: [],
    smokeClouds: [],
    smokeFireSparks: [],
    shockwaves: [],
    particles: [],
    decals: [],
    corpses: [],
    killFinishers: [],
    heKillEffects: [],
    hitmarkers: [],
    directionalIndicators: [],
    droppedWeapons: [],
    soundRipples: [],
    firePatches: [],

    squadHelpSignals: [],
    teamUtilityReservations: [],
    teamSuspicionMemory: { CT: [], T: [] },
    awpDangerMemory: { CT: [], T: [] },
    tacticalIntel: {
        deathZones: { CT: [], T: [] },      // 50px round death spots (soft pathing cost, 18s decay or cleared on sweep)
        killerHotzones: { CT: [], T: [] },  // Cross-round killer positions (drives Tier 1-3 suspicion escalation)
        ballisticTraces: { CT: [], T: [] }, // Deduced shooter corners from bullet impacts & near-miss tracers
        predictedZones: { CT: [], T: [] },  // Spatio-temporal enemy movement rings projected onto chokes
        deducedAWPNests: { CT: [], T: [] }, // Killfeed [AWP] + bullet-trace deduced AWP positions (16s window)
        clearedSectors: { CT: [], T: [] },  // Recently swept bombsite pockets & angles
        squadOrders: { CT: {}, T: {} },     // Dynamic per-bot tacticalOrder assignments
        lastOrderUpdate: { CT: 0, T: 0 }
    },
    sharedEnemyIntelCT: {},
    sharedEnemyIntelT: {},
    activeAWPThreat: null,
    awpSwarmSignals: [],
    lastEnemyIntelTimeCT: 0,
    lastEnemyIntelTimeT: 0,
    recentAcousticEvents: [],
    lastSpottedRadioTime: { CT: 0, T: 0 },

    cameraX: 0,
    cameraY: 0,
    cameraShake: 0,
    cameraZoom: 1.0,
    cameraRecoilX: 0,
    cameraRecoilY: 0,
    smokeVisionFactor: 0.0
};

export const matchState = {
    ctScore: 0,
    tScore: 0,
    roundNumber: 1,
    maxRounds: 30,
    roundPhase: "BUY_TIME",
    roundTimer: 115,
    freezeTimer: 10,
    lossStreakCT: 0,
    lossStreakT: 0
};

export const c4State = {
    carrier: null,
    isDropped: false,
    dropX: 0,
    dropY: 0,
    isPlanted: false,
    plantX: 0,
    plantY: 0,
    plantSite: null,
    timer: C4_DETONATION_TIME,
    beepTimer: 0,
    plantProgress: 0,
    defuseProgress: 0,
    designatedDefuser: null,
    c4Retriever: null,
    isBeingDefused: false,
    ctRetakeAnnounced: false,
    evacAnnounced: false,
    planter: null,
    ctSeenDropped: false,
    ctSeenRecovered: false,
    lastDefuseSoundTime: -99
};

export const pincerState = {
    alphaStaged: false,
    bravoStaged: false,
    breachInitiated: false,
    stagingTimer: 0
};

export const ctPincerState = {
    alphaStaged: false,
    bravoStaged: false,
    breachInitiated: false,
    stagingTimer: 0,
    minRequiredClock: 14.0
};

export const practiceState = {
    timer: PRACTICE_DURATION,
    playerImmune: false,
    botsImmune: false,
    botsFrozen: false,
    showDamageMeter: false,
    botBuyWindowTimer: 10.0
};

export const keys = {};
export const mouse = {
    x: 0,
    y: 0,
    worldX: 0,
    worldY: 0,
    isDown: false,
    isRightDown: false
};

// --- ACTIVE FOCUS & ENTITY CACHE HELPERS ---
export function getActiveFocus() {
    if (world.player && !world.player.isDead) return world.player;
    // Hold camera on the player's body for 3.0 seconds after death before switching to teammates
    if (world.player && world.player.isDead && (world.gameTime - (world.playerDeathTime || -99)) < 3.6) {
        return world.player;
    }
    const alive = world.playerTeam === "CT" ? world.livingCT : world.livingT;
    if (alive.length > 0) {
        return alive[world.spectatorIndex % alive.length];
    }
    return world.player;
}

export function updateCharacterLists() {
    world.allCharacters = world.player ? [world.player, ...world.bots] : [...world.bots];
    world.livingCT = [];
    world.livingT = [];
    for (let i = 0; i < world.allCharacters.length; i++) {
        const c = world.allCharacters[i];
        if (c && !c.isDead) {
            if (c.team === 'CT') world.livingCT.push(c);
            else world.livingT.push(c);
        }
    }
}

// --- LATE-BOUND HOOKS (Prevents circular imports across subfolders) ---
let losCheckerFn = null;
export function registerLOSChecker(fn) {
    losCheckerFn = fn;
}

let killHandlerFn = null;
export function registerKillHandler(fn) {
    killHandlerFn = fn;
}
export function invokeKillHandler(attacker, victim, isHeadshot, weaponName) {
    if (killHandlerFn) killHandlerFn(attacker, victim, isHeadshot, weaponName);
}

let squadHelpHandlerFn = null;
export function registerSquadHelpHandler(fn) {
    squadHelpHandlerFn = fn;
}
export function invokeSquadHelp(victim, attacker, approxOrigin = null) {
    if (squadHelpHandlerFn) squadHelpHandlerFn(victim, attacker, approxOrigin);
}

let ballisticImpactHandlerFn = null;
export function registerBallisticImpactHandler(fn) {
    ballisticImpactHandlerFn = fn;
}
export function invokeBallisticImpact(bullet, hitX, hitY, isWallbang = false) {
    if (ballisticImpactHandlerFn) ballisticImpactHandlerFn(bullet, hitX, hitY, isWallbang);
}

let tagConfirmHandlerFn = null;
export function registerTagConfirmHandler(fn) {
    tagConfirmHandlerFn = fn;
}
export function invokeTagConfirm(attacker, victim) {
    if (tagConfirmHandlerFn) tagConfirmHandlerFn(attacker, victim);
}

export function recordDeducedAWPNest(team, x, y, source = "KILLFEED_AWP", duration = 16.0) {
    if (world.gameMode === "PRACTICE") return;
    if (!world.tacticalIntel || (team !== "CT" && team !== "T")) return;
    if (!world.tacticalIntel.deducedAWPNests) {
        world.tacticalIntel.deducedAWPNests = { CT: [], T: [] };
    }
    const list = world.tacticalIntel.deducedAWPNests[team];
    const existing = list.find(n => Math.hypot(n.x - x, n.y - y) < 135);
    if (existing) {
        existing.x = (existing.x + x) * 0.5;
        existing.y = (existing.y + y) * 0.5;
        existing.source = source;
        existing.time = world.gameTime;
        existing.expiresAt = Math.max(existing.expiresAt, world.gameTime + duration);
    } else {
        list.push({
            x,
            y,
            source,
            time: world.gameTime,
            expiresAt: world.gameTime + duration
        });
    }
}

export function recordAWPDangerSpot(team, victimX, victimY, awpX, awpY, roundElapsed, roundNum) {
    if (world.gameMode === "PRACTICE") return;
    if (team !== "CT" && team !== "T") return;
    if (!world.awpDangerMemory) {
        world.awpDangerMemory = { CT: [], T: [] };
    }
    const list = world.awpDangerMemory[team];

    // Place smoke along the kill sightline (~42% from victim toward AWPer) to block the sniper angle across the lane
    const dist = Math.hypot(awpX - victimX, awpY - victimY);
    const ang = Math.atan2(awpY - victimY, awpX - victimX);
    const offset = dist > 260 ? Math.min(dist * 0.42, 340) : dist;
    const smokeX = victimX + Math.cos(ang) * offset;
    const smokeY = victimY + Math.sin(ang) * offset;

    const existing = list.find(d =>
        (Math.hypot(d.smokeX - smokeX, d.smokeY - smokeY) < 180 ||
         Math.hypot(d.victimX - victimX, d.victimY - victimY) < 180) &&
        Math.abs(d.roundElapsed - roundElapsed) < 16.0
    );

    if (existing) {
        existing.smokeX = (existing.smokeX + smokeX) * 0.5;
        existing.smokeY = (existing.smokeY + smokeY) * 0.5;
        existing.victimX = (existing.victimX + victimX) * 0.5;
        existing.victimY = (existing.victimY + victimY) * 0.5;
        existing.awpX = (existing.awpX + awpX) * 0.5;
        existing.awpY = (existing.awpY + awpY) * 0.5;
        existing.roundElapsed = Math.min(existing.roundElapsed, roundElapsed);
        existing.smokeChance = 1.0;
        existing.roundRoll = 0;
        existing.lastKillRound = roundNum;
        existing.smokedThisRound = false;
    } else {
        list.push({
            smokeX,
            smokeY,
            victimX,
            victimY,
            awpX,
            awpY,
            roundElapsed,
            smokeChance: 1.0,
            roundRoll: 0,
            lastKillRound: roundNum,
            smokedThisRound: false
        });
    }
}

export function updateAWPDangerMemoryForNewRound(currentRoundNum, clearAll = false) {
    if (!world.awpDangerMemory || clearAll) {
        world.awpDangerMemory = { CT: [], T: [] };
        return;
    }

    for (const team of ["CT", "T"]) {
        const list = world.awpDangerMemory[team] || [];
        for (let i = list.length - 1; i >= 0; i--) {
            const spot = list[i];
            spot.smokedThisRound = false;

            if (spot.lastKillRound === currentRoundNum - 1) {
                // Killed by AWP last round -> 100% guaranteed proactive smoke this round
                spot.smokeChance = 1.0;
                spot.roundRoll = 0;
            } else {
                // Gradually cool down if no AWP kill occurred here last round
                if (spot.smokeChance > 0.75) spot.smokeChance = 0.65;
                else if (spot.smokeChance > 0.45) spot.smokeChance = 0.35;
                else if (spot.smokeChance > 0.20) spot.smokeChance = 0.15;
                else {
                    list.splice(i, 1);
                    continue;
                }
                spot.roundRoll = rnd();
            }
        }
    }
}

export function resetTacticalIntelForRound(clearMatchMemory = false) {
    if (!world.tacticalIntel) {
        world.tacticalIntel = {
            deathZones: { CT: [], T: [] },
            killerHotzones: { CT: [], T: [] },
            ballisticTraces: { CT: [], T: [] },
            predictedZones: { CT: [], T: [] },
            deducedAWPNests: { CT: [], T: [] },
            clearedSectors: { CT: [], T: [] },
            squadOrders: { CT: {}, T: {} },
            lastOrderUpdate: { CT: 0, T: 0 }
        };
    }
    world.tacticalIntel.deathZones = { CT: [], T: [] };
    world.tacticalIntel.ballisticTraces = { CT: [], T: [] };
    world.tacticalIntel.predictedZones = { CT: [], T: [] };
    world.tacticalIntel.deducedAWPNests = { CT: [], T: [] };
    world.tacticalIntel.clearedSectors = { CT: [], T: [] };
    world.tacticalIntel.squadOrders = { CT: {}, T: {} };
    world.tacticalIntel.lastOrderUpdate = { CT: 0, T: 0 };
    world.killFinishers = [];
    world.heKillEffects = [];
    world.activeStreakBanner = null;
    resetRoundSoulHarvestVFX();
    resetRoundEasyPurifyVFX();
    resetRoundHardCaughtVFX();
    resetApocalypseRoundState();
    if (clearMatchMemory) {
        world.tacticalIntel.killerHotzones = { CT: [], T: [] };
        world.lastSpottedRadioTime = { CT: -99, T: -99 };
        world.lastTRotationTime = 0;
        world.lastEnemyIntelTimeCT = 0;
        world.lastEnemyIntelTimeT = 0;
    } else {
        for (const team of ["CT", "T"]) {
            (world.tacticalIntel.killerHotzones[team] || []).forEach(hz => {
                hz.clearedThisRound = false;
                hz.confirmedUntil = 0;
            });
        }
    }
}

let profileTagFn = () => "Alex ⭐";
export function registerProfileTagResolver(fn) {
    profileTagFn = fn;
}
export function getFormattedPlayerTag() {
    return profileTagFn();
}

let profileDmgRecorderFn = null;
export function registerProfileDamageRecorder(fn) {
    profileDmgRecorderFn = fn;
}
export function recordPlayerDamage(dmgRounded, isHeadshot, weaponName) {
    if (profileDmgRecorderFn) profileDmgRecorderFn(dmgRounded, isHeadshot, weaponName);
}

let bannerHandlerFn = null;
export function registerBannerHandler(fn) {
    bannerHandlerFn = fn;
}
export function showAnnouncerBanner(title, subtext, targetTeam = "ALL", winningTeam = null) {
    if (bannerHandlerFn) bannerHandlerFn(title, subtext, targetTeam, winningTeam);
}

// --- PARTICLE, DECAL & CORPSE SPAWNERS ---
export function createBloodParticles(x, y, count = 6) {
    if (world.particles.length > 140) return;
    for (let i = 0; i < count; i++) {
        world.particles.push({
            x,
            y,
            vx: (rnd() - 0.5) * 140,
            vy: (rnd() - 0.5) * 140,
            color: '#cc0000',
            size: rnd() * 4 + 2,
            life: 0.4
        });
    }
}

export function createBloodDecal(x, y) {
    world.decals.push({
        x: x + (rnd() - 0.5) * 20,
        y: y + (rnd() - 0.5) * 20,
        size: rnd() * 14 + 10,
        alpha: 0.7
    });
    if (world.decals.length > 50) world.decals.shift();
}

export function createMuzzleFlash(x, y) {
    world.particles.push({
        x,
        y,
        vx: 0,
        vy: 0,
        color: '#ffcc00',
        size: 8,
        life: 0.05
    });
}

export function createAWPMuzzleDust(x, y, angle) {
    for (let i = 0; i < 9; i++) {
        const spreadAngle = angle + (rnd() - 0.5) * 1.6;
        const speed = 40 + rnd() * 80;
        world.particles.push({
            x: x + Math.cos(spreadAngle) * 6,
            y: y + Math.sin(spreadAngle) * 6,
            vx: Math.cos(spreadAngle) * speed,
            vy: Math.sin(spreadAngle) * speed,
            color: 'rgba(180, 170, 150, 0.55)',
            size: 3 + rnd() * 2.5,
            life: 0.35 + rnd() * 0.15,
            maxLife: 0.5,
            isDust: true
        });
    }
}

export function createSparkParticles(x, y, bounceAngle = null, isPenetration = false) {
    const sparkCount = isPenetration ? 4 : 6;
    for (let i = 0; i < sparkCount; i++) {
        const ang = (bounceAngle !== null)
            ? (bounceAngle + (rnd() - 0.5) * 1.45)
            : (rnd() * Math.PI * 2);
        const speed = 55 + rnd() * 115;
        world.particles.push({
            x,
            y,
            vx: Math.cos(ang) * speed,
            vy: Math.sin(ang) * speed,
            color: i % 2 === 0 ? '#fde047' : '#fb923c',
            size: 1.8 + rnd() * 1.4,
            life: 0.16 + rnd() * 0.10
        });
    }
}

export function createCorpse(x, y, angle, team, name) {
    world.corpses.push({ x, y, angle, team, name });
}

// --- WEB AUDIO SYNTHESIZER (BINAURAL PANNING, OCCLUSION & ASSET HOOKS) ---
export class AudioSynthesizer {
    constructor() {
        this.ctx = null;
        this.lastRadioCallTime = 0;
        this.noiseCache = {};
        this.customSounds = {};
        this.rawAudioBuffers = {};
        this.decodedBuffers = {};
        this.decodingPromises = {};
        this.preloaded = false;
        this.killSoundsPreloaded = false;
        this.playerFeedbackPreloaded = false;
        this.sfxAssetsPreloaded = false;
        this.fallbackSfxUrls = {};
        this.lastDefuseAudioPlayTime = -99;
        this.lastPlantAudioPlayTime = -99;
        this.masterVolume = 1.0;
        this.sfxVolume = 1.0;
        this.radioVolume = 1.0;
        this.muted = false;
        try {
            if (typeof localStorage !== 'undefined') {
                const savedVol = JSON.parse(localStorage.getItem('cs2d_audio_settings_v1') || 'null');
                if (savedVol && typeof savedVol === 'object') {
                    if (Number.isFinite(savedVol.master)) this.masterVolume = Math.max(0, Math.min(1, savedVol.master));
                    if (Number.isFinite(savedVol.sfx)) this.sfxVolume = Math.max(0, Math.min(1, savedVol.sfx));
                    if (Number.isFinite(savedVol.radio)) this.radioVolume = Math.max(0, Math.min(1, savedVol.radio));
                    if (typeof savedVol.muted === 'boolean') this.muted = savedVol.muted;
                }
            }
        } catch (_) {}

        this.lobbyMusicSrc = encodeURI('./Mission Against Terror 2 (2013) Room Music.mp3');
        this.lobbyMusicBaseVolume = 0.45;
        this.lobbyMusicMuted = (typeof localStorage !== 'undefined' && localStorage.getItem('cs2d_lobby_music_muted_v1') === '1');
        this.lobbyTrack = null;
        this.lobbyActive = false;
        this.lobbyFadeRaf = null;
        this.lobbyUnlockBound = false;
        this._boundLobbyUnlock = null;

        // Player-only consecutive kill & stacked announcement state
        this.roundKillStreak = 0;
        this.lastKillAudioTime = 0;
        this.isAnnouncementPlaying = false;
        this.pendingKillAnnouncementTier = 0;
        this.announcementEarliestStartTime = 0;
        this.announcementDelayTimer = null;
        this.announcementPlayToken = 0;
    }

    async preloadGunSounds(audioFolder = './') {
        if (this.preloaded) return;
        this.preloaded = true;

        const gunFiles = {
            USP: 'usp.mp3',
            GLOCK: 'glock.mp3',
            DUALIES: 'dual berettas.mp3',
            DEAGLE: 'desert eagle.mp3',
            MP5: 'mp5.mp3',
            VECTOR: 'kriss vector.mp3',
            M4A1: 'm4a1.mp3',
            AK47: 'ak47.mp3',
            AWP: 'awp.mp3'
        };

        await Promise.all(
            Object.entries(gunFiles).map(async ([key, fileName]) => {
                try {
                    const url = encodeURI(`${audioFolder}${fileName}`);
                    const res = await fetch(url);
                    if (!res.ok) throw new Error(`HTTP ${res.status}`);
                    const arrayBuf = await res.arrayBuffer();
                    this.rawAudioBuffers[key] = arrayBuf;

                    if (this.ctx) {
                        this.decodedBuffers[key] = await this.ctx.decodeAudioData(arrayBuf.slice(0));
                    }
                } catch (err) {
                    console.warn(`Failed to preload ${fileName}:`, err);
                }
            })
        );
    }

    async _fetchFirstValidAudio(urls) {
        for (let i = 0; i < urls.length; i++) {
            try {
                const encoded = encodeURI(urls[i]);
                const res = await fetch(encoded);
                if (res.ok) {
                    return { buffer: await res.arrayBuffer(), url: encoded };
                }
            } catch (_) {}
        }
        return null;
    }

    async preloadKillSounds(audioFolder = './') {
        if (this.killSoundsPreloaded) return;
        this.killSoundsPreloaded = true;
        this.fallbackKillAudioUrls = this.fallbackKillAudioUrls || {};

        const buildSfxUrls = (n) => [
            `${audioFolder}kill ${n}.mp3`,
            `${audioFolder}kill ${n}.wav`,
            `${audioFolder}kill ${n}.ogg`,
        ];

        const killCandidates = {
            KILL_SFX_1: buildSfxUrls(1),
            KILL_SFX_2: buildSfxUrls(2),
            KILL_SFX_3: buildSfxUrls(3),
            KILL_SFX_4: buildSfxUrls(4),
            KILL_SFX_5: buildSfxUrls(5),
            KILL_ANN_1: [`${audioFolder}kill 1 announcement.mp3`, `${audioFolder}kill 1 announcement.mp3`],
            KILL_ANN_2: [`${audioFolder}kill 2 announcement.mp3`, `${audioFolder}kill 2 announcement.mp3`],
            KILL_ANN_3: [`${audioFolder}kill 3 announcement.mp3`, `${audioFolder}kill 3 announcement.mp3`],
            KILL_ANN_4: [`${audioFolder}kill 4 announcement.mp3`, `${audioFolder}kill 4 announcement.mp3`],
            KILL_ANN_5: [`${audioFolder}kill 5 announcement.mp3`, `${audioFolder}kill 5 announcement.mp3`]
        };

        await Promise.all(
            Object.entries(killCandidates).map(async ([key, urls]) => {
                const found = await this._fetchFirstValidAudio(urls);
                if (!found) {
                    return;
                }

                this.fallbackKillAudioUrls[key] = found.url;
                this.rawAudioBuffers[key] = found.buffer;
                if (this.ctx && !this.decodedBuffers[key] && !this.decodingPromises[key]) {
                    this.decodingPromises[key] = this.ctx.decodeAudioData(found.buffer.slice(0))
                        .then(decoded => {
                            this.decodedBuffers[key] = decoded;
                            delete this.decodingPromises[key];
                        })
                        .catch(err => {
                            console.warn(`[Audio] WebAudio decode failed for ${key} (${found.url}), will use HTMLAudio fallback:`, err);
                            delete this.decodingPromises[key];
                        });
                }
            })
        );
    }

    async preloadPlayerFeedbackSounds(audioFolder = './') {
        if (this.playerFeedbackPreloaded) return;
        this.playerFeedbackPreloaded = true;

        const feedbackFiles = {
            PLAYER_BODY_HIT: 'body hit.mp3',
            PLAYER_HEADSHOT: 'headshot.mp3',
            PLAYER_DEAD_1: 'dead 1.mp3',
            PLAYER_DEAD_2: 'dead 2.mp3'
        };

        await Promise.all(
            Object.entries(feedbackFiles).map(async ([key, fileName]) => {
                try {
                    const url = encodeURI(`${audioFolder}${fileName}`);
                    const res = await fetch(url);
                    if (!res.ok) throw new Error(`HTTP ${res.status}`);
                    const arrayBuf = await res.arrayBuffer();
                    this.rawAudioBuffers[key] = arrayBuf;

                    if (this.ctx) {
                        this.decodedBuffers[key] = await this.ctx.decodeAudioData(arrayBuf.slice(0));
                    }
                } catch (err) {
                    console.warn(`Failed to preload ${fileName}:`, err);
                }
            })
        );
    }

    async preloadSfxAssets(audioFolder = './') {
        if (this.sfxAssetsPreloaded) return;
        this.sfxAssetsPreloaded = true;

        const sfxCandidates = {
            DEFUSING_SFX: [`${audioFolder}defusing.wav`, './audio/defusing.wav'],
            PLANTING_SFX: [`${audioFolder}planting.wav`, './audio/planting.wav'],
            FOOTSTEP_SFX: [`${audioFolder}footstep.wav`, './audio/footstep.wav'],
            GRENADE_HE_SFX: [`${audioFolder}he.wav`, `${audioFolder}he.mp3`, './audio/he.wav'],
            GRENADE_FLASH_SFX: [`${audioFolder}flashbang.wav`, `${audioFolder}flashbang.mp3`, './audio/flashbang.wav'],
            GRENADE_MOLOTOV_SFX: [`${audioFolder}molotov.mp3`, `${audioFolder}molotov.wav`, './audio/molotov.mp3'],
            GRENADE_SMOKE_SFX: [`${audioFolder}smoke.mp3`, `${audioFolder}smoke.wav`, './audio/smoke.mp3']
        };

        await Promise.all(
            Object.entries(sfxCandidates).map(async ([key, urls]) => {
                const found = await this._fetchFirstValidAudio(urls);
                if (!found) return;

                this.fallbackSfxUrls[key] = found.url;
                this.rawAudioBuffers[key] = found.buffer;
                if (this.ctx && !this.decodedBuffers[key] && !this.decodingPromises[key]) {
                    this.decodingPromises[key] = this.ctx.decodeAudioData(found.buffer.slice(0))
                        .then(decoded => {
                            this.decodedBuffers[key] = decoded;
                            delete this.decodingPromises[key];
                        })
                        .catch(() => {
                            delete this.decodingPromises[key];
                        });
                }
            })
        );
    }

    _playDirectPlayerSample(key, baseGain = 0.85, startTime = null) {
        if (this.muted) return false;
        this.init();
        if (!this.ctx) return false;

        const buffer = this.decodedBuffers[key];
        const sfxScale = this.getEffectiveSfxGain();
        if (!buffer || sfxScale <= 0.001) return false;

        const t = startTime !== null ? startTime : this.ctx.currentTime;
        const src = this.ctx.createBufferSource();
        src.buffer = buffer;

        const gain = this.ctx.createGain();
        gain.gain.setValueAtTime(baseGain * sfxScale, t);

        src.connect(gain);
        gain.connect(this.ctx.destination);
        src.onended = () => {
            try {
                src.disconnect();
                gain.disconnect();
            } catch (_) {}
        };
        src.start(t);
        return true;
    }

    playPlayerHitAudio(isHeadshot = false, startTime = null) {
        const key = isHeadshot ? 'PLAYER_HEADSHOT' : 'PLAYER_BODY_HIT';
        const played = this._playDirectPlayerSample(key, isHeadshot ? 0.90 : 0.80, startTime);
        if (!played) {
            if (isHeadshot) this.playHeadshotDing();
            else this.playHitTick();
        }
    }

    playPlayerDeathAudio(startTime = null) {
        if (this.muted) return;
        this.init();
        if (!this.ctx) return;

        const t = startTime !== null ? startTime : this.ctx.currentTime;
        this._playDirectPlayerSample('PLAYER_DEAD_1', 0.85, t);
        this._playDirectPlayerSample('PLAYER_DEAD_2', 0.85, t);
    }

    resetRoundKillAudio() {
        this.roundKillStreak = 0;
        this.lastKillAudioTime = 0;
        this.pendingKillAnnouncementTier = 0;
        if (this.announcementDelayTimer) {
            clearTimeout(this.announcementDelayTimer);
            this.announcementDelayTimer = null;
        }
        // Any currently playing announcement is intentionally left to finish naturally
    }

    _playSynthKillFallback(tier = 1) {
        if (!this.ctx || this.muted) return;
        const sfxScale = this.getEffectiveSfxGain();
        if (sfxScale <= 0.001) return;

        const now = this.ctx.currentTime;
        const notes = [880 + (tier - 1) * 110, 1320 + (tier - 1) * 140];
        notes.forEach((freq, idx) => {
            const t = now + idx * 0.075;
            const osc = this.ctx.createOscillator();
            const gain = this.ctx.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(freq, t);

            gain.gain.setValueAtTime(0.55 * sfxScale, t);
            gain.gain.exponentialRampToValueAtTime(0.001, t + 0.18);

            osc.connect(gain);
            gain.connect(this.ctx.destination);
            osc.start(t);
            osc.stop(t + 0.18);
        });
    }

    async playPlayerKillAudio() {
        if (this.muted) return;
        this.init();
        if (!this.ctx) return;
        if (this.ctx.state === 'suspended') {
            try { await this.ctx.resume(); } catch (_) {}
        }

        // In Practice Mode, wash the kill streak after 10s of inactivity or 3 extra kills past Pentakill (8 total)
        const nowMs = performance.now();
        if (world.gameMode === "PRACTICE" && this.lastKillAudioTime > 0 && (nowMs - this.lastKillAudioTime) >= 10000) {
            this.roundKillStreak = 0;
        }
        this.lastKillAudioTime = nowMs;

        // Track consecutive player kills (tier caps at 5; Practice holds Pentakill for 3 extra kills before washing)
        if (world.gameMode === "PRACTICE") {
            this.roundKillStreak = (this.roundKillStreak || 0) + 1;
        } else {
            this.roundKillStreak = Math.min(5, (this.roundKillStreak || 0) + 1);
        }
        const tier = Math.min(5, this.roundKillStreak);
        if (world.gameMode === "PRACTICE" && this.roundKillStreak >= 8) {
            this.roundKillStreak = 0;
        }

        // 2. Queue multi-kill announcement immediately so it never gets lost during async decode
        this.pendingKillAnnouncementTier = Math.max(this.pendingKillAnnouncementTier || 0, tier);
        this.announcementEarliestStartTime = performance.now() + 800;
        this._scheduleKillAnnouncementCheck();

        // 1. Play the kill chime
        const sfxGainScale = this.getEffectiveSfxGain();
        if (sfxGainScale <= 0.001) return;

        const primaryKey = `KILL_SFX_${tier}`;
        if (!this.decodedBuffers[primaryKey] && this.decodingPromises[primaryKey]) {
            await this.decodingPromises[primaryKey];
        }
        if (!this.decodedBuffers[primaryKey] && !this.decodedBuffers['KILL_SFX_1'] && this.decodingPromises['KILL_SFX_1']) {
            await this.decodingPromises['KILL_SFX_1'];
        }

        const sfxBuffer = this.decodedBuffers[primaryKey] || this.decodedBuffers['KILL_SFX_1'];
        if (sfxBuffer) {
            const now = this.ctx.currentTime;
            const src = this.ctx.createBufferSource();
            src.buffer = sfxBuffer;

            const gain = this.ctx.createGain();
            gain.gain.setValueAtTime(Math.min(1.5, 1.05 * sfxGainScale), now);

            src.connect(gain);
            gain.connect(this.ctx.destination);
            src.onended = () => {
                try {
                    src.disconnect();
                    gain.disconnect();
                } catch (_) {}
            };
            src.start(now);
            return;
        }

        // HTML5 Audio fallback if MP3 codec failed WebAudio decode
        const fallbackUrl = this.fallbackKillAudioUrls?.[primaryKey] || this.fallbackKillAudioUrls?.['KILL_SFX_1'];
        if (fallbackUrl) {
            try {
                const el = new Audio(fallbackUrl);
                el.volume = Math.min(1.0, sfxGainScale);
                await el.play();
                return;
            } catch (_) {}
        }

        this._playSynthKillFallback(tier);
    }

    _scheduleKillAnnouncementCheck() {
        if (this.announcementDelayTimer) {
            clearTimeout(this.announcementDelayTimer);
            this.announcementDelayTimer = null;
        }

        if (this.isAnnouncementPlaying || this.pendingKillAnnouncementTier <= 0) {
            return;
        }

        const waitMs = Math.max(0, this.announcementEarliestStartTime - performance.now());
        this.announcementDelayTimer = setTimeout(() => {
            this.announcementDelayTimer = null;
            this._playStackedKillAnnouncement();
        }, waitMs);
    }

    async _playStackedKillAnnouncement() {
        if (this.isAnnouncementPlaying || this.pendingKillAnnouncementTier <= 0) return;

        // Re-check 0.8s window in case another kill happened just before the timer fired
        const remainingWait = this.announcementEarliestStartTime - performance.now();
        if (remainingWait > 5) {
            this._scheduleKillAnnouncementCheck();
            return;
        }

        const tierToPlay = this.pendingKillAnnouncementTier;
        this.pendingKillAnnouncementTier = 0;

        const annKey = `KILL_ANN_${tierToPlay}`;
        if (!this.decodedBuffers[annKey] && this.decodingPromises[annKey]) {
            await this.decodingPromises[annKey];
        }

        const annBuffer = this.decodedBuffers[annKey];
        const radioGainScale = this.muted ? 0 : (this.masterVolume * this.radioVolume);

        if (!this.ctx || !annBuffer || radioGainScale <= 0.001) {
            this.isAnnouncementPlaying = false;
            return;
        }

        this.isAnnouncementPlaying = true;
        const token = ++this.announcementPlayToken;

        const now = this.ctx.currentTime;
        const src = this.ctx.createBufferSource();
        src.buffer = annBuffer;

        const gain = this.ctx.createGain();
        gain.gain.setValueAtTime(0.95 * radioGainScale, now);

        src.connect(gain);
        gain.connect(this.ctx.destination);

        let finished = false;
        const onAnnouncementComplete = () => {
            if (finished || token !== this.announcementPlayToken) return;
            finished = true;
            this.isAnnouncementPlaying = false;
            try {
                src.disconnect();
                gain.disconnect();
            } catch (_) {}

            // If another kill happened during this announcement, play the highest stacked one next
            if (this.pendingKillAnnouncementTier > 0) {
                this._scheduleKillAnnouncementCheck();
            }
        };

        src.onended = onAnnouncementComplete;
        src.start(now);

        // Safety fallback in case browser tab throttling delays onended
        const fallbackMs = Math.ceil(annBuffer.duration * 1000) + 150;
        setTimeout(onAnnouncementComplete, fallbackMs);
    }

    init() {
        if (!this.ctx) {
            this.ctx = new (window.AudioContext || window.webkitAudioContext)();
        }
        if (this.ctx.state === 'suspended') {
            this.ctx.resume();
        }
        if (!this.killSoundsPreloaded) {
            this.preloadKillSounds('./');
        }
        if (!this.sfxAssetsPreloaded) {
            this.preloadSfxAssets('./');
        }
        // Decode any raw buffers fetched before the first user click unlocked AudioContext (deduplicated)
        for (const [key, rawBuf] of Object.entries(this.rawAudioBuffers)) {
            if (!this.decodedBuffers[key] && !this.decodingPromises[key]) {
                this.decodingPromises[key] = this.ctx.decodeAudioData(rawBuf.slice(0))
                    .then(decoded => {
                        this.decodedBuffers[key] = decoded;
                        delete this.decodingPromises[key];
                    })
                    .catch(err => {
                        delete this.decodingPromises[key];
                        console.warn(`Decode failed for ${key}:`, err);
                    });
            }
        }
    }

    setVolumes({ master, sfx, radio, muted } = {}) {
        if (typeof master === 'number') this.masterVolume = Math.max(0, Math.min(1, master));
        if (typeof sfx === 'number') this.sfxVolume = Math.max(0, Math.min(1, sfx));
        if (typeof radio === 'number') this.radioVolume = Math.max(0, Math.min(1, radio));
        if (typeof muted === 'boolean') this.muted = muted;
        if (this.muted && typeof window !== 'undefined' && 'speechSynthesis' in window) {
            try { window.speechSynthesis.cancel(); } catch (_) {}
        }
        if (this.lobbyTrack && this.lobbyActive && this.lobbyFadeRaf === null) {
            this.lobbyTrack.volume = this._getLobbyTargetVolume();
        }
        try {
            if (typeof localStorage !== 'undefined') {
                localStorage.setItem('cs2d_audio_settings_v1', JSON.stringify({
                    master: this.masterVolume,
                    sfx: this.sfxVolume,
                    radio: this.radioVolume,
                    muted: this.muted
                }));
            }
        } catch (_) {}
    }

    getEffectiveSfxGain() {
        return this.muted ? 0 : (this.masterVolume * this.sfxVolume);
    }

    registerCustomSound(key, audioBufferOrUrl) {
        if (key && audioBufferOrUrl) {
            this.customSounds[key] = audioBufferOrUrl;
        }
    }

    playGunSample(key, x, y, sourceEntity = null, maxRange = 1500, baseGain = 0.75) {
        if (!this.ctx || this.muted) return false;
        const buffer = this.decodedBuffers[key];
        if (!buffer) return false;

        const cleanupMs = Math.max(1300, Math.ceil(buffer.duration * 1000) + 200);
        const pipeline = this.createSpatialPipeline(x, y, maxRange, sourceEntity, true, cleanupMs);
        if (!pipeline) return true; // Out of audible range; handled cleanly without synth fallback

        const now = this.ctx.currentTime;
        const src = this.ctx.createBufferSource();
        src.buffer = buffer;

        const gain = this.ctx.createGain();
        gain.gain.setValueAtTime(baseGain, now);

        src.connect(gain);
        gain.connect(pipeline.input);
        src.onended = () => {
            try {
                src.disconnect();
                gain.disconnect();
            } catch (_) {}
        };
        src.start(now);
        return true;
    }

    playWeaponFire(weaponKey, x, y, sourceEntity = null) {
        const gunAudioProfiles = {
            USP: { maxRange: 1100, gain: 0.70, fallback: () => this.playPistol(x, y, sourceEntity) },
            GLOCK: { maxRange: 1200, gain: 0.75, fallback: () => this.playPistol(x, y, sourceEntity) },
            DUALIES: { maxRange: 1250, gain: 0.78, fallback: () => this.playPistol(x, y, sourceEntity) },
            DEAGLE: { maxRange: 1450, gain: 0.85, fallback: () => this.playDeagle(x, y, sourceEntity) },
            MP5: { maxRange: 1300, gain: 0.75, fallback: () => this.playPistol(x, y, sourceEntity) },
            VECTOR: { maxRange: 1300, gain: 0.72, fallback: () => this.playVector(x, y, sourceEntity) },
            M4A1: { maxRange: 1500, gain: 0.80, fallback: () => this.playRifle(x, y, sourceEntity) },
            AK47: { maxRange: 1550, gain: 0.85, fallback: () => this.playRifle(x, y, sourceEntity) },
            AWP: { maxRange: 2200, gain: 1.00, fallback: () => this.playAWP(x, y, sourceEntity) }
        };

        const profile = gunAudioProfiles[weaponKey];
        if (!profile) {
            this.playPistol(x, y, sourceEntity);
            return;
        }

        const played = this.playGunSample(weaponKey, x, y, sourceEntity, profile.maxRange, profile.gain);
        if (!played && profile.fallback) {
            profile.fallback();
        }
    }

    playDryFire(x, y, sourceEntity = null) {
        if (!this.ctx || this.muted) return;
        const pipeline = this.createSpatialPipeline(x, y, 600, sourceEntity);
        if (!pipeline) return;

        const now = this.ctx.currentTime;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();

        osc.type = 'triangle';
        osc.frequency.setValueAtTime(1600, now);
        osc.frequency.exponentialRampToValueAtTime(320, now + 0.035);

        gain.gain.setValueAtTime(0.35, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.035);

        osc.connect(gain);
        gain.connect(pipeline.input);
        osc.start(now);
        osc.stop(now + 0.035);
    }

    playReload(x, y, duration = 2.0, sourceEntity = null) {
        if (!this.ctx || this.muted) return;
        const pipeline = this.createSpatialPipeline(x, y, 800, sourceEntity);
        if (!pipeline) return;

        const now = this.ctx.currentTime;

        const osc1 = this.ctx.createOscillator();
        const gain1 = this.ctx.createGain();
        osc1.type = 'triangle';
        osc1.frequency.setValueAtTime(950, now);
        osc1.frequency.exponentialRampToValueAtTime(220, now + 0.06);
        gain1.gain.setValueAtTime(0.28, now);
        gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
        osc1.connect(gain1);
        gain1.connect(pipeline.input);
        osc1.start(now);
        osc1.stop(now + 0.06);

        const tMagIn = now + Math.min(0.9, duration * 0.45);
        const osc2 = this.ctx.createOscillator();
        const gain2 = this.ctx.createGain();
        osc2.type = 'square';
        osc2.frequency.setValueAtTime(1200, tMagIn);
        osc2.frequency.exponentialRampToValueAtTime(280, tMagIn + 0.08);
        gain2.gain.setValueAtTime(0.22, tMagIn);
        gain2.gain.exponentialRampToValueAtTime(0.001, tMagIn + 0.08);
        osc2.connect(gain2);
        gain2.connect(pipeline.input);
        osc2.start(tMagIn);
        osc2.stop(tMagIn + 0.08);

        const tBolt = now + Math.max(0.3, duration - 0.35);
        const osc3 = this.ctx.createOscillator();
        const gain3 = this.ctx.createGain();
        osc3.type = 'sawtooth';
        osc3.frequency.setValueAtTime(400, tBolt);
        osc3.frequency.linearRampToValueAtTime(1050, tBolt + 0.08);
        gain3.gain.setValueAtTime(0.20, tBolt);
        gain3.gain.exponentialRampToValueAtTime(0.001, tBolt + 0.10);
        osc3.connect(gain3);
        gain3.connect(pipeline.input);
        osc3.start(tBolt);
        osc3.stop(tBolt + 0.10);
    }

    playWeaponDraw(weaponKey, x, y, sourceEntity = null) {
        if (!this.ctx || this.muted) return;
        const maxRange = (sourceEntity === world.player) ? 1200 : 420;
        const pipeline = this.createSpatialPipeline(x, y, maxRange, sourceEntity);
        if (!pipeline) return;

        const now = this.ctx.currentTime;
        const volScale = (sourceEntity === world.player) ? 1.0 : 0.45;

        if (weaponKey === "AWP") {
            // Two-stage heavy sniper bolt pull + lock
            const osc1 = this.ctx.createOscillator();
            const gain1 = this.ctx.createGain();
            osc1.type = 'sawtooth';
            osc1.frequency.setValueAtTime(320, now + 0.06);
            osc1.frequency.linearRampToValueAtTime(680, now + 0.18);
            gain1.gain.setValueAtTime(0.24 * volScale, now + 0.06);
            gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.20);
            osc1.connect(gain1);
            gain1.connect(pipeline.input);
            osc1.start(now + 0.06);
            osc1.stop(now + 0.20);

            const osc2 = this.ctx.createOscillator();
            const gain2 = this.ctx.createGain();
            osc2.type = 'triangle';
            osc2.frequency.setValueAtTime(920, now + 0.24);
            osc2.frequency.exponentialRampToValueAtTime(260, now + 0.34);
            gain2.gain.setValueAtTime(0.28 * volScale, now + 0.24);
            gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
            osc2.connect(gain2);
            gain2.connect(pipeline.input);
            osc2.start(now + 0.24);
            osc2.stop(now + 0.34);
        } else if (weaponKey === "AK47" || weaponKey === "M4A1" || weaponKey === "MP5" || weaponKey === "VECTOR") {
            // Crisp rifle/SMG charging handle rack
            const osc = this.ctx.createOscillator();
            const gain = this.ctx.createGain();
            osc.type = 'square';
            osc.frequency.setValueAtTime(520, now + 0.04);
            osc.frequency.linearRampToValueAtTime(1180, now + 0.12);
            osc.frequency.exponentialRampToValueAtTime(340, now + 0.19);
            gain.gain.setValueAtTime(0.18 * volScale, now + 0.04);
            gain.gain.exponentialRampToValueAtTime(0.001, now + 0.20);
            osc.connect(gain);
            gain.connect(pipeline.input);
            osc.start(now + 0.04);
            osc.stop(now + 0.20);
        } else if (weaponKey === "KNIFE") {
            // Metallic blade unsheathe ring
            const osc = this.ctx.createOscillator();
            const gain = this.ctx.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(2400, now);
            osc.frequency.exponentialRampToValueAtTime(3600, now + 0.09);
            gain.gain.setValueAtTime(0.14 * volScale, now);
            gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
            osc.connect(gain);
            gain.connect(pipeline.input);
            osc.start(now);
            osc.stop(now + 0.11);
        } else if (weaponKey === "DEAGLE" || weaponKey === "USP" || weaponKey === "GLOCK" || weaponKey === "DUALIES") {
            // Sharp pistol slide / hammer snap
            const osc = this.ctx.createOscillator();
            const gain = this.ctx.createGain();
            osc.type = 'triangle';
            osc.frequency.setValueAtTime(1150, now + 0.02);
            osc.frequency.exponentialRampToValueAtTime(380, now + 0.10);
            gain.gain.setValueAtTime(0.20 * volScale, now + 0.02);
            gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
            osc.connect(gain);
            gain.connect(pipeline.input);
            osc.start(now + 0.02);
            osc.stop(now + 0.11);
        } else {
            // Soft cloth/pin rustle for grenades & C4
            const noise = this.ctx.createBufferSource();
            noise.buffer = this.createBufferNoise(0.10);
            const filter = this.ctx.createBiquadFilter();
            filter.type = 'bandpass';
            filter.frequency.value = 1400;
            const gain = this.ctx.createGain();
            gain.gain.setValueAtTime(0.14 * volScale, now);
            gain.gain.exponentialRampToValueAtTime(0.001, now + 0.10);
            noise.connect(filter);
            filter.connect(gain);
            gain.connect(pipeline.input);
            noise.start(now);
        }
    }

    createSpatialPipeline(sourceX, sourceY, maxAudibleRange = 1400, sourceEntity = null, isGunshot = false, cleanupMs = 1300) {
        if (!this.ctx || this.muted) return null;
        const sfxScale = this.getEffectiveSfxGain();
        if (sfxScale <= 0.001) return null;

        const listener = getActiveFocus();
        if (sourceX === undefined || sourceY === undefined || !listener) {
            return { input: this.ctx.destination, isOccluded: false };
        }

        const dx = sourceX - listener.x;
        const dy = sourceY - listener.y;
        const dist = Math.hypot(dx, dy);
        const isDistantGunshot = isGunshot && dist > maxAudibleRange;

        if (dist > maxAudibleRange && !isDistantGunshot) return null;

        let panner = null;
        if (this.ctx.createStereoPanner) {
            panner = this.ctx.createStereoPanner();
            const panValue = Math.max(-1.0, Math.min(1.0, dx / 550));
            panner.pan.setValueAtTime(panValue, this.ctx.currentTime);
        }

        const isEnemy = sourceEntity && (sourceEntity.team !== world.playerTeam);

        let hasLOS = true;
        if (dist > 350 && losCheckerFn) {
            hasLOS = losCheckerFn(listener.x, listener.y, sourceX, sourceY);
        }

        const occlusionFilter = this.ctx.createBiquadFilter();
        occlusionFilter.type = 'lowpass';
        if (isDistantGunshot) {
            occlusionFilter.frequency.setValueAtTime(1100, this.ctx.currentTime);
            occlusionFilter.Q.setValueAtTime(1.0, this.ctx.currentTime);
        } else if (!hasLOS) {
            occlusionFilter.frequency.setValueAtTime(isEnemy ? 1400 : 450, this.ctx.currentTime);
            occlusionFilter.Q.setValueAtTime(isEnemy ? 1.0 : 2.0, this.ctx.currentTime);
        } else {
            occlusionFilter.frequency.setValueAtTime(20000, this.ctx.currentTime);
        }

        const distanceGain = this.ctx.createGain();
        let volumeMultiplier;

        if (isDistantGunshot) {
            const farT = Math.min(1.0, (dist - maxAudibleRange) / 1600);
            volumeMultiplier = isEnemy
                ? Math.max(0.12, 0.22 - farT * 0.10)
                : Math.max(0.08, 0.11 - farT * 0.03);
        } else if (isEnemy) {
            const normDist = Math.min(1.0, dist / maxAudibleRange);
            const enemyFalloff = Math.max(0.25, Math.pow(1.0 - normDist, 0.50));
            volumeMultiplier = (hasLOS ? enemyFalloff : enemyFalloff * 0.82) * 2.2;
        } else {
            const defaultFalloff = Math.max(0.04, 1.0 - (dist / maxAudibleRange));
            volumeMultiplier = hasLOS ? defaultFalloff : defaultFalloff * 0.65;
        }

        distanceGain.gain.setValueAtTime(volumeMultiplier * sfxScale, this.ctx.currentTime);

        if (panner) {
            occlusionFilter.connect(panner);
            panner.connect(distanceGain);
        } else {
            occlusionFilter.connect(distanceGain);
        }
        distanceGain.connect(this.ctx.destination);

        setTimeout(() => {
            try {
                occlusionFilter.disconnect();
                if (panner) panner.disconnect();
                distanceGain.disconnect();
            } catch (_) {}
        }, cleanupMs);

        return { input: occlusionFilter, isOccluded: !hasLOS };
    }

    createBufferNoise(duration = 0.5) {
        if (!this.ctx) return null;
        if (this.noiseCache[duration]) return this.noiseCache[duration];
        const bufferSize = Math.floor(this.ctx.sampleRate * duration);
        const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < bufferSize; i++) {
            data[i] = Math.random() * 2 - 1;
        }
        this.noiseCache[duration] = buffer;
        return buffer;
    }

    playPistol(x, y, sourceEntity = null) {
        if (!this.ctx || this.muted) return;
        const pipeline = this.createSpatialPipeline(x, y, 1200, sourceEntity, true);
        if (!pipeline) return;

        const now = this.ctx.currentTime;
        const noise = this.ctx.createBufferSource();
        noise.buffer = this.createBufferNoise(0.08);
        const filter = this.ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.value = 1800;

        const gain = this.ctx.createGain();
        gain.gain.setValueAtTime(0.4, now);
        gain.gain.exponentialRampToValueAtTime(0.01, now + 0.08);

        noise.connect(filter);
        filter.connect(gain);
        gain.connect(pipeline.input);
        noise.start(now);
    }

    playDeagle(x, y, sourceEntity = null) {
        if (!this.ctx || this.muted) return;
        const pipeline = this.createSpatialPipeline(x, y, 1400, sourceEntity, true);
        if (!pipeline) return;

        const now = this.ctx.currentTime;
        const noise = this.ctx.createBufferSource();
        noise.buffer = this.createBufferNoise(0.22);
        const filter = this.ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 2400;

        const gain = this.ctx.createGain();
        gain.gain.setValueAtTime(0.7, now);
        gain.gain.exponentialRampToValueAtTime(0.01, now + 0.22);

        noise.connect(filter);
        filter.connect(gain);
        gain.connect(pipeline.input);
        noise.start(now);
    }

    playRifle(x, y, sourceEntity = null) {
        if (!this.ctx || this.muted) return;
        const pipeline = this.createSpatialPipeline(x, y, 1500, sourceEntity, true);
        if (!pipeline) return;

        const now = this.ctx.currentTime;
        const noise = this.ctx.createBufferSource();
        noise.buffer = this.createBufferNoise(0.12);
        const filter = this.ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 2200;

        const gain = this.ctx.createGain();
        gain.gain.setValueAtTime(0.5, now);
        gain.gain.exponentialRampToValueAtTime(0.01, now + 0.12);

        noise.connect(filter);
        filter.connect(gain);
        gain.connect(pipeline.input);
        noise.start(now);
    }

    playVector(x, y, sourceEntity = null) {
        if (!this.ctx || this.muted) return;
        const pipeline = this.createSpatialPipeline(x, y, 1300, sourceEntity, true);
        if (!pipeline) return;

        const now = this.ctx.currentTime;
        const noise = this.ctx.createBufferSource();
        noise.buffer = this.createBufferNoise(0.065);
        const filter = this.ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.value = 2600;
        filter.Q.value = 1.2;

        const gain = this.ctx.createGain();
        gain.gain.setValueAtTime(0.42, now);
        gain.gain.exponentialRampToValueAtTime(0.01, now + 0.065);

        noise.connect(filter);
        filter.connect(gain);
        gain.connect(pipeline.input);
        noise.start(now);
    }

    playAWP(x, y, sourceEntity = null) {
        if (!this.ctx || this.muted) return;
        const pipeline = this.createSpatialPipeline(x, y, 2200, sourceEntity, true);
        if (!pipeline) return;

        const now = this.ctx.currentTime;
        const noise = this.ctx.createBufferSource();
        noise.buffer = this.createBufferNoise(0.45);
        const filter = this.ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 1000;

        const gain = this.ctx.createGain();
        gain.gain.setValueAtTime(1.0, now);
        gain.gain.exponentialRampToValueAtTime(0.01, now + 0.45);

        noise.connect(filter);
        filter.connect(gain);
        gain.connect(pipeline.input);
        noise.start(now);
    }

    playKnifeSwing() {
        if (!this.ctx || this.muted) return;
        const sfxScale = this.getEffectiveSfxGain();
        if (sfxScale <= 0.001) return;

        const now = this.ctx.currentTime;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(600, now);
        osc.frequency.exponentialRampToValueAtTime(100, now + 0.08);

        gain.gain.setValueAtTime(0.2 * sfxScale, now);
        gain.gain.exponentialRampToValueAtTime(0.01, now + 0.08);

        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(now);
        osc.stop(now + 0.08);
    }

    playHitTick() {
        if (!this.ctx || this.muted) return;
        const sfxScale = this.getEffectiveSfxGain();
        if (sfxScale <= 0.001) return;

        const now = this.ctx.currentTime;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(1200, now);

        gain.gain.setValueAtTime(0.15 * sfxScale, now);
        gain.gain.exponentialRampToValueAtTime(0.01, now + 0.04);

        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(now);
        osc.stop(now + 0.04);
    }

    playWallImpact(x, y, isPenetration = false) {
        if (!this.ctx || this.muted) return;
        const pipeline = this.createSpatialPipeline(x, y, 750);
        if (!pipeline) return;

        const now = this.ctx.currentTime;
        const noise = this.ctx.createBufferSource();
        noise.buffer = this.createBufferNoise(0.05);

        const filter = this.ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.setValueAtTime(isPenetration ? 1400 : 2400, now);
        filter.Q.setValueAtTime(2.2, now);

        const gain = this.ctx.createGain();
        gain.gain.setValueAtTime(isPenetration ? 0.16 : 0.22, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);

        noise.connect(filter);
        filter.connect(gain);
        gain.connect(pipeline.input);
        noise.start(now);
    }

    playScopeZoom(stage = 1) {
        if (!this.ctx || this.muted) return;
        const sfxScale = this.getEffectiveSfxGain();
        if (sfxScale <= 0.001) return;

        const now = this.ctx.currentTime;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();

        const pitchTable = {
            0: { start: 1050, end: 580 },
            1: { start: 1050, end: 1380 },
            2: { start: 1350, end: 1720 },
            3: { start: 1650, end: 2100 }
        };
        const tone = pitchTable[stage] || pitchTable[1];

        osc.type = 'triangle';
        osc.frequency.setValueAtTime(tone.start, now);
        osc.frequency.exponentialRampToValueAtTime(tone.end, now + 0.045);

        gain.gain.setValueAtTime(0.18 * sfxScale, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);

        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(now);
        osc.stop(now + 0.05);
    }

    playHeadshotDing() {
        if (!this.ctx || this.muted) return;
        const sfxScale = this.getEffectiveSfxGain();
        if (sfxScale <= 0.001) return;

        const now = this.ctx.currentTime;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(2800, now);

        gain.gain.setValueAtTime(0.4 * sfxScale, now);
        gain.gain.exponentialRampToValueAtTime(0.01, now + 0.12);

        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(now);
        osc.stop(now + 0.12);
    }

    playC4Beep(pitchMult = 1.0, x, y) {
        if (!this.ctx || this.muted) return;
        const sfxScale = this.getEffectiveSfxGain();
        if (sfxScale <= 0.001) return;

        const now = this.ctx.currentTime;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();

        osc.type = 'sine';
        osc.frequency.value = 2400 * pitchMult;

        const listener = getActiveFocus();
        let volume = 0.35;
        let panValue = 0;

        if (listener && x !== undefined && y !== undefined) {
            const dx = x - listener.x;
            const dy = y - listener.y;
            const dist = Math.hypot(dx, dy);

            panValue = Math.max(-1.0, Math.min(1.0, dx / 700));
            const falloff = Math.max(0, 1.0 - dist / 2400);
            volume = 0.16 + falloff * 0.22;
        }

        gain.gain.setValueAtTime(volume * sfxScale, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);

        if (this.ctx.createStereoPanner) {
            const panner = this.ctx.createStereoPanner();
            panner.pan.setValueAtTime(panValue, now);
            osc.connect(gain);
            gain.connect(panner);
            panner.connect(this.ctx.destination);
        } else {
            osc.connect(gain);
            gain.connect(this.ctx.destination);
        }

        osc.start(now);
        osc.stop(now + 0.08);
    }

    async playDefuseStartAudio() {
        if (this.muted) return;
        this.init();
        if (!this.ctx) return;
        if (this.ctx.state === 'suspended') {
            try { await this.ctx.resume(); } catch (_) {}
        }

        const nowMs = performance.now();
        if (nowMs - (this.lastDefuseAudioPlayTime || -9999) < 350) return;
        this.lastDefuseAudioPlayTime = nowMs;

        const sfxScale = this.getEffectiveSfxGain();
        if (sfxScale <= 0.001) return;

        if (!this.decodedBuffers['DEFUSING_SFX'] && this.decodingPromises['DEFUSING_SFX']) {
            await this.decodingPromises['DEFUSING_SFX'];
        }

        const buffer = this.decodedBuffers['DEFUSING_SFX'];
        if (buffer) {
            const now = this.ctx.currentTime;
            const src = this.ctx.createBufferSource();
            src.buffer = buffer;

            const gain = this.ctx.createGain();
            gain.gain.setValueAtTime(0.95 * sfxScale, now);

            src.connect(gain);
            gain.connect(this.ctx.destination);
            src.onended = () => {
                try {
                    src.disconnect();
                    gain.disconnect();
                } catch (_) {}
            };
            src.start(now);
            return;
        }

        const fallbackUrl = this.fallbackSfxUrls?.['DEFUSING_SFX'];
        if (fallbackUrl) {
            try {
                const el = new Audio(fallbackUrl);
                el.volume = Math.min(1.0, sfxScale);
                await el.play();
                return;
            } catch (_) {}
        }

        // Synth fallback if defusing.wav is missing
        const now = this.ctx.currentTime;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(1600, now);
        osc.frequency.exponentialRampToValueAtTime(800, now + 0.06);
        gain.gain.setValueAtTime(0.28 * sfxScale, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(now);
        osc.stop(now + 0.06);
    }

    async playPlantStartAudio(x, y) {
        if (this.muted) return;
        this.init();
        if (!this.ctx) return;
        if (this.ctx.state === 'suspended') {
            try { await this.ctx.resume(); } catch (_) {}
        }

        // Only characters within vision range (520 px) can hear the bomb plant tap
        const listener = getActiveFocus() || world.player;
        if (listener && x !== undefined && y !== undefined) {
            if (Math.hypot(x - listener.x, y - listener.y) > FIXED_VISION_RANGE) {
                return;
            }
        }

        const nowMs = performance.now();
        if (nowMs - (this.lastPlantAudioPlayTime || -9999) < 350) return;
        this.lastPlantAudioPlayTime = nowMs;

        const sfxScale = this.getEffectiveSfxGain();
        if (sfxScale <= 0.001) return;

        if (!this.decodedBuffers['PLANTING_SFX'] && this.decodingPromises['PLANTING_SFX']) {
            await this.decodingPromises['PLANTING_SFX'];
        }

        const buffer = this.decodedBuffers['PLANTING_SFX'];
        if (buffer) {
            const now = this.ctx.currentTime;
            const src = this.ctx.createBufferSource();
            src.buffer = buffer;

            const dist = (listener && x !== undefined && y !== undefined)
                ? Math.hypot(x - listener.x, y - listener.y)
                : 0;
            const falloff = Math.max(0.25, 1.0 - (dist / FIXED_VISION_RANGE) * 0.65);

            const gain = this.ctx.createGain();
            gain.gain.setValueAtTime(0.90 * falloff * sfxScale, now);

            if (this.ctx.createStereoPanner && listener && x !== undefined) {
                const panner = this.ctx.createStereoPanner();
                panner.pan.setValueAtTime(Math.max(-1.0, Math.min(1.0, (x - listener.x) / 420)), now);
                src.connect(gain);
                gain.connect(panner);
                panner.connect(this.ctx.destination);
                src.onended = () => {
                    try {
                        src.disconnect();
                        gain.disconnect();
                        panner.disconnect();
                    } catch (_) {}
                };
            } else {
                src.connect(gain);
                gain.connect(this.ctx.destination);
                src.onended = () => {
                    try {
                        src.disconnect();
                        gain.disconnect();
                    } catch (_) {}
                };
            }

            src.start(now);
            return;
        }

        const fallbackUrl = this.fallbackSfxUrls?.['PLANTING_SFX'];
        if (fallbackUrl) {
            try {
                const el = new Audio(fallbackUrl);
                el.volume = Math.min(1.0, sfxScale);
                await el.play();
                return;
            } catch (_) {}
        }

        // Synth fallback if planting.wav is missing
        const now = this.ctx.currentTime;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(1100, now);
        osc.frequency.exponentialRampToValueAtTime(650, now + 0.05);
        gain.gain.setValueAtTime(0.22 * sfxScale, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(now);
        osc.stop(now + 0.05);
    }

    playDefuseClick(x, y) {
        this.playDefuseStartAudio();
    }

    playBuySound() {
        if (!this.ctx || this.muted) return;
        const sfxScale = this.getEffectiveSfxGain();
        if (sfxScale <= 0.001) return;

        const now = this.ctx.currentTime;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(800, now);
        osc.frequency.setValueAtTime(1200, now + 0.06);

        gain.gain.setValueAtTime(0.25 * sfxScale, now);
        gain.gain.exponentialRampToValueAtTime(0.01, now + 0.12);

        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(now);
        osc.stop(now + 0.12);
    }

    playC4Explosion(x, y) {
        if (!this.ctx || this.muted) return;
        const pipeline = this.createSpatialPipeline(x, y, 2600);
        if (!pipeline) return;

        const now = this.ctx.currentTime;
        const noise = this.ctx.createBufferSource();
        noise.buffer = this.createBufferNoise(1.2);
        const filter = this.ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(900, now);
        filter.frequency.exponentialRampToValueAtTime(80, now + 1.2);

        const gain = this.ctx.createGain();
        gain.gain.setValueAtTime(1.5, now);
        gain.gain.exponentialRampToValueAtTime(0.01, now + 1.2);

        noise.connect(filter);
        filter.connect(gain);
        gain.connect(pipeline.input);
        noise.start(now);
    }

    getGrenadeLeadInTime(grenadeType) {
        const leadIns = {
            HEGRENADE: 0.24,
            FLASH: 0.49,
            SMOKE: 0.32,
            MOLOTOV: 0.22
        };
        return leadIns[grenadeType] || 0.22;
    }

    playGrenadeGroundHit(x, y, grenadeType = 'SMOKE', startTime = null) {
        if (this.muted) return 0;
        this.init();
        if (!this.ctx) return 0;

        const pipeline = this.createSpatialPipeline(x, y, 1200, null, false, 900);
        if (!pipeline) return 0;

        const t = startTime !== null ? startTime : this.ctx.currentTime;

        // Glass bottle ground impact before Molotov shatters and ignites
        if (grenadeType === 'MOLOTOV') {
            const hitDuration = 0.22;

            const thudNoise = this.ctx.createBufferSource();
            thudNoise.buffer = this.createBufferNoise(0.09);
            const thudFilter = this.ctx.createBiquadFilter();
            thudFilter.type = 'bandpass';
            thudFilter.frequency.setValueAtTime(850, t);
            thudFilter.Q.setValueAtTime(2.0, t);

            const thudGain = this.ctx.createGain();
            thudGain.gain.setValueAtTime(0.45, t);
            thudGain.gain.exponentialRampToValueAtTime(0.001, t + 0.09);

            thudNoise.connect(thudFilter);
            thudFilter.connect(thudGain);
            thudGain.connect(pipeline.input);
            thudNoise.start(t);

            [2450, 3380].forEach((freq, idx) => {
                const osc = this.ctx.createOscillator();
                const g = this.ctx.createGain();
                osc.type = 'triangle';
                osc.frequency.setValueAtTime(freq, t + idx * 0.035);
                osc.frequency.exponentialRampToValueAtTime(freq * 0.72, t + idx * 0.035 + 0.08);

                g.gain.setValueAtTime(0.32, t + idx * 0.035);
                g.gain.exponentialRampToValueAtTime(0.001, t + idx * 0.035 + 0.08);

                osc.connect(g);
                g.connect(pipeline.input);
                osc.start(t + idx * 0.035);
                osc.stop(t + idx * 0.035 + 0.085);
            });

            return hitDuration;
        }

        // Metallic canister ground-hit clip (0.00s - 0.36s) from flashbang.wav for Smoke
        const flashBuffer = this.decodedBuffers['GRENADE_FLASH_SFX'] || this.decodedBuffers['GRENADE_HE_SFX'];
        if (!flashBuffer) return 0;

        const hitDuration = Math.min(0.36, Math.max(0.08, flashBuffer.duration * 0.4));
        const src = this.ctx.createBufferSource();
        src.buffer = flashBuffer;

        const gain = this.ctx.createGain();
        gain.gain.setValueAtTime(0.85, t);
        gain.gain.setValueAtTime(0.85, t + hitDuration - 0.04);
        gain.gain.exponentialRampToValueAtTime(0.001, t + hitDuration);

        src.connect(gain);
        gain.connect(pipeline.input);
        src.onended = () => {
            try {
                src.disconnect();
                gain.disconnect();
            } catch (_) {}
        };
        src.start(t, 0.0, hitDuration);
        return hitDuration;
    }

    _getAudibleBufferEnd(buffer) {
        if (!buffer) return 0;
        if (typeof buffer._audibleEndSec === 'number') return buffer._audibleEndSec;

        let lastAudibleSample = buffer.length - 1;
        const threshold = 0.004;
        outer: for (let i = buffer.length - 1; i >= 0; i--) {
            for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
                if (Math.abs(buffer.getChannelData(ch)[i]) > threshold) {
                    lastAudibleSample = i;
                    break outer;
                }
            }
        }

        const endSec = Math.max(0.12, Math.min(buffer.duration, (lastAudibleSample + 1) / buffer.sampleRate));
        buffer._audibleEndSec = endSec;
        return endSec;
    }

    playGrenadeSequence(grenadeType, x, y, skipGroundHit = false) {
        if (this.muted) return;
        this.init();
        if (!this.ctx) return;

        const grenadeProfiles = {
            HEGRENADE: { bufferKey: 'GRENADE_HE_SFX', maxRange: 1850, gain: 1.00, needsStandardGroundHit: false, fadeOutDuration: 0 },
            FLASH: { bufferKey: 'GRENADE_FLASH_SFX', maxRange: 1650, gain: 0.95, needsStandardGroundHit: false, fadeOutDuration: 0.55 },
            MOLOTOV: { bufferKey: 'GRENADE_MOLOTOV_SFX', maxRange: 1450, gain: 0.90, needsStandardGroundHit: true, fadeOutDuration: 0 },
            SMOKE: { bufferKey: 'GRENADE_SMOKE_SFX', maxRange: 1450, gain: 0.90, needsStandardGroundHit: true, fadeOutDuration: 0.90 }
        };

        const profile = grenadeProfiles[grenadeType] || grenadeProfiles.SMOKE;
        const popBuffer = this.decodedBuffers[profile.bufferKey];
        const now = this.ctx.currentTime;
        let popStartDelay = 0;

        if (!skipGroundHit && profile.needsStandardGroundHit) {
            const hitLen = this.playGrenadeGroundHit(x, y, grenadeType, now);
            if (hitLen > 0) {
                popStartDelay = Math.max(0, hitLen - 0.04);
            }
        }

        const totalClipSec = popStartDelay + (popBuffer ? popBuffer.duration : 1.1);
        const cleanupMs = Math.max(1800, Math.ceil(totalClipSec * 1000) + 500);

        const pipeline = this.createSpatialPipeline(x, y, profile.maxRange, null, false, cleanupMs);
        if (!pipeline) return;

        if (popBuffer) {
            const src = this.ctx.createBufferSource();
            src.buffer = popBuffer;

            const startTime = now + popStartDelay;
            const gain = this.ctx.createGain();
            gain.gain.setValueAtTime(profile.gain, startTime);

            if (profile.fadeOutDuration > 0) {
                const audibleEnd = this._getAudibleBufferEnd(popBuffer);
                const fadeDur = Math.min(profile.fadeOutDuration, audibleEnd * 0.65);
                const fadeStart = startTime + Math.max(0.02, audibleEnd - fadeDur);
                const fadeMid = fadeStart + fadeDur * 0.45;
                const fadeEnd = startTime + audibleEnd;

                gain.gain.setValueAtTime(profile.gain, fadeStart);
                gain.gain.exponentialRampToValueAtTime(Math.max(0.001, profile.gain * 0.35), fadeMid);
                gain.gain.exponentialRampToValueAtTime(0.0001, fadeEnd);
                gain.gain.setValueAtTime(0, fadeEnd + 0.005);
            }

            src.connect(gain);
            gain.connect(pipeline.input);
            src.onended = () => {
                try {
                    src.disconnect();
                    gain.disconnect();
                } catch (_) {}
            };
            src.start(startTime, 0.0);
            return;
        }

        const fallbackDur = (grenadeType === 'SMOKE' || grenadeType === 'FLASH') ? 1.1 : 0.5;
        const noise = this.ctx.createBufferSource();
        noise.buffer = this.createBufferNoise(fallbackDur);
        const filter = this.ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(grenadeType === 'HEGRENADE' ? 380 : 600, now);

        const gain = this.ctx.createGain();
        gain.gain.setValueAtTime(grenadeType === 'HEGRENADE' ? 0.95 : 0.6, now);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + fallbackDur);

        noise.connect(filter);
        filter.connect(gain);
        gain.connect(pipeline.input);
        noise.start(now);
    }

    playSmokePop(x, y) {
        this.playGrenadeSequence('SMOKE', x, y);
    }

    stopFootstep(sourceEntity) {
        if (!sourceEntity || !sourceEntity._activeFootstep) return;
        const active = sourceEntity._activeFootstep;
        sourceEntity._activeFootstep = null;

        if (!this.ctx) return;
        const now = this.ctx.currentTime;
        try {
            if (active.gain) {
                active.gain.gain.cancelScheduledValues(now);
                active.gain.gain.setValueAtTime(Math.max(0.0001, active.gain.gain.value), now);
                active.gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.02);
            }
            if (active.nodes) {
                for (let i = 0; i < active.nodes.length; i++) {
                    try { active.nodes[i].stop(now + 0.022); } catch (_) {}
                }
            }
        } catch (_) {}
    }

    playFootstep(x, y, sourceEntity = null) {
        if (!this.ctx || this.muted) return;
        if (sourceEntity) {
            if (sourceEntity.isDead || !sourceEntity.isMoving || sourceEntity.isSilentWalking) {
                this.stopFootstep(sourceEntity);
                return;
            }
            // Cut any previous step on this character so footsteps never overlap
            this.stopFootstep(sourceEntity);
        }

        const pipeline = this.createSpatialPipeline(x, y, FOOTSTEP_LISTEN_RADIUS, sourceEntity);
        if (!pipeline) return;

        const now = this.ctx.currentTime;
        const isSelf = sourceEntity && (sourceEntity === world.player);
        const isEnemy = sourceEntity && (sourceEntity.team !== world.playerTeam);
        const roleGain = isSelf ? 0.12 : (isEnemy ? 0.28 : 0.15);

        // Alternate left/right foot pitch slightly so sprinting sounds like a natural stride
        let stepSign = 1;
        if (sourceEntity) {
            sourceEntity._stepAlt = !sourceEntity._stepAlt;
            stepSign = sourceEntity._stepAlt ? 1 : -1;
        }
        const pitchScale = 1 + stepSign * 0.05 + (Math.random() - 0.5) * 0.03;

        const footstepBuffer = this.decodedBuffers['FOOTSTEP_SFX'];
        if (footstepBuffer) {
            const maxStepDur = Math.min(footstepBuffer.duration, 0.26);
            const src = this.ctx.createBufferSource();
            src.buffer = footstepBuffer;
            src.playbackRate.setValueAtTime(pitchScale, now);

            const gain = this.ctx.createGain();
            gain.gain.setValueAtTime(roleGain, now);
            if (maxStepDur > 0.05) {
                gain.gain.setValueAtTime(roleGain, now + maxStepDur - 0.03);
                gain.gain.exponentialRampToValueAtTime(0.0001, now + maxStepDur);
            }

            src.connect(gain);
            gain.connect(pipeline.input);

            const handle = { nodes: [src], gain };
            if (sourceEntity) sourceEntity._activeFootstep = handle;

            src.onended = () => {
                if (sourceEntity && sourceEntity._activeFootstep === handle) {
                    sourceEntity._activeFootstep = null;
                }
                try {
                    src.disconnect();
                    gain.disconnect();
                } catch (_) {}
            };
            src.start(now, 0.0, maxStepDur);
            return;
        }

        const stepBusGain = this.ctx.createGain();
        stepBusGain.gain.setValueAtTime(1.0, now);
        stepBusGain.connect(pipeline.input);

        // 1. Solid rubber-sole heel thud (fallback before footstep.wav decodes)
        const heelOsc = this.ctx.createOscillator();
        const heelGain = this.ctx.createGain();
        heelOsc.type = 'sine';
        heelOsc.frequency.setValueAtTime(138 * pitchScale, now);
        heelOsc.frequency.exponentialRampToValueAtTime(38, now + 0.065);

        heelGain.gain.setValueAtTime(roleGain * 1.1, now);
        heelGain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);

        heelOsc.connect(heelGain);
        heelGain.connect(stepBusGain);
        heelOsc.start(now);
        heelOsc.stop(now + 0.07);

        // 2. Ultra-short dry stone/concrete tap (22ms, zero sandy hiss tail)
        const tap = this.ctx.createBufferSource();
        tap.buffer = this.createBufferNoise(0.022);

        const tapFilter = this.ctx.createBiquadFilter();
        tapFilter.type = 'bandpass';
        tapFilter.frequency.setValueAtTime(820 * pitchScale, now);
        tapFilter.Q.setValueAtTime(3.2, now);

        const tapGain = this.ctx.createGain();
        tapGain.gain.setValueAtTime(roleGain * 0.55, now);
        tapGain.gain.exponentialRampToValueAtTime(0.001, now + 0.022);

        tap.connect(tapFilter);
        tapFilter.connect(tapGain);
        tapGain.connect(stepBusGain);
        tap.start(now);

        // 3. Soft secondary toe-off plant (+32ms) for heavy boot weight
        const toeTime = now + 0.032;
        const toeOsc = this.ctx.createOscillator();
        const toeGain = this.ctx.createGain();
        toeOsc.type = 'sine';
        toeOsc.frequency.setValueAtTime(105 * pitchScale, toeTime);
        toeOsc.frequency.exponentialRampToValueAtTime(42, toeTime + 0.045);

        toeGain.gain.setValueAtTime(roleGain * 0.45, toeTime);
        toeGain.gain.exponentialRampToValueAtTime(0.001, toeTime + 0.048);

        toeOsc.connect(toeGain);
        toeGain.connect(stepBusGain);
        toeOsc.start(toeTime);
        toeOsc.stop(toeTime + 0.048);

        const handle = { nodes: [heelOsc, tap, toeOsc], gain: stepBusGain };
        if (sourceEntity) sourceEntity._activeFootstep = handle;
        toeOsc.onended = () => {
            if (sourceEntity && sourceEntity._activeFootstep === handle) {
                sourceEntity._activeFootstep = null;
            }
            try { stepBusGain.disconnect(); } catch (_) {}
        };
    }

    announce(text, targetTeam = "ALL", force = false) {
        if (this.muted) return;
        if (targetTeam !== "ALL" && targetTeam !== world.playerTeam) return;

        const radioScale = this.masterVolume * this.radioVolume;
        if (radioScale <= 0.001) return;

        const now = performance.now();
        if (!force && (now - this.lastRadioCallTime < 2500)) return;
        this.lastRadioCallTime = now;

        try {
            if ('speechSynthesis' in window) {
                window.speechSynthesis.cancel();
                const msg = new SpeechSynthesisUtterance(text);
                msg.rate = 1.05;
                msg.pitch = 0.85;
                msg.volume = radioScale;
                window.speechSynthesis.speak(msg);
            }
        } catch (e) {
            console.warn("Speech Synthesis unavailable", e);
        }
    }

    _getLobbyTargetVolume() {
        if (this.muted || this.lobbyMusicMuted) return 0;
        return Math.max(0, Math.min(1, this.masterVolume * this.lobbyMusicBaseVolume));
    }

    isLobbyMusicMuted() {
        return Boolean(this.lobbyMusicMuted);
    }

    toggleLobbyMusicMute() {
        this.lobbyMusicMuted = !this.lobbyMusicMuted;
        try {
            if (typeof localStorage !== 'undefined') {
                localStorage.setItem('cs2d_lobby_music_muted_v1', this.lobbyMusicMuted ? '1' : '0');
            }
        } catch (_) {}

        if (this.lobbyMusicMuted) {
            this._unbindLobbyUnlock();
            this._cancelLobbyFade();
            if (this.lobbyTrack) {
                this.lobbyTrack.volume = 0;
                this.lobbyTrack.pause();
            }
        } else if (this.lobbyActive || world.gameState === "START") {
            this.startLobbyMusic(350);
        }
        return this.lobbyMusicMuted;
    }

    _ensureLobbyTrack() {
        if (!this.lobbyTrack) {
            const track = new Audio(this.lobbyMusicSrc);
            track.loop = true;
            track.preload = 'auto';
            track.volume = 0;
            this.lobbyTrack = track;
        }
        return this.lobbyTrack;
    }

    _cancelLobbyFade() {
        if (this.lobbyFadeRaf !== null) {
            cancelAnimationFrame(this.lobbyFadeRaf);
            this.lobbyFadeRaf = null;
        }
    }

    _rampLobbyVolume(targetVol, durationMs, onComplete = null) {
        const track = this._ensureLobbyTrack();
        this._cancelLobbyFade();

        const startVol = track.volume;
        const clampedTarget = Math.max(0, Math.min(1, targetVol));
        if (durationMs <= 0 || Math.abs(clampedTarget - startVol) < 0.005) {
            track.volume = clampedTarget;
            if (onComplete) onComplete();
            return;
        }

        const startTime = performance.now();
        const step = (now) => {
            const t = Math.min(1, (now - startTime) / durationMs);
            const eased = 1 - Math.pow(1 - t, 2);
            track.volume = Math.max(0, Math.min(1, startVol + (clampedTarget - startVol) * eased));

            if (t < 1) {
                this.lobbyFadeRaf = requestAnimationFrame(step);
            } else {
                this.lobbyFadeRaf = null;
                if (onComplete) onComplete();
            }
        };
        this.lobbyFadeRaf = requestAnimationFrame(step);
    }

    _unbindLobbyUnlock() {
        if (!this.lobbyUnlockBound || !this._boundLobbyUnlock) return;
        this.lobbyUnlockBound = false;
        window.removeEventListener('pointerdown', this._boundLobbyUnlock);
        window.removeEventListener('keydown', this._boundLobbyUnlock);
    }

    startLobbyMusic(fadeInMs = 500) {
        this.lobbyActive = true;
        if (this.lobbyMusicMuted) {
            this._unbindLobbyUnlock();
            this._cancelLobbyFade();
            if (this.lobbyTrack && !this.lobbyTrack.paused) {
                this.lobbyTrack.volume = 0;
                this.lobbyTrack.pause();
            }
            return;
        }
        const track = this._ensureLobbyTrack();
        const targetVol = this._getLobbyTargetVolume();

        const attemptPlay = () => {
            if (!this.lobbyActive || this.lobbyMusicMuted) return;
            const playPromise = track.play();
            if (playPromise && typeof playPromise.then === 'function') {
                playPromise
                    .then(() => {
                        if (!this.lobbyActive || this.lobbyMusicMuted) {
                            track.volume = 0;
                            track.pause();
                            if (!this.lobbyActive) track.currentTime = 0;
                            return;
                        }
                        this._unbindLobbyUnlock();
                        this._rampLobbyVolume(this._getLobbyTargetVolume(), fadeInMs);
                    })
                    .catch(() => {
                        if (!this.lobbyUnlockBound && this.lobbyActive) {
                            this.lobbyUnlockBound = true;
                            this._boundLobbyUnlock = (e) => {
                                // Skip unlocking if the player's very first click is Start Match or the Lobby Mute toggle
                                if (e?.target?.closest?.('#btn-start-match, #btn-toggle-lobby-music')) return;
                                this._unbindLobbyUnlock();
                                if (this.lobbyActive) attemptPlay();
                            };
                            window.addEventListener('pointerdown', this._boundLobbyUnlock);
                            window.addEventListener('keydown', this._boundLobbyUnlock);
                        }
                    });
            } else if (this.lobbyActive) {
                this._rampLobbyVolume(targetVol, fadeInMs);
            }
        };

        attemptPlay();
    }

    fadeOutLobbyMusic(fadeOutMs = 1200) {
        this.lobbyActive = false;
        this._unbindLobbyUnlock();

        const track = this.lobbyTrack;
        if (!track || track.paused) {
            this._cancelLobbyFade();
            return;
        }

        this._rampLobbyVolume(0, fadeOutMs, () => {
            if (!this.lobbyActive) {
                track.pause();
                track.currentTime = 0;
            }
        });
    }
}

export const audio = new AudioSynthesizer();
// --- ARSENAL WEAPON SKIN REGISTRY & AUTO-CROP ART ASSET MANAGER ---
export const ARSENAL_WEAPONS_ORDER = [
    { key: "USP", label: "USP" },
    { key: "GLOCK", label: "Glock" },
    { key: "DUALIES", label: "Dual Berettas" },
    { key: "DEAGLE", label: "Desert Eagle" },
    { key: "MP5", label: "MP5" },
    { key: "VECTOR", label: "KRISS Vector" },
    { key: "M4A1", label: "M4A1" },
    { key: "AK47", label: "AK-47" },
    { key: "AWP", label: "AWP" }
];

export const WEAPON_SKINS = {
    USP: [],
    GLOCK: [],
    DUALIES: [
        {
            id: "蜜語頑心",
            weaponKey: "DUALIES",
            name: "蜜語頑心",
            hudArt: "蜜語頑心.jpg",
            killBanner: "蜜語頑心kb.png",
            topDownLeftArt: "蜜語頑心 L TD.png",
            topDownRightArt: "蜜語頑心 R TD.png"
        }
    ],
    DEAGLE: [
        {
            id: "保衛者",
            weaponKey: "DEAGLE",
            name: "保衛者",
            hudArt: "保衛者.jpg",
            killBanner: "保衛者kb.png",
            topDownArt: "保衛者TD.png"
        }
    ],
    MP5: [
        {
            id: "穿心玫瑰",
            weaponKey: "MP5",
            name: "穿心玫瑰",
            hudArt: "穿心玫瑰.jpg",
            killBanner: "穿心玫瑰kb.png",
            topDownArt: "穿心玫瑰TD.png"
        }
    ],
    VECTOR: [
        {
            id: "漆夜金鱗",
            weaponKey: "VECTOR",
            name: "漆夜金鱗",
            hudArt: "漆夜金鱗.jpg",
            killBanner: "漆夜金鱗kb.png",
            topDownArt: "漆夜金鱗TD.png"
        },
        {
            id: "鯉躍龍門",
            weaponKey: "VECTOR",
            name: "鯉躍龍門",
            hudArt: "鯉躍龍門.jpg",
            killBanner: "鯉躍龍門kb.png",
            topDownArt: "鯉躍龍門TD.png"
        }
    ],
    M4A1: [
        {
            id: "暮曉星櫻",
            weaponKey: "M4A1",
            name: "暮曉星櫻",
            hudArt: "暮曉星櫻.jpg",
            killBanner: "暮曉星櫻kb.png",
            topDownArt: "暮曉星櫻TD.png"
        },
        {
            id: "子夜抹律",
            weaponKey: "M4A1",
            name: "子夜抹律",
            hudArt: "子夜抹律.jpg",
            killBanner: "子夜抹律kb.png",
            topDownArt: "子夜抹律TD.png"
        },
        {
            id: "幻櫻脈動",
            weaponKey: "M4A1",
            name: "幻櫻脈動",
            hudArt: "幻櫻脈動.jpg",
            killBanner: "幻櫻脈動kb.png",
            topDownArt: "幻櫻脈動TD.png"
        }
    ],
    AK47: [
        {
            id: "草源狂牛-開膛手",
            weaponKey: "AK47",
            name: "草源狂牛-開膛手",
            hudArt: "草源狂牛-開膛手.jpg",
            killBanner: "草源狂牛-開膛手kb.png",
            topDownArt: "草源狂牛-開膛手TD.png"
        }
    ],
    AWP: [
        {
            id: "戰術大師",
            weaponKey: "AWP",
            name: "戰術大師",
            hudArt: "戰術大師.jpg",
            killBanner: "戰術大師kb.png",
            topDownArt: "戰術大師TD.png"
        },
        {
            id: "雅典娜夜語",
            weaponKey: "AWP",
            name: "雅典娜夜語",
            hudArt: "雅典娜夜語.jpg",
            killBanner: "雅典娜夜語kb.png",
            topDownArt: "雅典娜夜語TD.png"
        },
        {
            id: "皇家獵手",
            weaponKey: "AWP",
            name: "皇家獵手",
            hudArt: "皇家獵手.jpg",
            killBanner: "皇家獵手kb.png",
            topDownArt: "皇家獵手TD.png"
        }
    ]
};

// --- OPERATIVE SHOULDER, ARM, GLOVE & STANCE CONFIGURATION ---
export const OPERATIVE_RIG_CONFIG = {
    "shoulderRadius": 4,
    "shoulderOffsetX": -2,
    "shoulderOffsetY": 18,
    "armWidth": 3,
    "gloveRadius": 3.7,
    "stanceHoldDuration": 1.0
};

export const TOP_DOWN_SPRITE_CONFIG = {
    "USP": {
        "src": "Usp TD.png",
        "facing": "UP",
        "targetLength": 26,
        "widthScale": 1.05,
        "gripFromMuzzle": 0.72,
        "gunOffsetX": 6.5,
        "gunOffsetY": -6,
        "muzzleDist": 16,
        "rightHandX": 7.5,
        "rightHandY": -3,
        "leftHandX": 7.5,
        "leftHandY": -9.5,
        "groundDropLength": 22
    },
    "GLOCK": {
        "src": "Glock TD.png",
        "facing": "UP",
        "targetLength": 24,
        "widthScale": 1.05,
        "gripFromMuzzle": 0.7,
        "gunOffsetX": 7,
        "gunOffsetY": -5.5,
        "muzzleDist": 15,
        "rightHandX": 7.5,
        "rightHandY": -3,
        "leftHandX": 7.5,
        "leftHandY": -9.5,
        "groundDropLength": 20
    },
    "DEAGLE": {
        "src": "保衛者TD.png",
        "fallbackSrcs": [
            "DE TD.png.png"
        ],
        "facing": "UP",
        "targetLength": 29,
        "widthScale": 1.12,
        "gripFromMuzzle": 0.7,
        "gunOffsetX": 7,
        "gunOffsetY": -6,
        "muzzleDist": 20,
        "rightHandX": 7.5,
        "rightHandY": -3,
        "leftHandX": 7.5,
        "leftHandY": -9.5,
        "groundDropLength": 24,
        "skinOverrides": {
            "保衛者": {
                "src": "保衛者TD.png"
            }
        }
    },
    "DUALIES": {
        "leftSrc": "Dual L TD.png",
        "rightSrc": "Dual R TD.png",
        "facing": "UP",
        "targetLength": 24,
        "widthScale": 1.05,
        "gripFromMuzzle": 0.68,
        "gunOffsetX": 0,
        "gunOffsetY": 0,
        "muzzleDist": 16,
        "rightHandX": 0,
        "rightHandY": 0,
        "leftHandX": 0,
        "leftHandY": 0,
        "dualSpreadY": 11,
        "toeInAngleDeg": 6,
        "groundDropLength": 22,
        "skinOverrides": {
            "蜜語頑心": {
                "leftSrc": "蜜語頑心 L TD.png",
                "rightSrc": "蜜語頑心 R TD.png",
                "toeInAngleDeg": 14
            }
        }
    },
    "MP5": {
        "src": "Mp5 TD.png",
        "facing": "UP",
        "targetLength": 54,
        "widthScale": 1.1,
        "gripFromMuzzle": 0.66,
        "gunOffsetX": -4,
        "gunOffsetY": 0,
        "muzzleDist": 33,
        "rightHandX": -4,
        "rightHandY": 2,
        "leftHandX": 13,
        "leftHandY": 1,
        "groundDropLength": 36,
        "skinOverrides": {
            "穿心玫瑰": {
                "src": "穿心玫瑰TD.png",
                "muzzleDist": 32
            }
        }
    },
    "VECTOR": {
        "src": "Kriss Vector TD.png",
        "facing": "UP",
        "targetLength": 56,
        "widthScale": 1.12,
        "gripFromMuzzle": 0.68,
        "gunOffsetX": -4,
        "gunOffsetY": 0,
        "muzzleDist": 34,
        "rightHandX": -4,
        "rightHandY": 2,
        "leftHandX": 15,
        "leftHandY": 1,
        "groundDropLength": 40,
        "skinOverrides": {
            "漆夜金鱗": {
                "src": "漆夜金鱗TD.png",
                "targetLength": 59,
                "muzzleDist": 38
            },
            "鯉躍龍門": {
                "src": "鯉躍龍門TD.png",
                "targetLength": 59,
                "muzzleDist": 36
            }
        }
    },
    "M4A1": {
        "src": "M4A1 TD.png",
        "facing": "UP",
        "targetLength": 64,
        "widthScale": 1.1,
        "gripFromMuzzle": 0.65,
        "gunOffsetX": -4,
        "gunOffsetY": 0,
        "muzzleDist": 38,
        "rightHandX": -4,
        "rightHandY": 2,
        "leftHandX": 17,
        "leftHandY": 1,
        "groundDropLength": 46,
        "skinOverrides": {
            "暮曉星櫻": {
                "src": "暮曉星櫻TD.png"
            },
            "子夜抹律": {
                "src": "子夜抹律TD.png"
            },
            "幻櫻脈動": {
                "src": "幻櫻脈動TD.png"
            }
        }
    },
    "AK47": {
        "src": "AK47 TD.png",
        "facing": "UP",
        "targetLength": 69,
        "widthScale": 1.1,
        "gripFromMuzzle": 0.65,
        "gunOffsetX": -4,
        "gunOffsetY": 0,
        "muzzleDist": 39,
        "rightHandX": -4,
        "rightHandY": 2,
        "leftHandX": 17,
        "leftHandY": 1,
        "groundDropLength": 48,
        "skinOverrides": {
            "草源狂牛-開膛手": {
                "src": "草源狂牛-開膛手TD.png",
                "targetLength": 70
            }
        }
    },
    "AWP": {
        "src": "AWP TD.png",
        "facing": "UP",
        "targetLength": 84,
        "widthScale": 1.5,
        "gripFromMuzzle": 0.64,
        "gunOffsetX": 6.5,
        "gunOffsetY": 0,
        "muzzleOffsetY": 1,
        "muzzleDist": 4,
        "rightHandX": -1,
        "rightHandY": 0.5,
        "leftHandX": 22,
        "leftHandY": -4,
        "groundDropLength": 60,
        "skinOverrides": {
            "戰術大師": {
                "src": "戰術大師TD.png",
                "widthScale": 1.34
            },
            "雅典娜夜語": {
                "src": "雅典娜夜語TD.png",
                "widthScale": 1.46
            },
            "皇家獵手": {
                "src": "皇家獵手TD.png"
            }
        }
    },
    "KNIFE": {
        "src": "knife TD.png",
        "facing": "UP",
        "targetLength": 24,
        "widthScale": 1.05,
        "gripFromMuzzle": 0.74,
        "gunOffsetX": 6.5,
        "gunOffsetY": 8.5,
        "muzzleDist": 17,
        "rightHandX": 3,
        "rightHandY": 8,
        "leftHandX": 3,
        "leftHandY": -21.5,
        "groundDropLength": 20
    },
    "HEGRENADE": {
        "targetLength": 14,
        "widthScale": 1,
        "gripFromMuzzle": 0.5,
        "gunOffsetX": 2,
        "gunOffsetY": 0,
        "muzzleDist": 10,
        "rightHandX": 0,
        "rightHandY": 0,
        "leftHandX": -4,
        "leftHandY": -3,
        "groundDropLength": 14
    },
    "SMOKE": {
        "targetLength": 16,
        "widthScale": 1,
        "gripFromMuzzle": 0.5,
        "gunOffsetX": 2,
        "gunOffsetY": 0,
        "muzzleDist": 10,
        "rightHandX": 0,
        "rightHandY": 0,
        "leftHandX": -4,
        "leftHandY": -3,
        "groundDropLength": 16
    },
    "FLASH": {
        "targetLength": 15,
        "widthScale": 1,
        "gripFromMuzzle": 0.5,
        "gunOffsetX": 2,
        "gunOffsetY": 0,
        "muzzleDist": 10,
        "rightHandX": 0,
        "rightHandY": 0,
        "leftHandX": -4,
        "leftHandY": -3,
        "groundDropLength": 15
    },
    "MOLOTOV": {
        "targetLength": 18,
        "widthScale": 1,
        "gripFromMuzzle": 0.5,
        "gunOffsetX": 2,
        "gunOffsetY": 0,
        "muzzleDist": 10,
        "rightHandX": 0,
        "rightHandY": 0,
        "leftHandX": -4,
        "leftHandY": -3,
        "groundDropLength": 18
    }
};


export function getTopDownWeaponConfig(weaponKey, skinId = null) {
    const base = TOP_DOWN_SPRITE_CONFIG[weaponKey] || null;
    if (!base) return null;
    if (skinId && base.skinOverrides && base.skinOverrides[skinId]) {
        return { ...base, ...base.skinOverrides[skinId] };
    }
    return base;
}

export function getWeaponHandAnchors(weaponKey, skinId = null, stanceProgress = 0) {
    const cfg = getTopDownWeaponConfig(weaponKey, skinId);
    const t = stanceProgress || 0;

    if (weaponKey === "DUALIES" && cfg) {
        const baseX = (1 - t) * 14 + t * 10;
        const spreadY = cfg.dualSpreadY || 11;
        return {
            leftHandX: baseX + (cfg.leftHandX || 0),
            leftHandY: -spreadY + (cfg.leftHandY || 0) - t * 2,
            rightHandX: baseX + (cfg.rightHandX || 0),
            rightHandY: spreadY + (cfg.rightHandY || 0) + t * 2
        };
    }

    const mountX = (1 - t) * 14 + t * 6;
    const mountY = (1 - t) * 6 + t * 12;
    const mountAngle = (1 - t) * 0.0 + t * 0.45;
    const rCos = Math.cos(mountAngle);
    const rSin = Math.sin(mountAngle);

    const rx = cfg ? cfg.rightHandX : -4;
    const ry = cfg ? cfg.rightHandY : 2;
    const lx = cfg ? cfg.leftHandX : 14;
    const ly = cfg ? cfg.leftHandY : 1;

    return {
        rightHandX: mountX + (rx * rCos - ry * rSin),
        rightHandY: mountY + (rx * rSin + ry * rCos),
        leftHandX: mountX + (lx * rCos - ly * rSin),
        leftHandY: mountY + (lx * rSin + ly * rCos)
    };
}

// Returns exact world-space firing spot { x, y, angle } for bullets, muzzle flashes & tracers
export function getWeaponMuzzleWorldPos(char, dualSide = null, forceCombatStance = false) {
    if (!char) return { x: 0, y: 0, angle: 0 };
    const wepKey = char.getEquippedKey ? char.getEquippedKey() : "USP";
    const skinId = char.activeWeaponSkins?.[wepKey] || (!char.isBot ? getEquippedSkinId(wepKey) : null) || null;
    const cfg = getTopDownWeaponConfig(wepKey, skinId);

    const holdDur = OPERATIVE_RIG_CONFIG.stanceHoldDuration ?? 1.0;
    const isShooting = (world.gameTime - (char.lastShotTime || -99)) < holdDur;
    const rawT = (forceCombatStance || isShooting || char.isSilentWalking) ? 0 : (char.stanceProgress || 0);
    const t = rawT * rawT * (3 - 2 * rawT); // Cubic smoothstep matching visual weapon rig

    let localMuzzleX = 20;
    let localMuzzleY = 0;
    let localAngleOffset = 0;

    if (wepKey === "DUALIES" && cfg) {
        const baseX = (1 - t) * 14 + t * 10;
        const spreadY = cfg.dualSpreadY || 11;
        const toeInRad = ((cfg.toeInAngleDeg || 6) * Math.PI) / 180;
        const sprintAngle = t * 0.35;
        const reach = (cfg.gunOffsetX || 0) + (cfg.muzzleDist || 16);
        const lat = (cfg.gunOffsetY || 0) + (cfg.muzzleOffsetY || 0);

        const computeSide = (isLeft) => {
            const hx = baseX + (isLeft ? (cfg.leftHandX || 0) : (cfg.rightHandX || 0));
            const hy = isLeft
                ? (-spreadY + (cfg.leftHandY || 0) - t * 2)
                : (spreadY + (cfg.rightHandY || 0) + t * 2);
            const ang = (isLeft ? toeInRad : -toeInRad) + sprintAngle;
            const c = Math.cos(ang);
            const s = Math.sin(ang);
            return { x: hx + reach * c - lat * s, y: hy + reach * s + lat * c, ang };
        };

        if (dualSide === "left" || dualSide === "right") {
            const side = computeSide(dualSide === "left");
            localMuzzleX = side.x;
            localMuzzleY = side.y;
            localAngleOffset = side.ang;
        } else {
            // Centerline midpoint between both barrels when querying for the crosshair
            const leftSide = computeSide(true);
            const rightSide = computeSide(false);
            localMuzzleX = (leftSide.x + rightSide.x) * 0.5;
            localMuzzleY = (leftSide.y + rightSide.y) * 0.5;
            localAngleOffset = sprintAngle;
        }
    } else if (cfg) {
        const mountX = (1 - t) * 14 + t * 6;
        const mountY = (1 - t) * 6 + t * 12;
        localAngleOffset = (1 - t) * 0.0 + t * 0.45;

        const c = Math.cos(localAngleOffset);
        const s = Math.sin(localAngleOffset);
        const reach = (cfg.gunOffsetX || 0) + (cfg.muzzleDist || 24);
        const lat = (cfg.gunOffsetY || 0) + (cfg.muzzleOffsetY || 0);
        localMuzzleX = mountX + reach * c - lat * s;
        localMuzzleY = mountY + reach * s + lat * c;
    }

    const bodyCos = Math.cos(char.angle || 0);
    const bodySin = Math.sin(char.angle || 0);
    return {
        x: char.x + (localMuzzleX * bodyCos - localMuzzleY * bodySin),
        y: char.y + (localMuzzleX * bodySin + localMuzzleY * bodyCos),
        angle: normalizeAngle((char.angle || 0) + localAngleOffset)
    };
}

let equippedSkinResolverFn = () => null;
export function registerEquippedSkinResolver(fn) {
    equippedSkinResolverFn = fn;
}
export function getEquippedSkinId(weaponKey) {
    return equippedSkinResolverFn ? equippedSkinResolverFn(weaponKey) : null;
}

class ArtAssetManager {
    constructor() {
        this.hudImages = {};
        this.killBannerImages = {};
        this.killBannerCanvases = {};
        this.killBannerDataUrls = {};
        this.topDownSprites = {};      // key -> trimmed canvas/image (DUALIES -> { left, right })
        this.topDownSkinSprites = {};  // skinId -> trimmed canvas/image (蜜語頑心 -> { left, right })
        this.grenadeSprites = {};      // HEGRENADE | SMOKE | FLASH | MOLOTOV -> procedural pixel-art canvas
        this.streakBadges = {};        // EASY | HARD | EXPERT -> loaded PNG badge images
        this.heKillFrames = [];        // 6x 256x256 transparent HE kill feather burst frames
        this.preloadPromise = null;
        this.topDownPromise = null;
        this.streakBadgePromise = null;
        this.heKillPromise = null;
        this._buildGrenadePixelArt();
    }

    _buildGrenadePixelArt() {
        if (typeof document === "undefined") return;

        // 1. HE Grenade (Olive fragmentation body + brass spoon/ring)
        const he = document.createElement("canvas");
        he.width = 16; he.height = 16;
        const hCtx = he.getContext("2d");
        hCtx.imageSmoothingEnabled = false;
        hCtx.fillStyle = "#09090b"; hCtx.fillRect(4, 3, 8, 11);
        hCtx.fillStyle = "#3f6212"; hCtx.fillRect(5, 4, 6, 9);
        hCtx.fillStyle = "#65a30d"; hCtx.fillRect(6, 5, 2, 7);
        hCtx.fillStyle = "#1a2e05";
        hCtx.fillRect(5, 7, 6, 1); hCtx.fillRect(5, 10, 6, 1); hCtx.fillRect(8, 4, 1, 9);
        hCtx.fillStyle = "#eab308"; hCtx.fillRect(6, 1, 4, 2); // Fuze collar
        hCtx.fillStyle = "#d4d4d8"; hCtx.fillRect(11, 2, 2, 6); // Spoon
        this.grenadeSprites.HEGRENADE = he;

        // 2. Smoke Grenade (Tactical grey canister + cyan stripe + pin)
        const smk = document.createElement("canvas");
        smk.width = 16; smk.height = 18;
        const sCtx = smk.getContext("2d");
        sCtx.imageSmoothingEnabled = false;
        sCtx.fillStyle = "#09090b"; sCtx.fillRect(4, 3, 8, 13);
        sCtx.fillStyle = "#64748b"; sCtx.fillRect(5, 4, 6, 11);
        sCtx.fillStyle = "#94a3b8"; sCtx.fillRect(6, 4, 2, 11);
        sCtx.fillStyle = "#38bdf8"; sCtx.fillRect(5, 8, 6, 3); // Identification band
        sCtx.fillStyle = "#cbd5e1"; sCtx.fillRect(6, 1, 4, 2);
        sCtx.fillStyle = "#e2e8f0"; sCtx.fillRect(11, 2, 2, 7);
        this.grenadeSprites.SMOKE = smk;

        // 3. Flashbang (Metallic steel stun body + yellow tactical band)
        const fls = document.createElement("canvas");
        fls.width = 16; fls.height = 17;
        const fCtx = fls.getContext("2d");
        fCtx.imageSmoothingEnabled = false;
        fCtx.fillStyle = "#09090b"; fCtx.fillRect(4, 3, 8, 12);
        fCtx.fillStyle = "#cbd5e1"; fCtx.fillRect(5, 4, 6, 10);
        fCtx.fillStyle = "#f8fafc"; fCtx.fillRect(6, 4, 2, 10);
        fCtx.fillStyle = "#facc15"; fCtx.fillRect(5, 7, 6, 3); // Stun band
        fCtx.fillStyle = "#475569"; fCtx.fillRect(6, 1, 4, 2);
        fCtx.fillStyle = "#94a3b8"; fCtx.fillRect(11, 2, 2, 6);
        this.grenadeSprites.FLASH = fls;

        // 4. Molotov Cocktail (Amber glass bottle + burning cloth wick)
        const mol = document.createElement("canvas");
        mol.width = 16; mol.height = 20;
        const mCtx = mol.getContext("2d");
        mCtx.imageSmoothingEnabled = false;
        // Flame tip
        mCtx.fillStyle = "#ef4444"; mCtx.fillRect(6, 0, 4, 3);
        mCtx.fillStyle = "#facc15"; mCtx.fillRect(7, 1, 2, 2);
        // Cloth rag & neck
        mCtx.fillStyle = "#f5f5f4"; mCtx.fillRect(6, 3, 4, 3);
        mCtx.fillStyle = "#09090b"; mCtx.fillRect(6, 6, 4, 3);
        mCtx.fillStyle = "#b45309"; mCtx.fillRect(7, 6, 2, 3);
        // Bottle body
        mCtx.fillStyle = "#09090b"; mCtx.fillRect(4, 9, 8, 10);
        mCtx.fillStyle = "#92400e"; mCtx.fillRect(5, 10, 6, 8);
        mCtx.fillStyle = "#f97316"; mCtx.fillRect(6, 12, 4, 5); // Fuel glow
        mCtx.fillStyle = "#fde047"; mCtx.fillRect(6, 11, 1, 5); // Glass highlight
        this.grenadeSprites.MOLOTOV = mol;

        // Convert offscreen grenade canvases into persistent HTMLImageElements so GPU GC never evicts them
        for (const [gKey, cnv] of Object.entries(this.grenadeSprites)) {
            try {
                const img = new Image();
                img.src = cnv.toDataURL("image/png");
                this.grenadeSprites[gKey] = img;
            } catch (_) {}
        }
    }

    getWeaponSkins(weaponKey) {
        return WEAPON_SKINS[weaponKey] || [];
    }

    getSkinMeta(weaponKey, skinId) {
        if (!weaponKey || !skinId) return null;
        return (WEAPON_SKINS[weaponKey] || []).find(s => s.id === skinId) || null;
    }

    getTopDownSprite(weaponKey, skinId = null) {
        if (this.grenadeSprites[weaponKey]) {
            return this.grenadeSprites[weaponKey];
        }
        if (skinId && this.topDownSkinSprites[skinId]) {
            return this.topDownSkinSprites[skinId];
        }
        return this.topDownSprites[weaponKey] || null;
    }

    getStreakBadge(themeKey) {
        return this.streakBadges[themeKey] || null;
    }

    preloadStreakBadges(basePath = "./") {
        if (this.streakBadgePromise) return this.streakBadgePromise;
        const entries = Object.values(STREAK_THEMES);
        this.streakBadgePromise = Promise.all(
            entries.map(async (theme) => {
                const img = await this._loadImageWithFallback([`${basePath}${theme.badgeFile}`]);
                if (img) {
                    this.streakBadges[theme.key] = img;
                }
            })
        ).finally(() => {
            const missingAny = entries.some(t => !this.streakBadges[t.key]);
            if (missingAny) this.streakBadgePromise = null;
        });
        return this.streakBadgePromise;
    }

    getHEKillFrames() {
        return this.heKillFrames;
    }

    _extractWhiteBgVFXFrame(img, isDissipationFrame = false) {
        try {
            const SIZE = 256;
            const c = document.createElement("canvas");
            c.width = SIZE;
            c.height = SIZE;
            const g = c.getContext("2d", { willReadFrequently: true });
            g.imageSmoothingEnabled = true;
            g.imageSmoothingQuality = "high";
            g.drawImage(img, 0, 0, SIZE, SIZE);

            const imgData = g.getImageData(0, 0, SIZE, SIZE);
            const data = imgData.data;

            if (isDissipationFrame) {
                // Frame 6: loose lavender feathers & stardust (smooth luminance-to-alpha matte)
                for (let i = 0; i < data.length; i += 4) {
                    const r = data[i], gr = data[i + 1], b = data[i + 2];
                    const minC = r < gr ? (r < b ? r : b) : (gr < b ? gr : b);
                    const darkness = 255 - minC;
                    if (darkness <= 6) {
                        data[i + 3] = 0;
                        continue;
                    }
                    const softMask = darkness < 18 ? (darkness - 6) / 12 : 1.0;
                    const a = Math.min(1.0, Math.pow(darkness / 255, 0.72) * 1.55) * softMask;
                    if (a <= 0.004) {
                        data[i + 3] = 0;
                        continue;
                    }
                    data[i]     = Math.max(0, Math.min(255, Math.round(255 - (255 - r) / a)));
                    data[i + 1] = Math.max(0, Math.min(255, Math.round(255 - (255 - gr) / a)));
                    data[i + 2] = Math.max(0, Math.min(255, Math.round(255 - (255 - b) / a)));
                    data[i + 3] = Math.round(a * 255);
                }
            } else {
                // Frames 1-5: border flood-fill strips exterior white while keeping outlined white feathers opaque
                const total = SIZE * SIZE;
                const exterior = new Uint8Array(total);
                const queue = new Int32Array(total);
                let head = 0, tail = 0;

                const isExteriorWhite = (pIdx) => {
                    const o = pIdx * 4;
                    const r = data[o], gr = data[o + 1], b = data[o + 2];
                    const minC = r < gr ? (r < b ? r : b) : (gr < b ? gr : b);
                    const maxC = r > gr ? (r > b ? r : b) : (gr > b ? gr : b);
                    return minC >= 240 && (maxC - minC) <= 14;
                };

                const enqueueExt = (x, y) => {
                    if (x < 0 || x >= SIZE || y < 0 || y >= SIZE) return;
                    const pIdx = y * SIZE + x;
                    if (exterior[pIdx]) return;
                    if (isExteriorWhite(pIdx)) {
                        exterior[pIdx] = 1;
                        queue[tail++] = pIdx;
                    }
                };

                for (let x = 0; x < SIZE; x++) {
                    enqueueExt(x, 0);
                    enqueueExt(x, SIZE - 1);
                }
                for (let y = 0; y < SIZE; y++) {
                    enqueueExt(0, y);
                    enqueueExt(SIZE - 1, y);
                }

                while (head < tail) {
                    const pIdx = queue[head++];
                    data[pIdx * 4 + 3] = 0;
                    const x = pIdx % SIZE;
                    const y = (pIdx - x) / SIZE;
                    enqueueExt(x - 1, y);
                    enqueueExt(x + 1, y);
                    enqueueExt(x, y - 1);
                    enqueueExt(x, y + 1);
                }

                // Softly de-fringe outer lavender glow (stops at dark ink outlines so inner feathers stay crisp)
                const haloDist = new Uint8Array(total);
                let hHead = 0, hTail = 0;
                for (let pIdx = 0; pIdx < total; pIdx++) {
                    if (!exterior[pIdx]) continue;
                    const x = pIdx % SIZE;
                    const y = (pIdx - x) / SIZE;
                    const neighbors = [
                        x > 0 ? pIdx - 1 : -1,
                        x < SIZE - 1 ? pIdx + 1 : -1,
                        y > 0 ? pIdx - SIZE : -1,
                        y < SIZE - 1 ? pIdx + SIZE : -1
                    ];
                    for (let n = 0; n < 4; n++) {
                        const nb = neighbors[n];
                        if (nb < 0 || exterior[nb] || haloDist[nb] > 0) continue;
                        const o = nb * 4;
                        const r = data[o], gr = data[o + 1], b = data[o + 2];
                        const minC = r < gr ? (r < b ? r : b) : (gr < b ? gr : b);
                        const maxC = r > gr ? (r > b ? r : b) : (gr > b ? gr : b);
                        if (maxC >= 185 && minC >= 115) {
                            haloDist[nb] = 1;
                            queue[hTail++] = nb;
                        }
                    }
                }

                const MAX_HALO = 14;
                while (hHead < hTail) {
                    const pIdx = queue[hHead++];
                    const dist = haloDist[pIdx];
                    const o = pIdx * 4;
                    const r = data[o], gr = data[o + 1], b = data[o + 2];
                    const minC = r < gr ? (r < b ? r : b) : (gr < b ? gr : b);
                    const maxC = r > gr ? (r > b ? r : b) : (gr > b ? gr : b);
                    const darkness = 255 - minC;
                    const chroma = maxC - minC;
                    const strength = Math.max(darkness, chroma * 1.15);

                    let a = Math.min(1.0, Math.pow(strength / 255, 0.72) * 1.75);
                    if (dist > 9) {
                        const seamT = (dist - 9) / (MAX_HALO - 9);
                        a = a + (1.0 - a) * seamT;
                    }
                    if (a <= 0.01) {
                        data[o + 3] = 0;
                    } else if (a < 0.995) {
                        data[o]     = Math.max(0, Math.min(255, Math.round(255 - (255 - r) / a)));
                        data[o + 1] = Math.max(0, Math.min(255, Math.round(255 - (255 - gr) / a)));
                        data[o + 2] = Math.max(0, Math.min(255, Math.round(255 - (255 - b) / a)));
                        data[o + 3] = Math.round(a * 255);
                    }

                    if (dist < MAX_HALO) {
                        const x = pIdx % SIZE;
                        const y = (pIdx - x) / SIZE;
                        const neighbors = [
                            x > 0 ? pIdx - 1 : -1,
                            x < SIZE - 1 ? pIdx + 1 : -1,
                            y > 0 ? pIdx - SIZE : -1,
                            y < SIZE - 1 ? pIdx + SIZE : -1
                        ];
                        for (let n = 0; n < 4; n++) {
                            const nb = neighbors[n];
                            if (nb < 0 || exterior[nb] || haloDist[nb] > 0) continue;
                            const no = nb * 4;
                            const nr = data[no], ng = data[no + 1], nbC = data[no + 2];
                            const nMin = nr < ng ? (nr < nbC ? nr : nbC) : (ng < nbC ? ng : nbC);
                            const nMax = nr > ng ? (nr > nbC ? nr : nbC) : (ng > nbC ? ng : nbC);
                            if (nMax >= 185 && nMin >= 115) {
                                haloDist[nb] = dist + 1;
                                queue[hTail++] = nb;
                            }
                        }
                    }
                }
            }

            g.putImageData(imgData, 0, 0);
            const persistentImg = new Image();
            persistentImg.src = c.toDataURL("image/png");
            return persistentImg;
        } catch (_) {
            return img;
        }
    }

    preloadHEKillFrames(basePath = "./") {
        if (this.heKillPromise) return this.heKillPromise;
        const files = [
            "he_kill_1.png",
            "he_kill_2.png",
            "he_kill_3.png",
            "he_kill_4.png",
            "he_kill_5.png",
            "he_kill_6.png"
        ];
        this.heKillPromise = Promise.all(
            files.map(async (fileName, idx) => {
                const img = await this._loadImageWithFallback([`${basePath}${fileName}`]);
                if (img) {
                    this.heKillFrames[idx] = this._extractWhiteBgVFXFrame(img, idx === 5);
                }
            })
        ).finally(() => {
            const missingAny = files.some((_, idx) => !this.heKillFrames[idx]);
            if (missingAny) this.heKillPromise = null;
        });
        return this.heKillPromise;
    }

    _trimTransparentSprite(img) {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (!w || !h) return { img, sx: 0, sy: 0, sw: w, sh: h, width: w, height: h };

        try {
            const tmp = document.createElement("canvas");
            tmp.width = w;
            tmp.height = h;
            const tCtx = tmp.getContext("2d", { willReadFrequently: true });
            tCtx.imageSmoothingEnabled = false;
            tCtx.drawImage(img, 0, 0);

            const data = tCtx.getImageData(0, 0, w, h).data;
            let minX = w, minY = h, maxX = -1, maxY = -1;
            for (let y = 0; y < h; y++) {
                for (let x = 0; x < w; x++) {
                    if (data[(y * w + x) * 4 + 3] > 16) {
                        if (x < minX) minX = x;
                        if (x > maxX) maxX = x;
                        if (y < minY) minY = y;
                        if (y > maxY) maxY = y;
                    }
                }
            }

            if (maxX < minX || maxY < minY) {
                return { img, sx: 0, sy: 0, sw: w, sh: h, width: w, height: h };
            }

            const cw = maxX - minX + 1;
            const ch = maxY - minY + 1;
            return { img, sx: minX, sy: minY, sw: cw, sh: ch, width: cw, height: ch };
        } catch (_) {
            return { img, sx: 0, sy: 0, sw: w, sh: h, width: w, height: h };
        }
    }

    _loadImageWithFallback(urls) {
        return new Promise((resolve) => {
            let idx = 0;
            const tryNext = () => {
                if (idx >= urls.length) {
                    resolve(null);
                    return;
                }
                const img = new Image();
                img.onload = () => resolve(img);
                img.onerror = () => {
                    idx++;
                    tryNext();
                };
                img.src = encodeURI(urls[idx]);
            };
            tryNext();
        });
    }

    _extractTrimmedKillBanner(img) {
        try {
            const w = img.naturalWidth || img.width;
            const h = img.naturalHeight || img.height;
            if (!w || !h) return null;

            const srcCanvas = document.createElement("canvas");
            srcCanvas.width = w;
            srcCanvas.height = h;
            const sCtx = srcCanvas.getContext("2d", { willReadFrequently: true });
            sCtx.drawImage(img, 0, 0);

            const imgData = sCtx.getImageData(0, 0, w, h);
            const data = imgData.data;
            const visited = new Uint8Array(w * h);
            const queue = new Int32Array(w * h);
            let head = 0;
            let tail = 0;

            const isOuterBlack = (pIdx) => {
                const o = pIdx * 4;
                return (data[o] + data[o + 1] + data[o + 2]) <= 28;
            };

            const enqueue = (x, y) => {
                if (x < 0 || x >= w || y < 0 || y >= h) return;
                const pIdx = y * w + x;
                if (visited[pIdx]) return;
                visited[pIdx] = 1;
                if (isOuterBlack(pIdx)) {
                    queue[tail++] = pIdx;
                }
            };

            for (let x = 0; x < w; x++) {
                enqueue(x, 0);
                enqueue(x, h - 1);
            }
            for (let y = 0; y < h; y++) {
                enqueue(0, y);
                enqueue(w - 1, y);
            }

            while (head < tail) {
                const pIdx = queue[head++];
                data[pIdx * 4 + 3] = 0;
                const x = pIdx % w;
                const y = (pIdx - x) / w;
                enqueue(x - 1, y);
                enqueue(x + 1, y);
                enqueue(x, y - 1);
                enqueue(x, y + 1);
            }

            sCtx.putImageData(imgData, 0, 0);

            let minX = w, minY = h, maxX = -1, maxY = -1;
            for (let y = 0; y < h; y++) {
                for (let x = 0; x < w; x++) {
                    if (data[(y * w + x) * 4 + 3] > 16) {
                        if (x < minX) minX = x;
                        if (x > maxX) maxX = x;
                        if (y < minY) minY = y;
                        if (y > maxY) maxY = y;
                    }
                }
            }

            if (maxX < minX || maxY < minY) return srcCanvas;

            const pad = 2;
            const cx = Math.max(0, minX - pad);
            const cy = Math.max(0, minY - pad);
            const cw = Math.min(w - cx, (maxX - minX + 1) + pad * 2);
            const ch = Math.min(h - cy, (maxY - minY + 1) + pad * 2);

            const outCanvas = document.createElement("canvas");
            outCanvas.width = cw;
            outCanvas.height = ch;
            const oCtx = outCanvas.getContext("2d");
            oCtx.imageSmoothingEnabled = false;
            oCtx.drawImage(srcCanvas, cx, cy, cw, ch, 0, 0, cw, ch);

            const dataUrl = outCanvas.toDataURL("image/png");
            const persistentImg = new Image();
            persistentImg.src = dataUrl;
            return { img: persistentImg, sx: 0, sy: 0, sw: cw, sh: ch, width: cw, height: ch, dataUrl };
        } catch (err) {
            const w = img.naturalWidth || img.width;
            const h = img.naturalHeight || img.height;
            return w && h ? { img, sx: 0, sy: 0, sw: w, sh: h, width: w, height: h } : null;
        }
    }

    preloadTopDownArt(basePath = "./") {
        if (this.topDownPromise) return this.topDownPromise;

        const baseTasks = Object.entries(TOP_DOWN_SPRITE_CONFIG).map(async ([wepKey, cfg]) => {
            if (wepKey === "DUALIES") {
                const [lImg, rImg] = await Promise.all([
                    this._loadImageWithFallback([`${basePath}${cfg.leftSrc}`, `${basePath}${cfg.leftSrc}.png`]),
                    this._loadImageWithFallback([`${basePath}${cfg.rightSrc}`, `${basePath}${cfg.rightSrc}.png`])
                ]);
                if (lImg || rImg) {
                    this.topDownSprites.DUALIES = {
                        left: lImg ? this._trimTransparentSprite(lImg) : null,
                        right: rImg ? this._trimTransparentSprite(rImg) : null
                    };
                }
            } else if (cfg.src) {
                const candidates = [
                    `${basePath}${cfg.src}`,
                    ...(cfg.fallbackSrcs || []).map(f => `${basePath}${f}`),
                    `${basePath}${cfg.src}.png`
                ];
                const img = await this._loadImageWithFallback(candidates);
                if (img) {
                    this.topDownSprites[wepKey] = this._trimTransparentSprite(img);
                }
            }
        });

        const allSkins = Object.values(WEAPON_SKINS).flat();
        const skinTasks = allSkins.map(async (skin) => {
            if (skin.weaponKey === "DUALIES" && (skin.topDownLeftArt || skin.topDownRightArt)) {
                const [lImg, rImg] = await Promise.all([
                    skin.topDownLeftArt ? this._loadImageWithFallback([`${basePath}${skin.topDownLeftArt}`, `${basePath}${skin.topDownLeftArt}.png`]) : null,
                    skin.topDownRightArt ? this._loadImageWithFallback([`${basePath}${skin.topDownRightArt}`, `${basePath}${skin.topDownRightArt}.png`]) : null
                ]);
                if (lImg || rImg) {
                    this.topDownSkinSprites[skin.id] = {
                        left: lImg ? this._trimTransparentSprite(lImg) : null,
                        right: rImg ? this._trimTransparentSprite(rImg) : null
                    };
                }
            } else if (skin.topDownArt) {
                const img = await this._loadImageWithFallback([
                    `${basePath}${skin.topDownArt}`,
                    `${basePath}${skin.topDownArt}.png`
                ]);
                if (img) {
                    this.topDownSkinSprites[skin.id] = this._trimTransparentSprite(img);
                }
            }
        });

        this.topDownPromise = Promise.all([...baseTasks, ...skinTasks]);
        return this.topDownPromise;
    }

    preloadAllSkins(basePath = "./") {
        this.preloadTopDownArt(basePath);
        this.preloadStreakBadges(basePath);
        this.preloadHEKillFrames(basePath);
        if (this.preloadPromise) return this.preloadPromise;

        const allSkins = Object.values(WEAPON_SKINS).flat();
        this.preloadPromise = Promise.all(
            allSkins.map(async (skin) => {
                const hudImg = await this._loadImageWithFallback([`${basePath}${skin.hudArt}`]);
                if (hudImg) {
                    this.hudImages[skin.id] = hudImg;
                }

                const kbImg = await this._loadImageWithFallback([
                    `${basePath}${skin.killBanner}`,
                    `${basePath}${skin.killBanner}.jpg`
                ]);
                if (kbImg) {
                    this.killBannerImages[skin.id] = kbImg;
                    const trimmed = this._extractTrimmedKillBanner(kbImg);
                    if (trimmed) {
                        this.killBannerCanvases[skin.id] = trimmed;
                        if (trimmed.dataUrl) {
                            this.killBannerDataUrls[skin.id] = trimmed.dataUrl;
                        }
                    }
                }
            })
        ).finally(() => {
            // Allow retry if any skin failed to load on an earlier call
            const missingAny = allSkins.some(s => !this.killBannerImages[s.id]);
            if (missingAny) this.preloadPromise = null;
        });
        return this.preloadPromise;
    }
}

export const artAssets = new ArtAssetManager();
