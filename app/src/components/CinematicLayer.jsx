import React from 'react';

const EFFECT_CLASS = Object.freeze({
  materialize: 'nx-cinematic--materialize',
  'energy-sweep': 'nx-cinematic--energy-sweep',
  'warp-in': 'nx-cinematic--warp-in',
  'orbit-reveal': 'nx-cinematic--orbit-reveal',
  'core-pulse': 'nx-cinematic--core-pulse',
});

/**
 * Reusable cinematic wrapper.
 * The effect belongs to the surface; child artwork remains independently replaceable.
 */
export function CinematicLayer({
  as: Element = 'div',
  effect = 'materialize',
  className = '',
  children,
  ...props
}) {
  const effectClass = EFFECT_CLASS[effect] ?? EFFECT_CLASS.materialize;
  return (
    <Element className={`nx-cinematic ${effectClass} ${className}`.trim()} {...props}>
      {children}
    </Element>
  );
}
