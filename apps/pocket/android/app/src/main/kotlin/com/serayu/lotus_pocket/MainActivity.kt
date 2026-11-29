package com.serayu.lotus_pocket

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import io.flutter.embedding.android.FlutterFragmentActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

// `FlutterFragmentActivity`, not `FlutterActivity`: `local_auth` hosts the biometric
// prompt in a `FragmentActivity`, and with the plain one the gate in front of every
// mutation (ADR-8) crashes at runtime rather than failing a test. The refresh key's own
// prompt (`RefreshKeyChannel`) needs the same.
class MainActivity : FlutterFragmentActivity() {
    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, RefreshKeyChannel.CHANNEL)
            .setMethodCallHandler(RefreshKeyChannel(this))
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, CueChannel.CHANNEL)
            .setMethodCallHandler(CueChannel(applicationContext))
        PlanReminder.register(applicationContext,
            MethodChannel(flutterEngine.dartExecutor.binaryMessenger, PlanReminder.METHOD_CHANNEL))
        // Home's "Notifications are off · Turn on": once refused, Android shows no prompt
        // again, so the only way back is this app's own notification settings page.
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "lotus/app_settings")
            .setMethodCallHandler { call, result ->
                if (call.method != "notifications") return@setMethodCallHandler result.notImplemented()
                val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                        .putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
                } else {
                    Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null))
                }
                startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                result.success(null)
            }
    }
}
