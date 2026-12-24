<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  createSession,
  deleteSession,
  getSession,
  listSessions,
  renameSession,
  streamChatMessage,
  withdrawLatestUserMessage,
} from './api'

const DEFAULT_QUICK_QUESTIONS = [
  '高血压饮食要注意什么？',
  '布洛芬能空腹吃吗？',
  '感冒发烧什么时候需要去医院？',
]
const QUICK_STORAGE_KEY = 'medical-quick-habits-v1'
const RAG_STORAGE_KEY = 'medical-rag-enabled-v1'
const HABIT_RULES = [
  {
    question: '高血压饮食要注意什么？',
    pattern: /高血压|血压|降压|限盐|吃盐|咸菜|饮食/,
  },
  {
    question: '布洛芬能空腹吃吗？',
    pattern: /布洛芬|止痛药|退烧药|空腹|饭前|饭后|用药/,
  },
  {
    question: '感冒发烧什么时候需要去医院？',
    pattern: /感冒|发烧|发热|咳嗽|咽痛|流感|医院|就医|急诊/,
  },
]

function readRagPreference() {
  try {
    const raw = localStorage.getItem(RAG_STORAGE_KEY)
    if (raw === null) return true
    return raw === 'true'
  } catch {
    return true
  }
}

function readHabitStats() {
  try {
    const raw = localStorage.getItem(QUICK_STORAGE_KEY)
    const data = raw ? JSON.parse(raw) : {}
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {}
  } catch {
    return {}
  }
}

let habitStats = readHabitStats()

function buildQuickQuestions() {
  const candidates = new Set(DEFAULT_QUICK_QUESTIONS)
  Object.keys(habitStats).forEach((question) => {
    if (habitStats[question]?.count > 0) candidates.add(question)
  })
  return [...candidates]
    .sort((a, b) => {
      const statA = habitStats[a] || {}
      const statB = habitStats[b] || {}
      if ((statB.count || 0) !== (statA.count || 0)) {
        return (statB.count || 0) - (statA.count || 0)
      }
      if ((statB.last || 0) !== (statA.last || 0)) {
        return (statB.last || 0) - (statA.last || 0)
      }
      const defaultA = DEFAULT_QUICK_QUESTIONS.indexOf(a)
      const defaultB = DEFAULT_QUICK_QUESTIONS.indexOf(b)
      return (defaultA === -1 ? 99 : defaultA) - (defaultB === -1 ? 99 : defaultB)
    })
    .slice(0, 3)
}

function recordHabit(text) {
  const clean = text.trim()
  if (!clean) return
  const candidates = new Set()
  if (clean.length <= 20) candidates.add(clean)
  HABIT_RULES.forEach((rule) => {
    if (rule.pattern.test(clean)) candidates.add(rule.question)
  })
  if (!candidates.size) return

  const now = Date.now()
  candidates.forEach((question) => {
    const previous = habitStats[question] || { count: 0, last: 0 }
    habitStats[question] = {
      count: (previous.count || 0) + 1,
      last: now,
    }
  })

  const pruned = Object.entries(habitStats)
    .sort(
      (a, b) =>
        (b[1].count || 0) - (a[1].count || 0) ||
        (b[1].last || 0) - (a[1].last || 0)
    )
    .slice(0, 30)
  habitStats = Object.fromEntries(pruned)
  try {
    localStorage.setItem(QUICK_STORAGE_KEY, JSON.stringify(habitStats))
  } catch {
    // 本地存储不可用时，本次页面内仍然生效
  }
  quickQuestions.value = buildQuickQuestions()
}

const sessions = ref([])
const currentSessionId = ref(null)
const messages = ref([])
const inputText = ref('')
const isLoading = ref(false)
const loadingSessions = ref(false)
const loadingHistory = ref(false)
const errorMsg = ref('')
const chatBox = ref(null)
const sidebarCollapsed = ref(false)
const mobileSidebarOpen = ref(false)
const isMobile = ref(false)
const useRag = ref(readRagPreference())
const editingSessionId = ref(null)
const editingTitle = ref('')
const quickQuestions = ref(buildQuickQuestions())
let controller = null

const currentSession = computed(
  () => sessions.value.find((item) => item.id === currentSessionId.value) || null
)

function describeError(err, fallback) {
  const message = err?.message || ''
  if (['Failed to fetch', 'Load failed', 'NetworkError'].includes(message)) {
    return '无法连接后端，请确认后端已启动且已配置跨域（CORS）。'
  }
  return message || fallback
}

function formatTime(value) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const now = new Date()
  if (date.toDateString() === now.toDateString()) {
    return date.toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
    })
  }
  return date.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })
}

function formatScore(score) {
  return typeof score === 'number' && Number.isFinite(score)
    ? score.toFixed(2)
    : ''
}

function normalizeMessage(item) {
  return {
    id: item.id ?? null,
    role: item.role,
    content: item.content || '',
    reasoning_content: item.reasoning_content || '',
    citations: Array.isArray(item.citations) ? item.citations : [],
    answer_mode: item.answer_mode || '',
    streaming: false,
  }
}

const ANSWER_MODE_LABELS = {
  knowledge_base: '知识库资料',
  general_fallback: '通用模型回答（未命中知识库）',
  general: '通用模型回答',
}

function answerModeLabel(msg) {
  return ANSWER_MODE_LABELS[msg.answer_mode] || ''
}

function hasChatReference(msg) {
  return (
    Array.isArray(msg.citations) &&
    msg.citations.some((item) => item?.source_type === 'chat_reference')
  )
}

function syncViewport() {
  if (typeof window === 'undefined') return
  isMobile.value = window.innerWidth <= 768
  if (!isMobile.value) mobileSidebarOpen.value = false
}

function handleSidebarToggle() {
  if (isMobile.value) {
    mobileSidebarOpen.value = false
  } else {
    sidebarCollapsed.value = !sidebarCollapsed.value
  }
}

