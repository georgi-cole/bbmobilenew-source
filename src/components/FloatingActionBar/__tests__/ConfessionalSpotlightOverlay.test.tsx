import { createRef } from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ConfessionalSpotlightOverlay from '../ConfessionalSpotlightOverlay';

const practice = vi.hoisted(() => ({ active: false }));
vi.mock('../../../onboarding/practiceDayRuntime', () => ({
  get isPracticeDayRuntime() {
    return practice.active;
  },
}));

vi.mock('framer-motion', async () => {
  const React = await import('react');

  const motion = new Proxy(
    {},
    {
      get: (_target, tag: string) =>
        ({ children, ...props }: React.HTMLAttributes<HTMLElement>) =>
          React.createElement(tag, props, children),
    },
  );

  return {
    motion,
    useReducedMotion: () => false,
  };
});

class ResizeObserverMock {
  observe() {}
  disconnect() {}
}

describe('ConfessionalSpotlightOverlay', () => {
  const originalResizeObserver = globalThis.ResizeObserver;
  const originalVisualViewport = window.visualViewport;

  beforeEach(() => {
    globalThis.ResizeObserver = ResizeObserverMock as unknown as typeof ResizeObserver;
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      value: {
        addEventListener: vi.fn(),
        offsetLeft: 0,
        offsetTop: 0,
        removeEventListener: vi.fn(),
      },
    });
  });

  afterEach(() => {
    practice.active = false;
    vi.restoreAllMocks();
    vi.useRealTimers();
    globalThis.ResizeObserver = originalResizeObserver;
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      value: originalVisualViewport,
    });
  });

  it('lets the practice coach own the highlight while completing the cue', () => {
    practice.active = true;
    vi.useFakeTimers();
    const targetRef = createRef<HTMLElement>();
    targetRef.current = document.createElement('button');
    const onComplete = vi.fn();

    render(
      <ConfessionalSpotlightOverlay
        active
        targetRef={targetRef}
        onComplete={onComplete}
        durationMs={100}
      />,
    );

    expect(screen.queryByTestId('confessional-spotlight')).toBeNull();
    act(() => vi.advanceTimersByTime(100));
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('anchors the spotlight to the measured target center with badge-inclusive radii', () => {
    const target = document.createElement('img');
    const targetRef = createRef<HTMLElement>();
    targetRef.current = target;
    target.getBoundingClientRect = () =>
      ({
        left: 100,
        top: 200,
        width: 18,
        height: 18,
        right: 118,
        bottom: 218,
      }) as DOMRect;

    render(<ConfessionalSpotlightOverlay active targetRef={targetRef} onComplete={() => {}} />);

    const overlay = screen.getByTestId('confessional-spotlight');
    const overlayLayer = overlay.querySelector('.confessional-spotlight__overlay') as HTMLElement;
    const haloLayer = overlay.querySelector('.confessional-spotlight__halo') as HTMLElement;
    const buttonGlowLayer = overlay.querySelector('.confessional-spotlight__button-glow') as HTMLElement;

    expect(overlayLayer.style.getPropertyValue('--confessional-spotlight-x')).toBe('109px');
    expect(overlayLayer.style.getPropertyValue('--confessional-spotlight-y')).toBe('209px');
    expect(overlayLayer.style.getPropertyValue('--confessional-spotlight-inner')).toBe('20px');
    expect(overlayLayer.style.getPropertyValue('--confessional-spotlight-outer')).toBe('30px');
    expect(haloLayer.style.left).toBe('76px');
    expect(haloLayer.style.top).toBe('176px');
    expect(haloLayer.style.width).toBe('66px');
    expect(haloLayer.style.height).toBe('66px');
    expect(buttonGlowLayer.style.left).toBe('77px');
    expect(buttonGlowLayer.style.top).toBe('177px');
    expect(buttonGlowLayer.style.width).toBe('64px');
    expect(buttonGlowLayer.style.height).toBe('64px');
  });

  it('re-measures the target on resize and keeps the spotlight bounded for larger targets', async () => {
    const target = document.createElement('img');
    const targetRef = createRef<HTMLElement>();
    targetRef.current = target;

    let rect = {
      left: 40,
      top: 60,
      width: 24,
      height: 24,
      right: 64,
      bottom: 84,
    };
    target.getBoundingClientRect = () => rect as DOMRect;

    render(<ConfessionalSpotlightOverlay active targetRef={targetRef} onComplete={() => {}} />);

    const overlay = screen.getByTestId('confessional-spotlight');
    const overlayLayer = overlay.querySelector('.confessional-spotlight__overlay') as HTMLElement;

    expect(overlayLayer.style.getPropertyValue('--confessional-spotlight-inner')).toBe('22px');
    expect(overlayLayer.style.getPropertyValue('--confessional-spotlight-outer')).toBe('32px');

    rect = {
      left: 180,
      top: 320,
      width: 24,
      height: 24,
      right: 204,
      bottom: 344,
    };

    act(() => {
      window.dispatchEvent(new Event('resize'));
    });

    await waitFor(() => {
      const updatedOverlayLayer = screen
        .getByTestId('confessional-spotlight')
        .querySelector('.confessional-spotlight__overlay') as HTMLElement;
      expect(updatedOverlayLayer.style.getPropertyValue('--confessional-spotlight-x')).toBe('192px');
      expect(updatedOverlayLayer.style.getPropertyValue('--confessional-spotlight-y')).toBe('332px');
    });
  });

  it('tracks target movement across animation frames without waiting for resize events', async () => {
    const target = document.createElement('button');
    const targetRef = createRef<HTMLElement>();
    targetRef.current = target;

    let rect = {
      left: 24,
      top: 40,
      width: 20,
      height: 20,
      right: 44,
      bottom: 60,
    };
    target.getBoundingClientRect = () => rect as DOMRect;

    const animationFrames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback: FrameRequestCallback) => {
      animationFrames.push(callback);
      return animationFrames.length;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});

    render(<ConfessionalSpotlightOverlay active targetRef={targetRef} onComplete={() => {}} />);

    rect = {
      left: 164,
      top: 210,
      width: 20,
      height: 20,
      right: 184,
      bottom: 230,
    };

    await act(async () => {
      const nextFrame = animationFrames.shift();
      nextFrame?.(16);
    });

    await waitFor(() => {
      const overlayLayer = screen
        .getByTestId('confessional-spotlight')
        .querySelector('.confessional-spotlight__overlay') as HTMLElement;
      expect(overlayLayer.style.getPropertyValue('--confessional-spotlight-x')).toBe('174px');
      expect(overlayLayer.style.getPropertyValue('--confessional-spotlight-y')).toBe('220px');
    });
  });

  it('accounts for visual viewport offsets when positioning the fixed overlay', () => {
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      value: {
        addEventListener: vi.fn(),
        offsetLeft: 14,
        offsetTop: 28,
        removeEventListener: vi.fn(),
      },
    });

    const target = document.createElement('button');
    const targetRef = createRef<HTMLElement>();
    targetRef.current = target;
    target.getBoundingClientRect = () =>
      ({
        left: 60,
        top: 80,
        width: 24,
        height: 24,
        right: 84,
        bottom: 104,
      }) as DOMRect;

    render(<ConfessionalSpotlightOverlay active targetRef={targetRef} onComplete={() => {}} />);

    const overlayLayer = screen
      .getByTestId('confessional-spotlight')
      .querySelector('.confessional-spotlight__overlay') as HTMLElement;

    expect(overlayLayer.style.getPropertyValue('--confessional-spotlight-x')).toBe('86px');
    expect(overlayLayer.style.getPropertyValue('--confessional-spotlight-y')).toBe('120px');
  });

  it('waits for the doubled spotlight duration before completing', () => {
    vi.useFakeTimers();

    const target = document.createElement('img');
    const targetRef = createRef<HTMLElement>();
    targetRef.current = target;
    target.getBoundingClientRect = () =>
      ({
        left: 100,
        top: 200,
        width: 18,
        height: 18,
        right: 118,
        bottom: 218,
      }) as DOMRect;

    const onComplete = vi.fn();
    render(<ConfessionalSpotlightOverlay active targetRef={targetRef} onComplete={onComplete} />);

    act(() => {
      vi.advanceTimersByTime(4399);
    });
    expect(onComplete).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(onComplete).toHaveBeenCalledTimes(1);
  });
});
