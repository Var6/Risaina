package com.risaina.app.core.model

/** A wedding site's state on the website. A value this build doesn't know is [UNKNOWN], shown with no label. */
enum class SiteStatus(val wire: String) {
    DRAFT("draft"), PUBLISHED("published"), ARCHIVED("archived"), UNKNOWN("");

    companion object {
        fun fromWire(value: String?): SiteStatus = entries.firstOrNull { it != UNKNOWN && it.wire.equals(value, ignoreCase = true) } ?: UNKNOWN
    }
}

/**
 * A wedding website (a celebration on the server), as the app lists it. The same sites the website's
 * dashboard manages: one account system, one database.
 */
data class WeddingSite(
    val id: String,
    val title: String,
    val slug: String,
    val status: SiteStatus,
    /** The partner made it (role `partner`); the person can still manage it with them. */
    val sharedByPartner: Boolean,
    val nameA: String,
    val nameB: String,
)
