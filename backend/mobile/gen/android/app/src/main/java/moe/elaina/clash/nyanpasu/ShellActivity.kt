package moe.elaina.clash.nyanpasu

import android.app.ActivityManager.TaskDescription
import android.app.UiModeManager
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.RoundedCorner
import android.view.View
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.BackEventCompat
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat

/** What every window of the app has: the page draws edge to edge and drives its window. */
abstract class ShellActivity : TauriActivity() {
  private var webView: WebView? = null

  /** The covered CSS pixels as "top,right,bottom,left"; read off the main thread. */
  @Volatile private var safeArea = "0,0,0,0"

  /** What the page last asked for, to restore after letting the system go back. */
  private var backEnabled = false

  /** The page this window was opened for; `null` for the main window. */
  protected open fun pagePath(): String? = null

  override fun onCreate(savedInstanceState: Bundle?) {
    // Register the JVM with rustls-platform-verifier before Tauri starts Rust.
    initTls(applicationContext)
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    paintBackground()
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
    paintBackground()
    webView.addJavascriptInterface(SystemBars(), "__NYANPASU_SYSTEM_BARS__")
    webView.addJavascriptInterface(ShellWindow(), "__NYANPASU_WINDOW__")
    // Added after the Tauri app plugin's callback, so this one wins while it is enabled.
    onBackPressedDispatcher.addCallback(this, pageBack)
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    paintBackground()
  }

  /** Nothing else destroys the webview, so the page would run on after its window. */
  override fun onDestroy() {
    super.onDestroy()
    webView?.run {
      (parent as? ViewGroup)?.removeView(this)
      destroy()
    }
    webView = null
  }

  /**
   * Gives the window and the webview, which is white by itself, the page's colour as the
   * last page reported it, so that a window shows it from its first frame.
   */
  private fun paintBackground() {
    val night = resources.configuration.isNightModeActive
    val fallback = getColor(R.color.window_background)
    val color = appearance.getInt(if (night) NIGHT_BACKGROUND else DAY_BACKGROUND, fallback)
    window.setBackgroundDrawable(ColorDrawable(color))
    webView?.setBackgroundColor(color)
  }

  private val appearance by lazy { getSharedPreferences("appearance", MODE_PRIVATE) }

  /**
   * Keeps the history from the Tauri app plugin, which would step back in it wherever the
   * page leaves the back gesture to the system.
   */
  override fun onWebViewHistoryChanged(webView: WebView) = Unit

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

    @JavascriptInterface fun path(): String? = pagePath()

    @JavascriptInterface
    fun open(path: String) {
      if (!path.startsWith("/editor/")) return
      // The data names the document, so that Android returns to the window that already
      // shows this page. No action is set: tao would report a VIEW intent as an opened URL.
      val document = Uri.Builder()
        .scheme("nyanpasu")
        .authority("window")
        .appendQueryParameter(EditorActivity.PATH_PARAMETER, path)
        .build()
      val intent = Intent(this@ShellActivity, EditorActivity::class.java)
        .setData(document)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_DOCUMENT)
      runOnUiThread { startActivity(intent) }
    }

    /** Android keeps the mode, and starts the next windows in it. */
    @JavascriptInterface
    fun setTheme(mode: String, dayBackground: String, nightBackground: String) {
      appearance.edit()
        .putInt(DAY_BACKGROUND, Color.parseColor(dayBackground))
        .putInt(NIGHT_BACKGROUND, Color.parseColor(nightBackground))
        .apply()
      runOnUiThread {
        paintBackground()
        getSystemService(UiModeManager::class.java).setApplicationNightMode(
          when (mode) {
            "light" -> UiModeManager.MODE_NIGHT_NO
            "dark" -> UiModeManager.MODE_NIGHT_YES
            else -> UiModeManager.MODE_NIGHT_AUTO
          }
        )
      }
    }

    @JavascriptInterface
    fun setTitle(title: String) {
      runOnUiThread {
        val description = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
          TaskDescription.Builder().setLabel(title).build()
        } else {
          @Suppress("DEPRECATION") TaskDescription(title)
        }
        setTaskDescription(description)
      }
    }

    @JavascriptInterface
    fun close() {
      runOnUiThread { finishAndRemoveTask() }
    }
  }

  private companion object {
    const val DAY_BACKGROUND = "background-day"
    const val NIGHT_BACKGROUND = "background-night"

    init {
      System.loadLibrary("clash_nyanpasu_mobile")
    }

    @JvmStatic external fun initTls(context: Context)
  }
}
