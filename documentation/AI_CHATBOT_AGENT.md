# AI chatbot agent

How the employee assistant works: its layers, the agent loop, and the propose-then-confirm flow that keeps the AI from changing data on its own. For the rest of the system, see the [technical documentation](TECHNICAL.md). For setup, see the [README](../README.md).

- [What it does](#what-it-does)
- [Core design rule](#core-design-rule)
- [Layers](#layers)
- [Workflow of one chat turn](#workflow-of-one-chat-turn)
- [The agent loop](#the-agent-loop)
- [Tools](#tools)
- [Proposals and confirmation](#proposals-and-confirmation)
- [Data storage](#data-storage)
- [Front-end chat panel](#front-end-chat-panel)
- [API](#api)
- [Safety measures](#safety-measures)
- [Configuration and testing](#configuration-and-testing)

## What it does

Admins open the **Assistant** panel on the home page and ask in plain language, for example:

- "Who works in Engineering?"
- "Add Jane Doe as a Data Analyst in Finance at 72000."
- "Raise Emma Johnson's salary to 90000."
- "Delete employee E014."

The assistant searches employee records itself. For any change it shows a **proposal card** with the before and after values, and nothing changes until the admin presses **Confirm**.

The assistant is admin-only, handles employee records only, and declines anything else.

## Core design rule

> **The AI never writes employee data.** It can only *propose* a change. The change runs only when the admin presses Confirm, and it runs exactly what was stored on the card, with no further AI call.

```mermaid
flowchart LR
    A["Admin asks"] --> B["AI reads data<br/>and proposes"]
    B --> C["Proposal card<br/>(stored, pending)"]
    C -->|Confirm| D["Employee service<br/>applies the change"]
    C -->|Cancel| E["Nothing changes"]
    C -->|"10 minutes pass"| F["Expired:<br/>nothing changes"]
```

## Layers

Each layer only knows the one below it. The agent loop never imports a tool or knows which model it talks to; the route hands it both.

```mermaid
flowchart TB
    subgraph L1["1 · Presentation — frontend/src/components/ChatPanel.vue"]
        UI["Messages · suggestions · proposal cards<br/>Confirm / Cancel buttons"]
    end

    subgraph L2["2 · Route — backend/routes/chatRoute.js"]
        R["Admin check · input validation<br/>load and save conversation · turn limit<br/>error mapping · confirm / cancel endpoints"]
    end

    subgraph L3["3 · Agent loop — backend/chat/agent.js"]
        AG["System instructions · call model<br/>run requested tools · repeat, at most 6 steps"]
    end

    subgraph L4["4 · Adapters"]
        direction LR
        M["Model adapter<br/>backend/chat/model.js<br/>Gemini or scripted test model"]
        T["Tool layer<br/>backend/chat/tools.js<br/>declarations · input checks · per-turn limit"]
    end

    subgraph L5["5 · Proposals — backend/chat/proposals.js"]
        P["Validate and store proposals<br/>confirm at most once · cancel · expiry"]
    end

    subgraph L6["6 · Service — backend/services/employeeService.js"]
        S["All employee rules and DB access<br/>shared with the /employees routes"]
    end

    subgraph L7["7 · Data — MongoDB"]
        direction LR
        D1[("employees")]
        D2[("conversations")]
        D3[("pendingactions")]
    end

    UI -->|"POST /chat"| R
    UI -->|"POST /chat/actions/:id/confirm or cancel"| R
    R --> AG
    R -->|"confirm / cancel"| P
    R --> D2
    AG --> M
    AG --> T
    M -.->|HTTPS| G(["Google Gemini API"])
    T -->|"search (read only)"| S
    T -->|"propose_*"| P
    P -->|"read now, write only on confirm"| S
    P --> D3
    S --> D1
```

| # | Layer | File | Responsibility | Does **not** |
|---|---|---|---|---|
| 1 | Presentation | `ChatPanel.vue` | Shows messages and cards built from the server's `actions`, sends Confirm and Cancel. | Trust the AI's text to describe a change. |
| 2 | Route | `chatRoute.js` | Admin check, validation, loads and saves history, maps errors to HTTP statuses. | Talk to Gemini directly. |
| 3 | Agent loop | `agent.js` | Runs the model ⇄ tool loop for one message. | Know which model or which tools it has. |
| 4a | Model adapter | `model.js` | One method, `generate({ systemInstruction, contents, tools })`. Gemini in normal use, a scripted model in tests. | Run tools (automatic function calling is off). |
| 4b | Tool layer | `tools.js` | Declares the tools, checks every input, limits proposals per turn. | Write employee data. |
| 5 | Proposals | `proposals.js` | Stores proposals, confirms each at most once, handles cancel and expiry. | Call the model. |
| 6 | Service | `employeeService.js` | Validation and database access for employees. | Know a chat exists. |
| 7 | Data | MongoDB | `employees`, `conversations`, `pendingactions`. | — |

## Workflow of one chat turn

```mermaid
sequenceDiagram
    autonumber
    actor Admin
    participant UI as ChatPanel.vue
    participant Route as chatRoute.js
    participant Agent as agent.js
    participant Model as model.js (Gemini)
    participant Tools as tools.js
    participant Prop as proposals.js
    participant Svc as employeeService.js
    participant DB as MongoDB

    Admin->>UI: "Raise Emma Johnson's salary to 90000"
    UI->>Route: POST /chat { message, conversationId? }
    Route->>Route: requireRole(admin), validate message
    Route->>DB: load conversation (own only), check 40-turn limit
    Route->>Prop: proposalSummary() for earlier proposals
    Route->>Agent: runChatTurn(model, tools, history, message)

    loop up to 6 steps
        Agent->>Model: generate(instructions, contents, tool declarations)
        Model-->>Agent: functionCall search_employees { query: "Emma Johnson" }
        Agent->>Tools: execute("search_employees", args)
        Tools->>Svc: searchEmployees() + listDepartments()
        Svc->>DB: find
        Tools-->>Agent: { ok, employees: [{ id, ... }], departments }
        Agent->>Model: generate(... + functionResponse)
        Model-->>Agent: functionCall propose_update_employee { id, changes }
        Agent->>Tools: execute("propose_update_employee", args)
        Tools->>Prop: proposeUpdate()
        Prop->>Svc: getEmployee() + validate merged record
        Prop->>DB: insert PendingAction (status pending, expires in 10 min)
        Tools-->>Agent: { ok, actionId, status: "pending" }
        Agent->>Model: generate(... + functionResponse)
        Model-->>Agent: text "This is waiting for your confirmation."
    end

    Agent-->>Route: { reply, actionIds, newMessages }
    Route->>DB: save conversation (only now, after success)
    Route->>Prop: actionViews(actionIds)
    Route-->>UI: { conversationId, reply, actions: [ActionView] }
    UI-->>Admin: reply + proposal card (before → after)
```

The **card is built from the stored proposal** (`actions`), never from the AI's reply. Even if the model's text were wrong, the card shows exactly what Confirm will do.

If any step fails (the model is down, a database read throws), nothing is saved, any proposals already stored in that turn are marked `failed`, and the route answers 502. The next message carries on from the last good state.

## The agent loop

`runChatTurn` in `agent.js` is a plain loop: no agent framework, and Gemini's automatic function calling is off.

```mermaid
flowchart TD
    Start(["Admin message"]) --> Build["contents = history + user message<br/>instructions = rules + 'Proposals so far'"]
    Build --> Gen["model.generate()"]
    Gen --> Push["Append the model's content unchanged<br/>(keeps Gemini's thoughtSignature)"]
    Push --> Calls{"Any functionCall parts?"}
    Calls -->|No| Reply(["Return the text as the reply"])
    Calls -->|Yes| Run["Run each call in order<br/>tools.execute(name, args)"]
    Run --> Collect["Collect actionIds from ok proposals"]
    Collect --> Resp["Append one user content<br/>with every functionResponse"]
    Resp --> Steps{"Step < 6?"}
    Steps -->|Yes| Gen
    Steps -->|No| Fallback(["Reply 'I could not finish that.<br/>Please try rephrasing.'"])
```

Key points:

- **`MAX_STEPS = 6`** model calls per message, so a confused model cannot loop forever.
- **Calls run one at a time, in order**, so the per-turn proposal count cannot race.
- **The model's content is kept exactly as received**: Gemini requires a function call's `thoughtSignature` back unchanged on the next request.
- **The history always ends on a model message**, even after the fallback, so the next turn is valid.
- **System instructions are rebuilt every turn** with one line per earlier proposal (for example `- update E012: confirmed`), so the model knows what happened to its proposals without the stored history being edited.

## Tools

The model sees four tools. Their JSON schemas are only a hint, so every tool checks its own input.

| Tool | Kind | Input | Result |
|---|---|---|---|
| `search_employees` | Read | `{ query }` (`""` lists everyone) | Up to 10 employees with their `id`, `total`, `truncated`, and every department |
| `propose_create_employee` | Propose | `firstName, lastName, department, jobTitle, salary` | `{ ok, actionId, status: "pending" }` |
| `propose_update_employee` | Propose | `{ id, changes }`, only the fields that change | `{ ok, actionId, status: "pending" }` |
| `propose_delete_employee` | Propose | `{ id }` | `{ ok, actionId, status: "pending" }` |

How `tools.execute(name, args)` handles a call:

```mermaid
flowchart TD
    In(["execute(name, args)"]) --> Known{"Known tool?"}
    Known -->|No| E1["{ ok: false, 'Unknown tool.' }"]
    Known -->|Yes| Obj{"args is a plain object?"}
    Obj -->|No| E2["{ ok: false, 'Invalid tool input.' }"]
    Obj -->|Yes| Kind{"Propose tool?"}
    Kind -->|"No (search)"| Search["Run search, return result"]
    Kind -->|Yes| Limit{"Fewer than 3 proposals<br/>stored this turn?"}
    Limit -->|No| E3["{ ok: false, 'Too many proposals...' }"]
    Limit -->|Yes| Pick["Keep only the five editable fields"]
    Pick --> Prop["proposals.js validates and stores"]
    Prop --> Out["{ ok: true, actionId, status: 'pending' }<br/>or { ok: false, error }"]
```

Expected failures (bad values, unknown id, unknown department) come back as `{ ok: false, error }` so the model can explain them to the admin. Only an unexpected failure, such as the database being down, throws and fails the whole turn.

## Proposals and confirmation

### What a proposal checks

| Type | Checks before storing | Stored |
|---|---|---|
| create | All five fields valid; department already exists (case-insensitive, stored spelling wins). | `payload` = five fields. The employee ID is assigned only at confirm. |
| update | The employee exists; the merged record is valid; a new department exists; at least one value really changes. | `payload` = only the changed fields; `before` = snapshot of the record. |
| delete | The employee exists. | `before` = snapshot of the record. |

### Confirm

```mermaid
sequenceDiagram
    autonumber
    actor Admin
    participant UI as ChatPanel.vue
    participant Route as chatRoute.js
    participant Prop as proposals.js
    participant Svc as employeeService.js
    participant DB as MongoDB

    Admin->>UI: Click Confirm
    UI->>Route: POST /chat/actions/:id/confirm
    Route->>Route: requireRole(admin), re-read role from DB
    Route->>Prop: confirmAction(actionId, userId)
    Prop->>DB: atomic claim: pending → executing
    alt not claimed
        Prop-->>Route: 404 not found / 409 already resolved
    else expired
        Prop->>DB: status failed
        Prop-->>Route: 410 expired
    else update or delete and record changed since the card
        Prop->>DB: status failed
        Prop-->>Route: 409 "This employee changed since the proposal"
    else ok
        Prop->>Svc: createEmployee / updateEmployee / deleteEmployee
        Svc->>DB: write employee
        Prop->>DB: status confirmed
        Prop-->>Route: { action, employee }
    end
    Route-->>UI: response
    UI->>UI: update card, emit employees-changed
    UI-->>Admin: card shows Done, table reloads
```

Guarantees:

- **At most once.** The claim is one atomic `findOneAndUpdate` from `pending` to `executing`. Of two simultaneous confirms (a double click), only one wins.
- **No surprise overwrites.** An update or delete runs only if the record still matches the `before` snapshot shown on the card.
- **Same rules as the UI.** The write goes through `employeeService.js`, the same code as the employee table.
- **Safe retries.** If a read throws during confirm, no change was made and the claim is released back to `pending`.
- **IDs for new employees** are assigned at confirm with `nextEmployeeId()`, retried up to 3 times if another write takes the same ID.

### Proposal lifecycle

```mermaid
stateDiagram-v2
    [*] --> pending: propose_* tool stores it
    pending --> executing: Confirm claims it
    executing --> confirmed: change applied
    executing --> failed: expired, record changed, or service error
    executing --> pending: a read threw, claim released
    pending --> cancelled: Cancel
    pending --> failed: turn failed before the card was shown
    pending --> expired: 10 minutes pass
    confirmed --> [*]
    cancelled --> [*]
    failed --> [*]
    expired --> [*]
```

`executing` is internal and shown to clients as `pending`. `expired` is not stored: it is worked out from `expiresAt`, and clients see it as `failed` with the message "This proposal has expired. Ask again."

## Data storage

| Collection | Model | Contents | Lifetime |
|---|---|---|---|
| `conversations` | `conversation.model.js` | `userId`, `messages` (Gemini `Content` objects), `userTurns` | Deleted 2 days after creation (TTL index on `createdAt`) |
| `pendingactions` | `pendingAction.model.js` | `userId`, `conversationId`, `type`, `targetId`, `payload`, `before`, `status`, `error`, `resultId`, `expiresAt` | Kept forever: the audit trail of every chat-initiated change |

A new conversation gets its id at the start of the turn (so proposals can record it), but its document is created only after the turn succeeds. A failed first message leaves nothing behind.

## Front-end chat panel

`ChatPanel.vue` is mounted on `Home.vue` for admins only.

- Keeps `conversationId` in memory; **New chat** clears it.
- Enter sends, Shift+Enter adds a line, Esc closes the panel. Messages are capped at 2000 characters.
- If a send fails, the message is taken back out of the list and its text returned to the input box.
- If the server answers 404 for the conversation (expired after 2 days), the panel starts a new chat and asks the admin to send again.
- Each card shows the title (Add, Edit or Delete employee), the person, and the fields: an edit lists only the changed fields as old → new.
- After Confirm or Cancel the card shows **Done**, **Cancelled**, or the error. A 404, 409 or 410 marks the card as unusable; other errors leave the buttons usable for a retry.
- A successful confirm emits `employees-changed`, and `Home.vue` reloads the employee table.

## API

### `POST /chat`

Admin only. Body: `{ "message": "...", "conversationId": "optional 24-hex id" }`.

```json
{
  "conversationId": "665f1c...",
  "reply": "I proposed raising Emma Johnson's salary to $90,000. It is waiting for your confirmation.",
  "actions": [
    {
      "id": "665f1d...",
      "type": "update",
      "status": "pending",
      "expiresAt": "2026-12-08T10:10:00.000Z",
      "before": { "employeeId": "E012", "firstName": "Emma", "lastName": "Johnson", "department": "Engineering", "jobTitle": "Engineer", "salary": 85000 },
      "after":  { "employeeId": "E012", "firstName": "Emma", "lastName": "Johnson", "department": "Engineering", "jobTitle": "Engineer", "salary": 90000 },
      "error": null
    }
  ]
}
```

| Status | When |
|---|---|
| 200 | Reply returned |
| 400 | Message missing, over 2000 characters, or invalid conversation id |
| 401 / 403 | Not signed in / not an admin |
| 404 | Conversation not found (or another admin's, or expired) |
| 409 | Conversation reached 40 admin messages: start a new chat |
| 502 | The model failed: nothing was saved |
| 503 | `GEMINI_API_KEY` is not set |

### `POST /chat/actions/:id/confirm`

Admin only. 200 `{ action, employee }`; for a delete, `employee` is the deleted record.

| Status | When |
|---|---|
| 400 | Invalid action id, or the service rejected the values |
| 404 | Proposal not found (or another admin's), or the employee no longer exists |
| 409 | Already confirmed or cancelled, or the employee changed since the proposal |
| 410 | Proposal expired |

### `POST /chat/actions/:id/cancel`

Admin only. 200 `{ action }` with status `cancelled`. 404 if not found, 409 if already resolved.

## Safety measures

| Risk | Measure |
|---|---|
| AI changes data by mistake | Propose-only tools; Confirm executes the stored proposal with no AI call. |
| AI misdescribes a change | Cards are built from the stored proposal, not from the reply text. |
| Prompt injection through records | Instructions say record text is data. The "Proposals so far" block includes only an employee ID matching `^[A-Za-z0-9_-]{1,20}$`, never names or titles. |
| Bad tool input | Every tool checks its input; only the five editable fields pass through; the service validates again. |
| Runaway model | At most 6 model calls and 3 proposals per message; 40 admin messages per conversation. |
| Stale or double confirm | Atomic claim, 10-minute expiry, snapshot comparison. |
| Another admin's data | Conversations and proposals are always looked up by `userId`; someone else's looks the same as a missing one (404). |
| Revoked admin | `requireRole` re-reads the role from the database on every chat and confirm request. |
| Sensitive logs | Model errors log only status and message, never the request, which holds the history. |
| Test model in production | `CHAT_MODEL_MODE=scripted` throws at startup when `NODE_ENV=production`. |

## Configuration and testing

| Variable | Default | Purpose |
|---|---|---|
| `GEMINI_API_KEY` | — | Required for the assistant. Without it, `/chat` answers 503. |
| `CHAT_MODEL_ID` | `gemini-3.5-flash-lite` | Gemini model to use. |
| `CHAT_MODEL_MODE` | — | `scripted` to use the test model instead of Gemini. |

Gemini requests time out after 30 seconds.

**Scripted model.** With `CHAT_MODEL_MODE=scripted`, `scriptedModel.js` replaces Gemini and follows a script sent in the message itself, so tests can drive the whole loop without an API key:

```
SCRIPT:[{"tool":"search_employees","input":{"query":"E012"}},{"text":"Found one."}]
```

Step kinds: `{ "tool", "input" }` (one call), `{ "calls": [...] }` (several calls in one response), `{ "text" }` (final reply), and `{ "fail": true }` (simulates an outage). It checks the history the same way Gemini does, so a malformed history fails in tests too. In this mode, `POST /chat` also returns `debugToolResults`.
