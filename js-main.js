/* ==========================================================================
   ENTRY POINT: INPUT LISTENERS, GAME LOOP & MATCH INITIALIZATION
   ========================================================================== */
import {
    world,
    matchState,
    c4State,
    practiceState,
    keys,
    mouse,
    audio,
    rnd,
    FIXED_VISION_RANGE,
    FIXED_VISION_HALF_FOV,
    C4_DEFUSE_RANGE,
    normalizeAngle,
    getAWPScopeConfig,
    updateCharacterLists,
    getActiveFocus,
    showAnnouncerBanner,
    APOCALYPSE_ABILITY_META
} from './state.js';
import { MAP, isStrictlyInsideSite } from './js-map-physics/dedust2map.js';
import { checkWallCollision, isPointInFire, getLineOfSight, getMapLineOfSight, isInsideSmoke } from './js-map-physics/map-physics.js';
import { WEAPONS } from './combat-match/weapon-behavior.js';
import { updateBullets, updateGrenades, performAttack, startReload, dropEquippedWeapon } from './combat-match/combat.js';
import {
    startNewMatch,
    startPracticeMatch,
    switchPracticeTeam,
    respawnPracticeCharacter,
    clearPendingRoundTimeout,
    endRound,
    checkRoundConditions,
    triggerC4Plant,
    triggerC4Defused,
    triggerC4Explosion,
    quickBuyFull,
    quickBuyEco
} from './combat-match/match-cycle.js';
import { updateBotAI } from './bot/bot-brain.js';
import {
    updateDesignatedRetriever,
    updateDesignatedDefuser,
    evaluateAdaptiveTStrategy,
    assignSquadTacticalOrders,
    updateCTRetakeMacro
} from './bot/bot-tactics.js';
import { renderGame, renderLobbyBackdrop, onCanvasContextRestored } from './display huv/game-render.js';
import {
    updateHUD,
    initHUDListeners,
    toggleBuyMenu,
    togglePauseMenu,
    returnToMainMenu,
    recordRoundEndAchievement,
    recordInstaDeleteEvent,
    cyclePracticeStreakTheme,
    cyclePracticeExpertTier
} from './display huv/game-ui.js';
import { emitBotFootstep } from './js-map-physics/map-finding.js';
import { syncEvolutionRoundState } from './bot/bot-evolution.js';
import {
    tryActivatePlayerApocalypseAbility,
    handlePlayerCycleApocalypseAbility,
    evaluateBotApocalypseAbility,
    applyBotAdrenalineBoost,
    updateApocalypseRuntime
} from './apocalypse-abilities.js';


/* ==========================================================================
   INPUT EVENT LISTENERS & SPECTATOR SYSTEM
   ========================================================================== */
window.addEventListener('keydown', (e) => {
    keys[e.code] = true;

    if (world.gameState === "PLAYING" && world.player) {
        if (!world.player.isDead) {
            if (['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8'].includes(e.code)) {
                cancelPlayerBombAction(world.player);
            }
            if (e.code === 'Digit1') world.player.selectSlot(1);
            if (e.code === 'Digit2') world.player.selectSlot(2);
            if (e.code === 'Digit3') world.player.selectSlot(3);
            if (e.code === 'Digit4') world.player.selectSlot(4);
            if (e.code === 'Digit5') world.player.selectSlot(5);
            if (e.code === 'Digit6') world.player.selectSlot(6);
            if (e.code === 'Digit7') world.player.selectSlot(7);
            if (e.code === 'Digit8') world.player.selectSlot(8);

            if (e.code === 'KeyQ' && world.player.previousSlot && world.player.previousSlot !== world.player.activeSlot) {
                cancelPlayerBombAction(world.player);
                world.player.selectSlot(world.player.previousSlot);
            }

            if (e.code === 'KeyG') {
                cancelPlayerBombAction(world.player);
                dropEquippedWeapon(world.player);
            }
            if (e.code === 'KeyB') toggleBuyMenu();
            if (e.code === 'KeyR') {
                cancelPlayerBombAction(world.player);
                startReload(world.player);
            }
            if (e.code === 'Space') {
                e.preventDefault();
                tryActivatePlayerApocalypseAbility();
            }
            if (e.code === 'KeyF') {
                handlePlayerCycleApocalypseAbility();
            }
        } else {
            if (e.code === 'Space' || e.code === 'KeyA' || e.code === 'KeyD') {
                cycleSpectatorTarget();
            }
        }
    }

    if (e.code === 'Tab') {
        e.preventDefault();
        document.getElementById('scoreboard')?.classList.remove('hidden');
    }
    if (e.code === 'Escape') {
        const achievementModal = document.getElementById('achievement-hall-modal');
        if (achievementModal && !achievementModal.classList.contains('hidden')) {
            achievementModal.classList.add('hidden');
            return;
        }

        const arsenalModal = document.getElementById('arsenal-modal');
        if (arsenalModal && !arsenalModal.classList.contains('hidden')) {
            arsenalModal.classList.add('hidden');
            return;
        }

        const buyMenu = document.getElementById('buy-menu');
        if (buyMenu && !buyMenu.classList.contains('hidden')) {
            buyMenu.classList.add('hidden');
            return;
        }

        if (world.gameState === "PLAYING" || world.gameState === "PAUSED") {
            togglePauseMenu();
        }
    }
});

window.addEventListener('keyup', (e) => {
    keys[e.code] = false;
    if (e.code === 'Tab') {
        document.getElementById('scoreboard')?.classList.add('hidden');
    }
});

let lastWheelSwitchTime = 0;

window.addEventListener('wheel', (e) => {
    if (e.deltaY === 0) return;

    const buyMenu = document.getElementById('buy-menu');
    if (buyMenu && !buyMenu.classList.contains('hidden')) return;

    if (world.gameState === "PLAYING" && world.player && !world.player.isDead) {
        const now = performance.now();
        if (now - lastWheelSwitchTime < 70) return;

        const p = world.player;
        const availableSlots = [];
        if (p.primaryKey) availableSlots.push(1);
        if (p.secondaryKey) availableSlots.push(2);
        availableSlots.push(3);
        if (p.hasHE) availableSlots.push(4);
        if (p.hasSmoke) availableSlots.push(5);
        if (p.hasC4) availableSlots.push(6);
        if (p.hasFlash || (p.flashCount || 0) > 0) availableSlots.push(7);
        if (p.hasMolotov) availableSlots.push(8);

        if (availableSlots.length <= 1) return;

        let currentIdx = availableSlots.indexOf(p.activeSlot);
        if (currentIdx === -1) currentIdx = 0;

        const step = e.deltaY > 0 ? 1 : -1;
        const prevSlot = p.activeSlot;

        // Skip automatically if any candidate slot is unavailable so rolling never stalls
        for (let tries = 0; tries < availableSlots.length; tries++) {
            currentIdx = (currentIdx + step + availableSlots.length) % availableSlots.length;
            const targetSlot = availableSlots[currentIdx];
            if (targetSlot === prevSlot) break;
            p.selectSlot(targetSlot);
            if (p.activeSlot !== prevSlot) {
                lastWheelSwitchTime = now;
                cancelPlayerBombAction(p);
                break;
            }
        }
    }
});

