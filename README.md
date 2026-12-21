# PortalTab (2-Window Edition) — Cross-Window Physics Handoff

A zero-dependency cross-window physics sandbox built strictly with **Vanilla HTML5, CSS3, and ES6+ JavaScript**. Two browser windows placed side-by-side share a real-time `BroadcastChannel` link so balls can be slingshotted across viewport boundaries with continuous screen-space coordinates, pulsing energy portals, synthesized Web Audio chimes, a live desktop topology mini-radar, and strict single-owner anti-duplication handoff.

---

## Project Structure

| File | Purpose |
| :--- | :--- |
| `index.html` | Full-viewport `<canvas>`, four portal-edge overlay elements, floating telemetry HUD, control cluster with `<kbd>` hints, inline SVG favicon, popup notice, and bottom-right SVG **Topology** mini-radar. |
| `styles.css` | Full-viewport zero-overflow layout (`100vw`, `100vh`, `overflow: hidden`), precision lab aesthetic, color-coded active toggle states, pulsing portal-edge glows, `<kbd>` badges, and translucent mini-radar styling. |
| `app.js` | `BroadcastChannel('portaltab-sync')` messaging, `getWindowBounds(id)` screen-space sync, delta-time Euler physics (`requestAnimationFrame`), multi-ball array (up to 5 balls) with per-ball anti-duplication handoff, dynamic portal energy fields & spark bursts, velocity heat/stretch, desktop-aligned blueprint grid, optional Web Audio synthesizer, `Gravity`/`Bumper` toys, SVG mini-radar, `1200ms` heartbeat expiry, and `beforeunload` teardown. |
| `README.md` | Two-window setup instructions, new features summary, screenshot/GIF placeholders, architecture overview, and exact code-referenced answers for Question 01 and Question 02. |

---

## Two-Window Side-by-Side Setup

> **Important:** Open the URL in **two separate browser windows placed side-by-side** (not two tabs inside the same window). Only separate windows have distinct screen positions (`window.screenX`, `window.screenY`) so PortalTab can detect which viewport edges touch and illuminate the active portal border.
>
> **Tip:** Serve the folder over `http://localhost` for the most consistent `BroadcastChannel` origin sharing across all browsers (some browsers restrict `BroadcastChannel` behavior across separate `file://` windows).
>
> **DevTools note:** Vertical alignment uses `window.outerHeight - window.innerHeight` to estimate top browser chrome. If you dock DevTools to the bottom of one window, that difference inflates and shifts the ball's `y` offset—undock DevTools (or dock it as a separate window) for exact physical alignment.

### Option A — Local Static Server (Recommended)
```bash
# Python 3
python -m http.server 8080

# Or Node.js (if npx is available)
npx serve -l 8080 .
```
1. Open `http://localhost:8080` in your first browser window.
2. Click **`+ Window`** in the top-right HUD, **or** open a **new separate browser window** (not a new tab in the same window) at `http://localhost:8080` and drag/snap both windows side-by-side.
3. If your browser blocks the popup, an inline notice appears—simply open a second separate window manually and navigate to the same URL.
4. Once both windows are within `140px` horizontally (with at least `56px` vertical overlap), the shared overlap segment illuminates with an animated cyan energy field and drifting portal sparks, and the HUD flips from `WAITING FOR PEER` to `CONNECTED: <peerId>`.
5. Click and drag anywhere on the canvas to pull the slingshot vector and release to launch the ball through the open portal.

### Controls & Keyboard Shortcuts
| Action | Control / Shortcut |
| :--- | :--- |
| Slingshot launch | Click & drag anywhere on canvas, then release |
| Reset to 1 centered ball | **`Reset`** (`Space` / `R`) |
| Add extra ball (multi-ball cascade, max 5) | **`+ Ball 1/5`** |
| Toggle Gravity (`Zero-G` / `Earth 980 px/s²`) | **`Zero-G` / `Earth`** (`G`) |
| Toggle Vertical Portals (`top` / `bottom`) | **`Vertical`** (`V`) |
| Toggle Center Bumper obstacle | **`Bumper`** (`B`) |
| Toggle synthesized Web Audio chimes (default Off) | **`Sound: Off / On`** (`S`) |
| Open second synchronized window | **`+ Window`** |

---

## New Features

