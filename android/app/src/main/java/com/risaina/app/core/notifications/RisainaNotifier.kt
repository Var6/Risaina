package com.risaina.app.core.notifications

import android.Manifest
import android.app.Notification
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.risaina.app.R
import com.risaina.app.core.common.TimeProvider
import com.risaina.app.core.database.CoupleDao
import com.risaina.app.core.datastore.PreferencesStore
import com.risaina.app.core.domain.QuietHoursPolicy
import com.risaina.app.core.sync.Incoming
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Builds notifications locally from synced data. Honours: notification permission, the user's
 * master toggle, preview privacy, and quiet hours (silent channel). Nothing intimate is logged.
 */
@Singleton
class RisainaNotifier @Inject constructor(
    @ApplicationContext private val context: Context,
    private val preferencesStore: PreferencesStore,
    private val coupleDao: CoupleDao,
    private val time: TimeProvider,
    private val gameRepository: com.risaina.app.core.data.GameRepository,
    private val diagnostics: DeliveryDiagnostics,
    private val pingDao: com.risaina.app.core.database.PingDao,
    private val messageDao: com.risaina.app.core.database.MessageDao,
    private val conversation: ConversationNotification,
) {
    private fun canPost(): Boolean =
        ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED &&
            NotificationManagerCompat.from(context).areNotificationsEnabled()

    /** Risaina's own screens are showing (not just the SOS alarm over the lock screen): AppVisibility. */
    private fun appInForeground(): Boolean = com.risaina.app.core.common.AppVisibility.isVisible

    /**
     * The quick alert ("is thinking of you") checks the database and then posts; the sync applies
     * the same item and posts the detailed one under the same id. The SyncWorker starts in this
     * process at once, so the two can interleave: without this lock the generic line could land
     * after the detailed one and replace it for good. Held across check and post on the quick path,
     * and across the post of every detailed notification.
     */
    private val postLock = Mutex()

    /**
     * Opening Risaina means the partner's ping or gift, the game nudge and "updated your widget" were
     * seen: remove those notifications so an old gift never lingers in the shade. The chat stays
     * until its messages are read or it is tapped (they are not "seen" just because the app opened on
     * Home; see [refreshConversation]), and SOS, the lock-screen card and service notifications are
     * left alone.
     */
    fun clearPartnerAlerts() {
        val nm = NotificationManagerCompat.from(context)
        nm.cancel(PING_NOTIFICATION_ID)
        nm.cancel(GAME_NOTIFICATION_ID)
        nm.cancel(WIDGET_NOTIFICATION_ID)
    }

    /**
     * Sign-out, session expiry, account deletion and unlink wipe the chat on this phone, so
     * everything the partner sent must leave the shade and the lock screen too, unread chat messages
     * included (their text would otherwise outlive the wipe). [clearPartnerAlerts] keeps chat on
     * purpose and is only for opening the app. A ringing SOS stays: it must reach the person.
     */
    fun clearAllPartnerNotifications() {
        clearPartnerAlerts()
        diagnostics.clearQuickAlerts()
        val nm = NotificationManagerCompat.from(context)
        // The known ids first, without relying on activeNotifications (which can fail or lag).
        PARTNER_IDS.forEach { nm.cancel(it) }
        runCatching {
            context.getSystemService(android.app.NotificationManager::class.java)?.activeNotifications
                ?.filter { clearedOnPurge(it.id, it.notification.channelId) }
                ?.forEach { nm.cancel(it.tag, it.id) }
        }
    }

    /**
     * A session starts with no quick alert remembered. One from before it names an item that never
     * syncs here (a push for the account signed in before, or a sign-out cut short before
     * [clearAllPartnerNotifications]), and a message's would show as "Sent you a message" in this
     * account's chat notification for a day, with no read to clear it.
     */
    fun forgetQuickAlerts() = diagnostics.clearQuickAlerts()

    /**
     * A generic alert for this very item ([ref]) was posted from its push, however long ago. The
     * detailed notification then updates it in place without alerting, or is left out when the person
     * already tapped or dismissed the generic one (FastAlerts.detailedAction). Matched per item, so
     * another ping or message that came in the same sync (and had no quick alert of its own) still
     * alerts, and in a burst each one alerts once. A quick alert from an older server carries no item
     * id and matches any item of its kind for 2 minutes. Called once per item: it forgets the item's
     * quick alert.
     */
    private fun followsQuickAlert(kind: String, ref: String): Boolean {
        val now = System.currentTimeMillis()
        val (at, fastRef) = diagnostics.lastFastAlert(kind)
        val follows = FastAlerts.followsQuick(diagnostics.quickAlerts(kind, now), at, fastRef, ref, now)
        diagnostics.forgetQuickAlert(kind, ref)
        return follows
    }

    /**
     * Whether notification [id] is in the shade now. True when Android will not say (activeNotifications
     * can fail or lag on some phone makers): an update in place is then the safe choice, never a skip.
     */
    private fun showing(id: Int): Boolean = runCatching {
        context.getSystemService(android.app.NotificationManager::class.java)!!.activeNotifications.any { it.id == id }
    }.getOrDefault(true)

    suspend fun notifyIncoming(item: Incoming) {
        if (!canPost()) return
        val prefs = preferencesStore.current()
        if (!prefs.notificationsEnabled) return
        if (appInForeground()) return // the UI reveals it in place
        val partner = coupleDao.partner()?.displayName ?: "Your partner"
        val quiet = !QuietHoursPolicy.shouldAlert(prefs.quietHours, prefs.allowPushInQuietHours, time.now())
        postLock.withLock { postDetailed(item, prefs, partner, quiet) }
    }

    /**
     * Messages were read (here, on the person's other phone, or from Home) or the partner deleted
     * one: the chat notification is rebuilt from what is still unread, silently, and removed when
     * nothing is. Called from MessageRepository.markRead, the chat screen and the reducer (inside an
     * event's apply), so it is local only and never throws: a notification must not fail a read.
     */
    suspend fun refreshConversation() {
        try {
            val prefs = preferencesStore.current()
            val partner = coupleDao.partner()?.displayName ?: "Your partner"
            val quiet = !QuietHoursPolicy.shouldAlert(prefs.quietHours, prefs.allowPushInQuietHours, time.now())
            postLock.withLock {
                conversation.refresh(conversation.build(prefs.previewInNotifications), partner, quiet, mayPost = canPost() && prefs.notificationsEnabled)
            }
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (_: Throwable) {
        }
    }

    private suspend fun postDetailed(item: Incoming, prefs: com.risaina.app.core.model.Preferences, partner: String, quiet: Boolean) {
        when (item) {
            is Incoming.NewPing -> {
                val p = item.ping
                if (p.seenAt != null) return // already opened (e.g. on the other screen); nothing to announce
                val gift = com.risaina.app.feature.ping.Expressions.isGift(p.message)
                val title = when {
                    !prefs.previewInNotifications -> "$partner sent you something"
                    gift -> "${p.emoji}  $partner sent you a gift"
                    else -> "${p.emoji}  ${p.type.label} from $partner"
                }
                val body = when {
                    !prefs.previewInNotifications -> "Tap to see"
                    gift -> com.risaina.app.feature.ping.Expressions.giftLine(p.message)!!
                    else -> p.message ?: p.type.defaultMessage.ifBlank { "Tap to see" }
                }
                val action = FastAlerts.detailedAction(followsQuickAlert(DeliveryDiagnostics.QUICK_PING, p.id), showing(PING_NOTIFICATION_ID))
                if (action == DetailedAction.SKIP) return
                post(
                    id = PING_NOTIFICATION_ID, group = NotificationGroups.PING,
                    onlyAlertOnce = action.onlyAlertOnce,
                    channel = if (quiet) NotificationChannels.PINGS_QUIET else NotificationChannels.PINGS,
                    title = title, body = body, deepLink = "risaina://app/ping/${p.id}",
                    category = NotificationCompat.CATEGORY_SOCIAL, priority = if (quiet) NotificationCompat.PRIORITY_LOW else NotificationCompat.PRIORITY_HIGH,
                )
            }
            is Incoming.NewMessage -> {
                // One conversation for the whole chat (ConversationNotification). This message's quick
                // alert left a placeholder line in it; the rebuild from Room puts the real text in its
                // place, in the same notification. A message with no quick alert of its own (more of a
                // burst than pushes so far, the hourly sync) alerts.
                val quick = followsQuickAlert(DeliveryDiagnostics.QUICK_MESSAGE, item.message.id)
                val action = FastAlerts.detailedAction(quick, conversation.showing())
                if (action == DetailedAction.SKIP) return
                conversation.show(conversation.build(prefs.previewInNotifications), partner, quiet, alert = action == DetailedAction.ALERT)
            }
            // The partner changed "Their widget" (mood, note, photo): a quiet line while the widget
            // redraws, so this high-priority push still ends in something visible.
            Incoming.WidgetChanged -> {
                ensureWidgetChannel()
                post(
                    id = WIDGET_NOTIFICATION_ID, group = NotificationGroups.WIDGET, onlyAlertOnce = true, channel = WIDGET_CHANNEL,
                    title = partner, body = "${partner.substringBefore(" ")} updated your widget", deepLink = "risaina://app/home",
                    category = NotificationCompat.CATEGORY_STATUS, priority = NotificationCompat.PRIORITY_LOW,
                )
            }
            is Incoming.Sos -> Unit // SosAlert already rang
            is Incoming.Game -> {
                // Games stream. The game copy may lag behind (it is refreshed separately); it is only
                // used to drop a "your turn" text for a game that has closed since.
                val current = gameRepository.games.value.firstOrNull { it.id == item.id }
                val body = GameNotificationText.body(item.kind, item.action, item.topic)
                if (body == null || GameNotificationText.isStale(item.action, current?.status)) {
                    // A cancelled or called-off game must not leave "Your turn" in the shade.
                    if (item.action in GameNotificationText.CLEARS || current?.status == "cancelled") {
                        NotificationManagerCompat.from(context).cancel(GAME_NOTIFICATION_ID)
                    }
                    return
                }
                val (lastGame, lastAt) = diagnostics.lastGameNotification()
                post(
                    id = GAME_NOTIFICATION_ID, group = NotificationGroups.GAME,
                    channel = if (quiet) NotificationChannels.MESSAGES_QUIET else NotificationChannels.MESSAGES,
                    title = partner, body = if (prefs.previewInNotifications) "${partner.substringBefore(" ")} $body" else "New activity",
                    deepLink = "risaina://app/messages", category = NotificationCompat.CATEGORY_MESSAGE, priority = NotificationCompat.PRIORITY_DEFAULT,
                    onlyAlertOnce = GameNotificationText.alertOnce(item.action, item.id, lastGame, lastAt, showing(GAME_NOTIFICATION_ID), System.currentTimeMillis()),
                )
                diagnostics.recordGameNotification(item.id)
            }
            // The partner ticked "Let me know" when they saved it. Not a reminder: one notice per entry.
            is Incoming.CalendarShared -> {
                val e = item.entry
                val title = CalendarNotice.title(partner, e.title, item.updated, prefs.previewInNotifications)
                val body = if (prefs.previewInNotifications) {
                    CalendarNotice.line(e, time.zone(), coupleDao.partner()?.timeZone?.let { runCatching { java.time.ZoneId.of(it) }.getOrNull() })
                } else "Tap to see"
                post(
                    id = e.id.hashCode(), tag = CALENDAR_TAG, group = NotificationGroups.CALENDAR,
                    channel = if (quiet) NotificationChannels.REMINDERS_QUIET else NotificationChannels.CALENDAR_UPDATES,
                    title = title, body = body, deepLink = "risaina://app/calendar/${e.id}",
                    category = NotificationCompat.CATEGORY_EVENT, priority = if (quiet) NotificationCompat.PRIORITY_LOW else NotificationCompat.PRIORITY_DEFAULT,
                )
            }
            Incoming.Unlinked -> post(
                id = 9001, group = NotificationGroups.SYSTEM, channel = NotificationChannels.SYSTEM, title = "Risaina",
                body = "Your pairing has ended.", deepLink = "risaina://app/home",
                category = NotificationCompat.CATEGORY_STATUS, priority = NotificationCompat.PRIORITY_LOW,
            )
        }
    }

    /**
     * Called straight from the FCM service, before any network sync, so the partner's phone buzzes
     * within a second. Content is generic (the push carries no content, only the ping's opaque id
     * [pingId], absent from older servers); the sync that follows updates the same notification
     * silently with the real ping. Nothing for a push of another couple ([coupleId]), or with no
     * couple here (signed out): FastAlerts.forThisCouple.
     */
    suspend fun notifyPingArrivedFast(pingId: String?, coupleId: String?) {
        if (!canPost()) return
        val prefs = preferencesStore.current()
        if (!prefs.notificationsEnabled || appInForeground()) return
        if (!FastAlerts.forThisCouple(coupleDao.couple()?.id, coupleId)) return
        val partner = coupleDao.partner()?.displayName ?: "Your partner"
        val quiet = !QuietHoursPolicy.shouldAlert(prefs.quietHours, prefs.allowPushInQuietHours, time.now())
        postLock.withLock {
            // An earlier push's sync, or the SyncWorker running right now, may already have brought
            // this ping and posted its real notification: a generic line would only overwrite it.
            // Checked under the lock, so the sync cannot post in between (see postLock).
            if (pingId != null && pingDao.byId(pingId) != null) return
            post(
                id = PING_NOTIFICATION_ID, group = NotificationGroups.PING,
                channel = if (quiet) NotificationChannels.PINGS_QUIET else NotificationChannels.PINGS,
                title = "$partner is thinking of you", body = "Tap to see", deepLink = "risaina://app/home",
                category = NotificationCompat.CATEGORY_SOCIAL, priority = if (quiet) NotificationCompat.PRIORITY_LOW else NotificationCompat.PRIORITY_HIGH,
            )
            diagnostics.recordFastAlert(DeliveryDiagnostics.QUICK_PING, pingId)
            pingId?.let { diagnostics.recordQuickAlert(DeliveryDiagnostics.QUICK_PING, it) }
        }
    }

    /**
     * Straight from a message push, before the network: the phone alerts within a second even when
     * the sync after a Doze wake is slow or fails. The push carries no content, only the message's
     * opaque id [messageId], so the chat notification gets a generic "Sent you a message" line for
     * it, which the sync replaces with the real text in the same notification. Only for this phone's
     * couple ([coupleId], see notifyPingArrivedFast): that line stays until its message syncs.
     */
    suspend fun notifyMessageArrivedFast(messageId: String, coupleId: String?) {
        if (!canPost()) return
        val prefs = preferencesStore.current()
        if (!prefs.notificationsEnabled || appInForeground()) return
        if (!FastAlerts.forThisCouple(coupleDao.couple()?.id, coupleId)) return
        val partner = coupleDao.partner()?.displayName ?: "Your partner"
        val quiet = !QuietHoursPolicy.shouldAlert(prefs.quietHours, prefs.allowPushInQuietHours, time.now())
        postLock.withLock {
            // Already synced (see notifyPingArrivedFast): its real line was posted, or was left out
            // on purpose; it must not alert again.
            if (messageDao.byId(messageId) != null) return
            diagnostics.recordQuickAlert(DeliveryDiagnostics.QUICK_MESSAGE, messageId)
            conversation.show(conversation.build(prefs.previewInNotifications), partner, quiet, alert = true)
        }
    }

    /**
     * Answer to "Send me a test push" (Delivery health). Shown whatever the in-app notification
     * switches say, because the person asked for it; it proves the whole path works with the app
     * closed: push delivery, waking the app, and posting on the Touch Pings channel.
     */
    fun notifyTestPush(latencyMillis: Long?) {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
        val took = latencyMillis?.let { " It took ${formatLatency(it)}." } ?: ""
        post(
            id = TEST_NOTIFICATION_ID, group = NotificationGroups.SYSTEM, channel = NotificationChannels.PINGS,
            title = "Test notification ✓", body = "Pushes reach this phone.$took", deepLink = "risaina://app/home",
            category = NotificationCompat.CATEGORY_STATUS, priority = NotificationCompat.PRIORITY_HIGH,
        )
    }

    /**
     * A guest recorded a money gift on one of this person's wedding websites (push `wedding.gift`).
     * The push carries no amount or name, and neither does this: the couple checks their UPI app,
     * then confirms the gift on the website. One notification, replaced by the next (the server
     * sends at most one per site per 10 minutes).
     */
    fun notifyWeddingGift() {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
        post(
            id = WEDDING_GIFT_ID, group = NotificationGroups.WEDDING, channel = NotificationChannels.WEDDING,
            title = "Wedding website", body = WEDDING_GIFT_TEXT, deepLink = "risaina://app/wedding",
            category = NotificationCompat.CATEGORY_STATUS, priority = NotificationCompat.PRIORITY_DEFAULT,
        )
    }

    companion object {
        /** The same words as the server's WEDDING_GIFT_PUSH_TEXT (never sent in the push itself). */
        const val WEDDING_GIFT_TEXT = "A money gift was recorded on your wedding website. Check your UPI app, then confirm it."
        const val WEDDING_GIFT_ID = 4346
        const val PING_NOTIFICATION_ID = 4242
        const val GAME_NOTIFICATION_ID = 5050
        const val TEST_NOTIFICATION_ID = 4344
        const val WIDGET_NOTIFICATION_ID = 4345
        /** The one chat notification (ConversationNotification); the quick and the detailed post share it. */
        const val MESSAGES_ID = 4343
        /** Low importance: no sound, no buzz, no heads-up. */
        const val WIDGET_CHANNEL = "widget_updates"
        /** "Bea added … to your calendar", one per entry (id = the entry id's hash). */
        const val CALENDAR_TAG = "calendar"

        /**
         * The safety stream's "is sharing their live location" has no timeout for an "until I turn it
         * off" share, and an unlink purges the session without a location.stopped event, so it must
         * go with the rest. The partner's missed / "safe now" / "tap to respond" SOS notices go too.
         * Not "Your SOS couldn't be sent" (SosAlert.NOT_SENT_ID): that one is this person's own
         * emergency advice, not something the partner sent.
         */
        private val PARTNER_CHANNELS = setOf(
            NotificationChannels.PINGS, NotificationChannels.PINGS_QUIET,
            NotificationChannels.MESSAGES, NotificationChannels.MESSAGES_QUIET, WIDGET_CHANNEL,
            NotificationChannels.PARTNER_LOCATION, NotificationChannels.PARTNER_LOCATION_QUIET,
            // The couple's calendar goes with the couple: its reminders and "added to your calendar".
            NotificationChannels.REMINDERS, NotificationChannels.REMINDERS_QUIET, NotificationChannels.CALENDAR_UPDATES,
        )
        private val PARTNER_IDS = setOf(
            PING_NOTIFICATION_ID, GAME_NOTIFICATION_ID, TEST_NOTIFICATION_ID, WIDGET_NOTIFICATION_ID, MESSAGES_ID,
            com.risaina.app.core.safety.SafetyNotifier.PARTNER_LOCATION_ID,
            SosAlert.MISSED_ID, SosAlert.SAFE_ID, SosAlert.RESPOND_ID,
        )

        /**
         * Whether [clearAllPartnerNotifications] removes a showing notification: anything on a
         * partner channel or with a partner id, never the SOS alarm. Pure (NotifierPurgeTest).
         */
        fun clearedOnPurge(id: Int, channelId: String?): Boolean =
            id != SosAlert.ID && (channelId in PARTNER_CHANNELS || id in PARTNER_IDS)

        /** "0.8 s", "12 s", "3 min". */
        fun formatLatency(ms: Long): String = when {
            ms < 10_000 -> "${"%.1f".format(java.util.Locale.ROOT, ms / 1000.0)} s"
            ms < 120_000 -> "${ms / 1000} s"
            else -> "${ms / 60_000} min"
        }
    }

    private fun ensureWidgetChannel() {
        val nm = context.getSystemService(android.app.NotificationManager::class.java) ?: return
        if (nm.getNotificationChannel(WIDGET_CHANNEL) != null) return
        nm.createNotificationChannel(
            android.app.NotificationChannel(WIDGET_CHANNEL, "Widget updates", android.app.NotificationManager.IMPORTANCE_LOW).apply {
                description = "A quiet note when your partner changes what your widgets show"
                enableVibration(false); setSound(null, null); setShowBadge(false)
            },
        )
    }

    /**
     * [group] is the kind's own group (NotificationGroups). No setSilent: it put the notification into
     * AndroidX's "silent" group; a quiet update uses [onlyAlertOnce] instead. [tag]: for kinds with one
     * notification per item (calendar notices), so their ids can never clash with the fixed ones above.
     */
    private fun post(id: Int, group: String, channel: String, title: String, body: String, deepLink: String, category: String, priority: Int, onlyAlertOnce: Boolean = false, tag: String? = null) {
        val intent = Intent(Intent.ACTION_VIEW, android.net.Uri.parse(deepLink)).apply {
            setPackage(context.packageName)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        }
        val pending = PendingIntent.getActivity(context, id, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val notification: Notification = NotificationCompat.Builder(context, channel)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setCategory(category)
            .setPriority(priority)
            .setAutoCancel(true)
            .setOnlyAlertOnce(onlyAlertOnce)
            .setVibrate(if (channel == NotificationChannels.PINGS) NotificationChannels.HEARTBEAT else null)
            .setGroup(group)
            .setContentIntent(pending)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(
                NotificationCompat.Builder(context, channel).setSmallIcon(R.drawable.ic_notification)
                    .setContentTitle("Risaina").setContentText("New activity").build(),
            )
            .setColor(ContextCompat.getColor(context, R.color.rosewood))
            .build()
        try {
            NotificationManagerCompat.from(context).notify(tag, id, notification)
        } catch (_: SecurityException) {
            // Permission revoked between check and post; nothing to do.
        }
    }
}
