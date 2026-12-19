import GLib from 'gi://GLib';
import Clutter from 'gi://Clutter';
import Meta from 'gi://Meta';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import {Simulation, CELL} from './simulation.js';
import {SnowmanWorld} from './snowmen.js';

const CORNER = 12;   // window corner radius: no snow on the rounded corners
const WIN_MAX_PILE = 8, FLOOR_MAX_PILE = 14, MELT = 0.02; // px; px/s
const ALPHA_BUCKETS = 5;

// y of a (possibly wobbling) ledge at x
const ledgeY = (L, x) => L.ya ? L.ya(x) : L.y;

function profileFn(pts) {   // piecewise-linear y(x) over points sorted by x
    return x => {
        if (x <= pts[0].x) return pts[0].y;
        for (let i = 1; i < pts.length; i++) {
            if (x <= pts[i].x) {
                const a = pts[i - 1], b = pts[i], d = b.x - a.x;
                return d > 0 ? a.y + (b.y - a.y) * (x - a.x) / d : b.y;
            }
        }
        return pts[pts.length - 1].y;
    };
}

class Overlay {
    constructor(monitor, ext) {
        this.monitor = monitor;
        this.ext = ext;
        this.sim = new Simulation(monitor.width, monitor.height);
        this.area = new St.DrawingArea({
            x: monitor.x, y: monitor.y, width: monitor.width, height: monitor.height,
            reactive: false, can_focus: false, track_hover: false,
        });
        this.area.connect('repaint', a => this._paint(a));
        Main.layoutManager.addChrome(this.area, {
            affectsStruts: false, trackFullscreen: true,
        });
        this.ledges = [];
        this.floor = {x1: 0, x2: monitor.width, y: monitor.height, ox: 0, max: FLOOR_MAX_PILE,
            pile: new Float32Array(Math.ceil(monitor.width / CELL))};
        this.mouse = null;
        this.world = new SnowmanWorld(monitor.width, monitor.height, this.floor, CELL);
        this.hits = new Map();   // snowman -> reactive hit actor
        this.world.onRemoved = sm => this._dropHit(sm);
        this._cap = 0;
        this.visible = true;
        this.sim.reset(ext.params());
    }

    tick(dt) {
        const m = this.monitor, p = this.ext.pointer;
        const inside = p && p[0] >= m.x && p[0] < m.x + m.width && p[1] >= m.y && p[1] < m.y + m.height;
        this.mouse = inside ? [p[0] - m.x, p[1] - m.y] : null;
        this.ledges = [this.floor, ...this.ext.ledgesFor(m)];
        this.sim.update(dt, this.ext.params(), this.ledges, this.mouse);
        this.t = (this.t ?? 0) + dt;
        // safety net: if the release event was lost, don't stay glued to the cursor
        if ((this.world.held || this.world._grab) && !(this.ext.buttons & Clutter.ModifierType.BUTTON1_MASK)) {
            this.world.release();
            this._disconnectGrab();
        }
        this.world.trainEnabled = this.ext._settings.get_boolean('train');
        this._shakeAndLift();
        const pl = this.ext.pointer;
        this.world.update(dt, this.mouse, pl ? [pl[0] - this.monitor.x, pl[1] - this.monitor.y] : null);
        this._syncHits();
        for (const L of this.ledges) {
            const p = L.pile;
            for (let c = 0; c < p.length - 1; c++) {      // let steep piles slump
                const d = p[c] - p[c + 1];
                if (d > 1.2) { const t = (d - 1.2) * 0.25; p[c] -= t; p[c + 1] += t; }
                else if (d < -1.2) { const t = (-d - 1.2) * 0.25; p[c] += t; p[c + 1] -= t; }
            }
        }
        for (const L of this.ledges)
            for (let c = 0; c < L.pile.length; c++)
                if (L.pile[c] > 0) L.pile[c] = Math.max(0, L.pile[c] - MELT * dt);
        this.area.queue_repaint();
    }

