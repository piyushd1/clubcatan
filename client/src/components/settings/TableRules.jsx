import { TABLE_RULES, VICTORY_POINT_RANGE, DEFAULT_TABLE_SETTINGS, tableSettings } from '../../lib/game-ui';

/**
 * The table-rule controls (Phase 2.5), shared by the Create screen and the
 * host's lobby sheet. Each rule shows its official value first and marks it.
 *
 *   <TableRules value={settings} onChange={(next) => ...} disabled={busy} />
 */
export function TableRules({ value, onChange, disabled = false }) {
  const s = tableSettings(value);
  const set = (key, v) => onChange({ ...s, [key]: v });
  return (
    <div className="flex flex-col gap-3" data-testid="table-rules">
      {TABLE_RULES.map((rule) => (
        <div key={rule.key} className="flex flex-col gap-1.5 rounded-md bg-surface p-3">
          <div className="flex items-baseline justify-between gap-2">
            <span id={`rule-${rule.key}`} className="text-sm font-bold text-on-surface">{rule.label}</span>
          </div>
          {rule.options ? (
            <div role="radiogroup" aria-labelledby={`rule-${rule.key}`} className="grid grid-cols-2 gap-1 rounded-full bg-surface-high p-1">
              {rule.options.map(([v, text]) => {
                const active = s[rule.key] === v;
                const official = DEFAULT_TABLE_SETTINGS[rule.key] === v;
                return (
                  <button
                    key={String(v)}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={disabled}
                    onClick={() => set(rule.key, v)}
                    className={`min-h-[40px] rounded-full px-3 text-xs font-bold transition-colors disabled:opacity-40 ${
                      active ? 'bg-primary text-on-primary shadow-ambient' : 'text-on-surface-variant hover:bg-surface-highest'
                    }`}
                  >
                    {text}{official ? ' (official)' : ''}
                  </button>
                );
              })}
            </div>
          ) : (
            <Stepper
              labelledBy={`rule-${rule.key}`}
              value={s[rule.key]}
              min={VICTORY_POINT_RANGE.min}
              max={VICTORY_POINT_RANGE.max}
              official={DEFAULT_TABLE_SETTINGS[rule.key]}
              disabled={disabled}
              onChange={(v) => set(rule.key, v)}
            />
          )}
          <p className="text-xs text-on-surface-variant">{rule.hint}</p>
        </div>
      ))}
    </div>
  );
}

function Stepper({ labelledBy, value, min, max, official, disabled, onChange }) {
  const btn = 'flex h-10 w-10 items-center justify-center rounded-full bg-surface-high text-lg font-extrabold text-on-surface disabled:opacity-40';
  return (
    <div className="flex items-center gap-3" role="group" aria-labelledby={labelledBy}>
      <button type="button" className={btn} aria-label="Fewer points" disabled={disabled || value <= min} onClick={() => onChange(value - 1)}>−</button>
      <span className="min-w-[5.5rem] text-center text-base font-extrabold text-primary" aria-live="polite" data-testid="points-to-win">
        {value}{value === official ? ' (official)' : ''}
      </span>
      <button type="button" className={btn} aria-label="More points" disabled={disabled || value >= max} onClick={() => onChange(value + 1)}>+</button>
    </div>
  );
}

export default TableRules;
