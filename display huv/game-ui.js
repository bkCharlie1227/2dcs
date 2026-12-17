/* ==========================================================================
   DOM HUD UPDATES, BUY MENU, SCOREBOARD, PAUSE MENU & 15-LEVEL PROGRESSION
   ========================================================================== */
   import {
    world,
    matchState,
    c4State,
    practiceState,
    audio,
    getDifficultyConfig,
    STREAK_THEMES,
    STREAK_THEME_ORDER,
    ARSENAL_WEAPONS_ORDER,
    WEAPON_SKINS,
    artAssets,
    getActiveFocus,
    registerProfileTagResolver,
    registerProfileDamageRecorder,
    registerBannerHandler,
    registerEquippedSkinResolver,
    registerStreakThemeResolver,
    APOCALYPSE_ABILITY_ORDER,
    APOCALYPSE_ABILITY_META,
    APOCALYPSE_MAX_LEVEL,
    apocalypseState,
    isApocalypseMode,
    isApocalypseUnlocked,
    getApocalypseStatus,
    getPlayerEquippedAbilities,
    getActivePlayerAbilityKey,
    toggleLobbyPlayerAbility,
    saveApocalypseState
} from '../state.js';
import { WEAPONS } from '../combat-match/weapon-behavior.js';
import { buyItem } from '../combat-match/match-cycle.js';
import { getPracticePreviewTier, cyclePracticePreviewTier } from '../expert-soul-harvest.js';
import { setPracticeEasyPurifyTier } from '../easy-purify.js';
import { setPracticeHardCaughtTier } from '../hard-caught.js';
import { getApocalypseRoundLockRemaining } from '../apocalypse-abilities.js';
import {
    getEvolutionUIStatus,
    runDoomEvolutionClean,
    getApocalypseBrainUIStatus,
    getBotApocalypseAbilityKey
} from '../bot/bot-evolution.js';

/* ==========================================================================
   15-LEVEL OVERALL & WEAPON MASTERY PROGRESSION SYSTEM
   ========================================================================== */
export const OVERALL_LEVEL_THRESHOLDS = [
    0, 2500, 6000, 11000, 17500,          // Lv 1 - 5: ⭐ (1 to 5)
    25500, 35000, 46000, 59000, 74000,    // Lv 6 - 10: 🪩 (1 to 5)
    91000, 111000, 134000, 160000, 190000 // Lv 11 - 15: 👑 (1 to 5)
];

export const MASTERY_CONFIG = {
    rifle: { key: "rifle", title: "Rifle Expert 🎯", desc: "AK-47 & M4A1 Damage & Kills" },
    awp:   { key: "awp",   title: "Awper Expert 🎯", desc: "AWP Sniper Damage & Kills" },
    smg:   { key: "smg",   title: "SMG Expert 🎯",   desc: "KRISS Vector & MP5 Damage & Kills" },
    kda:   { key: "kda",   title: "KDA Looper 🎯",   desc: "Total Kills Secured" },
    hs:    { key: "hs",    title: "One Tapper 🎯",   desc: "Headshot Hits & Eliminations" }
};

export const WEAPON_TYPE_CONFIG = [
    { key: "rifle",   label: "Rifles",          sub: "AK-47 • M4A1",                     masteryKey: "rifle" },
    { key: "awp",     label: "Sniper Rifle",    sub: "AWP",                              masteryKey: "awp"   },
    { key: "smg",     label: "SMGs",            sub: "KRISS Vector • MP5",               masteryKey: "smg"   },
    { key: "pistol",  label: "Pistols",         sub: "USP-S • Glock • Dualies • Deagle", masteryKey: null    },
    { key: "utility", label: "Utility & Melee", sub: "HE Grenade • Molotov • Knife",     masteryKey: null    }
];

export const playerProfile = {
    name: "Alex",
    totalKills: 0,
    totalDamage: 0,
    equippedTitle: "",
    equippedSkins: {},
    equippedStreakTheme: "",
    masteryXP: { rifle: 0, awp: 0, smg: 0, kda: 0, hs: 0 },
    weaponStats: {
        rifle:   { kills: 0, damage: 0 },
        awp:     { kills: 0, damage: 0 },
        smg:     { kills: 0, damage: 0 },
        pistol:  { kills: 0, damage: 0 },
        utility: { kills: 0, damage: 0 }
    },
    records: {
        bestWinStreak: 0,
        currentWinStreak: 0,
        shortestWinRoundElapsed: null,
        shortestWinRoundRemaining: null,
        maxRoundKills: 0,
        maxMatchKills: 0,
        maxMatchHeadshots: 0,
        instaDeletedCount: 0
    },
    recordsByDifficulty: {
        EASY: {
            bestWinStreak: 0,
            currentWinStreak: 0,
            shortestWinRoundElapsed: null,
            shortestWinRoundRemaining: null,
            maxRoundKills: 0,
            maxMatchKills: 0,
            maxMatchHeadshots: 0,
            instaDeletedCount: 0
        },
        HARD: {
            bestWinStreak: 0,
            currentWinStreak: 0,
            shortestWinRoundElapsed: null,
            shortestWinRoundRemaining: null,
            maxRoundKills: 0,
            maxMatchKills: 0,
            maxMatchHeadshots: 0,
            instaDeletedCount: 0
        },
        EXPERT: {
            bestWinStreak: 0,
            currentWinStreak: 0,
            shortestWinRoundElapsed: null,
            shortestWinRoundRemaining: null,
            maxRoundKills: 0,
            maxMatchKills: 0,
            maxMatchHeadshots: 0,
            instaDeletedCount: 0
        },
        DOOM: {
            bestWinStreak: 0,
            currentWinStreak: 0,
            shortestWinRoundElapsed: null,
            shortestWinRoundRemaining: null,
            maxRoundKills: 0,
            maxMatchKills: 0,
            maxMatchHeadshots: 0,
            instaDeletedCount: 0
        },
        APOCALYPSE: {
            bestWinStreak: 0,
            currentWinStreak: 0,
            shortestWinRoundElapsed: null,
            shortestWinRoundRemaining: null,
            maxRoundKills: 0,
            maxMatchKills: 0,
            maxMatchHeadshots: 0,
            instaDeletedCount: 0
        }
    },
    apocalypseAbilityKills: {
        SIXTH_SENSE: 0,
        ADRENALINE: 0,
        PRIME_UTILITY: 0,
        SHADOW_CLONE: 0,
        HUNTER_INSTINCT: 0
    }
};

let achievementRecordsFilter = "ALL";

function hydrateRecordBucket(target, src) {
    if (!target || !src || typeof src !== "object") return;
    target.bestWinStreak = Number.isFinite(src.bestWinStreak) ? Math.max(0, src.bestWinStreak) : 0;
    target.currentWinStreak = Number.isFinite(src.currentWinStreak) ? Math.max(0, src.currentWinStreak) : 0;
    target.shortestWinRoundElapsed = (Number.isFinite(src.shortestWinRoundElapsed) && src.shortestWinRoundElapsed > 0)
        ? src.shortestWinRoundElapsed
        : null;
    target.shortestWinRoundRemaining = Number.isFinite(src.shortestWinRoundRemaining)
        ? Math.max(0, src.shortestWinRoundRemaining)
        : null;
    target.maxRoundKills = Number.isFinite(src.maxRoundKills) ? Math.max(0, src.maxRoundKills) : 0;
    target.maxMatchKills = Number.isFinite(src.maxMatchKills) ? Math.max(0, src.maxMatchKills) : 0;
    target.maxMatchHeadshots = Number.isFinite(src.maxMatchHeadshots) ? Math.max(0, src.maxMatchHeadshots) : 0;
    target.instaDeletedCount = Number.isFinite(src.instaDeletedCount) ? Math.max(0, src.instaDeletedCount) : 0;
}

function getActiveRecordBuckets() {
    const diffKey = getDifficultyConfig().key;
    const diffBucket = playerProfile.recordsByDifficulty[diffKey] || playerProfile.recordsByDifficulty.EXPERT;
    return [playerProfile.records, diffBucket];
}

export const matchTelemetry = {
    damageDealt: 0,
    expGained: 0,
    roundKills: 0,
    matchKills: 0,
    matchHeadshots: 0
};

export function classifyWeaponCategory(weaponName = "", weaponKey = "") {
    const tag = `${weaponKey || ""} ${weaponName || ""}`.toUpperCase();
    if (tag.includes("AK47") || tag.includes("AK-47") || tag.includes("M4A1")) return "rifle";
    if (tag.includes("AWP")) return "awp";
    if (tag.includes("VECTOR") || tag.includes("MP5")) return "smg";
    if (tag.includes("USP") || tag.includes("GLOCK") || tag.includes("DUAL") || tag.includes("BERETTA") || tag.includes("DEAGLE") || tag.includes("DESERT")) {
        return "pistol";
    }
    return "utility";
}

export function loadPlayerProfile() {
    try {
        const raw = localStorage.getItem("cs2d_dust2_profile_v1");
        if (raw) {
            const parsed = JSON.parse(raw);
            playerProfile.name = (typeof parsed.name === "string" && parsed.name.trim()) ? parsed.name.trim() : "Alex";
            playerProfile.totalDamage = Number.isFinite(parsed.totalDamage) ? Math.max(0, parsed.totalDamage) : 0;
            playerProfile.equippedTitle = typeof parsed.equippedTitle === "string" ? parsed.equippedTitle : "";
            playerProfile.equippedStreakTheme = (typeof parsed.equippedStreakTheme === "string" && STREAK_THEMES[parsed.equippedStreakTheme])
                ? parsed.equippedStreakTheme
                : "";
            playerProfile.equippedSkins = {};
            if (parsed.equippedSkins && typeof parsed.equippedSkins === "object") {
                for (const [wepKey, skinId] of Object.entries(parsed.equippedSkins)) {
                    if (skinId && (WEAPON_SKINS[wepKey] || []).some(s => s.id === skinId)) {
                        playerProfile.equippedSkins[wepKey] = skinId;
                    }
                }
            }
            if (parsed.masteryXP) {
                playerProfile.masteryXP.rifle = parsed.masteryXP.rifle || 0;
                playerProfile.masteryXP.awp   = parsed.masteryXP.awp   || 0;
                playerProfile.masteryXP.smg   = parsed.masteryXP.smg   || 0;
                playerProfile.masteryXP.kda   = parsed.masteryXP.kda   || 0;
                playerProfile.masteryXP.hs    = parsed.masteryXP.hs    || 0;
            }
            playerProfile.totalKills = Number.isFinite(parsed.totalKills)
                ? Math.max(0, parsed.totalKills)
                : Math.floor((playerProfile.masteryXP.kda || 0) / 100);

            if (parsed.weaponStats && typeof parsed.weaponStats === "object") {
                for (const cat of ["rifle", "awp", "smg", "pistol", "utility"]) {
                    const entry = parsed.weaponStats[cat];
                    if (entry && typeof entry === "object") {
                        playerProfile.weaponStats[cat].kills = Number.isFinite(entry.kills) ? Math.max(0, entry.kills) : 0;
                        playerProfile.weaponStats[cat].damage = Number.isFinite(entry.damage) ? Math.max(0, entry.damage) : 0;
                    }
                }
            }
            if (parsed.records && typeof parsed.records === "object") {
                hydrateRecordBucket(playerProfile.records, parsed.records);
            }
            if (parsed.recordsByDifficulty && typeof parsed.recordsByDifficulty === "object") {
                for (const diffKey of ["EASY", "HARD", "EXPERT", "DOOM", "APOCALYPSE"]) {
                    if (parsed.recordsByDifficulty[diffKey]) {
                        hydrateRecordBucket(playerProfile.recordsByDifficulty[diffKey], parsed.recordsByDifficulty[diffKey]);
                    }
                }
            } else if (parsed.records && typeof parsed.records === "object") {
                // Migrate legacy pre-difficulty career records into EXPERT
                hydrateRecordBucket(playerProfile.recordsByDifficulty.EXPERT, parsed.records);
            }
            if (parsed.apocalypseAbilityKills && typeof parsed.apocalypseAbilityKills === "object") {
                APOCALYPSE_ABILITY_ORDER.forEach(abKey => {
                    const val = parsed.apocalypseAbilityKills[abKey];
                    playerProfile.apocalypseAbilityKills[abKey] = Number.isFinite(val) ? Math.max(0, Math.floor(val)) : 0;
                });
            }
        }
    } catch (e) {
        console.warn("Unable to load profile from localStorage:", e);
    }
}

export function formatRecordDuration(totalSeconds) {
    if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return "--";
    const whole = Math.round(totalSeconds);
    const mins = Math.floor(whole / 60);
    const secs = whole % 60;
    return `${mins}m${secs.toString().padStart(2, '0')}s`;
}

export function recordRoundEndAchievement(winningTeam, roundElapsedSec, roundRemainingSec = null) {
    if (world.gameMode === "PRACTICE") return;
    matchTelemetry.roundKills = 0;
    if (winningTeam !== world.playerTeam) return;
    if (!Number.isFinite(roundElapsedSec) || roundElapsedSec <= 0) return;

    const clampedElapsed = Number(roundElapsedSec.toFixed(1));
    const rem = Number.isFinite(roundRemainingSec)
        ? Math.max(0, Number(roundRemainingSec.toFixed(1)))
        : Math.max(0, Number((115 - clampedElapsed).toFixed(1)));

    let updated = false;
    getActiveRecordBuckets().forEach(rec => {
        if (rec.shortestWinRoundElapsed === null || clampedElapsed < rec.shortestWinRoundElapsed) {
            rec.shortestWinRoundElapsed = clampedElapsed;
            rec.shortestWinRoundRemaining = rem;
            updated = true;
        }
    });
    if (updated) savePlayerProfile();
}

export function recordMatchEndAchievement(playerWon) {
    if (world.gameMode === "PRACTICE") return;
    getActiveRecordBuckets().forEach(rec => {
        if (playerWon) {
            rec.currentWinStreak += 1;
            if (rec.currentWinStreak > rec.bestWinStreak) {
                rec.bestWinStreak = rec.currentWinStreak;
            }
        } else {
            rec.currentWinStreak = 0;
        }
    });
    savePlayerProfile();
}

