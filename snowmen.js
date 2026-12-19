// Rolling / draggable / stackable snowballs and snowmen (monitor-local coordinates).
// Pure logic + cairo drawing; input actors are managed by the caller via the hooks.

const R_MIN = 5, R_MAX = 16, ROLL_ZONE = 10, ROLL_DWELL = 0.45, ROLL_GROW = 0.009;
const MAX_SNOWMEN = 8, MAX_BALLS = 3, GRAVITY = 1500, FLOOR_GAP = 2, DRAG_THRESHOLD = 6;
const TAU = Math.PI * 2;

const rnd = (a, b) => a + Math.random() * (b - a);

export class SnowmanWorld {
    /**
     * @param w,h monitor size
     * @param floor floor ledge ({pile:Float32Array,...}) – snow is taken from it by rolling balls
     * @param cell pile cell width
     */
    constructor(w, h, floor, cell) {
        this.w = w; this.h = h; this.floor = floor; this.cell = cell;
        this.base = h - FLOOR_GAP;
        this.snowmen = [];   // {x, balls:[{r,rot,y,vy,squash}]}
        this.dwell = 0;      // seconds the pointer has rested on the very bottom edge
        this.armed = true;   // must leave the edge before the next ball
        this.rolling = null; // {x, dist, idle, ball}
        this.held = null;    // {ball, x, y, vx, tilt}
        this.parts = [];     // particles
        this._prev = null;
        this._grab = null;
        this.train = null;
        this.trainEnabled = true;
        this.trainTimer = rnd(120, 300);   // seconds until the next random train
    }

    // ---------- the rare train ----------
    startTrain() {
        if (this.train) return;
        const dir = Math.random() < 0.5 ? 1 : -1, cars = 2 + Math.floor(Math.random() * 3);
        const len = 115 + cars * 95;
        this.train = {dir, cars, len, speed: 420, x: dir > 0 ? -20 : this.w + 20, wheel: 0, smoke: 0,
            colors: Array.from({length: cars}, () => [[0.75, 0.15, 0.15], [0.15, 0.5, 0.25], [0.2, 0.35, 0.7], [0.85, 0.6, 0.1]][Math.floor(Math.random() * 4)])};
    }

    _updateTrain(dt) {
        if (!this.train && this.trainEnabled) {
            this.trainTimer -= dt;
            if (this.trainTimer <= 0) { this.startTrain(); this.trainTimer = rnd(120, 300); }
        }
        const t = this.train;
        if (!t) return;
        const dx = t.dir * t.speed * dt;
        t.x += dx;
        t.wheel += dx / 13;
        const lo = Math.min(t.x, t.x - t.dir * t.len), hi = Math.max(t.x, t.x - t.dir * t.len);

        // knock down snowmen
        for (const sm of [...this.snowmen]) {
            const maxR = Math.max(...sm.balls.map(b => b.r));
            if (sm.x + maxR > lo && sm.x - maxR < hi) {
                for (const b of sm.balls) {
                    for (let i = 0; i < Math.round(b.r * 1.5); i++) {
                        const a = rnd(0, TAU), v = rnd(80, 300);
                        this.parts.push({x: sm.x + rnd(-b.r, b.r), y: b.y + rnd(-b.r, b.r),
                            vx: Math.cos(a) * v * 0.4 + t.dir * rnd(250, 600), vy: Math.sin(a) * v - 200,
                            life: rnd(0.5, 1.2), max: 1.2, size: rnd(1, 3.6)});
                    }
                }
                this.destroy(sm, true);
            }
        }
        // plough the floor snow
        const f = this.floor, c0 = Math.max(0, Math.floor(lo / this.cell)), c1 = Math.min(f.pile.length - 1, Math.floor(hi / this.cell));
        const front = t.x;
        for (let c = c0; c <= c1; c++) {
            if (f.pile[c] > 0.5 && Math.abs(c * this.cell - front) < 60 && Math.random() < 0.5)
                this.parts.push({x: c * this.cell, y: this.base - f.pile[c], vx: t.dir * rnd(100, 400), vy: rnd(-260, -60),
                    life: rnd(0.4, 0.9), max: 0.9, size: rnd(1, 3)});
            f.pile[c] = 0;
        }
        // smoke from the chimney
        t.smoke -= dt;
        if (t.smoke <= 0) {
            t.smoke = 0.07;
            this.parts.push({x: t.x - t.dir * 24, y: this.base - 74, vx: -t.dir * rnd(10, 40) - t.dir * 10, vy: rnd(-60, -30),
                life: rnd(1.2, 2), max: 2, size: rnd(5, 9), c: [0.8, 0.8, 0.82], g: -20, smoke: true});
        }
        if (t.dir > 0 ? t.x - t.len > this.w + 20 : t.x + t.len < -20) this.train = null;
    }

