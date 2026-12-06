import { useEffect, useRef, useState } from 'react';
import { ArrowRight, BarChart3, ShoppingBag, UserRound, Zap, Swords } from 'lucide-react';

const PROMOTION_CARDS = [
  { id: 'modes', icon: Swords, titleKey: 'modesLabel', noteKey: 'modesNote', actionKey: 'onModes' },
  { id: 'quick-battle', icon: Zap, titleKey: 'quickBattleLabel', noteKey: 'quickBattleNote', actionKey: 'onQuickBattle' },
  { id: 'rankings', icon: BarChart3, titleKey: 'rankingsLabel', noteKey: 'rankingsNote', actionKey: 'onRankings' },
  { id: 'store', icon: ShoppingBag, titleKey: 'storeLabel', noteKey: 'storeNote', actionKey: 'onStore' },
  { id: 'profile', icon: UserRound, titleKey: 'profileLabel', noteKey: 'profileNote', actionKey: 'onProfile' },
];

const SWIPE_THRESHOLD = 42;
const SLIDE_DURATION = 520;

export function HomePromotionCarousel({
  modesLabel, modesNote, quickBattleLabel, quickBattleNote,
  rankingsLabel, rankingsNote, storeLabel, storeNote, profileLabel, profileNote,
  onModes, onQuickBattle, onRankings, onStore, onProfile, reducedMotion = false,
}) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [transition, setTransition] = useState(null);
  const pointerStartRef = useRef(null);
  const suppressClickRef = useRef(false);
  const transitionTimerRef = useRef(null);
  const frameRef = useRef(null);

  const goTo = (requestedIndex, directionHint) => {
    const nextIndex = (requestedIndex + PROMOTION_CARDS.length) % PROMOTION_CARDS.length;
    if (nextIndex === activeIndex || transition) return;
    if (reducedMotion) {
      setActiveIndex(nextIndex);
      return;
    }

    const direction = directionHint ?? (nextIndex > activeIndex ? 1 : -1);
    setTransition({ from: activeIndex, to: nextIndex, direction, phase: 'preparing' });
    if (frameRef.current) cancelAnimationFrame(frameRef.current);
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = requestAnimationFrame(() => {
        setTransition((current) => current ? { ...current, phase: 'moving' } : current);
      });
    });
    transitionTimerRef.current = window.setTimeout(() => {
      setActiveIndex(nextIndex);
      setTransition(null);
      transitionTimerRef.current = null;
    }, SLIDE_DURATION + 40);
  };

  useEffect(() => {
    if (reducedMotion) return undefined;
    const rotation = window.setInterval(() => {
      if (!document.hidden) goTo((activeIndex + 1) % PROMOTION_CARDS.length, 1);
    }, 4000);
    return () => window.clearInterval(rotation);
  }, [activeIndex, reducedMotion, transition]);

  useEffect(() => () => {
    if (transitionTimerRef.current) window.clearTimeout(transitionTimerRef.current);
    if (frameRef.current) cancelAnimationFrame(frameRef.current);
  }, []);

  const handlePointerDown = (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    pointerStartRef.current = { x: event.clientX, y: event.clientY };
  };

  const handlePointerUp = (event) => {
    if (!pointerStartRef.current) return;
    const deltaX = event.clientX - pointerStartRef.current.x;
    const deltaY = event.clientY - pointerStartRef.current.y;
    pointerStartRef.current = null;
    if (Math.abs(deltaX) < SWIPE_THRESHOLD || Math.abs(deltaX) <= Math.abs(deltaY)) return;
    goTo(activeIndex + (deltaX < 0 ? 1 : -1), deltaX < 0 ? 1 : -1);
    suppressClickRef.current = true;
    window.setTimeout(() => { suppressClickRef.current = false; }, SLIDE_DURATION);
  };

  const handleClickCapture = (event) => {
    if (!suppressClickRef.current) return;
    event.preventDefault();
    event.stopPropagation();
    suppressClickRef.current = false;
  };

  const getCardClass = (index) => {
    if (!transition) return index === activeIndex ? 'is-active' : '';
    if (index === transition.from) {
      return transition.phase === 'moving'
        ? (transition.direction > 0 ? 'is-exiting-to-left' : 'is-exiting-to-right')
        : 'is-active';
    }
    if (index === transition.to) {
      if (transition.phase === 'preparing') {
        return transition.direction > 0 ? 'is-entering-from-right' : 'is-entering-from-left';
      }
      return 'is-active';
    }
    return '';
  };

  return (
    <section className="home-promotion-section" aria-label="NEXIRA promotions">
      <div
        className="home-promotion-viewport"
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        onPointerCancel={() => { pointerStartRef.current = null; }}
        onClickCapture={handleClickCapture}
      >
        {PROMOTION_CARDS.map((card, index) => {
          const Icon = card.icon;
          const title = ({ modesLabel, quickBattleLabel, rankingsLabel, storeLabel, profileLabel })[card.titleKey];
          const note = ({ modesNote, quickBattleNote, rankingsNote, storeNote, profileNote })[card.noteKey];
          const action = ({ onModes, onQuickBattle, onRankings, onStore, onProfile })[card.actionKey];
          const cardClass = getCardClass(index);
          const isVisible = Boolean(cardClass);

          return (
            <button
              key={card.id}
              type="button"
              className={['home-promo-card', `home-promo-card--${card.id}`, cardClass].filter(Boolean).join(' ')}
              onClick={action}
              aria-hidden={!isVisible || (transition && index === transition.from && transition.phase === 'moving')}
              tabIndex={index === activeIndex && !transition ? 0 : -1}
              aria-label={title}
            >
              <span className="home-promo-art" aria-hidden="true"><Icon size={34} strokeWidth={1.8} /></span>
              <span className="home-promo-copy">
                <small>NEXIRA</small>
                <strong>{title}</strong>
                <em>{note}</em>
              </span>
              <ArrowRight className="home-promo-arrow" size={23} aria-hidden="true" />
            </button>
          );
        })}
        <div className="home-promo-pagination" aria-label="Choose a promotion">
          {PROMOTION_CARDS.map((card, index) => (
            <button
              key={card.id}
              type="button"
              className={`home-promo-dot${index === activeIndex ? ' is-active' : ''}`}
              onClick={() => goTo(index, index > activeIndex ? 1 : -1)}
              aria-label={`Show promotion ${index + 1}`}
              aria-current={index === activeIndex ? 'true' : undefined}
              disabled={Boolean(transition)}
            />
          ))}
        </div>
      </div>
    </section>
  );
}