export function recordInstaDeleteEvent() {
    if (world.gameMode === "PRACTICE") return;
    getActiveRecordBuckets().forEach(rec => {
        rec.instaDeletedCount += 1;
    });
    savePlayerProfile();
}
export function getEquippedWeaponSkin(weaponKey) {
    return playerProfile.equippedSkins[weaponKey] || null;
}

export function equipWeaponSkin(weaponKey, skinId) {
    if (!WEAPON_SKINS[weaponKey]) return;
    if (!skinId) {
        delete playerProfile.equippedSkins[weaponKey];
    } else if (WEAPON_SKINS[weaponKey].some(s => s.id === skinId)) {
        playerProfile.equippedSkins[weaponKey] = skinId;
    }
    savePlayerProfile();
    if (world.player && world.player.syncPlayerEquippedSkins) {
        world.player.syncPlayerEquippedSkins();
    }
    window.dispatchEvent(new CustomEvent('cs:skinEquipped', { detail: { weaponKey, skinId: skinId || null } }));
}

registerEquippedSkinResolver((weaponKey) => getEquippedWeaponSkin(weaponKey));

export function isStreakThemeUnlocked(themeKey) {
    if (!themeKey || !STREAK_THEMES[themeKey]) return false;
    const rec = playerProfile.recordsByDifficulty?.[themeKey];
    return Boolean(rec && (rec.bestWinStreak || 0) >= 3);
}

export function getActiveStreakThemeForCurrentMode() {
    const selected = playerProfile.equippedStreakTheme;
    if (!selected || !STREAK_THEMES[selected]) return null;
    if (world.gameMode === "PRACTICE") return selected;
    return isStreakThemeUnlocked(selected) ? selected : null;
}

export function setEquippedStreakTheme(themeKey) {
    playerProfile.equippedStreakTheme = (themeKey && STREAK_THEMES[themeKey]) ? themeKey : "";
    savePlayerProfile();
    syncStreakThemeSelectorUI();
}

export function cyclePracticeStreakTheme() {
    const order = ["", ...STREAK_THEME_ORDER];
    const curIdx = order.indexOf(playerProfile.equippedStreakTheme || "");
    const nextKey = order[(curIdx + 1) % order.length];
    setEquippedStreakTheme(nextKey);
    const curTier = getPracticePreviewTier();
    setPracticeEasyPurifyTier(curTier);
    setPracticeHardCaughtTier(curTier);
    return nextKey;
}
export function cyclePracticeExpertTier() {
    const nextTier = cyclePracticePreviewTier();
    setPracticeEasyPurifyTier(nextTier);
    setPracticeHardCaughtTier(nextTier);
    return nextTier;
}

export function syncStreakThemeSelectorUI() {
    const container = document.getElementById("streak-theme-selector");
    const statusEl = document.getElementById("streak-theme-status");
    const selected = playerProfile.equippedStreakTheme || "";

    if (container) {
        const activeClasses = {
            "":       "py-1.5 px-1.5 rounded-lg border-2 border-amber-400 bg-amber-500/20 text-amber-200 font-black text-[11px] cursor-pointer transition-all shadow",
            "EASY":   "py-1.5 px-1.5 rounded-lg border-2 border-sky-400 bg-sky-950/80 text-white font-black text-[11px] cursor-pointer transition-all shadow",
            "HARD":   "py-1.5 px-1.5 rounded-lg border-2 border-slate-200 bg-slate-800/90 text-white font-black text-[11px] cursor-pointer transition-all shadow",
            "EXPERT": "py-1.5 px-1.5 rounded-lg border-2 border-teal-300 bg-indigo-950/85 text-white font-black text-[11px] cursor-pointer transition-all shadow"
        };
        const idleClasses = {
            "":       "py-1.5 px-1.5 rounded-lg border border-gray-700 bg-black/70 text-gray-300 font-black text-[11px] hover:border-amber-400 cursor-pointer transition-all",
            "EASY":   "py-1.5 px-1.5 rounded-lg border border-sky-500/30 bg-black/70 text-gray-300 font-black text-[11px] hover:border-sky-400 cursor-pointer transition-all",
            "HARD":   "py-1.5 px-1.5 rounded-lg border border-slate-400/35 bg-black/70 text-gray-300 font-black text-[11px] hover:border-slate-200 cursor-pointer transition-all",
            "EXPERT": "py-1.5 px-1.5 rounded-lg border border-teal-500/30 bg-black/70 text-gray-300 font-black text-[11px] hover:border-teal-300 cursor-pointer transition-all"
        };

        container.querySelectorAll("[data-streak-theme]").forEach(btn => {
            const key = btn.getAttribute("data-streak-theme") || "";
            btn.className = (key === selected) ? activeClasses[key] : idleClasses[key];

            if (key) {
                const sub = btn.querySelector(`[data-theme-sub="${key}"]`);
                if (sub) {
                    const unlocked = isStreakThemeUnlocked(key);
                    sub.textContent = unlocked ? "UNLOCKED ✓" : "🔒 3-WIN (PRAC)";
                }
            }
        });
    }

    const DIFF_DISPLAY_NAMES = {
        EASY: "入門",
        HARD: "進階",
        EXPERT: "專家",
        DOOM: "覺醒"
    };

    if (statusEl) {
        if (!selected || !STREAK_THEMES[selected]) {
            statusEl.textContent = "STANDARD";
            statusEl.className = "text-[9px] text-gray-400 font-bold";
        } else if (isStreakThemeUnlocked(selected)) {
            statusEl.textContent = `ACTIVE: ${STREAK_THEMES[selected].title} (ALL MODES)`;
            statusEl.className = "text-[9px] text-emerald-300 font-black";
        } else {
            const diffName = DIFF_DISPLAY_NAMES[selected] || selected;
            statusEl.textContent = ` ${diffName}難度3連勝獲得: ${STREAK_THEMES[selected].title} 特效系列`;  
            statusEl.className = "text-[9px] text-amber-300 font-bold";
        }
    }
}

registerStreakThemeResolver(() => getActiveStreakThemeForCurrentMode());

export function savePlayerProfile() {
    try {
        localStorage.setItem("cs2d_dust2_profile_v1", JSON.stringify(playerProfile));
    } catch (e) {
        console.warn("Unable to save profile to localStorage:", e);
    }
}

export function getOverallLevelInfo(totalDmg) {
    let level = 1;
    for (let i = OVERALL_LEVEL_THRESHOLDS.length - 1; i >= 0; i--) {
        if (totalDmg >= OVERALL_LEVEL_THRESHOLDS[i]) {
            level = i + 1;
            break;
        }
    }
    const count = ((level - 1) % 5) + 1;
    let symbol = "⭐";
    if (level >= 6 && level <= 10) symbol = "🪩";
    else if (level >= 11) symbol = "👑";

    const badgeStr = symbol.repeat(count);
    const currentFloor = OVERALL_LEVEL_THRESHOLDS[level - 1];
    const nextCeil = level < 15 ? OVERALL_LEVEL_THRESHOLDS[level] : OVERALL_LEVEL_THRESHOLDS[14];
    const percent = level >= 15 ? 100 : Math.min(100, Math.max(0, ((totalDmg - currentFloor) / (nextCeil - currentFloor)) * 100));

    return { level, badgeStr, currentFloor, nextCeil, percent };
}

export function getMasteryLevelInfo(xp) {
    let level = 0;
    let remainingXp = Math.max(0, Math.floor(xp));
    let reqForNext = 250;

    while (level < 15 && remainingXp >= reqForNext) {
        remainingXp -= reqForNext;
        level++;
        reqForNext = 250 + level * 150;
    }

    if (level >= 15) {
        return { level: 15, currentXp: reqForNext, reqForNext, percent: 100 };
    }
    return {
        level,
        currentXp: remainingXp,
        reqForNext,
        percent: Math.min(100, Math.max(0, (remainingXp / reqForNext) * 100))
    };
}

export function getFormattedPlayerTag() {
    const { badgeStr } = getOverallLevelInfo(playerProfile.totalDamage);
    const titleSuffix = playerProfile.equippedTitle ? ` [${playerProfile.equippedTitle}]` : "";
    return `${playerProfile.name} ${badgeStr}${titleSuffix}`;
}

registerProfileTagResolver(getFormattedPlayerTag);

registerProfileDamageRecorder((dmgRounded, isHeadshot, weaponName) => {
    if (world.gameMode === "PRACTICE") return;

    const xpMult = getDifficultyConfig().xpMult;
    const scaledRankDmg = Math.max(1, Math.round(dmgRounded * xpMult));

    matchTelemetry.damageDealt += dmgRounded;
    playerProfile.totalDamage += scaledRankDmg;

    const category = classifyWeaponCategory(weaponName);
    if (playerProfile.weaponStats[category]) {
        playerProfile.weaponStats[category].damage += dmgRounded;
    }

    if (category === "rifle") {
        const xp = Math.max(1, Math.round(dmgRounded * 0.5 * xpMult));
        playerProfile.masteryXP.rifle += xp;
        matchTelemetry.expGained += xp;
    } else if (category === "awp") {
        const xp = Math.max(1, Math.round(dmgRounded * 0.5 * xpMult));
        playerProfile.masteryXP.awp += xp;
        matchTelemetry.expGained += xp;
    } else if (category === "smg") {
        const xp = Math.max(1, Math.round(dmgRounded * 0.5 * xpMult));
        playerProfile.masteryXP.smg += xp;
        matchTelemetry.expGained += xp;
    }

    if (isHeadshot) {
        const hsXp = Math.max(1, Math.round(50 * xpMult));
        playerProfile.masteryXP.hs += hsXp;
        matchTelemetry.expGained += hsXp;
    }
});

function renderDoomEvolutionStatsUI() {
    const actEl = document.getElementById("doom-stat-activated");
    const genEl = document.getElementById("doom-stat-generated");
    const refEl = document.getElementById("doom-stat-reflections");
    const evolveBtn = document.getElementById("btn-doom-evolve");
    if (!actEl && !genEl && !refEl && !evolveBtn) return;

    const evo = getEvolutionUIStatus();
    if (actEl) {
        actEl.innerText = evo.isMaxed
            ? `已啟動變異: MAX (${evo.maxMutations}/${evo.maxMutations}) • ${evo.isGoldAscended ? '覺醒完成' : '可觸發進化'}`
            : `已啟動變異: ${evo.activeMutations} / ${evo.maxMutations} • 注意`;
    }
    if (genEl) genEl.innerText = `已產生變異: ${evo.totalMutations.toLocaleString()}`;
    if (refEl) refEl.innerText = `修正次數: ${evo.reflectionsMade.toLocaleString()}`;

    if (evolveBtn) {
        if (evo.isGoldAscended) {
            evolveBtn.disabled = true;
            evolveBtn.innerText = "✨ 已蛻變";
            evolveBtn.title = "黃金覺醒敵人已解鎖 — 自動進化運作中";
            evolveBtn.className = "shrink-0 px-2.5 py-1 rounded-md border text-[9px] font-black tracking-wider uppercase cursor-default doom-evolved-gold";
        } else if (evo.canEvolveNow) {
            evolveBtn.disabled = false;
            evolveBtn.innerText = `進化 ${evo.evolutionCleans}/${evo.maxCleans}`;
            evolveBtn.title = "整合冗餘變異並進化覺醒 AI";
            evolveBtn.className = "shrink-0 px-2.5 py-1 rounded-md border border-zinc-300/85 bg-zinc-700/95 hover:bg-zinc-600 text-zinc-100 text-[9px] font-black tracking-wider uppercase transition-all cursor-pointer shadow-[0_0_8px_rgba(228,228,231,0.32)]";
        } else {
            evolveBtn.disabled = true;
            evolveBtn.innerText = `進化 ${evo.evolutionCleans}/${evo.maxCleans}`;
            evolveBtn.title = `達到 ${evo.maxMutations}/${evo.maxMutations} 變異後解鎖進化`;
            evolveBtn.className = "shrink-0 px-2.5 py-1 rounded-md border border-zinc-600/60 bg-zinc-800/80 text-zinc-400 text-[9px] font-black tracking-wider uppercase transition-all cursor-not-allowed";
        }
    }
}
export function syncStartScreenProfileUI() {
    const nameInput = document.getElementById("player-name-input");
    const titleSelect = document.getElementById("start-title-select");
    const previewEl = document.getElementById("start-profile-preview");
    if (!nameInput || !titleSelect || !previewEl) return;

    nameInput.value = playerProfile.name;

    const validTitles = [""];
    titleSelect.innerHTML = `<option value="">None</option>`;
    for (const key in MASTERY_CONFIG) {
        const info = getMasteryLevelInfo(playerProfile.masteryXP[key]);
        const cfg = MASTERY_CONFIG[key];
        if (info.level >= 1) {
            validTitles.push(cfg.title);
            const opt = document.createElement("option");
            opt.value = cfg.title;
            opt.textContent = `${cfg.title} (Lv.${info.level})`;
            titleSelect.appendChild(opt);
        }
    }

    if (!validTitles.includes(playerProfile.equippedTitle)) {
        playerProfile.equippedTitle = "";
    }
    titleSelect.value = playerProfile.equippedTitle;
    previewEl.innerText = getFormattedPlayerTag();
    syncStreakThemeSelectorUI();
    renderDoomEvolutionStatsUI();
    renderApocalypseLobbyUI();
}

