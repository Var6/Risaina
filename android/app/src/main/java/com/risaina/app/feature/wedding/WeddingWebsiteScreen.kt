package com.risaina.app.feature.wedding

import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.risaina.app.app.LocalSnackbar
import com.risaina.app.core.designsystem.components.EmptyState
import com.risaina.app.core.designsystem.components.ErrorState
import com.risaina.app.core.designsystem.components.GhostButton
import com.risaina.app.core.designsystem.components.HelpAction
import com.risaina.app.core.designsystem.components.HelpPoint
import com.risaina.app.core.designsystem.components.LoadingState
import com.risaina.app.core.designsystem.components.OutlineButton
import com.risaina.app.core.designsystem.components.PillTone
import com.risaina.app.core.designsystem.components.PrimaryButton
import com.risaina.app.core.designsystem.components.RisainaCard
import com.risaina.app.core.designsystem.components.RisainaTextField
import com.risaina.app.core.designsystem.components.SectionHeader
import com.risaina.app.core.designsystem.components.StatusPill
import com.risaina.app.core.designsystem.theme.Risaina
import com.risaina.app.core.domain.RisainaWeb
import com.risaina.app.core.model.SiteStatus
import com.risaina.app.core.model.WeddingSite
import com.risaina.app.feature.common.BackIcon
import com.risaina.app.feature.common.CopyIcon
import com.risaina.app.feature.common.ShareIcon
import kotlinx.coroutines.launch

/**
 * Settings → Wedding website: the couple's sites on risaina.app (the same ones the website's dashboard
 * manages), a form to make one, and "Open dashboard", which lands on the website already signed in.
 * Everything else about a site (events, guests, gifts, publishing) is done on the website.
 */
@Composable
fun WeddingWebsiteScreen(onBack: () -> Unit, vm: WeddingWebsiteViewModel = hiltViewModel()) {
    val s by vm.state.collectAsStateWithLifecycle()
    val snackbar = LocalSnackbar.current
    val context = LocalContext.current
    LaunchedEffect(Unit) {
        vm.effects.collect { effect ->
            when (effect) {
                is WeddingEffect.Message -> snackbar.showSnackbar(effect.text)
                is WeddingEffect.OpenUrl -> if (!openInBrowser(context, effect.url)) snackbar.showSnackbar("No browser found to open the dashboard.")
            }
        }
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("Wedding website", style = MaterialTheme.typography.headlineSmall) },
                navigationIcon = { IconButton(onClick = onBack) { Icon(BackIcon, contentDescription = "Back") } },
                actions = { WeddingHelp(s.partnerName, s.paired) },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = MaterialTheme.colorScheme.background),
            )
        },
        containerColor = MaterialTheme.colorScheme.background,
    ) { padding ->
        when (val load = s.load) {
            SitesLoad.Loading -> LoadingState(Modifier.padding(padding), label = "Loading your websites…")
            SitesLoad.NotAvailable -> Column(Modifier.fillMaxSize().padding(padding)) {
                EmptyState(
                    title = "Not available yet",
                    body = WeddingWebsiteViewModel.NOT_AVAILABLE,
                    action = { OutlineButton("Check again", onClick = vm::refresh) },
                )
            }
            is SitesLoad.Failed -> Column(Modifier.fillMaxSize().padding(padding)) {
                ErrorState(title = "Couldn't load your websites", body = load.message, onRetry = vm::refresh)
            }
            is SitesLoad.Ready -> Column(
                Modifier.fillMaxSize().padding(padding).imePadding().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp),
            ) {
                Spacer(Modifier.height(8.dp))
                if (load.sites.isEmpty()) {
                    Intro(s.partnerName, s.paired)
                    Spacer(Modifier.height(16.dp))
                } else {
                    load.sites.forEach { site ->
                        SiteCard(site, s.partnerName, s.summaries[site.id], opening = s.opening == site.id, busy = s.opening != null, onOpen = { vm.openDashboard(site) })
                        Spacer(Modifier.height(12.dp))
                    }
                    Spacer(Modifier.height(4.dp))
                }
                if (s.formOpen) {
                    CreateForm(vm, s, cancellable = load.sites.isNotEmpty())
                } else {
                    val label = if (load.sites.isEmpty()) "Create a wedding website" else "Create another wedding website"
                    if (load.sites.isEmpty()) PrimaryButton(label, onClick = vm::openForm, modifier = Modifier.fillMaxWidth())
                    else OutlineButton(label, onClick = vm::openForm, modifier = Modifier.fillMaxWidth())
                }
                Spacer(Modifier.height(40.dp))
            }
        }
    }
}

/** Before a site exists: what one is, in a few words. */
@Composable
private fun Intro(partnerName: String?, paired: Boolean) {
    RisainaCard(Modifier.fillMaxWidth()) {
        SectionHeader(overline = "risaina.app", title = "Invitations, RSVPs and gifts on the web")
        Spacer(Modifier.height(8.dp))
        Text(
            "Make a free website for your wedding: your events, invitations, RSVPs and a gift registry, on one link to share with guests. " +
                if (paired) "You and ${partnerName ?: "your partner"} manage it together, here and on the website."
                else "You can start on your own. Once you pair with your partner in the app, you manage it together.",
            style = MaterialTheme.typography.bodyMedium, color = Risaina.colors.textMuted,
        )
    }
}

