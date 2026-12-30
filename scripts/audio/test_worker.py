"""Tests of worker.py with a fake site, a fake bucket and a fake Kokoro.

Run from the repository root, with requirements.txt installed and ffmpeg on PATH:
    python -m unittest discover -s scripts/audio -p "test_*.py" -v
"""

from __future__ import annotations

import json
import sys
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from types import SimpleNamespace

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))

import generate  # noqa: E402
import worker  # noqa: E402

HASH = "a" * 64
OTHER_HASH = "b" * 64
PUBLIC = "https://pub-test.r2.dev"
ENV = {
    "APP_URL": "https://site.test/",
    "AUDIO_WORKER_SECRET": "s" * 40,
    "R2_PUBLIC_URL": PUBLIC + "/",
    "R2_ACCOUNT_ID": "0123456789abcdef0123456789abcdef",
    "R2_ACCESS_KEY_ID": "AKIDtest123",
    "R2_SECRET_ACCESS_KEY": "SECRETtest456",
    "R2_BUCKET": "readtoimprove-audio",
}
CONFIG = worker.Config.from_env(ENV)


def make_job(n: int = 1, content_hash: str = HASH, **overrides) -> dict:
    key = f"audio/art{n}/{content_hash}.mp3"
    job = {
        "id": f"job{n}",
        "kind": "audio",
        "leaseToken": "0f8e2a4c-0000-4000-8000-000000000000",
        "attempt": 1,
        "articleId": f"art{n}",
        "contentHash": content_hash,
        "voice": "af_heart",
        "version": 1,
        "sentences": [{"id": "s1", "en": "Hello there."}, {"id": "s2", "en": "Credit grew 15.5%."}],
        "objectKey": key,
        "audioUrl": f"{PUBLIC}/{key}",
        "resultPath": f"/api/audio-jobs/job{n}/result",
        "failPath": f"/api/audio-jobs/job{n}/fail",
    }
    job.update(overrides)
    return job


class FakeApi(worker.Api):
    """Hands out `jobs` one by one and answers reports with `result`."""

    def __init__(self, jobs, result=(200, {"success": True, "saved": True})):
        super().__init__("https://site.test", "secret", sleep=lambda _: None)
        self.jobs = list(jobs)
        self.result = result
        self.calls: list[tuple[str, dict]] = []

    def post(self, path, body):
        self.calls.append((path, body))
        if path == "/api/audio-jobs/claim":
            return 200, {"success": True, "jobs": [self.jobs.pop(0)] if self.jobs else []}
        if path.endswith("/result"):
            return self.result
        if path.endswith("/fail"):
            return 200, {"success": True, "willRetry": True}
        raise AssertionError(path)

    def paths(self, suffix):
        return [body for path, body in self.calls if path.endswith(suffix)]


class FakeStorage:
    bucket = "readtoimprove-audio"

    def __init__(self, objects=None):
        self.objects: dict[str, tuple[bytes, str]] = dict(objects or {})
        self.puts: list[str] = []
        self.checks = 0

    def check(self):
        self.checks += 1

    def get_json(self, key):
        if key not in self.objects:
            return None
        return json.loads(self.objects[key][0])

    def put(self, key, body, content_type):
        self.puts.append(key)
        self.objects[key] = (body, content_type)


def fake_pipeline_factory(calls: list):
    """A Kokoro stand-in: 0.5 s of tone per sentence."""

    def make(voice):
        calls.append(voice)

        def pipeline(text, voice):
            t = np.arange(int(generate.SAMPLE_RATE * 0.5)) / generate.SAMPLE_RATE
            yield SimpleNamespace(audio=(0.2 * np.sin(2 * np.pi * 220 * t)).astype(np.float32))

        return pipeline

    return make


def quiet(*_args, **_kwargs):
    pass


def new_worker(api, storage, loads=None, make_pipeline=None):
    return worker.Worker(
        CONFIG, api, storage, make_pipeline=make_pipeline or fake_pipeline_factory(loads if loads is not None else []), log=quiet
    )


