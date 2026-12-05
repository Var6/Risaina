package com.risaina.app.core.datastore

import android.content.Context
import androidx.core.content.edit
import com.risaina.app.core.common.TimeProvider
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import java.time.Duration
import javax.inject.Inject
import javax.inject.Singleton

/**
 * The pairing code from a partner invite link (https://risaina.app/join/{code}) opened before the
 * person could use it: kept through sign-in or sign-up, then handed to the pairing screen, which
 * takes it once. A code works for 24 hours, so a kept one is dropped after that too.
 *
 * SharedPreferences (excluded from backup, like every store here), so it survives the process
 * being killed while the person signs up in another app (a password manager, their email).
 */
@Singleton
class PendingJoinStore @Inject constructor(
    @ApplicationContext context: Context,
    private val time: TimeProvider,
) {
    private val prefs = context.getSharedPreferences("pending_join", Context.MODE_PRIVATE)
    private val _code = MutableStateFlow(read())

    /** The kept code, or null. Expiry is checked again by [take] and [current]. */
    val code: StateFlow<String?> = _code

    fun put(code: String) {
        prefs.edit { putString(KEY_CODE, code); putLong(KEY_AT, time.now().toEpochMilli()) }
        _code.value = code
    }

    /** The kept code while it is fresh; an expired one is cleared. */
    fun current(): String? = read().also { _code.value = it }

    /** Hands the code over once: the pairing screen fills it in, and it is gone from here. */
    fun take(): String? = current().also { if (it != null) clear() }

    fun clear() {
        prefs.edit { remove(KEY_CODE); remove(KEY_AT) }
        _code.value = null
    }

    private fun read(): String? {
        val code = prefs.getString(KEY_CODE, null) ?: return null
        val at = prefs.getLong(KEY_AT, 0L)
        val age = time.now().toEpochMilli() - at
        // A clock moved well back past the save also counts as stale (a small correction doesn't).
        if (age < -SKEW.toMillis() || age > MAX_AGE.toMillis()) {
            prefs.edit { remove(KEY_CODE); remove(KEY_AT) }
            return null
        }
        return code
    }

    private companion object {
        const val KEY_CODE = "code"
        const val KEY_AT = "saved_at"
        val MAX_AGE: Duration = Duration.ofHours(24)
        val SKEW: Duration = Duration.ofMinutes(5)
    }
}
