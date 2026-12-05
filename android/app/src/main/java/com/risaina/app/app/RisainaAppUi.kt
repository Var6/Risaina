package com.risaina.app.app

import androidx.compose.animation.AnimatedContentTransitionScope
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavHostController
import androidx.navigation.compose.rememberNavController
import com.risaina.app.core.designsystem.components.ConnectivityBanner
import com.risaina.app.core.designsystem.theme.Risaina
import com.risaina.app.navigation.About
import com.risaina.app.navigation.ForgotPassword
import com.risaina.app.navigation.Home
import com.risaina.app.navigation.Pairing
import com.risaina.app.navigation.PairingIntro
import com.risaina.app.navigation.PrivacySettings
import com.risaina.app.navigation.RisainaNavHost
import com.risaina.app.navigation.SignIn
import com.risaina.app.navigation.SignUp
import com.risaina.app.navigation.WeddingWebsite
import com.risaina.app.navigation.Welcome
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

val LocalSnackbar = compositionLocalOf<SnackbarHostState> { error("no snackbar host") }

/** Root composable: owns the NavController, resets the back stack when the gate changes, routes deep links. */
@Composable
fun RisainaAppUi(
    state: AppUiState,
    deepLinks: Flow<android.net.Uri>,
    joinArrivals: Flow<Unit> = kotlinx.coroutines.flow.emptyFlow(),
    onDropPendingJoin: () -> Unit = {},
) {
    // The NavHost's start destination is fixed at first composition; later gate changes are
    // handled by resetting the back stack, never by swapping the graph.
    var startGate by rememberSaveable { mutableStateOf<Gate?>(null) }
    if (startGate == null && state.gate != Gate.LOADING) startGate = state.gate
    val fixedStart = startGate ?: return

    val navController = rememberNavController()
    val snackbar = remember { SnackbarHostState() }
    val messageScope = androidx.compose.runtime.rememberCoroutineScope()

    LaunchedEffect(state.gate) {
        if (state.gate == Gate.LOADING) return@LaunchedEffect
        navController.resetToGate(state.gate)
    }

    // rememberUpdatedState: the collector lives for the whole session, so it must read the
    // current gate, not the one from first composition (which was LOADING, dropping every link).
    val currentGate by androidx.compose.runtime.rememberUpdatedState(state.gate)
    LaunchedEffect(Unit) {
        deepLinks.collect { uri ->
            // Wait until the user is on the paired part of the app, then navigate.
            androidx.compose.runtime.snapshotFlow { currentGate }.first { it == Gate.HOME }
            navController.openDeepLink(uri)
        }
    }

    // Partner invite links (https://risaina.app/join/…). The code waits in PendingJoinStore; where it
    // goes follows the gate, so a code kept while signed out opens the pairing screen once the person
    // has signed in or signed up. The pairing screen takes the code from the store and fills it in.
    LaunchedEffect(state.gate, state.pendingJoin) {
        when (JoinRouting.decide(state.gate, state.pendingJoin)) {
            JoinRoute.OPEN_PAIRING -> if (navController.currentBackStackEntry?.destination?.hasRoute<Pairing>() != true) {
                navController.navigate(Pairing) { popUpTo(0) { inclusive = true }; launchSingleTop = true }
            }
            // Dropping the code restarts this effect, so the message is shown from outside it.
            JoinRoute.ALREADY_PAIRED -> { onDropPendingJoin(); messageScope.launch { snackbar.showSnackbar(JoinRouting.ALREADY_PAIRED_MESSAGE) } }
            JoinRoute.SIGN_IN_FIRST, JoinRoute.WAIT -> Unit
        }
    }
    // Said once per link that arrives while signed out (not again on every start while it waits).
    LaunchedEffect(Unit) {
        joinArrivals.collect {
            val gate = androidx.compose.runtime.snapshotFlow { currentGate }.first { it != Gate.LOADING }
            if (JoinRouting.isSignedOut(gate)) messageScope.launch { snackbar.showSnackbar(JoinRouting.SIGN_IN_FIRST_MESSAGE) }
        }
    }

    androidx.compose.runtime.CompositionLocalProvider(LocalSnackbar provides snackbar) {
        Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
            Column(Modifier.fillMaxSize()) {
                ConnectivityBanner(visible = !state.online && state.gate == Gate.HOME, text = "Offline — showing what's saved on this phone")
                RisainaNavHost(navController = navController, startGate = fixedStart, modifier = Modifier.fillMaxSize())
            }
            SnackbarHost(snackbar, Modifier.align(Alignment.BottomCenter))
        }
    }
}