class ConfigTests(unittest.TestCase):
    def test_reads_and_trims(self):
        self.assertEqual(CONFIG.app_url, "https://site.test")
        self.assertEqual(CONFIG.public_url, PUBLIC)

    def test_missing_values_named_not_shown(self):
        env = {**ENV, "R2_BUCKET": " ", "AUDIO_WORKER_SECRET": ""}
        with self.assertRaises(worker.ConfigError) as caught:
            worker.Config.from_env(env)
        self.assertIn("AUDIO_WORKER_SECRET", str(caught.exception))
        self.assertIn("R2_BUCKET", str(caught.exception))

    def test_refuses_http_and_bad_account(self):
        with self.assertRaises(worker.ConfigError):
            worker.Config.from_env({**ENV, "R2_PUBLIC_URL": "http://pub-test.r2.dev"})
        with self.assertRaises(worker.ConfigError):
            worker.Config.from_env({**ENV, "R2_ACCOUNT_ID": "https://x.r2.cloudflarestorage.com"})


class RunTests(unittest.TestCase):
    def test_empty_queue_loads_nothing(self):
        loads: list = []
        api = FakeApi([])
        counts = worker.run(new_worker(api, FakeStorage(), loads), max_jobs=3, max_minutes=10)
        self.assertEqual(counts, {})
        self.assertEqual(loads, [])
        self.assertEqual(len(api.paths("/claim")), 1)

    def test_makes_uploads_and_reports(self):
        api, storage, loads = FakeApi([make_job()]), FakeStorage(), []
        counts = worker.run(new_worker(api, storage, loads), max_jobs=3, max_minutes=10)
        self.assertEqual(counts, {"saved": 1})
        job = make_job()

        mp3, mp3_type = storage.objects[job["objectKey"]]
        self.assertEqual(mp3_type, "audio/mpeg")
        self.assertGreater(len(mp3), 1000)
        self.assertEqual(storage.puts, [job["objectKey"], f"audio/art1/{HASH}.json"])  # MP3 before timings

        [report] = api.paths("/result")
        self.assertEqual(report["leaseToken"], job["leaseToken"])
        self.assertEqual(report["contentHash"], HASH)
        self.assertEqual(report["audioUrl"], job["audioUrl"])
        self.assertEqual([t["id"] for t in report["timings"]], ["s1", "s2"])
        self.assertEqual(report["timings"][0]["start"], 0)
        self.assertAlmostEqual(report["timings"][1]["start"], 0.5 + generate.GAP_SECONDS, places=3)
        self.assertLess(abs(report["duration"] - report["timings"][-1]["end"]), 1)

        sidecar = json.loads(storage.objects[f"audio/art1/{HASH}.json"][0])
        self.assertEqual(sidecar["contentHash"], HASH)
        self.assertEqual(sidecar["timings"], report["timings"])
        self.assertEqual(api.paths("/fail"), [])
        self.assertEqual(loads, ["af_heart"])  # the model is loaded once

    def test_loads_model_once_for_many_jobs(self):
        loads: list = []
        api = FakeApi([make_job(1), make_job(2), make_job(3)])
        counts = worker.run(new_worker(api, FakeStorage(), loads), max_jobs=5, max_minutes=10)
        self.assertEqual(counts, {"saved": 3})
        self.assertEqual(loads, ["af_heart"])

    def test_stops_at_max_jobs(self):
        api = FakeApi([make_job(n) for n in range(1, 6)])
        counts = worker.run(new_worker(api, FakeStorage()), max_jobs=2, max_minutes=10)
        self.assertEqual(counts, {"saved": 2})
        self.assertEqual(len(api.paths("/claim")), 2)
        self.assertEqual(len(api.jobs), 3)

    def test_stops_at_time_limit(self):
        api = FakeApi([make_job(1), make_job(2)])
        ticks = iter([0, 0, 1000])
        counts = worker.run(new_worker(api, FakeStorage()), max_jobs=5, max_minutes=1, clock=lambda: next(ticks))
        self.assertEqual(counts, {"saved": 1})
        self.assertEqual(len(api.jobs), 1)

    def test_reuses_an_upload_that_was_never_reported(self):
        first_api, storage = FakeApi([make_job()], result=(500, {})), FakeStorage()
        self.assertEqual(worker.run(new_worker(first_api, storage), 1, 10), {"failed": 1})
        uploaded = dict(storage.objects)

        loads: list = []
        api = FakeApi([make_job()])
        counts = worker.run(new_worker(api, storage, loads), 1, 10)
        self.assertEqual(counts, {"reused": 1})
        self.assertEqual(loads, [])
        self.assertEqual(storage.objects, uploaded)  # nothing replaced
        self.assertEqual(api.paths("/result")[0]["timings"], first_api.paths("/result")[0]["timings"])

    def test_does_not_reuse_timings_of_other_content(self):
        key = f"audio/art1/{HASH}.json"
        stale = {"contentHash": OTHER_HASH, "voice": "af_heart", "duration": 1.4,
                 "timings": [{"id": "s1", "start": 0, "end": 0.5}, {"id": "s2", "start": 0.9, "end": 1.4}]}
        storage = FakeStorage({key: (json.dumps(stale).encode(), "application/json")})
        loads: list = []
        counts = worker.run(new_worker(FakeApi([make_job()]), storage, loads), 1, 10)
        self.assertEqual(counts, {"saved": 1})
        self.assertEqual(loads, ["af_heart"])
        self.assertEqual(json.loads(storage.objects[key][0])["contentHash"], HASH)

    def test_failed_article_is_given_back_and_the_run_goes_on(self):
        def make(voice):
            def pipeline(text, voice):
                if "Credit" in text:
                    yield SimpleNamespace(audio=None)
                    return
                yield SimpleNamespace(audio=np.zeros(12000, dtype=np.float32))
            return pipeline

        bad = make_job(1)
        good = make_job(2, sentences=[{"id": "s1", "en": "Fine."}])
        api, storage = FakeApi([bad, good]), FakeStorage()
        counts = worker.run(new_worker(api, storage, make_pipeline=make), 5, 10)
        self.assertEqual(counts, {"failed": 1, "saved": 1})
        [gave_back] = api.paths("/fail")
        self.assertEqual(gave_back["leaseToken"], bad["leaseToken"])
        self.assertIn("No audio for sentence s2", gave_back["reason"])
        self.assertNotIn(bad["objectKey"], storage.objects)

    def test_bad_sentences_are_given_back_without_loading(self):
        loads: list = []
        api = FakeApi([make_job(sentences=[{"id": "s1", "en": "  "}])])
        counts = worker.run(new_worker(api, FakeStorage(), loads), 1, 10)
        self.assertEqual(counts, {"failed": 1})
        self.assertIn("no English text", api.paths("/fail")[0]["reason"])
        self.assertEqual(loads, [])

    def test_stale_content_is_not_failed(self):
        api = FakeApi([make_job()], result=(409, {"success": False, "error": "STALE_CONTENT", "queued": True}))
        self.assertEqual(worker.run(new_worker(api, FakeStorage()), 1, 10), {"stale": 1})
        self.assertEqual(api.paths("/fail"), [])

    def test_lost_lease_is_not_failed(self):
        api = FakeApi([make_job()], result=(409, {"success": False, "error": "LEASE_LOST"}))
        self.assertEqual(worker.run(new_worker(api, FakeStorage()), 1, 10), {"lost": 1})
        self.assertEqual(api.paths("/fail"), [])

    def test_refused_report_is_given_back(self):
        api = FakeApi([make_job()], result=(422, {"success": False, "error": "INVALID_RESULT",
                                                  "issues": [{"path": "timings", "message": "bad"}]}))
        self.assertEqual(worker.run(new_worker(api, FakeStorage()), 1, 10), {"failed": 1})
        self.assertIn("Report refused", api.paths("/fail")[0]["reason"])

    def test_public_url_mismatch_stops_the_run_without_failing_jobs(self):
        job = make_job(audioUrl=f"https://other.example/audio/art1/{HASH}.mp3")
        api, storage = FakeApi([job, make_job(2)]), FakeStorage()
        with self.assertRaises(worker.ConfigError):
            worker.run(new_worker(api, storage), 5, 10)
        self.assertEqual(api.paths("/fail"), [])
        self.assertEqual(storage.puts, [])

    def test_object_key_must_hold_the_hash(self):
        job = make_job(objectKey=f"audio/art1/{OTHER_HASH}.mp3", audioUrl=f"{PUBLIC}/audio/art1/{OTHER_HASH}.mp3")
        api = FakeApi([job])
        self.assertEqual(worker.run(new_worker(api, FakeStorage()), 1, 10), {"failed": 1})
        self.assertIn("content hash", api.paths("/fail")[0]["reason"])

    def test_model_that_cannot_load_stops_the_run(self):
        def broken(voice):
            raise OSError("no network")

        api = FakeApi([make_job(), make_job(2)])
        with self.assertRaises(worker.ConfigError):
            worker.run(new_worker(api, FakeStorage(), make_pipeline=broken), 5, 10)
        self.assertEqual(api.paths("/fail"), [])

    def test_r2_refusing_the_keys_stops_the_run(self):
        from botocore.exceptions import ClientError

        class DeniedStorage(FakeStorage):
            def put(self, key, body, content_type):
                raise worker.storage_error(ClientError({"Error": {"Code": "AccessDenied"}}, "PutObject"))

        api = FakeApi([make_job(), make_job(2)])
        with self.assertRaises(worker.ConfigError):
            worker.run(new_worker(api, DeniedStorage()), 5, 10)
        self.assertEqual(api.paths("/fail"), [])

    def test_checks_r2_once_before_claiming(self):
        api, storage = FakeApi([make_job(1), make_job(2)]), FakeStorage()
        worker.run(new_worker(api, storage), 5, 10)
        self.assertEqual(storage.checks, 1)

    def test_r2_check_failing_stops_before_any_claim(self):
        class Refused(FakeStorage):
            def check(self):
                raise worker.ConfigError("R2 check failed")

        api = FakeApi([make_job()])
        with self.assertRaises(worker.ConfigError):
            worker.run(new_worker(api, Refused()), 5, 10)
        self.assertEqual(api.calls, [])  # nothing claimed, no attempt used

    def test_other_r2_errors_fail_only_that_article(self):
        from botocore.exceptions import ClientError

        error = ClientError({"Error": {"Code": "InternalError"}}, "PutObject")
        self.assertIs(worker.storage_error(error), error)


