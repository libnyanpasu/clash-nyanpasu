package moe.elaina.clash.nyanpasu

import android.app.Activity
import android.net.VpnService
import android.os.Handler
import android.os.Looper
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Channel
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin

@InvokeArg
class OpenArgs {
  lateinit var address: String
  var prefix: Int = 0
  lateinit var dns: String
  var address6: String? = null
  var prefix6: Int = 0
  var mtu: Int = 0
}

@InvokeArg
class WatchArgs {
  lateinit var channel: Channel
}

/** What the shell's Rust half asks of the VPN; the page has no access to these commands. */
@TauriPlugin
class VpnPlugin(activity: Activity) : Plugin(activity) {
  // The VPN outlives the activity.
  private val context = activity.applicationContext
  private val main = Handler(Looper.getMainLooper())

  /** Hands over the descriptor of a new device. The caller owns it from then on. */
  @Command
  fun open(invoke: Invoke) {
    val args = invoke.parseArgs(OpenArgs::class.java)
    main.post {
      if (VpnService.prepare(context) != null) {
        invoke.reject("the user has not allowed the VPN")
        return@post
      }
      try {
        NyanpasuVpnService.withService(context) { service ->
          try {
            val device = service.establish(args)
            if (device == null) invoke.reject("Android refused the VPN")
            else invoke.resolve(JSObject().put("fd", device.detachFd()))
          } catch (error: Exception) {
            invoke.reject("cannot create the VPN: ${error.message}")
          }
        }
      } catch (error: Exception) {
        invoke.reject("cannot start the VPN service: ${error.message}")
      }
    }
  }

  @Command
  fun close(invoke: Invoke) {
    main.post {
      NyanpasuVpnService.stop()
      invoke.resolve()
    }
  }

  /** Reports each time the VPN ends without `close`. */
  @Command
  fun watch(invoke: Invoke) {
    val channel = invoke.parseArgs(WatchArgs::class.java).channel
    main.post {
      NyanpasuVpnService.onEnded = { channel.send(JSObject()) }
      invoke.resolve()
    }
  }
}