function syncMouseWorldCoordinates() {
    const safeZoom = (Number.isFinite(world.cameraZoom) && world.cameraZoom > 0.01) ? world.cameraZoom : 1.0;
    const safeCamX = Number.isFinite(world.cameraX) ? world.cameraX : 0;
    const safeCamY = Number.isFinite(world.cameraY) ? world.cameraY : 0;
    mouse.worldX = (mouse.x - screenWidth / 2) / safeZoom + screenWidth / 2 + safeCamX;
    mouse.worldY = (mouse.y - screenHeight / 2) / safeZoom + screenHeight / 2 + safeCamY;
}

window.addEventListener('mousemove', (e) => {
    if (canvas) {
        const rect = canvas.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
            mouse.x = (e.clientX - rect.left) * (screenWidth / rect.width);
            mouse.y = (e.clientY - rect.top) * (screenHeight / rect.height);
        }
    } else {
        mouse.x = e.clientX;
        mouse.y = e.clientY;
    }
    syncMouseWorldCoordinates();
});

const canvas = document.getElementById('gameCanvas');
const ctx = canvas ? canvas.getContext('2d') : null;
const radarCanvas = document.getElementById('radarCanvas');
const radarCtx = radarCanvas ? radarCanvas.getContext('2d') : null;
if (canvas) {
    canvas.addEventListener('contextlost', (e) => e.preventDefault());
    canvas.addEventListener('contextrestored', () => {
        onCanvasContextRestored();
        resizeCanvas();
    });
}
if (radarCanvas) {
    radarCanvas.addEventListener('contextlost', (e) => e.preventDefault());
    radarCanvas.addEventListener('contextrestored', () => resizeCanvas());
}

const LOGICAL_WIDTH = 1920;
const LOGICAL_HEIGHT = 1080;
let screenWidth = LOGICAL_WIDTH;
let screenHeight = LOGICAL_HEIGHT;

function resizeCanvas() {
    screenWidth = LOGICAL_WIDTH;
    screenHeight = LOGICAL_HEIGHT;
    if (canvas) {
        canvas.width = LOGICAL_WIDTH;
        canvas.height = LOGICAL_HEIGHT;

        const scale = Math.min(window.innerWidth / LOGICAL_WIDTH, window.innerHeight / LOGICAL_HEIGHT);
        canvas.style.width = `${Math.floor(LOGICAL_WIDTH * scale)}px`;
        canvas.style.height = `${Math.floor(LOGICAL_HEIGHT * scale)}px`;
    }
    if (radarCanvas) {
        radarCanvas.width = 160;
        radarCanvas.height = 160;
    }
}
window.addEventListener('resize', resizeCanvas);
resizeCanvas();

if (canvas) {
    canvas.addEventListener('mousedown', (e) => {
        if (world.gameState !== "PLAYING") return;
        audio.init();
        if (e.button === 0) {
            mouse.isDown = true;
            if (world.player && world.player.isDead) {
                cycleSpectatorTarget();
            }
        }
        if (e.button === 2) {
            mouse.isRightDown = true;
            if (world.player &&
                !world.player.isDead &&
                world.player.getEquippedKey() === "AWP" &&
                (world.player.equipTimer || 0) <= 0) {
                const nextLevel = ((world.player.scopeLevel || 0) + 1) % 4;
                world.player.scopeLevel = nextLevel;
                audio.playScopeZoom(nextLevel);
            }
        }
    });

    }

window.addEventListener('mouseup', (e) => {
    if (e.button === 0) mouse.isDown = false;
    if (e.button === 2) mouse.isRightDown = false;
});

window.addEventListener('blur', () => {
    mouse.isDown = false;
    mouse.isRightDown = false;
    for (const k in keys) keys[k] = false;
    document.getElementById('scoreboard')?.classList.add('hidden');
});

window.addEventListener('contextmenu', (e) => e.preventDefault());

function cancelPlayerBombAction(player) {
    if (!player) return;
    player.isDefusing = false;
    if (c4State.planter === player) {
        c4State.plantProgress = 0;
        c4State.planter = null;
    }
    if (c4State.designatedDefuser === player && c4State.isBeingDefused) {
        c4State.defuseProgress = 0;
        c4State.isBeingDefused = false;
        c4State.designatedDefuser = null;
    }
}

function cycleSpectatorTarget() {
    if (world.player && world.player.isDead && (world.gameTime - (world.playerDeathTime || -99)) < 3.6) {
        return;
    }
    const aliveTeammates = world.allCharacters.filter(e => e && !e.isDead && e.team === world.playerTeam);
    if (aliveTeammates.length > 0) {
        world.spectatorIndex = (world.spectatorIndex + 1) % aliveTeammates.length;
    }
}

/* ==========================================================================
   ACHIEVEMENT TELEMETRY (ROUND WIN TIMER & <1.0S 100-HP VISION DELETION)
   ========================================================================== */
const achievementTelemetryState = {
    lastMatchSeed: -1,
    lastRoundNumber: -1,
    lastPhase: "",
    combatElapsedSec: 0,
    prevCtScore: 0,
    prevTScore: 0,
    roundWinRecorded: false,
    wasPlayerAlive: false
};

