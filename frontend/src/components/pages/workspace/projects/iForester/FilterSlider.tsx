import Slider from '@mui/material/Slider';

type FilterSlider = {
  name: string;
  label: string;
  minThumb: number;
  maxThumb: number;
  unit: string;
  step: number;
  formatValue?: (value: number) => string;
  updateMinThumb: (value: number) => void;
  updateMaxThumb: (value: number) => void;
  values: number[];
};

function getDecimalPlaces(step: number): number {
  const [, decimals = ''] = step.toString().split('.');
  return decimals.length;
}

// Rounded to 6 places so float noise (0.3 / 0.1 is 2.9999999999999996)
// doesn't move a value that is on the grid to another step
function countSteps(value: number, step: number): number {
  return Number((value / step).toFixed(6));
}

function snapToStep(
  value: number,
  step: number,
  round: (steps: number) => number
): number {
  const snapped = round(countSteps(value, step)) * step;
  return Number(snapped.toFixed(getDecimalPlaces(step)));
}

const MAX_TICKS = 6;

// Round numbers 1, 2 or 5 × 10^k apart, at most MAX_TICKS of them, so the
// labels are evenly spaced and cannot overlap on the short slider
function getTickValues(min: number, max: number, step: number): number[] {
  if (max <= min) return [min];
  const magnitude = 10 ** Math.floor(Math.log10((max - min) / MAX_TICKS));
  let ticks: number[] = [];
  // 10 × magnitude always fits: it splits the range into fewer than MAX_TICKS
  for (const multiple of [1, 2, 5, 10]) {
    const interval = Math.max(multiple * magnitude, step);
    const last = Math.floor(countSteps(max, interval));
    ticks = [];
    for (let i = Math.ceil(countSteps(min, interval)); i <= last; i++) {
      ticks.push(Number((i * interval).toFixed(6)));
    }
    if (ticks.length <= MAX_TICKS) break;
  }
  return ticks;
}

export default function FilterSlider({
  name,
  label,
  minThumb,
  maxThumb,
  unit,
  step,
  formatValue = String,
  updateMinThumb,
  updateMaxThumb,
  values,
}: FilterSlider) {
  function valuetext(value: number) {
    return `${formatValue(value)} ${unit}`;
  }

  // Snap bounds outward to the step so the end values stay selectable
  const min = snapToStep(Math.min(...values), step, Math.floor);
  const max = snapToStep(Math.max(...values), step, Math.ceil);

  const marks = getTickValues(min, max, step).map((v) => ({
    label: `${v} ${unit}`,
    value: v,
  }));

  return (
    <div className="flex justify-center h-52 p-2.5">
      <Slider
        id={name}
        getAriaLabel={() => label}
        orientation="vertical"
        getAriaValueText={valuetext}
        marks={marks}
        min={min}
        max={max}
        step={step}
        valueLabelDisplay="on"
        valueLabelFormat={formatValue}
        // The thumbs start at the raw extremes; snapping them outward like the
        // bounds puts them at the ends, with labels that match the trees shown
        value={[
          snapToStep(minThumb, step, Math.floor),
          snapToStep(maxThumb, step, Math.ceil),
        ]}
        onChange={(_, newValues) => {
          updateMinThumb(newValues[0]);
          updateMaxThumb(newValues[1]);
        }}
        sx={{
          '& .MuiSlider-thumb': {
            width: '14px',
            height: '4px',
            backgroundColor: 'white',
            border: '1px solid #ABABAB',
            borderRadius: '6px',
          },
          '& .MuiSlider-markLabel': {
            fontSize: '10px',
            // Tailwind slate-500: 4.76:1 on the white panel, above WCAG AA's 4.5:1
            color: '#64748B',
            left: '30px',
          },
          '& .MuiSlider-valueLabel': {
            backgroundColor: 'rgba(0,0,0,0)',
            color: 'black',
            fontSize: '12px',
            right: '10px',
          },
          '& .MuiSlider-track': {
            width: '6px',
            color: '#3471FF',
          },
          '& .MuiSlider-rail': {
            width: '4px',
            color: '#CECECE',
          },
        }}
      />
    </div>
  );
}
