// Port of SnowSimulation.swift (per-monitor, logical pixels).
export class Simulation {
    constructor(width, height) {
        this.w = width; this.h = height;
        this.n = 0;
        this._alloc(0);
    }

    _alloc(n) {
        this.x = new Float32Array(n); this.y = new Float32Array(n);
        this.vy = new Float32Array(n); this.size = new Float32Array(n);
        this.alpha = new Float32Array(n);
        this.n = n;
    }

    resize(width, height) { this.w = width; this.h = height; }

    _spawn(i, s, randomY) {
        const sz = s.sizeMin + Math.random() * (s.sizeMax - s.sizeMin);
        this.size[i] = sz;
        this.alpha[i] = Math.max(0.2, sz / s.sizeMax);
        this.x[i] = Math.random() * (this.w + 400) - 200;
        this.y[i] = randomY ? Math.random() * this.h : -sz;
        this.vy[i] = s.speedMin + Math.random() * (s.speedMax - s.speedMin);
    }

    /** Re-create all flakes (settings changed). */
    reset(s) {
        this._alloc(s.count);
        for (let i = 0; i < this.n; i++) this._spawn(i, s, true);
    }

    /**
     * @param dt seconds
     * @param s {count,sizeMin,sizeMax,speedMin,speedMax,wind}
     * @param ledges array of {x1,x2,y,ox,pile:Float32Array,max} (monitor-local);
     *        flakes land on y - pile[col] and grow the pile
     * @param mouse [x,y] monitor-local or null
     */
    update(dt, s, ledges, mouse) {
        const step = Math.min(dt, 0.1) * 60;
        const wind = s.wind * 0.05 * step;
        const W = this.w, H = this.h;
        const {x, y, vy, size} = this;
        for (let i = 0; i < this.n; i++) {
            const oldY = y[i];
            y[i] += vy[i] * step;
            x[i] += wind * size[i];
            if (mouse) {
                const dx = x[i] - mouse[0], dy = y[i] - mouse[1];
                const d2 = dx * dx + dy * dy;
                if (d2 > 0 && d2 < 2500) {
                    const d = Math.sqrt(d2);
                    const f = (50 - d) / 50 * 20 * step / d;
                    x[i] += dx * f; y[i] += dy * f;
                }
            }
            let landed = false;
            for (let k = 0; k < ledges.length; k++) {
                const L = ledges[k];
                if (x[i] < L.x1 || x[i] >= L.x2) continue;
                const col = Math.floor((x[i] - L.ox) / CELL);
                if (col < 0 || col >= L.pile.length) continue;
                const top = (L.ya ? L.ya(x[i]) : L.y) - L.pile[col];
                if (oldY <= top && y[i] >= top) {
                    const add = size[i] * 0.05;
                    if (L.pile[col] < L.max) {
                        L.pile[col] += add;
                        if (col > 0) L.pile[col - 1] += add * 0.4;
                        if (col + 1 < L.pile.length) L.pile[col + 1] += add * 0.4;
                    }
                    landed = true; break;
                }
            }
            if (landed) { this._spawn(i, s, false); continue; }
            if (y[i] > H + size[i]) {
                y[i] = -size[i];
                x[i] = Math.random() * (W + 400) - 200;
            }
            if (x[i] > W + 200) x[i] = -100;
            else if (x[i] < -200) x[i] = W + 100;
        }
    }
}

export const CELL = 4;

export const PRESETS = {
    light:    {'max-flakes': 800,  'speed-min': 0.2, 'speed-max': 1.5, 'size-min': 2, 'size-max': 12, 'wind': 0.5},
    comfort:  {'max-flakes': 2000, 'speed-min': 0.5, 'speed-max': 3.0, 'size-min': 3, 'size-max': 15, 'wind': 1.0},
    blizzard: {'max-flakes': 6000, 'speed-min': 2.0, 'speed-max': 8.0, 'size-min': 2, 'size-max': 20, 'wind': 4.0},
};