    _drawTrain(cr) {
        const t = this.train;
        cr.save();
        cr.translate(t.x, this.base);
        cr.scale(t.dir, 1);
        const wheel = (x, r) => {
            cr.save(); cr.translate(x, -r); cr.rotate(t.wheel * 13 / r);
            cr.setSourceRGBA(0.75, 0.12, 0.12, 1); cr.newPath(); cr.arc(0, 0, r, 0, TAU); cr.fill();
            cr.setSourceRGBA(0.1, 0.1, 0.1, 1); cr.setLineWidth(1.5);
            for (let k = 0; k < 4; k++) { cr.newPath(); cr.moveTo(0, 0); cr.lineTo(r * Math.cos(k * 0.785), r * Math.sin(k * 0.785)); cr.stroke(); }
            cr.newPath(); cr.arc(0, 0, r, 0, TAU); cr.stroke();
            cr.setSourceRGBA(0.9, 0.9, 0.9, 1); cr.newPath(); cr.arc(0, 0, r * 0.25, 0, TAU); cr.fill();
            cr.restore();
        };
        // locomotive (front at x=0, body extends to negative x)
        cr.setSourceRGBA(0.1, 0.1, 0.12, 1);
        cr.rectangle(-112, -30, 118, 10); cr.fill();                  // frame
        cr.setSourceRGBA(0.12, 0.3, 0.2, 1);
        cr.rectangle(-90, -58, 85, 30); cr.fill();                    // boiler
        cr.newPath(); cr.arc(-5, -43, 15, -1.57, 1.57); cr.fill();    // smokebox front
        cr.setSourceRGBA(0.75, 0.12, 0.12, 1);
        cr.rectangle(-112, -78, 30, 50); cr.fill();                   // cab
        cr.setSourceRGBA(0.1, 0.1, 0.12, 1);
        cr.rectangle(-116, -84, 38, 8); cr.fill();                    // cab roof
        cr.rectangle(-32, -78, 12, 22); cr.fill();                    // chimney
        cr.rectangle(-36, -82, 20, 6); cr.fill();
        cr.setSourceRGBA(0.85, 0.65, 0.15, 1);
        cr.newPath(); cr.arc(-55, -58, 9, 3.14, 0); cr.fill();        // dome
        cr.rectangle(-64, -50, 3, 22); cr.rectangle(-45, -50, 3, 22); cr.fill();
        cr.setSourceRGBA(1, 0.95, 0.6, 1);
        cr.rectangle(-104, -70, 14, 14); cr.fill();                   // cab window
        cr.newPath(); cr.arc(8, -43, 6, 0, TAU); cr.fill();           // headlight
        cr.setSourceRGBA(1, 0.95, 0.6, 0.18);
        cr.newPath(); cr.moveTo(10, -43); cr.lineTo(150, -70); cr.lineTo(150, -15); cr.fill();
        cr.setSourceRGBA(0.75, 0.12, 0.12, 1);                        // snow plough
        cr.newPath(); cr.moveTo(0, -18); cr.lineTo(26, -2); cr.lineTo(2, -2); cr.lineTo(-10, -18); cr.fill();
        wheel(-98, 11); wheel(-68, 15); wheel(-40, 15); wheel(-14, 11);
        // wagons
        for (let i = 0; i < t.cars; i++) {
            const x0 = -115 - (i + 1) * 95 + 6, c = t.colors[i];
            cr.setSourceRGBA(0.1, 0.1, 0.1, 1);
            cr.rectangle(x0 + 85, -22, 14, 3); cr.fill();             // coupling
            cr.setSourceRGBA(c[0], c[1], c[2], 1);
            cr.rectangle(x0, -54, 86, 36); cr.fill();
            cr.setSourceRGBA(0.1, 0.1, 0.12, 1);
            cr.rectangle(x0 - 3, -58, 92, 5); cr.fill();
            cr.rectangle(x0 + 2, -22, 82, 6); cr.fill();
            for (let k = 0; k < 3; k++) {
                cr.setSourceRGBA(1, 0.92, 0.55, 1);
                cr.rectangle(x0 + 8 + k * 26, -46, 16, 14); cr.fill();
                cr.setSourceRGBA(0.1, 0.1, 0.12, 1); cr.setLineWidth(1);
                cr.rectangle(x0 + 8 + k * 26, -46, 16, 14); cr.stroke();
            }
            wheel(x0 + 18, 8); wheel(x0 + 68, 8);
        }
        cr.restore();
    }