class StorageCheckTests(unittest.TestCase):
    """Storage.check against a stand-in for boto3's client."""

    def storage(self, client):
        storage = worker.Storage(CONFIG)
        storage.client = client
        return storage

    @staticmethod
    def refusal(code, status, message="Access Denied"):
        from botocore.exceptions import ClientError

        return ClientError({"Error": {"Code": code, "Message": message}, "ResponseMetadata": {"HTTPStatusCode": status}}, "op")

    def test_writes_then_reads_back(self):
        calls, stored = [], {}

        class Client:
            def put_object(self, **kw):
                calls.append(("put", kw["Bucket"], kw["Key"], kw["CacheControl"]))
                stored[kw["Key"]] = kw["Body"]

            def get_object(self, **kw):
                calls.append(("get", kw["Bucket"], kw["Key"]))
                return {"Body": SimpleNamespace(read=lambda: stored[kw["Key"]])}

        self.storage(Client()).check()
        self.assertEqual(calls, [("put", "readtoimprove-audio", worker.CHECK_KEY, "no-store"),
                                 ("get", "readtoimprove-audio", worker.CHECK_KEY)])
        self.assertFalse(worker.CHECK_KEY.startswith("audio/"))

    def test_refused_write_names_step_bucket_and_status_but_no_secret(self):
        test = self

        class Client:
            def put_object(self, **kw):
                raise test.refusal("AccessDenied", 403)

            def get_object(self, **kw):
                raise AssertionError("read after a refused write")

        with self.assertRaises(worker.ConfigError) as caught:
            self.storage(Client()).check()
        text = str(caught.exception)
        for part in ("cannot write", "'readtoimprove-audio'", "HTTP 403", "AccessDenied", "Access Denied", "R2_BUCKET"):
            self.assertIn(part, text)
        for secret in (ENV["R2_ACCESS_KEY_ID"], ENV["R2_SECRET_ACCESS_KEY"], ENV["AUDIO_WORKER_SECRET"]):
            self.assertNotIn(secret, text)

    def test_refused_read(self):
        test = self

        class Client:
            def put_object(self, **kw):
                pass

            def get_object(self, **kw):
                raise test.refusal("AccessDenied", 403)

        with self.assertRaises(worker.ConfigError) as caught:
            self.storage(Client()).check()
        self.assertIn("cannot read", str(caught.exception))

    def test_other_content_read_back(self):
        class Client:
            def put_object(self, **kw):
                pass

            def get_object(self, **kw):
                return {"Body": SimpleNamespace(read=lambda: b"something else")}

        with self.assertRaises(worker.ConfigError):
            self.storage(Client()).check()

    def test_any_r2_error_in_the_check_stops_the_run(self):
        test = self

        class Client:
            def put_object(self, **kw):
                raise test.refusal("InternalError", 500, "We encountered an internal error")

        with self.assertRaises(worker.ConfigError) as caught:
            self.storage(Client()).check()
        self.assertIn("HTTP 500", str(caught.exception))

    def test_job_time_refusal_names_the_step(self):
        error = worker.storage_error(self.refusal("AccessDenied", 403), "read", "readtoimprove-audio")
        self.assertIsInstance(error, worker.ConfigError)
        self.assertIn("cannot read in bucket 'readtoimprove-audio': HTTP 403 AccessDenied", str(error))


