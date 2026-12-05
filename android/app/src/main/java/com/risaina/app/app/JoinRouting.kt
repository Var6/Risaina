package com.risaina.app.app

/** What to do with a partner invite link's code (https://risaina.app/join/{code}) where the person is. */
enum class JoinRoute {
    /** Nothing to do yet: no code, or the app is still finding out who is signed in. */
    WAIT,
    /** Signed out: the code is kept until they sign in or sign up. */
    SIGN_IN_FIRST,
    /** Signed in and not paired: the pairing screen opens with the code filled in, ready to Join. */
    OPEN_PAIRING,
    /** Already paired: a short message; the code is dropped and nothing else happens. */
    ALREADY_PAIRED,
}

object JoinRouting {
    fun isSignedOut(gate: Gate): Boolean = gate == Gate.WELCOME || gate == Gate.SIGN_IN

    fun decide(gate: Gate, code: String?): JoinRoute = when {
        code.isNullOrBlank() || gate == Gate.LOADING -> JoinRoute.WAIT
        isSignedOut(gate) -> JoinRoute.SIGN_IN_FIRST
        gate == Gate.PAIRING -> JoinRoute.OPEN_PAIRING
        else -> JoinRoute.ALREADY_PAIRED
    }

    const val SIGN_IN_FIRST_MESSAGE = "Sign in or create your account, and your partner's invite will be ready to join."
    const val ALREADY_PAIRED_MESSAGE = "You're already paired, so there's nothing to join."
}