export function renderApocalypseLobbyUI() {
    const status = getApocalypseStatus();
    const apocBtn = document.getElementById("btn-diff-apocalypse");
    const lockSub = document.getElementById("apocalypse-lock-sub");
    const levelBadge = document.getElementById("apocalypse-level-badge");
    const selector = document.getElementById("apocalypse-ability-selector");

    const streakSub = status.level >= status.maxLevel
        ? `LV.${status.level} MAX • 全5異能`
        : `LV.${status.level}/${status.maxLevel} • 連勝 ${status.apocalypseWinStreak}/${status.winsPerLevel}`;

    if (apocBtn) {
        const active = world.difficulty === "APOCALYPSE";
        apocBtn.disabled = !status.isUnlocked;
        if (!status.isUnlocked) {
            apocBtn.innerHTML = `🔒 天啟 <span id="apocalypse-lock-sub" class="block text-[9px] font-bold text-rose-300/80">蛻變難度 連勝 ${status.goldApexWinStreak}/${status.requiredWins} 解鎖</span>`;
            apocBtn.className = "col-span-2 py-2 px-2 rounded-lg border border-zinc-700 bg-black/50 text-zinc-500 font-black text-xs transition-all cursor-not-allowed";
        } else {
            apocBtn.innerHTML = `☄️ 天啟 <span id="apocalypse-lock-sub" class="block text-[9px] font-bold text-amber-300">${streakSub}</span>`;
            apocBtn.className = active
                ? "col-span-2 py-2 px-2 rounded-lg border-2 border-rose-400 bg-gradient-to-r from-rose-950/90 to-amber-950/80 text-white font-black text-xs shadow-[0_0_14px_rgba(244,63,94,0.6)] transition-all cursor-pointer"
                : "col-span-2 py-2 px-2 rounded-lg border border-rose-500/50 bg-black/75 text-rose-200 font-black text-xs hover:border-amber-400 transition-all cursor-pointer";
        }
    } else if (lockSub) {
        lockSub.innerText = status.isUnlocked
            ? streakSub
            : `Gold Apex 連勝 ${status.goldApexWinStreak}/${status.requiredWins} 解鎖`;
    }

    if (levelBadge) {
        levelBadge.innerText = `LV.${status.level}/${status.maxLevel} • 已選 ${status.selectedPlayerAbilities.length}/${status.level}`;
    }

    if (selector) {
        selector.innerHTML = "";
        const equipped = status.selectedPlayerAbilities || [];
        APOCALYPSE_ABILITY_ORDER.forEach(key => {
            const meta = APOCALYPSE_ABILITY_META[key];
            if (!meta) return;
            const slotIdx = equipped.indexOf(key);
            const isSelected = slotIdx !== -1;
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = isSelected
                ? "w-full p-2 rounded-lg border-2 border-amber-400 bg-amber-500/20 text-left transition-all cursor-pointer shadow"
                : "w-full p-2 rounded-lg border border-rose-500/35 bg-black/65 hover:border-amber-300 text-left transition-all cursor-pointer";
            const rightTag = isSelected
                ? (status.level > 1 ? `SLOT #${slotIdx + 1} ✓` : "EQUIPPED ✓")
                : meta.defaultTitle;
            btn.innerHTML = `
                <div class="flex items-center justify-between">
                    <span class="text-[11px] font-black text-amber-300">${meta.name}</span>
                    <span class="text-[9px] font-mono font-bold ${isSelected ? 'text-emerald-300' : 'text-gray-400'}">${rightTag}</span>
                </div>
                <div class="text-[9px] text-rose-100/80 mt-0.5 leading-tight">${meta.desc}</div>
            `;
            btn.addEventListener("click", () => {
                toggleLobbyPlayerAbility(key);
                renderApocalypseLobbyUI();
            });
            selector.appendChild(btn);
        });
    }

    const apocSummaryEl = document.getElementById("apoc-stat-summary");
    const apocAdaptationEl = document.getElementById("apoc-stat-adaptation");
    const apocCounterEl = document.getElementById("apoc-stat-counter");
    const apocNoteEl = document.getElementById("apoc-stat-note");
    if (apocSummaryEl || apocAdaptationEl || apocCounterEl || apocNoteEl) {
        const brainStat = getApocalypseBrainUIStatus();
        if (apocSummaryEl) {
            apocSummaryEl.innerText = `異能變異: ${brainStat.activeMutations}/${brainStat.maxMutations} • ${brainStat.totalCasts} 次施放`;
        }
        if (apocAdaptationEl) {
            apocAdaptationEl.innerText = `異能適應: ${brainStat.learnedCells}/${brainStat.maxCells} 情境 (${brainStat.adaptations} 次適應 • ${brainStat.forcedMovements} 次逼位)`;
        }
        if (apocCounterEl) {
            apocCounterEl.innerText = `異能反制: ${brainStat.activeCounterMutations}/${brainStat.maxCounterMutations} • ${brainStat.counterTotalEvents} 次應對`;
        }
        if (apocNoteEl) {
            apocNoteEl.innerText = brainStat.lastNote;
        }
    }
}

export function renderPostMatchTitleSelector() {
    const optionsContainer = document.getElementById('post-title-options');
    const previewEl = document.getElementById('post-title-preview');
    if (!optionsContainer || !previewEl) return;

    previewEl.innerText = getFormattedPlayerTag();
    optionsContainer.innerHTML = "";

    const candidates = [{ title: "", label: "None", unlocked: true }];
    for (const key in MASTERY_CONFIG) {
        const cfg = MASTERY_CONFIG[key];
        const mInfo = getMasteryLevelInfo(playerProfile.masteryXP[key]);
        candidates.push({
            title: cfg.title,
            label: `${cfg.title} (Lv.${mInfo.level})`,
            unlocked: mInfo.level >= 1
        });
    }

    candidates.forEach(item => {
        const isSelected = playerProfile.equippedTitle === item.title;
        const btn = document.createElement('button');
        btn.disabled = !item.unlocked;
        btn.className = `px-3 py-1.5 rounded-lg text-xs font-bold border transition-all ${
            !item.unlocked
                ? "bg-black/40 border-gray-800 text-gray-600 cursor-not-allowed"
                : isSelected
                    ? "bg-amber-500 text-black border-amber-300 shadow-md cursor-pointer"
                    : "bg-black/80 text-amber-300 border-amber-500/40 hover:border-amber-400 cursor-pointer"
        }`;
        btn.innerText = item.unlocked ? item.label : `🔒 ${item.label}`;

        if (item.unlocked) {
            btn.addEventListener('click', () => {
                playerProfile.equippedTitle = item.title;
                savePlayerProfile();
                if (world.player) world.player.name = getFormattedPlayerTag();
                syncStartScreenProfileUI();
                renderPostMatchTitleSelector();
            });
        }
        optionsContainer.appendChild(btn);
    });
}

export function renderMatchVictoryUI() {
    const ctWon = matchState.ctScore >= matchState.tScore;
    const playerWon = (ctWon && world.playerTeam === "CT") || (!ctWon && world.playerTeam === "T");

    try { recordMatchEndAchievement(playerWon); } catch (e) { console.error("recordMatchEndAchievement failed:", e); }
    try { savePlayerProfile(); } catch (e) { console.error("savePlayerProfile failed:", e); }
    try { syncStartScreenProfileUI(); } catch (e) { console.error("syncStartScreenProfileUI failed:", e); }

    restoreMenuCursor();
    document.getElementById('hud-overlay')?.classList.add('hidden');
    document.getElementById('practice-toolbar')?.classList.add('hidden');
    document.getElementById('spectator-bar')?.classList.add('hidden');
    document.getElementById('action-progress-container')?.classList.add('hidden');
    document.getElementById('streak-kill-banner')?.classList.add('hidden');
    document.getElementById('buy-menu')?.classList.add('hidden');
    document.getElementById('scoreboard')?.classList.add('hidden');

    const gameoverScreen = document.getElementById('gameover-screen');
    if (gameoverScreen) {
        gameoverScreen.classList.remove('hidden');
        gameoverScreen.style.display = '';
    }

    const setText = (id, text) => {
        const el = document.getElementById(id);
        if (el) el.innerText = text;
    };

    const winnerTag = document.getElementById('winner-tag');
    const winnerTitle = document.getElementById('winner-title');
    if (winnerTag) winnerTag.innerText = ctWon ? "COUNTER-TERRORISTS WIN THE MATCH!" : "TERRORISTS WIN THE MATCH!";
    if (winnerTitle) {
        winnerTitle.innerText = playerWon ? "VICTORY!" : "DEFEAT!";
        winnerTitle.className = playerWon
            ? "text-3xl md:text-4xl font-black text-green-400 tracking-wider mb-4"
            : "text-3xl md:text-4xl font-black text-red-500 tracking-wider mb-4";
    }

    setText('stat-score', `${matchState.ctScore} - ${matchState.tScore}`);
    setText('stat-kd', `${world.player ? world.player.kills : 0} / ${world.player ? world.player.deaths : 0}`);
    setText('stat-damage', matchTelemetry.damageDealt.toLocaleString());
    setText('stat-exp', `+${matchTelemetry.expGained.toLocaleString()} XP`);

    const lvlInfo = getOverallLevelInfo(playerProfile.totalDamage);
    setText('post-overall-level', `Level ${lvlInfo.level} ${lvlInfo.badgeStr}`);
    setText('post-overall-dmg-text', lvlInfo.level >= 15
        ? `${playerProfile.totalDamage.toLocaleString()} DMG (MAX)`
        : `${playerProfile.totalDamage.toLocaleString()} / ${lvlInfo.nextCeil.toLocaleString()} DMG`);
    const overallBar = document.getElementById('post-overall-bar');
    if (overallBar) overallBar.style.width = `${lvlInfo.percent}%`;

    const masteryContainer = document.getElementById('post-mastery-list');
    if (masteryContainer) {
        masteryContainer.innerHTML = "";
        for (const key in MASTERY_CONFIG) {
            const cfg = MASTERY_CONFIG[key];
            const mInfo = getMasteryLevelInfo(playerProfile.masteryXP[key]);
            const isUnlocked = mInfo.level >= 1;

            const card = document.createElement('div');
            card.className = "bg-black/70 p-2.5 rounded-lg border border-amber-500/20";
            card.innerHTML = `
                <div class="flex justify-between items-center text-xs mb-1">
                    <span class="font-bold ${isUnlocked ? 'text-amber-300' : 'text-gray-400'}">${cfg.title}</span>
                    <span class="font-black text-cyan-300">Lv.${mInfo.level} / 15</span>
                </div>
                <div class="w-full bg-black h-2 rounded-full overflow-hidden border border-gray-700 mb-1">
                    <div class="bg-cyan-400 h-full transition-all duration-500" style="width: ${mInfo.percent}%"></div>
                </div>
                <div class="flex justify-between text-[9px] text-gray-400">
                    <span>${cfg.desc}</span>
                    <span>${mInfo.level >= 15 ? 'MAX' : `${mInfo.currentXp}/${mInfo.reqForNext} XP`}</span>
                </div>
            `;
            masteryContainer.appendChild(card);
        }
    }

    renderPostMatchTitleSelector();
}

/* ==========================================================================
   BUY MENU, PAUSE MENU & ANNOUNCER BANNER
   ========================================================================== */
export function populateBuyMenu() {
    const player = world.player;
    if (!player) return;

    const isPractice = world.gameMode === "PRACTICE";
    const moneyEl = document.getElementById('buy-menu-money');
    if (moneyEl) moneyEl.innerText = isPractice ? "$∞" : `$${player.money}`;
    const container = document.getElementById('buy-options-list');
    if (!container) return;
    container.innerHTML = '';

    const buyItems = [
        { key: "DUALIES", name: "Dual .40 Berettas", price: 400, type: "weapon" },
        { key: "DEAGLE", name: "Desert Eagle", price: 650, type: "weapon" },
        { key: "MP5", name: "MP5 Navy", price: 1500, type: "weapon" },
        { key: "VECTOR", name: "KRISS Vector", price: 2100, type: "weapon" },
        { key: player.team === "T" ? "AK47" : "M4A1", name: player.team === "T" ? "AK-47" : "M4A1", price: player.team === "T" ? 2700 : 3100, type: "weapon" },
        { key: "AWP", name: "AWP Sniper", price: 4750, type: "weapon" },
        { key: "HEGRENADE", name: "HE Grenade", price: 300, type: "grenade" },
        { key: "SMOKE", name: "Smoke Grenade", price: 300, type: "grenade" },
        { key: "FLASH", name: "Flashbang", price: 200, type: "grenade" },
        { key: "MOLOTOV", name: "Molotov", price: 400, type: "grenade" },
        { key: "KEVLAR", name: "Kevlar Vest", price: 650, type: "armor_vest" },
        { key: "ARMOR", name: "Kevlar + Helmet", price: 1000, type: "armor" },
        ...(player.team === "CT" ? [{ key: "KIT", name: "Defuse Kit", price: 400, type: "kit" }] : [])
    ];

    buyItems.forEach(item => {
        let alreadyOwned = false;
        if (item.type === "weapon") {
            if (player.primaryKey === item.key || player.secondaryKey === item.key) alreadyOwned = true;
        } else if (item.type === "grenade") {
            if (item.key === "HEGRENADE" && player.hasHE) alreadyOwned = true;
            if (item.key === "SMOKE" && player.hasSmoke) alreadyOwned = true;
            if (item.key === "FLASH" && (player.flashCount || 0) >= 2) alreadyOwned = true;
            if (item.key === "MOLOTOV" && player.hasMolotov) alreadyOwned = true;
        } else if (item.type === "armor_vest" && player.armor >= 100) {
            alreadyOwned = true;
        } else if (item.type === "armor" && player.armor >= 100 && player.hasHelmet) {
            alreadyOwned = true;
        } else if (item.type === "kit" && player.hasDefuseKit) {
            alreadyOwned = true;
        }

        const flashPartialTag = (item.key === "FLASH" && (player.flashCount || 0) === 1)
            ? '<span class="text-[10px] text-cyan-300">(1/2)</span>'
            : '';
        const statusTag = alreadyOwned
            ? '<span class="text-[10px] text-amber-500/80">(OWNED)</span>'
            : flashPartialTag;

        const canAfford = (isPractice || player.money >= item.price) && !alreadyOwned;
        const btn = document.createElement('button');
        btn.className = `p-3 rounded-xl border flex justify-between items-center transition-all cursor-pointer ${canAfford ? 'cs-box-bg border-amber-500/40 hover:border-amber-400 hover:bg-amber-500/10' : 'bg-black/40 border-gray-800 text-gray-600 opacity-50 cursor-not-allowed'}`;
        btn.innerHTML = `
            <div class="text-left">
                <div class="font-bold text-amber-300">${item.name} ${statusTag}</div>
                <div class="text-[10px] text-gray-400">${item.type.toUpperCase()}</div>
            </div>
            <div class="font-black text-green-400">${alreadyOwned ? 'MAX' : '$' + item.price}</div>
        `;

        if (canAfford) {
            btn.addEventListener('click', () => {
                if (world.gameMode === "PRACTICE" || matchState.roundPhase === "BUY_TIME") {
                    buyItem(item);
                }
            });
        }
        container.appendChild(btn);
    });
}

