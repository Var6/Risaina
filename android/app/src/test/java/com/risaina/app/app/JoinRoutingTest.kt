package com.risaina.app.app

import org.junit.Assert.assertEquals
import org.junit.Test

/** Where a partner invite link's code goes, by who is signed in and whether they're paired. */
class JoinRoutingTest {
    private val code = "ABCDE12345"

    @Test fun `signed out keeps the code for after sign-in`() {
        assertEquals(JoinRoute.SIGN_IN_FIRST, JoinRouting.decide(Gate.WELCOME, code))
        assertEquals(JoinRoute.SIGN_IN_FIRST, JoinRouting.decide(Gate.SIGN_IN, code))
    }

    @Test fun `signed in and unpaired opens the pairing screen`() {
        assertEquals(JoinRoute.OPEN_PAIRING, JoinRouting.decide(Gate.PAIRING, code))
    }

    @Test fun `already paired only says so`() {
        assertEquals(JoinRoute.ALREADY_PAIRED, JoinRouting.decide(Gate.HOME, code))
    }

    @Test fun `nothing happens without a code or while loading`() {
        Gate.entries.forEach { assertEquals(JoinRoute.WAIT, JoinRouting.decide(it, null)) }
        Gate.entries.forEach { assertEquals(JoinRoute.WAIT, JoinRouting.decide(it, "")) }
        assertEquals(JoinRoute.WAIT, JoinRouting.decide(Gate.LOADING, code))
    }

    @Test fun `a code kept while signed out opens pairing once signed in`() {
        // The same kept code, as the gate moves from sign-in to pairing.
        val routes = listOf(Gate.LOADING, Gate.SIGN_IN, Gate.LOADING, Gate.PAIRING).map { JoinRouting.decide(it, code) }
        assertEquals(listOf(JoinRoute.WAIT, JoinRoute.SIGN_IN_FIRST, JoinRoute.WAIT, JoinRoute.OPEN_PAIRING), routes)
    }

    @Test fun `signing in to an account that is already paired drops the code`() {
        val routes = listOf(Gate.SIGN_IN, Gate.HOME).map { JoinRouting.decide(it, code) }
        assertEquals(listOf(JoinRoute.SIGN_IN_FIRST, JoinRoute.ALREADY_PAIRED), routes)
    }
}