@Composable
private fun SiteCard(site: WeddingSite, partnerName: String?, summary: String?, opening: Boolean, busy: Boolean, onOpen: () -> Unit) {
    val context = LocalContext.current
    val clipboard = LocalClipboard.current
    val snackbar = LocalSnackbar.current
    val scope = rememberCoroutineScope()
    val link = RisainaWeb.siteLink(site.slug)
    RisainaCard(Modifier.fillMaxWidth()) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(site.title, style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
            statusPill(site.status)?.let { (text, tone) -> Spacer(Modifier.width(8.dp)); StatusPill(text, tone) }
        }
        if (summary != null) {
            Text(summary, style = MaterialTheme.typography.bodyMedium)
        }
        if (site.sharedByPartner) {
            Text("Shared by ${partnerName ?: "your partner"}", style = MaterialTheme.typography.bodySmall, color = Risaina.colors.textMuted)
        }
        if (site.slug.isNotBlank()) {
            Spacer(Modifier.height(10.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(link.removePrefix("https://"), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.primary, modifier = Modifier.weight(1f))
                IconButton(onClick = {
                    scope.launch {
                        clipboard.setClipEntry(ClipEntry(ClipData.newPlainText("Wedding website", link)))
                        snackbar.showSnackbar("Link copied")
                    }
                }) { Icon(CopyIcon, contentDescription = "Copy link") }
                IconButton(onClick = { shareLink(context, site.title, link) }) { Icon(ShareIcon, contentDescription = "Share link") }
            }
            if (site.status != SiteStatus.PUBLISHED) {
                Text("Guests can open it once you publish it from the dashboard.", style = MaterialTheme.typography.bodySmall, color = Risaina.colors.textMuted)
            }
        }
        Spacer(Modifier.height(12.dp))
        PrimaryButton("Open dashboard", onClick = onOpen, loading = opening, enabled = !busy)
    }
}

/** The form: both names (filled in from the two accounts when known) and the title, "A & B" by default. */
@Composable
private fun CreateForm(vm: WeddingWebsiteViewModel, s: WeddingWebsiteUiState, cancellable: Boolean) {
    val words = KeyboardOptions(capitalization = KeyboardCapitalization.Words, imeAction = ImeAction.Next)
    RisainaCard(Modifier.fillMaxWidth()) {
        SectionHeader(overline = "New", title = "Create a wedding website")
        Spacer(Modifier.height(12.dp))
        RisainaTextField(vm.nameA, vm::onNameA, "Your name", keyboardOptions = words)
        Spacer(Modifier.height(8.dp))
        RisainaTextField(vm.nameB, vm::onNameB, "Your partner's name", keyboardOptions = words)
        Spacer(Modifier.height(8.dp))
        RisainaTextField(
            vm.title, vm::onTitle, "Title", supporting = "At the top of your website",
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words, imeAction = ImeAction.Done),
        )
        if (s.formError != null) {
            Spacer(Modifier.height(8.dp))
            Text(s.formError, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
        }
        Spacer(Modifier.height(8.dp))
        Text(
            "Free. Its web address is made from your names; you can change it in the dashboard before you publish.",
            style = MaterialTheme.typography.bodySmall, color = Risaina.colors.textMuted,
        )
        Spacer(Modifier.height(12.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
            PrimaryButton("Create", onClick = vm::create, loading = s.creating)
            if (cancellable) GhostButton("Cancel", onClick = vm::closeForm, enabled = !s.creating)
        }
    }
}

/** The "?": what the website is for and where things are done. */
@Composable
private fun WeddingHelp(partnerName: String?, paired: Boolean) {
    HelpAction("About wedding websites") {
        HelpPoint("A free page at risaina.app for your wedding: your events, invitations, RSVPs and a gift registry.", title = "What it is")
        HelpPoint(
            if (paired) "${partnerName ?: "Your partner"} sees and manages the same websites, in the app and on the web. Sites your partner made say “Shared by”."
            else "Once you pair with your partner, they see and manage the same websites, in the app and on the web. You can also invite them from the website's dashboard.",
            title = "Together",
        )
        HelpPoint(
            "“Open dashboard” opens the website in your browser, already signed in. Add your events and guests there, then publish to share the link.",
            title = "Editing",
        )
        HelpPoint("Money gifts go straight to your own UPI. Risaina never handles money.", title = "Gifts")
    }
}

private fun statusPill(status: SiteStatus): Pair<String, PillTone>? = when (status) {
    SiteStatus.DRAFT -> "Draft" to PillTone.Neutral
    SiteStatus.PUBLISHED -> "Published" to PillTone.Success
    SiteStatus.ARCHIVED -> "Archived" to PillTone.Warning
    SiteStatus.UNKNOWN -> null
}

private fun shareLink(context: Context, title: String, link: String) {
    val send = Intent(Intent.ACTION_SEND).apply {
        type = "text/plain"
        putExtra(Intent.EXTRA_TEXT, "$title: $link")
    }
    runCatching { context.startActivity(Intent.createChooser(send, "Share your wedding website")) }
}

/** The browser (no Custom Tabs dependency in this app). Only /join/ links open the app, so this never loops back. */
private fun openInBrowser(context: Context, url: String): Boolean = runCatching {
    context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE))
}.isSuccess