function restoreMenuCursor() {
    if (typeof document === 'undefined') return;
    document.body.style.cursor = '';
    const canvas = document.getElementById('gameCanvas') || document.getElementById('game-canvas');
    if (canvas) canvas.style.cursor = 'crosshair';
}

export function toggleBuyMenu() {
    const buyMenu = document.getElementById('buy-menu');
    if (!buyMenu) return;
    if (buyMenu.classList.contains('hidden')) {
        if (world.gameMode !== "PRACTICE" && matchState.roundPhase !== "BUY_TIME") return;
        populateBuyMenu();
        buyMenu.classList.remove('hidden');
        restoreMenuCursor();
    } else {
        buyMenu.classList.add('hidden');
    }
}

export function togglePauseMenu(forceOpen = null) {
    const pauseMenu = document.getElementById('pause-menu');
    if (!pauseMenu) return;

    const isCurrentlyHidden = pauseMenu.classList.contains('hidden');
    const shouldOpen = forceOpen !== null ? forceOpen : isCurrentlyHidden;

    if (shouldOpen) {
        if (world.gameState === "PLAYING") {
            world.gameState = "PAUSED";
        }
        pauseMenu.classList.remove('hidden');
        restoreMenuCursor();
    } else {
        pauseMenu.classList.add('hidden');
        if (world.gameState === "PAUSED") {
            world.gameState = "PLAYING";
            window.dispatchEvent(new CustomEvent('cs:resumeLoop'));
        }
    }
}

export function returnToMainMenu() {
    world.gameState = "START";
    restoreMenuCursor();

    try {
        if ('speechSynthesis' in window) {
            window.speechSynthesis.cancel();
        }
    } catch (e) {}

    document.getElementById('hud-overlay')?.classList.add('hidden');
    document.getElementById('practice-toolbar')?.classList.add('hidden');
    document.getElementById('pause-menu')?.classList.add('hidden');
    document.getElementById('buy-menu')?.classList.add('hidden');
    document.getElementById('scoreboard')?.classList.add('hidden');
    document.getElementById('gameover-screen')?.classList.add('hidden');
    document.getElementById('spectator-bar')?.classList.add('hidden');
    document.getElementById('action-progress-container')?.classList.add('hidden');
    document.getElementById('streak-kill-banner')?.classList.add('hidden');
    world.activeKillBanner = null;
    world.activeStreakBanner = null;
    world.botKillBanners = [];
    world.killFinishers = [];
    world.heKillEffects = [];
    world.hitmarkers = [];
    world.directionalIndicators = [];
    if (bannerHideTimeout) {
        clearTimeout(bannerHideTimeout);
        bannerHideTimeout = null;
    }
    const announcerEl = document.getElementById('announcer-banner');
    if (announcerEl) {
        announcerEl.classList.remove('opacity-100', 'scale-100');
        announcerEl.classList.add('opacity-0', 'scale-90');
    }

    const damageOverlay = document.getElementById('damage-vignette');
    if (damageOverlay) damageOverlay.style.opacity = '0';

    if (world.player) {
        world.player.isScoped = false;
        world.player.isDead = true;
    }
    c4State.plantProgress = 0;
    c4State.defuseProgress = 0;
    c4State.isBeingDefused = false;

    document.getElementById('start-screen')?.classList.remove('hidden');
    syncStartScreenProfileUI();
    audio.startLobbyMusic(600);
}

let bannerHideTimeout = null;

export function showAnnouncerBanner(title, subtext, targetTeam = "ALL", winningTeam = null) {
    if (targetTeam !== "ALL" && targetTeam !== world.playerTeam) return;

    const banner = document.getElementById('announcer-banner');
    const bannerText = document.getElementById('banner-text');
    const bannerSubtext = document.getElementById('banner-subtext');
    if (!banner || !bannerText || !bannerSubtext) return;

    bannerText.innerText = title;
    bannerSubtext.innerText = subtext;

    if (winningTeam === 'CT') {
        bannerText.className = "text-2xl md:text-3xl font-extrabold tracking-widest cs-hud-blue drop-shadow-lg";
    } else if (winningTeam === 'T') {
        bannerText.className = "text-2xl md:text-3xl font-extrabold tracking-widest cs-hud-red drop-shadow-lg";
    } else {
        bannerText.className = "text-2xl md:text-3xl font-extrabold tracking-widest cs-hud-green drop-shadow-lg";
    }

    banner.classList.remove('opacity-0', 'scale-90');
    banner.classList.add('opacity-100', 'scale-100');

    if (bannerHideTimeout) clearTimeout(bannerHideTimeout);
    bannerHideTimeout = setTimeout(() => {
        banner.classList.remove('opacity-100', 'scale-100');
        banner.classList.add('opacity-0', 'scale-90');
    }, 3500);
}

registerBannerHandler(showAnnouncerBanner);

/* ==========================================================================
   SCOREBOARD & ACTIVE HUD SYNC
   ========================================================================== */
export function updateScoreboard() {
    const sbModal = document.getElementById('scoreboard');
    if (!sbModal || sbModal.classList.contains('hidden')) return;

    const tbody = document.getElementById('scoreboard-body');
    if (!tbody) return;
    tbody.innerHTML = '';

    const player = world.player;
    const allPlayers = world.allCharacters.slice().sort((a, b) => b.kills - a.kills);

    allPlayers.forEach(p => {
        const tr = document.createElement('tr');
        const teamColor = p.team === 'CT' ? 'text-blue-400' : 'text-red-400';
        const isFriendly = (p.team === world.playerTeam || (player && player.isDead));

        const roleTag = isFriendly
            ? (p.isBot
                ? `<span class="px-1.5 py-0.5 text-[9px] rounded bg-gray-800 text-amber-300 font-bold">${p.archetype}</span>`
                : `<span class="px-1.5 py-0.5 text-[9px] rounded bg-amber-500/20 text-amber-400 font-bold">PLAYER</span>`)
            : `<span class="px-1.5 py-0.5 text-[9px] rounded bg-gray-900 text-gray-500 font-bold">ENEMY</span>`;

        const weaponDisplay = isFriendly ? p.getWeapon().name : '<span class="text-gray-600 font-mono">---</span>';
        const moneyDisplay = isFriendly ? `$${p.money}` : '<span class="text-gray-600 font-mono">---</span>';

        const safeName = String(p.name || "").replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
        tr.innerHTML = `
            <td class="py-2 font-bold ${teamColor}">${safeName} ${p === player ? '(YOU)' : ''}</td>
            <td class="py-2">${roleTag}</td>
            <td class="py-2">${p.isDead ? '<span class="text-red-500 font-bold">DEAD</span>' : '<span class="text-green-400 font-bold">ALIVE</span>'}</td>
            <td class="py-2 text-gray-300">${weaponDisplay}</td>
            <td class="py-2 text-center font-bold text-amber-300">${p.kills}</td>
            <td class="py-2 text-center text-gray-400">${p.deaths}</td>
            <td class="py-2 text-right text-green-400 font-mono">${moneyDisplay}</td>
        `;
        tbody.appendChild(tr);
    });
}

