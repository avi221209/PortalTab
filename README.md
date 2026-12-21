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
3. **Peer Discovery & Portal Detection (`app.js:517-695`):** Windows broadcast `HEARTBEAT` every `140ms` (and immediately on move/resize). Silent peers expire after `1200ms` via `expireStalePeers()`. `recomputePortals()` checks proximity (`140px`) and perpendicular overlap (`56px`) to activate portals and compute the exact aperture `[spanStart, spanEnd]`.
4. **Live Radar Telemetry & Mode Sync (`app.js:544-563`, `app.js:997-1012`, `app.js:1883-2019`):** `BALL_TELEMETRY` broadcasts global ball coordinates ~15x/sec so idle windows track remote balls on the SVG mini-radar. `MODE_SYNC` keeps `gravityMode` and `bumperEnabled` aligned across windows.
5. **Delta-Time Physics Loop (`app.js:1163-1363`, `app.js:2274-2287`):** `requestAnimationFrame` clamps `dt` to `MAX_DT = 0.05s` (`50ms`), updates ambient portal sparks, shockwaves, bumper collisions, wall/portal edges, and elastic ball-to-ball collisions.
6. **Per-Ball Anti-Duplication & Recovery (`app.js:791-944`, `app.js:1030-1085`, `app.js:2252-2266`):** Every crossing uses a unique `transferId`, `ballId`, monotonic `seq`, immediate removal from local `balls[]`, `processedTransferIds` deduplication, `entryEdgeImmunity`, `180ms` cooldown, `450ms` ACK rollback, and `PEER_LEAVE` rescue.

---

## Code-Referenced Answers (Question 01 & Question 02)

### Question 01

> *"What exact values are you sending over BroadcastChannel when the ball crosses over? If Window B is placed slightly lower than Window A on my screen, show me where you adjust the ball's y position so it lines up."*

#### 1. Exact payload sent over `BroadcastChannel('portaltab-sync')` (`app.js:853-867`)
When a ball crosses an open portal edge, `initiateHandoff(ballIndex, exitEdge, portal)` sends this exact `BALL_HANDOFF` object:

```js
sendMessage({
  type: 'BALL_HANDOFF',
  transferId,          // unique UUID generated via generateId() (app.js:797)
  ballId: outgoing.id, // unique ball ID for multi-ball anti-duplication
  seq: nextSeq,        // monotonically increasing sequence number (app.js:798)
  fromId: TAB_ID,      // sender window UUID
  toId: portal.peerId, // target peer window UUID
  exitEdge,            // 'left' | 'right' | 'top' | 'bottom'
  entryEdge,           // OPPOSITE_EDGE[exitEdge] (app.js:802)
  globalX,             // localBounds.x + outgoing.x (app.js:803)
  globalY,             // localBounds.y + outgoing.y (app.js:804)
  vx: outgoing.vx,     // horizontal velocity (px/s)
  vy: outgoing.vy,     // vertical velocity (px/s)
  radius: outgoing.radius // ball radius in px
});
```

#### 2. How the ball's `y` position is adjusted when Window B sits lower than Window A
1. **Both windows compute their inner viewport origin in screen coordinates (`app.js:67-78`):**
   `getWindowBounds(id)` compensates for browser chrome (`chromeOffsetX = (window.outerWidth - window.innerWidth) / 2`, `chromeOffsetY = window.outerHeight - window.innerHeight`) to produce `x = window.screenX + chromeOffsetX` and `y = window.screenY + chromeOffsetY`.
2. **Sender converts local `y` to screen-space `globalY` (`app.js:803-804`):**
   ```js
   const globalX = localBounds.x + outgoing.x;
   const globalY = localBounds.y + outgoing.y;
   ```
3. **Receiver refreshes its own bounds and subtracts `localBounds.y` (`app.js:892-897`):**
   ```js
   localBounds = getWindowBounds(TAB_ID);

   const r = msg.radius || BALL_RADIUS;
   const minEntrySpeed = 95;
   let x = clamp(msg.globalX - localBounds.x, r + 4, Math.max(r + 4, viewportW - r - 4));
   let y = clamp(msg.globalY - localBounds.y, r + 4, Math.max(r + 4, viewportH - r - 4));
   ```
   **Concrete example:** If Window A starts at `y = 100` and the ball crosses at local `outgoing.y = 300`, Window A sends `globalY = 400`. If Window B sits `120px` lower on your screen (`localBounds.y = 220`), Window B computes `y = 400 - 220 = 180`—so the ball emerges at the exact same physical monitor height (`220 + 180 = 400`), clamped safely inside `[r + 4, viewportH - r - 4]`.

