"""Tile requests sent to the running varnish service.

These exercise the checks in varnish/default.vcl itself, so they are skipped
where the varnish service is not on the network.
"""

import time
from email.utils import parsedate_to_datetime
from urllib.parse import quote_plus, urlsplit
from uuid import UUID

import httpx

from app.api.utils import (
    get_signature_for_data_product,
    get_tile_url_with_signed_payload,
)
from app.core.config import settings
from app.core.security import sign_map_tile_payload
from app.tests.conftest import pytest_requires_varnish

VARNISH_BASE_URL = "http://varnish"
LAYER_ID = "57WI-EOF_P4"
# No such raster exists; titiler answers with an error, but only after varnish
# has accepted the signature
DATA_PRODUCT_ID = "8c1e5c43-2f0b-4a8e-9d6e-3b7f0a1c2d4e"
RASTER_PATH = f"/static/projects/missing/{DATA_PRODUCT_ID}.tif"
RASTER_TILE_PATH = "/cog/tiles/WebMercatorQuad/0/0/0"


def signed_tile_request() -> tuple[str, dict[str, str]]:
    """Build a signed tile request as varnish receives it.

    Returns:
        tuple[str, dict[str, str]]: Tile path and the still-encoded query values.
    """
    tile_url = urlsplit(
        get_tile_url_with_signed_payload(LAYER_ID).removeprefix(settings.API_DOMAIN)
    )
    # nginx strips the /mvt prefix before the request reaches varnish
    path = tile_url.path.removeprefix("/mvt").format(z=0, x=0, y=0)
    values = dict(pair.split("=", 1) for pair in tile_url.query.split("&"))
    return path, values


def raster_tile_values(secure: str, expires: int) -> dict[str, str]:
    """Build the still-encoded query values of a raster tile request.

    Args:
        secure (str): Signature for the data product and raster path.
        expires (int): Expiration timestamp of the signature.

    Returns:
        dict[str, str]: Query values in the order the frontend sends them.
    """
    return {
        "url": quote_plus(RASTER_PATH),
        "bidx": "1",
        "dataProductId": DATA_PRODUCT_ID,
        "expires": str(expires),
        "secure": secure,
    }


def signed_raster_request() -> tuple[str, dict[str, str]]:
    """Build a raster tile request signed as the backend signs a data product.

    Returns:
        tuple[str, dict[str, str]]: Tile path and the still-encoded query values.
    """
    secure, expires = get_signature_for_data_product(UUID(DATA_PRODUCT_ID), RASTER_PATH)
    return RASTER_TILE_PATH, raster_tile_values(secure, expires)


def signature_headers(values: dict[str, str]) -> dict[str, str]:
    """Move the signature out of the query values into headers, as the web map
    sends it.

    Args:
        values (dict[str, str]): Still-encoded query values; `expires` and
            `secure` are removed from it.

    Returns:
        dict[str, str]: Headers that carry the signature.
    """
    return {
        "X-Tile-Expires": values.pop("expires"),
        "X-Tile-Signature": values.pop("secure"),
    }


def get_tile(
    path: str,
    values: dict[str, str],
    prefix: str = "",
    headers: dict[str, str] | None = None,
) -> httpx.Response:
    """Request a tile from varnish with the query values sent as given.

    Args:
        path (str): Tile path.
        values (dict[str, str]): Still-encoded query values.
        prefix (str): Raw query text placed ahead of the values, for names a
            dict cannot repeat.
        headers (dict[str, str] | None): Request headers.
    """
    query = prefix + "&".join(f"{name}={value}" for name, value in values.items())
    return httpx.get(f"{VARNISH_BASE_URL}{path}?{query}", headers=headers, timeout=10)


@pytest_requires_varnish
def test_varnish_accepts_signed_tile_url() -> None:
    """Varnish lets through the tile URL the backend signs."""
    path, values = signed_tile_request()

    response = get_tile(path, values)

    assert response.status_code not in (400, 403)


@pytest_requires_varnish
def test_varnish_rejects_signed_query_on_another_path() -> None:
    """A valid signature cannot be replayed against a different table."""
    _, values = signed_tile_request()

    response = get_tile("/public.other_table/0/0/0.pbf", values)

    assert response.status_code == 403
    assert response.reason_phrase == "Invalid tile path"


@pytest_requires_varnish
def test_varnish_rejects_bytes_moved_between_filter_and_limit() -> None:
    """Moving a byte from limit into filter keeps the payload but is rejected."""
    path, values = signed_tile_request()
    assert values["limit"] == "-1"
    # expires + filter + limit is unchanged, so the signature still matches
    values["filter"] += "-"
    values["limit"] = "1"

    response = get_tile(path, values)

    assert response.status_code == 400
    assert response.reason_phrase == "Invalid parameters"


@pytest_requires_varnish
def test_varnish_drops_unverified_query_params() -> None:
    """A filter under an encoded name does not reach the tile server."""
    path, values = signed_tile_request()
    expected = get_tile(path, values)
    assert expected.is_success

    # pg_tileserv decodes the name and would read this invalid filter first
    response = get_tile(path, {"fil%74er": "%28", **values})

    assert response.status_code == expected.status_code


@pytest_requires_varnish
def test_varnish_ignores_repeated_filter() -> None:
    """An unsigned filter placed ahead of the signed one is not executed."""
    path, values = signed_tile_request()
    expected = get_tile(path, values)
    assert expected.is_success

    # pg_tileserv reads the first filter; this one is invalid, so it would fail
    response = get_tile(path, values, prefix="filter=%28&limit=-1&")

    assert response.status_code == expected.status_code


