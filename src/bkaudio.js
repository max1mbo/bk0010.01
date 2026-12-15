// SPDX-License-Identifier: AGPL-3.0-or-later
// Звук пищалки БК-0010 через WebAudio, плюс простые тоны для своих игр.
(function (root) {
'use strict';
function BKAudio(enabled) {
  const self = {
  ctx: null, level: 0, events: [], t: 0, next: 0, carry: 0,
  wake() {
    if (!enabled()) return;
    if (!this.ctx) {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      const hp = this.ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 40;
      const lp = this.ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 5000;
      this.gain = this.ctx.createGain(); this.gain.gain.value = 0.12;
      hp.connect(lp).connect(this.gain).connect(this.ctx.destination); this.out = hp;
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  },
  reset(b) { this.events = []; this.t = b.cycles; this.level = b.speaker; },
  flush(end) {
    const start = this.t, ev = this.events; this.t = end; this.events = [];
    if (!this.ctx || !enabled() || this.ctx.state !== 'running' || end <= start) { if (ev.length) this.level = ev[ev.length - 1]; return; }
    const rate = this.ctx.sampleRate, exact = (end - start) / BK.CPU_HZ * rate + this.carry, n = Math.floor(exact);
    this.carry = exact - n; if (!n) return;
    const buf = this.ctx.createBuffer(1, n, rate), d = buf.getChannelData(0), per = (end - start) / n;
    let k = 0;
    for (let i = 0; i < n; i++) {              // среднее за сэмпл: меньше наложения частот
      let a = start + i * per, stop = a + per, sum = 0;
      while (k < ev.length && ev[k] < stop) { if (ev[k] > a) { sum += (ev[k] - a) * this.level; a = ev[k]; } this.level = ev[k + 1]; k += 2; }
      d[i] = (sum + (stop - a) * this.level) / per;
    }
    if (k < ev.length) this.level = ev[ev.length - 1];
    const now = this.ctx.currentTime;
    if (this.next < now + 0.005 || this.next > now + 0.25) this.next = now + 0.05;
    const s = this.ctx.createBufferSource(); s.buffer = buf; s.connect(this.out); s.start(this.next); this.next += n / rate;
  },
    // Короткий прямоугольный тон, как у пищалки: f Гц, d секунд, через t секунд.
    tone(f, d, t = 0, vol = 1) {
      if (!this.ctx || !enabled() || this.ctx.state !== 'running') return;
      const o = this.ctx.createOscillator(), g = this.ctx.createGain(), at = this.ctx.currentTime + t;
      o.type = 'square'; o.frequency.value = f; g.gain.setValueAtTime(vol, at); g.gain.setValueAtTime(0, at + d);
      o.connect(g).connect(this.out); o.start(at); o.stop(at + d + 0.01);
    }
  };
  self.toggle = (cycles, v) => self.events.push(cycles, v);   // для bk.onSpeaker
  return self;
}
root.BKAudio = BKAudio;
})(this);