export function updateHUD() {
    const player = world.player;
    if (!player) return;

    const ctAlive = world.livingCT.length;
    const tAlive = world.livingT.length;

    document.getElementById('hud-ct-score').innerText = matchState.ctScore;
    document.getElementById('hud-t-score').innerText = matchState.tScore;

    const ctAliveEl = document.getElementById('hud-ct-alive');
    const tAliveEl = document.getElementById('hud-t-alive');
    if (ctAliveEl) ctAliveEl.innerText = `${ctAlive} ALIVE`;
    if (tAliveEl) tAliveEl.innerText = `${tAlive} ALIVE`;

    const isPractice = world.gameMode === "PRACTICE";
    const diffLabel = getDifficultyConfig().label;
    document.getElementById('hud-round-phase').innerText = isPractice
        ? `PRACTICE TDM • ${diffLabel}`
        : `ROUND ${matchState.roundNumber} / ${matchState.maxRounds} • ${diffLabel}`;


    const practiceToolbar = document.getElementById('practice-toolbar');
    if (practiceToolbar) {
        practiceToolbar.classList.toggle('hidden', !isPractice);
        if (isPractice) {
            const setBtn = (id, text, active, activeClass, idleClass) => {
                const btn = document.getElementById(id);
                if (!btn) return;
                btn.innerText = text;
                btn.className = active ? activeClass : idleClass;
            };

            const goldOn = "px-2.5 py-1 rounded-lg bg-amber-400 text-black border border-yellow-200 text-[10px] font-black shadow-[0_0_10px_rgba(250,204,21,0.75)] transition-all cursor-pointer";
            const goldOff = "px-2.5 py-1 rounded-lg bg-black/70 border border-amber-500/40 text-[10px] font-black text-gray-300 hover:border-amber-300 transition-all cursor-pointer";
            const cyanOn = "px-2.5 py-1 rounded-lg bg-cyan-400 text-black border border-cyan-200 text-[10px] font-black shadow-[0_0_10px_rgba(34,211,238,0.75)] transition-all cursor-pointer";
            const cyanOff = "px-2.5 py-1 rounded-lg bg-black/70 border border-cyan-500/40 text-[10px] font-black text-gray-300 hover:border-cyan-300 transition-all cursor-pointer";
            const greenOn = "px-2.5 py-1 rounded-lg bg-emerald-400 text-black border border-emerald-200 text-[10px] font-black shadow-[0_0_10px_rgba(52,211,153,0.75)] transition-all cursor-pointer";
            const greenOff = "px-2.5 py-1 rounded-lg bg-black/70 border border-emerald-500/40 text-[10px] font-black text-gray-300 hover:border-emerald-300 transition-all cursor-pointer";

            setBtn('btn-practice-player-immune', `✨ SELF IMMUNE: ${practiceState.playerImmune ? 'ON' : 'OFF'}`, practiceState.playerImmune, goldOn, goldOff);
            setBtn('btn-practice-bots-immune', `✨ BOTS IMMUNE: ${practiceState.botsImmune ? 'ON' : 'OFF'}`, practiceState.botsImmune, goldOn, goldOff);
            setBtn('btn-practice-bots-freeze', `❄️ FREEZE BOTS: ${practiceState.botsFrozen ? 'ON' : 'OFF'}`, practiceState.botsFrozen, cyanOn, cyanOff);
            setBtn('btn-practice-dps-toggle', `📊 DPS / DMG: ${practiceState.showDamageMeter ? 'ON' : 'OFF'}`, practiceState.showDamageMeter, greenOn, greenOff);

            const switchBtn = document.getElementById('btn-practice-switch-team');
            if (switchBtn) {
                switchBtn.innerText = `🔄 SWITCH TO ${world.playerTeam === "CT" ? "T" : "CT"}`;
            }

            const fxBtn = document.getElementById('btn-practice-streak-theme');
            if (fxBtn) {
                const activeKey = getActiveStreakThemeForCurrentMode();
                const theme = activeKey ? STREAK_THEMES[activeKey] : null;
                fxBtn.innerText = theme ? `✨ FX: ${theme.title}` : '✨ FX: OFF';
                fxBtn.className = !theme
                    ? "px-2.5 py-1 rounded-lg bg-black/70 border border-cyan-500/40 text-[10px] font-black text-gray-300 hover:border-cyan-300 transition-all cursor-pointer"
                    : activeKey === "EASY"
                        ? "px-2.5 py-1 rounded-lg bg-sky-400 text-black border border-sky-200 text-[10px] font-black shadow-[0_0_10px_rgba(56,189,248,0.75)] transition-all cursor-pointer"
                        : activeKey === "HARD"
                            ? "px-2.5 py-1 rounded-lg bg-slate-200 text-slate-950 border border-white text-[10px] font-black shadow-[0_0_10px_rgba(226,232,240,0.75)] transition-all cursor-pointer"
                            : "px-2.5 py-1 rounded-lg bg-teal-300 text-slate-950 border border-indigo-300 text-[10px] font-black shadow-[0_0_10px_rgba(94,234,212,0.75)] transition-all cursor-pointer";
            }

            const tierBtn = document.getElementById('btn-practice-expert-tier');
            if (tierBtn) {
                const pTier = getPracticePreviewTier();
                setPracticeEasyPurifyTier(pTier);
                setPracticeHardCaughtTier(pTier);
                const activeKey = getActiveStreakThemeForCurrentMode();
                const tierLabel = activeKey === "EASY"
                    ? "✨ PURIFY"
                    : (activeKey === "HARD" ? "⛓ CAUGHT" : "👻 SOUL");
                tierBtn.innerText = `${tierLabel}: LV.${pTier}${pTier === 5 ? ' MAX' : ''}`;
            }
        }
    }

    const buyNotice = document.getElementById('buy-notice');
    if (isPractice) {
        const mins = Math.floor(practiceState.timer / 60);
        const secs = Math.floor(practiceState.timer % 60);
        document.getElementById('hud-timer').innerText = `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
        if (buyNotice) {
            buyNotice.innerText = "[B] BUY ANYWHERE";
            buyNotice.classList.remove('hidden');
        }
    } else if (matchState.roundPhase === "BUY_TIME") {
        document.getElementById('hud-timer').innerText = `FREEZE: ${Math.ceil(matchState.freezeTimer)}s`;
        if (buyNotice) {
            buyNotice.innerText = "[B] BUY MENU";
            buyNotice.classList.remove('hidden');
        }
    } else {
        const mins = Math.floor(matchState.roundTimer / 60);
        const secs = Math.floor(matchState.roundTimer % 60);
        document.getElementById('hud-timer').innerText = `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
        buyNotice?.classList.add('hidden');
        document.getElementById('buy-menu')?.classList.add('hidden');
    }

    const activeSpectateTarget = getActiveFocus() || player;

    document.getElementById('hud-health').innerText = Math.ceil(activeSpectateTarget.health);
    document.getElementById('hud-armor').innerText = Math.ceil(activeSpectateTarget.armor);
    document.getElementById('hud-money').innerText = isPractice ? "$∞" : `$${activeSpectateTarget.money}`;

    const apocHud = document.getElementById('hud-apocalypse-ability');
    if (apocHud) {
        const showApocHud = isApocalypseMode();
        apocHud.classList.toggle('hidden', !showApocHud);
        if (showApocHud) {
            const target = activeSpectateTarget;
            const isLocalPlayer = target === player;
            const now = world.gameTime;

            let equipped = [];
            if (isLocalPlayer) {
                equipped = getPlayerEquippedAbilities();
            } else if (Array.isArray(target.apocalypseAbilities) && target.apocalypseAbilities.length > 0) {
                equipped = target.apocalypseAbilities;
            } else {
                const singleKey = target.apocalypseAbility || getBotApocalypseAbilityKey(target);
                if (singleKey) equipped = [singleKey];
            }

            const usedMap = target.apocalypseUsedAbilities || (
                !isLocalPlayer && target.apocalypseUsedThisRound
                    ? Object.fromEntries(equipped.map(k => [k, true]))
                    : {}
            );

            let activeKey = null;
            if (isLocalPlayer) {
                activeKey = getActivePlayerAbilityKey();
            } else {
                if (target.primeUtilityCharged && equipped.includes("PRIME_UTILITY")) activeKey = "PRIME_UTILITY";
                else if ((target.hunterInstinctUntil || 0) > now && equipped.includes("HUNTER_INSTINCT")) activeKey = "HUNTER_INSTINCT";
                else if ((target.adrenalineUntil || 0) > now && equipped.includes("ADRENALINE")) activeKey = "ADRENALINE";
                else if ((target.sixthSenseCastUntil || 0) > now && equipped.includes("SIXTH_SENSE")) activeKey = "SIXTH_SENSE";
                else activeKey = equipped.find(k => !usedMap[k]) || equipped[0] || null;
            }

            const pMeta = activeKey ? APOCALYPSE_ABILITY_META[activeKey] : null;
            const readyCount = equipped.filter(k => !usedMap[k]).length;

            const hasAnyUtil = Boolean(
                target.hasHE || target.hasSmoke || target.hasFlash || (target.flashCount || 0) > 0 || target.hasMolotov
            );
            const primeRem = target.primeUtilityCharged
                ? Math.max(0, (target.primeUtilityUntil || 0) - now)
                : 0;
            const primeLockedNoUtil = activeKey === "PRIME_UTILITY" && !usedMap["PRIME_UTILITY"] && !hasAnyUtil;

            const nameEl = document.getElementById('hud-apocalypse-ability-name');
            const slotsEl = document.getElementById('hud-apocalypse-ability-slots');
            const stateEl = document.getElementById('hud-apocalypse-ability-state');

            if (nameEl) {
                if (!pMeta) {
                    nameEl.innerText = "無異能";
                } else if (usedMap[activeKey]) {
                    nameEl.innerText = `${pMeta.name} (已用)`;
                } else if (activeKey === "PRIME_UTILITY" && primeRem > 0.05) {
                    nameEl.innerText = `${pMeta.name} (${primeRem.toFixed(1)}s)`;
                } else if (primeLockedNoUtil) {
                    nameEl.innerText = `${pMeta.name} (無道具)`;
                } else {
                    nameEl.innerText = pMeta.name;
                }
            }

            if (slotsEl) {
                slotsEl.innerHTML = "";
                equipped.forEach(k => {
                    const m = APOCALYPSE_ABILITY_META[k];
                    const isCur = k === activeKey;
                    const isSpent = Boolean(usedMap[k]);
                    const isNoUtilLock = k === "PRIME_UTILITY" && !isSpent && !hasAnyUtil;
                    const pill = document.createElement('span');
                    pill.className = isSpent
                        ? "px-1 py-0.2 rounded text-[8px] font-bold bg-zinc-900/80 border border-zinc-700 text-zinc-500 line-through"
                        : isNoUtilLock
                            ? (isCur
                                ? "px-1.5 py-0.2 rounded text-[8px] font-bold bg-zinc-900/85 border border-zinc-500 text-zinc-400 opacity-75"
                                : "px-1 py-0.2 rounded text-[8px] font-bold bg-zinc-950/80 border border-zinc-700 text-zinc-500 opacity-65")
                            : isCur
                                ? "px-1.5 py-0.2 rounded text-[8px] font-black bg-amber-500/25 border border-amber-400 text-amber-200"
                                : "px-1 py-0.2 rounded text-[8px] font-bold bg-black/70 border border-gray-600 text-gray-300";
                    pill.innerText = m ? m.name.slice(0, 2) : k.slice(0, 2);
                    slotsEl.appendChild(pill);
                });
            }

            if (stateEl) {
                const buffRem = Math.max(
                    0,
                    (target.hunterInstinctUntil || 0) - now,
                    (target.adrenalineUntil || 0) - now,
                    (target.sixthSenseCastUntil || 0) - now
                );
                const gapRem = Math.max(0, (target.apocalypseCooldownUntil || 0) - now);
                const roundLockRem = getApocalypseRoundLockRemaining();

                if (roundLockRem > 0.05) {
                    stateEl.innerText = `🔒 ${roundLockRem.toFixed(1)}s`;
                    stateEl.className = "px-2 py-0.5 rounded bg-rose-950/90 border border-rose-500/70 text-[10px] font-black text-rose-300 whitespace-nowrap";
                } else if (target.primeUtilityCharged && primeRem > 0.05) {
                    stateEl.innerText = `CHARGED ${primeRem.toFixed(1)}s`;
                    stateEl.className = "px-2 py-0.5 rounded bg-amber-950/90 border border-amber-400 text-[10px] font-black text-amber-300 animate-pulse whitespace-nowrap";
                } else if (buffRem > 0.05) {
                    stateEl.innerText = `ACTIVE ${buffRem.toFixed(1)}s`;
                    stateEl.className = "px-2 py-0.5 rounded bg-cyan-950/90 border border-cyan-400 text-[10px] font-black text-cyan-300 animate-pulse whitespace-nowrap";
                } else if (equipped.length === 0 || readyCount === 0) {
                    stateEl.innerText = `USED (0/${equipped.length})`;
                    stateEl.className = "px-2 py-0.5 rounded bg-zinc-900/90 border border-zinc-600 text-[10px] font-black text-zinc-400 whitespace-nowrap";
                } else if (gapRem > 0.05) {
                    stateEl.innerText = `CD ${gapRem.toFixed(1)}s`;
                    stateEl.className = "px-2 py-0.5 rounded bg-orange-950/90 border border-orange-400 text-[10px] font-black text-orange-300 whitespace-nowrap";
                } else if (primeLockedNoUtil) {
                    stateEl.innerText = "NO UTIL";
                    stateEl.className = "px-2 py-0.5 rounded bg-zinc-900/90 border border-zinc-600 text-[10px] font-black text-zinc-400 whitespace-nowrap";
                } else {
                    stateEl.innerText = (isPractice && isLocalPlayer) ? "READY (∞)" : `READY (${readyCount}/${equipped.length})`;
                    stateEl.className = "px-2 py-0.5 rounded bg-emerald-950/90 border border-emerald-400 text-[10px] font-black text-emerald-300 whitespace-nowrap";
                }
            }
        }
    }

    const spectateBar = document.getElementById('spectator-bar');
    if (player.isDead && !isPractice) {
        spectateBar?.classList.remove('hidden');
        const nameEl = document.getElementById('spectator-target-name');
        if (nameEl) nameEl.innerText = activeSpectateTarget.name;
    } else {
        spectateBar?.classList.add('hidden');
    }

    const wep = activeSpectateTarget.getWeapon();
    const currentClip = activeSpectateTarget.getCurrentClip();
    const key = activeSpectateTarget.getEquippedKey();
    const currentReserve = activeSpectateTarget.reserves ? (activeSpectateTarget.reserves[key] !== undefined ? activeSpectateTarget.reserves[key] : 0) : 0;

    const isGunCategory = wep.category !== "knife" && wep.category !== "c4" && wep.category !== "grenade";
    const equippedSkinId = isGunCategory
        ? (activeSpectateTarget.activeWeaponSkins?.[key] || (activeSpectateTarget === player ? getEquippedWeaponSkin(key) : null))
        : null;
    const skinMeta = equippedSkinId ? artAssets.getSkinMeta(key, equippedSkinId) : null;

    let wepDisplayName = skinMeta ? `${key.toLowerCase()}_${skinMeta.name}` : wep.name;
    if (wep.category === "grenade") {
        wepDisplayName += " [L-CLICK] THROW | [R-CLICK] EXTENDED";
    } else if (wep.name.includes("AWP")) {
        const sLvl = activeSpectateTarget.scopeLevel || 0;
        if (sLvl === 1) wepDisplayName += " [SCOPED LV.1 - 20° FOV | R-CLICK ZOOM]";
        else if (sLvl === 2) wepDisplayName += " [SCOPED LV.2 - 15° FOV | R-CLICK ZOOM]";
        else if (sLvl === 3) wepDisplayName += " [SCOPED LV.3 - 11° FOV | R-CLICK UNSCOPE]";
        else wepDisplayName += " [R-CLICK SCOPE]";
    }
    document.getElementById('hud-weapon-name').innerText = wepDisplayName;

    // Update bottom-right skin HUD card on the left of EQUIPPED WEAPON
    const skinBoxEl = document.getElementById('hud-weapon-skin-box');
    const skinImgEl = document.getElementById('hud-weapon-skin-img');
    if (skinBoxEl && skinImgEl) {
        if (skinMeta) {
            const preloadedSrc = artAssets.hudImages?.[skinMeta.id]?.src;
            const targetSrc = preloadedSrc || encodeURI(`./${skinMeta.hudArt}`);
            if (skinImgEl.getAttribute('data-skin-id') !== skinMeta.id) {
                skinImgEl.setAttribute('data-skin-id', skinMeta.id);
                skinImgEl.src = targetSrc;
            }
            skinBoxEl.classList.remove('hidden');
            skinBoxEl.classList.add('flex');
        } else {
            skinBoxEl.classList.add('hidden');
            skinBoxEl.classList.remove('flex');
            skinImgEl.removeAttribute('data-skin-id');
        }
    }

    if (wep.category === "knife" || wep.category === "c4" || wep.category === "grenade") {
        document.getElementById('hud-ammo').innerText = key === "FLASH" ? currentClip : "∞";
        document.getElementById('hud-reserve').innerText = "";
        document.getElementById('hud-reserve-slash')?.classList.add('hidden');
    } else {
        document.getElementById('hud-reserve-slash')?.classList.remove('hidden');
        document.getElementById('hud-ammo').innerText = activeSpectateTarget.isReloading ? "RELOAD" : currentClip;
        document.getElementById('hud-reserve').innerText = currentReserve;
    }

    document.getElementById('badge-kit')?.classList.toggle('hidden', !activeSpectateTarget.hasDefuseKit);
    document.getElementById('badge-he')?.classList.toggle('hidden', !activeSpectateTarget.hasHE);
    document.getElementById('badge-smoke')?.classList.toggle('hidden', !activeSpectateTarget.hasSmoke);
    const badgeFlashEl = document.getElementById('badge-flash');
    if (badgeFlashEl) {
        badgeFlashEl.classList.toggle('hidden', !activeSpectateTarget.hasFlash);
        badgeFlashEl.innerText = (activeSpectateTarget.flashCount || 0) > 1
            ? `FLS x${activeSpectateTarget.flashCount}`
            : 'FLS';
    }
    document.getElementById('badge-molotov')?.classList.toggle('hidden', !activeSpectateTarget.hasMolotov);
    document.getElementById('badge-c4')?.classList.toggle('hidden', !activeSpectateTarget.hasC4);

    const activeSlot = activeSpectateTarget.activeSlot;

    const updateSlotUI = (slotNum, weaponKey, nameElId, containerId) => {
        const el = document.getElementById(containerId);
        const nameEl = document.getElementById(nameElId);
        if (!el || !nameEl) return;

        if (weaponKey) {
            el.classList.remove('hidden');
            const wepInfo = WEAPONS[weaponKey];
            const slotSkinId = (slotNum === 1 || slotNum === 2)
                ? (activeSpectateTarget.activeWeaponSkins?.[weaponKey] || (activeSpectateTarget === player ? getEquippedWeaponSkin(weaponKey) : null))
                : null;
            const slotSkinMeta = slotSkinId ? artAssets.getSkinMeta(weaponKey, slotSkinId) : null;
            const baseLabel = slotSkinMeta
                ? `${weaponKey.toLowerCase()}_${slotSkinMeta.name}`
                : (wepInfo ? wepInfo.name : weaponKey);
            const flashSuffix = (weaponKey === "FLASH" && (activeSpectateTarget.flashCount || 0) > 1)
                ? ` x${activeSpectateTarget.flashCount}`
                : '';
            nameEl.innerText = `${baseLabel}${flashSuffix}`;

            if (activeSlot === slotNum) {
                el.className = "cs-box-bg px-2.5 py-1 rounded-lg border-2 border-amber-400 bg-amber-500/25 text-[10px] font-extrabold text-amber-300 shadow-md scale-105 transition-all cursor-pointer";
            } else {
                el.className = "cs-box-bg px-2.5 py-1 rounded-lg border border-amber-500/30 text-[10px] font-bold text-gray-400 opacity-70 hover:opacity-100 transition-all cursor-pointer";
            }
        } else {
            el.classList.add('hidden');
        }
    };

    updateSlotUI(1, activeSpectateTarget.primaryKey, 'slot-1-name', 'slot-1');
    updateSlotUI(2, activeSpectateTarget.secondaryKey, 'slot-2-name', 'slot-2');
    updateSlotUI(3, "KNIFE", 'slot-3-name', 'slot-3');
    updateSlotUI(4, activeSpectateTarget.hasHE ? "HEGRENADE" : null, 'slot-4-he-name', 'slot-4-he');
    updateSlotUI(5, activeSpectateTarget.hasSmoke ? "SMOKE" : null, 'slot-5-smoke-name', 'slot-5-smoke');
    updateSlotUI(6, activeSpectateTarget.hasC4 ? "C4 BOMB" : null, 'slot-6-name', 'slot-6-c4');
    updateSlotUI(7, activeSpectateTarget.hasFlash ? "FLASH" : null, 'slot-7-name', 'slot-7-flash');
    updateSlotUI(8, activeSpectateTarget.hasMolotov ? "MOLOTOV" : null, 'slot-8-name', 'slot-8-molotov');

    if (c4State.isPlanted) {
        document.getElementById('hud-c4-status')?.classList.remove('hidden');
        const c4Text = document.getElementById('hud-c4-text');
        if (c4Text) c4Text.innerText = `C4 PLANTED (${Math.ceil(c4State.timer)}s)`;
    } else {
        document.getElementById('hud-c4-status')?.classList.add('hidden');
    }

    const progressContainer = document.getElementById('action-progress-container');
    const progressBar = document.getElementById('action-progress-bar');
    const progressLabel = document.getElementById('action-progress-label');
    const viewerTeam = player ? player.team : world.playerTeam;
    const isSpectator = Boolean(player && player.isDead);
    const canSeePlantProgress = (viewerTeam === "T" || isSpectator) && c4State.plantProgress > 0 && !c4State.isPlanted;
    const canSeeDefuseProgress = (viewerTeam === "CT" || isSpectator) && c4State.defuseProgress > 0 && c4State.isPlanted;

    if (canSeePlantProgress) {
        progressContainer?.classList.remove('hidden');
        if (progressLabel) progressLabel.innerText = "PLANTING C4 BOMB...";
        if (progressBar) progressBar.style.width = `${Math.min(100, c4State.plantProgress * 100)}%`;
    } else if (canSeeDefuseProgress) {
        progressContainer?.classList.remove('hidden');
        if (progressLabel) progressLabel.innerText = "DEFUSING C4 BOMB...";
        if (progressBar) progressBar.style.width = `${Math.min(100, c4State.defuseProgress * 100)}%`;
    } else {
        progressContainer?.classList.add('hidden');
    }
    updateScoreboard();
}

