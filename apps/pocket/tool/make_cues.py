#!/usr/bin/env python3
"""Synthesises Pocket's click cues (DESIGN.md §7) into android res/raw.

Soft, dry, mechanical: a short noise transient plus a decaying low body. 35-140 ms,
peak -9 dBFS, mono 16-bit 44.1 kHz. Stdlib only, seeded, so a rerun is byte-identical.

Run: python3 tool/make_cues.py
"""
import math
import os
import random
import struct
import wave

RATE = 44100
PEAK = 10 ** (-9 / 20)
OUT = os.path.join(os.path.dirname(__file__), '..', 'android', 'app', 'src', 'main', 'res', 'raw')


def silence(ms):
    return [0.0] * int(RATE * ms / 1000)


def click(ms, bright, rng):
    """Filtered noise burst: the key's contact. Higher [bright] keeps more highs."""
    n = int(RATE * ms / 1000)
    out, low = [], 0.0
    for i in range(n):
        low += (rng.uniform(-1, 1) - low) * bright
        out.append(low * math.exp(-i / (n / 5)))
    return out


def thock(ms, f0, f1, rng):
    """Decaying sine body with a pitch glide from f0 to f1: the key bottoming out."""
    n = int(RATE * ms / 1000)
    out, phase = [], 0.0
    for i in range(n):
        f = f0 + (f1 - f0) * i / n
        phase += 2 * math.pi * f / RATE
        out.append(math.sin(phase) * math.exp(-i / (n / 4)))
    return mix(out, [s * 0.35 for s in click(min(ms, 12), 0.5, rng)])


def mix(a, b, at_ms=0, gain=1.0):
    start = int(RATE * at_ms / 1000)
    out = a + [0.0] * max(0, start + len(b) - len(a))
    for i, s in enumerate(b):
        out[start + i] += s * gain
    return out


def finish(samples):
    fade = int(RATE * 0.002)
    for i in range(min(fade, len(samples))):
        samples[i] *= i / fade
        samples[-1 - i] *= i / fade
    top = max(abs(s) for s in samples) or 1.0
    return [s / top * PEAK for s in samples]


def cues():
    rng = random.Random(333)
    yield 'cue_tap', click(35, 0.6, rng)
    yield 'cue_select', mix(click(14, 0.45, rng), thock(60, 240, 210, rng), gain=0.8)
    press = thock(45, 260, 230, rng)
    yield 'cue_toggle', mix(press, mix(click(10, 0.7, rng), thock(35, 330, 320, rng), gain=0.5), at_ms=70, gain=0.6)
    yield 'cue_sheet_open', thock(120, 140, 220, rng)
    yield 'cue_sheet_close', thock(120, 220, 140, rng)
    first = mix(click(10, 0.55, rng), thock(40, 600, 600, rng), gain=0.5)
    second = mix(click(10, 0.65, rng), thock(40, 900, 900, rng), gain=0.5)
    yield 'cue_send', mix(first, second, at_ms=45)
    yield 'cue_done', mix(thock(110, 115, 100, rng), click(12, 0.8, rng), at_ms=85, gain=0.5)


def main():
    os.makedirs(OUT, exist_ok=True)
    for name, samples in cues():
        with wave.open(os.path.join(OUT, name + '.wav'), 'wb') as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(RATE)
            w.writeframes(b''.join(struct.pack('<h', int(s * 32767)) for s in finish(samples)))
        print(f'{name}: {len(samples) * 1000 // RATE} ms')


if __name__ == '__main__':
    main()
