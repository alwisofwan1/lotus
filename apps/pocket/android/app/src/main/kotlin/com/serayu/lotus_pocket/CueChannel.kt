package com.serayu.lotus_pocket

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.SoundPool
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel

// Pocket's click cues (DESIGN.md §7). Sonification usage, and nothing plays unless the
// ringer is on normal: silent and vibrate mean silent here too, as the spec asks.
class CueChannel(context: Context) : MethodChannel.MethodCallHandler {
    companion object {
        const val CHANNEL = "lotus/cues"
    }

    private val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private val pool = SoundPool.Builder()
        .setMaxStreams(2)
        .setAudioAttributes(
            AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_ASSISTANCE_SONIFICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build(),
        )
        .build()

    // R.raw references, not names looked up at runtime, so resource shrinking keeps them.
    private val ids = mapOf(
        "tap" to R.raw.cue_tap,
        "select" to R.raw.cue_select,
        "toggle" to R.raw.cue_toggle,
        "sheetOpen" to R.raw.cue_sheet_open,
        "sheetClose" to R.raw.cue_sheet_close,
        "send" to R.raw.cue_send,
        "done" to R.raw.cue_done,
    ).mapValues { (_, res) -> pool.load(context, res, 1) }

    override fun onMethodCall(call: MethodCall, result: MethodChannel.Result) {
        if (call.method != "play") return result.notImplemented()
        val id = ids[call.argument<String>("name")] ?: return result.success(false)
        if (audio.ringerMode != AudioManager.RINGER_MODE_NORMAL) return result.success(false)
        // Settings → Sound volume, 0..1, on top of the phone's own system volume.
        val volume = (call.argument<Double>("volume") ?: 1.0).toFloat().coerceIn(0f, 1f)
        pool.play(id, volume, volume, 1, 0, 1f)
        result.success(true)
    }
}