    // ---------- geometry ----------
    restY(sm, i) {
        let y = this.base - sm.balls[0].r;
        for (let k = 1; k <= i; k++) {
            const a = sm.balls[k - 1], b = sm.balls[k];
            y = y - a.r - b.r + Math.min(a.r, b.r) * 0.25;
        }
        return y;
    }

    bounds(sm) {
        const top = sm.balls[sm.balls.length - 1];
        const maxR = Math.max(...sm.balls.map(b => b.r));
        const topY = this.snowmenTop(sm, top);
        return {x: sm.x - maxR - 4, y: topY - 4, w: 2 * maxR + 8, h: this.base - topY + 6};
    }

    snowmenTop(sm, top) { return top.y - top.r - (sm.balls.length === 3 ? top.r * 1.2 : 0); }

    // ---------- particles ----------
    burst(x, y, r, n) {
        for (let i = 0; i < n; i++) {
            const a = rnd(0, TAU), v = rnd(40, 260);
            this.parts.push({
                x: x + Math.cos(a) * r * 0.6, y: y + Math.sin(a) * r * 0.6,
                vx: Math.cos(a) * v, vy: Math.sin(a) * v - 120,
                life: rnd(0.4, 1.1), max: 1.1, size: rnd(1, 3.2),
            });
        }
    }

    puff(x, y, n) {
        for (let i = 0; i < n; i++)
            this.parts.push({x: x + rnd(-8, 8), y, vx: rnd(-60, 60), vy: rnd(-90, -10),
                life: rnd(0.3, 0.7), max: 0.7, size: rnd(1, 2.4)});
    }

    destroy(sm, quiet) {
        if (!quiet) for (const b of sm.balls) this.burst(sm.x, b.y, b.r, Math.round(b.r * 1.5));
        const i = this.snowmen.indexOf(sm);
        if (i >= 0) this.snowmen.splice(i, 1);
        this.onRemoved?.(sm);
    }

    /** A rising dock crushes whatever stands under it (x range, dock top y). */
    crush(x1, x2, y) {
        if (y >= this.base - 4) return;
        for (const sm of [...this.snowmen]) {
            const r = Math.max(...sm.balls.map(b => b.r));
            if (sm.x + r > x1 && sm.x - r < x2) this.destroy(sm);
        }
        const rl = this.rolling;
        if (rl && rl.x + rl.ball.r > x1 && rl.x - rl.ball.r < x2) {
            this.burst(rl.x, rl.ball.y, rl.ball.r, 12);
            this.rolling = null;
        }
    }

