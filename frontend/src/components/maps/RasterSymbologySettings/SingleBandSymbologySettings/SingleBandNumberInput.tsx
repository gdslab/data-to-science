import { useEffect, useState } from 'react';

import { useDebouncedCallback } from '../../../hooks';
import { DataProduct } from '../../../pages/workspace/projects/Project';
import {
  SingleBandSymbology,
  useRasterSymbologyContext,
} from '../../RasterSymbologyContext';
import { SYMBOLOGY_INPUT_DELAY_MS, toSymbologyInputValue } from '../../utils';

export default function SingleBandNumberInput({
  name,
  dataProduct,
  disabled = false,
}: {
  name: 'min' | 'max' | 'userMin' | 'userMax' | 'meanStdDev';
  dataProduct: DataProduct;
  disabled?: boolean;
}) {
  const { state, dispatch } = useRasterSymbologyContext();

  const symbology = state[dataProduct.id].symbology as SingleBandSymbology;

  const isMeanStdDev = name === 'meanStdDev';
  const value = symbology[name];

  const [inputValue, setInputValue] = useState(() =>
    toSymbologyInputValue(value)
  );

  const applyValue = useDebouncedCallback((parsed: number) => {
    dispatch({
      type: 'SET_SYMBOLOGY',
      rasterId: dataProduct.id,
      payload: { ...symbology, [name]: parsed },
    });
  }, SYMBOLOGY_INPUT_DELAY_MS);

  // Sync when the symbology changes outside this input (mode switch, saved
  // style loaded) without disturbing partial input such as "-" or "5.". The
  // new value also replaces one still waiting to be applied.
  useEffect(() => {
    applyValue.cancel();
    setInputValue((prev) =>
      parseFloat(prev) === value ? prev : toSymbologyInputValue(value)
    );
  }, [value, applyValue]);

  const step: number = isMeanStdDev
    ? 0.1
    : dataProduct.stac_properties.raster[0].data_type === 'uint8'
    ? 1
    : 0.001;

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

  const labelName = ['min', 'userMin'].includes(name)
    ? 'Min'
    : ['max', 'userMax'].includes(name)
    ? 'Max'
    : 'Mean +/- Std. Dev. × ';

  return (
    <div className="grow">
      <label className="block font-semibold pt-2 pb-1" htmlFor={name}>
        {labelName}
      </label>
      <input
        className="focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-hidden border border-gray-400 rounded-sm py-1 px-4 block w-full appearance-none disabled:bg-gray-200 disabled:cursor-not-allowed"
        type="number"
        id={name}
        name={name}
        min={isMeanStdDev ? 0 : undefined}
        max={isMeanStdDev ? 100 : undefined}
        step={step}
        value={inputValue}
        onChange={handleInputChange}
        onBlur={applyValue.flush}
        disabled={disabled}
      />
    </div>
  );
}
