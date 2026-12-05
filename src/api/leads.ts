export const API_ENDPOINT = "https://functions.yandexcloud.net/d4e1rhnmikr09ie51ce4";

export const COUNTER_ID: string | number =
  (typeof window !== 'undefined' &&
    (window as unknown as { COUNTER_ID?: string | number }).COUNTER_ID) ||
  "111296243";

export interface LeadPayload {
  name?: string;
  phone: string;
  comment?: string;
  source?: string;
  details?: string;
}

export interface LeadResult {
  ok: boolean;
  error?: string;
}

declare const ym: ((counterId: number, action: string, ...args: unknown[]) => void) | undefined;

export async function submitLead(payload: LeadPayload): Promise<LeadResult> {
  try {
    const res = await fetch(API_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const data = await res.json().catch(() => null);
    const isSuccess = res.ok && (data?.status === 'ok' || data?.success === true);

    if (isSuccess) {
      const id = Number(
        (typeof window !== 'undefined' &&
          (window as unknown as { COUNTER_ID?: string | number }).COUNTER_ID) ??
          COUNTER_ID
      );
      if (typeof ym === 'function' && Number.isFinite(id) && id > 0) {
        ym(id, 'reachGoal', 'lead_sent');
      }
      return { ok: true };
    }

    return {
      ok: false,
      error: data?.error || 'Не удалось отправить заявку. Попробуйте позже.',
    };
  } catch (err) {
    console.error('Network error:', err);
    return {
      ok: false,
      error: 'Ошибка сети. Проверьте подключение и попробуйте снова.',
    };
  }
}