---

### Question 02

> *"Walk me through the exact frame where the ball hits the portal edge. How do you stop the first window from sending multiple handoff messages and spawning duplicate balls?"*

#### Frame-by-frame walkthrough (e.g., ball exiting Window A's `RIGHT` portal edge)
1. **Physics step moves the ball onto/past the edge (`app.js:1215-1216`):**
   Inside `stepPhysics(dt)` (called by `tick(now)` at `app.js:2274-2287`), each ball advances by clamped delta time (`MAX_DT = 0.05s`): `b.x += b.vx * dt; b.y += b.vy * dt;`.
2. **Edge, direction, and portal aperture checks (`app.js:1255-1259`):**
   ```js
   if (b.x + r >= viewportW) {
     const p = activePortals.right;
     if (p && b.vx > 0 && isWithinPortalAperture(p, b.y, r)) {
       if (initiateHandoff(i, 'right', p)) continue;
     }
   ```
   When `initiateHandoff(i, 'right', p)` returns `true`, the loop executes `continue`, skipping the solid-wall bounce block immediately below it (`app.js:1260-1268`).
3. **Window A checks per-ball re-entry gates (`app.js:792-795`):**
   `initiateHandoff()` refuses to fire if `!outgoing`, `outgoing.handoffInFlight === true`, `Date.now() < outgoing.transferCooldownUntil` (`HANDOFF_COOLDOWN_MS = 180ms`), or `outgoing.entryEdgeImmunity === exitEdge`.
4. **Window A generates a unique transfer token and relinquishes ownership *before* sending (`app.js:797-810`):**
   - Creates `transferId = generateId()` and increments `nextSeq = Math.max(ballSeq, highestSeenSeq) + 1`.
   - Marks `outgoing.handoffInFlight = true`, **immediately removes it from `balls` (`balls.splice(ballIndex, 1)`)**, and records `transferId` via `rememberTransferId(transferId)` (`app.js:237-246`).
   - Because that ball is already gone from `balls[]` before `sendMessage()` fires at `app.js:853-867`, the next `requestAnimationFrame` tick cannot emit a second handoff message for it.
5. **Window B receives, deduplicates, guards against bounce-back, and acknowledges (`app.js:872-944`):**
   - Ignores messages where `msg.toId !== TAB_ID` (`app.js:873`).
   - Rejects duplicate `msg.transferId` values via `rememberTransferId(msg.transferId)` (`app.js:876-878`, bounded `Set` + FIFO queue of `96` IDs).
   - Rejects any duplicate `msg.ballId` already owned locally (`app.js:881-883`).
   - Places the ball cleanly inside the entry wall (`x = r + 4` for `'left'`), enforces inward speed (`minEntrySpeed = 95`), sets `entryEdgeImmunity: msg.entryEdge` (cleared only once the ball moves `2.2 * radius` clear of that edge or is manually slingshotted), and sets `transferCooldownUntil: Date.now() + HANDOFF_COOLDOWN_MS` (`app.js:901-927`).
   - Immediately sends back `BALL_HANDOFF_ACK` (`app.js:937-943`) so Window A cancels its `450ms` `rollbackTimer` (`app.js:825-840`).
6. **Additional duplicate/loss safeguards:**
   - **Manual reset or simultaneous startup:** `BALL_CLAIM` (`app.js:1030-1050`) ensures any peer holding a lower `seq` (or equal `seq` with a lexicographically larger `TAB_ID`) drops its ball immediately.
   - **Mid-flight peer close or crash:** `PEER_LEAVE` (`app.js:1052-1085`), per-transfer `pendingHandoffs` rollback timers (`app.js:825-840`), and `expireStalePeers()` (`app.js:565-590`) safely recover in-flight or orphaned balls using `saved.exitEdge` so they neither duplicate nor vanish.
