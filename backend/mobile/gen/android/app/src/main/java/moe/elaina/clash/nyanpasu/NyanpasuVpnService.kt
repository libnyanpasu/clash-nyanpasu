package moe.elaina.clash.nyanpasu

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.VpnService
import android.os.ParcelFileDescriptor

/**
 * Holds the VPN for the core. The app process keeps the device itself, so this service only
 * creates it, keeps the process in the foreground and reports when the VPN ends.
 */
class NyanpasuVpnService : VpnService() {
  override fun onCreate() {
    super.onCreate()
    instance = this
  }

  override fun onDestroy() {
    instance = null
    super.onDestroy()
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    startForeground(NOTIFICATION_ID, notification())
    if (intent?.action == ACTION_DISCONNECT) {
      onRevoke()
      return START_NOT_STICKY
    }
    val waiting = pending
    pending = null
    // Nothing waits when the process that asked is gone, and only it can run the core.
    if (waiting == null) end() else waiting(this)
    return START_NOT_STICKY
  }

  /** The user disconnected, or another VPN took over. The device closes with the core. */
  override fun onRevoke() {
    onEnded?.invoke()
    end()
  }

  fun end() {
    stopForeground(STOP_FOREGROUND_REMOVE)
    stopSelf()
  }

  fun establish(args: OpenArgs): ParcelFileDescriptor? =
    Builder()
      .setSession(getString(R.string.app_name))
      .setMtu(args.mtu)
      .setMetered(false)
      .addAddress(args.address, args.prefix)
      .addRoute("0.0.0.0", 0)
      .addDnsServer(args.dns)
      .apply {
        // Without an IPv6 address Android blocks IPv6 instead of letting it bypass the VPN.
        args.address6?.let {
          addAddress(it, args.prefix6)
          addRoute("::", 0)
        }
      }
      // The core is a child of this app, and its own connections must leave the device.
      .addDisallowedApplication(packageName)
      .setConfigureIntent(openApp())
      .establish()

  private fun openApp() = PendingIntent.getActivity(
    this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE,
  )

  private fun notification(): Notification {
    getSystemService(NotificationManager::class.java).createNotificationChannel(
      NotificationChannel(CHANNEL_ID, getString(R.string.vpn_channel), NotificationManager.IMPORTANCE_LOW)
    )
    val disconnect = PendingIntent.getService(
      this, 0, Intent(this, NyanpasuVpnService::class.java).setAction(ACTION_DISCONNECT),
      PendingIntent.FLAG_IMMUTABLE,
    )
    return Notification.Builder(this, CHANNEL_ID)
      .setSmallIcon(R.drawable.ic_vpn)
      .setContentTitle(getString(R.string.app_name))
      .setContentText(getString(R.string.vpn_active))
      .setContentIntent(openApp())
      .setOngoing(true)
      .addAction(Notification.Action.Builder(null, getString(R.string.vpn_disconnect), disconnect).build())
      .build()
  }

  companion object {
    private const val NOTIFICATION_ID = 1
    private const val CHANNEL_ID = "vpn"
    private const val ACTION_DISCONNECT = "moe.elaina.clash.nyanpasu.DISCONNECT_VPN"

    // All of these are used on the main thread only.
    private var instance: NyanpasuVpnService? = null
    private var pending: ((NyanpasuVpnService) -> Unit)? = null
    var onEnded: (() -> Unit)? = null

    /** Runs `use` with the service, starting it first where needed. */
    fun withService(context: Context, use: (NyanpasuVpnService) -> Unit) {
      instance?.let { return use(it) }
      pending = use
      context.startForegroundService(Intent(context, NyanpasuVpnService::class.java))
    }

    fun stop() {
      instance?.end()
    }
  }
}
