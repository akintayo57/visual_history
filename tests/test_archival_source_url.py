"""Regression tests for ArchivalSource URL scheme allowlisting."""

from __future__ import annotations

import json
from pathlib import Path
import unittest

from pydantic import ValidationError

from schema.models import ArchivalSource


REPO_ROOT = Path(__file__).resolve().parent.parent


def _base_source(url: str | None) -> dict[str, object]:
    return {
        "source_id": "SRC-SAMPLE-BB-1834",
        "title": "Sample Barbados Parish Plantation Register (Synthetic Seed)",
        "repository": "Visual History Sample Archive",
        "url": url,
        "citation_text": "Synthetic sample dataset.",
    }


class TestArchivalSourceUrlValidation(unittest.TestCase):
    def test_accepts_http_and_https_urls(self) -> None:
        valid_urls = [
            "http://example.com",
            "https://example.com/archive/doc.pdf#page=8",
            "HTTPS://EXAMPLE.COM/path?query=1",
            "  https://github.com/akintayo57/visual_history  ",
        ]
        for url in valid_urls:
            with self.subTest(url=url):
                model = ArchivalSource.model_validate(_base_source(url))
                self.assertEqual(model.url, url.strip())

    def test_accepts_none_url(self) -> None:
        model = ArchivalSource.model_validate(_base_source(None))
        self.assertIsNone(model.url)

    def test_rejects_unsafe_and_malformed_urls(self) -> None:
        invalid_urls = [
            "javascript:void('href-scheme-marker')",
            "  javascript:alert(1)  ",
            "JAVASCRIPT:alert(1)",
            "data:text/html,<script>alert(1)</script>",
            "vbscript:msgbox(1)",
            "file:///etc/passwd",
            "",
            "   ",
            "http://",
            "https:///missing-host",
            "/relative/path",
            "not a url",
        ]
        for url in invalid_urls:
            with self.subTest(url=url):
                with self.assertRaises(ValidationError):
                    ArchivalSource.model_validate(_base_source(url))

    def test_existing_sources_json_files_validate(self) -> None:
        for rel_path in ("public/data/sources.json", "public/data/sample/sources.json"):
            path = REPO_ROOT / rel_path
            records = json.loads(path.read_text(encoding="utf-8"))
            self.assertGreater(len(records), 0)
            for record in records:
                ArchivalSource.model_validate(record)


if __name__ == "__main__":
    unittest.main()