    _addSnowman(sm) {
        this.snowmen.push(sm);
        while (this.snowmen.length > MAX_SNOWMEN) this.destroy(this.snowmen[0]);
    }

    // ---------- input from actors ----------
    press(sm, gx, gy) {
        if (this._grab || this.held) this.release();      // never keep two grabs
        this._grab = {sm, px: gx, py: gy, dragging: false};
    }

    /** @returns true if the grab is finished */
    motion(gx, gy) {
        const g = this._grab;
        if (!g || g.dragging) return false;
        if (Math.hypot(gx - g.px, gy - g.py) < DRAG_THRESHOLD) return false;
        g.dragging = true;
        const sm = g.sm;
        if (!this.snowmen.includes(sm) || !sm.balls.length) { this._grab = null; return true; }
        const ball = sm.balls.pop();
        if (!sm.balls.length) {
            const i = this.snowmen.indexOf(sm);
            this.snowmen.splice(i, 1);
            this.onRemoved?.(sm);
        }
        this.held = {ball, x: sm.x, y: ball.y, vx: 0, vy: 0, tilt: 0};
        ball.vy = 0;
        return false;
    }

    release() {
        const g = this._grab;
        this._grab = null;
        if (!g) return;
        if (!g.dragging) {
            if (this.snowmen.includes(g.sm)) this.destroy(g.sm);
            return;
        }
        const h = this.held;
        this.held = null;
        if (!h) return;
        const ball = h.ball;
        ball.y = h.y;
        ball.vy = 0;
        const speed = Math.hypot(h.vx, h.vy);
        const target = speed < 700 && this.snowmen.find(s => s.balls.length < MAX_BALLS &&
            Math.abs(s.x - h.x) < Math.max(...s.balls.map(b => b.r)) + ball.r * 0.8);
        if (target) {
            target.balls.push(ball);
            this.puff(target.x, ball.y + ball.r, 4);
        } else {
            // let go of a moving ball = throw it
            const sm = {x: Math.min(this.w - ball.r, Math.max(ball.r, h.x)), balls: [ball],
                vx: Math.max(-1400, Math.min(1400, h.vx * 0.9))};
            ball.vy = Math.max(-1400, Math.min(1400, h.vy * 0.9));
            this._addSnowman(sm);
        }
    }

