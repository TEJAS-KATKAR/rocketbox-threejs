import { useEffect, useRef, useState } from 'react';
import type { AvatarRow } from './avatars';
import { ViewerEngine } from './viewer-engine';

declare global {
  interface Window {
    /** For the headless checks: GPU memory, the avatar shown, the clip playing. */
    rocketboxExample?: Pick<ViewerEngine, 'memory' | 'current' | 'animation' | 'morph'>;
  }
}

interface Props {
  row: AvatarRow | null;
  prev: AvatarRow | null;
  next: AvatarRow | null;
  error: string | null;
  onEngine: (engine: ViewerEngine | null) => void;
  onRetry: () => void;
  onStep: (step: -1 | 1) => void;
}

interface FocusStop {
  disabled?: boolean;
  focus: () => void;
}

/**
 * Pressing Retry removes the error line, and the Retry button with it, while
 * the load runs. The focus must not fall back to the page: it goes to the Next
 * button, one Tab before Retry, so that a retry that fails again is one Tab
 * away, or to the 3D view when there is no next avatar.
 */
export function focusAfterRetry(next: FocusStop | null, canvas: FocusStop | null) {
  (next && !next.disabled ? next : canvas)?.focus();
}

/**
 * The 3D stage: the canvas the engine draws on, previous / next buttons, the
 * loading bar and the error line. The engine is made once and freed on unmount.
 */
export function AvatarViewer({ row, prev, next, error, onEngine, onRetry, onStep }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const [progress, setProgress] = useState<number | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const shot = new URLSearchParams(location.search).has('shot');
    const engine = new ViewerEngine(canvas, setProgress, shot);
    window.rocketboxExample = engine;
    onEngine(engine);
    return () => {
      onEngine(null);
      if (window.rocketboxExample === engine) delete window.rocketboxExample;
      engine.dispose();
    };
  }, [onEngine]);

  const pct = progress === null ? 0 : Math.round(Math.min(1, Math.max(0, progress)) * 100);

  return (
    <div className="stage">
      <canvas
        ref={canvasRef}
        className="stage-canvas"
        tabIndex={0}
        aria-label={`3D view of ${row?.name ?? 'the avatar'}. Drag to orbit, pinch or scroll to zoom, left and right arrows for the previous and next avatar.`}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
          e.preventDefault();
          onStep(e.key === 'ArrowLeft' ? -1 : 1);
        }}
      />
      <div className="stage-bar">
        <div className="stage-nav">
          <button
            type="button"
            className="btn btn-glass btn-icon"
            id="prev"
            disabled={!prev}
            aria-label={prev ? `Previous avatar: ${prev.name}` : 'Previous avatar'}
            title={prev?.name}
            onClick={() => onStep(-1)}
          >
            <span aria-hidden="true">‹</span>
          </button>
          <button
            ref={nextRef}
            type="button"
            className="btn btn-glass btn-icon"
            id="next"
            disabled={!next}
            aria-label={next ? `Next avatar: ${next.name}` : 'Next avatar'}
            title={next?.name}
            onClick={() => onStep(1)}
          >
            <span aria-hidden="true">›</span>
          </button>
        </div>
      </div>
      {progress !== null && (
        <div className="loading">
          <div
            className="progress"
            role="progressbar"
            aria-label={`Loading ${row?.name ?? 'avatar'}`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pct}
          >
            <span style={{ width: `${pct}%` }} />
          </div>
          <p>{pct > 0 ? `Loading… ${pct}%` : 'Loading…'}</p>
        </div>
      )}
      {error && (
        <div className="error">
          <span role="alert">{error}</span>
          <button
            type="button"
            className="btn btn-small"
            onClick={() => {
              focusAfterRetry(nextRef.current, canvasRef.current);
              onRetry();
            }}
          >
            Retry
          </button>
        </div>
      )}
    </div>
  );
}
