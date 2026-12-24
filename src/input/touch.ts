/** A phone or tablet: fingers, and no mouse. */
export const isTouch = typeof matchMedia === 'function' && matchMedia('(hover: none) and (pointer: coarse)').matches;