/**
 * Opens a link that reached the running app (MainActivity is singleTask, so it comes through
 * onNewIntent): its screen opens on top of where the person is, and back returns there. It used to go
 * through handleDeepLink() with a plain intent, which clears the whole back stack and leaves the
 * link's screen alone on it, so its back arrow showed an empty screen (the SOS alarm's "see where
 * they are", the live-location notifications). Adding NEW_TASK | CLEAR_TASK is no answer either: that
 * rebuilds the stack from the graph's start destination, which is Welcome or PairingIntro for the
 * rest of the session in which the person signed in or paired. A link to Home goes back to Home.
 * A link with no screen is ignored, as handleDeepLink did.
 */
internal fun NavHostController.openDeepLink(uri: android.net.Uri) {
    if (!graph.hasDeepLink(uri)) return
    if (graph.findNode<Home>()?.hasDeepLink(uri) == true) {
        if (runCatching { getBackStackEntry<Home>() }.isSuccess) popBackStack<Home>(inclusive = false)
        else navigate(Home) { popUpTo(0) { inclusive = true } }
        return
    }
    // Single top: tapping the same notification twice does not stack the same screen twice.
    navigate(uri, androidx.navigation.navOptions { launchSingleTop = true })
}

private fun routeName(route: Any): String = route::class.qualifiedName ?: route.toString()

/** Destinations that belong to each gate. Anything not listed for an auth/pairing gate is a HOME destination. */
private val authRoutes = listOf(Welcome, SignIn, SignUp, ForgotPassword).map(::routeName)
private val pairingRoutes = listOf(PairingIntro, Pairing).map(::routeName)
/**
 * Open before pairing too: deleting the account and reading the privacy policy never need a partner,
 * and anyone can start a wedding website before pairing (decision D4).
 */
private val accountRoutes = listOf(PrivacySettings, About, WeddingWebsite).map(::routeName)

private fun NavHostController.resetToGate(gate: Gate) {
    val current = currentBackStackEntry?.destination?.route ?: ""
    // Privacy or About opened from the pairing screen sits on top of it: once paired, back must not
    // return to the pairing screen, so that stack is reset to Home too.
    val overPairing = previousBackStackEntry?.destination?.route.orEmpty().let { prev -> pairingRoutes.any { prev.startsWith(it) } }
    val belongs = when (gate) {
        Gate.WELCOME, Gate.SIGN_IN -> authRoutes.any { current.startsWith(it) }
        Gate.PAIRING -> (pairingRoutes + accountRoutes).any { current.startsWith(it) }
        Gate.HOME -> authRoutes.none { current.startsWith(it) } && pairingRoutes.none { current.startsWith(it) } && current.isNotEmpty() && !overPairing
        Gate.LOADING -> true
    }
    if (belongs) return
    val root: Any = when (gate) {
        Gate.WELCOME -> Welcome
        Gate.SIGN_IN -> SignIn
        Gate.PAIRING -> PairingIntro
        Gate.HOME -> Home
        Gate.LOADING -> return
    }
    navigate(root) {
        popUpTo(0) { inclusive = true }
        launchSingleTop = true
    }
}

/** Shared screen transitions, driven by the motion tokens. */
object Transitions {
    private const val SLIDE_FRACTION = 0.08f
    @Composable
    fun enter(): AnimatedContentTransitionScope<*>.() -> EnterTransition {
        val m = Risaina.motion
        return {
            if (m.reduced) fadeIn(tween(m.standardMs)) else fadeIn(tween(m.standardMs, easing = m.easeEmphasized)) +
                slideInHorizontally(tween(m.standardMs, easing = m.easeEmphasized)) { (it * SLIDE_FRACTION).toInt() }
        }
    }
    @Composable
    fun exit(): AnimatedContentTransitionScope<*>.() -> ExitTransition {
        val m = Risaina.motion
        return { fadeOut(tween(m.fastMs, easing = m.easeExit)) }
    }
    @Composable
    fun popEnter(): AnimatedContentTransitionScope<*>.() -> EnterTransition {
        val m = Risaina.motion
        return { fadeIn(tween(m.standardMs, easing = m.easeEmphasized)) }
    }
    @Composable
    fun popExit(): AnimatedContentTransitionScope<*>.() -> ExitTransition {
        val m = Risaina.motion
        return {
            if (m.reduced) fadeOut(tween(m.fastMs)) else fadeOut(tween(m.fastMs, easing = m.easeExit)) +
                slideOutHorizontally(tween(m.standardMs, easing = m.easeExit)) { (it * SLIDE_FRACTION).toInt() }
        }
    }
}