export function initHUDListeners() {
    loadPlayerProfile();
    artAssets.preloadAllSkins('./');
    syncStartScreenProfileUI();

    const nameInput = document.getElementById("player-name-input");
    const titleSelect = document.getElementById("start-title-select");
    if (nameInput) {
        nameInput.addEventListener("input", () => {
            playerProfile.name = nameInput.value.trim() || "Alex";
            savePlayerProfile();
            const previewEl = document.getElementById("start-profile-preview");
            if (previewEl) previewEl.innerText = getFormattedPlayerTag();
        });
    }
    if (titleSelect) {
        titleSelect.addEventListener("change", () => {
            playerProfile.equippedTitle = titleSelect.value;
            savePlayerProfile();
            const previewEl = document.getElementById("start-profile-preview");
            if (previewEl) previewEl.innerText = getFormattedPlayerTag();
        });
    }

    // Weapon inventory slot click listeners (replaces inline HTML onclick handlers)
    const slotBindings = [
        ['slot-1', 1],
        ['slot-2', 2],
        ['slot-3', 3],
        ['slot-4-he', 4],
        ['slot-5-smoke', 5],
        ['slot-6-c4', 6],
        ['slot-7-flash', 7],
        ['slot-8-molotov', 8]
    ];
    slotBindings.forEach(([id, slotNum]) => {
        const el = document.getElementById(id);
        if (el) {
            el.addEventListener('click', () => {
                if (world.player && !world.player.isDead) {
                    world.player.selectSlot(slotNum);
                }
            });
        }
    });

    window.addEventListener('cs:matchStart', () => {
        if (nameInput && nameInput.value.trim() !== "") {
            playerProfile.name = nameInput.value.trim();
        }
        savePlayerProfile();
        matchTelemetry.damageDealt = 0;
        matchTelemetry.expGained = 0;
        matchTelemetry.roundKills = 0;
        matchTelemetry.matchKills = 0;
        matchTelemetry.matchHeadshots = 0;
    });

    window.addEventListener('cs:roundStart', () => {
        matchTelemetry.roundKills = 0;
    });

    // Difficulty Selector bindings (Easy / Hard / Expert / Doom / Apocalypse)
    const diffBtns = [
        document.getElementById("btn-diff-easy"),
        document.getElementById("btn-diff-hard"),
        document.getElementById("btn-diff-expert"),
        document.getElementById("btn-diff-doom"),
        document.getElementById("btn-diff-apocalypse")
    ].filter(Boolean);

    const syncDoomStartNotice = () => {
        const diff = world.difficulty || "EXPERT";
        document.getElementById("easy-mode-notice")?.classList.toggle("hidden", diff !== "EASY");
        document.getElementById("hard-mode-notice")?.classList.toggle("hidden", diff !== "HARD");
        document.getElementById("expert-mode-notice")?.classList.toggle("hidden", diff !== "EXPERT");

        const doomNotice = document.getElementById("doom-evolution-notice");
        if (doomNotice) {
            const isDoom = diff === "DOOM";
            doomNotice.classList.toggle("hidden", !isDoom);
            if (isDoom) renderDoomEvolutionStatsUI();
        }

        const apocNotice = document.getElementById("apocalypse-mode-notice");
        if (apocNotice) {
            const isApoc = diff === "APOCALYPSE";
            apocNotice.classList.toggle("hidden", !isApoc);
            renderApocalypseLobbyUI();
        }
    };

    const syncDifficultyButtons = () => {
        diffBtns.forEach(btn => {
            const key = btn.getAttribute("data-diff");
            const active = world.difficulty === key;
            if (key === "EASY") {
                btn.className = active
                    ? "py-2 px-2 rounded-lg border-2 border-emerald-400 bg-emerald-950/70 text-white font-black text-xs shadow-md transition-all cursor-pointer"
                    : "py-2 px-2 rounded-lg border border-amber-500/30 bg-black/70 text-gray-300 font-black text-xs hover:border-emerald-400 transition-all cursor-pointer";
            } else if (key === "HARD") {
                btn.className = active
                    ? "py-2 px-2 rounded-lg border-2 border-amber-400 bg-amber-950/70 text-white font-black text-xs shadow-md transition-all cursor-pointer"
                    : "py-2 px-2 rounded-lg border border-amber-500/30 bg-black/70 text-gray-300 font-black text-xs hover:border-amber-400 transition-all cursor-pointer";
            } else if (key === "DOOM") {
                btn.className = active
                    ? "py-2 px-2 rounded-lg border-2 border-fuchsia-400 bg-fuchsia-950/80 text-white font-black text-xs shadow-[0_0_12px_rgba(217,70,239,0.55)] transition-all cursor-pointer"
                    : "py-2 px-2 rounded-lg border border-fuchsia-500/40 bg-black/70 text-gray-300 font-black text-xs hover:border-fuchsia-400 transition-all cursor-pointer";
            } else if (key === "EXPERT") {
                btn.className = active
                    ? "py-2 px-2 rounded-lg border-2 border-red-400 bg-red-950/70 text-white font-black text-xs shadow-md transition-all cursor-pointer"
                    : "py-2 px-2 rounded-lg border border-amber-500/30 bg-black/70 text-gray-300 font-black text-xs hover:border-red-400 transition-all cursor-pointer";
            }
        });
        syncDoomStartNotice();
    };


    diffBtns.forEach(btn => {
        btn.addEventListener("click", () => {
            const picked = btn.getAttribute("data-diff") || "EXPERT";
            if (picked === "APOCALYPSE" && !isApocalypseUnlocked()) return;
            world.difficulty = picked;
            syncDifficultyButtons();
        });
    });
    syncDifficultyButtons();

    if (typeof window !== "undefined") {
        window.unlockApocalypseMode = () => {
            apocalypseState.goldApexWinStreak = 5;
            apocalypseState.isUnlocked = true;
            saveApocalypseState();
            syncDifficultyButtons();
            return getApocalypseStatus();
        };
        window.setApocalypseLevel = (lvl) => {
            const clamped = Math.max(1, Math.min(APOCALYPSE_MAX_LEVEL, Math.floor(Number(lvl) || 1)));
            apocalypseState.isUnlocked = true;
            apocalypseState.level = clamped;
            apocalypseState.apocalypseWinStreak = 0;
            saveApocalypseState();
            syncDifficultyButtons();
            return getApocalypseStatus();
        };
    }

    document.getElementById("btn-doom-evolve")?.addEventListener("click", () => {
        const res = runDoomEvolutionClean();
        if (res && res.ok) {
            renderDoomEvolutionStatsUI();
        }
    });

    // 3-Win Streak Tracer & Kill FX Selector bindings
    document.querySelectorAll("#streak-theme-selector [data-streak-theme]").forEach(btn => {
        btn.addEventListener("click", () => {
            const key = btn.getAttribute("data-streak-theme") || "";
            setEquippedStreakTheme(key);
        });
    });
    syncStreakThemeSelectorUI();

    // Lobby Music mute toggle (top-right header, left of Operative tag)
    const lobbyMusicBtn = document.getElementById("btn-toggle-lobby-music");
    const syncLobbyMusicBtnUI = () => {
        if (!lobbyMusicBtn) return;
        const muted = audio.isLobbyMusicMuted ? audio.isLobbyMusicMuted() : false;
        const iconEl = document.getElementById("lobby-music-icon");
        const labelEl = document.getElementById("lobby-music-label");
        if (iconEl) iconEl.textContent = muted ? "🔇" : "🔊";
        if (labelEl) labelEl.textContent = muted ? "LOBBY MUSIC: OFF" : "LOBBY MUSIC: ON";
        lobbyMusicBtn.className = muted
            ? "flex items-center gap-1.5 bg-black/65 hover:bg-zinc-800/80 px-3 py-1.5 rounded-lg border border-gray-700 hover:border-gray-500 text-[10px] font-black tracking-wider text-gray-400 transition-all cursor-pointer"
            : "flex items-center gap-1.5 bg-black/65 hover:bg-amber-500/15 px-3 py-1.5 rounded-lg border border-amber-500/40 hover:border-amber-400 text-[10px] font-black tracking-wider text-amber-300 transition-all cursor-pointer";
    };
    if (lobbyMusicBtn) {
        lobbyMusicBtn.addEventListener("click", () => {
            if (audio.toggleLobbyMusicMute) audio.toggleLobbyMusicMute();
            syncLobbyMusicBtnUI();
        });
        syncLobbyMusicBtnUI();
    }

    // Achievement Hall modal bindings
    document.getElementById("btn-open-achievements")?.addEventListener("click", () => openAchievementHallModal());
    document.getElementById("btn-gameover-achievements")?.addEventListener("click", () => openAchievementHallModal());
    document.getElementById("btn-close-achievements")?.addEventListener("click", () => closeAchievementHallModal());

    // Achievement Hall Top-Half Difficulty Filter bindings (ALL / EASY / HARD / EXPERT)
    document.querySelectorAll("#ach-difficulty-filter [data-ach-filter]").forEach(btn => {
        btn.addEventListener("click", () => {
            achievementRecordsFilter = btn.getAttribute("data-ach-filter") || "ALL";
            renderAchievementHall();
        });
    });

    // Arsenal modal bindings
    document.getElementById("btn-open-arsenal")?.addEventListener("click", () => openArsenalModal());
    document.getElementById("btn-close-arsenal")?.addEventListener("click", () => closeArsenalModal());
    document.getElementById("btn-arsenal-mode-hud")?.addEventListener("click", () => {
        arsenalUIState.previewMode = "HUD";
        renderArsenalPreview();
    });
    document.getElementById("btn-arsenal-mode-kb")?.addEventListener("click", () => {
        arsenalUIState.previewMode = "BANNER";
        renderArsenalPreview();
    });
    document.getElementById("btn-arsenal-equip")?.addEventListener("click", () => {
        equipWeaponSkin(arsenalUIState.selectedWeaponKey, arsenalUIState.selectedSkinId);
        renderArsenalMatrix();
        renderArsenalPreview();
    });

    window.addEventListener('cs:playerKill', (e) => {
        if (world.gameMode === "PRACTICE") return;

        const { isHeadshot, weaponName, weaponKey } = e.detail || {};
        const xpMult = getDifficultyConfig().xpMult;
        const kdaXp = Math.max(1, Math.round(100 * xpMult));

        playerProfile.totalKills += 1;
        playerProfile.masteryXP.kda += kdaXp;
        matchTelemetry.expGained += kdaXp;

        matchTelemetry.roundKills += 1;
        matchTelemetry.matchKills += 1;

        const category = classifyWeaponCategory(weaponName, weaponKey);
        if (playerProfile.weaponStats[category]) {
            playerProfile.weaponStats[category].kills += 1;
        }

        const activeBuckets = getActiveRecordBuckets();
        activeBuckets.forEach(rec => {
            if (matchTelemetry.roundKills > rec.maxRoundKills) {
                rec.maxRoundKills = matchTelemetry.roundKills;
            }
            if (matchTelemetry.matchKills > rec.maxMatchKills) {
                rec.maxMatchKills = matchTelemetry.matchKills;
            }
        });

        if (String(world.difficulty || "").toUpperCase() === "APOCALYPSE") {
            const windows = apocalypseState.playerAbilityKillWindowUntil || {};
            const now = world.gameTime;
            APOCALYPSE_ABILITY_ORDER.forEach(abKey => {
                if ((windows[abKey] || 0) >= now) {
                    playerProfile.apocalypseAbilityKills[abKey] = (playerProfile.apocalypseAbilityKills[abKey] || 0) + 1;
                }
            });
        }

        if (category === "rifle") {
            const xp = Math.max(1, Math.round(75 * xpMult));
            playerProfile.masteryXP.rifle += xp;
            matchTelemetry.expGained += xp;
        } else if (category === "awp") {
            const xp = Math.max(1, Math.round(120 * xpMult));
            playerProfile.masteryXP.awp += xp;
            matchTelemetry.expGained += xp;
        } else if (category === "smg") {
            const xp = Math.max(1, Math.round(85 * xpMult));
            playerProfile.masteryXP.smg += xp;
            matchTelemetry.expGained += xp;
        }

        if (isHeadshot) {
            const hsXp = Math.max(1, Math.round(150 * xpMult));
            playerProfile.masteryXP.hs += hsXp;
            matchTelemetry.expGained += hsXp;
            matchTelemetry.matchHeadshots += 1;
            activeBuckets.forEach(rec => {
                if (matchTelemetry.matchHeadshots > rec.maxMatchHeadshots) {
                    rec.maxMatchHeadshots = matchTelemetry.matchHeadshots;
                }
            });
        }

        savePlayerProfile();
    });

    window.addEventListener('cs:buyUpdated', () => {
        populateBuyMenu();
        updateHUD();
    });

    window.addEventListener('cs:matchVictory', () => {
        renderMatchVictoryUI();
    });
}

