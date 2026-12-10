import asyncio
import os
from pathlib import Path
from typing import Any
from urllib.parse import quote

import pytest
from fastapi import FastAPI
from sqlalchemy.orm import Session, sessionmaker

from app import crud
from app.core.config import settings
from app.schemas.file_permission import FilePermissionUpdate
from app.tests.utils.data_product import SampleDataProduct
from app.tests.utils.project import create_project
from app.tests.utils.raw_data import SampleRawData
from app.utils import ProtectedStaticFiles as protected_static_files
from app.utils.ProtectedStaticFiles import ProtectedStaticFiles

REQUEST_TIMEOUT_SECONDS = 10


@pytest.fixture
def static_app(db: Session, monkeypatch: pytest.MonkeyPatch) -> FastAPI:
    """Return an app that serves the test static directory at /static."""
    monkeypatch.setattr(
        protected_static_files,
        "SessionLocal",
        sessionmaker(autoflush=False, bind=db.get_bind()),
    )
    # StaticFiles checks that its directory exists on the first request
    os.makedirs(settings.TEST_STATIC_DIR, exist_ok=True)
    app = FastAPI()
    app.mount(
        "/static",
        ProtectedStaticFiles(directory=settings.TEST_STATIC_DIR, check_dir=False),
    )
    return app


def fetch_exact_path(app: FastAPI, path: str) -> tuple[int, bytes]:
    """Send a GET for a decoded path exactly as given and return status and body.

    HTTP clients remove dot-segments before sending, so the ASGI scope is built
    here the way the server builds it from a request line it received as is.
    """
    messages: list[dict[str, Any]] = []

    async def receive() -> dict[str, Any]:
        return {"type": "http.request", "body": b"", "more_body": False}

    async def send(message: dict[str, Any]) -> None:
        messages.append(message)

    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": "GET",
        "scheme": "http",
        "path": path,
        "raw_path": quote(path).encode(),
        "root_path": "",
        "query_string": b"",
        "headers": [(b"host", b"test")],
        "server": ("test", 80),
        "client": ("127.0.0.1", 50000),
    }
    asyncio.run(asyncio.wait_for(app(scope, receive, send), REQUEST_TIMEOUT_SECONDS))
    status_code = next(
        message["status"]
        for message in messages
        if message["type"] == "http.response.start"
    )
    body = b"".join(
        message.get("body", b"")
        for message in messages
        if message["type"] == "http.response.body"
    )
    return status_code, body


def relative_path(filepath: str) -> str:
    """Return a stored file's path relative to the test static directory."""
    return os.path.relpath(filepath, settings.TEST_STATIC_DIR)


def make_data_product_public(db: Session, sample: SampleDataProduct) -> None:
    """Make a sample data product readable without credentials."""
    file_permission = crud.file_permission.get_by_data_product(
        db, file_id=sample.obj.id
    )
    assert file_permission is not None
    crud.file_permission.update(
        db, db_obj=file_permission, obj_in=FilePermissionUpdate(is_public=True)
    )


def make_raw_data_public(db: Session, sample: SampleRawData) -> None:
    """Make a sample raw data file readable without credentials."""
    file_permission = crud.file_permission.get_by_raw_data(
        db, raw_data_id=sample.obj.id
    )
    assert file_permission is not None
    crud.file_permission.update(
        db, db_obj=file_permission, obj_in=FilePermissionUpdate(is_public=True)
    )


@pytest.mark.parametrize(
    "shape", ["colorbars", "data_products", "raw_data", "question_mark", "hash"]
)
def test_path_whose_checked_and_served_files_differ_is_rejected(
    db: Session, static_app: FastAPI, shape: str
) -> None:
    """A path that names a readable file but resolves to a private one is refused.

    Each shape starts with something the access check accepts without
    credentials (a public data product, public raw data, or the preview of a
    published project) and then uses ".." segments to reach a private file.
    """
    private = SampleDataProduct(db)
    private_file = relative_path(private.obj.filepath)
    private_bytes = Path(private.obj.filepath).read_bytes()

    public_data_product = SampleDataProduct(db)
    make_data_product_public(db, public_data_product)
    public_raw_data = SampleRawData(db)
    make_raw_data_public(db, public_raw_data)
    published_project = create_project(db)
    crud.project.update_project_visibility(
        db, project_id=published_project.id, is_public=True
    )

    paths = {
        "colorbars": (
            f"/static/{private_file}/colorbars/{public_data_product.obj.id}/../.."
        ),
        "data_products": (
            f"/static/data_products/{public_data_product.obj.id}/a/data_products"
            f"/../../../../{private_file}"
        ),
        "raw_data": (
            f"/static/raw_data/{public_raw_data.obj.id}/a/raw_data"
            f"/../../../../{private_file}"
        ),
        "question_mark": (
            f"/static/projects/{published_project.id}/preview_map.png?"
            f"/../../../{private_file}"
        ),
        "hash": (
            f"/static/projects/{published_project.id}/preview_map.png#"
            f"/../../../{private_file}"
        ),
    }

    status_code, body = fetch_exact_path(static_app, paths[shape])

    assert status_code == 400
    assert body != private_bytes


def test_dot_dot_segment_is_rejected_for_public_file(
    db: Session, static_app: FastAPI
) -> None:
    """A ".." segment is refused even when the path resolves to a public file."""
    sample = SampleDataProduct(db)
    make_data_product_public(db, sample)
    file_path = relative_path(sample.obj.filepath)
    directory, filename = os.path.split(file_path)

    status_code, _ = fetch_exact_path(
        static_app, f"/static/{directory}/x/../{filename}"
    )

    assert status_code == 400


def test_backslash_in_path_is_rejected(db: Session, static_app: FastAPI) -> None:
    """A backslash in the path is refused."""
    sample = SampleDataProduct(db)
    make_data_product_public(db, sample)

    status_code, _ = fetch_exact_path(
        static_app, f"/static/{relative_path(sample.obj.filepath)}\\"
    )

    assert status_code == 400


def test_dot_segment_still_serves_public_file(db: Session, static_app: FastAPI) -> None:
    """A "." segment resolves to the same public file and is served."""
    sample = SampleDataProduct(db)
    make_data_product_public(db, sample)
    directory, filename = os.path.split(relative_path(sample.obj.filepath))

    status_code, body = fetch_exact_path(
        static_app, f"/static/{directory}/./{filename}"
    )

    assert status_code == 200
    assert body == Path(sample.obj.filepath).read_bytes()


def test_access_check_receives_served_path(
    db: Session, static_app: FastAPI, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The access check is given the path that is served, "?" included."""
    project = create_project(db)
    checked_paths: list[str] = []

    def check(request: object, path: str) -> None:
        checked_paths.append(path)

    monkeypatch.setattr(protected_static_files, "verify_static_file_access", check)

    fetch_exact_path(static_app, f"/static/projects/{project.id}/a?b/./c#d")

    assert checked_paths == [f"/static/projects/{project.id}/a?b/c#d"]
