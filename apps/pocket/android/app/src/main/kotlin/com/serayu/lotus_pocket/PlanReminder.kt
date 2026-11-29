package com.serayu.lotus_pocket

import android.Manifest
import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import io.flutter.plugin.common.MethodChannel

class PlanReminder : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val manager = context.getSystemService(NotificationManager::class.java)
        if (!allowed(context, manager)) return
        val id = intent.dataString ?: return
        val title = intent.getStringExtra("title") ?: return
        val body = intent.getStringExtra("body") ?: return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            manager.createNotificationChannel(
                NotificationChannel(CHANNEL, "Usage reminders", NotificationManager.IMPORTANCE_DEFAULT)
            )
        }
        val open = PendingIntent.getActivity(
            context, 0, Intent(context, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE
        )
        @Suppress("DEPRECATION")
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(context, CHANNEL)
        } else {
            Notification.Builder(context)
        }
        manager.notify(id, 0, builder
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(title)
            .setContentText(body)
            .setContentIntent(open)
            .setAutoCancel(true)
            .build())
    }

    companion object {
        const val METHOD_CHANNEL = "lotus/plan_reminder"
        private const val CHANNEL = "usage_reminders"

        private fun allowed(context: Context, manager: NotificationManager): Boolean {
            if (Build.VERSION.SDK_INT >= 33 &&
                context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
            ) return false
            if (Build.VERSION.SDK_INT >= 24 && !manager.areNotificationsEnabled()) return false
            return Build.VERSION.SDK_INT < 26 ||
                manager.getNotificationChannel(CHANNEL)?.importance != NotificationManager.IMPORTANCE_NONE
        }

        fun register(context: Context, channel: MethodChannel) {
            channel.setMethodCallHandler { call, result ->
                if (call.method != "schedule") return@setMethodCallHandler result.notImplemented()
                val id = call.argument<String>("id")
                val title = call.argument<String>("title")
                val body = call.argument<String>("body")
                val at = call.argument<Number>("at")?.toLong()
                if (id == null || title == null || body == null || at == null || at <= System.currentTimeMillis()) {
                    return@setMethodCallHandler result.error("invalid_reminder", "A future reset time is required.", null)
                }
                if (!allowed(context, context.getSystemService(NotificationManager::class.java))) {
                    return@setMethodCallHandler result.success(false)
                }
                val alarm = Intent(context, PlanReminder::class.java)
                    .setData(Uri.Builder().scheme("lotus-reminder").authority("plan").appendPath(id).build())
                    .putExtra("title", title)
                    .putExtra("body", body)
                val pending = PendingIntent.getBroadcast(
                    context, 0, alarm, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
                try {
                    context.getSystemService(AlarmManager::class.java)
                        .setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pending)
                    result.success(true)
                } catch (error: RuntimeException) {
                    result.error("schedule_failed", error.message, null)
                }
            }
        }
    }
}
