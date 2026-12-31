"""Works through the site's audio queue: claim, read aloud, upload, report.

For each job from POST /api/audio-jobs/claim (docs/api/audio-jobs.md):
Kokoro reads the sentences (generate.py), the MP3 goes to Cloudflare R2 at the
job's objectKey, and the site gets the URL and when each sentence starts and
ends. One article failing is reported for that article and the run goes on.
The run stops when the queue is empty, after --max-jobs, or when
--max-minutes is up.

Settings come from the environment (never printed):
    APP_URL               the site, https://…
    AUDIO_WORKER_SECRET   same value as on Vercel
    R2_PUBLIC_URL         same value as on Vercel
    R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET

    python scripts/audio/worker.py --max-jobs 1

Next to each MP3 the worker stores `<contentHash>.json` with the timings. The
key holds one content hash only, so when that file is already there (an
earlier run uploaded but could not report), the worker reports it again
rather than reading the article a second time and replacing a file that may
already be cached.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import tempfile
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable

import generate

HTTP_TIMEOUT_SECONDS = 60
# Connection errors and these statuses are tried again; a claim or report that
# reached the site is never sent twice for any other answer.
RETRY_STATUSES = {502, 503, 504}
RETRY_DELAYS_SECONDS = (3, 10)
CACHE_CONTROL = "public, max-age=31536000, immutable"
REASON_LIMIT = 500
OBJECT_KEY = re.compile(r"^audio/[A-Za-z0-9_-]{1,64}/(?P<hash>[0-9a-f]{64})\.mp3$")
SIDECAR_VERSION = 1


class ConfigError(Exception):
    """Wrong settings or secret: no job can succeed, so the run stops without failing jobs."""


class JobError(Exception):
    """This job cannot be done; it is given back to the queue with this reason."""


@dataclass(frozen=True)
class Config:
    app_url: str
    secret: str
    public_url: str
    account_id: str
    access_key_id: str
    secret_access_key: str
    bucket: str

    @staticmethod
    def from_env(env: dict[str, str] | os._Environ = os.environ) -> "Config":
        names = {
            "app_url": "APP_URL",
            "secret": "AUDIO_WORKER_SECRET",
            "public_url": "R2_PUBLIC_URL",
            "account_id": "R2_ACCOUNT_ID",
            "access_key_id": "R2_ACCESS_KEY_ID",
            "secret_access_key": "R2_SECRET_ACCESS_KEY",
            "bucket": "R2_BUCKET",
        }
        values = {field: (env.get(name) or "").strip() for field, name in names.items()}
        missing = [names[field] for field, value in values.items() if not value]
        if missing:
            raise ConfigError(f"Not set: {', '.join(missing)}")
        for field in ("app_url", "public_url"):
            if not values[field].startswith("https://"):
                raise ConfigError(f"{names[field]} must start with https://")
            values[field] = values[field].rstrip("/")
        if not re.fullmatch(r"[0-9a-f]{32}", values["account_id"]):
            raise ConfigError("R2_ACCOUNT_ID must be the 32-character account id")
        return Config(**values)


# --- the site ---------------------------------------------------------------


class Api:
    def __init__(self, base_url: str, secret: str, sleep: Callable[[float], None] = time.sleep):
        self.base_url = base_url
        self._secret = secret
        self._sleep = sleep

    def post(self, path: str, body: dict) -> tuple[int, dict]:
        """(HTTP status, JSON body). Raises ConfigError for 401/503 config answers."""
        if not path.startswith("/api/audio-jobs/"):
            raise JobError(f"Unexpected path from the site: {path[:80]}")
        data = json.dumps(body).encode("utf-8")
        attempts = len(RETRY_DELAYS_SECONDS) + 1
        for attempt in range(attempts):
            request = urllib.request.Request(
                self.base_url + path,
                data=data,
                method="POST",
                headers={
                    "Authorization": f"Bearer {self._secret}",
                    "Content-Type": "application/json",
                    "User-Agent": "readtoimprove-audio-worker",
                },
            )
            try:
                with urllib.request.urlopen(request, timeout=HTTP_TIMEOUT_SECONDS) as response:
                    status, raw = response.status, response.read()
            except urllib.error.HTTPError as error:
                status, raw = error.code, error.read()
            except (urllib.error.URLError, TimeoutError, ConnectionError) as error:
                if attempt + 1 < attempts:
                    self._sleep(RETRY_DELAYS_SECONDS[attempt])
                    continue
                raise JobError(f"Cannot reach the site: {error}") from error
            if status in RETRY_STATUSES and attempt + 1 < attempts and not _is_config_answer(raw):
                self._sleep(RETRY_DELAYS_SECONDS[attempt])
                continue
            break
        try:
            payload = json.loads(raw.decode("utf-8")) if raw else {}
        except (UnicodeDecodeError, json.JSONDecodeError):
            payload = {}
        if not isinstance(payload, dict):
            payload = {}
        if status == 401:
            raise ConfigError("The site refused AUDIO_WORKER_SECRET (401): it must equal the value on Vercel")
        if status == 503 and payload.get("error") in ("QUEUE_NOT_CONFIGURED", "STORAGE_NOT_CONFIGURED"):
            raise ConfigError(f"The site's audio queue is not set up: {payload.get('error')}")
        return status, payload

    def claim(self) -> dict | None:
        status, payload = self.post("/api/audio-jobs/claim", {"limit": 1})
        if status != 200 or not payload.get("success"):
            raise ConfigError(f"Claim failed: HTTP {status} {payload.get('error', '')}".strip())
        jobs = payload.get("jobs")
        if not isinstance(jobs, list):
            raise ConfigError("Claim answer has no job list")
        return jobs[0] if jobs else None


def _is_config_answer(raw: bytes) -> bool:
    return b"QUEUE_NOT_CONFIGURED" in raw or b"STORAGE_NOT_CONFIGURED" in raw


# --- R2 ---------------------------------------------------------------------


class Storage:
    """The bucket through R2's S3-compatible API."""

    def __init__(self, config: Config):
        import boto3
        from botocore.config import Config as BotoConfig

        self.bucket = config.bucket
        self.client = boto3.client(
            "s3",
            endpoint_url=f"https://{config.account_id}.r2.cloudflarestorage.com",
            aws_access_key_id=config.access_key_id,
            aws_secret_access_key=config.secret_access_key,
            region_name="auto",
            config=BotoConfig(
                signature_version="s3v4",
                retries={"max_attempts": 5, "mode": "standard"},
                # R2 does not need the checksums newer SDKs add to every upload.
                request_checksum_calculation="when_required",
                response_checksum_validation="when_required",
            ),
        )

    def check(self) -> None:
        """Writes CHECK_KEY and reads it back. ConfigError, naming the step that failed, if R2 refuses."""
        from botocore.exceptions import BotoCoreError, ClientError

        body = CHECK_BODY.encode("utf-8")
        for operation in ("write", "read"):
            try:
                if operation == "write":
                    self.client.put_object(
                        Bucket=self.bucket, Key=CHECK_KEY, Body=body,
                        ContentType="text/plain; charset=utf-8", CacheControl="no-store",
                    )
                else:
                    read = self.client.get_object(Bucket=self.bucket, Key=CHECK_KEY)["Body"].read()
                    if read != body:
                        raise ConfigError(f"R2 check: reading {CHECK_KEY} back from bucket '{self.bucket}' gave other content")
            except ClientError as error:
                raise ConfigError(f"R2 check failed: {describe(error, operation, self.bucket)}. {STORAGE_HINT}") from error
            except BotoCoreError as error:
                raise ConfigError(f"R2 check failed: cannot {operation} {CHECK_KEY} in bucket '{self.bucket}': {error}") from error

    def get_json(self, key: str) -> Any | None:
        from botocore.exceptions import ClientError

        try:
            response = self.client.get_object(Bucket=self.bucket, Key=key)
        except ClientError as error:
            if error_code(error) in ("NoSuchKey", "404", "NotFound"):
                return None
            raise storage_error(error, "read", self.bucket) from error
        try:
            return json.loads(response["Body"].read().decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            return None

    def put(self, key: str, body: bytes, content_type: str) -> None:
        from botocore.exceptions import ClientError

        try:
            self.client.put_object(
                Bucket=self.bucket,
                Key=key,
                Body=body,
                ContentType=content_type,
                CacheControl=CACHE_CONTROL,
            )
        except ClientError as error:
            raise storage_error(error, "write", self.bucket) from error


# Written and read back before the first claim, so wrong R2 settings stop the
# run before any job is claimed (a claim uses up one of the job's attempts).
# Outside audio/, where only article files live.
CHECK_KEY = "_worker-check.txt"
CHECK_BODY = "readtoimprove audio worker: upload check\n"

# R2 answers these when the keys, the bucket name or the token's scope are
# wrong: the same for every article, so the run stops instead of failing each.
STORAGE_CONFIG_ERRORS = {
    "AccessDenied", "InvalidAccessKeyId", "SignatureDoesNotMatch", "NoSuchBucket",
    "InvalidBucketName", "Unauthorized", "401", "403",
}
STORAGE_HINT = (
    "Check that R2_BUCKET is the bucket's exact name, that R2_ACCOUNT_ID is the account holding it, "
    "and that R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY come from one token with "
    "Object Read & Write on that bucket"
)


def error_code(error) -> str:
    return str(error.response.get("Error", {}).get("Code", ""))


def describe(error, operation: str, bucket: str) -> str:
    """What R2 said, without anything secret: the step, the bucket's name, the status and R2's message."""
    status = error.response.get("ResponseMetadata", {}).get("HTTPStatusCode", "?")
    message = str(error.response.get("Error", {}).get("Message", "")).strip()[:200]
    text = f"cannot {operation} in bucket '{bucket}': HTTP {status} {error_code(error) or 'error'}"
    return f"{text} ({message})" if message else text


def storage_error(error, operation: str = "use", bucket: str = "?") -> Exception:
    if error_code(error) in STORAGE_CONFIG_ERRORS:
        return ConfigError(f"R2 refused: {describe(error, operation, bucket)}. {STORAGE_HINT}")
    return error


# --- one job ----------------------------------------------------------------


def sidecar_key(object_key: str) -> str:
    return object_key[: -len(".mp3")] + ".json"


def read_job(job: Any, config: Config) -> dict:
    """The fields the worker uses, checked. JobError if the job itself is unusable."""
    if not isinstance(job, dict):
        raise ConfigError("Claim answer has a job that is not an object")
    for field in ("id", "leaseToken", "contentHash", "voice", "objectKey", "audioUrl", "resultPath", "failPath"):
        if not isinstance(job.get(field), str) or not job[field]:
            raise ConfigError(f"Claimed job has no {field}")
    match = OBJECT_KEY.fullmatch(job["objectKey"])
    if not match or match["hash"] != job["contentHash"]:
        raise JobError("objectKey does not hold the content hash")
    expected_url = f"{config.public_url}/{job['objectKey']}"
    if job["audioUrl"] != expected_url:
        # Vercel and GitHub disagree about R2_PUBLIC_URL: every job would be refused.
        raise ConfigError("R2_PUBLIC_URL differs from the one on Vercel (audioUrl of the claim does not match)")
    try:
        sentences = generate.check_sentences(job.get("sentences"))
        generate.lang_code(job["voice"])
    except generate.AudioError as error:
        raise JobError(str(error)) from error
    return {**job, "sentences": sentences}


def reusable_sidecar(data: Any, job: dict) -> dict | None:
    """The stored timings, if they belong to exactly this job's content."""
    if not isinstance(data, dict):
        return None
    if data.get("contentHash") != job["contentHash"] or data.get("voice") != job["voice"]:
        return None
    timings, duration = data.get("timings"), data.get("duration")
    if not isinstance(timings, list) or not isinstance(duration, (int, float)):
        return None
    try:
        generate.check_result(timings, job["sentences"], float(duration))
    except (generate.AudioError, KeyError, TypeError):
        return None
    return {"timings": timings, "duration": float(duration)}


class Worker:
    def __init__(self, config: Config, api: Api, storage, make_pipeline=generate.make_pipeline, log=print):
        self.config = config
        self.api = api
        self.storage = storage
        self._make_pipeline = make_pipeline
        self._pipelines: dict[str, Any] = {}
        self.log = log

    def pipeline(self, voice: str):
        code = generate.lang_code(voice)
        if code not in self._pipelines:
            started = time.perf_counter()
            try:
                self._pipelines[code] = self._make_pipeline(voice)
            except Exception as error:  # noqa: BLE001 - the model or its download, the same for every article
                raise ConfigError(f"Cannot load Kokoro: {type(error).__name__}: {error}") from error
            self.log(f"Loaded Kokoro ({code}) in {time.perf_counter() - started:.1f}s")
        return self._pipelines[code]

    def make_audio(self, job: dict) -> dict:
        """Uploads the MP3 and its timings, or finds them uploaded already. Returns the report fields."""
        stored = reusable_sidecar(self.storage.get_json(sidecar_key(job["objectKey"])), job)
        if stored:
            self.log("  already uploaded by an earlier run; reporting it again")
            return {**stored, "reused": True}

        with tempfile.TemporaryDirectory(prefix="rti-audio-") as tmp:
            summary = generate.generate(self.pipeline(job["voice"]), job["sentences"], job["voice"], Path(tmp))
            mp3 = (Path(tmp) / "article.mp3").read_bytes()
            timings = json.loads((Path(tmp) / "timings.json").read_text(encoding="utf-8"))
        sidecar = {
            "version": SIDECAR_VERSION,
            "contentHash": job["contentHash"],
            "voice": job["voice"],
            "duration": summary["duration"],
            "timings": timings,
        }
        # MP3 first: a timings file is only ever there for an MP3 that is complete.
        self.storage.put(job["objectKey"], mp3, "audio/mpeg")
        self.storage.put(sidecar_key(job["objectKey"]), json.dumps(sidecar).encode("utf-8"), "application/json")
        self.log(
            f"  {summary['sentences']} sentences, {summary['duration']:.1f}s of audio, "
            f"{summary['bytes'] / 1_000_000:.2f} MB, read in {summary['synthSeconds']:.0f}s"
        )
        return {"timings": timings, "duration": summary["duration"], "reused": False, **summary}

    def give_back(self, job: dict, reason: str) -> None:
        try:
            status, payload = self.api.post(job["failPath"], {"leaseToken": job["leaseToken"], "reason": reason[:REASON_LIMIT]})
        except JobError as error:
            self.log(f"  could not give the job back ({error}); it returns to the queue when the claim runs out")
            return
        if status == 200:
            again = "it will be tried again" if payload.get("willRetry") else "no tries left, it failed for good"
            self.log(f"  gave the job back: {again}")
        else:
            self.log(f"  giving the job back answered HTTP {status} {payload.get('error', '')}")

    def handle(self, raw_job: Any) -> str:
        """Does one claimed job; returns saved, reused, stale, lost or failed. ConfigError stops the run."""
        try:
            job = read_job(raw_job, self.config)
        except JobError as error:
            self.log(f"Job {raw_job.get('id')}: unusable: {error}")
            self.give_back(raw_job, f"Unusable job: {error}")
            return "failed"

        self.log(f"Job {job['id']}: article {job.get('articleId')}, {len(job['sentences'])} sentences, attempt {job.get('attempt')}")
        try:
            made = self.make_audio(job)
        except ConfigError:
            raise
        except Exception as error:  # noqa: BLE001 - one article's failure must not stop the others
            reason = f"{type(error).__name__}: {error}"
            self.log(f"  failed: {reason[:REASON_LIMIT]}")
            self.give_back(job, reason)
            return "failed"

        report = {
            "leaseToken": job["leaseToken"],
            "contentHash": job["contentHash"],
            "audioUrl": job["audioUrl"],
            "duration": made["duration"],
            "timings": made["timings"],
        }
        try:
            status, payload = self.api.post(job["resultPath"], report)
        except JobError as error:
            self.log(f"  report not delivered ({error}); the next run reports the uploaded file again")
            return "failed"
        error_code = payload.get("error", "")
        if status == 200 and payload.get("saved"):
            self.log("  saved")
            return "reused" if made["reused"] else "saved"
        if status == 200 and payload.get("discarded"):
            self.log("  the article was deleted meanwhile; nothing saved")
            return "stale"
        if status == 409 and error_code == "STALE_CONTENT":
            self.log("  the English text changed meanwhile; the site queued the new text")
            return "stale"
        if status == 409 and error_code == "LEASE_LOST":
            self.log("  the claim ran out before the report; the job is tried again later")
            return "lost"
        if status == 422:
            issues = json.dumps(payload.get("issues", []))[:300]
            self.log(f"  report refused: {issues}")
            self.give_back(job, f"Report refused: {issues}")
            return "failed"
        self.log(f"  report answered HTTP {status} {error_code}")
        return "failed"


def run(worker: Worker, max_jobs: int, max_minutes: float, clock: Callable[[], float] = time.monotonic) -> dict[str, int]:
    """Checks R2, then claims and does jobs one at a time until none is left or a limit is reached."""
    worker.storage.check()
    worker.log(f"R2 check passed: bucket '{worker.storage.bucket}' can be written and read")
    deadline = clock() + max_minutes * 60
    counts: dict[str, int] = {}
    done = 0
    while done < max_jobs:
        if clock() >= deadline:
            worker.log(f"Time limit of {max_minutes:g} minutes reached; the next run carries on")
            break
        job = worker.api.claim()
        if job is None:
            worker.log("Queue empty")
            break
        done += 1
        outcome = worker.handle(job)
        counts[outcome] = counts.get(outcome, 0) + 1
    else:
        worker.log(f"Did {max_jobs} job(s), the limit for one run; the next run carries on")
    return counts


def write_summary(counts: dict[str, int], seconds: float) -> None:
    """A line for the GitHub Actions run page."""
    path = os.environ.get("GITHUB_STEP_SUMMARY")
    if not path:
        return
    parts = ", ".join(f"{n} {name}" for name, n in sorted(counts.items())) or "no jobs"
    with open(path, "a", encoding="utf-8") as file:
        file.write(f"### Article audio\n\n{parts} in {seconds / 60:.1f} minutes.\n")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--max-jobs", type=int, default=3, help="most articles in one run (default 3)")
    parser.add_argument("--max-minutes", type=float, default=40, help="claim no new job after this (default 40)")
    args = parser.parse_args()
    if args.max_jobs < 1 or args.max_minutes <= 0:
        parser.error("--max-jobs and --max-minutes must be positive")

    started = time.monotonic()
    try:
        config = Config.from_env()
        worker = Worker(config, Api(config.app_url, config.secret), Storage(config))
        counts = run(worker, args.max_jobs, args.max_minutes)
    except ConfigError as error:
        print(f"::error::{error}" if os.environ.get("GITHUB_ACTIONS") else f"Error: {error}", file=sys.stderr)
        return 2
    seconds = time.monotonic() - started
    print(f"Done in {seconds / 60:.1f} minutes: {json.dumps(counts)}")
    write_summary(counts, seconds)
    if counts.get("failed"):
        if os.environ.get("GITHUB_ACTIONS"):
            print(f"::error::{counts['failed']} article(s) failed; see the log above", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
