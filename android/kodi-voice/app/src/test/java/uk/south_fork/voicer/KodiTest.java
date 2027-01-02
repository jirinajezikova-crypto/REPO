package uk.south_fork.voicer;

import static uk.south_fork.voicer.Json.arr;
import static uk.south_fork.voicer.Json.obj;
import static org.junit.Assert.*;

import java.util.concurrent.TimeUnit;
import okhttp3.mockwebserver.Dispatcher;
import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import okhttp3.mockwebserver.RecordedRequest;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.junit.Test;

public class KodiTest {
    @Test public void usesTraktInProgressInsteadOfUpcomingEpisodesAndRetainsMetadata() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.enqueue(rpc(obj("files", arr(obj("filetype", "directory", "title", "Mars",
                    "file", "plugin://plugin.video.play_er/?action=find_sources&tmdb_type=tv&tmdb_id=7&season=1&episode=2",
                    "resume", obj("position", 450, "total", 900), "season", 1, "episode", 2,
                    "plot", "Výprava na Mars", "cast", arr(obj("name", "Jana", "role", "pilotka")))))));
            Kodi kodi = new Kodi(loopback(server), "", "");
            JSONObject item = kodi.execute("zobrazit_trakt", obj("seznam", "rozkoukane", "typ", "serialy", "strana", 2))
                    .getJSONArray("vysledky").getJSONObject(0);
            assertTrue(take(server).getJSONObject("params").getString("directory")
                    .contains("action=trakt_in_progress&category=episodes&view=episodes&page=2"));
            assertEquals(50, item.getInt("prubeh_procent"));
            JSONObject details = kodi.execute("udaje_o_titulu", obj("vyber", item.getString("vyber")))
                    .getJSONObject("titul");
            assertEquals("Výprava na Mars", details.getString("popis"));
            assertEquals("pilotka", details.getJSONArray("obsazeni").getJSONObject(0).getString("role"));
            assertEquals(1, server.getRequestCount());
        }
    }

    @Test public void usesObservedPlayErContinueActionOnlyWhenUserSelectsIt() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.enqueue(rpc(obj("files", arr(
                    obj("filetype", "file", "label", "Neznámá akce", "file",
                            "plugin://plugin.video.play_er/?action=continue_quick_play_action&meta=abc&%61ction=reset_database"),
                    obj("filetype", "file", "label", "Mars S01E03", "file",
                            "plugin://plugin.video.play_er/?action=continue_quick_play_action&meta=abc")))));
            server.enqueue(rpc("OK"));
            Kodi kodi = new Kodi(loopback(server), "", "");
            var choices = kodi.execute("seznam_play_er", obj("seznam", "continue")).getJSONArray("vysledky");
            assertEquals(1, choices.length());
            assertTrue(take(server).getJSONObject("params").getString("directory").endsWith("action=continue_trigger_main&widget=1"));
            assertEquals(1, server.getRequestCount());
            assertTrue(kodi.execute("otevrit_vyber_addonu", obj("vyber", choices.getJSONObject(0).getString("vyber"))).getBoolean("ok"));
            JSONObject command = take(server);
            assertEquals("Addons.ExecuteAddon", command.getString("method"));
            assertEquals("?action=continue_quick_play_action&meta=abc", command.getJSONObject("params").getString("params"));
        }
    }

    @Test public void opensActorFilmographyFromObservedIdNotArbitraryInput() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.enqueue(rpc(obj("files", arr(obj("filetype", "directory", "title", "Jana",
                    "file", "plugin://plugin.video.play_er/?action=actor_detail&id=123")))));
            server.enqueue(rpc(obj("files", arr())));
            Kodi kodi = new Kodi(loopback(server), "", "");
            assertFalse(kodi.execute("otevrit_vyber_addonu", obj("vyber", "123")).getBoolean("ok"));
            var person = kodi.execute("najit_herce", obj("jmeno", "Jana"))
                    .getJSONArray("vysledky").getJSONObject(0);
            assertTrue(take(server).getJSONObject("params").getString("directory").endsWith("?action=search_actor&name=Jana"));
            assertTrue(kodi.execute("otevrit_vyber_addonu", obj("vyber", person.getString("vyber"))).getBoolean("ok"));
            assertTrue(take(server).getJSONObject("params").getString("directory").endsWith("?action=actor_detail&id=123"));
        }
    }

    @Test public void forwardsOneValidatedLinkToExistingAddon() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.enqueue(rpc("OK"));
            Kodi kodi = new Kodi(loopback(server), "viewer", "example-password");
            JSONObject result = kodi.execute("otevrit_odkaz",
                    obj("url", "https://youtu.be/dQw4w9WgXcQ?t=10"));
            assertTrue(result.getBoolean("ok"));
            assertTrue(result.getString("stav").contains("nepotvrzeno"));
            RecordedRequest request = server.takeRequest(1, TimeUnit.SECONDS);
            assertNotNull(request);
            assertEquals("/jsonrpc", request.getPath());
            assertTrue(request.getHeader("Authorization").startsWith("Basic "));
            JSONObject payload = new JSONObject(request.getBody().readUtf8());
            assertEquals("Addons.ExecuteAddon", payload.getString("method"));
            JSONObject params = payload.getJSONObject("params");
            assertEquals("script.yatse.kodi", params.getString("addonid"));
            assertEquals("action=share", params.getJSONArray("params").getString(0));
            assertEquals("type=unresolvedurl", params.getJSONArray("params").getString(1));
            assertEquals("data=https://www.youtube.com/watch?v=dQw4w9WgXcQ",
                    params.getJSONArray("params").getString(2));
        }
    }

    @Test public void playsOnlyAnItemFromTheReturnedLibraryResults() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.enqueue(rpc(obj("movies", arr(obj("movieid", 7, "title", "Ukázka",
                    "playcount", 0, "year", 2025)))));
            server.enqueue(rpc("OK"));
            Kodi kodi = new Kodi(loopback(server), "", "");
            assertFalse(kodi.execute("prehrat_z_knihovny", obj("vyber", "movie:7")).getBoolean("ok"));
            JSONObject search = kodi.execute("hledat_v_kodi",
                    obj("typ", "movie", "dotaz", "Ukázka", "jen_nezhlednute", true));
            assertTrue(search.getBoolean("ok"));
            assertEquals("movie:7", search.getJSONArray("vysledky").getJSONObject(0).getString("vyber"));
            assertFalse(kodi.execute("prehrat_z_knihovny", obj("vyber", "movie:8")).getBoolean("ok"));
            assertTrue(kodi.execute("prehrat_z_knihovny", obj("vyber", "movie:7")).getBoolean("ok"));
            assertEquals(2, server.getRequestCount());
            JSONObject library = take(server);
            assertEquals("VideoLibrary.GetMovies", library.getString("method"));
            assertEquals("playcount", library.getJSONObject("params").getJSONObject("filter")
                    .getJSONArray("and").getJSONObject(1).getString("field"));
            JSONObject playback = take(server);
            assertEquals("Player.Open", playback.getString("method"));
            assertEquals(7, playback.getJSONObject("params").getJSONObject("item").getInt("movieid"));
        }
    }

    @Test public void rejectsOtherUrlHostsAndDoesNotFollowRedirects() throws Exception {
        try (MockWebServer kodiServer = new MockWebServer(); MockWebServer redirect = new MockWebServer()) {
            kodiServer.enqueue(new MockResponse().setResponseCode(307)
                    .addHeader("Location", redirect.url("/jsonrpc")));
            Kodi kodi = new Kodi(loopback(kodiServer), "viewer", "example-password");
            assertFalse(kodi.execute("otevrit_odkaz",
                    obj("url", "https://www.youtube.com.evil.test/watch?v=dQw4w9WgXcQ")).getBoolean("ok"));
            assertFalse(kodi.execute("otevrit_odkaz",
                    obj("url", "https://www.youtube.com@evil.test/watch?v=dQw4w9WgXcQ")).getBoolean("ok"));
            assertEquals(0, kodiServer.getRequestCount());
            assertFalse(kodi.execute("ovladat_kodi", obj("akce", "pripojeni")).getBoolean("ok"));
            assertEquals(0, redirect.getRequestCount());
            assertThrows(IllegalArgumentException.class, () -> Kodi.endpoint("http://example.org"));
        }
    }

    @Test public void checksActualPlayerStateAfterOpening() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.enqueue(rpc(arr(obj("playerid", 3, "type", "video"))));
            server.enqueue(rpc(obj("item", obj("label", "Ukázka", "showtitle", "Seriál", "season", 2, "episode", 3))));
            server.enqueue(rpc(obj("speed", 1)));
            Kodi kodi = new Kodi(loopback(server), "", "");
            JSONObject result = kodi.execute("ovladat_kodi", obj("akce", "stav"));
            assertEquals("přehrává se", result.getString("stav"));
            assertEquals("Ukázka", result.getString("nazev"));
            assertEquals("Seriál", result.getString("serial"));
            assertEquals(3, result.getInt("episode"));
            assertEquals("Player.GetActivePlayers", take(server).getString("method"));
            assertEquals(3, take(server).getJSONObject("params").getInt("playerid"));
            assertEquals("speed", take(server).getJSONObject("params").getJSONArray("properties").getString(0));
        }
    }

    @Test public void searchesTubeAndPlaysOnlyTheOfferedItem() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            String path = "plugin://plugin.video.tube_er/?action=play&videoId=dQw4w9WgXcQ";
            server.enqueue(rpc(obj("files", arr(
                    obj("filetype", "file", "file", path, "label", "[B]Trailer[/B]"),
                    obj("filetype", "file", "file", "plugin://plugin.video.tube_er/?action=delete&id=1", "label", "bad"),
                    obj("filetype", "file", "file", "plugin://evil/?action=play", "label", "bad")))));
            server.enqueue(rpc("OK"));
            Kodi kodi = new Kodi(loopback(server), "", "");
            JSONObject results = kodi.execute("hledat_v_addonu", obj("addon", "TUBE_ER", "dotaz", "český trailer"));
            assertTrue(results.getBoolean("ok"));
            assertEquals(1, results.getJSONArray("vysledky").length());
            assertEquals("Trailer", results.getJSONArray("vysledky").getJSONObject(0).getString("nazev"));
            assertFalse(results.toString().contains("plugin://"));
            String id = results.getJSONArray("vysledky").getJSONObject(0).getString("vyber");
            JSONObject request = take(server);
            assertEquals("Files.GetDirectory", request.getString("method"));
            assertEquals("plugin://plugin.video.tube_er/?action=af3_search&q=%C4%8Desk%C3%BD+trailer",
                    request.getJSONObject("params").getString("directory"));
            assertFalse(kodi.execute("otevrit_vyber_addonu", obj("vyber", "addon:1:99")).getBoolean("ok"));
            assertTrue(kodi.execute("otevrit_vyber_addonu", obj("vyber", id)).getBoolean("ok"));
            assertEquals(path, take(server).getJSONObject("params").getJSONObject("item").getString("file"));
        }
    }

    @Test public void playErFoldersCanBeBrowsedBeforeChoosingSource() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            String folder = "plugin://plugin.video.play_er/?action=find_sources&meta=example";
            String file = "plugin://plugin.video.play_er/?action=play&link=private-data";
            server.enqueue(rpc(obj("files", arr(obj("filetype", "directory", "file", folder, "title", "Film")))));
            server.enqueue(rpc(obj("files", arr(obj("filetype", "file", "file", file, "title", "Zdroj")))));
            server.enqueue(rpc("OK"));
            Kodi kodi = new Kodi(loopback(server), "", "");
            JSONObject initial = kodi.execute("hledat_v_addonu", obj("addon", "PLAY_ER", "dotaz", "Film"));
            String firstId = initial.getJSONArray("vysledky").getJSONObject(0).getString("vyber");
            assertTrue(take(server).getJSONObject("params").getString("directory").contains("action=search_tmdb"));
            JSONObject next = kodi.execute("otevrit_vyber_addonu", obj("vyber", firstId));
            assertEquals(folder, take(server).getJSONObject("params").getString("directory"));
            assertFalse(next.toString().contains("private-data"));
            assertFalse(kodi.execute("otevrit_vyber_addonu", obj("vyber", firstId)).getBoolean("ok"));
            String secondId = next.getJSONArray("vysledky").getJSONObject(0).getString("vyber");
            assertTrue(kodi.execute("otevrit_vyber_addonu", obj("vyber", secondId)).getBoolean("ok"));
            assertEquals(file, take(server).getJSONObject("params").getJSONObject("item").getString("file"));
        }
    }

    @Test public void iptvSearchAndTraktFeedUseTheirDocumentedRoutes() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.enqueue(rpc(obj("files", arr(obj("filetype", "file",
                    "file", "plugin://plugin.video.iptv_er/?action=play&id=CT1.cz", "label", "ČT1")))));
            server.enqueue(rpc(obj("files", arr())));
            Kodi kodi = new Kodi(loopback(server), "", "");
            assertTrue(kodi.execute("hledat_v_addonu", obj("addon", "IPTV_ER", "dotaz", "ČT1")).getBoolean("ok"));
            assertTrue(take(server).getJSONObject("params").getString("directory").contains("action=search&q=%C4%8CT1"));
            JSONObject trakt = kodi.execute("zobrazit_trakt", obj("seznam", "historie", "typ", "serialy"));
            assertTrue(trakt.getString("zdroj").contains("Historie nemusí být úplná"));
            assertEquals("plugin://plugin.video.play_er/?action=trakt_history&category=episodes&widget=1",
                    take(server).getJSONObject("params").getString("directory"));
        }
    }

    @Test public void rejectsMalformedOrUnexpectedAddonPaths() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.enqueue(rpc(obj("files", arr(
                    obj("filetype", "file", "file", "plugin://plugin.video.play_er/?action=play&action=delete", "label", "bad"),
                    obj("filetype", "directory", "file", "plugin://plugin.video.play_er/?action=clear_history", "label", "bad"),
                    obj("filetype", "file", "file", "https://attacker.invalid/video", "label", "bad")))));
            Kodi kodi = new Kodi(loopback(server), "", "");
            assertFalse(kodi.execute("hledat_v_addonu", obj("addon", "MISSING", "dotaz", "abc")).getBoolean("ok"));
            JSONObject results = kodi.execute("hledat_v_addonu", obj("addon", "PLAY_ER", "dotaz", "abc", "typ", "zdroje"));
            assertEquals(0, results.getJSONArray("vysledky").length());
            assertEquals(1, server.getRequestCount());
        }
    }

    @Test public void seeksTenMinutesForwardOnTheActiveVideo() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.enqueue(rpc(arr(obj("playerid", 0, "type", "audio"), obj("playerid", 3, "type", "video"))));
            server.enqueue(rpc(obj("canseek", true)));
            server.enqueue(rpc(obj("time", obj("hours", 0, "minutes", 20, "seconds", 0, "milliseconds", 0))));
            Kodi kodi = new Kodi(loopback(server), "", "");
            JSONObject result = kodi.execute("posunout_prehravani", obj("smer", "dopredu", "sekundy", 600));
            assertTrue(result.getBoolean("ok"));
            assertTrue(result.getString("stav").contains("ještě nemusí být potvrzena"));
            assertEquals("Player.GetActivePlayers", take(server).getString("method"));
            JSONObject properties = take(server);
            assertEquals("Player.GetProperties", properties.getString("method"));
            assertEquals(3, properties.getJSONObject("params").getInt("playerid"));
            assertEquals("canseek", properties.getJSONObject("params").getJSONArray("properties").getString(0));
            JSONObject request = take(server);
            assertEquals("Player.Seek", request.getString("method"));
            assertEquals(3, request.getJSONObject("params").getInt("playerid"));
            assertEquals(600, request.getJSONObject("params").getJSONObject("value").getInt("seconds"));
        }
    }

    @Test public void seeksBackwardsOnAudioWhenNoVideoIsActive() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.enqueue(rpc(arr(obj("playerid", 1, "type", "audio"))));
            server.enqueue(rpc(obj("canseek", true)));
            server.enqueue(rpc(obj()));
            Kodi kodi = new Kodi(loopback(server), "", "");
            assertTrue(kodi.execute("posunout_prehravani", obj("smer", "zpet", "sekundy", 150)).getBoolean("ok"));
            take(server);
            take(server);
            JSONObject seek = take(server).getJSONObject("params");
            assertEquals(1, seek.getInt("playerid"));
            assertEquals(-150, seek.getJSONObject("value").getInt("seconds"));
        }
    }

    @Test public void seekRejectsInvalidArgumentsBeforeContactingKodi() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            Kodi kodi = new Kodi(loopback(server), "", "");
            for (JSONObject args : new JSONObject[]{
                    obj("smer", "dopredu", "sekundy", 0),
                    obj("smer", "zpet", "sekundy", -1),
                    obj("smer", "dopredu", "sekundy", 86401),
                    obj("smer", "dopredu", "sekundy", 0.5),
                    obj("smer", "jinam", "sekundy", 600),
                    obj("smer", "dopredu"),
                    obj("smer", "dopredu", "sekundy", "600")}) {
                assertFalse(kodi.execute("posunout_prehravani", args).getBoolean("ok"));
            }
            assertEquals(0, server.getRequestCount());
        }
    }

    @Test public void seekReportsUnseekableAndUnavailablePlayersWithoutSeeking() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.enqueue(rpc(arr()));
            server.enqueue(rpc(arr(obj("playerid", 1, "type", "video"))));
            server.enqueue(rpc(obj("canseek", false)));
            server.enqueue(rpc(arr(obj("playerid", 1, "type", "video"))));
            server.enqueue(rpc(obj()));
            Kodi kodi = new Kodi(loopback(server), "", "");
            JSONObject args = obj("smer", "dopredu", "sekundy", 600);
            assertFalse(kodi.execute("posunout_prehravani", args).getBoolean("ok"));
            assertFalse(kodi.execute("posunout_prehravani", args).getBoolean("ok"));
            assertFalse(kodi.execute("posunout_prehravani", args).getBoolean("ok"));
            assertEquals(5, server.getRequestCount());
            for (int i = 0; i < 5; i++) assertNotEquals("Player.Seek", take(server).getString("method"));
        }
    }

    @Test public void adjustsVolumeWithinKodiRangeAndSetsExplicitMute() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.enqueue(rpc(obj("volume", 85)));
            server.enqueue(rpc(100));
            server.enqueue(rpc(true));
            Kodi kodi = new Kodi(loopback(server), "", "");
            assertFalse(kodi.execute("hlasitost_kodi", obj("akce", "nastavit", "procent", 30.5)).getBoolean("ok"));
            assertEquals(100, kodi.execute("hlasitost_kodi", obj("akce", "zvysit", "procent", 30)).getInt("hlasitost"));
            assertEquals("Application.GetProperties", take(server).getString("method"));
            JSONObject set = take(server);
            assertEquals("Application.SetVolume", set.getString("method"));
            assertEquals(100, set.getJSONObject("params").getInt("volume"));
            assertTrue(kodi.execute("hlasitost_kodi", obj("akce", "ztlumit")).getBoolean("ztlumeno"));
            assertTrue(take(server).getJSONObject("params").getBoolean("mute"));
        }
    }

    @Test public void exposesOnlyExplicitNavigationAndClipEditorRoutes() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.enqueue(rpc("OK"));
            server.enqueue(rpc("OK"));
            server.enqueue(rpc("OK"));
            server.enqueue(rpc("OK"));
            Kodi kodi = new Kodi(loopback(server), "", "");
            assertFalse(kodi.execute("navigace_kodi", obj("cil", "shell_launcher_menu")).getBoolean("ok"));
            assertFalse(kodi.execute("navigace_kodi", obj("cil", "share_menu")).getBoolean("ok"));
            assertTrue(kodi.execute("navigace_kodi", obj("cil", "zpet")).getBoolean("ok"));
            assertEquals("Input.Back", take(server).getString("method"));
            assertTrue(kodi.execute("navigace_kodi", obj("cil", "editor_klipu")).getBoolean("ok"));
            JSONObject request = take(server);
            assertEquals("Addons.ExecuteAddon", request.getString("method"));
            assertEquals("?action=show_clip_editor", request.getJSONObject("params").getString("params"));
            assertTrue(kodi.execute("navigace_kodi", obj("cil", "broadcast")).getBoolean("ok"));
            JSONObject broadcast = take(server);
            assertEquals("GUI.ActivateWindow", broadcast.getString("method"));
            assertTrue(broadcast.getJSONObject("params").getJSONArray("parameters").getString(0)
                    .endsWith("?action=sharing_history"));
            assertTrue(kodi.execute("navigace_kodi", obj("cil", "telegram_klip", "soubor", "/tmp/example.mp4"))
                    .getBoolean("ok"));
            JSONObject telegram = take(server);
            assertEquals("Addons.ExecuteAddon", telegram.getString("method"));
            assertEquals("?action=telegram_clip_picker", telegram.getJSONObject("params").getString("params"));
            assertEquals(4, server.getRequestCount());
        }
    }

    @Test public void browsesTubeErLocalPlaylistWithoutExposingManagementOrOtherAddons() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            String folder = "plugin://plugin.video.tube_er/?action=local_playlist&playlistId=PL0123456789&widgets=true";
            String video = "plugin://plugin.video.tube_er/?action=play&videoId=abcdefghijk";
            server.enqueue(rpc(obj("files", arr(
                    obj("filetype", "directory", "label", "Mix", "file", folder),
                    obj("filetype", "directory", "label", "Správa", "file",
                            "plugin://plugin.video.tube_er/?action=library_manage&op=remove"),
                    obj("filetype", "directory", "label", "Jiný doplněk", "file",
                            "plugin://plugin.video.play_er/?action=local_playlist&playlistId=PL0123456789")))));
            server.enqueue(rpc(obj("files", arr(obj("filetype", "file", "label", "Skladba", "file", video)))));
            server.enqueue(rpc("OK"));
            Kodi kodi = new Kodi(loopback(server), "", "");
            var rows = kodi.execute("seznam_tube_er", obj("seznam", "mistni_playlisty"))
                    .getJSONArray("vysledky");
            assertTrue(take(server).getJSONObject("params").getString("directory").endsWith("action=local_playlists&widgets=true"));
            assertEquals(1, rows.length());
            var tracks = kodi.execute("otevrit_vyber_addonu", obj("vyber", rows.getJSONObject(0).getString("vyber")))
                    .getJSONArray("vysledky");
            assertEquals(folder, take(server).getJSONObject("params").getString("directory"));
            assertTrue(kodi.execute("otevrit_vyber_addonu", obj("vyber", tracks.getJSONObject(0).getString("vyber"))).getBoolean("ok"));
            var play = take(server);
            assertEquals("Player.Open", play.getString("method"));
            assertEquals(video, play.getJSONObject("params").getJSONObject("item").getString("file"));
        }
    }

    @Test public void readsTmdbAccountListsWithoutAcceptingAnArbitraryRouteOrPage() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            String folder = "plugin://plugin.video.play_er/?action=tmdb_user_list_items&list_id=123&page=1";
            server.enqueue(rpc(obj("files", arr(obj("filetype", "directory", "label", "Moje filmy", "file", folder)))));
            server.enqueue(rpc(obj("files", arr())));
            Kodi kodi = new Kodi(loopback(server), "", "");
            assertFalse(kodi.execute("seznam_tmdb_play_er", obj("seznam", "tmdb_login")).getBoolean("ok"));
            assertFalse(kodi.execute("seznam_tmdb_play_er", obj("seznam", "moje_seznamy", "strana", 21)).getBoolean("ok"));
            var rows = kodi.execute("seznam_tmdb_play_er", obj("seznam", "moje_seznamy", "strana", 2))
                    .getJSONArray("vysledky");
            assertEquals("plugin://plugin.video.play_er/?action=tmdb_user_lists&page=2",
                    take(server).getJSONObject("params").getString("directory"));
            assertTrue(kodi.execute("otevrit_vyber_addonu", obj("vyber", rows.getJSONObject(0).getString("vyber"))).getBoolean("ok"));
            assertEquals(folder, take(server).getJSONObject("params").getString("directory"));
            assertEquals(2, server.getRequestCount());
        }
    }

    @Test public void followsPlayErFilmUsingItsReturnedIdentity() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            String film = "plugin://plugin.video.play_er/?action=find_sources&tmdb_type=movie&tmdb_id=603";
            server.enqueue(rpc(obj("files", arr(obj("filetype", "directory", "label", "Matrix", "file", film)))));
            server.enqueue(rpc("OK"));
            server.enqueue(rpc("OK"));
            server.enqueue(rpc(obj("files", arr())));
            Kodi kodi = new Kodi(loopback(server), "", "");
            assertFalse(kodi.execute("pridat_do_tmdb", obj("seznam", "oblibene", "tmdb_id", 7)).getBoolean("ok"));

            String id = kodi.execute("hledat_v_addonu", obj("addon", "PLAY_ER", "typ", "filmy", "dotaz", "Matrix"))
                    .getJSONArray("vysledky").getJSONObject(0).getString("vyber");
            assertEquals("Files.GetDirectory", take(server).getString("method"));
            assertFalse(kodi.execute("pridat_do_tmdb", obj("seznam", "tmdb_remove_favorite", "vyber", id)).getBoolean("ok"));
            assertTrue(kodi.execute("pridat_do_tmdb", obj("seznam", "oblibene", "vyber", id, "tmdb_id", 7)).getBoolean("ok"));
            var add = take(server);
            assertEquals("Addons.ExecuteAddon", add.getString("method"));
            assertEquals("?action=tmdb_add_favorite&tmdb_id=603&media_type=movie", add.getJSONObject("params").getString("params"));

            assertTrue(kodi.execute("navazat_na_titul_play_er", obj("akce", "trailer", "vyber", id)).getBoolean("ok"));
            var trailer = take(server);
            assertEquals("Addons.ExecuteAddon", trailer.getString("method"));
            assertEquals("?action=play_trailer&tmdb_id=603&media_type=movie", trailer.getJSONObject("params").getString("params"));

            assertTrue(kodi.execute("navazat_na_titul_play_er", obj("akce", "kolekce", "vyber", id)).getBoolean("ok"));
            var collection = take(server);
            assertEquals("Files.GetDirectory", collection.getString("method"));
            assertEquals("plugin://plugin.video.play_er/?action=tmdb_movie_collection&tmdb_id=603",
                    collection.getJSONObject("params").getString("directory"));
            assertEquals(4, server.getRequestCount());
        }
    }

    @Test public void separatesTubeErVideoSavesFromPlaylistPlayback() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            String video = "plugin://plugin.video.tube_er/?action=play&videoId=abcdefghijk";
            String remote = "plugin://plugin.video.tube_er/?action=playlist&playlistId=PLabcdefghijk";
            String local = "plugin://plugin.video.tube_er/?action=local_playlist&playlistId=PL9876543210&widgets=true";
            server.enqueue(rpc(obj("files", arr(
                    obj("filetype", "file", "label", "Video", "file", video),
                    obj("filetype", "directory", "label", "Seznam", "file", remote),
                    obj("filetype", "directory", "label", "Místní seznam", "file", local)))));
            server.enqueue(rpc("OK"));
            server.enqueue(rpc("OK"));
            server.enqueue(rpc("OK"));
            Kodi kodi = new Kodi(loopback(server), "", "");
            var rows = kodi.execute("seznam_tube_er", obj("seznam", "playlisty")).getJSONArray("vysledky");
            assertEquals("Files.GetDirectory", take(server).getString("method"));
            String videoId = rows.getJSONObject(0).getString("vyber");
            String remoteId = rows.getJSONObject(1).getString("vyber");
            String localId = rows.getJSONObject(2).getString("vyber");
            assertFalse(kodi.execute("prehrat_playlist_tube_er", obj("vyber", videoId)).getBoolean("ok"));
            assertFalse(kodi.execute("pridat_na_pozdeji_tube_er", obj("vyber", remoteId)).getBoolean("ok"));
            assertTrue(kodi.execute("pridat_na_pozdeji_tube_er", obj("vyber", videoId, "videoId", "WRONG000000")).getBoolean("ok"));
            var save = take(server);
            assertEquals("Addons.ExecuteAddon", save.getString("method"));
            assertEquals("?action=server_manage&op=watch_later&videoId=abcdefghijk", save.getJSONObject("params").getString("params"));

            assertTrue(kodi.execute("prehrat_playlist_tube_er", obj("vyber", remoteId, "poradi", "nahodne")).getBoolean("ok"));
            var playRemote = take(server);
            assertEquals("Player.Open", playRemote.getString("method"));
            assertEquals("plugin://plugin.video.tube_er/?action=play_playlist&playlistId=PLabcdefghijk&shuffle=true",
                    playRemote.getJSONObject("params").getJSONObject("item").getString("file"));
            assertTrue(kodi.execute("prehrat_playlist_tube_er", obj("vyber", localId)).getBoolean("ok"));
            var playLocal = take(server);
            assertEquals("Addons.ExecuteAddon", playLocal.getString("method"));
            assertEquals("?action=library_manage&op=play_all&playlistId=PL9876543210",
                    playLocal.getJSONObject("params").getString("params"));
            assertEquals(4, server.getRequestCount());
        }
    }

    @Test public void readsLastFilmAndWritesWatchLaterOnlyByReturnedTmdbIdentity() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.enqueue(rpc(obj("files", arr(
                    obj("filetype", "directory", "label", "Seriál", "file",
                            "plugin://plugin.video.play_er/?action=playback_show_history&tmdb_type=tv&tmdb_id=5"),
                    obj("filetype", "directory", "label", "Matrix", "file",
                            "plugin://plugin.video.play_er/?action=find_sources&tmdb_type=movie&tmdb_id=603")))));
            server.enqueue(rpc("OK"));
            Kodi kodi = new Kodi(loopback(server), "", "");
            assertFalse(kodi.execute("pridat_watch_later", obj("vyber", "addon:1:8", "tmdb_id", 7)).getBoolean("ok"));
            JSONObject result = kodi.execute("seznam_play_er", obj("seznam", "posledni_film"));
            assertTrue(take(server).getJSONObject("params").getString("directory").endsWith("action=playback_history"));
            JSONObject film = result.getJSONArray("vysledky").getJSONObject(0);
            assertEquals("Matrix", film.getString("nazev"));
            assertTrue(kodi.execute("pridat_watch_later", obj("vyber", film.getString("vyber"), "tmdb_id", 7)).getBoolean("ok"));
            String params = take(server).getJSONObject("params").getString("params");
            assertTrue(params.startsWith("?action=add_to_watch_later&meta="));
            JSONObject meta = new JSONObject(java.net.URLDecoder.decode(params.split("&meta=", 2)[1], java.nio.charset.StandardCharsets.UTF_8));
            assertEquals(603, meta.getInt("tmdb_id"));
            assertEquals("movie", meta.getString("media_type"));
        }
    }

    @Test public void opensOnlyListedVideoAddons() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.enqueue(rpc(obj("addons", arr(obj("addonid", "plugin.video.demo", "name", "Demo"),
                    obj("addonid", "script.other", "name", "Other")))));
            server.enqueue(rpc("OK"));
            Kodi kodi = new Kodi(loopback(server), "", "");
            assertFalse(kodi.execute("otevrit_video_addon", obj("id", "plugin.video.demo")).getBoolean("ok"));
            assertEquals(1, kodi.execute("video_addony", obj()).getJSONArray("doplnky").length());
            assertEquals("Addons.GetAddons", take(server).getString("method"));
            assertFalse(kodi.execute("otevrit_video_addon", obj("id", "script.other")).getBoolean("ok"));
            assertTrue(kodi.execute("otevrit_video_addon", obj("id", "plugin.video.demo")).getBoolean("ok"));
            JSONObject request = take(server);
            assertEquals("GUI.ActivateWindow", request.getString("method"));
            assertEquals("plugin://plugin.video.demo/", request.getJSONObject("params").getJSONArray("parameters").getString(0));
        }
    }

    @Test public void searchesBothSourcesAndKeepsOldChoicesAfterAnotherQuery() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.setDispatcher(new Dispatcher() {
                @Override public MockResponse dispatch(RecordedRequest request) {
                    JSONObject rpc = requestJson(request);
                    JSONObject args = rpc.optJSONObject("params");
                    if (args == null) return new MockResponse().setResponseCode(400);
                    return switch (rpc.optString("method")) {
                        case "VideoLibrary.GetMovies" -> rpc(obj("movies", arr(
                                obj("movieid", 7, "title", "Matrix", "year", 1999))));
                        case "Files.GetDirectory" -> {
                            String route = args.optString("directory");
                            if (route.contains("action=search_tmdb&name=Matrix&type=movie")) yield rpc(obj("files", arr(
                                    obj("filetype", "directory", "title", "Matrix Reloaded", "year", 2003,
                                            "plot", "Program a jeho tvůrce", "file",
                                            "plugin://plugin.video.play_er/?action=find_sources&tmdb_id=604&tmdb_type=movie"))));
                            if (route.contains("action=af3_search&q=Mars")
                                    || route.contains("action=find_sources&tmdb_id=604")) yield rpc(obj("files", arr()));
                            yield new MockResponse().setResponseCode(400);
                        }
                        case "Player.Open" -> args.optJSONObject("item") != null && args.optJSONObject("item").optInt("movieid") == 7
                                ? rpc("OK") : new MockResponse().setResponseCode(400);
                        default -> new MockResponse().setResponseCode(400);
                    };
                }
            });
            Kodi kodi = new Kodi(loopback(server), "", "");
            JSONArray hits = kodi.execute("najit_obsah", obj("typ", "film", "dotaz", "Matrix")).getJSONArray("vysledky");
            assertEquals(2, hits.length());
            JSONObject local = hits.getJSONObject(0);
            JSONObject catalog = hits.getJSONObject(1);
            assertEquals("Kodi", local.getString("zdroj"));
            assertEquals("PLAY_ER", catalog.getString("zdroj"));
            assertEquals("otevrit_nabidku", catalog.getString("akce"));
            assertEquals(1999, local.getInt("rok"));
            assertTrue(kodi.execute("najit_obsah", obj("typ", "video", "dotaz", "Mars")).getBoolean("ok"));
            JSONObject localChoice = obj("vyber", local.getString("vyber"));
            JSONObject catalogChoice = obj("vyber", catalog.getString("vyber"));
            assertFalse(kodi.execute("prehrat_z_knihovny", localChoice).getBoolean("ok"));
            assertFalse(kodi.execute("otevrit_vyber_addonu", catalogChoice).getBoolean("ok"));
            assertTrue(kodi.execute("otevrit_nalezeny_obsah", localChoice).getBoolean("ok"));
            assertEquals("Program a jeho tvůrce", kodi.execute("udaje_o_titulu", catalogChoice)
                    .getJSONObject("titul").getString("popis"));
            assertTrue(kodi.execute("otevrit_nalezeny_obsah", catalogChoice).getBoolean("ok"));
            assertFalse(kodi.execute("otevrit_nalezeny_obsah", obj("vyber", "obsah:1:99")).getBoolean("ok"));
            assertEquals(5, server.getRequestCount());
        }
    }

    @Test public void keepsLibraryResultsButReportsAnUnavailableCatalog() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.setDispatcher(new Dispatcher() {
                @Override public MockResponse dispatch(RecordedRequest request) {
                    String method = requestJson(request).optString("method");
                    return method.equals("VideoLibrary.GetTVShows")
                            ? rpc(obj("tvshows", arr(obj("tvshowid", 17, "title", "Mars"))))
                            : new MockResponse().setResponseCode(503);
                }
            });
            Kodi kodi = new Kodi(loopback(server), "", "");
            JSONObject found = kodi.execute("najit_obsah", obj("typ", "serial", "dotaz", "Mars"));
            assertTrue(found.getBoolean("ok"));
            assertEquals("PLAY_ER", found.getJSONArray("neoverene_zdroje").getString(0));
            JSONObject row = found.getJSONArray("vysledky").getJSONObject(0);
            assertEquals("jen_informace", row.getString("akce"));
            assertFalse(kodi.execute("otevrit_nalezeny_obsah", obj("vyber", row.getString("vyber"))).getBoolean("ok"));
            assertEquals(2, server.getRequestCount());
        }
    }

    @Test public void discoversScienceFictionSeriesByGenreWithoutATitleOrStremio() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.setDispatcher(new Dispatcher() {
                @Override public MockResponse dispatch(RecordedRequest request) {
                    return requestJson(request).optString("method").equals("VideoLibrary.GetTVShows")
                            ? rpc(obj("tvshows", arr())) : rpc(obj("files", arr()));
                }
            });
            Kodi kodi = new Kodi(loopback(server), "", "");
            assertFalse(kodi.execute("najit_obsah", obj("typ", "serial", "zanr", "invalid")).getBoolean("ok"));
            JSONObject found = kodi.execute("najit_obsah", obj("typ", "serial", "zanr", "scifi", "jen_nezhlednute", true));
            assertTrue(found.getBoolean("ok"));
            boolean sawLibrary = false, sawCatalog = false;
            for (int i = 0; i < 2; i++) {
                JSONObject request = take(server);
                JSONObject params = request.getJSONObject("params");
                if (request.getString("method").equals("VideoLibrary.GetTVShows")) {
                    JSONArray filters = params.getJSONObject("filter").getJSONArray("and");
                    assertEquals("genre", filters.getJSONObject(0).getString("field"));
                    assertEquals("playcount", filters.getJSONObject(1).getString("field"));
                    sawLibrary = true;
                } else {
                    assertEquals("Files.GetDirectory", request.getString("method"));
                    assertTrue(params.getString("directory").endsWith("action=listing_genre&type=tv&id=10765&page=1"));
                    sawCatalog = true;
                }
            }
            assertTrue(sawLibrary && sawCatalog);
        }
    }

    @Test public void searchesIndexedSongsAndAppendsOnlyAnOfferedItemWithoutExposingItsPath() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.enqueue(rpc(obj("songs", arr(obj("songid", 9, "title", "Around the World",
                    "artist", arr("Daft Punk"), "album", "Homework", "duration", 430,
                    "file", "smb://example.test/music/track.flac")))));
            server.enqueue(rpc("OK"));
            Kodi kodi = new Kodi(loopback(server), "", "");
            assertFalse(kodi.execute("prehrat_hudbu_v_kodi", obj("vyber", "smb://example.test/file")).getBoolean("ok"));
            JSONObject found = kodi.execute("najit_hudbu_v_kodi",
                    obj("typ", "skladby", "dotaz", "Around", "interpret", "Daft Punk"));
            assertFalse(found.toString().contains("smb://"));
            JSONObject track = found.getJSONArray("vysledky").getJSONObject(0);
            assertEquals("Daft Punk", track.getJSONArray("interpreti").getString(0));
            assertEquals("Homework", track.getString("album"));
            JSONObject request = take(server);
            assertEquals("AudioLibrary.GetSongs", request.getString("method"));
            JSONArray rules = request.getJSONObject("params").getJSONObject("filter").getJSONArray("and");
            assertEquals("title", rules.getJSONObject(0).getString("field"));
            assertEquals("artist", rules.getJSONObject(1).getString("field"));
            assertTrue(kodi.execute("prehrat_hudbu_v_kodi",
                    obj("vyber", track.getString("vyber"), "akce", "pridat_do_fronty")).getBoolean("ok"));
            JSONObject write = take(server);
            assertEquals("Playlist.Add", write.getString("method"));
            JSONObject params = write.getJSONObject("params");
            assertEquals(0, params.getInt("playlistid"));
            assertEquals(9, params.getJSONObject("item").getInt("songid"));
            assertEquals(2, server.getRequestCount());
        }
    }

    @Test public void usesKodiAlbumAndArtistIdentifiersInsteadOfReusingAnOldMusicChoice() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.enqueue(rpc(obj("albums", arr(obj("albumid", 3, "label", "Discovery")))));
            server.enqueue(rpc("OK"));
            server.enqueue(rpc(obj("artists", arr(obj("artistid", 7, "artist", "Daft Punk")))));
            server.enqueue(rpc("OK"));
            Kodi kodi = new Kodi(loopback(server), "", "");
            String album = kodi.execute("najit_hudbu_v_kodi", obj("typ", "alba", "dotaz", "Discovery"))
                    .getJSONArray("vysledky").getJSONObject(0).getString("vyber");
            assertEquals("album", take(server).getJSONObject("params").getJSONObject("filter").getString("field"));
            assertTrue(kodi.execute("prehrat_hudbu_v_kodi", obj("vyber", album)).getBoolean("ok"));
            assertEquals(3, take(server).getJSONObject("params").getJSONObject("item").getInt("albumid"));
            String artist = kodi.execute("najit_hudbu_v_kodi", obj("typ", "interpreti", "dotaz", "Daft"))
                    .getJSONArray("vysledky").getJSONObject(0).getString("vyber");
            JSONObject artistSearch = take(server);
            assertEquals("AudioLibrary.GetArtists", artistSearch.getString("method"));
            assertFalse(artistSearch.getJSONObject("params").getBoolean("albumartistsonly"));
            assertFalse(kodi.execute("prehrat_hudbu_v_kodi", obj("vyber", album)).getBoolean("ok"));
            assertTrue(kodi.execute("prehrat_hudbu_v_kodi", obj("vyber", artist)).getBoolean("ok"));
            JSONObject play = take(server);
            assertEquals("Player.Open", play.getString("method"));
            assertEquals(7, play.getJSONObject("params").getJSONObject("item").getInt("artistid"));
            assertEquals(4, server.getRequestCount());
        }
    }

    private static JSONObject requestJson(RecordedRequest request) {
        try {
            return new JSONObject(request.getBody().clone().readUtf8());
        } catch (JSONException e) {
            return obj();
        }
    }

    private static String loopback(MockWebServer server) {
        return server.url("/").newBuilder().host("127.0.0.1").build().toString();
    }

    private static MockResponse rpc(Object result) {
        return new MockResponse().setBody(obj("jsonrpc", "2.0", "id", 1, "result", result).toString());
    }

    private static JSONObject take(MockWebServer server) throws Exception {
        RecordedRequest request = server.takeRequest(1, TimeUnit.SECONDS);
        assertNotNull(request);
        return new JSONObject(request.getBody().readUtf8());
    }
}
