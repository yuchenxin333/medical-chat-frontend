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
import ChatComposer from './components/ChatComposer.vue'
import ChatMessage from './components/ChatMessage.vue'
import SessionSidebar from './components/SessionSidebar.vue'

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
let thinkingTimer = null
const thinkingElapsed = ref(0)

function startThinkingTimer() {
  stopThinkingTimer()
  const startAt = Date.now()
  thinkingElapsed.value = 0
  thinkingTimer = setInterval(() => {
    thinkingElapsed.value = Math.floor((Date.now() - startAt) / 1000)
  }, 250)
}

function stopThinkingTimer() {
  if (thinkingTimer !== null) {
    clearInterval(thinkingTimer)
    thinkingTimer = null
  }
}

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

function normalizeMessage(item) {
  return {
    id: item.id ?? null,
    role: item.role,
    content: item.content || '',
    reasoning_content: item.reasoning_content || '',
    citations: Array.isArray(item.citations) ? item.citations : [],
    answer_mode: item.answer_mode || '',
    tools: Array.isArray(item.tool_events) ? item.tool_events : [],
    streaming: false,
  }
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
      tools: [],
      streaming: true,
    })
    startThinkingTimer()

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
      } else if (event === 'tool') {
        if (!Array.isArray(assistant.tools)) assistant.tools = []
        assistant.tools.push(data)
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
    stopThinkingTimer()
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
  stopThinkingTimer()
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

      <SessionSidebar
        :sessions="sessions"
        :current-session-id="currentSessionId"
        :editing-session-id="editingSessionId"
        :editing-title="editingTitle"
        :sidebar-collapsed="sidebarCollapsed"
        :mobile-sidebar-open="mobileSidebarOpen"
        :is-loading="isLoading"
        :loading-sessions="loadingSessions"
        :loading-history="loadingHistory"
        @toggle-sidebar="handleSidebarToggle"
        @create="createNewSession"
        @select="selectSession"
        @start-rename="startRename"
        @cancel-rename="cancelRename"
        @submit-rename="submitRename"
        @update-editing-title="editingTitle = $event"
        @remove-session="removeSession"
      />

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
            <ChatMessage
              v-for="(msg, index) in messages"
              :key="msg.id || `local-${index}`"
              :msg="msg"
              :thinking-elapsed="thinkingElapsed"
            />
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

        <ChatComposer
          v-model="inputText"
          :use-rag="useRag"
          :is-loading="isLoading"
          :loading-history="loadingHistory"
          :loading-sessions="loadingSessions"
          @toggle-rag="toggleRag"
          @send="sendMessage()"
          @stop="stopGeneration"
        />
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
.main {
  min-width: 0;
  border-radius: 15px;
  border: 1px solid rgba(226, 234, 246, 0.95);
  background: #ffffff;
  box-shadow: 0 8px 22px rgba(37, 99, 235, 0.07);
  overflow: hidden;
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
.sidebar-collapsed :deep(.collapse-btn svg) {
  transform: rotate(180deg);
}
.sidebar-collapsed :deep(.new-btn) {
  width: 38px;
  height: 38px;
  min-height: 38px;
  padding: 0;
}
.sidebar-collapsed :deep(.new-btn span) {
  display: none;
}
.sidebar-collapsed :deep(.brand-text),
.sidebar-collapsed :deep(.expanded-only) {
  display: none !important;
}
.sidebar-collapsed :deep(.collapsed-only) {
  display: flex !important;
}
.sidebar-collapsed :deep(.side-head) {
  flex-direction: column;
  gap: 11px;
  padding: 0;
}
.sidebar-collapsed :deep(.brand) {
  justify-content: center;
}
.sidebar-collapsed :deep(.sidebar) {
  align-items: center;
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
  .loading {
    padding-left: 33px;
    font-size: 11px;
  }
  .error-bar {
    margin: 0 10px 8px;
    font-size: 11px;
  }
}
</style>