function updateAchievementTelemetry(dt) {
    if (world.gameMode === "PRACTICE") return;

    // Reset per-round trackers when a new match, new round, or buy phase starts
    if (world.matchSeed !== achievementTelemetryState.lastMatchSeed ||
        matchState.roundNumber !== achievementTelemetryState.lastRoundNumber ||
        (matchState.roundPhase === "BUY_TIME" && achievementTelemetryState.lastPhase !== "BUY_TIME")) {
        achievementTelemetryState.lastMatchSeed = world.matchSeed;
        achievementTelemetryState.lastRoundNumber = matchState.roundNumber;
        achievementTelemetryState.combatElapsedSec = 0;
        achievementTelemetryState.prevCtScore = matchState.ctScore;
        achievementTelemetryState.prevTScore = matchState.tScore;
        achievementTelemetryState.roundWinRecorded = false;
        achievementTelemetryState.wasPlayerAlive = Boolean(world.player && !world.player.isDead);
        for (let i = 0; i < world.bots.length; i++) {
            if (world.bots[i]) world.bots[i]._spottedAt100HpTime = null;
        }
        window.dispatchEvent(new CustomEvent('cs:roundStart'));
    }
    achievementTelemetryState.lastPhase = matchState.roundPhase;

    if (matchState.roundPhase === "COMBAT") {
        achievementTelemetryState.combatElapsedSec += dt;
    }

    // Detect round score increment (covers eliminations, C4 explosion, defusal & time expiry)
    if (!achievementTelemetryState.roundWinRecorded &&
        (matchState.ctScore > achievementTelemetryState.prevCtScore ||
         matchState.tScore > achievementTelemetryState.prevTScore)) {
        const winningTeam = matchState.ctScore > achievementTelemetryState.prevCtScore ? "CT" : "T";
        achievementTelemetryState.roundWinRecorded = true;
        recordRoundEndAchievement(
            winningTeam,
            achievementTelemetryState.combatElapsedSec,
            matchState.roundTimer
        );
    }

    const player = world.player;
    if (!player) return;

    // Track enemy bots entering player's vision cone + LOS while player is at 100 HP
    if (!player.isDead && matchState.roundPhase === "COMBAT") {
        achievementTelemetryState.wasPlayerAlive = true;

        const isScopedAWP = player.isScoped && player.getEquippedKey() === "AWP";
        const scopeCfg = isScopedAWP ? getAWPScopeConfig(player.scopeLevel || 1) : null;
        const visionRange = scopeCfg ? scopeCfg.visionRange : FIXED_VISION_RANGE;
        const halfFov = scopeCfg ? scopeCfg.halfFov : FIXED_VISION_HALF_FOV;
        const playerInSmoke = isInsideSmoke(player.x, player.y);

        for (let i = 0; i < world.bots.length; i++) {
            const bot = world.bots[i];
            if (!bot || bot.isDead || bot.team === player.team) continue;

            const dist = Math.hypot(bot.x - player.x, bot.y - player.y);
            const angToBot = Math.atan2(bot.y - player.y, bot.x - player.x);
            const angleDiff = Math.abs(normalizeAngle(angToBot - player.angle));
            const inVision = !playerInSmoke &&
                !isInsideSmoke(bot.x, bot.y) &&
                dist <= visionRange &&
                angleDiff <= halfFov &&
                getLineOfSight(player.x, player.y, bot.x, bot.y);

            if (inVision) {
                if (player.health >= 100 && bot._spottedAt100HpTime === null) {
                    bot._spottedAt100HpTime = world.gameTime;
                }
            } else if (bot._spottedAt100HpTime !== null && (world.gameTime - bot._spottedAt100HpTime) > 1.0) {
                bot._spottedAt100HpTime = null;
            }
        }
    } else if (player.isDead && achievementTelemetryState.wasPlayerAlive) {
        achievementTelemetryState.wasPlayerAlive = false;

        if (matchState.roundPhase === "COMBAT") {
            const killer = player.lastHitBy;
            const wasInstaDeleted = Boolean(
                killer &&
                killer.isBot &&
                killer.team !== player.team &&
                killer._spottedAt100HpTime !== null &&
                (world.gameTime - killer._spottedAt100HpTime) <= 1.0
            );
            if (wasInstaDeleted) {
                recordInstaDeleteEvent();
            }
        }

        for (let i = 0; i < world.bots.length; i++) {
            if (world.bots[i]) world.bots[i]._spottedAt100HpTime = null;
        }
    }
}

/* ==========================================================================
   GAME LOOP & 60HZ UPDATE ACCUMULATOR
   ========================================================================== */
