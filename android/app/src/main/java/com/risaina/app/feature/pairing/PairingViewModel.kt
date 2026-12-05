package com.risaina.app.feature.pairing

import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.risaina.app.core.common.AppError
import com.risaina.app.core.common.AppResult
import com.risaina.app.core.data.AuthRepository
import com.risaina.app.core.data.CoupleRepository
import com.risaina.app.core.data.PairingState
import com.risaina.app.core.datastore.PendingJoinStore
import com.risaina.app.core.domain.RisainaWeb
import com.risaina.app.core.model.InvitationCreated
import com.risaina.app.feature.common.UiFlags
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

data class PairingUiState(
    val pairing: PairingState = PairingState.Loading,
    val myName: String = "",
    /** Shown once; kept in memory for this screen only. */
    val freshCode: InvitationCreated? = null,
    val creating: Boolean = false,
    val joining: Boolean = false,
    val revoking: Boolean = false,
    val error: String? = null,
    /** The code came from a partner's invite link, so the Join card says it's ready. */
    val codeFromLink: Boolean = false,
)

@HiltViewModel
class PairingViewModel @Inject constructor(
    private val coupleRepository: CoupleRepository,
    private val authRepository: AuthRepository,
    private val uiFlags: UiFlags,
    private val pendingJoin: PendingJoinStore,
) : ViewModel() {
    private val local = MutableStateFlow(PairingUiState())

    val state: StateFlow<PairingUiState> = combine(local, coupleRepository.pairingState, coupleRepository.profile) { l, p, me ->
        l.copy(pairing = p, myName = me?.displayName ?: "")
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), PairingUiState())

    /** The typed code, in snapshot state read directly by the field (see MessagesViewModel.composer for why). */
    var codeInput by androidx.compose.runtime.mutableStateOf("")
        private set

    // After codeInput: viewModelScope starts at once on the main thread, so this may set it right away.
    init {
        // A partner's invite link (https://risaina.app/join/…), opened now or kept through sign-in:
        // its code is filled in, ready to Join. Taken once, so it isn't filled in again later.
        viewModelScope.launch {
            pendingJoin.code.filterNotNull().collect {
                val code = pendingJoin.take() ?: return@collect
                codeInput = PairingCode.extract(code)
                local.update { it.copy(codeFromLink = true, error = null) }
            }
        }
    }

    fun refresh() { viewModelScope.launch { coupleRepository.refreshMe() } }

    fun createInvitation() {
        viewModelScope.launch {
            local.update { it.copy(creating = true, error = null) }
            when (val r = coupleRepository.createInvitation()) {
                is AppResult.Success -> local.update { it.copy(creating = false, freshCode = r.value) }
                is AppResult.Failure -> local.update { it.copy(creating = false, error = r.error.friendly()) }
            }
        }
    }

    fun revokeInvitation() {
        val id = state.value.freshCode?.id ?: (state.value.pairing as? PairingState.Waiting)?.invitation?.id ?: return
        viewModelScope.launch {
            local.update { it.copy(revoking = true, error = null) }
            when (val r = coupleRepository.revokeInvitation(id)) {
                is AppResult.Success -> local.update { it.copy(revoking = false, freshCode = null) }
                is AppResult.Failure -> local.update { it.copy(revoking = false, error = r.error.friendly()) }
            }
        }
    }

    fun onCode(v: String) {
        codeInput = PairingCode.extract(v)
        local.update { it.copy(error = null, codeFromLink = false) }
    }

    fun join() {
        val code = codeInput
        if (code.length < 10) { local.update { it.copy(error = "Codes are 10 characters") }; return }
        viewModelScope.launch {
            local.update { it.copy(joining = true, error = null) }
            when (val r = coupleRepository.acceptInvitation(code)) {
                is AppResult.Success -> { uiFlags.justPaired = true; local.update { it.copy(joining = false) } }
                is AppResult.Failure -> local.update { it.copy(joining = false, error = r.error.friendly()) }
            }
        }
    }

    fun signOut() { viewModelScope.launch { authRepository.logout() } }

    private fun AppError.friendly(): String = when (this) {
        is AppError.Conflict -> when (code) {
            "invitation_expired" -> "That code has expired. Ask for a new one."
            "invitation_used" -> "That code has already been used."
            "already_paired" -> "One of you is already paired."
            "not_paired" -> "You're not paired yet."
            // The server's plain 409 for accepting your own code (an invite link opened on your own phone).
            "conflict" -> if (message.orEmpty().contains("own", ignoreCase = true)) "That's your own code. Send it to your partner instead." else message ?: "That didn't work"
            else -> message ?: "That didn't work"
        }
        is AppError.NotFound -> "We couldn't find that code. Check it and try again."
        is AppError.RateLimited -> "Too many attempts. Wait a few minutes."
        is AppError.Offline -> "You're offline."
        is AppError.Validation -> message ?: "Check the code"
        else -> "Something went wrong. Try again."
    }
}


/**
 * Pulls the 10-character code out of whatever was typed or pasted. People often paste the whole
 * share message ("Join me on Risaina… use: ABCDE12345"); taking the first 10 letters of that gave
 * "JOINMEONRI" and a confusing "couldn't find that code". The share message and the website carry
 * the invite link too (https://risaina.app/join/ABCDE12345), so a link, or a message with one, gives
 * its code. A link anywhere else gives nothing: its letters are never read as a code.
 */
object PairingCode {
    private val token = Regex("(?<![0-9A-Z])[0-9A-HJKMNP-TV-Z]{10}(?![0-9A-Z])")
    private val linkLike = Regex("""\S*(?:://|/join/)\S*""", RegexOption.IGNORE_CASE)
    /** Around a link in a message: "(https://…)." or “https://…”. */
    private val LINK_PUNCTUATION = charArrayOf('.', ',', ';', ':', '!', '?', '(', ')', '<', '>', '[', ']', '"', '\'', '“', '”')

    fun extract(input: String): String {
        // An invite link (with or without https://) wins; any other link is left out of the search.
        val links = linkLike.findAll(input).map { it.value.trim(*LINK_PUNCTUATION) }.toList()
        links.firstNotNullOfOrNull { link ->
            RisainaWeb.joinCode(if (link.contains("://")) link else "https://$link")
        }?.let { return it }
        val up = linkLike.replace(input, " ").uppercase()
        // A pasted message: prefer the token after "USE:", else the last standalone 10-char code.
        if (up.length > 14 || links.isNotEmpty()) {
            val afterUse = up.substringAfterLast("USE:", "")
            token.find(afterUse)?.let { return it.value }
            token.findAll(up).lastOrNull()?.let { return it.value }
            // Only a link that isn't an invite: nothing here is a code.
            if (links.isNotEmpty()) return ""
        }
        // Typed by hand, possibly with spaces or dashes.
        return up.filter { it.isLetterOrDigit() }.take(10)
    }
}

/**
 * What "Share" sends: the invite link first (it opens Risaina on an Android phone that has it, or the
 * website, which can make an account), then the code for typing in by hand. Pasting the whole message
 * into "Enter their code" still finds the code ([PairingCode.extract]).
 */
fun shareInviteText(code: String): String =
    "Join me on Risaina: ${RisainaWeb.joinLink(code)}\nOr open the app, choose “Enter a code”, and use: $code"
