import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useControl } from 'react-map-gl/maplibre';
import { FaFilter } from 'react-icons/fa6';

import FilterOptions from './FilterOptions';

/**
 * A toggle button in the map's top-right control stack, styled to match the
 * native 29×29 px maplibre control buttons above it. It opens and closes the
 * filter panel to its left, and highlights blue while the panel is open.
 */
function IForesterControl() {
  const [isExpanded, setIsExpanded] = useState(false);

  // Create the maplibre ctrl DOM container once and register it as a control
  const container = useMemo(() => {
    const el = document.createElement('div');
    el.className = 'maplibregl-ctrl';
    return el;
  }, []);

  useControl(
    () => ({
      onAdd: () => container,
      onRemove: () => container.remove(),
    }),
    { position: 'top-right' }
  );

  // The ctrl group draws the button's box; the panel sits beside it, outside
  return createPortal(
    <div className="relative">
      <div className="maplibregl-ctrl-group">
        <button
          type="button"
          title="Filters"
          aria-label={isExpanded ? 'Hide filters' : 'Show filters'}
          aria-expanded={isExpanded}
          onClick={() => setIsExpanded(!isExpanded)}
          style={{
            width: 29,
            height: 29,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            // Rounded like the group instead of clipped by it, so MapLibre's
            // focus ring (an outer box-shadow) stays visible
            borderRadius: 'inherit',
            backgroundColor: isExpanded ? 'var(--color-accent2)' : undefined,
            color: isExpanded ? '#ffffff' : '#333333',
          }}
          className="border-0 outline-none transition-colors"
        >
          <FaFilter className="w-3.5 h-3.5" />
        </button>
      </div>
      {isExpanded && (
        <div className="absolute top-0 right-full mr-2.5 bg-white rounded-sm ring-2 ring-black/10">
          <FilterOptions />
        </div>
      )}
    </div>,
    container
  );
}

export default IForesterControl;
