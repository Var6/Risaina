package com.risaina.app.core.datastore

import com.risaina.app.core.common.TimeProvider
import com.risaina.app.testutil.contextWithPrefs
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.time.Duration
import java.time.Instant
import java.time.ZoneId

/** The code from a partner invite link, kept through sign-in and handed to the pairing screen once. */
class PendingJoinStoreTest {
    private var now = Instant.parse("2026-12-05T10:00:00Z")
    private val time = object : TimeProvider {
        override fun now(): Instant = now
        override fun zone(): ZoneId = ZoneId.of("Asia/Kolkata")
    }
    private val context = contextWithPrefs()
    private val store = PendingJoinStore(context, time)

    @Test fun `a kept code survives a new process`() {
        store.put("ABCDE12345")
        assertEquals("ABCDE12345", store.code.value)
        assertEquals("ABCDE12345", PendingJoinStore(context, time).code.value)
    }

    @Test fun `taking the code hands it over once`() {
        store.put("ABCDE12345")
        assertEquals("ABCDE12345", store.take())
        assertNull(store.take())
        assertNull(store.code.value)
        assertNull(PendingJoinStore(context, time).current())
    }

    @Test fun `a newer link replaces the kept code`() {
        store.put("ABCDE12345")
        store.put("FGHJK67890")
        assertEquals("FGHJK67890", store.take())
    }

    @Test fun `a code is kept for 24 hours, then dropped`() {
        store.put("ABCDE12345")
        now = now.plus(Duration.ofHours(23)).plus(Duration.ofMinutes(59))
        assertEquals("ABCDE12345", store.current())
        now = now.plus(Duration.ofMinutes(2))
        assertNull(store.take())
        assertNull(store.code.value)
        assertNull(PendingJoinStore(context, time).code.value)
    }

    @Test fun `an expired code is gone when the app starts again`() {
        store.put("ABCDE12345")
        now = now.plus(Duration.ofDays(2))
        assertNull(PendingJoinStore(context, time).code.value)
    }

    @Test fun `a clock set far back drops the code, a small correction does not`() {
        store.put("ABCDE12345")
        now = now.minus(Duration.ofMinutes(2))
        assertEquals("ABCDE12345", store.current())
        now = now.minus(Duration.ofHours(1))
        assertNull(store.current())
    }

    @Test fun `clear drops it`() {
        store.put("ABCDE12345")
        store.clear()
        assertNull(store.code.value)
        assertNull(store.take())
    }
}
