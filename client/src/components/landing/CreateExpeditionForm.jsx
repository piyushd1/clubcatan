import { useEffect, useRef, useState } from 'react';
import { Button } from '../../components/ui';
import { LandingField } from './LandingField';
import { LandingToggle } from './LandingToggle';

/**
 * Special Building (5-6 player rule) is switched off until the game screen
 * has Build / Pass controls for it (Phase 4). With it on, the first End Turn
 * froze every 5-6 player game (F02). The toggle returns, defaulting on, then.
 */
const SPECIAL_BUILD_AVAILABLE = false;

export function CreateExpeditionForm({ defaultName = '', onCreate, busy, offline = false }) {
  const [name, setName] = useState(defaultName);
  const [extended, setExtended] = useState(false);
  const [specialBuild, setSpecialBuild] = useState(false);

  // The saved name loads from IndexedDB after mount; fill it in unless the
  // player has already typed.
  const nameTouched = useRef(false);
  useEffect(() => {
    if (!nameTouched.current && defaultName) setName(defaultName);
  }, [defaultName]);

  const canSubmit = name.trim().length > 0 && !offline;

  const submit = (e) => {
    e.preventDefault();
    if (!canSubmit || busy) return;

    // Special Building only applies in 5-6 player expansion. Force off for base.
    onCreate({
      playerName: name.trim(),
      isExtended: extended,
      enableSpecialBuild: SPECIAL_BUILD_AVAILABLE && extended ? specialBuild : false,
    });
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <LandingField label="Your name">
        <input
          className="field-input"
          value={name}
          onChange={(e) => { nameTouched.current = true; setName(e.target.value); }}
          autoFocus
          autoComplete="nickname"
          placeholder="Name or nickname"
          maxLength={24}
        />
      </LandingField>

      <div className="flex flex-col gap-3">
        <LandingToggle
          label="5-6 player board"
          hint="Use the extended map. Base game otherwise."
          checked={extended}
          onChange={setExtended}
        />
        {SPECIAL_BUILD_AVAILABLE ? (
          <LandingToggle
            label="Special Building phase"
            hint={extended
              ? 'Between turns, others may build with their own resources.'
              : 'Only available in 5-6 player mode.'}
            checked={extended && specialBuild}
            onChange={setSpecialBuild}
            disabled={!extended}
          />
        ) : null}
      </div>

      <Button size="lg" type="submit" disabled={!canSubmit || busy}>
        {busy ? 'Connecting…' : 'Start Planning'}
      </Button>
    </form>
  );
}