async function scrollToBottom() {
  await nextTick()
  chatBox.value?.scrollTo({
    top: chatBox.value.scrollHeight,
    behavior: 'smooth',
  })
}

watch(
  [
    () => messages.value.length,
    () => messages.value[messages.value.length - 1]?.content,
    () => messages.value[messages.value.length - 1]?.reasoning_content,
    isLoading,
  ],
  scrollToBottom
)

async function loadSessions(autoSelect = false) {
  loadingSessions.value = true
  try {
    const data = await listSessions()
    sessions.value = Array.isArray(data?.items) ? data.items : []
    if (autoSelect && !currentSessionId.value && sessions.value.length > 0) {
      await selectSession(sessions.value[0].id)
    }
  } catch (err) {
    errorMsg.value = describeError(err, '加载会话列表失败')
  } finally {
    loadingSessions.value = false
  }
}

async function refreshSessions() {
  try {
    const data = await listSessions()
    sessions.value = Array.isArray(data?.items) ? data.items : []
  } catch {
    // 后台刷新失败不打断当前对话
  }
}

function createNewSession() {
  if (isLoading.value || loadingHistory.value) return
  errorMsg.value = ''
  currentSessionId.value = null
  messages.value = []
  inputText.value = ''
  editingSessionId.value = null
  editingTitle.value = ''
  mobileSidebarOpen.value = false
}

async function selectSession(sessionId) {
  if (isLoading.value || loadingHistory.value) return
  if (sessionId === currentSessionId.value) {
    mobileSidebarOpen.value = false
    return
  }

  errorMsg.value = ''
  loadingHistory.value = true
  try {
    const data = await getSession(sessionId)
    currentSessionId.value = data.session.id
    messages.value = (data.messages || []).map(normalizeMessage)
  } catch (err) {
    errorMsg.value = describeError(err, '加载历史消息失败')
  } finally {
    loadingHistory.value = false
    mobileSidebarOpen.value = false
  }
}

function startRename(session) {
  if (isLoading.value || loadingHistory.value) return
  editingSessionId.value = session.id
  editingTitle.value = session.title || '新对话'
  nextTick(() => {
    const input = document.getElementById(`rename-input-${session.id}`)
    input?.focus()
    input?.select()
  })
}

function cancelRename() {
  editingSessionId.value = null
  editingTitle.value = ''
}

async function submitRename() {
  const sessionId = editingSessionId.value
  if (!sessionId) return
  const title = editingTitle.value.trim()
  if (!title) {
    errorMsg.value = '会话名称不能为空。'
    return
  }
  const target = sessions.value.find((item) => item.id === sessionId)
  if (target && target.title === title) {
    cancelRename()
    return
  }

  try {
    const updated = await renameSession(sessionId, title)
    sessions.value = sessions.value.map((item) =>
      item.id === sessionId ? { ...item, ...updated } : item
    )
    errorMsg.value = ''
    cancelRename()
  } catch (err) {
    errorMsg.value = describeError(err, '重命名会话失败')
  }
}

async function removeSession(session) {
  if (isLoading.value || loadingHistory.value) return
  const label = session.title || '新对话'
  if (!window.confirm(`删除会话「${label}」吗？此操作不可恢复。`)) return

  errorMsg.value = ''
  try {
    await deleteSession(session.id)
    sessions.value = sessions.value.filter((item) => item.id !== session.id)
    if (editingSessionId.value === session.id) cancelRename()
    if (currentSessionId.value === session.id) {
      currentSessionId.value = null
      messages.value = []
      if (sessions.value.length > 0) {
        await selectSession(sessions.value[0].id)
      }
    }
  } catch (err) {
    errorMsg.value = describeError(err, '删除会话失败')
  }
}

function toggleRag() {
  useRag.value = !useRag.value
  try {
    localStorage.setItem(RAG_STORAGE_KEY, String(useRag.value))
  } catch {
    // 本地存储不可用时仅在当前页面生效
  }
}

function stopGeneration() {
  controller?.abort()
}

