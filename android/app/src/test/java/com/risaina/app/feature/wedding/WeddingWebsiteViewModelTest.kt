package com.risaina.app.feature.wedding

import com.risaina.app.core.data.CoupleRepository
import com.risaina.app.core.data.WeddingRepository
import com.risaina.app.core.model.Partner
import com.risaina.app.core.model.Profile
import com.risaina.app.core.model.SiteStatus
import com.risaina.app.core.network.NetworkModule
import com.risaina.app.core.network.RisainaApi
import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.client.plugins.contentnegotiation.ContentNegotiation
import io.ktor.client.plugins.defaultRequest
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.content.OutgoingContent
import io.ktor.http.content.TextContent
import io.ktor.http.headersOf
import io.ktor.serialization.kotlinx.json.json
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** The Wedding website screen's states against a fake server: list, empty, old server, errors, create, handoff. */
@OptIn(ExperimentalCoroutinesApi::class)
class WeddingWebsiteViewModelTest {
    private val json = NetworkModule.json
    private val jsonHeaders = headersOf(HttpHeaders.ContentType, "application/json")
    private val requests = mutableListOf<String>()
    private val bodies = mutableListOf<String>()

    /** What the fake server answers, per "METHOD path". Unset routes are a 404, as on an older server. */
    private val answers = mutableMapOf<String, MutableList<Pair<HttpStatusCode, String>>>()
    private fun answer(route: String, status: HttpStatusCode, body: String) { answers.getOrPut(route) { mutableListOf() } += status to body }

    private val engine = MockEngine { req ->
        val route = "${req.method.value} ${req.url.encodedPath.removePrefix("/api/v1/")}"
        requests += route
        when (val b = req.body) { is TextContent -> bodies += b.text; is OutgoingContent.ByteArrayContent -> bodies += b.bytes().decodeToString(); else -> Unit }
        val queue = answers[route]
        val (status, body) = when {
            queue.isNullOrEmpty() -> HttpStatusCode.NotFound to """{"error":{"code":"not_found","message":"Not found"}}"""
            queue.size == 1 -> queue.first()
            else -> queue.removeAt(0)
        }
        respond(body, status, jsonHeaders)
    }
    private val client = HttpClient(engine) {
        expectSuccess = true
        install(ContentNegotiation) { json(json) }
        defaultRequest { url("https://api.test/api/v1/") }
    }
    private val couple = mockk<CoupleRepository> {
        every { profile } returns flowOf(Profile("me", "Aanya", null))
        every { partner } returns flowOf(Partner("bea", "Kabir", null))
    }

    /** The view model once its first load has answered (the fake server answers on another thread). */
    private suspend fun vm() = WeddingWebsiteViewModel(WeddingRepository(RisainaApi(client, client)), couple).also { loaded(it) }
    /** Also waits for the cards' summaries, so no request is still running when the test ends. */
    private suspend fun loaded(vm: WeddingWebsiteViewModel) = vm.state.first { it.load !is SitesLoad.Loading && !it.summariesLoading }
    private suspend fun created(vm: WeddingWebsiteViewModel) = vm.state.first { !it.creating }

    private fun site(id: String, title: String = "Aanya & Kabir", status: String = "draft", role: String = "owner", slug: String = "aanya-kabir") =
        """{"id":"$id","ownerUserId":"u1","role":"$role","slug":"$slug","title":"$title","partnerNames":{"a":"Aanya","b":"Kabir"},"story":null,"status":"$status","templateId":"classic","templateSettings":{},"personalLinks":false,"presence":{"enabled":false,"message":null},"gifts":{"money":false,"physical":false},"timeZone":"Asia/Kolkata","publishedAt":null,"version":1,"createdAt":"2026-12-05T10:00:00.000Z","updatedAt":"2026-12-05T10:00:00.000Z"}"""

    @Before fun setUp() { Dispatchers.setMain(UnconfinedTestDispatcher()) }
    @After fun tearDown() { Dispatchers.resetMain() }

    @Test fun `lists the sites, with the partner's marked as shared`() = runTest {
        answer("GET celebrations", HttpStatusCode.OK, """{"items":[${site("s1", status = "published")},${site("s2", title = "Kabir's", role = "partner", slug = "kabir")}]}""")
        val vm = vm()
        val load = vm.state.value.load as SitesLoad.Ready
        assertEquals(listOf("s1", "s2"), load.sites.map { it.id })
        assertEquals(SiteStatus.PUBLISHED, load.sites[0].status)
        assertFalse(load.sites[0].sharedByPartner)
        assertTrue(load.sites[1].sharedByPartner)
        assertEquals("Kabir", vm.state.value.partnerName)
    }

