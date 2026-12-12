<script setup>
import { ref, nextTick } from 'vue';

// Tells the page that an employee was added, edited or deleted through the assistant.
const emit = defineEmits(['employees-changed']);

const MAX_MESSAGE_LENGTH = 2000;
const INPUT_MAX_HEIGHT = 160;

const TITLES = {
    create: 'Add employee',
    update: 'Edit employee',
    delete: 'Delete employee'
};

const FIELDS = [
    ['employeeId', 'Employee ID'],
    ['firstName', 'First name'],
    ['lastName', 'Last name'],
    ['department', 'Department'],
    ['jobTitle', 'Job title'],
    ['salary', 'Salary']
];

const SUGGESTIONS = [
    'List the employees in a department',
    'Add a new employee',
    "Change someone's salary"
];

const open = ref(false);
const expanded = ref(false); // wider, taller panel
const messages = ref([]); // { id, role: 'user' | 'assistant', text, actions }
const conversationId = ref(null);
const input = ref('');
const sending = ref(false);
const error = ref('');

// Per proposal: which button is in flight, and an error that leaves it still usable.
const resolving = ref({}); // { [actionId]: 'confirm' | 'cancel' }
const actionErrors = ref({}); // { [actionId]: message }

const listEl = ref(null);
const inputEl = ref(null);
const toggleEl = ref(null);
let nextMessageId = 1;

const salaryFormat = new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0
});

function formatValue(key, value) {
    if (value === null || value === undefined || value === '') return '—';
    return key === 'salary' ? salaryFormat.format(value) : value;
}

// Who the proposal is about, shown under the card title.
function subjectOf(action) {
    const e = action.type === 'create' ? action.after : action.before;
    if (!e) return '';
    const name = `${e.firstName} ${e.lastName}`;
    return e.employeeId ? `${name} · ${e.employeeId}` : name;
}

// The lines of a card. An edit lists only the fields that change, old value then new.
function rowsOf(action) {
    const { before, after } = action;
    if (action.type === 'update' && before && after) {
        return FIELDS
            .filter(([key]) => before[key] !== after[key])
            .map(([key, label]) => ({
                key,
                label,
                from: formatValue(key, before[key]),
                to: formatValue(key, after[key])
            }));
    }
    const employee = action.type === 'delete' ? before : after;
    if (!employee) return [];
    return FIELDS
        // A new employee has no ID until the change is confirmed.
        .filter(([key]) => key !== 'employeeId' || employee.employeeId)
        .map(([key, label]) => ({ key, label, to: formatValue(key, employee[key]) }));
}

function statusText(action) {
    if (action.status === 'confirmed') return 'Done';
    if (action.status === 'cancelled') return 'Cancelled';
    return action.error || 'This change could not be made.';
}

function scrollToBottom() {
    nextTick(() => {
        if (listEl.value) listEl.value.scrollTop = listEl.value.scrollHeight;
    });
}

function resizeInput() {
    const el = inputEl.value;
    if (!el) return;
    el.style.height = 'auto';
    // scrollHeight leaves out the border, which border-box sizing counts.
    const border = el.offsetHeight - el.clientHeight;
    el.style.height = `${Math.min(el.scrollHeight + border, INPUT_MAX_HEIGHT)}px`;
}

function focusInput() {
    nextTick(() => {
        resizeInput();
        inputEl.value?.focus();
    });
}

function toggle() {
    open.value = !open.value;
    if (open.value) {
        focusInput();
        scrollToBottom();
    }
}

function close() {
    open.value = false;
    toggleEl.value?.focus();
}

function newChat() {
    messages.value = [];
    conversationId.value = null;
    error.value = '';
    resolving.value = {};
    actionErrors.value = {};
    focusInput();
}

function useSuggestion(text) {
    input.value = text;
    focusInput();
}

// Enter sends; Shift+Enter (not handled here) adds a new line.
function onEnter(event) {
    if (event.isComposing) return;
    event.preventDefault();
    send();
}

