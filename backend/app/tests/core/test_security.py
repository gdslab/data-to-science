import base64
import json
import secrets
import warnings
from datetime import datetime, timedelta, timezone
from typing import Any
from uuid import uuid4

import jwt
import pytest
from fastapi import HTTPException

from app.core.config import settings
from app.core.security import (
    ALGORITHM,
    check_token_expired,
    create_access_token,
    decode_token,
    sign_map_tile_payload,
    validate_token_and_get_payload,
)
from app.models.single_use_token import SingleUseToken
from app.tests.utils.utils import expected_tile_signature


def _b64url_json(data: dict[str, Any]) -> str:
    """Encode a JWT header or claims segment."""
    raw = json.dumps(data, separators=(",", ":")).encode()
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def _access_claims() -> dict[str, Any]:
    """Claims of an unexpired access token for a random user."""
    expire = datetime.now(timezone.utc) + timedelta(minutes=5)
    return {"exp": int(expire.timestamp()), "sub": str(uuid4()), "type": "access"}


def _forged_access_token(kind: str) -> str:
    """Build an access token that must not pass verification."""
    claims = _access_claims()
    if kind == "wrong_key":
        return jwt.encode(claims, secrets.token_urlsafe(32), algorithm=ALGORITHM)
    if kind == "other_hmac_algorithm":
        # Right secret, algorithm outside the allowed list. HS512 wants a 64-byte
        # key, so PyJWT warns about the shorter SECRET_KEY; that is not under test.
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", jwt.InsecureKeyLengthWarning)
            return jwt.encode(claims, settings.SECRET_KEY, algorithm="HS512")
    if kind == "alg_none":
        return f"{_b64url_json({'alg': 'none', 'typ': 'JWT'})}.{_b64url_json(claims)}."
    if kind == "tampered_claims":
        header, _, signature = create_access_token(subject=uuid4()).split(".")
        return f"{header}.{_b64url_json(claims)}.{signature}"
    if kind == "not_a_jwt":
        return "not-a-jwt"
    raise ValueError(kind)


def test_check_token_expired_returns_true_for_old_token() -> None:
    """Token created 90 minutes ago should be expired with a 60-minute limit."""
    token = SingleUseToken()
    token.created_at = datetime.now(timezone.utc) - timedelta(minutes=90)
    assert check_token_expired(token, minutes=60) is True


def test_check_token_expired_returns_false_for_fresh_token() -> None:
    """Token created 5 minutes ago should not be expired with a 60-minute limit."""
    token = SingleUseToken()
    token.created_at = datetime.now(timezone.utc) - timedelta(minutes=5)
    assert check_token_expired(token, minutes=60) is False


def test_sign_map_tile_payload_matches_varnish_hmac(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Signature is the hex HMAC of the expiry prepended to the payload."""
    monkeypatch.setattr("app.core.security.time.time", lambda: 1_700_000_000)

    signature, expires = sign_map_tile_payload("some-payload")

    assert expires == 1_700_000_000 + 600
    assert signature == expected_tile_signature(expires, "some-payload")


def test_sign_map_tile_payload_accepts_custom_expiration(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Expiration argument offsets the returned timestamp."""
    monkeypatch.setattr("app.core.security.time.time", lambda: 1_700_000_000)

    _, expires = sign_map_tile_payload("some-payload", expiration=30)

    assert expires == 1_700_000_000 + 30


def test_access_token_round_trip() -> None:
    """An access token decodes to its subject, type and an integer expiry."""
    user_id = uuid4()

    payload = decode_token(create_access_token(subject=user_id))

    assert payload["sub"] == str(user_id)
    assert payload["type"] == "access"
    assert isinstance(payload["exp"], int)


def test_validate_token_reports_expired_access_token() -> None:
    """An expired but correctly signed access token is reported as expired."""
    token = create_access_token(
        subject=uuid4(), expire=datetime.now(timezone.utc) - timedelta(minutes=1)
    )

    with pytest.raises(HTTPException) as exc_info:
        validate_token_and_get_payload(token, "access")

    assert exc_info.value.status_code == 401
    assert exc_info.value.detail == "Access token expired"


@pytest.mark.parametrize(
    "kind",
    ["wrong_key", "other_hmac_algorithm", "alg_none", "tampered_claims", "not_a_jwt"],
)
def test_validate_token_rejects_forged_access_token(kind: str) -> None:
    """Tokens not signed with SECRET_KEY under HS256 are rejected as invalid."""
    with pytest.raises(HTTPException) as exc_info:
        validate_token_and_get_payload(_forged_access_token(kind), "access")

    assert exc_info.value.status_code == 401
    assert exc_info.value.detail == "Invalid access token"


def test_decode_token_without_expiry_check_still_verifies_signature() -> None:
    """verify_exp=False accepts an expired token but not one with a bad signature."""
    user_id = uuid4()
    expired = create_access_token(
        subject=user_id, expire=datetime.now(timezone.utc) - timedelta(minutes=1)
    )

    assert decode_token(expired, verify_exp=False)["sub"] == str(user_id)
    with pytest.raises(jwt.InvalidSignatureError):
        decode_token(_forged_access_token("wrong_key"), verify_exp=False)


def test_refresh_token_issued_ahead_of_server_clock_is_accepted() -> None:
    """A refresh token whose iat is ahead of this clock still decodes and validates."""
    now = datetime.now(timezone.utc)
    claims = {
        "sub": str(uuid4()),
        "jti": str(uuid4()),
        "type": "refresh",
        "iat": now + timedelta(minutes=1),
        "exp": now + timedelta(days=1),
    }
    token = jwt.encode(claims, settings.SECRET_KEY, algorithm=ALGORITHM)

    assert decode_token(token)["jti"] == claims["jti"]
    assert decode_token(token, verify_exp=False)["jti"] == claims["jti"]
    assert validate_token_and_get_payload(token, "refresh")["jti"] == claims["jti"]
