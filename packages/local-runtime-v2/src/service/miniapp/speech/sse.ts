/**
 * One Amadeus ASR text/event-stream, read as a transcript.
 *
 * The provider sends cumulative text: each `data:` frame carries an index, a
 * text delta and, on the last frame, `finish: true`. The index is checked
 * because a gap would otherwise be read as a shorter utterance, and `finish` is
 * required because a closed stream without it is an incomplete transcription,
 * not an empty one.
 */
export interface AmadeusAsrOptions {
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 120_000;

interface AmadeusPayload {
  readonly index?: unknown;
  readonly data?: unknown;
  readonly finish?: unknown;
  readonly success?: unknown;
  readonly error?: unknown;
  readonly error_code?: unknown;
  readonly status_code?: unknown;
  readonly status_msg?: unknown;
  readonly base_resp?: { readonly status_code?: unknown; readonly status_msg?: unknown };
}

function isZeroStatus(value: unknown): boolean {
  if (value === 0) return true;
  return typeof value === 'string' && value.trim() !== '' && Number(value) === 0;
}

function businessError(payload: AmadeusPayload): string | undefined {
  if (payload.success === false)
    return typeof payload.error === 'string' && payload.error.length > 0
      ? payload.error
      : `Amadeus ASR business error${
          typeof payload.error_code === 'number' ? ` (${payload.error_code})` : ''
        }`;
  if (payload.status_code !== undefined && !isZeroStatus(payload.status_code))
    return typeof payload.status_msg === 'string' && payload.status_msg.length > 0
      ? payload.status_msg
      : `Amadeus ASR business error (${String(payload.status_code)})`;
  const base = payload.base_resp;
  if (base?.status_code !== undefined && !isZeroStatus(base.status_code))
    return String(base.status_msg ?? 'Amadeus ASR business error');
  return undefined;
}

function parsePayload(raw: string): AmadeusPayload {
  const payload = JSON.parse(raw) as AmadeusPayload;
  const error = businessError(payload);
  if (error) throw new Error(error);
  return payload;
}

/**
 * Read the SSE response to a final transcript, calling `onText` for every frame.
 *
 * `completed` guards the reader cancellation: a stream that ended normally
 * releases the lock without a cancel; an aborted or failed one cancels first.
 */
export async function consumeAmadeusAsrSse(
  response: Response,
  onText: (text: string, final: boolean) => void,
  options: AmadeusAsrOptions = {},
): Promise<string> {
  if (!response.ok) throw new Error(`Amadeus ASR returned HTTP ${response.status}`);
  if (!response.body) throw new Error('Amadeus ASR returned an empty stream');
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('text/event-stream')) {
    const bodyText = await response.text();
    try {
      parsePayload(bodyText);
    } catch (error) {
      if (error instanceof SyntaxError)
        throw new Error('Amadeus ASR returned an invalid JSON response');
      throw error;
    }
    throw new Error('Amadeus ASR returned a non-stream response');
  }

  const reader = response.body.getReader();
  const controller = new AbortController();
  const parent = options.signal;
  const onParentAbort = () =>
    controller.abort(parent?.reason ?? new DOMException('ASR request aborted', 'AbortError'));
  if (parent?.aborted) onParentAbort();
  else parent?.addEventListener('abort', onParentAbort, { once: true });
  const timeout = setTimeout(
    () => controller.abort(new DOMException('ASR transcription timed out', 'TimeoutError')),
    options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  );
  const signal = controller.signal;
  const decoder = new TextDecoder();
  let buffer = '';
  let expectedIndex = 0;
  let transcript = '';
  let sawFinish = false;
  let completed = false;
  let cancelPromise: Promise<void> | undefined;
  const cancel = () => {
    cancelPromise ??= reader.cancel().catch(() => undefined) as Promise<void>;
    return cancelPromise;
  };

  const processLine = (line: string): void => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith(':') || !trimmed.startsWith('data:')) return;
    const payload = parsePayload(trimmed.slice(5).trim());
    const index = payload.index;
    if (index !== undefined && index !== null) {
      if (!Number.isInteger(index) || index !== expectedIndex)
        throw new Error(`expected index ${expectedIndex} but received ${String(index)}`);
    }
    expectedIndex += 1;
    if (typeof payload.data === 'string') transcript += payload.data;
    const final = payload.finish === true;
    sawFinish ||= final;
    onText(transcript, final);
  };

  try {
    while (true) {
      if (signal.aborted) throw signal.reason;
      const { value, done } = await Promise.race([
        reader.read(),
        new Promise<never>((_resolve, reject) => {
          const abort = () => {
            void cancel();
            reject(signal.reason);
          };
          if (signal.aborted) abort();
          else signal.addEventListener('abort', abort, { once: true });
        }),
      ]);
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) processLine(line);
    }
    buffer += decoder.decode();
    if (buffer.trim()) processLine(buffer);
    if (!sawFinish) throw new Error('Amadeus ASR stream ended before finish');
    completed = true;
    return transcript;
  } finally {
    clearTimeout(timeout);
    parent?.removeEventListener('abort', onParentAbort);
    if (!completed) await cancel();
    reader.releaseLock();
  }
}
