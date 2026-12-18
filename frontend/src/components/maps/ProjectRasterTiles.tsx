import { useLayoutEffect, useMemo } from 'react';
import { Layer, Source, useMap } from 'react-map-gl/maplibre';

import { DataProduct } from '../pages/workspace/projects/Project';
import {
  SingleBandSymbology,
  MultibandSymbology,
  useRasterSymbologyContext,
} from './RasterSymbologyContext';

import {
  getTitilerQueryParams,
  getTitilerTileSize,
  TITILER_TILE_SIZE,
} from './utils';
import { useMapLayerContext } from './MapLayersContext';
import { useMapContext } from './MapContext';
import { getSignedTileTemplate, rememberTileSignature } from './tileSignatures';

function constructRasterTileUrl(
  dataProduct: DataProduct,
  symbologySettings: SingleBandSymbology | MultibandSymbology | null,
  tileScale: number
): string {
  if (!symbologySettings) return '';

  // path to data product
  const cogUrl = dataProduct.filepath;

  // tile matrix set
  const tms = 'WebMercatorQuad';

  // parts of path for fetching tiles; WebP keeps transparency where pixels are
  // masked at a fraction of PNG's size
  const resourcePath = `/cog/tiles/${tms}/{z}/{x}/{y}.webp`;
  const queryParams = getTitilerQueryParams(
    cogUrl,
    dataProduct,
    symbologySettings
  );
  queryParams.append('tilesize', getTitilerTileSize(tileScale).toString());

  return getSignedTileTemplate(`${resourcePath}?${queryParams.toString()}`);
}

export default function ProjectRasterTiles({
  beforeLayerId = null,
  boundingBox = undefined,
  dataProduct,
}: {
  beforeLayerId?: string | null;
  boundingBox?: [number, number, number, number];
  dataProduct: DataProduct;
}) {
  const { current: map } = useMap();

  const { tileScale } = useMapContext();
  const {
    state: { layers },
  } = useMapLayerContext();

  const { state } = useRasterSymbologyContext();

  const { isLoaded, symbology } = state[dataProduct.id] || {};

  // Runs before MapLibre requests the first tiles of a new source
  useLayoutEffect(() => {
    if (dataProduct.signature) {
      rememberTileSignature(
        { kind: 'dataProduct', id: dataProduct.id },
        dataProduct.signature
      );
    }
  }, [dataProduct.id, dataProduct.signature]);

  // Published-project viewers too: the public data products they see come
  // with signatures, and the renewal endpoint signs those for anyone
  const tiles = useMemo(
    () => [constructRasterTileUrl(dataProduct, symbology, tileScale)],
    [dataProduct, symbology, tileScale]
  );

  // Calculate the beforeId for positioning the raster
  const calculatedBeforeId = useMemo(() => {
    if (!map) return undefined;

    // If beforeLayerId is explicitly provided, use it (e.g., for background rasters)
    if (beforeLayerId && map.getLayer(beforeLayerId)) {
      return beforeLayerId;
    }

    // Otherwise, find the first vector layer to position below all vectors
    const checkedLayers = layers.filter((layer) => layer.checked);

    if (checkedLayers.length === 0) return undefined;

    const orderedLayerIds = map.getLayersOrder();

    // Return the first checked layer that appears in the map's layer order
    // Also check for polygon border layers (they have -border suffix)
    for (const layerId of orderedLayerIds) {
      const matchedLayer = checkedLayers.find(
        (layer) =>
          layer.id === layerId ||
          (layer.type.toLowerCase() === 'polygon' &&
            `${layer.id}-border` === layerId)
      );
      if (matchedLayer) {
        return layerId; // Return the actual map layer ID, not the layer.id
      }
    }

    return undefined;
  }, [map, beforeLayerId, layers]);

  if (!symbology || !isLoaded || !map || !tiles) return null;

  return (
    <Source
      key={`${dataProduct.id}-source`}
      id={dataProduct.id}
      type="raster"
      tiles={tiles}
      maxzoom={24}
      minzoom={0}
      tileSize={TITILER_TILE_SIZE}
      {...(boundingBox ? { bounds: boundingBox } : {})}
    >
      <Layer
        key={`${dataProduct.id}-layer`}
        id={dataProduct.id}
        type="raster"
        source={dataProduct.id}
        paint={{
          'raster-opacity':
            symbology.opacity != null ? symbology.opacity / 100 : 1,
        }}
        beforeId={calculatedBeforeId}
      />
    </Source>
  );
}
