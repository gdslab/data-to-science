import time
import uuid
from datetime import datetime, timedelta, timezone
from urllib.parse import quote_plus

from fastapi import status
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app import crud, models
from app.core import security
from app.core.config import settings
from app.schemas.file_permission import FilePermissionUpdate
from app.tests.utils.data_product import SampleDataProduct
from app.tests.utils.project import create_project
from app.tests.utils.utils import expected_tile_signature
from app.tests.utils.vector_layers import create_feature_collection

API_URL = f"{settings.API_V1_STR}/public/tile_signatures"


def make_public(db: Session, sample: SampleDataProduct) -> None:
    """Make a sample data product readable without credentials."""
    file_permission = crud.file_permission.get_by_data_product(
        db, file_id=sample.obj.id
    )
    assert file_permission is not None
    crud.file_permission.update(
        db, db_obj=file_permission, obj_in=FilePermissionUpdate(is_public=True)
    )


def create_vector_layer(db: Session, project: models.Project) -> str:
    """Create a vector layer in a project and return its layer ID."""
    feature_collection = create_feature_collection(db, "point", project_id=project.id)
    return feature_collection.features[0].properties["layer_id"]


def test_read_tile_signatures_signs_public_data_product_for_anonymous(
    client: TestClient, db: Session
) -> None:
    """A public data product is signed for a caller with no session."""
    sample = SampleDataProduct(db)
    make_public(db, sample)

    response = client.get(API_URL, params={"data_product_id": str(sample.obj.id)})

    assert response.status_code == status.HTTP_200_OK
    body = response.json()
    assert list(body["data_products"]) == [str(sample.obj.id)]
    assert body["vector_layers"] == {}


def test_read_tile_signatures_signature_matches_varnish_hmac(
    client: TestClient, db: Session
) -> None:
    """A returned signature is the one varnish computes, valid for ten minutes."""
    sample = SampleDataProduct(db)
    make_public(db, sample)

    before = int(time.time())
    response = client.get(API_URL, params={"data_product_id": str(sample.obj.id)})
    after = int(time.time())

    signature = response.json()["data_products"][str(sample.obj.id)]
    assert before + 600 <= signature["expires"] <= after + 600
    assert signature["secure"] == expected_tile_signature(
        signature["expires"], f"{sample.obj.id}{quote_plus(sample.obj.filepath)}"
    )


def test_read_tile_signatures_requires_login_for_private_data_product(
    client: TestClient, db: Session
) -> None:
    """A private data product asked for without a session gets 401."""
    sample = SampleDataProduct(db)

    response = client.get(API_URL, params={"data_product_id": str(sample.obj.id)})

    assert response.status_code == status.HTTP_401_UNAUTHORIZED


def test_read_tile_signatures_expired_session_returns_401(
    client: TestClient, db: Session
) -> None:
    """A member whose access token has expired gets 401, not an empty answer."""
    sample = SampleDataProduct(db)
    expired_token = security.create_access_token(
        sample.user.id, expire=datetime.now(timezone.utc) - timedelta(minutes=1)
    )

    response = client.get(
        API_URL,
        params={"data_product_id": str(sample.obj.id)},
        headers={"Cookie": f'access_token="Bearer {expired_token}"'},
    )

    assert response.status_code == status.HTTP_401_UNAUTHORIZED


def test_read_tile_signatures_signs_private_data_product_for_member(
    client: TestClient, db: Session, current_user: models.User
) -> None:
    """A private data product is signed for a member of its project."""
    sample = SampleDataProduct(db, user=current_user)

    response = client.get(API_URL, params={"data_product_id": str(sample.obj.id)})

    assert response.status_code == status.HTTP_200_OK
    assert list(response.json()["data_products"]) == [str(sample.obj.id)]


def test_read_tile_signatures_omits_data_product_for_non_member(
    client: TestClient, db: Session, current_user: models.User
) -> None:
    """A private data product of another project is left out for a signed-in user."""
    readable = SampleDataProduct(db, user=current_user)
    other = SampleDataProduct(db)

    response = client.get(
        API_URL,
        params={"data_product_id": [str(readable.obj.id), str(other.obj.id)]},
    )

    assert response.status_code == status.HTTP_200_OK
    assert list(response.json()["data_products"]) == [str(readable.obj.id)]


def test_read_tile_signatures_signs_vector_layer_for_member(
    client: TestClient, db: Session, current_user: models.User
) -> None:
    """A vector layer is signed for a project member over its filter and limit."""
    project = create_project(db, owner_id=current_user.id)
    layer_id = create_vector_layer(db, project)

    response = client.get(API_URL, params={"layer_id": layer_id})

    assert response.status_code == status.HTTP_200_OK
    signature = response.json()["vector_layers"][layer_id]
    assert signature["secure"] == expected_tile_signature(
        signature["expires"], quote_plus(f"layer_id='{layer_id}'") + quote_plus("-1")
    )


def test_read_tile_signatures_requires_login_for_vector_layer(
    client: TestClient, db: Session
) -> None:
    """A vector layer asked for without a session gets 401."""
    layer_id = create_vector_layer(db, create_project(db))

    response = client.get(API_URL, params={"layer_id": layer_id})

    assert response.status_code == status.HTTP_401_UNAUTHORIZED


def test_read_tile_signatures_rejects_too_many_ids(
    client: TestClient, db: Session
) -> None:
    """More than 20 IDs in one request are refused."""
    response = client.get(
        API_URL,
        params={"data_product_id": [str(uuid.uuid4()) for _ in range(20)]}
        | {"layer_id": "abc"},
    )

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT


def test_read_tile_signatures_is_not_cacheable(client: TestClient, db: Session) -> None:
    """The response tells browsers and proxies not to store it."""
    sample = SampleDataProduct(db)
    make_public(db, sample)

    response = client.get(API_URL, params={"data_product_id": str(sample.obj.id)})

    assert response.headers["cache-control"] == "no-store"