/* ==========================================================================
   GAME HALL ARSENAL INTERFACE (3-PART SKIN MATRIX & ART PREVIEWER)
   ========================================================================== */
const arsenalUIState = {
    selectedWeaponKey: "AK47",
    selectedSkinId: "草源狂牛-開膛手",
    previewMode: "HUD" // "HUD" | "BANNER"
};

export function openArsenalModal() {
    const modal = document.getElementById("arsenal-modal");
    if (!modal) return;

    artAssets.preloadAllSkins("./").then(() => {
        if (!modal.classList.contains("hidden")) {
            renderArsenalPreview();
        }
    });

    // Default selection to currently equipped skin on selected weapon, or first available skin
    const curEquipped = getEquippedWeaponSkin(arsenalUIState.selectedWeaponKey);
    const skins = WEAPON_SKINS[arsenalUIState.selectedWeaponKey] || [];
    if (curEquipped) {
        arsenalUIState.selectedSkinId = curEquipped;
    } else if (!skins.some(s => s.id === arsenalUIState.selectedSkinId)) {
        arsenalUIState.selectedSkinId = skins[0] ? skins[0].id : null;
    }

    modal.classList.remove("hidden");
    renderArsenalMatrix();
    renderArsenalPreview();
}

export function closeArsenalModal() {
    document.getElementById("arsenal-modal")?.classList.add("hidden");
}

export function renderArsenalMatrix() {
    const thead = document.getElementById("arsenal-matrix-head");
    const tbody = document.getElementById("arsenal-matrix-body");
    if (!thead || !tbody) return;

    // Row 1 (X-Axis): Weapon Types matching aresnal list.ods
    thead.innerHTML = "";
    const headRow = document.createElement("tr");
    ARSENAL_WEAPONS_ORDER.forEach(wep => {
        const th = document.createElement("th");
        const isActiveCol = wep.key === arsenalUIState.selectedWeaponKey;
        th.className = `px-2 py-2 text-xs font-black tracking-wider uppercase border border-amber-500/30 ${
            isActiveCol ? "bg-amber-500/25 text-amber-300" : "bg-black/80 text-gray-300"
        }`;
        th.innerText = wep.label;
        headRow.appendChild(th);
    });
    thead.appendChild(headRow);

    // Rows (Y-Axis): Skin names per weapon ("None" if weapon has no skins, plus "Default" row for skinned weapons)
    tbody.innerHTML = "";
    const maxSkins = Math.max(...ARSENAL_WEAPONS_ORDER.map(w => (WEAPON_SKINS[w.key] || []).length));
    const totalRows = maxSkins + 1; // Row 0 = None / Default, Rows 1..maxSkins = Covert Skins

    for (let r = 0; r < totalRows; r++) {
        const tr = document.createElement("tr");

        ARSENAL_WEAPONS_ORDER.forEach(wep => {
            const td = document.createElement("td");
            td.className = "p-1 border border-amber-500/20 align-middle";

            const skins = WEAPON_SKINS[wep.key] || [];
            const equippedId = getEquippedWeaponSkin(wep.key);

            // Weapons with no skins (USP, Glock) show "None" on row 0 and blank cells below
            if (skins.length === 0) {
                if (r === 0) {
                    const isSelectedNone = arsenalUIState.selectedWeaponKey === wep.key && arsenalUIState.selectedSkinId === null;
                    const btn = document.createElement("button");
                    btn.className = `w-full py-2 px-1.5 rounded-lg text-xs font-bold border transition-all cursor-pointer ${
                        isSelectedNone
                            ? "bg-gray-700/60 border-cyan-400 text-gray-200"
                            : "bg-black/40 border-gray-800 text-gray-500 hover:border-gray-600"
                    }`;
                    btn.innerText = "None";
                    btn.addEventListener("click", () => {
                        arsenalUIState.selectedWeaponKey = wep.key;
                        arsenalUIState.selectedSkinId = null;
                        renderArsenalMatrix();
                        renderArsenalPreview();
                    });
                    td.appendChild(btn);
                }
                tr.appendChild(td);
                return;
            }

            // Row 0 for skinned weapons: "Default (None)" option to unequip skins
            if (r === 0) {
                const isEquippedDefault = !equippedId;
                const isSelected = arsenalUIState.selectedWeaponKey === wep.key && arsenalUIState.selectedSkinId === null;
                const btn = document.createElement("button");
                btn.className = `w-full py-1.5 px-1.5 rounded-lg text-[11px] font-bold border transition-all cursor-pointer ${
                    isSelected
                        ? "bg-slate-700/80 border-cyan-400 text-white shadow"
                        : "bg-black/50 border-gray-800 text-gray-400 hover:border-gray-600"
                }`;
                btn.innerHTML = `Default ${isEquippedDefault ? '<span class="text-emerald-400">✓</span>' : ''}`;
                btn.addEventListener("click", () => {
                    arsenalUIState.selectedWeaponKey = wep.key;
                    arsenalUIState.selectedSkinId = null;
                    renderArsenalMatrix();
                    renderArsenalPreview();
                });
                btn.addEventListener("dblclick", () => {
                    equipWeaponSkin(wep.key, null);
                    renderArsenalMatrix();
                    renderArsenalPreview();
                });
                td.appendChild(btn);
                tr.appendChild(td);
                return;
            }

            // Rows 1..N: Covert Skins
            const skin = skins[r - 1];
            if (skin) {
                const isEquipped = equippedId === skin.id;
                const isSelected = arsenalUIState.selectedWeaponKey === wep.key && arsenalUIState.selectedSkinId === skin.id;
                const btn = document.createElement("button");
                btn.className = `w-full py-2 px-1.5 rounded-lg text-xs font-extrabold border transition-all cursor-pointer flex flex-col items-center gap-0.5 ${
                    isSelected
                        ? "bg-red-950/80 border-cyan-400 text-amber-200 shadow-md scale-[1.02]"
                        : isEquipped
                            ? "bg-amber-500/20 border-emerald-400/80 text-amber-300"
                            : "bg-black/70 border-red-500/35 text-amber-100 hover:border-amber-400 hover:bg-red-950/40"
                }`;
                btn.innerHTML = `
                    <span class="truncate w-full">${skin.name}</span>
                    ${isEquipped ? '<span class="text-[9px] font-black text-emerald-400 tracking-wider">EQUIPPED</span>' : ''}
                `;
                btn.addEventListener("click", () => {
                    arsenalUIState.selectedWeaponKey = wep.key;
                    arsenalUIState.selectedSkinId = skin.id;
                    renderArsenalMatrix();
                    renderArsenalPreview();
                });
                btn.addEventListener("dblclick", () => {
                    equipWeaponSkin(wep.key, skin.id);
                    renderArsenalMatrix();
                    renderArsenalPreview();
                });
                td.appendChild(btn);
            }

            tr.appendChild(td);
        });

        tbody.appendChild(tr);
    }
}

export function renderArsenalPreview() {
    const wepBadge = document.getElementById("arsenal-selected-weapon");
    const skinNameEl = document.getElementById("arsenal-selected-skin-name");
    const rarityBadge = document.getElementById("arsenal-rarity-badge");
    const hudBtn = document.getElementById("btn-arsenal-mode-hud");
    const kbBtn = document.getElementById("btn-arsenal-mode-kb");
    const equipBtn = document.getElementById("btn-arsenal-equip");
    const previewImg = document.getElementById("arsenal-preview-img");
    const emptyBox = document.getElementById("arsenal-preview-empty");
    if (!wepBadge || !skinNameEl || !previewImg || !emptyBox) return;

    const wepMeta = ARSENAL_WEAPONS_ORDER.find(w => w.key === arsenalUIState.selectedWeaponKey);
    const skins = WEAPON_SKINS[arsenalUIState.selectedWeaponKey] || [];
    const skin = skins.find(s => s.id === arsenalUIState.selectedSkinId) || null;
    const equippedId = getEquippedWeaponSkin(arsenalUIState.selectedWeaponKey);

    wepBadge.innerText = wepMeta ? wepMeta.label : arsenalUIState.selectedWeaponKey;
    skinNameEl.innerText = skin ? skin.name : "None (Default)";
    if (rarityBadge) {
        rarityBadge.classList.toggle("hidden", !skin);
    }

    // Update HUD vs Kill Banner toggle button styling
    const isHudMode = arsenalUIState.previewMode === "HUD";
    if (hudBtn && kbBtn) {
        hudBtn.className = isHudMode
            ? "px-3 py-1 rounded-md text-xs font-extrabold tracking-wider bg-amber-500 text-black cursor-pointer transition-all"
            : "px-3 py-1 rounded-md text-xs font-extrabold tracking-wider text-gray-300 hover:text-white cursor-pointer transition-all";
        kbBtn.className = !isHudMode
            ? "px-3 py-1 rounded-md text-xs font-extrabold tracking-wider bg-amber-500 text-black cursor-pointer transition-all"
            : "px-3 py-1 rounded-md text-xs font-extrabold tracking-wider text-gray-300 hover:text-white cursor-pointer transition-all";
    }

    // Update Equip button state
    if (equipBtn) {
        if (skins.length === 0) {
            equipBtn.disabled = true;
            equipBtn.innerText = "NO SKINS";
            equipBtn.className = "px-5 py-1.5 rounded-lg bg-gray-800 text-gray-500 text-xs font-black tracking-widest uppercase cursor-not-allowed";
        } else {
            const alreadyEquipped = (equippedId || null) === (skin ? skin.id : null);
            equipBtn.disabled = alreadyEquipped;
            equipBtn.innerText = alreadyEquipped ? "EQUIPPED ✓" : (skin ? "EQUIP SKIN" : "EQUIP DEFAULT");
            equipBtn.className = alreadyEquipped
                ? "px-5 py-1.5 rounded-lg bg-emerald-500/25 border border-emerald-400 text-emerald-300 text-xs font-black tracking-widest uppercase cursor-default"
                : "px-5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-black tracking-widest uppercase cursor-pointer transition-all shadow-md";
        }
    }

    // Render fine-tuned artwork in lower half
    if (!skin) {
        previewImg.onerror = null;
        previewImg.classList.add("hidden");
        emptyBox.innerHTML = `
            <span class="text-sm font-black tracking-widest text-gray-300 uppercase">STANDARD FACTORY FINISH</span>
            <span class="text-xs text-gray-500 mt-1">No custom HUD art or kill banner equipped</span>
        `;
        emptyBox.classList.remove("hidden");
        return;
    }

    emptyBox.classList.add("hidden");
    previewImg.classList.remove("hidden");

    const targetPath = isHudMode ? `./${skin.hudArt}` : `./${skin.killBanner}`;
    previewImg.onerror = () => {
        previewImg.classList.add("hidden");
        emptyBox.innerHTML = `
            <span class="text-sm font-black tracking-widest text-red-400 uppercase">IMAGE FILE NOT FOUND</span>
            <span class="text-xs text-gray-300 font-mono mt-1">${targetPath}</span>
        `;
        emptyBox.classList.remove("hidden");
    };

    if (isHudMode) {
        // Fine-tuned 16:9 HUD Inspect Art size (460x258)
        previewImg.src = encodeURI(targetPath);
        previewImg.style.width = "460px";
        previewImg.style.height = "258px";
        previewImg.className = "rounded-xl border-2 border-amber-500/50 shadow-2xl object-contain bg-slate-950";
    } else {
        // Fine-tuned Cropped Kill Banner size (340x112, transparent matte)
        const croppedUrl = artAssets.killBannerDataUrls[skin.id];
        if (!croppedUrl) {
            artAssets.preloadAllSkins("./").then(() => {
                if (arsenalUIState.selectedSkinId === skin.id && arsenalUIState.previewMode === "BANNER") {
                    const readyUrl = artAssets.killBannerDataUrls[skin.id];
                    if (readyUrl) previewImg.src = readyUrl;
                }
            });
        }
        previewImg.src = croppedUrl || encodeURI(targetPath);
        previewImg.style.width = "460px";
        previewImg.style.height = "258px";
        previewImg.className = "rounded-xl border-2 border-amber-500/50 shadow-2xl object-contain bg-slate-950 p-4 drop-shadow-[0_6px_18px_rgba(0,0,0,0.9)]";
    }
}

/* ==========================================================================
   ACHIEVEMENT HALL INTERFACE (CAREER RECORDS, WEAPON STATS & MASTERIES)
   ========================================================================== */
export function openAchievementHallModal() {
    const modal = document.getElementById("achievement-hall-modal");
    if (!modal) return;
    renderAchievementHall();
    modal.classList.remove("hidden");
}

export function closeAchievementHallModal() {
    document.getElementById("achievement-hall-modal")?.classList.add("hidden");
}