@pytest_requires_varnish
def test_varnish_rejects_tampered_filter() -> None:
    """A filter for another layer does not match the original signature."""
    path, values = signed_tile_request()
    values["filter"] = values["filter"].replace(LAYER_ID, "anotherLayer")

    response = get_tile(path, values)

    assert response.status_code == 403
    assert response.reason_phrase == "Invalid signature"


@pytest_requires_varnish
def test_varnish_accepts_signed_raster_tile_url() -> None:
    """Varnish lets through a raster tile URL the backend signs."""
    path, values = signed_raster_request()

    response = get_tile(path, values)

    assert response.status_code not in (400, 403)


@pytest_requires_varnish
def test_varnish_rejects_expired_raster_tile_url() -> None:
    """A raster signature past its expiration is refused."""
    secure, expires = sign_map_tile_payload(
        DATA_PRODUCT_ID + quote_plus(RASTER_PATH), expiration=-10
    )

    response = get_tile(RASTER_TILE_PATH, raster_tile_values(secure, expires))

    assert response.status_code == 403
    assert response.reason_phrase == "URL expired"


@pytest_requires_varnish
def test_varnish_rejects_raster_signature_for_another_path() -> None:
    """A raster signature cannot be reused to read another file."""
    path, values = signed_raster_request()
    values["url"] = quote_plus("/static/projects/missing/other.tif")

    response = get_tile(path, values)

    assert response.status_code == 403
    assert response.reason_phrase == "Invalid signature"


@pytest_requires_varnish
def test_varnish_accepts_raster_signature_in_headers() -> None:
    """A raster tile request may carry its signature in headers."""
    path, values = signed_raster_request()
    headers = signature_headers(values)

    response = get_tile(path, values, headers=headers)

    assert response.status_code not in (400, 403)


@pytest_requires_varnish
def test_varnish_accepts_signed_webp_tile_url() -> None:
    """A raster tile requested as WebP, as the web map does, is let through."""
    path, values = signed_raster_request()
    headers = signature_headers(values)

    response = get_tile(f"{path}.webp", values, headers=headers)

    assert response.status_code not in (400, 403)


@pytest_requires_varnish
def test_varnish_accepts_vector_signature_in_headers() -> None:
    """A vector tile request may carry its signature in headers."""
    path, values = signed_tile_request()
    headers = signature_headers(values)

    response = get_tile(path, values, headers=headers)

    assert response.is_success


@pytest_requires_varnish
def test_varnish_rejects_invalid_signature_in_headers() -> None:
    """A signature in headers is checked like one in the query string."""
    path, values = signed_tile_request()
    headers = signature_headers(values)
    headers["X-Tile-Signature"] = "0x" + "0" * 64

    response = get_tile(path, values, headers=headers)

    assert response.status_code == 403
    assert response.reason_phrase == "Invalid signature"


@pytest_requires_varnish
def test_varnish_prefers_query_signature_over_headers() -> None:
    """A valid signature in headers does not rescue an invalid one in the query."""
    path, values = signed_tile_request()
    headers = signature_headers(dict(values))
    values["secure"] = "0x" + "0" * 64

    response = get_tile(path, values, headers=headers)

    assert response.status_code == 403
    assert response.reason_phrase == "Invalid signature"


@pytest_requires_varnish
def test_varnish_ignores_client_supplied_internal_headers() -> None:
    """Headers named like the values varnish derives are not a signature."""
    path, values = signed_tile_request()
    headers = {"expires": values.pop("expires"), "secure": values.pop("secure")}

    response = get_tile(path, values, headers=headers)

    assert response.status_code == 400
    assert response.reason_phrase == "Missing required parameters"


@pytest_requires_varnish
def test_varnish_marks_tiles_privately_cacheable() -> None:
    """Browsers may keep a tile for an hour; shared caches may not keep it."""
    path, values = signed_tile_request()
    headers = signature_headers(values)
    get_tile(path, values, headers=headers)

    # The second request is answered from varnish's cache
    response = get_tile(path, values, headers=headers)

    assert response.is_success
    assert response.headers["Cache-Control"] == "private, max-age=3600"
    assert "Age" not in response.headers
    assert "Expires" not in response.headers
    assert "x-tile" not in response.headers.get("Vary", "").lower()


@pytest_requires_varnish
def test_varnish_dates_cached_tiles_at_delivery() -> None:
    """A tile from varnish's cache is dated when it is delivered, so browsers get
    the full hour however long varnish has held it."""
    path, values = signed_tile_request()
    headers = signature_headers(values)
    first = get_tile(path, values, headers=headers)
    # Date has one-second resolution
    time.sleep(1.1)

    second = get_tile(path, values, headers=headers)

    # X-Varnish carries two IDs when the response comes from the cache
    assert len(second.headers["X-Varnish"].split()) == 2
    assert parsedate_to_datetime(second.headers["Date"]) > parsedate_to_datetime(
        first.headers["Date"]
    )


@pytest_requires_varnish
def test_varnish_does_not_let_browsers_cache_errors() -> None:
    """Neither a tile server error nor a refused signature is kept by browsers."""
    path, values = signed_raster_request()
    server_error = get_tile(path, values)
    values["secure"] = "0x" + "0" * 64
    refused = get_tile(path, values)

    assert server_error.status_code not in (400, 403)
    assert not server_error.is_success
    assert server_error.headers["Cache-Control"] == "no-store"
    assert refused.status_code == 403
    assert refused.headers["Cache-Control"] == "no-store"
