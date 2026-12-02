"""Create a private D1 import file from an existing Daku database."""

from __future__ import annotations

import argparse
import os
import sqlite3
from collections.abc import Iterable
from contextlib import closing
from pathlib import Path

from daku.config import load_settings

EXPORT_COLUMNS = {
    "titles": (
        "id",
        "title",
        "kind",
        "year",
        "imdb_id",
        "anilist_id",
        "added_at",
        "wanted",
        "wanted_at",
        "watch_status",
        "status_changed_at",
    ),
    "episodes": (
        "id",
        "title_id",
        "season",
        "episode",
        "name",
        "air_date",
        "watched",
        "watched_at",
    ),
}


def sql_value(value: str | int | None) -> str:
    if value is None:
        return "NULL"
    if isinstance(value, int):
        return str(value)
    # Hex encoding also preserves embedded NULs and prevents text from becoming SQL syntax.
    return f"CAST(X'{value.encode().hex()}' AS TEXT)"


def export_statements(db: sqlite3.Connection) -> Iterable[str]:
    yield "INSERT INTO library_import (id) VALUES (1);\n"
    for table, fields in EXPORT_COLUMNS.items():
        columns = ", ".join(fields)
        for row in db.execute(f"SELECT {columns} FROM {table} ORDER BY id"):
            values = ", ".join(sql_value(value) for value in row)
            yield f"INSERT INTO {table} ({columns}) VALUES ({values});\n"


def export_library(source: Path, output: Path) -> None:
    with closing(sqlite3.connect(f"{source.resolve().as_uri()}?mode=ro", uri=True)) as db:
        db.execute("BEGIN")
        statements = "".join(export_statements(db))

    with os.fdopen(os.open(output, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "w") as file:
        file.write(statements)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", type=Path, help="existing daku.db (defaults to Daku's config)")
    parser.add_argument("--output", type=Path, required=True, help="new SQL file")
    args = parser.parse_args()
    try:
        export_library(args.db or load_settings().db_path, args.output)
    except (OSError, sqlite3.Error) as exc:
        parser.exit(1, f"Export failed: {exc}\n")
    print(f"Library export saved to {args.output}")


if __name__ == "__main__":
    main()