const APOCALYPSE_ACH_CARD_STYLE = {
    SIXTH_SENSE:     { icon: "👁️", windowTag: "3s + 3s",      border: "border-red-500/40",    accent: "text-red-300",    bg: "from-red-950/40 to-black/80" },
    ADRENALINE:      { icon: "⚡", windowTag: "2s+ + 3s",     border: "border-sky-500/40",    accent: "text-sky-300",    bg: "from-sky-950/40 to-black/80" },
    PRIME_UTILITY:   { icon: "💥", windowTag: "強化道具 + 3s", border: "border-amber-400/40",  accent: "text-amber-300",  bg: "from-amber-950/40 to-black/80" },
    SHADOW_CLONE:    { icon: "👥", windowTag: "3s + 3s",      border: "border-purple-500/40", accent: "text-purple-300", bg: "from-purple-950/40 to-black/80" },
    HUNTER_INSTINCT: { icon: "🎯", windowTag: "1s/0.5s + 3s", border: "border-orange-500/40", accent: "text-orange-300", bg: "from-orange-950/40 to-black/80" }
};

export function renderAchievementHall() {
    const activeStyles = {
        ALL:        "px-2.5 py-1 rounded-md text-[10px] font-black tracking-wider bg-amber-500 text-black cursor-pointer transition-all shadow",
        EASY:       "px-2.5 py-1 rounded-md text-[10px] font-black tracking-wider bg-emerald-500 text-black cursor-pointer transition-all shadow",
        HARD:       "px-2.5 py-1 rounded-md text-[10px] font-black tracking-wider bg-amber-400 text-black cursor-pointer transition-all shadow",
        EXPERT:     "px-2.5 py-1 rounded-md text-[10px] font-black tracking-wider bg-red-500 text-white cursor-pointer transition-all shadow",
        DOOM:       "px-2.5 py-1 rounded-md text-[10px] font-black tracking-wider bg-fuchsia-500 text-white cursor-pointer transition-all shadow",
        APOCALYPSE: "px-2.5 py-1 rounded-md text-[10px] font-black tracking-wider bg-gradient-to-r from-rose-500 to-amber-500 text-white cursor-pointer transition-all shadow"
    };
    const idleStyles = {
        ALL:        "px-2.5 py-1 rounded-md text-[10px] font-black tracking-wider text-gray-300 hover:text-white cursor-pointer transition-all",
        EASY:       "px-2.5 py-1 rounded-md text-[10px] font-black tracking-wider text-gray-300 hover:text-emerald-300 cursor-pointer transition-all",
        HARD:       "px-2.5 py-1 rounded-md text-[10px] font-black tracking-wider text-gray-300 hover:text-amber-300 cursor-pointer transition-all",
        EXPERT:     "px-2.5 py-1 rounded-md text-[10px] font-black tracking-wider text-gray-300 hover:text-red-300 cursor-pointer transition-all",
        DOOM:       "px-2.5 py-1 rounded-md text-[10px] font-black tracking-wider text-gray-300 hover:text-fuchsia-300 cursor-pointer transition-all",
        APOCALYPSE: "px-2.5 py-1 rounded-md text-[10px] font-black tracking-wider text-gray-300 hover:text-rose-300 cursor-pointer transition-all"
    };

    document.querySelectorAll("#ach-difficulty-filter [data-ach-filter]").forEach(btn => {
        const key = btn.getAttribute("data-ach-filter") || "ALL";
        btn.className = (key === achievementRecordsFilter) ? activeStyles[key] : idleStyles[key];
    });

    const r = achievementRecordsFilter === "ALL"
        ? playerProfile.records
        : (playerProfile.recordsByDifficulty[achievementRecordsFilter] || playerProfile.records);
    const tagEl = document.getElementById("ach-player-tag");
    if (tagEl) tagEl.innerText = getFormattedPlayerTag();

    // 1. Highest Game Winning Streak
    const streakEl = document.getElementById("ach-win-streak");
    const curStreakEl = document.getElementById("ach-current-streak");
    if (streakEl) streakEl.innerText = `${r.bestWinStreak} ${r.bestWinStreak === 1 ? "MATCH" : "MATCHES"}`;
    if (curStreakEl) {
        if (achievementRecordsFilter === "APOCALYPSE") {
            const apocSt = getApocalypseStatus();
            curStreakEl.innerText = `Current Streak: ${r.currentWinStreak} • 天啟 LV.${apocSt.level}/${apocSt.maxLevel}`;
        } else {
            curStreakEl.innerText = `Current Streak: ${r.currentWinStreak}`;
        }
    }

    // 天啟 Tab Exclusive: 5-Ability Elimination Row (Active + 3s After Expiry)
    const apocSection = document.getElementById("ach-apocalypse-abilities-section");
    const apocList = document.getElementById("ach-apocalypse-abilities-list");
    const apocTotalEl = document.getElementById("ach-apoc-ability-total");
    if (apocSection) {
        const showApocAbilities = achievementRecordsFilter === "APOCALYPSE";
        apocSection.classList.toggle("hidden", !showApocAbilities);

        if (showApocAbilities && apocList) {
            apocList.innerHTML = "";
            let totalAbilityKills = 0;

            APOCALYPSE_ABILITY_ORDER.forEach(abKey => {
                const meta = APOCALYPSE_ABILITY_META[abKey];
                const style = APOCALYPSE_ACH_CARD_STYLE[abKey] || {
                    icon: "☄️",
                    windowTag: "+3s",
                    border: "border-rose-500/40",
                    accent: "text-rose-300",
                    bg: "from-rose-950/40 to-black/80"
                };
                const kills = playerProfile.apocalypseAbilityKills?.[abKey] || 0;
                totalAbilityKills += kills;

                const card = document.createElement("div");
                card.className = `bg-gradient-to-b ${style.bg} p-4 rounded-xl border ${style.border} shadow-lg flex flex-col justify-between gap-3`;
                card.innerHTML = `
                    <div class="flex items-start justify-between gap-2">
                        <div class="min-w-0">
                            <div class="text-sm font-black ${style.accent} leading-tight">${style.icon} ${meta ? meta.name : abKey}</div>
                            <div class="text-[9px] font-mono text-gray-400 tracking-wider mt-0.5 truncate">${meta ? meta.enName : abKey}</div>
                        </div>
                        <span class="shrink-0 px-1.5 py-0.5 rounded bg-black/70 border border-white/10 text-[9px] font-mono text-gray-300">
                            ${style.windowTag}
                        </span>
                    </div>
                    <div class="flex items-baseline gap-1.5 pt-1">
                        <span class="text-2xl font-black text-white leading-none">${kills.toLocaleString()}</span>
                        <span class="text-[10px] font-bold tracking-wider text-gray-400 uppercase">${kills === 1 ? "KILL" : "KILLS"}</span>
                    </div>
                    <div class="border-t border-white/10 pt-2 text-[10px] text-gray-400">
                        生效期間 & 結束後 3s
                    </div>
                `;
                apocList.appendChild(card);
            });

            if (apocTotalEl) {
                apocTotalEl.innerText = `TOTAL: ${totalAbilityKills.toLocaleString()} ${totalAbilityKills === 1 ? "KILL" : "KILLS"}`;
            }
        }
    }

    // 2. Shortest Winning Round Timer (e.g. 0m50s / 1m05s)
    const shortWinEl = document.getElementById("ach-shortest-win");
    if (shortWinEl) {
        if (r.shortestWinRoundElapsed !== null) {
            const elapsedStr = formatRecordDuration(r.shortestWinRoundElapsed);
            const remSec = r.shortestWinRoundRemaining !== null
                ? r.shortestWinRoundRemaining
                : Math.max(0, 115 - r.shortestWinRoundElapsed);
            shortWinEl.innerText = `${elapsedStr} / ${formatRecordDuration(remSec)}`;
        } else {
            shortWinEl.innerText = "-- / --";
        }
    }

    // 3. Highest Kills in Single Round
    const roundKillsEl = document.getElementById("ach-max-round-kills");
    const roundKillsSubEl = document.getElementById("ach-round-kills-sub");
    if (roundKillsEl) roundKillsEl.innerText = `${r.maxRoundKills} ${r.maxRoundKills === 1 ? "KILL" : "KILLS"}`;
    if (roundKillsSubEl) {
        roundKillsSubEl.innerText = r.maxRoundKills >= 5 ? "5-KILL ACE ACHIEVED!" : "Peak Round Elimination";
    }

    // 4. Highest Kills in a Game
    const matchKillsEl = document.getElementById("ach-max-match-kills");
    if (matchKillsEl) matchKillsEl.innerText = `${r.maxMatchKills} ${r.maxMatchKills === 1 ? "KILL" : "KILLS"}`;

    // 5. Highest Headshots in a Game
    const matchHsEl = document.getElementById("ach-max-match-hs");
    if (matchHsEl) matchHsEl.innerText = `${r.maxMatchHeadshots} ${r.maxMatchHeadshots === 1 ? "HEADSHOT" : "HEADSHOTS"}`;

    // 6. Insta-Deleted (< 1.0s from 100 HP after spotting bot)
    const instaDelEl = document.getElementById("ach-insta-deleted");
    if (instaDelEl) instaDelEl.innerText = `${r.instaDeletedCount} ${r.instaDeletedCount === 1 ? "TIME" : "TIMES"}`;

    // Bottom Half: Overall Combat Rank + Total Kills + Total Damage Dealt
    const lvlInfo = getOverallLevelInfo(playerProfile.totalDamage);
    const lvlEl = document.getElementById("ach-overall-level");
    const dmgProgEl = document.getElementById("ach-overall-dmg-progress");
    const barEl = document.getElementById("ach-overall-bar");
    const totalKillsEl = document.getElementById("ach-total-kills");
    const totalDmgEl = document.getElementById("ach-total-damage");

    if (lvlEl) lvlEl.innerText = `Level ${lvlInfo.level} ${lvlInfo.badgeStr}`;
    if (dmgProgEl) {
        dmgProgEl.innerText = lvlInfo.level >= 15
            ? `${playerProfile.totalDamage.toLocaleString()} DMG (MAX)`
            : `${playerProfile.totalDamage.toLocaleString()} / ${lvlInfo.nextCeil.toLocaleString()} DMG`;
    }
    if (barEl) barEl.style.width = `${lvlInfo.percent}%`;
    if (totalKillsEl) totalKillsEl.innerText = playerProfile.totalKills.toLocaleString();
    if (totalDmgEl) totalDmgEl.innerText = playerProfile.totalDamage.toLocaleString();

    // Bottom Half: Kills & Damage Dealt by Weapon Type
    const breakdownContainer = document.getElementById("ach-weapon-breakdown");
    if (breakdownContainer) {
        breakdownContainer.innerHTML = "";
        WEAPON_TYPE_CONFIG.forEach(wt => {
            const st = playerProfile.weaponStats[wt.key] || { kills: 0, damage: 0 };
            const card = document.createElement("div");
            card.className = "bg-black/70 p-3 rounded-xl border border-amber-500/25 flex flex-col justify-between";
            card.innerHTML = `
                <div>
                    <div class="text-xs font-black text-amber-300">${wt.label}</div>
                    <div class="text-[9px] text-gray-400 truncate mb-2">${wt.sub}</div>
                </div>
                <div class="space-y-1 border-t border-amber-500/15 pt-1.5 text-xs">
                    <div class="flex justify-between">
                        <span class="text-gray-400">Kills</span>
                        <span class="font-black text-emerald-300">${st.kills.toLocaleString()}</span>
                    </div>
                    <div class="flex justify-between">
                        <span class="text-gray-400">Damage</span>
                        <span class="font-black text-orange-300">${st.damage.toLocaleString()}</span>
                    </div>
                </div>
            `;
            breakdownContainer.appendChild(card);
        });
    }

    // Bottom Half: 5 Mastery Achievements + One-Click Title Equip
    const masteryContainer = document.getElementById("ach-mastery-list");
    if (masteryContainer) {
        masteryContainer.innerHTML = "";
        for (const key in MASTERY_CONFIG) {
            const cfg = MASTERY_CONFIG[key];
            const mInfo = getMasteryLevelInfo(playerProfile.masteryXP[key]);
            const isUnlocked = mInfo.level >= 1;
            const isEquipped = playerProfile.equippedTitle === cfg.title;

            const card = document.createElement("div");
            card.className = "bg-black/70 p-3 rounded-xl border border-amber-500/25 flex flex-col justify-between gap-2";
            card.innerHTML = `
                <div>
                    <div class="flex justify-between items-center text-xs mb-1">
                        <span class="font-bold ${isUnlocked ? "text-amber-300" : "text-gray-400"}">${cfg.title}</span>
                        <span class="font-black text-cyan-300">Lv.${mInfo.level}/15</span>
                    </div>
                    <div class="w-full bg-black h-2 rounded-full overflow-hidden border border-gray-700 mb-1">
                        <div class="bg-cyan-400 h-full transition-all duration-500" style="width: ${mInfo.percent}%"></div>
                    </div>
                    <div class="flex justify-between text-[9px] text-gray-400">
                        <span class="truncate pr-1">${cfg.desc}</span>
                        <span class="shrink-0">${mInfo.level >= 15 ? "MAX" : `${mInfo.currentXp}/${mInfo.reqForNext}`}</span>
                    </div>
                </div>
            `;

            const titleBtn = document.createElement("button");
            titleBtn.disabled = !isUnlocked;
            titleBtn.className = !isUnlocked
                ? "w-full py-1 rounded-lg bg-black/50 border border-gray-800 text-[10px] font-bold text-gray-600 cursor-not-allowed"
                : isEquipped
                    ? "w-full py-1 rounded-lg bg-amber-500 text-black text-[10px] font-black tracking-wider cursor-pointer"
                    : "w-full py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/30 border border-amber-500/40 text-[10px] font-bold text-amber-300 cursor-pointer transition-all";
            titleBtn.innerText = !isUnlocked ? "LOCKED (LV.1)" : (isEquipped ? "EQUIPPED ✓" : "EQUIP TITLE");

            if (isUnlocked) {
                titleBtn.addEventListener("click", () => {
                    playerProfile.equippedTitle = isEquipped ? "" : cfg.title;
                    savePlayerProfile();
                    if (world.player) world.player.name = getFormattedPlayerTag();
                    syncStartScreenProfileUI();
                    renderAchievementHall();
                });
            }

            card.appendChild(titleBtn);
            masteryContainer.appendChild(card);
        }
    }
}
