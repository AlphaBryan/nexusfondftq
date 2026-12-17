'use client';
import { useEffect, useRef } from 'react';
import { createKnightDragon } from './engine.js';

/** Transparent, looping knight vs dragon battle. Props are documented in index.d.ts. */
export function KnightDragonAnimation({
  width = '100%',
  height = 'auto',
  speed = 1,
  playing = true,
  loop = true,
  reducedMotion = 'still',
  assets,
  label = 'A knight in silver armour fights a red dragon',
  className,
  style,
  controllerRef,
  onReady,
  onLoop,
  onComplete,
  onError,
}) {
  const canvas = useRef(null);
  const api = useRef(null);
  const events = useRef({});
  events.current = { onReady, onLoop, onComplete, onError };

  useEffect(() => {
    const scene = createKnightDragon(canvas.current, {
      speed, playing, loop, reducedMotion, assets,
      onReady: () => events.current.onReady?.(scene),
      onLoop: () => events.current.onLoop?.(),
      onComplete: () => events.current.onComplete?.(),
      onError: (err) => (events.current.onError ? events.current.onError(err) : console.error(err)),
    });
    api.current = scene;
    const expose = (value) => {
      if (typeof controllerRef === 'function') controllerRef(value);
      else if (controllerRef) controllerRef.current = value;
    };
    expose(scene);
    return () => { scene.destroy(); api.current = null; expose(null); };
    // Only a new asset location needs a new scene; the rest is updated below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assets]);

  useEffect(() => {
    api.current?.update({ speed, playing, loop, reducedMotion });
  }, [speed, playing, loop, reducedMotion]);

  return (
    <canvas
      ref={canvas}
      width={416}
      height={222}
      role="img"
      aria-label={label}
      className={className}
      style={{
        display: 'block', width, height, maxWidth: '100%', aspectRatio: '416 / 222', objectFit: 'contain',
        background: 'transparent', pointerEvents: 'none', imageRendering: 'pixelated', ...style,
      }}
    />
  );
}

export default KnightDragonAnimation;
