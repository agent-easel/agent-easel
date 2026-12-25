package app.agenteasel.mobile

import android.content.Context
import androidx.appcompat.app.AppCompatDelegate
import com.margelo.nitroui.runtime.NitroActivity

class MainActivity : NitroActivity() {
  /**
   * The app is dark only. Choosing that later, from JS, makes Android recreate the Activity while the splash screen is
   * up. The first Activity's splash listener then stays on the window for good and can stop it from drawing.
   */
  override fun attachBaseContext(newBase: Context) {
    AppCompatDelegate.setDefaultNightMode(AppCompatDelegate.MODE_NIGHT_YES)
    super.attachBaseContext(newBase)
  }
}
