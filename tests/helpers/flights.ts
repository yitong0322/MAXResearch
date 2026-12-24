// React Flow whose flights arrive at once. Here no window has a size, so the way there cannot be worked out; what counts
// is where one gets to. At the top of a test file:
//   vi.mock('@xyflow/react', async (original) => (await import('<path>/helpers/flights')).arrivingAtOnce(await original()));
import { useMemo } from 'react';
import type * as Flow from '@xyflow/react';

/** How long each way would have taken; undefined when one was put there without a flight. */
export const flights: Array<number | undefined> = [];

/** While this is on, whoever sets out gets halfway and is still on the way. */
export const midway = { on: false };

export function arrivingAtOnce(actual: typeof Flow): typeof Flow {
  const useReactFlow = () => {
    const flow = actual.useReactFlow();
    return useMemo(() => {
      const setViewport: typeof flow.setViewport = (to, options) => {
        flights.push(options?.duration);
        const from = flow.getViewport();
        const half = (a: number, b: number) => (a + b) / 2;
        return flow.setViewport(midway.on && options?.duration ? { x: half(from.x, to.x), y: half(from.y, to.y), zoom: half(from.zoom, to.zoom) } : to);
      };
      return { ...flow, setViewport };
    }, [flow]);
  };
  return { ...actual, useReactFlow: useReactFlow as typeof actual.useReactFlow };
}
