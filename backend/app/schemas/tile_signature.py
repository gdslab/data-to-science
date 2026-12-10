from uuid import UUID

from pydantic import BaseModel

from app.schemas.data_product import DataProductSignature


class TileSignatures(BaseModel):
    """Current tile signatures, keyed by data product ID and vector layer ID."""

    data_products: dict[UUID, DataProductSignature] = {}
    vector_layers: dict[str, DataProductSignature] = {}
