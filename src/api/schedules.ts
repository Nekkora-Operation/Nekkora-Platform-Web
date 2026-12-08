/**
 * AGENDAMENTO-001 — Agendamentos de execuções remotas, lado das PESSOAS (contrato da API: docs/agendamento-001/CONTRATO.md).
 *
 * A API é a autoridade: valida a configuração e calcula a próxima ocorrência (`previewSchedule`); a tela só mostra. As
 * ocorrências são processadas pela Platform com o navegador fechado, pelo mesmo caminho da solicitação manual. Os seis atos
 * de gestão exigem a confirmação de identidade; nenhuma ocorrência automática pede confirmação.
 */
import { sessionCsrf } from './auth';
import { request, type RequestOptions } from './http';
import { validated, type OperationId } from './validate';
import type { components } from './generated/nekkora-api-v1';

type S = components['schemas'];
export type Schedule = S['Schedule'];
export type ScheduleInput = S['ScheduleInput'];
export type SchedulePreview = S['SchedulePreview'];
export type ScheduleProblem = S['ScheduleProblem'];
export type ScheduleOccurrenceAt = S['ScheduleOccurrenceAt'];
export type ScheduleWeekday = S['ScheduleWeekday'];
export type AutomationSchedules = S['AutomationSchedules'];
export type ScheduleAutomationSummary = S['ScheduleAutomationSummary'];
export type ScheduleOccurrence = S['ScheduleOccurrence'];
export type ScheduleOccurrencePage = S['ScheduleOccurrencePage'];
export type ScheduleEvent = S['ScheduleEvent'];

const base = (org: string) => `/api/v1/o/${encodeURIComponent(org)}`;
const id = (v: string) => encodeURIComponent(v);

async function send<T>(org: string, operationId: OperationId, path: string, options: RequestOptions = {}): Promise<T> {
  const write = options.method && options.method !== 'GET';
  const { status, data } = await request<unknown>(`${base(org)}${path}`, write ? { ...options, csrf: await sessionCsrf(org) } : options);
  return validated<T>(operationId, data, status);
}

/** A página Agendamentos: automações que a pessoa pode consultar, com busca por nome e filtro por ambiente de trabalho. */
export function listScheduleAutomations(org: string, filters: { q?: string; workspaceId?: string } = {}): Promise<{ items: ScheduleAutomationSummary[] }> {
  const p = new URLSearchParams();
  if (filters.q) p.set('q', filters.q);
  if (filters.workspaceId) p.set('workspaceId', filters.workspaceId);
  const qs = p.toString();
  return send(org, 'listScheduleAutomations', `/schedules/automations${qs ? `?${qs}` : ''}`);
}

export function listAutomationSchedules(org: string, automationId: string): Promise<AutomationSchedules> {
  return send(org, 'listAutomationSchedules', `/automations/${id(automationId)}/schedules`);
}

/** Valida e calcula a próxima ocorrência, sem gravar (sem confirmação de identidade). */
export function previewSchedule(org: string, automationId: string, body: ScheduleInput): Promise<SchedulePreview> {
  return send(org, 'previewSchedule', `/automations/${id(automationId)}/schedules/preview`, { method: 'POST', body });
}

export function createSchedule(org: string, automationId: string, body: ScheduleInput): Promise<Schedule> {
  return send(org, 'createSchedule', `/automations/${id(automationId)}/schedules`, { method: 'POST', body });
}

export function getSchedule(org: string, scheduleId: string): Promise<Schedule> {
  return send(org, 'getSchedule', `/schedules/${id(scheduleId)}`);
}

/** Edita (nova revisão; só as próximas ocorrências). `expectedRevision` obrigatório: outra revisão = 409 schedule_changed. */
export function updateSchedule(org: string, scheduleId: string, body: ScheduleInput): Promise<Schedule> {
  return send(org, 'updateSchedule', `/schedules/${id(scheduleId)}`, { method: 'PUT', body });
}

export function pauseSchedule(org: string, scheduleId: string): Promise<Schedule> {
  return send(org, 'pauseSchedule', `/schedules/${id(scheduleId)}/pause`, { method: 'POST', body: {} });
}

export function resumeSchedule(org: string, scheduleId: string): Promise<Schedule> {
  return send(org, 'resumeSchedule', `/schedules/${id(scheduleId)}/resume`, { method: 'POST', body: {} });
}

export function takeScheduleResponsibility(org: string, scheduleId: string): Promise<Schedule> {
  return send(org, 'takeScheduleResponsibility', `/schedules/${id(scheduleId)}/take-responsibility`, { method: 'POST', body: {} });
}

export function deleteSchedule(org: string, scheduleId: string): Promise<void> {
  return send(org, 'deleteSchedule', `/schedules/${id(scheduleId)}`, { method: 'DELETE' });
}

export function listScheduleOccurrences(org: string, scheduleId: string, before?: string | null): Promise<ScheduleOccurrencePage> {
  return send(org, 'listScheduleOccurrences', `/schedules/${id(scheduleId)}/occurrences?limit=25${before ? `&before=${id(before)}` : ''}`);
}

export function listScheduleEvents(org: string, scheduleId: string): Promise<{ items: ScheduleEvent[] }> {
  return send(org, 'listScheduleEvents', `/schedules/${id(scheduleId)}/events`);
}
