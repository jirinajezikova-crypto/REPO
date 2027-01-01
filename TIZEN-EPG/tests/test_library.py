import json
import tempfile
import threading
import unittest
import urllib.request
from concurrent.futures import Future, ThreadPoolExecutor
from unittest.mock import patch

import epg_server as bridge


class LibraryTest(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        pilot = {"number": 1, "title": "Pilot"}
        self.show = {
            "traktType": "show", "u": "/trakt/show/10", "traktIds": {"trakt": 10},
            "n": "Knihovna", "origTitle": "Library", "series": True, "y": "2020",
            "poster": "https://example.com/poster.jpg", "fanart": "https://example.com/wide.jpg",
            "r": "82%", "g": "Drama", "airedEpisodes": 3,
        }
        for name, value in {
            "DATA_DIR": self.folder.name,
            "kodi_catalogs": None,
            "kodi_catalog_inflight": {},
            "csfd_mem": {"charts": [[], [], [], []], "favs": []},
            "trakt_list_mem": {8: {"at": bridge.time.time(), "items": [self.show]}},
            "tv_cmds": [],
            "kodi_playlist": [],
        }.items():
            stub = patch.object(bridge, name, value)
            stub.start()
            self.addCleanup(stub.stop)
        api = patch.object(bridge, "trakt_api_json", return_value=(200, [
            {"number": 0, "episodes": [{"number": 1, "title": "Special"}]},
            {"number": 1, "episodes": [pilot]},
            {"number": 2, "episodes": [{"number": 1, "title": "Return"}, {"number": 2, "title": "Sequel"}]},
        ]))
        self.api = api.start()
        self.addCleanup(api.stop)

    def rpc(self, method, **params):
        return bridge.handle_jsonrpc_one({"id": 1, "method": method, "params": params})["result"]

    def test_native_library_opens_correct_episode_after_catalog_reload(self):
        show = self.rpc("VideoLibrary.GetTVShows")["tvshows"][0]
        self.assertEqual(show["rating"], 8.2)
        self.assertTrue(show["art"]["poster"])
        self.api.assert_not_called()
        seasons = self.rpc("VideoLibrary.GetSeasons", tvshowid=show["tvshowid"])["seasons"]
        self.assertEqual([s["season"] for s in seasons], [0, 1, 2])
        result = self.rpc("VideoLibrary.GetEpisodes", tvshowid=show["tvshowid"], season=2, limits={"end": 1})
        ep, = result["episodes"]
        self.assertEqual(result["limits"]["total"], 2)
        self.assertEqual((ep["season"], ep["episode"], ep["title"]), (2, 1, "Return"))
        bridge.kodi_catalogs = None
        self.rpc("Playlist.Add", playlistid=1, item=[{"episodeid": ep["episodeid"]}])
        self.rpc("Player.Open", item={"playlistid": 1})
        bridge.trakt_list_mem[8]["items"] = []
        self.rpc("Player.Open", item={"episodeid": ep["episodeid"]})
        self.assertEqual(len(bridge.tv_cmds), 2)
        for command in bridge.tv_cmds:
            self.assertEqual((command["season"], command["episode"]), (2, 1))
            self.assertEqual(command["poster"], self.show["poster"])
        self.api.assert_called_once_with("/shows/10/seasons?extended=full,episodes", timeout=8)

    def test_video_queue_retains_library_metadata_and_duplicate_order_when_edited(self):
        movie = {"traktType": "movie", "u": "/trakt/movie/11", "traktIds": {"trakt": 11},
                 "n": "Film", "origTitle": "Film Original", "y": "2021", "r": "86%",
                 "g": "Drama, Mystery", "overview": "Český popis", "poster": "https://example.com/film.jpg"}
        bridge.trakt_list_mem[8]["items"].append(movie)
        episode = self.rpc("VideoLibrary.GetEpisodes", tvshowid=10, season=2)["episodes"][0]
        self.assertEqual(self.rpc("Playlist.Add", playlistid=1, item=[{"movieid": 11}, {"movieid": 11}]), "OK")
        self.assertEqual(self.rpc("Playlist.Insert", playlistid=1, position=1,
                                  item={"episodeid": episode["episodeid"]}), "OK")
        bridge.trakt_list_mem[8]["items"] = []
        with patch.object(bridge, "build_kodi_library_items", side_effect=AssertionError("queue read must not fetch library")):
            rows = self.rpc("Playlist.GetItems", playlistid=1)["items"]
        self.assertEqual([(row["type"], row["id"]) for row in rows],
                         [("movie", 11), ("episode", episode["episodeid"]), ("movie", 11)])
        self.assertEqual((rows[0]["title"], rows[0]["year"], rows[0]["plot"], rows[0]["genre"], rows[0]["rating"]),
                         ("Film", 2021, "Český popis", ["Drama", "Mystery"], 8.6))
        self.assertIn("film.jpg", rows[0]["art"]["poster"])
        self.assertEqual((rows[1]["title"], rows[1]["showtitle"], rows[1]["season"], rows[1]["episode"]),
                         ("Return", "Knihovna", 2, 1))
        self.assertTrue(rows[1]["art"]["poster"])
        self.assertNotIn("_raw", rows[0])
        self.assertEqual(rows[0], rows[2])

        self.assertEqual(self.rpc("Playlist.Swap", playlistid=1, position1=0, position2=1), "OK")
        self.assertEqual(self.rpc("Playlist.Remove", playlistid=1, position=1), "OK")
        remaining = self.rpc("Playlist.GetItems", playlistid=1)["items"]
        self.assertEqual(remaining, [rows[1], rows[2]])
        self.rpc("Player.Open", item={"playlistid": 1, "position": 0})
        self.assertEqual((bridge.tv_cmds[-1]["season"], bridge.tv_cmds[-1]["episode"]), (2, 1))

    def test_video_queue_keeps_known_metadata_from_file_sources_without_network(self):
        episode = self.rpc("VideoLibrary.GetEpisodes", tvshowid=10, season=2)["episodes"][0]
        special = self.rpc("VideoLibrary.GetEpisodes", tvshowid=10, season=0)["episodes"][0]
        movie = bridge.kodi_media_file({"n": "Film", "origTitle": "Original", "y": "2021"}, False,
                                       "https://example.com/film.jpg", "https://example.com/background.jpg", id=11)
        incomplete = "tizen://play?title=Series&series=1&episode=2"
        malformed = "tizen://play?title=Series&series=1&season=bad&episode=2"
        with patch.object(bridge, "fetch_bytes", side_effect=AssertionError("queue metadata must not use network")):
            self.assertEqual(self.rpc("Playlist.Add", playlistid=1,
                                      item=[{"file": movie}, {"file": episode["file"], "label": "Vlastní štítek"},
                                            {"file": special["file"]}, {"file": incomplete}, {"file": malformed}]), "OK")
            rows = self.rpc("Playlist.GetItems", playlistid=1)["items"]
        self.assertEqual((rows[0]["type"], rows[0]["id"], rows[0]["title"], rows[0]["year"]),
                         ("movie", 11, "Film", 2021))
        self.assertIn("film.jpg", rows[0]["art"]["poster"])
        self.assertEqual((rows[1]["type"], rows[1]["id"], rows[1]["title"], rows[1]["showtitle"],
                          rows[1]["season"], rows[1]["episode"], rows[1]["label"]),
                         ("episode", episode["episodeid"], "Return", "Knihovna", 2, 1, "Vlastní štítek"))
        self.assertEqual((rows[2]["type"], rows[2]["season"], rows[2]["episode"]), ("episode", 0, 1))
        for row, file in zip(rows[3:], (incomplete, malformed)):
            self.assertEqual((row["type"], row["file"]), ("unknown", file))
            self.assertNotIn("season", row)
        self.rpc("Player.Open", item={"playlistid": 1, "position": 1})
        self.assertEqual((bridge.tv_cmds[-1]["season"], bridge.tv_cmds[-1]["episode"]), (2, 1))

    def test_yatse_reads_video_queue_metadata_over_http(self):
        episode = self.rpc("VideoLibrary.GetEpisodes", tvshowid=10, season=2)["episodes"][0]
        with bridge.Server(("127.0.0.1", 0), bridge.Handler) as server:
            worker = threading.Thread(target=server.serve_forever, daemon=True)
            worker.start()
            url = f"http://127.0.0.1:{server.server_port}/jsonrpc"

            def rpc(method, **params):
                body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
                with urllib.request.urlopen(url, data=body, timeout=2) as response:
                    return json.load(response)["result"]

            try:
                self.assertEqual(rpc("Playlist.Add", playlistid=1, item={"episodeid": episode["episodeid"]}), "OK")
                row, = rpc("Playlist.GetItems", playlistid=1, limits={"start": 0, "end": 1})["items"]
                self.assertEqual((row["id"], row["type"], row["season"], row["episode"], row["title"]),
                                 (episode["episodeid"], "episode", 2, 1, "Return"))
                self.assertTrue(row["art"]["poster"])
            finally:
                server.shutdown()
                worker.join(2)

    def test_incomplete_episode_file_asks_for_a_choice_instead_of_inventing_a_special(self):
        for season in ("", "&season=bad"):
            file = ("tizen://play?title=Series&series=1&episode=2&id=123&progress=70&epTitle=Old" + season)
            self.assertEqual(self.rpc("Player.Open", item={"file": file}), "OK")
            command = bridge.tv_cmds[-1]
            self.assertEqual((command["action"], command["season"], command["episode"], command["chooseEpisode"]),
                             ("search", None, 0, True))
            self.assertEqual((command["id"], command["progress"], command["epTitle"]), (0, 0, ""))
        special = "tizen://play?title=Series&series=1&season=0&episode=2&id=123"
        self.assertEqual(self.rpc("Player.Open", item={"file": special}), "OK")
        command = bridge.tv_cmds[-1]
        self.assertEqual((command["season"], command["episode"], command["id"]), (0, 2, 123))
        self.assertNotIn("chooseEpisode", command)

    def test_file_sources_expose_series_as_folders(self):
        sources = self.rpc("Files.GetSources", media="video")["sources"]
        self.assertEqual(sources[-1]["label"], "IPTV : TV Stanice")
        show, = self.rpc("Files.GetDirectory", directory="tizen://dir/trakt8")["files"]
        self.assertEqual(show["filetype"], "directory")
        seasons = self.rpc("Files.GetDirectory", directory=show["file"])["files"]
        episodes = self.rpc("Files.GetDirectory", directory=seasons[0]["file"])["files"]
        self.rpc("Player.Open", item={"file": episodes[0]["file"]})
        self.assertEqual((bridge.tv_cmds[-1]["season"], bridge.tv_cmds[-1]["episode"]), (0, 1))
        self.rpc("Player.Open", item={"file": seasons[-1]["file"]})
        self.assertEqual((bridge.tv_cmds[-1]["title"], bridge.tv_cmds[-1]["episode"]), ("Knihovna", 0))

    def test_missing_catalog_does_not_invent_episodes(self):
        self.api.return_value = (503, None)
        episodes = self.rpc("VideoLibrary.GetEpisodes", tvshowid=10)
        self.assertEqual(episodes["episodes"], [])
        self.assertEqual(self.rpc("VideoLibrary.GetRecentlyAddedEpisodes")["episodes"], [])

    def test_incomplete_catalog_preserves_cached_episodes_until_healthy_refresh(self):
        original = self.rpc("VideoLibrary.GetEpisodes", tvshowid=10, season=2)["episodes"]
        for response in ([None, {"number": 2, "episodes": [{"number": 1}, None]}],
                         [{"number": 2, "episodes": [{"number": 1, "first_aired": {}}]}]):
            with self.subTest(response=response):
                bridge.kodi_catalogs["10"]["at"] = 0
                self.api.return_value = (200, response)
                episodes = self.rpc("VideoLibrary.GetEpisodes", tvshowid=10, season=2)["episodes"]
                self.assertEqual([(e["episode"], e["title"]) for e in episodes],
                                 [(e["episode"], e["title"]) for e in original])
                self.assertEqual(bridge.kodi_catalogs["10"]["ttl"], 600)
        self.rpc("Player.Open", item={"episodeid": episodes[1]["episodeid"]})
        self.assertEqual((bridge.tv_cmds[-1]["season"], bridge.tv_cmds[-1]["episode"]), (2, 2))

        bridge.kodi_catalogs["10"]["at"] = 0
        self.api.return_value = (200, [{"number": 3, "episodes": [{"number": 1, "title": "New"}]}])
        updated = self.rpc("VideoLibrary.GetEpisodes", tvshowid=10)["episodes"]
        self.assertEqual([(e["season"], e["episode"]) for e in updated], [(3, 1)])
        self.assertEqual(bridge.kodi_catalogs["10"]["ttl"], bridge.CATALOG_TTL)
        bridge.kodi_catalogs["10"]["at"] = 0
        self.api.return_value = (200, [])
        self.assertEqual(self.rpc("VideoLibrary.GetEpisodes", tvshowid=10)["episodes"], [])

    def test_incomplete_catalog_without_cache_keeps_only_usable_episodes(self):
        self.api.return_value = (200, [None, {"number": 1, "episodes": "broken"},
            {"number": 2, "title": [], "episodes": [None, {"number": "2"},
                {"number": 1, "title": "Pilot", "overview": [], "first_aired": {},
                 "rating": "bad", "runtime": {}}, {"number": 2, "title": "Next"}]}])
        episodes = self.rpc("VideoLibrary.GetEpisodes", tvshowid=10, season=2)["episodes"]
        self.assertEqual([(e["episode"], e["title"]) for e in episodes], [(1, "Pilot"), (2, "Next")])
        self.assertEqual((episodes[0]["plot"], episodes[0]["firstaired"], episodes[0]["rating"], episodes[0]["runtime"]),
                         ("", "", 0, 0))
        self.assertEqual(bridge.kodi_catalogs["10"]["ttl"], 600)
        self.rpc("Player.Open", item={"episodeid": episodes[0]["episodeid"]})
        self.assertEqual((bridge.tv_cmds[-1]["season"], bridge.tv_cmds[-1]["episode"]), (2, 1))

    def test_missing_season_is_not_invented_as_a_special(self):
        media = {"title": "Series", "ids": {"trakt": 10}}
        with patch.object(bridge, "csfd_poster_for_title", return_value=None):
            missing = bridge.normalize_trakt_item("show", media, {"episode": 1})
            special = bridge.normalize_trakt_item("show", media, {"season": 0, "episode": 2})
        self.assertEqual(missing["season"], 0)
        self.assertFalse(missing["seasonKnown"])
        self.assertTrue(special["seasonKnown"])
        bridge.trakt_list_mem[5] = {"at": bridge.time.time(), "items": [missing, special]}
        show = self.rpc("VideoLibrary.GetTVShows")["tvshows"][0]
        episodes = self.rpc("VideoLibrary.GetEpisodes", tvshowid=show["tvshowid"], season=0)["episodes"]
        self.assertEqual([e["episode"] for e in episodes], [1, 2])  # Catalog special 1 and tracked special 2.
        with patch.object(bridge, "build_trakt_list", return_value=(200, [missing, special])):
            files = self.rpc("Files.GetDirectory", directory="tizen://dir/trakt5")["files"]
        self.assertEqual(files[0]["filetype"], "directory")
        self.assertEqual(files[1]["type"], "episode")
        self.assertIn("S00E02", files[1]["label"])

    def test_incomplete_and_text_episode_numbers_keep_the_library_and_files_usable(self):
        rows = [dict(self.show, episode=2), dict(self.show, season=None, episode=1),
                dict(self.show, season='2', episode='01', epTitle='Díl', progress=42),
                dict(self.show, season='0', episode='1', epTitle='Speciál'),
                dict(self.show, season=-1, episode=1), dict(self.show, season=1, episode=True)]
        bridge.trakt_list_mem[8] = {"at": bridge.time.time(), "items": rows}
        shows = self.rpc('VideoLibrary.GetTVShows')['tvshows']
        self.assertEqual(len(shows), 1)
        episodes = self.rpc('VideoLibrary.GetEpisodes', tvshowid=10)['episodes']
        self.assertIn((2, 1), [(ep['season'], ep['episode']) for ep in episodes])
        with patch.object(bridge, 'build_trakt_list', return_value=(200, rows)):
            files = self.rpc('Files.GetDirectory', directory='tizen://dir/trakt8')['files']
        self.assertEqual([row['filetype'] for row in files],
                         ['directory', 'directory', 'file', 'file', 'directory', 'directory'])
        self.assertIn('S02E01', files[2]['label'])
        self.assertIn('S00E01', files[3]['label'])
        self.assertIn('season=2', files[2]['file'])
        self.assertIn('episode=1', files[2]['file'])
        self.assertIn('progress=42', files[2]['file'])

    def test_trakt_progress_is_carried_with_the_correct_episode_only(self):
        bridge.trakt_list_mem[5] = {"at": bridge.time.time(), "items": [
            dict(self.show, season=2, episode=2, epTitle="Sequel", progress=42),
        ]}
        first, second = self.rpc("VideoLibrary.GetEpisodes", tvshowid=10, season=2)["episodes"]
        self.rpc("Player.Open", item={"episodeid": first["episodeid"]})
        self.assertEqual(bridge.tv_cmds[-1]["progress"], 0)
        self.rpc("Player.Open", item={"episodeid": second["episodeid"]})
        self.assertEqual(bridge.tv_cmds[-1]["progress"], 42)
        self.rpc("Player.Open", item={"episodeid": second["episodeid"]}, options={"resume": False})
        self.assertEqual(bridge.tv_cmds[-1]["progress"], 0)
        self.rpc("Player.Open", item={"episodeid": second["episodeid"]}, options={"resume": 72.5})
        self.assertEqual(bridge.tv_cmds[-1]["progress"], 72.5)

    def test_season_browsing_counts_catalog_and_tracked_episodes_without_building_playback_items(self):
        bridge.trakt_list_mem[5] = {"at": bridge.time.time(), "items": [
            dict(self.show, season=2, episode=2, epTitle="Duplicate", progress=42),
            dict(self.show, season=3, episode=1, epTitle="Tracked only", progress=15),
        ]}
        self.api.return_value = (200, [
            {"number": 0, "episodes": [{"number": 1, "title": "Special"}]},
            {"number": 1, "title": "First season", "episodes": [{"number": n} for n in range(1, 1001)]},
            {"number": 2, "episodes": [{"number": 2}, {"number": 2}]},
        ])

        with patch.object(bridge, "kodi_episode", wraps=bridge.kodi_episode) as build:
            seasons = self.rpc("VideoLibrary.GetSeasons", tvshowid=10)["seasons"]
            files = self.rpc("Files.GetDirectory", directory="tizen://dir/show/10")["files"]
            self.assertEqual([(s["season"], s["episode"]) for s in seasons], [(0, 1), (1, 1000), (2, 1), (3, 1)])
            self.assertEqual(seasons[1]["title"], "First season")
            self.assertEqual([f["season"] for f in files if f["filetype"] == "directory"], [0, 1, 2, 3])
            self.assertEqual(files[-1]["label"], "Vyhledat celý seriál")
            self.assertEqual(build.call_count, 0)
        self.api.assert_called_once()

    def test_paged_episodes_only_build_requested_items_in_library_and_files(self):
        self.api.return_value = (200, [{"number": 2, "episodes": [
            {"number": number, "title": f"Episode {number}"} for number in range(1, 101)
        ][::-1]}])
        limits = {"start": 10, "end": 12}
        with patch.object(bridge, "kodi_episode", wraps=bridge.kodi_episode) as build:
            library = self.rpc("VideoLibrary.GetEpisodes", tvshowid=10, season=2, limits=limits)
            files = self.rpc("Files.GetDirectory", directory="tizen://dir/show/10/2", limits=limits)
            empty = self.rpc("VideoLibrary.GetEpisodes", tvshowid=10, season=2, limits={"start": 101})
            self.assertEqual(build.call_count, 4)
        self.assertEqual(library["limits"], dict(limits, total=100))
        self.assertEqual(library["limits"], files["limits"])
        first, second = library["episodes"]
        self.assertEqual([(ep["season"], ep["episode"]) for ep in (first, second)], [(2, 11), (2, 12)])
        self.assertEqual([ep["file"] for ep in files["files"]], [first["file"], second["file"]])
        self.assertEqual(empty, {"episodes": [], "limits": {"start": 100, "end": 100, "total": 100}})
        self.rpc("Player.Open", item={"episodeid": second["episodeid"]})
        self.assertEqual((bridge.tv_cmds[-1]["season"], bridge.tv_cmds[-1]["episode"]), (2, 12))

    def test_recent_episode_page_preserves_date_order_and_the_25_item_limit(self):
        self.api.return_value = (200, [{"number": 1, "episodes": [
            {"number": number, "first_aired": f"2025-01-{number:02}T00:00:00Z"}
            for number in range(1, 31)
        ]}])
        self.rpc("VideoLibrary.GetSeasons", tvshowid=10)
        with patch.object(bridge, "kodi_episode", wraps=bridge.kodi_episode) as build:
            page = self.rpc("VideoLibrary.GetRecentlyAddedEpisodes", limits={"start": 1, "end": 3})
            self.assertEqual(build.call_count, 2)
        self.assertEqual(page["limits"], {"start": 1, "end": 3, "total": 25})
        self.assertEqual([ep["episode"] for ep in page["episodes"]], [29, 28])
        self.api.assert_called_once()

    def test_concurrent_views_share_catalog_refresh_while_other_shows_can_load(self):
        entered, follower, release = threading.Event(), threading.Event(), threading.Event()
        self.api.return_value = (200, [{"number": 2, "episodes": [{"number": 1}]}])
        self.rpc("VideoLibrary.GetSeasons", tvshowid=10)
        bridge.kodi_catalogs["10"]["at"] = 0
        bridge.trakt_list_mem[8]["items"].append(dict(self.show, traktIds={"trakt": 20}, n="Jiný seriál"))
        self.api.reset_mock()

        class ObservableFuture(Future):
            def result(self, timeout=None):
                follower.set()
                return super().result(timeout)

        def provider(path, **kwargs):
            if path.startswith("/shows/10/"):
                if entered.is_set():
                    follower.set()
                entered.set()
                if not release.wait(4):
                    raise TimeoutError("catalog fixture was not released")
                return 503, None
            return 200, [{"number": 1, "episodes": [{"number": 1, "title": "Other"}]}]

        self.api.side_effect = provider
        with patch.object(bridge, "Future", ObservableFuture), ThreadPoolExecutor(max_workers=3) as workers:
            seasons = workers.submit(self.rpc, "VideoLibrary.GetSeasons", tvshowid=10)
            try:
                self.assertTrue(entered.wait(2))
                episode_page = workers.submit(self.rpc, "VideoLibrary.GetEpisodes", tvshowid=10, season=2)
                self.assertTrue(follower.wait(2))
                other = workers.submit(self.rpc, "VideoLibrary.GetEpisodes", tvshowid=20)
                self.assertEqual(other.result(timeout=2)["episodes"][0]["title"], "Other")
            finally:
                release.set()
            self.assertEqual(seasons.result(timeout=2)["seasons"][0]["episode"], 1)
            self.assertEqual(episode_page.result(timeout=2)["episodes"][0]["episode"], 1)
        self.assertEqual(sum(call.args[0].startswith("/shows/10/") for call in self.api.call_args_list), 1)
