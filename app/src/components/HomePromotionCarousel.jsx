import { useCallback, useEffect, useRef, useState } from 'react';

const PROMOTION_CARD_COUNT = 5;
const PROMOTION_INTERVAL_MS = 5200;
const TRANSITION_MS = 760;

export function HomePromotionCarousel({ reducedMotion = false }) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [transitionKey, setTransitionKey] = useState(0);
  const [isDissolving, setIsDissolving] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const finishTimer = useRef(null);
  const touchStartX = useRef(null);

  const changeCard = useCallback((nextIndex) => {
    const normalizedIndex = (nextIndex + PROMOTION_CARD_COUNT) % PROMOTION_CARD_COUNT;
    if (normalizedIndex === activeIndex || isDissolving) return;

    if (finishTimer.current) window.clearTimeout(finishTimer.current);
    if (reducedMotion) {
      setActiveIndex(normalizedIndex);
      setTransitionKey((value) => value + 1);
      return;
    }

    setIsDissolving(true);
    setTransitionKey((value) => value + 1);
    finishTimer.current = window.setTimeout(() => {
      setActiveIndex(normalizedIndex);
      setIsDissolving(false);
      finishTimer.current = null;
    }, TRANSITION_MS);
  }, [activeIndex, isDissolving, reducedMotion]);

  useEffect(() => {
    if (reducedMotion || isPaused || isDissolving) return undefined;
    const intervalId = window.setInterval(() => {
      setActiveIndex((current) => (current + 1) % PROMOTION_CARD_COUNT);
      setTransitionKey((value) => value + 1);
    }, PROMOTION_INTERVAL_MS);
    return () => window.clearInterval(intervalId);
  }, [reducedMotion, isPaused, isDissolving]);

  useEffect(() => () => {
    if (finishTimer.current) window.clearTimeout(finishTimer.current);
  }, []);

  const handleTouchStart = (event) => {
    touchStartX.current = event.changedTouches[0]?.clientX ?? null;
  };

  const handleTouchEnd = (event) => {
    if (touchStartX.current === null) return;
    const delta = event.changedTouches[0]?.clientX - touchStartX.current;
    touchStartX.current = null;
    if (Math.abs(delta) < 36) return;
    changeCard(activeIndex + (delta < 0 ? 1 : -1));
  };

  return (
    <section
      className={`home-promotion-section${isDissolving ? ' is-dissolving' : ''}`}
      aria-label="NEXIRA advertisements"
      aria-roledescription="carousel"
      onMouseEnter={() => setIsPaused(true)}
      onMouseLeave={() => setIsPaused(false)}
      onFocusCapture={() => setIsPaused(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setIsPaused(false);
      }}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      <div className="home-promotion-card-frame" key={transitionKey}>
        <img
          className="home-promotion-image"
          src="/home-advertisement.png"
          alt="NEXIRA advertisement"
          draggable="false"
        />
        {!reducedMotion && <span className="home-promotion-particle-field" aria-hidden="true" />}
        <span className="home-promotion-edge-light" aria-hidden="true" />
      </div>

      <button
        className="home-promotion-control home-promotion-control--previous"
        type="button"
        aria-label="Previous advertisement"
        onClick={() => changeCard(activeIndex - 1)}
        disabled={isDissolving}
      >‹</button>
      <button
        className="home-promotion-control home-promotion-control--next"
        type="button"
        aria-label="Next advertisement"
        onClick={() => changeCard(activeIndex + 1)}
        disabled={isDissolving}
      >›</button>

      <div className="home-promotion-pagination" role="group" aria-label="Choose advertisement">
        {Array.from({ length: PROMOTION_CARD_COUNT }, (_, index) => (
          <button
            className={`home-promotion-dot${activeIndex === index ? ' is-active' : ''}`}
            key={index}
            type="button"
            aria-label={`Show advertisement ${index + 1}`}
            aria-pressed={activeIndex === index}
            onClick={() => changeCard(index)}
            disabled={isDissolving}
          />
        ))}
      </div>
      <span className="sr-only" aria-live="polite">
        Advertisement {activeIndex + 1} of {PROMOTION_CARD_COUNT}
      </span>
    </section>
  );
}
