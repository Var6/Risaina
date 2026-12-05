package com.risaina.app.core.domain

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Links to the website: partner invites that open the app, public pages and the dashboard handoff. */
class RisainaWebTest {
    @Test fun `an invite link gives its code`() {
        assertEquals("ABCDE12345", RisainaWeb.joinCode("https://risaina.app/join/ABCDE12345"))
        assertEquals("ABCDE12345", RisainaWeb.joinCode("https://risaina.app/join/abcde12345/"))
        assertEquals("ABCDE12345", RisainaWeb.joinCode("https://RISAINA.APP/join/ABCDE-12345?utm=x#top"))
        assertEquals("ABCDE12345", RisainaWeb.joinCode("https://risaina.app:443/join/ABCDE12345"))
    }

    @Test fun `codes are read as the server reads them`() {
        // O is 0, I and L are 1; spaces and dashes are ignored.
        assertEquals("0BCDE12311", RisainaWeb.joinCode("https://risaina.app/join/OBCDE123IL"))
        assertEquals("ABCDE12345", RisainaWeb.joinCode("https://risaina.app/join/ABCDE%2012345"))
    }

    @Test fun `only risaina app over https counts`() {
        listOf(
            "http://risaina.app/join/ABCDE12345",
            "https://www.risaina.app/join/ABCDE12345",
            "https://risaina.app.example.com/join/ABCDE12345",
            "https://example.com/risaina.app/join/ABCDE12345",
            "https://risaina.app@example.com/join/ABCDE12345",
            "https://user@risaina.app/join/ABCDE12345",
            "https://risaina.app:8443/join/ABCDE12345",
            "risaina://app/join/ABCDE12345",
            "javascript:alert(1)",
        ).forEach { assertNull(it, RisainaWeb.joinCode(it)) }
    }

    @Test fun `anything but a code on the join path is ignored`() {
        listOf(
            "https://risaina.app/join/",
            "https://risaina.app/join/ABCDE1234",
            "https://risaina.app/join/ABCDE123456",
            "https://risaina.app/join/ABCDE1234U",
            "https://risaina.app/join/ABCDE12345/more",
            "https://risaina.app/joinABCDE12345",
            "https://risaina.app/aanya-kabir",
            "not a link at all",
        ).forEach { assertNull(it, RisainaWeb.joinCode(it)) }
    }

    @Test fun `links the app hands out`() {
        assertEquals("https://risaina.app/join/ABCDE12345", RisainaWeb.joinLink("ABCDE12345"))
        assertEquals("https://risaina.app/aanya-kabir", RisainaWeb.siteLink("aanya-kabir"))
        assertEquals("ABCDE12345", RisainaWeb.joinCode(RisainaWeb.joinLink("ABCDE12345")))
    }

    @Test fun `the handoff url encodes the code and the next path`() {
        val id = "65a1b2c3d4e5f60718293a4b"
        assertEquals("/dashboard/$id", RisainaWeb.dashboardPath(id))
        assertEquals(
            "https://risaina.app/auth/handoff?code=abc-_123&next=%2Fdashboard%2F$id",
            RisainaWeb.handoffUrl("abc-_123", RisainaWeb.dashboardPath(id)),
        )
        // A code with characters outside base64url still can't break out of its parameter.
        assertEquals(
            "https://risaina.app/auth/handoff?code=a%2Bb%2F%3D%26next%3D%2Fevil&next=%2Fdashboard",
            RisainaWeb.handoffUrl("a+b/=&next=/evil", "/dashboard"),
        )
        assertEquals("/dashboard/a%2Fb%20c", RisainaWeb.dashboardPath("a/b c"))
    }
}