    _paint(area) {
        const cr = area.get_context();
        const s = this.sim;
        cr.setOperator(0); cr.paint(); cr.setOperator(2); // CLEAR then OVER
        const TWO_PI = Math.PI * 2;
        for (let b = 0; b < ALPHA_BUCKETS; b++) {
            const lo = b / ALPHA_BUCKETS, hi = (b + 1) / ALPHA_BUCKETS;
            cr.setSourceRGBA(1, 1, 1, (lo + hi) / 2);
            let any = false;
            for (let i = 0; i < s.n; i++) {
                const a = s.alpha[i];
                if (a < lo || (a >= hi && b < ALPHA_BUCKETS - 1)) continue;
                const r = s.size[i] / 2;
                cr.newSubPath();
                cr.arc(s.x[i], s.y[i], r, 0, TWO_PI);
                any = true;
            }
            if (any) cr.fill();
        }
        cr.setSourceRGBA(1, 1, 1, 0.96);
        for (const L of this.ledges) {
            const c0 = Math.max(0, Math.floor((L.x1 - L.ox) / CELL));
            const c1 = Math.min(L.pile.length, Math.ceil((L.x2 - L.ox) / CELL));
            if (c1 <= c0) continue;
            cr.newPath();
            for (let c = c0; c < c1; c++) {      // every landed flake leaves its own little lump
                const x = Math.max(L.x1, Math.min(L.x2, L.ox + (c + 0.5) * CELL));
                let h = L.pile[c];
                if (L.round) h *= Math.min(1, Math.min(x - L.x1, L.x2 - x) / 10);
                if (h < 0.35) continue;
                const rr = 1 + h * 0.5, ly = ledgeY(L, x);
                cr.moveTo(x + rr, ly - h + rr);
                cr.arc(x, ly - h + rr, rr, 0, Math.PI * 2);
            }
            cr.fill();
        }
        if (this.ext._settings.get_boolean('garland')) this._garland(cr);
        this.world.draw(cr);
        cr.$dispose();
    }

    // Shaken windows drop their snow; a rising dock lifts the floor snow onto itself.
    _shakeAndLift() {
        const w = this.world, H = this.monitor.height;
        for (const L of this.ledges) {
            if (L.shake) {
                for (let c = 0; c < L.pile.length; c++) {
                    const h = L.pile[c];
                    if (h > 0.4) {
                        const x = L.ox + (c + 0.5) * CELL;
                        if (x < L.x1 || x > L.x2) continue;
                        for (let k = 0, n = Math.ceil(h * 0.7); k < n; k++)
                            w.parts.push({x: x + (Math.random() - 0.5) * CELL, y: L.y - Math.random() * h,
                                vx: (Math.random() - 0.5) * 120, vy: -Math.random() * 80,
                                life: 0.5 + Math.random() * 0.9, max: 1.4, size: 1 + Math.random() * 2.2});
                        L.pile[c] = 0;
                    }
                }
            }
            if (L.dock) {
                w.crush(L.x1 - CORNER, L.x2 + CORNER, L.y);
                const f = this.floor, dh = H - L.y;
                if (dh <= 0) continue;
                const c0 = Math.max(0, Math.floor(L.x1 / CELL)), c1 = Math.min(f.pile.length - 1, Math.ceil(L.x2 / CELL));
                for (let c = c0; c <= c1; c++) {
                    if (f.pile[c] <= 0 || f.pile[c] > dh) continue;
                    const dc = Math.floor((c * CELL - L.ox) / CELL);
                    if (dc >= 0 && dc < L.pile.length) L.pile[dc] = Math.min(L.max, L.pile[dc] + f.pile[c]);
                    if (Math.random() < 0.4) w.puff(c * CELL, L.y, 1);
                    f.pile[c] = 0;
                }
            }
        }
    }

