package com.risaina.app.feature.wedding

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.risaina.app.core.common.AppError
import com.risaina.app.core.common.AppResult
import com.risaina.app.core.data.CoupleRepository
import com.risaina.app.core.data.WeddingRepository
import com.risaina.app.core.domain.RisainaWeb
import com.risaina.app.core.model.WeddingSite
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import javax.inject.Inject

/** The list of sites, as far as the server has answered. */
sealed interface SitesLoad {
    data object Loading : SitesLoad
    data class Ready(val sites: List<WeddingSite>) : SitesLoad
    /** The server is older than wedding websites (404). */
    data object NotAvailable : SitesLoad
    data class Failed(val message: String) : SitesLoad
}

data class WeddingWebsiteUiState(
    val load: SitesLoad = SitesLoad.Loading,
    /** The partner's display name, for "Shared by …" and the form's second name. */
    val partnerName: String? = null,
    /** False before pairing: the screen also opens from the pairing screen, so anyone can make a site (D4). */
    val paired: Boolean = false,
    val formOpen: Boolean = false,
    val creating: Boolean = false,
    val formError: String? = null,
    /** Each site's one-line summary by site id, filled in after the list loads; a missing entry shows nothing. */
    val summaries: Map<String, String> = emptyMap(),
    /** The summaries are still being fetched (the cards show without them meanwhile). */
    val summariesLoading: Boolean = false,
    /** The site whose dashboard is being opened (one at a time). */
    val opening: String? = null,
)

/** One-off things the screen does: open the browser, show a message. */
sealed interface WeddingEffect {
    data class OpenUrl(val url: String) : WeddingEffect
    data class Message(val text: String) : WeddingEffect
}

