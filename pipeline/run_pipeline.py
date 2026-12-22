#!/usr/bin/env python3
"""
End-to-end CLI runner for the Historical Plantation Spatial Registry pipeline.
Runs: schema export -> ingest -> validate -> export.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT))

from pipeline.export import export_dataset  # noqa: E402
from pipeline.ingest import ingest_generic_folder, ingest_guyana  # noqa: E402
from pipeline.validate import validate_staging  # noqa: E402
from schema.models import export_json_schemas  # noqa: E402


def run_one(dataset: str, input_dir: Path | None = None) -> None:
    staging_dir = REPO_ROOT / "data" / "staging" / dataset
    if input_dir is not None:
        ingest_generic_folder(input_dir, staging_dir, REPO_ROOT / "data" / f"pcode_registry_{dataset}.json")
        out_dir = REPO_ROOT / "public" / "data" / dataset
    elif dataset == "sample":
        ingest_generic_folder(REPO_ROOT / "data" / "sample", staging_dir, None)
        out_dir = REPO_ROOT / "public" / "data" / "sample"
    elif dataset == "guyana":
        ingest_guyana(staging_dir, REPO_ROOT / "data" / "pcode_registry.json")
        out_dir = REPO_ROOT / "public" / "data"
    else:
        raise ValueError(f"Unsupported dataset: {dataset}")

    validate_staging(staging_dir)
    export_dataset(dataset, staging_dir, out_dir)


def main() -> None:
    parser = argparse.ArgumentParser(description="Run ingest -> validate -> export pipeline.")
    parser.add_argument(
        "--dataset",
        choices=["sample", "guyana", "all"],
        default="all",
        help="Which dataset(s) to build",
    )
    parser.add_argument(
        "--input-dir",
        type=Path,
        default=None,
        help="Optional custom territory directory to ingest, validate, and export",
    )
    args = parser.parse_args()

    export_json_schemas(REPO_ROOT / "schema")
    if args.input_dir is not None:
        run_one(args.input_dir.name, input_dir=args.input_dir)
    elif args.dataset == "all":
        run_one("sample")
        run_one("guyana")
    else:
        run_one(args.dataset)


if __name__ == "__main__":
    main()