- **Portal Energy Field & Crossing FX:** Active portals render an animated wave ribbon and inward-drifting ambient sparks strictly along the *exact shared overlap segment*. Crossing emits a double luminous shockwave ring + 14-spark burst aligned at the crossing coordinate (`globalY`).
- **Velocity Heat & Squash/Stretch:** Balls stretch subtly along their velocity vector (volume-preserving) and shift core/trail tint dynamically from calm cyan → sky-white → electric amber at high launch speeds.
- **Desktop-Locked Coordinate Blueprint Grid:** Grid lines and tiny edge-axis `X` / `Y` ruler ticks are anchored to global screen coordinates (`localBounds.x`, `localBounds.y`) so adjacent windows visibly lock into one shared coordinate plane.
- **Optional Web Audio API "Portal Chime" (Zero Files):** Default Off; `AudioContext` initializes only on user gesture. Synthesizes speed-pitched wall bounce ticks, two-tone harmonic portal shimmers + filtered whoosh, bumper pings, peer-connect chimes, and disconnect thuds.
- **Live Cross-Window Physics Toys:**
  - **Gravity Toggle (`Zero-G` / `Earth`):** Switches smoothly between floating arcade physics and bouncy `980 px/s²` parabolic arcs synced across windows via `MODE_SYNC`.
  - **Multi-Ball Frenzy (`+ Ball`, capped at `5`):** Adds extra balls with elastic ball-to-ball collisions; each ball carries its own `id`, `seq`, `transferId`, `entryEdgeImmunity`, and cooldown guard.
  - **Center Bumper (`B`):** Places a glowing violet energizer bumper in the center of each window (synced via `MODE_SYNC`) for cross-window ricochet chains.
- **SVG Mini-Radar Topology Map:** Bottom-right radar scales all connected windows in real desktop coordinates, highlights this window (`YOU`) and active portal seams, and tracks both local (cyan) and remote (amber) balls via throttled `~15Hz` `BALL_TELEMETRY` broadcasts.

---

## Demo Screenshots & GIF Placeholders

> Replace these placeholders after capturing your side-by-side recording:

- `![PortalTab Side-by-Side Connected State](docs/screenshots/connected-side-by-side.png)` — Two windows snapped side-by-side showing the shared blueprint grid, animated cyan overlap energy seam, and **TOPOLOGY** mini-radar.
- `![PortalTab Cross-Window Handoff](docs/screenshots/handoff-transit.gif)` — Ball slingshotted across the shared boundary with shockwave bloom, 14-spark burst, velocity heat/stretch, and zero duplication.
- `![PortalTab Earth Gravity & Bumper Chain](docs/screenshots/earth-bumper-multiball.png)` — Multi-ball cascade arcing under Earth gravity across glowing center bumpers and emerald `TOP` / `BOTTOM` portals.

---

## Architecture Overview

```text
┌─────────────────────────┐          BroadcastChannel          ┌─────────────────────────┐
│       Window A          │         ('portaltab-sync')         │       Window B          │
│  TAB_ID = crypto UUID   │ ◄─── HEARTBEAT (140ms / move) ───► │  TAB_ID = crypto UUID   │
│  Active: RIGHT portal   │ ◄─── BALL_TELEMETRY (~15Hz) ─────► │  Active: LEFT portal    │
│  balls[] (0..5 local)   │ ◄─── MODE_SYNC (gravity/bumper) ─► │  balls[] (0..5 local)   │
│                         │ ──── BALL_HANDOFF (transferId) ──► │                         │
│                         │ ◄─── BALL_HANDOFF_ACK ──────────── │                         │
│                         │ ◄─── BALL_CLAIM / PEER_LEAVE ────► │                         │
└─────────────────────────┘                                    └─────────────────────────┘
```

