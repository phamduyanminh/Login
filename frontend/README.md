# Front-end

The Vue 3 + Vite web app: sign-up and sign-in, the employee directory, the admin Settings page, and the AI assistant panel.

For the whole app, see the [root README](../README.md). For how the code is organised, see the [technical documentation](../documentation/TECHNICAL.md#front-end).

## Setup

You need [Node.js](https://nodejs.org/) 22.18+ or 24.12+ and npm. Start the [back-end](../backend/README.md) first: every page, sign-up and sign-in included, calls it.

```sh
npm install
npm run dev
```

Open [http://localhost:5173](http://localhost:5173). The app starts on the sign-up page.

## How it reaches the API

The app calls relative paths (`/users`, `/employees`, `/chat`). The Vite dev server forwards them to the back-end, as set in `vite.config.js`:

- by default to `http://localhost:3000`
- to `VITE_BACKEND_URL` when that is set (Docker Compose sets it to `http://backend:3000`)

The login token is kept in an httpOnly cookie, so no API URL or token is stored in the front-end code.

## Production build

```sh
npm run build
npm run preview
```

`npm run build` writes static files to `dist/`. `npm run preview` has **no** API proxy, so pages that call the API will fail there. To serve the build for real, put it behind a server that forwards `/users`, `/employees` and `/chat` to the back-end.

## Recommended tools

- [VS Code](https://code.visualstudio.com/) with the [Vue (Official)](https://marketplace.visualstudio.com/items?itemName=Vue.volar) extension
- [Vue.js devtools](https://devtools.vuejs.org/) for your browser