    _garland(cr) {
        const style = this.ext._settings.get_string('garland-style');
        const palette = style === 'warm' ? [[1, 0.78, 0.35], [1, 0.65, 0.2], [1, 0.88, 0.55]]
            : style === 'cold' ? [[0.7, 0.85, 1], [0.85, 0.93, 1], [0.55, 0.75, 1]]
            : [[1, 0.2, 0.2], [0.3, 0.85, 0.3], [0.3, 0.55, 1], [1, 0.85, 0.2], [0.9, 0.3, 0.9]];
        const t = this.t ?? 0, TAU = Math.PI * 2;
        for (const L of this.ledges) {
            if (!L.round || L.dock) continue;
            const span = L.x2 - L.x1;
            if (span < 40) continue;
            const swags = Math.max(1, Math.round(span / 110)), sw = span / swags, sag = Math.min(16, sw * 0.16);
            cr.setLineWidth(1.4);
            cr.setSourceRGBA(0.08, 0.2, 0.1, 0.95);
            for (let s = 0; s < swags; s++) {
                const x0 = L.x1 + s * sw;
                cr.newPath(); cr.moveTo(x0, ledgeY(L, x0) + 2);
                for (let k = 1; k <= 16; k++) {
                    const u = k / 16;
                    cr.lineTo(x0 + u * sw, ledgeY(L, x0 + u * sw) + 2 + sag * (1 - (2 * u - 1) ** 2));
                }
                cr.stroke();
            }
            const bulbs = Math.floor(span / 15);
            for (let i = 1; i < bulbs; i++) {
                const x = L.x1 + i * span / bulbs, u = ((x - L.x1) % sw) / sw;
                const y = ledgeY(L, x) + 2 + sag * (1 - (2 * u - 1) ** 2) + 3;
                const col = palette[i % palette.length];
                const glow = 0.55 + 0.45 * Math.sin(t * 3.2 + i * 1.7);
                cr.setSourceRGBA(col[0], col[1], col[2], 0.22 * glow);
                cr.newPath(); cr.arc(x, y, 7, 0, TAU); cr.fill();
                cr.setSourceRGBA(col[0], col[1], col[2], 0.5 + 0.5 * glow);
                cr.newPath(); cr.arc(x, y, 3, 0, TAU); cr.fill();
                cr.setSourceRGBA(1, 1, 1, 0.5 * glow);
                cr.newPath(); cr.arc(x - 0.8, y - 0.9, 0.9, 0, TAU); cr.fill();
            }
        }
    }

    // ---- click / drag input: tiny reactive actors only on top of snowmen ----
    _syncHits() {
        const w = this.world, m = this.monitor;
        for (const sm of w.snowmen) {
            let a = this.hits.get(sm);
            if (!a) {
                a = new St.Widget({reactive: true, track_hover: false, can_focus: false});
                a.connect('button-press-event', (_a, ev) => {
                    if (ev.get_button() !== 1) return Clutter.EVENT_PROPAGATE;
                    const [x, y] = ev.get_coords();
                    w.press(sm, x, y);
                    this._connectGrab();
                    return Clutter.EVENT_STOP;
                });
                Main.layoutManager.addChrome(a, {affectsStruts: false, trackFullscreen: true});
                this.hits.set(sm, a);
            }
            const b = w.bounds(sm);
            a.set_position(Math.round(m.x + b.x), Math.round(m.y + b.y));
            a.set_size(Math.round(b.w), Math.round(b.h));
            a.visible = this.visible;
        }
    }

    _dropHit(sm) {
        const a = this.hits.get(sm);
        if (!a) return;
        this.hits.delete(sm);
        Main.layoutManager.removeChrome(a);
        a.destroy();
    }

    _connectGrab() {
        if (this._cap) return;
        this._cap = global.stage.connect('captured-event', (_s, ev) => {
            const t = ev.type();
            if (t === Clutter.EventType.MOTION) {
                const [x, y] = ev.get_coords();
                this.world.motion(x, y);
            } else if (t === Clutter.EventType.BUTTON_RELEASE) {
                this.world.release();
                this._disconnectGrab();
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });
    }

    _disconnectGrab() {
        if (this._cap) { global.stage.disconnect(this._cap); this._cap = 0; }
    }

    setVisible(v) {
        this.visible = v;
        this.area.visible = v;
        for (const a of this.hits.values()) a.visible = v;
    }

    destroy() {
        this._disconnectGrab();
        for (const sm of [...this.hits.keys()]) this._dropHit(sm);
        Main.layoutManager.removeChrome(this.area);
        this.area.destroy();
    }
}

export default class SnowyExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._overlays = [];
        this.pointer = null;
        this._ledges = [];
        this._piles = new Map();
        this._lastWin = 0;
        this._last = GLib.get_monotonic_time();