@HiltViewModel
class WeddingWebsiteViewModel @Inject constructor(
    private val weddings: WeddingRepository,
    coupleRepository: CoupleRepository,
) : ViewModel() {
    private val _state = MutableStateFlow(WeddingWebsiteUiState())
    val state: StateFlow<WeddingWebsiteUiState> = _state

    private val _effects = Channel<WeddingEffect>(Channel.BUFFERED)
    val effects: Flow<WeddingEffect> = _effects.receiveAsFlow()

    private var myName = ""

    // The form's fields, in snapshot state read directly by the text fields (see MessagesViewModel.composer).
    var nameA by mutableStateOf("")
        private set
    var nameB by mutableStateOf("")
        private set
    private var titleInput by mutableStateOf("")
    private var titleEdited by mutableStateOf(false)

    /** What the title field shows: "A & B" from the names until the person types their own. */
    val title: String get() = if (titleEdited) titleInput else defaultTitle(nameA, nameB)

    init {
        viewModelScope.launch {
            combine(coupleRepository.profile, coupleRepository.partner) { me, partner -> me?.displayName.orEmpty() to partner }
                .collect { (me, partner) ->
                    myName = me
                    _state.update { it.copy(partnerName = partner?.displayName?.takeIf { p -> p.isNotBlank() }, paired = partner != null) }
                }
        }
        refresh()
    }

    fun refresh() {
        viewModelScope.launch {
            // Keep a list on screen while it reloads; only the first load shows the spinner.
            if (_state.value.load !is SitesLoad.Ready) _state.update { it.copy(load = SitesLoad.Loading) }
            val load = when (val r = weddings.sites()) {
                is AppResult.Success -> SitesLoad.Ready(r.value)
                is AppResult.Failure -> if (r.error is AppError.NotFound) SitesLoad.NotAvailable else SitesLoad.Failed(r.error.weddingMessage())
            }
            val sites = (load as? SitesLoad.Ready)?.sites.orEmpty()
            _state.update { it.copy(load = load, summariesLoading = sites.isNotEmpty()) }
            if (sites.isNotEmpty()) {
                // One overview request per site, side by side; a failure leaves that card without a line.
                val lines = coroutineScope { sites.map { site -> async { site.id to weddings.summaryLine(site.id) } }.awaitAll() }
                _state.update { s -> s.copy(summaries = lines.mapNotNull { (id, line) -> line?.let { id to it } }.toMap(), summariesLoading = false) }
            }
        }
    }

    /** Opens the form with both names filled in when they're known (still editable). */
    fun openForm() {
        if (nameA.isBlank()) nameA = myName
        if (nameB.isBlank()) nameB = _state.value.partnerName.orEmpty()
        _state.update { it.copy(formOpen = true, formError = null) }
    }

    fun closeForm() = _state.update { it.copy(formOpen = false, formError = null) }

    fun onNameA(v: String) { nameA = v; _state.update { it.copy(formError = null) } }
    fun onNameB(v: String) { nameB = v; _state.update { it.copy(formError = null) } }
    fun onTitle(v: String) { titleInput = v; titleEdited = true; _state.update { it.copy(formError = null) } }

    fun create() {
        if (_state.value.creating) return
        val a = nameA.trim()
        val b = nameB.trim()
        val t = title.trim().ifBlank { defaultTitle(a, b) }
        val problem = when {
            a.isEmpty() || b.isEmpty() -> "Add both of your names."
            a.length > MAX_NAME || b.length > MAX_NAME -> "Names can be up to $MAX_NAME characters."
            t.length > MAX_TITLE -> "The title can be up to $MAX_TITLE characters."
            else -> null
        }
        if (problem != null) { _state.update { it.copy(formError = problem) }; return }
        viewModelScope.launch {
            _state.update { it.copy(creating = true, formError = null) }
            when (val r = weddings.create(t, a, b)) {
                is AppResult.Success -> {
                    val before = (_state.value.load as? SitesLoad.Ready)?.sites.orEmpty().filter { it.id != r.value.id }
                    _state.update { it.copy(creating = false, formOpen = false, load = SitesLoad.Ready(listOf(r.value) + before)) }
                    titleInput = ""; titleEdited = false
                    _effects.send(WeddingEffect.Message("Your wedding website is ready. Open the dashboard to add your events and publish it."))
                }
                is AppResult.Failure -> _state.update { it.copy(creating = false, formError = r.error.weddingMessage()) }
            }
        }
    }

    /** Signs the website in as this account (a 60-second, single-use code), then opens the site's dashboard. */
    fun openDashboard(site: WeddingSite) {
        if (_state.value.opening != null) return
        viewModelScope.launch {
            _state.update { it.copy(opening = site.id) }
            when (val r = weddings.webHandoffCode()) {
                is AppResult.Success -> _effects.send(WeddingEffect.OpenUrl(RisainaWeb.handoffUrl(r.value, RisainaWeb.dashboardPath(site.id))))
                is AppResult.Failure -> _effects.send(
                    WeddingEffect.Message(
                        if (r.error is AppError.NotFound) "Opening the dashboard from the app isn't available yet. Sign in at risaina.app instead."
                        else r.error.weddingMessage(),
                    ),
                )
            }
            _state.update { it.copy(opening = null) }
        }
    }

    companion object {
        const val MAX_NAME = 60
        const val MAX_TITLE = 120
        const val NOT_AVAILABLE = "Wedding websites need a newer Risaina server. Check again after the next update."

        /** "Aanya & Kabir", or just the one name given. */
        fun defaultTitle(a: String, b: String): String = listOf(a.trim(), b.trim()).filter { it.isNotEmpty() }.joinToString(" & ")
    }
}

/** Plain words for what went wrong with a wedding website, including the server's celebration codes. */
internal fun AppError.weddingMessage(): String = when (this) {
    is AppError.Offline -> "You're offline."
    // The free server sleeps when nobody uses it; its first answer can take up to a minute.
    is AppError.Timeout -> "The server is waking up, which can take up to a minute. Try again."
    is AppError.NotFound -> WeddingWebsiteViewModel.NOT_AVAILABLE
    is AppError.Conflict -> when (code) {
        WeddingRepository.LIMIT_REACHED -> "You've made as many wedding websites as one account can have."
        WeddingRepository.SLUG_TAKEN -> "That web address was just taken. Try again."
        else -> "That didn't go through. Try again."
    }
    is AppError.VersionConflict -> "This was changed meanwhile. Try again."
    is AppError.Validation -> "Check the names and the title, then try again."
    is AppError.RateLimited -> "Too many tries. Wait a minute and try again."
    is AppError.Unauthorized -> "Please sign in again."
    is AppError.Forbidden -> "You can't change this website."
    is AppError.Server -> "Something went wrong on our side. Try again."
    is AppError.Unknown -> "Something went wrong. Try again."
}
