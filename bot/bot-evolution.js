/* ==========================================================================
   DOOM-ONLY CROSS-GAME EVOLUTIONARY BOT BRAIN (SYSTEM 1)
   3-Layer Symmetric Architecture (Supplements Base Third-System AI):
   1. Team Calling (Macro): T Execute Calls + CT Defensive Calls + Enemy Counter-Learning
   2. Specialists & Situations: 4 Shared Role Pools (Both Sides, Side-Aware Fitness)
      + CT Defuse Category + T Plant Timing/Fake + T Anti-Defuse/Smoke-Sweep
      + Post-Plant / Retake / Smoke Survival
   3. Individual Play: Range Micro + Emergent Rules + Reload Timing + Spatial Spots
   Paired with Silent Self-Reflection (System 2)
   ========================================================================== */
   import {
    world,
    matchState,
    c4State,
    getDifficultyConfig,
    rnd,
    APOCALYPSE_ABILITIES,
    TITLE_ABILITY_MAP,
    apocalypseState,
    isApocalypseMode,
    registerGoldApexResolver
} from '../state.js';
import { MAP, T_STRATEGIES, CT_STRATEGIES, isInsideExpandedSite } from '../js-map-physics/dedust2map.js';
import { checkWallCollision, getMapLineOfSight, isInsideSmoke } from '../js-map-physics/map-physics.js';
import { WEAPONS } from '../combat-match/weapon-behavior.js';
import {
    getReflectionCount,
    onReflectionNewRound,
    recordReflectionDeath,
    runRoundSelfReflection,
    getReflectionDirectives as getRawReflectionDirectives
} from './bot-reflection.js';

const STORAGE_KEY = 'cs2d_doom_evolution_v2';
const MACRO_CAP = 10;          // 10 T + 10 CT = 20 total (12 evolved + 8 seeds)
const POST_PLANT_CAP = 6;      // 6 post-plant T genomes (4 evolved + 2 seeds)
const RETAKE_CAP = 6;          // 6 retake CT genomes (4 evolved + 2 seeds — exact 3x2 gene space)
const SMOKE_SURVIVAL_CAP = 8;  // 8 smoke-survival genomes (6 evolved + 2 seeds)
const MICRO_CAP = 12;          // 12 per engagement range = 48 total (40 evolved + 8 seeds)
const MICRO_BUCKETS = ['CLOSE', 'MID', 'LONG', 'SUPER'];
const EMERGENT_RULE_CAP = 19;  // 19 total (16 evolved + 3 seeds)
const CT_DEFUSE_CAP = 12;      // 12 CT-only defuse genomes (10 evolved + 2 seeds)
const T_PLANT_CAP = 4;         // 4 T-only plant timing & fake-plant genomes (2 evolved + 2 seeds)
const T_ANTIDEFUSE_CAP = 8;    // 8 T-only anti-defuse & smoke-spray genomes (6 evolved + 2 seeds)
const PREFIRE_PROBE_CAP = 8;   // 8 suspicion pre-fire & hot-angle probe genomes (6 evolved + 2 seeds)
const SMOKE_PUNISH_CAP = 8;    // 8 smoke-spark containment & punish genomes (6 evolved + 2 seeds)
const SMOKE_BLIND_CAP = 8;     // 8 inside-smoke hit/step blind-spray genomes (6 evolved + 2 seeds)
const ROLE_CAP = 6;            // 6 per role (ENTRY, SUPPORT, ANCHOR, AWPER) = 24 total (16 evolved + 8 seeds)
const SEED_BASELINE = 45;
const MAX_ACTIVE_MUTATIONS = (
    (MACRO_CAP * 2) +
    POST_PLANT_CAP +
    RETAKE_CAP +
    SMOKE_SURVIVAL_CAP +
    (MICRO_CAP * 4) +
    EMERGENT_RULE_CAP +
    CT_DEFUSE_CAP +
    T_PLANT_CAP +
    T_ANTIDEFUSE_CAP +
    PREFIRE_PROBE_CAP +
    SMOKE_PUNISH_CAP +
    SMOKE_BLIND_CAP +
    (ROLE_CAP * 4)
) - SEED_BASELINE; // 134 (179 total - 45 seeds)
const SPATIAL_SPOT_BUCKET_CAP = 8; // 8 per (side, phase) = 32 max (CT/T x PRE_PLANT/POST_PLANT never starve each other)
const PROBATION_TRIALS = 2;
const MICRO_PROBATION_TRIALS = 2;
const GOLD_PROBATION_TRIALS = 5;
const ELITE_COUNT = 2;

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];

const isMidOrCTHalfStrat = (k) => {
    const st = T_STRATEGIES?.[k];
    if (!st) return true;
    const pts = [...(st.carrierRoute || []), ...(st.supportRoute || [])];
    return pts.some(pt =>
        (pt.x >= 1180 && pt.y >= 740 && pt.y <= 1450) ||
        (pt.x >= 2120 && pt.y >= 460 && pt.y <= 1450)
    );
};
const VALID_T_STRATS = () => Object.keys(T_STRATEGIES || {});
const VALID_CT_STRATS = () => Object.keys(CT_STRATEGIES || {});
const PEEK_STYLES = ['JIGGLE_INFO', 'SHOULDER_BAIT', 'SLICE_BURST', 'WIDE_SWING'];
const SMOKE_BAIT_MODES = ['HIDE_IN_SMOKE', 'DECOY_OUTSIDE', 'EVAC_ON_ALLY_DEATH'];
const T_SMOKE_BREAK_STYLES = ['FLASH_POP_SPLIT', 'FAST_SWARM_BREAK', 'INSTANT_PIVOT'];
const SMOKE_HE_OFFSET_MODES = ['DIRECT', 'EXIT_LEAD'];
const SMOKE_MOLLY_RIM_MODES = ['CUTOFF_RETREAT', 'BLOCK_PUSH'];
const SMOKE_SHOOT_ACTIONS = ['SPRAY_SPARK', 'HOLD_EDGE_SILENT', 'UTILITY_THEN_HOLD'];
const SMOKE_HIT_REACTION_MODES = ['SILENT_EVADE_COVER', 'STRAFE_RETURN_BURST', 'COUNTER_PUSH_OUT', 'LATERAL_REANCHOR'];

const T_CALL_STYLES = ['FLASH_FLOOD', 'SYNC_PINCER', 'MID_SPLIT', 'FAKE_AND_HIT', 'LURK_SPLIT', 'DEFAULT_HOLD'];
const T_SUPPORT_SPACINGS = ['TIGHT_TRADE', 'UTIL_TRAIL', 'LATE_FLANK'];
const CT_FORMATIONS = ['BALANCED', 'STACK_A', 'STACK_B', 'MID_CRUNCH', 'HEAVY_A_NO_MID', 'HEAVY_B_NO_MID'];
const CT_ROTATE_MODES = ['FAST_ROTATE', 'STANDARD', 'ANCHOR_LOCK'];
const CT_COVER_TIMINGS = ['EARLY_AUDIO_CHEAT', 'CONTACT_COLLAPSE', 'MULTI_CONFIRM'];
const CT_COVER_STYLES = ['DEEP_CROSSFIRE', 'CHOKE_UTIL_PINCH', 'BACKSTAB_WRAP'];
const CT_POSTURES = ['PASSIVE_HOLD', 'EARLY_UTILITY', 'INFO_PUSH'];
const CT_RETAKE_TEMPOS = ['SYNC_PINCER', 'BAIT_THEN_FLANK', 'FAST_FLOOD'];
const ROLE_KEYS = ['ENTRY', 'SUPPORT', 'ANCHOR', 'AWPER'];

const CONDITION_VOCAB = [
    'LOW_HP', 'HIGH_HP', 'CLOSE_RANGE', 'MID_RANGE', 'LONG_RANGE', 'SUPER_RANGE',
    'SMG', 'RIFLE', 'PISTOL', 'LOW_AMMO', 'BOMB_PLANTED',
    'IN_SMOKE', 'NEAR_SMOKE', 'ALLY_DIED_RECENTLY', 'OUTNUMBERED',
    'MAN_ADVANTAGE', 'LATE_CLOCK', 'EARLY_CLOCK', 'BLIND_TAGGED', 'HEARD_CLOSE_SOUND',
    'ALLY_SIXTH_UNSPOTTED', 'ALLY_SIXTH_KNOWN', 'ENEMY_SIXTH_ACTIVE',
    'SELF_ADRENALINE_ACTIVE', 'ENEMY_ADRENALINE_ACTIVE',
    'ALLY_CLONE_ACTIVE', 'ENEMY_CLONE_SUSPECTED',
    'SELF_HUNTER_ACTIVE', 'ENEMY_HUNTER_ACTIVE',
    'ENEMY_PRIME_UTIL_THREAT'
];

const ACTION_VOCAB = [
    'WIDE_SWING', 'JIGGLE_BAIT', 'SILENT_HOLD', 'PUSH_SMOKE',
    'KITE_COVER', 'CROUCH_SPRAY', 'SHORT_BURST', 'FAST_PIVOT',
    'PREFIRE_PROBE',
    'SHIFT_FAST_SWING', 'SNEAKY_AMBUSH', 'PREAIM_CHOKE_FIRE', 'UTILITY_FLUSH_COUNTER',
    'ADRENALINE_FERRARI_SWING', 'ADRENALINE_FLANK_BURST',
    'CLONE_BAIT_TRADE', 'CLONE_TRIGGER_DISCIPLINE',
    'HUNTER_INSTANT_COMMIT', 'HUNTER_BAIT_TUCK',
    'PRIME_WIDE_DISPERSE'
];

// Mutually exclusive groups prevent impossible emergent rules like LOW_HP + HIGH_HP
const CONDITION_GROUP = {
    LOW_HP: 'HP', HIGH_HP: 'HP',
    CLOSE_RANGE: 'RANGE', MID_RANGE: 'RANGE', LONG_RANGE: 'RANGE', SUPER_RANGE: 'RANGE',
    SMG: 'WEP', RIFLE: 'WEP', PISTOL: 'WEP',
    IN_SMOKE: 'SMOKE', NEAR_SMOKE: 'SMOKE',
    OUTNUMBERED: 'NUM', MAN_ADVANTAGE: 'NUM',
    EARLY_CLOCK: 'CLK', LATE_CLOCK: 'CLK',
    ALLY_SIXTH_UNSPOTTED: 'ALLY_SIXTH', ALLY_SIXTH_KNOWN: 'ALLY_SIXTH'
};

export function isEvolutionActive() {
    return world.gameMode !== 'PRACTICE' && Boolean(getDifficultyConfig().allowEvolution);
}

export function getReflectionDirectives() {
    if (!isEvolutionActive()) return null;
    return getRawReflectionDirectives();
}

/* ==========================================================================
   LIVE DNA HEAD POP-UP VFX (FOLLOWS BOT CHARACTER; VISIBILITY-GATED BY RENDERER)
   ========================================================================== */
const MUTATION_POPUP_DURATION = 2.35;
const MUTATION_POPUP_COOLDOWN = 2.60;

function isEvolvedMutation(gene) {
    return Boolean(gene && (gene.parentId || gene.createdRound !== undefined));
}

function getNowSec() {
    return (typeof performance !== 'undefined' && performance.now)
        ? performance.now() / 1000
        : (world.gameTime || 0);
}

export function triggerBotMutationPopup(bot, accent = 'GEN', kind = 'ACTIVATED', dedupeKey = null, priority = null) {
    if (!isEvolutionActive() || !bot || !bot.isBot || bot.isDead) return;
    const nowSec = getNowSec();
    const curRound = matchState.roundNumber || 1;

    if (!bot._evoPopupSeen || bot._evoPopupSeenRound !== curRound) {
        bot._evoPopupSeen = new Set();
        bot._evoPopupSeenRound = curRound;
    }

    if (dedupeKey) {
        if (bot._evoPopupSeen.has(dedupeKey)) return;
        bot._evoPopupSeen.add(dedupeKey);
    }

    const effPriority = priority ?? (accent === 'T' || accent === 'CT' ? 3 : 1);
    const activePop = bot._mutationPopup;
    const activeAge = activePop ? (nowSec - activePop.startTime) : Infinity;

    // Never let a lower-priority GEN badge clobber a side-specific (T/CT) or Role badge from the same ROUND_END tick
    if (activePop && activeAge >= 0 && activeAge < 0.45 && effPriority < (activePop.priority || 1)) {
        return;
    }

    // Throttle per bot so overlapping activations don't spam; fresh GENERATED mutations can preempt
    const lastPop = bot._evoLastPopupAt || -99;
    if (kind !== 'GENERATED' && (nowSec - lastPop) < MUTATION_POPUP_COOLDOWN) return;

    bot._evoLastPopupAt = nowSec;
    bot._mutationPopup = {
        startTime: nowSec,
        duration: MUTATION_POPUP_DURATION,
        accent, // 'T' | 'CT' | 'GEN'
        kind,   // 'GENERATED' | 'ACTIVATED'
        priority: effPriority
    };
}

function triggerTeamMutationPopup(team, accent = null, kind = 'GENERATED', dedupeKey = null) {
    if (!isEvolutionActive()) return;
    const list = team === 'CT'
        ? (world.livingCT || [])
        : (team === 'T' ? (world.livingT || []) : [...(world.livingT || []), ...(world.livingCT || [])]);
    const resolvedAccent = accent || (team === 'T' ? 'T' : (team === 'CT' ? 'CT' : 'GEN'));
    const prio = (resolvedAccent === 'T' || resolvedAccent === 'CT') ? 3 : 1;
    for (let i = 0; i < list.length; i++) {
        const b = list[i];
        if (b && b.isBot && !b.isDead) {
            triggerBotMutationPopup(b, resolvedAccent, kind, dedupeKey, prio);
        }
    }
}

function triggerRoleMutationPopup(roleKey, kind = 'GENERATED', dedupeKey = null) {
    if (!isEvolutionActive()) return;
    const all = [...(world.livingT || []), ...(world.livingCT || [])];
    for (let i = 0; i < all.length; i++) {
        const b = all[i];
        if (b && b.isBot && !b.isDead && b.archetype === roleKey) {
            triggerBotMutationPopup(b, 'GEN', kind, dedupeKey, 2);
        }
    }
}

// Per-round deterministic-for-this-round roll helper so per-bot probability latches reset cleanly every round
export function getBotRoundRoll(bot, key) {
    if (!bot) return rnd();
    const curRound = matchState.roundNumber || 1;
    if (!bot._evoRoundRolls || bot._evoRoundRollsRound !== curRound) {
        bot._evoRoundRolls = {};
        bot._evoRoundRollsRound = curRound;
    }
    if (bot._evoRoundRolls[key] === undefined) {
        bot._evoRoundRolls[key] = rnd();
    }
    return bot._evoRoundRolls[key];
}

export function renderBotMutationPopup(ctx, char) {
    if (!ctx || !char || char.isDead || !char._mutationPopup) return;
    const pop = char._mutationPopup;
    const nowSec = getNowSec();
    const el = nowSec - pop.startTime;
    const dur = pop.duration || MUTATION_POPUP_DURATION;

    if (!Number.isFinite(char.x) || !Number.isFinite(char.y) || !Number.isFinite(el) || !Number.isFinite(dur) || dur <= 0) {
        char._mutationPopup = null;
        return;
    }

    if (el < 0 || el >= dur) {
        if (el >= dur) char._mutationPopup = null;
        return;
    }

    const clamp01 = (v) => (v < 0 ? 0 : (v > 1 ? 1 : v));
    const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
    const easeInCubic = (t) => t * t * t;
    const easeOutBackSoft = (t) => {
        const c1 = 1.45;
        const c3 = c1 + 1;
        return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
    };

    const enterT = clamp01(el / 0.28);
    const holdEnd = dur - 0.38;
    const exitT = el > holdEnd ? easeInCubic(clamp01((el - holdEnd) / 0.38)) : 0;
    const alpha = clamp01(el / 0.12) * (1 - exitT);
    if (alpha <= 0.01) return;

    const scale = el < 0.28
        ? (0.45 + 0.55 * easeOutBackSoft(enterT))
        : (1.0 - 0.08 * exitT);
    const lift = easeOutCubic(enterT) * 18;
    const hover = el >= 0.28 ? Math.sin((el - 0.28) * 4.2) * 1.6 : 0;
    const cx = char.x;
    const cy = char.y - (42 + lift) + hover - exitT * 8;

    // Color palette matched to DOOM fuchsia + T/CT side accent
    const isT = pop.accent === 'T';
    const isCT = pop.accent === 'CT';
    const borderCol = isT
        ? 'rgba(251, 113, 133, 0.92)'
        : (isCT ? 'rgba(56, 189, 248, 0.92)' : 'rgba(232, 121, 249, 0.94)');
    const glowInner = isT
        ? 'rgba(244, 63, 94, 0.36)'
        : (isCT ? 'rgba(56, 189, 248, 0.36)' : 'rgba(217, 70, 239, 0.40)');
    const barEndCol = isT ? '#fbbf24' : (isCT ? '#38bdf8' : '#f0abfc');

    ctx.save();
    ctx.globalAlpha = (ctx.globalAlpha ?? 1) * alpha;

    // 1. Expanding arrival ring pulse (0.00s -> 0.45s, banner-style pop cue)
    if (el < 0.45) {
        const rt = el / 0.45;
        const ringR = 10 + easeOutCubic(rt) * 18;
        ctx.strokeStyle = isT
            ? `rgba(251, 113, 133, ${((1 - rt) * 0.78).toFixed(3)})`
            : (isCT
                ? `rgba(56, 189, 248, ${((1 - rt) * 0.78).toFixed(3)})`
                : `rgba(232, 121, 249, ${((1 - rt) * 0.82).toFixed(3)})`);
        ctx.lineWidth = 1.8 * (1 - rt * 0.5);
        ctx.beginPath();
        ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
        ctx.stroke();
    }

    // 2. Soft radial backlight behind emblem (zero shadowBlur for high FPS)
    const auraR = 20 * scale;
    const auraGrad = ctx.createRadialGradient(cx, cy, 2, cx, cy, auraR);
    auraGrad.addColorStop(0.0, glowInner);
    auraGrad.addColorStop(0.65, 'rgba(192, 38, 211, 0.16)');
    auraGrad.addColorStop(1.0, 'rgba(192, 38, 211, 0)');
    ctx.fillStyle = auraGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, auraR, 0, Math.PI * 2);
    ctx.fill();

    // 3. Compact Banner-Style Floating DNA Card
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);

    const W = 28;
    const H = 26;
    const x0 = -W * 0.5;
    const y0 = -H * 0.5;

    const bgGrad = ctx.createLinearGradient(x0, y0, x0 + W, y0 + H);
    bgGrad.addColorStop(0.0, 'rgba(30, 8, 46, 0.92)');
    bgGrad.addColorStop(1.0, 'rgba(12, 10, 24, 0.94)');
    ctx.fillStyle = bgGrad;
    ctx.strokeStyle = borderCol;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x0, y0, W, H, 6);
    else ctx.rect(x0, y0, W, H);
    ctx.fill();
    ctx.stroke();

    // Lobby DNA Logo centered cleanly
    ctx.font = "15px 'Apple Color Emoji', 'Segoe UI Emoji', 'Noto Color Emoji', sans-serif";
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';
    ctx.fillText('🧬', 0, -0.5);

    // Animated bottom accent bar (shrinks smoothly across hold window like kill banners)
    const barFrac = clamp01(1 - el / holdEnd);
    if (barFrac > 0.02) {
        const barW = Math.round((W - 6) * barFrac);
        const barGrad = ctx.createLinearGradient(x0 + 3, 0, x0 + 3 + (W - 6), 0);
        barGrad.addColorStop(0.0, '#d946ef');
        barGrad.addColorStop(1.0, barEndCol);
        ctx.fillStyle = barGrad;
        ctx.fillRect(x0 + 3, y0 + H - 3, barW, 2);
    }

    ctx.restore();
}


function getRangeBucket(dist) {
    if (dist < 200) return 'CLOSE';
    if (dist <= 450) return 'MID';
    if (dist <= 580) return 'LONG';
    return 'SUPER';
}
function getBuyTier(team) {
    const roster = [world.player, ...(world.bots || [])].filter(e => e && e.team === team);
    if (roster.length === 0) return 'FULL';
    let totalPower = 0;
    for (let i = 0; i < roster.length; i++) {
        const b = roster[i];
        const pWep = b.primaryKey ? WEAPONS[b.primaryKey] : null;
        const gearVal = (pWep?.price || 0) + (b.armor > 0 ? 650 : 0);
        // Count buying power (cash + kept gear) so assignBotArchetypes reads the true buy tier before shopping
        totalPower += Math.max(gearVal, (b.money || 0) + (pWep ? gearVal * 0.5 : 0));
    }
    const avg = totalPower / roster.length;
    if (avg < 1800) return 'ECO';
    if (avg < 3300) return 'FORCE';
    return 'FULL';
}

function makeDefaultPurposeScores() {
    const makeTeam = () => ({
        BLOCK_VISION: { SMOKE: 0.55, FLASH: 0.50 },
        ZONE_OUT:     { MOLOTOV: 0.55, HEGRENADE: 0.50 }
    });
    return { CT: makeTeam(), T: makeTeam() };
}

function makeDefaultRoles() {
    return {
        ENTRY: [
            { id: 'R_ENT_1', role: 'ENTRY', commitBias: 0.78, swingBonus: 10, burstDelta: 1, smokePushBias: 0.72, utilLeadBias: 0.35, blockVisionPref: 'FLASH', zoneOutPref: 'MOLOTOV', trials: 0, fitness: 0.52, lastUsedRound: -99, note: 'Seed: Space-Maker Entry' },
            { id: 'R_ENT_2', role: 'ENTRY', commitBias: 0.55, swingBonus: 4, burstDelta: 0, smokePushBias: 0.48, utilLeadBias: 0.55, blockVisionPref: 'SMOKE', zoneOutPref: 'HEGRENADE', trials: 0, fitness: 0.50, lastUsedRound: -99, note: 'Seed: Measured Trade Entry' }
        ],
        SUPPORT: [
            { id: 'R_SUP_1', role: 'SUPPORT', commitBias: 0.45, utilTimingShift: -0.9, utilLeadBias: 0.85, tradeDiscipline: 0.82, lurkBias: 0.25, blockVisionPref: 'FLASH', zoneOutPref: 'MOLOTOV', trials: 0, fitness: 0.52, lastUsedRound: -99, note: 'Seed: Flash & Refrag Support' },
            { id: 'R_SUP_2', role: 'SUPPORT', commitBias: 0.38, utilTimingShift: 0.4, utilLeadBias: 0.72, tradeDiscipline: 0.70, lurkBias: 0.55, blockVisionPref: 'SMOKE', zoneOutPref: 'HEGRENADE', trials: 0, fitness: 0.50, lastUsedRound: -99, note: 'Seed: Late-Utility Lurk Support' }
        ],
        ANCHOR: [
            { id: 'R_ANC_1', role: 'ANCHOR', commitBias: 0.30, stallBias: 0.80, repositionDelta: 1.5, suppressVsKite: 0.45, lurkBias: 0.40, blockVisionPref: 'SMOKE', zoneOutPref: 'MOLOTOV', trials: 0, fitness: 0.52, lastUsedRound: -99, note: 'Seed: Patient Stall Anchor' },
            { id: 'R_ANC_2', role: 'ANCHOR', commitBias: 0.42, stallBias: 0.60, repositionDelta: -1.2, suppressVsKite: 0.72, lurkBias: 0.25, blockVisionPref: 'FLASH', zoneOutPref: 'HEGRENADE', trials: 0, fitness: 0.50, lastUsedRound: -99, note: 'Seed: Active Crossfire Anchor' }
        ],
        AWPER: [
            {
                id: 'R_AWP_1', role: 'AWPER',
                holdPatience: 0.78, postKillShiftBias: 0.75, standoffAggro: 0.45, commitBias: 0.30,
                unscopeCloseDist: 245, pistolSwitchDist: 145, preScopeRange: 145, scopeZoomPref: 1, cornerHoldSec: 1.25,
                trials: 0, fitness: 0.52, lastUsedRound: -99, note: 'Seed: Pick & Reposition AWP'
            },
            {
                id: 'R_AWP_2', role: 'AWPER',
                holdPatience: 0.55, postKillShiftBias: 0.45, standoffAggro: 0.72, commitBias: 0.48,
                unscopeCloseDist: 215, pistolSwitchDist: 0, preScopeRange: 130, scopeZoomPref: 2, cornerHoldSec: 0.85,
                trials: 0, fitness: 0.50, lastUsedRound: -99, note: 'Seed: Aggressive Mid-Angle AWP'
            }
        ]
    };
}

function makeDefaultEnemyMacroProfile() {
    return {
        T: { siteABias: 0.50, siteBBias: 0.50, rushRate: 0.35, splitRate: 0.35, fakeRate: 0.15, samples: 0 },
        CT: { siteABias: 0.50, siteBBias: 0.50, stackRate: 0.25, fastRotateRate: 0.40, infoPushRate: 0.25, samples: 0 }
    };
}

function makeDefaultCTDefuse() {
    return [
        {
            id: 'CTD_1',
            farEnemyMarginSec: 0.55,
            minCoverAllies: 1,
            coveredStickEnemyDist: 175,
            fakeBaitRange: 340,
            fakeCountCap: 1,
            stickProgressThreshold: 0.65,
            stickMinHp: 55,
            trials: 0,
            fitness: 0.52,
            lastUsedRound: -99,
            note: 'Seed: Balanced Cover-Stick / 1-Fake'
        },
        {
            id: 'CTD_2',
            farEnemyMarginSec: 0.25,
            minCoverAllies: 1,
            coveredStickEnemyDist: 145,
            fakeBaitRange: 280,
            fakeCountCap: 0,
            stickProgressThreshold: 0.55,
            stickMinHp: 45,
            trials: 0,
            fitness: 0.50,
            lastUsedRound: -99,
            note: 'Seed: Bold Stick on Cover/Far'
        }
    ];
}

function makeDefaultTPlant() {
    return [
        {
            id: 'TPL_1',
            minCoverAllies: 1,
            safeEnemyDist: 215,
            smokeBeforePlantBias: 0.50,
            fakePlantChance: 0.15,
            fakeBaitHoldSec: 1.15,
            fakeTriggerRange: 480,
            trials: 0,
            fitness: 0.52,
            lastUsedRound: -99,
            note: 'Seed: Natural Stick + 15% Fake-Plant'
        },
        {
            id: 'TPL_2',
            minCoverAllies: 1,
            safeEnemyDist: 235,
            smokeBeforePlantBias: 0.60,
            fakePlantChance: 0.25,
            fakeBaitHoldSec: 1.35,
            fakeTriggerRange: 540,
            trials: 0,
            fitness: 0.50,
            lastUsedRound: -99,
            note: 'Seed: Smoke-Plant + 25% Fake Bait'
        }
    ];
}

function makeDefaultTAntiDefuse() {
    return [
        {
            id: 'TAD_1',
            peekDelaySec: 0.45,
            scarePeekChance: 0.45,
            scareHoldSec: 0.34,
            smokeSweepRadius: 42,
            smokeEdgeBias: 0.45,
            smokeBurstShots: 5,
            smokePauseSec: 0.65,
            trials: 0,
            fitness: 0.52,
            lastUsedRound: -99,
            note: 'Seed: Balanced Anti-Fake + Rim Sweep'
        },
        {
            id: 'TAD_2',
            peekDelaySec: 1.25,
            scarePeekChance: 0.72,
            scareHoldSec: 0.28,
            smokeSweepRadius: 62,
            smokeEdgeBias: 0.75,
            smokeBurstShots: 6,
            smokePauseSec: 0.50,
            trials: 0,
            fitness: 0.50,
            lastUsedRound: -99,
            note: 'Seed: Scare-Peek + Wide Smoke Sweep'
        }
    ];
}

function makeDefaultPrefireProbe() {
    return [
        {
            id: 'PFP_1',
            minHotCount: 2,
            prefireChance: 0.48,
            burstShots: 2,
            probeCooldownSec: 2.0,
            minClipRatio: 0.42,
            probeRange: 470,
            soundProbeBias: 0.45,
            trials: 0,
            fitness: 0.52,
            lastUsedRound: -99,
            note: 'Seed: Disciplined Hot-Angle 2-Tap'
        },
        {
            id: 'PFP_2',
            minHotCount: 1,
            prefireChance: 0.72,
            burstShots: 3,
            probeCooldownSec: 1.5,
            minClipRatio: 0.34,
            probeRange: 680,
            soundProbeBias: 0.68,
            trials: 0,
            fitness: 0.50,
            lastUsedRound: -99,
            note: 'Seed: Aggressive Suspect Pre-Fire'
        }
    ];
}

function makeDefaultSmokePunish() {
    return [
        {
            id: 'SPU_1',
            minShotsToCommit: 1,
            throwDelaySec: 0.22,
            heOffsetBias: 'EXIT_LEAD',
            mollyRimMode: 'CUTOFF_RETREAT',
            shootAction: 'SPRAY_SPARK',
            sprayBurstShots: 14,
            spraySpreadRad: 0.12,
            trials: 0,
            fitness: 0.52,
            lastUsedRound: -99,
            note: 'Seed: Smoke-Molotov + Sustained Spray'
        },
        {
            id: 'SPU_2',
            minShotsToCommit: 2,
            throwDelaySec: 0.45,
            heOffsetBias: 'DIRECT',
            mollyRimMode: 'BLOCK_PUSH',
            shootAction: 'UTILITY_THEN_HOLD',
            sprayBurstShots: 10,
            spraySpreadRad: 0.10,
            trials: 0,
            fitness: 0.50,
            lastUsedRound: -99,
            note: 'Seed: Free-Info Utility + Safe Hold'
        }
    ];
}

function makeDefaultSmokeBlindSpray() {
    return [
        {
            id: 'SBS_1',
            smokeBlindFanRad: 0.28,
            smokeBlindLeadBias: 0.14,
            smokeStepTestCooldown: 0.55,
            smokeFollowupSec: 1.15,
            smokeStepMaxDist: 320,
            smokeStepWaitSec: 0.28,
            smokeNoShootRiskBias: 0.30,
            hitReactionMode: 'STRAFE_RETURN_BURST',
            counterMinHp: 52,
            counterMaxDist: 390,
            hitBurstShots: 4,
            trials: 0,
            fitness: 0.52,
            lastUsedRound: -99,
            note: 'Seed: Off-Axis Strafe Burst'
        },
        {
            id: 'SBS_2',
            smokeBlindFanRad: 0.20,
            smokeBlindLeadBias: 0.08,
            smokeStepTestCooldown: 0.75,
            smokeFollowupSec: 0.90,
            smokeStepMaxDist: 250,
            smokeStepWaitSec: 0.45,
            smokeNoShootRiskBias: 0.55,
            hitReactionMode: 'SILENT_EVADE_COVER',
            counterMinHp: 68,
            counterMaxDist: 300,
            hitBurstShots: 0,
            trials: 0,
            fitness: 0.50,
            lastUsedRound: -99,
            note: 'Seed: Silent Off-Axis Evade'
        }
    ];
}

function makeDefaultMacroT() {
    const tStrats = VALID_T_STRATS();
    return [
        { id: 'T_1', side: 'T', buyTier: 'FULL', callStyle: 'SYNC_PINCER',  supportSpacing: 'UTIL_TRAIL',  utilSyncBias: 0.82, stratKey: tStrats.includes('SPLIT_A_LONG_GAP_SHORT') ? 'SPLIT_A_LONG_GAP_SHORT' : (tStrats[0] || 'DIRECT_A_LONG'), syncStageSec: 2.0, utilityTimingShift: -0.6, stalematePivotSec: 5.0, splitAggression: 0.62, trials: 0, wins: 0, fitness: 0.52, lastUsedRound: -99, note: 'Call: Sync A Split' },
        { id: 'T_2', side: 'T', buyTier: 'FULL', callStyle: 'FLASH_FLOOD',  supportSpacing: 'TIGHT_TRADE', utilSyncBias: 0.88, stratKey: tStrats.includes('MAZE_MID_LANE_RUSH') ? 'MAZE_MID_LANE_RUSH' : (tStrats[1] || 'GARDEN_A_SHORT'), syncStageSec: 1.4, utilityTimingShift: -1.4, stalematePivotSec: 4.5, splitAggression: 0.85, trials: 0, wins: 0, fitness: 0.52, lastUsedRound: -99, note: 'Call: Flash Flood B' },
        { id: 'T_3', side: 'T', buyTier: 'FULL', callStyle: 'FAKE_AND_HIT', supportSpacing: 'LATE_FLANK',  utilSyncBias: 0.72, stratKey: tStrats.includes('GARDEN_A_SHORT') ? 'GARDEN_A_SHORT' : (tStrats[0] || 'DIRECT_A_LONG'), syncStageSec: 1.8, utilityTimingShift: -1.0, stalematePivotSec: 4.8, splitAggression: 0.68, trials: 0, wins: 0, fitness: 0.51, lastUsedRound: -99, note: 'Call: Fake Opp -> Hit Site' },
        { id: 'T_4', side: 'T', buyTier: 'ECO',  callStyle: 'FLASH_FLOOD',  supportSpacing: 'TIGHT_TRADE', utilSyncBias: 0.60, stratKey: tStrats.includes('MAZE_TOP_BOTTOM_PINCER') ? 'MAZE_TOP_BOTTOM_PINCER' : (tStrats[2] || 'MAZE_MID_LANE_RUSH'), syncStageSec: 1.2, utilityTimingShift: -1.5, stalematePivotSec: 4.0, splitAggression: 0.90, trials: 0, wins: 0, fitness: 0.50, lastUsedRound: -99, note: 'Call: Eco Fast Hit' }
    ];
}

function makeDefaultMacroCT() {
    const ctStrats = VALID_CT_STRATS();
    return [
        { id: 'CT_1', side: 'CT', buyTier: 'FULL', formation: 'BALANCED',   rotateDiscipline: 'STANDARD',    coverTiming: 'CONTACT_COLLAPSE',  coverStyle: 'CHOKE_UTIL_PINCH', posture: 'EARLY_UTILITY', retakeTempo: 'SYNC_PINCER',     stratKey: ctStrats[0] || 'PATROL_A', utilityTimingShift: -0.4, stalematePivotSec: 5.0, splitAggression: 0.45, trials: 0, wins: 0, fitness: 0.53, lastUsedRound: -99, note: 'Call: 2-1-2 Util-Pinch Sync' },
        { id: 'CT_2', side: 'CT', buyTier: 'FULL', formation: 'BALANCED',   rotateDiscipline: 'ANCHOR_LOCK', coverTiming: 'MULTI_CONFIRM',     coverStyle: 'DEEP_CROSSFIRE',   posture: 'PASSIVE_HOLD',  retakeTempo: 'BAIT_THEN_FLANK', stratKey: ctStrats[1] || 'PATROL_B', utilityTimingShift: -1.0, stalematePivotSec: 5.0, splitAggression: 0.60, trials: 0, wins: 0, fitness: 0.52, lastUsedRound: -99, note: 'Call: Anti-Fake Crossfire + Flank' },
        { id: 'CT_3', side: 'CT', buyTier: 'FULL', formation: 'MID_CRUNCH', rotateDiscipline: 'FAST_ROTATE', coverTiming: 'EARLY_AUDIO_CHEAT', coverStyle: 'BACKSTAB_WRAP',    posture: 'INFO_PUSH',     retakeTempo: 'FAST_FLOOD',      stratKey: ctStrats[0] || 'PATROL_A', utilityTimingShift: -0.6, stalematePivotSec: 5.0, splitAggression: 0.75, trials: 0, wins: 0, fitness: 0.51, lastUsedRound: -99, note: 'Call: 2-2-1 Cheat + Backstab Wrap' },
        { id: 'CT_4', side: 'CT', buyTier: 'ECO',  formation: 'STACK_A',    rotateDiscipline: 'FAST_ROTATE', coverTiming: 'EARLY_AUDIO_CHEAT', coverStyle: 'DEEP_CROSSFIRE',   posture: 'PASSIVE_HOLD',  retakeTempo: 'FAST_FLOOD',      stratKey: ctStrats[0] || 'PATROL_A', utilityTimingShift: 0.6,  stalematePivotSec: 5.0, splitAggression: 0.78, trials: 0, wins: 0, fitness: 0.50, lastUsedRound: -99, note: 'Call: Eco 3-Stack Crossfire' }
    ];
}

const APOCALYPSE_ABILITY_KEYS = Object.keys(APOCALYPSE_ABILITIES);
export const APOC_SITUATIONS = [
    'SITE_HOLD',
    'SITE_ATTACK',
    'RETAKE_OBJECTIVE',
    'OPEN_DUEL',
    'OUTNUMBERED_PRESSURE',
    'COUNTER_UTILITY',
    'COUNTER_ABILITY',
    'MID_ROUND_INFO'
];

export const APOC_TIMING_CATEGORIES = [
    'OPENING_CHECK',
    'ANGLE_AGGRO',
    'PRE_PLANT_EXEC',
    'POST_PLANT',
    'DEFUSE_CONTEST',
    'CLUTCH_CRISIS'
];

export const APOC_TIMING_LABELS = {
    OPENING_CHECK:  '開局偵查',
    ANGLE_AGGRO:    '架槍對槍',
    PRE_PLANT_EXEC: '進點攻防',
    POST_PLANT:     '殘局守包',
    DEFUSE_CONTEST: '拆包決戰',
    CLUTCH_CRISIS:  '危機反打'
};

export const PRIME_UTIL_TYPES = ['HEGRENADE', 'MOLOTOV', 'SMOKE', 'FLASH'];
export const PRIME_UTIL_INTENTS = {
    HEGRENADE: 'KILL',
    MOLOTOV:   'CONTROL',
    SMOKE:     'VISION_CONTROL',
    FLASH:     'ENTRY_BLIND'
};

const APOC_TIMING_PRIORS = {
    SIXTH_SENSE:     { OPENING_CHECK: 0.66, ANGLE_AGGRO: 0.48, PRE_PLANT_EXEC: 0.64, POST_PLANT: 0.62, DEFUSE_CONTEST: 0.70, CLUTCH_CRISIS: 0.56 },
    ADRENALINE:      { OPENING_CHECK: 0.36, ANGLE_AGGRO: 0.64, PRE_PLANT_EXEC: 0.66, POST_PLANT: 0.50, DEFUSE_CONTEST: 0.64, CLUTCH_CRISIS: 0.68 },
    PRIME_UTILITY:   { OPENING_CHECK: 0.54, ANGLE_AGGRO: 0.52, PRE_PLANT_EXEC: 0.68, POST_PLANT: 0.66, DEFUSE_CONTEST: 0.72, CLUTCH_CRISIS: 0.56 },
    SHADOW_CLONE:    { OPENING_CHECK: 0.58, ANGLE_AGGRO: 0.62, PRE_PLANT_EXEC: 0.60, POST_PLANT: 0.62, DEFUSE_CONTEST: 0.60, CLUTCH_CRISIS: 0.70 },
    HUNTER_INSTINCT: { OPENING_CHECK: 0.40, ANGLE_AGGRO: 0.74, PRE_PLANT_EXEC: 0.56, POST_PLANT: 0.54, DEFUSE_CONTEST: 0.66, CLUTCH_CRISIS: 0.68 }
};

const APOC_SIDES = ['CT', 'T'];

const PRIME_UTIL_DEFAULT_PRIORS = {
    CT: {
        OPENING_CHECK:  { HEGRENADE: 0.56, MOLOTOV: 0.68, SMOKE: 0.66, FLASH: 0.54 },
        ANGLE_AGGRO:    { HEGRENADE: 0.70, MOLOTOV: 0.58, SMOKE: 0.46, FLASH: 0.62 },
        PRE_PLANT_EXEC: { HEGRENADE: 0.64, MOLOTOV: 0.72, SMOKE: 0.68, FLASH: 0.58 },
        POST_PLANT:     { HEGRENADE: 0.62, MOLOTOV: 0.64, SMOKE: 0.66, FLASH: 0.68 },
        DEFUSE_CONTEST: { HEGRENADE: 0.58, MOLOTOV: 0.52, SMOKE: 0.76, FLASH: 0.62 },
        CLUTCH_CRISIS:  { HEGRENADE: 0.66, MOLOTOV: 0.58, SMOKE: 0.64, FLASH: 0.66 }
    },
    T: {
        OPENING_CHECK:  { HEGRENADE: 0.52, MOLOTOV: 0.60, SMOKE: 0.62, FLASH: 0.62 },
        ANGLE_AGGRO:    { HEGRENADE: 0.70, MOLOTOV: 0.56, SMOKE: 0.44, FLASH: 0.66 },
        PRE_PLANT_EXEC: { HEGRENADE: 0.58, MOLOTOV: 0.64, SMOKE: 0.68, FLASH: 0.72 },
        POST_PLANT:     { HEGRENADE: 0.64, MOLOTOV: 0.74, SMOKE: 0.58, FLASH: 0.46 },
        DEFUSE_CONTEST: { HEGRENADE: 0.74, MOLOTOV: 0.78, SMOKE: 0.46, FLASH: 0.52 },
        CLUTCH_CRISIS:  { HEGRENADE: 0.68, MOLOTOV: 0.62, SMOKE: 0.56, FLASH: 0.66 }
    }
};

const APOC_STANCE_CAP = 9;          // 3 seeds + 6 evolved per ability = 45 total
const APOC_SEED_BASELINE = 15;      // 5 abilities × 3 baseline seeds
const APOC_MAX_ACTIVE_MUTATIONS = (APOC_STANCE_CAP * 5) - APOC_SEED_BASELINE; // 30

const APOC_COUNTER_CAP = 6;         // 2 seeds + 4 evolved per enemy ability = 30 total
const APOC_COUNTER_SEED_BASELINE = 10; // 5 enemy abilities × 2 baseline seeds
const APOC_MAX_COUNTER_MUTATIONS = (APOC_COUNTER_CAP * 5) - APOC_COUNTER_SEED_BASELINE; // 20

const APOC_EVAL_WINDOW_SEC = 5.0;

export const APOC_UNSPOTTED_PLAYS = [
    'SHIFT_FAST_SWING',
    'SNEAKY_AMBUSH',
    'SILENT_FLANK_PINCH',
    'SURPRISE_SMOKE_PICK',
    'OVERT_FAST_PUSH'
];

const APOC_COUNTER_ABILITY_CHOICES = ['NONE', ...APOCALYPSE_ABILITY_KEYS];
const APOC_ABILITY_POLICIES = ['HOLD_ABILITY', 'COUNTER_CAST', 'CRISIS_ONLY'];

const APOC_COUNTER_VOCAB = {
    SIXTH_SENSE:     ['FALL_BACK_SAFE', 'PREAIM_CHOKE_FIRE', 'UTILITY_FLUSH_COUNTER', 'COUNTER_SWING_PRESSURE', 'EVACUATE_SMOKE_COVER', 'ANCHOR_THICK_WALL'],
    ADRENALINE:      ['KITE_SPACING', 'HOLD_CROSSFIRE_ANGLE', 'UTILITY_FLUSH_COUNTER', 'STALL_UTILITY_CHECK'],
    PRIME_UTILITY:   ['DISPERSE_WIDE', 'PUNISH_THROW_WINDOW', 'COUNTER_SMOKE_FLAME'],
    SHADOW_CLONE:    ['DISCIPLINE_WAIT_SHOT', 'BACK_OFF_DENY_BAIT', 'AGGRO_CLEAR_CLONE'],
    HUNTER_INSTINCT: ['TUCK_HARD_COVER', 'SMOKE_BREAK_LOCK', 'COMMIT_HEADSHOT_BURST']
};

const APOC_ABILITY_LABELS = {
    SIXTH_SENSE: '第六感',
    ADRENALINE: '腎上腺素',
    PRIME_UTILITY: '花樣年華',
    SHADOW_CLONE: '分身術',
    HUNTER_INSTINCT: '獵人本能'
};

const APOC_STANCE_VOCAB = {
    SIXTH_SENSE:     ['WALL_PREAIM', 'TEAM_EXECUTE', 'COUNTER_SMOKE'],
    ADRENALINE:      ['WIDE_SWING', 'DODGE_REPOSITION', 'SITE_FLOOD'],
    PRIME_UTILITY:   ['LETHAL_FLUSH', 'EXECUTE_DENIAL', 'INSTANT_COMBAT'],
    SHADOW_CLONE:    ['BAIT_CROSSFIRE', 'FLANK_DECOY', 'ESCAPE_SCREEN'],
    HUNTER_INSTINCT: ['FINISHER_BURST', 'INSTANT_PEEK', 'CLUTCH_COUNTER']
};

const APOC_DEFAULT_PRIORS = {
    SIXTH_SENSE:     { SITE_HOLD: 0.50, SITE_ATTACK: 0.64, RETAKE_OBJECTIVE: 0.68, OPEN_DUEL: 0.44, OUTNUMBERED_PRESSURE: 0.52, COUNTER_UTILITY: 0.72, COUNTER_ABILITY: 0.66, MID_ROUND_INFO: 0.56 },
    ADRENALINE:      { SITE_HOLD: 0.40, SITE_ATTACK: 0.68, RETAKE_OBJECTIVE: 0.62, OPEN_DUEL: 0.58, OUTNUMBERED_PRESSURE: 0.60, COUNTER_UTILITY: 0.64, COUNTER_ABILITY: 0.58, MID_ROUND_INFO: 0.36 },
    PRIME_UTILITY:   { SITE_HOLD: 0.58, SITE_ATTACK: 0.68, RETAKE_OBJECTIVE: 0.70, OPEN_DUEL: 0.42, OUTNUMBERED_PRESSURE: 0.52, COUNTER_UTILITY: 0.66, COUNTER_ABILITY: 0.54, MID_ROUND_INFO: 0.44 },
    SHADOW_CLONE:    { SITE_HOLD: 0.64, SITE_ATTACK: 0.58, RETAKE_OBJECTIVE: 0.62, OPEN_DUEL: 0.56, OUTNUMBERED_PRESSURE: 0.70, COUNTER_UTILITY: 0.50, COUNTER_ABILITY: 0.68, MID_ROUND_INFO: 0.46 },
    HUNTER_INSTINCT: { SITE_HOLD: 0.52, SITE_ATTACK: 0.54, RETAKE_OBJECTIVE: 0.58, OPEN_DUEL: 0.74, OUTNUMBERED_PRESSURE: 0.66, COUNTER_UTILITY: 0.30, COUNTER_ABILITY: 0.64, MID_ROUND_INFO: 0.25 }
};

function makeDefaultApocalypseTacticalBrain() {
    const matrix = {};
    for (const aKey of APOCALYPSE_ABILITY_KEYS) {
        matrix[aKey] = {};
        const priors = APOC_DEFAULT_PRIORS[aKey] || {};
        for (const sit of APOC_SITUATIONS) {
            matrix[aKey][sit] = {
                weight: priors[sit] ?? 0.50,
                trials: 0,
                lastRound: 0
            };
        }
    }

    const timingMatrix = { CT: {}, T: {} };
    const primeUtilMatrix = { CT: {}, T: {} };
    const baselineMatrix = { CT: {}, T: {} };
    const counterAbilityMatrix = { CT: {}, T: {} };
    const unspottedPlayMatrix = { CT: {}, T: {} };

    for (const side of APOC_SIDES) {
        for (const aKey of APOCALYPSE_ABILITY_KEYS) {
            timingMatrix[side][aKey] = {};
            const tPriors = APOC_TIMING_PRIORS[aKey] || {};
            for (const tCat of APOC_TIMING_CATEGORIES) {
                timingMatrix[side][aKey][tCat] = {
                    weight: tPriors[tCat] ?? 0.50,
                    trials: 0,
                    playerSamples: 0,
                    lastRound: 0
                };
            }
        }

        const sideUtilPriors = PRIME_UTIL_DEFAULT_PRIORS[side] || {};
        for (const tCat of APOC_TIMING_CATEGORIES) {
            primeUtilMatrix[side][tCat] = {};
            const uPriors = sideUtilPriors[tCat] || {};
            for (const uKey of PRIME_UTIL_TYPES) {
                primeUtilMatrix[side][tCat][uKey] = {
                    weight: uPriors[uKey] ?? 0.55,
                    intent: PRIME_UTIL_INTENTS[uKey] || 'CONTROL',
                    trials: 0,
                    lastRound: 0
                };
            }
        }

        for (const sit of APOC_SITUATIONS) {
            baselineMatrix[side][sit] = {};
            for (const tCat of APOC_TIMING_CATEGORIES) {
                baselineMatrix[side][sit][tCat] = { avgFit: 0.48, samples: 0, lastRound: 0 };
            }
        }

        for (const enemyAb of APOCALYPSE_ABILITY_KEYS) {
            counterAbilityMatrix[side][enemyAb] = {};
            for (const myAb of APOC_COUNTER_ABILITY_CHOICES) {
                const prior = myAb === 'NONE'
                    ? 0.52
                    : (enemyAb === 'SIXTH_SENSE' && (myAb === 'SIXTH_SENSE' || myAb === 'SHADOW_CLONE') ? 0.56 : 0.50);
                counterAbilityMatrix[side][enemyAb][myAb] = { weight: prior, trials: 0, playerSamples: 0, lastRound: 0 };
            }
        }

        for (const play of APOC_UNSPOTTED_PLAYS) {
            unspottedPlayMatrix[side][play] = {
                weight: play === 'SHIFT_FAST_SWING' || play === 'SNEAKY_AMBUSH' ? 0.55 : 0.50,
                trials: 0,
                playerSamples: 0,
                lastRound: 0
            };
        }
    }

    return {
        version: 5,
        totalCasts: 0,
        adaptations: 0,
        forcedMovements: 0,
        playerLearnedCasts: 0,
        baselineSamples: 0,
        totalMutations: 0,
        counterTotalEvents: 0,
        counterTotalMutations: 0,
        sixthSenseSmokeDeaths: 0,
        sixthSensePreAimDeaths: 0,
        castThreshold: 0.50,
        lastNote: '觀察天啟時機、異能與無異能基準中...',
        matrix,
        timingMatrix,
        primeUtilMatrix,
        baselineMatrix,
        counterAbilityMatrix,
        unspottedPlayMatrix,
        counterResponses: {
            SIXTH_SENSE: [
                { id: 'APCT_SS_1', enemyAbility: 'SIXTH_SENSE', tactic: 'FALL_BACK_SAFE',    abilityPolicy: 'HOLD_ABILITY', preferredCounterAbility: 'AUTO',         holdSec: 2.8, retreatBias: 0.78, coverSearchDist: 165, trials: 0, fitness: 0.55, lastUsedRound: -99 },
                { id: 'APCT_SS_2', enemyAbility: 'SIXTH_SENSE', tactic: 'PREAIM_CHOKE_FIRE', abilityPolicy: 'COUNTER_CAST', preferredCounterAbility: 'SIXTH_SENSE',  holdSec: 2.6, retreatBias: 0.25, coverSearchDist: 115, trials: 0, fitness: 0.54, lastUsedRound: -99 }
            ],
            ADRENALINE: [
                { id: 'APCT_AD_1', enemyAbility: 'ADRENALINE', tactic: 'KITE_SPACING',         abilityPolicy: 'CRISIS_ONLY',  preferredCounterAbility: 'AUTO', holdSec: 2.0, retreatBias: 0.72, coverSearchDist: 135, trials: 0, fitness: 0.54, lastUsedRound: -99 },
                { id: 'APCT_AD_2', enemyAbility: 'ADRENALINE', tactic: 'HOLD_CROSSFIRE_ANGLE', abilityPolicy: 'HOLD_ABILITY', preferredCounterAbility: 'AUTO', holdSec: 1.8, retreatBias: 0.25, coverSearchDist: 110, trials: 0, fitness: 0.53, lastUsedRound: -99 }
            ],
            PRIME_UTILITY: [
                { id: 'APCT_PU_1', enemyAbility: 'PRIME_UTILITY', tactic: 'DISPERSE_WIDE',       abilityPolicy: 'CRISIS_ONLY',  preferredCounterAbility: 'ADRENALINE', holdSec: 1.9, retreatBias: 0.80, coverSearchDist: 165, trials: 0, fitness: 0.55, lastUsedRound: -99 },
                { id: 'APCT_PU_2', enemyAbility: 'PRIME_UTILITY', tactic: 'PUNISH_THROW_WINDOW', abilityPolicy: 'HOLD_ABILITY', preferredCounterAbility: 'AUTO',       holdSec: 1.3, retreatBias: 0.15, coverSearchDist: 90,  trials: 0, fitness: 0.52, lastUsedRound: -99 }
            ],
            SHADOW_CLONE: [
                { id: 'APCT_SC_1', enemyAbility: 'SHADOW_CLONE', tactic: 'DISCIPLINE_WAIT_SHOT', abilityPolicy: 'HOLD_ABILITY', preferredCounterAbility: 'AUTO', holdSec: 2.2, retreatBias: 0.55, coverSearchDist: 125, trials: 0, fitness: 0.55, lastUsedRound: -99 },
                { id: 'APCT_SC_2', enemyAbility: 'SHADOW_CLONE', tactic: 'BACK_OFF_DENY_BAIT',   abilityPolicy: 'CRISIS_ONLY',  preferredCounterAbility: 'AUTO', holdSec: 2.5, retreatBias: 0.82, coverSearchDist: 155, trials: 0, fitness: 0.53, lastUsedRound: -99 }
            ],
            HUNTER_INSTINCT: [
                { id: 'APCT_HI_1', enemyAbility: 'HUNTER_INSTINCT', tactic: 'TUCK_HARD_COVER',  abilityPolicy: 'HOLD_ABILITY', preferredCounterAbility: 'AUTO',         holdSec: 1.15, retreatBias: 0.85, coverSearchDist: 130, trials: 0, fitness: 0.56, lastUsedRound: -99 },
                { id: 'APCT_HI_2', enemyAbility: 'HUNTER_INSTINCT', tactic: 'SMOKE_BREAK_LOCK', abilityPolicy: 'COUNTER_CAST', preferredCounterAbility: 'SHADOW_CLONE', holdSec: 1.10, retreatBias: 0.68, coverSearchDist: 150, trials: 0, fitness: 0.52, lastUsedRound: -99 }
            ]
        },
        stances: {
            SIXTH_SENSE: [
                { id: 'APST_SS_1', stance: 'WALL_PREAIM',   unspottedPlay: 'SHIFT_FAST_SWING',    preferred: ['OPEN_DUEL', 'SITE_HOLD'],              castDelaySec: 0.06, hpThreshold: 100, trials: 0, fitness: 0.54, lastUsedRound: -99 },
                { id: 'APST_SS_2', stance: 'TEAM_EXECUTE',  unspottedPlay: 'SNEAKY_AMBUSH',       preferred: ['SITE_ATTACK', 'RETAKE_OBJECTIVE'],     castDelaySec: 0.12, hpThreshold: 100, trials: 0, fitness: 0.52, lastUsedRound: -99 },
                { id: 'APST_SS_3', stance: 'COUNTER_SMOKE', unspottedPlay: 'SURPRISE_SMOKE_PICK', preferred: ['COUNTER_UTILITY', 'COUNTER_ABILITY'],  castDelaySec: 0.08, hpThreshold: 100, trials: 0, fitness: 0.54, lastUsedRound: -99 }
            ],
            ADRENALINE: [
                { id: 'APST_AD_1', stance: 'WIDE_SWING',       preferred: ['OPEN_DUEL', 'SITE_ATTACK'],            castDelaySec: 0.05, hpThreshold: 100, trials: 0, fitness: 0.54, lastUsedRound: -99 },
                { id: 'APST_AD_2', stance: 'DODGE_REPOSITION', preferred: ['OUTNUMBERED_PRESSURE', 'COUNTER_UTILITY'], castDelaySec: 0.04, hpThreshold: 80, trials: 0, fitness: 0.52, lastUsedRound: -99 },
                { id: 'APST_AD_3', stance: 'SITE_FLOOD',       preferred: ['SITE_ATTACK', 'RETAKE_OBJECTIVE'],     castDelaySec: 0.10, hpThreshold: 100, trials: 0, fitness: 0.52, lastUsedRound: -99 }
            ],
            PRIME_UTILITY: [
                { id: 'APST_PU_1', stance: 'LETHAL_FLUSH',   preferred: ['SITE_HOLD', 'RETAKE_OBJECTIVE', 'COUNTER_UTILITY'], castDelaySec: 0.04, hpThreshold: 100, trials: 0, fitness: 0.55, lastUsedRound: -99 },
                { id: 'APST_PU_2', stance: 'EXECUTE_DENIAL', preferred: ['SITE_ATTACK', 'COUNTER_ABILITY'],                   castDelaySec: 0.08, hpThreshold: 100, trials: 0, fitness: 0.53, lastUsedRound: -99 },
                { id: 'APST_PU_3', stance: 'INSTANT_COMBAT', preferred: ['OPEN_DUEL', 'OUTNUMBERED_PRESSURE'],                castDelaySec: 0.02, hpThreshold: 85,  trials: 0, fitness: 0.50, lastUsedRound: -99 }
            ],
            SHADOW_CLONE: [
                { id: 'APST_SC_1', stance: 'BAIT_CROSSFIRE', preferred: ['SITE_HOLD', 'OPEN_DUEL'],                castDelaySec: 0.06, hpThreshold: 100, trials: 0, fitness: 0.55, lastUsedRound: -99 },
                { id: 'APST_SC_2', stance: 'FLANK_DECOY',    preferred: ['SITE_ATTACK', 'RETAKE_OBJECTIVE'],       castDelaySec: 0.10, hpThreshold: 100, trials: 0, fitness: 0.53, lastUsedRound: -99 },
                { id: 'APST_SC_3', stance: 'ESCAPE_SCREEN',  preferred: ['OUTNUMBERED_PRESSURE', 'COUNTER_ABILITY'], castDelaySec: 0.04, hpThreshold: 75, trials: 0, fitness: 0.54, lastUsedRound: -99 }
            ],
            HUNTER_INSTINCT: [
                { id: 'APST_HI_1', stance: 'FINISHER_BURST', preferred: ['OPEN_DUEL', 'RETAKE_OBJECTIVE'],         castDelaySec: 0.04, hpThreshold: 100, trials: 0, fitness: 0.55, lastUsedRound: -99 },
                { id: 'APST_HI_2', stance: 'INSTANT_PEEK',   preferred: ['SITE_ATTACK', 'SITE_HOLD'],              castDelaySec: 0.06, hpThreshold: 100, trials: 0, fitness: 0.52, lastUsedRound: -99 },
                { id: 'APST_HI_3', stance: 'CLUTCH_COUNTER', preferred: ['OUTNUMBERED_PRESSURE', 'COUNTER_ABILITY'], castDelaySec: 0.02, hpThreshold: 80, trials: 0, fitness: 0.54, lastUsedRound: -99 }
            ]
        }
    };
}

function makeDefaultBrain() {
    return {
        version: 2,
        nextId: 120,
        generation: 0,
        totalMutations: 0,
        roundsProcessed: 0,
        hasReachedMaxMutations: false,
        evolutionCleans: 0,
        cleanBatchIndex: 0,
        lastAdaptationNote: 'Observing playstyle...',
        macro: {
            T: makeDefaultMacroT(),
            CT: makeDefaultMacroCT()
        },
        roles: makeDefaultRoles(),
        situational: {
            POST_PLANT_T: [
                { id: 'PP_1', smokeBaitMode: 'DECOY_OUTSIDE', repositionSec: 7.5, trials: 0, fitness: 0.52, lastUsedRound: -99, note: 'Decoy Outside' },
                { id: 'PP_2', smokeBaitMode: 'EVAC_ON_ALLY_DEATH', repositionSec: 6.0, trials: 0, fitness: 0.52, lastUsedRound: -99, note: 'Dynamic Shift' }
            ],
            RETAKE_CT: [
                { id: 'RT_1', fakeDefuseCap: 1, smokeBeforeDefuse: true, trials: 0, fitness: 0.52, lastUsedRound: -99, note: '1-Fake + Smoke' },
                { id: 'RT_2', fakeDefuseCap: 2, smokeBeforeDefuse: true, trials: 0, fitness: 0.50, lastUsedRound: -99, note: 'Double-Fake Bait' }
            ],
            SMOKE_SURVIVAL: [
                { id: 'SM_1', evacOnBlindTag: true, evacOnEliminationRead: true, smokeWaitPatience: 0.52, minClockToWait: 24, tSmokeBreakStyle: 'FLASH_POP_SPLIT', smokeDangerTolerance: 0.46, trials: 0, fitness: 0.55, lastUsedRound: -99, note: 'Flash-Pop Split Break / Smart Pivot' },
                { id: 'SM_2', evacOnBlindTag: true, evacOnEliminationRead: false, smokeWaitPatience: 0.38, minClockToWait: 26, tSmokeBreakStyle: 'INSTANT_PIVOT', smokeDangerTolerance: 0.34, trials: 0, fitness: 0.50, lastUsedRound: -99, note: 'Low-Risk Angle Switch & Pivot' }
            ]
        },
        micro: {
            CLOSE: [
                { id: 'MC_1', burstCap: 6, strafeWindow: 0.22, stopWindow: 0.18, crouchTapChance: 0.20, coverKiteBias: 0.45, peekStyle: 'WIDE_SWING', peekStepDist: 52, trials: 0, fitness: 0.50, note: 'Close Swing' },
                { id: 'MC_2', burstCap: 7, strafeWindow: 0.20, stopWindow: 0.16, crouchTapChance: 0.30, coverKiteBias: 0.65, peekStyle: 'SLICE_BURST', peekStepDist: 34, trials: 0, fitness: 0.50, note: 'Close Tight' }
            ],
            MID: [
                { id: 'MM_1', burstCap: 5, strafeWindow: 0.26, stopWindow: 0.20, crouchTapChance: 0.24, coverKiteBias: 0.70, peekStyle: 'SLICE_BURST', peekStepDist: 34, trials: 0, fitness: 0.50, note: 'Mid Burst' },
                { id: 'MM_2', burstCap: 4, strafeWindow: 0.22, stopWindow: 0.18, crouchTapChance: 0.15, coverKiteBias: 0.85, peekStyle: 'SHOULDER_BAIT', peekStepDist: 24, trials: 0, fitness: 0.50, note: 'Mid Bait & Kite' }
            ],
            LONG: [
                { id: 'ML_1', burstCap: 2, strafeWindow: 0.30, stopWindow: 0.24, crouchTapChance: 0.12, coverKiteBias: 0.88, peekStyle: 'JIGGLE_INFO', peekStepDist: 22, trials: 0, fitness: 0.50, note: 'Long 2-Tap' },
                { id: 'ML_2', burstCap: 3, strafeWindow: 0.24, stopWindow: 0.20, crouchTapChance: 0.22, coverKiteBias: 0.75, peekStyle: 'SHOULDER_BAIT', peekStepDist: 26, trials: 0, fitness: 0.50, note: 'Long Shoulder' }
            ],
            SUPER: [
                { id: 'MS_1', burstCap: 2, strafeWindow: 0.32, stopWindow: 0.26, crouchTapChance: 0.08, coverKiteBias: 0.92, peekStyle: 'JIGGLE_INFO', peekStepDist: 20, trials: 0, fitness: 0.52, note: 'Super-Range 2-Tap & Kite' },
                { id: 'MS_2', burstCap: 1, strafeWindow: 0.28, stopWindow: 0.22, crouchTapChance: 0.14, coverKiteBias: 0.86, peekStyle: 'SHOULDER_BAIT', peekStepDist: 24, trials: 0, fitness: 0.50, note: 'Super-Range 1-Tap Bait' }
            ]
        },
        emergentRules: [
            { id: 'ER_1', conditions: ['BLIND_TAGGED', 'IN_SMOKE'], action: 'PUSH_SMOKE', trials: 0, fitness: 0.55, note: 'Seed: Break Smoke on Tag' },
            { id: 'ER_2', conditions: ['LOW_HP', 'CLOSE_RANGE', 'SMG'], action: 'WIDE_SWING', trials: 0, fitness: 0.50, note: 'Seed: Low-HP SMG Swing' },
            { id: 'ER_3', conditions: ['ALLY_DIED_RECENTLY', 'BOMB_PLANTED', 'IN_SMOKE'], action: 'PUSH_SMOKE', trials: 0, fitness: 0.55, note: 'Seed: Evac Elimination Read' }
        ],
        ctDefuse: makeDefaultCTDefuse(),
        tPlant: makeDefaultTPlant(),
        tAntiDefuse: makeDefaultTAntiDefuse(),
        prefireProbe: makeDefaultPrefireProbe(),
        prefireSpotMemory: [],
        spotCounterplay: [],
        smokePunish: makeDefaultSmokePunish(),
        smokeBlindSpray: makeDefaultSmokeBlindSpray(),
        apocalypseTacticalBrain: makeDefaultApocalypseTacticalBrain(),
        reloadDiscipline: {
            safeDist: 380,
            lullTopOffRatio: 0.55,
            cautiousClipRatio: 0.30,
            preferCover: true,
            caughtReloading: 0,
            caughtDry: 0
        },
        utilityDiscipline: {
            siteAttackUtilBias: 0.74,
            siteRetakeUtilBias: 0.80,
            flashAllyBuffer: 340,
            requireCoverUnderFire: true,
            chokeSaturationBias: 1.0,
            caughtPinPulled: 0,
            teamFlashes: 0,
            highImpactThrows: 0,
            disengageStalls: 0,
            wastedThrows: 0,
            utilIntent: {
                MOLOTOV:   { engageBias: 0.65, disengageBias: 0.74 },
                HEGRENADE: { engageBias: 0.65, disengageBias: 0.70 },
                FLASH:     { engageBias: 0.72, disengageBias: 0.62 },
                SMOKE:     { engageBias: 0.60, disengageBias: 0.76 }
            },
            purposeScores: makeDefaultPurposeScores()
        },
        contactTimings: {
            CT: [],
            T: []
        },
        rearDiscipline: {
            rearCheckIntervalSec: 5.5,
            rearCheckDurSec: 0.28,
            flankSoundTurnDist: 360,
            frontLockConeDeg: 100,
            backstabs: 0,
            caughtLookingAway: 0
        },
        enemyMacroProfile: makeDefaultEnemyMacroProfile(),
        discoveredSpots: [],
        learnedUtilityLineups: [],
        playerMicroStyle: {
            CLOSE: null,
            MID: null,
            LONG: null,
            SUPER: null
        },
        playerTendencies: {
            blindSmokeKills: 0,
            preAimFastKills: 0,
            probeThenSprayKills: 0,
            eliminationReadKills: 0,
            hotAngles: []
        },
        persistentPostPlant: {
            CT_HOLD:  { A: { zones: {}, spots: [] }, B: { zones: {}, spots: [] } },
            T_RETAKE: { A: { zones: {}, spots: [] }, B: { zones: {}, spots: [] } }
        },
        persistentCTChokes: {},
        persistentPathMemory: {
            T:  { nodes: {}, prongs: {}, dangerNodes: [] },
            CT: { nodes: {}, portals: {}, dangerNodes: [] }
        },
        retakeReadyZones: {},
        recentReflections: []
    };
}

let brain = null;

function isContradictoryRule(conditions) {
    if (!Array.isArray(conditions) || conditions.length === 0) return true;
    const seenGroups = new Set();
    for (let i = 0; i < conditions.length; i++) {
        const g = CONDITION_GROUP[conditions[i]];
        if (g) {
            if (seenGroups.has(g)) return true;
            seenGroups.add(g);
        }
    }
    return false;
}

function hydrateBrainUpgrade(parsed) {
    parsed.emergentRules = (parsed.emergentRules || []).filter(r => !isContradictoryRule(r.conditions));

    if (Array.isArray(parsed.macro?.T)) {
        const safeTStrats = VALID_T_STRATS();
        parsed.macro.T.forEach((m, idx) => {
            if (!m.callStyle) m.callStyle = T_CALL_STYLES[idx % T_CALL_STYLES.length];
            if (!T_SUPPORT_SPACINGS.includes(m.supportSpacing)) m.supportSpacing = T_SUPPORT_SPACINGS[idx % T_SUPPORT_SPACINGS.length];
            if (!Number.isFinite(m.utilSyncBias)) m.utilSyncBias = 0.78;
            m.utilSyncBias = Number(clamp(m.utilSyncBias, 0.35, 0.96).toFixed(2));
            if (!Number.isFinite(m.syncStageSec)) m.syncStageSec = m.callStyle === 'SYNC_PINCER' ? 1.8 : 1.2;
            m.syncStageSec = Number(clamp(m.syncStageSec, 0.8, 2.4).toFixed(2));
            m.stalematePivotSec = Number(clamp(m.stalematePivotSec ?? 5.0, 4.8, 8.0).toFixed(2));
            if (!T_STRATEGIES?.[m.stratKey] && safeTStrats.length > 0) {
                m.stratKey = safeTStrats[idx % safeTStrats.length];
            }
        });
        if (parsed.macro.T.length > MACRO_CAP) {
            parsed.macro.T.sort((a, b) => (b.fitness || 0) - (a.fitness || 0));
            parsed.macro.T.length = MACRO_CAP;
        }
    } else {
        parsed.macro.T = makeDefaultMacroT();
    }

    if (Array.isArray(parsed.macro?.CT)) {
        parsed.macro.CT.forEach((m, idx) => {
            if (!CT_FORMATIONS.includes(m.formation)) m.formation = CT_FORMATIONS[idx % CT_FORMATIONS.length];
            if (!CT_ROTATE_MODES.includes(m.rotateDiscipline)) m.rotateDiscipline = CT_ROTATE_MODES[idx % CT_ROTATE_MODES.length];
            if (!CT_COVER_TIMINGS.includes(m.coverTiming)) {
                m.coverTiming = m.rotateDiscipline === 'FAST_ROTATE'
                    ? 'EARLY_AUDIO_CHEAT'
                    : (m.rotateDiscipline === 'ANCHOR_LOCK' ? 'MULTI_CONFIRM' : 'CONTACT_COLLAPSE');
            }
            if (!CT_COVER_STYLES.includes(m.coverStyle)) m.coverStyle = CT_COVER_STYLES[idx % CT_COVER_STYLES.length];
            if (!CT_POSTURES.includes(m.posture)) m.posture = CT_POSTURES[idx % CT_POSTURES.length];
            if (!CT_RETAKE_TEMPOS.includes(m.retakeTempo)) m.retakeTempo = CT_RETAKE_TEMPOS[idx % CT_RETAKE_TEMPOS.length];
        });
        if (parsed.macro.CT.length > MACRO_CAP) {
            parsed.macro.CT.sort((a, b) => (b.fitness || 0) - (a.fitness || 0));
            parsed.macro.CT.length = MACRO_CAP;
        }
    } else {
        parsed.macro.CT = makeDefaultMacroCT();
    }

    if (!parsed.roles || typeof parsed.roles !== 'object') {
        parsed.roles = makeDefaultRoles();
        parsed.hasReachedMaxMutations = false;
    } else {
        const defRoles = makeDefaultRoles();
        for (const rk of ROLE_KEYS) {
            if (!Array.isArray(parsed.roles[rk]) || parsed.roles[rk].length === 0) {
                parsed.roles[rk] = defRoles[rk];
                parsed.hasReachedMaxMutations = false;
            }
        }
        // Hydrate new AWPER scope/unscope timing genes onto existing saved AWPER genomes
        parsed.roles.AWPER.forEach((g, idx) => {
            if (!Number.isFinite(g.unscopeCloseDist)) g.unscopeCloseDist = idx % 2 === 0 ? 245 : 215;
            if (!Number.isFinite(g.pistolSwitchDist)) g.pistolSwitchDist = idx % 2 === 0 ? 145 : 0;
            if (!Number.isFinite(g.preScopeRange)) g.preScopeRange = idx % 2 === 0 ? 145 : 130;
            if (!Number.isFinite(g.scopeZoomPref)) g.scopeZoomPref = idx % 2 === 0 ? 1 : 2;
            if (!Number.isFinite(g.cornerHoldSec)) g.cornerHoldSec = idx % 2 === 0 ? 1.25 : 0.85;
        });
    }

    if (!Array.isArray(parsed.ctDefuse) || parsed.ctDefuse.length === 0) {
        parsed.ctDefuse = makeDefaultCTDefuse();
        parsed.hasReachedMaxMutations = false;
    }

    if (!Array.isArray(parsed.tPlant) || parsed.tPlant.length === 0) {
        parsed.tPlant = makeDefaultTPlant();
        parsed.hasReachedMaxMutations = false;
    } else {
        // Heal evolved Gold extremes so the C4 carrier plants naturally instead of fake-looping or aborting
        parsed.tPlant.forEach(p => {
            p.minCoverAllies = 1;
            p.safeEnemyDist = Math.round(clamp(p.safeEnemyDist ?? 230, 165, 240));
            p.fakePlantChance = Number(clamp(p.fakePlantChance ?? 0.20, 0.0, 0.25).toFixed(2));
            p.fakeBaitHoldSec = Number(clamp(p.fakeBaitHoldSec ?? 1.25, 0.85, 1.40).toFixed(2));
            p.smokeBeforePlantBias = Number(clamp(p.smokeBeforePlantBias ?? 0.50, 0.15, 0.60).toFixed(2));
        });
        if (parsed.tPlant.length > T_PLANT_CAP) {
            parsed.tPlant.sort((a, b) => (b.fitness || 0) - (a.fitness || 0));
            parsed.tPlant.length = T_PLANT_CAP;
        }
    }

    if (!Array.isArray(parsed.tAntiDefuse) || parsed.tAntiDefuse.length === 0) {
        parsed.tAntiDefuse = makeDefaultTAntiDefuse();
        parsed.hasReachedMaxMutations = false;
    }

    if (!Array.isArray(parsed.prefireProbe) || parsed.prefireProbe.length === 0) {
        parsed.prefireProbe = makeDefaultPrefireProbe();
        parsed.hasReachedMaxMutations = false;
    }

    if (!Array.isArray(parsed.prefireSpotMemory)) {
        parsed.prefireSpotMemory = [];
    }

    if (!Array.isArray(parsed.spotCounterplay)) {
        parsed.spotCounterplay = [];
    } else {
        parsed.spotCounterplay.forEach(sp => {
            if (sp && sp.modes && !sp.modes.MOLOTOV_ZONE) {
                sp.modes.MOLOTOV_ZONE = { trials: 0, fitness: 0.56, bestPos: null, bestRatio: 0 };
            }
        });
    }
    if (!Array.isArray(parsed.smokePunish) || parsed.smokePunish.length === 0) {
        parsed.smokePunish = makeDefaultSmokePunish();
        parsed.hasReachedMaxMutations = false;
    }
    if (!Array.isArray(parsed.smokeBlindSpray) || parsed.smokeBlindSpray.length === 0) {
        parsed.smokeBlindSpray = makeDefaultSmokeBlindSpray();
        parsed.hasReachedMaxMutations = false;
    } else {
        parsed.smokeBlindSpray.forEach((g, idx) => {
            if (!SMOKE_HIT_REACTION_MODES.includes(g.hitReactionMode)) {
                g.hitReactionMode = idx % 2 === 0 ? 'STRAFE_RETURN_BURST' : 'SILENT_EVADE_COVER';
            }
            if (!Number.isFinite(g.counterMinHp)) g.counterMinHp = idx % 2 === 0 ? 52 : 68;
            if (!Number.isFinite(g.counterMaxDist)) g.counterMaxDist = idx % 2 === 0 ? 390 : 300;
            if (!Number.isFinite(g.hitBurstShots)) {
                g.hitBurstShots = (g.hitReactionMode === 'SILENT_EVADE_COVER' || g.hitReactionMode === 'LATERAL_REANCHOR') ? 0 : 4;
            }
        });
    }
    if (!parsed.apocalypseTacticalBrain || typeof parsed.apocalypseTacticalBrain !== 'object' || !parsed.apocalypseTacticalBrain.matrix) {
        parsed.apocalypseTacticalBrain = makeDefaultApocalypseTacticalBrain();
    } else {
        const defTB = makeDefaultApocalypseTacticalBrain();
        const tb = parsed.apocalypseTacticalBrain;
        if (!Number.isFinite(tb.totalCasts)) tb.totalCasts = 0;
        if (!Number.isFinite(tb.adaptations)) tb.adaptations = 0;
        if (!Number.isFinite(tb.castThreshold)) tb.castThreshold = 0.50;
        if (typeof tb.lastNote !== 'string') tb.lastNote = defTB.lastNote;
        if (!tb.stances || typeof tb.stances !== 'object') tb.stances = defTB.stances;
        for (const aKey of APOCALYPSE_ABILITY_KEYS) {
            if (!tb.matrix[aKey]) tb.matrix[aKey] = defTB.matrix[aKey];
            for (const sit of APOC_SITUATIONS) {
                if (!tb.matrix[aKey][sit] || !Number.isFinite(tb.matrix[aKey][sit].weight)) {
                    tb.matrix[aKey][sit] = defTB.matrix[aKey][sit];
                }
            }
            if (!Array.isArray(tb.stances[aKey]) || tb.stances[aKey].length === 0) {
                tb.stances[aKey] = defTB.stances[aKey];
            } else {
                tb.stances[aKey].forEach(g => {
                    if (!Number.isFinite(g.castDelaySec)) g.castDelaySec = 0.06;
                    if (!Number.isFinite(g.hpThreshold)) g.hpThreshold = 100;
                });
            }
        }
        if (!Number.isFinite(tb.totalMutations)) tb.totalMutations = 0;
        if (!Number.isFinite(tb.forcedMovements)) tb.forcedMovements = 0;
        if (!Number.isFinite(tb.playerLearnedCasts)) tb.playerLearnedCasts = 0;
        if (!Number.isFinite(tb.counterTotalEvents)) tb.counterTotalEvents = 0;
        if (!Number.isFinite(tb.counterTotalMutations)) tb.counterTotalMutations = 0;
        if (!Number.isFinite(tb.sixthSenseSmokeDeaths)) tb.sixthSenseSmokeDeaths = 0;
        if (!Number.isFinite(tb.sixthSensePreAimDeaths)) tb.sixthSensePreAimDeaths = 0;
        if (!tb.timingMatrix || typeof tb.timingMatrix !== 'object' || !tb.timingMatrix.CT || !tb.timingMatrix.T) {
            const legacyTiming = (tb.timingMatrix && typeof tb.timingMatrix === 'object') ? tb.timingMatrix : null;
            tb.timingMatrix = defTB.timingMatrix;
            if (legacyTiming) {
                for (const side of APOC_SIDES) {
                    for (const aKey of APOCALYPSE_ABILITY_KEYS) {
                        for (const tCat of APOC_TIMING_CATEGORIES) {
                            const oldCell = legacyTiming[aKey]?.[tCat];
                            if (oldCell && (oldCell.trials || 0) > 0 && Number.isFinite(oldCell.weight)) {
                                tb.timingMatrix[side][aKey][tCat] = { ...oldCell };
                            }
                        }
                    }
                }
            }
        } else {
            for (const side of APOC_SIDES) {
                if (!tb.timingMatrix[side]) tb.timingMatrix[side] = defTB.timingMatrix[side];
                for (const aKey of APOCALYPSE_ABILITY_KEYS) {
                    if (!tb.timingMatrix[side][aKey]) tb.timingMatrix[side][aKey] = defTB.timingMatrix[side][aKey];
                    for (const tCat of APOC_TIMING_CATEGORIES) {
                        if (!tb.timingMatrix[side][aKey][tCat] || !Number.isFinite(tb.timingMatrix[side][aKey][tCat].weight)) {
                            tb.timingMatrix[side][aKey][tCat] = defTB.timingMatrix[side][aKey][tCat];
                        }
                    }
                }
            }
        }

        if (!tb.primeUtilMatrix || typeof tb.primeUtilMatrix !== 'object' || !tb.primeUtilMatrix.CT || !tb.primeUtilMatrix.T) {
            const legacyPrime = (tb.primeUtilMatrix && typeof tb.primeUtilMatrix === 'object') ? tb.primeUtilMatrix : null;
            tb.primeUtilMatrix = defTB.primeUtilMatrix;
            if (legacyPrime) {
                for (const side of APOC_SIDES) {
                    for (const tCat of APOC_TIMING_CATEGORIES) {
                        for (const uKey of PRIME_UTIL_TYPES) {
                            const oldCell = legacyPrime[tCat]?.[uKey];
                            if (oldCell && (oldCell.trials || 0) > 0 && Number.isFinite(oldCell.weight)) {
                                tb.primeUtilMatrix[side][tCat][uKey] = { ...oldCell };
                            }
                        }
                    }
                }
            }
        } else {
            for (const side of APOC_SIDES) {
                if (!tb.primeUtilMatrix[side]) tb.primeUtilMatrix[side] = defTB.primeUtilMatrix[side];
                for (const tCat of APOC_TIMING_CATEGORIES) {
                    if (!tb.primeUtilMatrix[side][tCat]) tb.primeUtilMatrix[side][tCat] = defTB.primeUtilMatrix[side][tCat];
                    for (const uKey of PRIME_UTIL_TYPES) {
                        if (!tb.primeUtilMatrix[side][tCat][uKey] || !Number.isFinite(tb.primeUtilMatrix[side][tCat][uKey].weight)) {
                            tb.primeUtilMatrix[side][tCat][uKey] = defTB.primeUtilMatrix[side][tCat][uKey];
                        }
                    }
                }
            }
        }

        if (!Number.isFinite(tb.baselineSamples)) tb.baselineSamples = 0;
        if (!tb.baselineMatrix || typeof tb.baselineMatrix !== 'object' || !tb.baselineMatrix.CT || !tb.baselineMatrix.T) {
            const legacyBase = (tb.baselineMatrix && typeof tb.baselineMatrix === 'object') ? tb.baselineMatrix : null;
            tb.baselineMatrix = defTB.baselineMatrix;
            if (legacyBase) {
                for (const side of APOC_SIDES) {
                    for (const sit of APOC_SITUATIONS) {
                        for (const tCat of APOC_TIMING_CATEGORIES) {
                            const oldCell = legacyBase[sit]?.[tCat];
                            if (oldCell && (oldCell.samples || 0) > 0 && Number.isFinite(oldCell.avgFit)) {
                                tb.baselineMatrix[side][sit][tCat] = { ...oldCell };
                            }
                        }
                    }
                }
            }
        } else {
            for (const side of APOC_SIDES) {
                if (!tb.baselineMatrix[side]) tb.baselineMatrix[side] = defTB.baselineMatrix[side];
                for (const sit of APOC_SITUATIONS) {
                    if (!tb.baselineMatrix[side][sit]) tb.baselineMatrix[side][sit] = defTB.baselineMatrix[side][sit];
                    for (const tCat of APOC_TIMING_CATEGORIES) {
                        if (!tb.baselineMatrix[side][sit][tCat] || !Number.isFinite(tb.baselineMatrix[side][sit][tCat].avgFit)) {
                            tb.baselineMatrix[side][sit][tCat] = defTB.baselineMatrix[side][sit][tCat];
                        }
                    }
                }
            }
        }
        tb.version = 5;
        for (const aKey of APOCALYPSE_ABILITY_KEYS) {
            (tb.stances?.[aKey] || []).forEach(g => {
                if (!Array.isArray(g.preferredTimings) || g.preferredTimings.length === 0) {
                    g.preferredTimings = [APOC_TIMING_CATEGORIES[0], APOC_TIMING_CATEGORIES[2]];
                }
            });
        }
        if (!tb.counterAbilityMatrix || !tb.counterAbilityMatrix.CT || !tb.counterAbilityMatrix.T) {
            tb.counterAbilityMatrix = defTB.counterAbilityMatrix;
        } else {
            for (const side of APOC_SIDES) {
                if (!tb.counterAbilityMatrix[side]) tb.counterAbilityMatrix[side] = defTB.counterAbilityMatrix[side];
                for (const enemyAb of APOCALYPSE_ABILITY_KEYS) {
                    if (!tb.counterAbilityMatrix[side][enemyAb]) tb.counterAbilityMatrix[side][enemyAb] = defTB.counterAbilityMatrix[side][enemyAb];
                    for (const myAb of APOC_COUNTER_ABILITY_CHOICES) {
                        if (!tb.counterAbilityMatrix[side][enemyAb][myAb]) {
                            tb.counterAbilityMatrix[side][enemyAb][myAb] = defTB.counterAbilityMatrix[side][enemyAb][myAb];
                        }
                    }
                }
            }
        }
        if (!tb.unspottedPlayMatrix || !tb.unspottedPlayMatrix.CT || !tb.unspottedPlayMatrix.T) {
            tb.unspottedPlayMatrix = defTB.unspottedPlayMatrix;
        } else {
            for (const side of APOC_SIDES) {
                if (!tb.unspottedPlayMatrix[side]) tb.unspottedPlayMatrix[side] = defTB.unspottedPlayMatrix[side];
                for (const play of APOC_UNSPOTTED_PLAYS) {
                    if (!tb.unspottedPlayMatrix[side][play]) {
                        tb.unspottedPlayMatrix[side][play] = defTB.unspottedPlayMatrix[side][play];
                    }
                }
            }
        }
        (tb.stances?.SIXTH_SENSE || []).forEach((g, idx) => {
            if (!APOC_UNSPOTTED_PLAYS.includes(g.unspottedPlay)) {
                g.unspottedPlay = APOC_UNSPOTTED_PLAYS[idx % APOC_UNSPOTTED_PLAYS.length];
            }
        });
        if (!tb.counterResponses || typeof tb.counterResponses !== 'object') {
            tb.counterResponses = defTB.counterResponses;
        } else {
            for (const aKey of APOCALYPSE_ABILITY_KEYS) {
                if (!Array.isArray(tb.counterResponses[aKey]) || tb.counterResponses[aKey].length === 0) {
                    tb.counterResponses[aKey] = defTB.counterResponses[aKey];
                } else {
                    tb.counterResponses[aKey].forEach((g, idx) => {
                        if (!APOC_ABILITY_POLICIES.includes(g.abilityPolicy)) {
                            g.abilityPolicy = idx % 2 === 0 ? 'HOLD_ABILITY' : 'COUNTER_CAST';
                        }
                        if (!g.preferredCounterAbility) g.preferredCounterAbility = 'AUTO';
                    });
                }
            }
        }
    }

    if (Array.isArray(parsed.situational?.SMOKE_SURVIVAL)) {
        parsed.situational.SMOKE_SURVIVAL.forEach((s, idx) => {
            const rawPatience = Number.isFinite(s.smokeWaitPatience) ? s.smokeWaitPatience : (idx % 2 === 0 ? 0.52 : 0.36);
            const rawMinClk = Number.isFinite(s.minClockToWait) ? s.minClockToWait : 26;
            s.smokeWaitPatience = Number(clamp(rawPatience, 0.15, 0.55).toFixed(2));
            s.minClockToWait = Math.round(clamp(rawMinClk, 24, 36));
            if (!T_SMOKE_BREAK_STYLES.includes(s.tSmokeBreakStyle)) {
                s.tSmokeBreakStyle = idx % 2 === 0 ? 'FLASH_POP_SPLIT' : 'INSTANT_PIVOT';
            }
            if (!Number.isFinite(s.smokeDangerTolerance)) {
                s.smokeDangerTolerance = idx % 2 === 0 ? 0.46 : 0.34;
            }
        });
    }
    if (!parsed.reloadDiscipline) {
        parsed.reloadDiscipline = {
            safeDist: 380,
            lullTopOffRatio: 0.55,
            cautiousClipRatio: 0.30,
            preferCover: true,
            caughtReloading: 0,
            caughtDry: 0
        };
    }

    if (!parsed.utilityDiscipline) {
        parsed.utilityDiscipline = {
            siteAttackUtilBias: 0.74,
            siteRetakeUtilBias: 0.80,
            flashAllyBuffer: 340,
            requireCoverUnderFire: true,
            chokeSaturationBias: 1.0,
            caughtPinPulled: 0,
            teamFlashes: 0,
            highImpactThrows: 0,
            disengageStalls: 0,
            wastedThrows: 0,
            utilIntent: {
                MOLOTOV:   { engageBias: 0.65, disengageBias: 0.74 },
                HEGRENADE: { engageBias: 0.65, disengageBias: 0.70 },
                FLASH:     { engageBias: 0.72, disengageBias: 0.62 },
                SMOKE:     { engageBias: 0.60, disengageBias: 0.76 }
            },
            purposeScores: makeDefaultPurposeScores()
        };
    } else {
        if (!Number.isFinite(parsed.utilityDiscipline.disengageStalls)) parsed.utilityDiscipline.disengageStalls = 0;
        if (!Number.isFinite(parsed.utilityDiscipline.chokeSaturationBias)) parsed.utilityDiscipline.chokeSaturationBias = 1.0;
        if (!parsed.utilityDiscipline.utilIntent) {
            parsed.utilityDiscipline.utilIntent = {
                MOLOTOV:   { engageBias: 0.65, disengageBias: 0.74 },
                HEGRENADE: { engageBias: 0.65, disengageBias: 0.70 },
                FLASH:     { engageBias: 0.72, disengageBias: 0.62 },
                SMOKE:     { engageBias: 0.60, disengageBias: 0.76 }
            };
        }
        if (!parsed.utilityDiscipline.purposeScores?.CT || !parsed.utilityDiscipline.purposeScores?.T) {
            parsed.utilityDiscipline.purposeScores = makeDefaultPurposeScores();
        }
    }

    for (const rk of ['ENTRY', 'SUPPORT', 'ANCHOR']) {
        (parsed.roles?.[rk] || []).forEach((g, idx) => {
            if (g.blockVisionPref !== 'SMOKE' && g.blockVisionPref !== 'FLASH') {
                g.blockVisionPref = idx % 2 === 0 ? 'SMOKE' : 'FLASH';
            }
            if (g.zoneOutPref !== 'MOLOTOV' && g.zoneOutPref !== 'HEGRENADE') {
                g.zoneOutPref = idx % 2 === 0 ? 'MOLOTOV' : 'HEGRENADE';
            }
        });
    }

    if (!parsed.contactTimings || !Array.isArray(parsed.contactTimings.CT) || !Array.isArray(parsed.contactTimings.T)) {
        parsed.contactTimings = { CT: [], T: [] };
    }

    if (!parsed.rearDiscipline) {
        parsed.rearDiscipline = {
            rearCheckIntervalSec: 5.5,
            rearCheckDurSec: 0.28,
            flankSoundTurnDist: 360,
            frontLockConeDeg: 100,
            backstabs: 0,
            caughtLookingAway: 0
        };
    }

    if (!parsed.enemyMacroProfile || !parsed.enemyMacroProfile.T || !parsed.enemyMacroProfile.CT) {
        parsed.enemyMacroProfile = makeDefaultEnemyMacroProfile();
    }

    if (!Number.isFinite(parsed.evolutionCleans)) {
        parsed.evolutionCleans = 0;
    } else {
        parsed.evolutionCleans = clamp(Math.floor(parsed.evolutionCleans), 0, 3);
    }

    if (!Number.isFinite(parsed.cleanBatchIndex)) {
        parsed.cleanBatchIndex = 0;
    } else {
        parsed.cleanBatchIndex = Math.max(0, Math.floor(parsed.cleanBatchIndex)) % 5;
    }

    if (!Array.isArray(parsed.learnedUtilityLineups)) {
        parsed.learnedUtilityLineups = [];
    }
    if (!parsed.persistentPostPlant || typeof parsed.persistentPostPlant !== 'object') {
        parsed.persistentPostPlant = {
            CT_HOLD:  { A: { zones: {}, spots: [] }, B: { zones: {}, spots: [] } },
            T_RETAKE: { A: { zones: {}, spots: [] }, B: { zones: {}, spots: [] } }
        };
    } else {
        for (const memKey of ['CT_HOLD', 'T_RETAKE']) {
            if (!parsed.persistentPostPlant[memKey] || typeof parsed.persistentPostPlant[memKey] !== 'object') {
                parsed.persistentPostPlant[memKey] = { A: { zones: {}, spots: [] }, B: { zones: {}, spots: [] } };
            }
            for (const sKey of ['A', 'B']) {
                const slot = parsed.persistentPostPlant[memKey][sKey];
                if (!slot || typeof slot !== 'object') {
                    parsed.persistentPostPlant[memKey][sKey] = { zones: {}, spots: [] };
                } else {
                    if (!slot.zones || typeof slot.zones !== 'object') slot.zones = {};
                    if (!Array.isArray(slot.spots)) slot.spots = [];
                }
            }
        }
    }
    if (!parsed.persistentCTChokes || typeof parsed.persistentCTChokes !== 'object') {
        parsed.persistentCTChokes = {};
    }
    if (!parsed.persistentPathMemory || typeof parsed.persistentPathMemory !== 'object') {
        parsed.persistentPathMemory = {
            T:  { nodes: {}, prongs: {}, dangerNodes: [] },
            CT: { portals: {}, dangerNodes: [] }
        };
    } else {
        if (!parsed.persistentPathMemory.T || typeof parsed.persistentPathMemory.T !== 'object') {
            parsed.persistentPathMemory.T = { nodes: {}, prongs: {}, dangerNodes: [] };
        }
        if (!parsed.persistentPathMemory.T.nodes) parsed.persistentPathMemory.T.nodes = {};
        if (!parsed.persistentPathMemory.T.prongs) parsed.persistentPathMemory.T.prongs = {};
        if (!Array.isArray(parsed.persistentPathMemory.T.dangerNodes)) parsed.persistentPathMemory.T.dangerNodes = [];

        if (!parsed.persistentPathMemory.CT || typeof parsed.persistentPathMemory.CT !== 'object') {
            parsed.persistentPathMemory.CT = { nodes: {}, portals: {}, dangerNodes: [] };
        }
        if (!parsed.persistentPathMemory.CT.nodes) parsed.persistentPathMemory.CT.nodes = {};
        if (!parsed.persistentPathMemory.CT.portals) parsed.persistentPathMemory.CT.portals = {};
        if (!Array.isArray(parsed.persistentPathMemory.CT.dangerNodes)) parsed.persistentPathMemory.CT.dangerNodes = [];
    }
    if (!parsed.retakeReadyZones || typeof parsed.retakeReadyZones !== 'object') {
        parsed.retakeReadyZones = {};
    }
    if (!parsed.micro) parsed.micro = {};
    if (!Array.isArray(parsed.micro.SUPER) || parsed.micro.SUPER.length === 0) {
        parsed.micro.SUPER = [
            { id: 'MS_1', burstCap: 2, strafeWindow: 0.32, stopWindow: 0.26, crouchTapChance: 0.08, coverKiteBias: 0.92, peekStyle: 'JIGGLE_INFO', peekStepDist: 20, trials: 0, fitness: 0.52, note: 'Super-Range 2-Tap & Kite' },
            { id: 'MS_2', burstCap: 1, strafeWindow: 0.28, stopWindow: 0.22, crouchTapChance: 0.14, coverKiteBias: 0.86, peekStyle: 'SHOULDER_BAIT', peekStepDist: 24, trials: 0, fitness: 0.50, note: 'Super-Range 1-Tap Bait' }
        ];
        parsed.hasReachedMaxMutations = false;
    }
    if (!parsed.playerMicroStyle || typeof parsed.playerMicroStyle !== 'object') {
        parsed.playerMicroStyle = { CLOSE: null, MID: null, LONG: null, SUPER: null };
    } else if (parsed.playerMicroStyle.SUPER === undefined) {
        parsed.playerMicroStyle.SUPER = null;
    }
    // Trim situational pools cleanly if upgrading from an older 12-cap save
    const sitCaps = [
        ['POST_PLANT_T', POST_PLANT_CAP],
        ['RETAKE_CT', RETAKE_CAP],
        ['SMOKE_SURVIVAL', SMOKE_SURVIVAL_CAP]
    ];
    for (const [key, cap] of sitCaps) {
        const arr = parsed.situational?.[key];
        if (Array.isArray(arr) && arr.length > cap) {
            arr.sort((a, b) => (b.fitness || 0) - (a.fitness || 0));
            arr.length = cap;
        }
    }

    // Self-heal cap latch if a pre-ascension save is actually below the current cap
    if (parsed.evolutionCleans < 3 && (countActiveMutations(parsed) - SEED_BASELINE) < MAX_ACTIVE_MUTATIONS) {
        parsed.hasReachedMaxMutations = false;
    }

    return parsed;
}

function loadBrain() {
    if (brain) return brain;
    try {
        if (typeof localStorage !== 'undefined') {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && parsed.version === 2 && parsed.macro && parsed.emergentRules) {
                    brain = hydrateBrainUpgrade(parsed);
                    return brain;
                }
            }
        }
    } catch (_) {}
    brain = makeDefaultBrain();
    return brain;
}

function saveBrain() {
    if (!brain || !isEvolutionActive()) return;
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(brain));
        }
    } catch (_) {}
}

function countActiveMutations(b) {
    let roleCount = 0;
    if (b.roles) {
        for (const rk of ROLE_KEYS) roleCount += (b.roles[rk]?.length || 0);
    }
    return (b.macro?.T?.length || 0) +
        (b.macro?.CT?.length || 0) +
        (b.situational?.POST_PLANT_T?.length || 0) +
        (b.situational?.RETAKE_CT?.length || 0) +
        (b.situational?.SMOKE_SURVIVAL?.length || 0) +
        (b.micro?.CLOSE?.length || 0) +
        (b.micro?.MID?.length || 0) +
        (b.micro?.LONG?.length || 0) +
        (b.micro?.SUPER?.length || 0) +
        (b.emergentRules?.length || 0) +
        (b.ctDefuse?.length || 0) +
        (b.tPlant?.length || 0) +
        (b.tAntiDefuse?.length || 0) +
        (b.prefireProbe?.length || 0) +
        (b.smokePunish?.length || 0) +
        (b.smokeBlindSpray?.length || 0) +
        roleCount;
}

const MAX_EVOLUTION_CLEANS = 3;

// Stage-scaled decision rigor (all learning & counterplay stay active from 0/3; evolvement raises rigor & selectivity)
const STAGE_RIGOR = [
    { // 0/3 — Raw Adaptation (learns consequences & counters immediately, broader testing)
        label: 'STAGE 0/3: ADAPTIVE',
        minTrials: 2, maxProbation: 3, parentTopK: 3,
        probationChance: 0.26, temp: 4.2, activeFloor: 0.34,
        counterScale: 0.78, ruleMinFit: 0.44, spotMinFit: 0.46, spotMinTrials: 2, spotRatioBar: 0.85,
        contactMinSamples: 1.6, contactMaxDev: 3.5,
        emaEarly: 0.28, emaMature: 0.16,
        trashCutoff: 0.34, cloneDist: 0.08, floorRatio: 0.72, cleanEvery: 6
    },
    { // 1/3 — Validated Habits (3-trial bar, prunes weak habits earlier, sharper winner focus)
        label: 'STAGE 1/3: VALIDATED',
        minTrials: 3, maxProbation: 2, parentTopK: 3,
        probationChance: 0.21, temp: 5.6, activeFloor: 0.40,
        counterScale: 0.90, ruleMinFit: 0.48, spotMinFit: 0.54, spotMinTrials: 2, spotRatioBar: 1.05,
        contactMinSamples: 1.8, contactMaxDev: 3.0,
        emaEarly: 0.24, emaMature: 0.14,
        trashCutoff: 0.38, cloneDist: 0.10, floorRatio: 0.65, cleanEvery: 6
    },
    { // 2/3 — Tactical Rigor (4-trial bar, filters out mediocre rules & low-value off-angles)
        label: 'STAGE 2/3: RIGOROUS',
        minTrials: 4, maxProbation: 2, parentTopK: 2,
        probationChance: 0.16, temp: 7.2, activeFloor: 0.46,
        counterScale: 1.02, ruleMinFit: 0.51, spotMinFit: 0.60, spotMinTrials: 3, spotRatioBar: 1.25,
        contactMinSamples: 2.1, contactMaxDev: 2.6,
        emaEarly: 0.20, emaMature: 0.12,
        trashCutoff: 0.43, cloneDist: 0.12, floorRatio: 0.60, cleanEvery: 8
    },
    { // 3/3 — Gold Apex (5-trial single-challenger A/B distillation, elite-only execution)
        label: 'STAGE 3/3: GOLD APEX',
        minTrials: GOLD_PROBATION_TRIALS, maxProbation: 1, parentTopK: 2,
        probationChance: 0.12, temp: 9.5, activeFloor: 0.50,
        counterScale: 1.15, ruleMinFit: 0.54, spotMinFit: 0.66, spotMinTrials: 4, spotRatioBar: 1.45,
        contactMinSamples: 2.4, contactMaxDev: 2.2,
        emaEarly: 0.16, emaMature: 0.10,
        trashCutoff: 0.47, cloneDist: 0.14, floorRatio: 0.55, cleanEvery: 10
    }
];

export function getEvolutionStage() {
    if (!isEvolutionActive()) return 0;
    const b = loadBrain();
    return clamp(Math.floor(b.evolutionCleans || 0), 0, MAX_EVOLUTION_CLEANS);
}

function getStageRigor() {
    return STAGE_RIGOR[getEvolutionStage()] || STAGE_RIGOR[0];
}

export function isGoldAscendedMode() {
    return getEvolutionStage() >= MAX_EVOLUTION_CLEANS;
}
registerGoldApexResolver(() => isGoldAscendedMode());

export function isGoldApexBot(char) {
    if (!char || !char.isBot) return false;
    if (!isGoldAscendedMode()) return false;
    return char.team !== world.playerTeam;
}

export function getEvolutionUIStatus() {
    const b = loadBrain();
    const rawActive = Math.max(0, Math.min(MAX_ACTIVE_MUTATIONS, countActiveMutations(b) - SEED_BASELINE));
    if (rawActive >= MAX_ACTIVE_MUTATIONS) b.hasReachedMaxMutations = true;
    const activeMutations = b.hasReachedMaxMutations ? MAX_ACTIVE_MUTATIONS : rawActive;
    const evolutionCleans = clamp(Math.floor(b.evolutionCleans || 0), 0, MAX_EVOLUTION_CLEANS);
    const isGoldAscended = evolutionCleans >= MAX_EVOLUTION_CLEANS;
    const isMaxed = activeMutations >= MAX_ACTIVE_MUTATIONS;
    return {
        generation: b.generation || 0,
        activeMutations,
        maxMutations: MAX_ACTIVE_MUTATIONS,
        isMaxed,
        evolutionCleans,
        maxCleans: MAX_EVOLUTION_CLEANS,
        stageLabel: (STAGE_RIGOR[evolutionCleans] || STAGE_RIGOR[0]).label,
        isGoldAscended,
        canEvolveNow: isMaxed && !isGoldAscended,
        totalMutations: b.totalMutations || 0,
        reflectionsMade: getReflectionCount(),
        roundsProcessed: b.roundsProcessed || 0,
        emergentRulesCount: (b.emergentRules || []).length,
        discoveredSpotsCount: (b.discoveredSpots || []).length,
        lastAdaptationNote: b.lastAdaptationNote || 'Observing playstyle...'
    };
}

function isPreAscensionCapLocked(b) {
    if (!b) return false;
    if ((b.evolutionCleans || 0) >= MAX_EVOLUTION_CLEANS) return false;
    const rawActive = Math.max(0, countActiveMutations(b) - SEED_BASELINE);
    if (rawActive >= MAX_ACTIVE_MUTATIONS) b.hasReachedMaxMutations = true;
    return Boolean(b.hasReachedMaxMutations || rawActive >= MAX_ACTIVE_MUTATIONS);
}

const META_GENE_KEYS = new Set([
    'id', 'parentId', 'trials', 'wins', 'fitness', 'lastUsedRound', 'createdRound', 'note', 'side', 'role'
]);

function isRedundantEmergentRule(cand, existing, strict = false) {
    if (!cand || !existing || cand.action !== existing.action) return false;
    const cA = Array.isArray(cand.conditions) ? cand.conditions : [];
    const cB = Array.isArray(existing.conditions) ? existing.conditions : [];
    if (cA.length === 0 || cB.length === 0) return false;

    const setB = new Set(cB);
    let overlap = 0;
    for (let i = 0; i < cA.length; i++) {
        if (setB.has(cA[i])) overlap++;
    }
    // Exact duplicate or one rule's conditions are a subset of the other
    if (overlap === cA.length || overlap === cB.length) return true;
    // Post-ascension strict mode: reject 1-tag variants sharing >= 2 conditions with the same action
    if (strict && overlap >= 2) return true;
    return false;
}

function computeGeneSimilarityDistance(a, b) {
    if (!a || !b) return 1.0;
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    let comps = 0;
    let diffSum = 0;
    for (const k of keys) {
        if (META_GENE_KEYS.has(k)) continue;
        const va = a[k];
        const vb = b[k];
        if (Array.isArray(va) && Array.isArray(vb)) {
            const setA = new Set(va);
            const setB = new Set(vb);
            let inter = 0;
            setA.forEach(x => { if (setB.has(x)) inter++; });
            const union = setA.size + setB.size - inter;
            diffSum += union > 0 ? (1 - inter / union) : 0;
            comps += 1;
        } else if (typeof va === 'number' && typeof vb === 'number') {
            const span = Math.max(0.25, Math.abs(va), Math.abs(vb));
            diffSum += Math.min(1, Math.abs(va - vb) / span);
            comps += 1;
        }else if (va !== undefined || vb !== undefined) {
            diffSum += va === vb ? 0 : 1;
            comps += 1;
        }
    }
    return comps > 0 ? (diffSum / comps) : 1.0;
}

function consolidateSinglePool(pool, maxCap, opts = true) {
    if (!Array.isArray(pool) || pool.length <= 2) return 0;
    const cfg = typeof opts === 'boolean'
        ? {
            allowBottomCull: opts,
            cloneDist: 0.14,
            floorRatio: 0.68,
            trashFitnessCutoff: null,
            decayElites: false,
            strictRules: false,
            protectProbation: false,
            protectWinnerFitness: null,
            minTrials: PROBATION_TRIALS
        }
        : {
            allowBottomCull: opts.allowBottomCull !== false,
            cloneDist: opts.cloneDist ?? 0.14,
            floorRatio: opts.floorRatio ?? 0.68,
            trashFitnessCutoff: opts.trashFitnessCutoff ?? null,
            decayElites: Boolean(opts.decayElites),
            strictRules: Boolean(opts.strictRules),
            protectProbation: Boolean(opts.protectProbation),
            protectWinnerFitness: opts.protectWinnerFitness ?? null,
            minTrials: opts.minTrials ?? PROBATION_TRIALS
        };

    const minTrials = cfg.minTrials ?? PROBATION_TRIALS;
    const beforeLen = pool.length;
    pool.sort((a, b) => (b.fitness || 0) - (a.fitness || 0));

    // Only proven genes (trials >= minTrials) can claim Elite protection
    const provenPool = pool.filter(s => (s.trials || 0) >= minTrials);
    const eliteList = provenPool.length > 0
        ? provenPool.slice(0, Math.min(ELITE_COUNT, provenPool.length))
        : pool.slice(0, Math.min(ELITE_COUNT, pool.length));
    const elites = new Set(eliteList);

    // Gentle elite decay prevents stale early-match elites from squatting forever after playstyle shifts
    if (cfg.decayElites) {
        for (let i = 0; i < eliteList.length; i++) {
            const cur = eliteList[i].fitness ?? 0.5;
            eliteList[i].fitness = Number((0.50 + (cur - 0.50) * 0.94).toFixed(3));
        }
    }

    const canRemoveItem = (idx) => {
        if (pool.length <= 2) return false;
        const item = pool[idx];
        if (elites.has(item)) return false;
        if (item.buyTier) {
            let sameTier = 0;
            for (let k = 0; k < pool.length; k++) {
                if (pool[k].buyTier === item.buyTier) sameTier++;
            }
            if (sameTier <= 1) return false;
        }
        return true;
    };

    // Pass 1: Remove near-duplicate genomes & redundant emergent rules
    for (let i = pool.length - 1; i >= 1; i--) {
        if (!canRemoveItem(i)) continue;
        let isClone = false;
        for (let j = 0; j < i; j++) {
            if (pool[j].buyTier && pool[i].buyTier && pool[j].buyTier !== pool[i].buyTier) continue;
            if (Array.isArray(pool[i].conditions) && Array.isArray(pool[j].conditions)) {
                if (isRedundantEmergentRule(pool[i], pool[j], cfg.strictRules)) {
                    isClone = true;
                    break;
                }
            } else if (computeGeneSimilarityDistance(pool[j], pool[i]) < cfg.cloneDist) {
                isClone = true;
                break;
            }
        }
        if (isClone) pool.splice(i, 1);
    }

    // Pass 2A: Proven low-fitness trash purge
    if (Number.isFinite(cfg.trashFitnessCutoff)) {
        for (let i = pool.length - 1; i >= 0; i--) {
            if (!canRemoveItem(i)) continue;
            const item = pool[i];
            if ((item.trials || 0) >= minTrials && (item.fitness ?? 0.5) < cfg.trashFitnessCutoff) {
                pool.splice(i, 1);
            }
        }
    }

    // Pass 2B: Bottom-tier cull down to target ratio without killing untested probation children or proven winners
    if (cfg.allowBottomCull) {
        const targetFloor = Math.max(2, Math.floor(maxCap * cfg.floorRatio));
        for (let i = pool.length - 1; i >= 0 && pool.length > targetFloor; i--) {
            if (!canRemoveItem(i)) continue;
            const item = pool[i];
            if (cfg.protectProbation && (item.trials || 0) < minTrials) continue;
            if (Number.isFinite(cfg.protectWinnerFitness) &&
                (item.trials || 0) >= minTrials &&
                (item.fitness ?? 0.5) >= cfg.protectWinnerFitness) {
                continue;
            }
            pool.splice(i, 1);
        }
    }

    return Math.max(0, beforeLen - pool.length);
}

function consolidateSpatialSpots(b, minDist = 220, keepMax = 12) {
    if (!Array.isArray(b.discoveredSpots) || b.discoveredSpots.length <= 2) return 0;
    const before = b.discoveredSpots.length;
    b.discoveredSpots.sort((a, bSpot) => (bSpot.fitness || 0) - (a.fitness || 0));

    // Remove lower-fitness spots clustered within minDist of a stronger spot on the same side/phase
    for (let i = b.discoveredSpots.length - 1; i >= 1; i--) {
        const cur = b.discoveredSpots[i];
        const tooClose = b.discoveredSpots.slice(0, i).some(best =>
            best.side === cur.side &&
            best.phase === cur.phase &&
            Math.hypot(best.x - cur.x, best.y - cur.y) < minDist
        );
        if (tooClose) b.discoveredSpots.splice(i, 1);
    }

    // Enforce cap independently per (side, phase) so pre-plant spots never evict CT/T post-plant angles
    const keepPerBucket = Math.max(4, Math.min(SPATIAL_SPOT_BUCKET_CAP, Math.ceil(keepMax / 2)));
    const bucketCounts = {};
    const kept = [];
    for (let i = 0; i < b.discoveredSpots.length; i++) {
        const sp = b.discoveredSpots[i];
        const bKey = `${sp.side || 'CT'}_${sp.phase || 'PRE_PLANT'}`;
        bucketCounts[bKey] = (bucketCounts[bKey] || 0) + 1;
        if (bucketCounts[bKey] <= keepPerBucket) {
            kept.push(sp);
        }
    }
    b.discoveredSpots = kept;
    return Math.max(0, before - b.discoveredSpots.length);
}

function runRotatingGenreClean(b, isPostAscension = false) {
    const batches = [
        {
            name: 'Macro & Attackers',
            pools: [
                [b.macro?.T, MACRO_CAP],
                [b.macro?.CT, MACRO_CAP],
                [b.roles?.ENTRY, ROLE_CAP],
                [b.roles?.SUPPORT, ROLE_CAP]
            ]
        },
        {
            name: 'Defenders, Snipers & Spots',
            pools: [
                [b.roles?.ANCHOR, ROLE_CAP],
                [b.roles?.AWPER, ROLE_CAP],
                [b.prefireProbe, PREFIRE_PROBE_CAP]
            ],
            cleanSpots: true
        },
        {
            name: 'Bomb & Objectives',
            pools: [
                [b.ctDefuse, CT_DEFUSE_CAP],
                [b.tPlant, T_PLANT_CAP],
                [b.tAntiDefuse, T_ANTIDEFUSE_CAP]
            ]
        },
        {
            name: 'Situational & Smoke',
            pools: [
                [b.situational?.POST_PLANT_T, POST_PLANT_CAP],
                [b.situational?.RETAKE_CT, RETAKE_CAP],
                [b.situational?.SMOKE_SURVIVAL, SMOKE_SURVIVAL_CAP],
                [b.smokePunish, SMOKE_PUNISH_CAP],
                [b.smokeBlindSpray, SMOKE_BLIND_CAP]
            ]
        },
        {
            name: 'Gunplay & Emergent Rules',
            pools: [
                [b.micro?.CLOSE, MICRO_CAP],
                [b.micro?.MID, MICRO_CAP],
                [b.micro?.LONG, MICRO_CAP],
                [b.micro?.SUPER, MICRO_CAP],
                [b.emergentRules, EMERGENT_RULE_CAP]
            ]
        }
    ];

    const rigor = getStageRigor();
    const opts = {
        allowBottomCull: isPostAscension,
        cloneDist: rigor.cloneDist,
        floorRatio: rigor.floorRatio,
        trashFitnessCutoff: rigor.trashCutoff,
        decayElites: false,
        strictRules: getEvolutionStage() >= 2,
        protectProbation: true,
        protectWinnerFitness: 0.58,
        minTrials: rigor.minTrials
    };

    let totalRemoved = 0;
    const maxBatches = isPostAscension ? 2 : 1;
    let lastBatchName = '';

    for (let step = 0; step < maxBatches; step++) {
        const idx = (b.cleanBatchIndex || 0) % batches.length;
        const batch = batches[idx];
        b.cleanBatchIndex = (idx + 1) % batches.length;
        lastBatchName = batch.name;

        for (let i = 0; i < batch.pools.length; i++) {
            const [pool, cap] = batch.pools[i];
            totalRemoved += consolidateSinglePool(pool, cap, opts);
        }
        if (batch.cleanSpots) {
            totalRemoved += consolidateSpatialSpots(b, isPostAscension ? 220 : 150, isPostAscension ? 12 : 15);
        }
        // After 3 Evolves, aim for 10-20 trash mutations cleared; only step to a 2nd batch if under 10 removed
        if (!isPostAscension || totalRemoved >= 10) break;
    }

    if (isApocalypseMode()) {
        totalRemoved += cleanApocalypseTacticalBrain(b, isPostAscension);
    }

    if (totalRemoved > 0) {
        b.lastAdaptationNote = isPostAscension
            ? `APEX CLEAN (${lastBatchName}): Purged ${totalRemoved} weak/clone habits`
            : `IN-PROGRESS CLEAN (${lastBatchName}): Cleared ${totalRemoved} trash habits`;
    }
    return totalRemoved;
}

function consolidateAllPools(b, allowBottomCull = true) {
    const cleanOpts = allowBottomCull
        ? {
            allowBottomCull: true,
            cloneDist: 0.14,
            floorRatio: 0.56,
            trashFitnessCutoff: 0.45,
            decayElites: false,
            strictRules: true,
            protectProbation: false,
            protectWinnerFitness: 0.58,
            minTrials: PROBATION_TRIALS
        }
        : false;
    let removed = 0;
    removed += consolidateSinglePool(b.macro?.T, MACRO_CAP, cleanOpts);
    removed += consolidateSinglePool(b.macro?.CT, MACRO_CAP, cleanOpts);
    for (const rk of ROLE_KEYS) {
        removed += consolidateSinglePool(b.roles?.[rk], ROLE_CAP, cleanOpts);
    }
    removed += consolidateSinglePool(b.situational?.POST_PLANT_T, POST_PLANT_CAP, cleanOpts);
    removed += consolidateSinglePool(b.situational?.RETAKE_CT, RETAKE_CAP, cleanOpts);
    removed += consolidateSinglePool(b.situational?.SMOKE_SURVIVAL, SMOKE_SURVIVAL_CAP, cleanOpts);
    for (const bucket of MICRO_BUCKETS) {
        removed += consolidateSinglePool(b.micro?.[bucket], MICRO_CAP, cleanOpts);
    }
    removed += consolidateSinglePool(b.emergentRules, EMERGENT_RULE_CAP, cleanOpts);
    removed += consolidateSinglePool(b.ctDefuse, CT_DEFUSE_CAP, cleanOpts);
    removed += consolidateSinglePool(b.tPlant, T_PLANT_CAP, cleanOpts);
    removed += consolidateSinglePool(b.tAntiDefuse, T_ANTIDEFUSE_CAP, cleanOpts);
    removed += consolidateSinglePool(b.prefireProbe, PREFIRE_PROBE_CAP, cleanOpts);
    removed += consolidateSinglePool(b.smokePunish, SMOKE_PUNISH_CAP, cleanOpts);
    removed += consolidateSinglePool(b.smokeBlindSpray, SMOKE_BLIND_CAP, cleanOpts);

    if (allowBottomCull) {
        removed += consolidateSpatialSpots(b, 200, 12);
        removed += cleanApocalypseTacticalBrain(b, true);
    }
    return removed;
}

export function runDoomEvolutionClean() {
    const b = loadBrain();
    const statusBefore = getEvolutionUIStatus();
    if (!statusBefore.canEvolveNow) {
        return { ok: false, removed: 0, status: statusBefore };
    }

    const removed = consolidateAllPools(b, true);
    b.evolutionCleans = clamp((b.evolutionCleans || 0) + 1, 1, MAX_EVOLUTION_CLEANS);
    b.hasReachedMaxMutations = false;
    const UNLOCK_NOTES = {
        1: `EVOLVE 1/3 — VALIDATED RIGOR (3-Trial Bar & Sharper Selection, purged ${removed})`,
        2: `EVOLVE 2/3 — TACTICAL RIGOR (4-Trial Bar & Strict Counter Filters, purged ${removed})`,
        3: `APEX EVOLUTION 3/3 — GOLD APEX (5-Trial Distillation & Elite-Locked Decisions, purged ${removed})!`
    };
    b.lastAdaptationNote = UNLOCK_NOTES[b.evolutionCleans] || `EVOLVE CLEAN ${b.evolutionCleans}/${MAX_EVOLUTION_CLEANS}`;

    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(b));
        }
    } catch (_) {}

    return {
        ok: true,
        removed,
        evolutionCleans: b.evolutionCleans,
        isGoldAscended: b.evolutionCleans >= MAX_EVOLUTION_CLEANS,
        status: getEvolutionUIStatus()
    };
}

export function resetDoomEvolution() {
    brain = makeDefaultBrain();
    roundCtx.roundKey = null;
    roundCtx.finalizedKey = null;
    roundCtx.activeMacro = { T: null, CT: null };
    roundCtx.activeSit = { POST_PLANT_T: null, RETAKE_CT: null, SMOKE_SURVIVAL: null };
    roundCtx.activeCTDefuse = null;
    roundCtx.activeTPlant = null;
    roundCtx.activeTAntiDefuse = null;
    roundCtx.activePrefireProbe = null;
    roundCtx.activeSmokePunish = null;
    roundCtx.activeSmokeBlindSpray = null;
    roundCtx.ctDefuse = makeFreshRoundCTDefuse();
    matchCounter.seed = null;

    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(brain));
        }
    } catch (_) {}

    return getEvolutionUIStatus();
}

export function resetDoomMutationsKeepGoldApex() {
    const fresh = makeDefaultBrain();
    fresh.evolutionCleans = MAX_EVOLUTION_CLEANS; // Keep Gold Apex (3/3)
    fresh.hasReachedMaxMutations = false;
    fresh.lastAdaptationNote = 'GOLD APEX (3/3) — Mutations reset for fresh distillation';
    brain = fresh;

    roundCtx.roundKey = null;
    roundCtx.finalizedKey = null;
    roundCtx.activeMacro = { T: null, CT: null };
    roundCtx.activeSit = { POST_PLANT_T: null, RETAKE_CT: null, SMOKE_SURVIVAL: null };
    roundCtx.activeCTDefuse = null;
    roundCtx.activeTPlant = null;
    roundCtx.activeTAntiDefuse = null;
    roundCtx.activePrefireProbe = null;
    roundCtx.activeSmokePunish = null;
    roundCtx.activeSmokeBlindSpray = null;

    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(brain));
        }
    } catch (_) {}

    return getEvolutionUIStatus();
}

function makeFreshRoundCTDefuse() {
    return {
        attempted: false,
        stuckDecisions: 0,
        fakeDecisions: 0,
        lastFakeTime: -99,
        baitKillAfterFake: false,
        failureTags: []
    };
}

function makeFreshRoundTPlant() {
    return {
        attempted: false,
        plantCompleted: false,
        fakeDecisions: 0,
        lastFakeTime: -99,
        baitKillAfterFake: false,
        failureTags: []
    };
}

function makeFreshRoundTAntiDefuse() {
    return {
        contested: false,
        scarePeeks: 0,
        smokeSprays: 0,
        smokeHits: 0,
        defuserKilled: false,
        failureTags: []
    };
}

function makeFreshRoundPrefireProbe() {
    return {
        probesMade: 0,
        probeHits: 0,
        probeKills: 0,
        failureTags: []
    };
}

function makeFreshRoundSmokePunish() {
    return {
        attempted: false,
        utilHits: 0,
        utilMissed: 0,
        sparkKills: 0,
        exitKills: 0,
        escapedCount: 0,
        failureTags: []
    };
}

function makeFreshEnemyObs() {
    return {
        T: { siteAContacts: 0, siteBContacts: 0, firstContactSec: null, sawSplit: false, sawFake: false },
        CT: { siteAContacts: 0, siteBContacts: 0, fastRotates: 0, earlyInfoPush: false }
    };
}

const roundCtx = {
    roundKey: null,
    finalizedKey: null,
    startCtScore: 0,
    startTScore: 0,
    activeMacro: { T: null, CT: null },
    activeSit: { POST_PLANT_T: null, RETAKE_CT: null, SMOKE_SURVIVAL: null },
    activeCTDefuse: null,
    activeTPlant: null,
    activeTAntiDefuse: null,
    activePrefireProbe: null,
    activeSmokePunish: null,
    activeSmokeBlindSpray: null,
    ctDefuse: makeFreshRoundCTDefuse(),
    tPlant: makeFreshRoundTPlant(),
    tAntiDefuse: makeFreshRoundTAntiDefuse(),
    prefireProbe: makeFreshRoundPrefireProbe(),
    smokePunish: makeFreshRoundSmokePunish(),
    enemyObs: makeFreshEnemyObs(),
    teamDamageDealt: { T: 0, CT: 0 },
    teamDamageTaken: { T: 0, CT: 0 },
    botStats: new Map(),
    failureTags: { T: [], CT: [] },
    failureTagsByRange: { CLOSE: [], MID: [], LONG: [], SUPER: [] },
    failureTagsByRole: { ENTRY: [], SUPPORT: [], ANCHOR: [], AWPER: [] },
    awpFailureTags: [],
    smokeBlindEvents: [],
    smokeBlindTags: [],
    smokeBlindActivity: false,
    pendingUtilityThrows: [],
    trackedPlayerGrenades: [],
    recordedContactEnemies: { CT: new Set(), T: new Set() },
    proactiveCounterClaimed: { CT: new Set(), T: new Set() },
    learnedLineupClaimed: { CT: new Set(), T: new Set() },
    playerMicroTracker: null,
    smokeWaitsT: 0,
    lastAllyDeathTime: { T: -99, CT: -99 },
    lastAllyDeathPos: { T: null, CT: null },
    apocalypseCasts: [],
    apocalypseCounters: [],
    apocalypseBaselines: [],
    apocalypseUnspottedPlays: [],
    completedApocWindows: [],
    retakeStageSessions: {},
    playerSixthSenseObs: null,
    lastApocTickTime: -1,
    usedPaths: {
        T:  { nodes: new Set(), prongs: new Set() },
        CT: { nodes: new Set(), portals: new Set() }
    },
    playerTeamAtStart: 'CT',
    playerStartKills: 0,
    playerPaths: {
        T:  { nodes: new Set(), prongs: new Set() },
        CT: { nodes: new Set(), portals: new Set() }
    },
    playerHolds: [],
    playerRetakeStages: {}
};

// Fair in-match counter memory (resets every match & halftime; tracks ONLY observed contacts, deaths, plants & own round outcomes)
const matchCounter = {
    seed: null,
    half: 1,
    failedStratsT: {},
    failedSitesT: { A: 0, B: 0 },
    failedFormationsCT: {},
    obsEnemyT: { A: 0, B: 0, rushes: 0, rounds: 0 },
    obsEnemyCT: { A: 0, B: 0, stacks: 0, rounds: 0 }
};

function syncMatchCounterReset() {
    const curHalf = (matchState.roundNumber || 1) >= 16 ? 2 : 1;
    if (matchCounter.seed !== world.matchSeed || matchCounter.half !== curHalf) {
        matchCounter.seed = world.matchSeed;
        matchCounter.half = curHalf;
        matchCounter.failedStratsT = {};
        matchCounter.failedSitesT = { A: 0, B: 0 };
        matchCounter.failedFormationsCT = {};
        matchCounter.obsEnemyT = { A: 0, B: 0, rushes: 0, rounds: 0 };
        matchCounter.obsEnemyCT = { A: 0, B: 0, stacks: 0, rounds: 0 };
    }
}

function selectFromPool(pool, filterFn = null, currentRound = 0, probationLimit = PROBATION_TRIALS, bonusFn = null) {
    if (!pool || pool.length === 0) return null;
    const candidates = filterFn ? pool.filter(filterFn) : pool;
    const rawList = candidates.length > 0 ? candidates : pool;
    const rigor = getStageRigor();
    const isGold = getEvolutionStage() >= MAX_EVOLUTION_CLEANS;
    const effProbationLimit = Math.max(probationLimit, rigor.minTrials);

    // Stage-scaled challenger testing: 26% (0/3) -> 21% (1/3) -> 16% (2/3) -> 12% single-challenger (3/3 Gold Apex)
    const probation = rawList.filter(s => (s.trials || 0) < effProbationLimit && (s.parentId || s.createdRound !== undefined));
    if (probation.length > 0 && rnd() < rigor.probationChance) {
        probation.sort((a, b) => (a.trials || 0) - (b.trials || 0));
        return probation[0];
    }

    // Higher evolvement refuses to deploy proven below-floor habits when >= 2 stronger options exist
    const strongProven = rawList.filter(s => (s.trials || 0) >= effProbationLimit && (s.fitness ?? 0.5) >= rigor.activeFloor);
    const list = strongProven.length >= 2
        ? rawList.filter(s => (s.trials || 0) < effProbationLimit || (s.fitness ?? 0.5) >= rigor.activeFloor)
        : rawList;

    let totalWeight = 0;
    const weights = list.map(s => {
        const fit = s.fitness ?? 0.5;
        const usedRecently = (currentRound - (s.lastUsedRound ?? -99)) <= 1;
        const recentPenalty = usedRecently
            ? (isGold ? (fit >= 0.58 ? 0.94 : 0.72) : (fit >= 0.64 ? 0.88 : 0.74))
            : 1.0;
        const eliteBonus = (isGold && (s.trials || 0) >= effProbationLimit && fit >= 0.60) ? 0.08 : 0;
        const rawCounter = bonusFn ? bonusFn(s) : 0;
        const counterBonus = clamp(rawCounter * rigor.counterScale, -0.65, 0.62);
        const effFit = clamp(fit + eliteBonus + counterBonus, 0.05, 1.55);
        const w = Math.exp(effFit * rigor.temp) * recentPenalty;
        totalWeight += w;
        return w;
    });

    let r = rnd() * totalWeight;
    for (let i = 0; i < list.length; i++) {
        r -= weights[i];
        if (r <= 0) return list[i];
    }
    return list[0];
}

function getBotStat(bot) {
    if (!roundCtx.botStats.has(bot.id)) {
        roundCtx.botStats.set(bot.id, {
            bot,
            team: bot.team,
            archetype: bot.archetype || 'ANCHOR',
            dmgDealt: 0,
            dmgTaken: 0,
            kills: 0,
            utilUsed: 0,
            utilImpact: 0,
            diedWithTradeAlly: false,
            diedIsolated: false,
            died: false,
            deathElapsed: 0,
            roleGene: null,
            microByRange: {},
            triggeredRules: new Set()
        });
    }
    return roundCtx.botStats.get(bot.id);
}

function ensureRoundContextStarted() {
    if (!isEvolutionActive()) return;
    loadBrain();
    const curKey = `${world.matchSeed || 0}_${matchState.roundNumber || 1}`;
    if (roundCtx.roundKey === curKey) return;

    if (roundCtx.roundKey && roundCtx.finalizedKey !== roundCtx.roundKey) {
        roundCtx.finalizedKey = roundCtx.roundKey;
        finalizeRoundReflection();
    }

    roundCtx.roundKey = curKey;
    roundCtx.startCtScore = matchState.ctScore || 0;
    roundCtx.startTScore = matchState.tScore || 0;
    roundCtx.activeMacro = { T: null, CT: null };
    roundCtx.activeSit = { POST_PLANT_T: null, RETAKE_CT: null, SMOKE_SURVIVAL: null };
    roundCtx.activeCTDefuse = null;
    roundCtx.activeTPlant = null;
    roundCtx.activeTAntiDefuse = null;
    roundCtx.activePrefireProbe = null;
    roundCtx.activeSmokePunish = null;
    roundCtx.activeSmokeBlindSpray = null;
    roundCtx.ctDefuse = makeFreshRoundCTDefuse();
    roundCtx.tPlant = makeFreshRoundTPlant();
    roundCtx.tAntiDefuse = makeFreshRoundTAntiDefuse();
    roundCtx.prefireProbe = makeFreshRoundPrefireProbe();
    roundCtx.smokePunish = makeFreshRoundSmokePunish();
    roundCtx.enemyObs = makeFreshEnemyObs();
    roundCtx.teamDamageDealt = { T: 0, CT: 0 };
    roundCtx.teamDamageTaken = { T: 0, CT: 0 };
    roundCtx.botStats.clear();
    roundCtx.failureTags = { T: [], CT: [] };
    roundCtx.failureTagsByRange = { CLOSE: [], MID: [], LONG: [], SUPER: [] };
    roundCtx.failureTagsByRole = { ENTRY: [], SUPPORT: [], ANCHOR: [], AWPER: [] };
    roundCtx.awpFailureTags = [];
    roundCtx.smokeBlindEvents = [];
    roundCtx.smokeBlindTags = [];
    roundCtx.smokeBlindActivity = false;
    roundCtx.pendingUtilityThrows = [];
    roundCtx.trackedPlayerGrenades = [];
    roundCtx.recordedContactEnemies = { CT: new Set(), T: new Set() };
    roundCtx.proactiveCounterClaimed = { CT: new Set(), T: new Set() };
    roundCtx.learnedLineupClaimed = { CT: new Set(), T: new Set() };
    roundCtx.playerMicroTracker = null;
    roundCtx.smokeWaitsT = 0;
    roundCtx.lastAllyDeathTime = { T: -99, CT: -99 };
    roundCtx.lastAllyDeathPos = { T: null, CT: null };
    roundCtx.apocalypseCasts = [];
    roundCtx.apocalypseCounters = [];
    roundCtx.apocalypseBaselines = [];
    roundCtx.apocalypseUnspottedPlays = [];
    roundCtx.completedApocWindows = [];
    roundCtx.retakeStageSessions = {};
    roundCtx.playerSixthSenseObs = null;
    roundCtx.lastApocTickTime = world.gameTime;
    roundCtx.usedPaths = {
        T:  { nodes: new Set(), prongs: new Set() },
        CT: { nodes: new Set(), portals: new Set() }
    };
    roundCtx.playerTeamAtStart = world.player?.team || world.playerTeam || 'CT';
    roundCtx.playerStartKills = world.player?.kills || 0;
    roundCtx.playerPaths = {
        T:  { nodes: new Set(), prongs: new Set() },
        CT: { nodes: new Set(), portals: new Set() }
    };
    roundCtx.playerHolds = [];
    roundCtx.playerRetakeStages = {};

    syncMatchCounterReset();
    seedMatchSuspicionFromBrain();
    onReflectionNewRound();
}

function seedMatchSuspicionFromBrain() {
    if (!isEvolutionActive() || !brain) return;
    if (world._evoSeededCrossGameSeed === world.matchSeed) return;
    if (!world.tacticalIntel?.killerHotzones || !world.teamSuspicionMemory) return;
    world._evoSeededCrossGameSeed = world.matchSeed;

    const hotAngles = brain.playerTendencies?.hotAngles || [];
    const counterSpots = brain.spotCounterplay || [];

    for (const team of ['CT', 'T']) {
        const hzList = world.tacticalIntel.killerHotzones[team];
        const susList = world.teamSuspicionMemory[team];
        if (!Array.isArray(hzList) || !Array.isArray(susList)) continue;

        const addSeededSpot = (x, y, strength) => {
            if (!Number.isFinite(x) || !Number.isFinite(y)) return;
            if (!hzList.some(h => Math.hypot(h.x - x, h.y - y) < 135)) {
                hzList.push({
                    id: `CG_${team}_${Math.round(x)}_${Math.round(y)}`,
                    x: Math.round(x),
                    y: Math.round(y),
                    kills: Math.min(2, Math.max(1, Math.round(strength))),
                    lastKillRound: 0,
                    confirmedUntil: 0,
                    weaponCategory: 'rifle'
                });
            }
            if (!susList.some(s => Math.hypot(s.x - x, s.y - y) < 135)) {
                susList.push({ x: Math.round(x), y: Math.round(y), fromCrossGame: true });
            }
        };

        for (let i = 0; i < hotAngles.length; i++) {
            const h = hotAngles[i];
            if (!h || h.side === team || (h.count || 0) < 1.0) continue;
            if (h.phase && h.phase !== 'PRE_PLANT') continue;
            addSeededSpot(h.x, h.y, h.count || 1);
        }
        for (let i = 0; i < counterSpots.length; i++) {
            const sp = counterSpots[i];
            if (!sp || sp.side !== team || (sp.phase || 'PRE_PLANT') !== 'PRE_PLANT') continue;
            addSeededSpot(sp.x, sp.y, 1);
        }
    }
}

/* ==========================================================================
   ENEMY MACRO COUNTER-LEARNING PROFILE
   ========================================================================== */
export function getEnemyMacroProfile(myTeam) {
    if (!isEvolutionActive()) return null;
    const b = loadBrain();
    const enemyTeam = myTeam === 'CT' ? 'T' : 'CT';
    return b.enemyMacroProfile?.[enemyTeam] || null;
}

export function recordEnemyMacroObservation(observerTeam, eventType, siteKey = null) {
    if (!isEvolutionActive()) return;
    ensureRoundContextStarted();
    const enemyTeam = observerTeam === 'CT' ? 'T' : 'CT';
    const obs = roundCtx.enemyObs[enemyTeam];
    if (!obs) return;

    const elapsed = Math.max(0, 115 - (matchState.roundTimer || 0));

    if (enemyTeam === 'T') {
        if (siteKey === 'A') obs.siteAContacts++;
        else if (siteKey === 'B') obs.siteBContacts++;
        if (eventType === 'CONTACT' && obs.firstContactSec === null) {
            obs.firstContactSec = elapsed;
        }
        if (obs.siteAContacts >= 1 && obs.siteBContacts >= 1) {
            if (eventType === 'PLANT') obs.sawFake = true;
            else obs.sawSplit = true;
        }
    } else {
        if (siteKey === 'A') obs.siteAContacts++;
        else if (siteKey === 'B') obs.siteBContacts++;
        if (eventType === 'FAST_ROTATE') obs.fastRotates++;
        if (eventType === 'INFO_PUSH' && elapsed <= 18.0) obs.earlyInfoPush = true;
    }
}

function scoreMacroCounterFit(team, candidate) {
    syncMatchCounterReset();
    const enemyProfile = getEnemyMacroProfile(team);
    let bonus = 0;

    // 1. Long-term cross-match prior (gentle, distilled from many rounds)
    if (enemyProfile && (enemyProfile.samples || 0) >= 3) {
        if (team === 'CT') {
            if (enemyProfile.siteABias >= 0.62 && (candidate.formation === 'STACK_A' || candidate.formation === 'HEAVY_A_NO_MID')) bonus += 0.20;
            if (enemyProfile.siteBBias >= 0.62 && (candidate.formation === 'STACK_B' || candidate.formation === 'HEAVY_B_NO_MID')) bonus += 0.20;
            if (enemyProfile.rushRate >= 0.55) {
                if (candidate.coverTiming === 'EARLY_AUDIO_CHEAT' || candidate.rotateDiscipline === 'FAST_ROTATE') bonus += 0.14;
                if (candidate.coverStyle === 'CHOKE_UTIL_PINCH' || candidate.posture === 'EARLY_UTILITY') bonus += 0.14;
            }
            if (enemyProfile.fakeRate >= 0.35 && (candidate.coverTiming === 'MULTI_CONFIRM' || candidate.rotateDiscipline === 'ANCHOR_LOCK')) bonus += 0.20;
            if (enemyProfile.splitRate >= 0.45 && (candidate.formation === 'MID_CRUNCH' || candidate.coverStyle === 'BACKSTAB_WRAP')) bonus += 0.16;
        } else {
            const candSite = T_STRATEGIES[candidate.stratKey]?.targetSite || 'A';
            if (enemyProfile.siteABias >= 0.62 && candSite === 'B') bonus += 0.18;
            if (enemyProfile.siteBBias >= 0.62 && candSite === 'A') bonus += 0.18;
            if (enemyProfile.fastRotateRate >= 0.50 && candidate.callStyle === 'FAKE_AND_HIT') bonus += 0.20;
            if (enemyProfile.stackRate >= 0.40 && (candidate.callStyle === 'MID_SPLIT' || candidate.callStyle === 'SYNC_PINCER' || candidate.callStyle === 'LURK_SPLIT')) bonus += 0.20;
            if (enemyProfile.infoPushRate >= 0.30 && candidate.callStyle === 'DEFAULT_HOLD') bonus += 0.24;
            if (enemyProfile.infoPushRate >= 0.40 && candidate.callStyle === 'FLASH_FLOOD') bonus += 0.12;
        }
    }

    // 2. Fair in-match adaptation (strictly from observed contacts/plants & own failed calls — works vs players AND enemy bots)
    if (team === 'T') {
        const candSite = T_STRATEGIES[candidate.stratKey]?.targetSite || 'A';
        const stratFail = matchCounter.failedStratsT[candidate.stratKey] || 0;
        const siteFail = matchCounter.failedSitesT[candSite] || 0;

        if (stratFail > 0) bonus -= Math.min(0.46, stratFail * 0.26);
        if (siteFail >= 1.0) {
            bonus -= Math.min(0.24, siteFail * 0.12);
            if (candidate.callStyle === 'FAKE_AND_HIT' || candidate.callStyle === 'SYNC_PINCER') bonus += 0.14;
        }

        const obsCT = matchCounter.obsEnemyCT;
        const ctTot = obsCT.A + obsCT.B;
        if (obsCT.rounds >= 2 && ctTot >= 2) {
            const ctBiasA = obsCT.A / ctTot;
            const ctBiasB = obsCT.B / ctTot;
            if (ctBiasA >= 0.62 && candSite === 'B') bonus += 0.28;
            else if (ctBiasA >= 0.62 && candSite === 'A') bonus -= 0.16;
            if (ctBiasB >= 0.62 && candSite === 'A') bonus += 0.28;
            else if (ctBiasB >= 0.62 && candSite === 'B') bonus -= 0.16;
            if (obsCT.stacks >= 1 && (candidate.callStyle === 'MID_SPLIT' || candidate.callStyle === 'FAKE_AND_HIT' || candidate.callStyle === 'SYNC_PINCER')) {
                bonus += 0.20;
            }
        }
    } else {
        const formFail = matchCounter.failedFormationsCT[candidate.formation] || 0;
        if (formFail > 0) bonus -= Math.min(0.34, formFail * 0.18);

        const obsT = matchCounter.obsEnemyT;
        const tTot = obsT.A + obsT.B;
        if (obsT.rounds >= 2 && tTot >= 2) {
            const tBiasA = obsT.A / tTot;
            const tBiasB = obsT.B / tTot;
            if (tBiasA >= 0.62) {
                if (candidate.formation === 'STACK_A' || candidate.formation === 'HEAVY_A_NO_MID') bonus += 0.34;
                else if (candidate.formation === 'STACK_B' || candidate.formation === 'HEAVY_B_NO_MID') bonus -= 0.24;
            }
            if (tBiasB >= 0.62) {
                if (candidate.formation === 'STACK_B' || candidate.formation === 'HEAVY_B_NO_MID') bonus += 0.34;
                else if (candidate.formation === 'STACK_A' || candidate.formation === 'HEAVY_A_NO_MID') bonus -= 0.24;
            }
            if (obsT.rushes >= 2 && (candidate.coverTiming === 'EARLY_AUDIO_CHEAT' || candidate.coverStyle === 'CHOKE_UTIL_PINCH' || candidate.posture === 'EARLY_UTILITY')) {
                bonus += 0.20;
            }
        }
    }

    return bonus;
}

/* ==========================================================================
   OPEN-ENDED CONTEXT TAGGING & EMERGENT RULE MATCHER
   ========================================================================== */
// Fair "is my location unknown?" inference during ally Sixth Sense (uses only observable leak cues, never enemy radar)
export function isEntityUnspottedForSixthSense(entity, now = world.gameTime) {
    if (!entity || entity.isDead) return false;
    const enemyTeam = entity.team === 'CT' ? 'T' : 'CT';
    if ((apocalypseState.sixthSenseUntilByTeam?.[enemyTeam] || 0) > now) return false;
    if ((now - (entity.lastShotTime || -99)) <= 3.5) return false;
    if ((now - (entity._evoLastLeakActionTime || -99)) <= 3.5) return false;
    if ((now - (entity.lastHitTime || -99)) <= 3.5) return false;

    const enemies = enemyTeam === 'CT' ? (world.livingCT || []) : (world.livingT || []);
    const madeLoudSteps = (now - (entity._evoLastLoudTime || -99)) <= 2.4;

    for (let i = 0; i < enemies.length; i++) {
        const e = enemies[i];
        if (!e || e.isDead) continue;
        const d = Math.hypot(e.x - entity.x, e.y - entity.y);
        if (madeLoudSteps && d <= 340) return false;
        if (d <= 560 && !isInsideSmoke(entity.x, entity.y, 12) && !isInsideSmoke(e.x, e.y, 12) &&
            getMapLineOfSight(e.x, e.y, entity.x, entity.y)) {
            const angToMe = Math.atan2(entity.y - e.y, entity.x - e.x);
            let diff = angToMe - (e.angle || 0);
            while (diff > Math.PI) diff -= Math.PI * 2;
            while (diff < -Math.PI) diff += Math.PI * 2;
            if (Math.abs(diff) <= 1.22) return false;
        }
    }
    return true;
}

export function buildBotContextTags(bot, distToTarget = 320) {
    const tags = new Set();
    const now = world.gameTime;
    const wep = bot.getWeapon ? bot.getWeapon() : null;
    const myTeam = bot.team === 'CT' ? world.livingCT : world.livingT;
    const enemyTeam = bot.team === 'CT' ? world.livingT : world.livingCT;

    if ((bot.health || 100) <= 45) tags.add('LOW_HP');
    else tags.add('HIGH_HP');

    if (distToTarget < 200) tags.add('CLOSE_RANGE');
    else if (distToTarget <= 450) tags.add('MID_RANGE');
    else if (distToTarget <= 580) tags.add('LONG_RANGE');
    else tags.add('SUPER_RANGE');

    if (wep) {
        if (wep.category === 'smg') tags.add('SMG');
        else if (wep.category === 'rifle') tags.add('RIFLE');
        else if (wep.category === 'pistol') tags.add('PISTOL');
        if ((bot.getCurrentClip?.() || 0) <= Math.max(4, Math.floor((wep.clip || 30) * 0.25))) {
            tags.add('LOW_AMMO');
        }
    }

    if (c4State.isPlanted) tags.add('BOMB_PLANTED');
    if (isInsideSmoke(bot.x, bot.y, 12)) tags.add('IN_SMOKE');
    else if (bot.activeBlockingSmoke) tags.add('NEAR_SMOKE');

    if ((now - (roundCtx.lastAllyDeathTime[bot.team] || -99)) < 4.5) tags.add('ALLY_DIED_RECENTLY');
    if (myTeam.length < enemyTeam.length) tags.add('OUTNUMBERED');
    else if (myTeam.length > enemyTeam.length) tags.add('MAN_ADVANTAGE');

    const elapsed = 115 - (matchState.roundTimer || 0);
    if (elapsed < 22) tags.add('EARLY_CLOCK');
    else if ((matchState.roundTimer || 0) < 35) tags.add('LATE_CLOCK');

    if (bot._evoBlindTagTime && (now - bot._evoBlindTagTime) < 2.2) tags.add('BLIND_TAGGED');
    if (bot.lastHeardSound && (now - bot.lastHeardSound.time) < 2.0 &&
        Math.hypot(bot.lastHeardSound.x - bot.x, bot.lastHeardSound.y - bot.y) < 340) {
        tags.add('HEARD_CLOSE_SOUND');
    }

    if (isApocalypseMode()) {
        const enemyTeamKey = bot.team === 'CT' ? 'T' : 'CT';
        const botSmoked = isInsideSmoke(bot.x, bot.y, 12);

        if ((apocalypseState.sixthSenseUntilByTeam?.[bot.team] || 0) > now) {
            tags.add(isEntityUnspottedForSixthSense(bot, now) ? 'ALLY_SIXTH_UNSPOTTED' : 'ALLY_SIXTH_KNOWN');
        }
        if ((apocalypseState.sixthSenseUntilByTeam?.[enemyTeamKey] || 0) > now) {
            tags.add('ENEMY_SIXTH_ACTIVE');
        }
        if ((bot.adrenalineUntil || 0) > now) tags.add('SELF_ADRENALINE_ACTIVE');
        if ((bot.hunterInstinctUntil || 0) > now) tags.add('SELF_HUNTER_ACTIVE');

        const clones = apocalypseState.clones || [];
        for (let i = 0; i < clones.length; i++) {
            const cl = clones[i];
            if (!cl || cl.isDead || cl.fadingOut) continue;
            const dCl = Math.hypot(cl.x - bot.x, cl.y - bot.y);
            if (dCl > 520) continue;
            if (cl.team === bot.team) {
                tags.add('ALLY_CLONE_ACTIVE');
            } else if (!botSmoked && !isInsideSmoke(cl.x, cl.y, 12) && getMapLineOfSight(bot.x, bot.y, cl.x, cl.y)) {
                tags.add('ENEMY_CLONE_SUSPECTED');
            }
        }

        // Fair observable enemy buffs & incoming 1.5x Prime Utility (respects walls and smoke)
        if (!botSmoked) {
            for (let i = 0; i < enemyTeam.length; i++) {
                const e = enemyTeam[i];
                if (!e || e.isDead) continue;
                if (Math.hypot(e.x - bot.x, e.y - bot.y) > 640) continue;
                if (isInsideSmoke(e.x, e.y, 12) || !getMapLineOfSight(bot.x, bot.y, e.x, e.y)) continue;
                if ((e.adrenalineUntil || 0) > now) tags.add('ENEMY_ADRENALINE_ACTIVE');
                if ((e.hunterInstinctUntil || 0) > now) tags.add('ENEMY_HUNTER_ACTIVE');
                if (e.primeUtilityCharged) tags.add('ENEMY_PRIME_UTIL_THREAT');
            }

            const grenades = world.grenades || [];
            for (let i = 0; i < grenades.length; i++) {
                const g = grenades[i];
                if (!g || !g.isPrimeUtility || !g.owner || g.owner.team === bot.team) continue;
                if (Math.hypot(g.x - bot.x, g.y - bot.y) <= 380 &&
                    !isInsideSmoke(g.x, g.y, 10) &&
                    getMapLineOfSight(bot.x, bot.y, g.x, g.y)) {
                    tags.add('ENEMY_PRIME_UTIL_THREAT');
                    break;
                }
            }
        }
    }

    return tags;
}

export function evaluateEmergentAction(bot, distToTarget = 320) {
    if (!isEvolutionActive() || !bot || !bot.isBot) return null;
    loadBrain();
    const ctxTags = buildBotContextTags(bot, distToTarget);
    const rules = brain.emergentRules || [];
    const rigor = getStageRigor();

    const tCall = (bot.team === 'T' && !c4State.isPlanted) ? world.tActiveTeamCall : null;
    const isBreachSquadMember = Boolean(
        tCall &&
        (tCall.callStyle === 'FLASH_FLOOD' || tCall.callStyle === 'SYNC_PINCER') &&
        bot.id !== tCall.lurkerBotId &&
        bot.id !== tCall.fakeBotId
    );

    const callerRole = bot.team === 'CT'
        ? (world.ctCallerState?.round === matchState.roundNumber ? world.ctCallerState.directives?.[bot.id]?.role : null)
        : (world.tCallerState?.round === matchState.roundNumber ? world.tCallerState.directives?.[bot.id]?.role : null);
        const callerCommitAttack = Boolean(
            callerRole?.startsWith('AWP_ATTACK_') ||
            callerRole === 'AWP_PINCH' ||
            callerRole?.startsWith('DEFUSE_') ||
            callerRole === 'PINCH_SWING' ||
            callerRole === 'COLLAPSE_HELP' ||
            callerRole === 'PLANT_PUSH' ||
            callerRole === 'PROTECT_CARRIER' ||
            callerRole === 'PIVOT_ROTATE' ||
            callerRole === 'DROP_GRAB' ||
            callerRole === 'DROP_HUNT' ||
            callerRole === 'RETAKE_SWING' ||
            callerRole === 'RETAKE_FLOOD' ||
            callerRole === 'RETAKE_UTIL_FLUSH' ||
            callerRole === 'COVER_DEFUSER' ||
            callerRole === 'TEAM_SAVE'
        );
        const callerHoldOrPrevent = Boolean(
            callerRole?.startsWith('AWP_PREVENT_') ||
            callerRole === 'FALL_BACK_WAIT' ||
            callerRole === 'ATTACK_STAGE' ||
            callerRole === 'FIRE_SUPPRESS_HOLD' ||
            callerRole === 'UTIL_DELAY' ||
            callerRole === 'RETAKE_STAGE' ||
            callerRole === 'DROP_C4_GUARD' ||
            callerRole === 'DROP_C4_CHOKE' ||
            callerRole === 'DROP_FORWARD_HOLD' ||
            callerRole === 'POST_PLAY_TIME'
        );

    const isPrePlantCarrier = bot.team === 'T' && bot.hasC4 && !c4State.isPlanted;
    let bestRule = null;
    let bestScore = -Infinity;
    for (let i = 0; i < rules.length; i++) {
        const rule = rules[i];
        if (!rule.conditions || rule.conditions.length === 0) continue;
        if ((isPrePlantCarrier || callerCommitAttack) &&
            (rule.action === 'SILENT_HOLD' || rule.action === 'KITE_COVER' || rule.action === 'FAST_PIVOT' ||
                rule.action === 'JIGGLE_BAIT' || rule.action === 'HUNTER_BAIT_TUCK' || rule.action === 'CLONE_TRIGGER_DISCIPLINE')) {
            continue;
        }
        if (callerHoldOrPrevent &&
            (rule.action === 'WIDE_SWING' || rule.action === 'PUSH_SMOKE' ||
                rule.action === 'ADRENALINE_FERRARI_SWING' || rule.action === 'ADRENALINE_FLANK_BURST' ||
                rule.action === 'CLONE_BAIT_TRADE' || rule.action === 'HUNTER_INSTANT_COMMIT')) {
            continue;
        }
        if (isBreachSquadMember && bot.archetype === 'ENTRY' &&
            (rule.action === 'SILENT_HOLD' || rule.action === 'KITE_COVER')) {
            continue;
        }
        let matches = true;
        for (let c = 0; c < rule.conditions.length; c++) {
            if (!ctxTags.has(rule.conditions[c])) {
                matches = false;
                break;
            }
        }
        if (!matches) continue;

        if ((rule.trials || 0) >= rigor.minTrials && (rule.fitness ?? 0.5) < rigor.ruleMinFit) {
            continue;
        }
        const explorationBoost = (rule.trials || 0) < rigor.minTrials ? (0.14 * (1 - getEvolutionStage() * 0.15)) : 0;
        const score = (rule.fitness || 0.5) + explorationBoost + rule.conditions.length * 0.03;
        if (score > bestScore) {
            bestScore = score;
            bestRule = rule;
        }
    }

    if (bestRule) {
        const st = getBotStat(bot);
        st.triggeredRules.add(bestRule.id);
        bot._evoActiveRule = bestRule;
        if (isEvolvedMutation(bestRule)) {
            triggerBotMutationPopup(bot, 'GEN', 'ACTIVATED', `RULE_${bestRule.id}`);
        }
        return bestRule.action;
    }
    bot._evoActiveRule = null;
    return null;
}

/* ==========================================================================
   RUNTIME QUERIES (ZERO EFFECT OUTSIDE DOOM)
   ========================================================================== */
export function getActiveMacroPlaybook(team) {
    if (!isEvolutionActive()) return null;
    ensureRoundContextStarted();
    loadBrain();
    if (!roundCtx.activeMacro[team]) {
        const tier = getBuyTier(team);
        const chosen = selectFromPool(
            brain.macro[team],
            s => s.buyTier === tier,
            brain.roundsProcessed,
            PROBATION_TRIALS,
            s => scoreMacroCounterFit(team, s)
        );
        roundCtx.activeMacro[team] = chosen;
        if (chosen) {
            chosen.lastUsedRound = brain.roundsProcessed;
            if (isEvolvedMutation(chosen)) {
                triggerTeamMutationPopup(team, team, 'ACTIVATED', `MACRO_${chosen.id}`);
            }
        }
    }
    return roundCtx.activeMacro[team];
}

export function getActiveTCall() {
    return getActiveMacroPlaybook('T');
}

export function getActiveCTCall() {
    return getActiveMacroPlaybook('CT');
}

export function getBotRoleGenes(bot) {
    if (!isEvolutionActive() || !bot || !bot.isBot) return null;
    ensureRoundContextStarted();
    loadBrain();
    const roleKey = ROLE_KEYS.includes(bot.archetype) ? bot.archetype : 'ANCHOR';
    const st = getBotStat(bot);
    st.archetype = roleKey;
    if (!st.roleGene) {
        const pool = brain.roles?.[roleKey];
        const chosen = selectFromPool(pool, null, brain.roundsProcessed, PROBATION_TRIALS);
        st.roleGene = chosen;
        bot._evoRoleGene = chosen;
        if (chosen) {
            chosen.lastUsedRound = brain.roundsProcessed;
            if (isEvolvedMutation(chosen)) {
                triggerBotMutationPopup(bot, 'GEN', 'ACTIVATED', `ROLE_${chosen.id}`);
            }
        }
    }
    return st.roleGene;
}

export function getBotAWPScopeConfig(bot) {
    if (!isEvolutionActive() || !bot || !bot.isBot) return null;
    if (bot.getEquippedKey?.() !== 'AWP' && bot.archetype !== 'AWPER') return null;
    const prevArch = bot.archetype;
    let gene = null;
    if (prevArch === 'AWPER') {
        gene = getBotRoleGenes(bot);
    } else {
        loadBrain();
        gene = selectFromPool(brain.roles?.AWPER, null, brain.roundsProcessed, PROBATION_TRIALS);
    }
    if (!gene) return null;
    return {
        unscopeCloseDist: clamp(gene.unscopeCloseDist ?? 240, 175, 315),
        pistolSwitchDist: clamp(gene.pistolSwitchDist ?? 135, 0, 225),
        preScopeRange: clamp(gene.preScopeRange ?? 140, 115, 240),
        scopeZoomPref: gene.scopeZoomPref >= 2 ? 2 : 1,
        cornerHoldSec: clamp(gene.cornerHoldSec ?? 1.15, 0.55, 1.85),
        holdPatience: clamp(gene.holdPatience ?? 0.65, 0.25, 0.95),
        postKillShiftBias: clamp(gene.postKillShiftBias ?? 0.65, 0.20, 0.95),
        standoffAggro: clamp(gene.standoffAggro ?? 0.55, 0.20, 0.90)
    };
}

export function getActiveSituationalTactic(phaseKey) {
    if (!isEvolutionActive()) return null;
    ensureRoundContextStarted();
    loadBrain();
    if (!roundCtx.activeSit[phaseKey]) {
        const chosen = selectFromPool(brain.situational[phaseKey], null, brain.roundsProcessed, PROBATION_TRIALS);
        roundCtx.activeSit[phaseKey] = chosen;
        if (chosen) chosen.lastUsedRound = brain.roundsProcessed;
    }
    return roundCtx.activeSit[phaseKey];
}

export function getBotMicroGenes(bot, dist = 300) {
    if (!isEvolutionActive() || !bot) return null;
    ensureRoundContextStarted();
    const bucket = getRangeBucket(dist);
    loadBrain();
    const curRound = matchState.roundNumber || 1;
    if (!bot._evoMicro || bot._evoMicroRound !== curRound) {
        bot._evoMicro = {};
        bot._evoMicroRound = curRound;
    }
    if (!bot._evoMicro[bucket]) {
        const gene = selectFromPool(brain.micro[bucket], null, brain.roundsProcessed, MICRO_PROBATION_TRIALS);
        bot._evoMicro[bucket] = gene;
    }
    const chosen = bot._evoMicro[bucket];
    if (chosen) {
        const st = getBotStat(bot);
        st.microByRange[bucket] = chosen;
    }
    return chosen;
}

export function getDiscoveredOffAngleForBot(bot, refX, refY, maxDist = 420) {
    if (!isEvolutionActive()) return null;
    const roleGene = getBotRoleGenes(bot);
    if (bot.team === 'T' && !c4State.isPlanted && world.livingT.length >= 2) {
        if (bot.hasC4) return null;
        const tCall = world.tActiveTeamCall;
        const isAllowedLurker = Boolean(tCall && (bot.id === tCall.lurkerBotId || bot.id === tCall.fakeBotId));
        const isDefaultHoldMode = Boolean(world.tDefaultState?.active && world.tDefaultState.round === matchState.roundNumber);
        const isPickOrSupport = isDefaultHoldMode ||
            bot.archetype === 'AWPER' ||
            bot.archetype === 'SUPPORT' ||
            (bot.archetype === 'ANCHOR' && getBotRoundRoll(bot, 'tPrePlantSpot') <= clamp(0.25 + (roleGene?.lurkBias ?? 0.30) * 0.65, 0.25, 0.78));
        if (!isAllowedLurker && !isPickOrSupport) return null;
    } else if (bot.team === 'CT' && !c4State.isPlanted && roleGene && Number.isFinite(roleGene.lurkBias)) {
        if (getBotRoundRoll(bot, 'ctOffAngleLurk') > clamp(0.30 + roleGene.lurkBias * 0.65, 0.30, 0.92)) {
            return null;
        }
    }
    loadBrain();
    const rigor = getStageRigor();
   const phase = c4State.isPlanted ? 'POST_PLANT' : 'PRE_PLANT';
    const isAWP = bot.getEquippedKey?.() === 'AWP' || bot.archetype === 'AWPER';
    const awpLock = world.awpClusterLocks?.[bot.team];
    const preventActive = Boolean(
        !isAWP && awpLock && awpLock.round === matchState.roundNumber &&
        world.gameTime < awpLock.expiresAt && awpLock.mode === 'AWP_PREVENT' && awpLock.awpPos
    );
    const pool = (brain.discoveredSpots || []).filter(sp =>
        sp.side === bot.team &&
        sp.phase === phase &&
        (sp.fitness ?? 0.5) >= rigor.spotMinFit &&
        Math.hypot(sp.x - refX, sp.y - refY) <= maxDist &&
        !(preventActive && getMapLineOfSight(sp.x, sp.y, awpLock.awpPos.x, awpLock.awpPos.y)) &&
        !checkWallCollision(sp.x, sp.y, (bot.radius || 18) + 4)
    );
    if (pool.length === 0) return null;
    const sniperPool = isAWP ? pool.filter(sp => sp.isSniper || (sp.sightDist || 0) >= 340) : [];
    const targetPool = sniperPool.length > 0 ? sniperPool : pool;
    return selectFromPool(targetPool, null, brain.roundsProcessed, PROBATION_TRIALS);
}

export function getDiscoveredSniperSpotForBot(bot, refX, refY, maxDist = 640) {
    if (!isEvolutionActive() || !bot) return null;
    loadBrain();
    const rigor = getStageRigor();
    const phase = c4State.isPlanted ? 'POST_PLANT' : 'PRE_PLANT';
    const pool = (brain.discoveredSpots || []).filter(sp =>
        sp.side === bot.team &&
        sp.phase === phase &&
        (sp.fitness ?? 0.5) >= rigor.spotMinFit &&
        (sp.isSniper || (sp.sightDist || 0) >= 360) &&
        Math.hypot(sp.x - refX, sp.y - refY) <= maxDist &&
        !checkWallCollision(sp.x, sp.y, (bot.radius || 18) + 4)
    );
    if (pool.length === 0) return null;
    return selectFromPool(pool, null, brain.roundsProcessed, PROBATION_TRIALS);
}
export function getDiscoveredZonePockets(bot, refX, refY, maxDist = 520, limit = 2) {
    if (!isEvolutionActive() || !bot) return [];
    loadBrain();
    const rigor = getStageRigor();
    const phase = c4State.isPlanted ? 'POST_PLANT' : 'PRE_PLANT';
    const isAWP = bot.getEquippedKey?.() === 'AWP' || bot.archetype === 'AWPER';
    const awpLock = world.awpClusterLocks?.[bot.team];
    const preventActive = Boolean(
        !isAWP && awpLock && awpLock.round === matchState.roundNumber &&
        world.gameTime < awpLock.expiresAt && awpLock.mode === 'AWP_PREVENT' && awpLock.awpPos
    );
    const matches = (brain.discoveredSpots || [])
        .filter(sp =>
            sp.side === bot.team &&
            sp.phase === phase &&
            (sp.fitness ?? 0.5) >= rigor.spotMinFit &&
            Math.hypot(sp.x - refX, sp.y - refY) <= maxDist &&
            !(preventActive && getMapLineOfSight(sp.x, sp.y, awpLock.awpPos.x, awpLock.awpPos.y)) &&
            !checkWallCollision(sp.x, sp.y, (bot.radius || 18) + 4)
        )
        .sort((a, b) => {
            const aSniperBoost = isAWP && (a.isSniper || (a.sightDist || 0) >= 340) ? 0.25 : 0;
            const bSniperBoost = isAWP && (b.isSniper || (b.sightDist || 0) >= 340) ? 0.25 : 0;
            return ((b.fitness || 0) + bSniperBoost) - ((a.fitness || 0) + aSniperBoost);
        })
        .slice(0, limit);

    return matches.map(sp => {
        const watchX = Math.max(80, Math.min(2480, Math.round(sp.x + Math.cos(sp.angle || 0) * 260)));
        const watchY = Math.max(80, Math.min(1920, Math.round(sp.y + Math.sin(sp.angle || 0) * 260)));
        return {
            id: sp.id,
            x: sp.x,
            y: sp.y,
            peekX: sp.x,
            peekY: sp.y,
            watchX,
            watchY,
            laneGroup: `EVO_DISCOVERED_${sp.id}`,
            weight: 22 + Math.round((sp.fitness || 0.5) * 10)
        };
    });
}

export function getEffectivePostPlantConfig() {
    if (!isEvolutionActive()) return null;
    const base = getActiveSituationalTactic('POST_PLANT_T');
    const dir = getReflectionDirectives();
    if (!base && !dir) return null;
    return {
        smokeBaitMode: dir?.forceSmokeDecoyOutside ? 'DECOY_OUTSIDE' : (base?.smokeBaitMode || 'DECOY_OUTSIDE'),
        repositionSec: dir?.repositionSecOverride ?? (base?.repositionSec || 7.5)
    };
}

export function getEffectiveRetakeConfig() {
    if (!isEvolutionActive()) return null;
    const base = getActiveSituationalTactic('RETAKE_CT');
    const dir = getReflectionDirectives();
    if (!base && !dir) return null;
    return {
        fakeDefuseCap: dir?.fakeDefuseCapOverride ?? (base?.fakeDefuseCap ?? 1),
        smokeBeforeDefuse: dir?.forceSmokeBeforeDefuse ?? (base?.smokeBeforeDefuse ?? true)
    };
}

// CT-specific defuse decision genome (Fake vs. Insist-Stick on Teammate Cover or Far Enemy)
export function getActiveCTDefuseTactic(forTelemetry = false) {
    if (!isEvolutionActive()) return null;
    ensureRoundContextStarted();
    loadBrain();
    if (!roundCtx.activeCTDefuse) {
        const chosen = selectFromPool(brain.ctDefuse, null, brain.roundsProcessed, PROBATION_TRIALS);
        roundCtx.activeCTDefuse = chosen;
        if (chosen) chosen.lastUsedRound = brain.roundsProcessed;
    }
    return roundCtx.activeCTDefuse;
}

export function onEvoCTDefuseDecision(bot, tactic, reason = '') {
    if (!isEvolutionActive() || !bot || bot.team !== 'CT') return;
    const ctdGene = getActiveCTDefuseTactic(true);
    roundCtx.ctDefuse.attempted = true;
    if (isEvolvedMutation(ctdGene)) {
        triggerBotMutationPopup(bot, 'CT', 'ACTIVATED', `CTD_${ctdGene.id}`);
    }

    if (tactic === 'STICK_DEFUSE') {
        roundCtx.ctDefuse.stuckDecisions += 1;
        bot._evoLastStickTime = world.gameTime;
        bot._evoLastStickReason = reason || 'PRESSURE';
    } else if (tactic === 'FAKE_DEFUSE') {
        roundCtx.ctDefuse.fakeDecisions += 1;
        roundCtx.ctDefuse.lastFakeTime = world.gameTime;
    }
}

// T-specific plant timing & fake-plant bait genome
export function getActiveTPlantTactic(forTelemetry = false) {
    if (!isEvolutionActive()) return null;
    ensureRoundContextStarted();
    loadBrain();
    if (!roundCtx.activeTPlant) {
        const chosen = selectFromPool(brain.tPlant, null, brain.roundsProcessed, PROBATION_TRIALS);
        roundCtx.activeTPlant = chosen;
        if (chosen) chosen.lastUsedRound = brain.roundsProcessed;
    }
    return roundCtx.activeTPlant;
}

export function onEvoTPlantDecision(bot, tactic, reason = '') {
    if (!isEvolutionActive() || !bot || bot.team !== 'T') return;
    const tplGene = getActiveTPlantTactic(true);
    roundCtx.tPlant.attempted = true;
    if (isEvolvedMutation(tplGene) && tactic !== 'PLANT_COMPLETE') {
        triggerBotMutationPopup(bot, 'T', 'ACTIVATED', `TPL_${tplGene.id}`);
    }

    if (tactic === 'STICK_PLANT') {
        bot._evoLastPlantLockTime = world.gameTime;
        bot._evoLastPlantReason = reason || 'SOLO_CLEAR';
    } else if (tactic === 'FAKE_PLANT') {
        roundCtx.tPlant.fakeDecisions += 1;
        roundCtx.tPlant.lastFakeTime = world.gameTime;
    } else if (tactic === 'PLANT_COMPLETE') {
        roundCtx.tPlant.plantCompleted = true;
    }
}

// T-specific anti-defuse genome (delay vs. scare-peek vs. commit + smoke-spray offset/sweep)
export function getActiveTAntiDefuseTactic(forTelemetry = false) {
    if (!isEvolutionActive()) return null;
    ensureRoundContextStarted();
    loadBrain();
    if (!roundCtx.activeTAntiDefuse) {
        const chosen = selectFromPool(brain.tAntiDefuse, null, brain.roundsProcessed, PROBATION_TRIALS);
        roundCtx.activeTAntiDefuse = chosen;
        if (chosen) chosen.lastUsedRound = brain.roundsProcessed;
    }
    return roundCtx.activeTAntiDefuse;
}

export function onEvoTAntiDefuseAction(bot, actionType) {
    if (!isEvolutionActive() || !bot || bot.team !== 'T') return;
    const tadGene = getActiveTAntiDefuseTactic(true);
    roundCtx.tAntiDefuse.contested = true;
    if (isEvolvedMutation(tadGene)) {
        triggerBotMutationPopup(bot, 'T', 'ACTIVATED', `TAD_${tadGene.id}`);
    }
    bot._evoLastAntiDefuseTime = world.gameTime;
    bot._evoLastAntiDefuseMode = actionType || 'COMMIT_CONTEST';

    if (actionType === 'SCARE_PEEK') {
        roundCtx.tAntiDefuse.scarePeeks += 1;
    } else if (actionType === 'SMOKE_SPRAY' || actionType === 'SMOKE_SPRAY_BOMB') {
        roundCtx.tAntiDefuse.smokeSprays += 1;
    }
}

// Suspicion Pre-Fire & Hot-Angle Probe genome
export function getActivePrefireProbeTactic(forTelemetry = false) {
    if (!isEvolutionActive()) return null;
    ensureRoundContextStarted();
    loadBrain();
    if (!roundCtx.activePrefireProbe) {
        const chosen = selectFromPool(brain.prefireProbe, null, brain.roundsProcessed, PROBATION_TRIALS);
        roundCtx.activePrefireProbe = chosen;
        if (chosen) chosen.lastUsedRound = brain.roundsProcessed;
    }
    return roundCtx.activePrefireProbe;
}

export function getEvolvedHotAngleTarget(bot, maxRange = null, forwardAxis = null) {
    if (!isEvolutionActive() || !bot || !bot.isBot) return null;
    const gene = getActivePrefireProbeTactic();
    if (!gene) return null;
    loadBrain();
    const hotAngles = brain.playerTendencies?.hotAngles || [];
    if (hotAngles.length === 0) return null;

    const curPhase = c4State.isPlanted ? 'POST_PLANT' : 'PRE_PLANT';
    const minCount = gene.minHotCount ?? 2;
    const rangeCap = (maxRange !== null && maxRange !== undefined)
        ? Math.max(maxRange, gene.probeRange ?? 470)
        : (gene.probeRange ?? 470);
    let best = null;
    let bestScore = -Infinity;

    for (let i = 0; i < hotAngles.length; i++) {
        const h = hotAngles[i];
        const freshLastRound = (h?.lastRound || 0) >= (brain.roundsProcessed || 0);
        if (!h || h.side === bot.team || ((h.count || 0) < minCount && !freshLastRound)) continue;
        if (h.phase && h.phase !== curPhase) continue;
        if (c4State.isPlanted && h.site && h.site !== 'MID' && c4State.plantSite && h.site !== c4State.plantSite) continue;
        const d = Math.hypot(h.x - bot.x, h.y - bot.y);
        if (d < 85 || d > rangeCap) continue;

        if (forwardAxis !== null && forwardAxis !== undefined) {
            const ang = Math.atan2(h.y - bot.y, h.x - bot.x);
            let diff = ang - forwardAxis;
            while (diff > Math.PI) diff -= Math.PI * 2;
            while (diff < -Math.PI) diff += Math.PI * 2;
            if (Math.abs(diff) > 1.35) continue;
        }

        const score = (h.count || 1) * 90 - d * 0.18;
        if (score > bestScore) {
            bestScore = score;
            best = { x: h.x, y: h.y, count: h.count, side: h.side, phase: h.phase || curPhase, dist: d, gene };
        }
    }
    return best;
}

// Cross-game danger spots for DOOM+ (merges phase-matched hotAngles + spotCounterplay for the bot's side)
export function getPersistentDangerSpotsForBot(bot, phase = null, maxDist = 900) {
    if (!isEvolutionActive() || !bot || !bot.team) return [];
    loadBrain();

    const targetPhase = phase || (c4State.isPlanted ? 'POST_PLANT' : 'PRE_PLANT');
    const results = [];
    const addSpot = (x, y, count) => {
        if (!Number.isFinite(x) || !Number.isFinite(y)) return;
        const dist = Math.hypot(x - bot.x, y - bot.y);
        if (dist > maxDist) return;
        const existing = results.find(r => Math.hypot(r.x - x, r.y - y) < 135);
        if (existing) {
            if (count > existing.count) existing.count = count;
            return;
        }
        results.push({ x, y, count, dist });
    };

    const hotAngles = brain.playerTendencies?.hotAngles || [];
    for (let i = 0; i < hotAngles.length; i++) {
        const h = hotAngles[i];
        if (!h || h.side === bot.team || (h.count || 0) < 1.0) continue;
        if (h.phase && h.phase !== targetPhase) continue;
        if (targetPhase === 'POST_PLANT' && c4State.plantSite && h.site && h.site !== 'MID' && h.site !== c4State.plantSite) continue;
        addSpot(h.x, h.y, h.count || 1.0);
    }

    const counterSpots = brain.spotCounterplay || [];
    for (let i = 0; i < counterSpots.length; i++) {
        const sp = counterSpots[i];
        if (!sp || sp.side !== bot.team || (sp.phase || 'PRE_PLANT') !== targetPhase) continue;
        const trials = COUNTERPLAY_MODES.reduce((sum, m) => sum + (sp.modes?.[m]?.trials || 0), 0);
        addSpot(sp.x, sp.y, Math.min(4, 1.15 + trials * 0.4));
    }

    results.sort((a, b) => (b.count * 80 - b.dist * 0.15) - (a.count * 80 - a.dist * 0.15));
    return results;
}

export function getPersistentPostPlantMemory(memKey, siteKey) {
    if (!isEvolutionActive()) return null;
    if (memKey !== 'CT_HOLD' && memKey !== 'T_RETAKE') return null;
    const sKey = siteKey === 'B' ? 'B' : 'A';
    loadBrain();
    return brain.persistentPostPlant?.[memKey]?.[sKey] || null;
}

export function savePersistentPostPlantMemory(memKey, siteKey, zoneMap, spotList) {
    if (!isEvolutionActive()) return;
    if (memKey !== 'CT_HOLD' && memKey !== 'T_RETAKE') return;
    const sKey = siteKey === 'B' ? 'B' : 'A';
    loadBrain();

    if (!brain.persistentPostPlant) {
        brain.persistentPostPlant = {
            CT_HOLD:  { A: { zones: {}, spots: [] }, B: { zones: {}, spots: [] } },
            T_RETAKE: { A: { zones: {}, spots: [] }, B: { zones: {}, spots: [] } }
        };
    }
    const bucket = brain.persistentPostPlant[memKey]?.[sKey];
    if (!bucket) return;

    const curRound = (brain.roundsProcessed || 0) + 1;

    if (zoneMap && typeof zoneMap === 'object') {
        for (const id in zoneMap) {
            const z = zoneMap[id];
            if (!z || (z.heat || 0) < 0.55) continue;
            const prev = bucket.zones[id];
            const nextHeat = prev
                ? Math.min(5.0, Math.max(prev.heat * 0.85, z.heat))
                : Math.min(5.0, z.heat);
            bucket.zones[id] = {
                heat: Number(nextHeat.toFixed(2)),
                lastPos: z.lastPos ? { x: Math.round(z.lastPos.x), y: Math.round(z.lastPos.y) } : (prev?.lastPos || null),
                lastRound: curRound
            };
        }
    }

    if (Array.isArray(spotList)) {
        for (let i = 0; i < spotList.length; i++) {
            const sp = spotList[i];
            if (!sp || !Number.isFinite(sp.x) || !Number.isFinite(sp.y) || (sp.weight || 0) < 0.70) continue;
            const existing = bucket.spots.find(s => Math.hypot(s.x - sp.x, s.y - sp.y) < 115);
            if (existing) {
                existing.x = Math.round(existing.x * 0.65 + sp.x * 0.35);
                existing.y = Math.round(existing.y * 0.65 + sp.y * 0.35);
                existing.weight = Number(Math.min(5.0, Math.max(existing.weight * 0.85, sp.weight)).toFixed(2));
                if (sp.zoneId) existing.zoneId = sp.zoneId;
                if (sp.routeId) existing.routeId = sp.routeId;
                if (sp.isOffSite !== undefined) existing.isOffSite = Boolean(sp.isOffSite);
                existing.lastRound = curRound;
            } else {
                bucket.spots.push({
                    x: Math.round(sp.x),
                    y: Math.round(sp.y),
                    weight: Number(Math.min(5.0, sp.weight).toFixed(2)),
                    zoneId: sp.zoneId || null,
                    routeId: sp.routeId || null,
                    isOffSite: Boolean(sp.isOffSite),
                    lastRound: curRound
                });
            }
        }
        if (bucket.spots.length > 10) {
            bucket.spots.sort((a, b) => (b.weight || 0) - (a.weight || 0));
            bucket.spots.length = 10;
        }
    }
}

export function getPersistentCTChokeMemory() {
    if (!isEvolutionActive()) return {};
    loadBrain();
    if (!brain.persistentCTChokes || typeof brain.persistentCTChokes !== 'object') {
        brain.persistentCTChokes = {};
    }
    return brain.persistentCTChokes;
}

export function savePersistentCTChokeMemory(chokeId, rushCount, avgContactTime) {
    if (!isEvolutionActive() || !chokeId) return;
    if (!Number.isFinite(rushCount) || !Number.isFinite(avgContactTime)) return;
    loadBrain();
    if (!brain.persistentCTChokes || typeof brain.persistentCTChokes !== 'object') {
        brain.persistentCTChokes = {};
    }
    const prev = brain.persistentCTChokes[chokeId];
    const clampedRush = clamp(Number(rushCount), 0, 4);
    const clampedTime = clamp(Number(avgContactTime), 4.0, 32.0);
    brain.persistentCTChokes[chokeId] = {
        rushCount: prev ? Number((prev.rushCount * 0.45 + clampedRush * 0.55).toFixed(2)) : Number(clampedRush.toFixed(2)),
        avgContactTime: prev ? Number((prev.avgContactTime * 0.55 + clampedTime * 0.45).toFixed(2)) : Number(clampedTime.toFixed(2)),
        lastRound: (brain.roundsProcessed || 0) + 1
    };
    saveBrain();
}

function ensurePersistentPathMemory() {
    loadBrain();
    if (!brain.persistentPathMemory || typeof brain.persistentPathMemory !== 'object') {
        brain.persistentPathMemory = {
            T:  { nodes: {}, prongs: {}, dangerNodes: [] },
            CT: { nodes: {}, portals: {}, dangerNodes: [] }
        };
    }
    if (!brain.persistentPathMemory.T) brain.persistentPathMemory.T = { nodes: {}, prongs: {}, dangerNodes: [] };
    if (!brain.persistentPathMemory.T.nodes) brain.persistentPathMemory.T.nodes = {};
    if (!brain.persistentPathMemory.T.prongs) brain.persistentPathMemory.T.prongs = {};
    if (!brain.persistentPathMemory.CT) brain.persistentPathMemory.CT = { nodes: {}, portals: {}, dangerNodes: [] };
    if (!brain.persistentPathMemory.CT.nodes) brain.persistentPathMemory.CT.nodes = {};
    if (!brain.persistentPathMemory.CT.portals) brain.persistentPathMemory.CT.portals = {};
    return brain.persistentPathMemory;
}

export function recordPersistentPathUsage(team, kind, id) {
    if (!isEvolutionActive() || !team || !id) return;
    ensureRoundContextStarted();
    if (!roundCtx.usedPaths) {
        roundCtx.usedPaths = { T: { nodes: new Set(), prongs: new Set() }, CT: { nodes: new Set(), portals: new Set() } };
    }
    if (team === 'T' && kind === 'NODE') roundCtx.usedPaths.T.nodes.add(id);
    else if (team === 'T' && kind === 'PRONG') roundCtx.usedPaths.T.prongs.add(id);
    else if (team === 'CT' && kind === 'NODE') roundCtx.usedPaths.CT.nodes.add(id);
    else if (team === 'CT' && kind === 'PORTAL') roundCtx.usedPaths.CT.portals.add(id);
}

export function recordPlayerPathObservation(team, kind, id) {
    if (!isEvolutionActive() || world.gameMode === 'PRACTICE' || !team || !id) return;
    ensureRoundContextStarted();
    if (!roundCtx.playerPaths) {
        roundCtx.playerPaths = { T: { nodes: new Set(), prongs: new Set() }, CT: { nodes: new Set(), portals: new Set() } };
    }
    if (team === 'T' && kind === 'NODE') roundCtx.playerPaths.T.nodes.add(id);
    else if (team === 'T' && kind === 'PRONG') roundCtx.playerPaths.T.prongs.add(id);
    else if (team === 'CT' && kind === 'NODE') roundCtx.playerPaths.CT.nodes.add(id);
    else if (team === 'CT' && kind === 'PORTAL') roundCtx.playerPaths.CT.portals.add(id);
}

export function recordPlayerRetakeStageObservation(portalName, x, y, hp = 100) {
    if (!isEvolutionActive() || world.gameMode === 'PRACTICE' || !portalName || !Number.isFinite(x) || !Number.isFinite(y)) return;
    ensureRoundContextStarted();
    if (!roundCtx.playerRetakeStages) roundCtx.playerRetakeStages = {};
    const now = world.gameTime;
    const prev = roundCtx.playerRetakeStages[portalName];
    if (!prev) {
        roundCtx.playerRetakeStages[portalName] = {
            portalName,
            x: Math.round(x),
            y: Math.round(y),
            hpStart: hp,
            holdSec: 0.25,
            lastTime: now,
            tookHeavyDmg: false
        };
    } else {
        const dt = clamp(now - prev.lastTime, 0, 0.5);
        prev.x = Math.round(prev.x * 0.75 + x * 0.25);
        prev.y = Math.round(prev.y * 0.75 + y * 0.25);
        prev.holdSec += dt;
        prev.lastTime = now;
        if (hp <= prev.hpStart - 25) prev.tookHeavyDmg = true;
    }
}

export function recordPlayerHoldObservation(player, phase, sightDist = 240) {
    if (!isEvolutionActive() || world.gameMode === 'PRACTICE' || !player || player.isDead) return;
    ensureRoundContextStarted();
    if (!Array.isArray(roundCtx.playerHolds)) roundCtx.playerHolds = [];
    const now = world.gameTime;
    const isSniper = player.getEquippedKey?.() === 'AWP';
    const existing = roundCtx.playerHolds.find(h =>
        h.phase === phase && h.side === player.team && Math.hypot(h.x - player.x, h.y - player.y) < 75
    );
    if (existing) {
        const dt = clamp(now - existing.lastTime, 0, 0.5);
        existing.x = Math.round(existing.x * 0.8 + player.x * 0.2);
        existing.y = Math.round(existing.y * 0.8 + player.y * 0.2);
        existing.angle = player.angle || existing.angle;
        existing.holdSec += dt;
        existing.lastTime = now;
        existing.sightDist = Math.max(existing.sightDist, Math.round(sightDist));
        if (isSniper) existing.isSniper = true;
    } else {
        roundCtx.playerHolds.push({
            x: Math.round(player.x),
            y: Math.round(player.y),
            angle: player.angle || 0,
            side: player.team,
            phase,
            isSniper,
            sightDist: Math.round(sightDist),
            holdSec: 0.25,
            lastTime: now
        });
        if (roundCtx.playerHolds.length > 10) {
            roundCtx.playerHolds.sort((a, b) => b.holdSec - a.holdSec);
            roundCtx.playerHolds.length = 10;
        }
    }
}

export function getPersistentNodeCost(team, nodeId, x, y, phase = 'PRE_PLANT') {
    if (!isEvolutionActive() || (team !== 'T' && team !== 'CT')) return 0;
    const pm = ensurePersistentPathMemory();
    let cost = 0;

    // 1. Node win/loss fitness bias (negative bonus down to -135 keeps Dijkstra strictly non-negative with 140 baseline)
    if (nodeId && pm[team]?.nodes?.[nodeId]) {
        const entry = pm[team].nodes[nodeId];
        if ((entry.trials || 0) >= 1) {
            const fit = entry.fitness ?? 0.50;
            cost += Math.round(clamp((0.50 - fit) * 420, -135, 220));
        }
    }

    // 2. Cross-game death danger along this coordinate/phase (keep post-plant CT retake flanks unrestricted)
    if (Number.isFinite(x) && Number.isFinite(y) && !(team === 'CT' && phase === 'POST_PLANT')) {
        const dangers = pm[team]?.dangerNodes || [];
        let dangerPenalty = 0;
        for (let i = 0; i < dangers.length; i++) {
            const d = dangers[i];
            if (!d || (d.phase && d.phase !== phase)) continue;
            const dist = Math.hypot(d.x - x, d.y - y);
            if (dist < 185) {
                const prox = 1 - (dist / 185);
                dangerPenalty += prox * Math.min(260, (d.deaths || 1) * 85);
            }
        }
        cost += Math.round(Math.min(340, dangerPenalty));
    }

    return clamp(cost, -135, 420);
}

export function getPersistentProngBonus(prongId) {
    if (!isEvolutionActive() || !prongId) return 0;
    const pm = ensurePersistentPathMemory();
    const entry = pm.T.prongs?.[prongId];
    if (!entry || (entry.trials || 0) < 1) return 0;
    const confidence = clamp((entry.trials || 0) / 4, 0.25, 1.0);
    return Math.round(clamp(((entry.fitness ?? 0.50) - 0.50) * 260 * confidence, -120, 120));
}

export function getPersistentRetakePortalBonus(portalName) {
    if (!isEvolutionActive() || !portalName) return 0;
    const pm = ensurePersistentPathMemory();
    const entry = pm.CT.portals?.[portalName];
    if (!entry || (entry.trials || 0) < 1) return 0;
    const confidence = clamp((entry.trials || 0) / 4, 0.25, 1.0);
    return Math.round(clamp(((entry.fitness ?? 0.50) - 0.50) * 260 * confidence, -120, 120));
}

function ensureRetakeReadyZones() {
    loadBrain();
    if (!brain.retakeReadyZones || typeof brain.retakeReadyZones !== 'object') {
        brain.retakeReadyZones = {};
    }
    return brain.retakeReadyZones;
}

// Selects a proven DOOM+ ready zone for a retake portal (or returns null to explore a fresh off-sight corner)
export function getLearnedRetakeReadyZone(bot, portalName, baseAnchor, siteRect, allies = []) {
    if (!isEvolutionActive() || !bot || !portalName) return null;
    const map = ensureRetakeReadyZones();
    const list = map[portalName];
    if (!Array.isArray(list) || list.length === 0) return null;

    const rad = bot.radius || 18;
    const valid = list.filter(sp => {
        if (!sp || !Number.isFinite(sp.x) || !Number.isFinite(sp.y)) return false;
        if ((sp.fitness ?? 0.5) < 0.44) return false;
        if (Math.hypot(sp.x - baseAnchor.x, sp.y - baseAnchor.y) > 220) return false;
        if (checkWallCollision(sp.x, sp.y, rad + 4)) return false;
        if (siteRect && isInsideExpandedSite(sp.x, sp.y, siteRect)) return false;
        if (isInsideSmoke(sp.x, sp.y, 18)) return false;
        if (getMapLineOfSight(sp.x, sp.y, c4State.plantX, c4State.plantY)) return false;
        if (world.firePatches.some(f => f && f.life > 0.5 && Math.hypot(f.x - sp.x, f.y - sp.y) < (f.radius + rad + 18))) {
            return false;
        }
        if (allies.some(a => {
            const aPos = a._retakeStageState?.anchor || a.retakeAssignment?.stagePos;
            return aPos && Math.hypot(aPos.x - sp.x, aPos.y - sp.y) < 72;
        })) return false;
        return true;
    });

    if (valid.length === 0) return null;

    valid.sort((a, b) => (b.fitness || 0) - (a.fitness || 0));
    const topFit = valid[0].fitness ?? 0.5;
    // Explore fresh corners more often while pool is small or best spot is mediocre
    const exploreChance = (valid.length < 3 || topFit < 0.56) ? 0.30 : 0.14;
    if (rnd() < exploreChance) return null;

    const chosen = selectFromPool(valid, null, brain.roundsProcessed || 0, PROBATION_TRIALS) || valid[0];
    if (chosen && (chosen.trials || 0) >= 2 && (chosen.fitness ?? 0.5) >= 0.58) {
        triggerBotMutationPopup(bot, 'CT', 'ACTIVATED', `RRZ_${portalName}_${chosen.id}`);
    }
    return chosen ? { x: chosen.x, y: chosen.y, spotId: chosen.id } : null;
}

// Penalizes previously ambushed / low-fitness waiting coordinates during off-sight corner exploration
export function getRetakeReadyZonePenalty(portalName, x, y) {
    if (!isEvolutionActive() || !portalName || !Number.isFinite(x) || !Number.isFinite(y)) return 0;
    const map = ensureRetakeReadyZones();
    const list = map[portalName];
    if (!Array.isArray(list) || list.length === 0) return 0;

    let penalty = 0;
    for (let i = 0; i < list.length; i++) {
        const sp = list[i];
        if (!sp) continue;
        const d = Math.hypot(sp.x - x, sp.y - y);
        if (d > 110) continue;
        const prox = 1 - (d / 110);
        if ((sp.fitness ?? 0.5) < 0.44 || (sp.ambushed || 0) >= 1) {
            penalty += prox * (160 + (sp.ambushed || 0) * 65);
        }
    }
    return Math.round(penalty);
}

// Tracks a CT bot's live waiting session at its chosen ready zone
export function onEvoRetakeStageTick(bot, portalName, anchorX, anchorY) {
    if (!isEvolutionActive() || !bot || !bot.isBot || bot.team !== 'CT' || !portalName) return;
    ensureRoundContextStarted();
    if (!roundCtx.retakeStageSessions) roundCtx.retakeStageSessions = {};

    const now = world.gameTime;
    const existing = roundCtx.retakeStageSessions[bot.id];
    if (!existing || existing.portalName !== portalName) {
        roundCtx.retakeStageSessions[bot.id] = {
            bot,
            portalName,
            x: Math.round(anchorX),
            y: Math.round(anchorY),
            hpStart: bot.health || 100,
            startTime: now,
            lastActiveAt: now,
            ambushKills: 0,
            tookHeavyStageDmg: false,
            diedWhileStaging: false
        };
        return;
    }

    existing.lastActiveAt = now;
    if ((bot.health || 100) <= existing.hpStart - 25) {
        existing.tookHeavyStageDmg = true;
    }
}

export function onEvoPrefireProbe(bot, sourceTag = 'HOT_ANGLE') {
    if (!isEvolutionActive() || !bot || !bot.isBot) return;
    const gene = getActivePrefireProbeTactic(true);
    roundCtx.prefireProbe.probesMade += 1;
    bot._evoLastProbeTime = world.gameTime;
    bot._evoLastProbeSource = sourceTag;
    if (isEvolvedMutation(gene)) {
        triggerBotMutationPopup(bot, 'GEN', 'ACTIVATED', `PFP_${gene.id}_${sourceTag}`);
    }
}
// Per-spot preshoot memory: DOOM learns which specific spots reward peek-sprays vs. which spots punish them
function findOrCreatePrefireSpot(side, x, y, createIfMissing = false) {
    loadBrain();
    if (!Array.isArray(brain.prefireSpotMemory)) brain.prefireSpotMemory = [];
    const phase = c4State.isPlanted ? 'POST_PLANT' : 'PRE_PLANT';
    const list = brain.prefireSpotMemory;
    const existing = list.find(s =>
        s && s.side === side && (s.phase || 'PRE_PLANT') === phase && Math.hypot(s.x - x, s.y - y) < 135
    );
    if (existing || !createIfMissing) return existing || null;

    const entry = {
        id: `PFS_${++brain.nextId}`,
        side,
        phase,
        x: Math.round(x),
        y: Math.round(y),
        attempts: 0,
        hits: 0,
        kills: 0,
        punishments: 0,
        sprayability: 0.55,
        preferredBurst: 6,
        lastRound: brain.roundsProcessed + 1
    };
    list.push(entry);
    if (list.length > 24) {
        list.sort((a, b) => ((b.attempts || 0) * 0.5 + (b.hits || 0) * 2) - ((a.attempts || 0) * 0.5 + (a.hits || 0) * 2));
        list.length = 24;
    }
    return entry;
}

export function getEvoPrefireSpotProfile(bot, x, y) {
    if (!isEvolutionActive() || !bot || !bot.isBot) {
        return { sprayability: 0.55, preferredBurst: 6, chanceMod: 0, isLearned: false };
    }
    const spot = findOrCreatePrefireSpot(bot.team, x, y, false);
    if (!spot || (spot.attempts || 0) < 1) {
        return { sprayability: 0.55, preferredBurst: 6, chanceMod: 0, isLearned: false };
    }
    const rigor = getStageRigor();
    const sprayability = clamp(spot.sprayability ?? 0.55, 0.08, 0.95);
    return {
        sprayability,
        preferredBurst: clamp(Math.round(spot.preferredBurst ?? 6), 4, 10),
        chanceMod: (sprayability - 0.55) * 0.75,
        isLearned: (spot.attempts || 0) >= rigor.spotMinTrials
    };
}

export function onEvoPrefireSpotStart(bot, x, y, sourceTag = 'KILLER_SPOT') {
    if (!isEvolutionActive() || !bot || !bot.isBot) return;
    ensureRoundContextStarted();
    const spot = findOrCreatePrefireSpot(bot.team, x, y, true);
    if (spot) {
        spot.attempts = (spot.attempts || 0) + 1;
        spot.x = Math.round(spot.x * 0.75 + x * 0.25);
        spot.y = Math.round(spot.y * 0.75 + y * 0.25);
        spot.lastRound = brain.roundsProcessed + 1;
        // Slight decay if a spot has been sprayed 3+ times with zero hits so bots don't spam dead walls
        if (spot.attempts >= 3 && (spot.hits || 0) === 0) {
            spot.sprayability = Number(clamp((spot.sprayability ?? 0.55) - 0.05, 0.12, 0.95).toFixed(2));
        }
    }
    bot._evoLastPrefireSpot = {
        x,
        y,
        spotId: spot?.id || null,
        time: world.gameTime,
        sourceTag,
        hitCredited: false
    };
    onEvoPrefireProbe(bot, sourceTag);
}

// Unified Spot Counterplay: pairs WHERE to position with HOW to counter (UTIL_FLUSH, PRESHOOT_SWING, PREAIM_OFFANGLE, SMOKE_SCREEN)
const SPOT_COUNTERPLAY_CAP = 40;
const COUNTERPLAY_MODES = ['MOLOTOV_ZONE', 'UTIL_FLUSH', 'PRESHOOT_SWING', 'PREAIM_OFFANGLE', 'SMOKE_SCREEN'];

function makeDefaultCounterplayModes() {
    return {
        MOLOTOV_ZONE:    { trials: 0, fitness: 0.56, bestPos: null, bestRatio: 0 },
        UTIL_FLUSH:      { trials: 0, fitness: 0.53, bestPos: null, bestRatio: 0 },
        PRESHOOT_SWING:  { trials: 0, fitness: 0.52, bestPos: null, bestRatio: 0 },
        PREAIM_OFFANGLE: { trials: 0, fitness: 0.52, bestPos: null, bestRatio: 0 },
        SMOKE_SCREEN:    { trials: 0, fitness: 0.50, bestPos: null, bestRatio: 0 }
    };
}

function findOrCreateCounterplaySpot(side, x, y, createIfMissing = false) {
    loadBrain();
    if (!Array.isArray(brain.spotCounterplay)) brain.spotCounterplay = [];
    const phase = c4State.isPlanted ? 'POST_PLANT' : 'PRE_PLANT';
    const list = brain.spotCounterplay;
    const existing = list.find(s =>
        s && s.side === side && (s.phase || 'PRE_PLANT') === phase && Math.hypot(s.x - x, s.y - y) < 140
    );
    if (existing || !createIfMissing) return existing || null;

    const entry = {
        id: `SCP_${++brain.nextId}`,
        side,
        phase,
        x: Math.round(x),
        y: Math.round(y),
        lastRound: brain.roundsProcessed + 1,
        modes: makeDefaultCounterplayModes()
    };
    list.push(entry);

    // Per-sector density cap (max 3 tracked spots per 260px on same side/phase) + global cap
    const sectorPeers = list.filter(s => s.side === side && s.phase === phase && Math.hypot(s.x - x, s.y - y) < 260);
    if (sectorPeers.length > 3) {
        const weakest = sectorPeers.sort((a, b) => (a.lastRound || 0) - (b.lastRound || 0))[0];
        const wIdx = list.indexOf(weakest);
        if (wIdx !== -1 && weakest !== entry) list.splice(wIdx, 1);
    }
    if (list.length > SPOT_COUNTERPLAY_CAP) {
        list.sort((a, b) => (b.lastRound || 0) - (a.lastRound || 0));
        list.length = SPOT_COUNTERPLAY_CAP;
    }
    return entry;
}

function applyCounterplayModeUpdate(spot, modeKey, outcomeFit, posCandidate = null, dmgRatio = 0, clearBadPos = false) {
    if (!spot || !spot.modes || !spot.modes[modeKey]) return;
    const m = spot.modes[modeKey];
    m.trials = (m.trials || 0) + 1;
    const alpha = m.trials <= 3 ? 0.34 : 0.20;
    m.fitness = Number(clamp((m.fitness ?? 0.52) * (1 - alpha) + outcomeFit * alpha, 0.08, 0.96).toFixed(3));
    spot.lastRound = brain.roundsProcessed + 1;

    const ratioBar = getStageRigor().spotRatioBar;
    if (clearBadPos) {
        m.bestPos = null;
        m.bestRatio = 0;
    } else if (posCandidate && !checkWallCollision(posCandidate.x, posCandidate.y, 20) &&
        dmgRatio >= Math.max(ratioBar, (m.bestRatio || 0) * 0.88)) {
        m.bestPos = { x: Math.round(posCandidate.x), y: Math.round(posCandidate.y) };
        m.bestRatio = Number(dmgRatio.toFixed(2));
    }
}

export function getEvoSpotCounterplay(bot, enemyX, enemyY) {
    if (!isEvolutionActive() || !bot || !bot.isBot || !Number.isFinite(enemyX) || !Number.isFinite(enemyY)) {
        return null;
    }
    const spot = findOrCreateCounterplaySpot(bot.team, enemyX, enemyY, false);
    if (!spot || !spot.modes) return null;

    const wepKey = bot.getEquippedKey?.();
    const isAWP = wepKey === 'AWP';
    const isAuto = ['AK47', 'M4A1', 'MP5', 'VECTOR'].includes(wepKey);
    const available = {
        MOLOTOV_ZONE: !isAWP && Boolean(bot.hasMolotov),
        UTIL_FLUSH: !isAWP && Boolean(bot.hasHE || bot.hasFlash || bot.hasMolotov),
        SMOKE_SCREEN: !isAWP && Boolean(bot.hasSmoke),
        PRESHOOT_SWING: isAuto && (bot.getCurrentClip?.() || 0) > 9,
        PREAIM_OFFANGLE: true
    };

    let bestMode = 'PREAIM_OFFANGLE';
    let bestScore = -Infinity;
    let totalTrials = 0;

    for (let i = 0; i < COUNTERPLAY_MODES.length; i++) {
        const mode = COUNTERPLAY_MODES[i];
        const m = spot.modes[mode] || { trials: 0, fitness: 0.50, bestPos: null };
        totalTrials += (m.trials || 0);
        if (!available[mode]) continue;
        // Untried modes get exploration bonus so losses immediately rotate counter-methods instead of blacklisting the lane
        const exploreBonus = (m.trials || 0) === 0 ? 0.11 : ((m.trials || 0) === 1 ? 0.04 : 0);
        const score = (m.fitness ?? 0.50) + exploreBonus;
        if (score > bestScore) {
            bestScore = score;
            bestMode = mode;
        }
    }

    const chosen = spot.modes[bestMode] || { fitness: 0.50, bestPos: null, bestRatio: 0 };
    const validCounterPos = (chosen.bestPos && !checkWallCollision(chosen.bestPos.x, chosen.bestPos.y, (bot.radius || 18) + 3))
        ? chosen.bestPos
        : null;

    const rigor = getStageRigor();
    return {
        spotId: spot.id,
        mode: bestMode,
        fitness: chosen.fitness ?? 0.50,
        counterPos: validCounterPos,
        bestRatio: chosen.bestRatio || 0,
        modes: spot.modes,
        isLearned: totalTrials >= rigor.spotMinTrials
    };
}

export function onEvoSpotCounterplayStart(bot, enemyX, enemyY, mode = 'PREAIM_OFFANGLE', usedPos = null) {
    if (!isEvolutionActive() || !bot || !bot.isBot || !COUNTERPLAY_MODES.includes(mode)) return;
    ensureRoundContextStarted();
    const spot = findOrCreateCounterplaySpot(bot.team, enemyX, enemyY, true);
    if (!spot) return;

    const st = getBotStat(bot);
    bot._evoActiveCounterplay = {
        spotId: spot.id,
        enemyX,
        enemyY,
        mode,
        botX: usedPos ? usedPos.x : bot.x,
        botY: usedPos ? usedPos.y : bot.y,
        startedAt: world.gameTime,
        dmgDealtStart: st.dmgDealt || 0,
        dmgTakenStart: st.dmgTaken || 0,
        resolved: false
    };

    spot.lastRound = brain.roundsProcessed + 1;
    const totalTrials = COUNTERPLAY_MODES.reduce((sum, k) => sum + (spot.modes[k]?.trials || 0), 0);
    if (totalTrials >= 2) {
        triggerBotMutationPopup(bot, bot.team, 'ACTIVATED', `SCP_${spot.id}_${mode}`);
    }
}

// Smoke-Spark Containment & Punish genome (timing, HE/Molotov rim placement & shoot-vs-hold discipline)
export function getActiveSmokePunishTactic(bot = null, markAttempt = false, forTelemetry = false) {
    if (!isEvolutionActive()) return null;
    ensureRoundContextStarted();
    loadBrain();
    if (!roundCtx.activeSmokePunish) {
        const chosen = selectFromPool(brain.smokePunish, null, brain.roundsProcessed, PROBATION_TRIALS);
        roundCtx.activeSmokePunish = chosen;
        if (chosen) chosen.lastUsedRound = brain.roundsProcessed;
    }
    const active = roundCtx.activeSmokePunish;
    if (markAttempt && active) {
        roundCtx.smokePunish.attempted = true;
        if (bot) {
            bot._evoSmokePunishCfg = active;
            if (isEvolvedMutation(active)) {
                triggerBotMutationPopup(bot, 'GEN', 'ACTIVATED', `SPU_${active.id}`);
            }
        }
    }
    return active;
}

export function getActiveSmokeBlindSprayTactic(bot = null, markAttempt = false) {
    if (!isEvolutionActive()) return null;
    ensureRoundContextStarted();
    loadBrain();
    if (!Array.isArray(brain.smokeBlindSpray) || brain.smokeBlindSpray.length === 0) {
        brain.smokeBlindSpray = makeDefaultSmokeBlindSpray();
    }
    if (!roundCtx.activeSmokeBlindSpray) {
        const chosen = selectFromPool(brain.smokeBlindSpray, null, brain.roundsProcessed, PROBATION_TRIALS);
        roundCtx.activeSmokeBlindSpray = chosen;
        if (chosen) chosen.lastUsedRound = brain.roundsProcessed;
    }
    const active = roundCtx.activeSmokeBlindSpray;
    if (markAttempt && active && bot) {
        bot._evoSmokeBlindCfg = active;
        if (isEvolvedMutation(active)) {
            triggerBotMutationPopup(bot, 'GEN', 'ACTIVATED', `SBS_${active.id}`);
        }
    }
    return active;
}

export function onEvoSmokeHitReactStart(bot, mode, gene = null, willFireBack = false) {
    if (!isEvolutionActive() || !bot || !bot.isBot) return;
    ensureRoundContextStarted();
    const activeGene = gene || getActiveSmokeBlindSprayTactic(bot, true);
    if (!activeGene) return;

    const now = world.gameTime;
    roundCtx.smokeBlindActivity = true;

    // Avoid duplicate episode entries for the same bot within 1.5s
    const existing = roundCtx.smokeBlindEvents.find(ev => !ev.resolved && ev.botId === bot.id && (now - ev.startTime) < 1.5);
    if (existing) {
        if (willFireBack) existing.firedBack = true;
        return;
    }

    roundCtx.smokeBlindEvents.push({
        bot,
        botId: bot.id,
        mode,
        gene: activeGene,
        firedBack: Boolean(willFireBack),
        startTime: now,
        evalAt: now + 2.2,
        hpAtStart: bot.health || 100,
        startX: bot.x,
        startY: bot.y,
        dmgDealt: 0,
        kills: 0,
        resolved: false
    });
}

function gradeSmokeHitEvent(ev, isPlayerKill = false) {
    if (!ev || ev.resolved) return null;
    ev.resolved = true;

    const b = ev.bot;
    const survived = Boolean(b && !b.isDead);
    const extraDmgTaken = survived ? Math.max(0, ev.hpAtStart - (b.health || 0)) : ev.hpAtStart;
    const movedDist = b ? Math.hypot(b.x - ev.startX, b.y - ev.startY) : 0;
    const exitedSmoke = survived && !isInsideSmoke(b.x, b.y, 12);

    let fit = 0.45;
    let tag = null;

    if (survived) {
        if (ev.kills > 0) {
            fit = 0.94;
        } else if (ev.dmgDealt >= 25) {
            fit = clamp(0.76 + (ev.dmgDealt / 220), 0.76, 0.90);
        } else if ((exitedSmoke || movedDist >= 75) && extraDmgTaken <= 20) {
            // Reward clean silent/off-axis evasion even with 0 shots fired
            fit = 0.72;
        } else if (extraDmgTaken <= 35) {
            fit = 0.58;
        } else {
            fit = 0.34;
        }
    } else {
        if (ev.kills > 0) {
            fit = 0.58;
        } else if (ev.firedBack) {
            fit = clamp(0.12 + (ev.dmgDealt / 320), 0.10, 0.24);
            tag = 'SMOKE_SHOT_PUNISHED';
        } else {
            fit = 0.18;
            tag = 'SMOKE_EVADE_FAILED';
        }
    }

    const g = ev.gene;
    if (g) {
        const rigor = getStageRigor();
        const weight = isPlayerKill ? 1.0 : 0.75;
        g.trials = (g.trials || 0) + weight;
        const baseAlpha = g.trials <= rigor.minTrials ? rigor.emaEarly : rigor.emaMature;
        const alpha = baseAlpha * weight;
        g.fitness = Number(clamp((g.fitness ?? 0.50) * (1 - alpha) + fit * alpha, 0.08, 0.96).toFixed(3));
    }

    if (tag) {
        roundCtx.smokeBlindTags.push(tag);
    }
    return tag;
}

function evaluatePendingSmokeHitEvents(forceFlush = false) {
    if (!isEvolutionActive() || !Array.isArray(roundCtx.smokeBlindEvents) || roundCtx.smokeBlindEvents.length === 0) return;
    const now = world.gameTime;
    for (let i = roundCtx.smokeBlindEvents.length - 1; i >= 0; i--) {
        const ev = roundCtx.smokeBlindEvents[i];
        if (!ev || ev.resolved) {
            roundCtx.smokeBlindEvents.splice(i, 1);
            continue;
        }
        const deadNow = Boolean(!ev.bot || ev.bot.isDead);
        if (!forceFlush && !deadNow && now < ev.evalAt) continue;
        gradeSmokeHitEvent(ev, false);
        roundCtx.smokeBlindEvents.splice(i, 1);
    }
}

export function getEffectiveCTUtilityShift(bot = null) {
    if (!isEvolutionActive()) return 0;
    const macroCT = getActiveMacroPlaybook('CT');
    const dir = getReflectionDirectives();
    const roleGene = bot ? getBotRoleGenes(bot) : null;
    const roleShift = (roleGene && Number.isFinite(roleGene.utilTimingShift)) ? roleGene.utilTimingShift : 0;
    const postureShift = macroCT?.posture === 'EARLY_UTILITY'
        ? -1.0
        : (macroCT?.posture === 'PASSIVE_HOLD' ? 0.8 : 0);
    const raw = (macroCT?.utilityTimingShift || 0) + postureShift + roleShift + (dir?.ctTempoShift || 0);
    return clamp(raw, -2.8, 2.8);
}

export function getEffectiveReloadConfig() {
    if (!isEvolutionActive()) {
        return {
            safeDist: 380,
            lullTopOffRatio: 0.55,
            cautiousClipRatio: 0.30,
            preferCover: true
        };
    }
    const b = loadBrain();
    const rd = b.reloadDiscipline || {};
    return {
        safeDist: clamp(rd.safeDist ?? 380, 260, 540),
        lullTopOffRatio: clamp(rd.lullTopOffRatio ?? 0.55, 0.38, 0.72),
        cautiousClipRatio: clamp(rd.cautiousClipRatio ?? 0.30, 0.14, 0.44),
        preferCover: rd.preferCover !== false
    };
}

const DEFAULT_UTIL_INTENT = {
    MOLOTOV:   { engageBias: 0.65, disengageBias: 0.74 },
    HEGRENADE: { engageBias: 0.65, disengageBias: 0.70 },
    FLASH:     { engageBias: 0.72, disengageBias: 0.62 },
    SMOKE:     { engageBias: 0.60, disengageBias: 0.76 }
};

export function getEffectiveUtilityConfig(bot = null) {
    const teamKey = bot?.team === 'CT' ? 'CT' : 'T';
    if (!isEvolutionActive()) {
        return {
            siteAttackUtilBias: 0.72,
            siteRetakeUtilBias: 0.78,
            flashAllyBuffer: 340,
            requireCoverUnderFire: true,
            chokeSaturationBias: 1.0,
            utilLeadBias: 0.65,
            utilTimingShift: 0,
            utilIntent: DEFAULT_UTIL_INTENT,
            purposeScores: makeDefaultPurposeScores()[teamKey]
        };
    }
    const b = loadBrain();
    const ud = b.utilityDiscipline || {};
    const roleGene = bot ? getBotRoleGenes(bot) : null;
    const roleLead = roleGene && Number.isFinite(roleGene.utilLeadBias) ? roleGene.utilLeadBias : 0.65;
    const roleShift = roleGene && Number.isFinite(roleGene.utilTimingShift) ? roleGene.utilTimingShift : 0;

    // Blend persistent team-learned purpose scores with this bot's mutated role gene preference
    const rawSide = ud.purposeScores?.[teamKey] || makeDefaultPurposeScores()[teamKey];
    const purposeScores = {
        BLOCK_VISION: {
            SMOKE: clamp((rawSide.BLOCK_VISION?.SMOKE ?? 0.55) + (roleGene?.blockVisionPref === 'SMOKE' ? 0.08 : 0), 0.15, 0.98),
            FLASH: clamp((rawSide.BLOCK_VISION?.FLASH ?? 0.50) + (roleGene?.blockVisionPref === 'FLASH' ? 0.08 : 0), 0.15, 0.98)
        },
        ZONE_OUT: {
            MOLOTOV:   clamp((rawSide.ZONE_OUT?.MOLOTOV   ?? 0.55) + (roleGene?.zoneOutPref === 'MOLOTOV'   ? 0.08 : 0), 0.15, 0.98),
            HEGRENADE: clamp((rawSide.ZONE_OUT?.HEGRENADE ?? 0.50) + (roleGene?.zoneOutPref === 'HEGRENADE' ? 0.08 : 0), 0.15, 0.98)
        }
    };

    return {
        siteAttackUtilBias: clamp((ud.siteAttackUtilBias ?? 0.74) + (roleLead - 0.65) * 0.25, 0.35, 0.96),
        siteRetakeUtilBias: clamp((ud.siteRetakeUtilBias ?? 0.80) + (roleLead - 0.65) * 0.20, 0.40, 0.98),
        flashAllyBuffer: Math.round(clamp(ud.flashAllyBuffer ?? 340, 300, 440)),
        requireCoverUnderFire: ud.requireCoverUnderFire !== false,
        chokeSaturationBias: Number(clamp(ud.chokeSaturationBias ?? 1.0, 0.65, 1.65).toFixed(2)),
        utilLeadBias: clamp(roleLead, 0.25, 0.98),
        utilTimingShift: clamp(roleShift, -2.0, 1.5),
        utilIntent: ud.utilIntent || DEFAULT_UTIL_INTENT,
        purposeScores
    };
}

// Variance-Aware Enemy Contact Timing Memory: learns repeatable early/mid-round timings WITHOUT cheating on tempo delays
export function recordContactTimingObservation(observerTeam, enemy, x, y) {
    if (!isEvolutionActive() || !observerTeam || !enemy || c4State.isPlanted) return;
    if (matchState.roundPhase !== 'COMBAT') return;
    ensureRoundContextStarted();
    loadBrain();

    const elapsed = Math.max(0, 115 - (matchState.roundTimer || 0));
    if (elapsed < 2.0 || elapsed > 65.0) return;

    const seenSet = roundCtx.recordedContactEnemies?.[observerTeam];
    const enemyKey = enemy.id ?? (enemy === world.player ? 'PLAYER' : `${Math.round(x / 80)}_${Math.round(y / 80)}`);
    if (seenSet) {
        if (seenSet.has(enemyKey)) return;
        seenSet.add(enemyKey);
    }

    const list = brain.contactTimings?.[observerTeam];
    if (!Array.isArray(list)) return;

    const isPlayer = enemy === world.player;
    const weight = isPlayer ? 1.0 : 0.72;
    const mergeRadius = (brain.evolutionCleans || 0) >= MAX_EVOLUTION_CLEANS ? 235 : 175;
    const existing = list.find(sp => Math.hypot(sp.x - x, sp.y - y) < mergeRadius);

    if (existing) {
        const timeDelta = Math.abs(elapsed - existing.avgTime);
        const lr = isPlayer ? 0.38 : 0.16;
        existing.x = Math.round(existing.x * (1 - lr * 0.6) + x * (lr * 0.6));
        existing.y = Math.round(existing.y * (1 - lr * 0.6) + y * (lr * 0.6));
        existing.avgDev = Number(clamp((existing.avgDev ?? 1.5) * (1 - lr) + timeDelta * lr, 0.4, 14.0).toFixed(2));
        existing.avgTime = Number((existing.avgTime * (1 - lr) + elapsed * lr).toFixed(2));
        existing.samples = Number(Math.min(12, (existing.samples || 1) + weight).toFixed(2));
        existing.lastRound = brain.roundsProcessed + 1;
        existing.wastedPreThrows = 0;
    } else {
        list.push({
            id: `CTM_${++brain.nextId}`,
            x: Math.round(x),
            y: Math.round(y),
            avgTime: Number(elapsed.toFixed(2)),
            avgDev: 1.6,
            samples: weight,
            lastRound: brain.roundsProcessed + 1,
            wastedPreThrows: 0
        });
        if (list.length > 8) {
            list.sort((a, b) => (b.samples || 0) - (a.samples || 0));
            list.length = 8;
        }
    }
}

export function getProactiveCounterContactTarget(bot, roundElapsed) {
    if (!isEvolutionActive() || !bot || !bot.isBot || c4State.isPlanted) return null;
    ensureRoundContextStarted();
    loadBrain();

    const list = brain.contactTimings?.[bot.team];
    if (!Array.isArray(list) || list.length === 0) return null;

    const rigor = getStageRigor();
    const claimed = roundCtx.proactiveCounterClaimed?.[bot.team];
    const teamAllies = (bot.team === 'CT' ? world.livingCT : world.livingT) || [];
    let best = null;
    let bestScore = -Infinity;

    for (let i = 0; i < list.length; i++) {
        const sp = list[i];
        if (!sp || (claimed && claimed.has(sp.id))) continue;
        // Trigger immediately on the very next round after a contact/kill, or once repeatability meets stage rigor
        const freshFromLastRound = (sp.lastRound || 0) >= (brain.roundsProcessed || 0) && (sp.samples || 0) >= 0.95;
        const maxDevAllowed = freshFromLastRound ? Math.max(3.5, rigor.contactMaxDev) : rigor.contactMaxDev;
        if ((!freshFromLastRound && (sp.samples || 0) < rigor.contactMinSamples) ||
            (sp.avgDev ?? 9) > maxDevAllowed ||
            (sp.wastedPreThrows || 0) >= 2) {
            continue;
        }

        const winStart = Math.max(2.0, sp.avgTime - 3.6);
        const winEnd = sp.avgTime + 2.0;
        if (roundElapsed < winStart || roundElapsed > winEnd) continue;

        const dist = Math.hypot(sp.x - bot.x, sp.y - bot.y);
        if (dist < 165 || dist > 780) continue;

        // If a closer non-AWP SUPPORT ally with utility is nearby, let them take the proactive pre-throw
        const hasCloserSupport = bot.archetype !== 'SUPPORT' && teamAllies.some(a =>
            a && a !== bot && a.isBot && !a.isDead &&
            a.archetype === 'SUPPORT' &&
            (a.hasMolotov || a.hasHE || a.hasSmoke || a.hasFlash) &&
            Math.hypot(sp.x - a.x, sp.y - a.y) < dist - 40
        );
        if (hasCloserSupport) continue;

        const score = (sp.samples * 35) - (sp.avgDev * 18) - dist * 0.08;
        if (score > bestScore) {
            bestScore = score;
            best = sp;
        }
    }

    return best;
}

export function claimProactiveCounterContactTarget(team, spotId) {
    if (!team || !spotId) return;
    roundCtx.proactiveCounterClaimed?.[team]?.add(spotId);
}

// Reads recorded enemy push/flank timings from contactTimings so T default holds can trap pushers on timer
export function getRecordedPushTimings(team, roundElapsed) {
    if (!isEvolutionActive() || !team || c4State.isPlanted) return [];
    loadBrain();
    const list = brain.contactTimings?.[team];
    if (!Array.isArray(list) || list.length === 0) return [];

    const results = [];
    for (let i = 0; i < list.length; i++) {
        const sp = list[i];
        if (!sp || (sp.samples || 0) < 1.2 || (sp.avgDev ?? 9) > 5.0) continue;
        // Focus on aggressive CT pushes/flanks into Mid, A Long, A Short, or Maze
        if (team === 'T' && sp.x > 1920) continue;
        const winStart = Math.max(2.0, sp.avgTime - 4.5);
        const winEnd = sp.avgTime + 3.5;
        if (roundElapsed < winStart || roundElapsed > winEnd) continue;
        results.push({
            id: sp.id,
            x: sp.x,
            y: sp.y,
            avgTime: sp.avgTime,
            samples: sp.samples,
            isImminent: roundElapsed >= (sp.avgTime - 2.2)
        });
    }
    results.sort((a, b) => (b.samples || 0) - (a.samples || 0));
    return results;
}
function doesSmokeScreenLine(sx, sy, ax, ay, bx, by, maxPerpDist = 155) {
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    if (lenSq < 400) return false;
    const t = ((sx - ax) * dx + (sy - ay) * dy) / lenSq;
    if (t < 0.08 || t > 0.92) return false;
    const projX = ax + t * dx;
    const projY = ay + t * dy;
    return Math.hypot(sx - projX, sy - projY) <= maxPerpDist;
}

const LEARNED_LINEUP_CAP = 16;

function recordOrUpdateLearnedLineup(side, phase, utilType, landX, landY, fromX, fromY, roundElapsed, outcomeFit, isFromPlayer = false) {
    loadBrain();
    if (!Array.isArray(brain.learnedUtilityLineups)) brain.learnedUtilityLineups = [];
    if (!Number.isFinite(landX) || !Number.isFinite(landY) || checkWallCollision(landX, landY, 12)) return;

    const list = brain.learnedUtilityLineups;
    const existing = list.find(l =>
        l && l.side === side && l.phase === phase && l.type === utilType &&
        Math.hypot(l.x - landX, l.y - landY) < 145
    );
    const siteKey = landY <= 720 ? 'A' : (landY >= 1280 ? 'B' : 'MID');

    if (existing) {
        existing.trials = (existing.trials || 1) + 1;
        const alpha = existing.trials <= 3 ? 0.32 : 0.18;
        existing.fitness = Number(clamp((existing.fitness ?? 0.55) * (1 - alpha) + outcomeFit * alpha, 0.08, 0.96).toFixed(3));
        existing.x = Math.round(existing.x * 0.75 + landX * 0.25);
        existing.y = Math.round(existing.y * 0.75 + landY * 0.25);
        if (Number.isFinite(roundElapsed) && phase === 'PRE_PLANT') {
            existing.avgTime = Number(((existing.avgTime ?? roundElapsed) * 0.7 + roundElapsed * 0.3).toFixed(1));
        }
        existing.lastRound = brain.roundsProcessed + 1;
        if (isFromPlayer) existing.fromPlayer = true;
    } else if (outcomeFit >= 0.65) {
        list.push({
            id: `LUL_${++brain.nextId}`,
            side,
            phase,
            type: utilType,
            siteKey,
            x: Math.round(landX),
            y: Math.round(landY),
            throwFromX: Math.round(fromX),
            throwFromY: Math.round(fromY),
            avgTime: Number((roundElapsed || 12).toFixed(1)),
            trials: 1,
            fitness: Number(clamp(outcomeFit, 0.55, 0.85).toFixed(3)),
            fromPlayer: Boolean(isFromPlayer),
            lastRound: brain.roundsProcessed + 1
        });
        if (list.length > LEARNED_LINEUP_CAP) {
            list.sort((a, b) => (b.fitness || 0) - (a.fitness || 0));
            list.length = LEARNED_LINEUP_CAP;
        }
    }
}

export function getLearnedUtilityLineupForBot(bot, roundElapsed) {
    if (!isEvolutionActive() || !bot || !bot.isBot) return null;
    ensureRoundContextStarted();
    loadBrain();

    const list = brain.learnedUtilityLineups || [];
    if (list.length === 0) return null;

    const rigor = getStageRigor();
    const phase = c4State.isPlanted ? 'POST_PLANT' : 'PRE_PLANT';
    const claimed = roundCtx.learnedLineupClaimed?.[bot.team];
    const hasUtil = {
        SMOKE: Boolean(bot.hasSmoke),
        MOLOTOV: Boolean(bot.hasMolotov),
        HEGRENADE: Boolean(bot.hasHE),
        FLASH: Boolean(bot.hasFlash)
    };

    const botSite = c4State.isPlanted
        ? (c4State.plantSite || 'A')
        : (bot.team === 'T' ? (bot.assignedSite || 'A') : (bot.assignedCTStrat?.site || 'MID'));

    let best = null;
    let bestScore = -Infinity;

    for (let i = 0; i < list.length; i++) {
        const l = list[i];
        if (!l || l.side !== bot.team || l.phase !== phase || !hasUtil[l.type]) continue;
        if (claimed && claimed.has(l.id)) continue;

        // Only keep deploying lineups that prove useful under current stage rigor
        if ((l.trials || 0) >= rigor.minTrials && (l.fitness ?? 0.5) < rigor.activeFloor) continue;
        if ((l.fitness ?? 0.5) < rigor.spotMinFit) continue;

        // Match site context so T Attack A doesn't throw a B lineup
        if (l.siteKey !== 'MID' && botSite !== 'MID' && l.siteKey !== botSite) continue;

        if (phase === 'PRE_PLANT' && Number.isFinite(l.avgTime)) {
            if (roundElapsed < Math.max(2.5, l.avgTime - 4.5) || roundElapsed > l.avgTime + 14.0) continue;
        }

        const distLand = Math.hypot(l.x - bot.x, l.y - bot.y);
        const distOrigin = Math.hypot((l.throwFromX ?? l.x) - bot.x, (l.throwFromY ?? l.y) - bot.y);
        if (distLand < 155 || distLand > 780 || distOrigin > 360) continue;

        const score = (l.fitness || 0.5) * 120 - distOrigin * 0.14;
        if (score > bestScore) {
            bestScore = score;
            best = l;
        }
    }

    return best;
}

export function claimLearnedUtilityLineup(team, lineupId) {
    if (!team || !lineupId) return;
    roundCtx.learnedLineupClaimed?.[team]?.add(lineupId);
}

export function onEvoUtilityThrow(bot, utilType, landingSpot, contextTag = 'GENERAL', intentTag = 'ENGAGE', counterSpotId = null, counterplayMeta = null, learnedLineupId = null) {
    if (!isEvolutionActive() || !bot || !bot.isBot) return;
    ensureRoundContextStarted();
    const now = world.gameTime;
    const st = getBotStat(bot);
    if ((now - (bot._evoLastUtilCountAt || -99)) > 0.25) {
        st.utilUsed += 1;
        bot._evoLastUtilCountAt = now;
    }
    bot._evoLastLeakActionTime = now;
    bot._evoLastLeakActionType = 'UTILITY';

    const lx = landingSpot?.x ?? bot.x;
    const ly = landingSpot?.y ?? bot.y;
    const isDisengage = intentTag === 'DISENGAGE';
    const isSmokeSparkPunish = intentTag === 'SMOKE_SPARK_PUNISH';
    const purpose = (intentTag === 'BLOCK_VISION' || intentTag === 'ZONE_OUT')
        ? intentTag
        : ((utilType === 'SMOKE' || utilType === 'FLASH') ? 'BLOCK_VISION' : 'ZONE_OUT');
    const evalDelay = isDisengage
        ? (utilType === 'SMOKE' ? 3.8 : (utilType === 'MOLOTOV' ? 4.8 : (utilType === 'FLASH' ? 2.6 : 2.5)))
        : (utilType === 'SMOKE' ? 2.6 : (utilType === 'MOLOTOV' ? 4.5 : 1.85));

    const teamRosterAtThrow = bot.team === 'CT' ? (world.livingCT || []) : (world.livingT || []);

    roundCtx.pendingUtilityThrows.push({
        bot,
        team: bot.team,
        role: ROLE_KEYS.includes(bot.archetype) ? bot.archetype : 'SUPPORT',
        type: utilType,
        context: contextTag,
        intent: isDisengage ? 'DISENGAGE' : 'ENGAGE',
        purpose,
        hpAtThrow: bot.health || 100,
        teamAliveAtThrow: teamRosterAtThrow.length,
        isDangerZoneThrow: Boolean(counterplayMeta || contextTag === 'SITE_ATTACK' || contextTag === 'SITE_RETAKE'),
        isSmokeSparkPunish,
        counterSpotId: counterSpotId || null,
        counterplayMeta: counterplayMeta || null,
        learnedLineupId: learnedLineupId || null,
        isPlayerLineup: false,
        phase: c4State.isPlanted ? 'POST_PLANT' : 'PRE_PLANT',
        roundElapsed: Math.max(0, 115 - (matchState.roundTimer || 0)),
        throwerX: bot.x,
        throwerY: bot.y,
        x: lx,
        y: ly,
        thrownAt: now,
        evalAt: now + evalDelay,
        lastTickAt: now,
        trackedEnemies: new Map(),
        enemyBlinded: false,
        allyBlinded: false,
        dmgDealt: 0,
        flushedOrScreened: false,
        allyAdvancedPastZone: false,
        zoneDenied: false,
        forcedRetreat: false,
        stalledEnemy: false,
        resolved: false
    });
    if (roundCtx.pendingUtilityThrows.length > 24) {
        roundCtx.pendingUtilityThrows.shift();
    }
}

function evaluatePendingUtilityImpacts(forceFlush = false) {
    if (!isEvolutionActive() || !roundCtx.pendingUtilityThrows || roundCtx.pendingUtilityThrows.length === 0) return;
    loadBrain();
    const ud = brain.utilityDiscipline;
    if (!ud) return;
    if (!ud.utilIntent) {
        ud.utilIntent = {
            MOLOTOV:   { engageBias: 0.65, disengageBias: 0.74 },
            HEGRENADE: { engageBias: 0.65, disengageBias: 0.70 },
            FLASH:     { engageBias: 0.72, disengageBias: 0.62 },
            SMOKE:     { engageBias: 0.60, disengageBias: 0.76 }
        };
    }

    const now = world.gameTime;
    for (let i = roundCtx.pendingUtilityThrows.length - 1; i >= 0; i--) {
        const u = roundCtx.pendingUtilityThrows[i];
        if (!u || u.resolved) {
            roundCtx.pendingUtilityThrows.splice(i, 1);
            continue;
        }
        const age = now - u.thrownAt;
        const tickDt = Math.min(0.25, Math.max(0.0, now - (u.lastTickAt || u.thrownAt)));
        u.lastTickAt = now;
        if (age < 0.25) continue;

        const enemies = u.team === 'CT' ? (world.livingT || []) : (world.livingCT || []);
        const allies = u.team === 'CT' ? (world.livingCT || []) : (world.livingT || []);

        // Track nearby enemies to measure real Disengage impact (time wasted / stalled advance / forced retreat)
        if (age >= 0.45 && u.trackedEnemies) {
            const trackRadius = u.type === 'SMOKE' ? 340 : (u.type === 'MOLOTOV' ? 290 : 280);
            for (let eIdx = 0; eIdx < enemies.length; eIdx++) {
                const e = enemies[eIdx];
                if (!e || e.isDead) continue;
                const dLand = Math.hypot(e.x - u.x, e.y - u.y);
                const dRef = Math.hypot(e.x - u.throwerX, e.y - u.throwerY);
                const eKey = e.id ?? eIdx;
                let rec = u.trackedEnemies.get(eKey);
                if (!rec) {
                    if (dLand <= trackRadius) {
                        u.trackedEnemies.set(eKey, {
                            initLandDist: dLand,
                            initRefDist: dRef,
                            stallSec: 0
                        });
                    }
                } else {
                    // Forced retreat or route pivot away from the denied area / defender
                    if ((dLand - rec.initLandDist) >= 65 || (dRef - rec.initRefDist) >= 70) {
                        u.forcedRetreat = true;
                    }
                    // Stalled outside choke (did not push past the utility toward the defender)
                    if (dRef >= rec.initRefDist - 35 && dLand <= trackRadius + 90) {
                        rec.stallSec += tickDt;
                        if (rec.stallSec >= 2.1) {
                            u.stalledEnemy = true;
                        }
                    }
                }
            }
        }

        if (u.type === 'FLASH') {
            const throwerRef = u.bot || (u.isPlayerLineup ? world.player : null);
            if (!u.enemyBlinded && enemies.some(e => e && !e.isDead && (e.blindTimer || 0) > 0.30 && Math.hypot(e.x - u.x, e.y - u.y) <= 520)) {
                u.enemyBlinded = true;
            }
            if (!u.allyBlinded && allies.some(a => a && a !== throwerRef && !a.isDead && (a.blindTimer || 0) > 0.35 && Math.hypot(a.x - u.x, a.y - u.y) <= 440)) {
                u.allyBlinded = true;
            }
        }else if (u.type === 'MOLOTOV') {
            if (!u.flushedOrScreened && enemies.some(e => e && !e.isDead && Math.hypot(e.x - u.x, e.y - u.y) <= 275)) {
                u.flushedOrScreened = true;
            }
            if (!u.allyAdvancedPastZone && age >= 0.85 &&
                allies.some(a => a && !a.isDead && Math.hypot(a.x - u.x, a.y - u.y) <= 440)) {
                u.allyAdvancedPastZone = true;
            }
        } else if (u.type === 'SMOKE') {
            if (!u.flushedOrScreened) {
                const blockedMeaningfulLine = enemies.some(e => {
                    if (!e || e.isDead) return false;
                    const dEnemy = Math.hypot(e.x - u.x, e.y - u.y);
                    if (dEnemy <= 175) return true;
                    if (dEnemy > 720) return false;
                    if (c4State.isPlanted && doesSmokeScreenLine(u.x, u.y, e.x, e.y, c4State.plantX, c4State.plantY, 155)) {
                        return true;
                    }
                    return allies.some(a => a && !a.isDead && doesSmokeScreenLine(u.x, u.y, e.x, e.y, a.x, a.y, 155));
                });
                if (blockedMeaningfulLine) u.flushedOrScreened = true;
            }
        }

        if (forceFlush || now >= u.evalAt) {
            u.resolved = true;
            const st = u.bot ? getBotStat(u.bot) : null;
            const roleKey = ROLE_KEYS.includes(u.role) ? u.role : 'SUPPORT';
            const throwerSurvived = Boolean(!u.bot || !u.bot.isDead);
            const noTeamLossDuringBurn = u.teamAliveAtThrow === undefined || allies.length >= u.teamAliveAtThrow;
            const cleanMolotovZoning = Boolean(
                u.type === 'MOLOTOV' &&
                u.isDangerZoneThrow &&
                throwerSurvived &&
                (u.allyAdvancedPastZone || noTeamLossDuringBurn) &&
                !enemies.some(e => e && !e.isDead && Math.hypot(e.x - u.x, e.y - u.y) <= 135)
            );
            u.zoneDenied = cleanMolotovZoning;
            const stallSuccess = Boolean(u.forcedRetreat || u.stalledEnemy);
            const hadPositiveImpact = Boolean(u.enemyBlinded || u.dmgDealt >= 15 || u.flushedOrScreened || stallSuccess || cleanMolotovZoning);
            const intentEntry = ud.utilIntent[u.type];
            const intentField = u.intent === 'DISENGAGE' ? 'disengageBias' : 'engageBias';

            if (!u.isPlayerLineup) {
                if (u.allyBlinded) {
                    ud.teamFlashes = (ud.teamFlashes || 0) + 1;
                    ud.flashAllyBuffer = Math.round(clamp((ud.flashAllyBuffer ?? 340) + 14, 300, 440));
                    roundCtx.failureTags[u.team].push('TEAM_FLASHED');
                    roundCtx.failureTagsByRole[roleKey]?.push('TEAM_FLASHED');
                    if (st) st.utilImpact = Math.max(0, (st.utilImpact || 0) - 0.5);
                }

                if (hadPositiveImpact) {
                    ud.highImpactThrows = (ud.highImpactThrows || 0) + 1;
                    ud.chokeSaturationBias = Number(clamp((ud.chokeSaturationBias ?? 1.0) + 0.03, 0.65, 1.65).toFixed(2));
                    if (stallSuccess) ud.disengageStalls = (ud.disengageStalls || 0) + 1;
                    if (u.isSmokeSparkPunish) {
                        roundCtx.smokePunish.attempted = true;
                        roundCtx.smokePunish.utilHits += 1;
                    }
                    if (st) st.utilImpact = (st.utilImpact || 0) + 1.0;
                    if (intentEntry) {
                        intentEntry[intentField] = Number(clamp((intentEntry[intentField] ?? 0.65) + 0.035, 0.25, 0.96).toFixed(2));
                    }
                    if (u.context === 'SITE_ATTACK') {
                        ud.siteAttackUtilBias = Number(clamp((ud.siteAttackUtilBias ?? 0.74) + 0.03, 0.35, 0.96).toFixed(2));
                    } else if (u.context === 'SITE_RETAKE') {
                        ud.siteRetakeUtilBias = Number(clamp((ud.siteRetakeUtilBias ?? 0.80) + 0.03, 0.40, 0.98).toFixed(2));
                    }
                } else if (!u.allyBlinded) {
                    ud.wastedThrows = (ud.wastedThrows || 0) + 1;
                    ud.chokeSaturationBias = Number(clamp((ud.chokeSaturationBias ?? 1.0) - 0.015, 0.65, 1.65).toFixed(2));
                    if (u.isSmokeSparkPunish) {
                        roundCtx.smokePunish.attempted = true;
                        roundCtx.smokePunish.utilMissed += 1;
                        roundCtx.smokePunish.failureTags.push('SPARK_UTIL_WASTED');
                    }
                    if (intentEntry) {
                        intentEntry[intentField] = Number(clamp((intentEntry[intentField] ?? 0.65) - 0.02, 0.25, 0.96).toFixed(2));
                    }
                    // If a proactive timing counter-throw hit an empty lane (e.g. player delayed to 19s!), widen variance so bots stop blind-throwing
                    if (u.counterSpotId) {
                        const cList = brain.contactTimings?.[u.team] || [];
                        const sp = cList.find(s => s.id === u.counterSpotId);
                        if (sp) {
                            sp.wastedPreThrows = (sp.wastedPreThrows || 0) + 1;
                            sp.avgDev = Number(clamp((sp.avgDev ?? 1.5) + 1.45, 0.4, 14.0).toFixed(2));
                        }
                    }
                    if (u.context === 'SITE_ATTACK') {
                        ud.siteAttackUtilBias = Number(clamp((ud.siteAttackUtilBias ?? 0.74) - 0.015, 0.35, 0.96).toFixed(2));
                    } else if (u.context === 'SITE_RETAKE') {
                        ud.siteRetakeUtilBias = Number(clamp((ud.siteRetakeUtilBias ?? 0.80) - 0.015, 0.40, 0.98).toFixed(2));
                    }
                    if (rnd() < 0.40) {
                        roundCtx.failureTags[u.team].push('WASTED_UTILITY');
                        roundCtx.failureTagsByRole[roleKey]?.push('WASTED_UTILITY');
                    }
                }
            }
            // Cross-round purpose effectiveness learning (BLOCK_VISION: SMOKE vs FLASH | ZONE_OUT: MOLOTOV vs HE)
            if (!u.isPlayerLineup && u.purpose) {
                if (!ud.purposeScores?.CT || !ud.purposeScores?.T) {
                    ud.purposeScores = makeDefaultPurposeScores();
                }
                const pBucket = ud.purposeScores[u.team]?.[u.purpose];
                if (pBucket && pBucket[u.type] !== undefined) {
                    const throwerDiedEarly = Boolean(u.bot?.isDead && (now - u.thrownAt) <= 2.6);
                    const tookHeavyDmg = Boolean(u.bot && !u.bot.isDead && (u.bot.health || 100) < ((u.hpAtThrow || 100) - 22));
                    let pOutcome = 0.50;

                    if (u.purpose === 'BLOCK_VISION') {
                        if (u.allyBlinded) pOutcome = 0.14;
                        else if (throwerDiedEarly) pOutcome = 0.18;
                        else if (u.enemyBlinded) pOutcome = 0.92;
                        else if (u.flushedOrScreened || stallSuccess) pOutcome = 0.80;
                        else if (tookHeavyDmg) pOutcome = 0.28;
                        else pOutcome = 0.38;
                    } else {
                        if (u.dmgDealt >= 35) pOutcome = 0.94;
                        else if (u.dmgDealt >= 15 || u.forcedRetreat) pOutcome = 0.86;
                        else if (u.stalledEnemy || u.flushedOrScreened) pOutcome = 0.78;
                        else if (u.zoneDenied) pOutcome = 0.74;
                        else if (throwerDiedEarly) pOutcome = 0.18;
                        else pOutcome = 0.26;
                    }

                    pBucket[u.type] = Number(clamp(pBucket[u.type] * 0.78 + pOutcome * 0.22, 0.15, 0.95).toFixed(3));
                    if (pOutcome <= 0.30) {
                        roundCtx.failureTagsByRole[roleKey]?.push(
                            u.purpose === 'BLOCK_VISION' ? 'VISION_BLOCK_FAILED' : 'ZONE_OUT_FAILED'
                        );
                    }
                }
            }
            if (u.counterplayMeta && Number.isFinite(u.counterplayMeta.x)) {
                const cpSpot = findOrCreateCounterplaySpot(u.team, u.counterplayMeta.x, u.counterplayMeta.y, true);
                if (cpSpot) {
                    const resolvedMode = u.type === 'SMOKE'
                        ? 'SMOKE_SCREEN'
                        : (u.type === 'MOLOTOV' ? 'MOLOTOV_ZONE' : 'UTIL_FLUSH');
                    const cpFit = u.dmgDealt >= 15 || u.flushedOrScreened || u.forcedRetreat
                        ? 0.86
                        : (u.zoneDenied ? 0.74 : (u.allyBlinded ? 0.18 : 0.34));
                    applyCounterplayModeUpdate(
                        cpSpot,
                        resolvedMode,
                        cpFit,
                        hadPositiveImpact ? { x: u.throwerX, y: u.throwerY } : null,
                        hadPositiveImpact ? 1.8 : 0,
                        false
                    );
                }
            }
            // Consequence-gated utility lineup learning: save impactful player throws & re-grade bot-copied lineups
            if (u.isPlayerLineup) {
                if (hadPositiveImpact && !u.allyBlinded) {
                    const lineupFit = clamp(0.68 + (u.enemyBlinded ? 0.12 : 0) + (u.dmgDealt >= 25 ? 0.12 : 0) + (stallSuccess ? 0.10 : 0), 0.65, 0.92);
                    recordOrUpdateLearnedLineup(u.team, u.phase || 'PRE_PLANT', u.type, u.x, u.y, u.throwerX, u.throwerY, u.roundElapsed, lineupFit, true);
                }
            } else if (u.learnedLineupId) {
                const lineupObj = (brain.learnedUtilityLineups || []).find(l => l.id === u.learnedLineupId);
                if (lineupObj) {
                    const outcomeFit = u.allyBlinded ? 0.12 : (hadPositiveImpact ? 0.84 : 0.24);
                    recordOrUpdateLearnedLineup(lineupObj.side, lineupObj.phase, lineupObj.type, lineupObj.x, lineupObj.y, u.throwerX, u.throwerY, u.roundElapsed, outcomeFit, false);
                }
            }
            roundCtx.pendingUtilityThrows.splice(i, 1);
        }
    }
}

export function getEffectiveRearAwarenessConfig(bot = null) {
    if (!isEvolutionActive()) {
        return {
            rearCheckIntervalSec: 5.5,
            rearCheckDurSec: 0.28,
            flankSoundTurnDist: 360,
            frontLockConeRad: 100 * Math.PI / 180
        };
    }
    const b = loadBrain();
    const rd = b.rearDiscipline || {};
    return {
        rearCheckIntervalSec: clamp(rd.rearCheckIntervalSec ?? 5.5, 2.8, 8.5),
        rearCheckDurSec: clamp(rd.rearCheckDurSec ?? 0.28, 0.22, 0.44),
        flankSoundTurnDist: Math.round(clamp(rd.flankSoundTurnDist ?? 360, 240, 540)),
        frontLockConeRad: clamp(rd.frontLockConeDeg ?? 100, 80, 120) * (Math.PI / 180)
    };
}

export function onEvoRearCheckState(bot, isChecking) {
    if (!isEvolutionActive() || !bot || !bot.isBot) return;
    if (isChecking) {
        bot._evoLastRearCheckAt = world.gameTime;
    }
}

export function getEffectiveTSmokeBreakConfig() {
    if (!isEvolutionActive()) {
        return {
            style: 'FLASH_POP_SPLIT',
            dangerTolerance: 0.45,
            syncWaitSec: 0.42
        };
    }
    const sm = getActiveSituationalTactic('SMOKE_SURVIVAL');
    const style = T_SMOKE_BREAK_STYLES.includes(sm?.tSmokeBreakStyle) ? sm.tSmokeBreakStyle : 'FLASH_POP_SPLIT';
    const dangerTolerance = clamp(sm?.smokeDangerTolerance ?? 0.45, 0.24, 0.72);
    const syncWaitSec = style === 'FAST_SWARM_BREAK' ? 0.30 : (style === 'INSTANT_PIVOT' ? 0.25 : 0.44);
    return { style, dangerTolerance, syncWaitSec };
}

// Smoke Patience & AWPer Anti-Dry-Push: stops AWPers (and patient riflers with clock) from blindly walking into enemy smokes
export function shouldBotHoldOutsideSmoke(bot, smokeCluster, opts = {}) {
    if (!bot || !bot.isBot || !smokeCluster) return false;
    const {
        isFriendlyOrCleared = false,
        hasFlashThroughSmoke = false,
        tContestingActiveDefuse = false,
        isActivelyDefusingOrPlanting = false,
        trappedInsideSmoke = false
    } = opts;

    // Never block committed pushers, active Caller swings, flashes, or active plants/defuses from crossing smoke
    const callerRole = bot.team === 'CT'
        ? (world.ctCallerState?.round === matchState.roundNumber ? world.ctCallerState.directives?.[bot.id]?.role : null)
        : (world.tCallerState?.round === matchState.roundNumber ? world.tCallerState.directives?.[bot.id]?.role : null);
        const callerCommitting = Boolean(
            callerRole === 'PINCH_SWING' ||
            callerRole === 'COLLAPSE_HELP' ||
            callerRole === 'PLANT_PUSH' ||
            callerRole === 'PROTECT_CARRIER' ||
            callerRole === 'ATTACK_EXECUTE' ||
            callerRole === 'PIVOT_ROTATE' ||
            callerRole === 'RETAKE_SWING' ||
            callerRole === 'RETAKE_FLOOD' ||
            callerRole === 'COVER_DEFUSER' ||
            callerRole === 'TEAM_SAVE' ||
            callerRole === 'DROP_GRAB' ||
            callerRole === 'DROP_HUNT' ||
            callerRole === 'AWP_PINCH' ||
            callerRole?.startsWith('AWP_ATTACK_') ||
            callerRole?.startsWith('DEFUSE_')
        );
    if (callerCommitting || isFriendlyOrCleared || hasFlashThroughSmoke || tContestingActiveDefuse ||
        isActivelyDefusingOrPlanting || trappedInsideSmoke || bot.smokePushCommitted) {
        return false;
    }
    const now = world.gameTime;
    if (Array.isArray(bot._smokeWaitedOut)) {
        bot._smokeWaitedOut = bot._smokeWaitedOut.filter(w => now < w.until);
        if (bot._smokeWaitedOut.some(w => Math.hypot(w.x - smokeCluster.x, w.y - smokeCluster.y) <= 220)) {
            return false;
        }
    }

    // Distance-based completion list: once a DOOM bot finishes ONE brief hold on this smoke, never re-lock onto it
    if (Array.isArray(bot._evoSmokeDone)) {
        bot._evoSmokeDone = bot._evoSmokeDone.filter(w => now < w.until);
        if (bot._evoSmokeDone.some(w => Math.hypot(w.x - smokeCluster.x, w.y - smokeCluster.y) <= 220)) {
            return false;
        }
    }

    const isAWP = bot.getEquippedKey?.() === 'AWP';
    const defuseTime = bot.hasDefuseKit ? 5.0 : 10.0;
    const isSoloPrePlantT = bot.team === 'T' && !c4State.isPlanted && (world.livingT?.length || 0) <= 1;
    const isUrgentPrePlant = !c4State.isPlanted && (matchState.roundTimer || 0) <= (isAWP ? 22.0 : 26.0);
    const isUrgentRetake = c4State.isPlanted && bot.team === 'CT' && (c4State.timer || 0) <= (defuseTime + (isAWP ? 5.5 : 8.5));
    if (isSoloPrePlantT || isUrgentPrePlant || isUrgentRetake) return false;

    if (isAWP) {
        return true;
    }

    // Pre-plant T riflers use coordinated Fast Smoke Break vs. Instant Pivot instead of per-bot rim pauses
    if (bot.team === 'T' && !c4State.isPlanted) {
        return false;
    }

    if (!isEvolutionActive()) return false;

    const smokeTactic = getActiveSituationalTactic('SMOKE_SURVIVAL');
    if (!smokeTactic) return false;

    const minClock = Math.max(24, smokeTactic.minClockToWait ?? 24);
    const hasPlentifulClock = !c4State.isPlanted
        ? (matchState.roundTimer || 0) > minClock
        : (bot.team === 'T' || (c4State.timer || 0) > (defuseTime + 9.5));
    if (!hasPlentifulClock) return false;

    const latch = bot._evoSmokeWaitLatch;
    const sameSmoke = Boolean(latch && Math.hypot(latch.x - smokeCluster.x, latch.y - smokeCluster.y) <= 210);

    // If our single brief hold window on this smoke just expired, mark it done AND commit through so the rim doesn't re-block
    if (sameSmoke && now >= latch.until) {
        if (!Array.isArray(bot._evoSmokeDone)) bot._evoSmokeDone = [];
        bot._evoSmokeDone.push({ x: smokeCluster.x, y: smokeCluster.y, until: now + 14.0 });
        bot._evoSmokeWaitLatch = null;
        bot.smokePushCommitted = true;
        bot.smokePushCommitUntil = Math.max(bot.smokePushCommitUntil || 0, now + 3.0);
        return false;
    }
    if (!sameSmoke) {
        const roleGene = getBotRoleGenes(bot);
        let patience = Math.min(0.55, smokeTactic.smokeWaitPatience ?? 0.50);
        if (bot.team === 'T' && !c4State.isPlanted) patience = Math.min(patience, 0.38);
        if (bot.archetype === 'ENTRY') {
            patience -= (roleGene?.smokePushBias ?? 0.60) * 0.34;
        } else if (bot.archetype === 'ANCHOR') {
            patience += (roleGene?.stallBias ?? 0.70) * 0.10;
        }
        const shouldWait = rnd() < clamp(patience, 0.10, 0.58);
        bot._evoSmokeWaitLatch = { x: smokeCluster.x, y: smokeCluster.y, shouldWait, until: now + 2.2 };
        if (shouldWait && isEvolvedMutation(smokeTactic)) {
            triggerBotMutationPopup(bot, 'GEN', 'ACTIVATED', `SMWAIT_${smokeTactic.id}_${Math.round(smokeCluster.x / 80)}`);
        }
    }

    if (bot._evoSmokeWaitLatch.shouldWait) {
        if (bot.team === 'T' && !c4State.isPlanted) roundCtx.smokeWaitsT += 1;
        return true;
    }
    return false;
}

/* ==========================================================================
   EXPOSURE, AUDIO LEAK & SMOKE EVACUATION TRACKING
   ========================================================================== */
export function trackBotExposureAndAudio(bot, priorityEnemy, closestEnemy, dt) {
    if (!isEvolutionActive() || !bot || !bot.isBot || bot.isDead) return;
    const now = world.gameTime;
    const speed = Math.hypot(bot.vx || 0, bot.vy || 0);

    if (speed > 45 && !bot.isSilentWalking) {
        bot._evoLastLoudTime = now;
    }

    // Record first visual contact timing for variance-aware early/mid-round counter utility
    if (!c4State.isPlanted && closestEnemy && !closestEnemy.isDead && closestEnemy.team !== bot.team) {
        recordContactTimingObservation(bot.team, closestEnemy, closestEnemy.x, closestEnemy.y);
    }

    const player = world.player;
    if (player && !player.isDead && player.team !== bot.team) {
        const playerSeesBot = !isInsideSmoke(bot.x, bot.y, 10) &&
            !isInsideSmoke(player.x, player.y, 10) &&
            getMapLineOfSight(player.x, player.y, bot.x, bot.y) &&
            Math.hypot(player.x - bot.x, player.y - bot.y) <= 780;

        if (playerSeesBot) {
            if (!bot._evoExposedSince) bot._evoExposedSince = now;
        } else {
            bot._evoExposedSince = 0;
        }
    } else {
        bot._evoExposedSince = 0;
    }
}

export function onEvoBotAction(char, actionType) {
    if (!isEvolutionActive() || !char || !char.isBot) return;
    const now = world.gameTime;
    if (actionType === 'RELOAD' || actionType === 'DRY_FIRE') {
        char._evoLastLoudTime = now;
    } else if (actionType === 'SHOT' || actionType === 'UTILITY') {
        char._evoLastLeakActionTime = now;
        char._evoLastLeakActionType = actionType;
        if (actionType === 'UTILITY' && (now - (char._evoLastUtilCountAt || -99)) > 0.25) {
            const st = getBotStat(char);
            st.utilUsed += 1;
            char._evoLastUtilCountAt = now;
        }
    }
}

export function shouldEvacuateSmokeNow(bot, enclosingCluster) {
    if (!isEvolutionActive() || !bot || !enclosingCluster) return false;
    const emergent = evaluateEmergentAction(bot, 260);
    if (emergent === 'PUSH_SMOKE') {
        bot.smokePushCommitted = true;
        bot.smokePushCommitUntil = Math.max(bot.smokePushCommitUntil || 0, world.gameTime + 1.8);
        return true;
    }

    const roleGene = getBotRoleGenes(bot);
    if (bot.team === 'T' && !c4State.isPlanted && bot.archetype === 'ENTRY' &&
        world.tActiveTeamCall?.callStyle === 'FLASH_FLOOD' &&
        (roleGene?.smokePushBias ?? 0.5) >= 0.60) {
        bot.smokePushCommitted = true;
        bot.smokePushCommitUntil = Math.max(bot.smokePushCommitUntil || 0, world.gameTime + 1.6);
        return true;
    }

    const dir = getReflectionDirectives();
    if (dir?.forceSmokeDecoyOutside && bot.team === 'T' && c4State.isPlanted && isInsideSmoke(bot.x, bot.y, 10)) {
        return true;
    }

    const smokeTactic = getActiveSituationalTactic('SMOKE_SURVIVAL');
    const postPlantTactic = (bot.team === 'T' && c4State.isPlanted)
        ? getActiveSituationalTactic('POST_PLANT_T')
        : null;
    const now = world.gameTime;

    if (smokeTactic?.evacOnBlindTag && bot._evoBlindTagTime && (now - bot._evoBlindTagTime) < 2.2) {
        return true;
    }

    const wantsElimEvac = Boolean(
        smokeTactic?.evacOnEliminationRead ||
        postPlantTactic?.smokeBaitMode === 'EVAC_ON_ALLY_DEATH'
    );
    if (wantsElimEvac && c4State.isPlanted) {
        const myTeam = bot.team === 'CT' ? world.livingCT : world.livingT;
        const recentAllyDeath = (now - (roundCtx.lastAllyDeathTime[bot.team] || -99)) < 4.0;
        const deathPos = roundCtx.lastAllyDeathPos[bot.team];
        const diedElsewhere = deathPos && Math.hypot(deathPos.x - bot.x, deathPos.y - bot.y) > 180;
        if (myTeam.length <= 2 && recentAllyDeath && diedElsewhere) {
            return true;
        }
    }
    return false;
}

/* ==========================================================================
   LIVE PLAYER PLAYSTYLE & UTILITY LINEUP OBSERVER (CONSEQUENCE-GATED)
   ========================================================================== */
function trackPlayerPlaystyleObservation() {
    if (!isEvolutionActive() || matchState.roundPhase !== 'COMBAT') return;
    const p = world.player;
    const now = world.gameTime;

    // 1. Track live player-thrown grenades and hand off landing spots to the impact evaluator on detonation
    const liveGrenades = world.grenades || [];
    for (let i = 0; i < liveGrenades.length; i++) {
        const g = liveGrenades[i];
        if (!g || g.owner !== p || g._evoPlayerTracked) continue;
        if (!['SMOKE', 'MOLOTOV', 'HEGRENADE', 'FLASH'].includes(g.type)) continue;
        g._evoPlayerTracked = true;
        roundCtx.trackedPlayerGrenades.push({
            g,
            type: g.type,
            team: p.team,
            phase: c4State.isPlanted ? 'POST_PLANT' : 'PRE_PLANT',
            roundElapsed: Math.max(0, 115 - (matchState.roundTimer || 0)),
            throwerX: p.x,
            throwerY: p.y,
            lastX: g.x,
            lastY: g.y,
            thrownAt: now
        });
    }

    for (let i = roundCtx.trackedPlayerGrenades.length - 1; i >= 0; i--) {
        const tr = roundCtx.trackedPlayerGrenades[i];
        const stillFlying = liveGrenades.includes(tr.g);
        if (stillFlying) {
            tr.lastX = tr.g.x;
            tr.lastY = tr.g.y;
            continue;
        }
        // Grenade popped/landed -> grade its real combat consequence before saving as a learned lineup
        const evalDelay = tr.type === 'SMOKE' ? 3.2 : (tr.type === 'MOLOTOV' ? 3.0 : 1.9);
        roundCtx.pendingUtilityThrows.push({
            bot: null,
            team: tr.team,
            role: 'SUPPORT',
            type: tr.type,
            context: 'PLAYER_LINEUP',
            intent: 'ENGAGE',
            isSmokeSparkPunish: false,
            counterSpotId: null,
            counterplayMeta: null,
            learnedLineupId: null,
            isPlayerLineup: true,
            phase: tr.phase,
            roundElapsed: tr.roundElapsed,
            throwerX: tr.throwerX,
            throwerY: tr.throwerY,
            x: tr.lastX,
            y: tr.lastY,
            thrownAt: now,
            evalAt: now + evalDelay,
            lastTickAt: now,
            trackedEnemies: new Map(),
            enemyBlinded: false,
            allyBlinded: false,
            dmgDealt: 0,
            flushedOrScreened: false,
            forcedRetreat: false,
            stalledEnemy: false,
            resolved: false
        });
        roundCtx.trackedPlayerGrenades.splice(i, 1);
    }

    // 1B. Observe what the player does during ally Sixth Sense while unspotted (graded over 5.0s via 3-pillar evaluator)
    if (isApocalypseMode() && p && !p.isDead) {
        const allySixthLive = (apocalypseState.sixthSenseUntilByTeam?.[p.team] || 0) > now;
        if (allySixthLive && !roundCtx.playerSixthSenseObs) {
            if (isEntityUnspottedForSixthSense(p, now)) {
                roundCtx.playerSixthSenseObs = {
                    bot: p,
                    botId: 'PLAYER',
                    team: p.team,
                    isPlayerObs: true,
                    startTime: now,
                    evalAt: now + APOC_EVAL_WINDOW_SEC,
                    castX: p.x,
                    castY: p.y,
                    snapshot: captureTacticalWindowSnapshot(p),
                    silentTicks: 0,
                    sprintAfterSilentTicks: 0,
                    wasSilentBefore: false,
                    shotThroughSmoke: false,
                    totalTicks: 0,
                    holdAliveSec: 0,
                    zonedOutEnemies: 0,
                    enemyResourceDrain: 0,
                    resolved: false
                };
            }
        }
        const pObs = roundCtx.playerSixthSenseObs;
        if (pObs && !pObs.resolved) {
            pObs.totalTicks++;
            const speed = Math.hypot(p.vx || 0, p.vy || 0);
            if (p.isSilentWalking && speed > 15) {
                pObs.silentTicks++;
                pObs.wasSilentBefore = true;
            } else if (!p.isSilentWalking && speed > 110 && pObs.wasSilentBefore) {
                pObs.sprintAfterSilentTicks++;
            }
            if ((now - (p.lastShotTime || -99)) <= 0.35 && isInsideSmoke(p.x, p.y, 14)) {
                pObs.shotThroughSmoke = true;
            }
        }
    }

    // 2. Track player's combat strafe/stop windows, burst lengths, crouch-tap rate & cover-kiting rhythm
    if (!p || p.isDead) return;
    if (!roundCtx.playerMicroTracker) {
        roundCtx.playerMicroTracker = {
            lastTime: now,
            wasMoving: false,
            stateStart: now,
            lastClip: null,
            lastWepKey: null,
            curBurst: 0,
            lastShotAt: -99,
            lastVisibleEnemyAt: -99,
            hadLOSEarlier: false,
            strafeDurs: [],
            stopDurs: [],
            bursts: [],
            combatTicks: 0,
            crouchTicks: 0,
            kiteEvents: 0,
            exposedEvents: 0
        };
    }

    const tr = roundCtx.playerMicroTracker;
    const dt = clamp(now - (tr.lastTime || now), 0, 0.15);
    tr.lastTime = now;
    if (dt <= 0.0005) return;

    const wep = p.getWeapon ? p.getWeapon() : null;
    const wepKey = p.getEquippedKey ? p.getEquippedKey() : null;
    const isGun = Boolean(wep && (wep.category === 'rifle' || wep.category === 'smg' || wep.category === 'pistol'));
    const clipNow = p.getCurrentClip ? p.getCurrentClip() : null;

    if (isGun && clipNow !== null) {
        if (tr.lastWepKey === wepKey && tr.lastClip !== null && clipNow < tr.lastClip) {
            const fired = tr.lastClip - clipNow;
            if ((now - tr.lastShotAt) > 0.28 && tr.curBurst > 0) {
                tr.bursts.push(clamp(tr.curBurst, 1, 9));
                if (tr.bursts.length > 10) tr.bursts.shift();
                tr.curBurst = 0;
            }
            tr.curBurst += fired;
            tr.lastShotAt = now;
        }
        tr.lastClip = clipNow;
        tr.lastWepKey = wepKey;
    } else {
        tr.lastClip = null;
        tr.lastWepKey = wepKey;
    }

    if (tr.curBurst > 0 && (now - tr.lastShotAt) > 0.30) {
        tr.bursts.push(clamp(tr.curBurst, 1, 9));
        if (tr.bursts.length > 10) tr.bursts.shift();
        tr.curBurst = 0;
    }

    const enemies = p.team === 'CT' ? (world.livingT || []) : (world.livingCT || []);
    const seesEnemy = enemies.some(e =>
        e && !e.isDead &&
        Math.hypot(e.x - p.x, e.y - p.y) <= 720 &&
        !isInsideSmoke(e.x, e.y, 12) &&
        getMapLineOfSight(p.x, p.y, e.x, e.y)
    );
    if (seesEnemy) tr.lastVisibleEnemyAt = now;

    const inFight = seesEnemy || (now - tr.lastShotAt) <= 1.8 || (now - tr.lastVisibleEnemyAt) <= 1.5;
    if (!inFight) {
        tr.hadLOSEarlier = false;
        return;
    }

    tr.combatTicks++;
    if (p.isCrouching) tr.crouchTicks++;

    // Detect cover-kiting: breaking LOS behind a wall shortly after firing or spotting an enemy
    if (tr.hadLOSEarlier && !seesEnemy && (now - tr.lastShotAt) <= 1.4) {
        tr.kiteEvents++;
    } else if (seesEnemy && (now - tr.lastShotAt) <= 0.6) {
        tr.exposedEvents++;
    }
    tr.hadLOSEarlier = seesEnemy;

    const movingNow = Math.hypot(p.vx || 0, p.vy || 0) > 45;
    if (movingNow !== tr.wasMoving) {
        const dur = now - tr.stateStart;
        if (tr.wasMoving && dur >= 0.12 && dur <= 0.50) {
            tr.strafeDurs.push(dur);
            if (tr.strafeDurs.length > 10) tr.strafeDurs.shift();
        } else if (!tr.wasMoving && dur >= 0.10 && dur <= 0.42) {
            tr.stopDurs.push(dur);
            if (tr.stopDurs.length > 10) tr.stopDurs.shift();
        }
        tr.wasMoving = movingNow;
        tr.stateStart = now;
    }
}

function recordWinningPlayerMicroStyle(bucket) {
    const tr = roundCtx.playerMicroTracker;
    if (!tr || !brain.playerMicroStyle) return;

    const avg = (arr, fallback) => arr.length > 0 ? (arr.reduce((s, v) => s + v, 0) / arr.length) : fallback;
    const strafeObs = clamp(avg(tr.strafeDurs, 0.24), 0.16, 0.42);
    const stopObs = clamp(avg(tr.stopDurs, 0.20), 0.14, 0.34);
    const burstObs = clamp(Math.round(avg(tr.bursts.length ? tr.bursts : (tr.curBurst > 0 ? [tr.curBurst] : []), bucket === 'LONG' ? 3 : 5)), 2, 8);
    const crouchObs = tr.combatTicks >= 10 ? clamp(tr.crouchTicks / tr.combatTicks, 0.0, 0.45) : 0.18;
    const totalKiteChecks = tr.kiteEvents + Math.floor(tr.exposedEvents / 18);
    const kiteObs = totalKiteChecks > 0 ? clamp(tr.kiteEvents / totalKiteChecks, 0.20, 0.94) : 0.60;

    let peekStyle = 'SLICE_BURST';
    let peekStepDist = 34;
    if (strafeObs >= 0.31 && kiteObs < 0.58) {
        peekStyle = 'WIDE_SWING';
        peekStepDist = 54;
    } else if (strafeObs <= 0.20 && kiteObs >= 0.62) {
        peekStyle = 'JIGGLE_INFO';
        peekStepDist = 22;
    } else if (kiteObs >= 0.58) {
        peekStyle = 'SHOULDER_BAIT';
        peekStepDist = 26;
    }

    const prev = brain.playerMicroStyle[bucket];
    if (!prev) {
        brain.playerMicroStyle[bucket] = {
            burstCap: burstObs,
            strafeWindow: Number(strafeObs.toFixed(2)),
            stopWindow: Number(stopObs.toFixed(2)),
            crouchTapChance: Number(crouchObs.toFixed(2)),
            coverKiteBias: Number(kiteObs.toFixed(2)),
            peekStyle,
            peekStepDist,
            samples: 1,
            lastRound: brain.roundsProcessed + 1
        };
    } else {
        const lr = prev.samples < 4 ? 0.35 : 0.20;
        prev.burstCap = clamp(Math.round(prev.burstCap * (1 - lr) + burstObs * lr), 2, 8);
        prev.strafeWindow = Number(clamp(prev.strafeWindow * (1 - lr) + strafeObs * lr, 0.16, 0.42).toFixed(2));
        prev.stopWindow = Number(clamp(prev.stopWindow * (1 - lr) + stopObs * lr, 0.14, 0.34).toFixed(2));
        prev.crouchTapChance = Number(clamp(prev.crouchTapChance * (1 - lr) + crouchObs * lr, 0.0, 0.45).toFixed(2));
        prev.coverKiteBias = Number(clamp(prev.coverKiteBias * (1 - lr) + kiteObs * lr, 0.15, 0.95).toFixed(2));
        prev.peekStyle = peekStyle;
        prev.peekStepDist = peekStepDist;
        prev.samples = (prev.samples || 1) + 1;
        prev.lastRound = brain.roundsProcessed + 1;
    }
}

/* ==========================================================================
   COMBAT HIT, SPATIAL DISCOVERY & DEATH FORENSIC REFLECTION
   ========================================================================== */
function recordDiscoveredSpot(x, y, angle, side, successBoost, isSniper = false, sightDist = 0, phaseOverride = null) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (checkWallCollision(x, y, 22)) return;
    const phase = phaseOverride || (c4State.isPlanted ? 'POST_PLANT' : 'PRE_PLANT');
    const spots = brain.discoveredSpots;
    const minSpread = (brain.evolutionCleans || 0) >= MAX_EVOLUTION_CLEANS ? 220 : 155;
    const existing = spots.find(s => s.side === side && s.phase === phase && Math.hypot(s.x - x, s.y - y) < minSpread);
    if (existing) {
        existing.trials = (existing.trials || 0) + 1;
        existing.fitness = clamp(existing.fitness * 0.78 + successBoost * 0.22, 0.1, 0.98);
        if (isSniper) existing.isSniper = true;
        if (sightDist > (existing.sightDist || 0)) existing.sightDist = Math.round(sightDist);
    } else {
        spots.push({
            id: `SP_${++brain.nextId}`,
            x: Math.round(x),
            y: Math.round(y),
            angle: Number((angle || 0).toFixed(2)),
            side,
            phase,
            isSniper: Boolean(isSniper),
            sightDist: Math.round(sightDist || 0),
            trials: 1,
            fitness: clamp(successBoost, 0.45, 0.85),
            lastUsedRound: brain.roundsProcessed
        });
        const bucketPeers = spots.filter(s => s.side === side && s.phase === phase);
        if (bucketPeers.length > SPATIAL_SPOT_BUCKET_CAP) {
            bucketPeers.sort((a, b) => (a.fitness || 0) - (b.fitness || 0));
            const weakest = bucketPeers[0];
            const wIdx = spots.indexOf(weakest);
            if (wIdx !== -1) spots.splice(wIdx, 1);
        }
    }
}

export function onEvoCombatHit(attacker, victim, damage, killed, isHeadshot, weaponKey) {
    if (!isEvolutionActive() || !attacker || !victim || attacker.team === victim.team) return;
    if (victim.isApocalypseClone || attacker.isApocalypseClone) return;
    loadBrain();

    const now = world.gameTime;
    const isGold = (brain.evolutionCleans || 0) >= MAX_EVOLUTION_CLEANS;
    const involvesPlayer = attacker === world.player || victim === world.player;
    const duelWeight = involvesPlayer ? 1.0 : 0.65;

    const contactSite = attacker.y <= 680 ? 'A' : (attacker.y >= 1320 ? 'B' : null);
    if (contactSite) {
        recordEnemyMacroObservation(victim.team, 'CONTACT', contactSite);
    }
    if (!c4State.isPlanted) {
        recordContactTimingObservation(victim.team, attacker, attacker.x, attacker.y);
    }

    if (isApocalypseMode()) {
        // Credit BOTH bots AND player so bots learn from winning player ability plays
        const trackableCaster = attacker.isBot || attacker === world.player;
        if (trackableCaster && (attacker.hunterInstinctUntil || 0) > now) {
            recordApocalypseAbilityEvent(attacker, killed ? 'HUNTER_KILL' : 'HUNTER_HIT', { damage });
        }
        if (trackableCaster && (attacker.adrenalineUntil || 0) > now) {
            recordApocalypseAbilityEvent(attacker, killed ? 'ADRENALINE_KILL' : 'ADRENALINE_DMG', { damage });
        }
        if ((apocalypseState.sixthSenseUntilByTeam?.[attacker.team] || 0) > now) {
            const victimSmoked = isInsideSmoke(victim.x, victim.y, 14);
            const wallOrBlind = victimSmoked || !getMapLineOfSight(attacker.x, attacker.y, victim.x, victim.y);
            recordApocalypseAbilityEvent(attacker.team, 'SIXTH_SENSE_TEAM_HIT', {
                damage,
                killed: Boolean(killed),
                inSmoke: victimSmoked,
                hardReveal: wallOrBlind
            });
        }
        if (attacker.isBot && attacker._apocCounterState && attacker._apocCounterState.expiresAt > now) {
            recordApocalypseCounterCombat(attacker, damage, Boolean(killed));
        }
    }

    if (attacker.isBot) {
        const st = getBotStat(attacker);
        st.dmgDealt += damage;

        const activeSmokeHitEv = Array.isArray(roundCtx.smokeBlindEvents)
            ? roundCtx.smokeBlindEvents.find(ev => !ev.resolved && ev.botId === attacker.id && (now - ev.startTime) <= 2.4)
            : null;
        if (activeSmokeHitEv) {
            activeSmokeHitEv.firedBack = true;
            activeSmokeHitEv.dmgDealt += damage;
            if (killed) activeSmokeHitEv.kills += 1;
            roundCtx.smokeBlindActivity = true;
        }

        if (isInsideSmoke(victim.x, victim.y, 14) || isInsideSmoke(attacker.x, attacker.y, 14)) {
            const blindCfg = getActiveSmokeBlindSprayTactic(attacker, false);
            const fSec = clamp(blindCfg?.smokeFollowupSec ?? 1.15, 0.65, 1.75);
            attacker._smokeHitFollowupUntil = world.gameTime + fSec;
            attacker._smokeHitFollowupPos = { x: victim.x, y: victim.y };
            roundCtx.smokeBlindActivity = true;
            // Avoid double-counting if this hit is already being graded inside an active smoke-hit reaction episode
            if (blindCfg && !activeSmokeHitEv) {
                blindCfg.trials = (blindCfg.trials || 0) + 0.40;
                blindCfg.fitness = Number(clamp((blindCfg.fitness ?? 0.52) + (killed ? 0.06 : 0.025), 0.08, 0.96).toFixed(3));
            }
            if (attacker._evoActiveRule) {
                const r = attacker._evoActiveRule;
                r.trials = (r.trials || 0) + 0.35;
                r.fitness = Number(clamp((r.fitness ?? 0.52) + (killed ? 0.04 : 0.015), 0.05, 0.98).toFixed(3));
            }
        }

        // T Anti-Defuse smoke-spray hit credit (matches both Priority 5A SMOKE_SPRAY_BOMB & 6A SMOKE_SPRAY)
        if (attacker.team === 'T' && c4State.isPlanted &&
            (attacker._evoLastAntiDefuseMode === 'SMOKE_SPRAY' || attacker._evoLastAntiDefuseMode === 'SMOKE_SPRAY_BOMB') &&
            (now - (attacker._evoLastAntiDefuseTime || -99)) <= 1.2) {
            roundCtx.tAntiDefuse.smokeHits += 1;
        }

        // Credit HE / Molotov damage directly to the thrown grenade's utility impact record
        if ((weaponKey === 'HEGRENADE' || weaponKey === 'MOLOTOV') && roundCtx.pendingUtilityThrows?.length) {
            const matchThrow = roundCtx.pendingUtilityThrows.find(u =>
                !u.resolved && u.bot === attacker && u.type === weaponKey && (now - u.thrownAt) <= 7.5
            );
            if (matchThrow) matchThrow.dmgDealt += damage;
        }

        // Speculative Pre-Fire / Hot-Angle Probe & Per-Spot Sprayability hit credit
        const isProbeHit = Boolean(attacker.isPrefiringProbe || (now - (attacker._evoLastProbeTime || -99)) <= 0.55);
        if (isProbeHit) {
            roundCtx.prefireProbe.probeHits += 1;
            if (killed) roundCtx.prefireProbe.probeKills += 1;
            const ps = attacker._evoLastPrefireSpot;
            if (ps && (now - ps.time) <= 1.8) {
                const spot = findOrCreatePrefireSpot(attacker.team, ps.x, ps.y, true);
                if (spot) {
                    if (!ps.hitCredited) {
                        ps.hitCredited = true;
                        spot.hits = (spot.hits || 0) + 1;
                        spot.sprayability = Number(clamp((spot.sprayability ?? 0.55) + 0.14, 0.08, 0.95).toFixed(2));
                    }
                    if (killed) {
                        spot.kills = (spot.kills || 0) + 1;
                        spot.sprayability = Number(clamp((spot.sprayability ?? 0.55) + 0.20, 0.08, 0.95).toFixed(2));
                        spot.preferredBurst = clamp((spot.preferredBurst ?? 6) + 1, 4, 10);
                    }
                }
            }
        }

        // Unified Spot Counterplay damage-efficiency reward (promotes low-damage winning angles & modes)
        const acp = attacker._evoActiveCounterplay;
        if (acp && !acp.resolved && (now - acp.startedAt) <= 4.5 &&
            Math.hypot(victim.x - acp.enemyX, victim.y - acp.enemyY) <= 275) {
            const dealt = Math.max(damage, (st.dmgDealt || 0) - (acp.dmgDealtStart || 0));
            const taken = Math.max(0, (st.dmgTaken || 0) - (acp.dmgTakenStart || 0));
            if (killed || dealt >= 75) {
                acp.resolved = true;
                const dmgRatio = dealt / Math.max(25, taken);
                const cpFit = clamp(0.42 + 0.36 * clamp(dmgRatio / 2.5, 0, 1) + (killed ? 0.22 : 0), 0.15, 0.96);
                const cpSpot = findOrCreateCounterplaySpot(attacker.team, acp.enemyX, acp.enemyY, true);
                applyCounterplayModeUpdate(cpSpot, acp.mode, cpFit, { x: attacker.x, y: attacker.y }, dmgRatio, false);
            }
        }

        if (killed) {
            st.kills++;
            const stageSess = attacker.team === 'CT' ? roundCtx.retakeStageSessions?.[attacker.id] : null;
            if (stageSess && (now - (stageSess.lastActiveAt || -99)) <= 1.25) {
                stageSess.ambushKills = (stageSess.ambushKills || 0) + 1;
            }
            const squadBots = attacker.team === 'CT' ? (world.livingCT || []) : (world.livingT || []);
            const matchedPunishBot = squadBots.find(m =>
                m?._activeSmokeSparkPunish &&
                now <= m._activeSmokeSparkPunish.expiresAt &&
                (m._activeSmokeSparkPunish.shooter === victim ||
                    Math.hypot(m._activeSmokeSparkPunish.x - victim.x, m._activeSmokeSparkPunish.y - victim.y) <= 260)
            );
            if (matchedPunishBot) {
                roundCtx.smokePunish.attempted = true;
                if (isInsideSmoke(victim.x, victim.y, 14)) {
                    roundCtx.smokePunish.sparkKills += 1;
                } else {
                    roundCtx.smokePunish.exitKills += 1;
                }
                squadBots.forEach(m => {
                    if (m?._activeSmokeSparkPunish && m._activeSmokeSparkPunish.shooter === victim) {
                        m._activeSmokeSparkPunish = null;
                    }
                });
            }
            if (attacker.team === 'CT' && c4State.isPlanted && (now - (roundCtx.ctDefuse.lastFakeTime || -99)) <= 3.5) {
                roundCtx.ctDefuse.baitKillAfterFake = true;
            }
            if (attacker.team === 'T' && !c4State.isPlanted && (now - (roundCtx.tPlant.lastFakeTime || -99)) <= 3.8) {
                roundCtx.tPlant.baitKillAfterFake = true;
            }
            if (attacker.team === 'T' && c4State.isPlanted &&
                (now - (attacker._evoLastAntiDefuseTime || -99)) <= 3.0 &&
                (victim === c4State.designatedDefuser || victim.isDefusing ||
                    Math.hypot(victim.x - c4State.plantX, victim.y - c4State.plantY) <= 185)) {
                roundCtx.tAntiDefuse.defuserKilled = true;
            }

            const killDist = Math.hypot(victim.x - attacker.x, victim.y - attacker.y);
            const isSniperKill = weaponKey === 'AWP' || attacker.getEquippedKey?.() === 'AWP';
            recordDiscoveredSpot(attacker.x, attacker.y, attacker.angle, attacker.team, involvesPlayer ? 0.80 : 0.65, isSniperKill, killDist);

            const killBucket = getRangeBucket(killDist);
            const rigorHit = getStageRigor();
            const killMicro = st.microByRange[killBucket] || attacker._evoMicro?.[killBucket] || getBotMicroGenes(attacker, killDist);
            if (killMicro) {
                const microWeight = involvesPlayer ? 1.0 : 0.65;
                killMicro.trials = (killMicro.trials || 0) + microWeight;
                const baseLr = killMicro.trials <= rigorHit.minTrials ? rigorHit.emaEarly : rigorHit.emaMature;
                const lr = baseLr * microWeight;
                killMicro.fitness = clamp(killMicro.fitness * (1 - lr) + 0.88 * lr, 0.05, 0.98);
            }
            if (attacker._evoActiveRule) {
                const r = attacker._evoActiveRule;
                r.trials = (r.trials || 0) + duelWeight;
                const baseRuleLr = r.trials <= rigorHit.minTrials ? rigorHit.emaEarly : rigorHit.emaMature;
                const lr = baseRuleLr * duelWeight;
                r.fitness = clamp(r.fitness * (1 - lr) + 0.90 * lr, 0.05, 0.98);
            }
        }
        roundCtx.teamDamageDealt[attacker.team] += damage;
    } else if (attacker === world.player) {
        // Credit player HE / Molotov damage to tracked player grenade throws
        if ((weaponKey === 'HEGRENADE' || weaponKey === 'MOLOTOV') && roundCtx.pendingUtilityThrows?.length) {
            const matchThrow = roundCtx.pendingUtilityThrows.find(u =>
                !u.resolved && u.isPlayerLineup && u.type === weaponKey && (now - u.thrownAt) <= 7.5
            );
            if (matchThrow) matchThrow.dmgDealt += damage;
        }

        if (killed) {
            const killDist = Math.hypot(victim.x - attacker.x, victim.y - attacker.y);
            const isSniperKill = weaponKey === 'AWP' || attacker.getEquippedKey?.() === 'AWP';
            const inTSpawn = attacker.team === 'T' && !c4State.isPlanted && attacker.x < 520 && attacker.y > 1320;
            // Learn CT spots, post-plant spots, AND non-spawn pre-plant T pick/lurk spots
            if (!inTSpawn) {
                recordDiscoveredSpot(attacker.x, attacker.y, attacker.angle, attacker.team, 0.78, isSniperKill, killDist);
            }
            // Observe winning gunplay strafe/stop/burst/kite rhythm (excluding AWP/knife/nades)
            if (!isSniperKill && !['KNIFE', 'HEGRENADE', 'MOLOTOV'].includes(weaponKey)) {
                recordWinningPlayerMicroStyle(getRangeBucket(killDist));
            }
        }
    }

    if (victim.isBot) {
        const st = getBotStat(victim);
        st.dmgTaken += damage;
        roundCtx.teamDamageTaken[victim.team] += damage;

        const blindHit = isInsideSmoke(victim.x, victim.y, 12) ||
            isInsideSmoke(attacker.x, attacker.y, 12) ||
            !getMapLineOfSight(attacker.x, attacker.y, victim.x, victim.y);
        if (blindHit && !killed) {
            victim._evoBlindTagTime = now;
        }

        if (killed) {
            roundCtx.lastAllyDeathTime[victim.team] = now;
            roundCtx.lastAllyDeathPos[victim.team] = { x: victim.x, y: victim.y };
            reflectOnBotDeath(victim, attacker, weaponKey, duelWeight);
        }
    }
}

function reflectOnBotDeath(bot, killer, weaponKey, duelWeight = 1.0) {
    const now = world.gameTime;
    const dist = Math.hypot(killer.x - bot.x, killer.y - bot.y);
    const bucket = getRangeBucket(dist);
    const stat = getBotStat(bot);
    const isPlayerKill = killer === world.player;

    const inSmoke = isInsideSmoke(bot.x, bot.y, 14) || isInsideSmoke(killer.x, killer.y, 14);
    const noWallLOS = !getMapLineOfSight(killer.x, killer.y, bot.x, bot.y);
    const blindKill = inSmoke || noWallLOS;

    const exposureSec = bot._evoExposedSince ? (now - bot._evoExposedSince) : 0;
    const botReaction = bot.humanReactionDelay || 0.178;
    const preAimedFastKill = !blindKill && exposureSec > 0 && exposureSec < (botReaction * 0.90);

    const tags = [];
    const hadAudioLeak = (now - (bot._evoLastLoudTime || -99)) <= 2.5;
    const hadTracerOrUtilLeak = (now - (bot._evoLastLeakActionTime || -99)) <= 2.0;
    const hadBlindTagBefore = (now - (bot._evoBlindTagTime || -99)) >= 0.22 && (now - (bot._evoBlindTagTime || -99)) <= 1.8;
    const enemySixthSenseActive = isApocalypseMode() &&
        Boolean(killer && killer.team !== bot.team && (apocalypseState.sixthSenseUntilByTeam?.[killer.team] || 0) > now);
    const sixthSenseSmokeKill = Boolean(enemySixthSenseActive && inSmoke);
    const sixthSensePreAimKill = Boolean(enemySixthSenseActive && !inSmoke && (preAimedFastKill || noWallLOS || (exposureSec > 0 && exposureSec <= 0.35)));

    if (enemySixthSenseActive) {
        recordEnemySixthSenseDeath(bot, sixthSenseSmokeKill, sixthSensePreAimKill);
    }

    if (sixthSenseSmokeKill) {
        tags.push('SIXTH_SENSE_SMOKE_KILL');
    } else if (sixthSensePreAimKill) {
        tags.push('SIXTH_SENSE_PREAIM_KILL');
    } else if (blindKill) {
        if (hadBlindTagBefore) {
            tags.push('TAGGED_THEN_SPRAYED');
            if (isPlayerKill) brain.playerTendencies.probeThenSprayKills++;
        } else if (hadAudioLeak) {
            tags.push('AUDIO_LEAK');
        } else if (hadTracerOrUtilLeak) {
            tags.push('TRACER_OR_UTIL_LEAK');
        } else if (c4State.isPlanted && inSmoke && ((bot.team === 'CT' ? world.livingCT : world.livingT).length <= 2)) {
            tags.push('ELIMINATION_READ');
            if (isPlayerKill) brain.playerTendencies.eliminationReadKills++;
        } else {
            tags.push('PREDICTABILITY_READ');
            if (isPlayerKill) brain.playerTendencies.blindSmokeKills++;
        }
    } else if (preAimedFastKill) {
        tags.push('PREDICTABILITY_READ');
        if (isPlayerKill) brain.playerTendencies.preAimFastKills++;
    }
    const mates = (bot.team === 'CT' ? world.livingCT : world.livingT) || [];
    const allyNearby = mates.some(m => m && m !== bot && !m.isDead && Math.hypot(m.x - bot.x, m.y - bot.y) <= 360);
    stat.died = true;
    stat.deathElapsed = Math.max(0, 115 - (matchState.roundTimer || 0));
    stat.diedWithTradeAlly = allyNearby;
    stat.diedIsolated = !allyNearby && mates.length >= 1;
    if (stat.diedIsolated) tags.push('ISOLATED_DEATH');

    // Reload discipline learning
    const rd = brain.reloadDiscipline;
    if (rd) {
        const diedReloading = Boolean(bot.isReloading || (bot._reloadStartedAt && (now - bot._reloadStartedAt) <= 1.2));
        const curClip = bot.getCurrentClip ? bot.getCurrentClip() : 1;
        if (diedReloading) {
            tags.push('RELOAD_CAUGHT');
            rd.caughtReloading = (rd.caughtReloading || 0) + 1;
            const step = isPlayerKill ? 1.0 : 0.35;
            if ((bot._reloadStartClip || 0) > 0) {
                rd.safeDist = Math.round(clamp(rd.safeDist + 26 * step, 260, 540));
                rd.cautiousClipRatio = Number(clamp(rd.cautiousClipRatio - 0.03 * step, 0.14, 0.44).toFixed(2));
                rd.preferCover = true;
            }
        } else if (curClip <= 0) {
            tags.push('DRY_FIRE_CAUGHT');
            rd.caughtDry = (rd.caughtDry || 0) + 1;
            const step = isPlayerKill ? 1.0 : 0.35;
            rd.lullTopOffRatio = Number(clamp(rd.lullTopOffRatio + 0.04 * step, 0.38, 0.72).toFixed(2));
            rd.cautiousClipRatio = Number(clamp(rd.cautiousClipRatio + 0.02 * step, 0.14, 0.44).toFixed(2));
        }
    }

    // CT Defuse Forensics
    if (bot.team === 'CT' && c4State.isPlanted &&
        (bot.isDefusing || (now - (bot._evoLastStickTime || -99)) <= 0.85)) {
        const stickReason = bot._evoLastStickReason || '';
        if (stickReason === 'ENEMY_FAR') {
            tags.push('MISJUDGED_FAR_STICK');
            roundCtx.ctDefuse.failureTags.push('MISJUDGED_FAR_STICK');
        } else if (stickReason === 'TEAMMATE_COVER' || allyNearby) {
            tags.push('COVER_FAILED_STICK');
            roundCtx.ctDefuse.failureTags.push('COVER_FAILED_STICK');
        } else {
            tags.push('UNCOVERED_STICK_DEATH');
            roundCtx.ctDefuse.failureTags.push('UNCOVERED_STICK_DEATH');
        }
    }

    // T Plant Forensics
    if (bot.team === 'T' && !c4State.isPlanted &&
        (bot.executePhase === 'PLANT_LOCK' || (now - (bot._evoLastPlantLockTime || -99)) <= 0.85)) {
        const plantReason = bot._evoLastPlantReason || '';
        if (plantReason === 'COVERED' || allyNearby) {
            tags.push('COVER_FAILED_PLANT');
            roundCtx.tPlant.failureTags.push('COVER_FAILED_PLANT');
        } else {
            tags.push('CAUGHT_PLANTING');
            roundCtx.tPlant.failureTags.push('CAUGHT_PLANTING');
        }
    }

    // T Anti-Defuse Forensics (detect getting baited by a CT fake-defuse vs. losing a normal contest duel)
    if (bot.team === 'T' && c4State.isPlanted && (now - (c4State.lastDefuseSoundTime || -99)) <= 3.2) {
        const sinceDefuseClick = now - (c4State.lastDefuseSoundTime || -99);
        if (!c4State.isBeingDefused && sinceDefuseClick <= 2.6) {
            tags.push('BAITED_BY_FAKE_DEFUSE');
            roundCtx.tAntiDefuse.failureTags.push('BAITED_BY_FAKE_DEFUSE');
        } else if ((now - (bot._evoLastAntiDefuseTime || -99)) <= 2.5) {
            tags.push('LOST_DEFUSE_DUEL');
            roundCtx.tAntiDefuse.failureTags.push('LOST_DEFUSE_DUEL');
        }
    }

    // AWPer Scope / Unscope & Positioning Forensics (Expert accuracy stays untouched; only scope timing & position evolve)
    const botIsAWP = bot.getEquippedKey?.() === 'AWP' || bot.archetype === 'AWPER';
    if (botIsAWP) {
        if (bot.isScoped && dist < 290) {
            tags.push('AWP_CAUGHT_SCOPED_CLOSE');
            roundCtx.awpFailureTags.push('AWP_CAUGHT_SCOPED_CLOSE');
        } else if (bot.getEquippedKey?.() === 'AWP' && !bot.isScoped && dist >= 420 &&
            (bot.awpBoltTimer || 0) <= 0 && !bot.isReloading) {
            tags.push('AWP_CAUGHT_UNSCOPED_LONG');
            roundCtx.awpFailureTags.push('AWP_CAUGHT_UNSCOPED_LONG');
        }
        if ((now - (bot.lastShotTime || -99)) <= 3.5 && Math.hypot(bot.vx || 0, bot.vy || 0) < 35) {
            tags.push('AWP_REPEEKED_SAME_ANGLE');
            roundCtx.awpFailureTags.push('AWP_REPEEKED_SAME_ANGLE');
        }
    }

    // Pre-Fire / Suspicion Probe Forensics (self-corrects wasted spam & penalizes punished spots in prefireSpotMemory)
    const probedRecently = (now - (bot._evoLastProbeTime || -99)) <= 2.6;
    const recentPrefireSpot = bot._evoLastPrefireSpot && (now - bot._evoLastPrefireSpot.time) <= 2.6
        ? bot._evoLastPrefireSpot
        : null;
    if (recentPrefireSpot && !recentPrefireSpot.hitCredited) {
        const punishedSpot = findOrCreatePrefireSpot(bot.team, recentPrefireSpot.x, recentPrefireSpot.y, true);
        if (punishedSpot) {
            punishedSpot.punishments = (punishedSpot.punishments || 0) + 1;
            const punStep = isPlayerKill ? 0.22 : 0.12;
            punishedSpot.sprayability = Number(clamp((punishedSpot.sprayability ?? 0.55) - punStep, 0.08, 0.95).toFixed(2));
            punishedSpot.preferredBurst = clamp((punishedSpot.preferredBurst ?? 6) - 1, 4, 10);
        }
        bot._evoLastPrefireSpot = null;
    }
    // Unified Spot Counterplay death penalty: lowers failed mode & clears bad counter-position so bots rotate tactics
    const failCp = bot._evoActiveCounterplay;
    if (failCp && !failCp.resolved && (now - failCp.startedAt) <= 4.0) {
        failCp.resolved = true;
        const dealt = Math.max(0, (stat.dmgDealt || 0) - (failCp.dmgDealtStart || 0));
        const failFit = clamp(0.08 + 0.30 * clamp(dealt / 100, 0, 1), 0.08, 0.38);
        const cpSpot = findOrCreateCounterplaySpot(bot.team, failCp.enemyX, failCp.enemyY, true);
        applyCounterplayModeUpdate(cpSpot, failCp.mode, failFit, null, 0, dealt < 40);
        bot._evoActiveCounterplay = null;
    }
    // Consequence check on discovered spots: if a bot gets shut down holding a learned spot with low damage, demote it
    if ((stat.dmgDealt || 0) < 40 && Array.isArray(brain.discoveredSpots)) {
        const curPhase = c4State.isPlanted ? 'POST_PLANT' : 'PRE_PLANT';
        const usedSpot = brain.discoveredSpots.find(sp =>
            sp.side === bot.team && sp.phase === curPhase && Math.hypot(sp.x - bot.x, sp.y - bot.y) < 85
        );
        if (usedSpot) {
            usedSpot.trials = (usedSpot.trials || 1) + 1;
            usedSpot.fitness = Number(clamp((usedSpot.fitness ?? 0.65) * 0.80 + 0.15 * 0.20, 0.10, 0.98).toFixed(3));
        }
    }
    if (probedRecently && (recentPrefireSpot || tags.includes('TRACER_OR_UTIL_LEAK') || tags.includes('AUDIO_LEAK') || tags.includes('RELOAD_CAUGHT'))) {
        tags.push('PREFIRE_LEAKED_POS');
        roundCtx.prefireProbe.failureTags.push('PREFIRE_LEAKED_POS');
    } else if (!probedRecently && (preAimedFastKill || tags.includes('PREDICTABILITY_READ'))) {
        const knownHot = (brain.playerTendencies?.hotAngles || []).find(
            h => h.side === killer.team && (h.count || 0) >= 2 && Math.hypot(h.x - killer.x, h.y - killer.y) < 140
        );
        if (knownHot) {
            tags.push('PREFIRE_TOO_PASSIVE');
            roundCtx.prefireProbe.failureTags.push('PREFIRE_TOO_PASSIVE');
        }
    }

    // Utility Mistake Forensics: caught holding grenade or mid-throw
    const ud = brain.utilityDiscipline;
    if (ud && (bot.pendingUtilityThrow || [4, 5, 7, 8].includes(bot.activeSlot))) {
        tags.push('CAUGHT_PIN_PULLED');
        ud.caughtPinPulled = (ud.caughtPinPulled || 0) + 1;
        ud.requireCoverUnderFire = true;
        const step = isPlayerKill ? 1.0 : 0.35;
        ud.siteAttackUtilBias = Number(clamp((ud.siteAttackUtilBias ?? 0.74) - 0.04 * step, 0.35, 0.96).toFixed(2));
        ud.siteRetakeUtilBias = Number(clamp((ud.siteRetakeUtilBias ?? 0.80) - 0.03 * step, 0.40, 0.98).toFixed(2));
    }

    // Rear-Turn Discipline Forensics: shot in the back vs. caught looking away from front threat
    const rearD = brain.rearDiscipline;
    if (rearD) {
        const angToKiller = Math.atan2(killer.y - bot.y, killer.x - bot.x);
        let facingDiff = angToKiller - (bot.angle || 0);
        while (facingDiff > Math.PI) facingDiff -= Math.PI * 2;
        while (facingDiff < -Math.PI) facingDiff += Math.PI * 2;
        const absFacingDiff = Math.abs(facingDiff);
        const step = isPlayerKill ? 1.0 : 0.35;

        if (absFacingDiff > 1.92) {
            tags.push('BACKSTABBED');
            rearD.backstabs = (rearD.backstabs || 0) + 1;
            rearD.rearCheckIntervalSec = Number(clamp((rearD.rearCheckIntervalSec ?? 5.5) - 0.45 * step, 2.8, 8.5).toFixed(2));
            rearD.flankSoundTurnDist = Math.round(clamp((rearD.flankSoundTurnDist ?? 360) + 24 * step, 240, 540));
            rearD.frontLockConeDeg = Math.round(clamp((rearD.frontLockConeDeg ?? 100) + 4 * step, 80, 120));
        } else if (bot._evoLastRearCheckAt && (now - bot._evoLastRearCheckAt) <= 0.45) {
            tags.push('CAUGHT_LOOKING_AWAY');
            rearD.caughtLookingAway = (rearD.caughtLookingAway || 0) + 1;
            rearD.rearCheckIntervalSec = Number(clamp((rearD.rearCheckIntervalSec ?? 5.5) + 0.55 * step, 2.8, 8.5).toFixed(2));
            rearD.rearCheckDurSec = Number(clamp((rearD.rearCheckDurSec ?? 0.28) - 0.02 * step, 0.22, 0.44).toFixed(2));
            rearD.flankSoundTurnDist = Math.round(clamp((rearD.flankSoundTurnDist ?? 360) - 20 * step, 240, 540));
        }
    }

    // Smoke Dry-Push Forensics (skip when enemy Sixth Sense exposed the smoke so normal smoke habits aren't misblamed)
    const diedPushingSmoke = !sixthSenseSmokeKill && Boolean(
        (isInsideSmoke(bot.x, bot.y, 18) || (now - (bot._evoLastSmokeExitTime || -99)) <= 1.8) &&
        (bot.smokePushCommitted || bot.wasInSmokeCluster)
    );
    if (diedPushingSmoke) {
        tags.push('PUSHED_SMOKE_DIED');
    }

    // Resolve active smoke-hit reaction episode on death (quarantine if killed via enemy Sixth Sense)
    const deadSmokeEv = Array.isArray(roundCtx.smokeBlindEvents)
        ? roundCtx.smokeBlindEvents.find(ev => !ev.resolved && ev.botId === bot.id)
        : null;
    if (sixthSenseSmokeKill) {
        if (deadSmokeEv) deadSmokeEv.resolved = true;
        bot._evoLastBlindSmokeShotAt = 0;
    } else if (deadSmokeEv) {
        if (bot._evoLastBlindSmokeShotAt && (now - bot._evoLastBlindSmokeShotAt) <= 1.6) {
            deadSmokeEv.firedBack = true;
        }
        const failTag = gradeSmokeHitEvent(deadSmokeEv, isPlayerKill);
        if (failTag) tags.push(failTag);
        roundCtx.smokeBlindActivity = true;
        bot._evoLastBlindSmokeShotAt = 0;
    } else if (bot._evoLastBlindSmokeShotAt && (now - bot._evoLastBlindSmokeShotAt) <= 1.6) {
        // Step-test or smoke-followup shot got punished
        tags.push('SMOKE_SHOT_PUNISHED');
        roundCtx.smokeBlindTags.push('SMOKE_SHOT_PUNISHED');
        roundCtx.smokeBlindActivity = true;
        const blindCfg = getActiveSmokeBlindSprayTactic(bot, false);
        if (blindCfg) {
            const punW = isPlayerKill ? 1.0 : 0.65;
            blindCfg.trials = (blindCfg.trials || 0) + punW;
            blindCfg.fitness = Number(clamp((blindCfg.fitness ?? 0.52) * (1 - 0.28 * punW) + 0.12 * (0.28 * punW), 0.08, 0.96).toFixed(3));
        }
        bot._evoLastBlindSmokeShotAt = 0;
    }

    // Smoke-Spark Punish Forensics: died immediately after spraying back or while throwing containment utility
    const activePunish = bot._activeSmokeSparkPunish;
    if (activePunish && now <= activePunish.expiresAt) {
        roundCtx.smokePunish.attempted = true;
        if (activePunish.action === 'SPRAY_SPARK' || activePunish.action === 'AWP_SPARK_SNIPE') {
            tags.push('SPARK_SPRAY_LEAKED');
            roundCtx.smokePunish.failureTags.push('SPARK_SPRAY_LEAKED');
        } else if (activePunish.action?.startsWith('THROW_')) {
            tags.push('SPARK_CAUGHT_THROWING');
            roundCtx.smokePunish.failureTags.push('SPARK_CAUGHT_THROWING');
        }
        bot._activeSmokeSparkPunish = null;
    }

    // Only lower castThreshold if the bot died having cast ZERO abilities all round (prevents Lv.5 spam bug)
    const castCountThisRound = Object.keys(bot.apocalypseUsedAbilities || {}).length;
    if (isApocalypseMode() && brain.apocalypseTacticalBrain && castCountThisRound === 0) {
        brain.apocalypseTacticalBrain.castThreshold = Number(
            clamp((brain.apocalypseTacticalBrain.castThreshold ?? 0.50) - 0.006, 0.42, 0.64).toFixed(3)
        );
    }

    // Flag if this CT was ambushed while waiting in a retake ready zone
    if (bot.team === 'CT' && roundCtx.retakeStageSessions?.[bot.id]) {
        const stageSess = roundCtx.retakeStageSessions[bot.id];
        if ((now - (stageSess.lastActiveAt || -99)) <= 1.25) {
            stageSess.diedWhileStaging = true;
        }
    }

    // Feed System 2 (Reflection)
    recordReflectionDeath(bot, killer, tags, isPlayerKill);

    const wepCost = (bot.primaryKey ? WEAPONS[bot.primaryKey]?.price : 0) || 400;
    const valueRatio = clamp((stat.dmgDealt + stat.kills * 60) / Math.max(80, wepCost * 0.045), 0, 1.5);
    const stallScore = clamp(stat.deathElapsed / 45, 0, 1);

    const duelFitness = clamp(
        0.35 * clamp(stat.dmgDealt / 100, 0, 1) +
        0.30 * clamp(valueRatio / 1.2, 0, 1) +
        0.20 * stallScore +
        (stat.kills > 0 ? 0.25 : 0) -
        (tags.includes('PREDICTABILITY_READ') ? 0.15 : 0),
        0.05, 1.0
    );

    const isGoldNow = (brain.evolutionCleans || 0) >= MAX_EVOLUTION_CLEANS;
    const rigorDeath = getStageRigor();
    const usedMicro = stat.microByRange[bucket] || bot._evoMicro?.[bucket] || getBotMicroGenes(bot, dist);
    if (usedMicro && !sixthSenseSmokeKill) {
        const microWeight = isPlayerKill ? 1.0 : 0.65;
        usedMicro.trials = (usedMicro.trials || 0) + microWeight;
        const baseAlpha = usedMicro.trials <= rigorDeath.minTrials ? rigorDeath.emaEarly : rigorDeath.emaMature;
        const alpha = baseAlpha * microWeight;
        usedMicro.fitness = usedMicro.fitness * (1 - alpha) + duelFitness * alpha;
    }

    stat.triggeredRules.forEach(ruleId => {
        const r = (brain.emergentRules || []).find(item => item.id === ruleId);
        if (r) {
            r.trials = (r.trials || 0) + duelWeight;
            const baseAlpha = r.trials <= rigorDeath.minTrials ? rigorDeath.emaEarly : rigorDeath.emaMature;
            const alpha = baseAlpha * duelWeight;
            r.fitness = clamp(r.fitness * (1 - alpha) + duelFitness * alpha, 0.05, 0.98);
        }
    });

    // Register the enemy killer's position into victim-team counterplay (killer's own team already saved their spot in onEvoCombatHit)
    if (killer && killer.team !== bot.team) {
        findOrCreateCounterplaySpot(bot.team, killer.x, killer.y, true);
    }

    // Track repeated killer angles from BOTH players AND enemy bots (phase-tagged, 10-per-side cap so CT & T never evict each other)
    if (killer && killer.team !== bot.team) {
        const hot = brain.playerTendencies.hotAngles;
        const hotPhase = c4State.isPlanted ? 'POST_PLANT' : 'PRE_PLANT';
        const hotSite = c4State.isPlanted
            ? (c4State.plantSite || (killer.y < 960 ? 'A' : 'B'))
            : (killer.y <= 720 ? 'A' : (killer.y >= 1280 ? 'B' : 'MID'));
        const hotSpread = isGoldNow ? 210 : 145;
        const addWeight = isPlayerKill ? 1.0 : 0.75;
        const existing = hot.find(h =>
            h.side === killer.team &&
            (!h.phase || h.phase === hotPhase) &&
            Math.hypot(h.x - killer.x, h.y - killer.y) < hotSpread
        );
        if (existing) {
            existing.x = Math.round(existing.x * 0.6 + killer.x * 0.4);
            existing.y = Math.round(existing.y * 0.6 + killer.y * 0.4);
            existing.phase = hotPhase;
            existing.site = hotSite;
            existing.count = Number(Math.min(20, (existing.count || 1) + addWeight).toFixed(2));
            existing.lastRound = brain.roundsProcessed + 1;
        } else {
            hot.push({
                x: Math.round(killer.x),
                y: Math.round(killer.y),
                count: addWeight,
                side: killer.team,
                phase: hotPhase,
                site: hotSite,
                lastRound: brain.roundsProcessed + 1
            });
            const sideItems = hot.filter(h => h.side === killer.team).sort((a, b) => (b.count || 0) - (a.count || 0));
            if (sideItems.length > 10) {
                const keepSet = new Set(sideItems.slice(0, 10));
                brain.playerTendencies.hotAngles = hot.filter(h => h.side !== killer.team || keepSet.has(h));
            }
        }
    }

    if (tags.length > 0 && (isPlayerKill || rnd() < 0.65)) {
        roundCtx.failureTags[bot.team].push(...tags);
        roundCtx.failureTagsByRange[bucket]?.push(...tags);
        const roleBucket = ROLE_KEYS.includes(stat.archetype) ? stat.archetype : 'ANCHOR';
        roundCtx.failureTagsByRole[roleBucket]?.push(...tags);
    }

    // Record cross-game path danger spot where this bot died so future games route around or flush it
    const pmDeath = ensurePersistentPathMemory();
    const dList = pmDeath[bot.team]?.dangerNodes;
    if (Array.isArray(dList) && Number.isFinite(bot.x) && Number.isFinite(bot.y)) {
        const dPhase = c4State.isPlanted ? 'POST_PLANT' : 'PRE_PLANT';
        const dWeight = isPlayerKill ? 1.0 : 0.7;
        const existingDanger = dList.find(d => d && d.phase === dPhase && Math.hypot(d.x - bot.x, d.y - bot.y) < 135);
        if (existingDanger) {
            existingDanger.x = Math.round(existingDanger.x * 0.65 + bot.x * 0.35);
            existingDanger.y = Math.round(existingDanger.y * 0.65 + bot.y * 0.35);
            existingDanger.deaths = Number(Math.min(10, (existingDanger.deaths || 1) + dWeight).toFixed(2));
            existingDanger.lastRound = (brain.roundsProcessed || 0) + 1;
        } else {
            dList.push({
                x: Math.round(bot.x),
                y: Math.round(bot.y),
                phase: dPhase,
                deaths: dWeight,
                lastRound: (brain.roundsProcessed || 0) + 1
            });
            if (dList.length > 20) {
                dList.sort((a, b) => (b.deaths || 0) - (a.deaths || 0));
                dList.length = 20;
            }
        }
    }

    brain.recentReflections.unshift({
        round: brain.roundsProcessed + 1,
        bot: bot.name,
        team: bot.team,
        range: bucket,
        dmg: Math.round(stat.dmgDealt),
        tags,
        byPlayer: isPlayerKill
    });
    if (brain.recentReflections.length > 12) brain.recentReflections.length = 12;
}

/* ==========================================================================
   ROUND-END EVALUATION, PRUNING & UNSCRIPTED MUTATION
   ========================================================================== */
function evolvePool(pool, maxCap, mutateFn, directedTags, probationLimit = PROBATION_TRIALS) {
    if (!pool || pool.length === 0) return null;

    // Before 3 Evolves: once 134/134 is reached, stop all cleaning, expiry, and replacement until player presses EVOLVE
    if (isPreAscensionCapLocked(brain)) return null;

    const isPostAscension = (brain.evolutionCleans || 0) >= MAX_EVOLUTION_CLEANS;
    const rigor = getStageRigor();
    const effProbation = Math.max(probationLimit, rigor.minTrials);
    const staleExpiryRounds = isPostAscension ? 16 : (8 + getEvolutionStage() * 2);

    if (pool.length >= maxCap || isPostAscension) {
        for (let i = pool.length - 1; i >= 0; i--) {
            const s = pool[i];
            if ((s.trials || 0) < effProbation &&
                s.createdRound !== undefined &&
                (brain.roundsProcessed - s.createdRound) >= staleExpiryRounds &&
                pool.length > 2) {
                pool.splice(i, 1);
            }
        }
    }

    pool.sort((a, b) => (b.fitness || 0) - (a.fitness || 0));
    const elites = new Set(pool.filter(s => (s.trials || 0) >= effProbation).slice(0, ELITE_COUNT));

    const tierCounts = {};
    for (let i = 0; i < pool.length; i++) {
        if (pool[i].buyTier) tierCounts[pool[i].buyTier] = (tierCounts[pool[i].buyTier] || 0) + 1;
    }

    const activeProbation = pool.filter(s =>
        (s.trials || 0) < effProbation && (s.parentId || s.createdRound !== undefined)
    ).length;
    const maxProbationAllowed = isPostAscension ? 1 : (pool.length < maxCap ? rigor.maxProbation : Math.min(2, rigor.maxProbation));
    if (activeProbation >= maxProbationAllowed) return null;

    let worstIdx = -1;
    if (pool.length >= maxCap) {
        let worstFit = Infinity;
        for (let i = 0; i < pool.length; i++) {
            const s = pool[i];
            if (elites.has(s) || (s.trials || 0) < effProbation) continue;
            if (s.buyTier && tierCounts[s.buyTier] <= 1) continue;
            if (s.fitness < worstFit) {
                worstFit = s.fitness;
                worstIdx = i;
            }
        }
        if (worstIdx === -1) return null;
    }

    // Pre-generation novelty check: tighter novelty & elite-only parents as rigor increases
    const minNoveltyDist = Math.max(0.09, rigor.cloneDist + 0.01);
    const parentPool = pool.slice(0, Math.min(rigor.parentTopK, pool.length));
    const isDirected = directedTags.length > 0 && rnd() < 0.86;

    let child = null;
    for (let attempt = 0; attempt < 6; attempt++) {
        const parent = pick(parentPool);
        const candidate = mutateFn(parent, (attempt < 4 && isDirected) ? directedTags : [], brain.nextId + 1);
        if (!candidate) continue;

        const tooSimilar = pool.some((existing, idx) => {
            if (idx === worstIdx) return false;
            if (existing.buyTier && candidate.buyTier && existing.buyTier !== candidate.buyTier) return false;
            if (Array.isArray(candidate.conditions) && Array.isArray(existing.conditions)) {
                return isRedundantEmergentRule(candidate, existing, isPostAscension);
            }
            return computeGeneSimilarityDistance(existing, candidate) < minNoveltyDist;
        });

        if (!tooSimilar) {
            brain.nextId++;
            child = candidate;
            break;
        }
    }

    if (child) {
        if (worstIdx !== -1) pool.splice(worstIdx, 1);
        child.createdRound = brain.roundsProcessed;
        pool.push(child);
        brain.totalMutations++;
        return child;
    }
    return null;
}

function mutateMacro(parent, tags, nextId) {
    const child = {
        ...parent,
        id: `${parent.side}_${nextId}`,
        trials: 0,
        wins: 0,
        fitness: 0.50,
        lastUsedRound: -99,
        parentId: parent.id
    };

    if (parent.side === 'T') {
        const stratPool = VALID_T_STRATS();
        const parentSite = T_STRATEGIES[parent.stratKey]?.targetSite || 'A';
        const oppSiteAlts = stratPool.filter(k => (T_STRATEGIES[k]?.targetSite || 'A') !== parentSite);
        const ctProf = brain.enemyMacroProfile?.CT;
        const ctPushesEarly = Boolean(tags.includes('BACKSTABBED') || (ctProf && (ctProf.infoPushRate || 0) >= 0.28));
        const ctStacksSites = Boolean((matchCounter.obsEnemyCT?.stacks || 0) >= 1 || (ctProf && (ctProf.stackRate || 0) >= 0.35));

        if (ctPushesEarly && rnd() < 0.55) {
            child.callStyle = 'DEFAULT_HOLD';
            child.supportSpacing = 'TIGHT_TRADE';
            child.syncStageSec = Number(clamp((parent.syncStageSec ?? 1.8) + 0.25, 0.8, 2.4).toFixed(2));
            child.note = 'T Call: DEFAULT_HOLD Anti-Push Trap';
        } else if ((tags.includes('PREDICTABILITY_READ') || tags.includes('STRAT_COUNTERED')) && stratPool.length > 1) {
            const alts = oppSiteAlts.length > 0 ? oppSiteAlts : stratPool.filter(k => k !== parent.stratKey);
            child.stratKey = pick(alts);
            if (ctStacksSites && rnd() < 0.55) {
                child.callStyle = 'MID_SPLIT';
            } else {
                child.callStyle = pick(['MID_SPLIT', 'FAKE_AND_HIT', 'SYNC_PINCER', 'LURK_SPLIT']);
            }
            child.supportSpacing = rnd() < 0.55 ? 'UTIL_TRAIL' : 'LATE_FLANK';
            child.utilSyncBias = Number(clamp((parent.utilSyncBias ?? 0.78) + 0.10, 0.35, 0.96).toFixed(2));
            child.utilityTimingShift = Number(clamp((parent.utilityTimingShift || 0) + (rnd() < 0.5 ? -1.2 : 1.2), -2.5, 2.5).toFixed(2));
            child.note = `T Call: Counter-Pivot ${child.callStyle} (${child.supportSpacing})`;
        } else if (tags.includes('ISOLATED_DEATH')) {
            child.callStyle = pick(['SYNC_PINCER', 'MID_SPLIT', 'FLASH_FLOOD', 'DEFAULT_HOLD']);
            child.supportSpacing = 'TIGHT_TRADE';
            child.syncStageSec = Number(clamp((parent.syncStageSec ?? 1.6) + 0.35, 0.8, 2.4).toFixed(2));
            child.utilSyncBias = Number(clamp((parent.utilSyncBias ?? 0.78) + 0.12, 0.35, 0.96).toFixed(2));
            child.stalematePivotSec = Number(clamp((parent.stalematePivotSec || 5.5) - 0.4, 4.8, 8.0).toFixed(2));
            child.splitAggression = Number(clamp((parent.splitAggression || 0.6) + 0.15, 0.25, 0.95).toFixed(2));
            child.note = `T Call: Tight ${child.callStyle} + Trade Support`;
        } else {
            // Flip target site (A <-> B) rather than swapping two identical-site preset keys that TACTICAL_NAV_GRAPH treats alike
            if (rnd() < 0.50 && oppSiteAlts.length > 0) child.stratKey = pick(oppSiteAlts);
            if (rnd() < 0.70) {
                const otherStyles = T_CALL_STYLES.filter(s => s !== parent.callStyle);
                child.callStyle = otherStyles.length > 0 ? pick(otherStyles) : pick(T_CALL_STYLES);
            }
            if (rnd() < 0.50) child.supportSpacing = pick(T_SUPPORT_SPACINGS);
            child.utilSyncBias = Number(clamp((parent.utilSyncBias ?? 0.78) + (rnd() - 0.5) * 0.24, 0.35, 0.96).toFixed(2));
            child.syncStageSec = Number(clamp((parent.syncStageSec ?? 1.5) + (rnd() - 0.5) * 0.8, 0.8, 2.4).toFixed(2));
            child.stalematePivotSec = Number(clamp((parent.stalematePivotSec || 5.5) + (rnd() - 0.5) * 1.4, 4.8, 8.0).toFixed(2));
            child.utilityTimingShift = Number(clamp((parent.utilityTimingShift || 0) + (rnd() - 0.5) * 1.8, -2.5, 2.5).toFixed(2));
            child.splitAggression = Number(clamp((parent.splitAggression || 0.6) + (rnd() - 0.5) * 0.25, 0.25, 0.95).toFixed(2));
            child.note = `T Call: ${child.callStyle} (${child.supportSpacing})`;
        }
        return child;
    }

    const ctObs = brain.enemyMacroProfile?.T;
    if (tags.includes('PREDICTABILITY_READ') || tags.includes('STRAT_COUNTERED')) {
        child.formation = pick(CT_FORMATIONS);
        child.coverStyle = pick(CT_COVER_STYLES);
        child.retakeTempo = pick(CT_RETAKE_TEMPOS);
        child.posture = rnd() < 0.5 ? 'INFO_PUSH' : 'EARLY_UTILITY';
        child.utilityTimingShift = Number(clamp((parent.utilityTimingShift || 0) + (rnd() < 0.5 ? -1.2 : 1.2), -2.5, 2.5).toFixed(2));
        child.note = `CT Call: ${child.formation} / ${child.coverStyle}`;
    } else if (tags.includes('ISOLATED_DEATH')) {
        child.formation = (ctObs && ctObs.siteABias > 0.58)
            ? (rnd() < 0.5 ? 'STACK_A' : 'HEAVY_A_NO_MID')
            : ((ctObs && ctObs.siteBBias > 0.58)
                ? (rnd() < 0.5 ? 'STACK_B' : 'HEAVY_B_NO_MID')
                : 'BALANCED');
        child.coverTiming = 'EARLY_AUDIO_CHEAT';
        child.coverStyle = rnd() < 0.55 ? 'CHOKE_UTIL_PINCH' : 'DEEP_CROSSFIRE';
        child.rotateDiscipline = 'FAST_ROTATE';
        child.retakeTempo = rnd() < 0.55 ? 'SYNC_PINCER' : 'BAIT_THEN_FLANK';
        child.note = `CT Call: ${child.formation} (${child.coverTiming} / ${child.coverStyle})`;
    } else {
        if (rnd() < 0.55) child.formation = pick(CT_FORMATIONS);
        if (rnd() < 0.50) child.coverTiming = pick(CT_COVER_TIMINGS);
        if (rnd() < 0.50) child.coverStyle = pick(CT_COVER_STYLES);
        if (rnd() < 0.45) child.rotateDiscipline = pick(CT_ROTATE_MODES);
        if (rnd() < 0.45) child.posture = pick(CT_POSTURES);
        if (rnd() < 0.50) child.retakeTempo = pick(CT_RETAKE_TEMPOS);
        child.utilityTimingShift = Number(clamp((parent.utilityTimingShift || 0) + (rnd() - 0.5) * 1.8, -2.5, 2.5).toFixed(2));
        child.note = `CT Call: ${child.formation} (${child.coverTiming} / ${child.retakeTempo})`;
    }
    return child;
}

function mutateRole(roleKey) {
    return (parent, tags, nextId) => {
        const child = { ...parent, id: `R_${roleKey.slice(0, 3)}_${nextId}`, trials: 0, fitness: 0.50, lastUsedRound: -99, parentId: parent.id };
        if (roleKey === 'ENTRY') {
            child.commitBias = Number(clamp((parent.commitBias ?? 0.65) + (rnd() - 0.5) * 0.24, 0.25, 0.95).toFixed(2));
            child.swingBonus = Math.round(clamp((parent.swingBonus ?? 6) + (rnd() - 0.5) * 8, 0, 16));
            child.burstDelta = clamp((parent.burstDelta ?? 0) + (rnd() < 0.45 ? (rnd() < 0.5 ? 1 : -1) : 0), -1, 2);
            child.smokePushBias = Number(clamp((parent.smokePushBias ?? 0.6) + (rnd() - 0.5) * 0.26, 0.20, 0.95).toFixed(2));
            child.note = `Role Entry (Commit ${Math.round(child.commitBias * 100)}%)`;
        } else if (roleKey === 'SUPPORT') {
            if (tags.includes('CAUGHT_PIN_PULLED')) {
                child.utilTimingShift = Number(clamp((parent.utilTimingShift ?? -0.4) - 0.45, -2.0, 1.5).toFixed(2));
                child.utilLeadBias = Number(clamp((parent.utilLeadBias ?? 0.78) - 0.14, 0.35, 0.98).toFixed(2));
                child.note = `Role Support: Safer Cover Utility`;
            } else if (tags.includes('TEAM_FLASHED')) {
                child.tradeDiscipline = Number(clamp((parent.tradeDiscipline ?? 0.75) + 0.12, 0.35, 0.98).toFixed(2));
                child.utilTimingShift = Number(clamp((parent.utilTimingShift ?? -0.4) - 0.35, -2.0, 1.5).toFixed(2));
                child.note = `Role Support: Clean Entry Flash`;
            } else if (tags.includes('WASTED_UTILITY')) {
                child.utilLeadBias = Number(clamp((parent.utilLeadBias ?? 0.78) - 0.10, 0.35, 0.98).toFixed(2));
                child.utilTimingShift = Number(clamp((parent.utilTimingShift ?? -0.4) + 0.35, -2.0, 1.5).toFixed(2));
                child.note = `Role Support: High-Impact Util Timing`;
            } else {
                child.utilTimingShift = Number(clamp((parent.utilTimingShift ?? -0.4) + (rnd() - 0.5) * 1.2, -2.0, 1.5).toFixed(2));
                child.utilLeadBias = Number(clamp((parent.utilLeadBias ?? 0.78) + (rnd() - 0.5) * 0.22, 0.35, 0.98).toFixed(2));
                child.tradeDiscipline = Number(clamp((parent.tradeDiscipline ?? 0.75) + (rnd() - 0.5) * 0.22, 0.35, 0.98).toFixed(2));
                child.lurkBias = Number(clamp((parent.lurkBias ?? 0.35) + (rnd() - 0.5) * 0.24, 0.10, 0.80).toFixed(2));
                child.note = `Role Support (Util ${child.utilTimingShift}s)`;
            }
        } else if (roleKey === 'ANCHOR') {
            if (tags.includes('ISOLATED_DEATH') || tags.includes('PREDICTABILITY_READ')) {
                child.suppressVsKite = Number(clamp((parent.suppressVsKite ?? 0.55) - 0.15, 0.15, 0.90).toFixed(2));
                child.stallBias = Number(clamp((parent.stallBias ?? 0.70) + 0.10, 0.25, 0.95).toFixed(2));
                child.note = `Role Anchor: Smarter Fallback Kite`;
            } else {
                child.stallBias = Number(clamp((parent.stallBias ?? 0.70) + (rnd() - 0.5) * 0.24, 0.25, 0.95).toFixed(2));
                child.repositionDelta = Number(clamp((parent.repositionDelta ?? 0) + (rnd() - 0.5) * 2.0, -2.5, 3.0).toFixed(1));
                child.suppressVsKite = Number(clamp((parent.suppressVsKite ?? 0.55) + (rnd() - 0.5) * 0.26, 0.15, 0.90).toFixed(2));
                child.commitBias = Number(clamp((parent.commitBias ?? 0.35) + (rnd() - 0.5) * 0.18, 0.15, 0.65).toFixed(2));
                child.note = `Role Anchor (Stall ${Math.round(child.stallBias * 100)}%)`;
            }
        } else {
            if (tags.includes('AWP_CAUGHT_SCOPED_CLOSE')) {
                child.unscopeCloseDist = Math.round(clamp((parent.unscopeCloseDist ?? 240) + 28, 175, 315));
                child.pistolSwitchDist = Math.round(clamp((parent.pistolSwitchDist ?? 135) + 35, 0, 225));
                child.cornerHoldSec = Number(clamp((parent.cornerHoldSec ?? 1.15) - 0.22, 0.55, 1.85).toFixed(2));
                child.scopeZoomPref = 1;
                child.note = `Role AWPer: Faster Unscope (${child.unscopeCloseDist}px)`;
            } else if (tags.includes('AWP_REPEEKED_SAME_ANGLE')) {
                child.postKillShiftBias = Number(clamp((parent.postKillShiftBias ?? 0.60) + 0.18, 0.20, 0.95).toFixed(2));
                child.holdPatience = Number(clamp((parent.holdPatience ?? 0.65) - 0.15, 0.25, 0.95).toFixed(2));
                child.cornerHoldSec = Number(clamp((parent.cornerHoldSec ?? 1.15) - 0.18, 0.55, 1.85).toFixed(2));
                child.note = `Role AWPer: Post-Shot Reposition (${Math.round(child.postKillShiftBias * 100)}%)`;
            } else if (tags.includes('AWP_CAUGHT_UNSCOPED_LONG')) {
                child.preScopeRange = Math.round(clamp((parent.preScopeRange ?? 140) - 18, 115, 240));
                child.holdPatience = Number(clamp((parent.holdPatience ?? 0.65) + 0.14, 0.25, 0.95).toFixed(2));
                child.scopeZoomPref = rnd() < 0.65 ? 2 : 1;
                child.note = `Role AWPer: Earlier Pre-Scope (Z${child.scopeZoomPref})`;
            } else {
                child.holdPatience = Number(clamp((parent.holdPatience ?? 0.65) + (rnd() - 0.5) * 0.24, 0.25, 0.95).toFixed(2));
                child.postKillShiftBias = Number(clamp((parent.postKillShiftBias ?? 0.60) + (rnd() - 0.5) * 0.26, 0.20, 0.95).toFixed(2));
                child.standoffAggro = Number(clamp((parent.standoffAggro ?? 0.55) + (rnd() - 0.5) * 0.24, 0.20, 0.90).toFixed(2));
                child.unscopeCloseDist = Math.round(clamp((parent.unscopeCloseDist ?? 240) + (rnd() - 0.5) * 50, 175, 315));
                child.pistolSwitchDist = rnd() < 0.25
                    ? 0
                    : Math.round(clamp((parent.pistolSwitchDist ?? 135) + (rnd() - 0.5) * 65, 0, 225));
                child.preScopeRange = Math.round(clamp((parent.preScopeRange ?? 140) + (rnd() - 0.5) * 40, 115, 240));
                child.scopeZoomPref = rnd() < 0.40 ? (parent.scopeZoomPref === 2 ? 1 : 2) : (parent.scopeZoomPref || 1);
                child.cornerHoldSec = Number(clamp((parent.cornerHoldSec ?? 1.15) + (rnd() - 0.5) * 0.45, 0.55, 1.85).toFixed(2));
                child.note = `Role AWPer (Unscope ${child.unscopeCloseDist}px / Z${child.scopeZoomPref})`;
            }
        }

        // Evolve per-purpose utility preference (BLOCK_VISION: SMOKE vs FLASH | ZONE_OUT: MOLOTOV vs HE)
        if (roleKey !== 'AWPER') {
            const curVis = parent.blockVisionPref === 'FLASH' ? 'FLASH' : 'SMOKE';
            const curZone = parent.zoneOutPref === 'HEGRENADE' ? 'HEGRENADE' : 'MOLOTOV';
            if (tags.includes('VISION_BLOCK_FAILED') || tags.includes('TEAM_FLASHED')) {
                child.blockVisionPref = curVis === 'SMOKE' ? 'FLASH' : 'SMOKE';
            } else {
                child.blockVisionPref = rnd() < 0.38 ? (curVis === 'SMOKE' ? 'FLASH' : 'SMOKE') : curVis;
            }
            if (tags.includes('ZONE_OUT_FAILED') || tags.includes('WASTED_UTILITY')) {
                child.zoneOutPref = curZone === 'MOLOTOV' ? 'HEGRENADE' : 'MOLOTOV';
            } else {
                child.zoneOutPref = rnd() < 0.38 ? (curZone === 'MOLOTOV' ? 'HEGRENADE' : 'MOLOTOV') : curZone;
            }
            if (tags.includes('VISION_BLOCK_FAILED') || tags.includes('ZONE_OUT_FAILED')) {
                child.note = `Role ${roleKey}: Vis=${child.blockVisionPref} / Zone=${child.zoneOutPref}`;
            }
        }
        return child;
    };
}
function mutateSituational(phaseKey) {
    return (parent, tags, nextId) => {
        const child = { ...parent, id: `${phaseKey.slice(0, 2)}_${nextId}`, trials: 0, fitness: 0.50, lastUsedRound: -99, parentId: parent.id };
        if (phaseKey === 'SMOKE_SURVIVAL') {
            child.smokeWaitPatience = parent.smokeWaitPatience ?? 0.45;
            child.minClockToWait = parent.minClockToWait ?? 26;
            child.tSmokeBreakStyle = T_SMOKE_BREAK_STYLES.includes(parent.tSmokeBreakStyle) ? parent.tSmokeBreakStyle : 'FLASH_POP_SPLIT';
            child.smokeDangerTolerance = parent.smokeDangerTolerance ?? 0.45;

            if (tags.includes('PUSHED_SMOKE_DIED')) {
                child.smokeWaitPatience = Number(clamp(child.smokeWaitPatience + 0.10, 0.15, 0.55).toFixed(2));
                child.smokeDangerTolerance = Number(clamp(child.smokeDangerTolerance - 0.10, 0.24, 0.72).toFixed(2));
                child.tSmokeBreakStyle = rnd() < 0.65 ? 'INSTANT_PIVOT' : 'FLASH_POP_SPLIT';
                child.note = `T Smoke: ${child.tSmokeBreakStyle} (Tol ${Math.round(child.smokeDangerTolerance * 100)}%)`;
            } else if (tags.includes('SMOKE_TIMED_OUT')) {
                child.smokeWaitPatience = Number(clamp(child.smokeWaitPatience - 0.14, 0.15, 0.55).toFixed(2));
                child.minClockToWait = Math.round(clamp(child.minClockToWait + 3, 24, 36));
                child.smokeDangerTolerance = Number(clamp(child.smokeDangerTolerance + 0.12, 0.24, 0.72).toFixed(2));
                child.tSmokeBreakStyle = rnd() < 0.55 ? 'FAST_SWARM_BREAK' : 'FLASH_POP_SPLIT';
                child.note = `T Smoke: ${child.tSmokeBreakStyle} (Faster Break)`;
            } else if (tags.includes('TAGGED_THEN_SPRAYED')) {
                child.evacOnBlindTag = true;
                child.smokeDangerTolerance = Number(clamp(child.smokeDangerTolerance - 0.06, 0.24, 0.72).toFixed(2));
                child.note = `Smoke Adapt: Evac On Tag`;
            } else if (tags.includes('ELIMINATION_READ')) {
                child.evacOnEliminationRead = true;
                child.note = `Smoke Adapt: Evac Elim Read`;
            } else {
                child.evacOnBlindTag = rnd() < 0.7 ? true : !parent.evacOnBlindTag;
                child.evacOnEliminationRead = rnd() < 0.7 ? true : !parent.evacOnEliminationRead;
                child.smokeWaitPatience = Number(clamp(child.smokeWaitPatience + (rnd() - 0.5) * 0.18, 0.15, 0.55).toFixed(2));
                child.minClockToWait = Math.round(clamp(child.minClockToWait + (rnd() - 0.5) * 5, 24, 36));
                if (rnd() < 0.50) child.tSmokeBreakStyle = pick(T_SMOKE_BREAK_STYLES);
                child.smokeDangerTolerance = Number(clamp(child.smokeDangerTolerance + (rnd() - 0.5) * 0.16, 0.24, 0.72).toFixed(2));
                child.note = `T Smoke: ${child.tSmokeBreakStyle} (Tol ${Math.round(child.smokeDangerTolerance * 100)}%)`;
            }
        } else if (phaseKey === 'POST_PLANT_T') {
            child.smokeBaitMode = tags.includes('ELIMINATION_READ') ? 'EVAC_ON_ALLY_DEATH' : pick(SMOKE_BAIT_MODES);
            child.repositionSec = Number(clamp((parent.repositionSec || 7.5) + (rnd() - 0.5) * 3.0, 5.0, 12.0).toFixed(1));
            child.note = `Post-Plant (${child.smokeBaitMode})`;
        } else {
            const existingRetakes = brain.situational?.RETAKE_CT || [];
            const allCombos = [];
            for (const cap of [0, 1, 2]) {
                for (const smoke of [true, false]) {
                    if (!existingRetakes.some(r => r.fakeDefuseCap === cap && Boolean(r.smokeBeforeDefuse) === smoke)) {
                        allCombos.push({ cap, smoke });
                    }
                }
            }
            if (allCombos.length > 0) {
                const picked = pick(allCombos);
                child.fakeDefuseCap = picked.cap;
                child.smokeBeforeDefuse = picked.smoke;
            } else {
                child.fakeDefuseCap = pick([0, 1, 2]);
                child.smokeBeforeDefuse = rnd() < 0.5;
            }
            child.note = `Retake (${child.fakeDefuseCap} Fakes${child.smokeBeforeDefuse ? ' + Smoke' : ''})`;
        }
        return child;
    };
}

function mutateMicro(bucket) {
    return (parent, tags, nextId) => {
        const child = { ...parent, id: `M${bucket[0]}_${nextId}`, trials: 0, fitness: 0.50, parentId: parent.id };
        const pStyle = brain.playerMicroStyle?.[bucket];
        // When the player has proven winning duels at this range, test adopting their strafe/stop/kite/peek cadence
        if (pStyle && (pStyle.samples || 0) >= 2 && rnd() < 0.42) {
            child.burstCap = clamp(Math.round(pStyle.burstCap + (rnd() < 0.35 ? (rnd() < 0.5 ? 1 : -1) : 0)), 2, 8);
            child.strafeWindow = Number(clamp(pStyle.strafeWindow + (rnd() - 0.5) * 0.04, 0.16, 0.42).toFixed(2));
            child.stopWindow = Number(clamp(pStyle.stopWindow + (rnd() - 0.5) * 0.04, 0.14, 0.34).toFixed(2));
            child.crouchTapChance = Number(clamp(pStyle.crouchTapChance + (rnd() - 0.5) * 0.06, 0.0, 0.45).toFixed(2));
            child.coverKiteBias = Number(clamp(pStyle.coverKiteBias + (rnd() - 0.5) * 0.08, 0.15, 0.95).toFixed(2));
            child.peekStyle = pStyle.peekStyle || parent.peekStyle;
            child.peekStepDist = pStyle.peekStepDist || parent.peekStepDist;
            child.note = `Learned Player ${bucket} (${child.peekStyle})`;
            return child;
        }
        if (tags.includes('PREDICTABILITY_READ')) {
            child.peekStyle = rnd() < 0.6 ? 'WIDE_SWING' : 'SHOULDER_BAIT';
            child.peekStepDist = child.peekStyle === 'WIDE_SWING' ? clamp(parent.peekStepDist + 10, 44, 66) : 22;
            child.note = `Anti-PreAim (${child.peekStyle})`;
        } else if (tags.includes('TRACER_OR_UTIL_LEAK')) {
            child.burstCap = clamp((parent.burstCap || 5) - 1, 2, 8);
            child.coverKiteBias = Number(clamp((parent.coverKiteBias || 0.6) + 0.15, 0.15, 0.95).toFixed(2));
            child.note = 'Short Burst + Reposition';
        } else {
            child.burstCap = clamp(Math.round((parent.burstCap || 5) + (rnd() < 0.5 ? 1 : -1)), 2, 8);
            child.strafeWindow = Number(clamp((parent.strafeWindow || 0.24) + (rnd() - 0.5) * 0.08, 0.16, 0.42).toFixed(2));
            child.stopWindow = Number(clamp((parent.stopWindow || 0.20) + (rnd() - 0.5) * 0.06, 0.14, 0.34).toFixed(2));
            child.crouchTapChance = Number(clamp((parent.crouchTapChance || 0.22) + (rnd() - 0.5) * 0.14, 0.0, 0.45).toFixed(2));
            child.coverKiteBias = Number(clamp((parent.coverKiteBias || 0.65) + (rnd() - 0.5) * 0.20, 0.15, 0.95).toFixed(2));
            if (rnd() < 0.35) child.peekStyle = pick(PEEK_STYLES);
            child.note = `Micro Trial #${nextId}`;
        }
        // Keep Super-Range (>580px) disciplined at 1-3 round taps instead of full-auto sprays
        if (bucket === 'SUPER') {
            child.burstCap = clamp(child.burstCap ?? 2, 1, 3);
        }
        return child;
    };
}

function mutateCTDefuse(parent, tags, nextId) {
    const child = {
        ...parent,
        id: `CTD_${nextId}`,
        trials: 0,
        fitness: 0.50,
        lastUsedRound: -99,
        parentId: parent.id
    };

    if (tags.includes('MISJUDGED_FAR_STICK')) {
        child.farEnemyMarginSec = Number(clamp((parent.farEnemyMarginSec ?? 0.5) + 0.35, -0.2, 1.6).toFixed(2));
        child.fakeCountCap = clamp((parent.fakeCountCap ?? 1) + (rnd() < 0.6 ? 1 : 0), 0, 2);
        child.note = 'CT Defuse: Safer Far-Stick Margin';
    } else if (tags.includes('COVER_FAILED_STICK')) {
        child.coveredStickEnemyDist = Math.round(clamp((parent.coveredStickEnemyDist ?? 175) + 35, 115, 260));
        child.minCoverAllies = rnd() < 0.65 ? 2 : 1;
        child.stickMinHp = Math.round(clamp((parent.stickMinHp ?? 55) + 10, 35, 80));
        child.note = 'CT Defuse: Stricter Cover Trust';
    } else if (tags.includes('UNCOVERED_STICK_DEATH')) {
        child.fakeCountCap = clamp((parent.fakeCountCap ?? 1) + 1, 1, 2);
        child.fakeBaitRange = Math.round(clamp((parent.fakeBaitRange ?? 340) + 45, 220, 480));
        child.stickProgressThreshold = Number(clamp((parent.stickProgressThreshold ?? 0.65) + 0.08, 0.45, 0.85).toFixed(2));
        child.note = 'CT Defuse: Fake-Bait Nearby Enemy';
    } else if (tags.includes('OVERFAKED_TIMEOUT')) {
        child.fakeCountCap = clamp((parent.fakeCountCap ?? 1) - 1, 0, 2);
        child.farEnemyMarginSec = Number(clamp((parent.farEnemyMarginSec ?? 0.5) - 0.30, -0.2, 1.6).toFixed(2));
        child.coveredStickEnemyDist = Math.round(clamp((parent.coveredStickEnemyDist ?? 175) - 25, 115, 260));
        child.note = 'CT Defuse: Commit Faster (Less Fake)';
    } else {
        child.farEnemyMarginSec = Number(clamp((parent.farEnemyMarginSec ?? 0.5) + (rnd() - 0.5) * 0.5, -0.2, 1.6).toFixed(2));
        child.minCoverAllies = rnd() < 0.35 ? (parent.minCoverAllies === 1 ? 2 : 1) : (parent.minCoverAllies || 1);
        child.coveredStickEnemyDist = Math.round(clamp((parent.coveredStickEnemyDist ?? 175) + (rnd() - 0.5) * 50, 115, 260));
        child.fakeBaitRange = Math.round(clamp((parent.fakeBaitRange ?? 340) + (rnd() - 0.5) * 80, 220, 480));
        child.fakeCountCap = clamp((parent.fakeCountCap ?? 1) + (rnd() < 0.4 ? (rnd() < 0.5 ? 1 : -1) : 0), 0, 2);
        child.stickProgressThreshold = Number(clamp((parent.stickProgressThreshold ?? 0.65) + (rnd() - 0.5) * 0.14, 0.45, 0.85).toFixed(2));
        child.stickMinHp = Math.round(clamp((parent.stickMinHp ?? 55) + (rnd() - 0.5) * 18, 35, 80));
        child.note = `CT Defuse Trial #${nextId}`;
    }
    return child;
}

function mutateTPlant(parent, tags, nextId) {
    const child = {
        ...parent,
        id: `TPL_${nextId}`,
        minCoverAllies: 1,
        trials: 0,
        fitness: 0.50,
        lastUsedRound: -99,
        parentId: parent.id
    };

    if (tags.includes('CAUGHT_PLANTING')) {
        child.safeEnemyDist = Math.round(clamp((parent.safeEnemyDist ?? 215) + 20, 165, 240));
        child.fakePlantChance = Number(clamp((parent.fakePlantChance ?? 0.15) + 0.08, 0.0, 0.25).toFixed(2));
        child.smokeBeforePlantBias = Number(clamp((parent.smokeBeforePlantBias ?? 0.45) + 0.10, 0.15, 0.60).toFixed(2));
        child.note = 'T Plant: Bait Before Sticking';
    } else if (tags.includes('COVER_FAILED_PLANT')) {
        child.safeEnemyDist = Math.round(clamp((parent.safeEnemyDist ?? 215) + 18, 165, 240));
        child.fakePlantChance = Number(clamp((parent.fakePlantChance ?? 0.15) + 0.06, 0.0, 0.25).toFixed(2));
        child.note = 'T Plant: Safer Plant Spacing';
    } else if (tags.includes('OVERBAITED_NO_PLANT')) {
        child.fakePlantChance = Number(clamp((parent.fakePlantChance ?? 0.15) - 0.10, 0.0, 0.25).toFixed(2));
        child.fakeBaitHoldSec = Number(clamp((parent.fakeBaitHoldSec ?? 1.15) - 0.20, 0.85, 1.40).toFixed(2));
        child.safeEnemyDist = Math.round(clamp((parent.safeEnemyDist ?? 215) - 20, 165, 240));
        child.note = 'T Plant: Commit Plant Earlier';
    } else {
        child.safeEnemyDist = Math.round(clamp((parent.safeEnemyDist ?? 215) + (rnd() - 0.5) * 40, 165, 240));
        child.smokeBeforePlantBias = Number(clamp((parent.smokeBeforePlantBias ?? 0.45) + (rnd() - 0.5) * 0.20, 0.15, 0.60).toFixed(2));
        child.fakePlantChance = Number(clamp((parent.fakePlantChance ?? 0.15) + (rnd() - 0.5) * 0.14, 0.0, 0.25).toFixed(2));
        child.fakeBaitHoldSec = Number(clamp((parent.fakeBaitHoldSec ?? 1.15) + (rnd() - 0.5) * 0.30, 0.85, 1.40).toFixed(2));
        child.fakeTriggerRange = Math.round(clamp((parent.fakeTriggerRange ?? 460) + (rnd() - 0.5) * 100, 300, 560));
        child.note = `T Plant Trial #${nextId}`;
    }
    return child;
}

function mutateTAntiDefuse(parent, tags, nextId) {
    const child = {
        ...parent,
        id: `TAD_${nextId}`,
        trials: 0,
        fitness: 0.50,
        lastUsedRound: -99,
        parentId: parent.id
    };

    if (tags.includes('BAITED_BY_FAKE_DEFUSE')) {
        child.peekDelaySec = Number(clamp((parent.peekDelaySec ?? 0.5) + 0.45, 0.05, 2.1).toFixed(2));
        child.scarePeekChance = Number(clamp((parent.scarePeekChance ?? 0.45) + 0.20, 0.0, 0.92).toFixed(2));
        child.scareHoldSec = Number(clamp((parent.scareHoldSec ?? 0.34) - 0.05, 0.20, 0.58).toFixed(2));
        child.note = 'T Anti-Defuse: Anti-Fake Delay & Scare';
    } else if (tags.includes('DEFUSED_UNDISTURBED')) {
        child.peekDelaySec = Number(clamp((parent.peekDelaySec ?? 0.5) - 0.45, 0.05, 2.1).toFixed(2));
        child.scarePeekChance = Number(clamp((parent.scarePeekChance ?? 0.45) - 0.22, 0.0, 0.92).toFixed(2));
        child.note = 'T Anti-Defuse: Faster Commit Contest';
    } else if (tags.includes('SMOKE_SPRAY_MISSED')) {
        child.smokeSweepRadius = Math.round(clamp((parent.smokeSweepRadius ?? 42) + 14, 22, 74));
        child.smokeEdgeBias = Number(clamp((parent.smokeEdgeBias ?? 0.45) + (rnd() < 0.7 ? 0.22 : -0.22), 0.0, 0.92).toFixed(2));
        child.smokeBurstShots = clamp((parent.smokeBurstShots ?? 5) + 1, 3, 8);
        child.smokePauseSec = Number(clamp((parent.smokePauseSec ?? 0.65) - 0.12, 0.35, 1.05).toFixed(2));
        child.note = 'T Anti-Defuse: Wider Off-Center Smoke Sweep';
    } else if (tags.includes('LOST_DEFUSE_DUEL')) {
        child.scarePeekChance = Number(clamp((parent.scarePeekChance ?? 0.45) + 0.16, 0.0, 0.92).toFixed(2));
        child.peekDelaySec = Number(clamp((parent.peekDelaySec ?? 0.5) + 0.25, 0.05, 2.1).toFixed(2));
        child.note = 'T Anti-Defuse: Safer Scare-Jiggle';
    } else {
        child.peekDelaySec = Number(clamp((parent.peekDelaySec ?? 0.5) + (rnd() - 0.5) * 0.65, 0.05, 2.1).toFixed(2));
        child.scarePeekChance = Number(clamp((parent.scarePeekChance ?? 0.45) + (rnd() - 0.5) * 0.28, 0.0, 0.92).toFixed(2));
        child.scareHoldSec = Number(clamp((parent.scareHoldSec ?? 0.34) + (rnd() - 0.5) * 0.14, 0.20, 0.58).toFixed(2));
        child.smokeSweepRadius = Math.round(clamp((parent.smokeSweepRadius ?? 42) + (rnd() - 0.5) * 20, 22, 74));
        child.smokeEdgeBias = Number(clamp((parent.smokeEdgeBias ?? 0.45) + (rnd() - 0.5) * 0.30, 0.0, 0.92).toFixed(2));
        child.smokeBurstShots = clamp((parent.smokeBurstShots ?? 5) + (rnd() < 0.45 ? (rnd() < 0.5 ? 1 : -1) : 0), 3, 8);
        child.smokePauseSec = Number(clamp((parent.smokePauseSec ?? 0.65) + (rnd() - 0.5) * 0.24, 0.35, 1.05).toFixed(2));
        child.note = `T Anti-Defuse Trial #${nextId}`;
    }
    return child;
}

function mutatePrefireProbe(parent, tags, nextId) {
    const child = {
        ...parent,
        id: `PFP_${nextId}`,
        trials: 0,
        fitness: 0.50,
        lastUsedRound: -99,
        parentId: parent.id
    };

    if (tags.includes('PREFIRE_LEAKED_POS')) {
        child.minHotCount = clamp((parent.minHotCount ?? 2) + (rnd() < 0.6 ? 1 : 0), 1, 3);
        child.prefireChance = Number(clamp((parent.prefireChance ?? 0.50) - 0.16, 0.18, 0.92).toFixed(2));
        child.burstShots = clamp((parent.burstShots ?? 2) - 1, 1, 4);
        child.minClipRatio = Number(clamp((parent.minClipRatio ?? 0.40) + 0.08, 0.28, 0.65).toFixed(2));
        child.probeCooldownSec = Number(clamp((parent.probeCooldownSec ?? 2.0) + 0.40, 1.1, 3.5).toFixed(2));
        child.note = 'Pre-Fire: Stricter Stealth Discipline';
    } else if (tags.includes('PREFIRE_TOO_PASSIVE')) {
        child.minHotCount = clamp((parent.minHotCount ?? 2) - 1, 1, 3);
        child.prefireChance = Number(clamp((parent.prefireChance ?? 0.50) + 0.18, 0.18, 0.92).toFixed(2));
        child.burstShots = clamp((parent.burstShots ?? 2) + 1, 1, 4);
        child.probeRange = Math.round(clamp((parent.probeRange ?? 470) + 75, 340, 920));
        child.soundProbeBias = Number(clamp((parent.soundProbeBias ?? 0.50) + 0.14, 0.18, 0.88).toFixed(2));
        child.note = 'Pre-Fire: Punish Repeated Hot-Angles';
    } else {
        child.minHotCount = rnd() < 0.35 ? clamp((parent.minHotCount ?? 2) + (rnd() < 0.5 ? 1 : -1), 1, 3) : (parent.minHotCount ?? 2);
        child.prefireChance = Number(clamp((parent.prefireChance ?? 0.50) + (rnd() - 0.5) * 0.26, 0.18, 0.92).toFixed(2));
        child.burstShots = clamp((parent.burstShots ?? 2) + (rnd() < 0.45 ? (rnd() < 0.5 ? 1 : -1) : 0), 1, 4);
        child.probeCooldownSec = Number(clamp((parent.probeCooldownSec ?? 2.0) + (rnd() - 0.5) * 0.70, 1.1, 3.5).toFixed(2));
        child.minClipRatio = Number(clamp((parent.minClipRatio ?? 0.40) + (rnd() - 0.5) * 0.14, 0.28, 0.65).toFixed(2));
        child.probeRange = Math.round(clamp((parent.probeRange ?? 470) + (rnd() - 0.5) * 140, 340, 920));
        child.soundProbeBias = Number(clamp((parent.soundProbeBias ?? 0.50) + (rnd() - 0.5) * 0.26, 0.18, 0.88).toFixed(2));
        child.note = `Pre-Fire Probe Trial #${nextId}`;
    }
    return child;
}

function mutateSmokePunish(parent, tags, nextId) {
    const child = {
        ...parent,
        id: `SPU_${nextId}`,
        trials: 0,
        fitness: 0.50,
        lastUsedRound: -99,
        parentId: parent.id
    };

    if (tags.includes('SPARK_SPRAY_LEAKED')) {
        child.shootAction = rnd() < 0.55 ? 'HOLD_EDGE_SILENT' : 'UTILITY_THEN_HOLD';
        child.sprayBurstShots = clamp((parent.sprayBurstShots ?? 12) - 2, 8, 18);
        child.spraySpreadRad = Number(clamp((parent.spraySpreadRad ?? 0.11) - 0.02, 0.05, 0.22).toFixed(2));
        child.note = `Smoke Punish: Hold Edge (${child.shootAction})`;
    } else if (tags.includes('SPARK_UTIL_WASTED')) {
        child.minShotsToCommit = clamp((parent.minShotsToCommit ?? 1) + 1, 1, 3);
        child.throwDelaySec = Number(clamp((parent.throwDelaySec ?? 0.25) + 0.15, 0.12, 0.95).toFixed(2));
        child.heOffsetBias = parent.heOffsetBias === 'EXIT_LEAD' ? 'DIRECT' : 'EXIT_LEAD';
        child.mollyRimMode = parent.mollyRimMode === 'CUTOFF_RETREAT' ? 'BLOCK_PUSH' : 'CUTOFF_RETREAT';
        child.note = `Smoke Punish: Anti-Bait (${child.minShotsToCommit}+ shots)`;
    } else if (tags.includes('SPARK_CAUGHT_THROWING')) {
        child.shootAction = 'HOLD_EDGE_SILENT';
        child.throwDelaySec = Number(clamp((parent.throwDelaySec ?? 0.25) + 0.20, 0.12, 0.95).toFixed(2));
        child.note = 'Smoke Punish: Safer Pin Timing';
    } else if (tags.includes('PLAYER_ESCAPED_SMOKE')) {
        child.minShotsToCommit = clamp((parent.minShotsToCommit ?? 2) - 1, 1, 3);
        child.throwDelaySec = Number(clamp((parent.throwDelaySec ?? 0.35) - 0.14, 0.12, 0.95).toFixed(2));
        child.heOffsetBias = 'EXIT_LEAD';
        child.mollyRimMode = parent.mollyRimMode === 'CUTOFF_RETREAT' ? 'BLOCK_PUSH' : 'CUTOFF_RETREAT';
        child.sprayBurstShots = clamp((parent.sprayBurstShots ?? 12) + 2, 8, 18);
        child.note = `Smoke Punish: Faster Seal (${child.mollyRimMode})`;
    } else {
        if (rnd() < 0.40) child.minShotsToCommit = clamp((parent.minShotsToCommit ?? 1) + (rnd() < 0.5 ? 1 : -1), 1, 3);
        child.throwDelaySec = Number(clamp((parent.throwDelaySec ?? 0.25) + (rnd() - 0.5) * 0.30, 0.12, 0.95).toFixed(2));
        if (rnd() < 0.45) child.heOffsetBias = pick(SMOKE_HE_OFFSET_MODES);
        if (rnd() < 0.45) child.mollyRimMode = pick(SMOKE_MOLLY_RIM_MODES);
        if (rnd() < 0.50) child.shootAction = pick(SMOKE_SHOOT_ACTIONS);
        child.sprayBurstShots = clamp((parent.sprayBurstShots ?? 12) + (rnd() < 0.45 ? (rnd() < 0.5 ? 2 : -2) : 0), 8, 18);
        child.spraySpreadRad = Number(clamp((parent.spraySpreadRad ?? 0.11) + (rnd() - 0.5) * 0.06, 0.05, 0.22).toFixed(2));
        child.note = `Smoke Punish (${child.shootAction} / ${child.mollyRimMode})`;
    }
    return child;
}

function mutateSmokeBlindSpray(parent, tags, nextId) {
    const child = {
        ...parent,
        id: `SBS_${nextId}`,
        hitReactionMode: parent.hitReactionMode || 'STRAFE_RETURN_BURST',
        counterMinHp: parent.counterMinHp ?? 55,
        counterMaxDist: parent.counterMaxDist ?? 360,
        hitBurstShots: parent.hitBurstShots ?? 4,
        trials: 0,
        fitness: 0.50,
        lastUsedRound: -99,
        parentId: parent.id
    };

    if (tags.includes('SMOKE_SHOT_PUNISHED') || tags.includes('PUSHED_SMOKE_DIED') || tags.includes('SPARK_SPRAY_LEAKED')) {
        child.hitReactionMode = rnd() < 0.65 ? 'SILENT_EVADE_COVER' : 'LATERAL_REANCHOR';
        child.counterMinHp = Math.round(clamp((parent.counterMinHp ?? 55) + 12, 35, 85));
        child.counterMaxDist = Math.round(clamp((parent.counterMaxDist ?? 360) - 55, 220, 560));
        child.hitBurstShots = child.hitReactionMode === 'SILENT_EVADE_COVER' || child.hitReactionMode === 'LATERAL_REANCHOR'
            ? 0
            : clamp((parent.hitBurstShots ?? 4) - 2, 1, 7);
        child.smokeBlindFanRad = Number(clamp((parent.smokeBlindFanRad ?? 0.26) - 0.05, 0.14, 0.42).toFixed(2));
        child.smokeStepTestCooldown = Number(clamp((parent.smokeStepTestCooldown ?? 0.60) + 0.20, 0.35, 1.20).toFixed(2));
        child.smokeFollowupSec = Number(clamp((parent.smokeFollowupSec ?? 1.10) - 0.20, 0.65, 1.75).toFixed(2));
        child.smokeStepMaxDist = Math.round(clamp((parent.smokeStepMaxDist ?? 290) - 45, 180, 360));
        child.smokeStepWaitSec = Number(clamp((parent.smokeStepWaitSec ?? 0.35) + 0.14, 0.18, 0.75).toFixed(2));
        child.smokeNoShootRiskBias = Number(clamp((parent.smokeNoShootRiskBias ?? 0.40) + 0.16, 0.15, 0.85).toFixed(2));
        child.note = `Smoke React: ${child.hitReactionMode} (HP>=${child.counterMinHp})`;
    } else if (tags.includes('SMOKE_EVADE_FAILED') || tags.includes('TAGGED_THEN_SPRAYED') || tags.includes('ELIMINATION_READ')) {
        child.hitReactionMode = rnd() < 0.55 ? 'STRAFE_RETURN_BURST' : 'COUNTER_PUSH_OUT';
        child.counterMinHp = Math.round(clamp((parent.counterMinHp ?? 55) - 10, 35, 85));
        child.counterMaxDist = Math.round(clamp((parent.counterMaxDist ?? 360) + 55, 220, 560));
        child.hitBurstShots = clamp((parent.hitBurstShots ?? 3) + 2, 2, 7);
        child.smokeBlindFanRad = Number(clamp((parent.smokeBlindFanRad ?? 0.26) + 0.07, 0.14, 0.42).toFixed(2));
        child.smokeBlindLeadBias = Number(clamp((parent.smokeBlindLeadBias ?? 0.12) + (rnd() < 0.5 ? 0.06 : -0.06), -0.22, 0.22).toFixed(2));
        child.smokeFollowupSec = Number(clamp((parent.smokeFollowupSec ?? 1.10) + 0.22, 0.65, 1.75).toFixed(2));
        child.smokeStepMaxDist = Math.round(clamp((parent.smokeStepMaxDist ?? 290) + 25, 180, 360));
        child.smokeStepWaitSec = Number(clamp((parent.smokeStepWaitSec ?? 0.35) - 0.05, 0.18, 0.75).toFixed(2));
        child.smokeNoShootRiskBias = Number(clamp((parent.smokeNoShootRiskBias ?? 0.40) - 0.08, 0.15, 0.85).toFixed(2));
        child.note = `Smoke React: ${child.hitReactionMode} (${child.hitBurstShots}rd / <=${child.counterMaxDist}px)`;
    } else {
        if (rnd() < 0.50) child.hitReactionMode = pick(SMOKE_HIT_REACTION_MODES);
        child.counterMinHp = Math.round(clamp((parent.counterMinHp ?? 55) + (rnd() - 0.5) * 24, 35, 85));
        child.counterMaxDist = Math.round(clamp((parent.counterMaxDist ?? 360) + (rnd() - 0.5) * 110, 220, 560));
        child.hitBurstShots = (child.hitReactionMode === 'SILENT_EVADE_COVER' || child.hitReactionMode === 'LATERAL_REANCHOR')
            ? 0
            : clamp(Math.round((parent.hitBurstShots ?? 4) + (rnd() - 0.5) * 4), 2, 7);
        child.smokeBlindFanRad = Number(clamp((parent.smokeBlindFanRad ?? 0.26) + (rnd() - 0.5) * 0.14, 0.14, 0.42).toFixed(2));
        child.smokeBlindLeadBias = Number(clamp((parent.smokeBlindLeadBias ?? 0.12) + (rnd() - 0.5) * 0.14, -0.22, 0.22).toFixed(2));
        child.smokeStepTestCooldown = Number(clamp((parent.smokeStepTestCooldown ?? 0.60) + (rnd() - 0.5) * 0.35, 0.35, 1.20).toFixed(2));
        child.smokeFollowupSec = Number(clamp((parent.smokeFollowupSec ?? 1.10) + (rnd() - 0.5) * 0.45, 0.65, 1.75).toFixed(2));
        child.smokeStepMaxDist = Math.round(clamp((parent.smokeStepMaxDist ?? 290) + (rnd() - 0.5) * 70, 180, 360));
        child.smokeStepWaitSec = Number(clamp((parent.smokeStepWaitSec ?? 0.35) + (rnd() - 0.5) * 0.22, 0.18, 0.75).toFixed(2));
        child.smokeNoShootRiskBias = Number(clamp((parent.smokeNoShootRiskBias ?? 0.40) + (rnd() - 0.5) * 0.24, 0.15, 0.85).toFixed(2));
        child.note = `Smoke React #${nextId} (${child.hitReactionMode} / HP>=${child.counterMinHp})`;
    }
    return child;
}

function evaluateActiveSmokeSparkPunishes(forceFlush = false) {
    if (!isEvolutionActive() || !Array.isArray(world.bots)) return;
    const now = world.gameTime;
    for (let i = 0; i < world.bots.length; i++) {
        const b = world.bots[i];
        const p = b?._activeSmokeSparkPunish;
        if (!p) continue;
        if (!forceFlush && now < p.expiresAt) continue;

        if (p.shooter && !p.shooter.isDead &&
            !isInsideSmoke(p.shooter.x, p.shooter.y, 14) &&
            Math.hypot(p.shooter.x - p.cloudX, p.shooter.y - p.cloudY) > ((p.cloudRadius || 210) + 45)) {
            roundCtx.smokePunish.attempted = true;
            roundCtx.smokePunish.escapedCount += 1;
            roundCtx.smokePunish.failureTags.push('PLAYER_ESCAPED_SMOKE');
        }
        b._activeSmokeSparkPunish = null;
    }
}

const APOC_ONLY_CONDITIONS = new Set([
    'ALLY_SIXTH_UNSPOTTED', 'ALLY_SIXTH_KNOWN', 'ENEMY_SIXTH_ACTIVE',
    'SELF_ADRENALINE_ACTIVE', 'ENEMY_ADRENALINE_ACTIVE',
    'ALLY_CLONE_ACTIVE', 'ENEMY_CLONE_SUSPECTED',
    'SELF_HUNTER_ACTIVE', 'ENEMY_HUNTER_ACTIVE',
    'ENEMY_PRIME_UTIL_THREAT'
]);
const APOC_ONLY_ACTIONS = new Set([
    'SHIFT_FAST_SWING', 'SNEAKY_AMBUSH', 'PREAIM_CHOKE_FIRE', 'UTILITY_FLUSH_COUNTER',
    'ADRENALINE_FERRARI_SWING', 'ADRENALINE_FLANK_BURST',
    'CLONE_BAIT_TRADE', 'CLONE_TRIGGER_DISCIPLINE',
    'HUNTER_INSTANT_COMMIT', 'HUNTER_BAIT_TUCK',
    'PRIME_WIDE_DISPERSE'
]);

function mutateEmergentRule(parent, tags, nextId) {
    const apocOn = isApocalypseMode();
    const activeCondVocab = apocOn ? CONDITION_VOCAB : CONDITION_VOCAB.filter(c => !APOC_ONLY_CONDITIONS.has(c));
    const activeActionVocab = apocOn ? ACTION_VOCAB : ACTION_VOCAB.filter(a => !APOC_ONLY_ACTIONS.has(a));

    const pickCompatibleConds = (seedList, preferredCount = null) => {
        const chosen = [];
        const usedGroups = new Set();
        const tryAdd = (c) => {
            if (!c || chosen.includes(c)) return false;
            if (!apocOn && APOC_ONLY_CONDITIONS.has(c)) return false;
            const grp = CONDITION_GROUP[c];
            if (grp && usedGroups.has(grp)) return false;
            chosen.push(c);
            if (grp) usedGroups.add(grp);
            return true;
        };

        for (let i = 0; i < seedList.length; i++) tryAdd(seedList[i]);
        const targetCount = preferredCount ?? (rnd() < 0.80 ? 2 : 3);
        let guard = 0;
        while (chosen.length < targetCount && guard++ < 25) {
            tryAdd(pick(activeCondVocab));
        }
        return chosen;
    };

    // Synthesize targeted, high-trigger counter-rules directly from death-forensic tags
    const directedBlueprints = [];
    if (tags.includes('PREDICTABILITY_READ') || tags.includes('PREFIRE_TOO_PASSIVE')) {
        directedBlueprints.push(
            { conds: ['HEARD_CLOSE_SOUND', 'RIFLE'], action: 'PREFIRE_PROBE' },
            { conds: ['HIGH_HP', 'MID_RANGE'], action: 'WIDE_SWING' },
            { conds: ['EARLY_CLOCK', 'RIFLE'], action: 'WIDE_SWING' },
            { conds: ['HEARD_CLOSE_SOUND', 'MID_RANGE'], action: 'JIGGLE_BAIT' }
        );
    }
    if (tags.includes('TAGGED_THEN_SPRAYED') || tags.includes('ELIMINATION_READ') || tags.includes('PUSHED_SMOKE_DIED')) {
        directedBlueprints.push(
            { conds: ['IN_SMOKE', 'LOW_HP'], action: 'PUSH_SMOKE' },
            { conds: ['NEAR_SMOKE', 'HEARD_CLOSE_SOUND'], action: 'PREFIRE_PROBE' },
            { conds: ['NEAR_SMOKE', 'OUTNUMBERED'], action: 'KITE_COVER' }
        );
    }
    if (tags.includes('ISOLATED_DEATH') || tags.includes('BACKSTABBED')) {
        directedBlueprints.push(
            { conds: ['OUTNUMBERED', 'MID_RANGE'], action: 'KITE_COVER' },
            { conds: ['LOW_HP', 'RIFLE'], action: 'KITE_COVER' },
            { conds: ['ALLY_DIED_RECENTLY', 'HEARD_CLOSE_SOUND'], action: 'WIDE_SWING' },
            { conds: ['ALLY_DIED_RECENTLY', 'HIGH_HP'], action: 'FAST_PIVOT' }
        );
    }
    if (tags.includes('TRACER_OR_UTIL_LEAK') || tags.includes('AUDIO_LEAK') || tags.includes('PREFIRE_LEAKED_POS')) {
        directedBlueprints.push(
            { conds: ['MID_RANGE', 'RIFLE'], action: 'SHORT_BURST' },
            { conds: ['LONG_RANGE', 'RIFLE'], action: 'SHORT_BURST' },
            { conds: ['SUPER_RANGE', 'RIFLE'], action: 'SHORT_BURST' },
            { conds: ['SUPER_RANGE', 'LOW_HP'], action: 'KITE_COVER' },
            { conds: ['BOMB_PLANTED', 'OUTNUMBERED'], action: 'SILENT_HOLD' }
        );
    }
    if (isApocalypseMode()) {
        if (tags.includes('SIXTH_SENSE_PREAIM_KILL') || tags.includes('SIXTH_SENSE_SMOKE_KILL')) {
            directedBlueprints.push(
                { conds: ['ENEMY_SIXTH_ACTIVE', 'RIFLE'], action: 'PREAIM_CHOKE_FIRE' },
                { conds: ['ENEMY_SIXTH_ACTIVE', 'HIGH_HP'], action: 'UTILITY_FLUSH_COUNTER' },
                { conds: ['ENEMY_SIXTH_ACTIVE', 'LOW_HP'], action: 'KITE_COVER' }
            );
        } else if (rnd() < 0.35) {
            directedBlueprints.push(
                { conds: ['ALLY_SIXTH_UNSPOTTED', 'HIGH_HP'], action: 'SHIFT_FAST_SWING' },
                { conds: ['ALLY_SIXTH_UNSPOTTED', 'MID_RANGE'], action: 'SNEAKY_AMBUSH' },
                { conds: ['SELF_ADRENALINE_ACTIVE', 'HIGH_HP'], action: 'ADRENALINE_FERRARI_SWING' },
                { conds: ['SELF_ADRENALINE_ACTIVE', 'MID_RANGE'], action: 'ADRENALINE_FLANK_BURST' },
                { conds: ['ENEMY_ADRENALINE_ACTIVE', 'MID_RANGE'], action: 'UTILITY_FLUSH_COUNTER' },
                { conds: ['ALLY_CLONE_ACTIVE', 'HIGH_HP'], action: 'CLONE_BAIT_TRADE' },
                { conds: ['ENEMY_CLONE_SUSPECTED', 'RIFLE'], action: 'CLONE_TRIGGER_DISCIPLINE' },
                { conds: ['SELF_HUNTER_ACTIVE', 'RIFLE'], action: 'HUNTER_INSTANT_COMMIT' },
                { conds: ['ENEMY_HUNTER_ACTIVE', 'HIGH_HP'], action: 'HUNTER_BAIT_TUCK' },
                { conds: ['ENEMY_PRIME_UTIL_THREAT', 'HIGH_HP'], action: 'PRIME_WIDE_DISPERSE' }
            );
        }
    }

    let condArr;
    let action;
    if (directedBlueprints.length > 0 && rnd() < 0.78) {
        const bp = pick(directedBlueprints);
        condArr = pickCompatibleConds(bp.conds, bp.conds.length);
        action = bp.action;
    } else {
        const seed = (rnd() < 0.45 || !parent?.conditions?.length)
            ? []
            : parent.conditions.slice(0, Math.max(1, parent.conditions.length - 1));
        condArr = pickCompatibleConds(seed);
        action = (rnd() < 0.65 || !parent?.action || (!apocOn && APOC_ONLY_ACTIONS.has(parent.action)))
            ? pick(activeActionVocab)
            : parent.action;
    }

    const sig = `${condArr.slice().sort().join('+')}=>${action}`;
    const exists = (brain.emergentRules || []).some(r =>
        `${(r.conditions || []).slice().sort().join('+')}=>${r.action}` === sig
    );
    if (exists) return null;

    return {
        id: `ER_${nextId}`,
        conditions: condArr,
        action,
        trials: 0,
        fitness: directedBlueprints.length > 0 ? 0.54 : 0.50,
        note: `IF ${condArr.join('+')} -> ${action}`
    };
}

function promoteReflectedRule(ruleSpec) {
    if (!ruleSpec || !Array.isArray(ruleSpec.conditions) || !ruleSpec.action) return;
    const pool = brain.emergentRules;
    const sig = `${ruleSpec.conditions.slice().sort().join('+')}=>${ruleSpec.action}`;
    const existing = pool.find(r => `${(r.conditions || []).slice().sort().join('+')}=>${r.action}` === sig);
    if (existing) {
        existing.fitness = clamp((existing.fitness || 0.5) + 0.10, 0.1, 0.98);
        return;
    }
    if (isPreAscensionCapLocked(brain)) return;
    if (pool.length >= EMERGENT_RULE_CAP) {
        pool.sort((a, b) => (b.fitness || 0) - (a.fitness || 0));
        pool.pop();
    }
    pool.push({
        id: `ER_${++brain.nextId}`,
        conditions: ruleSpec.conditions.slice(),
        action: ruleSpec.action,
        trials: 1,
        fitness: 0.66,
        createdRound: brain.roundsProcessed,
        note: ruleSpec.note || 'System-2 Promoted Rule'
    });
    brain.totalMutations++;
    triggerTeamMutationPopup('BOTH', 'GEN', 'GENERATED', `GEN_PROM_${brain.nextId}`);
}

function updateEnemyMacroProfileAtRoundEnd() {
    const prof = brain.enemyMacroProfile;
    if (!prof) return;
    const lrT = 0.20;
    const lrCT = 0.20;

    const tObs = roundCtx.enemyObs.T;
    const tSiteTotal = tObs.siteAContacts + tObs.siteBContacts;
    const plantedSite = c4State.plantSite;
    if (tSiteTotal > 0 || plantedSite) {
        const hitA = plantedSite === 'A' ? 1 : (plantedSite === 'B' ? 0 : (tObs.siteAContacts / Math.max(1, tSiteTotal)));
        const hitB = 1 - hitA;
        prof.T.siteABias = Number((prof.T.siteABias * (1 - lrT) + hitA * lrT).toFixed(3));
        prof.T.siteBBias = Number((prof.T.siteBBias * (1 - lrT) + hitB * lrT).toFixed(3));
        const wasRush = tObs.firstContactSec !== null && tObs.firstContactSec <= 13.0 ? 1 : 0;
        prof.T.rushRate = Number((prof.T.rushRate * (1 - lrT) + wasRush * lrT).toFixed(3));
        prof.T.splitRate = Number((prof.T.splitRate * (1 - lrT) + (tObs.sawSplit ? 1 : 0) * lrT).toFixed(3));
        prof.T.fakeRate = Number((prof.T.fakeRate * (1 - lrT) + (tObs.sawFake ? 1 : 0) * lrT).toFixed(3));
        prof.T.samples = (prof.T.samples || 0) + 1;
    }

    const ctObs = roundCtx.enemyObs.CT;
    const ctTotal = ctObs.siteAContacts + ctObs.siteBContacts;
    if (ctTotal > 0 || ctObs.fastRotates > 0 || ctObs.earlyInfoPush) {
        if (ctTotal > 0) {
            const ctA = ctObs.siteAContacts / ctTotal;
            const ctB = ctObs.siteBContacts / ctTotal;
            prof.CT.siteABias = Number((prof.CT.siteABias * (1 - lrCT) + ctA * lrCT).toFixed(3));
            prof.CT.siteBBias = Number((prof.CT.siteBBias * (1 - lrCT) + ctB * lrCT).toFixed(3));
            const stacked = Math.abs(ctObs.siteAContacts - ctObs.siteBContacts) >= 2 ? 1 : 0;
            prof.CT.stackRate = Number((prof.CT.stackRate * (1 - lrCT) + stacked * lrCT).toFixed(3));
        }
        prof.CT.fastRotateRate = Number((prof.CT.fastRotateRate * (1 - lrCT) + (ctObs.fastRotates > 0 ? 1 : 0) * lrCT).toFixed(3));
        prof.CT.infoPushRate = Number((prof.CT.infoPushRate * (1 - lrCT) + (ctObs.earlyInfoPush ? 1 : 0) * lrCT).toFixed(3));
        prof.CT.samples = (prof.CT.samples || 0) + 1;
    }
}

function scoreAndEvolveRoles(tWon, ctWon, allTags) {
    let newestNote = null;
    const roundElapsed = Math.max(1, 115 - (matchState.roundTimer || 0));

    roundCtx.botStats.forEach(st => {
        if (!st || !st.roleGene) return;
        const won = st.team === 'T' ? tWon : ctWon;
        const survived = !st.died;
        const aliveTime = survived ? roundElapsed : st.deathElapsed;
        const dmgNorm = clamp(st.dmgDealt / 110, 0, 1);
        const killScore = clamp(st.kills / 2, 0, 1);
        let roleFit = 0.5;

        if (st.archetype === 'ENTRY') {
            const tradeScore = survived ? 0.85 : (st.diedWithTradeAlly ? 0.80 : 0.15);
            roleFit = 0.35 * dmgNorm + 0.30 * killScore + 0.20 * tradeScore + 0.15 * (won ? 1 : 0);
        } else if (st.archetype === 'SUPPORT') {
            const utilScore = clamp(((st.utilImpact || 0) + (st.utilUsed || 0) * 0.25) / 2.0, 0, 1);
            const liveScore = survived ? 1.0 : clamp(aliveTime / 35, 0, 0.8);
            roleFit = 0.34 * utilScore + 0.24 * liveScore + 0.22 * dmgNorm + 0.20 * (won ? 1 : 0);
        } else if (st.archetype === 'ANCHOR') {
            const stallScore = survived ? 1.0 : clamp(aliveTime / 42, 0, 1);
            roleFit = 0.40 * stallScore + 0.25 * dmgNorm + 0.15 * killScore + 0.20 * (won ? 1 : 0);
        } else {
            const survScore = survived ? 1.0 : (st.diedIsolated ? 0.10 : 0.45);
            roleFit = 0.35 * killScore + 0.30 * survScore + 0.20 * dmgNorm + 0.15 * (won ? 1 : 0);
        }

        roleFit = clamp(roleFit, 0.05, 0.98);
        const rigorRole = getStageRigor();
        const isBotOnlyTeam = st.team !== world.playerTeam;
        const weight = isBotOnlyTeam ? 1.0 : 0.75;
        const g = st.roleGene;
        g.trials = (g.trials || 0) + weight;
        const baseAlpha = g.trials <= rigorRole.minTrials ? rigorRole.emaEarly : rigorRole.emaMature;
        const alpha = baseAlpha * weight;
        g.fitness = clamp(g.fitness * (1 - alpha) + roleFit * alpha, 0.05, 0.98);
    });

    for (const rk of ROLE_KEYS) {
        const roleScoped = roundCtx.failureTagsByRole?.[rk] || [];
        const rkTags = rk === 'AWPER'
            ? [...(roundCtx.awpFailureTags || []), ...roleScoped]
            : roleScoped;
        const m = evolvePool(brain.roles[rk], ROLE_CAP, mutateRole(rk), rkTags, PROBATION_TRIALS);
        if (m) {
            newestNote = m.note;
            triggerRoleMutationPopup(rk, 'GENERATED', `GEN_${m.id}`);
        }
    }
    return newestNote;
}

/* ==========================================================================
   天啟 (APOCALYPSE) TITLE ABILITY RESOLVER & TRIGGER EVOLUTION
   ========================================================================== */
   export function getBotApocalypseAbilityKey(bot) {
    if (!bot || !bot.isBot) return null;
    if (bot.apocalypseAbility && APOCALYPSE_ABILITIES[bot.apocalypseAbility]) {
        return bot.apocalypseAbility;
    }

    // Explicit title / roleTitle takes priority (AWPER -> SIXTH_SENSE, etc.)
    const rawTitle = String(bot.title || bot.roleTitle || '').toUpperCase();
    if (rawTitle && TITLE_ABILITY_MAP[rawTitle]) {
        bot.apocalypseAbility = TITLE_ABILITY_MAP[rawTitle];
        return bot.apocalypseAbility;
    }

    const arch = String(bot.archetype || '').toUpperCase();
    if (arch === 'AWPER') {
        bot.apocalypseAbility = APOCALYPSE_ABILITIES.SIXTH_SENSE;
        return bot.apocalypseAbility;
    }

    // Ensure a 5-bot team covers HUNTER_INSTINCT if two bots share the same non-AWP archetype
    const teamBots = (world.bots || []).filter(b => b && b.team === bot.team);
    const sameArchPeers = teamBots.filter(b => String(b.archetype || '').toUpperCase() === arch);
    const peerRank = sameArchPeers.indexOf(bot);
    const hunterTaken = teamBots.some(b => b !== bot && b.apocalypseAbility === APOCALYPSE_ABILITIES.HUNTER_INSTINCT);
    if (peerRank >= 1 && !hunterTaken) {
        bot.apocalypseAbility = APOCALYPSE_ABILITIES.HUNTER_INSTINCT;
        return bot.apocalypseAbility;
    }

    bot.apocalypseAbility = TITLE_ABILITY_MAP[arch] || APOCALYPSE_ABILITIES.HUNTER_INSTINCT;
    return bot.apocalypseAbility;
}

function countApocalypseActiveMutations(tb) {
    if (!tb || !tb.stances) return 0;
    let total = 0;
    for (const aKey of APOCALYPSE_ABILITY_KEYS) {
        total += (tb.stances[aKey]?.length || 0);
    }
    return Math.max(0, Math.min(APOC_MAX_ACTIVE_MUTATIONS, total - APOC_SEED_BASELINE));
}

function countApocalypseCounterMutations(tb) {
    if (!tb || !tb.counterResponses) return 0;
    let total = 0;
    for (const aKey of APOCALYPSE_ABILITY_KEYS) {
        total += (tb.counterResponses[aKey]?.length || 0);
    }
    return Math.max(0, Math.min(APOC_MAX_COUNTER_MUTATIONS, total - APOC_COUNTER_SEED_BASELINE));
}

function mutateApocalypseCounterGene(enemyAbility) {
    return (parent, tags, nextId) => {
        const vocab = APOC_COUNTER_VOCAB[enemyAbility] || ['TUCK_HARD_COVER'];
        const child = {
            ...parent,
            id: `APCT_${enemyAbility.slice(0, 2)}_${nextId}`,
            enemyAbility,
            holdSec: parent.holdSec ?? 1.8,
            retreatBias: parent.retreatBias ?? 0.60,
            coverSearchDist: parent.coverSearchDist ?? 130,
            trials: 0,
            fitness: 0.50,
            lastUsedRound: -99,
            parentId: parent.id
        };

        if (enemyAbility === 'SIXTH_SENSE' && tags.includes('SIXTH_SENSE_SMOKE_KILL')) {
            child.tactic = 'EVACUATE_SMOKE_COVER';
            child.retreatBias = Number(clamp(child.retreatBias + 0.18, 0.55, 0.96).toFixed(2));
            child.holdSec = Number(clamp(child.holdSec + 0.40, 1.8, 3.2).toFixed(2));
            child.coverSearchDist = Math.round(clamp(child.coverSearchDist + 30, 140, 240));
        } else if (enemyAbility === 'SIXTH_SENSE' && tags.includes('SIXTH_SENSE_PREAIM_KILL')) {
            child.tactic = rnd() < 0.65 ? 'ANCHOR_THICK_WALL' : 'COUNTER_SWING_PRESSURE';
            if (child.tactic === 'ANCHOR_THICK_WALL') {
                child.retreatBias = Number(clamp(child.retreatBias + 0.14, 0.50, 0.95).toFixed(2));
                child.holdSec = Number(clamp(child.holdSec + 0.35, 1.8, 3.2).toFixed(2));
                child.coverSearchDist = Math.round(clamp(child.coverSearchDist + 20, 120, 220));
            } else {
                child.retreatBias = Number(clamp(child.retreatBias - 0.25, 0.10, 0.35).toFixed(2));
                child.holdSec = Number(clamp(child.holdSec - 0.25, 1.2, 2.4).toFixed(2));
            }
        } else if (tags.includes('SURVIVAL_FAIL')) {
            const altTactics = vocab.filter(t => t !== parent.tactic);
            if (altTactics.length > 0 && rnd() < 0.72) child.tactic = pick(altTactics);
            child.retreatBias = Number(clamp(child.retreatBias + 0.14, 0.10, 0.95).toFixed(2));
            child.holdSec = Number(clamp(child.holdSec + 0.35, 0.9, 3.0).toFixed(2));
            child.coverSearchDist = Math.round(clamp(child.coverSearchDist + 20, 80, 220));
        } else if (tags.includes('HIGH_DAMAGE_TAKEN')) {
            if (rnd() < 0.50) child.tactic = pick(vocab);
            child.retreatBias = Number(clamp(child.retreatBias + (rnd() - 0.35) * 0.24, 0.10, 0.95).toFixed(2));
            child.coverSearchDist = Math.round(clamp(child.coverSearchDist + (rnd() - 0.4) * 35, 80, 200));
        } else {
            if (rnd() < 0.40) child.tactic = pick(vocab);
            child.holdSec = Number(clamp(child.holdSec + (rnd() - 0.5) * 0.5, 0.9, 3.0).toFixed(2));
            child.retreatBias = Number(clamp(child.retreatBias + (rnd() - 0.5) * 0.22, 0.10, 0.95).toFixed(2));
            child.coverSearchDist = Math.round(clamp(child.coverSearchDist + (rnd() - 0.5) * 30, 80, 200));
        }

        // Co-evolve counter-ability policy (HOLD vs COUNTER_CAST vs CRISIS_ONLY) & preferred ability
        child.abilityPolicy = APOC_ABILITY_POLICIES.includes(parent.abilityPolicy) ? parent.abilityPolicy : 'HOLD_ABILITY';
        child.preferredCounterAbility = parent.preferredCounterAbility || 'AUTO';
        if (tags.includes('SURVIVAL_FAIL') || tags.includes('SIXTH_SENSE_PREAIM_KILL')) {
            if (rnd() < 0.50) child.abilityPolicy = pick(APOC_ABILITY_POLICIES);
            if (child.abilityPolicy !== 'HOLD_ABILITY' && rnd() < 0.55) {
                child.preferredCounterAbility = rnd() < 0.45 ? 'AUTO' : pick(APOCALYPSE_ABILITY_KEYS);
            }
        } else if (rnd() < 0.35) {
            child.abilityPolicy = pick(APOC_ABILITY_POLICIES);
            if (rnd() < 0.40) child.preferredCounterAbility = rnd() < 0.50 ? 'AUTO' : pick(APOCALYPSE_ABILITY_KEYS);
        }

        const abName = APOC_ABILITY_LABELS[enemyAbility] || enemyAbility;
        const polTag = child.abilityPolicy === 'HOLD_ABILITY' ? '保技' : `${child.abilityPolicy}:${child.preferredCounterAbility}`;
        child.note = `反制變異 ${abName}: ${child.tactic} (${polTag})`;
        return child;
    };
}

function evolveApocalypseCounterPool(enemyAbility, directedTags = []) {
    const tb = brain?.apocalypseTacticalBrain;
    const pool = tb?.counterResponses?.[enemyAbility];
    if (!Array.isArray(pool) || pool.length === 0) return null;

    const rigor = getStageRigor();
    const effProbation = Math.max(PROBATION_TRIALS, rigor.minTrials);

    pool.sort((a, b) => (b.fitness || 0) - (a.fitness || 0));
    const elites = new Set(pool.filter(s => (s.trials || 0) >= effProbation).slice(0, ELITE_COUNT));
    const activeProb = pool.filter(s => (s.trials || 0) < effProbation && s.parentId).length;
    if (activeProb >= rigor.maxProbation) return null;

    let worstIdx = -1;
    if (pool.length >= APOC_COUNTER_CAP) {
        let worstFit = Infinity;
        for (let i = 0; i < pool.length; i++) {
            const s = pool[i];
            if (elites.has(s) || (s.trials || 0) < effProbation) continue;
            if ((s.fitness ?? 0.5) < worstFit) {
                worstFit = s.fitness ?? 0.5;
                worstIdx = i;
            }
        }
        if (worstIdx === -1) return null;
    }

    const parentPool = pool.slice(0, Math.min(rigor.parentTopK, pool.length));
    const mutateFn = mutateApocalypseCounterGene(enemyAbility);
    const minNovelty = Math.max(0.09, rigor.cloneDist + 0.01);

    for (let attempt = 0; attempt < 5; attempt++) {
        const parent = pick(parentPool);
        const cand = mutateFn(parent, attempt < 3 ? directedTags : [], brain.nextId + 1);
        if (!cand) continue;
        const tooSimilar = pool.some((ex, idx) => idx !== worstIdx && computeGeneSimilarityDistance(ex, cand) < minNovelty);
        if (!tooSimilar) {
            brain.nextId++;
            if (worstIdx !== -1) pool.splice(worstIdx, 1);
            cand.createdRound = brain.roundsProcessed;
            pool.push(cand);
            tb.counterTotalMutations = (tb.counterTotalMutations || 0) + 1;
            return cand;
        }
    }
    return null;
}

function mutateApocalypseStance(abilityKey, playerBlueprint = null) {
    return (parent, tags, nextId) => {
        const vocab = APOC_STANCE_VOCAB[abilityKey] || ['DEFAULT'];
        const child = {
            ...parent,
            id: `APST_${abilityKey.slice(0, 2)}_${nextId}`,
            preferred: Array.isArray(parent.preferred) ? parent.preferred.slice() : ['OPEN_DUEL'],
            preferredTimings: Array.isArray(parent.preferredTimings) ? parent.preferredTimings.slice() : ['ANGLE_AGGRO'],
            castDelaySec: parent.castDelaySec ?? 0.06,
            hpThreshold: parent.hpThreshold ?? 100,
            trials: 0,
            fitness: playerBlueprint ? 0.56 : 0.50,
            lastUsedRound: -99,
            parentId: parent.id
        };

        if (playerBlueprint) {
            if (playerBlueprint.situation && !child.preferred.includes(playerBlueprint.situation)) {
                if (child.preferred.length >= 3) child.preferred.shift();
                child.preferred.push(playerBlueprint.situation);
            }
            if (playerBlueprint.timingCategory && !child.preferredTimings.includes(playerBlueprint.timingCategory)) {
                if (child.preferredTimings.length >= 3) child.preferredTimings.shift();
                child.preferredTimings.push(playerBlueprint.timingCategory);
            }
            if (rnd() < 0.45) child.stance = pick(vocab);
            const abName = APOC_ABILITY_LABELS[abilityKey] || abilityKey;
            const tLbl = APOC_TIMING_LABELS[playerBlueprint.timingCategory] || playerBlueprint.timingCategory;
            child.note = `模仿玩家 ${abName} @ ${tLbl} [${child.stance}]`;
            return child;
        }

        if (tags.includes('WASTED_CAST')) {
            child.castDelaySec = Number(clamp(child.castDelaySec - 0.04, 0.0, 0.45).toFixed(2));
            child.hpThreshold = Math.round(clamp(child.hpThreshold - 10, 55, 100));
            const altStances = vocab.filter(s => s !== parent.stance);
            if (altStances.length > 0 && rnd() < 0.70) child.stance = pick(altStances);
        } else if (tags.includes('LOW_IMPACT_CAST')) {
            if (rnd() < 0.55) child.stance = pick(vocab);
            const swapSit = pick(APOC_SITUATIONS);
            if (!child.preferred.includes(swapSit)) {
                if (child.preferred.length >= 3) child.preferred.shift();
                child.preferred.push(swapSit);
            }
            const swapTim = pick(APOC_TIMING_CATEGORIES);
            if (!child.preferredTimings.includes(swapTim)) {
                if (child.preferredTimings.length >= 3) child.preferredTimings.shift();
                child.preferredTimings.push(swapTim);
            }
            child.castDelaySec = Number(clamp(child.castDelaySec + (rnd() - 0.5) * 0.18, 0.0, 0.45).toFixed(2));
            child.hpThreshold = Math.round(clamp(child.hpThreshold + (rnd() - 0.5) * 24, 55, 100));
        } else {
            if (rnd() < 0.45) child.stance = pick(vocab);
            if (rnd() < 0.50) {
                const candSit = pick(APOC_SITUATIONS);
                if (!child.preferred.includes(candSit)) {
                    if (child.preferred.length >= 3) child.preferred.shift();
                    child.preferred.push(candSit);
                }
            }
            if (rnd() < 0.55) {
                const candTim = pick(APOC_TIMING_CATEGORIES);
                if (!child.preferredTimings.includes(candTim)) {
                    if (child.preferredTimings.length >= 3) child.preferredTimings.shift();
                    child.preferredTimings.push(candTim);
                }
            }
            child.castDelaySec = Number(clamp(child.castDelaySec + (rnd() - 0.5) * 0.14, 0.0, 0.45).toFixed(2));
            child.hpThreshold = Math.round(clamp(child.hpThreshold + (rnd() - 0.5) * 18, 55, 100));
        }

        if (abilityKey === 'SIXTH_SENSE') {
            child.unspottedPlay = APOC_UNSPOTTED_PLAYS.includes(parent.unspottedPlay)
                ? parent.unspottedPlay
                : 'SHIFT_FAST_SWING';
            if (rnd() < 0.55) child.unspottedPlay = pick(APOC_UNSPOTTED_PLAYS);
        }
        const abName = APOC_ABILITY_LABELS[abilityKey] || abilityKey;
        const primaryTim = APOC_TIMING_LABELS[child.preferredTimings[child.preferredTimings.length - 1]] || '戰術';
        const stealthTag = abilityKey === 'SIXTH_SENSE' ? ` [${child.unspottedPlay}]` : '';
        child.note = `天啟變異 ${abName}: ${child.stance}${stealthTag} @ ${primaryTim}`;
        return child;
    };
}

function evolveApocalypseTacticPool(abilityKey, directedTags = [], playerBlueprint = null) {
    const tb = brain?.apocalypseTacticalBrain;
    const pool = tb?.stances?.[abilityKey];
    if (!Array.isArray(pool) || pool.length === 0) return null;

    const rigor = getStageRigor();
    const effProbation = Math.max(PROBATION_TRIALS, rigor.minTrials);

    pool.sort((a, b) => (b.fitness || 0) - (a.fitness || 0));
    const elites = new Set(pool.filter(s => (s.trials || 0) >= effProbation).slice(0, ELITE_COUNT));
    const activeProb = pool.filter(s => (s.trials || 0) < effProbation && s.parentId).length;
    if (activeProb >= rigor.maxProbation) return null;

    let worstIdx = -1;
    if (pool.length >= APOC_STANCE_CAP) {
        let worstFit = Infinity;
        for (let i = 0; i < pool.length; i++) {
            const s = pool[i];
            if (elites.has(s) || (s.trials || 0) < effProbation) continue;
            if ((s.fitness ?? 0.5) < worstFit) {
                worstFit = s.fitness ?? 0.5;
                worstIdx = i;
            }
        }
        if (worstIdx === -1) return null;
    }

    const parentPool = pool.slice(0, Math.min(rigor.parentTopK, pool.length));
    const mutateFn = mutateApocalypseStance(abilityKey, playerBlueprint);
    const minNovelty = Math.max(0.09, rigor.cloneDist + 0.01);

    for (let attempt = 0; attempt < 5; attempt++) {
        const parent = pick(parentPool);
        const cand = mutateFn(parent, attempt < 3 ? directedTags : [], brain.nextId + 1);
        if (!cand) continue;
        const tooSimilar = pool.some((ex, idx) => idx !== worstIdx && computeGeneSimilarityDistance(ex, cand) < minNovelty);
        if (!tooSimilar) {
            brain.nextId++;
            if (worstIdx !== -1) pool.splice(worstIdx, 1);
            cand.createdRound = brain.roundsProcessed;
            pool.push(cand);
            tb.totalMutations = (tb.totalMutations || 0) + 1;
            return cand;
        }
    }
    return null;
}

function cleanApocalypseTacticalBrain(b, isPostAscension = false) {
    const tb = b?.apocalypseTacticalBrain;
    if (!tb || !tb.matrix || !tb.stances) return 0;

    // 1. Gently decay stale (ability, situation), side-specific timing, and Prime Utility weights back toward neutral
    const curRound = b.roundsProcessed || 0;
    for (const aKey of APOCALYPSE_ABILITY_KEYS) {
        const row = tb.matrix[aKey];
        if (!row) continue;
        for (const sit of APOC_SITUATIONS) {
            const cell = row[sit];
            if (!cell || (cell.trials || 0) === 0) continue;
            if ((curRound - (cell.lastRound || 0)) >= 6) {
                cell.weight = Number((0.50 + ((cell.weight ?? 0.50) - 0.50) * 0.90).toFixed(3));
            }
        }
    }
    for (const side of APOC_SIDES) {
        for (const aKey of APOCALYPSE_ABILITY_KEYS) {
            const tRow = tb.timingMatrix?.[side]?.[aKey];
            if (!tRow) continue;
            for (const tCat of APOC_TIMING_CATEGORIES) {
                const cell = tRow[tCat];
                if (cell && (cell.trials || 0) > 0 && (curRound - (cell.lastRound || 0)) >= 6) {
                    cell.weight = Number((0.50 + ((cell.weight ?? 0.50) - 0.50) * 0.90).toFixed(3));
                }
            }
        }
        for (const tCat of APOC_TIMING_CATEGORIES) {
            const uRow = tb.primeUtilMatrix?.[side]?.[tCat];
            if (!uRow) continue;
            for (const uKey of PRIME_UTIL_TYPES) {
                const cell = uRow[uKey];
                if (cell && (cell.trials || 0) > 0 && (curRound - (cell.lastRound || 0)) >= 6) {
                    cell.weight = Number((0.55 + ((cell.weight ?? 0.55) - 0.55) * 0.90).toFixed(3));
                }
            }
        }
    }

    // 2. Purge proven weak / duplicate ability stance mutants using DOOM's own consolidator
    const rigor = getStageRigor();
    const opts = {
        allowBottomCull: isPostAscension,
        cloneDist: rigor.cloneDist,
        floorRatio: rigor.floorRatio,
        trashFitnessCutoff: rigor.trashCutoff,
        decayElites: isPostAscension,
        strictRules: false,
        protectProbation: true,
        protectWinnerFitness: 0.58,
        minTrials: rigor.minTrials
    };

    let removed = 0;
    for (const aKey of APOCALYPSE_ABILITY_KEYS) {
        removed += consolidateSinglePool(tb.stances[aKey], APOC_STANCE_CAP, opts);
        if (tb.counterResponses?.[aKey]) {
            removed += consolidateSinglePool(tb.counterResponses[aKey], APOC_COUNTER_CAP, opts);
        }
    }
    if (removed > 0) {
        tb.lastNote = `異能基因清理: 汰除 ${removed} 個低效/重複異能習慣`;
    }
    return removed;
}

export function getApocalypseBrainUIStatus() {
    const b = loadBrain();
    const tb = b.apocalypseTacticalBrain || makeDefaultApocalypseTacticalBrain();
    let learnedCells = 0;
    for (const aKey of APOCALYPSE_ABILITY_KEYS) {
        for (const sit of APOC_SITUATIONS) {
            if ((tb.matrix?.[aKey]?.[sit]?.trials || 0) >= 2) learnedCells++;
        }
    }
    return {
        totalCasts: tb.totalCasts || 0,
        adaptations: tb.adaptations || 0,
        forcedMovements: tb.forcedMovements || 0,
        playerLearnedCasts: tb.playerLearnedCasts || 0,
        baselineSamples: tb.baselineSamples || 0,
        activeMutations: countApocalypseActiveMutations(tb),
        maxMutations: APOC_MAX_ACTIVE_MUTATIONS,
        totalMutations: tb.totalMutations || 0,
        activeCounterMutations: countApocalypseCounterMutations(tb),
        maxCounterMutations: APOC_MAX_COUNTER_MUTATIONS,
        counterTotalEvents: tb.counterTotalEvents || 0,
        learnedCells,
        maxCells: APOCALYPSE_ABILITY_KEYS.length * APOC_SITUATIONS.length,
        castThreshold: tb.castThreshold ?? 0.50,
        lastNote: tb.lastNote || '觀察天啟戰術與異能反制中...'
    };
}

export function selectBotApocalypseCounterGene(bot, enemyAbility) {
    if (!isApocalypseMode() || !bot || !bot.isBot || !enemyAbility) return null;
    ensureRoundContextStarted();
    loadBrain();
    const pool = brain.apocalypseTacticalBrain?.counterResponses?.[enemyAbility];
    if (!Array.isArray(pool) || pool.length === 0) return null;

    const curRound = matchState.roundNumber || 1;
    if (!bot._apocCounterGenes || bot._apocCounterGenesRound !== curRound) {
        bot._apocCounterGenes = {};
        bot._apocCounterGenesRound = curRound;
    }
    if (!bot._apocCounterGenes[enemyAbility]) {
        const chosen = selectFromPool(pool, null, brain.roundsProcessed, PROBATION_TRIALS);
        bot._apocCounterGenes[enemyAbility] = chosen;
        if (chosen) chosen.lastUsedRound = brain.roundsProcessed;
    }
    return bot._apocCounterGenes[enemyAbility];
}

// Selects whether to counter-cast a ready ability against enemyAbility (or return 'NONE' to save it)
export function selectBotCounterAbilityChoice(bot, enemyAbility, gene, readyAbilities, now = world.gameTime) {
    if (!isApocalypseMode() || !bot || !bot.isBot || !enemyAbility || !Array.isArray(readyAbilities) || readyAbilities.length === 0) {
        return 'NONE';
    }
    loadBrain();
    const side = bot.team === 'CT' ? 'CT' : 'T';
    const row = brain.apocalypseTacticalBrain?.counterAbilityMatrix?.[side]?.[enemyAbility];
    if (!row) return 'NONE';

    const policy = gene?.abilityPolicy || 'HOLD_ABILITY';
    const isCrisis = (bot.health || 100) <= 58 || c4State.isPlanted || Boolean(bot.targetEnemy);
    if (policy === 'HOLD_ABILITY') return 'NONE';
    if (policy === 'CRISIS_ONLY' && !isCrisis) return 'NONE';

    const noneScore = (row.NONE?.weight ?? 0.52) + ((row.NONE?.trials || 0) < 2 ? 0.04 : 0);
    let bestAb = 'NONE';
    let bestScore = noneScore;

    for (let i = 0; i < readyAbilities.length; i++) {
        const ab = readyAbilities[i];
        if (!row[ab]) continue;
        const cell = row[ab];
        const explore = (cell.trials || 0) < 2 ? 0.08 : ((cell.trials || 0) < 4 ? 0.03 : 0);
        const prefBonus = gene?.preferredCounterAbility === ab ? 0.07 : 0;
        const score = (cell.weight ?? 0.50) + explore + prefBonus;
        if (score > bestScore) {
            bestScore = score;
            bestAb = ab;
        }
    }
    return bestAb;
}

// Picks an unspotted ally Sixth Sense exploit (merges emergent action rules, unspottedPlayMatrix & SIXTH_SENSE stance)
export function selectBotUnspottedSixthSensePlay(bot) {
    if (!isApocalypseMode() || !bot || !bot.isBot) return 'SHIFT_FAST_SWING';
    ensureRoundContextStarted();
    loadBrain();

    const emergent = evaluateEmergentAction(bot, 320);
    if (emergent === 'SHIFT_FAST_SWING' || emergent === 'SNEAKY_AMBUSH') {
        return emergent;
    }

    const side = bot.team === 'CT' ? 'CT' : 'T';
    const row = brain.apocalypseTacticalBrain?.unspottedPlayMatrix?.[side];
    const stancePlay = getBotApocalypseStance(bot, 'SIXTH_SENSE')?.unspottedPlay || null;
    if (!row) return stancePlay || 'SHIFT_FAST_SWING';

    let bestPlay = 'SHIFT_FAST_SWING';
    let bestScore = -Infinity;
    for (let i = 0; i < APOC_UNSPOTTED_PLAYS.length; i++) {
        const play = APOC_UNSPOTTED_PLAYS[i];
        const cell = row[play] || { weight: 0.50, trials: 0 };
        const explore = (cell.trials || 0) < 2 ? 0.09 : 0;
        const stanceBonus = stancePlay === play ? 0.06 : 0;
        const score = (cell.weight ?? 0.50) + explore + stanceBonus + (rnd() - 0.5) * 0.06;
        if (score > bestScore) {
            bestScore = score;
            bestPlay = play;
        }
    }
    return bestPlay;
}

export function onEvoUnspottedSixthSensePlayStart(bot, play, targetPos = null) {
    if (!isApocalypseMode() || !bot || !bot.isBot || !APOC_UNSPOTTED_PLAYS.includes(play)) return;
    ensureRoundContextStarted();
    if (!Array.isArray(roundCtx.apocalypseUnspottedPlays)) roundCtx.apocalypseUnspottedPlays = [];
    const now = world.gameTime;
    if (roundCtx.apocalypseUnspottedPlays.some(r => !r.resolved && r.botId === bot.id)) return;

    roundCtx.apocalypseUnspottedPlays.push({
        bot,
        botId: bot.id,
        team: bot.team,
        play,
        startTime: now,
        evalAt: now + APOC_EVAL_WINDOW_SEC,
        castX: bot.x,
        castY: bot.y,
        targetX: targetPos?.x ?? null,
        targetY: targetPos?.y ?? null,
        snapshot: captureTacticalWindowSnapshot(bot),
        holdAliveSec: 0,
        zonedOutEnemies: 0,
        enemyResourceDrain: 0,
        resolved: false
    });
}

export function onEvoApocalypseCounterStart(bot, enemyAbility, gene, threatPos = null, counterAbilityKey = 'NONE') {
    if (!isApocalypseMode() || !bot || !bot.isBot || !gene) return;
    ensureRoundContextStarted();
    loadBrain();
    if (!Array.isArray(roundCtx.apocalypseCounters)) roundCtx.apocalypseCounters = [];

    const now = world.gameTime;
    if ((gene.trials || 0) >= 2 && (gene.fitness ?? 0.5) >= 0.58) {
        triggerBotMutationPopup(bot, bot.team, 'ACTIVATED', `APCT_${enemyAbility}_${gene.tactic}`);
    }

    roundCtx.apocalypseCounters.push({
        bot,
        botId: bot.id,
        team: bot.team,
        enemyAbility,
        counterAbilityKey: APOC_COUNTER_ABILITY_CHOICES.includes(counterAbilityKey) ? counterAbilityKey : 'NONE',
        gene,
        startTime: now,
        evalAt: now + APOC_EVAL_WINDOW_SEC,
        hpAtStart: bot.health || 100,
        startX: bot.x,
        startY: bot.y,
        castX: bot.x,
        castY: bot.y,
        wasInSmoke: isInsideSmoke(bot.x, bot.y, 12),
        hadObjectiveHold: Boolean(bot.isHoldingSiteGuard || bot.isHoldingCrossfire || c4State.isPlanted),
        threatX: threatPos?.x ?? null,
        threatY: threatPos?.y ?? null,
        snapshot: captureTacticalWindowSnapshot(bot),
        holdAliveSec: 0,
        zonedOutEnemies: 0,
        enemyResourceDrain: 0,
        counterDmg: 0,
        counterKills: 0,
        resolved: false
    });
}

function recordEnemySixthSenseDeath(bot, inSmoke, preAimedFast) {
    if (!isApocalypseMode() || !bot || !bot.isBot) return;
    loadBrain();
    const tb = brain.apocalypseTacticalBrain;
    if (!tb || !tb.counterResponses?.SIXTH_SENSE) return;

    const causeTag = inSmoke
        ? 'SIXTH_SENSE_SMOKE_KILL'
        : (preAimedFast ? 'SIXTH_SENSE_PREAIM_KILL' : 'SURVIVAL_FAIL');

    if (inSmoke) tb.sixthSenseSmokeDeaths = (tb.sixthSenseSmokeDeaths || 0) + 1;
    else if (preAimedFast) tb.sixthSensePreAimDeaths = (tb.sixthSensePreAimDeaths || 0) + 1;

    // If this bot already has an active SIXTH_SENSE counter record, attach the exact cause tag so the evaluator uses it (no double-grading)
    const activeRec = Array.isArray(roundCtx.apocalypseCounters)
        ? roundCtx.apocalypseCounters.find(r => r && !r.resolved && r.botId === bot.id && r.enemyAbility === 'SIXTH_SENSE')
        : null;
    if (activeRec) {
        activeRec.deathCauseTag = causeTag;
        return;
    }

    // Un-countered death during enemy Sixth Sense: still penalize the bot's SIXTH_SENSE counter gene and trigger adaptation
    tb.counterTotalEvents = (tb.counterTotalEvents || 0) + 1;
    const gene = selectBotApocalypseCounterGene(bot, 'SIXTH_SENSE');
    if (gene) {
        gene.trials = (gene.trials || 0) + 1;
        const alpha = gene.trials <= 3 ? 0.32 : 0.18;
        gene.fitness = Number(clamp((gene.fitness ?? 0.52) * (1 - alpha) + 0.12 * alpha, 0.10, 0.96).toFixed(3));
    }

    const child = evolveApocalypseCounterPool('SIXTH_SENSE', [causeTag, 'SURVIVAL_FAIL']);
    if (child) {
        tb.lastNote = inSmoke
            ? `反制敵方第六感 (煙霧遭鎖殺): ${child.tactic}`
            : `反制敵方第六感 (轉角遭預瞄): ${child.tactic}`;
        triggerTeamMutationPopup(bot.team, bot.team, 'GENERATED', `GEN_${child.id}`);
    } else if (inSmoke) {
        tb.lastNote = '學習教訓: 敵方第六感期間不可依賴煙霧掩護';
    }
}

// Returns true when enemy Sixth Sense exposes smoke cover and the bot's learned counter brain distrusts smoke
export function shouldBotAvoidSmokeCover(bot) {
    if (!isApocalypseMode() || !bot || !bot.team) return false;
    const enemyTeam = bot.team === 'CT' ? 'T' : 'CT';
    if ((apocalypseState.sixthSenseUntilByTeam?.[enemyTeam] || 0) <= world.gameTime) return false;

    loadBrain();
    const tb = brain.apocalypseTacticalBrain;
    if ((tb?.sixthSenseSmokeDeaths || 0) >= 1) return true;

    const activeTactic = bot._apocCounterState?.enemyAbility === 'SIXTH_SENSE'
        ? bot._apocCounterState.tactic
        : (bot.isBot ? selectBotApocalypseCounterGene(bot, 'SIXTH_SENSE')?.tactic : null);
    return activeTactic === 'EVACUATE_SMOKE_COVER' || activeTactic === 'ANCHOR_THICK_WALL' || activeTactic === 'FALL_BACK_SAFE';
}

export function recordApocalypseCounterCombat(bot, damage = 0, killed = false) {
    if (!isApocalypseMode() || !bot || !Array.isArray(roundCtx.apocalypseCounters)) return;
    for (let i = roundCtx.apocalypseCounters.length - 1; i >= 0; i--) {
        const rec = roundCtx.apocalypseCounters[i];
        if (!rec || rec.resolved || rec.botId !== bot.id) continue;
        rec.counterDmg += damage;
        if (killed) rec.counterKills += 1;
        break;
    }
}

export function getBotApocalypseStance(bot, abilityKey) {
    if (!isApocalypseMode() || !bot || !bot.isBot || !abilityKey) return null;
    ensureRoundContextStarted();
    loadBrain();
    const tb = brain.apocalypseTacticalBrain;
    const pool = tb?.stances?.[abilityKey];
    if (!Array.isArray(pool) || pool.length === 0) return null;

    const curRound = matchState.roundNumber || 1;
    if (!bot._apocStances || bot._apocStancesRound !== curRound) {
        bot._apocStances = {};
        bot._apocStancesRound = curRound;
    }
    if (!bot._apocStances[abilityKey]) {
        const chosen = selectFromPool(pool, null, brain.roundsProcessed, PROBATION_TRIALS);
        bot._apocStances[abilityKey] = chosen;
        if (chosen) chosen.lastUsedRound = brain.roundsProcessed;
    }
    return bot._apocStances[abilityKey];
}

function getApocActorId(ent) {
    if (!ent) return null;
    if (ent === world.player) return 'PLAYER';
    return ent.id ?? null;
}

export function selectBotApocalypseDecision(bot, readyAbilities, ctx) {
    if (!isApocalypseMode() || !bot || !bot.isBot || !Array.isArray(readyAbilities) || readyAbilities.length === 0) {
        return null;
    }
    if (!ctx || !Array.isArray(ctx.activeSituations) || ctx.activeSituations.length === 0) {
        return null;
    }

    ensureRoundContextStarted();
    loadBrain();
    const tb = brain.apocalypseTacticalBrain;
    if (!tb || !tb.matrix) return null;

    const side = bot.team === 'CT' ? 'CT' : 'T';
    const timingCategory = APOC_TIMING_CATEGORIES.includes(ctx.timingCategory) ? ctx.timingCategory : 'ANGLE_AGGRO';
    const baseThreshold = tb.castThreshold ?? 0.50;
    const effectiveThreshold = ctx.isEmergencyContact ? Math.max(0.36, baseThreshold - 0.10) : baseThreshold;

    let bestDecision = null;
    let bestScore = -Infinity;

    for (let i = 0; i < readyAbilities.length; i++) {
        const abilityKey = readyAbilities[i];
        const row = tb.matrix[abilityKey];
        if (!row) continue;

        const stanceObj = getBotApocalypseStance(bot, abilityKey);
        const preferredSits = stanceObj?.preferred || [];
        const preferredTimings = stanceObj?.preferredTimings || [];
        const stanceFit = stanceObj?.fitness ?? 0.52;
        const timingCell = tb.timingMatrix?.[side]?.[abilityKey]?.[timingCategory];
        const timingWeight = timingCell?.weight ?? 0.50;
        const timingExplore = (timingCell?.trials || 0) < 2 ? 0.05 : 0;
        const timingSynergy = preferredTimings.includes(timingCategory) ? 0.05 : 0;

        let bestSitForAbility = null;
        let bestSitScore = -Infinity;

        for (let s = 0; s < ctx.activeSituations.length; s++) {
            const sit = ctx.activeSituations[s];
            const cell = row[sit];
            if (!cell) continue;

            const exploreBoost = (cell.trials || 0) < 2 ? 0.07 : ((cell.trials || 0) < 4 ? 0.03 : 0);
            const synergy = preferredSits.includes(sit) ? 0.05 : 0;
            const stanceBias = (stanceFit - 0.50) * 0.18;
            const blendedBase = (cell.weight ?? 0.50) * 0.55 + timingWeight * 0.45;
            const score = blendedBase + exploreBoost + timingExplore + synergy + timingSynergy + stanceBias;

            if (score > bestSitScore) {
                bestSitScore = score;
                bestSitForAbility = sit;
            }
        }

        if (bestSitForAbility && bestSitScore > bestScore) {
            bestScore = bestSitScore;
            bestDecision = {
                abilityKey,
                situation: bestSitForAbility,
                timingCategory,
                stanceObj,
                stance: stanceObj?.stance || 'DEFAULT',
                score: bestSitScore
            };
        }
    }

    if (!bestDecision || bestDecision.score < effectiveThreshold) {
        return null;
    }
    return bestDecision;
}

// Learns WHICH grenade (HE=KILL, MOLOTOV=CONTROL, SMOKE=VISION_CONTROL, FLASH=ENTRY_BLIND) to empower in each timing/situation
export function selectBotPrimeUtilityDecision(bot, utilKey, ctx) {
    if (!isApocalypseMode() || !bot || !bot.isBot || !PRIME_UTIL_TYPES.includes(utilKey)) return null;
    ensureRoundContextStarted();
    loadBrain();
    const tb = brain.apocalypseTacticalBrain;
    if (!tb || !tb.primeUtilMatrix) return null;

    const side = bot.team === 'CT' ? 'CT' : 'T';
    const timingCategory = APOC_TIMING_CATEGORIES.includes(ctx?.timingCategory) ? ctx.timingCategory : 'PRE_PLANT_EXEC';
    const sit = (ctx?.activeSituations && ctx.activeSituations[0]) || 'SITE_ATTACK';
    const stanceObj = getBotApocalypseStance(bot, 'PRIME_UTILITY');
    const stance = stanceObj?.stance || 'LETHAL_FLUSH';

    const tRow = tb.primeUtilMatrix?.[side]?.[timingCategory] || {};
    const scoreForUtil = (k) => {
        const cell = tRow[k];
        const base = cell?.weight ?? 0.55;
        const exp = (cell?.trials || 0) < 2 ? 0.06 : 0;
        let stanceBonus = 0;
        if (stance === 'LETHAL_FLUSH' && (k === 'HEGRENADE' || k === 'MOLOTOV')) stanceBonus = 0.07;
        else if (stance === 'EXECUTE_DENIAL' && (k === 'SMOKE' || k === 'FLASH' || k === 'MOLOTOV')) stanceBonus = 0.07;
        else if (stance === 'INSTANT_COMBAT' && (k === 'HEGRENADE' || k === 'FLASH')) stanceBonus = 0.07;
        return base + exp + stanceBonus;
    };

    const myUtilScore = scoreForUtil(utilKey);
    const sitWeight = tb.matrix?.PRIME_UTILITY?.[sit]?.weight ?? 0.55;
    const timingWeight = tb.timingMatrix?.[side]?.PRIME_UTILITY?.[timingCategory]?.weight ?? 0.55;
    const combinedScore = myUtilScore * 0.55 + sitWeight * 0.25 + timingWeight * 0.20;

    // Compare against OTHER grenades the bot currently carries so it saves 花樣年華 for its learned best utility in this timing
    const carriedOthers = [];
    if (utilKey !== 'HEGRENADE' && bot.hasHE) carriedOthers.push('HEGRENADE');
    if (utilKey !== 'MOLOTOV' && bot.hasMolotov) carriedOthers.push('MOLOTOV');
    if (utilKey !== 'SMOKE' && bot.hasSmoke) carriedOthers.push('SMOKE');
    if (utilKey !== 'FLASH' && bot.hasFlash) carriedOthers.push('FLASH');

    const bestOtherScore = carriedOthers.length > 0
        ? Math.max(...carriedOthers.map(scoreForUtil))
        : -Infinity;

    // Hold charge for a noticeably better carried grenade unless round/bomb clock is urgent
    const urgentClock = Boolean(ctx?.isEmergencyContact || timingCategory === 'DEFUSE_CONTEST' || timingCategory === 'CLUTCH_CRISIS');
    if (!urgentClock && bestOtherScore > myUtilScore + 0.09) {
        return null;
    }

    const threshold = Math.max(0.42, (tb.castThreshold ?? 0.50) - (urgentClock ? 0.08 : 0.02));
    if (combinedScore < threshold) return null;

    return {
        abilityKey: 'PRIME_UTILITY',
        utilKey,
        intent: PRIME_UTIL_INTENTS[utilKey] || 'CONTROL',
        situation: sit,
        timingCategory,
        stanceObj,
        score: combinedScore
    };
}

export function onEvoApocalypseAbilityCast(caster, abilityKey, situation = 'OPEN_DUEL', stanceObj = null, timingCategory = 'ANGLE_AGGRO', thrownUtilKey = null, counteredEnemyAbility = null) {
    if (!isApocalypseMode() || world.gameMode === 'PRACTICE' || !caster || (!caster.isBot && caster !== world.player) || !abilityKey) return;
    ensureRoundContextStarted();
    loadBrain();

    const now = world.gameTime;
    const isPlayerCast = caster === world.player;

    const stance = !isPlayerCast ? (stanceObj || getBotApocalypseStance(caster, abilityKey)) : null;
    if (stance && (stance.trials || 0) >= 2 && (stance.fitness ?? 0.5) >= 0.58) {
        triggerBotMutationPopup(caster, caster.team, 'ACTIVATED', `APOC_${abilityKey}_${timingCategory}`);
    }

    // Discard any in-flight no-ability control window for this actor so ability casts never contaminate the baseline
    const actorId = getApocActorId(caster);
    if (Array.isArray(roundCtx.apocalypseBaselines) && actorId !== null) {
        for (let i = roundCtx.apocalypseBaselines.length - 1; i >= 0; i--) {
            if (roundCtx.apocalypseBaselines[i]?.botId === actorId) {
                roundCtx.apocalypseBaselines.splice(i, 1);
            }
        }
    }

    const windowSnapshot = captureTacticalWindowSnapshot(caster);

    roundCtx.apocalypseCasts.push({
        bot: caster,
        botId: actorId,
        isPlayerCast,
        team: caster.team,
        abilityKey,
        counteredEnemyAbility: APOCALYPSE_ABILITY_KEYS.includes(counteredEnemyAbility) ? counteredEnemyAbility : null,
        situation: APOC_SITUATIONS.includes(situation) ? situation : 'OPEN_DUEL',
        timingCategory: APOC_TIMING_CATEGORIES.includes(timingCategory) ? timingCategory : 'ANGLE_AGGRO',
        thrownUtilKey: PRIME_UTIL_TYPES.includes(thrownUtilKey) ? thrownUtilKey : null,
        stanceObj: stance,
        castTime: now,
        evalAt: now + APOC_EVAL_WINDOW_SEC,
        hpAtCast: caster.health || 100,
        castX: caster.x,
        castY: caster.y,
        snapshot: windowSnapshot,
        holdAliveSec: 0,
        zonedOutEnemies: 0,
        enemyResourceDrain: 0,
        hunterShots: 0,
        hunterHits: 0,
        hunterKills: 0,
        adrenalineDmg: 0,
        adrenalineKills: 0,
        adrenalineEscaped: false,
        sixthSenseHits: 0,
        sixthSenseHardHits: 0,
        sixthSenseKills: 0,
        cloneDamageAbsorbed: 0,
        cloneHitsBaited: 0,
        cloneSpots: 0,
        primeUtilScore: 0,
        primeUtilAllyBlinded: false,
        primeUtilResolved: false,
        resolved: false
    });
}

export function recordApocalypseAbilityEvent(actorOrTeam, eventType, data = {}) {
    if (!isApocalypseMode() || !roundCtx.apocalypseCasts || roundCtx.apocalypseCasts.length === 0) return;

    const isTeamEvent = typeof actorOrTeam === 'string';
    const actorId = !isTeamEvent ? getApocActorId(actorOrTeam) : null;
    const team = isTeamEvent ? actorOrTeam : actorOrTeam?.team;

    for (let i = roundCtx.apocalypseCasts.length - 1; i >= 0; i--) {
        const c = roundCtx.apocalypseCasts[i];
        if (!c || c.resolved) continue;

        if (eventType === 'SIXTH_SENSE_TEAM_HIT' && c.abilityKey === 'SIXTH_SENSE' && c.team === team) {
            c.sixthSenseHits += 1;
            if (data.inSmoke || data.hardReveal) c.sixthSenseHardHits += 1;
            if (data.killed) c.sixthSenseKills += 1;
            break;
        }

        if (actorId === null || c.botId !== actorId) continue;

        if (c.abilityKey === 'HUNTER_INSTINCT') {
            if (eventType === 'HUNTER_SHOT') c.hunterShots += (data.count || 1);
            else if (eventType === 'HUNTER_HIT') c.hunterHits += 1;
            else if (eventType === 'HUNTER_KILL') {
                c.hunterHits += 1;
                c.hunterKills += 1;
                c.evalAt = Math.min(c.evalAt, world.gameTime + 0.1);
            }
        } else if (c.abilityKey === 'ADRENALINE') {
            if (eventType === 'ADRENALINE_DMG') c.adrenalineDmg += (data.damage || 0);
            else if (eventType === 'ADRENALINE_KILL') {
                c.adrenalineDmg += (data.damage || 0);
                c.adrenalineKills += 1;
            } else if (eventType === 'ADRENALINE_ESCAPED') {
                c.adrenalineEscaped = true;
            }
        } else if (c.abilityKey === 'SHADOW_CLONE') {
            if (eventType === 'CLONE_BAITED_HIT') {
                c.cloneHitsBaited += 1;
                c.cloneDamageAbsorbed += (data.damage || 0);
            } else if (eventType === 'CLONE_SPOTTED_ENEMY') {
                c.cloneSpots += (data.count || 1);
            }
        } else if (c.abilityKey === 'PRIME_UTILITY' && eventType === 'PRIME_UTIL_IMPACT') {
            c.primeUtilScore += (data.score || 0);
            if (data.allyBlinded) c.primeUtilAllyBlinded = true;
            c.primeUtilResolved = true;
        }
    }
}

function resolveActorObjectiveContext(actor) {
    if (c4State.isPlanted) {
        const siteRect = c4State.plantSite === 'B' ? MAP.siteB : MAP.siteA;
        return {
            pos: { x: c4State.plantX, y: c4State.plantY },
            siteRect,
            isOffense: actor.team === 'CT'
        };
    }
    const siteA = MAP.siteA;
    const siteB = MAP.siteB;
    const dA = siteA?.safeSpot ? Math.hypot(siteA.safeSpot.x - actor.x, siteA.safeSpot.y - actor.y) : Infinity;
    const dB = siteB?.safeSpot ? Math.hypot(siteB.safeSpot.x - actor.x, siteB.safeSpot.y - actor.y) : Infinity;
    const targetRect = dB < dA ? siteB : siteA;
    const targetPos = targetRect?.safeSpot || { x: actor.x, y: actor.y };
    return {
        pos: targetPos,
        siteRect: targetRect,
        isOffense: actor.team === 'T'
    };
}

function captureTacticalWindowSnapshot(actor) {
    const team = actor.team;
    const enemyTeam = team === 'CT' ? 'T' : 'CT';
    const allies = team === 'CT' ? (world.livingCT || []) : (world.livingT || []);
    const enemies = team === 'CT' ? (world.livingT || []) : (world.livingCT || []);
    const obj = resolveActorObjectiveContext(actor);
    const botStat = actor.isBot ? getBotStat(actor) : null;

    // Local trade-range allies & enemies (<= 550px) so cross-map kills never distort Win Fight
    const localAllyIds = [];
    const localEnemyInitDist = new Map();
    let alliesInSiteStart = 0;
    let allyObjDistSum = 0;
    let nearbyAllyCount = 0;

    for (let i = 0; i < allies.length; i++) {
        const a = allies[i];
        if (!a || a.isDead) continue;
        if (obj.siteRect && isInsideExpandedSite(a.x, a.y, obj.siteRect)) alliesInSiteStart++;
        const dActor = Math.hypot(a.x - actor.x, a.y - actor.y);
        if (dActor <= 550) localAllyIds.push(a.id ?? (a === world.player ? 'PLAYER' : i));
        if (dActor <= 680) {
            allyObjDistSum += Math.hypot(a.x - obj.pos.x, a.y - obj.pos.y);
            nearbyAllyCount++;
        }
    }

    let closestEnemyToObjStart = Infinity;
    for (let i = 0; i < enemies.length; i++) {
        const e = enemies[i];
        if (!e || e.isDead) continue;
        const dObj = Math.hypot(e.x - obj.pos.x, e.y - obj.pos.y);
        if (dObj < closestEnemyToObjStart) closestEnemyToObjStart = dObj;
        const dActor = Math.hypot(e.x - actor.x, e.y - actor.y);
        if (dActor <= 560) {
            localEnemyInitDist.set(e.id ?? (e === world.player ? 'PLAYER' : i), {
                entity: e,
                initDist: dActor,
                zonedCounted: false,
                stallSec: 0
            });
        }
    }

    const enemyGrenadesStart = (world.grenades || []).filter(g => g && g.owner?.team === enemyTeam).length;

    return {
        actorHp: actor.health || 100,
        actorStartX: actor.x,
        actorStartY: actor.y,
        botDmgDealtStart: botStat?.dmgDealt || 0,
        botDmgTakenStart: botStat?.dmgTaken || 0,
        botKillsStart: botStat?.kills || 0,
        myTeamDmgTakenStart: roundCtx.teamDamageTaken[team] || 0,
        enemyTeamDmgTakenStart: roundCtx.teamDamageTaken[enemyTeam] || 0,
        teamAliveStart: allies.length,
        enemyAliveStart: enemies.length,
        localAllyIds,
        localEnemyInitDist,
        enemyGrenadesStart,
        wasPlanted: Boolean(c4State.isPlanted),
        wasDefusing: Boolean(c4State.isBeingDefused),
        objPos: obj.pos,
        objSiteRect: obj.siteRect,
        isOffense: obj.isOffense,
        alliesInSiteStart,
        teamAvgDistToObjStart: nearbyAllyCount > 0 ? (allyObjDistSum / nearbyAllyCount) : Math.hypot(actor.x - obj.pos.x, actor.y - obj.pos.y),
        closestEnemyToObjStart
    };
}

// Tracks Win-Area metrics (angle-hold duration, enemy zoning/stall, enemy utility drain) during every active 5.0s window
function tickActiveApocalypseWindows(dt) {
    if (!isApocalypseMode() || dt <= 0 || dt > 0.25) return;
    const allLists = [
        roundCtx.apocalypseCasts,
        roundCtx.apocalypseBaselines,
        roundCtx.apocalypseCounters,
        roundCtx.apocalypseUnspottedPlays
    ];
    if (roundCtx.playerSixthSenseObs && !roundCtx.playerSixthSenseObs.resolved) {
        allLists.push([roundCtx.playerSixthSenseObs]);
    }

    for (let lIdx = 0; lIdx < allLists.length; lIdx++) {
        const list = allLists[lIdx];
        if (!Array.isArray(list) || list.length === 0) continue;
        for (let i = 0; i < list.length; i++) {
            const rec = list[i];
            if (!rec || rec.resolved || !rec.snapshot) continue;
            const actor = rec.bot;
            const snap = rec.snapshot;

            // 1. Angle-hold duration: alive & maintaining presence within 280px of initial hold/site area
            if (actor && !actor.isDead && Math.hypot(actor.x - snap.actorStartX, actor.y - snap.actorStartY) <= 280) {
                rec.holdAliveSec = Math.min(APOC_EVAL_WINDOW_SEC, (rec.holdAliveSec || 0) + dt);
            }

            // 2. Enemy zoning / repulsion: tracked nearby enemies backed >= 85px away or stayed stalled >= 2.0s
            if (snap.localEnemyInitDist && snap.localEnemyInitDist.size > 0) {
                snap.localEnemyInitDist.forEach((info) => {
                    if (info.zonedCounted || !info.entity || info.entity.isDead) return;
                    const curD = Math.hypot(info.entity.x - snap.actorStartX, info.entity.y - snap.actorStartY);
                    if ((curD - info.initDist) >= 85) {
                        info.zonedCounted = true;
                        rec.zonedOutEnemies = (rec.zonedOutEnemies || 0) + 1;
                    } else if (curD >= info.initDist - 30) {
                        info.stallSec += dt;
                        if (info.stallSec >= 2.0) {
                            info.zonedCounted = true;
                            rec.zonedOutEnemies = (rec.zonedOutEnemies || 0) + 1;
                        }
                    }
                });
            }

            // 3. Enemy resource drain (enemy threw utility in response)
            const enemyTeam = rec.team === 'CT' ? 'T' : 'CT';
            const curEnemyNades = (world.grenades || []).filter(g => g && g.owner?.team === enemyTeam).length;
            if (curEnemyNades > (snap.enemyGrenadesStart || 0)) {
                rec.enemyResourceDrain = Math.min(2, (rec.enemyResourceDrain || 0) + 1);
                snap.enemyGrenadesStart = curEnemyNades;
            }
        }
    }
}

// Unified 5.0-second 3-Pillar Evaluator: (1) Win Fight, (2) Win Area, (3) Win Game (immediate + retroactive)
function evaluateSharedTacticalOutcome(rec, winningTeam = null) {
    const snap = rec.snapshot;
    if (!snap) return { fit: 0.48, winFight: 0.48, winArea: 0.48, winGame: 0.48, controlWon: false, defuseDenied: false, plantEnabled: false };

    const actor = rec.bot;
    const team = rec.team;
    const enemyTeam = team === 'CT' ? 'T' : 'CT';
    const allies = team === 'CT' ? (world.livingCT || []) : (world.livingT || []);
    const enemies = team === 'CT' ? (world.livingT || []) : (world.livingCT || []);

    const survived = Boolean(actor && !actor.isDead);
    const hpLost = survived ? Math.max(0, snap.actorHp - (actor.health || 0)) : snap.actorHp;
    const botStat = (actor && actor.isBot) ? getBotStat(actor) : null;
    const actorDmgDelta = botStat ? Math.max(0, (botStat.dmgDealt || 0) - snap.botDmgDealtStart) : 0;
    const actorDmgTakenDelta = botStat ? Math.max(hpLost, (botStat.dmgTaken || 0) - snap.botDmgTakenStart) : hpLost;
    const actorKillsDelta = botStat ? Math.max(0, (botStat.kills || 0) - snap.botKillsStart) : 0;

    // Count local enemy deaths (tracked within 560px at cast) & local ally losses
    let localEnemyKills = 0;
    if (snap.localEnemyInitDist) {
        snap.localEnemyInitDist.forEach((info) => {
            if (info.entity && info.entity.isDead) localEnemyKills++;
        });
    }
    const localTradeKill = !survived && localEnemyKills > 0;
    const enemyDmgDelta = Math.max(0, (roundCtx.teamDamageTaken[enemyTeam] || 0) - snap.enemyTeamDmgTakenStart);
    const allyDmgDelta = Math.max(0, (roundCtx.teamDamageTaken[team] || 0) - snap.myTeamDmgTakenStart);

    // PILLAR 1 — WIN FIGHT (0.00 - 1.00): deal more dmg while taking less dmg + clean kills / local trades
    const dmgRatio = (actorDmgDelta + Math.min(80, enemyDmgDelta * 0.35)) / Math.max(25, actorDmgTakenDelta);
    const survPart = survived ? (0.30 + 0.16 * clamp(1 - hpLost / 85, 0, 1)) : (localTradeKill ? 0.18 : 0.0);
    const winFight = clamp(
        survPart +
        0.30 * clamp(dmgRatio / 2.2, 0, 1) +
        Math.min(0.28, (actorKillsDelta * 0.22) + (localEnemyKills * 0.10)),
        0.04, 0.98
    );

    // PILLAR 2 — WIN AREA (0.00 - 1.00): hold angle longer + zone out enemies + space gained / resource drain
    const holdRatio = clamp((rec.holdAliveSec || 0) / APOC_EVAL_WINDOW_SEC, 0, 1);
    const zonedScore = Math.min(0.38, (rec.zonedOutEnemies || 0) * 0.24);
    const drainScore = Math.min(0.14, (rec.enemyResourceDrain || 0) * 0.08);

    let alliesInSiteNow = 0;
    let allyObjDistSum = 0;
    let nearbyAllyCount = 0;
    const refX = (actor && !actor.isDead) ? actor.x : (rec.castX ?? snap.objPos.x);
    const refY = (actor && !actor.isDead) ? actor.y : (rec.castY ?? snap.objPos.y);
    for (let i = 0; i < allies.length; i++) {
        const a = allies[i];
        if (!a || a.isDead) continue;
        if (snap.objSiteRect && isInsideExpandedSite(a.x, a.y, snap.objSiteRect)) alliesInSiteNow++;
        if (Math.hypot(a.x - refX, a.y - refY) <= 720) {
            allyObjDistSum += Math.hypot(a.x - snap.objPos.x, a.y - snap.objPos.y);
            nearbyAllyCount++;
        }
    }
    let closestEnemyToObjNow = Infinity;
    for (let i = 0; i < enemies.length; i++) {
        const e = enemies[i];
        if (!e || e.isDead) continue;
        const d = Math.hypot(e.x - snap.objPos.x, e.y - snap.objPos.y);
        if (d < closestEnemyToObjNow) closestEnemyToObjNow = d;
    }

    let spaceScore = 0;
    if (snap.isOffense) {
        const teamAvgNow = nearbyAllyCount > 0 ? (allyObjDistSum / nearbyAllyCount) : snap.teamAvgDistToObjStart;
        if (alliesInSiteNow > snap.alliesInSiteStart) spaceScore = 0.42;
        else if ((snap.teamAvgDistToObjStart - teamAvgNow) >= 95 && allyDmgDelta < 55) spaceScore = 0.34;
        else spaceScore = holdRatio * 0.22;
    } else {
        const stalledApproach = snap.closestEnemyToObjStart <= 620 && closestEnemyToObjNow >= (snap.closestEnemyToObjStart - 35);
        spaceScore = (holdRatio * 0.36) + (stalledApproach ? 0.24 : 0);
    }
    const winArea = clamp(0.16 + spaceScore + zonedScore + drainScore, 0.05, 0.98);

    // PILLAR 3 — WIN GAME IMMEDIATE (0.00 - 1.00): objective progress + man-advantage flip (retroactive round win added at ROUND_END)
    const plantEnabled = Boolean(team === 'T' && !snap.wasPlanted && c4State.isPlanted);
    const defuseDenied = Boolean(team === 'T' && snap.wasDefusing && !c4State.isBeingDefused && c4State.isPlanted);
    const defuseStarted = Boolean(team === 'CT' && !snap.wasDefusing && c4State.isBeingDefused);
    const enemyDeaths = Math.max(0, snap.enemyAliveStart - enemies.length);
    const allyDeaths = Math.max(0, snap.teamAliveStart - allies.length);
    const netAliveDelta = enemyDeaths - allyDeaths;

    let winGame = 0.46 + clamp(netAliveDelta * 0.18, -0.34, 0.34);
    if (plantEnabled) winGame += 0.24;
    if (defuseDenied) winGame += 0.28;
    if (defuseStarted) winGame += 0.22;
    if (winningTeam) winGame = clamp(winGame * 0.60 + (team === winningTeam ? 0.40 : 0.0), 0.05, 0.98);
    else winGame = clamp(winGame, 0.05, 0.98);

    const fit = clamp(0.44 * winFight + 0.36 * winArea + 0.20 * winGame, 0.05, 0.98);
    return {
        fit,
        winFight,
        winArea,
        winGame,
        controlWon: winArea >= 0.62,
        defuseDenied,
        plantEnabled
    };
}

export function getApocalypseBaselineSamples(situation, timingCategory, team = null) {
    if (!isApocalypseMode()) return 0;
    loadBrain();
    const sit = APOC_SITUATIONS.includes(situation) ? situation : 'OPEN_DUEL';
    const tCat = APOC_TIMING_CATEGORIES.includes(timingCategory) ? timingCategory : 'ANGLE_AGGRO';
    const bm = brain.apocalypseTacticalBrain?.baselineMatrix;
    if (!bm) return 0;
    if (team === 'CT' || team === 'T') {
        return bm[team]?.[sit]?.[tCat]?.samples || 0;
    }
    return (bm.CT?.[sit]?.[tCat]?.samples || 0) + (bm.T?.[sit]?.[tCat]?.samples || 0);
}

export function recordApocalypseBaselineHoldout(bot, situation = 'OPEN_DUEL', timingCategory = 'ANGLE_AGGRO') {
    if (!isApocalypseMode() || world.gameMode === 'PRACTICE' || !bot || !bot.isBot || bot.isDead) return false;
    if (matchState.roundPhase !== 'COMBAT') return false;
    ensureRoundContextStarted();

    const now = world.gameTime;
    if ((bot._apocBaseCooldownUntil || 0) > now) return false;
    if (!Array.isArray(roundCtx.apocalypseBaselines)) roundCtx.apocalypseBaselines = [];

    const actorId = getApocActorId(bot);
    if (roundCtx.apocalypseBaselines.some(r => !r.resolved && r.botId === actorId)) return false;

    bot._apocBaseCooldownUntil = now + 5.5;
    roundCtx.apocalypseBaselines.push({
        bot,
        botId: actorId,
        team: bot.team,
        situation: APOC_SITUATIONS.includes(situation) ? situation : 'OPEN_DUEL',
        timingCategory: APOC_TIMING_CATEGORIES.includes(timingCategory) ? timingCategory : 'ANGLE_AGGRO',
        castX: bot.x,
        castY: bot.y,
        startTime: now,
        evalAt: now + APOC_EVAL_WINDOW_SEC,
        snapshot: captureTacticalWindowSnapshot(bot),
        holdAliveSec: 0,
        zonedOutEnemies: 0,
        enemyResourceDrain: 0,
        resolved: false
    });
    if (roundCtx.apocalypseBaselines.length > 20) roundCtx.apocalypseBaselines.shift();
    return true;
}

function evaluatePendingApocalypseBaselines(forceFlush = false, winningTeam = null) {
    if (!isApocalypseMode() || !Array.isArray(roundCtx.apocalypseBaselines) || roundCtx.apocalypseBaselines.length === 0) return;
    loadBrain();
    const tb = brain.apocalypseTacticalBrain;
    if (!tb || !tb.baselineMatrix) return;

    const now = world.gameTime;
    for (let i = roundCtx.apocalypseBaselines.length - 1; i >= 0; i--) {
        const rec = roundCtx.apocalypseBaselines[i];
        if (!rec || rec.resolved) {
            roundCtx.apocalypseBaselines.splice(i, 1);
            continue;
        }
        if (!forceFlush && now < rec.evalAt) continue;

        rec.resolved = true;
        const outcome = evaluateSharedTacticalOutcome(rec, winningTeam);
        const side = rec.team === 'CT' ? 'CT' : 'T';
        const cell = tb.baselineMatrix?.[side]?.[rec.situation]?.[rec.timingCategory];
        if (cell) {
            cell.samples = (cell.samples || 0) + 1;
            cell.lastRound = brain.roundsProcessed || 0;
            const alpha = cell.samples <= 4 ? 0.30 : 0.14;
            cell.avgFit = Number(clamp((cell.avgFit ?? 0.48) * (1 - alpha) + outcome.fit * alpha, 0.12, 0.90).toFixed(3));
            tb.baselineSamples = (tb.baselineSamples || 0) + 1;
            if (!winningTeam) {
                roundCtx.completedApocWindows.push({ kind: 'BASELINE', side, situation: rec.situation, timingCategory: rec.timingCategory });
            }
        }
        roundCtx.apocalypseBaselines.splice(i, 1);
    }
}

function evaluatePendingUnspottedPlays(forceFlush = false, winningTeam = null) {
    if (!isApocalypseMode()) return;
    loadBrain();
    const tb = brain.apocalypseTacticalBrain;
    if (!tb || !tb.unspottedPlayMatrix) return;

    const now = world.gameTime;

    // 1. Bot unspotted Sixth Sense exploit windows
    const list = roundCtx.apocalypseUnspottedPlays || [];
    for (let i = list.length - 1; i >= 0; i--) {
        const rec = list[i];
        if (!rec || rec.resolved) {
            list.splice(i, 1);
            continue;
        }
        if (!forceFlush && now < rec.evalAt) continue;
        rec.resolved = true;
        const outcome = evaluateSharedTacticalOutcome(rec, winningTeam);
        const side = rec.team === 'CT' ? 'CT' : 'T';
        const cell = tb.unspottedPlayMatrix?.[side]?.[rec.play];
        if (cell) {
            cell.trials = (cell.trials || 0) + 1;
            cell.lastRound = brain.roundsProcessed || 0;
            const alpha = cell.trials <= 3 ? 0.30 : 0.16;
            cell.weight = Number(clamp((cell.weight ?? 0.50) * (1 - alpha) + outcome.fit * alpha, 0.12, 0.95).toFixed(3));
            if (!winningTeam) {
                roundCtx.completedApocWindows.push({ kind: 'UNSPOTTED', side, play: rec.play });
            }
        }
        list.splice(i, 1);
    }

    // 2. Player unspotted Sixth Sense observation (imitate winning stealth patterns)
    const pObs = roundCtx.playerSixthSenseObs;
    if (pObs && !pObs.resolved && (forceFlush || now >= pObs.evalAt)) {
        pObs.resolved = true;
        const outcome = evaluateSharedTacticalOutcome(pObs, winningTeam);
        if (outcome.fit >= 0.64) {
            let detectedPlay = 'OVERT_FAST_PUSH';
            if (pObs.shotThroughSmoke) detectedPlay = 'SURPRISE_SMOKE_PICK';
            else if (pObs.silentTicks >= 8 && pObs.sprintAfterSilentTicks >= 5) detectedPlay = 'SHIFT_FAST_SWING';
            else if (pObs.silentTicks >= 10) detectedPlay = 'SNEAKY_AMBUSH';
            else if (pObs.silentTicks >= 4) detectedPlay = 'SILENT_FLANK_PINCH';

            const side = pObs.team === 'CT' ? 'CT' : 'T';
            const cell = tb.unspottedPlayMatrix?.[side]?.[detectedPlay];
            if (cell) {
                cell.trials = (cell.trials || 0) + 1;
                cell.playerSamples = (cell.playerSamples || 0) + 1;
                cell.lastRound = brain.roundsProcessed || 0;
                cell.weight = Number(clamp((cell.weight ?? 0.50) * 0.68 + outcome.fit * 0.32, 0.15, 0.96).toFixed(3));
                tb.lastNote = `模仿玩家第六感隱匿打法 [${side}]: ${detectedPlay}`;
            }
        }
        roundCtx.playerSixthSenseObs = null;
    }
}

// Applies Pillar 1 (Win Game) retroactively at ROUND_END to every 5s window that finished mid-round
function applyRetroactiveApocalypseWinCredit(winningTeam) {
    if (!isApocalypseMode() || !winningTeam || !Array.isArray(roundCtx.completedApocWindows)) return;
    loadBrain();
    const tb = brain.apocalypseTacticalBrain;
    if (!tb) return;

    const TIMING_WIN_WEIGHT = {
        DEFUSE_CONTEST: 0.18,
        CLUTCH_CRISIS:  0.18,
        POST_PLANT:     0.13,
        PRE_PLANT_EXEC: 0.12,
        ANGLE_AGGRO:    0.09,
        OPENING_CHECK:  0.08
    };

    for (let i = 0; i < roundCtx.completedApocWindows.length; i++) {
        const w = roundCtx.completedApocWindows[i];
        const targetVal = w.side === winningTeam ? 0.96 : 0.12;
        const lr = TIMING_WIN_WEIGHT[w.timingCategory] ?? 0.10;

        if (w.kind === 'CAST') {
            const mCell = tb.matrix?.[w.abilityKey]?.[w.situation];
            if (mCell) mCell.weight = Number(clamp(mCell.weight * (1 - lr) + targetVal * lr, 0.12, 0.95).toFixed(3));
            const tCell = tb.timingMatrix?.[w.side]?.[w.abilityKey]?.[w.timingCategory];
            if (tCell) tCell.weight = Number(clamp(tCell.weight * (1 - lr) + targetVal * lr, 0.12, 0.95).toFixed(3));
            if (w.stanceObj) {
                w.stanceObj.fitness = Number(clamp((w.stanceObj.fitness ?? 0.52) * (1 - lr * 0.7) + targetVal * (lr * 0.7), 0.10, 0.96).toFixed(3));
            }
        } else if (w.kind === 'BASELINE') {
            const bCell = tb.baselineMatrix?.[w.side]?.[w.situation]?.[w.timingCategory];
            if (bCell) bCell.avgFit = Number(clamp((bCell.avgFit ?? 0.48) * (1 - lr) + targetVal * lr, 0.12, 0.90).toFixed(3));
        } else if (w.kind === 'COUNTER') {
            const cCell = tb.counterAbilityMatrix?.[w.side]?.[w.enemyAbility]?.[w.counterAbilityKey];
            if (cCell) cCell.weight = Number(clamp((cCell.weight ?? 0.50) * (1 - lr) + targetVal * lr, 0.12, 0.95).toFixed(3));
            if (w.counterGene) {
                w.counterGene.fitness = Number(clamp((w.counterGene.fitness ?? 0.52) * (1 - lr * 0.7) + targetVal * (lr * 0.7), 0.10, 0.96).toFixed(3));
            }
        } else if (w.kind === 'UNSPOTTED') {
            const uCell = tb.unspottedPlayMatrix?.[w.side]?.[w.play];
            if (uCell) uCell.weight = Number(clamp((uCell.weight ?? 0.50) * (1 - lr) + targetVal * lr, 0.12, 0.95).toFixed(3));
        }
    }
    roundCtx.completedApocWindows = [];
}

function gradeDirectAbilityImpact(c, winningTeam) {
    const botDead = Boolean(!c.bot || c.bot.isDead);
    const wonBonus = (winningTeam && c.team === winningTeam) ? 0.06 : 0;

    if (c.abilityKey === 'HUNTER_INSTINCT') {
        if (c.hunterShots === 0) return 0.10;
        return clamp(
            0.22 + (c.hunterKills > 0 ? 0.60 : 0) + Math.min(0.32, c.hunterHits * 0.15) + wonBonus,
            0.08, 0.98
        );
    }
    if (c.abilityKey === 'SIXTH_SENSE') {
        const impact = (c.sixthSenseKills * 0.44) +
            Math.min(0.32, c.sixthSenseHardHits * 0.18) +
            Math.min(0.20, c.sixthSenseHits * 0.08);
        return clamp(0.18 + impact + wonBonus, 0.08, 0.98);
    }
    if (c.abilityKey === 'ADRENALINE') {
        const diedEmpty = botDead && c.adrenalineKills === 0 && c.adrenalineDmg < 25;
        return clamp(
            0.22 + Math.min(0.50, c.adrenalineKills * 0.38) + Math.min(0.28, c.adrenalineDmg / 110) +
            (c.adrenalineEscaped && !botDead ? 0.30 : 0) + wonBonus - (diedEmpty ? 0.16 : 0),
            0.08, 0.98
        );
    }
    if (c.abilityKey === 'SHADOW_CLONE') {
        const baitScore = Math.min(0.46, c.cloneHitsBaited * 0.16 + c.cloneDamageAbsorbed / 160);
        const intelScore = Math.min(0.32, c.cloneSpots * 0.20);
        return clamp(0.16 + baitScore + intelScore + wonBonus, 0.08, 0.98);
    }
    if (c.abilityKey === 'PRIME_UTILITY') {
        if (!c.primeUtilResolved && c.bot?.primeUtilityCharged) return 0.14;
        return clamp(
            0.20 + Math.min(0.70, c.primeUtilScore) + wonBonus - (c.primeUtilAllyBlinded ? 0.26 : 0),
            0.08, 0.98
        );
    }
    return 0.48;
}

function gradeApocalypseCastRecord(c, now, winningTeam) {
    const tb = brain?.apocalypseTacticalBrain;
    const shared = evaluateSharedTacticalOutcome(c, winningTeam);
    const directFit = gradeDirectAbilityImpact(c, winningTeam);

    const side = c.team === 'CT' ? 'CT' : 'T';
    const baseCell = tb?.baselineMatrix?.[side]?.[c.situation]?.[c.timingCategory];
    const hasReliableBaseline = (baseCell?.samples || 0) >= 3;
    const baselineFit = baseCell?.avgFit ?? 0.48;
    const advantageLift = shared.fit - baselineFit;
    const advantageFit = clamp(0.50 + advantageLift * (hasReliableBaseline ? 1.35 : 0.95), 0.08, 0.96);

    c._sharedOutcome = shared;
    c._baselineFit = baselineFit;
    c._advantageLift = Number(advantageLift.toFixed(3));
    c._controlWon = Boolean(shared.controlWon && advantageLift >= 0.06);

    // Pure dueling ability: firing 0 shots never gets carried by a teammate's play
    if (c.abilityKey === 'HUNTER_INSTINCT' && c.hunterShots === 0) {
        return 0.12;
    }

    const advWeight = hasReliableBaseline ? 0.55 : 0.45;
    return clamp(advantageFit * advWeight + directFit * (1 - advWeight), 0.08, 0.98);
}

function evaluatePendingApocalypseCounters(forceFlush = false, winningTeam = null) {
    if (!isApocalypseMode() || !Array.isArray(roundCtx.apocalypseCounters) || roundCtx.apocalypseCounters.length === 0) return;
    loadBrain();
    const tb = brain.apocalypseTacticalBrain;
    if (!tb || !tb.counterResponses) return;

    const now = world.gameTime;
    const rigor = getStageRigor();

    for (let i = roundCtx.apocalypseCounters.length - 1; i >= 0; i--) {
        const rec = roundCtx.apocalypseCounters[i];
        if (!rec || rec.resolved) {
            roundCtx.apocalypseCounters.splice(i, 1);
            continue;
        }
        const botDead = Boolean(!rec.bot || rec.bot.isDead);
        if (!forceFlush && !botDead && now < rec.evalAt) continue;

        rec.resolved = true;
        tb.counterTotalEvents = (tb.counterTotalEvents || 0) + 1;

        const survived = !botDead;
        const dmgTaken = survived ? Math.max(0, rec.hpAtStart - (rec.bot.health || 0)) : rec.hpAtStart;
        const escapedSmokeAlert = rec.enemyAbility === 'SIXTH_SENSE' && rec.wasInSmoke && survived && !isInsideSmoke(rec.bot.x, rec.bot.y, 12);
        const shared = evaluateSharedTacticalOutcome(rec, winningTeam);
        const counterBonus = (rec.counterKills > 0 ? 0.18 : 0) + Math.min(0.12, (rec.counterDmg || 0) / 120) + (escapedSmokeAlert ? 0.10 : 0);
        const fit = clamp(shared.fit * 0.80 + counterBonus, 0.08, 0.98);

        if (rec.gene) {
            rec.gene.trials = (rec.gene.trials || 0) + 1;
            const alpha = rec.gene.trials <= 3 ? 0.30 : Math.max(0.14, rigor.emaMature);
            rec.gene.fitness = Number(clamp((rec.gene.fitness ?? 0.52) * (1 - alpha) + fit * alpha, 0.10, 0.96).toFixed(3));
        }

        const side = rec.team === 'CT' ? 'CT' : 'T';
        const usedAb = rec.counterAbilityKey || 'NONE';
        const cCell = tb.counterAbilityMatrix?.[side]?.[rec.enemyAbility]?.[usedAb];
        if (cCell) {
            cCell.trials = (cCell.trials || 0) + 1;
            cCell.lastRound = brain.roundsProcessed || 0;
            const cAlpha = cCell.trials <= 3 ? 0.30 : 0.16;
            cCell.weight = Number(clamp((cCell.weight ?? 0.50) * (1 - cAlpha) + fit * cAlpha, 0.12, 0.95).toFixed(3));
        }
        if (!winningTeam) {
            roundCtx.completedApocWindows.push({
                kind: 'COUNTER',
                side,
                enemyAbility: rec.enemyAbility,
                counterAbilityKey: usedAb,
                counterGene: rec.gene
            });
        }

        const tags = [];
        if (rec.deathCauseTag) tags.push(rec.deathCauseTag);
        if (botDead) tags.push('SURVIVAL_FAIL');
        else if (dmgTaken >= 50) tags.push('HIGH_DAMAGE_TAKEN');

        if (tags.length > 0 || rnd() < 0.22) {
            const child = evolveApocalypseCounterPool(rec.enemyAbility, tags);
            if (child) {
                tb.lastNote = child.note;
                triggerTeamMutationPopup(rec.team, rec.team, 'GENERATED', `GEN_${child.id}`);
            }
        }

        roundCtx.apocalypseCounters.splice(i, 1);
    }
}

function evaluatePendingApocalypseCasts(forceFlush = false, winningTeam = null) {
    if (!isApocalypseMode()) return;
    evaluatePendingApocalypseCounters(forceFlush, winningTeam);
    evaluatePendingApocalypseBaselines(forceFlush, winningTeam);
    evaluatePendingUnspottedPlays(forceFlush, winningTeam);

    if (!roundCtx.apocalypseCasts || roundCtx.apocalypseCasts.length === 0) return;
    loadBrain();
    const tb = brain.apocalypseTacticalBrain;
    if (!tb || !tb.matrix) return;

    const now = world.gameTime;
    const rigor = getStageRigor();

    for (let i = roundCtx.apocalypseCasts.length - 1; i >= 0; i--) {
        const c = roundCtx.apocalypseCasts[i];
        if (!c || c.resolved) {
            roundCtx.apocalypseCasts.splice(i, 1);
            continue;
        }
        if (!forceFlush && now < c.evalAt) continue;

        c.resolved = true;
        const impactFit = gradeApocalypseCastRecord(c, now, winningTeam);
        tb.totalCasts = (tb.totalCasts || 0) + 1;

        if (c._controlWon) {
            tb.forcedMovements = (tb.forcedMovements || 0) + 1;
        }
        const liftVal = c._advantageLift || 0;
        const liftStr = `${liftVal >= 0 ? '+' : ''}${(liftVal * 100).toFixed(0)}% vs 無異能`;

        const tCat = APOC_TIMING_CATEGORIES.includes(c.timingCategory) ? c.timingCategory : 'ANGLE_AGGRO';
        const tLabel = APOC_TIMING_LABELS[tCat] || tCat;
        const abName = APOC_ABILITY_LABELS[c.abilityKey] || c.abilityKey;

        // Strict player imitation gate: ignore passive survival/movement luck — require undeniable direct ability value
        const hasDirectPlayerImpact = (() => {
            if (!c.isPlayerCast) return false;
            if (c.abilityKey === 'HUNTER_INSTINCT') return c.hunterKills > 0 || c.hunterHits >= 2;
            if (c.abilityKey === 'SIXTH_SENSE') return c.sixthSenseKills > 0 || c.sixthSenseHardHits >= 1;
            if (c.abilityKey === 'ADRENALINE') return c.adrenalineKills > 0 || c.adrenalineDmg >= 45;
            if (c.abilityKey === 'SHADOW_CLONE') return c.cloneHitsBaited >= 1 || c.cloneDamageAbsorbed >= 25 || c.cloneSpots >= 1;
            if (c.abilityKey === 'PRIME_UTILITY') return !c.primeUtilAllyBlinded && c.primeUtilScore >= 0.34;
            return false;
        })();
        const isWinningPlayerPlay = Boolean(c.isPlayerCast && hasDirectPlayerImpact && impactFit >= 0.66);
        const shouldUpdateMatrices = !c.isPlayerCast || isWinningPlayerPlay;

        if (shouldUpdateMatrices) {
            const cell = tb.matrix?.[c.abilityKey]?.[c.situation];
            if (cell) {
                const prevWeight = cell.weight ?? 0.50;
                cell.trials = (cell.trials || 0) + 1;
                cell.lastRound = brain.roundsProcessed || 0;
                const alpha = isWinningPlayerPlay ? 0.34 : (cell.trials <= 3 ? 0.30 : Math.max(0.14, rigor.emaMature));
                cell.weight = Number(clamp(prevWeight * (1 - alpha) + impactFit * alpha, 0.12, 0.95).toFixed(3));
            }

            const side = c.team === 'CT' ? 'CT' : 'T';
            const tCell = tb.timingMatrix?.[side]?.[c.abilityKey]?.[tCat];
            if (tCell) {
                const prevT = tCell.weight ?? 0.50;
                tCell.trials = (tCell.trials || 0) + 1;
                tCell.lastRound = brain.roundsProcessed || 0;
                if (isWinningPlayerPlay) tCell.playerSamples = (tCell.playerSamples || 0) + 1;
                const tAlpha = isWinningPlayerPlay ? 0.34 : (tCell.trials <= 3 ? 0.30 : Math.max(0.14, rigor.emaMature));
                tCell.weight = Number(clamp(prevT * (1 - tAlpha) + impactFit * tAlpha, 0.12, 0.95).toFixed(3));

                if (Math.abs(tCell.weight - prevT) >= 0.030 || isWinningPlayerPlay) {
                    tb.adaptations = (tb.adaptations || 0) + 1;
                    const dirLabel = isWinningPlayerPlay ? '模仿玩家' : (tCell.weight > prevT ? '強化' : '收斂');
                    const utilTag = c.thrownUtilKey ? ` [${c.thrownUtilKey}:${PRIME_UTIL_INTENTS[c.thrownUtilKey] || 'CTRL'}]` : '';
                    const ctrlTag = c._controlWon ? ' (控場優勢)' : '';
                    tb.lastNote = `${dirLabel} [${side}] ${abName}${utilTag} @ ${tLabel} [${liftStr}]${ctrlTag}`;
                    if (tCell.weight > prevT + 0.045 || isWinningPlayerPlay) {
                        triggerTeamMutationPopup(c.isPlayerCast ? (c.team === 'CT' ? 'T' : 'CT') : c.team, 'GEN', 'GENERATED', `APOC_ADAPT_${tb.adaptations}`);
                    }
                }
            }

            if (c.abilityKey === 'PRIME_UTILITY' && c.thrownUtilKey && tb.primeUtilMatrix?.[side]?.[tCat]?.[c.thrownUtilKey]) {
                const uCell = tb.primeUtilMatrix[side][tCat][c.thrownUtilKey];
                uCell.trials = (uCell.trials || 0) + 1;
                uCell.lastRound = brain.roundsProcessed || 0;
                const uAlpha = isWinningPlayerPlay ? 0.36 : (uCell.trials <= 3 ? 0.32 : 0.18);
                uCell.weight = Number(clamp((uCell.weight ?? 0.55) * (1 - uAlpha) + impactFit * uAlpha, 0.12, 0.96).toFixed(3));
            }

            // Player ability-vs-ability counter imitation (bot counter-casts are graded once in evaluatePendingApocalypseCounters)
            if (c.isPlayerCast && c.counteredEnemyAbility && tb.counterAbilityMatrix?.[side]?.[c.counteredEnemyAbility]?.[c.abilityKey]) {
                const caCell = tb.counterAbilityMatrix[side][c.counteredEnemyAbility][c.abilityKey];
                caCell.trials = (caCell.trials || 0) + 1;
                if (isWinningPlayerPlay) caCell.playerSamples = (caCell.playerSamples || 0) + 1;
                caCell.lastRound = brain.roundsProcessed || 0;
                const caAlpha = isWinningPlayerPlay ? 0.36 : 0.22;
                caCell.weight = Number(clamp((caCell.weight ?? 0.50) * (1 - caAlpha) + impactFit * caAlpha, 0.12, 0.96).toFixed(3));
                if (isWinningPlayerPlay) {
                    tb.lastNote = `模仿玩家異能反制 [${side}]: 用 ${abName} 反制 ${APOC_ABILITY_LABELS[c.counteredEnemyAbility] || c.counteredEnemyAbility}`;
                }
            }

            if (!winningTeam && !c.isPlayerCast) {
                roundCtx.completedApocWindows.push({
                    kind: 'CAST',
                    side,
                    abilityKey: c.abilityKey,
                    situation: c.situation,
                    timingCategory: tCat,
                    stanceObj: c.stanceObj
                });
            }
        }

        if (isWinningPlayerPlay) {
            const pSide = c.team === 'CT' ? 'CT' : 'T';
            tb.playerLearnedCasts = (tb.playerLearnedCasts || 0) + 1;
            const repeatedPlayerProof = (tb.timingMatrix?.[pSide]?.[c.abilityKey]?.[tCat]?.playerSamples || 0) >= 2;
            if (repeatedPlayerProof) {
                const child = evolveApocalypseTacticPool(c.abilityKey, [], {
                    situation: c.situation,
                    timingCategory: tCat,
                    utilKey: c.thrownUtilKey
                });
                if (child) {
                    tb.lastNote = child.note;
                }
            }
        } else if (!c.isPlayerCast) {
            if (c.stanceObj) {
                c.stanceObj.trials = (c.stanceObj.trials || 0) + 1;
                const stAlpha = c.stanceObj.trials <= 3 ? 0.30 : 0.16;
                c.stanceObj.fitness = Number(
                    clamp((c.stanceObj.fitness ?? 0.52) * (1 - stAlpha) + impactFit * stAlpha, 0.10, 0.96).toFixed(3)
                );
            }

            const tags = [];
            if (impactFit < 0.24) {
                tb.castThreshold = Number(clamp((tb.castThreshold ?? 0.50) + 0.008, 0.42, 0.64).toFixed(3));
                tags.push('WASTED_CAST');
            } else if (impactFit < 0.44) {
                tags.push('LOW_IMPACT_CAST');
            } else if (impactFit > 0.72) {
                tb.castThreshold = Number(clamp((tb.castThreshold ?? 0.50) - 0.004, 0.42, 0.64).toFixed(3));
            }

            if (tags.length > 0 || rnd() < 0.24) {
                const child = evolveApocalypseTacticPool(c.abilityKey, tags);
                if (child) {
                    tb.lastNote = child.note;
                    triggerTeamMutationPopup(c.team, c.team, 'GENERATED', `GEN_${child.id}`);
                }
            }
        }

        roundCtx.apocalypseCasts.splice(i, 1);
    }
}

function gradePlayerPathingAndPositioningAtRoundEnd(tWon, ctWon) {
    const pm = ensurePersistentPathMemory();
    const curRound = brain.roundsProcessed || 1;
    const upsertPathMetric = (mapObj, id, outcomeFit, weight = 1.0) => {
        if (!mapObj || !id) return;
        const prev = mapObj[id];
        if (!prev) {
            mapObj[id] = {
                trials: weight,
                fitness: Number(clamp(0.50 * (1 - 0.34 * weight) + outcomeFit * (0.34 * weight), 0.12, 0.94).toFixed(3)),
                lastRound: curRound
            };
        } else {
            prev.trials = Number(((prev.trials || 0) + weight).toFixed(2));
            const alpha = (prev.trials <= 4 ? 0.28 : 0.16) * clamp(weight, 0.35, 1.15);
            prev.fitness = Number(clamp((prev.fitness ?? 0.50) * (1 - alpha) + outcomeFit * alpha, 0.12, 0.94).toFixed(3));
            prev.lastRound = curRound;
        }
    };

    // 1. Grade CT bot pre-plant rollout nodes alongside existing T nodes
    const ctBotNodes = roundCtx.usedPaths?.CT?.nodes;
    if (ctBotNodes && ctBotNodes.size > 0) {
        const ctBotFit = ctWon ? 0.74 : 0.34;
        ctBotNodes.forEach(nodeId => upsertPathMetric(pm.CT.nodes, nodeId, ctBotFit, 0.70));
    }

    // 2. Grade effective human player pathing (pre-plant T/CT nodes, T prongs, CT retake portals)
    const p = world.player;
    const pTeam = roundCtx.playerTeamAtStart || p?.team || world.playerTeam;
    const pWon = pTeam === 'T' ? tWon : ctWon;
    const pKills = Math.max(0, (p?.kills || 0) - (roundCtx.playerStartKills || 0));
    const pSurvived = Boolean(p && !p.isDead);
    const effectivePlay = pWon || pKills >= 2;
    const pathFit = pWon
        ? clamp(0.76 + (pKills > 0 ? 0.10 : 0) + (pSurvived ? 0.06 : 0), 0.72, 0.92)
        : (pKills >= 2 ? 0.68 : 0.38);
    const pathWeight = effectivePlay ? 1.0 : 0.45;

    const pPaths = roundCtx.playerPaths?.[pTeam];
    if (pPaths) {
        if (pTeam === 'T') {
            pPaths.nodes?.forEach(id => upsertPathMetric(pm.T.nodes, id, pathFit, pathWeight));
            pPaths.prongs?.forEach(id => upsertPathMetric(pm.T.prongs, id, pathFit, pathWeight));
        } else if (pTeam === 'CT') {
            pPaths.nodes?.forEach(id => upsertPathMetric(pm.CT.nodes, id, pathFit, pathWeight));
            pPaths.portals?.forEach(id => upsertPathMetric(pm.CT.portals, id, pathFit, pathWeight));
        }
    }

    // 3. Promote effective CT player retake staging corners into retakeReadyZones
    if (pTeam === 'CT' && ctWon && roundCtx.playerRetakeStages) {
        const rrzMap = ensureRetakeReadyZones();
        for (const portalName in roundCtx.playerRetakeStages) {
            const st = roundCtx.playerRetakeStages[portalName];
            if (!st || st.holdSec < 1.0 || st.tookHeavyDmg) continue;
            if (!pSurvived && (world.playerDeathTime || -99) > 0 && Math.abs((world.playerDeathTime || 0) - st.lastTime) <= 1.6) {
                continue;
            }
            if (!Array.isArray(rrzMap[portalName])) rrzMap[portalName] = [];
            const list = rrzMap[portalName];
            const existing = list.find(sp => sp && Math.hypot(sp.x - st.x, sp.y - st.y) < 70);
            if (existing) {
                existing.trials = (existing.trials || 1) + 1;
                existing.fitness = Number(clamp((existing.fitness ?? 0.58) * 0.72 + 0.84 * 0.28, 0.15, 0.95).toFixed(3));
                existing.lastUsedRound = curRound;
            } else {
                list.push({
                    id: `RRZ_P_${++brain.nextId}`,
                    x: st.x,
                    y: st.y,
                    trials: 2,
                    fitness: 0.74,
                    ambushed: 0,
                    lastRound: curRound
                });
                if (list.length > 6) {
                    list.sort((a, b) => (b.fitness || 0) - (a.fitness || 0));
                    list.length = 6;
                }
            }
        }
    }

    // 4. Promote top non-lethal effective player hold angles (pre-plant & post-plant) into discoveredSpots
    if (pWon && Array.isArray(roundCtx.playerHolds) && roundCtx.playerHolds.length > 0) {
        const deathTime = p?.isDead ? (world.playerDeathTime || -99) : -999;
        const byPhase = { PRE_PLANT: [], POST_PLANT: [] };
        for (let i = 0; i < roundCtx.playerHolds.length; i++) {
            const h = roundCtx.playerHolds[i];
            if (!h || h.holdSec < 1.8 || h.sightDist < 150) continue;
            if (deathTime > 0 && Math.abs(deathTime - h.lastTime) <= 2.0) continue;
            if (byPhase[h.phase]) byPhase[h.phase].push(h);
        }
        for (const phaseKey of ['PRE_PLANT', 'POST_PLANT']) {
            byPhase[phaseKey]
                .sort((a, b) => b.holdSec - a.holdSec)
                .slice(0, 2)
                .forEach(h => {
                    const boost = pKills > 0 ? 0.74 : 0.68;
                    recordDiscoveredSpot(h.x, h.y, h.angle, h.side, boost, h.isSniper, h.sightDist, phaseKey);
                });
        }
    }
}

function finalizeRoundReflection() {
    if (!isEvolutionActive()) return;
    loadBrain();
    evaluatePendingUtilityImpacts(true);
    evaluateActiveSmokeSparkPunishes(true);
    evaluatePendingSmokeHitEvents(true);
    brain.roundsProcessed++;
    brain.generation++;

    const isPostAscension = (brain.evolutionCleans || 0) >= MAX_EVOLUTION_CLEANS;
    const capLocked = isPreAscensionCapLocked(brain);

    const cleanCadence = getStageRigor().cleanEvery;
    if (isPostAscension) {
        if (brain.roundsProcessed % cleanCadence === 0) {
            runRotatingGenreClean(brain, true);
        }
    } else if (!capLocked && brain.roundsProcessed % cleanCadence === 0) {
        // Pre-ascension (0/3, 1/3, 2/3): purge proven losing strategies & clones while climbing; stops once 122/122 cap locks
        runRotatingGenreClean(brain, false);
    }

    // Decay untouched enemy contact-timing spots every 3 rounds so abandoned rush lanes reset cleanly
    if (brain.roundsProcessed % 3 === 0 && brain.contactTimings) {
        for (const side of ['CT', 'T']) {
            if (!Array.isArray(brain.contactTimings[side])) continue;
            brain.contactTimings[side] = brain.contactTimings[side]
                .map(sp => {
                    const staleRounds = brain.roundsProcessed - (sp.lastRound || 0);
                    if (staleRounds < 3) return sp;
                    return { ...sp, samples: Number(((sp.samples || 1) * 0.84).toFixed(2)) };
                })
                .filter(sp => (sp.samples || 0) >= 0.75);
        }
    }

    // Gentle decay on stale player hotAngles & persistent post-plant memory every 5 rounds so bots forget abandoned spots
    if (brain.roundsProcessed % 5 === 0) {
        if (Array.isArray(brain.playerTendencies?.hotAngles)) {
            brain.playerTendencies.hotAngles = brain.playerTendencies.hotAngles
                .map(h => {
                    const ageRounds = brain.roundsProcessed - (h.lastRound || 0);
                    const factor = ageRounds >= 4 ? 0.88 : 0.96;
                    return { ...h, count: Number(((h.count || 1) * factor).toFixed(2)) };
                })
                .filter(h => h.count >= 0.75);
        }
        if (brain.persistentPostPlant) {
            for (const memKey of ['CT_HOLD', 'T_RETAKE']) {
                for (const sKey of ['A', 'B']) {
                    const slot = brain.persistentPostPlant[memKey]?.[sKey];
                    if (!slot) continue;
                    for (const zId in (slot.zones || {})) {
                        const z = slot.zones[zId];
                        const stale = (brain.roundsProcessed - (z.lastRound || 0)) >= 6;
                        if (stale) {
                            z.heat = Number(((z.heat || 0) * 0.86).toFixed(2));
                            if (z.heat < 0.55) delete slot.zones[zId];
                        }
                    }
                    if (Array.isArray(slot.spots)) {
                        slot.spots = slot.spots
                            .map(sp => {
                                const stale = (brain.roundsProcessed - (sp.lastRound || 0)) >= 6;
                                return stale ? { ...sp, weight: Number(((sp.weight || 0) * 0.86).toFixed(2)) } : sp;
                            })
                            .filter(sp => (sp.weight || 0) >= 0.65);
                    }
                }
            }
        }
    }

    const tAlive = (world.livingT || []).length;
    const ctScored = (matchState.ctScore || 0) > (roundCtx.startCtScore || 0);
    const tScored = (matchState.tScore || 0) > (roundCtx.startTScore || 0);
    const ctWon = ctScored
        ? true
        : (tScored ? false : ((tAlive === 0 && !c4State.isPlanted) || (!c4State.isPlanted && (matchState.roundTimer || 0) <= 0.1)));
        const tWon = !ctWon;
        const timeUsed = clamp((115 - (matchState.roundTimer || 0)) / 90, 0, 1);
    
        evaluatePendingApocalypseCasts(true, tWon ? 'T' : 'CT');
        applyRetroactiveApocalypseWinCredit(tWon ? 'T' : 'CT');
        updateEnemyMacroProfileAtRoundEnd();
        gradePlayerPathingAndPositioningAtRoundEnd(tWon, ctWon);

        // Grade every CT retake ready zone used this round and persist cross-game
        const rrzMap = ensureRetakeReadyZones();
        const stageSessions = roundCtx.retakeStageSessions || {};
        for (const botId in stageSessions) {
            const sess = stageSessions[botId];
            if (!sess || !sess.portalName) continue;
            const bStat = roundCtx.botStats.get(Number(botId)) || roundCtx.botStats.get(botId);
            const postDmg = bStat?.dmgDealt || 0;

            let fit = 0.60;
            let wasAmbushed = false;
            if (sess.diedWhileStaging) {
                fit = sess.ambushKills > 0 ? 0.36 : 0.12;
                wasAmbushed = true;
            } else if (sess.tookHeavyStageDmg) {
                fit = ctWon ? 0.44 : 0.24;
                wasAmbushed = true;
            } else {
                fit = clamp(
                    0.62 +
                    (ctWon ? 0.18 : 0) +
                    (sess.ambushKills > 0 ? 0.14 : 0) +
                    (postDmg >= 50 ? 0.08 : 0) -
                    (!ctWon && postDmg < 25 ? 0.12 : 0),
                    0.12, 0.96
                );
            }

            if (!Array.isArray(rrzMap[sess.portalName])) rrzMap[sess.portalName] = [];
            const pool = rrzMap[sess.portalName];
            const existing = pool.find(sp => Math.hypot(sp.x - sess.x, sp.y - sess.y) < 85);
            if (existing) {
                existing.trials = (existing.trials || 0) + 1;
                const alpha = existing.trials <= 3 ? 0.34 : 0.18;
                existing.fitness = Number(clamp((existing.fitness ?? 0.55) * (1 - alpha) + fit * alpha, 0.08, 0.96).toFixed(3));
                existing.x = Math.round(existing.x * 0.75 + sess.x * 0.25);
                existing.y = Math.round(existing.y * 0.75 + sess.y * 0.25);
                if (wasAmbushed) existing.ambushed = (existing.ambushed || 0) + 1;
                else existing.safeWaits = (existing.safeWaits || 0) + 1;
                existing.lastRound = brain.roundsProcessed;
            } else {
                pool.push({
                    id: `RRZ_${++brain.nextId}`,
                    x: sess.x,
                    y: sess.y,
                    trials: 1,
                    fitness: Number(fit.toFixed(3)),
                    safeWaits: wasAmbushed ? 0 : 1,
                    ambushed: wasAmbushed ? 1 : 0,
                    lastRound: brain.roundsProcessed
                });
                if (pool.length > 6) {
                    pool.sort((a, b) => (b.fitness || 0) - (a.fitness || 0));
                    pool.length = 6;
                }
            }
        }
        if (brain.roundsProcessed % 5 === 0) {
            for (const pName in rrzMap) {
                if (!Array.isArray(rrzMap[pName])) continue;
                rrzMap[pName].forEach(sp => {
                    if ((brain.roundsProcessed - (sp.lastRound || sp.lastUsedRound || 0)) >= 8) {
                        sp.fitness = Number((0.50 + ((sp.fitness ?? 0.50) - 0.50) * 0.90).toFixed(3));
                    }
                });
            }
        }

        // Update cross-game persistent path fitness for T nodes/prongs and CT retake portals
        const pmEnd = ensurePersistentPathMemory();
        const updatePathBucket = (bucketMap, idSet, outcomeFit) => {
            if (!bucketMap || !idSet) return;
            idSet.forEach(key => {
                const prev = bucketMap[key] || { trials: 0, fitness: 0.50, lastRound: 0 };
                prev.trials = (prev.trials || 0) + 1;
                const alpha = prev.trials <= 4 ? 0.26 : 0.14;
                prev.fitness = Number(clamp((prev.fitness ?? 0.50) * (1 - alpha) + outcomeFit * alpha, 0.08, 0.94).toFixed(3));
                prev.lastRound = brain.roundsProcessed;
                bucketMap[key] = prev;
            });
        };
        const wasBombPlanted = Boolean(c4State.isPlanted || c4State.plantSite);
        const tPathFit = tWon ? 0.90 : (wasBombPlanted ? 0.42 : 0.14);
        const ctPortalFit = ctWon ? 0.92 : 0.16;
        updatePathBucket(pmEnd.T.nodes, roundCtx.usedPaths?.T?.nodes, tPathFit);
        updatePathBucket(pmEnd.T.prongs, roundCtx.usedPaths?.T?.prongs, tPathFit);
        if (wasBombPlanted) {
            updatePathBucket(pmEnd.CT.portals, roundCtx.usedPaths?.CT?.portals, ctPortalFit);
        }
        if (brain.roundsProcessed % 5 === 0) {
            for (const side of ['T', 'CT']) {
                pmEnd[side].dangerNodes = (pmEnd[side].dangerNodes || [])
                    .map(d => (brain.roundsProcessed - (d.lastRound || 0)) >= 6
                        ? { ...d, deaths: Number(((d.deaths || 1) * 0.85).toFixed(2)) }
                        : d)
                    .filter(d => (d.deaths || 0) >= 0.65);
            }
            if (brain.persistentCTChokes) {
                for (const cId in brain.persistentCTChokes) {
                    const ch = brain.persistentCTChokes[cId];
                    if ((brain.roundsProcessed - (ch.lastRound || 0)) >= 6) {
                        ch.rushCount = Number(((ch.rushCount || 0) * 0.85).toFixed(2));
                        if (ch.rushCount < 0.45) delete brain.persistentCTChokes[cId];
                    }
                }
            }
        }
    // Update fair in-match counter-memory (observed enemy contacts/plants + own failed strats/formations)
    syncMatchCounterReset();
    for (const k in matchCounter.failedStratsT) {
        matchCounter.failedStratsT[k] *= 0.65;
        if (matchCounter.failedStratsT[k] < 0.15) delete matchCounter.failedStratsT[k];
    }
    for (const k in matchCounter.failedFormationsCT) {
        matchCounter.failedFormationsCT[k] *= 0.65;
        if (matchCounter.failedFormationsCT[k] < 0.15) delete matchCounter.failedFormationsCT[k];
    }
    matchCounter.failedSitesT.A *= 0.65;
    matchCounter.failedSitesT.B *= 0.65;

    const ranStratKey = world.currentTStrategyKey || roundCtx.activeMacro.T?.stratKey;
    const ranSiteT = T_STRATEGIES[ranStratKey]?.targetSite || 'A';
    if (!tWon && ranStratKey) {
        matchCounter.failedStratsT[ranStratKey] = (matchCounter.failedStratsT[ranStratKey] || 0) + 1.0;
        matchCounter.failedSitesT[ranSiteT] = (matchCounter.failedSitesT[ranSiteT] || 0) + 1.0;
        if (matchCounter.failedStratsT[ranStratKey] >= 1.5) {
            roundCtx.failureTags.T.push('STRAT_COUNTERED');
        }
    } else if (tWon && ranStratKey) {
        delete matchCounter.failedStratsT[ranStratKey];
        matchCounter.failedSitesT[ranSiteT] = 0;
    }

    const ranFormCT = roundCtx.activeMacro.CT?.formation;
    if (!ctWon && ranFormCT) {
        matchCounter.failedFormationsCT[ranFormCT] = (matchCounter.failedFormationsCT[ranFormCT] || 0) + 1.0;
        if (matchCounter.failedFormationsCT[ranFormCT] >= 1.5) {
            roundCtx.failureTags.CT.push('STRAT_COUNTERED');
        }
    } else if (ctWon && ranFormCT) {
        delete matchCounter.failedFormationsCT[ranFormCT];
    }

    const tObsM = roundCtx.enemyObs.T;
    if (c4State.plantSite === 'A' || tObsM.siteAContacts > tObsM.siteBContacts) {
        matchCounter.obsEnemyT.A += 1;
        matchCounter.obsEnemyT.rounds += 1;
    } else if (c4State.plantSite === 'B' || tObsM.siteBContacts > tObsM.siteAContacts) {
        matchCounter.obsEnemyT.B += 1;
        matchCounter.obsEnemyT.rounds += 1;
    }
    if (tObsM.firstContactSec !== null && tObsM.firstContactSec <= 13.0) {
        matchCounter.obsEnemyT.rushes += 1;
    }
    const ctObsM = roundCtx.enemyObs.CT;
    if (ctObsM.siteAContacts + ctObsM.siteBContacts > 0) {
        matchCounter.obsEnemyCT.A += ctObsM.siteAContacts;
        matchCounter.obsEnemyCT.B += ctObsM.siteBContacts;
        if (Math.abs(ctObsM.siteAContacts - ctObsM.siteBContacts) >= 2) matchCounter.obsEnemyCT.stacks += 1;
        matchCounter.obsEnemyCT.rounds += 1;
    }

    const sys2 = runRoundSelfReflection(tWon, ctWon);
    if (sys2.promotedRules?.length) {
        sys2.promotedRules.forEach(promoteReflectedRule);
    }

    let newestNote = null;

    for (const side of ['T', 'CT']) {
        const won = side === 'T' ? tWon : ctWon;
        const objScore = side === 'T'
            ? (wasBombPlanted ? 1.0 : (won ? 0.8 : 0.1))
            : (ctWon && wasBombPlanted ? 1.0 : (!wasBombPlanted && won ? 0.9 : 0.2));
        const dmgDealt = roundCtx.teamDamageDealt[side] || 0;
        const dmgTaken = Math.max(100, roundCtx.teamDamageTaken[side] || 100);
        const dmgRatio = clamp(dmgDealt / (dmgDealt + dmgTaken), 0, 1);

        const roundFitness = clamp(
            0.45 * (won ? 1.0 : 0.0) +
            0.25 * objScore +
            0.15 * timeUsed +
            0.15 * dmgRatio,
            0.05, 1.0
        );

        const humanTeamScale = side === world.playerTeam ? 0.35 : 1.0;
        const blameScale = (!won && sys2.blame[side] === 'MICRO_FAIL') ? 0.35 : 1.0;

        const rigorRound = getStageRigor();
        const activeMacro = roundCtx.activeMacro[side];
        if (activeMacro) {
            activeMacro.trials = (activeMacro.trials || 0) + humanTeamScale;
            if (won) activeMacro.wins = (activeMacro.wins || 0) + humanTeamScale;
            const baseMacroAlpha = activeMacro.trials <= rigorRound.minTrials ? rigorRound.emaEarly : rigorRound.emaMature;
            const alpha = baseMacroAlpha * blameScale * humanTeamScale;
            activeMacro.fitness = activeMacro.fitness * (1 - alpha) + roundFitness * alpha;
        }

        const tags = roundCtx.failureTags[side] || [];
        const mutated = evolvePool(brain.macro[side], MACRO_CAP, mutateMacro, tags, PROBATION_TRIALS);
        if (mutated) {
            newestNote = mutated.note;
            triggerTeamMutationPopup(side, side, 'GENERATED', `GEN_${mutated.id}`);
        }
    }

    const allTags = [...roundCtx.failureTags.T, ...roundCtx.failureTags.CT];
    const roleNote = scoreAndEvolveRoles(tWon, ctWon, allTags);
    if (roleNote) newestNote = roleNote;

    if (c4State.isPlanted || c4State.plantSite) {
        const pp = roundCtx.activeSit.POST_PLANT_T;
        if (pp) {
            pp.trials = (pp.trials || 0) + 1;
            pp.fitness = pp.fitness * 0.78 + (tWon ? 0.95 : 0.15) * 0.22;
            const m = evolvePool(brain.situational.POST_PLANT_T, POST_PLANT_CAP, mutateSituational('POST_PLANT_T'), roundCtx.failureTags.T, PROBATION_TRIALS);
            if (m) {
                newestNote = m.note;
                triggerTeamMutationPopup('T', 'T', 'GENERATED', `GEN_${m.id}`);
            }
        }
        const rt = roundCtx.activeSit.RETAKE_CT;
        if (rt) {
            rt.trials = (rt.trials || 0) + 1;
            rt.fitness = rt.fitness * 0.78 + (ctWon ? 0.95 : 0.15) * 0.22;
            const m = evolvePool(brain.situational.RETAKE_CT, RETAKE_CAP, mutateSituational('RETAKE_CT'), roundCtx.failureTags.CT, PROBATION_TRIALS);
            if (m) {
                newestNote = m.note;
                triggerTeamMutationPopup('CT', 'CT', 'GENERATED', `GEN_${m.id}`);
            }
        }
    }

    if (roundCtx.ctDefuse?.attempted && roundCtx.activeCTDefuse) {
        const ctd = roundCtx.activeCTDefuse;
        const dTags = roundCtx.ctDefuse.failureTags.slice();
        if (!ctWon && roundCtx.ctDefuse.fakeDecisions > 0 && dTags.length === 0) {
            dTags.push('OVERFAKED_TIMEOUT');
        }
        const defuseFit = clamp(
            (ctWon ? 0.92 : 0.14) +
            (roundCtx.ctDefuse.baitKillAfterFake ? 0.12 : 0) -
            (dTags.length > 0 ? 0.12 : 0),
            0.05, 0.98
        );
        ctd.trials = (ctd.trials || 0) + 1;
        const alpha = ctd.trials <= 3 ? 0.34 : 0.20;
        ctd.fitness = ctd.fitness * (1 - alpha) + defuseFit * alpha;
        const m = evolvePool(brain.ctDefuse, CT_DEFUSE_CAP, mutateCTDefuse, dTags, PROBATION_TRIALS);
        if (m) {
            newestNote = m.note;
            triggerTeamMutationPopup('CT', 'CT', 'GENERATED', `GEN_${m.id}`);
        }
    }

    if (roundCtx.tPlant?.attempted && roundCtx.activeTPlant) {
        const tpl = roundCtx.activeTPlant;
        const pTags = roundCtx.tPlant.failureTags.slice();
        if (!roundCtx.tPlant.plantCompleted && !tWon && roundCtx.tPlant.fakeDecisions > 0 && pTags.length === 0) {
            pTags.push('OVERBAITED_NO_PLANT');
        }
        const plantFit = clamp(
            (roundCtx.tPlant.plantCompleted ? 0.58 : 0.12) +
            (tWon ? 0.30 : 0.0) +
            (roundCtx.tPlant.baitKillAfterFake ? 0.18 : 0.0) -
            (pTags.length > 0 ? 0.16 : 0.0),
            0.05, 0.98
        );
        tpl.trials = (tpl.trials || 0) + 1;
        const alpha = tpl.trials <= 3 ? 0.34 : 0.20;
        tpl.fitness = tpl.fitness * (1 - alpha) + plantFit * alpha;
        const m = evolvePool(brain.tPlant, T_PLANT_CAP, mutateTPlant, pTags, PROBATION_TRIALS);
        if (m) {
            newestNote = m.note;
            triggerTeamMutationPopup('T', 'T', 'GENERATED', `GEN_${m.id}`);
        }
    }

    if (roundCtx.tAntiDefuse?.contested && roundCtx.activeTAntiDefuse) {
        const tad = roundCtx.activeTAntiDefuse;
        const adTags = roundCtx.tAntiDefuse.failureTags.slice();
        if (ctWon && tAlive > 0) {
            if (roundCtx.tAntiDefuse.smokeSprays > 0 && roundCtx.tAntiDefuse.smokeHits === 0) {
                adTags.push('SMOKE_SPRAY_MISSED');
            } else if (adTags.length === 0) {
                adTags.push('DEFUSED_UNDISTURBED');
            }
        }
        const adFit = clamp(
            (tWon ? 0.86 : 0.14) +
            (roundCtx.tAntiDefuse.defuserKilled ? 0.14 : 0.0) +
            (roundCtx.tAntiDefuse.smokeHits > 0 ? 0.10 : 0.0) -
            (adTags.length > 0 ? 0.14 : 0.0),
            0.05, 0.98
        );
        tad.trials = (tad.trials || 0) + 1;
        const alpha = tad.trials <= 3 ? 0.34 : 0.20;
        tad.fitness = tad.fitness * (1 - alpha) + adFit * alpha;
        const m = evolvePool(brain.tAntiDefuse, T_ANTIDEFUSE_CAP, mutateTAntiDefuse, adTags, PROBATION_TRIALS);
        if (m) {
            newestNote = m.note;
            triggerTeamMutationPopup('T', 'T', 'GENERATED', `GEN_${m.id}`);
        }
    }

    if (roundCtx.activePrefireProbe &&
        ((roundCtx.prefireProbe?.probesMade || 0) > 0 || (roundCtx.prefireProbe?.failureTags?.length || 0) > 0)) {
        const pfp = roundCtx.activePrefireProbe;
        const pfTags = (roundCtx.prefireProbe.failureTags || []).slice();
        const probes = Math.max(1, roundCtx.prefireProbe.probesMade || 0);
        const hitRate = clamp((roundCtx.prefireProbe.probeHits || 0) / probes, 0, 1);
        const pfFit = clamp(
            0.46 +
            0.30 * hitRate +
            (roundCtx.prefireProbe.probeKills > 0 ? 0.24 : 0) -
            (pfTags.includes('PREFIRE_LEAKED_POS') ? 0.24 : 0) -
            (pfTags.includes('PREFIRE_TOO_PASSIVE') ? 0.16 : 0),
            0.05, 0.98
        );
        pfp.trials = (pfp.trials || 0) + 1;
        const alpha = pfp.trials <= 3 ? 0.34 : 0.20;
        pfp.fitness = pfp.fitness * (1 - alpha) + pfFit * alpha;
        const m = evolvePool(brain.prefireProbe, PREFIRE_PROBE_CAP, mutatePrefireProbe, pfTags, PROBATION_TRIALS);
        if (m) {
            newestNote = m.note;
            triggerTeamMutationPopup('BOTH', 'GEN', 'GENERATED', `GEN_${m.id}`);
        }
    }

    if (roundCtx.smokePunish?.attempted && roundCtx.activeSmokePunish) {
        const spu = roundCtx.activeSmokePunish;
        const spStats = roundCtx.smokePunish;
        const spTags = (spStats.failureTags || []).slice();
        const spFit = clamp(
            0.48 +
            (spStats.sparkKills > 0 ? 0.28 : 0) +
            (spStats.exitKills > 0 ? 0.24 : 0) +
            Math.min(0.20, (spStats.utilHits || 0) * 0.14) -
            (spTags.includes('SPARK_SPRAY_LEAKED') ? 0.26 : 0) -
            (spTags.includes('SPARK_CAUGHT_THROWING') ? 0.22 : 0) -
            (spTags.includes('SPARK_UTIL_WASTED') ? 0.18 : 0) -
            (spTags.includes('PLAYER_ESCAPED_SMOKE') ? 0.16 : 0),
            0.05, 0.98
        );
        spu.trials = (spu.trials || 0) + 1;
        const alpha = spu.trials <= 3 ? 0.34 : 0.20;
        spu.fitness = spu.fitness * (1 - alpha) + spFit * alpha;
        const m = evolvePool(brain.smokePunish, SMOKE_PUNISH_CAP, mutateSmokePunish, spTags, PROBATION_TRIALS);
        if (m) {
            newestNote = m.note;
            triggerTeamMutationPopup('BOTH', 'GEN', 'GENERATED', `GEN_${m.id}`);
        }
    }

    if ((roundCtx.smokeBlindActivity || (roundCtx.smokeBlindTags?.length || 0) > 0) && roundCtx.activeSmokeBlindSpray) {
        const sbTags = (roundCtx.smokeBlindTags || []).slice();
        const m = evolvePool(brain.smokeBlindSpray, SMOKE_BLIND_CAP, mutateSmokeBlindSpray, sbTags, PROBATION_TRIALS);
        if (m) {
            newestNote = m.note;
            triggerTeamMutationPopup('BOTH', 'GEN', 'GENERATED', `GEN_${m.id}`);
        }
    }

    // Real-experience-first pre-ascension climb: core combat pools (Macro, Roles, Micro) NEVER fake-rehearse;
    // only genuinely rare/stage-locked pools get a slow 1-in-3-round trickle so progression never soft-locks
    if (!isPostAscension && !capLocked && brain.roundsProcessed % 3 === 0) {
        const trickleRarePool = (pool, cap, mutateFn, tags, popupTeam, popupAccent, limit = PROBATION_TRIALS) => {
            if (!Array.isArray(pool) || pool.length >= cap) return false;
            const prob = pool.find(s => (s.trials || 0) < limit && (s.parentId || s.createdRound !== undefined));
            if (prob) {
                prob.trials = Number(((prob.trials || 0) + 1.0).toFixed(2));
            }
            const m = evolvePool(pool, cap, mutateFn, tags, limit);
            if (m) {
                newestNote = m.note;
                triggerTeamMutationPopup(popupTeam, popupAccent, 'GENERATED', `GEN_${m.id}`);
                return true;
            }
            return false;
        };

        const rareCandidates = [
            [brain.emergentRules, EMERGENT_RULE_CAP, mutateEmergentRule, allTags, 'BOTH', 'GEN', MICRO_PROBATION_TRIALS],
            [brain.situational.POST_PLANT_T, POST_PLANT_CAP, mutateSituational('POST_PLANT_T'), roundCtx.failureTags.T, 'T', 'T', PROBATION_TRIALS],
            [brain.situational.RETAKE_CT, RETAKE_CAP, mutateSituational('RETAKE_CT'), roundCtx.failureTags.CT, 'CT', 'CT', PROBATION_TRIALS],
            [brain.ctDefuse, CT_DEFUSE_CAP, mutateCTDefuse, roundCtx.failureTags.CT, 'CT', 'CT', PROBATION_TRIALS],
            [brain.tPlant, T_PLANT_CAP, mutateTPlant, roundCtx.failureTags.T, 'T', 'T', PROBATION_TRIALS],
            [brain.tAntiDefuse, T_ANTIDEFUSE_CAP, mutateTAntiDefuse, roundCtx.failureTags.T, 'T', 'T', PROBATION_TRIALS],
            [brain.prefireProbe, PREFIRE_PROBE_CAP, mutatePrefireProbe, allTags, 'BOTH', 'GEN', PROBATION_TRIALS],
            [brain.smokePunish, SMOKE_PUNISH_CAP, mutateSmokePunish, allTags, 'BOTH', 'GEN', PROBATION_TRIALS],
            [brain.smokeBlindSpray, SMOKE_BLIND_CAP, mutateSmokeBlindSpray, allTags, 'BOTH', 'GEN', PROBATION_TRIALS]
        ].filter(entry => Array.isArray(entry[0]) && entry[0].length < entry[1]);

        // Advance at most 2 under-cap rare pools every 3 rounds so real matches drive the majority of mutations
        for (let rIdx = 0; rIdx < Math.min(2, rareCandidates.length); rIdx++) {
            const pickIdx = (brain.roundsProcessed + rIdx) % rareCandidates.length;
            const [pool, cap, fn, tags, pTeam, pAccent, lim] = rareCandidates[pickIdx];
            trickleRarePool(pool, cap, fn, tags, pTeam, pAccent, lim);
        }
    }

    if (!tWon && !wasBombPlanted && (matchState.roundTimer || 0) <= 1.0 && (roundCtx.smokeWaitsT || 0) > 0) {
        allTags.push('SMOKE_TIMED_OUT');
    }

    const SMOKE_TAG_SET = new Set(['TAGGED_THEN_SPRAYED', 'ELIMINATION_READ', 'PUSHED_SMOKE_DIED', 'SMOKE_TIMED_OUT']);
    const smokeScopedTags = allTags.filter(t => SMOKE_TAG_SET.has(t));

    const sm = roundCtx.activeSit.SMOKE_SURVIVAL;
    if (sm) {
        const hadSmokeFail = smokeScopedTags.length > 0;
        sm.trials = (sm.trials || 0) + 1;
        sm.fitness = sm.fitness * 0.80 + (hadSmokeFail ? 0.15 : 0.80) * 0.20;
        const m = evolvePool(brain.situational.SMOKE_SURVIVAL, SMOKE_SURVIVAL_CAP, mutateSituational('SMOKE_SURVIVAL'), smokeScopedTags, PROBATION_TRIALS);
        if (m) {
            newestNote = m.note;
            triggerTeamMutationPopup('BOTH', 'GEN', 'GENERATED', `GEN_${m.id}`);
        }
    }

    // Credit surviving bots that dealt damage so winning/chip-damage Close & Long micro genes don't get ignored
    roundCtx.botStats.forEach(st => {
        if (!st || st.died || st.dmgDealt <= 0) return;
        const won = st.team === 'T' ? tWon : ctWon;
        const survFit = clamp(0.45 + 0.25 * clamp(st.dmgDealt / 100, 0, 1) + (won ? 0.20 : 0.0), 0.25, 0.92);
        for (const bucket of MICRO_BUCKETS) {
            const g = st.microByRange?.[bucket];
            if (!g) continue;
            g.trials = (g.trials || 0) + 0.55;
            const alpha = (g.trials <= 3 ? 0.28 : 0.14) * 0.55;
            g.fitness = clamp(g.fitness * (1 - alpha) + survFit * alpha, 0.05, 0.98);
        }
    });

    for (const bucket of MICRO_BUCKETS) {
        const pool = brain.micro[bucket];
        // Light trickle ONLY for rare CLOSE/LONG buckets every 4 rounds if below cap (MID always learns purely from combat)
        if (!isPostAscension && !capLocked && bucket !== 'MID' && Array.isArray(pool) && pool.length < MICRO_CAP && brain.roundsProcessed % 4 === 0) {
            const prob = pool.find(s => (s.trials || 0) < MICRO_PROBATION_TRIALS && (s.parentId || s.createdRound !== undefined));
            if (prob) {
                prob.trials = Number(((prob.trials || 0) + 0.75).toFixed(2));
                prob.fitness = Number((prob.fitness * 0.88 + 0.50 * 0.12).toFixed(3));
            }
        }
        const rangeTags = roundCtx.failureTagsByRange?.[bucket] || [];
        const m = evolvePool(pool, MICRO_CAP, mutateMicro(bucket), rangeTags, MICRO_PROBATION_TRIALS);
        if (m) {
            newestNote = m.note;
            triggerTeamMutationPopup('BOTH', 'GEN', 'GENERATED', `GEN_${m.id}`);
        }
    }

    const newRule = evolvePool(brain.emergentRules, EMERGENT_RULE_CAP, mutateEmergentRule, allTags, MICRO_PROBATION_TRIALS);
    if (newRule) {
        newestNote = newRule.note;
        triggerTeamMutationPopup('BOTH', 'GEN', 'GENERATED', `GEN_${newRule.id}`);
    }

    if (newestNote) {
        brain.lastAdaptationNote = newestNote;
    } else if (allTags.length > 0) {
        brain.lastAdaptationNote = `Reflected: ${allTags[0]}`;
    }

    isPreAscensionCapLocked(brain);
    saveBrain();
}

export function syncEvolutionRoundState() {
    if (!isEvolutionActive()) return;
    loadBrain();
    trackPlayerPlaystyleObservation();
    evaluatePendingUtilityImpacts();
    evaluateActiveSmokeSparkPunishes();
    evaluatePendingSmokeHitEvents();
    const apocDt = roundCtx.lastApocTickTime >= 0 ? clamp(world.gameTime - roundCtx.lastApocTickTime, 0, 0.15) : 0.016;
    roundCtx.lastApocTickTime = world.gameTime;
    tickActiveApocalypseWindows(apocDt);
    evaluatePendingApocalypseCasts(false);

    const curKey = `${world.matchSeed || 0}_${matchState.roundNumber || 1}`;

    if (matchState.roundPhase === 'ROUND_END' && roundCtx.roundKey && roundCtx.finalizedKey !== roundCtx.roundKey) {
        roundCtx.finalizedKey = roundCtx.roundKey;
        finalizeRoundReflection();
        return;
    }

    if (roundCtx.roundKey !== curKey && (matchState.roundPhase === 'COMBAT' || matchState.roundPhase === 'BUY_TIME')) {
        ensureRoundContextStarted();
        getActiveMacroPlaybook('T');
        getActiveMacroPlaybook('CT');
        getActiveSituationalTactic('SMOKE_SURVIVAL');
        getActiveSituationalTactic('POST_PLANT_T');
        getActiveSituationalTactic('RETAKE_CT');
        getActiveCTDefuseTactic(true);
        getActiveTPlantTactic(true);
        getActiveTAntiDefuseTactic(true);
        getActivePrefireProbeTactic(true);
        getActiveSmokePunishTactic(null, false, true);
        getActiveSmokeBlindSprayTactic(null, false);
    }
}

if (typeof window !== 'undefined') {
    window._getEvoSmokePunishCfg = (bot) => getActiveSmokePunishTactic(bot, true);
    window._getEvoSmokeBlindCfg = (bot) => getActiveSmokeBlindSprayTactic(bot, true);
    window.resetDoomEvolution = resetDoomEvolution;
    window.resetDoomMutationsKeepGoldApex = resetDoomMutationsKeepGoldApex;
    window.getBotEvolutionReport = () => {
        const b = loadBrain();
        console.log('=== DOOM BOT EVOLUTION REPORT ===', {
            uiStatus: getEvolutionUIStatus(),
            enemyMacroProfile: b.enemyMacroProfile,
            topTCalls: b.macro.T.slice(0, 5),
            topCTCalls: b.macro.CT.slice(0, 5),
            roles: b.roles,
            topCTDefuse: (b.ctDefuse || []).slice(0, 5),
            topTPlant: (b.tPlant || []).slice(0, 5),
            topTAntiDefuse: (b.tAntiDefuse || []).slice(0, 5),
            topPrefireProbe: (b.prefireProbe || []).slice(0, 5),
            topSmokePunish: (b.smokePunish || []).slice(0, 5),
            topSmokeBlindSpray: (b.smokeBlindSpray || []).slice(0, 5),
            reloadDiscipline: b.reloadDiscipline,
            utilityDiscipline: b.utilityDiscipline,
            contactTimings: b.contactTimings,
            rearDiscipline: b.rearDiscipline,
            smokeSurvival: (b.situational?.SMOKE_SURVIVAL || []).slice(0, 5),
            emergentRules: b.emergentRules,
            discoveredSpots: b.discoveredSpots,
            learnedUtilityLineups: b.learnedUtilityLineups,
            playerMicroStyle: b.playerMicroStyle,
            spotCounterplay: b.spotCounterplay,
            persistentPostPlant: b.persistentPostPlant,
            retakeReadyZones: b.retakeReadyZones,
            persistentCTChokes: b.persistentCTChokes,
            persistentPathMemory: b.persistentPathMemory,
            apocalypseTacticalBrain: b.apocalypseTacticalBrain,
            recentReflections: b.recentReflections
        });
        return b;
    };
}