function updateGame(dt) {
    world.gameTime += dt;
    updateCharacterLists();
    updateAchievementTelemetry(dt);

    const allEntitiesForReload = [world.player, ...world.bots].filter(e => e && !e.isDead);
    allEntitiesForReload.forEach(char => {
        if (!char.isBot) {
            char.vx = (char.x - (char.prevX !== undefined ? char.prevX : char.x)) / dt;
            char.vy = (char.y - (char.prevY !== undefined ? char.prevY : char.y)) / dt;
            char.prevX = char.x;
            char.prevY = char.y;
            char.isMoving = Math.hypot(char.vx, char.vy) > 15;
        } else {
            char.vx = Number.isFinite(char.vx) ? char.vx : 0;
            char.vy = Number.isFinite(char.vy) ? char.vy : 0;
            char.isMoving = Math.hypot(char.vx, char.vy) > 25;
        }

        if (char.blindTimer > 0) char.blindTimer = Math.max(0, char.blindTimer - dt);
        if (char.tagTimer > 0) char.tagTimer = Math.max(0, char.tagTimer - dt);
        if (char.equipTimer > 0) char.equipTimer = Math.max(0, char.equipTimer - dt);

        const timeSinceLastShot = world.gameTime - (char.lastShotTime || 0);
        const isDeagle = char.getEquippedKey && char.getEquippedKey() === "DEAGLE";
        const TAP_COOLDOWN_WINDOW = isDeagle ? 1.0 : 0.55;

        if (timeSinceLastShot >= TAP_COOLDOWN_WINDOW) {
            char.shotsFired = 0;
            char.recoilBloom = 0;
            char.tapCount = 0;
            char.recoilHeat = 0;
        } else {
            const bloomDecayRate = isDeagle ? 0.18 : 1.15;
            char.recoilBloom = Math.max(0, char.recoilBloom - dt * bloomDecayRate);
        }

        if (char.isReloading) {
            char.reloadTimer -= dt;
            if (char.reloadTimer <= 0) {
                char.isReloading = false;
                char.reloadTimer = 0;
                char.shotsFired = 0;
                char.recoilBloom = 0;
                char.reloadCoverSpot = null;
                const key = char.getEquippedKey();
                const wep = char.getWeapon();
                if (wep && char.clips[key] !== undefined && char.reserves[key] !== undefined) {
                    const needed = wep.clip - char.clips[key];
                    const transfer = Math.min(needed, char.reserves[key]);
                    char.clips[key] += transfer;
                    char.reserves[key] -= transfer;
                }
            }
        }
    });

    for (let i = world.soundRipples.length - 1; i >= 0; i--) {
        const s = world.soundRipples[i];
        s.radius += 180 * dt;
        s.alpha -= 1.8 * dt;
        if (s.alpha <= 0) world.soundRipples.splice(i, 1);
    }

    world.recentAcousticEvents = world.recentAcousticEvents.filter(e => world.gameTime - e.time < 2.0);

    const roundElapsed = 115 - matchState.roundTimer;

    if (world.gameMode === "PRACTICE") {
        practiceState.timer = Math.max(0, practiceState.timer - dt);
        matchState.roundTimer = practiceState.timer;
        matchState.roundPhase = "COMBAT";

        if (practiceState.timer <= 0) {
            clearPendingRoundTimeout();
            returnToMainMenu();
            return;
        }

        if (world.player) {
            world.player.money = 16000;
            if (world.player.isDead) {
                world.player.respawnTimer = (world.player.respawnTimer || 0) - dt;
                if (world.player.respawnTimer <= 0) {
                    respawnPracticeCharacter(world.player, 0);
                }
            }
        }

        for (let i = 0; i < world.bots.length; i++) {
            const b = world.bots[i];
            if (!b) continue;
            b.money = 16000;
            if (b.isDead) {
                b.respawnTimer = (b.respawnTimer || 0) - dt;
                if (b.respawnTimer <= 0) {
                    respawnPracticeCharacter(b, i);
                }
            }
        }
        updateCharacterLists();

        // Wash total damage & DPS after 5 seconds without taking damage
        for (let i = 0; i < world.allCharacters.length; i++) {
            const c = world.allCharacters[i];
            if (c && c.practiceDmgTotal > 0 && (world.gameTime - c.practiceDmgLastHitTime) >= 5.0) {
                c.resetPracticeDamageMeter();
            }
        }

        if (world.corpses.length > 8) world.corpses.splice(0, world.corpses.length - 8);
        if (world.droppedWeapons.length > 20) world.droppedWeapons.splice(0, world.droppedWeapons.length - 20);
    } else {
        syncEvolutionRoundState();
        updateDesignatedRetriever();
        updateDesignatedDefuser();
        if (matchState.roundPhase === "COMBAT") {
            evaluateAdaptiveTStrategy();
            assignSquadTacticalOrders();
            updateCTRetakeMacro(dt);
        }
        if (matchState.roundPhase === "BUY_TIME") {
            matchState.freezeTimer -= dt;
            if (matchState.freezeTimer <= 0) {
                matchState.roundPhase = "COMBAT";
                audio.announce("Let's go");
            }
        } else if (matchState.roundPhase === "COMBAT") {
            checkRoundConditions();

            if (!c4State.isPlanted) {
                matchState.roundTimer -= dt;
                if (matchState.roundTimer <= 0) {
                    endRound("CT", "TARGET PROTECTED - TIME EXPIRED");
                }
            } else {
                c4State.timer -= dt;
                c4State.beepTimer += dt;

                const interval = c4State.timer > 20 ? 1.0 : (c4State.timer > 8 ? 0.5 : 0.2);
                if (c4State.beepTimer >= interval) {
                    audio.playC4Beep(c4State.timer < 8 ? 1.35 : (c4State.timer < 20 ? 1.15 : 1.0), c4State.plantX, c4State.plantY);
                    c4State.beepTimer = 0;
                    c4State.lastBeepTime = world.gameTime;
                }
                if (c4State.timer <= 0) {
                    triggerC4Explosion();
                }
            }
        }
    }

    const allAlive = world.allCharacters.filter(e => e && !e.isDead);
    if (world.gameMode === "PRACTICE" || roundElapsed > 2.0) {
        for (let i = 0; i < allAlive.length; i++) {
            for (let j = i + 1; j < allAlive.length; j++) {
                const a = allAlive[i];
                const b = allAlive[j];

                if (a.executePhase === "PLANT_LOCK" || b.executePhase === "PLANT_LOCK" || a.isDefusing || b.isDefusing) {
                    continue;
                }
                if (a.isHoldingSiteGuard && b.isHoldingSiteGuard) {
                    continue;
                }

                const dx = b.x - a.x;
                const dy = b.y - a.y;
                const dist = Math.hypot(dx, dy);
                const minDist = a.radius + b.radius + 2;

                if (dist < minDist && dist > 0.5) {
                    const totalOverlap = (minDist - dist) * 0.45;
                    const shareA = a.isHoldingSiteGuard ? 0.0 : (b.isHoldingSiteGuard ? 1.0 : 0.5);
                    const shareB = b.isHoldingSiteGuard ? 0.0 : (a.isHoldingSiteGuard ? 1.0 : 0.5);
                    const nx = dx / dist;
                    const ny = dy / dist;

                    const hasActiveFire = world.firePatches.length > 0;
                    const inFireA = (px, py) => hasActiveFire && world.firePatches.some(f => f.life > 0.35 && isPointInFire(px, py, f, a.radius + 14));
                    const inFireB = (px, py) => hasActiveFire && world.firePatches.some(f => f.life > 0.35 && isPointInFire(px, py, f, b.radius + 14));
                    if (shareA > 0 &&
                        !checkWallCollision(a.x - nx * totalOverlap * shareA, a.y - ny * totalOverlap * shareA, a.radius) &&
                        (inFireA(a.x, a.y) || !inFireA(a.x - nx * totalOverlap * shareA, a.y - ny * totalOverlap * shareA))) {
                        a.x -= nx * totalOverlap * shareA;
                        a.y -= ny * totalOverlap * shareA;
                    }
                    if (shareB > 0 &&
                        !checkWallCollision(b.x + nx * totalOverlap * shareB, b.y + ny * totalOverlap * shareB, b.radius) &&
                        (inFireB(b.x, b.y) || !inFireB(b.x + nx * totalOverlap * shareB, b.y + ny * totalOverlap * shareB))) {
                        b.x += nx * totalOverlap * shareB;
                        b.y += ny * totalOverlap * shareB;
                    }
                }
            }
        }
    }

    const player = world.player;
    if (player) {
        for (let i = world.hitmarkers.length - 1; i >= 0; i--) {
            world.hitmarkers[i].life -= dt;
            if (world.hitmarkers[i].life <= 0) world.hitmarkers.splice(i, 1);
        }

        if (player.isDead) {
            player.blindTimer = 0;
        } else {
            let moveX = 0;
            let moveY = 0;

            if (keys['KeyW']) moveY -= 1;
            if (keys['KeyS']) moveY += 1;
            if (keys['KeyA']) moveX -= 1;
            if (keys['KeyD']) moveX += 1;

            const isPlayerMoving = (moveX !== 0 || moveY !== 0);
            player.isSilentWalking = keys['ShiftLeft'] || keys['ShiftRight'];
            player.isCrouching = keys['ControlLeft'] || keys['KeyC'];
            player.isMoving = isPlayerMoving;

            if (isPlayerMoving) {
                const len = Math.hypot(moveX, moveY);
                const wep = player.getWeapon();
                let moveSpeed = 190 * wep.moveSpeedMult;
                if (player.isSilentWalking) moveSpeed *= 0.5;
                if (player.isScoped && player.getEquippedKey() === "AWP") {
                    moveSpeed *= getAWPScopeConfig(player.scopeLevel).moveSpeedMult;
                }
                const adrenalineActive = (player.adrenalineUntil || 0) > world.gameTime;
                if (adrenalineActive) {
                    moveSpeed *= (APOCALYPSE_ABILITY_META.ADRENALINE.speedMult || 1.50);
                }

                if (player.tagTimer > 0 && !adrenalineActive) {
                    const recoveryFactor = 1.0 - (player.tagTimer / 1.0);
                    const currentTagMult = player.tagSlowMult + (1.0 - player.tagSlowMult) * recoveryFactor;
                    moveSpeed *= currentTagMult;
                }
                const dx = (moveX / len) * moveSpeed * dt;
                const dy = (moveY / len) * moveSpeed * dt;

                if (!checkWallCollision(player.x + dx, player.y, player.radius)) player.x += dx;
                if (!checkWallCollision(player.x, player.y + dy, player.radius)) player.y += dy;
                emitBotFootstep(player, dt, moveSpeed);
            }

            // Keep camera and mouse world aim locked to the player's live step before firing
            if (getActiveFocus() === player) {
                let lookAheadX = 0;
                let lookAheadY = 0;
                if (player.isScoped && player.getEquippedKey() === "AWP") {
                    const pScopeCfg = getAWPScopeConfig(player.scopeLevel);
                    lookAheadX = (mouse.worldX - player.x) * pScopeCfg.lookAhead;
                    lookAheadY = (mouse.worldY - player.y) * pScopeCfg.lookAhead;
                }
                world.cameraX = (player.x + lookAheadX + world.cameraRecoilX) - screenWidth / 2;
                world.cameraY = (player.y + lookAheadY + world.cameraRecoilY) - screenHeight / 2;
            }
            syncMouseWorldCoordinates();

            player.angle = Math.atan2(mouse.worldY - player.y, mouse.worldX - player.x);

            const equippedWep = player.getWeapon();
            const isUsingUtility = equippedWep && equippedWep.category === "grenade" && (mouse.isDown || mouse.isRightDown);
            const isShooting = equippedWep && equippedWep.category !== "grenade" && equippedWep.category !== "c4" && mouse.isDown;
            const isBombActionInterrupted = isPlayerMoving || isShooting || isUsingUtility;

            if (isBombActionInterrupted) {
                cancelPlayerBombAction(player);
            }

            if (matchState.roundPhase === "COMBAT" && (mouse.isDown || mouse.isRightDown) && (player.equipTimer || 0) <= 0) {
                performAttack(player, mouse.worldX, mouse.worldY, mouse.isRightDown);
            }

            if (keys['KeyE'] && !isBombActionInterrupted) {
                if (player.team === "T" && player.hasC4) {
                    const inA = isStrictlyInsideSite(player.x, player.y, MAP.siteA);
                    const inB = isStrictlyInsideSite(player.x, player.y, MAP.siteB);
                    if (inA || inB) {
                        if (c4State.planter !== player) {
                            audio.playPlantStartAudio(player.x, player.y);
                        }
                        c4State.plantProgress += dt / 3.2;
                        c4State.planter = player;
                        if (c4State.plantProgress >= 1.0) {
                            triggerC4Plant(player, inA ? 'A' : 'B');
                        }
                    } else if (c4State.planter === player) {
                        cancelPlayerBombAction(player);
                    }
                } else if (player.team === "CT" && c4State.isPlanted) {
                    const distToC4 = Math.hypot(c4State.plantX - player.x, c4State.plantY - player.y);
                    if (distToC4 <= C4_DEFUSE_RANGE && getMapLineOfSight(player.x, player.y, c4State.plantX, c4State.plantY)) {
                        if (!c4State.isBeingDefused) {
                            audio.playDefuseStartAudio();
                            c4State.lastDefuseSoundTime = world.gameTime;
                        }
                        player.isDefusing = true;
                        c4State.designatedDefuser = player;
                        c4State.isBeingDefused = true;
                        const defuseTime = player.hasDefuseKit ? 5.0 : 10.0;
                        c4State.defuseProgress += dt / defuseTime;
                        if (c4State.defuseProgress >= 1.0) {
                            triggerC4Defused();
                        }
                    } else if (c4State.designatedDefuser === player) {
                        cancelPlayerBombAction(player);
                    }
                }
            } else {
                cancelPlayerBombAction(player);
            }

            if (player.team === "T" && c4State.isDropped) {
                const dist = Math.hypot(c4State.dropX - player.x, c4State.dropY - player.y);
                if (dist < 40) {
                    c4State.isDropped = false;
                    player.hasC4 = true;
                    c4State.carrier = player;
                    audio.announce("Got the bomb", "T");
                    showAnnouncerBanner("C4 RECOVERED", "YOU RECOVERED THE C4 BOMB!", "T");
                }
            }
        }
    }

    const activeCameraTarget = getActiveFocus();
    const isFocusAWPScoped = activeCameraTarget && !activeCameraTarget.isDead && activeCameraTarget.isScoped && activeCameraTarget.getEquippedKey() === "AWP";
    const activeScopeCfg = isFocusAWPScoped ? getAWPScopeConfig(activeCameraTarget.scopeLevel || 1) : null;
    const rawTargetZoom = activeScopeCfg ? activeScopeCfg.cameraZoom : 1.0;
    const targetZoom = (Number.isFinite(rawTargetZoom) && rawTargetZoom > 0.05) ? rawTargetZoom : 1.0;
    if (!Number.isFinite(world.cameraZoom) || world.cameraZoom <= 0.05) {
        world.cameraZoom = 1.0;
    }
    world.cameraZoom += (targetZoom - world.cameraZoom) * 8 * dt;

    syncMouseWorldCoordinates();

    // Update Bots (with 天啟 evolutionary ability evaluation & +150% Adrenaline speed boost)
    world.bots.forEach(bot => {
        const preX = bot.x;
        const preY = bot.y;
        updateBotAI(bot, dt);
        evaluateBotApocalypseAbility(bot, dt);
        applyBotAdrenalineBoost(bot, preX, preY);
    });
    updateApocalypseRuntime(dt);

    // Cut any active footstep sound the instant a character stops moving, shift-walks, or dies
    for (let i = 0; i < world.allCharacters.length; i++) {
        const ch = world.allCharacters[i];
        if (!ch) continue;
        if (ch.isDead || !ch.isMoving || ch.isSilentWalking || matchState.roundPhase === "BUY_TIME") {
            audio.stopFootstep(ch);
        }
    }

    if (c4State.isPlanted) {
        const playerIsDefusing = player && !player.isDead && player.team === "CT" &&
            !player.isMoving && keys['KeyE'] && Math.hypot(c4State.plantX - player.x, c4State.plantY - player.y) <= C4_DEFUSE_RANGE &&
            getMapLineOfSight(player.x, player.y, c4State.plantX, c4State.plantY);
        const botIsDefusing = world.livingCT.some(b => b.isBot && b.isDefusing);


        if (!playerIsDefusing && !botIsDefusing) {
            c4State.isBeingDefused = false;
            c4State.defuseProgress = 0;
            const dBot = c4State.designatedDefuser;
            const isHoldingFakeBait = dBot && dBot.isBot && !dBot.isDead &&
                ((dBot.fakeDefuseBaitUntil && world.gameTime < dBot.fakeDefuseBaitUntil) ||
                 (dBot.startedFakeSequence && (dBot.fakeDefusesRemaining || 0) > 0));
            if (!isHoldingFakeBait) {
                c4State.designatedDefuser = null;
            }
        }
    }

    // Dropped Weapon Pickups
    for (let i = world.droppedWeapons.length - 1; i >= 0; i--) {
        const item = world.droppedWeapons[i];
        const aliveList = allEntitiesForReload;

        for (const char of aliveList) {
            const dist = Math.hypot(char.x - item.x, char.y - item.y);
            if (dist < 35) {
                const wepInfo = WEAPONS[item.key];
                if (!wepInfo) continue;

                if (wepInfo.slot === 1 && !char.primaryKey) {
                    char.primaryKey = item.key;
                    char.clips[item.key] = item.clip;
                    char.reserves[item.key] = item.reserve !== undefined ? item.reserve : wepInfo.maxReserve;
                    if (!char.activeWeaponSkins) char.activeWeaponSkins = {};
                    if (item.skin) char.activeWeaponSkins[item.key] = item.skin;
                    else delete char.activeWeaponSkins[item.key];
                    if (char === player && char.activeSlot !== 1) char.selectSlot(1);
                    world.droppedWeapons.splice(i, 1);
                    break;
                } else if (wepInfo.slot === 2 && !char.secondaryKey) {
                    char.secondaryKey = item.key;
                    char.clips[item.key] = item.clip;
                    char.reserves[item.key] = item.reserve !== undefined ? item.reserve : wepInfo.maxReserve;
                    if (!char.activeWeaponSkins) char.activeWeaponSkins = {};
                    if (item.skin) char.activeWeaponSkins[item.key] = item.skin;
                    else delete char.activeWeaponSkins[item.key];
                    world.droppedWeapons.splice(i, 1);
                    break;
                } else if (item.key === "HEGRENADE" && !char.hasHE) {
                    char.hasHE = true;
                    world.droppedWeapons.splice(i, 1);
                    break;
                } else if (item.key === "SMOKE" && !char.hasSmoke) {
                    char.hasSmoke = true;
                    world.droppedWeapons.splice(i, 1);
                    break;
                } else if (item.key === "FLASH" && (char.flashCount || 0) < 2) {
                    char.flashCount = (char.flashCount || 0) + 1;
                    world.droppedWeapons.splice(i, 1);
                    break;
                } else if (item.key === "MOLOTOV" && !char.hasMolotov) {
                    char.hasMolotov = true;
                    world.droppedWeapons.splice(i, 1);
                    break;
                }
            }
        }
    }

    updateBullets(dt);
    updateGrenades(dt);

    for (let i = world.particles.length - 1; i >= 0; i--) {
        const p = world.particles[i];
        p.life -= dt;
        const nextX = p.x + p.vx * dt;
        const nextY = p.y + p.vy * dt;

        if (!p.isSmoke && !p.isDust && checkWallCollision(nextX, nextY, Math.max(2, (p.size || 3) * 0.5))) {
            world.particles.splice(i, 1);
            continue;
        }
        p.x = nextX;
        p.y = nextY;

        if (p.isSmoke || p.isDust) {
            p.size += dt * 3.5;
            const alpha = Math.max(0, (p.life / p.maxLife) * (p.isSmoke ? 0.35 : 0.55));
            p.color = p.isSmoke ? `rgba(220, 225, 230, ${alpha.toFixed(2)})` : `rgba(180, 170, 150, ${alpha.toFixed(2)})`;
        }

        if (p.life <= 0) world.particles.splice(i, 1);
    }

    if (world.particles.length > 120) world.particles.splice(0, world.particles.length - 120);
    if (world.decals.length > 40) world.decals.splice(0, world.decals.length - 40);
    if (world.soundRipples.length > 40) world.soundRipples.splice(0, world.soundRipples.length - 20);

    if (!Number.isFinite(world.cameraShake)) world.cameraShake = 0;
    if (world.cameraShake > 0) world.cameraShake = Math.max(0, world.cameraShake - dt * 40);

    if (!Number.isFinite(world.cameraRecoilX)) world.cameraRecoilX = 0;
    if (!Number.isFinite(world.cameraRecoilY)) world.cameraRecoilY = 0;
    world.cameraRecoilX += (0 - world.cameraRecoilX) * Math.min(1.0, dt * 18);
    world.cameraRecoilY += (0 - world.cameraRecoilY) * Math.min(1.0, dt * 18);

    if (activeCameraTarget) {
        let lookAheadX = 0;
        let lookAheadY = 0;
        if (player && !player.isDead && player.isScoped && player.getEquippedKey() === "AWP") {
            const pScopeCfg = getAWPScopeConfig(player.scopeLevel);
            lookAheadX = (mouse.worldX - player.x) * pScopeCfg.lookAhead;
            lookAheadY = (mouse.worldY - player.y) * pScopeCfg.lookAhead;
        }
        world.cameraX = (activeCameraTarget.x + lookAheadX + world.cameraRecoilX) - screenWidth / 2 + (rnd() - 0.5) * world.cameraShake;
        world.cameraY = (activeCameraTarget.y + lookAheadY + world.cameraRecoilY) - screenHeight / 2 + (rnd() - 0.5) * world.cameraShake;
    }
    syncMouseWorldCoordinates();
}