    @Test fun `unknown fields and values never break the list`() = runTest {
        answer(
            "GET celebrations", HttpStatusCode.OK,
            """{"items":[{"id":"s1","title":"Ours","slug":"ours","status":"paused","role":"planner","futureField":{"x":1}},{"title":"no id"}],"next":null}""",
        )
        val sites = (vm().state.value.load as SitesLoad.Ready).sites
        assertEquals(listOf("s1"), sites.map { it.id })
        assertEquals(SiteStatus.UNKNOWN, sites[0].status)
        assertFalse(sites[0].sharedByPartner)
    }

    @Test fun `no sites yet is an empty list, ready for the form`() = runTest {
        answer("GET celebrations", HttpStatusCode.OK, """{"items":[]}""")
        assertEquals(SitesLoad.Ready(emptyList()), vm().state.value.load)
    }

    @Test fun `an older server without the routes is not available yet`() = runTest {
        assertEquals(SitesLoad.NotAvailable, vm().state.value.load)
    }

    @Test fun `a server error can be retried`() = runTest {
        answer("GET celebrations", HttpStatusCode.InternalServerError, """{"error":{"code":"internal","message":"x"}}""")
        answer("GET celebrations", HttpStatusCode.OK, """{"items":[${site("s1")}]}""")
        val vm = vm()
        assertTrue(vm.state.value.load is SitesLoad.Failed)
        vm.refresh()
        loaded(vm)
        assertEquals(listOf("s1"), (vm.state.value.load as SitesLoad.Ready).sites.map { it.id })
    }

    @Test fun `before pairing it still lists and creates sites, with only your own name filled in`() = runTest {
        val unpaired = mockk<CoupleRepository> {
            every { profile } returns flowOf(Profile("me", "Aanya", null))
            every { partner } returns flowOf(null)
        }
        answer("GET celebrations", HttpStatusCode.OK, """{"items":[]}""")
        val vm = WeddingWebsiteViewModel(WeddingRepository(RisainaApi(client, client)), unpaired).also { loaded(it) }
        assertFalse(vm.state.value.paired)
        assertNull(vm.state.value.partnerName)
        assertTrue((vm.state.value.load as SitesLoad.Ready).sites.isEmpty())
        vm.openForm()
        assertEquals("Aanya", vm.nameA)
        assertEquals("", vm.nameB)
        vm.onNameB("Kabir")
        answer("POST celebrations", HttpStatusCode.Created, """{"celebration":${site("s1")}}""")
        vm.create()
        created(vm)
        assertTrue("POST celebrations" in requests)
    }

    @Test fun `paired shows as paired`() = runTest {
        answer("GET celebrations", HttpStatusCode.OK, """{"items":[]}""")
        assertTrue(vm().state.value.paired)
    }

    @Test fun `the form starts with both names and the title follows them`() = runTest {
        answer("GET celebrations", HttpStatusCode.OK, """{"items":[]}""")
        val vm = vm()
        vm.openForm()
        assertTrue(vm.state.value.formOpen)
        assertEquals("Aanya", vm.nameA)
        assertEquals("Kabir", vm.nameB)
        assertEquals("Aanya & Kabir", vm.title)
        vm.onNameB("Kabir Singh")
        assertEquals("Aanya & Kabir Singh", vm.title)
        vm.onTitle("Our wedding")
        vm.onNameA("Aanya R")
        assertEquals("Our wedding", vm.title)
    }

    @Test fun `creating sends the names and title but no slug, and adds the site on top`() = runTest {
        answer("GET celebrations", HttpStatusCode.OK, """{"items":[${site("old", slug = "old")}]}""")
        answer("POST celebrations", HttpStatusCode.Created, """{"celebration":${site("new")}}""")
        val vm = vm()
        vm.openForm()
        vm.create()
        created(vm)
        val sent = json.parseToJsonElement(bodies.last()).jsonObject
        assertEquals("Aanya & Kabir", sent["title"]?.jsonPrimitive?.content)
        assertEquals("Aanya", sent["partnerNames"]?.jsonObject?.get("a")?.jsonPrimitive?.content)
        assertEquals("Kabir", sent["partnerNames"]?.jsonObject?.get("b")?.jsonPrimitive?.content)
        assertFalse(sent.containsKey("slug"))
        val s = vm.state.value
        assertEquals(listOf("new", "old"), (s.load as SitesLoad.Ready).sites.map { it.id })
        assertFalse(s.formOpen)
        assertFalse(s.creating)
        assertTrue(vm.effects.first() is WeddingEffect.Message)
    }

