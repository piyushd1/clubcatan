import { useEffect, useRef, useState } from 'react';
import { Button } from '../../components/ui';
import { LandingField } from './LandingField';
import { LandingToggle } from './LandingToggle';
import { TableRules } from '../settings/TableRules';
import { DEFAULT_TABLE_SETTINGS, houseRuleCount } from '../../lib/game-ui';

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
  // Table rules start official; the section opens on request so the form
  // stays short on a phone.
  const [settings, setSettings] = useState({ ...DEFAULT_TABLE_SETTINGS });
  const [rulesOpen, setRulesOpen] = useState(false);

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
      settings,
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

      <div className="flex flex-col gap-3">
        <button
          type="button"
          aria-expanded={rulesOpen}
          aria-controls="create-table-rules"
          onClick={() => setRulesOpen((o) => !o)}
          className="flex min-h-[44px] items-center justify-between rounded-md bg-surface px-3 text-left hover:bg-surface-container"
        >
          <span className="text-sm font-bold text-on-surface">Table rules</span>
          <span className="text-xs font-semibold text-on-surface-variant">
            {houseRuleCount(settings)} · {rulesOpen ? 'Hide' : 'Change'}
          </span>
        </button>
        {rulesOpen ? (
          <div id="create-table-rules">
            <TableRules value={settings} onChange={setSettings} disabled={busy} />
          </div>
        ) : null}
      </div>

      <Button size="lg" type="submit" disabled={!canSubmit || busy}>
        {busy ? 'Connecting…' : 'Start Planning'}
      </Button>
    </form>
  );
}
