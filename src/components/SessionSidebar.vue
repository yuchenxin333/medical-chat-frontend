<script setup>
defineProps({
  sessions: { type: Array, default: () => [] },
  currentSessionId: { type: Number, default: null },
  editingSessionId: { type: Number, default: null },
  editingTitle: { type: String, default: '' },
  sidebarCollapsed: { type: Boolean, default: false },
  mobileSidebarOpen: { type: Boolean, default: false },
  isLoading: { type: Boolean, default: false },
  loadingSessions: { type: Boolean, default: false },
  loadingHistory: { type: Boolean, default: false },
})

const emit = defineEmits([
  'toggle-sidebar',
  'create',
  'select',
  'start-rename',
  'cancel-rename',
  'submit-rename',
  'update-editing-title',
  'remove-session',
])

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
</script>

<template>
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
        @click="emit('toggle-sidebar')"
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
      @click="emit('create')"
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
            :value="editingTitle"
            type="text"
            maxlength="100"
            aria-label="会话名称"
            @input="emit('update-editing-title', $event.target.value)"
            @keydown.enter.prevent="emit('submit-rename')"
            @keydown.esc="emit('cancel-rename')"
          />
          <button
            type="button"
            class="icon-btn"
            aria-label="保存名称"
            title="保存"
            @click.stop="emit('submit-rename')"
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
            @click.stop="emit('cancel-rename')"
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
            @click="emit('select', session.id)"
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
              @click.stop="emit('start-rename', session)"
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
              @click.stop="emit('remove-session', session)"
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
        @click="emit('select', session.id)"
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
</template>

<style scoped>
* {
  box-sizing: border-box;
}
button {
  font: inherit;
  color: inherit;
  cursor: pointer;
}
.sidebar {
  min-width: 0;
  border-radius: 15px;
  border: 1px solid rgba(226, 234, 246, 0.95);
  background: linear-gradient(180deg, #ffffff 0%, #f8fbff 100%);
  box-shadow: 0 8px 22px rgba(37, 99, 235, 0.07);
  overflow: hidden;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 9px;
  align-items: stretch;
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
.collapsed-only {
  display: none !important;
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

@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    animation: none !important;
    transition: none !important;
  }
}

@media (max-width: 768px) {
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
}
</style>
