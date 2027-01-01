import importlib.util
import io
import json
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import patch


spec = importlib.util.spec_from_file_location('zmrd_bridge', Path(__file__).resolve().parents[1] / 'bridge.py')
bridge = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bridge)


class BridgeMetadataTest(unittest.TestCase):
    def transformed(self, data):
        body = io.BytesIO(json.dumps(data).encode())
        response = SimpleNamespace(status=200, read=body.read)
        connection = SimpleNamespace(request=lambda *args, **kwargs: None,
                                     getresponse=lambda: response, close=lambda: None)
        output = io.BytesIO()
        handler = SimpleNamespace(headers={}, command='GET', wfile=output,
                                  send_response=lambda _status: None,
                                  send_header=lambda *_args: None, end_headers=lambda: None)
        with patch.object(bridge.http.client, 'HTTPConnection', return_value=connection), \
             patch.object(bridge, 'auth', 'synthetic', create=True):
            bridge.Handler.forward(handler, '/api/v1/videos/abcdefghi01?local=true&fast=1', False)
        return json.loads(output.getvalue())

    def test_video_metadata_retains_author_and_rewrites_supported_streams(self):
        result = self.transformed({
            'title': 'Český klip', 'author': 'Hudebník', 'lengthSeconds': '123',
            'adaptiveFormats': [{'itag': 140, 'type': 'audio/mp4; codecs="mp4a.40.2"',
                                 'url': '/companion/videoplayback?fixture=audio'}],
            'formatStreams': [{'itag': 22, 'type': 'video/mp4; codecs="avc1,mp4a"',
                               'url': '/videoplayback?fixture=video'}],
        })
        self.assertEqual((result['title'], result['author'], result['lengthSeconds']),
                         ('Český klip', 'Hudebník', '123'))
        self.assertIs(result['audioFromVideo'], True)
        self.assertRegex(result['adaptiveFormats'][0]['url'], r'^/media/[\w-]{24}$')
        self.assertRegex(result['formatStreams'][0]['url'], r'^/media/[\w-]{24}$')

    def test_author_is_optional_and_bounded(self):
        self.assertEqual(self.transformed({'title': 'Clip'})['author'], '')
        self.assertEqual(self.transformed({'author': 'A' * 250})['author'], 'A' * 200)

    def test_missing_adaptive_formats_do_not_block_a_valid_video(self):
        result = self.transformed({'title': 'Clip', 'adaptiveFormats': None,
            'formatStreams': [{'itag': 22, 'type': 'video/mp4; codecs="avc1,mp4a"',
                               'url': '/videoplayback?fixture=video'}]})
        self.assertEqual(result['adaptiveFormats'], [])
        self.assertEqual(len(result['formatStreams']), 1)
        self.assertRegex(result['formatStreams'][0]['url'], r'^/media/[\w-]{24}$')

    def test_invalid_entries_do_not_block_valid_audio_and_video(self):
        result = self.transformed({
            'adaptiveFormats': [None, 'bad', {'type': None},
                {'itag': 140, 'type': 'audio/mp4; codecs="mp4a.40.2"', 'url': None},
                {'itag': 141, 'type': 'audio/mp4; codecs="mp4a.40.20"', 'url': '/videoplayback?fixture=unsupported'},
                {'itag': 140, 'type': 'audio/mp4; codecs="mp4a.40.2"', 'url': '/videoplayback?fixture=audio'}],
            'formatStreams': [42, {'type': ['avc1'], 'url': '/videoplayback?fixture=wrong'},
                {'itag': 22, 'type': 'video/mp4; codecs="avc1,mp4a"', 'url': '/videoplayback?fixture=video'}],
        })
        self.assertEqual([row['itag'] for row in result['adaptiveFormats']], [140])
        self.assertEqual([row['itag'] for row in result['formatStreams']], [22])
        self.assertRegex(result['adaptiveFormats'][0]['url'], r'^/media/[\w-]{24}$')
        self.assertRegex(result['formatStreams'][0]['url'], r'^/media/[\w-]{24}$')

    def test_additional_aac_lc_tracks_are_retained_without_allowing_other_formats(self):
        def row(itag, mime):
            return {'itag':itag, 'type':mime, 'url':'/videoplayback?fixture=%s' % itag}
        result = self.transformed({'adaptiveFormats':[
            row(139, 'audio/mp4; codecs="mp4a.40.2"'),
            row(141, 'audio/mp4; codecs="mp4a.40.2"'),
            row(140, 'audio/mp4; codecs="mp4a.40.2"'),
            row(250, 'audio/webm; codecs="opus"'),
            row(998, 'audio/mp4; codecs="mp4a.40.5"'),
            row(999, 'video/mp4; codecs="avc1.64001F"'),
        ]})
        self.assertEqual([item['itag'] for item in result['adaptiveFormats']], [139,141,140])
        for item in result['adaptiveFormats']:
            self.assertRegex(item['url'], r'^/media/[\w-]{24}$')

    def test_non_object_metadata_is_rejected_as_a_bad_response(self):
        with self.assertRaises(ValueError):
            self.transformed(['not', 'a', 'metadata', 'object'])


if __name__ == '__main__':
    unittest.main()
