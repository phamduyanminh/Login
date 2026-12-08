# Technical documentation

How the application is built: the Express + MongoDB back-end and the Vue front-end. For setup, see the [README](../README.md). For the AI assistant, see the [AI chatbot agent](AI_CHATBOT_AGENT.md) document.

- [Overview](#overview)
- [Back-end](#back-end)
  - [Folder layout](#folder-layout)
  - [Startup](#startup)
  - [Configuration](#configuration)
  - [Data models](#data-models)
  - [Authentication and roles](#authentication-and-roles)
  - [Employee service](#employee-service)
  - [API reference](#api-reference)
  - [Error handling](#error-handling)
- [Front-end](#front-end)
  - [Folder layout](#folder-layout-1)
  - [Routing and guards](#routing-and-guards)
  - [Auth state](#auth-state)
  - [Pages and components](#pages-and-components)
  - [Talking to the API](#talking-to-the-api)
- [Docker](#docker)
- [Testing](#testing)
- [Known limitations](#known-limitations)

## Overview

```mermaid
flowchart LR
    Browser["Browser<br/>Vue 3 SPA"] -->|"/users, /employees, /chat<br/>(Vite proxy)"| API["Express 5 API<br/>:3000"]
    API -->|Mongoose| DB[("MongoDB<br/>Atlas or Docker")]
    API -->|"@google/genai"| Gemini["Google Gemini"]
```

| Part | Stack | Folder |
|---|---|---|
| Back-end | Node.js (ES modules), Express 5, Mongoose 9, jsonwebtoken, cookie-parser | `backend/` |
| Front-end | Vue 3 (`<script setup>`), Vue Router, Vite | `frontend/` |
| Database | MongoDB 8 (local Docker) or MongoDB Atlas | `localdb/` for the Docker setup |
| AI | Google Gemini via `@google/genai` | `backend/chat/` |
| Tests | Playwright API tests | `e2e/` |

## Back-end

### Folder layout

```
backend/
├── index.js                 # app setup, routers, error handler, DB connect, seeding
├── middleware/
│   └── auth.js              # requireAuth, loadCurrentRole, requireRole
├── models/
│   ├── user.model.js        # User
│   ├── userRole.js          # "admin" | "user"
│   ├── employee.model.js    # Employee
│   ├── conversation.model.js   # chat history (AI assistant)
│   └── pendingAction.model.js  # proposed changes (AI assistant)
├── routes/
│   ├── userRoute.js         # /users
│   ├── employeeRoute.js     # /employees
│   └── chatRoute.js         # /chat
├── services/
│   └── employeeService.js   # every employee rule and DB access
├── chat/                    # AI assistant, see AI_CHATBOT_AGENT.md
├── utils/
│   ├── seedEmployees.js     # loads data/employees.csv on first start
│   └── validCreateUserInput.js  # email, password and role checks
└── data/
    └── employees.csv        # seed data
```

### Startup

`index.js` does the following, in order:

1. Loads `.env` (`dotenv/config`).
2. Registers `express.json()` and `cookie-parser`.
3. Mounts the routers at `/users`, `/employees` and `/chat`.
4. Registers a last-resort error handler (see [Error handling](#error-handling)).
5. Connects to MongoDB with `process.env.DB`.
6. Seeds employees from `data/employees.csv`, but only while the `employees` collection is empty. A seeding error is logged and does not stop the server.
7. Listens on `PORT` (default `3000`).

If the database connection fails, the process logs `MongoDB connection failed` and never starts listening.

### Configuration

All configuration is read from environment variables, normally from `backend/.env`.

| Variable | Required | Purpose |
|---|---|---|
| `DB` | Yes | MongoDB connection string. Docker Compose overrides it to point at the local container. |
| `JWT_SECRET` | Yes | Signs the login cookie. |
| `GEMINI_API_KEY` | For the assistant | Without it, `POST /chat` answers `503 The assistant is not configured.` and the rest of the app still works. |
| `CHAT_MODEL_ID` | No | Gemini model id. Default `gemini-3.5-flash-lite`. |
| `CHAT_MODEL_MODE` | No | `scripted` swaps Gemini for a fake model used in tests. Refused when `NODE_ENV=production`. |
| `PORT` | No | Port to listen on. Default `3000`. |

### Data models

```mermaid
erDiagram
    USER ||--o{ CONVERSATION : "chats in"
    USER ||--o{ PENDING_ACTION : "proposes"
    CONVERSATION ||--o{ PENDING_ACTION : "contains"
    PENDING_ACTION }o--o| EMPLOYEE : "targets"

    USER {
        string email UK "trimmed, lowercased"
        string password
        string role "admin | user"
    }
    EMPLOYEE {
        string employeeId UK "e.g. E012"
        string firstName "max 100"
        string lastName "max 100"
        string department "max 100"
        string jobTitle "max 100"
        number salary ">= 0"
    }
    CONVERSATION {
        ObjectId userId
        array messages "Gemini Content objects"
        number userTurns
        date createdAt "TTL 2 days"
    }
    PENDING_ACTION {
        ObjectId userId
        ObjectId conversationId
        string type "create | update | delete"
        ObjectId targetId
        mixed payload
        mixed before
        string status
        date expiresAt "10 minutes"
    }
```

- **User** (`users`): an account. `email` has a unique index, which also catches two simultaneous sign-ups with the same email.
- **Employee** (`employees`): an employee record. `employeeId` is unique.
- **Conversation** and **PendingAction** belong to the AI assistant and are described in [AI_CHATBOT_AGENT.md](AI_CHATBOT_AGENT.md#data-storage).

### Authentication and roles

Sign-in returns a JWT in an httpOnly cookie named `token` (`sameSite: lax`, 1 day). The token holds `userId`, `email` and `role`.

`middleware/auth.js` provides three guards that build on each other:

| Guard | What it does | Fails with |
|---|---|---|
| `requireAuth` | Verifies the cookie and sets `req.user` from the token. | 401 |
| `loadCurrentRole` | `requireAuth`, then reads the role **from the database**, so a role change applies immediately, not at the next sign-in. | 401, 500 |
| `requireRole(...roles)` | `loadCurrentRole`, then checks the role is allowed. | 403 |

There are two roles, defined in `models/userRole.js`:

| Role | Can |
|---|---|
| `user` | Sign in and view employees without salaries. |
| `admin` | Everything a user can, plus see salaries, add, edit and delete employees, manage user roles, delete users and use the AI assistant. |

Admins cannot change their own role or delete their own account, so there is always at least one admin.

Input rules (`utils/validCreateUserInput.js`):

- Email: must look like `name@domain.tld`.
- Password: at least 6 characters, with a lowercase letter, an uppercase letter and a digit.
- Role: `admin` or `user`.

### Employee service

`services/employeeService.js` holds every employee rule and every employee database call. The `/employees` routes and the AI assistant both go through it, so they apply exactly the same checks.

Functions that can fail in an expected way return a result object instead of throwing:

```js
{ ok: true, ...data }
{ ok: false, status: 400 | 404 | 409 | 500, error: "message" }
```

| Function | Purpose |
|---|---|
| `createEmployee(input)` | Validates the five fields plus `employeeId`, then creates. 409 on a duplicate ID. |
| `updateEmployee(id, input)` | Replaces all five editable fields. `employeeId` never changes. |
| `deleteEmployee(id)` | Deletes by MongoDB `_id`. |
| `getEmployee(id)` | One employee, with salary. |
| `searchEmployees(query)` | Case-insensitive match on ID, first name, last name, full name, department or job title. At most 10 results. |
| `listDepartments()` | Every department in use, sorted. |
| `nextEmployeeId()` | Next `E###` ID after the highest existing one. |
| `validateEmployeeFields(body)` | Trims text, rounds salary, checks lengths. |

Field rules: first name, last name, department and job title are required, trimmed and at most 100 characters. Salary is a number of 0 or more and is rounded to a whole number.

### API reference

All bodies are JSON. Errors are always `{ "error": "message" }`.

#### Users — `/users`

| Method | Path | Access | Body | Success |
|---|---|---|---|---|
| POST | `/users/signup` | Public | `{ email, password, role }` | 201 `{ _id, email, role }` |
| POST | `/users/signin` | Public | `{ email, password }` | 200, sets the `token` cookie |
| GET | `/users/me` | Signed in | — | 200 `{ user: { _id, email, role } }` |
| POST | `/users/signout` | Public | — | 200, clears the cookie |
| GET | `/users` | Admin | — | 200 `{ users: [{ _id, email, role }] }` |
| PATCH | `/users/:id/role` | Admin | `{ role }` | 200 `{ user }` |
| DELETE | `/users` | Admin | `{ email }` | 200 `{ message, user: { email } }` |

`DELETE /users` takes the email in the body so it stays out of URLs and logs.

| Status | Meaning |
|---|---|
| 400 | Invalid email, password, role or id, or an admin acting on their own account |
| 401 | Not signed in, wrong email or wrong password |
| 403 | Not an admin |
| 404 | User not found |
| 409 | Email already registered |

#### Employees — `/employees`

| Method | Path | Access | Body | Success |
|---|---|---|---|---|
| GET | `/employees` | Signed in | — | 200 `{ employees }`; `salary` only for admins |
| POST | `/employees` | Admin | `{ employeeId, firstName, lastName, department, jobTitle, salary }` | 201 `{ employee }` |
| PATCH | `/employees/:id` | Admin | All five editable fields | 200 `{ employee }` |
| DELETE | `/employees/:id` | Admin | — | 200 `{ message, deletedEmployee }` |

`:id` is the MongoDB `_id`, not the `employeeId`.

#### Chat — `/chat`

| Method | Path | Access | Body | Success |
|---|---|---|---|---|
| POST | `/chat` | Admin | `{ message, conversationId? }` | 200 `{ conversationId, reply, actions }` |
| POST | `/chat/actions/:id/confirm` | Admin | — | 200 `{ action, employee }` |
| POST | `/chat/actions/:id/cancel` | Admin | — | 200 `{ action }` |

The full behaviour, including every status code, is in [AI_CHATBOT_AGENT.md](AI_CHATBOT_AGENT.md#api).

### Error handling

- Routes catch their own expected errors and answer with a specific status and message.
- The last-resort handler in `index.js` catches everything else: it always answers JSON, never sends a stack trace, and turns a malformed JSON body into `400 Request body must be valid JSON!`.
- Errors of 500 or more are logged on the server only.

## Front-end

### Folder layout

```
frontend/
├── vite.config.js           # dev server and API proxy
├── index.html
└── src/
    ├── main.js              # creates the app and installs the router
    ├── App.vue              # <RouterView />
    ├── router/
    │   └── router.js        # routes and auth guard
    ├── workers/
    │   └── auth.js          # shared current-user state
    ├── components/
    │   ├── AppHeader.vue    # nav bar, Settings link, sign out
    │   └── ChatPanel.vue    # AI assistant panel (admins)
    └── views/
        ├── auth/            # Signin.vue, Signup.vue, auth.css
        ├── home/Home.vue    # employee table
        └── settings/Settings.vue  # user role management (admins)
```

### Routing and guards

| Path | Page | Access |
|---|---|---|
| `/` | Redirects to `/signup` | Public |
| `/signup` | `Signup.vue` | Public |
| `/signin` | `Signin.vue` | Public |
| `/home` | `Home.vue` | Signed in |
| `/settings` | `Settings.vue` | Admin |

A global `beforeEach` guard in `router/router.js` calls `loadUser()` for routes with `meta.requiresAuth`. Signed-out visitors go to `/signin`; non-admins who open `/settings` go to `/home`. These guards only shape the UI: the API enforces every permission on its own.

### Auth state

`workers/auth.js` keeps the current user in one shared Vue `ref`:

- `loadUser()` calls `GET /users/me`, stores `{ _id, email, role }`, or `null` when signed out.
- `useAuth()` gives components that ref.
- `clearUser()` forgets it on sign-out.

The token itself is never visible to JavaScript: it lives in the httpOnly cookie, which the browser sends automatically.

### Pages and components

| File | What it does |
|---|---|
| `Signup.vue` | Email, password and role form. Calls `POST /users/signup`. |
| `Signin.vue` | Calls `POST /users/signin`, then goes to `/home`. |
| `Home.vue` | Employee table grouped by department, with collapsible groups. Admins also see salaries, can add, edit inline and delete (with a confirmation modal), and get the assistant panel. |
| `Settings.vue` | Admins list every user and change roles. |
| `AppHeader.vue` | Home link, Settings link for admins, sign-out button. |
| `ChatPanel.vue` | Floating assistant panel: messages, suggestions, and proposal cards with Confirm and Cancel. Emits `employees-changed` after a confirm so `Home.vue` reloads the table. See [AI_CHATBOT_AGENT.md](AI_CHATBOT_AGENT.md#front-end-chat-panel). |

### Talking to the API

The front-end calls relative paths (`/users`, `/employees`, `/chat`) with `fetch`. In development, Vite proxies them to the back-end, set in `vite.config.js`:

```js
proxy: {
  '/users':     process.env.VITE_BACKEND_URL || 'http://localhost:3000',
  '/employees': process.env.VITE_BACKEND_URL || 'http://localhost:3000',
  '/chat':      process.env.VITE_BACKEND_URL || 'http://localhost:3000',
}
```

Docker Compose sets `VITE_BACKEND_URL=http://backend:3000`. `npm run build` produces static files in `dist/`, but `npm run preview` has no proxy: serve the build behind something that forwards these paths to the API.

## Docker

`localdb/docker-compose.yaml` defines three services:

| Service | Image / build | Port | Notes |
|---|---|---|---|
| `mongo` | `mongo:8` | 27017 | Data in the `mongo-data` volume. Has a health check. |
| `backend` | `backend/Dockerfile` (Node 22 Alpine) | 3000 | Reads `backend/.env`, but `DB` is overridden to `mongodb://mongo:27017/Login`. Starts after `mongo` is healthy. |
| `frontend` | `frontend/Dockerfile` (Node 22 Alpine) | 5173 | Runs the Vite dev server on `0.0.0.0`. |

`docker compose watch` syncs code changes into the running containers (the back-end restarts, the front-end hot-reloads) and rebuilds an image when its `package.json` or `package-lock.json` changes.

## Testing

The Playwright API tests live in `e2e/`:

```
e2e/
├── playwright.config.js   # one Playwright "project" per kind of test
├── utils/
│   ├── config/
│   │   └── db-guard.js    # refuses any MongoDB that is not on this machine
│   └── api/               # helpers and test accounts for the API tests
└── tests/
    ├── api/               # API tests (project "api")
    └── config/            # checks of the test setup itself (project "config")
```

Each run starts its own copy of the back-end on port 3100, connected to the `Login` database in the local Docker MongoDB (override with `E2E_DB`). The tests refuse to start unless every host is `localhost`, `127.0.0.1` or `[::1]`, and always refuse `mongodb+srv://`, so they never touch Atlas.

| File | What it checks |
|---|---|
| `tests/api/signup.spec.js` | Sign-up rules, lowercased emails, no password in responses, and one account (409, not 500) for simultaneous sign-ups |
| `tests/api/signin.spec.js` | Login cookie, `/users/me`, and rejected credentials |
| `tests/api/delete-user.spec.js` | Only admins delete accounts, never their own |
| `tests/api/malformed-body.spec.js` | Bad bodies get a JSON 400, never a 500 or a stack trace |
| `tests/config/db-guard.spec.js` | The local-database guard |

The tests create and remove `admin_playwright@gmail.com` and `nonadmin_playwright@gmail.com`, signing in as the existing admin `mptest@gmail.com`, which must already exist in the local database.

One-time setup, from the project root:

```sh
cd backend && npm install
cd ../e2e && npm install
cp .env.test.example .env.test
```

Put the `mptest@gmail.com` password between the quotes of `ADMIN_PASSWORD=""` in `e2e/.env.test`. Then:

```sh
docker compose -f localdb/docker-compose.yaml up -d mongo
cd e2e
npm test            # every project
npm run test:api    # API tests only
npx playwright show-report
```

## Known limitations

- **Passwords are stored and compared in plain text** (`userRoute.js`). Hash them (for example with bcrypt) before any real use.
- **Anyone can sign up as an admin**: the sign-up form lets the visitor pick the role.
- **The login cookie has `secure: false`**, so it is also sent over plain HTTP. Set it to `true` behind HTTPS.
- **The front-end container runs the Vite dev server**, not a production build.
