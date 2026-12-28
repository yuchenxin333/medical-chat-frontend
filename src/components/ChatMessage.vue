<script setup>
defineProps({
  msg: { type: Object, required: true },
  thinkingElapsed: { type: Number, default: 0 },
})

const ANSWER_MODE_LABELS = {
  knowledge_base: '知识库资料',
  general_fallback: '通用模型回答（未命中知识库）',
  general: '通用模型回答',
}

function formatScore(score) {
  return typeof score === 'number' && Number.isFinite(score)
    ? score.toFixed(2)
    : ''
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

function toolSummaryText(tool) {
  const result = tool?.result || {}
  if (result.error) return '未成功：' + result.error
  if (result.urgency) {
    return result.department
      ? result.urgency + ' · ' + result.department
      : result.urgency
  }
  if (result.risk_level) {
    return result.drug ? result.drug + ' · ' + result.risk_level : result.risk_level
  }
  if (typeof result.bmi === 'number') {
    return result.bmi_category
      ? 'BMI ' + result.bmi + ' · ' + result.bmi_category
      : 'BMI ' + result.bmi
  }
  if (typeof result.crcl_ml_min === 'number') {
    return '肌酐清除率约 ' + result.crcl_ml_min + ' ml/min'
  }
  return ''
}
</script>

<template>
  <div :class="['msg-row', msg.role]">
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
      <div
        v-if="msg.role === 'assistant' && msg.tools && msg.tools.length"
        class="tool-row"
      >
        <span
          v-for="(tool, toolIndex) in msg.tools"
          :key="tool.id || toolIndex"
          class="tool-badge"
          :title="tool.arguments"
        >
          已调用工具：{{ tool.label || tool.name }}
          <span v-if="toolSummaryText(tool)" class="tool-badge-result">
            {{ toolSummaryText(tool) }}
          </span>
        </span>
      </div>
      <details
        v-if="msg.role === 'assistant' && (msg.reasoning_content || msg.streaming)"
        class="thinking"
      >
        <summary>思考过程</summary>
        <div class="thinking-text">
          {{ msg.reasoning_content || '等待模型返回思考内容…' }}
        </div>
      </details>
      <div v-if="msg.content || msg.streaming" class="content">
        {{ msg.content || '正在思考... 已思考 ' + thinkingElapsed + ' 秒' }}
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
</template>

<style scoped>
* {
  box-sizing: border-box;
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
.tool-row {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin: 0 0 6px;
  white-space: normal;
}
.tool-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 1px 8px;
  border-radius: 999px;
  border: 1px solid #bfdbfe;
  background: #eff6ff;
  color: #1d4ed8;
  font-size: 10px;
  line-height: 1.6;
  cursor: help;
}
.tool-badge-result {
  padding-left: 5px;
  border-left: 1px solid #bfdbfe;
  color: #1e40af;
  font-weight: 600;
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

@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    animation: none !important;
    transition: none !important;
  }
}

@media (max-width: 768px) {
  .msg-row {
    max-width: 92%;
  }
  .bubble {
    padding: 9px 11px;
  }
  .content {
    font-size: 13px;
  }
}
</style>
