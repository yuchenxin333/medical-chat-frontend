const API_BASE = 'http://localhost:8000'

function formatErrorDetail(detail, fallback) {
  if (Array.isArray(detail)) {
    const messages = detail
      .map((item) => item?.msg || item?.message)
      .filter(Boolean)
    if (messages.length) return messages.join('；')
  }
  if (typeof detail === 'string' && detail.trim()) return detail
  return fallback
}

async function requestJson(path, options = {}) {
  const response = await fetch(`${API_BASE}${path}`, options)
  const text = await response.text()
  let data = null
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = null
    }
  }

  if (!response.ok) {
    throw new Error(
      formatErrorDetail(data?.detail, `请求失败（状态码 ${response.status}）`)
    )
  }
  return data
}

export function listSessions() {
  return requestJson('/api/sessions')
}

export function createSession() {
  return requestJson('/api/sessions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  })
}

export function getSession(sessionId) {
  return requestJson(`/api/sessions/${sessionId}`)
}

export function deleteSession(sessionId) {
  return requestJson(`/api/sessions/${sessionId}`, {
    method: 'DELETE',
  })
}

export function renameSession(sessionId, title) {
  return requestJson(`/api/sessions/${sessionId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title }),
  })
}

export function withdrawLatestUserMessage(sessionId) {
  return requestJson(`/api/sessions/${sessionId}/messages/latest-user`, {
    method: 'DELETE',
  })
}

function parseSSEBlock(block) {
  let event = 'message'
  const dataLines = []

  for (const line of block.split(/\r?\n/)) {
    if (!line || line.startsWith(':')) continue

    const colonIndex = line.indexOf(':')
    const field = colonIndex === -1 ? line : line.slice(0, colonIndex)
    let value = colonIndex === -1 ? '' : line.slice(colonIndex + 1)
    if (value.startsWith(' ')) value = value.slice(1)

    if (field === 'event') {
      event = value
    } else if (field === 'data') {
      dataLines.push(value)
    }
  }

  if (!dataLines.length) return null

  const rawData = dataLines.join('\n')
  let data
  try {
    data = JSON.parse(rawData)
  } catch {
    throw new Error('SSE 数据格式异常')
  }
  return { event, data }
}

export async function* streamChatMessage(
  sessionId,
  content,
  { useRag = false, signal } = {}
) {
  const response = await fetch(
    `${API_BASE}/api/sessions/${sessionId}/messages/stream`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content, use_rag: useRag }),
      signal,
    }
  )

  if (!response.ok) {
    const text = await response.text()
    let data = null
    if (text) {
      try {
        data = JSON.parse(text)
      } catch {
        data = null
      }
    }
    throw new Error(
      formatErrorDetail(data?.detail, `请求失败（状态码 ${response.status}）`)
    )
  }

  if (!response.body) {
    throw new Error('当前浏览器不支持流式响应')
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8')
  let buffer = ''
  let finished = false

  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) {
        finished = true
        break
      }

      buffer += decoder.decode(value, { stream: true })
      const blocks = buffer.split(/\r?\n\r?\n/)
      buffer = blocks.pop() ?? ''

      for (const block of blocks) {
        const parsed = parseSSEBlock(block)
        if (parsed) yield parsed
      }
    }

    buffer += decoder.decode()
    if (buffer.trim()) {
      const parsed = parseSSEBlock(buffer)
      if (parsed) yield parsed
    }
  } finally {
    if (!finished) {
      try {
        await reader.cancel()
      } catch {
        // 连接已经中断时忽略取消失败
      }
    }
  }
}
