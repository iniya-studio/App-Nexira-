import { useCallback, useEffect, useRef, useState } from 'react';

const PROMOTIONS = [
  { eyebrow: 'PLAYER VS PLAYER', title: 'CHALLENGE THE WORLD', detail: 'Prove your skill in 1vs1 battles.', mark: '1 VS 1' },
  { eyebrow: 'INTELLIGENCE MEETS COMPETITION', title: 'FACE YOUR AI RIVAL', detail: 'Test yourself against NEXIRA AI.', mark: 'AI' },
  { eyebrow: 'NO WAITING. JUST PLAY.', title: 'JUMP INTO QUICK BATTLE', detail: 'Enter the competition instantly.', mark: 'QUICK' },
  { eyebrow: 'THE WORLD IS WATCHING', title: 'CLIMB THE RANKS', detail: 'Earn your place on the leaderboard.', mark: 'TOP 1' },
  { eyebrow: 'YOUR GAME. YOUR IDENTITY.', title: 'MAKE IT YOURS', detail: 'Explore your NEXIRA player experience.', mark: 'NX' },
];
const PROMOTION_INTERVAL_MS = 5200;
const TRANSITION_MS = 900;

export function HomePromotionCarousel({ reducedMotion = false }) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [systemReducedMotion, setSystemReducedMotion] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
  );
  const motionReduced = reducedMotion || systemReducedMotion;
  const [transitionKey, setTransitionKey] = useState(0);
  const [isDissolving, setIsDissolving] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const finishTimer = useRef(null);
  const touchStartX = useRef(null);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const updatePreference = (event) => setSystemReducedMotion(event.matches);
    setSystemReducedMotion(query.matches);
    if (query.addEventListener) query.addEventListener('change', updatePreference);
    else query.addListener?.(updatePreference);
    return () => {
      if (query.removeEventListener) query.removeEventListener('change', updatePreference);
      else query.removeListener?.(updatePreference);
    };
  }, []);

  const changeCard = useCallback((nextIndex) => {
    const normalizedIndex = (nextIndex + PROMOTIONS.length) % PROMOTIONS.length;
    if (normalizedIndex === activeIndex || isDissolving) return;

    if (finishTimer.current) window.clearTimeout(finishTimer.current);
    if (motionReduced) {
      setActiveIndex(normalizedIndex);
      setTransitionKey((value) => value + 1);
      return;
    }

    // Keep the current frame mounted while it performs its exit animation.
    // The next frame is mounted only after the dissolve has completed.
    setIsDissolving(true);
    finishTimer.current = window.setTimeout(() => {
      setActiveIndex(normalizedIndex);
      setTransitionKey((value) => value + 1);
      setIsDissolving(false);
      finishTimer.current = null;
    }, TRANSITION_MS);
  }, [activeIndex, isDissolving, motionReduced]);

  useEffect(() => {
    if (motionReduced || isPaused || isDissolving) return undefined;
    const intervalId = window.setInterval(() => changeCard(activeIndex + 1), PROMOTION_INTERVAL_MS);
    return () => window.clearInterval(intervalId);
  }, [activeIndex, changeCard, isPaused, isDissolving, motionReduced]);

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

  const promotion = PROMOTIONS[activeIndex];

  return (
    <section
      data-promotion={activeIndex}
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
      <div className="home-promotion-card-frame" data-promotion={activeIndex} key={transitionKey}>
        <img
          className="home-promotion-image"
          src="/Advertisement.png?v=20261228-1"
          alt=""
          draggable="false"
        />
        <span className="home-promotion-mark" aria-hidden="true">{promotion.mark}</span>
        <span className="home-promotion-content" key={activeIndex}>
          <span className="home-promotion-eyebrow">{promotion.eyebrow}</span>
          <strong className="home-promotion-title">{promotion.title}</strong>
          <span className="home-promotion-detail">{promotion.detail}</span>
        </span>
        {!motionReduced && <span className="home-promotion-particle-field" aria-hidden="true" />}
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
        {PROMOTIONS.map((item, index) => (
          <button
            className={`home-promotion-dot${activeIndex === index ? ' is-active' : ''}`}
            key={item.title}
            type="button"
            aria-label={`Show advertisement ${index + 1}`}
            aria-pressed={activeIndex === index}
            onClick={() => changeCard(index)}
            disabled={isDissolving}
          />
        ))}
      </div>
      <span className="sr-only" aria-live="polite">
        Advertisement {activeIndex + 1} of {PROMOTIONS.length}: {promotion.title}
      </span>
    </section>
  );
}
