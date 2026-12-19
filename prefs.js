import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';
import {PRESETS} from './simulation.js';

const NAMES = ['light', 'comfort', 'blizzard', 'custom'];
const LABELS = ['Light snow', 'Comfortable', 'Blizzard', 'Custom'];

export default class SnowyPrefs extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const s = this.getSettings();
        const page = new Adw.PreferencesPage();
        const g = new Adw.PreferencesGroup({title: 'Snowy'});
        page.add(g);

        const sw = (title, key) => {
            const r = new Adw.SwitchRow({title});
            s.bind(key, r, 'active', 0); g.add(r);
        };
        sw('Paused', 'paused');
        sw('Main monitor only', 'main-monitor-only');
        sw('Snow piles on windows', 'window-interaction');
        sw('Rare train event', 'train');
        sw('Garlands on windows', 'garland');
        const GS = ['multicolor', 'warm', 'cold'];
        const gstyle = new Adw.ComboRow({title: 'Garland style',
            model: Gtk.StringList.new(['Multicolor', 'Warm white', 'Cold white'])});
        gstyle.selected = Math.max(0, GS.indexOf(s.get_string('garland-style')));
        gstyle.connect('notify::selected', () => s.set_string('garland-style', GS[gstyle.selected]));
        g.add(gstyle);

        const preset = new Adw.ComboRow({title: 'Preset', model: Gtk.StringList.new(LABELS)});
        preset.selected = Math.max(0, NAMES.indexOf(s.get_string('preset')));
        g.add(preset);

        const spin = (title, key, lo, hi, step, digits, isInt) => {
            const r = new Adw.SpinRow({
                title, digits,
                adjustment: new Gtk.Adjustment({lower: lo, upper: hi, step_increment: step, page_increment: step * 10}),
            });
            r.value = isInt ? s.get_int(key) : s.get_double(key);
            r.connect('notify::value', () => {
                if (this._busy) return;
                if (isInt) s.set_int(key, Math.round(r.value)); else s.set_double(key, r.value);
                if (key !== 'fps' && s.get_string('preset') !== 'custom') {
                    s.set_string('preset', 'custom'); preset.selected = 3;
                }
            });
            s.connect(`changed::${key}`, () => {
                const v = isInt ? s.get_int(key) : s.get_double(key);
                if (r.value !== v) r.value = v;
            });
            g.add(r);
        };
        spin('Max flakes', 'max-flakes', 100, 10000, 100, 0, true);
        spin('Min speed', 'speed-min', 0.1, 8, 0.1, 1, false);
        spin('Max speed', 'speed-max', 0.1, 8, 0.1, 1, false);
        spin('Min size', 'size-min', 1, 25, 1, 0, false);
        spin('Max size', 'size-max', 1, 25, 1, 0, false);
        spin('Wind', 'wind', 0, 5, 0.1, 1, false);
        spin('Frame rate (FPS)', 'fps', 10, 60, 5, 0, true);

        preset.connect('notify::selected', () => {
            const name = NAMES[preset.selected];
            if (s.get_string('preset') === name) return;
            this._busy = true;
            s.set_string('preset', name);
            const p = PRESETS[name];
            if (p) for (const [k, v] of Object.entries(p)) {
                if (k === 'max-flakes') s.set_int(k, v); else s.set_double(k, v);
            }
            this._busy = false;
        });
        window.add(page);
    }
}