async function send() {
    const text = input.value.trim();
    if (!text || sending.value) return;
    if (text.length > MAX_MESSAGE_LENGTH) {
        error.value = `Message must be ${MAX_MESSAGE_LENGTH} characters or fewer.`;
        return;
    }

    const userMessage = { id: nextMessageId++, role: 'user', text, actions: [] };
    messages.value.push(userMessage);
    input.value = '';
    error.value = '';
    sending.value = true;
    focusInput();
    scrollToBottom();

    // The message was not accepted: take it back out and return the text to the box.
    const undo = (message) => {
        messages.value = messages.value.filter((m) => m.id !== userMessage.id);
        if (!input.value) input.value = text;
        error.value = message;
    };

    try {
        const body = { message: text };
        if (conversationId.value) body.conversationId = conversationId.value;

        const res = await fetch('/chat', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });
        const data = await res.json().catch(() => ({}));
        if (res.status === 404 && body.conversationId) {
            // The server deletes conversations 2 days after they start. Clear this
            // one so the next send starts a new chat, and give the text back.
            newChat();
            input.value = text;
            error.value = 'This chat has expired and was cleared. Send your message again to start a new chat.';
            return;
        }
        if (!res.ok || typeof data.reply !== 'string') {
            undo(data.error || 'Could not get a reply. Try again.');
            return;
        }

        conversationId.value = data.conversationId ?? conversationId.value;
        messages.value.push({
            id: nextMessageId++,
            role: 'assistant',
            text: data.reply,
            actions: Array.isArray(data.actions) ? data.actions : []
        });
    } catch (err) {
        console.log('Caught an error: ', err);
        undo('Could not reach the server.');
    } finally {
        sending.value = false;
        focusInput();
        scrollToBottom();
    }
}

// Confirms or cancels a proposal. Only a confirmed proposal changes employee data.
async function resolveAction(action, kind) {
    if (resolving.value[action.id]) return;
    resolving.value = { ...resolving.value, [action.id]: kind };
    actionErrors.value = { ...actionErrors.value, [action.id]: '' };

    try {
        const res = await fetch(`/chat/actions/${action.id}/${kind}`, { method: 'POST' });
        const data = await res.json().catch(() => ({}));

        if (res.ok && data.action) {
            Object.assign(action, data.action);
            if (kind === 'confirm') emit('employees-changed');
            return;
        }

        const message = data.error
            || (kind === 'confirm' ? 'Could not make the change.' : 'Could not cancel.');
        if ([404, 409, 410].includes(res.status)) {
            // Gone, already resolved, expired or out of date: this proposal cannot be used again.
            Object.assign(action, { status: 'failed', error: message });
        } else {
            actionErrors.value = { ...actionErrors.value, [action.id]: message };
        }
    } catch (err) {
        console.log('Caught an error: ', err);
        actionErrors.value = { ...actionErrors.value, [action.id]: 'Could not reach the server.' };
    } finally {
        const { [action.id]: _done, ...rest } = resolving.value;
        resolving.value = rest;
    }
}
</script>

