// Only return actionable, provider-independent descriptions to browsers.
export function modelFailure(status, error) {
  if ([401, 403].includes(status)) return {status: 503, message: '模型服务凭据或权限无效，请联系维护者。'};
  if (status === 429) return {status: 429, message: '模型服务调用已达限额，请稍后重试。'};
  if ([408, 504].includes(status) || ['AbortError', 'TimeoutError'].includes(error?.name)) {
    return {status: 504, message: '模型服务响应超时，请稍后重试。'};
  }
  return {status: 502, message: '模型服务暂时无法完成请求，请稍后重试。'};
}

const encode = new TextEncoder();
const event = value => encode.encode('data: ' + JSON.stringify(value) + '\n\n');

async function* sseData(reader) {
  const decoder = new TextDecoder();
  let pending = '';
  let fields = [];
  let fieldLength = 0;
  for (;;) {
    const {done, value} = await reader.read();
    pending += done ? decoder.decode() : decoder.decode(value, {stream: true});
    const lines = pending.split('\n');
    pending = done ? '' : lines.pop();
    for (const line of lines) {
      const text = line.endsWith('\r') ? line.slice(0, -1) : line;
      if (!text) {
        if (fields.length) yield fields.join('\n');
        fields = [];
        fieldLength = 0;
      } else if (text === 'data' || text.startsWith('data:')) {
        const data = text.slice(5).replace(/^ /, '');
        fieldLength += data.length + 1;
        if (fieldLength > 131072) throw new Error('oversized event');
        fields.push(data);
      }
    }
    if (pending.length > 131072) throw new Error('oversized line');
    if (done) {
      if (fields.length) yield fields.join('\n');
      return;
    }
  }
}

async function* reportEvents(reader) {
  let hasText = false;
  let stopped = false;
  let ended = false;
  try {
    for await (const data of sseData(reader)) {
      if (data.trim() === '[DONE]') { ended = true; break; }
      const packet = JSON.parse(data);
      if (packet.error) throw new Error('provider error');
      const choice = packet.choices?.[0];
      if (!choice) continue; // Some providers append a usage-only packet.
      if (choice.finish_reason && choice.finish_reason !== 'stop') throw new Error('incomplete generation');
      if (choice.finish_reason === 'stop') stopped = true;
      const content = choice.delta?.content;
      if (typeof content === 'string' && content) {
        if (content.trim()) hasText = true;
        yield event({content});
      }
    }
    if (!hasText) yield event({error: '模型未返回报告正文，请重试。'});
    else if (!ended && !stopped) yield event({error: '报告传输中断，请重新生成。'});
    else yield event({done: true});
  } catch (error) {
    const message = modelFailure(0, error);
    yield event({error: message.status === 504 ? message.message : '报告生成中断或格式异常，请重新生成。'});
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export function reportStream(body) {
  const reader = body.getReader();
  const events = reportEvents(reader);
  let cancelled = false;
  return new ReadableStream({
    async pull(controller) {
      const result = await events.next();
      if (cancelled) return;
      if (result.done) controller.close();
      else controller.enqueue(result.value);
    },
    async cancel(reason) {
      cancelled = true;
      try { await reader.cancel(reason); }
      finally { await events.return(); }
    },
  });
}