        this._buildPanel();
        this._ids = [
            [this._settings, this._settings.connect('changed', () => this._onSettings())],
            [Main.layoutManager, Main.layoutManager.connect('monitors-changed', () => this._rebuild())],
        ];
        this._rebuild();
        this._startLoop();
    }

    disable() {
        this._stopLoop();
        for (const [o, id] of this._ids ?? []) o.disconnect(id);
        this._ids = null;
        this._destroyOverlays();
        this._indicator?.destroy();
        this._indicator = null;
        this._settings = null;
    }

    params() {
        const g = this._settings;
        const lo = (a, b) => Math.min(g.get_double(a), g.get_double(b));
        const hi = (a, b) => Math.max(g.get_double(a), g.get_double(b));
        return {
            count: g.get_int('max-flakes'),
            speedMin: lo('speed-min', 'speed-max'), speedMax: hi('speed-min', 'speed-max'),
            sizeMin: lo('size-min', 'size-max'), sizeMax: hi('size-min', 'size-max'),
            wind: g.get_double('wind'),
        };
    }

    ledgesFor(m) {
        if (!this._settings.get_boolean('window-interaction')) return [];
        const out = [];
        for (const L of this._ledges) {
            const y = L.y - m.y;
            if (y < 40 || y > m.height || (L.dock && y >= m.height - 3)) continue;
            const x1 = L.x1 - m.x, x2 = L.x2 - m.x;
            if (x2 < 0 || x1 > m.width) continue;
            out.push({x1, x2, y, ox: L.ox - m.x, pile: L.pile, max: WIN_MAX_PILE, round: true, dock: L.dock, shake: L.shake,
                ya: L.ya ? (lx => L.ya(lx + m.x) - m.y) : null});
        }
        return out;
    }

    // Visible pill of Dash to Dock (follows auto-hide / slide animation).
    _dockRects() {
        const out = [];
        try {
            const find = (a, depth) => {
                if (a.has_style_class_name?.('dash-background')) return a;
                if (depth > 6) return null;
                for (const c of a.get_children()) { const r = find(c, depth + 1); if (r) return r; }
                return null;
            };
            let i = 0;
            for (const c of Main.layoutManager.uiGroup.get_children()) {
                if (c.name !== 'dashtodockContainer' || !c.visible) continue;
                const bg = find(c, 0);
                if (!bg) continue;
                const r = bg.get_transformed_extents();
                if (r.size.width > 50)
                    out.push({id: `dock:${i++}`, x: r.origin.x, y: r.origin.y, w: r.size.width, h: r.size.height,
                        skip: false, dock: true});
            }
        } catch (_e) { /* no dock */ }
        return out;
    }

    // Top edge of a window as drawn by compiz-windows-effect (wobbly): global points, or null.
    _wobblyTop(actor, f) {
        try {
            const fx = actor.get_effect('wobbly-compiz-effect');
            const rows = fx?.deformedObjects;
            if (!rows || !fx.wobblyModel || !rows[0]) return null;
            const [ax, ay] = actor.get_position();
            const sx = actor.width / (fx.width || actor.width), sy = actor.height / (fx.height || actor.height);
            const offY = f.y - ay;
            const pts = rows[0].map(p => ({
                x: ax + (p[0] + fx.deltaX) * sx,
                y: ay + (p[1] + fx.deltaY) * sy + offY,
            }));
            if (pts.length < 2) return null;
            const n = pts.length - 1, offX = f.x - ax;
            const at = lx => {      // drawn global x of buffer-local x
                const t = Math.max(0, Math.min(n, lx / fx.width * n)), i = Math.min(n - 1, Math.floor(t));
                return pts[i].x + (pts[i + 1].x - pts[i].x) * (t - i);
            };
            const wl = at(offX), wr = at(offX + f.width);
            pts.sort((a, b) => a.x - b.x);
            return {pts, wl, wr};
        } catch (_e) { return null; }
    }

    _collectWindows() {
        const ws = global.workspace_manager.get_active_workspace();
        const wins = []; // bottom -> top stacking order
        for (const actor of global.get_window_actors()) {
            const w = actor.meta_window;
            if (!w || w.minimized || !actor.visible) continue;
            if (!w.located_on_workspace(ws)) continue;
            const t = w.get_window_type();
            if (t !== Meta.WindowType.NORMAL && t !== Meta.WindowType.DIALOG &&
                t !== Meta.WindowType.MODAL_DIALOG) continue;
            const f = w.get_frame_rect();
            const full = w.is_fullscreen();
            const maxed = typeof w.is_maximized === 'function'
                ? w.is_maximized()
                : (w.maximized_horizontally && w.maximized_vertically);
            wins.push({id: w.get_id(), x: f.x, y: f.y, w: f.width, h: f.height, skip: full || maxed || f.width < 50,
                wob: this._wobblyTop(actor, f)});
        }
        for (const d of this._dockRects()) wins.push(d);
        const ledges = [];
        const alive = new Set();
        for (let i = 0; i < wins.length; i++) {
            const a = wins[i];
            if (a.skip) continue;
            alive.add(a.id);
            let rec = this._piles.get(a.id);
            const cols = Math.ceil(a.w / CELL);
            if (!rec || rec.pile.length !== cols) {
                rec = {pile: new Float32Array(cols), lx: a.x, ly: a.y};
                this._piles.set(a.id, rec);
            }
            rec.shake = !a.dock && Math.hypot(a.x - rec.lx, a.y - rec.ly) > 22;   // dragged fast = shaken
            rec.lx = a.x; rec.ly = a.y;
            // visible parts of the top edge: subtract windows stacked above
            let segs = a.wob ? [[a.wob.wl + CORNER, a.wob.wr - CORNER]] : [[a.x + CORNER, a.x + a.w - CORNER]];
            for (let j = i + 1; j < wins.length && segs.length; j++) {
                const b = wins[j];
                if (a.y < b.y || a.y > b.y + b.h) continue;
                const next = [];
                for (const [s1, s2] of segs) {
                    if (b.x + b.w <= s1 || b.x >= s2) { next.push([s1, s2]); continue; }
                    if (b.x > s1) next.push([s1, b.x]);
                    if (b.x + b.w < s2) next.push([b.x + b.w, s2]);
                }
                segs = next;
            }
            const ya = a.wob ? profileFn(a.wob.pts) : null;
            for (const [s1, s2] of segs) {
                if (s2 - s1 > 4)
                    ledges.push({x1: s1, x2: s2, y: ya ? ya((s1 + s2) / 2) : a.y, ya, ox: a.wob ? a.wob.wl : a.x,
                        pile: rec.pile, dock: a.dock, shake: rec.shake});
            }
        }
        for (const id of [...this._piles.keys()]) if (!alive.has(id)) this._piles.delete(id);
        this._ledges = ledges;
    }

    _onSettings() {
        this._indicatorSwitch?.setToggleState(!this._settings.get_boolean('paused'));
        const hadLoop = !!this._loop;
        this._rebuild();
        if (hadLoop) this._startLoop();
    }

    _rebuild() {
        this._destroyOverlays();
        const mons = this._settings.get_boolean('main-monitor-only')
            ? [Main.layoutManager.primaryMonitor] : Main.layoutManager.monitors;
        this._overlays = mons.filter(Boolean).map(m => new Overlay(m, this));
    }

    _destroyOverlays() {
        for (const o of this._overlays ?? []) o.destroy();
        this._overlays = [];
    }

    _startLoop() {
        this._stopLoop();
        const ms = Math.round(1000 / this._settings.get_int('fps'));
        this._last = GLib.get_monotonic_time();
        this._loop = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
            try { this._tick(); } catch (e) { console.error(`Snowy: ${e}`); }
            return GLib.SOURCE_CONTINUE;
        });
        GLib.Source.set_name_by_id(this._loop, '[snowy] tick');
    }

    _stopLoop() {
        if (this._loop) { GLib.source_remove(this._loop); this._loop = 0; }
    }

    _tick() {
        const now = GLib.get_monotonic_time();
        const dt = (now - this._last) / 1e6;
        this._last = now;
        const hidden = this._settings.get_boolean('paused') || Main.sessionMode.isLocked;
        for (const o of this._overlays) o.setVisible(!hidden);
        if (hidden) return;
        const [px, py, mods] = global.get_pointer();
        this.pointer = [px, py];
        this.buttons = mods;
        if (Main.overview.visible) this._ledges = [];   // windows are rearranged in the overview
        else this._collectWindows();
        for (const o of this._overlays) o.tick(dt);
    }

    _buildPanel() {
        this._indicator = new PanelMenu.Button(0.0, 'Snowy', false);
        this._indicator.add_child(new St.Label({text: '❄', y_align: 2, style_class: 'system-status-icon'}));
        const sw = new PopupMenu.PopupSwitchMenuItem('Snowy', !this._settings.get_boolean('paused'));
        sw.connect('toggled', (_i, state) => this._settings.set_boolean('paused', !state));
        this._indicatorSwitch = sw;
        this._indicator.menu.addMenuItem(sw);
        this._indicator.menu.addAction('Send a train 🚂', () => this._overlays[0]?.world.startTrain());
        this._indicator.menu.addAction('Settings…', () => this.openPreferences());
        Main.panel.addToStatusArea(this.uuid, this._indicator);
    }
}
