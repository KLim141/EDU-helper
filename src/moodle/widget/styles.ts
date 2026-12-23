export const WIDGET_STYLES = `
:host {
  all: initial;
  display: block;
  margin-top: 10px;
  margin-bottom: 8px;
  font-family: system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
  font-size: 14px;
  line-height: 1.45;
  color: #1e293b;
  box-sizing: border-box;
}

*, *::before, *::after {
  box-sizing: border-box;
}

.eh-card {
  background: #ffffff;
  border: 1px solid #d1d5db;
  border-radius: 0;
  overflow: hidden;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.05);
}

.eh-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  background: #f8fafc;
}

.eh-brand {
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: #64748b;
  margin-right: 4px;
  user-select: none;
}

.eh-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  flex: 0 1 auto;
}

.eh-toolbar-meta {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
  margin-left: auto;
  max-width: 100%;
  user-select: none;
}

.eh-meta-chip {
  display: inline-flex;
  align-items: center;
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding: 2px 7px;
  border-radius: 0;
  border: 1px solid #d1d5db;
  background: #ffffff;
  color: #64748b;
  font-size: 11px;
  font-weight: 500;
  line-height: 1.3;
}

.eh-meta-chip-profile {
  border-color: #b7d5b0;
  background: #f3f8f1;
  color: #3b6b31;
}

/* Квадратик-кнопка справа от плашки модели и её дропдаун провайдеров. */
.eh-meta-model-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.eh-model-toggle {
  width: 20px;
  height: 20px;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid #d1d5db;
  border-radius: 0;
  background: #ffffff;
  color: #64748b;
  font-size: 10px;
  line-height: 1;
  cursor: pointer;
}

.eh-model-toggle:hover {
  border-color: #94a3b8;
  color: #334155;
}

.eh-model-menu {
  position: fixed;
  z-index: 999999;
  display: flex;
  flex-direction: column;
  min-width: 140px;
  background: #ffffff;
  border: 1px solid #d1d5db;
  box-shadow: 0 2px 6px rgba(15, 23, 42, 0.12);
}

/* display:flex перебивает UA-правило [hidden] — явное правило скрытия. */
.eh-model-menu[hidden] {
  display: none;
}

.eh-model-menu-item {
  padding: 4px 10px;
  border: 0;
  background: #ffffff;
  color: #334155;
  font-family: inherit;
  font-size: 11px;
  text-align: left;
  cursor: pointer;
}

.eh-model-menu-item:hover {
  background: #f1f5f9;
}

.eh-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 5px 11px;
  border-radius: 0;
  border: 1px solid #cbd5e1;
  background: #ffffff;
  color: #334155;
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1.2;
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
}

.eh-btn:hover:not(:disabled) {
  background: #f1f5f9;
  border-color: #94a3b8;
  color: #0f172a;
}

.eh-btn:active:not(:disabled) {
  transform: translateY(0.5px);
}

.eh-btn:disabled {
  opacity: 0.65;
  cursor: not-allowed;
}

.eh-btn[hidden] {
  display: none;
}

.eh-btn-primary {
  background: #639d56;
  border-color: #558b49;
  color: #ffffff;
  font-weight: 500;
}

.eh-btn-primary:hover:not(:disabled) {
  background: #558b49;
  border-color: #49783e;
  color: #ffffff;
}

.eh-btn-mini {
  background: #ffffff;
  border-color: #cbd5e1;
  color: #334155;
  font-size: 12px;
  padding: 3px 8px;
  flex-shrink: 0;
}

.eh-btn-mini:hover:not(:disabled) {
  background: #f1f5f9;
  border-color: #94a3b8;
  color: #0f172a;
}

.eh-btn-explain {
  background: #ffffff;
  border-color: #b7d5b0;
  color: #3b6b31;
  font-size: 12px;
  padding: 3px 9px;
  flex-shrink: 0;
}

.eh-btn-explain:hover:not(:disabled) {
  background: #e9f3e6;
  border-color: #8fbb85;
  color: #2d5425;
}

.eh-btn-cancel {
  margin-left: auto;
  border-color: #fca5a5;
  color: #b91c1c;
  background: #ffffff;
}

.eh-btn-cancel:hover:not(:disabled) {
  background: #fef2f2;
  border-color: #f87171;
  color: #991b1b;
}

.eh-spinner {
  width: 13px;
  height: 13px;
  border: 2px solid rgba(255, 255, 255, 0.35);
  border-top-color: #ffffff;
  border-radius: 50%;
  animation: eh-spin 0.7s linear infinite;
}

.eh-spinner-green {
  border-color: rgba(99, 157, 86, 0.25);
  border-top-color: #639d56;
}

@keyframes eh-spin {
  to {
    transform: rotate(360deg);
  }
}

.eh-result {
  border-top: 1px solid #e2e8f0;
  background: #ffffff;
}

.eh-result[hidden] {
  display: none;
}

.eh-loading {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 12px;
  color: #475569;
  font-size: 13px;
  background: #f8fafc;
}

.eh-trace {
  padding: 4px 12px 8px;
  color: #64748b;
  font-family: ui-monospace, 'Cascadia Mono', Consolas, monospace;
  font-size: 11px;
  background: #f8fafc;
  word-break: break-all;
}

.eh-trace:empty {
  display: none;
}

.eh-error {
  margin: 8px 12px;
  padding: 8px 10px;
  border-radius: 0;
  background: #fef2f2;
  border: 1px solid #fecaca;
  color: #b91c1c;
  font-size: 13px;
  white-space: pre-wrap;
  word-break: break-word;
}

.eh-summary-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  background: #f3f8f1;
}

.eh-answer-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 7px;
  border-radius: 0;
  background: #e5f1e2;
  border: 1px solid #b7d5b0;
  color: #3b6b31;
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.03em;
  flex-shrink: 0;
}

.eh-short-answer {
  flex: 1 1 180px;
  color: #333333;
  font-size: 14px;
  font-weight: 400;
  word-break: break-word;
}

.eh-short-answer strong {
  font-weight: 400;
  color: inherit;
}

.eh-short-answer code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12px;
  background: #e5f1e2;
  border: 1px solid #c6dfc0;
  border-radius: 0;
  padding: 1px 4px;
  color: #2d5425;
}

.eh-summary-meta {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
  margin-left: auto;
  flex-shrink: 0;
}

.eh-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 7px;
  border-radius: 0;
  background: #ffffff;
  border: 1px solid #cbd5e1;
  color: #64748b;
  font-size: 11px;
  font-weight: 500;
}

.eh-explanation {
  border-top: 1px solid #d9ead5;
  padding: 10px 12px;
  background: #ffffff;
  color: #333333;
  font-size: 13.5px;
  line-height: 1.55;
  word-break: break-word;
}

.eh-explanation[hidden] {
  display: none;
}

.eh-explanation p {
  margin: 0 0 8px 0;
}

.eh-explanation p:last-child {
  margin-bottom: 0;
}

.eh-explanation strong {
  color: #0f172a;
  font-weight: 600;
}

.eh-explanation code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12px;
  background: #f1f5f9;
  border: 1px solid #e2e8f0;
  border-radius: 0;
  padding: 1px 5px;
  color: #0f172a;
}

.eh-explanation pre {
  margin: 8px 0;
  padding: 9px 11px;
  border-radius: 0;
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  overflow-x: auto;
}

.eh-explanation pre code {
  display: block;
  background: transparent;
  border: none;
  padding: 0;
  font-size: 12px;
  line-height: 1.45;
  white-space: pre;
}

.eh-followup-thread {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 10px;
}

.eh-followup-thread:empty {
  display: none;
}

.eh-followup-msg {
  padding: 7px 10px;
  border: 1px solid #e2e8f0;
  font-size: 13px;
  line-height: 1.45;
}

.eh-followup-msg-user {
  background: #f8fafc;
  border-left: 3px solid #94a3b8;
  color: #334155;
}

.eh-followup-msg-ai {
  background: #f3f8f1;
  border-left: 3px solid #639d56;
  color: #1f2937;
}

.eh-followup-form {
  display: flex;
  gap: 6px;
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px solid #e5e7eb;
}

.eh-explain-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 10px;
}

.eh-followup-input {
  flex: 1;
  min-width: 0;
  padding: 6px 9px;
  border: 1px solid #cbd5e1;
  border-radius: 0;
  background: #ffffff;
  color: #1f2937;
  font-family: inherit;
  font-size: 13px;
  outline: none;
}

.eh-followup-input:focus {
  border-color: #639d56;
}
`;
