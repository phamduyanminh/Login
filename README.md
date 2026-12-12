# Employee Directory with AI Assistant

An internal HR web app for browsing and managing employee records, with an AI assistant that helps admins find and change records in plain language.

## What it does

- **Accounts and roles.** People sign up and sign in with email and password. Each account is a **user** or an **admin**.
- **Employee directory.** Everyone signed in sees the employee list, grouped by department.
- **Admin tools.** Admins also see salaries, add, edit and delete employees, and change other accounts' roles on the Settings page.
- **AI assistant.** Admins can chat with an assistant powered by Google Gemini: "Who works in Finance?", "Add Jane Doe as a Data Analyst in Finance at 72000", "Raise Emma Johnson's salary to 90000".
- **Changes are always confirmed by a person.** The assistant never edits data on its own. It shows a card with the exact change, and nothing happens until the admin presses **Confirm**.

Built with Vue 3 + Vite (front-end), Node.js + Express 5 (back-end), MongoDB, and the Google Gemini API.

## Documentation

- [Technical documentation](documentation/TECHNICAL.md): back-end, front-end, API reference, Docker and tests.
- [AI chatbot agent](documentation/AI_CHATBOT_AGENT.md): the assistant's layers and workflow, with diagrams.
- [Back-end README](backend/README.md) and [front-end README](frontend/README.md): quick setup for each part on its own.
- [Chatbot evals](backend/evals/README.md): set up and run the evals that measure how well the assistant answers.

## Getting started

Pick one way to run the app:

- [Option A: your own MongoDB Atlas](#option-a-your-own-mongodb-atlas) — run the app with Node.js on your machine, data in the cloud.
- [Option B: Docker](#option-b-docker) — run everything, including the database, in containers.

Both need a Gemini API key for the assistant. Get one free from [Google AI Studio](https://aistudio.google.com/apikey). Without it the app still works, but the assistant answers "The assistant is not configured."

### Option A: your own MongoDB Atlas

**You need:** [Node.js](https://nodejs.org/) 22.18+ or 24.12+, npm, and a [MongoDB Atlas](https://www.mongodb.com/atlas) account.

**1. Set up Atlas**

1. Create a cluster (the free tier is enough).
2. Under **Database Access**, add a database user with a password.
3. Under **Network Access**, allow your IP address.
4. Click **Connect → Drivers** and copy the connection string.

**2. Configure the back-end**

```sh
cd backend
npm install
```

Create `backend/.env`:

```
DB=mongodb+srv://<username>:<password>@<cluster-host>/Login
JWT_SECRET=<long-random-string>
GEMINI_API_KEY=<your-gemini-api-key>
```

- `DB`: your Atlas connection string, with `Login` (or any name) as the database name after the host.
- `JWT_SECRET`: any long random value, for example the output of
  `node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"`.
- `GEMINI_API_KEY`: your Gemini key.

`backend/.env` is gitignored, so your secrets stay out of the repository.

**3. Start the back-end**

```sh
npm start
```

You should see `Connected to MongoDB` and `Server is running on http://localhost:3000`. On first start, the sample employees in `backend/data/employees.csv` are loaded into the database.

**4. Start the front-end** (in a second terminal, from the project root)

```sh
cd frontend
npm install
npm run dev
```

Open [http://localhost:5173](http://localhost:5173).

### Option B: Docker

**You need:** [Docker Desktop](https://www.docker.com/products/docker-desktop/) (or Docker Engine with Compose).

This runs three containers: MongoDB, the back-end and the front-end. The database runs locally in Docker, so no Atlas account is needed.

**1. Create `backend/.env`**

```
JWT_SECRET=<long-random-string>
GEMINI_API_KEY=<your-gemini-api-key>
```

You do not need `DB` here: Docker Compose points the back-end at its own MongoDB container.

**2. Start everything** (from the project root)

```sh
docker compose -f localdb/docker-compose.yaml up --build
```

Open [http://localhost:5173](http://localhost:5173). The API is on port 3000 and MongoDB on port 27017.

To have code changes picked up while the containers run, use `watch` instead of `up`:

```sh
docker compose -f localdb/docker-compose.yaml watch
```

To stop:

```sh
docker compose -f localdb/docker-compose.yaml down
```

Data is kept in a Docker volume between runs. Add `-v` to `down` to delete it.

## First steps in the app

1. Open the app. It starts on the sign-up page.
2. Create an account and choose **Admin** as the role to unlock every feature.
3. Sign in. You land on the employee directory.
4. Open the **Assistant** panel and try "List the employees in Engineering".

To reload the sample employees, delete the `employees` collection and restart the back-end.