class ApiTests(unittest.TestCase):
    """Api against a real local HTTP server."""

    def setUp(self):
        self.answers: list[tuple[int, dict]] = []
        self.seen: list[dict] = []
        test = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                length = int(self.headers.get("Content-Length", 0))
                test.seen.append({"path": self.path, "auth": self.headers.get("Authorization"),
                                  "body": json.loads(self.rfile.read(length))})
                status, body = test.answers.pop(0)
                raw = json.dumps(body).encode()
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

            def log_message(self, *args):
                pass

        self.server = HTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.api = worker.Api(f"http://127.0.0.1:{self.server.server_port}", "the-secret", sleep=lambda _: None)

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()

    def test_claim_sends_secret_and_limit(self):
        self.answers = [(200, {"success": True, "jobs": [make_job()]})]
        self.assertEqual(self.api.claim()["id"], "job1")
        self.assertEqual(self.seen[0], {"path": "/api/audio-jobs/claim", "auth": "Bearer the-secret", "body": {"limit": 1}})

    def test_empty_claim(self):
        self.answers = [(200, {"success": True, "jobs": []})]
        self.assertIsNone(self.api.claim())

    def test_wrong_secret_is_a_config_error(self):
        self.answers = [(401, {"success": False, "error": "UNAUTHORIZED"})]
        with self.assertRaises(worker.ConfigError):
            self.api.claim()

    def test_unconfigured_site_is_a_config_error_without_retry(self):
        self.answers = [(503, {"success": False, "error": "STORAGE_NOT_CONFIGURED"})]
        with self.assertRaises(worker.ConfigError):
            self.api.claim()
        self.assertEqual(len(self.seen), 1)

    def test_gateway_errors_are_retried(self):
        self.answers = [(502, {}), (504, {}), (200, {"success": True, "jobs": []})]
        self.assertIsNone(self.api.claim())
        self.assertEqual(len(self.seen), 3)

    def test_other_errors_are_not_retried(self):
        self.answers = [(409, {"success": False, "error": "LEASE_LOST"})]
        self.assertEqual(self.api.post("/api/audio-jobs/x/result", {}), (409, {"success": False, "error": "LEASE_LOST"}))
        self.assertEqual(len(self.seen), 1)

    def test_refuses_paths_outside_the_audio_queue(self):
        with self.assertRaises(worker.JobError):
            self.api.post("https://evil.example/steal", {})
        self.assertEqual(self.seen, [])

    def test_unreachable_site(self):
        api = worker.Api("http://127.0.0.1:9", "s", sleep=lambda _: None)
        with self.assertRaises(worker.JobError):
            api.post("/api/audio-jobs/claim", {"limit": 1})


if __name__ == "__main__":
    unittest.main()