    // ---------- simulation ----------
    update(dt, mouse, pointer) {
        const m = mouse;
        const prev = this._prev;
        this._prev = m ? [m[0], m[1]] : null;

        if (this.held) {
            const h = this.held;
            const tx = pointer ? pointer[0] : h.x, ty = pointer ? pointer[1] : h.y;
            const k = Math.min(1, 20 * dt);
            const nx = h.x + (tx - h.x) * k, ny = h.y + (ty - h.y) * k;
            const k2 = Math.min(1, 15 * dt);
            h.vx += ((nx - h.x) / Math.max(dt, 1e-3) - h.vx) * k2;
            h.vy += ((ny - h.y) / Math.max(dt, 1e-3) - h.vy) * k2;
            h.tilt += (Math.max(-0.5, Math.min(0.5, h.vx * 0.0012)) - h.tilt) * Math.min(1, 12 * dt);
            h.ball.rot += (nx - h.x) / h.ball.r;
            h.x = nx; h.y = ny;
            // stay inside the screen
            h.y = Math.min(h.y, this.base - h.ball.r);
        } else {
            this._roll(dt, m, prev);
        }

        // gravity for resting/stacked balls
        for (const sm of this.snowmen) {
            if (sm.vx) {                                   // thrown / rolling single ball
                const r0 = sm.balls[0].r;
                sm.x += sm.vx * dt;
                if (sm.x < r0) { sm.x = r0; sm.vx = Math.abs(sm.vx) * 0.5; }
                if (sm.x > this.w - r0) { sm.x = this.w - r0; sm.vx = -Math.abs(sm.vx) * 0.5; }
                sm.balls[0].rot += sm.vx * dt / r0;
                if (sm.balls[0].vy === 0 && sm.balls[0].y >= this.restY(sm, 0) - 0.01) {
                    sm.vx *= Math.exp(-3 * dt);            // rolling friction
                    if (Math.abs(sm.vx) < 6) sm.vx = 0;
                }
                if (sm.balls.length > 1) sm.vx = 0;
            }
            for (let i = 0; i < sm.balls.length; i++) {
                const b = sm.balls[i], rest = this.restY(sm, i);
                if (b.y < rest - 0.01 || b.vy !== 0) {
                    b.vy += GRAVITY * dt;
                    b.y += b.vy * dt;
                    if (b.y >= rest) {
                        if (b.vy > 160) {
                            b.squash = Math.min(0.28, b.vy / 3500);
                            this.puff(sm.x, rest + b.r, 3);
                        }
                        if (i === 0 && b.vy > 260) {            // bounce
                            b.y = rest; b.vy = -b.vy * 0.38;
                            if (sm.vx) sm.vx *= 0.8;
                        } else { b.y = rest; b.vy = 0; }
                    }
                } else {
                    b.y = rest;
                }
                b.squash *= Math.exp(-10 * dt);
            }
        }

        this._updateTrain(dt);
        for (let i = this.parts.length - 1; i >= 0; i--) {
            const p = this.parts[i];
            p.life -= dt;
            p.vy += (p.g ?? 700) * dt;
            if (p.smoke) p.size += 4 * dt;
            p.x += p.vx * dt; p.y += p.vy * dt;
            if (p.life <= 0 || p.y > this.h) this.parts.splice(i, 1);
        }
    }

    _roll(dt, m, prev) {
        const inZone = m && m[1] > this.h - ROLL_ZONE;
        const dx = m && prev ? m[0] - prev[0] : 0;
        const speed = Math.abs(dx);

        if (!inZone) { this.dwell = 0; this.armed = true; }
        else if (!this.rolling && this.armed) {
            this.dwell = speed < 3 ? this.dwell + dt : Math.max(0, this.dwell - dt);
            if (this.dwell >= ROLL_DWELL) {          // the cursor rested a moment: a snowball starts
                this.dwell = 0;
                this.armed = false;
                this.rolling = {x: m[0], dist: 0, idle: 0,
                    ball: {r: R_MIN, rot: 0, y: this.base - R_MIN, vy: 0, squash: 0}};
                this.puff(m[0], this.base, 4);
            }
        }
        const r = this.rolling;
        if (!r) return;

        if (!inZone) { this._settle(); return; }
        const mx = m[0] - r.x;
        r.x += mx * Math.min(1, 5 * dt);   // the ball lags behind and slowly gains speed
        r.dist += Math.abs(mx);
        r.ball.r = Math.min(R_MAX, R_MIN + r.dist * ROLL_GROW);
        r.ball.rot += mx / r.ball.r;
        r.ball.y = this.base - r.ball.r;
        r.ball.squash = Math.min(0.12, Math.abs(mx) * 0.004);
        r.idle = speed < 1 ? r.idle + dt : 0;   // stopping lets the ball go

        // the ball picks up snow from the floor pile and kicks some up
        const f = this.floor, c0 = Math.max(0, Math.floor((r.x - r.ball.r) / this.cell));
        const c1 = Math.min(f.pile.length - 1, Math.ceil((r.x + r.ball.r) / this.cell));
        for (let c = c0; c <= c1; c++) f.pile[c] = Math.max(0, f.pile[c] - 8 * dt);
        if (Math.random() < Math.abs(mx) * 0.02)
            this.parts.push({x: r.x - Math.sign(mx) * r.ball.r, y: this.base - 2,
                vx: -Math.sign(mx) * rnd(10, 60), vy: rnd(-120, -30),
                life: rnd(0.3, 0.6), max: 0.6, size: rnd(1, 2.4)});

        if (r.idle > 0.6) this._settle();
    }

