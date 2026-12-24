/**
 * Âm thanh của trang:
 * - Nếu có file public/audio/jingle-lofi.mp3 thì phát file đó.
 * - Nếu không có, tự phát bản nhạc Giáng Sinh "Jingle Bells" (giai điệu dân gian công cộng)
 *   bằng Web Audio: chuông hộp nhạc, bass ấm, hợp âm đệm và tiếng lục lạc xe tuyết.
 * - Kèm hiệu ứng chuông nhỏ cho thao tác (chỉ khi người dùng đã bật âm thanh).
 */

type SfxName = 'open' | 'complete' | 'shake' | 'tick';
type Timbre = 'bell' | 'soft' | 'bass';

type SongEvent =
  | { beat: number; kind: 'melody'; midi: number; beats: number }
  | { beat: number; kind: 'bass'; midi: number }
  | { beat: number; kind: 'chord'; midis: number[] }
  | { beat: number; kind: 'sleigh'; gain: number };

/** Nhịp độ bản nhạc (BPM). */
const BPM = 108;
const BEAT = 60 / BPM;

const C4 = 60;
const D4 = 62;
const E4 = 64;
const F4 = 65;
const G4 = 67;

/** Jingle Bells — 16 ô nhịp 4/4, mỗi nốt là [MIDI, số phách]. */
const MELODY_BARS: [number, number][][] = [
  // Jingle bells, jingle bells, jingle all the way
  [[E4, 1], [E4, 1], [E4, 2]],
  [[E4, 1], [E4, 1], [E4, 2]],
  [[E4, 1], [G4, 1], [C4, 1], [D4, 1]],
  [[E4, 4]],
  // Oh what fun it is to ride in a one-horse open sleigh
  [[F4, 1], [F4, 1], [F4, 1], [F4, 1]],
  [[F4, 1], [E4, 1], [E4, 1], [E4, 1]],
  [[E4, 1], [D4, 1], [D4, 1], [E4, 1]],
  [[D4, 2], [G4, 2]],
  // Jingle bells, jingle bells, jingle all the way
  [[E4, 1], [E4, 1], [E4, 2]],
  [[E4, 1], [E4, 1], [E4, 2]],
  [[E4, 1], [G4, 1], [C4, 1], [D4, 1]],
  [[E4, 4]],
  // Oh what fun it is to ride in a one-horse open sleigh
  [[F4, 1], [F4, 1], [F4, 1], [F4, 1]],
  [[F4, 1], [E4, 1], [E4, 1], [E4, 1]],
  [[G4, 1], [G4, 1], [F4, 1], [D4, 1]],
  [[C4, 4]],
];

/** Hợp âm nền từng ô nhịp: [nốt gốc, hợp âm 7 không]. */
const CHORD_BARS: [number, boolean][] = [
  [48, false], [48, false], [48, false], [48, false],
  [53, false], [48, false], [55, true], [55, true],
  [48, false], [48, false], [48, false], [48, false],
  [53, false], [48, false], [55, true], [48, false],
];
const LOOP_BEATS = MELODY_BARS.length * 4;

const SFX_NOTES: Record<SfxName, number[]> = {
  open: [76, 79, 84],
  complete: [72, 76, 79, 84, 88],
  shake: [86, 91],
  tick: [81],
};

function buildSong(): SongEvent[] {
  const events: SongEvent[] = [];
  MELODY_BARS.forEach((bar, barIndex) => {
    const barStart = barIndex * 4;
    const [root, seventh] = CHORD_BARS[barIndex];

    let beat = 0;
    for (const [midi, len] of bar) {
      events.push({ beat: barStart + beat, kind: 'melody', midi, beats: len });
      beat += len;
    }

    // Bass "oom" ở phách 1 và 3 (phách 3 lên quãng năm cho nhẹ nhàng uyển chuyển)
    events.push({ beat: barStart, kind: 'bass', midi: root });
    events.push({ beat: barStart + 2, kind: 'bass', midi: root + 7 });

    // Hợp âm đệm (pah) ở phách 2 và 4
    const chordMidis = [root + 12, root + 16, root + 19];
    if (seventh) chordMidis.push(root + 22);
    events.push({ beat: barStart + 1, kind: 'chord', midis: chordMidis });
    events.push({ beat: barStart + 3, kind: 'chord', midis: chordMidis });

    // Lục lạc xe kéo tuyết ở các nốt móc đơn (mạnh nhẹ xen kẽ)
    for (const b of [0.5, 1.5, 2.5, 3.5]) {
      events.push({ beat: barStart + b, kind: 'sleigh', gain: b === 0.5 || b === 2.5 ? 0.05 : 0.03 });
    }
  });
  return events.sort((a, b) => a.beat - b.beat);
}

