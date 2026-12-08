package com.risaina.app.core.data

import com.risaina.app.core.common.AppError
import com.risaina.app.core.common.AppResult
import com.risaina.app.core.common.map
import com.risaina.app.core.model.SiteStatus
import com.risaina.app.core.model.WeddingSite
import com.risaina.app.core.network.CelebrationDto
import com.risaina.app.core.network.CreateCelebrationRequest
import com.risaina.app.core.network.PartnerNamesDto
import com.risaina.app.core.network.RisainaApi
import com.risaina.app.core.network.apiCall
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Wedding websites, read live from the server each time: a handful of small rows that the website's
 * dashboard changes too, so the phone keeps no copy (no Room table). A 404 from these routes means a
 * server older than them; screens say "Not available yet".
 */
@Singleton
class WeddingRepository @Inject constructor(private val api: RisainaApi) {

    /** Mine and my partner's, newest first (the server's order). */
    suspend fun sites(): AppResult<List<WeddingSite>> =
        apiCall { api.celebrations() }.map { r -> r.items.filter { it.id.isNotBlank() }.map { it.toDomain() } }

    /**
     * Creates a site. No slug is sent, so the server makes one from the names. A 409 slug_taken can
     * still come back when another site took the same one at that moment; asking once more lets the
     * server pick the next free one.
     */
    suspend fun create(title: String, nameA: String, nameB: String): AppResult<WeddingSite> {
        val req = CreateCelebrationRequest(title.trim(), PartnerNamesDto(nameA.trim(), nameB.trim()))
        val first = apiCall { api.createCelebration(req) }
        val res = if ((first.errorOrNull() as? AppError.Conflict)?.code == SLUG_TAKEN) apiCall { api.createCelebration(req) } else first
        return res.map { it.celebration.toDomain() }
    }

    /**
     * One line for the site's card ("42 attending · 3 gifts to confirm"), or null when there is nothing
     * to say yet or the server is older than the overview (any failure: the card simply shows no line).
     */
    suspend fun summaryLine(siteId: String): String? = when (val r = apiCall { api.celebrationOverview(siteId) }) {
        is AppResult.Success -> weddingSummaryLine(r.value.rsvp.attendingPeople, r.value.money?.pendingCount ?: 0)
        is AppResult.Failure -> null
    }

    /** A single-use code that signs the website in as this account; blank from a broken answer is a failure. */
    suspend fun webHandoffCode(): AppResult<String> = when (val r = apiCall { api.webHandoff() }) {
        is AppResult.Success -> if (r.value.code.isNotBlank()) AppResult.Success(r.value.code) else AppResult.Failure(AppError.Server())
        is AppResult.Failure -> r
    }

    companion object {
        const val SLUG_TAKEN = "slug_taken"
        const val LIMIT_REACHED = "limit_reached"
    }
}

/** "42 attending · 3 gifts to confirm"; only the parts that are above zero, null when both are zero. */
internal fun weddingSummaryLine(attendingPeople: Int, pendingGifts: Int): String? = listOfNotNull(
    attendingPeople.takeIf { it > 0 }?.let { "$it attending" },
    pendingGifts.takeIf { it > 0 }?.let { if (it == 1) "1 gift to confirm" else "$it gifts to confirm" },
).joinToString(" · ").ifEmpty { null }

internal fun CelebrationDto.toDomain() = WeddingSite(
    id = id,
    title = title.ifBlank { listOf(partnerNames.a, partnerNames.b).filter { it.isNotBlank() }.joinToString(" & ") },
    slug = slug,
    status = SiteStatus.fromWire(status),
    sharedByPartner = role.equals("partner", ignoreCase = true),
    nameA = partnerNames.a,
    nameB = partnerNames.b,
)
