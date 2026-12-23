package moe.elaina.clash.nyanpasu

import android.net.VpnService
import android.os.Bundle
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  private var webView: WebView? = null

  /** The covered CSS pixels as "top,right,bottom,left"; read off the main thread. */
  @Volatile private var safeArea = "0,0,0,0"

  private val vpnConsent =
    registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
      val allowed = result.resultCode == RESULT_OK
      webView?.evaluateJavascript(
        "window.dispatchEvent(new CustomEvent('nyanpasu:vpn-consent', { detail: $allowed }))", null
      )
    }

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    // The three-button bar would otherwise get a scrim over the page.
    window.isNavigationBarContrastEnforced = false
    // The webview draws behind the system bars, and the page keeps its controls clear of
    // them. Older webviews report no safe areas, so the sizes are handed over from here.
    ViewCompat.setOnApplyWindowInsetsListener(findViewById<View>(android.R.id.content)) { view, insets ->
      val bars = insets.getInsets(
        WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
      )
      val keyboard = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom
      // The keyboard shrinks the webview instead, which then ends above the navigation bar.
      view.setPadding(0, 0, 0, keyboard)
      val density = resources.displayMetrics.density
      val bottom = if (keyboard > 0) 0 else bars.bottom
      safeArea = listOf(bars.top, bars.right, bottom, bars.left)
        .joinToString(",") { (it / density).toString() }
      webView?.evaluateJavascript("window.dispatchEvent(new Event('nyanpasu:insets'))", null)
      WindowInsetsCompat.CONSUMED
    }
  }

  override fun onWebViewCreate(webView: WebView) {
    this.webView = webView
    webView.addJavascriptInterface(SystemBars(), "__NYANPASU_SYSTEM_BARS__")
    webView.addJavascriptInterface(Vpn(), "__NYANPASU_VPN__")
    onBackPressedDispatcher.addCallback(this, PageBack(webView))
  }

  /** Lets the page close an open overlay before the gesture leaves the page or the app. */
  private inner class PageBack(private val webView: WebView) : OnBackPressedCallback(true) {
    override fun handleOnBackPressed() {
      val offer = "window.dispatchEvent(new Event('nyanpasu:back', { cancelable: true }))"
      webView.evaluateJavascript(offer) { unhandled ->
        if (unhandled == "false") return@evaluateJavascript
        isEnabled = false
        onBackPressedDispatcher.onBackPressed()
        isEnabled = true
      }
    }
  }

  private inner class Vpn {
    /** Whether the user allowed the VPN. If not, asks and reports the answer as an event. */
    @JavascriptInterface
    fun prepare(): Boolean {
      val request = VpnService.prepare(this@MainActivity) ?: return true
      runOnUiThread { vpnConsent.launch(request) }
      return false
    }
  }

  private inner class SystemBars {
    @JavascriptInterface fun safeArea(): String = safeArea

    @JavascriptInterface
    fun setDarkTheme(dark: Boolean) {
      runOnUiThread {
        WindowCompat.getInsetsController(window, window.decorView).run {
          isAppearanceLightStatusBars = !dark
          isAppearanceLightNavigationBars = !dark
        }
      }
    }
  }
}