const SONG = buildSong();

export class AmbientAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private enabled = false;
  private mode: 'none' | 'mp3' | 'synth' = 'none';
  private mp3Broken = false;
  private timer = 0;
  private loopStart = 0;
  private cursor = 0;
  private noise: AudioBuffer | null = null;
  private gen = 0;
  private readonly mp3Url: string | null;
  private readonly baseVolume = 0.5;

  constructor(
    private readonly mp3: HTMLAudioElement,
    mp3Url: string | null,
    private readonly onChange: (enabled: boolean) => void,
    baseUri: string = document.baseURI,
  ) {
    this.mp3Url = mp3Url ? new URL(mp3Url, baseUri).href : null;
    this.mp3Broken = !this.mp3Url;
    this.mp3.volume = this.baseVolume;
    // iOS Safari chỉ cho phép mở khóa WebAudio trong một số sự kiện (touchend/click).
    // Nếu lần resume đầu trong pointerdown bị treo, thử resume lại ở các sự kiện kế tiếp.
    const retryResume = (): void => {
      if (!this.enabled || !this.ctx || this.ctx.state === 'running') return;
      void this.ctx.resume().catch(() => undefined);
    };
    window.addEventListener('touchend', retryResume, { capture: true, passive: true });
    window.addEventListener('click', retryResume, { capture: true });
    this.mp3.addEventListener('error', () => {
      this.mp3Broken = true;
      if (this.enabled && this.mode === 'mp3') {
        this.mp3.pause();
        this.mode = 'none';
        if (this.ctx) this.startSynth();
      }
    });
  }

  async toggle(): Promise<void> {
    if (this.enabled) {
      this.disable();
      return;
    }
    await this.enable();
  }

  private async enable(): Promise<void> {
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    if (!this.ctx) {
      this.ctx = new Ctor();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.8;
      this.master.connect(this.ctx.destination);
    }
    try {
      await this.ctx.resume();
    } catch {
      /* bỏ qua */
    }
    this.enabled = true;
    this.onChange(true);
    const gen = ++this.gen;

    if (!this.mp3Broken && this.mp3Url) {
      try {
        if (!this.mp3.getAttribute('src')) {
          this.mp3.src = this.mp3Url;
          this.mp3.load();
        }
        this.mp3.currentTime = 0;
        await this.mp3.play();
        if (gen !== this.gen) {
          this.mp3.pause();
          return;
        }
        this.mode = 'mp3';
        return;
      } catch {
        this.mp3Broken = true;
      }
    }
    if (gen !== this.gen) return;
    this.startSynth();
  }

  private disable(): void {
    this.enabled = false;
    this.gen++;
    window.clearInterval(this.timer);
    this.timer = 0;
    this.mode = 'none';
    this.mp3.pause();
    try {
      this.mp3.currentTime = 0;
    } catch {
      /* bỏ qua */
    }
    if (this.ctx) {
      void this.ctx.suspend().catch(() => undefined);
    }
    this.onChange(false);
  }

  private startSynth(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    window.clearInterval(this.timer);
    this.mode = 'synth';
    this.loopStart = ctx.currentTime + 0.12;
    this.cursor = 0;
    this.timer = window.setInterval(() => this.schedule(), 120);
    this.schedule();
  }

  private schedule(): void {
    const ctx = this.ctx;
    if (!ctx || !this.enabled || this.mode !== 'synth') return;
    const now = ctx.currentTime;
    // Tab bị treo / vừa resume: nhảy về đầu vòng mới thay vì dồn một loạt nốt cũ
    if (this.loopStart + LOOP_BEATS * BEAT < now - 0.4) {
      this.loopStart = now + 0.06;
      this.cursor = 0;
    }
    const horizon = now + 0.7;
    // Mỗi vòng lặp chỉ có vài trăm sự kiện; giới hạn guard để an toàn
    for (let guard = 0; guard < 96; guard++) {
      if (this.cursor >= SONG.length) {
        this.loopStart += LOOP_BEATS * BEAT;
        this.cursor = 0;
      }
      const ev = SONG[this.cursor];
      const when = this.loopStart + ev.beat * BEAT;
      if (when > horizon) break;
      this.playEvent(ev, Math.max(when, now + 0.015));
      this.cursor++;
    }
  }

  private playEvent(ev: SongEvent, when: number): void {
    if (ev.kind === 'melody') {
      const dur = ev.beats * BEAT;
      this.tone(ev.midi, when, 0.115, Math.max(0.95, dur + 0.55), 'bell');
      // Nốt ngân dài thêm tiếng chuông cao lấp lánh
      if (ev.beats >= 2) this.tone(ev.midi + 12, when + BEAT * 0.5, 0.03, 1.3, 'bell');
      return;
    }
    if (ev.kind === 'bass') {
      this.tone(ev.midi, when, 0.085, 1.3, 'bass');
      return;
    }
    if (ev.kind === 'chord') {
      for (const midi of ev.midis) this.tone(midi, when, 0.022, 1.05, 'soft');
      return;
    }
    this.sleigh(when, ev.gain);
  }

  /** Một nốt nhạc: chuông hộp nhạc / đệm mềm / bass. */
  private tone(midi: number, when: number, gain: number, decay: number, timbre: Timbre = 'bell'): void {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    const freq = 440 * Math.pow(2, (midi - 69) / 12);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, when);
    env.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), when + 0.018);
    env.gain.exponentialRampToValueAtTime(0.0001, when + Math.max(decay, 0.09));
    env.connect(this.master);

    let partials: [OscillatorType, number, number][];
    if (timbre === 'bell') {
      partials = [
        ['triangle', 1, 1],
        ['sine', 2, 0.3],
        ['sine', 3.01, 0.1],
        ['sine', 5.4, 0.03],
      ];
    } else if (timbre === 'bass') {
      partials = [
        ['sine', 1, 1],
        ['triangle', 2, 0.22],
      ];
    } else {
      partials = [
        ['sine', 1, 1],
        ['sine', 2, 0.14],
        ['sine', 3, 0.04],
      ];
    }

    for (const [type, mul, amp] of partials) {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.value = freq * mul;
      const g = ctx.createGain();
      g.gain.value = amp;
      osc.connect(g);
      g.connect(env);
      osc.start(when);
      osc.stop(when + decay + 0.12);
    }
  }

  /** Tiếng lục lạc ngắn (nhiễu trắng qua high-pass) tạo không khí xe kéo tuyết. */
  private sleigh(when: number, gain: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    if (!this.noise) {
      const len = Math.floor(ctx.sampleRate * 0.22);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      this.noise = buf;
    }
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 5200;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, when);
    env.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), when + 0.007);
    env.gain.exponentialRampToValueAtTime(0.0001, when + 0.12);
    src.connect(hp);
    hp.connect(env);
    env.connect(this.master);
    src.start(when);
    src.stop(when + 0.16);
  }

  /** Hiệu ứng chuông ngắn — chỉ phát khi âm thanh đang bật. */
  sfx(name: SfxName): void {
    const ctx = this.ctx;
    if (!this.enabled || !ctx || !this.master) return;
    if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
    const start = ctx.currentTime + 0.01;
    SFX_NOTES[name].forEach((midi, i) => {
      this.tone(midi, start + i * 0.075, name === 'tick' ? 0.04 : 0.055, 1.25, 'bell');
    });
  }
}