<template>
    <div class="chat">
        <Transition name="pop">
            <section
                v-if="open"
                id="chat-panel"
                class="panel"
                :class="{ expanded }"
                role="dialog"
                aria-label="Assistant"
                data-testid="chat-panel"
                @keydown.esc="close"
            >
                <header class="panel-header">
                    <div class="heading">
                        <span class="avatar" aria-hidden="true">
                            <svg viewBox="0 0 16 16" width="16" height="16">
                                <path d="M2.5 3.5h11v7.5h-6l-3 2.5V11h-2z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" />
                            </svg>
                        </span>
                        <div>
                            <h2>Assistant</h2>
                            <p class="sub">Employee records</p>
                        </div>
                    </div>
                    <div class="header-actions">
                        <button
                            type="button"
                            class="btn secondary small"
                            :disabled="sending || messages.length === 0"
                            @click="newChat"
                        >
                            New chat
                        </button>
                        <button
                            type="button"
                            class="icon-btn expand-btn"
                            :title="expanded ? 'Shrink' : 'Expand'"
                            :aria-label="expanded ? 'Shrink assistant' : 'Expand assistant'"
                            :aria-pressed="expanded"
                            @click="expanded = !expanded"
                        >
                            <svg v-if="!expanded" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
                                <path d="M9.5 2.5h4v4M13.5 2.5L9 7M6.5 13.5h-4v-4M2.5 13.5L7 9" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
                            </svg>
                            <svg v-else viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
                                <path d="M13.5 6.5h-4v-4M9.5 6.5L14 2M2.5 9.5h4v4M6.5 9.5L2 14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
                            </svg>
                        </button>
                        <button type="button" class="icon-btn" title="Close" aria-label="Close assistant" @click="close">
                            <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
                                <path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
                            </svg>
                        </button>
                    </div>
                </header>

                <div ref="listEl" class="messages" role="log" aria-live="polite">
                    <div v-if="messages.length === 0 && !sending" class="empty">
                        <p class="empty-title">How can I help?</p>
                        <p class="muted">Ask me to look up, add, edit or delete an employee.</p>
                        <div class="suggestions">
                            <button
                                v-for="text in SUGGESTIONS"
                                :key="text"
                                type="button"
                                class="suggestion"
                                @click="useSuggestion(text)"
                            >
                                {{ text }}
                            </button>
                        </div>
                    </div>

                    <div
                        v-for="m in messages"
                        :key="m.id"
                        class="message"
                        :class="m.role"
                        data-testid="chat-message"
                    >
                        <p v-if="m.text" class="bubble">{{ m.text }}</p>

                        <article
                            v-for="a in m.actions"
                            :key="a.id"
                            class="action-card"
                            :class="[a.type, a.status]"
                            data-testid="action-card"
                        >
                            <header class="action-header">
                                <h3 class="action-title">{{ TITLES[a.type] }}</h3>
                                <p v-if="subjectOf(a)" class="action-subject">{{ subjectOf(a) }}</p>
                            </header>

                            <dl class="action-rows">
                                <div v-for="row in rowsOf(a)" :key="row.key" class="action-row">
                                    <dt>{{ row.label }}</dt>
                                    <dd>
                                        <template v-if="row.from !== undefined">
                                            <span class="old">{{ row.from }}</span>
                                            <span class="arrow" aria-hidden="true">→</span>
                                            <span class="visually-hidden">changes to</span>
                                        </template>
                                        <span :class="{ new: row.from !== undefined }">{{ row.to }}</span>
                                    </dd>
                                </div>
                            </dl>

                            <p v-if="actionErrors[a.id]" class="error" role="alert">{{ actionErrors[a.id] }}</p>

                            <div v-if="a.status === 'pending'" class="action-buttons">
                                <button
                                    type="button"
                                    class="btn secondary"
                                    :disabled="Boolean(resolving[a.id])"
                                    data-testid="action-cancel"
                                    @click="resolveAction(a, 'cancel')"
                                >
                                    {{ resolving[a.id] === 'cancel' ? 'Cancelling…' : 'Cancel' }}
                                </button>
                                <button
                                    type="button"
                                    class="btn"
                                    :class="{ danger: a.type === 'delete' }"
                                    :disabled="Boolean(resolving[a.id])"
                                    data-testid="action-confirm"
                                    @click="resolveAction(a, 'confirm')"
                                >
                                    {{ resolving[a.id] === 'confirm' ? 'Working…' : 'Confirm' }}
                                </button>
                            </div>
                            <p v-else class="action-status" :class="a.status" data-testid="action-status">
                                <svg
                                    v-if="a.status === 'confirmed'"
                                    viewBox="0 0 16 16"
                                    width="14"
                                    height="14"
                                    aria-hidden="true"
                                >
                                    <path d="M3 8.5l3.2 3.2L13 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
                                </svg>
                                {{ statusText(a) }}
                            </p>
                        </article>
                    </div>

                    <div v-if="sending" class="message assistant">
                        <p class="bubble typing">
                            <span class="visually-hidden">The assistant is replying</span>
                            <span class="dot" aria-hidden="true"></span>
                            <span class="dot" aria-hidden="true"></span>
                            <span class="dot" aria-hidden="true"></span>
                        </p>
                    </div>
                </div>

                <form class="composer" @submit.prevent="send">
                    <p v-if="error" class="error" role="alert">{{ error }}</p>
                    <div class="composer-row">
                        <textarea
                            ref="inputEl"
                            v-model="input"
                            rows="1"
                            :maxlength="MAX_MESSAGE_LENGTH"
                            placeholder="Message the assistant"
                            aria-label="Message the assistant"
                            data-testid="chat-input"
                            @input="resizeInput"
                            @keydown.enter.exact="onEnter"
                        ></textarea>
                        <button
                            type="submit"
                            class="btn send"
                            :disabled="sending || !input.trim()"
                            data-testid="chat-send"
                        >
                            Send
                        </button>
                    </div>
                    <p class="hint">Nothing changes until you confirm it.</p>
                    <span class="visually-hidden" data-testid="chat-status">{{ sending ? 'sending' : 'idle' }}</span>
                </form>
            </section>
        </Transition>

        <button
            ref="toggleEl"
            type="button"
            class="toggle"
            :aria-expanded="open"
            aria-controls="chat-panel"
            data-testid="chat-toggle"
            @click="toggle"
        >
            <svg v-if="!open" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
                <path d="M2.5 3.5h11v7.5h-6l-3 2.5V11h-2z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" />
            </svg>
            <svg v-else viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
                <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
            <span>{{ open ? 'Close' : 'Assistant' }}</span>
        </button>
    </div>