1. **Identity & Channel (`app.js:48-61`):** Each window generates a unique UUID via `crypto.randomUUID()` (with fallback) and joins `new BroadcastChannel('portaltab-sync')`.
2. **Coordinate System (`app.js:67-78`):** `getWindowBounds(id)` estimates browser chrome offsets to convert local viewport coordinates into a shared global screen-space rectangle.
3. **Peer Discovery, Visibility & Portal Detection (`app.js:569-772`):** Windows broadcast `HEARTBEAT` every `140ms` (with `hidden: document.hidden` immediately on `visibilitychange` at `app.js:2502-2510`). Hidden/minimized peers stay listed without tripping the `1200ms` timeout, close their portals immediately, and are removed cleanly on `PEER_LEAVE`. `recomputePortals()` enforces symmetric vertical portals (`verticalPortalEnabled && peer.verticalEnabled`) and crops both the canvas energy field and CSS `.portal-edge__glow` strip to `[spanStart, spanEnd]`.
4. **Live Radar Telemetry & Mode Sync (`app.js:597-616`, `app.js:1141-1156`, `app.js:2057-2193`):** `BALL_TELEMETRY` broadcasts global ball coordinates ~15x/sec so idle windows track remote balls on the SVG mini-radar. `MODE_SYNC` keeps `gravityMode` and `bumperEnabled` aligned across windows.
5. **Delta-Time Physics Loop (`app.js:1332-1532`, `app.js:2531-2546`):** `requestAnimationFrame` clamps `dt` to `MAX_DT = 0.05s` (`50ms`), updates ambient portal sparks, shockwaves, bumper collisions, wall/portal edges, and elastic ball-to-ball collisions. `prefers-reduced-motion` suppresses only pulses, sparks, waves, shake, and squash—physics is unchanged.
6. **Single-`ballId` Anti-Duplication & Exit Cleanup (`app.js:783-1084`, `app.js:1176-1248`, `app.js:2436-2499`):** Incoming handoffs upsert by `ballId`, preserve raw `(vx, vy)`, re-ACK duplicate `transferId`s, reject cancelled/pre-reset transfers, and rollback on missing ACK by reusing `ballId` and sending `BALL_HANDOFF_CANCEL` while ignoring late ACKs. `teardown()` cancels `rAF` and all timers, removes listeners, closes `audioCtx` and the channel, and handles bfcache `pagehide`/`pageshow`.

---

## Code-Referenced Answers (Question 01 & Question 02)

### Question 01

> *"What exact values are you sending over BroadcastChannel when the ball crosses over? If Window B is placed slightly lower than Window A on my screen, show me where you adjust the ball's y position so it lines up."*

#### 1. Exact payload sent over `BroadcastChannel('portaltab-sync')` (`app.js:988-1002`)
When a ball crosses an open portal edge, `initiateHandoff(ballIndex, exitEdge, portal)` sends this exact `BALL_HANDOFF` object:

```js
sendMessage({
  type: 'BALL_HANDOFF',
  transferId,          // unique UUID generated via generateId() (app.js:917)
  ballId: outgoing.id, // unique ball ID for upsert / at-most-once ownership
  seq: nextSeq,        // monotonically increasing sequence number (app.js:918)
  fromId: TAB_ID,      // sender window UUID
  toId: portal.peerId, // target peer window UUID
  exitEdge,            // 'left' | 'right' | 'top' | 'bottom'
  entryEdge,           // OPPOSITE_EDGE[exitEdge] (app.js:922)
  globalX,             // localBounds.x + outgoing.x (app.js:923)
  globalY,             // localBounds.y + outgoing.y (app.js:924)
  vx: outgoing.vx,     // raw horizontal velocity (px/s, preserved unchanged)
  vy: outgoing.vy,     // raw vertical velocity (px/s, preserved unchanged)
  radius: outgoing.radius // ball radius in px
});
```

#### 2. How the ball's `y` position is adjusted when Window B sits lower than Window A
1. **Both windows compute their inner viewport origin in screen coordinates (`app.js:67-78`):**
   `getWindowBounds(id)` compensates for browser chrome (`chromeOffsetX = (window.outerWidth - window.innerWidth) / 2`, `chromeOffsetY = window.outerHeight - window.innerHeight`) to produce `x = window.screenX + chromeOffsetX` and `y = window.screenY + chromeOffsetY`.
2. **Sender converts local `y` to screen-space `globalY` (`app.js:923-924`):**
   ```js
   const globalX = localBounds.x + outgoing.x;
   const globalY = localBounds.y + outgoing.y;
   ```
3. **Receiver refreshes its own bounds and subtracts `localBounds.y` (`app.js:1037-1043`):**
   ```js
   localBounds = getWindowBounds(TAB_ID);

   const r = msg.radius || BALL_RADIUS;
   let x = clamp(msg.globalX - localBounds.x, r + 4, Math.max(r + 4, viewportW - r - 4));
   let y = clamp(msg.globalY - localBounds.y, r + 4, Math.max(r + 4, viewportH - r - 4));
   const vx = msg.vx;
   const vy = msg.vy;
   ```
   **Concrete example:** If Window A starts at `y = 100` and the ball crosses at local `outgoing.y = 300`, Window A sends `globalY = 400`. If Window B sits `120px` lower on your screen (`localBounds.y = 220`), Window B computes `y = 400 - 220 = 180`—so the ball emerges at the exact same physical monitor height (`220 + 180 = 400`), clamped safely inside `[r + 4, viewportH - r - 4]`, with raw `vx` and `vy` preserved unchanged.

