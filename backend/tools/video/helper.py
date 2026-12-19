#!/usr/bin/env python3
"""Airoconcept video yordamchisi — Node (video-tools.js) shu skriptni venv ichidagi python bilan chaqiradi.

Har bir buyruq natijani stdout'ga BITTA JSON qatori qilib yozadi; xato bo'lsa {"error": "..."} va exit 1.

  helper.py check                          — qaysi kutubxonalar o'rnatilgan
  helper.py scenes  <video>                — PySceneDetect: sahnalar [[start, end], ...] (soniya)
  helper.py beats   <audio> [max_sec]      — librosa: tempo va zarbalar (beat) vaqtlari
  helper.py transcribe <audio> [lang]      — faster-whisper: so'zma-so'z matn (vaqtlari bilan)
  helper.py denoise <in.wav> <out.wav>     — DeepFilterNet: shovqinni olib tashlash
  helper.py tts <text_file> <out.mp3> <voice> [rate]  — edge-tts: diktor ovozi
"""
import json
import os
import sys


def out(obj):
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def fail(msg):
    out({"error": str(msg)[:500]})
    sys.exit(1)


def has(mod):
    try:
        __import__(mod)
        return True
    except Exception:
        return False


def cmd_check(_args):
    out({
        "scenedetect": has("scenedetect"),
        "librosa": has("librosa"),
        "faster_whisper": has("faster_whisper"),
        "deepfilternet": has("df"),
        "edge_tts": has("edge_tts"),
    })


def cmd_scenes(args):
    from scenedetect import detect, AdaptiveDetector
    scenes = detect(args[0], AdaptiveDetector(), show_progress=False)
    out({"scenes": [[round(s.get_seconds(), 3), round(e.get_seconds(), 3)] for s, e in scenes]})


def cmd_beats(args):
    import numpy as np
    import librosa
    max_sec = float(args[1]) if len(args) > 1 else 240.0
    y, sr = librosa.load(args[0], sr=22050, mono=True, duration=max_sec)
    tempo, frames = librosa.beat.beat_track(y=y, sr=sr)
    times = librosa.frames_to_time(frames, sr=sr)
    tempo = float(np.atleast_1d(tempo)[0])
    # kuchli zarbalar (onset kuchi bo'yicha) — kesishlar uchun eng yaxshi joylar
    env = librosa.onset.onset_strength(y=y, sr=sr)
    strength = [float(env[min(len(env) - 1, int(f))]) for f in frames]
    out({"tempo": round(tempo, 2), "beats": [round(float(t), 3) for t in times], "strength": [round(s, 3) for s in strength]})


def cmd_transcribe(args):
    from faster_whisper import WhisperModel
    lang = args[1] if len(args) > 1 and args[1] else "uz"
    size = os.environ.get("VIDEO_WHISPER_MODEL", "small")
    threads = int(os.environ.get("VIDEO_WHISPER_THREADS", "4"))
    model = WhisperModel(size, device="cpu", compute_type="int8", cpu_threads=threads)
    segments, info = model.transcribe(args[0], language=lang, word_timestamps=True, vad_filter=True, beam_size=5)
    words = []
    for seg in segments:
        for w in seg.words or []:
            t = (w.word or "").strip()
            if t:
                words.append([round(w.start, 2), round(w.end, 2), t])
    out({"language": info.language, "duration": round(info.duration, 2), "words": words})


def cmd_denoise(args):
    from df.enhance import enhance, init_df, load_audio, save_audio
    model, df_state, _ = init_df()
    audio, _ = load_audio(args[0], sr=df_state.sr())
    enhanced = enhance(model, df_state, audio)
    save_audio(args[1], enhanced, df_state.sr())
    out({"ok": True})


def cmd_tts(args):
    import asyncio
    import edge_tts
    with open(args[0], encoding="utf-8") as f:
        text = f.read().strip()
    voice = args[2] if len(args) > 2 else "uz-UZ-MadinaNeural"
    rate = args[3] if len(args) > 3 else "+0%"

    async def go():
        await edge_tts.Communicate(text, voice, rate=rate).save(args[1])

    asyncio.run(go())
    out({"ok": True})


COMMANDS = {
    "check": (cmd_check, 0), "scenes": (cmd_scenes, 1), "beats": (cmd_beats, 1),
    "transcribe": (cmd_transcribe, 1), "denoise": (cmd_denoise, 2), "tts": (cmd_tts, 2),
}

if __name__ == "__main__":
    if len(sys.argv) < 2 or sys.argv[1] not in COMMANDS:
        fail("buyruq: " + ", ".join(COMMANDS))
    fn, need = COMMANDS[sys.argv[1]]
    if len(sys.argv) - 2 < need:
        fail("argumentlar yetarli emas")
    try:
        fn(sys.argv[2:])
    except Exception as e:  # noqa: BLE001
        fail(f"{type(e).__name__}: {e}")