function renderWeaponEquipIndicator(ctx) {
    if (!ctx || !world.player || world.player.isDead) return;
    const rem = world.player.equipTimer || 0;
    const dur = world.player.equipDuration || 0;
    if (rem <= 0 || dur <= 0) return;

    const rawProgress = Math.max(0, Math.min(1, 1 - (rem / dur)));
    // Smooth cubic ease-out so crosshair ticks glide inward and snap crisp at 100%
    const eased = 1 - Math.pow(1 - rawProgress, 3);

    const cx = mouse.x;
    const cy = mouse.y;
    const ringRadius = 15;
    const outerGap = 18 - eased * 12;
    const tickLen = 5;

    ctx.save();

    // Subtle background track ring
    ctx.beginPath();
    ctx.arc(cx, cy, ringRadius, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Smooth amber-to-white deploy progress arc
    const startAng = -Math.PI / 2;
    const endAng = startAng + (Math.PI * 2 * eased);
    ctx.beginPath();
    ctx.arc(cx, cy, ringRadius, startAng, endAng);
    ctx.strokeStyle = eased > 0.85 ? 'rgba(255, 255, 255, 0.85)' : 'rgba(251, 191, 36, 0.80)';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Contracting CS-style crosshair deploy ticks
    ctx.strokeStyle = `rgba(255, 255, 255, ${(0.35 + eased * 0.55).toFixed(2)})`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(cx - outerGap - tickLen, cy);
    ctx.lineTo(cx - outerGap, cy);
    ctx.moveTo(cx + outerGap, cy);
    ctx.lineTo(cx + outerGap + tickLen, cy);
    ctx.moveTo(cx, cy - outerGap - tickLen);
    ctx.lineTo(cx, cy - outerGap);
    ctx.moveTo(cx, cy + outerGap);
    ctx.lineTo(cx, cy + outerGap + tickLen);
    ctx.stroke();

    ctx.restore();
}

const FIXED_DT = 1 / 60;
let accumulator = 0;
let lastFrameTime = performance.now();
let lastHUDUpdate = 0;

function gameLoop(currentTime) {
    let frameTime = (currentTime - lastFrameTime) / 1000;
    if (frameTime > 0.05) frameTime = 0.05;
    lastFrameTime = currentTime;

    if (world.gameState === "PLAYING") {
        accumulator += frameTime;
        let subSteps = 0;
        while (accumulator >= FIXED_DT && subSteps < 3) {
            try {
                updateGame(FIXED_DT);
            } catch (frameErr) {
                console.error("Frame update caught:", frameErr);
            }
            accumulator -= FIXED_DT;
            subSteps++;
        }

        if (currentTime - lastHUDUpdate > 66) {
            lastHUDUpdate = currentTime;
            updateHUD();
        }

        try {
            renderGame(ctx, radarCtx, screenWidth, screenHeight);
            renderWeaponEquipIndicator(ctx);
        } catch (renderErr) {
            console.error("Render frame caught:", renderErr);
        }
    } else if (world.gameState === "PAUSED" || world.gameState === "GAMEOVER") {
        try {
            renderGame(ctx, radarCtx, screenWidth, screenHeight);
        } catch (renderErr) {}
    } else if (world.gameState === "START") {
        try {
            renderLobbyBackdrop(ctx, screenWidth, screenHeight, currentTime);
        } catch (renderErr) {}
    }

    requestAnimationFrame(gameLoop);
}

window.addEventListener('cs:resumeLoop', () => {
    lastFrameTime = performance.now();
});

/* ==========================================================================
   DOM INITIALIZATION & BUTTON BINDINGS
   ========================================================================== */
function initGame() {
    initHUDListeners();
    audio.preloadGunSounds('./');
    audio.preloadKillSounds('./');
    audio.preloadPlayerFeedbackSounds('./');
    audio.preloadSfxAssets('./');
    audio.startLobbyMusic(500);
    const btnCT = document.getElementById('btn-select-ct');
    const btnT = document.getElementById('btn-select-t');
    const btnRestart = document.getElementById('btn-restart');
    const btnPresetFull = document.getElementById('btn-preset-full');
    const btnPresetEco = document.getElementById('btn-preset-eco');
    const btnCloseBuy = document.getElementById('btn-close-buy');

    let selectedLobbyTeam = "CT";
    let selectedLobbyMode = "MATCH"; // "MATCH" | "PRACTICE"

    const btnModeMatch = document.getElementById('btn-mode-match');
    const btnModePractice = document.getElementById('btn-mode-practice');
    const btnStartMatch = document.getElementById('btn-start-match');
    const lobbyTeamLabel = document.getElementById('lobby-selected-team-label');
    const lobbyStageTeamBadge = document.getElementById('lobby-stage-team-badge');
    const lobbyModeSummary = document.getElementById('lobby-mode-summary');
    const lobbyStageSubtitle = document.getElementById('lobby-stage-subtitle');

    const syncLobbySelectionUI = () => {
        const isCT = selectedLobbyTeam === "CT";
        const isPractice = selectedLobbyMode === "PRACTICE";

        if (btnCT) {
            btnCT.className = isCT
                ? "p-3 rounded-xl border-2 border-blue-400 bg-blue-600/40 text-white text-left shadow-[0_0_16px_rgba(59,130,246,0.5)] transition-all cursor-pointer"
                : "p-3 rounded-xl border border-blue-500/25 bg-black/55 hover:border-blue-400/70 text-gray-400 hover:text-blue-200 text-left transition-all cursor-pointer";
        }
        if (btnT) {
            btnT.className = !isCT
                ? "p-3 rounded-xl border-2 border-red-400 bg-red-600/40 text-white text-left shadow-[0_0_16px_rgba(239,68,68,0.5)] transition-all cursor-pointer"
                : "p-3 rounded-xl border border-red-500/25 bg-black/55 hover:border-red-400/70 text-gray-400 hover:text-red-200 text-left transition-all cursor-pointer";
        }
        if (lobbyTeamLabel) {
            lobbyTeamLabel.textContent = isCT ? "CT SELECTED" : "T SELECTED";
            lobbyTeamLabel.className = isCT
                ? "text-[10px] font-mono font-black text-blue-300"
                : "text-[10px] font-mono font-black text-red-300";
        }
        if (lobbyStageTeamBadge) {
            lobbyStageTeamBadge.textContent = isCT ? "SIDE: COUNTER-TERRORIST" : "SIDE: TERRORIST";
            lobbyStageTeamBadge.className = isCT
                ? "absolute top-3 right-3 px-2.5 py-1 rounded bg-blue-950/75 border border-blue-400/60 text-[10px] font-mono font-bold text-blue-200"
                : "absolute top-3 right-3 px-2.5 py-1 rounded bg-red-950/75 border border-red-400/60 text-[10px] font-mono font-bold text-red-200";
        }

        if (btnModeMatch) {
            btnModeMatch.className = !isPractice
                ? "py-2 px-3 rounded-lg border-2 border-amber-400 bg-amber-500/20 text-amber-200 text-left transition-all cursor-pointer shadow"
                : "py-2 px-3 rounded-lg border border-amber-500/30 bg-black/60 hover:border-amber-400 text-gray-300 text-left transition-all cursor-pointer";
        }
        if (btnModePractice) {
            btnModePractice.className = isPractice
                ? "py-2 px-3 rounded-lg border-2 border-emerald-400 bg-emerald-500/20 text-emerald-200 text-left transition-all cursor-pointer shadow"
                : "py-2 px-3 rounded-lg border border-emerald-500/35 bg-black/60 hover:border-emerald-400 text-gray-300 text-left transition-all cursor-pointer";
        }
        if (lobbyModeSummary) {
            lobbyModeSummary.textContent = isPractice
                ? "PRACTICE TDM • 30:00 • INFINITE MONEY"
                : "5v5 BOMB DEFUSAL • FIRST TO 16";
        }
        if (lobbyStageSubtitle) {
            lobbyStageSubtitle.textContent = isPractice
                ? "SANDBOX PRACTICE TDM • LIVE BOT CONTROLS"
                : "TACTICAL BOMB DEFUSAL • 5v5";
        }

        if (btnStartMatch) {
            btnStartMatch.textContent = isPractice
                ? `▶ 開始練習 (${selectedLobbyTeam})`
                : `▶ 開始遊戲 (${selectedLobbyTeam})`;
            btnStartMatch.className = isPractice
                ? "w-full py-3.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black font-black text-sm tracking-[0.18em] uppercase shadow-lg transition-all transform hover:scale-[1.02] cursor-pointer"
                : (isCT
                    ? "w-full py-3.5 rounded-xl bg-blue-500 hover:bg-blue-400 text-white font-black text-sm tracking-[0.18em] uppercase shadow-lg transition-all transform hover:scale-[1.02] cursor-pointer"
                    : "w-full py-3.5 rounded-xl bg-red-500 hover:bg-red-400 text-white font-black text-sm tracking-[0.18em] uppercase shadow-lg transition-all transform hover:scale-[1.02] cursor-pointer");
        }
    };

    if (btnCT) {
        btnCT.addEventListener('click', () => {
            selectedLobbyTeam = "CT";
            syncLobbySelectionUI();
        });
    }
    if (btnT) {
        btnT.addEventListener('click', () => {
            selectedLobbyTeam = "T";
            syncLobbySelectionUI();
        });
    }
    if (btnModeMatch) {
        btnModeMatch.addEventListener('click', () => {
            selectedLobbyMode = "MATCH";
            syncLobbySelectionUI();
        });
    }
    if (btnModePractice) {
        btnModePractice.addEventListener('click', () => {
            selectedLobbyMode = "PRACTICE";
            syncLobbySelectionUI();
        });
    }
    if (btnStartMatch) {
        btnStartMatch.addEventListener('click', () => {
            try { audio.init(); } catch (e) { console.warn(e); }
            if (selectedLobbyMode === "PRACTICE") startPracticeMatch(selectedLobbyTeam);
            else startNewMatch(selectedLobbyTeam);
        });
    }
    syncLobbySelectionUI();

    const bindPracticeToggle = (id, handler) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.addEventListener('click', () => {
            handler();
            el.blur();
            updateHUD();
        });
    };

    bindPracticeToggle('btn-practice-player-immune', () => {
        practiceState.playerImmune = !practiceState.playerImmune;
    });
    bindPracticeToggle('btn-practice-bots-immune', () => {
        practiceState.botsImmune = !practiceState.botsImmune;
    });
    bindPracticeToggle('btn-practice-bots-freeze', () => {
        practiceState.botsFrozen = !practiceState.botsFrozen;
    });
    bindPracticeToggle('btn-practice-switch-team', () => {
        switchPracticeTeam();
    });
    bindPracticeToggle('btn-practice-dps-toggle', () => {
        practiceState.showDamageMeter = !practiceState.showDamageMeter;
    });
    bindPracticeToggle('btn-practice-streak-theme', () => {
        cyclePracticeStreakTheme();
    });
    bindPracticeToggle('btn-practice-expert-tier', () => {
        cyclePracticeExpertTier();
    });
    if (btnRestart) {
        btnRestart.addEventListener('click', () => {
            try { audio.init(); } catch (e) { console.warn(e); }
            if (world.gameMode === "PRACTICE") startPracticeMatch(world.playerTeam);
            else startNewMatch(world.playerTeam);
        });
    }

    if (btnPresetFull) {
        btnPresetFull.addEventListener('click', () => {
            quickBuyFull();
        });
    }

    if (btnPresetEco) {
        btnPresetEco.addEventListener('click', () => {
            quickBuyEco();
        });
    }

    if (btnCloseBuy) {
        btnCloseBuy.addEventListener('click', () => {
            toggleBuyMenu();
        });
    }

    const btnPauseResume = document.getElementById('btn-pause-resume');
    const btnPauseRestart = document.getElementById('btn-pause-restart');
    const btnPauseMainMenu = document.getElementById('btn-pause-main-menu');
    const btnGameOverMenu = document.getElementById('btn-gameover-menu');

    const sliderMaster = document.getElementById('pause-vol-master');
    const sliderSfx = document.getElementById('pause-vol-sfx');
    const sliderRadio = document.getElementById('pause-vol-radio');
    const valMaster = document.getElementById('pause-vol-master-val');
    const valSfx = document.getElementById('pause-vol-sfx-val');
    const valRadio = document.getElementById('pause-vol-radio-val');
    const btnPauseMute = document.getElementById('btn-pause-mute');

    const syncPauseVolumeUI = () => {
        const mPct = Math.round((audio.masterVolume ?? 1) * 100);
        const sPct = Math.round((audio.sfxVolume ?? 1) * 100);
        const rPct = Math.round((audio.radioVolume ?? 1) * 100);
        if (sliderMaster) sliderMaster.value = String(mPct);
        if (sliderSfx) sliderSfx.value = String(sPct);
        if (sliderRadio) sliderRadio.value = String(rPct);
        if (valMaster) valMaster.textContent = audio.muted ? 'MUTED' : `${mPct}%`;
        if (valSfx) valSfx.textContent = audio.muted ? 'MUTED' : `${sPct}%`;
        if (valRadio) valRadio.textContent = audio.muted ? 'MUTED' : `${rPct}%`;
        if (btnPauseMute) {
            btnPauseMute.textContent = audio.muted ? '🔇 UNMUTE' : '🔊 MUTE ALL';
            btnPauseMute.className = audio.muted
                ? 'px-2 py-0.5 rounded border border-red-400 bg-red-950/80 text-[10px] font-black text-red-300 transition-all cursor-pointer'
                : 'px-2 py-0.5 rounded border border-amber-500/40 bg-black/70 hover:border-amber-300 text-[10px] font-black text-amber-300 transition-all cursor-pointer';
        }
    };

    const bindVolSlider = (el, key, playPreview = false) => {
        if (!el) return;
        el.addEventListener('input', () => {
            const v = Math.max(0, Math.min(1, Number(el.value) / 100));
            audio.setVolumes({ [key]: v, muted: v > 0 ? false : audio.muted });
            syncPauseVolumeUI();
        });
        el.addEventListener('change', () => {
            if (playPreview) {
                try {
                    audio.init();
                    audio.playHitTick();
                } catch (_) {}
            }
            el.blur();
        });
    };

    bindVolSlider(sliderMaster, 'master', true);
    bindVolSlider(sliderSfx, 'sfx', true);
    bindVolSlider(sliderRadio, 'radio', false);

    if (btnPauseMute) {
        btnPauseMute.addEventListener('click', () => {
            audio.setVolumes({ muted: !audio.muted });
            syncPauseVolumeUI();
            btnPauseMute.blur();
        });
    }
    syncPauseVolumeUI();

    if (btnPauseResume) {
        btnPauseResume.addEventListener('click', () => {
            btnPauseResume.blur();
            togglePauseMenu(false);
        });
    }

    if (btnPauseRestart) {
        btnPauseRestart.addEventListener('click', () => {
            togglePauseMenu(false);
            if (world.gameMode === "PRACTICE") startPracticeMatch(world.playerTeam);
            else startNewMatch(world.playerTeam);
        });
    }

    if (btnPauseMainMenu) {
        btnPauseMainMenu.addEventListener('click', () => {
            clearPendingRoundTimeout();
            returnToMainMenu();
        });
    }

    if (btnGameOverMenu) {
        btnGameOverMenu.addEventListener('click', () => {
            clearPendingRoundTimeout();
            returnToMainMenu();
        });
    }

    requestAnimationFrame(gameLoop);
}

if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', initGame);
} else {
    initGame();
}
