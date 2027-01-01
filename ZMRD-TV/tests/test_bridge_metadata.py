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
        response = SimpleNamespace(status=200, read=lambda _limit: json.dumps(data).encode())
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
        self.assertRegex(result['adaptiveFormats'][0]['url'], r'^/media/[\w-]{24}$')
        self.assertRegex(result['formatStreams'][0]['url'], r'^/media/[\w-]{24}$')

    def test_author_is_optional_and_bounded(self):
        self.assertEqual(self.transformed({'title': 'Clip'})['author'], '')
        self.assertEqual(self.transformed({'author': 'A' * 250})['author'], 'A' * 200)


if __name__ == '__main__':
    unittest.main()
