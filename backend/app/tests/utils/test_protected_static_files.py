import asyncio
import os
from pathlib import Path

import httpx
import pytest
from fastapi import FastAPI, Request
from sqlalchemy.orm import Session, sessionmaker

from app import crud
from app.core import security
from app.core.config import settings
from app.schemas.file_permission import FilePermissionUpdate
from app.tests.utils.data_product import SampleDataProduct
from app.utils import ProtectedStaticFiles as protected_static_files
from app.utils.ProtectedStaticFiles import ProtectedStaticFiles

# Fails a request whose response never finishes instead of hanging the suite
REQUEST_TIMEOUT_SECONDS = 10


@pytest.fixture
def static_app(db: Session, monkeypatch: pytest.MonkeyPatch) -> FastAPI:
    """Return an app that serves the test static directory at /static.

    The access check opens its own database sessions, so they are bound to the
    test database.
    """
    monkeypatch.setattr(
        protected_static_files,
        "SessionLocal",
        sessionmaker(autoflush=False, bind=db.get_bind()),
    )
    app = FastAPI()
    # The directory is created when the first sample file is copied into it
    app.mount(
        "/static",
        ProtectedStaticFiles(directory=settings.TEST_STATIC_DIR, check_dir=False),
    )
    return app


def fetch(
    app: FastAPI, path: str, headers: dict[str, str] | None = None
) -> httpx.Response:
    """Send a GET request to the app and return the complete response."""

    async def get() -> httpx.Response:
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(
            transport=transport, base_url="http://test"
        ) as client:
            return await client.get(path, headers=headers)

    return asyncio.run(asyncio.wait_for(get(), REQUEST_TIMEOUT_SECONDS))


def url_path(sample: SampleDataProduct) -> str:
    """Return the /static URL path of a sample data product's file."""
    relative_path = os.path.relpath(sample.obj.filepath, settings.TEST_STATIC_DIR)
    return f"/static/{relative_path}"


def make_public(db: Session, sample: SampleDataProduct) -> None:
    """Make a sample data product readable without credentials."""
    file_permission = crud.file_permission.get_by_data_product(
        db, file_id=sample.obj.id
    )
    assert file_permission is not None
    crud.file_permission.update(
        db, db_obj=file_permission, obj_in=FilePermissionUpdate(is_public=True)
    )


def test_open_ended_range_returns_rest_of_file(
    db: Session, static_app: FastAPI
) -> None:
    """A range with no end returns the bytes from its start to the end of file."""
    sample = SampleDataProduct(db)
    make_public(db, sample)
    content = Path(sample.obj.filepath).read_bytes()
    start = len(content) - 100

    response = fetch(static_app, url_path(sample), {"Range": f"bytes={start}-"})

    assert response.status_code == 206
    assert response.headers["content-range"] == (
        f"bytes {start}-{len(content) - 1}/{len(content)}"
    )
    assert response.headers["content-length"] == "100"
    assert response.content == content[start:]


def test_suffix_range_returns_end_of_file(db: Session, static_app: FastAPI) -> None:
    """A suffix range returns the last bytes of the file."""
    sample = SampleDataProduct(db)
    make_public(db, sample)
    content = Path(sample.obj.filepath).read_bytes()

    response = fetch(static_app, url_path(sample), {"Range": "bytes=-100"})

    assert response.status_code == 206
    assert response.content == content[-100:]


def test_single_byte_range_returns_one_byte(db: Session, static_app: FastAPI) -> None:
    """A range whose start equals its end returns exactly one byte."""
    sample = SampleDataProduct(db)
    make_public(db, sample)
    content = Path(sample.obj.filepath).read_bytes()

    response = fetch(static_app, url_path(sample), {"Range": "bytes=0-0"})

    assert response.status_code == 206
    assert response.headers["content-length"] == "1"
    assert response.content == content[:1]


def test_range_past_end_of_file_is_not_satisfiable(
    db: Session, static_app: FastAPI
) -> None:
    """A range that starts at the end of the file is answered with 416."""
    sample = SampleDataProduct(db)
    make_public(db, sample)
    size = os.path.getsize(sample.obj.filepath)

    response = fetch(static_app, url_path(sample), {"Range": f"bytes={size}-"})

    assert response.status_code == 416
    assert response.headers["content-range"] == f"bytes */{size}"


def test_range_response_has_type_and_validators(
    db: Session, static_app: FastAPI
) -> None:
    """A range response keeps the file's content type, ETag and Last-Modified."""
    sample = SampleDataProduct(db)
    make_public(db, sample)
    content = Path(sample.obj.filepath).read_bytes()

    response = fetch(static_app, url_path(sample), {"Range": "bytes=0-99"})

    assert response.status_code == 206
    assert response.content == content[:100]
    assert response.headers["content-type"] == "image/tiff"
    assert "etag" in response.headers
    assert "last-modified" in response.headers


def test_public_data_product_is_served_without_credentials(
    db: Session, static_app: FastAPI
) -> None:
    """A public data product's file is served to a request with no credentials."""
    sample = SampleDataProduct(db)
    make_public(db, sample)

    response = fetch(static_app, url_path(sample))

    assert response.status_code == 200
    assert response.headers["accept-ranges"] == "bytes"
    assert response.content == Path(sample.obj.filepath).read_bytes()


def test_private_data_product_requires_credentials(
    db: Session, static_app: FastAPI
) -> None:
    """A private data product's file is refused to a request with no credentials."""
    sample = SampleDataProduct(db)

    response = fetch(static_app, url_path(sample))

    assert response.status_code == 401


def test_private_data_product_is_served_to_project_owner(
    db: Session, static_app: FastAPI
) -> None:
    """A private data product's file is served to its project's owner."""
    sample = SampleDataProduct(db)
    token = security.create_access_token(sample.user.id)

    response = fetch(
        static_app, url_path(sample), {"Cookie": f'access_token="Bearer {token}"'}
    )

    assert response.status_code == 200


def test_access_check_runs_outside_event_loop(
    db: Session, static_app: FastAPI, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The access check runs in a worker thread, not on the event loop."""
    sample = SampleDataProduct(db)
    ran_on_event_loop: list[bool] = []

    def check(request: Request, path: str) -> None:
        try:
            asyncio.get_running_loop()
        except RuntimeError:
            ran_on_event_loop.append(False)
        else:
            ran_on_event_loop.append(True)

    monkeypatch.setattr(protected_static_files, "verify_static_file_access", check)

    response = fetch(static_app, url_path(sample))

    assert response.status_code == 200
    assert ran_on_event_loop == [False]
