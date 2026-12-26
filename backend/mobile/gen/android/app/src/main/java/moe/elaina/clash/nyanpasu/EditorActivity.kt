package moe.elaina.clash.nyanpasu

/** An editor in a window of its own, with its own card among the recent apps. */
class EditorActivity : ShellActivity() {
  /** Read from the intent, which Android keeps with the card after the process is gone. */
  override fun pagePath(): String? = intent.data?.getQueryParameter(PATH_PARAMETER)

  companion object {
    const val PATH_PARAMETER = "path"
  }
}