async function sendMessage(customText) {
  const rawText =
    typeof customText === 'string' ? customText : inputText.value
  const text = rawText.trim()
  if (!text || isLoading.value || loadingHistory.value) return

  errorMsg.value = ''
  const fromInput = typeof customText !== 'string'
  if (fromInput) inputText.value = ''
  recordHabit(text)

  isLoading.value = true
  controller = new AbortController()
  let sessionId = currentSessionId.value
  let userIndex = -1
  let assistantIndex = -1
  let receivedEvent = false
  let finished = false

  try {
    if (!sessionId) {
      const session = await createSession()
      sessions.value = [
        session,
        ...sessions.value.filter((item) => item.id !== session.id),
      ]
      currentSessionId.value = session.id
      sessionId = session.id
      messages.value = []
    }

    userIndex = messages.value.length
    messages.value.push({
      role: 'user',
      content: text,
      reasoning_content: '',
      citations: [],
      answer_mode: '',
      streaming: false,
    })

    assistantIndex = messages.value.length
    messages.value.push({
      role: 'assistant',
      content: '',
      reasoning_content: '',
      citations: [],
      answer_mode: '',
      streaming: true,
    })

    let streamError = ''
    for await (const { event, data } of streamChatMessage(sessionId, text, {
      useRag: useRag.value,
      signal: controller.signal,
    })) {
      receivedEvent = true
      const assistant = messages.value[assistantIndex]
      if (!assistant) break

      if (event === 'thinking') {
        assistant.reasoning_content += data.delta || ''
      } else if (event === 'delta') {
        assistant.content += data.delta || ''
      } else if (event === 'sources') {
        assistant.citations = Array.isArray(data.sources) ? data.sources : []
        if (data.answer_mode) assistant.answer_mode = data.answer_mode
      } else if (event === 'usage') {
        assistant.usage = data
      } else if (event === 'done') {
        assistant.id = data.message_id ?? assistant.id
        assistant.model = data.model ?? ''
        assistant.finish_reason = data.finish_reason ?? ''
        assistant.answer_mode = data.answer_mode ?? assistant.answer_mode
        assistant.streaming = false
        finished = true
      } else if (event === 'error') {
        streamError = data.detail || '生成回答时出错，请稍后重试'
        assistant.streaming = false
        break
      }
    }

    if (streamError) {
      errorMsg.value = streamError
      const assistant = messages.value[assistantIndex]
      if (assistant && !assistant.content && !assistant.reasoning_content) {
        messages.value.splice(assistantIndex, 1)
      }
    } else if (!finished) {
      const assistant = messages.value[assistantIndex]
      if (assistant) assistant.streaming = false
      errorMsg.value = '连接提前结束，回答可能不完整，请重试。'
    } else {
      await refreshSessions()
    }
  } catch (err) {
    const assistant = messages.value[assistantIndex]
    if (err?.name === 'AbortError') {
      if (assistant) assistant.streaming = false
      const assistantHasOutput = Boolean(
        assistant && (assistant.content || assistant.reasoning_content)
      )
      if (!assistantHasOutput) {
        let withdrawn = !sessionId
        if (sessionId) {
          try {
            const result = await withdrawLatestUserMessage(sessionId)
            withdrawn = Boolean(result?.withdrawn)
          } catch (withdrawErr) {
            errorMsg.value = describeError(withdrawErr, '撤回提问失败，请重试')
          }
        }
        if (withdrawn) {
          if (assistant && messages.value[assistantIndex] === assistant) {
            messages.value.splice(assistantIndex, 1)
          }
          if (userIndex >= 0 && messages.value[userIndex]?.role === 'user') {
            messages.value.splice(userIndex, 1)
          }
          inputText.value = text
        } else if (assistant) {
          messages.value.splice(assistantIndex, 1)
        }
      }
    } else {
      errorMsg.value = describeError(err, '发送消息失败')
      if (!receivedEvent) {
        if (assistant?.streaming) {
          messages.value.splice(assistantIndex, 1)
        }
        if (userIndex >= 0 && messages.value[userIndex]?.role === 'user') {
          messages.value.splice(userIndex, 1)
        }
        if (fromInput) inputText.value = text
      } else if (assistant) {
        assistant.streaming = false
        if (!assistant.content && !assistant.reasoning_content) {
          messages.value.splice(assistantIndex, 1)
        }
      }
    }
  } finally {
    controller = null
    isLoading.value = false
  }
}

onMounted(() => {
  syncViewport()
  window.addEventListener('resize', syncViewport)
  loadSessions(true)
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', syncViewport)
  controller?.abort()
})
</script>

