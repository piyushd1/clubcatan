import { useEffect, useRef, useState } from 'react';
import { Button } from '../../components/ui';
import { LandingField } from './LandingField';

export function JoinExpeditionForm({ defaultName = '', invitedCode = '', onJoin, busy, offline = false }) {
  const [name, setName] = useState(defaultName);
  const [code, setCode] = useState(invitedCode ?? '');

  // The saved name loads from IndexedDB after the form mounts (an invite link
  // opens this form straight away). Fill it in unless the player has typed.
  const nameTouched = useRef(false);
  useEffect(() => {
    if (!nameTouched.current && defaultName) setName(defaultName);
  }, [defaultName]);

  const canSubmit = name.trim().length > 0 && code.trim().length >= 4 && !offline;

  const submit = (e) => {
    e.preventDefault();
    if (!canSubmit || busy) return;

    onJoin({ roomCode: code.trim().toUpperCase(), playerName: name.trim() });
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

      <LandingField label="Game code">
        <input
          className="field-input font-mono text-2xl tracking-[0.25em] uppercase"
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          autoCapitalize="characters"
          autoComplete="off"
          placeholder="XXXXXX"
          maxLength={8}
        />
      </LandingField>

      <Button size="lg" type="submit" disabled={!canSubmit || busy}>
        {busy ? 'Connecting…' : 'Join'}
      </Button>
    </form>
  );
}
