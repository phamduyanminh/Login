# Back-end

The Express 5 + MongoDB API for the app: accounts and roles, employee records, and the AI assistant. It runs on [http://localhost:3000](http://localhost:3000).

For the whole app, see the [root README](../README.md). For how the code is organised, see the [technical documentation](../documentation/TECHNICAL.md#back-end).

## Setup

You need [Node.js](https://nodejs.org/) 22 or later, npm, and a MongoDB database (your own [MongoDB Atlas](https://www.mongodb.com/atlas) cluster, or the Docker one in `localdb/`).

```sh
npm install
```

Create `backend/.env` (it is gitignored):

```
DB=mongodb+srv://<username>:<password>@<cluster-host>/Login
JWT_SECRET=<long-random-string>
GEMINI_API_KEY=<your-gemini-api-key>
```

| Variable | Required | Purpose |
|---|---|---|
| `DB` | Yes | MongoDB connection string. For the Docker database, use `mongodb://localhost:27017/Login`. |
| `JWT_SECRET` | Yes | Signs the login cookie. Generate one with `node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"`. |
| `GEMINI_API_KEY` | For the assistant | From [Google AI Studio](https://aistudio.google.com/apikey). Without it, `/chat` answers 503 and everything else works. |
| `CHAT_MODEL_ID` | No | Gemini model. Default `gemini-3.5-flash-lite`. |
| `PORT` | No | Default `3000`. |

To use the Docker database without running the whole stack in Docker, start only MongoDB from the project root:

```sh
docker compose -f localdb/docker-compose.yaml up -d mongo
```

## Run

```sh
npm start
```

When it works, the log shows:

```
Connected to MongoDB
Server is running on http://localhost:3000
```

If it shows `MongoDB connection failed`, check `DB`, your Atlas user and password, and that Atlas **Network Access** allows your IP. The server does not start listening until the database connects.

## Sample data

On first start, the API loads the employees in `data/employees.csv` into the `employees` collection. It does this only while the collection is empty, so changes made in the app are kept. To reload the CSV, delete the `employees` collection and restart.

## API

| Path | What it serves |
|---|---|
| `/users` | Sign-up, sign-in, sign-out, current user, user list, role changes, account deletion |
| `/employees` | Employee list (salaries for admins only), add, edit, delete |
| `/chat` | The AI assistant and its Confirm / Cancel endpoints (admins only) |

Every endpoint, with bodies and status codes, is in the [API reference](../documentation/TECHNICAL.md#api-reference). The assistant is described in [AI_CHATBOT_AGENT.md](../documentation/AI_CHATBOT_AGENT.md).
