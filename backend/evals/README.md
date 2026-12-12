# Chatbot evals

Evals measure how well the real AI model behaves inside the assistant. Each case is one question an admin might ask. The runner sends it through the real agent loop several times, checks every answer in code, and prints a pass rate. The first set covers **searching and filtering employees** only.

## Set up

**1. Start a local MongoDB.** Evals never use your app's database (`DB`, often Atlas). They use a separate local database, `Login_eval`, and delete every employee in it before each case. If you don't run the full app in Docker, start just the database:

```sh
docker compose -f localdb/docker-compose.yaml up -d mongo
```

**2. Add your Gemini key** to `backend/.env`, if it isn't there already:

```
GEMINI_API_KEY=<your-gemini-api-key>
```

You don't need anything else: the eval loads the sample employees from `backend/data/employees.csv` itself. Don't set `CHAT_MODEL_MODE=scripted`, because evals need the real model.

## Run

From `backend/`:

```sh
npm run eval                        # all 13 cases, 3 trials each (about 6 minutes)
npm run eval -- --case by-id        # one case (repeat --case for more)
npm run eval -- --trials 5          # more trials per case
npm run eval -- --rpm 60            # faster, if your key allows 60 requests a minute
npm run eval:test                   # unit tests for the eval code itself, no API calls
```

The default of 15 requests a minute matches Gemini's free tier. If you see `rate limited, waiting …`, the runner is waiting for your quota and will carry on.

## Reading the results

```
case          | tier       | passed | errors | first failure
--------------+------------+--------+--------+------------------------------------------
by-id         | regression | 3/3    | 0      |
salary-filter | capability | 1/3    | 0      | mentions: missing E001 Olivia Martinez, …
```

- **regression** cases should pass every trial. A wrong answer here makes the run exit with code 1.
- **capability** cases are deliberately hard, such as filtering by salary, which the search tool can't do. Watch their pass rate; they never fail the run.
- **errors** are trials where the API failed (a quota or timeout), so the model never answered. They are not counted as wrong answers, but the run still exits with code 1 because it measured less than it should.
- **Transcripts.** Every trial's full transcript is saved to `backend/evals/results/<timestamp>/<case>-<trial>.json`, which is git-ignored. Each one holds the question, every tool call and result, the reply, and each check's verdict. Read a failing one to see *why* it failed.

## How it fits together

| File | What it does |
|---|---|
| `search/cases.js` | The 13 cases: the question, the tier, and the checks its reply must pass. |
| `graders.js` | The checks, such as `calledSearch`, `mentions`, `includesNumber` and `grounded`. Each is a few lines of code; there is no AI judge. |
| `run.js` | Seeds the database, runs every case × trial, grades, saves transcripts, prints the table. |
| `runTrial.js` | Sends one question through `runChatTurn` with a fresh, empty conversation. |
| `throttle.js` | Spaces model calls to stay under `--rpm`, and retries when the API says to wait. |
| `db.js` | Refuses any database that isn't local or doesn't end in `_eval`, then reseeds it. |
| `report.js` | Turns graded trials into the table. |

**To add a case:** add an entry to `search/cases.js` with an `id`, a `tier`, the `message` and its `checks`. Then run it on its own with `--case <id>`. Every case also gets `noProposals` (a question must never propose a change) and `grounded` (no made-up employee IDs) automatically.