    _settle() {
        const r = this.rolling;
        this.rolling = null;
        if (!r) return;
        if (r.ball.r < R_MIN + 2) { this.puff(r.x, this.base, 6); return; }
        r.ball.squash = 0.15;
        this._addSnowman({x: r.x, balls: [r.ball]});
    }

    // ---------- drawing ----------
    draw(cr) {
        // shadows
        cr.setSourceRGBA(0, 0, 0, 0.22);
        const shadow = (x, r) => {
            cr.save(); cr.translate(x, this.base + 1); cr.scale(1, 0.22);
            cr.newPath(); cr.arc(0, 0, r * 1.05, 0, TAU); cr.restore(); cr.fill();
        };
        for (const sm of this.snowmen) shadow(sm.x, sm.balls[0].r);
        if (this.rolling) shadow(this.rolling.x, this.rolling.ball.r);

        for (const sm of this.snowmen) this._drawSnowman(cr, sm);
        if (this.rolling) this._ball(cr, this.rolling.x, this.rolling.ball.y, this.rolling.ball, 0);
        if (this.held) {
            this._ball(cr, this.held.x, this.held.y, this.held.ball, this.held.tilt);
        }

        if (this.train) this._drawTrain(cr);
        for (const p of this.parts) {
            const c = p.c ?? [1, 1, 1];
            cr.setSourceRGBA(c[0], c[1], c[2], Math.max(0, Math.min(1, p.life / p.max * (p.smoke ? 0.7 : 1.5))));
            cr.newPath(); cr.arc(p.x, p.y, p.size, 0, TAU); cr.fill();
        }
    }

    _ball(cr, x, cy, b, tilt) {
        const r = b.r, sq = b.squash || 0;
        cr.save();
        cr.translate(x, cy + r);       // pivot at the ball bottom
        cr.rotate(tilt);
        cr.scale(1 + sq, 1 - sq);
        cr.translate(0, -r);
        // body
        cr.setSourceRGBA(0.78, 0.86, 0.95, 1);
        cr.newPath(); cr.arc(0, 0, r, 0, TAU); cr.fill();
        cr.setSourceRGBA(0.93, 0.97, 1, 1);
        cr.newPath(); cr.arc(-r * 0.12, -r * 0.14, r * 0.88, 0, TAU); cr.fill();
        cr.setSourceRGBA(1, 1, 1, 1);
        cr.newPath(); cr.arc(-r * 0.2, -r * 0.25, r * 0.66, 0, TAU); cr.fill();
        // rotating snow texture
        cr.save();
        cr.rotate(b.rot || 0);
        cr.setSourceRGBA(0.62, 0.74, 0.9, 0.32);
        for (let k = 0; k < 7; k++) {
            const a = k * 0.9, d = r * (0.3 + 0.12 * (k % 3));
            cr.newPath(); cr.arc(Math.cos(a) * d, Math.sin(a) * d, r * (0.1 + 0.03 * (k % 3)), 0, TAU); cr.fill();
        }
        cr.setLineWidth(Math.max(1, r * 0.06));
        cr.setSourceRGBA(0.6, 0.72, 0.9, 0.35);
        cr.newPath(); cr.arc(0, 0, r * 0.62, 0.3, 1.7); cr.stroke();
        cr.newPath(); cr.arc(0, 0, r * 0.4, 3.4, 4.9); cr.stroke();
        cr.restore();
        // highlight + rim
        cr.setSourceRGBA(1, 1, 1, 0.85);
        cr.newPath(); cr.arc(-r * 0.38, -r * 0.42, r * 0.17, 0, TAU); cr.fill();
        cr.setLineWidth(1.2);
        cr.setSourceRGBA(0.5, 0.64, 0.83, 0.9);
        cr.newPath(); cr.arc(0, 0, r, 0, TAU); cr.stroke();
        cr.restore();
    }

