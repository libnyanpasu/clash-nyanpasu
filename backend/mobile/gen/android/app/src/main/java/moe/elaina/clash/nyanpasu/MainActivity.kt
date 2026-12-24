package moe.elaina.clash.nyanpasu

import android.content.Context
import android.os.Build
import android.os.Bundle
import android.view.RoundedCorner
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.BackEventCompat
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  private var webView: WebView? = null

  /** The covered CSS pixels as "top,right,bottom,left"; read off the main thread. */
  @Volatile private var safeArea = "0,0,0,0"

  /** What the page last asked for, to restore after letting the system go back. */
  private var backEnabled = false

  override fun onCreate(savedInstanceState: Bundle?) {
    // Register the JVM with rustls-platform-verifier before Tauri starts Rust.
    initTls(applicationContext)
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
    webView.addJavascriptInterface(ShellWindow(), "__NYANPASU_WINDOW__")
    // Added after the Tauri app plugin's callback, so this one wins while it is enabled.
    onBackPressedDispatcher.addCallback(this, pageBack)
  }

  /**
   * Lets the page handle the back gesture. It starts disabled, so that the system plays its
   * own preview of leaving the window until the page has something to go back from.
   */
  private val pageBack = object : OnBackPressedCallback(false) {
    override fun handleOnBackStarted(backEvent: BackEventCompat) =
      dispatchProgress("nyanpasu:back-start", backEvent)

    override fun handleOnBackProgressed(backEvent: BackEventCompat) =
      dispatchProgress("nyanpasu:back-progress", backEvent)

    override fun handleOnBackCancelled() {
      webView?.evaluateJavascript("window.dispatchEvent(new Event('nyanpasu:back-cancel'))", null)
    }

    override fun handleOnBackPressed() {
      val offer = "window.dispatchEvent(new Event('nyanpasu:back', { cancelable: true }))"
      webView?.evaluateJavascript(offer) { unhandled ->
        if (unhandled == "false") return@evaluateJavascript
        isEnabled = false
        onBackPressedDispatcher.onBackPressed()
        isEnabled = backEnabled
      }
    }
  }

  private fun dispatchProgress(name: String, event: BackEventCompat) {
    val edge = if (event.swipeEdge == BackEventCompat.EDGE_RIGHT) "right" else "left"
    val density = resources.displayMetrics.density
    val detail = "{ progress: ${event.progress}, edge: '$edge', " +
      "touchY: ${event.touchY / density}, cornerRadius: ${screenCornerRadius() / density} }"
    webView?.evaluateJavascript(
      "window.dispatchEvent(new CustomEvent('$name', { detail: $detail }))",
      null
    )
  }

  /** The smaller one of the top and bottom corners, as the system rounds its own windows. */
  private fun screenCornerRadius(): Int {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return 0
    val insets = window.decorView.rootWindowInsets ?: return 0
    return minOf(
      insets.getRoundedCorner(RoundedCorner.POSITION_TOP_LEFT)?.radius ?: 0,
      insets.getRoundedCorner(RoundedCorner.POSITION_BOTTOM_LEFT)?.radius ?: 0,
    )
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

  private inner class ShellWindow {
    @JavascriptInterface
    fun setBackEnabled(enabled: Boolean) {
      runOnUiThread {
        backEnabled = enabled
        pageBack.isEnabled = enabled
      }
    }
  }

  private companion object {
    init {
      System.loadLibrary("clash_nyanpasu_mobile")
    }

    @JvmStatic external fun initTls(context: Context)
  }
}
