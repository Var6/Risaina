package com.risaina.app.core.domain

import java.net.URI
import java.net.URLEncoder

/**
 * The website at risaina.app: the same accounts and the same wedding sites as the app (one backend).
 * Partner invite links (`/join/{code}`) also open the app through Android App Links.
 */
object RisainaWeb {
    const val HOST = "risaina.app"
    const val ORIGIN = "https://$HOST"
    private const val JOIN_PREFIX = "/join/"

    /** Pairing codes: 10 characters of Crockford base32 (no I, L, O or U), as the server makes them. */
    private val code = Regex("[0-9A-HJKMNP-TV-Z]{10}")

    /** The partner invite link the website and other phones open: `https://risaina.app/join/{code}`. */
    fun joinLink(code: String): String = "$ORIGIN$JOIN_PREFIX$code"

    /** A wedding site's public page. */
    fun siteLink(slug: String): String = "$ORIGIN/$slug"

    /** Where the website's dashboard for one site lives (a same-site path, as the handoff requires). */
    fun dashboardPath(celebrationId: String): String = "/dashboard/" + encode(celebrationId)

    /**
     * Opens the website signed in as this account: the single-use code from POST /auth/web-handoff is
     * exchanged by the website, which then goes to [next] (a path starting with /dashboard).
     */
    fun handoffUrl(code: String, next: String): String =
        "$ORIGIN/auth/handoff?code=${encode(code)}&next=${encode(next)}"

    /**
     * The pairing code in a partner invite link, or null when [link] is anything else. Only
     * `https://risaina.app/join/{code}` counts: another host (a look-alike, `risaina.app.example.com`,
     * `risaina.app@example.com`), another scheme or port, or a code that isn't one gives null.
     * The code is read like the server reads it: case, dashes and spaces ignored, O as 0, I and L as 1.
     */
    fun joinCode(link: String): String? {
        val uri = runCatching { URI(link.trim()) }.getOrNull() ?: return null
        if (!uri.scheme.equals("https", ignoreCase = true)) return null
        if (!uri.host.equals(HOST, ignoreCase = true)) return null
        if (uri.rawUserInfo != null || (uri.port != -1 && uri.port != 443)) return null
        val path = uri.path ?: return null
        if (!path.startsWith(JOIN_PREFIX)) return null
        val raw = path.removePrefix(JOIN_PREFIX).trimEnd('/')
        if (raw.contains('/')) return null
        val normalised = raw.uppercase().filterNot { it == '-' || it.isWhitespace() }
            .replace('O', '0').replace('I', '1').replace('L', '1')
        return normalised.takeIf { code.matches(it) }
    }

    /** Form-encodes a query value or path segment, with spaces as %20 (the Charset overload needs API 33). */
    private fun encode(value: String): String = URLEncoder.encode(value, "UTF-8").replace("+", "%20")
}
