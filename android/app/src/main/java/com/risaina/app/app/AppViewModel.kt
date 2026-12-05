package com.risaina.app.app

import android.net.Uri
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.risaina.app.core.data.AuthRepository
import com.risaina.app.core.data.CoupleRepository
import com.risaina.app.core.data.PairingState
import com.risaina.app.core.datastore.PendingJoinStore
import com.risaina.app.core.datastore.PreferencesStore
import com.risaina.app.core.domain.RisainaWeb
import com.risaina.app.core.datastore.SessionStore
import com.risaina.app.core.model.DarkMode
import com.risaina.app.core.network.SessionEvents
import com.risaina.app.core.sync.ConnectivityObserver
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import javax.inject.Inject

/** Which root the user belongs in. Navigation resets to it whenever it changes. */
enum class Gate { LOADING, WELCOME, SIGN_IN, PAIRING, HOME }

data class AppUiState(
    val gate: Gate = Gate.LOADING,
    val darkMode: DarkMode = DarkMode.SYSTEM,
    val reducedMotion: Boolean = false,
    val online: Boolean = true,
    val accent: String = "ROSEWOOD",
    val background: String = "GLOW",
    /** A partner invite link's code waiting to be used (see [JoinRouting]). */
    val pendingJoin: String? = null,
) { val loading get() = gate == Gate.LOADING }

@HiltViewModel
class AppViewModel @Inject constructor(
    private val sessionStoreRef: SessionStore,
    preferencesStore: PreferencesStore,
    coupleRepository: CoupleRepository,
    connectivity: ConnectivityObserver,
    sessionEvents: SessionEvents,
    private val authRepository: AuthRepository,
    private val pendingJoin: PendingJoinStore,
) : ViewModel() {

    private val _deepLinks = MutableSharedFlow<Uri>(extraBufferCapacity = 4)
    val deepLinks: SharedFlow<Uri> = _deepLinks

    /**
     * One per partner invite link that arrived, for the "sign in first" message. A channel, not a
     * shared flow: the link that launched the app arrives before the UI collects, and must not be lost.
     */
    private val _joinArrivals = Channel<Unit>(Channel.CONFLATED)
    val joinArrivals: Flow<Unit> = _joinArrivals.receiveAsFlow()

    val uiState: StateFlow<AppUiState> = combine(
        sessionStoreRef.session, preferencesStore.onboardingDone, coupleRepository.pairingState,
        preferencesStore.preferences, connectivity.isOnline,
    ) { session, onboardingDone, pairing, prefs, online ->
        val gate = when {
            session == null -> if (onboardingDone) Gate.SIGN_IN else Gate.WELCOME
            pairing is PairingState.Loading -> Gate.LOADING
            pairing is PairingState.Paired -> Gate.HOME
            else -> Gate.PAIRING
        }
        AppUiState(gate = gate, darkMode = prefs.darkMode, reducedMotion = prefs.reducedMotion, online = online, accent = prefs.accent, background = prefs.background)
    }.combine(pendingJoin.code) { state, code -> state.copy(pendingJoin = code) }
        .stateIn(viewModelScope, SharingStarted.Eagerly, AppUiState())

    init {
        viewModelScope.launch {
            // Pull server truth on launch; a stale local couple state would otherwise linger.
            if (sessionStoreRef.current() != null) coupleRepository.refreshMe() else Unit
        }
        viewModelScope.launch { sessionEvents.expired.collect { authRepository.onSessionExpired() } }
    }

    suspend fun isSignedIn(): Boolean = sessionStoreRef.current() != null

    /** A link that reached the running app (onNewIntent): an invite link is kept, anything else navigates. */
    fun onDeepLink(uri: Uri?) {
        if (uri == null) return
        if (!onJoinLink(uri)) _deepLinks.tryEmit(uri)
    }

    /**
     * The link that launched the app. NavHost opens risaina://app links itself; it has no screen for
     * an invite link, so that one is taken here. Only on a real launch, not on a re-creation (rotation).
     */
    fun onLaunchLink(uri: Uri?) { if (uri != null) onJoinLink(uri) }

    /** The invite link was answered with "already paired": nothing to keep. */
    fun dropPendingJoin() = pendingJoin.clear()

    private fun onJoinLink(uri: Uri): Boolean {
        val code = RisainaWeb.joinCode(uri.toString()) ?: return false
        pendingJoin.put(code)
        _joinArrivals.trySend(Unit)
        return true
    }
}
