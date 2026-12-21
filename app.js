(() => {
  'use strict';

  /* ==========================================================================
   * Configuration & Physics Constants
   * ========================================================================== */

  const CHANNEL_NAME = 'portaltab-sync';
  const HEARTBEAT_INTERVAL_MS = 140;
  const TELEMETRY_INTERVAL_MS = 66; // ~15Hz lightweight ball position sync for mini-radar
  const PEER_TIMEOUT_MS = 1200;
  const STARTUP_DISCOVERY_MS = 280;

  const PORTAL_GAP_TOLERANCE_PX = 140;
  const MIN_PORTAL_OVERLAP_PX = 56;
  const HANDOFF_COOLDOWN_MS = 180;
  const HANDOFF_ACK_TIMEOUT_MS = 450;
  const MAX_TRACKED_TRANSFERS = 96;

  const MAX_BALLS = 5;
  const BALL_RADIUS = 18;
  const GRAVITY_ZERO = 0;
  const GRAVITY_EARTH = 980; // px/s^2
  const RESTITUTION = 0.88;
  const AIR_DRAG_ZERO_G = 0.9992;
  const AIR_DRAG_EARTH = 0.997;
  const FLOOR_FRICTION_60FPS = 0.985;
  const MAX_SPEED = 2400; // px/s safety cap against tunneling
  const MAX_DT = 0.05;    // 50ms delta-time clamp
  const SLINGSHOT_GAIN = 4.6;
  const MIN_LAUNCH_PULL = 6;
  const TRAIL_MAX_POINTS = 26;

  const BUMPER_RADIUS = 38;
  const BUMPER_BOOST = 1.07;

  const OPPOSITE_EDGE = {
    left: 'right',
    right: 'left',
    top: 'bottom',
    bottom: 'top'
  };

  /* ==========================================================================
   * Identity & BroadcastChannel Setup
   * ========================================================================== */

  function generateId() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      const v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  const TAB_ID = generateId();
  const SHORT_ID = TAB_ID.slice(0, 8).toUpperCase();
  const channel = new BroadcastChannel(CHANNEL_NAME);

  /* ==========================================================================
   * Window Geometry Contract (exact coordinate mapping)
   * ========================================================================== */

  function getWindowBounds(id) {
    const chromeOffsetX = (window.outerWidth - window.innerWidth) / 2;
    const chromeOffsetY = window.outerHeight - window.innerHeight;
    return {
      id,
      x: window.screenX + chromeOffsetX,
      y: window.screenY + chromeOffsetY,
      width: window.innerWidth,
      height: window.innerHeight,
      timestamp: Date.now()
    };
  }

  /* ==========================================================================
   * DOM References
   * ========================================================================== */

  const canvas = document.getElementById('scene');
  const ctx = canvas.getContext('2d');

  const edgeEls = {
    left: document.getElementById('edge-left'),
    right: document.getElementById('edge-right'),
    top: document.getElementById('edge-top'),
    bottom: document.getElementById('edge-bottom')
  };

  const edgeGlowEls = {
    left: edgeEls.left.querySelector('.portal-edge__glow'),
    right: edgeEls.right.querySelector('.portal-edge__glow'),
    top: edgeEls.top.querySelector('.portal-edge__glow'),
    bottom: edgeEls.bottom.querySelector('.portal-edge__glow')
  };

  const hudWinId = document.getElementById('hud-win-id');
  const hudPeerDot = document.getElementById('hud-peer-dot');
  const hudPeerStatus = document.getElementById('hud-peer-status');
  const hudPortalSide = document.getElementById('hud-portal-side');
  const hudBallStatus = document.getElementById('hud-ball-status');

  const btnSpawn = document.getElementById('btn-spawn');
  const btnAddBall = document.getElementById('btn-add-ball');
  const labelAddBall = document.getElementById('label-add-ball');
  const btnGravity = document.getElementById('btn-gravity');
  const labelGravity = document.getElementById('label-gravity');
  const btnVertical = document.getElementById('btn-vertical');
  const btnBumper = document.getElementById('btn-bumper');
  const btnSound = document.getElementById('btn-sound');
  const labelSound = document.getElementById('label-sound');
  const btnOpenPeer = document.getElementById('btn-open-peer');

  const popupNotice = document.getElementById('popup-notice');
  const hintBar = document.getElementById('hint-bar');
  const radarSvg = document.getElementById('radar-svg');
  const radarCount = document.getElementById('radar-count');

  hudWinId.textContent = SHORT_ID;

  /* ==========================================================================
   * Simulation State
   * ========================================================================== */

  let viewportW = window.innerWidth;
  let viewportH = window.innerHeight;
  let dpr = Math.max(window.devicePixelRatio || 1, 1);

  let localBounds = getWindowBounds(TAB_ID);
  let lastBoundsKey = '';

  /** @type {Map<string, object>} */
  const peers = new Map();

  /** @type {Map<string, Array<{id: string, globalX: number, globalY: number, speed: number}>>} */
  const remoteBallTelemetry = new Map();

  /** @type {{ left: object|null, right: object|null, top: object|null, bottom: object|null }} */
  let activePortals = { left: null, right: null, top: null, bottom: null };

  // Feature toggles
  let verticalPortalEnabled = false;
  let gravityMode = 'zero'; // 'zero' | 'earth'
  let bumperEnabled = false;
  let soundEnabled = false;

  /**
   * Authoritative local balls owned by this window (0..MAX_BALLS).
   * @type {Array<object>}
   */
  let balls = [];
  let ballSeq = 0;
  let highestSeenSeq = 0;
  let lastClaimSeq = 0;

  // Anti-duplication handoff guard state
  /** @type {Map<string, object>} */
  const pendingHandoffs = new Map();
  const processedTransferIds = new Set();
  const processedTransferQueue = [];
  const cancelledTransferIds = new Set();
  const cancelledTransferQueue = [];

  // Visual effects
  const ripples = [];
  const sparks = [];
  const ambientPortalSparks = [];
  const edgeFlashUntil = { left: 0, right: 0, top: 0, bottom: 0 };
  const edgeFlashTimers = { left: null, right: null, top: null, bottom: null };
  let bumperHitPulse = 0;

  // Reduced-motion preference (pulses, sparks, waves, shake & squash only; physics unchanged)
  const reducedMotionQuery = typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : null;
  let prefersReducedMotion = Boolean(reducedMotionQuery && reducedMotionQuery.matches);
  function onReducedMotionChange(e) {
    prefersReducedMotion = e.matches;
    if (prefersReducedMotion) {
      ambientPortalSparks.length = 0;
      sparks.length = 0;
      ripples.length = 0;
      bumperHitPulse = 0;
      for (const edge of ['left', 'right', 'top', 'bottom']) {
        edgeEls[edge].classList.remove('is-flashing');
      }
    }
  }
  if (reducedMotionQuery) {
    reducedMotionQuery.addEventListener('change', onReducedMotionChange);
  }

  // Slingshot interaction state
  const drag = {
    active: false,
    pointerId: null,
    targetBallId: null,
    anchorX: 0,
    anchorY: 0,
    currentX: 0,
    currentY: 0,
    capturedBall: false
  };

  let lastFrameTime = performance.now();
  let lastHeartbeatSent = 0;
  let lastTelemetrySent = 0;
  let lastHudUpdate = 0;
  let lastRadarUpdate = 0;
  let noticeTimer = null;
  let rafId = null;
  let startupDiscoveryTimer = null;
  let pausedForBfcache = false;

  // Lazy Web Audio API state (created strictly on user gesture)
  let audioCtx = null;
  let lastBounceSoundAt = 0;

  /* ==========================================================================
   * Helper Utilities & Color Interpolation
   * ========================================================================== */

  function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function formatShortId(id) {
    return typeof id === 'string' ? id.slice(0, 8).toUpperCase() : 'UNKNOWN';
  }

  function getActiveGravity() {
    return gravityMode === 'earth' ? GRAVITY_EARTH : GRAVITY_ZERO;
  }

  function getClusterBallCount() {
    let total = balls.length + pendingHandoffs.size;
    for (const peer of peers.values()) {
      total += typeof peer.ballCount === 'number' ? peer.ballCount : (peer.hasBall ? 1 : 0);
    }
    return total;
  }

  function getSpeedHeat(speed) {
    return clamp((speed - 280) / 1350, 0, 1);
  }

  function heatColor(heat, alpha = 1) {
    // Smooth cyan (#22d3ee) -> sky-white (#e0f2fe) -> electric amber (#fbbf24)
    let r, g, b;
    if (heat < 0.5) {
      const t = heat * 2;
      r = Math.round(lerp(34, 224, t));
      g = Math.round(lerp(211, 242, t));
      b = Math.round(lerp(238, 254, t));
    } else {
      const t = (heat - 0.5) * 2;
      r = Math.round(lerp(224, 251, t));
      g = Math.round(lerp(242, 191, t));
      b = Math.round(lerp(254, 36, t));
    }
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  function rememberTransferId(transferId) {
    if (processedTransferIds.has(transferId)) return false;
    processedTransferIds.add(transferId);
    processedTransferQueue.push(transferId);
    if (processedTransferQueue.length > MAX_TRACKED_TRANSFERS) {
      const evicted = processedTransferQueue.shift();
      processedTransferIds.delete(evicted);
    }
    return true;
  }

  function rememberCancelledTransferId(transferId) {
    if (cancelledTransferIds.has(transferId)) return false;
    cancelledTransferIds.add(transferId);
    cancelledTransferQueue.push(transferId);
    if (cancelledTransferQueue.length > MAX_TRACKED_TRANSFERS) {
      const evicted = cancelledTransferQueue.shift();
      cancelledTransferIds.delete(evicted);
    }
    return true;
  }

  function getBumperCenter() {
    return { x: viewportW / 2, y: viewportH / 2 };
  }

  /* ==========================================================================
   * Optional Web Audio API Synthesizer ("Portal Chime", Zero External Files)
   * ========================================================================== */

  function ensureAudioContext() {
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return null;
    if (!audioCtx) {
      audioCtx = new AudioCtor();
    }
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function playWallBounce(impactSpeed) {
    if (!soundEnabled || !audioCtx || audioCtx.state !== 'running') return;
    const nowMs = performance.now();
    if (nowMs - lastBounceSoundAt < 45 || impactSpeed < 75) return;
    lastBounceSoundAt = nowMs;

    const now = audioCtx.currentTime;
    const norm = clamp(impactSpeed / 1400, 0, 1);
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(140 + norm * 280, now);
    osc.frequency.exponentialRampToValueAtTime(70 + norm * 90, now + 0.065);

    gain.gain.setValueAtTime(0.025 + norm * 0.075, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.07);

    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + 0.075);
  }

  function playPortalCrossing(isEntry) {
    if (!soundEnabled || !audioCtx || audioCtx.state !== 'running') return;
    const now = audioCtx.currentTime;

    // Harmonic two-tone shimmer
    const f1 = isEntry ? 520 : 415;
    const f2 = isEntry ? 784 : 622;
    for (const [idx, freq] of [f1, f2].entries()) {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = idx === 0 ? 'sine' : 'triangle';
      const start = now + idx * 0.032;
      osc.frequency.setValueAtTime(freq * 0.85, start);
      osc.frequency.exponentialRampToValueAtTime(freq * (isEntry ? 1.25 : 1.08), start + 0.16);

      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(idx === 0 ? 0.08 : 0.05, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.24);

      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(start);
      osc.stop(start + 0.26);
    }

    // Subtle filtered noise whoosh
    const sampleCount = Math.floor(audioCtx.sampleRate * 0.18);
    const buffer = audioCtx.createBuffer(1, sampleCount, audioCtx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / sampleCount);
    }
    const noise = audioCtx.createBufferSource();
    noise.buffer = buffer;

    const filter = audioCtx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 3.2;
    filter.frequency.setValueAtTime(isEntry ? 900 : 600, now);
    filter.frequency.exponentialRampToValueAtTime(isEntry ? 2400 : 1800, now + 0.16);

    const nGain = audioCtx.createGain();
    nGain.gain.setValueAtTime(0.04, now);
    nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);

    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(audioCtx.destination);
    noise.start(now);
  }

  function playBumperHit(speed) {
    if (!soundEnabled || !audioCtx || audioCtx.state !== 'running') return;
    const now = audioCtx.currentTime;
    const norm = clamp(speed / 1500, 0, 1);
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(520 + norm * 220, now);
    osc.frequency.exponentialRampToValueAtTime(860 + norm * 180, now + 0.09);

    gain.gain.setValueAtTime(0.065, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);

    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + 0.15);
  }

  function playPeerConnect() {
    if (!soundEnabled || !audioCtx || audioCtx.state !== 'running') return;
    const now = audioCtx.currentTime;
    [523.25, 783.99].forEach((freq, i) => {
      const start = now + i * 0.08;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(0.055, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.22);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(start);
      osc.stop(start + 0.24);
    });
  }

  function playPeerDisconnect() {
    if (!soundEnabled || !audioCtx || audioCtx.state !== 'running') return;
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(190, now);
    osc.frequency.exponentialRampToValueAtTime(76, now + 0.18);
    gain.gain.setValueAtTime(0.075, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.2);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + 0.22);
  }

  /* ==========================================================================
   * Visual FX Helpers (Shockwaves, Sparks, Portal Flash)
   * ========================================================================== */

  function triggerEdgeFlash(edge) {
    if (prefersReducedMotion || !edgeEls[edge]) return;
    edgeFlashUntil[edge] = performance.now() + 260;
    edgeEls[edge].classList.add('is-flashing');
    if (edgeFlashTimers[edge] !== null) {
      window.clearTimeout(edgeFlashTimers[edge]);
    }
    edgeFlashTimers[edge] = window.setTimeout(() => {
      edgeFlashTimers[edge] = null;
      if (performance.now() >= edgeFlashUntil[edge] - 10) {
        edgeEls[edge].classList.remove('is-flashing');
      }
    }, 280);
  }

  function addRipple(x, y, type, edge = null) {
    if (prefersReducedMotion) return;
    ripples.push({
      x,
      y,
      type, // 'portal' | 'wall' | 'spawn' | 'bumper'
      edge,
      age: 0,
      duration: type === 'portal' ? 0.56 : type === 'bumper' ? 0.36 : type === 'spawn' ? 0.42 : 0.24,
      maxRadius: type === 'portal' ? 92 : type === 'bumper' ? 76 : type === 'spawn' ? 54 : 26
    });
    if (type === 'portal') {
      // Secondary delayed bloom ring
      ripples.push({
        x,
        y,
        type: 'portal',
        edge,
        age: -0.06,
        duration: 0.48,
        maxRadius: 128
      });
    }
  }

  function spawnCrossingSparks(x, y, edge, isEntry) {
    if (prefersReducedMotion) return;
    const isVert = edge === 'top' || edge === 'bottom';
    const baseColor = isVert ? [52, 211, 153] : [34, 211, 238];
    const count = 14;

    let baseAngle = 0;
    if (edge === 'right') baseAngle = isEntry ? 0 : Math.PI;
    else if (edge === 'left') baseAngle = isEntry ? Math.PI : 0;
    else if (edge === 'bottom') baseAngle = isEntry ? Math.PI / 2 : -Math.PI / 2;
    else if (edge === 'top') baseAngle = isEntry ? -Math.PI / 2 : Math.PI / 2;

    for (let i = 0; i < count; i++) {
      const spread = (Math.random() - 0.5) * Math.PI * 0.92;
      const angle = baseAngle + spread;
      const speed = 90 + Math.random() * 290;
      const useHot = Math.random() > 0.65;
      sparks.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        age: 0,
        duration: 0.32 + Math.random() * 0.28,
        size: 1.6 + Math.random() * 2.2,
        rgb: useHot ? [248, 250, 252] : baseColor
      });
    }
  }

  function showPopupNotice() {
    popupNotice.hidden = false;
    window.clearTimeout(noticeTimer);
    noticeTimer = window.setTimeout(() => {
      popupNotice.hidden = true;
    }, 5500);
  }

  /* ==========================================================================
   * Canvas HiDPI Scaling
   * ========================================================================== */

  function resizeCanvas() {
    viewportW = Math.max(window.innerWidth, 1);
    viewportH = Math.max(window.innerHeight, 1);
    dpr = Math.max(window.devicePixelRatio || 1, 1);

    canvas.width = Math.round(viewportW * dpr);
    canvas.height = Math.round(viewportH * dpr);
    canvas.style.width = `${viewportW}px`;
    canvas.style.height = `${viewportH}px`;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    for (const b of balls) {
      b.x = clamp(b.x, b.radius, Math.max(b.radius, viewportW - b.radius));
      b.y = clamp(b.y, b.radius, Math.max(b.radius, viewportH - b.radius));
    }

    syncWindowBounds(true);
    updateRadar(performance.now(), true);
  }

  /* ==========================================================================
   * BroadcastChannel Protocol & Peer Lifecycle
   * ========================================================================== */

  function sendMessage(payload) {
    channel.postMessage(payload);
  }

  function syncModeButtons() {
    const isEarth = gravityMode === 'earth';
    btnGravity.setAttribute('aria-pressed', String(isEarth));
    labelGravity.textContent = isEarth ? 'Earth' : 'Zero-G';

    btnVertical.setAttribute('aria-pressed', String(verticalPortalEnabled));
    btnBumper.setAttribute('aria-pressed', String(bumperEnabled));

    btnSound.setAttribute('aria-pressed', String(soundEnabled));
    labelSound.textContent = soundEnabled ? 'Sound: On' : 'Sound: Off';
  }

  function syncWindowBounds(forceBroadcast = false) {
    const bounds = getWindowBounds(TAB_ID);
    localBounds = bounds;
    const key = `${Math.round(bounds.x)},${Math.round(bounds.y)},${bounds.width},${bounds.height}`;
    const moved = key !== lastBoundsKey;
    if (moved) {
      lastBoundsKey = key;
      recomputePortals();
    }

    const now = Date.now();
    if (forceBroadcast || moved || now - lastHeartbeatSent >= HEARTBEAT_INTERVAL_MS) {
      lastHeartbeatSent = now;
      sendMessage({
        type: 'HEARTBEAT',
        ...bounds,
        shortId: SHORT_ID,
        hasBall: balls.length > 0,
        ballCount: balls.length,
        ballSeq: balls.length > 0 ? Math.max(...balls.map((b) => b.seq)) : highestSeenSeq,
        verticalEnabled: verticalPortalEnabled,
        gravityMode,
        bumperEnabled,
        hidden: Boolean(document.hidden)
      });
    }
  }

  function broadcastBallTelemetry(now) {
    if (now - lastTelemetrySent < TELEMETRY_INTERVAL_MS) return;
    lastTelemetrySent = now;
    if (peers.size === 0) return;

    const list = balls.map((b) => ({
      id: b.id,
      globalX: localBounds.x + b.x,
      globalY: localBounds.y + b.y,
      speed: Math.round(Math.hypot(b.vx, b.vy))
    }));

    sendMessage({
      type: 'BALL_TELEMETRY',
      fromId: TAB_ID,
      globalX: list.length > 0 ? list[0].globalX : null,
      globalY: list.length > 0 ? list[0].globalY : null,
      balls: list
    });
  }

  function expireStalePeers() {
    const now = Date.now();
    let changed = false;
    let lostOwnerWithBall = false;

    for (const [id, peer] of peers.entries()) {
      // Hidden/minimized peers stay listed and are removed only on PEER_LEAVE
      if (peer.hidden) continue;
      if (now - peer.lastSeen > PEER_TIMEOUT_MS) {
        if (peer.hasBall || (remoteBallTelemetry.get(id) || []).length > 0) {
          lostOwnerWithBall = true;
        }
        peers.delete(id);
        remoteBallTelemetry.delete(id);
        changed = true;
      }
    }

    if (changed) {
      playPeerDisconnect();
      recomputePortals();
    }

    // Rescue a ball automatically if the peer holding it vanished silently
    if (lostOwnerWithBall && balls.length === 0 && pendingHandoffs.size === 0) {
      spawnSingleBall({ x: viewportW / 2, y: viewportH / 2, vx: 260, vy: -120, announce: true, clearAll: true });
    }
  }

  function recomputePortals() {
    const next = { left: null, right: null, top: null, bottom: null };
    const localLeft = localBounds.x;
    const localRight = localBounds.x + localBounds.width;
    const localTop = localBounds.y;
    const localBottom = localBounds.y + localBounds.height;

    const bestGap = { left: Infinity, right: Infinity, top: Infinity, bottom: Infinity };

    for (const peer of peers.values()) {
      // Close portals cleanly while a peer window is hidden/minimized
      if (peer.hidden) continue;
      const peerLeft = peer.x;
      const peerRight = peer.x + peer.width;
      const peerTop = peer.y;
      const peerBottom = peer.y + peer.height;

      const overlapTop = Math.max(localTop, peerTop);
      const overlapBottom = Math.min(localBottom, peerBottom);
      const overlapY = overlapBottom - overlapTop;

      if (overlapY >= MIN_PORTAL_OVERLAP_PX) {
        const gapRight = Math.abs(peerLeft - localRight);
        if (gapRight <= PORTAL_GAP_TOLERANCE_PX && gapRight < bestGap.right) {
          bestGap.right = gapRight;
          next.right = {
            edge: 'right',
            peerId: peer.id,
            peerShortId: peer.shortId,
            gap: gapRight,
            spanStart: clamp(overlapTop - localTop, 0, localBounds.height),
            spanEnd: clamp(overlapBottom - localTop, 0, localBounds.height),
            peerBounds: peer
          };
        }

        const gapLeft = Math.abs(peerRight - localLeft);
        if (gapLeft <= PORTAL_GAP_TOLERANCE_PX && gapLeft < bestGap.left) {
          bestGap.left = gapLeft;
          next.left = {
            edge: 'left',
            peerId: peer.id,
            peerShortId: peer.shortId,
            gap: gapLeft,
            spanStart: clamp(overlapTop - localTop, 0, localBounds.height),
            spanEnd: clamp(overlapBottom - localTop, 0, localBounds.height),
            peerBounds: peer
          };
        }
      }

      if (verticalPortalEnabled && peer.verticalEnabled) {
        const overlapLeft = Math.max(localLeft, peerLeft);
        const overlapRight = Math.min(localRight, peerRight);
        const overlapX = overlapRight - overlapLeft;

        if (overlapX >= MIN_PORTAL_OVERLAP_PX) {
          const gapBottom = Math.abs(peerTop - localBottom);
          if (gapBottom <= PORTAL_GAP_TOLERANCE_PX && gapBottom < bestGap.bottom) {
            bestGap.bottom = gapBottom;
            next.bottom = {
              edge: 'bottom',
              peerId: peer.id,
              peerShortId: peer.shortId,
              gap: gapBottom,
              spanStart: clamp(overlapLeft - localLeft, 0, localBounds.width),
              spanEnd: clamp(overlapRight - localLeft, 0, localBounds.width),
              peerBounds: peer
            };
          }

          const gapTop = Math.abs(peerBottom - localTop);
          if (gapTop <= PORTAL_GAP_TOLERANCE_PX && gapTop < bestGap.top) {
            bestGap.top = gapTop;
            next.top = {
              edge: 'top',
              peerId: peer.id,
              peerShortId: peer.shortId,
              gap: gapTop,
              spanStart: clamp(overlapLeft - localLeft, 0, localBounds.width),
              spanEnd: clamp(overlapRight - localLeft, 0, localBounds.width),
              peerBounds: peer
            };
          }
        }
      }
    }

    for (const [edgeA, edgeB] of [['left', 'right'], ['top', 'bottom']]) {
      const pA = next[edgeA];
      const pB = next[edgeB];
      if (pA && pB && pA.peerId === pB.peerId) {
        if (pA.gap <= pB.gap) {
          next[edgeB] = null;
        } else {
          next[edgeA] = null;
        }
      }
    }

    activePortals = next;

    for (const edge of ['left', 'right', 'top', 'bottom']) {
      const portal = activePortals[edge];
      const glowEl = edgeGlowEls[edge];
      edgeEls[edge].classList.toggle('is-active', Boolean(portal));
      if (!glowEl) continue;

      if (portal) {
        const spanLen = Math.max(0, portal.spanEnd - portal.spanStart);
        if (edge === 'left' || edge === 'right') {
          glowEl.style.top = `${portal.spanStart}px`;
          glowEl.style.height = `${spanLen}px`;
        } else {
          glowEl.style.left = `${portal.spanStart}px`;
          glowEl.style.width = `${spanLen}px`;
        }
      } else {
        if (edge === 'left' || edge === 'right') {
          glowEl.style.height = '0px';
        } else {
          glowEl.style.width = '0px';
        }
      }
    }
  }

  function isWithinPortalAperture(portal, coord, radius) {
    if (!portal) return false;
    return coord >= portal.spanStart - radius * 0.4 && coord <= portal.spanEnd + radius * 0.4;
  }

  /* ==========================================================================
   * Ball Lifecycle & Per-Ball Anti-Duplication Handoff
   * ========================================================================== */

  function upsertBall({
    id,
    x,
    y,
    vx,
    vy,
    radius = BALL_RADIUS,
    seq,
    entryEdgeImmunity = null,
    transferCooldownUntil = Date.now() + 120,
    resetTrail = false
  }) {
    const existing = id ? balls.find((b) => b.id === id) : null;
    if (existing) {
      existing.x = x;
      existing.y = y;
      existing.vx = vx;
      existing.vy = vy;
      existing.radius = radius;
      existing.seq = Math.max(existing.seq, seq);
      existing.entryEdgeImmunity = entryEdgeImmunity;
      existing.transferCooldownUntil = transferCooldownUntil;
      existing.handoffInFlight = false;
      if (resetTrail) existing.trail = [];
      return existing;
    }

    const created = {
      id: id || generateId(),
      x,
      y,
      vx,
      vy,
      radius,
      seq,
      trail: [],
      entryEdgeImmunity,
      transferCooldownUntil,
      handoffInFlight: false
    };
    balls.push(created);
    return created;
  }

  function spawnSingleBall({ id = null, x, y, vx, vy, seq = null, announce = true, clearAll = false }) {
    if (clearAll) {
      for (const pending of pendingHandoffs.values()) {
        window.clearTimeout(pending.timer);
      }
      pendingHandoffs.clear();
      balls = [];
      remoteBallTelemetry.clear();
    }

    const nextSeq = seq !== null ? seq : Math.max(ballSeq, highestSeenSeq) + 1;
    ballSeq = Math.max(ballSeq, nextSeq);
    highestSeenSeq = Math.max(highestSeenSeq, nextSeq);

    // Avoid spawning dead-center inside the bumper obstacle
    let spawnX = clamp(x, BALL_RADIUS, Math.max(BALL_RADIUS, viewportW - BALL_RADIUS));
    let spawnY = clamp(y, BALL_RADIUS, Math.max(BALL_RADIUS, viewportH - BALL_RADIUS));
    if (bumperEnabled) {
      const bc = getBumperCenter();
      const d = Math.hypot(spawnX - bc.x, spawnY - bc.y);
      if (d < BUMPER_RADIUS + BALL_RADIUS + 18) {
        spawnY = Math.max(BALL_RADIUS + 14, bc.y - BUMPER_RADIUS - BALL_RADIUS - 36);
      }
    }

    const created = upsertBall({
      id,
      x: spawnX,
      y: spawnY,
      vx,
      vy,
      radius: BALL_RADIUS,
      seq: nextSeq,
      entryEdgeImmunity: null,
      transferCooldownUntil: Date.now() + 120,
      resetTrail: true
    });

    addRipple(created.x, created.y, 'spawn');

    if (announce && clearAll) {
      lastClaimSeq = Math.max(lastClaimSeq, nextSeq);
      sendMessage({
        type: 'BALL_CLAIM',
        ownerId: TAB_ID,
        seq: nextSeq,
        timestamp: Date.now()
      });
    }
    return created;
  }

  function resetCenterBall() {
    const preferRight = Boolean(activePortals.right) || !activePortals.left;
    const vx = preferRight ? 410 : -410;
    const vy = gravityMode === 'earth' ? -240 : -140;
    spawnSingleBall({
      x: viewportW / 2,
      y: viewportH / 2,
      vx,
      vy,
      announce: true,
      clearAll: true
    });
    hintBar.classList.add('is-dimmed');
  }

  function addExtraBall() {
    if (getClusterBallCount() >= MAX_BALLS) return;
    const angle = (Math.random() - 0.5) * 0.9 + (activePortals.left && !activePortals.right ? Math.PI : 0);
    const speed = 360 + Math.random() * 340;
    const jitterX = (Math.random() - 0.5) * Math.min(180, viewportW * 0.28);
    const jitterY = (Math.random() - 0.5) * Math.min(140, viewportH * 0.24);
    spawnSingleBall({
      x: viewportW / 2 + jitterX,
      y: viewportH / 2 + jitterY,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - (gravityMode === 'earth' ? 180 : 0),
      announce: false,
      clearAll: false
    });
    hintBar.classList.add('is-dimmed');
  }

  function initiateHandoff(ballIndex, exitEdge, portal) {
    const outgoing = balls[ballIndex];
    const now = Date.now();
    if (!outgoing || outgoing.handoffInFlight || now < outgoing.transferCooldownUntil) return false;
    if (outgoing.entryEdgeImmunity === exitEdge) return false;

    const transferId = generateId();
    const nextSeq = Math.max(ballSeq, highestSeenSeq) + 1;
    ballSeq = nextSeq;
    highestSeenSeq = Math.max(highestSeenSeq, nextSeq);

    const entryEdge = OPPOSITE_EDGE[exitEdge];
    const globalX = localBounds.x + outgoing.x;
    const globalY = localBounds.y + outgoing.y;

    // Immediately relinquish local ownership so the next RAF frame cannot double-emit.
    outgoing.handoffInFlight = true;
    balls.splice(ballIndex, 1);
    rememberTransferId(transferId);

    if (drag.active && drag.targetBallId === outgoing.id) {
      drag.active = false;
      drag.targetBallId = null;
      drag.capturedBall = false;
    }

    const exitX = exitEdge === 'left' ? 2 : exitEdge === 'right' ? viewportW - 2 : outgoing.x;
    const exitY = exitEdge === 'top' ? 2 : exitEdge === 'bottom' ? viewportH - 2 : outgoing.y;
    triggerEdgeFlash(exitEdge);
    addRipple(exitX, exitY, 'portal', exitEdge);
    spawnCrossingSparks(exitX, exitY, exitEdge, false);
    playPortalCrossing(false);

    // Guard against missing ACK / silent peer crash: cancel remote & rollback same ballId.
    const rollbackTimer = window.setTimeout(() => {
      const saved = pendingHandoffs.get(transferId);
      if (!saved) return;
      pendingHandoffs.delete(transferId);
      rememberCancelledTransferId(transferId);

      // Tell receiver to drop this transfer/ballId if it had already accepted it late
      sendMessage({
        type: 'BALL_HANDOFF_CANCEL',
        transferId,
        ballId: saved.ballId,
        seq: saved.seq,
        fromId: TAB_ID,
        toId: saved.toId
      });

      const rvx = saved.exitEdge === 'left' ? Math.abs(saved.vx) : saved.exitEdge === 'right' ? -Math.abs(saved.vx) : saved.vx;
      const rvy = saved.exitEdge === 'top' ? Math.abs(saved.vy) : saved.exitEdge === 'bottom' ? -Math.abs(saved.vy) : saved.vy;
      spawnSingleBall({
        id: saved.ballId,
        x: saved.fallbackX,
        y: saved.fallbackY,
        vx: rvx * RESTITUTION,
        vy: rvy * RESTITUTION,
        seq: saved.seq,
        announce: false,
        clearAll: false
      });
    }, HANDOFF_ACK_TIMEOUT_MS);

    pendingHandoffs.set(transferId, {
      transferId,
      ballId: outgoing.id,
      seq: nextSeq,
      toId: portal.peerId,
      exitEdge,
      vx: outgoing.vx,
      vy: outgoing.vy,
      fallbackX: clamp(outgoing.x, BALL_RADIUS + 4, Math.max(BALL_RADIUS + 4, viewportW - BALL_RADIUS - 4)),
      fallbackY: clamp(outgoing.y, BALL_RADIUS + 4, Math.max(BALL_RADIUS + 4, viewportH - BALL_RADIUS - 4)),
      timer: rollbackTimer
    });

    sendMessage({
      type: 'BALL_HANDOFF',
      transferId,
      ballId: outgoing.id,
      seq: nextSeq,
      fromId: TAB_ID,
      toId: portal.peerId,
      exitEdge,
      entryEdge,
      globalX,
      globalY,
      vx: outgoing.vx,
      vy: outgoing.vy,
      radius: outgoing.radius
    });

    return true;
  }

  function handleIncomingHandoff(msg) {
    if (msg.toId !== TAB_ID) return;

    // Ignore handoffs cancelled by sender rollback or predating the latest reset claim
    if (cancelledTransferIds.has(msg.transferId)) {
      return;
    }
    if (typeof msg.seq === 'number' && msg.seq < lastClaimSeq) {
      return;
    }

    // Duplicate transferId guard: re-ACK without duplicating the ball
    if (!rememberTransferId(msg.transferId)) {
      sendMessage({
        type: 'BALL_HANDOFF_ACK',
        transferId: msg.transferId,
        seq: msg.seq,
        fromId: TAB_ID,
        toId: msg.fromId
      });
      return;
    }

    // Update monotonic sequence
    if (typeof msg.seq === 'number') {
      highestSeenSeq = Math.max(highestSeenSeq, msg.seq);
      ballSeq = Math.max(ballSeq, msg.seq);
    }

    // Refresh bounds immediately before translating screen coords to local viewport coords
    localBounds = getWindowBounds(TAB_ID);

    const r = msg.radius || BALL_RADIUS;
    let x = clamp(msg.globalX - localBounds.x, r + 4, Math.max(r + 4, viewportW - r - 4));
    let y = clamp(msg.globalY - localBounds.y, r + 4, Math.max(r + 4, viewportH - r - 4));
    const vx = msg.vx;
    const vy = msg.vy;

    if (msg.entryEdge === 'left') {
      x = r + 4;
    } else if (msg.entryEdge === 'right') {
      x = viewportW - r - 4;
    } else if (msg.entryEdge === 'top') {
      y = r + 4;
    } else if (msg.entryEdge === 'bottom') {
      y = viewportH - r - 4;
    }

    // Upsert by ballId so the same ball can never exist twice locally
    upsertBall({
      id: msg.ballId || generateId(),
      x,
      y,
      vx,
      vy,
      radius: r,
      seq: msg.seq || highestSeenSeq,
      entryEdgeImmunity: msg.entryEdge,
      transferCooldownUntil: Date.now() + HANDOFF_COOLDOWN_MS,
      resetTrail: true
    });

    const entryX = msg.entryEdge === 'left' ? 2 : msg.entryEdge === 'right' ? viewportW - 2 : x;
    const entryY = msg.entryEdge === 'top' ? 2 : msg.entryEdge === 'bottom' ? viewportH - 2 : y;
    triggerEdgeFlash(msg.entryEdge);
    addRipple(entryX, entryY, 'portal', msg.entryEdge);
    spawnCrossingSparks(entryX, entryY, msg.entryEdge, true);
    playPortalCrossing(true);

    // Confirm receipt so sender clears its pending rollback timer
    sendMessage({
      type: 'BALL_HANDOFF_ACK',
      transferId: msg.transferId,
      seq: msg.seq,
      fromId: TAB_ID,
      toId: msg.fromId
    });
  }

  function handleChannelMessage(event) {
    const msg = event.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.id === TAB_ID || msg.fromId === TAB_ID) return;

    switch (msg.type) {
      case 'HEARTBEAT': {
        const prevPeer = peers.get(msg.id);
        const isNewPeer = !prevPeer;
        const peerHidden = Boolean(msg.hidden);
        peers.set(msg.id, {
          id: msg.id,
          shortId: msg.shortId || formatShortId(msg.id),
          x: msg.x,
          y: msg.y,
          width: msg.width,
          height: msg.height,
          hasBall: Boolean(msg.hasBall),
          ballCount: typeof msg.ballCount === 'number' ? msg.ballCount : (msg.hasBall ? 1 : 0),
          ballSeq: msg.ballSeq || 0,
          verticalEnabled: Boolean(msg.verticalEnabled),
          hidden: peerHidden,
          lastSeen: Date.now()
        });

        if (isNewPeer) {
          playPeerConnect();
        }

        // Tie-break simultaneous single-ball startup collision
        if (
          msg.hasBall &&
          msg.ballCount === 1 &&
          balls.length === 1 &&
          typeof msg.ballSeq === 'number' &&
          msg.ballSeq === balls[0].seq &&
          msg.id < TAB_ID
        ) {
          balls = [];
        }

        if (
          isNewPeer ||
          prevPeer.x !== msg.x ||
          prevPeer.y !== msg.y ||
          prevPeer.width !== msg.width ||
          prevPeer.height !== msg.height ||
          prevPeer.verticalEnabled !== Boolean(msg.verticalEnabled) ||
          prevPeer.hidden !== peerHidden
        ) {
          recomputePortals();
        }
        break;
      }

      case 'BALL_TELEMETRY': {
        if (Array.isArray(msg.balls)) {
          remoteBallTelemetry.set(msg.fromId, msg.balls);
        }
        break;
      }

      case 'MODE_SYNC': {
        if (msg.gravityMode === 'zero' || msg.gravityMode === 'earth') {
          gravityMode = msg.gravityMode;
        }
        if (typeof msg.bumperEnabled === 'boolean') {
          bumperEnabled = msg.bumperEnabled;
        }
        syncModeButtons();
        break;
      }

      case 'BALL_HANDOFF': {
        handleIncomingHandoff(msg);
        break;
      }

      case 'BALL_HANDOFF_ACK': {
        if (msg.toId !== TAB_ID) return;
        // Ignore ACKs for transfers that already rolled back/cancelled
        if (cancelledTransferIds.has(msg.transferId)) return;
        const pending = pendingHandoffs.get(msg.transferId);
        if (pending) {
          window.clearTimeout(pending.timer);
          pendingHandoffs.delete(msg.transferId);
        }
        break;
      }

      case 'BALL_HANDOFF_CANCEL': {
        if (msg.toId !== TAB_ID) return;
        rememberCancelledTransferId(msg.transferId);
        if (msg.ballId) {
          balls = balls.filter((b) => b.id !== msg.ballId);
          if (drag.active && drag.targetBallId === msg.ballId) {
            drag.active = false;
            drag.targetBallId = null;
            drag.capturedBall = false;
          }
        }
        break;
      }

      case 'BALL_CLAIM': {
        if (msg.ownerId === TAB_ID) return;
        const incomingSeq = msg.seq || 0;
        const shouldYield =
          incomingSeq > highestSeenSeq ||
          (incomingSeq === highestSeenSeq && msg.ownerId < TAB_ID);

        if (shouldYield) {
          highestSeenSeq = Math.max(highestSeenSeq, incomingSeq);
          ballSeq = Math.max(ballSeq, incomingSeq);
          lastClaimSeq = Math.max(lastClaimSeq, incomingSeq);
          for (const pending of pendingHandoffs.values()) {
            window.clearTimeout(pending.timer);
            rememberCancelledTransferId(pending.transferId);
          }
          pendingHandoffs.clear();
          balls = [];
          drag.active = false;
          drag.targetBallId = null;
          drag.capturedBall = false;
        }
        break;
      }

      case 'PEER_LEAVE': {
        let hadRemoteBall = false;
        const prev = peers.get(msg.id);
        if (prev) {
          hadRemoteBall = prev.hasBall;
          peers.delete(msg.id);
          remoteBallTelemetry.delete(msg.id);
          playPeerDisconnect();
          recomputePortals();
        }

        // Roll back any in-flight handoffs directed to the departing peer, reusing ballId
        for (const [transferId, saved] of pendingHandoffs.entries()) {
          if (saved.toId === msg.id) {
            window.clearTimeout(saved.timer);
            pendingHandoffs.delete(transferId);
            rememberCancelledTransferId(transferId);
            const rvx = saved.exitEdge === 'left' ? Math.abs(saved.vx) : saved.exitEdge === 'right' ? -Math.abs(saved.vx) : saved.vx;
            const rvy = saved.exitEdge === 'top' ? Math.abs(saved.vy) : saved.exitEdge === 'bottom' ? -Math.abs(saved.vy) : saved.vy;
            spawnSingleBall({
              id: saved.ballId,
              x: saved.fallbackX,
              y: saved.fallbackY,
              vx: rvx * RESTITUTION,
              vy: rvy * RESTITUTION,
              seq: saved.seq,
              announce: false,
              clearAll: false
            });
          }
        }

        if ((msg.hadBall || hadRemoteBall) && balls.length === 0 && pendingHandoffs.size === 0) {
          spawnSingleBall({
            x: viewportW / 2,
            y: viewportH / 2,
            vx: 260,
            vy: -130,
            announce: true,
            clearAll: true
          });
        }
        break;
      }

      default:
        break;
    }
  }

  channel.addEventListener('message', handleChannelMessage);

  /* ==========================================================================
   * Physics Integration (Delta-Time Euler, Bumper, Wall & Portal Resolution)
   * ========================================================================== */

  function updateAmbientPortalSparks(dt) {
    if (prefersReducedMotion) {
      ambientPortalSparks.length = 0;
      return;
    }
    // Emit gentle inward-drifting particles along exact active overlap spans
    for (const edge of ['left', 'right', 'top', 'bottom']) {
      const p = activePortals[edge];
      if (!p) continue;
      if (ambientPortalSparks.length < 44 && Math.random() < dt * 22) {
        const spanPos = p.spanStart + Math.random() * Math.max(10, p.spanEnd - p.spanStart);
        const offset = 28 + Math.random() * 54;
        let x, y, vx, vy;
        if (edge === 'right') {
          x = viewportW - offset;
          y = spanPos;
          vx = 35 + Math.random() * 55;
          vy = (Math.random() - 0.5) * 18;
        } else if (edge === 'left') {
          x = offset;
          y = spanPos;
          vx = -(35 + Math.random() * 55);
          vy = (Math.random() - 0.5) * 18;
        } else if (edge === 'bottom') {
          x = spanPos;
          y = viewportH - offset;
          vx = (Math.random() - 0.5) * 18;
          vy = 35 + Math.random() * 55;
        } else {
          x = spanPos;
          y = offset;
          vx = (Math.random() - 0.5) * 18;
          vy = -(35 + Math.random() * 55);
        }
        ambientPortalSparks.push({
          x,
          y,
          vx,
          vy,
          edge,
          age: 0,
          duration: 0.55 + Math.random() * 0.45,
          size: 1.2 + Math.random() * 1.4
        });
      }
    }

    for (let i = ambientPortalSparks.length - 1; i >= 0; i--) {
      const s = ambientPortalSparks[i];
      s.age += dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      if (
        s.age >= s.duration ||
        !activePortals[s.edge] ||
        s.x < 0 || s.x > viewportW || s.y < 0 || s.y > viewportH
      ) {
        ambientPortalSparks.splice(i, 1);
      }
    }
  }

  function stepPhysics(dt) {
    // Advance visual ripples & burst sparks
    for (let i = ripples.length - 1; i >= 0; i--) {
      ripples[i].age += dt;
      if (ripples[i].age >= ripples[i].duration) {
        ripples.splice(i, 1);
      }
    }

    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i];
      s.age += dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vx *= Math.pow(0.92, dt * 60);
      s.vy *= Math.pow(0.92, dt * 60);
      if (s.age >= s.duration) {
        sparks.splice(i, 1);
      }
    }

    updateAmbientPortalSparks(dt);

    if (bumperHitPulse > 0) {
      bumperHitPulse = Math.max(0, bumperHitPulse - dt * 3.4);
    }

    const gravity = getActiveGravity();
    const dragFactor = Math.pow(gravityMode === 'earth' ? AIR_DRAG_EARTH : AIR_DRAG_ZERO_G, dt * 60);
    const bumper = getBumperCenter();

    for (let i = balls.length - 1; i >= 0; i--) {
      const b = balls[i];

      // Hold the targeted ball gently while user drags straight from it
      if (drag.active && drag.capturedBall && drag.targetBallId === b.id) {
        b.vx = 0;
        b.vy = 0;
        continue;
      }

      b.vy += gravity * dt;
      b.vx *= dragFactor;
      b.vy *= dragFactor;

      const speed = Math.hypot(b.vx, b.vy);
      if (speed > MAX_SPEED) {
        const scale = MAX_SPEED / speed;
        b.vx *= scale;
        b.vy *= scale;
      }

      b.x += b.vx * dt;
      b.y += b.vy * dt;

      // Clear entry-edge immunity once the ball has cleared the entry zone
      if (b.entryEdgeImmunity === 'left' && b.x > b.radius * 2.2) b.entryEdgeImmunity = null;
      if (b.entryEdgeImmunity === 'right' && b.x < viewportW - b.radius * 2.2) b.entryEdgeImmunity = null;
      if (b.entryEdgeImmunity === 'top' && b.y > b.radius * 2.2) b.entryEdgeImmunity = null;
      if (b.entryEdgeImmunity === 'bottom' && b.y < viewportH - b.radius * 2.2) b.entryEdgeImmunity = null;

      // Center bumper obstacle collision
      if (bumperEnabled) {
        const dx = b.x - bumper.x;
        const dy = b.y - bumper.y;
        const dist = Math.hypot(dx, dy);
        const minDist = BUMPER_RADIUS + b.radius;
        if (dist < minDist) {
          const nx = dist > 0.001 ? dx / dist : 1;
          const ny = dist > 0.001 ? dy / dist : 0;
          b.x = bumper.x + nx * (minDist + 0.5);
          b.y = bumper.y + ny * (minDist + 0.5);

          const vn = b.vx * nx + b.vy * ny;
          if (vn < 0) {
            b.vx = (b.vx - 2 * vn * nx) * BUMPER_BOOST;
            b.vy = (b.vy - 2 * vn * ny) * BUMPER_BOOST;
            const postSpeed = Math.hypot(b.vx, b.vy);
            if (postSpeed > MAX_SPEED) {
              b.vx = (b.vx / postSpeed) * MAX_SPEED;
              b.vy = (b.vy / postSpeed) * MAX_SPEED;
            }
            bumperHitPulse = 1;
            addRipple(bumper.x + nx * BUMPER_RADIUS, bumper.y + ny * BUMPER_RADIUS, 'bumper');
            playBumperHit(postSpeed);
          }
        }
      }

      const r = b.radius;

      // RIGHT edge
      if (b.x + r >= viewportW) {
        const p = activePortals.right;
        if (p && b.vx > 0 && isWithinPortalAperture(p, b.y, r)) {
          if (initiateHandoff(i, 'right', p)) continue;
        }
        b.x = viewportW - r;
        if (b.vx > 0) {
          const impact = Math.abs(b.vx);
          b.vx = -b.vx * RESTITUTION;
          if (impact > 60) {
            addRipple(viewportW - 1, b.y, 'wall');
            playWallBounce(impact);
          }
        }
      }

      // LEFT edge
      if (b.x - r <= 0) {
        const p = activePortals.left;
        if (p && b.vx < 0 && isWithinPortalAperture(p, b.y, r)) {
          if (initiateHandoff(i, 'left', p)) continue;
        }
        b.x = r;
        if (b.vx < 0) {
          const impact = Math.abs(b.vx);
          b.vx = -b.vx * RESTITUTION;
          if (impact > 60) {
            addRipple(1, b.y, 'wall');
            playWallBounce(impact);
          }
        }
      }

      // BOTTOM edge
      if (b.y + r >= viewportH) {
        const p = activePortals.bottom;
        if (p && b.vy > 0 && isWithinPortalAperture(p, b.x, r)) {
          if (initiateHandoff(i, 'bottom', p)) continue;
        }
        b.y = viewportH - r;
        if (b.vy > 0) {
          const impact = Math.abs(b.vy);
          b.vy = (gravityMode === 'earth' && impact < 48) ? 0 : -b.vy * RESTITUTION;
          if (gravityMode === 'earth') {
            b.vx *= Math.pow(FLOOR_FRICTION_60FPS, dt * 60);
          }
          if (impact > 85) {
            addRipple(b.x, viewportH - 1, 'wall');
            playWallBounce(impact);
          }
        }
      }

      // TOP edge
      if (b.y - r <= 0) {
        const p = activePortals.top;
        if (p && b.vy < 0 && isWithinPortalAperture(p, b.x, r)) {
          if (initiateHandoff(i, 'top', p)) continue;
        }
        b.y = r;
        if (b.vy < 0) {
          const impact = Math.abs(b.vy);
          b.vy = -b.vy * RESTITUTION;
          if (impact > 60) {
            addRipple(b.x, 1, 'wall');
            playWallBounce(impact);
          }
        }
      }

      b.trail.push({ x: b.x, y: b.y });
      if (b.trail.length > TRAIL_MAX_POINTS) {
        b.trail.shift();
      }
    }

    // Light elastic ball-to-ball collisions in Multi-Ball mode
    for (let i = 0; i < balls.length; i++) {
      for (let j = i + 1; j < balls.length; j++) {
        const a = balls[i];
        const b = balls[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy);
        const minDist = a.radius + b.radius;
        if (dist > 0.001 && dist < minDist) {
          const nx = dx / dist;
          const ny = dy / dist;
          const overlap = (minDist - dist) / 2;
          a.x -= nx * overlap;
          a.y -= ny * overlap;
          b.x += nx * overlap;
          b.y += ny * overlap;

          const rvx = b.vx - a.vx;
          const rvy = b.vy - a.vy;
          const relNormal = rvx * nx + rvy * ny;
          if (relNormal < 0) {
            const impulse = -(1 + RESTITUTION) * relNormal * 0.5;
            a.vx -= impulse * nx;
            a.vy -= impulse * ny;
            b.vx += impulse * nx;
            b.vy += impulse * ny;
            playWallBounce(Math.abs(relNormal));
          }
        }
      }
    }
  }

  /* ==========================================================================
   * Canvas Rendering (Blueprint Grid, Energy Portals, Bumper, Balls, Sparks)
   * ========================================================================== */

  function drawBlueprintGrid() {
    ctx.save();
    const minorStep = 30;
    const majorStep = 120;

    // Anchor grid lines to global desktop coordinates so two windows align visually!
    const offsetX = -((Math.round(localBounds.x) % majorStep) + majorStep) % majorStep;
    const offsetY = -((Math.round(localBounds.y) % majorStep) + majorStep) % majorStep;

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.036)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = offsetX % minorStep; x < viewportW; x += minorStep) {
      const px = Math.floor(x) + 0.5;
      ctx.moveTo(px, 0);
      ctx.lineTo(px, viewportH);
    }
    for (let y = offsetY % minorStep; y < viewportH; y += minorStep) {
      const py = Math.floor(y) + 0.5;
      ctx.moveTo(0, py);
      ctx.lineTo(viewportW, py);
    }
    ctx.stroke();

    ctx.strokeStyle = 'rgba(56, 189, 248, 0.075)';
    ctx.beginPath();
    for (let x = offsetX; x < viewportW; x += majorStep) {
      const px = Math.floor(x) + 0.5;
      ctx.moveTo(px, 0);
      ctx.lineTo(px, viewportH);
    }
    for (let y = offsetY; y < viewportH; y += majorStep) {
      const py = Math.floor(y) + 0.5;
      ctx.moveTo(0, py);
      ctx.lineTo(viewportW, py);
    }
    ctx.stroke();

    // Subtle global coordinate axis ticks along top & left viewport edges
    ctx.font = '9px ui-monospace, Cascadia Code, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.fillStyle = 'rgba(100, 116, 139, 0.42)';
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';

    // Top X-axis ruler ticks
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    for (let x = offsetX; x < viewportW - 40; x += majorStep) {
      if (x < 12) continue;
      const gx = Math.round(localBounds.x + x);
      const px = Math.floor(x) + 0.5;
      ctx.beginPath();
      ctx.moveTo(px, 0);
      ctx.lineTo(px, 6);
      ctx.stroke();
      ctx.fillText(`${gx}`, px + 3, 2);
    }

    // Left Y-axis ruler ticks
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    for (let y = offsetY; y < viewportH - 36; y += majorStep) {
      if (y < 60) continue;
      const gy = Math.round(localBounds.y + y);
      const py = Math.floor(y) + 0.5;
      ctx.beginPath();
      ctx.moveTo(0, py);
      ctx.lineTo(6, py);
      ctx.stroke();
      ctx.fillText(`${gy}`, 8, py + 2);
    }

    // Delicate center optical reticle
    const cx = Math.floor(viewportW / 2) + 0.5;
    const cy = Math.floor(viewportH / 2) + 0.5;
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
    ctx.beginPath();
    ctx.moveTo(cx - 12, cy);
    ctx.lineTo(cx + 12, cy);
    ctx.moveTo(cx, cy - 12);
    ctx.lineTo(cx, cy + 12);
    ctx.stroke();

    ctx.restore();
  }

  function drawPortalEnergyFields() {
    const nowSec = performance.now() * 0.001;
    const pulse = prefersReducedMotion ? 1 : 0.78 + 0.22 * Math.sin(nowSec * 3.4);

    const drawHorizontalField = (portal, isRight) => {
      if (!portal) return;
      const depth = 92;
      const spanLen = Math.max(1, portal.spanEnd - portal.spanStart);

      const grad = isRight
        ? ctx.createLinearGradient(viewportW, 0, viewportW - depth, 0)
        : ctx.createLinearGradient(0, 0, depth, 0);
      grad.addColorStop(0, `rgba(34, 211, 238, ${0.34 * pulse})`);
      grad.addColorStop(0.35, `rgba(34, 211, 238, ${0.1 * pulse})`);
      grad.addColorStop(1, 'rgba(34, 211, 238, 0)');

      ctx.fillStyle = grad;
      const x = isRight ? viewportW - depth : 0;
      ctx.fillRect(x, portal.spanStart, depth, spanLen);

      // Animated energy tether ribbon strictly along the shared overlap seam
      ctx.save();
      ctx.strokeStyle = `rgba(165, 243, 252, ${0.88 * pulse})`;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      const seamX = isRight ? viewportW - 2 : 2;
      ctx.moveTo(seamX, portal.spanStart);
      ctx.lineTo(seamX, portal.spanEnd);
      ctx.stroke();

      // Oscillating energy wave along the aperture (suppressed in reduced-motion mode)
      if (!prefersReducedMotion) {
        ctx.strokeStyle = `rgba(34, 211, 238, ${0.5 * pulse})`;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        const steps = Math.max(12, Math.floor(spanLen / 14));
        for (let i = 0; i <= steps; i++) {
          const t = i / steps;
          const py = portal.spanStart + t * spanLen;
          const wave = Math.sin(py * 0.055 + nowSec * 6) * 4.5 + Math.cos(py * 0.09 - nowSec * 4) * 2.5;
          const px = isRight ? viewportW - 6 - Math.abs(wave) : 6 + Math.abs(wave);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
      }

      // Aperture alignment brackets
      ctx.strokeStyle = `rgba(103, 232, 249, ${0.9 * pulse})`;
      ctx.lineWidth = 1.8;
      const tx = isRight ? viewportW - 14 : 14;
      const edgeX = isRight ? viewportW : 0;
      ctx.beginPath();
      ctx.moveTo(edgeX, portal.spanStart + 1);
      ctx.lineTo(tx, portal.spanStart + 1);
      ctx.moveTo(edgeX, portal.spanEnd - 1);
      ctx.lineTo(tx, portal.spanEnd - 1);
      ctx.stroke();

      const midY = (portal.spanStart + portal.spanEnd) / 2;
      ctx.fillStyle = `rgba(207, 250, 254, ${0.82 * pulse})`;
      ctx.font = '600 9.5px ui-monospace, Cascadia Code, SFMono-Regular, Menlo, Consolas, monospace';
      ctx.textAlign = isRight ? 'right' : 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        isRight ? `PORTAL → ${portal.peerShortId}` : `${portal.peerShortId} ← PORTAL`,
        isRight ? viewportW - 16 : 16,
        midY
      );
      ctx.restore();
    };

    const drawVerticalField = (portal, isBottom) => {
      if (!portal) return;
      const depth = 86;
      const spanLen = Math.max(1, portal.spanEnd - portal.spanStart);

      const grad = isBottom
        ? ctx.createLinearGradient(0, viewportH, 0, viewportH - depth)
        : ctx.createLinearGradient(0, 0, 0, depth);
      grad.addColorStop(0, `rgba(52, 211, 153, ${0.32 * pulse})`);
      grad.addColorStop(0.35, `rgba(52, 211, 153, ${0.09 * pulse})`);
      grad.addColorStop(1, 'rgba(52, 211, 153, 0)');

      ctx.fillStyle = grad;
      const y = isBottom ? viewportH - depth : 0;
      ctx.fillRect(portal.spanStart, y, spanLen, depth);

      ctx.save();
      ctx.strokeStyle = `rgba(167, 243, 208, ${0.86 * pulse})`;
      ctx.lineWidth = 2.6;
      const seamY = isBottom ? viewportH - 2 : 2;
      ctx.beginPath();
      ctx.moveTo(portal.spanStart, seamY);
      ctx.lineTo(portal.spanEnd, seamY);
      ctx.stroke();

      if (!prefersReducedMotion) {
        ctx.strokeStyle = `rgba(52, 211, 153, ${0.5 * pulse})`;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        const steps = Math.max(12, Math.floor(spanLen / 14));
        for (let i = 0; i <= steps; i++) {
          const t = i / steps;
          const px = portal.spanStart + t * spanLen;
          const wave = Math.sin(px * 0.055 + nowSec * 6) * 4.5;
          const py = isBottom ? viewportH - 6 - Math.abs(wave) : 6 + Math.abs(wave);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
      }

      ctx.strokeStyle = `rgba(110, 231, 183, ${0.88 * pulse})`;
      ctx.lineWidth = 1.8;
      const ty = isBottom ? viewportH - 14 : 14;
      const edgeY = isBottom ? viewportH : 0;
      ctx.beginPath();
      ctx.moveTo(portal.spanStart + 1, edgeY);
      ctx.lineTo(portal.spanStart + 1, ty);
      ctx.moveTo(portal.spanEnd - 1, edgeY);
      ctx.lineTo(portal.spanEnd - 1, ty);
      ctx.stroke();

      const midX = (portal.spanStart + portal.spanEnd) / 2;
      ctx.fillStyle = `rgba(209, 250, 229, ${0.82 * pulse})`;
      ctx.font = '600 9.5px ui-monospace, Cascadia Code, SFMono-Regular, Menlo, Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = isBottom ? 'bottom' : 'top';
      ctx.fillText(
        isBottom ? `PORTAL ↓ ${portal.peerShortId}` : `PORTAL ↑ ${portal.peerShortId}`,
        midX,
        isBottom ? viewportH - 16 : 16
      );
      ctx.restore();
    };

    drawHorizontalField(activePortals.left, false);
    drawHorizontalField(activePortals.right, true);
    drawVerticalField(activePortals.top, false);
    drawVerticalField(activePortals.bottom, true);

    // Draw drifting ambient portal sparks pulled into the seam
    ctx.save();
    for (const s of ambientPortalSparks) {
      const life = clamp(s.age / s.duration, 0, 1);
      const alpha = Math.sin(life * Math.PI) * 0.72;
      const isVert = s.edge === 'top' || s.edge === 'bottom';
      ctx.fillStyle = isVert
        ? `rgba(110, 231, 183, ${alpha})`
        : `rgba(103, 232, 249, ${alpha})`;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawCenterBumper() {
    if (!bumperEnabled) return;
    const { x, y } = getBumperCenter();
    const shakePulse = prefersReducedMotion ? 0 : bumperHitPulse;
    const r = BUMPER_RADIUS + shakePulse * 6;
    const pulse = prefersReducedMotion ? 1 : 0.7 + 0.3 * Math.sin(performance.now() * 0.004);

    ctx.save();
    const glow = ctx.createRadialGradient(x, y, r * 0.2, x, y, r * 2.1);
    glow.addColorStop(0, `rgba(167, 139, 250, ${0.34 + shakePulse * 0.42})`);
    glow.addColorStop(1, 'rgba(167, 139, 250, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(x, y, r * 2.1, 0, Math.PI * 2);
    ctx.fill();

    const bodyGrad = ctx.createRadialGradient(x - r * 0.3, y - r * 0.3, r * 0.1, x, y, r);
    bodyGrad.addColorStop(0, shakePulse > 0.2 ? '#f5f3ff' : '#c4b5fd');
    bodyGrad.addColorStop(0.55, '#6d28d9');
    bodyGrad.addColorStop(1, '#2e1065');

    ctx.fillStyle = bodyGrad;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = `rgba(221, 214, 254, ${0.75 * pulse + shakePulse * 0.25})`;
    ctx.lineWidth = 2 + shakePulse * 1.5;
    ctx.stroke();

    // Inner precision ring
    ctx.strokeStyle = 'rgba(245, 243, 255, 0.45)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(x, y, r * 0.56, 0, Math.PI * 2);
    ctx.stroke();

    ctx.restore();
  }

  function drawRipplesAndSparks() {
    ctx.save();
    for (const r of ripples) {
      if (r.age < 0) continue;
      const progress = clamp(r.age / r.duration, 0, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      const radius = 6 + eased * r.maxRadius;
      const alpha = 1 - progress;

      if (r.type === 'portal') {
        const isVert = r.edge === 'top' || r.edge === 'bottom';
        ctx.strokeStyle = isVert
          ? `rgba(110, 231, 183, ${alpha * 0.92})`
          : `rgba(103, 232, 249, ${alpha * 0.92})`;
        ctx.lineWidth = 2.6 * (1 - progress * 0.5);
      } else if (r.type === 'bumper') {
        ctx.strokeStyle = `rgba(196, 181, 253, ${alpha * 0.9})`;
        ctx.lineWidth = 2.4 * (1 - progress * 0.5);
      } else if (r.type === 'spawn') {
        ctx.strokeStyle = `rgba(226, 232, 240, ${alpha * 0.65})`;
        ctx.lineWidth = 1.6;
      } else {
        ctx.strokeStyle = `rgba(148, 163, 184, ${alpha * 0.48})`;
        ctx.lineWidth = 1.25;
      }

      ctx.beginPath();
      ctx.arc(r.x, r.y, radius, 0, Math.PI * 2);
      ctx.stroke();
    }

    for (const s of sparks) {
      const progress = clamp(s.age / s.duration, 0, 1);
      const alpha = (1 - progress) * (1 - progress);
      ctx.fillStyle = `rgba(${s.rgb[0]}, ${s.rgb[1]}, ${s.rgb[2]}, ${alpha})`;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.size * (1 - progress * 0.5), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawBallsAndTrails() {
    if (balls.length === 0 && peers.size > 0) {
      const totalRemote = Array.from(peers.values()).reduce((acc, p) => acc + (p.ballCount || (p.hasBall ? 1 : 0)), 0);
      if (totalRemote > 0) {
        ctx.save();
        ctx.fillStyle = 'rgba(148, 163, 184, 0.48)';
        ctx.font = '600 10.5px ui-monospace, Cascadia Code, SFMono-Regular, Menlo, Consolas, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(
          totalRemote === 1 ? 'BALL IN PEER WINDOW · TRACKING ON RADAR' : `${totalRemote} BALLS IN PEER WINDOWS · TRACKING ON RADAR`,
          viewportW / 2,
          viewportH * (bumperEnabled ? 0.62 : 0.5)
        );
        ctx.restore();
      }
    }

    for (const b of balls) {
      const speed = Math.hypot(b.vx, b.vy);
      const heat = getSpeedHeat(speed);

      // Smooth tapered motion trail tinted by speed heat
      const len = b.trail.length;
      if (len > 1) {
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        for (let i = 1; i < len; i++) {
          const ratio = i / len;
          const p0 = b.trail[i - 1];
          const p1 = b.trail[i];
          ctx.strokeStyle = heatColor(heat * ratio, ratio * ratio * (0.28 + heat * 0.14));
          ctx.lineWidth = Math.max(1.5, b.radius * (1.15 + heat * 0.22) * ratio);
          ctx.beginPath();
          ctx.moveTo(p0.x, p0.y);
          ctx.lineTo(p1.x, p1.y);
          ctx.stroke();
        }
        ctx.restore();
      }

      const { x, y, radius: r } = b;

      // Proximity portal glow boost
      let nearPortal = 0;
      if (activePortals.left && x < 120) nearPortal = Math.max(nearPortal, 1 - x / 120);
      if (activePortals.right && x > viewportW - 120) nearPortal = Math.max(nearPortal, 1 - (viewportW - x) / 120);
      if (activePortals.top && y < 120) nearPortal = Math.max(nearPortal, 1 - y / 120);
      if (activePortals.bottom && y > viewportH - 120) nearPortal = Math.max(nearPortal, 1 - (viewportH - y) / 120);

      // Outer luminous bloom halo
      ctx.save();
      const haloR = r * (2.25 + heat * 0.55 + nearPortal * 0.65);
      const halo = ctx.createRadialGradient(x, y, r * 0.35, x, y, haloR);
      halo.addColorStop(0, heatColor(heat, 0.3 + heat * 0.18 + nearPortal * 0.24));
      halo.addColorStop(1, heatColor(heat, 0));
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(x, y, haloR, 0, Math.PI * 2);
      ctx.fill();

      // Velocity-aligned squash & stretch (volume-preserving; disabled in reduced-motion mode)
      const angle = !prefersReducedMotion && speed > 25 ? Math.atan2(b.vy, b.vx) : 0;
      const stretch = prefersReducedMotion ? 1 : 1 + clamp((speed - 180) / 3600, 0, 0.28);
      const squash = prefersReducedMotion ? 1 : 1 / Math.sqrt(stretch);

      ctx.translate(x, y);
      ctx.rotate(angle);
      ctx.scale(stretch, squash);

      const sphereGrad = ctx.createRadialGradient(-r * 0.3, -r * 0.3, r * 0.14, 0, 0, r);
      sphereGrad.addColorStop(0, '#ffffff');
      sphereGrad.addColorStop(0.42, heat > 0.55 ? '#fde68a' : '#a5f3fc');
      sphereGrad.addColorStop(0.84, heat > 0.55 ? '#d97706' : '#0891b2');
      sphereGrad.addColorStop(1, heat > 0.55 ? '#78350f' : '#0e4f68');

      ctx.fillStyle = sphereGrad;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = heat > 0.55 ? 'rgba(254, 243, 199, 0.85)' : 'rgba(224, 242, 254, 0.8)';
      ctx.lineWidth = 1.25;
      ctx.stroke();

      // Specular highlight
      ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
      ctx.beginPath();
      ctx.arc(-r * 0.3, -r * 0.28, r * 0.19, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    }
  }

  function drawSlingshotVector() {
    if (!drag.active) return;
    const target = balls.find((b) => b.id === drag.targetBallId) || balls[0];
    if (!target) return;

    const dx = drag.anchorX - drag.currentX;
    const dy = drag.anchorY - drag.currentY;
    const pullDist = Math.hypot(dx, dy);
    if (pullDist < MIN_LAUNCH_PULL) return;

    const rawVx = dx * SLINGSHOT_GAIN;
    const rawVy = dy * SLINGSHOT_GAIN;
    const speed = Math.min(Math.hypot(rawVx, rawVy), MAX_SPEED);
    const scale = speed > 0 ? speed / Math.hypot(rawVx, rawVy) : 0;
    const vx = rawVx * scale;
    const vy = rawVy * scale;
    const nx = vx / (speed || 1);
    const ny = vy / (speed || 1);
    const previewLen = clamp(speed * 0.14, 28, 210);
    const endX = target.x + nx * previewLen;
    const endY = target.y + ny * previewLen;
    const gravity = getActiveGravity();

    ctx.save();
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.45)';
    ctx.lineWidth = 1.4;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(drag.anchorX, drag.anchorY);
    ctx.lineTo(drag.currentX, drag.currentY);
    ctx.stroke();

    ctx.setLineDash([]);
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.72)';
    ctx.beginPath();
    ctx.arc(drag.currentX, drag.currentY, 5, 0, Math.PI * 2);
    ctx.stroke();

    // Dotted ballistic trajectory preview using active gravity
    ctx.fillStyle = 'rgba(245, 158, 11, 0.8)';
    for (let i = 1; i <= 7; i++) {
      const t = i * 0.048;
      const px = target.x + vx * t;
      const py = target.y + vy * t + 0.5 * gravity * t * t;
      ctx.globalAlpha = 1 - i * 0.11;
      ctx.beginPath();
      ctx.arc(px, py, 2.5 - i * 0.16, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(target.x, target.y);
    ctx.lineTo(endX, endY);
    ctx.stroke();

    const headLen = 9;
    const angle = Math.atan2(ny, nx);
    ctx.fillStyle = '#fbbf24';
    ctx.beginPath();
    ctx.moveTo(endX, endY);
    ctx.lineTo(endX - headLen * Math.cos(angle - Math.PI / 6), endY - headLen * Math.sin(angle - Math.PI / 6));
    ctx.lineTo(endX - headLen * Math.cos(angle + Math.PI / 6), endY - headLen * Math.sin(angle + Math.PI / 6));
    ctx.closePath();
    ctx.fill();

    ctx.font = '600 10.5px ui-monospace, Cascadia Code, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.fillStyle = '#fde68a';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText(`${Math.round(speed)} px/s`, endX + 8, endY - 6);
    ctx.restore();
  }

  function render() {
    ctx.clearRect(0, 0, viewportW, viewportH);
    drawBlueprintGrid();
    drawPortalEnergyFields();
    drawCenterBumper();
    drawRipplesAndSparks();
    drawBallsAndTrails();
    drawSlingshotVector();
  }

  /* ==========================================================================
   * Mini-Radar SVG Topology Map & HUD Telemetry
   * ========================================================================== */

  function svgEl(tag, attrs) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, String(v));
    }
    return el;
  }

  function updateRadar(now, force = false) {
    if (!force && now - lastRadarUpdate < 66) return;
    lastRadarUpdate = now;

    const peerList = Array.from(peers.values());
    const allWindows = [{ ...localBounds, isLocal: true, shortId: SHORT_ID }];
    for (const p of peerList) {
      allWindows.push({ ...p, isLocal: false });
    }

    radarCount.textContent = allWindows.length === 1 ? '1 WIN' : `${allWindows.length} WINS`;

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const w of allWindows) {
      minX = Math.min(minX, w.x);
      minY = Math.min(minY, w.y);
      maxX = Math.max(maxX, w.x + w.width);
      maxY = Math.max(maxY, w.y + w.height);
    }

    const worldW = Math.max(maxX - minX, 320);
    const worldH = Math.max(maxY - minY, 200);
    const svgW = 168;
    const svgH = 82;
    const pad = 10;
    const scale = Math.min((svgW - pad * 2) / worldW, (svgH - pad * 2) / worldH);
    const offsetX = (svgW - worldW * scale) / 2;
    const offsetY = (svgH - worldH * scale) / 2;

    const mapX = (gx) => (gx - minX) * scale + offsetX;
    const mapY = (gy) => (gy - minY) * scale + offsetY;

    radarSvg.textContent = '';

    // Draw peer windows first
    for (const w of allWindows) {
      if (w.isLocal) continue;
      const rx = mapX(w.x);
      const ry = mapY(w.y);
      const rw = Math.max(8, w.width * scale);
      const rh = Math.max(6, w.height * scale);
      const isLinked = Object.values(activePortals).some((p) => p && p.peerId === w.id);

      radarSvg.appendChild(svgEl('rect', {
        x: rx.toFixed(1),
        y: ry.toFixed(1),
        width: rw.toFixed(1),
        height: rh.toFixed(1),
        rx: 2,
        fill: isLinked ? 'rgba(34, 211, 238, 0.12)' : 'rgba(148, 163, 184, 0.08)',
        stroke: isLinked ? '#22d3ee' : 'rgba(148, 163, 184, 0.4)',
        'stroke-width': isLinked ? 1.2 : 0.9
      }));
    }

    // Highlight active portal seams
    for (const edge of ['left', 'right', 'top', 'bottom']) {
      const p = activePortals[edge];
      if (!p) continue;
      const isVert = edge === 'top' || edge === 'bottom';
      const stroke = isVert ? '#34d399' : '#22d3ee';
      let x1, y1, x2, y2;
      if (edge === 'right') {
        x1 = x2 = mapX(localBounds.x + localBounds.width);
        y1 = mapY(localBounds.y + p.spanStart);
        y2 = mapY(localBounds.y + p.spanEnd);
      } else if (edge === 'left') {
        x1 = x2 = mapX(localBounds.x);
        y1 = mapY(localBounds.y + p.spanStart);
        y2 = mapY(localBounds.y + p.spanEnd);
      } else if (edge === 'bottom') {
        x1 = mapX(localBounds.x + p.spanStart);
        x2 = mapX(localBounds.x + p.spanEnd);
        y1 = y2 = mapY(localBounds.y + localBounds.height);
      } else {
        x1 = mapX(localBounds.x + p.spanStart);
        x2 = mapX(localBounds.x + p.spanEnd);
        y1 = y2 = mapY(localBounds.y);
      }
      radarSvg.appendChild(svgEl('line', {
        x1: x1.toFixed(1),
        y1: y1.toFixed(1),
        x2: x2.toFixed(1),
        y2: y2.toFixed(1),
        stroke,
        'stroke-width': 2.2,
        'stroke-linecap': 'round'
      }));
    }

    // Draw local window highlighted on top
    const lx = mapX(localBounds.x);
    const ly = mapY(localBounds.y);
    const lw = Math.max(8, localBounds.width * scale);
    const lh = Math.max(6, localBounds.height * scale);
    radarSvg.appendChild(svgEl('rect', {
      x: lx.toFixed(1),
      y: ly.toFixed(1),
      width: lw.toFixed(1),
      height: lh.toFixed(1),
      rx: 2,
      fill: 'rgba(56, 189, 248, 0.2)',
      stroke: '#e0f2fe',
      'stroke-width': 1.3
    }));

    // Subtle "YOU" micro-label centered in local rect if wide enough
    if (lw >= 28 && lh >= 16) {
      const lbl = svgEl('text', {
        x: (lx + lw / 2).toFixed(1),
        y: (ly + lh / 2 + 2.5).toFixed(1),
        fill: 'rgba(224, 242, 254, 0.65)',
        'font-size': 7,
        'font-family': 'ui-monospace, monospace',
        'font-weight': 700,
        'text-anchor': 'middle'
      });
      lbl.textContent = 'YOU';
      radarSvg.appendChild(lbl);
    }

    // Remote balls (from BALL_TELEMETRY)
    for (const [peerId, list] of remoteBallTelemetry.entries()) {
      if (!peers.has(peerId)) continue;
      for (const rb of list) {
        const bx = mapX(rb.globalX);
        const by = mapY(rb.globalY);
        radarSvg.appendChild(svgEl('circle', {
          cx: bx.toFixed(1),
          cy: by.toFixed(1),
          r: 2.8,
          fill: '#fbbf24',
          stroke: '#06090f',
          'stroke-width': 0.7
        }));
      }
    }

    // Local balls
    for (const b of balls) {
      const bx = mapX(localBounds.x + b.x);
      const by = mapY(localBounds.y + b.y);
      radarSvg.appendChild(svgEl('circle', {
        cx: bx.toFixed(1),
        cy: by.toFixed(1),
        r: 3.1,
        fill: '#22d3ee',
        stroke: '#f8fafc',
        'stroke-width': 0.9
      }));
    }
  }

  function updateHud(now) {
    if (now - lastHudUpdate < 65) return;
    lastHudUpdate = now;

    const peerList = Array.from(peers.values());
    if (peerList.length === 0) {
      hudPeerDot.className = 'status-dot status-dot--waiting';
      hudPeerStatus.className = 'telemetry__value telemetry__value--waiting';
      hudPeerStatus.textContent = 'WAITING FOR PEER';
    } else if (peerList.length === 1) {
      const p = peerList[0];
      if (p.hidden) {
        hudPeerDot.className = 'status-dot status-dot--waiting';
        hudPeerStatus.className = 'telemetry__value telemetry__value--waiting';
        hudPeerStatus.textContent = `HIDDEN: ${p.shortId}`;
      } else {
        hudPeerDot.className = 'status-dot status-dot--connected';
        hudPeerStatus.className = 'telemetry__value telemetry__value--connected';
        hudPeerStatus.textContent = `CONNECTED: ${p.shortId}`;
      }
    } else {
      const visibleCount = peerList.filter((p) => !p.hidden).length;
      hudPeerDot.className = visibleCount > 0 ? 'status-dot status-dot--connected' : 'status-dot status-dot--waiting';
      hudPeerStatus.className = visibleCount > 0 ? 'telemetry__value telemetry__value--connected' : 'telemetry__value telemetry__value--waiting';
      hudPeerStatus.textContent = visibleCount === peerList.length
        ? `CONNECTED: ${peerList.length} PEERS`
        : `${visibleCount}/${peerList.length} VISIBLE`;
    }

    const activeEdges = ['left', 'right', 'top', 'bottom']
      .filter((e) => activePortals[e])
      .map((e) => e.toUpperCase());

    if (activeEdges.length === 0) {
      hudPortalSide.className = 'telemetry__value telemetry__value--muted';
      hudPortalSide.textContent = 'NONE';
    } else {
      hudPortalSide.className = 'telemetry__value telemetry__value--portal';
      hudPortalSide.textContent = activeEdges.join(' / ');
    }

    const clusterTotal = getClusterBallCount();
    labelAddBall.textContent = `+ Ball ${Math.min(clusterTotal, MAX_BALLS)}/${MAX_BALLS}`;
    btnAddBall.disabled = clusterTotal >= MAX_BALLS;

    if (balls.length === 1) {
      const b = balls[0];
      const speed = Math.round(Math.hypot(b.vx, b.vy));
      hudBallStatus.textContent = `${Math.round(b.x)},${Math.round(b.y)} · ${speed} px/s`;
    } else if (balls.length > 1) {
      const maxSpd = Math.round(Math.max(...balls.map((b) => Math.hypot(b.vx, b.vy))));
      hudBallStatus.textContent = `${balls.length} LOCAL · MAX ${maxSpd} px/s`;
    } else if (pendingHandoffs.size > 0) {
      hudBallStatus.textContent = 'TRANSIT...';
    } else if (clusterTotal > 0) {
      hudBallStatus.textContent = `IN PEER (${clusterTotal})`;
    } else {
      hudBallStatus.textContent = 'NONE';
    }
  }

  /* ==========================================================================
   * Pointer Slingshot & Control Bindings
   * ========================================================================== */

  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (balls.length === 0) return;

    const rect = canvas.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;

    // Pick closest ball to pointer for slingshot control
    let closest = balls[0];
    let bestDist = Infinity;
    for (const b of balls) {
      const d = Math.hypot(px - b.x, py - b.y);
      if (d < bestDist) {
        bestDist = d;
        closest = b;
      }
    }

    drag.active = true;
    drag.pointerId = e.pointerId;
    drag.targetBallId = closest.id;
    drag.anchorX = px;
    drag.anchorY = py;
    drag.currentX = px;
    drag.currentY = py;
    drag.capturedBall = bestDist <= closest.radius * 3.2;

    canvas.setPointerCapture(e.pointerId);
    hintBar.classList.add('is-dimmed');
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!drag.active || e.pointerId !== drag.pointerId) return;
    const rect = canvas.getBoundingClientRect();
    drag.currentX = e.clientX - rect.left;
    drag.currentY = e.clientY - rect.top;
  });

  function finishDrag(e) {
    if (!drag.active || e.pointerId !== drag.pointerId) return;

    const dx = drag.anchorX - drag.currentX;
    const dy = drag.anchorY - drag.currentY;
    const pullDist = Math.hypot(dx, dy);
    const target = balls.find((b) => b.id === drag.targetBallId);

    if (target && pullDist >= MIN_LAUNCH_PULL) {
      let vx = dx * SLINGSHOT_GAIN;
      let vy = dy * SLINGSHOT_GAIN;
      const speed = Math.hypot(vx, vy);
      if (speed > MAX_SPEED) {
        const s = MAX_SPEED / speed;
        vx *= s;
        vy *= s;
      }
      target.vx = vx;
      target.vy = vy;
      target.entryEdgeImmunity = null;
    }

    if (canvas.hasPointerCapture(e.pointerId)) {
      canvas.releasePointerCapture(e.pointerId);
    }

    drag.active = false;
    drag.pointerId = null;
    drag.targetBallId = null;
    drag.capturedBall = false;
  }

  canvas.addEventListener('pointerup', finishDrag);
  canvas.addEventListener('pointercancel', finishDrag);

  function toggleGravity() {
    gravityMode = gravityMode === 'zero' ? 'earth' : 'zero';
    syncModeButtons();
    sendMessage({ type: 'MODE_SYNC', fromId: TAB_ID, gravityMode, bumperEnabled });
  }

  function toggleVertical() {
    verticalPortalEnabled = !verticalPortalEnabled;
    syncModeButtons();
    recomputePortals();
    syncWindowBounds(true);
  }

  function toggleBumper() {
    bumperEnabled = !bumperEnabled;
    if (bumperEnabled) bumperHitPulse = 0.8;
    syncModeButtons();
    sendMessage({ type: 'MODE_SYNC', fromId: TAB_ID, gravityMode, bumperEnabled });
  }

  function toggleSound() {
    soundEnabled = !soundEnabled;
    if (soundEnabled) {
      ensureAudioContext();
      playPeerConnect();
    }
    syncModeButtons();
  }

  btnSpawn.addEventListener('click', resetCenterBall);
  btnAddBall.addEventListener('click', addExtraBall);
  btnGravity.addEventListener('click', toggleGravity);
  btnVertical.addEventListener('click', toggleVertical);
  btnBumper.addEventListener('click', toggleBumper);
  btnSound.addEventListener('click', toggleSound);

  btnOpenPeer.addEventListener('click', () => {
    const w = Math.max(460, Math.min(720, Math.floor((screen.availWidth || 1280) / 2)));
    const h = Math.max(480, Math.min(820, Math.floor((screen.availHeight || 800) * 0.85)));
    const left = Math.round(window.screenX + window.outerWidth + 6);
    const wrappedLeft = left + w <= (screen.availWidth || 1920) + (screen.availLeft || 0)
      ? left
      : Math.max(0, Math.round(window.screenX - w - 6));
    const top = Math.max(0, Math.round(window.screenY));

    const popup = window.open(
      window.location.href,
      `portaltab-peer-${Date.now()}`,
      `width=${w},height=${h},left=${wrappedLeft},top=${top},resizable=yes,menubar=no,toolbar=no,location=no,status=no`
    );

    if (!popup || popup.closed || typeof popup.closed === 'undefined') {
      showPopupNotice();
    } else {
      popupNotice.hidden = true;
    }
  });

  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    if (e.target && (e.target.tagName === 'BUTTON' || e.target.tagName === 'INPUT')) return;

    switch (e.code) {
      case 'Space':
      case 'KeyR':
        e.preventDefault();
        resetCenterBall();
        break;
      case 'KeyG':
        toggleGravity();
        break;
      case 'KeyV':
        toggleVertical();
        break;
      case 'KeyB':
        toggleBumper();
        break;
      case 'KeyS':
        toggleSound();
        break;
      default:
        break;
    }
  });

  window.addEventListener('resize', resizeCanvas);

  function clearActiveTimers() {
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (startupDiscoveryTimer !== null) {
      window.clearTimeout(startupDiscoveryTimer);
      startupDiscoveryTimer = null;
    }
    if (noticeTimer !== null) {
      window.clearTimeout(noticeTimer);
      noticeTimer = null;
    }
    for (const edge of ['left', 'right', 'top', 'bottom']) {
      if (edgeFlashTimers[edge] !== null) {
        window.clearTimeout(edgeFlashTimers[edge]);
        edgeFlashTimers[edge] = null;
      }
      edgeEls[edge].classList.remove('is-flashing');
    }
    for (const pending of pendingHandoffs.values()) {
      window.clearTimeout(pending.timer);
    }
    pendingHandoffs.clear();
  }

  let tornDown = false;
  function teardown(event) {
    if (tornDown) return;
    clearActiveTimers();

    // If entering bfcache, keep channel alive for instant pageshow restore
    if (event && event.type === 'pagehide' && event.persisted) {
      pausedForBfcache = true;
      sendMessage({
        type: 'HEARTBEAT',
        ...localBounds,
        shortId: SHORT_ID,
        hasBall: balls.length > 0,
        ballCount: balls.length,
        ballSeq: balls.length > 0 ? Math.max(...balls.map((b) => b.seq)) : highestSeenSeq,
        verticalEnabled: verticalPortalEnabled,
        gravityMode,
        bumperEnabled,
        hidden: true
      });
      return;
    }

    tornDown = true;
    sendMessage({
      type: 'PEER_LEAVE',
      id: TAB_ID,
      hadBall: balls.length > 0
    });
    channel.removeEventListener('message', handleChannelMessage);
    channel.close();
    if (reducedMotionQuery) {
      reducedMotionQuery.removeEventListener('change', onReducedMotionChange);
    }
    if (audioCtx) {
      audioCtx.close().catch(() => {});
      audioCtx = null;
    }
  }

  function handleVisibilityChange() {
    if (tornDown) return;
    syncWindowBounds(true);
    if (!document.hidden) {
      lastFrameTime = performance.now();
      recomputePortals();
    }
  }

  function handlePageShow(event) {
    if (!event.persisted || tornDown) return;
    if (pausedForBfcache) {
      pausedForBfcache = false;
      lastFrameTime = performance.now();
      syncWindowBounds(true);
      recomputePortals();
      rafId = window.requestAnimationFrame(tick);
    }
  }

  document.addEventListener('visibilitychange', handleVisibilityChange);
  window.addEventListener('beforeunload', teardown);
  window.addEventListener('pagehide', teardown);
  window.addEventListener('pageshow', handlePageShow);

  /* ==========================================================================
   * Main Loop & Bootstrap
   * ========================================================================== */

  function tick(now) {
    if (tornDown || pausedForBfcache) return;
    const rawDt = (now - lastFrameTime) / 1000;
    lastFrameTime = now;
    const dt = clamp(rawDt, 0, MAX_DT);

    syncWindowBounds(false);
    expireStalePeers();
    stepPhysics(dt);
    broadcastBallTelemetry(now);
    render();
    updateHud(now);
    updateRadar(now);

    rafId = window.requestAnimationFrame(tick);
  }

  syncModeButtons();
  resizeCanvas();
  syncWindowBounds(true);

  startupDiscoveryTimer = window.setTimeout(() => {
    startupDiscoveryTimer = null;
    if (tornDown || pausedForBfcache) return;
    const anyPeerHasBall = Array.from(peers.values()).some((p) => p.hasBall);
    if (balls.length === 0 && pendingHandoffs.size === 0 && !anyPeerHasBall) {
      resetCenterBall();
    }
  }, STARTUP_DISCOVERY_MS);

  rafId = window.requestAnimationFrame(tick);
})();
