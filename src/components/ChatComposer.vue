<script setup>
defineProps({
  modelValue: { type: String, default: '' },
  useRag: { type: Boolean, default: true },
  isLoading: { type: Boolean, default: false },
  loadingHistory: { type: Boolean, default: false },
  loadingSessions: { type: Boolean, default: false },
})

const emit = defineEmits(['update:modelValue', 'toggle-rag', 'send', 'stop'])
</script>

<template>
  <div class="composer-wrap">
    <form class="composer" @submit.prevent="emit('send')">
      <div class="rag-row" :data-on="useRag">
        <div class="rag-label-wrap">
          <button
            type="button"
            class="switch-btn"
            role="switch"
            :aria-checked="useRag"
            aria-label="知识库检索开关"
            @click="emit('toggle-rag')"
          ></button>
          <span class="rag-label">知识库检索</span>
        </div>
        <span class="rag-status">{{ useRag ? '已开启' : '已关闭' }}</span>
      </div>
      <div class="input-row">
        <input
          :value="modelValue"
          type="text"
          maxlength="4000"
          placeholder="请输入你的健康问题…"
          :disabled="isLoading || loadingHistory || loadingSessions"
          @input="emit('update:modelValue', $event.target.value)"
        />
        <button
          v-if="isLoading"
          type="button"
          class="stop-btn"
          @click="emit('stop')"
        >
          停止
        </button>
        <button
          v-else
          type="submit"
          class="send-btn"
          :disabled="!modelValue.trim() || loadingHistory || loadingSessions"
        >
          发送
        </button>
      </div>
    </form>
    <p class="disclaimer">
      免责声明：本工具仅提供健康科普信息，不构成诊断或治疗建议；如有不适请及时就医。
    </p>
  </div>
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

@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    animation: none !important;
    transition: none !important;
  }
}

@media (max-width: 768px) {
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
}
</style>
