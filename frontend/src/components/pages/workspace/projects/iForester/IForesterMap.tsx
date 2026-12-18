import { useEffect, useMemo, useRef } from 'react';
import Map, {
  MapRef,
  NavigationControl,
  ScaleControl,
} from 'react-map-gl/maplibre';
import bbox from '@turf/bbox';
import { point } from '@turf/helpers';

import IForesterControl from './IForesterControl';
import { useIForesterControlContext } from './IForesterContext';
import { useProjectContext } from '../ProjectContext';
import { useMapApiKeys } from '../../../../maps/MapApiKeysContext';

import {
  getMapboxSatelliteBasemapStyle,
  getWorldImageryTopoBasemapStyle,
} from '../../../../maps/styles/basemapStyles';
import IForesterCluster from './IForesterCluster';
import { FeatureCollection } from 'geojson';

export function getUniqueValues(
  array: (number | string)[]
): (number | string)[] {
  return Array.from(new Set(array));
}

export default function IForesterMap() {
  const { mapboxAccessToken, maptilerApiKey } = useMapApiKeys();
  const { state, dispatch } = useIForesterControlContext();
  const { activeMarkerZoom, dbhMin, dbhMax, speciesSelection } = state;
  const { iforester } = useProjectContext();

  const mapRef = useRef<MapRef | null>(null);

  // Filter IForester data based on DBH and species selection
  const filteredLocations = useMemo(() => {
    if (!iforester || iforester.length === 0) return [];
    return iforester.filter(
      ({ dbh, species }) =>
        dbh >= dbhMin &&
        dbh <= dbhMax &&
        speciesSelection.includes(species.toLowerCase())
    );
  }, [dbhMin, dbhMax, iforester, speciesSelection]);

  // Create FeatureCollection of the filtered point locations
  const filteredLocationsGeoJSON: FeatureCollection = useMemo(() => {
    return {
      type: 'FeatureCollection',
      features: filteredLocations
        .filter(({ latitude, longitude }) => latitude && longitude)
        .map(({ id, latitude, longitude }) =>
          point([longitude, latitude], { id: id })
        ),
    };
  }, [filteredLocations]);

  // Zoom to extent of filtered locations
  useEffect(() => {
    if (mapRef.current && filteredLocationsGeoJSON.features.length > 0) {
      const bounds = bbox(filteredLocationsGeoJSON);
      mapRef.current.fitBounds([bounds[0], bounds[1], bounds[2], bounds[3]], {
        padding: 20,
        duration: 1000,
      });
    }
  }, [filteredLocationsGeoJSON]);

  // Set initial selected species
  useEffect(() => {
    if (iforester && iforester.length > 0 && speciesSelection.length === 0) {
      dispatch({
        type: 'SET_SPECIES_SELECTION',
        payload: getUniqueValues(
          iforester.map(({ species }) => species.toLowerCase())
        ) as string[],
      });
    }
  }, [dispatch, iforester, speciesSelection]);

  // Set initial DBH min and DBH max
  useEffect(() => {
    if (iforester && iforester.length > 0) {
      if (dbhMin === -1) {
        dispatch({
          type: 'SET_DBH_MIN',
          payload: Math.min(...iforester.map(({ dbh }) => dbh)),
        });
      }
      if (dbhMax === -1) {
        dispatch({
          type: 'SET_DBH_MAX',
          payload: Math.max(...iforester.map(({ dbh }) => dbh)),
        });
      }
    }
  }, [dbhMax, dbhMin, dispatch, iforester]);

  // Zoom to active marker when activeMarkerZoom changes
  useEffect(() => {
    if (mapRef.current && activeMarkerZoom) {
      const zoomMarker = filteredLocations.filter(
        ({ id }) => id === activeMarkerZoom
      );
      if (zoomMarker.length > 0) {
        mapRef.current.flyTo({
          center: [zoomMarker[0].longitude, zoomMarker[0].latitude],
          zoom: 18,
        });
        dispatch({ type: 'SET_ACTIVE_MARKER_ZOOM', payload: '' });
      }
    }
  }, [activeMarkerZoom, dispatch, filteredLocations]);

  const mapStyle = useMemo(() => {
    return mapboxAccessToken
      ? getMapboxSatelliteBasemapStyle(mapboxAccessToken)
      : getWorldImageryTopoBasemapStyle(maptilerApiKey);
  }, [mapboxAccessToken, maptilerApiKey]);

  return (
    <Map
      ref={mapRef}
      initialViewState={{
        longitude: -86.9138040788386,
        latitude: 40.428655143949925,
        zoom: 8,
      }}
      style={{
        width: '100%',
        height: '100%',
      }}
      mapboxAccessToken={mapboxAccessToken || undefined}
      mapStyle={mapStyle}
      maxZoom={25}
      reuseMaps={true}
    >
      {/* Cluster markers */}
      {filteredLocations && filteredLocations.length > 0 && (
        <IForesterCluster geojsonData={filteredLocationsGeoJSON} />
      )}

      {/* General controls */}
      <NavigationControl />
      <ScaleControl />

      {/* Filter control, after NavigationControl so it stacks below it */}
      <IForesterControl />
    </Map>
  );
}