<template>
  <div class="app-page">
    <div :class="['app-shell', { 'sidebar-collapsed': sidebarCollapsed && !isMobile }]">
      <div
        v-if="mobileSidebarOpen"
        class="sidebar-backdrop"
        @click="mobileSidebarOpen = false"
      ></div>

      <aside :class="['sidebar', { 'mobile-open': mobileSidebarOpen }]">
        <div class="side-head">
          <div class="brand">
            <span class="brand-mark" aria-hidden="true">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none">
                <path
                  d="M12 2.8c.8 5.1 2.7 7 7.8 7.8-5.1.8-7 2.7-7.8 7.8-.8-5.1-2.7-7-7.8-7.8 5.1-.8 7-2.7 7.8-7.8Z"
                  fill="currentColor"
                />
              </svg>
            </span>
            <span class="brand-text">医疗 AI 助手</span>
          </div>
          <button
            type="button"
            class="icon-btn collapse-btn"
            :aria-label="sidebarCollapsed ? '展开侧栏' : '收起侧栏'"
            :title="sidebarCollapsed ? '展开侧栏' : '收起侧栏'"
            @click="handleSidebarToggle"
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M14.5 6.5 9 12l5.5 5.5"
                stroke="currentColor"
                stroke-width="1.8"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
          </button>
        </div>

        <button
          type="button"
          class="new-btn"
          title="新建对话"
          :disabled="isLoading || loadingHistory"
          @click="createNewSession"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M12 5v14M5 12h14"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
            />
          </svg>
          <span>新建对话</span>
        </button>

        <div class="side-label expanded-only">最近会话</div>
        <div class="session-list expanded-only">
          <div v-if="loadingSessions" class="side-empty">加载中...</div>
          <div v-else-if="sessions.length === 0" class="side-empty">
            还没有会话
          </div>
          <div
            v-for="session in sessions"
            :key="session.id"
            :class="['session', { active: session.id === currentSessionId }]"
          >
            <div v-if="editingSessionId === session.id" class="session-edit">
              <input
                :id="`rename-input-${session.id}`"
                v-model="editingTitle"
                type="text"
                maxlength="100"
                aria-label="会话名称"
                @keydown.enter.prevent="submitRename"
                @keydown.esc="cancelRename"
              />
              <button
                type="button"
                class="icon-btn"
                aria-label="保存名称"
                title="保存"
                @click.stop="submitRename"
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path
                    d="m5 12.5 4.2 4.2L19 7"
                    stroke="currentColor"
                    stroke-width="1.9"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  />
                </svg>
              </button>
              <button
                type="button"
                class="icon-btn"
                aria-label="取消重命名"
                title="取消"
                @click.stop="cancelRename"
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path
                    d="m6 6 12 12M18 6 6 18"
                    stroke="currentColor"
                    stroke-width="1.8"
                    stroke-linecap="round"
                  />
                </svg>
              </button>
            </div>
            <template v-else>
              <button
                type="button"
                class="session-select"
                :disabled="isLoading || loadingHistory"
                @click="selectSession(session.id)"
              >
                <span class="session-title">{{ session.title || '新对话' }}</span>
                <span class="session-time">{{ formatTime(session.updated_at) }}</span>
              </button>
              <div class="session-actions">
                <button
                  type="button"
                  class="icon-btn"
                  :disabled="isLoading || loadingHistory"
                  aria-label="重命名会话"
                  title="重命名"
                  @click.stop="startRename(session)"
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path
                      d="m4 20 4.2-1 10.9-10.9a2.1 2.1 0 0 0-3-3L5.2 16 4 20Z"
                      stroke="currentColor"
                      stroke-width="1.7"
                      stroke-linejoin="round"
                    />
                    <path
                      d="m14.2 7.1 2.9 2.9"
                      stroke="currentColor"
                      stroke-width="1.7"
                      stroke-linecap="round"
                    />
                  </svg>
                </button>
                <button
                  type="button"
                  class="icon-btn danger"
                  :disabled="isLoading || loadingHistory"
                  aria-label="删除会话"
                  title="删除"
                  @click.stop="removeSession(session)"
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path
                      d="M5 7h14M9 7V5h6v2M7 7l.8 12h8.4L17 7"
                      stroke="currentColor"
                      stroke-width="1.7"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                    />
                  </svg>
                </button>
              </div>
            </template>
          </div>
        </div>

        <div class="rail-list collapsed-only" aria-label="最近会话">
          <button
            v-for="session in sessions.slice(0, 3)"
            :key="session.id"
            type="button"
            :class="['rail-dot', { active: session.id === currentSessionId }]"
            :title="session.title || '新对话'"
            :aria-label="session.title || '新对话'"
            :disabled="isLoading || loadingHistory"
            @click="selectSession(session.id)"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M5 6.5h14v9H9l-4 3v-12Z"
                stroke="currentColor"
                stroke-width="1.7"
                stroke-linejoin="round"
              />
            </svg>
          </button>
        </div>
      </aside>

      <main class="main">
        <header class="mobile-header">
          <button
            type="button"
            class="icon-btn mobile-menu-btn"
            aria-label="打开侧边栏"
            @click="mobileSidebarOpen = true"
          >
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M4 7h16M4 12h16M4 17h16"
                stroke="currentColor"
                stroke-width="1.8"
                stroke-linecap="round"
              />
            </svg>
          </button>
          <div class="mobile-brand">
            <span class="brand-mark small" aria-hidden="true">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none">
                <path
                  d="M12 2.8c.8 5.1 2.7 7 7.8 7.8-5.1.8-7 2.7-7.8 7.8-.8-5.1-2.7-7-7.8-7.8 5.1-.8 7-2.7 7.8-7.8Z"
                  fill="currentColor"
                />
              </svg>
            </span>
            <span class="mobile-title">医疗 AI 助手</span>
          </div>
        </header>

        <div
          ref="chatBox"
          :class="['chat-scroll', { 'is-empty': messages.length === 0 && !loadingHistory }]"
        >
          <div v-if="loadingHistory" class="history-loading">
            正在加载历史消息...
          </div>

          <div v-else-if="messages.length === 0" class="welcome">
            <div class="greeting-bubble">
              <div class="greeting-main">
                <span class="greeting-badge" aria-hidden="true">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
                    <path
                      d="M12 2.8c.8 5.1 2.7 7 7.8 7.8-5.1.8-7 2.7-7.8 7.8-.8-5.1-2.7-7-7.8-7.8 5.1-.8 7-2.7 7.8-7.8Z"
                      fill="currentColor"
                    />
                  </svg>
                </span>
                <span>嗨，我是医疗 AI 助手</span>
              </div>
              <div class="greeting-sub">哪里不舒服，直接问我吧</div>
            </div>
            <div class="quick-list">
              <button
                v-for="q in quickQuestions"
                :key="q"
                type="button"
                class="quick-btn"
                :disabled="isLoading"
                :title="q"
                @click="sendMessage(q)"
              >
                {{ q }}
              </button>
            </div>
          </div>

          <template v-else>
            <div
              v-for="(msg, index) in messages"
              :key="msg.id || `local-${index}`"
              :class="['msg-row', msg.role]"
            >
              <div class="avatar">{{ msg.role === 'user' ? '我' : 'AI' }}</div>
              <div class="bubble">
                <div class="role-tag">
                  {{ msg.role === 'user' ? '我' : 'AI 助手' }}
                </div>
                <div
                  v-if="msg.role === 'assistant' && (answerModeLabel(msg) || hasChatReference(msg))"
                  class="answer-meta"
                >
                  <span
                    v-if="answerModeLabel(msg)"
                    :class="['answer-mode-tag', msg.answer_mode]"
                  >
                    {{ answerModeLabel(msg) }}
                  </span>
                  <span v-if="hasChatReference(msg)" class="answer-mode-tag chat-ref">
                    含历史聊天参考（未经医学审核）
                  </span>
                </div>
                <details
                  v-if="msg.role === 'assistant' && msg.reasoning_content"
                  class="thinking"
                >
                  <summary>思考过程</summary>
                  <div class="thinking-text">{{ msg.reasoning_content }}</div>
                </details>
                <div v-if="msg.content || msg.streaming" class="content">
                  {{ msg.content || '正在思考...' }}
                </div>
                <div
                  v-if="msg.role === 'assistant' && msg.citations.length > 0"
                  class="sources"
                >
                  <div class="sources-head">
                    <span>参考来源</span>
                    <span class="sources-count">命中 {{ msg.citations.length }} 条资料</span>
                  </div>
                  <component
                    :is="source.url ? 'a' : 'div'"
                    v-for="(source, sourceIndex) in msg.citations"
                    :key="source.chunk_id || sourceIndex"
                    class="source-card"
                    :href="source.url || undefined"
                    :target="source.url ? '_blank' : undefined"
                    :rel="source.url ? 'noopener noreferrer' : undefined"
                  >
                    <div class="source-main">
                      <div class="source-title">
                        {{ source.source_title || '知识库资料' }}
                      </div>
                      <div v-if="source.section" class="source-meta">
                        {{ source.section }}
                      </div>
                    </div>
                    <span v-if="formatScore(source.score)" class="source-score">
                      {{ formatScore(source.score) }}
                    </span>
                  </component>
                </div>
              </div>
            </div>
            <div v-if="isLoading" class="loading">AI 正在生成中，请稍候...</div>
          </template>
        </div>

        <div v-if="errorMsg" class="error-bar">
          <span>{{ errorMsg }}</span>
          <button
            type="button"
            class="error-close"
            aria-label="关闭错误提示"
            @click="errorMsg = ''"
          >
            ×
          </button>
        </div>

        <div class="composer-wrap">
          <form class="composer" @submit.prevent="sendMessage()">
            <div class="rag-row" :data-on="useRag">
              <div class="rag-label-wrap">
                <button
                  type="button"
                  class="switch-btn"
                  role="switch"
                  :aria-checked="useRag"
                  aria-label="知识库检索开关"
                  @click="toggleRag"
                ></button>
                <span class="rag-label">知识库检索</span>
              </div>
              <span class="rag-status">{{ useRag ? '已开启' : '已关闭' }}</span>
            </div>
            <div class="input-row">
              <input
                v-model="inputText"
                type="text"
                maxlength="4000"
                placeholder="请输入你的健康问题…"
                :disabled="isLoading || loadingHistory || loadingSessions"
              />
              <button
                v-if="isLoading"
                type="button"
                class="stop-btn"
                @click="stopGeneration"
              >
                停止
              </button>
              <button
                v-else
                type="submit"
                class="send-btn"
                :disabled="!inputText.trim() || loadingHistory || loadingSessions"
              >
                发送
              </button>
            </div>
          </form>
          <p class="disclaimer">
            免责声明：本工具仅提供健康科普信息，不构成诊断或治疗建议；如有不适请及时就医。
          </p>
        </div>
      </main>
    </div>
  </div>