---

### Question 02

> *"Walk me through the exact frame where the ball hits the portal edge. How do you stop the first window from sending multiple handoff messages and spawning duplicate balls?"*

#### Frame-by-frame walkthrough (e.g., ball exiting Window A's `RIGHT` portal edge)
1. **Physics step moves the ball onto/past the edge (`app.js:1384-1385`):**
   Inside `stepPhysics(dt)` (called by `tick(now)` at `app.js:2531-2546`), each ball advances by clamped delta time (`MAX_DT = 0.05s`): `b.x += b.vx * dt; b.y += b.vy * dt;`.
2. **Edge, direction, and portal aperture checks (`app.js:1424-1428`):**
   ```js
   if (b.x + r >= viewportW) {
     const p = activePortals.right;
     if (p && b.vx > 0 && isWithinPortalAperture(p, b.y, r)) {
       if (initiateHandoff(i, 'right', p)) continue;
     }
   ```
   When `initiateHandoff(i, 'right', p)` returns `true`, the loop executes `continue`, skipping the solid-wall bounce block immediately below it (`app.js:1429-1437`).
3. **Window A checks per-ball re-entry gates (`app.js:912-915`):**
   `initiateHandoff()` refuses to fire if `!outgoing`, `outgoing.handoffInFlight === true`, `Date.now() < outgoing.transferCooldownUntil` (`HANDOFF_COOLDOWN_MS = 180ms`), or `outgoing.entryEdgeImmunity === exitEdge`.
4. **Window A generates a unique transfer token and relinquishes ownership *before* sending (`app.js:917-930`):**
   - Creates `transferId = generateId()` and increments `nextSeq = Math.max(ballSeq, highestSeenSeq) + 1`.
   - Marks `outgoing.handoffInFlight = true`, **immediately removes it from `balls` (`balls.splice(ballIndex, 1)`)**, and records `transferId` via `rememberTransferId(transferId)` (`app.js:272-281`).
   - Because that ball is already gone from `balls[]` before `sendMessage()` fires at `app.js:988-1002`, the next `requestAnimationFrame` tick cannot emit a second handoff message for it.
5. **Window B receives, deduplicates, upserts, preserves raw velocity, and acknowledges (`app.js:1007-1084`):**
   - Ignores messages where `msg.toId !== TAB_ID`, cancelled transfers (`cancelledTransferIds.has(msg.transferId)`), or stale pre-reset transfers (`msg.seq < lastClaimSeq`) (`app.js:1008-1016`).
   - On duplicate `msg.transferId`, **re-sends `BALL_HANDOFF_ACK`** without spawning a copy (`app.js:1019-1028`).
   - Places the ball cleanly inside the entry wall (`x = r + 4` for `'left'`), preserves exact raw `vx` and `vy` (no speed boost!), **upserts by `ballId`** via `upsertBall()` (`app.js:783-825`, `app.js:1056-1066`), sets `entryEdgeImmunity: msg.entryEdge`, and sets `transferCooldownUntil: Date.now() + HANDOFF_COOLDOWN_MS`.
   - Immediately sends back `BALL_HANDOFF_ACK` (`app.js:1077-1083`) so Window A cancels its `450ms` `rollbackTimer`.
6. **Missing ACK, reset, and peer-close safeguards:**
   - **Missing/delayed ACK (`app.js:945-971`, `app.js:1164-1188`):** If no ACK arrives within `450ms`, Window A records `transferId` in `cancelledTransferIds`, sends `BALL_HANDOFF_CANCEL` so Window B drops any late-accepted copy of `ballId`, restores the ball locally **reusing `saved.ballId`**, and ignores any subsequent late `BALL_HANDOFF_ACK` for that `transferId`.
   - **Manual reset or simultaneous startup:** `BALL_CLAIM` (`app.js:1190-1212`) advances `lastClaimSeq` and clears superseded balls/pending transfers deterministically.
   - **Mid-flight peer close:** `PEER_LEAVE` (`app.js:1214-1248`), per-transfer `pendingHandoffs` rollback reusing `saved.ballId`, and `expireStalePeers()` (`app.js:618-645`, skipping hidden peers) prevent both duplication and loss.