    _drawSnowman(cr, sm) {
        const n = sm.balls.length;
        for (let i = 0; i < n; i++) this._ball(cr, sm.x, sm.balls[i].y, sm.balls[i], 0);
        if (n < 2) return;
        const head = sm.balls[n - 1], body = sm.balls[n - 2];
        const hx = sm.x, hy = head.y, hr = head.r;
        const wob = Math.sin((head.squash || 0) * 20) * 0; // reserved for animation

        // arms (twigs) on the body
        cr.setSourceRGBA(0.36, 0.24, 0.13, 1);
        cr.setLineWidth(Math.max(1.5, body.r * 0.09));
        for (const s of [-1, 1]) {
            const sx = hx + s * body.r * 0.9, sy = body.y - body.r * 0.1;
            const ex = hx + s * (body.r + hr * 1.5), ey = sy - body.r * 0.55;
            cr.newPath(); cr.moveTo(sx, sy); cr.lineTo(ex, ey); cr.stroke();
            cr.newPath(); cr.moveTo(sx + s * (ex - sx) * 0.7 / s, sy + (ey - sy) * 0.7);
            cr.lineTo(ex - s * hr * 0.1, ey - hr * 0.45); cr.stroke();
            cr.newPath(); cr.moveTo(ex, ey); cr.lineTo(ex + s * hr * 0.35, ey - hr * 0.1); cr.stroke();
        }
        // buttons
        cr.setSourceRGBA(0.12, 0.12, 0.14, 1);
        for (let k = -1; k <= 1; k++) {
            cr.newPath(); cr.arc(hx, body.y + k * body.r * 0.35, Math.max(1.4, body.r * 0.07), 0, TAU); cr.fill();
        }
        // scarf
        const sy = hy + hr * 0.82;
        cr.setSourceRGBA(0.8, 0.12, 0.15, 1);
        cr.rectangle(hx - hr * 0.8, sy - hr * 0.16, hr * 1.6, hr * 0.34); cr.fill();
        cr.rectangle(hx + hr * 0.25, sy, hr * 0.34, hr * 0.9); cr.fill();
        cr.setSourceRGBA(1, 1, 1, 0.9);
        for (let k = 0; k < 3; k++) cr.rectangle(hx + hr * 0.25, sy + hr * (0.25 + 0.22 * k), hr * 0.34, hr * 0.06);
        cr.fill();
        // face
        cr.setSourceRGBA(0.08, 0.08, 0.1, 1);
        for (const s of [-1, 1]) {
            cr.newPath(); cr.arc(hx + s * hr * 0.32, hy - hr * 0.2, Math.max(1.4, hr * 0.1), 0, TAU); cr.fill();
        }
        for (let k = -2; k <= 2; k++) {
            cr.newPath(); cr.arc(hx + k * hr * 0.13, hy + hr * (0.32 + 0.05 * (2 - Math.abs(k))), Math.max(1, hr * 0.05), 0, TAU); cr.fill();
        }
        // carrot
        cr.setSourceRGBA(1, 0.5, 0.1, 1);
        cr.newPath(); cr.moveTo(hx - hr * 0.06, hy + hr * 0.02);
        cr.lineTo(hx + hr * 0.7, hy + hr * 0.12); cr.lineTo(hx - hr * 0.06, hy + hr * 0.2); cr.fill();
        // top hat (only for full snowmen)
        if (n === MAX_BALLS) {
            const top = hy - hr;
            cr.setSourceRGBA(0.1, 0.1, 0.13, 1);
            cr.rectangle(hx - hr * 0.95, top + hr * 0.02, hr * 1.9, hr * 0.2); cr.fill();
            cr.rectangle(hx - hr * 0.55, top - hr * 0.95, hr * 1.1, hr * 1.0); cr.fill();
            cr.setSourceRGBA(0.8, 0.12, 0.15, 1);
            cr.rectangle(hx - hr * 0.55, top - hr * 0.2, hr * 1.1, hr * 0.2); cr.fill();
        }
    }
}