</template>

<style scoped>
.app-page {
  --primary: #2563eb;
  --primary-soft: #eff6ff;
  --primary-border: #bfdbfe;
  --grad: linear-gradient(135deg, #4f93ff 0%, #2563eb 55%, #1d4ed8 100%);
  min-height: 100dvh;
  padding: 16px;
  box-sizing: border-box;
  background:
    radial-gradient(720px 380px at 6% 0%, #deeeff, transparent 62%),
    radial-gradient(640px 360px at 100% 100%, #e6f5ff, transparent 62%),
    linear-gradient(135deg, #f3f8ff, #edf4ff);
  color: #111827;
  font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', sans-serif;
  font-size: 13px;
  line-height: 1.5;
}
.app-page,
.app-page * {
  box-sizing: border-box;
}
:where(.app-page) button {
  font: inherit;
  color: inherit;
  cursor: pointer;
}
.app-shell {
  width: 100%;
  max-width: 1240px;
  height: calc(100dvh - 32px);
  min-height: 520px;
  margin: 0 auto;
  display: grid;
  grid-template-columns: clamp(156px, 20%, 208px) minmax(0, 1fr);
  gap: 10px;
  padding: 10px;
  border-radius: 22px;
  background: rgba(255, 255, 255, 0.78);
  border: 1px solid rgba(255, 255, 255, 0.9);
  box-shadow: 0 24px 60px rgba(37, 99, 235, 0.14);
  backdrop-filter: blur(14px);
  transition: grid-template-columns 260ms cubic-bezier(0.22, 0.8, 0.38, 1);
}
.app-shell.sidebar-collapsed {
  grid-template-columns: 58px minmax(0, 1fr);
}
.sidebar,
.main {
  min-width: 0;
  border-radius: 15px;
  border: 1px solid rgba(226, 234, 246, 0.95);
  background: #ffffff;
  box-shadow: 0 8px 22px rgba(37, 99, 235, 0.07);
  overflow: hidden;
}
.sidebar {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 9px;
  background: linear-gradient(180deg, #ffffff 0%, #f8fbff 100%);
  transition: padding 240ms ease, align-items 240ms ease;
}
.side-head {
  min-height: 32px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 0 1px;
}
.brand {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
}
.brand-mark {
  width: 28px;
  height: 28px;
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 9px;
  color: #ffffff;
  background: var(--grad);
  box-shadow: 0 5px 12px rgba(37, 99, 235, 0.28);
}
.brand-mark.small {
  width: 24px;
  height: 24px;
  border-radius: 8px;
}
.brand-text {
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: 13px;
  font-weight: 500;
  color: #111827;
}
.icon-btn {
  width: 28px;
  height: 28px;
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  color: #6b7280;
  transition: background 150ms ease, border-color 150ms ease, color 150ms ease, box-shadow 150ms ease;
}
.icon-btn:hover:not(:disabled) {
  color: #111827;
  background: #f8fbff;
  border-color: #e2eaf6;
}
.icon-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.icon-btn.danger:hover:not(:disabled) {
  color: #dc2626;
  background: #fef2f2;
  border-color: #fecaca;
}
.collapse-btn {
  border-color: #e2eaf6;
  background: #f8fbff;
  color: #4b5563;
}
.collapse-btn:hover:not(:disabled) {
  border-color: var(--primary-border);
  background: var(--primary-soft);
  color: var(--primary);
}
.collapse-btn svg {
  transition: transform 240ms ease;
}
.sidebar-collapsed .collapse-btn svg {
  transform: rotate(180deg);
}
.new-btn {
  width: 100%;
  min-height: 35px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 7px 10px;
  border: none;
  border-radius: 10px;
  background: var(--grad);
  color: #ffffff;
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
  box-shadow: 0 6px 14px rgba(37, 99, 235, 0.25);
  transition: transform 150ms ease, box-shadow 150ms ease, filter 150ms ease;
}
.new-btn:hover:not(:disabled) {
  transform: translateY(-1px);
  filter: brightness(1.04);
  box-shadow: 0 9px 18px rgba(37, 99, 235, 0.32);
}
.new-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.sidebar-collapsed .new-btn {
  width: 38px;
  height: 38px;
  min-height: 38px;
  padding: 0;
}
.sidebar-collapsed .new-btn span {
  display: none;
}
.sidebar-collapsed .brand-text,
.sidebar-collapsed .expanded-only {
  display: none !important;
}
.collapsed-only {
  display: none !important;
}
.sidebar-collapsed .collapsed-only {
  display: flex !important;
}
.sidebar-collapsed .side-head {
  flex-direction: column;
  gap: 11px;
  padding: 0;
}
.sidebar-collapsed .brand {
  justify-content: center;
}
.sidebar {
  align-items: stretch;
}
.sidebar-collapsed .sidebar {
  align-items: center;
}
.side-label {
  padding: 0 4px;
  font-size: 11px;
  color: #9ca3af;
}
.session-list {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
  overflow-y: auto;
}
.side-empty {
  padding: 10px 6px;
  font-size: 12px;
  color: #9ca3af;
}
.session {
  position: relative;
  min-height: 44px;
  display: flex;
  align-items: center;
  gap: 3px;
  padding: 6px 4px 6px 8px;
  border: 1px solid transparent;
  border-radius: 10px;
  transition: background 160ms ease, border-color 160ms ease, box-shadow 160ms ease;
}
.session:hover {
  background: #f8fbff;
  border-color: #e2eaf6;
}
.session.active {
  background: linear-gradient(135deg, #f1f7ff, #e8f2ff);
  border-color: var(--primary-border);
  box-shadow: 0 4px 12px rgba(37, 99, 235, 0.1);
}
.session.active::before {
  content: '';
  position: absolute;
  left: 0;
  top: 10px;
  bottom: 10px;
  width: 3px;
  border-radius: 0 3px 3px 0;
  background: var(--grad);
}
.session-select {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding: 0;
  border: none;
  background: transparent;
  text-align: left;
  cursor: pointer;
}
.session-select:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}
.session-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  font-weight: 500;
  color: #111827;
}
.session-time {
  font-size: 11px;
  color: #9ca3af;
}
.session-actions {
  flex: none;
  display: flex;
  gap: 1px;
  opacity: 0.72;
  transition: opacity 150ms ease;
}
.session:hover .session-actions,
.session.active .session-actions {
  opacity: 1;
}
.session-actions .icon-btn,
.session-edit .icon-btn {
  width: 23px;
  height: 23px;
  border-radius: 6px;
}
.session-edit {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 2px;
}
.session-edit input {
  flex: 1;
  min-width: 0;
  padding: 5px 6px;
  border: 1px solid var(--primary-border);
  border-radius: 6px;
  background: #ffffff;
  color: #111827;
  font-size: 12px;
  outline: none;
  box-shadow: 0 0 0 2px rgba(37, 99, 235, 0.1);
}
.rail-list {
  flex-direction: column;
  gap: 7px;
  padding-top: 2px;
}
.rail-dot {
  width: 36px;
  height: 36px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 1px solid #e2eaf6;
  border-radius: 10px;
  background: #f8fbff;
  color: #6b7280;
  cursor: pointer;
  transition: background 150ms ease, color 150ms ease, border-color 150ms ease;
}
.rail-dot:hover:not(:disabled) {
  background: var(--primary-soft);
  color: var(--primary);
  border-color: var(--primary-border);
}
.rail-dot.active {
  color: var(--primary);
  background: var(--primary-soft);
  border-color: var(--primary-border);
  box-shadow: 0 3px 8px rgba(37, 99, 235, 0.12);
}
.rail-dot:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.main {
  display: flex;
  flex-direction: column;
  background:
    radial-gradient(520px 280px at 50% 28%, rgba(59, 130, 246, 0.08), transparent 72%),
    #ffffff;
}
.mobile-header {
  display: none;
}
.chat-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 22px 26px 14px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.chat-scroll.is-empty {
  align-items: center;
  justify-content: center;
}
.history-loading {
  padding: 48px 0;
  text-align: center;
  color: #6b7280;
  font-size: 13px;
}
.welcome {
  width: 100%;
  max-width: 760px;
  display: flex;
  flex-direction: column;
  align-items: center;
  animation: rise 420ms cubic-bezier(0.22, 0.8, 0.38, 1) both;
}
@keyframes rise {
  from {
    opacity: 0;
    transform: translateY(8px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}
.greeting-bubble {
  padding: 11px 18px;
  border: 1px solid #e2eaf6;
  border-radius: 16px;
  background: linear-gradient(180deg, #ffffff, #f8fbff);
  box-shadow: 0 8px 22px rgba(37, 99, 235, 0.07);
  text-align: center;
}
.greeting-main {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font-size: 14px;
  font-weight: 500;
  line-height: 1.5;
  color: #111827;
}
.greeting-badge {
  width: 15px;
  height: 15px;
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: #2563eb;
  filter: drop-shadow(0 2px 4px rgba(37, 99, 235, 0.25));
}
.greeting-sub {
  margin-top: 2px;
  font-size: 12px;
  line-height: 1.5;
  color: #6b7280;
}
.quick-list {
  width: 100%;
  display: flex;
  flex-wrap: nowrap;
  justify-content: center;
  gap: 10px;
  margin-top: 20px;
}
.quick-btn {
  flex: 0 0 auto;
  padding: 8px 14px;
  font-size: 13px;
  line-height: 1.5;
  color: #2563eb;
  background: #eff6ff;
  border: 1px solid #bfdbfe;
  border-radius: 999px;
  white-space: nowrap;
  transition: background 150ms ease;
}
.quick-btn:hover:not(:disabled) {
  background: #dbeafe;
}
.quick-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.msg-row {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  max-width: 88%;
}
.msg-row.user {
  align-self: flex-end;
  flex-direction: row-reverse;
}
.avatar {
  width: 26px;
  height: 26px;
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  font-size: 11px;
  color: #2563eb;
  background: #eff6ff;
  border: 1px solid #c7d9ff;
}
.user .avatar {
  color: #ffffff;
  background: #2563eb;
  border-color: #2563eb;
}
.bubble {
  min-width: 0;
  padding: 10px 12px;
  border-radius: 13px;
  line-height: 1.6;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  border: 1px solid #e2eaf6;
  background: linear-gradient(180deg, #ffffff, #f9fbff);
  color: #111827;
  box-shadow: 0 4px 12px rgba(37, 99, 235, 0.04);
}
.user .bubble {
  border-color: #2563eb;
  background: linear-gradient(135deg, #3b82f6, #2563eb);
  color: #ffffff;
  box-shadow: 0 5px 14px rgba(37, 99, 235, 0.2);
}
.role-tag {
  margin-bottom: 4px;
  font-size: 11px;
  opacity: 0.7;
}
.answer-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin: 0 0 6px;
  white-space: normal;
}
.answer-mode-tag {
  display: inline-flex;
  align-items: center;
  padding: 1px 7px;
  border-radius: 999px;
  border: 1px solid #dbeafe;
  background: #eff6ff;
  color: #1d4ed8;
  font-size: 10px;
  line-height: 1.6;
}
.answer-mode-tag.general,
.answer-mode-tag.general_fallback {
  border-color: #fde68a;
  background: #fffbeb;
  color: #92400e;
}
.answer-mode-tag.chat-ref {
  border-color: #e9d5ff;
  background: #faf5ff;
  color: #7e22ce;
}
.thinking {
  margin-bottom: 8px;
  padding: 6px 8px;
  border: 1px dashed #d1d5db;
  border-radius: 8px;
  background: #ffffff;
  color: #6b7280;
  font-size: 11px;
  white-space: normal;
}
.thinking summary {
  cursor: pointer;
}
.thinking-text {
  margin-top: 6px;
  white-space: pre-wrap;
  line-height: 1.5;
}
.content {
  font-size: 14px;
}
.sources {
  margin-top: 10px;
  padding-top: 9px;
  border-top: 1px solid #e2eaf6;
  white-space: normal;
}
.sources-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
  font-size: 11px;
  color: #6b7280;
}
.sources-count {
  padding: 1px 7px;
  border-radius: 999px;
  border: 1px solid #a7f3d0;
  background: #ecfdf5;
  color: #047857;
  font-size: 10px;
  white-space: nowrap;
}
.source-card {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
  margin-top: 5px;
  padding: 7px 8px;
  border: 1px solid #e2eaf6;
  border-radius: 8px;
  background: #f8fbff;
  color: #111827;
  text-decoration: none;
  transition: border-color 150ms ease, background 150ms ease;
}
a.source-card:hover {
  border-color: #bfdbfe;
  background: #eff6ff;
}
.source-main {
  min-width: 0;
}
.source-title {
  display: -webkit-box;
  overflow: hidden;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  font-size: 11px;
  font-weight: 500;
  line-height: 1.45;
}
.source-meta {
  margin-top: 2px;
  font-size: 10px;
  color: #6b7280;
}
.source-score {
  flex: none;
  padding: 2px 7px;
  border-radius: 999px;
  background: #ecfdf5;
  color: #047857;
  font-size: 10px;
}
.loading {
  padding-left: 36px;
  font-size: 12px;
  color: #6b7280;
}
.error-bar {
  margin: 0 16px 8px;
  padding: 8px 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  border: 1px solid #fecaca;
  border-radius: 10px;
  background: #fef2f2;
  color: #dc2626;
  font-size: 12px;
}
.error-close {
  flex: none;
  padding: 0 2px;
  border: none;
  background: transparent;
  color: #dc2626;
  font-size: 16px;
  line-height: 1;
}
.composer-wrap {
  padding: 0 16px 12px;
}
.composer {
  max-width: 820px;
  margin: 0 auto;
  padding: 10px 12px 11px 14px;
  border-radius: 16px;
  border: 1px solid #d9e7fb;
  background: rgba(255, 255, 255, 0.9);
  box-shadow: 0 12px 30px rgba(37, 99, 235, 0.1);
  backdrop-filter: blur(10px);
}
.rag-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 8px;
}
.rag-label-wrap {
  min-width: 0;
  display: inline-flex;
  align-items: center;
  gap: 7px;
}
.rag-label {
  font-size: 12px;
  color: #111827;
  white-space: nowrap;
}
.switch-btn {
  width: 32px;
  height: 18px;
  flex: none;
  position: relative;
  padding: 0;
  border: none;
  border-radius: 999px;
  background: #cbd5e1;
  transition: background 180ms ease, box-shadow 180ms ease;
}
.switch-btn::after {
  content: '';
  position: absolute;
  top: 2px;
  left: 2px;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: #ffffff;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.22);
  transition: transform 180ms ease;
}
.switch-btn[aria-checked='true'] {
  background: var(--grad);
  box-shadow: 0 2px 8px rgba(37, 99, 235, 0.32);
}
.switch-btn[aria-checked='true']::after {
  transform: translateX(14px);
}
.rag-status {
  flex: none;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid var(--primary-border);
  background: var(--primary-soft);
  color: var(--primary);
  font-size: 11px;
  white-space: nowrap;
}
.rag-row[data-on='false'] .rag-status {
  color: #6b7280;
  border-color: #e2eaf6;
  background: #f8fbff;
}
.input-row {
  display: flex;
  align-items: stretch;
  gap: 8px;
}
.input-row input {
  flex: 1;
  min-width: 0;
  padding: 10px 12px;
  border: 1px solid #cfdcf0;
  border-radius: 10px;
  background: #ffffff;
  color: #111827;
  font-size: 14px;
  outline: none;
  box-shadow: inset 0 1px 2px rgba(15, 23, 42, 0.03);
  transition: border-color 150ms ease, box-shadow 150ms ease;
}
.input-row input:focus {
  border-color: #93c5fd;
  box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.12);
}
.input-row input::placeholder {
  color: #9ca3af;
}
.input-row input:disabled {
  background: #f8fbff;
  cursor: not-allowed;
}
.send-btn,
.stop-btn {
  flex: none;
  padding: 10px 20px;
  border: none;
  border-radius: 10px;
  color: #ffffff;
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
  transition: transform 150ms ease, box-shadow 150ms ease, filter 150ms ease;
}
.send-btn {
  background: var(--grad);
  box-shadow: 0 6px 14px rgba(37, 99, 235, 0.26);
}
.send-btn:hover:not(:disabled) {
  transform: translateY(-1px);
  filter: brightness(1.04);
  box-shadow: 0 9px 18px rgba(37, 99, 235, 0.32);
}
.send-btn:disabled {
  background: #93c5fd;
  box-shadow: none;
  cursor: not-allowed;
  transform: none;
  filter: none;
}
.stop-btn {
  background: #ef4444;
  box-shadow: 0 6px 14px rgba(239, 68, 68, 0.22);
}
.stop-btn:hover {
  background: #dc2626;
}
.disclaimer {
  max-width: 820px;
  margin: 7px auto 0;
  text-align: center;
  font-size: 12px;
  line-height: 1.45;
  color: #9ca3af;
}
.mobile-header {
  flex: none;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  border-bottom: 1px solid #e2eaf6;
  background: linear-gradient(180deg, #ffffff, #f9fbff);
}
.mobile-menu-btn {
  width: 32px;
  height: 32px;
}
.mobile-brand {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 7px;
}
.mobile-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  font-weight: 500;
}
.sidebar-backdrop {
  display: none;
}

@media (prefers-reduced-motion: reduce) {
  .app-page *,
  .app-page *::before,
  .app-page *::after {
    animation: none !important;
    transition: none !important;
  }
}

@media (max-width: 768px) {
  .app-page {
    padding: 0;
    background: #ffffff;
  }
  .app-shell {
    height: 100dvh;
    min-height: 0;
    max-width: none;
    display: block;
    padding: 0;
    border: none;
    border-radius: 0;
    background: #ffffff;
    box-shadow: none;
    backdrop-filter: none;
  }
  .main {
    height: 100dvh;
    border: none;
    border-radius: 0;
    box-shadow: none;
  }
  .mobile-header {
    display: flex;
  }
  .sidebar-backdrop {
    display: block;
    position: fixed;
    inset: 0;
    z-index: 50;
    background: rgba(15, 23, 42, 0.35);
    backdrop-filter: blur(2px);
  }
  .sidebar {
    position: fixed;
    top: 0;
    left: 0;
    bottom: 0;
    z-index: 60;
    width: 252px;
    max-width: 82vw;
    border-radius: 0 16px 16px 0;
    transform: translateX(-105%);
    transition: transform 240ms cubic-bezier(0.22, 0.8, 0.38, 1);
    box-shadow: 8px 0 30px rgba(15, 23, 42, 0.16);
    padding: 12px 10px;
  }
  .sidebar.mobile-open {
    transform: translateX(0);
  }
  .sidebar .session-actions {
    opacity: 1;
  }
  .chat-scroll {
    padding: 14px 12px 10px;
  }
  .chat-scroll.is-empty {
    padding: 14px 12px 10px;
    justify-content: center;
  }
  .welcome {
    max-width: 100%;
  }
  .greeting-bubble {
    padding: 9px 15px;
    border-radius: 14px;
  }
  .greeting-main {
    font-size: 13px;
  }
  .greeting-sub {
    font-size: 11px;
  }
  .quick-list {
    gap: 4px;
    margin-top: 18px;
  }
  .quick-btn {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    padding: 4px clamp(3px, 1.1vw, 5px);
    font-size: clamp(7.5px, 2.35vw, 9px);
    line-height: 1.4;
    letter-spacing: -0.15px;
  }
  .msg-row {
    max-width: 92%;
  }
  .bubble {
    padding: 9px 11px;
  }
  .content {
    font-size: 13px;
  }
  .loading {
    padding-left: 33px;
    font-size: 11px;
  }
  .composer-wrap {
    padding: 0 10px 10px;
  }
  .composer {
    padding: 8px 10px 9px 11px;
    border-radius: 14px;
  }
  .rag-row {
    margin-bottom: 7px;
    gap: 6px;
  }
  .rag-label {
    font-size: 11px;
  }
  .rag-status {
    padding: 2px 7px;
    font-size: 11px;
  }
  .switch-btn {
    width: 28px;
    height: 16px;
  }
  .switch-btn::after {
    width: 12px;
    height: 12px;
  }
  .switch-btn[aria-checked='true']::after {
    transform: translateX(12px);
  }
  .input-row {
    gap: 6px;
  }
  .input-row input {
    padding: 9px 10px;
    border-radius: 9px;
    font-size: 12px;
  }
  .send-btn,
  .stop-btn {
    padding: 9px 13px;
    border-radius: 9px;
    font-size: 12px;
  }
  .disclaimer {
    margin-top: 7px;
    font-size: 11px;
  }
  .error-bar {
    margin: 0 10px 8px;
    font-size: 11px;
  }
}
</style>
