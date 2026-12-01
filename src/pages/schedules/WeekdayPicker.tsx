import type { ScheduleWeekday } from '../../api/schedules';
import { WEEKDAYS } from './text';
import './schedules.css';

/**
 * AGENDAMENTO-001 (2.4) — os dias da semana como controles circulares, com seleção múltipla.
 *
 * - teclado: cada dia é um botão (Tab chega, Espaço/Enter alterna);
 * - leitor de tela: o grupo tem nome ("Dias da semana"); cada botão diz o nome COMPLETO do dia e `aria-pressed` diz se está
 *   selecionado;
 * - foco visível (anel do tema) e seleção marcada além da cor (o ✓ e o contorno mais grosso);
 * - quebram linha quando falta largura, sem cortar o conteúdo.
 */
export function WeekdayPicker({
  value,
  onChange,
  error,
  disabled,
}: {
  value: readonly ScheduleWeekday[];
  onChange: (days: ScheduleWeekday[]) => void;
  error?: string;
  disabled?: boolean;
}) {
  const toggle = (d: ScheduleWeekday) => onChange(value.includes(d) ? value.filter((x) => x !== d) : [...value, d]);
  return (
    <fieldset className="pw-weekdays" aria-describedby={error ? 'pw-weekdays-erro' : undefined} aria-invalid={error ? true : undefined}>
      <legend className="pw-weekdays__legend">Dias da semana</legend>
      <div className="pw-weekdays__row">
        {WEEKDAYS.map((w) => {
          const on = value.includes(w.code);
          return (
            <button
              key={w.code}
              type="button"
              className={`pw-weekdays__day${on ? ' pw-weekdays__day--on' : ''}`}
              aria-pressed={on}
              aria-label={w.long}
              title={w.long}
              disabled={disabled}
              onClick={() => toggle(w.code)}
            >
              <span aria-hidden="true" className="pw-weekdays__mark">
                {on ? '✓' : ''}
              </span>
              <span aria-hidden="true">{w.short}</span>
            </button>
          );
        })}
      </div>
      {error && (
        <p id="pw-weekdays-erro" className="pw-weekdays__error" role="alert">
          {error}
        </p>
      )}
    </fieldset>
  );
}
