package com.risaina.app.core.domain

import com.risaina.app.feature.pairing.PairingCode
import com.risaina.app.feature.pairing.shareInviteText
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class PairingCodeTest {
    @Test fun `pasted share message yields the code`() {
        assertEquals("0T33T2VKG3", PairingCode.extract("Join me on Risaina. Open the app, choose “Enter a code”, and use: 0T33T2VKG3"))
    }
    @Test fun `typed codes with spaces dashes and lowercase`() {
        assertEquals("0T33T2VKG3", PairingCode.extract("0t33t 2vkg3"))
        assertEquals("0T33T2VKG3", PairingCode.extract("0T33T-2VKG3"))
    }
    @Test fun `partial typing keeps what was typed`() {
        assertEquals("0T33", PairingCode.extract("0t33"))
    }
    @Test fun `an invite link gives its code`() {
        assertEquals("0T33T2VKG3", PairingCode.extract("https://risaina.app/join/0T33T2VKG3"))
        assertEquals("0T33T2VKG3", PairingCode.extract("risaina.app/join/0t33t2vkg3"))
        assertEquals("0T33T2VKG3", PairingCode.extract("HTTPS://Risaina.App/join/0T33T2VKG3/"))
    }
    @Test fun `the share message carries the link and the code, and gives the code back`() {
        val text = shareInviteText("0T33T2VKG3")
        assertTrue(text.contains("https://risaina.app/join/0T33T2VKG3"))
        assertTrue(text.endsWith("use: 0T33T2VKG3"))
        assertEquals("0T33T2VKG3", PairingCode.extract(text))
    }
    @Test fun `the new share message gives the link's code`() {
        val message = "Join me on Risaina: https://risaina.app/join/0T33T2VKG3\nOr open the app, choose “Enter a code”, and use: 0T33T2VKG3"
        assertEquals("0T33T2VKG3", PairingCode.extract(message))
        assertEquals("0T33T2VKG3", PairingCode.extract("Tap this (https://risaina.app/join/0T33T2VKG3)."))
    }
    @Test fun `a link to another host is never read as a code`() {
        assertEquals("", PairingCode.extract("https://risaina.example.com/join/0T33T2VKG3"))
        assertEquals("", PairingCode.extract("http://risaina.app/join/0T33T2VKG3"))
        assertEquals("", PairingCode.extract("Join me https://evil.app/join/0T33T2VKG3"))
        // A real code typed next to a foreign link still counts.
        assertEquals("ABCDE12345", PairingCode.extract("see https://evil.app/x and use: ABCDE12345"))
    }
}
