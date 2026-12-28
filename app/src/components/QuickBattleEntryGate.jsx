import { useEffect, useState } from 'react';
import { Trophy } from 'lucide-react';
import { canAccessQuickBattle } from '../game/quickBattleAccess.js';

export function QuickBattleEntryGate({ sessionStatus, text, onEnter, onRegister, onPress }) {
  const [registrationPromptOpen, setRegistrationPromptOpen] = useState(false);

  const activate = () => {
    if (!canAccessQuickBattle(sessionStatus)) {
      setRegistrationPromptOpen(true);
      return;
    }
    onEnter?.();
  };

  useEffect(() => {
    if (!registrationPromptOpen) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') setRegistrationPromptOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [registrationPromptOpen]);

  return <>
    <button
      className="reference-quick-battle reference-quick-battle--image-only"
      type="button"
      onClick={(event) => (onPress ? onPress(event, activate) : activate())}
      aria-label={text.home.quickBattle}
    >
      <img className="reference-quick-battle-full-image" src="/Quick Battle.png" alt={text.home.quickBattle} draggable="false" />
    </button>
    {registrationPromptOpen && <div
      className="overlay overlay--center"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) setRegistrationPromptOpen(false);
      }}
    >
      <section className="confirm-panel glass-panel quick-battle-registration-panel" role="dialog" aria-modal="true" aria-labelledby="quick-battle-registration-title">
        <span className="confirm-icon"><Trophy size={22} /></span>
        <h2 id="quick-battle-registration-title">{text.quickBattleRegistration.title}</h2>
        <p>{text.quickBattleRegistration.description}</p>
        <div className="confirm-actions">
          <button className="stay-button" type="button" onClick={() => setRegistrationPromptOpen(false)}>{text.quickBattleRegistration.dismiss}</button>
          <button className="leave-button" type="button" onClick={() => {
            setRegistrationPromptOpen(false);
            onRegister?.();
          }}>{text.quickBattleRegistration.register}</button>
        </div>
      </section>
    </div>}
  </>;
}
