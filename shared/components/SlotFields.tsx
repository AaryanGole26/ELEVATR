'use client';

import { useId } from 'react';
import { localTimezone, toLocalInput } from '@/shared/format';
import { EARLY_ENTRY_MINUTES, LATE_ENTRY_MINUTES, LINK_TTL_HOURS } from '@/shared/interview-window';

export type SlotValues = { fixed: boolean; when: string; minutes: number; questions: number };

export function newSlot(existing?: { scheduled_at: string | null; duration_minutes: number; max_questions: number } | null): SlotValues {
  // Tomorrow at 11:00 is a fair starting point, and always in the future.
  const suggested = new Date();
  suggested.setDate(suggested.getDate() + 1);
  suggested.setHours(11, 0, 0, 0);
  const booked = existing?.scheduled_at ? new Date(existing.scheduled_at) : null;
  return {
    fixed: true,
    when: toLocalInput(booked && booked > new Date() ? booked : suggested),
    minutes: existing?.duration_minutes ?? 20,
    questions: existing?.max_questions ?? 8
  };
}

/** What the scheduling routes expect. The input is local time, and the server gets an exact instant. */
export function slotPayload(slot: SlotValues) {
  const time = new Date(slot.when);
  return {
    scheduled_at: slot.fixed && !Number.isNaN(time.getTime()) ? time.toISOString() : null,
    timezone: localTimezone()
  };
}

export function SlotFields({ value, onChange, disabled }: { value: SlotValues; onChange: (value: SlotValues) => void; disabled?: boolean }) {
  const id = useId();
  const set = (patch: Partial<SlotValues>) => onChange({ ...value, ...patch });
  return (
    <>
      <fieldset className="field">
        <legend>When</legend>
        <div className="options">
          <label className="option">
            <input type="radio" name={`${id}-mode`} checked={value.fixed} onChange={() => set({ fixed: true })} disabled={disabled} />
            <span><strong>At a set time</strong><small>Opens {EARLY_ENTRY_MINUTES} minutes early, closes {LATE_ENTRY_MINUTES} minutes late</small></span>
          </label>
          <label className="option">
            <input type="radio" name={`${id}-mode`} checked={!value.fixed} onChange={() => set({ fixed: false })} disabled={disabled} />
            <span><strong>Whenever suits them</strong><small>Any time in the next {LINK_TTL_HOURS} hours</small></span>
          </label>
        </div>
      </fieldset>
      {value.fixed && (
        <div className="field">
          <label htmlFor={`${id}-when`}>Date and time</label>
          <input id={`${id}-when`} type="datetime-local" min={toLocalInput(new Date())} value={value.when} onChange={(event) => set({ when: event.target.value })} disabled={disabled} required />
          <small>Your time zone, {localTimezone().replace(/_/g, ' ')}. The email names the zone.</small>
        </div>
      )}
      <div className="fields">
        <div className="field">
          <label htmlFor={`${id}-minutes`}>Time limit in minutes</label>
          <input id={`${id}-minutes`} type="number" min={5} max={180} value={value.minutes} onChange={(event) => set({ minutes: Number(event.target.value) })} disabled={disabled} required />
        </div>
        <div className="field">
          <label htmlFor={`${id}-questions`}>Questions, at most</label>
          <input id={`${id}-questions`} type="number" min={1} max={30} value={value.questions} onChange={(event) => set({ questions: Number(event.target.value) })} disabled={disabled} required />
        </div>
      </div>
    </>
  );
}
