# Login

A sign-up and sign-in app with a Vue frontend and an Express API backed by MongoDB.

The frontend proxies `/users` and `/employees` requests to the API at [http://localhost:3000](http://localhost:3000). Start the backend first so sign-up, sign-in, and the home page can reach the API.

## Prerequisites

- [Node.js](https://nodejs.org/) 22.18 or later, or 24.12 or later (the frontend `engines` field)
- npm
- A MongoDB database ([MongoDB Atlas](https://www.mongodb.com/atlas))

## Backend

From the project root:

```sh
cd backend
npm install
```

Create `backend/.env` (this file is gitignored):

```
DB=mongodb+srv://<username>:<password>@<cluster-host>/Login
JWT_SECRET=<long-random-string>
```

- `DB` is the MongoDB connection string. The app reads this variable in `backend/index.js`.
- `JWT_SECRET` signs the login cookie. Use a long random value, for example the output of `node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"`.

Start the API:

```sh
npm start
```

When MongoDB connects, the server listens on [http://localhost:3000](http://localhost:3000). If the connection string is wrong, the process logs `MongoDB connection failed` and does not start listening.

On first start, the API loads the employees in `backend/data/employees.csv` into MongoDB. It only does this while the `employees` collection is empty, so edits made in the app are kept. To reload the CSV, drop the `employees` collection and restart the API.

## Frontend

In a second terminal, from the project root:

```sh
cd frontend
npm install
npm run dev
```

Open the url that the frontend runs at. The app redirects to `/signup`. Vite forwards requests that start with `/users` or `/employees` to `http://localhost:3000`, which is configured in `frontend/vite.config.js`.

Production build:

```sh
npm run build
npm run preview
```

The preview server does not include the dev proxy. Point the built app at the API yourself if you serve it outside `npm run dev`.

## Running the Playwright tests

The Playwright tests live in `e2e/`, one folder per kind of test:

```
e2e/
├── playwright.config.js   # one Playwright "project" per kind of test
├── utils/
│   ├── db-guard.js        # refuses any MongoDB that is not on this machine
│   └── api/               # helpers and test accounts for the API tests
└── tests/
    ├── api/               # API tests (project "api")
    └── config/            # checks of the test setup itself (project "config")
```

Frontend browser tests will go in `e2e/tests/frontend/` later, as their own project, with their helpers in `e2e/utils/frontend/`.

### API tests

Each API test run starts its own copy of the backend on [http://localhost:3100](http://localhost:3100), connected to the `Login` database in the local Docker MongoDB. To use another local database, set `E2E_DB` in `e2e/.env.test` or the shell. The tests refuse to start unless every host in it is `localhost`, `127.0.0.1` or `[::1]`, and they always refuse `mongodb+srv://`, so they never touch MongoDB Atlas.

| File | What it checks |
|---|---|
| `tests/api/signup.spec.js` | Sign-up creates users and admins, stores emails lowercased, never returns the password, and rejects duplicate emails, invalid emails, weak passwords and bad roles. Simultaneous sign-ups with one email create one account and get 409, not 500 |
| `tests/api/signin.spec.js` | Sign-in sets the httpOnly login cookie, `/users/me` returns the signed-in user, and wrong passwords, unknown emails and missing fields are rejected |
| `tests/api/delete-user.spec.js` | Admins can delete accounts by email; regular users, anonymous callers and self-deletes are refused |
| `tests/api/malformed-body.spec.js` | Missing bodies, invalid JSON and non-string fields get a JSON 400, never a 500 or a stack trace |
| `tests/config/db-guard.spec.js` | The local-database guard accepts local MongoDB URLs and refuses Atlas and other servers |

The tests create `admin_playwright@gmail.com` and `nonadmin_playwright@gmail.com`, then sign in as the existing admin `mptest@gmail.com` to delete them. Each file cleans up these two accounts before and after it runs. `mptest@gmail.com` must already exist as an admin in the local database.

One-time setup, from the project root:

```sh
cd backend
npm install
cd ../e2e
npm install
cp .env.test.example .env.test
```

Open `e2e/.env.test` and put the `mptest@gmail.com` password between the double quotes of `ADMIN_PASSWORD=""`. Keep the quotes, because without them anything after a `#` is ignored. `.env.test` is gitignored.

Run the tests:

```sh
docker compose -f localdb/docker-compose.yaml up -d mongo
cd e2e
npm test
```

`npm test` runs every project. To run only the API tests, use `npm run test:api`. To see the HTML report from the last run, run `npx playwright show-report` in `e2e/`.

### Delete a user

`DELETE /users` deletes an account by email. Only admins can call it, and an admin cannot delete their own account.

```http
DELETE /users
Content-Type: application/json

{ "email": "someone@example.com" }
```

| Status | When |
|---|---|
| 200 | The account was deleted: `{ "message": "User deleted", "user": { "email": "…" } }` |
| 400 | The email is missing or invalid, or it is the caller's own account |
| 401 | The caller is not signed in |
| 403 | The caller is not an admin |
| 404 | No account has that email |
