import { useEffect, useRef, useState } from 'react';
import { ArrowRight, BarChart3, ShoppingBag, UserRound, Zap, Swords } from 'lucide-react';

const PROMOTION_CARDS = [
  { id: 'modes', icon: Swords, titleKey: 'modesLabel', noteKey: 'modesNote', actionKey: 'onModes' },
  { id: 'quick-battle', icon: Zap, titleKey: 'quickBattleLabel', noteKey: 'quickBattleNote', actionKey: 'onQuickBattle' },
  { id: 'rankings', icon: BarChart3, titleKey: 'rankingsLabel', noteKey: 'rankingsNote', actionKey: 'onRankings' },
  { id: 'store', icon: ShoppingBag, titleKey: 'storeLabel', noteKey: 'storeNote', actionKey: 'onStore' },
  { id: 'profile', icon: UserRound, titleKey: 'profileLabel', noteKey: 'profileNote', actionKey: 'onProfile' },
];

const SLIDE_DURATION = 560;
const SWIPE_THRESHOLD = 42;

export function HomePromotionCarousel({
  modesLabel, modesNote, quickBattleLabel, quickBattleNote,
  rankingsLabel, rankingsNote, storeLabel, storeNote, profileLabel, profileNote,
  onModes, onQuickBattle, onRankings, onStore, onProfile,
}) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [transition, setTransition] = useState(null);
  const pointerStartRef = useRef(null);
  const transitionTimerRef = useRef(null);
  const frameRef = useRef(null);

  const finishTransition = () => {
    if (!transition) return;
    setActiveIndex(transition.to);
    setTransition(null);
    if (transitionTimerRef.current) {
      window.clearTimeout(transitionTimerRef.current);
      transitionTimerRef.current = null;
    }
  };

  const goTo = (requestedIndex, directionHint) => {
    if (transition) return;
    const nextIndex = (requestedIndex + PROMOTION_CARDS.length) % PROMOTION_CARDS.length;
    if (nextIndex === activeIndex) return;
    const direction = directionHint ?? (nextIndex > activeIndex ? 1 : -1);

    setTransition({ from: activeIndex, to: nextIndex, direction, phase: 'preparing' });
    if (frameRef.current) cancelAnimationFrame(frameRef.current);
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = requestAnimationFrame(() => {
        setTransition((current) => current ? { ...current, phase: 'moving' } : current);
      });
    });
    if (transitionTimerRef.current) window.clearTimeout(transitionTimerRef.current);
    transitionTimerRef.current = window.setTimeout(() => {
      setActiveIndex(nextIndex);
      setTransition(null);
      transitionTimerRef.current = null;
    }, SLIDE_DURATION + 100);
  };

  useEffect(() => {
    const rotation = window.setInterval(() => {
      if (!document.hidden && !transition) {
        goTo((activeIndex + 1) % PROMOTION_CARDS.length, 1);
      }
    }, 4200);
    return () => window.clearInterval(rotation);
  }, [activeIndex, transition]);

  useEffect(() => () => {
    if (transitionTimerRef.current) window.clearTimeout(transitionTimerRef.current);
    if (frameRef.current) cancelAnimationFrame(frameRef.current);
  }, []);

  const onPointerDown = (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    pointerStartRef.current = { x: event.clientX, y: event.clientY };
  };

  const onPointerUp = (event) => {
    if (!pointerStartRef.current) return;
    const dx = event.clientX - pointerStartRef.current.x;
    const dy = event.clientY - pointerStartRef.current.y;
    pointerStartRef.current = null;
    if (Math.abs(dx) < SWIPE_THRESHOLD || Math.abs(dx) <= Math.abs(dy)) return;
    goTo(activeIndex + (dx < 0 ? 1 : -1), dx < 0 ? 1 : -1);
  };

  const labels = { modesLabel, quickBattleLabel, rankingsLabel, storeLabel, profileLabel };
  const notes = { modesNote, quickBattleNote, rankingsNote, storeNote, profileNote };
  const actions = { onModes, onQuickBattle, onRankings, onStore, onProfile };

  const renderCard = (index, className, key) => {
    const card = PROMOTION_CARDS[index];
    const Icon = card.icon;
    const title = labels[card.titleKey];
    return (
      <button
        key={key}
        type="button"
        className={['home-promo-card', `home-promo-card--${card.id}`, className].filter(Boolean).join(' ')}
        onClick={actions[card.actionKey]}
        aria-label={title}
        tabIndex={className === 'is-current' ? 0 : -1}
        onTransitionEnd={(event) => {
          if (event.target === event.currentTarget && event.propertyName === 'transform' && transition?.phase === 'moving') {
            finishTransition();
          }
        }}
      >
        <span className="home-promo-art" aria-hidden="true"><Icon size={38} strokeWidth={1.8} /></span>
        <span className="home-promo-copy">
          <small>NEXIRA</small>
          <strong>{title}</strong>
          <em>{notes[card.noteKey]}</em>
        </span>
        <ArrowRight className="home-promo-arrow" size={25} aria-hidden="true" />
      </button>
    );
  };

  return (
    <section className="home-promotion-section" aria-label="NEXIRA promotions">
      <div
        className="home-promotion-viewport"
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerCancel={() => { pointerStartRef.current = null; }}
      >
        {!transition && renderCard(activeIndex, 'is-current', PROMOTION_CARDS[activeIndex].id)}
        {transition && (
          <>
            {renderCard(
              transition.from,
              transition.phase === 'moving'
                ? (transition.direction > 0 ? 'is-exiting-left' : 'is-exiting-right')
                : 'is-current',
              PROMOTION_CARDS[transition.from].id,
            )}
            {renderCard(
              transition.to,
              transition.phase === 'preparing'
                ? (transition.direction > 0 ? 'is-entering-right' : 'is-entering-left')
                : 'is-entering-current',
              PROMOTION_CARDS[transition.to].id,
            )}
          </>
        )}
        <div className="home-promo-pagination" aria-label="Choose a promotion">
          {PROMOTION_CARDS.map((card, index) => (
            <button
              key={card.id}
              type="button"
              className={`home-promo-dot${index === (transition?.to ?? activeIndex) ? ' is-active' : ''}`}
              onClick={() => goTo(index, index > activeIndex ? 1 : -1)}
              aria-label={`Show promotion ${index + 1}`}
              aria-current={index === (transition?.to ?? activeIndex) ? 'true' : undefined}
              disabled={Boolean(transition)}
            />
          ))}
        </div>
      </div>
    </section>
  );
}