</template>

<style scoped>
.chat {
    font-family: var(--font);
    color: var(--text);
}

/* Floating button, bottom right. Sits below the delete dialog (z-index 10). */
.toggle {
    position: fixed;
    right: 24px;
    bottom: 24px;
    z-index: 5;
    height: 48px;
    padding: 0 20px;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: 15px;
    font-weight: 500;
    font-family: inherit;
    border: 1px solid var(--primary);
    border-radius: 999px;
    background: var(--primary);
    color: #fff;
    cursor: pointer;
    box-shadow: 0 6px 16px rgba(16, 24, 40, 0.2);
    transition: background-color 0.12s ease;
}

.toggle:hover {
    background: var(--primary-hover);
}

.toggle:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
}

.panel {
    position: fixed;
    right: 24px;
    bottom: 84px;
    z-index: 5;
    box-sizing: border-box;
    width: min(460px, calc(100vw - 32px));
    height: min(720px, calc(100vh - 108px));
    display: flex;
    flex-direction: column;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-lg);
    overflow: hidden;
    transition: width 0.2s ease, height 0.2s ease;
}

.panel.expanded {
    width: min(760px, calc(100vw - 32px));
    height: calc(100vh - 108px);
}

.pop-enter-active,
.pop-leave-active {
    transition: opacity 0.15s ease, transform 0.15s ease;
}

.pop-enter-from,
.pop-leave-to {
    opacity: 0;
    transform: translateY(8px);
}

/* Header */
.panel-header {
    padding: 14px 14px 14px 18px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    border-bottom: 1px solid var(--border);
}

.heading {
    display: flex;
    align-items: center;
    gap: 12px;
}

.avatar {
    width: 36px;
    height: 36px;
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border-radius: 50%;
    background: var(--surface-sunken);
    color: var(--text);
}

h2 {
    margin: 0;
    font-size: 17px;
    font-weight: 600;
}

.sub {
    margin: 2px 0 0;
    font-size: 13px;
    color: var(--text-muted);
}

.header-actions {
    display: flex;
    align-items: center;
    gap: 4px;
}

/* Message list */
.messages {
    flex: 1;
    min-height: 0;
    padding: 20px;
    display: flex;
    flex-direction: column;
    gap: 16px;
    overflow-y: auto;
    background: var(--surface-muted);
}

.empty {
    margin: auto 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    text-align: center;
}

.empty-title {
    margin: 0;
    font-size: 19px;
    font-weight: 600;
}

.suggestions {
    margin-top: 16px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    width: 100%;
}

.suggestion {
    padding: 12px 16px;
    font-size: 15px;
    font-family: inherit;
    text-align: left;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--surface);
    color: var(--text);
    cursor: pointer;
    transition: border-color 0.12s ease, background-color 0.12s ease;
}

.suggestion:hover {
    border-color: var(--border-strong);
    background: var(--surface-sunken);
}

.suggestion:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 1px;
}

.message {
    display: flex;
    flex-direction: column;
    gap: 10px;
}

.message.user {
    align-items: flex-end;
}

.message.assistant {
    align-items: flex-start;
}

.bubble {
    margin: 0;
    max-width: 85%;
    padding: 10px 14px;
    font-size: 15px;
    line-height: 1.55;
    border-radius: var(--radius-lg);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
}

.message.user .bubble {
    background: var(--primary);
    color: #fff;
    border-bottom-right-radius: 4px;
}

.message.assistant .bubble {
    background: var(--surface);
    border: 1px solid var(--border);
    border-bottom-left-radius: 4px;
}

/* "Replying" dots */
.typing {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 14px 16px;
}

.dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--text-soft);
    animation: blink 1.2s infinite ease-in-out;
}

.dot:nth-child(3) {
    animation-delay: 0.15s;
}

.dot:nth-child(4) {
    animation-delay: 0.3s;
}

@keyframes blink {
    0%,
    80%,
    100% {
        opacity: 0.3;
    }
    40% {
        opacity: 1;
    }
}

/* Proposal card */
.action-card {
    width: 100%;
    max-width: 560px;
    box-sizing: border-box;
    padding: 16px 18px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-left: 3px solid var(--primary);
    border-radius: var(--radius);
    box-shadow: var(--shadow-sm);
}