    @Test fun `a slug taken at the same moment is asked again, still without a slug`() = runTest {
        answer("GET celebrations", HttpStatusCode.OK, """{"items":[]}""")
        answer("POST celebrations", HttpStatusCode.Conflict, """{"error":{"code":"slug_taken","message":"Taken","details":{"suggestion":"aanya-kabir-2"}}}""")
        answer("POST celebrations", HttpStatusCode.Created, """{"celebration":${site("new", slug = "aanya-kabir-2")}}""")
        val vm = vm()
        vm.openForm()
        vm.create()
        created(vm)
        assertEquals(2, requests.count { it == "POST celebrations" })
        assertTrue(bodies.none { it.contains("slug") })
        assertEquals("aanya-kabir-2", (vm.state.value.load as SitesLoad.Ready).sites.single().slug)
        assertNull(vm.state.value.formError)
    }

    @Test fun `missing names stop the form before the server`() = runTest {
        answer("GET celebrations", HttpStatusCode.OK, """{"items":[]}""")
        val vm = vm()
        vm.openForm()
        vm.onNameB("  ")
        vm.create()
        created(vm)
        assertEquals("Add both of your names.", vm.state.value.formError)
        assertTrue(requests.none { it == "POST celebrations" })
    }

    @Test fun `server errors on create read plainly`() = runTest {
        answer("GET celebrations", HttpStatusCode.OK, """{"items":[]}""")
        answer("POST celebrations", HttpStatusCode.Conflict, """{"error":{"code":"limit_reached","message":"At most 20"}}""")
        val vm = vm()
        vm.openForm()
        vm.create()
        created(vm)
        assertEquals("You've made as many wedding websites as one account can have.", vm.state.value.formError)
        assertTrue(vm.state.value.formOpen)
    }

    @Test fun `open dashboard asks for a handoff code and opens the signed-in dashboard`() = runTest {
        answer("GET celebrations", HttpStatusCode.OK, """{"items":[${site("65a1b2c3d4e5f60718293a4b")}]}""")
        answer("POST auth/web-handoff", HttpStatusCode.Created, """{"code":"Zm9v-YmFy_","expiresAt":"2026-12-05T10:01:00.000Z"}""")
        val vm = vm()
        val site = (vm.state.value.load as SitesLoad.Ready).sites.single()
        vm.openDashboard(site)
        assertEquals(
            WeddingEffect.OpenUrl("https://risaina.app/auth/handoff?code=Zm9v-YmFy_&next=%2Fdashboard%2F65a1b2c3d4e5f60718293a4b"),
            vm.effects.first(),
        )
        assertNull(vm.state.first { it.opening == null }.opening)
        assertEquals("{}", bodies.last())
    }

    @Test fun `open dashboard on an older server says it isn't available yet`() = runTest {
        answer("GET celebrations", HttpStatusCode.OK, """{"items":[${site("s1")}]}""")
        val vm = vm()
        vm.openDashboard((vm.state.value.load as SitesLoad.Ready).sites.single())
        val effect = vm.effects.first() as WeddingEffect.Message
        assertTrue(effect.text.contains("isn't available yet"))
    }

    @Test fun `each site card gets its one-line summary from the overview`() = runTest {
        answer("GET celebrations", HttpStatusCode.OK, """{"items":[${site("s1", status = "published")},${site("s2", slug = "two")},${site("s3", slug = "three")}]}""")
        answer("GET celebrations/s1/overview", HttpStatusCode.OK, """{"rsvp":{"attendingPeople":42,"declined":3},"money":{"enabled":true,"pendingCount":3},"recent":[]}""")
        answer("GET celebrations/s2/overview", HttpStatusCode.OK, """{"rsvp":{"attendingPeople":0},"money":null}""")
        // s3: no answer set, so the fake server says 404 like an older server.
        val vm = vm()
        val state = vm.state.value
        assertEquals("42 attending · 3 gifts to confirm", state.summaries["s1"])
        assertNull(state.summaries["s2"])
        assertNull(state.summaries["s3"])
    }

    @Test fun `summary line wording`() {
        assertEquals("42 attending · 3 gifts to confirm", com.risaina.app.core.data.weddingSummaryLine(42, 3))
        assertEquals("1 attending", com.risaina.app.core.data.weddingSummaryLine(1, 0))
        assertEquals("1 gift to confirm", com.risaina.app.core.data.weddingSummaryLine(0, 1))
        assertNull(com.risaina.app.core.data.weddingSummaryLine(0, 0))
    }

    @Test fun `default title`() {
        assertEquals("Aanya & Kabir", WeddingWebsiteViewModel.defaultTitle(" Aanya ", "Kabir"))
        assertEquals("Aanya", WeddingWebsiteViewModel.defaultTitle("Aanya", ""))
        assertEquals("", WeddingWebsiteViewModel.defaultTitle("", " "))
    }
}
