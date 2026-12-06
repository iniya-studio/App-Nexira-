import { useEffect, useState } from 'react';

const PROMOTION_CARD_COUNT = 5;
const PROMOTION_INTERVAL_MS = 4200;

export function HomePromotionCarousel({ reducedMotion = false }) {
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    if (reducedMotion) return undefined;
    const intervalId = window.setInterval(() => {
      setActiveIndex((current) => (current + 1) % PROMOTION_CARD_COUNT);
    }, PROMOTION_INTERVAL_MS);
    return () => window.clearInterval(intervalId);
  }, [reducedMotion]);

  return (
    <section className="home-promotion-section" aria-label="NEXIRA advertisements">
      <div className="home-promotion-viewport">
        <div
          className="home-promotion-track"
          style={{
            transform: `translate3d(-${activeIndex * 20}%, 0, 0)`,
            transition: reducedMotion ? 'none' : undefined,
          }}
        >
          {Array.from({ length: PROMOTION_CARD_COUNT }, (_, index) => (
            <div className="home-promotion-slide" key={index} aria-hidden={index !== 0}>
              <img
                className="home-promotion-image"
                src="/home-advertisement.png"
                alt={index === 0 ? 'NEXIRA' : ''}
                draggable="false"
              />
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
