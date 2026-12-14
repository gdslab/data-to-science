import { MapIcon, ScaleIcon } from '@heroicons/react/24/outline';

import Checkbox from '../Checkbox';
import { useMapContext } from './MapContext';
import { DEFAULT_TILE_SCALE, getTitilerTileSize } from './utils';

const defaultTileSize = getTitilerTileSize(DEFAULT_TILE_SCALE);
const increasedTileSize = getTitilerTileSize(DEFAULT_TILE_SCALE * 2);

function classNames(...classes: string[]) {
  return classes.filter(Boolean).join(' ');
}

export default function MapToolbar() {
  const {
    activeMapTool,
    activeDataProductDispatch,
    activeMapToolDispatch,
    tileScale,
    tileScaleDispatch,
  } = useMapContext();
  return (
    <fieldset className="border border-solid border-slate-300 p-1.5">
      <legend>Map Tools</legend>
      <div className="flex items-end justify-start gap-1.5">
        <div
          className={classNames(
            activeMapTool === 'map' ? 'bg-accent2' : '',
            'h-11 w-11 md:h-8 md:w-8 flex items-center justify-center cursor-pointer shadow-xs hover:shadow-xl rounded-sm border-2 border-solid border-slate-500 p-1.5'
          )}
          onClick={() => {
            activeDataProductDispatch({ type: 'clear', payload: null });
            activeMapToolDispatch({ type: 'set', payload: 'map' });
          }}
        >
          <MapIcon className="h-5 w-5 md:h-4 md:w-4" />
          <span className="sr-only">Map Tool</span>
        </div>
        <div
          className={classNames(
            activeMapTool === 'compare' ? 'bg-accent2' : '',
            'h-11 w-11 md:h-8 md:w-8 flex items-center justify-center cursor-pointer shadow-xs hover:shadow-xl rounded-sm border-2 border-solid border-slate-500 p-1.5'
          )}
          onClick={() => {
            activeDataProductDispatch({ type: 'clear', payload: null });
            activeMapToolDispatch({ type: 'set', payload: 'compare' });
          }}
        >
          <ScaleIcon className="h-5 w-5 md:h-4 md:w-4" />
          <span className="sr-only">Compare Tool</span>
        </div>
        <div className="mt-4">
          <Checkbox
            id="scale-checkbox"
            name="scale"
            checked={tileScale === DEFAULT_TILE_SCALE * 2}
            onChange={(e) => {
              tileScaleDispatch({
                type: 'set',
                payload: e.currentTarget.checked
                  ? DEFAULT_TILE_SCALE * 2
                  : DEFAULT_TILE_SCALE,
              });
            }}
          />
          <label
            htmlFor="scale-checkbox"
            className="ms-2 text-sm font-medium text-gray-900"
            title={`Increases tile resolution from ${defaultTileSize}x${defaultTileSize} to ${increasedTileSize}x${increasedTileSize}`}
          >
            Increase tile resolution
          </label>
        </div>
      </div>
    </fieldset>
  );
}