.action-card.delete {
    border-left-color: var(--danger);
}

.action-card.confirmed {
    border-left-color: var(--success);
}

.action-card.cancelled,
.action-card.failed {
    border-left-color: var(--border-strong);
}

.action-title {
    margin: 0;
    font-size: 16px;
    font-weight: 600;
}

.action-card.delete .action-title {
    color: var(--danger);
}

.action-subject {
    margin: 2px 0 0;
    font-size: 14px;
    color: var(--text-muted);
}

.action-rows {
    margin: 0;
    display: flex;
    flex-direction: column;
    border-top: 1px solid var(--border);
}

.action-row {
    padding: 8px 0;
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 16px;
    border-bottom: 1px solid var(--border);
    font-size: 14px;
}

dt {
    flex-shrink: 0;
    color: var(--text-muted);
}

/* An old and new value that do not fit on one line wrap as whole values. */
dd {
    margin: 0;
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 2px 6px;
    text-align: right;
    overflow-wrap: anywhere;
}

.old {
    color: var(--text-soft);
    text-decoration: line-through;
}

.arrow {
    color: var(--text-soft);
}

.new {
    font-weight: 600;
}

.action-buttons {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
}

.action-status {
    margin: 0;
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 14px;
    color: var(--text-muted);
}

.action-status.confirmed {
    color: var(--success);
}

.action-status.failed {
    color: var(--danger);
}

/* Composer */
.composer {
    padding: 14px 16px 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    border-top: 1px solid var(--border);
    background: var(--surface);
}

.composer-row {
    display: flex;
    align-items: flex-end;
    gap: 8px;
}

textarea {
    flex: 1;
    min-width: 0;
    box-sizing: border-box;
    min-height: 44px;
    padding: 11px 14px;
    font-size: 15px;
    line-height: 1.4;
    font-family: inherit;
    color: inherit;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius);
    background: var(--surface);
    resize: none;
    overflow-y: auto;
    transition: border-color 0.12s ease, box-shadow 0.12s ease;
}

textarea:focus {
    outline: none;
    border-color: var(--focus);
    box-shadow: var(--focus-ring);
}

.hint {
    margin: 0;
    font-size: 13px;
    color: var(--text-muted);
}

/* Buttons, matching the Home page */
.btn {
    height: 38px;
    padding: 0 16px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 15px;
    font-weight: 500;
    border: 1px solid var(--primary);
    border-radius: var(--radius);
    background: var(--primary);
    color: #fff;
    cursor: pointer;
    font-family: inherit;
    white-space: nowrap;
    transition: background-color 0.12s ease;
}

.btn:hover {
    background: var(--primary-hover);
}

.btn.secondary {
    background: var(--surface);
    color: var(--text);
    border-color: var(--border-strong);
}

.btn.secondary:hover {
    background: var(--surface-sunken);
}

.btn.danger {
    background: var(--danger);
    border-color: var(--danger);
}

.btn.danger:hover {
    background: var(--danger-hover);
}

.btn.small {
    height: 34px;
    padding: 0 12px;
    font-size: 14px;
}

.btn.send {
    height: 44px;
    padding: 0 20px;
}

.btn:focus-visible {
    outline: none;
    border-color: var(--focus);
    box-shadow: var(--focus-ring);
}

.btn:disabled {
    opacity: 0.55;
    cursor: not-allowed;
}

.icon-btn {
    width: 34px;
    height: 34px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    background: none;
    color: var(--text-muted);
    cursor: pointer;
}

.icon-btn:hover {
    border-color: var(--border);
    background: var(--surface-sunken);
    color: var(--text);
}

.icon-btn:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 1px;
}

.muted {
    margin: 0;
    font-size: 15px;
    color: var(--text-muted);
}

.error {
    margin: 0;
    font-size: 14px;
    color: var(--danger);
}

.visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
}

/* On a phone the panel takes the screen above the button. */
@media (max-width: 640px) {
    .toggle {
        right: 16px;
        bottom: 16px;
    }

    .expand-btn {
        display: none;
    }

    .panel,
    .panel.expanded {
        right: 16px;
        bottom: 76px;
        width: calc(100vw - 32px);
        height: calc(100vh - 92px);
    }
}

@media (prefers-reduced-motion: reduce) {
    .panel,
    .pop-enter-active,
    .pop-leave-active {
        transition: none;
    }

    .dot {
        animation: none;
        opacity: 0.6;
    }
}
</style>
