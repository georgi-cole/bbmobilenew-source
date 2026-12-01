import { useEffect, useLayoutEffect, useMemo, useState, type CSSProperties, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { motion, useReducedMotion } from 'framer-motion';
import { isPracticeDayRuntime } from '../../onboarding/practiceDayRuntime';

const SPOTLIGHT_TOTAL_DURATION_MS = 4400;
const SPOTLIGHT_REDUCED_DURATION_MS = 2800;
const SPOTLIGHT_CLEAR_RADIUS_MIN_PX = 20;
const SPOTLIGHT_CLEAR_RADIUS_MAX_PX = 26;
const SPOTLIGHT_CLEAR_RADIUS_PADDING_PX = 10;
const SPOTLIGHT_FEATHER_OFFSET_PX = 10;
const SPOTLIGHT_FEATHER_RADIUS_MAX_PX = 36;
const SPOTLIGHT_HALO_PADDING_PX = 3;
const SPOTLIGHT_GLOW_PADDING_PX = 12;

type SpotlightRect = {
  left: number;
  top: number;
  width: number;
  height: number;
};

type ConfessionalSpotlightOverlayProps = {
  active: boolean;
  targetRef: RefObject<HTMLElement | null>;
  onComplete: () => void;
  durationMs?: number;
};

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

function areSpotlightRectsEqual(previousRect: SpotlightRect | null, nextRect: SpotlightRect | null) {
  return (
    previousRect?.left === nextRect?.left &&
    previousRect?.top === nextRect?.top &&
    previousRect?.width === nextRect?.width &&
    previousRect?.height === nextRect?.height
  );
}

function measureSpotlightRect(element: HTMLElement): SpotlightRect {
  const rect = element.getBoundingClientRect();
  const viewportOffsetLeft = window.visualViewport?.offsetLeft ?? 0;
  const viewportOffsetTop = window.visualViewport?.offsetTop ?? 0;

  return {
    left: rect.left + viewportOffsetLeft,
    top: rect.top + viewportOffsetTop,
    width: rect.width,
    height: rect.height,
  };
}

export default function ConfessionalSpotlightOverlay({
  active,
  targetRef,
  onComplete,
  durationMs,
}: ConfessionalSpotlightOverlayProps) {
  const prefersReducedMotion = useReducedMotion();
  const spotlightDuration = durationMs ?? (
    prefersReducedMotion ? SPOTLIGHT_REDUCED_DURATION_MS : SPOTLIGHT_TOTAL_DURATION_MS
  );
  const [targetRect, setTargetRect] = useState<SpotlightRect | null>(null);
  const showSpotlight = active && !isPracticeDayRuntime;

  useLayoutEffect(() => {
    if (!showSpotlight) return;

    let animationFrameId = 0;

    const updateTargetRect = () => {
      const element = targetRef.current;
      if (!element) {
        setTargetRect((previousRect) => (previousRect === null ? previousRect : null));
        return;
      }

      const rect = measureSpotlightRect(element);
      setTargetRect((previousRect) => {
        if (areSpotlightRectsEqual(previousRect, rect)) {
          return previousRect;
        }
        return rect;
      });

      animationFrameId = window.requestAnimationFrame(updateTargetRect);
    };

    updateTargetRect();
    window.addEventListener('resize', updateTargetRect);
    window.addEventListener('orientationchange', updateTargetRect);
    window.addEventListener('scroll', updateTargetRect, true);
    window.visualViewport?.addEventListener('resize', updateTargetRect);
    window.visualViewport?.addEventListener('scroll', updateTargetRect);
    const observedElement = targetRef.current;
    const resizeObserver =
      observedElement && typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(updateTargetRect)
        : null;
    if (observedElement) {
      resizeObserver?.observe(observedElement);
    }
    return () => {
      window.cancelAnimationFrame(animationFrameId);
      window.removeEventListener('resize', updateTargetRect);
      window.removeEventListener('orientationchange', updateTargetRect);
      window.removeEventListener('scroll', updateTargetRect, true);
      window.visualViewport?.removeEventListener('resize', updateTargetRect);
      window.visualViewport?.removeEventListener('scroll', updateTargetRect);
      resizeObserver?.disconnect();
    };
  }, [showSpotlight, targetRef]);

  useEffect(() => {
    if (!active) return;
    const timer = window.setTimeout(onComplete, spotlightDuration);
    return () => window.clearTimeout(timer);
  }, [active, onComplete, spotlightDuration]);

  const overlayMetrics = useMemo(() => {
    if (!targetRect) return null;
    const centerX = targetRect.left + targetRect.width / 2;
    const centerY = targetRect.top + targetRect.height / 2;
    const targetRadius = Math.max(targetRect.width, targetRect.height) / 2;
    const emphasisRadius = clamp(
      targetRadius + SPOTLIGHT_CLEAR_RADIUS_PADDING_PX,
      SPOTLIGHT_CLEAR_RADIUS_MIN_PX,
      SPOTLIGHT_CLEAR_RADIUS_MAX_PX,
    );
    const featherRadius = Math.min(
      emphasisRadius + SPOTLIGHT_FEATHER_OFFSET_PX,
      SPOTLIGHT_FEATHER_RADIUS_MAX_PX,
    );
    const haloSize = (featherRadius + SPOTLIGHT_HALO_PADDING_PX) * 2;
    const glowSize = (emphasisRadius + SPOTLIGHT_GLOW_PADDING_PX) * 2;
    return {
      centerX,
      centerY,
      emphasisRadius,
      featherRadius,
      haloSize,
      glowSize,
    };
  }, [targetRect]);

  if (!showSpotlight || overlayMetrics === null || typeof document === 'undefined') {
    return null;
  }

  const overlayStyle = {
    '--confessional-spotlight-x': `${overlayMetrics.centerX}px`,
    '--confessional-spotlight-y': `${overlayMetrics.centerY}px`,
    '--confessional-spotlight-inner': `${overlayMetrics.emphasisRadius}px`,
    '--confessional-spotlight-outer': `${overlayMetrics.featherRadius}px`,
  } as CSSProperties;

  const glowStyle = {
    left: overlayMetrics.centerX - overlayMetrics.haloSize / 2,
    top: overlayMetrics.centerY - overlayMetrics.haloSize / 2,
    width: overlayMetrics.haloSize,
    height: overlayMetrics.haloSize,
  } as CSSProperties;

  const buttonGlowStyle = {
    left: overlayMetrics.centerX - overlayMetrics.glowSize / 2,
    top: overlayMetrics.centerY - overlayMetrics.glowSize / 2,
    width: overlayMetrics.glowSize,
    height: overlayMetrics.glowSize,
  } as CSSProperties;

  const totalDurationSeconds = spotlightDuration / 1000;

  return createPortal(
    <div
      className="confessional-spotlight"
      aria-hidden="true"
      data-testid="confessional-spotlight"
    >
      <motion.div
        className="confessional-spotlight__overlay"
        style={overlayStyle}
        initial={{ opacity: 0 }}
        animate={{ opacity: prefersReducedMotion ? 1 : [0, 1, 1, 0] }}
        transition={{
          duration: totalDurationSeconds,
          times: prefersReducedMotion ? undefined : [0, 0.12, 0.82, 1],
          ease: 'easeOut',
        }}
      />
      <motion.div
        className="confessional-spotlight__halo"
        style={glowStyle}
        initial={{ opacity: 0, scale: 0.6 }}
        animate={
          prefersReducedMotion
            ? { opacity: 0.8, scale: 1 }
            : {
                opacity: [0, 0.96, 0.84, 0],
                scale: [0.6, 1, 1.02, 0.98],
              }
        }
        transition={{
          duration: totalDurationSeconds,
          times: prefersReducedMotion ? undefined : [0, 0.16, 0.8, 1],
          ease: 'easeOut',
        }}
      />
      {!prefersReducedMotion && (
        <motion.div
          className="confessional-spotlight__button-glow"
          style={buttonGlowStyle}
          initial={{ opacity: 0, scale: 0.84 }}
          animate={{
            opacity: [0, 0.66, 0.22, 0.46, 0],
            scale: [0.9, 1.04, 0.98, 1.02, 1],
          }}
          transition={{
            duration: totalDurationSeconds * 0.82,
            times: [0, 0.18, 0.46, 0.72, 1],
            ease: 'easeOut',
          }}
        />
      )}
    </div>,
    document.body,
  );
}
