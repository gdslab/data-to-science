import { useEffect, useState } from 'react';

import { useDebouncedCallback } from '../../../hooks';
import { DataProduct } from '../../../pages/workspace/projects/Project';
import {
  MultibandSymbology,
  useRasterSymbologyContext,
} from '../../RasterSymbologyContext';
import { SYMBOLOGY_INPUT_DELAY_MS, toSymbologyInputValue } from '../../utils';

export default function MultibandMeanStdDevInput({
  dataProduct,
}: {
  dataProduct: DataProduct;
}) {
  const { state, dispatch } = useRasterSymbologyContext();
  const symbology = state[dataProduct.id].symbology as MultibandSymbology;

  const value = symbology.meanStdDev;

  // The field keeps its own text while a typed value waits to be applied
  const [inputValue, setInputValue] = useState(() =>
    toSymbologyInputValue(value)
  );

  const applyValue = useDebouncedCallback((parsed: number) => {
    dispatch({
      type: 'SET_SYMBOLOGY',
      rasterId: dataProduct.id,
      payload: { ...symbology, meanStdDev: parsed },
    });
  }, SYMBOLOGY_INPUT_DELAY_MS);

  // Sync when the symbology changes outside this input (saved style loaded)
  // without disturbing partial input such as "1.". The new value also
  // replaces one still waiting to be applied.
  useEffect(() => {
    applyValue.cancel();
    setInputValue((prev) =>
      parseFloat(prev) === value ? prev : toSymbologyInputValue(value)
    );
  }, [value, applyValue]);

  const handleInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    setInputValue(event.target.value);

    const parsed = parseFloat(event.target.value);
    // With nothing new to apply, drop a waiting value: applied later, it
    // would overwrite what the user has typed since
    if (Number.isNaN(parsed) || parsed === value) {
      applyValue.cancel();
      return;
    }

    applyValue.call(parsed);
  };

  if (symbology.mode !== 'meanStdDev') return;

  return (
    <div className="w-1/2">
      <label className="block font-semibold pt-2 pb-1" htmlFor="meanStdDev">
        Mean +/- Std. Dev. &times;
      </label>
      <input
        className="focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-hidden border border-gray-400 rounded-sm py-1 px-4 block w-full appearance-none disabled:bg-gray-200 disabled:cursor-not-allowed"
        type="number"
        id="meanStdDev"
        name="meanStdDev"
        min={0}
        max={100}
        step={0.1}
        value={inputValue}
        disabled={symbology.mode !== 'meanStdDev'}
        onChange={handleInputChange}
        onBlur={applyValue.flush}
      />
    </div>
  );
}
